import { type Box3, type Quaternion, Vector3 } from 'three';

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
  side: number;
}
export function extensionLines(
  box: Box3,
  offset: Vector3,
  rot: Quaternion,
  view: Region,
  unit: number,
  pan: { x: number; y: number },
) {
  const { x, y, w, h } = view;
  const spans = box.getSize(new Vector3()).toArray();
  const center = box.getCenter(new Vector3()).add(offset).applyQuaternion(rot);
  const midX = x + w / 2 + pan.x + center.x * unit,
    midY = y + h / 2 + pan.y - center.y * unit;
  const axes = spans.map((size, i) => {
    const v = new Vector3().setComponent(i, size).applyQuaternion(rot);
    return { u: v.x * unit, v: -v.y * unit };
  });
  const placed: { x: number; y: number }[] = [];
  const svg: string[] = [];
  for (const [i, { u, v }] of axes.entries()) {
    const len = Math.hypot(u, v);
    if (len < 13) continue;
    const dx = u / len,
      dy = v / len;
    const alternatives = [1, -1].map((sign) => {
      const nx = -dy * sign,
        ny = dx * sign;
      let cx = midX,
        cy = midY;
      for (const [j, d] of axes.entries())
        if (i !== j) {
          const direction = d.u * nx + d.v * ny > 0 ? 1 : -1;
          cx += (direction * d.u) / 2;
          cy += (direction * d.v) / 2;
        }
      const tx = cx + nx * 19,
        ty = cy + ny * 19;
      const room = Math.min(tx - x - 34, x + w - tx - 34, ty - y - 15, y + h - ty - 15);
      const collides = placed.some((q) => Math.abs(q.x - tx) < 69 && Math.abs(q.y - ty) < 21);
      return { nx, ny, cx, cy, tx, ty, room: collides ? -1 : room };
    });
    const a = alternatives.filter((o) => o.room >= 0)[0];
    if (!a) continue;
    const { cx, cy, nx, ny, tx, ty } = a;
    placed.push({ x: tx, y: ty });
    const p = (s: number, k: number, along = 0) =>
      [cx + (s * u) / 2 + nx * k + dx * along, cy + (s * v) / 2 + ny * k + dy * along]
        .map((n) => n.toFixed(1))
        .join(' ');
    const path = [-1, 1]
      .map((s) => `M${p(s, 3)}L${p(s, 24)} M${p(s, 15, -3)}L${p(s, 23, 3)}`)
      .join(' ');
    const text = 'XYZ'[i] + ' ' + Number(spans[i].toFixed(3));
    const size = text.length * 7 + 13;
    svg.push(`<path d="${path} M${p(-1, 19)}L${p(1, 19)}" stroke="#9bebe4" fill="none" stroke-width="1.1"/>
      <rect x="${tx - size / 2}" y="${ty - 10}" width="${size}" height="20" rx="3" fill="#143137" stroke="#69c2c1"/>
      <text x="${tx}" y="${ty + 4}" font-size="11" text-anchor="middle" fill="#cefff7">${text}</text>`);
  }
  return `<svg class="extentGraphic">${svg.join('')}</svg>`;
}
