// Offline support for the Eden fishing app
const CACHE = 'eden-fish-v7';
const TILES = 'eden-tiles-v1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './vendor/leaflet.js', './vendor/leaflet.css', './report.json'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// the page asks, a few seconds after opening, whether a newer version arrived while it was opening
let FRESH = null;
self.addEventListener('message', e => {
  if (!e.data || e.data.type !== 'check' || !e.source) return;
  e.waitUntil((async () => {
    await FRESH; const m = await (await caches.open(CACHE)).match('./index.html'); if (!m) return;
    const id = ((await m.text()).match(/name="build" content="(\w+)"/) || [])[1];
    if (id && e.data.build && id !== e.data.build) e.source.postMessage({ type: 'updated' });
  })());
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(e.request).then(m => m || fetch(e.request).then(r => { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); return r; })));
    return;
  }
  if (u.hostname === 'server.arcgisonline.com') {
    // satellite tiles: keep the ones you've looked at so the map works with no signal
    e.respondWith(caches.open(TILES).then(c => c.match(e.request).then(m => m || fetch(e.request).then(r => {
      if (r.ok || r.type === 'opaque') { c.put(e.request, r.clone()); c.keys().then(ks => { if (ks.length > 600) ks.slice(0, ks.length - 600).forEach(k => c.delete(k)); }); }
      return r;
    }))));
    return;
  }
  if (u.origin !== location.origin) return;
  if (u.pathname.endsWith('/report.json')) {
    e.respondWith(fetch(e.request).then(r => { const cp = r.clone(); caches.open(CACHE).then(c => c.put('./report.json', cp)); return r; }).catch(() => caches.match('./report.json')));
    return;
  }
  if (e.request.mode === 'navigate') {
    // open instantly from the phone, then fetch the newest version in the background and tell the page if it changed
    e.respondWith((async () => {
      const c = await caches.open(CACHE), old = await c.match('./index.html');
      const fresh = fetch(e.request).then(async r => {
        if (!r.ok) return r;
        const cp = r.clone(); await c.put('./index.html', cp);
        return r;
      });
      if (!old) return fresh;
      FRESH = fresh.catch(() => {}); e.waitUntil(FRESH);
      return old;
    })());
    return;
  }
  e.respondWith(caches.match(e.request).then(m => m || fetch(e.request)));
});
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch (x) {}
  const title = String(d.title || 'Eden Fishing').slice(0, 120);
  e.waitUntil(self.registration.showNotification(title, { body: String(d.body || '').slice(0, 300), icon: 'icon-192.png', badge: 'badge-96.png', tag: String(d.tag || 'eden').slice(0, 60), renotify: true, vibrate: [120, 60, 120], data: { url: /^#[a-z]+$/.test(d.url || '') ? d.url : '#today' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const hash = (e.notification.data && e.notification.data.url) || '#today';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cl => {
    for (const c of cl) if ('focus' in c) { c.postMessage({ type: 'open', hash }); return c.focus(); }
    return self.clients.openWindow('./index.html' + hash);
  }));
});
