# How Deep Zoom Works in This Renderer

Standard 64-bit floating-point numbers stop resolving distinct pixels around `10^15×` magnification. This renderer zooms to `10^100×` in the browser by combining a single high-precision reference orbit per worker with double-precision perturbation arithmetic, rebasing, a linear prefix skip, and interleaved WebAssembly SIMD128 worker strips.

---

## 1. Why doubles run out near `10^15×`

An IEEE-754 `float64` (`Number` in JavaScript) stores 53 bits of significand. Near `|c| = 1`, the gap between two adjacent representable numbers (one ULP) is:

```
2^-52 ≈ 2.22 × 10^-16
```

Suppose you view a Mandelbrot region centred near `c = -0.744 + 0.132i` on a 1000-pixel-wide screen:

- At span `10^-10` (`zoom ≈ 5 × 10^7` from Seahorse Valley's initial `0.005` span), adjacent pixels are `10^-13` apart — about 450 ULPs. Everything is sharp.
- At span `10^-13`, adjacent pixels are `10^-16` apart — **less than half a ULP**. Neighbouring pixels round to the exact same `float64`, producing flat rectangular blocks.

The same limit hits much earlier on the GPU in `float32` (24 bits of significand, ULP near `1` is `2^-23 ≈ 1.19 × 10^-7`). On a 1000-pixel screen, `float32` starts losing sub-pixel precision around span `10^-4`. That is why the current `engine-gpu.js` stops rendering once `zoom > 512` or once the pixel step falls below `8` float32 ULPs (`max(1, |cx|, |cy|) × 2^-20`). Even below that ceiling, direct `float32` iteration accumulates rounding error across iterations, so the shallow GPU path is a visual approximation rather than a bit-exact match to the 640-bit oracle on sensitive boundary pixels.

---

## 2. Fixed-point reference orbit

Once the viewer passes `100,000×` (or `12×` for the geometry fractals), it stores the camera centre `(fx, fy)` in fixed-point with **448 fractional bits**:

- In JavaScript (`engine.js`, `viewer.js`): signed `BigInt` scaled by `2^448`.
- In WebAssembly (`kernels/kernels.c`, `compute_deep_orbit`): signed 512-bit two's-complement integers stored as sixteen 32-bit limbs (`16 × 32 = 512` bits: 64 integer/sign bits and 448 fractional bits).

How much coordinate resolution does 448 fractional bits give?

```
448 × log10(2) ≈ 134.86 decimal digits
```

At maximum zoom (`10^100×`) in Seahorse Valley (initial span `0.005`, 1000 px wide), the pixel spacing is roughly `5 × 10^-106`, which requires about `350` fractional bits (`-log2(5e-106) ≈ 349.8`), leaving roughly **98 spare fractional bits** below the pixel spacing. That headroom prevents adjacent camera coordinates from colliding at `10^100×`, though fixed-point precision alone cannot bound chaotic roundoff growth across arbitrarily long orbits.

Each CPU worker computes a high-precision reference orbit `Z_0, Z_1, …, Z_N` at the centre of the viewport (plus a second zero orbit for Julia and Dendrite sets) and converts those points to `Float64Array` pairs. Every pixel in the worker's strips then uses `float64` arithmetic relative to that reference orbit.

---

## 3. Perturbation

Write a pixel's coordinate as `c = C + δc`, where `C` is the fixed-point camera centre and `δc` is the pixel's small offset from the centre (computed directly in `float64` as `(x - w/2) * unit`). Write the pixel's orbit as `z_n = Z_n + δz_n`.

For the Mandelbrot recurrence `z_{n+1} = z_n^2 + c`, subtract the reference recurrence `Z_{n+1} = Z_n^2 + C`:

```
δz_{n+1} = (Z_n + δz_n)^2 + (C + δc) − (Z_n^2 + C)
         = 2 Z_n δz_n + δz_n^2 + δc
         = (2 Z_n + δz_n) δz_n + δc
```

A small worked example:

- Suppose `C = -0.744213…`, `Z_1 = 0.25`, and `δc = 10^-40`.
- In direct `float64`, `C + δc` rounds back to `C` because `10^-40` is 24 orders of magnitude below `float64` ULP near `0.74`.
- In perturbation, `δz_0 = 0`, `δz_1 = 10^-40`, and `δz_2 = (2(0.25) + 10^-40)(10^-40) + 10^-40 = 1.5 × 10^-40` (with the `10^-80` quadratic term negligible next to `10^-40`, whereas a near-cancelling step like `2(-0.5)·δc + δc` still loses significance in `float64`). Because `float64` has an 11-bit exponent reaching down to `~2.2 × 10^-308`, `δz_n` retains its 53-bit significand at `10^-100` whenever the linear term does not cancel.

For Julia and Dendrite sets, `c` is fixed (`δc = 0`) and the pixel starts at `δz_0 = δp`.

For folded maps (`tricorn` conjugates `2xy → -2xy`; `burning-ship` folds `2xy → |2xy|`), subtracting `|2uv|` from `|2(u+x)(v+y)|` naively would cancel when `|x|, |y| ≪ |u|, |v|`. Instead, `engine.js` and `kernels/kernels.c` expand `d = 2(uy + vx + xy)` and fold relative to the sign of `p = 2uv`:

- If `p ≥ 0`: the delta is `d` when `p + d ≥ 0`, and `-2p - d` when the pixel crosses the fold (`p + d < 0`).
- If `p < 0`: the delta is `-d` when `p + d ≤ 0`, and `2p + d` when it crosses the fold.

---

## 4. Rebasing

Perturbation loses accuracy whenever `Z_m + δz` becomes much smaller than `δz` itself — for example, when the reference orbit passes near `0` or when the reference escapes before the pixel does. Subtracting two nearly equal large numbers leaves only rounding noise (the classic perturbation "glitch").

After each step `m → m + 1`, the evaluator computes the full pixel position `u = Z_m.re + δz.re`, `v = Z_m.im + δz.im`, and its squared magnitude `r = u^2 + v^2`:

1. If `r ≥ 256`, the pixel has escaped; return the smooth escape count `n + 1 − log2(0.5 · ln(r))`.
2. Otherwise, if `r < |δz|^2` or `m === ref.last`, **rebase**: set `δz ← (u, v)` and reset `m ← 0` against the orbit of `0`.

A small worked example:

- Suppose `Z_m = 0.001 + 0i` and `δz = -0.0009 + 0i`.
- The true pixel iterate is `z = Z_m + δz = 0.0001 + 0i`, so `|z|^2 = 10^-8`, while `|δz|^2 = 8.1 × 10^-7`.
- Because `|z|^2 < |δz|^2`, the evaluator sets `δz = 0.0001 + 0i` and `m = 0`. Since `Z_0 = 0`, `z = Z_0 + δz` resets the reference index to the critical orbit.

For Mandelbrot, Burning Ship, and Tricorn, the reference orbit already starts at `Z_0 = 0`, so rebasing reuses the same orbit array. For Julia and Dendrite, the centre orbit starts at `Z_0 = (fx, fy) ≠ 0`, so the engine precomputes a second orbit starting at `0` specifically as the rebase target.

---

## 5. Linear prefix

At deep zoom, `|δz_n|` stays tiny relative to `|Z_n|` for the first tens or hundreds of iterations. During that prefix, the quadratic term `δz_n^2` is negligible compared to `2 Z_n δz_n`, so the perturbation map is approximated by a first-order linear map across the viewport:

- For Mandelbrot, Julia, and Dendrite: `δz_k ≈ A_k · δp`, where `A_k` is a single complex derivative updated by `A_{k+1} = 2 Z_k A_k + (1 or 0)`.
- For Burning Ship and Tricorn: a real `2×2` Jacobian matrix handles the reflection/conjugation.

Before rendering pixels, the engine advances `start` one step at a time while bounding the omitted nonlinear remainder over the viewport radius `R = hypot(w, h) · unit / 2`:

```
delta = |A| · R + error
error_next = 2 |Z_k| · error + delta^2
```

(This tracks truncation error of the nonlinear term, not floating-point roundoff.) The prefix stops immediately before any of these guard conditions could fail:

- `|Z_k| + delta ≥ 16` (a pixel in the viewport could escape during the skipped prefix),
- `delta > |Z_k| · 10^-16` (the perturbation is no longer tiny compared to `|Z_k|`),
- `error_next > 10^-11 · |A_next| · R` (accumulated nonlinear remainder approaches tolerance),
- for Burning Ship, `delta ≥ min(|u|, |v|)` (any pixel in the viewport could cross a fold axis, where a single derivative no longer applies).

---

## 6. Worker strips and deterministic grain

When rendering on CPU workers, the viewer avoids `SharedArrayBuffer` (which requires COOP/COEP headers and does not work from `file://`). Instead, `viewer.js` splits the frame into narrow horizontal strips (`6` rows high for deep zoom, `8` rows for shallow) and assigns them round-robin across up to `min(8, hardwareConcurrency / 2)` Web Workers.

Why interleaved narrow strips instead of one contiguous block per worker?

- Interior pixels (which hit the maximum iteration cap) cluster near the middle of the viewport. With contiguous blocks, one worker gets the heavy centre while edge workers finish in milliseconds and sit idle.
- Interleaving 6-row strips distributes interior and exterior rows evenly across every worker in a single `postMessage` round trip, while reusing transferred `ArrayBuffer`s from a small pool to avoid reallocations.

To make striped output match serial raster rendering **byte-for-byte**, each pixel's background grain uses a 32-bit Xorshift generator (`x ^= x << 13; x ^= x >>> 17; x ^= x << 5`). Because Xorshift32 is a linear operator over `GF(2)^32`, advancing the state by `k` pixels is a matrix-vector product computable in `O(log k)` via precomputed powers of two (`advanceSeed` in `viewer.js`). Each strip receives the exact seed that a serial scan would have reached at that row.

---

## 7. Oracle and test coverage

The reference truth corpus (`test/truth.json`) is generated independently of the renderer by `test/make-truth.cjs`:

```bash
node test/make-truth.cjs
```

`test/make-truth.cjs` evaluates 66 scenes (256 jittered points per scene = 16,896 samples) using direct 640-bit fixed-point BigInt iteration up to 20,000 steps with no perturbation, no skipping, and no floating point until the bailout test. Each sample carries a `stable` flag (`1` when nudging the point by `1/20` of a 1080p pixel axially changes the escape count by `< 0.05`).

The test suites (`npm run test:unit` and `npm run test:browser`) verify:

- **Kernel parity on listed scenes (`test/unit.test.cjs`)**: WASM SIMD128 kernels match the JS fallback byte-for-byte on the unit test scenes (`1×` to `10^100×`, odd dimensions, preview/full, and interleaved strip assembly).
- **Fixed-point orbit parity (`test/unit.test.cjs`)**: `compute_deep_orbit` matches 448-bit JS `BigInt` iteration on the listed orbits.
- **High-precision truth check (`test/unit.test.cjs`)**: Evaluates the 66 scenes in `test/truth.json` at strict `0.05` smooth-iteration tolerance on stable samples (currently 52/66 pass and 14 iteration-cap scenes are tracked explicitly until the adaptive limit is ported).
- **View-link fidelity (`test/unit.test.cjs`)**: URL fragments round-trip shallow IEEE-754 doubles and 448-bit deep coordinates bit-for-bit across all nine fractals and curated presets.
- **Browser invariants (`test/browser.test.cjs`)**: Clean startup across WebGPU, WebGL2, WASM workers, plain JS fallback, and `file://` (asserting zero page, console, and failed-request errors); zero black borders on zoom-out; monotonic exact scale across rapid zoom reversals; zero partial frames while touch-dragging on a phone viewport; `Shift+Arrow` panning and `Shift+Equal` (`+`) zooming; and responsive phone layout in dark and light themes.
