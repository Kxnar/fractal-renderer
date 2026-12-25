'use strict';

// Worker pool benchmark in Chromium: 1 WASM worker vs interleaved strip worker pool.
// Measures dispatch through final buffer assembly, asserting identical SHA-256 output.
// Usage: node bench/bench-workers.cjs [--rounds 5]

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { fixtures, fixed } = require('../test/fractal-fixtures.cjs');

const ROOT = path.resolve(__dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
};

function quantile(arr, q) {
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
}

function summarize(times) {
  const s = times.slice().sort((a, b) => a - b);
  const p25 = quantile(s, 0.25);
  const p50 = quantile(s, 0.5);
  const p75 = quantile(s, 0.75);
  return {
    median: +p50.toFixed(2),
    iqr: +(p75 - p25).toFixed(2),
    min: +s[0].toFixed(2),
    max: +s[s.length - 1].toFixed(2),
  };
}

function startStaticServer() {
  const server = http.createServer((req, res) => {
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
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function runWorkersBench({ rounds = 5, silent = false } = {}) {
  const server = await startStaticServer();
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const browserVersion = browser.version();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 500 }, reducedMotion: 'reduce' });
    page.on('pageerror', e => { throw e; });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });
    });
    await page.goto(baseUrl + '/');
    await page.waitForFunction(() => window.FractalViewer && window.FractalViewer._bench.wasmReady(), { timeout: 20000 });
    await page.waitForFunction(() => window.FractalViewer.settled(), { timeout: 20000 });

    const scenes = [...fixtures, ['burning-ship', 0.069, '-2.0', '0.0'], ['tricorn', 2.94, '-2.0', '0.0']];
    const rows = [];
    let poolWorkers = 0;

    for (const [id, initial, x, y] of scenes) {
      for (const zoom of [1024, 1e100]) {
        const job = {
          id,
          w: 801,
          h: 451,
          zoom,
          cx: +x,
          cy: +y,
          span: initial / zoom,
          preview: false,
        };
        if (zoom > 1e5) {
          job.fx = String(fixed(x));
          job.fy = String(fixed(y));
        }
        const times = [[], []];
        for (let i = -1; i < rounds; i++) {
          const pair = [];
          for (const k of [i & 1, 1 - (i & 1)]) {
            const serial = k === 0;
            pair[k] = await page.evaluate(
              async ({ job, serial }) => {
                const j = { ...job };
                if (j.fx !== undefined) {
                  j.fx = BigInt(j.fx);
                  j.fy = BigInt(j.fy);
                }
                const { pixels, ms } = await window.FractalViewer._bench.runFrame(j, serial);
                const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels))).join(',');
                return { ms, hash, workers: window.FractalViewer._bench.workerCount() };
              },
              { job, serial }
            );
            if (!serial) poolWorkers = Math.max(poolWorkers, pair[k].workers);
            if (i >= 0) times[k].push(pair[k].ms);
          }
          assert.equal(pair[0].hash, pair[1].hash, `hash mismatch ${id} ${zoom}`);
        }
        const serial = summarize(times[0]);
        const pool = summarize(times[1]);
        const speedup = +(serial.median / pool.median).toFixed(2);
        const row = { id, zoom, size: [801, 451], rounds, workers: poolWorkers, serial, pool, speedup };
        rows.push(row);
        if (!silent) {
          console.log(
            `${id.padEnd(13)} ${zoom.toExponential(0).padEnd(6)} 1-worker ${serial.median.toFixed(1)}±${serial.iqr.toFixed(1)} ms  ` +
              `${poolWorkers}-workers ${pool.median.toFixed(1)}±${pool.iqr.toFixed(1)} ms  ${speedup.toFixed(2)}x`
          );
        }
      }
    }
    return { size: [801, 451], rounds, workers: poolWorkers, browserVersion, rows };
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

if (require.main === module) {
  const idx = process.argv.indexOf('--rounds');
  const rounds = idx >= 0 ? Number(process.argv[idx + 1]) : 5;
  runWorkersBench({ rounds }).catch(e => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { runWorkersBench };
