const form = document.querySelector("#download-form");
const urlField = document.querySelector("#video-url");
const pasteButton = document.querySelector("#paste");
const quality = document.querySelector("#quality");
const audioQuality = document.querySelector("#audio-quality");
const submit = document.querySelector("#submit");
const submitLabel = document.querySelector("#submit-label");
const panel = document.querySelector("#status-panel");
const stage = document.querySelector("#status-stage");
const statusText = document.querySelector("#status");
const percentLabel = document.querySelector("#status-percent");
const progress = document.querySelector("#progress");
const progressFill = document.querySelector("#progress-fill");
const save = document.querySelector("#save-file");
const expiry = document.querySelector("#expiry");
const localRetry = document.querySelector("#local-retry");
const localLink = document.querySelector("#local-link");

const LOCAL_URL = "http://127.0.0.1:8000/";
const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
const stages = {
  contacting: "Starting up",
  starting: "Connecting",
  downloading: "Downloading",
  processing: "Processing",
  ready: "Ready to save",
  failed: "Download unavailable",
};
const activeStages = new Set(["contacting", "starting", "downloading", "processing"]);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function updateFormat() {
  const audio = form.elements.media.value === "audio";
  quality.hidden = audio;
  quality.disabled = audio || submit.disabled;
  audioQuality.hidden = !audio;
}

function setBusy(busy) {
  submit.disabled = busy;
  pasteButton.disabled = busy;
  urlField.readOnly = busy;
  for (const choice of form.elements.media) choice.disabled = busy;
  submitLabel.textContent = busy ? "Preparing…" : "Prepare download";
  updateFormat();
}

function restoreLocalSelection() {
  if (!isLocal || !location.hash) return;
  const values = new URLSearchParams(location.hash.slice(1));
  const url = values.get("url");
  if (!url || url.length > urlField.maxLength) return;
  urlField.value = url;
  form.elements.media.value = values.get("media") === "audio" ? "audio" : "video";
  if (["1080", "720", "360"].includes(values.get("quality"))) quality.value = values.get("quality");
  history.replaceState(null, "", location.pathname + location.search);
}
restoreLocalSelection();
updateFormat();

form.addEventListener("change", updateFormat);

pasteButton.addEventListener("click", async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text.trim()) {
      urlField.value = text.trim();
      panel.hidden = true;
    } else {
      showStatus("failed", "Copy a YouTube link first, then paste it here.");
    }
  } catch {
    showStatus("failed", "Paste the link from your keyboard using Ctrl+V or ⌘V.");
  }
  urlField.focus();
});

function showStatus(state, message, percent) {
  panel.dataset.state = state;
  panel.hidden = false;
  if (stage.textContent !== stages[state]) stage.textContent = stages[state];
  if (statusText.textContent !== message) statusText.textContent = message;
  const determinate = state === "downloading" && Number.isFinite(percent);
  progress.hidden = !activeStages.has(state);
  progress.classList.toggle("is-determinate", determinate);
  percentLabel.hidden = !determinate;
  if (determinate) {
    progress.setAttribute("aria-valuenow", percent);
    progressFill.style.setProperty("--progress-ratio", percent / 100);
    percentLabel.textContent = `${percent}%`;
  } else {
    progress.removeAttribute("aria-valuenow");
  }
  save.hidden = state !== "ready";
  expiry.hidden = save.hidden;
  localRetry.hidden = true;
}

function showLocalRetry(selection) {
  showStatus("failed", "YouTube blocked this server. Start local Framekeep to continue with the same settings.");
  localLink.href = LOCAL_URL + "#" + new URLSearchParams(selection);
  localRetry.hidden = false;
}

async function requestJSON(url, options = {}, timeout = 12000) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeout) });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(body?.error || "The download server is unavailable. Try again in a moment.");
  }
  return body;
}

async function waitForServer() {
  const deadline = Date.now() + 65000;
  const wakeMessage = setTimeout(() => showStatus("contacting", "Waking the download server…"), 4200);
  try {
    while (Date.now() < deadline) {
      try {
        const health = await requestJSON("/health", { cache: "no-store" }, Math.min(15000, deadline - Date.now()));
        if (health.status === "ok") return;
      } catch {
        // Render can return its startup page before the app is ready.
      }
      await pause(1300);
    }
    throw new Error("The download server is still waking up. Try again in a moment.");
  } finally {
    clearTimeout(wakeMessage);
  }
}

async function monitor(id, selection) {
  let retries = 0;
  while (true) {
    let job;
    try {
      job = await requestJSON(`/api/jobs/${id}`);
      retries = 0;
    } catch (error) {
      retries += 1;
      if (retries >= 3) throw error;
      await pause(900);
      continue;
    }
    if (job.state === "ready") save.href = `/api/jobs/${id}/file`;
    if (job.state === "failed" && job.error_code === "youtube_restricted" && !isLocal) {
      showLocalRetry(selection);
      return;
    }
    showStatus(job.state, job.filename || job.message, job.percent);
    if (job.state === "ready" || job.state === "failed") return;
    await pause(900);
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
  const selection = { url, media: form.elements.media.value, quality: quality.value };
  setBusy(true);
  try {
    if (!isLocal) {
      showStatus("contacting", "Contacting the download server…");
      await waitForServer();
    }
    showStatus("starting", "Connecting to YouTube…");
    const { id } = await requestJSON("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(selection),
    });
    await monitor(id, selection);
  } catch (error) {
    const message = error.name === "TimeoutError" || error instanceof TypeError
      ? "Couldn't reach the server. Try again in a moment."
      : error.message;
    showStatus("failed", message);
  } finally {
    setBusy(false);
  }
});
