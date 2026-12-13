import { Vector2 } from 'three';
import { type Body3, type Item3, prism, validate } from './mesh.ts';

// Synthetic review parts in millimetres. Each named solid is independent and closed.
const tau = Math.PI * 2;
function circle(r: number, x = 0, y = 0, n = 96) {
  return Array.from(
    { length: n },
    (_, i) => new Vector2(x + r * Math.cos((tau * i) / n), y + r * Math.sin((tau * i) / n)),
  );
}
function turn(profile: number[][], steps = 160) {
  const data = new Float32Array(steps * profile.length * 18);
  let k = 0;
  function point(i: number, j: number) {
    const [r, z] = profile[j % profile.length],
      a = (tau * (i % steps)) / steps;
    data[k++] = r * Math.cos(a);
    data[k++] = r * Math.sin(a);
    data[k++] = z;
  }
  for (let j = 0; j < profile.length; j++)
    for (let i = 0; i < steps; i++) {
      point(i, j);
      point(i + 1, j);
      point(i + 1, j + 1);
      point(i, j);
      point(i + 1, j + 1);
      point(i, j + 1);
    }
  return data;
}
function flange(b: boolean): Body3[] {
  const n = b ? 8 : 6,
    r = b ? 15 : 12,
    steel = 0xb9c5ce;
  const centers = circle(43, 0, 0, n);
  const holes = centers.map(({ x, y }) => circle(4, x, y, 40));
  const parts: Body3[] = [
    {
      name: '01  /  Flange',
      xyz: prism([circle(55, 0, 0, 192), circle(21), ...holes], 10, -5),
      color: steel,
    },
    {
      name: '02  /  Housing',
      xyz: turn([
        [21, 5],
        [32, 5],
        [32, 7],
        [31, 8],
        [28, 8],
        [27, 9],
        [27, 14],
        [26, 14],
        [26, 15.5],
        [27, 15.5],
        [27, 19],
        [26, 20],
        [21, 20],
      ]),
      color: 0x8496a7,
    },
    {
      name: '03  /  Bushing',
      xyz: turn([
        [r + 0.65, -5],
        [20.5, -5],
        [20.9, -4.6],
        [20.9, 20],
        [23, 20],
        [23, 21.4],
        [22.4, 22],
        [r + 0.8, 22],
        [r, 21.2],
        [r, -4.35],
      ]),
      color: 0xdca854,
    },
    {
      name: '04  /  Seal',
      xyz: turn([
        [26, 14.1],
        [26.6, 14.1],
        [26.95, 14.4],
        [26.95, 15.1],
        [26.6, 15.4],
        [26, 15.4],
      ]),
      color: 0x40505a,
    },
  ];
  centers.forEach(({ x, y }, i) => {
    const label = String(i + 1).padStart(2, '0');
    parts.push({
      name: 'Washer ' + label,
      xyz: prism([circle(7.6, x, y, 56), circle(4.1, x, y, 40)], 1.5, 5),
      color: 0x7d8999,
    });
    parts.push({
      name: 'Socket ' + label,
      xyz: prism([circle(5.9, x, y, 56), circle(3.3, x, y, 6)], 5.5, 6.5),
      color: 0x535e6d,
    });
    parts.push({
      name: 'Stem ' + label,
      xyz: prism([circle(3.85, x, y, 40)], 13.5, -7),
      color: 0x515961,
    });
  });
  return parts;
}
function pulley(b: boolean): Body3[] {
  const r = b ? 35 : 32;
  const track: number[][] = [
    [18, -14],
    [r + 1, -14],
    [r + 2, -13],
  ];
  for (let i = 0; i < 4; i++) {
    const z = -12 + 6 * i;
    track.push([r + 2, z], [r - 3, z + 2], [r - 3, z + 3], [r + 2, z + 5]);
  }
  track.push([r + 2, 13], [r + 1, 14], [18, 14]);
  return [
    { name: '01  /  Sheave', xyz: turn(track), color: 0x9aabc0 },
    {
      name: '02  /  Hub',
      xyz: turn([
        [9, -18],
        [16, -18],
        [17.9, -16],
        [17.9, 16],
        [16, 18],
        [9, 18],
        [8, 17],
        [8, -17],
      ]),
      color: 0xc6cdd2,
    },
    {
      name: '03  /  Spacer',
      xyz: turn([
        [10, 18],
        [15, 18],
        [15, 19],
        [14.4, 19.6],
        [10, 19.6],
      ]),
      color: 0xc8824e,
    },
  ];
}
export function specimen(which: number, side: number): Item3 {
  if (which === 3)
    return validate({
      name: 'PG-140-' + (side ? 'B' : 'A'),
      format: 'DEMO',
      parts: planetary(side ? 4 : 3),
    });
  const name = (which ? 'PV-072' : 'FH-110') + '-' + (side ? 'B' : 'A');
  return validate({ name, format: 'DEMO', parts: (which ? pulley : flange)(!!side) });
}

// Illustrative 24 / 24 / 72 train. Angles are referenced to the fixed annulus.
export function gear(teeth: number, internal = false, phase = 0) {
  const m = 1.5,
    pitch = (m * teeth) / 2,
    base = pitch * Math.cos(Math.PI / 9);
  const inv = (r: number) => {
    const a = Math.acos(Math.min(1, base / r));
    return Math.tan(a) - a;
  };
  const sign = internal ? -1 : 1,
    root = pitch - sign * 1.26 * m,
    tip = pitch + sign * 0.96 * m;
  const width = (r: number) => Math.PI / (2 * teeth) - 0.05 / pitch + sign * (inv(pitch) - inv(r));
  const points: Vector2[] = [];
  for (let i = 0; i < teeth; i++) {
    const center = phase + (i * tau) / teeth;
    const point = (r: number, a: number) =>
      points.push(new Vector2(r * Math.cos(center + a), r * Math.sin(center + a)));
    for (let j = 0; j < 5; j++) {
      const r = root + ((tip - root) * j) / 4;
      point(r, -width(r));
    }
    for (let j = 4; j >= 0; j--) {
      const r = root + ((tip - root) * j) / 4;
      point(r, width(r));
    }
  }
  return points;
}
function planetary(count: number): Body3[] {
  const parts: Body3[] = [];
  const add = (
    name: string,
    xyz: Float32Array,
    color: number,
    level: number,
    spin = 0,
    orbit = 0,
    x = 0,
    y = 0,
  ) => {
    if (x || y)
      for (let i = 0; i < xyz.length; i += 3) {
        xyz[i] += x;
        xyz[i + 1] += y;
      }
    parts.push({ name, xyz, color, motion: { pivot: [x, y], spin, orbit, level } });
  };
  const silver = 0xbdccda,
    bronze = 0xda9552,
    steel = 0x61798f,
    ink = 0x374656;
  const screws = circle(63.2, 0, 0, 12);
  const bores = screws.map(({ x, y }) => circle(3.5, x, y, 32));
  const pinions = circle(36, 0, 0, count);
  add(
    'Carrier',
    prism([circle(51), circle(11), ...pinions.map((p) => circle(5, p.x, p.y, 48))], 4, -9),
    ink,
    -2.2,
    1,
  );
  add(
    'Internal gear · 72T',
    prism([circle(68.8, 0, 0, 192), gear(72, true), ...bores], 14, -7),
    steel,
    0,
  );
  add(
    'Housing',
    turn([
      [68.85, -7],
      [69.3, -7],
      [70, -6.3],
      [70, 4],
      [69.5, 4.5],
      [69.5, 5],
      [70, 5],
      [70, 6.7],
      [69.7, 7],
      [68.85, 7],
    ]),
    silver,
    -0.1,
  );
  add(
    'Retaining band',
    turn([
      [57, -7],
      [68, -7],
      [68, -9.5],
      [67.5, -10],
      [57, -10],
    ]),
    ink,
    -1.25,
  );
  add(
    'Index ring',
    turn([
      [57.6, 7],
      [58.55, 7],
      [58.55, 7.08],
      [58.4, 7.22],
      [57.8, 7.22],
      [57.6, 7.08],
    ]),
    0xb5d4db,
    0.56,
  );
  add('Sun · 24T', prism([gear(24), circle(8.6)], 11, -4.9), bronze, 1.2, 4);
  add(
    'Input hub',
    turn([
      [8.65, 6.1],
      [13.8, 6.1],
      [13.8, 7.15],
      [13.3, 7.65],
      [10.85, 7.65],
      [10.85, 11.3],
      [10.15, 12],
      [8.65, 12],
    ]),
    0xe9b568,
    1.8,
    4,
  );
  add(
    'Drive sleeve',
    turn([
      [6.5, -6],
      [8.5, -6],
      [8.5, 11.7],
      [8.1, 12.1],
      [6.9, 12.1],
      [6.5, 11.7],
    ]),
    ink,
    2.35,
    4,
  );
  pinions.forEach(({ x, y }, i) => {
    const num = ' · ' + (i + 1);
    const relief = circle(11.4, 0, 0, 6).map((p) => circle(2.25, p.x, p.y, 24));
    add(
      'Planet ' + (i + 1) + ' · 24T',
      prism([gear(24, false, Math.PI / 24), circle(7.8), ...relief], 10, -4.8),
      silver,
      0.55,
      -2,
      1,
      x,
      y,
    );
    add(
      'Journal' + num,
      turn(
        [
          [5.1, -4.8],
          [7.7, -4.8],
          [7.7, 5.2],
          [8.5, 5.2],
          [8.5, 6.1],
          [8, 6.6],
          [5.3, 6.6],
          [5.1, 6.4],
        ],
        72,
      ),
      bronze,
      1.35,
      -2,
      1,
      x,
      y,
    );
    add(
      'Spindle' + num,
      turn(
        [
          [2.35, -9],
          [4.92, -9],
          [4.92, 6.7],
          [4.45, 7.2],
          [2.8, 7.2],
          [2.35, 6.8],
        ],
        64,
      ),
      ink,
      2.25,
      1,
      1,
      x,
      y,
    );
  });
  screws.forEach(({ x, y }, i) => {
    const num = ' · ' + (i + 1);
    add(
      'Rim fastener' + num,
      prism([circle(3.36, 0, 0, 40), circle(1.85, 0, 0, 6)], 3, 4.3),
      0x26303f,
      1,
      0,
      0,
      x,
      y,
    );
    add('Socket core' + num, prism([circle(3.3, 0, 0, 40)], 11.2, -7), 0x131d29, 0.55, 0, 0, x, y);
  });
  return parts;
}
