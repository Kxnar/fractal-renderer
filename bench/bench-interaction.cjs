'use strict';

// What a viewer sees while zooming, not just how long a single job takes.
// Usage:
//   node bench/bench-interaction.cjs [--mode gpu,cpu] [--ids mandelbrot,julia,burning-ship]
//     [--size 1920x1080] [--dpr 1] [--rounds 1] [--json out.json] [--root checkout]
//
// For each start depth, sends one wheel event per animation frame for 60 frames around a point
// that keeps detail at every depth, then waits for the settled frame. Reports:
//   dt           time between animation frames (p50, p95, iqr, max)
//   detail       source texels per CSS pixel painted (1 = native at dpr 1) (p10, p50, iqr)
//   exact        share of frames painted from a render matching the exact camera geometry (not a numerical proof)
//   frameBackends per-frame backend breakdown during the 60-frame zoom gesture
//   settle       last sampled callback to viewer settlement, including debounce

const fs = require('node:fs');
const { chromium } = require('playwright');
const { fixtures, fixed, S: Q } = require('../test/fractal-fixtures.cjs');
const { parseArg, quantile, startStaticServer, launchArgs } = require('./common.cjs');

const scenes = Object.fromEntries(
  [...fixtures, ['burning-ship', 0.069, '-2.0', '0.0'], ['tricorn', 2.94, '-2.0', '0.0']].map(s => [s[0], s])
);
// Follow actual features at extreme magnification. The fern tip is the
// fixed point of its dominant map, transformed by the renderer's binary
// scale and translation. The tree follows alternating forks to their limit.
let x = 0n, y = BigInt(1.2 * Q), length = BigInt(.86 * Q), angle = 0;
for (let i = 0; length; i++) {
  x += length * BigInt(Math.sin(angle * Math.PI / 180) * Q) / BigInt(Q);
  y -= length * BigInt(Math.cos(angle * Math.PI / 180) * Q) / BigInt(Q);
  length = length * 685n / 1000n;
  angle += (i % 2 ? -1 : 1) * Math.max(30, 52 - 2 * i);
}
const anchors = {
  tree: [3.15, x, y],
  fern: [3.15, BigInt(-.0392 * Q) + BigInt(.245 * Q) * 640n / 241n,
    BigInt(1.225 * Q) - BigInt(.245 * Q) * 2400n / 241n],
  sierpinski: [3.25, 0n, fixed('-1.24')],
};
const STARTS = [1, 1e3, 1e6, 1e30, 1e96];

async function runInteractionBench({
  modes = ['gpu', 'cpu'],
  ids = ['mandelbrot', 'julia', 'burning-ship'],
  width = 1920,
  height = 1080,
  dpr = 1,
  rounds = 1,
  silent = false,
  root,
} = {}) {
  const server = await startStaticServer(root);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || undefined,
    args: launchArgs(),
  });
  const browserVersion = browser.version();
  const report = [];
  const adapters = {};

  try {
    for (const mode of modes) {
      const page = await browser.newPage({
        viewport: { width, height },
        deviceScaleFactor: dpr,
        reducedMotion: 'reduce',
      });
      page.on('pageerror', e => {
        console.error('page error', e.message);
        process.exitCode = 1;
      });
      await page.addInitScript(() => {
        const draw = CanvasRenderingContext2D.prototype.drawImage;
        window.painted = { detail: 0, exact: false, backend: 'unknown' };
        CanvasRenderingContext2D.prototype.drawImage = function (image, x, y, w, h, ...rest) {
          if (this.canvas.id === 'field') {
            const cw = this.canvas.clientWidth;
            const ch = this.canvas.clientHeight;
            const st = window.FractalViewer ? window.FractalViewer.getState() : null;
            window.painted = {
              detail: image.width / w,
              exact: Math.abs(x) < 0.01 && Math.abs(y) < 0.01 && Math.abs(w - cw) < 0.01 && Math.abs(h - ch) < 0.01,
              backend: st ? st.backend : 'unknown',
            };
          }
          return draw.call(this, image, x, y, w, h, ...rest);
        };
      });
      if (mode === 'cpu') {
        await page.route('**/engine-gpu.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
      }
      await page.goto(baseUrl + '/');
      await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled(), { timeout: 20000 });
      if (mode === 'cpu') {
        await page.waitForFunction(() => window.FractalViewer.getState().wasmReady, null, { timeout: 20000 });
      }

      const backend =
        mode === 'cpu'
          ? 'none (CPU WASM)'
          : await page.evaluate(async () => {
              const info = (await navigator.gpu?.requestAdapter())?.info;
              return info ? `${info.vendor || 'unknown'} ${info.architecture || ''}`.trim() : 'no webgpu';
            });
      adapters[mode] = backend;
      if (!silent) console.log(`\n${mode} ${width}x${height} dpr ${dpr} adapter ${backend}`);

      for (const id of ids) {
        const anchor = anchors[id];
        const [, span, sx, sy] = anchor
          ? [id, anchor[0], Number(anchor[1]) / Q, Number(anchor[2]) / Q]
          : scenes[id];
        const runs = [];
        for (let r = 0; r < rounds; r++) {
          const opened = await page.evaluate(async id => {
            const t = performance.now();
            window.FractalViewer.select(id);
            while (!window.FractalViewer.settled()) await new Promise(requestAnimationFrame);
            return performance.now() - t;
          }, id);

          const segments = await page.evaluate(
            async ({ id, span, sx, sy, fx, fy, starts }) => {
              const field = document.querySelector('#field');
              const out = [];
              const frame = () => new Promise(requestAnimationFrame);
              const settle = async () => {
                const t = performance.now();
                while (!window.FractalViewer.settled()) {
                  if (performance.now() - t > 20000) throw new Error('did not settle');
                  await frame();
                }
                return performance.now() - t;
              };
              for (const start of starts) {
                const target = { id, zoom: start, span: span / start, cx: +sx, cy: +sy };
                if (start > 1e5 || (start > 12 && ['fern', 'tree', 'sierpinski'].includes(id))) {
                  target.fx = BigInt(fx);
                  target.fy = BigInt(fy);
                }
                window.FractalViewer.setView(target);
                await settle();
                const dt = [];
                const detail = [];
                const frameBackends = {};
                let exact = 0;
                let last = await frame();
                for (let i = 0; i < 60; i++) {
                  field.dispatchEvent(
                    new WheelEvent('wheel', {
                      deltaY: -75,
                      clientX: innerWidth / 2,
                      clientY: innerHeight / 2,
                      cancelable: true,
                    })
                  );
                  const now = await frame();
                  await new Promise(r => setTimeout(r));
                  dt.push(now - last);
                  last = now;
                  detail.push(window.painted.detail);
                  exact += window.painted.exact ? 1 : 0;
                  const b = window.painted.backend || 'unknown';
                  frameBackends[b] = (frameBackends[b] || 0) + 1;
                }
                const settleMs = await settle();
                const st = window.FractalViewer.getState();
                out.push({
                  start,
                  end: st.view.zoom,
                  dt,
                  detail,
                  exact: exact / 60,
                  frameBackends,
                  settle: settleMs,
                  size: st.renderSize,
                  backend: st.backend,
                });
              }
              return out;
            },
            { id, span, sx, sy, fx: String(anchor?.[1] ?? fixed(sx)), fy: String(anchor?.[2] ?? fixed(sy)), starts: STARTS }
          );
          runs.push({ opened, segments });
        }

        if (!silent) {
          console.log(id, 'open to sharp ms', runs.map(r => r.opened.toFixed(0)).join(' '));
        }
        STARTS.forEach((start, i) => {
          const s = runs.map(r => r.segments[i]);
          const dt = s.flatMap(x => x.dt);
          const detail = s.flatMap(x => x.detail);
          const settles = s.map(x => x.settle);
          const frameBackends = {};
          for (const seg of s) {
            for (const [k, v] of Object.entries(seg.frameBackends)) {
              frameBackends[k] = (frameBackends[k] || 0) + v;
            }
          }
          const row = {
            mode,
            id,
            start,
            dt50: +quantile(dt, 0.5).toFixed(2),
            dtIqr: +(quantile(dt, 0.75) - quantile(dt, 0.25)).toFixed(2),
            dt95: +quantile(dt, 0.95).toFixed(2),
            dtMax: +Math.max(...dt).toFixed(2),
            detail10: +quantile(detail, 0.1).toFixed(3),
            detail50: +quantile(detail, 0.5).toFixed(3),
            detailIqr: +(quantile(detail, 0.75) - quantile(detail, 0.25)).toFixed(3),
            exact: +(s.reduce((a, x) => a + x.exact, 0) / s.length).toFixed(3),
            frameBackends,
            settle50: +quantile(settles, 0.5).toFixed(1),
            settle: settles.map(x => +x.toFixed(1)),
            size: s[0].size,
            backend: s[0].backend,
          };
          report.push(row);
          if (!silent) {
            const fb = Object.entries(frameBackends)
              .map(([k, v]) => `${k}:${v}`)
              .join(',');
            console.log(
              ' ',
              ('from ' + start.toExponential(0)).padEnd(11),
              'dt p50/p95/max',
              row.dt50.toFixed(1),
              row.dt95.toFixed(1),
              row.dtMax.toFixed(1),
              ' detail p10/p50',
              row.detail10.toFixed(2),
              row.detail50.toFixed(2),
              ' exact',
              (row.exact * 100).toFixed(0) + '%',
              ' settle ms',
              row.settle.map(x => x.toFixed(0)).join(' '),
              'at',
              row.size.join('x'),
              `[${fb}] -> ${row.backend}`
            );
          }
        });
      }
      await page.close();
    }
    return { size: [width, height], dpr, rounds, browserVersion, adapters, report };
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

if (require.main === module) {
  const [width, height] = parseArg('size', '1920x1080').split('x').map(Number);
  runInteractionBench({
    root: parseArg('root', undefined),
    modes: parseArg('mode', 'gpu,cpu').split(','),
    ids: parseArg('ids', 'mandelbrot,julia,burning-ship').split(','),
    width,
    height,
    dpr: +parseArg('dpr', 1),
    rounds: +parseArg('rounds', 1),
  })
    .then(res => {
      const jsonOut = parseArg('json', null);
      if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(res, null, 2) + '\n');
    })
    .catch(e => {
      console.error(e);
      process.exit(1);
    });
}

module.exports = { runInteractionBench };
