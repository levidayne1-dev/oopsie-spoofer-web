"""
FastAPI backend for OOPSIE Web Spoofer + SnapTik/InstaTik link downloader + Text Overlay.
Designed to run locally on Mac (with Cloudflare Tunnel) or in Docker.
"""

from __future__ import annotations

import os
import pathlib
import re
import shutil
import threading
import time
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
JOB_TTL_SECONDS = 3600  # auto-clean jobs older than 1 hour
MAX_VARIANTS = 15

app = FastAPI(title="OOPSIE Spoofer API", version="1.0.0")

allowed_origins = [
    o.strip() for o in os.getenv("ALLOWED_ORIGINS", "*").split(",") if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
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
    return (safe or "video")[:48]


def _download_from_url(url: str, dest_dir: pathlib.Path) -> tuple[pathlib.Path, str]:
    """
    Download TikTok / Instagram Reel (or other yt-dlp supported URL) without watermark when available.
    Returns (downloaded_file_path, title_stem).
    """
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
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=True)
            title = info.get("title") or info.get("id") or "clip"
    except Exception as exc:
        msg = str(exc)
        if "login" in msg.lower() or "rate-limit" in msg.lower() or "429" in msg or "403" in msg:
            raise RuntimeError(
                "Instagram/TikTok blocked this cloud IP or requires login for that link. "
                "Download the video on your phone/browser and use the Upload tab instead."
            ) from exc
        raise RuntimeError(f"Could not download video from link: {msg[:240]}") from exc

    # Locate the downloaded file
    candidates = sorted(
        [p for p in dest_dir.iterdir() if p.is_file() and p.name.startswith("source.")],
        key=lambda p: p.stat().st_size,
        reverse=True,
    )
    if not candidates:
        raise RuntimeError("Download finished but no video file was produced.")
    return candidates[0], _sanitize_filename(title)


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
    text_position: str,
    text_style: str,
    auto_vary_captions: bool,
    caption_vibe: str,
    strip_audio: bool,
):
    job_dir = JOB_ROOT / job_id
    out_dir = job_dir / "out"
    out_dir.mkdir(parents=True, exist_ok=True)

    try:
        if url:
            _update_job(job_id, status="downloading", stage="Fetching video from link...")
            source_path, fetched_stem = _download_from_url(url, job_dir)
            stem = fetched_stem or base_stem
        elif uploaded_path and uploaded_path.exists():
            source_path = uploaded_path
            stem = base_stem
        else:
            raise RuntimeError("No video URL or uploaded file provided.")

        dur = spoofer.video_duration(source_path)
        _update_job(
            job_id,
            status="processing",
            stage=f"Spoofing 0/{count} variants...",
            duration=round(dur, 2),
        )

        # Map tiktok -> instagram recipe (same full-strength QuickTime/H.264/filter pipeline)
        engine_platform = "instagram" if platform == "tiktok" else platform

        produced_files = []
        last_caption = text_overlay
        for i in range(1, count + 1):
            _update_job(job_id, stage=f"Rendering variant {i}/{count}...")
            variant_text = text_overlay
            if auto_vary_captions and (caption_vibe or text_overlay):
                if i == 1 and text_overlay:
                    variant_text = text_overlay
                else:
                    gen = captions.generate_caption(
                        topic=caption_vibe or text_overlay or "beach",
                        exclude=last_caption,
                    )
                    variant_text = gen["caption"]
                    last_caption = variant_text

            out_name = f"{stem}_v{i:03d}.mp4"
            out_path = out_dir / out_name
            spoofer.spoof_single_variant(
                source=source_path,
                out_path=out_path,
                index=i,
                platform=engine_platform,
                strength=strength,
                speed_shift=speed_shift,
                mirror_pct=mirror_pct,
                trim_secs=trim_secs,
                keep_resolution=keep_resolution,
                source_duration=dur,
                text_overlay=variant_text,
                text_position=text_position,
                text_style=text_style,
                strip_audio=strip_audio,
            )
            produced_files.append({
                "name": out_name,
                "size_bytes": out_path.stat().st_size,
                "caption": variant_text,
            })
            _update_job(
                job_id,
                completed=i,
                files=list(produced_files),
            )

        # Build zip archive for one-click download
        zip_path = job_dir / f"{stem}_variants.zip"
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
            for f in produced_files:
                zf.write(out_dir / f["name"], arcname=f["name"])

        _update_job(
            job_id,
            status="done",
            stage=f"Done — {len(produced_files)} variant(s) ready",
            zip_name=zip_path.name,
        )
    except Exception as exc:
        _update_job(job_id, status="error", error=str(exc), stage="Failed")


class CaptionRequest(BaseModel):
    topic: str = "beach"
    exclude: str = ""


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
    strength: str = Form(default="medium"),
    count: int = Form(default=3),
    speed_shift: bool = Form(default=True),
    mirror_pct: float = Form(default=50.0),
    trim_secs: float = Form(default=0.0),
    keep_resolution: bool = Form(default=True),
    text_overlay: str = Form(default=""),
    text_position: str = Form(default="center"),
    text_style: str = Form(default="classic"),
    auto_vary_captions: bool = Form(default=False),
    caption_vibe: str = Form(default="beach"),
    strip_audio: bool = Form(default=False),
):
    _cleanup_old_jobs()

    clean_url = (url or "").strip()
    if not clean_url and file is None:
        raise HTTPException(status_code=400, detail="Provide either a TikTok/Instagram link or a video file.")

    count = max(1, min(MAX_VARIANTS, int(count)))
    platform = platform.lower().strip()
    if platform not in ("instagram", "tiktok", "threads", "reddit", "twitter", "x"):
        platform = "instagram"
    if strength not in ("minimal", "medium", "hard", "extreme"):
        strength = "medium"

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
            "stage": "Starting job...",
            "total": count,
            "completed": 0,
            "files": [],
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
        text_position,
        text_style,
        auto_vary_captions,
        caption_vibe.strip(),
        strip_audio,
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
def api_download_file(job_id: str, filename: str):
    safe_name = pathlib.Path(filename).name
    target = JOB_ROOT / job_id / "out" / safe_name
    if not target.is_file():
        raise HTTPException(status_code=404, detail="File not found.")
    return FileResponse(target, media_type="video/mp4", filename=safe_name)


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
