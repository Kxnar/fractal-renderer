# Following a pixel to 10¹⁰⁰×

## The dive

[Open a dive](https://kxnar.github.io/fractal-renderer/#dive=period-148) and press **Play**, or click **Dive** in the viewer. Choose the Period-148 minibrot, the shorter Period-60 route or the Seahorse Valley spiral. The slider moves through equal ratios of magnification. **Link** shares the route, which always opens paused. Drag, pinch or scroll to take control, then use **Link** to share that exact view. With reduced motion or without a GPU, **Next** and **Back** move between stills.

The dive starts with a span of 3.4 on the short edge so the Mandelbrot set fits. Its scale reads 1× there. Ordinary Mandelbrot links use the much narrower Seahorse Valley opening (span 0.005) as 1×. The two readouts differ by a factor of 680. The final centre and span are the same as the preset.

### When two pixels become one number

For a frame of width W and height H, the horizontal distance between adjacent samples is `step = span / min(W, H)`. The viewer uses the canvas backing dimensions, including the device pixel ratio and resolution cap. It shows the note when adding or subtracting that distance at the centre's real coordinate produces the centre again in binary64 arithmetic. This checks the neighbours directly, including halfway rounding and unequal gaps at powers of two.

Near the minibrot the real coordinate is about −0.744. Adjacent binary64 numbers there are 2⁻⁵³ apart. Below half that spacing a one-pixel move rounds away. Increasing the number of pixels on the short edge brings that point closer. The renderer already uses fixed-point centres by then. [The unit test](../test/unit.test.cjs) checks both sides of the boundary.

### How the camera waits

The GPU draws overlapping views ahead of the camera. Each refresh projects the two surrounding frames to the same scale and blends them. The camera cannot leave that interval until another frame is ready. A late frame slows the dive without skipping scenery. Motion uses a bounded preview resolution and iteration budget. Stopping restores the usual survey and refinement. Landing discards the journey's cached orbit so the destination starts like a fresh link. The time-sliced survey can choose different iteration limits even on two direct opens. The [landing test](../test/browser.test.cjs) completes the survey in one pass on both sides and compares the resulting images byte for byte.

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

[WASM](../kernels/perturbation.h) can skip a common prefix using a degree-eight complex series. A [degree-six series in two variables](wasm-deep.md) handles folded maps and some repeated trips around a miniature Mandelbrot set. [The GPU planner](../engine-gpu.js) builds up to twelve terms in JavaScript. For folded maps it uses real matrices and checks the fold. Linear maps over powers of two let a pixel jump ahead while its offset lies inside the map's validity radius. Local error estimates for omitted terms cannot bound accumulated rounding over an arbitrary orbit. GPU shaders carry small offsets with a separate exponent to reach below float32 range.

A 32×18 survey estimates how long the escaping points need. The target is four times their 99th percentile, with a minimum of 200. Round up to a power of √2, then to an integer, and cap at 50,000. A previous limit between the new value and twice that value can be reused. The GPU can spread the survey over previews and has cached surveys for common opening views.

The colour pass uses the mean absolute count difference to available horizontal and vertical neighbours, capped at 40 per neighbour. It attenuates each palette wave by `exp(−0.175 × (slope × frequency)²)`. This reduces aliasing on fine filaments. Computing and reading neighbouring counts adds CPU work even when pixels escape quickly. [The reference implementation](../test/shade-reference.cjs) specifies the palette and limit rules.

Enlarging a small CPU preview increases the spacing between its samples. The viewer scales the density fade by the relative resolution raised to 0.65, with a floor of 0.14. Palette waves still use the original slope. When a cached tree is projected, the gain follows the square root of the relative branch sampling density. Neither correction is applied to the final full-resolution render.

## Which code draws a frame

WebGPU computes escape counts into an RG32Float texture and shades them in a second pass. WebGL2 uses fragment shaders. Motion can reduce source resolution. Once input stops, the viewer finishes the survey and draws in bands. A failed WebGL allocation is tested by injecting an invalid texture size and checking that a CPU frame appears.

The CPU can distribute interleaved strips to up to eight WASM SIMD workers via transferable buffers. It also runs with a single worker or plain JavaScript. Opening from disk skips the WASM fetch. Settled tree frames run in JavaScript. Deep Fern and Sierpiński share JavaScript traversal across CPU modes.

Newton solves z³ = 1 separately. The shallow GPU shader requires both a zoom of at most 512× and enough float32 spacing. Other views go to the CPU. A pole or an exhausted iteration budget leaves the pixel untinted. Tests compare CPU basin colours to direct 448-bit iteration and check the pole, a timeout and a known root on each available GPU API.

## Moving through the fern, triangle and tree

During a gesture, [WebGPU](../geometry-gpu.js) draws the geometry directly at the current camera. The CPU clips branches and finds visible copies in fixed point at depth. It sends the GPU transforms in pixel coordinates. Deep fern searches can resume from a saved traversal stack when every earlier rejection still holds for the new viewport. For deep trees the planner switches to doubles once the remaining branch length fits within 2³¹ pixels.

The compute shader accumulates hits, then a fragment shader applies the palette, grain and background wave. The shallow fern and triangle use up to 2.1 million samples during motion. Each sample carries extra weight to compensate for the smaller count. Reusing seeds keeps the points stable while moving within a copy. A change of visible copies or sampling rate can change the grain.

When WebGPU is busy or unavailable, the CPU can [draw antialiased clusters](../geometry-motion.js) for the fern and triangle or [reuse branch geometry](../tree-motion.js) for the tree. A small preview can follow the current camera directly. The viewer uses a worker on low-end devices, at extreme depths and when local frames repeatedly take too long. Motion previews trade some detail for speed. The ordinary CPU renderer still draws the final image after input stops.

## When the image appears

For a 1× opening while the GPU is starting, the viewer draws a roughly 6,400-pixel thumbnail before asking for an adapter. If discovery or shader compilation stalls for 220 ms, it starts a CPU preview and schedules refinement. Gestures can start CPU work immediately. The viewer requests WASM only when it needs a CPU kernel. After a settled GPU draw, the viewer waits 180 ms before asking WebGPU to compile the next escape shader. Panning or zooming keeps that deadline. Switching fractals, falling back to the CPU, hiding the page or losing the rendering context cancels the pending request.

WebGPU can keep one 1× escape frame for 60 seconds. The key includes the fractal, centre, span and pixel dimensions. The viewer copies the frame asynchronously into ordinary memory and destroys the staging buffer. The 8 MiB limit includes row padding. Devices reporting four or fewer logical CPUs or at most 4 GB of memory skip the cache. Hiding the tab releases the count texture and orbit storage. Resetting or returning to the same view can restore the saved pixels without running the orbit again.

[The opening benchmark](../bench/bench-opening.cjs) starts a fresh Chromium process per scene, then zooms in and resets. Run `CHROME=/path/to/chromium node bench/bench-opening.cjs` on Linux. Use `--root` to serve an earlier checkout. The cold clock starts at navigation and the reset clock starts at the reset call. The benchmark records when the viewer reports a sharp frame, when the WebGPU queue drains, and when the first captured frame matches the settled crop. It compares the central 320×160 pixels of a 480×270 compositor capture. Sampling can miss a frame, and the capture time is only an estimate of when the image was visible.

Across three alternating pairs on the [benchmark laptop](../bench/results.md), the median first matching capture at 1920×1080 fell from 311 to 269 ms for Mandelbrot, 246 to 226 ms for Julia, and 308 to 269 ms for Burning Ship. Reset medians went from 56 to 37 ms, 35 to 32 ms and 66 to 40 ms respectively. Julia reset times overlapped. Uploading cached pixels increased the time spent submitting resets even when the settled image appeared sooner. These [individual runs and loads](../bench/opening.json) compare the full opening changes at [`e9e11a2`](https://github.com/Kxnar/fractal-renderer/commit/e9e11a299ff2e7e3227b8edf6168581df0b07c53) with [`cf8f999`](https://github.com/Kxnar/fractal-renderer/commit/cf8f9990d6ba21841de258326b697f03922f87b0) using Chromium 148, Vulkan and WebGPU on Linux.

## Reversing a zoom on CPU

An image sent to a worker must cover the camera motion while that image is computed and while the next reply is pending. The viewer keeps a wider preview when entering a zoomed view, estimates the span needed from recent motion, and increases the estimate immediately when a reply is slow. This trades some preview resolution for coverage. The settled view keeps the requested span.

Run `node test/check-motion.cjs --preview-delay 40` for the timing-sensitive regression test. It starts at the 400× Mandelbrot fixture, delays CPU preview replies by 40 ms and samples eight frames each during a pinch reversal and a fast zoom-out. It then renders those same cameras at rest. The test fails if more than 12% of the roughly 24-pixel blocks in any sampled frame differ by more than 48 mean levels in any colour channel. Run on an idle machine because scheduling delays affect the result.

## What the accuracy test measures

[The oracle](../test/make-truth.cjs) imports fixtures and iterates each point directly with BigInt. It uses no renderer code, perturbation, series or skip table. The shared conventions are the 448-bit input grid, binary64 Julia constants and sample offsets, a squared escape radius of 256 and the smoothing formula. Fixture decimals are truncated onto the grid. The viewer rounds input decimals.

Run `node test/make-truth.cjs` to regenerate [the corpus](../test/truth.json). Each of 66 views has 256 jittered points. The file stores the first escape iteration and the smoothed count at 640 fractional bits. A −1 means no escape through 20,000 steps. This finite horizon cannot prove membership.

* **Convergence** requires the smoothed result to agree to six decimal places at 640, 768 and 1,024 fractional bits. Burning Ship scene 6, samples 152 and 153 (zero-based), failed. Both are excluded from all scores.
* **Stability** also requires that shifting by 1/20 of a 1080p pixel in each of four axial directions preserves non-escape or changes the count by less than 0.05. This leaves 12,511 stable points out of 16,894 converged ones.
* **Agreement** requires the same non-escape classification or a smooth count within 0.05. The unit tests use the production CPU survey and point evaluators. They separately recheck one raw escape iteration per scene at 768 bits. The GPU tests inject sample coordinates and encode counts in RGB at 1/256-step resolution. They require the requested API on the actual canvas. An unavailable API can be skipped.

On the original Linux run, JS, scalar and vectorised WASM, WebGPU and WebGL2 each matched all 12,511 stable points. Across all 16,894 converged points, JS matched 16,679, scalar and SIMD WASM 16,545 each, WebGPU 15,556 during preview and 16,160 after refinement, and WebGL2 15,555. The [updated WASM kernels](wasm-deep.md) matched 16,683 of those 16,894 points in both scalar and SIMD jobs. [The original boundary study](sensitive-pixels.md) reports both denominators, the extra work and the failures by scene, including an independent draw of nearby points. These figures describe sampled escape counts. Sensitive boundary pixels can differ, especially with float32. Separate tests compare WASM shading to the colour reference within one RGB level per channel and compare serial and shuffled strip output byte for byte.

## Measuring the cost of colour

The opening Julia and Dendrite comparison used single-threaded Node 26.14.0 and the WASM binaries at [`d57b80f`](https://github.com/Kxnar/fractal-renderer/commit/d57b80f078f0583838da20620e7e0be331e29966) and [`a022566`](https://github.com/Kxnar/fractal-renderer/commit/a02256605714829bbdd7853044deface1cd1ee62) on the [benchmark machine](../bench/results.md). Both rendered 640×360 full frames centred on zero at 1×. The benchmark computed each survey once before timing, supplied its limit to the current engine and replaced the old zoom-based loop bound with the same limit plus two steps to match the current shallow kernel. The limits were 725 for Julia and 2,048 for Dendrite.

After four warm-ups, 15 rounds alternated which engine ran first. The one-minute load was 22.45 at both ends of this locked run. Julia went from 22.06 ms (IQR 0.68) to 39.45 ms (IQR 2.93). Dendrite went from 33.99 ms (IQR 9.26) to 52.15 ms (IQR 12.11). These are whole-frame medians. The kernels also changed their interior tests, so the comparison cannot isolate the cost of shading alone.
