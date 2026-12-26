'use strict';

// Worker pool benchmark in Chromium: 1 WASM worker vs interleaved strip worker pool.
// Measures dispatch through final buffer assembly, asserting identical SHA-256 output.
// Injects the timing harness via Playwright route interception so production viewer.js
// carries no benchmark hooks, and requires >= 2 actual participating workers before
// reporting a speedup.
// Usage: node bench/bench-workers.cjs [--rounds 5]

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { fixtures, fixed } = require('../test/fractal-fixtures.cjs');
const { ROOT, parseArg, summarize, startStaticServer } = require('./common.cjs');

function injectBenchHarness(viewerSrc) {
  const anchor = '    // Boot\n    startWasm();';
  assert.ok(viewerSrc.includes(anchor), 'bench-workers.cjs: could not find Boot anchor in viewer.js');
  const harness = `    let __benchHook = null;
    const __origComplete = complete;
    complete = function (job, result, ms) {
      if (__benchHook) {
        inFlight = null;
        const hook = __benchHook;
        __benchHook = null;
        hook(job, result);
        return;
      }
      return __origComplete(job, result, ms);
    };
    window.__workerBench = {
      runFrame(job, serial = false) {
        return new Promise(resolve => {
          if (!worker) startWorker();
          const t0 = performance.now();
          if (serial && worker) {
            const orig = worker.onmessage;
            worker.onmessage = ({ data }) => {
              worker.onmessage = orig;
              resolve({ pixels: data.result, ms: performance.now() - t0, workersUsed: 1 });
            };
            worker.postMessage(job);
            return;
          }
          job.started = t0;
          __benchHook = (j, pixels) => {
            const used = typeof j._parallel === 'number' && j._parallel >= 2 ? j._parallel : 1;
            resolve({ pixels, ms: performance.now() - t0, workersUsed: used });
          };
          if (worker) {
            inFlight = job;
            if (!parallelRender(job)) {
              job._parallel = 1;
              worker.postMessage(job);
            }
          } else {
            const pixels = renderJob(job);
            __benchHook = null;
            resolve({ pixels, ms: performance.now() - t0, workersUsed: 0 });
          }
        });
      },
    };

${anchor}`;
  return viewerSrc.replace(anchor, harness);
}

async function runWorkersBench({ rounds = 5, silent = false } = {}) {
  const server = await startStaticServer();
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const browserVersion = browser.version();
  const viewerSrc = injectBenchHarness(fs.readFileSync(path.join(ROOT, 'viewer.js'), 'utf8'));

  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 500 }, reducedMotion: 'reduce' });
    page.on('pageerror', e => {
      throw e;
    });
    await page.route('**/viewer.js', route =>
      route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: viewerSrc })
    );
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });
      // Track actual distinct Worker instances that handle parallel strip messages.
      window.__activeStripWorkers = new Set();
      const NativeWorker = window.Worker;
      window.Worker = class InstrumentedWorker extends NativeWorker {
        postMessage(msg, transfer) {
          if (msg && msg.__p) window.__activeStripWorkers.add(this);
          return super.postMessage(msg, transfer);
        }
      };
    });
    await page.goto(baseUrl + '/');
    await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.getState().wasmReady, {
      timeout: 20000,
    });
    await page.waitForFunction(() => window.FractalViewer.settled(), { timeout: 20000 });

    const scenes = [...fixtures, ['burning-ship', 0.069, '-2.0', '0.0'], ['tricorn', 2.94, '-2.0', '0.0']];
    const rows = [];
    let minPoolWorkers = Infinity;
    let maxPoolWorkers = 0;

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
        let sceneWorkers = 0;
        for (let i = -1; i < rounds; i++) {
          const pair = [];
          for (const k of [i & 1, 1 - (i & 1)]) {
            const serial = k === 0;
            pair[k] = await page.evaluate(
              async ({ job, serial }) => {
                window.__activeStripWorkers.clear();
                const j = { ...job };
                if (j.fx !== undefined) {
                  j.fx = BigInt(j.fx);
                  j.fy = BigInt(j.fy);
                }
                const { pixels, ms, workersUsed } = await window.__workerBench.runFrame(j, serial);
                const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels))).join(',');
                const observed = serial ? 1 : Math.max(window.__activeStripWorkers.size, 0);
                return { ms, hash, workers: serial ? 1 : observed || workersUsed };
              },
              { job, serial }
            );
            if (!serial && i >= 0) {
              sceneWorkers = Math.max(sceneWorkers, pair[k].workers);
              minPoolWorkers = Math.min(minPoolWorkers, pair[k].workers);
              maxPoolWorkers = Math.max(maxPoolWorkers, pair[k].workers);
            }
            if (i >= 0) times[k].push(pair[k].ms);
          }
          assert.equal(pair[0].hash, pair[1].hash, `hash mismatch ${id} ${zoom}`);
        }
        const serial = summarize(times[0]);
        const pool = summarize(times[1]);
        const parallelActive = sceneWorkers >= 2;
        const speedup = parallelActive ? +(serial.median / pool.median).toFixed(2) : null;
        const row = { id, zoom, size: [801, 451], rounds, workers: sceneWorkers, serial, pool, speedup };
        rows.push(row);
        if (!silent) {
          const ratioStr = speedup === null ? 'n/a (<2 workers)' : `${speedup.toFixed(2)}x`;
          console.log(
            `${id.padEnd(13)} ${zoom.toExponential(0).padEnd(6)} 1-worker ${serial.median.toFixed(1)}±${serial.iqr.toFixed(1)} ms  ` +
              `${sceneWorkers}-workers ${pool.median.toFixed(1)}±${pool.iqr.toFixed(1)} ms  ${ratioStr}`
          );
        }
      }
    }
    const workersReported = maxPoolWorkers;
    const parallelVerified = minPoolWorkers >= 2 && maxPoolWorkers >= 2;
    if (!silent && !parallelVerified) {
      console.log('NOTE: Fewer than 2 workers ran in parallel (hardwareConcurrency limit); pool speedup omitted.');
    }
    return {
      size: [801, 451],
      rounds,
      workers: workersReported,
      parallelVerified,
      browserVersion,
      rows,
    };
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

if (require.main === module) {
  runWorkersBench({ rounds: Number(parseArg('rounds', 5)) }).catch(e => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { runWorkersBench };
