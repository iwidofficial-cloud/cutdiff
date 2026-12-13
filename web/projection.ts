import { Vector3 } from 'three';
import { bounds, type Item3 } from './mesh.ts';

// Retain feature edges plus the silhouette of each projection. No hidden-line removal.
// Coordinates of each line are projected directly in mm. The three views use separate layers.
export function drawingDXF(item: Item3) {
  const box = bounds(item),
    size = box.getSize(new Vector3()),
    pad = Math.max(size.x, size.y, size.z) * 0.22;
  const views = [
    { name: 'FRONT_XZ', u: 0, v: 2, n: 1, tx: 0, ty: 0 },
    { name: 'TOP_XY', u: 0, v: 1, n: 2, tx: 0, ty: size.z + pad },
    { name: 'RIGHT_YZ', u: 1, v: 2, n: 0, tx: size.x + pad, ty: 0 },
  ].map((r) => ({ ...r, lines: new Set<string>() }));
  const min = box.min.toArray();
  let count = 0;
  featureEdges(item, (p, a, b, mask) => {
    for (const { u, v, n, tx, ty, lines } of views) {
      if (!(mask & (1 << n))) continue;
      let x = +(p[a + u] - min[u] + tx).toFixed(6),
        y = +(p[a + v] - min[v] + ty).toFixed(6);
      let X = +(p[b + u] - min[u] + tx).toFixed(6),
        Y = +(p[b + v] - min[v] + ty).toFixed(6);
      if (x === X && y === Y) continue;
      if (x > X || (x === X && y > Y)) {
        [x, X] = [X, x];
        [y, Y] = [Y, y];
      }
      const s = x + '\n20\n' + y + '\n11\n' + X + '\n21\n' + Y;
      if (!lines.has(s) && ++count > 200000) throw Error('DXF limit · 200,000 segments');
      lines.add(s);
    }
  });
  if (!count) throw Error('Empty projection');
  const file = [
    '0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES',
  ];
  for (const { name, lines } of views) {
    for (const s of lines) file.push('0\nLINE\n8\n' + name + '\n10\n' + s);
  }
  return file.join('\n') + '\n0\nENDSEC\n0\nEOF\n';
}
export function featureEdges(
  item: Item3,
  visit: (p: Float32Array, a: number, b: number, mask: number, body: number) => void,
) {
  for (const [body, { xyz: p }] of item.parts.entries()) {
    const edges = new Map<number, { a: number; b: number; nx: number; ny: number; nz: number }>();
    const ids = new Map<string, number>();
    function id(i: number) {
      const s = p[i] + ',' + p[i + 1] + ',' + p[i + 2];
      if (!ids.has(s)) ids.set(s, ids.size);
      return ids.get(s)!;
    }
    const normal = new Vector3(),
      a = new Vector3(),
      b = new Vector3(),
      c = new Vector3();
    for (let i = 0; i < p.length; i += 9) {
      a.fromArray(p, i);
      b.fromArray(p, i + 3);
      c.fromArray(p, i + 6);
      normal.crossVectors(b.sub(a), c.sub(a)).normalize();
      for (let k = 0; k < 3; k++) {
        const from = i + 3 * k,
          to = i + 3 * ((k + 1) % 3);
        const x = id(from),
          y = id(to),
          key = Math.min(x, y) * (p.length / 3 + 1) + Math.max(x, y);
        const e = edges.get(key);
        if (!e) {
          edges.set(key, { a: from, b: to, nx: normal.x, ny: normal.y, nz: normal.z });
          continue;
        }
        edges.delete(key);
        const cos = normal.x * e.nx + normal.y * e.ny + normal.z * e.nz;
        const silhouette = (u: number, v: number) => u * v < 0 || (u === 0) !== (v === 0);
        const mask =
          cos < Math.cos(Math.PI / 9)
            ? 7
            : +silhouette(normal.x, e.nx) +
              2 * +silhouette(normal.y, e.ny) +
              4 * +silhouette(normal.z, e.nz);
        if (mask) visit(p, from, to, mask, body);
      }
    }
    for (const e of edges.values()) visit(p, e.a, e.b, 7, body);
  }
}
