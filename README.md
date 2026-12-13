# CutDiff 0.3 · IWID

**Turn a drawing into a 3D model you can inspect.** Open a PDF, photograph or native DWG on your machine. Check the extracted profile against the original, correct the dimensions and compare it with a CAD revision. See how a change in a flat part affects sheet orders and cutting cost.

[Download offline ZIP](https://github.com/iwidofficial-cloud/cutdiff/releases/download/v0.3.0/CutDiff-0.3.0-offline.zip) · [Release notes](https://github.com/iwidofficial-cloud/cutdiff/releases/tag/v0.3.0) · [한국어 사용법](README.ko.md) · [MIT](LICENSE) · [IWID](https://iwid.kr/)

![A PDF mounting plate next to its reconstructed 3D model with seven openings](restore-en.png)

**Extract the entire ZIP**, open `index.html` in a current WebGL 2 browser and choose **Try sample**. Page 1 is a 120 × 72 × 8 mm plate. Page 2 is a stepped shaft. Drag to rotate either preview. The example uses the same local reader as your files. Keep `cad-reader.html` alongside the app for STEP, IGES and BREP. No account, remote conversion or installation is needed.

## From drawing to 3D

1. Choose **PDF · Photo · DWG → 3D**, drop files on the scene, or use the A and B slots. Select a PDF page and a closed outline. Teal traces the outside and orange marks the proposed through cuts.
2. For a photo, use **Perspective** to pick the four corners of a rectangle clockwise from the top left. Enter its actual width divided by height if known. **Crop** isolates a view with white space around it. Leave a margin around the part. Cropping and rectification switch to raster processing.
3. **Calibrate** by picking two points a known distance apart, or enter the overall width in mm. Check thickness separately. The source below each number indicates whether it came from dimension text, the printed page, a side view, drawing units or manual input.
4. Exclude spurious holes by tapping them. Use **Adjust individual cut depths** for flat-bottomed pockets measured from the top. Purple indicates a pocket. Use **Revolve shaft** for a horizontal symmetric side profile without internal cuts.
5. Choose **Open in 3D Studio** and add a revision in B. Export STL, GLB, sections or a report. JSON records the input type, page, selected view, dimension sources and pocket depths when applicable. The optional profile DXF is a flat outline. Pockets disable that download to avoid losing depth.

| Synthetic input in `examples/` | Expected result |
| --- | --- |
| [CD-120.pdf](examples/CD-120.pdf) | Seven cuts including two obround slots on page 1. A shaft 120 mm long and 48 mm across at its largest step on page 2 |
| [CD-120-scan.pdf](examples/CD-120-scan.pdf) and [CD-120.jpg](examples/CD-120.jpg) | Same plate without searchable dimensions. Set width to 120 mm and verify 8 mm thickness |
| [CD-120.dwg](examples/CD-120.dwg) | Native binary planar profile with circular arcs. Set thickness to 8 mm to compare with page 1 |
| [CD-090.dwg](examples/CD-090.dwg) | Six native faces form a 90 × 54 × 32 mm wedge with volume 106,920 mm³ |

### What can be inferred

- **PDF and images** support one closed orthographic profile at a time. Vector paths, including sampled Bézier curves, are preferred. Scans, JPEG, PNG and WebP use local contrast and boundary tracing. Maximum file size is 32 MiB. Image input is limited to 48 MP and analysis uses up to 2,100 pixels on the long side.
- **Scale and depth** are estimates. Recognizable metric text, such as `120 x 72 x 8 mm`, can suggest dimensions. A matching aligned view may suggest thickness. A paper-scale PDF, a provisional photo width of 100 mm or a default thickness of 3 mm must be checked. There is no OCR for raster labels. A single view cannot determine hidden features, threads or arbitrary freeform surfaces. Clutter, leaders, overlapping projections and low contrast can produce a wrong contour. Check every cut before use.
- **DWG** reads binary model space locally, including lines, arcs, circles, zero-width 2D polylines with bulges and simple uniform block inserts. Choose layers, units and a view. Open lines can be previewed but cannot be extruded. Native 3DFACE and triangular or quadrilateral MESH faces are read directly. When faces exist the mesh view excludes planar entities. Use STEP or IGES for ACIS 3DSOLID, curved surfaces and unsupported assemblies. DWG has a 24 MiB limit in Studio and 8 MiB in costing. Successful decoding depends on the version and entities in the file.

![DWG model space alongside the extruded part](dwg-en.png)

![CutDiff comparing 6 and 8 fasteners on the FH-110 assembly](preview.png)

## Inspect 3D models

Files remain in the current tab. Reloading clears the session.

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
| Text DXF | A single flat profile. Direct import extrudes 3 mm. Set layers, units and thickness under **DWG/DXF costs**, then choose **Inspect in 3D** |

CAD and mesh limits per revision are 40 MiB, 256 parts and 400,000 triangles, subject to the separate drawing limits. The sample assemblies, dimensions and prices are fictional. STEP and IGES solids become triangle meshes. Native SolidWorks files, CAD constraints and feature history are unsupported.

### Reading the measurements

- Registration keeps the original coordinates or translates B to match the bounding-box center of A. Orient both files the same way before comparison.
- The deviation worker uses a triangle hierarchy and queries the nearest surface for three vertices and a centroid per triangle in both directions. This is unsigned, includes repeated vertices, and weights samples equally. Interpolated colors take the larger of the corner and centroid distance at each corner. A small feature between samples can be missed. These figures are for review, not tolerance certification.
- Surface area, enclosed volume and mass refer to the imported mesh. The app withholds volume and mass when it detects unmatched edges, inconsistent winding, non-manifold edges or degenerate faces. The checks do not establish a valid solid in every case. Self-intersections and overlaps between parts may still affect totals. Each body contributes its absolute signed volume and one density applies to both revisions.
- Exploding, isolating and clipping affect viewing only. Measurements return the assembly to its original positions. Full exports exclude the visual transforms. The orthographic DXF projects silhouettes and sharp edges, including hidden lines. The section DXF contains line intersections in YZ, ZX or XY order for X, Y or Z cuts. Both are review drawings in mm.

## Compare flat DWGs and DXFs

Switch to **DWG/DXF costs** to compare two planar cut profiles.

![The PL-168 plate, its moved holes and revised bore](plate.png)

1. Open **PL-168**. Click **Diameter** to see the 34 mm bore grow to 42 mm. Click either **Likely move** to isolate a change in position.
2. Switch between overlay, side-by-side, 3D and stock views. Drag or pinch to inspect details. The two 3D parts share one camera and thickness.
3. Set quantity, material density, thickness, blank dimensions and shop rates. Compare net mass with full-sheet purchasing.
4. Export a CSV, a JSON review or a printable report. Check file names, rates and dimensions before sharing.

The three examples are synthetic. For the default batch of 1,000 PL-168 mounts, the part gets lighter while the order still needs **six sheets**. Two new holes and a larger bore add 62.832 m of geometric path and 2,000 starts. At the example rates of ₩1,000/m and ₩50/start, the increase is **₩162,832**. Moving two holes changes the fit check but adds no perimeter.

## Prepare your own drawings

Open one DWG or text DXF in each file slot or drop two files onto a slot. Use one XY profile per revision with one closed exterior and all through-holes. Select the cut layers explicitly for multi-layer files. Exclude borders, hidden edges, centerlines, text outlines and other projections. Confirm drawing units when unspecified.

| Supported | Scope |
| --- | --- |
| DWG or text DXF | Model space at Z = 0. LINE, ARC, CIRCLE, zero-width 2D POLYLINE and LWPOLYLINE including bulges |
| Units | mm, cm, m, in, ft. Geometry is normalized to mm |
| Changes | Added and removed holes, likely moves, diameter and contour changes |
| Outputs | CSV, JSON, print to PDF, sample DXFs |
| Input bounds | 8 MiB, 300,000 group pairs, 512 layers, 12,000 edges, 500 contours and 100,000 display points per revision |

Explode complex blocks and convert unsupported curves before import. Binary DXF, STEP, splines, assemblies, nested islands and 3D solids are outside the costing tool. DWG reader warnings, open paths, intersections or multiple views can block an estimate. Text, dimensions, points and paper space are excluded. Check every layer selection against the approved drawing.

## How to read the numbers

- **Geometry** uses analytic line and arc lengths and areas via [FlattenJS](https://github.com/alexbol99/flatten-js). The 3D view uses [Three.js](https://github.com/mrdoob/three.js) to extrude the flat profile. Rounded display geometry never feeds the quote.
- **Registration** uses drawing coordinates or translation between bounding-box centers. No automatic rotation or mirroring is applied. The comparison tolerance defaults to 0.01 mm and does not repair gaps or round the costs. Endpoint joining uses 0.000001 mm.
- **Matching** pairs features at the same center first, then uses nearby mutual neighbours. Moves are estimates. Ties and unmatched features may appear as removal and addition. Changed edge segmentation may count as a shape edit. Verify the overlay, especially after changing alignment.
- **Material** uses net area × thickness × density × quantity / 1,000,000 for kg with mm and g/cm³. Full-sheet mode bills complete sheets and includes unused stock. Enter the required kerf allowance in the spacing. The strip planner tries both axes and optional mixed orientations. It does not guarantee optimal nesting.
- **Pricing** adds material, geometric cut length, one pierce per closed loop and a single setup per batch. Values are in KRW and rounded only for display. Selected-change subtotals cover cutting and piercing only. Travel, lead-ins, tooling, minimum charges, scrap credit, taxes and finishing are excluded.

This is a review aid. Confirm manufacturability, tolerances, actual toolpaths and supplier pricing separately.

## Build and verify

Use Node.js 24 and npm. A clean build writes the application to `dist/index.html`, the replaceable CAD reader to `dist/cad-reader.html`, drawing fixtures to `dist/examples/` and the ESM library with TypeScript declarations to `dist/lib/`.

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run verify
```

The browser suite runs offline after setup. It tests rendered pixels, assembly interaction, measurement, distances, both languages, small screens, pricing, imports and export round trips. Set `CUTDIFF_CHROMIUM` to use an existing Chromium executable. The CAD import tests use fixtures installed with the pinned npm dependency.

The drawing suite exercises native DWG files, vector and scan-only PDFs, uneven lighting, camera correction, cut depths, axial symmetry and failure cases. The generated binary tests cover AC1015, AC1018, AC1021, AC1024, AC1027 and AC1032 with simple entities. The full DWG feature set varies across writers. Sample generators in `examples/` are optional. The PDF generator uses ReportLab and the raster test uses pdftoppm.

The PDF reader bundles [PDF.js](https://github.com/mozilla/pdf.js) under Apache 2.0. The native DWG worker bundles [acad-ts](https://github.com/node-projects/acad-ts) under MIT. Their license texts are available in **Licenses**. IWID's geometry, trace and reconstruction code lives in `src/geometry.ts`, `web/trace.ts` and `web/restore.ts`.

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
