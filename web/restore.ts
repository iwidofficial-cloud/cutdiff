import { distance, ring, type Profile, type Pt, type Ring } from './trace.ts';
import { measure, readDXF, points, type Part } from '../src/index.ts';
import { fromPart, validate, analyze, type Item3 } from './mesh.ts';

export interface Label {
  value: string;
  x: number;
  y: number;
}
export interface Evidence {
  source: 'pdf-vector' | 'pdf-pixels' | 'photo' | 'dwg' | 'dwg-mesh';
  page?: number;
  view?: number;
  scale: 'text' | 'paper' | 'assumed' | 'drawing' | 'calibrated' | 'manual';
  depth: 'text' | 'projection' | 'default' | 'manual' | 'revolved' | 'mesh';
  method: 'plate' | 'turn' | 'mesh';
  widthMm: number;
  thicknessMm?: number;
  throughCuts?: number;
  correctedCircles?: number;
  dimensionConflict?: boolean;
  pockets?: { opening: number; depthMm: number; xMm: number; yMm: number }[];
  layers?: string[];
  unit?: string;
  notices?: number;
  version?: string;
  rectified?: boolean;
  trace?: { refined: boolean; skewDegrees: number; repairedPixels: number };
  resized?: boolean;
}
export function hints(profiles: Profile[], index: number, labels: Label[], paperScale = 0) {
  const r = profiles[index].outer;
  const normalize = (s: string) => s.normalize('NFKC').replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2');
  const text = labels
    .map((l) => normalize(l.value))
    .join(' ')
    .replace(/\s+/g, ' ')
    .toUpperCase();
  const fits = (w: number, h: number) =>
    w > 0 && h > 0 && Math.abs(((w / h) * r.h) / r.w - 1) < 0.025;
  const triples = [
    ...text.matchAll(
      /(?<![\d.,])(?:W\s*)?(\d+(?:\.\d+)?)\s*(?:MM\s*)?[X×*]\s*(?:H\s*)?(\d+(?:\.\d+)?)\s*(?:MM\s*)?[X×*]\s*(?:T\s*)?(\d+(?:\.\d+)?)\s*MM\b/g,
    ),
  ];
  const matching = triples.filter((m) => fits(+m[1], +m[2]) || fits(+m[2], +m[1]));
  const ambiguous = new Set(matching.map((m) => [+m[1], +m[2], +m[3]].join('/'))).size > 1;
  const triple = matching[0] ?? triples[0];
  const a = Number(
    triple?.[1] ??
      text.match(/(?:WIDTH|가로|너비|폭)\s*[:=]?\s*(\d+(?:\.\d+)?)/)?.[1] ??
      text.match(/(\d+(?:\.\d+)?)\s*(?:MM\s*)?(?:WIDE|WIDTH|너비|폭)/)?.[1],
  );
  const b = Number(
    triple?.[2] ??
      text.match(/(?:HEIGHT|세로|높이)\s*[:=]?\s*(\d+(?:\.\d+)?)/)?.[1] ??
      text.match(/(\d+(?:\.\d+)?)\s*(?:MM\s*)?(?:DEEP|HIGH|HEIGHT|DEPTH|높이)/)?.[1],
  );
  const c = Number(
    triple?.[3] ??
      text.match(/(?:THICKNESS|THK|두께|\bT)\s*[:=.]?\s*(\d+(?:\.\d+)?)/)?.[1] ??
      text.match(/(\d+(?:\.\d+)?)\s*(?:MM\s*)?(?:THICK|THK|\bT\b)/)?.[1],
  );
  let width = r.w * paperScale || 100,
    depth = 3;
  let scale: Evidence['scale'] = paperScale ? 'paper' : 'assumed',
    basis: Evidence['depth'] = 'default';
  const metric =
    !ambiguous &&
    /(?:^|[^A-Z])MM(?:$|[^A-Z])|밀리미터/.test(text) &&
    !/\b(?:INCH|INCHES)\b/.test(text);
  const nearby = labels
    .map((l) => ({ ...l, value: normalize(l.value) }))
    .filter((l) => /^\s*\d+(\.\d+)?\s*(MM)?\s*$/i.test(l.value));
  const xs = nearby.filter(
    (l) => Math.abs(l.x - r.x) < r.w * 0.34 && Math.abs(Math.abs(l.y - r.y) - r.h / 2) < r.w * 0.32,
  );
  const ys = nearby.filter(
    (l) => Math.abs(l.y - r.y) < r.h * 0.34 && Math.abs(Math.abs(l.x - r.x) - r.w / 2) < r.h * 0.45,
  );
  const match = xs.find((x) =>
    ys.some((y) => x !== y && fits(parseFloat(x.value), parseFloat(y.value))),
  );
  if (metric && (fits(a, b) || fits(b, a) || match)) {
    width = fits(a, b) ? a : fits(b, a) ? b : parseFloat(match!.value);
    scale = 'text';
  } else if (paperScale) {
    const fraction = /(?:SCALE|축척)\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/.exec(text);
    if (fraction && +fraction[1] > 0 && +fraction[2] > 0) width *= +fraction[2] / +fraction[1];
  }
  const side = profiles.find(
    ({ outer: s }) =>
      s !== r &&
      s.h < r.h * 0.65 &&
      Math.abs(s.w / r.w - 1) < 0.017 &&
      Math.abs(s.x - r.x) < r.w * 0.03 &&
      Math.abs(s.y - r.y) > (r.h + s.h) / 2,
  );
  if (metric && c > 0 && c < 1e5 && (!triple || fits(a, b) || fits(b, a))) {
    depth = c;
    basis = 'text';
  } else if (side) {
    depth = (width * side.outer.h) / r.w;
    basis = 'projection';
  }
  return { width, depth, scale, basis, ambiguous };
}

// Measured from the bottom left of the outside bounds. A complete reconstruction
// must still succeed before an edit is accepted (intersections, islands, etc.).
export function openingCircle(
  outer: Ring,
  width: number,
  x: number,
  y: number,
  diameter: number,
): Ring {
  const k = outer.w / width,
    r = (diameter * k) / 2;
  if (
    ![x, y, diameter, width].every(Number.isFinite) ||
    width <= 0 ||
    diameter <= 0 ||
    Math.min(x * k, y * k, outer.w - x * k, outer.h - y * k) <= r
  )
    throw Error('Check X, Y and Ø');
  const cx = outer.x - outer.w / 2 + x * k,
    cy = outer.y + outer.h / 2 - y * k;
  const path = Array.from({ length: 96 }, (_, i): Pt => {
    const a = (i * Math.PI) / 48;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });
  return { x: cx, y: cy, radius: r, w: 2 * r, h: 2 * r, area: Math.PI * r * r, path };
}
export function profileDXF(profile: Profile, width: number, skip = new Set<number>()) {
  const { outer, holes } = profile;
  const factor = width / outer.w;
  const f = (x: number) => Number(x.toFixed(7));
  const out: (string | number)[] = [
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
    4,
    0,
    'ENDSEC',
    0,
    'SECTION',
    2,
    'ENTITIES',
  ];
  const X = (x: number) => f((x - outer.x + outer.w / 2) * factor);
  const Y = (y: number) => f((outer.y - y + outer.h / 2) * factor);
  for (const [i, r] of [outer, ...holes].entries()) {
    if (i && skip.has(i - 1)) continue;
    if (r.radius)
      out.push(
        0,
        'CIRCLE',
        100,
        'AcDbEntity',
        8,
        'PROFILE',
        100,
        'AcDbCircle',
        10,
        X(r.x),
        20,
        Y(r.y),
        30,
        0,
        40,
        f(r.radius * factor),
      );
    else {
      out.push(
        0,
        'LWPOLYLINE',
        100,
        'AcDbEntity',
        8,
        'PROFILE',
        100,
        'AcDbPolyline',
        90,
        r.path.length,
        70,
        1,
      );
      for (const [x, y] of r.path) out.push(10, X(x), 20, Y(y));
    }
  }
  return out.join('\n') + '\n0\nENDSEC\n0\nEOF\n';
}
export function dwgProfile(p: Part, w: number, h: number): Profile {
  const { xmin, xmax, ymin, ymax } = p.contours[0].bounds;
  const s = 0.83 * Math.min(w / (xmax - xmin), h / (ymax - ymin));
  const rings = p.contours.map((c) => {
    const path = points(c).map(
      ({ x, y }) =>
        [w / 2 + (x - (xmin + xmax) / 2) * s, h / 2 - (y - (ymin + ymax) / 2) * s] as Pt,
    );
    const loop = ring(path, 0.00001, false);
    if (!loop) {
      const { bounds: b } = c;
      return {
        path,
        x: w / 2 + (c.center.x - (xmin + xmax) / 2) * s,
        y: h / 2 - (c.center.y - (ymin + ymax) / 2) * s,
        w: (b.xmax - b.xmin) * s,
        h: (b.ymax - b.ymin) * s,
        area: c.area * s * s,
      };
    }
    if (c.radius) loop.radius = c.radius * s;
    return loop;
  });
  return { outer: rings[0], holes: rings.slice(1) };
}

// Return a monotone half-profile only for an axially symmetric silhouette.
export function meridian(o: Ring): Pt[] | undefined {
  if (o.radius || o.w < o.h * 1.15 || o.path.length > 450) return;
  const mid = o.y,
    eps = Math.max(o.h * 0.012, 1e-5);
  const upper: Pt[] = [],
    lower: Pt[] = [];
  for (let i = 0; i < o.path.length; i++) {
    const a = o.path[i],
      b = o.path[(i + 1) % o.path.length];
    const y = mid - a[1],
      v = mid - b[1];
    if (Math.abs(y) <= 1e-6) return;
    const side = y > 0 ? upper : lower;
    side.push([a[0], Math.abs(y)]);
    if (
      y * v < 0 &&
      (Math.abs(a[0] - b[0]) > eps || Math.abs(Math.abs(a[0] - o.x) - o.w / 2) > eps)
    )
      return;
  }
  if (upper.length < 2 || upper.length !== lower.length) return;
  const sort = (r: Pt[]) => {
    const first = r.findIndex((p) => Math.abs(p[0] - o.x + o.w / 2) < eps);
    if (first < 0) return [];
    const q = r.slice(first).concat(r.slice(0, first));
    if (q.length > 2 && q[1][0] > q[q.length - 1][0]) q.push(...q.splice(1).reverse());
    return q;
  };
  const u = sort(upper),
    l = sort(lower);
  if (!u.length || !l.length) return;
  for (let i = 0; i < u.length; i++) {
    if (distance(u[i], l[i]) > eps || (i && u[i][0] < u[i - 1][0] - 1e-6)) return;
  }
  return u.map(([x, r], i) => [(x + l[i][0]) / 2 - o.x + o.w / 2, (r + l[i][1]) / 2]);
}
export function revolve(profile: Profile, width: number) {
  const p = meridian(profile.outer);
  if (!p) throw Error('Use a horizontal, symmetric shaft outline');
  const n = 144,
    scale = width / profile.outer.w;
  const out: number[] = [];
  const pt = (i: number, j: number) => {
    const a = ((j % n) * 2 * Math.PI) / n;
    const x = i < 0 ? 0 : i === p.length ? width : p[i][0] * scale,
      r = p[i]?.[1] * scale || 0;
    out.push(x, r * Math.cos(a), r * Math.sin(a));
  };
  for (let i = -1; i < p.length; i++)
    for (let j = 0; j < n; j++) {
      if (i >= 0) {
        pt(i, j);
        pt(i, j + 1);
        pt(i + 1, j + 1);
      }
      if (i < p.length - 1) {
        pt(i, j);
        pt(i + 1, j + 1);
        pt(i + 1, j);
      }
    }
  return new Float32Array(out);
}
export function reconstruct(
  name: string,
  profile: Profile,
  evidence: Evidence,
  skip: Set<number>,
  native?: Part,
  depths: Map<number, number> = new Map(),
) {
  const { widthMm: width, thicknessMm: t, method } = evidence;
  if (!(width > 0 && width <= 1e6 && (method === 'turn' || (t && t > 0 && t <= 1e5))))
    throw Error('Check dimensions');
  const dxf = profileDXF(profile, width, skip);
  let model: Item3;
  const pockets: NonNullable<Evidence['pockets']> = [];
  if (method === 'turn') {
    if (skip.size !== profile.holes.length) throw Error('Exclude internal cuts before revolving');
    model = validate({
      name,
      format: 'TURN',
      parts: [{ name: 'Revolved profile', xyz: revolve(profile, width) }],
    });
  } else {
    const part = native ?? measure(readDXF(dxf));
    // DXF validation reorders contours by area. Match each pocket back to its
    // opening by centre and dimensions before creating the lower face.
    const levels = new Map<number, number>();
    for (const [idx, depthMm] of depths) {
      if (skip.has(idx)) continue;
      const h = profile.holes[idx],
        o = profile.outer,
        k = width / o.w;
      const x = (h.x - o.x + o.w / 2) * k,
        y = (o.y - h.y + o.h / 2) * k;
      const i = native
        ? idx + 1
        : part.contours.findIndex(
            (c, j) =>
              j > 0 &&
              Math.abs(c.center.x - x) < 1e-5 &&
              Math.abs(c.center.y - y) < 1e-5 &&
              Math.abs(c.bounds.xmax - c.bounds.xmin - h.w * k) < 1e-5,
          );
      if (i < 1 || levels.has(i)) throw Error('Unresolved pocket location');
      levels.set(i, depthMm);
      const center = part.contours[i].center;
      pockets.push({ opening: idx + 1, depthMm, xMm: center.x, yMm: center.y });
    }
    model = fromPart(part, t!, name, levels);
  }
  model.format = evidence.source.startsWith('pdf')
    ? 'PDF'
    : evidence.source === 'photo'
      ? 'IMAGE'
      : 'DWG';
  model.reconstruction = {
    ...evidence,
    throughCuts: profile.holes.length - skip.size - pockets.length,
    pockets,
  };
  const stats = analyze(model);
  if (!stats.volume || stats.invalid || stats.badEdges)
    throw Error('Open mesh · check the outline and holes');
  return { model, dxf, stats };
}
