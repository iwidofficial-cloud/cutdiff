import type { Pt, Ring, Profile } from './trace.ts';

export const rotatePoint = ([x, y]: Pt, radians: number, w: number, h: number): Pt => {
  const c = Math.cos(radians),
    s = Math.sin(radians);
  x -= w / 2;
  y -= h / 2;
  return [x * c - y * s + w / 2, x * s + y * c + h / 2];
};

// Only reconnect short white breaks along a supported ink run. Read a frozen
// mask so that one repair can never propagate to the next gap.
export function joinGaps(mask: Uint8Array, w: number, h: number) {
  const image = mask.slice();
  let filled = 0;
  for (let y = 10; y < h - 10; y++)
    for (let x = 10; x < w - 10; x++) {
      const i = y * w + x;
      if (image[i]) continue;
      for (const d of [1, w]) {
        if (!image[i - d] || !image[i - 2 * d] || !image[i - 3 * d]) continue;
        const n = image[i + d] ? 1 : 2;
        if (!image[i + n * d] || !image[i + (n + 1) * d] || !image[i + (n + 2) * d]) continue;
        let supported = true;
        for (let a = 4; a <= 8; a++)
          if (!image[i - a * d] || !image[i + (n + a - 1) * d]) {
            supported = false;
            break;
          }
        if (!supported) continue;
        const normal = d === 1 ? w : 1;
        if (image[i - normal] && image[i + normal]) continue;
        mask[i] = 1;
        if (n === 2) mask[i + d] = 1;
        filled += n;
        break;
      }
    }
  return filled;
}

export function inkFit(gray: Uint8Array, w: number, h: number, negative: boolean) {
  // Bilinear intensity at a location in tracing coordinates (pixel boundaries).
  function sample(x: number, y: number) {
    x -= 0.5;
    y -= 0.5;
    const u = Math.floor(x),
      v = Math.floor(y),
      i = v * w + u,
      a = x - u,
      b = y - v;
    const lum =
      (gray[i] * (1 - a) + gray[i + 1] * a) * (1 - b) +
      (gray[i + w] * (1 - a) + gray[i + w + 1] * a) * b;
    return negative ? lum : 255 - lum;
  }
  // A line has paper on both sides. Reject one-sided silhouette edges and
  // neighbouring strokes. The ink centroid removes line-weight bias.
  function shift(x: number, y: number, dx: number, dy: number, r = 7) {
    if (!gray.length || Math.min(x, y, w - x, h - y) <= r + 1) return;
    const p = sample(x - dx * r, y - dy * r),
      q = sample(x + dx * r, y + dy * r);
    if (Math.abs(p - q) > 32) return;
    let sum = 0,
      moment = 0,
      peak = 0;
    for (let t = -r; t <= r; t += 0.5) {
      const value = Math.max(
        0,
        sample(x + t * dx, y + t * dy) - (p + q) * 0.5 - ((q - p) * t) / (2 * r) - 6,
      );
      sum += value;
      moment += value * t;
      peak = Math.max(peak, value);
    }
    if (peak < 24 || sum < 60 || sum > peak * (2 * r - 1)) return;
    const delta = moment / sum;
    if (Math.abs(delta) <= 2) return delta;
  }
  function circle(o: Ring) {
    if (!o.radius || o.radius < 5) return o;
    const offsets: number[] = [];
    let dx = 0,
      dy = 0,
      dr = 0;
    const n = 80;
    for (let j = 0; j < n; j++) {
      const a = (j * 2 * Math.PI) / n,
        c = Math.cos(a),
        s = Math.sin(a);
      const k = shift(
        o.x + c * o.radius,
        o.y + s * o.radius,
        c,
        s,
        Math.min(7, Math.floor(o.radius * 0.8)),
      );
      if (k === undefined) continue;
      offsets.push(k);
      dx += k * c * 2;
      dy += k * s * 2;
      dr += k;
    }
    if (offsets.length < 72) return o;
    const x = o.x + dx / offsets.length,
      y = o.y + dy / offsets.length,
      r = o.radius + dr / offsets.length;
    const path = Array.from(
      { length: 96 },
      (_, i): Pt => [x + Math.cos((i * Math.PI) / 48) * r, y + Math.sin((i * Math.PI) / 48) * r],
    );
    return { x, y, radius: r, w: r * 2, h: r * 2, area: Math.PI * r * r, path };
  }
  function lines(r: Ring) {
    if (r.radius) return [];
    const result: { turn: number; vertical: boolean; length: number; center: Pt }[] = [];
    const min = Math.max(30, Math.max(r.w, r.h) * 0.17);
    for (let i = 0; i < r.path.length; i++) {
      const [x, y] = r.path[i],
        [u, v] = r.path[(i + 1) % r.path.length];
      const len = Math.hypot(u - x, v - y);
      if (len < min) continue;
      const dx = (u - x) / len,
        dy = (v - y) / len;
      const points: Pt[] = [];
      for (let j = -16; j <= 16; j++) {
        const t = (j * len) / 40;
        const delta = shift((x + u) / 2 + t * dx, (y + v) / 2 + t * dy, -dy, dx);
        if (delta !== undefined) points.push([t, delta]);
      }
      let slope = 0,
        mid = 0;
      if (points.length >= 25) {
        const sum = points.reduce((s, p) => s + p[0], 0),
          avg = sum / points.length;
        const den = points.reduce((s, p) => s + (p[0] - avg) ** 2, 0);
        slope = points.reduce((s, p) => s + (p[0] - avg) * p[1], 0) / den;
        mid = points.reduce((s, p) => s + p[1], 0) / points.length - avg * slope;
      }
      const a = Math.atan2(dy, dx) + Math.atan(slope),
        axis = Math.round((2 * a) / Math.PI);
      result.push({
        turn: a - (axis * Math.PI) / 2,
        vertical: axis % 2 !== 0,
        length: len,
        center: [(x + u) / 2 - dy * mid, (y + v) / 2 + dx * mid],
      });
    }
    return result;
  }
  function skew(outer: Ring) {
    const edges = lines(outer).filter((e) => Math.abs(e.turn) <= Math.PI / 9);
    if (edges.length < 3) return 0;
    const med = edges.map((e) => e.turn).sort((a, b) => a - b)[Math.floor(edges.length / 2)];
    const agree = edges.filter((e) => Math.abs(e.turn - med) < Math.PI / 180);
    if (agree.length < 3 || !agree.some((e) => e.vertical) || !agree.some((e) => !e.vertical))
      return 0;
    const total = agree.reduce((s, e) => s + e.length, 0);
    if (total < 1.05 * Math.max(outer.w, outer.h)) return 0;
    const angle = agree.reduce((s, e) => s + e.turn * e.length, 0) / total;
    return Math.abs(angle) > (0.12 * Math.PI) / 180 ? angle : 0;
  }
  function align(r: Ring, angle: number) {
    if (r.radius) {
      const next = circle(r);
      const [x, y] = rotatePoint([next.x, next.y], -angle, w, h);
      return { ...next, x, y, path: next.path.map((p) => rotatePoint(p, -angle, w, h)) };
    }
    let path = r.path.map((p) => rotatePoint(p, -angle, w, h));
    if (path.length >= 4 && path.length <= 24) {
      const edges = lines(r);
      if (edges.length === 4 && edges.every((e) => Math.abs(e.turn - angle) < 0.006)) {
        const index = (vertical: boolean) =>
          edges
            .filter((e) => e.vertical === vertical)
            .map((e) => rotatePoint(e.center, -angle, w, h)[vertical ? 0 : 1])
            .sort((a, b) => a - b);
        const xs = index(true),
          ys = index(false);
        if (xs.length === 2 && ys.length === 2) {
          // Preserve actual chamfers and slots. Only stabilise coordinates
          // within one pixel of the fitted long edge.
          const snap = (v: number, pair: number[]) =>
            pair.find((n) => Math.abs(v - n) <= 1.05) ?? v;
          const fixed = path.map(([x, y]): Pt => [snap(x, xs), snap(y, ys)]);
          if (
            fixed.every(
              ([x, y], i) =>
                Math.hypot(
                  x - fixed[(i + 1) % fixed.length][0],
                  y - fixed[(i + 1) % fixed.length][1],
                ) > 0.2,
            )
          )
            path = fixed;
        }
      }
    }
    const xs = path.map((p) => p[0]),
      ys = path.map((p) => p[1]);
    const left = Math.min(...xs),
      right = Math.max(...xs),
      low = Math.min(...ys),
      high = Math.max(...ys);
    return {
      ...r,
      path,
      x: (left + right) / 2,
      y: (low + high) / 2,
      w: right - left,
      h: high - low,
    };
  }
  return { skew, align };
}

// Preserve the PDF path coordinates. Only the frame of reference changes.
export function alignVector(views: Profile[], w: number, h: number) {
  const radians = views.length ? inkFit(new Uint8Array(), w, h, false).skew(views[0].outer) : 0;
  if (!radians) return { profiles: views, degrees: 0 };
  const memo = new Map<Ring, Ring>();
  function turn(o: Ring) {
    const cached = memo.get(o);
    if (cached) return cached;
    const path = o.path.map((p) => rotatePoint(p, -radians, w, h));
    const xs = path.map((p) => p[0]),
      ys = path.map((p) => p[1]);
    const a = Math.min(...xs),
      b = Math.max(...xs),
      c = Math.min(...ys),
      d = Math.max(...ys);
    const ring = {
      ...o,
      path,
      x: (a + b) / 2,
      y: (c + d) / 2,
      w: o.radius ? 2 * o.radius : b - a,
      h: o.radius ? 2 * o.radius : d - c,
    };
    memo.set(o, ring);
    return ring;
  }
  return {
    profiles: views.map((o) => ({ outer: turn(o.outer), holes: o.holes.map(turn) })),
    degrees: (radians * 180) / Math.PI,
  };
}
