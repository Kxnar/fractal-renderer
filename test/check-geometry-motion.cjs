'use strict';

// Repeatable headless Playwright motion image regression check for the
// geometry fractals (fern, tree, sierpinski). Compares painted moving frames
// against the exact same cameras at rest for brightness jumps, alignment,
// borders, and stale frames during zoom-in and reversals.
//
// Usage:
//   node test/check-geometry-motion.cjs [--mode cpu|gpu|both] [--preview-delay 40]
//     [--ids fern,tree,sierpinski] [--viewer path] [--engine path] [--json path]

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { parseArg, startStaticServer, launchArgs } = require('../bench/common.cjs');

// Exact self-similar interior points so every view retains dense fractal
// structure across both shallow (zoom <= 12) and deep (zoom > 12) regimes.
const SCENES = [
  {
    id: 'fern',
    label: 'middle frond (F1∘F1∘F2)',
    cx: -0.232629,
    cy: 0.037279,
    baseSpan: 3.15,
  },
  {
    id: 'tree',
    label: 'upper crown (RLLR limit)',
    cx: 0.348099,
    cy: -1.160890,
    baseSpan: 3.15,
  },
  {
    id: 'sierpinski',
    label: 'sub-gasket (S1∘S2∘S0)',
    cx: 0.582857,
    cy: 0.445714,
    baseSpan: 3.25,
  },
];

const GESTURES = [
  { name: 'zoom-in shallow', kind: 'zoom-in-shallow', startZoom: 1.5, steps: 20 },
  { name: 'zoom-in cross-deep', kind: 'zoom-in-cross-deep', startZoom: 4, steps: 22 },
  { name: 'wheel reversal', kind: 'wheel-reversal', startZoom: 16, steps: 24 },
  { name: 'pinch reversal', kind: 'pinch-reversal', startZoom: 4, steps: 48 },
];

// Regression thresholds applied to every (fractal, gesture) case.
const THRESHOLDS = {
  maxBlockOff48: 0.12,      // <= 12% blocks off by >48 RGB (matches check-motion.cjs)
  maxLog2Bright: 0.65,      // <= 1.57x brighter/dimmer vs exact camera at rest
  maxFrameJump: 0.55,       // <= 1.46x unexpected frame-to-frame brightness jump vs rest
  minNcc: 0.75,             // >= 0.75 zero-shift foreground correlation vs rest
  maxShiftBlocks: 0,        // 0 detectable >=1-block (16px) spatial alignment shift
  maxPartialDraws: 0,       // 0 drawImage calls failing to cover viewport
  maxBorderDrop: 0.15,      // <= 15% of foreground border blocks blanked
  maxFrozenSteps: 0,        // 0 unpainted/frozen frames while camera moves
  maxStaleCameras: 0,       // 0 frames matching a prior camera better than their own
};

function resolveChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  try {
    const bundled = chromium.executablePath();
    if (bundled && fs.existsSync(bundled)) return undefined;
  } catch {}
  for (const candidate of [
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function browserLaunchArgs(executablePath, needGpu) {
  const args = launchArgs();
  if (args.length || !needGpu || !executablePath || process.env.CI) return args;
  return [
    '--enable-unsafe-webgpu',
    '--ignore-gpu-blocklist',
    '--enable-features=Vulkan',
    '--use-angle=vulkan',
    '--enable-gpu',
  ];
}

function makeTempProfileDir() {
  const base = path.join(os.homedir(), '.cache', 'fractal-renderer-pw');
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, 'geom-motion-'));
}

function evaluateThresholds(row) {
  const failures = [];
  if (row.worstBlockOff48 > THRESHOLDS.maxBlockOff48) {
    failures.push(`off48 ${(100 * row.worstBlockOff48).toFixed(1)}%>${(100 * THRESHOLDS.maxBlockOff48).toFixed(0)}%`);
  }
  if (row.maxLog2Bright > THRESHOLDS.maxLog2Bright) {
    failures.push(`bright ${row.maxLog2Bright.toFixed(2)}>${THRESHOLDS.maxLog2Bright}`);
  }
  if (row.maxFrameJump > THRESHOLDS.maxFrameJump) {
    failures.push(`jump ${row.maxFrameJump.toFixed(2)}>${THRESHOLDS.maxFrameJump}`);
  }
  if (row.minNcc < THRESHOLDS.minNcc) {
    failures.push(`ncc ${row.minNcc.toFixed(3)}<${THRESHOLDS.minNcc}`);
  }
  if (row.maxShiftBlocks > THRESHOLDS.maxShiftBlocks) {
    failures.push(`shift ${row.maxShiftBlocks.toFixed(1)}blk>${THRESHOLDS.maxShiftBlocks}`);
  }
  if (row.partialDraws > THRESHOLDS.maxPartialDraws) {
    failures.push(`partial ${row.partialDraws}>${THRESHOLDS.maxPartialDraws}`);
  }
  if (row.maxBorderDrop > THRESHOLDS.maxBorderDrop) {
    failures.push(`border ${(100 * row.maxBorderDrop).toFixed(0)}%>${(100 * THRESHOLDS.maxBorderDrop).toFixed(0)}%`);
  }
  if (row.frozenSteps > THRESHOLDS.maxFrozenSteps) {
    failures.push(`frozen ${row.frozenSteps}>${THRESHOLDS.maxFrozenSteps}`);
  }
  if (row.staleCameraFrames > THRESHOLDS.maxStaleCameras) {
    failures.push(`stale ${row.staleCameraFrames}>${THRESHOLDS.maxStaleCameras}`);
  }
  return failures;
}

async function runMode({
  mode,
  previewDelay,
  selectedScenes,
  viewerOverride,
  engineOverride,
  baseUrl,
  executablePath,
}) {
  const profileDir = makeTempProfileDir();
  let context;
  try {
    context = await chromium.launchPersistentContext(profileDir, {
      headless: true,
      executablePath,
      args: browserLaunchArgs(executablePath, mode === 'gpu'),
      viewport: { width: 1280, height: 720 },
      reducedMotion: 'reduce',
    });
    const page = context.pages()[0] || await context.newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));

    if (mode === 'cpu') {
      await page.route('**/engine-gpu.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
      await page.route('**/geometry-gpu.js', r => r.fulfill({ contentType: 'text/javascript', body: '' }));
    }
    if (viewerOverride) await page.route('**/viewer.js', r => r.fulfill({ path: viewerOverride }));
    if (engineOverride) await page.route('**/engine.js', r => r.fulfill({ path: engineOverride }));

    await page.addInitScript(delayMs => {
      const draw = CanvasRenderingContext2D.prototype.drawImage;
      window.__geomMotion = { draws: 0, partialDraws: 0 };
      CanvasRenderingContext2D.prototype.drawImage = function (image, x, y, w, h, ...rest) {
        if (this.canvas.id === 'field') {
          const cw = this.canvas.clientWidth;
          const ch = this.canvas.clientHeight;
          const partial = x > 0.5 || y > 0.5 || x + w < cw - 0.5 || y + h < ch - 0.5;
          window.__geomMotion.draws++;
          if (partial) window.__geomMotion.partialDraws++;
        }
        return draw.call(this, image, x, y, w, h, ...rest);
      };
      if (delayMs > 0) {
        window.Worker = class extends Worker {
          set onmessage(fn) {
            super.onmessage = fn && (e => {
              if (e.data.job?.preview) setTimeout(() => { if (super.onmessage) fn(e); }, delayMs);
              else fn(e);
            });
          }
          get onmessage() { return super.onmessage; }
        };
      }
    }, mode === 'cpu' ? previewDelay : 0);

    await page.goto(`${baseUrl}/#f=fern`);
    await page.waitForFunction(() => window.FractalViewer?.settled() && FractalViewer.getState().wasmReady, {
      timeout: 25000,
    });
    if (mode === 'gpu') {
      // Allow optional GPU backend + geometry pipeline warm-up before gesturing.
      await page.evaluate(async () => {
        const gpu = window.KX?.fieldGPU;
        if (gpu?.start) await gpu.start();
        if (gpu?.geometry) gpu.geometry();
        await new Promise(r => setTimeout(r, 150));
      });
    }

    const rows = await page.evaluate(async ({ scenes, gestures }) => {
      const field = document.querySelector('#field');
      const frame = () => new Promise(requestAnimationFrame);
      const settle = async () => {
        const deadline = performance.now() + 25000;
        while (!FractalViewer.settled()) {
          if (performance.now() > deadline) throw new Error('Renderer failed to settle');
          await frame();
        }
        await frame();
      };

      // 16x16px blocks on 1280x720 (80x45 = 3,600 blocks), averaged from 4x4 subsamples.
      const bw = 80;
      const bh = 45;
      const sw = bw * 4;
      const sh = bh * 4;
      const off = new OffscreenCanvas(sw, sh);
      const ctx = off.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      const BG_LUMA = 9.9; // fillBg mean luminance for RGB(7, 10, 17)

      function shot() {
        ctx.drawImage(field, 0, 0, sw, sh);
        const px = ctx.getImageData(0, 0, sw, sh).data;
        const rgb = new Float32Array(bw * bh * 3);
        const luma = new Float32Array(bw * bh);
        for (let y = 0; y < sh; y++) {
          for (let x = 0; x < sw; x++) {
            const p = (y * sw + x) * 4;
            const k = ((y >> 2) * bw + (x >> 2)) * 3;
            rgb[k] += px[p] / 16;
            rgb[k + 1] += px[p + 1] / 16;
            rgb[k + 2] += px[p + 2] / 16;
          }
        }
        for (let i = 0; i < bw * bh; i++) {
          luma[i] = 0.2126 * rgb[i * 3] + 0.7152 * rgb[i * 3 + 1] + 0.0722 * rgb[i * 3 + 2];
        }
        return { rgb, luma };
      }

      function excessLuma(luma) {
        let s = 0;
        for (let i = 0; i < luma.length; i++) s += Math.max(0, luma[i] - BG_LUMA);
        return s / luma.length;
      }

      function lumaMad(a, b) {
        let s = 0;
        for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
        return s / a.length;
      }

      function nccAt(a, b, dx, dy) {
        let sa = 0;
        let sb = 0;
        let n = 0;
        const x0 = Math.max(0, -dx);
        const x1 = Math.min(bw, bw - dx);
        const y0 = Math.max(0, -dy);
        const y1 = Math.min(bh, bh - dy);
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            sa += Math.max(0, a[(y + dy) * bw + (x + dx)] - BG_LUMA);
            sb += Math.max(0, b[y * bw + x] - BG_LUMA);
            n++;
          }
        }
        const ma = sa / n;
        const mb = sb / n;
        let num = 0;
        let da = 0;
        let db = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const va = Math.max(0, a[(y + dy) * bw + (x + dx)] - BG_LUMA) - ma;
            const vb = Math.max(0, b[y * bw + x] - BG_LUMA) - mb;
            num += va * vb;
            da += va * va;
            db += vb * vb;
          }
        }
        if (da < 1e-6 || db < 1e-6) return 0;
        return num / Math.sqrt(da * db);
      }

      function alignmentCheck(movL, restL) {
        const ncc0 = nccAt(movL, restL, 0, 0);
        let best = ncc0;
        let bdx = 0;
        let bdy = 0;
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            if (dx === 0 && dy === 0) continue;
            const c = nccAt(movL, restL, dx, dy);
            if (c > best) {
              best = c;
              bdx = dx;
              bdy = dy;
            }
          }
        }
        const shiftBlocks = best >= 0.5 && best > ncc0 + 0.05 ? Math.hypot(bdx, bdy) : 0;
        return { ncc0, bestNcc: best, dx: bdx, dy: bdy, shiftBlocks };
      }

      // Check 2-block (32px) border strips against rest frame foreground.
      const borderStrips = [
        Array.from({ length: bw * 2 }, (_, i) => i),
        Array.from({ length: bw * 2 }, (_, i) => (bh - 2) * bw + i),
        Array.from({ length: bh * 2 }, (_, i) => (i >> 1) * bw + (i & 1)),
        Array.from({ length: bh * 2 }, (_, i) => (i >> 1) * bw + (bw - 2 + (i & 1))),
      ];

      function borderDrop(movL, restL) {
        let worst = 0;
        for (const strip of borderStrips) {
          let restFg = 0;
          let movBlank = 0;
          for (const idx of strip) {
            const re = Math.max(0, restL[idx] - BG_LUMA);
            const me = Math.max(0, movL[idx] - BG_LUMA);
            if (re > 6) {
              restFg++;
              if (me < 1.5) movBlank++;
            }
          }
          if (restFg >= 6) worst = Math.max(worst, movBlank / restFg);
        }
        return worst;
      }

      function sampleIndices(totalSteps, count) {
        const set = new Set([0, totalSteps - 1]);
        for (let k = 1; k < count - 1; k++) {
          set.add(Math.round((k * (totalSteps - 1)) / (count - 1)));
        }
        return [...set].sort((a, b) => a - b);
      }

      function cameraDelta(a, b) {
        const logSpan = Math.abs(Math.log(a.span / b.span));
        const dx = a.fx !== undefined && b.fx !== undefined ? Number(a.fx - b.fx) / (2 ** 448) : a.cx - b.cx;
        const dy = a.fy !== undefined && b.fy !== undefined ? Number(a.fy - b.fy) / (2 ** 448) : a.cy - b.cy;
        const pan = Math.hypot(dx, dy) / Math.min(a.span, b.span);
        return { logSpan, pan };
      }

      field.setPointerCapture = () => {};
      const touch = (type, pointerId, clientX, clientY) =>
        field.dispatchEvent(new PointerEvent(type, { pointerId, pointerType: 'touch', clientX, clientY }));

      const out = [];
      for (const sc of scenes) {
        for (const g of gestures) {
          FractalViewer.setView({
            id: sc.id,
            cx: sc.cx,
            cy: sc.cy,
            zoom: g.startZoom,
            span: sc.baseSpan / g.startZoom,
          });
          await settle();

          const startView = { ...FractalViewer.getState().view };
          const startShot = shot();
          window.__geomMotion.draws = 0;
          window.__geomMotion.partialDraws = 0;

          const frames = [];
          const backends = new Set();
          for (let i = 0; i <= g.steps; i++) {
            if (g.kind === 'zoom-in-shallow' && i) {
              field.dispatchEvent(
                new WheelEvent('wheel', {
                  deltaY: -45,
                  clientX: innerWidth * 0.5,
                  clientY: innerHeight * 0.5,
                  cancelable: true,
                })
              );
            } else if (g.kind === 'zoom-in-cross-deep' && i) {
              field.dispatchEvent(
                new WheelEvent('wheel', {
                  deltaY: -60,
                  clientX: innerWidth * 0.5,
                  clientY: innerHeight * 0.5,
                  cancelable: true,
                })
              );
            } else if (g.kind === 'wheel-reversal' && i) {
              // 12 steps zooming out across deep->shallow, then 12 steps reversing back in
              const dir = i <= g.steps / 2 ? 1 : -1;
              field.dispatchEvent(
                new WheelEvent('wheel', {
                  deltaY: dir * 68,
                  clientX: innerWidth * 0.46,
                  clientY: innerHeight * 0.54,
                  cancelable: true,
                })
              );
            } else if (g.kind === 'pinch-reversal') {
              const gap = (innerHeight * 0.35) / 4 * 4 ** (0.5 - 0.5 * Math.cos((3 * Math.PI * i) / g.steps));
              const x = innerWidth * (0.5 + 0.08 * Math.sin(i * 0.15));
              const y = innerHeight * 0.5;
              touch(i ? 'pointermove' : 'pointerdown', 1, x - gap, y - gap * 0.5);
              touch(i ? 'pointermove' : 'pointerdown', 2, x + gap, y + gap * 0.5);
            }
            if (!i) continue;
            const drawsBefore = window.__geomMotion.draws;
            await frame();
            const drawsThisFrame = window.__geomMotion.draws - drawsBefore;
            const st = FractalViewer.getState();
            if (st.backend) backends.add(st.backend);
            const cap = shot();
            frames.push({
              step: i,
              view: { ...st.view },
              rgb: cap.rgb,
              luma: cap.luma,
              drawsThisFrame,
              renderSize: st.renderSize,
            });
          }

          if (g.kind === 'pinch-reversal') {
            touch('pointerup', 1, 0, 0);
            touch('pointerup', 2, 0, 0);
          }
          const partialDraws = window.__geomMotion.partialDraws;
          await settle();

          // Detect frozen / unpainted frames across all consecutive steps (including step 1 vs start).
          let frozenSteps = 0;
          let firstFrozenStep = null;
          for (let i = 0; i < frames.length; i++) {
            const prevView = i === 0 ? startView : frames[i - 1].view;
            const prevLuma = i === 0 ? startShot.luma : frames[i - 1].luma;
            const d = cameraDelta(frames[i].view, prevView);
            if (d.logSpan > 0.02 || d.pan > 0.01) {
              const pixDelta = lumaMad(frames[i].luma, prevLuma);
              if (frames[i].drawsThisFrame === 0 && pixDelta < 0.08) {
                frozenSteps++;
                if (firstFrozenStep === null) firstFrozenStep = frames[i].step;
              }
            }
          }

          // Sample key frames (always including step 1, turning points, and final step) and render exact rest views.
          const idxSet = new Set(sampleIndices(frames.length, 12));
          if (g.kind === 'wheel-reversal') {
            idxSet.add(Math.floor(g.steps / 2) - 1);
            idxSet.add(Math.floor(g.steps / 2));
          } else if (g.kind === 'pinch-reversal') {
            idxSet.add(Math.round(g.steps / 3) - 1);
            idxSet.add(Math.round((2 * g.steps) / 3) - 1);
          }
          const indices = [...idxSet].sort((a, b) => a - b);
          const sampled = indices.map(i => frames[i]);

          const restShots = [];
          for (const f of sampled) {
            FractalViewer.setView(f.view);
            await settle();
            restShots.push(shot());
          }

          let worstBlockOff48 = 0;
          let worstBlockOff32 = 0;
          let maxLog2Bright = 0;
          let worstBrightDetail = null;
          let maxFrameJump = 0;
          let worstJumpStep = null;
          let minNcc = 1;
          let worstNccDetail = null;
          let maxShiftBlocks = 0;
          let maxBorderDrop = 0;
          let staleCameraFrames = 0;

          const sampleMeta = [];
          for (let j = 0; j < sampled.length; j++) {
            const f = sampled[j];
            const r = restShots[j];

            let off48 = 0;
            let off32 = 0;
            for (let k = 0; k < r.rgb.length; k += 3) {
              const m = Math.max(
                Math.abs(r.rgb[k] - f.rgb[k]),
                Math.abs(r.rgb[k + 1] - f.rgb[k + 1]),
                Math.abs(r.rgb[k + 2] - f.rgb[k + 2])
              );
              if (m > 32) off32++;
              if (m > 48) off48++;
            }
            const share48 = off48 / (bw * bh);
            const share32 = off32 / (bw * bh);
            worstBlockOff48 = Math.max(worstBlockOff48, share48);
            worstBlockOff32 = Math.max(worstBlockOff32, share32);

            const movEx = excessLuma(f.luma);
            const restEx = excessLuma(r.luma);
            const brightRatio = (movEx + 0.5) / (restEx + 0.5);
            const log2Bright = Math.abs(Math.log2(brightRatio));
            if (log2Bright > maxLog2Bright) {
              maxLog2Bright = log2Bright;
              worstBrightDetail = {
                step: f.step,
                zoom: +f.view.zoom.toFixed(2),
                movEx: +movEx.toFixed(2),
                restEx: +restEx.toFixed(2),
                ratio: +brightRatio.toFixed(2),
                renderSize: f.renderSize.join('x'),
              };
            }

            if (j > 0) {
              const prevMovEx = sampleMeta[j - 1].movEx;
              const prevRestEx = sampleMeta[j - 1].restEx;
              const movStepLog = Math.log2((movEx + 0.5) / (prevMovEx + 0.5));
              const restStepLog = Math.log2((restEx + 0.5) / (prevRestEx + 0.5));
              const jump = Math.abs(movStepLog - restStepLog);
              if (jump > maxFrameJump) {
                maxFrameJump = jump;
                worstJumpStep = f.step;
              }
            }

            const align = alignmentCheck(f.luma, r.luma);
            if (align.ncc0 < minNcc) {
              minNcc = align.ncc0;
              worstNccDetail = {
                step: f.step,
                zoom: +f.view.zoom.toFixed(2),
                ncc0: +align.ncc0.toFixed(3),
                bestNcc: +align.bestNcc.toFixed(3),
                dx: align.dx,
                dy: align.dy,
              };
            }
            maxShiftBlocks = Math.max(maxShiftBlocks, align.shiftBlocks);

            const bDrop = borderDrop(f.luma, r.luma);
            maxBorderDrop = Math.max(maxBorderDrop, bDrop);

            // Stale camera check: compare moving frame against previous rest camera when camera moved.
            const prevView = j === 0 ? startView : sampled[j - 1].view;
            const prevRestLuma = j === 0 ? startShot.luma : restShots[j - 1].luma;
            const cd = cameraDelta(f.view, prevView);
            if (cd.logSpan > 0.03 || cd.pan > 0.015) {
              const nccPrev = nccAt(f.luma, prevRestLuma, 0, 0);
              if ((nccPrev > align.ncc0 + 0.08 && align.ncc0 < 0.85) || (align.ncc0 < 0.5 && nccPrev > 0.7)) {
                staleCameraFrames++;
              }
            }

            sampleMeta.push({ movEx, restEx });
          }

          const zooms = frames.map(f => f.view.zoom);
          out.push({
            id: sc.id,
            viewLabel: sc.label,
            gesture: g.name,
            backends: [...backends],
            zoomMin: +Math.min(...zooms).toFixed(2),
            zoomMax: +Math.max(...zooms).toFixed(2),
            samples: sampled.length,
            steps: frames.length,
            worstBlockOff48: +worstBlockOff48.toFixed(4),
            worstBlockOff32: +worstBlockOff32.toFixed(4),
            maxLog2Bright: +maxLog2Bright.toFixed(3),
            maxFrameJump: +maxFrameJump.toFixed(3),
            minNcc: +minNcc.toFixed(3),
            maxShiftBlocks: +maxShiftBlocks.toFixed(2),
            partialDraws,
            maxBorderDrop: +maxBorderDrop.toFixed(3),
            frozenSteps,
            firstFrozenStep,
            staleCameraFrames,
            worstBrightDetail,
            worstJumpStep,
            worstNccDetail,
          });
        }
      }
      return out;
    }, { scenes: selectedScenes, gestures: GESTURES });

    return { mode, previewDelay: mode === 'cpu' ? previewDelay : 0, pageErrors, rows };
  } finally {
    if (context) await context.close();
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
}

(async () => {
  const modeArg = parseArg('mode', 'cpu');
  const modes = modeArg === 'both' ? ['cpu', 'gpu'] : modeArg.split(',').map(s => s.trim()).filter(Boolean);
  for (const m of modes) {
    if (m !== 'cpu' && m !== 'gpu') throw new Error(`Unsupported --mode "${m}" (expected cpu, gpu, or both)`);
  }

  const previewDelay = Number(parseArg('preview-delay', 40));
  const wantedIds = parseArg('ids', 'fern,tree,sierpinski').split(',').map(s => s.trim()).filter(Boolean);
  const selectedScenes = SCENES.filter(s => wantedIds.includes(s.id));
  if (!selectedScenes.length) throw new Error(`No matching scenes for --ids ${wantedIds.join(',')}`);

  const viewerOverride = parseArg('viewer', null);
  const engineOverride = parseArg('engine', null);
  const jsonOut = parseArg('json', null);

  const executablePath = resolveChrome();
  const server = await startStaticServer();
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const allReports = [];
  let totalPassed = 0;
  let totalCases = 0;

  try {
    for (const mode of modes) {
      const res = await runMode({
        mode,
        previewDelay,
        selectedScenes,
        viewerOverride,
        engineOverride,
        baseUrl,
        executablePath,
      });

      if (res.pageErrors.length) {
        console.error(`[${mode}] Page errors:`, res.pageErrors);
        process.exitCode = 1;
      }

      console.log(
        `Geometry motion regression (mode=${mode}, preview-delay=${res.previewDelay}ms, viewport=1280x720, blocks=80x45)`
      );
      let failedCases = 0;
      const reportRows = [];
      for (const row of res.rows) {
        const failures = evaluateThresholds(row);
        const pass = failures.length === 0;
        if (!pass) failedCases++;
        reportRows.push({ ...row, pass, failures });
        console.log(
          `${pass ? 'PASS' : 'FAIL'} ${row.id.padEnd(10)} ${row.gesture.padEnd(18)} ` +
          `z=[${row.zoomMin.toFixed(1)}..${row.zoomMax.toFixed(1)}]`.padEnd(16) +
          `off48=${(100 * row.worstBlockOff48).toFixed(1).padStart(4)}% ` +
          `off32=${(100 * row.worstBlockOff32).toFixed(1).padStart(4)}% ` +
          `bright=${row.maxLog2Bright.toFixed(2)} ` +
          `jump=${row.maxFrameJump.toFixed(2)} ` +
          `ncc=${row.minNcc.toFixed(3)} ` +
          `shift=${row.maxShiftBlocks.toFixed(1)} ` +
          `partial=${row.partialDraws} ` +
          `border=${(100 * row.maxBorderDrop).toFixed(0).padStart(3)}% ` +
          `frozen=${row.frozenSteps} ` +
          `stale=${row.staleCameraFrames} ` +
          `[${row.backends.join('+')}]` +
          (pass ? '' : `  FAIL(${failures.join(', ')})`)
        );
        if (!pass && row.worstBrightDetail) {
          const b = row.worstBrightDetail;
          const n = row.worstNccDetail;
          console.log(
            `     detail: bright@${b.step}(z=${b.zoom}, mov=${b.movEx}, rest=${b.restEx}, ${b.ratio}x, ${b.renderSize})` +
            (n ? ` | minNcc@${n.step}(z=${n.zoom}, ncc0=${n.ncc0}, shift=${n.dx},${n.dy}->${n.bestNcc})` : '') +
            (row.firstFrozenStep !== null ? ` | firstFrozen@${row.firstFrozenStep}` : '')
          );
        }
      }

      const passed = res.rows.length - failedCases;
      totalPassed += passed;
      totalCases += res.rows.length;
      console.log(
        `Summary [${mode}]: ${passed}/${res.rows.length} passed ` +
        `(thresholds: off48<=${(100 * THRESHOLDS.maxBlockOff48).toFixed(0)}%, ` +
        `bright<=${THRESHOLDS.maxLog2Bright}, jump<=${THRESHOLDS.maxFrameJump}, ` +
        `ncc>=${THRESHOLDS.minNcc}, shift<=${THRESHOLDS.maxShiftBlocks}, ` +
        `partial<=${THRESHOLDS.maxPartialDraws}, border<=${(100 * THRESHOLDS.maxBorderDrop).toFixed(0)}%, ` +
        `frozen<=${THRESHOLDS.maxFrozenSteps}, stale<=${THRESHOLDS.maxStaleCameras})`
      );

      allReports.push({
        mode,
        previewDelay: res.previewDelay,
        pageErrors: res.pageErrors,
        passed,
        total: res.rows.length,
        rows: reportRows,
      });

      if (failedCases > 0) process.exitCode = 1;
    }

    if (jsonOut) {
      fs.writeFileSync(
        jsonOut,
        JSON.stringify(
          {
            timestamp: new Date().toISOString(),
            thresholds: THRESHOLDS,
            scenes: selectedScenes,
            gestures: GESTURES,
            passed: totalPassed,
            total: totalCases,
            modes: allReports,
          },
          null,
          2
        ) + '\n'
      );
    }
  } finally {
    server.close();
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
