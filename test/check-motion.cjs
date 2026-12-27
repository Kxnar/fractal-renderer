'use strict';

// Optional timing-sensitive check. Compare delayed CPU previews to the same
// cameras at rest. Run with node test/check-motion.cjs --preview-delay 40.
const { chromium } = require('playwright');
const { parseArg, startStaticServer, launchArgs } = require('../bench/common.cjs');
const scene = require('./truth.json').find(s => s.name === 'opening' && s.id === 'mandelbrot' && s.zoom === 400);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, args: launchArgs() });
  const server = await startStaticServer();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await page.route('**/engine-gpu.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
    if (parseArg('viewer')) await page.route('**/viewer.js', r => r.fulfill({ path: parseArg('viewer') }));
    await page.addInitScript(delay => {
      window.Worker = class extends Worker {
        set onmessage(fn) {
          super.onmessage = fn && (e => {
            if (e.data.job?.preview) setTimeout(() => { if (super.onmessage) fn(e); }, delay);
            else fn(e);
          });
        }
        get onmessage() { return super.onmessage; }
      };
    }, Number(parseArg('preview-delay', 40)));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.waitForFunction(() => window.FractalViewer?.settled() && FractalViewer.getState().wasmReady);
    const rows = await page.evaluate(async start => {
      const field = document.querySelector('#field');
      const frame = () => new Promise(requestAnimationFrame);
      const settle = async () => {
        const deadline = performance.now() + 20000;
        while (!FractalViewer.settled()) {
          if (performance.now() > deadline) throw Error('CPU failed to settle');
          await frame();
        }
        await frame();
      };
      const w = Math.round(innerWidth / 24), h = Math.round(innerHeight / 24);
      const ctx = new OffscreenCanvas(w * 4, h * 4).getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      function shot() {
        ctx.drawImage(field, 0, 0, w * 4, h * 4);
        const pixels = ctx.getImageData(0, 0, w * 4, h * 4).data;
        const blocks = new Float32Array(w * h * 3);
        for (let y = 0; y < h * 4; y++) for (let x = 0; x < w * 4; x++) {
          const k = ((y >> 2) * w + (x >> 2)) * 3;
          for (let c = 0; c < 3; c++) blocks[k + c] += pixels[(y * w * 4 + x) * 4 + c] / 16;
        }
        return blocks;
      }
      field.setPointerCapture = () => {};
      const touch = (type, pointerId, clientX, clientY) => field.dispatchEvent(
        new PointerEvent(type, { pointerId, pointerType: 'touch', clientX, clientY })
      );
      const rows = [];
      for (const gesture of ['pinch reversal', 'fast zoom out']) {
        FractalViewer.setView(start);
        await settle();
        const samples = [];
        const pinch = gesture === 'pinch reversal', steps = pinch ? 72 : 24;
        for (let i = 0; i <= steps; i++) {
          if (pinch) {
            const g = innerHeight * 0.4 / 9 * 9 ** (0.5 - 0.5 * Math.cos(3 * Math.PI * i / steps));
            const x = innerWidth * (0.5 + 0.1 * Math.sin(i * 0.1)), y = innerHeight * 0.45;
            touch(i ? 'pointermove' : 'pointerdown', 1, x - g, y - g * 0.6);
            touch(i ? 'pointermove' : 'pointerdown', 2, x + g, y + g * 0.6);
          } else if (i) {
            field.dispatchEvent(new WheelEvent('wheel', {
              deltaY: 90, clientX: innerWidth * 0.4, clientY: innerHeight * 0.6, cancelable: true,
            }));
          }
          if (!i) continue;
          await frame();
          const pixels = shot();
          if (i % (steps / 8) === 0) samples.push({ pixels, view: FractalViewer.getState().view });
        }
        if (pinch) {
          touch('pointerup', 1, 0, 0);
          touch('pointerup', 2, 0, 0);
        }
        await settle();
        let worst = 0;
        for (const { view, pixels } of samples) {
          FractalViewer.setView(view);
          await settle();
          const final = shot();
          let off = 0;
          for (let k = 0; k < final.length; k += 3) {
            if ([0, 1, 2].some(c => Math.abs(final[k + c] - pixels[k + c]) > 48)) off++;
          }
          worst = Math.max(worst, off / (w * h));
        }
        rows.push({ gesture, worst });
      }
      return rows;
    }, { id: scene.id, cx: +scene.x, cy: +scene.y, zoom: scene.zoom, span: scene.span });
    for (const row of rows) {
      console.log(row.gesture, 'worst share of mismatched blocks', (100 * row.worst).toFixed(1) + '%');
      if (row.worst > 0.12) process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
