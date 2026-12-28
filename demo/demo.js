'use strict';

const $ = selector => document.querySelector(selector);
// Draw the Mandelbrot silhouette once at the mark's backing resolution.
function drawMark(canvas) {
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#17181a';
  for (let row = 0; row < canvas.height; row++) {
    for (let col = 0; col < canvas.width; col++) {
      const cx = col / 52 - 2.05, cy = (row - 60) / 52;
      let x = 0, y = 0;
      for (let i = 0; i < 60 && x*x + y*y < 4; i++) {
        [x, y] = [x*x - y*y + cx, 2*x*y + cy];
      }
      if (x*x + y*y < 4) ctx.fillRect(col, row, 1, 1);
    }
  }
}
drawMark($('#mark'));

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
  play.classList.remove('playing');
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
  play.classList.add('playing');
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
