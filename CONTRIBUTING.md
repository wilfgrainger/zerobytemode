# Contributing

Thank you for improving ZeroByteMode.

## Product invariant

ZeroByteMode has one open edition. Contributions must not add accounts, paid tiers, checkout, subscriptions, analytics, remote image processing or hidden feature gates.

## Development

Use Node.js 22 and npm, plus rustup and the `wasm-bindgen` CLI for the Rust engine (see the README).

```bash
npm ci
npm run build:engine
npm run dev
npm run check
(cd engine && cargo test --release)
```

## Pull requests

Keep changes small enough to review and include:

- the user outcome;
- the files and architecture boundaries changed;
- tests run and their result;
- screenshots for material visual changes;
- privacy or compatibility implications;
- recovery instructions.

Codec changes should include a real browser test, and encoder changes a fresh `npm run bench`. A new Rust dependency needs a permissive licence, an entry on the allowlist in `scripts/validate-repository.mjs` and `npm run licences`, as does any change to the npm dependencies, fonts or vendored code. Privacy claims must be supported by code and tests rather than marketing copy.

## Brand

The MIT licence covers the software. Forks are encouraged to use their own name and visual identity and must not imply endorsement by ZeroByteMode or its maintainers.
