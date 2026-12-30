// Ao alterar qualquer arquivo do app, aumente a versão para os aparelhos atualizarem.
const CACHE = 'organizador-32';
const FILES = ['./', 'index.html', 'style.css', 'config.js', 'sync.js', 'app.js', 'extrato.js', 'agenda.js', 'deslizar.js', 'fonts/grenze.woff2', 'fonts/geologica.woff2', 'img/cavaleiro.webp', 'manifest.webmanifest', 'icons/marca-180.png', 'icons/marca-192.png', 'icons/marca-512.png'];
self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('organizador-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c =>
    (await c.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' && await c.match('index.html')) || fetch(e.request)));
});
