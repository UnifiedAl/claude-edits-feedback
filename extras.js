// Companion files, stills, plans, audio watcher, deliverables (phases 2-5).
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn, execFile } = require("child_process");
const S = require("./store");

const DELIV = { "9x16-subs": "9:16 with subs", "9x16-nosubs": "9:16 no subs", "1x1-subs": "1:1 with subs", "1x1-nosubs": "1:1 no subs", "16x9-subs": "16:9 with subs", "16x9-nosubs": "16:9 no subs" };
const delivLabel = (k) => DELIV[k] || k;

// ---------- settings (quick-note buttons, framing guides …) ----------
const SETTINGS_FILE = path.join(S.DATA, "settings", "settings.json");
const DEFAULT_SETTINGS = {
  quickNotes: [
    { label: "Trim tighter", category: "Cut / pacing" },
    { label: "Cut this", category: "Cut / pacing" },
    { label: "Caption typo", category: "Text / captions" },
    { label: "Swap B-roll", category: "B-roll" },
    { label: "Music down", category: "Music" },
    { label: "Move caption up", category: "Text / captions" },
    { label: "Wrong framing", category: "Framing / zoom" },
  ],
  // where subtitles and graphics sit inside the target frame (0-1 of the frame height), shown in the framing view
  guides: {
    "9:16": { subs: [0.62, 0.78], graphics: [0.12, 0.30] },
    "1:1": { subs: [0.70, 0.88], graphics: [0.08, 0.28] },
    "16:9": { subs: [0.76, 0.92], graphics: [0.08, 0.30] },
  },
  sheetFrames: 48,
};
function readSettings() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")); } catch {}
  return { ...DEFAULT_SETTINGS, ...s, guides: { ...DEFAULT_SETTINGS.guides, ...(s.guides || {}) } };
}
function writeSettings(patch) {
  const cur = readSettings();
  const next = { ...cur };
  if (Array.isArray(patch.quickNotes)) next.quickNotes = patch.quickNotes.filter((q) => q && q.label).slice(0, 9).map((q) => ({ label: String(q.label).slice(0, 60), category: String(q.category || "General") }));
  if (patch.guides) next.guides = { ...cur.guides, ...patch.guides };
  if (patch.sheetFrames) next.sheetFrames = Math.max(8, Math.min(200, Number(patch.sheetFrames) || 48));
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2));
  return next;
}

// ---------- voice notes: local transcription with faster-whisper (kept warm) ----------
const VENV_PY = S.CONFIG.python || path.join(os.homedir(), "video-editor/.venv/bin/python");
const VOICE_MODEL = S.CONFIG.voiceModel || "small.en";
let worker = null, workerQ = [], workerIdle = null, transcriberState = null;
function transcriberAvailable() {
  if (transcriberState) return transcriberState;
  try {
    require("child_process").execFileSync(VENV_PY, ["-c", "import faster_whisper"], { timeout: 20000, stdio: "ignore" });
    transcriberState = { ok: true, name: `faster-whisper ${VOICE_MODEL} (local)` };
  } catch { transcriberState = { ok: false, name: null }; }
  return transcriberState;
}
function getWorker() {
  if (worker) return worker;
  worker = spawn(VENV_PY, [path.join(S.ROOT, "tools", "voice_worker.py"), VOICE_MODEL], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, HF_HUB_OFFLINE: "1" } });
  let buf = "";
  worker.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.ready) continue;
      const job = workerQ.shift(); if (job) job(j);
    }
  });
  worker.stderr.on("data", () => {});
  worker.on("exit", () => { worker = null; for (const job of workerQ.splice(0)) job({ error: "transcriber stopped" }); });
  return worker;
}
function transcribe(file) {
  return new Promise((resolve) => {
    if (!transcriberAvailable().ok) return resolve({ error: "no transcriber" });
    const w = getWorker();
    const t = setTimeout(() => resolve({ error: "timeout" }), 120000);
    workerQ.push((j) => { clearTimeout(t); resolve(j); });
    w.stdin.write(file + "\n");
    clearTimeout(workerIdle);
    workerIdle = setTimeout(() => { if (worker && !workerQ.length) worker.kill(); }, 10 * 60 * 1000);   // free the memory after 10 idle minutes
  });
}

// ---------- contact sheets (cached frames, never written next to client files) ----------
const SHEETS = path.join(S.CACHE, "sheets");
const sheetJobs = new Map();
function makeSheet(file, n) {
  const st = fs.statSync(file);
  const key = `${S.slugFor(file)}-${Math.round(st.mtimeMs)}-${n}`;
  const dir = path.join(SHEETS, key), idx = path.join(dir, "index.json");
  if (fs.existsSync(idx)) return Promise.resolve(JSON.parse(fs.readFileSync(idx, "utf8")));
  if (sheetJobs.has(key)) return sheetJobs.get(key);
  const job = require("./routes").probe(file).then((p) => new Promise((resolve, reject) => {
    const dur = p.duration || 10, fps = p.fps || 25;
    const step = Math.max(dur / n, 1 / fps);
    fs.mkdirSync(dir, { recursive: true });
    // one decode pass: a frame every `step` seconds, 320 px tall
    execFile("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", `fps=1/${step.toFixed(4)}:round=down,scale=-2:320`, "-q:v", "5", path.join(dir, "f_%04d.jpg")], { timeout: 300000 }, (err) => {
      if (err) { sheetJobs.delete(key); return reject(err); }
      const frames = fs.readdirSync(dir).filter((f) => f.endsWith(".jpg")).sort().map((f, i) => ({ t: Math.min(i * step, dur), url: `/api/cache/sheets/${key}/${f}` }));
      const out = { file, duration: dur, fps, step, frames };
      fs.writeFileSync(idx, JSON.stringify(out));
      sheetJobs.delete(key);
      resolve(out);
    });
  }));
  sheetJobs.set(key, job);
  return job;
}

function projectExtras(dir, st) {
  return {};
}

async function handle(req, res, url, ctx) {
  const { send, readBody, streamFile } = ctx, q = url.searchParams, p = url.pathname;
  if (p === "/api/settings") {
    if (req.method === "POST") return send(res, 200, writeSettings(await readBody(req)));
    return send(res, 200, { ...readSettings(), transcriber: transcriberAvailable() });
  }
  if (p === "/api/voice" && req.method === "POST") {
    const b = await readBody(req);
    const m = /^data:([^;,]+)[^,]*;base64,(.*)$/s.exec(b.audio || "");
    if (!m) throw new Error("no audio");
    const ext = /ogg/.test(m[1]) ? ".ogg" : /mp4|aac|m4a/.test(m[1]) ? ".m4a" : /wav/.test(m[1]) ? ".wav" : ".webm";
    const name = `voice-${new Date().toISOString().replace(/[:.]/g, "-")}${ext}`;
    const file = path.join(S.VOICE, name);
    fs.writeFileSync(file, Buffer.from(m[2], "base64"));
    const tr = b.transcribe === false ? { error: "skipped" } : await transcribe(file);
    return send(res, 200, { file: name, text: tr.text || "", error: tr.error || null, transcriber: transcriberAvailable().name });
  }
  if (p.startsWith("/api/voice/")) return streamFile(req, res, path.join(S.VOICE, path.basename(p)));
  if (p === "/api/sheet") {
    const file = S.pathFromId(q.get("id"));
    return send(res, 200, await makeSheet(file, Math.max(8, Math.min(200, Number(q.get("n")) || readSettings().sheetFrames))));
  }
  if (p.startsWith("/api/cache/")) {
    const f = path.join(S.CACHE, path.normalize(decodeURIComponent(p.slice("/api/cache/".length))));
    if (!f.startsWith(S.CACHE + path.sep)) return send(res, 403, { error: "forbidden" });
    return streamFile(req, res, f, null, { "Cache-Control": "max-age=86400" });
  }
  return false;
}
function startWatchers() {}

module.exports = { projectExtras, handle, startWatchers, delivLabel, DELIV, readSettings, makeSheet, transcribe, transcriberAvailable };
