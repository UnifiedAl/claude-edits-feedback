// Claude Edits Feedback: local review server for video previews, stills and plans.
// No dependencies. Run: node server.js   (default http://localhost:4747, localhost only)
// Feedback lives in data/<slug>.json (source of truth) and data/<slug>.md (readable summary for Claude).
// Project state (stages, status badge, inbox for `node cli.js next`) lives in data/projects/<slug>.json.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const S = require("./store");
const { CONFIG, DATA, SNAPS, MIME } = S;
const routes = require("./routes");

const PORT = Number(process.env.PORT || CONFIG.port || 4747);
const STARTED = new Date().toISOString();
let VERSION = "";
try { VERSION = require("child_process").execSync("git rev-parse --short HEAD", { cwd: __dirname, stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch {}

// ---------- http helpers ----------
function send(res, code, body, type = "application/json", extra = {}) {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", ...extra });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req, limit = 40e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}
// iCloud "Optimise Mac Storage" can leave Desktop files as dataless placeholders. A process started by launchd
// isn't allowed to pull them down by reading (EDEADLK, errno 11), so ask iCloud to download it and wait.
function readable(file) {
  return new Promise((resolve) => {
    fs.open(file, "r", (e, fd) => {
      if (e) return resolve(e);
      fs.read(fd, Buffer.alloc(1), 0, 1, 0, (e2) => { fs.close(fd, () => {}); resolve(e2 || null); });
    });
  });
}
const isDataless = (e) => e && (e.errno === -11 || e.errno === 11 || e.code === "EDEADLK" || /system error -11/.test(e.message));
async function materialize(file) {
  let e = await readable(file);
  if (!isDataless(e)) return e;
  console.log(`[${new Date().toISOString()}] iCloud placeholder, downloading: ${file}`);
  require("child_process").execFile("/usr/bin/brctl", ["download", file], () => {});
  for (let i = 0; i < 120 && isDataless(e); i++) { await new Promise((r) => setTimeout(r, 500)); e = await readable(file); }
  return e;
}
async function streamFile(req, res, file, type, extra = {}) {
  let st;
  try { st = fs.statSync(file); } catch { return send(res, 404, { error: "not found" }); }
  const bad = await materialize(file);
  if (bad) return send(res, isDataless(bad) ? 503 : 500, { error: isDataless(bad) ? "Still downloading from iCloud: try again in a moment" : String(bad.message) });
  try { st = fs.statSync(file); } catch {}
  type = type || MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? parseInt(m[1], 10) : 0;
    let end = m && m[2] ? parseInt(m[2], 10) : st.size - 1;
    if (m && !m[1] && m[2]) { start = Math.max(0, st.size - parseInt(m[2], 10)); end = st.size - 1; }   // suffix range
    if (!m || start >= st.size) { res.writeHead(416, { "Content-Range": `bytes */${st.size}` }); return res.end(); }
    end = Math.min(end, st.size - 1);
    res.writeHead(206, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${st.size}`, "Content-Length": end - start + 1, "Cache-Control": "no-store", ...extra });
    pipeSafe(fs.createReadStream(file, { start, end }), res);
  } else {
    res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": st.size, "Cache-Control": "no-store", ...extra });
    pipeSafe(fs.createReadStream(file), res);
  }
}
// a read error mid-stream must never take the server down
function pipeSafe(rs, res) {
  rs.on("error", (e) => { console.log(`[${new Date().toISOString()}] read error: ${e.message}`); res.destroy(); });
  res.on("close", () => rs.destroy());
  rs.pipe(res);
}
const ctx = { send, readBody, streamFile, materialize, PORT, STARTED, VERSION };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  try {
    if (p === "/api/health") return send(res, 200, { ok: true, pid: process.pid, started: STARTED, uptime: Math.round(process.uptime()), version: VERSION, port: PORT, data: DATA });
    if (p === "/api/library") return send(res, 200, { roots: CONFIG.roots, ...S.library(url.searchParams.get("force") === "1") });
    if (p === "/api/video") {
      const file = S.pathFromId(url.searchParams.get("id"));
      return streamFile(req, res, file);
    }
    // framing companion (tools/framing/export_framing.py): <dir>/.framing/<stem>.json + .mp4
    if (p === "/api/framing" || p === "/api/framing-video") {
      const file = S.pathFromId(url.searchParams.get("id"));
      const base = path.join(path.dirname(file), ".framing", path.basename(file, path.extname(file)));
      if (p === "/api/framing-video") return streamFile(req, res, base + ".mp4", "video/mp4");
      if (fs.existsSync(base + ".json")) await materialize(base + ".json");
      try { return send(res, 200, JSON.parse(fs.readFileSync(base + ".json", "utf8"))); }
      catch { return send(res, 200, { none: true }); }
    }
    if (p === "/api/feedback" && req.method === "GET") {
      const file = S.pathFromAnyId(url.searchParams.get("id"), S.REVIEWABLE);
      return send(res, 200, S.readFeedback(file));
    }
    if (p === "/api/notes" && req.method === "POST") {
      const body = await readBody(req);
      const file = S.pathFromAnyId(body.id, S.REVIEWABLE);
      return send(res, 200, routes.saveNote(file, body));
    }
    if (p === "/api/notes" && req.method === "DELETE") {
      const file = S.pathFromAnyId(url.searchParams.get("id"), S.REVIEWABLE);
      const nid = Number(url.searchParams.get("note"));
      const fb = S.readFeedback(file);
      const gone = fb.notes.find((x) => x.id === nid);
      fb.notes = fb.notes.filter((x) => x.id !== nid);
      if (gone && gone.snapshot) fs.rmSync(path.join(SNAPS, gone.snapshot), { force: true });
      S.writeFeedback(file, fb);
      return send(res, 200, fb);
    }
    if (p.startsWith("/snapshots/")) return streamFile(req, res, path.join(SNAPS, path.basename(p)), "image/png");
    if (p.startsWith("/api/")) { const r = await routes.handle(req, res, url, ctx); if (r !== false) return; return send(res, 404, { error: "unknown api" }); }
    // static
    const rel = p === "/" ? "index.html" : p.replace(/^\/+/, "");
    const f = path.join(S.ROOT, "public", path.normalize(rel));
    if (!f.startsWith(path.join(S.ROOT, "public"))) return send(res, 403, { error: "forbidden" });
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return send(res, 404, { error: "not found" });
    return send(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || "application/octet-stream");
  } catch (e) {
    if (!res.headersSent) return send(res, 400, { error: String(e.message || e) });
  }
});
// last line of defence: log and keep serving (launchd restarts us if we do die)
process.on("uncaughtException", (e) => console.log(`[${new Date().toISOString()}] uncaught: ${e && e.stack || e}`));
process.on("unhandledRejection", (e) => console.log(`[${new Date().toISOString()}] unhandled rejection: ${e && e.stack || e}`));
// Never run two copies: if the port is taken, exit quietly (exit 0 so launchd does not restart us).
server.on("error", (e) => {
  if (e.code === "EADDRINUSE") { console.log(`[${new Date().toISOString()}] port ${PORT} already in use: another copy is running, exiting.`); process.exit(0); }
  throw e;
});
server.listen(PORT, "127.0.0.1", () => {
  console.log(`[${STARTED}] Claude Edits Feedback → http://localhost:${PORT} (pid ${process.pid}, data ${DATA})`);
  routes.startWatchers(ctx);
});
