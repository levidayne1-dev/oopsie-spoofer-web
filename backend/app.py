"""
FastAPI backend for OOPSIE Studio — Autopilot TikTok/IG Link Downloader,
Video-Aware Auto-Captioner, and 6-Variant Best-Pick Spoofer.
"""

from __future__ import annotations

import json
import os
import pathlib
import re
import shutil
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from typing import Optional

import yt_dlp
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

import captions
import spoofer

JOB_ROOT = pathlib.Path(os.getenv("JOB_ROOT", "/tmp/oopsie_jobs"))
JOB_ROOT.mkdir(parents=True, exist_ok=True)
JOB_TTL_SECONDS = 3600
MAX_VARIANTS = 10

SOUNDS_DIR = pathlib.Path(__file__).resolve().parent / "sounds"

app = FastAPI(title="OOPSIE Studio API", version="3.1.0")

allowed_origins = [
    o.strip() for o in os.getenv("ALLOWED_ORIGINS", "*").split(",") if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

executor = ThreadPoolExecutor(max_workers=1 if spoofer.LOW_MEM else 2)
jobs_lock = threading.Lock()
jobs: dict[str, dict] = {}


def _cleanup_old_jobs():
    now = time.time()
    expired = []
    with jobs_lock:
        for jid, info in list(jobs.items()):
            if now - info.get("created_at", now) > JOB_TTL_SECONDS:
                expired.append(jid)
                jobs.pop(jid, None)
    for jid in expired:
        shutil.rmtree(JOB_ROOT / jid, ignore_errors=True)


def _update_job(job_id: str, **kwargs):
    with jobs_lock:
        if job_id in jobs:
            jobs[job_id].update(kwargs)


def _sanitize_filename(name: str) -> str:
    stem = pathlib.Path(name).stem
    safe = re.sub(r"[^a-zA-Z0-9_-]+", "_", stem).strip("_")
    return (safe or "video")[:40]


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _resolve_tiktok_id(url: str) -> tuple[str, str]:
    """
    Resolve short TikTok share links (/t/..., vm.tiktok.com, vt.tiktok.com)
    into (resolved_url, numeric_video_id).
    """
    m = re.search(r"/(?:video|photo)/(\d+)", url)
    if m:
        return url, m.group(1)
    opener = urllib.request.build_opener(_NoRedirect)
    current = url
    for _ in range(4):
        req = urllib.request.Request(
            current,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) "
                    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
                )
            },
        )
        try:
            opener.open(req, timeout=10)
            break
        except urllib.error.HTTPError as e:
            loc = e.headers.get("Location")
            if loc and e.code in (301, 302, 303, 307, 308):
                current = urllib.parse.urljoin(current, loc)
                m = re.search(r"/(?:video|photo)/(\d+)", current)
                if m:
                    return current, m.group(1)
            else:
                break
        except Exception:
            break
    return current, ""


def _download_mp4_url(media_url: str, out_path: pathlib.Path, referer: str = "https://www.tikwm.com/") -> bool:
    req = urllib.request.Request(
        media_url,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) "
                "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
            ),
            "Referer": referer,
            "Accept": "*/*",
        },
    )
    with urllib.request.urlopen(req, timeout=45) as resp, open(out_path, "wb") as fh:
        shutil.copyfileobj(resp, fh)
    return out_path.is_file() and out_path.stat().st_size > 10_000


def _download_tiktok_tikwm(url: str, dest_dir: pathlib.Path) -> tuple[pathlib.Path, str, str]:
    """
    Multi-cascade watermark-free TikTok downloader:
      1) tikwm.com JSON API (POST then GET) trying play, hdplay, proxy play, wmplay
      2) Direct video ID extraction from redirect -> tikwm proxy media endpoint
    Returns (file_path, safe_stem, raw_title).
    """
    resolved_url, vid_id = _resolve_tiktok_id(url)
    out_path = dest_dir / "source.mp4"
    raw_title = ""
    candidates: list[tuple[str, str]] = []

    # Step 1: Try tikwm JSON API (POST, then GET fallback)
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "application/json, text/plain, */*",
        "Referer": "https://www.tikwm.com/",
        "Origin": "https://www.tikwm.com",
    }
    payload = None
    for method in ("POST", "GET"):
        try:
            if method == "POST":
                body = urllib.parse.urlencode({"url": resolved_url, "hd": "1"}).encode("utf-8")
                req = urllib.request.Request(
                    "https://www.tikwm.com/api/",
                    data=body,
                    headers={**headers, "Content-Type": "application/x-www-form-urlencoded"},
                )
            else:
                qs = urllib.parse.urlencode({"url": resolved_url, "hd": "1"})
                req = urllib.request.Request(f"https://www.tikwm.com/api/?{qs}", headers=headers)
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                if data.get("code") == 0 and data.get("data"):
                    payload = data["data"]
                    break
        except Exception:
            continue

    if payload:
        vid_id = str(payload.get("id") or vid_id or "tiktok")
        raw_title = (payload.get("title") or "").strip()
        # Prefer standard play & tikwm proxy first (hdplay CDN sometimes returns 403 to cloud IPs)
        for key in ("play", "hdplay", "wmplay"):
            u = payload.get(key)
            if u:
                candidates.append((u, "https://www.tiktok.com/"))

    # Step 2: Always add tikwm direct proxy media URLs when we have the numeric ID
    if vid_id and vid_id.isdigit():
        candidates.append((f"https://www.tikwm.com/video/media/play/{vid_id}.mp4", "https://www.tikwm.com/"))
        candidates.append((f"https://www.tikwm.com/video/media/hdplay/{vid_id}.mp4", "https://www.tikwm.com/"))

    last_err = "no candidate URLs"
    for media_url, ref in candidates:
        try:
            if _download_mp4_url(media_url, out_path, referer=ref):
                return out_path, _sanitize_filename(vid_id or "tiktok"), raw_title
        except Exception as exc:
            last_err = str(exc)
            continue

    raise RuntimeError(f"tikwm download failed ({last_err[:120]})")


def _download_ytdlp(url: str, dest_dir: pathlib.Path) -> tuple[pathlib.Path, str, str]:
    """Download via yt-dlp (Instagram Reels, TikTok fallback, etc.)."""
    out_tmpl = str(dest_dir / "source.%(ext)s")
    ydl_opts = {
        "outtmpl": out_tmpl,
        "format": "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/best",
        "merge_output_format": "mp4",
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 30,
        "retries": 3,
        "http_headers": {
            "User-Agent": (
                "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) "
                "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
            )
        },
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=True)
        raw_title = (info.get("title") or info.get("description") or "").strip()
        vid_id = str(info.get("id") or "clip")

    candidates = sorted(
        [p for p in dest_dir.iterdir() if p.is_file() and p.name.startswith("source.")],
        key=lambda p: p.stat().st_size,
        reverse=True,
    )
    if not candidates:
        raise RuntimeError("Download finished but no video file was produced.")
    return candidates[0], _sanitize_filename(vid_id), raw_title


def _download_from_url(url: str, dest_dir: pathlib.Path) -> tuple[pathlib.Path, str, str]:
    """Smart link fetcher: uses tikwm for TikTok (cloud-IP safe), yt-dlp for IG & fallback."""
    url_l = url.lower()
    errors = []

    if "tiktok.com" in url_l:
        try:
            return _download_tiktok_tikwm(url, dest_dir)
        except Exception as exc:
            errors.append(f"tikwm: {exc}")

    try:
        return _download_ytdlp(url, dest_dir)
    except Exception as exc:
        errors.append(f"yt-dlp: {exc}")

    joined = " | ".join(errors)
    raise RuntimeError(f"Could not download link ({joined[:260]}). Try Upload Video if the post is private.")


def _run_job(
    job_id: str,
    url: Optional[str],
    uploaded_path: Optional[pathlib.Path],
    base_stem: str,
    platform: str,
    strength: str,
    count: int,
    speed_shift: bool,
    mirror_pct: float,
    trim_secs: float,
    keep_resolution: bool,
    text_overlay: str,
    auto_caption: bool,
    text_position: str,
    text_style: str,
    strip_audio: bool,
    audio_mode: str,
    direct_media_url: Optional[str] = None,
    direct_title: str = "",
    smart_snip: bool = True,
    niche: str = "auto",
):
    job_dir = JOB_ROOT / job_id
    out_dir = job_dir / "out"
    frames_dir = job_dir / "frames"
    out_dir.mkdir(parents=True, exist_ok=True)
    frames_dir.mkdir(parents=True, exist_ok=True)

    try:
        raw_title = direct_title or ""
        source_path = None
        stem = base_stem

        if direct_media_url:
            _update_job(job_id, status="downloading", stage="Fetching watermark-free video...")
            candidate_path = job_dir / "source.mp4"
            try:
                if _download_mp4_url(direct_media_url, candidate_path, referer="https://www.tiktok.com/"):
                    source_path = candidate_path
            except Exception:
                source_path = None

        if source_path is None and url:
            _update_job(job_id, status="downloading", stage="Fetching watermark-free video...")
            source_path, fetched_stem, fetched_title = _download_from_url(url, job_dir)
            stem = fetched_stem or base_stem
            if fetched_title and not raw_title:
                raw_title = fetched_title
        elif source_path is None and uploaded_path and uploaded_path.exists():
            source_path = uploaded_path
            stem = base_stem

        if source_path is None:
            raise RuntimeError("No video URL or uploaded file provided.")

        dur = spoofer.video_duration(source_path)

        # Smart Snip: >14.5s -> 4-cut 12s highlight; <=14.5s -> single-pass spoof (2x faster!)
        was_snipped = False
        if smart_snip and dur > 14.5:
            _update_job(
                job_id,
                status="analyzing",
                stage=f"Smart-snipping {round(dur)}s clip into a 12s highlight edit...",
            )
            snipped_path = job_dir / "snipped.mp4"
            source_path, was_snipped, dur = spoofer.smart_snip_video(
                source_path, snipped_path, duration=dur, target_secs=12.0
            )

        # Detect vibe (or honor chosen competitor niche: nba / nfl / gaming)
        _update_job(job_id, status="analyzing", stage="Picking viral hook & matching sound...")
        frames = spoofer.extract_keyframes(source_path, frames_dir, duration=dur)
        avg_rgb = spoofer.sample_frame_rgb(source_path, duration=dur)
        cap_res = captions.analyze_and_caption(
            frame_paths=frames,
            source_title=raw_title,
            avg_rgb=avg_rgb,
            niche=niche,
        )
        detected_vibe = cap_res.get("vibe", "aesthetic") or "aesthetic"

        if text_overlay:
            chosen_caption = text_overlay
            caption_source = "custom"
        elif auto_caption:
            chosen_caption = cap_res["caption"]
            caption_source = cap_res["source"]
        else:
            chosen_caption = ""
            caption_source = "none"

        # Resolve audio mode: map sports/gaming niches to high-energy trap/cinematic tracks
        vibe_sound_map = {
            "nba": "night",
            "nfl": "mindset",
            "gaming": "night",
        }
        effective_audio_mode = "mute" if strip_audio else (audio_mode or "auto_music")
        music_path = None
        sound_label = ""
        if effective_audio_mode == "auto_music":
            track_name = vibe_sound_map.get(detected_vibe, detected_vibe)
            candidate = SOUNDS_DIR / f"{track_name}.mp3"
            if not candidate.is_file():
                candidate = SOUNDS_DIR / "aesthetic.mp3"
            if candidate.is_file():
                music_path = candidate
                sound_label = f"{detected_vibe} hype" if detected_vibe in vibe_sound_map else f"{candidate.stem} vibe"
        elif effective_audio_mode == "mute":
            sound_label = "muted (add in-app sound)"
        else:
            sound_label = "original audio"

        _update_job(
            job_id,
            status="processing",
            stage=f"Generating {count} unique variant(s)...",
            duration=round(dur, 2),
            auto_caption=chosen_caption,
            caption_source=caption_source,
            detected_vibe=detected_vibe,
            sound_label=sound_label,
            was_snipped=was_snipped,
        )

        engine_platform = "instagram" if platform == "tiktok" else platform
        produced_files = []

        for i in range(1, count + 1):
            _update_job(
                job_id,
                stage=(
                    "Evaluated 6 recipes — rendering #1 most changed video..."
                    if count == 1
                    else f"Editing & scoring variant {i}/{count}..."
                ),
            )
            # Never mirror/flip video unless mirror_pct is explicitly > 0 (protects existing on-screen text)
            v_mirror = float(mirror_pct or 0.0)
            out_name = f"{stem}_v{i:03d}.mp4"
            out_path = out_dir / out_name

            spoofer.spoof_single_variant(
                source=source_path,
                out_path=out_path,
                index=i,
                platform=engine_platform,
                strength=strength,
                speed_shift=speed_shift,
                mirror_pct=v_mirror,
                trim_secs=trim_secs,
                keep_resolution=keep_resolution,
                source_duration=dur,
                text_overlay=chosen_caption,
                text_position=text_position,
                text_style=text_style,
                strip_audio=(effective_audio_mode == "mute"),
                music_path=music_path,
            )
            score = spoofer.compute_change_score(source_path, out_path, orig_dur=dur)
            produced_files.append({
                "name": out_name,
                "size_bytes": out_path.stat().st_size,
                "caption": chosen_caption,
                "change_score": score,
                "mirrored": v_mirror >= 50,
            })
            _update_job(
                job_id,
                completed=i,
                files=list(produced_files),
            )

        # Rank variants by highest transformation score and pick the #1 Best Video
        ranked = sorted(produced_files, key=lambda x: x["change_score"], reverse=True)
        best_file = ranked[0] if ranked else None

        zip_path = job_dir / f"{stem}_variants.zip"
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
            for f in ranked:
                zf.write(out_dir / f["name"], arcname=f["name"])

        _update_job(
            job_id,
            status="done",
            stage=f"Best pick ready ({best_file['change_score']}% transformed)" if best_file else "Done",
            files=ranked,
            best_file=best_file,
            zip_name=zip_path.name,
        )
    except Exception as exc:
        _update_job(job_id, status="error", error=str(exc), stage="Failed")


class CaptionRequest(BaseModel):
    topic: str = "beach"
    exclude: str = ""


class ProfileScanRequest(BaseModel):
    profile: str
    scan_limit: int = 100
    top_n: int = 10


def _normalize_profile_url(raw: str) -> str:
    s = (raw or "").strip()
    if not s:
        raise ValueError("Enter a TikTok @username or page URL.")

    # Pull first URL if user pasted extra share text around the link
    url_match = re.search(r"https?://[^\s]+", s)
    if url_match:
        s = url_match.group(0).rstrip(").,;")
    elif "tiktok.com/" in s.lower() and not s.lower().startswith("http"):
        s = "https://" + s.lstrip("/")

    # Unwrap TikTok short share links (/t/..., vm.tiktok.com, vt.tiktok.com)
    if re.search(r"tiktok\.com/t/|(?:vm|vt)\.tiktok\.com/", s, re.IGNORECASE):
        resolved, _ = _resolve_tiktok_id(s)
        if resolved:
            s = resolved

    # Extract clean @username from any TikTok profile or video URL (stripping ?_t=... query params)
    m = re.search(r"tiktok\.com/@([A-Za-z0-9._-]+)", s, re.IGNORECASE)
    if m:
        return f"https://www.tiktok.com/@{m.group(1)}"

    # Allow YouTube Shorts channels or other direct http URLs as-is
    if s.startswith("http://") or s.startswith("https://"):
        return s.split("?")[0]

    # Plain @username or username
    handle = s.lstrip("@").strip().split()[0].strip("/")
    return f"https://www.tiktok.com/@{handle}"


@app.post("/api/profile/top")
def api_profile_top(req: ProfileScanRequest):
    """
    Scan up to scan_limit (max 100) recent videos from a TikTok profile (or YouTube Shorts channel),
    rank them by view_count, and return the top_n (1-25) most viewed video URLs.
    """
    try:
        profile_url = _normalize_profile_url(req.profile)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    scan_limit = max(10, min(100, int(req.scan_limit or 100)))
    top_n = max(1, min(25, int(req.top_n or 10)))

    ydl_opts = {
        "extract_flat": True,
        "quiet": True,
        "no_warnings": True,
        "playlistend": scan_limit,
        "socket_timeout": 25,
    }
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(profile_url, download=False)
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not scan page ({str(exc)[:180]}). Make sure the TikTok page is public.",
        ) from exc

    entries = (info or {}).get("entries") or []
    videos = []
    for e in entries:
        if not isinstance(e, dict):
            continue
        vid_url = e.get("url") or e.get("webpage_url") or ""
        if not vid_url:
            continue
        videos.append({
            "url": vid_url,
            "title": str(e.get("title") or "")[:100],
            "views": int(e.get("view_count") or 0),
        })

    if not videos:
        raise HTTPException(status_code=404, detail="No public videos found on that page.")

    # Sort descending by view count and pick top N
    videos.sort(key=lambda x: x["views"], reverse=True)
    top_videos = videos[:top_n]

    return {
        "profile_url": profile_url,
        "scanned": len(videos),
        "top_n": len(top_videos),
        "videos": top_videos,
    }


@app.get("/health")
def health():
    ffmpeg_ok = True
    try:
        spoofer.spoof_ffmpeg()
    except RuntimeError:
        ffmpeg_ok = False
    return {
        "ok": True,
        "ffmpeg": ffmpeg_ok,
        "gemini_enabled": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "version": "3.1.0",
    }


@app.get("/api/presets")
def api_presets():
    return {
        "presets": captions.get_presets_payload(),
        "platforms": ["instagram", "tiktok", "threads", "reddit", "x"],
        "strengths": ["minimal", "medium", "hard", "extreme"],
        "text_positions": ["top", "center", "bottom"],
        "text_styles": ["classic", "box", "whitebox", "minimal"],
    }


@app.post("/api/captions/generate")
def api_generate_caption(req: CaptionRequest):
    return captions.generate_caption(topic=req.topic, exclude=req.exclude)


@app.post("/api/process")
async def api_process(
    url: Optional[str] = Form(default=None),
    file: Optional[UploadFile] = File(default=None),
    platform: str = Form(default="instagram"),
    strength: str = Form(default="hard"),
    count: int = Form(default=1),
    speed_shift: bool = Form(default=True),
    mirror_pct: float = Form(default=0.0),
    trim_secs: float = Form(default=0.0),
    keep_resolution: bool = Form(default=True),
    text_overlay: str = Form(default=""),
    auto_caption: bool = Form(default=True),
    text_position: str = Form(default="top"),
    text_style: str = Form(default="cover"),
    strip_audio: bool = Form(default=False),
    audio_mode: str = Form(default="auto_music"),
    direct_media_url: Optional[str] = Form(default=None),
    direct_title: str = Form(default=""),
    smart_snip: bool = Form(default=True),
    niche: str = Form(default="auto"),
):
    _cleanup_old_jobs()

    clean_url = (url or "").strip()
    if not clean_url and file is None:
        raise HTTPException(status_code=400, detail="Paste a TikTok/Instagram link or upload a video.")

    count = max(1, min(MAX_VARIANTS, int(count)))
    platform = platform.lower().strip()
    if platform not in ("instagram", "tiktok", "threads", "reddit", "twitter", "x"):
        platform = "instagram"
    if strength not in ("minimal", "medium", "hard", "extreme"):
        strength = "hard"

    job_id = uuid.uuid4().hex[:12]
    job_dir = JOB_ROOT / job_id
    job_dir.mkdir(parents=True, exist_ok=True)

    uploaded_path = None
    base_stem = "clip"
    if file is not None:
        ext = pathlib.Path(file.filename or "upload.mp4").suffix or ".mp4"
        base_stem = _sanitize_filename(file.filename or "upload")
        uploaded_path = job_dir / f"upload{ext}"
        with open(uploaded_path, "wb") as fh:
            shutil.copyfileobj(file.file, fh)

    with jobs_lock:
        jobs[job_id] = {
            "job_id": job_id,
            "status": "queued",
            "stage": "Starting autopilot...",
            "total": count,
            "completed": 0,
            "files": [],
            "best_file": None,
            "auto_caption": "",
            "caption_source": "",
            "detected_vibe": "",
            "zip_name": None,
            "error": None,
            "created_at": time.time(),
        }

    executor.submit(
        _run_job,
        job_id,
        clean_url or None,
        uploaded_path,
        base_stem,
        platform,
        strength,
        count,
        speed_shift,
        mirror_pct,
        trim_secs,
        keep_resolution,
        text_overlay.strip(),
        auto_caption,
        text_position,
        text_style,
        strip_audio,
        audio_mode,
        (direct_media_url or "").strip() or None,
        direct_title.strip(),
        smart_snip,
        niche.strip().lower(),
    )
    return {"job_id": job_id}


@app.get("/api/jobs/{job_id}")
def api_job_status(job_id: str):
    with jobs_lock:
        info = jobs.get(job_id)
        if not info:
            raise HTTPException(status_code=404, detail="Job not found or expired.")
        return dict(info)


@app.get("/api/jobs/{job_id}/files/{filename}")
def api_download_file(job_id: str, filename: str, download: int = 0):
    safe_name = pathlib.Path(filename).name
    target = JOB_ROOT / job_id / "out" / safe_name
    if not target.is_file():
        raise HTTPException(status_code=404, detail="File not found.")
    if download:
        return FileResponse(
            target,
            media_type="application/octet-stream",
            filename=safe_name,
            headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
        )
    return FileResponse(target, media_type="video/mp4", filename=safe_name)


class BatchZipItem(BaseModel):
    job_id: str
    filename: str


class BatchZipRequest(BaseModel):
    items: list[BatchZipItem]


@app.post("/api/batch/zip")
def api_create_batch_zip(req: BatchZipRequest):
    """Bundle multiple completed job videos into a single .zip for 1-tap Save All to Files."""
    if not req.items:
        raise HTTPException(status_code=400, detail="No videos provided.")

    batch_id = uuid.uuid4().hex[:12]
    batch_dir = JOB_ROOT / f"batch_{batch_id}"
    batch_dir.mkdir(parents=True, exist_ok=True)
    zip_name = f"oopsie_{len(req.items)}_videos.zip"
    zip_path = batch_dir / zip_name

    added = 0
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
        for idx, item in enumerate(req.items, 1):
            safe_jid = re.sub(r"[^a-zA-Z0-9_-]", "", item.job_id)
            safe_fn = pathlib.Path(item.filename).name
            src = JOB_ROOT / safe_jid / "out" / safe_fn
            if src.is_file():
                zf.write(src, arcname=f"{idx:02d}_{safe_fn}")
                added += 1

    if added == 0:
        shutil.rmtree(batch_dir, ignore_errors=True)
        raise HTTPException(status_code=404, detail="Completed videos expired — please re-run the batch.")

    return {
        "batch_id": batch_id,
        "count": added,
        "zip_name": zip_name,
        "download_path": f"/api/batch/zip/{batch_id}/{zip_name}",
    }


@app.get("/api/batch/zip/{batch_id}/{zip_name}")
def api_download_batch_zip(batch_id: str, zip_name: str):
    safe_bid = re.sub(r"[^a-zA-Z0-9_-]", "", batch_id)
    safe_zn = pathlib.Path(zip_name).name
    target = JOB_ROOT / f"batch_{safe_bid}" / safe_zn
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Batch zip expired or not found.")
    return FileResponse(
        target,
        media_type="application/octet-stream",
        filename=safe_zn,
        headers={"Content-Disposition": f'attachment; filename="{safe_zn}"'},
    )


@app.get("/api/jobs/{job_id}/zip")
def api_download_zip(job_id: str):
    with jobs_lock:
        info = jobs.get(job_id)
    if not info or not info.get("zip_name"):
        raise HTTPException(status_code=404, detail="Zip archive not ready.")
    target = JOB_ROOT / job_id / info["zip_name"]
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Zip archive not found.")
    return FileResponse(target, media_type="application/zip", filename=info["zip_name"])
