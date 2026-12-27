# Benchmark Results

All medians are reported with interquartile range (IQR = p75 − p25) or p10/p95 spread.

## Environment

- **Date (UTC):** 2026-12-27T03:17:34.213Z
- **Commit:** [`7595371`](https://github.com/Kxnar/fractal-renderer/commit/7595371fb155ac9227e926e5b77ff724bfe096c3) (`feat/engine-port`)
- **Machine:** AMD Ryzen 7 5700U with Radeon Graphics (16 logical cores, 15 GB RAM, Linux 7.3.7-arch1-1 (x64))
- **Load averages** (1, 5, 15 minutes) at start 1.43, 2.75, 4.12 and at end 2.09, 2.78, 4.06
- **Node:** v26.14.0
- **Browser:** Chromium 148.0.7778.96
- **GPU adapter (gpu mode):** amd rdna-2
- **Chromium launch** CHROME executable with Vulkan flags for interaction
- **Command:** `node bench/run.cjs --write-committed`

## 1. Single-thread CPU (320×180, 7 interleaved rounds)

Full frames in Node on five escape-time maps. At most 0.5% of pixels may differ by more than two RGB levels and at most 1% of full 12×12 blocks may differ by more than eight levels in a channel mean.

| Fractal | Zoom | JS median (ms) | JS IQR (ms) | WASM median (ms) | WASM IQR (ms) | Speedup |
|---|---:|---:|---:|---:|---:|---:|
| mandelbrot | 1.024e+3 | 25.30 | 0.31 | 8.06 | 0.07 | 3.14× |
| mandelbrot | 1e+6 | 40.78 | 0.88 | 10.40 | 0.06 | 3.92× |
| mandelbrot | 1e+100 | 28.15 | 1.32 | 7.99 | 0.04 | 3.52× |
| dendrite | 1.024e+3 | 17.74 | 1.61 | 6.82 | 0.10 | 2.60× |
| dendrite | 1e+6 | 24.13 | 0.21 | 9.32 | 0.18 | 2.59× |
| dendrite | 1e+100 | 28.46 | 0.55 | 8.05 | 0.07 | 3.54× |
| julia | 1.024e+3 | 16.23 | 0.44 | 4.93 | 0.03 | 3.29× |
| julia | 1e+6 | 23.15 | 0.16 | 8.79 | 0.08 | 2.63× |
| julia | 1e+100 | 27.72 | 0.21 | 7.78 | 0.08 | 3.56× |
| burning-ship | 1.024e+3 | 13.97 | 0.20 | 4.29 | 0.03 | 3.26× |
| burning-ship | 1e+6 | 17.45 | 0.62 | 4.78 | 0.04 | 3.65× |
| burning-ship | 1e+100 | 76.94 | 0.27 | 5.73 | 0.05 | 13.43× |
| tricorn | 1.024e+3 | 13.12 | 0.13 | 4.11 | 0.06 | 3.19× |
| tricorn | 1e+6 | 15.76 | 0.67 | 4.50 | 0.04 | 3.50× |
| tricorn | 1e+100 | 28.88 | 0.05 | 4.90 | 0.08 | 5.89× |

## 2. Worker Pool in Chromium (801×451, 5 interleaved rounds)

Dispatch through pixel assembly in Chromium comparing 1 WASM worker against at least 8 responding WASM workers with interleaved horizontal strips (identical SHA-256 output).

| Fractal | Zoom | 1 worker median (ms) | 1 worker IQR (ms) | 8 workers median (ms) | 8 workers IQR (ms) | Speedup |
|---|---:|---:|---:|---:|---:|---:|
| mandelbrot | 1.024e+3 | 48.7 | 0.6 | 10.5 | 1.6 | 4.64× |
| mandelbrot | 1e+100 | 47.1 | 0.8 | 13.2 | 0.2 | 3.57× |
| dendrite | 1.024e+3 | 39.9 | 0.1 | 8.4 | 0.9 | 4.75× |
| dendrite | 1e+100 | 48.5 | 0.5 | 11.8 | 0.5 | 4.11× |
| julia | 1.024e+3 | 29.7 | 0.4 | 6.5 | 0.1 | 4.57× |
| julia | 1e+100 | 46.6 | 0.8 | 10.8 | 0.5 | 4.31× |
| burning-ship | 1.024e+3 | 26.1 | 0.1 | 6.0 | 0.4 | 4.35× |
| burning-ship | 1e+100 | 32.1 | 0.2 | 8.9 | 0.5 | 3.61× |
| tricorn | 1.024e+3 | 25.8 | 0.3 | 6.1 | 0.3 | 4.23× |
| tricorn | 1e+100 | 30.7 | 0.1 | 7.1 | 0.2 | 4.32× |

## 3. Interactive Zoom (1920×1080, dpr 1, 60 wheel frames/depth)

`dt` measures animation callback intervals. `detail` counts source texels per CSS pixel. `exact` measures how often the last draw rectangle matched the viewport. It says nothing about numerical accuracy. `settle` runs from the last sampled frame to viewer settlement, including the debounce. GPU presentation can finish later.

| Mode | Fractal | Start zoom | dt p50 / p95 / max (ms) | detail p10 / p50 | Exact | Settle (ms) | Zoom backends | Settled backend |
|---|---|---:|---:|---:|---:|---:|---|---|
| gpu | mandelbrot | 1e+0 | 16.7 / 16.8 / 16.8 | 0.75 / 1.00 | 100% | 65 | WebGPU (60) | WebGPU |
| gpu | mandelbrot | 1e+3 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 100% | 65 | WebGPU (60) | WebGPU |
| gpu | mandelbrot | 1e+6 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 100% | 63 | WebGPU (60) | WebGPU |
| gpu | mandelbrot | 1e+30 | 16.7 / 16.8 / 16.8 | 1.00 / 1.00 | 100% | 63 | WebGPU (60) | WebGPU |
| gpu | mandelbrot | 1e+96 | 16.7 / 16.8 / 16.8 | 1.00 / 1.00 | 100% | 63 | WebGPU (60) | WebGPU |
| gpu | julia | 1e+0 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 100% | 64 | WebGPU (60) | WebGPU |
| gpu | julia | 1e+3 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 100% | 64 | WebGPU (60) | WebGPU |
| gpu | julia | 1e+6 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 100% | 64 | WebGPU (60) | WebGPU |
| gpu | julia | 1e+30 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 100% | 64 | WebGPU (60) | WebGPU |
| gpu | julia | 1e+96 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 100% | 64 | WebGPU (60) | WebGPU |
| gpu | burning-ship | 1e+0 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 98% | 64 | WebGPU (60) | WebGPU |
| gpu | burning-ship | 1e+3 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 100% | 64 | WebGPU (60) | WebGPU |
| gpu | burning-ship | 1e+6 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 100% | 65 | WebGPU (60) | WebGPU |
| gpu | burning-ship | 1e+30 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 100% | 65 | WebGPU (60) | WebGPU |
| gpu | burning-ship | 1e+96 | 16.7 / 16.7 / 16.8 | 1.00 / 1.00 | 100% | 64 | WebGPU (60) | WebGPU |
| cpu | mandelbrot | 1e+0 | 16.7 / 16.7 / 16.8 | 0.13 / 0.18 | 2% | 199 | WASM (8 workers) (13), WASM worker (47) | WASM (8 workers) |
| cpu | mandelbrot | 1e+3 | 16.7 / 16.7 / 16.8 | 0.11 / 0.12 | 0% | 149 | WASM (8 workers) (13), WASM worker (47) | WASM (8 workers) |
| cpu | mandelbrot | 1e+6 | 16.7 / 16.8 / 16.8 | 0.10 / 0.11 | 0% | 166 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | mandelbrot | 1e+30 | 16.7 / 16.7 / 16.8 | 0.10 / 0.11 | 0% | 116 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | mandelbrot | 1e+96 | 16.7 / 16.7 / 16.8 | 0.10 / 0.11 | 0% | 133 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | julia | 1e+0 | 16.7 / 16.8 / 16.8 | 0.18 / 0.18 | 0% | 149 | WASM (8 workers) (13), WASM worker (47) | WASM (8 workers) |
| cpu | julia | 1e+3 | 16.7 / 16.7 / 16.8 | 0.11 / 0.13 | 0% | 117 | WASM (8 workers) (13), WASM worker (47) | WASM (8 workers) |
| cpu | julia | 1e+6 | 16.7 / 16.7 / 16.8 | 0.10 / 0.11 | 0% | 133 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | julia | 1e+30 | 16.7 / 16.8 / 16.8 | 0.10 / 0.11 | 0% | 116 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | julia | 1e+96 | 16.7 / 16.7 / 16.8 | 0.10 / 0.11 | 0% | 132 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | burning-ship | 1e+0 | 16.7 / 16.8 / 16.8 | 0.18 / 0.18 | 0% | 100 | WASM (8 workers) (13), WASM worker (47) | WASM (8 workers) |
| cpu | burning-ship | 1e+3 | 16.7 / 16.8 / 16.8 | 0.11 / 0.13 | 0% | 99 | WASM (8 workers) (13), WASM worker (47) | WASM (8 workers) |
| cpu | burning-ship | 1e+6 | 16.7 / 16.7 / 16.8 | 0.10 / 0.11 | 0% | 99 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | burning-ship | 1e+30 | 16.7 / 16.7 / 16.8 | 0.10 / 0.11 | 0% | 100 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | burning-ship | 1e+96 | 16.7 / 16.7 / 16.8 | 0.10 / 0.11 | 0% | 98 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
