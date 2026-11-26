// 오프라인 동작용 서비스 워커. 파일 목록을 바꾸면 VERSION을 올린다.
const VERSION = 'pilates-v1';
const FILES = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/model.js',
  './js/store.js',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// 캐시된 화면을 바로 보여주고, 온라인이면 뒤에서 새 버전을 받아 다음 실행 때 반영한다.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(VERSION).then(async (cache) => {
    const hit = await cache.match(request, { ignoreSearch: true });
    const fresh = fetch(request)
      .then((res) => {
        if (res.ok) cache.put(request, res.clone());
        return res;
      })
      .catch(() => hit);
    if (hit) {
      event.waitUntil(fresh);
      return hit;
    }
    return fresh;
  }));
});
