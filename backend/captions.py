"""
Video-aware auto-captioning for short-form Reels & TikToks.
- If GEMINI_API_KEY is configured, sends extracted keyframes + source title to
  Gemini 2.5 Flash Vision so it literally watches the video and writes the
  best-fitting 2-7 word aesthetic hook.
- Without an API key, analyzes the video's title/hashtags + midpoint frame RGB
  palette to automatically infer the vibe and pick a fitting viral hook.
"""

import base64
import json
import os
import pathlib
import random
import urllib.error
import urllib.request

CAPTION_PRESETS = {
    "beach": {
        "label": "Beach / Paradise",
        "keywords": ("beach", "ocean", "sea", "island", "tropical", "paradise", "water", "wave", "sand", "sun", "summer", "coast", "bali", "maldives", "hawaii", "swim", "pool", "yacht", "boat", "resort", "vacation"),
        "captions": [
            "definition of paradise",
            "pov: you never went back home",
            "salt air fixes everything",
            "some places just heal you",
            "if peace was a place",
            "no alarms, just ocean waves",
            "currently accepting applications to live here",
            "this is your sign to book the flight",
            "nothing beats golden hour by the water",
            "life hits different by the coast",
        ],
    },
    "luxury": {
        "label": "Luxury / Lifestyle",
        "keywords": ("luxury", "rich", "villa", "penthouse", "watch", "rolex", "porsche", "ferrari", "lambo", "mercedes", "hotel", "jet", "mansion", "money", "wealth", "class", "dream"),
        "captions": [
            "quiet luxury hits different",
            "built in silence",
            "the view you worked for",
            "romanticize your life",
            "soft life era unlocked",
            "you don't need luck, just patience",
            "levels to this",
            "main character energy only",
        ],
    },
    "travel": {
        "label": "Travel / Escape",
        "keywords": ("travel", "trip", "flight", "airport", "mountain", "alps", "switzerland", "italy", "japan", "paris", "explore", "adventure", "view", "nature", "hike", "wanderlust", "europe"),
        "captions": [
            "pack light, disappear for a week",
            "tell me you need a vacation without telling me",
            "add this to your bucket list",
            "somewhere nobody knows your name",
            "passport > everything",
            "we were meant to see the world",
            "out of office indefinitely",
        ],
    },
    "night": {
        "label": "Night Drive / Moody",
        "keywords": ("night", "drive", "car", "city", "3am", "midnight", "rain", "lights", "highway", "dark", "neon", "late", "drift", "street"),
        "captions": [
            "3am therapy session",
            "city lights & no destination",
            "late nights hit different when your mind is clear",
            "just drive",
            "peace is expensive, protect it",
            "nobody awake, just vibes",
        ],
    },
    "mindset": {
        "label": "Mindset / Motivation",
        "keywords": ("gym", "workout", "fitness", "grind", "hustle", "discipline", "focus", "success", "motivation", "mindset", "run", "train", "business", "win"),
        "captions": [
            "disappear for 6 months and lock in",
            "your future self is watching",
            "stay private until it's permanent",
            "discipline beats motivation every time",
            "one year can change everything",
            "they won't understand until it works",
        ],
    },
    "aesthetic": {
        "label": "Aesthetic / Chill",
        "keywords": ("aesthetic", "vibe", "chill", "sunset", "golden", "coffee", "morning", "cute", "pet", "dog", "cat", "calm", "peace", "life", "moment"),
        "captions": [
            "breathe this in for a second",
            "core memory unlocked",
            "slow down and look around",
            "pure serenity",
            "living in the moment",
            "don't rush the good parts",
        ],
    },
    "nba": {
        "label": "NBA / Cold Edit",
        "keywords": ("nba", "basketball", "dunk", "curry", "lebron", "kyrie", "wemby", "flagg", "buzzer", "hoops", "crossover", "ankle"),
        "captions": [
            "had zero respect for the defense",
            "bro made this look illegal",
            "name one defender stopping this",
            "made us believe this was normal",
            "coldest sequence of the season",
            "they really thought he would miss",
            "pure aura on the court",
            "different breed entirely",
        ],
    },
    "nfl": {
        "label": "NFL / Aura Edit",
        "keywords": ("nfl", "football", "touchdown", "mahomes", "lamar", "allen", "brady", "catch", "juke", "quarterback", "gridiron", "redzone"),
        "captions": [
            "they really put him in 1-on-1 coverage",
            "the play that broke the entire defense",
            "greatest 10 seconds on the field",
            "zero respect for the secondary",
            "how did he even stay in bounds",
            "coldest aura in football",
            "built for the fourth quarter",
            "not humanly possible",
        ],
    },
    "gaming": {
        "label": "Gaming / Clutch",
        "keywords": ("gaming", "clutch", "valorant", "cod", "warzone", "fortnite", "gta", "elden", "minecraft", "roblox", "twitch", "clip", "aim", "headshot"),
        "captions": [
            "bro forgot he wasn't in a trailer",
            "most disrespectful clutch ever",
            "tell me this isn't aimbot",
            "they uninstalled right after this",
            "1v4 that shouldn't be possible",
            "locked in at 1hp",
            "clip of the year no debate",
            "lobby never recovered from this",
        ],
    },
}


def get_presets_payload():
    return {
        key: {"label": val["label"], "captions": val["captions"]}
        for key, val in CAPTION_PRESETS.items()
    }


def _infer_vibe(source_title: str = "", avg_rgb: tuple = (128, 128, 128)) -> str:
    title_l = (source_title or "").lower()
    best_vibe = None
    best_hits = 0
    for key, data in CAPTION_PRESETS.items():
        hits = sum(1 for kw in data["keywords"] if kw in title_l)
        if hits > best_hits:
            best_hits = hits
            best_vibe = key
    if best_vibe:
        return best_vibe

    # Visual color/brightness heuristic from midpoint frame RGB
    r, g, b = avg_rgb
    brightness = (r + g + b) / 3.0
    if brightness < 65:
        return "night"
    if b > r + 18 and b > 100:
        return "beach"
    if r > b + 25 and brightness > 110:
        return "aesthetic"
    if brightness > 155:
        return "travel"
    return "aesthetic"


def analyze_and_caption(
    frame_paths: list,
    source_title: str = "",
    avg_rgb: tuple = (128, 128, 128),
    exclude: str = "",
    niche: str = "auto",
) -> dict:
    """
    Analyze video frames + metadata and return {"caption": ..., "vibe": ..., "source": ...}.
    If niche is explicitly set (nba, nfl, gaming), uses debate-bait competitor hooks for that niche.
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    niche_clean = (niche or "auto").lower().strip()
    inferred_vibe = (
        niche_clean
        if niche_clean in CAPTION_PRESETS
        else _infer_vibe(source_title, avg_rgb)
    )

    if api_key and frame_paths:
        parts = []
        for fp in frame_paths[:3]:
            p = pathlib.Path(fp)
            if p.is_file():
                b64 = base64.b64encode(p.read_bytes()).decode("ascii")
                parts.append({"inline_data": {"mime_type": "image/jpeg", "data": b64}})
        parts.append({
            "text": (
                "Look at these frames from a short-form vertical video"
                f"{f' (original title/tags: {source_title[:140]})' if source_title else ''}.\n"
                "Write ONE viral, aesthetic on-screen text overlay caption that fits this exact video "
                "for Instagram Reels / TikTok.\n"
                "Rules:\n"
                "- 2 to 7 words max\n"
                "- Lowercase aesthetic tone (e.g. 'definition of paradise', '3am therapy session', 'pov: you never went back home')\n"
                "- No hashtags, no emojis, no quotes around it\n"
                f"{f'- Do not repeat: {exclude}' if exclude else ''}\n"
                "Reply with ONLY the caption text."
            )
        })
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"gemini-2.5-flash:generateContent?key={api_key}"
        )
        body = json.dumps({
            "contents": [{"parts": parts}],
            "generationConfig": {"temperature": 0.9, "maxOutputTokens": 40},
        }).encode("utf-8")
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                text = (
                    data.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                    .strip()
                    .strip('"\'')
                )
                if text:
                    return {"caption": text, "vibe": inferred_vibe, "source": "gemini-vision"}
        except (urllib.error.URLError, KeyError, IndexError, ValueError, TimeoutError):
            pass

    pool = CAPTION_PRESETS.get(inferred_vibe, CAPTION_PRESETS["aesthetic"])["captions"]
    choices = [c for c in pool if c.lower() != (exclude or "").strip().lower()] or pool
    return {
        "caption": random.choice(choices),
        "vibe": inferred_vibe,
        "source": "smart-auto",
    }


def generate_caption(topic: str = "beach", exclude: str = "") -> dict:
    """Text-only caption helper for manual button clicks."""
    vibe = _infer_vibe(topic)
    pool = CAPTION_PRESETS.get(vibe, CAPTION_PRESETS["beach"])["captions"]
    choices = [c for c in pool if c.lower() != (exclude or "").strip().lower()] or pool
    return {"caption": random.choice(choices), "vibe": vibe, "source": "preset"}
