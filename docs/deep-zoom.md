# Following a pixel to 10¹⁰⁰×

## Where the digits go

The Seahorse Valley preset starts with a span of 0.005. At 10¹⁰⁰× on a 1,000-pixel short edge, the distance between samples is about 5 × 10⁻¹⁰⁶. Around −0.744, two consecutive JavaScript numbers are roughly 10⁻¹⁶ apart. Adding a pixel to the centre gives the centre back.

[The viewer](../viewer.js) switches to fixed-point centres above 100,000× for the escape maps and Newton, and above 12× for the geometric fractals. A coordinate is an integer divided by 2⁴⁴⁸. That leaves about 98 bits below the pixel spacing in the example. The zoom factor and pixel offsets still use floating point. Saving a link serialises enough decimal places to recover both centre integers exactly.

JavaScript uses BigInt. [The WASM code](../kernels/fp512.h) uses sixteen 32-bit limbs, including 448 fractional bits. A carry dropped while squaring can corrupt the reference for much of the image. The regression suite exercises a centre of −2 + 2⁻⁸⁰, long runs of set bits, and 385 orbits against BigInt.

## One orbit, many offsets

For the Mandelbrot set, choose a centre C and compute its high-precision reference orbit Z. A nearby pixel uses c = C + δc and z = Z + δz. Subtracting the two quadratic recurrences gives an exact algebraic identity.

```
δz[n+1] = (2 Z[n] + δz[n]) δz[n] + δc
```

For C = ¼ and δc = 10⁻⁴⁰, the first offset is 10⁻⁴⁰. The second is about 1.5 × 10⁻⁴⁰. Both fit in a double even though adding either to the centre would lose it. Julia and Dendrite start with a pixel offset and hold c fixed. Tricorn conjugates the square. Burning Ship tracks the change across the absolute-value fold, where a derivative from the wrong side would give the wrong sign.

When the reconstructed orbit is closer to zero than to its reference, the renderer can restart the offset from zero. Julia and Dendrite need a separate reference orbit starting at zero. Each CPU worker maintains its own references. Rebasing cannot recover digits already lost to cancellation. The CPU retries suspect cancellations in fixed point and handles the real exterior near −2 with a local offset. The tests include real-axis interiors, nearby off-axis controls and the exact Mandelbrot orbit at c = i.

## Skipping work and choosing a limit

[WASM](../kernels/perturbation.h) can skip a common prefix using a degree-six series. [The GPU planner](../engine-gpu.js) builds up to twelve terms in JavaScript. For folded maps it uses real matrices and checks the fold. Linear maps over powers of two let a pixel jump ahead while its offset lies inside the map's validity radius. Local error estimates for omitted terms cannot bound accumulated rounding over an arbitrary orbit. GPU shaders carry small offsets with a separate exponent to reach below float32 range.

A 32×18 survey estimates how long the escaping points need. The target is four times their 99th percentile, with a minimum of 200. Round up to a power of √2, then to an integer, and cap at 50,000. A previous limit between the new value and twice that value can be reused. The GPU can spread the survey over previews and has cached surveys for common opening views.

The colour pass uses the mean absolute count difference to available horizontal and vertical neighbours, capped at 40 per neighbour. It attenuates each palette wave by `exp(−0.175 × (slope × frequency)²)`. This reduces aliasing on fine filaments. Computing and reading neighbouring counts adds CPU work even when pixels escape quickly. [The reference implementation](../test/shade-reference.cjs) specifies the palette and limit rules.

Enlarging a small CPU preview increases the spacing between its samples. The viewer scales the density fade by the relative resolution raised to 0.65, with a floor of 0.14. Palette waves still use the original slope. When a cached tree is projected, the gain follows the square root of the relative branch sampling density. Neither correction is applied to the final full-resolution render.

## Which code draws a frame

WebGPU computes escape counts into an RG32Float texture and shades them in a second pass. WebGL2 uses fragment shaders. Motion can reduce source resolution. Once input stops, the viewer finishes the survey and draws in bands. A failed WebGL allocation is tested by injecting an invalid texture size and checking that a CPU frame appears.

The CPU can distribute interleaved strips to up to eight WASM SIMD workers via transferable buffers. It also runs with a single worker or plain JavaScript. Opening from disk skips the WASM fetch. Tree runs in JavaScript, and deep Fern and Sierpiński share JavaScript traversal across CPU modes.

Newton solves z³ = 1 separately. The shallow GPU shader requires both a zoom of at most 512× and enough float32 spacing. Other views go to the CPU. A pole or an exhausted iteration budget leaves the pixel untinted. Tests compare CPU basin colours to direct 448-bit iteration and check the pole, a timeout and a known root on each available GPU API.

## What the accuracy test measures

[The oracle](../test/make-truth.cjs) imports fixtures and iterates each point directly with BigInt. It uses no renderer code, perturbation, series or skip table. The shared conventions are the 448-bit input grid, binary64 Julia constants and sample offsets, a squared escape radius of 256 and the smoothing formula. Fixture decimals are truncated onto the grid. The viewer rounds input decimals.

Run `node test/make-truth.cjs` to regenerate [the corpus](../test/truth.json). Each of 66 views has 256 jittered points. The file stores the first escape iteration and the smoothed count at 640 fractional bits. A −1 means no escape through 20,000 steps. This finite horizon cannot prove membership.

* **Convergence** requires the smoothed result to agree to six decimal places at 640, 768 and 1,024 fractional bits. Burning Ship scene 6, samples 152 and 153 (zero-based), failed. Both are excluded from all scores.
* **Stability** also requires that shifting by 1/20 of a 1080p pixel in each of four axial directions preserves non-escape or changes the count by less than 0.05. This leaves 12,511 stable points out of 16,894 converged ones.
* **Agreement** requires the same non-escape classification or a smooth count within 0.05. The unit tests use the production CPU survey and point evaluators. They separately recheck one raw escape iteration per scene at 768 bits. The GPU tests inject sample coordinates and encode counts in RGB at 1/256-step resolution. They require the requested API on the actual canvas. An unavailable API can be skipped.

On the recorded Linux run, JS, scalar and vectorised WASM, WebGPU and WebGL2 each matched all 12,511 stable points. Across all converged points, JS matched 16,679, scalar WASM 16,545, WebGPU 15,556 and WebGL2 15,555. These figures describe sampled escape counts. Sensitive boundary pixels can differ, especially with float32. Separate tests compare WASM shading to the colour reference within one RGB level per channel and compare serial and shuffled strip output byte for byte.

## Measuring the cost of colour

The opening Julia and Dendrite comparison used single-threaded Node 26.14.0 and the WASM binaries at `d57b80f` and `a022566` on the [benchmark machine](../bench/results.md). Both rendered 640×360 full frames centred on zero at 1×. The benchmark computed each survey once before timing, supplied its limit to the current engine and replaced the old zoom-based loop bound with the same limit plus two steps to match the current shallow kernel. The limits were 725 for Julia and 2,048 for Dendrite.

After four warm-ups, 15 rounds alternated which engine ran first. The one-minute load was 22.45 at both ends of this locked run. Julia went from 22.06 ms (IQR 0.68) to 39.45 ms (IQR 2.93). Dendrite went from 33.99 ms (IQR 9.26) to 52.15 ms (IQR 12.11). These are whole-frame medians. The kernels also changed their interior tests, so the comparison cannot isolate the cost of shading alone.
