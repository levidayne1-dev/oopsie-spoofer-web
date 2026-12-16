# OOPSIE Studio — Free Cloud Setup (Vercel + Hugging Face Spaces)

Web app for downloading TikTok / Instagram Reel links (SnapTik / InstaTik style), adding aesthetic text overlays (like `"definition of paradise"`), and generating spoofed variants using `oopsie-spoofer`.

## Architecture (\$0/mo)
- **`backend/`** → Deploy to **Hugging Face Spaces** (Docker SDK, free 2 vCPU / 16 GB RAM, runs `ffmpeg`, `yt-dlp`, and `spoofer.py`).
- **`frontend/`** → Deploy to **Vercel** (Next.js App Router, Hobby free tier).

---

## Step 1 — Deploy Backend to Hugging Face Spaces (Free)

1. Go to [huggingface.co/new-space](https://huggingface.co/new-space).
2. Name it (e.g. `oopsie-spoofer-api`), select **Docker** (Blank template), **CPU basic (free)**, and create the Space.
3. Upload all files inside `oopsie-web/backend/` (`Dockerfile`, `README.md`, `requirements.txt`, `app.py`, `spoofer.py`, `captions.py`) to the Space (via Git push or the web UI).
4. Wait ~2 minutes for the Docker image to build. Your backend URL will be:
   `https://<your-hf-username>-<your-space-name>.hf.space`
5. *(Optional)* In Space **Settings → Variables and secrets**, add `GEMINI_API_KEY` if you want AI-generated captions on top of the built-in curated presets.

---

## Step 2 — Deploy Frontend to Vercel (Free)

1. Push `oopsie-web/` to a GitHub repo (or run `npx vercel` inside `oopsie-web/frontend/`).
2. In Vercel, import the repo and set **Root Directory** to `frontend`.
3. Add one Environment Variable:
   - `NEXT_PUBLIC_API_URL` = `https://<your-hf-username>-<your-space-name>.hf.space`
4. Click **Deploy**.

---

## Local Testing

```bash
# Terminal 1 — Backend (requires ffmpeg installed locally)
cd backend
pip install -r requirements.txt
uvicorn app:app --reload --port 7860

# Terminal 2 — Frontend
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000`.
