# Fractal Renderer

Explore nine fractals in your browser, from a branching fern to a miniature Mandelbrot set buried in Seahorse Valley. At **10¹⁰⁰×**, adjacent pixels there round to the same double. The renderer keeps 448 fractional bits for the centre and tracks small offsets from a shared reference orbit.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

[Open the viewer](http://127.0.0.1:8000/) or [jump to the image below](http://127.0.0.1:8000/#f=mandelbrot&z=1.6e91&x=-0.74421342708911770972534020038299494799651435442761796177712487795435126346555871225104043221871607330692680866624191290553466857299091303186&y=0.13160516077378025895774639906187969950110035797817679104474842514182878132610781675659969828244279807969819714199091015122982860899837560115). You can also open `index.html` directly. The viewer loads WebAssembly on demand for CPU work. Disk mode uses the GPU or JavaScript. No build or package install is needed.

![A dark miniature Mandelbrot set surrounded by radiating gold and violet filaments in Seahorse Valley](docs/images/period-148.png)

**Locations → Period-148 minibrot** · 1.6 × 10⁹¹ magnification · WebGPU

Scroll or pinch to zoom, drag to pan, and use **Link** to save the exact centre and scale. **PNG** saves the canvas. The arrow keys switch fractals, Shift + arrows pan, and 0 resets the view.

## How much work can eight workers share?

Full 801×451 frames at 10¹⁰⁰×, measured from dispatch to pixel assembly. Each pair produced identical RGBA hashes.

| Scene | One WASM worker | Eight WASM workers | Speedup |
|---|---:|---:|---:|
| Mandelbrot | 77.4 ms | 23.1 ms | 3.35× |
| Dendrite | 86.7 ms | 17.9 ms | 4.84× |
| Julia | 72.3 ms | 18.3 ms | 3.95× |
| Burning Ship | 61.7 ms | 15.0 ms | 4.11× |
| Tricorn | 46.6 ms | 13.2 ms | 3.53× |

Medians of five alternating rounds at `a022566` on a shared Ryzen 7 5700U laptop, Linux and Chromium 148. One-minute load averaged 22.01 at the start and 23.44 at the end on 16 logical CPUs. [Full timings, spread and interaction traces](bench/results.md) · [JSON](bench/results.json) · [Opening and reset measurements](docs/deep-zoom.md#when-the-image-appears)

**The trade-off** is visible on easy CPU scenes. Filtering colour using neighbouring escape counts adds work. At 1×, single-threaded WASM took 39.45 ms for Julia and 52.15 ms for Dendrite, up from 22.06 and 33.99 ms with the earlier renderer. [Comparison method](docs/deep-zoom.md#measuring-the-cost-of-colour)

## What stays accurate?

The viewer round-trips deep coordinates exactly. Orbit arithmetic can still lose accuracy near sensitive boundaries. An [independent BigInt program](test/make-truth.cjs) directly iterates 16,896 points across 66 scenes at three precisions. Two points failed to converge across precisions.

JavaScript, scalar and SIMD WebAssembly, WebGPU and WebGL2 each matched **12,511 of 12,511 stable points** within 0.05 smooth iterations. Across all 16,894 converged points, WebGPU matched 15,556. The GPU is a visual approximation. [How perturbation works, what counts as stable and the full scores](docs/deep-zoom.md)

The five escape-time maps can use WebGPU, WebGL2 or CPU workers. Deep Newton and the three geometric fractals use the CPU. Tests ran on Linux. Real iPhones, Mac Safari and Android devices have not been tested.

## Reproduce

```sh
npm ci
npx playwright install chromium
npm test
npm run bench
```

Benchmarks write to `bench/local/`. Set `CHROME` to a Chromium executable to try the hardware GPU path on Linux. The browser tests report unavailable GPU APIs as skipped. Run `./kernels/build.sh` with Clang and wasm-ld to rebuild the included WASM, or `node test/make-truth.cjs` to regenerate the reference data.

The renderer comes from [Kxnar’s personal site](https://github.com/Kxnar/kxnar.github.io). This repository adds the standalone controls, saved views, PNG export, split C kernels, tests and benchmarks. [MIT licence](LICENSE)
