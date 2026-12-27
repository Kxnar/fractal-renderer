# Sensitive pixel experiment

Baseline is ce3fd42. Tune only on the original seed-1 corpus in test/truth.json.
Keep both masks unchanged. Score JS, scalar and eight-lane WASM, WebGPU and
WebGL2 where available, using the existing point jobs, survey and GPU count
encoding. Report stable and all converged separately. Match a negative result
to non-escape, otherwise require an escape with absolute smooth error < 0.05.

Freeze the candidate before generating or scoring the second set. In each
original scene with converged unstable points, draw 32 new offsets around
those anchors with replacement. Use the original 48271 generator with seeds
0x5ea10001 + scene index, jitter each axis uniformly within half a 1080p pixel,
reject duplicates and offsets outside the view. This tests nearby boundaries,
not unseen locations. Use the same direct 640/768/1024-bit, 20,000-step
oracle, six-decimal convergence and four nudges. Score baseline and candidate
together once. Report exclusions, regressions and failed experiments.

Record misses per scene and backend. Check the survey limit, raw escape vs
smooth error, sensitivity to input rounding, rebasing and higher precision
replays. Separate ambiguous cases from demonstrated causes. A finite timeout
does not establish membership. Count retries and extra iterations, including
false positives. Require all 12,511 stable matches, unchanged counts outside
retries, a regression test and passing existing tests. Prefer net gains with
bounded sparse work. Reject broad or unbounded retries even if scores improve.
