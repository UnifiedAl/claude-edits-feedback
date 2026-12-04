// Extra API routes (phases 0-5 of the 2026-12 upgrade). server.js keeps the original routes.
"use strict";
const fs = require("fs");
const path = require("path");
const S = require("./store");

// note fields the app may set (anything else in the request is ignored)
const NOTE_KEYS = ["time", "end", "frame", "text", "category", "pin", "framing", "status", "author", "reply",
  "tag", "voice", "row", "broll", "take", "pending", "quick", "still", "transcriptEdit"];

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
  for (const k of NOTE_KEYS) if (k in n) { if (n[k] === null && !["end", "pin", "framing", "reply"].includes(k)) delete note[k]; else note[k] = n[k]; }
  note.updated = now;
  if (body.snapshot && /^data:image\/png;base64,/.test(body.snapshot)) {
    const name = `${S.slugFor(file)}__note${note.id}.png`;
    fs.writeFileSync(path.join(S.SNAPS, name), Buffer.from(body.snapshot.split(",")[1], "base64"));
    note.snapshot = name;
  }
  S.writeFeedback(file, fb);
  return fb;
}

async function handle(req, res, url, ctx) {
  return false;
}
function startWatchers() {}

module.exports = { handle, saveNote, startWatchers, NOTE_KEYS };
