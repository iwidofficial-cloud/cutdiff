// A 120 × 72 mm plate at 5 px/mm, with an asymmetric hole pattern.
// The generator controls the true angle and the stroke centre independently of the tracer.
export function sampleSheet(angle, weight = 2.5, gap = 0, negative = false) {
  const w = 840,
    h = 620,
    data = new Uint8ClampedArray(w * h * 4);
  const theta = (angle * Math.PI) / 180,
    c = Math.cos(theta),
    s = Math.sin(theta);
  const holes = [
    [22.6, 19.4, 9.3],
    [85.7, 44.1, 24.5],
    [42.8, 51.3, 5.8],
  ];
  const circles = holes.map(([x, y, d]) => [x * 5 - 300, 180 - y * 5, d * 2.5]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x + 0.5 - 420.35,
        v = y + 0.5 - 309.78,
        a = c * u + s * v,
        b = -s * u + c * v;
      let edge = Math.abs(Math.max(Math.abs(a) - 300, Math.abs(b) - 180));
      if (gap && y < 300 && Math.abs(x - 389.5) < gap / 2) edge = 50;
      for (const [cx, cy, r] of circles)
        edge = Math.min(edge, Math.abs(Math.hypot(a - cx, b - cy) - r));
      const ink = Math.max(0, Math.min(1, (weight / 2 + 0.9 - edge) / 1.8));
      const value =
        (1 - ink) * (151 + (83 * x) / w + (10 * y) / h) +
        ink * 31 +
        (((x * 27 + y * 7 + x * y) % 11) - 5);
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = negative ? 255 - value : value;
      data[i + 3] = 255;
    }
  return { data, w, h, holes };
}
export const trials = [
  [-11, 3],
  [-6.5, 3.6],
  [-2, 1.6],
  [0, 2.5],
  [3, 3.2],
  [7, 4.2],
  [12, 2.8],
  [15, 3.2],
];
