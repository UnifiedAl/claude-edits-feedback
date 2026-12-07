// Extra API routes (phases 0-5 of the 2026-12 upgrade). server.js keeps the original routes.
"use strict";
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const S = require("./store");

// note fields the app may set (anything else in the request is ignored)
const NOTE_KEYS = ["time", "end", "frame", "text", "category", "pin", "framing", "status", "author", "reply",
  "tag", "voice", "row", "broll", "take", "pending", "quick", "still", "transcriptEdit", "check", "from", "clientReq"];
const KEEP_NULL = new Set(["end", "pin", "framing", "reply"]);   // old behaviour: these may be stored as null

function saveNote(file, body) {
  const fb = S.readFeedback(file);
  if (body.fps) fb.fps = body.fps;
  const n = body.note || {};
  const now = new Date().toISOString();
  let note = n.id ? fb.notes.find((x) => x.id === n.id) : null;
  if (!note) {
    note = { id: (fb.notes.reduce((m, x) => Math.max(m, x.id), 0) || 0) + 1, created: now, status: "open" };
    fb.notes.push(note);
  }
  for (const k of NOTE_KEYS) if (k in n) { if (n[k] === null && !KEEP_NULL.has(k)) delete note[k]; else note[k] = n[k]; }
  note.updated = now;
  if (body.snapshot && /^data:image\/png;base64,/.test(body.snapshot)) {
    const name = `${S.slugFor(file)}__note${note.id}.png`;
    fs.writeFileSync(path.join(S.SNAPS, name), Buffer.from(body.snapshot.split(",")[1], "base64"));
    note.snapshot = name;
  }
  S.writeFeedback(file, fb);
  if (note.tag === "CLIENT" && n.pending === false) clientNoteChecked(file, note);
  return fb;
}
// a CLIENT note the reviewer has checked becomes actionable: tell Claude through the inbox
function clientNoteChecked(file, note) {
  const dir = S.projectDirOf(file); if (!dir) return;
  const st = S.readProject(dir);
  const it = st.inbox.find((x) => x.type === "client-notes" && !x.done && x.data && x.data.file === file);
  if (it) { it.data.notes = [...new Set([...(it.data.notes || []), note.id])]; it.text = `${it.data.notes.length} CLIENT notes checked on ${path.basename(file)}: ready to action (#${it.data.notes.join(", #")})`; it.at = new Date().toISOString(); }
  else S.pushInbox(st, "client-notes", `CLIENT note #${note.id} checked on ${path.basename(file)}: ready to action`, { file, notes: [note.id] });
  st.status = { state: "queued", note: "Client notes checked", at: new Date().toISOString() };
  S.writeProject(dir, st);
}

// ---------- probe (fps etc., cached by path + mtime) ----------
const probeCache = new Map();
function probe(file) {
  return new Promise((resolve) => {
    let st; try { st = fs.statSync(file); } catch { return resolve({ error: "missing" }); }
    const key = file + "|" + st.mtimeMs;
    if (probeCache.has(key)) return resolve(probeCache.get(key));
    execFile("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate,avg_frame_rate,width,height,nb_frames:format=duration", "-of", "json", file],
      { timeout: 15000 }, (err, out) => {
        let r = { fps: S.CONFIG.defaultFps || 25, source: "default" };
        if (!err) try {
          const j = JSON.parse(out), s = (j.streams || [])[0] || {};
          const rate = (x) => { const [a, b] = String(x || "").split("/").map(Number); return a && b ? a / b : a || 0; };
          const fps = rate(s.avg_frame_rate) || rate(s.r_frame_rate);
          if (fps > 1 && fps < 240) r = { fps: Math.round(fps * 1000) / 1000, source: "ffprobe" };
          Object.assign(r, { width: s.width, height: s.height, duration: Number((j.format || {}).duration) || null, frames: Number(s.nb_frames) || null });
        } catch {}
        probeCache.set(key, r);
        resolve(r);
      });
  });
}

// ---------- project helpers ----------
function dirFromId(id) {
  const d = Buffer.from(String(id), "base64url").toString("utf8");
  if (!S.insideRoots(d)) throw new Error("bad project");
  return d;
}
function projectView(dir) {
  const st = S.readProject(dir);
  const lib = S.library();
  const inP = (x) => x.project === dir;
  return {
    ...st, id: S.idOf(dir), dir, name: path.basename(dir),
    stageList: S.STAGES.map(([k, label]) => ({ key: k, label, approved: (st.stages[k] || {}).approved || null, by: (st.stages[k] || {}).by || null })),
    statusLabels: S.STATUS,
    videos: lib.videos.filter(inP).map(slim), stills: lib.stills.filter(inP).map(slim), plans: lib.plans.filter(inP).map(slim),
    extras: require("./extras").projectExtras(dir, st),
  };
}
const slim = (v) => ({ id: v.id, name: v.name, sub: v.sub, mtime: v.mtime, size: v.size, open: v.open, notes: v.notes, kind: v.kind });

function projectAction(dir, b) {
  const st = S.readProject(dir);
  const by = b.by || "Reviewer";
  const now = new Date().toISOString();
  const label = (k) => (S.STAGES.find((s) => s[0] === k) || [k, k])[1];
  if (b.action === "approve" || b.action === "setStage") delete st.inferred;
  switch (b.action) {
    case "approve": {
      const k = b.stage || st.stage;
      const i = S.STAGE_KEYS.indexOf(k); if (i < 0) throw new Error("unknown stage");
      st.stages[k] = { approved: now, by, ...(b.file ? { file: b.file } : {}) };
      const curI = S.STAGE_KEYS.indexOf(st.stage);
      if (curI > i || st.stage === "done") {   // re-approving an earlier stage: record it, don't move the video back
        S.pushInbox(st, "approval", `${label(k)} approved again${b.file ? ` (${path.basename(b.file)})` : ""}`, { stage: k, file: b.file || null });
        break;
      }
      const next = S.STAGE_KEYS[i + 1] || "done";
      st.stage = next;
      S.pushInbox(st, "approval", `${label(k)} approved${b.file ? ` (${path.basename(b.file)})` : ""} → next: ${next === "done" ? "all done" : label(next)}`, { stage: k, next, file: b.file || null });
      // Claude has work to do next, except when it goes out to the client or everything is done
      st.status = next === "client" || next === "done" ? { state: next === "client" ? "waiting" : "", note: next === "client" ? "With the client" : "", at: now } : { state: "queued", note: `${label(next)} next`, at: now };
      if (next === "audio") st.audio.requested = st.audio.requested || now;   // approved build → export raw audio
      break;
    }
    case "setStage": {
      if (!S.STAGE_KEYS.includes(b.stage) && b.stage !== "done") throw new Error("unknown stage");
      st.stage = b.stage;
      if (b.unapprove) delete st.stages[b.stage];
      break;
    }
    case "ready": {
      const lib = S.library(true);
      const files = lib.videos.concat(lib.stills, lib.plans).filter((v) => v.project === dir && v.open).map((v) => ({ path: v.path, open: v.open }));
      st.ready = { at: now, by, files, note: b.note || "" };
      st.inbox = st.inbox.filter((x) => !(x.type === "notes" && !x.done));   // pressing it again replaces the last one
      const n = files.reduce((a, f) => a + f.open, 0);
      S.pushInbox(st, "notes", `${n} open note${n === 1 ? "" : "s"} ready to action` + (b.note ? ` · "${b.note}"` : ""), { files });
      st.status = { state: "queued", note: "Notes ready", at: now };
      break;
    }
    case "unready": {
      st.ready = null;
      st.inbox = st.inbox.filter((x) => !(x.type === "notes" && !x.done));
      st.status = { state: "", note: "", at: now };
      break;
    }
    case "client": {   // pasted client email / message
      const text = String(b.text || "").trim(); if (!text) throw new Error("empty");
      const id = (st.client.reduce((m, x) => Math.max(m, x.id || 0), 0) || 0) + 1;
      st.client.push({ id, at: now, by, text, file: b.file || null, status: "new" });
      S.pushInbox(st, "client", `CLIENT request #${id}${b.file ? ` on ${path.basename(b.file)}` : ""}: turn it into timestamped CLIENT notes`, { request: id, file: b.file || null });
      break;
    }
    case "deliverables": {
      const items = (b.items || []).filter((x) => /^(9x16|1x1|16x9)-(subs|nosubs)$/.test(x));
      if (!items.length) throw new Error("tick at least one");
      st.deliverables.request = { at: now, by, items, status: "requested", note: b.note || "" };
      S.pushInbox(st, "deliverables", `Deliverables requested: ${items.map(require("./extras").delivLabel).join(", ")}`, { items });
      st.status = { state: "queued", note: "Deliverables requested", at: now };
      break;
    }
    case "audioRequest": {
      st.audio.requested = now;
      S.pushInbox(st, "audio-export", "Raw dialogue audio requested: export the WAV to Audio/ for Adobe Podcast", {});
      break;
    }
    case "pick": {   // option pickers: hook boxes, music, takes, b-roll …
      if (!b.key) throw new Error("no key");
      st.inbox = st.inbox.filter((x) => !(x.type === "pick" && !x.done && x.data && x.data.key === b.key));   // a new pick replaces the last one
      st.picks[b.key] = { choice: b.choice, label: b.label || b.choice, kind: b.kind || "option", group: b.group || b.key, at: now, by, ...(b.data ? { data: b.data } : {}) };
      S.pushInbox(st, "pick", `PICK ${b.group || b.key}: ${b.label || b.choice}`, { key: b.key });
      break;
    }
    case "unpick": {   // the reviewer clicked their pick again to take it back
      if (!b.key) throw new Error("no key");
      const was = st.picks[b.key]; if (!was) break;
      delete st.picks[b.key];
      const pending = st.inbox.some((x) => x.type === "pick" && !x.done && x.data && x.data.key === b.key);
      st.inbox = st.inbox.filter((x) => !(x.type === "pick" && !x.done && x.data && x.data.key === b.key));
      // Claude already saw the pick: tell it the pick is gone. Not seen yet: just drop it.
      if (!pending) S.pushInbox(st, "pick", `PICK ${was.group || b.key}: taken back (was ${was.label}), nothing picked now`, { key: b.key, unpicked: was.label });
      break;
    }
    case "gradeRef": { st.gradeRef = b.path || null; break; }
    default: throw new Error("unknown action");
  }
  S.writeProject(dir, st);
  return projectView(dir);
}

// ---------- carry-forward check on an older version's note ----------
function checkNote(file, b) {
  const fb = S.readFeedback(file);
  const n = fb.notes.find((x) => x.id === Number(b.note)); if (!n) throw new Error("no such note");
  if (b.state) n.check = { state: b.state, at: new Date().toISOString(), in: b.inFile ? path.basename(b.inFile) : null };
  else delete n.check;
  n.updated = new Date().toISOString();
  S.writeFeedback(file, fb);
  return fb;
}

async function handle(req, res, url, ctx) {
  const { send } = ctx, q = url.searchParams, p = url.pathname;
  if (p === "/api/probe") { const f = S.pathFromId(q.get("id")); await ctx.materialize(f); return send(res, 200, await probe(f)); }
  if (p === "/api/pulse") {
    const lib = S.library();
    const newest = lib.videos[0];
    return send(res, 200, { projects: lib.projects.map((x) => ({ id: x.id, dir: x.dir, name: x.name, status: x.status, ready: x.ready, stage: x.stage })),
      newest: newest ? { id: newest.id, project: newest.project, mtime: newest.mtime, name: newest.name } : null, count: lib.videos.length });
  }
  if (p === "/api/project" && req.method === "GET") {
    let dir;
    if (q.get("file")) { dir = S.projectDirOf(S.pathFromAnyId(q.get("file"))); if (!dir) return send(res, 200, { none: true }); }
    else dir = dirFromId(q.get("dir"));
    return send(res, 200, projectView(dir));
  }
  if (p === "/api/project" && req.method === "POST") {
    const b = await ctx.readBody(req);
    return send(res, 200, projectAction(dirFromId(b.dir), b));
  }
  if (p === "/api/previous") {   // previous version of a preview + its notes (carry-forward / A-B)
    const file = S.pathFromId(q.get("id"));
    const prev = S.previousVersion(file);
    if (!prev) return send(res, 200, { none: true });
    return send(res, 200, { id: S.idOf(prev), name: path.basename(prev), feedback: S.readFeedback(prev) });
  }
  if (p === "/api/check" && req.method === "POST") {
    const b = await ctx.readBody(req);
    return send(res, 200, checkNote(S.pathFromId(b.id), b));
  }
  return require("./extras").handle(req, res, url, ctx);
}

function startWatchers(ctx) { require("./extras").startWatchers(ctx); }

module.exports = { handle, saveNote, startWatchers, NOTE_KEYS, probe, projectView, projectAction, dirFromId };
