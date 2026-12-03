const form = document.querySelector("#download-form");
const urlField = document.querySelector("#video-url");
const pasteButton = document.querySelector("#paste");
const quality = document.querySelector("#quality");
const audioQuality = document.querySelector("#audio-quality");
const submit = document.querySelector("#submit");
const submitLabel = document.querySelector("#submit-label");
const panel = document.querySelector("#status-panel");
const statusText = document.querySelector("#status");
const progress = document.querySelector("#progress");
const save = document.querySelector("#save-file");
const expiry = document.querySelector("#expiry");

form.addEventListener("change", () => {
  const audio = form.elements.media.value === "audio";
  quality.hidden = audio;
  quality.disabled = audio;
  audioQuality.hidden = !audio;
});

pasteButton.addEventListener("click", async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text.trim()) {
      urlField.value = text.trim();
      if (!submit.disabled) panel.hidden = true;
    } else {
      showStatus("failed", "Copy a YouTube link first, then paste it here.");
    }
  } catch {
    showStatus("failed", "Paste the link from your keyboard using Ctrl+V or ⌘V.");
  }
  urlField.focus();
});

function showStatus(state, message, percent) {
  panel.hidden = false;
  panel.dataset.state = state;
  if (statusText.textContent !== message) statusText.textContent = message;
  progress.hidden = state === "ready" || state === "failed";
  if (state === "downloading") progress.value = percent;
  else progress.removeAttribute("value");
  save.hidden = state !== "ready";
  expiry.hidden = save.hidden;
}

async function requestJSON(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(12000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "The server is unavailable. Try again in a moment.");
  return body;
}

async function monitor(id) {
  let retries = 0;
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, 900));
    let job;
    try {
      job = await requestJSON(`/api/jobs/${id}`);
      retries = 0;
    } catch (error) {
      retries += 1;
      if (retries >= 3) throw error;
      continue;
    }
    if (job.state === "ready") {
      save.href = `/api/jobs/${id}/file`;
      showStatus("ready", job.filename || job.message);
      return;
    }
    showStatus(job.state, job.message, job.percent);
    if (job.state === "failed") return;
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  const url = urlField.value.trim();
  if (!url) {
    showStatus("failed", "Enter a YouTube video link.");
    urlField.focus();
    return;
  }
  submit.disabled = true;
  pasteButton.disabled = true;
  submitLabel.textContent = "Preparing…";
  showStatus("starting", "Connecting to YouTube…");
  try {
    const { id } = await requestJSON("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, media: form.elements.media.value, quality: quality.value }),
    });
    await monitor(id);
  } catch (error) {
    const message = error.name === "TimeoutError" || error instanceof TypeError
      ? "Couldn't reach the server. Try again in a moment."
      : error.message;
    showStatus("failed", message);
  } finally {
    submit.disabled = false;
    pasteButton.disabled = false;
    submitLabel.textContent = "Prepare download";
  }
});
