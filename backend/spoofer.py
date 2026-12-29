#!/usr/bin/env python3
"""
OOPSIE spoofer — standalone copy of the Instagram/Threads + Reddit/X recipes
extracted from oopsie-spoofer-code.zip, extended with optional text overlays
(drawtext via textfile) for web/API usage.
"""

import argparse
import functools
import os
import pathlib
import random
import shutil
import subprocess
import sys
import tempfile
import textwrap
import time
import uuid
from datetime import datetime, timedelta, timezone

BASE_DIR = pathlib.Path(__file__).resolve().parent
SPOOF_FFMPEG = BASE_DIR / "bin" / "ffmpeg-9"
SPOOF_FFPROBE = BASE_DIR / "bin" / "ffprobe-9"
LOW_MEM = os.getenv("RENDER", "").lower() in ("1", "true") or os.getenv("LOW_MEM", "").lower() in ("1", "true")


def spoof_ffmpeg() -> pathlib.Path:
    if SPOOF_FFMPEG.exists():
        return SPOOF_FFMPEG
    system = shutil.which("ffmpeg")
    if not system:
        raise RuntimeError("ffmpeg not found. Put ffmpeg-9/ffprobe-9 in ./bin or install ffmpeg on PATH.")
    return pathlib.Path(system)


def spoof_ffprobe() -> pathlib.Path:
    if SPOOF_FFPROBE.exists():
        return SPOOF_FFPROBE
    system = shutil.which("ffprobe")
    return pathlib.Path(system) if system else SPOOF_FFPROBE


def find_font_path(bold: bool = True) -> str:
    """Locate a clean sans-serif font on Linux (Docker/HF Spaces) or macOS."""
    candidates = (
        [
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
            "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
            "/System/Library/Fonts/SFNS.ttf",
            "/Library/Fonts/Arial Bold.ttf",
        ]
        if bold
        else [
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
            "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
            "/Library/Fonts/Arial.ttf",
        ]
    )
    for c in candidates:
        if os.path.exists(c):
            return c
    return ""


# ---------------------------------------------------------------------------
# Instagram / Threads recipe (SPOOF_STRENGTH + build_spoof_args).
# ---------------------------------------------------------------------------
SPOOF_STRENGTH = {
    "minimal": {"trim": None,
        "rot": (-0.00526, 0.00492), "zoom": (1.00972, 1.01968), "sat": (0.98971, 1.01059),
        "bri": (-0.00519, 0.00519), "con": (0.99470, 1.00530), "hue": (-0.79803, 0.79303),
        "noise": None, "pulse": None, "pad": None,
        "speed": (0.99791, 1.00200), "vol": (-0.1702, 0.1902), "pitch": None},
    "medium": {"trim": (0.05, 0.15),
        "rot": (-0.01045, 0.01084), "zoom": (1.01981, 1.03019), "sat": (0.96864, 1.03096),
        "bri": (-0.01520, 0.01530), "con": (0.97986, 1.02014), "hue": (-1.95, 2.08325),
        "noise": (2, 0), "pulse": (0.0030, 0.0060), "pad": None,
        "speed": (0.99027, 1.01036), "vol": (-0.4988, 0.5188), "pitch": None},
    "hard": {"trim": (0.05, 0.18),
        "rot": (-0.03192, 0.03295), "zoom": (1.05864, 1.11016), "sat": (0.90189, 1.10371),
        "bri": (-0.05045, 0.05050), "con": (0.91821, 1.08410), "hue": (-8.35863, 7.98),
        "noise": (3, 5, 1, 2), "pulse": (0.0069, 0.0136), "pad": (4, 8),
        "speed": (0.94063, 1.06319), "vol": (-1.5376, 1.5576), "pitch": (0.98, 1.02)},
    "extreme": {"trim": (0.10, 0.30),
        "rot": (-0.06008, 0.06050), "zoom": (1.11926, 1.19854), "sat": (0.81486, 1.18014),
        "bri": (-0.09299, 0.09180), "con": (0.86256, 1.14150), "hue": (-16.21122, 15.80),
        "noise": (5, 10, 3, 5), "pulse": (0.0140, 0.0257), "pad": (6, 16),
        "speed": (0.90488, 1.11478), "vol": (-3.0855, 3.1155), "pitch": (0.95, 1.05)},
}

# Reddit / X strength ranges — same for both platforms.
SOCIAL_STRENGTH = {
    "minimal": {"cw": (0.9522, 0.9798), "ch": (0.9508, 0.9789),
                "ox": (0.0012, 0.0357), "oy": (0.0013, 0.0432), "noise": None,
                "bri": (-0.0149, 0.0148), "con": (0.9859, 1.0136), "sat": (0.9808, 1.0195)},
    "medium":  {"cw": (0.9020, 0.9486), "ch": (0.9002, 0.9464),
                "ox": (0.0023, 0.0964), "oy": (0.0016, 0.0946), "noise": 3,
                "bri": (-0.0274, 0.0283), "con": (0.9713, 1.0291), "sat": (0.9608, 1.0346)},
    "hard":    {"cw": (0.8705, 0.9295), "ch": (0.8705, 0.9298),
                "ox": (0.0010, 0.1094), "oy": (0.0015, 0.1235), "noise": 5,
                "bri": (-0.0443, 0.0404), "con": (0.9547, 1.0483), "sat": (0.9478, 1.0556)},
    "extreme": {"cw": (0.8436, 0.9100), "ch": (0.8423, 0.9089),
                "ox": (0.0016, 0.1393), "oy": (0.0055, 0.1382), "noise": 8,
                "bri": (-0.0460, 0.0575), "con": (0.9316, 1.0680), "sat": (0.9245, 1.0789)},
}

CAPCUT_ARTWORK = (
    '{"data":{"editType":"default","infoStickerId":"","is_ai_lyric":0,'
    '"is_aimusic_mv":0,"is_use_ai_image_generation":0,'
    '"is_use_ai_video_generation":0,"is_use_aimusic_bgm":0,'
    '"is_use_aimusic_vocal":0,"is_use_graph_chart":0,'
    '"is_use_jichuang_mode_in_ai_writer":0,"is_use_relight":0,'
    '"is_use_vc_sing_clone":1,"is_use_voice_clone":"0","motion_blur_cnt":0,'
    '"musicId":"","os":"mac","product":"vicut","stickerId":"",'
    '"videoEffectId":"","videoId":"%s","videoParams":{"be":0,"ef":0,"ft":0,'
    '"ma":0,"me":0,"mu":0,"re":0,"sp":0,"st":0,"te":0,"tx":6,"v":0,"vs":0}},'
    '"source_platform":"desktop","source_type":"vicut"}'
)


def video_duration(path: pathlib.Path) -> float:
    probe = spoof_ffprobe()
    try:
        out = subprocess.run(
            [str(probe), "-v", "error", "-show_entries", "format=duration",
             "-of", "default=nw=1:nk=1", str(path)],
            capture_output=True, text=True, timeout=30).stdout.strip()
        return float(out or 0)
    except (OSError, subprocess.SubprocessError, ValueError):
        return 0.0


@functools.lru_cache(maxsize=256)
def _audio_rate_cached(path, size, mtime):
    probe = spoof_ffprobe()
    try:
        out = subprocess.run(
            [str(probe), "-v", "error", "-select_streams", "a:0",
             "-show_entries", "stream=sample_rate", "-of", "csv=p=0", path],
            capture_output=True, text=True, timeout=30).stdout.strip()
        return int(out.split()[0]) if out else 0
    except (OSError, subprocess.SubprocessError, ValueError, IndexError):
        return 44100


def source_audio_rate(path):
    try:
        st = os.stat(path)
    except OSError:
        return 44100
    return _audio_rate_cached(str(path), st.st_size, int(st.st_mtime))


def _escape_ffmpeg_path(p: str) -> str:
    return p.replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'")


def build_drawtext_filter(text: str, position: str = "center", style: str = "classic",
                          text_file_dir: pathlib.Path = None):
    """
    Create a temporary UTF-8 text file and return (filter_str, temp_file_path).
    Using textfile avoids ffmpeg escaping bugs with quotes, apostrophes, colons, etc.
    """
    cleaned = (text or "").strip()
    if not cleaned:
        return None, None

    # Wrap long lines nicely for vertical 9:16 video
    wrapped_lines = []
    for raw_line in cleaned.splitlines():
        raw_line = raw_line.strip()
        if not raw_line:
            continue
        wrapped_lines.extend(textwrap.wrap(raw_line, width=26) or [""])
    wrapped = "\n".join(wrapped_lines)

    tmp_dir = str(text_file_dir) if text_file_dir else None
    fd, tmp_path = tempfile.mkstemp(prefix="caption_", suffix=".txt", dir=tmp_dir)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(wrapped)

    y_map = {
        "top": "h*0.18",
        "center": "(h-text_h)/2",
        "bottom": "h*0.74-text_h",
    }
    y_expr = y_map.get((position or "center").lower(), "(h-text_h)/2")

    font_path = find_font_path(bold=(style != "minimal"))
    font_part = f"fontfile='{_escape_ffmpeg_path(font_path)}':" if font_path else ""
    tf_escaped = _escape_ffmpeg_path(tmp_path)

    style_key = (style or "cover").lower()
    if style_key == "cover":
        # Solid opaque black or white banner box designed to cleanly cover existing captions behind it
        if random.random() < 0.5:
            # Crisp white bold text on solid black banner
            palette = "fontcolor=white:fontsize=max(32\\,w/15):box=1:boxcolor=black@0.97:boxborderw=28"
        else:
            # Crisp black bold text on solid white banner
            palette = "fontcolor=black:fontsize=max(32\\,w/15):box=1:boxcolor=white@0.97:boxborderw=28"
        flt = (
            f"drawtext={font_part}textfile='{tf_escaped}':"
            f"{palette}:line_spacing=12:"
            f"x=(w-text_w)/2:y={y_expr}"
        )
    elif style_key == "spin":
        # Pick a clean, high-contrast social media accent style on every render
        palettes = [
            # Bright warm yellow bold text with crisp black outline (viral Reels/TikTok style)
            "fontcolor=0xFFE047:fontsize=max(32\\,w/15):borderw=4:bordercolor=black@0.92:shadowcolor=black@0.65:shadowx=2:shadowy=3",
            # Crisp white text inside a dark frosted pill
            "fontcolor=white:fontsize=max(30\\,w/16):box=1:boxcolor=0x0B1020@0.72:boxborderw=18",
            # Clean IG white sticker card with dark charcoal text
            "fontcolor=0x111111:fontsize=max(29\\,w/17):box=1:boxcolor=white@0.94:boxborderw=16",
            # Ice-cyan tinted bold text with deep navy outline
            "fontcolor=0x7CF7FF:fontsize=max(32\\,w/15):borderw=4:bordercolor=0x07131F@0.95:shadowcolor=black@0.65:shadowx=2:shadowy=3",
            # Warm coral/sunset bold text with crisp black outline
            "fontcolor=0xFF8A7A:fontsize=max(32\\,w/15):borderw=4:bordercolor=black@0.92:shadowcolor=black@0.65:shadowx=2:shadowy=3",
        ]
        chosen = random.choice(palettes)
        flt = (
            f"drawtext={font_part}textfile='{tf_escaped}':"
            f"{chosen}:line_spacing=10:"
            f"x=(w-text_w)/2:y={y_expr}"
        )
    elif style_key == "box":
        # White text inside a rounded-look semi-transparent dark pill box
        flt = (
            f"drawtext={font_part}textfile='{tf_escaped}':"
            f"fontcolor=white:fontsize=max(28\\,w/18):line_spacing=10:"
            f"box=1:boxcolor=black@0.58:boxborderw=18:"
            f"x=(w-text_w)/2:y={y_expr}"
        )
    elif style_key == "whitebox":
        # Instagram classic white sticker label with black text
        flt = (
            f"drawtext={font_part}textfile='{tf_escaped}':"
            f"fontcolor=black:fontsize=max(28\\,w/18):line_spacing=10:"
            f"box=1:boxcolor=white@0.92:boxborderw=16:"
            f"x=(w-text_w)/2:y={y_expr}"
        )
    elif style_key == "minimal":
        # Clean subtle white text with soft drop shadow
        flt = (
            f"drawtext={font_part}textfile='{tf_escaped}':"
            f"fontcolor=white@0.95:fontsize=max(26\\,w/20):line_spacing=10:"
            f"shadowcolor=black@0.7:shadowx=2:shadowy=2:"
            f"x=(w-text_w)/2:y={y_expr}"
        )
    else:
        # "classic": bold white text with crisp black outline & subtle shadow (TikTok/IG style)
        flt = (
            f"drawtext={font_part}textfile='{tf_escaped}':"
            f"fontcolor=white:fontsize=max(30\\,w/16):line_spacing=10:"
            f"borderw=3:bordercolor=black@0.9:"
            f"shadowcolor=black@0.55:shadowx=2:shadowy=3:"
            f"x=(w-text_w)/2:y={y_expr}"
        )

    return flt, pathlib.Path(tmp_path)


# ---------------------------------------------------------------------------
# Post-encode patch: rewrite the MP4 compressor name "Lavc libx264" -> "H.264".
# ---------------------------------------------------------------------------
def _mp4_boxes(fh, start, end):
    pos = start
    while pos + 8 <= end:
        fh.seek(pos)
        hdr = fh.read(16)
        size, typ, hsz = int.from_bytes(hdr[0:4], "big"), hdr[4:8], 8
        if size == 1:
            size, hsz = int.from_bytes(hdr[8:16], "big"), 16
        elif size == 0:
            size = end - pos
        if size < hsz:
            return
        yield typ, pos, size, hsz
        pos += size


def set_iphone_compressor_name(path):
    p = str(path)
    if not p.lower().endswith((".mp4", ".mov")):
        return False
    old = b"\x0cLavc libx264".ljust(32, b"\x00")
    try:
        with open(p, "r+b") as fh:
            end = os.fstat(fh.fileno()).st_size
            for typ, pos, size, hsz in _mp4_boxes(fh, 0, end):
                if typ != b"moov":
                    continue
                for ttyp, tpos, tsize, thsz in _mp4_boxes(fh, pos + hsz, pos + size):
                    if ttyp != b"trak":
                        continue
                    for mtyp, mpos, msize, mhsz in _mp4_boxes(fh, tpos + thsz, tpos + tsize):
                        if mtyp != b"mdia":
                            continue
                        kids = list(_mp4_boxes(fh, mpos + mhsz, mpos + msize))
                        hdlr = [k for k in kids if k[0] == b"hdlr"]
                        if not hdlr:
                            continue
                        fh.seek(hdlr[0][1] + hdlr[0][3] + 8)
                        if fh.read(4) != b"vide":
                            continue
                        for ntyp, npos, nsize, nhsz in kids:
                            if ntyp != b"minf":
                                continue
                            for styp, spos, ssize, shsz in _mp4_boxes(fh, npos + nhsz, npos + nsize):
                                if styp != b"stbl":
                                    continue
                                for dtyp, dpos, dsize, dhsz in _mp4_boxes(fh, spos + shsz, spos + ssize):
                                    if dtyp != b"stsd":
                                        continue
                                    field = dpos + dhsz + 8 + 50
                                    fh.seek(field)
                                    if fh.read(32) == old:
                                        fh.seek(field)
                                        fh.write(b"\x05H.264".ljust(32, b"\x00"))
                                        return True
    except OSError:
        pass
    return False


# ---------------------------------------------------------------------------
# Instagram / Threads: build_spoof_args
# ---------------------------------------------------------------------------
def build_spoof_args(source_path, out_path, index, source_duration=None,
                     strength="medium", speed_shift=True, mirror_pct=0,
                     trim_ends=None, keep_resolution=True, trim_secs=0.0,
                     drawtext_filter=None, strip_audio=False, music_path=None):
    p = SPOOF_STRENGTH.get((strength or "medium").lower(), SPOOF_STRENGTH["medium"])
    rng = random.Random("%s|%s|%s" % (out_path, index, time.time()))

    filters = []
    if mirror_pct and rng.random() * 100 < float(mirror_pct):
        filters.append("hflip")
    zoom = rng.uniform(*p["zoom"])
    filters += [
        "rotate=%.5f:ow=iw:oh=ih:c=black:bilinear=1" % rng.uniform(*p["rot"]),
        "scale=iw*%.4f:ih*%.4f" % (zoom, zoom),
        "crop=iw/%.4f:ih/%.4f:(in_w-out_w)*%.4f:(in_h-out_h)*%.4f"
        % (zoom, zoom, rng.random(), rng.random()),
    ]
    if not keep_resolution:
        filters.append("scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920")
    filters.append("eq=saturation=%.4f:brightness=%.4f:contrast=%.4f"
                   % (rng.uniform(*p["sat"]), rng.uniform(*p["bri"]), rng.uniform(*p["con"])))
    filters.append("hue=h=%.3f" % rng.uniform(*p["hue"]))
    # On Render free tier (0.1 vCPU), per-pixel temporal noise + eval=frame pulse
    # make ffmpeg ~5x slower; skip those two heavy CPU filters in LOW_MEM mode.
    if p["noise"] and not LOW_MEM:
        n = p["noise"]
        c0 = rng.randint(n[0], n[1]) if len(n) == 4 else n[0]
        c12 = rng.randint(n[2], n[3]) if len(n) == 4 else n[1]
        filters.append("noise=c0s=%d:c0f=t+u:c1s=%d:c1f=t+u:c2s=%d:c2f=t+u" % (c0, c12, c12))
    if p["pulse"] and not LOW_MEM:
        filters.append("eq=brightness='%.4f*sin(2*PI*(t/%.3f+%.3f))':eval=frame"
                       % (rng.uniform(*p["pulse"]), rng.uniform(3.0, 5.0), rng.random()))
    if p["pad"]:
        n = rng.randint(*p["pad"])
        n -= n % 2
        g = rng.randint(0, 30)
        filters.append("pad=iw+%d:ih+%d:%d:%d:color=0x%02x%02x%02x"
                       % (n, n, n // 2, n // 2, g, g, g))
        filters.append("scale=iw-%d:ih-%d" % (n, n))
    speed = rng.uniform(*p["speed"]) if speed_shift else None
    if speed is not None:
        filters.append("setpts=%.5f*PTS" % speed)
    filters.append("scale=trunc(iw/2)*2:trunc(ih/2)*2")
    if drawtext_filter:
        filters.append(drawtext_filter)

    tr = p["trim"]
    args = [str(spoof_ffmpeg()), "-y", "-hide_banner", "-loglevel", "error"]
    dur = source_duration or 0
    explicit = float(trim_secs or 0)
    head = tail = 0.0
    if explicit > 0:
        head = explicit + (rng.uniform(*tr) if tr else 0.0)
        tail = explicit + (rng.uniform(*tr) if tr else 0.0)
        do_trim = True
    else:
        do_trim = (tr is not None) if trim_ends is None else bool(trim_ends)
        if do_trim:
            r = tr or SPOOF_STRENGTH["medium"]["trim"]
            head, tail = rng.uniform(*r), rng.uniform(*r)
    if do_trim and dur > (head + tail) + 1:
        args += ["-ss", "%.3f" % head, "-i", str(source_path),
                 "-t", "%.3f" % (dur - head - tail)]
    else:
        args += ["-i", str(source_path)]

    use_music = bool(music_path and pathlib.Path(music_path).is_file())
    if use_music:
        # Random 0-12s offset into the vibe track so every export has a unique audio fingerprint
        music_offset = rng.uniform(0.0, 12.0)
        args += ["-stream_loop", "-1", "-ss", "%.2f" % music_offset, "-i", str(music_path)]
        args += ["-map", "0:v:0", "-map", "1:a:0", "-shortest"]

    args += ["-vf", ",".join(filters)]

    if use_music:
        args += ["-af", "afade=t=in:st=0:d=0.5,volume=0.88"]
    elif strip_audio:
        args += ["-an"]
    else:
        rate = source_audio_rate(source_path)
        if rate:
            af = ["volume=%.2fdB" % rng.uniform(*p["vol"])]
            if p["pitch"]:
                r = rng.uniform(*p["pitch"])
                af += ["asetrate=%d*%.4f" % (rate, r), "atempo=%.4f" % (1.0 / r), "aresample=%d" % rate]
            if speed is not None and "%.4f" % (1.0 / speed) != "1.0000":
                af.append("atempo=%.4f" % (1.0 / speed))
            af += ["highpass=f=30", "lowpass=f=18000"]
            args += ["-af", ",".join(af)]

    has_audio_out = use_music or not strip_audio
    fake_date = "2026-04-%02dT%02d:%02d:%02d.000000Z" % (
        rng.randint(1, 27), rng.randint(0, 23), rng.randint(0, 59), rng.randint(0, 59))
    preset = "ultrafast" if LOW_MEM else "fast"
    args += [
        "-c:v", "libx264", "-preset", preset, "-crf", "23",
        "-pix_fmt", "yuv420p", "-profile:v", "high", "-level", "4.1",
    ]
    if LOW_MEM:
        args += ["-threads", "1"]
    if has_audio_out:
        args += ["-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2"]
    args += [
        "-bsf:v", "filter_units=remove_types=6",
        "-flags", "+bitexact", "-fflags", "+bitexact",
        "-map_metadata", "-1", "-map_chapters", "-1",
        "-movflags", "use_metadata_tags+faststart",
        "-metadata", "creation_time=" + fake_date,
        "-metadata", "com.apple.quicktime.artwork=" + (CAPCUT_ARTWORK % uuid.uuid4()),
        "-metadata:s:v:0", "handler_name=Core Media Video",
    ]
    if has_audio_out:
        args += ["-metadata:s:a:0", "handler_name=Core Media Audio"]
    args += [
        "-f", "mp4",
        str(out_path),
    ]
    return args


# ---------------------------------------------------------------------------
# Reddit / X (Twitter): build_social_spoof_args
# ---------------------------------------------------------------------------
def build_social_spoof_args(source_path, out_path, index, platform="reddit",
                            strength="medium", mirror=False, trim_secs=0.0,
                            source_duration=None, drawtext_filter=None,
                            strip_audio=False):
    P = SOCIAL_STRENGTH.get(strength) or SOCIAL_STRENGTH["medium"]
    rng = random.Random("%s|%s|%s" % (out_path, index, time.time()))
    filters = []
    if mirror:
        filters.append("hflip")
    filters.append("crop=iw*%.4f:ih*%.4f:iw*%.4f:ih*%.4f" % (
        rng.uniform(*P["cw"]), rng.uniform(*P["ch"]),
        rng.uniform(*P["ox"]), rng.uniform(*P["oy"])))
    filters.append("eq=brightness=%.4f:contrast=%.4f:saturation=%.4f" % (
        rng.uniform(*P["bri"]), rng.uniform(*P["con"]), rng.uniform(*P["sat"])))
    if P["noise"]:
        filters.append("noise=c0s=%d:c0f=t+u" % P["noise"])
    filters.append("scale=trunc(iw/2)*2:trunc(ih/2)*2")
    if drawtext_filter:
        filters.append(drawtext_filter)

    fake_date = (datetime.now(timezone.utc)
                 - timedelta(days=rng.randint(30, 180),
                             seconds=rng.randint(0, 86399))).strftime("%Y-%m-%dT%H:%M:%S.000000Z")

    args = [str(spoof_ffmpeg()), "-y", "-hide_banner", "-loglevel", "error"]
    t = max(0.0, min(1.0, float(trim_secs or 0)))
    dur = source_duration or 0
    if t > 0 and dur > (2 * t) + 1:
        args += ["-ss", "%.3f" % t, "-i", str(source_path), "-t", "%.3f" % (dur - 2 * t)]
    else:
        args += ["-i", str(source_path)]
    args += ["-map", "0:v:0"]
    if strip_audio:
        args += ["-an"]
    else:
        args += ["-map", "0:a?"]
    preset = "ultrafast" if LOW_MEM else "fast"
    args += [
        "-vf", ",".join(filters),
        "-c:v", "libx264", "-preset", preset, "-crf", "23",
        "-pix_fmt", "yuv420p",
    ]
    if LOW_MEM:
        args += ["-threads", "1"]
    if not strip_audio:
        args += ["-c:a", "aac", "-b:a", "160k"]
    args += [
        "-map_metadata", "-1", "-map_chapters", "-1",
        "-movflags", "+faststart",
        "-metadata", "creation_time=" + fake_date,
        str(out_path),
    ]
    return args


def spoof_single_variant(source, out_path, index, platform="instagram", strength="medium",
                         speed_shift=True, mirror_pct=0, trim_secs=0.0,
                         keep_resolution=True, source_duration=None,
                         text_overlay="", text_position="center", text_style="classic",
                         strip_audio=False, music_path=None):
    source = pathlib.Path(source).resolve()
    out_path = pathlib.Path(out_path).resolve()
    dur = source_duration if source_duration is not None else video_duration(source)

    dt_filter, tmp_text_file = build_drawtext_filter(
        text_overlay, position=text_position, style=text_style, text_file_dir=out_path.parent
    )
    try:
        if platform in ("reddit", "twitter", "x"):
            args = build_social_spoof_args(
                source, out_path, index, platform=platform, strength=strength,
                mirror=bool(mirror_pct), trim_secs=trim_secs, source_duration=dur,
                drawtext_filter=dt_filter, strip_audio=strip_audio,
            )
        else:
            args = build_spoof_args(
                source, out_path, index, source_duration=dur, strength=strength,
                speed_shift=speed_shift, mirror_pct=mirror_pct, trim_secs=trim_secs,
                keep_resolution=keep_resolution, drawtext_filter=dt_filter,
                strip_audio=strip_audio, music_path=music_path,
            )
        proc = subprocess.run(args, capture_output=True, text=True)
        if proc.returncode != 0:
            raise RuntimeError(f"ffmpeg exited with {proc.returncode}: {proc.stderr.strip()}")
        set_iphone_compressor_name(out_path)
        return out_path
    finally:
        if tmp_text_file and tmp_text_file.exists():
            try:
                tmp_text_file.unlink()
            except OSError:
                pass


def smart_snip_video(source_path: pathlib.Path, out_path: pathlib.Path,
                     duration: float = 0.0, target_secs: float = 12.0) -> tuple:
    """
    Dynamic multi-cut zoom editor:
    - Long clips (>14.5s): snips 4 dynamic highlight cuts (hook, build, peak, outro)
      with alternating zoom punch-ins (1.00x -> 1.08x -> 1.02x -> 1.10x) into a ~12s Reel.
    - Short clips (5s..14.5s): splits at the midpoint with a crisp +8% zoom punch-in cut
      on the second half so every clip feels freshly edited.
    Returns (resulting_path, was_snipped, new_duration).
    """
    dur = duration or video_duration(source_path)
    if dur < 5.0:
        return source_path, False, dur

    ff = str(spoof_ffmpeg())
    rng = random.Random(f"{source_path.name}|{time.time()}")

    if dur <= 14.5:
        # Short clip: 2-part dynamic zoom punch-in cut (first half normal, second half +8% punch-in)
        mid = dur * rng.uniform(0.42, 0.55)
        segments = [
            (0.0, mid, 1.00),
            (mid, max(1.0, dur - mid), 1.08),
        ]
    else:
        num_cuts = 4
        seg_len = max(2.2, min(3.4, target_secs / num_cuts))
        anchors = [0.06, 0.30, 0.56, 0.80]
        zooms = [1.00, 1.08, 1.02, 1.10]
        segments = []
        last_start = -1.0
        for a, zm in zip(anchors, zooms):
            jitter = rng.uniform(-0.03, 0.03)
            st = max(0.2, min(dur - seg_len - 0.2, dur * (a + jitter)))
            if last_start >= 0 and st < last_start + seg_len * 0.7:
                st = min(dur - seg_len - 0.1, last_start + seg_len)
            last_start = st
            segments.append((st, seg_len, zm))

    tmp_dir = out_path.parent / f"snip_{uuid.uuid4().hex[:6]}"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    seg_files = []
    preset = "ultrafast" if LOW_MEM else "fast"

    try:
        for idx, (st, slen, zm) in enumerate(segments, 1):
            seg_out = tmp_dir / f"seg_{idx}.mp4"
            vf_parts = []
            if zm > 1.001:
                vf_parts.append(f"scale=iw*{zm:.3f}:ih*{zm:.3f}")
                vf_parts.append(f"crop=iw/{zm:.3f}:ih/{zm:.3f}")
            vf_parts.append("scale=trunc(iw/2)*2:trunc(ih/2)*2")
            cmd = [
                ff, "-y", "-hide_banner", "-loglevel", "error",
                "-ss", f"{st:.3f}", "-i", str(source_path), "-t", f"{slen:.3f}",
                "-vf", ",".join(vf_parts),
                "-c:v", "libx264", "-preset", preset, "-crf", "22", "-pix_fmt", "yuv420p",
                "-r", "30", "-an",
            ]
            if LOW_MEM:
                cmd += ["-threads", "1"]
            cmd.append(str(seg_out))
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
            if r.returncode == 0 and seg_out.is_file() and seg_out.stat().st_size > 1024:
                seg_files.append(seg_out)

        if len(seg_files) < 2:
            return source_path, False, dur

        list_file = tmp_dir / "concat.txt"
        list_file.write_text(
            "\n".join(f"file '{sf.as_posix()}'" for sf in seg_files),
            encoding="utf-8",
        )
        concat_cmd = [
            ff, "-y", "-hide_banner", "-loglevel", "error",
            "-f", "concat", "-safe", "0", "-i", str(list_file),
            "-c", "copy", str(out_path),
        ]
        rc = subprocess.run(concat_cmd, capture_output=True, text=True, timeout=45)
        if rc.returncode != 0 or not out_path.is_file():
            return source_path, False, dur

        new_dur = video_duration(out_path) or sum(s[1] for s in segments)
        return out_path, True, new_dur
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def extract_keyframes(source_path: pathlib.Path, dest_dir: pathlib.Path, duration: float = 0.0) -> list:
    """Extract up to 3 lightweight JPEG keyframes (15%, 50%, 85%) for video analysis."""
    dur = duration or video_duration(source_path) or 3.0
    timestamps = [max(0.1, dur * f) for f in (0.15, 0.5, 0.85)]
    frames = []
    ff = str(spoof_ffmpeg())
    for idx, ts in enumerate(timestamps, 1):
        out_jpg = dest_dir / f"frame_{idx}.jpg"
        r = subprocess.run(
            [ff, "-y", "-hide_banner", "-loglevel", "error",
             "-ss", f"{ts:.2f}", "-i", str(source_path),
             "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "6", str(out_jpg)],
            capture_output=True, timeout=20,
        )
        if r.returncode == 0 and out_jpg.is_file() and out_jpg.stat().st_size > 0:
            frames.append(out_jpg)
    return frames


def sample_frame_rgb(video_path: pathlib.Path, duration: float = 0.0) -> tuple:
    """Return average (r, g, b) of the midpoint frame using ffmpeg (stdlib-only)."""
    ts = max(0.1, (duration or video_duration(video_path) or 2.0) * 0.5)
    try:
        r = subprocess.run(
            [str(spoof_ffmpeg()), "-hide_banner", "-loglevel", "error",
             "-ss", f"{ts:.2f}", "-i", str(video_path),
             "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
            capture_output=True, timeout=15,
        )
        if r.returncode == 0 and len(r.stdout) >= 3:
            return r.stdout[0], r.stdout[1], r.stdout[2]
    except (OSError, subprocess.SubprocessError):
        pass
    return (128, 128, 128)


def _gray_signature(video_path: pathlib.Path, ts: float) -> bytes:
    """Extract a 16x16 grayscale raw frame (256 bytes) for fast perceptual comparison."""
    try:
        r = subprocess.run(
            [str(spoof_ffmpeg()), "-hide_banner", "-loglevel", "error",
             "-ss", f"{ts:.2f}", "-i", str(video_path),
             "-frames:v", "1", "-vf", "scale=16:16,format=gray",
             "-f", "rawvideo", "pipe:1"],
            capture_output=True, timeout=15,
        )
        if r.returncode == 0 and len(r.stdout) >= 256:
            return r.stdout[:256]
    except (OSError, subprocess.SubprocessError):
        pass
    return b""


def compute_change_score(original_path: pathlib.Path, variant_path: pathlib.Path,
                         orig_dur: float = 0.0) -> int:
    """
    Measure how visually transformed a variant is compared to the original (0-99).
    Combines 16x16 structural pixel delta, horizontal dHash distance, and duration delta.
    """
    dur_o = orig_dur or video_duration(original_path) or 2.0
    dur_v = video_duration(variant_path) or dur_o

    sig_o = _gray_signature(original_path, max(0.1, dur_o * 0.5))
    sig_v = _gray_signature(variant_path, max(0.1, dur_v * 0.5))
    if not sig_o or not sig_v:
        return 70

    # Mean absolute pixel difference (0..255)
    mad = sum(abs(a - b) for a, b in zip(sig_o, sig_v)) / 256.0
    # Horizontal gradient dHash bits (16 rows x 15 pairs = 240 bits)
    hamming = 0
    for row in range(16):
        base = row * 16
        for col in range(15):
            bo = sig_o[base + col] < sig_o[base + col + 1]
            bv = sig_v[base + col] < sig_v[base + col + 1]
            if bo != bv:
                hamming += 1
    dhash_ratio = hamming / 240.0  # ~0.50 when mirrored or heavily transformed

    # Duration/speed shift contribution
    dur_delta = abs(dur_o - dur_v) / max(dur_o, 1.0)

    # Combine into a crisp 55..99 score that strongly rewards real visual transformation
    raw = (dhash_ratio * 115.0) + (min(mad, 80.0) / 80.0 * 35.0) + (min(dur_delta, 0.2) / 0.2 * 10.0)
    return max(50, min(99, int(round(45 + raw * 0.55))))


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def spoof(source, out_dir, count, platform, strength, speed_shift, mirror_pct,
          mirror_on, trim_secs, keep_resolution, text_overlay="",
          text_position="center", text_style="classic"):
    source = pathlib.Path(source).expanduser().resolve()
    out_dir = pathlib.Path(out_dir).expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    if not source.is_file():
        sys.exit(f"input not found: {source}")
    dur = video_duration(source)
    stem, ext = source.stem, ".mp4"
    for i in range(1, count + 1):
        out = out_dir / f"{stem}_v{i:03d}{ext}"
        print(f"[{i}/{count}] -> {out.name}", flush=True)
        try:
            spoof_single_variant(
                source, out, i, platform=platform, strength=strength,
                speed_shift=speed_shift,
                mirror_pct=mirror_pct if platform not in ("reddit", "twitter", "x") else (100 if mirror_on else 0),
                trim_secs=trim_secs, keep_resolution=keep_resolution,
                source_duration=dur, text_overlay=text_overlay,
                text_position=text_position, text_style=text_style,
            )
        except RuntimeError as exc:
            print(f"  {exc} — skipping", flush=True)


def main():
    ap = argparse.ArgumentParser(description="OOPSIE spoofer — Instagram/Threads + Reddit/X recipes")
    ap.add_argument("source", help="input video file")
    ap.add_argument("out_dir", help="where to write the variants")
    ap.add_argument("-n", "--count", type=int, default=5, help="variants to make (default 5)")
    ap.add_argument("--platform", choices=["instagram", "threads", "reddit", "twitter", "x"],
                    default="instagram")
    ap.add_argument("-s", "--strength", choices=["minimal", "medium", "hard", "extreme"],
                    default="medium")
    ap.add_argument("--no-speed", dest="speed_shift", action="store_false",
                    help="Instagram only: skip the speed shift")
    ap.add_argument("--mirror", type=float, default=0,
                    help="Instagram: mirror percentage (0-100). Reddit/X: pass any non-zero to flip all.")
    ap.add_argument("--trim", type=float, default=0.0,
                    help="seconds to trim from each side")
    ap.add_argument("--no-keep-res", dest="keep_resolution", action="store_false",
                    help="Instagram only: force 1080x1920 output")
    ap.add_argument("--text", default="", help="optional text overlay")
    ap.add_argument("--text-pos", choices=["top", "center", "bottom"], default="center")
    ap.add_argument("--text-style", choices=["classic", "box", "whitebox", "minimal"], default="classic")
    a = ap.parse_args()
    spoof(a.source, a.out_dir, a.count, a.platform, a.strength,
          a.speed_shift, a.mirror, bool(a.mirror), a.trim, a.keep_resolution,
          a.text, a.text_pos, a.text_style)


if __name__ == "__main__":
    main()
