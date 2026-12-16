"""
Curated short-form text overlay presets + optional Gemini API caption generator.
Works with zero API keys out of the box; if GEMINI_API_KEY is set on the server,
uses Gemini to generate fresh hooks tailored to the user's vibe/topic.
"""

import json
import os
import random
import urllib.request
import urllib.error

CAPTION_PRESETS = {
    "beach": {
        "label": "Beach / Paradise",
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
        "captions": [
            "3am therapy session",
            "city lights & no destination",
            "late nights hit different when your mind is clear",
            "just drive",
            "peace is expensive, protect it",
            "nobody awake, just vibes",
        ],
    },
    "aesthetic": {
        "label": "Aesthetic / Chill",
        "captions": [
            "breathe this in for a second",
            "core memory unlocked",
            "slow down and look around",
            "pure serenity",
            "living in the moment",
            "don't rush the good parts",
        ],
    },
    "mindset": {
        "label": "Mindset / Motivation",
        "captions": [
            "disappear for 6 months and lock in",
            "your future self is watching",
            "stay private until it's permanent",
            "discipline beats motivation every time",
            "one year can change everything",
            "they won't understand until it works",
        ],
    },
}


def get_presets_payload():
    return {
        key: {"label": val["label"], "captions": val["captions"]}
        for key, val in CAPTION_PRESETS.items()
    }


def _fallback_caption(topic: str, exclude: str = "") -> str:
    topic_l = (topic or "").lower()
    pool = []
    for key, data in CAPTION_PRESETS.items():
        if key in topic_l or any(w in topic_l for w in data["label"].lower().split()):
            pool.extend(data["captions"])
    if not pool:
        if any(w in topic_l for w in ("ocean", "water", "island", "tropical", "sun", "sand", "sea", "vacation", "paradise")):
            pool = CAPTION_PRESETS["beach"]["captions"]
        elif any(w in topic_l for w in ("car", "city", "midnight", "rain", "drive")):
            pool = CAPTION_PRESETS["night"]["captions"]
        elif any(w in topic_l for w in ("rich", "watch", "villa", "yacht", "hotel")):
            pool = CAPTION_PRESETS["luxury"]["captions"]
        elif any(w in topic_l for w in ("gym", "grind", "focus", "money", "success")):
            pool = CAPTION_PRESETS["mindset"]["captions"]
        else:
            for data in CAPTION_PRESETS.values():
                pool.extend(data["captions"])

    choices = [c for c in pool if c.lower() != (exclude or "").strip().lower()] or pool
    return random.choice(choices)


def generate_caption(topic: str = "beach", exclude: str = "") -> dict:
    """
    Generate a punchy 2-8 word on-screen hook for Reels/TikTok.
    Uses Gemini API if GEMINI_API_KEY is configured; otherwise falls back to curated presets.
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if api_key:
        prompt = (
            f"Write ONE short, viral, aesthetic on-screen text overlay caption for an Instagram Reel / TikTok "
            f"about: {topic or 'beach paradise'}.\n"
            f"Rules: 2 to 7 words max, lowercase aesthetic style (like 'definition of paradise' or "
            f"'pov: you never went back home'), no hashtags, no emojis, no quotes around it. "
            f"{f'Do not repeat: {exclude}' if exclude else ''}\n"
            f"Reply with ONLY the caption text."
        )
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"gemini-2.5-flash:generateContent?key={api_key}"
        )
        body = json.dumps({
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.95, "maxOutputTokens": 40},
        }).encode("utf-8")
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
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
                    return {"caption": text, "source": "gemini"}
        except (urllib.error.URLError, KeyError, IndexError, ValueError, TimeoutError):
            pass

    return {"caption": _fallback_caption(topic, exclude=exclude), "source": "preset"}
