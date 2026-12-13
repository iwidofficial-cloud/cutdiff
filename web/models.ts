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
  const name = (which ? 'PV-072' : 'FH-110') + '-' + (side ? 'B' : 'A');
  return validate({ name, format: 'DEMO', parts: (which ? pulley : flange)(!!side) });
}
