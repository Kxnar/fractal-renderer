# Follow-up check for deep WASM

Compare against the deployed 655ec62 kernel, keeping the original data.
Use the original truth corpus and the historical colour changes for
diagnosis. Freeze the implementation before running the following checks.

* Rescore all 66 scenes and both previous boundary draws (stored and
  0x29122026). Also use make-boundary.cjs with seed 0x6d617031 + scene
  index for 32 new offsets per eligible deep scene, at 640, 768 and
  1,024 fractional bits. Keep the convergence and stability checks,
  scalar and eight-lane routes, 0.05 tolerance and fixed deployed
  survey limit. Also check independent surveys.
* At 320×180, recheck the 476 historical changes (9a9856d vs 655ec62)
  and every pixel where the candidate differs from 655ec62 by more
  than two channel levels. Repeat the latter test after translating
  each of the nine preset centres by (+3/8, −5/8) pixel on the
  448-bit grid. On each translated view also score 128 distinct pixels
  drawn independently of the outputs, using the boundary generator's
  PRNG with seed 0x72676231 + preset index and floor(random()*w*h).
  Use the deployed survey limit for both frames. Directly iterate the
  centre and its axial neighbours at all three precisions and require
  agreement at six decimals. Score shade-reference.cjs with the same
  2/255 tolerance, count fixes and losses and sum absolute channel
  errors. Report exclusions. These offsets test known regions only.
* Run deep-frames.cjs on one warm WASM worker and in the viewer with
  the GPU renderer disabled. Alternate binaries for nine measured
  pairs per scene after warm-up. Report slowdowns and survey changes.
  Keep all stable matches. Require better accuracy on fresh samples
  and a practical cost on complete frames before publishing a change.

For an extra stress test after development, before scoring the frozen
kernel, also sample Burning Ship at the four geometric midpoint zooms
between its five descent scales. At each zoom translate the centre by
(+1/8, −1/4) span and use a 16×16 stratified draw over the central
square (same generator, seed 0x73747231 + interval index, x then y in
row-major order). Report these separately from the preplanned draws.

The first timing run showed considerable variation, even on byte-identical
frames. Repeat the entire comparison with page creation and first measured
pair reversed. Keep both runs and pool all 18 pairs per job.
