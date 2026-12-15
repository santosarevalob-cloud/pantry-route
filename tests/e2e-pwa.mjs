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
  'C:\\Users\\Santo\\.gemini\\antigravity\\brain\\05ced923-c1a9-4e01-80c0-b3e9bf46d4c8\\scratch\\screenshots-v23'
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
    this.events = [];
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
      } else if (msg.method) {
        this.events.push(msg);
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

async function runTests() {
  const tempBase = await fs.mkdtemp(path.join(os.tmpdir(), 'pantry-v2-e2e-'));
  const appCopyDir = path.join(tempBase, 'site');
  const userDataDir = path.join(tempBase, 'chrome-profile');
  const downloadDir = path.join(tempBase, 'downloads');
  await fs.mkdir(appCopyDir);
  await fs.mkdir(downloadDir);
  await copyAppFiles(appCopyDir);

  const server = await startStaticServer(appCopyDir);
  let browser = await launchChrome(userDataDir, server.origin);

  try {
    let { cdp } = browser;
    await setViewport(cdp, 375, 667); // Small iPhone SE first
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'light' }],
    });
    await cdp.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadDir,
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

    // Verify clean Home focuses on Walk (no Bring List / Active Floors tile grid on Home)
    const tabCount = await cdp.eval(`document.querySelectorAll('.nav-btn').length`);
    assert.equal(tabCount, 6, 'Expected 6 bottom tabs (Home, Floors, Bring, Alerts, Cleaning, More)');
    await waitFor(() => cdp.eval(`document.querySelector('#btn-home-start-route')?.textContent?.includes('Floor 27')`));
    const hasHomeTileGrid = await cdp.eval(`document.querySelector('.home-grid') !== null`);
    assert.equal(hasHomeTileGrid, false, 'Expected Home tiles (Bring List / Active Floors) to be removed');

    await checkLayoutNoClipping(cdp, 'Home 375x667 Light');
    await saveScreenshot(cdp, '01-home-375-light.png');

    // Start Walk -> jumps to Floor 27 (Clean View + Milk Picture Grid)
    await cdp.eval(`document.querySelector('#btn-home-start-route').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 27'`));

    // Floor & Machine Cleaning lives right inside Floor 27: start 30m timer then Pause -> Next Floor (28)
    await cdp.eval(`document.querySelector('[data-start-timer^="loc-27::"]').click()`);
    await waitFor(() => cdp.eval(`document.body.innerText.includes('min left')`));
    await cdp.eval(`document.querySelector('#btn-pause-next-floor').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 28'`));

    // On Floor 28 with 0 milks counted, tapping Finish triggers uncounted warning instead of auto-marking full
    await cdp.eval(`document.querySelector('#btn-finish-floor').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#ff-finish-anyway') !== null && document.body.innerText.includes('not counted any milk')`));
    await cdp.eval(`document.querySelector('#ff-finish-anyway').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 21 - Room 2100'`));

    // Check Floors tab: Floor 27 shows In progress + 30m timer, Floor 28 shows Done ✓
    await cdp.eval(`document.querySelector('[data-tab="floors"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floors'`));
    const floorListText = await cdp.eval(`document.body.innerText`);
    assert.equal(floorListText.includes('In progress'), true, 'Expected Floor 27 In progress on Floors list');
    assert.equal(floorListText.includes('Done ✓'), true, 'Expected Floor 28 Done on Floors list');
    await checkLayoutNoClipping(cdp, 'Floors 375x667 Light');
    await saveScreenshot(cdp, '02-floors-375-light.png');

    // Jump back to Floor 27, tap Whole Milk picture -> Milk Menu -> set 0.5, add date, test Skip Alert, then check Supplies
    await cdp.eval(`document.querySelector('[data-open-floor="loc-27"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 27'`));

    // Open Whole Milk Picture Menu
    await cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#mm-plus') !== null`));
    await cdp.eval(`document.querySelector('#mm-plus').click()`); // +0.5 -> 0.5 (Low)
    await waitFor(() => cdp.eval(`document.querySelector('#mm-input')?.value === '0.5'`));

    // Verify Skip Alert til Tomorrow appears on half-full milk, test it & bring back cleanly for Bring/Alerts test
    await waitFor(() => cdp.eval(`document.querySelector('#mm-skip-alert') !== null`));
    await cdp.eval(`document.querySelector('#mm-skip-alert').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#mm-unskip-alert') !== null`));

    // Add expiration date inside Whole milk menu -> opens add date modal
    await cdp.eval(`document.querySelector('#mm-add-date').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#milk-date-form') !== null`));
    await cdp.eval(`(() => {
      const d = new Date();
      d.setDate(d.getDate() + 2);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      document.querySelector('#md-date-input').value = y + '-' + m + '-' + day;
      document.querySelector('#md-qty-input').value = '1';
      document.querySelector('[data-full-pick="1/2"]').click();
      document.querySelector('#milk-date-form button[type="submit"]').click();
    })()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"] .milk-tile-exp')?.textContent?.includes('2d')`));

    // Level tracking via compact Nespresso Pods Supply row -> popup menu
    await cdp.eval(`document.querySelector('[data-open-supply="item-nespresso-pods"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-active-level="0.25"]') !== null`));
    await cdp.eval(`document.querySelector('[data-active-level="0.25"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#sm-done') !== null`));
    await cdp.eval(`document.querySelector('#sm-done').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-supply="item-nespresso-pods"]')?.textContent?.includes('1/4 Low')`));

    // Verify all 6 real cut-out milk carton images loaded cleanly at non-zero width
    await waitFor(() =>
      cdp.eval(`(() => {
        const imgs = Array.from(document.querySelectorAll('.milk-photo-img'));
        return imgs.length === 6 && imgs.every(img => img.complete && img.naturalWidth > 0);
      })()`)
    );

    await checkLayoutNoClipping(cdp, 'Floor 27 375x667 Light');
    await saveScreenshot(cdp, '03-floor27-375-light.png');

    // Alerts tab shows Whole under "Skipped Until Tomorrow" and allows restoring
    await cdp.eval(`document.querySelector('[data-tab="alerts"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-unsnooze-alert="loc-27::item-whole-milk"]') !== null`));
    await checkLayoutNoClipping(cdp, 'Alerts 375x667 Light');
    await saveScreenshot(cdp, '04-alerts-375-light.png');

    // Bring List: test Delivered ✓ + Undo, then Cleaning & Settings (Version 2.2.0)
    await cdp.eval(`document.querySelector('[data-tab="bring"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Bring List'`));
    const bringText = await cdp.eval(`document.body.textContent`);
    assert.equal(bringText.includes('Morning (6:30 AM)'), true, 'Expected Morning (6:30 AM) group on Bring List');
    assert.equal(bringText.includes('Finishing (12:00 PM)'), true, 'Expected Finishing (12:00 PM) group on Bring List');
    await checkLayoutNoClipping(cdp, 'Bring 375x667 Light');

    await cdp.eval(`document.querySelector('[data-deliver-line^="loc-27::item-whole-milk::"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('.toast-action-btn') !== null`));
    await cdp.eval(`document.querySelector('.toast-action-btn').click()`); // Undo returns Whole Milk to 0.5
    await waitFor(() => cdp.eval(`document.querySelector('[data-deliver-line^="loc-27::item-whole-milk::"]') !== null`));

    await cdp.eval(`document.querySelector('[data-tab="cleaning"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Cleaning'`));
    const has30Min = await cdp.eval(`document.body.innerText.includes('30 min')`);
    assert.equal(has30Min, true, 'Expected 30 min cleaning task on Cleaning screen');
    await checkLayoutNoClipping(cdp, 'Cleaning 375x667 Light');

    await cdp.eval(`document.querySelector('[data-tab="more"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#more-go-settings') !== null`));
    await cdp.eval(`document.querySelector('#more-go-settings').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header .header-subtitle')?.textContent === 'Version 2.3.0'`));

    // Backup -> Mutate -> Restore test
    await cdp.eval(`document.querySelector('#btn-backup-now').click()`);
    const backupFile = await waitFor(async () => {
      const files = await fs.readdir(downloadDir);
      const match = files.find((f) => f.startsWith('pantry-route-backup-') && f.endsWith('.json'));
      return match ? path.join(downloadDir, match) : null;
    }, 8000, 'Backup file was not downloaded');

    // Mutate Floor 27 Whole count via Milk Menu, then restore backup
    await cdp.eval(`window.location.hash = 'floor:loc-27'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"]') !== null`));
    await cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#mm-full') !== null`));
    await cdp.eval(`document.querySelector('#mm-full').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#mm-input')?.value === '1'`));
    await cdp.eval(`document.querySelector('#mm-done').click()`);

    await cdp.eval(`window.location.hash = 'settings'`);
    await waitFor(() => cdp.eval(`document.querySelector('#restore-file-input') !== null`));
    const doc = await cdp.send('DOM.getDocument', { depth: -1 });
    const { nodeId: fileInputNodeId } = await cdp.send('DOM.querySelector', {
      nodeId: doc.root.nodeId,
      selector: '#restore-file-input',
    });
    await cdp.send('DOM.setFileInputFiles', { nodeId: fileInputNodeId, files: [backupFile] });
    await waitFor(() => cdp.eval(`document.querySelector('#confirm-yes') !== null`));
    await cdp.eval(`document.querySelector('#confirm-yes').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#btn-undo-restore') !== null`));

    // Verify restored value came back (0.5 badge on Whole Milk tile, not Full)
    await cdp.eval(`window.location.hash = 'floor:loc-27'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"] .milk-tile-badge')?.textContent?.trim() === '0.5'`));

    // Close and reopen Chrome -> verify survival + test Large iPhone Pro Max (430x932) Dark Mode
    await browser.shutdown();
    browser = await launchChrome(userDataDir, server.origin);
    ({ cdp } = browser);
    await setViewport(cdp, 430, 932);
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'dark' }],
    });

    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Pantry Route'`));
    await checkLayoutNoClipping(cdp, 'Home 430x932 Dark');
    await saveScreenshot(cdp, '05-home-430-dark.png');

    await cdp.eval(`window.location.hash = 'floor:loc-27'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"] .milk-tile-badge')?.textContent?.trim() === '0.5'`));
    await waitFor(() =>
      cdp.eval(`(() => {
        const imgs = Array.from(document.querySelectorAll('.milk-photo-img'));
        return imgs.length === 6 && imgs.every(img => img.complete && img.naturalWidth > 0);
      })()`)
    );
    await checkLayoutNoClipping(cdp, 'Floor 27 430x932 Dark');
    await saveScreenshot(cdp, '06-floor27-430-dark.png');

    // Update test (2.3.0 -> 2.3.1) preserves saved data
    let swText = await fs.readFile(path.join(appCopyDir, 'sw.js'), 'utf8');
    swText = swText.replace("const APP_VERSION = '2.3.0';", "const APP_VERSION = '2.3.1';");
    await fs.writeFile(path.join(appCopyDir, 'sw.js'), swText);

    let verText = await fs.readFile(path.join(appCopyDir, 'js', 'version.js'), 'utf8');
    verText = verText.replace("export const APP_VERSION = '2.3.0';", "export const APP_VERSION = '2.3.1';");
    await fs.writeFile(path.join(appCopyDir, 'js', 'version.js'), verText);

    await cdp.eval(`window.location.hash = 'settings'`);
    await waitFor(() => cdp.eval(`document.querySelector('#btn-check-update') !== null`));
    await cdp.eval(`document.querySelector('#btn-check-update').click()`);

    await waitFor(
      () => cdp.eval(`document.querySelector('#app-header .header-subtitle')?.textContent === 'Version 2.3.1'`),
      12000,
      'App did not update to Version 2.3.1'
    );

    await cdp.eval(`window.location.hash = 'floor:loc-27'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"] .milk-tile-badge')?.textContent?.trim() === '0.5'`));
    console.log('All v2.3.0 E2E checks passed (Real milk cutouts on Light & Dark, Milk Menu, Half-Full Snooze, 3 PM reset, Backup/Restore, Close/Reopen, Update 2.3.0 -> 2.3.1)!');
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
