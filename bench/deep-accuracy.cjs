'use strict';
// Compare the same viewer with the original and current kernels. No oracle
// values enter the renderer. One thread, including new direct reference work.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { ROOT } = require('./common.cjs');
const { draw } = require('../test/make-boundary.cjs');
const { parse, reference } = require('../test/make-truth.cjs');
const truth = require('../test/truth.json');

const baseline = '9a9856deec9cd4d6f9b61a749c25208db9687e25';
const kernels = [
  execFileSync('git', ['show', baseline + ':kernels/kernels.wasm'], { cwd: ROOT }),
  fs.readFileSync(ROOT + '/kernels/kernels.wasm'),
];
module.exports = { baseline, kernels };

function load(bytes) {
  const run = Function(fs.readFileSync(ROOT + '/engine.js', 'utf8') + ';return renderField')();
  assert(run.initWasm(bytes));
  return run;
}

function counts(run, job, limit) {
  const { points } = job;
  const scalar = run({ ...job, limit });
  // Same rotating target lane and unrelated neighbours as the unit suite.
  const lanes = points.flatMap(([x, y], i) =>
    Array.from({ length: 8 }, (_, j) => [j === (i & 7) ? x : points[(i + j + 1) % points.length][0], y]));
  const all = run({ ...job, points: lanes, limit });
  return [scalar, points.map((_, i) => all[8*i + (i & 7)])];
}

function compare(s, a, b) {
  const row = { converged: 0, stable: 0, before: 0, after: 0, stableBefore: 0, stableAfter: 0,
    fixed: 0, lost: 0, worse: 0 };
  for (const [i, ref] of s.counts.entries()) {
    if (s.converged[i] !== '1') continue;
    const match = x => ref < 0 ? x < 0 : x >= 0 && Math.abs(x - ref) < .05;
    const before = match(a[i]), after = match(b[i]);
    row.converged++;
    row.before += before;
    row.after += after;
    row.fixed += !before && after;
    row.lost += before && !after;
    if (s.stable[i] === '1') {
      row.stable++;
      row.stableBefore += before;
      row.stableAfter += after;
    }
    // Also flag increases of at least a tolerance among escaping pairs.
    if (ref >= 0 && a[i] >= 0 && b[i] >= 0 && Math.abs(b[i]-ref) >= Math.abs(a[i]-ref)+.05) row.worse++;
  }
  return row;
}

function score(name, scenes, runs) {
  for (const [index, s] of scenes.entries()) {
    const fx = parse(s.x), fy = parse(s.y);
    const job = { id: s.id, zoom: s.zoom, span: s.span, points: s.points, w: 512, h: 512,
      cx: Number(fx)/2**448, cy: Number(fy)/2**448, ...(s.zoom > 1e5 && { fx, fy }) };
    const [limit, own] = runs.map(run => run({ ...job, points: undefined, probeOnly: true }));
    const [before, after] = runs.map(run => counts(run, job, limit));
    const native = limit === own ? after : counts(runs[1], job, own);
    for (const [lane, path] of ['scalar', 'simd'].entries()) {
      const result = compare(s, before[lane], after[lane]);
      const live = compare(s, before[lane], native[lane]);
      const row = { set: name, scene: s.scene ?? index, map: s.id, zoom: s.zoom, path, limit, own,
        samples: s.points.length, ...result, live: live.after, liveStable: live.stableAfter,
        liveFixed: live.fixed, liveLost: live.lost };
      if (name === 'truth' && !index && !lane) console.log(Object.keys(row).join(','));
      console.log(Object.values(row).join(','));
    }
  }
}

if (require.main === module) {
  const runs = kernels.map(load);
  score('truth', truth, runs);
  score('boundary', require('../test/boundary.json'), runs);
  const fresh = [];
  for (const [scene, s] of truth.entries()) {
    if (s.zoom <= 1e5) continue;
    const sample = draw(s, scene, 0x29122026 + scene);
    if (sample) fresh.push({ ...sample, ...reference(sample) });
  }
  score('new', fresh, runs);
}
