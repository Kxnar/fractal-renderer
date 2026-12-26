# How Deep Zoom Works in This Renderer

Standard 64-bit floating-point numbers stop resolving distinct pixels around `10^15×` magnification, and 32-bit GPU floats run out near `512×`. This renderer zooms nine fractals to `10^100×` across both GPU and CPU by combining a high-precision 448-fractional-bit reference orbit with perturbation arithmetic, rebasing, series/Jacobian prefixes, bilinear skip tables, an adaptive probe-based iteration limit, and band-limited shading.

---

## 1. Why direct floating point runs out

An IEEE-754 `float64` (`Number` in JavaScript) stores 53 bits of significand; near `|c| = 1`, one ULP is `2^-52 ≈ 2.22 × 10^-16`. On a 1000-pixel screen near `c = -0.744 + 0.132i`, adjacent pixels fall below half a ULP around span `10^-13` and collapse into flat blocks.

On the GPU, `float32` has 24 bits of significand (`2^-23 ≈ 1.19 × 10^-7`), so direct `float32` loses pixel precision near `512×`. Even for shallow views, direct `float32` accumulation (such as the shallow GPU Newton pass) is a visual approximation rather than a bit-exact match to direct high-precision arithmetic on sensitive boundary pixels.

---

## 2. Fixed-point reference orbit

Deep cameras store the viewport centre `(fx, fy)` in fixed-point with **448 fractional bits** (`448 × log10(2) ≈ 134.86` decimal digits):

- In JavaScript (`engine.js`, `engine-gpu.js`, `viewer.js`): signed `BigInt` scaled by `2^448`.
- In WebAssembly (`kernels/fp512.h`, `compute_deep_orbit`): signed 512-bit two's-complement integers stored as sixteen 32-bit limbs (64 integer/sign bits and 448 fractional bits).

At `10^100×` in Seahorse Valley (initial span `0.005`, 1000 px wide), pixel spacing is `~5 × 10^-106`, requiring ~350 fractional bits and leaving ~98 spare fractional bits below pixel spacing. That prevents adjacent camera coordinates from colliding at `10^100×`, though coordinate precision alone does not bound chaotic roundoff growth across arbitrarily long orbits.

The engine computes one high-precision reference orbit `Z_0, Z_1, …, Z_N` at the viewport anchor (plus a second critical orbit starting at `0` for Julia and Dendrite sets), then evaluates every pixel relative to that reference.

---

## 3. Perturbation, rebasing, and cancellation retries

Writing `c = C + δc` and `z_n = Z_n + δz_n` for `z_{n+1} = z_n^2 + c` subtracts out the large anchor terms:

```
δz_{n+1} = (2 Z_n + δz_n) δz_n + δc
```

A worked example: if `Z_1 = 0.25` and `δc = 10^-40`, direct `float64` rounds `C + δc` back to `C`, whereas perturbation gives `δz_1 = 10^-40` and `δz_2 = (2(0.25) + 10^-40)(10^-40) + 10^-40 = 1.5 × 10^-40`. (A near-cancelling step such as `2(-0.5)·δc + δc` still loses significance in finite floating point.)

For folded maps (`tricorn` conjugates `2xy → -2xy`; `burning-ship` folds `2xy → |2xy|`), `engine.js`, `engine-gpu.js`, and `kernels/perturbation.h` expand `d = 2(uy + vx + xy)` and fold relative to the sign of `p = 2uv` so small perturbations survive without catastrophic cancellation.

Whenever `|Z_m + δz|^2 < |δz|^2` or `m` reaches the end of the reference orbit, the pixel **rebases** to the critical orbit (`δz ← Z_m + δz`, `m ← 0`). On the CPU path, severe near-axis cancellations or norm collapses (`|z|^2 < 10^-20 |δz|^2`) are retried directly from the 448-bit camera coordinate plus pixel displacement (and exact real-axis exterior tips `−3 ≤ c < −2` use a local positive delta around `−2`) so analytical interiors like `[−2, 1/4]` do not falsely escape.

---

## 4. Series prefixes, return maps, and GPU float32 exponent scaling

To skip hundreds of shared initial steps safely across a deep viewport of radius `R`:

- **GPU (`engine-gpu.js`)**: builds a 12-term complex series prefix (or a 2×2 Jacobian with one-sided vertical derivatives across the real axis for Burning Ship) plus a power-of-two bilinear skip table with validity radii, reused conservatively across up to eight octaves of zoom. Because `float32` underflows below `2^-126` (far above `10^-100`), GPU pixels carry an explicit integer exponent whenever `|δz| < 2^-40` (`creep` / `advx`) and switch back to plain `float32` once perturbations grow into normal range.
- **CPU (`kernels/perturbation.h`)**: builds a bounded degree-6 complex series prefix and composes power-of-two linear return maps around repeated critical visits, cached per worker across strips of a frame. Local truncation bounds track the omitted nonlinear remainder, not floating-point roundoff along arbitrary chaotic orbits.

---

## 5. Adaptive iteration limit and band-limited shading

A fixed `100 + 18·log2(zoom)` iteration cap truncates escaping orbits on dense deep regions (previously painting 12.48% of pixels falsely black on average across the 66 truth scenes). Both GPU and CPU now probe a `32×18` grid (with cached exact surveys for opening views at common aspect ratios on GPU, and off-UI-thread worker surveys on CPU) and set:

```
limit = clamp(ceil_sqrt2(max(200, 4 * p99_escaped)), 200, 50000)
```

with hysteresis so neighbouring frames keep stable contrast.

To eliminate single-sample aliasing where escape counts vary rapidly across adjacent pixels, both the GPU shading pass (`engine-gpu.js`) and CPU WASM shading pass (`kernels/shading.h`) implement the shared contract in `test/shade-reference.cjs`: computing local count slope from 4-connected neighbours and fading each colour cosine harmonic by `exp(-slope * freq)` alongside smooth density darkening.

---

## 6. Worker pool and GPU fallback

- **GPU path (`engine-gpu.js` + `viewer.js`)**: prefers WebGPU compute (`@workgroup_size(64)`, writing smooth counts to an `rg32float` texture followed by a fragment shading pass) and falls back to WebGL2 fragment passes from the same translated shader source. Settled frames refine in bounded bands; motion frames adapt scale to hold 60 fps. Allocation, upload, framebuffer, fence, and device-loss faults reject the frame and fall back cleanly to CPU; hiding the tab or closing cancels GPU work and releases textures.
- **CPU path (`viewer.js` + `engine.js` + `kernels/`)**: runs without `SharedArrayBuffer` (working from static hosts and `file://`). Large frames survey on the primary worker and distribute interleaved horizontal strips dynamically across up to `min(8, hardwareConcurrency / 2)` WASM SIMD128 workers, reusing transferred `ArrayBuffer`s. Plain JS workers act as the final fallback (and run automatically on `file://` without triggering a failed WASM fetch).

---

## 7. Oracle and verification

The ground-truth corpus (`test/truth.json`) is generated independently of the renderer by `test/make-truth.cjs`:

```bash
node test/make-truth.cjs
```

`test/make-truth.cjs` evaluates 66 scenes (256 jittered points each = 16,896 samples) via direct fixed-point BigInt iteration up to 20,000 steps at 640, 768, and 1,024 fractional bits, marking each sample's sub-pixel stability (`stable`) and cross-precision convergence (`converged`). Two samples in opening Burning Ship (scene 6, samples 152 and 153) disagree across precisions and are excluded from all totals (`16,894` converged samples, `12,511` stable samples).

The test suites (`npm run test:unit`, `npm run test:browser`) verify:

- **All backends against `test/truth.json`**: JS, scalar WASM, 8-lane SIMD WASM (`test/unit.test.cjs`), and WebGPU + WebGL2 (`test/browser.test.cjs`, skipping only if a GPU API is unavailable in CI) must match all `12,511 / 12,511` stable samples across all 66 scenes within `0.05` smooth iterations.
- **Fixed-point carry & orbit tests**: 512-bit carry regression (`-2 + 2^-80`), 385 reference orbits, and clang-compiled static helper fuzzing (`u480_sqr`, `u480_mul`, `fp512_add`, `add_displacement`).
- **Newton basins**: direct 448-bit convergence checks from `10^4×` to `10^100×`, verifying poles and exhausted pixels remain untinted.
- **Real-axis rebasing invariants**: exact `[−2, 1/4]` interior and `c = i` checks at `2^-36` and `2^-300` spacing plus sub-ULP off-axis controls.
- **Rendered band-limited shading**: WASM `shade_counts_bl` verified within `1/255` of `test/shade-reference.cjs` across all five escape-time palettes.
- **GPU planner & recovery**: bounded interior prefixes, same-scale reanchor resets, cached opening survey checks, Barnsley Fern switch without `prepare()` loops, and failed WebGL texture allocation recovering cleanly on CPU.
- **Interactive invariants**: zero zoom-out black borders, monotonic zoom reversals, zero drag partial frames on phone viewports, `Shift+Arrow` pan, `Shift+Equal` (`+`) zoom, and zero page/console/fetch errors on `file://`.
