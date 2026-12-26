'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ENGINE_SRC = fs.readFileSync(path.join(ROOT, 'engine.js'), 'utf8');
const WASM_BYTES = fs.readFileSync(path.join(ROOT, 'kernels/kernels.wasm'));
const codec = require(path.join(ROOT, 'viewer.js'));
const { fixtures, S, fixed } = require('./fractal-fixtures.cjs');
const truth = JSON.parse(fs.readFileSync(path.join(__dirname, 'truth.json'), 'utf8'));
const shadeRef = require('./shade-reference.cjs');

function loadEngine(withWasm) {
  const api = Function(ENGINE_SRC + '\nreturn { fieldPalette, deepEvaluator, astralWasm, renderField, renderJob };')();
  if (withWasm) {
    assert.equal(api.renderField.initWasm(WASM_BYTES), true, 'WASM module failed to initialize');
  }
  return api;
}

const jsEngine = loadEngine(false);
const wasmEngine = loadEngine(true);

const KINDS = ['mandelbrot', 'dendrite', 'julia', 'burning-ship', 'tricorn'];

function parseDecimal448(s) {
  const neg = s[0] === '-';
  const [i, f = ''] = s.replace('-', '').split('.');
  const v = (BigInt(i + f) * (1n << 448n)) / 10n ** BigInt(f.length);
  return neg ? -v : v;
}

// GF(2) matrix jump matching viewer.js parallelRender strip seeding.
const jumps = [];
function applyJump(matrix, state) {
  let result = 0;
  while (state) {
    const bit = 31 - Math.clz32(state);
    result ^= matrix[bit];
    state ^= 1 << bit;
  }
  return result;
}
function advanceSeed(seed, pixels) {
  for (let i = 0; pixels; i++, pixels >>>= 1) {
    if (!jumps[i]) {
      const prev = jumps[i - 1];
      jumps[i] = Int32Array.from({ length: 32 }, (_, bit) => {
        let x = 1 << bit;
        if (prev) return applyJump(prev, prev[bit]);
        x ^= x << 13;
        x ^= x >>> 17;
        return x ^ (x << 5);
      });
    }
    if (pixels & 1) seed = applyJump(jumps[i], seed);
  }
  return seed;
}

// Scenes currently capped by the 100 + 18*log2(zoom) iteration limit.
// Kept at strict 0.05 tolerance so they become real passes when the adaptive limit engine drops in.
const KNOWN_ITERATION_CAP_FAILURES = new Set([
  'opening | mandelbrot | 1',
  'opening | mandelbrot | 400',
  'opening | dendrite | 1',
  'opening | dendrite | 400',
  'opening | julia | 1',
  'period 60 x4 | mandelbrot | 14025230.678774565',
  'descent | mandelbrot | 10000',
  'descent | mandelbrot | 100000000',
  'descent | mandelbrot | 100000000000000000000',
  'descent | mandelbrot | 1e+50',
  'descent | mandelbrot | 1e+90',
  'descent | dendrite | 100000000000000000000',
  'descent | dendrite | 1e+50',
  'descent | dendrite | 1e+90',
]);

test('WASM kernels match JS fallback byte-for-byte on shallow full and preview jobs', () => {
  const cases = [
    ['mandelbrot', -0.74365, 0.13183, 0.005],
    ['dendrite', 0, 0, 1.72],
    ['julia', 0, 0, 2.06],
    ['burning-ship', -1.755, -0.027, 0.069],
    ['tricorn', -0.12, 0, 2.94],
    ['newton', 0, 0, 2.05],
    ['fern', 0, 0, 3.15],
    ['sierpinski', 0, 0, 3.25],
    ['tree', 0, 0.05, 3.15],
  ];
  for (const [id, cx, cy, initial] of cases) {
    for (const zoom of [1, 1000]) {
      for (const preview of [false, true]) {
        const job = { id, cx, cy, zoom, span: initial / zoom, preview, w: 231, h: 151 };
        const a = jsEngine.renderField(job);
        const b = wasmEngine.renderField(job);
        assert.equal(
          Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)),
          0,
          `mismatch for ${id} zoom=${zoom} preview=${preview}`
        );
      }
    }
  }
});

test('WASM kernels match JS fallback byte-for-byte on deep zoom jobs and preserve visible detail', () => {
  for (const [id, initial, sx, sy] of [...fixtures, ['burning-ship', 0.069, '-2.0', '0.0'], ['tricorn', 2.94, '-2.0', '0.0']]) {
    const fx = fixed(sx);
    const fy = fixed(sy);
    for (const zoom of [1.01e5, 1e12, 1e30, 1e100]) {
      const job = { id, fx, fy, cx: +sx, cy: +sy, zoom, span: initial / zoom, w: 193, h: 121, preview: false };
      const a = jsEngine.renderField(job);
      const b = wasmEngine.renderField(job);
      assert.equal(
        Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)),
        0,
        `deep mismatch for ${id} zoom=${zoom}`
      );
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

test('WASM 512-bit fixed-point reference orbit matches BigInt 448-bit orbit', () => {
  const w = wasmEngine.renderField._w;
  assert.ok(w && w.ex.compute_deep_orbit, 'compute_deep_orbit export missing');

  const cases = [
    [0, fixed(fixtures[0][2]), fixed(fixtures[0][3]), 600],
    [1, fixed(fixtures[1][2]), fixed(fixtures[1][3]), 600],
    [2, fixed(fixtures[2][2]), fixed(fixtures[2][3]), 600],
    [3, fixed('-1.74472805382101447447327112748596380030615471745818'), fixed('-0.04453744712131721504809372260475199211146872301574'), 400],
    [4, fixed('-1.36551810725295455803594099557663220023672020764411'), fixed('-0.04486187105397369388807899364294500109438400686791'), 400],
  ];

  for (const [kind, fx, fy, end] of cases) {
    const mandel = kind === 0 || kind >= 3;
    const cr = mandel ? fx : BigInt((kind === 1 ? -0.8 : -0.4) * S);
    const ci = mandel ? fy : BigInt((kind === 1 ? 0.156 : 0.6) * S);

    // Reference JS BigInt 448-bit orbit
    let x = mandel ? 0n : fx;
    let y = mandel ? 0n : fy;
    const refRe = new Float64Array(end + 1);
    const refIm = new Float64Array(end + 1);
    let refLast = end;
    for (let n = 0; ; n++) {
      const u = (refRe[n] = Number(x) / S);
      const v = (refIm[n] = Number(y) / S);
      if (n === end || u * u + v * v >= 256) {
        refLast = n;
        break;
      }
      const next = ((x * x - y * y) >> 448n) + cr;
      const prod = 2n * x * y;
      const folded = kind === 4 || (kind === 3 && prod < 0n) ? -prod : prod;
      y = (folded >> 448n) + ci;
      x = next;
    }

    // WASM 512-bit fixed-point orbit
    const orbPtr = w.workBase();
    const orbBytes = ((end + 2) * 16 + 15) & ~15;
    w.ensure(orbPtr + orbBytes);
    const u32 = new Uint32Array(w.memory.buffer, w.paramPtr, 64);
    if (mandel) {
      u32.fill(0, 0, 32);
    } else {
      w.writeFP512(u32, 0, fx);
      w.writeFP512(u32, 16, fy);
    }
    w.writeFP512(u32, 32, cr);
    w.writeFP512(u32, 48, ci);
    const wasmLast = w.ex.compute_deep_orbit(kind, w.paramPtr, w.paramPtr + 64, w.paramPtr + 128, w.paramPtr + 192, end, orbPtr);
    const wasmOrb = new Float64Array(w.memory.buffer, orbPtr, (wasmLast + 1) * 2);

    assert.equal(wasmLast, refLast, `orbit length mismatch for kind=${kind}`);
    for (let n = 0; n <= refLast; n++) {
      assert.equal(wasmOrb[n * 2], refRe[n], `re[${n}] mismatch for kind=${kind}`);
      assert.equal(wasmOrb[n * 2 + 1], refIm[n], `im[${n}] mismatch for kind=${kind}`);
    }
  }
});

test('deepEvaluator matches direct 448-bit BigInt iteration including folded maps', () => {
  for (const [kind, [id, initial, sx, sy]] of fixtures.entries()) {
    for (const zoom of [1.01e5, 1e12, 1e30, 1e100]) {
      const fx = fixed(sx);
      const fy = fixed(sy);
      const span = initial / zoom;
      const end = 99 + Math.round(Math.log2(zoom) * 18);
      const evaluate = jsEngine.deepEvaluator(kind, fx, fy, end, span);
      let err = 0;
      let escaped = 0;
      for (let i = -4; i <= 4; i++) {
        for (let j = -4; j <= 4; j++) {
          const dx = (i * span) / 8;
          const dy = (j * span) / 8;
          const px = fx + BigInt(Math.round(dx * S));
          const py = fy + BigInt(Math.round(dy * S));
          let x = kind ? px : 0n;
          let y = kind ? py : 0n;
          const cr = kind ? BigInt((kind === 1 ? -0.8 : -0.4) * S) : px;
          const ci = kind ? BigInt((kind === 1 ? 0.156 : 0.6) * S) : py;
          let expected = -1;
          for (let n = 0; n <= end; n++) {
            const r = Number(x * x + y * y) / S / S;
            if (r >= 256) {
              expected = n + 1 - Math.log2(0.5 * Math.log(r));
              escaped++;
              break;
            }
            [x, y] = [((x * x - y * y) >> 448n) + cr, ((x * y) >> 447n) + ci];
          }
          const got = evaluate(dx, dy);
          assert.ok(Number.isFinite(got));
          assert.equal(got < 0, expected < 0, `interior mismatch on ${id} zoom=${zoom}`);
          if (Math.abs(got - expected) > 0.01) err++;
        }
      }
      assert.ok(err <= 1 && escaped > 0, `${id} zoom=${zoom} err=${err} escaped=${escaped}`);
    }
  }

  // Exact real-axis tip exercises conjugation (Tricorn) and imaginary folding (Burning Ship).
  for (const kind of [3, 4]) {
    const id = kind === 3 ? 'burning-ship' : 'tricorn';
    for (const zoom of [1e6, 1e30, 1e100]) {
      const span = (kind === 3 ? 0.069 : 2.94) / zoom;
      const fx = -2n * (1n << 448n);
      const evalAt = jsEngine.deepEvaluator(kind, fx, 0n, 600, span);
      for (let i = -3; i <= 3; i++) {
        for (const j of [-3, -1, 1, 3]) {
          const dx = (span * i) / 8;
          const dy = (span * j) / 8;
          const cr = fx + BigInt(dx * S);
          const ci = BigInt(dy * S);
          let x = 0n;
          let y = 0n;
          let expected = -1;
          for (let n = 1; n <= 600; n++) {
            const prod = 2n * x * y;
            const im = kind === 4 || prod < 0n ? -prod : prod;
            [x, y] = [((x * x - y * y) >> 448n) + cr, (im >> 448n) + ci];
            const r = Number(x * x + y * y) / S / S;
            if (r >= 256) {
              expected = n + 1 - Math.log2(0.5 * Math.log(r));
              break;
            }
          }
          assert.ok(Math.abs(evalAt(dx, dy) - expected) < 0.01, `${id} zoom=${zoom}`);
        }
      }
    }
  }
});

test('escape counts agree with 640-bit truth.json on stable samples (strict 0.05 tolerance)', t => {
  let passScenes = 0;
  let knownFailScenes = 0;
  let totalStable = 0;
  let okStable = 0;
  let totalAll = 0;
  let okAll = 0;
  const unexpectedFailures = [];
  const unexpectedPasses = [];

  for (const s of truth) {
    const kind = KINDS.indexOf(s.id);
    const fx = parseDecimal448(s.x);
    const fy = parseDecimal448(s.y);
    const max = 100 + Math.round(Math.log2(s.zoom) * 18);
    const evalAt = jsEngine.deepEvaluator(kind, fx, fy, max - 1, s.span * Math.SQRT1_2);
    let badStable = 0;
    let nonCapErr = 0;

    for (let k = 0; k < s.points.length; k++) {
      const [a, b] = s.points[k];
      const got = evalAt(a * s.span, b * s.span);
      const exp = s.counts[k];
      const good = exp < 0 ? got < 0 : got >= 0 && Math.abs(got - exp) < 0.05;
      totalAll++;
      if (good) okAll++;
      if (s.stable[k] === '1') {
        totalStable++;
        if (good) okStable++;
        else {
          badStable++;
          if (!(exp >= 0 && got < 0 && exp >= max - 1)) nonCapErr++;
        }
      }
    }

    const key = `${s.name} | ${s.id} | ${s.zoom}`;
    if (badStable === 0) {
      passScenes++;
      if (KNOWN_ITERATION_CAP_FAILURES.has(key)) unexpectedPasses.push(key);
    } else if (KNOWN_ITERATION_CAP_FAILURES.has(key) && nonCapErr === 0) {
      knownFailScenes++;
    } else {
      unexpectedFailures.push(`${key}: badStable=${badStable}, nonCapErr=${nonCapErr}, max=${max}`);
    }
  }

  t.diagnostic(
    `truth.json: ${passScenes}/${truth.length} scenes pass (${knownFailScenes} known iteration-cap failures); ` +
      `stable samples ${okStable}/${totalStable} (${((100 * okStable) / totalStable).toFixed(2)}%); ` +
      `all samples ${okAll}/${totalAll} (${((100 * okAll) / totalAll).toFixed(2)}%)`
  );
  assert.deepEqual(unexpectedFailures, [], `Unexpected truth.json failures:\n${unexpectedFailures.join('\n')}`);
  assert.deepEqual(
    unexpectedPasses,
    [],
    `Listed KNOWN_ITERATION_CAP_FAILURES now pass — remove them from the list:\n${unexpectedPasses.join('\n')}`
  );
});

test('WASM band rendering matches full rendering byte-for-byte', () => {
  const scenes = [
    ['mandelbrot', 0.005, fixtures[0][2], fixtures[0][3]],
    ['dendrite', 1.72, fixtures[1][2], fixtures[1][3]],
    ['julia', 2.06, fixtures[2][2], fixtures[2][3]],
    ['burning-ship', 0.069, '-2.0', '0.0'],
    ['tricorn', 2.94, '-2.0', '0.0'],
  ];

  for (const [id, initial, sx, sy] of scenes) {
    for (const zoom of [1024, 1e6, 1e100]) {
      const w = 231;
      const h = 151;
      const job = { id, w, h, zoom, cx: +sx, cy: +sy, span: initial / zoom, preview: false };
      if (zoom > 1e5) {
        job.fx = fixed(sx);
        job.fy = fixed(sy);
      }

      const fullWasm = wasmEngine.renderField(job);
      const fullJs = jsEngine.renderField(job);
      assert.equal(Buffer.compare(Buffer.from(fullWasm), Buffer.from(fullJs)), 0, `full mismatch ${id} ${zoom}`);

      // Interleave 4 workers with strip height 6 (deep) or 8 (shallow), matching viewer.js.
      const count = 4;
      const stripH = zoom > 1e5 ? 6 : 8;
      const chunks = Array.from({ length: count }, () => []);
      const rowCounts = new Int32Array(count);
      let y = 0;
      let seed = 14739 ^ 0x9e3779b9;
      let slot = 0;
      while (y < h) {
        const rows = Math.min(stripH, h - y);
        chunks[slot].push(y, rows, seed >>> 0);
        rowCounts[slot] += rows;
        seed = advanceSeed(seed, w * rows);
        y += rows;
        if (++slot === count) slot = 0;
      }

      const assembled = new Uint8ClampedArray(w * h * 4);
      const rowBytes = w * 4;
      for (let c = 0; c < count; c++) {
        const bands = chunks[c];
        const rcap = rowCounts[c] * rowBytes;
        const part = wasmEngine.renderField({ ...job, bands, rcap });
        let pos = 0;
        for (let i = 0; i < bands.length; i += 3) {
          const size = bands[i + 1] * rowBytes;
          assembled.set(part.subarray(pos, pos + size), bands[i] * rowBytes);
          pos += size;
        }
      }

      assert.equal(
        Buffer.compare(Buffer.from(assembled), Buffer.from(fullWasm)),
        0,
        `banded render differs from full render for ${id} at zoom=${zoom}`
      );
    }
  }
});

test('view links round-trip shallow doubles and 448-bit deep coordinates bit-for-bit', () => {
  // Shallow views across all nine fractals
  for (const spec of codec.FRACTALS) {
    for (const zoom of [0.42, 1, 7.5, 11.9]) {
      const view = { id: spec.id, cx: spec.cx + 0.012345678901234, cy: spec.cy - 0.098765432109876, zoom, span: spec.span / zoom };
      const hash = codec.encodeViewHash(view);
      const decoded = codec.decodeViewHash(hash);
      assert.ok(decoded, `failed to decode shallow hash for ${spec.id}`);
      assert.equal(decoded.id, view.id);
      assert.equal(decoded.zoom, view.zoom);
      assert.equal(decoded.cx, view.cx);
      assert.equal(decoded.cy, view.cy);
      assert.equal(decoded.fx, undefined);
      assert.equal(decoded.fy, undefined);
    }
  }

  // Deep views including arbitrary LSB perturbations in 448-bit fixed-point
  const deepCases = [
    ['mandelbrot', 1.01e5, fixed(fixtures[0][2]), fixed(fixtures[0][3])],
    ['mandelbrot', 1e100, fixed(fixtures[0][2]) + 1n, fixed(fixtures[0][3]) - 1n],
    ['dendrite', 1e30, fixed(fixtures[1][2]) - 7n, fixed(fixtures[1][3]) + 13n],
    ['julia', 1e60, fixed(fixtures[2][2]) + 3n, fixed(fixtures[2][3]) - 5n],
    ['burning-ship', 1e20, -2n * (1n << 448n) + 1n, 1n],
    ['tricorn', 1e40, 0n, -(1n << 448n) + 1n],
    ['fern', 25, codec.decimalToFixed('-0.0392') + 1n, codec.decimalToFixed('1.225') - 1n],
    ['sierpinski', 1e15, 0n, codec.decimalToFixed('-1.24') + 1n],
    ['tree', 1e50, 1n, -1n],
    ['newton', 1e12, 0n, 0n],
  ];
  for (const [id, zoom, fx, fy] of deepCases) {
    const spec = codec.FRACTAL_BY_ID[id];
    const view = { id, fx, fy, cx: Number(fx) / codec.S448, cy: Number(fy) / codec.S448, zoom, span: spec.span / zoom };
    const hash = codec.encodeViewHash(view);
    const decoded = codec.decodeViewHash(hash);
    assert.ok(decoded, `failed to decode deep hash for ${id} zoom=${zoom}`);
    assert.equal(decoded.id, id);
    assert.equal(decoded.zoom, zoom);
    assert.equal(decoded.fx, fx, `fx bit mismatch for ${id} zoom=${zoom}`);
    assert.equal(decoded.fy, fy, `fy bit mismatch for ${id} zoom=${zoom}`);
  }

  // Every curated deep location preset round-trips bit-for-bit
  for (const loc of codec.DEEP_LOCATIONS) {
    const v = codec.locationToView(loc);
    const decoded = codec.decodeViewHash(codec.encodeViewHash(v));
    assert.equal(decoded.id, v.id);
    assert.equal(decoded.zoom, v.zoom);
    assert.equal(decoded.fx, v.fx, `preset ${loc.name} fx mismatch`);
    assert.equal(decoded.fy, v.fy, `preset ${loc.name} fy mismatch`);
  }

  // Malformed hashes return null
  for (const bad of ['', '#', '#f=unknown', '#f=mandelbrot&z=-5', '#f=mandelbrot&z=1e10&x=abc&y=0']) {
    assert.equal(codec.decodeViewHash(bad), null, `expected null for ${bad}`);
  }
});

test('rendered shading distinguishes interior background from escaping palette in JS and WASM', () => {
  // Verify actual rendered RGBA output (not just shade-reference.cjs against itself):
  // interior Mandelbrot pixels around (0, 0) stay near the dark ink background (R<G<B, B-R≈10),
  // while escaping pixels around (-1.5, 0) receive positive palette pigment in both JS and WASM.
  const interiorJob = { id: 'mandelbrot', cx: 0, cy: 0, zoom: 100, span: 0.005 / 100, w: 32, h: 32, preview: false };
  const escapingJob = { id: 'mandelbrot', cx: -1.75, cy: 0.03, zoom: 10, span: 0.005 / 10, w: 32, h: 32, preview: false };
  for (const [label, eng] of [['JS', jsEngine], ['WASM', wasmEngine]]) {
    const inside = eng.renderField(interiorJob);
    const outside = eng.renderField(escapingJob);
    let insideMaxR = 0;
    let outsideBright = 0;
    for (let i = 0; i < inside.length; i += 4) {
      if (inside[i] > insideMaxR) insideMaxR = inside[i];
      assert.equal(inside[i + 3], 255, `${label} interior alpha`);
      assert.ok(inside[i + 2] > inside[i], `${label} interior ink tint B > R`);
      if (outside[i] + outside[i + 1] + outside[i + 2] > 120) outsideBright++;
    }
    assert.ok(insideMaxR < 25, `${label} interior region unexpectedly bright: maxR=${insideMaxR}`);
    assert.ok(outsideBright > 100, `${label} escaping region did not shade with palette: bright=${outsideBright}`);
  }

  // Also verify shade-reference.cjs helper invariants
  const palette = jsEngine.fieldPalette('mandelbrot');
  const interior = shadeRef.shade(-1, 0, palette, 10, 20, -0.5, 0.2, true);
  assert.equal(interior.length, 3);
  assert.equal(interior[1] - interior[0], 3);
  assert.equal(interior[2] - interior[0], 10);
  const flat = shadeRef.shade(25, 0, palette, 10, 20, -0.5, 0.2, true);
  const steep = shadeRef.shade(25, 20, palette, 10, 20, -0.5, 0.2, true);
  assert.ok(flat[0] + flat[1] + flat[2] > steep[0] + steep[1] + steep[2]);
  assert.equal(shadeRef.slopeOf(-1, [10, 20]), 0);
  assert.equal(shadeRef.slopeOf(10, [-1, 10]), shadeRef.STEEP / 2);
});
