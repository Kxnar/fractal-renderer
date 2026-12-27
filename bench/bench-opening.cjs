'use strict';

// CHROME=/path/to/chromium node bench/bench-opening.cjs [--root path] [--json path]
// Use fresh browsers and capture the compositor, since submitting the last draw
// and presenting its pixels can be separated by multiple animation frames.
const { chromium } = require('playwright');
const { loadavg } = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, parseArg, startStaticServer, launchArgs } = require('./common.cjs');
const { FRACTALS } = require('../viewer.js');

async function measure(base, id) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || undefined,
    args: launchArgs(),
    env: { ...process.env, MESA_SHADER_CACHE_DISABLE: 'true' },
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    const cdp = await page.context().newCDPSession(page);
    const frames = [];
    cdp.on('Page.screencastFrame', f => {
      frames.push({ timestamp: f.metadata.timestamp * 1000, data: f.data });
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await page.addInitScript(() => {
      window.restores = 0;
      if (!navigator.gpu) return;
      const request = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = async function (...args) {
        return window.device = await request.apply(this, args);
      };
      const write = GPUQueue.prototype.writeTexture;
      GPUQueue.prototype.writeTexture = function (...args) {
        window.restores++;
        return write.apply(this, args);
      };
    });
    const { cx, cy } = FRACTALS.find(f => f.id === id);
    const rows = [];
    for (const visit of ['cold', 'reset']) {
      if (visit === 'reset') {
        // Make the starting pixels distinct from the cached ones.
        await page.evaluate(() => FractalViewer.zoomBy(1.65));
        await page.waitForFunction(() => FractalViewer.getState().view.zoom > 1 && FractalViewer.settled());
      }
      frames.length = 0;
      const load = loadavg();
      await cdp.send('Page.startScreencast', { format: 'png', maxWidth: 480, maxHeight: 270, everyNthFrame: 1 });
      if (visit === 'cold') await page.goto(base + '/#f=' + id + '&z=1&x=' + cx + '&y=' + cy, { waitUntil: 'commit' });
      const result = await page.evaluate(async visit => {
        const start = visit === 'cold' ? 0 : performance.now();
        if (visit === 'reset') FractalViewer.reset();
        const elapsed = () => performance.now() - start;
        while (!window.FractalViewer?.settled()) {
          if (elapsed() > 20000) throw Error('Opening stalled');
          await new Promise(requestAnimationFrame);
        }
        const sharp = elapsed();
        const { backend, renderSize } = FractalViewer.getState();
        if (backend === 'WebGPU') await window.device.queue.onSubmittedWorkDone();
        return { epoch: performance.timeOrigin + start, sharp, backend, renderSize,
          drain: backend === 'WebGPU' ? elapsed() : null, restores: window.restores };
      }, visit);
      // Force another settled capture by changing only a control outside the crop.
      await page.waitForTimeout(250);
      await page.evaluate(() => { document.querySelector('#btn-theme').style.opacity = '0.8'; });
      await page.waitForTimeout(200);
      await cdp.send('Page.stopScreencast');
      await page.evaluate(() => { document.querySelector('#btn-theme').style.opacity = ''; });
      // A more expensive PNG can arrive after the next compositor frame.
      const shots = frames.filter(f => f.timestamp >= result.epoch).sort((a, b) => a.timestamp - b.timestamp);
      const same = await page.evaluate(async images => {
        const c = document.createElement('canvas');
        c.width = 320;
        c.height = 160;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        const crops = [];
        for (const data of images) {
          const bytes = Uint8Array.from(atob(data), x => x.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          ctx.drawImage(image, -80, -55);
          image.close();
          crops.push(ctx.getImageData(0, 0, 320, 160).data);
        }
        const last = crops.at(-1);
        if (!last || new Set(last).size < 40) throw Error('Missing or blank compositor capture');
        return crops.map(p => p.every((v, k) => v === last[k]));
      }, shots.map(f => f.data));
      if (!same.at(-2)) throw Error('Missing second settled frame for ' + id + ' ' + visit);
      const visible = shots[same.lastIndexOf(false) + 1].timestamp - result.epoch;
      rows.push({ id, visit, load, ...result, visible, frames: shots.map((f, i) => [f.timestamp - result.epoch, same[i]]) });
      console.log(id, visit, result.backend, 'sharp / queue / first settled capture (ms)',
        ...[result.sharp, result.drain, visible].map(n => n?.toFixed(1) ?? '-'), 'restores', result.restores);
    }
    return rows;
  } finally {
    await browser.close();
  }
}

(async () => {
  const server = await startStaticServer(path.resolve(parseArg('root', ROOT)));
  try {
    const report = [];
    for (const id of parseArg('ids', 'mandelbrot,julia,burning-ship').split(',')) {
      report.push(...await measure('http://127.0.0.1:' + server.address().port, id));
    }
    const file = parseArg('json');
    if (file) fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  } finally {
    server.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
