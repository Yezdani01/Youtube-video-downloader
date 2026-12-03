#!/bin/bash
set -e
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then
  printf '%s\n' "Framekeep requires Python 3.11 or newer."
  exit 1
fi
if ! command -v ffmpeg >/dev/null || ! command -v ffprobe >/dev/null ||
   ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 ? 1 : 0)' 2>/dev/null; then
  printf '%s\n' "Framekeep requires FFmpeg and Node.js 22 or newer." "With Homebrew: brew install ffmpeg node"
  exit 1
fi

if [ ! -x .venv-web/bin/python ]; then
  python3 -m venv .venv-web
fi
if ! .venv-web/bin/python -c 'import flask, yt_dlp' 2>/dev/null; then
  .venv-web/bin/python -m pip install -r requirements.txt
fi

PORT=8000 exec .venv-web/bin/python app.py --open
