'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..');
const S = 2 ** 448;
const { parse, direct, kinds } = require('./make-truth.cjs');
const read = name => fs.readFileSync(path.join(ROOT, name), 'utf8');

function job(s) {
  const fx = parse(s.x),
    fy = parse(s.y);
  return {
    id: s.id,
    zoom: s.zoom,
    span: s.span,
    points: s.points,
    w: 512,
    h: 512,
    cx: Number(fx) / S,
    cy: Number(fy) / S,
    ...(s.zoom > 1e5 && { fx, fy }),
  };
}

function cpu(scenes) {
  const engine = () => Function(read('engine.js') + ';return renderField')();
  const js = engine(),
    wasm = engine();
  assert(wasm.initWasm(fs.readFileSync(path.join(ROOT, 'kernels/kernels.wasm'))));
  const rows = { js: [], wasm: [], simd: [] };
  for (const s of scenes) {
    const j = job(s);
    for (const [name, run] of [
      ['js', js],
      ['wasm', wasm],
    ]) {
      const counts = Array.from(run(j));
      rows[name].push({ counts, limit: run._lastLimit });
    }
    const points = s.points.flatMap(([x, y], i) =>
      Array.from({ length: 8 }, (_, l) => [l === (i & 7) ? x : s.points[(i + l + 1) % s.points.length][0], y]),
    );
    const limit = wasm._lastLimit;
    const all = wasm({ ...j, points, limit });
    rows.simd.push({ limit, counts: s.points.map((_, i) => all[8 * i + (i & 7)]) });
  }
  return rows;
}
const { launchArgs, buildPatchedGPUProbeSource } = require('./gpu-probe.cjs');
async function gpu(browser, kind, scenes, source = read('engine-gpu.js')) {
  const page = await browser.newPage();
  page.on('pageerror', e => console.error(e.message));
  try {
    if (kind === 'webgl2')
      await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
    await page.route('**/*', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto('https://local.test/');
    const w = scenes[0].points.length === 32 ? 8 : 16,
      h = scenes[0].points.length / w;
    // Use a complete, deterministic survey for both versions. The injected
    // offsets must reach both the float32 shader and the double retry.
    const code = buildPatchedGPUProbeSource(source)
      .replace('i32(pixel.y)*16', 'i32(pixel.y)*' + w)
      .replace('transfer(plan,R);', 'transfer(plan,R);window.view={R,ox,oy,fx:plan.fx,fy:plan.fy};window.plan=plan;')
      .replace('setup(job,palette,3)', 'setup(job,palette,Infinity)')
      .replace(
        'const dx=ox+(x-job.w/2)*step,dy=oy+(y-job.h/2)*step;',
        'const [a,b]=window.samples[y*job.w+x];const dx=ox+a*job.span,dy=oy+b*job.span;',
      )
      .replace(
        'remaining-=plan.trace.steps;',
        'window.trials.push([y*job.w+x,plan.trace.steps,count>=0&&plan.trace.escape<limit]);remaining-=plan.trace.steps;',
      )
      // Pack the low bit of the raw escape step beside the normal 1/256
      // count. Smoothing subtracts between 0.47 and 1.49 steps here.
      .replace('v=floor((c.x+4.0+c.y)*256.0+0.5);', 'v=2.0*floor((c.x+4.0+c.y)*256.0+0.5)+f32(i32(c.x)&1);');
    await page.addScriptTag({ content: code });
    return await page.evaluate(
      async ({ kind, jobs, w, h }) => {
        const gpu = KX.fieldGPU;
        await new Promise(done => {
          gpu.start(done);
          if (!gpu.pending()) done();
        });
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true }),
          rows = [];
        for (const j of jobs) {
          j.w = w;
          j.h = h;
          await gpu.prepare(j.id);
          await new Promise(done => gpu.after(done));
          if (!gpu.canRender(j)) throw Error('unavailable ' + kind);
          probeData.fill(0, 68);
          probeData.set(
            j.points.flat().map(v => v * Math.min(w, h)),
            68,
          );
          window.samples = j.points;
          window.trials = [];
          let out;
          await gpu.refine(j, Array(5).fill([0, 0, 0]), target => {
            out = target;
          });

          if (!out?.getContext(kind) || out.width !== w || out.height !== h) throw Error('wrong canvas ' + kind);
          ctx.drawImage(out, 0, 0);
          const data = ctx.getImageData(0, 0, w, h).data;
          const steps = [];
          const counts = j.points.map((_, i) => {
            const v = data[4 * i] * 65536 + data[4 * i + 1] * 256 + data[4 * i + 2];
            const smooth = v ? (v >> 1) / 256 - 4 : -9;
            const n = Math.round((smooth + 1 - (v & 1)) / 2) * 2 + (v & 1);
            steps.push(v ? n : -1);
            return smooth;
          });
          const extra = plan.ref.last - probeData[16] + (plan.ref === plan.zero ? 0 : plan.zero.last - probeData[18]);
          rows.push({
            counts,
            steps,
            trials: window.trials,
            extra,
            limit: probeData[2],
            prefix: probeData[15],
            view: window.view,
          });
        }
        return rows;
      },
      { kind, jobs: scenes.map(job), w, h },
    );
  } finally {
    await page.close();
  }
}
async function record(set, folder) {
  const { execFileSync } = require('node:child_process');
  const baseline = name => execFileSync('git', ['show', 'ce3fd42:' + name], { cwd: ROOT });
  for (const name of ['engine.js', 'kernels/kernels.wasm']) {
    assert.ok(baseline(name).equals(fs.readFileSync(path.join(ROOT, name))), name + ' changed');
  }
  const scenes = require('./' + set + '.json');
  fs.mkdirSync(folder, { recursive: true });
  for (const version of ['before', 'after']) {
    const rows = cpu(scenes);
    const source = version === 'before' ? baseline('engine-gpu.js').toString() : read('engine-gpu.js');
    const browser = await chromium.launch({ executablePath: process.env.CHROME, args: launchArgs() });
    try {
      for (const api of ['webgpu', 'webgl2']) {
        rows[api] = await gpu(browser, api, scenes, source);
        console.log(version, api, browser.version());
      }
      fs.writeFileSync(
        path.join(folder, version + '.json'),
        JSON.stringify(rows, (_, v) => (typeof v === 'bigint' ? String(v) : v)),
      );
    } finally {
      await browser.close();
    }
  }
}
if (require.main === module) record(process.argv[2], process.argv[3]);
module.exports = { gpu };
