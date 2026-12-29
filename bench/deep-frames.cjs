'use strict';
// Measure the production worker with both binaries in one Chromium process.
// Times include dispatch, survey, rendering, shading and buffer transfer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const { ROOT, startStaticServer, summarize } = require('./common.cjs');
const { injectBenchHarness } = require('./bench-workers.cjs');
const { baseline, kernels } = require('./deep-accuracy.cjs');
const { DEEP_LOCATIONS, locationToView } = require('../viewer.js');
const { parse } = require('../test/make-truth.cjs');
const truth = require('../test/truth.json');
const viewer = process.argv.includes('--viewer');
const [w, h] = viewer ? [640, 360] : [320, 180];
const rounds = 9;
const reverse = process.argv.includes('--reverse');
function order(round) {
  const first = (round & 1) ^ Number(reverse);
  return [first, 1-first];
}

async function open(browser, url, kernel) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, reducedMotion: 'reduce' });
  // If a WASM trap caused a JS fallback the timing must be discarded.
  const source = injectBenchHarness(fs.readFileSync(ROOT + '/viewer.js', 'utf8'));
  const check = 'const limit=renderField._lastLimit||0;';
  assert(source.includes(check));
  if (!viewer) await page.route('**/viewer.js', r => r.fulfill({ contentType: 'text/javascript',
    body: source.replace(check, 'const limit=renderField._w ? renderField._lastLimit : 0;') }));
  await page.route('**/engine-gpu.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/kernels.wasm', r => r.fulfill({ contentType: 'application/wasm', body: kernel }));
  await page.goto(url);
  await page.waitForFunction(() => window.FractalViewer?.getState().wasmReady && FractalViewer.settled());
  return page;
}

async function measure(pages, job) {
  const samples = [[], []], limits = [], frames = [];
  for (let r = -2; r < rounds; r++) {
    for (const k of order(r)) {
      const { ms, limit } = await pages[k].evaluate(async job => {
        const { pixels, ms, limit } = await __workerBench.runFrame(job, true);
        window.lastFrame = pixels;
        return { ms, limit };
      }, job);
      assert(limit > 0, 'missing WASM result');
      limits[k] ??= limit;
      assert.equal(limit, limits[k], 'survey changed between runs');
      if (r >= 0) samples[k].push(ms);
    }
  }
  // Read the last frames outside the timed intervals.
  for (const page of pages) {
    const encoded = await page.evaluate(() => {
      let s = '';
      for (let i = 0; i < lastFrame.length; i += 8192)
        s += String.fromCharCode(...lastFrame.subarray(i, i + 8192));
      return btoa(s);
    });
    frames.push(Buffer.from(encoded, 'base64'));
  }
  const [a, b] = frames;
  assert.equal(a.length, w*h*4);
  assert.equal(b.length, a.length);
  let changed = 0, over2 = 0;
  for (let i = 0; i < a.length; i += 4) {
    assert(a[i+3] === 255 && b[i+3] === 255);
    const diff = Math.max(...[0,1,2].map(c => Math.abs(a[i+c] - b[i+c])));
    changed += diff > 0;
    over2 += diff > 2;
  }
  const [before, after] = samples.map(s => summarize(s).median);
  return { limits, before, after, changed, over2, ms: samples.map(s => s.map(v => +v.toFixed(2))) };
}

// Exercise the unmodified viewer and its scheduling policy. Include previews,
// survey, strip assembly and canvas update. The compositor isn't timed.
async function locations(pages) {
  const rows = DEEP_LOCATIONS.filter(s => s.id !== 'newton').map(s => ({
    scene: s.name, id: s.id, zoom: s.zoom, ms: [[], []],
  }));
  let backend;
  for (let r = -1; r < rounds; r++) {
    for (const row of rows) for (const k of order(r)) {
      const result = await pages[k].evaluate(name => new Promise((resolve, reject) => {
        const button = [...document.querySelectorAll('.loc-btn')].find(b => b.querySelector('.loc-name').textContent === name);
        const start = performance.now();
        button.click();
        const timeout = setTimeout(() => reject(Error('did not settle ' + name)), 30000);
        const off = FractalViewer.onChange(s => {
          if (!s.settled) return;
          clearTimeout(timeout);
          resolve({ id: s.view.id, zoom: s.view.zoom, size: s.renderSize, backend: s.backend, ms: performance.now()-start });
          queueMicrotask(() => off());
        });
      }), row.scene);
      assert.equal(result.id, row.id);
      assert.equal(result.zoom, row.zoom);
      assert.deepEqual(result.size, [w, h]);
      assert.match(result.backend, /^WASM/);
      backend ??= result.backend;
      assert.equal(result.backend, backend);
      if (r >= 0) row.ms[k].push(+result.ms.toFixed(2));
    }
    console.error('Location pass', r+1, backend);
  }
  return rows.map(row => ({ ...row, backend, before: summarize(row.ms[0]).median, after: summarize(row.ms[1]).median }));
}

async function frames(pages) {
  const rows = [];
  const scenes = DEEP_LOCATIONS.filter(s => s.id !== 'newton').map(s => [s.name, locationToView(s)]);
  // All miniature views and all deep descents, including locations used
  // as presets. The corpus truncates the centre and the viewer rounds it.
  for (const [i, s] of truth.entries()) {
    if (!(s.name.startsWith('period ') || (s.name === 'descent' && s.zoom > 1e5))) continue;
    const { id, span, zoom } = s, fx = parse(s.x), fy = parse(s.y);
    scenes.push([i, { id, span, zoom, fx, fy, cx: Number(fx)/2**448, cy: Number(fy)/2**448 }]);
  }
  for (const [scene, view] of scenes) {
    const result = await measure(pages, { ...view, w, h });
    rows.push({ scene, id: view.id, zoom: view.zoom, ...result });
    console.error(scene, view.id, result.before, result.after, result.limits.join('/'));
  }
  return rows;
}

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  const server = await startStaticServer();
  try {
    const pages = [];
    for (const k of order(0)) pages[k] = await open(browser, 'http://127.0.0.1:' + server.address().port, kernels[k]);
    const load = [os.loadavg()[0]];
    const rows = viewer ? await locations(pages) : await frames(pages);
    load.push(os.loadavg()[0]);
    const sha256 = kernels.map(bytes => createHash('sha256').update(bytes).digest('hex'));
    const info = { baseline, sha256, cpu: os.cpus()[0].model, load, chromium: browser.version(), w, h, rounds, ...(reverse && { reverse }) };
    console.log(JSON.stringify({ ...info, rows }).replaceAll('{"scene":', '\n{"scene":'));
  } finally {
    await browser.close();
    server.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
