# ZeroByteMode architecture

## Product boundary

ZeroByteMode is a static browser application. Its deployable product boundary is the generated `out/` directory, hosted by GitHub Pages at `https://zerobytemode.com`.

There is no application server, account service, payment service, analytics service, database, image-upload endpoint, Cloudflare Worker or remote processing service.

## Runtime flow

```mermaid
flowchart LR
    User[User-selected image]
    FileAPI[Browser File API]
    UI[React queue and controls]
    Worker[Dedicated browser Web Worker]
    Codec[Open WASM codec]
    Blob[Local Blob URL]
    Download[Preview, file download or ZIP]

    User --> FileAPI --> UI --> Worker --> Codec --> Blob --> Download
```

All image bytes remain inside the browser process. The page passes `File` objects to `src/app/compressor.worker.ts`. The browser Web Worker selects or runs one of:

- the ZeroByte Rust engine (`engine/`, see below) for PNG;
- MozJPEG through `@jsquash/jpeg`;
- OxiPNG through `@jsquash/oxipng`;
- libwebp through `@jsquash/webp`;
- libavif through `@jsquash/avif`;
- the browser's native canvas encoder as a fallback.

## ZeroByte Rust engine

`engine/` is a first-party Rust crate compiled to WebAssembly (`wasm32-unknown-unknown`, wasm-bindgen `web` target, then binaryen `wasm-opt -O3`). `npm run build:engine` writes the generated module to `src/engine-wasm/`; webpack emits its `.wasm` as a hashed same-origin asset under `/_next/static/media/`, so it loads under the existing `connect-src 'self'` and `'wasm-unsafe-eval'` CSP. The generated files are not committed: both CI jobs install the pinned toolchain (`engine/rust-toolchain.toml`) and the checksum-verified wasm-bindgen release, run `cargo test`, and build the engine from source.

The browser still decodes images (createImageBitmap and OffscreenCanvas). The worker passes RGBA bytes, width, height and quality to the engine, which returns a complete PNG:

- `compressPng`: palette quantisation to at most 256 colours (16 at the lowest quality) with the exoquant quantiser and k-means refinement, Floyd–Steinberg dithering on fully opaque images, one exact transparent entry for fully transparent pixels, opaque pixels kept opaque, then the smallest bit depth, a filter-strategy search and maximum-effort zlib (miniz_oxide). Images with 256 colours or fewer are stored exactly. Quality 95 and above is lossless.
- `optimisePngLossless`: colour-type reduction (greyscale, dropped alpha, exact palette) with the same filter search.

It runs on one thread, uses no SharedArrayBuffer (GitHub Pages cannot send COOP/COEP headers), contains no C code and has no network, filesystem or browser-API bindings; `npm run repo:check` enforces this and the dependency allowlist.

Auto-pilot with PNG output runs the Rust engine and lossless OxiPNG on the same decoded pixels and keeps the Rust PNG only if it is exact and smaller, or at most 85% of the OxiPNG size with a PSNR of at least `20 + 10 × quality` dB (`src/lib/rust-engine.ts`). At quality 95 and above it does not quantise. The worker reports which engine produced the result and what it was compared with.

Licences: the engine is MIT. Its runtime dependencies are exoquant (MIT), miniz_oxide (MIT/Zlib/Apache-2.0), crc32fast and wasm-bindgen (MIT/Apache-2.0). libimagequant (`imagequant`) was not used: it is GPL-3.0-or-later (or commercial), so shipping it would place the distributed application under the GPL, which this MIT repository does not do. quantette (MIT/Apache-2.0) was not used because it does not handle alpha. oxipng was not used inside the engine because it requires libdeflate, which is C. AVIF stays on libavif: in Node, rav1e via ravif (1.3 MB WASM) took 8.1 s for a 1920×1080 image at speed 6 against 2.4 s for the bundled libavif.

## Output

The browser Web Worker returns a `Blob`. The main thread creates an in-memory object URL for preview and download. ZIP archives are assembled locally with JSZip.

## State and privacy

Queue, settings and output URLs live only in React memory. The application does not write account cookies, local storage, session storage or IndexedDB. Reloading the page clears the current work.

GitHub Pages receives ordinary requests for the static HTML, JavaScript, CSS, images and WASM assets. It does not receive the user's selected image files, filenames, compression settings or generated outputs.

## Interface

The page is a photographer's light table: a picker over a pixel-block picture drawn in code, settings on a plain surface, and each queued image as a frame on a film strip with its bytes printed as edge code. Once the queue has files the picker is one "Add more images" row, and below 1024px the settings fold behind a "Settings" button. `src/app/page.tsx` only composes; the parts live in `src/components/`:

| Path | Holds |
| --- | --- |
| `compressor/use-compressor.ts` | Queue, worker, cancel/restart, downloads, ZIP, object URL cleanup |
| `compressor/intake.ts`, `compressor/format.ts` | Rejection messages (by name and content) and the wording of sizes and choices |
| `drop-zone.tsx`, `settings-panel.tsx`, `film-strip.tsx`, `frame.tsx`, `action-dock.tsx` | The tool |
| `preview-dialog.tsx` | Native `<dialog>` with the before/after split and its keyboard-operable handle |
| `why-rust.tsx`, `why-rust-data.ts`, `privacy-note.tsx`, `release-status.tsx` | Codec list, benchmark table, privacy facts and release provenance |

A queued or encoding thumbnail is drawn as 8x blocks and resolves to the real output when that file finishes (`developing-thumb.tsx`); with reduced motion it swaps directly.

The red ring marks a winner only: Auto-pilot compared two PNG encoders and the one kept is smaller than the input. The line under it gives both sizes. The worker reports the discarded Rust PNG's size only in its `Rust engine: N B …` log line, which `use-compressor.ts` reads; a field in `engineDetail` would be sturdier.

Glass controls come from Liquid Glass UI (vendored unmodified in `src/components/liquid-glass/`), with UI SDK for keyboard and ARIA behaviour. They are limited to Choose images / Add more images, the quality preset (a radio group), Compress, the "Batch actions" toolbar and the compare handle. One shared WebGL2 context draws them from a local snapshot of the page's own DOM and makes no network request. The dock is a solid bar, sticky within the film's column, so no text reads through it and it rests under the last frame. `Clear` stays pinned at its right end: when the Compress button left the bar, `Clear` used to slide from under a click. Glass is not told when something beneath it changes, so `repaint-glass.ts` sends the kit's `glass-measure` event after the queue or the split moves. Without WebGL2 the controls keep a solid CSS look; with reduced motion their movement stops.

Fonts are Schibsted Grotesk (text) and Doto (byte figures), self-hosted from `src/app/fonts/`.

## Browser security controls

The document CSP:

- limits network connections to same-origin assets and local `blob:` objects;
- blocks forms and embedded objects;
- permits local Blob images and same-origin browser Web Workers;
- permits the WebAssembly execution required by the codecs;
- contains no analytics, email, payment or application-service origins.

Browser tests fail if account, checkout or external application requests appear.

## Deployment

`npm run build` creates `out/`. GitHub Actions validates that exact artifact with dependency audit, repository invariants, lint, TypeScript, browser checks and codec tests. The workflow then uploads `out/` with the official GitHub Pages artifact action and deploys it through the `github-pages` environment.

`public/CNAME` contains `zerobytemode.com` and is copied into the static output. No Wrangler file, Worker script, runtime secret or secondary deployment platform is required.

## Release history and recovery

Production changes are merged into `main` through ordinary pull requests. Recovery means restoring a known-good tree, rerunning the release gate and deploying the same `out/` artifact through GitHub Pages. There is no database migration, secret rotation or secondary application service to coordinate.
