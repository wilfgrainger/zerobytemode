# ZeroByteMode

**Open-source image compression. No uploads. No account. No paid tier.**

ZeroByteMode batch-compresses JPEG, PNG, WebP and AVIF files directly in a modern browser. Images are decoded and encoded inside a Web Worker using open WebAssembly codecs. The application has no image-upload endpoint, login system, payment provider, analytics tracker or application database.

## What everyone gets

- Unlimited local batch queues, bounded only by the device's available memory.
- Auto-pilot compression plus the ZeroByte Rust engine, MozJPEG, OxiPNG, libwebp, libavif and browser-native engines.
- The ZeroByte Rust engine: our own lossy PNG compressor (palette quantisation to at most 256 colours, transparency kept), written in Rust and compiled to WebAssembly from `engine/`.
- Output quality and format controls captured consistently for each batch.
- Clear unsupported-file errors, truthful encoder and fallback reporting, and honest size results.
- Individual downloads, keyboard-accessible visual comparison and collision-safe ZIP export.
- Batch cancellation and local worker recovery without uploading or losing the queue.
- Static deployment with no runtime application server or secret.

There is one edition. Nothing is unlocked by payment, cookies, query parameters or an account.

## How it works

```text
Local images
    │
    ▼
Browser File API
    │
    ▼
Web Worker ──> ZeroByte Rust engine or @jsquash WASM codec
    │
    ▼
In-memory Blob ──> preview / download / ZIP
```

The application may be hosted anywhere capable of serving static files. Hosting receives ordinary requests for the application assets; selected images are never submitted to it.

## Local development

Use Node.js 22 and npm. Building the app also needs the ZeroByte Rust engine, compiled from `engine/`: install [rustup](https://rustup.rs) (the toolchain in `engine/rust-toolchain.toml`, with the `wasm32-unknown-unknown` target, is selected automatically) and the matching `wasm-bindgen` CLI.

```bash
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm ci
npm run build:engine   # engine/ → src/engine-wasm/ (generated, not committed)
npm run dev
```

Run the complete release gate:

```bash
npm run check
```

Build the static site:

```bash
npm run build
# output: out/
```

## Repository structure

```text
src/app/page.tsx              Page composition
src/components/               Interface, local batch queue and vendored glass controls
src/app/compressor.worker.ts  Local Web Worker and WASM codecs
src/lib/compression.ts        File validation, batch decisions and safe output names
src/lib/rust-engine.ts        Rust engine labels, facts and the Auto-pilot PNG rule
engine/                       ZeroByte Rust engine (Rust crate, built to WebAssembly)
scripts/build-engine.mjs      cargo → wasm-bindgen → wasm-opt build for engine/
public/                       Static brand and application assets
tests/                        Browser, codec and local-boundary checks
docs/                         Architecture and product requirements
AGENTS.md                     Delivery and review contract
PROGRESS.md                   Verified release evidence and next action
```

## Privacy boundary

ZeroByteMode does not require an email address and does not include payment, analytics, authentication or remote image-processing services. ZIP creation consumes completed in-memory Blob objects directly; the content security policy limits network connections to the application origin. See [PRIVACY.md](PRIVACY.md) for the precise boundary.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Changes must preserve the local-only architecture and must not reintroduce feature gating, telemetry or remote file processing.

## Licence

Software in this repository is available under the [MIT licence](LICENSE). The ZeroByteMode name and logo are not granted for misleading endorsement or impersonation; forks should use their own identity.

## Credits

The glass controls in `src/components/liquid-glass/` are copied unmodified from [Liquid Glass UI](https://github.com/bilalgursen/liquid-glass) by Bilal Abdullah Gürşen (MIT licence, commit `ce60ac1`; see `src/components/liquid-glass/LICENSE`). Their behaviour layer comes from UI SDK (`@ui-sdk/core` and `@ui-sdk/react`, Apache-2.0, pinned to `0.1.0-beta.13`). The glass is drawn locally with WebGL2 from the page's own DOM; it makes no network requests and falls back to plain CSS when WebGL2 is unavailable; its movement stops when reduced motion is requested.

The text is set in Schibsted Grotesk and the byte figures in Doto, both under the SIL Open Font License 1.1 (see `src/app/fonts/SchibstedGrotesk-LICENSE.txt` and `src/app/fonts/Doto-LICENSE.txt`). The fonts are bundled by the build and served from the site's own origin.
