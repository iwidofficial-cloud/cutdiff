import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector2, Vector3 } from 'three';
import { specimen } from '../web/models.ts';
import { analyze, scaled, prism } from '../web/mesh.ts';
import { project, crossSection, sheetSVG, openingCSV } from '../web/draft.ts';
import { bandStats, compareSurfaces } from '../web/spatial.ts';
import { openingCircle, reconstruct } from '../web/restore.ts';

const box = (width, height, t, z) => ({
  name: 'box',
  xyz: prism(
    [
      [
        [0, 0],
        [width, 0],
        [width, height],
        [0, height],
      ].map(([x, y]) => new Vector2(x - width / 2, y - height / 2)),
    ],
    t,
    z,
  ),
});
const plate = { name: '<script>&', parts: [box(40, 20, 3, 0)], format: 'DEMO' };
test('PG-140 variants have closed individual solids and consistent planet ratios', () => {
  for (const i of [0, 1]) {
    const item = specimen(3, i),
      m = analyze(item);
    assert.deepEqual(
      m.dims.map((d) => +d.toFixed(2)),
      [140, 140, 22.1],
    );
    assert.equal(m.parts, i ? 44 : 41);
    assert.ok(m.volume > 0);
    assert.equal(
      item.parts.filter((b) => b.motion.spin === -2 && b.motion.orbit === 1).length,
      i ? 8 : 6,
    );
    for (const p of item.parts) assert.ok(analyze({ ...item, parts: [p] }).volume > 0, p.name);
    assert.ok(scaled(item, new Vector3(2, 1, 1)).parts.every((b) => !b.motion));
  }
});
test('three orthographic views orient correctly, skip concealed edges and handle each part', () => {
  const item = { ...plate, parts: [...plate.parts, box(5, 6, 2, -3)] };
  for (const [name, w, h] of [
    ['top', 40, 20],
    ['front', 40, 6],
    ['right', 20, 6],
  ]) {
    const d = project(item, name);
    assert.equal(d.width, w);
    assert.equal(d.height, h);
    assert.equal(d, project(item, name));
    assert.ok(d.edges[0].ink.length > 0);
  }
  const hidden = project(item, 'top').edges[1];
  assert.ok(hidden.behind.length > 0);
  assert.equal(hidden.ink, '');
  assert.match(sheetSVG(item, 'A', true), /stroke-dasharray="3 3"/);
  assert.doesNotMatch(sheetSVG(item, 'A', false), /stroke-dasharray="3 3"/);
});
test('dimensioned sheets escape names and sections hatch only closed loops', () => {
  const s = sheetSVG(plate, 'B', false);
  assert.doesNotMatch(s, /<script>/);
  assert.match(s, /&lt;script&gt;&amp;/);
  assert.match(s, /40 × 20 × 3 mm/);
  assert.doesNotMatch(s, /\b1 PARTS\b/);
  const d = crossSection(plate, 2, 1.5);
  assert.deepEqual([d.width, d.height], [40, 20]);
  assert.match(d.edges[0].fill, /Z$/);
  assert.throws(() => crossSection(plate, 2, -1), /Empty section/);
  const open = crossSection(
    { ...plate, parts: [{ name: 'open', xyz: new Float32Array([0, 0, 0, 0, 1, 2, 1, 0, 0]) }] },
    2,
    1,
  );
  assert.equal(open.edges[0].fill, '');
});
test('calibrated correction, pocket and slot schedule use mm from lower left and follow scaling', () => {
  const outer = {
    x: 130,
    y: 70,
    w: 200,
    h: 120,
    path: [
      [30, 10],
      [230, 10],
      [230, 130],
      [30, 130],
    ],
    area: 24000,
  };
  const h = openingCircle(outer, 100, 25, 20, 10);
  assert.deepEqual([h.x, h.y, h.radius], [80, 90, 10]);
  const meta = {
    source: 'photo',
    method: 'plate',
    widthMm: 100,
    thicknessMm: 8,
    depth: 'manual',
    scale: 'manual',
  };
  const make = (holes) =>
    reconstruct('fixture', { outer, holes }, meta, new Set(), undefined, new Map([[0, 3]])).model;
  const m = make([h, openingCircle(outer, 100, 78, 42, 6)]);
  assert.match(openingCSV(m), /H1,25,20,10,10,10,3,POCKET/);
  assert.match(openingCSV(m), /H2,78,42,6,6,6,,THRU/);
  assert.match(sheetSVG(m, 'A', false), /OPENINGS/);
  const changed = scaled(m, new Vector3(1.25, 2, 2));
  assert.match(openingCSV(changed), /H1,31.25,40,12.5,20,,6,POCKET/);
  assert.throws(() => openingCircle(outer, 100, 98, 56, 6));
  assert.throws(() => make([h, openingCircle(outer, 100, 28, 22, 7)]));
});
test('P95 nearest rank and thresholds use raw vertex and centroid samples, including ties', () => {
  const field = { sorted: new Float64Array([...Array(18).fill(1), 2, 3]) };
  const r = bandStats(field, 1);
  assert.deepEqual(r.bins, [18, 1, 1]);
  assert.equal(r.p95, 2);
  assert.equal(r.withinPercent, 90);
  assert.throws(() => bandStats(field, NaN));
  for (const f of compareSurfaces([plate, plate], true)) {
    assert.equal(f.sorted.length, analyze(plate).count * 4);
    assert.equal(bandStats(f, 0.1).withinPercent, 100);
  }
});
