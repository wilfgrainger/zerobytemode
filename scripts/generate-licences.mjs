/**
 * Writes public/licenses.txt: the notices for everything compiled into the shipped
 * WebAssembly codecs, read from the crate sources that Cargo.lock pins.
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

/** The notice texts that apply to one crate. */
function textsFor(crate) {
  let files = readdirSync(crate.dir)
    .filter((name) => NOTICE_FILE.test(name) && statSync(join(crate.dir, name)).isFile())
    .sort();
  // Where MIT is one of the alternatives, it is the licence ZeroByteMode takes.
  if (/\bMIT\b/.test(crate.licence) && /( OR |\/)/.test(crate.licence) && files.some((f) => /mit|\.txt$/i.test(f))) {
    files = files.filter((f) => !/apache|cc0|zlib|unlicense|copying/i.test(f));
  }
  if (files.length) {
    // Trailing spaces in upstream files would fail `git diff --check`.
    return files.map((name) =>
      readFileSync(join(crate.dir, name), "utf8").replaceAll("\r\n", "\n").replace(/[ \t]+$/gm, "").trim(),
    );
  }
  if (!/\bMIT\b/.test(crate.licence)) {
    throw new Error(`${crate.name} ${crate.version} (${crate.licence}) ships no licence file; add its notice`);
  }
  const holders = crate.authors.length ? crate.authors.join(", ") : `the ${crate.name} developers`;
  return [mit(holders.replace(/\s*<[^>]*>/g, ""))];
}

export function noticesText() {
  const crates = linkedCrates();
  const texts = new Map();
  for (const crate of crates) {
    for (const text of textsFor(crate)) {
      const key = text.replace(/\s+/g, " ");
      if (!texts.has(key)) texts.set(key, { text, users: new Set() });
      texts.get(key).users.add(`${crate.name} ${crate.version}`);
    }
  }
  const std = "Rust standard library (includes dlmalloc and compiler-builtins)";
  const sections = [...texts.values(), { text: mit("The Rust Project Contributors"), users: [std] }];
  const rule = "=".repeat(96);
  return `ZeroByteMode: third-party notices
${rule}

ZeroByteMode is MIT licensed. Its image codecs are WebAssembly modules compiled from the
first-party zbm-engine crate (MIT) and the open-source Rust crates listed here. Where a crate
offers a choice of licences that includes MIT, ZeroByteMode uses it under the MIT licence.
Generated from engine/Cargo.lock by scripts/generate-licences.mjs.

This software is based in part on the work of the Independent JPEG Group.
(The JPEG encoder is mozjpeg-rs, a Rust port of MozJPEG and libjpeg-turbo.)

The WebP encoder is a port of libwebp (Google); the AVIF encoder is rav1e, distributed with the
Alliance for Open Media Patent License 1.0. Their licence and patent texts are included below.

Components
${"-".repeat(10)}
${crates.map((c) => `${c.name} ${c.version}  [${c.licence}]  ${c.url}`).join("\n")}
${std}  [MIT OR Apache-2.0]  https://github.com/rust-lang/rust

${sections.map(({ text, users }) => `${rule}\nApplies to: ${[...users].join(", ")}\n${rule}\n\n${text}\n`).join("\n")}`;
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
