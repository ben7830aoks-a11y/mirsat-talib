const CACHE_NAME = 'student-platform-pwa-v2';
const CORE_ASSETS = [
  './', './index.html', './manifest.json', './favicon.ico', './icon-192.png', './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;
  const isApi = url.pathname.includes('/api/') || url.pathname.endsWith('.json') && url.searchParams.has('auth');
  const hasAuth = request.headers.has('Authorization') || request.headers.has('Cookie');
  const isNavigation = request.mode === 'navigate';

  // Never cache API, authenticated, or explicitly private/no-store responses.
  if (!isSameOrigin || isApi || hasAuth) return;

  event.respondWith(fetch(request).then((response) => {
    const cacheControl = response.headers.get('Cache-Control') || '';
    if (response.status === 200 && !/no-store|private/i.test(cacheControl)) {
      const clone = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
    }
    return response;
  }).catch(() => caches.match(request).then((cached) => {
    if (cached) return cached;
    return isNavigation ? caches.match('./index.html') : Response.error();
  })));
});
