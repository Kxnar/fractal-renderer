'use strict';
// Independent check on real frame pixels, including the neighbourhood used
// by the colour filter. Only recompute changes larger than its 2/255 tolerance.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { ROOT } = require('./common.cjs');
const { kernels } = require('./deep-accuracy.cjs');
const { DEEP_LOCATIONS, locationToView } = require('../viewer.js');
const { kinds, direct } = require('../test/make-truth.cjs');
const { slopeOf, shade } = require('../test/shade-reference.cjs');
const engines = kernels.map(bytes => {
  const api = Function(fs.readFileSync(ROOT + '/engine.js', 'utf8') + ';return {renderField,fieldPalette}')();
  assert(api.renderField.initWasm(bytes));
  return api;
});

function check(loc) {
  const job = { ...locationToView(loc), w: 320, h: 180 };
  const { id, w, h, fx, fy, cx, cy } = job;
  const limit = engines[0].renderField({ ...job, probeOnly: true });
  assert(limit < 20000, 'oracle must cover the entire rendering budget');
  const [a, b] = engines.map(e => e.renderField({ ...job, limit }));
  const unit = job.span / Math.min(w, h), counts = new Map();
  const palette = engines[0].fieldPalette(id);
  function count(x, y) {
    const i = y*w+x;
    if (!counts.has(i)) {
      // Match the frame's multiplication order, then add on the 448-bit grid.
      const px = fx + BigInt(Math.round((x-w/2)*unit * 2**448));
      const py = fy + BigInt(Math.round((y-h/2)*unit * 2**448));
      const values = [640n,768n,1024n].map(bits => direct(kinds.indexOf(id), px, py, bits));
      const ok = values.every(v => v.toFixed(6) === values[0].toFixed(6));
      counts.set(i, ok ? (values[0] > limit ? -1 : values[0]) : NaN);
    }
    return counts.get(i);
  }
  const row = { scene: loc.name, limit, over2: 0, excluded: 0, before: 0, after: 0,
    fixed: 0, lost: 0, rgbErrorBefore: 0, rgbErrorAfter: 0 };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = 4*(y*w+x);
    const diff = [0,1,2].map(c => Math.abs(a[i+c]-b[i+c]));
    if (Math.max(...diff) <= 2) continue;
    row.over2++;
    const center = count(x,y), near = [];
    if (x) near.push(count(x-1,y));
    if (x+1 < w) near.push(count(x+1,y));
    if (y) near.push(count(x,y-1));
    if (y+1 < h) near.push(count(x,y+1));
    if (![center, ...near].every(Number.isFinite)) { row.excluded++; continue; }
    const rgb = Uint8ClampedArray.from(shade(center, slopeOf(center, near), palette, x, y, cx, cy));
    const errors = frame => [0,1,2].map(c => Math.abs(frame[i+c]-rgb[c]));
    const old = errors(a), next = errors(b);
    const p = Math.max(...old) <= 2, q = Math.max(...next) <= 2;
    row.before += p;
    row.after += q;
    row.fixed += !p && q;
    row.lost += p && !q;
    row.rgbErrorBefore += old[0]+old[1]+old[2];
    row.rgbErrorAfter += next[0]+next[1]+next[2];
  }
  return row;
}

let first = true;
for (const loc of DEEP_LOCATIONS.filter(s => s.id !== 'newton')) {
  const row = check(loc);
  if (first) console.log(Object.keys(row).join(','));
  first = false;
  console.log(Object.values(row).join(','));
}
