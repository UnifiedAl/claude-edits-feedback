// Shared store for server.js and cli.js: config, library scan, feedback files, projects.
// Env overrides (used by the test instance only): CEF_CONFIG=<config.json>  CEF_DATA=<data dir>  PORT=<port>
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { toMarkdown } = require("./lib");

const ROOT = __dirname;
const CONFIG_FILE = process.env.CEF_CONFIG ? path.resolve(process.env.CEF_CONFIG) : path.join(ROOT, "config.json");
const CONFIG = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
const DATA = process.env.CEF_DATA ? path.resolve(process.env.CEF_DATA) : path.join(ROOT, "data");
const SNAPS = path.join(DATA, "snapshots");
const PROJ = path.join(DATA, "projects");      // per-project state (stages, status, inbox, picks …)
const CACHE = path.join(DATA, "cache");        // generated thumbnails / probe results (safe to delete)
const VOICE = path.join(DATA, "voice");        // voice-note recordings
for (const d of [SNAPS, PROJ, CACHE, VOICE]) fs.mkdirSync(d, { recursive: true });

const VIDEO_EXT = new Set([".mp4", ".mov", ".m4v", ".webm"]);
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const AUDIO_EXT = new Set([".wav", ".mp3", ".m4a", ".aac", ".aif", ".aiff", ".flac", ".ogg"]);
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".md": "text/markdown; charset=utf-8",
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
  ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".aif": "audio/aiff", ".aiff": "audio/aiff",
  ".flac": "audio/flac", ".ogg": "audio/ogg",
};
// folders whose parent is a "project" (one video job)
const PROJECT_MARKERS = (CONFIG.projectMarkers || ["Previews", "Finals", "Renders", "Exports", "Feedback", "Audio", "Plan", "Plan mockups", "Grade", "Grade options"]).map((s) => s.toLowerCase());
// stills (PNG/JPG) are listed when they sit in (or under) one of these folders
const IMAGE_FOLDERS = (CONFIG.imageFolders || ["Mockups", "Plan mockups", "Plan", "Grade", "Grade options", "Stills"]).map((s) => s.toLowerCase());

// ---------- paths / ids ----------
function insideRoots(p) {
  const r = path.resolve(p);
  return CONFIG.roots.some((root) => r === path.resolve(root) || r.startsWith(path.resolve(root) + path.sep));
}
const idOf = (p) => Buffer.from(p).toString("base64url");
function pathFromAnyId(id, exts) {
  const p = Buffer.from(String(id), "base64url").toString("utf8");
  if (!insideRoots(p)) throw new Error("bad id");
  if (exts && !exts.has(path.extname(p).toLowerCase())) throw new Error("bad file type");
  return p;
}
const pathFromId = (id) => pathFromAnyId(id, VIDEO_EXT);
const REVIEWABLE = new Set([...VIDEO_EXT, ...IMAGE_EXT, ".md"]);
function slugFor(p) {
  const base = path.basename(p, path.extname(p)).replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
  const h = crypto.createHash("sha1").update(path.resolve(p)).digest("hex").slice(0, 8);
  return `${base}__${h}`;
}
const kindOf = (p) => { const e = path.extname(p).toLowerCase(); return VIDEO_EXT.has(e) ? "video" : IMAGE_EXT.has(e) ? "image" : e === ".md" ? "plan" : AUDIO_EXT.has(e) ? "audio" : "other"; };

// ---------- library scan (cached for a few seconds) ----------
function inFolderList(p, list) {
  if (!list || !list.length) return true;
  const parts = path.dirname(p).split(path.sep).map((x) => x.toLowerCase());
  return list.some((f) => parts.includes(f.toLowerCase()));
}
function scan(dir, depth, out) {
  if (depth < 0) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (PROJECT_MARKERS.includes(e.name.toLowerCase())) out.projects.add(dir);
      scan(p, depth - 1, out);
      continue;
    }
    const ext = path.extname(e.name).toLowerCase();
    let kind = null;
    if (VIDEO_EXT.has(ext) && inFolderList(p, CONFIG.onlyInFolders)) kind = "video";
    else if (IMAGE_EXT.has(ext) && inFolderList(p, IMAGE_FOLDERS) && !/[-_ ]before$/i.test(path.basename(e.name, ext)) && !/(^|\/)before\//i.test(p)) kind = "image";
    else if (ext === ".md" && /^plan/i.test(e.name)) kind = "plan";
    if (!kind) continue;
    try { const st = fs.statSync(p); out.files.push({ path: p, size: st.size, mtime: st.mtimeMs, kind }); } catch {}
  }
}
let scanCache = { at: 0, data: null };
function scanAll(force) {
  if (!force && scanCache.data && Date.now() - scanCache.at < 4000) return scanCache.data;
  const out = { files: [], projects: new Set() };
  for (const root of CONFIG.roots) scan(root, CONFIG.scanDepth ?? 6, out);
  const markerParents = [...out.projects].sort((a, b) => b.length - a.length);   // longest first = innermost
  const projects = [...new Set(out.files.map((f) => projectDirOf(f.path, markerParents)).filter(Boolean))];
  scanCache = { at: Date.now(), data: { files: out.files, projects, markerParents } };
  return scanCache.data;
}
// A project (one video job) is the OUTERMOST folder named like a video code ("GFWAVID009", "CHF - AUGVID4 - …",
// config.projectPattern), else the outermost folder that holds Previews / Finals / Plan / Audio …
const PROJECT_RE = new RegExp(CONFIG.projectPattern || "VID\\d+", "i");
function projectDirOf(p, markerParents) {
  const r = path.resolve(p), root = CONFIG.roots.map((x) => path.resolve(x)).find((x) => r.startsWith(x + path.sep));
  if (!root) return null;
  const parts = path.relative(root, path.dirname(r)).split(path.sep).filter(Boolean);
  for (let i = 0; i < parts.length; i++) if (PROJECT_RE.test(parts[i])) return path.join(root, ...parts.slice(0, i + 1));
  markerParents = markerParents || scanAll().markerParents;
  const hits = markerParents.filter((d) => r.startsWith(d + path.sep));
  return hits.length ? hits[hits.length - 1] : null;   // sorted longest first, so the last is the outermost
}
function rootOf(p) { return CONFIG.roots.find((r) => p.startsWith(r)) || "/"; }

function library(force) {
  const { files, projects, markerParents } = scanAll(force);
  const items = files.map((v) => {
    const fb = readFeedback(v.path);
    const open = fb.notes.filter((n) => n.status !== "resolved").length;
    const proj = projectDirOf(v.path, markerParents);
    return {
      ...v, id: idOf(v.path), name: path.basename(v.path),
      folder: path.relative(rootOf(v.path), path.dirname(v.path)),
      sub: proj ? path.relative(proj, path.dirname(v.path)) : "",
      root: rootOf(v.path), notes: fb.notes.length, open, project: proj,
    };
  }).sort((a, b) => b.mtime - a.mtime);
  const pj = projects.filter((d) => items.some((i) => i.project === d)).map((d) => {
    const st = readProject(d);
    return { dir: d, id: idOf(d), name: path.basename(d), folder: path.relative(rootOf(d), d), stage: st.stage, status: st.status || null,
      ready: !!(st.ready && !st.ready.taken), audioReady: !!(st.audio && st.audio.ready), inboxOpen: (st.inbox || []).filter((x) => !x.done).length };
  });
  return { videos: items.filter((i) => i.kind === "video"), stills: items.filter((i) => i.kind === "image"), plans: items.filter((i) => i.kind === "plan"), projects: pj };
}

// ---------- feedback store (one JSON per reviewed file; videos, stills and plans alike) ----------
function fbFile(p) { return path.join(DATA, slugFor(p) + ".json"); }
function readFeedback(p) {
  try { return JSON.parse(fs.readFileSync(fbFile(p), "utf8")); }
  catch { return { video: p, fps: CONFIG.defaultFps || 25, notes: [] }; }
}
function writeFeedback(p, fb) {
  fb.video = p;
  fb.updated = new Date().toISOString();
  fb.notes.sort((a, b) => (a.time || 0) - (b.time || 0) || String(a.created).localeCompare(String(b.created)));
  const f = fbFile(p);
  fs.writeFileSync(f + ".tmp", JSON.stringify(fb, null, 2));
  fs.renameSync(f + ".tmp", f);
  fs.writeFileSync(f.replace(/\.json$/, ".md"), toMarkdown(fb, SNAPS));
}
function feedbackFiles() {
  return fs.readdirSync(DATA).filter((f) => f.endsWith(".json")).map((f) => path.join(DATA, f));
}

// ---------- projects ----------
const STAGES = [
  ["rough", "Rough cut"], ["grade", "Grade"], ["plan", "Plan"], ["build", "Build/Edit"], ["audio", "Audio"],
  ["final", "Final 9:16"], ["client", "Client"], ["versions", "Versions"],
];
const STAGE_KEYS = STAGES.map((s) => s[0]);
const STATUS = { waiting: "Waiting on me", queued: "Queued", editing: "Editing", rendering: "Rendering", ready: "Ready" };
function projFile(dir) { return path.join(PROJ, slugFor(dir) + ".json"); }
function readProject(dir) {
  let st;
  try { st = JSON.parse(fs.readFileSync(projFile(dir), "utf8")); } catch { st = null; }
  if (!st) st = { dir, name: path.basename(dir), stage: null, inferred: true, stages: {}, status: null, ready: null, inbox: [], picks: {}, client: [], deliverables: { request: null }, audio: {} };
  st.dir = dir;
  st.stages ||= {}; st.inbox ||= []; st.picks ||= {}; st.client ||= []; st.deliverables ||= { request: null }; st.audio ||= {};
  if (!st.stage) { st.stage = inferStage(dir); st.inferred = true; }
  return st;
}
function writeProject(dir, st) {
  st.dir = dir; st.updated = new Date().toISOString();
  const out = { ...st };
  if (st.inferred) out.stage = null;   // a guessed stage is never saved: only Approve / setStage / `cli.js stage` fix it
  delete out.inferred;
  const f = projFile(dir);
  fs.writeFileSync(f + ".tmp", JSON.stringify(out, null, 2));
  fs.renameSync(f + ".tmp", f);
}
function projectFiles() { return fs.readdirSync(PROJ).filter((f) => f.endsWith(".json")).map((f) => path.join(PROJ, f)); }
function listDir(d) { try { return fs.readdirSync(d); } catch { return []; } }
// first guess at where a project is, used only until the first Approve click
function inferStage(dir) {
  const fin = findSub(dir, ["Finals", "Exports", "Renders"]).flatMap((d) => listDir(d));
  if (fin.some((f) => /-(Square|Landscape)/i.test(f))) return "versions";
  if (fin.some((f) => /-Vertical(-NoSubs)?-v\d+\.(mp4|mov)$/i.test(f))) return "client";
  const prev = findSub(dir, ["Previews"]).flatMap((d) => listDir(d));
  if (prev.some((f) => /PREVIEW/i.test(f))) return "build";
  return "rough";
}
function findSub(dir, names) {
  const low = names.map((n) => n.toLowerCase());
  return listDir(dir).filter((n) => low.includes(n.toLowerCase())).map((n) => path.join(dir, n));
}
function pushInbox(st, type, text, data) {
  const id = (st.inbox.reduce((m, x) => Math.max(m, x.id || 0), 0) || 0) + 1;
  const item = { id, type, at: new Date().toISOString(), text, ...(data ? { data } : {}), done: false };
  st.inbox.push(item);
  return item;
}

// ---------- versions ----------
// "…PREVIEW_v3.mp4" → { stem: "…PREVIEW_v", n: 3 }; also RoughCut-v3, -v3
function versionOf(name) {
  const m = /^(.*?(?:PREVIEW_v|RoughCut-v|-v|_v))(\d+)(.*)$/i.exec(path.basename(name, path.extname(name)));
  return m ? { pre: m[1], n: Number(m[2]), post: m[3] } : null;
}
function previousVersion(p) {
  const v = versionOf(p); if (!v) return null;
  const dir = path.dirname(p), ext = path.extname(p);
  let best = null;
  for (const f of listDir(dir)) {
    if (f.startsWith(".")) continue;
    const w = versionOf(f);
    if (!w || w.pre !== v.pre || w.post !== v.post || w.n >= v.n || !VIDEO_EXT.has(path.extname(f).toLowerCase())) continue;
    if (!best || w.n > best.n) best = { n: w.n, path: path.join(dir, f) };
  }
  return best && best.path;
}

module.exports = {
  ROOT, CONFIG, CONFIG_FILE, DATA, SNAPS, PROJ, CACHE, VOICE, VIDEO_EXT, IMAGE_EXT, AUDIO_EXT, REVIEWABLE, MIME,
  insideRoots, idOf, pathFromAnyId, pathFromId, slugFor, kindOf, scanAll, projectDirOf, library, listDir, findSub,
  fbFile, readFeedback, writeFeedback, feedbackFiles, STAGES, STAGE_KEYS, STATUS, readProject, writeProject, projectFiles, pushInbox,
  versionOf, previousVersion, inferStage,
};
