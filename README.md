# Framekeep

Framekeep saves a YouTube video as an MP4 or extracts its audio as an MP3. It supports YouTube watch, Shorts, and share links, with MP4 resolutions up to 1080p and MP3 output at 192 kbps. The original desktop script is still available in `youtube.py`.

Only download content you own or have permission to save.

## Run locally

Install Python 3.11+, FFmpeg (including `ffprobe`), and Node.js 22+. On macOS with Homebrew, run `brew install ffmpeg node`.

On macOS, double-click `Framekeep.command` in the project folder. The launcher installs the Python dependencies on first run and opens Framekeep in your browser. Keep its Terminal window open while using it.

You can also start Framekeep from a terminal:

```sh
python3 -m venv .venv-web
source .venv-web/bin/activate
python -m pip install -r requirements.txt
python app.py
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). To run the original CLI, use `python youtube.py` with a Python installation that includes Tkinter. For current YouTube support, the original CLI uses Deno automatically when installed.

If the hosted app says YouTube blocked the server, start your local copy and click **Open local Framekeep** on the hosted page. The video link, file format, and resolution are filled in for you. Click **Prepare download** on the local page. Downloads then use your computer’s internet connection.

## Host it

[Deploy to Render](https://render.com/deploy?repo=https://github.com/Yezdani01/Youtube-video-downloader)

The repository includes a Dockerfile with Python, Node.js, FFmpeg, and Gunicorn, plus a Render Blueprint configured for a free Docker web service and a `/health` endpoint. Sign in to Render to create the service. Render provides a public URL when the deploy succeeds.

To run the same container elsewhere:

```sh
docker build -t framekeep .
docker run --rm -p 8000:8000 framekeep
```

Run one Gunicorn worker and one service instance. The worker keeps each download's status in memory and stores files on local temporary disk. The service supports two simultaneous jobs, videos up to 20 minutes, and files up to 200 MB. Completed files expire after 10 minutes. Hosted downloads require a network from which YouTube accepts requests. The Render service has triggered YouTube’s sign-in challenge, so the hosted UI offers the local handoff in that case.

If YouTube changes its player, update yt-dlp and its bundled JavaScript solver with `python -m pip install --upgrade "yt-dlp[default]"`. For Docker, rebuild the dependency layer and redeploy.
