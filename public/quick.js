// Phase 2: quick notes on the number keys, hold-V voice notes, settings dialog.
"use strict";
const Q = { settings: null, rec: null, chunks: [], recording: false, pendingVoice: null };
async function loadSettings() { try { Q.settings = await api("/api/settings"); } catch { Q.settings = { quickNotes: [] }; } renderQuick(); }
function renderQuick() {
  const list = (Q.settings && Q.settings.quickNotes) || [];
  $("#quick").innerHTML = list.map((q, i) => `<button type="button" data-q="${i}" title="Save &quot;${esc(q.label)}&quot; (${esc(q.category)}) at the playhead · key ${i + 1}"><kbd>${i + 1}</kbd>${esc(q.label)}</button>`).join("") +
    `<button type="button" class="ghost qset" id="bSettings" title="Edit the quick notes (and other settings)">⚙</button>`;
}
// save a quick note straight away at the playhead (with the pin / box if one is drawn)
async function quickNote(i) {
  const q = Q.settings.quickNotes[i]; if (!q || !S.cur) return;
  if (window.Still && Still.active()) return Still.quick(q);
  video.pause();
  const t = video.currentTime;
  const extra = $("#text").value.trim();
  const note = { time: frameOf(t) / fpsNow(), end: null, frame: frameOf(t), text: q.label + (extra ? ` · ${extra}` : ""), category: q.category, pin: S.pin, author: $("#author").value.trim() || "Reviewer", quick: true };
  if (S.outT != null && S.inSet) { note.time = frameOf(S.inT) / fpsNow(); note.end = frameOf(S.outT) / fpsNow(); note.frame = frameOf(S.inT); }
  if (window.beforeSave) await beforeSave();
  try {
    S.fb = await api("/api/notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: S.cur.id, fps: fpsNow(), note, snapshot: snapshot(S.pin) }) });
    toast(`Quick note: ${q.label} @ ${tc(t)}`);
    resetComposer(); renderNotes(); renderMarkers(); refreshLibraryCounts();
  } catch (err) { toast("Save failed: " + err.message); }
}
$("#quick").addEventListener("click", (e) => {
  if (e.target.closest("#bSettings")) return openSettings();
  const b = e.target.closest("button[data-q]"); if (b) quickNote(Number(b.dataset.q));
});

// ---------- settings dialog ----------
const CATS = ["General", "Cut / pacing", "Framing / zoom", "B-roll", "Text / captions", "Graphics / animation", "Colour", "Music", "SFX", "Dialogue audio", "Transition"];
function openSettings() {
  const d = $("#settingsDlg"), list = Q.settings.quickNotes.slice();
  while (list.length < 9) list.push({ label: "", category: "General" });
  const tr = Q.settings.transcriber || {};
  d.innerHTML = `<h3>Settings</h3>
    <div class="muted" style="margin-bottom:8px">Quick notes: keys 1–9 save the note at the playhead with this category. Leave a label empty to remove it.</div>
    ${list.map((q, i) => `<div class="row"><kbd>${i + 1}</kbd><input data-l="${i}" value="${esc(q.label)}" placeholder="Label" maxlength="60"><select data-c="${i}">${CATS.map((c) => `<option ${c === q.category ? "selected" : ""}>${c}</option>`).join("")}</select></div>`).join("")}
    <div class="row" style="margin-top:10px"><span class="muted" style="flex:1">Contact sheet frames</span><input id="setSheetN" type="number" min="8" max="200" value="${Q.settings.sheetFrames || 48}" style="flex:0 0 80px"></div>
    <div class="muted" style="margin-top:10px">Voice notes (hold V): ${tr.ok ? `transcribed on this Mac with ${esc(tr.name)}` : "no transcriber found: recordings are attached to the note as audio"}.</div>
    <div class="end"><button type="button" class="ghost" id="setReset">Reset quick notes</button><button type="button" id="setCancel">Cancel</button><button type="button" class="primary" id="setSave">Save</button></div>`;
  d.showModal();
  d.querySelector("#setCancel").onclick = () => d.close();
  d.querySelector("#setReset").onclick = async () => { Q.settings = await api("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quickNotes: DEFAULT_QUICK }) }); renderQuick(); d.close(); toast("Quick notes reset"); };
  d.querySelector("#setSave").onclick = async () => {
    const qn = list.map((_, i) => ({ label: d.querySelector(`[data-l="${i}"]`).value.trim(), category: d.querySelector(`[data-c="${i}"]`).value })).filter((x) => x.label);
    try {
      const keep = Q.settings.transcriber;
      Q.settings = await api("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quickNotes: qn, sheetFrames: Number(d.querySelector("#setSheetN").value) }) });
      Q.settings.transcriber = keep;
      renderQuick(); d.close(); toast("Settings saved"); Hooks.emit("settings", Q.settings);
    } catch (err) { toast("Save failed: " + err.message); }
  };
}
const DEFAULT_QUICK = [["Trim tighter", "Cut / pacing"], ["Cut this", "Cut / pacing"], ["Caption typo", "Text / captions"], ["Swap B-roll", "B-roll"], ["Music down", "Music"], ["Move caption up", "Text / captions"], ["Wrong framing", "Framing / zoom"]].map(([label, category]) => ({ label, category }));

// ---------- hold V to talk ----------
async function startVoice() {
  if (Q.recording) return;
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast("This browser can't record audio");
  Q.recording = true;
  video.pause();
  if (!S.editId && !S.inSet) { S.inT = video.currentTime; renderComposerTimes(); }   // the note lands on the paused frame
  const rec = $("#rec"); rec.textContent = "● Recording · release V"; rec.className = "rec on";
  try {
    Q.stream ||= await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    if (!Q.recording) return;   // released while the permission prompt was up
    Q.chunks = [];
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
    Q.rec = new MediaRecorder(Q.stream, mime ? { mimeType: mime } : {});
    Q.rec.ondataavailable = (e) => e.data.size && Q.chunks.push(e.data);
    Q.rec.start(200);
    Q.startedAt = performance.now();
  } catch (err) { Q.recording = false; rec.className = "rec"; toast("Microphone blocked: allow it for localhost in the browser"); }
}
async function stopVoice() {
  if (!Q.recording) return;
  Q.recording = false;
  const rec = $("#rec");
  if (!Q.rec || Q.rec.state === "inactive") { rec.className = "rec"; return; }
  const short = performance.now() - (Q.startedAt || 0) < 400;
  await new Promise((r) => { Q.rec.onstop = r; Q.rec.stop(); });
  if (short) { rec.className = "rec"; return toast("Hold V while you speak"); }
  rec.textContent = "Transcribing…"; rec.className = "rec on busy";
  try {
    const blob = new Blob(Q.chunks, { type: Q.rec.mimeType || "audio/webm" });
    const dataUrl = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
    const j = await api("/api/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ audio: dataUrl }) });
    Q.pendingVoice = j.file;
    const box = $("#text");
    const said = j.text || "";
    box.value = (box.value.trim() ? box.value.trim() + " " : "") + (said || "(voice note)");
    box.focus(); box.setSelectionRange(box.value.length, box.value.length);
    toast(said ? "Voice note typed in: check it, then press Enter" : j.error === "no transcriber" ? "Recorded: saved as an audio attachment (no transcriber installed)" : "Recorded, but couldn't transcribe it: the audio is attached");
  } catch (err) { toast("Voice note failed: " + err.message); }
  rec.className = "rec";
}
window.keyHooks = window.keyHooks || [];
keyHooks.push((e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  if ((e.key === "v" || e.key === "V") && S.cur) { e.preventDefault(); if (!e.repeat) startVoice(); return true; }
  if (/^[1-9]$/.test(e.key) && S.cur && Q.settings && Q.settings.quickNotes[Number(e.key) - 1]) { e.preventDefault(); quickNote(Number(e.key) - 1); return true; }
  return false;
});
document.addEventListener("keyup", (e) => { if ((e.key === "v" || e.key === "V") && Q.recording) stopVoice(); });
window.addEventListener("blur", () => { if (Q.recording) stopVoice(); });

// voice attachment rides along with the note being written
window.noteAugment = (note, existing) => {
  if (Q.pendingVoice) note.voice = Q.pendingVoice;
  for (const f of window.noteAugmenters || []) f(note, existing);
};
Hooks.on("reset", () => { Q.pendingVoice = null; });
window.noteExtraFns = window.noteExtraFns || [];
noteExtraFns.push((n) => n.voice ? `<button type="button" class="voice-play" data-voice="${esc(n.voice)}" title="Play the voice note">▶ voice</button>` : "");
noteExtraFns.push((n) => n.quick ? `<span class="tag">quick</span>` : "");
document.addEventListener("click", (e) => {
  const b = e.target.closest(".voice-play"); if (!b) return;
  e.stopPropagation();
  Q.player ||= new Audio();
  if (Q.player.dataset && Q.player.dataset.v === b.dataset.voice && !Q.player.paused) { Q.player.pause(); return; }
  Q.player.src = `/api/voice/${encodeURIComponent(b.dataset.voice)}`; Q.player.dataset.v = b.dataset.voice; Q.player.play();
}, true);

loadSettings();
