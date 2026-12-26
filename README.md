# Fractal Renderer

At `10^100×` magnification, adjacent pixels round to the exact same IEEE-754 `float64`. This zero-dependency browser renderer zooms nine fractals down to `10^100×` by computing a 448-fractional-bit reference orbit (512-bit fixed-point in C/WebAssembly) and tracking nearby pixels as small SIMD128 perturbation offsets across a Web Worker pool, with automatic fallback through **WebGPU → WebGL2 → WebAssembly SIMD128 workers → plain JavaScript**.

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000), or jump directly to Seahorse Valley at `10^96×`:

```text
http://127.0.0.1:8000/#f=mandelbrot&z=1e+96&x=-0.7442134270891177097253402003829949479965143544243385935171712520323742463877803347334864890973344435359265898584191263624303177237&y=0.1316051607737802589577463990618796995011003579780285624017947161279777387236011536758642560286434431146348022426934552356661721975
```

You can also open `index.html` directly from disk (`file://`); on `file://`, WebAssembly loading is skipped so browsers log zero fetch errors and rendering falls back to GPU (up to `512×`) and plain JS workers.

![Seahorse Valley at 1e96 magnification](docs/images/deep-zoom-1e96.png)

*Seahorse Valley at `1.00×10^96` magnification rendered on 8 WebAssembly SIMD128 workers.*

![Fractal Renderer showing Seahorse Valley](docs/images/app-overview.png)

*Seahorse Valley at 1× magnification with dark UI controls, magnification readout, backend indicator, and coordinate display.*

For the full mathematical and systems explanation (448-bit fixed-point coordinates, perturbation, rebasing, linear prefix, interleaved strips, and oracle regeneration), see [docs/deep-zoom.md](docs/deep-zoom.md).

## Measured results

Recorded on **AMD Ryzen 7 5700U** (8 cores / 16 logical threads, Radeon Vega iGPU, 15 GB RAM, Arch Linux), **Node v26.14.0**, **Chromium 148.0.7778.96**, commit `afc6e57`, under an exclusive benchmark lock (`flock`). Full per-scene tables and machine-readable output live in [bench/results.md](bench/results.md) and [bench/results.json](bench/results.json).

| Benchmark | Workload | Baseline | Optimised | Measured result |
|---|---|---:|---:|---:|
| Single-thread CPU (`bench/bench-single.cjs`) | 15 escape-time scenes (`320×180`, 7 interleaved rounds, `1e3×`–`1e100×`) | Plain JS (`23.5–105.5 ms`) | WASM SIMD128 (`6.6–17.1 ms`) | **2.57×–6.19×** speedup, byte-for-byte identical on listed scenes |
| Worker pool (`bench/bench-workers.cjs`) | 10 escape-time scenes in Chromium (`801×451`, 5 interleaved rounds, `1e3×` & `1e100×`) | 1 WASM worker (`23.5–42.1 ms`) | 8 active WASM workers (`5.1–9.6 ms`) | **3.68×–5.05×** speedup, identical SHA-256 on listed scenes |
| Interactive 1080p zoom (`bench/bench-interaction.cjs`) | 60 wheel frames/depth (`1920×1080`, DPR 1, `1×`–`1e96×`) | — | WebGPU ≤ `512×`, 8 WASM workers deeper | `dt p50 = 16.7 ms`; `detail p50 = 0.11–0.18` deep; settle `116–364 ms` |

Notes on benchmark scope:
- The single-thread WASM comparison covers the five escape-time fractals that execute full WASM SIMD128 kernels (`mandelbrot`, `dendrite`, `julia`, `burning-ship`, `tricorn`). `tree` runs JavaScript on both sides, and deep `fern` / `sierpinski` share JavaScript traversal, so those three are excluded from the WASM speedup range.
- Byte-for-byte WASM/JS parity is verified on the listed unit and benchmark scenes, not claimed for arbitrary inputs outside those suites.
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

Browser tests (Playwright + Chromium):

```bash
npm ci
npx playwright install chromium
npm run test:browser
```

Rebuild the WebAssembly SIMD128 kernels from C (`clang` with `wasm32` target and `lld`):

```bash
./kernels/build.sh
```

Regenerate the 640-bit escape-time truth corpus (`test/truth.json`, 66 scenes / 16,896 points, ~1 minute on 8 threads):

```bash
node test/make-truth.cjs
```

## Limitations

- **Shallow GPU path is a visual approximation:** `engine-gpu.js` currently uses direct `float32` arithmetic up to `512×` magnification (and skips full-resolution Burning Ship frames). Float32 accumulation can diverge from 640-bit truth on sensitive boundary pixels; deeper zooms hand off to CPU WASM workers.
- **Fixed iteration cap:** The current engine uses `100 + round(18 · log2(zoom))`, which terminates escaping orbits early on 14 of the 66 scenes in `test/truth.json` (tracked explicitly in `test/unit.test.cjs` until the adaptive probe limit is ported).
- **Geometry and tree paths:** `tree` runs in JavaScript inside the worker (no WASM kernel), and deep `fern` / `sierpinski` share JavaScript traversal.
- **Platform coverage:** Automated tests run on Linux headless Chromium (and Node). Real iPhone, Mac Safari, and Android hardware have not been tested.

## Origin and provenance

The core nine-fractal renderer (`engine.js`, `engine-gpu.js`, `kernels/kernels.c`) was extracted from the author's personal site (`Kxnar/kxnar.github.io`, commit `aa8853e`) and adapted into this standalone repository. The standalone UI (`index.html`, `style.css`, `viewer.js` controls, presets, full-precision deep links, theme toggle, PNG export), unit and Playwright test suites (`test/`), benchmark harness (`bench/`), GitHub Actions CI (`.github/workflows/ci.yml`), and architecture documentation (`docs/deep-zoom.md`) were built for this repository.

## License

MIT — see [LICENSE](LICENSE).
