'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const ENGINE_SRC = fs.readFileSync(path.join(ROOT, 'engine.js'), 'utf8');
const WASM_BYTES = fs.readFileSync(path.join(ROOT, 'kernels/kernels.wasm'));
const codec = require(path.join(ROOT, 'viewer.js'));
const { fixtures, S, fixed } = require('./fractal-fixtures.cjs');
const truth = JSON.parse(fs.readFileSync(path.join(__dirname, 'truth.json'), 'utf8'));
const shadeRef = require('./shade-reference.cjs');

function loadEngine(withWasm) {
  const api = Function(
    ENGINE_SRC + '\nreturn { fieldPalette, iterationLimit, deepEvaluator, astralWasm, renderField, renderJob };'
  )();
  if (withWasm) {
    assert.equal(api.renderField.initWasm(WASM_BYTES), true, 'WASM module failed to initialize');
  }
  return api;
}

const jsEngine = loadEngine(false);
const wasmEngine = loadEngine(true);

const Q448 = 1n << 448n;
const S448 = 2 ** 448;

function parseDecimal448(s) {
  const neg = s[0] === '-';
  const [i, f = ''] = s.replace('-', '').split('.');
  const v = (BigInt(i + f) * Q448) / 10n ** BigInt(f.length);
  return neg ? -v : v;
}

// Compare two rendered RGBA frames allowing small floating-point / palette-rounding tolerance
// on escape-time frames (including isolated chaotic pixels), while requiring exact matches on non-escape frames.
function assertEscapeFramesClose(a, b, w, h, label) {
  assert.equal(a.length, b.length, `${label}: length mismatch`);
  let bigDiff = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (d > 2) bigDiff++;
    assert.equal(a[i + 3], b[i + 3], `${label}: alpha mismatch`);
  }
  assert.ok(bigDiff <= (w * h) * 0.005, `${label}: ${bigDiff}/${w * h} pixels differed by >2 levels`);
  // 12x12 block average check catches any regional drift even in chaotic zones
  let badBlocks = 0;
  let totalBlocks = 0;
  for (let by = 0; by + 12 <= h; by += 12) {
    for (let bx = 0; bx + 12 <= w; bx += 12) {
      totalBlocks++;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let y = by; y < by + 12; y++) {
        for (let x = bx; x < bx + 12; x++) {
          const k = (y * w + x) * 4;
          sr += a[k] - b[k];
          sg += a[k + 1] - b[k + 1];
          sb += a[k + 2] - b[k + 2];
        }
      }
      if (Math.max(Math.abs(sr), Math.abs(sg), Math.abs(sb)) / 144 > 8) badBlocks++;
    }
  }
  assert.ok(badBlocks <= totalBlocks * 0.01, `${label}: ${badBlocks}/${totalBlocks} 12x12 blocks differed by >8`);
}

test('WASM kernels match JS fallback on shallow full and preview jobs across all nine fractals', () => {
  const cases = [
    ['mandelbrot', -0.74365, 0.13183, 0.005, true],
    ['dendrite', 0, 0, 1.72, true],
    ['julia', 0, 0, 2.06, true],
    ['burning-ship', -1.755, -0.027, 0.069, true],
    ['tricorn', -0.12, 0, 2.94, true],
    ['newton', 0, 0, 2.05, false],
    ['fern', 0, 0, 3.15, false],
    ['sierpinski', 0, 0, 3.25, false],
    ['tree', 0, 0.05, 3.15, false],
  ];
  for (const [id, cx, cy, initial, isEscape] of cases) {
    for (const zoom of [1, 1000]) {
      for (const preview of [false, true]) {
        const job = { id, cx, cy, zoom, span: initial / zoom, preview, w: 231, h: 151 };
        const a = jsEngine.renderField(job);
        const b = wasmEngine.renderField(job);
        if (isEscape) {
          assertEscapeFramesClose(a, b, 231, 151, `${id} zoom=${zoom} preview=${preview}`);
        } else {
          assert.equal(
            Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)),
            0,
            `mismatch for ${id} zoom=${zoom} preview=${preview}`
          );
        }
      }
    }
  }
});

test('WASM kernels match JS fallback on deep zoom jobs and preserve visible detail', () => {
  for (const [id, initial, sx, sy] of [...fixtures, ['burning-ship', 0.069, '-2.0', '0.0'], ['tricorn', 2.94, '-2.0', '0.0']]) {
    const fx = fixed(sx);
    const fy = fixed(sy);
    for (const zoom of [1.01e5, 1e12, 1e30, 1e100]) {
      const job = { id, fx, fy, cx: +sx, cy: +sy, zoom, span: initial / zoom, w: 193, h: 121, preview: false };
      const a = jsEngine.renderField(job);
      const b = wasmEngine.renderField(job);
      assertEscapeFramesClose(a, b, 193, 121, `deep ${id} zoom=${zoom}`);
      const tones = new Set();
      for (let i = 0; i < a.length; i += 4) tones.add(a[i]);
      assert.ok(tones.size > 20, `collapsed image for ${id} at zoom=${zoom}`);
    }
  }

  for (const [id, fx, fy] of [
    ['sierpinski', 0n, fixed('-1.24')],
    ['tree', 0n, BigInt(1.2 * S) - BigInt(0.86 * S)],
    ['fern', BigInt(-0.0392 * S), BigInt(1.225 * S)],
    ['newton', 0n, 0n],
  ]) {
    for (const zoom of [1e6, 1e100]) {
      const job = { id, fx, fy, cx: Number(fx) / S, cy: Number(fy) / S, zoom, span: 3 / zoom, w: 160, h: 100 };
      const a = jsEngine.renderField(job);
      const b = wasmEngine.renderField(job);
      assert.equal(
        Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)),
        0,
        `deep geometry/newton mismatch for ${id} zoom=${zoom}`
      );
      assert.ok(a.some((v, i) => i % 4 === 0 && v > 25), `${id} lost visible shape at zoom=${zoom}`);
    }
  }
});

test('512-bit fixed-point carry, squaring, and 385 reference orbits match BigInt', t => {
  const w = wasmEngine.renderField._w;
  assert.ok(w && w.ex.compute_deep_orbit, 'compute_deep_orbit export missing');

  // 1. Dyadic carry regression (-2 + 2^-80): pixel (32, 33) must match ~43.428528730042025 on both JS and WASM
  const tip = 2n * Q448 - (Q448 >> 80n);
  const dyadicSpan = 64 * 2 ** -80;
  const dyadicJob = {
    id: 'mandelbrot',
    w: 64,
    h: 64,
    fx: -tip,
    fy: 0n,
    cx: Number(-tip) / S448,
    cy: 0,
    span: dyadicSpan,
    zoom: 0.005 / dyadicSpan,
    preview: false,
  };
  const [jsCnt] = jsEngine.renderField({ ...dyadicJob, points: [[0, 1 / 64]], limit: 1293 });
  const [waCnt] = wasmEngine.renderField({ ...dyadicJob, points: [[0, 1 / 64]], limit: 1293 });
  assert.ok(Math.abs(jsCnt - 43.428528730042025) < 1e-10, `JS dyadic count: ${jsCnt}`);
  assert.ok(Math.abs(waCnt - 43.428528730042025) < 1e-10, `WASM dyadic count: ${waCnt}`);
  assertEscapeFramesClose(jsEngine.renderField(dyadicJob), wasmEngine.renderField(dyadicJob), 64, 64, 'dyadic -2+2^-80');

  // 2. 385 whole fixed-point reference orbits (including -tip) checked against direct BigInt
  const ptr = w.ex.get_heap_base();
  w.ensure(ptr + 4096);
  const u = new Uint32Array(w.memory.buffer, ptr, 256);
  let seed = 0x7531c0de;
  function random512() {
    let x = 0n;
    for (let i = 0; i < 16; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      x = (x << 32n) + BigInt(seed >>> 0);
    }
    return BigInt.asIntN(512, x);
  }
  function checkOrbit(kind, cr, ci) {
    u.fill(0);
    w.writeFP512(u, 32, cr);
    w.writeFP512(u, 48, ci);
    const last = w.ex.compute_deep_orbit(kind, ptr, ptr + 64, ptr + 128, ptr + 192, 64, ptr + 256);
    const actual = new Float64Array(w.memory.buffer, ptr + 256, 130);
    let x = 0n;
    let y = 0n;
    for (let n = 0; ; n++) {
      const a = Number(x) / S448;
      const b = Number(y) / S448;
      assert.equal(actual[2 * n], a, `orbit re mismatch kind=${kind} n=${n}`);
      assert.equal(actual[2 * n + 1], b, `orbit im mismatch kind=${kind} n=${n}`);
      if (n === 64 || a * a + b * b >= 256) {
        assert.equal(n, last, `orbit length mismatch kind=${kind}`);
        break;
      }
      const product = 2n * x * y;
      const im = kind === 4 || (kind === 3 && product < 0n) ? -product : product;
      [x, y] = [((x * x - y * y) >> 448n) + cr, (im >> 448n) + ci];
    }
  }
  checkOrbit(0, -tip, 0n);
  for (const kind of [0, 3, 4]) {
    for (let i = 0; i < 128; i++) {
      checkOrbit(kind, BigInt.asIntN(450, random512()), BigInt.asIntN(449, random512()));
    }
  }

  // 3. When clang is installed, directly compile and fuzz static u480_sqr/u480_mul/fp512 helpers
  let hasClang = false;
  try {
    execFileSync('clang', ['--version'], { stdio: 'ignore' });
    hasClang = true;
  } catch {}
  if (hasClang) {
    const kernelsDir = path.join(ROOT, 'kernels');
    const wasmBuf = execFileSync(
      'clang',
      [
        '--target=wasm32',
        '-O3',
        '-msimd128',
        '-mbulk-memory',
        '-fno-builtin',
        '-ffp-contract=off',
        '-nostdlib',
        '-Wl,--no-entry',
        '-Wl,--export-dynamic',
        '-I',
        kernelsDir,
        '-x',
        'c',
        '-',
        '-o',
        '-',
      ],
      {
        input: `#include "kernels.c"
        EXPORT void delta(uint32_t* p, double d) { add_displacement(p, d); }
        EXPORT double check_limbs(const uint32_t* a, const uint32_t* b, uint32_t* out) {
          u480_sqr(a, out);
          u480_mul(a, b, out + 30);
          signed_u960_shr448(0, out + 30, out + 60);
          signed_u960_shr448(1, out + 30, out + 76);
          fp512_add(out + 92, a, b);
          fp512_abs(a, out + 108);
          return fp512_to_double(a);
        }`,
      }
    );
    const probe = loadEngine(false);
    assert.equal(probe.renderField.initWasm(wasmBuf), true);
    const pw = probe.renderField._w;
    const p = pw.ex.get_heap_base();
    pw.ensure(p + 4096);
    const pu = new Uint32Array(pw.memory.buffer, p, 256);
    const read = (start, n) => {
      let x = 0n;
      while (n > 0) {
        n--;
        x = x * 4294967296n + BigInt(pu[start + n]);
      }
      return x;
    };
    const mask = (1n << 480n) - 1n;
    const checkPair = (a, b) => {
      pw.writeFP512(pu, 0, a);
      pw.writeFP512(pu, 16, b);
      const f = pw.ex.check_limbs(p, p + 64, p + 128);
      const x = a & mask;
      const y = b & mask;
      assert.equal(read(32, 30), x * x);
      assert.equal(read(62, 30), x * y);
      assert.equal(read(92, 16), (x * y) >> 448n);
      assert.equal(read(108, 16), BigInt.asUintN(512, -(x * y) >> 448n));
      assert.equal(read(124, 16), BigInt.asUintN(512, a + b));
      assert.equal(read(140, 16), a < 0n ? -a : a);
      assert.equal(f, Number(a) / S448);
    };
    checkPair(tip, tip);
    for (let i = 0n; i < 512n; i++) {
      const bit = 1n << i;
      checkPair(-bit, bit - 1n);
      checkPair(bit - 1n, mask);
      if (i < 511n) checkPair(bit, random512());
    }
    for (let i = 0n; i < 15n; i++) {
      for (let j = i + 1n; j <= 15n; j++) {
        const run = (1n << (32n * j)) - (1n << (32n * i));
        checkPair(run, run);
        checkPair(-run, random512());
      }
    }
    for (let i = 0; i < 1024; i++) checkPair(random512(), random512());
    for (let exp = -500; exp <= 8; exp += 4) {
      const a = random512();
      for (const d of [2 ** exp, -1.375 * 2 ** exp]) {
        pw.writeFP512(pu, 0, a);
        pw.ex.delta(p, d);
        assert.equal(read(0, 16), BigInt.asUintN(512, a + BigInt(Math.round(d * S448))));
      }
    }
    t.diagnostic('verified static C u480_sqr/u480_mul/fp512/add_displacement helpers via clang + 385 orbits');
  } else {
    t.diagnostic('clang absent: verified dyadic carry regression and 385 orbits via prebuilt WASM');
  }
});

test('Newton basins require convergence and match direct 448-bit iteration on JS and WASM', () => {
  const Q3 = Q448 ** 3n;
  function reference(x, y) {
    if (!x && !y) return 120;
    let shade;
    for (let n = 0; n < 1800; n++) {
      const den = (x * x + y * y) ** 2n;
      const u = (2n * x + ((x * x - y * y) * Q3) / den) / 3n;
      const v = (2n * y - (2n * x * y * Q3) / den) / 3n;
      const step = (u - x) ** 2n + (v - y) ** 2n;
      if (shade === undefined && step * 1000000000n < Q448 * Q448) shade = n % 40;
      if (step * 10n ** 40n < Q448 * Q448) return (u > 0n ? 0 : v > 0n ? 40 : 80) + shade;
      x = u;
      y = v;
    }
    throw new Error('Unresolved Newton reference');
  }
  const colors = jsEngine.fieldPalette('newton');
  function tint(code) {
    if (code === 120) return [0, 0, 0];
    const n = code % 40;
    const pos = Math.round((0.5 + 0.5 * Math.cos(n * 1.33)) * 1023) / 256;
    const i = pos | 0;
    return colors[i].map(
      (v, c) =>
        (v + (colors[i + 1][c] - v) * (pos - i)) *
        Math.min(1, (n + 1) * 0.084) *
        (code >= 80 && c === 2 ? 1.75 : code >= 40 && code < 80 && c === 1 ? 0.47 : 1)
    );
  }
  for (const zoom of [1e4, 1e5, 1e6, 1e100]) {
    const w = zoom > 1e5 ? 12 : 64;
    const h = w;
    const span = 2.05 / zoom;
    const unit = span / w;
    const job = { id: 'newton', zoom, w, h, cx: 0, cy: 0, span };
    if (zoom > 1e5) Object.assign(job, { fx: 0n, fy: 0n });
    const frames = [jsEngine.renderField(job), wasmEngine.renderField(job)];
    let s = 14739 ^ 0x9e3779b9;
    for (let j = 0, k = 0; j < h; j++) {
      for (let i = 0; i < w; i++, k += 4) {
        const x = (i - w / 2) * unit;
        const y = (j - h / 2) * unit;
        const code = reference(BigInt(x * S448), BigInt(y * S448));
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const base = 2 + (s & 1023) * 0.009765625 + (zoom > 1e5 ? 0 : 3 * Math.sin(7 * x + Math.sin(8 * y + x)));
        const expected = Uint8ClampedArray.from(tint(code).map((tVal, c) => base + [0, 3, 10][c] + tVal));
        for (const frame of frames) {
          for (let c = 0; c < 3; c++) {
            assert.ok(
              Math.abs(frame[k + c] - expected[c]) <= 1,
              `Newton mismatch at zoom=${zoom} (${i},${j}): expected ${expected}, got ${frame.slice(k, k + 3)}`
            );
          }
        }
      }
    }
  }
  // Exhausted pixel near pole must stay untinted background
  for (const eng of [jsEngine, wasmEngine]) {
    const job = { id: 'newton', zoom: 1e6, w: 4, h: 2, cx: 0, cy: 0, fx: 0n, fy: 0n, span: 2.05e-6, preview: true };
    const background = eng.renderField(job).slice(24, 28);
    assert.deepEqual(eng.renderField({ ...job, fx: 1n }).slice(24, 28), background);
  }
});

test('rebasing preserves exact real-axis interiors, c=i, and sub-ULP off-axis controls on JS and WASM', () => {
  for (const [id, kind, initial] of [
    ['mandelbrot', 0, 0.005],
    ['burning-ship', 3, 0.069],
    ['tricorn', 4, 2.94],
  ]) {
    for (const power of [36, 300]) {
      const step = 2 ** -power;
      const span = 64 * step;
      const fx = -2n * Q448;
      const fy = 8n * (Q448 >> BigInt(power));
      const job = { id, w: 64, h: 64, fx, fy, cx: -2, cy: 8 * step, span, zoom: initial / span };
      const points = Array.from({ length: 64 }, (_, x) => [(x - 32) / 64, -8 / 64]);
      const ref = jsEngine.deepEvaluator(kind, fx, fy, 20000, span);
      const row = points.map(([x, y]) => ref(x * span, y * span));
      assert.ok(row.slice(0, 32).every(n => n > 0), `${id} 2^-${power} left exterior`);
      assert.ok(row.slice(32).every(n => n === -1), `${id} 2^-${power} right interior`);
      for (const eng of [jsEngine, wasmEngine]) {
        const counts = eng.renderField({ ...job, points, limit: 20000 });
        for (let i = 0; i < 64; i++) {
          assert.ok(Math.abs(counts[i] - row[i]) < 1e-7, `${id} 2^-${power} x=${i}`);
        }
        const pixels = eng.renderField(job);
        for (let x = 32; x < 64; x++) {
          const base = Uint8ClampedArray.from(shadeRef.shade(-1, 0, jsEngine.fieldPalette(id), x, 24, -2, job.cy));
          const k = (24 * 64 + x) * 4;
          assert.deepEqual(pixels.slice(k, k + 3), base);
        }
        const off = fy + (Q448 >> BigInt(power + 64));
        const [tip] = eng.renderField({ ...job, fy: off, points: [[0, -8 / 64]], limit: 20000 });
        assert.ok(tip > 0 && Math.abs(tip - jsEngine.deepEvaluator(kind, fx, off, 20000, span)(0, -8 * step)) < 1e-7);
      }
    }
  }

  for (const power of [36, 300]) {
    for (const eng of [jsEngine, wasmEngine]) {
      const step = 2 ** -power;
      const span = 64 * step;
      const job = {
        id: 'mandelbrot',
        fx: 8n * (Q448 >> BigInt(power)),
        fy: Q448,
        cx: 8 * step,
        cy: 1,
        zoom: 0.005 / span,
        span,
        w: 64,
        h: 64,
      };
      assert.equal(eng.renderField({ ...job, points: [[-0.125, 0]], limit: 20000 })[0], -1);
      const k = (32 * 64 + 24) * 4;
      const base = Uint8ClampedArray.from(shadeRef.shade(-1, 0, jsEngine.fieldPalette(job.id), 24, 32, 0, 1));
      assert.deepEqual(eng.renderField(job).slice(k, k + 3), base);
    }
  }
});

test('raw escape iterations agree with direct 768-bit iteration in every scene', () => {
  // Spot-check the first stable escape of each scene, or a timeout for an interior.
  // Run through the recorded iteration inclusive so an earlier crossing fails too.
  const scale = 1n << 768n;
  const fixed = x => BigInt(x * S448) << 320n;
  for (const s of truth) {
    assert.equal(s.steps.length, s.points.length);
    for (const [k, n] of s.steps.entries()) {
      assert.ok(Number.isInteger(n) && n >= -1 && n <= 20000);
      assert.equal(n === -1, s.counts[k] === -1);
    }
    const k = Math.max(0, s.steps.findIndex((n, i) => n >= 0 && s.stable[i] === '1'));
    const [u, v] = s.points[k];
    const a = (parseDecimal448(s.x) << 320n) + fixed(u * s.span);
    const b = (parseDecimal448(s.y) << 320n) + fixed(v * s.span);
    const julia = s.id === 'julia' || s.id === 'dendrite';
    const cr = julia ? fixed(s.id === 'julia' ? -0.4 : -0.8) : a;
    const ci = julia ? fixed(s.id === 'julia' ? 0.6 : 0.156) : b;
    let x = julia ? a : 0n;
    let y = julia ? b : 0n;
    let escaped = -1;
    for (let i = 0; i <= (s.steps[k] < 0 ? 20000 : s.steps[k]); i++) {
      if (x * x + y * y >= 256n * scale * scale) {
        escaped = i;
        break;
      }
      let xy = x * y;
      if (s.id === 'tricorn' || (s.id === 'burning-ship' && xy < 0n)) xy = -xy;
      x = ((x * x - y * y) >> 768n) + cr;
      y = (xy >> 767n) + ci;
    }
    assert.equal(escaped, s.steps[k], s.name + ' ' + s.id + ' ' + s.zoom);
  }
});

test('all 66 truth.json scenes pass on JS, scalar WASM, and 8-lane SIMD WASM (excluding non-converged samples)', t => {
  let totalStable = 0;
  let jsStableOk = 0;
  let wasmStableOk = 0;
  let simdStableOk = 0;
  let totalConverged = 0;
  let jsAllOk = 0;
  let wasmAllOk = 0;
  const excluded = [];
  const failures = [];

  for (let si = 0; si < truth.length; si++) {
    const s = truth[si];
    assert.equal(s.converged?.length, s.counts.length, `scene ${si} missing precision convergence flags`);
    const fx = parseDecimal448(s.x);
    const fy = parseDecimal448(s.y);
    const job = { id: s.id, w: 512, h: 512, span: s.span, cx: Number(fx) / S448, cy: Number(fy) / S448, zoom: s.zoom, points: s.points };
    if (s.zoom > 1e5) {
      job.fx = fx;
      job.fy = fy;
    }

    const outJS = jsEngine.renderField(job);
    const outW = wasmEngine.renderField(job);
    // Exercise every lane of an 8-pixel SIMD run
    const simdPoints = [];
    s.points.forEach(([x, y], i) => {
      for (let lane = 0; lane < 8; lane++) {
        simdPoints.push([lane === (i & 7) ? x : s.points[(i + lane + 1) % s.points.length][0], y]);
      }
    });
    const outSimdAll = wasmEngine.renderField({ ...job, points: simdPoints, limit: wasmEngine.renderField._lastLimit });

    let badJS = 0;
    let badW = 0;
    let badSimd = 0;
    for (let k = 0; k < s.counts.length; k++) {
      if (s.converged[k] !== '1') {
        excluded.push([si, k]);
        continue;
      }
      totalConverged++;
      const exp = s.counts[k];
      const check = v => (exp < 0 ? v < 0 : v >= 0 && Math.abs(v - exp) < 0.05);
      const okJS = check(outJS[k]);
      const okW = check(outW[k]);
      const okSimd = check(outSimdAll[8 * k + (k & 7)]);
      if (okJS) jsAllOk++;
      if (okW) wasmAllOk++;
      if (s.stable[k] === '1') {
        totalStable++;
        if (okJS) jsStableOk++;
        else badJS++;
        if (okW) wasmStableOk++;
        else badW++;
        if (okSimd) simdStableOk++;
        else badSimd++;
      }
    }
    if (badJS || badW || badSimd) {
      failures.push(`#${si} ${s.name} ${s.id} ${s.zoom}: badJS=${badJS} badWASM=${badW} badSIMD=${badSimd}`);
    }
  }

  t.diagnostic(
    `truth.json (66/66 scenes, ${excluded.length} precision-unconverged excluded): ` +
      `stable JS ${jsStableOk}/${totalStable}, WASM ${wasmStableOk}/${totalStable}, SIMD ${simdStableOk}/${totalStable}; ` +
      `all converged JS ${jsAllOk}/${totalConverged}, WASM ${wasmAllOk}/${totalConverged}`
  );
  assert.equal(truth.length, 66);
  assert.equal(totalStable, 12511);
  assert.equal(totalConverged, 16894);
  assert.deepEqual(excluded, [[6, 152], [6, 153]]);
  assert.deepEqual(failures, [], `truth.json stable failures:\n${failures.join('\n')}`);
});

test('WASM preserves sensitive escapes through deep prefixes, folds and repeated returns', () => {
  // The old linear/series skips missed the first four. The last one
  // catches rounding in the periodic map when normalising z² each lap.
  for (const [scene, sample] of [[43, 11], [47, 17], [55, 33], [59, 64], [36, 139]]) {
    const s = truth[scene], [x, y] = s.points[sample];
    const job = {
      id: s.id, zoom: s.zoom, span: s.span, w: 512, h: 512, cx: +s.x, cy: +s.y,
      fx: parseDecimal448(s.x), fy: parseDecimal448(s.y), limit: 20000,
    };
    assert.equal(s.converged[sample], '1');
    for (const width of [1, 8]) {
      const points = Array.from({ length: width }, (_, i) => [i === width - 1 ? x : i / 8 - .5, y]);
      const count = wasmEngine.renderField({ ...job, points })[width - 1];
      assert.ok(Math.abs(count - s.counts[sample]) < 0.05, `${scene}/${sample} width ${width} got ${count}`);
    }
  }
});

test('Burning Ship replays sensitive escapes across reanchors, limits and SIMD lanes', () => {
  // The old double tails missed all four, including 230.23 instead of 181.64.
  const run = loadEngine(true).renderField;
  for (const [scene, sample] of [[57, 15], [58, 95], [59, 30], [60, 72], [57, 15]]) {
    const s = truth[scene], [x, y] = s.points[sample], expected = s.counts[sample];
    const job = { id: s.id, zoom: s.zoom, span: s.span, w: 512, h: 512, cx: +s.x, cy: +s.y,
      fx: parseDecimal448(s.x), fy: parseDecimal448(s.y) };
    assert.equal(s.converged[sample], '1');
    const survey = run({ ...job, probeOnly: true });
    for (const limit of [survey, Math.floor(expected), Math.ceil(expected), 20000, survey]) {
      const scalar = run({ ...job, limit, points: [[x, y]] })[0];
      if (limit < expected) assert.equal(scalar, -1);
      else assert.ok(Math.abs(scalar - expected) < .05, `${scene}/${sample} at ${limit} got ${scalar}`);
      const points = Array.from({ length: 64 }, (_, i) => [i % 9 === 0 ? x : s.points[i][0], y]);
      const simd = run({ ...job, limit, points });
      for (let i = 0; i < 8; i++) assert.equal(simd[i*9], scalar);
      assert.ok(run._w, 'WASM fell back to JS');
    }
  }
});

test('Burning Ship colours include the corrected escape counts of adjacent pixels', () => {
  const { kinds, direct } = require('./make-truth.cjs');
  const view = codec.locationToView(codec.DEEP_LOCATIONS.find(l => l.id === 'burning-ship'));
  const w = 320, h = 180, unit = view.span / h;
  const frame = wasmEngine.renderField({ ...view, w, h });
  const limit = wasmEngine.renderField._lastLimit;
  const offset = p => BigInt(Math.round(p * unit * S448));
  const count = (x, y) => {
    const c = direct(kinds.indexOf(view.id), view.fx + offset(x-w/2), view.fy + offset(y-h/2));
    return c > limit ? -1 : c;
  };
  // These centres already matched to 0.05, but the slope did not.
  for (const [x, y] of [[211, 10], [245, 28], [235, 33]]) {
    const c = count(x, y);
    const slope = shadeRef.slopeOf(c, [count(x-1,y), count(x+1,y), count(x,y-1), count(x,y+1)]);
    const rgb = Uint8ClampedArray.from(shadeRef.shade(c, slope, wasmEngine.fieldPalette(view.id), x, y, view.cx, view.cy));
    const i = 4*(y*w+x);
    assert.ok(rgb.every((v, j) => Math.abs(v - frame[i+j]) <= 2), `wrong colour at ${x},${y}`);
  }
  assert.ok(wasmEngine.renderField._w);
});

test('a partial Mandelbrot return respects the iteration limit and cached setup', () => {
  const view = codec.locationToView(codec.DEEP_LOCATIONS.find(l => l.name === 'Period-60 minibrot'));
  const job = { ...view, w: 175, h: 99, points: [[0, 0], [.35, -.3], [-.4, .1]] };
  const direct = jsEngine.deepEvaluator(0, view.fx, view.fy, 20000, view.span, true);
  const expected = job.points.map(([x, y]) => direct(x * view.span, y * view.span));
  assert.ok(expected[0] < 0 && expected[1] > 0 && expected[2] > 0);
  for (const limit of [59, 60, 61, 119, 120, 121, Math.floor(expected[1]), Math.ceil(expected[1]), 20000, 121]) {
    const counts = wasmEngine.renderField({ ...job, limit });
    expected.forEach((count, i) => {
      if (count < 0 || count > limit) assert.equal(counts[i], -1);
      else assert.ok(Math.abs(counts[i] - count) < .05, `limit ${limit} sample ${i}`);
    });
  }
});

test('rendered band-limited shading matches shade-reference.cjs within 1/255 across all escape palettes', () => {
  const { memory, ex, workBase, ensure, palPtr, syncPal } = wasmEngine.renderField._w;
  assert.ok(ex.shade_counts_bl, 'shade_counts_bl export missing');
  const w = 127;
  const h = 31;
  const n = w * h;
  const ptr = workBase();
  const out = ptr + n * 8;
  const unit = 0.013;
  ensure(out + n * 4);
  const counts = new Float64Array(memory.buffer, ptr, n);
  const rgb = new Uint8Array(memory.buffer, out, n * 4);
  let worst = 0;

  for (const id of ['mandelbrot', 'dendrite', 'julia', 'burning-ship', 'tricorn']) {
    const palette = jsEngine.fieldPalette(id);
    for (const [preview, densityScale] of [[false, 1], [true, 1], [true, 0.14], [true, 0.375]]) {
      new Float32Array(memory.buffer, palPtr, 4)[3] = preview ? densityScale : 0;
      syncPal(id);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const step = [0, 0.003, 0.07, 0.4, 1.8, 5, 45][Math.floor(x / 19)];
          counts[y * w + x] = x === 0 ? -1 : [0.001, 6, 2048, 20000, 49000][y % 5] + x * step + y * 0.01;
        }
      }
      for (let y = 1; y < h; y++) if (y % 3) counts.copyWithin(y * w, (y - 1) * w, y * w);
      ex.shade_counts_bl(out, ptr, w, h, 0, palPtr, -0.73, 0.13, unit, h / 2, preview ? 1 : 0, 0, 0);
      for (let y = 0, k = 0; y < h; y++) {
        for (let x = 0; x < w; x++, k++) {
          const near = [];
          if (x) near.push(counts[k - 1]);
          if (x + 1 < w) near.push(counts[k + 1]);
          if (y) near.push(counts[k - w]);
          if (y + 1 < h) near.push(counts[k + w]);
          const expected = Uint8ClampedArray.from(
            shadeRef.shade(
              counts[k],
              shadeRef.slopeOf(counts[k], near),
              palette,
              x,
              y,
              -0.73 + (x - w / 2) * unit,
              0.13 + (y - h / 2) * unit,
              preview,
              densityScale
            )
          );
          for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(expected[c] - rgb[k * 4 + c]));
        }
      }
    }
  }
  assert.ok(worst <= 1, `WASM shade_counts_bl differed from shade-reference.cjs by ${worst}/255`);

  // Also verify full renderField interior vs escaping output in both JS and WASM
  const interiorJob = { id: 'mandelbrot', cx: 0, cy: 0, zoom: 100, span: 0.005 / 100, w: 32, h: 32, preview: false };
  const escapingJob = { id: 'mandelbrot', cx: -1.75, cy: 0.03, zoom: 10, span: 0.005 / 10, w: 32, h: 32, preview: false };
  for (const [label, eng] of [['JS', jsEngine], ['WASM', wasmEngine]]) {
    const inside = eng.renderField(interiorJob);
    const outside = eng.renderField(escapingJob);
    let insideMaxR = 0;
    let outsideBright = 0;
    for (let i = 0; i < inside.length; i += 4) {
      if (inside[i] > insideMaxR) insideMaxR = inside[i];
      if (outside[i] + outside[i + 1] + outside[i + 2] > 120) outsideBright++;
    }
    assert.ok(insideMaxR < 25, `${label} interior unexpectedly bright: maxR=${insideMaxR}`);
    assert.ok(outsideBright > 100, `${label} escaping pixels not shaded: bright=${outsideBright}`);
  }
});

test('enlarged CPU previews retain brightness without changing subsequent full frames', () => {
  for (const id of ['julia', 'mandelbrot']) {
    const scene = codec.FRACTAL_BY_ID[id];
    const job = { ...scene, w: 160, h: 100, zoom: 1 };
    const frames = [];
    for (const { renderField } of [jsEngine, wasmEngine]) {
      const full = renderField(job);
      const preview = renderField({ ...job, preview: true });
      const enlarged = renderField({ ...job, preview: true, densityScale: 0.25 });
      const energy = frame => frame.reduce((sum, c, k) => sum + ((k & 3) === 3 ? 0 : c), 0);
      assert.ok(energy(enlarged) > energy(preview) * 1.01, id + ' preview stayed dark');
      assert.deepEqual(renderField({ ...job, densityScale: 0.25 }), full);
      frames.push(enlarged);
    }
    assertEscapeFramesClose(...frames, job.w, job.h, id + ' enlarged');
  }
});

test('WASM shuffled strip rendering matches cold full rendering byte-for-byte', () => {
  const scenes = [
    ['mandelbrot', 0.005, fixtures[0][2], fixtures[0][3]],
    ['dendrite', 1.72, fixtures[1][2], fixtures[1][3]],
    ['julia', 2.06, fixtures[2][2], fixtures[2][3]],
    ['burning-ship', 0.069, '-2.0', '0.0'],
    ['tricorn', 2.94, '-2.0', '0.0'],
  ];

  for (const loc of codec.DEEP_LOCATIONS) {
    if (['Period-60 minibrot', 'Tricorn coastline', 'Burning Ship bow'].includes(loc.name))
      scenes.push([loc.id, codec.FRACTAL_BY_ID[loc.id].span, loc.x, loc.y, [loc.zoom]]);
  }

  for (const [id, initial, sx, sy, zooms = [1024, 1e6, 1e100]] of scenes) {
    for (const zoom of zooms) {
      const w = 231;
      const h = 151;
      const job = { id, w, h, zoom, cx: +sx, cy: +sy, span: initial / zoom, preview: false };
      if (zoom > 1e5) {
        job.fx = fixed(sx);
        job.fy = fixed(sy);
      }

      const coldWasm = loadEngine(true).renderField(job);
      const limit = wasmEngine.renderField({ ...job, probeOnly: true });

      const count = 4;
      const stripH = 11;
      const chunks = Array.from({ length: count }, () => []);
      const rowCounts = new Int32Array(count);
      let slot = 0;
      for (let y = 0; y < h; y += stripH) {
        const rows = Math.min(stripH, h - y);
        chunks[slot].push(y, rows);
        rowCounts[slot] += rows;
        slot = (slot + 1) % count;
      }

      const assembled = new Uint8ClampedArray(w * h * 4);
      const rowBytes = w * 4;
      // Render strips out of order to verify boundary row overlap and orbit/table reuse
      for (const c of [2, 0, 3, 1]) {
        const bands = chunks[c];
        const rcap = rowCounts[c] * rowBytes;
        const part = wasmEngine.renderField({ ...job, limit, bands, rcap });
        let pos = 0;
        for (let i = 0; i < bands.length; i += 2) {
          const size = bands[i + 1] * rowBytes;
          assembled.set(part.subarray(pos, pos + size), bands[i] * rowBytes);
          pos += size;
        }
      }

      assert.equal(
        Buffer.compare(Buffer.from(assembled), Buffer.from(coldWasm)),
        0,
        `shuffled strip render differs from cold full render for ${id} at zoom=${zoom}`
      );
    }
  }
});

test('view links reject invalid fractal IDs and overflowing deep coordinates', () => {
  assert.equal(codec.decodeViewHash('#f=constructor&z=2'), null);
  assert.equal(codec.decodeViewHash('#f=mandelbrot&z=1e60&x=1e180&y=0'), null);
  assert.equal(codec.decodeViewHash('#f=julia&z=1e60&x=0&y=1e400'), null);
  assert.equal(codec.decodeViewHash('#f=julia&z=1e60&x=1e-400&y=0').fx, 0n);
});

test('view links round-trip shallow doubles and 448-bit deep coordinates bit-for-bit', () => {
  for (const spec of codec.FRACTALS) {
    for (const zoom of [0.42, 1, 7.5, 11.9]) {
      const view = { id: spec.id, cx: spec.cx + 0.012345678901234, cy: spec.cy - 0.098765432109876, zoom, span: spec.span / zoom };
      const decoded = codec.decodeViewHash(codec.encodeViewHash(view));
      assert.ok(decoded, `failed to decode shallow hash for ${spec.id}`);
      assert.equal(decoded.id, view.id);
      assert.equal(decoded.zoom, view.zoom);
      assert.equal(decoded.cx, view.cx);
      assert.equal(decoded.cy, view.cy);
      assert.equal(decoded.fx, undefined);
      assert.equal(decoded.fy, undefined);
    }
  }

  const deepCases = [
    ['mandelbrot', 1.01e5, fixed(fixtures[0][2]), fixed(fixtures[0][3])],
    ['mandelbrot', 1e100, fixed(fixtures[0][2]) + 1n, fixed(fixtures[0][3]) - 1n],
    ['dendrite', 1e30, fixed(fixtures[1][2]) - 7n, fixed(fixtures[1][3]) + 13n],
    ['julia', 1e60, fixed(fixtures[2][2]) + 3n, fixed(fixtures[2][3]) - 5n],
    ['burning-ship', 1e20, -2n * Q448 + 1n, 1n],
    ['tricorn', 1e40, 0n, -Q448 + 1n],
    ['fern', 25, codec.decimalToFixed('-0.0392') + 1n, codec.decimalToFixed('1.225') - 1n],
    ['sierpinski', 1e15, 0n, codec.decimalToFixed('-1.24') + 1n],
    ['tree', 1e50, 1n, -1n],
    ['newton', 1e12, 0n, 0n],
  ];
  for (const [id, zoom, fx, fy] of deepCases) {
    const spec = codec.FRACTAL_BY_ID[id];
    const view = { id, fx, fy, cx: Number(fx) / codec.S448, cy: Number(fy) / codec.S448, zoom, span: spec.span / zoom };
    const decoded = codec.decodeViewHash(codec.encodeViewHash(view));
    assert.ok(decoded);
    assert.equal(decoded.id, id);
    assert.equal(decoded.zoom, zoom);
    assert.equal(decoded.fx, fx);
    assert.equal(decoded.fy, fy);
  }

  for (const loc of codec.DEEP_LOCATIONS) {
    const v = codec.locationToView(loc);
    const decoded = codec.decodeViewHash(codec.encodeViewHash(v));
    assert.equal(decoded.id, v.id);
    assert.equal(decoded.zoom, v.zoom);
    assert.equal(decoded.fx, v.fx);
    assert.equal(decoded.fy, v.fy);
  }

  for (const bad of ['', '#', '#f=unknown', '#f=mandelbrot&z=-5', '#f=mandelbrot&z=1e10&x=abc&y=0']) {
    assert.equal(codec.decodeViewHash(bad), null, `expected null for ${bad}`);
  }
});

test('GPU survey resamples when only the long side changes', () => {
  const source = fs.readFileSync(path.join(ROOT, 'engine-gpu.js'), 'utf8');
  const fieldPlan = Function(source.split('window.KX')[0] + ';return fieldPlan')();
  function createPlan() {
    const plan = fieldPlan(2);
    plan.anchor(BigInt(-.74365 * 2 ** 448), BigInt(.13183 * 2 ** 448));
    return plan;
  }
  function survey(plan, w, h) {
    const step = .005 / Math.min(w, h);
    const radius = Math.hypot(w, h) * step / 2;
    const prefix = plan.prefix(radius);
    plan.ref.grow(prefix.n + 768);
    plan.zero.grow(1000);
    plan.skips(radius);
    return plan.survey(prefix, w, h, step, 0, 0, Infinity);
  }
  for (const portrait of [false, true]) {
    const dims = side => portrait ? [600, side] : [side, 600];
    const reused = createPlan();
    survey(reused, ...dims(801));
    const expected = survey(createPlan(), ...dims(1700));
    assert.deepEqual(survey(reused, ...dims(1700)), expected);
    assert.deepEqual(survey(reused, ...dims(1700)), expected);
  }
});

test('GPU fieldPlan bounds interior prefixes, resets survey/skips on reanchor, and matches opening surveys', () => {
  const gpuSrc = fs.readFileSync(path.join(ROOT, 'engine-gpu.js'), 'utf8');
  const fieldPlan = Function(gpuSrc.split('window.KX')[0] + ';return fieldPlan')();

  // 1. Bounded interior prefix (prevents unbounded orbit growth on centered Tricorn / Mandelbrot / Burning Ship)
  for (const kind of [2, 3, 4]) {
    const p = fieldPlan(kind);
    const R = 1e-12;
    p.anchor(-(1n << 445n), 1n << 444n);
    const grow = p.ref.grow;
    p.ref.grow = n => {
      assert.ok(n < 51000, `unbounded orbit growth for kind=${kind}: ${n}`);
      grow(n);
    };
    const s = p.prefix(R);
    assert.ok(s.n < 1000, `prefix did not detect cycle for kind=${kind}: ${s.n}`);
    assert.ok(p.trace(s, R / 2, 0, 50000) < 0);
  }

  // 2. Re-anchoring at the same scale invalidates the skip table and resets the survey cursor
  const plan = fieldPlan(2);
  for (const x of [1n, 2n]) {
    plan.anchor(-x * (1n << 446n), 1n << 443n);
    plan.zero.grow(1000);
    assert.ok(plan.skips(1e-12), 'new orbit must rebuild skip table at same zoom/version');
    assert.ok(!plan.skips(1e-12));
    const s = plan.prefix(1e-12);
    assert.ok(plan.survey(s, 640, 360, 1e-15, 0, 0, Infinity).complete);
    assert.ok(plan.survey(s, 640, 360, 1e-15, 0, 0, Infinity).work > 0);
  }

  // 3. Burning Ship real-axis two-sided prefix matches direct 448-bit iteration through 1e-100
  for (const span of [1e-12, 1e-30, 1e-50, 1e-96, 1e-100]) {
    const ship = fieldPlan(3);
    ship.anchor(-2n << 448n, 0n);
    const s = ship.prefix(span);
    assert.ok(s.n > 1, `Burning Ship axis prefix did not advance at span=${span}`);
    ship.zero.grow(1000);
    ship.skips(span);
    for (let i = -4; i <= 4; i++) {
      for (let j = -4; j <= 4; j++) {
        const dx = (i * span) / 8;
        const dy = (j * span) / 8;
        const cr = ship.fx + BigInt(dx * S448);
        const ci = BigInt(dy * S448);
        let x = 0n;
        let y = 0n;
        let expected = -1;
        for (let n = 1; n < 512; n++) {
          const p = x * y;
          [x, y] = [((x * x - y * y) >> 448n) + cr, ((p < 0n ? -p : p) >> 447n) + ci];
          const r = Number(x * x + y * y) / S448 / S448;
          if (r >= 256) {
            expected = n + 1 - Math.log2(0.5 * Math.log(r));
            break;
          }
        }
        const actual = ship.trace(s, dx, dy, 512);
        if (expected < 0) assert.ok(actual < 0);
        else assert.ok(Math.abs(actual - expected) < 0.05);
      }
    }
  }

  // 4. Cached opening surveys match direct fixed-point deepEvaluator across all 25 plate/aspect pairs
  const instrumented = gpuSrc.replace('function openingSurvey(', 'KX.lookup = openingSurvey; function openingSurvey(');
  const lookup = Function('window', 'KX', instrumented + ';return KX.lookup')({}, {});
  assert.equal(typeof lookup, 'function', 'opening survey test hook missing');
  for (const s of truth.filter(sc => sc.name === 'opening' && sc.zoom === 1)) {
    const kind = ['dendrite', 'julia', 'mandelbrot', 'burning-ship', 'tricorn'].indexOf(s.id);
    for (const [w, h] of [[16, 9], [16, 10], [4, 3], [3, 2], [9, 16]]) {
      const job = { ...s, w, h, cx: +s.x, cy: +s.y };
      const unit = s.span / Math.min(w, h);
      const at = jsEngine.deepEvaluator([1, 2, 0, 3, 4][kind], parseDecimal448(s.x), parseDecimal448(s.y), shadeRef.MAX_LIMIT, (Math.hypot(w, h) * unit) / 2);
      const counts = [];
      for (let y = 0; y < 18; y++) {
        for (let x = 0; x < 32; x++) {
          counts.push(at((((x + 0.5) * w) / 32 - w / 2) * unit, (((y + 0.5) * h) / 18 - h / 2) * unit));
        }
      }
      const limit = shadeRef.iterationLimit(counts);
      const work = Math.ceil(counts.reduce((a, b) => a + (b < 0 ? limit : Math.min(limit, b)), 0) / counts.length);
      assert.deepEqual(lookup(kind, job), { limit, work, complete: true });
      assert.equal(lookup(kind, { ...job, cx: job.cx + unit }), undefined);
      assert.equal(lookup(kind, { ...job, w: w + 0.01 }), undefined);
    }
  }
});

test('dive pixel collapse follows the binary64 spacing at the centre and the backing size', () => {
  const { collapsedPixels } = codec;
  // At -0.75 the binary64 spacing is 2^-53. Halfway rounds to
  // the even centre, but the adjacent odd mantissa rounds away.
  const half = 2 ** -54;
  assert.equal(collapsedPixels(-0.75, 900 * half, 1440, 900), true);
  assert.equal(collapsedPixels(-0.75, 901 * half, 1440, 900), false);
  assert.equal(collapsedPixels(-0.75, 900 * half, 390, 844), false);
  assert.equal(collapsedPixels(-0.75, 900 * half, 1170, 2532), true);
  assert.equal(collapsedPixels(-0.75 + 2 ** -53, 900 * half, 1440, 900), false);
  assert.equal(collapsedPixels(-1, 900 * half * 1.5, 1440, 900), true);
  assert.equal(collapsedPixels(0, 1e-99, 1440, 900), false);
});

test('dive paths include the whole set and end at the original fixed-point presets', () => {
  const { DIVES, diveView, decodeViewHash, encodeViewHash } = codec;
  assert.equal(DIVES.length, 3);
  for (const route of DIVES) {
    const start = diveView(route, 0);
    assert.ok(start.cx - start.span / 2 < -2 && start.cx + start.span / 2 > 0.47);
    assert.equal(codec.diveMagnification(start.span), '1×');
    assert.equal(decodeViewHash(encodeViewHash(start)).zoom, start.zoom);
    assert.equal(decodeViewHash('#f=mandelbrot&z=0.001').zoom, codec.MIN_ZOOM);
    const last = diveView(route, route.depth);
    assert.deepEqual(last, codec.locationToView(codec.DEEP_LOCATIONS.find(l => l.name === route.name)));
    let previous = start;
    for (let i = 1; i < 101; i++) {
      const next = diveView(route, route.depth * i / 100);
      assert.ok(next.span < previous.span);
      if (next.zoom > 1e5) assert.equal(next.fx, last.fx);
      if (next.zoom > 1e5) assert.equal(next.fy, last.fy);
      previous = next;
    }
  }
});

test('deep fern motion preserves visible transforms across interrupted planning, zoom, pan and reversal', () => {
  const centerX = BigInt(-.0392 * S448) + BigInt(.245 * S448) * 640n / 241n;
  const centerY = BigInt(1.225 * S448) - BigInt(.245 * S448) * 2400n / 241n;
  function plan(engine, job, deadline = Infinity) {
    const rows = [];
    const geometryPlan = (...args) => rows.push(args);
    geometryPlan.deadline = deadline;
    if (engine.renderField({ ...job, geometryPlan }) === false) return null;
    return rows;
  }
  const warm = loadEngine(true);
  for (const factor of [1, 1.5, 3, 12, 8, 2, .5, .004]) {
    const zoom = 1e90 * factor;
    const span = 3.15 / zoom;
    const fx = centerX + BigInt(S448 * span * .06);
    const fy = centerY - BigInt(S448 * span * .04);
    const job = { id: 'fern', fx, fy, cx: Number(fx) / S448, cy: Number(fy) / S448, w: 800, h: 450, zoom, span };
    if (factor === 1) assert.equal(plan(warm, job, -1), null);
    const expected = plan(loadEngine(false), job);
    assert.ok(expected.length && expected.every(row => row.slice(0, 7).every(Number.isFinite)));
    assert.deepEqual(plan(warm, job), expected);
  }
});

test('geometry worker previews survive transfer, camera changes and a return to the same view', () => {
  const motion = ['geometry-motion.js', 'tree-motion.js'].map(name => fs.readFileSync(path.join(ROOT, name), 'utf8'));
  const worker = Function(ENGINE_SRC + '\n' + motion.join('\n') +
    '\nreturn job => job.id === "tree" ? renderTreeMotion(job) : renderGeometryMotion(job);')();
  for (const [id, span, x, y] of [
    ['fern',3.15,-.232629,.037279],
    ['sierpinski',3.25,.582857,.445714],
    ['tree',3.15,.348099,-1.160890],
  ]) {
    const job = { id, cx:x, cy:y, zoom:3, span:span/3, w:360, h:216, fullW:720, fullH:432, preview:true };
    const pixels = worker(job);
    const before = structuredClone(pixels, { transfer: [pixels.buffer] });
    const deep = worker({ ...job, zoom:24, span:span/24, fx:BigInt(x*S448), fy:BigInt(y*S448), w:320, h:192 });
    assert.ok(deep.some((v,i) => i % 4 === 1 && v > 32), id + ' blank at 24x');
    assert.deepEqual(worker(job), before, id + ' changed after transfer and resize');
  }
});
