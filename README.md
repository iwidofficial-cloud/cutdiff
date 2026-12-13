# CutDiff 0.2 · IWID

**Compare two CAD revisions on your own machine.** Rotate assemblies together, inspect a cross section, measure a gap and find where two surfaces differ. For flat DXFs, trace a moved hole through to the plate order and cutting cost.

[Download for offline use](https://github.com/iwidofficial-cloud/cutdiff/releases/latest) · [한국어 사용법](README.ko.md) · [MIT](LICENSE) · [IWID](https://iwid.kr/)

![CutDiff comparing 6 and 8 fasteners on the FH-110 assembly](preview.png)

## Inspect 3D models

**Extract the entire offline ZIP** and open `index.html` in a recent browser with WebGL 2. Keep `cad-reader.html` beside it for STEP, IGES and BREP. No server, sign-in, telemetry or remote conversion service is used. Files remain in the current tab and reloading clears them.

1. In **3D Studio**, try the synthetic FH-110 flange. Rotate with a drag, use Shift + drag to pan, or use a two-finger gesture. Arrow keys rotate by 10°, Shift + arrows by 1°. Press 0 to reset. Esc exits the expanded view.
2. Select a component to inspect or isolate it. Explode the assembly, then choose X, Y or Z and slide the section plane. **Measure** takes two surface picks on the same revision. Snap uses the closest vertex on each hit triangle.
3. Choose **Deviation** to map the distance between surfaces. Compare **A → B** and **B → A**. Dashed rings indicate peak samples. The color ceiling changes the display scale. Blue indicates a small distance and red indicates the ceiling or greater.
4. Open one local model to replace the example with A. Add B in the second slot or drop a pair together. Check the size, material density and alignment before interpreting results. Resizing changes only the selected copy in memory. Restore size returns to the imported dimensions.
5. Export the resized model as binary STL (mm convention) or GLB (metres, Y up), an orthographic DXF with three layers, or a section DXF. Reports include PNG, CSV, JSON and printing to PDF. Check file and component names before sharing.

![Unsigned distances on both versions of the flange](deviation.png)

| Input | Interpretation |
| --- | --- |
| STEP / STP, IGES / IGS, BREP / BRP | Local Open CASCADE reader, tessellated to mm. BREP is assumed to use mm |
| STL / OBJ | Mesh coordinates in mm. No external material files |
| GLB | Static, uncompressed glTF 2.0 triangles with one internal buffer. Metres, Y up. No external URLs, animations, skins or texture loading |
| Text DXF | A single flat profile. Direct import extrudes 3 mm. Set layers, units and thickness under **DXF & costs**, then choose **Inspect in 3D** |

3D limits per revision are 40 MiB, 256 parts and 400,000 triangles. DXFs have the separate limits below. The sample assemblies, dimensions and prices are fictional. STEP and IGES solids become triangle meshes. CAD constraints and manufacturing features are not reconstructed. DWG, native SolidWorks files and PDF/image reconstruction are outside this release.

### Reading the measurements

- Registration keeps the original coordinates or translates B to match the bounding-box center of A. Orient both files the same way before comparison.
- The deviation worker uses a triangle hierarchy and queries the nearest surface for three vertices and a centroid per triangle in both directions. This is unsigned, includes repeated vertices, and weights samples equally. Interpolated colors take the larger of the corner and centroid distance at each corner. A small feature between samples can be missed. These figures are for review, not tolerance certification.
- Surface area, enclosed volume and mass refer to the imported mesh. The app withholds volume and mass when it detects unmatched edges, inconsistent winding, non-manifold edges or degenerate faces. The checks do not establish a valid solid in every case. Self-intersections and overlaps between parts may still affect totals. Each body contributes its absolute signed volume and one density applies to both revisions.
- Exploding, isolating and clipping affect viewing only. Measurements return the assembly to its original positions. Full exports exclude the visual transforms. The orthographic DXF projects silhouettes and sharp edges, including hidden lines. The section DXF contains line intersections in YZ, ZX or XY order for X, Y or Z cuts. Both are review drawings in mm.

## Compare flat DXFs

Switch to **DXF & costs** for the original two-dimensional drawing review.

![The PL-168 plate, its moved holes and revised bore](plate.png)

1. Open **PL-168**. Click **Diameter** to see the 34 mm bore grow to 42 mm. Click either **Likely move** to isolate a change in position.
2. Switch between overlay, side-by-side, 3D and stock views. Drag or pinch to inspect details. The two 3D parts share one camera and thickness.
3. Set quantity, material density, thickness, blank dimensions and shop rates. Compare net mass with full-sheet purchasing.
4. Export a CSV, a JSON review or a printable report. Check file names, rates and dimensions before sharing.

The three examples are synthetic. For the default batch of 1,000 PL-168 mounts, the part gets lighter while the order still needs **six sheets**. Two new holes and a larger bore add 62.832 m of geometric path and 2,000 starts. At the example rates of ₩1,000/m and ₩50/start, the increase is **₩162,832**. Moving two holes changes the fit check but adds no perimeter.

## Prepare your own drawings

Open one DXF in each file slot or drop two files onto a slot. Use one XY profile per revision with one closed exterior and all through-holes. Select the cut layers explicitly for multi-layer files. Exclude borders, hidden edges, centerlines, text outlines and other projections. Confirm drawing units when unspecified.

| Supported | Scope |
| --- | --- |
| Text DXF | Model space at Z = 0. LINE, ARC, CIRCLE, zero-width 2D POLYLINE and LWPOLYLINE including bulges |
| Units | mm, cm, m, in, ft. Geometry is normalized to mm |
| Changes | Added and removed holes, likely moves, diameter and contour changes |
| Outputs | CSV, JSON, print to PDF, sample DXFs |
| Input bounds | 8 MiB, 300,000 group pairs, 512 layers, 12,000 edges, 500 contours and 100,000 display points per revision |

Explode blocks and convert unsupported curves before import. Binary DXF, DWG, STEP, splines, assemblies, nested islands and 3D solids are outside this version. Open, intersecting or ambiguous cutting paths can block an estimate. Text, dimensions, points and paper space are excluded. Check every layer selection against the approved drawing.

## How to read the numbers

- **Geometry** uses analytic line and arc lengths and areas via [FlattenJS](https://github.com/alexbol99/flatten-js). The 3D view uses [Three.js](https://github.com/mrdoob/three.js) to extrude the flat profile. Rounded display geometry never feeds the quote.
- **Registration** uses drawing coordinates or translation between bounding-box centers. No automatic rotation or mirroring is applied. The comparison tolerance defaults to 0.01 mm and does not repair gaps or round the costs. Endpoint joining uses 0.000001 mm.
- **Matching** pairs features at the same center first, then uses nearby mutual neighbours. Moves are estimates. Ties and unmatched features may appear as removal and addition. Changed edge segmentation may count as a shape edit. Verify the overlay, especially after changing alignment.
- **Material** uses net area × thickness × density × quantity / 1,000,000 for kg with mm and g/cm³. Full-sheet mode bills complete sheets and includes unused stock. Enter the required kerf allowance in the spacing. The strip planner tries both axes and optional mixed orientations. It does not guarantee optimal nesting.
- **Pricing** adds material, geometric cut length, one pierce per closed loop and a single setup per batch. Values are in KRW and rounded only for display. Selected-change subtotals cover cutting and piercing only. Travel, lead-ins, tooling, minimum charges, scrap credit, taxes and finishing are excluded.

This is a review aid. Confirm manufacturability, tolerances, actual toolpaths and supplier pricing separately.

## Build and verify

Use Node.js 24 and npm. A clean build writes the application to `dist/index.html`, the replaceable CAD reader to `dist/cad-reader.html`, six fixtures to `dist/examples/` and the ESM library with TypeScript declarations to `dist/lib/`.

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run verify
```

The browser suite runs offline after setup. It tests rendered pixels, assembly interaction, measurement, distances, both languages, small screens, pricing, imports and export round trips. Set `CUTDIFF_CHROMIUM` to use an existing Chromium executable. The CAD import tests use fixtures installed with the pinned npm dependency.

### Library example

Run from the repository root after building.

```js
import { readFileSync } from 'node:fs'
import { readDXF, measure, compare, estimate, demoTerms } from './dist/lib/index.js'

const load = rev => measure(readDXF(readFileSync(
  'dist/examples/PL-168-' + rev + '.dxf', 'utf8'
)), { layers: ['CUT'] })
const a = load('A')
const b = load('B')
const review = compare(a, b, { alignment: 'origin', tolerance: 0.01 })
const delta = estimate(b, demoTerms).total - estimate(a, demoTerms).total
console.log(review.changes.length, Math.round(delta)) // 5 162832
```

## Contributing

Use a small synthetic DXF and include units, selected layers, expected dimensions and a regression test. Keep proprietary drawings, customer data and real quotations out of issues and pull requests.

Copyright © 2026 IWID. The [MIT license](LICENSE) covers the IWID code. The optional CAD reader uses **Open CASCADE Technology** and **occt-import-js** under LGPL 2.1. [Reader notices, source and replacement instructions](CAD-READER.md) accompany the release. See **Licenses** in the app for bundled dependencies.
