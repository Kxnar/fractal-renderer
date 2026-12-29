# Recovering the colour of a Burning Ship pixel

At 100 million times magnification, the pixel at (211, 10) in a 320×180
frame of **Locations → Burning Ship bow** had almost the right escape
count. It was off by 0.0001. One neighbour was off by 22 iterations.
The viewer uses that difference to soften fine detail. Correcting the
neighbour brought the red channel from 33 back to 36.

The new WASM kernel cut misses from **102 to 41 on 11,776 deep probes**.
All 61 fixes came from Burning Ship. In the viewer, Burning Ship bow
settled faster in 16 of 18 pairs. The other eight presets produced
byte-identical worker frames.

## Where the error came from

The [previous change](wasm-deep.md) improved many counts but lost 116
colour matches. Feeding the deployed counts back through the
[reference shader](../test/shade-reference.cjs) reproduced the deployed
colours within two levels at all 476 historical changes. Of the 116
losses, 97 had a wrong centre count and 88 had a wrong neighbour.
These overlap. Direct iteration on the viewer's 448-bit grid recovered
all 116.

Burning Ship accounted for 102 losses. Replaying in double precision
from the first step without a polynomial shortcut recovered all 102,
but lost 98 other matches in the same 299-pixel sample. The new kernel
matched 291 of those 299 pixels, up from 157.

I traced the right neighbour at (212, 10) in a diagnostic build of
655ec62. At step 27 the polynomial displacement differed from ordinary
double perturbation by only 6.1 × 10⁻²⁰. At step 117 the two paths first
disagreed on the sign of the product going into the fold. They gave
smooth counts of 122.115 and 132.112 respectively. The reference was
144.114, which the new kernel matched to three decimal places. A slope
can still give the right colour when an individual count is wrong,
because the [filter](../test/shade-reference.cjs) caps differences at 40.

## How the worker decides to retry

* After a pixel moves far enough from its reference to rebase with a
  difference of at least 1/8, the [worker](../kernels/perturbation.h)
  can switch to direct iteration. This saves reference lookups. SIMD
  lanes still sharing a reference evaluate the fold with a sign flip
  and a maximum.
* Squaring multiplies a small error by 2|z|. Reflection preserves its
  magnitude. The [direct loop](../kernels/ship.h) updates an estimate
  of squared amplification with `g = 4|z|²g + 1`. Above 2¹⁰², a single
  rounding error of 2⁻⁵³ could have grown to 1/4 in the orbit. This
  triggers a replay.
* That replay starts from an earlier shared step. The worker keeps the
  rounding residuals of up to 2,048 reference steps, computes the
  linear coefficients with two doubles each and includes powers through
  degree six. It switches to four 28-bit fractional digits per coordinate
  after the tiny offsets have grown. A replay from the original camera
  with just those digits would lose the offset entirely at 10⁹⁰×.
* The direct trial and replay each stop at 512 steps from the earlier
  prefix. If the precision or budget is insufficient, the worker can
  resume ordinary perturbation.
  The amplification estimate cannot guarantee a correct escape count.

In development, switching to direct doubles alone lost existing matches.
Replaying from the camera with two doubles helped at 10⁸× and failed at
greater depths. The compensated prefix keeps the cost of extra precision
local to the sensitive part of each orbit. The WASM file grew from
261,818 to 266,117 bytes.

## Escapes

[Check plan](wasm-recheck.md) · [Counts by scene and lane](../bench/accuracy/ship-wasm.csv)

| Sample | Converged | Misses before → after | Fixed | Lost | Larger errors |
|---|---:|---:|---:|---:|---:|
| Original 66 views | 16,894 | 211 → 150 | 61 | 0 | 0 |
| ↳ 46 above 100,000× | 11,776 | 102 → 41 | 61 | 0 | 0 |
| Stored boundary sample | 1,728 | 53 → 45 | 8 | 0 | 0 |
| Earlier deep boundary draw | 1,248 | 22 → 17 | 5 | 0 | 0 |
| Fresh deep boundary draw | 1,248 | 18 → 11 | 7 | 0 | 0 |
| Four extra Burning Ship views | 1,024 | 75 → 12 | 63 | 0 | 1 |

The [direct reference](../test/make-truth.cjs) runs up to 20,000 steps.
Agreement requires the same result to six decimals at 640, 768 and
1,024 fractional bits. Two original points remain excluded. A match
means two non-escapes or counts less than 0.05 apart. Larger errors
count increases of at least 0.05 among escapes. One existing miss at
10⁷⁰× grew. All 12,511 original stable matches survived. The earlier
shallow boundary miss remains. Scalar and eight-lane totals agreed,
and independent iteration surveys gave the same limits.

The fresh draw uses new offsets in 39 known deep views. The extra test,
added after freezing the implementation, changes both centre and zoom
along the same Burning Ship descent. Neither measures unrelated regions.

## Colours

[Colour checks by preset](../bench/accuracy/ship-colours.csv)

| Sample | Pixels | Matches before → after | Fixed | Lost | Absolute RGB error |
|---|---:|---:|---:|---:|---:|
| Historical changes | 476 | 273 → 407 | 139 | 5 | 2,688 → 1,748 |
| Changes on the original cameras | 361 | 41 → 336 | 319 | 24 | 1,732 → 189 |
| Changes on shifted cameras | 324 | 42 → 298 | 280 | 24 | 1,616 → 182 |
| Random pixels on shifted cameras | 1,152 | 1,149 → 1,151 | 2 | 0 | 33 → 19 |
| Four Burning Ship descent frames | 6,095 | 289 → 5,420 | 5,346 | 215 | 54,235 → 8,042 |

The new kernel recovered **101 of the original 116 losses**. One
Burning Ship loss and 14 from other maps remain. The historical panel
also has five newly lost matches.

The [colour test](../bench/deep-colours.cjs) compared nine 320×180
frames, then moved every camera by (+3/8, −5/8) pixel. On each set
of 518,400 pixels it rescored every difference above two levels in any
channel. Only Burning Ship changed. It also drew 128 independent pixels
per shifted frame. After timing, I also scored the changes in all four
Burning Ship descent jobs. Scene 57 covers the same location as the bow
preset. Every scored centre and axial neighbour converged.
A colour match permits two levels of error per channel. Absolute error
sums all three channels. The rows can overlap and the changed pixels
are a selected subset, so these totals cannot estimate whole-frame error.

## Timings

| Preset | Worker ms | Viewer ms | Median paired viewer change, ms | Faster pairs |
|---|---:|---:|---:|---:|
| Seahorse Valley spiral | 13.10 → 13.10 | 118.55 → 119.80 | +0.90 | 8/18 |
| Period-60 minibrot | 89.80 → 78.40 | 379.15 → 373.65 | +0.70 | 7/18 |
| Seahorse deep cascade | 9.90 → 8.85 | 93.45 → 93.75 | +0.45 | 7/18 |
| Seahorse extreme depth | 8.90 → 9.00 | 99.45 → 97.95 | +0.25 | 7/18 |
| Period-148 minibrot | 39.35 → 40.20 | 235.70 → 235.60 | +0.20 | 9/18 |
| Dendrite repelling point | 9.00 → 9.00 | 94.00 → 95.55 | +0.40 | 6/18 |
| Julia spiral core | 10.20 → 10.20 | 102.00 → 99.20 | −0.70 | 11/18 |
| Burning Ship bow | 23.45 → 20.00 | 168.45 → 152.00 | −10.50 | 16/18 |
| Tricorn coastline | 12.90 → 13.15 | 112.85 → 110.25 | −0.55 | 11/18 |

Two runs alternated binaries for nine measured pairs each. The second
reversed page creation and which kernel went first. Columns show the
median of each kernel's 18 times and the median of 18 differences.
Those can disagree. The laptop was shared and the total time for a
pass through all nine presets was similar (1,407.55 → 1,409.50 ms).

* [Worker](../bench/ship-frames.json) and [reverse](../bench/ship-frames-reverse.json)
  include dispatch, survey, shading and buffer transfer after two warm-up
  pairs per 320×180 job. Across all 35 jobs, 16 medians improved,
  16 rose and three tied. The largest relative increase was miniature
  scene 38 (56.00 → 65.30 ms, median paired change +0.75 ms). All four
  Burning Ship descents improved. No survey changed its limit.
* [Viewer](../bench/ship-viewer.json) and [reverse](../bench/ship-viewer-reverse.json)
  measure location click to settled 640×360 canvas, including previews
  after one warm-up pass. Display compositing is excluded. Three presets
  had slower medians. Both tests used one WASM worker in headless
  Chromium 148 on Linux, restricted to two logical CPUs on a Ryzen
  7 5700U. The GPU renderer was disabled.

## Reproduce

Use a clone with [the baseline](https://github.com/Kxnar/fractal-renderer/commit/655ec62f930a9be0f14a41a7772ee7ce0565279a)
and [the frozen kernel](https://github.com/Kxnar/fractal-renderer/commit/a5032373761a1a5492149df5b906d988c667b5ae).
The scripts read the baseline with Git and use the working copy's
`kernels/kernels.wasm` for the candidate. The historical colour check
also reads 9a9856d. Use the committed binary for the recorded results.

```sh
npm ci
npx playwright install chromium
npm test
node bench/deep-accuracy.cjs --recheck > counts.csv
node bench/deep-colours.cjs --recheck > colours.csv
node bench/deep-frames.cjs --recheck > frames.json
node bench/deep-frames.cjs --recheck --viewer > viewer.json
node bench/deep-frames.cjs --recheck --reverse > frames-reverse.json
node bench/deep-frames.cjs --recheck --viewer --reverse > viewer-reverse.json
```
