import type { Part } from './geometry.ts';
import { requireThat } from './dxf.ts';

export interface Stock {
  width: number;
  height: number;
  margin: number;
  spacing: number;
  rotate: boolean;
}
export interface Terms {
  quantity: number;
  thickness: number;
  density: number;
  perKg: number;
  perMetre: number;
  perPierce: number;
  setup: number;
  basis: 'net' | 'sheet';
  sheet: Stock;
}
export interface Layout {
  vertical: boolean;
  capacity: number;
  sheets: number;
  utilization: number;
  purchasedKg: number;
  rows: { turned: boolean; perRow: number; count: number }[];
}
export interface Estimate {
  netAreaMm2: number;
  widthMm: number;
  heightMm: number;
  netKg: number;
  unitKg: number;
  cutMetres: number;
  pierces: number;
  material: number;
  cutting: number;
  piercing: number;
  setup: number;
  total: number;
  perPiece: number;
  layout: Layout | null;
}
export const demoTerms: Terms = {
  quantity: 1000,
  thickness: 3,
  density: 7.85,
  perKg: 1250,
  perMetre: 1000,
  perPierce: 50,
  setup: 30000,
  basis: 'sheet',
  sheet: { width: 1219, height: 2438, margin: 10, spacing: 3, rotate: true },
};
export const alloys = [
  ['Carbon steel', 7.85],
  ['SUS 304', 7.93],
  ['SUS 316', 8],
  ['Aluminium', 2.7],
  ['Copper', 8.96],
  ['Brass', 8.5],
  ['Titanium', 4.51],
] as const;
function between(n: number, lo: number, hi: number, field: string) {
  requireThat(Number.isFinite(n) && n >= lo && n <= hi, 'Invalid ' + field);
}

/** A deterministic strip plan. Mix rotated and straight rows and try both feed axes. */
export function planStock(p: Part, terms: Terms): Layout | null {
  const { width: w, height: h, margin, spacing: g, rotate } = terms.sheet;
  between(w, 1, 100000, 'sheet width');
  between(h, 1, 100000, 'sheet height');
  between(margin, 0, Math.min(w, h) / 2, 'margin');
  between(g, 0, 1000, 'spacing');
  requireThat(typeof rotate === 'boolean', 'Invalid rotation mode');
  const fit = (distance: number, size: number) =>
    Math.max(0, Math.floor((distance + g + 1e-8) / (size + g)));
  let best: Layout | null = null;
  for (const vertical of [false, true]) {
    const W = (vertical ? h : w) - 2 * margin,
      H = (vertical ? w : h) - 2 * margin;
    const pw = vertical ? p.height : p.width,
      ph = vertical ? p.width : p.height;
    const cols = fit(W, pw),
      rcols = fit(W, ph);
    const maxRows = cols ? fit(H, ph) : 0;
    requireThat(maxRows <= 100000, 'Sheet too large for this part');
    for (let straight = maxRows; straight >= 0; straight--) {
      const turned = rotate && rcols ? fit(H - straight * (ph + g), pw) : 0;
      const capacity = straight * cols + turned * rcols;
      if (!capacity || (best && capacity <= best.capacity)) continue;
      const sheets = Math.ceil(terms.quantity / capacity);
      best = {
        vertical,
        capacity,
        sheets,
        purchasedKg: (w * h * terms.thickness * terms.density * sheets) / 1e6,
        utilization: (p.area * terms.quantity) / (sheets * w * h),
        rows: [
          { turned: false, perRow: cols, count: straight },
          { turned: true, perRow: rcols, count: turned },
        ].filter((row) => row.count > 0),
      };
    }
  }
  return best;
}

export function estimate(p: Part, terms: Terms): Estimate {
  const {
    quantity: n,
    thickness: t,
    density: rho,
    perKg,
    perMetre,
    perPierce,
    setup,
    basis,
  } = terms;
  requireThat(Number.isInteger(n), 'Quantity must be an integer');
  between(n, 1, 1000000, 'quantity');
  between(t, 0.001, 1000, 'thickness');
  between(rho, 0.01, 30, 'density');
  for (const x of [perKg, perMetre, perPierce, setup]) between(x, 0, 1e10, 'rate');
  requireThat(basis === 'sheet' || basis === 'net', 'Invalid material basis');
  const unitKg = (p.area * t * rho) / 1e6,
    netKg = unitKg * n,
    cutMetres = (p.length * n) / 1000;
  const pierces = p.contours.length * n,
    layout = planStock(p, terms);
  if (basis === 'sheet') requireThat(layout, 'Part does not fit the stock sheet');
  const material = (basis === 'sheet' ? layout!.purchasedKg : netKg) * perKg;
  const cutting = cutMetres * perMetre,
    piercing = pierces * perPierce;
  const total = material + cutting + piercing + setup;
  requireThat(
    Number.isFinite(total) && total < Number.MAX_SAFE_INTEGER,
    'Total exceeds precision limit',
  );
  return {
    netAreaMm2: p.area,
    widthMm: p.width,
    heightMm: p.height,
    unitKg,
    netKg,
    cutMetres,
    pierces,
    material,
    cutting,
    piercing,
    setup,
    total,
    perPiece: total / n,
    layout,
  };
}
