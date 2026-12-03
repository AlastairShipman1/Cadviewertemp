# Cabinet designer

A point-and-click 3D editor for the TV media unit, with a structural check built in. It builds to a single HTML file (`dist/index.html`) that runs in a browser or as a Claude artifact.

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
- `src/fe/`: the structural analysis.
  - Boards are MITC4 shell elements and slender parts are beams.
  - Joints are tied as rigid or pinned.
  - The sparse LDLᵀ solver uses nested-dissection ordering and runs in a web worker.

## What the analysis is (and is not)

It is a linear-elastic guide for comparing options. It is not a sign-off.

- **Joints:** idealised as fully rigid or pinned. Real screwed or glued MDF joints are somewhere in between.
- **Materials:** the material values are typical figures, not tested ones.
- **Long-term sag:** creep is estimated as δ × (1 + k_def).
- **Loads:** reference item masses (TV, consoles and so on) are estimates. Edit them in the inspector.
