'use strict';

// Single-thread CPU benchmark in Node: JS fallback vs WASM SIMD128 kernels.
// Interleaves JS and WASM on every round and checks pixel and block tolerances on the
// five escape-time fractals that execute full WASM SIMD128 kernels (tree runs JS on
// both sides and deep fern/sierpinski share JS traversal, so they are excluded here).
// Usage: node bench/bench-single.cjs [--rounds 7]

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { fixtures, fixed } = require('../test/fractal-fixtures.cjs');
const { ROOT, parseArg, summarize } = require('./common.cjs');

function loadRenderer(withWasm) {
  const src = fs.readFileSync(path.join(ROOT, 'engine.js'), 'utf8');
  const renderField = Function(src + '\nreturn renderField')();
  if (withWasm) {
    assert.equal(renderField.initWasm(fs.readFileSync(path.join(ROOT, 'kernels/kernels.wasm'))), true);
  }
  return renderField;
}

function assertFramesClose(job, a, b) {
  const { id, w, h, zoom } = job;
  const label = `${id} at ${zoom} preview=${Boolean(job.preview)}`;
  assert.equal(a.length, w * h * 4, label);
  assert.equal(b.length, a.length, label);
  let bad = 0;
  let blocks = 0;
  let off = 0;
  for (let y = 0; y < h; y += 12) {
    for (let x = 0; x < w; x += 12) {
      const diff = [0, 0, 0];
      for (let j = y; j < Math.min(y + 12, h); j++) {
        for (let i = x; i < Math.min(x + 12, w); i++) {
          const k = (j * w + i) * 4;
          let worst = 0;
          for (let c = 0; c < 3; c++) {
            const d = a[k + c] - b[k + c];
            diff[c] += d;
            worst = Math.max(worst, Math.abs(d));
          }
          assert.equal(b[k + 3], 255, label);
          if (worst > 2) bad++;
        }
      }
      if (y + 12 <= h && x + 12 <= w) {
        blocks++;
        if (diff.some(v => Math.abs(v) > 8 * 144)) off++;
      }
    }
  }
  assert.ok(bad <= w * h * 0.005 && off <= blocks * 0.01, `${label}: pixels off ${bad}/${w * h}, blocks ${off}/${blocks}`);
}

function runSingleBench({ rounds = 7, silent = false } = {}) {
  const render = [loadRenderer(false), loadRenderer(true)];
  const scenes = [...fixtures, ['burning-ship', 0.069, '-2.0', '0.0'], ['tricorn', 2.94, '-2.0', '0.0']];
  const rows = [];

  for (const [id, initial, x, y] of scenes) {
    for (const zoom of [1024, 1e6, 1e100]) {
      const job = { id, zoom, cx: +x, cy: +y, span: initial / zoom };
      if (zoom > 1e5) Object.assign(job, { fx: fixed(x), fy: fixed(y) });
      const times = [[], []];
      for (let i = -2; i < rounds; i++) {
        const outputs = [];
        Object.assign(job, i === -2 ? { w: 157, h: 99, preview: true } : { w: 320, h: 180, preview: false });
        for (const k of [i & 1, 1 - (i & 1)]) {
          const t0 = performance.now();
          outputs[k] = render[k](job);
          if (i >= 0) times[k].push(performance.now() - t0);
        }
        assertFramesClose(job, outputs[0], outputs[1]);
      }
      const js = summarize(times[0]);
      const wasm = summarize(times[1]);
      const speedup = +(js.median / wasm.median).toFixed(2);
      const row = { id, zoom, size: [320, 180], rounds, js, wasm, speedup };
      rows.push(row);
      if (!silent) {
        console.log(
          `${id.padEnd(13)} ${zoom.toExponential(0).padEnd(6)} JS ${js.median.toFixed(2)}±${js.iqr.toFixed(2)} ms  ` +
            `WASM ${wasm.median.toFixed(2)}±${wasm.iqr.toFixed(2)} ms  ${speedup.toFixed(2)}x`
        );
      }
    }
  }
  return { size: [320, 180], rounds, rows };
}

if (require.main === module) {
  runSingleBench({ rounds: Number(parseArg('rounds', 7)) });
}

module.exports = { runSingleBench };
