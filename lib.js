// Shared helpers for server.js and cli.js
"use strict";
const path = require("path");
const frameOf = (sec, fps) => Math.floor(sec * fps + 1e-3);
function tc(sec, fps) {
  const nom = Math.round(fps) || 25;   // 29.97 → 30 for the mm:ss:ff display
  const f = frameOf(sec, fps), ff = f % nom, s = Math.floor(f / nom);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}:${String(ff).padStart(2, "0")}`;
}
const pct = (v) => `${Math.round(v * 100)}%`;
function where(p) {
  if (!p) return "";
  return p.w ? `box x ${pct(p.x)}–${pct(p.x + p.w)}, y ${pct(p.y)}–${pct(p.y + p.h)}` : `point x ${pct(p.x)}, y ${pct(p.y)}`;
}
function rangeText(n, fps) {
  const isRange = n.end != null && n.end > n.time;
  return {
    tc: isRange ? `${tc(n.time, fps)} → ${tc(n.end, fps)}` : tc(n.time, fps),
    frames: isRange ? `frames ${frameOf(n.time, fps)}–${frameOf(n.end, fps)}` : `frame ${frameOf(n.time, fps)}`,
  };
}
function toMarkdown(fb, snapDir) {
  const fps = fb.fps || 25;
  const open = fb.notes.filter((n) => n.status !== "resolved");
  const L = [`# Feedback: ${path.basename(fb.video)}`, ``, `Video: \`${fb.video}\``,
    `FPS: ${fps} · Notes: ${fb.notes.length} (${open.length} open) · Updated: ${fb.updated}`, ``,
    `Pin coordinates are % of the frame from the top-left.`, ``];
  for (const n of fb.notes) {
    const r = rangeText(n, fps);
    L.push(`## [${n.status === "resolved" ? "x" : " "}] ${r.tc} (${r.frames}) · ${n.category || "General"} · #${n.id}`);
    if (n.pin) L.push(`Pinned: ${where(n.pin)}`);
    if (n.framing) L.push(framingText(n.framing));
    if (n.snapshot) L.push(`Snapshot: \`${path.join(snapDir, n.snapshot)}\``);
    L.push(``, (n.text || "").trim(), ``);
    if (n.reply) L.push(`> **Claude:** ${n.reply.replace(/\n/g, "\n> ")}`, ``);
  }
  return L.join("\n");
}
// framing note: the 9:16 box the reviewer wants, in SOURCE-normalised coords (see tools/framing/export_framing.py)
function framingText(f) {
  if (!f || !f.rect) return "";
  const r = f.rect, o = f.orig || {}, pct = (v) => (v * 100).toFixed(1) + "%";
  const who = (f.kind === "broll" ? `b-roll ${f.id}` : `take ${f.id ?? f.take ?? "?"}`) + (f.target && f.target !== "9:16" ? ` · TARGET ${f.target}` : "");
  const src = f.src ? ` · ${path.basename(f.src)} ${f.srcW}x${f.srcH}` : "";
  let s = `FRAMING (${who}${src}): wanted box x ${pct(r.x)} y ${pct(r.y)} w ${pct(r.w)} h ${pct(r.h)}` +
    ` -> centre x ${f.cx?.toFixed(4)} · fy ${f.fy?.toFixed(4)} · zoom ${(f.zoom * 100).toFixed(1)}%` +
    (o.w ? ` (was centre x ${(o.x + o.w / 2).toFixed(4)} · zoom ${(f.origZoom * 100).toFixed(1)}%)` : "");
  if (f.kind === "broll") s += `\n   -> shots file columns: ${f.cx?.toFixed(4)} ${f.fy?.toFixed(4)} ${(f.shotZoom ?? f.zoom).toFixed(3)}` + (f.push && f.push !== 1 ? ` (push-in ${((f.push - 1) * 100).toFixed(1)}% taken out)` : "");
  else s += `\n   -> framing.txt: ${f.id ?? f.take}  ${f.cx?.toFixed(4)} 1.00 ${f.fy?.toFixed(4)}` + (Math.abs(f.zoom - f.origZoom) > 0.01 ? `  + zoom ${(f.zoom * 100).toFixed(1)}% (needs a per-span zoom in render_cut)` : "");
  if (f.target && f.target !== "9:16") s += `\n   -> this box is for the ${f.target} version (centre x / fy / zoom relative to the full-height picture)`;
  if (f.applyAll) s += `\n   -> APPLY TO EVERY A-ROLL TAKE (reviewer ticked "copy to all A-roll shots")`;
  return s;
}
module.exports = { frameOf, tc, where, rangeText, toMarkdown, framingText };
