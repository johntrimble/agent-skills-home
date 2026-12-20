---
name: excalidraw-diagrams
description: Create or change Excalidraw diagrams (*.excalidraw.svg with the scene embedded, or plain *.excalidraw). Use for any diagram edit (moving, adding, relabelling or deleting boxes and arrows) and for drawing a new diagram for a doc or README.
---

# Excalidraw diagrams

An `*.excalidraw.svg` is an ordinary SVG with the editable Excalidraw scene
embedded in it. Markdown and GitHub show it as an image. The user can open the
same file in Excalidraw (the VS Code extension `pomdtr.excalidraw-editor`, or
excalidraw.com) and edit it there. You edit the **scene** and regenerate the
picture with the `diagram` script, so the picture and the scene always match and
either of you can carry on from the other's last edit.

**Never edit the SVG markup itself** (paths, `<text>`, coordinates). The scene
would no longer match the picture, and the next edit in Excalidraw would undo
yours.

## The script

`scripts/diagram` sits in this skill's directory (use its absolute path). It
needs only Node.js ^20.19 or >=22.13: its npm packages are bundled in. It runs
offline and writes nothing except the files you name.

```sh
diagram unpack  foo.excalidraw.svg  $SCRATCH/foo.excalidraw   # scene as JSON (stdout if no out)
diagram pack    $SCRATCH/foo.excalidraw  foo.excalidraw.svg   # complete, render, embed
diagram check   foo.excalidraw.svg                            # layout warnings; exit 3 if any
diagram preview foo.excalidraw.svg  $SCRATCH/foo.png [--scale 2]
```

`$SCRATCH` is your scratchpad, or any directory outside the repo. `check` and
`preview` also accept a scene JSON. `pack` writes an SVG when the output ends in
`.svg`, and the completed scene JSON otherwise (for plain `.excalidraw` files).

The rendering comes from Excalidraw's own exporter. The embedded scene is the
scene **as you wrote it**, with gaps filled in but no format upgrades, so older
Excalidraw builds (such as the one the VS Code extension bundles) can still read
it. `pack` checks the round trip before it writes anything.

## What `pack` fills in for you

Completion only adds what is missing or clearly stale, so a scene that
Excalidraw saved packs back unchanged. It prints a `note:` for each repair.

- **Boilerplate**: `id`, `seed`, `version`, colours, stroke, `roundness`,
  `boundElements` and the other required fields. New text takes the font family
  and size used most in the file.
- **`"label": "Text"`** on a shape or an arrow becomes a bound text element
  (`<id>-label`). Use `"label": {"text": ..., "fontSize": 16}` to style it.
- **`"start": "boxId"`, `"end": "boxId"`** on an arrow become bindings. An arrow
  with bindings and no `points` is drawn straight between the two boxes' outlines.
- **Moved boxes**: an arrow end that no longer touches its bound box is moved
  back onto the outline. A straight arrow is re-aimed centre to centre. To
  re-route any arrow, delete its `x`, `y` and `points`.
- **Text size** is measured with the real font. Bound text is re-centred in its
  container (at an arrow's midpoint for arrow labels). Changing `text` is enough
  to relabel.
- **Deletion**: remove an element and `pack` drops every reference to it (the
  label of a removed box, `boundElements` entries, arrow bindings).
- Back-references (`boundElements` on boxes) are added for every binding.

`pack`, `check` and `preview` also print `warning:` lines for **text
overflowing its box**, **boxes that partly overlap** (one fully inside another
is fine) and **labels nearly as long as their arrow**. Fix them, or say why they
are intentional.

## Workflow

1. `unpack` the diagram into the scratchpad.
2. Edit the JSON. Use a short Python or Node script for anything beyond a value
   or two.
3. `pack` it back over the `.excalidraw.svg`. Read the notes and warnings.
4. `preview` it and **look at the PNG** (Read it) before calling it done. Check
   for crowding, unbalanced spacing and arrows crossing boxes; the warnings do
   not catch those.
5. Tell the user they can open the file in Excalidraw to fine-tune it.

For a **new diagram**, write a minimal scene and let `pack` complete it:

```json
{"elements": [
  {"id": "web", "type": "rectangle", "x": 0, "y": 0, "width": 160, "height": 70,
   "backgroundColor": "#a5d8ff", "label": "Web app"},
  {"id": "db", "type": "ellipse", "x": 300, "y": 0, "width": 160, "height": 80,
   "backgroundColor": "#ffec99", "label": "Postgres"},
  {"type": "arrow", "start": "web", "end": "db", "label": "SQL"}
]}
```

Save it next to the doc that uses it (follow the repo's convention, e.g.
`docs/img/`), named `<name>.excalidraw.svg`. Link it with descriptive alt text:
`![What the diagram shows](img/<name>.excalidraw.svg)`.

## Layout and style

- Lay out on a grid: equal box sizes per row or tier, gaps of 80–140px between
  boxes, and the main flow left to right or top to bottom.
- Size boxes to their labels. At font size 20, allow about 11px per character
  plus 30px of padding.
- **Colours**: reuse the palette already in the file, and keep its meanings
  (e.g. one fill per kind of component). For a new diagram use Excalidraw's
  palette: fills `#a5d8ff` blue, `#b2f2bb` green, `#ffec99` yellow, `#ffc9c9`
  red, `#d0bfff` violet, `#e9ecef` grey. Strokes are `#1e1e1e`, with
  `#1971c2`, `#2f9e44`, `#e03131` and `#6741d9` for emphasis. Use
  `"strokeStyle": "dashed"` for optional or control paths.
- Use `fillStyle` `"solid"` for clean diagrams; `"hachure"` is Excalidraw's
  sketchy default.

See [reference.md](reference.md) for the element format: fields, text,
arrows, bindings, groups and frames.

## Portability

The skill is this directory: `SKILL.md`, `reference.md`, and `scripts/`
(`diagram`, the bundled `diagram.mjs`, `resvg.wasm`, `fonts/`). Copy it into
any repo's `.claude/skills/` and it works there, on any OS, given Node. Set
`DIAGRAM_NODE` to use a node binary that is not on PATH.

The bundled fonts cover Latin, Greek, Cyrillic and common symbols. Other text
(e.g. CJK) still exports correctly, but `pack` measures it roughly and
`preview` does not render it.

`scripts/` is built output; do not edit it here. The sources live in the
agent-skills-home repo.
