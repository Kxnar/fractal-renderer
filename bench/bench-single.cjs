'use strict';

// Single-thread CPU benchmark in Node: JS fallback vs WASM SIMD128 kernels.
// Interleaves JS and WASM on every round and asserts byte-for-byte equality.
// Usage: node bench/bench-single.cjs [--rounds 7]

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { fixtures, fixed } = require('../test/fractal-fixtures.cjs');

const ROOT = path.resolve(__dirname, '..');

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

function loadRenderer(withWasm) {
  const src = fs.readFileSync(path.join(ROOT, 'engine.js'), 'utf8');
  const renderField = Function(src + '\nreturn renderField')();
  if (withWasm) {
    assert.equal(renderField.initWasm(fs.readFileSync(path.join(ROOT, 'kernels/kernels.wasm'))), true);
  }
  return renderField;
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
        assert.equal(
          Buffer.compare(Buffer.from(outputs[0].buffer), Buffer.from(outputs[1].buffer)),
          0,
          `${id} at ${zoom} preview=${job.preview}`
        );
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
  const idx = process.argv.indexOf('--rounds');
  const rounds = idx >= 0 ? Number(process.argv[idx + 1]) : 7;
  runSingleBench({ rounds });
}

module.exports = { runSingleBench };
