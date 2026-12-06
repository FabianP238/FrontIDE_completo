const CACHE_PREFIX = 'frontide-cache-';
const CACHE_NAME = `${CACHE_PREFIX}v2`;
const PRECACHE_URLS = [
  './',
  './index.html',
  './favicon.ico',
  './icon-192.png',
  './icon-512.png',
  './manifest.json',
  './css/tailwind.css'
];
const CDN_HOSTS = new Set(['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com']);

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin &&
    url.href.startsWith(self.registration.scope);
  if (!isSameOrigin && !CDN_HOSTS.has(url.hostname)) return;

  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok || response.type === 'opaque') {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    } catch (error) {
      const cached = await caches.match(request);
      if (cached) return cached;
      if (request.mode === 'navigate') {
        const indexUrl = new URL('index.html', self.registration.scope);
        const index = await caches.match(indexUrl);
        if (index) return index;
      }
      throw error;
    }
  })());
});
