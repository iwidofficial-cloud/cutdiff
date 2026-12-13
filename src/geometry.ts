import { Arc, Point, Polygon } from '@flatten-js/core';
import { paths, requireThat, TAU, type Drawing, type Edge, type Unit } from './dxf.ts';

export interface XY {
  x: number;
  y: number;
}
export interface Bounds {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}
export interface Contour {
  center: XY;
  bounds: Bounds;
  radius?: number;
  hole: boolean;
  length: number;
  area: number;
  edges: Edge[];
}
export interface Part {
  contours: Contour[];
  width: number;
  height: number;
  area: number;
  length: number;
  unit: Unit;
  layers: string[];
  otherLayers: string[];
  annotations: number;
  paperSpace: number;
}
export const distance = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
const JOIN = 1e-6;

/** Node degree must be two. A gap is never filled using the revision tolerance. */
function stitch(edges: Edge[]): Edge[][] {
  const vertices: { p: Point; incident: number[] }[] = [];
  const cells = new Map<string, number[]>();
  function endpoint(p: Point, i: number) {
    const x = Math.floor(p.x / JOIN),
      y = Math.floor(p.y / JOIN);
    for (let a = x - 1; a <= x + 1; a++)
      for (let b = y - 1; b <= y + 1; b++) {
        for (const id of cells.get(a + ',' + b) ?? []) {
          const v = vertices[id];
          if (distance(v.p, p) <= JOIN) {
            v.incident.push(i);
            return id;
          }
        }
      }
    const key = x + ',' + y;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(vertices.length);
    return vertices.push({ p, incident: [i] }) - 1;
  }
  const nodes = edges.map((e, i) => [endpoint(e.start, i), endpoint(e.end, i)]);
  for (const v of vertices)
    requireThat(
      v.incident.length === 2,
      (v.incident.length === 1 ? 'Open path' : 'Branch or duplicate') +
        ' @ ' +
        v.p.x.toFixed(3) +
        ', ' +
        v.p.y.toFixed(3) +
        ' mm',
    );
  const used = new Set<number>(),
    loops: Edge[][] = [];
  for (let start = 0; start < edges.length; start++) {
    if (used.has(start)) continue;
    const loop: Edge[] = [];
    let id = start,
      from = nodes[id][0];
    do {
      requireThat(!used.has(id), 'Invalid chain');
      used.add(id);
      const forward = nodes[id][0] === from;
      loop.push(forward ? edges[id] : edges[id].reverse());
      from = nodes[id][forward ? 1 : 0];
      const [a, b] = vertices[from].incident;
      id = a === id ? b : a;
    } while (id !== start);
    requireThat(loops.length < 500, 'Limit of 500 contours per part');
    loops.push(loop);
  }
  return loops;
}

export function measure(drawing: Drawing, opts: { layers?: string[]; unit?: Unit } = {}): Part {
  const views = measureViews(drawing, opts);
  requireThat(views.length === 1, 'Select one part and one projection');
  return views[0];
}

/** Separate disjoint drawing views for interactive review. Quoting still requires a single part. */
export function measureViews(
  drawing: Drawing,
  opts: { layers?: string[]; unit?: Unit } = {},
): Part[] {
  const unit = opts.unit ?? drawing.unit;
  requireThat(unit, 'Select drawing units');
  const layers = [...new Set(opts.layers ?? drawing.layers.keys())];
  const loops = stitch(paths(drawing, layers, unit));
  const vertices = loops.reduce((n, loop) => n + loop.reduce((s, e) => s + divisions(e), 0), 0);
  requireThat(vertices <= 100000, 'Display mesh exceeds 100,000 points');
  const shapes = loops
    .map((edges) => {
      const polygon = new Polygon(edges);
      const area = polygon.area();
      requireThat(
        Number.isFinite(area) && area > 1e-7 && polygon.isValid(),
        'Self-intersection or zero area',
      );
      const { xmin, ymin, xmax, ymax } = polygon.box;
      const first = edges[0];
      const circle =
        first instanceof Arc &&
        edges.every(
          (e) =>
            e instanceof Arc && distance(first.pc, e.pc) < JOIN && Math.abs(first.r - e.r) < JOIN,
        ) &&
        Math.abs(edges.reduce((s, e) => s + (e as Arc).sweep, 0) - TAU) < JOIN;
      const contour: Contour = {
        center: { x: (xmin + xmax) / 2, y: (ymin + ymax) / 2 },
        bounds: { xmin, ymin, xmax, ymax },
        radius: circle ? (first as Arc).r : undefined,
        hole: false,
        edges,
        area,
        length: edges.reduce((s, e) => s + e.length, 0),
      };
      return { polygon, contour };
    })
    .sort((a, b) => b.contour.area - a.contour.area);
  requireThat(shapes.length, 'No closed contour');
  const groups = new Map<number, Contour[]>();
  for (let i = 0; i < shapes.length; i++) {
    const { polygon, contour } = shapes[i];
    let owner = i;
    for (let j = 0; j < i; j++) {
      const parent = shapes[j].polygon;
      if (!parent.box.intersect(polygon.box)) continue;
      requireThat(!parent.intersect(polygon).length, 'Touching, duplicate or overlapping contours');
      const inside = parent.contains(contour.edges[0].start);
      if (inside) {
        requireThat(owner === i && !shapes[j].contour.hole, 'Nested island inside a hole');
        owner = j;
      }
    }
    contour.hole = owner !== i;
    if (!groups.has(owner)) groups.set(owner, []);
    groups.get(owner)!.push(contour);
  }
  return Array.from(groups.values(), (contours) => {
    const area = contours.reduce((sum, c) => sum + (c.hole ? -c.area : c.area), 0);
    const { xmin, xmax, ymin, ymax } = contours[0].bounds;
    requireThat(area > 1e-7, 'Non-positive net area');
    return {
      contours,
      width: xmax - xmin,
      height: ymax - ymin,
      area,
      length: contours.reduce((sum, c) => sum + c.length, 0),
      unit,
      layers,
      otherLayers: Array.from(drawing.layers.keys()).filter((l) => !layers.includes(l)),
      annotations: drawing.annotations,
      paperSpace: drawing.paperSpace,
    };
  });
}

function divisions(e: Edge) {
  if (!(e instanceof Arc)) return 1;
  const step = Math.max(0.012, Math.min(Math.PI / 32, Math.sqrt(0.08 / e.r)));
  return Math.ceil(e.sweep / step);
}
/** Display mesh only. Financial calculations use lines and circular arcs analytically. */
export function points(contour: Contour): XY[] {
  const out: XY[] = [];
  for (const e of contour.edges) {
    if (e instanceof Arc) {
      const n = divisions(e);
      for (let i = 0; i < n; i++) {
        const t = e.startAngle + ((e.counterClockwise ? 1 : -1) * e.sweep * i) / n;
        out.push({ x: e.pc.x + e.r * Math.cos(t), y: e.pc.y + e.r * Math.sin(t) });
      }
    } else out.push({ x: e.start.x, y: e.start.y });
  }
  return out;
}
