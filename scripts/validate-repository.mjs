import { createHash } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";

import { isPermissive, linkedCrates, noticesText } from "./generate-licences.mjs";

const requiredFiles = [
  "LICENSE",
  "PRIVACY.md",
  "CONTRIBUTING.md",
  "AGENTS.md",
  "PROGRESS.md",
  "src/app/page.tsx",
  "src/app/compressor.worker.ts",
  "docs/ARCHITECTURE.md",
  "public/CNAME",
  "package-lock.json",
  "engine/Cargo.toml",
  "engine/Cargo.lock",
  "engine/rust-toolchain.toml",
  "engine/src/lib.rs",
  "scripts/build-engine.mjs",
  "scripts/generate-licences.mjs",
  "src/lib/rust-engine.ts",
  "src/lib/codecs.ts",
  "src/lib/benchmark.ts",
  "docs/BENCHMARKS.md",
  "bench/run.mjs",
  "bench/corpus.json",
  "public/licenses.txt",
];

const removedFiles = [
  ".Jules",
  ".jules",
  ".agents",
  ".cursorrules",
  ".spec",
  "tasks",
  "src/app/verify/page.tsx",
  "src/lib/constants.ts",
  "src/lib/cookies.ts",
  "src/app/components/SignInModal.tsx",
  "src/app/components/UpgradeEmailModal.tsx",
  "src/app/components/SupportModal.tsx",
  "worker",
  "wrangler.toml",
  "wrangler.jsonc",
  "pnpm-lock.yaml",
  "build.log",
  "CNAME",
  "public/_headers",
  "public/sw.js",
];

const exists = async (path) => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};

const failures = [];

for (const path of requiredFiles) {
  if (!(await exists(path))) failures.push(`Missing required file: ${path}`);
}

for (const path of removedFiles) {
  if (await exists(path)) failures.push(`Legacy release residue returned: ${path}`);
}

const packageJson = JSON.parse(await readFile("package.json", "utf8"));
const allDependencies = {
  ...packageJson.dependencies,
  ...packageJson.devDependencies,
};

for (const dependency of [
  "stripe",
  "@stripe/stripe-js",
  "wrangler",
  "@capacitor/core",
  "@capacitor/preferences",
]) {
  if (dependency in allDependencies) failures.push(`Forbidden dependency: ${dependency}`);
}

// The interface is page.tsx plus the components it composes. The vendored glass kit is third-party.
const componentFiles = (await readdir("src/components", { recursive: true }))
  .filter((path) => /\.tsx?$/.test(path) && !path.startsWith("liquid-glass"))
  .map((path) => `src/components/${path}`);

const sourceFiles = [
  "src/app/page.tsx",
  ...componentFiles,
  "src/app/layout.tsx",
  "src/app/robots.ts",
  "src/app/sitemap.ts",
  "src/app/compressor.worker.ts",
  "src/lib/rust-engine.ts",
  "src/lib/codecs.ts",
  "src/lib/benchmark.ts",
  "scripts/build-engine.mjs",
  "public/manifest.json",
  "package.json",
];
const source = (
  await Promise.all(sourceFiles.map((path) => readFile(path, "utf8")))
).join("\n");

for (const [label, pattern] of [
  ["Pro entitlement state", /\bisPro\b|zbm_pro_tier/i],
  ["checkout or billing integration", /create-checkout|billing portal|stripe\.com/i],
  ["magic-link authentication", /magic[- ]link|validate-session|session_token/i],
  ["remote email service", /resend\.com|RESEND_API_KEY/i],
  ["analytics", /googletagmanager|google-analytics|gtag\(/i],
  ["subscription Worker", /zerobytemode-subscriptions|NEXT_PUBLIC_WORKER_URL/i],
  ["Cloudflare deployment", /wrangler|workers\.dev|cloudflare/i],
  ["stale www canonical origin", /https:\/\/www\.zerobytemode\.com/i],
  ["unsupported frame-ancestors meta claim", /frame-ancestors/i],
  ["missing social preview asset", /opengraph-image\.png/i],
]) {
  if (pattern.test(source)) failures.push(`Forbidden ${label} found in shipped source`);
}

const page = (
  await Promise.all(["src/app/page.tsx", ...componentFiles].map((path) => readFile(path, "utf8")))
).join("\n");
for (const marker of [
  "No account. No paywall.",
  "All unlocked",
  "Download ZIP",
  "View source",
]) {
  if (!page.includes(marker)) failures.push(`Missing product marker: ${marker}`);
}

// The Rust engine is a pure computation over pixel buffers: no network, threads, filesystem,
// browser APIs or C code, and only permissively licensed dependencies.
const engineManifest = await readFile("engine/Cargo.toml", "utf8");
const dependencyTable = /\n\[dependencies\]\n([\s\S]*?)(?:\n\[|$)/.exec(engineManifest)?.[1] ?? "";
// The package name, which `package = "..."` may set apart from the key.
const engineDependencies = [...dependencyTable.matchAll(/^([a-z0-9_-]+)\s*=(.*)$/gim)].map(
  ([, key, value]) => /package\s*=\s*"([^"]+)"/.exec(value)?.[1] ?? key,
);
const allowedEngineDependencies = new Set(["libwebp-rs", "mozjpeg-rs", "ravif", "rgb", "wasm-bindgen", "zlib-rs"]);
for (const dependency of engineDependencies) {
  if (!allowedEngineDependencies.has(dependency)) {
    failures.push(`Rust engine dependency is not on the reviewed allowlist: ${dependency}`);
  }
}
if (!engineDependencies.includes("wasm-bindgen")) failures.push("Rust engine manifest could not be parsed");

// Judged on what is compiled into the wasm modules, not on everything Cargo.lock mentions.
// rayon is linked through rav1e; without wasm atomics it runs on the calling thread.
const engineCrates = linkedCrates();
const forbiddenCrates = new Set([
  "web-sys",
  "js-sys",
  "reqwest",
  "hyper",
  "tokio",
  "cc",
  "imagequant",
  "libdeflater",
  // AGPL or GPL image crates that are easy to pick up by mistake.
  "dssim-core",
  "zenavif",
  "zenjpeg",
  "zenquant",
  "zenwebp",
]);
for (const { name, version, licence } of engineCrates) {
  if (forbiddenCrates.has(name) || name.endsWith("-sys")) {
    failures.push(`Rust engine links a forbidden crate: ${name} ${version}`);
  }
  if (!isPermissive(licence)) {
    failures.push(`Rust engine links a crate without a permissive licence: ${name} ${version} (${licence})`);
  }
}
const engineSourceDir = "engine/src";
const engineSource = (
  await Promise.all(
    (await readdir(engineSourceDir, { recursive: true }))
      .filter((name) => name.endsWith(".rs"))
      .map((name) => readFile(`${engineSourceDir}/${name}`, "utf8")),
  )
).join("\n");
for (const [label, pattern] of [
  ["network access", /std::net|TcpStream|UdpSocket|reqwest|\bfetch\(|XMLHttpRequest|WebSocket/],
  ["threads or shared memory", /std::thread|rayon|SharedArrayBuffer|Atomics/],
  ["filesystem access", /std::fs|File::open|File::create/],
  ["browser API bindings", /web_sys|js_sys/],
  ["C code", /extern\s+"C"\s*\{|#\[link\(/],
]) {
  if (pattern.test(engineSource)) failures.push(`Forbidden ${label} found in Rust engine source`);
}

// Every codec is built from engine/: the JavaScript packages that wrap C codecs are
// benchmark baselines only and must not reach the application.
for (const dependency of Object.keys(packageJson.dependencies)) {
  if (dependency.startsWith("@jsquash/")) failures.push(`C codec wrapper shipped as a dependency: ${dependency}`);
}
for (const name of await readdir("src", { recursive: true })) {
  if (/\.(ts|tsx|mjs|js)$/.test(name) && !name.startsWith("engine-wasm")) {
    if (/from\s+["']@jsquash\/|import\(\s*["']@jsquash\//.test(await readFile(`src/${name}`, "utf8"))) {
      failures.push(`src/${name} imports a C codec`);
    }
  }
}

// What the site says about its codecs comes from what is actually built.
const engineVersion = /^version = "([^"]+)"/m.exec(engineManifest)?.[1];
const codecList = await readFile("src/lib/codecs.ts", "utf8");
const codecRows = [...codecList.matchAll(/crate: "([^"]+)",\n\s*version: "([^"]+)",\n\s*licence: "([^"]+)"/g)];
if (codecRows.length < 5) failures.push("src/lib/codecs.ts could not be parsed");
for (const [, crate, version, licence] of codecRows) {
  const built =
    crate === "zbm-engine"
      ? { version: engineVersion, licence: "MIT" }
      : engineCrates.find((c) => c.name === crate && c.version === version);
  if (built?.version !== version || built?.licence !== licence) {
    failures.push(`src/lib/codecs.ts does not match the build: ${crate} ${version} (${licence})`);
  }
}

if ((await readFile("public/licenses.txt", "utf8")).replaceAll("\r\n", "\n") !== noticesText()) {
  failures.push("public/licenses.txt is out of date: run npm run licences");
}

const benchmarkModule = (await readFile("src/lib/benchmark.ts", "utf8")).replaceAll("\r\n", "\n");
const benchmarkHash = createHash("sha256").update(benchmarkModule).digest("hex");
if (!(await readFile("docs/BENCHMARKS.md", "utf8")).includes(`benchmark.ts sha256: ${benchmarkHash}`)) {
  failures.push("src/lib/benchmark.ts and docs/BENCHMARKS.md differ: regenerate both with npm run bench");
}

// CI must build the engine with the toolchain and wasm-bindgen the crate pins.
const engineLock = await readFile("engine/Cargo.lock", "utf8");
const workflow = await readFile(".github/workflows/ci.yml", "utf8");
const toolchain = /channel = "([^"]+)"/.exec(await readFile("engine/rust-toolchain.toml", "utf8"))?.[1];
const lockedBindgen = /name = "wasm-bindgen"\nversion = "([^"]+)"/.exec(engineLock)?.[1];
if (!toolchain || !workflow.includes(`RUST_TOOLCHAIN: "${toolchain}"`)) {
  failures.push("CI RUST_TOOLCHAIN must match engine/rust-toolchain.toml");
}
if (!lockedBindgen || !workflow.includes(`WASM_BINDGEN_VERSION: "${lockedBindgen}"`)) {
  failures.push("CI WASM_BINDGEN_VERSION must match wasm-bindgen in engine/Cargo.lock");
}
if ((workflow.match(/npm run build:engine/g) ?? []).length < 2) {
  failures.push("Both CI jobs must build the Rust engine from source");
}

const layout = await readFile("src/app/layout.tsx", "utf8");
if (!layout.includes("connect-src 'self';")) {
  failures.push("CSP must limit network connections to the application origin");
}
if (/connect-src[^;]*(?:blob:|https?:|wss?:)/i.test(layout)) {
  failures.push("CSP must not permit Blob or external network connection targets");
}
if (!layout.includes("img-src 'self' data: blob:")) {
  failures.push("CSP must permit local Blob image previews");
}
if (!layout.includes("form-action 'none'")) failures.push("CSP must block form submission");
if (!layout.includes("object-src 'none'")) failures.push("CSP must block embedded objects");

const cname = (await readFile("public/CNAME", "utf8")).trim();
if (cname !== "zerobytemode.com") failures.push("public/CNAME must contain zerobytemode.com");

if (failures.length) {
  console.error(failures.map((failure) => `- ${failure}`).join("\n"));
  process.exit(1);
}

console.log("Repository matches the one-edition, local-only GitHub Pages architecture.");
