# ZeroByteMode progress

Updated: 26 December 2026

## Current release

- The production site is a static GitHub Pages deployment at `https://zerobytemode.com`.
- Cloudflare Worker deployment configuration is not part of the repository or product architecture.
- `main` remains the deployed release while reliability candidate PR `#58` is independently validated.
- Expected live markers remain `Private by design`, `Local session`, `Compress images`, and the dark `ZB` brand mark.

## Mission

ZeroByteMode is one complete open-source image compressor that runs locally in the browser: no upload service, account, analytics, payment or paid feature tier.

## Product boundary

- Static Next.js export hosted by GitHub Pages at `https://zerobytemode.com`.
- GitHub Actions validates and deploys the exact generated `out/` artifact.
- JPEG, PNG, WebP and AVIF processing runs in a browser Web Worker.
- Rust codecs (mozjpeg-rs, libwebp-rs, ravif/rav1e and the first-party PNG engine), compiled to WebAssembly, encode every output format; the browser encoders are a fallback.
- Batch queues, quality controls, previews, individual downloads and ZIP export are available to everyone.
- Image content, filenames and generated files are not sent to an application service.
- `public/CNAME` is the custom-domain source and `out/` is the deployable application unit.
- No Worker runtime, Wrangler configuration, backend, API or remote processing service is part of the product.

## Retro hardware redesign (branch `claude/bold-redesign-1797196744560`)

- Owner verdict on the previous look: "weak", then "AI sloppy". The page is now a retro-modern device panel: warm off-white chassis, ink hairlines, one safety-orange signal colour, monospace silkscreen labels and a dark LCD with DSEG seven-segment readouts (IN, OUT, SAVED %, TIME ms).
- Tool first: on a 390×844 phone the headline, the readout and the Choose images keycap are above the fold (keycap bottom at about 590px). Filler hero card, slogan headline, stat grid and "how it works" cards are gone; privacy proof is a short footer section.
- Liquid Glass is used only where there is something behind it: the orange Choose images keycap (clear glass with `--glass-tint`), the quality preset selector and a smoked transport bar (Compress batch, Download ZIP, Clear) that floats over the queue thumbnails, fixed at the bottom on phones and sticky on desktop. Queue rows stay plain CSS.
- Engine module (full-width band on desktop): the ZeroByte Rust engine is the headline, with its description and six test-backed facts from `src/lib/rust-engine.ts`, the measured benchmark as an LCD figure (quality 82, synthetic 1280×720 photo-like fixture: 446,755 B against lossless OxiPNG's 1,425,524 B, 3.2× smaller at 34.3 dB, labelled as lossy against lossless), and a codec plate (Rust: ZeroByte engine, OxiPNG; C: MozJPEG, libwebp, libavif; JS: browser fallback) that lights the codecs used in the session. The engine picker renders `ENGINE_CHOICES`; result rows show a Rust/C engine tag and, for Rust encodes, palette size, PSNR and what Auto-pilot compared against.
- Per-file elapsed time is measured in the page (UI readout only); compression logic is unchanged.
- DSEG7 Classic Bold (OFL 1.1) is bundled from `src/app/fonts/` through the CSS build, so basePath builds work and no other origin is contacted.
- New mark (seven-segment "ZB" with an orange point), favicon, PWA icons, og-image and `#e7e4dc` theme colour.
- Evidence: `npm run repo:check`, lint (one existing warning in `playwright.local.config.ts`), typecheck, build, and Playwright 44 of 44 passed. A pixel-based contrast audit (text hidden, background sampled from the rendered page including over the glass) found no text under WCAG AA at 360, 390 and 1440px across empty and results states; no text under 12px, no target under 44px, no horizontal overflow at 360px.
- Risks: the glass needs WebGL2 (CSS fallbacks keep the same colours); the transport bar covers the bottom of the page on phones, so the page reserves bottom padding while a queue exists.
- Next: benchmark the Rust engine on a set of real, licence-clear photographs and replace the synthetic figure on the page with those numbers.

## Liquid Glass interface candidate (branch `wt/ui`)

- Redesigned page over a light colour-field backdrop. Buttons, the quality presets, the batch action and the summary cards use Liquid Glass UI (MIT, vendored unmodified in `src/components/liquid-glass/`); layout panels and queue rows are plain CSS so long queues add no glass surfaces.
- New dependencies: `@ui-sdk/core` and `@ui-sdk/react` pinned to `0.1.0-beta.13` (Apache-2.0, no transitive dependencies, no network code). The glass draws from one shared WebGL2 context and falls back to plain CSS without WebGL2; reduced motion freezes it.
- Format and engine stay native `<select>` controls and quality stays a native range input, so keyboard use and the codec tests are unchanged.
- Outputs larger than their input show a warning on the row and in the results banner.
- Social preview `public/og-image.png` (1200×630, `summary_large_image`), `public/favicon.ico` and maskable manifest icons were generated locally.
- Production CSP no longer allows `unsafe-eval` or Blob workers; `next dev` still adds `unsafe-eval` for its source maps.
- `next` and `eslint-config-next` are 16.5.1; `npm audit --audit-level=high` is clean (moderate `minimatch` findings remain in lint tooling only).
- Evidence: `npm run check` passes (Playwright 28 of 28 with a local Chromium override), and a pixel-based contrast audit of 217 text elements at 1440px and 360px finds none under WCAG AA.
- Risk: UI SDK is a beta package; the glass needs WebGL2 for its full look and costs a DOM snapshot per surface.

## Reliability candidate

PR `#58` hardens the complete local journey without changing the hosting or privacy architecture:

- Explicitly rejects unsupported and MIME-conflicting files instead of silently staging them.
- Captures output settings when a batch starts so later control changes cannot affect in-flight work.
- Keeps fixed codecs aligned with their real output format and preserves AVIF in Auto mode.
- Reports the encoder or fallback that actually produced every result.
- Reports outputs as smaller, larger or unchanged without negative “savings” wording.
- Cancels an active batch safely and restarts the local worker without discarding the queue.
- Creates ZIP files directly from in-memory Blob objects and preserves duplicate names safely.
- Traps and restores keyboard focus in the visual comparison dialog.
- Tightens `connect-src` to the application origin while retaining local Blob image previews.

## Compression validation

Known-good release head `30dff51b3a873fdddc4046ac9687b018a114d974` passed workflow run `#37` (`30622835754`) with 17 Chromium tests and evidence artifact `8790145112`.

The reliability candidate expands the suite to 25 browser and deterministic decision tests. Its release gate covers:

- locked dependency installation and high-severity audit;
- repository architecture invariants and whitespace;
- ESLint, strict TypeScript and static export;
- real MozJPEG, OxiPNG, libwebp, libavif and browser-native output validation;
- Auto-pilot format selection and AVIF round-trip compression;
- quality response, mixed-batch ZIP output and corrupt-input handling;
- unsupported MIME rejection, fixed codec/format coherence and safe duplicate filenames;
- narrow mobile layout, keyboard focus management, no external requests, cookies or identity state.

Real 320×240 fixture results at quality 82 remain:

| Path | Input | Output | Reduction | Result |
| --- | ---: | ---: | ---: | --- |
| MozJPEG | 102,534 B PNG | 18,126 B JPEG | 82% | Valid JPEG, dimensions preserved |
| OxiPNG | 168,070 B PNG | 39,150 B PNG | 77% | Valid PNG, dimensions preserved |
| libwebp | 102,534 B PNG | 10,522 B WebP | 90% | Valid WebP, dimensions preserved |
| libavif | 102,534 B PNG | 10,596 B AVIF | 90% | Valid AVIF, dimensions preserved |
| Browser JPEG | 102,534 B PNG | 15,967 B JPEG | 84% | Valid JPEG, dimensions preserved |

## Team decision

- **Jared:** improve the real completion path, not decorate an already credible interface.
- **Richard:** centralise compression decisions so UI and worker contracts cannot drift.
- **Dinesh:** make every failure, fallback and batch outcome legible to the user.
- **Gilfoyle:** remove unnecessary Blob network permission and keep all output handling in memory.
- **Jian-Yang:** reject disguised unsupported files and duplicate ZIP names before they become user data-loss bugs.
- **Cave Pony:** one local queue, one worker, one honest result path.

## Repository history

The public release began as one parentless commit on `main`. Subsequent product updates are small, reviewable and release-focused; legacy Jules, Copilot, Palette, Sentinel, Bolt, auth and remote-worker branches are not part of the public product architecture.

## Release and rollback

Every push to `main` runs the complete validation suite and deploys the exact static artifact through GitHub Pages. Normal rollback means restoring a known-good tree and redeploying it. The retired account, payment, Cloudflare Worker and remote-processing architecture must not be restored.

## Next highest-value action

Complete the PR `#58` quality gate and independent review. Once explicitly approved, merge it to `main`, allow the existing GitHub Pages workflow to deploy the exact artifact, then verify the live compression journey at `zerobytemode.com`.

## Compression core hardening (branch `wt/review`)

- Worker flattens transparency onto white for JPEG output (was black), applies EXIF orientation explicitly, sniffs real format from magic bytes, rejects empty/HEIC/oversized (>100 MP, read from the header before decoding) files with clear errors, keeps animated PNG/WebP/AVIF originals, retains the original when a same-format re-encode (including via fallback) is not smaller, serialises jobs, and falls back to the bundled WebP/AVIF codec when the browser cannot encode them.
- Filenames: Windows-reserved characters/device names, bidi overrides and over-long names are neutralised; only real image extensions are stripped from the stem.
- Evidence: 43 Chromium tests (new `tests/worker.spec.ts` drives the worker directly, independent of UI selectors).
- Remaining: `npm audit` reports a critical `next` advisory set (self-hosted/server features, not used by a static export) plus transitive highs; fixing needs a Next bump outside the pinned range.

## ZeroByte Rust engine (branch `claude/rust-engine-1797196991`)

- New first-party crate `engine/` (MIT), compiled to WebAssembly and exposed to the worker as engine id `rust` ("ZeroByte Rust engine"). API: RGBA bytes + width + height + quality → complete PNG plus palette size, PSNR and an exact/lossy flag. Decoding stays with createImageBitmap/OffscreenCanvas.
- Lossy PNG: exoquant palette (≤256 colours; 16 at quality 1) refined with k-means, Floyd–Steinberg dithering on opaque images only, one exact transparent entry, opaque pixels never mapped to translucent entries, smallest bit depth, filter-strategy search, miniz_oxide level-10 zlib. ≤256-colour images are stored exactly; quality ≥95 is lossless.
- Licence decision: `imagequant` is GPL-3.0-or-later/commercial and would make the shipped app GPL, so it is not used; `quantette` has no alpha support; `oxipng` needs libdeflate (C), so the engine has its own pure-Rust PNG writer and OxiPNG stays available through `@jsquash/oxipng`. All engine runtime dependencies are MIT/Apache/Zlib.
- AVIF stays on libavif: ravif/rav1e compiled to 1.3 MB WASM and took 8.1 s for 1920×1080 at speed 6 in Node, against 2.4 s for the bundled libavif.
- WASM: 183,036 B from wasm-bindgen → 149,609 B after `wasm-opt -O3` → 70,230 B gzip. Single-threaded, no SharedArrayBuffer.
- Auto-pilot PNG output encodes with Rust and lossless OxiPNG from the same pixels and keeps the Rust PNG only when exact and smaller, or ≤85% of the OxiPNG size with PSNR ≥ `20 + 10 × quality` dB. The worker reports `engineUsed` (`rust`, `rust-lossless`, `oxipng`, `oxipng-fallback`) and `engineDetail` (colours, PSNR, comparison, kept).
- Build: `npm run build:engine` (cargo → wasm-bindgen 0.2.130 → binaryen 132 `wasm-opt`). Output in `src/engine-wasm/` is generated, not committed; both CI jobs install Rust 1.97.0 and the checksum-verified wasm-bindgen release and build it from source. Two local builds with different wasm-bindgen binaries produced byte-identical WASM.
- Evidence: 9 Rust unit tests (`cd engine && cargo test --release`), 9 new Playwright tests in `tests/rust-engine.spec.ts`; full suite 53 of 53 passed; repo check, lint, typecheck, static export, `git diff --check` and `npm audit --audit-level=high` clean.

Benchmark (Chromium, worker round-trip after a warm-up per engine, quality 82; synthetic deterministic fixtures drawn in `tests/rust-engine.spec.ts`; PSNR over premultiplied RGB + alpha):

| Fixture | Input PNG | Rust lossy PNG | OxiPNG lossless | MozJPEG |
| --- | ---: | ---: | ---: | ---: |
| Photo-like 480×320 | 344,766 B | 84,623 B, 546 ms, 34.1 dB | 238,624 B, 269 ms | 9,633 B, 33 ms, 39.3 dB |
| Photo-like 1280×720 | 2,058,407 B | 446,755 B, 967 ms, 34.3 dB | 1,425,524 B, 1,395 ms | 36,403 B, 116 ms, 39.3 dB |
| Graphic 320×240 | 99,621 B | 31,063 B, 83 ms, 32.9 dB | 36,160 B, 406 ms | 16,913 B, 23 ms, 34.4 dB |
| Transparent 640×480 | 637,594 B | 66,346 B, 752 ms, 31.6 dB | 553,986 B, 745 ms | 21,187 B, 47 ms, 7.9 dB (no alpha) |

Reading: for PNG output the Rust engine is 2.8–8.4× smaller than lossless OxiPNG on photo-like and transparent images. JPEG remains far smaller for opaque photographs, and Auto-pilot keeps OxiPNG for the graphic fixture because the Rust PNG is only 14% smaller.

Remaining risks: exoquant 0.2.0 was last released in 2017 (pinned, small, no dependencies); fixtures are synthetic, not real photographs; the page (being redesigned separately) does not yet list the engine, so `engines.spec.ts` cannot drive it through the UI; third-party licence notices for the bundled WASM codecs, including the engine's dependencies, are not yet shipped with the static site.

Next highest-value action: render `ENGINE_CHOICES` and the Rust engine facts on the redesigned page, add a `rust` row to the `engines.spec.ts` UI matrix, then benchmark on a set of real, licence-clear photographs.

## Rust codecs for every format (branch `claude/rust-codecs-1798243067`)

Supersedes the C codecs described above, including the earlier "AVIF stays on libavif" finding (measured at speed 6; speed 9 at 10-bit matches libavif's size and time).

- Every output is encoded by Rust compiled to WebAssembly: JPEG mozjpeg-rs 0.10.0, WebP libwebp-rs 0.1.1 (lossy, and lossless at quality 100), AVIF ravif 0.13.0 / rav1e 0.8.1, palette and lossless PNG by `engine/`. One lazily loaded module per format. All `@jsquash` packages left the application; four remain as development-only benchmark baselines. Every linked crate is permissively licensed.
- The exoquant quantiser was replaced by a first-party one (OKLab, k-means with feedback): 12% smaller files and a higher SSIMULACRA2 score on the Kodak photographs at quality 82.
- Auto-pilot's `engineDetail` now carries both PNG sizes as `winner` and `loser` (`{ engine, size }`), so a discarded size no longer has to be read from a log line.
- `npm run bench` compares every encoder with the codec it replaced and writes `docs/BENCHMARKS.md` and `src/lib/benchmark.ts`; `public/licenses.txt` is generated by `npm run licences`. `repo:check` verifies both, the codec list in `src/lib/codecs.ts`, the licences of linked crates and that no C codec is imported.
- Evidence: 24 Rust tests; 82 of 82 Chromium tests (new `tests/codecs.spec.ts` decodes every encoder's output, including 1×1 and single-row images, transparency, fallbacks and lazy loading); repo check, lint, typecheck, static export and `git diff --check` clean; `npm audit --audit-level=high` passes (moderate advisories remain in the ESLint tool chain). Checked by hand, not by the suite: every codec encoded 12 MP and 24 MP images, and AVIF 39 MP (59 s).

Remaining risks: libwebp-rs is new (first release, little use) and has no WebAssembly SIMD, so lossy WebP takes 1.5 to 2 times as long as C libwebp and lossless WebP about 8 times as long on screenshot-like graphics (under 1 s at 1280×800); lossless PNG is 2–10% larger than OxiPNG; browsers without WebAssembly SIMD (before Safari 16.4) fall back to their native encoders; the AVIF quality map is calibrated on photographs; `src/app/page.tsx` still names the C codecs and shows old benchmark numbers.

Next highest-value action: the redesigned page should take codec names from `src/lib/codecs.ts`, figures from `src/lib/benchmark.ts` and Auto-pilot sizes from `engineDetail.winner`/`loser`, and link `/licenses.txt`.

## Contact sheet redesign (branch `claude/rust-redesign-1798243067`)

- Outcome: the retro panel is replaced by a light table and film strip. `page.tsx` is split into `src/components/`; DSEG, the LCD readout and the all-caps labels are gone. New mark, icons, favicon, social card and `#EDF1F4` theme colour.
- Behaviour kept: cancel, worker restart, ZIP, per-batch settings snapshot and object URL cleanup. Added: content sniffing at intake (renamed and empty files are refused by name), paste, and a one-line reason for each output. Cancel and the settings lock now hold for the whole batch instead of dropping out between two files.
- Evidence: 55 of 55 Chromium tests, repo check, lint, typecheck, static export and `git diff --check`. Looked at in Chromium at 360, 390, 820 and 1440 wide: no horizontal overflow, keyboard focus not hidden by the dock, solid controls without WebGL2. Sampled text contrast, labels over glass included, met AA at 390 and 1440.
- Product Owner review, round two: solid sticky dock, compact picker and settings once files are queued, a quantised picture in place of the random tiles, rings only on compared winners with both sizes stated, full-height preview on phones and a two-line headline at 390px.
- With the Rust codecs merged: "Why Rust" reads `codecs.ts` and `benchmark.ts` and states where Rust is slower or larger; both PNG candidates come from `engineDetail`; the dock is ink glass with no plate; the desktop batch figure is gone; encode time shows at every size; the footer links `/licenses.txt`.
- `scripts/validate-repository.mjs` now reads product markers and forbidden patterns from `src/components/` as well as the page.
- Remaining risks: not checked on a physical phone, Safari or Firefox.

Next highest-value action: end-to-end journeys for drag and drop, cancel, ZIP contents and the four viewport sizes.

## End-to-end journeys (branch `claude/rust-redesign-1798243067`)

- Outcome: `tests/e2e/` drives the 18 journeys through the real interface against the static export, checking downloaded bytes, decodes and ZIP entries. Every journey also fails on a console or page error or a request outside the origin. `app.spec.ts`, `engines.spec.ts` and `security.spec.ts` are folded into it and removed.
- Coverage: all of it in Chromium at 1440 wide; the responsive journeys again at 360, 390 and 820; the core journeys in Firefox and WebKit, in CI only. `npm run test:live` is an opt-in, read-only smoke of production.
- Fixed: keyboard focus was lost to the page body when Cancel or the Compress button left the dock.
- Evidence: the release gate, then two more full runs: 165 of 165 tests each time, 7 to 8 minutes a run on 4 cores. The CI job timeout is raised from 25 to 35 minutes.
- Remaining risks: Firefox and WebKit are unverified until CI runs them; no physical device; `test:live` passed against a local build only, and production still serves the previous design. With the network gone after loading, a first ZIP fails with a message and a first use of a codec falls back to the browser's encoder, because both load on demand.
- Seen, not changed: Remove still drops keyboard focus to the page body; choosing another format on a fixed-format engine returns the engine to Auto-pilot rather than locking the format.

Next highest-value action: read the first CI run for the Firefox and WebKit results and the job's duration.

## Product Owner acceptance fixes (branch `claude/rust-redesign-1798243067`)

- Outcome: "Why Rust" is rebuilt on film with Doto figures and grease-pencil rings (9.9× lossless PNG and 2.5× JPEG encode on the 6.3 MP composite, 2.8× smaller AVIF module, and 2.1× slower lossy WebP; the two speed wins were withdrawn later, see "Benchmark claims" below), downsides beside each. The AVIF row states quality 50 (10% larger) and speed 9 against 6. The full results stack on phones. Every produced file is ringed, and "Took N ms." stays together.
- Evidence: the release gate with 165 of 165 browser tests; screenshots looked at at 360, 390, 820 and 1440 wide.
- Data: `benchmark.ts` gains the 6.3 MP times, per-quality lossy size ratios and replaced module sizes. `bench/report.mjs` now emits them; the values were copied from the checked-in report and module files, not re-measured. `npm run bench -- --quick` ran through the changed generator.
- Remaining risks: the 6.3 MP times are a single encode of one composite; not checked on a physical phone, Safari or Firefox.

Next highest-value action: the next full `npm run bench` should reproduce the added fields (done, see "Benchmark claims" below).

## Pre-merge review fixes (branch `claude/rust-redesign-1798243067`)

- AVIF stays limited to 40 MP. The frame now says so and that WebP was written instead (or that the original was kept); Browser native AVIF over the limit fails with the same limit named.
- Finished thumbnails are not draggable, so a slip no longer queues a copy of the output.
- `public/licenses.txt` now also carries the font OFL texts, the glass kit and Distortion Waves notices, the bundled npm packages, the copies and polyfills Next.js ships, and Tailwind's base stylesheet. `repo:check` fails when it is stale.
- Remaining risks: the lists of build-only packages and of Next.js's vendored copies are written in `scripts/generate-licences.mjs`, so a Next.js upgrade needs a look at what it bundles; the glass kit credits glimm, Glisse, Glass HQ liquid-glass and Liquid Glass Studio, whose own licence texts are not in the repository and are credited by name only.

## Benchmark claims (branch `claude/rust-redesign-1798243067`)

- Outcome: the full `npm run bench` was rerun after JPEG chroma subsampling was made to follow quality; `benchmark.ts` and `docs/BENCHMARKS.md` are its output, including the fields that had been copied in by hand. At matched chroma, Rust JPEG files are about 1% larger than MozJPEG's at the same score (the earlier 2% saving came from 4:2:0).
- "Why Rust" headlines only like-for-like claims: 2.7× smaller AVIF module (gzip; the JPEG and WebP modules are 53% and 40% larger), 1% larger JPEG files, 2.1× slower lossy WebP. The JPEG and lossless PNG speed multiples are gone: Rust writes a fixed JPEG scan script where MozJPEG searches, and does less PNG compression work than OxiPNG level 3 (zlib 9 against libdeflate 11; a sampled filter choice only above 2 MB). Their times stay as unringed table rows with that caveat; AVIF times (speed 9 against 6) are unringed too.
- The report generator reads JPEG scan counts and chroma from the files both encoders wrote, fails if the sentence would stop being true, and now records the replaced modules' gzip sizes. The report no longer says OxiPNG tries every filter strategy (level 3 tries four).
- Evidence: the release gate; `tests/e2e/claims.spec.ts` covers the headlines, caveats, rings and module sizes.
- Remaining risks: timings are from one shared 4-core machine and move between runs (C WebP per photograph measured 47 ms and 64 ms); each 6.3 MP time is a single encode; the PNG caveat describes `engine/src/png/writer.rs` and OxiPNG's preset in words and must change with them.

Next highest-value action: time the large image more than once, and measure both JPEG encoders with scan search on, so the speed comparison can be like for like.
