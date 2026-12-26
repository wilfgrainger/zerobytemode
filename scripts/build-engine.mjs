/**
 * Builds the first-party Rust engine (engine/) to WebAssembly for the compression worker.
 *
 * One module is built per output format (the crate has one Cargo feature each), so the
 * browser only downloads the codec a job needs. For each: cargo (wasm32-unknown-unknown,
 * release, locked, simd128) → wasm-bindgen (web target) → binaryen wasm-opt. Output goes to
 * src/engine-wasm/, which webpack bundles as same-origin assets. The output is generated, not
 * committed: CI runs this script before every build.
 *
 * Requirements: rustup with the toolchain pinned in engine/rust-toolchain.toml and the
 * wasm-bindgen CLI at the exact version locked in engine/Cargo.lock.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const crate = join(root, "engine");
const outDir = join(root, "src", "engine-wasm");

export const CODECS = ["png", "jpeg", "webp", "avif"];

const run = (command, args, options = {}) =>
  execFileSync(command, args, { stdio: "inherit", ...options });
const output = (command, args, cwd = root) =>
  execFileSync(command, args, { cwd, encoding: "utf8" }).trim();

const lock = readFileSync(join(crate, "Cargo.lock"), "utf8");
const lockedBindgen = /name = "wasm-bindgen"\nversion = "([^"]+)"/.exec(lock)?.[1];
if (!lockedBindgen) throw new Error("wasm-bindgen is missing from engine/Cargo.lock");

let bindgenVersion;
try {
  bindgenVersion = output("wasm-bindgen", ["--version"]).split(/\s+/)[1];
} catch {
  throw new Error(
    `wasm-bindgen CLI not found. Install it with: cargo install wasm-bindgen-cli --version ${lockedBindgen} --locked`,
  );
}
if (bindgenVersion !== lockedBindgen) {
  throw new Error(
    `wasm-bindgen CLI ${bindgenVersion} does not match the crate's ${lockedBindgen}. Install ${lockedBindgen}.`,
  );
}

const cargoHome = process.env.CARGO_HOME ?? join(process.env.HOME ?? "/root", ".cargo");
// Fixed-width SIMD is in every browser the app supports; a browser without it falls back to
// its native encoders. Remapping strips machine-specific paths from panic messages.
const rustflags = [
  "-C target-feature=+simd128",
  `--remap-path-prefix=${cargoHome}=/cargo`,
  `--remap-path-prefix=${crate}=/engine`,
].join(" ");

const rawWasm = join(crate, "target", "wasm32-unknown-unknown", "release", "zbm_engine.wasm");
const wasmOpt = join(root, "node_modules", ".bin", process.platform === "win32" ? "wasm-opt.cmd" : "wasm-opt");

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const modules = {};
for (const codec of CODECS) {
  run(
    "cargo",
    ["build", "--release", "--locked", "--target", "wasm32-unknown-unknown", "--no-default-features", "--features", codec],
    { cwd: crate, env: { ...process.env, RUSTFLAGS: rustflags, CARGO_TERM_COLOR: "never" } },
  );
  const name = `zbm_${codec}`;
  // The reset function lets the worker replace an instance after a trap or a huge image.
  run("wasm-bindgen", [
    "--target",
    "web",
    "--experimental-reset-state-function",
    "--out-dir",
    outDir,
    "--out-name",
    name,
    rawWasm,
  ]);

  const boundWasm = join(outDir, `${name}_bg.wasm`);
  const boundSize = statSync(boundWasm).size;
  // Threads are deliberately not enabled: wasm-opt rejects atomics and shared memory, so a
  // successful build proves the module cannot use them (GitHub Pages sends no COOP/COEP).
  run(wasmOpt, [
    "-O3",
    "--enable-bulk-memory",
    "--enable-nontrapping-float-to-int",
    "--enable-sign-ext",
    "--enable-mutable-globals",
    "--enable-reference-types",
    "--enable-multivalue",
    "--enable-simd",
    "--strip-debug",
    "--strip-producers",
    boundWasm,
    "-o",
    boundWasm,
  ]);

  const optimised = readFileSync(boundWasm);
  modules[codec] = {
    beforeWasmOpt: boundSize,
    bytes: optimised.length,
    gzip: gzipSync(optimised, { level: 9 }).length,
    brotli: brotliCompressSync(optimised).length,
  };
}

const info = {
  crateVersion: /^version = "([^"]+)"/m.exec(readFileSync(join(crate, "Cargo.toml"), "utf8"))?.[1],
  wasmBindgen: bindgenVersion,
  rustc: output("rustc", ["--version"], crate),
  modules,
};
writeFileSync(join(outDir, "build-info.json"), `${JSON.stringify(info, null, 2)}\n`);
for (const [codec, size] of Object.entries(modules)) {
  console.log(`Rust ${codec} module: ${size.bytes} B (${size.gzip} B gzip, ${size.brotli} B brotli)`);
}
