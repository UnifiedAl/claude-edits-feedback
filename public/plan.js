// Phase 3: plan view (PLAN.md with shot-by-shot rows matched to mockups; approve / comment each row),
// option pickers (hook A/B/C …), music options played under the current cut, b-roll swap picker,
// and "mockup vs render": the approved mockup + plan row for the current timecode next to the player.
"use strict";
const PV = { on: false, plan: null, rows: [], music: { playing: null, audio: null }, mvr: { plan: null, rows: [], projId: null } };
window.PlanView = { active: () => PV.on, open: openPlan, leave: leavePlan };
const jpost = (url, body) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// ---------- tiny markdown ----------
function inlineMd(t) {
  return esc(t)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
}
const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
// "0.0–3.2", "0:03–0:05.5", "3.2-4.9 s" → [t0, t1]
function parseRange(s) {
  const m = /(\d+(?::\d+)?(?:\.\d+)?)\s*(?:s\b)?\s*(?:–|—|-|→|to)\s*(\d+(?::\d+)?(?:\.\d+)?)/.exec(s || "");
  if (!m) return null;
  const sec = (x) => x.includes(":") ? x.split(":").reduce((a, b) => a * 60 + Number(b), 0) : Number(x);
  const a = sec(m[1]), b = sec(m[2]);
  return b > a ? [a, b] : null;
}
// stills named in a row: "mockup 3" → 3-*.png in the plan's mockups; explicit file names too. Old versions skipped.
function mockupsFor(text, stills, allowGuess) {
  const live = stills.filter((s) => !/(^|\/)old/i.test(s.sub || ""));
  const out = [];
  const add = (s) => s && !out.includes(s) && out.push(s);
  for (const m of text.matchAll(/mock-?ups?\s*#?\s*(\d+)/gi)) {
    const n = Number(m[1]);
    const mk = live.filter((s) => /mock|plan/i.test(s.sub || ""));   // numbered mockups live in the plan / mockups folders
    add((mk.length ? mk : live).filter((s) => new RegExp(`^(m_?)?0*${n}([-_ .]|$)`, "i").test(s.name)).sort((a, b) => (a.sub || "").length - (b.sub || "").length)[0]);
  }
  for (const m of text.matchAll(/[\w.-]+\.(?:png|jpe?g|webp)/gi)) add(live.find((s) => s.name.toLowerCase() === m[0].toLowerCase()));
  if (!out.length && allowGuess) {   // no explicit reference: guess from the mockup's name ("m_hook.png" ↔ "hook box", "m_guar" ↔ "guarantee")
    const low = text.toLowerCase().replace(/\bno\s+\w+/g, " ");
    for (const s of live.filter((x) => /mock|plan/i.test(x.sub || ""))) {
      const tok = s.name.toLowerCase().replace(/\.[a-z]+$/, "").replace(/^(m_|\d+[-_ ]*)/, "").split(/[-_ ]+/).filter((t) => t.length >= 3 && !/^(all|mockups?|old|v\d+)$/.test(t));
      if (tok.length && tok.every((t) => new RegExp(`\\b${t}`).test(low))) add({ ...s, guess: true });
    }
  }
  return out;
}
function parsePlan(md, stills) {
  const lines = md.replace(/\r/g, "").split("\n");
  const allowGuess = !/mock-?ups?\s*#?\s*\d+|[\w-]+\.(png|jpe?g|webp)\b/i.test(md);   // only for plans that never name their mockups
  const blocks = []; let heading = "", i = 0, rowN = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) { const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); i++; blocks.push({ t: "code", text: buf.join("\n") }); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(l);
    if (h) { heading = h[2].trim(); blocks.push({ t: "h", level: h[1].length, text: heading }); i++; continue; }
    if (/^\s*\|/.test(l)) {
      const tl = []; while (i < lines.length && /^\s*\|/.test(lines[i])) tl.push(lines[i++]);
      const head = cells(tl[0]), body = tl.slice(1).filter((x) => !/^\s*\|?\s*:?-{2,}/.test(x)).map(cells);
      const timeCol = Math.max(0, head.findIndex((c) => /time|tc|when/i.test(c)));
      const rows = body.map((c) => {
        const text = c.join(" | ");
        const range = parseRange(c[timeCol]);
        return { n: rowN++, cells: c, text, range, key: `row:${(c[timeCol] || "").replace(/\s+/g, "") || rowN}`, label: `${c[timeCol] || "row " + rowN}${c[1] ? " · " + c[1].replace(/\*\*/g, "").slice(0, 50) : ""}`, mockups: mockupsFor(text, stills, allowGuess), broll: /b-?roll/i.test(text) };
      });
      blocks.push({ t: "table", head, rows, heading });
      continue;
    }
    if (/^\s*([-*+]|\d+\.)\s+/.test(l)) {
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        let it = lines[i++].replace(/^\s*([-*+]|\d+\.)\s+/, "");
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+\.)\s+/.test(lines[i])) it += " " + lines[i++].trim();
        items.push(it);
      }
      const isOptions = /option|choice|pick|alternative/i.test(heading) && items.length > 1;
      blocks.push({ t: isOptions ? "options" : "list", items, heading, ordered: /^\s*\d+\./.test(l) });
      continue;
    }
    if (!l.trim()) { i++; continue; }
    const buf = [l]; i++;
    while (i < lines.length && lines[i].trim() && !/^(#|\s*\||\s*([-*+]|\d+\.)\s|```)/.test(lines[i])) buf.push(lines[i++]);
    blocks.push({ t: "p", text: buf.join(" ") });
  }
  return blocks;
}
function optionOf(item, idx) {
  const plain = item.replace(/\*\*/g, "").trim();
  const m = /^([A-Z]|\d{1,2})\b\s*(?:\(([^)]*)\))?\s*[:.)–-]?\s*(.*)$/.exec(plain);
  return m && m[3] ? { letter: m[1], note: m[2] || "", text: m[3].trim() } : { letter: String.fromCharCode(65 + idx), note: "", text: plain };
}

// ---------- plan view ----------
async function openPlan(id) {
  if (window.Still && Still.active()) leaveItem();
  if (S.frMode) setFramingMode(false);
  video.pause();
  const v = (S.libPlans || []).find((x) => x.id === id) || { id, name: "PLAN.md", kind: "plan" };
  S.cur = v; S.pin = null; S.editId = null; S.selId = null;
  PV.on = true; document.body.classList.add("plan-mode");
  $("#planView").hidden = false; $("#empty").style.display = "none";
  $("#nowTitle").textContent = v.folder ? `${v.folder} / ${v.name}` : v.name;
  history.replaceState(null, "", `?v=${encodeURIComponent(id)}&k=plan`);
  renderLibrary();
  await loadFeedback();
  Hooks.emit("open-item", v);
  await loadPlan();
}
function leavePlan() {
  PV.on = false; document.body.classList.remove("plan-mode"); $("#planView").hidden = true;
  stopMusic();
}
async function loadPlan() {
  try { PV.plan = await api(`/api/plan?id=${encodeURIComponent(S.cur.id)}`); } catch (err) { $("#planView").innerHTML = `<div class="none">Couldn't read the plan: ${esc(err.message)}</div>`; return; }
  renderPlan();
}
function renderPlan() {
  const pl = PV.plan; if (!pl) return;
  const blocks = parsePlan(pl.md, pl.stills);
  PV.rows = blocks.filter((b) => b.t === "table").flatMap((b) => b.rows);
  const notes = (S.fb.notes || []);
  const pick = (key) => pl.picks[key];
  const allRows = PV.rows.length;
  const approved = PV.rows.filter((r) => pl.rows[r.key]).length;
  let html = `<div class="plan-head">${pl.plans.length > 1 ? `<select id="planSel">${pl.plans.map((p) => `<option value="${p.id}" ${p.id === S.cur.id ? "selected" : ""}>${esc(p.sub ? p.sub + "/" : "")}${esc(p.name)}</option>`).join("")}</select>` : ""}
    <span>${allRows ? `${approved} of ${allRows} rows approved` : ""}</span><span>·</span><span>Approve or comment on each row; picks go to Claude through <code>node cli.js next</code></span><button type="button" class="pg-jump" data-pg="jump">💬 General comment</button></div>`;
  let musicDone = !pl.music.length;
  for (const b of blocks) {
    if (b.t === "h") {
      html += `<h${Math.min(b.level, 3)}>${inlineMd(b.text)}</h${Math.min(b.level, 3)}>`;
      if (!musicDone && /music/i.test(b.text)) { html += musicHtml(pl, true); musicDone = true; }   // the picker sits under the plan's Music heading
    }
    else if (b.t === "p") html += `<p>${inlineMd(b.text)}</p>`;
    else if (b.t === "code") html += `<pre><code>${esc(b.text)}</code></pre>`;
    else if (b.t === "list") html += `<${b.ordered ? "ol" : "ul"}>${b.items.map((x) => `<li>${inlineMd(x)}</li>`).join("")}</${b.ordered ? "ol" : "ul"}>`;
    else if (b.t === "options") {
      const key = "plan:" + b.heading, cur = pick(key);
      html += `<div class="opts" data-key="${esc(key)}" data-group="${esc(b.heading)}">${b.items.map((it, i) => {
        const o = optionOf(it, i);
        return `<button type="button" class="opt ${cur && cur.choice === o.letter ? "picked" : ""}" title="${cur && cur.choice === o.letter ? "Click again to unpick" : "Pick this one"}" data-choice="${esc(o.letter)}" data-label="${esc(o.letter + ": " + o.text.replace(/^["“]|["”]$/g, ""))}"><b>${esc(o.letter)}</b><span>${inlineMd(o.text)}</span>${o.note ? `<small class="muted">(${esc(o.note)})</small>` : ""}${cur && cur.choice === o.letter ? " ✓ picked" : ""}</button>`;
      }).join("")}</div>`;
    } else if (b.t === "table") {
      html += `<table class="ptable"><thead><tr>${b.head.map((h) => `<th>${inlineMd(h)}</th>`).join("")}<th></th></tr></thead><tbody>`;
      for (const r of b.rows) {
        const ok = pl.rows[r.key];
        const rn = notes.filter((n) => n.row === r.n);
        html += `<tr class="${ok ? "approved" : ""}" data-row="${r.n}">${r.cells.map((c) => `<td>${inlineMd(c)}</td>`).join("")}
          <td class="rt"><div class="rt-btns">
            <button type="button" data-act="approve" class="${ok ? "on-ok" : ""}" title="${ok ? `Approved ${new Date(ok.approved).toLocaleString()}` : "Approve this row"}">${ok ? "✓ Approved" : "Approve"}</button>
            <button type="button" data-act="comment">Comment</button>
            ${r.broll ? `<button type="button" data-act="broll" title="Pick a different b-roll clip for this row">⇄ B-roll</button>` : ""}
          </div>${r.mockups.length ? `<div class="mk-thumbs">${r.mockups.map((m) => `<img src="/api/file?id=${m.id}" data-still="${m.id}" title="${esc(m.sub + "/" + m.name)}${m.guess ? " (matched by name: a guess)" : ""}: click to review it">`).join("")}</div>` : ""}</td></tr>`;
        if (rn.length) html += `<tr class="row-notes"><td colspan="${b.head.length + 1}">${rn.map((n) => `<div class="row-note">${n.status === "resolved" ? "✓ " : ""}${esc(n.text)} <span class="muted">· ${esc(n.author || "")} #${n.id}</span>${n.reply ? `<div class="reply"><b>Claude:</b> ${esc(n.reply)}</div>` : ""}</div>`).join("")}</td></tr>`;
      }
      html += `</tbody></table>`;
    }
  }
  if (!musicDone) html += musicHtml(pl);
  html += generalHtml(notes);
  $("#planView").innerHTML = html;
  const ta = $("#pgText"); if (ta) ta.value = PV.draft || "";
}
$("#planView").addEventListener("change", (e) => { if (e.target.id === "planSel") openPlan(e.target.value); });
$("#planView").addEventListener("click", async (e) => {
  const pl = PV.plan; if (!pl) return;
  const img = e.target.closest("img[data-still]"); if (img) return openItem(img.dataset.still, "image");
  const opt = e.target.closest(".opt");
  if (opt) {
    const box = opt.closest(".opts"), key = box.dataset.key;
    try {
      if (pl.picks[key] && pl.picks[key].choice === opt.dataset.choice) {   // clicking the picked one takes it back
        await jpost("/api/project", { dir: pl.project, action: "unpick", key, by: author() });
        delete pl.picks[key]; renderPlan(); toast(`Unpicked ${opt.dataset.label}`);
      } else {
        await jpost("/api/project", { dir: pl.project, action: "pick", key, group: box.dataset.group, choice: opt.dataset.choice, label: opt.dataset.label, kind: "option", by: author() });
        pl.picks[key] = { choice: opt.dataset.choice, label: opt.dataset.label };
        renderPlan(); toast(`Picked ${opt.dataset.label}`);
      }
    } catch (err) { toast("Failed: " + err.message); }
    return;
  }
  const pg = e.target.closest("[data-pg]");
  if (pg) {
    const ta = $("#pgText"); if (!ta) return;
    if (pg.dataset.pg === "music" && !ta.value.trim()) { ta.value = "Music: "; PV.draft = ta.value; }
    ta.scrollIntoView({ block: "center", behavior: "smooth" }); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    return;
  }
  if (e.target.closest(".mtrack, #mvPrevSel")) return musicClick(e);
  const btn = e.target.closest("button[data-act]"); if (!btn) return;
  const tr = btn.closest("tr"), r = PV.rows.find((x) => x.n === Number(tr.dataset.row));
  if (btn.dataset.act === "approve") {
    try {
      const fb = await jpost("/api/plan-row", { id: S.cur.id, key: r.key, row: r.n, label: r.label, approved: !pl.rows[r.key], total: PV.rows.length, by: author() });
      pl.rows = fb.rows || {}; renderPlan();
    } catch (err) { toast("Failed: " + err.message); }
  } else if (btn.dataset.act === "comment") {
    if (tr.nextElementSibling && tr.nextElementSibling.classList.contains("row-comment-tr")) { tr.nextElementSibling.querySelector("input").focus(); return; }
    const c = document.createElement("tr"); c.className = "row-comment-tr";
    c.innerHTML = `<td colspan="${tr.children.length}"><form class="row-comment"><input placeholder="Comment on this row (Enter to save)" /><button class="primary">Save</button></form></td>`;
    tr.after(c); const inp = c.querySelector("input"); inp.focus();
    c.querySelector("form").onsubmit = async (ev) => { ev.preventDefault(); const t = inp.value.trim(); if (!t) return; await saveRowNote(r, t); };
  } else if (btn.dataset.act === "broll") {
    openBrollPicker(pl.project, async (pick) => { await saveRowNote(r, `B-roll for this row → ${pick.clip} @ ${pick.t}s`, { broll: pick, category: "B-roll" }); });
  }
});
async function saveRowNote(r, text, extra = {}) {
  try {
    S.fb = await jpost("/api/notes", { id: S.cur.id, note: { time: 0, end: null, frame: 0, text: `[${r.label}] ${text}`, category: extra.category || "Plan", row: r.n, author: author(), ...(extra.broll ? { broll: extra.broll } : {}) } });
    renderNotes(); renderPlan(); refreshLibraryCounts(); toast("Saved on the plan");
  } catch (err) { toast("Failed: " + err.message); }
}
Hooks.on("feedback", () => { if (PV.on) renderPlan(); });
Hooks.on("select", (n) => { if (PV.on && n.row != null) { const tr = document.querySelector(`#planView tr[data-row="${n.row}"]`); if (tr) tr.scrollIntoView({ block: "center", behavior: "smooth" }); } });

// ---------- general comments on the whole plan (a plan note with no row) ----------
function generalHtml(notes) {
  const gen = notes.filter((n) => n.row == null);
  return `<div class="plan-general" id="planGeneral"><h2>General comments</h2>
    ${gen.map((n) => `<div class="row-note pg-note">${n.status === "resolved" ? "✓ " : ""}${esc(n.text)} <span class="muted">· ${esc(n.author || "")} #${n.id}</span>${n.reply ? `<div class="reply"><b>Claude:</b> ${esc(n.reply)}</div>` : ""}</div>`).join("")}
    <form class="pg-form" id="pgForm"><textarea id="pgText" rows="3" placeholder="Anything about the plan as a whole: none of the music works, the hook feels slow, add a shot of… (⌘↵ to save)"></textarea>
    <div class="pg-foot"><span class="muted">Goes to Claude with your other notes when you press Ready for Claude.</span><button class="primary">Save comment</button></div></form></div>`;
}
document.addEventListener("input", (e) => { if (e.target.id === "pgText") PV.draft = e.target.value; });
document.addEventListener("keydown", (e) => {
  if (e.target.id !== "pgText") return;
  e.stopPropagation();   // keep ⌘↵ / Enter away from the main note composer
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $("#pgForm").requestSubmit(); }
  if (e.key === "Escape") e.target.blur();
}, true);
document.addEventListener("submit", async (e) => {
  if (e.target.id !== "pgForm") return;
  e.preventDefault();
  const t = $("#pgText").value.trim(); if (!t) return;
  try {
    S.fb = await jpost("/api/notes", { id: S.cur.id, note: { time: 0, end: null, frame: 0, text: t, category: "Plan", author: author() } });
    PV.draft = ""; renderNotes(); renderPlan(); refreshLibraryCounts(); toast("Comment saved on the plan");
  } catch (err) { toast("Failed: " + err.message); }
});

// ---------- music options under the current cut ----------
function musicHtml(pl, underHeading) {
  const cut = pl.previews.find((p) => /preview|roughcut/i.test(p.name)) || pl.previews[0];
  const pk = pl.picks.music;
  return `${underHeading ? "" : "<h2>Music options</h2>"}<div class="music-card">
    <div class="music-list">${pl.music.map((m) => `<div class="mtrack ${pk && pk.choice === m.id ? "picked" : ""} ${PV.music.playing === m.id ? "playing" : ""}" data-id="${m.id}">
      <button type="button" data-m="play" title="${m.premixed ? "Already mixed under the cut: plays instead of the preview's sound" : `Plays under the cut${m.offset ? ` from ${m.offset}s into the track` : ""}`}">${PV.music.playing === m.id ? "❚❚" : "▶"}</button>
      <span class="nm">${esc(m.name)}${m.premixed ? ' <span class="tag">pre-mixed</span>' : ""}</span>
      <button type="button" data-m="pick" class="${pk && pk.choice === m.id ? "on-ok" : ""}" title="${pk && pk.choice === m.id ? "Click again to unpick" : "Pick this track"}">${pk && pk.choice === m.id ? "✓ Picked" : "Pick"}</button></div>`).join("")}
      <button type="button" class="pg-none" data-pg="music">💬 None of these? Say what you'd like instead</button></div>
    <div class="mv-side">${cut ? `<video id="mvPrev" src="/api/video?id=${cut.id}" preload="auto" playsinline controls></video>
      <select id="mvPrevSel" title="The cut the music plays under">${pl.previews.map((p) => `<option value="${p.id}" ${p.id === cut.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
      <label class="muted">Music level <input id="mvVol" type="range" min="0" max="1" step="0.05" value="${store.get("cef-mvol", "0.35")}"></label>` : `<div class="muted">No preview in this project yet to play the music under.</div>`}</div></div>`;
}
function stopMusic() {
  const a = PV.music.audio; if (a) { a.pause(); a.src = ""; }
  PV.music.audio = null; PV.music.playing = null;
  const mv = $("#mvPrev"); if (mv) { mv.pause(); mv.muted = false; }
}
async function musicClick(e) {
  const pl = PV.plan, row = e.target.closest(".mtrack"); if (!row) return;
  const m = pl.music.find((x) => x.id === row.dataset.id), act = e.target.closest("button") && e.target.closest("button").dataset.m;
  if (act === "pick") {
    try {
      if (pl.picks.music && pl.picks.music.choice === m.id) {   // clicking the picked track again takes it back
        await jpost("/api/project", { dir: pl.project, action: "unpick", key: "music", by: author() });
        delete pl.picks.music; toast(`Music unpicked: ${m.name}`); renderPlan(); return;
      }
      await jpost("/api/project", { dir: pl.project, action: "pick", key: "music", group: "Music", choice: m.id, label: m.name, kind: "music", by: author(), data: { file: m.name, folder: m.folder } });
      pl.picks.music = { choice: m.id, label: m.name }; toast(`Music picked: ${m.name}`); renderPlan();
    } catch (err) { toast("Failed: " + err.message); }
    return;
  }
  if (act !== "play") return;
  const mv = $("#mvPrev"); if (!mv) return toast("No preview to play under");
  if (PV.music.playing === m.id) { stopMusic(); renderPlan(); return; }
  stopMusic();
  const a = new Audio(`/api/file?id=${m.id}`);
  a.volume = m.premixed ? 1 : Number(store.get("cef-mvol", "0.35"));
  PV.music = { playing: m.id, audio: a, track: m };
  renderPlan();
  const mv2 = $("#mvPrev");
  mv2.muted = m.premixed;
  syncMusic(mv2, true);
  try { await mv2.play(); await a.play(); } catch {}
}
function syncMusic(mv, force) {
  const { audio: a, track: m } = PV.music; if (!a || !m) return;
  const want = m.offset + mv.currentTime;
  if (force || Math.abs(a.currentTime - want) > 0.15) { try { a.currentTime = want; } catch {} }
  if (mv.paused && !a.paused) a.pause(); else if (!mv.paused && a.paused) a.play().catch(() => {});
}
document.addEventListener("play", (e) => { if (e.target.id === "mvPrev") syncMusic(e.target, true); }, true);
document.addEventListener("pause", (e) => { if (e.target.id === "mvPrev") syncMusic(e.target); }, true);
document.addEventListener("seeked", (e) => { if (e.target.id === "mvPrev") syncMusic(e.target, true); }, true);
setInterval(() => { const mv = $("#mvPrev"); if (mv && PV.music.audio) syncMusic(mv); }, 1000);
document.addEventListener("change", (e) => {
  if (e.target.id === "mvPrevSel") { stopMusic(); const mv = $("#mvPrev"); mv.src = `/api/video?id=${e.target.value}`; renderPlan(); }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "mvVol") { store.set("cef-mvol", e.target.value); if (PV.music.audio && !PV.music.track.premixed) PV.music.audio.volume = Number(e.target.value); }
});

// ---------- b-roll swap picker (thumbnails companion) ----------
window.openBrollPicker = async (projId, onPick) => {
  const d = $("#settingsDlg");
  d.innerHTML = `<h3>Swap b-roll</h3><div class="muted" id="bpInfo">Loading thumbnails…</div><div class="bpick" id="bpGrid"></div><div class="end"><button type="button" id="bpClose">Cancel</button></div>`;
  d.showModal(); d.querySelector("#bpClose").onclick = () => d.close();
  let j; try { j = await api(`/api/broll?project=${encodeURIComponent(projId)}`); } catch (err) { j = { none: true }; }
  if (j.none) { d.querySelector("#bpInfo").innerHTML = `No b-roll thumbnails for this project yet. Claude makes them with<br><code>node cli.js broll-thumbs &lt;project&gt; --footage &lt;b-roll folder&gt;</code>`; return; }
  d.querySelector("#bpInfo").textContent = `${j.clips.length} clips from ${j.footage}: click the frame you want`;
  d.querySelector("#bpGrid").innerHTML = j.clips.map((c, ci) => `<div class="bclip"><b>${esc(c.name)}</b> <span class="muted">${c.duration ? c.duration.toFixed(1) + " s" : ""}</span><div class="th">${c.thumbs.map((t, ti) => `<img src="${t.url}" data-c="${ci}" data-t="${ti}" title="${esc(c.name)} @ ${t.t}s">`).join("")}</div></div>`).join("");
  d.querySelector("#bpGrid").onclick = (e) => {
    const im = e.target.closest("img"); if (!im) return;
    const c = j.clips[Number(im.dataset.c)], t = c.thumbs[Number(im.dataset.t)];
    d.close(); onPick({ clip: c.name, src: c.src, t: t.t, thumb: t.file });
  };
};
// "⇄ Swap" on b-roll notes (video notes): the pick is added to that note
window.noteExtraFns = window.noteExtraFns || [];
noteExtraFns.push((n) => {
  let h = "";
  if (n.broll) h += `<span class="tag">b-roll → ${esc(n.broll.clip)} @ ${n.broll.t}s</span>`;
  const isB = n.category === "B-roll" || /b-?roll/i.test(n.text || "");
  if (isB && !n.still && n.row == null && P.proj && P.proj.extras && P.proj.extras.broll) h += `<button type="button" class="swap-btn" data-swap="${n.id}" title="Pick a replacement clip from the b-roll thumbnails">⇄ Swap b-roll</button>`;
  return h;
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-swap]"); if (!b) return;
  e.stopPropagation();
  const n = S.fb.notes.find((x) => x.id === Number(b.dataset.swap)); if (!n || !P.proj) return;
  openBrollPicker(P.proj.id, async (pick) => {
    try {
      S.fb = await jpost("/api/notes", { id: S.cur.id, note: { id: n.id, broll: pick, text: n.text.replace(/\s*→ use .*$/, "") + ` → use ${pick.clip} @ ${pick.t}s` } });
      renderNotes(); toast(`B-roll pick saved on note #${n.id}`);
    } catch (err) { toast("Failed: " + err.message); }
  });
}, true);

// ---------- mockup vs render (PREVIEW rounds) ----------
async function loadMvr(pj) {
  PV.mvr = { plan: null, rows: [], projId: pj && pj.id };
  const show = !!(pj && pj.plans && pj.plans.length && S.cur && (S.cur.kind || "video") === "video" && /preview/i.test(S.cur.name));
  $("#bMvr").hidden = !show;
  if (!show) { $("#mvr").hidden = true; return; }
  const plan = pj.plans.slice().sort((a, b) => b.mtime - a.mtime)[0];
  try {
    const pl = await api(`/api/plan?id=${encodeURIComponent(plan.id)}`);
    const rows = parsePlan(pl.md, pl.stills).filter((b) => b.t === "table").flatMap((b) => b.rows.map((r) => ({ ...r, head: b.head }))).filter((r) => r.range);
    PV.mvr = { plan: pl, rows, projId: pj.id };
  } catch {}
  if (!PV.mvr.rows.length) { $("#bMvr").hidden = true; $("#mvr").hidden = true; return; }
  setMvr(store.get("cef-mvr", "0") === "1");
}
function setMvr(on) { $("#mvr").hidden = !on; $("#bMvr").classList.toggle("on", on); store.set("cef-mvr", on ? "1" : "0"); PV.mvrRow = -1; renderMvr(); }
$("#bMvr").onclick = () => setMvr($("#mvr").hidden);
function renderMvr() {
  if ($("#mvr").hidden || !PV.mvr.rows.length) return;
  const t = video.currentTime;
  const r = PV.mvr.rows.find((x) => t >= x.range[0] && t < x.range[1]);
  const idx = r ? r.n : -2;
  if (idx === PV.mvrRow) return;
  PV.mvrRow = idx;
  if (!r) { $("#mvr").innerHTML = `<div class="mt">${tc(t)}</div><div class="muted">No plan row at this time.</div>`; return; }
  const ok = PV.mvr.plan.rows[r.key];
  $("#mvr").innerHTML = `<div class="mt">Plan ${r.range[0].toFixed(1)}–${r.range[1].toFixed(1)} s ${ok ? `<span class="ok">✓ approved</span>` : ""}</div>` +
    r.head.map((h, i) => (r.cells[i] && !/^time$/i.test(h) ? `<div><b>${inlineMd(h)}:</b> ${inlineMd(r.cells[i])}</div>` : "")).join("") +
    r.mockups.map((m) => `<img src="/api/file?id=${m.id}" title="${esc(m.name)}">`).join("");
}
Hooks.on("time", () => renderMvr());
Hooks.on("project", (pj) => { if (!PV.on && !(window.Still && Still.active())) loadMvr(pj); });
window.keyHooks = window.keyHooks || [];
keyHooks.push((e) => { if ((e.key === "p" || e.key === "P") && !e.metaKey && !e.ctrlKey && !$("#bMvr").hidden) { setMvr($("#mvr").hidden); return true; } return false; });
