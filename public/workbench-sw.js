/* 仅缓存训练工作台的公共资源。账号、邀请码、接口和其他应用不进入缓存。 */
const CACHE = 'achen-workbench-v4';
const SHELL = ['/workbench', '/workbench.css', '/workbench.js', '/studio-art.js', '/studio-life.js', '/studio-life.css', '/studio-equipment.js', '/manifest.webmanifest', '/achen.svg', '/workbench-icon.svg'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(k => k.startsWith('achen-workbench-') && k !== CACHE)
    .map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.search || !SHELL.includes(url.pathname)) return;
  event.respondWith(fetch(req).catch(() => caches.match(req, { cacheName: CACHE })));
});
