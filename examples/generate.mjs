// Synthetic native binary DWGs. Run with node examples/generate.mjs.
import { writeFile } from 'node:fs/promises';
import {
  ACadVersion,
  CadDocument,
  Circle,
  DwgWriter,
  Face3D,
  LwPolyline,
  LwPolylineVertex,
  XY,
  XYZ,
} from '@node-projects/acad-ts';
const make = () => {
  const d = new CadDocument();
  d.header.version = ACadVersion.AC1032;
  d.header.insUnits = 4;
  return d;
};
const d = make();
const poly = new LwPolyline(
  [
    [0, 9],
    [9, 0],
    [111, 0],
    [120, 9],
    [120, 63],
    [111, 72],
    [9, 72],
    [0, 63],
  ].map((v) => new LwPolylineVertex(new XY(...v))),
);
poly.isClosed = true;
d.modelSpace.entities.add(poly);
for (const x of [15, 105])
  for (const y of [14, 58]) d.modelSpace.entities.add(new Circle(new XYZ(x, y, 0), 5));
d.modelSpace.entities.add(new Circle(new XYZ(60, 36, 0), 18));
for (const x of [29, 91]) {
  const slot = new LwPolyline(
    [
      [x - 4, 28, 1],
      [x + 4, 28, 0],
      [x + 4, 44, 1],
      [x - 4, 44, 0],
    ].map(([x, y, k]) => {
      const v = new LwPolylineVertex(new XY(x, y));
      v.bulge = k;
      return v;
    }),
  );
  slot.isClosed = true;
  d.modelSpace.entities.add(slot);
}
await writeFile(new URL('CD-120.dwg', import.meta.url), DwgWriter.writeToBuffer(d));
const wedge = make();
const v = [
  [0, 0, 0],
  [90, 0, 0],
  [90, 54, 0],
  [0, 54, 0],
  [0, 0, 12],
  [90, 0, 32],
  [90, 54, 32],
  [0, 54, 12],
].map((p) => new XYZ(...p));
for (const [a, b, c, d] of [
  [3, 2, 1, 0],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7],
]) {
  const f = new Face3D();
  [f.firstCorner, f.secondCorner, f.thirdCorner, f.fourthCorner] = [v[a], v[b], v[c], v[d]];
  wedge.modelSpace.entities.add(f);
}
await writeFile(new URL('CD-090.dwg', import.meta.url), DwgWriter.writeToBuffer(wedge));
