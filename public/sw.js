// Minimal service worker so Brave/Chrome offer "Install". It caches nothing: every request goes to the local
// server as normal (video range requests included), so the app always shows live data.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
