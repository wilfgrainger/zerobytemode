# ZeroByteMode progress

Updated: 13 December 2026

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
- MozJPEG, OxiPNG, libwebp and libavif WebAssembly codecs are available alongside browser-native encoding.
- Batch queues, quality controls, previews, individual downloads and ZIP export are available to everyone.
- Image content, filenames and generated files are not sent to an application service.
- `public/CNAME` is the custom-domain source and `out/` is the deployable application unit.
- No Worker runtime, Wrangler configuration, backend, API or remote processing service is part of the product.

## Retro hardware redesign (branch `claude/bold-redesign-1797196744560`)

- Owner verdict on the previous look: "weak", then "AI sloppy". The page is now a retro-modern device panel: warm off-white chassis, ink hairlines, one safety-orange signal colour, monospace silkscreen labels and a dark LCD with DSEG seven-segment readouts (IN, OUT, SAVED %, TIME ms).
- Tool first: on a 390×844 phone the headline, the readout and the Choose images keycap are above the fold (keycap bottom at about 590px). Filler hero card, slogan headline, stat grid and "how it works" cards are gone; privacy proof is a short footer section.
- Liquid Glass is used only where there is something behind it: the orange Choose images keycap (clear glass with `--glass-tint`), the quality preset selector and a smoked transport bar (Compress batch, Download ZIP, Clear) that floats over the queue thumbnails, fixed at the bottom on phones and sticky on desktop. Queue rows stay plain CSS.
- Engine module panel: "Rust-powered PNG optimisation" (OxiPNG is Rust today), a codec spec plate (Rust: OxiPNG; C: MozJPEG, libwebp, libavif; JS: browser fallback) that lights the codecs used in the session, a per-file Rust/C engine tag, and an OxiPNG bench figure taken from the codec evidence table below. `TODO(rust-engine)` markers in `src/app/page.tsx` show where the first-party Rust engine goes once `src/lib` exposes it.
- Per-file elapsed time is measured in the page (UI readout only); compression logic is unchanged.
- DSEG7/DSEG14 Classic Bold (OFL 1.1) are bundled from `src/app/fonts/` through the CSS build, so basePath builds work and no other origin is contacted.
- New mark (seven-segment "ZB" with an orange point), favicon, PWA icons, og-image and `#e7e4dc` theme colour.
- Evidence: `npm run repo:check`, lint (one existing warning in `playwright.local.config.ts`), typecheck, build, and Playwright 44 of 44 passed. A pixel-based contrast audit (text hidden, background sampled from the rendered page including over the glass) found no text under WCAG AA at 360, 390 and 1440px across empty and results states; no text under 12px, no target under 44px, no horizontal overflow at 360px.
- Risks: the glass needs WebGL2 (CSS fallbacks keep the same colours); the transport bar covers the bottom of the page on phones, so the page reserves bottom padding while a queue exists.
- Next: wire the Rust engine into `ENGINE_OPTIONS`, `engineLineage()`, `CODEC_PLATE` and the bench figure when it lands, using its own CI-measured numbers.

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
