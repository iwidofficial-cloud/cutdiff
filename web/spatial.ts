import { Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { bounds, geometry, type Item3 } from './mesh.ts';

export function translation(pair: Item3[], center: boolean) {
  const delta = new Vector3();
  if (center && pair.length === 2)
    delta
      .copy(bounds(pair[0]).getCenter(new Vector3()))
      .sub(bounds(pair[1]).getCenter(new Vector3()));
  return delta;
}
export interface Field {
  values: Float32Array[];
  max: number;
  rms: number;
  peak: number[];
  nearest: number[];
  samples: number;
}
// Directional, unsigned sampled distances in mm. Centroids catch changes inside broad faces.
// Never treat sampled maxima as bounds on the exact Hausdorff distance.
export function distances(from: Item3, to: Item3, offset: Vector3): Field {
  const target = new Float32Array(to.parts.reduce((s, p) => s + p.xyz.length, 0));
  let idx = 0;
  for (const p of to.parts) {
    target.set(p.xyz, idx);
    idx += p.xyz.length;
  }
  const mesh = geometry(target),
    tree = new MeshBVH(mesh);
  const hit = { point: new Vector3(), distance: 0, faceIndex: 0 };
  const pt = new Vector3(),
    peak = new Vector3(),
    nearest = new Vector3(),
    centroid = new Vector3();
  let max = -1,
    sum = 0,
    samples = 0;
  function sample(pos: Vector3) {
    pt.copy(pos).add(offset);
    const q = tree.closestPointToPoint(pt, hit);
    if (!q || !Number.isFinite(q.distance)) throw Error('Cannot compute distance');
    const d = q.distance < 1e-7 ? 0 : q.distance;
    if (d > max) {
      peak.copy(pos);
      nearest.copy(q.point).sub(offset);
      max = d;
    }
    sum += d * d;
    samples++;
    return d;
  }
  const v = new Vector3();
  const values = from.parts.map(({ xyz }) => {
    const field = new Float32Array(xyz.length / 3);
    for (let i = 0; i < xyz.length; i += 9) {
      centroid.set(0, 0, 0);
      for (let j = 0; j < 3; j++) {
        v.fromArray(xyz, i + j * 3);
        centroid.add(v);
        field[i / 3 + j] = sample(v);
      }
      // Each triangle carries the largest of its centroid and each local vertex reading.
      const mid = sample(centroid.divideScalar(3));
      for (let j = 0; j < 3; j++) field[i / 3 + j] = Math.max(field[i / 3 + j], mid);
    }
    return field;
  });
  mesh.dispose();
  return {
    values,
    max,
    rms: Math.sqrt(sum / samples),
    peak: peak.toArray(),
    nearest: nearest.toArray(),
    samples,
  };
}
export function compareSurfaces(pair: Item3[], center: boolean) {
  const d = translation(pair, center);
  return [distances(pair[0], pair[1], d.clone().negate()), distances(pair[1], pair[0], d)];
}
