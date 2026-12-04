# Cabinet designer

A point-and-click 3D editor for the TV media unit, with a structural check built in and exports for joiners. It starts from the "220 mm ledge, steel beam" cabinet (the TV Cabinet 3D (steel angles) viewer). File → Open can load any version of that viewer from its page source. It builds to a single HTML file (`dist/index.html`) that runs in a browser or as a Claude artifact.

## Build and test

```
npm install
npm run build          # dist/index.html (minified)
node build.mjs --dev   # unminified, for debugging
npm test               # FE checks against hand calculations, then the cabinet model and edit operations
```

The browser scripts in `test/` (`smoke.mjs`, `tools.mjs`, `drag.mjs`) drive `dist/index.html` with Playwright.

## Layout

- `src/model/`: the design document (parts in mm; x right, y depth, z up), the TV cabinet as the starting design, and edit operations (connected moves, smart placement, merge, split, mirror, array, gaps).
- `src/view/`: the three.js viewport, geometry (holes use CSG), handles and drag logic.
- `src/ui/`: app state, undo, toolbar, panels, versions, cut list, file import and export.
- `src/export/`: panel flattening, PDF, DXF and zip writers for the joinery pack.
- `src/fe/`: the structural analysis.
  - Boards are MITC4 shell elements and slender parts are beams.
  - Joints are tied as rigid or pinned.
  - The sparse LDLᵀ solver uses nested-dissection ordering and runs in a web worker.

## Files for joiners (File tab)

- **Quote pack (PDF):** cover with 3D views, overall size, sheet estimate and the viewer link; a cut list; steel and moulding items; and a dimensioned drawing of each panel showing holes and rebates.
- **DXF panels (.zip):** one R12 DXF per panel plus `all-panels.dxf`, in millimetres. Layers are `OUTLINE`, `CUTOUT`, `DRILL_<d>MM_THRU`, `POCKET_<depth>MM_FACE_A/B` and `LABELS`.
- **How panels are worked out:**
  - Panels are the sheet-material boxes: MDF, plywood, chipboard and hardboard.
  - Holes and notches come from cut-outs.
  - Rebates come from steel or other hardware let into a panel.
  - Parts with the same "Cut as one piece" name are joined into one outline, such as the two halves of an L-shaped side.

## What the analysis is (and is not)

It is a linear-elastic guide for comparing options. It is not a sign-off.

- **Joints:** idealised as fully rigid or pinned. Real screwed or glued MDF joints are somewhere in between.
- **Materials:** the material values are typical figures, not tested ones.
- **Long-term sag:** creep is estimated as δ × (1 + k_def).
- **Loads:** reference item masses (TV, consoles and so on) are estimates. Edit them in the inspector.
- **TV arm:** the swing-arm TV is modelled as two point loads on the TV bay back board, a couple for the arm at full reach (470 mm) with the 15 kg the viewer assumes.
