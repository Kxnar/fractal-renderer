'use strict';

const $ = selector => document.querySelector(selector);
const stages = {
  preview: {
    title: 'JavaScript preview',
    text: 'The original loop visits every pixel. The preview samples the corners of a block first and fills in the gaps where the values are close.',
    commit: '86fa6fd',
  },
  wasm: {
    title: 'WebAssembly SIMD',
    text: 'The C code uses SIMD instructions to process pairs of double-precision values. Both versions run in web workers.',
    commit: '6f0eab1',
  },
  motion: {
    title: 'CPU motion',
    text: 'The worker draws clusters of nearby points together. As the view grows, each cluster separates into finer detail.',
    file: 'geometry-motion.js',
  },
  webgl2: {
    title: 'WebGL2',
    text: 'The CPU computes a high-precision orbit at the centre of the image. A shader on the GPU tracks how far each pixel’s orbit differs from it.',
    commit: '56e9297',
  },
  webgpu: {
    title: 'WebGPU',
    text: 'A compute shader distributes pixels across the GPU. When the zoom stops, the renderer retries pixels where rounding may have changed the result.',
    renderer: '1a64aa2',
  },
};

const play = $('#play');
const slider = $('#position');
const duration = 8000;
let position = 0;
let playing = false;
let lastTick;
let pendingFrame;
let run = 0;
let selected;
let preferred;
let startupTimer;
const gpuEngines = new Map();

// Start with the whole shape and zoom towards a feature that stays visible.
// Geometry stops at the last zoom shared with the original twelve-fork tree.
const scenes = {
  mandelbrot: [.005, -.7442134270891177, .13160516077378026],
  dendrite: [1.72, -.18678125, .04703125],
  julia: [2.06, .185078125, -.233359375],
  'burning-ship': [.069, -1.7447280538210145, -.044537447121317214],
  tricorn: [2.94, .294, -.6756640625],
  newton: [2.05, 0, 0],
  fern: [3.15, -.232629, .037279],
  tree: [3.15, .348099, -1.16089],
  sierpinski: [3.25, .582857, .445714],
};
const picker = $('#fractal');
let id, geometry;
const magnification = t => (geometry ? 12 : 256) ** t;

function camera(t, preview) {
  const zoom = magnification(t);
  const [span, x, y] = scenes[id];
  // Keep the destination under a fixed screen point throughout the zoom.
  const offset = id === 'mandelbrot' || id === 'burning-ship' ? 0 :
    Math.min(1, .35 * span / Math.max(Math.abs(x), Math.abs(y)));
  const pan = 1 - offset / zoom;
  return { id, w: 480, h: 300, preview, zoom, span: span / zoom, cx: x * pan, cy: y * pan };
}

function lane(id) {
  return { ctx: $('#' + id).getContext('2d'), count: $('#' + id + '-count'), frames: 0 };
}
const first = lane('first');
const next = lane('next');

function cpu(stage, side, engine) {
  const worker = new Worker('worker.js');
  const token = run;
  const current = () => side.worker === worker && (side === first || token === run);
  side.worker = worker;
  side.stop = () => worker.terminate();
  worker.onerror = () => { if (current()) failed(side); };
  worker.onmessage = ({ data }) => {
    if (!current()) return;
    if (data === 'failed') return failed(side);
    if (data === 'ready') {
      side.draw = job => {
        if (!engine || !job.preview) return worker.postMessage(job);
        if (engine.busy()) {
          side.busy = false;
          return;
        }
        const frame = engine.geometry(job);
        if (!frame) return failed(side);
        side.ctx.drawImage(frame, 0, 0, 480, 300);
        presented(side);
      };
      ready();
    } else {
      side.ctx.putImageData(new ImageData(data, 480, 300), 0, 0);
      presented(side);
    }
  };
  worker.postMessage(stage);
}

async function gpu(stage, token) {
  if (!gpuEngines.has(stage)) gpuEngines.set(stage, KX.createFieldGPU(stage));
  const engine = gpuEngines.get(stage);
  await engine.start();
  if (token !== run) return;
  if (geometry) {
    const available = await engine.geometry();
    if (token !== run) return;
    if (!available) return failed(next);
    // Count only WebGPU motion frames. Paused images use the same CPU
    // renderer as the viewer, in a worker isolated from the original.
    return cpu('motion', next, engine);
  }
  await engine.prepare(id);
  if (token !== run) return;
  if (!engine.canRender(camera(position, false))) return failed(next);
  next.stop = () => engine.cancel(true);
  next.draw = job => {
    if (!engine.canRender(job)) return failed(next);
    const display = source => {
      if (token !== run) return;
      if (!source) return failed(next);
      next.ctx.drawImage(source, 0, 0, 480, 300);
      presented(next);
    };
    if (job.preview) {
      if (engine.busy()) {
        next.busy = false;
        return;
      }
      display(engine.render(job, fieldPalette(job.id)));
    } else {
      engine.refine(job, fieldPalette(job.id), display).then(() => {
        if (token === run && !engine.canRender(job)) failed(next);
      });
    }
  };
  ready();
}

function failed(side) {
  if (side === first) {
    clearTimeout(startupTimer);
    first.draw = null;
    pause();
    play.disabled = true;
    $('#status').textContent = 'Could not load the original worker. Serve this page over HTTP and reload.';
    return;
  }
  const button = $('[data-stage="' + selected + '"]');
  button.disabled = true;
  button.setAttribute('aria-pressed', 'false');
  const fallback = $('#stages [data-stage="motion"]:enabled:not([hidden])') ||
    $('#stages button:enabled:not([hidden])');
  if (fallback) select(fallback);
  else {
    clearTimeout(startupTimer);
    next.stop?.();
    next.draw = null;
    pause();
    play.disabled = true;
  }
  $('#status').textContent = button.textContent + ' is unavailable here.' +
    (fallback ? ' Showing ' + fallback.textContent + ' instead.' : '');
}

function ready() {
  if (!first.draw || !next.draw) return;
  clearTimeout(startupTimer);
  next.count.textContent = '0 frames';
  play.disabled = false;
  refresh();
}

function presented(side) {
  side.busy = false;
  if (side.request.run === run && side.request.preview && playing) {
    side.count.textContent = ++side.frames + (side.frames === 1 ? ' frame' : ' frames');
  }
  if (!playing && (side.request.preview || side.request.position !== position)) refresh();
}

// At most one outstanding CPU job per side. Never queue old camera positions.
function refresh() {
  slider.value = Math.round(position * 1000);
  $('output').value = Number(magnification(position).toFixed(1)) + '×';
  for (const side of [first, next]) {
    if (side.busy || !side.draw) continue;
    if (side.request?.position === position && side.request.preview === playing) continue;
    side.request = { position, preview: playing, run };
    side.busy = true;
    side.draw(camera(position, playing));
  }
}

function tick(now) {
  position = Math.min(1, position + Math.max(0, now - lastTick) / duration);
  lastTick = now;
  if (position === 1) return pause();
  refresh();
  pendingFrame = requestAnimationFrame(tick);
}

function pause() {
  playing = false;
  cancelAnimationFrame(pendingFrame);
  play.textContent = position === 1 ? 'Replay' : 'Play';
  refresh();
}

function resetCounts() {
  for (const side of [first, next]) {
    side.frames = 0;
    side.count.textContent = '0 frames';
  }
}

function select(button) {
  run++;
  clearTimeout(startupTimer);
  next.stop?.();
  next.draw = next.request = next.stop = null;
  next.busy = false;
  next.ctx.clearRect(0, 0, 480, 300);
  pause();
  resetCounts();
  play.disabled = true;
  next.count.textContent = 'Loading…';
  $('#status').textContent = '';
  selected = button.dataset.stage;
  for (const item of $('#stages').children) item.setAttribute('aria-pressed', item === button);
  const stage = { ...stages[selected] };
  if (geometry) {
    if (selected === 'preview') stage.text = id === 'tree'
      ? 'The preview skips branches outside the view and draws fewer points along each visible branch.'
      : 'The preview samples visible copies of the shape and limits the number of points it draws.';
    if (selected === 'wasm') {
      stage.title = 'WebAssembly';
      stage.text = 'The worker passes visible copies to a compiled C kernel that plots the points and colours the image.';
    }
    if (selected === 'motion' && id === 'tree') {
      stage.file = 'tree-motion.js';
      stage.text = 'The worker reuses the branch positions and skips whole groups of branches outside the view.';
    }
    if (selected === 'webgpu') {
      stage.file = 'geometry-gpu.js';
      stage.text = id === 'tree'
        ? 'The CPU clips branches to the view. The GPU plots them in parallel and colours each pixel by its hit count.'
        : 'The CPU finds visible copies of the shape. Thousands of independent walks on the GPU plot points into a shared image.';
    }
  } else if (id === 'newton' && selected.startsWith('web')) {
    stage.text = 'Each pixel follows Newton’s method towards one of three roots. The GPU solves many pixels in parallel.';
  }
  $('#stage').textContent = button.textContent;
  $('#title').textContent = stage.title;
  $('#explanation').textContent = stage.text;
  const source = $('#source');
  source.textContent = stage.file ? 'View source' : 'View commit';
  source.href = stage.file ? '../' + stage.file : 'https://github.com/Kxnar/' + (stage.renderer
    ? 'fractal-renderer/commit/' + stage.renderer : 'kxnar.github.io/commit/' + stage.commit);
  // Adapter discovery can hang even when navigator.gpu exists.
  startupTimer = setTimeout(() => { if (!next.draw) failed(next); }, 10000);
  if (selected.startsWith('web')) {
    const token = run;
    gpu(selected, token).catch(() => { if (token === run) failed(next); });
  } else cpu(selected, next);
}

play.onclick = () => {
  if (playing) return pause();
  if (position === 1) position = 0;
  if (!position) resetCounts();
  playing = true;
  play.textContent = 'Pause';
  lastTick = performance.now();
  pendingFrame = requestAnimationFrame(tick);
};
slider.oninput = () => {
  position = slider.valueAsNumber / 1000;
  resetCounts();
  pause();
};
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
for (const button of $('#stages').children) {
  button.onclick = () => {
    preferred = button.dataset.stage;
    select(button);
  };
}

function changeFractal() {
  id = picker.value;
  geometry = ['fern', 'tree', 'sierpinski'].includes(id);
  const name = picker.selectedOptions[0].textContent;
  $('#first').setAttribute('aria-label', 'Original ' + name + ' render');
  $('#next').setAttribute('aria-label', 'Selected ' + name + ' render');
  $('#geometry-note').hidden = !geometry;
  $('header > a').href = id === 'mandelbrot' ? '../#dive=period-148' : '../#f=' + id;
  for (const button of $('#stages').children) {
    const key = button.dataset.stage;
    button.hidden = key === 'motion' ? !geometry : key === 'webgl2' ? geometry : key === 'wasm' && id === 'tree';
    button.disabled = false;
  }
  first.stop?.();
  first.draw = first.request = null;
  first.busy = false;
  first.ctx.clearRect(0, 0, 480, 300);
  position = 0;
  cpu('original', first);
  const keep = preferred && !$('[data-stage="' + preferred + '"]').hidden;
  const stage = keep ? preferred : geometry ? 'webgpu' : 'wasm';
  select($('[data-stage="' + stage + '"]'));
}
picker.onchange = changeFractal;
changeFractal();
