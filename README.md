# CutDiff

**Compare two DXF revisions and see what changed on the shop floor.** Inspect a moved hole, check how many sheets the next batch needs and see the cost of an extra cut. Run everything locally in a browser.

[Download for offline use](https://github.com/iwidofficial-cloud/cutdiff/releases/latest) · [한국어 사용법](README.ko.md) · [MIT](LICENSE) · [IWID](https://iwid.kr/)

![CutDiff showing the revised bore, two moved holes and two new holes on a sample plate](preview.png)

## Try it

Download the **CutDiff offline ZIP** from Releases, extract it and open `index.html` in a recent desktop browser. No install, account or server is required. There is no analytics client or remote geometry service. The app works offline and keeps your inputs in tab memory. Reloading clears the session.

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

Use Node.js 24 and npm. A clean build writes the self-contained application to `dist/index.html`, six fixtures to `dist/examples/` and the ESM library with TypeScript declarations to `dist/lib/`.

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run verify
```

The browser suite runs offline after setup. It covers file import, layer choice, invalid-input recovery, 3D interaction, sheet placement, report downloads, both interface languages and five viewport widths. Set `CUTDIFF_CHROMIUM` to use an existing Chromium executable.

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

Copyright © 2026 IWID. The [MIT license](LICENSE) covers the code. The offline application includes notices for bundled dependencies under **Licenses**.
