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
  'C:\\Users\\Santo\\.gemini\\antigravity\\brain\\05ced923-c1a9-4e01-80c0-b3e9bf46d4c8\\scratch\\screenshots-v30'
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

async function runTests() {
  const tempBase = await fs.mkdtemp(path.join(os.tmpdir(), 'pantry-v3-e2e-'));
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
    await setViewport(cdp, 375, 667);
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

    // 1. Verify 5 tabs (NO Cleaning tab), NO inline Quick Log box on Home, floating dock visible
    const navLabels = await cdp.eval(`Array.from(document.querySelectorAll('.nav-btn span')).map(s => s.textContent)`);
    assert.deepEqual(navLabels, ['Home', 'Floors', 'Bring', 'Alerts', 'More'], 'Expected 5 bottom tabs without Cleaning');
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="quick-log-box"]') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="quick-log-dock"]') !== null`), true);
    assert.equal(await cdp.eval(`document.body.innerText.includes("Today’s route")`), true);
    await checkLayoutNoClipping(cdp, 'Home 375x667 Light');
    await saveScreenshot(cdp, '01-home-375-light.png');

    // 2. Floating Quick Log across screens: add old Oat Milk date on 17, then replace with June 17!
    await runQuickDock(cdp, 'oat milk 12/20 on floor 17');
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Dec 20')`));
    await runQuickDock(cdp, 'replaced oat milk June 17 on floor 17');
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Jun 17, 2027')`));

    // Verify Floor 17 Oat Milk has ONLY Jun 17, 2027 (old Dec 20 cleared!)
    await cdp.eval(`window.location.hash = 'floor:loc-17'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-milk="item-oat-milk"]')?.textContent?.includes('Full')`));
    await cdp.eval(`document.querySelector('[data-open-milk="item-oat-milk"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#modal-body')?.textContent?.includes('Jun 17, 2027')`));
    assert.equal(await cdp.eval(`document.querySelector('#modal-body')?.textContent?.includes('Dec 20')`), false);
    // Test clicking OUT (0) clears expiration date!
    await cdp.eval(`document.querySelector('#mm-out').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#modal-body')?.textContent?.includes('No expiration dates saved yet')`));
    await cdp.eval(`document.querySelector('#mm-done').click()`);

    // 3. Test Floor 27 - Front: NO cleaning card, NO 30m timer, NO inline quick log, Check all ✓ works, Fruit check exists
    await cdp.eval(`window.location.hash = 'floor:loc-27'`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 27 - Front'`));
    assert.equal(await cdp.eval(`document.querySelector('#floor-cleaning-section') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('#floor-quick-log-form') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('[data-fruit-check="loc-27"]') !== null`), true);
    assert.equal(await cdp.eval(`document.body.innerText.includes('30-min')`), false);

    // Check all on Sugar category via Floor button
    const checkAllCount = await cdp.eval(`document.querySelectorAll('.check-all-btn').length`);
    assert.ok(checkAllCount >= 3, 'Expected Check all ✓ buttons across floor categories');
    await cdp.eval(`document.querySelector('[data-check-all-label="Milks"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"] .milk-tile-badge')?.textContent?.includes('Full')`));
    await cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#mm-minus') !== null`));
    await cdp.eval(`document.querySelector('#mm-minus').click()`); // 0.5 Low
    await waitFor(() => cdp.eval(`document.querySelector('#mm-input')?.value === '0.5'`));
    await cdp.eval(`document.querySelector('#mm-add-date').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#md-photo-input') !== null`));
    await cdp.eval(`(() => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      document.querySelector('#md-date-input').value = (d.getMonth() + 1) + '/' + d.getDate();
      document.querySelector('#milk-date-form button[type="submit"]').click();
    })()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"] .milk-tile-exp.is-expired') !== null`));
    await checkLayoutNoClipping(cdp, 'Floor 27 375x667 Light');
    await saveScreenshot(cdp, '02-floor27-375-light.png');

    // Flag Splenda Needed now & Cups Can wait on Floor 27 for Alerts/Bring verification
    await runQuickDock(cdp, 'splenda needed now');
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Needed now')`));
    await runQuickDock(cdp, 'cups can wait');
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Can wait')`));
    await runQuickDock(cdp, 'lids next run');
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Needed next run')`));

    // Verify Floor 2130 Snacks photos + Check all
    await cdp.eval(`window.location.hash = 'floor:loc-21-2130'`);
    await waitFor(() =>
      cdp.eval(`(() => {
        const imgs = Array.from(document.querySelectorAll('.snack-photo-img'));
        return imgs.length === 10 && imgs.every(img => img.complete && img.naturalWidth > 0);
      })()`)
    );
    await checkLayoutNoClipping(cdp, 'Floor 2130 375x667 Light');
    await saveScreenshot(cdp, '03-floor2130-375-light.png');

    // 4. Alerts tab: verify exact hierarchy order + distinct plum color on Out of Milk + Priority change modal
    await cdp.eval(`document.querySelector('[data-tab="alerts"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-alert-section="Out of Milk"]') !== null`));
    const sectionOrder = await cdp.eval(`Array.from(document.querySelectorAll('[data-alert-section]')).map(el => el.dataset.alertSection)`);
    assert.deepEqual(
      sectionOrder.slice(0, 6),
      ['Expired', 'Needed Now', 'Out of Milk', 'Needed Next Run', 'Low Milk', 'Can Wait'],
      `Unexpected alert order: ${sectionOrder.join(', ')}`
    );
    const outBg = await cdp.eval(`getComputedStyle(document.querySelector('[data-alert-section="Out of Milk"] .list-row-btn')).borderLeftColor`);
    const nowBg = await cdp.eval(`getComputedStyle(document.querySelector('[data-alert-section="Needed Now"] .list-row-btn')).borderLeftColor`);
    assert.notEqual(outBg, nowBg, 'Out of milk must have a distinct color from Needed now');
    await checkLayoutNoClipping(cdp, 'Alerts 375x667 Light');
    await saveScreenshot(cdp, '04-alerts-375-light.png');

    // Change priority of Lids from Next run -> Needed now right inside Alerts
    await cdp.eval(`document.querySelector('[data-alert-section="Needed Next Run"] [data-change-priority]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-alert-prio="now"]') !== null`));
    await cdp.eval(`document.querySelector('[data-alert-prio="now"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-alert-section="Needed Now"]')?.textContent?.includes('Lids')`));

    // 5. Bring tab: verify Packing checklist defaults to Needed now + Next run ONLY, toggle chips pull in Out / Low / Wait
    await cdp.eval(`document.querySelector('[data-tab="bring"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="packing-card"]') !== null`));
    const defaultBringText = await cdp.eval(`document.querySelector('[data-testid="packing-card"]').textContent`);
    assert.equal(defaultBringText.includes('Splenda'), true);
    assert.equal(defaultBringText.includes('Lids'), true);
    assert.equal(defaultBringText.includes('Cups'), false, 'Can wait should be hidden until toggled on');
    assert.equal(defaultBringText.includes('Silk Oat'), false, 'Out of milk should be hidden until toggled on');
    await checkLayoutNoClipping(cdp, 'Bring 375x667 Light');
    await saveScreenshot(cdp, '05-bring-375-light.png');

    // Toggle Out of milk chip ON -> Silk Oat appears
    await cdp.eval(`document.querySelector('[data-bring-toggle="includeOut"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="packing-card"]').textContent.includes('Silk Oat')`));

    // 6. Floors tab screenshot & check
    await cdp.eval(`document.querySelector('[data-tab="floors"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floors'`));
    await checkLayoutNoClipping(cdp, 'Floors 375x667 Light');

    // 7. Settings version 3.0.0 + Backup & Restore + no weekly clean setting
    await cdp.eval(`window.location.hash = 'settings'`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header .header-subtitle')?.textContent === 'Version 3.0.0'`));
    assert.equal(await cdp.eval(`document.querySelector('#toggle-always-weekly') === null`), true);
    await cdp.eval(`document.querySelector('#btn-backup-now').click()`);
    const backupFile = await waitFor(async () => {
      const files = await fs.readdir(downloadDir);
      const match = files.find((f) => f.startsWith('pantry-route-backup-') && f.endsWith('.json'));
      return match ? path.join(downloadDir, match) : null;
    }, 8000, 'Backup file was not downloaded');

    // 8. Reopen at 430x932 Dark Mode & capture Home, Bring, Alerts, Floor 27 (matching user screenshots!)
    await browser.shutdown();
    browser = await launchChrome(userDataDir, server.origin);
    ({ cdp } = browser);
    await setViewport(cdp, 430, 932);
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'dark' }],
    });
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Pantry Route'`));
    await checkLayoutNoClipping(cdp, 'Home 430x932 Dark');
    await saveScreenshot(cdp, '06-home-430-dark.png');

    await cdp.eval(`document.querySelector('[data-tab="bring"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="packing-card"]') !== null`));
    await checkLayoutNoClipping(cdp, 'Bring 430x932 Dark');
    await saveScreenshot(cdp, '07-bring-430-dark.png');

    await cdp.eval(`document.querySelector('[data-tab="alerts"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-alert-section="Out of Milk"]') !== null`));
    await checkLayoutNoClipping(cdp, 'Alerts 430x932 Dark');
    await saveScreenshot(cdp, '08-alerts-430-dark.png');

    await cdp.eval(`window.location.hash = 'floor:loc-27'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"] .milk-tile-badge')?.textContent?.trim() === '0.5'`));
    await checkLayoutNoClipping(cdp, 'Floor 27 430x932 Dark');
    await saveScreenshot(cdp, '09-floor27-430-dark.png');

    // 9. Restore backup + update test (3.0.0 -> 3.0.1) preserves saved data
    await cdp.eval(`window.location.hash = 'settings'`);
    await waitFor(() => cdp.eval(`document.querySelector('#restore-file-input') !== null`));
    const doc = await cdp.send('DOM.getDocument', { depth: -1 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#restore-file-input' });
    await cdp.send('DOM.setFileInputFiles', { nodeId, files: [backupFile] });
    await waitFor(() => cdp.eval(`document.querySelector('#confirm-yes') !== null`));
    await cdp.eval(`document.querySelector('#confirm-yes').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#btn-undo-restore') !== null`));

    let swText = await fs.readFile(path.join(appCopyDir, 'sw.js'), 'utf8');
    swText = swText.replace("const APP_VERSION = '3.0.0';", "const APP_VERSION = '3.0.1';");
    await fs.writeFile(path.join(appCopyDir, 'sw.js'), swText);
    let verText = await fs.readFile(path.join(appCopyDir, 'js', 'version.js'), 'utf8');
    verText = verText.replace("export const APP_VERSION = '3.0.0';", "export const APP_VERSION = '3.0.1';");
    await fs.writeFile(path.join(appCopyDir, 'js', 'version.js'), verText);

    await cdp.eval(`document.querySelector('#btn-check-update').click()`);
    await waitFor(
      () => cdp.eval(`document.querySelector('#app-header .header-subtitle')?.textContent === 'Version 3.0.1'`),
      12000,
      'App did not update to Version 3.0.1'
    );
    await cdp.eval(`window.location.hash = 'floor:loc-27'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"] .milk-tile-badge')?.textContent?.trim() === '0.5'`));
    console.log('All v3.0.0 E2E checks passed (5 tabs, floating dock, Check all, OUT clears dates, replace swaps dates, Alerts order + distinct plum, Bring toggles, 3.0.0 -> 3.0.1 update)!');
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
