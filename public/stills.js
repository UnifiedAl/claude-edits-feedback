// Phase 3: still-image review (mockups, grade stills) with the same pins / boxes / notes as video,
// grade tools: before/after slider, side-by-side reference still, nudge buttons that make notes.
"use strict";
const ST = { on: false, grade: null, ba: false, baX: 0.5, ref: null, refOn: false };
const stillImg = $("#still"), beforeImg = $("#stillBefore");
window.Still = { active: () => ST.on, quick: (q) => saveStillNote(q.label, q.category) };
window.mediaDims = () => (ST.on && stillImg.naturalWidth ? { w: stillImg.naturalWidth, h: stillImg.naturalHeight } : null);
window.fitArea = () => (ST.on && ST.refOn ? { W: wrap.clientWidth / 2 - 8, cx: (wrap.clientWidth / 2 - 8) / 2 } : null);

// leave still / plan mode (called by openVideo)
window.leaveItem = () => {
  if (ST.on) {
    ST.on = false; ST.ba = false; ST.refOn = false;
    document.body.classList.remove("still-mode");
    stillImg.hidden = true; beforeImg.hidden = true; $("#baHandle").hidden = true; $("#baA").hidden = true; $("#baB").hidden = true;
    $("#gradebar").hidden = true; $("#refPane").hidden = true; video.hidden = false;
  }
  if (window.PlanView && PlanView.active()) PlanView.leave();
};
window.openItem = async (id, kind) => {
  if (kind === "plan") return window.PlanView && PlanView.open(id);
  if (kind !== "image") return openVideo(id);
  return openStill(id);
};
async function openStill(id) {
  if (window.PlanView && PlanView.active()) PlanView.leave();
  const v = (S.libStills || []).find((x) => x.id === id) || { id, name: "still", kind: "image" };
  if (S.frMode) setFramingMode(false);
  video.pause(); video.removeAttribute("src"); video.load(); video.hidden = true;
  S.cur = v; S.pin = null; S.outT = null; S.inT = 0; S.inSet = false; S.editId = null; S.selId = null; S.frEdit = null; S.fr = null;
  ST.on = true; ST.ba = false; ST.grade = null;
  document.body.classList.add("still-mode");
  $("#empty").style.display = "none"; $("#bFraming").hidden = true;
  $("#nowTitle").textContent = v.folder ? `${v.folder} / ${v.name}` : v.name;
  $("#hint").textContent = "Click the picture to pin a spot · drag to draw a box";
  history.replaceState(null, "", `?v=${encodeURIComponent(id)}&k=image`);
  stillImg.hidden = false;
  stillImg.src = `/api/file?id=${encodeURIComponent(id)}`;
  try { await stillImg.decode(); } catch {}
  fit();
  await loadFeedback();
  renderLibrary(); resetComposer();
  Hooks.emit("open-item", v);
  await loadGrade(v);
}

// ---------- notes on stills ----------
window.noteAugmenters = window.noteAugmenters || [];
noteAugmenters.push((note) => { if (ST.on) { note.still = true; note.time = 0; note.end = null; note.frame = 0; } });
async function saveStillNote(text, category) {
  if (!S.cur || !ST.on) return;
  const extra = $("#text").value.trim();
  const note = { time: 0, end: null, frame: 0, text: text + (extra ? ` · ${extra}` : ""), category, pin: S.pin, author: $("#author").value.trim() || "Reviewer", still: true, quick: true };
  try {
    S.fb = await api("/api/notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: S.cur.id, note, snapshot: snapshot(S.pin) }) });
    toast(`Note: ${text}`); resetComposer(); renderNotes(); refreshLibraryCounts();
  } catch (err) { toast("Save failed: " + err.message); }
}

// ---------- grade tools ----------
const NUDGES = ["Warmer", "Cooler", "Brighter", "Darker", "Less contrast", "Skin tone"];
async function loadGrade(v) {
  try { ST.grade = await api(`/api/grade?id=${encodeURIComponent(v.id)}`); } catch { ST.grade = {}; }
  if (ST.grade.before) { beforeImg.src = `/api/file?id=${encodeURIComponent(ST.grade.before)}`; try { await beforeImg.decode(); } catch {} }
  // reference: the companion's, else the project's chosen one
  const pj = P.proj;
  ST.ref = ST.grade.reference ? { id: ST.grade.reference, name: ST.grade.referenceName } : null;
  if (!ST.ref && pj && pj.gradeRef) { const r = (S.libStills || []).find((x) => x.path === pj.gradeRef); if (r) ST.ref = { id: r.id, name: r.name }; }
  renderGradebar();
  setBA(!!ST.grade.before && store.get("cef-ba", "1") === "1");
}
function refOptions() {
  const all = S.libStills || [];
  const graded = all.filter((x) => /grade|look|approved/i.test(x.sub || "") && x.id !== (S.cur && S.cur.id));
  const groups = {};
  for (const x of graded) (groups[x.project ? x.project.split("/").pop() : x.folder] ||= []).push(x);
  return `<option value="">No reference</option>` + Object.entries(groups).map(([g, xs]) => `<optgroup label="${esc(g)}">${xs.map((x) => `<option value="${x.id}" ${ST.ref && ST.ref.id === x.id ? "selected" : ""}>${esc(x.sub)}/${esc(x.name)}</option>`).join("")}</optgroup>`).join("") +
    (ST.ref && !graded.some((x) => x.id === ST.ref.id) ? `<option value="${ST.ref.id}" selected>${esc(ST.ref.name)}</option>` : "");
}
function renderGradebar() {
  const g = ST.grade || {};
  const bar = $("#gradebar");
  bar.hidden = false;
  bar.innerHTML = `
    <button type="button" id="bBA" class="${ST.ba ? "on" : ""}" ${g.before ? "" : "disabled"} title="${g.before ? `Before/after slider (before: ${esc(g.beforeName)})` : "No before image for this still. Claude adds one with: node cli.js grade-pair <still> --before <img>, or a file named <name>-before.png next to it."}">◧ Before / after</button>
    <span class="lbl">Reference</span><select id="refSel" title="Show an approved grade still side by side">${refOptions()}</select>
    <button type="button" id="bRef" class="${ST.refOn ? "on" : ""}" title="Side by side with the reference">⧉</button>
    <span class="sep"></span><span class="lbl">Nudge</span>
    ${NUDGES.map((n) => `<button type="button" class="nudge" data-n="${esc(n)}" title="Adds a Colour note: ${esc(n)} (with your pin or box, and anything typed in the note box)">${n}</button>`).join("")}`;
}
$("#gradebar").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.id === "bBA") { setBA(!ST.ba); store.set("cef-ba", ST.ba ? "1" : "0"); }
  else if (b.id === "bRef") setRef(!ST.refOn);
  else if (b.dataset.n) saveStillNote(`Grade: ${b.dataset.n}`, "Colour");
});
$("#gradebar").addEventListener("change", async (e) => {
  if (e.target.id !== "refSel") return;
  const id = e.target.value;
  const x = (S.libStills || []).find((s) => s.id === id);
  ST.ref = id ? { id, name: x ? x.name : "" } : null;
  if (P.proj && x) { try { P.proj = await api("/api/project", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dir: P.proj.id, action: "gradeRef", path: x.path }) }); } catch {} }
  setRef(!!id);
});
function setBA(on) {
  ST.ba = on && !!(ST.grade && ST.grade.before);
  beforeImg.hidden = !ST.ba; $("#baHandle").hidden = !ST.ba; $("#baA").hidden = !ST.ba; $("#baB").hidden = !ST.ba;
  const b = $("#bBA"); if (b) b.classList.toggle("on", ST.ba);
  placeBA();
}
function placeBA() {
  beforeImg.style.clipPath = `inset(0 ${(1 - ST.baX) * 100}% 0 0)`;
  $("#baHandle").style.left = ST.baX * 100 + "%";
}
(() => {
  const h = $("#baHandle"); let drag = false;
  h.addEventListener("pointerdown", (e) => { drag = true; h.setPointerCapture(e.pointerId); e.stopPropagation(); });
  h.addEventListener("pointermove", (e) => { if (!drag) return; const r = player.getBoundingClientRect(); ST.baX = clamp((e.clientX - r.left) / r.width, 0, 1); placeBA(); });
  h.addEventListener("pointerup", () => (drag = false));
})();
function setRef(on) {
  ST.refOn = on && !!ST.ref;
  $("#refPane").hidden = !ST.refOn;
  if (ST.refOn) { $("#refImg").src = `/api/file?id=${encodeURIComponent(ST.ref.id)}`; $("#refLabel").textContent = "Reference · " + ST.ref.name; }
  const b = $("#bRef"); if (b) b.classList.toggle("on", ST.refOn);
  fit();
}
