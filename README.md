# Fractal Renderer

A standalone browser renderer for nine fractals (`Julia Dendrite`, `Mandelbrot / Seahorse Valley`, `Barnsley Fern`, `Julia Set`, `Burning Ship`, `Branching Tree`, `Tricorn`, `Sierpiński Triangle`, and `Newton’s Basins`) with zoom down to `10^100×`.

Zero runtime dependencies, no bundler, and no required server — it opens directly from `file://` or from any static host. Rendering falls back automatically through **WebGPU → WebGL2 → WebAssembly SIMD128 worker pool → plain JavaScript**.

![Fractal Renderer showing Seahorse Valley](docs/images/app-overview.png)

*Seahorse Valley at 1× magnification with dark UI controls, magnification readout, backend indicator, and coordinate display.*

![Seahorse Valley at 1e96 magnification](docs/images/deep-zoom-1e96.png)

*Seahorse Valley at `1.00×10^96` magnification rendered on 8 WebAssembly SIMD128 workers using a 512-bit fixed-point reference orbit and double-precision perturbation.*

For a plain explanation of how deep zoom works (448-bit fixed-point coordinates, perturbation, rebasing, linear prefix, and interleaved worker strips), see [docs/deep-zoom.md](docs/deep-zoom.md).

## Running

Open `index.html` directly from disk (`file://`), or serve the directory with any static HTTP server (HTTP enables loading `kernels/kernels.wasm`):

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open [http://127.0.0.1:8000](http://127.0.0.1:8000).

### Controls

- **Pan:** drag with mouse or one finger, or press `Shift + Arrow` keys (pans by ~10% of the viewport)
- **Zoom:** scroll wheel, two-finger pinch, `+` / `=` / `-`, or the zoom buttons
- **Switch fractals:** `←` / `→` or the top-left selector
- **Reset view:** `0` or the **Reset** button
- **Locations:** jump to curated deep coordinates (`10^6×` to `10^96×`); press `Escape` to close the panel
- **Link:** updates the URL fragment (`#f=...&z=...&x=...&y=...`) with full-precision coordinates (exact IEEE-754 doubles when shallow, exact 448-bit decimals when deep) and copies the URL
- **PNG:** saves the current canvas as a `.png` image
- **Theme:** follows `prefers-color-scheme` and can be toggled between dark and light

## Testing

Unit tests require only Node.js (tested on Node 22 and Node 26):

```bash
npm run test:unit
```

This runs `node --test test/unit.test.cjs` and checks:

- WebAssembly SIMD128 kernels against the plain JS fallback (byte-for-byte RGBA equality across all nine fractals, shallow/deep, full/preview, odd dimensions)
- 512-bit WASM reference orbit (`compute_deep_orbit`) against 448-bit JS `BigInt`
- Escape counts against 640-bit high-precision truth data (`test/truth.json`, 66 scenes / 16,896 points, strict `0.05` tolerance on stable samples; 52/66 scenes pass and 14 iteration-cap scenes are tracked as explicit known failures that fail the test if they start passing)
- Interleaved WASM band rendering against single-pass rendering (byte-for-byte)
- Bit-for-bit round-trip of shallow and 448-bit deep view links
- Shared colour and iteration-limit reference contract (`test/shade-reference.cjs`)

Browser tests require Playwright and Chromium:

```bash
npm ci
npx playwright install chromium
npm run test:browser
```

This runs `node --test test/browser.test.cjs` and checks:

- Clean loading with zero errors across WebGPU (when available), WebGL2, WASM worker pool, plain JS worker fallback, and `file://`
- Zero black borders during zoom-out under CPU-only rendering
- Monotonic exact scale across rapid zoom reversals with delayed worker previews
- Zero partial frames while dragging on a phone viewport (`393×680`, DPR 3)
- Phone layout (`390×844`) in both dark and light schemes, deep location jump, and deep-link reload
- `Shift + Arrow` keyboard panning

To rebuild the WebAssembly kernels from C source (`clang` with `wasm32` target and `wasm-ld` / `lld`):

```bash
./kernels/build.sh
```

## Benchmarks

Run all three benchmarks (single-thread CPU in Node, worker pool in Chromium, and 1080p interactive zoom in Chromium) and write `bench/results.json` and `bench/results.md`:

```bash
node bench/run.cjs
```

### Measured results

Recorded on **AMD Ryzen 7 5700U** (8 cores / 16 logical threads, Radeon Vega iGPU, 15 GB RAM, Arch Linux 7.3.7), **Node v26.14.0**, **Chromium 148.0.7778.96** (`amd rdna-2` WebGPU adapter), commit `afc6e57`, under an exclusive benchmark lock (`flock`). Full tables and raw JSON live in [bench/results.md](bench/results.md) and [bench/results.json](bench/results.json).

#### Single-thread CPU (`320×180`, 7 interleaved rounds, JS vs WASM SIMD128)

| Fractal | Zoom | JS median (ms) | JS IQR (ms) | WASM median (ms) | WASM IQR (ms) | Speedup |
|---|---:|---:|---:|---:|---:|---:|
| mandelbrot | 1e+3 | 23.46 | 0.84 | 6.58 | 0.13 | 3.57× |
| mandelbrot | 1e+6 | 43.20 | 0.46 | 12.51 | 0.22 | 3.45× |
| mandelbrot | 1e+100 | 25.30 | 0.13 | 7.54 | 0.12 | 3.36× |
| dendrite | 1e+100 | 26.88 | 0.21 | 7.59 | 0.04 | 3.54× |
| julia | 1e+100 | 25.17 | 0.14 | 7.05 | 0.09 | 3.57× |
| burning-ship | 1e+100 | 105.51 | 5.92 | 17.05 | 0.19 | 6.19× |
| tricorn | 1e+100 | 35.65 | 0.88 | 13.89 | 0.17 | 2.57× |

Across all 15 single-thread scenes in [bench/results.md](bench/results.md), WASM SIMD128 speeds up rendering by **2.57× to 6.19×** with byte-for-byte identical output.

#### Worker pool in Chromium (`801×451`, 5 interleaved rounds, 1 vs 8 WASM workers)

| Fractal | Zoom | 1 worker median (ms) | 1 worker IQR (ms) | 8 workers median (ms) | 8 workers IQR (ms) | Speedup |
|---|---:|---:|---:|---:|---:|---:|
| mandelbrot | 1e+3 | 39.9 | 0.7 | 7.9 | 0.5 | 5.05× |
| mandelbrot | 1e+100 | 42.1 | 1.1 | 9.6 | 0.4 | 4.39× |
| julia | 1e+100 | 38.6 | 2.1 | 8.2 | 0.2 | 4.71× |
| burning-ship | 1e+100 | 25.5 | 0.2 | 6.9 | 0.5 | 3.70× |
| tricorn | 1e+100 | 23.5 | 0.2 | 5.1 | 0.5 | 4.61× |

Across all 10 worker-pool scenes, 8 workers deliver **3.68× to 5.05×** speedup over 1 worker (dispatch through pixel assembly, verified by SHA-256).

#### Interactive zoom at `1920×1080` (`dpr 1`, 60 wheel frames per start depth)

| Mode | Fractal | Start zoom | dt p50 / p95 / max (ms) | detail p10 / p50 | Exact | Settle (ms) |
|---|---|---:|---:|---:|---:|---:|
| gpu | mandelbrot | 1e+0 | 16.7 / 16.7 / 16.8 | 0.15 / 0.18 | 18% | 256 |
| gpu | mandelbrot | 1e+6 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 182 |
| gpu | mandelbrot | 1e+96 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 116 |
| gpu | julia | 1e+0 | 16.7 / 33.3 / 50.0 | 0.16 / 0.45 | 62% | 302 |
| gpu | julia | 1e+3 | 16.7 / 100.0 / 216.6 | 0.09 / 0.11 | 0% | 148 |
| cpu | mandelbrot | 1e+0 | 16.7 / 16.8 / 16.8 | 0.15 / 0.18 | 0% | 364 |
| cpu | mandelbrot | 1e+96 | 16.7 / 16.7 / 16.8 | 0.11 / 0.11 | 0% | 149 |

**Caveats:**

- Interactive `settle` times include the 60 ms post-input debounce before the full-resolution pass starts.
- Each 60-step zoom segment multiplies magnification by `e^9 ≈ 8,103×`, so even segments starting at `1×` cross the current `512×` float32 GPU limit and settle on 8 WASM workers.
- No GPU command-submission durations are reported as frame times; in the viewer, WebGPU frame time stays hidden unless the GPU backend exposes a completion promise (`finished()`), and WebGL2 polls a non-blocking `fenceSync`.
- On this shared laptop, `gpu julia` from `1e+3` showed a noisy frame-interval tail (`p95 = 100.0 ms`, `max = 216.6 ms`) in the single-round interactive run; re-running with `--interaction-rounds 3` gives tighter interactive spread.

## Limitations

- **Fixed iteration cap:** The current engine caps iterations at `100 + round(18 · log2(zoom))`. On dense deep regions (14 of 66 scenes in `test/truth.json`, including `descent` scenes and `period 60 x4`), escaping pixels are painted black as interior because the cap is too low.
- **Float32 GPU ceiling:** The current WebGPU/WebGL2 shader uses direct `float32` arithmetic, so it stops at `512×` magnification (and skips full-resolution Burning Ship frames). Deeper zooms run on CPU WASM workers, where painted preview detail during continuous 1080p zooming is typically `0.11–0.18` texels per CSS pixel until the gesture settles.
- **Unfiltered colour waves:** Escape-time colour waves are not yet slope-attenuated, so tightly packed bands near the fractal boundary alias when under-sampled.
- **`file://` WASM restriction:** Browsers disallow `fetch()` of `kernels/kernels.wasm` on `file://` URLs, so opening directly from disk uses WebGPU/WebGL2 up to `512×` and plain JS workers deeper than that.
- **Branching Tree:** `tree` renders in JavaScript inside the worker (no WASM kernel).

## Structure and Engine Updates

```
index.html              Page shell and HUD markup
style.css               Dark/light theme and responsive layout
engine.js               Pure compute engine (no DOM; drop-in copy of compute prefix)
engine-gpu.js           WebGPU / WebGL2 shader backend (drop-in copy)
kernels/
  kernels.c             Freestanding C SIMD128 kernels (drop-in copy)
  kernels.wasm          Compiled WebAssembly binary
  build.sh              Reproducible clang build script
viewer.js               Standalone viewer, worker pool, overview pyramid, URL codec
test/                   Node unit tests, 640-bit truth data, shade reference, Playwright suite
bench/                  Single-thread, worker-pool, interaction benchmarks + recorded results
docs/                   Deep-zoom guide and screenshots
```

`engine.js`, `engine-gpu.js`, `kernels/kernels.c`, and `kernels/kernels.wasm` are kept cleanly separated from `viewer.js` so updated engine builds drop straight in by replacing those four files (and `viewer.js` already checks `KX.fieldGPU.canRender(job)` without blocking deep jobs and awaits `KX.fieldGPU.finished()` when present).
