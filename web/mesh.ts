// All analysis, file interchange and picking use right-handed millimetres with Z up.
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  ShapeUtils,
  Vector2,
  Vector3,
} from 'three';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { points, type Part } from '../src/index.ts';

export interface Body3 {
  name: string;
  xyz: Float32Array;
  color?: number;
  motion?: { pivot: [number, number]; spin: number; orbit: number; level: number };
}
export interface Item3 {
  name: string;
  parts: Body3[];
  format: string;
  // Plate openings in mm, measured from the lower left of the top-view bounds.
  openings?: {
    x: number;
    y: number;
    width: number;
    height: number;
    diameter?: number;
    depth?: number;
  }[];
  reconstruction?: import('./restore.ts').Evidence;
}
// Keep the source image in this tab only. It never enters a model or worker message.
export const references = new WeakMap<Item3, HTMLCanvasElement>();
// Local editing data only. Neither the source drawing nor a polygon library
// object needs to enter a worker message or a downloaded inspection report.
export const plates = new WeakMap<
  Item3,
  { loops: Vector2[][]; thickness: number; bottom: number; left: number; low: number }
>();
export const MAX_TRIANGLES = 400000;
export const MAX_PARTS = 256;
export function validate(m: Item3) {
  const n = m.parts.reduce((s, p) => s + p.xyz.length / 9, 0);
  if (!n || !m.parts.length || m.parts.length > MAX_PARTS || n > MAX_TRIANGLES)
    throw Error('1–400,000 triangles · 1–256 parts');
  for (const { xyz } of m.parts) {
    if (xyz.length % 9 || !xyz.length || xyz.some((x) => !Number.isFinite(x) || Math.abs(x) > 1e8))
      throw Error('Invalid mesh coordinates');
  }
  const box = bounds(m);
  if (box.getSize(new Vector3()).length() < 1e-6) throw Error('No measurable geometry');
  return m;
}
export function bounds(item: Item3) {
  const box = new Box3();
  for (const p of item.parts) box.union(new Box3().setFromArray(p.xyz));
  return box;
}
export function scaled(item: Item3, factor: Vector3) {
  const c = bounds(item).getCenter(new Vector3()).toArray(),
    f = factor.toArray();
  const next = validate({
    ...item,
    openings: item.openings?.map((o) => ({
      x: o.x * f[0],
      y: o.y * f[1],
      width: o.width * f[0],
      height: o.height * f[1],
      diameter: o.diameter && f[0] === f[1] ? o.diameter * f[0] : undefined,
      depth: o.depth === undefined ? undefined : o.depth * f[2],
    })),
    reconstruction: item.reconstruction ? { ...item.reconstruction, resized: true } : undefined,
    parts: item.parts.map((p) => ({
      ...p,
      motion: undefined,
      xyz: p.xyz.map((x, i) => (x - c[i % 3]) * f[i % 3] + c[i % 3]),
    })),
  });
  const source = plates.get(item);
  if (source) {
    const X = (x: number) => (x - c[0]) * f[0] + c[0],
      Y = (y: number) => (y - c[1]) * f[1] + c[1];
    plates.set(next, {
      left: X(source.left),
      low: Y(source.low),
      bottom: (source.bottom - c[2]) * f[2] + c[2],
      thickness: source.thickness * f[2],
      loops: source.loops.map((path) => path.map((p) => new Vector2(X(p.x), Y(p.y)))),
    });
  }
  return next;
}
export function geometry(xyz: Float32Array) {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(xyz, 3));
  g.computeVertexNormals();
  return g;
}
export function triangles(g: BufferGeometry) {
  const pos = g.getAttribute('position'),
    index = g.getIndex();
  const result = new Float32Array((index?.count ?? pos.count) * 3);
  const v = new Vector3();
  for (let i = 0; i < result.length / 3; i++)
    v.fromBufferAttribute(pos, index ? index.getX(i) : i).toArray(result, i * 3);
  return result;
}

// Explicit winding gives inner walls inward normals even when DXF loops arrive reversed.
export function prism(
  rings: Vector2[][],
  height: number,
  bottom = 0,
  pockets: Map<number, number> = new Map(),
) {
  if (!Number.isFinite(height) || height <= 0) throw Error('Thickness must be positive');
  const loops = rings.map((r, i) =>
    ShapeUtils.isClockWise(r) === (i === 0) ? [...r].reverse() : [...r],
  );
  const top = ShapeUtils.triangulateShape(loops[0], loops.slice(1));
  const back = loops.filter((_, i) => !pockets.has(i));
  const underside = pockets.size ? ShapeUtils.triangulateShape(back[0], back.slice(1)) : top;
  const floors = new Map<number, number[][]>();
  let extra = 0;
  for (const [i, depth] of pockets) {
    if (!i || !loops[i] || !(depth > 0 && depth < height))
      throw Error('Pocket depth must be less than thickness');
    const faces = ShapeUtils.triangulateShape(loops[i], []);
    floors.set(i, faces);
    extra += faces.length;
  }
  const v = loops.flat(),
    backVertices = back.flat(),
    data = new Float32Array((top.length + underside.length + extra + v.length * 2) * 9);
  let k = 0;
  let level = bottom;
  const pt = (p: Vector2, top = false) => {
    data[k++] = p.x;
    data[k++] = p.y;
    data[k++] = top ? bottom + height : level;
  };
  for (const [a, b, c] of top) {
    pt(v[a], true);
    pt(v[b], true);
    pt(v[c], true);
    if (!pockets.size) {
      pt(v[c]);
      pt(v[b]);
      pt(v[a]);
    }
  }
  if (pockets.size)
    for (const [a, b, c] of underside) {
      pt(backVertices[c]);
      pt(backVertices[b]);
      pt(backVertices[a]);
    }
  for (const [idx, r] of loops.entries()) {
    level = pockets.has(idx) ? bottom + height - pockets.get(idx)! : bottom;
    for (const face of floors.get(idx) ?? []) for (const j of face) pt(r[j]);
    for (let i = 0; i < r.length; i++) {
      const a = r[i],
        b = r[(i + 1) % r.length];
      pt(a);
      pt(b);
      pt(b, true);
      pt(a);
      pt(b, true);
      pt(a, true);
    }
  }
  return data;
}
export function fromPart(p: Part, t: number, name: string, pockets?: Map<number, number>): Item3 {
  const loops = p.contours.map((c) => points(c).map((q) => new Vector2(q.x, q.y)));
  const xyz = prism(loops, t, 0, pockets);
  const origin = p.contours[0].bounds;
  const openings = p.contours.slice(1).map((c, i) => ({
    x: c.center.x - origin.xmin,
    y: c.center.y - origin.ymin,
    width: c.bounds.xmax - c.bounds.xmin,
    height: c.bounds.ymax - c.bounds.ymin,
    diameter: c.radius ? 2 * c.radius : undefined,
    depth: pockets?.get(i + 1),
  }));
  const result = validate({ name, format: 'DXF', parts: [{ name: 'Plate', xyz }], openings });
  plates.set(result, { loops, thickness: t, bottom: 0, left: origin.xmin, low: origin.ymin });
  return result;
}
export function analyze(item: Item3) {
  let area = 0,
    volume = 0,
    invalid = 0,
    badEdges = 0,
    count = 0;
  const box = bounds(item),
    dims = box.getSize(new Vector3());
  const a = new Vector3(),
    b = a.clone(),
    c = a.clone(),
    n = a.clone(),
    v = a.clone();
  for (const body of item.parts) {
    const p = body.xyz,
      origin = new Box3().setFromArray(p).getCenter(new Vector3());
    const ids = new Map<string, number>(),
      edges = new Map<number, number>();
    const base = p.length / 3 + 1;
    function vertex(i: number) {
      const key = p[i] + ',' + p[i + 1] + ',' + p[i + 2];
      if (!ids.has(key)) ids.set(key, ids.size);
      return ids.get(key)!;
    }
    function edge(x: number, y: number) {
      const id = Math.min(x, y) * base + Math.max(x, y);
      // Store the first orientation, then 0 for an opposite mate. Further uses are non-manifold.
      const dir = x < y ? 1 : -1,
        prior = edges.get(id);
      edges.set(id, prior === undefined ? dir : prior === -dir ? 0 : 2);
    }
    let signed = 0;
    for (let i = 0; i < p.length; i += 9) {
      a.fromArray(p, i).sub(origin);
      b.fromArray(p, i + 3).sub(origin);
      c.fromArray(p, i + 6).sub(origin);
      n.subVectors(b, a).cross(v.subVectors(c, a));
      const size = n.length() / 2;
      if (size === 0) {
        invalid++;
        continue;
      }
      area += size;
      signed += a.dot(n) / 6;
      const u = vertex(i),
        w = vertex(i + 3),
        z = vertex(i + 6);
      edge(u, w);
      edge(w, z);
      edge(z, u);
    }
    for (const value of edges.values()) if (value !== 0) badEdges++;
    volume += Math.abs(signed);
    count += p.length / 9;
  }
  return {
    dims: dims.toArray(),
    area,
    volume: badEdges || invalid || !volume ? null : volume,
    badEdges,
    invalid,
    count,
    parts: item.parts.length,
  };
}
export type Axis = 0 | 1 | 2;
// Half-open rule: count only the edge that crosses the plane, not its on-plane neighbour.
export function section(item: Item3, axis: Axis, level: number) {
  const lines: number[] = [];
  const k = (axis + 1) % 3,
    h = (axis + 2) % 3;
  for (const { xyz: p } of item.parts) {
    for (let i = 0; i < p.length; i += 9) {
      const start = lines.length;
      for (let j = 0; j < 3; j++) {
        const a = i + j * 3,
          b = i + ((j + 1) % 3) * 3;
        const d = p[a + axis] - level,
          e = p[b + axis] - level;
        if (d < 0 === e < 0) continue;
        const t = d / (d - e);
        lines.push(p[a + k] + (p[b + k] - p[a + k]) * t, p[a + h] + (p[b + h] - p[a + h]) * t);
      }
      if (
        lines.length > start &&
        Math.hypot(lines[start] - lines[start + 2], lines[start + 1] - lines[start + 3]) < 1e-8
      )
        lines.length = start;
    }
  }
  return lines;
}
export function sectionDXF(lines: number[]) {
  if (!lines.length) throw Error('Empty section');
  const groups = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$ACADVER',
    '1',
    'AC1015',
    '9',
    '$INSUNITS',
    '70',
    '4',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
  ];
  for (let i = 0; i < lines.length; i += 4)
    groups.push(
      '0',
      'LINE',
      '8',
      'SECTION',
      '10',
      String(lines[i]),
      '20',
      String(lines[i + 1]),
      '11',
      String(lines[i + 2]),
      '21',
      String(lines[i + 3]),
    );
  return groups.join('\n') + '\n0\nENDSEC\n0\nEOF\n';
}
export async function exportMesh(item: Item3, format: 'stl' | 'glb') {
  const root = new Group();
  const meshes = item.parts.map(({ xyz, name, color }) => {
    // GLB conversion rewrites vertex coordinates. Keep the live mm model immutable.
    const g = geometry(format === 'glb' ? xyz.slice() : xyz);
    if (format === 'glb') {
      // Rotate Z up to Y up without introducing near-zero drift at welded edges.
      const pos = g.getAttribute('position');
      for (let j = 0; j < pos.count; j++)
        pos.setXYZ(j, pos.getX(j) * 0.001, pos.getZ(j) * 0.001, -pos.getY(j) * 0.001);
      g.computeVertexNormals();
    }
    const m = new Mesh(
      g,
      new MeshStandardMaterial({ color: color ?? 0xb4c0cb, metalness: 0.72, roughness: 0.35 }),
    );
    m.name = name;
    root.add(m);
    return m;
  });
  try {
    if (format === 'stl') return new STLExporter().parse(root, { binary: true }).buffer;
    const out = await new GLTFExporter().parseAsync(root, { binary: true });
    if (!(out instanceof ArrayBuffer)) throw Error('GLB encoding failed');
    return out;
  } finally {
    for (const m of meshes) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}

// Material presets have representative densities in g/cm³. They are never inferred from files.
export const metals = [
  ['스테인리스', 'Stainless', 7.93, 0xc4cdd6],
  ['탄소강', 'Steel', 7.85, 0x97a6b5],
  ['알루미늄', 'Aluminium', 2.7, 0xd2dae1],
  ['황동', 'Brass', 8.5, 0xdbab5c],
  ['구리', 'Copper', 8.96, 0xd28159],
  ['티타늄', 'Titanium', 4.51, 0x95939a],
] as const;
