// Service worker: la app abre sin conexión y guarda los trozos de mapa ya vistos.
const SHELL = 'shell-v15', LIBS = 'libs-v1', TILES = 'tiles-v1', MAX_TILES = 3000;
const SHELL_FILES = ['./', 'index.html', 'style.css?v=15', 'app.js?v=15', 'comida.js?v=15', 'manifest.webmanifest', 'data/viaje.json', 'icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => ![SHELL, LIBS, TILES].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

async function trimTiles() {
  const c = await caches.open(TILES), keys = await c.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;

  // Archivos propios: primero la red (siempre la última versión), si no hay conexión, la copia
  if (url.origin === location.origin) {
    e.respondWith(fetch(req).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(SHELL).then(c => c.put(req, copy)); }
      return r;
    }).catch(() => caches.match(req, {ignoreSearch: url.pathname.endsWith('viaje.json')}).then(r => r || caches.match('index.html'))));
    return;
  }
  // Librerías con versión fija y fuentes: de la copia si existe
  if (/unpkg\.com|cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com/.test(url.host)) {
    e.respondWith(caches.open(LIBS).then(c => c.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }))));
    return;
  }
  // Mapa: usa la copia al momento y la actualiza por detrás
  if (url.host === 'tiles.openfreemap.org') {
    e.respondWith(caches.open(TILES).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(r => { if (r.ok) { c.put(req, r.clone()); trimTiles(); } return r; }).catch(() => hit);
      return hit || net;
    })));
  }
  // GitHub, rutas y búsquedas van siempre a la red
});
