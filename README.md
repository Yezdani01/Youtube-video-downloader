# Framekeep

Framekeep saves a YouTube video as an MP4 or extracts its audio as an MP3. It supports YouTube watch, Shorts, and share links, with MP4 resolutions up to 1080p and MP3 output at 192 kbps. The original desktop script is still available in `youtube.py`.

Only download content you own or have permission to save.

## Run locally

Install Python 3.11+, FFmpeg (including `ffprobe`), and Node.js 22+. On macOS with Homebrew, run `brew install ffmpeg node`.

```sh
python3 -m venv .venv-web
source .venv-web/bin/activate
python -m pip install -r requirements.txt
python app.py
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). To run the original CLI, use `python youtube.py` with a Python installation that includes Tkinter. For current YouTube support, the original CLI uses Deno automatically when installed.

## Host it

[Deploy to Render](https://render.com/deploy?repo=https://github.com/Yezdani01/Youtube-video-downloader)

The repository includes a Dockerfile with Python, Node.js, FFmpeg, and Gunicorn, plus a Render Blueprint configured for a free Docker web service and a `/health` endpoint. Sign in to Render to create the service. Render provides a public URL when the deploy succeeds.

To run the same container elsewhere:

```sh
docker build -t framekeep .
docker run --rm -p 8000:8000 framekeep
```

Run one Gunicorn worker and one service instance. The worker keeps each download's status in memory and stores files on local temporary disk. The service supports two simultaneous jobs, videos up to 20 minutes, and files up to 200 MB. Completed files expire after 10 minutes. YouTube may restrict requests from hosting IPs, so test both formats on the deployed instance.

If YouTube changes its player, update yt-dlp and its bundled JavaScript solver with `python -m pip install --upgrade "yt-dlp[default]"`. For Docker, rebuild the dependency layer and redeploy.
