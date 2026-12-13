import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { analyze, scaled } from '../web/mesh.ts';
import { modify, inspectChange, History } from '../web/modify.ts';
import { hints, reconstruct, openingCircle } from '../web/restore.ts';
import { traceScan, ring } from '../web/trace.ts';
import { joinGaps, rotatePoint } from '../web/precision.ts';
import { closePaths, cubic } from '../web/vector.ts';
import { openingCSV, sheetSVG } from '../web/draft.ts';
import { sampleSheet, trials } from './accuracy-fixture.mjs';

const outer = ring([
  [10, 10],
  [250, 10],
  [250, 154],
  [10, 154],
]);
const make = () =>
  reconstruct(
    'plate',
    {
      outer,
      holes: [openingCircle(outer, 120, 50, 36, 32), openingCircle(outer, 120, 100, 55, 8)],
    },
    {
      source: 'photo',
      widthMm: 120,
      thicknessMm: 6,
      method: 'plate',
      scale: 'manual',
      depth: 'manual',
    },
    new Set(),
  ).model;
const edit = (model, key, value, opening = -1, linked = false) =>
  modify(model, analyze(model).dims, { key, value, opening, linked });
const near = (a, b, epsilon = 0.001) => assert.ok(Math.abs(a - b) < epsilon, a + ' vs ' + b);
test('outer bounds, opening positions, pocket and section geometry update independently', () => {
  const base = make(),
    wide = edit(base, 'x', 145),
    tall = edit(wide, 'z', 9);
  assert.deepEqual(analyze(tall).dims, [145, 72, 9]);
  assert.deepEqual(base.openings, tall.openings);
  const moved = edit(edit(tall, 'x', 62, 0), 'y', 32, 0);
  const larger = edit(moved, 'diameter', 40, 0);
  const pocket = edit(larger, 'depth', 3, 0);
  assert.equal(inspectChange(base, pocket).badEdges, 0);
  near(analyze(pocket).volume - analyze(larger).volume, Math.PI * 400 * 6, 20);
  assert.match(openingCSV(pocket), /H1,62,32,40,40,40,3,POCKET/);
  assert.match(sheetSVG(pocket, 'B', false), /Ø40/);
  near(analyze(edit(pocket, 'depth', 0, 0)).volume, analyze(larger).volume);
  assert.deepEqual(analyze(base).dims, [120, 72, 6]);
});
test('reject touching and overlapping openings, empty measurements and impossible thickness', () => {
  const a = make(),
    b = edit(a, 'depth', 2, 0);
  for (const attempt of [
    () => edit(a, 'x', 103),
    () => edit(a, 'z', NaN),
    () => edit(a, 'y', 0),
    () => edit(a, 'diameter', 75, 0),
    () => edit(a, 'x', 99, 0),
    () => edit(b, 'depth', 6, 0),
    () => edit(b, 'z', 1),
  ])
    assert.throws(attempt);
  assert.equal(a.openings[0].depth, undefined);
});
test('linked resizing and original coordinate frames survive multiple plate edits', () => {
  const a = edit(make(), 'depth', 1.5, 0);
  const b = edit(a, 'x', 240, -1, true);
  assert.deepEqual(analyze(b).dims, [240, 144, 12]);
  assert.equal(b.openings[0].depth, 3);
  assert.equal(b.openings[0].diameter, 64);
  assert.equal(edit(b, 'diameter', 32, 0).openings[0].x, 100);
  const c = scaled(b, new Vector3(0.8, 1, 2));
  assert.equal(c.openings[0].diameter, undefined);
  assert.throws(() => edit(c, 'diameter', 20, 0));
  assert.ok(analyze(edit(c, 'x', 90, 0)).volume > 0);
});
test('undo and redo have a bounded history and discard redo on a new branch', () => {
  const a = make(),
    b = edit(a, 'z', 7),
    history = new History();
  history.save(a);
  assert.equal(history.step(b), a);
  assert.equal(history.step(a, true), b);
  history.step(b);
  history.save(a);
  assert.equal(history.step(b, true), undefined);
  for (let i = 0; i < 24; i++) history.save(a);
  assert.equal(history.past.length, 20);
});
test('PDF split paths match across cell edges and refuse ambiguous tips', () => {
  const strokes = [
    [
      [0, 0.12],
      [0, 39.9],
    ],
    [
      [0.15, 40],
      [60, 40],
    ],
    [
      [59.8, 0],
      [0, 0],
    ],
    [
      [60, 0.18],
      [60, 39.76],
    ],
  ].map((path) => ({ path, curved: false }));
  const [loop] = closePaths(strokes);
  assert.equal(loop.path.length, 4);
  const r = ring(loop.path);
  near(r.w, 60);
  near(r.h, 40);
  assert.equal(
    closePaths([
      ...strokes,
      {
        path: [
          [0, 0],
          [3, 5],
        ],
        curved: false,
      },
    ]).length,
    0,
  );
  assert.equal(closePaths(strokes.slice(1)).length, 0);
});
test('cubic arcs remain circles when the four stroke operators are independent', () => {
  const sections = [];
  for (let i = 0; i < 4; i++) {
    const p = (a, b) => rotatePoint([50 + a, 50 + b], (i * Math.PI) / 2, 100, 100);
    const path = [p(4, 0)];
    cubic(path, p(4, 2.209139), p(2.209139, 4), p(0, 4));
    sections.push({ path, curved: true });
  }
  const [circle] = closePaths(sections);
  assert.equal(circle.curved, true);
  near(ring(circle.path).radius, 4, 0.01);
});
test('PDF width, height and thickness require compatible dimensions and unambiguous millimetres', () => {
  const read = (s) => hints([{ outer, holes: [] }], 0, [{ value: s, x: 0, y: 0 }], 0.25);
  const r = read('Wrong 81 x 20 x 2 mm   W120 mm × H72 mm × T6,5 mm');
  assert.equal(r.width, 120);
  assert.equal(r.depth, 6.5);
  const ambiguous = read('120 x 72 x 6 mm   240 x 144 x 10 mm');
  assert.ok(ambiguous.ambiguous);
  assert.equal(ambiguous.scale, 'paper');
  assert.equal(ambiguous.basis, 'default');
  assert.equal(read('120 x 72 x 6 inches').basis, 'default');
});
test('short stroke repairs do not jump gaps longer than two pixels', () => {
  const w = 80,
    h = 60,
    m = new Uint8Array(w * h);
  m.fill(1, 25 * w + 8, 25 * w + 70);
  m.fill(0, 25 * w + 20, 25 * w + 22);
  m.fill(0, 25 * w + 49, 25 * w + 52);
  assert.equal(joinGaps(m, w, h), 2);
  assert.equal(m[25 * w + 20], 1);
  assert.equal(m[25 * w + 50], 0);
});
test('tilt, varying line width, low contrast and sample noise with a known 120 mm width', () => {
  const summary = [];
  for (const [angle, weight] of trials) {
    const { data, w, h, holes } = sampleSheet(angle, weight);
    const scan = traceScan(data, w, h);
    const p = scan.profiles[0],
      k = 120 / p.outer.w;
    near(scan.degrees, angle, 0.1);
    assert.equal(p.holes.length, 3);
    near(p.outer.h * k, 72, 0.1);
    const errors = holes.map(([x, y, d]) => {
      const match = p.holes.find((a) => Math.abs(a.w * k - d) < 0.1);
      assert.ok(match?.radius);
      const distance = Math.hypot(
        (match.x - p.outer.x) * k + 60 - x,
        (p.outer.y - match.y + p.outer.h / 2) * k - y,
      );
      assert.ok(distance < 0.1);
      return distance;
    });
    const { stats } = reconstruct(
      'scan',
      p,
      { source: 'photo', method: 'plate', widthMm: 120, thicknessMm: 8 },
      new Set(),
    );
    assert.ok(stats.volume > 0 && stats.badEdges === 0);
    summary.push([Math.abs(p.outer.h * k - 72), ...errors]);
  }
  assert.equal(summary.length, 8);
});
test('manual tracing bypasses alignment and keeps a usable baseline', () => {
  const { data, w, h } = sampleSheet(8, 3);
  const basic = traceScan(data, w, h, 28, false),
    enhanced = traceScan(data, w, h);
  const err = (v) => Math.abs((120 * v.profiles[0].outer.h) / v.profiles[0].outer.w - 72);
  assert.equal(basic.degrees, 0);
  assert.ok(err(enhanced) < err(basic));
});
