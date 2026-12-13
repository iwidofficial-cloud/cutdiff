import {
  points,
  type XY,
  type Part,
  type Comparison,
  type Estimate,
  type Terms,
} from '../src/index.ts';
export type Mode = 'diff' | 'split' | 'solid' | 'sheet';
export interface Model {
  pair: Part[];
  diff: Comparison;
  estimates?: Estimate[];
  terms?: Terms;
  selected: number;
}
export const fmt = (n: number, precision = 2, signed = false) =>
  new Intl.NumberFormat('en-US', {
    maximumFractionDigits: precision,
    signDisplay: signed ? 'exceptZero' : 'auto',
  }).format(n);
const base = '#c5d4d6',
  old = '#ffa36c',
  fresh = '#c0f874';
const svg = (body: string, w: number, h: number) =>
  '<svg class="print-plate" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
  w +
  ' ' +
  h +
  '" role="img" aria-label="CutDiff DXF">' +
  body +
  '</svg>';
const labels = (x: number, y: number, text: string, color = '#c6d3d6') =>
  '<text text-anchor="middle" style="fill:' +
  color +
  ';font-family:monospace" x="' +
  x +
  '" y="' +
  y +
  '">' +
  text +
  '</text>';
const g = (x: number, y: number, s: number, body: string) =>
  '<g transform="translate(' + x + ',' + y + ') scale(' + s + ',' + -s + ')">' + body + '</g>';
const line = (path: string, color = base, width = 1.4, dash = '') =>
  '<path d="' +
  path +
  '" fill="none" stroke="' +
  color +
  '" stroke-width="' +
  width +
  '" stroke-dasharray="' +
  dash +
  '" vector-effect="non-scaling-stroke"/>';
const cache = new WeakMap<Part, string[]>();
const xy = (x: number, y: number) => +x.toFixed(6) + ' ' + +y.toFixed(6);
function outlines(p: Part) {
  if (!cache.has(p))
    cache.set(
      p,
      p.contours.map(
        (c) =>
          'M' +
          points(c)
            .map((v) => xy(v.x, v.y))
            .join('L') +
          'Z',
      ),
    );
  return cache.get(p)!;
}
const fill = (paths: string[], color: string) =>
  '<path fill-rule="evenodd" d="' + paths.join('') + '" fill="' + color + '"/>';
const wrap = (id: string, x: number, y: number, w: number, h: number, body: string) =>
  '<clipPath id="' +
  id +
  '"><rect x="' +
  x +
  '" y="' +
  y +
  '" width="' +
  w +
  '" height="' +
  h +
  '"/></clipPath><g clip-path="url(#' +
  id +
  ')">' +
  body +
  '</g>';
function outlineLayer(m: Model, side: 0 | 1, both: boolean) {
  const p = m.pair[side],
    paths = outlines(p);
  const key = side ? 'b' : 'a',
    ink = side ? fresh : old;
  const affected = new Map(m.diff.changes.map((item, k) => [item[key], k]));
  let body = !both || side ? fill(paths, '#35474b') : '';
  if (!both || side)
    body += paths.map((d, i) => (affected.has(i) ? '' : line(d, base, 1.25))).join('');
  for (const [index, k] of affected) {
    if (index === null) continue;
    const active = m.selected === k,
      color = m.selected < 0 || active ? ink : '#849394';
    if (active) body += line(paths[index], color + '50', 9);
    body += line(paths[index], color, active ? 3 : 2, side ? '' : '5 3');
  }
  return body;
}
function limits(m: Model) {
  const a = m.pair[0].contours[0].bounds,
    b = m.pair[1].contours[0].bounds,
    d = m.diff.offset;
  const x = Math.min(a.xmin, b.xmin + d.x),
    X = Math.max(a.xmax, b.xmax + d.x);
  const y = Math.min(a.ymin, b.ymin + d.y),
    Y = Math.max(a.ymax, b.ymax + d.y);
  return { cx: (x + X) / 2, cy: (y + Y) / 2, width: X - x, height: Y - y };
}
export interface Pan {
  z: number;
  x: number;
  y: number;
}
export const home = (): Pan => ({ z: 1, x: 0, y: 0 });
function tile(m: Model, i: 0 | 1, w: number, h: number, pan: Pan, stock: boolean, id: string) {
  const size = limits(m),
    d = m.diff.offset;
  let content = '';
  if (stock) {
    const plan = m.estimates?.[i].layout,
      terms = m.terms;
    if (!plan || !terms) return labels(w / 2, h / 2, '—');
    const { width, height, margin, spacing } = terms.sheet;
    const p = m.pair[i],
      ratio = Math.min((w - 40) / height, (h - 56) / width) * pan.z;
    let grid =
      '<rect width="' +
      width +
      '" height="' +
      height +
      '" fill="#2b3a40" stroke="#99acaf" vector-effect="non-scaling-stroke"/>';
    let row = margin,
      n = 0;
    const detailed =
      plan.capacity < 700 &&
      p.contours.length < 80 &&
      p.contours.reduce((s, c) => s + c.edges.length, 0) < 400;
    if (detailed)
      grid +=
        '<defs><path id="cell' +
        id +
        i +
        '" fill-rule="evenodd" d="' +
        outlines(p).join('') +
        '"/></defs>';
    for (const r of plan.rows) {
      // Vertical rows exchange the feed axes, not the orientation in sheet coordinates.
      const turn = r.turned;
      const pw = turn ? p.height : p.width,
        ph = turn ? p.width : p.height;
      if (plan.capacity > 3000) {
        const span = r.perRow * (plan.vertical ? ph : pw) + (r.perRow - 1) * spacing;
        const delta = r.count * ((plan.vertical ? pw : ph) + spacing);
        grid +=
          '<rect x="' +
          (plan.vertical ? row : margin) +
          '" y="' +
          (plan.vertical ? margin : row) +
          '" width="' +
          (plan.vertical ? delta - spacing : span) +
          '" height="' +
          (plan.vertical ? span : delta - spacing) +
          '" fill="' +
          (turn ? '#accc7b' : '#97b7c4') +
          '"/>';
        row += delta;
        continue;
      }
      for (let k = 0; k < r.count && n < terms.quantity; k++) {
        for (let j = 0; j < r.perRow && n < terms.quantity; j++, n++) {
          const x = plan.vertical ? row : margin + j * (pw + spacing),
            y = plan.vertical ? margin + j * (ph + spacing) : row;
          const color = turn ? '#b9d595' : '#acc3cb';
          const c = p.contours[0].center;
          if (detailed)
            grid +=
              '<use href="#cell' +
              id +
              i +
              '" fill="' +
              color +
              '" transform="translate(' +
              (x + pw / 2) +
              ' ' +
              (y + ph / 2) +
              ') rotate(' +
              (turn ? 90 : 0) +
              ') translate(' +
              -c.x +
              ' ' +
              -c.y +
              ')"/>';
          else
            grid +=
              '<rect x="' +
              x +
              '" y="' +
              y +
              '" width="' +
              pw +
              '" height="' +
              ph +
              '" fill="' +
              color +
              '" stroke="#29383c" stroke-width=".4" vector-effect="non-scaling-stroke"/>';
        }
        row += (plan.vertical ? pw : ph) + spacing;
      }
    }
    content = g(
      w / 2 + pan.x,
      h / 2 + pan.y,
      ratio,
      '<g transform="rotate(90) translate(' +
        -width / 2 +
        ' ' +
        -height / 2 +
        ')">' +
        grid +
        '</g>',
    );
    content += labels(
      w / 2,
      h - 6,
      fmt(plan.capacity, 0) + ' / sheet · ' + fmt(plan.utilization * 100, 1) + '%',
    );
  } else {
    const s = pan.z * Math.min((w - 38) / size.width, (h - 62) / size.height);
    content = g(
      w / 2 + pan.x - s * (size.cx - (i ? d.x : 0)),
      h / 2 + pan.y + s * (size.cy - (i ? d.y : 0)),
      s,
      outlineLayer(m, i, false),
    );
    content += labels(w / 2, h - 6, fmt(m.pair[i].width) + ' × ' + fmt(m.pair[i].height) + ' mm');
  }
  return content + labels(w / 2, 16, i ? 'B' : 'A', i ? fresh : old);
}
export function plate(m: Model, mode: Mode, w: number, h: number, pan = home(), print = false) {
  const { cx, cy, width, height } = limits(m),
    id = print ? 'print' : 'view';
  let body = print ? '<rect width="100%" height="100%" fill="#172226"/>' : '';
  if (mode === 'diff') {
    const scale = Math.min((w - 54) / width, (h - 42) / height) * pan.z;
    const { x, y } = m.diff.offset;
    const tx = w / 2 + pan.x - scale * cx,
      ty = h / 2 + pan.y + scale * cy;
    const combined =
      '<g transform="translate(' +
      x +
      ' ' +
      y +
      ')">' +
      outlineLayer(m, 1, true) +
      '</g>' +
      outlineLayer(m, 0, true);
    body += g(tx, ty, scale, combined);
    if (pan.z === 1 && pan.x === 0 && pan.y === 0 && w > 350) {
      const l = (w - width * scale) / 2,
        r = w - l,
        t = (h - height * scale) / 2,
        b = h - t;
      for (const [x, y, dx, dy] of [
        [l, t, -1, -1],
        [l, b, -1, 1],
        [r, t, 1, -1],
        [r, b, 1, 1],
      ]) {
        body += line(
          'M' + (x + dx * 3) + ' ' + (y + dy * 13) + 'v' + -dy * 10 + 'h' + dx * 10,
          '#879c9e',
          1,
        );
      }
    }
    if (m.selected >= 0) {
      const c = m.diff.changes[m.selected],
        i = c.b ?? c.a!;
      const mark = c.b !== null ? m.pair[1].contours[i] : m.pair[0].contours[i];
      const px = tx + scale * (mark.center.x + (c.b !== null ? x : 0)),
        py = ty - scale * (mark.center.y + (c.b !== null ? y : 0));
      if (mark.hole) {
        const d = Math.max(12, (mark.radius ?? 0) * scale + 5);
        body += line(
          'M' + (px - d) + ' ' + py + 'h' + 2 * d + 'M' + px + ' ' + (py - d) + 'v' + 2 * d,
          '#fefefe',
          1,
        );
      }
    }
  } else {
    const stack = w < 485,
      tw = stack ? w : w / 2,
      th = stack ? h / 2 : h;
    for (const i of [0, 1] as const) {
      const x = stack ? 0 : i * tw,
        y = stack ? i * th : 0;
      body += wrap(
        id + i,
        x,
        y,
        tw,
        th,
        '<g transform="translate(' +
          x +
          ' ' +
          y +
          ')">' +
          tile(m, i, tw, th, pan, mode === 'sheet', id) +
          '</g>',
      );
    }
    body += line(stack ? 'M0 ' + th + 'H' + w : 'M' + tw + ' 0V' + h, '#536365', 1);
  }
  return svg(body, w, h);
}
export function attachPan(stage: HTMLElement, pan: Pan, draw: () => void) {
  const pts = new Map<number, XY>();
  const metrics = () => {
    const [a, b] = [...pts.values()];
    return b
      ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }
      : { ...a, d: 0 };
  };
  const clamp = (z: number) => Math.min(24, Math.max(0.35, z));
  stage.onpointerdown = (e) => {
    stage.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  stage.onpointermove = (e) => {
    if (!pts.has(e.pointerId)) return;
    const a = metrics();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const b = metrics();
    pan.x += b.x - a.x;
    pan.y += b.y - a.y;
    if (a.d > 0 && b.d > 0) pan.z = clamp((pan.z * b.d) / a.d);
    draw();
  };
  stage.onpointerup =
    stage.onpointercancel =
    stage.onlostpointercapture =
      (e) => {
        pts.delete(e.pointerId);
      };
  stage.onwheel = (e) => {
    e.preventDefault();
    pan.z = clamp(pan.z * Math.exp(-e.deltaY * 0.001));
    draw();
  };
  return () => {
    stage.onpointerdown =
      stage.onpointermove =
      stage.onpointerup =
      stage.onpointercancel =
      stage.onlostpointercapture =
        null;
    stage.onwheel = null;
  };
}
