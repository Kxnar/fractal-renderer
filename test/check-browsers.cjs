'use strict';

const assert = require('node:assert/strict');
const pw = require('playwright');
const { startStaticServer } = require('../bench/common.cjs');
const { FRACTALS } = require('../viewer.js');

async function check(browser, engine, url, phone, fallback) {
  // Firefox supports the touch, viewport and DPR settings, but not isMobile.
  // At 1280×720 the pinch can take over 30 s on a single WASM worker (32,768 iterations).
  const profile = phone ? { ...pw.devices['iPhone 13'], isMobile: engine === 'webkit' }
    : { viewport: fallback ? { width: 640, height: 360 } : { width: 960, height: 540 } };
  const page = await browser.newPage({ ...profile, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  if (fallback) await page.addInitScript(mode => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === 'webgpu' || type === 'webgl2' ? null : get.call(this, type, ...args);
    };
    if (mode === 'JS') {
      WebAssembly.compileStreaming = WebAssembly.compile = async () => {
        throw new WebAssembly.CompileError('SIMD unavailable');
      };
    }
  }, fallback);

  async function frame(id) {
    await page.waitForFunction(id => {
      const state = FractalViewer.getState();
      return state.settled && state.view.id === id;
    }, id);
    const result = await page.evaluate(() => {
      const { backend, wasmReady, view } = FractalViewer.getState();
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(document.querySelector('#field'), 0, 0, 80, 48);
      const colors = new Set(ctx.getImageData(0, 0, 80, 48).data).size;
      return { backend, wasmReady, colors, zoom: view.zoom, cx: view.cx };
    });
    assert(result.colors > 15, id + ' is blank');
    assert.deepEqual(errors, []);
    return result;
  }

  try {
    await page.goto(url);
    const first = await frame('dendrite');
    if (fallback === 'WASM' || (!fallback && first.backend.startsWith('JS'))) {
      // A settled JS opening can precede compilation. Check the next CPU frame.
      await page.waitForFunction(() => FractalViewer.getState().wasmReady);
    }
    if (fallback) {
      await page.evaluate(() => FractalViewer.select('mandelbrot'));
      const next = await frame('mandelbrot');
      console.log(engine, fallback, next.backend);
      assert(next.backend.startsWith(fallback), next.backend);
      assert.equal(next.wasmReady, fallback === 'WASM');
      return;
    }
    console.log(engine, phone ? 'phone' : 'desktop', 'auto', first.backend);
    const click = selector => phone ? page.tap(selector) : page.click(selector);
    for (const { id } of FRACTALS.slice(1)) {
      await click('#btn-next');
      const next = await frame(id);
      if (id === 'mandelbrot') assert.match(next.backend, /^(WebGL2|WebGPU|WASM)/);
    }
    await click('#btn-prev');
    await frame('sierpinski');
    await page.evaluate(() => FractalViewer.select('burning-ship'));
    await frame('burning-ship');

    // Force input to overtake an opening. A replaced GPU refinement never calls done.
    await page.evaluate(() => {
      const gpu = window.KX?.fieldGPU, refine = gpu?.refine;
      if (refine) gpu.refine = () => {};
      try { FractalViewer.reset(); } finally { if (refine) gpu.refine = refine; }
      const field = document.querySelector('#field');
      const touch = (type, pointerId, clientX) => field.dispatchEvent(
        new PointerEvent(type, { pointerId, pointerType: 'touch', clientX, clientY: 200 })
      );
      // Synthetic pointer IDs cannot be captured by the browser.
      field.setPointerCapture = () => {};
      try {
        touch('pointerdown', 1, 130);
        touch('pointerdown', 2, 210);
        touch('pointermove', 2, 270);
        touch('pointerup', 1, 130);
        touch('pointerup', 2, 270);
      } finally { delete field.setPointerCapture; }
    });
    const pinch = await frame('burning-ship');
    assert(pinch.zoom > 1);
    await page.mouse.move(135, 200);
    await page.mouse.down();
    await page.mouse.move(180, 235, { steps: 4 });
    await page.mouse.up();
    const pan = await frame('burning-ship');
    assert.notEqual(pan.cx, pinch.cx);
    await page.dispatchEvent('#field', 'wheel', { deltaY: -120, clientX: 160, clientY: 230 });
    assert((await frame('burning-ship')).zoom > pan.zoom);
    for (const zoom of [1e12, 1e60]) {
      await page.evaluate(zoom => FractalViewer.setView({ id: 'burning-ship', zoom, cx: -2, cy: 0 }), zoom);
      assert.equal((await frame('burning-ship')).zoom, zoom);
    }
    // Switching headless pages doesn't reliably emit visibilitychange.
    const hidden = await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      const settled = FractalViewer.settled();
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
      return !settled;
    });
    assert(hidden);
    assert.equal((await frame('burning-ship')).zoom, 1e60);
    await click('#btn-reset');
    assert.equal((await frame('burning-ship')).zoom, 1);
  } finally {
    await page.close();
  }
}

(async () => {
  const server = await startStaticServer();
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  try {
    for (const engine of process.argv.length > 2 ? process.argv.slice(2) : ['firefox', 'webkit']) {
      const browser = await pw[engine].launch({
        executablePath: engine === 'webkit' ? process.env.WEBKIT_EXECUTABLE_PATH : undefined,
      });
      try {
        for (const phone of [false, true]) await check(browser, engine, url, phone);
        for (const mode of ['WASM', 'JS']) await check(browser, engine, url, false, mode);
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.close();
  }
})();
