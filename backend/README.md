---
title: OOPSIE Spoofer API
emoji: 🎬
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
---

# OOPSIE Spoofer Backend (Hugging Face Spaces)

FastAPI + `ffmpeg` + `yt-dlp` backend for the OOPSIE Web Spoofer.

## Optional Space Secrets
- `GEMINI_API_KEY` — optional; enables AI-generated vibe captions (falls back to built-in curated presets if unset).
- `ALLOWED_ORIGINS` — optional comma-separated CORS origins (defaults to `*`).
