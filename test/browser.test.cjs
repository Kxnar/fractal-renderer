'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
};

let server;
let baseUrl;
let browser;

const { launchArgs, buildPatchedGPUProbeSource } = require('./gpu-probe.cjs');

test.before(async () => {
  server = http.createServer((req, res) => {
    const clean = (req.url || '/').split('?')[0];
    const rel = clean === '/' ? '/index.html' : clean;
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    executablePath: process.env.CHROME || undefined,
    args: launchArgs(),
  });
});

test.after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

test('page loads with no errors across backends (GPU/WebGL2, WASM workers, plain JS)', async t => {
  const modes = [
    { name: 'default (GPU if available)', disableWebGPU: false, disableGPU: false, blockWasm: false },
    { name: 'WebGL2 (no WebGPU)', disableWebGPU: true, disableGPU: false, blockWasm: false },
    { name: 'CPU WASM workers', disableWebGPU: true, disableGPU: true, blockWasm: false },
    { name: 'CPU plain JS worker (no WASM)', disableWebGPU: true, disableGPU: true, blockWasm: true },
  ];

  for (const mode of modes) {
    const context = await browser.newContext({ viewport: { width: 960, height: 600 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    if (mode.disableWebGPU) {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });
      });
    }
    if (mode.disableGPU) {
      await page.addInitScript(() => {
        const orig = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, opts) {
          if (type === 'webgl2' || type === 'webgpu') return null;
          return orig.call(this, type, opts);
        };
      });
    }
    if (mode.blockWasm) {
      await page.route('**/*.wasm', route => route.abort());
    }

    try {
      await page.goto(baseUrl + '/');
      await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled(), null, { timeout: 20000 });
      const s0 = await page.evaluate(() => window.FractalViewer.getState());
      const timingNote = s0.frameMs === null ? 'gpu completion not exposed' : `${s0.frameMs.toFixed(1)} ms`;
      t.diagnostic(`${mode.name}: dendrite settled on backend="${s0.backend}" (${timingNote})`);
      if (s0.backend === 'WebGPU') {
        // Without fieldGPU.finished(), submission time must never be displayed as a render time.
        const timeHidden = await page.evaluate(() => document.querySelector('#stat-time').hidden);
        assert.equal(timeHidden, true, 'WebGPU submission time must not be shown as render time');
      }
      if (mode.disableGPU && !mode.blockWasm) {
        // The opening can finish in JS while the module is still loading.
        await page.waitForFunction(() => FractalViewer.getState().wasmReady, null, { timeout: 20000 });
      }
      if (mode.blockWasm) {
        assert.match(s0.backend, /JS/, `expected JS backend in ${mode.name}, got ${s0.backend}`);
      }

      // Check all 9 fractals on default mode; spot-check Mandelbrot + Burning Ship + Fern on fallbacks
      const ids = mode.name.startsWith('default')
        ? ['dendrite', 'mandelbrot', 'fern', 'julia', 'burning-ship', 'tree', 'tricorn', 'sierpinski', 'newton']
        : ['mandelbrot', 'burning-ship', 'fern'];
      for (const id of ids) {
        await page.evaluate(f => window.FractalViewer.select(f), id);
        await page.waitForFunction(
          f => window.FractalViewer.settled() && window.FractalViewer.getState().fractal.id === f,
          id,
          { timeout: 20000 }
        );
        if (mode.disableGPU && id === 'mandelbrot') {
          const backend = await page.evaluate(() => FractalViewer.getState().backend);
          t.diagnostic(`${mode.name}: Mandelbrot settled on ${backend}`);
          assert.match(backend, mode.blockWasm ? /^JS/ : /^WASM/);
        }
        const nonBlank = await page.evaluate(() => {
          const c = document.querySelector('#field');
          const d = c.getContext('2d').getImageData(0, 0, Math.min(c.width, 64), Math.min(c.height, 64)).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
          return sum > 0;
        });
        assert.ok(nonBlank, `blank canvas for ${id} in ${mode.name}`);
      }
      assert.deepEqual(errors, [], `page errors in ${mode.name}: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  }
});

test('no black borders on zoom-out under CPU-only renderer', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 768 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(baseUrl + '/');
    await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled());
    await page.evaluate(() => {
      window.KX.fieldGPU = null;
    });

    for (const [id, x, y, steps] of [
      ['dendrite', 640, 384, 12],
      ['dendrite', 920, 420, 26],
      ['burning-ship', 733, 246, 12],
      ['fern', 640, 384, 6],
    ]) {
      await page.evaluate(f => window.FractalViewer.select(f), id);
      await page.waitForFunction(() => window.FractalViewer.settled(), { timeout: 20000 });
      const result = await page.evaluate(
        async ({ x, y, steps }) => {
          const field = document.querySelector('#field');
          const ctx = field.getContext('2d');
          const frame = () => new Promise(requestAnimationFrame);
          const wheel = deltaY =>
            field.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: x, clientY: y, cancelable: true }));
          for (let i = 0; i < steps; i++) {
            wheel(-250);
            await frame();
          }
          const deadline = performance.now() + 15000;
          while (!window.FractalViewer.settled()) {
            if (performance.now() > deadline) throw new Error('Zoom-in did not settle');
            await frame();
          }
          let borders = 0;
          const distinct = new Set();
          for (let i = 0; i < steps + 6; i++) {
            if (i < steps) wheel(250);
            await frame();
            const data = ctx.getImageData(0, 0, field.width, 1).data;
            let blank = 0;
            for (let j = 0; j < data.length; j += 4) {
              if ((data[j] === 8 && data[j + 1] === 13 && data[j + 2] === 20) || !(data[j] | data[j + 1] | data[j + 2])) {
                blank++;
              }
            }
            if (blank > field.width * 0.2) borders++;
            if (i < steps) distinct.add(data.join(','));
          }
          return { borders, distinct: distinct.size };
        },
        { x, y, steps }
      );
      assert.equal(result.borders, 0, `black borders on zoom-out for ${id} (${steps} steps)`);
      assert.ok(result.distinct >= 2, `zoom-out stalled for ${id}`);
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('scale stays monotonic and exact across zoom reversals with delayed CPU previews', async () => {
  const context = await browser.newContext({ viewport: { width: 800, height: 500 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  await page.route('**/viewer.js', route => {
    const body = fs.readFileSync(path.join(ROOT, 'viewer.js'), 'utf8').replace(
      'function display(job, result) {',
      `function display(job, result) {
        const row = new Uint8ClampedArray(job.w * 4);
        for (let x = 0; x < job.w; x++) {
          row[x * 4] = 128 + 72 * (job.cx + (x - job.w / 2) * job.span / Math.min(job.w, job.h));
          row[x * 4 + 1] = 130;
          row[x * 4 + 3] = 255;
        }
        for (let y = 0; y < job.h; y++) result.set(row, y * row.length);`
    );
    return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body });
  });

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 4 });
    window.Worker = class extends Worker {
      set onmessage(fn) {
        super.onmessage =
          fn &&
          (e => {
            if (e.data.job?.preview) setTimeout(() => { if (super.onmessage) fn(e); }, 45);
            else fn(e);
          });
      }
      get onmessage() {
        return super.onmessage;
      }
    };
  });

  try {
    await page.goto(baseUrl + '/');
    await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled());
    await page.evaluate(() => {
      window.KX.fieldGPU = null;
      window.FractalViewer.select('dendrite');
    });
    await page.waitForFunction(() => window.FractalViewer.settled(), { timeout: 20000 });

    const stats = await page.evaluate(async () => {
      const field = document.querySelector('#field');
      const ctx = field.getContext('2d');
      const frame = () => new Promise(requestAnimationFrame);
      function read() {
        const row = ctx.getImageData(0, field.height >> 1, field.width, 1).data;
        const sample = f => row[4 * Math.floor(f * field.width)];
        return sample(0.8) - sample(0.2);
      }
      const initial = read();
      let last = initial;
      let reversals = 0;
      let updates = 0;
      let blank = 0;
      let steps = 0;
      let wrongScale = 0;
      let zoom = 1;
      for (let cycle = 0; cycle < 6; cycle++) {
        for (const direction of [-1, 1]) {
          for (let i = 0; i < 6; i++) {
            zoom *= Math.exp(-direction * 0.24);
            field.dispatchEvent(
              new WheelEvent('wheel', {
                deltaY: direction * 120,
                clientX: cycle % 2 ? 550 : 250,
                clientY: 260,
                cancelable: true,
              })
            );
            await frame();
            const w = read();
            const delta = w - last;
            if (Math.abs(w - initial / zoom) > 3) wrongScale++;
            if (w < 3) blank++;
            if (delta * direction < -3) reversals++;
            if (delta * direction > 1) updates++;
            last = w;
            steps++;
          }
        }
      }
      return { steps, updates, reversals, blank, wrongScale };
    });

    await page.waitForFunction(() => window.FractalViewer.settled(), { timeout: 20000 });
    assert.deepEqual(errors, []);
    assert.equal(stats.blank, 0, 'blank frames during zoom reversal');
    assert.equal(stats.reversals, 0, 'scale reversals during zoom reversal');
    assert.equal(stats.wrongScale, 0, 'wrong scale during zoom reversal');
    assert.ok(stats.updates >= stats.steps * 0.95, `view stalled: ${stats.updates}/${stats.steps}`);
  } finally {
    await context.close();
  }
});

test('no partial frames exposed while dragging on phone viewport', async () => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 680 },
    deviceScaleFactor: 3,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  await page.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    window.paints = [];
    CanvasRenderingContext2D.prototype.drawImage = function (image, x, y, w, h, ...rest) {
      if (this.canvas.id === 'field') {
        const { clientWidth: width, clientHeight: height } = this.canvas;
        const partial = x > 0.5 || y > 0.5 || x + w < width - 0.5 || y + h < height - 0.5;
        window.paints.push({ partial, columns: (width * image.width) / w });
      }
      return draw.call(this, image, x, y, w, h, ...rest);
    };
    window.scales = [];
    window.Worker = class extends Worker {
      postMessage(message, ...rest) {
        const job = message.__p ? message.job : message;
        if (job.preview && !job.stage) window.scales.push(job.densityScale);
        return super.postMessage(message, ...rest);
      }
      set onmessage(fn) {
        super.onmessage =
          fn &&
          (e => {
            if (e.data.job?.preview) setTimeout(() => { if (super.onmessage) fn(e); }, 45);
            else fn(e);
          });
      }
      get onmessage() {
        return super.onmessage;
      }
    };
  });

  try {
    await page.goto(baseUrl + '/');
    await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled());
    await page.evaluate(() => {
      window.KX.fieldGPU = null;
    });

    for (const id of ['dendrite', 'mandelbrot']) {
      await page.evaluate(f => window.FractalViewer.select(f), id);
      await page.waitForFunction(() => window.FractalViewer.settled(), { timeout: 20000 });
      await page.evaluate(async () => {
        const field = document.querySelector('#field');
        for (let i = 0; i < 10; i++) {
          field.dispatchEvent(new WheelEvent('wheel', { deltaY: -240, clientX: 196, clientY: 340, cancelable: true }));
          await new Promise(requestAnimationFrame);
        }
      });
      await page.waitForFunction(() => window.FractalViewer.settled(), { timeout: 20000 });

      const result = await page.evaluate(async () => {
        const field = document.querySelector('#field');
        field.setPointerCapture = () => {};
        const touch = (type, x, y) =>
          field.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'touch', clientX: x, clientY: y }));
        window.paints.length = window.scales.length = 0;
        touch('pointerdown', 195, 340);
        let updates = 0;
        for (let i = 1; i <= 60; i++) {
          const n = window.paints.length;
          touch('pointermove', 195 + 145 * Math.sin(i * 0.14), 340 + 210 * Math.sin(i * 0.09));
          await new Promise(requestAnimationFrame);
          if (window.paints.length > n) updates++;
        }
        touch('pointerup', 195, 340);
        return {
          updates,
          scales: window.scales,
          partial: window.paints.filter(p => p.partial).length,
          minColumns: Math.floor(Math.min(...window.paints.map(p => p.columns))),
        };
      });

      assert.ok(result.scales.some(k => k >= 0.14 && k < 1), 'missing CPU pan correction for ' + id);
      assert.equal(result.partial, 0, `partial frame exposed during pan for ${id}`);
      assert.ok(result.updates >= 30, `pan stalled for ${id}: updates=${result.updates}`);
      await page.waitForFunction(() => window.FractalViewer.settled(), { timeout: 20000 });
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('projected tree brightness follows branch length during zoom', async () => {
  const page = await browser.newPage({ viewport: { width: 393, height: 680 }, reducedMotion: 'reduce' });
  try {
    // Isolate projection when neither motion renderer can draw a new tree.
    await page.route('**/tree-motion.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.route('**/engine-gpu.js', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.goto(baseUrl + '/#f=tree&z=1&x=0&y=0.05');
    await page.waitForFunction(() => window.FractalViewer?.settled());
    const sample = await page.evaluate(async () => {
      const field = document.querySelector('#field');
      const ctx = field.getContext('2d');
      const fill = ctx.fillRect;
      const gains = [];
      ctx.fillRect = function (...args) {
        if (this.fillStyle === '#080d14') gains.push(1 - this.globalAlpha);
        return fill.apply(this, args);
      };
      field.dispatchEvent(new WheelEvent('wheel', {
        deltaY: -240, clientX: innerWidth / 2, clientY: innerHeight / 2, cancelable: true,
      }));
      await new Promise(requestAnimationFrame);
      return { gain: gains[0], zoom: FractalViewer.getState().view.zoom };
    });
    assert.ok(sample.zoom > 1 && sample.zoom < 12);
    assert.ok(Math.abs(sample.gain - 1 / Math.sqrt(sample.zoom)) < 1e-5, JSON.stringify(sample));
  } finally {
    await page.close();
  }
});

test('phone viewport layout, locations panel, and deep link restore work cleanly', async () => {
  for (const colorScheme of ['dark', 'light']) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      colorScheme,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.goto(baseUrl + '/');
      await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled());

      const overflow = await page.evaluate(() => {
        const selectors = ['.switcher', '.actions', '.telemetry', '.zoom-bar'];
        return selectors
          .map(s => {
            const r = document.querySelector(s).getBoundingClientRect();
            return { s, ok: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight };
          })
          .filter(x => !x.ok);
      });
      assert.deepEqual(overflow, [], `HUD overflow on 390x844 (${colorScheme})`);

      // Open locations and jump to a deep location
      await page.click('#btn-locations');
      await page.click('button.loc-btn:has-text("Seahorse deep cascade")');
      await page.waitForFunction(
        () => window.FractalViewer.settled() && window.FractalViewer.getState().view.zoom >= 1e29,
        { timeout: 20000 }
      );
      const before = await page.evaluate(() => {
        const s = window.FractalViewer.getState();
        return { hash: location.hash, fx: String(s.view.fx), fy: String(s.view.fy), zoom: s.view.zoom };
      });
      assert.ok(before.hash.includes('f=mandelbrot'), 'URL fragment not updated');

      // Reload directly at the deep-link fragment
      await page.reload();
      await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled(), { timeout: 20000 });
      const after = await page.evaluate(() => {
        const s = window.FractalViewer.getState();
        return { fx: String(s.view.fx), fy: String(s.view.fy), zoom: s.view.zoom };
      });
      assert.equal(after.fx, before.fx);
      assert.equal(after.fy, before.fy);
      assert.equal(after.zoom, before.zoom);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
});

test('Shift+Arrow keys pan and Shift+Equal (+) zooms in', async () => {
  const context = await browser.newContext({ viewport: { width: 1000, height: 600 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(baseUrl + '/');
    await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled());
    const start = await page.evaluate(() => window.FractalViewer.getState());
    const startId = start.fractal.id;
    const expectedDx = (Math.round(start.width * 0.1) * start.view.span) / Math.min(start.width, start.height);
    const expectedDy = (Math.round(start.height * 0.1) * start.view.span) / Math.min(start.width, start.height);

    await page.keyboard.press('Shift+ArrowRight');
    const afterRight = await page.evaluate(() => window.FractalViewer.getState());
    assert.equal(afterRight.fractal.id, startId, 'Shift+ArrowRight should pan, not switch fractals');
    assert.ok(Math.abs(afterRight.view.cx - start.view.cx - expectedDx) < 1e-9, 'Shift+ArrowRight pan delta mismatch');

    await page.keyboard.press('Shift+ArrowDown');
    const afterDown = await page.evaluate(() => window.FractalViewer.getState());
    assert.ok(Math.abs(afterDown.view.cy - start.view.cy - expectedDy) < 1e-9, 'Shift+ArrowDown pan delta mismatch');

    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowUp');
    const back = await page.evaluate(() => window.FractalViewer.getState());
    assert.ok(Math.abs(back.view.cx - start.view.cx) < 1e-9, 'Shift+ArrowLeft did not reverse pan');
    assert.ok(Math.abs(back.view.cy - start.view.cy) < 1e-9, 'Shift+ArrowUp did not reverse pan');

    // Shift+Equal emits '+' with shiftKey=true; must zoom in rather than returning early
    await page.keyboard.press('Shift+Equal');
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const afterPlus = await page.evaluate(() => window.FractalViewer.getState());
    assert.ok(Math.abs(afterPlus.view.zoom - start.view.zoom * 1.65) < 1e-6, `Shift+Equal did not zoom: ${afterPlus.view.zoom}`);

    await page.keyboard.press('Minus');
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const afterMinus = await page.evaluate(() => window.FractalViewer.getState());
    assert.ok(Math.abs(afterMinus.view.zoom - start.view.zoom) < 1e-6, `Minus did not zoom back: ${afterMinus.view.zoom}`);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('loads and renders directly from file:// with zero page, console, or fetch errors', async () => {
  const context = await browser.newContext({ viewport: { width: 960, height: 600 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  const consoleErrors = [];
  const failedRequests = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('requestfailed', req => failedRequests.push(`${req.url()} (${req.failure()?.errorText || 'failed'})`));
  try {
    const fileUrl = pathToFileURL(path.join(ROOT, 'index.html')).href;
    await page.goto(fileUrl);
    await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled(), { timeout: 20000 });
    await page.click('#btn-locations');
    await page.click('button.loc-btn:has-text("Period-148 minibrot")');
    await page.waitForFunction(
      () => window.FractalViewer.settled() && window.FractalViewer.getState().view.zoom === 1.6e91,
      null,
      { timeout: 30000 }
    );
    const state = await page.evaluate(() => window.FractalViewer.getState());
    assert.equal(state.fractal.id, 'mandelbrot');
    assert.equal(state.wasmReady, false);
    assert.ok(state.renderSize[0] > 0 && state.renderSize[1] > 0);
    assert.deepEqual(errors, [], `page errors on file://: ${errors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `console errors on file://: ${consoleErrors.join('; ')}`);
    assert.deepEqual(failedRequests, [], `failed requests on file://: ${failedRequests.join('; ')}`);
  } finally {
    await context.close();
  }
});

const truthScenes = JSON.parse(fs.readFileSync(path.join(__dirname, 'truth.json'), 'utf8'));
const S448_NUM = 2 ** 448;
function parseDecimal448(s) {
  const neg = s[0] === '-';
  const [i, f = ''] = s.replace('-', '').split('.');
  const v = (BigInt(i + f) * (1n << 448n)) / 10n ** BigInt(f.length);
  return neg ? -v : v;
}

async function runGPUBackendTest(t, kind) {
  const context = await browser.newContext({ viewport: { width: 640, height: 360 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (kind === 'webgl2') {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });
    });
  }

  try {
    await page.goto(baseUrl + '/');
    const availability = await page.evaluate(async want => {
      if (want === 'webgpu') {
        if (!navigator.gpu) return { ok: false, reason: 'navigator.gpu unavailable' };
        try {
          const adapter = await navigator.gpu.requestAdapter();
          if (!adapter) return { ok: false, reason: 'WebGPU adapter unavailable' };
          const device = await adapter.requestDevice();
          if (!device) return { ok: false, reason: 'WebGPU device unavailable' };
          device.destroy();
          return { ok: true, info: adapter.info?.vendor || 'webgpu' };
        } catch (err) {
          return { ok: false, reason: `WebGPU unavailable: ${err.message}` };
        }
      }
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
      if (!gl) return { ok: false, reason: 'WebGL2 context unavailable' };
      const highp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
      if (!highp || highp.precision < 23) return { ok: false, reason: 'WebGL2 highp float unsupported' };
      if (!gl.getExtension('EXT_color_buffer_float')) return { ok: false, reason: 'WebGL2 EXT_color_buffer_float unsupported' };
      return { ok: true, info: gl.getParameter(gl.RENDERER) || 'webgl2' };
    }, kind);

    if (!availability.ok) {
      t.skip(`${kind}: ${availability.reason}`);
      return;
    }

    // 1. Verify the real viewer settles on this GPU backend at deep zoom (1e8x and 1e96x)
    const expectedLabel = kind === 'webgpu' ? 'WebGPU' : 'WebGL2';
    await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled(), { timeout: 20000 });
    for (const locName of ['Burning Ship bow', 'Seahorse extreme depth']) {
      const state = await page.evaluate(async name => {
        const loc = window.FractalViewer.DEEP_LOCATIONS.find(l => l.name === name);
        const spec = window.FractalViewer.FRACTALS.find(f => f.id === loc.id);
        const parse = s => {
          const neg = s[0] === '-';
          const [i, f = ''] = s.replace('-', '').split('.');
          const v = (BigInt(i + f) * (1n << 448n)) / 10n ** BigInt(f.length);
          return neg ? -v : v;
        };
        const fx = parse(loc.x);
        const fy = parse(loc.y);
        window.FractalViewer.setView({
          id: loc.id,
          fx,
          fy,
          cx: Number(fx) / 2 ** 448,
          cy: Number(fy) / 2 ** 448,
          zoom: loc.zoom,
          span: spec.span / loc.zoom,
        });
        const deadline = performance.now() + 25000;
        while (!window.FractalViewer.settled()) {
          if (performance.now() > deadline) throw new Error(`Timed out settling ${name}`);
          await new Promise(requestAnimationFrame);
        }
        const c = document.querySelector('#field');
        const d = c.getContext('2d').getImageData(0, 0, Math.min(c.width, 128), Math.min(c.height, 128)).data;
        const tones = new Set();
        for (let i = 0; i < d.length; i += 4) tones.add(d[i]);
        return { ...window.FractalViewer.getState(), tones: tones.size };
      }, locName);
      assert.equal(state.backend, expectedLabel, `${locName} fell back to ${state.backend} instead of ${expectedLabel}`);
      assert.ok(state.tones > 15, `${locName} rendered flat image (${state.tones} tones) on ${expectedLabel}`);
    }

    // Read the unmodified Newton shader. A white palette makes a root
    // distinguishable from the untinted background even at iteration zero.
    const newton = await page.evaluate(async kind => {
      const gpu = KX.fieldGPU;
      await gpu.prepare('newton');
      const read = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const red = [];
      for (const cx of [0, 1e-6, 1]) {
        const job = { id: 'newton', w: 16, h: 16, cx, cy: 0, zoom: 512, span: 2.05 / 512 };
        await new Promise(resolve => gpu.after(resolve));
        if (!gpu.canRender(job) || gpu.canRender({ ...job, zoom: 513 })) throw Error('Newton routing');
        await gpu.refine(job, Array(5).fill([255, 255, 255]), out => {
          if (!out?.getContext(kind)) return;
          read.drawImage(out, 0, 0);
          red.push(read.getImageData(8, 8, 1, 1).data[0]);
        });
      }
      return red;
    }, kind);
    assert.equal(newton.length, 3, 'Newton fell back to another backend');
    assert.ok(newton[0] <= 15 && newton[1] <= 15 && newton[2] > 15, `Newton pole, timeout, root: ${newton}`);

    // 2. Verify all 66 truth.json scenes (1x to 1e100x), excluding precision-unconverged samples
    const probePage = await context.newPage();
    probePage.on('pageerror', e => errors.push(e.message));
    if (kind === 'webgl2') {
      await probePage.addInitScript(() => {
        Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });
      });
    }
    try {
      await probePage.route('**/*', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
      await probePage.goto('https://local.test/');
      await probePage.evaluate(body => {
        const s = document.createElement('script');
        s.textContent = body;
        document.head.append(s);
      }, buildPatchedGPUProbeSource());
      await probePage.evaluate(
        () =>
          new Promise(done => {
            KX.fieldGPU.start(done);
            if (!KX.fieldGPU.pending()) done();
          })
      );
      const rows = await probePage.evaluate(
        async ({ scenes, kind }) => {
          const read = document.createElement('canvas');
          read.width = read.height = 16;
          const ctx = read.getContext('2d', { willReadFrequently: true });
          const palette = Array(5).fill([0, 0, 0]);
          const all = [];
          for (const s of scenes) {
            const job = { ...s, w: 16, h: 16, fx: BigInt(s.fx), fy: BigInt(s.fy) };
            if (s.zoom <= 1e5) {
              delete job.fx;
              delete job.fy;
            }
            await KX.fieldGPU.prepare(s.id);
            await new Promise(done => KX.fieldGPU.after(done));
            if (!KX.fieldGPU.canRender(job)) {
              all.push(null);
              continue;
            }
            probeData.set(s.points.flat().map(v => v * 16), 68);
            const out = KX.fieldGPU.render(job, palette);
            if (!out) {
              all.push(null);
              continue;
            }
            if (!out.getContext(kind) || out.width !== 16 || out.height !== 16) {
              throw Error(`Expected 16×16 ${kind} output for ${s.id} at ${s.zoom}`);
            }
            ctx.drawImage(out, 0, 0);
            const d = ctx.getImageData(0, 0, 16, 16).data;
            const counts = [];
            for (let i = 0; i < 256; i++) {
              const v = d[i * 4] * 65536 + d[i * 4 + 1] * 256 + d[i * 4 + 2];
              counts.push(v ? v / 256 - 4 : -9);
            }
            all.push(counts);
          }
          return all;
        },
        { kind, scenes: truthScenes.map(s => ({
          id: s.id,
          zoom: s.zoom,
          span: s.span,
          points: s.points,
          cx: Number(parseDecimal448(s.x)) / S448_NUM,
          cy: Number(parseDecimal448(s.y)) / S448_NUM,
          fx: String(parseDecimal448(s.x)),
          fy: String(parseDecimal448(s.y)),
        })) }
      );

      let firm = 0;
      let firmAll = 0;
      let convAll = 0;
      let convOk = 0;
      const failures = [];
      rows.forEach((got, i) => {
        const s = truthScenes[i];
        const label = `${s.id} ${s.name} ${s.zoom.toExponential(1)}`;
        if (!got) {
          failures.push(`${label}: not rendered on ${kind}`);
          return;
        }
        let held = 0;
        let stable = 0;
        got.forEach((v, k) => {
          if (s.converged && s.converged[k] !== '1') return;
          convAll++;
          const exp = s.counts[k];
          const right = exp < 0 ? v === -9 : v !== -9 && Math.abs(v - exp) < 0.05;
          if (right) convOk++;
          if (s.stable[k] === '1') {
            stable++;
            if (right) held++;
          }
        });
        firm += held;
        firmAll += stable;
        if (!stable || held !== stable) {
          failures.push(`${label}: ${held}/${stable} (${((100 * held) / stable).toFixed(2)}%)`);
        }
      });

      t.diagnostic(
        `${kind} (${availability.info}): ${rows.filter(Boolean).length}/${truthScenes.length} scenes, ` +
          `${firm}/${firmAll} stable (${((100 * firm) / firmAll).toFixed(2)}%), ` +
          `${convOk}/${convAll} converged`
      );
      assert.equal(rows.length, 66);
      assert.equal(convAll, 16894);
      assert.equal(firmAll, 12511);
      assert.deepEqual(failures, [], `${kind} truth.json failures:\n${failures.join('\n')}`);
      if (kind === 'webgpu') {
        // A full survey with sparse double retries should recover a sizeable
        // fraction of the misses in the five Mandelbrot descents.
        const scenes = truthScenes.slice(41, 46);
        const settled = await require('./sensitivity.cjs').gpu(browser, kind, scenes);
        let matches = 0;
        for (const [i, row] of settled.entries()) {
          const s = scenes[i];
          assert.ok(row.trials.length <= 32);
          assert.ok(row.trials.reduce((sum, t) => sum + t[1], 0) <= 524288);
          for (const [k, v] of row.counts.entries()) {
            const ok = v >= 0 && Math.abs(v - s.counts[k]) < .05;
            if (s.stable[k] === '1') assert.ok(ok);
            if (ok) matches++;
          }
        }
        assert.ok(matches >= 1100, `only ${matches}/1280 settled matches`);
      }
    } finally {
      await probePage.close();
    }
    assert.deepEqual(errors, [], `${kind} page errors: ${errors.join('; ')}`);
  } finally {
    await context.close();
  }
}

test('WebGPU backend renders deep perturbation (1x to 1e100x) and passes all 66 truth.json scenes', async t => {
  await runGPUBackendTest(t, 'webgpu');
});

test('WebGL2 backend renders deep perturbation (1x to 1e100x) and passes all 66 truth.json scenes', async t => {
  await runGPUBackendTest(t, 'webgl2');
});

test('GPU review regressions: Fern switch without prepare loop, failed WebGL allocation recovers on CPU', async () => {
  // 1. Clicking Next twice onto CPU-only Barnsley Fern must not spin prepare()
  {
    const context = await browser.newContext({ viewport: { width: 640, height: 360 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.goto(baseUrl + '/');
      await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled(), { timeout: 20000 });
      const calls = await page.evaluate(async () => {
        let count = 0;
        if (window.KX?.fieldGPU?.prepare) {
          const orig = KX.fieldGPU.prepare.bind(KX.fieldGPU);
          KX.fieldGPU.prepare = id => {
            count++;
            if (count > 40) throw new Error('prepare loop');
            return orig(id);
          };
        }
        window.FractalViewer.select('mandelbrot');
        window.FractalViewer.select('fern');
        const deadline = performance.now() + 15000;
        while (!window.FractalViewer.settled() || window.FractalViewer.getState().fractal.id !== 'fern') {
          if (performance.now() > deadline) throw new Error('Fern did not settle');
          await new Promise(requestAnimationFrame);
        }
        return count;
      });
      assert.ok(calls < 10, `too many prepare() calls switching to Fern: ${calls}`);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }

  // 2. Failed WebGL RG32F allocation must trigger CPU redraw instead of presenting a dark frame
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 180 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });
      const orig = WebGL2RenderingContext.prototype.texImage2D;
      WebGL2RenderingContext.prototype.texImage2D = function (target, level, internalformat, width, ...rest) {
        if (internalformat === this.RG32F) {
          window.injectedFailure = true;
          return orig.call(this, target, level, internalformat, -1, ...rest);
        }
        return orig.call(this, target, level, internalformat, width, ...rest);
      };
    });
    try {
      await page.goto(baseUrl + '/');
      await page.waitForFunction(
        () => window.FractalViewer && window.FractalViewer.settled() && !window.FractalViewer.getState().backend.includes('WebGL'),
        { timeout: 20000 }
      );
      const supported = await page.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        return Boolean(gl?.getExtension('EXT_color_buffer_float'));
      });
      if (supported) assert.ok(await page.evaluate(() => window.injectedFailure), 'WebGL fault was never injected');
      const bright = await page.evaluate(() => {
        const c = document.querySelector('#field');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 60) n++;
        return n;
      });
      assert.ok(bright > 5000, `failed WebGL allocation did not recover visible CPU pixels: bright=${bright}`);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
});

test('thumbnail precedes adapter discovery and a stalled adapter falls back to CPU', async () => {
  const page = await browser.newPage({ viewport: { width: 641, height: 361 } });
  try {
    await page.addInitScript(() => {
      const events = window.opening = [];
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
        if (this.canvas.id === 'field') events.push(['paint', image.width * image.height]);
        return draw.call(this, image, ...args);
      };
      Object.defineProperty(navigator, 'gpu', { value: {
        requestAdapter() {
          events.push(['adapter', performance.now()]);
          return new Promise(() => {});
        },
      } });
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args);
          events.push(['worker', performance.now()]);
        }
      };
    });
    await page.goto(baseUrl + '/');
    await page.waitForFunction(() => window.FractalViewer?.settled(), null, { timeout: 10000 });
    const { events, state } = await page.evaluate(() => ({ events: window.opening, state: FractalViewer.getState() }));
    assert.deepEqual(events.slice(0, 3).map(e => e[0]), ['paint', 'adapter', 'worker']);
    assert.ok(events[0][1] > 0 && events[0][1] < 6700);
    assert.ok(events[2][1] - events[1][1] >= 200, 'worker competed with adapter discovery');
    assert.match(state.backend, /worker/);
    assert.deepEqual(state.renderSize, [641, 361]);
  } finally {
    await page.close();
  }
});

test('WebGPU reuses only exact openings, releases textures and defers WASM until CPU work', async t => {
  const context = await browser.newContext({ viewport: { width: 641, height: 361 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  const kernels = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (r.url().endsWith('.wasm')) kernels.push(r.url()); });
  try {
    const trackCache = cores => {
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: cores });
      Object.defineProperty(navigator, 'deviceMemory', { value: 8 });
      const buffers = new Set(), textures = new Set();
      const seen = window.seen = { buffers, textures, hits: 0, copies: 0 };
      if (!navigator.gpu) return;
      function wrap(proto, key, after) {
        const original = proto[key];
        proto[key] = function (...args) {
          const result = original.apply(this, args);
          after(this, result);
          return result;
        };
      }
      wrap(GPUDevice.prototype, 'createBuffer', (_, b) => {
        if (b.usage & GPUBufferUsage.MAP_READ) {
          buffers.add(b);
          if (b.label === 'escape candidates') {
            if (b.size !== 16384) throw Error('unexpected candidate buffer size');
          } else seen.copies++;
        }
      });
      wrap(GPUBuffer.prototype, 'destroy', b => buffers.delete(b));
      wrap(GPUDevice.prototype, 'createTexture', (_, tex) => {
        if (tex.format === 'rg32float') textures.add(tex);
      });
      wrap(GPUTexture.prototype, 'destroy', tex => textures.delete(tex));
      wrap(GPUQueue.prototype, 'writeTexture', () => seen.hits++);
    };
    await page.addInitScript(trackCache, 8);
    await page.goto(baseUrl + '/');
    if (!await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()))) {
      t.skip('WebGPU adapter unavailable');
      return;
    }
    async function read() {
      await page.waitForFunction(() => window.FractalViewer?.settled() && !window.seen.buffers.size);
      return page.evaluate(() => {
        const c = document.querySelector('#field');
        const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const same = window.previous?.length === pixels.length && pixels.every((v, i) => v === previous[i]);
        window.previous = pixels;
        return { backend: FractalViewer.getState().backend, hits: seen.hits, copies: seen.copies,
          same, nonblank: new Set(pixels).size > 80 };
      });
    }
    const initial = await read();
    assert.deepEqual(initial, { backend: 'WebGPU', copies: 1, hits: 0, same: false, nonblank: true });
    await page.evaluate(() => {
      window.hide = hidden => {
        Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      hide(true);
    });
    assert.deepEqual(await page.evaluate(() => [seen.buffers.size, seen.textures.size]), [0, 0]);
    await page.evaluate(() => hide(false));
    assert.deepEqual(await read(), { ...initial, hits: 1, same: true });
    await page.evaluate(() => FractalViewer.setView({ ...FractalViewer.getState().view, cx: 0.05 }));
    assert.equal((await read()).copies, 2, 'new centre must render again');
    await page.evaluate(() => FractalViewer.select('julia'));
    assert.equal((await read()).copies, 3, 'new fractal must render again');
    await page.evaluate(() => FractalViewer.reset());
    assert.deepEqual(await read(), { ...initial, hits: 2, copies: 3, same: true });
    await page.setViewportSize({ width: 677, height: 361 });
    await page.waitForFunction(() => FractalViewer.getState().width === 677 && FractalViewer.settled());
    await page.evaluate(() => FractalViewer.reset());
    assert.equal((await read()).copies, 4, 'new viewport must render again');
    await page.evaluate(() => {
      const now = performance.now.bind(performance);
      performance.now = () => now() + 61000;
      FractalViewer.reset();
    });
    assert.equal((await read()).copies, 5, 'expired cache must render again');
    await page.setViewportSize({ width: 2048, height: 1025 });
    await page.waitForFunction(() => FractalViewer.getState().width === 2048 && FractalViewer.settled());
    await page.evaluate(() => FractalViewer.reset());
    const oversized = await read();
    assert.equal(oversized.backend, 'WebGPU');
    assert.equal(oversized.copies, 5, 'readback exceeded 8 MiB');
    assert.deepEqual(kernels, []);
    await page.evaluate(() => FractalViewer.select('fern'));
    await page.waitForFunction(() => FractalViewer.getState().wasmReady && FractalViewer.settled());
    assert.equal(kernels.length, 1);

    const small = await context.newPage();
    small.on('pageerror', e => errors.push(e.message));
    await small.addInitScript(trackCache, 4);
    await small.goto(baseUrl + '/');
    await small.waitForFunction(() => window.FractalViewer?.settled());
    assert.deepEqual(await small.evaluate(() => [FractalViewer.getState().backend, seen.copies]), ['WebGPU', 0]);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('neighbour shader warm-up keeps its deadline during motion and stops on teardown', async () => {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  try {
    // Control both the clock and GPU completion so this also runs on CPU-only CI.
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
    await page.route('**/engine-gpu.js', route => route.fulfill({
      contentType: 'text/javascript',
      body: `
        const source = document.createElement('canvas');
        source.getContext('2d');
        window.warmed = [];
        window.KX = { fieldGPU: {
          start() {}, prepare() {}, release() {}, cancel() {}, after(fn) { fn(); },
          busy: () => false, pending: () => false, canRender: () => true,
          render: () => source, refine(job, palette, done) { done(source); },
          warm(id) { warmed.push(id); }
        } };
      `,
    }));
    await page.goto(baseUrl + '/#f=mandelbrot&z=1&x=-0.74365&y=0.13183');
    const advance = async ms => {
      await page.clock.runFor(ms);
      return page.evaluate(() => window.warmed.splice(0));
    };
    const move = () => page.evaluate(() => FractalViewer.move(300, 160, 0, 0, 1.1));
    assert.deepEqual(await advance(90), []);
    await move();
    assert.deepEqual(await advance(50), []);
    await move();
    assert.deepEqual(await advance(39), []);
    assert.deepEqual(await advance(1), ['julia'], 'motion postponed the original 180 ms deadline');

    const select = id => page.evaluate(id => FractalViewer.select(id), id);
    await select('mandelbrot');
    assert.deepEqual(await advance(90), []);
    await page.evaluate(() => FractalViewer.reset());
    assert.deepEqual(await advance(90), ['julia'], 'reset postponed warm-up on the same fractal');
    assert.deepEqual(await advance(90), [], 'reset scheduled a duplicate warm-up');

    await select('mandelbrot');
    assert.deepEqual(await advance(90), []);
    await select('julia');
    assert.deepEqual(await advance(90), [], 'old fractal warmed after switching');
    assert.deepEqual(await advance(90), ['burning-ship'], 'new fractal did not schedule its neighbour');

    for (const event of ['contextlost', 'visibilitychange', 'pagehide']) {
      await select('mandelbrot');
      assert.deepEqual(await advance(90), []);
      await page.evaluate(event => {
        if (event === 'visibilitychange') Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        const target = event === 'contextlost' ? document.querySelector('#field') :
          event === 'visibilitychange' ? document : window;
        target.dispatchEvent(new Event(event));
        if (event === 'visibilitychange') delete document.hidden;
        if (event === 'contextlost') target.dispatchEvent(new Event('contextrestored'));
      }, event);
      assert.deepEqual(await advance(90), [], event);
      assert.deepEqual(await advance(90), event === 'contextlost' ? ['julia'] : [], event);
    }
    await select('mandelbrot');
    await page.evaluate(() => { KX.fieldGPU.canRender = () => false; });
    await move();
    assert.deepEqual(await advance(200), [], 'pending warm-up survived CPU takeover');
  } finally {
    await page.close();
  }
});

test('a shared dive waits for input, respects reduced motion and lands on the direct image', async () => {
  const { DIVES, encodeViewHash } = require('../viewer.js');
  const route = DIVES[0];
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true,
    isMobile: true, reducedMotion: 'reduce' });
  const settled = () => page.waitForFunction(() => window.FractalViewer?.settled());
  const canvas = () => page.evaluate(() => document.querySelector('#field').toDataURL());
  // A time-sliced survey can change its iteration limit even across two
  // direct opens. Complete the same survey in one pass on both sides.
  await page.route('**/engine-gpu.js', r => r.fulfill({
    contentType: 'text/javascript',
    body: fs.readFileSync(path.join(ROOT, 'engine-gpu.js'), 'utf8')
      .replace('setup(job,palette,3)', 'setup(job,palette,Infinity)'),
  }));
  try {
    await page.goto(baseUrl + '/#dive=' + route.key);
    await settled();
    const depth = () => page.evaluate(() => FractalViewer.getState().dive.depth);
    assert.equal(await depth(), 0);
    assert.equal(await page.textContent('#dive-play'), 'Next');
    await page.tap('#dive-play');
    await settled();
    assert.ok(await depth() > 0);
    assert.equal(await page.evaluate(() => FractalViewer.getState().dive.playing), false);
    await page.tap('#dive-reverse');
    assert.equal(await depth(), 0);
    // Seek close to the target, then exercise the real animation and landing.
    await page.evaluate(() => {
      const slider = document.querySelector('#dive-depth');
      slider.value = 999;
      slider.dispatchEvent(new Event('input'));
    });
    await settled();
    assert.equal(await page.isVisible('#dive-note'), true);
    if (await page.evaluate(() => FractalViewer.getState().backend.startsWith('WebG'))) {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.waitForFunction(() => document.querySelector('#dive-play').textContent === 'Resume');
      await settled();
    }
    await page.tap('#dive-play');
    await settled();
    assert.equal(await depth(), route.depth);
    const landed = await canvas();
    assert.ok(landed.length > 10000);
    await page.goto('about:blank');
    await page.goto(baseUrl + '/' + encodeViewHash(route.target));
    await settled();
    assert.equal(await page.isHidden('#dive-panel'), true);
    assert.ok(landed === await canvas(), 'dive landing differs from the direct link');
  } finally {
    await page.close();
  }
});

test('CPU dives advance on the first click after switching routes or opening a shared link', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 320 }, reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined });
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === 'webgl2' || type === 'webgpu' ? null : getContext.call(this, type, ...args);
    };
  });
  const settled = () => page.waitForFunction(() => window.FractalViewer?.settled());
  const state = () => page.evaluate(() => FractalViewer.getState());
  async function checkSteps(key) {
    await settled();
    const { backend, dive } = await state();
    assert.match(backend, /WASM|JS/);
    assert.equal(dive.key, key);
    assert.equal(dive.playing, false);
    assert.equal(dive.depth, 0);
    assert.equal(await page.textContent('#dive-play'), 'Next');
    assert.equal(await page.textContent('#dive-reverse'), 'Back');
    await page.click('#dive-play');
    await settled();
    const advanced = (await state()).dive;
    assert.ok(advanced.depth > 0);
    assert.equal(advanced.playing, false);
    await page.click('#dive-reverse');
    await settled();
    assert.equal((await state()).dive.depth, 0);
  }
  try {
    await page.goto(baseUrl + '/');
    await settled();
    await page.click('#btn-dive');
    await settled();
    await page.selectOption('#dive-target', 'spiral');
    await checkSteps('spiral');
    await page.goto('about:blank');
    await page.goto(baseUrl + '/#dive=period-148');
    await checkSteps('period-148');
  } finally {
    await page.close();
  }
});

test('live dive pauses, reverses and yields the displayed camera to manual input', async t => {
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
  const state = () => page.evaluate(() => FractalViewer.getState());
  const settled = () => page.waitForFunction(() => window.FractalViewer?.settled());
  try {
    await page.goto(baseUrl + '/');
    await settled();
    assert.equal((await state()).dive, null);
    await page.focus('#btn-dive');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => FractalViewer.getState().dive?.depth > 0.3 ||
      document.querySelector('#dive-play').textContent === 'Next');
    if ((await state()).dive.depth === 0) {
      assert.match((await state()).backend, /WASM|JS/);
      return t.skip('No GPU for continuous playback');
    }
    await page.keyboard.press('Space');
    await settled();
    const paused = await state();
    assert.equal(paused.dive.playing, false);
    await page.click('#dive-reverse');
    await page.waitForFunction(d => FractalViewer.getState().dive.depth < d, paused.dive.depth);
    await page.mouse.move(320, 155);
    await page.mouse.wheel(0, -120);
    await page.waitForFunction(() => !FractalViewer.getState().dive);
    await settled();
    const manual = await state();
    assert.ok(manual.view.span < 3.4 && manual.view.span > 0.1);
    assert.ok(page.url().includes('wide=1'));
    await page.reload();
    await settled();
    assert.equal((await state()).view.zoom, manual.view.zoom);
  } finally {
    await page.close();
  }
});

test('WebGPU geometry motion follows the camera and hands back to the settled renderer', async t => {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(baseUrl + '/#f=fern&x=0&y=0&z=1');
    if (!(await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter())))) {
      return t.skip('WebGPU adapter unavailable');
    }
    await page.waitForFunction(() => window.FractalViewer?.settled());
    for (const id of ['fern', 'sierpinski', 'tree']) {
      const result = await page.evaluate(async id => {
        const viewer = FractalViewer;
        const field = document.querySelector('#field');
        const frame = () => new Promise(requestAnimationFrame);
        const ctx = new OffscreenCanvas(80,45).getContext('2d', { willReadFrequently: true });
        ctx.imageSmoothingQuality = 'high';
        function sample() {
          ctx.drawImage(field, 0, 0, 80, 45);
          return ctx.getImageData(0, 0, 80, 45).data;
        }
        viewer.select(id);
        while (!viewer.settled()) await frame();
        // Allow asynchronous pipeline creation, without accepting a CPU-only run.
        for (let i = 0; i < 120; i++) {
          viewer.move(450, 250, 0, 0, i % 2 ? .99 : 1/.99);
          await frame();
          if (viewer.getState().backend === 'WebGPU') break;
        }
        const during = viewer.getState();
        const motion = sample();
        while (!viewer.settled()) await frame();
        const still = sample();
        let total = 0, signal = 0, error = 0;
        for (let i = 0; i < still.length; i += 4) {
          total += Math.max(0, still[i + 1] - 15);
          signal += Math.max(0, motion[i + 1] - 15);
          error += Math.abs(still[i + 1] - motion[i + 1]);
        }
        return { during: during.backend, after: viewer.getState().backend,
          total, ratio: signal / total, error: error / (80 * 45) };
      }, id);
      const label = id + ' ' + JSON.stringify(result);
      assert.equal(result.during, 'WebGPU', label);
      assert.match(result.after, /WASM|JS/, label);
      assert.ok(result.total > 1000 && result.ratio > .65 && result.ratio < 1.35 && result.error < 9, label);
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('demo compares live workers, keeps the camera and labels unavailable backends', async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
    await page.goto(baseUrl + '/demo/index.html');
    for (const repo of ['fractal-renderer', 'kxnar.github.io']) {
      const link = page.locator('nav a[href="https://github.com/Kxnar/' + repo + '"]');
      const box = await link.boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= 640 && box.x >= 0 && box.x + box.width <= 360);
    }
    await page.waitForSelector('#play:enabled');
    assert.equal(await page.textContent('#stage'), 'WebAssembly');
    await page.click('#play');
    await page.waitForFunction(() => ['first', 'next'].every(id =>
      parseInt(document.getElementById(id + '-count').textContent) > 0));
    await page.click('#play');
    const zoom = await page.inputValue('#position');
    await page.click('[data-stage="preview"]');
    await page.waitForSelector('#play:enabled');
    assert.equal(await page.inputValue('#position'), zoom);
    await page.waitForFunction(() => document.getElementById('next').getContext('2d')
      .getImageData(240, 150, 1, 1).data[3] === 255);
    await page.click('[data-stage="webgpu"]');
    await page.waitForSelector('[data-stage="webgpu"]:disabled');
    assert.match(await page.textContent('#status'), /WebGPU is unavailable/);
    assert.equal(await page.textContent('#stage'), 'JS preview');
    await page.route('**/6f0eab1.wasm', route => route.abort());
    await page.click('[data-stage="wasm"]');
    await page.waitForSelector('[data-stage="wasm"]:disabled');
    await page.waitForSelector('#play:enabled');
    assert.equal(await page.textContent('#stage'), 'JS preview');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('demo keeps both sides on the chosen fractal and offers only applicable stages', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
    await page.goto(baseUrl + '/demo/index.html');
    const ids = await page.locator('#fractal option').evaluateAll(options => options.map(o => o.value));
    assert.deepEqual(ids.sort(), require('../viewer.js').FRACTALS.map(f => f.id).sort());
    for (const id of ids) {
      const geometry = ['tree', 'fern', 'sierpinski'].includes(id);
      await page.selectOption('#fractal', id);
      await page.waitForSelector('#play:enabled');
      const available = await page.locator('#stages button:visible').evaluateAll(items => items.map(b => b.dataset.stage));
      assert.deepEqual(available, [
        'preview', ...(id === 'tree' ? [] : ['wasm']), geometry ? 'motion' : 'webgl2', 'webgpu',
      ]);
      if (geometry) {
        assert.match(await page.textContent('#status'), /WebGPU is unavailable.*CPU motion/);
      }
      assert.equal(await page.inputValue('#position'), '0');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
      await page.click('#play');
      await page.waitForFunction(() => ['first','next'].every(side =>
        parseInt(document.querySelector('#' + side + '-count').textContent) > 0));
      await page.locator('#position').evaluate(slider => {
        slider.value = 1000;
        slider.dispatchEvent(new Event('input'));
      });
      await page.waitForFunction(() => !first.busy && !next.busy);
      assert.equal(await page.textContent('output'), geometry ? '12×' : '256×');
      assert.ok(await page.evaluate(() => [first, next].every(side => {
        const pixels = side.ctx.getImageData(0, 0, 480, 300).data;
        return pixels.some((v, i) => i % 4 === 1 && v > 60);
      })), id + ' lost its shape at the end of the zoom');
    }
    await page.click('[data-stage="preview"]');
    for (const id of ['fern','julia','tree']) await page.selectOption('#fractal', id);
    await page.waitForSelector('#play:enabled');
    assert.equal(await page.textContent('#stage'), 'JS preview');
    assert.equal(await page.getAttribute('#first','aria-label'), 'Original Branching Tree render');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('deep presets settle through WASM strips with the GPU unavailable', async () => {
  const page = await browser.newPage({ viewport: { width: 480, height: 288 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.route('**/engine-gpu.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 6 });
      Object.defineProperty(navigator, 'deviceMemory', { value: 8 });
    });
    await page.goto(baseUrl + '/');
    await page.waitForFunction(() => window.FractalViewer?.getState().wasmReady && FractalViewer.settled());
    for (const [name, id, zoom] of [
      ['Tricorn coastline', 'tricorn', 1e90],
      ['Period-60 minibrot', 'mandelbrot', 1.4e7],
      ['Burning Ship bow', 'burning-ship', 1e8],
    ]) {
      await page.click('#btn-locations');
      await page.locator('.loc-btn').filter({ hasText: name }).click();
      await page.waitForFunction(z => FractalViewer.settled() && FractalViewer.getState().view.zoom === z, zoom);
      const state = await page.evaluate(() => {
        const { backend, view, renderSize } = FractalViewer.getState();
        const field = document.querySelector('#field');
        const pixels = field.getContext('2d').getImageData(0, 0, field.width, field.height).data;
        return { backend, id: view.id, renderSize, colours: new Set(new Uint32Array(pixels.buffer)).size };
      });
      assert.equal(state.id, id);
      assert.equal(state.backend, 'WASM (3 workers)');
      assert.deepEqual(state.renderSize, [480, 288]);
      assert.ok(state.colours > 100, name + ' lacks detail');
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});
