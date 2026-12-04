// Phase 5: Project tab. Audio (download the raw WAV, audio-ready banner from the folder watcher),
// client feedback (paste an email → CLIENT request → Claude turns it into CLIENT notes you check),
// deliverables grid (9:16 / 1:1 / 16:9 × subs / no subs: tick, send one request; finished files show with a QA sheet).
"use strict";
const ptPane = Tabs.add("project", "Project", { title: "Audio, client feedback and deliverables for this video", onShow: () => renderPT() });
ptPane.innerHTML = `<div class="pane-body ptab" id="ptBody"></div>`;
const SHAPES = [["9x16", "9:16"], ["1x1", "1:1"], ["16x9", "16:9"]];
const pjPost = (body) => api("/api/project", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dir: P.proj.id, by: author(), ...body }) });
const fsize = (b) => (b > 1e6 ? (b / 1e6).toFixed(1) + " MB" : Math.round(b / 1e3) + " KB");

function renderPT() {
  const box = $("#ptBody"); if (!box) return;
  const pj = P.proj;
  if (!pj) { box.innerHTML = `<div class="none">Open a video from a project folder.</div>`; return; }
  const x = pj.extras || {}, st = pj.stage;
  // ----- audio -----
  const ar = pj.audio && pj.audio.ready;
  const audio = `<section><h3>Audio ${st === "audio" ? '<span class="st st-queued">current stage</span>' : ""}</h3>
    ${ar && !ar.used ? `<div class="banner">🎧 <b>Audio ready:</b> ${esc(ar.name)} landed ${fmtWhen(ar.at)}. Claude sees it in <code>node cli.js next</code>.</div>` : ""}
    <div class="row">${x.rawAudio ? `<a class="btnlike" href="/api/file?id=${x.rawAudio.id}&dl=1" download><button type="button" class="primary" title="${esc(x.rawAudio.name)}">⬇ Download raw audio</button></a><span class="muted">${esc(x.rawAudio.name)} · ${fsize(x.rawAudio.size)}</span>`
      : `<button type="button" id="ptAudioReq" ${pj.audio && pj.audio.requested ? "disabled" : ""}>${pj.audio && pj.audio.requested ? "Raw audio requested ✓" : "Ask Claude to export the raw audio"}</button><span class="muted">No raw dialogue WAV in Audio/ yet</span>`}</div>
    ${(x.audioFiles || []).length ? `<div style="margin-top:8px">${x.audioFiles.map((f) => `<div class="afile"><span class="nm" title="${esc(f.name)}">${f.enhanced ? "✨ " : ""}${esc(f.name)}</span><span class="muted">${fsize(f.size)}</span><a href="/api/file?id=${f.id}&dl=1" download title="Download">⬇</a></div>`).join("")}</div>` : ""}
    <div class="muted" style="margin-top:6px">Enhance it in Adobe Podcast and drop the WAV in the project's Audio folder: the app spots it within ~15 s and marks the video "Audio ready".</div></section>`;
  // ----- client feedback -----
  const vids = (pj.videos || []).slice().sort((a, b) => b.mtime - a.mtime);
  const finals = vids.filter((v) => /final|export|render/i.test(v.sub || "") && !/preview/i.test(v.name));
  const defFile = (S.cur && (S.cur.kind || "video") === "video" && S.cur.project === pj.dir) ? S.cur.id : (finals[0] || vids[0] || {}).id;
  const client = `<section><h3>Client feedback</h3>
    <textarea id="ptClient" placeholder="Paste the client's email or message here. Claude turns it into timestamped CLIENT notes on the version you choose; you check them here before they're actioned."></textarea>
    <div class="row"><select id="ptClientFile" title="Which version the feedback is about">${vids.map((v) => `<option value="${v.id}" ${v.id === defFile ? "selected" : ""}>${esc(v.sub ? v.sub + "/" : "")}${esc(v.name)}</option>`).join("")}</select>
      <button type="button" class="primary" id="ptClientSave">Save for Claude</button></div>
    ${pj.client.length ? pj.client.slice().reverse().map((r) => `<div class="areq"><b>#${r.id}</b> · ${fmtWhen(r.at)} · <span class="tag">${r.status === "converted" ? "turned into notes" : "waiting for Claude"}</span>\n${esc(r.text.length > 600 ? r.text.slice(0, 600) + "…" : r.text)}</div>`).join("") : ""}</section>`;
  // ----- deliverables -----
  const req = pj.deliverables && pj.deliverables.request, have = x.deliverables || {};
  const wanted = (k) => !!(req && req.items.includes(k));
  const cell = (k) => {
    const f = have[k] && have[k][0];
    return `<td class="${f ? "have" : ""}"><label><input type="checkbox" data-d="${k}" ${wanted(k) ? "checked" : ""}> ${f ? "✓" : ""}</label>
      ${f ? `<div class="dfile" title="${esc(f.sub + "/" + f.name)}">${esc(f.name)}</div><div class="dbtns"><button type="button" data-open="${f.id}">▶ Open</button><button type="button" data-qa="${f.id}" data-name="${esc(f.name)}">QA sheet</button></div>` : wanted(k) ? `<div class="dfile">requested</div>` : ""}</td>`;
  };
  const deliv = `<section><h3>Deliverables ${["client", "versions"].includes(st) ? `<span class="st st-queued">${st === "versions" ? "current stage" : "after client approval"}</span>` : ""}</h3>
    <table class="dgrid"><tr><th></th>${SHAPES.map(([, l]) => `<th>${l}</th>`).join("")}</tr>
      <tr><th>With subs</th>${SHAPES.map(([k]) => cell(k + "-subs")).join("")}</tr>
      <tr><th>No subs</th>${SHAPES.map(([k]) => cell(k + "-nosubs")).join("")}</tr></table>
    <div class="row"><input id="ptDelivNote" placeholder="Note for Claude (optional)" style="flex:1" value="${esc((req && req.note) || "")}"><button type="button" class="primary" id="ptDelivSend">Send request</button></div>
    <div class="muted" style="margin-top:6px">${req ? `Requested ${fmtWhen(req.at)} · ${req.status === "done" ? "done" : "waiting for Claude"}. ` : ""}Files are named CODE-Vertical|Square|Landscape[-NoSubs]-vN.mp4 in Finals/.</div></section>`;
  box.innerHTML = audio + client + deliv;
}
$("#rside").addEventListener("click", async (e) => {
  if (!e.target.closest("#ptBody")) return;
  const t = e.target.closest("button"); if (!t || !P.proj) return;
  try {
    if (t.id === "ptAudioReq") { P.proj = await pjPost({ action: "audioRequest" }); toast("Asked Claude for the raw audio"); }
    else if (t.id === "ptClientSave") {
      const text = $("#ptClient").value.trim(); if (!text) return toast("Paste the client's message first");
      const fid = $("#ptClientFile").value, v = S.lib.find((x) => x.id === fid);
      P.proj = await pjPost({ action: "client", text, file: v ? v.path : null });
      toast("Saved as a CLIENT request. Type \"go\" in Claude Code.");
    } else if (t.id === "ptDelivSend") {
      const items = [...document.querySelectorAll("#ptBody input[data-d]:checked")].map((x) => x.dataset.d);
      if (!items.length) return toast("Tick at least one version");
      P.proj = await pjPost({ action: "deliverables", items, note: $("#ptDelivNote").value.trim() });
      toast(`Requested ${items.length} version${items.length > 1 ? "s" : ""}`);
    } else if (t.dataset.open) { return openVideo(t.dataset.open); }
    else if (t.dataset.qa) { return openSheetDialog(t.dataset.qa, t.dataset.name); }
    else return;
    renderPT(); renderProjbar(); loadLibrary();
  } catch (err) { toast("Failed: " + err.message); }
});

// raw audio button in the project bar at the Audio stage
Hooks.on("project", (pj) => {
  renderPT();
  Tabs.badge("project", pj && pj.audio && pj.audio.ready && !pj.audio.ready.used ? "audio" : pj && pj.deliverables && pj.deliverables.request && pj.deliverables.request.status !== "done" ? "" : "");
  const bar = document.querySelector("#projbar .pb-actions");
  if (bar && pj && pj.stage === "audio" && !bar.querySelector(".rawbtn")) {
    const x = pj.extras || {};
    bar.insertAdjacentHTML("afterbegin", x.rawAudio ? `<a class="rawbtn" href="/api/file?id=${x.rawAudio.id}&dl=1" download><button type="button" title="${esc(x.rawAudio.name)}">⬇ Raw audio</button></a>` : `<button type="button" class="rawbtn" data-goto="project">⬇ Raw audio…</button>`);
  }
});
document.addEventListener("click", (e) => { const g = e.target.closest("[data-goto]"); if (g) Tabs.show(g.dataset.goto); });

// CLIENT notes Claude made from a pasted request: you check them before they're actioned
window.noteExtraFns = window.noteExtraFns || [];
noteExtraFns.push((n) => (n.tag === "CLIENT" && n.pending ? `<button type="button" class="client-ok primary" data-clientok="${n.id}" title="This matches what the client asked: Claude can action it">✓ Looks right</button>` : ""));
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-clientok]"); if (!b) return;
  e.stopPropagation();
  try {
    S.fb = await api("/api/notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: S.cur.id, note: { id: Number(b.dataset.clientok), pending: false } }) });
    renderNotes(); toast("Checked: Claude will action it"); refreshProject();
  } catch (err) { toast("Failed: " + err.message); }
}, true);
