# Excalidraw scene format

Use this when editing a scene by hand. `pack` fills in any field you leave out
(see SKILL.md), so a new element needs only what makes it differ from the
defaults. When you edit an existing file, **copy the form its elements already
use** rather than inventing fields. Files from older Excalidraw builds lack
newer fields such as `index`, and that is fine.

## Scene

```json
{"type": "excalidraw", "version": 2, "source": "...",
 "elements": [...], "appState": {"viewBackgroundColor": "#ffffff", "gridSize": null},
 "files": {}}
```

Elements are drawn in array order, so later ones are drawn on top. Put a
background or zone box before the boxes it contains.

## Every element

`id` (unique), `type`, `x`, `y`, `width`, `height`, `angle` (radians),
`strokeColor`, `backgroundColor` (`"transparent"` for none), `fillStyle`
(`solid` | `hachure` | `cross-hatch`), `strokeWidth` (1, 2, 4), `strokeStyle`
(`solid` | `dashed` | `dotted`), `roughness` (0 architect, 1 artist, 2
cartoonist), `opacity` (0–100), `groupIds`, `frameId`, `roundness` (`null` for
sharp corners, `{"type": 3}` rounded rectangle, `{"type": 2}` other shapes),
`seed` (sets the hand-drawn wobble), `version`, `versionNonce`, `isDeleted`,
`boundElements`, `updated`, `link`, `locked`.

Shapes: `rectangle`, `ellipse`, `diamond`. `x`/`y` is the top-left corner of the
bounding box.

## Text

`text`, `originalText`, `fontSize`, `fontFamily`, `textAlign`
(`left` | `center` | `right`), `verticalAlign` (`top` | `middle`), `containerId`,
`lineHeight` (1.25).

- Font families: 1 Virgil (classic hand-drawn), 5 Excalifont (newer
  hand-drawn), 2 Helvetica, 3 Cascadia (code), 6 Nunito, 7 Lilita One,
  8 Comic Shanns.
- Line breaks are `\n` in `text`. `width`/`height` are measured by `pack`.
- **Text in a box** is a separate text element with `containerId` set to the
  box, and the box lists it in `boundElements` as `{"type": "text", "id": ...}`.
  The `label` shorthand creates both. Excalidraw wraps long bound text when the
  file is next opened there. Prefer explicit `\n` so the SVG matches.
- Free text (no container) is positioned by `x`/`y` at its top-left corner.

## Arrows and lines

`type` `arrow` or `line`. `x`/`y` is the first point, and `points` are offsets
from it, starting `[0, 0]`. `width`/`height` are the extent of the points.
Extra points make bends: `roundness: {"type": 2}` draws them curved,
`roundness: null` draws them sharp.

- `startArrowhead` / `endArrowhead`: `null`, `arrow`, `triangle`, `bar`, `dot`
  (newer builds add more).
- **Bindings** attach an arrow to a box: `startBinding` / `endBinding` =
  `{"elementId": ..., "focus": 0, "gap": 8}`. Focus runs from -1 to 1 and
  offsets the aim point from the box's centre. The box lists the arrow in its
  `boundElements` as `{"type": "arrow", "id": ...}`. Some files carry a newer
  form (`fixedPoint`, `mode`); keep the form the file already uses.
- The stored `points` are what gets drawn. `pack` re-attaches ends that no
  longer touch their box. For a deliberate route through bend points, set
  every point yourself.
- An arrow label is bound text whose `containerId` is the arrow.
- `elbowed: true` arrows (newer builds) route at right angles. Only edit them
  in files that already use them.

## Groups and frames

- **Groups**: elements that share a string in `groupIds` select and move
  together in Excalidraw. Nested groups list ids from innermost to outermost.
- **Frames**: `type: "frame"` with a `name`. Elements inside set `frameId` to
  the frame's id. A frame clips its children when rendered.

## Images

`type: "image"` with a `fileId` that points into the scene's `files` (data URLs
with a `mimeType`). Leave existing images alone. Add one only if the user
supplies it.
