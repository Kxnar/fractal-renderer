'use strict';
// Diagnose recorded results offline. No truth values enter the renderer.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { parse, direct, kinds } = require('./make-truth.cjs');
const S = 2 ** 448;
const planSource = fs.readFileSync(path.join(__dirname, '../engine-gpu.js'), 'utf8').split('window.KX')[0];
const fieldPlan = Function(planSource + ';return fieldPlan')();
const match = (v, t) => (t < 0 ? v < 0 : v >= 0 && Math.abs(v - t) < 0.05);
const fixed = x => BigInt(Math.round(x * S));
const reasons = ['limit', 'delicate', 'input64', 'placement32', 'shader', 'shortcut', 'reanchor', 'unresolved'];

// For CPU counts the raw step is unique except in a short overlap at
// the ends of the possible smoothing range. Never guess in that overlap.
function raw(v) {
  if (v < 0) return -1;
  const lo = Math.ceil(v + Math.log2(Math.log(16)) - 1 - 1e-6);
  const hi = Math.floor(v + Math.log2(Math.log(260)) - 1 + 1e-6);
  return lo === hi ? lo : null;
}

function diagnose(s, row) {
  const kind = kinds.indexOf(s.id),
    gpu = !!row.view;
  const fx = parse(s.x),
    fy = parse(s.y);
  const anchor = v => (s.zoom > 1e5 ? v : BigInt(Number(v)));
  const ax = gpu ? BigInt(row.view.fx) : anchor(fx);
  const ay = gpu ? BigInt(row.view.fy) : anchor(fy);
  const index = [2, 0, 1, 3, 4][kind];
  function make(x, y) {
    const p = fieldPlan(index);
    p.anchor(x, y);
    p.ref.grow(1024);
    p.zero.grow(1024);
    return p;
  }
  const plan = make(ax, ay);
  const replay = (p, x, y) => p.trace(p.begin(1), x, y, 20001, false);
  const prefix = gpu && plan.prefix(row.view.R);
  return k => {
    const truth = s.counts[k],
      [a, b] = s.points[k];
    const dx = a * s.span,
      dy = b * s.span,
      x = fx + fixed(dx),
      y = fy + fixed(dy);
    const ok = v => match(v, truth);
    if (row.counts[k] < 0 && (gpu ? s.steps[k] >= row.limit : truth > row.limit)) return 'limit';
    if (!ok(direct(kind, x, y, 448n))) return 'delicate';
    // Shallow CPU evaluation adds the offset to the rounded centre first.
    const shallow = !gpu && s.zoom <= 1e5;
    const px = shallow ? fixed(Number(ax) / S + dx) : anchor(fx) + fixed(dx);
    const py = shallow ? fixed(Number(ay) / S + dy) : anchor(fy) + fixed(dy);
    if ((px !== x || py !== y) && !ok(direct(kind, px, py))) return 'input64';
    const u = Number(px - ax) / S,
      v = Number(py - ay) / S;
    if (ok(replay(plan, u, v))) {
      if (!gpu) return 'shortcut';
      const { R, ox, oy } = row.view,
        f = Math.fround,
        edge = s.points.length === 32 ? 4 : 16;
      // Isolate float32 placement in the series variable. Leave the
      // subsequent recurrence and orbit storage at double precision.
      const place = (t, o) => f(f(f(t * edge) * f(s.span / edge / R)) + f(o / R)) * R;
      const tx = place(a, ox),
        ty = place(b, oy);
      if (!ok(replay(plan, tx, ty))) return 'placement32';
      if (!ok(plan.trace(prefix, tx, ty, 20001, false))) return 'shortcut';
      return 'shader';
    }
    // Hold the target fixed. Move just the reference to a nearby point,
    // retaining roughly 24 significant bits of the displacement.
    const nearby = d => {
      if (!d) return 0n;
      const unit = 2 ** (Math.floor(Math.log2(Math.abs(d))) - 23);
      return fixed(Math.round(d / unit) * unit);
    };
    const bx = ax + nearby(u),
      by = ay + nearby(v);
    if (ok(replay(make(bx, by), Number(px - bx) / S, Number(py - by) / S))) return 'reanchor';
    return 'unresolved';
  };
}

function score(scenes, before, after, folder) {
  const summary = [],
    points = [];
  const worse = [['scene', 'sample', 'path', 'expected', 'before', 'after', 'bothMatched']];
  const columns = [
    'scene',
    'map',
    'zoom',
    'path',
    'converged',
    'stable',
    'before',
    'after',
    'stableBefore',
    'stableAfter',
    'fixed',
    'lost',
    'tried',
    'applied',
    'iterations',
    'referenceSteps',
    'limitUsed',
  ];
  const labels = [...reasons, 'smoothOnly', 'ambiguousStep'];
  summary.push(
    columns.concat(
      labels.map(l => 'before_' + l),
      labels.map(l => 'after_' + l),
    ),
  );
  points.push([
    'scene',
    'sample',
    'path',
    'expected',
    'before',
    'after',
    'tried',
    'beforeCause',
    'afterCause',
    'beforeStep',
    'afterStep',
    'expectedStep',
  ]);
  for (const name of Object.keys(before)) {
    const totals = {};
    const zeros = () => Object.fromEntries(labels.map(k => [k, 0]));
    const prior = zeros(),
      remaining = zeros();
    scenes.forEach((s, i) => {
      const a = before[name][i],
        b = after[name][i],
        scene = s.scene ?? i;
      assert.equal(a.limit, b.limit);
      const trials = b.trials || [],
        tried = new Set(trials.map(t => t[0]));
      let n = 0,
        stable = 0,
        was = 0,
        now = 0,
        oldStable = 0,
        newStable = 0,
        fixed = 0,
        lost = 0;
      const old = zeros(),
        current = zeros();
      let classify;
      for (const [k, t] of s.counts.entries()) {
        const x = a.counts[k],
          y = b.counts[k];
        if (!tried.has(k)) assert.equal(y, x, `${name} ${scene}/${k} changed without retry`);
        if (s.converged[k] !== '1') continue;
        const p = match(x, t),
          q = match(y, t);
        n++;
        was += p;
        now += q;
        fixed += !p && q;
        lost += p && !q;
        if (s.stable[k] === '1') {
          stable++;
          oldStable += p;
          newStable += q;
        }
        if ((p && !q) || (t >= 0 && x >= 0 && y >= 0 && Math.abs(y - t) > Math.abs(x - t))) {
          worse.push([scene, k, name, t, x, y, +(p && q)]);
        }
        if (p && q) continue;
        classify ||= diagnose(s, a);
        const oldStep = a.steps?.[k] ?? raw(x),
          newStep = b.steps?.[k] ?? raw(y);
        const prev = p ? '' : classify(k);
        const next = q ? '' : x === y ? prev : diagnose(s, b)(k);
        function tally(obj, reason, step) {
          if (!reason) return;
          obj[reason]++;
          if (step === null) obj.ambiguousStep++;
          else if (step >= 0 && step === s.steps[k]) obj.smoothOnly++;
        }
        tally(old, prev, oldStep);
        tally(current, next, newStep);
        points.push([scene, k, name, t, x, y, +tried.has(k), prev, next, oldStep, newStep, s.steps[k]]);
      }
      const work = trials.reduce((sum, t) => sum + t[1], 0);
      assert.ok(trials.length <= Math.min(1024, s.points.length / 8) && work <= 524288);
      const values = [
        scene,
        s.id,
        s.zoom,
        name,
        n,
        stable,
        was,
        now,
        oldStable,
        newStable,
        fixed,
        lost,
        trials.length,
        trials.filter(t => t[2]).length,
        work,
        b.extra || 0,
        b.limit,
      ];
      for (let j = 4; j < values.length - 1; j++) totals[columns[j]] = (totals[columns[j]] || 0) + values[j];
      for (const k of labels) {
        prior[k] += old[k];
        remaining[k] += current[k];
      }
      summary.push(values.concat(Object.values(old), Object.values(current)));
    });
    console.log(name, JSON.stringify({ totals, prior, remaining }));
  }
  for (const [file, table] of [
    ['scenes', summary],
    ['misses', points],
    ['worse', worse],
  ]) {
    fs.writeFileSync(path.join(folder, file + '.csv'), table.map(line => line.join(',')).join('\n') + '\n');
  }
}
if (require.main === module) {
  const [set, folder] = process.argv.slice(2);
  const load = name => JSON.parse(fs.readFileSync(path.join(folder, name + '.json')));
  score(require('./' + set + '.json'), load('before'), load('after'), folder);
}
