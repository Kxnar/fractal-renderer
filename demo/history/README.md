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

The demo owns the camera, frame scheduling and controls. Both GPU stages use
the standalone engine. To add a geometry comparison later, supply a shared
camera for that shape and a matching historical worker before adding a stage.
