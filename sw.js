const CACHE = 'duel-lp-v1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'vendor/alpine.min.js',
  'manifest.webmanifest', 'icons/icon.svg', 'assets/sfx.mp3'];

self.addEventListener('install', (e) => {
  // addAll falla si falta sfx.mp3; se cachea cada archivo por separado.
  e.waitUntil(caches.open(CACHE).then((c) =>
    Promise.all(FILES.map((f) => c.add(f).catch(() => {})))));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) =>
    Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
});
self.addEventListener('fetch', (e) => {
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
});
