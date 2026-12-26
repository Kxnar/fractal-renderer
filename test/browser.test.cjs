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

function launchArgs() {
  if (process.env.CHROME && !process.env.CI) {
    return [
      '--enable-unsafe-webgpu',
      '--ignore-gpu-blocklist',
      '--enable-features=Vulkan',
      '--use-angle=vulkan',
      '--enable-gpu',
    ];
  }
  return [];
}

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
      await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled(), { timeout: 20000 });
      const s0 = await page.evaluate(() => window.FractalViewer.getState());
      const timingNote = s0.frameMs === null ? 'gpu completion not exposed' : `${s0.frameMs.toFixed(1)} ms`;
      t.diagnostic(`${mode.name}: dendrite settled on backend="${s0.backend}" (${timingNote})`);
      if (s0.backend === 'WebGPU') {
        // Without fieldGPU.finished(), submission time must never be displayed as a render time.
        const timeHidden = await page.evaluate(() => document.querySelector('#stat-time').hidden);
        assert.equal(timeHidden, true, 'WebGPU submission time must not be shown as render time');
      }
      if (mode.disableGPU && !mode.blockWasm) {
        assert.match(s0.backend, /WASM/, `expected WASM backend in ${mode.name}, got ${s0.backend}`);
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
        window.paints.length = 0;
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
          partial: window.paints.filter(p => p.partial).length,
          minColumns: Math.floor(Math.min(...window.paints.map(p => p.columns))),
        };
      });

      assert.equal(result.partial, 0, `partial frame exposed during pan for ${id}`);
      assert.ok(result.updates >= 30, `pan stalled for ${id}: updates=${result.updates}`);
      await page.waitForFunction(() => window.FractalViewer.settled(), { timeout: 20000 });
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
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
      await page.goto(baseUrl + '/' + before.hash);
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
    await page.evaluate(() => window.FractalViewer.select('mandelbrot'));
    await page.waitForFunction(
      () => window.FractalViewer.settled() && window.FractalViewer.getState().fractal.id === 'mandelbrot',
      { timeout: 20000 }
    );
    const state = await page.evaluate(() => window.FractalViewer.getState());
    assert.equal(state.fractal.id, 'mandelbrot');
    assert.ok(state.renderSize[0] > 0 && state.renderSize[1] > 0);
    assert.deepEqual(errors, [], `page errors on file://: ${errors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `console errors on file://: ${consoleErrors.join('; ')}`);
    assert.deepEqual(failedRequests, [], `failed requests on file://: ${failedRequests.join('; ')}`);
  } finally {
    await context.close();
  }
});
