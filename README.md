# qixel

**Try it: [qixel.eu](https://qixel.eu)**

Halftone QR codes: your image, dithered into the code. Runs entirely in the browser.

Every module is split into 3×3 subpixels. The center subpixel always carries the QR bit;
inside the painted mask the eight around it carry the image, dithered with gradient-based
adaptive error diffusion (GAED, Chung et al. 2011). Error correction is always level H.

<p align="center"><img src="assets/home.webp" alt="qixel landing page with the 3D reel of example codes" width="900"></p>
<p align="center"><sub><b>Home.</b> A reel of eleven example codes turns in 3D: café Wi-Fi, trailhead map, museum audio
guide and more. Each one scans. The caption names what it is for, and the orange pencil opens that design in the
editor with every setting already in place. On phones the reel becomes a flat strip.</sub></p>

<p align="center"><img src="assets/editor.webp" alt="qixel editor showing the Customize step with a portrait inside a round QR code" width="900"></p>
<p align="center"><sub><b>Editor.</b> Six steps from left to right: Link, Image, Mask, Style, Customize, Save. Here
Vermeer's Girl with a Pearl Earring is dithered into a round version 6 code with dot pixels. The preview updates
as you change frames, pixel shapes and finder eyes. Everything runs in the browser; nothing is uploaded.</sub></p>

## Layout

    core/        C engine (freestanding, no libc) -> docs/qixel.wasm
      qixel.c      pipeline: tone map, GAED fields, pattern choice, constrained dither, auto mask
      qrcodegen.*  Project Nayuki's QR encoder (MIT), included as one translation unit
      libc/        header shims for the freestanding build
    docs/        the site, served as-is by GitHub Pages
      index.html   app: Home (3D showcase reel), Editor (six steps), More (about)
      design.html  design system showcase (uses the live CSS and engine)
      js/          main (state, pipeline, pages, UI), engine, frame (image + mask), design (frames, eyes,
                   dots, canvas + SVG painters), showcase (landing designs), reel (Home's 3D reel), store (saved state),
                   export, ui, log
      css/         qixel.css (design system), app.css (layout)
      img/show/    grayscale showcase illustrations, tuned for 1-bit
    assets/      README screenshots
    tools/       serve.py (dev server), render.mjs (engine in Node), decode.py (ZXing/OpenCV scan test)
    build.ps1    compiles the engine

## Build

Needs clang with the wasm32 target and wasm-ld (LLVM 15+). No Emscripten.

    ./build.ps1

`docs/qixel.wasm` is committed, so the site deploys without a build step. Rebuild after
changing anything in `core/`.

## Run locally

    python tools/serve.py

then open http://localhost:2323, or this machine's LAN address from a phone. It is a plain static
server that tells browsers to revalidate every file, so phones never run stale scripts or icons.
(`.claude/launch.json` has the same command.)

## Deploy (GitHub Pages)

1. Push this repository to GitHub.
2. Settings → Pages → Build and deployment → Source: *Deploy from a branch*, branch `main`, folder `/docs`.
3. `docs/CNAME` already names `qixel.eu`; confirm it as the custom domain in the same screen,
   then point the domain's DNS at GitHub Pages (A records to 185.199.108–111.153, or a CNAME
   for `www` to `<user>.github.io`). Delete `docs/CNAME` to serve from `<user>.github.io/<repo>/`
   instead; all paths are relative.

## Debugging

The app keeps a log buffer from boot, invisible to users.

- `?debug` in the URL, or `qixel.debug()` in the console: print log lines live (persists in localStorage).
- `qixel.logs()`: everything logged so far (stage timings, chosen mask pattern, tone range, auto-mask kind, errors).
- `qixel.state`: current app state. `qixel.flush()`: run the render pipeline now. `qixel.engine`, `qixel.mask`: live engine and mask objects.
- `qixel.design({ frame: 'badge', dots: true, ring: 'leaf' })`: change the design and re-render; returns the layout.
- `qixel.png(3)`: the design as a canvas at 3 px per subpixel, for scan tests; `qixel.png(3, i)` renders showcase `i`. Showcase looks in `js/showcase.js` set their own `version` (5–10); the Edit button under the Home caption loads one into the editor. `#editor` and `#more` link straight to those pages. Touch phones start the reel as a flat strip; elsewhere it watches its frame rate and goes flat when it lags; `qixel.flatReel()` forces it.
- Saved state: the editor and UI live in `localStorage['qixel']` (one JSON string, image as WebP). `localStorage.removeItem('qixel')` starts fresh.

## Verifying scans

    node tools/render.mjs out.pgm https://qixel.eu 10 disc
    python tools/decode.py out.pgm        # pip install zxing-cpp opencv-python

`decode.py` reads each code sharp, blurred, downscaled and tilted. ZXing (`Z`) is the
reference; OpenCV's detector (`C`) is known to struggle with halftone codes.

## AI usage

qixel was built with [Claude Code](https://claude.com/claude-code), Anthropic's coding agent. I gave it my own
implementation of the halftone dithering algorithm as a starting point; Claude ported it to C, extended it, and
wrote the WebAssembly bridge, the interface, the example designs and these docs. I set the direction and the
design, tested everything in the browser and on my phone, and decided what stayed. Commits made with Claude
carry a `Co-Authored-By: Claude` line.
