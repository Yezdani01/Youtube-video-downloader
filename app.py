"""Framekeep's web server and bounded download queue."""

from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
from threading import Lock, Thread, Timer
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

from flask import Flask, jsonify, request, send_file, send_from_directory

app = Flask(__name__, static_folder="static")
app.config["MAX_CONTENT_LENGTH"] = 4096

VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"}
RESOLUTIONS = {"1080", "720", "360"}
MAX_BYTES = 200 * 1024 * 1024
MAX_SECONDS = 20 * 60
JOB_TIMEOUT = 240
FILE_LIFETIME = 600
MAX_ACTIVE = 2
MAX_STORED = 6
MAX_RECORDS = 24


@dataclass
class Job:
    directory: Path
    state: str = "starting"
    percent: int = 0
    message: str = "Connecting to YouTube…"
    file: Path | None = None


jobs: dict[str, Job] = {}
jobs_lock = Lock()


def get_video_id(value):
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value or any(character.isspace() for character in value):
        return None
    try:
        url = urlsplit(value if "://" in value else f"https://{value}")
        if url.scheme not in {"http", "https"}:
            return None
        host = url.netloc.lower()
        parts = url.path.strip("/").split("/")
        if host == "youtu.be" and len(parts) == 1:
            video_id = parts[0]
        elif host in YOUTUBE_HOSTS and url.path == "/watch":
            video_id = parse_qs(url.query).get("v", [""])[0]
        elif host in YOUTUBE_HOSTS and len(parts) == 2 and parts[0] in {"shorts", "live", "embed"}:
            video_id = parts[1]
        else:
            return None
        return video_id if VIDEO_ID.fullmatch(video_id) else None
    except ValueError:
        return None


def download_command(job, video_id, media, quality):
    command = [
        sys.executable, "-m", "yt_dlp", "--ignore-config", "--no-playlist",
        "--socket-timeout", "15", "--retries", "1", "--fragment-retries", "1",
        "--js-runtimes", "node",
        "--max-filesize", str(MAX_BYTES),
        "--match-filters", f"duration <=? {MAX_SECONDS} & !is_live",
        "--no-colors", "--newline", "--no-simulate", "--progress",
        "--progress-template", "download:PROGRESS:%(progress._percent_str)s",
        "--progress-template", "postprocess:PROCESSING",
        "--print", "after_move:FILE:%(filepath)j",
        "--output", str(job.directory / "%(title).150B [%(id)s].%(ext)s"),
    ]
    if media == "audio":
        command += ["-f", "bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "192K"]
    else:
        height = f"[height<={quality}]"
        command += [
            "-f", f"bv{height}[ext=mp4][vcodec^=avc1]+ba[ext=m4a]/b{height}[ext=mp4][vcodec^=avc1]",
            "--merge-output-format", "mp4",
        ]
    return command + [f"https://www.youtube.com/watch?v={video_id}"]


def update_job(job, **changes):
    with jobs_lock:
        for name, value in changes.items():
            setattr(job, name, value)


def stop_process(process):
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def expire(job_id):
    with jobs_lock:
        job = jobs.pop(job_id, None)
    if job:
        shutil.rmtree(job.directory, ignore_errors=True)


def run_download(job_id, job, video_id, media, quality):
    errors = []
    candidate = None
    try:
        with subprocess.Popen(
            download_command(job, video_id, media, quality),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            errors="replace",
            start_new_session=True,
        ) as process:
            deadline = Timer(JOB_TIMEOUT, stop_process, args=(process,))
            deadline.daemon = True
            deadline.start()
            try:
                for line in process.stdout:
                    line = line.strip()
                    if line.startswith("FILE:"):
                        try:
                            candidate = Path(json.loads(line.removeprefix("FILE:"))).resolve()
                        except (TypeError, ValueError):
                            candidate = None
                    elif line.startswith("PROGRESS:"):
                        percent = re.search(r"([0-9]+)(?:\.[0-9]+)?%", line)
                        if percent:
                            update_job(job, state="downloading",
                                       percent=min(99, int(percent[1])), message="Downloading from YouTube…")
                    elif line == "PROCESSING":
                        update_job(job, state="processing", message="Preparing your file…")
                    elif ("error:" in line.lower() or "does not pass filter" in line.lower()
                          or "max-filesize" in line.lower()):
                        errors.append(line)
                exit_code = process.wait()
            finally:
                deadline.cancel()
                if process.poll() is None:
                    stop_process(process)

        extension = ".mp3" if media == "audio" else ".mp4"
        if (exit_code == 0 and candidate and candidate.parent == job.directory
                and candidate.suffix == extension and candidate.is_file()):
            if 0 < candidate.stat().st_size <= MAX_BYTES:
                update_job(job, state="ready", percent=100, message="Your file is ready.", file=candidate)
                return
            errors.append("max-filesize")
        if exit_code == -signal.SIGKILL:
            message = "The download took too long. Try a shorter video or a lower resolution."
        else:
            message = download_error(" ".join(errors).lower())
            if errors:
                app.logger.warning("Download failed for %s: %s", video_id, " | ".join(errors[-2:]))
        shutil.rmtree(job.directory, ignore_errors=True)
        update_job(job, state="failed", message=message)
    except (OSError, ValueError):
        app.logger.exception("Could not run download for %s", video_id)
        shutil.rmtree(job.directory, ignore_errors=True)
        update_job(job, state="failed", message="The server couldn't prepare the file. Try again shortly.")
    finally:
        lifetime = FILE_LIFETIME if job.file else 60
        timer = Timer(lifetime, expire, args=(job_id,))
        timer.daemon = True
        timer.start()


def download_error(details):
    if "sign in" in details or "sign-in" in details or "bot" in details or "429" in details:
        return "YouTube restricted the request. Try a different public video or try again later."
    if "does not pass filter" in details:
        return "Choose a finished video that is 20 minutes or shorter."
    if "max-filesize" in details:
        return "The file exceeds 200 MB. Try a lower resolution or MP3."
    if "format is not available" in details or "requested format" in details:
        return "That format is unavailable for this video. Try another quality or MP3."
    return "This video couldn't be downloaded. Check that it is public and try again."


@app.after_request
def response_headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    )
    if request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/")
def home():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/health")
def health():
    if not all(shutil.which(program) for program in ("ffmpeg", "ffprobe", "node")):
        return {"status": "missing runtime dependency"}, 503
    return {"status": "ok"}


@app.post("/api/jobs")
def create_job():
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not (video_id := get_video_id(data.get("url"))):
        return {"error": "Enter a valid YouTube video link."}, 400
    media = data.get("media")
    quality = data.get("quality")
    if media not in ("video", "audio") or (
        media == "video" and (not isinstance(quality, str) or quality not in RESOLUTIONS)
    ):
        return {"error": "Select a supported download format and quality."}, 400

    with jobs_lock:
        active = sum(job.state not in {"ready", "failed"} for job in jobs.values())
        if active >= MAX_ACTIVE:
            return {"error": "Both download slots are busy. Try again in a moment."}, 429
        stored = sum(job.state != "failed" for job in jobs.values())
        if stored >= MAX_STORED or len(jobs) >= MAX_RECORDS:
            return {"error": "The server is holding several recent files. Try again in a few minutes."}, 429
        job_id = uuid4().hex
        job = Job(Path(tempfile.mkdtemp(prefix="framekeep-")).resolve())
        jobs[job_id] = job

    worker = Thread(target=run_download, args=(job_id, job, video_id, media, quality), daemon=True)
    try:
        worker.start()
    except RuntimeError:
        expire(job_id)
        return {"error": "The server is busy. Try again in a moment."}, 503
    return {"id": job_id}, 202


@app.get("/api/jobs/<job_id>")
def get_job(job_id):
    with jobs_lock:
        job = jobs.get(job_id)
        if not job:
            return {"error": "This download expired. Start a new download."}, 404
        return jsonify(state=job.state, percent=job.percent, message=job.message,
                       filename=job.file.name if job.file else None)


@app.get("/api/jobs/<job_id>/file")
def get_file(job_id):
    with jobs_lock:
        job = jobs.get(job_id)
        if not job or not job.file or not job.file.is_file():
            return {"error": "This file is unavailable. Start a new download."}, 404
        return send_file(job.file, as_attachment=True, download_name=job.file.name)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", "8000")))
