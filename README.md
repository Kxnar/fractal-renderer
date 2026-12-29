# Fractal Renderer

Explore nine fractals in your browser, from a branching fern to the Mandelbrot set.

**[Open the live viewer](https://kxnar.github.io/fractal-renderer/)** · [Compare the renderers](https://kxnar.github.io/fractal-renderer/demo/) · [Explore this view][minibrot] · [Dive from the whole set][dive]

[![A miniature Mandelbrot set surrounded by gold and violet filaments at 1.6 × 10⁹¹ magnification](docs/images/period-148.png)][minibrot]

*Seahorse Valley at 1.6 × 10⁹¹ magnification, exported from WebGPU. Find it under **Locations → Period-148 minibrot**.*

- Zoom up to [10¹⁰⁰×](docs/deep-zoom.md#where-the-digits-go) with a high-precision centre.
- The viewer uses [WebGPU](docs/deep-zoom.md#which-code-draws-a-frame) and falls back to WebGL2, WebAssembly or JavaScript.
- The [WASM renderer](docs/wasm-deep.md) matched **11,674 of 11,776** high-precision samples above 100,000×. Try **Locations → Tricorn coastline**.
- After the view settled, WebGPU matched the reference at **16,160 of 16,894 converged points** in the [original accuracy test](docs/deep-zoom.md#what-the-accuracy-test-measures).

Scroll or pinch to zoom and drag to pan. **Link** saves the exact view and **PNG** downloads the image. Use the arrow keys to switch fractals, Shift + arrows to pan and 0 to reset.

[Open the dive][dive] and press **Play**. Pause, go back up or drag to take over. [How it works](docs/deep-zoom.md#the-dive)

[![The final stretch of a live WebGPU dive to the Period-148 minibrot](docs/images/dive.webp)][dive]

## Run locally

Open `index.html` directly to use the GPU or JavaScript. No build or package install is needed.

To load WebAssembly on demand, run `python3 -m http.server -b 127.0.0.1` in the project folder and open `http://127.0.0.1:8000/`.

Open [the demo](http://127.0.0.1:8000/demo/) on the same server. Choose any of the nine fractals to compare the original JavaScript renderer with the optimisations available for that shape.

[How deep zoom works](docs/deep-zoom.md) · [Boundary tests](docs/sensitive-pixels.md) · [Performance and browser tests](docs/testing.md) · [Benchmark results](bench/results.md)

The renderer comes from [Kxnar’s personal site](https://github.com/Kxnar/kxnar.github.io). This repository adds the standalone controls, saved views, PNG export, split C kernels, tests and benchmarks.

[minibrot]: https://kxnar.github.io/fractal-renderer/#f=mandelbrot&z=1.6e91&x=-0.74421342708911770972534020038299494799651435442761796177712487795435126346555871225104043221871607330692680866624191290553466857299091303186&y=0.13160516077378025895774639906187969950110035797817679104474842514182878132610781675659969828244279807969819714199091015122982860899837560115
[dive]: https://kxnar.github.io/fractal-renderer/#dive=period-148
