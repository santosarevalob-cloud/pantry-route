/*
 * Pantry Route Offline Cache (Service Worker)
 *
 * When publishing an update:
 * 1. Change APP_VERSION below (for example '1.0.0' -> '1.0.1').
 * 2. Also change APP_VERSION in js/version.js to match.
 *
 * Updating the cache only refreshes the app's screens and code.
 * Saved counts, expiration dates, floors, items, cleaning logs,
 * and contacts are stored separately in IndexedDB/localStorage and
 * are NEVER deleted by an update.
 */

const APP_VERSION = '3.4.0';
const CACHE_PREFIX = 'pantry-route-cache-';
const CACHE_NAME = `${CACHE_PREFIX}v${APP_VERSION}`;

const APP_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles.css',
  './icons/icon.svg',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/milks/whole.png',
  './icons/milks/2pct.png',
  './icons/milks/skim.png',
  './icons/milks/oat.png',
  './icons/milks/almond.png',
  './icons/milks/soy.png',
  './icons/milks/coconut.png',
  './icons/milks/half.png',
  './icons/snacks/beef-steak.png',
  './icons/snacks/blue-almond.png',
  './icons/snacks/belvita.png',
  './icons/snacks/pistachios.png',
  './icons/snacks/nutri-grain.png',
  './icons/snacks/kind.png',
  './icons/snacks/thats-it.png',
  './icons/snacks/skinnypop.png',
  './icons/snacks/hippeas.png',
  './icons/snacks/rold-gold.png',
  './icons/pods/flavia-peets-french-roast.png',
  './icons/pods/flavia-alterra-colombia.png',
  './icons/pods/flavia-starbucks-veranda.png',
  './icons/pods/flavia-alterra-french-vanilla.png',
  './icons/pods/flavia-lavazza-decaf.png',
  './icons/pods/flavia-lavazza-mocha-latte.png',
  './icons/pods/flavia-bright-chai-spice.png',
  './icons/pods/flavia-bright-lemon.png',
  './icons/pods/flavia-bright-english-breakfast.png',
  './icons/pods/flavia-cocoa-bliss.png',
  './icons/pods/nespresso-forte.png',
  './icons/pods/nespresso-brazil.png',
  './icons/pods/nespresso-finezzo.png',
  './icons/pods/nespresso-indonesia.png',
  './icons/pods/nespresso-vanilio.png',
  './icons/pods/nespresso-ristretto-intenso.png',
  './icons/pods/nespresso-decaffeinato.png',
  './icons/pods/nespresso-leggero.png',
  './icons/pods/nespresso-ristretto.png',
  './icons/pods/nespresso-caramelo.png',
  './icons/pods/nespresso-colombia.png',
  './icons/pods/nespresso-guatemala.png',
  './js/version.js',
  './js/dates.js',
  './js/seed-data.js',
  './js/logic.js',
  './js/storage.js',
  './js/milk-art.js',
  './js/ui-helpers.js',
  './js/screens-route.js',
  './js/screens-manage.js',
  './js/app.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        APP_ASSETS.map((assetPath) => {
          const fullUrl = new URL(assetPath, self.location.href).href;
          return cache.add(new Request(fullUrl, { cache: 'reload' }));
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const existingNames = await caches.keys();
      await Promise.all(
        existingNames
          .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
          .map((oldName) => caches.delete(oldName))
      );
      await self.clients.claim();
    })()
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

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request, { ignoreSearch: true, ignoreVary: true });
      if (cached) {
        return cached;
      }

      try {
        return await fetch(request);
      } catch {
        if (request.mode === 'navigate') {
          const indexUrl = new URL('./index.html', self.location.href).href;
          const fallback = await cache.match(indexUrl, { ignoreVary: true });
          if (fallback) return fallback;
        }
        return new Response('Offline', {
          status: 503,
          statusText: 'Offline',
          headers: { 'Content-Type': 'text/plain' },
        });
      }
    })()
  );
});
