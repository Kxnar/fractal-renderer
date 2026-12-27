# Benchmark Results

All medians are reported with interquartile range (IQR = p75 − p25) or p10/p95 spread.

## Environment

- **Date (UTC):** 2026-12-27T02:24:37.014Z
- **Commit:** `a022566` (`feat/engine-port`)
- **Machine:** AMD Ryzen 7 5700U with Radeon Graphics (16 logical cores, 15 GB RAM, Linux 7.3.7-arch1-1 (x64))
- **Load averages** (1, 5, 15 minutes) at start 22.01, 14.19, 6.33 and at end 23.44, 16.16, 7.54
- **Node:** v26.14.0
- **Browser:** Chromium 148.0.7778.96
- **GPU adapter (gpu mode):** amd rdna-2
- **Chromium launch** CHROME executable with Vulkan flags for interaction
- **Command:** `node bench/run.cjs --write-committed`

## 1. Single-thread CPU (320×180, 7 interleaved rounds)

Full frames in Node on five escape-time maps. At most 0.5% of pixels may differ by more than two RGB levels and at most 1% of full 12×12 blocks may differ by more than eight levels in a channel mean.

| Fractal | Zoom | JS median (ms) | JS IQR (ms) | WASM median (ms) | WASM IQR (ms) | Speedup |
|---|---:|---:|---:|---:|---:|---:|
| mandelbrot | 1.024e+3 | 44.96 | 0.21 | 13.73 | 0.92 | 3.27× |
| mandelbrot | 1e+6 | 81.22 | 22.48 | 18.79 | 4.27 | 4.32× |
| mandelbrot | 1e+100 | 61.27 | 18.01 | 14.28 | 2.16 | 4.29× |
| dendrite | 1.024e+3 | 32.42 | 1.88 | 11.19 | 0.65 | 2.90× |
| dendrite | 1e+6 | 49.78 | 9.53 | 15.70 | 1.57 | 3.17× |
| dendrite | 1e+100 | 65.14 | 3.20 | 18.06 | 4.87 | 3.61× |
| julia | 1.024e+3 | 33.90 | 1.64 | 9.64 | 0.14 | 3.52× |
| julia | 1e+6 | 51.76 | 2.04 | 17.56 | 0.49 | 2.95× |
| julia | 1e+100 | 61.53 | 1.11 | 14.81 | 0.38 | 4.15× |
| burning-ship | 1.024e+3 | 26.04 | 5.88 | 7.00 | 0.47 | 3.72× |
| burning-ship | 1e+6 | 24.61 | 1.68 | 7.04 | 0.13 | 3.50× |
| burning-ship | 1e+100 | 131.38 | 36.26 | 10.83 | 3.39 | 12.13× |
| tricorn | 1.024e+3 | 21.75 | 1.17 | 6.80 | 0.46 | 3.20× |
| tricorn | 1e+6 | 26.94 | 1.56 | 7.55 | 0.76 | 3.57× |
| tricorn | 1e+100 | 47.76 | 2.02 | 8.14 | 0.54 | 5.87× |

## 2. Worker Pool in Chromium (801×451, 5 interleaved rounds)

Dispatch through pixel assembly in Chromium comparing 1 WASM worker against at least 8 responding WASM workers with interleaved horizontal strips (identical SHA-256 output).

| Fractal | Zoom | 1 worker median (ms) | 1 worker IQR (ms) | 8 workers median (ms) | 8 workers IQR (ms) | Speedup |
|---|---:|---:|---:|---:|---:|---:|
| mandelbrot | 1.024e+3 | 68.8 | 2.9 | 14.3 | 1.2 | 4.81× |
| mandelbrot | 1e+100 | 77.4 | 9.3 | 23.1 | 9.9 | 3.35× |
| dendrite | 1.024e+3 | 61.8 | 4.2 | 19.9 | 7.6 | 3.11× |
| dendrite | 1e+100 | 86.7 | 1.5 | 17.9 | 1.2 | 4.84× |
| julia | 1.024e+3 | 42.8 | 1.6 | 10.2 | 0.6 | 4.20× |
| julia | 1e+100 | 72.3 | 14.4 | 18.3 | 1.4 | 3.95× |
| burning-ship | 1.024e+3 | 43.9 | 1.3 | 12.9 | 2.3 | 3.40× |
| burning-ship | 1e+100 | 61.7 | 18.5 | 15.0 | 5.5 | 4.11× |
| tricorn | 1.024e+3 | 45.0 | 9.3 | 24.7 | 22.2 | 1.82× |
| tricorn | 1e+100 | 46.6 | 23.8 | 13.2 | 1.0 | 3.53× |

## 3. Interactive Zoom (1920×1080, dpr 1, 60 wheel frames/depth)

`dt` measures animation callback intervals. `detail` counts source texels per CSS pixel. `exact` measures how often the last draw rectangle matched the viewport. It says nothing about numerical accuracy. `settle` runs from the last sampled frame to viewer settlement, including the debounce. GPU presentation can finish later.

| Mode | Fractal | Start zoom | dt p50 / p95 / max (ms) | detail p10 / p50 | Exact | Settle (ms) | Zoom backends | Settled backend |
|---|---|---:|---:|---:|---:|---:|---|---|
| gpu | mandelbrot | 1e+0 | 33.3 / 83.3 / 349.9 | 0.11 / 0.13 | 75% | 289 | WebGPU (60) | WebGPU |
| gpu | mandelbrot | 1e+3 | 16.7 / 33.4 / 66.7 | 0.13 / 0.13 | 90% | 324 | WebGPU (60) | WebGPU |
| gpu | mandelbrot | 1e+6 | 16.7 / 49.9 / 66.6 | 0.11 / 0.13 | 70% | 156 | WebGPU (60) | WebGPU |
| gpu | mandelbrot | 1e+30 | 16.7 / 33.4 / 50.0 | 0.13 / 0.13 | 85% | 97 | WebGPU (60) | WebGPU |
| gpu | mandelbrot | 1e+96 | 16.7 / 16.8 / 33.4 | 0.31 / 0.31 | 95% | 94 | WebGPU (60) | WebGPU |
| gpu | julia | 1e+0 | 16.7 / 16.7 / 33.3 | 0.25 / 0.38 | 92% | 98 | WebGPU (60) | WebGPU |
| gpu | julia | 1e+3 | 16.7 / 16.7 / 50.0 | 0.31 / 0.38 | 98% | 80 | WebGPU (60) | WebGPU |
| gpu | julia | 1e+6 | 16.7 / 16.7 / 50.0 | 0.25 / 0.31 | 95% | 136 | WebGPU (60) | WebGPU |
| gpu | julia | 1e+30 | 16.7 / 66.6 / 83.3 | 0.13 / 0.13 | 95% | 137 | WebGPU (60) | WebGPU |
| gpu | julia | 1e+96 | 16.7 / 33.4 / 50.1 | 0.13 / 0.13 | 92% | 123 | WebGPU (60) | WebGPU |
| gpu | burning-ship | 1e+0 | 16.7 / 33.3 / 100.0 | 0.31 / 0.44 | 93% | 117 | WebGPU (60) | WebGPU |
| gpu | burning-ship | 1e+3 | 16.7 / 33.4 / 50.0 | 0.13 / 0.19 | 98% | 136 | WebGPU (60) | WebGPU |
| gpu | burning-ship | 1e+6 | 16.7 / 33.4 / 50.1 | 0.13 / 0.19 | 97% | 97 | WebGPU (60) | WebGPU |
| gpu | burning-ship | 1e+30 | 16.7 / 16.8 / 33.3 | 0.38 / 0.43 | 93% | 98 | WebGPU (60) | WebGPU |
| gpu | burning-ship | 1e+96 | 16.7 / 16.8 / 16.8 | 0.38 / 0.50 | 97% | 128 | WebGPU (60) | WebGPU |
| cpu | mandelbrot | 1e+0 | 16.7 / 16.8 / 50.0 | 0.10 / 0.14 | 0% | 269 | WASM (8 workers) (14), WASM worker (46) | WASM (8 workers) |
| cpu | mandelbrot | 1e+3 | 16.7 / 16.7 / 16.8 | 0.11 / 0.13 | 0% | 248 | WASM (8 workers) (13), WASM worker (47) | WASM (8 workers) |
| cpu | mandelbrot | 1e+6 | 16.7 / 16.7 / 16.7 | 0.09 / 0.11 | 0% | 330 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | mandelbrot | 1e+30 | 16.7 / 16.7 / 16.8 | 0.09 / 0.11 | 0% | 248 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | mandelbrot | 1e+96 | 16.7 / 16.7 / 16.7 | 0.08 / 0.11 | 0% | 239 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | julia | 1e+0 | 16.7 / 16.7 / 16.8 | 0.16 / 0.18 | 0% | 211 | WASM (8 workers) (13), WASM worker (47) | WASM (8 workers) |
| cpu | julia | 1e+3 | 16.7 / 16.8 / 66.7 | 0.09 / 0.13 | 0% | 302 | WASM (8 workers) (13), WASM worker (47) | WASM (8 workers) |
| cpu | julia | 1e+6 | 16.7 / 33.4 / 50.0 | 0.08 / 0.11 | 0% | 288 | WASM (8 workers) (18), WASM worker (42) | WASM (8 workers) |
| cpu | julia | 1e+30 | 16.7 / 33.3 / 66.7 | 0.08 / 0.11 | 0% | 401 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | julia | 1e+96 | 16.7 / 33.4 / 50.0 | 0.07 / 0.11 | 0% | 212 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | burning-ship | 1e+0 | 16.7 / 16.7 / 16.8 | 0.18 / 0.18 | 0% | 226 | WASM (8 workers) (13), WASM worker (47) | WASM (8 workers) |
| cpu | burning-ship | 1e+3 | 16.7 / 16.8 / 16.8 | 0.11 / 0.13 | 0% | 173 | WASM (8 workers) (13), WASM worker (47) | WASM (8 workers) |
| cpu | burning-ship | 1e+6 | 16.7 / 16.7 / 16.8 | 0.09 / 0.11 | 0% | 200 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | burning-ship | 1e+30 | 16.7 / 33.3 / 66.7 | 0.09 / 0.11 | 2% | 167 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
| cpu | burning-ship | 1e+96 | 16.7 / 16.8 / 33.4 | 0.08 / 0.11 | 0% | 324 | WASM (8 workers) (17), WASM worker (43) | WASM (8 workers) |
