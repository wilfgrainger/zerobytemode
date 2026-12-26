/**
 * Writes public/licenses.txt: the notices for everything shipped. The crates compiled into the
 * WebAssembly codecs are read from the sources Cargo.lock pins; the fonts, vendored code and npm
 * packages of the site from src/ and from what package-lock.json installs.
 *
 *   npm run licences            regenerate the file
 *   ... -- --check              fail if the committed file is out of date (repo:check)
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const OUTPUT = join(root, "public", "licenses.txt");

const NOTICE_FILE = /^(licen[cs]e|copying|copyright|notice|patents|unlicense|third[-_]?party)/i;

const PERMISSIVE = new Set([
  "0BSD",
  "Apache-2.0",
  "Apache-2.0 WITH LLVM-exception",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BSL-1.0",
  "CC0-1.0",
  "ISC",
  "MIT",
  "Unicode-3.0",
  "Unlicense",
  "Zlib",
]);

/** True if the SPDX expression can be satisfied using permissive licences only. */
export function isPermissive(expression) {
  const tokens = expression.replaceAll("/", " OR ").match(/\(|\)|[^\s()]+/g) ?? [];
  let at = 0;
  const factor = () => {
    if (tokens[at] === "(") {
      at += 1;
      const value = either();
      at += 1; // ")"
      return value;
    }
    let id = tokens[at++];
    if (tokens[at] === "WITH") {
      id = `${id} WITH ${tokens[at + 1]}`;
      at += 2;
    }
    return PERMISSIVE.has(id);
  };
  const both = () => {
    let value = factor();
    while (tokens[at] === "AND") {
      at += 1;
      value = factor() && value;
    }
    return value;
  };
  const either = () => {
    let value = both();
    while (tokens[at] === "OR") {
      at += 1;
      value = both() || value;
    }
    return value;
  };
  return either() && at === tokens.length;
}

/**
 * The crates linked into the wasm modules: normal dependencies of the engine for
 * wasm32-unknown-unknown. Procedural macros and what only they use run at build time.
 */
export function linkedCrates() {
  const metadata = JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--manifest-path",
        join(root, "engine", "Cargo.toml"),
        "--format-version",
        "1",
        "--locked",
        "--filter-platform",
        "wasm32-unknown-unknown",
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] },
    ),
  );
  const packages = new Map(metadata.packages.map((p) => [p.id, p]));
  const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set();
  const walk = (id) => {
    if (seen.has(id) || packages.get(id).targets.some((t) => t.kind.includes("proc-macro"))) return;
    seen.add(id);
    for (const dep of nodes.get(id).deps) {
      if (dep.dep_kinds.some((k) => k.kind === null)) walk(dep.pkg);
    }
  };
  walk(metadata.resolve.root);
  seen.delete(metadata.resolve.root);
  return [...seen]
    .map((id) => packages.get(id))
    .map((p) => ({
      name: p.name,
      version: p.version,
      licence: p.license ?? "see licence file",
      authors: p.authors,
      url: p.repository ?? `https://crates.io/crates/${p.name}`,
      dir: dirname(p.manifest_path),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "en") || a.version.localeCompare(b.version, "en"));
}

const mit = (holders) => `MIT License

Copyright (c) ${holders}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** Trailing spaces in upstream files would fail `git diff --check`. */
const clean = (text) => text.replaceAll("\r\n", "\n").replace(/[ \t]+$/gm, "").trim();
const read = (...path) => clean(readFileSync(join(root, ...path), "utf8"));
const noticeFiles = (dir) =>
  readdirSync(dir)
    .filter((name) => NOTICE_FILE.test(name) && statSync(join(dir, name)).isFile())
    .sort();

/** The notice texts that apply to one crate. */
function textsFor(crate) {
  let files = noticeFiles(crate.dir);
  // Where MIT is one of the alternatives, it is the licence ZeroByteMode takes.
  if (/\bMIT\b/.test(crate.licence) && /( OR |\/)/.test(crate.licence) && files.some((f) => /mit|\.txt$/i.test(f))) {
    files = files.filter((f) => !/apache|cc0|zlib|unlicense|copying/i.test(f));
  }
  if (files.length) return files.map((name) => clean(readFileSync(join(crate.dir, name), "utf8")));
  if (!/\bMIT\b/.test(crate.licence)) {
    throw new Error(`${crate.name} ${crate.version} (${crate.licence}) ships no licence file; add its notice`);
  }
  const holders = crate.authors.length ? crate.authors.join(", ") : `the ${crate.name} developers`;
  return [mit(holders.replace(/\s*<[^>]*>/g, ""))];
}

/**
 * Production packages whose code is not in the deployed files: build and server tools, and the
 * Node streams that jszip's browser build swaps for a stub. Any other production package in
 * package-lock.json is listed, so a new dependency gets its notice without being asked for.
 */
const BUILD_ONLY = new Set([
  "@next/env",
  "@next/safe-image-optimization",
  "baseline-browser-mapping",
  "caniuse-lite",
  "client-only",
  "nanoid",
  "picocolors",
  "postcss",
  "source-map-js",
  "styled-jsx",
  "core-util-is",
  "inherits",
  "isarray",
  "process-nextick-args",
  "readable-stream",
  "safe-buffer",
  "string_decoder",
  "util-deprecate",
]);

/** The copies Next.js keeps of other packages and compiles into the browser's JavaScript. */
const NEXT_COPIES = [
  "buffer",
  "path-to-regexp",
  "process",
  "react",
  "react-dom",
  "react-server-dom-webpack",
  "scheduler",
];

/** One npm package as installed, with the licence files it ships. */
function npmPackage(name, licence) {
  const dir = join(root, "node_modules", name);
  const { version, license } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  let texts = noticeFiles(dir).map((file) => clean(readFileSync(join(dir, file), "utf8")));
  // jszip offers MIT or GPL in one file; ZeroByteMode takes MIT.
  if (name === "jszip") texts = texts.map((text) => clean(text.split(/^GPL version 3$/m)[0]));
  if (!texts.length) throw new Error(`${name} ${version} (${license}) ships no licence file; add its notice`);
  const url = `https://www.npmjs.com/package/${name}`;
  return { name: `${name} ${version}`, licence: licence ?? license, url, texts };
}

function npmPackages() {
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  const shipped = Object.entries(lock.packages)
    .filter(([path, p]) => path && !p.dev && !p.devOptional && !p.optional)
    .map(([path, p]) => [path.replace(/^.*node_modules\//, ""), p.license])
    .filter(([name]) => !BUILD_ONLY.has(name))
    .sort(([a], [b]) => a.localeCompare(b, "en"));
  // Tailwind is a development dependency, but its base stylesheet is part of the site's CSS.
  return [...shipped.map(([name, licence]) => npmPackage(name, licence)), npmPackage("tailwindcss")];
}

/** What the site ships besides the codecs: fonts, vendored code and JavaScript. */
function siteComponents() {
  const component = (name, licence, url, ...texts) => ({ name, licence, url, texts });
  const match = (text, pattern, what) => {
    const found = pattern.exec(text);
    if (!found) throw new Error(`${what} not found: check the notices in scripts/generate-licences.mjs`);
    return found[0];
  };

  const fonts = readdirSync(join(root, "src", "app", "fonts"))
    .filter((file) => file.endsWith("-LICENSE.txt"))
    .sort()
    .map((file) =>
      component(`${file.replace("-LICENSE.txt", "")} font`, "OFL-1.1", "src/app/fonts", read("src/app/fonts", file)),
    );

  // Two files of the glass kit are another author's, with the notice in their header.
  const wave = read("src/components/liquid-glass/glass-wave-model.ts");
  const waveNotice = match(wave, /^\/\/ MIT License\.[^\n]*(\n\/\/[^\n]*)*/m, "Distortion Waves notice");

  // Next.js copies one file of ready-made polyfills into the site, for browsers without modules.
  const polyfills = read("node_modules/next/dist/build/polyfills/polyfill-nomodule.js");
  const coreJsVersion = match(polyfills, /3\.\d+\.\d+(?=",mode:"global")/, "core-js version");
  const coreJsHolder = match(polyfills, /(?<=copyright:"© )[^"]+/, "core-js copyright");

  // pako's compression core is a port of zlib, which has its own notice.
  const deflate = read("node_modules/pako/lib/zlib/deflate.js");
  const zlibNotice = match(deflate, /^\/\/ \(C\)[^\n]*(\n\/\/[^\n]*)*/m, "zlib notice");
  const uncomment = (text) => clean(text.replace(/^\/\/ ?/gm, ""));

  const nextVersion = npmPackage("next").name;
  return [
    ...fonts,
    component(
      "Liquid Glass UI (vendored)",
      "MIT",
      "https://github.com/bilalgursen/liquid-glass",
      read("src/components/liquid-glass/LICENSE"),
    ),
    component(
      "Distortion Waves 0.1.0 (in the vendored glass controls)",
      "MIT",
      "https://github.com/Jakubantalik/Libraries.dev",
      uncomment(waveNotice),
    ),
    ...npmPackages(),
    ...NEXT_COPIES.map((name) =>
      component(
        `${name} (copy inside ${nextVersion})`,
        "MIT",
        "https://github.com/vercel/next.js",
        read("node_modules/next/dist/compiled", name, "LICENSE"),
      ),
    ),
    component(`core-js ${coreJsVersion} (polyfill)`, "MIT", "https://github.com/zloirock/core-js", mit(coreJsHolder)),
    component("whatwg-fetch (polyfill)", "MIT", "https://github.com/JakeChampion/fetch", mit("GitHub, Inc.")),
    component("object-assign (polyfill)", "MIT", "https://github.com/sindresorhus/object-assign", mit("Sindre Sorhus")),
    component("zlib (ported in pako)", "Zlib", "https://zlib.net", uncomment(zlibNotice)),
  ];
}

export function noticesText() {
  const crates = linkedCrates();
  const site = siteComponents();
  const texts = new Map();
  const add = (user, text) => {
    const key = text.replace(/\s+/g, " ");
    if (!texts.has(key)) texts.set(key, { text, users: new Set() });
    texts.get(key).users.add(user);
  };
  for (const crate of crates) {
    for (const text of textsFor(crate)) add(`${crate.name} ${crate.version}`, text);
  }
  const std = "Rust standard library (includes dlmalloc and compiler-builtins)";
  add(std, mit("The Rust Project Contributors"));
  for (const part of site) {
    for (const text of part.texts) add(part.name, text);
  }
  const rule = "=".repeat(96);
  return `ZeroByteMode: third-party notices
${rule}

ZeroByteMode is MIT licensed. Its image codecs are WebAssembly modules compiled from the
first-party zbm-engine crate (MIT) and the open-source Rust crates listed here. The rest of the
site is built with the fonts, components and JavaScript listed after them. Where one of these
offers a choice of licences that includes MIT, ZeroByteMode uses it under the MIT licence.
Generated by scripts/generate-licences.mjs from engine/Cargo.lock, package-lock.json and the
licence files in the sources they pin and in src/.

This software is based in part on the work of the Independent JPEG Group.
(The JPEG encoder is mozjpeg-rs, a Rust port of MozJPEG and libjpeg-turbo.)

The WebP encoder is a port of libwebp (Google); the AVIF encoder is rav1e, distributed with the
Alliance for Open Media Patent License 1.0. Their licence and patent texts are included below.

Components
${"-".repeat(10)}
${crates.map((c) => `${c.name} ${c.version}  [${c.licence}]  ${c.url}`).join("\n")}
${std}  [MIT OR Apache-2.0]  https://github.com/rust-lang/rust

Website: fonts, interface code and JavaScript
${"-".repeat(45)}
${site.map((c) => `${c.name}  [${c.licence}]  ${c.url}`).join("\n")}

The vendored glass controls also say that parts of them follow glimm by Noman Ijaz (glimm.dev),
Glisse (github.com/0kzh/glisse), Glass HQ's liquid-glass (github.com/Glass-HQ/liquid-glass) and
Liquid Glass Studio (github.com/iyinchao/liquid-glass-studio), each under the MIT licence.

${[...texts.values()].map(({ text, users }) => `${rule}\nApplies to: ${[...users].join(", ")}\n${rule}\n\n${text}\n`).join("\n")}`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = noticesText();
  if (process.argv.includes("--check")) {
    let committed = "";
    try {
      committed = readFileSync(OUTPUT, "utf8").replaceAll("\r\n", "\n");
    } catch {}
    if (committed !== text) {
      console.error("public/licenses.txt is out of date: run npm run licences");
      process.exit(1);
    }
    console.log("public/licenses.txt is up to date");
  } else {
    writeFileSync(OUTPUT, text);
    console.log(`Wrote public/licenses.txt (${text.length} characters)`);
  }
}
