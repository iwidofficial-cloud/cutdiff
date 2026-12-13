import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDXF, measure, compare, estimate, demoTerms, planStock } from '../src/index.ts';
import { file, poly, circle, demos } from '../web/examples.ts';
import { csv, report } from '../web/report.ts';

const near = (value, want, tol = 1e-6) =>
  assert.ok(Math.abs(value - want) < tol, value + ' expected ' + want);
const part = (entities, unit = 4) => measure(readDXF(file(entities, unit)));
const rect = (w = 100, h = 60) =>
  poly([
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ]);
const line = (a, b, x, y) => [0, 'LINE', 10, a, 20, b, 11, x, 21, y];
const arc = (a, b) => [0, 'ARC', 10, 0, 20, 0, 40, 10, 50, a, 51, b];
const withHoles = (...holes) => part([...rect(), ...holes.flat()]);
const shaft = (x, d = 6) => withHoles(circle(x, 0, d / 2));

test('plate with a bore: analytic area, path length and cost', () => {
  const p = part([...rect(60, 40), ...circle(0, 0, 6)]);
  near(p.area, 2400 - 36 * Math.PI);
  near(p.length, 200 + 12 * Math.PI);
  const q = estimate(p, { ...demoTerms, basis: 'net', quantity: 10, thickness: 8 });
  near(q.netKg, ((2400 - 36 * Math.PI) * 8 * 7.85 * 10) / 1e6);
  assert.equal(q.pierces, 20);
  near(q.total, q.netKg * 1250 + p.length * 10 + 1000 + 30000);
});
test('unitless input requires explicit selection', () => {
  const drawing = readDXF(file(rect(1, 2), 0));
  assert.throws(() => measure(drawing), /units/);
  near(measure(drawing, { unit: 'in' }).width, 25.4);
});
test('inch, centimetre, metre and foot scaling', () => {
  for (const [unit, mm] of [
    [1, 25.4],
    [5, 10],
    [6, 1000],
    [2, 304.8],
  ])
    near(part(rect(1, 1), unit).area, mm * mm);
});
test('handles BOM and CRLF', () =>
  near(measure(readDXF('\uFEFF' + file(rect()).replaceAll('\n', '\r\n'))).area, 6000));
test('line order and reversed directions are immaterial', () => {
  const p = part([
    ...line(0, 0, 10, 0),
    ...line(10, 10, 10, 0),
    ...line(0, 0, 0, 10),
    ...line(0, 10, 10, 10),
  ]);
  const q = part(
    poly([
      [10, 10],
      [10, 0],
      [0, 0],
      [0, 10],
    ]),
  );
  near(p.area, 100);
  assert.deepEqual(compare(p, q).changes, []);
});
test('classic POLYLINE vertices', () => {
  const vertices = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ].flatMap(([x, y]) => [0, 'VERTEX', 10, x, 20, y]);
  near(part([0, 'POLYLINE', 70, 1, ...vertices, 0, 'SEQEND']).area, 100);
});
test('arc chain crossing zero matches circle', () => {
  const p = part([...arc(270, 90), ...arc(90, 270)]);
  near(p.area, 100 * Math.PI);
  near(p.length, 20 * Math.PI);
  assert.deepEqual(compare(p, part(circle(0, 0, 10))).changes, []);
});
test('positive and negative bulge arcs integrate exactly', () => {
  for (const k of [1, -1]) {
    const p = part(
      poly([
        [-5, 0, k],
        [5, 0, k],
      ]),
    );
    near(p.area, Math.PI * 25);
    near(p.length, 10 * Math.PI);
  }
});
test('slot area includes two semicircles', () => {
  const p = part(
    poly([
      [5, -10],
      [5, 10, 1],
      [-5, 10],
      [-5, -10, 1],
    ]),
  );
  near(p.area, 200 + 25 * Math.PI);
  near(p.length, 40 + 10 * Math.PI);
});
test('select a cut layer and ignore annotation and paper space', () => {
  const d = readDXF(
    file([
      ...rect(),
      0,
      'LINE',
      8,
      'CENTER',
      10,
      0,
      20,
      0,
      11,
      2,
      21,
      3,
      0,
      'TEXT',
      1,
      'ABC',
      0,
      'CIRCLE',
      67,
      1,
      40,
      10,
    ]),
  );
  assert.throws(() => measure(d), /Open/);
  const p = measure(d, { layers: ['CUT'] });
  near(p.area, 6000);
  assert.equal(p.annotations, 1);
  assert.equal(p.paperSpace, 1);
  assert.deepEqual(p.otherLayers, ['CENTER']);
});
test('diameter changes and translation with no material change', () => {
  const p = shaft(0),
    q = shaft(0, 10);
  assert.equal(compare(p, q).changes[0].kind, 'resized');
  near(q.length - p.length, 4 * Math.PI);
  assert.equal(compare(p, shaft(5)).changes[0].kind, 'moved');
  near(estimate(p, demoTerms).total, estimate(shaft(5), demoTerms).total);
});
test('tolerance does not round areas or rates', () => {
  const a = shaft(0),
    b = shaft(0, 6.005);
  assert.equal(compare(a, b).changes.length, 0);
  assert.equal(compare(a, b, { tolerance: 0.0001 }).changes.length, 1);
  assert.notEqual(estimate(a, demoTerms).total, estimate(b, demoTerms).total);
});
test('only explicit center alignment cancels export origin changes', () => {
  const a = part(circle(0, 0, 10)),
    b = part(circle(30, 50, 10));
  assert.equal(compare(a, b).changes.length, 1);
  assert.equal(compare(a, b, { alignment: 'center' }).changes.length, 0);
});
test('a tie is flagged instead of arbitrarily pairing a hole', () => {
  const result = compare(shaft(0), withHoles(circle(-6, 0, 3), circle(6, 0, 3)));
  assert.equal(result.uncertain, true);
  assert.deepEqual(
    result.changes.map((c) => c.kind),
    ['removed', 'added', 'added'],
  );
});
test('same bounding box and area are not sufficient for a match', () => {
  const a = part(
    poly([
      [0, 0],
      [20, 0],
      [15, 10],
      [0, 10],
    ]),
  );
  const b = part(
    poly([
      [0, 0],
      [20, 0],
      [20, 10],
      [5, 10],
    ]),
  );
  assert.equal(compare(a, b).changes[0].kind, 'reshaped');
});
test('four enlarged holes reproduce the proposal', () => {
  const total = (r) =>
    estimate(
      withHoles(...[-30, 30].flatMap((x) => [-18, 18].map((y) => circle(x, y, r)))),
      demoTerms,
    );
  near(total(5).total - total(3).total, 16000 * Math.PI);
});
test('two additional holes reproduce the proposal', () => {
  const a = estimate(part(rect()), demoTerms),
    b = estimate(withHoles(circle(0, 15, 3), circle(0, -15, 3)), demoTerms);
  near(b.total - a.total, 12000 * Math.PI + 100000);
});
test('sheet transition, derived capacity and purchase mass', () => {
  const [a, b] = demos[2].files.map((f) => estimate(measure(readDXF(f)), demoTerms));
  assert.equal(a.layout.sheets, 10);
  assert.equal(b.layout.sheets, 11);
  near(b.material - a.material, ((1219 * 2438 * 3 * 7.85) / 1e6) * 1250);
});
test('rotation permitted or locked', () => {
  const p = part(rect(90, 40)),
    s = { ...demoTerms.sheet, margin: 0, spacing: 0, width: 45, height: 100 };
  assert.equal(planStock(p, { ...demoTerms, sheet: s }).capacity, 1);
  const locked = { ...demoTerms, sheet: { ...s, rotate: false } };
  assert.equal(planStock(p, locked), null);
  assert.throws(() => estimate(p, locked), /fit/);
  assert.equal(estimate(p, { ...locked, basis: 'net' }).layout, null);
});
test('row plan always fits, with and without rotation and margin', () => {
  const p = part(rect(100, 60));
  for (let i = 0; i < 150; i++) {
    const sheet = {
      width: 127 + 11 * i,
      height: 255 + i * 7,
      margin: i % 8,
      spacing: i % 5,
      rotate: i % 3 !== 0,
    };
    const r = planStock(p, { ...demoTerms, sheet });
    const W = (r.vertical ? sheet.height : sheet.width) - 2 * sheet.margin;
    const H = (r.vertical ? sheet.width : sheet.height) - 2 * sheet.margin;
    let used = -sheet.spacing,
      n = 0;
    for (const row of r.rows) {
      const w = row.turned !== r.vertical ? p.height : p.width,
        h = row.turned !== r.vertical ? p.width : p.height;
      assert.ok(sheet.rotate || !row.turned);
      assert.ok(row.perRow * (w + sheet.spacing) - sheet.spacing <= W);
      n += row.perRow * row.count;
      used += row.count * (h + sheet.spacing);
    }
    assert.ok(used <= H && r.utilization <= 1 && r.capacity === n);
  }
});
for (const [label, data, pattern] of [
  ['gap', line(0, 0, 5, 0), /Open/],
  ['duplicate', [...rect(), ...rect()], /duplicate/i],
  ['overlap', [...rect(), ...circle(0, 0, 5), ...circle(7, 0, 5)], /overlapping/i],
  ['tangency', [...rect(), ...circle(0, 25, 5)], /touching/i],
  ['nested', [...rect(), ...circle(0, 0, 10), ...circle(0, 0, 3)], /island/i],
  ['two separate parts', [...rect(), ...circle(100, 100, 4)], /one part/],
  [
    'bow tie',
    poly([
      [0, 0],
      [8, 8],
      [8, 0],
      [0, 8],
    ]),
    /intersection/i,
  ],
  ['unknown block', [...rect(), 0, 'INSERT', 2, 'PART'], /Unsupported/],
  ['non-planar', [...circle(0, 0, 2), 30, 10], /flat/],
  ['non-finite', circle(0, 0, NaN), /Invalid/],
  ['zero width profile', rect(0, 2), /Degenerate/],
])
  test('do not quote: ' + label, () => assert.throws(() => part(data), pattern));
test('truncation and binary data are rejected', () => {
  for (const data of ['AutoCAD Binary DXF\0', file(rect()).slice(0, -6), 'no DXF', ''])
    assert.throws(() => readDXF(data));
});
test('non-physical or fractional inputs cannot reach a quote', () => {
  for (const bad of [
    { quantity: 1.2 },
    { quantity: 0 },
    { perKg: -1 },
    { thickness: NaN },
    { density: Infinity },
  ]) {
    assert.throws(() => estimate(shaft(0), { ...demoTerms, ...bad }));
  }
});
test('reports escape spreadsheet formulas and omit raw paths', () => {
  const pair = demos[0].files.map((f) => measure(readDXF(f)));
  const m = {
    pair,
    diff: compare(...pair),
    terms: demoTerms,
    estimates: pair.map((p) => estimate(p, demoTerms)),
  };
  const names = ['=formula.dxf', 'simple.dxf'];
  assert.ok(csv(m, names).includes("'=formula.dxf"));
  const data = report(m, names);
  assert.equal(Math.round(data.costDelta), 162832);
  assert.equal(data.comparison.changes.length, 5);
  assert.ok(!JSON.stringify(data).includes('edges'));
});
