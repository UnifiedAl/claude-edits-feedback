"use strict";
const $ = (s) => document.querySelector(s);
const video = $("#video"), overlay = $("#overlay"), player = $("#player"), wrap = $("#playerWrap");
const S = {
  lib: [], cur: null, fb: { notes: [] }, fps: 25, filter: "open",
  pin: null, drag: null, inT: 0, inSet: false, outT: null, editId: null, selId: null, loop: false,
  fr: null, frMode: false, frEdit: null, frDrag: null,   // framing companion (see tools/framing/export_framing.py)
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- utils ----------
const fpsNow = () => S.fps || 25;
const frameOf = (t) => Math.floor(t * fpsNow() + 1e-3);
const timeOfFrame = (f) => (f + 0.5) / fpsNow(); // mid-frame so the decoder lands on the right frame
const totalFrames = () => (isFinite(video.duration) ? Math.round(video.duration * fpsNow()) : 0);
function tc(t) {
  const fps = Math.round(fpsNow()) || 25, f = frameOf(t), ff = f % fps, s = Math.floor(f / fps);   // 29.97 shows as 30
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}:${String(ff).padStart(2, "0")}`;
}
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 1800); }
const store = { get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
async function api(url, opts) { const r = await fetch(url, opts); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); return j; }

// ---------- library ----------
async function loadLibrary() {
  const j = await api("/api/library");
  S.lib = j.videos; S.libStills = j.stills || []; S.libPlans = j.plans || []; S.libProjects = j.projects || [];
  renderLibrary();
}
// Sidebar: batch ("CHF November") → project (one video job) → sections (Finals, Previews, Plan, Renders, Stills).
// Open/closed state is kept in localStorage; the project of whatever is open always unfolds.
const LIB = (() => { let o = {}; try { o = JSON.parse(store.get("cef-lib", "{}")) || {}; } catch {} return { st: o.st || {}, active: !!o.active, lastCur: null }; })();
const libSave = () => store.set("cef-lib", JSON.stringify({ st: LIB.st, active: LIB.active }));
const libIsOpen = (k, def) => (k in LIB.st ? LIB.st[k] : def);
const PREVIEWS_SHOWN = 4;
const SECTIONS = [["finals", "Finals"], ["previews", "Previews"], ["plan", "Plan"], ["renders", "Renders & layers"], ["stills", "Stills"]];
const SEC_DEFAULT_OPEN = { finals: true, previews: true, plan: true, renders: false, stills: false };

function libWhen(ms) {
  const d = new Date(ms), now = new Date(), mins = (now - d) / 6e4;
  if (mins < 1) return "now";
  if (mins < 60) return Math.round(mins) + "m ago";
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (mins < 60 * 24 * 6) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}
const libBatchOf = (folder) => { const p = folder.split("/"); p.pop(); return p.join(" / ").replace(/:/g, "/") || "Other"; };
// "CHF - AUGVID2 - CHF Plumbing Team" → AUGVID2 · CHF Plumbing Team;  "CHFPVID010 - The Lock-in Comment" → PVID010 · …
function libProjLabel(base, batch) {
  base = base.trim();
  const m = base.match(/^(?:([A-Za-z]+)\s*-\s*)?([A-Za-z]*VID\d+)\s*[-–_ ]*\s*(.*)$/);
  if (!m) return { code: "", title: base };
  let code = m[2].toUpperCase();
  const client = (batch.split(/[\s/]/)[0] || "").toUpperCase();
  if (client && code.startsWith(client) && /VID\d/.test(code.slice(client.length))) code = code.slice(client.length);
  let title = m[3].trim();
  if (title && !/\s/.test(title)) title = title.replace(/[-_]+/g, " ");
  title = title.replace(/^./, (c) => c.toUpperCase());
  return { code, title: title || "" };
}
const libPretty = (t) => {
  t = t.replace(/([a-z])([A-Z])/g, "$1 $2");
  if (t.length > 2 && t === t.toUpperCase() && /[A-Z]/.test(t)) t = t[0] + t.slice(1).toLowerCase();
  return t;
};
// Short name for a file: drop the client / video code / title prefix the group already shows; version and shape become tags.
function libItemLabel(v, pl) {
  let s = v.name.replace(/\.[^.]+$/, "");
  if (v.kind === "plan") return { label: /^plan$/i.test(s) ? "Plan" : s, ver: "", fmt: "" };
  if (v.kind === "image") return { label: s, ver: "", fmt: "" };
  s = s.replace(/^[A-Za-z]{2,6}[-_ ]+(?=[A-Za-z]*VID\d)/, "").replace(/^[A-Za-z]*VID\d+[-_ ]*/i, "");
  if (pl.title) {
    const words = pl.title.split(/\s+/);
    for (const cand of [words.join(""), words.slice(1).join("")]) {
      const c = cand.replace(/[^a-z0-9]/gi, "");
      if (c.length > 3) s = s.replace(new RegExp("^" + c + "(?=[-_ ]|$)[-_ ]*", "i"), "");
    }
  }
  let ver = "", fmt = ""; const rest = [];
  for (const t of s.split(/[-_ ]+/).filter(Boolean)) {
    if (!ver && /^v\d+$/i.test(t)) ver = t.toLowerCase();
    else if (/^(vertical|9x16)$/i.test(t)) fmt = "9:16";
    else if (/^(square|1x1)$/i.test(t)) fmt = "1:1";
    else if (/^(landscape|16x9)$/i.test(t)) fmt = "16:9";
    else rest.push(libPretty(t));
  }
  let label = rest.join(" ");
  if (!label) label = /^(finals|exports)/i.test(v.sub || "") ? "Final" : "Video";
  return { label, ver, fmt };
}
function libSectionOf(v) {
  if (v.kind === "image") return "stills";
  if (v.kind === "plan") return "plan";
  const top = (v.sub || "").split("/")[0].toLowerCase();
  if (top === "finals" || top === "exports") return "finals";
  if (top === "previews" || top === "feedback" || top === "") return "previews";
  return "renders";
}
function libItemHtml(v, pl, sec) {
  const L = libItemLabel(v, pl);
  const icon = v.kind === "image" ? "🖼" : v.kind === "plan" ? "📝" : "";
  const top = (v.sub || "").split("/")[0];
  const where = sec === "renders" ? v.sub : (v.sub || "").includes("/") && v.kind !== "image" ? v.sub.slice(top.length + 1) : "";
  const sel = S.cur && S.cur.id === v.id;
  const tip = `${v.name}\n${v.folder}\n${new Date(v.mtime).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${v.size && (v.kind || "video") === "video" ? ` · ${(v.size / 1e6).toFixed(1)} MB` : ""}`;
  const notes = v.open ? `<span class="li-open" title="${v.open} open note${v.open > 1 ? "s" : ""}">${v.open}</span>` : v.notes ? `<span class="li-notes" title="${v.notes} note${v.notes > 1 ? "s" : ""}, all resolved">✓${v.notes}</span>` : "";
  return `<div class="lib-item${sel ? " sel" : ""}" data-id="${v.id}" data-kind="${v.kind || "video"}" title="${esc(tip)}">
      ${icon ? `<span class="li-ic">${icon}</span>` : ""}<span class="nm">${esc(L.label)}${L.fmt && L.fmt !== "9:16" ? ` <span class="li-fmt">${L.fmt}</span>` : ""}${where ? ` <span class="li-where">${esc(where)}</span>` : ""}</span>
      ${notes}${L.ver ? `<span class="li-ver">${L.ver}</span>` : ""}<span class="li-when">${libWhen(v.mtime)}</span></div>`;
}
const libChev = (open) => `<span class="chev${open ? " open" : ""}">▸</span>`;
const libNeedsMe = (pj, open) => !!(open || (pj && (pj.ready || pj.audioReady || (pj.status && pj.status.state))));

function renderLibrary() {
  const q = $("#libSearch").value.trim().toLowerCase();
  const all = S.lib.concat(S.libPlans || [], S.libStills || []);
  // build project → items
  const projects = new Map();
  for (const v of all) {
    const key = v.project || v.folder || "/";
    if (!projects.has(key)) {
      const pj = (S.libProjects || []).find((p) => p.dir === key);
      const folder = pj ? pj.folder : (v.folder || key);
      const batch = libBatchOf(folder);
      const pl = libProjLabel(folder.split("/").pop(), batch);
      projects.set(key, { key, pj, folder, batch, pl, items: [], last: 0, open: 0 });
    }
    const P_ = projects.get(key);
    P_.items.push(v); P_.last = Math.max(P_.last, v.mtime || 0); P_.open += v.open || 0;
  }
  // the open item's project (and section) unfolds once each time a new item opens
  const curId = S.cur && S.cur.id;
  let scrollToSel = false;
  if (curId && curId !== LIB.lastCur) {
    LIB.lastCur = curId; scrollToSel = true;
    for (const P_ of projects.values()) {
      const v = P_.items.find((x) => x.id === curId); if (!v) continue;
      const sec = libSectionOf(v);
      LIB.st["b:" + P_.batch] = true; LIB.st["p:" + P_.key] = true; LIB.st["s:" + P_.key + "|" + sec] = true;
      if (sec === "previews") {
        const pv = P_.items.filter((x) => libSectionOf(x) === "previews").sort((a, b) => b.mtime - a.mtime);
        if (pv.findIndex((x) => x.id === curId) >= PREVIEWS_SHOWN) LIB.st["o:" + P_.key] = true;
      }
      libSave();
    }
  }
  // filter
  const fresh = Date.now() - 14 * 864e5;
  const shown = [];
  for (const P_ of projects.values()) {
    if (LIB.active && !q && !(libNeedsMe(P_.pj, P_.open) || P_.last > fresh || P_.items.some((x) => x.id === curId))) continue;
    let items = P_.items;
    if (q) {
      const projHit = (P_.folder + " " + P_.pl.code + " " + P_.pl.title).toLowerCase().includes(q);
      if (!projHit) items = items.filter((v) => (v.name + " " + v.folder + " " + libItemLabel(v, P_.pl).label).toLowerCase().includes(q));
      if (!items.length) continue;
    }
    shown.push({ ...P_, items });
  }
  // batches, newest activity first; projects newest first inside
  const batches = new Map();
  for (const P_ of shown.sort((a, b) => b.last - a.last)) {
    if (!batches.has(P_.batch)) batches.set(P_.batch, []);
    batches.get(P_.batch).push(P_);
  }
  const hidden = projects.size - shown.length;
  let html = "";
  for (const [b, ps] of batches) {
    const bOpen = q || libIsOpen("b:" + b, true);
    const attn = ps.filter((p) => libNeedsMe(p.pj, p.open)).length;
    html += `<div class="lib-batch" data-tog="b:${esc(b)}" data-def="1">${libChev(bOpen)}<span class="lb-name">${esc(b)}</span>${!bOpen && attn ? `<span class="lb-dot" title="${attn} project${attn > 1 ? "s" : ""} with something new"></span>` : ""}<span class="lb-count">${ps.length}</span></div>`;
    if (!bOpen) continue;
    for (const P_ of ps) {
      const pOpen = q || libIsOpen("p:" + P_.key, false);
      const hasCur = P_.items.some((x) => x.id === curId);
      const badges = P_.pj && window.projBadges ? projBadges(P_.pj) : "";
      html += `<div class="lib-proj${pOpen ? " open" : ""}${hasCur ? " has-cur" : ""}">
        <div class="lib-group" data-tog="p:${esc(P_.key)}" data-def="0" data-proj="${esc(P_.key)}" title="${esc(P_.folder)}">
          <div class="lg-row">${libChev(pOpen)}${P_.pl.code && P_.pl.title ? `<span class="lg-code">${esc(P_.pl.code)}</span>` : ""}<span class="lg-name">${esc(P_.pl.title || P_.pl.code)}</span>${P_.open ? `<span class="li-open" title="${P_.open} open note${P_.open > 1 ? "s" : ""}">${P_.open}</span>` : ""}</div>
          <div class="lg-sub">${badges}<span class="lg-when">${libWhen(P_.last)}</span></div>
        </div>`;
      if (pOpen) {
        const bySec = {};
        for (const v of P_.items) (bySec[libSectionOf(v)] ||= []).push(v);
        for (const [sec, label] of SECTIONS) {
          const vs = (bySec[sec] || []).sort((a, b) => b.mtime - a.mtime);
          if (!vs.length) continue;
          const sk = "s:" + P_.key + "|" + sec;
          const sOpen = q || libIsOpen(sk, SEC_DEFAULT_OPEN[sec]);
          const secOpenNotes = vs.reduce((n, v) => n + (v.open || 0), 0);
          html += `<div class="lib-sec" data-tog="${esc(sk)}" data-def="${SEC_DEFAULT_OPEN[sec] ? 1 : 0}">${libChev(sOpen)}${label}<span class="ls-count">${vs.length}</span>${!sOpen && secOpenNotes ? `<span class="li-open" title="${secOpenNotes} open note${secOpenNotes > 1 ? "s" : ""} in here">${secOpenNotes}</span>` : ""}</div>`;
          if (!sOpen) continue;
          let list = vs, more = 0;
          const ok = "o:" + P_.key;
          if (sec === "previews" && !q && vs.length > PREVIEWS_SHOWN + 1 && !libIsOpen(ok, false)) { list = vs.slice(0, PREVIEWS_SHOWN); more = vs.length - PREVIEWS_SHOWN; }
          html += `<div class="lib-items">${list.map((v) => libItemHtml(v, P_.pl, sec)).join("")}${more ? `<div class="lib-more" data-tog="${esc(ok)}" data-def="0">Show ${more} older${(() => { const n = vs.slice(PREVIEWS_SHOWN).reduce((a, v) => a + (v.open || 0), 0); return n ? ` <span class="li-open">${n} open</span>` : ""; })()}</div>` : sec === "previews" && vs.length > PREVIEWS_SHOWN + 1 && !q ? `<div class="lib-more" data-tog="${esc(ok)}" data-def="0">Show fewer</div>` : ""}</div>`;
        }
      }
      html += `</div>`;
    }
  }
  if (hidden && LIB.active && !q) html += `<div class="lib-hidden">${hidden} older project${hidden > 1 ? "s" : ""} hidden · <a href="#" data-act="show-all">show all</a></div>`;
  const list = $("#libList"), top = list.scrollTop;
  list.innerHTML = html || `<div class="none">${q ? "Nothing matches “" + esc(q) + "”." : "No videos found in the watched folders."}</div>`;
  list.scrollTop = top;
  $("#libActive").classList.toggle("on", LIB.active);
  if (scrollToSel) { const s = list.querySelector(".lib-item.sel"); if (s) s.scrollIntoView({ block: "nearest" }); }
}
$("#libList").addEventListener("click", (e) => {
  if (e.target.closest('[data-act="show-all"]')) { e.preventDefault(); LIB.active = false; libSave(); return renderLibrary(); }
  const tg = e.target.closest("[data-tog]");
  if (tg) {
    if ($("#libSearch").value.trim()) return;   // while searching everything stays unfolded
    const k = tg.dataset.tog; LIB.st[k] = !libIsOpen(k, tg.dataset.def === "1"); libSave(); return renderLibrary();
  }
  const it = e.target.closest(".lib-item"); if (!it) return;
  if (it.dataset.kind && it.dataset.kind !== "video" && window.openItem) return openItem(it.dataset.id, it.dataset.kind);
  openVideo(it.dataset.id);
});
$("#libSearch").addEventListener("input", renderLibrary);
$("#libSearch").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.target.value = ""; renderLibrary(); e.target.blur(); } });
$("#libActive").addEventListener("click", () => { LIB.active = !LIB.active; libSave(); renderLibrary(); });
// Close every batch, project and section (the open item stays open in the player; its project doesn't re-unfold).
$("#libCollapse").addEventListener("click", () => {
  for (const k of Object.keys(LIB.st)) if (/^[pso]:/.test(k)) delete LIB.st[k];
  for (const v of S.lib.concat(S.libPlans || [], S.libStills || [])) {
    const key = v.project || v.folder || "/";
    const pj = (S.libProjects || []).find((p) => p.dir === key);
    LIB.st["b:" + libBatchOf(pj ? pj.folder : (v.folder || key))] = false;
    LIB.st["s:" + key + "|" + libSectionOf(v)] = false;
  }
  libSave(); renderLibrary();
});
$("#libRefresh").addEventListener("click", async () => { await loadLibrary(); toast("Library rescanned"); });

async function openVideo(id, frame) {
  if (window.leaveItem) leaveItem();   // back from a still / plan view
  const v = S.lib.find((x) => x.id === id) || { id, name: "video" };
  S.cur = v; S.pin = null; S.outT = null; S.inT = 0; S.inSet = false; S.editId = null; S.selId = null;
  S.frMode = false; S.frEdit = null; S.fr = null; document.body.classList.remove("framing"); $("#bFraming").classList.remove("on");
  $("#empty").style.display = "none";
  $("#nowTitle").textContent = v.folder ? `${v.folder} / ${v.name}` : v.name;
  video.src = `/api/video?id=${encodeURIComponent(id)}`;
  history.replaceState(null, "", `?v=${encodeURIComponent(id)}`);
  await Promise.all([loadFeedback(), loadFraming(), probeFps()]);
  video.addEventListener("loadedmetadata", () => { fit(); seekFrame(frame ?? 0); }, { once: true });
  renderLibrary(); resetComposer();
  Hooks.emit("open", v);
}
// fps from the file itself (ffprobe on the server); falls back to the saved value / 25
async function probeFps() {
  try {
    const p = await api(`/api/probe?id=${encodeURIComponent(S.cur.id)}`);
    if (p.source === "ffprobe" && p.fps) { S.fps = p.fps; $("#fps").value = p.fps; $("#fps").title = `Detected from the file (ffprobe): ${p.fps} fps`; }
    else $("#fps").title = "Couldn't read the fps from the file: using " + S.fps;
  } catch {}
}
async function loadFeedback() {
  if (!S.cur) return;
  const fb = await api(`/api/feedback?id=${encodeURIComponent(S.cur.id)}`);
  S.fb = fb;
  if (fb.fps) { S.fps = fb.fps; $("#fps").value = fb.fps; }
  renderNotes(); renderMarkers(); renderOverlay();
  Hooks.emit("feedback", fb);
}

// ---------- player sizing ----------
function fit() {
  const md = window.mediaDims ? mediaDims() : null;   // a still image instead of the video
  const vw = (md && md.w) || video.videoWidth || 1080, vh = (md && md.h) || video.videoHeight || 1920;
  const area = window.fitArea ? fitArea() : null;    // e.g. room left for a side-by-side reference still
  const W = area ? area.W : wrap.clientWidth, H = wrap.clientHeight;
  const s = Math.min(W / vw, H / vh);
  player.style.left = area ? area.cx + "px" : "";
  player.style.width = Math.floor(vw * s) + "px";
  player.style.height = Math.floor(vh * s) + "px";
  player.style.aspectRatio = "auto";
  if (S.cur) requestAnimationFrame(renderOverlay);   // handles are sized in screen pixels
}
new ResizeObserver(fit).observe(wrap);

// ---------- transport ----------
function seekFrame(f) {
  const max = Math.max(totalFrames() - 1, 0);
  f = Math.max(0, Math.min(max, f));
  video.pause();
  video.currentTime = timeOfFrame(f);
  updateTime();
}
const curFrame = () => frameOf(video.currentTime);
function step(n) { seekFrame(curFrame() + n); }
function togglePlay() {
  if (!S.cur) return;
  if (video.paused) {
    if (S.loop && S.outT != null && (video.currentTime >= S.outT || video.currentTime < S.inT)) video.currentTime = timeOfFrame(frameOf(S.inT));
    video.play();
  } else video.pause();
}
function updateTime() {
  const t = video.currentTime;
  $("#tc").textContent = tc(t);
  $("#fr").textContent = frameOf(t);
  $("#frTotal").textContent = totalFrames();
  const d = video.duration || 1;
  $("#scrubFill").style.width = (t / d) * 100 + "%";
  $("#scrubHead").style.left = (t / d) * 100 + "%";
  if (S.loop && S.outT != null && !video.paused && t >= S.outT) video.currentTime = timeOfFrame(frameOf(S.inT));
  if (!S.editId && !S.inSet && frameOf(S.inT) !== frameOf(t)) { S.inT = t; $("#inTc").textContent = tc(t); }
  renderOverlay();
  Hooks.emit("time", t);
}
// accurate per-frame updates while playing
function onFrame() { updateTime(); if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(onFrame); }
if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(onFrame);
video.addEventListener("timeupdate", updateTime);
video.addEventListener("seeked", updateTime);
video.addEventListener("play", () => ($("#bPlay").textContent = "❚❚"));
video.addEventListener("pause", () => ($("#bPlay").textContent = "▶"));
video.addEventListener("loadedmetadata", () => { renderMarkers(); updateTime(); });

$("#bPlay").onclick = togglePlay;
$("#bBack").onclick = () => step(-1);
$("#bFwd").onclick = () => step(1);
$("#bBackSec").onclick = () => step(-fpsNow());
$("#bFwdSec").onclick = () => step(fpsNow());
$("#bStart").onclick = () => seekFrame(0);
$("#bEnd").onclick = () => seekFrame(totalFrames() - 1);
$("#rate").onchange = (e) => (video.playbackRate = Number(e.target.value));
$("#bMute").onclick = () => { video.muted = !video.muted; $("#bMute").textContent = video.muted ? "🔇" : "🔊"; };
$("#bLoop").onclick = () => { S.loop = !S.loop; $("#bLoop").classList.toggle("on", S.loop); toast(S.loop ? "Looping the marked range" : "Loop off"); };
$("#fps").onchange = (e) => { S.fps = Math.max(1, Number(e.target.value) || 25); updateTime(); renderNotes(); renderComposerTimes(); };

// scrub bar
const scrub = $("#scrub");
function scrubTime(e) { const r = scrub.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (video.duration || 0); }
let scrubbing = false;
scrub.addEventListener("pointerdown", (e) => { if (!S.cur || e.target.classList.contains("mk")) return; scrubbing = true; scrub.setPointerCapture(e.pointerId); seekFrame(frameOf(scrubTime(e))); });
scrub.addEventListener("pointermove", (e) => {
  if (!S.cur) return;
  const t = scrubTime(e), tip = $("#scrubTip");
  tip.style.display = "block"; tip.style.left = (t / (video.duration || 1)) * 100 + "%"; tip.textContent = `${tc(t)} · f${frameOf(t)}`;
  if (scrubbing) seekFrame(frameOf(t));
});
scrub.addEventListener("pointerup", () => (scrubbing = false));
scrub.addEventListener("pointerleave", () => ($("#scrubTip").style.display = "none"));

function renderMarkers() {
  const d = video.duration;
  if (!d || !S.fb) { $("#scrubMarkers").innerHTML = ""; return; }
  $("#scrubMarkers").innerHTML = S.fb.notes.map((n) => {
    const l = (n.time / d) * 100;
    const range = n.end != null && n.end > n.time ? `<div class="mk-range" style="left:${l}%;width:${((n.end - n.time) / d) * 100}%"></div>` : "";
    return `${range}<div class="mk ${n.status === "resolved" ? "resolved" : ""} ${S.selId === n.id ? "sel" : ""}" data-id="${n.id}" style="left:${l}%" title="#${n.id} ${esc(n.text.slice(0, 80))}"></div>`;
  }).join("");
  const rr = $("#scrubRange");
  if (S.outT != null && S.outT > S.inT) { rr.style.display = "block"; rr.style.left = (S.inT / d) * 100 + "%"; rr.style.width = ((S.outT - S.inT) / d) * 100 + "%"; }
  else rr.style.display = "none";
}
$("#scrubMarkers").addEventListener("click", (e) => { const m = e.target.closest(".mk"); if (m) selectNote(Number(m.dataset.id)); });

// ---------- pins ----------
function toNorm(e) {
  const r = overlay.getBoundingClientRect();
  return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
}
overlay.addEventListener("pointerdown", (e) => {
  if (!S.cur) return;
  if (S.frMode) return frDown(e);
  video.pause();
  overlay.setPointerCapture(e.pointerId);
  S.drag = { a: toNorm(e), b: toNorm(e) };
});
overlay.addEventListener("pointermove", (e) => { if (S.frMode) return frMove(e); if (S.drag) { S.drag.b = toNorm(e); renderOverlay(); } });
overlay.addEventListener("pointerup", (e) => {
  if (S.frMode) return frUp(e);
  if (!S.drag) return;
  const { a, b } = S.drag; S.drag = null;
  const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  S.pin = w > 0.02 || h > 0.02 ? { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w, h } : { x: a.x, y: a.y };
  S.selId = S.editId; // keep editing context
  if (!S.editId) S.inT = video.currentTime;
  renderComposerTimes(); renderOverlay();
  $("#text").focus();
});
function shapeSvg(p, cls, label) {
  const X = p.x * 1000, Y = p.y * 1000;
  if (p.w) return `<rect x="${X}" y="${Y}" width="${p.w * 1000}" height="${p.h * 1000}" fill="rgba(255,77,77,.12)" stroke="#ff4d4d" stroke-width="3" vector-effect="non-scaling-stroke" rx="4" class="${cls}"/>` +
    (label ? `<text x="${X + 8}" y="${Y + 26}" class="lbl">${label}</text>` : "");
  return `<g class="${cls}"><circle cx="${X}" cy="${Y}" r="16" fill="none" stroke="#fff" stroke-width="5" vector-effect="non-scaling-stroke"/><circle cx="${X}" cy="${Y}" r="16" fill="rgba(255,77,77,.35)" stroke="#ff4d4d" stroke-width="3" vector-effect="non-scaling-stroke"/></g>`;
}
function renderOverlay() {
  if (S.frMode && S.fr) return renderFraming();
  $("#frLabel").style.display = "none";
  let svg = "";
  const t = video.currentTime;
  // notes whose time window covers this frame (or the selected one)
  for (const n of S.fb.notes || []) {
    if (!n.pin || n.id === S.editId) continue;
    const end = n.end != null && n.end > n.time ? n.end : n.time + 1 / fpsNow();
    const here = t >= n.time - 0.5 / fpsNow() && t < end + 0.5 / fpsNow();
    if (here || n.id === S.selId) svg += shapeSvg(n.pin, "note-pin", "");
  }
  if (S.pin) svg += shapeSvg(S.pin, "cur-pin", "");
  if (S.drag) {
    const { a, b } = S.drag;
    svg += `<rect x="${Math.min(a.x, b.x) * 1000}" y="${Math.min(a.y, b.y) * 1000}" width="${Math.abs(b.x - a.x) * 1000}" height="${Math.abs(b.y - a.y) * 1000}" fill="rgba(255,77,77,.1)" stroke="#ff4d4d" stroke-dasharray="6 4" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  }
  overlay.innerHTML = svg;
  $("#pinState").textContent = S.frEdit ? frStateText() : S.pin ? (S.pin.w ? "Box drawn" : "Spot pinned") : "No pin";
  $("#pinState").classList.toggle("has", !!(S.pin || S.frEdit));
}

// ---------- framing view ----------
// The companion shows every shot WHOLE in its true shape (16:9, open gate, vertical), centred on a grey canvas.
// The box is what the 9:16 frame takes in. The reviewer can move it (drag inside), resize it (drag a corner; it
// stays 9:16 and inside the picture) or centre it on a click. Boxes are kept in SOURCE-normalised coords, so the
// saved note converts straight back to the crop (tools/framing/crop.py from_rect).
async function loadFraming() {
  S.fr = null; $("#bFraming").hidden = true;
  try {
    const j = await api(`/api/framing?id=${encodeURIComponent(S.cur.id)}`);
    if (j.none) return;
    if (!j.canvasW) {   // v1 companion: 16:9 source filling the canvas, A-roll only
      j.canvasW = j.srcW; j.canvasH = j.srcH;
      for (const g of j.segments) Object.assign(g, { pic: g.kind === "aroll" ? { x: 0, y: 0, w: 1, h: 1 } : g.rect, editable: g.kind === "aroll",
        id: g.take, srcW: j.srcW, srcH: j.srcH, yanchor: j.yAnchor ?? 0.3, baseH: 1, rect: g.kind === "aroll" ? g.rect : { x: 0, y: 0, w: 1, h: 1 } });
    }
    S.fr = j; $("#bFraming").hidden = false;
  } catch {}
}
const frK = () => (S.fr ? (S.frTarget || S.fr.outAspect) * S.fr.canvasH / S.fr.canvasW : 0.31640625);   // canvas-normalised w = h * K keeps the target shape
const frTargetName = () => (!S.frTarget ? "9:16" : S.frTarget === 1 ? "1:1" : "16:9");
// the preview's 9:16 box turned into the chosen target shape (same centre and height, shrunk to fit the picture)
function fitTarget(g, r) {
  const A = S.frTarget; if (!A || !r) return r;
  const sw = g.srcW || S.fr.canvasW, sh = g.srcH || S.fr.canvasH;
  let h = r.h, w = (A * h * sh) / sw;
  if (w > 1) { w = 1; h = (w * sw) / (A * sh); }
  if (h > 1) { h = 1; w = (A * sh) / sw; }
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}
function frSeg(t) {
  if (!S.fr) return null;
  const f = frameOf(t);
  return S.fr.segments.find((g) => (g.f0 != null ? f >= g.f0 && f < g.f1 : t >= g.t0 && t < g.t1)) || S.fr.segments[S.fr.segments.length - 1];
}
function segRectAt(g, t) {   // the crop box at this frame (b-roll push-ins move it), in the target shape
  if (g.rects) return fitTarget(g, g.rects[clamp(frameOf(t) - g.f0, 0, g.rects.length - 1)]);
  return fitTarget(g, g.rect);
}
const toCanvas = (g, r) => ({ x: g.pic.x + r.x * g.pic.w, y: g.pic.y + r.y * g.pic.h, w: r.w * g.pic.w, h: r.h * g.pic.h });
const toSrc = (g, c) => ({ x: (c.x - g.pic.x) / g.pic.w, y: (c.y - g.pic.y) / g.pic.h, w: c.w / g.pic.w, h: c.h / g.pic.h });
function frNums(g, r) { return { cx: r.x + r.w / 2, fy: r.y + (g.yanchor ?? 0.3) * r.h, zoom: (g.baseH ?? 1) / r.h }; }
function frNote() {
  const g = S.frEdit.seg, r = S.frEdit.rect, o = S.frEdit.orig || g.rect;
  const push = g.rect && o ? g.rect.h / o.h : 1;   // b-roll push-in at this frame (1 = none)
  const nums = frNums(g, r);
  const all = $("#frAll") && $("#frAll").checked && g.kind === "aroll";
  return { kind: g.kind, id: g.id ?? null, take: g.take ?? null, src: g.src ?? null, srcW: g.srcW, srcH: g.srcH, srcIn: g.srcIn ?? null,
    yanchor: g.yanchor ?? 0.3, rect: r, orig: o, ...nums, origZoom: (g.baseH ?? 1) / o.h, push, shotZoom: nums.zoom / push,
    target: frTargetName(), ...(all ? { applyAll: true } : {}) };
}
function frStateText() {
  const g = S.frEdit.seg, o = S.frEdit.orig || g.rect;
  return `Framing box set${S.frTarget ? " (" + frTargetName() + ")" : ""} · ${Math.round(((g.baseH ?? 1) / o.h) * 100)}% → ${Math.round(frNums(g, S.frEdit.rect).zoom * 100)}%`;
}
function setFramingMode(on, frame) {
  if (!S.cur || (on && !S.fr)) return;
  const f = frame ?? curFrame(), playing = !video.paused, rate = video.playbackRate;
  S.frMode = on;
  $("#bFraming").classList.toggle("on", on); document.body.classList.toggle("framing", on);
  $("#frTarget").hidden = !on; if (!on) { $("#frGuides").innerHTML = ""; $("#frAllWrap").hidden = true; }
  $("#hint").textContent = on ? "Drag the box to move it · drag a corner to resize · click to centre it there" : "Click the picture to pin a spot · drag to draw a box";
  video.src = on ? `/api/framing-video?id=${encodeURIComponent(S.cur.id)}` : `/api/video?id=${encodeURIComponent(S.cur.id)}`;
  video.addEventListener("loadedmetadata", () => { fit(); video.playbackRate = rate; seekFrame(f); if (playing) video.play(); renderOverlay(); }, { once: true });
}
$("#bFraming").onclick = () => { if (!S.fr) return toast("No framing view for this video yet"); setFramingMode(!S.frMode); };

function frDown(e) {
  const g = frSeg(video.currentTime); if (!g) return;
  video.pause();
  if (!g.editable) return toast("This part has no wider picture to reframe");
  if (!S.frEdit || S.frEdit.seg !== g) S.frEdit = { rect: { ...segRectAt(g, video.currentTime) }, orig: { ...segRectAt(g, video.currentTime) }, seg: g };
  const p = toNorm(e), r = toCanvas(g, S.frEdit.rect), ov = overlay.getBoundingClientRect();
  const tx = 16 / ov.width, ty = 16 / ov.height;
  const cs = [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]];
  const ci = cs.findIndex(([x, y]) => Math.abs(p.x - x) <= tx && Math.abs(p.y - y) <= ty);
  if (ci >= 0) S.frDrag = { mode: "resize", ax: cs[3 - ci][0], ay: cs[3 - ci][1] };
  else if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) S.frDrag = { mode: "move", dx: p.x - r.x, dy: p.y - r.y };
  else S.frDrag = { mode: "move", dx: r.w / 2, dy: r.h / 2 };   // click outside: centre the box there
  overlay.setPointerCapture(e.pointerId);
  frMove(e);
}
function frMove(e) {
  const d = S.frDrag; if (!d || !S.frEdit) return;
  const g = S.frEdit.seg, P = g.pic, p = toNorm(e), K = frK(), o = toCanvas(g, S.frEdit.rect);
  let c;
  if (d.mode === "move") c = { ...o, x: clamp(p.x - d.dx, P.x, P.x + P.w - o.w), y: clamp(p.y - d.dy, P.y, P.y + P.h - o.h) };
  else {
    const sx = p.x >= d.ax ? 1 : -1, sy = p.y >= d.ay ? 1 : -1;
    const maxH = Math.min(sy > 0 ? P.y + P.h - d.ay : d.ay - P.y, (sx > 0 ? P.x + P.w - d.ax : d.ax - P.x) / K);
    const h = clamp(Math.max(Math.abs(p.y - d.ay), Math.abs(p.x - d.ax) / K), Math.min(0.15 * P.h, maxH), maxH), w = h * K;
    c = { x: sx > 0 ? d.ax : d.ax - w, y: sy > 0 ? d.ay : d.ay - h, w, h };
  }
  S.frEdit.rect = toSrc(g, c);
  renderOverlay();
}
function frUp() {
  if (!S.frDrag) return;
  S.frDrag = null;
  if (!S.editId && !S.inSet) S.inT = video.currentTime;
  if ($("#category").value === "General") $("#category").value = "Framing / zoom";
  renderComposerTimes(); renderOverlay(); $("#text").focus();
}
function rectSvg(r, stroke, width, dash) {
  return `<rect x="${r.x * 1000}" y="${r.y * 1000}" width="${r.w * 1000}" height="${r.h * 1000}" fill="none" stroke="${stroke}" stroke-width="${width}" ${dash ? `stroke-dasharray="${dash}"` : ""} vector-effect="non-scaling-stroke"/>`;
}
function renderFraming() {
  const t = video.currentTime, g = frSeg(t);
  const eg = S.frEdit ? S.frEdit.seg : g;                       // the shot the box belongs to
  const box = g && (S.frEdit && S.frEdit.seg === g ? toCanvas(g, S.frEdit.rect) : toCanvas(g, segRectAt(g, t)));
  let svg = "";
  if (box) {
    const X = box.x * 1000, Y = box.y * 1000, W = box.w * 1000, H = box.h * 1000;
    svg += `<path d="M0 0H1000V1000H0Z M${X} ${Y}h${W}v${H}h${-W}Z" fill="rgba(10,10,10,.72)" fill-rule="evenodd"/>`;
    for (const n of S.fb.notes || []) {   // saved framing notes that cover this frame (or the selected one)
      if (!n.framing || n.id === S.editId) continue;
      const end = n.end != null && n.end > n.time ? n.end : n.time + 1 / fpsNow();
      const ng = frSeg(n.time);
      if (ng === g && ((t >= n.time - 0.5 / fpsNow() && t < end + 0.5 / fpsNow()) || n.id === S.selId)) svg += rectSvg(toCanvas(ng, n.framing.rect), "#EAC237", 2, "8 6");
    }
    const editing = S.frEdit && S.frEdit.seg === g;
    if (editing) svg += rectSvg(toCanvas(g, S.frEdit.orig || g.rect), "rgba(255,255,255,.75)", 1.5, "6 5");
    svg += guidesSvg(box);
    svg += rectSvg(box, editing ? "#EAC237" : "#fff", editing ? 3 : 2);
    if (g.editable) {
      const ov = overlay.getBoundingClientRect(), hw = (9 / (ov.width || 1)) * 1000, hh = (9 / (ov.height || 1)) * 1000;
      for (const [x, y] of [[X, Y], [X + W, Y], [X, Y + H], [X + W, Y + H]])
        svg += `<rect x="${x - hw}" y="${y - hh}" width="${2 * hw}" height="${2 * hh}" fill="${editing ? "#EAC237" : "#fff"}" stroke="#111" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    }
    const lab = $("#frLabel"), who = g.kind === "broll" ? `b-roll ${g.id}` : g.kind === "aroll" ? `take ${g.id}` : "";
    lab.style.display = "block"; lab.style.left = box.x * 100 + "%"; lab.style.top = box.y * 100 + "%";
    lab.classList.toggle("edited", editing);
    lab.style.transform = box.y * (overlay.getBoundingClientRect().height || 0) < 28 ? "translate(6px, 6px)" : "";
    lab.textContent = !g.editable ? "Preview frame · no wider picture"
      : editing ? frStateText().replace("Framing box set · ", "Your framing · ")
      : `${frTargetName()} frame · ${Math.round(frNums(g, segRectAt(g, t)).zoom * 100)}%${who ? " · " + who : ""}`;
  } else { $("#frLabel").style.display = "none"; $("#frGuides").innerHTML = ""; }
  { const sg = S.frEdit ? S.frEdit.seg : frSeg(video.currentTime); $("#frAllWrap").hidden = !(sg && sg.kind === "aroll" && sg.editable); }
  overlay.innerHTML = svg;
  $("#pinState").textContent = S.frEdit ? frStateText() + (eg !== g ? ` (${eg.kind === "broll" ? "b-roll " + eg.id : "take " + eg.id})` : "") : "Framing view";
  $("#pinState").classList.toggle("has", !!S.frEdit);
}
// where subtitles and graphics sit inside the target frame (Settings → guides, fractions of the frame height)
function guidesSvg(box) {
  const G = (typeof Q !== "undefined" && Q.settings && Q.settings.guides && Q.settings.guides[frTargetName()]) || null;
  const lab = $("#frGuides");
  if (!G || store.get("cef-guides", "1") !== "1") { lab.innerHTML = ""; return ""; }
  let svg = "", html = "";
  for (const [k, name, col] of [["graphics", "Hook / CTA / graphics", "102,170,255"], ["subs", "Subtitles", "234,194,55"]]) {
    const b = G[k]; if (!b) continue;
    const y = box.y + b[0] * box.h, h = (b[1] - b[0]) * box.h;
    svg += `<rect x="${box.x * 1000}" y="${y * 1000}" width="${box.w * 1000}" height="${h * 1000}" fill="rgba(${col},.10)" stroke="rgba(${col},.85)" stroke-dasharray="5 4" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    html += `<div class="fr-guide" style="left:${box.x * 100}%;top:${y * 100}%;color:rgb(${col})">${name}</div>`;
  }
  lab.innerHTML = html;
  return svg;
}
$("#frTarget").onchange = (e) => { S.frTarget = Number(e.target.value) || null; S.frEdit = null; renderOverlay(); toast(`Framing for ${frTargetName()}`); };
function drawFramingSnapshot(g2d, cw, ch) {
  const g = S.frEdit.seg, r = toCanvas(g, S.frEdit.rect), o = toCanvas(g, S.frEdit.orig || g.rect);
  g2d.save(); g2d.fillStyle = "rgba(10,10,10,.72)"; g2d.beginPath(); g2d.rect(0, 0, cw, ch); g2d.rect(r.x * cw, r.y * ch, r.w * cw, r.h * ch); g2d.fill("evenodd");
  g2d.setLineDash([10, 8]); g2d.lineWidth = 2; g2d.strokeStyle = "rgba(255,255,255,.8)"; g2d.strokeRect(o.x * cw, o.y * ch, o.w * cw, o.h * ch);
  g2d.setLineDash([]); g2d.lineWidth = 4; g2d.strokeStyle = "#EAC237"; g2d.strokeRect(r.x * cw, r.y * ch, r.w * cw, r.h * ch); g2d.restore();
}

// ---------- composer ----------
function renderComposerTimes() {
  $("#inTc").textContent = tc(S.inT);
  $("#outTc").textContent = S.outT != null ? tc(S.outT) : "—";
  renderMarkers();
}
function resetComposer() {
  S.editId = null; S.pin = null; S.frEdit = null; S.outT = null; S.inSet = false; S.inT = video.currentTime || 0;
  $("#text").value = ""; $("#category").value = "General";
  $("#bSave").textContent = "Add note"; $("#editing").textContent = "";
  $("#composer").classList.remove("editing-mode");
  renderComposerTimes(); renderOverlay();
  if (window.Hooks) Hooks.emit("reset");
}
$("#bIn").onclick = () => { S.inT = video.currentTime; S.inSet = true; if (S.outT != null && S.outT <= S.inT) S.outT = null; renderComposerTimes(); };
$("#bOut").onclick = () => { const t = video.currentTime; if (t > S.inT) { S.outT = t; S.inSet = true; renderComposerTimes(); } else toast("End must be after the start"); };
$("#bClearRange").onclick = () => { S.outT = null; S.inSet = false; S.inT = video.currentTime; renderComposerTimes(); };
$("#bClearPin").onclick = () => { S.pin = null; S.frEdit = null; renderOverlay(); };
$("#bCancel").onclick = resetComposer;

function snapshot(pin) {
  try {
    const still = window.Still && Still.active() ? $("#still") : null;
    const sw = still ? still.naturalWidth : video.videoWidth, sh = still ? still.naturalHeight : video.videoHeight;
    const sc = still ? Math.min(1, 1600 / Math.max(sw, sh)) : 0.5, c = document.createElement("canvas");
    c.width = Math.round(sw * sc); c.height = Math.round(sh * sc);
    const g = c.getContext("2d");
    g.drawImage(still || video, 0, 0, c.width, c.height);
    if (S.frMode && S.frEdit) drawFramingSnapshot(g, c.width, c.height);
    else if (pin) {
      g.lineWidth = 5; g.strokeStyle = "#ff4d4d"; g.fillStyle = "rgba(255,77,77,.18)";
      if (pin.w) { g.fillRect(pin.x * c.width, pin.y * c.height, pin.w * c.width, pin.h * c.height); g.strokeRect(pin.x * c.width, pin.y * c.height, pin.w * c.width, pin.h * c.height); }
      else { g.beginPath(); g.arc(pin.x * c.width, pin.y * c.height, 22, 0, Math.PI * 2); g.fill(); g.stroke(); g.lineWidth = 2; g.strokeStyle = "#fff"; g.beginPath(); g.arc(pin.x * c.width, pin.y * c.height, 27, 0, Math.PI * 2); g.stroke(); }
    }
    return c.toDataURL("image/png");
  } catch { return null; }
}

$("#composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!S.cur) return toast("Pick a video first");
  const text = $("#text").value.trim();
  if (!text) { $("#text").focus(); return toast("Write the note first"); }
  if (window.beforeSave) await beforeSave();
  if (!S.editId && !S.inSet) S.inT = video.currentTime;   // no Start pressed: the note goes where the video is paused
  const existing = S.editId ? S.fb.notes.find((n) => n.id === S.editId) : null;
  const note = {
    id: S.editId || undefined, time: frameOf(S.inT) / fpsNow(), end: S.outT != null ? frameOf(S.outT) / fpsNow() : null, frame: frameOf(S.inT), text,
    category: $("#category").value, pin: S.pin, author: $("#author").value.trim() || "Reviewer",
  };
  if (S.frEdit) note.framing = frNote(); else if (S.editId) note.framing = null;
  if (window.noteAugment) noteAugment(note, existing);   // voice attachment, still / plan specifics …
  // snapshot is taken at the note's start frame
  let snap = null;
  if (Math.abs(video.currentTime - S.inT) > 0.5 / fpsNow()) {
    video.currentTime = timeOfFrame(frameOf(S.inT));
    await new Promise((r) => video.addEventListener("seeked", r, { once: true }));
  }
  snap = snapshot(S.pin);
  try {
    S.fb = await api("/api/notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: S.cur.id, fps: fpsNow(), note, snapshot: snap }) });
    toast(existing ? "Note updated" : "Note added");
    resetComposer(); renderNotes(); renderMarkers(); refreshLibraryCounts();
  } catch (err) { toast("Save failed: " + err.message); }
});

// ---------- notes list ----------
function renderNotes() {
  const all = S.fb.notes || [];
  const list = all.filter((n) => S.filter === "all" || (S.filter === "resolved" ? n.status === "resolved" : n.status !== "resolved"));
  const open = all.filter((n) => n.status !== "resolved").length;
  $("#noteCount").textContent = all.length ? `· ${open} open / ${all.length}` : "";
  $("#noteList").innerHTML = list.length ? list.map((n) => {
    const range = n.still ? "still" : n.row != null ? `plan row ${n.row + 1}` : n.end != null && n.end > n.time ? `${tc(n.time)} → ${tc(n.end)}` : tc(n.time);
    return `<div class="note ${n.status === "resolved" ? "resolved" : ""} ${S.selId === n.id ? "sel" : ""}" data-id="${n.id}">
      <div class="note-top"><span class="chip">${range}</span><span class="cat">${esc(n.category || "General")}</span>${n.pin ? `<span class="pinIcon" title="Has a pin">● ${n.pin.w ? "box" : "pin"}</span>` : ""}${n.framing ? `<span class="pinIcon fr" title="Has a framing box">▭ framing</span>` : ""}<span class="nid">#${n.id}</span></div>
      <div class="note-text">${esc(n.text)}</div>
      <div class="note-meta">${esc(n.author || "")} · ${new Date(n.updated || n.created).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}${n.status === "resolved" ? " · resolved" : ""}</div>
      ${window.noteExtraHtml ? noteExtraHtml(n) : ""}
      ${n.reply ? `<div class="reply"><b>Claude:</b> ${esc(n.reply)}</div>` : ""}
      <div class="note-actions">
        <button data-act="edit">Edit</button>
        <button data-act="toggle">${n.status === "resolved" ? "Reopen" : "Resolve"}</button>
        <button data-act="del">Delete</button>
      </div>
    </div>`;
  }).join("") : `<div class="none">${S.cur ? (S.filter === "open" ? "No open notes. Click the picture or press N to add one." : "Nothing here.") : "Open a video to see its notes."}</div>`;
  Hooks.emit("notes-rendered", S.fb);
}
$("#filter").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  S.filter = b.dataset.f; document.querySelectorAll("#filter button").forEach((x) => x.classList.toggle("on", x === b)); renderNotes();
});
$("#noteList").addEventListener("click", async (e) => {
  const card = e.target.closest(".note"); if (!card) return;
  const id = Number(card.dataset.id), n = S.fb.notes.find((x) => x.id === id);
  const act = e.target.closest("button")?.dataset.act;
  if (act === "edit") {
    S.editId = id; S.selId = id; S.inT = n.time; S.outT = n.end ?? null; S.pin = n.pin || null;
    S.frEdit = n.framing && S.fr ? { rect: { ...n.framing.rect }, orig: n.framing.orig ? { ...n.framing.orig } : null, seg: frSeg(n.time) } : null;
    if (n.framing && S.fr && !S.frMode) setFramingMode(true);
    $("#text").value = n.text; $("#category").value = n.category || "General";
    $("#bSave").textContent = "Save changes"; $("#editing").textContent = `Editing note #${id}`;
    $("#composer").classList.add("editing-mode");
    seekFrame(frameOf(n.time)); renderComposerTimes(); renderNotes(); $("#text").focus();
  } else if (act === "toggle") {
    S.fb = await api("/api/notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: S.cur.id, note: { id, status: n.status === "resolved" ? "open" : "resolved" } }) });
    renderNotes(); renderMarkers(); refreshLibraryCounts();
  } else if (act === "del") {
    if (!confirm(`Delete note #${id}?`)) return;
    S.fb = await api(`/api/notes?id=${encodeURIComponent(S.cur.id)}&note=${id}`, { method: "DELETE" });
    if (S.editId === id) resetComposer();
    renderNotes(); renderMarkers(); refreshLibraryCounts();
  } else selectNote(id);
});
function selectNote(id) {
  const n = S.fb.notes.find((x) => x.id === id); if (!n) return;
  if (n.framing && S.fr && !S.frMode) setFramingMode(true, frameOf(n.time));
  S.selId = id; if (!(window.Still && Still.active()) && !(window.PlanView && PlanView.active())) seekFrame(frameOf(n.time)); renderNotes(); renderMarkers(); renderOverlay();
  Hooks.emit("select", n);
  document.querySelector(`.note[data-id="${id}"]`)?.scrollIntoView({ block: "nearest" });
}
async function refreshLibraryCounts() { try { await loadLibrary(); } catch {} }

// pick up replies / status changes Claude writes to disk
setInterval(async () => {
  if (!S.cur || document.activeElement === $("#text") || S.editId) return;
  try {
    const fb = await api(`/api/feedback?id=${encodeURIComponent(S.cur.id)}`);
    if (JSON.stringify(fb.notes) !== JSON.stringify(S.fb.notes)) { S.fb = fb; renderNotes(); renderMarkers(); renderOverlay(); Hooks.emit("feedback", fb); }
  } catch {}
}, 5000);

// ---------- keyboard ----------
document.addEventListener("keydown", (e) => {
  const typing = ["TEXTAREA", "INPUT", "SELECT"].includes(document.activeElement.tagName);
  if (typing) {
    // Enter in the note box adds the note; Shift+Enter makes a new line (user 2026-12-04)
    const noteBox = document.activeElement.id === "text";
    if (e.key === "Enter" && !e.isComposing && ((e.metaKey || e.ctrlKey) || (noteBox && !e.shiftKey))) { e.preventDefault(); $("#composer").requestSubmit(); }
    if (e.key === "Escape") document.activeElement.blur();
    return;
  }
  if (window.keyHooks && keyHooks.some((h) => h(e))) return;   // feature files (A/B, quick notes, voice …)
  if (!S.cur) return;
  const k = e.key;
  if (k === " ") { e.preventDefault(); togglePlay(); }
  else if (k === "ArrowLeft") { e.preventDefault(); step(e.shiftKey ? -fpsNow() : -1); }
  else if (k === "ArrowRight") { e.preventDefault(); step(e.shiftKey ? fpsNow() : 1); }
  else if (k === ",") step(-1);
  else if (k === ".") step(1);
  else if (k === "Home") seekFrame(0);
  else if (k === "End") seekFrame(totalFrames() - 1);
  else if (k === "i" || k === "I") $("#bIn").click();
  else if (k === "o" || k === "O") $("#bOut").click();
  else if (k === "m" || k === "M") $("#bMute").click();
  else if (k === "f" || k === "F") $("#bFraming").click();
  else if (k === "n" || k === "N") { e.preventDefault(); video.pause(); if (!S.editId) { S.inT = video.currentTime; renderComposerTimes(); } $("#text").focus(); }
  else if (k === "Escape") { S.frEdit = null; S.pin = null; S.outT = null; S.selId = null; renderOverlay(); renderComposerTimes(); renderNotes(); }
});

// ---------- boot ----------
$("#author").value = store.get("cef-author", "");
$("#author").addEventListener("change", (e) => store.set("cef-author", e.target.value.trim()));
(async () => {
  await loadLibrary();
  const q = new URLSearchParams(location.search);
  if (q.get("v") && q.get("k") && window.openItem) openItem(q.get("v"), q.get("k"));
  else if (q.get("v")) openVideo(q.get("v"), q.get("f") ? Number(q.get("f")) : 0);
})();
