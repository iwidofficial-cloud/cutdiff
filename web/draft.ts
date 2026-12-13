import { Vector3 } from 'three';
import { bounds, section, type Axis, type Item3 } from './mesh.ts';
import { featureEdges } from './projection.ts';

export const plans = { top: [0, 1, 2, 1], front: [0, 2, 1, -1], right: [1, 2, 0, 1] } as const;
export type Plan = keyof typeof plans;
const projectionNames = { top: 'TOP   /   XY', front: 'FRONT   /   XZ', right: 'RIGHT   /   YZ' };
const fixed = (n: number) => +n.toFixed(2);
const val = (n: number) => +n.toFixed(3);
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/[\x00-\x1f]/g, ' ');
export interface Draft {
  width: number;
  height: number;
  openings?: Item3['openings'];
  edges: { ink: string; behind: string; fill?: string }[];
  title: string;
}
const cache = new WeakMap<Item3, Map<Plan, Draft>>();

// Orthographic depth in drawing coordinates. Test the feature edges against
// the rasterized front surface. SVG endpoints stay in vector coordinates.
export function project(item: Item3, view: Plan): Draft {
  let map = cache.get(item);
  if (!map) cache.set(item, (map = new Map()));
  const hit = map.get(view);
  if (hit) return hit;
  const [u, v, n, sign] = plans[view];
  const box = bounds(item),
    lo = box.min.toArray(),
    hi = box.max.toArray();
  const width = hi[u] - lo[u],
    height = hi[v] - lo[v],
    span = Math.max(width, height, 1e-6);
  const s = 960 / span,
    w = Math.ceil(width * s) + 4,
    h = Math.ceil(height * s) + 4;
  const depth = new Float32Array(w * h).fill(-Infinity);
  const X = (p: Float32Array, i: number) => 1.5 + (p[i + u] - lo[u]) * s;
  const Y = (p: Float32Array, i: number) => 1.5 + (hi[v] - p[i + v]) * s;
  const Z = (p: Float32Array, i: number) => (p[i + n] - lo[n]) * sign * s;
  let work = 0;
  for (const { xyz: p } of item.parts) {
    for (let a = 0; a < p.length; a += 9) {
      const ax = X(p, a),
        ay = Y(p, a),
        az = Z(p, a),
        bx = X(p, a + 3),
        by = Y(p, a + 3),
        bz = Z(p, a + 3),
        cx = X(p, a + 6),
        cy = Y(p, a + 6),
        cz = Z(p, a + 6);
      const dx = bx - ax,
        dy = by - ay,
        ex = cx - ax,
        ey = cy - ay,
        det = dx * ey - ex * dy;
      if (Math.abs(det) < 1e-7) continue;
      const end = Math.floor(Math.max(ay, by, cy));
      for (let y = Math.ceil(Math.min(ay, by, cy)); y <= end; y++) {
        let left = w,
          right = -1;
        const cross = (x0: number, y0: number, x1: number, y1: number) => {
          if ((y - y0) * (y - y1) > 0 || y1 === y0) return;
          const x = x0 + ((y - y0) * (x1 - x0)) / (y1 - y0);
          left = Math.min(left, x);
          right = Math.max(right, x);
        };
        cross(ax, ay, bx, by);
        cross(bx, by, cx, cy);
        cross(cx, cy, ax, ay);
        work += Math.max(0, right - left) + 1;
        if (work > 45000000) throw Error('Projection limit');
        for (let x = Math.ceil(left); x <= right; x++) {
          const k = ((x - ax) * ey - (y - ay) * ex) / det,
            l = ((y - ay) * dx - (x - ax) * dy) / det;
          const z = az + k * (bz - az) + l * (cz - az);
          const i = y * w + x;
          if (z > depth[i]) depth[i] = z;
        }
      }
    }
  }
  const edges = item.parts.map(() => ({ ink: '', behind: '' }));
  let lines = 0;
  featureEdges(item, (p, a, b, mask, index) => {
    if (!(mask & (1 << n))) return;
    const x = X(p, a),
      y = Y(p, a),
      z = Z(p, a),
      dx = X(p, b) - x,
      dy = Y(p, b) - y,
      dz = Z(p, b) - z;
    const len = Math.hypot(dx, dy);
    if (len < 0.055) return;
    if (++lines > 180000) throw Error('Projection limit');
    const steps = Math.min(512, Math.ceil(len / 1.6));
    work += steps;
    if (work > 52000000) throw Error('Projection limit');
    let start = 0,
      visible = true;
    const point = (t: number) =>
      fixed((x + dx * t - 1.5) / 0.96) + ' ' + fixed((y + dy * t - 1.5) / 0.96);
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const k = Math.floor(y + dy * t) * w + Math.floor(x + dx * t);
      const on =
        z + dz * t + 1.4 >= Math.min(depth[k], depth[k + 1], depth[k + w], depth[k + w + 1]);
      if (i && on !== visible) {
        edges[index][visible ? 'ink' : 'behind'] += 'M' + point(start) + 'L' + point(i / steps);
        start = i / steps;
      }
      visible = on;
    }
    edges[index][visible ? 'ink' : 'behind'] += 'M' + point(start) + 'L' + point(1);
  });
  const draft = {
    width,
    height,
    edges,
    title: projectionNames[view],
    openings: view === 'top' ? item.openings : undefined,
  };
  map.set(view, draft);
  return draft;
}

export function crossSection(item: Item3, axis: Axis, level: number): Draft {
  const lines = item.parts.map((part) => section({ ...item, parts: [part] }, axis, level));
  let left = Infinity,
    right = -Infinity,
    bottom = Infinity,
    top = -Infinity,
    total = 0;
  for (const p of lines)
    for (let i = 0; i < p.length; i += 2) {
      left = Math.min(left, p[i]);
      right = Math.max(right, p[i]);
      bottom = Math.min(bottom, p[i + 1]);
      top = Math.max(top, p[i + 1]);
      if (++total > 240000) throw Error('Section limit');
    }
  if (!total) throw Error('Empty section');
  const width = right - left,
    height = top - bottom,
    s = 1000 / Math.max(width, height, 1e-8);
  const edges = lines.map((p) => {
    // Only close and hatch unambiguous two-neighbour loops.
    const graph = new Map<string, string[]>(),
      used = new Set<string>();
    let ink = '',
      fill = '';
    const pt = (i: number) => fixed((p[i] - left) * s) + ' ' + fixed((top - p[i + 1]) * s);
    const add = (a: string, b: string) => {
      if (!graph.has(a)) graph.set(a, []);
      graph.get(a)!.push(b);
    };
    for (let i = 0; i < p.length; i += 4) {
      const a = pt(i),
        b = pt(i + 2);
      if (a === b) continue;
      ink += 'M' + a + 'L' + b;
      add(a, b);
      add(b, a);
    }
    for (const start of graph.keys()) {
      if (used.has(start)) continue;
      let key = start,
        prev = '',
        path = 'M' + key;
      while (!used.has(key)) {
        used.add(key);
        const adj = graph.get(key)!;
        if (adj.length !== 2) break;
        const next = adj[0] === prev ? adj[1] : adj[0];
        prev = key;
        key = next;
        if (key === start) {
          fill += path + 'Z';
          break;
        }
        path += 'L' + key;
      }
    }
    return { ink, behind: '', fill };
  });
  return { width, height, edges, title: 'SECTION   /   ' + 'XYZ'[axis] + ' = ' + val(level) };
}

const defs = `<defs><pattern id="minorGrid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="#c9d9e5" stroke-width=".64"/></pattern>
<pattern id="hatch" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M0 12L12 0" stroke="#5491a1" stroke-width="2"/></pattern></defs>`;

function dimension(
  x: number,
  y: number,
  length: number,
  ext: number,
  label: string,
  vertical = false,
) {
  const a = length / 2;
  if (length < 0.1) return '';
  const outside = length < 42;
  const tip = outside ? -9 : 9;
  const d = outside ? -13 : 0;
  const labelX = outside ? a + length / 2 + 28 : a;
  return `<g data-dimension="${vertical ? 'vertical' : 'horizontal'}" transform="translate(${x} ${y}) ${vertical ? 'rotate(-90)' : ''}" fill="#126691">
    <path d="M0 ${ext}V-6M${length} ${ext}V-6M${d} 0H${length - d}" stroke="#267da3" stroke-width="1.25" fill="none"/>
    <path d="M0 0l${tip} -3v6Z M${length} 0l${-tip} -3v6Z"/>
    <text x="${labelX}" y="-6" font-size="20" font-weight="600" text-anchor="middle" stroke="#f1f7fb" stroke-width="4" paint-order="stroke">${label}</text>
  </g>`;
}
export function panel(d: Draft, hidden: boolean, focus = -1, x = 0, y = 0, W = 600, H = 546) {
  const span = Math.max(d.width, d.height, 1e-8);
  const s = Math.min((W - 128) / Math.max(0.0001, d.width), (H - 116) / Math.max(0.0001, d.height));
  const w = d.width * s,
    h = d.height * s;
  const ox = (W - w) / 2 + 12,
    oy = (H - h) / 2 + 8;
  const scale = (span * s) / 1000;
  const lines = d.edges
    .map((g, i) => {
      const color = i === focus ? '#ed6521' : '#122f46';
      const line = (path: string, dashed: boolean) =>
        path
          ? `<path d="${path}" fill="none" vector-effect="non-scaling-stroke" stroke="${dashed ? '#7f96ab' : color}" stroke-linecap="round" stroke-width="${dashed ? 0.64 : i === focus ? 1.65 : 1.02}" ${dashed ? 'stroke-dasharray="3 3"' : ''}/>`
          : '';
      return `<g data-body="${i}">${g.fill ? `<path d="${g.fill}" fill="url(#hatch)" fill-rule="evenodd"/>` : ''}${hidden ? line(g.behind, true) : ''}${line(g.ink, false)}</g>`;
    })
    .join('');
  const cx = ox + w / 2,
    cy = oy + h / 2;
  const marks =
    d.openings
      ?.map(({ x, y, width, height, diameter, depth }, i, list) => {
        const u = ox + x * s,
          v = oy + h - y * s;
        const label = 'H' + (i + 1);
        const r = diameter ? Math.min(12, (diameter * s) / 2 + 3) : 4;
        const color = depth ? '#793cc2' : '#075e8a';
        return `<g data-opening="${i}" transform="translate(${u} ${v})" fill="${color}">
     <title>${label} · X ${val(x)} / Y ${val(y)} · ${diameter ? 'Ø' + val(diameter) : val(width) + ' × ' + val(height)} · ${depth ? '↓' + val(depth) : 'THRU'} mm</title>
     <path d="M-${r} 0H${r}M0 -${r}V${r}" stroke="${color}" fill="none" stroke-width="1.5"/>
     ${list.length <= 20 ? `<text x="10" y="-8" font-size="16" font-weight="bold" stroke="#f1f7fb" stroke-width="4" paint-order="stroke">${label}</text>` : ''}
    </g>`;
      })
      .join('') ?? '';
  return `<g transform="translate(${x} ${y})">
    <g transform="translate(${ox} ${oy}) scale(${scale})">${lines}</g>
    <path d="M${ox - 15} ${cy}h${w + 30} M${cx} ${oy - 15}v${h + 30}" stroke="#4384a4" stroke-width=".94" stroke-dasharray="14 4 3 4" fill="none"/>
    ${marks}
    ${dimension(ox, oy - 26, w, 23, String(val(d.width)))}
    ${dimension(ox - 26, oy + h, h, 23, String(val(d.height)), true)}
    <text x="${W / 2}" y="${H - 13}" text-anchor="middle" letter-spacing="1.4" fill="#41627b" font-size="16">${d.title}</text>
  </g>`;
}
function wrap(body: string, W: number, H: number) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Consolas,monospace">${defs}<rect width="100%" height="100%" fill="#f1f7fb"/><rect width="100%" height="100%" fill="url(#minorGrid)"/>${body}</svg>`;
}
export function drawing(d: Draft, hidden: boolean, focus = -1) {
  return wrap(panel(d, hidden, focus), 600, 546);
}
export function openingCSV(m: Item3) {
  return (
    [
      'ID,CenterX_from_left_mm,CenterY_from_bottom_mm,Width_mm,Height_mm,Diameter_mm,Depth_mm,Type',
      ...(m.openings ?? []).map((o, i) =>
        [
          'H' + (i + 1),
          ...[o.x, o.y, o.width, o.height, o.diameter, o.depth].map((n) =>
            n === undefined ? '' : +n.toFixed(6),
          ),
          o.depth ? 'POCKET' : 'THRU',
        ].join(','),
      ),
    ].join('\r\n') + '\r\n'
  );
}
export function sheetSVG(m: Item3, revision: string, hidden: boolean) {
  const size = bounds(m).getSize(new Vector3()).toArray().map(val).join(' × ');
  const name = escape(m.name.slice(0, 52)),
    rev = escape(revision);
  const cuts = m.openings ?? [];
  const row = (y: number, cells: string[]) =>
    cells.map((s, i) => `<text x="${[55, 190, 430, 670, 1120][i]}" y="${y}">${s}</text>`).join('');
  const schedule = cuts.length
    ? `<g font-size="23" fill="#12324a">
    <text x="55" y="1146" font-weight="bold">OPENINGS  /  mm    ·    Top view, bounds centres from lower left</text>
    <g fill="#075e8a">${row(1192, ['ID', 'X', 'Y', 'Ø or W × H', 'Depth from top'])}</g>
    ${cuts.map(({ x, y, width, height, diameter, depth }, i) => row(1236 + i * 40, ['H' + (i + 1), String(val(x)), String(val(y)), diameter ? 'Ø' + val(diameter) : val(width) + ' × ' + val(height), depth ? String(val(depth)) : 'THRU'])).join('')}
    <path stroke="#658399" fill="none" d="M22 1098V${1220 + cuts.length * 40}H1578V1098 M22 1206H1578"/></g>`
    : '';
  return wrap(
    `<path d="M22 22H1578V1098H22Z M22 934H1578 M840 22V934 M840 478H1578 M22 1018H1578 M1150 934V1098" fill="none" stroke="#658399" stroke-width="1.5"/>
    ${panel(project(m, 'top'), hidden, -1, 30, 30, 800, 880)}
    ${panel(project(m, 'front'), hidden, -1, 850, 25, 714, 440)}
    ${panel(project(m, 'right'), hidden, -1, 850, 480, 714, 440)}
    <g fill="#12324a">
    <text x="54" y="989" font-size="30" font-weight="bold">${rev}  /  ${name}</text>
    <text x="54" y="1067" font-size="23">${size} mm     ·     ${m.parts.length === 1 ? '1 PART' : m.parts.length + ' PARTS'}     ·     ${hidden ? 'HIDDEN EDGES SHOWN' : 'VISIBLE EDGES'}</text>
    <text x="1180" y="989" font-size="30" font-weight="bold">IWID  /  CutDiff</text>
    <text x="1180" y="1052" font-size="16">REVIEW  ·  NTS  ·  mm  ·  01/01</text>
    <text x="1180" y="1077" font-size="14">${m.reconstruction ? 'RECONSTRUCTION ESTIMATE' : 'MESH PROJECTION'}  /  VERIFY SOURCE</text></g>${schedule}`,
    1600,
    cuts.length ? 1242 + 40 * cuts.length : 1120,
  );
}
