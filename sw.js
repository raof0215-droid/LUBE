// 오프라인 동작용 서비스 워커.
// 앱 파일을 하나라도 바꿔서 배포할 때마다 VERSION을 올린다.
// 새 버전은 설치 단계에서 모든 파일을 한꺼번에 받아 두므로, 옛 파일과 새 파일이 섞이지 않는다.
const VERSION = 'pilates-v2';
const FILES = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/model.js',
  './js/store.js',
  './js/cooldown.js',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(VERSION)
      .then((cache) => cache.match(request, { ignoreSearch: true }))
      .then((hit) => hit || fetch(request)),
  );
});
