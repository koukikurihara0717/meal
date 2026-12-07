// 食事ログ Service Worker（オフライン起動・更新）
// 同じGitHub Pagesの他アプリとぶつからないよう、キャッシュ名は必ず「ml-」で始め、消すのも「ml-」だけ
const VERSION = 'ml-v1.0.1';
const CORE = ['./', './index.html', './app.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('ml-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // GAS・フォントはそのまま
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return; // 他アプリの範囲には触らない
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const net = fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) cache.put(req, r.clone()); return r; });
    const cached = await cache.match(req, { ignoreSearch: true });
    if (!cached) return net.catch(() => cache.match('./index.html'));
    return Promise.race([net.catch(() => cached), new Promise(res => setTimeout(() => res(cached), 3000))]);
  })());
});
