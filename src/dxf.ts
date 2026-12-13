import { Arc, Point, Segment } from '@flatten-js/core';

export type Edge = Arc | Segment;
type Pair = [number, string];
interface RecordData {
  kind: string;
  fields: Pair[];
  children?: RecordData[];
}
export type Unit = 'mm' | 'cm' | 'm' | 'in' | 'ft';
const units: Record<number, Unit> = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' };
const factors = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
export const MAX_BYTES = 8 * 1024 * 1024;
export const TAU = Math.PI * 2;

export interface Drawing {
  unit?: Unit;
  layers: Map<string, RecordData[]>;
  annotations: number;
  paperSpace: number;
}

export function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
function field(item: RecordData, code: number, fallback?: number) {
  const raw = item.fields.find(([c]) => c === code)?.[1];
  if (raw === undefined && fallback !== undefined) return fallback;
  requireThat(
    raw && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) && Number.isFinite(+raw),
    'Invalid DXF field ' + code + ' (' + item.kind + ')',
  );
  return +raw;
}

/** Keep model geometry by layer, including unknown types. Never quote a partial layer. */
export function readDXF(source: string): Drawing {
  requireThat(typeof source === 'string' && source.length <= MAX_BYTES, 'File exceeds 8 MiB');
  requireThat(
    !source.includes('\0') && !source.startsWith('AutoCAD Binary'),
    'Binary DXF is not supported',
  );
  const lines = source
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r\n?|\n/);
  requireThat(lines.length % 2 === 0 && lines.length <= 600000, 'Invalid or oversized DXF');
  const drawing: Drawing = { layers: new Map(), annotations: 0, paperSpace: 0 };
  let section = '',
    finished = false,
    entities = false;
  let record: RecordData | undefined, poly: RecordData | undefined;
  const flush = () => {
    if (!record) return;
    const item = record;
    record = undefined;
    if (item.kind === 'VERTEX') {
      requireThat(poly, 'Orphan VERTEX');
      poly.children!.push(item);
      return;
    }
    if (item.kind === 'SEQEND') {
      poly = undefined;
      return;
    }
    requireThat(!poly, 'Missing SEQEND');
    if (item.kind === 'POLYLINE') {
      item.children = [];
      poly = item;
    }
    if (field(item, 67, 0) === 1) {
      drawing.paperSpace++;
      return;
    }
    if (/^(TEXT|MTEXT|DIMENSION|LEADER|MLEADER|MULTILEADER|POINT|VIEWPORT)$/.test(item.kind)) {
      drawing.annotations++;
      return;
    }
    const name = item.fields.find(([c]) => c === 8)?.[1] || '0';
    requireThat(!name.includes('\uFFFD') && name.length <= 255, 'Use UTF-8 or ASCII layer names');
    if (!drawing.layers.has(name)) drawing.layers.set(name, []);
    drawing.layers.get(name)!.push(item);
    requireThat(drawing.layers.size <= 512, 'Too many layers');
  };
  for (let i = 0; i < lines.length; i += 2) {
    const key = lines[i].trim(),
      val = lines[i + 1].trim();
    requireThat(/^\d{1,4}$/.test(key), 'Invalid DXF group at line ' + (i + 1));
    const code = +key;
    if (code === 999) continue;
    requireThat(!finished, 'Data after EOF');
    if (code === 0) {
      flush();
      if (val === 'SECTION') {
        requireThat(!section && lines[i + 2]?.trim() === '2', 'Invalid SECTION');
        section = lines[i + 3]?.trim() ?? '';
        if (section === 'ENTITIES') {
          requireThat(!entities, 'Duplicate ENTITIES section');
          entities = true;
        }
        i += 2;
      } else if (val === 'ENDSEC') {
        requireThat(section && !poly, 'Truncated section');
        section = '';
      } else if (val === 'EOF') {
        requireThat(!section, 'Missing ENDSEC');
        finished = true;
      } else if (section === 'ENTITIES') record = { kind: val.slice(0, 48), fields: [] };
    } else if (section === 'HEADER' && code === 9 && val === '$INSUNITS') {
      requireThat(lines[i + 2]?.trim() === '70', 'Invalid INSUNITS');
      drawing.unit = units[Number(lines[i + 3])];
    } else if (record) record.fields.push([code, val]);
  }
  requireThat(
    finished && entities && drawing.layers.size,
    'Missing ENTITIES, model geometry or EOF',
  );
  return drawing;
}

function checkPlane(item: RecordData) {
  requireThat(
    [30, 31, 38, 39, 210, 220].every((code) => !field(item, code, 0)) && field(item, 230, 1) === 1,
    'Use flat XY geometry at Z=0',
  );
}
function scalePoint(x: number, y: number, scale: number) {
  requireThat(
    Math.max(Math.abs(x), Math.abs(y)) * scale <= 1e7,
    'Coordinate outside supported range',
  );
  return new Point(x * scale, y * scale);
}
function vertex(item: RecordData, scale: number) {
  checkPlane(item);
  requireThat(!field(item, 40, 0) && !field(item, 41, 0), 'Polyline widths are not cut paths');
  return { point: scalePoint(field(item, 10), field(item, 20), scale), bulge: field(item, 42, 0) };
}
function lineOrArc(a: Point, b: Point, k: number): Edge {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  if (k === 0) return new Segment(a, b);
  // Signed sagitta/chord ratio. Negative bulges traverse the arc clockwise.
  const t = (1 - k * k) / (4 * k);
  const center = new Point((a.x + b.x) / 2 - dy * t, (a.y + b.y) / 2 + dx * t);
  const angle = Math.atan2(a.y - center.y, a.x - center.x);
  const r = (Math.hypot(dx, dy) * (1 + k * k)) / (4 * Math.abs(k));
  requireThat(r <= 1e7, 'Unresolvable arc radius');
  return new Arc(center, r, angle, angle + 4 * Math.atan(k), k > 0);
}

export function paths(drawing: Drawing, layerNames: string[], unit = drawing.unit): Edge[] {
  requireThat(unit && Object.hasOwn(factors, unit), 'Select drawing units');
  requireThat(layerNames.length > 0, 'Select a cutting layer');
  const scale = factors[unit],
    result: Edge[] = [];
  function add(edge: Edge) {
    requireThat(edge.length >= 0.0001 && edge.length <= 1e8, 'Degenerate or oversized edge');
    requireThat(result.length < 12000, 'Limit of 12,000 edges per revision');
    result.push(edge);
  }
  for (const name of new Set(layerNames)) {
    const items = drawing.layers.get(name);
    requireThat(items, 'Unknown layer');
    for (const item of items) {
      checkPlane(item);
      const n = (code: number) => field(item, code);
      const xy = (code: number) => scalePoint(n(code), n(code + 10), scale);
      switch (item.kind) {
        case 'LINE':
          add(new Segment(xy(10), xy(11)));
          break;
        case 'CIRCLE':
        case 'ARC': {
          const radius = n(40) * scale;
          requireThat(radius > 0 && radius <= 1e7, 'Invalid radius');
          const start = item.kind === 'ARC' ? (n(50) * Math.PI) / 180 : 0;
          const end = item.kind === 'ARC' ? (n(51) * Math.PI) / 180 : TAU;
          requireThat(
            Math.abs(end - start) > 1e-12 && Math.abs(end - start) <= TAU + 1e-10,
            'Invalid arc sweep',
          );
          add(new Arc(xy(10), radius, start, end, true));
          break;
        }
        case 'POLYLINE':
        case 'LWPOLYLINE': {
          const flags = field(item, 70, 0);
          requireThat(
            Number.isInteger(flags) &&
              (flags & ~129) === 0 &&
              !field(item, 43, 0) &&
              !field(item, 40, 0) &&
              !field(item, 41, 0),
            'Use zero-width 2D polylines',
          );
          const vertices: RecordData[] = item.children ?? [];
          if (!item.children) {
            for (const pair of item.fields) {
              if (pair[0] === 10) vertices.push({ kind: 'VERTEX', fields: [] });
              if (vertices.length) vertices.at(-1)!.fields.push(pair);
            }
            requireThat(vertices.length === n(90), 'Polyline vertex count mismatch');
          }
          const v = vertices.map((it) => vertex(it, scale));
          requireThat(v.length >= 2, 'Incomplete polyline');
          const close = flags & 1 && !v[0].point.equalTo(v.at(-1)!.point);
          for (let i = 0; i < v.length - 1 + Number(close); i++)
            add(lineOrArc(v[i].point, v[(i + 1) % v.length].point, v[i].bulge));
          break;
        }
        default:
          throw new Error('Unsupported entity: ' + item.kind);
      }
    }
  }
  return result;
}
