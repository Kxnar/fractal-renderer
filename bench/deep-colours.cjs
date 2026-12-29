'use strict';
// Independent check on real frame pixels, including the neighbourhood used
// by the colour filter. --recheck also scores historical and random pixels.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { ROOT } = require('./common.cjs');
const { kernels, original, recheck } = require('./deep-accuracy.cjs');
const { DEEP_LOCATIONS, locationToView } = require('../viewer.js');
const { kinds, direct, parse } = require('../test/make-truth.cjs');
const { slopeOf, shade } = require('../test/shade-reference.cjs');

function engine(bytes) {
  // Diagnostic only: points below are already multiplied by the frame's
  // pixel spacing. Re-dividing by span before the call can change a bit.
  const src = fs.readFileSync(ROOT + '/engine.js', 'utf8');
  const point = 'points[i][0]*span;f64[i*2+1]=points[i][1]*span;';
  assert(src.includes(point));
  const api = Function(src.replace(point, point.replaceAll('*span', '')) + ';return {renderField,fieldPalette,deepEvaluator}')();
  assert(api.renderField.initWasm(bytes));
  return api;
}
const [base, next] = kernels.map(engine);
const first = recheck && engine(execFileSync('git', ['show', original + ':kernels/kernels.wasm'], { cwd: ROOT }));

function check(loc, index, shifted, descent = false) {
  const job = { ...loc, w: 320, h: 180 };
  const unit = job.span / Math.min(job.w, job.h);
  const fixed = x => BigInt(Math.round(x * unit * 2**448));
  if (shifted) {
    job.fx += fixed(3/8); job.fy += fixed(-5/8);
    job.cx = Number(job.fx)/2**448; job.cy = Number(job.fy)/2**448;
  }
  const { id, w, h, fx, fy, cx, cy } = job;
  const limit = base.renderField({ ...job, probeOnly: true });
  assert(limit < 20000, 'oracle must cover the entire rendering budget');
  const own = next.renderField({ ...job, probeOnly: true });
  const a = base.renderField({ ...job, limit }), b = next.renderField({ ...job, limit });
  const old = first && !shifted && !descent && first.renderField({ ...job, limit });
  const palette = base.fieldPalette(id), counts = new Map();
  function count(k) {
    if (!counts.has(k)) {
      const px = fx + fixed(k%w-w/2), py = fy + fixed(Math.floor(k/w)-h/2);
      const values = [640n,768n,1024n].map(bits => direct(kinds.indexOf(id), px, py, bits));
      const ok = values.every(v => v.toFixed(6) === values[0].toFixed(6));
      counts.set(k, ok ? (values[0] > limit ? -1 : values[0]) : NaN);
    }
    return counts.get(k);
  }
  const changed = (p, q, k) => [0,1,2].some(c => Math.abs(p[4*k+c]-q[4*k+c]) > 2);
  const group = descent ? 'descent' : shifted ? 'shifted' : 'changed';
  const sets = { [group]: [] };
  if (old) sets.historical = [];
  for (let k = 0; k < w*h; k++) {
    if (changed(a, b, k)) sets[group].push(k);
    if (old && changed(old, a, k)) sets.historical.push(k);
  }
  if (shifted) {
    let seed = 0x72676231 + index;
    const random = () => (seed = Math.imul(seed, 48271) >>> 0) / 2**32;
    const sample = new Set();
    while (sample.size < 128) sample.add(Math.floor(random()*w*h));
    sets.random = [...sample];
  }

  // Reconstruct the deployed frame's own counts in row order (same SIMD
  // neighbours). Compare reference shading of those inputs to actual RGB.
  let deployed, unskipped, direct448;
  if (old && sets.historical.length) {
    const points = Array.from({ length: w*h }, (_, k) => [(k%w-w/2)*unit, (Math.floor(k/w)-h/2)*unit]);
    deployed = base.renderField({ ...job, limit, points });
    // An infinite disk cannot pass the linear skip test. Replay the
    // original offsets from the first step, then with all 448 bits.
    function replay(directOnly) {
      const run = base.deepEvaluator(kinds.indexOf(id), fx, fy, limit+1, Infinity, directOnly);
      return k => {
        const value = run(...points[k]);
        return value > limit ? -1 : value;
      };
    }
    unskipped = replay(false);
    direct448 = replay(true);
  }
  assert(base.renderField._w && next.renderField._w && (!old || first.renderField._w));
  return Object.entries(sets).map(([set, pixels]) => {
    const row = { scene: loc.name, limit, ...(recheck ? { own, set, samples: pixels.length } : { over2: pixels.length }),
      excluded: 0, before: 0, after: 0, fixed: 0, lost: 0, rgbErrorBefore: 0, rgbErrorAfter: 0 };
    if (recheck) Object.assign(row, {
      originalLosses: 0, recovered: 0, centreMiss: 0, nearMiss: 0, shadeMiss: 0,
      noSkipMatches: 0, noSkipFixed: 0, noSkipLost: 0, noSkipRecovered: 0, direct448Recovered: 0,
    });
    for (const k of pixels) {
      const x = k%w, y = Math.floor(k/w), near = [];
      if (x) near.push(k-1);
      if (x+1 < w) near.push(k+1);
      if (y) near.push(k-w);
      if (y+1 < h) near.push(k+w);
      if (![k, ...near].map(count).every(Number.isFinite)) { row.excluded++; continue; }
      const colour = get => Uint8ClampedArray.from(
        shade(get(k), slopeOf(get(k), near.map(get)), palette, x, y, cx, cy));
      const rgb = colour(count);
      const errors = (frame, target = rgb) => [0,1,2].map(c => Math.abs(frame[4*k+c]-target[c]));
      const before = errors(a), after = errors(b);
      const p = Math.max(...before) <= 2, q = Math.max(...after) <= 2;
      row.before += p;
      row.after += q;
      row.fixed += !p && q;
      row.lost += p && !q;
      row.rgbErrorBefore += before[0]+before[1]+before[2];
      row.rgbErrorAfter += after[0]+after[1]+after[2];
      if (set === 'historical') {
        row.shadeMiss += Math.max(...errors(a, colour(j => deployed[j]))) > 2;
        const matches = get => colour(get).every((c, j) => Math.abs(c - rgb[j]) <= 2);
        const plain = matches(unskipped);
        row.noSkipMatches += plain;
        row.noSkipFixed += !p && plain;
        row.noSkipLost += p && !plain;
        if (!p && Math.max(...errors(old)) <= 2) {
          const miss = j => Math.abs(deployed[j] - count(j)) >= .05;
          row.originalLosses++;
          row.recovered += q;
          row.centreMiss += miss(k);
          row.nearMiss += near.some(miss);
          row.noSkipRecovered += plain;
          row.direct448Recovered += matches(direct448);
        }
      }
    }
    return row;
  });
}

let header = true;
function print(rows) {
  for (const row of rows) {
    if (header) console.log(Object.keys(row).join(','));
    header = false;
    console.log(Object.values(row).join(','));
  }
}
for (const shifted of recheck ? [false, true] : [false]) {
  for (const [index, loc] of DEEP_LOCATIONS.filter(s => s.id !== 'newton').entries()) {
    print(check({ ...locationToView(loc), name: loc.name }, index, shifted));
  }
}
// Extra check of the other worker frames that changed. The descent
// corpus truncates its centre, whereas the presets round theirs.
if (recheck) {
  for (const [index, s] of require('../test/truth.json').entries()) {
    if (s.id !== 'burning-ship' || s.name !== 'descent' || s.zoom <= 1e5) continue;
    const { id, zoom, span } = s, fx = parse(s.x), fy = parse(s.y);
    print(check({ id, zoom, span, fx, fy, cx: Number(fx)/2**448, cy: Number(fy)/2**448, name: index },
      index, false, true));
  }
}
