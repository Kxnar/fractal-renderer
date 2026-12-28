# Performance and browser tests

## How much work can eight workers share?

Full 801×451 frames at 10¹⁰⁰×, measured from dispatch to pixel assembly. Each pair produced identical RGBA hashes.

| Scene | One WASM worker | Eight WASM workers | Speedup |
|---|---:|---:|---:|
| Mandelbrot | 47.1 ms | 13.2 ms | 3.57× |
| Dendrite | 48.5 ms | 11.8 ms | 4.11× |
| Julia | 46.6 ms | 10.8 ms | 4.31× |
| Burning Ship | 32.1 ms | 8.9 ms | 3.61× |
| Tricorn | 30.7 ms | 7.1 ms | 4.32× |

Medians of five alternating rounds at [`7595371`](https://github.com/Kxnar/fractal-renderer/commit/7595371fb155ac9227e926e5b77ff724bfe096c3) on a Ryzen 7 5700U laptop, Linux and Chromium 148. One-minute load was 1.43 at the start and 2.09 at the end on 16 logical CPUs.

On the laptop's integrated GPU, one 60-frame 1920×1080 wheel zoom from each of five depths on Mandelbrot, Julia and Burning Ship never went longer than 16.8 ms between animation frames. Median preview detail was one source texel per CSS pixel. The WASM fallback kept the same frame intervals with previews at roughly 0.1 to 0.2 texels per CSS pixel.

[Full timings, spread and interaction traces](../bench/results.md) · [JSON](../bench/results.json) · [Opening and reset measurements](deep-zoom.md#when-the-image-appears)

**The trade-off** is visible on easy CPU scenes. Filtering colour using neighbouring escape counts adds work. At 1×, single-threaded WASM took 39.45 ms for Julia and 52.15 ms for Dendrite, up from 22.06 and 33.99 ms with the earlier renderer. [Comparison method](deep-zoom.md#measuring-the-cost-of-colour)

## Browser coverage

The five escape-time maps can use WebGPU, WebGL2 or CPU workers. Deep Newton uses the CPU. Fern, Sierpiński and Tree can use WebGPU during motion and settle on the CPU.

On Linux, Chromium, Firefox and Playwright’s WebKit build passed desktop and touch checks. The iPhone 13 profile uses a 3× pixel ratio. Firefox emulates the viewport and touch input without mobile layout emulation. Firefox and WebKit used WebGL2, with separate checks for WASM and JavaScript fallback. Pinch and tab visibility changes were simulated. Real iPhones, Safari and Android devices remain untested.

## Reproduce

The viewer needs only a browser. The tests use Node.js 22 and Playwright. On Linux, WebKit also needs host libraries including ICU, libxml2 and Flite. CI uses `npx playwright install --with-deps webkit` on Ubuntu. To check Firefox alone, run `npm run test:smoke -- firefox` after installing that browser.

```sh
npm ci
npx playwright install chromium firefox webkit
npm test
npm run test:smoke
npm run bench
node bench/bench-interaction.cjs --ids fern,sierpinski,tree --mode gpu
node test/check-geometry-motion.cjs --mode gpu
```

Benchmarks write to `bench/local/`. Set `CHROME` to a Chromium executable to try the hardware GPU path on Linux. The browser tests report unavailable GPU APIs as skipped. Run `./kernels/build.sh` with Clang and wasm-ld to rebuild the included WASM, or `node test/make-truth.cjs` to regenerate the reference data.
