/* public/app-sw.js — service worker for the /app/ LAN shell.
 *
 * Scope is intentionally tiny: the whole point of /app/ is that it runs the
 * HOST's live data over the LAN — caching business data on the phone would
 * be actively wrong. This SW exists because Chrome/Android requires a fetch
 * handler before it offers "Install app"; it caches ONLY the page shell
 * (index.html + bridge.js) so the app frame still paints while the phone's
 * WiFi hiccups, and passes every /api/* and other request straight through.
 *
 * No manifest/static-asset cache: vite bundles are content-hashed, so any
 * precached asset list would rot on every rebuild.
 */
const SHELL = ['index.html', 'bridge.js'];
const SHELL_KEYS = ['/app/', '/app', '/app/index.html', '/app/bridge.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open('hbd-app-shell-v1')
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Never cache API calls — LAN data must always be live.
  if (url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request).catch(() => {
      // Offline: serve the shell for navigations inside /app/ only.
      if (SHELL_KEYS.includes(url.pathname)) return caches.match('/app/index.html');
      return Response.error();
    })
  );
});
