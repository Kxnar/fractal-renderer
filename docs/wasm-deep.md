# How much of an orbit can a pixel skip?

> [The Burning Ship follow-up](wasm-ship.md) cut the remaining deep misses to 41. This page records the earlier comparison at 655ec62.

WASM missed **102 of 11,776** deep escape counts, down from **240**.
The same change fixed 26 of 48 misses on a new sample near boundaries.
No match became a miss in either test. Most remaining errors on the
original deep views (70 of 102) are in Burning Ship.

Try **Locations → [Tricorn coastline][coast]** or **Period-60 minibrot**.
The WASM worker runs automatically when the viewer needs a CPU frame
over HTTP. WebGPU and WebGL2 still use their own shaders.

## What changed

One point in the Mandelbrot descent at 10²⁰× escaped with a smooth count
of 1,739.924. The old WASM shortcut gave 2,007.871. The new result was
1,739.926. A small error early in the orbit can grow for hundreds of
iterations before a pixel escapes.

- The [shared prefix](../kernels/perturbation.h) switches out of the linear
  approximation earlier. The complex series keeps eight powers instead
  of six and stops when its estimated truncation exceeds 10⁻¹⁵ of the
  linear term. The earlier cutoff was 10⁻⁸.
- Tricorn conjugates the square. Burning Ship folds across an axis. A
  polynomial in a single complex displacement cannot capture these
  reflections. The [new series](../kernels/bivariate.h) keeps all terms
  through total degree six in horizontal and vertical displacement.
  Substituting the row once leaves a polynomial in x for SIMD pairs and
  leftover pixels. The series stops before a possible fold crossing.
- Near a miniature Mandelbrot set, the orbit can return close to zero
  every few dozen steps. On each return the next difference is z² + δc.
  In views too wide for the existing linear shortcut, the same series
  machinery takes z² and δc as two complex inputs. Each pixel substitutes
  δc once. A whole lap can then cost six complex multiply-adds plus the
  return step. If the series cannot cover a complete lap, the renderer
  uses ordinary perturbation. An escaping pixel can leave the series
  without forcing its neighbours to stop using it.

Before dropping a term, the kernel sums bounds on the discarded products
and propagates the previous error through the square. It checks intermediate
escape radii and limits setup to 2,048 bivariate steps. The bounds cover
truncation in exact arithmetic. They do not guarantee a final escape count
after rounding, rebasing or cycle detection.

## Escape counts

[Plan](wasm-plan.md) · [Results by scene, limit and lane](../bench/accuracy/deep-wasm.csv)

| Set | Converged | Before | After | Fixed | Lost | Stable matches, both | Larger errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| Original, all 66 views | 16,894 | 16,545 | 16,683 | 138 | 0 | 12,511 / 12,511 | 25 |
| ↳ 46 deep views | 11,776 | 11,536 | 11,674 | 138 | 0 | 8,568 / 8,568 | 25 |
| Earlier boundary sample | 1,728 | 1,643 | 1,675 | 32 | 0 | 26 / 27 | 2 |
| ↳ 39 deep views | 1,248 | 1,200 | 1,232 | 32 | 0 | 14 / 14 | 2 |
| New deep boundary sample | 1,248 | 1,200 | 1,226 | 26 | 0 | 20 / 20 | 5 |

Scalar and eight-lane jobs gave the same totals. Deep means above 100,000×.
The table holds the baseline survey limit fixed. With independent surveys,
Burning Ship scene 59 went from 1,449 to 2,048 steps with the same match
totals. Larger errors count points where the reference and both kernels
escaped and the absolute error grew by at least 0.05. These were existing
misses. The one [shallow stable miss](sensitive-pixels.md) remains.

The [direct oracle](../test/make-truth.cjs) iterates up to 20,000 steps.
It requires agreement to six decimals at 640, 768 and 1,024 fractional bits.
The two original exclusions remain. All boundary samples converged.
Agreement means two non-escapes or two escapes within 0.05 smooth iterations.
The [new draw](../bench/deep-accuracy.cjs) used 32 points per eligible
deep view after freezing the kernel. It tests new offsets near known
boundaries. It does not test unseen regions of the fractals.

## Frames

From selecting **Tricorn coastline** at 10⁹⁰× to a settled 640×360
canvas, the median fell from 161 to 106 ms. **Period-60 minibrot**
fell from 461 to 351 ms. Both were faster in all nine pairs. Three
presets had slightly slower medians with overlapping times.

| Preset | 320×180 worker (ms) | 640×360 viewer (ms) |
|---|---:|---:|
| Seahorse Valley spiral | 13.5 → 13.8 | 106.2 → 107.4 |
| Period-60 minibrot | 109.0 → 76.5 | 460.9 → 351.1 |
| Seahorse deep cascade | 8.7 → 8.3 | 93.4 → 91.5 |
| Seahorse extreme depth | 9.1 → 8.7 | 96.5 → 93.3 |
| Period-148 minibrot | 40.9 → 42.1 | 204.7 → 206.2 |
| Dendrite repelling point | 9.4 → 9.1 | 92.7 → 93.0 |
| Julia spiral core | 10.7 → 10.7 | 97.3 → 96.8 |
| Burning Ship bow | 27.5 → 25.4 | 156.2 → 146.1 |
| Tricorn coastline | 28.3 → 13.7 | 160.7 → 106.0 |

The [worker timings](../bench/deep-frames.json) include dispatch, survey,
rendering, shading and buffer transfer on one warm worker. Each view
had two warm-up pairs. The [viewer timings](../bench/deep-viewer.json)
start at the location button click and include previews and canvas update,
ending when the viewer reports a settled frame. They exclude display
compositing. Each pass visited all nine presets in order, with one warm-up
pass. Both comparisons alternated the two binaries for nine measured
pairs with the GPU renderer disabled. The new Tricorn location used
the same camera for both kernels.

The worker run also covers every miniature in the original corpus and
all 20 deep descents. Across the 35 jobs, 20 medians improved, 14 got
slower and one tied. The largest relative slowdown was Dendrite at
10⁵⁰× (42.9 → 46.9 ms). The four Tricorn descents produced identical
RGBA bytes with both binaries. All preset worker limits matched. Two
descent surveys changed limits, from 8,192 to 5,793 in scene 42 and
2,048 to 2,897 in scene 52. All runs are included.

The machine was a shared Ryzen 7 5700U laptop running Linux and headless
Chromium 148, restricted to two logical CPUs. The viewer chose one WASM
worker. Other applications were active, so small timing differences can
be noise. Neither benchmark measures GPU performance.

### What didn't work

Tightening just the linear cutoff slowed some Tricorn descents by
leaving hundreds of extra steps for each pixel. The two-variable series
recovers much of that shared work. An early return map normalised z²
every lap and lost an existing match (scene 36, sample 139). Keeping
both complex inputs unscaled recovered it. The kernel grew from
253,365 to 261,818 bytes.

### Did the image improve?

Across the nine deep escape presets, 476 of 518,400 pixels changed by
more than two levels in at least one RGB channel. At those pixels, 177
old and 273 new colours matched the independent reference within two
levels in every channel. **212 were fixed and 116 regressed.** Burning
Ship bow accounted for 102 regressions and 98 fixes. Seahorse Valley
spiral kept the same number of matches but its absolute RGB error grew.
Summed absolute channel error across all 476 fell from 4,424 to 2,688.

The [colour check](../bench/deep-colours.cjs) held the original survey
limit fixed, drew both 320×180 frames and recomputed every changed pixel
above that threshold plus its neighbours at all three precisions. All
converged. It used the actual pixel spacing, the viewer's rounded camera
and the [reference shading rule](../test/shade-reference.cjs). Pixels
below the change threshold were unscored. These are separate samples
from the point tests. [Every preset](../bench/accuracy/deep-colours.csv)

## Reproduce

Use a clone containing [the baseline](https://github.com/Kxnar/fractal-renderer/commit/9a9856deec9cd4d6f9b61a749c25208db9687e25)
and the [frozen WASM](https://github.com/Kxnar/fractal-renderer/commit/e99919cac4a44f01d26cbf7ac70895169d453438).
Run the scripts from a checkout of 655ec62 to reproduce this earlier result. Use the committed
binary for the recorded comparison. Rebuild with `./kernels/build.sh`
to check the C implementation locally.

```sh
npm ci
npx playwright install chromium
npm test
node bench/deep-accuracy.cjs > counts.csv
node bench/deep-colours.cjs > colours.csv
node bench/deep-frames.cjs > frames.json
node bench/deep-frames.cjs --viewer > viewer.json
```

[coast]: https://kxnar.github.io/fractal-renderer/#f=tricorn&z=1e%2B90&x=-1.3655181072529545580359409955766322002367202076441124420058202714433150805097188019023793823998515900011464866982034872497196880790617243&y=-0.0448618710539736938880789936429450010943840068679151362117680368585745040472190957881958949486069792102966442581093457699594408347856794
