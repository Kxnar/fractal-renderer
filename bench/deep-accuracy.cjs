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

const original = '9a9856deec9cd4d6f9b61a749c25208db9687e25';
const recheck = process.argv.includes('--recheck');
const baseline = recheck ? '655ec62f930a9be0f14a41a7772ee7ce0565279a' : original;
const kernels = [
  execFileSync('git', ['show', baseline + ':kernels/kernels.wasm'], { cwd: ROOT }),
  fs.readFileSync(ROOT + '/kernels/kernels.wasm'),
];
module.exports = { baseline, kernels, original, recheck };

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
  assert(run._w, 'unexpected fallback to JS');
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

// The oracle parser truncates at 448 bits. Encode each shifted centre
// exactly so it and the renderer use the same integer.
function midpointScenes() {
  const d = require('../test/descents.json').find(s => s.id === 'burning-ship');
  const descents = truth.filter(s => s.id === d.id && s.name === 'descent');
  return descents.slice(1).map((s, scene) => {
    const zoom = Math.sqrt(descents[scene].zoom * s.zoom), span = d.span / zoom;
    function shifted(value, delta) {
      const q = parse(value) + BigInt(Math.round(delta * span * 2**448));
      const digits = ((q < 0n ? -q : q) * 5n**448n).toString().padStart(449, '0');
      return (q < 0n ? '-' : '') + digits.slice(0, -448) + '.' + digits.slice(-448);
    }
    let seed = 0x73747231 + scene;
    const random = () => (seed = Math.imul(seed, 48271) >>> 0) / 2**32;
    const points = Array.from({ length: 256 }, (_, i) =>
      [((i%16) + random())/16 - .5, ((i>>4) + random())/16 - .5]);
    const sample = { id: d.id, scene, zoom, span, x: shifted(d.x, 1/8), y: shifted(d.y, -1/4), points };
    return { ...sample, ...reference(sample) };
  });
}

if (require.main === module) {
  const runs = kernels.map(load);
  score('truth', truth, runs);
  score('boundary', require('../test/boundary.json'), runs);
  for (const [name, seed] of [['new', 0x29122026], ...(recheck ? [['heldout', 0x6d617031]] : [])]) {
    const fresh = [];
    for (const [scene, s] of truth.entries()) {
      if (s.zoom <= 1e5) continue;
      const sample = draw(s, scene, seed + scene);
      if (sample) fresh.push({ ...sample, ...reference(sample) });
    }
    score(name, fresh, runs);
  }
  if (recheck) score('midpoint', midpointScenes(), runs);
}
