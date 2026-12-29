// Standalone viewer for the nine-fractal engine (engine.js, engine-gpu.js, kernels/kernels.wasm).
// Pure coordinate/hash helpers and preset definitions at the top can also be required from Node tests.

const FRACTALS = [
  { id: 'dendrite', name: 'Julia Dendrite', cx: 0, cy: 0, span: 1.72 },
  { id: 'mandelbrot', name: 'Seahorse Valley', cx: -0.74365, cy: 0.13183, span: 0.005 },
  { id: 'fern', name: 'Barnsley Fern', cx: 0, cy: 0, span: 3.15 },
  { id: 'julia', name: 'Julia Set', cx: 0, cy: 0, span: 2.06 },
  { id: 'burning-ship', name: 'Burning Ship', cx: -1.755, cy: -0.027, span: 0.069 },
  { id: 'tree', name: 'Branching Tree', cx: 0, cy: 0.05, span: 3.15 },
  { id: 'tricorn', name: 'Tricorn', cx: -0.12, cy: 0, span: 2.94 },
  { id: 'sierpinski', name: 'Sierpiński Triangle', cx: 0, cy: 0, span: 3.25 },
  { id: 'newton', name: 'Newton’s Basins', cx: 0, cy: 0, span: 2.05 },
];

const DEEP_LOCATIONS = [
  {
    name: 'Seahorse Valley spiral',
    id: 'mandelbrot',
    zoom: 1e6,
    x: '-0.7442134270891177097253402003829949479965143544243385935171712520323742463877803347334864890973344435359265898584191263624303177237',
    y: '0.1316051607737802589577463990618796995011003579780285624017947161279777387236011536758642560286434431146348022426934552356661721975',
  },
  {
    name: 'Period-60 minibrot',
    id: 'mandelbrot',
    zoom: 1.4e7,
    x: '-0.74421069271457817855009869127127382754846444611498700822759930347532068107835053596319817678455638214741676231760857747571257631851270512465',
    y: '0.13160278035625949984443395967130086940108698646575074806861171863056152746596452341004948159207430520471525136827800806160842075464967500298',
  },
  {
    name: 'Seahorse deep cascade',
    id: 'mandelbrot',
    zoom: 1e30,
    x: '-0.7442134270891177097253402003829949479965143544243385935171712520323742463877803347334864890973344435359265898584191263624303177237',
    y: '0.1316051607737802589577463990618796995011003579780285624017947161279777387236011536758642560286434431146348022426934552356661721975',
  },
  {
    name: 'Seahorse extreme depth',
    id: 'mandelbrot',
    zoom: 1e96,
    x: '-0.7442134270891177097253402003829949479965143544243385935171712520323742463877803347334864890973344435359265898584191263624303177237',
    y: '0.1316051607737802589577463990618796995011003579780285624017947161279777387236011536758642560286434431146348022426934552356661721975',
  },
  {
    name: 'Period-148 minibrot',
    id: 'mandelbrot',
    zoom: 1.6e91,
    x: '-0.74421342708911770972534020038299494799651435442761796177712487795435126346555871225104043221871607330692680866624191290553466857299091303186',
    y: '0.13160516077378025895774639906187969950110035797817679104474842514182878132610781675659969828244279807969819714199091015122982860899837560115',
  },
  {
    name: 'Dendrite repelling point',
    id: 'dendrite',
    zoom: 1e18,
    x: '1.52750311864353463227460793135191616947531241751173249390572825665856863652569578602042187973133511848014440025709109518655344817770513',
    y: '-0.0759121783522878653764568658687429427997344025257309526545062431394591595504218065971744205889118132067567697325745860947211586608288011',
  },
  {
    name: 'Julia spiral core',
    id: 'julia',
    zoom: 1e24,
    x: '1.3759538517090117375925656142153620200700711348354947167650304384836960124007701830085982261779125845274224193454199403645130433941882',
    y: '-0.342483795709889467458033646551512181406005968296569084368768249850319086797051902808762597582076846184379085526436141517324179365858514',
  },
  {
    name: 'Burning Ship bow',
    id: 'burning-ship',
    zoom: 1e8,
    x: '-1.7447280538210144744732711274859638003061547174581826289502365126798632218557105845143673338748145486059543834095326931720518883504171609',
    y: '-0.0445374471213172150480937226047519921114687230157427430643575853364175847189536538300364470996707192173811799967865902117520361252175543',
  },
  {
    name: 'Tricorn coastline',
    id: 'tricorn',
    zoom: 1e90,
    x: '-1.3655181072529545580359409955766322002367202076441124420058202714433150805097188019023793823998515900011464866982034872497196880790617242',
    y: '-0.0448618710539736938880789936429450010943840068679151362117680368585745040472190957881958949486069792102966442581093457699594408347856793',
  },
  {
    name: 'Newton basin triple point',
    id: 'newton',
    zoom: 1e12,
    x: '0',
    y: '0',
  },
];

const FRACTAL_BY_ID = Object.assign(Object.create(null), Object.fromEntries(FRACTALS.map(f => [f.id, f])));
const MIN_ZOOM = 0.42;
const MAX_ZOOM = 1e100;
const FIXED_BITS = 448n;
const FIXED_ONE = 1n << FIXED_BITS;
const S448 = 2 ** 448;
const ROUNDTRIP_DECIMALS = 136;
const ROUNDTRIP_SCALE = 10n ** BigInt(ROUNDTRIP_DECIMALS);

function isGeometryFractal(id) {
  return id === 'tree' || id === 'sierpinski' || id === 'fern';
}

function deepThreshold(id) {
  return isGeometryFractal(id) ? 12 : 100000;
}

function clampZoom(z, wide = false) {
  return Math.min(MAX_ZOOM, Math.max(wide ? WHOLE_ZOOM : MIN_ZOOM, z));
}

// Convert a decimal string (with optional sign and exponent) to a 448-bit fixed-point BigInt.
function decimalToFixed(str) {
  const s = String(str).trim();
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!match) return null;
  // Bound exponentiation before constructing powers of ten. A value that
  // underflows a double is also much smaller than one fixed-point unit.
  const approximate = Number(s);
  if (!Number.isFinite(approximate)) return null;
  if (approximate === 0) return 0n;
  const neg = match[1] === '-';
  const intPart = match[2] || '0';
  const fracPart = match[3] ?? match[4] ?? '';
  const exp = match[5] ? parseInt(match[5], 10) : 0;
  const digits = BigInt(intPart + fracPart);
  const shift = exp - fracPart.length;
  let mag;
  if (shift >= 0) {
    mag = digits * (10n ** BigInt(shift)) * FIXED_ONE;
  } else {
    const denom = 10n ** BigInt(-shift);
    const num = digits * FIXED_ONE;
    mag = (num + (denom >> 1n)) / denom;
  }
  return neg ? -mag : mag;
}

// Convert a 448-bit fixed-point BigInt to a decimal string with exact round-trip precision
// (or a requested display precision `digits`).
function fixedToDecimal(val, digits = ROUNDTRIP_DECIMALS) {
  const neg = val < 0n;
  const abs = neg ? -val : val;
  const d = Math.max(0, Math.min(ROUNDTRIP_DECIMALS, digits | 0));
  const scale = d === ROUNDTRIP_DECIMALS ? ROUNDTRIP_SCALE : 10n ** BigInt(d);
  const scaled = (abs * scale + (FIXED_ONE >> 1n)) >> FIXED_BITS;
  if (d === 0) return (neg && scaled > 0n ? '-' : '') + scaled.toString();
  const raw = scaled.toString().padStart(d + 1, '0');
  const intPart = raw.slice(0, raw.length - d);
  let fracPart = raw.slice(raw.length - d);
  if (digits === ROUNDTRIP_DECIMALS) {
    fracPart = fracPart.replace(/0+$/, '');
    if (!fracPart) return (neg && intPart !== '0' ? '-' : '') + intPart;
  }
  return (neg && (intPart !== '0' || /[1-9]/.test(fracPart)) ? '-' : '') + intPart + '.' + fracPart;
}

function neededDecimals(span, minDim = 900) {
  if (!(span > 0) || !Number.isFinite(span)) return 6;
  const step = span / Math.max(1, minDim);
  return Math.max(4, Math.min(ROUNDTRIP_DECIMALS, Math.ceil(-Math.log10(step)) + 2));
}

function formatCoord(view, axis, minDim = 900) {
  const digits = neededDecimals(view.span, minDim);
  const f = axis === 'x' ? view.fx : view.fy;
  if (f !== undefined) return fixedToDecimal(f, digits);
  const c = axis === 'x' ? view.cx : view.cy;
  return Number.isFinite(c) ? c.toFixed(Math.min(16, digits)) : '0';
}

function formatZoom(zoom) {
  if (zoom > 0 && zoom < 0.01) return +zoom.toPrecision(3) + '×';
  if (!Number.isFinite(zoom)) return '1×';
  if (zoom < 10) return zoom.toFixed(2).replace(/\.?0+$/, '') + '×';
  if (zoom < 1000) return zoom.toFixed(1).replace(/\.0$/, '') + '×';
  if (zoom < 1e6) return Math.round(zoom).toLocaleString('en-US') + '×';
  const exp = Math.floor(Math.log10(zoom));
  const mant = zoom / Math.pow(10, exp);
  return mant.toFixed(2) + '×10^' + exp;
}

function formatMs(ms) {
  if (ms === null || ms === undefined || !(ms > 0) || !Number.isFinite(ms)) return '';
  if (ms < 10) return ms.toFixed(1) + ' ms';
  if (ms < 1000) return Math.round(ms) + ' ms';
  return (ms / 1000).toFixed(2) + ' s';
}

// Encode a view into a URL fragment (#f=id&z=...&x=...&y=...).
// Shallow views store exact IEEE-754 double decimals; deep views store exact 448-bit decimals.
function encodeViewHash(view) {
  if (!view || !FRACTAL_BY_ID[view.id]) return '';
  const x = view.fx !== undefined ? fixedToDecimal(view.fx, ROUNDTRIP_DECIMALS) : String(view.cx);
  const y = view.fy !== undefined ? fixedToDecimal(view.fy, ROUNDTRIP_DECIMALS) : String(view.cy);
  const z = String(view.zoom);
  return `#f=${encodeURIComponent(view.id)}&z=${encodeURIComponent(z)}&x=${encodeURIComponent(x)}&y=${encodeURIComponent(y)}${view.zoom < MIN_ZOOM ? '&wide=1' : ''}`;
}

// Decode a URL fragment back into a view object, or return null if absent/invalid.
function decodeViewHash(hash) {
  if (!hash) return null;
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const id = params.get('f');
  const spec = FRACTAL_BY_ID[id];
  if (!spec) return null;
  const zRaw = params.get('z');
  const xRaw = params.get('x');
  const yRaw = params.get('y');
  const zNum = zRaw === null ? 1 : Number(zRaw);
  if (!Number.isFinite(zNum) || zNum <= 0) return null;
  const zoom = clampZoom(zNum, id === 'mandelbrot' && params.get('wide') === '1');
  const span = spec.span / zoom;
  if (xRaw === null || yRaw === null) {
    return { id: spec.id, cx: spec.cx, cy: spec.cy, span, zoom };
  }
  const deep = zoom > deepThreshold(spec.id);
  if (deep) {
    const fx = decimalToFixed(xRaw);
    const fy = decimalToFixed(yRaw);
    if (fx === null || fy === null) return null;
    if (!Number.isFinite(Number(fx)) || !Number.isFinite(Number(fy))) return null;
    return { id: spec.id, fx, fy, cx: Number(fx) / S448, cy: Number(fy) / S448, span, zoom };
  }
  const cx = Number(xRaw);
  const cy = Number(yRaw);
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return { id: spec.id, cx, cy, span, zoom };
}

function locationToView(loc) {
  const spec = FRACTAL_BY_ID[loc.id];
  if (!spec) return null;
  const zoom = clampZoom(loc.zoom);
  const span = spec.span / zoom;
  if (zoom > deepThreshold(spec.id)) {
    const fx = decimalToFixed(loc.x);
    const fy = decimalToFixed(loc.y);
    return { id: spec.id, fx, fy, cx: Number(fx) / S448, cy: Number(fy) / S448, span, zoom };
  }
  return { id: spec.id, cx: Number(loc.x), cy: Number(loc.y), span, zoom };
}

// The normal Mandelbrot preset is already inside Seahorse Valley. Measure a
// dive from a wider frame, keeping the chosen fixed-point centre throughout.
const WHOLE_SPAN = 3.4;
const WHOLE_ZOOM = FRACTAL_BY_ID.mandelbrot.span / WHOLE_SPAN;
const DIVES = [
  ['period-148', 'Period-148 minibrot'],
  ['period-60', 'Period-60 minibrot'],
  ['spiral', 'Seahorse Valley spiral'],
].map(([key, name]) => {
  const target = locationToView(DEEP_LOCATIONS.find(loc => loc.name === name));
  return { key, name, target, depth: Math.log(WHOLE_SPAN / target.span) };
});

function diveView(route, depth) {
  if (depth >= route.depth) return { ...route.target };
  const span = WHOLE_SPAN * Math.exp(-depth);
  const { id, cx, cy, fx, fy } = route.target;
  const zoom = FRACTAL_BY_ID[id].span / span;
  return { id, cx, cy, span, zoom, ...(zoom > deepThreshold(id) && { fx, fy }) };
}

// Beyond half the distance to the next representable number, rounding
// can distinguish a pixel from the centre. Test both horizontal neighbours
// directly, including ties and the asymmetric gap at a power of two.
function collapsedPixels(cx, span, w, h) {
  const step = span / Math.min(w, h);
  return cx + step === cx || cx - step === cx;
}

function diveMagnification(span) {
  const n = WHOLE_SPAN / span;
  if (n < 1000) return formatZoom(n);
  const groups = Math.floor(Math.log10(n) / 3);
  const unit = ['', 'thousand', 'million', 'billion', 'trillion'][groups];
  if (unit) return +(n / 1000 ** groups).toPrecision(3) + ' ' + unit + '×';
  const exp = Math.floor(Math.log10(n));
  const power = String(exp).replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d]);
  return +(n / 10 ** exp).toPrecision(3) + ' × 10' + power;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    FRACTALS,
    FRACTAL_BY_ID,
    DEEP_LOCATIONS,
    MIN_ZOOM,
    MAX_ZOOM,
    FIXED_BITS,
    FIXED_ONE,
    S448,
    ROUNDTRIP_DECIMALS,
    isGeometryFractal,
    deepThreshold,
    clampZoom,
    decimalToFixed,
    fixedToDecimal,
    neededDecimals,
    formatCoord,
    formatZoom,
    formatMs,
    encodeViewHash,
    decodeViewHash,
    locationToView,
    DIVES,
    diveView,
    collapsedPixels,
    diveMagnification,
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.FractalViewer = (() => {
    const wasmUrl = document.currentScript?.src
      ? new URL('kernels/kernels.wasm', document.currentScript.src).href
      : 'kernels/kernels.wasm';
    const $ = s => document.querySelector(s);
    const field = $('#field');
    if (!field) return null;

    const ctx = field.getContext('2d', { alpha: false });
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const lowEnd =
      (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4) ||
      (navigator.deviceMemory > 0 && navigator.deviceMemory <= 4);

    const compatibleGPU = gpu =>
      gpu &&
      ['start', 'pending', 'canRender', 'prepare', 'busy', 'after', 'render', 'refine', 'cancel', 'release'].every(
        key => typeof gpu[key] === 'function'
      );
    if (window.KX?.fieldGPU && !compatibleGPU(KX.fieldGPU)) KX.fieldGPU = null;

    let dive = null;
    let idx = 0;
    let view = null;
    let width = 0;
    let height = 0;
    let settledWidth = 0;
    let settledHeight = 0;

    let worker = null;
    let workerFailed = false;
    let inFlight = null;
    let queued = null;
    let refineTimer = null;
    let warmTimer = null;
    let request = 0;

    let cache = document.createElement('canvas');
    let spare = document.createElement('canvas');
    let cacheCtx = cache.getContext('2d', { alpha: false });
    let sharp = null;
    let cached = null;
    let cachedInField = false;

    let deepBudget = 8000;
    let previewBudget = 36000;
    let geometryBudget = lowEnd ? 96000 : 240000;
    let localBudget = 0;
    let localSlow = 0;
    let gpuPreviewBudget = 420000;
    let moveFrame = null;
    let moving = false;
    let stepZoom = null;

    let lastBackend = 'JS';
    let gpuBackendName = null;
    let lastFrameMs = null;
    let gpuTimingToken = 0;
    let gpuSyncState = null;
    let gpuAgain = false;
    let preparing = null;
    let openingJob = null;
    let fieldLost = false;
    let lastSyncedHash = '';
    const listeners = new Set();

    function notify() {
      // Shared links and paused route changes never enter the playback loop.
      // Pick their controls from the settled frame, not the startup thumbnail.
      if (dive && settled()) {
        dive.stills = reduced.matches || !cached.gpu;
        if (dive.stills && dive.playing) stopDiveMotion();
      }
      const state = getState();
      updateUI(state);
      for (const fn of listeners) {
        try { fn(state); } catch {}
      }
    }

    function syncUrlHash() {
      if (!view) return;
      const hash = dive ? '#dive=' + dive.route.key : encodeViewHash(view);
      if (!hash || hash === lastSyncedHash) return;
      lastSyncedHash = hash;
      try {
        history.replaceState(null, '', hash);
      } catch {}
    }

    // --- WASM & worker pool ---
    let workerURL = null;
    let wasmModule = null;
    let wasmStarted = false;

    function startWasm() {
      if (wasmStarted || typeof WebAssembly !== 'object') return;
      if (location.protocol === 'file:' || wasmUrl.startsWith('file:')) return;
      wasmStarted = true;
      (async () => {
        let mod;
        try {
          const resp = await fetch(wasmUrl);
          if (!resp.ok) return;
          if (WebAssembly.compileStreaming) {
            mod = await WebAssembly.compileStreaming(resp.clone()).catch(async () =>
              WebAssembly.compile(await resp.arrayBuffer())
            );
          } else {
            mod = await WebAssembly.compile(await resp.arrayBuffer());
          }
        } catch {
          return;
        }
        try {
          if (!renderField.initWasm(await WebAssembly.instantiate(mod))) return;
        } catch {
          return;
        }
        wasmModule = mod;
        if (worker) {
          try { worker.postMessage({ __wasm: mod }); } catch {}
        }
        for (const h of helpers) {
          try { h.postMessage({ __wasm: mod }); } catch {}
        }
      })();
    }

    let helpers = [];
    let batch = null;
    let parallelFailed = false;
    let nextFrameId = 1;
    let bufPool = [];
    let idleTimer = null;

    function retire(thread) {
      thread.onmessage = thread.onerror = null;
      thread.terminate();
    }
    function releaseHelpers() {
      clearTimeout(idleTimer);
      helpers.forEach(retire);
      helpers = [];
      bufPool.length = 0;
    }
    function stopWorkers() {
      if (worker) retire(worker);
      worker = null;
      batch = null;
      releaseHelpers();
      if (workerURL) URL.revokeObjectURL(workerURL);
      workerURL = null;
    }
    function workerError() {
      const retry = batch?.job;
      stopWorkers();
      if (retry) {
        parallelFailed = true;
        startWorker();
        dispatch(retry, queued);
      } else {
        workerFailed = true;
        inFlight = null;
        queued = null;
        draw(false);
      }
    }

    function sendChunk(cur, target) {
      const ci = cur.next++;
      const bands = cur.chunks[ci];
      const rbuf = bufPool.pop();
      const msg = { __p: 1, frameId: cur.frameId, job: cur.base, ci, bands, rbuf, rcap: cur.cap };
      if (rbuf) target.postMessage(msg, [rbuf]);
      else target.postMessage(msg);
    }

    function beginBatch(cur, limit) {
      cur.job.limit = cur.base.limit = limit;
      for (let i = 0; i < cur.count; i++) sendChunk(cur, i ? helpers[i - 1] : worker);
    }

    function receive({ data, target }) {
      if (data.__survey) {
        if (batch && data.frameId === batch.frameId) beginBatch(batch, data.limit);
        return;
      }
      if (!data.__p) {
        if (data.limit) data.job.limit = data.limit;
        complete(data.job, data.result, data.ms);
        return;
      }
      const buf = data.buf;
      if (!batch || data.frameId !== batch.frameId) {
        if (buf && bufPool.length < 16) bufPool.push(buf);
        return;
      }
      const cur = batch;
      const { job, pixels } = cur;
      const bands = cur.chunks[data.ci];
      const rowBytes = job.w * 4;
      if (bands.length === 2) {
        pixels.set(new Uint8Array(buf, 0, data.byteLen), bands[0] * rowBytes);
      } else {
        const viewBytes = new Uint8Array(buf, 0, data.byteLen);
        let pos = 0;
        for (let i = 0; i < bands.length; i += 2) {
          const size = bands[i + 1] * rowBytes;
          pixels.set(viewBytes.subarray(pos, pos + size), bands[i] * rowBytes);
          pos += size;
        }
      }
      if (buf && bufPool.length < 16 && buf.byteLength >= cur.cap) bufPool.push(buf);
      if (cur.next < cur.chunks.length) sendChunk(cur, target);
      if (--cur.remaining === 0) {
        batch = null;
        idleTimer = setTimeout(releaseHelpers, 10000);
        complete(job, pixels, performance.now() - job.started);
      }
    }

    function createWorker() {
      if (!workerURL) {
        const workerSource = fieldPalette.toString() +
          '\n' +
          iterationLimit.toString() +
          '\n' +
          deepEvaluator.toString() +
          '\n' +
          astralWasm.toString() +
          '\n' +
          renderField.toString() +
          '\n' +
          (typeof renderGeometryMotion === 'function' ? renderGeometryMotion.toString() + '\n' : '') +
          (typeof renderTreeMotion === 'function' ? renderTreeMotion.toString() + '\n' : '') +
          renderJob.toString() +
          '\nrenderField.initWasm=astralWasm;' +
          `
          let lastV=null;
          const S448=2**448;
          onmessage=({data})=>{
            if(data&&data.__wasm){renderField.initWasm(data.__wasm);return;}
            if(data&&data.__p){
              const res=renderField({...data.job,bands:data.bands,rbuf:data.rbuf,rcap:data.rcap});
              postMessage({__p:1,frameId:data.frameId,ci:data.ci,byteLen:res.byteLength,buf:res.buffer},[res.buffer]);
              return;
            }
            const t0=performance.now();
            let prevLimit=0;
            if(lastV&&lastV.id===data.id&&data.span>0&&lastV.span>0){
              const ratio=data.span/lastV.span;
              if(ratio>.2&&ratio<5){
                const precise=data.fx!==undefined&&lastV.fx!==undefined;
                const dx=precise?Number(data.fx-lastV.fx)/S448:data.cx-lastV.cx;
                const dy=precise?Number(data.fy-lastV.fy)/S448:data.cy-lastV.cy;
                if(Math.hypot(dx,dy)<=2*Math.max(data.span,lastV.span))prevLimit=lastV.limit;
              }
            }
            if(data.__survey){
              const limit=renderField({...data,probeOnly:true,prevLimit});
              lastV={id:data.id,cx:data.cx,cy:data.cy,fx:data.fx,fy:data.fy,span:data.span,limit};
              postMessage({__survey:1,frameId:data.frameId,limit});
              return;
            }
            let result;
            if(data.fullW){
              if(data.id==='tree' && typeof renderTreeMotion==='function')result=renderTreeMotion(data);
              else if(typeof renderGeometryMotion==='function')result=renderGeometryMotion(data);
              data.motion=Boolean(result);
            }
            result ||= renderJob(prevLimit?{...data,prevLimit}:data);
            const limit=renderField._lastLimit||0;
            if(limit)lastV={id:data.id,cx:data.cx,cy:data.cy,fx:data.fx,fy:data.fy,span:data.span,limit};
            postMessage({job:data,result,ms:performance.now()-t0,limit},[result.buffer]);
          };`;
        // WebKit can still be fetching the script after the constructor returns.
        workerURL = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
      }
      const thread = new Worker(workerURL);
      thread.onmessage = receive;
      thread.onerror = workerError;
      if (wasmModule) {
        try { thread.postMessage({ __wasm: wasmModule }); } catch {}
      }
      return thread;
    }

    function startWorker() {
      if (!window.Worker || workerFailed) return;
      try {
        worker = createWorker();
      } catch {
        workerFailed = true;
      }
    }

    function parallelRender(job) {
      const { id, w, h, fx, fy, span } = job;
      if (
        !wasmModule ||
        lowEnd ||
        parallelFailed ||
        w * h < 120000 ||
        h < 32 ||
        (job.preview && fx === undefined) ||
        !['mandelbrot', 'dendrite', 'julia', 'burning-ship', 'tricorn'].includes(id)
      ) {
        return false;
      }
      if (
        fx !== undefined &&
        id !== 'julia' &&
        id !== 'dendrite' &&
        Math.hypot(Number(fx), Number(fy)) / S448 + (Math.hypot(w, h) * (span / Math.min(w, h))) / 2 <= 0.25
      ) {
        return false;
      }
      const count = Math.min(w * h < 350000 ? 4 : 8, (navigator.hardwareConcurrency || 2) >> 1);
      if (count < 2) return false;
      clearTimeout(idleTimer);
      try {
        while (helpers.length < count - 1) helpers.push(createWorker());
      } catch {
        releaseHelpers();
        parallelFailed = true;
        return false;
      }
      const stripH = Math.max(8, Math.min(24, Math.floor(h / (count * 3))));
      const strips = Math.ceil(h / stripH);
      const initial = Math.max(1, Math.floor((strips * 2) / (count * 3)));
      const chunks = Array.from({ length: count }, () => []);
      let assigned = 0;
      for (let index = 0; index < strips; index++) {
        const y = index * stripH;
        const rows = Math.min(stripH, h - y);
        if (index % 3 === 2 || assigned >= count * initial) chunks.push([y, rows]);
        else chunks[assigned++ % count].push(y, rows);
      }
      const cap = initial * stripH * w * 4;
      bufPool = bufPool.filter(buf => buf.byteLength >= cap);
      const frameId = nextFrameId++;
      const base = {
        id, w, h, span, cx: job.cx, cy: job.cy, zoom: job.zoom,
        preview: Boolean(job.preview), densityScale: job.densityScale, fx, fy,
      };
      job._parallel = count;
      batch = {
        job,
        base,
        frameId,
        cap,
        pixels: new Uint8ClampedArray(w * h * 4),
        chunks,
        count,
        next: 0,
        remaining: chunks.length,
      };
      if (job.limit) beginBatch(batch, job.limit);
      else worker.postMessage({ ...base, __survey: 1, frameId });
      return true;
    }

    // --- Frame cache & overview pyramid ---
    const overviews = [];
    const maxOverviews = lowEnd ? 12 : 24;
    const overviewCap = lowEnd ? 45000 : 50000;
    let panning = false;
    let shown = null;
    let lastDrawn = null;
    let frameLogZoom = 0;
    let zoomRate = 0;
    let lastMoveTime = 0;
    let focusX = 0;
    let focusY = 0;
    let lastPreviewMs = 16;
    let viewDirty = false;
    let earlyQueued = false;

    function worldDelta(a, b) {
      const precise = a.fx !== undefined && b.fx !== undefined;
      return [
        precise ? Number(a.fx - b.fx) / S448 : a.cx - b.cx,
        precise ? Number(a.fy - b.fy) / S448 : a.cy - b.cy,
      ];
    }

    function projectionFor(image, job, target = view) {
      const jw = job.w || image.width;
      const jh = job.h || image.height;
      const scale = Math.min(width, height) / target.span;
      const w = (job.span * scale * jw) / Math.min(jw, jh);
      const h = (w * jh) / jw;
      const [dx, dy] = worldDelta(job, target);
      const x = (width - w) / 2 + dx * scale;
      const y = (height - h) / 2 + dy * scale;
      return { x, y, w, h };
    }

    function coversTarget(image, job, target = view) {
      const { x, y, w, h } = projectionFor(image, job, target);
      return x <= 1e-4 && y <= 1e-4 && x + w >= width - 1e-4 && y + h >= height - 1e-4;
    }

    function coversBox(outer, inner) {
      const ow = outer.w || width;
      const oh = outer.h || height;
      const iw = inner.w || width;
      const ih = inner.h || height;
      const ohw = outer.span * (ow / Math.min(ow, oh)) * 0.5;
      const ohh = outer.span * (oh / Math.min(ow, oh)) * 0.5;
      const ihw = inner.span * (iw / Math.min(iw, ih)) * 0.5;
      const ihh = inner.span * (ih / Math.min(iw, ih)) * 0.5;
      const [dx, dy] = worldDelta(inner, outer);
      return Math.abs(dx) + ihw <= ohw * (1 + 1e-12) && Math.abs(dy) + ihh <= ohh * (1 + 1e-12);
    }

    function copyToOverview(canvas, source) {
      const sw = source.width;
      const sh = source.height;
      const ratio = Math.min(1, Math.sqrt(overviewCap / (sw * sh)));
      const iw = Math.max(1, Math.round(sw * ratio));
      const ih = Math.max(1, Math.round(sh * ratio));
      if (canvas.width !== iw || canvas.height !== ih) {
        canvas.width = iw;
        canvas.height = ih;
      }
      canvas.getContext('2d', { alpha: false }).drawImage(source, 0, 0, iw, ih);
    }

    function rememberOverview(source, job) {
      if (!source || !job || !source.width || !source.height || !(job.span > 0)) return;
      const logSpan = Math.log2(job.span);
      const snapJob = { ...job, w: job.w || source.width, h: job.h || source.height };
      for (let i = 0; i < overviews.length; i++) {
        const e = overviews[i];
        if (e.job.id !== job.id || Math.abs(e.logSpan - logSpan) >= 0.72) continue;
        const [dx, dy] = worldDelta(snapJob, e.job);
        const near = Math.hypot(dx, dy) <= Math.min(snapJob.span, e.job.span) * 0.18;
        if (near || coversBox(e.job, snapJob)) {
          const upgrade =
            (!snapJob.preview && e.job.preview) ||
            (snapJob.span > e.job.span * 1.05 && coversBox(snapJob, e.job));
          if (upgrade) {
            copyToOverview(e.image, source);
            e.logSpan = logSpan;
            e.job = snapJob;
          }
          return;
        }
      }
      let image;
      if (overviews.length < maxOverviews) {
        image = document.createElement('canvas');
      } else {
        overviews.sort((a, b) => a.logSpan - b.logSpan);
        const last = overviews.length - 1;
        const protectLast = logSpan <= overviews[last].logSpan;
        const limit = protectLast ? last : overviews.length;
        let victim = -1;
        if (view) {
          let bestGap = Infinity;
          for (let i = 0; i < limit; i++) {
            if (coversTarget(overviews[i].image, overviews[i].job, view)) continue;
            const prev = i > 0 ? overviews[i - 1].logSpan : overviews[i].logSpan - 4;
            const next = i < last ? overviews[i + 1].logSpan : overviews[i].logSpan + 4;
            const gap = next - prev;
            if (gap < bestGap) {
              bestGap = gap;
              victim = i;
            }
          }
        }
        if (victim < 0) {
          let bestGap = Infinity;
          for (let i = 1; i < last; i++) {
            const gap = overviews[i + 1].logSpan - overviews[i - 1].logSpan;
            if (gap < bestGap) {
              bestGap = gap;
              victim = i;
            }
          }
          if (victim < 0) victim = 0;
        }
        image = overviews.splice(victim, 1)[0].image;
      }
      copyToOverview(image, source);
      overviews.push({ logSpan, image, job: snapJob });
    }

    function snapshotCache() {
      if (!cached || !cachedInField) return;
      const sw = cached.preview ? Math.min(field.width, cached.w || field.width) : field.width;
      const sh = cached.preview ? Math.min(field.height, cached.h || field.height) : field.height;
      if (cache.width !== sw || cache.height !== sh) {
        cache.width = sw;
        cache.height = sh;
      }
      cacheCtx.drawImage(field, 0, 0, sw, sh);
      cachedInField = false;
    }

    function gpuSize() {
      const ratio = Math.min(lowEnd ? 2 : 3, devicePixelRatio, Math.sqrt((lowEnd ? 2400000 : 8400000) / (width * height)));
      return { w: Math.max(1, Math.round(width * ratio)), h: Math.max(1, Math.round(height * ratio)) };
    }

    function sizeField(previewBacking) {
      let wPixels = previewBacking ? width : settledWidth;
      let hPixels = previewBacking ? height : settledHeight;
      if (cached?.gpu) ({ w: wPixels, h: hPixels } = gpuSize());
      else if (!previewBacking && cached) {
        wPixels = cached.w;
        hPixels = cached.h;
      }
      if (field.width !== wPixels || field.height !== hPixels) {
        field.width = wPixels;
        field.height = hPixels;
        lastDrawn = null;
      }
      ctx.setTransform(wPixels / width, 0, 0, hPixels / height, 0, 0);
    }

    function retainSharp(job) {
      if (!job.preview) {
        sharp = null;
        return;
      }
      if (!cached || cached.preview || cached.id !== job.id) return;
      snapshotCache();
      sharp = cached;
      [cache, spare] = [spare, cache];
      cacheCtx = cache.getContext('2d', { alpha: false });
    }

    function sharperThan(job) {
      if (!sharp || sharp.id !== job.id) return false;
      const ratio = sharp.span / job.span;
      return ratio > 0.25 && ratio < Math.min(sharp.w / job.w, sharp.h / job.h);
    }

    function projection(image, job) {
      return projectionFor(image, job, view);
    }

    function matchDensity(job, target) {
      if (job.gpu || job.motion || !isGeometryFractal(job.id) || job.fx !== undefined || target.fx !== undefined) return;
      const full = makeCPUJob(false, request);
      const density = (zoom, w, h) => Math.min(zoom * 5, 8000000 / (w * h));
      const ratio = density(target.zoom, full.w, full.h) / density(job.zoom, job.w, job.h);
      // The tree samples branch length. Fern and triangle sample an area with a fixed hit cap.
      const gain = job.id === 'tree'
        ? Math.sqrt(Math.min(job.w / full.w, job.h / full.h) * target.span / job.span)
        : Math.sqrt(ratio) * target.span / job.span;
      if (gain < 1) {
        ctx.save();
        ctx.fillStyle = '#080d14';
        ctx.globalAlpha = 1 - gain;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
    }

    function project(image, job, target = view) {
      const { x, y, w, h } = projectionFor(image, job, target);
      ctx.drawImage(image, x, y, w, h);
      matchDensity(job, target);
    }

    function covers(image, job) {
      return coversTarget(image, job, view);
    }

    function bestCovering(target = view) {
      if (!target) return null;
      let bestImg = null;
      let bestJob = null;
      let bestScore = Infinity;
      function consider(img, job) {
        if (!img || !job || job.id !== target.id || !img.width || !img.height) return;
        if (!coversTarget(img, job, target)) return;
        const res = Math.min(img.width, img.height);
        const score = job.span / res;
        if (panning && moving && job !== cached && target.span / score < (target.fx === undefined ? 96 : 48)) return;
        const adj = job.request === request ? score * 0.92 : score;
        if (adj < bestScore) {
          bestScore = adj;
          bestImg = img;
          bestJob = job;
        }
      }
      if (sharp) consider(spare, sharp);
      if (cached) consider(cachedInField ? field : cache, cached);
      for (let i = 0; i < overviews.length; i++) consider(overviews[i].image, overviews[i].job);
      return bestImg ? { image: bestImg, job: bestJob, score: bestScore } : null;
    }

    function setShown(target, req) {
      shown = {
        id: target.id,
        cx: target.cx,
        cy: target.cy,
        span: target.span,
        zoom: target.zoom,
        fx: target.fx,
        fy: target.fy,
        request: req,
      };
    }

    function clampedView(job) {
      let s;
      if (shown && shown.id === view.id) {
        if (view.span > shown.span * (1 + 1e-4)) {
          if (job.span <= shown.span * (1 + 1e-4)) return null;
          s = Math.min(view.span, job.span);
        } else if (view.span < shown.span * (1 - 1e-4)) {
          if ((job.request || 0) < (shown.request || 0) || job.span < view.span * (1 - 1e-4)) return null;
          s = Math.max(view.span, Math.min(shown.span, job.span));
        } else {
          if ((job.request || 0) < (shown.request || 0) || job.span < view.span * (1 - 1e-4)) return null;
          s = view.span;
        }
      } else {
        s = Math.min(view.span, job.span);
      }
      const jw = job.w || cache.width;
      const jh = job.h || cache.height;
      const jMin = Math.min(jw, jh);
      const vMin = Math.min(width, height);
      const slackW = Math.max(0, (job.span * (jw / jMin) - s * (width / vMin)) * 0.5);
      const slackH = Math.max(0, (job.span * (jh / jMin) - s * (height / vMin)) * 0.5);
      const [dx, dy] = worldDelta(view, job);
      const cdx = Math.max(-slackW, Math.min(slackW, dx));
      const cdy = Math.max(-slackH, Math.min(slackH, dy));
      const out = { id: view.id, span: s, zoom: view.zoom * (view.span / s), cx: job.cx + cdx, cy: job.cy + cdy };
      if (job.fx !== undefined && view.fx !== undefined) {
        out.fx = job.fx + BigInt(Math.round(cdx * S448));
        out.fy = job.fy + BigInt(Math.round(cdy * S448));
        out.cx = Number(out.fx) / S448;
        out.cy = Number(out.fy) / S448;
      }
      return out;
    }

    function showCache(delivered = false) {
      if (!view || (!cached && !sharp && !overviews.length)) return;
      snapshotCache();
      if (delivered && cached && (!cached.preview || cached.localMotion) && cached.request === request && !viewDirty) {
        sizeField(Boolean(cached.preview));
        ctx.drawImage(cache, 0, 0, width, height);
        lastDrawn = null;
        setShown(view, request);
        return;
      }
      const best = bestCovering(view);
      if (best) {
        const { image, job } = best;
        const exact =
          image === cache &&
          job.request === request &&
          job.span === view.span &&
          job.cx === view.cx &&
          job.cy === view.cy &&
          job.fx === view.fx &&
          job.fy === view.fy;
        const previewBacking = moving || Boolean(job.preview);
        if (
          delivered &&
          lastDrawn &&
          shown &&
          shown.id === view.id &&
          shown.span === view.span &&
          shown.cx === view.cx &&
          shown.cy === view.cy &&
          shown.fx === view.fx &&
          shown.fy === view.fy &&
          lastDrawn.job === job &&
          lastDrawn.previewBacking === previewBacking
        ) {
          return;
        }
        sizeField(previewBacking);
        if (exact) {
          ctx.drawImage(cache, 0, 0, width, height);
          matchDensity(job, view);
        } else {
          project(image, job);
        }
        lastDrawn = { job, previewBacking };
        setShown(view, request);
        return;
      }
      if (!delivered || !cached || cached.id !== view.id) return;
      const clamped = clampedView(cached);
      if (!clamped) return;
      sizeField(moving || Boolean(cached.preview));
      project(cache, cached, clamped);
      lastDrawn = null;
      setShown(clamped, cached.request || 0);
    }

    function display(job, result) {
      snapshotCache();
      if (cached && cached.id === job.id) rememberOverview(cache, cached);
      retainSharp(job);
      if (cache.width !== job.w || cache.height !== job.h) {
        cache.width = job.w;
        cache.height = job.h;
      }
      cacheCtx.putImageData(new ImageData(result, job.w, job.h), 0, 0);
      cached = job;
      cachedInField = false;
      if (!job.preview) rememberOverview(cache, job);
      showCache(true);
    }

    // --- Progressive scheduling & adaptive budgets ---
    const cpuCost = { id: null, deep: false, prevRate: 0, prevZoom: 1, fullRate: 0, fullZoom: 1 };

    function recordCPUCost(job, elapsed) {
      const pixels = job.w * job.h;
      if (!(elapsed > 0) || pixels <= 0) return;
      const deep = job.fx !== undefined;
      if (cpuCost.id !== job.id || cpuCost.deep !== deep) {
        cpuCost.id = job.id;
        cpuCost.deep = deep;
        cpuCost.prevRate = 0;
        cpuCost.prevZoom = job.zoom;
        cpuCost.fullRate = 0;
        cpuCost.fullZoom = job.zoom;
      }
      const work = deep && pixels < 30000 ? Math.max(0.2, elapsed - 0.8) : elapsed;
      const rate = work / pixels;
      if (job.preview) {
        const near = cpuCost.prevRate && job.zoom / cpuCost.prevZoom >= 0.5 && job.zoom / cpuCost.prevZoom <= 2;
        cpuCost.prevRate = near ? cpuCost.prevRate * 0.35 + rate * 0.65 : rate;
        cpuCost.prevZoom = job.zoom;
      } else {
        const near = cpuCost.fullRate && job.zoom / cpuCost.fullZoom >= 0.5 && job.zoom / cpuCost.fullZoom <= 2;
        cpuCost.fullRate = near ? cpuCost.fullRate * 0.35 + rate * 0.65 : rate;
        cpuCost.fullZoom = job.zoom;
      }
    }

    function sharpCovers(job) {
      if (!sharp || sharp.id !== job.id || !spare.width || !spare.height) return false;
      const { x, y, w, h } = projection(spare, sharp);
      return x <= 1 && y <= 1 && x + w >= width - 1 && y + h >= height - 1;
    }

    function predictView(factor) {
      const d = Math.min(width, height);
      const ox = focusX - width / 2;
      const oy = focusY - height / 2;
      const shiftX = (-ox * (factor - 1) * view.span) / d;
      const shiftY = (-oy * (factor - 1) * view.span) / d;
      const out = { ...view, span: view.span * factor, zoom: Math.max(MIN_ZOOM, view.zoom / factor) };
      if (view.fx !== undefined && Number.isFinite(shiftX * S448) && Number.isFinite(shiftY * S448)) {
        out.fx = view.fx + BigInt(Math.round(shiftX * S448));
        out.fy = view.fy + BigInt(Math.round(shiftY * S448));
        out.cx = Number(out.fx) / S448;
        out.cy = Number(out.fy) / S448;
      } else {
        out.cx = view.cx + shiftX;
        out.cy = view.cy + shiftY;
      }
      return out;
    }

    // Neighbours in an enlarged preview span more of the scene. Correct only
    // the density fade, keeping the palette waves filtered at source resolution.
    function previewDensity(w, h, span, full) {
      const relativeResolution = Math.min(w, h) / Math.min(full.w, full.h) * full.span / span;
      return Math.max(0.14, relativeResolution ** 0.65);
    }

    function makeCPUJob(preview, req) {
      const fullMax = lowEnd ? 1400000 : 2350000;
      let budget = preview ? (worker ? previewBudget : 18000) : worker ? fullMax : 850000;
      if (view.fx !== undefined) {
        if (preview) budget = deepBudget;
        else if (!worker) budget = Math.min(36000, deepBudget * 4);
      }
      const geometry = preview && worker && moving && isGeometryFractal(view.id);
      if (geometry) budget = geometryBudget;
      const escape = !isGeometryFractal(view.id) && view.id !== 'newton';
      let jobView = view;
      if (preview && !moving && worker && escape && view.zoom > 1) {
        // Keep an overview for zoom-out while the first worker reply is in flight.
        jobView = { ...view, span: view.span * 3.5 };
      } else if (preview && moving && panning) {
        const margin = Math.min(0.9, 0.24 + lastPreviewMs * 0.013);
        jobView = { ...view, span: view.span * (1 + margin) };
      } else if (preview && moving && zoomRate > 0.02) {
        // A worker reply can arrive between input and the next animation callback.
        // Include that pending zoom and allow for a brief drop in callback rate.
        const rate = Math.max(frameLogZoom, zoomRate);
        const maxToMin = Math.max(1, (view.zoom / MIN_ZOOM) * 1.1);
        const ahead = predictView(Math.min(maxToMin, Math.exp(rate * 1.5)));
        const coveredAhead = Boolean(bestCovering(ahead));
        // Cover this preview's computation and the wait for its successor.
        const lookFrames = Math.min(13, Math.max(3, 2 * lastPreviewMs / 16.67 + 2));
        const margin = Math.min(9, maxToMin, Math.max(coveredAhead ? 1.35 : 1.8, Math.exp(rate * lookFrames) * 1.12));
        if (margin > 1.02) {
          const shifted = predictView(margin);
          jobView = { ...shifted, span: shifted.span * 1.08 };
          if (!geometry) budget = Math.min(
            budget,
            coveredAhead ? (view.fx !== undefined ? 14000 : 48000) : view.fx !== undefined ? 10000 : 28000
          );
        }
      }
      const maxDpr = lowEnd ? 1.5 : 2;
      const ratio = Math.min(maxDpr, devicePixelRatio, Math.sqrt(budget / (width * height)));
      let w, h;
      if (preview) {
        if (width >= height) {
          h = Math.max(1, Math.round(height * ratio));
          w = Math.max(1, Math.ceil((h * width) / height));
        } else {
          w = Math.max(1, Math.round(width * ratio));
          h = Math.max(1, Math.ceil((w * height) / width));
        }
      } else {
        w = Math.max(1, Math.round(width * ratio));
        h = Math.max(1, Math.round(height * ratio));
      }
      let densityScale = 1;
      if (preview && escape) {
        densityScale = previewDensity(w, h, jobView.span, makeCPUJob(false, req));
      }
      if (geometry) {
        const full = makeCPUJob(false, req);
        return { ...jobView, preview, request: req, w, h, fullW: full.w, fullH: full.h };
      }
      return { ...jobView, preview, request: req, w, h, densityScale };
    }

    function makeProgressiveJob(fullJob) {
      if (!worker || fullJob.preview) return null;
      const { id, zoom, fx } = fullJob;
      const deep = fx !== undefined;
      if (isGeometryFractal(id)) return null;
      const fullPx = fullJob.w * fullJob.h;
      if (fullPx < 260000) return null;
      const same = cpuCost.id === id && cpuCost.deep === deep;
      const prevToFull = deep ? 1 : id === 'newton' ? 1.5 : 2.2;
      const nearPrev = same && cpuCost.prevRate && zoom / cpuCost.prevZoom >= 0.25 && zoom / cpuCost.prevZoom <= 4;
      const iterScale =
        nearPrev && id !== 'newton'
          ? (100 + 18 * Math.log2(Math.max(1, zoom))) / (100 + 18 * Math.log2(Math.max(1, cpuCost.prevZoom)))
          : 1;
      const prevRate = nearPrev ? cpuCost.prevRate * iterScale : 0;
      const nearFull = same && cpuCost.fullRate && zoom / cpuCost.fullZoom >= 0.5 && zoom / cpuCost.fullZoom <= 2;
      const estFromPrev = prevRate * prevToFull;
      let estFullRate = nearFull ? cpuCost.fullRate : estFromPrev;
      if (nearFull && estFromPrev > estFullRate * 1.5) estFullRate = estFromPrev;
      if (!estFullRate && deep) estFullRate = 40 / Math.max(1024, deepBudget);
      const estFullMs = estFullRate * fullPx;
      if (estFullMs < 360) return null;
      const midRate = prevRate || estFullRate / prevToFull;
      const targetMs = Math.min(180, Math.max(80, estFullMs * 0.08));
      const maxBudget = Math.min(deep ? 260000 : 560000, fullPx * 0.35, width * height);
      const minBudget = deep ? 36000 : 80000;
      const budget = Math.min(maxBudget, Math.max(minBudget, targetMs / midRate));
      const ratio = Math.min(2, devicePixelRatio, Math.sqrt(budget / (width * height)));
      const w = Math.max(1, Math.round(width * ratio));
      const h = Math.max(1, Math.round(height * ratio));
      const midPx = w * h;
      if (midPx > fullPx * 0.55) return null;
      let existingPx = 0;
      if (cached && cached.id === id && cached.request === fullJob.request) {
        existingPx = cached.w * cached.h;
      }
      const densityScale = id === 'newton' ? 1 : previewDensity(w, h, fullJob.span, fullJob);
      const mid = { ...fullJob, preview: true, stage: 1, w, h, densityScale };
      if (sharpCovers(fullJob)) {
        if (sharperThan(mid)) return null;
        const zoomRatio = sharp.span / fullJob.span;
        if (zoomRatio > 0) existingPx = Math.max(existingPx, (sharp.w * sharp.h) / (zoomRatio * zoomRatio));
      }
      if (midPx < existingPx * 1.6) return null;
      return mid;
    }

    function scheduleCPU(preview, req, final = false) {
      const job = makeCPUJob(preview, req);
      // The projected sharp frame already covers this zoom-in. Skip a coarser thumbnail.
      if (preview && moving && !panning && zoomRate < 0 && job.span === view.span) {
        const best = bestCovering();
        if (best && !best.job.preview && best.score < 0.92 * job.span / Math.min(job.w, job.h)) return;
      }
      const mid = !preview && !final && worker ? makeProgressiveJob(job) : null;
      if (mid) dispatch(mid, { preview: false, request: req, final: true });
      else dispatch(job);
    }

    function classifyCPUBackend(job) {
      if (job.motion) return 'JS worker';
      if (job._parallel) return `WASM (${job._parallel} workers)`;
      const usesWasm = job.id !== 'tree' && Boolean(worker ? wasmModule : renderField._w);
      if (worker) return usesWasm ? 'WASM worker' : 'JS worker';
      return usesWasm ? 'WASM' : 'JS';
    }

    function complete(job, result, ms) {
      inFlight = null;
      if (!view) return;
      const wall = job.started ? Math.max(0.1, performance.now() - job.started) : 0;
      const elapsed = ms > 0 ? ms : wall;
      if (!job.stage) recordCPUCost(job, elapsed);
      if (job.preview && !job.stage && wall > 0) {
        // React to a slow reply immediately. Blending the first sample with the
        // initial 16 ms estimate left a gap before the second zoom-out reply.
        const cost = Math.min(120, wall);
        lastPreviewMs = Math.max(cost, lastPreviewMs * 0.4 + cost * 0.6);
      }
      if (job.fullW) {
        // Change resolution only outside the target range. Resizing the
        // canvas and reallocating the worker's scratch space also costs time.
        if (elapsed > 16 || elapsed < 8) {
          const factor = Math.min(1.5, Math.max(.5, 12 / elapsed));
          geometryBudget = Math.max(48000, Math.min(lowEnd ? 200000 : 900000, job.w * job.h * factor));
        }
      } else if (job.preview && !job.stage && job.fx !== undefined) {
        const dt = ms || Math.max(1, wall);
        deepBudget = Math.max(1024, Math.min(worker ? 32000 : 8000, job.w * job.h * Math.min(1.5, 24 / dt)));
      } else if (job.preview && !job.stage && worker) {
        const dt = ms || Math.max(1, wall);
        const target = Math.max(18000, Math.min(96000, job.w * job.h * Math.min(1.5, 20 / dt)));
        previewBudget = previewBudget * 0.35 + target * 0.65;
      }
      const fresh = !cached || cached.id !== job.id || job.request >= (cached.request || 0);
      if (job.id === view.id && (job.request === request || (job.preview && moving && fresh))) {
        cancelGPUTiming();
        lastBackend = classifyCPUBackend(job);
        lastFrameMs = elapsed;
        display(job, result);
        if (!job.preview && job.request === request) syncUrlHash();
        notify();
      }
      if (queued) {
        const next = queued;
        queued = null;
        if (view && (!next.final || next.request === request)) {
          scheduleCPU(next.preview, next.request, next.final);
        }
      }
    }

    function dispatch(job, follow = null) {
      queued = follow;
      job.started = performance.now();
      if (worker) {
        inFlight = job;
        if (!parallelRender(job)) worker.postMessage(job);
      } else {
        const t0 = performance.now();
        const result = renderJob(job);
        complete(job, result, performance.now() - t0);
      }
    }

    function detectGPUBackend(source) {
      if (gpuBackendName) return gpuBackendName;
      try {
        if (source.getContext('webgpu')) {
          gpuBackendName = 'WebGPU';
          return gpuBackendName;
        }
      } catch {}
      try {
        if (source.getContext('webgl2')) {
          gpuBackendName = 'WebGL2';
          return gpuBackendName;
        }
      } catch {}
      gpuBackendName = 'GPU';
      return gpuBackendName;
    }

    function cancelGPUTiming() {
      gpuTimingToken++;
      if (gpuSyncState) {
        cancelAnimationFrame(gpuSyncState.raf);
        try { gpuSyncState.gl.deleteSync(gpuSyncState.sync); } catch {}
        gpuSyncState = null;
      }
    }

    function measureGPUCompletion(source, backendName, t0) {
      cancelGPUTiming();
      const token = gpuTimingToken;
      // Drop-in support for engine-gpu.js exposing finished() (e.g. WebGPU onSubmittedWorkDone).
      if (typeof KX.fieldGPU?.finished === 'function') {
        const done = KX.fieldGPU.finished();
        if (done && typeof done.then === 'function') {
          done.then(
            () => {
              if (token !== gpuTimingToken) return;
              lastFrameMs = Math.max(0.1, performance.now() - t0);
              notify();
            },
            () => {}
          );
          return;
        }
      }
      // For WebGL2, poll a non-blocking fenceSync on rAF (never gl.finish on the main thread).
      if (backendName === 'WebGL2') {
        let gl;
        try { gl = source.getContext('webgl2'); } catch {}
        if (gl && typeof gl.fenceSync === 'function') {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (sync) {
            gl.flush();
            const poll = () => {
              if (token !== gpuTimingToken) return;
              const status = gl.clientWaitSync(sync, 0, 0);
              if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
                gl.deleteSync(sync);
                gpuSyncState = null;
                lastFrameMs = Math.max(0.1, performance.now() - t0);
                notify();
              } else if (status === gl.TIMEOUT_EXPIRED) {
                gpuSyncState = { gl, sync, raf: requestAnimationFrame(poll) };
              } else {
                gl.deleteSync(sync);
                gpuSyncState = null;
              }
            };
            gpuSyncState = { gl, sync, raf: requestAnimationFrame(poll) };
          }
        }
      }
    }

    function stopWarming() {
      clearTimeout(warmTimer);
      warmTimer = null;
    }

    function presentGPU(job, source, t0) {
      if (cached && cached.id === job.id) rememberOverview(cachedInField ? field : cache, cached);
      retainSharp(job);
      lastBackend = detectGPUBackend(source);
      cached = job;
      cachedInField = true;
      sizeField(false);
      ctx.drawImage(source, 0, 0, width, height);
      rememberOverview(field, job);
      lastDrawn = null;
      setShown(view, job.request);
      // Do not display command submission time as a GPU render time; measure to completion when supported.
      lastFrameMs = null;
      measureGPUCompletion(source, lastBackend, t0);
      if (!job.preview) {
        syncUrlHash();
        if (!moving && warmTimer === null) {
          const next = FRACTALS.slice(idx + 1).find(f =>
            ['mandelbrot', 'julia', 'burning-ship', 'tricorn'].includes(f.id)
          );
          // Give the first frame time to reach the compositor. A camera move
          // on the same fractal must not postpone its neighbour indefinitely.
          if (next) warmTimer = setTimeout(() => {
            warmTimer = null;
            if (!document.hidden && !fieldLost && view?.id === job.id && cached?.gpu) {
              window.KX?.fieldGPU?.warm?.(next.id);
            }
          }, 180);
        }
      }
      notify();
    }

    function drawGPU(settle, opening) {
      const gpu = window.KX?.fieldGPU;
      if (!gpu) return false;
      if (isGeometryFractal(view.id)) {
        if (!gpu.geometry || settle) return false;
        // Keep final images on the reference renderer. Compile while the
        // first worker image is in flight, even for a direct link.
        if (opening) {
          Promise.resolve(gpu.start(onGPUReady)).then(() => {
            if (view && !document.hidden && isGeometryFractal(view.id)) gpu.geometry();
          });
          return false;
        }
        const job = { ...makeCPUJob(false, request), gpu: true, preview: true };
        const t0 = performance.now();
        const source = gpu.geometry(job);
        if (!source) return false;
        presentGPU(job, source, t0);
        return true;
      }
      const job = { ...view, ...gpuSize(), request, gpu: true };
      if (opening && !cached && view.zoom === 1 && view.fx === undefined && !gpu.canRender(job)) {
        // Bound the synchronous first paint. Deep links need the full precision path.
        const scale = Math.min(1, Math.sqrt(6400 / (width * height)));
        const first = {
          ...view, preview: true, request: 0, limit: 200,
          w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)),
        };
        first.densityScale = previewDensity(first.w, first.h, first.span, makeCPUJob(false, request));
        lastBackend = renderField._w ? 'WASM' : 'JS';
        lastFrameMs = null;
        display(first, renderJob(first));
      }
      gpu.start(onGPUReady);
      if (!gpu.canRender(job)) {
        if (preparing?.id !== job.id) {
          const ready = gpu.prepare?.(job.id);
          if (ready) {
            preparing = job;
            ready.then(() => {
              if (preparing === job) {
                preparing = null;
                onGPUReady();
              }
            });
          }
        }
        return false;
      }
      preparing = null;
      const palette = fieldPalette(view.id);
      if (settle || opening) {
        // A new refinement cancels the previous one without calling its callback.
        openingJob = opening ? job : null;
        if (opening) clearTimeout(refineTimer);
        gpuAgain = false;
        const t0 = performance.now();
        const reusable = opening && !lowEnd && job.zoom === 1 && job.fx === undefined;
        gpu.refine(
          { ...job, preview: false, reusable },
          palette,
          source => {
            if (openingJob === job) openingJob = null;
            if (source && view && view.id === job.id && request === job.request && !viewDirty) {
              presentGPU({ ...job, preview: false }, source, t0);
            }
          },
          cached?.gpu && cached.request === request && !cached.preview,
          opening
        );
        return true;
      }
      if (gpu.busy()) {
        gpu.cancel?.();
        gpuAgain = true;
        gpu.after(() => {
          if (!gpuAgain || !view) return;
          gpuAgain = false;
          viewDirty = true;
          moveFrame ??= requestAnimationFrame(renderMove);
        });
        showCache();
        return true;
      }
      gpuAgain = false;
      const t0 = performance.now();
      const source = gpu.render(job, palette, lowEnd);
      if (!source) return false;
      // Keep the actual preview dimensions. Full scale can still have a partial survey.
      presentGPU({ ...job, preview: true }, source, t0);
      return true;
    }

    // A projected worker image cannot show newly exposed branches on a
    // reversal or a switch between the two geometry algorithms at 12x.
    // Use a small current-camera frame while it fits a fraction of a refresh.
    // Slow devices and extreme fixed-point searches stay on the worker.
    function drawLocalGeometry() {
      if (!moving || !isGeometryFractal(view.id) || lowEnd || view.zoom > 1e5 || localSlow >= 3) return false;
      // When the GPU briefly falls behind, keep projecting its last frame.
      // Building a cold CPU renderer here can block several refreshes.
      if (cached?.gpu || window.KX?.fieldGPU?.busy?.()) return false;
      const tree = view.id === 'tree';
      const render = tree ? window.renderTreeMotion : window.renderGeometryMotion;
      if (!render) return false;
      const full = makeCPUJob(false, request);
      const cap = tree ? 950000 : view.id === 'fern' ? 300000 : 540000;
      const scale = Math.min(1, Math.sqrt((localBudget || cap * .65) / (full.w * full.h)));
      const job = { ...full, w: Math.max(1, Math.round(full.w * scale)), h: Math.max(1, Math.round(full.h * scale)),
        fullW: full.w, fullH: full.h, preview: true, localMotion: true, motion: true };
      const t0 = performance.now();
      const pixels = render(job);
      if (!pixels) return false;
      lastBackend = 'JS';
      lastFrameMs = performance.now() - t0;
      display(job, pixels);
      const dt = performance.now() - t0;
      localSlow = dt > 15 ? localSlow + 1 : 0;
      if (dt > 10 || dt < 5) localBudget = Math.max(80000, Math.min(cap, job.w * job.h * Math.max(.6, Math.min(1.35, 7 / dt))));
      notify();
      return true;
    }

    function draw(preview = true, fullIfGPU = false) {
      clearTimeout(refineTimer);
      if (fieldLost || document.hidden) return false;
      viewDirty = false;
      if (preview || fullIfGPU) request++;
      const opening = fullIfGPU && !moving;
      const accelerated = drawGPU(!preview, opening) || (preview && drawLocalGeometry());
      const waiting = !accelerated && opening && preview && !isGeometryFractal(view.id) &&
        (window.KX?.fieldGPU?.pending() || preparing?.id === view.id);
      if (preview && !stepZoom && !(accelerated && opening)) {
        // A stalled adapter or shader must never block CPU fallback or input.
        refineTimer = setTimeout(() => {
          moving = false;
          // On timeout, give the worker a preview while WASM loads before refining.
          draw(Boolean(waiting));
        }, waiting ? 220 : 60);
      }
      if (inFlight && (!inFlight.preview || inFlight.stage)) {
        stopWorkers();
        inFlight = queued = null;
      }
      if (accelerated) {
        queued = null;
        return true;
      }
      gpuAgain = false;
      openingJob = null;
      stopWarming();
      window.KX?.fieldGPU?.cancel?.(true);
      if (waiting) {
        queued = null;
        return false;
      }
      if (view.id !== 'tree') startWasm();
      if (!worker && window.Worker) startWorker();
      if (inFlight) queued = { preview, request };
      else scheduleCPU(preview, request);
      return false;
    }

    function onGPUReady(failed = false) {
      if (fieldLost || document.hidden || !view) return;
      if (failed) {
        if (dive) stopDiveMotion();
        stopWarming();
        openingJob = preparing = null;
        gpuAgain = false;
        gpuBackendName = null;
        if (cached?.gpu) {
          cached = sharp = null;
          cachedInField = false;
          lastDrawn = null;
          overviews.length = 0;
        }
      }
      if (cached?.gpu && !cached.preview && cached.request === request) return;
      if (moving) {
        viewDirty = true;
        moveFrame ??= requestAnimationFrame(renderMove);
        return;
      }
      if (!cached || cached.preview || cached.request !== request) draw(true, true);
    }

    function resetCameraState(targetIdx) {
      if (targetIdx !== idx) stopWarming();
      idx = targetIdx;
      openingJob = null;
      preparing = null;
      gpuAgain = false;
      window.KX?.fieldGPU?.cancel?.(true);
      cancelAnimationFrame(moveFrame);
      moveFrame = stepZoom = null;
      moving = false;
      panning = false;
      overviews.length = 0;
      shown = null;
      lastDrawn = null;
      frameLogZoom = 0;
      zoomRate = 0;
      lastMoveTime = 0;
      viewDirty = false;
      earlyQueued = false;
      previewBudget = 36000;
      geometryBudget = lowEnd ? 96000 : 240000;
      localBudget = localSlow = 0;
      deepBudget = 8000;
      lastPreviewMs = 16;
      sharp = cached = null;
      cachedInField = false;
    }

    function select(next) {
      exitDive();
      const targetIdx =
        typeof next === 'string'
          ? Math.max(0, FRACTALS.findIndex(f => f.id === next))
          : ((next % FRACTALS.length) + FRACTALS.length) % FRACTALS.length;
      resetCameraState(targetIdx);
      const spec = FRACTALS[idx];
      view = { id: spec.id, cx: spec.cx, cy: spec.cy, span: spec.span, zoom: 1 };
      field.setAttribute(
        'aria-label',
        `${spec.name} fractal. Drag to pan. Scroll, pinch, or press plus or minus to zoom.`
      );
      draw(true, true);
      notify();
      announce(`${spec.name}`);
    }

    function setView(nextView, fromDive = false) {
      if (!nextView || !FRACTAL_BY_ID[nextView.id]) return false;
      if (!fromDive) exitDive();
      const spec = FRACTAL_BY_ID[nextView.id];
      const targetIdx = FRACTALS.findIndex(f => f.id === spec.id);
      resetCameraState(targetIdx);
      const zoom = clampZoom(nextView.zoom || 1, spec.id === 'mandelbrot' && nextView.span > spec.span / MIN_ZOOM);
      const span = nextView.span > 0 ? nextView.span : spec.span / zoom;
      view = { id: spec.id, cx: nextView.cx, cy: nextView.cy, span, zoom };
      if (nextView.fx !== undefined && nextView.fy !== undefined) {
        view.fx = typeof nextView.fx === 'bigint' ? nextView.fx : BigInt(nextView.fx);
        view.fy = typeof nextView.fy === 'bigint' ? nextView.fy : BigInt(nextView.fy);
        view.cx = Number(view.fx) / S448;
        view.cy = Number(view.fy) / S448;
      } else if (zoom > deepThreshold(spec.id)) {
        view.fx = BigInt(view.cx * S448);
        view.fy = BigInt(view.cy * S448);
      }
      field.setAttribute(
        'aria-label',
        `${spec.name} fractal. Drag to pan. Scroll, pinch, or press plus or minus to zoom.`
      );
      draw(true, true);
      notify();
      return true;
    }

    function resize() {
      const rect = field.parentElement.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const maxDpr = lowEnd ? 1.5 : 2;
      const fullMax = lowEnd ? 1400000 : 2350000;
      const dpi = Math.min(maxDpr, devicePixelRatio, Math.sqrt(fullMax / (w * h)));
      const sw = Math.max(1, Math.round(w * dpi));
      const sh = Math.max(1, Math.round(h * dpi));
      if (view && w === width && h === height && sw === settledWidth && sh === settledHeight) return;
      if (dive) stopDiveMotion();
      width = w;
      height = h;
      settledWidth = sw;
      settledHeight = sh;
      if (view) {
        shown = null;
        lastDrawn = null;
        if (!draw()) showCache();
        notify();
      }
    }

    function updateView(x, y, dx, dy, zoom) {
      const size = (view.span * view.zoom) / zoom;
      panning = zoom === view.zoom && (dx !== 0 || dy !== 0);
      focusX = x;
      focusY = y;
      frameLogZoom += Math.log(size / view.span);
      viewDirty = true;
      const d = Math.min(width, height);
      const mx = ((x - width / 2) * (view.span - size) - dx * view.span) / d;
      const my = ((y - height / 2) * (view.span - size) - dy * view.span) / d;
      if (zoom > deepThreshold(view.id)) {
        view.fx = (view.fx ?? BigInt(view.cx * S448)) + BigInt(Math.round(mx * S448));
        view.fy = (view.fy ?? BigInt(view.cy * S448)) + BigInt(Math.round(my * S448));
        view.cx = Number(view.fx) / S448;
        view.cy = Number(view.fy) / S448;
      } else {
        if (view.fx !== undefined) {
          delete view.fx;
          delete view.fy;
        }
        view.cx += mx;
        view.cy += my;
      }
      view.span = size;
      view.zoom = zoom;
      notify();
    }

    function updateMotionRate(now) {
      const dt = lastMoveTime ? now - lastMoveTime : 16.67;
      lastMoveTime = now;
      if (dt > 120) {
        zoomRate = frameLogZoom;
      } else {
        const inst = frameLogZoom / Math.max(0.5, Math.min(4, dt / 16.67));
        if ((inst > 0 && zoomRate < 0) || (inst < 0 && zoomRate > 0)) zoomRate = inst;
        else zoomRate = inst > 0 ? Math.max(zoomRate * 0.9, inst) : zoomRate * 0.4 + inst * 0.6;
      }
      frameLogZoom = 0;
    }

    function renderMove(now) {
      moveFrame = null;
      if (stepZoom) {
        const { from, to, start } = stepZoom;
        const t = reduced.matches ? 1 : Math.min(1, Math.max(0, now - start) / 180);
        const zoom = t === 1 ? to : from * (to / from) ** (1 - (1 - t) ** 3);
        updateView(width / 2, height / 2, 0, 0, zoom);
        if (t === 1) stepZoom = null;
        else moveFrame = requestAnimationFrame(renderMove);
      }
      updateMotionRate(now);
      if (viewDirty) {
        if (!draw()) showCache();
      } else {
        showCache();
      }
    }

    function requestMove() {
      clearTimeout(refineTimer);
      moving = true;
      moveFrame ??= requestAnimationFrame(renderMove);
      if (view && isGeometryFractal(view.id) && (cached?.gpu || cached?.localMotion)) return;
      if (worker && !inFlight && !stepZoom && !earlyQueued && view && !bestCovering(view)) {
        earlyQueued = true;
        queueMicrotask(() => {
          earlyQueued = false;
          if (!view || !viewDirty || inFlight || stepZoom) return;
          if (window.KX?.fieldGPU?.canRender?.({ ...view, preview: true, w: width, h: height })) return;
          if (!bestCovering(view)) {
            updateMotionRate(performance.now());
            draw(true);
          }
        });
      }
    }

    function move(x, y, dx, dy, factor = 1) {
      exitDive();
      stepZoom = null;
      updateView(x, y, dx, dy, clampZoom(view.zoom * factor, view.zoom < MIN_ZOOM));
      requestMove();
    }

    function zoomBy(factor) {
      exitDive();
      const to = clampZoom((stepZoom?.to ?? view.zoom) * factor, view.zoom < MIN_ZOOM);
      stepZoom = { from: view.zoom, to, start: performance.now() };
      requestMove();
    }

    // --- UI elements & wiring ---
    const btnPrev = $('#btn-prev');
    const btnNext = $('#btn-next');
    const selectEl = $('#fractal-select');
    const btnIn = $('#btn-in');
    const btnOut = $('#btn-out');
    const btnReset = $('#btn-reset');
    const zoomHint = $('#zoom-hint');
    const btnLocations = $('#btn-locations');
    const btnLocationsClose = $('#btn-locations-close');
    const locationsPanel = $('#locations-panel');
    const locationsList = $('#locations-list');
    const btnLink = $('#btn-link');
    const btnPng = $('#btn-png');
    const btnTheme = $('#btn-theme');
    const statZoom = $('#stat-zoom');
    const statBackend = $('#stat-backend');
    const statTimeSep = $('#stat-time-sep');
    const statTime = $('#stat-time');
    const statCoords = $('#stat-coords');
    const statRe = $('#stat-re');
    const statIm = $('#stat-im');
    const liveStatus = $('#live-status');

    function announce(text) {
      if (!liveStatus) return;
      liveStatus.textContent = '';
      requestAnimationFrame(() => {
        if (liveStatus) liveStatus.textContent = text;
      });
    }

    function setLocationsOpen(open, restoreFocus = false) {
      if (!locationsPanel || !btnLocations) return;
      locationsPanel.hidden = !open;
      btnLocations.setAttribute('aria-expanded', String(open));
      if (open) {
        exitDive(true);
        const first = locationsPanel.querySelector('button.loc-btn');
        if (first) first.focus({ preventScroll: true });
      } else if (restoreFocus) {
        btnLocations.focus({ preventScroll: true });
      }
    }

    if (selectEl) {
      for (let i = 0; i < FRACTALS.length; i++) {
        const opt = document.createElement('option');
        opt.value = FRACTALS[i].id;
        opt.textContent = `${String(i + 1).padStart(2, '0')} · ${FRACTALS[i].name}`;
        selectEl.appendChild(opt);
      }
      selectEl.addEventListener('change', () => select(selectEl.value));
    }

    if (locationsList) {
      for (const loc of DEEP_LOCATIONS) {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'loc-btn';
        const nameEl = document.createElement('span');
        nameEl.className = 'loc-name';
        nameEl.textContent = loc.name;
        const metaEl = document.createElement('span');
        metaEl.className = 'loc-meta';
        metaEl.textContent = `${FRACTAL_BY_ID[loc.id].name} · ${formatZoom(loc.zoom)}`;
        btn.append(nameEl, metaEl);
        btn.addEventListener('click', () => {
          const v = locationToView(loc);
          if (v) {
            setView(v);
            syncUrlHash();
            announce(`Jumped to ${loc.name}`);
          }
          setLocationsOpen(false, true);
        });
        li.appendChild(btn);
        locationsList.appendChild(li);
      }
    }

    function currentEffectiveTheme() {
      const explicit = document.documentElement.dataset.theme;
      if (explicit === 'light' || explicit === 'dark') return explicit;
      return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }

    function updateThemeButton() {
      if (!btnTheme) return;
      const cur = currentEffectiveTheme();
      const next = cur === 'dark' ? 'light' : 'dark';
      btnTheme.textContent = cur === 'dark' ? 'Light' : 'Dark';
      btnTheme.setAttribute('aria-label', `Switch to ${next} theme`);
    }

    if (btnTheme) {
      updateThemeButton();
      matchMedia('(prefers-color-scheme: light)').addEventListener('change', updateThemeButton);
      btnTheme.addEventListener('click', () => {
        const next = currentEffectiveTheme() === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        updateThemeButton();
        announce(`Switched to ${next} theme`);
      });
    }

    if (btnLocations) {
      btnLocations.addEventListener('click', () => setLocationsOpen(locationsPanel.hidden));
    }
    if (btnLocationsClose) {
      btnLocationsClose.addEventListener('click', () => setLocationsOpen(false, true));
    }

    let linkResetTimer = null;
    if (btnLink) {
      btnLink.addEventListener('click', async () => {
        syncUrlHash();
        const url = location.href;
        let copied = false;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          try {
            await navigator.clipboard.writeText(url);
            copied = true;
          } catch {}
        }
        clearTimeout(linkResetTimer);
        btnLink.textContent = copied ? 'Copied' : 'Updated';
        announce(copied ? (dive ? 'Dive link copied' : 'Exact view link copied') : 'Link updated in address bar');
        linkResetTimer = setTimeout(() => {
          btnLink.textContent = 'Link';
        }, 1600);
      });
    }

    if (btnPng) {
      btnPng.addEventListener('click', async () => {
        const blob = await exportPng();
        if (!blob) return;
        const a = document.createElement('a');
        const zoomTag = view ? view.zoom.toExponential(1).replace('+', '') : '1';
        a.download = `fractal-${view ? view.id : 'view'}-${zoomTag}.png`;
        const url = URL.createObjectURL(blob);
        a.href = url;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        announce('Saved PNG image');
      });
    }

    // Shared routes start paused. Link shares the route even during a seek.
    const divePanel = $('#dive-panel');
    const diveButton = $('#btn-dive');
    const destination = $('#dive-target');
    const depthBar = $('#dive-depth');
    const diveScale = $('#dive-scale');
    const play = $('#dive-play');
    const reverse = $('#dive-reverse');
    const note = $('#dive-note');

    function updateDive() {
      if (!dive) return;
      const { route, depth, direction, playing, stills } = dive;
      const label = diveMagnification(view.span);
      if (diveScale.textContent !== label) diveScale.textContent = label;
      depthBar.value = Math.round(depth / route.depth * 1000);
      depthBar.setAttribute('aria-valuetext', label + ' from the whole set');
      const up = direction < 0;
      const arrived = depth === route.depth;
      const action = stills ? 'Next' : playing ? 'Pause' : arrived ? 'Go up' : up ? 'Resume up' : depth ? 'Resume' : 'Play';
      if (play.textContent !== action) play.textContent = action;
      const other = stills ? 'Back' : arrived && !playing ? 'Replay' : up ? 'Go down' : 'Go up';
      if (reverse.textContent !== other) reverse.textContent = other;
      reverse.disabled = depth === 0 || (arrived && playing);
      play.disabled = stills && depth === route.depth;
      const collapsed = collapsedPixels(view.cx, view.span, field.width, field.height);
      if (!collapsed) dive.firstLoss = null;
      else if (dive.firstLoss == null) dive.firstLoss = depth;
      // At most 3 depth units per second, so allow at least 5 seconds to read.
      note.hidden = !collapsed || !stills && Math.abs(depth - dive.firstLoss) > 15;
    }

    function stopDiveMotion() {
      cancelAnimationFrame(dive.raf);
      dive.playing = false;
      dive.flight = null;
      dive.raf = null;
    }

    function exitDive(takeOver = false) {
      if (!dive) return;
      stopDiveMotion();
      window.KX?.fieldGPU?.cancel();
      dive = null;
      divePanel.hidden = true;
      diveButton.setAttribute('aria-expanded', 'false');
      diveButton.textContent = 'Dive';
      btnLink.title = 'Copy link to exact view';
      if (takeOver) {
        setView(view);
        syncUrlHash();
      }
    }

    function land(depth) {
      stopDiveMotion();
      dive.depth = Math.max(0, Math.min(dive.route.depth, depth));
      if (dive.depth === 0) dive.direction = 1;
      if (dive.depth === dive.route.depth) {
        dive.direction = -1;
        window.KX?.fieldGPU?.resetPlan?.('mandelbrot');
      }
      setView(diveView(dive.route, dive.depth), true);
      updateDive();
    }

    function openDive(route, autoplay) {
      const stills = dive?.stills ?? reduced.matches;
      exitDive();
      setLocationsOpen(false);
      dive = { route, depth: 0, direction: 1, stills };
      diveButton.setAttribute('aria-expanded', 'true');
      diveButton.textContent = 'Exit';
      btnLink.title = 'Copy link to this dive';
      divePanel.hidden = false;
      destination.value = route.key;
      $('#dive-finish').href = encodeViewHash(route.target);
      land(0);
      syncUrlHash();
      if (autoplay && !dive.stills) startFlight();
    }

    // Render complete, slightly wider frames ahead of the camera. Two
    // adjacent images cover every intermediate view in either direction.
    // Project both to the *same* span before blending. Never advance past
    // the prepared interval, even if a render takes several refreshes.
    function startFlight() {
      const trip = dive;
      trip.playing = true;
      const gpu = window.KX?.fieldGPU;
      const end = trip.direction > 0 ? trip.route.depth : 0;
      const stride = 0.20;
      const flight = {};
      trip.flight = flight;
      const current = () => dive === trip && trip.flight === flight;
      let a, b, ready, pending = false, last, speed = 0;
      const pool = [];
      function prepare(depth) {
        if (gpu.busy()) return;
        const camera = diveView(trip.route, depth);
        const scale = Math.min(1.25, Math.sqrt((lowEnd ? 280000 : 640000) / (width * height)));
        const job = {
          ...camera, dive: true, span: camera.span * Math.exp(stride),
          w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)),
        };
        pending = true;
        gpu.refine(job, fieldPalette(job.id), source => {
          if (!current() || !source) return;
          const image = pool.pop() || document.createElement('canvas');
          if (image.width !== job.w || image.height !== job.h) {
            image.width = job.w;
            image.height = job.h;
          }
          image.getContext('2d', { alpha: false }).drawImage(source, 0, 0);
          gpu.after(() => {
            if (!current()) return;
            ready = { depth, span: job.span, image };
            pending = false;
          });
        });
      }
      function paint(frame) {
        const ratio = frame.span / view.span;
        ctx.drawImage(frame.image, (1 - ratio) * width / 2, (1 - ratio) * height / 2, width * ratio, height * ratio);
      }
      function tick(now) {
        if (!current()) return;
        trip.raf = requestAnimationFrame(tick);
        const dt = Math.min(0.022, Math.max(0, (now - (last ?? now)) / 1000));
        last = now;
        if (!a && !pending && !ready) {
          if (!settled()) return;
          if (!gpu?.canRender({ ...view, ...gpuSize() })) {
            trip.stills = true;
            stopDiveMotion();
            updateDive();
            return;
          }
          stopWarming();
          prepare(trip.depth);
          return;
        }
        if (!a && ready) { a = ready; ready = null; }
        if (!b && ready) { b = ready; ready = null; }
        const tail = b || a;
        if (tail && tail.depth !== end && !pending && !ready) {
          const distance = Math.abs(end - tail.depth);
          prepare(distance <= stride ? end : tail.depth + trip.direction * stride);
        }
        if (!b) return;
        const distance = Math.abs(end - trip.depth);
        const cruise = Math.min(3, 1.4 + Math.max(0, trip.depth - 4) * 0.7);
        speed = Math.min(cruise, speed + dt * 3, Math.sqrt(5 * distance));
        // Ease toward the last prepared view if the GPU falls behind.
        const gap = Math.abs(b.depth - trip.depth);
        if (!ready && b.depth !== end) speed = Math.min(speed, gap * 20);
        const step = Math.min(0.05, speed * dt, gap);
        trip.depth += trip.direction * step;
        view = diveView(trip.route, trip.depth);
        cached = { ...view, ...gpuSize(), gpu: true, preview: true, request };
        cachedInField = true;
        sizeField(false);
        paint(a);
        ctx.globalAlpha = Math.min(1, Math.abs((trip.depth - a.depth) / (b.depth - a.depth)));
        paint(b);
        ctx.globalAlpha = 1;
        setShown(view, request);
        notify();
        if (Math.abs(trip.depth - b.depth) < 1e-9) {
          if (b.depth === end) return land(end);
          pool.push(a.image);
          a = b;
          b = null;
        }
      }
      updateDive();
      trip.raf = requestAnimationFrame(tick);
    }

    function toggleDive(back) {
      if (dive.stills) {
        const index = Math.round(dive.depth / dive.route.depth * 12) + (back ? -1 : 1);
        land(index >= 12 ? dive.route.depth : index * dive.route.depth / 12);
      } else if (!back && dive.playing) {
        land(dive.depth);
      } else {
        if (back) {
          if (!dive.playing && dive.depth === dive.route.depth) land(0);
          else {
            const next = -dive.direction;
            land(dive.depth);
            dive.direction = next;
          }
        }
        startFlight();
      }
    }

    if (divePanel) {
      for (const route of DIVES) destination.add(new Option(route.name, route.key));
      diveButton.onclick = () => {
        if (dive) exitDive(true);
        else { openDive(DIVES[0], true); play.focus({ preventScroll: true }); }
      };
      destination.onchange = () => openDive(DIVES[destination.selectedIndex], dive.playing);
      play.onclick = () => toggleDive(false);
      reverse.onclick = () => toggleDive(true);
      depthBar.oninput = () => land(dive.route.depth * (depthBar.valueAsNumber / 1000));
      $('#dive-finish').onclick = e => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        land(dive.route.depth);
      };
      $('#dive-exit').onclick = () => { exitDive(true); diveButton.focus({ preventScroll: true }); };
      reduced.addEventListener('change', () => {
        if (dive) { dive.stills = reduced.matches; land(dive.depth); }
      });
    }

    function diveFromHash(hash) {
      if (!divePanel) return false;
      const route = DIVES.find(r => hash === '#dive=' + r.key);
      if (!route) return false;
      openDive(route, false);
      return true;
    }

    function updateUI(state) {
      updateDive();
      if (!state.view) return;
      if (zoomHint && !zoomHint.hidden && (state.view.zoom !== 1 || panning)) zoomHint.hidden = true;
      if (selectEl && selectEl.value !== state.fractal.id) selectEl.value = state.fractal.id;
      if (dive) return; // The dive has its own scale and hides the regular readout.
      if (statZoom) statZoom.textContent = formatZoom(state.view.zoom);
      if (statBackend) statBackend.textContent = state.backend;
      if (statTime) {
        const formatted = formatMs(state.frameMs);
        statTime.textContent = formatted;
        statTime.hidden = !formatted;
        if (statTimeSep) statTimeSep.hidden = !formatted;
      }
      if (statCoords) {
        const minDim = Math.max(1, Math.min(state.width, state.height));
        const rx = formatCoord(state.view, 'x', minDim);
        const ry = formatCoord(state.view, 'y', minDim);
        if (statRe && statIm) {
          statRe.textContent = `Re ${rx}`;
          statIm.textContent = `Im ${ry}`;
        } else {
          statCoords.textContent = `${rx}, ${ry}`;
        }
        statCoords.title = `Re ${rx}\nIm ${ry}`;
      }
      if (btnIn && btnOut && btnReset) {
        if ((state.atMaxZoom && document.activeElement === btnIn) || (state.atMinZoom && document.activeElement === btnOut)) {
          btnReset.focus({ preventScroll: true });
        }
        if (btnIn.disabled !== state.atMaxZoom) btnIn.disabled = state.atMaxZoom;
        if (btnOut.disabled !== state.atMinZoom) btnOut.disabled = state.atMinZoom;
      }
    }

    if (btnIn) btnIn.addEventListener('click', () => zoomBy(1.65));
    if (btnOut) btnOut.addEventListener('click', () => zoomBy(1 / 1.65));
    if (btnReset) btnReset.addEventListener('click', () => select(idx));
    if (btnPrev) btnPrev.addEventListener('click', () => select(idx - 1));
    if (btnNext) btnNext.addEventListener('click', () => select(idx + 1));

    // --- Pointer, wheel, and keyboard input ---
    const pointers = new Map();
    let dragged = false;
    function gesture() {
      const [a, b] = pointers.values();
      if (!b) return { ...a, gap: 1 };
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
    }
    field.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      if (dive) exitDive(true);
      if (locationsPanel && !locationsPanel.hidden) setLocationsOpen(false);
      field.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      dragged = pointers.size > 1;
    });
    field.addEventListener('pointermove', e => {
      if (!pointers.has(e.pointerId)) return;
      const from = gesture();
      const old = pointers.get(e.pointerId);
      if (!dragged && Math.hypot(e.clientX - old.x, e.clientY - old.y) < 5) return;
      dragged = true;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const to = gesture();
      move(to.x, to.y, to.x - from.x, to.y - from.y, to.gap / from.gap);
    });
    field.addEventListener('pointerup', e => pointers.delete(e.pointerId));
    field.addEventListener('pointercancel', e => pointers.delete(e.pointerId));
    field.addEventListener('lostpointercapture', e => pointers.delete(e.pointerId));
    field.addEventListener(
      'wheel',
      e => {
        e.preventDefault();
        move(e.clientX, e.clientY, 0, 0, Math.exp(Math.max(-0.5, Math.min(0.5, -e.deltaY * 0.002))));
      },
      { passive: false }
    );
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape' && dive) {
        $('#dive-exit').click();
        e.preventDefault();
        return;
      }
      if (e.key === 'Escape' && locationsPanel && !locationsPanel.hidden) {
        setLocationsOpen(false, true);
        e.preventDefault();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (dive && e.key === ' ' && (e.target === document.body || e.target === depthBar)) {
        e.preventDefault();
        toggleDive(false);
        return;
      }
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.shiftKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const stepX = Math.max(1, Math.round(width * 0.1));
        const stepY = Math.max(1, Math.round(height * 0.1));
        if (e.key === 'ArrowRight') move(width / 2, height / 2, -stepX, 0, 1);
        else if (e.key === 'ArrowLeft') move(width / 2, height / 2, stepX, 0, 1);
        else if (e.key === 'ArrowDown') move(width / 2, height / 2, 0, -stepY, 1);
        else if (e.key === 'ArrowUp') move(width / 2, height / 2, 0, stepY, 1);
        e.preventDefault();
        return;
      }
      if (e.key === 'ArrowRight') select(idx + 1);
      else if (e.key === 'ArrowLeft') select(idx - 1);
      else if (e.key === '+' || e.key === '=') zoomBy(1.65);
      else if (e.key === '-') zoomBy(1 / 1.65);
      else if (e.key === '0') select(idx);
      else return;
      e.preventDefault();
    });
    window.addEventListener('resize', resize);
    window.addEventListener('pagehide', stopWarming);
    field.addEventListener('contextlost', () => {
      stopWarming();
      if (dive) stopDiveMotion();
      fieldLost = true;
      request++;
      openingJob = null;
      window.KX?.fieldGPU?.cancel?.(true);
    });
    field.addEventListener('contextrestored', () => {
      fieldLost = false;
      if (!view) return;
      cached = sharp = lastDrawn = shown = null;
      cachedInField = false;
      overviews.length = 0;
      draw(true, true);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (dive) stopDiveMotion();
        stopWarming();
        clearTimeout(refineTimer);
        cancelAnimationFrame(moveFrame);
        moveFrame = null;
        if (stepZoom && view) updateView(width / 2, height / 2, 0, 0, stepZoom.to);
        stepZoom = openingJob = null;
        moving = gpuAgain = false;
        request++;
        window.KX?.fieldGPU?.release();
        stopWorkers();
        inFlight = queued = null;
      } else if (view) {
        draw(true, true);
      }
    });
    window.addEventListener('hashchange', () => {
      if (location.hash === lastSyncedHash) return;
      if (diveFromHash(location.hash)) return;
      const decoded = decodeViewHash(location.hash);
      if (decoded) {
        lastSyncedHash = location.hash;
        setView(decoded);
      }
    });

    function getState() {
      return {
        index: idx,
        dive: dive && { key: dive.route.key, playing: dive.playing, depth: dive.depth, direction: dive.direction },
        count: FRACTALS.length,
        fractal: FRACTALS[idx],
        view: view ? { ...view } : null,
        width,
        height,
        backend: lastBackend,
        wasmReady: Boolean(wasmModule && renderField._w),
        frameMs: lastFrameMs,
        settled: !dive?.playing && settled(),
        atMinZoom: Boolean(view && (view.zoom === MIN_ZOOM || view.zoom <= WHOLE_ZOOM)),
        atMaxZoom: Boolean(view && view.zoom >= MAX_ZOOM),
        renderSize: cached ? [cached.w, cached.h] : [0, 0],
      };
    }

    function exportPng() {
      return new Promise(resolve => {
        field.toBlob(blob => resolve(blob), 'image/png');
      });
    }

    // Playback can start only once the launch view has settled.
    function settled() {
      return Boolean(cached && !cached.preview && cached.request === request && !inFlight && !openingJob);
    }

    // Boot
    resize();
    const initialFromHash = decodeViewHash(location.hash);
    if (diveFromHash(location.hash)) {
      lastSyncedHash = location.hash;
    } else if (initialFromHash) {
      lastSyncedHash = location.hash;
      setView(initialFromHash);
    } else {
      select(0);
    }

    return {
      FRACTALS,
      DEEP_LOCATIONS,
      select,
      setView,
      zoomBy,
      move,
      reset: () => select(idx),
      getState,
      settled: () => !dive?.playing && settled(),
      onChange: fn => {
        listeners.add(fn);
        fn(getState());
        return () => listeners.delete(fn);
      },
      exportPng,
      encodeViewHash: () => encodeViewHash(view),
      decodeViewHash,
      formatCoord: axis => (view ? formatCoord(view, axis, Math.min(width, height)) : '0'),
      formatZoom: () => (view ? formatZoom(view.zoom) : '1×'),
    };
  })();
}
