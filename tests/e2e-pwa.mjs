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
  'C:\\Users\\Santo\\.gemini\\antigravity\\brain\\05ced923-c1a9-4e01-80c0-b3e9bf46d4c8\\scratch\\screenshots-v31'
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
  const tempBase = await fs.mkdtemp(path.join(os.tmpdir(), 'pantry-v31-e2e-'));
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

    // 1. Verify 4 tabs (Home=Alerts, Floors, Bring, More) & NO route hero/stops on Home
    const navLabels = await cdp.eval(`Array.from(document.querySelectorAll('.nav-btn span')).map(s => s.textContent)`);
    assert.deepEqual(navLabels, ['Home', 'Floors', 'Bring', 'More']);
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="route-hero"]') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('.page-display-title')?.textContent`), 'Alerts');
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="quick-log-dock"]') !== null`), true);

    // 2. Seed rich alert scenario via Quick Log on Home
    await runQuickDock(cdp, '2% milk 12/10 on floor 16'); // Expired milk
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Dec 10')`));
    await runQuickDock(cdp, 'splenda needed now on floor 27 front'); // Needed now
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Needed now')`));
    await runQuickDock(cdp, 'white sugar next run on floor 27 front'); // Needed next run
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Needed next run')`));
    await runQuickDock(cdp, 'oat milk out on floor 17'); // Out of milk (plum)
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('OUT')`));
    await runQuickDock(cdp, 'whole milk half full on floor 27 front'); // Low milk
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Low')`));
    await runQuickDock(cdp, 'raw sugar can wait on floor 27 front'); // Can wait
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Can wait')`));

    // Dismiss reply pill for clean screenshot
    await cdp.eval(`document.querySelector('#dock-dismiss-btn')?.click()`);

    // 3. Verify EXACT alert order: Expired -> Needed Now -> Needed Next Run -> Out of Milk -> Low Milk -> Can Wait
    const sectionOrder = await cdp.eval(`Array.from(document.querySelectorAll('[data-alert-section]')).map(el => el.dataset.alertSection)`);
    assert.deepEqual(
      sectionOrder,
      ['Expired', 'Needed Now', 'Needed Next Run', 'Out of Milk', 'Low Milk', 'Can Wait'],
      `Unexpected alert order: ${sectionOrder.join(', ')}`
    );
    await checkLayoutNoClipping(cdp, 'Home Alerts 375x667 Light');
    await saveScreenshot(cdp, '01-home-alerts-375-light.png');

    // 4. Clicking Expired 2% milk alert on Floor 16 opens Floor 16 AND pops open 2% milk menu automatically!
    await cdp.eval(`document.querySelector('[data-jump-milk="loc-16::item-2pct-milk"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 16'`));
    await waitFor(() => cdp.eval(`document.querySelector('#modal-title')?.textContent?.includes('2%')`));
    await waitFor(() => cdp.eval(`document.querySelector('#modal-body')?.textContent?.includes('Dec 10, 2026')`));
    await cdp.eval(`document.querySelector('#mm-done').click()`);

    // 5. Return Home -> click Replace directly on Floor 16 2% milk alert -> verify simplified modal (NO fullness, NO qty, NO quick-picks!)
    await cdp.eval(`document.querySelector('[data-tab="home"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-replace-milk="loc-16::item-2pct-milk"]') !== null`));
    await cdp.eval(`document.querySelector('[data-replace-milk="loc-16::item-2pct-milk"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#milk-date-form') !== null`));
    assert.equal(await cdp.eval(`document.querySelector('#modal-body')?.textContent?.includes('Dec 10, 2026')`), true);
    assert.equal(await cdp.eval(`document.querySelector('[data-quick-date]') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('[data-full-pick]') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('#md-qty-input') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('#md-scan-btn') !== null`), true);
    await saveScreenshot(cdp, '02-replace-modal-375-light.png');

    // Replace with 06/20/2027 and confirm Expired alert disappears!
    await cdp.eval(`(() => {
      document.querySelector('#md-date-input').value = '06/20/2027';
      document.querySelector('#md-date-input').dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#milk-date-form button[type="submit"]').click();
    })()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-alert-section="Expired"]') === null`));

    // 6. Verify Floor 27 - Front hides Supplies AND has NO Weekly fruit check
    await cdp.eval(`window.location.hash = 'floor:loc-27'`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floor 27 - Front'`));
    assert.equal(await cdp.eval(`document.querySelector('[data-fruit-check]') === null`), true);
    assert.equal(await cdp.eval(`document.body.innerText.includes('Weekly fruit check')`), false);
    assert.equal(await cdp.eval(`document.querySelector('[data-open-supply="item-cups"]') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('[data-open-supply="item-lids"]') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('[data-open-supply="item-stirrers"]') === null`), true);
    assert.equal(await cdp.eval(`document.querySelector('[data-open-supply="item-sleeves"]') === null`), true);
    await checkLayoutNoClipping(cdp, 'Floor 27 Front 375x667 Light');
    await saveScreenshot(cdp, '03-floor27-375-light.png');

    // 7. Re-add expired 2% on Floor 16 so Dark Mode Home screenshot looks awesome
    await runQuickDock(cdp, '2% milk 12/10 on floor 16');
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Dec 10')`));
    await cdp.eval(`document.querySelector('#dock-dismiss-btn')?.click()`);

    // 8. Reopen at 430x932 Dark Mode & inspect Home (Alerts) + Floors + Bring
    await browser.shutdown();
    browser = await launchChrome(userDataDir, server.origin);
    ({ cdp } = browser);
    await setViewport(cdp, 430, 932);
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'dark' }],
    });
    await waitFor(() => cdp.eval(`document.querySelector('.page-display-title')?.textContent === 'Alerts'`));
    await checkLayoutNoClipping(cdp, 'Home Alerts 430x932 Dark');
    await saveScreenshot(cdp, '04-home-alerts-430-dark.png');

    await cdp.eval(`document.querySelector('[data-tab="floors"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Floors'`));
    assert.equal(await cdp.eval(`document.body.innerText.includes('Fruit due')`), false);
    await checkLayoutNoClipping(cdp, 'Floors 430x932 Dark');

    // 9. Update check 3.1.0 -> 3.1.1 preserves data
    let swText = await fs.readFile(path.join(appCopyDir, 'sw.js'), 'utf8');
    swText = swText.replace("const APP_VERSION = '3.1.0';", "const APP_VERSION = '3.1.1';");
    await fs.writeFile(path.join(appCopyDir, 'sw.js'), swText);
    let verText = await fs.readFile(path.join(appCopyDir, 'js', 'version.js'), 'utf8');
    verText = verText.replace("export const APP_VERSION = '3.1.0';", "export const APP_VERSION = '3.1.1';");
    await fs.writeFile(path.join(appCopyDir, 'js', 'version.js'), verText);

    await cdp.eval(`window.location.hash = 'settings'`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header .header-subtitle')?.textContent === 'Version 3.1.0'`));
    await cdp.eval(`document.querySelector('#btn-check-update').click()`);
    await waitFor(
      () => cdp.eval(`document.querySelector('#app-header .header-subtitle')?.textContent === 'Version 3.1.1'`),
      12000,
      'App did not update to Version 3.1.1'
    );
    await cdp.eval(`document.querySelector('[data-tab="home"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-alert-section="Expired"]') !== null`));

    console.log('All v3.1.0 E2E checks passed (4 tabs, Alerts=Home, Next Run above Out of Milk, Floor 27 Front hides Supplies, no Fruit check, simplified Replace/Add date modal, alert->milk menu jump, 3.1.0 -> 3.1.1 update)!');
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
