import { fmt, plate, type Model } from './view.ts';
import type { Change, Estimate } from '../src/index.ts';
export let ko = !navigator.language || navigator.language.startsWith('ko');
export function setLanguage(useKo: boolean) {
  ko = useKo;
}
export const t = (k: string, en: string) => (ko ? k : en);
export const safe = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
export const money = (n: number) => '₩' + fmt(n, 0);
export const sign = (n: number) => (Math.round(Math.abs(n)) === 0 ? '' : n < 0 ? '−' : '+');
export const trend = (n: number) => (Math.round(Math.abs(n)) === 0 ? '' : n < 0 ? 'neg' : 'pos');
export function describe(change: Change, m: Model) {
  const { kind: k, oldDiameter: a, newDiameter: b, dx, dy } = change;
  const labels = {
    added: t('구멍 추가', 'Opening added'),
    removed: t('구멍 삭제', 'Opening removed'),
    moved: t('위치 이동 추정', 'Likely move'),
    resized: t('지름 변경', 'Diameter'),
    reshaped: t('형상 변경', 'Reshaped'),
    'moved-resized': t('위치·지름 변경 추정', 'Likely move + resize'),
    'moved-reshaped': t('위치·형상 변경 추정', 'Likely move + reshape'),
  };
  const contour = change.b === null ? m.pair[0].contours[change.a!] : m.pair[1].contours[change.b];
  const c = contour.center;
  let detail = 'X ' + fmt(c.x, 3) + ' · Y ' + fmt(c.y, 3);
  if (k.includes('moved') && change.a !== null) {
    const c0 = m.pair[0].contours[change.a].center;
    detail =
      '(' +
      fmt(c0.x, 3) +
      ', ' +
      fmt(c0.y, 3) +
      ') → (' +
      fmt(c0.x + dx, 3) +
      ', ' +
      fmt(c0.y + dy, 3) +
      ')';
  }
  const size =
    a && b && Math.abs(a - b) > 1e-8
      ? 'Ø' + fmt(a, 3) + ' → ' + fmt(b, 3)
      : a || b
        ? 'Ø' + fmt((b ?? a)!, 3)
        : '';
  return { label: labels[k], detail, size };
}
export function rows(estimates: Estimate[]) {
  const [a, b] = estimates;
  const out: [string, string, number, number, number][] = [
    [t('가로', 'Width'), 'mm', a.widthMm, b.widthMm, 3],
    [t('세로', 'Height'), 'mm', a.heightMm, b.heightMm, 3],
    [t('순면적 / 개', 'Area / pc'), 'mm²', a.netAreaMm2, b.netAreaMm2, 2],
    [t('제품 중량', 'Net mass'), 'kg', a.netKg, b.netKg, 3],
    [t('절단 길이', 'Cut length'), 'm', a.cutMetres, b.cutMetres, 3],
    [t('피어싱', 'Pierces'), t('회', 'starts'), a.pierces, b.pierces, 0],
  ];
  if (a.layout && b.layout)
    out.push(
      [t('장당 배치', 'Per sheet'), t('개', 'pcs'), a.layout.capacity, b.layout.capacity, 0],
      [t('발주 수량', 'Sheets'), t('장', 'pcs'), a.layout.sheets, b.layout.sheets, 0],
      [t('발주 중량', 'Stock mass'), 'kg', a.layout.purchasedKg, b.layout.purchasedKg, 3],
      [t('수율', 'Yield'), '%', a.layout.utilization * 100, b.layout.utilization * 100, 2],
    );
  out.push(
    [t('재료비', 'Material'), '₩', a.material, b.material, 0],
    [t('절단비', 'Cutting'), '₩', a.cutting, b.cutting, 0],
    [t('피어싱비', 'Piercing'), '₩', a.piercing, b.piercing, 0],
    [t('준비비', 'Setup'), '₩', a.setup, b.setup, 0],
    [t('개당 비용', 'Unit cost'), '₩', a.perPiece, b.perPiece, 2],
    [t('합계', 'Total'), '₩', a.total, b.total, 0],
  );
  return out;
}
export function table(estimates: Estimate[]) {
  const all = rows(estimates);
  return (
    '<table><thead><tr><th>' +
    t('항목', 'Measure') +
    '</th><th>A</th><th>B</th><th>Δ B − A</th></tr></thead><tbody>' +
    all
      .map(
        ([name, unit, a, b, n], i) =>
          '<tr class="' +
          (i === all.length - 1 ? 'final' : '') +
          '"><td>' +
          name +
          ' <small>' +
          unit +
          '</small></td><td>' +
          fmt(a, n) +
          '</td><td>' +
          fmt(b, n) +
          '</td><td>' +
          fmt(b - a, n, true) +
          (unit === '%' ? ' pp' : '') +
          '</td></tr>',
      )
      .join('') +
    '</tbody></table>'
  );
}
export function summary(estimates: Estimate[], quantity: number) {
  const [a, b] = estimates,
    d = b.total - a.total;
  const percent =
    a.total > 0
      ? '<span class="pct ' + trend(d) + '">' + fmt((100 * d) / a.total, 2, true) + '%</span>'
      : '';
  const metric = (label: string, value: string) =>
    '<div><small>' + label + '</small><strong>' + value + '</strong></div>';
  return (
    '<div class="label">' +
    t('예상 비용 차이', 'Estimated change') +
    '<small>' +
    fmt(quantity, 0) +
    t('개 기준', ' pcs') +
    '</small></div>' +
    '<div class="total"><strong>' +
    sign(d) +
    money(Math.abs(d)) +
    '</strong>' +
    percent +
    '</div>' +
    '<div class="pair"><span>A &nbsp;<b>' +
    money(a.total) +
    '</b></span>→<span>B &nbsp;<b>' +
    money(b.total) +
    '</b></span></div>' +
    '<div class="metrics">' +
    metric(t('제품 중량', 'Net mass'), fmt(b.netKg - a.netKg, 2, true) + ' kg') +
    metric(t('절단 길이', 'Cut length'), fmt(b.cutMetres - a.cutMetres, 2, true) + ' m') +
    metric(t('피어싱', 'Pierces'), fmt(b.pierces - a.pierces, 0, true) + t('회', '')) +
    '</div>'
  );
}
const restriction = () =>
  t(
    '검토용 추정치입니다. 폐곡선당 피어싱 1회, 외접 사각형 기준입니다. 절단 보정·이송·세금·후가공·잔재 회수액은 제외합니다.',
    'Review estimate. One pierce per loop. Rectangular envelopes. No tool offsets, travel, taxes, finishing or scrap credit.',
  );
export function report(m: Model, names: string[]) {
  const revisions = m.pair.map((p, i) => ({
    name: names[i],
    unit: p.unit,
    layers: p.layers,
    excluded: p.otherLayers,
    annotations: p.annotations,
    paperSpace: p.paperSpace,
    estimate: m.estimates![i],
  }));
  const changes = m.diff.changes.map((c) => ({
    ...c,
    from: c.a === null ? null : m.pair[0].contours[c.a].center,
    to: c.b === null ? null : m.pair[1].contours[c.b].center,
  }));
  return {
    tool: 'IWID CutDiff',
    version: '1.2.0',
    currency: 'KRW',
    note: restriction(),
    revisions,
    terms: m.terms,
    comparison: { ...m.diff, changes },
    costDelta: m.estimates![1].total - m.estimates![0].total,
  };
}
export function csv(m: Model, names: string[]) {
  const r = report(m, names),
    q = m.terms!;
  const lines: unknown[][] = [
    ['IWID CutDiff', r.version, 'KRW'],
    ['Revision', 'File', 'Unit', 'Included layers', 'Excluded layers'],
    ...r.revisions.map((v, i) => [
      i ? 'B' : 'A',
      v.name,
      v.unit,
      v.layers.join(' / '),
      v.excluded.join(' / '),
    ]),
    ['Alignment', r.comparison.alignment, 'Tolerance mm', r.comparison.tolerance],
    ['Note', r.note],
    ...Object.entries(q).filter(([k]) => k !== 'sheet'),
    ...Object.entries(q.sheet),
    [],
    ['Metric', 'Unit', 'A', 'B', 'Delta B-A'],
    ...rows(m.estimates!).map(([key, u, a, b]) => [key, u, a, b, b - a]),
    [],
    [
      'Change',
      'A x',
      'A y',
      'B x',
      'B y',
      'Old diameter',
      'New diameter',
      'Aligned dx',
      'Aligned dy',
    ],
    ...r.comparison.changes.map((c) => [
      c.kind,
      c.from?.x,
      c.from?.y,
      c.to?.x,
      c.to?.y,
      c.oldDiameter,
      c.newDiameter,
      c.from && c.to ? c.dx : null,
      c.from && c.to ? c.dy : null,
    ]),
  ];
  return (
    '\uFEFF' +
    lines
      .map((row) =>
        row
          .map((val) => {
            let s = String(val ?? '');
            if (typeof val === 'string' && /^[\s\u0000-\u001f]*[=+\-@]/.test(s)) s = "'" + s;
            return '"' + s.replaceAll('"', '""') + '"';
          })
          .join(','),
      )
      .join('\r\n')
  );
}
export function printReport(m: Model, names: string[]) {
  const q = m.terms!,
    s = q.sheet,
    r = report(m, names);
  return (
    '<h1>IWID / CutDiff &nbsp; ' +
    t('도면 변경 검토서', 'Revision report') +
    '</h1>' +
    r.revisions
      .map(
        (v, i) =>
          '<p>' +
          (i ? 'B' : 'A') +
          ' · ' +
          safe(v.name) +
          ' · ' +
          v.unit +
          ' · ' +
          safe(v.layers.join(', ')) +
          (v.excluded.length
            ? ' · ' + t('제외', 'Excluded') + ' ' + safe(v.excluded.join(', '))
            : '') +
          '</p>',
      )
      .join('') +
    plate(m, 'split', 750, 202, undefined, true) +
    '<p>' +
    [
      fmt(q.quantity, 0) + t('개', ' pcs'),
      q.thickness + ' mm',
      q.density + ' g/cm³',
      '₩' + q.perKg + '/kg',
      '₩' + q.perMetre + '/m',
      '₩' + q.perPierce + '/start',
      '₩' + q.setup + '/lot',
      q.basis,
      s.width + ' × ' + s.height + ' mm',
      t('여백', 'Margin') + ' ' + s.margin,
      t('간격', 'Gap') + ' ' + s.spacing,
      '90° ' + (s.rotate ? 'ON' : 'OFF'),
      m.diff.alignment,
      '±' + m.diff.tolerance + ' mm',
    ].join(' · ') +
    '</p>' +
    '<h2>' +
    t('예상 비용 차이', 'Estimated change') +
    ' &nbsp; ' +
    sign(r.costDelta) +
    money(Math.abs(r.costDelta)) +
    '</h2>' +
    table(m.estimates!) +
    '<h2>' +
    t('변경 내역', 'Changes') +
    ' · ' +
    m.diff.changes.length +
    '</h2><ol>' +
    m.diff.changes
      .map((c) => {
        const d = describe(c, m);
        return '<li>' + [d.label, d.size, d.detail].join(' &nbsp; ') + ' mm</li>';
      })
      .join('') +
    '</ol><p>' +
    restriction() +
    '</p><p>' +
    safe(document.getElementById('notice')?.textContent ?? '') +
    '</p>'
  );
}
