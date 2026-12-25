# Benchmark Results

Measured under exclusive benchmark lock (`flock`). All medians are reported with interquartile range (IQR = p75 − p25) or p10/p95 spread.

## Environment

- **Date (UTC):** 2026-12-25T15:29:59.468Z
- **Commit:** `afc6e57` (`feat/engine-port`)
- **Machine:** AMD Ryzen 7 5700U with Radeon Graphics (16 logical cores, 15 GB RAM, Linux 7.3.7-arch1-1 (x64))
- **Node:** v26.14.0
- **Browser:** Chromium 148.0.7778.96
- **GPU adapter (gpu mode):** amd rdna-2
- **Command:** `node bench/run.cjs`

## 1. Single-thread CPU (320×180, 7 interleaved rounds)

Full frames in Node comparing plain JS fallback against WebAssembly SIMD128 kernels (byte-for-byte identical RGBA output).

| Fractal | Zoom | JS median (ms) | JS IQR (ms) | WASM median (ms) | WASM IQR (ms) | Speedup |
|---|---:|---:|---:|---:|---:|---:|
| mandelbrot | 1e+3 | 23.46 | 0.84 | 6.58 | 0.13 | 3.57× |
| mandelbrot | 1e+6 | 43.20 | 0.46 | 12.51 | 0.22 | 3.45× |
| mandelbrot | 1e+100 | 25.30 | 0.13 | 7.54 | 0.12 | 3.36× |
| dendrite | 1e+3 | 12.37 | 0.75 | 4.49 | 0.14 | 2.76× |
| dendrite | 1e+6 | 22.32 | 0.41 | 8.28 | 0.07 | 2.70× |
| dendrite | 1e+100 | 26.88 | 0.21 | 7.59 | 0.04 | 3.54× |
| julia | 1e+3 | 11.04 | 0.18 | 2.54 | 0.10 | 4.35× |
| julia | 1e+6 | 19.60 | 0.15 | 7.49 | 0.03 | 2.62× |
| julia | 1e+100 | 25.17 | 0.14 | 7.05 | 0.09 | 3.57× |
| burning-ship | 1e+3 | 8.76 | 0.19 | 1.99 | 0.04 | 4.40× |
| burning-ship | 1e+6 | 14.12 | 0.27 | 3.83 | 0.09 | 3.69× |
| burning-ship | 1e+100 | 105.51 | 5.92 | 17.05 | 0.19 | 6.19× |
| tricorn | 1e+3 | 7.96 | 0.14 | 1.66 | 0.11 | 4.80× |
| tricorn | 1e+6 | 12.65 | 0.18 | 3.30 | 0.04 | 3.83× |
| tricorn | 1e+100 | 35.65 | 0.88 | 13.89 | 0.17 | 2.57× |

## 2. Worker Pool in Chromium (801×451, 5 interleaved rounds)

Dispatch through pixel assembly in Chromium comparing 1 WASM worker against 8 WASM workers with interleaved horizontal strips (identical SHA-256 output).

| Fractal | Zoom | 1 worker median (ms) | 1 worker IQR (ms) | 8 workers median (ms) | 8 workers IQR (ms) | Speedup |
|---|---:|---:|---:|---:|---:|---:|
| mandelbrot | 1e+3 | 39.9 | 0.7 | 7.9 | 0.5 | 5.05× |
| mandelbrot | 1e+100 | 42.1 | 1.1 | 9.6 | 0.4 | 4.39× |
| dendrite | 1e+3 | 25.4 | 2.4 | 5.7 | 2.9 | 4.46× |
| dendrite | 1e+100 | 41.3 | 0.3 | 9.4 | 0.2 | 4.39× |
| julia | 1e+3 | 14.9 | 0.6 | 3.7 | 0.4 | 4.03× |
| julia | 1e+100 | 38.6 | 2.1 | 8.2 | 0.2 | 4.71× |
| burning-ship | 1e+3 | 11.4 | 0.7 | 3.1 | 0.1 | 3.68× |
| burning-ship | 1e+100 | 25.5 | 0.2 | 6.9 | 0.5 | 3.70× |
| tricorn | 1e+3 | 10.9 | 0.2 | 2.9 | 0.0 | 3.76× |
| tricorn | 1e+100 | 23.5 | 0.2 | 5.1 | 0.5 | 4.61× |

## 3. Interactive Zoom (1920×1080, dpr 1, 60 wheel frames/depth)

`dt` is inter-frame duration; `detail` is source texels per CSS pixel actually painted (1.00 = native); `exact` is share of frames painted from a render of that exact view; `settle` is last input to settled full-resolution frame (includes 60 ms debounce).

| Mode | Fractal | Start zoom | dt p50 / p95 / max (ms) | detail p10 / p50 | Exact | Settle (ms) | Settled backend |
|---|---|---:|---:|---:|---:|---:|---|
| gpu | mandelbrot | 1e+0 | 16.7 / 16.7 / 16.8 | 0.15 / 0.18 | 18% | 256 | WASM (8 workers) |
| gpu | mandelbrot | 1e+3 | 16.7 / 16.8 / 16.8 | 0.11 / 0.16 | 0% | 170 | WASM (8 workers) |
| gpu | mandelbrot | 1e+6 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 182 | WASM (8 workers) |
| gpu | mandelbrot | 1e+30 | 16.7 / 16.7 / 16.8 | 0.11 / 0.11 | 0% | 116 | WASM (8 workers) |
| gpu | mandelbrot | 1e+96 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 116 | WASM (8 workers) |
| gpu | julia | 1e+0 | 16.7 / 33.3 / 50.0 | 0.16 / 0.45 | 62% | 302 | WASM (8 workers) |
| gpu | julia | 1e+3 | 16.7 / 100.0 / 216.6 | 0.09 / 0.11 | 0% | 148 | WASM (8 workers) |
| gpu | julia | 1e+6 | 16.7 / 16.7 / 33.3 | 0.09 / 0.11 | 0% | 116 | WASM (8 workers) |
| gpu | julia | 1e+30 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 131 | WASM (8 workers) |
| gpu | julia | 1e+96 | 16.7 / 16.8 / 50.0 | 0.11 / 0.11 | 0% | 132 | WASM (8 workers) |
| gpu | burning-ship | 1e+0 | 16.7 / 16.8 / 83.5 | 0.18 / 0.18 | 40% | 85 | WASM (8 workers) |
| gpu | burning-ship | 1e+3 | 16.7 / 16.7 / 16.8 | 0.11 / 0.18 | 0% | 89 | WASM (8 workers) |
| gpu | burning-ship | 1e+6 | 16.7 / 16.7 / 50.0 | 0.11 / 0.11 | 0% | 99 | WASM (8 workers) |
| gpu | burning-ship | 1e+30 | 16.7 / 16.7 / 16.8 | 0.11 / 0.11 | 0% | 149 | WASM (8 workers) |
| gpu | burning-ship | 1e+96 | 16.7 / 16.7 / 16.8 | 0.11 / 0.11 | 0% | 216 | WASM (8 workers) |
| cpu | mandelbrot | 1e+0 | 16.7 / 16.8 / 16.8 | 0.15 / 0.18 | 0% | 364 | WASM (8 workers) |
| cpu | mandelbrot | 1e+3 | 16.7 / 16.8 / 16.8 | 0.11 / 0.16 | 0% | 199 | WASM (8 workers) |
| cpu | mandelbrot | 1e+6 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 182 | WASM (8 workers) |
| cpu | mandelbrot | 1e+30 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 132 | WASM (8 workers) |
| cpu | mandelbrot | 1e+96 | 16.7 / 16.7 / 16.8 | 0.11 / 0.11 | 0% | 149 | WASM (8 workers) |
| cpu | julia | 1e+0 | 16.7 / 16.8 / 16.8 | 0.18 / 0.18 | 0% | 131 | WASM (8 workers) |
| cpu | julia | 1e+3 | 16.7 / 16.8 / 16.8 | 0.11 / 0.18 | 0% | 102 | WASM (8 workers) |
| cpu | julia | 1e+6 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 99 | WASM (8 workers) |
| cpu | julia | 1e+30 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 116 | WASM (8 workers) |
| cpu | julia | 1e+96 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 116 | WASM (8 workers) |
| cpu | burning-ship | 1e+0 | 16.7 / 16.8 / 16.8 | 0.18 / 0.18 | 0% | 90 | WASM (8 workers) |
| cpu | burning-ship | 1e+3 | 16.7 / 16.8 / 16.8 | 0.11 / 0.18 | 0% | 99 | WASM (8 workers) |
| cpu | burning-ship | 1e+6 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 99 | WASM (8 workers) |
| cpu | burning-ship | 1e+30 | 16.7 / 16.7 / 16.8 | 0.11 / 0.11 | 0% | 149 | WASM (8 workers) |
| cpu | burning-ship | 1e+96 | 16.7 / 16.8 / 16.8 | 0.11 / 0.11 | 0% | 199 | WASM (8 workers) |
