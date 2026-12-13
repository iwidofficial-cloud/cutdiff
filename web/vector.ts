import { distance, type Pt } from './trace.ts';
export type Stroke = { path: Pt[]; curved: boolean };
function corner(a: Pt, b: Pt, c: Pt, d: Pt, limit: number): Pt {
  const x = b[0] - a[0],
    y = b[1] - a[1],
    u = d[0] - c[0],
    v = d[1] - c[1];
  const det = x * v - y * u;
  if (Math.abs(det) > 0.2 * Math.hypot(x, y) * Math.hypot(u, v)) {
    const t = ((c[0] - b[0]) * v - (c[1] - b[1]) * u) / det;
    const p: Pt = [b[0] + t * x, b[1] + t * y];
    if (distance(b, p) <= limit && distance(c, p) <= limit) return p;
  }
  return [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
}

// Cluster endpoints by actual page distance, including neighbours across a
// spatial-hash boundary. A branch, tie or unmatched tip leaves the chain open.
export function closePaths(open: Stroke[], tolerance = 0.55) {
  const grid = new Map<string, number[]>();
  const points = open.flatMap(({ path }) => [path[0], path[path.length - 1]]);
  const key = (x: number, y: number) => x + ',' + y;
  const cell = ([x, y]: Pt) => [Math.floor(x / tolerance), Math.floor(y / tolerance)];
  for (const [i, p] of points.entries()) {
    const [x, y] = cell(p),
      k = key(x, y);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push(i);
  }
  const other = new Int32Array(points.length).fill(-1);
  let budget = 500000;
  for (const [i, p] of points.entries()) {
    const [x, y] = cell(p);
    let next = -1;
    around: for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(key(x + dx, y + dy)) ?? []) {
          if (--budget < 0) return [];
          if (j === i || distance(points[j], p) > tolerance) continue;
          if (next !== -1) {
            next = -1;
            break around;
          }
          next = j;
        }
      }
    other[i] = next;
  }
  const used = new Set<number>(),
    closed: Stroke[] = [];
  for (let i = 0; i < open.length; i++) {
    if (used.has(i)) continue;
    let start = 2 * i,
      tip = start,
      curved = false;
    const line: Pt[] = [];
    while (line.length < 12000) {
      const index = tip >> 1;
      if (used.has(index)) break;
      used.add(index);
      const part = open[index];
      curved = curved || part.curved;
      const p = tip % 2 ? part.path.slice().reverse() : part.path;
      if (p.length > 12000) break;
      if (line.length) {
        const a = line.pop()!;
        line.push(corner(line[line.length - 1], a, p[0], p[1], tolerance), ...p.slice(1));
      } else line.push(...p);
      const out = tip ^ 1;
      tip = other[out];
      if (tip < 0 || other[tip] !== out) break;
      if (tip === start) {
        const last = line.pop()!;
        if (line.length >= 3)
          line[0] = corner(line[line.length - 1], last, line[0], line[1], tolerance);
        if (line.length >= 3) closed.push({ path: line, curved });
        break;
      }
    }
  }
  return closed;
}

// Adaptive cubic subdivision in page pixels. Very small arcs still get enough
// samples for a circle fit. Straight controls terminate without extra detail.
export function cubic(path: Pt[], b: Pt, c: Pt, d: Pt) {
  const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  function split(a: Pt, b: Pt, c: Pt, d: Pt, depth: number) {
    const error = (p: Pt, q: Pt, r: Pt) =>
      Math.hypot(p[0] - 2 * q[0] + r[0], p[1] - 2 * q[1] + r[1]);
    if (depth >= 7 || (depth >= 2 && Math.max(error(a, b, c), error(b, c, d)) < 0.11)) {
      path.push(d);
      return;
    }
    const ab = mid(a, b),
      bc = mid(b, c),
      cd = mid(c, d),
      abc = mid(ab, bc),
      bcd = mid(bc, cd),
      m = mid(abc, bcd);
    split(a, ab, abc, m, depth + 1);
    split(m, bcd, cd, d, depth + 1);
  }
  split(path[path.length - 1], b, c, d, 0);
}
