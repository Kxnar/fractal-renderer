'use strict';

// What a viewer sees while zooming, not just how long a single job takes.
// Usage:
//   node bench/bench-interaction.cjs [--mode gpu,cpu] [--ids mandelbrot,julia,burning-ship]
//     [--size 1920x1080] [--dpr 1] [--rounds 1] [--json out.json]
//
// For each start depth, sends one wheel event per animation frame for 60 frames around a point
// that keeps detail at every depth, then waits for the settled frame. Reports:
//   dt      time between animation frames (p50, p95, iqr, max)
//   detail  source texels per CSS pixel painted (1 = native at dpr 1) (p10, p50, iqr)
//   exact   share of frames painted from a render of that exact view, rather than reprojection
//   settle  last input to finished full-resolution frame, including the 60 ms debounce

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const { fixtures, fixed } = require('../test/fractal-fixtures.cjs');

const ROOT = path.resolve(__dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
};

const scenes = Object.fromEntries(
  [...fixtures, ['burning-ship', 0.069, '-2.0', '0.0'], ['tricorn', 2.94, '-2.0', '0.0']].map(s => [s[0], s])
);
const STARTS = [1, 1e3, 1e6, 1e30, 1e96];

function q(arr, p) {
  const s = arr.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

function startStaticServer() {
  const server = http.createServer((req, res) => {
    const clean = (req.url || '/').split('?')[0];
    const rel = clean === '/' ? '/index.html' : clean;
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function runInteractionBench({
  modes = ['gpu', 'cpu'],
  ids = ['mandelbrot', 'julia', 'burning-ship'],
  width = 1920,
  height = 1080,
  dpr = 1,
  rounds = 1,
  silent = false,
} = {}) {
  const server = await startStaticServer();
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const launchArgs =
    process.env.CHROME && !process.env.CI
      ? [
          '--enable-unsafe-webgpu',
          '--ignore-gpu-blocklist',
          '--enable-features=Vulkan',
          '--use-angle=vulkan',
          '--enable-gpu',
        ]
      : [];
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || undefined,
    args: launchArgs,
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
        window.painted = { detail: 0, exact: false };
        CanvasRenderingContext2D.prototype.drawImage = function (image, x, y, w, h, ...rest) {
          if (this.canvas.id === 'field') {
            const cw = this.canvas.clientWidth;
            const ch = this.canvas.clientHeight;
            window.painted = {
              detail: image.width / w,
              exact: Math.abs(x) < 0.01 && Math.abs(y) < 0.01 && Math.abs(w - cw) < 0.01 && Math.abs(h - ch) < 0.01,
            };
          }
          return draw.call(this, image, x, y, w, h, ...rest);
        };
      });
      await page.goto(baseUrl + '/');
      await page.waitForFunction(() => window.FractalViewer && window.FractalViewer.settled(), { timeout: 20000 });
      await page.waitForFunction(() => window.FractalViewer._bench.wasmReady(), { timeout: 20000 });

      const backend =
        mode === 'cpu'
          ? await page.evaluate(() => {
              window.KX.fieldGPU = null;
              return 'none (CPU WASM)';
            })
          : await page.evaluate(async () => {
              const info = (await navigator.gpu?.requestAdapter())?.info;
              return info ? `${info.vendor || 'unknown'} ${info.architecture || ''}`.trim() : 'no webgpu';
            });
      adapters[mode] = backend;
      if (!silent) console.log(`\n${mode} ${width}x${height} dpr ${dpr} adapter ${backend}`);

      for (const id of ids) {
        const [, span, sx, sy] = scenes[id];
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
                if (start > 1e5) {
                  target.fx = BigInt(fx);
                  target.fy = BigInt(fy);
                }
                window.FractalViewer.setView(target);
                await settle();
                const dt = [];
                const detail = [];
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
                }
                const settleMs = await settle();
                const st = window.FractalViewer.getState();
                out.push({
                  start,
                  end: st.view.zoom,
                  dt,
                  detail,
                  exact: exact / 60,
                  settle: settleMs,
                  size: st.renderSize,
                  backend: st.backend,
                });
              }
              return out;
            },
            { id, span, sx, sy, fx: String(fixed(sx)), fy: String(fixed(sy)), starts: STARTS }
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
          const row = {
            mode,
            id,
            start,
            dt50: +q(dt, 0.5).toFixed(2),
            dtIqr: +(q(dt, 0.75) - q(dt, 0.25)).toFixed(2),
            dt95: +q(dt, 0.95).toFixed(2),
            dtMax: +Math.max(...dt).toFixed(2),
            detail10: +q(detail, 0.1).toFixed(3),
            detail50: +q(detail, 0.5).toFixed(3),
            detailIqr: +(q(detail, 0.75) - q(detail, 0.25)).toFixed(3),
            exact: +(s.reduce((a, x) => a + x.exact, 0) / s.length).toFixed(3),
            settle50: +q(settles, 0.5).toFixed(1),
            settle: settles.map(x => +x.toFixed(1)),
            size: s[0].size,
            backend: s[0].backend,
          };
          report.push(row);
          if (!silent) {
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
              `(${row.backend})`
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
  const arg = (k, d) => {
    const i = process.argv.indexOf('--' + k);
    return i < 0 ? d : process.argv[i + 1];
  };
  const [width, height] = arg('size', '1920x1080').split('x').map(Number);
  runInteractionBench({
    modes: arg('mode', 'gpu,cpu').split(','),
    ids: arg('ids', 'mandelbrot,julia,burning-ship').split(','),
    width,
    height,
    dpr: +arg('dpr', 1),
    rounds: +arg('rounds', 1),
  })
    .then(res => {
      if (arg('json')) fs.writeFileSync(arg('json'), JSON.stringify(res, null, 2) + '\n');
    })
    .catch(e => {
      console.error(e);
      process.exit(1);
    });
}

module.exports = { runInteractionBench };
