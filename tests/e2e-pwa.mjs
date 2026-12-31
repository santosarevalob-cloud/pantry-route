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
  'C:\\Users\\Santo\\.gemini\\antigravity\\brain\\05ced923-c1a9-4e01-80c0-b3e9bf46d4c8\\scratch\\screenshots-v340'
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

async function waitForAllImagesLoaded(cdp, selector) {
  await waitFor(
    () =>
      cdp.eval(`(() => {
        const imgs = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
        return imgs.length > 0 && imgs.every(img => img.complete && img.naturalWidth > 0);
      })()`),
    8000,
    `Images failed to load for ${selector}`
  );
}

async function runTests() {
  const tempBase = await fs.mkdtemp(path.join(os.tmpdir(), 'pantry-v330-e2e-'));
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

    await waitFor(() => cdp.eval(`document.querySelector('#app-header h1')?.textContent === 'Pantry Route'`));
    await waitFor(
      () =>
        cdp.eval(`(async () => {
          const reg = await navigator.serviceWorker.ready;
          return Boolean(reg && reg.active && navigator.serviceWorker.controller);
        })()`),
      10000,
      'Service worker did not activate'
    );

    // 1. Seed rich alerts including Cups on 17, White Sugar on 27 Front, Expired 2% on 16, Out Oat on 17,
    //    AND test v3.4.1/v3.5.0 Quick Log commands ("14 needs veranda and lemon", "14 needs half", "14 needs straws", notes!)
    await runQuickDock(cdp, '14 needs veranda and lemon');
    await waitFor(() =>
      cdp.eval(`(() => {
        const txt = document.querySelector('[data-testid="quick-dock-reply"]')?.textContent || '';
        return txt.includes('Starbucks Veranda') && txt.includes('Bright Lemon');
      })()`)
    );
    await runQuickDock(cdp, '14 needs half');
    await waitFor(() =>
      cdp.eval(`(() => {
        const txt = document.querySelector('[data-testid="quick-dock-reply"]')?.textContent || '';
        return txt.includes('Half & Half') && txt.includes('OUT (0)');
      })()`)
    );
    await runQuickDock(cdp, '14 needs straws');
    await waitFor(() =>
      cdp.eval(`(() => {
        const txt = document.querySelector('[data-testid="quick-dock-reply"]')?.textContent || '';
        return txt.includes('Straws') && txt.includes('Needed next run');
      })()`)
    );
    await runQuickDock(cdp, 'note buy more tape and labels');
    await waitFor(() =>
      cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Saved note')`)
    );
    await runQuickDock(cdp, 'note 14 cabinet latch is loose');
    await waitFor(() =>
      cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Saved note for Floor 14')`)
    );
    await runQuickDock(cdp, '2% milk 12/10 on floor 16');
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Dec 10')`));
    await runQuickDock(cdp, 'cups needed now on floor 17');
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Needed now')`));
    await runQuickDock(cdp, 'white sugar next run on floor 27 front');
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('Needed next run')`));
    await runQuickDock(cdp, 'oat milk out on floor 17');
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="quick-dock-reply"]')?.textContent?.includes('OUT')`));
    await cdp.eval(`document.querySelector('#dock-dismiss-btn')?.click()`);
    assert.equal(await cdp.eval(`document.body.innerText.includes('Floor 14 — Starbucks Veranda') && document.body.innerText.includes('Floor 14 — Bright Lemon')`), true);

    // Test v3.4.1 individual milk date replacement: add 2 Whole milk dates expiring tomorrow on Floor 27 - Back
    await cdp.eval(`window.location.hash = 'floor:loc-27-back'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"]') !== null`));
    const addTomorrowMilkDate = async () => {
      await cdp.eval(`document.querySelector('[data-open-milk="item-whole-milk"]').click()`);
      await waitFor(() => cdp.eval(`document.querySelector('#mm-add-date') !== null`));
      await cdp.eval(`document.querySelector('#mm-add-date').click()`);
      await waitFor(() => cdp.eval(`document.querySelector('#milk-date-form') !== null`));
      await cdp.eval(`(() => {
        const d = new Date();
        d.setDate(d.getDate() + 1);
        const val = (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear();
        document.querySelector('#md-date-input').value = val;
        document.querySelector('#md-date-input').dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#milk-date-form button[type="submit"]').click();
      })()`);
      await waitFor(() => cdp.eval(`document.querySelector('#milk-date-form') === null`));
    };
    await addTomorrowMilkDate();
    await addTomorrowMilkDate();
    await cdp.eval(`document.querySelector('[data-tab="home"]').click()`);
    await waitFor(() =>
      cdp.eval(`Array.from(document.querySelectorAll('.alert-card-row')).filter(r => r.innerText.includes('Floor 27 - Back — Whole')).length === 2`)
    );
    await cdp.eval(`(() => {
      const rows = Array.from(document.querySelectorAll('.alert-card-row')).filter(r => r.innerText.includes('Floor 27 - Back — Whole'));
      rows[0].querySelector('[data-replace-milk]').click();
    })()`);
    await waitFor(() => cdp.eval(`document.querySelector('#milk-date-form') !== null`));
    assert.equal(await cdp.eval(`document.querySelector('#modal-body').innerText.includes('1 other saved date stays unchanged.')`), true);
    await cdp.eval(`(() => {
      document.querySelector('#md-date-input').value = '01/20/2027';
      document.querySelector('#md-date-input').dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#milk-date-form button[type="submit"]').click();
    })()`);
    await waitFor(() =>
      cdp.eval(`Array.from(document.querySelectorAll('.alert-card-row')).filter(r => r.innerText.includes('Floor 27 - Back — Whole')).length === 1`),
      4000,
      'Replacing ONE of two expiring milk dates should leave the second date untouched!'
    );

    // 2. Verify NO press-and-hold attributes exist & direct "✓ Filled" button works
    assert.equal(await cdp.eval(`document.querySelectorAll('[data-hold-fulfill],[data-hold-replace]').length`), 0);
    assert.equal(await cdp.eval(`document.querySelectorAll('[data-fulfill-alert]').length >= 2`), true);
    await checkLayoutNoClipping(cdp, 'Home Alerts Fulfill 375x667 Light');
    await saveScreenshot(cdp, '01-home-alerts-375-light.png');

    // Holding White Sugar row for 550ms MUST NOT remove it anymore!
    await cdp.eval(`(() => {
      const row = Array.from(document.querySelectorAll('.alert-card-row')).find(r => r.innerText.includes('Floor 27 - Front — White Sugar'));
      const target = row.querySelector('.list-row-btn');
      target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100, clientY: 200 }));
    })()`);
    await new Promise((r) => setTimeout(r, 560));
    assert.equal(await cdp.eval(`document.body.innerText.includes('Floor 27 - Front — White Sugar')`), true, 'Hold should NOT remove alerts!');

    // Click direct "✓ Filled" on Cups (Floor 17) -> disappears -> go to Settings > Recent Changes (Undo) -> restore it!
    await cdp.eval(`(() => {
      const row = Array.from(document.querySelectorAll('.alert-card-row')).find(r => r.innerText.includes('Floor 17 — Cups'));
      row.querySelector('[data-fulfill-alert]').click();
    })()`);
    await waitFor(() => cdp.eval(`!document.body.innerText.includes('Floor 17 — Cups')`));
    await cdp.eval(`window.location.hash = 'settings'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="recent-changes-card"]') !== null`));
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="recent-changes-card"]').innerText.includes('Cups filled on 17')`), true);
    await saveScreenshot(cdp, '03-settings-undo-375-light.png');

    // Click Undo on the top history entry ("Cups filled on 17") and confirm it returns to Alerts!
    await cdp.eval(`(() => {
      const row = Array.from(document.querySelectorAll('.history-row')).find(r => r.innerText.includes('Cups filled on 17'));
      row.querySelector('[data-undo-history]').click();
    })()`);
    await waitFor(() => cdp.eval(`document.querySelector('.history-row')?.classList.contains('is-undone')`));
    await cdp.eval(`document.querySelector('[data-tab="home"]').click()`);
    await waitFor(() => cdp.eval(`document.body.innerText.includes('Floor 17 — Cups')`), 4000, 'Undo in Settings did not restore Floor 17 Cups alert!');

    // 3. Floor 2140: Verify Flavia 10 pods (3x3 exact order + Cocoa Bliss!) with ALL 10 real product photos loaded!
    await cdp.eval(`window.location.hash = 'floor:loc-21-2140'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="flavia-pods-grid"]') !== null`));
    await waitForAllImagesLoaded(cdp, '[data-testid="flavia-pods-grid"] img');
    const flaviaOrder = await cdp.eval(`Array.from(document.querySelectorAll('[data-testid="flavia-pods-grid"] .snack-tile-name')).map(el => el.textContent.trim())`);
    assert.deepEqual(flaviaOrder, [
      "Peet's French Roast",
      'Alterra Colombia',
      'Starbucks Veranda',
      'Alterra French Vanilla',
      'Lavazza Decaf',
      'Lavazza Mocha Latte',
      'Bright Chai Spice',
      'Bright Lemon',
      'Bright English Breakfast',
      'Cocoa Bliss',
    ]);
    await cdp.eval(`document.querySelector('[data-testid="flavia-pods-grid"]').scrollIntoView({ block: 'start' })`);
    await new Promise((r) => setTimeout(r, 150));
    await checkLayoutNoClipping(cdp, 'Floor 2140 Flavia 10 375x667 Light');
    await saveScreenshot(cdp, '02-flavia-10-cocoa-bliss-375-light.png');

    // 4. Floor 27 - Front: Verify Nespresso 12 pods with real photos + per-floor Flavors toggle!
    await cdp.eval(`window.location.hash = 'floor:loc-27'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="nespresso-pods-grid"]') !== null`));
    await waitForAllImagesLoaded(cdp, '[data-testid="nespresso-pods-grid"] img');
    assert.equal(await cdp.eval(`document.querySelectorAll('[data-testid="nespresso-pods-grid"] .snack-tile').length`), 12);
    await cdp.eval(`document.querySelector('[data-testid="nespresso-pods-grid"]').scrollIntoView({ block: 'start' })`);
    await new Promise((r) => setTimeout(r, 150));
    await saveScreenshot(cdp, '03-nespresso-12-375-light.png');

    // Toggle Caramelo OFF on Floor 27 - Front -> drops 12 -> 11
    await cdp.eval(`document.querySelector('[data-manage-pods="nespresso"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-toggle-pod-id="item-nesp-caramelo"]') !== null`));
    await cdp.eval(`document.querySelector('[data-toggle-pod-id="item-nesp-caramelo"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelectorAll('[data-testid="nespresso-pods-grid"] .snack-tile').length === 11`));
    await cdp.eval(`document.querySelector('#pod-manage-done').click()`);

    // 5. Floor 2130 Snacks: Verify rough count (Full / Half / Almost out / Out) + expiration date!
    await cdp.eval(`window.location.hash = 'floor:loc-21-2130'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="snacks-grid-section"]') !== null`));
    await waitForAllImagesLoaded(cdp, '[data-testid="snacks-grid-section"] img');
    await cdp.eval(`document.querySelector('[data-open-snack="item-snack-kind"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-sn-level="0.25"]') !== null`));
    await cdp.eval(`document.querySelector('[data-sn-level="0.25"]').click()`); // Almost out
    await waitFor(() => cdp.eval(`document.querySelector('#modal-body').innerText.includes('Almost out')`));
    await cdp.eval(`document.querySelector('#sn-add-date').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('#milk-date-form') !== null`));
    await cdp.eval(`(() => {
      document.querySelector('#md-date-input').value = '12/10/2026';
      document.querySelector('#md-date-input').dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#milk-date-form button[type="submit"]').click();
    })()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-open-snack="item-snack-kind"] .milk-tile-exp.is-expired') !== null`));

    await cdp.eval(`document.querySelector('[data-open-snack="item-snack-pistachios"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-sn-level="0.5"]') !== null`));
    await cdp.eval(`document.querySelector('[data-sn-level="0.5"]').click()`); // Half
    await cdp.eval(`document.querySelector('#sn-done').click()`);

    await cdp.eval(`document.querySelector('[data-testid="snacks-grid-section"]').scrollIntoView({ block: 'start' })`);
    await new Promise((r) => setTimeout(r, 150));
    await checkLayoutNoClipping(cdp, 'Floor 2130 Snacks Rough 375x667 Light');
    await saveScreenshot(cdp, '04-snacks-rough-dates-375-light.png');

    // 6. Reopen at 430x932 Dark Mode & inspect Home Alerts + snack expired/low alerts
    await browser.shutdown();
    browser = await launchChrome(userDataDir, server.origin);
    ({ cdp } = browser);
    await setViewport(cdp, 430, 932);
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'dark' }],
    });
    await waitFor(() => cdp.eval(`document.querySelector('.page-display-title')?.textContent === 'Alerts'`));
    assert.equal(await cdp.eval(`document.body.innerText.includes('KIND Bar')`), true);
    await checkLayoutNoClipping(cdp, 'Home Alerts 430x932 Dark');
    await saveScreenshot(cdp, '05-home-alerts-430-dark.png');

    // Check Notes tab (5th bottom tab) shows both chat-created notes cleanly
    await cdp.eval(`document.querySelector('[data-tab="notes"]').click()`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="notes-list"]') !== null`));
    assert.equal(await cdp.eval(`document.querySelectorAll('.nav-btn').length`), 5);
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="notes-list"]').innerText.includes('buy more tape and labels')`), true);
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="notes-list"]').innerText.includes('cabinet latch is loose')`), true);
    await checkLayoutNoClipping(cdp, 'Notes 430x932 Dark');
    await saveScreenshot(cdp, '06-notes-430-dark.png');

    // Check Floor 14 minimal chat-first view: Straws shows in Needed Supplies, manual checkboxes tucked away, Milk + Flavia stay!
    await cdp.eval(`window.location.hash = 'floor:loc-14'`);
    await waitFor(() => cdp.eval(`document.querySelector('[data-testid="manual-supplies-card"]') !== null`));
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="flagged-supplies-section"]')?.innerText?.includes('Straws')`), true);
    assert.equal(await cdp.eval(`document.querySelector('[data-testid="flavia-pods-grid"]') !== null`), true);
    await checkLayoutNoClipping(cdp, 'Floor 14 Minimal 430x932 Dark');
    await saveScreenshot(cdp, '07-floor14-minimal-430-dark.png');

    // 7. Screenshot Dark Mode Settings > Recent Changes (Undo) & update check 3.5.0 -> 3.5.1
    await cdp.eval(`window.location.hash = 'settings'`);
    await waitFor(() => cdp.eval(`document.querySelector('#app-header .header-subtitle')?.textContent === 'Version 3.5.0'`));
    assert.equal(await cdp.eval(`document.querySelector('#toggle-minimal-floor')?.checked`), true);
    await checkLayoutNoClipping(cdp, 'Settings Undo 430x932 Dark');
    await saveScreenshot(cdp, '04-settings-undo-430-dark.png');

    let swText = await fs.readFile(path.join(appCopyDir, 'sw.js'), 'utf8');
    swText = swText.replace("const APP_VERSION = '3.5.0';", "const APP_VERSION = '3.5.1';");
    await fs.writeFile(path.join(appCopyDir, 'sw.js'), swText);
    let verText = await fs.readFile(path.join(appCopyDir, 'js', 'version.js'), 'utf8');
    verText = verText.replace("export const APP_VERSION = '3.5.0';", "export const APP_VERSION = '3.5.1';");
    await fs.writeFile(path.join(appCopyDir, 'js', 'version.js'), verText);

    await cdp.eval(`document.querySelector('#btn-check-update').click()`);
    await waitFor(
      () => cdp.eval(`document.querySelector('#app-header .header-subtitle')?.textContent === 'Version 3.5.1'`),
      12000,
      'App did not update to Version 3.5.1'
    );
    await cdp.eval(`document.querySelector('[data-tab="home"]').click()`);
    await waitFor(() => cdp.eval(`document.body.innerText.includes('KIND Bar')`));

    console.log('All v3.5.0 E2E checks passed (Notes tab + chat notes, minimal floor view, 14 needs half OUT, Straws auto-enabled, Flavia 10 loaded, 3.5.0 -> 3.5.1 update)!');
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
