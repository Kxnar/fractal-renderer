# Fractal Renderer

At `10^100×` magnification, adjacent pixels round to the exact same IEEE-754 `float64`. This zero-dependency browser renderer zooms nine fractals down to `10^100×` by computing a 448-fractional-bit reference orbit (512-bit fixed-point in C/WebAssembly) and tracking nearby pixels as small perturbation offsets on both GPU and CPU, falling back automatically through **WebGPU → WebGL2 → WebAssembly SIMD128 workers → plain JavaScript**.

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000), or jump directly to Seahorse Valley at `10^96×`:

```text
http://127.0.0.1:8000/#f=mandelbrot&z=1e+96&x=-0.7442134270891177097253402003829949479965143544243385935171712520323742463877803347334864890973344435359265898584191263624303177237&y=0.1316051607737802589577463990618796995011003579780285624017947161279777387236011536758642560286434431146348022426934552356661721975
```

You can also open `index.html` directly from disk (`file://`); on `file://`, WebAssembly loading is skipped so browsers log zero fetch errors and rendering uses WebGPU/WebGL2 with plain JS workers as fallback.

![Seahorse Valley at 1e96 magnification](docs/images/deep-zoom-1e96.png)

*Seahorse Valley at `1.00×10^96` magnification rendered with 448-bit fixed-point reference orbit and perturbation.*

![Fractal Renderer showing Seahorse Valley](docs/images/app-overview.png)

*Seahorse Valley at 1× magnification with dark UI controls, magnification readout, backend indicator, and coordinate display.*

For the full mathematical and systems explanation (448-bit fixed-point coordinates, perturbation, rebasing, series prefixes, return maps, GPU float32 exponent scaling, adaptive iteration limits, band-limited shading, and oracle regeneration), see [docs/deep-zoom.md](docs/deep-zoom.md).

## Engine architecture & accuracy

- **GPU deep perturbation (`engine-gpu.js`):** WebGPU compute (`@workgroup_size(64)`) and WebGL2 fragment fallback stay active from `1×` to `10^100×` using a 12-term complex series prefix (2×2 Jacobian with one-sided axis derivatives for Burning Ship), bilinear skip tables, and explicit per-pixel exponents below `float32` normal range.
- **CPU SIMD128 fallback (`engine.js`, `kernels/`):** Modular freestanding C (`kernels/math.h`, `shading.h`, `fp512.h`, `perturbation.h`, `shallow.h`, `geometry.h`) compiled to WASM SIMD128 with a degree-6 series prefix, power-of-two linear return maps, fixed-point cancellation retries, and dynamic worker-pool strip scheduling.
- **Adaptive iteration limit & band-limited shading:** Surveys a `32×18` probe grid to set `limit = clamp(ceil_sqrt2(max(200, 4 * p99)), 200, 50000)` and attenuates colour harmonics by local count slope (`test/shade-reference.cjs`).
- **Verified against 640/768/1024-bit oracle (`test/truth.json`):** All **66 / 66** scenes (**12,511 / 12,511** stable samples = **100.00%**, excluding 2 samples in scene 6 that fail cross-precision convergence) pass on **JS**, **scalar WASM**, **8-lane SIMD WASM**, **WebGPU**, and **WebGL2**.

## Benchmarks

Recorded on **AMD Ryzen 7 5700U** (8 cores / 16 logical threads, Radeon Vega iGPU, 15 GB RAM, Arch Linux), **Node v26.14.0**, **Chromium 148**, under an exclusive benchmark lock (`flock`). Full per-scene tables and machine-readable output live in [bench/results.md](bench/results.md) and [bench/results.json](bench/results.json).

| Benchmark | Workload | Baseline | Optimised | Measured result |
|---|---|---:|---:|---:|
| Single-thread CPU (`bench/bench-single.cjs`) | 15 escape-time scenes (`320×180`, 7 interleaved rounds, `1e3×`–`1e100×`) | Plain JS (`23.5–105.5 ms`) | WASM SIMD128 (`6.6–17.1 ms`) | **2.57×–6.19×** speedup (recorded at `afc6e57`; re-run after engine port for updated adaptive-limit timings) |
| Worker pool (`bench/bench-workers.cjs`) | 10 escape-time scenes in Chromium (`801×451`, 5 interleaved rounds, `1e3×` & `1e100×`) | 1 WASM worker (`23.5–42.1 ms`) | 8 active WASM workers (`5.1–9.6 ms`) | **3.68×–5.05×** speedup, identical SHA-256 on listed scenes (`afc6e57`) |
| Interactive 1080p zoom (`bench/bench-interaction.cjs`) | 60 wheel frames/depth (`1920×1080`, DPR 1, `1×`–`1e96×`) | Pre-perturbation GPU ≤ `512×` (`0%` exact deep) | GPU perturbation to `1e100×` | Re-run with `node bench/run.cjs --write-committed` to refresh committed tables |

Notes on benchmark scope:
- The single-thread WASM comparison covers the five escape-time fractals with full WASM SIMD128 kernels (`mandelbrot`, `dendrite`, `julia`, `burning-ship`, `tricorn`). `tree` runs JavaScript on both sides, and deep `fern` / `sierpinski` share JavaScript traversal, so those three are excluded from the WASM speedup range.
- WASM/JS parity is verified on the listed unit and benchmark scenes, not claimed for arbitrary inputs outside those suites.
- Interactive `settle` times include the 60 ms post-input debounce before full-resolution rendering begins.

Reproduce locally (writes to gitignored `bench/local/` by default; pass `--write-committed` to update `bench/results.*`):

```bash
node bench/run.cjs
```

## Controls

Nine fractals are included: `Julia Dendrite`, `Mandelbrot / Seahorse Valley`, `Barnsley Fern`, `Julia Set`, `Burning Ship`, `Branching Tree`, `Tricorn`, `Sierpiński Triangle`, and `Newton’s Basins`.

- **Pan:** drag with mouse or one finger, or `Shift + Arrow` keys (~10% of the viewport)
- **Zoom:** scroll wheel, two-finger pinch, `+` (`Shift+=`) / `=` / `-`, or the zoom buttons
- **Switch fractals:** `←` / `→` or the top-left selector
- **Reset view:** `0` or **Reset**
- **Locations:** jump to curated coordinates (`10^6×` to `10^96×`); `Escape` closes the panel
- **Link:** updates the URL fragment (`#f=...&z=...&x=...&y=...`) with full-precision coordinates and copies the URL
- **PNG:** exports the current canvas
- **Theme:** follows `prefers-color-scheme` and toggles between dark and light

## Testing and building

Unit tests (Node 22+ / Node 26):

```bash
npm run test:unit
```

Browser tests (Playwright + Chromium; WebGPU test skips cleanly in headless CI without a GPU adapter while WebGL2, WASM workers, plain JS, and recovery tests still run):

```bash
npm ci
npx playwright install chromium
npm run test:browser
```

Rebuild the WebAssembly SIMD128 kernels from C (`clang` with `wasm32` target and `lld`):

```bash
./kernels/build.sh
```

Regenerate the 640/768/1024-bit escape-time truth corpus (`test/truth.json`, 66 scenes / 16,896 points):

```bash
node test/make-truth.cjs
```

## Limitations

- **Shallow GPU Newton path is a visual approximation:** Direct `float32` Newton rendering runs up to `512×` magnification (requiring a root residual before tinting; deeper zooms run on the scaled 448-bit CPU path). Direct `float32` arithmetic can still differ from direct 640-bit iteration on sensitive boundary pixels.
- **CPU-only fractals:** `fern`, `sierpinski`, `tree`, and deep `newton` render on CPU workers. `tree` runs in JavaScript inside the worker (no WASM kernel), and deep `fern` / `sierpinski` share JavaScript traversal.
- **Platform coverage:** Automated tests run on Linux headless Chromium (and Node). Real iPhone, Mac Safari, and Android hardware have not been tested.

## Origin and provenance

The core nine-fractal renderer (`engine.js`, `engine-gpu.js`, `kernels/`) was ported from the author's personal site (`Kxnar/kxnar.github.io`, `perf/fractal-engine` integrating GPU perturbation, adaptive iteration limits, band-limited shading, and CPU SIMD/perturbation fixes). The standalone UI (`index.html`, `style.css`, `viewer.js` controls, presets, full-precision deep links, theme toggle, PNG export), modular `kernels/*.h` split, unit and Playwright test suites (`test/`), benchmark harness (`bench/`), GitHub Actions CI (`.github/workflows/ci.yml`), and architecture documentation (`docs/deep-zoom.md`) were built for this repository.

## License

MIT — see [LICENSE](LICENSE).
