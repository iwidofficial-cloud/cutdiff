import { Polygon, Point } from '@flatten-js/core';
import { Vector2, Vector3 } from 'three';
import { analyze, plates, prism, scaled, validate, type Item3 } from './mesh.ts';

export type Parameter = 'x' | 'y' | 'z' | 'diameter' | 'depth';
export type Change = { key: Parameter; value: number; opening: number; linked: boolean };
export function factors(dims: number[], change: Change) {
  const i = ['x', 'y', 'z'].indexOf(change.key);
  if (!dims[i] || !Number.isFinite(change.value) || change.value < 0.0001 || change.value > 1000000)
    throw Error('Range');
  const k = change.value / dims[i];
  return change.linked ? new Vector3(k, k, k) : new Vector3(1, 1, 1).setComponent(i, k);
}

// Check every contour touched by a change, keeping the opening identifiers
// stable even when the edited circle becomes larger than its neighbour.
function clearance(paths: Vector2[][], changed: number, holes: NonNullable<Item3['openings']>) {
  const polygons = new Map<number, Polygon>();
  function poly(i: number) {
    if (!polygons.has(i)) polygons.set(i, new Polygon(paths[i].map((p) => new Point(p.x, p.y))));
    return polygons.get(i)!;
  }
  function inside(i: number, j: number) {
    const start = paths[j][0];
    return poly(i).contains(new Point(start.x, start.y));
  }
  for (let i = 1; i < paths.length; i++) {
    if (changed > 0 && changed !== i) continue;
    if (!inside(0, i) || poly(0).intersect(poly(i)).length) throw Error('Overlap');
    if (!changed) continue;
    const a = holes[i - 1];
    for (let j = 1; j < paths.length; j++) {
      if (i === j) continue;
      const b = holes[j - 1];
      if (a.diameter && b.diameter) {
        if (Math.hypot(a.x - b.x, a.y - b.y) <= (a.diameter + b.diameter) / 2 + 1e-6)
          throw Error('Overlap');
      } else if (
        poly(i).box.intersect(poly(j).box) &&
        (inside(i, j) || inside(j, i) || poly(i).intersect(poly(j)).length)
      )
        throw Error('Overlap');
    }
  }
}

export function modify(item: Item3, dims: number[], change: Change): Item3 {
  const { key, value, opening: id, linked } = change;
  if (!Number.isFinite(value) || value > 1e6 || value < (key === 'depth' ? 0 : 0.0001))
    throw Error('Range');
  const plate = plates.get(item);
  if (id < 0 && (!plate || linked)) return scaled(item, factors(dims, change));
  if (!plate || !item.openings) throw Error('Plate');
  const { left, low, bottom } = plate;
  const thickness = id < 0 && key === 'z' ? value : plate.thickness;
  const cuts = item.openings.map((h) => ({ ...h })),
    loops = plate.loops.slice();
  if (id < 0) {
    const f = factors(dims, change);
    if (key !== 'z')
      loops[0] = loops[0].map(
        (v) => new Vector2(left + (v.x - left) * f.x, low + (v.y - low) * f.y),
      );
  } else {
    const hole = cuts[id];
    if (!hole || key === 'z') throw Error('Opening');
    if (key === 'depth') hole.depth = value || undefined;
    else {
      const dx = key === 'x' ? value - hole.x : 0,
        dy = key === 'y' ? value - hole.y : 0;
      const k = key === 'diameter' ? value / (hole.diameter || 0) : 1;
      if (!Number.isFinite(k)) throw Error('Diameter');
      const x = left + hole.x,
        y = low + hole.y;
      loops[id + 1] = loops[id + 1].map(
        (v) => new Vector2(x + dx + (v.x - x) * k, y + dy + (v.y - y) * k),
      );
      hole.x += dx;
      hole.y += dy;
      if (key === 'diameter') hole.width = hole.height = hole.diameter = value;
    }
  }
  const pockets = new Map<number, number>();
  cuts.forEach((h, i) => {
    if (h.depth !== undefined) {
      if (!(h.depth > 0 && h.depth < thickness)) throw Error('Depth');
      pockets.set(i + 1, h.depth);
    }
  });
  if (key !== 'z' && key !== 'depth') clearance(loops, id + 1, cuts);
  const copy = validate({
    ...item,
    parts: [{ ...item.parts[0], xyz: prism(loops, thickness, bottom, pockets) }],
    openings: cuts,
    reconstruction: item.reconstruction ? { ...item.reconstruction, resized: true } : undefined,
  });
  plates.set(copy, { ...plate, loops, thickness });
  return copy;
}

export function inspectChange(item: Item3, model: Item3) {
  const result = analyze(model);
  if (plates.has(item) && !result.volume) throw Error('Overlap');
  return result;
}

export class History {
  past: Item3[] = [];
  future: Item3[] = [];
  save(item: Item3) {
    this.future = [];
    this.past.push(item);
    this.limit(this.past);
  }
  limit(stack: Item3[]) {
    let bytes = 0;
    for (let i = stack.length - 1; i >= 0; i--) {
      bytes += stack[i].parts.reduce((n, p) => n + p.xyz.byteLength, 0);
      if (bytes > 40000000 || stack.length - i > 20) {
        stack.splice(0, i + 1);
        break;
      }
    }
  }
  step(item: Item3, redo = false) {
    const [from, to] = redo ? [this.future, this.past] : [this.past, this.future];
    const next = from.pop();
    if (next) {
      to.push(item);
      this.limit(to);
    }
    return next;
  }
}
