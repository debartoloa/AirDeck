/**
 * AirDeck Service Worker (Network-First with Full Offline App Shell Precache).
 * Version-locked CACHE_NAME keeps assets fresh across releases while allowing 100% offline boot.
 */
const CACHE_NAME = 'airdeck-v0.10.0';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css?v=0.10.0',
  './js/config.js?v=0.10.0',
  './js/storage.js?v=0.10.0',
  './js/fsm.js?v=0.10.0',
  './js/wakeLock.js?v=0.10.0',
  './js/offlinePeer.js?v=0.10.0',
  './js/connection.js?v=0.10.0',
  './js/transfer.js?v=0.10.0',
  './js/screen.js?v=0.10.0',
  './js/ui.js?v=0.10.0',
  './js/app.js?v=0.10.0',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png'
];

// Best-effort precache for CDN dependencies so QR generation works even when 100% offline
const OPTIONAL_CDN_ASSETS = [
  'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js',
  'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js'
];

const CACHEABLE_CDN_HOSTS = new Set([
  'cdn.jsdelivr.net'
]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(PRECACHE_ASSETS);
        await Promise.allSettled(
          OPTIONAL_CDN_ASSETS.map((url) => cache.add(url))
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const isSameOrigin = url.origin === self.location.origin;
  const isAllowedCdn = CACHEABLE_CDN_HOSTS.has(url.hostname) && (
    url.pathname.includes('/peerjs@') || url.pathname.includes('/qrcode-generator@')
  );

  // Never intercept signaling / API / external requests
  if (!isSameOrigin && !isAllowedCdn) return;
  if (url.pathname.includes('/peerjs/')) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok && (response.type === 'basic' || response.type === 'cors')) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => {
        if (cached) return cached;
        if (request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
      }))
  );
});
