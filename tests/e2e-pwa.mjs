import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const CHROME_PATH = process.env.TEST_BROWSER || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SCREENSHOT_DIR = path.resolve(
  'C:\\Users\\Santo\\.gemini\\antigravity\\brain\\05ced923-c1a9-4e01-80c0-b3e9bf46d4c8\\scratch\\screenshots-v321'
);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function startStaticServer(rootDir) {
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    let relPath = decodeURIComponent(reqUrl.pathname);
    if (relPath === '/') relPath = '/index.html';
    const filePath = path.resolve(rootDir, '.' + relPath);
    if (!filePath.startsWith(rootDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    try {
      const data = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        port,
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
  }
  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(msg.error.message));
          else entry.resolve(msg.result);
        }
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `Browser JS Error: ${res.exceptionDetails.text || ''} ${
          res.exceptionDetails.exception?.description || ''
        }`
      );
    }
    return res.result?.value;
  }
  close() {
    this.ws.close();
  }
}

async function launchChrome(userDataDir, startUrl) {
  const proc = spawn(
    CHROME_PATH,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${userDataDir}`,
      '--remote-debugging-port=0',
      '--window-size=390,844',
      startUrl,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const wsDebuggerUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for Chrome DevTools: ${stderr}`)), 15000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}): ${stderr}`));
    });
  });
  const port = new URL(wsDebuggerUrl).port;
  let pageTarget = null;
  for (let i = 0; i < 30; i++) {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    pageTarget = targets.find((t) => t.type === 'page');
    if (pageTarget) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.ok(pageTarget, 'Expected a Chrome page target');
  const cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('DOM.enable');
  await cdp.send('Network.enable');
  return {
    proc,
    cdp,
    async shutdown() {
      try {
        await cdp.send('Browser.close');
      } catch {
        proc.kill();
      }
      cdp.close();
      await Promise.race([
        new Promise((r) => proc.once('exit', r)),
        new Promise((r) => setTimeout(() => { proc.kill(); r(); }, 3000)),
      ]);
    },
  };
}

async function waitFor(fn, timeoutMs = 8000, msg = 'Condition timed out') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(msg);
}

async function setViewport(cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 3,
    mobile: true,
    hasTouch: true,
  });
}

async function saveScreenshot(cdp, name) {
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const outPath = path.join(SCREENSHOT_DIR, name);
  await fs.writeFile(outPath, Buffer.from(data, 'base64'));
  return outPath;
}

async function copyAppFiles(destDir) {
  const entries = ['index.html', 'manifest.webmanifest', 'sw.js', 'styles.css', 'icons', 'js'];
  for (const name of entries) {
    await fs.cp(path.join(APP_ROOT, name), path.join(destDir, name), { recursive: true });
  }
}

async function checkLayoutNoClipping(cdp, label) {
  const check = await cdp.eval(`(() => {
    const overflow = document.documentElement.scrollWidth > window.innerWidth;
    const clippedNav = Array.from(document.querySelectorAll('.nav-btn')).filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.innerText);
    const smallInputs = Array.from(document.querySelectorAll('input, select, textarea')).filter(el => parseFloat(getComputedStyle(el).fontSize) < 16).length;
    return { overflow, clippedNav, smallInputs };
  })()`);
  assert.equal(check.overflow, false, `Horizontal overflow at ${label}`);
  assert.deepEqual(check.clippedNav, [], `Nav text clipped at ${label}: ${check.clippedNav}`);
  assert.equal(check.smallInputs, 0, `Input < 16px at ${label}`);
}

async function runQuickDock(cdp, text) {
  await cdp.eval(`(() => {
    const inp = document.querySelector('#quick-dock-input');
    inp.value = ${JSON.stringify(text)};
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#quick-dock-form').requestSubmit();
  })()`);
}

async function simulateHorizontalSwipe(cdp, startX, endX, y = 260) {
  await cdp.eval(`(() => {
    const el = document.querySelector('#app-main');
    const makeTouch = (x, yy) => new Touch({ identifier: 1, target: el, clientX: x, clientY: yy, pageX: x, pageY: yy });
    el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [makeTouch(${startX}, ${y})], targetTouches: [makeTouch(${startX}, ${y})], changedTouches: [makeTouch(${startX}, ${y})] }));
    const midX = Math.round((${startX} + ${endX}) / 2);
    el.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [makeTouch(midX, ${y})], targetTouches: [makeTouch(midX, ${y})], changedTouches: [makeTouch(midX, ${y})] }));
    el.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [makeTouch(${endX}, ${y})], targetTouches: [makeTouch(${endX}, ${y})], changedTouches: [makeTouch(${endX}, ${y})] }));
    el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [makeTouch(${endX}, ${y})] }));
  })()`);
}

async function runTests() {
  const tempBase = await fs.mkdtemp(path.join(os.tmpdir(), 'pantry-v32-e2e-'));
  const appCopyDir = path.join(tempBase, 'site');
  const userDataDir = path.join(tempBase, 'chrome-profile');
  await fs.mkdir(appCopyDir);
  await copyAppFiles(appCopyDir);

  const server = await startStaticServer(appCopyDir);
  let browser = await launchChrome(userDataDir, server.origin);

  try {
    let { cdp } = browser;
    await setViewport(cdp, 375, 667);
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'light' }],
    });

    await waitFor(
      () => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Pantry Route'`),
      8000,
      'App header did not load'
    );
    await waitFor(
      () =>
        cdp.eval(`(async () => {
          const reg = await navigator.serviceWorker.ready;
          return Boolean(reg && reg.active && navigator.serviceWorker.controller);
        })()`),
      10000,
      'Service worker did not activate'
    );

    // 0. With zero alerts on initial fresh load, filter card stays hidden cleanly
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="alert-filters"]') === null`), true);

    // 1. Seed rich alert scenario via Quick Log
    await runQuickDock(cdp, '2% milk 12/10 on floor 16'); // Expired
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Dec 10')`));
    await runQuickDock(cdp, 'splenda needed now on floor 27 front'); // Needed now
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Needed now')`));
    await runQuickDock(cdp, 'white sugar next run on floor 27 front'); // Needed next run
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Needed next run')`));
    await runQuickDock(cdp, 'oat milk out on floor 17'); // Out of milk (plum)
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('OUT')`));
    await runQuickDock(cdp, 'oat milk half full on floor 16'); // Low milk (oat!)
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Low')`));
    await runQuickDock(cdp, 'raw sugar can wait on floor 27 front'); // Can wait
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Can wait')`));
    await cdp.eval(`document.querySelector('#dock-dismiss-btn')?.click()`);

    // 2. Verify exact alert order & dynamic filters (only alerts on screen!)
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="alert-filters"]') !== null`), true);
    assert.equal(await cdp.eval(`document.body.innerText.includes('Reserve Low')`), false);
    const filterOptions = await cdp.eval(`({
      floors: Array.from(document.querySelectorAll('#alert-filter-floor option')).map(o => o.textContent),
      items: Array.from(document.querySelectorAll('#alert-filter-item option')).map(o => o.textContent),
      pills: Array.from(document.querySelectorAll('[data-alert-type]')).map(b => b.dataset.alertType),
    })`);
    assert.deepEqual(filterOptions.floors, ['All floors', 'Floor 27 - Front', 'Floor 17', 'Floor 16']);
    assert.equal(filterOptions.floors.includes('Floor 19'), false, 'Floor 19 has no alerts and must not appear');
    assert.equal(filterOptions.items.includes('Plates'), false, 'Plates has no alerts and must not appear');
    assert.deepEqual(filterOptions.items, ['All items', '2%', 'Silk Oat', 'White Sugar', 'Splenda', 'Raw Sugar']);
    assert.equal(filterOptions.pills.includes('soon'), false, 'Zero-count Soon pill should not appear');
    const sectionOrder = await cdp.eval(`Array.from(document.querySelectorAll('[data-alert-section]')).map(el => el.dataset.alertSection)`);
    assert.deepEqual(
      sectionOrder,
      ['Expired', 'Needed Now', 'Needed Next Run', 'Out of Milk', 'Low Milk', 'Can Wait']
    );
    await checkLayoutNoClipping(cdp, 'Home Alerts 375x667 Light');
    await saveScreenshot(cdp, '01-home-alerts-filters-375-light.png');

    // 3. Test Alert search (keeps focus!), floor dropdown, item dropdown, and type pills
    await cdp.eval(`(() => {
      const inp = document.querySelector('#alert-search-input');
      inp.focus();
      inp.value = 'oat';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const searchCheck = await cdp.eval(`({
      focused: document.activeElement?.id === 'alert-search-input',
      sections: Array.from(document.querySelectorAll('[data-alert-section]')).map(el => el.dataset.alertSection),
    })`);
    assert.equal(searchCheck.focused, true, 'Search input lost focus while typing!');
    assert.deepEqual(searchCheck.sections, ['Out of Milk', 'Low Milk']);

    await cdp.eval(`document.querySelector('#btn-clear-alert-filters').click()`);
    await cdp.eval(`(() => {
      const sel = document.querySelector('#alert-filter-floor');
      sel.value = 'loc-27';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    const floorFiltered = await cdp.eval(`Array.from(document.querySelectorAll('[data-alert-section]')).map(el => el.dataset.alertSection)`);
    assert.deepEqual(floorFiltered, ['Needed Now', 'Needed Next Run', 'Can Wait']);

    await cdp.eval(`document.querySelector('#btn-clear-alert-filters').click()`);
    await cdp.eval(`(() => {
      const sel = document.querySelector('#alert-filter-item');
      sel.value = 'item-2pct-milk';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    const itemFiltered = await cdp.eval(`Array.from(document.querySelectorAll('[data-alert-section]')).map(el => el.dataset.alertSection)`);
    assert.deepEqual(itemFiltered, ['Expired']);

    await cdp.eval(`document.querySelector('#btn-clear-alert-filters').click()`);
    await cdp.eval(`document.querySelector('[data-alert-type="now"]').click()`);
    assert.deepEqual(
      await cdp.eval(`Array.from(document.querySelectorAll('[data-alert-section]')).map(el => el.dataset.alertSection)`),
      ['Needed Now']
    );
    await cdp.eval(`document.querySelector('#btn-clear-alert-filters').click()`);

    // 4. Test Milk Menu has NO Reserve controls & mark Silk Oat FULLY OUT OF STOCK everywhere
    await cdp.eval(`document.querySelector('[data-jump-milk="loc-17::item-oat-milk"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#mm-toggle-fully-out') !== null`));
    assert.equal(await cdp.eval(`document.querySelector('#mm-res-minus') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('#modal-body').innerText.toLowerCase().includes('reserve')`), false);
    await cdp.eval(`document.querySelector('#mm-more-opts').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#item-opt-form') !== null`));
    assert.equal(await cdp.eval(`document.querySelector('#opt-reserve-on') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('#modal-body').innerText.toLowerCase().includes('reserve')`), false);
    await cdp.eval(`document.querySelector('#modal-root').click()`);

    // Open Oat Milk menu again & mark out of stock everywhere
    await cdp.eval(`document.querySelector('[data-open-milk="item-oat-milk"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#mm-toggle-fully-out') !== null`));
    await cdp.eval(`document.querySelector('#mm-toggle-fully-out').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#modal-body').innerText.includes('Fully out of stock everywhere')`));
    await cdp.eval(`document.querySelector('#mm-done').click()`);

    // Back Home -> Out of Milk & Low Milk removed from main alerts, collected at BOTTOM under Fully Out of Stock!
    await cdp.eval(`document.querySelector('[data-tab="home"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-fully-out-item="item-oat-milk"]') !== null`));
    assert.deepEqual(
      await cdp.eval(`Array.from(document.querySelectorAll('[data-alert-section]')).map(el => el.dataset.alertSection)`),
      ['Expired', 'Needed Now', 'Needed Next Run', 'Can Wait']
    );
    const fullyOutText = await cdp.eval(`document.querySelector('[data-fully-out-item="item-oat-milk"]').innerText`);
    assert.ok(fullyOutText.includes('Floor 17'));
    assert.ok(fullyOutText.includes('Floor 16'));
    await cdp.eval(`document.querySelector('[data-testid="fully-out-section"]').scrollIntoView({ block: 'center' })`);
    await new Promise((r) => setTimeout(r, 150));
    await saveScreenshot(cdp, '02-fully-out-bottom-375-light.png');

    // Bring page back to top and check Bring List & Settings have ZERO reserve controls
    await cdp.eval(`window.scrollTo(0, 0)`);
    await cdp.eval(`document.querySelector('[data-tab="bring"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="packing-card"]') !== null`));
    assert.equal(await cdp.eval(`document.body.innerText.toLowerCase().includes('friday reserve')`), false);
    assert.equal(await cdp.eval(`document.body.innerText.includes('Held back (fully out of stock): Silk Oat')`), true);
    await checkLayoutNoClipping(cdp, 'Bring 375x667 Light');

    await cdp.eval(`window.location.hash = 'settings'`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header .header-subtitle')?.textContent === 'Version 3.2.1'`));
    assert.equal(await cdp.eval(`document.querySelector('#toggle-always-reserve') === null`), true);
    assert.equal(await cdp.eval(`document.body.innerText.toLowerCase().includes('friday reserve')`), false);

    // 5. Verify Pods picture-tile grid on Floor 27 - Front (Nespresso) & Floor 21 - Room 2140 (Flavia)
    await cdp.eval(`window.location.hash = 'floor:loc-21-2140'`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 21 - Room 2140'`));
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="pods-grid-section"]') !== null`), true);
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="pods-grid-section"] .pod-placeholder-svg') !== null`), true);
    await cdp.eval(`document.querySelector('[data-testid="pods-grid-section"]').scrollIntoView({ block: 'center' })`);
    await new Promise((r) => setTimeout(r, 120));
    await saveScreenshot(cdp, '03-floor2140-pods-grid-375-light.png');

    // Mark Floor 27 - Front complete -> check green highlight on Floors list & green banner on Floor Detail!
    await cdp.eval(`window.location.hash = 'floor:loc-27'`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 27 - Front'`));
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="pods-grid-section"] .pod-placeholder-svg') !== null`), true);
    await cdp.eval(`document.querySelector('#btn-finish-floor').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#ff-finish-anyway') !== null || document.querySelector('#app-header h1')?.textContent === 'Floor 27 - Back'`));
    if (await cdp.eval(`document.querySelector('#ff-finish-anyway') !== null`)) {
      await cdp.eval(`document.querySelector('#ff-finish-anyway').click()`);
      await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 27 - Back'`));
    }

    // 6. Test swipe left (27-Back -> 28) and swipe right (28 -> 27-Back) + pager strip!
    await checkLayoutNoClipping(cdp, 'Floor 27 Back 375x667 Light');
    await saveScreenshot(cdp, '03-floor-pager-375-light.png');
    await simulateHorizontalSwipe(cdp, 310, 90, 260);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 28'`), 5000, 'Swipe left did not go to Floor 28');
    await simulateHorizontalSwipe(cdp, 70, 290, 260);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 27 - Back'`), 5000, 'Swipe right did not go back to Floor 27 - Back');
    await cdp.eval(`document.querySelector('#btn-prev-floor').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="floor-completed-banner"]') !== null`));

    // Verify Floors list highlights completed Floor 27 - Front green!
    await cdp.eval(`document.querySelector('[data-tab="floors"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-floor="loc-27"]') !== null`));
    const doneRowCheck = await cdp.eval(`(() => {
      const row = document.querySelector('[data-open-floor="loc-27"]');
      return {
        isDone: row.classList.contains('is-floor-done'),
        badge: row.querySelector('.stop-num-box')?.textContent?.trim(),
      };
    })()`);
    assert.equal(doneRowCheck.isDone, true, 'Completed floor row should have .is-floor-done');
    assert.equal(doneRowCheck.badge, '✓', 'Completed floor badge should show checkmark');
    await checkLayoutNoClipping(cdp, 'Floors Done 375x667 Light');
    await saveScreenshot(cdp, '04-floors-done-375-light.png');

    // 7. Reopen at 430x932 Dark Mode & inspect Home Alerts + Floors Done
    await browser.shutdown();
    browser = await launchChrome(userDataDir, server.origin);
    ({ cdp } = browser);
    await setViewport(cdp, 430, 932);
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'dark' }],
    });
    await waitFor(() => cdp.eval(`document.querySelector('.page-display-title')?.textContent === 'Alerts'`));
    await checkLayoutNoClipping(cdp, 'Home Alerts 430x932 Dark');
    await saveScreenshot(cdp, '05-home-alerts-430-dark.png');

    await cdp.eval(`document.querySelector('[data-tab="floors"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-floor="loc-27"].is-floor-done') !== null`));
    await checkLayoutNoClipping(cdp, 'Floors Done 430x932 Dark');
    await saveScreenshot(cdp, '06-floors-done-430-dark.png');

    // Restore Silk Oat back in stock from Home & confirm alerts return
    await cdp.eval(`document.querySelector('[data-tab="home"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-back-in-stock="item-oat-milk"]') !== null`));
    await cdp.eval(`document.querySelector('[data-back-in-stock="item-oat-milk"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-alert-section="Out of Milk"]') !== null`));
    await waitFor(() => cdp.eval(`document.querySelector('[data-alert-section="Low Milk"]') !== null`));

    // 8. Update check 3.2.1 -> 3.2.2 preserves data
    let swText = await fs.readFile(path.join(appCopyDir, 'sw.js'), 'utf8');
    swText = swText.replace("const APP_VERSION = '3.2.1';", "const APP_VERSION = '3.2.2';");
    await fs.writeFile(path.join(appCopyDir, 'sw.js'), swText);
    let verText = await fs.readFile(path.join(appCopyDir, 'js', 'version.js'), 'utf8');
    verText = verText.replace("export const APP_VERSION = '3.2.1';", "export const APP_VERSION = '3.2.2';");
    await fs.writeFile(path.join(appCopyDir, 'js', 'version.js'), verText);

    await cdp.eval(`window.location.hash = 'settings'`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header .header-subtitle')?.textContent === 'Version 3.2.1'`));
    await cdp.eval(`document.querySelector('#btn-check-update').click()`);
    await waitFor(
      () => cdp.eval(`document.querySelector('#app-header .header-subtitle')?.textContent === 'Version 3.2.2'`),
      12000,
      'App did not update to Version 3.2.2'
    );
    await cdp.eval(`document.querySelector('[data-tab="home"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-alert-section="Expired"]') !== null`));

    console.log('All v3.2.1 E2E checks passed (dynamic alert filters only show on-screen alerts, zero-count pills hidden, Pods picture grid ready, fully out of stock workflow, reserve removed, completed floor green highlight, swipe + pager, 3.2.1 -> 3.2.2 update)!');
  } finally {
    await browser.shutdown().catch(() => {});
    await server.close().catch(() => {});
    await fs.rm(tempBase, { recursive: true, force: true }).catch(() => {});
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
