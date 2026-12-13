import { Arc } from '@flatten-js/core';
import { requireThat } from './dxf.ts';
import { distance, type Contour, type Part, type XY } from './geometry.ts';

export type ChangeKind =
  'added' | 'removed' | 'moved' | 'resized' | 'reshaped' | 'moved-resized' | 'moved-reshaped';
export interface Change {
  kind: ChangeKind;
  a: number | null;
  b: number | null;
  dx: number;
  dy: number;
  oldDiameter?: number;
  newDiameter?: number;
}
export interface Comparison {
  tolerance: number;
  alignment: 'origin' | 'center';
  offset: XY;
  changes: Change[];
  unchanged: number;
  uncertain: boolean;
}
const shift = (p: XY, o: XY) => ({ x: p.x + o.x, y: p.y + o.y });

/** Ignore entity handles, edge order and traversal direction. Compare actual line/arc geometry. */
function sameShape(a: Contour, b: Contour, tol: number) {
  if (a.radius !== undefined || b.radius !== undefined)
    return (
      a.radius !== undefined && b.radius !== undefined && 2 * Math.abs(a.radius - b.radius) <= tol
    );
  const n = a.edges.length;
  if (n !== b.edges.length) return false;
  const offset = { x: a.center.x - b.center.x, y: a.center.y - b.center.y };
  const equal = (p: XY, q: XY) => distance(p, shift(q, offset)) <= tol;
  for (let k = 0; k < n; k++) {
    for (const reverse of [false, true]) {
      const start = b.edges[k];
      if (!equal(a.edges[0].start, reverse ? start.end : start.start)) continue;
      const match = a.edges.every((e, i) => {
        const f = b.edges[(k + (reverse ? -i : i) + n) % n];
        if (e instanceof Arc !== f instanceof Arc) return false;
        return (
          equal(e.start, reverse ? f.end : f.start) &&
          equal(e.end, reverse ? f.start : f.end) &&
          (!(e instanceof Arc) ||
            (equal(e.middle(), f.middle()) && Math.abs(e.length - f.length) <= tol))
        );
      });
      if (match) return true;
    }
  }
  return false;
}

export function compare(
  left: Part,
  right: Part,
  options: { tolerance?: number; alignment?: 'origin' | 'center' } = {},
): Comparison {
  const { tolerance = 0.01, alignment = 'origin' } = options;
  requireThat(
    Number.isFinite(tolerance) && tolerance >= 0 && tolerance <= 1,
    'Tolerance must be 0–1 mm',
  );
  requireThat(alignment === 'origin' || alignment === 'center', 'Invalid alignment');
  const tol = tolerance + 1e-8;
  const a = left.contours,
    b = right.contours;
  const offset =
    alignment === 'center'
      ? { x: a[0].center.x - b[0].center.x, y: a[0].center.y - b[0].center.y }
      : { x: 0, y: 0 };
  const changes: Change[] = [];
  let unchanged = 0,
    uncertain = false;
  const usedA = new Set<number>(),
    usedB = new Set<number>();
  function pair(i: number, j: number) {
    const p = a[i],
      q = b[j];
    usedA.add(i);
    usedB.add(j);
    const dx = q.center.x + offset.x - p.center.x,
      dy = q.center.y + offset.y - p.center.y;
    const moved = Math.hypot(dx, dy) > tol;
    const same = sameShape(p, q, tol);
    if (!moved && same) {
      unchanged++;
      return;
    }
    const circles = p.radius !== undefined && q.radius !== undefined;
    const kind = same
      ? 'moved'
      : circles
        ? moved
          ? 'moved-resized'
          : 'resized'
        : moved
          ? 'moved-reshaped'
          : 'reshaped';
    changes.push({
      kind,
      a: i,
      b: j,
      dx,
      dy,
      oldDiameter: p.radius && 2 * p.radius,
      newDiameter: q.radius && 2 * q.radius,
    });
  }
  pair(0, 0);
  // Match colocated features first. Only infer movement between unambiguous mutual neighbours.
  type Candidate = { i: number; j: number; d: number };
  function round(colocated: boolean) {
    const leftMap = new Map<number, Candidate[]>(),
      rightMap = new Map<number, Candidate[]>();
    for (let i = 1; i < a.length; i++) {
      if (usedA.has(i)) continue;
      for (let j = 1; j < b.length; j++) {
        if (usedB.has(j)) continue;
        const d = distance(a[i].center, shift(b[j].center, offset));
        if (colocated ? d > tol : d <= tol) continue;
        if (!colocated) {
          if (Boolean(a[i].radius) !== Boolean(b[j].radius)) continue;
          const size = Math.max(Math.sqrt(a[i].area), Math.sqrt(b[j].area));
          if (d > Math.max(size * 2, Math.min(left.width, left.height) * 0.15)) continue;
        }
        const match = { i, j, d };
        if (!leftMap.has(i)) leftMap.set(i, []);
        if (!rightMap.has(j)) rightMap.set(j, []);
        leftMap.get(i)!.push(match);
        rightMap.get(j)!.push(match);
      }
    }
    const nearest = (list: Candidate[]) => {
      list.sort((x, y) => x.d - y.d);
      return list.length > 1 && list[1].d <= list[0].d + tol ? undefined : list[0];
    };
    for (const list of leftMap.values()) {
      const best = nearest(list);
      if (!best || nearest(rightMap.get(best.j)!) !== best) {
        uncertain = true;
        continue;
      }
      pair(best.i, best.j);
    }
  }
  round(true);
  round(false);
  a.forEach((c, i) => {
    if (!usedA.has(i))
      changes.push({
        kind: 'removed',
        a: i,
        b: null,
        dx: 0,
        dy: 0,
        oldDiameter: c.radius && 2 * c.radius,
      });
  });
  b.forEach((c, j) => {
    if (!usedB.has(j))
      changes.push({
        kind: 'added',
        a: null,
        b: j,
        dx: 0,
        dy: 0,
        newDiameter: c.radius && 2 * c.radius,
      });
  });
  return { tolerance, alignment, offset, changes, unchanged, uncertain };
}
