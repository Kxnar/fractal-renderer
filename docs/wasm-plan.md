# WASM deep zoom experiment

Compare the shipped kernel at 9a9856d with the new kernel in the same
viewer. Investigate errors from skipping a shared prefix and the cost of
repeated trips around a miniature Mandelbrot set. Preserve CPU previews,
worker strips, shading, iteration policy and the historical demo.

- Tune on the original 66 scenes only. Keep the stored 640/768/1024-bit
  convergence and stability masks and the 0.05 smooth count tolerance.
  Score scalar and eight-lane WASM with the baseline's survey limit. Also
  report results using the new survey if limits change. Report fixes,
  losses and the deep subset (zoom above 100,000×). Require all original
  stable matches. Record negative trials.
- Freeze the kernel before scoring the existing boundary set and a new
  sample. For each deep scene use the same jitter scheme as
  [the boundary generator](../test/make-boundary.cjs) with seed
  0x29122026 + scene index, 32 points and the same direct oracle. Skip
  scenes with no eligible anchors. These are new offsets in known views.
- Time complete WASM frames on all eight deep escape presets and the six
  miniature views in the original corpus. Alternate baseline and candidate
  for at least seven measured pairs after warming up. Include the survey
  and shading. Record individual times, limits and output differences.
  Check the worker route in a disposable headless browser.
