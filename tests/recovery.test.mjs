import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  ACadVersion,
  Arc,
  CadDocument,
  Circle,
  DxfReader,
  DwgWriter,
  Line,
  XYZ,
} from '@node-projects/acad-ts';
import { decodeDwg } from '../web/dwg.ts';
import { measure, readDXF } from '../src/index.ts';
import { measureViews } from '../src/geometry.ts';
import { analyze } from '../web/mesh.ts';
import { hints, meridian, profileDXF, reconstruct } from '../web/restore.ts';
import { tracePixels, rectify, ring } from '../web/trace.ts';

const approx = (x, y, t = 1e-6) =>
  assert.ok(Math.abs(x - y) < t, `${x} vs ${y}${t ? ' ± ' + t : ''}`);
const binary = (path) => Uint8Array.from(readFileSync('examples/' + path)).buffer;
const rectangle = (x, y, w, h) =>
  ring([
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]);
const plate = {
  outer: rectangle(10, 10, 120, 60),
  holes: [rectangle(22, 35, 10, 10), rectangle(70, 28, 20, 20)],
};
const evidence = {
  source: 'photo',
  widthMm: 120,
  thicknessMm: 8,
  method: 'plate',
  scale: 'manual',
  depth: 'manual',
};
function synthetic(w, h, draw) {
  const image = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      const v = draw(x, y);
      image[i] = image[i + 1] = image[i + 2] = v;
      image[i + 3] = 255;
    }
  return image;
}

for (const version of ['AC1015', 'AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032']) {
  test(version + ' binary lines and arcs retain area and units', () => {
    const d = new CadDocument();
    d.header.version = ACadVersion[version];
    d.header.insUnits = 1;
    d.modelSpace.entities.add(new Line(new XYZ(0, 0, 0), new XYZ(10, 0, 0)));
    d.modelSpace.entities.add(new Arc(new XYZ(5, 0, 0), 5, 0, Math.PI));
    const data = decodeDwg(DwgWriter.writeToBuffer(d).buffer);
    assert.equal(data.version, version);
    const part = measure(readDXF(data.raw));
    approx(part.width, 254);
    approx(part.area, (Math.PI * 127 ** 2) / 2);
  });
}
test('native obround slots and circular through cuts retain analytic area', () => {
  const d = decodeDwg(binary('CD-120.dwg'));
  assert.equal(d.notices, 0);
  const p = measure(readDXF(d.raw));
  assert.equal(p.contours.length, 8);
  approx(
    p.area,
    120 * 72 - (4 * 9 ** 2) / 2 - Math.PI * (4 * 5 ** 2 + 18 ** 2 + 2 * 4 ** 2) - 2 * 8 * 16,
  );
});
test('3DFACE wedge retains closure and native coordinates', () => {
  const d = decodeDwg(binary('CD-090.dwg'));
  const s = analyze({ name: '', parts: [{ xyz: d.faces }] });
  assert.deepEqual(s.dims, [90, 54, 32]);
  assert.equal(s.volume, 90 * 54 * 22);
  assert.throws(() => measure(readDXF(d.raw)), /Unsupported entity/);
});
test('DWG review separates disjoint projections and quoting rejects their combination', () => {
  const d = new CadDocument();
  d.header.version = ACadVersion.AC1032;
  d.header.insUnits = 4;
  for (const [x, r] of [
    [10, 8],
    [10, 2],
    [35, 5],
    [35, 1],
  ])
    d.modelSpace.entities.add(new Circle(new XYZ(x, 15, 0), r));
  const drawing = readDXF(decodeDwg(DwgWriter.writeToBuffer(d).buffer).raw);
  const views = measureViews(drawing);
  assert.equal(views.length, 2);
  approx(views[0].width, 16);
  approx(views[1].width, 10);
  approx(views[1].area, Math.PI * 24);
  assert.throws(() => measure(drawing), /one projection/);
});
test('rejects renamed DXF and truncated DWG', () => {
  assert.throws(() => decodeDwg(new TextEncoder().encode('0\nSECTION\n').buffer), /header/);
  assert.throws(() => decodeDwg(binary('CD-120.dwg').slice(0, 100)), /header/);
});
test('profile DXF declares R2000 subclasses and loads in an independent CAD reader', () => {
  const bore = ring(
    Array.from({ length: 64 }, (_, i) => [
      78 + 10 * Math.cos((i * Math.PI) / 32),
      40 + 10 * Math.sin((i * Math.PI) / 32),
    ]),
  );
  const raw = profileDXF({ outer: plate.outer, holes: [bore] }, 120);
  assert.match(raw, /\$ACADVER\n1\nAC1015\n/);
  assert.match(raw, /100\nAcDbPolyline\n90\n4\n70\n1\n/);
  assert.match(raw, /100\nAcDbCircle\n/);
  const data = DxfReader.readFromStream(new TextEncoder().encode(raw));
  assert.equal(data.header.insUnits, 4);
  const [outside, hole] = data.modelSpace.entities;
  assert.ok(outside.isClosed);
  assert.equal(outside.vertices.length, 4);
  approx(hole.radius, 10);
});
test('calibrated top profile with skipped and blind cuts keeps a manifold boundary', () => {
  const full = reconstruct('p', plate, evidence, new Set());
  assert.equal(full.stats.volume, (7200 - 500) * 8);
  const cut = reconstruct(
    'p',
    plate,
    evidence,
    new Set(),
    undefined,
    new Map([
      [0, 3],
      [1, 4.5],
    ]),
  );
  approx(cut.stats.volume, 7200 * 8 - 100 * 3 - 400 * 4.5);
  assert.equal(cut.stats.badEdges, 0);
  assert.equal(cut.model.reconstruction.throughCuts, 0);
  const skipped = reconstruct(
    'p',
    plate,
    evidence,
    new Set([1]),
    undefined,
    new Map([
      [0, 3],
      [1, 4.5],
    ]),
  );
  approx(skipped.stats.volume, 7200 * 8 - 100 * 3);
  assert.throws(
    () => reconstruct('p', plate, evidence, new Set(), undefined, new Map([[0, 8]])),
    /Pocket depth/,
  );
  assert.equal(measure(readDXF(profileDXF(plate, 60))).area, 1675);
});
test('horizontal shoulder revolved into a closed shaft, rejecting asymmetric cuts', () => {
  const profile = {
    outer: ring([
      [0, 10],
      [25, 10],
      [25, 0],
      [75, 0],
      [75, 10],
      [100, 10],
      [100, 30],
      [75, 30],
      [75, 40],
      [25, 40],
      [25, 30],
      [0, 30],
    ]),
    holes: [],
  };
  const s = reconstruct(
    'shaft',
    profile,
    { ...evidence, method: 'turn', widthMm: 100 },
    new Set(),
  ).stats;
  assert.deepEqual(s.dims, [100, 40, 40]);
  approx(s.volume, Math.PI * (50 * 10 ** 2 + 50 * 20 ** 2), 26);
  assert.equal(
    meridian(
      ring([
        [0, 0],
        [100, 0],
        [100, 10],
        [0, 25],
      ]),
    ),
    undefined,
  );
  assert.throws(
    () => reconstruct('p', plate, { ...evidence, method: 'turn' }, new Set()),
    /internal cuts/,
  );
});
test('dimension text needs consistent aspect ratio and metric units', () => {
  const h = (value) => hints([plate], 0, [{ value, x: 0, y: 0 }], 0.25);
  assert.equal(h('60 x 30 x 5 mm').width, 60);
  assert.equal(h('W60×H30×T5mm').width, 60);
  assert.equal(h('가로 60mm 세로 30mm 두께 5mm').scale, 'text');
  assert.equal(h('60 x 40 x 5 mm').basis, 'default');
  assert.equal(h('60 x 40 x 5 mm').scale, 'paper');
  assert.equal(h('60 x 30 x 5 inches').width, 30);
  assert.equal(h('60 wide 30 deep 5 thick MM').depth, 5);
  const inferred = hints([plate, { outer: rectangle(10, 110, 120, 10), holes: [] }], 0, [], 0.5);
  assert.equal(inferred.basis, 'projection');
  assert.equal(inferred.depth, 5);
});
test('scanned outline with a touching leader and illumination gradient', () => {
  const data = synthetic(820, 640, (x, y) => {
    const edge = Math.max(Math.abs(x - 410) - 288, Math.abs(y - 320) - 180);
    const circle = Math.abs(Math.hypot(x - 410, y - 320) - 60);
    const leader = x >= 470 && x < 622 && y === 320;
    return circle < 2 || Math.abs(edge) <= 2 || leader
      ? 28
      : 148 + Math.floor(x / 8) + ((x * 11 + y * 9) % 5);
  });
  const [p] = tracePixels(data, 820, 640);
  approx(p.outer.w, 576, 2);
  assert.equal(p.holes.length, 1);
  approx(p.holes[0].radius, 60, 2);
  assert.ok(reconstruct('scan', p, evidence, new Set()).stats.volume > 0);
});
test('solid silhouettes, negative backgrounds and blank photos', () => {
  for (const reverse of [true, false]) {
    const data = synthetic(500, 400, (x, y) => {
      const black = x > 70 && x < 430 && y > 80 && y < 320 && Math.hypot(x - 250, y - 200) > 42;
      return black !== reverse ? 0 : 255;
    });
    const [p] = tracePixels(data, 500, 400);
    assert.equal(p.holes.length, 1);
    approx(p.holes[0].radius, 42, 1);
  }
  assert.deepEqual(
    tracePixels(
      synthetic(500, 400, () => 250),
      500,
      400,
    ),
    [],
  );
  assert.throws(() => tracePixels(new Uint8ClampedArray(), 9000, 9000), /size/);
});
test('camera perspective correction maps all corners and rejects crossing picks', () => {
  const data = synthetic(300, 220, (x, y) => (x + y) / 2);
  const quad = [
    [25, 22],
    [265, 44],
    [247, 186],
    [16, 204],
  ];
  const out = rectify(data, 300, 220, quad, 1.5);
  approx(out.width / out.height, 1.5, 0.01);
  for (const [i, index] of [
    0,
    out.width - 1,
    out.width * out.height - 1,
    out.width * (out.height - 1),
  ].entries()) {
    approx(out.data[index * 4], (quad[i][0] + quad[i][1]) / 2, 1);
  }
  assert.throws(() => rectify(data, 300, 220, [quad[1], quad[0], quad[2], quad[3]]), /clockwise/);
});
