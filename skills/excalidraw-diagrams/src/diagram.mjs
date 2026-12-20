// Excalidraw diagrams as *.excalidraw.svg files that carry their editable scene
// inside the SVG. Source for the bundled scripts/diagram.mjs (see ../build); the
// bundle runs through scripts/diagram, which checks the Node version.
//
//   unpack  <in> [out.excalidraw]          decode the embedded scene (stdout if no out)
//   pack    <in.excalidraw> <out>          complete the scene, render, embed it
//   check   <in>                           complete the scene and report problems
//   preview <in> <out.png> [--scale N]     rasterize, to look at a render
//
// <in> is an .excalidraw.svg with an embedded scene or a scene JSON file.
// `pack` writes an SVG when <out> ends in .svg, otherwise the completed scene
// JSON. The picture always comes from Excalidraw's own exporter
// (@excalidraw/utils) on a jsdom page. Nothing here touches the network.
//
// Completing a scene (see SKILL.md) fills in only what is missing or clearly
// stale, so a scene saved by Excalidraw packs unchanged: element defaults,
// `label` and arrow `start`/`end` shorthands, bound-text size and position,
// arrow ends whose target moved, and references to deleted elements.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, randomInt } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import { Resvg, initWasm } from "@resvg/resvg-wasm";

const die = (msg, code = 1) => {
  console.error(`diagram: ${msg}`);
  process.exit(code);
};

// Files the build puts beside the bundle: resvg.wasm and fonts/*.ttf.
const here = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- file format

// The payload Excalidraw embeds: base64 of a JSON wrapper whose `encoded` field
// is the zlib-deflated scene as a byte string (one char per byte). The wrapper
// itself is also a byte string, hence latin1 at both levels.
function decodeScene(svg, name) {
  const m = svg.match(/<!-- payload-start -->\s*([\s\S]+?)\s*<!-- payload-end -->/);
  if (!m) die(`${name}: no embedded Excalidraw scene (was it exported without "Embed scene"?)`);
  const wrap = JSON.parse(Buffer.from(m[1], "base64").toString("latin1"));
  if (wrap.encoding !== "bstring") die(`${name}: unknown payload encoding ${wrap.encoding}`);
  const bytes = Buffer.from(wrap.encoded, "latin1");
  return JSON.parse((wrap.compressed ? inflateSync(bytes) : bytes).toString("utf8"));
}

// The inverse of decodeScene, matching what Excalidraw writes.
function encodeScene(scene) {
  const encoded = deflateSync(Buffer.from(JSON.stringify(scene), "utf8")).toString("latin1");
  const wrap = JSON.stringify({ version: "1", encoding: "bstring", compressed: true, encoded });
  return Buffer.from(wrap, "latin1").toString("base64");
}

const isSvg = (path) => /\.svg$/i.test(path);

function readScene(path) {
  const raw = readFileSync(path, "utf8");
  const scene = isSvg(path) || raw.trimStart().startsWith("<") ? decodeScene(raw, path) : JSON.parse(raw);
  if (!Array.isArray(scene.elements)) die(`${path}: not an Excalidraw scene (no elements array)`);
  return scene;
}

// ---------------------------------------------------------------------- fonts

// fontFamily number -> font file Excalidraw ships and its family name.
const FONTS = {
  1: ["Virgil.ttf", "Virgil"],
  2: ["Liberation Sans.ttf", "Liberation Sans"], // Helvetica; metric-compatible
  3: ["Cascadia Code.ttf", "Cascadia Code"],
  5: ["Excalifont.ttf", "Excalifont"],
  6: ["Nunito ExtraLight Medium.ttf", "Nunito ExtraLight"],
  7: ["Lilita One.ttf", "Lilita One"],
  8: ["Comic Shanns Regular.ttf", "Comic Shanns Regular"],
  9: ["Liberation Sans.ttf", "Liberation Sans"],
};

// Subset at build time to non-CJK scripts; other glyphs measure and render as missing.
const fontsDir = join(here, "fonts");
const fontData = new Map();
const fontBuffer = (file) => {
  if (!fontData.has(file)) fontData.set(file, readFileSync(join(fontsDir, file)));
  return fontData.get(file);
};
const allFonts = () => readdirSync(fontsDir).filter((f) => f.endsWith(".ttf")).map(fontBuffer);

// Text width the way Excalidraw lays it out, measured with resvg and the real
// font (Excalidraw uses canvas measureText, which jsdom lacks). Falls back to an
// estimate when the font is unknown.
const widthCache = new Map();
function lineWidth(line, fontFamily, fontSize) {
  if (!line.trim()) return 0;
  const font = FONTS[fontFamily];
  if (!font) return line.length * fontSize * 0.55;
  const key = `${fontFamily}|${fontSize}|${line}`;
  if (!widthCache.has(key)) {
    // Bracket the line with a glyph of known width so side bearings and
    // leading/trailing spaces count, as with an advance width.
    const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const svg = (s) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="20000" height="${fontSize * 3}">` +
      `<text x="0" y="${fontSize * 2}" font-family="${font[1]}" font-size="${fontSize}" ` +
      `xml:space="preserve">${esc(s)}</text></svg>`;
    const opts = {
      font: { fontBuffers: [fontBuffer(font[0])], defaultFontFamily: font[1] },
    };
    const w = (s) => new Resvg(svg(s), opts).getBBox()?.width ?? 0;
    widthCache.set(key, Math.max(0, w(`|${line}|`) - w("||")));
  }
  return widthCache.get(key);
}

function measureText(t) {
  const lines = t.text.split("\n");
  return {
    width: Math.ceil(Math.max(...lines.map((l) => lineWidth(l, t.fontFamily, t.fontSize)))),
    height: Math.ceil(lines.length * t.fontSize * t.lineHeight),
  };
}

// ------------------------------------------------------------------- geometry

const center = (e) => [e.x + e.width / 2, e.y + e.height / 2];

// Where the ray from e's centre toward point p leaves e's outline, pushed out by gap.
function exitPoint(e, [px, py], gap) {
  const [cx, cy] = center(e);
  let dx = px - cx, dy = py - cy;
  if (!dx && !dy) dy = 1;
  const hw = e.width / 2 || 1, hh = e.height / 2 || 1;
  const t =
    e.type === "ellipse" ? 1 / Math.hypot(dx / hw, dy / hh)
    : e.type === "diamond" ? 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh)
    : Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  const len = Math.hypot(dx, dy);
  return [cx + dx * t + (dx / len) * gap, cy + dy * t + (dy / len) * gap];
}

// Distance from p to e's bounding box: 0 inside, negative depth when inside.
function boxDistance(e, [px, py]) {
  const ox = Math.max(e.x - px, 0, px - (e.x + e.width));
  const oy = Math.max(e.y - py, 0, py - (e.y + e.height));
  if (ox || oy) return Math.hypot(ox, oy);
  return -Math.min(px - e.x, e.x + e.width - px, py - e.y, e.y + e.height - py);
}

const absPoints = (a) => a.points.map(([x, y]) => [a.x + x, a.y + y]);

function setAbsPoints(a, pts) {
  const [x0, y0] = pts[0];
  a.x = x0;
  a.y = y0;
  a.points = pts.map(([x, y]) => [round(x - x0), round(y - y0)]);
  const xs = a.points.map((p) => p[0]), ys = a.points.map((p) => p[1]);
  a.width = round(Math.max(...xs) - Math.min(...xs));
  a.height = round(Math.max(...ys) - Math.min(...ys));
}

const round = (v) => Math.round(v * 100) / 100;

function midpoint(a) {
  const pts = absPoints(a);
  const segs = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  let half = segs.reduce((s, l) => s + l, 0) / 2;
  for (let i = 0; i < segs.length; i++) {
    if (half <= segs[i] || i === segs.length - 1) {
      const f = segs[i] ? Math.min(half / segs[i], 1) : 0;
      return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
    }
    half -= segs[i];
  }
  return pts[0];
}

// --------------------------------------------------------------- completion

const newId = () => randomBytes(15).toString("base64url");
const newSeed = () => randomInt(1, 2 ** 31 - 1);
const isLinear = (e) => e.type === "arrow" || e.type === "line";
const SHAPES = new Set(["rectangle", "ellipse", "diamond", "frame", "image", "embeddable", "iframe"]);

const BASE = () => ({
  angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid",
  strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [],
  frameId: null, roundness: null, seed: newSeed(), version: 1, versionNonce: newSeed(),
  isDeleted: false, boundElements: null, updated: Date.now(), link: null, locked: false,
});

function typeDefaults(e, style) {
  switch (e.type) {
    case "rectangle":
      return { roundness: { type: 3 } };
    case "diamond":
    case "ellipse":
      return { roundness: { type: 2 } };
    case "arrow":
    case "line":
      return {
        roundness: { type: 2 }, lastCommittedPoint: null, startBinding: null, endBinding: null,
        startArrowhead: null, endArrowhead: e.type === "arrow" ? "arrow" : null,
      };
    case "text":
      return {
        fontSize: style.fontSize, fontFamily: style.fontFamily, lineHeight: 1.25,
        textAlign: e.containerId ? "center" : "left",
        verticalAlign: e.containerId ? "middle" : "top", containerId: null,
        strokeWidth: 1,
      };
    default:
      return {};
  }
}

// The scene's prevailing text style, so new text matches what is there.
function textStyle(elements) {
  const texts = elements.filter((e) => e.type === "text" && !e.isDeleted);
  const common = (k, dflt) => {
    const n = new Map();
    for (const t of texts) if (t[k] != null) n.set(t[k], (n.get(t[k]) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? dflt;
  };
  return { fontFamily: common("fontFamily", 1), fontSize: common("fontSize", 20) };
}

function addBound(target, type, id) {
  target.boundElements ??= [];
  if (!target.boundElements.some((b) => b.id === id)) target.boundElements.push({ type, id });
}

function complete(scene) {
  const notes = [];
  const note = (s) => notes.push(s);
  scene = {
    type: "excalidraw", version: 2, source: "excalidraw-diagrams", ...scene,
    appState: { viewBackgroundColor: "#ffffff", gridSize: null, ...scene.appState },
    files: scene.files ?? {},
  };
  // Deleted elements only bloat the file.
  let els = scene.elements.filter((e) => !e.isDeleted).map((e) => structuredClone(e));
  const style = textStyle(els);

  // Ids, and the `label` shorthand: a text element bound to its container.
  const seen = new Set();
  for (const e of els) {
    e.id ??= newId();
    if (seen.has(e.id)) die(`duplicate element id ${e.id}`);
    seen.add(e.id);
  }
  els = els.flatMap((e) => {
    if (e.label == null) return [e];
    const spec = typeof e.label === "string" ? { text: e.label } : e.label;
    delete e.label;
    let id = `${e.id}-label`;
    while (seen.has(id)) id += "_";
    seen.add(id);
    const t = { type: "text", id, containerId: e.id, ...spec };
    if (spec.strokeColor == null && e.strokeColor) t.strokeColor = e.strokeColor;
    return [e, t];
  });
  const byId = new Map(els.map((e) => [e.id, e]));

  // Arrow `start`/`end` shorthand: "id" or {id, gap, focus}.
  for (const e of els.filter(isLinear)) {
    for (const [key, binding] of [["start", "startBinding"], ["end", "endBinding"]]) {
      if (e[key] == null) continue;
      const s = typeof e[key] === "string" ? { id: e[key] } : e[key];
      e[binding] = { elementId: s.id, focus: s.focus ?? 0, gap: s.gap ?? 8 };
      delete e[key];
    }
  }

  // Defaults, without overriding anything present.
  for (const e of els) {
    if (!e.type) die(`element ${e.id} has no type`);
    const filled = { ...BASE(), ...typeDefaults(e, style), ...e };
    Object.assign(e, filled);
    if (e.type === "text") {
      e.text ??= e.originalText ?? "";
      if (e.originalText !== e.text && e.originalText?.replace(/\s+/g, " ") !== e.text.replace(/\s+/g, " ")) {
        e.originalText = e.text;
      }
    }
  }

  // References to elements that are gone.
  for (const e of els) {
    if (e.boundElements) {
      const before = e.boundElements.length;
      e.boundElements = e.boundElements.filter((b) => byId.has(b.id));
      if (e.boundElements.length < before) note(`${desc(e)}: dropped references to removed elements`);
    }
    for (const k of ["startBinding", "endBinding"]) {
      if (e[k] && !byId.has(e[k].elementId)) {
        note(`${desc(e)}: ${k} pointed at removed ${e[k].elementId}; now unbound`);
        e[k] = null;
      }
    }
  }
  els = els.filter((e) => {
    if (e.type !== "text" || !e.containerId || byId.has(e.containerId)) return true;
    note(`removed text "${short(e.text)}": its container ${e.containerId} is gone`);
    byId.delete(e.id);
    return false;
  });

  // Back-references the bound side must list.
  for (const e of els) {
    if (e.type === "text" && e.containerId) addBound(byId.get(e.containerId), "text", e.id);
    for (const k of ["startBinding", "endBinding"]) {
      if (e[k]) addBound(byId.get(e[k].elementId), e.type, e.id);
    }
  }

  // Arrow geometry: route new arrows, reattach ends whose target moved.
  for (const a of els.filter(isLinear)) routeArrow(a, byId, note);

  // Text size, and bound text centred in its container.
  for (const t of els.filter((e) => e.type === "text")) {
    const m = measureText(t);
    const stale = (k) => t[k] == null || Math.abs(t[k] - m[k]) > Math.max(4, m[k] * 0.1);
    const container = t.containerId && byId.get(t.containerId);
    if (stale("width") || stale("height")) {
      if (t.width != null) note(`${desc(t)}: re-measured`);
      if (!container && t.x != null && t.width != null && t.textAlign !== "left") {
        // keep the anchor the alignment implies
        t.x += (t.width - m.width) * (t.textAlign === "center" ? 0.5 : 1);
      }
      t.width = m.width;
      t.height = m.height;
    }
    if (container) {
      const [cx, cy] = isLinear(container) ? midpoint(container) : center(container);
      const x = round(cx - t.width / 2), y = round(cy - t.height / 2);
      if (Math.abs((t.x ?? Infinity) - x) > 1 || Math.abs((t.y ?? Infinity) - y) > 1) {
        t.x = x;
        t.y = y;
      }
    }
    if (t.x == null || t.y == null) die(`${desc(t)}: free text needs x and y`);
  }

  for (const e of els) {
    for (const k of ["x", "y", "width", "height"]) {
      if (typeof e[k] !== "number") die(`${desc(e)}: missing ${k}`);
    }
  }
  return { scene: { ...scene, elements: els }, notes };
}

function routeArrow(a, byId, note) {
  const start = a.startBinding && byId.get(a.startBinding.elementId);
  const end = a.endBinding && byId.get(a.endBinding.elementId);
  if (!a.points) {
    if (!start || !end) die(`${desc(a)}: needs points, or both start and end`);
    const p0 = exitPoint(start, center(end), a.startBinding.gap ?? 8);
    const p1 = exitPoint(end, center(start), a.endBinding.gap ?? 8);
    setAbsPoints(a, [p0, p1]);
    return;
  }
  if (a.x == null || a.y == null) die(`${desc(a)}: has points but no x/y`);
  const pts = absPoints(a);
  const detached = (el, p, gap) => {
    const d = boxDistance(el, p);
    return d > gap + 16 || d < -6;
  };
  const n = pts.length - 1;
  const sOff = start && detached(start, pts[0], a.startBinding.gap ?? 8);
  const eOff = end && detached(end, pts[n], a.endBinding.gap ?? 8);
  if (!sOff && !eOff) {
    if (a.width == null || a.height == null) setAbsPoints(a, pts);
    return;
  }
  if (n === 1 && start && end) {
    // A straight arrow between two boxes: re-aim it centre to centre.
    pts[0] = exitPoint(start, center(end), a.startBinding.gap ?? 8);
    pts[1] = exitPoint(end, center(start), a.endBinding.gap ?? 8);
  } else {
    // Otherwise move only the detached ends, aimed at their neighbouring point.
    if (sOff) pts[0] = exitPoint(start, pts[1], a.startBinding.gap ?? 8);
    if (eOff) pts[n] = exitPoint(end, pts[n - 1], a.endBinding.gap ?? 8);
  }
  setAbsPoints(a, pts);
  note(`${desc(a)}: re-attached to ${[start, end].filter(Boolean).map(desc).join(" and ")}`);
}

// ------------------------------------------------------------------- checking

let labels = new Map();
const short = (s, n = 30) => {
  const one = String(s ?? "").replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
};
function desc(e) {
  const label = e.type === "text" ? e.text : labels.get(e.id);
  return `${e.type} ${e.id}${label ? ` "${short(label)}"` : ""}`;
}

// Layout problems a reader would see: text spilling out of its box, and boxes
// that partly overlap (one inside another is fine).
function check({ elements }) {
  const out = [];
  const warn = (s) => out.push(s);
  const byId = new Map(elements.map((e) => [e.id, e]));
  for (const t of elements) {
    if (t.type !== "text" || !t.containerId) continue;
    const c = byId.get(t.containerId);
    if (isLinear(c)) {
      const pts = absPoints(c);
      const len = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
      if (t.width + 40 > len) warn(`${desc(t)} (${Math.ceil(t.width)}px) nearly covers ${desc(c)} (${Math.round(len)}px long)`);
      continue;
    }
    // Usable area as Excalidraw computes it: padding 5, and ellipses and
    // diamonds only offer their inscribed rectangle.
    const k = c.type === "ellipse" ? Math.SQRT1_2 : c.type === "diamond" ? 0.5 : 1;
    const w = c.width * k - 10, h = c.height * k - 10;
    if (t.width > w + 1) warn(`${desc(t)} is ${Math.ceil(t.width)}px wide; ${desc(c)} fits ${Math.floor(w)}px`);
    if (t.height > h + 1) warn(`${desc(t)} is ${Math.ceil(t.height)}px tall; ${desc(c)} fits ${Math.floor(h)}px`);
  }
  const boxes = elements.filter(
    (e) => (SHAPES.has(e.type) || (e.type === "text" && !e.containerId)) && e.type !== "frame",
  );
  const inside = (a, b) =>
    a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (ox > 2 && oy > 2 && !inside(a, b) && !inside(b, a)) {
        warn(`${desc(a)} and ${desc(b)} overlap (${Math.round(ox)}×${Math.round(oy)}px)`);
      }
    }
  }
  return out;
}

// ----------------------------------------------------------------- rendering

async function render(scene) {
  const { JSDOM } = await import("jsdom");
  const { window } = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
  for (const k of ["window", "document", "navigator", "DOMParser", "XMLSerializer"]) {
    if (globalThis[k] === undefined) {
      Object.defineProperty(globalThis, k, {
        value: k === "window" ? window : window[k], configurable: true, writable: true,
      });
    }
  }
  // Font inlining registers fonts through the browser's FontFace API, which
  // jsdom lacks. It only reads the descriptors back, so a record is enough.
  globalThis.FontFace ??= class FontFace {
    constructor(family, source, descriptors = {}) {
      Object.assign(this, {
        family, source, status: "unloaded", style: "normal", weight: "400",
        display: "swap", unicodeRange: "U+0-10FFFF", ...descriptors,
      });
    }
    async load() {
      this.status = "loaded";
      return this;
    }
  };
  // Imported only now: it reads the browser globals above when it loads.
  const { exportScene } = await import("@excalidraw/utils");
  const svg = await exportScene({
    type: "svg",
    data: { elements: scene.elements, appState: scene.appState, files: scene.files },
    config: { embedScene: true, environment: { document: window.document, loadFonts: async () => {} } },
  });
  // The exporter embeds its own *restored* copy of the scene, upgraded to the
  // newest format (e.g. arrow bindings become {mode, fixedPoint}). An older
  // Excalidraw, such as the one a VS Code extension bundles, may not read that,
  // so swap in the scene exactly as completed.
  const text = svg.outerHTML.replace(
    /(<!-- payload-start -->)[\s\S]+?(<!-- payload-end -->)/,
    (_, start, end) => start + encodeScene(scene) + end,
  );
  if (JSON.stringify(decodeScene(text, "output")) !== JSON.stringify(scene)) {
    die("embedded scene failed its round trip; nothing written");
  }
  return text + "\n";
}

// The family names the exporter writes, where the font files name themselves
// differently. resvg ignores the SVG's @font-face rules, so it matches on these.
const SVG_FAMILIES = {
  Cascadia: "Cascadia Code", Helvetica: "Liberation Sans",
  "Comic Shanns": "Comic Shanns Regular", Nunito: "Nunito ExtraLight",
};

function rasterize(svg, scale) {
  svg = svg.replace(/font-family="([^"]*)"/g, (_, list) =>
    `font-family="${list.split(",").map((f) => SVG_FAMILIES[f.trim()] ?? f.trim()).join(", ")}"`);
  return new Resvg(svg, {
    background: "#ffffff",
    fitTo: { mode: "zoom", value: scale },
    font: {
      fontBuffers: allFonts(), defaultFontFamily: "Virgil",
      sansSerifFamily: "Liberation Sans", monospaceFamily: "Cascadia Code",
    },
  }).render().asPng();
}

// ------------------------------------------------------------------------ cli

const USAGE = `usage: diagram unpack <in> [out]
       diagram pack <scene> <out.svg|out.excalidraw>
       diagram check <in>
       diagram preview <in> <out.png> [--scale N]`;

const args = process.argv.slice(2);
let scale = 1;
const si = args.indexOf("--scale");
if (si >= 0) {
  scale = Number(args[si + 1]);
  if (!(scale > 0)) die("--scale wants a positive number", 2);
  args.splice(si, 2);
}
const [cmd, a, b, ...rest] = args;
if (!a || rest.length || (cmd !== "unpack" && cmd !== "check" && !b)) die(USAGE, 2);

await initWasm(readFileSync(join(here, "resvg.wasm")));

function prepare(path) {
  const raw = readScene(path);
  labels = new Map();
  const { scene, notes } = complete(raw);
  for (const t of scene.elements) if (t.type === "text" && t.containerId) labels.set(t.containerId, t.text);
  for (const n of notes) console.error(`diagram: note: ${n}`);
  const warnings = check(scene);
  for (const w of warnings) console.error(`diagram: warning: ${w}`);
  return { scene, warnings };
}

const count = (s) => `${s.elements.length} elements`;
switch (cmd) {
  case "unpack": {
    const scene = readScene(a);
    const json = JSON.stringify(scene, null, 2) + "\n";
    if (b) {
      writeFileSync(b, json);
      console.error(`diagram: unpacked ${a} -> ${b} (${count(scene)})`);
    } else process.stdout.write(json);
    break;
  }
  case "check": {
    const { scene, warnings } = prepare(a);
    console.error(`diagram: ${a}: ${count(scene)}, ${warnings.length} warning(s)`);
    process.exit(warnings.length ? 3 : 0);
  }
  case "pack": {
    const { scene } = prepare(a);
    writeFileSync(b, isSvg(b) ? await render(scene) : JSON.stringify(scene, null, 2) + "\n");
    console.error(`diagram: packed ${a} -> ${b} (${count(scene)})`);
    break;
  }
  case "preview": {
    const raw = readFileSync(a, "utf8");
    const svg = isSvg(a) ? raw : await render(prepare(a).scene);
    writeFileSync(b, rasterize(svg, scale));
    console.error(`diagram: preview ${a} -> ${b}`);
    break;
  }
  default:
    die(`unknown command ${cmd}\n${USAGE}`, 2);
}
