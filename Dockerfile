FROM node:24-bookworm-slim AS node-runtime
FROM python:3.13-slim-bookworm

COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg libstdc++6 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --create-home framekeep

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py .
COPY static/ static/

ENV PYTHONUNBUFFERED=1 PORT=8000
USER framekeep
EXPOSE 8000
CMD ["sh", "-c", "exec gunicorn --bind 0.0.0.0:${PORT} --workers 1 --threads 6 --no-control-socket app:app"]
