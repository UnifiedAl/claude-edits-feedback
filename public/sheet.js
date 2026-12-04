// Phase 2: contact sheet tab (a grid of frames from the preview; click a frame to jump there).
"use strict";
const SH = { data: null, forId: null, loading: null };
const sheetPane = Tabs.add("sheet", "Contact sheet", { title: "A grid of frames from this video: click one to jump there", onShow: () => loadSheet() });
sheetPane.innerHTML = `<div class="sheet-bar"><span id="sheetInfo">Open a video</span><select id="sheetN" title="How many frames"><option value="24">24</option><option value="48" selected>48</option><option value="96">96</option><option value="160">160</option></select></div><div class="pane-body"><div class="sheet-grid" id="sheetGrid"></div></div>`;
async function loadSheet(force) {
  if (!S.cur || (window.Still && Still.active())) { $("#sheetInfo").textContent = "Open a video"; $("#sheetGrid").innerHTML = ""; return; }
  const n = Number($("#sheetN").value);
  const key = S.cur.id + "|" + n;
  if (!force && SH.forId === key && SH.data) return markSheet();
  SH.forId = key; SH.data = null;
  $("#sheetInfo").textContent = "Making frames…"; $("#sheetGrid").innerHTML = "";
  try {
    const j = await api(`/api/sheet?id=${encodeURIComponent(S.cur.id)}&n=${n}`);
    if (SH.forId !== key) return;
    SH.data = j;
    $("#sheetInfo").textContent = `${j.frames.length} frames · every ${j.step.toFixed(2)} s`;
    $("#sheetGrid").innerHTML = j.frames.map((f, i) => `<figure data-i="${i}" data-t="${f.t}"><img loading="lazy" src="${f.url}" alt=""><figcaption>${tc(f.t)}</figcaption></figure>`).join("");
    markSheet();
  } catch (err) { $("#sheetInfo").textContent = "Couldn't make the frames: " + err.message; }
}
function markSheet() {
  if (!SH.data) return;
  const t = video.currentTime, step = SH.data.step;
  const notes = (S.fb.notes || []).filter((n) => n.status !== "resolved");
  document.querySelectorAll("#sheetGrid figure").forEach((fig) => {
    const ft = Number(fig.dataset.t);
    fig.classList.toggle("here", t >= ft && t < ft + step);
    fig.classList.toggle("has-note", notes.some((n) => (n.time || 0) >= ft && (n.time || 0) < ft + step));
  });
}
$("#sheetGrid").addEventListener("click", (e) => {
  const fig = e.target.closest("figure"); if (!fig) return;
  seekFrame(frameOf(Number(fig.dataset.t)) + 0);
});
$("#sheetN").onchange = () => loadSheet(true);
Hooks.on("open", () => { SH.forId = null; if (Tabs.cur === "sheet") loadSheet(); });
let shT = 0;
Hooks.on("time", () => { if (Tabs.cur === "sheet" && performance.now() - shT > 200) { shT = performance.now(); markSheet(); } });
Hooks.on("feedback", () => Tabs.cur === "sheet" && markSheet());

// QA sheet in a dialog (used by the deliverables grid)
window.openSheetDialog = async (id, title) => {
  const d = $("#settingsDlg");
  d.innerHTML = `<h3>QA sheet · ${esc(title || "")}</h3><div class="muted" id="qaInfo">Making frames…</div><div class="sheet-grid" id="qaGrid" style="max-height:70vh;overflow:auto;margin-top:8px;grid-template-columns:repeat(auto-fill,minmax(110px,1fr))"></div><div class="end"><button type="button" id="qaOpen">Open in player</button><button type="button" class="primary" id="qaClose">Close</button></div>`;
  d.showModal();
  d.querySelector("#qaClose").onclick = () => d.close();
  d.querySelector("#qaOpen").onclick = () => { d.close(); openVideo(id); };
  try {
    const j = await api(`/api/sheet?id=${encodeURIComponent(id)}&n=48`);
    d.querySelector("#qaInfo").textContent = `${j.frames.length} frames · every ${j.step.toFixed(2)} s · ${j.fps} fps`;
    d.querySelector("#qaGrid").innerHTML = j.frames.map((f) => `<figure data-t="${f.t}"><img loading="lazy" src="${f.url}"><figcaption>${tc(f.t)}</figcaption></figure>`).join("");
    d.querySelector("#qaGrid").onclick = (e) => { const fig = e.target.closest("figure"); if (!fig) return; d.close(); openVideo(id, Math.round(Number(fig.dataset.t) * j.fps)); };
  } catch (err) { d.querySelector("#qaInfo").textContent = "Couldn't make the frames: " + err.message; }
};
