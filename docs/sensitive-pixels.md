# Where the escape counts disagree

Settled WebGPU recovered **604 of 1,338 misses** on the original points and
**122 of 399** on a fresh draw near boundaries. No match became a miss.
All five paths kept the original 12,511 stable matches. The fresh set has
one stable point all three CPU paths miss.

| Path | Original stable / 12,511 | Original converged / 16,894 | Fresh stable / 27 | Fresh converged / 1,728 |
|---|---:|---:|---:|---:|
| JavaScript | 12,511 → 12,511 | 16,679 → 16,679 | 26 → 26 | 1,673 → 1,673 |
| WASM scalar | 12,511 → 12,511 | 16,545 → 16,545 | 26 → 26 | 1,643 → 1,643 |
| WASM SIMD | 12,511 → 12,511 | 16,545 → 16,545 | 26 → 26 | 1,643 → 1,643 |
| WebGPU settled | 12,511 → 12,511 | 15,556 → 16,160 | 27 → 27 | 1,329 → 1,451 |
| WebGL2 | 12,511 → 12,511 | 15,555 → 15,555 | 27 → 27 | 1,328 → 1,328 |

The arrows compare ce3fd42 with 5c87c1a on Linux, Chromium 148 and AMD
integrated graphics using Vulkan. The GPU comparison completes the survey
before drawing both versions. The original moving preview still matched
15,556 in the browser test. Only settled WebGPU uses retries.

| Data | Counts by map, zoom and path | Every miss before or after | Larger absolute errors |
|---|---|---|---|
| Original | [66 scenes](../bench/accuracy/truth-scenes.csv) | [Samples](../bench/accuracy/truth-misses.csv) | [29 samples](../bench/accuracy/truth-worse.csv) |
| Fresh | [54 scenes](../bench/accuracy/boundary-scenes.csv) | [Samples](../bench/accuracy/boundary-misses.csv) | [2 samples](../bench/accuracy/boundary-worse.csv) |

The largest increase on the original set was Mandelbrot scene 41, sample
252. Its reference count was 1,109.58. The shader gave 1,113.93 and the
retry gave 1,577.82. Of the 29 increases, 28 were already misses and one
remained within tolerance. Both fresh increases were existing Burning Ship
misses. Scene and sample indices start at zero. Fresh scene numbers refer to
the original views.

## What the replays show

On 807 of the original WebGPU misses, rounding the offset to float32 before
a double-precision replay was enough to lose the match. Restoring the offset
fixed those replays. The bounded retry reached and fixed 465 of them.
Only six misses had a reference escape beyond the GPU budget.

| First distinguishing check | Original WebGPU misses | Fresh WebGPU misses |
|---|---:|---:|
| Iteration limit | 6 → 6 | 3 → 3 |
| Delicate at 448 bits | 0 → 0 | 0 → 0 |
| Rounded binary64 input | 85 → 85 | 25 → 25 |
| Float32 offset placement | 807 → 342 | 244 → 141 |
| Remaining shader differences | 312 → 179 | 103 → 85 |
| Series prefix | 29 → 23 | 5 → 4 |
| Closer reference recovered the count | 88 → 88 | 17 → 17 |
| Unresolved | 11 → 11 | 2 → 2 |

Burning Ship accounts for 373 of the 734 remaining original WebGPU misses.
Wide views can lose precision when the shader switches to direct iteration.
The replays cannot isolate every rounding operation, fold, skip or cycle test.

[The classifier](../test/classify.cjs) uses the following checks in order.
They describe which change recovered agreement. More than one error can
affect a point.

1. **limit** means a non-escape with an oracle escape outside the path's
   budget. **delicate** means even direct 448-bit iteration of the oracle
   input misses. Two original samples already failed the higher-precision
   convergence check and remain excluded.
2. **input64** means direct 640-bit iteration misses after rounding the
   shallow camera or the CPU sum of centre and displacement. At higher zoom
   the camera stays on the 448-bit grid.
3. Replay in doubles without series or skips. If this works, test just
   float32 placement of the GPU series variable (**placement32**), then
   restore the series prefix (**shortcut**). **shader** means both still
   match in doubles. It includes float32 recurrence and orbit storage as
   well as differences in shader control flow. On CPU, **shortcut** groups
   cases recovered by the plain double replay, including differences in
   arithmetic order and direct versus perturbation evaluation.
4. If the plain replay fails, keep the same target and move the orbit anchor
   by the displacement rounded to 24 significant bits. **reanchor** means
   this recovered agreement. It indicates sensitivity to the reference
   without proving a particular rebase was faulty. Other misses are
   **unresolved**.

**smoothOnly** overlaps those groups. The raw escape step agreed but the
smooth count missed tolerance on 329 → 225 original and 112 → 97 fresh
WebGPU samples. This can arise from a different escape radius on the same
step. For GPU counts the probe packs step parity beside the usual 1/256
count. For CPU counts the possible escape magnitude is between 16 and 260.
The classifier leaves the step blank where two integers fit this range
(**ambiguousStep**).

The fresh stable miss is Burning Ship scene 6, sample 16. The offsets are
(−0.34131927135032947, 0.20633042602412988) times the span. The three CPU
paths escape at step 5,124. The oracle sees no escape through step 20,000.
The four stability nudges do not guarantee accuracy at every smaller offset.

## Work and limits

The WebGPU compute pass keeps one candidate per tile, the latest escape at
least 48 steps past the series prefix. Tiles are at least 2 × 2 and there
are at most 64 × 64 of them. Integer maximum breaks ties by position.
A settled frame reads 16 KiB asynchronously, tries the longest candidates
first and uploads 32 KiB of replacements. The CPU starts at the original
offset, shares the reference, and uses neither the series nor the skip table.
An earlier trial that kept the float32 skip table recovered 561 original
misses and lost two matches. Removing the skips recovered both.

Retries stop at one eighth of the pixels, 1,024 pixels or 524,288 additional
recurrence steps, whichever comes first. A cycle or timeout keeps the shader
answer. Only the retried pixel can use a replacement. Neighbours still read
the original texture for shading. WebGL2 has no compute pass to collect
these candidates.

| Set | Retries | Extra iterations | Extra reference steps | Replacements | Misses retried | Fixed |
|---|---:|---:|---:|---:|---:|---:|
| Original | 1,352 | 1,633,246 | 0 | 1,351 | 709 | 604 |
| Fresh | 212 | 236,205 | 0 | 212 | 138 | 122 |

Work includes all samples, even one excluded original point. Of the 734
original misses left, 629 were never selected and 105 survived a retry.
All unselected probe counts were identical. The CPU paths, WebGL2 and
moving previews add no retry iterations.

**These gains do not predict the fraction fixed on a full screen.** The
original probe is 16 × 16 and the fresh probe is 8 × 4. Injected points
share tiles in sample order. A large image has far less retry budget per
pixel. Five ordinary frame comparisons found no changed RGBA bytes outside
the retry set.

| View | Size | Retries | Extra iterations | Changed pixels |
|---|---:|---:|---:|---:|
| Mandelbrot opening | 193 × 109 | 662 | 347,999 | 396 |
| Burning Ship opening | 205 × 137 | 694 | 90,019 | 385 |
| Mandelbrot descent at 10⁹⁰× | 131 × 101 | 73 | 524,287 | 70 |
| Mandelbrot opening | 1920 × 1080 | 490 | 524,287 | 479 |
| Julia at 400× | 801 × 451 | 0 | 0 | 0 |

## Reproduce

The [plan](sensitive-plan.md) preceded measurement. The original seed-1
corpus is unchanged. After freezing the candidate, [the generator](../test/make-boundary.cjs)
drew 32 new offsets per eligible view around converged unstable points.
The [fresh set](../test/boundary.json) covers familiar locations with new
offsets. All 1,728 converged. The candidate was scored once on that set.
Both use [the same direct oracle and agreement rules](deep-zoom.md#what-the-accuracy-test-measures).

Use a checkout containing ce3fd42 and the committed WASM. Install the test
dependencies with `npm ci` and set `CHROME` to a Vulkan-capable Chromium
executable on Linux. The audit requires both GPU APIs. It stops if one is
missing. The two recording commands save the raw readings separately from
classification.

```sh
node test/sensitivity.cjs truth bench/local/truth
node test/classify.cjs truth bench/local/truth
node test/sensitivity.cjs boundary bench/local/boundary
node test/classify.cjs boundary bench/local/boundary
```

Run `node test/make-boundary.cjs` only to regenerate the checked-in fresh set.
