# Fractal Renderer

Explore nine fractals in your browser, from a branching fern to the Mandelbrot set.

**[Open the live viewer](https://kxnar.github.io/fractal-renderer/)** · [Explore this view][minibrot] · [Dive from the whole set][dive]

[![A miniature Mandelbrot set surrounded by gold and violet filaments at 1.6 × 10⁹¹ magnification](docs/images/period-148.png)][minibrot]

*Seahorse Valley at 1.6 × 10⁹¹ magnification, exported from WebGPU. Find it under **Locations → Period-148 minibrot**.*

- At [10¹⁰⁰×](docs/deep-zoom.md#where-the-digits-go), neighbouring pixels round to the same number in ordinary JavaScript. The renderer keeps 448 fractional bits for the centre and tracks tiny offsets from it.
- The viewer uses [WebGPU](docs/deep-zoom.md#which-code-draws-a-frame) and falls back to WebGL2, WebAssembly or JavaScript.
- An [independent program](docs/deep-zoom.md#what-the-accuracy-test-measures) checks 16,896 points across 66 scenes using up to 1,024 bits of precision.

Scroll or pinch to zoom and drag to pan. **Link** saves the exact view and **PNG** downloads the image. Use the arrow keys to switch fractals, Shift + arrows to pan and 0 to reset.

## Dive into Seahorse Valley

[Open the dive][dive] and press **Play**. Pause, go back up or drag to take over. **Link** shares the route. If you prefer reduced motion, use **Next** and **Back** to explore it in stills.

[![A live WebGPU dive through rings of gold and violet to the Period-148 minibrot](docs/images/dive.webp)][dive]

*The last stretch, recorded from the viewer. [How the zoom scale works and where 64-bit coordinates run out](docs/deep-zoom.md#the-dive).*

## How accurate is it?

The viewer saves deep coordinates exactly, but small rounding errors can change what you see near a boundary. The [reference program](test/make-truth.cjs) checked each point at three precisions. Two points gave conflicting results and were excluded. All five rendering paths matched **12,511 of 12,511 stable points** within 0.05 smooth iterations.

Across all **16,894 converged points**, WebGPU matched **15,556** during previews and **16,160** after the view settled. The gain is small on a full screen. In a 1920 × 1080 Mandelbrot frame, the renderer retried 490 pixels and changed 479. [See every miss and the fresh boundary test](docs/sensitive-pixels.md).

## Run locally

Open `index.html` directly to use the GPU or JavaScript. No build or package install is needed.

To load WebAssembly on demand, run `python3 -m http.server -b 127.0.0.1` in the project folder and open `http://127.0.0.1:8000/`.

[How deep zoom works](docs/deep-zoom.md) · [Performance and browser tests](docs/testing.md) · [Benchmark results](bench/results.md)

The renderer comes from [Kxnar’s personal site](https://github.com/Kxnar/kxnar.github.io). This repository adds the standalone controls, saved views, PNG export, split C kernels, tests and benchmarks.

[minibrot]: https://kxnar.github.io/fractal-renderer/#f=mandelbrot&z=1.6e91&x=-0.74421342708911770972534020038299494799651435442761796177712487795435126346555871225104043221871607330692680866624191290553466857299091303186&y=0.13160516077378025895774639906187969950110035797817679104474842514182878132610781675659969828244279807969819714199091015122982860899837560115
[dive]: https://kxnar.github.io/fractal-renderer/#dive=period-148
