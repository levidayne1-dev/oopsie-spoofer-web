#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"

cd "$BACKEND_DIR"

echo "Starting OOPSIE Spoofer backend on http://127.0.0.1:7860 ..."
.venv/bin/uvicorn app:app --host 127.0.0.1 --port 7860 &
UVICORN_PID=$!

cleanup() {
  echo "Shutting down..."
  kill "$UVICORN_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

sleep 2
echo ""
echo "Starting free Cloudflare HTTPS Tunnel..."
echo "Copy the https://....trycloudflare.com URL below and paste it into your Vercel site if it changed!"
echo ""
./bin/cloudflared tunnel --url http://127.0.0.1:7860
