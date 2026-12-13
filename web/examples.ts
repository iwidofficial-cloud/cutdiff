// All demo dimensions below are synthetic. Sample downloads use the same DXF reader as imports.
export type Vertex = [number, number, number?];
export const circle = (x: number, y: number, r: number) => [
  0,
  'CIRCLE',
  8,
  'CUT',
  10,
  x,
  20,
  y,
  40,
  r,
];
export const poly = (v: Vertex[]) => [
  0,
  'LWPOLYLINE',
  8,
  'CUT',
  90,
  v.length,
  70,
  1,
  ...v.flatMap(([x, y, k]) => [10, x, 20, y, ...(k ? [42, k] : [])]),
];
export const file = (data: (string | number)[], units = 4) =>
  [
    0,
    'SECTION',
    2,
    'HEADER',
    9,
    '$ACADVER',
    1,
    'AC1015',
    9,
    '$INSUNITS',
    70,
    units,
    0,
    'ENDSEC',
    0,
    'SECTION',
    2,
    'ENTITIES',
    ...data,
    0,
    'ENDSEC',
    0,
    'EOF',
    '',
  ].join('\n');
const slot = (x: number) =>
  poly([
    [x + 5, -10],
    [x + 5, 10, 1],
    [x - 5, 10],
    [x - 5, -10, 1],
  ]);
const bolt = (i: number) =>
  circle(
    +(32 * Math.cos((i * Math.PI) / 4)).toFixed(6),
    +(32 * Math.sin((i * Math.PI) / 4)).toFixed(6),
    3,
  );
function housing(b: boolean) {
  const elements = poly([
    [-84, -35],
    [-71, -48],
    [-38, -48],
    [-33, -43],
    [33, -43],
    [38, -48],
    [71, -48],
    [84, -35],
    [84, -17],
    [78, -11],
    [78, 11],
    [84, 17],
    [84, 35],
    [71, 48],
    [38, 48],
    [33, 43],
    [-33, 43],
    [-38, 48],
    [-71, 48],
    [-84, 35],
    [-84, 17],
    [-78, 11],
    [-78, -11],
    [-84, -17],
  ]);
  elements.push(...circle(0, 0, b ? 21 : 17), ...slot(-49), ...slot(49));
  for (const x of [-68, b ? 62 : 68]) for (const y of [-31, 31]) elements.push(...circle(x, y, 5));
  for (let i = 0; i < 8; i++) if (b || i % 4) elements.push(...bolt(i));
  return file(elements);
}
function ring(b: boolean) {
  const data = [...circle(0, 0, 47), ...circle(0, 0, 19)];
  for (let i = 0; i < 8; i++) if (!b || (i !== 2 && i !== 6)) data.push(...bolt(i));
  return file(data);
}
function plate(b: boolean) {
  const x = b ? 102 : 97;
  return file([
    ...poly([
      [-x, -57],
      [-x + 9, -66],
      [x - 9, -66],
      [x, -57],
      [x, 57],
      [x - 9, 66],
      [-x + 9, 66],
      [-x, 57],
    ]),
    ...[-76, 76].flatMap((i) => [-45, 45].flatMap((j) => circle(i, j, 7))),
    ...circle(0, 0, 38),
  ]);
}
export const demos = [housing, ring, plate].map((make, i) => ({
  code: ['PL-168', 'FL-094', 'BP-204'][i],
  files: [make(false), make(true)],
}));
