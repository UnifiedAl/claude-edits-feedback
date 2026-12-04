// Phase 4: Script tab. Transcript companion (word timings on the preview's timeline) synced to the player:
// click a word to jump, Shift-click to select words then ✂ cut them, ✂ a whole line, drag ⋮⋮ to reorder lines,
// ✎ to fix the caption text. Every change is saved as a note (with `transcriptEdit`) so Claude gets it via the CLI.
// Take picker: an alternates companion lists other takes of a line; preview them and pick one (saved as a note + pick).
"use strict";
const SC = { tr: null, alt: null, forId: null, sel: null, now: null, openTakes: new Set(), drag: null };
const scPane = Tabs.add("script", "Script", { title: "Transcript (click a word to jump) and alternate takes", onShow: () => renderScript() });
scPane.innerHTML = `<div class="sheet-bar sc-help">Click a word to jump · <b>Shift</b>-click to select words, then ✂ · ✂ line · drag ⋮⋮ to reorder · ✎ fix caption</div>
  <div class="pane-body"><div id="scLines" class="sc-lines"></div></div>
  <div class="sc-selbar" id="scSel" hidden></div>
  <video id="takeVid" class="take-vid" playsinline hidden></video>`;
Tabs.visible("script", false);
const jsonPost = (url, body) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function loadScript(v) {
  SC.tr = null; SC.alt = null; SC.sel = null; SC.forId = v && v.id; SC.openTakes.clear();
  if (!v || (v.kind && v.kind !== "video")) { Tabs.visible("script", false); return; }
  const [tr, alt] = await Promise.all(["transcript", "alternates"].map((k) => api(`/api/companion?id=${encodeURIComponent(v.id)}&kind=${k}`).catch(() => ({ none: true }))));
  if (SC.forId !== v.id) return;
  SC.tr = tr.none ? null : tr; SC.alt = alt.none ? null : alt;
  Tabs.visible("script", !!(SC.tr || SC.alt));
  Tabs.badge("script", SC.alt && SC.alt.lines ? `${SC.alt.lines.length} takes` : "");
  renderScript();
}
// transcript lines (or, with only an alternates companion, its lines)
function baseLines() {
  if (SC.tr) return SC.tr.lines.map((l) => ({ ...l, words: (l.words || []).map(([w, s, e]) => ({ w, s, e })) }));
  if (SC.alt) return SC.alt.lines.map((l, i) => ({ id: l.line || `A${i + 1}`, s: l.t0 || 0, e: l.t1 || 0, text: l.text || "", words: (l.text || "").split(/\s+/).filter(Boolean).map((w) => ({ w, s: l.t0 || 0, e: l.t1 || 0 })) }));
  return [];
}
const edits = () => (S.fb.notes || []).filter((n) => n.transcriptEdit && n.status !== "resolved");
function altFor(line) {
  if (!SC.alt) return null;
  return SC.alt.lines.find((a) => a.line === line.id) || SC.alt.lines.find((a) => a.t0 != null && a.t0 < line.e && a.t1 > line.s && Math.min(a.t1, line.e) - Math.max(a.t0, line.s) > 0.5 * (line.e - line.s));
}
function ordered(lines) {
  const order = lines.slice();
  for (const n of edits().filter((x) => x.transcriptEdit.op === "move").sort((a, b) => String(a.created).localeCompare(String(b.created)))) {
    const te = n.transcriptEdit, i = order.findIndex((l) => l.id === te.line); if (i < 0) continue;
    const [l] = order.splice(i, 1);
    const j = te.after ? order.findIndex((x) => x.id === te.after) + 1 : 0;
    order.splice(j, 0, { ...l, moved: n.id });
  }
  return order;
}
function renderScript() {
  const box = $("#scLines"); if (!box) return;
  if (!SC.tr && !SC.alt) { box.innerHTML = `<div class="none">No transcript for this video yet. Claude makes one with <code>node cli.js companions &lt;preview&gt;</code>.</div>`; return; }
  const lines = ordered(baseLines()), ed = edits();
  const struck = (line, i) => ed.find((n) => n.transcriptEdit.op === "cut" && n.transcriptEdit.line === line.id && i >= n.transcriptEdit.from && i <= n.transcriptEdit.to);
  const capFix = (line) => ed.filter((n) => n.transcriptEdit.op === "caption" && n.transcriptEdit.line === line.id).pop();
  const takeNote = (line) => (S.fb.notes || []).filter((n) => n.take && n.take.line === line.id && n.status !== "resolved").pop();
  box.innerHTML = lines.map((l) => {
    const allCut = l.words.length && l.words.every((_, i) => struck(l, i));
    const cf = capFix(l), alt = altFor(l), tn = takeNote(l);
    const sel = SC.sel && SC.sel.line === l.id ? SC.sel : null;
    return `<div class="sc-line ${allCut ? "cut" : ""} ${l.moved ? "moved" : ""}" data-line="${esc(l.id)}" draggable="true">
      <span class="grip" title="Drag to reorder this line">⋮⋮</span>
      <div class="sc-main">
        <div class="sc-top"><span class="sc-tc" data-s="${l.s}">${tc(l.s)}</span>${l.moved ? `<span class="tag">moved (#${l.moved})</span>` : ""}${tn ? `<span class="tag tag-take">take ${esc(tn.take.take)} picked</span>` : ""}</div>
        <div class="sc-words">${l.words.map((w, i) => `<span class="w ${struck(l, i) ? "struck" : ""} ${sel && i >= Math.min(sel.a, sel.b) && i <= Math.max(sel.a, sel.b) ? "sel" : ""}" data-i="${i}" data-s="${w.s}" data-e="${w.e}">${esc(w.w)}</span>`).join(" ")}</div>
        ${l.caption || cf ? `<div class="sc-cap">${cf ? `Caption → <b>${esc(cf.transcriptEdit.new)}</b> <span class="muted">(was: ${esc(cf.transcriptEdit.old)})</span>` : `Caption: ${esc(l.caption)}`}</div>` : ""}
        <div class="sc-edit" hidden><input value="${esc(cf ? cf.transcriptEdit.new : l.caption || l.text)}" /><button type="button" data-act="capsave" class="primary">Save</button><button type="button" data-act="capcancel">Cancel</button></div>
        <div class="sc-btns">
          <button type="button" data-act="cutline" title="Cut the whole line">✂ line</button>
          <button type="button" data-act="caption" title="Fix the caption text for this line">✎ caption</button>
          ${alt ? `<button type="button" data-act="takes" class="${SC.openTakes.has(l.id) ? "on" : ""}" title="Alternate takes of this line">⇄ ${alt.takes.length} takes</button>` : ""}
        </div>
        ${alt && SC.openTakes.has(l.id) ? `<div class="takes">${alt.takes.map((t) => `<div class="take ${tn && tn.take.take === t.id ? "picked" : alt.current === t.id && !tn ? "current" : ""}" data-take="${esc(t.id)}">
            <button type="button" data-act="playtake" ${t.url ? "" : "disabled"} title="Preview this take">▶</button>
            <div class="tk-txt"><b>${esc(t.label || t.id)}</b>${alt.current === t.id ? ' <span class="muted">· in the cut</span>' : ""}<br><span class="muted">${esc(t.text || "")}</span></div>
            <button type="button" data-act="usetake" class="${tn && tn.take.take === t.id ? "on-ok" : ""}">${tn && tn.take.take === t.id ? "✓ Picked" : "Use this"}</button></div>`).join("")}</div>` : ""}
      </div></div>`;
  }).join("");
  renderSelBar(); markNow(true);
}
function renderSelBar() {
  const bar = $("#scSel");
  if (!SC.sel) { bar.hidden = true; return; }
  const l = baseLines().find((x) => x.id === SC.sel.line), a = Math.min(SC.sel.a, SC.sel.b), b = Math.max(SC.sel.a, SC.sel.b);
  const words = l.words.slice(a, b + 1).map((w) => w.w).join(" ");
  const hit = edits().filter((n) => n.transcriptEdit.op === "cut" && n.transcriptEdit.line === l.id && n.transcriptEdit.from <= b && n.transcriptEdit.to >= a);
  bar.hidden = false;
  bar.innerHTML = `<span>“${esc(words)}”</span><button type="button" class="primary" data-act="cutsel">✂ Cut these words</button>${hit.length ? `<button type="button" data-act="restore">↺ Restore</button>` : ""}<button type="button" data-act="selcancel" class="ghost">✕</button>`;
}
async function addEditNote(line, a, b, text, category, te) {
  const w = line.words;
  const t0 = w[a] ? w[a].s : line.s, t1 = w[b] ? w[b].e : line.e;
  S.fb = await jsonPost("/api/notes", { id: S.cur.id, fps: fpsNow(), note: { time: frameOf(t0) / fpsNow(), end: t1 > t0 ? frameOf(t1) / fpsNow() : null, frame: frameOf(t0), text, category, author: author(), transcriptEdit: te } });
  renderNotes(); renderMarkers(); refreshLibraryCounts(); renderScript();
}
const quote = (s) => `“${s.length > 70 ? s.slice(0, 67) + "…" : s}”`;
$("#scLines").addEventListener("click", async (e) => {
  const lineEl = e.target.closest(".sc-line"); if (!lineEl) return;
  const line = baseLines().find((l) => l.id === lineEl.dataset.line);
  const act = e.target.closest("button") && e.target.closest("button").dataset.act;
  const w = e.target.closest(".w");
  try {
    if (w && !act) {
      const i = Number(w.dataset.i);
      if (e.shiftKey) { SC.sel = SC.sel && SC.sel.line === line.id ? { ...SC.sel, b: i } : { line: line.id, a: i, b: i }; renderScript(); return; }
      SC.sel = null; renderSelBar();
      document.querySelectorAll("#scLines .w.sel").forEach((x) => x.classList.remove("sel"));
      seekFrame(frameOf(Number(w.dataset.s)) + 1);   // land inside the word
      return;
    }
    if (e.target.closest(".sc-tc")) return seekFrame(frameOf(line.s));
    if (act === "cutline") {
      const n = line.words.length - 1;
      await addEditNote(line, 0, n, `Cut this line: ${quote(line.text)}`, "Cut / pacing", { op: "cut", line: line.id, from: 0, to: n, words: line.text });
      toast("Line cut (saved as a note)");
    } else if (act === "caption") {
      const ed = lineEl.querySelector(".sc-edit"); ed.hidden = false; const inp = ed.querySelector("input"); inp.focus(); inp.select();
    } else if (act === "capcancel") { lineEl.querySelector(".sc-edit").hidden = true; }
    else if (act === "capsave") await saveCaption(lineEl, line);
    else if (act === "takes") { SC.openTakes.has(line.id) ? SC.openTakes.delete(line.id) : SC.openTakes.add(line.id); renderScript(); }
    else if (act === "playtake" || act === "usetake") {
      const alt = altFor(line), t = alt.takes.find((x) => x.id === e.target.closest(".take").dataset.take);
      if (act === "playtake") return playTake(t, e.target.closest(".take"));
      S.fb = await jsonPost("/api/notes", { id: S.cur.id, fps: fpsNow(), note: { time: frameOf(alt.t0 ?? line.s) / fpsNow(), end: frameOf(alt.t1 ?? line.e) / fpsNow(), frame: frameOf(alt.t0 ?? line.s),
        text: `Use ${t.label || t.id} for ${quote(line.text)}`, category: "Cut / pacing", author: author(), take: { line: line.id, take: t.id, label: t.label || t.id, src: t.src || null, in: t.in ?? null, out: t.out ?? null } } });
      if (P.proj) jsonPost("/api/project", { dir: P.proj.id, action: "pick", key: `take:${S.cur.name}:${line.id}`, group: `Take for ${line.id}`, choice: t.id, label: `${t.label || t.id} · ${line.text.slice(0, 50)}`, kind: "take", by: author() }).catch(() => {});
      renderNotes(); renderMarkers(); renderScript(); toast(`Picked ${t.label || t.id}`);
    }
  } catch (err) { toast("Failed: " + err.message); }
});
$("#scLines").addEventListener("keydown", (e) => {
  if (!e.target.closest(".sc-edit")) return;
  const lineEl = e.target.closest(".sc-line");
  if (e.key === "Enter") { e.preventDefault(); saveCaption(lineEl, baseLines().find((l) => l.id === lineEl.dataset.line)); }
  if (e.key === "Escape") { e.preventDefault(); lineEl.querySelector(".sc-edit").hidden = true; }
  e.stopPropagation();
});
async function saveCaption(lineEl, line) {
  const v = lineEl.querySelector(".sc-edit input").value.trim();
  const old = line.caption || line.text;
  if (!v || v === old) { lineEl.querySelector(".sc-edit").hidden = true; return; }
  await addEditNote(line, 0, line.words.length - 1, `Caption fix: ${quote(old)} → ${quote(v)}`, "Text / captions", { op: "caption", line: line.id, old, new: v });
  toast("Caption fix saved as a note");
}
$("#scSel").addEventListener("click", async (e) => {
  const act = e.target.closest("button") && e.target.closest("button").dataset.act; if (!act || !SC.sel) return;
  const line = baseLines().find((l) => l.id === SC.sel.line), a = Math.min(SC.sel.a, SC.sel.b), b = Math.max(SC.sel.a, SC.sel.b);
  try {
    if (act === "cutsel") {
      const words = line.words.slice(a, b + 1).map((w) => w.w).join(" ");
      SC.sel = null;
      await addEditNote(line, a, b, `Cut ${quote(words)} from ${quote(line.text)}`, "Cut / pacing", { op: "cut", line: line.id, from: a, to: b, words });
      toast("Cut saved as a note");
    } else if (act === "restore") {
      for (const n of edits().filter((n) => n.transcriptEdit.op === "cut" && n.transcriptEdit.line === line.id && n.transcriptEdit.from <= b && n.transcriptEdit.to >= a))
        S.fb = await api(`/api/notes?id=${encodeURIComponent(S.cur.id)}&note=${n.id}`, { method: "DELETE" });
      SC.sel = null; renderNotes(); renderMarkers(); renderScript(); toast("Restored");
    } else { SC.sel = null; renderScript(); }
  } catch (err) { toast("Failed: " + err.message); }
});
// drag lines to reorder
$("#scLines").addEventListener("dragstart", (e) => { const l = e.target.closest(".sc-line"); if (!l) return; SC.drag = l.dataset.line; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", SC.drag); l.classList.add("dragging"); });
$("#scLines").addEventListener("dragend", () => { SC.drag = null; document.querySelectorAll(".sc-line").forEach((x) => x.classList.remove("dragging", "drop-before", "drop-after")); });
$("#scLines").addEventListener("dragover", (e) => {
  const l = e.target.closest(".sc-line"); if (!l || !SC.drag) return;
  e.preventDefault();
  const r = l.getBoundingClientRect(), before = e.clientY < r.top + r.height / 2;
  document.querySelectorAll(".sc-line").forEach((x) => x.classList.remove("drop-before", "drop-after"));
  l.classList.add(before ? "drop-before" : "drop-after");
});
$("#scLines").addEventListener("drop", async (e) => {
  const l = e.target.closest(".sc-line"); if (!l || !SC.drag) return;
  e.preventDefault();
  const r = l.getBoundingClientRect(), before = e.clientY < r.top + r.height / 2;
  const order = ordered(baseLines()).map((x) => x.id).filter((id) => id !== SC.drag);
  const idx = order.indexOf(l.dataset.line) + (before ? 0 : 1);
  const after = idx > 0 ? order[idx - 1] : null;
  const moving = baseLines().find((x) => x.id === SC.drag), afterL = after && baseLines().find((x) => x.id === after);
  const cur = ordered(baseLines()).map((x) => x.id), was = cur[cur.indexOf(SC.drag) - 1] || null;
  SC.drag = null;
  if (after === was) return renderScript();
  try {
    await addEditNote(moving, 0, moving.words.length - 1, `Move ${quote(moving.text)} ${afterL ? `to after ${quote(afterL.text)}` : "to the start"}`, "Cut / pacing", { op: "move", line: moving.id, after });
    toast("Reorder saved as a note");
  } catch (err) { toast("Failed: " + err.message); }
});
// takes: small inline player for the proxy, plays just the take's in→out
function playTake(t, el) {
  let v = document.getElementById("takeVid");
  if (!v) { v = document.createElement("video"); v.id = "takeVid"; v.className = "take-vid"; v.playsInline = true; }
  v.controls = true;
  if (!t.url) return;
  video.pause();
  el.after(v); v.hidden = false;
  v.src = t.url; v.currentTime = 0;
  const stopAt = (t.pad || 0) + (Number(t.out) - Number(t.in)) + (t.pad || 0);
  v.ontimeupdate = () => { if (v.currentTime >= stopAt) v.pause(); };
  v.play().catch(() => {});
}
// follow the playhead
function markNow(force) {
  if (!SC.tr || Tabs.cur !== "script") return;
  const t = video.currentTime;
  const ws = document.querySelectorAll("#scLines .w");
  let hit = null;
  for (const w of ws) { const s = Number(w.dataset.s), e = Number(w.dataset.e); if (t >= s && t < e + 0.05) { hit = w; break; } }
  if (hit === SC.now && !force) return;
  if (SC.now) SC.now.classList.remove("now");
  SC.now = hit;
  if (hit) { hit.classList.add("now"); if (!video.paused) hit.closest(".sc-line").scrollIntoView({ block: "nearest" }); }
}
let scT = 0;
Hooks.on("time", () => { if (performance.now() - scT > 60) { scT = performance.now(); markNow(); } });
Hooks.on("open", (v) => loadScript(v));
Hooks.on("open-item", () => loadScript(null));
Hooks.on("feedback", () => { if (Tabs.cur === "script" && !document.querySelector(".sc-edit:not([hidden])")) renderScript(); });
window.noteExtraFns = window.noteExtraFns || [];
noteExtraFns.push((n) => (n.transcriptEdit ? `<span class="tag">script: ${esc(n.transcriptEdit.op)}</span>` : "") + (n.take ? `<span class="tag tag-take">take ${esc(n.take.take)}</span>` : ""));
