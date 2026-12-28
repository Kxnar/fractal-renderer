# Historical CPU kernels

Each JavaScript file contains the rendering functions from the start of
`ink/astral.js` in [the portfolio](https://github.com/Kxnar/kxnar.github.io),
ending before the viewer starts at `window.KX`. The filenames identify the commits.

- [a99ea94](https://github.com/Kxnar/kxnar.github.io/commit/a99ea94) draws every pixel.
- [86fa6fd](https://github.com/Kxnar/kxnar.github.io/commit/86fa6fd) supplies the JavaScript preview from the release that added GPU rendering.
- [6f0eab1](https://github.com/Kxnar/kxnar.github.io/commit/6f0eab1) supplies the SIMD version and its matching, unchanged `ink/astral-kernels.wasm`.

To reproduce these files from a portfolio clone, run the following in this directory.

```sh
for rev in a99ea94 86fa6fd 6f0eab1; do
  git -C "$PORTFOLIO" show "$rev:ink/astral.js" | sed '/^window.KX/,$d' | sed '$d' > "$rev.js"
done
git -C "$PORTFOLIO" show 6f0eab1:ink/astral-kernels.wasm > 6f0eab1.wasm
```

The demo owns the camera, frame scheduling and controls. The three archived
kernels above are unchanged. All nine scenes use the original JavaScript
worker on the left. The right side offers the historical preview and, except
for Tree, the historical WebAssembly build. That build still drew Tree in
JavaScript.

The five escape-time fractals and Newton can also use WebGL2 or WebGPU.
Fern, Tree and Sierpiński compare the current CPU and WebGPU motion paths.
Their paused images use the current CPU renderer. The 12× limit keeps the
original fixed-depth tree and new tree on the same geometry.
