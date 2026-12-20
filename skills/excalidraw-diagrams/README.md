# excalidraw-diagrams build

The skill's `scripts/diagram.mjs` is a single esbuild bundle of
[src/diagram.mjs](src/diagram.mjs) and its npm packages, so the installed skill
needs only Node: no npm, no network, no cache. [build](build) runs `npm ci` and
[build.mjs](build.mjs), which writes into `$OUT_DIR/scripts/`:

| File | Size | What |
|---|---|---|
| `diagram.mjs` | ~9 MB | bundle: script + `@excalidraw/utils` + jsdom |
| `resvg.wasm` | 2.4 MB | `@resvg/resvg-wasm`, the renderer. Wasm instead of `@resvg/resvg-js` so there is no native binary (which needed `libatomic1` and differs per OS) |
| `fonts/*.ttf` | ~1 MB | Excalidraw's fonts, subset to Latin/Greek/Cyrillic/symbols. Used only to measure text and render `preview` PNGs |

Then it runs a smoke test (pack, check, preview a scene with Latin and CJK
text) with the built bundle. That needs Node ^20.19 or >=22.13. If `node` on
PATH is older the test is **skipped with a warning**; set `DIAGRAM_NODE` to a
newer node to run it. Do not sync a build whose smoke test was skipped without
testing it another way.

`src/diagram.mjs` differs from a plain-node version only in how it finds its
dependencies: static/dynamic `import`s for esbuild to follow, resvg-wasm
(`initWasm`, `fontBuffers` instead of `fontFiles`), and `resvg.wasm` and
`fonts/` read from beside the bundle.

## Patches, and fixing them when a build fails

Bundling needs four patches to dependency code, in the `patches` esbuild plugin
in [build.mjs](build.mjs). Each one checks the code still looks as expected
and fails with an error naming its section below. They are the parts most
likely to break on a dependency upgrade.

General approach: look at the named file in `node_modules/` at the new version,
find where the patched code went, and update the match. Then rebuild with the
smoke test running and compare output with the previous build (see
[Verifying a change](#verifying-a-change)).

### jsdom stylesheet

`jsdom/lib/jsdom/living/css/helpers/computed-style.js` reads
`browser/default-stylesheet.css` from disk relative to `__dirname` when it loads.
In the bundle, `__dirname` is undefined and the file isn't there. The patch
inlines the CSS as a string.

If it fails: the `fs.readFileSync(path.resolve(__dirname, ...))` expression
changed formatting or moved. Find the new form (`grep -rn default-stylesheet
node_modules/jsdom/lib`) and match it exactly, newlines included.

### jsdom XHR worker

`jsdom/lib/jsdom/living/xhr/XMLHttpRequest-impl.js` calls
`require.resolve("./xhr-sync-worker.js")` at load time, which throws in the
bundle. The worker only serves synchronous XHR, which nothing here uses, so the
patch replaces it with `null`.

If it fails: `grep -rn xhr-sync-worker node_modules/jsdom/lib`. If the
resolve moved inside a function, it may no longer run at load time and the
patch can be dropped. Check that by removing it and running the smoke test.

### css-tree JSON data

`css-tree/lib/{data,data-patch,version}.js` (a jsdom dependency) do
`const require = createRequire(import.meta.url)` and then `require("x.json")`.
esbuild can't follow a `require` it didn't create, so it leaves a runtime
`require` of JSON files that don't exist beside the bundle
(`Cannot find module '../data/patch.json'`). Removing the `createRequire` line
makes the `require()` calls plain ones, which esbuild bundles.

If it fails: a file was renamed or switched to `import ... with { type: "json" }`
(which esbuild handles natively, so that file's patch can go). Update the
filename list in the `css-tree` filter regex.

### Removing the CJK font

**What.** `@excalidraw/utils/dist/prod/index.js` inlines every font face as a
`data:font/woff2;base64,...` string so the exporter can embed fonts in SVGs.
About 16 MB of that is one family, Xiaolai, the CJK fallback for Excalifont,
split into ~200 faces by unicode range. `stripCjkFont` empties that family's
face list and blanks its data strings. That cuts the bundle from ~26 MB to ~9 MB.

**Consequences.** Diagrams without CJK text are unaffected: the exporter only
embeds faces whose range covers characters in the diagram. PNG previews are
unaffected (resvg renders with `fonts/` and ignores fonts embedded in the SVG).
CJK text in an exported `.excalidraw.svg` is drawn in the viewer's system font
instead of the hand-drawn one. The Excalidraw editor is unaffected, since it
loads its own fonts.

**How it finds the family**, in the minified code:

```js
var A,B=y(()=>{A="data:font/woff2;base64,..."});   // one per face
X=[{uri:A,descriptors:{unicodeRange:"U+4e00-..."}},...]  // one list per family
```

It then checks, failing if any check doesn't hold:

1. at least 100 inline faces exist (the data format is unchanged);
2. exactly one face list has more than 50 entries;
3. at least 90% of that list's faces have ranges mostly at or above U+2E80 (CJK);
4. each of its data variables is read exactly once, in that list (counted with
   the acorn parser, so names that happen to occur in strings or base64 don't
   count);
5. at least 10 MB is removed.

**If it fails**, find the font data in the new version:

```sh
cd node_modules/@excalidraw/utils/dist/prod
grep -o 'data:font/woff2' index.js | wc -l     # still inlined?
ls assets/                                     # or shipped as files now?
```

- *Fonts no longer inlined* (loaded from files or URLs instead): the bundle no
  longer contains them, so delete the patch. But check where the exporter now
  gets fonts: it must not need the network, and the files must be copied
  beside the bundle.
- *Different minified shape* (check 1 or 2): print the code around a
  `data:font/woff2` string and around `Xiaolai`, and adjust the two regexes in
  `stripCjkFont`.
- *More than one big family* (check 2): another large family was added (an
  emoji font, say). Decide whether to strip it too, and pick the CJK one by its
  ranges instead of by count.
- *Read more than once* (check 4): the data is used somewhere besides the face
  list, so blanking it may break something. Look at the reads before changing
  anything.

Dropping the patch is always a safe fallback: the bundle is just ~16 MB bigger.

## Verifying a change

After upgrading packages or changing a patch, compare against the previous
build. Keep a copy of the old `dist/excalidraw-diagrams` first.

```sh
DIAGRAM_NODE=/path/to/node22 make build SKILLS=excalidraw-diagrams
# for an existing diagram, with the old and new scripts/diagram:
diagram unpack x.excalidraw.svg x.json
diagram pack x.json out.svg && diagram preview out.svg out.png
```

Unpack an existing diagram (it keeps its seeds, so its output is deterministic),
then pack and preview it with each build. `cmp` the PNGs and diff the
`@font-face` lines of the SVGs. Look at the PNG either way.

## Upgrading packages

Edit versions in [package.json](package.json), run `npm install`, build, and
verify as above. `@excalidraw/utils` is the risky one: it is a prebuilt,
minified bundle, so the CJK patch depends on its exact shape.
