# Fractal Renderer

Explore nine fractals in your browser, from a branching fern to a miniature Mandelbrot set hidden in Seahorse Valley.

**[Open the live viewer](https://kxnar.github.io/fractal-renderer/)** · [Explore this view][minibrot]

[![A miniature Mandelbrot set surrounded by gold and violet filaments at 1.6 × 10⁹¹ magnification](docs/images/period-148.png)][minibrot]

*Seahorse Valley at 1.6 × 10⁹¹ magnification, exported from WebGPU. Find it under **Locations → Period-148 minibrot**.*

- At [10¹⁰⁰×](docs/deep-zoom.md#where-the-digits-go), neighbouring pixels round to the same number in ordinary JavaScript. The renderer keeps 448 fractional bits for the centre and tracks tiny offsets from it.
- The viewer uses [WebGPU](docs/deep-zoom.md#which-code-draws-a-frame) and falls back to WebGL2, WebAssembly or JavaScript.
- An independent [accuracy test](docs/deep-zoom.md#what-the-accuracy-test-measures) checks 16,896 points across 66 scenes at three levels of precision, up to 1,024 bits.

Scroll or pinch to zoom and drag to pan. **Link** saves the exact view and **PNG** downloads the image. Use the arrow keys to switch fractals, Shift + arrows to pan and 0 to reset.

## How accurate is it?

The viewer saves deep coordinates exactly, but small rounding errors can change what you see near a boundary. The [reference program](test/make-truth.cjs) excluded two points where the answers disagreed across precisions. All five rendering paths matched **12,511 of 12,511 stable points** within 0.05 smooth iterations.

Across all **16,894 converged points**, WebGPU matched **15,556** during previews and **16,160** after the view settled. The gain is small on a full screen. In a 1920 × 1080 Mandelbrot frame, the renderer retried 490 pixels and changed 479. [See every miss and the fresh boundary test](docs/sensitive-pixels.md).

## Run locally

Open `index.html` directly to use the GPU or JavaScript. To load WebAssembly on demand, serve the folder and open `http://127.0.0.1:8000/`. No build or package install is needed.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

[How deep zoom works](docs/deep-zoom.md) · [Performance and browser tests](docs/testing.md) · [Benchmark results](bench/results.md)

The renderer comes from [Kxnar’s personal site](https://github.com/Kxnar/kxnar.github.io). This repository adds the standalone controls, saved views, PNG export, split C kernels, tests and benchmarks.

[minibrot]: https://kxnar.github.io/fractal-renderer/#f=mandelbrot&z=1.6e91&x=-0.74421342708911770972534020038299494799651435442761796177712487795435126346555871225104043221871607330692680866624191290553466857299091303186&y=0.13160516077378025895774639906187969950110035797817679104474842514182878132610781675659969828244279807969819714199091015122982860899837560115
