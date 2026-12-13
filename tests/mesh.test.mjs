import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector2, Vector3 } from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { measure, readDXF } from '../src/index.ts';
import {
  analyze,
  exportMesh,
  fromPart,
  prism,
  scaled,
  section,
  sectionDXF,
  triangles,
  validate,
} from '../web/mesh.ts';
import { compareSurfaces } from '../web/spatial.ts';
import { drawingDXF } from '../web/projection.ts';
import { specimen } from '../web/models.ts';
import { demos } from '../web/examples.ts';

const near = (a, b, t = 1e-6) => assert.ok(Math.abs(a - b) < t, `${a} expected ${b}`);
const rect = (x, y, w, h) =>
  [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ].map((v) => new Vector2(...v));
const block = (dx = 0) => ({
  name: 'Test',
  format: 'DEMO',
  parts: [{ xyz: prism([rect(dx, 0, 12, 8)], 4), name: 'Box' }],
});

test('closed prism has exact area, dimensions and positive volume', () => {
  const s = analyze(block());
  assert.deepEqual(s.dims, [12, 8, 4]);
  assert.equal(s.volume, 384);
  assert.equal(s.area, 352);
  assert.equal(s.count, 12);
});
test('orientation of both rim and bore can be reversed', () => {
  for (let k = 0; k < 4; k++) {
    const outer = rect(0, 0, 12, 8),
      hole = rect(4, 3, 2, 2);
    if (k & 1) outer.reverse();
    if (k & 2) hole.reverse();
    const p = block();
    p.parts[0].xyz = prism([outer, hole], 4);
    const s = analyze(p);
    assert.equal(s.badEdges, 0);
    assert.equal(s.volume, 368);
    assert.equal(s.area, 376);
  }
});
test('scaling is independent of origin and never alters the input', () => {
  const src = block(10000),
    p = scaled(src, new Vector3(2, 3, 0.5));
  assert.deepEqual(analyze(p).dims, [24, 24, 2]);
  near(analyze(p).volume, 384 * 3);
  assert.deepEqual(analyze(src).dims, [12, 8, 4]);
});
test('absent faces, degenerate triangles and duplicate shells cannot yield mass', () => {
  const p = block(),
    a = p.parts[0].xyz;
  for (const bad of [
    a.slice(9),
    Float32Array.from([...a, ...Array(9).fill(0)]),
    Float32Array.from([...a, ...a]),
  ]) {
    p.parts[0].xyz = bad;
    assert.equal(analyze(p).volume, null);
  }
});
test('invalid or oversized geometry is rejected', () => {
  const p = block();
  for (const n of [NaN, Infinity, 1e12]) {
    p.parts[0].xyz[0] = n;
    assert.throws(() => validate(p));
  }
  assert.throws(() => validate({ ...p, parts: [] }));
  assert.throws(() => prism([rect(0, 0, 1, 1)], -1));
});
test('slicing in each plane preserves the perimeter and physical dimensions in the DXF', () => {
  for (const [axis, level, w, h] of [
    [0, 6, 8, 4],
    [1, 4, 4, 12],
    [2, 2, 12, 8],
  ]) {
    const p = measure(readDXF(sectionDXF(section(block(), axis, level))));
    near(p.area, w * h);
    near(p.width, w);
    near(p.height, h);
    near(p.length, 2 * (w + h));
  }
  assert.throws(() => sectionDXF(section(block(), 1, 9)));
});
test('orthographic export separates three mm layers without double lines on a box', () => {
  const d = readDXF(drawingDXF(block()));
  assert.deepEqual([...d.layers.keys()], ['FRONT_XZ', 'TOP_XY', 'RIGHT_YZ']);
  for (const [layer, area] of [
    ['FRONT_XZ', 48],
    ['TOP_XY', 96],
    ['RIGHT_YZ', 32],
  ]) {
    assert.equal(d.layers.get(layer).length, 4);
    near(measure(d, { layers: [layer] }).area, area);
  }
});
test('comparison respects origin offsets and center alignment in both directions', () => {
  for (const q of compareSurfaces([block(), block(2)], false)) {
    near(q.max, 2);
    assert.equal(q.samples, 48);
    near(new Vector3(...q.peak).distanceTo(new Vector3(...q.nearest)), 2);
    assert.ok(q.rms > 0 && q.rms < 2);
  }
  for (const q of compareSurfaces([block(), block(2)], true)) {
    near(q.max, 0);
    near(q.rms, 0);
  }
});
test('bidirectional surface comparison catches a missing component', () => {
  const a = block(),
    b = block();
  b.parts.push(block(20).parts[0]);
  const [left, right] = compareSurfaces([a, b], false);
  near(left.max, 0);
  near(right.max, 20);
});
test('synthetic assemblies have closed solids across both revisions', () => {
  for (const which of [0, 1])
    for (const side of [0, 1]) {
      const s = analyze(specimen(which, side));
      assert.equal(s.badEdges, 0);
      assert.equal(s.invalid, 0);
      assert.ok(s.volume > 0);
    }
});
test('STL round trip preserves mm and the shape when flattened', async () => {
  const a = specimen(0, 1),
    s = analyze(a);
  const bytes = await exportMesh(a, 'stl');
  assert.equal(bytes.byteLength, 84 + 50 * s.count);
  const g = new STLLoader().parse(bytes);
  const q = analyze({ parts: [{ xyz: triangles(g) }] });
  assert.deepEqual(q.dims, s.dims);
  near(q.volume, s.volume, 0.0001);
  g.dispose();
});
for (const d of demos)
  test(d.code + ' through-holes remain closed when extruded', () => {
    for (const f of d.files) {
      const p = measure(readDXF(f)),
        s = analyze(fromPart(p, 8, d.code));
      assert.equal(s.badEdges, 0);
      assert.ok(s.volume > 0);
      near(s.dims[2], 8);
      near(s.volume / (p.area * 8), 1, 0.001);
    }
  });
