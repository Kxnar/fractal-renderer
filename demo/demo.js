'use strict';

const $ = selector => document.querySelector(selector);
const stages = {
  preview: {
    title: 'Skip work in smooth areas',
    text: 'The JavaScript preview checks the corners of small squares. Where neighbouring colours change gently, it fills the space between samples instead of tracing every pixel.',
    commit: '86fa6fd',
  },
  wasm: {
    title: 'Calculate pixels together',
    text: 'The same preview idea moved into C compiled to WebAssembly. SIMD instructions let a CPU work on several values at once while a worker keeps the page responsive.',
    commit: '6f0eab1',
  },
  webgl2: {
    title: 'Share one precise path',
    text: 'WebGL2 runs a shader across the image. The CPU calculates one precise path through the set, then the GPU tracks how nearby pixels drift away from it.',
    commit: '56e9297',
  },
  webgpu: {
    title: 'Give difficult pixels another pass',
    text: 'WebGPU shares the reference path too. Once the camera stops, the renderer can revisit sensitive pixels that lost precision during the first pass.',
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
let startupTimer;
const gpuEngines = new Map();

function camera(t, preview) {
  const zoom = 2 ** (8 * t);
  return {
    id: 'mandelbrot', w: 480, h: 300, preview, zoom, span: .005 / zoom,
    cx: -.7442134270891177, cy: .13160516077378026,
  };
}

function lane(id) {
  return { ctx: $('#' + id).getContext('2d'), count: $('#' + id + '-count'), frames: 0 };
}
const first = lane('first');
const next = lane('next');

function cpu(stage, side) {
  const worker = new Worker('worker.js');
  const token = run;
  const current = () => side === first || token === run;
  side.stop = () => worker.terminate();
  worker.onerror = () => { if (current()) failed(side); };
  worker.onmessage = ({ data }) => {
    if (!current()) return;
    if (data === 'failed') return failed(side);
    if (data === 'ready') {
      side.draw = job => worker.postMessage(job);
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
  await engine.prepare('mandelbrot');
  if (token !== run) return;
  if (!engine.canRender(camera(0, false))) return failed(next);
  next.stop = () => engine.cancel(true);
  next.draw = job => {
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
  const fallback = $('#stages button:enabled');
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
  $('output').value = Number((2 ** (position * 8)).toFixed(1)) + '×';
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
  const stage = stages[selected];
  $('#stage').textContent = button.textContent;
  $('#title').textContent = stage.title;
  $('#explanation').textContent = stage.text;
  $('#source').href = 'https://github.com/Kxnar/' + (stage.renderer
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
for (const button of $('#stages').children) button.onclick = () => select(button);
cpu('original', first);
select($('[data-stage="wasm"]'));
