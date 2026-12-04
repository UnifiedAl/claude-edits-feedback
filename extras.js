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

// ---------- project files the app needs (music options, audio, companions) ----------
function walk(dir, depth, fn) {
  if (depth < 0) return;
  for (const e of (() => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } })()) {
    if (e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, depth - 1, fn); else fn(p, e.name);
  }
}
const MUSIC_DIR_RE = /music|audition/i;
function musicOptions(dir) {
  const out = [];
  walk(dir, 3, (p, name) => {
    const ext = path.extname(name).toLowerCase();
    if (!(S.AUDIO_EXT.has(ext) || S.VIDEO_EXT.has(ext))) return;
    if (!path.relative(dir, path.dirname(p)).split(path.sep).some((x) => MUSIC_DIR_RE.test(x))) return;
    const from = /\(from\s*([\d.]+)\s*s\)/i.exec(name);
    out.push({ id: S.idOf(p), name, folder: path.relative(dir, path.dirname(p)), offset: from ? Number(from[1]) : 0, premixed: S.VIDEO_EXT.has(ext) });
  });
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
function audioFolderFiles(dir) {
  const out = [];
  for (const sub of S.findSub(dir, ["Audio"])) for (const f of S.listDir(sub)) {
    if (f.startsWith(".") || !S.AUDIO_EXT.has(path.extname(f).toLowerCase())) continue;
    const p = path.join(sub, f); let st; try { st = fs.statSync(p); } catch { continue; }
    out.push({ id: S.idOf(p), name: f, path: p, size: st.size, mtime: st.mtimeMs, enhanced: isEnhanced(f) });
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}
// Adobe Podcast output vs the raw export (raw = what `cli.js audio-exported` recorded, or no "enhanced" marker)
const isEnhanced = (f) => /esv\d|enhanced|adobe|podcast/i.test(f);
function brollIndexFile(dir) {
  for (const sub of S.findSub(dir, ["Previews", "Plan", "Plan mockups"])) {
    const f = path.join(sub, ".broll", "index.json");
    if (fs.existsSync(f)) return f;
  }
  return null;
}
// ---------- deliverables: CODE-Vertical|Square|Landscape[-NoSubs]-vN.mp4 in Finals / Exports / Renders ----------
function deliverableKey(name) {
  if (/PREVIEW|RoughCut|ARoll|Dialogue/i.test(name)) return null;
  const shape = /(Vertical|9x16)/i.test(name) ? "9x16" : /(Square|1x1)/i.test(name) ? "1x1" : /(Landscape|16x9)/i.test(name) ? "16x9" : null;
  if (!shape) return null;
  return `${shape}-${/no-?subs/i.test(name) ? "nosubs" : "subs"}`;
}
function deliverables(dir) {
  const cells = {};
  for (const sub of S.findSub(dir, ["Finals", "Exports", "Renders"])) for (const f of S.listDir(sub)) {
    if (f.startsWith(".") || !S.VIDEO_EXT.has(path.extname(f).toLowerCase())) continue;
    const k = deliverableKey(f); if (!k) continue;
    const p = path.join(sub, f); let st; try { st = fs.statSync(p); } catch { continue; }
    const v = S.versionOf(f);
    (cells[k] ||= []).push({ id: S.idOf(p), name: f, sub: path.basename(sub), mtime: st.mtimeMs, size: st.size, v: v ? v.n : 0 });
  }
  for (const k in cells) cells[k].sort((a, b) => b.v - a.v || b.mtime - a.mtime);
  return cells;
}
function rawAudio(dir, st) {
  const files = audioFolderFiles(dir);
  const exported = (st.audio && st.audio.exported) || [];
  return files.find((f) => exported.includes(f.name)) || files.find((f) => !f.enhanced && /dialog|raw|vo|audio/i.test(f.name)) || files.find((f) => !f.enhanced) || null;
}
function projectExtras(dir, st) {
  const ra = rawAudio(dir, st);
  return { music: musicOptions(dir), audioFiles: audioFolderFiles(dir), broll: !!brollIndexFile(dir), deliverables: deliverables(dir),
    rawAudio: ra && { id: ra.id, name: ra.name, size: ra.size, mtime: ra.mtime }, delivLabels: DELIV };
}

// ---------- audio folder watcher: a new WAV (your Adobe Podcast export) marks the video "Audio ready" ----------
const pendingWav = new Map();   // path → size seen last scan (wait until the copy has finished)
function scanAudioFolders() {
  let projects; try { projects = S.scanAll(true).projects; } catch { return; }
  for (const dir of projects) {
    const wavs = audioFolderFiles(dir).filter((f) => /\.wav$/i.test(f.name));
    if (!wavs.length && !S.findSub(dir, ["Audio"]).length) continue;
    const st = S.readProject(dir);
    st.audio ||= {};
    if (!Array.isArray(st.audio.known)) {   // first look at this project: everything already there is old news
      if (!wavs.length) continue;
      st.audio.known = wavs.map((f) => f.name);
      S.writeProject(dir, st);
      continue;
    }
    let changed = false;
    for (const f of wavs) {
      if (st.audio.known.includes(f.name)) continue;
      if ((st.audio.exported || []).includes(f.name)) { st.audio.known.push(f.name); changed = true; continue; }
      if (pendingWav.get(f.path) !== f.size) { pendingWav.set(f.path, f.size); continue; }   // still copying: check again next scan
      pendingWav.delete(f.path);
      st.audio.known.push(f.name);
      st.audio.ready = { file: f.path, name: f.name, at: new Date().toISOString(), enhanced: f.enhanced };
      S.pushInbox(st, "audio-ready", `Audio ready: ${f.name} landed in Audio/`, { file: f.path });
      st.status = { state: "queued", note: "Audio ready", at: new Date().toISOString() };
      console.log(`[${new Date().toISOString()}] audio ready: ${f.path}`);
      changed = true;
    }
    if (changed) S.writeProject(dir, st);
  }
}
let audioTimer = null;
function startWatchers() {
  const every = Number(S.CONFIG.audioScanSeconds || 15) * 1000;
  setTimeout(scanAudioFolders, 3000);
  audioTimer = setInterval(scanAudioFolders, every);
}

// ---------- grade pairs: before / reference for a still ----------
function gradePair(file) {
  const d = path.dirname(file), ext = path.extname(file), stem = path.basename(file, ext);
  const out = { before: null, reference: null, source: null };
  const comp = path.join(d, ".grade", stem + ".json");
  if (fs.existsSync(comp)) {
    try {
      const j = JSON.parse(fs.readFileSync(comp, "utf8"));
      const res = (x) => (x ? (path.isAbsolute(x) ? x : path.resolve(path.dirname(comp), x)) : null);
      out.before = res(j.before); out.reference = res(j.reference); out.source = "companion"; out.label = j.label || null;
    } catch {}
  }
  if (!out.before) {
    const cands = [];
    for (const e of [ext, ".png", ".jpg", ".jpeg"]) for (const sep of ["-", "_", " "]) cands.push(path.join(d, `${stem}${sep}before${e}`));
    for (const sub of ["before", "Before", "BEFORE"]) cands.push(path.join(d, sub, path.basename(file)));
    out.before = cands.find((c) => fs.existsSync(c)) || null;
    if (out.before) out.source ||= "name";
  }
  for (const k of ["before", "reference"]) if (out[k] && !(S.insideRoots(out[k]) && fs.existsSync(out[k]))) out[k] = null;
  return { before: out.before && S.idOf(out.before), beforeName: out.before && path.basename(out.before), reference: out.reference && S.idOf(out.reference), referenceName: out.reference && path.basename(out.reference), source: out.source, label: out.label || null };
}

// ---------- plan rows (approve / comment) ----------
function planRow(file, b) {
  const fb = S.readFeedback(file);
  fb.rows ||= {};
  const key = String(b.key);
  if (b.approved) fb.rows[key] = { approved: new Date().toISOString(), by: b.by || "Reviewer", label: b.label || key, row: b.row };
  else delete fb.rows[key];
  S.writeFeedback(file, fb);
  const dir = S.projectDirOf(file);
  if (dir) {   // one rolling inbox item per plan, so `next` shows the latest count
    const st = S.readProject(dir);
    const n = Object.keys(fb.rows).length;
    const text = `Plan rows approved in ${path.basename(file)}: ${n}${b.total ? ` of ${b.total}` : ""}` + (b.approved ? ` (latest: ${b.label || key})` : "");
    const it = st.inbox.find((x) => x.type === "plan" && !x.done && x.data && x.data.file === file);
    if (it) { it.text = text; it.at = new Date().toISOString(); } else S.pushInbox(st, "plan", text, { file });
    S.writeProject(dir, st);
  }
  return fb;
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
    await ctx.materialize(file);
    return send(res, 200, await makeSheet(file, Math.max(8, Math.min(200, Number(q.get("n")) || readSettings().sheetFrames))));
  }
  if (p === "/api/file") {   // any still / audio / video / plan inside the watched folders (companions included)
    const f = S.pathFromAnyId(q.get("id"), new Set([...S.IMAGE_EXT, ...S.AUDIO_EXT, ...S.VIDEO_EXT, ".md", ".json"]));
    const extra = q.get("dl") ? { "Content-Disposition": `attachment; filename="${path.basename(f).replace(/"/g, "")}"` } : {};
    return streamFile(req, res, f, null, extra);
  }
  if (p === "/api/plan") {
    const f = S.pathFromAnyId(q.get("id"), new Set([".md"]));
    await ctx.materialize(f);
    const dir = S.projectDirOf(f);
    const st = dir ? S.readProject(dir) : { picks: {} };
    const lib = S.library();
    const stills = lib.stills.filter((v) => v.project === dir).map((v) => ({ id: v.id, name: v.name, sub: v.sub, path: v.path }));
    const plans = lib.plans.filter((v) => v.project === dir).map((v) => ({ id: v.id, name: v.name, sub: v.sub, mtime: v.mtime }));
    const previews = lib.videos.filter((v) => v.project === dir).map((v) => ({ id: v.id, name: v.name, sub: v.sub, mtime: v.mtime }));
    return send(res, 200, { file: f, name: path.basename(f), md: fs.readFileSync(f, "utf8"), project: dir && S.idOf(dir), projectName: dir && path.basename(dir),
      stills, plans, previews, music: dir ? musicOptions(dir) : [], picks: st.picks, rows: S.readFeedback(f).rows || {}, broll: dir ? !!brollIndexFile(dir) : false });
  }
  if (p === "/api/plan-row" && req.method === "POST") {
    const b = await readBody(req);
    return send(res, 200, planRow(S.pathFromAnyId(b.id, new Set([".md"])), b));
  }
  if (p === "/api/grade") return send(res, 200, gradePair(S.pathFromAnyId(q.get("id"), S.IMAGE_EXT)));
  if (p === "/api/broll") {   // thumbnails companion made by `node cli.js broll-thumbs`
    const dir = require("./routes").dirFromId(q.get("project"));
    const f = brollIndexFile(dir);
    if (!f) return send(res, 200, { none: true });
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    for (const c of j.clips || []) for (const t of c.thumbs || []) t.url = `/api/file?id=${S.idOf(path.join(path.dirname(f), t.file))}`;
    return send(res, 200, j);
  }
  if (p === "/api/companion") {   // <Previews>/.transcript/<stem>.json, .alternates/<stem>.json
    const file = S.pathFromId(q.get("id")), kind = q.get("kind");
    if (!["transcript", "alternates"].includes(kind)) throw new Error("bad kind");
    const f = path.join(path.dirname(file), "." + kind, path.basename(file, path.extname(file)) + ".json");
    if (!fs.existsSync(f)) return send(res, 200, { none: true });
    await ctx.materialize(f);
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    if (kind === "alternates") for (const ln of j.lines || []) for (const t of ln.takes || []) if (t.clip) t.url = `/api/file?id=${S.idOf(path.join(path.dirname(f), t.clip))}`;
    return send(res, 200, j);
  }
  if (p.startsWith("/api/cache/")) {
    const f = path.join(S.CACHE, path.normalize(decodeURIComponent(p.slice("/api/cache/".length))));
    if (!f.startsWith(S.CACHE + path.sep)) return send(res, 403, { error: "forbidden" });
    return streamFile(req, res, f, null, { "Cache-Control": "max-age=86400" });
  }
  return false;
}

module.exports = { projectExtras, handle, startWatchers, delivLabel, DELIV, readSettings, makeSheet, transcribe, transcriberAvailable, scanAudioFolders, deliverables, rawAudio, audioFolderFiles };
