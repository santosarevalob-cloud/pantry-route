import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');

function createMockCacheStorage() {
  const store = new Map(); // cacheName -> Map(url -> Response)

  return {
    _store: store,
    async open(name) {
      if (!store.has(name)) store.set(name, new Map());
      const map = store.get(name);
      return {
        async add(req) {
          const url = typeof req === 'string' ? req : req.url;
          const res = await globalFetchForTest(req);
          if (!res.ok) throw new Error(`Failed to fetch ${url}`);
          map.set(url, res);
        },
        async match(req, opts = {}) {
          const rawUrl = typeof req === 'string' ? req : req.url;
          const target = opts.ignoreSearch ? rawUrl.split('?')[0] : rawUrl;
          for (const [k, res] of map.entries()) {
            const key = opts.ignoreSearch ? k.split('?')[0] : k;
            if (key === target) return res.clone();
          }
          return undefined;
        },
        async keys() {
          return Array.from(map.keys()).map((u) => new Request(u));
        },
      };
    },
    async keys() {
      return Array.from(store.keys());
    },
    async delete(name) {
      return store.delete(name);
    },
  };
}

let globalFetchForTest = null;

async function loadServiceWorkerInstance(swCode, { origin = 'https://example.github.io/pantry-route', cachesMock, fetchImpl }) {
  globalFetchForTest = fetchImpl;
  const listeners = new Map();

  const selfObj = {
    location: new URL(`${origin}/sw.js`),
    caches: cachesMock,
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };

  const context = {
    self: selfObj,
    caches: cachesMock,
    URL,
    Request,
    Response,
    fetch: fetchImpl,
    Promise,
  };
  vm.createContext(context);
  vm.runInContext(swCode, context);

  async function dispatchLifecycle(type) {
    const waiters = [];
    for (const fn of listeners.get(type) || []) {
      fn({
        waitUntil(p) {
          waiters.push(p);
        },
      });
    }
    await Promise.all(waiters);
  }

  async function dispatchFetch(url, { mode = 'same-origin', method = 'GET' } = {}) {
    let responsePromise = null;
    const req = new Request(url, { method });
    Object.defineProperty(req, 'mode', { value: mode });
    for (const fn of listeners.get('fetch') || []) {
      fn({
        request: req,
        respondWith(p) {
          responsePromise = p;
        },
      });
    }
    return responsePromise;
  }

  return { dispatchLifecycle, dispatchFetch };
}

test('sw.js caches all app files on install, serves them offline, and cleans old caches on update', async () => {
  const swCode = await fs.readFile(path.join(APP_ROOT, 'sw.js'), 'utf8');
  const cachesMock = createMockCacheStorage();

  // Seed an older cache version to simulate an earlier release
  const oldCache = await cachesMock.open('pantry-route-cache-v0.9.0');
  await oldCache.add('https://example.github.io/pantry-route/index.html').catch(() => {});
  cachesMock._store.get('pantry-route-cache-v0.9.0').set(
    'https://example.github.io/pantry-route/index.html',
    new Response('old v0.9.0')
  );

  let networkOnline = true;
  const fetchImpl = async (req) => {
    if (!networkOnline) throw new Error('Network offline');
    const url = new URL(typeof req === 'string' ? req : req.url);
    let rel = url.pathname.replace(/^\/pantry-route\//, '');
    if (rel === '' || rel === '/') rel = 'index.html';
    const fileBytes = await fs.readFile(path.join(APP_ROOT, rel));
    return new Response(fileBytes, { status: 200 });
  };

  // 1. Install and activate v1.0.0
  const swV1 = await loadServiceWorkerInstance(swCode, { cachesMock, fetchImpl });
  await swV1.dispatchLifecycle('install');
  await swV1.dispatchLifecycle('activate');

  const cacheNamesAfterV1 = await cachesMock.keys();
  assert.deepEqual(cacheNamesAfterV1, ['pantry-route-cache-v3.4.0']);

  const cachedUrls = Array.from(cachesMock._store.get('pantry-route-cache-v3.4.0').keys());
  assert.equal(cachedUrls.length, 58);

  // 2. Turn network completely OFF and request root, JS module, CSS, icon, milk photos, and deep navigation
  networkOnline = false;

  const rootRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/', { mode: 'navigate' });
  assert.equal(rootRes.status, 200);
  const rootHtml = await rootRes.text();
  assert.ok(rootHtml.includes('<title>Pantry Route</title>'));

  const jsRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/js/app.js');
  assert.equal(jsRes.status, 200);

  const cssRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/styles.css');
  assert.equal(cssRes.status, 200);

  const iconRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/icons/apple-touch-icon.png');
  assert.equal(iconRes.status, 200);

  const milkPhotoRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/icons/milks/whole.png');
  assert.equal(milkPhotoRes.status, 200);

  const skimPhotoRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/icons/milks/skim.png');
  assert.equal(skimPhotoRes.status, 200);

  const cocoPhotoRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/icons/milks/coconut.png');
  assert.equal(cocoPhotoRes.status, 200);

  const snackPhotoRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/icons/snacks/beef-steak.png');
  assert.equal(snackPhotoRes.status, 200);

  const roldGoldRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/icons/snacks/rold-gold.png');
  assert.equal(roldGoldRes.status, 200);

  const flaviaRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/icons/pods/flavia-peets-french-roast.png');
  assert.equal(flaviaRes.status, 200);

  const cocoaRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/icons/pods/flavia-cocoa-bliss.png');
  assert.equal(cocoaRes.status, 200);

  const nespRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/icons/pods/nespresso-ristretto-intenso.png');
  assert.equal(nespRes.status, 200);

  // Deep subpath navigation falls back to cached index.html while offline
  const deepNavRes = await swV1.dispatchFetch('https://example.github.io/pantry-route/unknown-route', {
    mode: 'navigate',
  });
  assert.equal(deepNavRes.status, 200);
  assert.ok((await deepNavRes.text()).includes('Pantry Route'));

  // 3. Publish an update (v3.4.0 -> v3.4.1) online: new cache replaces old cache cleanly
  networkOnline = true;
  const swCodeV2 = swCode.replace("const APP_VERSION = '3.4.0';", "const APP_VERSION = '3.4.1';");
  const swV2 = await loadServiceWorkerInstance(swCodeV2, { cachesMock, fetchImpl });
  await swV2.dispatchLifecycle('install');
  await swV2.dispatchLifecycle('activate');

  assert.deepEqual(await cachesMock.keys(), ['pantry-route-cache-v3.4.1']);
  assert.equal(cachesMock._store.get('pantry-route-cache-v3.4.1').size, 58);
});
