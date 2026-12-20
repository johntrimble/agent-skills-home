// Bundle src/diagram.mjs with its npm dependencies into one file, copy the
// non-JS files it loads at runtime beside it, then smoke-test the result.
//
// The bundle needs patches to a few dependencies. Each one checks that the code
// it patches still looks as expected and fails with a pointer to the README
// section that explains it. See README.md before changing anything here.
import { parse } from "acorn";
import { simple as walk } from "acorn-walk";
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import subsetFont from "subset-font";

const out = process.argv[2];
if (!out) throw new Error("usage: node build.mjs <out-dir>");
const pkgDir = (name) => join("node_modules", name);

class PatchError extends Error {
  constructor(section, msg) {
    super(`${msg}\n  -> see skills/excalidraw-diagrams/README.md, "${section}"`);
  }
}

function replaceOnce(file, from, to, section) {
  const src = readFileSync(file, "utf8");
  if (src.split(from).length !== 2) throw new PatchError(section, `${file}: expected exactly one ${JSON.stringify(from)}`);
  return src.replace(from, () => to);
}

// ------------------------------------------------------------ dependency patches

const p = (...parts) => new RegExp(parts.join("[\\\\/]") + "$");

const patches = {
  name: "patches",
  setup(b) {
    // jsdom reads its default stylesheet from disk at load time.
    b.onLoad({ filter: p("jsdom", "lib", "jsdom", "living", "css", "helpers", "computed-style\\.js") }, (a) => {
      const css = readFileSync(join(pkgDir("jsdom"), "lib/jsdom/browser/default-stylesheet.css"), "utf8");
      const from = `fs.readFileSync(\n  path.resolve(__dirname, "../../../browser/default-stylesheet.css"),\n  { encoding: "utf-8" }\n)`;
      return { contents: replaceOnce(a.path, from, JSON.stringify(css), "jsdom stylesheet"), loader: "js" };
    });

    // jsdom resolves its sync-XHR worker script at load time.
    b.onLoad({ filter: p("jsdom", "lib", "jsdom", "living", "xhr", "XMLHttpRequest-impl\\.js") }, (a) => ({
      contents: replaceOnce(a.path, `require.resolve("./xhr-sync-worker.js")`, "null", "jsdom XHR worker"),
      loader: "js",
    }));

    // css-tree loads its JSON data through createRequire, which esbuild cannot follow.
    b.onLoad({ filter: p("css-tree", "lib", "(data|data-patch|version)\\.js") }, (a) => ({
      contents: replaceOnce(a.path, "const require = createRequire(import.meta.url);", "", "css-tree JSON data"),
      loader: "js",
    }));

    b.onLoad({ filter: p("@excalidraw", "utils", "dist", "prod", "index\\.js") }, (a) => ({
      contents: stripCjkFont(readFileSync(a.path, "utf8")),
      loader: "js",
    }));
  },
};

// Excalidraw inlines every font face as a woff2 data URL so it can embed fonts
// in exported SVGs. ~16 MB of that is one family: the CJK fallback (Xiaolai).
// Empty its face list and blank its data. See README "Removing the CJK font".
function stripCjkFont(src) {
  const section = "Removing the CJK font";
  const fail = (msg) => {
    throw new PatchError(section, `@excalidraw/utils: ${msg}`);
  };

  // Each face's data is its own lazy module:  var A,B=y(()=>{A="data:font/woff2;base64,..."});
  const dataDef = /var ([\w$]+),[\w$]+=[\w$]+\(\(\)=>\{\1="data:font\/woff2;base64,[A-Za-z0-9+/=]*"\}\)/g;
  const size = new Map([...src.matchAll(dataDef)].map((m) => [m[1], m[0].length]));
  if (size.size < 100) fail(`found ${size.size} inline font faces, expected 200+`);

  // Each family lists its faces:  X=[{uri:A,descriptors:{unicodeRange:"U+..."}},...]
  const families = [];
  for (const m of src.matchAll(/([\w$]+)=\[\{uri:/g)) {
    const start = m.index + m[1].length + 1;
    let depth = 0, i = start;
    for (; ; i++) {
      const c = src[i];
      if (c === '"') i = src.indexOf('"', i + 1);
      else if (c === "[" || c === "{") depth++;
      else if ((c === "]" || c === "}") && --depth === 0) break;
    }
    const body = src.slice(start, i + 1);
    const faces = [...body.matchAll(/\{uri:([\w$]+)(?:,descriptors:\{unicodeRange:"([^"]*)"\})?\}/g)];
    families.push({ start, end: i + 1, faces: faces.map((f) => ({ uri: f[1], range: f[2] ?? "" })) });
  }

  const big = families.filter((f) => f.faces.length > 50);
  if (big.length !== 1) fail(`expected one font family with 50+ faces (the CJK fallback), found ${big.length}`);
  const cjk = big[0];

  // Its faces must be CJK: most of each face's ranges at or above U+2E80.
  const highShare = (range) => {
    const cps = [...range.matchAll(/U\+([0-9a-f]+)/gi)].map((m) => parseInt(m[1], 16));
    return cps.length ? cps.filter((c) => c >= 0x2e80).length / cps.length : 0;
  };
  const cjkFaces = cjk.faces.filter((f) => highShare(f.range) >= 0.5).length;
  if (cjkFaces < cjk.faces.length * 0.9) fail(`the 50+ face family is not CJK (${cjkFaces}/${cjk.faces.length} CJK faces)`);

  // Its data must be read nowhere but that list. acorn-walk's Identifier
  // visitor sees reads only: not declarations, assignment targets, property
  // names or keys.
  const uris = new Set(cjk.faces.map((f) => f.uri));
  for (const u of uris) if (!size.has(u)) fail(`face ${u} has no inline data definition`);
  const reads = new Map();
  walk(parse(src, { ecmaVersion: "latest", sourceType: "module" }), {
    Identifier(n) {
      if (uris.has(n.name)) reads.set(n.name, (reads.get(n.name) ?? 0) + 1);
    },
  });
  for (const u of uris) {
    if (reads.get(u) !== 1) fail(`face data ${u} is read ${reads.get(u) ?? 0} times, expected once (in the face list)`);
  }

  const removed = [...uris].reduce((s, u) => s + size.get(u), 0);
  if (removed < 10e6) fail(`would remove only ${(removed / 1e6).toFixed(1)} MB; expected ~16 MB`);

  const patched = (src.slice(0, cjk.start) + "[]" + src.slice(cjk.end)).replace(dataDef, (m, v) =>
    uris.has(v) ? m.replace(/"data:font\/woff2;base64,[A-Za-z0-9+/=]*"/, '""') : m,
  );
  console.log(`  stripped CJK font: ${cjk.faces.length} faces, ${(removed / 1e6).toFixed(1)} MB`);
  return patched;
}

// ------------------------------------------------------------------------- build

mkdirSync(join(out, "fonts"), { recursive: true });

await build({
  entryPoints: ["src/diagram.mjs"],
  outfile: join(out, "diagram.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  minify: true,
  legalComments: "none",
  external: ["canvas"], // jsdom's optional peer
  // CommonJS dependencies require() Node built-ins; ESM output has no require.
  banner: { js: `import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);` },
  plugins: [patches],
  logLevel: "warning",
});

copyFileSync(join(pkgDir("@resvg/resvg-wasm"), "index_bg.wasm"), join(out, "resvg.wasm"));

// The fonts measure text and render previews. Full, they are 33 MB, mostly CJK
// in Excalifont; keep Latin, Greek, Cyrillic and common symbols.
const RANGES = [
  [0x20, 0x24f], [0x370, 0x3ff], [0x400, 0x4ff], [0x2000, 0x206f], [0x20a0, 0x20cf],
  [0x2100, 0x2bff], [0xfffd, 0xfffd],
];
const chars = RANGES.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCodePoint(a + i))).join("");
const fontsDir = join(pkgDir("@excalidraw/utils"), "dist/prod/assets");
for (const f of readdirSync(fontsDir).filter((f) => f.endsWith(".ttf"))) {
  const subset = await subsetFont(readFileSync(join(fontsDir, f)), chars, { targetFormat: "truetype" });
  writeFileSync(join(out, "fonts", f), subset);
}

// ---------------------------------------------------------------- smoke test

// Pack, check and preview a scene with Latin and CJK text through the built
// skill. Needs a Node the skill supports; DIAGRAM_NODE picks one.
const node = process.env.DIAGRAM_NODE || "node";
const [maj, min] = spawnSync(node, ["-p", "process.versions.node"], { encoding: "utf8" }).stdout?.split(".").map(Number) ?? [];
if (!(maj >= 23 || (maj === 22 && min >= 13) || (maj === 20 && min >= 19))) {
  console.warn(`  SKIPPED smoke test: ${node} is Node ${maj}.${min}; set DIAGRAM_NODE to Node ^20.19 or >=22.13`);
} else {
  const dir = mkdtempSync(join(tmpdir(), "diagram-smoke-"));
  try {
    writeFileSync(join(dir, "in.excalidraw"), JSON.stringify({ elements: [
      { id: "a", type: "rectangle", x: 0, y: 0, width: 160, height: 70, label: "Web app" },
      { id: "b", type: "rectangle", x: 300, y: 0, width: 160, height: 70, label: "数据库" },
      { type: "arrow", start: "a", end: "b", label: "SQL" },
    ] }));
    const run = (...args) => {
      const r = spawnSync(node, [join(out, "diagram.mjs"), ...args], { cwd: dir, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`smoke test failed: diagram ${args.join(" ")}\n${r.stderr}`);
    };
    run("pack", "in.excalidraw", "out.excalidraw.svg");
    run("check", "out.excalidraw.svg");
    run("preview", "out.excalidraw.svg", "out.png");
    if (!readFileSync(join(dir, "out.excalidraw.svg"), "utf8").includes("payload-start")) {
      throw new Error("smoke test failed: no embedded scene in the SVG");
    }
    console.log("  smoke test passed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
