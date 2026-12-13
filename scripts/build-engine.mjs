/**
 * Builds the first-party Rust engine (engine/) to WebAssembly for the compression worker.
 *
 * Steps: cargo (wasm32-unknown-unknown, release, locked) → wasm-bindgen (web target) →
 * binaryen wasm-opt. Output goes to src/engine-wasm/, which webpack bundles as a same-origin
 * asset. The output is generated, not committed: CI runs this script before every build.
 *
 * Requirements: rustup with the toolchain pinned in engine/rust-toolchain.toml and the
 * wasm-bindgen CLI at the exact version locked in engine/Cargo.lock.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const crate = join(root, "engine");
const outDir = join(root, "src", "engine-wasm");
const name = "zbm_engine";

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
// Strip machine-specific paths from panic messages so builds match across machines.
const rustflags = [
  `--remap-path-prefix=${cargoHome}=/cargo`,
  `--remap-path-prefix=${crate}=/engine`,
].join(" ");

run("cargo", ["build", "--release", "--locked", "--target", "wasm32-unknown-unknown"], {
  cwd: crate,
  env: { ...process.env, RUSTFLAGS: rustflags, CARGO_TERM_COLOR: "never" },
});

const rawWasm = join(crate, "target", "wasm32-unknown-unknown", "release", `${name}.wasm`);
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
run("wasm-bindgen", ["--target", "web", "--out-dir", outDir, "--out-name", name, rawWasm]);

const boundWasm = join(outDir, `${name}_bg.wasm`);
const boundSize = statSync(boundWasm).size;
const wasmOpt = join(root, "node_modules", ".bin", process.platform === "win32" ? "wasm-opt.cmd" : "wasm-opt");
run(wasmOpt, [
  "-O3",
  "--enable-bulk-memory",
  "--enable-nontrapping-float-to-int",
  "--enable-sign-ext",
  "--enable-mutable-globals",
  "--enable-reference-types",
  "--enable-multivalue",
  "--strip-debug",
  "--strip-producers",
  boundWasm,
  "-o",
  boundWasm,
]);

const optimised = readFileSync(boundWasm);
const sizes = {
  crateVersion: /^version = "([^"]+)"/m.exec(readFileSync(join(crate, "Cargo.toml"), "utf8"))?.[1],
  wasmBindgen: bindgenVersion,
  rustc: output("rustc", ["--version"], crate),
  bytes: {
    beforeWasmOpt: boundSize,
    afterWasmOpt: optimised.length,
    afterWasmOptGzip: gzipSync(optimised, { level: 9 }).length,
  },
};
writeFileSync(join(outDir, "build-info.json"), `${JSON.stringify(sizes, null, 2)}\n`);
console.log(
  `Rust engine built: ${sizes.bytes.beforeWasmOpt} B → ${sizes.bytes.afterWasmOpt} B after wasm-opt (${sizes.bytes.afterWasmOptGzip} B gzip)`,
);
