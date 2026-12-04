// App shell: service worker (installable in Brave), server status line, shared event hooks.
"use strict";
// tiny event bus so the feature files can react to app.js without tangling it
window.Hooks = window.Hooks || { m: {}, on(k, f) { (this.m[k] ||= []).push(f); }, emit(k, ...a) { for (const f of this.m[k] || []) { try { f(...a); } catch (e) { console.error(k, e); } } } };

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

// ---------- server status line ----------
const SRV = { ok: null, started: null, version: "" };
function fmtUptime(s) { return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${(s / 3600).toFixed(1)} h` : `${Math.round(s / 86400)} days`; }
async function checkHealth() {
  const el = document.getElementById("srvStatus");
  try {
    const r = await fetch("/api/health", { cache: "no-store" });
    const j = await r.json();
    if (SRV.ok === false) { toast("Server is back"); window.loadLibrary && loadLibrary(); }
    if (SRV.started && SRV.started !== j.started) Hooks.emit("server-restart", j);
    Object.assign(SRV, { ok: true, started: j.started, version: j.version });
    el.className = "srv ok";
    el.querySelector("span").textContent = `Server running · up ${fmtUptime(j.uptime)}`;
    el.title = `Claude Edits Feedback server\npid ${j.pid} · port ${j.port}\nstarted ${new Date(j.started).toLocaleString()}\nversion ${j.version || "?"}`;
  } catch {
    SRV.ok = false;
    el.className = "srv down";
    el.querySelector("span").textContent = "Server offline · retrying";
    el.title = "Can't reach the server. It restarts on its own (launchd); or double-click Claude Edits Feedback.command.";
  }
}
checkHealth();
setInterval(checkHealth, 5000);
