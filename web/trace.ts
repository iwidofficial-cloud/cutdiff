// All paths use pixel coordinates with Y down until the final calibration.
import { inkFit, joinGaps } from './precision.ts';
export type Pt = [number, number];
export interface Ring {
  path: Pt[];
  x: number;
  y: number;
  w: number;
  h: number;
  area: number;
  radius?: number;
}
export interface Profile {
  outer: Ring;
  holes: Ring[];
}
export const distance = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export function inside(p: Pt, r: Ring) {
  let odd = false;
  for (let i = 0, j = r.path.length - 1; i < r.path.length; j = i++) {
    const [x, y] = r.path[i],
      [u, v] = r.path[j];
    if (y > p[1] !== v > p[1] && p[0] < ((u - x) * (p[1] - y)) / (v - y) + x) odd = !odd;
  }
  return odd;
}
function simplify(p: Pt[], eps: number) {
  // Split a closed polyline into two open chains before Douglas–Peucker reduction.
  const keep = new Uint8Array(p.length);
  let far = 0;
  for (let i = 1; i < p.length; i++) if (distance(p[0], p[i]) > distance(p[0], p[far])) far = i;
  keep[0] = keep[far] = 1;
  const stack = [
    [0, far],
    [far, p.length],
  ];
  let budget = 3000000;
  while (stack.length) {
    const [a, b] = stack.pop()!,
      [x, y] = p[a],
      [u, v] = p[b % p.length],
      dx = u - x,
      dy = v - y;
    let best = eps,
      idx = -1;
    for (let i = a + 1; i < b; i++) {
      if (!--budget) return [];
      const X = p[i][0] - x,
        Y = p[i][1] - y;
      const t = Math.min(1, Math.max(0, (X * dx + Y * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(X - dx * t, Y - dy * t);
      if (d > best) {
        best = d;
        idx = i;
      }
    }
    if (idx >= 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return p.filter((_, i) => keep[i]);
}
export function ring(path: Pt[], eps = 0.08, fit = true): Ring | undefined {
  if (path.length < 3 || path.length > 40000) return;
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity,
    area = 0;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const [x, y] = path[i];
    left = Math.min(x, left);
    right = Math.max(x, right);
    top = Math.min(y, top);
    bottom = Math.max(y, bottom);
    area += path[j][0] * y - path[j][1] * x;
  }
  area = Math.abs(area) * 0.5;
  let w = right - left,
    h = bottom - top;
  const x = (left + right) / 2,
    y = (top + bottom) / 2;
  if (!Number.isFinite(area) || w < 2 || h < 2 || area < 4) return;
  let radius: number | undefined;
  if (fit && path.length >= 12 && Math.abs(w - h) < Math.max(eps * 2, w * 0.035)) {
    const r = (w + h) / 4;
    const err = Math.max(...path.map(([a, b]) => Math.abs(Math.hypot(a - x, b - y) - r)));
    if (
      err < Math.max(eps >= 1 ? Math.max(1.65, eps * 0.88) : eps, r * 0.018) &&
      Math.abs(area / (Math.PI * r * r) - 1) < 0.08
    ) {
      radius = r;
      w = h = r * 2;
      area = Math.PI * r * r;
      path = Array.from(
        { length: 96 },
        (_, i) =>
          [x + r * Math.cos((i * Math.PI) / 48), y + r * Math.sin((i * Math.PI) / 48)] as Pt,
      );
    }
  }
  if (!radius) path = simplify(path, eps);
  if (path.length >= 3 && path.length <= 1600) return { path, x, y, w, h, area, radius };
}
export function candidates(loops: Ring[], width: number, height: number, ink = false): Profile[] {
  const sheet = width * height;
  const ordered = loops
    .filter(
      (r) =>
        r.area > Math.max(18, sheet * 0.000024) &&
        r.w >= 5 &&
        r.h >= 5 &&
        r.area / (r.w * r.h) > 0.12 &&
        r.w < width * 0.995 &&
        r.h < height * 0.995,
    )
    .sort((a, b) => b.area - a.area)
    .slice(0, 400);
  const clean: Ring[] = [];
  for (const r of ordered) {
    const other = clean.find(
      (o) =>
        Math.abs(o.x - r.x) < 1.6 &&
        Math.abs(o.y - r.y) < 1.6 &&
        Math.abs(o.w - r.w) < 1.8 &&
        Math.abs(o.h - r.h) < 1.8,
    );
    if (!other) clean.push(r);
  }
  const contains = (a: Ring, b: Ring) =>
    Math.abs(a.x - b.x) + b.w / 2 < a.w / 2 + 0.1 &&
    Math.abs(a.y - b.y) + b.h / 2 < a.h / 2 + 0.1 &&
    inside(b.path[0], a);
  const result: Profile[] = [];
  for (const outer of clean) {
    if (
      outer.area < sheet * 0.0018 ||
      Math.min(outer.w, outer.h) < 12 ||
      outer.area > sheet * 0.87 ||
      outer.area / (outer.w * outer.h) < 0.23
    )
      continue;
    const holes: Ring[] = [];
    for (const h of clean) {
      if (
        h.area >= outer.area * 0.94 ||
        h.area < outer.area * 0.00025 ||
        !contains(outer, h) ||
        holes.some((o) => contains(o, h))
      )
        continue;
      if (ink && !h.radius && (h.area < outer.area * 0.002 || Math.min(h.w, h.h) < 10)) continue;
      holes.push(h);
    }
    if (holes.length > 96) continue;
    result.push({ outer, holes });
    if (result.length >= 32) break;
  }
  const score = ({ outer: r, holes }: Profile) => {
    const frame =
      r.path.length === 4 && r.area > sheet * 0.59 && holes.some((h) => h.area > r.area * 0.1);
    return r.area * (frame ? 0.035 : 1) * (1 + Math.min(6, holes.length) * 0.12);
  };
  return result.sort((a, b) => score(b) - score(a));
}

// Remove thin excursions from a stroked outline, such as a leader touching a bore.
// Limit both the throat and area so a genuine slot keeps its two sides.
function trimLeaders(r: Ring, tolerance: number) {
  if (r.radius || r.path.length < 6 || r.path.length > 350 || Math.min(r.w, r.h) < tolerance * 10)
    return r;
  let p = r.path;
  for (let attempt = 0; attempt < 12; attempt++) {
    const n = p.length;
    let trimmed = false;
    for (let i = 0; i < n && !trimmed; i++) {
      for (let j = Math.min(14, n - 4); j >= 2; j--) {
        const end = p[(i + j) % n];
        if (distance(p[i], end) > tolerance) continue;
        const q = p.slice(i).concat(p.slice(0, i));
        const next = ring([q[0], ...q.slice(j)], tolerance * 0.49);
        if (!next || Math.abs(next.area / r.area - 1) > 0.055) continue;
        r = next;
        p = r.path;
        trimmed = true;
        break;
      }
    }
    if (!trimmed || r.radius) break;
  }
  return r;
}

// Local integral means reject uneven lighting. A global cutoff retains filled silhouettes.
export function tracePixels(data: Uint8ClampedArray, w: number, h: number, contrast = 28) {
  return traceScan(data, w, h, contrast).profiles;
}
export function traceScan(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  contrast = 28,
  precise = true,
) {
  if (w < 16 || h < 16 || w * h > 5200000 || data.length !== w * h * 4)
    throw Error('Invalid image size');
  const gray = new Uint8Array(w * h),
    integral = new Uint32Array((w + 1) * (h + 1)),
    stride = w + 1;
  let dark = 0;
  for (let y = 0, i = 0; y < h; y++) {
    let sum = 0;
    for (let x = 0; x < w; x++, i++) {
      const p = i * 4;
      const v = (gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8);
      if (v < 100) dark++;
      sum += v;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + sum;
    }
  }
  const invert = dark > w * h * 0.62;
  const mask = new Uint8Array(w * h),
    radius = Math.max(12, Math.round(Math.min(w, h) / 38));
  for (let y = 1; y < h - 1; y++) {
    const a = Math.max(0, y - radius),
      b = Math.min(h, y + radius + 1);
    for (let x = 1; x < w - 1; x++) {
      const l = Math.max(0, x - radius),
        r = Math.min(w, x + radius + 1);
      const mean =
        (integral[b * stride + r] +
          integral[a * stride + l] -
          integral[a * stride + r] -
          integral[b * stride + l]) /
        ((b - a) * (r - l));
      const i = y * w + x,
        v = gray[i];
      mask[i] = +(invert
        ? v > mean + contrast || v > 150 + contrast
        : v < mean - contrast || v < 105 - contrast);
    }
  }
  const repaired = precise ? joinGaps(mask, w, h) : 0;
  // Walk oriented pixel edges, keeping foreground to the right. Record both inner
  // and outer loops, including apertures in a solid black silhouette.
  const seen = new Uint8Array(stride * (h + 1)),
    step = [1, stride, -1, -stride],
    loops: Ring[] = [];
  const edge = (k: number, d: number) => {
    const i = k - Math.floor(k / stride);
    switch (d) {
      case 0:
        return mask[i] && !mask[i - w];
      case 1:
        return mask[i - 1] && !mask[i];
      case 2:
        return mask[i - w - 1] && !mask[i - 1];
      default:
        return mask[i - w] && !mask[i - w - 1];
    }
  };
  let count = 0;
  for (let y = 1; y < h; y++)
    for (let x = 1; x < w; x++) {
      const i = y * w + x;
      if (mask[i] === mask[i - w]) continue;
      const dir = mask[i] ? 0 : 2,
        start = y * stride + x + (dir ? 1 : 0);
      if (seen[start] & (1 << dir)) continue;
      let k = start,
        d = dir;
      const p: Pt[] = [];
      do {
        if (++count > 3200000) throw Error('Too many edges · crop the drawing');
        seen[k] |= 1 << d;
        if (p.length <= 40000) p.push([k % stride, Math.floor(k / stride)]);
        k += step[d];
        const turn = (d + 1) % 4;
        d = edge(k, turn) ? turn : edge(k, d) ? d : (d + 3) % 4;
      } while (k !== start || d !== dir);
      if (p.length < 26 || p.length > 40000) continue;
      const r = ring(p, Math.max(1.35, Math.min(w, h) * 0.0016));
      if (r && r.area > Math.max(18, w * h * 0.000024))
        loops.push(trimLeaders(r, Math.max(2.5, Math.min(w, h) * 0.0035)));
      if (loops.length > 3000) throw Error('Too many shapes · crop the drawing');
    }
  // Collapse opposite sides of a drawn stroke into one centreline. Leave distinct
  // concentric edges apart when the void is small relative to its surround.
  loops.sort((a, b) => b.area - a.area);
  const result: Ring[] = [];
  for (const r of loops.slice(0, 900)) {
    const outer = result.find(
      (o) =>
        Math.abs(r.x - o.x) < 2.75 &&
        Math.abs(r.y - o.y) < 2.75 &&
        o.area < r.area * 2.6 &&
        Math.abs(o.w - r.w) < Math.max(14, w * 0.012) &&
        Math.abs(o.h - r.h) < Math.max(14, h * 0.012) &&
        Math.abs(o.w - r.w - (o.h - r.h)) < 4,
    );
    if (!outer) {
      result.push(r);
      continue;
    }
    const sx = (outer.w + r.w) / 2 / outer.w,
      sy = (outer.h + r.h) / 2 / outer.h;
    const merged = ring(
      outer.path.map(([x, y]) => [outer.x + (x - outer.x) * sx, outer.y + (y - outer.y) * sy]),
      1.2,
    );
    if (merged) Object.assign(outer, merged);
  }
  const raw = candidates(result, w, h, true);
  if (!precise || !raw.length) return { profiles: raw, degrees: 0, repaired };
  const fit = inkFit(gray, w, h, invert);
  const angle = fit.skew(raw[0].outer);
  const profiles = candidates(
    result.map((r) => fit.align(r, angle)),
    w,
    h,
    true,
  );
  return { profiles, degrees: (angle * 180) / Math.PI, repaired };
}

// Rectify a photographed rectangle by inverse projective mapping with bilinear filtering.
export function rectify(data: Uint8ClampedArray, w: number, h: number, quad: Pt[], ratio?: number) {
  const [a, b, c, d] = quad;
  if (
    quad.length !== 4 ||
    quad.some(([x, y], i) => {
      const [u, v] = quad[(i + 1) % 4],
        [s, t] = quad[(i + 2) % 4];
      return (u - x) * (t - y) - (v - y) * (s - x) < 64;
    })
  )
    throw Error('Select four corners clockwise');
  const W = (distance(a, b) + distance(c, d)) / 2,
    H = (distance(b, c) + distance(a, d)) / 2;
  const aspect = ratio ?? W / H,
    longest = Math.min(2200, Math.max(W, H));
  const width = Math.round(longest * Math.min(1, aspect)),
    height = Math.round(longest / Math.max(1, aspect));
  if (!(width >= 32 && height >= 32)) throw Error('Selection too small');
  const dx = b[0] - c[0],
    dy = b[1] - c[1],
    ex = d[0] - c[0],
    ey = d[1] - c[1],
    fx = a[0] - b[0] + c[0] - d[0],
    fy = a[1] - b[1] + c[1] - d[1];
  const det = dx * ey - dy * ex,
    g = (fx * ey - fy * ex) / det,
    j = (dx * fy - dy * fx) / det;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1),
        v = y / (height - 1),
        f = 1 + g * u + j * v;
      const coord = (i: number, max: number) =>
        Math.max(
          0,
          Math.min(
            max - 1.001,
            (a[i] + ((1 + g) * b[i] - a[i]) * u + ((1 + j) * d[i] - a[i]) * v) / f,
          ),
        );
      const X = coord(0, w),
        Y = coord(1, h),
        p = (Math.floor(Y) * w + Math.floor(X)) * 4,
        s = X % 1,
        t = Y % 1;
      for (let i = 0; i < 4; i++)
        out[(y * width + x) * 4 + i] =
          (1 - t) * ((1 - s) * data[p + i] + s * data[p + i + 4]) +
          t * ((1 - s) * data[p + i + 4 * w] + s * data[p + i + 4 * w + 4]);
    }
  return { data: out, width, height };
}
