// Phase 1: stage tracker + approvals, "Ready for Claude", status badges, new-version alerts,
// notes carried forward from the previous version ("Fixed?"), A/B against the previous version.
"use strict";
const P = { proj: null, prev: null, ab: false, pulse: null, handled: new Set(), alerts: store.get("cef-alerts", "0") === "1" };
const STATUS_LABEL = { waiting: "Waiting on me", queued: "Queued", editing: "Editing", rendering: "Rendering", ready: "Ready" };
const post = (url, body) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const author = () => $("#author").value.trim() || "Reviewer";
const idOfPath = (p) => btoa(unescape(encodeURIComponent(p))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fmtWhen = (iso) => iso ? new Date(iso).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) : "";

// ---------- badges (library + project bar) ----------
function statusPill(st) {
  if (!st || !st.state) return "";
  return `<span class="st st-${st.state}" title="${esc(st.note || "")}${st.at ? " · " + fmtWhen(st.at) : ""}">${STATUS_LABEL[st.state] || st.state}</span>`;
}
const STAGE_SHORT = { rough: "Rough cut", grade: "Grade", plan: "Plan", build: "Build", audio: "Audio", final: "Final 9:16", client: "Client", versions: "Versions", done: "Done" };
window.projBadges = (pj) => `<span class="lg-badges">${statusPill(pj.status)}${pj.ready ? `<span class="st st-queued" title="Notes marked ready for Claude">Ready for Claude</span>` : ""}${pj.audioReady ? `<span class="st st-audio">Audio ready</span>` : ""}<span class="stg">${STAGE_SHORT[pj.stage] || pj.stage}</span></span>`;

// ---------- project bar ----------
async function loadProject(fileId) {
  try {
    const j = await api(`/api/project?file=${encodeURIComponent(fileId)}`);
    P.proj = j.none ? null : j;
  } catch { P.proj = null; }
  renderProjbar();
  Hooks.emit("project", P.proj);
}
async function refreshProject() { if (P.proj) { try { P.proj = await api(`/api/project?dir=${encodeURIComponent(P.proj.id)}`); renderProjbar(); Hooks.emit("project", P.proj); } catch {} } }
function projOpenNotes() {
  if (!P.proj) return 0;
  return S.lib.concat(S.libStills || [], S.libPlans || []).filter((v) => v.project === P.proj.dir).reduce((a, v) => a + (v.open || 0), 0);
}
function renderProjbar() {
  const bar = $("#projbar"), pj = P.proj;
  if (!pj) { bar.hidden = true; return; }
  bar.hidden = false;
  const curIdx = pj.stageList.findIndex((s) => s.key === pj.stage);
  const chips = pj.stageList.map((s, i) => {
    const cls = s.key === pj.stage ? "cur" : s.approved ? "done" : i < curIdx ? "past" : "";
    return `<button class="stage-chip ${cls}" data-stage="${s.key}" title="${s.approved ? `Approved ${fmtWhen(s.approved)} by ${esc(s.by || "")}` : s.key === pj.stage ? "Current stage" : "Click to move the video to this stage"}">${s.approved ? "✓ " : ""}${s.label}</button>`;
  }).join('<span class="stage-sep">›</span>');
  const cur = pj.stageList.find((s) => s.key === pj.stage);
  const open = projOpenNotes();
  const ready = pj.ready && !pj.ready.taken;
  bar.innerHTML = `
    <div class="pb-top">
      <div class="pb-name" title="${esc(pj.dir)}">${esc(pj.name)}</div>
      ${statusPill(pj.status)}${pj.inferred ? `<span class="pb-hint" title="Nothing approved in the app yet: the stage is a guess from the files">stage guessed</span>` : ""}
      <div class="pb-actions">
        ${cur ? `<button class="approve" id="bApprove" title="Record that ${esc(cur.label)} is approved and move the video on">Approve ${esc(cur.label)} ✓</button>` : `<span class="pb-hint">All stages done</span>`}
        ${ready ? `<span class="pb-ready" title="Claude sees this in node cli.js next">Queued for Claude · ${fmtWhen(pj.ready.at)}</span><button class="ghost" id="bUnready" title="Take it back">Undo</button>`
          : `<button class="primary" id="bReady" title="Marks every open note in this project as ready to action (replaces typing &quot;notes in app&quot;). Then just type &quot;go&quot; in Claude Code.">Ready for Claude${open ? ` (${open})` : ""}</button>`}
      </div>
    </div>
    <div class="pb-stages">${chips}</div>`;
}
$("#projbar").addEventListener("click", async (e) => {
  const pj = P.proj; if (!pj) return;
  const chip = e.target.closest(".stage-chip");
  try {
    if (e.target.closest("#bApprove")) {
      const cur = pj.stageList.find((s) => s.key === pj.stage);
      if (!confirm(`Approve ${cur.label}${S.cur ? ` (${S.cur.name})` : ""}?\n\nClaude will see it in "node cli.js next".`)) return;
      P.proj = await post("/api/project", { dir: pj.id, action: "approve", stage: pj.stage, by: author(), file: S.cur && S.cur.path });
      toast(`${cur.label} approved`);
    } else if (e.target.closest("#bReady")) {
      P.proj = await post("/api/project", { dir: pj.id, action: "ready", by: author() });
      toast("Marked ready for Claude. Type \"go\" in Claude Code.");
    } else if (e.target.closest("#bUnready")) {
      P.proj = await post("/api/project", { dir: pj.id, action: "unready", by: author() });
      toast("Taken back");
    } else if (chip && chip.dataset.stage !== pj.stage) {
      const label = chip.textContent.replace("✓ ", "");
      if (!confirm(`Move ${pj.name} to the ${label} stage?`)) return;
      P.proj = await post("/api/project", { dir: pj.id, action: "setStage", stage: chip.dataset.stage, by: author() });
    } else return;
    renderProjbar(); loadLibrary(); Hooks.emit("project", P.proj);
  } catch (err) { toast("Failed: " + err.message); }
});

// ---------- desktop alerts + sound when a new version is ready ----------
function bellUi() { $("#bBell").textContent = P.alerts && "Notification" in window && Notification.permission === "granted" ? "🔔" : "🔕"; }
$("#bBell").onclick = async () => {
  if (!("Notification" in window)) return toast("This browser has no desktop notifications");
  if (P.alerts && Notification.permission === "granted") { P.alerts = false; store.set("cef-alerts", "0"); bellUi(); return toast("Alerts off (the sound still plays)"); }
  const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  P.alerts = perm === "granted"; store.set("cef-alerts", P.alerts ? "1" : "0"); bellUi();
  toast(P.alerts ? "Alerts on: you'll get a notification when a new version is ready" : "Notifications are blocked in the browser settings");
  chime(true);
};
bellUi();
let actx;
function chime(quiet) {
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    actx.resume();
    const t0 = actx.currentTime;
    [[880, 0], [1320, 0.16]].forEach(([f, d]) => {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = "sine"; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(quiet ? 0.05 : 0.22, t0 + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.45);
      o.start(t0 + d); o.stop(t0 + d + 0.5);
    });
  } catch {}
}
async function newVersionReady(name, file, projDir, stamp) {
  const key = file + "|" + (stamp || "");
  if (P.handled.has(key)) return; P.handled.add(key);
  chime();
  const label = file ? file.split("/").pop() : "";
  if (P.alerts && "Notification" in window && Notification.permission === "granted") {
    try { const n = new Notification(`New version ready · ${name}`, { body: label, icon: "/icons/icon-192.png", tag: key }); n.onclick = () => { window.focus(); n.close(); }; } catch {}
  }
  await loadLibrary();
  const v = file && S.lib.find((x) => x.path === file);
  if (!v) return toast(`New version ready: ${name}`);
  const busy = $("#text").value.trim() || S.editId;
  // load it automatically when you're on that project (or nothing is open) and not halfway through a note
  if ((!S.cur || (P.proj && P.proj.dir === projDir) || S.cur.project === projDir) && !busy) {
    openVideo(v.id); toast(`New version loaded: ${v.name}`);
  } else toast(`New version ready: ${v.name} (open it from the list)`);
}
async function pulse() {
  let j; try { j = await api("/api/pulse"); } catch { return; }
  const last = P.pulse; P.pulse = j;
  if (!last) { for (const pr of j.projects) if (pr.status && pr.status.state === "ready" && pr.status.file) P.handled.add(pr.status.file + "|" + pr.status.at); return; }
  let libChanged = j.count !== last.count;
  for (const pr of j.projects) {
    const old = last.projects.find((x) => x.dir === pr.dir);
    if (JSON.stringify(old || {}) !== JSON.stringify(pr)) libChanged = true;
    if (pr.status && pr.status.state === "ready" && (!old || !old.status || old.status.at !== pr.status.at)) newVersionReady(pr.name, pr.status.file, pr.dir, pr.status.at);
  }
  // a new preview appeared in the project you're looking at (even if Claude forgot to set the badge)
  if (j.newest && last.newest && j.newest.mtime > last.newest.mtime && j.newest.id !== (S.cur && S.cur.id) && /preview|roughcut/i.test(j.newest.name) && S.cur && j.newest.project === S.cur.project) {
    const v = await (async () => { await loadLibrary(); return S.lib.find((x) => x.id === j.newest.id); })();
    if (v) newVersionReady(v.project.split("/").pop(), v.path, v.project, "file");
  } else if (libChanged) { await loadLibrary(); if (P.proj) refreshProject(); }
}
setInterval(pulse, 4000); pulse();

// ---------- previous version: carry-forward checklist + A/B ----------
async function loadPrevious(v) {
  P.prev = null; P.ab = false; $("#abLabel").style.display = "none"; $("#bAB").classList.remove("on");
  try { const j = await api(`/api/previous?id=${encodeURIComponent(v.id)}`); P.prev = j.none ? null : j; } catch {}
  $("#bAB").hidden = !P.prev;
  if (P.prev) $("#bAB").title = `A/B: flip between this version and ${P.prev.name} at the same frame (B)`;
  renderCarry();
}
function verNo(name) { const m = /(?:PREVIEW_v|RoughCut-v|-v|_v)(\d+)/i.exec(name || ""); return m ? "v" + m[1] : "previous"; }
function renderCarry() {
  const box = $("#carry");
  const notes = P.prev ? P.prev.feedback.notes.filter((n) => !n.tag || n.tag !== "PLAN") : [];
  if (!P.prev || !notes.length) { box.hidden = true; box.innerHTML = ""; return; }
  box.hidden = false;
  const todo = notes.filter((n) => !n.check).length;
  const openState = store.get("cef-carry-open", "1") === "1";
  box.innerHTML = `<details ${openState ? "open" : ""}><summary><b>Fixed?</b> ${esc(verNo(P.prev.name))} notes on this version <span class="cf-count">${todo ? `${todo} to check` : "all checked"}</span></summary>
    <div class="cf-list">${notes.map((n) => {
      const st = n.check ? n.check.state : "";
      const range = n.end != null && n.end > n.time ? `${tc(n.time)} → ${tc(n.end)}` : tc(n.time || 0);
      return `<div class="cf ${st}" data-id="${n.id}">
        <div class="note-top"><span class="chip">${range}</span><span class="cat">${esc(n.category || "General")}</span><span class="nid">${esc(verNo(P.prev.name))} #${n.id}${n.status === "resolved" ? " · resolved" : ""}</span></div>
        <div class="note-text">${esc(n.text)}</div>
        ${n.reply ? `<div class="reply"><b>Claude:</b> ${esc(n.reply)}</div>` : ""}
        <div class="note-actions"><button data-act="fixed" class="${st === "fixed" ? "on-ok" : ""}">✓ Fixed</button><button data-act="notfixed" class="${st === "not-fixed" ? "on-bad" : ""}">✗ Not fixed</button>${st ? `<button data-act="clear" class="ghost">Reset</button>` : ""}</div>
      </div>`;
    }).join("")}</div></details>`;
  box.querySelector("details").addEventListener("toggle", (e) => store.set("cef-carry-open", e.target.open ? "1" : "0"));
}
$("#carry").addEventListener("click", async (e) => {
  const card = e.target.closest(".cf"); if (!card || !P.prev) return;
  const id = Number(card.dataset.id), n = P.prev.feedback.notes.find((x) => x.id === id);
  const act = e.target.closest("button") && e.target.closest("button").dataset.act;
  if (!act) { if (n.time != null) seekFrame(frameOf(n.time)); return; }
  try {
    const state = act === "fixed" ? "fixed" : act === "notfixed" ? "not-fixed" : null;
    P.prev.feedback = await post("/api/check", { id: P.prev.id, note: id, state, inFile: S.cur.path });
    if (state === "not-fixed") {   // carry it onto this version as a new open note
      S.fb = await post("/api/notes", { id: S.cur.id, fps: fpsNow(), note: { time: n.time || 0, end: n.end ?? null, frame: frameOf(n.time || 0), text: `Not fixed (from ${verNo(P.prev.name)} #${n.id}): ${n.text}`,
        category: n.category || "General", pin: n.pin || null, author: author(), from: { file: P.prev.name, note: n.id } } });
      renderNotes(); renderMarkers(); refreshLibraryCounts();
      toast("Added as an open note on this version");
    }
    renderCarry();
  } catch (err) { toast("Failed: " + err.message); }
});
function abSwitch(on) {
  return new Promise((resolve) => {
    if (!P.prev || !S.cur || on === P.ab) return resolve();
    if (S.frMode) setFramingMode(false);
    const f = curFrame(), playing = !video.paused, rate = video.playbackRate;
    P.ab = on;
    $("#bAB").classList.toggle("on", on);
    const lab = $("#abLabel");
    lab.textContent = on ? `B · ${P.prev.name} (previous)` : `A · ${S.cur.name}`;
    lab.className = "ab-label " + (on ? "b" : "a"); lab.style.display = "block";
    clearTimeout(abSwitch.h); if (!on) abSwitch.h = setTimeout(() => (lab.style.display = "none"), 1500);
    video.src = `/api/video?id=${encodeURIComponent(on ? P.prev.id : S.cur.id)}`;
    video.addEventListener("loadedmetadata", () => { fit(); video.playbackRate = rate; seekFrame(f); if (playing) video.play(); resolve(); }, { once: true });
  });
}
$("#bAB").onclick = () => abSwitch(!P.ab);
window.beforeSave = async () => { if (P.ab) { await abSwitch(false); toast("Back on the current version: the note goes here"); } };
window.keyHooks = window.keyHooks || [];
keyHooks.push((e) => {
  if ((e.key === "b" || e.key === "B") && !e.metaKey && !e.ctrlKey && S.cur && P.prev) { abSwitch(!P.ab); return true; }
  return false;
});

// ---------- extra note bits (tags, carried notes) ----------
window.noteExtraHtml = (n) => {
  let h = "";
  if (n.tag) h += `<span class="tag tag-${esc(n.tag).toLowerCase()}">${esc(n.tag)}${n.pending ? " · check me" : ""}</span>`;
  if (n.from) h += `<span class="tag">from ${esc(verNo(n.from.file))} #${n.from.note}</span>`;
  for (const f of window.noteExtraFns || []) h += f(n) || "";
  return h ? `<div class="note-extra">${h}</div>` : "";
};

Hooks.on("open", (v) => { loadProject(v.id); loadPrevious(v); });
Hooks.on("open-item", (v) => {   // a still or a plan: same project bar, no versions to compare
  loadProject(v.id);
  P.prev = null; P.ab = false; $("#bAB").hidden = true; $("#abLabel").style.display = "none"; renderCarry();
});
Hooks.on("feedback", () => renderProjbar());
