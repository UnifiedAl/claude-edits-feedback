// Claude Edits Feedback: local review server for video previews.
// No dependencies. Run: node server.js   (default http://localhost:4747)
// Feedback lives in data/<slug>.json (source of truth) and data/<slug>.md (readable summary for Claude).
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { toMarkdown } = require("./lib");

const ROOT = __dirname;
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf8"));
const PORT = Number(process.env.PORT || CONFIG.port || 4747);
const DATA = path.join(ROOT, "data");
const SNAPS = path.join(DATA, "snapshots");
fs.mkdirSync(SNAPS, { recursive: true });

const VIDEO_EXT = new Set([".mp4", ".mov", ".m4v", ".webm"]);
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
};

// ---------- library ----------
function scan(dir, depth, out) {
  if (depth < 0) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) scan(p, depth - 1, out);
    else if (VIDEO_EXT.has(path.extname(e.name).toLowerCase()) && inReviewFolder(p)) {
      try { const st = fs.statSync(p); out.push({ path: p, size: st.size, mtime: st.mtimeMs }); } catch {}
    }
  }
}
function inReviewFolder(p) {
  const only = CONFIG.onlyInFolders;
  if (!only || !only.length) return true;
  const parts = path.dirname(p).split(path.sep).map((x) => x.toLowerCase());
  return only.some((f) => parts.includes(f.toLowerCase()));
}
function insideRoots(p) {
  const r = path.resolve(p);
  return CONFIG.roots.some((root) => r === path.resolve(root) || r.startsWith(path.resolve(root) + path.sep));
}
function slugFor(p) {
  const base = path.basename(p, path.extname(p)).replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80);
  const h = crypto.createHash("sha1").update(path.resolve(p)).digest("hex").slice(0, 8);
  return `${base}__${h}`;
}
function library() {
  const vids = [];
  for (const root of CONFIG.roots) scan(root, CONFIG.scanDepth ?? 6, vids);
  return vids
    .map((v) => {
      const fb = readFeedback(v.path);
      const open = fb.notes.filter((n) => n.status !== "resolved").length;
      return {
        ...v, id: Buffer.from(v.path).toString("base64url"), name: path.basename(v.path),
        folder: path.relative(CONFIG.roots.find((r) => v.path.startsWith(r)) || "/", path.dirname(v.path)),
        root: CONFIG.roots.find((r) => v.path.startsWith(r)), notes: fb.notes.length, open,
      };
    })
    .sort((a, b) => b.mtime - a.mtime);
}
function pathFromId(id) {
  const p = Buffer.from(String(id), "base64url").toString("utf8");
  if (!insideRoots(p) || !VIDEO_EXT.has(path.extname(p).toLowerCase())) throw new Error("bad video id");
  return p;
}

// ---------- feedback store ----------
function fbFile(p) { return path.join(DATA, slugFor(p) + ".json"); }
function readFeedback(p) {
  try { return JSON.parse(fs.readFileSync(fbFile(p), "utf8")); }
  catch { return { video: p, fps: CONFIG.defaultFps || 25, notes: [] }; }
}
function writeFeedback(p, fb) {
  fb.video = p;
  fb.updated = new Date().toISOString();
  fb.notes.sort((a, b) => a.time - b.time || a.created.localeCompare(b.created));
  const f = fbFile(p);
  fs.writeFileSync(f + ".tmp", JSON.stringify(fb, null, 2));
  fs.renameSync(f + ".tmp", f);
  fs.writeFileSync(f.replace(/\.json$/, ".md"), toMarkdown(fb, SNAPS));
}
// ---------- http ----------
function send(res, code, body, type = "application/json") {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req, limit = 25e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}
function streamFile(req, res, file, type) {
  let st;
  try { st = fs.statSync(file); } catch { return send(res, 404, { error: "not found" }); }
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? parseInt(m[1], 10) : 0;
    let end = m && m[2] ? parseInt(m[2], 10) : st.size - 1;
    if (!m || start >= st.size) { res.writeHead(416, { "Content-Range": `bytes */${st.size}` }); return res.end(); }
    end = Math.min(end, st.size - 1);
    res.writeHead(206, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${st.size}`, "Content-Length": end - start + 1, "Cache-Control": "no-store" });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": st.size, "Cache-Control": "no-store" });
    fs.createReadStream(file).pipe(res);
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  try {
    if (p === "/api/library") return send(res, 200, { roots: CONFIG.roots, videos: library() });
    if (p === "/api/video") {
      const file = pathFromId(url.searchParams.get("id"));
      return streamFile(req, res, file, MIME[path.extname(file).toLowerCase()] || "application/octet-stream");
    }
    // framing companion (tools/framing/export_framing.py): <dir>/.framing/<stem>.json + .mp4
    if (p === "/api/framing" || p === "/api/framing-video") {
      const file = pathFromId(url.searchParams.get("id"));
      const base = path.join(path.dirname(file), ".framing", path.basename(file, path.extname(file)));
      if (p === "/api/framing-video") return streamFile(req, res, base + ".mp4", "video/mp4");
      try { return send(res, 200, JSON.parse(fs.readFileSync(base + ".json", "utf8"))); }
      catch { return send(res, 200, { none: true }); }
    }
    if (p === "/api/feedback" && req.method === "GET") {
      const file = pathFromId(url.searchParams.get("id"));
      return send(res, 200, readFeedback(file));
    }
    if (p === "/api/notes" && req.method === "POST") {
      const body = await readBody(req);
      const file = pathFromId(body.id);
      const fb = readFeedback(file);
      if (body.fps) fb.fps = body.fps;
      const n = body.note || {};
      const now = new Date().toISOString();
      let note = n.id ? fb.notes.find((x) => x.id === n.id) : null;
      if (!note) {
        note = { id: (fb.notes.reduce((m, x) => Math.max(m, x.id), 0) || 0) + 1, created: now, status: "open" };
        fb.notes.push(note);
      }
      for (const k of ["time", "end", "frame", "text", "category", "pin", "framing", "status", "author", "reply"]) if (k in n) note[k] = n[k];
      note.updated = now;
      if (body.snapshot && /^data:image\/png;base64,/.test(body.snapshot)) {
        const name = `${slugFor(file)}__note${note.id}.png`;
        fs.writeFileSync(path.join(SNAPS, name), Buffer.from(body.snapshot.split(",")[1], "base64"));
        note.snapshot = name;
      }
      writeFeedback(file, fb);
      return send(res, 200, fb);
    }
    if (p === "/api/notes" && req.method === "DELETE") {
      const file = pathFromId(url.searchParams.get("id"));
      const nid = Number(url.searchParams.get("note"));
      const fb = readFeedback(file);
      const gone = fb.notes.find((x) => x.id === nid);
      fb.notes = fb.notes.filter((x) => x.id !== nid);
      if (gone && gone.snapshot) fs.rmSync(path.join(SNAPS, gone.snapshot), { force: true });
      writeFeedback(file, fb);
      return send(res, 200, fb);
    }
    if (p.startsWith("/snapshots/")) {
      const f = path.join(SNAPS, path.basename(p));
      return streamFile(req, res, f, "image/png");
    }
    // static
    const rel = p === "/" ? "index.html" : p.replace(/^\/+/, "");
    const f = path.join(ROOT, "public", path.normalize(rel));
    if (!f.startsWith(path.join(ROOT, "public"))) return send(res, 403, { error: "forbidden" });
    if (!fs.existsSync(f)) return send(res, 404, { error: "not found" });
    return send(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || "application/octet-stream");
  } catch (e) {
    return send(res, 400, { error: String(e.message || e) });
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`Claude Edits Feedback → http://localhost:${PORT}`));
