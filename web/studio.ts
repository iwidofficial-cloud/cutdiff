import { Vector3 } from 'three';
import { measure, readDXF } from '../src/index.ts';
import { extensions, openModel, deviation } from './import3d.ts';
import {
  analyze,
  exportMesh,
  fromPart,
  metals,
  scaled,
  section,
  sectionDXF,
  type Axis,
  type Item3,
} from './mesh.ts';
import { specimen } from './models.ts';
import { drawingDXF } from './projection.ts';
import { createBoard, reviewPNG } from './board.ts';
import { createEditor } from './editor.ts';
import { sheetSVG, openingCSV } from './draft.ts';
import { createStage, type Display, type Pick } from './scene.ts';
import { demos } from './examples.ts';
import { ko, safe, t } from './report.ts';
import { fmt } from './view.ts';
import { bandStats, type Field } from './spatial.ts';
import { provenance, recover, recoverable, sampleSheet } from './recover.ts';

const el = (s: string) => document.getElementById(s)!;
const btn = (s: string) => el(s) as HTMLButtonElement;
const sel = (s: string) => el(s) as HTMLSelectElement;
const inp = (s: string) => el(s) as HTMLInputElement;
const all = (s: string) => document.querySelectorAll<HTMLButtonElement>(s);
const on = (s: string, fn: () => void) => {
  el(s).onclick = fn;
};
const show = (s: string, yes: boolean) => {
  el(s).hidden = !yes;
};
const set = (s: string, value: string) => {
  el(s).textContent = value;
};
const pressed = (b: HTMLElement, v: boolean) => b.setAttribute('aria-pressed', String(v));
const label = (i: number) => (i ? 'B' : 'A');
const dimensions = ['x3', 'y3', 'z3'].map(inp);
const stage = el('viewport3');
const state: Display = {
  layout: 'drawing',
  style: 'metal',
  finish: 0.3,
  metal: null,
  explode: 0,
  cut: null,
  fraction: 0.5,
  center: true,
  isolate: -1,
  focus: -1,
  active: 0,
  measure: false,
  snap: false,
  tolerance: 3,
};
let view: ReturnType<typeof createStage> | undefined;
let board: ReturnType<typeof createBoard> | undefined;
let editor: ReturnType<typeof createEditor> | undefined;
let animation = 0;
let threshold = 0.1;
function stopDrive() {
  if (!animation) return;
  cancelAnimationFrame(animation);
  animation = 0;
  view?.drive(null);
  pressed(btn('mechanism'), false);
  set('mechanism', t('기어 구동', 'Run gears'));
}
function play() {
  if (animation) {
    stopDrive();
    return;
  }
  if (!view || !items.every((item) => item.parts.some((p) => p.motion))) return;
  state.isolate = state.focus = -1;
  state.measure = false;
  state.cut = null;
  sel('section3').value = 'off';
  clearMarks();
  resetSpread();
  style('metal');
  const start = performance.now();
  function draw(time: number) {
    if (!animation) return;
    view?.drive((time - start) * 0.00023);
    animation = requestAnimationFrame(draw);
  }
  pressed(btn('mechanism'), true);
  set('mechanism', t('구동 종료', 'Stop motion'));
  animation = requestAnimationFrame(draw);
}
let original: Item3[] = [],
  items: Item3[] = [],
  stats: ReturnType<typeof analyze>[] = [];
let fields: Field[] | undefined,
  comparison: AbortController | undefined,
  loading: AbortController | undefined;
let example = true,
  marks: Pick[] = [],
  problem = '',
  density = 7.93,
  active = true;
export const inStudio = () => active;
const dims = (d: number[]) => d.map((v) => fmt(v, 3)).join(' × ') + ' mm';
const mass = (v: number | null) => (v === null ? null : (v * density) / 1000);
function warn(text = '') {
  problem = text;
  set('alert3', text);
}
function resetField() {
  comparison?.abort();
  comparison = undefined;
  fields = undefined;
  if (state.style === 'delta') state.style = 'metal';
  view?.paint();
}
function clearMarks() {
  marks = [];
  view?.mark([]);
  readout();
}
function readout() {
  const a = marks[0],
    b = marks[1];
  show('readout3', state.measure);
  pressed(el('measure3'), state.measure);
  stage.classList.toggle('picking', state.measure);
  if (!a || !b) {
    set(
      'distance3',
      a
        ? t('같은 모델에서 두 번째 점을 선택하세요.', 'Pick another point on the same model.')
        : t('표면의 첫 점을 선택하세요.', 'Pick a point on the surface.'),
    );
    return;
  }
  const d = b.point.clone().sub(a.point);
  set(
    'distance3',
    label(a.side) +
      ' · ' +
      fmt(d.length(), 3) +
      ' mm   /   ΔXYZ ' +
      d
        .toArray()
        .map((v) => fmt(v, 3, true))
        .join(' · '),
  );
}
function pick(p: Pick) {
  stopDrive();
  if (state.measure) {
    if (marks.length === 2 || marks[0]?.side !== p.side) marks = [];
    marks.push(p);
    view?.mark(marks);
    readout();
    return;
  }
  state.focus =
    state.active === p.side && state.focus === p.index && state.isolate < 0 ? -1 : p.index;
  state.active = p.side;
  updatePart();
  view?.refresh();
}
export function workspace(three: boolean) {
  active = three;
  show('studio3', three);
  show('drawing2', !three);
  document.body.classList.toggle('review3', three);
  pressed(el('go3'), three);
  pressed(el('go2'), !three);
  if (three) {
    if (!view) {
      try {
        view = createStage(stage, state, pick);
      } catch {
        set('viewport3', t('WebGL 2가 필요합니다.', 'WebGL 2 is required.'));
      }
    }
    if (!items.length) sample(3);
    else {
      sync();
      view?.render();
    }
  } else stopDrive();
}
function sample(n: number) {
  const pair =
    n === 2
      ? demos[0].files.map((file, i) =>
          fromPart(measure(readDXF(file)), 3, 'PL-168-' + label(i) + '.dxf'),
        )
      : [specimen(n, 0), specimen(n, 1)];
  installModels(pair, String(n));
}
export function installModels(pair: Item3[], demo = 'local') {
  loading?.abort();
  loading = undefined;
  example = demo !== 'local';
  sel('spec3').value = demo;
  original = pair.slice();
  warn();
  replace(pair);
}
function replace(pair: Item3[]) {
  editor?.reset();
  stopDrive();
  resetField();
  items = pair;
  stats = pair.map(analyze);
  state.layout = 'drawing';
  state.split = 0.5;
  state.active = 0;
  state.focus = state.isolate = -1;
  state.explode = 0;
  state.cut = null;
  state.fraction = 0.5;
  state.measure = false;
  inp('spread3').value = '0';
  sel('section3').value = 'off';
  inp('plane3').value = '500';
  clearMarks();
  view?.load(pair);
  view?.input.fit();
  sync();
}
async function read(files: File[], slot: number) {
  if (!files.length) return;
  stopDrive();
  if (files.length > 2) {
    warn(t('파일을 한 번에 두 개까지 선택하세요.', 'Select one or two files.'));
    return;
  }
  loading?.abort();
  const token = (loading = new AbortController());
  warn(t('기기에서 형상을 읽고 있습니다…', 'Reading geometry locally…'));
  sync();
  try {
    const result: Item3[] = [];
    for (const f of files) {
      const model = recoverable.test(f.name)
        ? await recover(f, token.signal)
        : await openModel(f, token.signal);
      if (token.signal.aborted) return;
      if (!model) {
        warn();
        return;
      }
      result.push(model);
    }
    if (files.length === 1 && !example) {
      const pair = items.slice();
      pair[slot] = result[0];
      original[slot] = result[0];
      warn();
      replace(pair);
      if (slot === 1) {
        selectBody(1, -1);
        view?.input.fit();
      }
    } else installModels(result);
    if (result.some((p) => p.format === 'DXF'))
      warn(
        t(
          'DXF는 3 mm로 돌출했습니다. 여러 레이어 선택과 두께 설정은 DWG·DXF 원가에서 조정하세요.',
          'DXF uses 3 mm. Use DWG/DXF costs to choose layers and thickness.',
        ),
      );
  } catch (e) {
    if (token.signal.aborted) return;
    warn(
      t(
        '파일을 열지 못했습니다. 이전 모델을 유지합니다. ',
        'Import failed. Previous model retained. ',
      ) + (e instanceof Error ? e.message.slice(0, 130) : ''),
    );
  } finally {
    if (loading === token) {
      loading = undefined;
      sync();
    }
  }
}
function summary3() {
  const names = [t('가로 X', 'Width X'), t('세로 Y', 'Depth Y'), t('높이 Z', 'Height Z')];
  const row = (name: string, get: (s: (typeof stats)[number]) => number | null, d = 2) =>
    '<tr><td>' +
    name +
    '</td>' +
    [0, 1]
      .map((i) => {
        const n = stats[i] ? get(stats[i]) : null;
        return '<td>' + (n === null ? '—' : fmt(n, d)) + '</td>';
      })
      .join('') +
    '</tr>';
  const a = mass(stats[0].volume),
    b = stats[1] ? mass(stats[1].volume) : null;
  const comparison = a !== null && b !== null;
  const value = comparison ? b - a : a;
  el('metric3').innerHTML =
    `<div><span>${comparison ? t('중량 변화', 'Mass change') + ' · B − A' : t('기준 중량', 'Original mass')}</span><strong>${value === null ? '—' : fmt(value, 3, comparison)} <small>g</small></strong></div>${comparison && a > 0 ? `<b class="${b > a ? 'up' : ''}">${fmt(((b - a) / a) * 100, 2, true)}%</b>` : ''}`;
  el('numbers3').innerHTML =
    '<table><thead><tr><th>mm</th><th>A</th><th>B</th></tr></thead><tbody>' +
    names.map((s, i) => row(s, (q) => q.dims[i], 3)).join('') +
    row(t('체적', 'Volume') + ' · cm³', (q) => (q.volume === null ? null : q.volume / 1000), 3) +
    row(t('면적', 'Area') + ' · cm²', (q) => q.area / 100) +
    row(t('중량', 'Mass') + ' · g', (q) => mass(q.volume), 3) +
    row(t('부품 수', 'Parts'), (q) => q.parts, 0) +
    row(t('삼각형', 'Triangles'), (q) => q.count, 0) +
    '</tbody></table>' +
    (a !== null && b !== null
      ? '<div class="diff3">' +
        t('중량 변화', 'Mass change') +
        ' · B − A <b>' +
        fmt(b - a, 3, true) +
        ' g</b></div>'
      : '');
  set(
    'warning3',
    stats
      .map((s, i) =>
        s.volume === null
          ? label(i) +
            ' · ' +
            t('메시 확인 필요. 경계·방향 오류 ', 'Check mesh. Edge errors ') +
            s.badEdges +
            t('개, 퇴화면 ', ', degenerate faces ') +
            s.invalid +
            t('개. 체적과 중량은 보류합니다.', '. Volume and mass withheld.')
          : '',
      )
      .filter(Boolean)
      .join(' '),
  );
}
function updatePart() {
  board?.(
    items,
    state,
    original,
    view && state.cut !== null ? view.slice(state.active) : undefined,
  );
  if (state.layout === 'drawing') editor?.refresh();
  for (const b of all('[data-revision]')) {
    const i = +b.dataset.revision!;
    b.disabled = !items[i];
    pressed(b, state.active === i);
    el(i ? 'openB' : 'openA').classList.toggle(
      'current3',
      state.layout === 'drawing' && state.active === i,
    );
  }
  for (const b of all('[data-side3]')) {
    const i = +b.dataset.side3!;
    pressed(b, i === state.active);
    b.disabled = !items[i];
  }
  const data = items[state.active],
    s = stats[state.active];
  const body = sel('body3');
  body.replaceChildren(new Option(t('전체 부품', 'Entire model') + ' · ' + s.parts, '-1'));
  data.parts.forEach((v, i) =>
    body.add(new Option(String(i + 1).padStart(2, '0') + '  ' + v.name.slice(0, 100), String(i))),
  );
  body.value = String(state.focus);
  btn('solo3').disabled = state.focus < 0;
  pressed(btn('solo3'), state.isolate >= 0);
  set('solo3', state.isolate < 0 ? t('단독 보기', 'Isolate') : t('전체 보기', 'Show all'));
  const part = state.focus < 0 ? s : analyze({ ...data, parts: [data.parts[state.focus]] });
  set(
    'part3',
    dims(part.dims) + ' · ' + (part.volume === null ? '—' : fmt(mass(part.volume)!, 3) + ' g'),
  );
  set('edit3', label(state.active));
  el('edit3').classList.toggle('b3', !!state.active);
  dimensions.forEach((e, i) => {
    e.disabled = s.dims[i] === 0;
    e.value = Number(s.dims[i].toPrecision(7)).toString();
  });
}
function progress3() {
  const run = btn('compute3');
  run.disabled = items.length < 2 || !!loading;
  run.textContent = comparison
    ? t('계산 중 · 취소', 'Calculating · Cancel')
    : fields
      ? state.style === 'delta'
        ? t('실물로 돌아가기', 'Back to surface')
        : t('편차 지도 보기', 'Show deviation')
      : t('양방향 편차 계산', 'Compare both surfaces');
  el('deviation3').innerHTML = fields
    ? fields
        .map(
          ({ max, rms }, i) =>
            '<div><b>' +
            (i ? 'B → A' : 'A → B') +
            '</b><span>MAX ' +
            fmt(max, 4) +
            ' mm</span><span>RMS ' +
            fmt(rms, 4) +
            '</span></div>',
        )
        .join('')
    : '';
  show('heat3', state.style === 'delta' && !!fields);
  show('distribution', !!fields);
  el('bandBars').innerHTML = (fields ?? [])
    .map((f, i) => {
      const r = bandStats(f, threshold);
      return `<div class="bandRow"><b>${i ? 'B → A' : 'A → B'}</b><span>P95 ${fmt(r.p95, 4)} mm</span></div>
    <div class="bandBar">${r.bins.map((n) => `<i style="width:${(100 * n) / f.samples}%"></i>`).join('')}</div>
    <div class="bandRow"><span>${t('기준 이내 ', 'Within ')}${fmt(r.withinPercent, 2)}%</span><span>${t('초과 ', 'Over ')}${fmt(r.exceeded, 0)} / ${fmt(f.samples, 0)}</span></div>`;
    })
    .join('');
  set('saturation3', '≥ ' + fmt(state.tolerance, 4) + ' mm');
}
function tools() {
  for (const b of all('[data-layout]')) {
    pressed(b, b.dataset.layout === state.layout && state.isolate < 0);
    b.disabled = items.length === 1 && !['a', 'drawing'].includes(b.dataset.layout!);
  }
  show('mechanism', !!view && items.every((item) => item.parts.some((p) => p.motion)));
  pressed(btn('extent3'), !!state.dimensions);
  btn('extent3').disabled = state.layout === 'wipe' || state.explode > 0;
  for (const b of all('[data-style]')) {
    pressed(b, b.dataset.style === state.style);
    b.disabled = b.dataset.style === 'delta' && (items.length < 2 || !!loading);
  }
  stage.classList.toggle('single', state.layout !== 'pair' || state.isolate >= 0);
  inp('spread3').disabled =
    state.isolate >= 0 ||
    state.cut !== null ||
    state.measure ||
    state.style === 'delta' ||
    items.every((p) => p.parts.length <= 1);
  inp('plane3').disabled = state.cut === null;
  set('amount3', fmt(state.explode * 100, 0) + '%');
  set('level3', state.cut === null ? '—' : fmt(view?.level(state.cut) ?? 0, 2) + ' mm');
  updatePart();
  progress3();
  readout();
}
export function sync() {
  if (!items.length) return;
  set('a3', items[0].name);
  set('b3', items[1]?.name ?? t('두 번째 파일 선택', 'Add revision'));
  for (const [i, id] of ['openA', 'openB'].entries()) el(id).title = items[i]?.name ?? extensions;
  btn('swap3').disabled = items.length < 2 || !!loading;
  if (active) btn('export').disabled = !items.length || !!loading;
  const alloy = sel('alloy3'),
    value = alloy.value || '-1';
  alloy.replaceChildren(new Option(t('기본 색상', 'Original') + ' · 7.93', '-1'));
  metals.forEach((a, i) => alloy.add(new Option(a[ko ? 0 : 1] + ' · ' + a[2], String(i))));
  alloy.value = value;
  if (!view)
    warn(
      t(
        'WebGL 2를 사용할 수 없습니다. 수치 계산과 모델 내보내기는 가능합니다.',
        'WebGL 2 unavailable. Metrics and mesh export remain available.',
      ),
    );
  set('alert3', problem);
  const details = items
    .map((item, i) =>
      item.reconstruction ? label(i) + ' · ' + provenance(item.reconstruction) : '',
    )
    .filter(Boolean);
  show('origin3', !!details.length);
  set('origin3', details.join('   /   '));
  summary3();
  tools();
}
function resetSpread() {
  state.explode = 0;
  inp('spread3').value = '0';
}
function displayField() {
  state.style = 'delta';
  resetSpread();
  state.isolate = -1;
  state.layout = 'pair';
  view?.paint(fields);
  tools();
}
async function compare3() {
  if (items.length !== 2) return;
  if (comparison) {
    resetField();
    tools();
    return;
  }
  if (fields) {
    if (state.style === 'delta') style('metal');
    else displayField();
    return;
  }
  const token = (comparison = new AbortController());
  progress3();
  warn();
  try {
    const result = await deviation(items, state.center, token.signal);
    if (token.signal.aborted) return;
    fields = result;
    displayField();
  } catch (e) {
    if (!token.signal.aborted)
      warn(t('편차 계산 실패 · ', 'Comparison failed · ') + (e instanceof Error ? e.message : ''));
  } finally {
    if (comparison === token) {
      comparison = undefined;
      progress3();
    }
  }
}
function style(s: string) {
  if (s === 'delta') {
    void compare3();
    return;
  }
  if (comparison) resetField();
  state.style = s;
  tools();
  view?.refresh();
}
function selectBody(side: number, index: number) {
  state.active = side;
  state.focus = index;
  if (state.isolate >= 0) state.isolate = index;
  if (['a', 'b'].includes(state.layout)) state.layout = side ? 'b' : 'a';
  clearMarks();
  tools();
  view?.refresh();
}
function expanded(v: boolean) {
  el('frame3').classList.toggle('wide', v);
  pressed(el('wide3'), v);
  if (v) stage.focus({ preventScroll: true });
  else btn('wide3').focus({ preventScroll: true });
}
function edit(reset: boolean) {
  const i = state.active,
    base = stats[i].dims;
  try {
    const scale = dimensions.map((d, k) => (base[k] ? d.valueAsNumber / base[k] : 1));
    const model = reset ? original[i] : scaled(items[i], new Vector3(...scale));
    editor?.save(items[i]);
    resetField();
    clearMarks();
    items[i] = model;
    stats[i] = analyze(model);
    state.isolate = state.focus = -1;
    view?.load(items);
    view?.input.fit();
    warn();
    sync();
  } catch {
    warn(t('치수 범위를 확인하세요.', 'Check dimension limits.'));
  }
}
export function initStudio() {
  board = createBoard(save, (id) => {
    stopDrive();
    selectBody(state.active, id === state.focus ? -1 : id);
  });
  editor = createEditor(
    state,
    () => ({ model: items[state.active], stats: stats[state.active] }),
    ({ model, stats: next }) => {
      stopDrive();
      if (fields || comparison) resetField();
      if (marks.length) clearMarks();
      const side = state.active;
      if (state.isolate >= 0) state.isolate = state.focus = -1;
      view?.replaceSide(side, model);
      items[side] = model;
      stats[side] = next;
      warn();
      sync();
    },
    (f) => view?.previewScale(state.active, f),
  );
  on('skin3', () => {
    pressed(btn('skin3'), document.body.classList.toggle('light3'));
  });
  on('extent3', () => {
    state.dimensions = !state.dimensions;
    tools();
    view?.render();
  });
  for (const b of all('[data-revision]'))
    b.onclick = () => {
      state.isolate = -1;
      selectBody(+b.dataset.revision!, -1);
      view?.input.fit();
    };
  on('mechanism', play);
  for (const action of ['click', 'input', 'change'])
    document.addEventListener(
      action,
      (e) => {
        if (
          animation &&
          e.target instanceof Element &&
          !e.target.closest('#mechanism,#viewport3,[data-view],#fit3,#minus3,#plus3,#wide3')
        )
          stopDrive();
      },
      true,
    );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopDrive();
  });
  const file = inp('restoreInput');
  on('startRestore', () => file.click());
  file.onchange = () => {
    void read([...(file.files ?? [])], example || items.length === 2 ? 0 : 1);
    file.value = '';
  };
  on('tryRestore', () => void read([sampleSheet()], example || items.length === 2 ? 0 : 1));
  for (const i of [0, 1]) {
    const e = el('open' + label(i)),
      f = inp('input' + label(i));
    f.accept = extensions + ',' + file.accept;
    e.onclick = () => f.click();
    f.onchange = () => {
      void read([...(f.files ?? [])], i);
      f.value = '';
    };
    e.ondragover = (evt) => {
      evt.preventDefault();
      e.classList.add('drag');
    };
    e.ondragleave = () => e.classList.remove('drag');
    e.ondrop = (evt) => {
      evt.preventDefault();
      e.classList.remove('drag');
      void read([...(evt.dataTransfer?.files ?? [])], i);
    };
  }
  stage.ondrop = (e) => {
    e.preventDefault();
    void read([...(e.dataTransfer?.files ?? [])], example || items.length === 2 ? 0 : 1);
  };
  on('swap3', () => {
    original.reverse();
    replace(items.slice().reverse());
  });
  sel('spec3').onchange = () => sample(+sel('spec3').value);
  sel('registration3').onchange = () => {
    state.center = sel('registration3').value === 'center';
    resetField();
    clearMarks();
    view?.refresh();
    view?.input.fit();
    tools();
  };
  for (const b of all('[data-style]')) b.onclick = () => style(b.dataset.style!);
  for (const b of all('[data-layout]'))
    b.onclick = () => {
      state.isolate = -1;
      state.layout = b.dataset.layout!;
      if (['a', 'b'].includes(state.layout)) state.active = state.layout === 'a' ? 0 : 1;
      state.focus = -1;
      clearMarks();
      tools();
      view?.refresh();
      view?.input.fit();
    };
  for (const b of all('[data-view]')) b.onclick = () => view?.input.fit(b.dataset.view);
  for (const b of all('[data-side3]')) b.onclick = () => selectBody(+b.dataset.side3!, -1);
  sel('body3').onchange = () => selectBody(state.active, +sel('body3').value);
  on('solo3', () => {
    state.isolate = state.isolate === -1 ? state.focus : -1;
    clearMarks();
    tools();
    view?.refresh();
    view?.input.fit();
  });
  sel('alloy3').onchange = () => {
    const m = metals[+sel('alloy3').value];
    density = m?.[2] ?? 7.93;
    state.metal = m?.[3] ?? null;
    sync();
    view?.refresh();
  };
  sel('finish3').onchange = () => {
    state.finish = +sel('finish3').value;
    view?.refresh();
  };
  inp('spread3').oninput = () => {
    state.explode = inp('spread3').valueAsNumber / 100;
    btn('extent3').disabled = state.layout === 'wipe' || state.explode > 0;
    set('amount3', inp('spread3').value + '%');
    view?.refresh();
  };
  function plane() {
    const s = sel('section3').value;
    state.cut = s === 'off' ? null : (+s as Axis);
    state.fraction = +inp('plane3').value / 1000;
    resetSpread();
    clearMarks();
    view?.refresh();
    tools();
  }
  sel('section3').onchange = plane;
  inp('plane3').oninput = plane;
  on('compute3', () => void compare3());
  inp('band3').onchange = () => {
    const v = inp('band3').valueAsNumber;
    if (Number.isFinite(v) && v >= 0.0001) threshold = v;
    inp('band3').value = String(threshold);
    progress3();
  };
  inp('range3').onchange = () => {
    const v = inp('range3').valueAsNumber;
    if (Number.isFinite(v) && v >= 0.0001) state.tolerance = v;
    inp('range3').value = String(state.tolerance);
    if (fields) view?.paint(fields);
    progress3();
  };
  on('wide3', () => expanded(!el('frame3').classList.contains('wide')));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el('frame3').classList.contains('wide')) expanded(false);
  });
  on('minus3', () => view?.input.magnify(0.8));
  on('plus3', () => view?.input.magnify(1.25));
  on('fit3', () => view?.input.fit());
  on('measure3', () => {
    state.measure = !state.measure;
    if (state.measure) resetSpread();
    clearMarks();
    tools();
    view?.refresh();
  });
  on('clear3', clearMarks);
  inp('snap3').onchange = () => {
    state.snap = inp('snap3').checked;
    clearMarks();
  };
  dimensions.forEach(
    (d, i) =>
      (d.oninput = () => {
        if (!inp('lock3').checked || !d.validity.valid) return;
        const size = stats[state.active].dims,
          r = d.valueAsNumber / size[i];
        dimensions.forEach((v, k) => {
          if (k !== i && size[k]) v.value = String(+(r * size[k]).toPrecision(10));
        });
      }),
  );
  el('dimensions3').onsubmit = (e) => {
    e.preventDefault();
    edit(false);
  };
  on('reset3', () => edit(true));
  on('licenses3', () => btn('licenses').click());
  window.addEventListener('beforeprint', () => {
    editor?.finish(false);
    if (active) print3();
  });
  workspace(true);
}
function report3() {
  return {
    tool: 'IWID CutDiff',
    version: '1.2.0',
    units: 'mm',
    densityGcm3: density,
    registration: state.center ? 'bounds center' : 'origin',
    models: items.map((m, i) => ({
      name: m.name,
      format: m.format,
      reconstruction: m.reconstruction,
      sourceDimensionsMm: m !== original[i] ? analyze(original[i]).dims : undefined,
      currentPlate: m.openings
        ? {
            thicknessMm: stats[i].dims[2],
            throughCuts: m.openings.filter((h) => !h.depth).length,
            pockets: m.openings.filter((h) => h.depth).length,
          }
        : undefined,
      openingsFromLowerLeftMm: m.openings,
      ...stats[i],
      massG: mass(stats[i].volume),
    })),
    deviation: fields?.map(({ max, rms, peak, nearest, samples }, i) => ({
      distribution: bandStats(fields![i], threshold),
      direction: i ? 'B→A' : 'A→B',
      sampledMaxMm: max,
      rmsMm: rms,
      peak,
      nearest,
      samples,
    })),
    points: marks.map((p) => ({
      revision: label(p.side),
      component: p.index + 1,
      xyz: p.point.toArray(),
    })),
    distanceMm: marks.length === 2 ? marks[0].point.distanceTo(marks[1].point) : null,
    section:
      state.cut !== null && view
        ? { axis: 'XYZ'[state.cut], localLevels: items.map((_, i) => view!.slice(i)) }
        : null,
  };
}
function print3() {
  stopDrive();
  const r = report3();
  const drawing = state.layout === 'drawing' ? el('draftContent').querySelector('svg') : null;
  el('paper3').innerHTML =
    '<h1>IWID / CutDiff 1.2.0 · ' +
    t('3D 형상 검토서', '3D inspection') +
    '</h1>' +
    items
      .map(
        (v, i) =>
          '<p>' +
          label(i) +
          ' · ' +
          safe(v.name) +
          (v.reconstruction ? ' · ' + safe(provenance(v.reconstruction)) : '') +
          '</p>',
      )
      .join('') +
    '<p>' +
    r.densityGcm3 +
    ' g/cm³ · ' +
    r.registration +
    ' · ' +
    state.style +
    (state.style === 'delta' ? ' · 0 – ' + state.tolerance + ' mm' : '') +
    '</p>' +
    (view
      ? '<div class="printPair">' +
        (drawing?.outerHTML ?? '') +
        '<img alt="3D" src="' +
        view.capture() +
        '"></div>'
      : '') +
    el('numbers3').innerHTML +
    '<p>' +
    safe(el('warning3').textContent ?? '') +
    '</p>' +
    el('deviation3').innerHTML +
    (fields
      ? '<p>' + t('검토 기준 ', 'Threshold ') + threshold + ' mm</p>' + el('bandBars').innerHTML
      : '') +
    (r.distanceMm === null ? '' : '<p>' + safe(el('distance3').textContent ?? '') + '</p>') +
    '<p>' +
    t(
      '메시 기반 추정치입니다. 원도면과 검토하세요. 편차는 삼각형의 세 꼭짓점과 중심에서 측정한 표본값입니다.',
      'Review mesh estimates against the source. Deviation samples use triangle vertices and centroids.',
    ) +
    '</p>';
}
function save(name: string, data: BlobPart, mime: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
export function tools3(action: 'help' | 'export') {
  editor?.finish(false);
  const modal = el('modal') as HTMLDialogElement,
    body = el('body');
  body.replaceChildren();
  const p = (s: string) => {
    const text = document.createElement('p');
    text.textContent = s;
    body.append(text);
    return text;
  };
  const button = (text: string, fn: () => unknown, target = body) => {
    const b = document.createElement('button');
    b.className = 'dl';
    b.textContent = text;
    b.onclick = async () => {
      b.disabled = true;
      try {
        await fn();
      } catch (e) {
        p(
          t('저장 실패 · ', 'Save failed · ') + (e instanceof Error ? e.message : ''),
        ).scrollIntoView({ block: 'nearest' });
      } finally {
        b.disabled = false;
      }
    };
    target.append(b);
  };
  if (action === 'help') {
    set('dialogTitle', t('3D 검사실 사용법', 'Using 3D Studio'));
    p(
      t(
        '치수 숫자나 아래 X·Y·Z를 눌러 mm 값을 입력하면 선택한 버전의 3D가 바뀝니다. Enter는 확정, Esc는 취소, ↶와 ↷는 실행 취소와 다시 실행입니다. 체인 버튼은 모든 축의 비율을 유지합니다. 판재는 기본적으로 구멍을 고정하고 외곽만 바꿉니다. H 번호를 골라 구멍 중심과 원 지름, 홈 깊이를 조절하세요. 깊이 0은 관통입니다.',
        'Click a drawing dimension or X, Y, Z below it to edit the selected model in mm. Enter commits, Esc cancels. Use ↶ and ↷ to undo and redo. Link scales all axes proportionally. Plates keep openings fixed by default. Choose an H number to edit its centre, circular diameter and depth. Zero depth means through.',
      ),
    );
    p(
      t(
        '왼쪽 도면과 오른쪽 입체는 같은 모델입니다. 기준 A와 변경 B로 전환하세요. 왼쪽에서 투영 방향과 숨은선을 바꾸고 도면을 끌거나 확대할 수 있습니다. 3면도 SVG는 외곽 치수를 담은 검토용 도면입니다. PDF와 사진은 입력 도면에서 다시 볼 수 있습니다.',
        'Drawing + 3D links both panes to the selected revision. Switch A/B, change projections, pan, zoom and toggle hidden edges. The SVG sheet includes overall dimensions. Choose Source to revisit a PDF page or photo.',
      ),
    );
    p(
      t(
        '밀어서 비교에서는 중앙 경계선을 드래그하거나 방향키로 옮기세요. PG-140 기어 구동은 고정 링과 4:1 감속을 보여 주는 가상 예제입니다. 측정과 저장은 정지한 기준 위치에서 이루어집니다.',
        'In Wipe, drag the divider or use its arrow keys. Run gears illustrates a fixed ring and 4:1 reduction in PG-140. Measurement and export use the stationary reference position.',
      ),
    );
    p(
      t(
        'PDF·JPG·PNG·WebP에서 닫힌 외곽선과 관통부를 찾아 판재 또는 가로축 대칭 부품으로 복원합니다. PDF·사진은 최대 32 MiB입니다. 사진은 두 점의 길이로 보정하고 두께를 확인하세요. 이미지 속 글자를 자동으로 읽지 않습니다.',
        'Recover a plate or symmetric shaft from a closed outline in PDF, JPEG, PNG or WebP up to 32 MiB. Calibrate a known length on photos and verify thickness. Image text is not read.',
      ),
    );
    p(
      t(
        'DWG는 모델 공간의 평면 절단선과 3DFACE, 삼각형·사각형 메시를 읽습니다. 3D 솔리드는 STEP 또는 IGES를 사용하세요. DWG는 3D 검사실 24 MiB, 원가 비교 8 MiB까지 열 수 있습니다.',
        'DWG reads planar cuts, 3DFACE and triangle/quad meshes from model space. Use STEP or IGES for solids. DWG limits are 24 MiB in Studio and 8 MiB in costs.',
      ),
    );
    p(
      t(
        '파일 한 개 또는 두 개를 열거나 작업 영역에 놓으세요. 첫 파일은 A가 됩니다. 두 번째 파일은 B에 엽니다. STEP, IGES, BREP, STL, OBJ와 비압축 정적 GLB는 각 40 MiB까지 지원합니다.',
        'Open one or two files, or drop them on the scene. The first replaces the demo as A. Open the next in B. STEP, IGES, BREP, STL, OBJ and static uncompressed GLB up to 40 MiB each.',
      ),
    );
    p(
      t(
        '텍스트 DXF는 3 mm 두께로 열립니다. 두께, 단위와 레이어를 선택하려면 DWG·DXF 원가에서 두 파일을 열고 3D 검사실로 보내세요.',
        'Text DXFs open at 3 mm. Use DWG/DXF costs to choose layers, units and thickness for a pair.',
      ),
    );
    p(
      t(
        '드래그 또는 방향키로 회전합니다. Shift와 방향키는 1°씩 회전합니다. 두 손가락이나 Shift 드래그로 이동하고 휠 또는 핀치로 확대합니다. 0은 시점 복귀, Esc는 확대 화면 닫기입니다.',
        'Drag or use arrows to rotate. Shift + arrows steps 1°. Two fingers or Shift + drag pans. Pinch or wheel zooms. 0 resets. Esc exits the expanded view.',
      ),
    );
    p(
      t(
        '두 점 측정에서 같은 모델의 표면을 두 번 선택하세요. 꼭짓점 맞춤은 선택한 삼각형의 가장 가까운 꼭짓점을 사용합니다.',
        'Measure between two points on the same model. Snap picks the nearest vertex of the hit triangle.',
      ),
    );
    p(
      t(
        '외곽 중심 정렬은 평행 이동만 합니다. 편차 지도는 양쪽의 모든 삼각형에서 세 꼭짓점과 중심을 표본으로 사용합니다. 점선 원은 표본 최댓값 위치입니다. 색은 가까운 표면까지의 거리이며 부호가 없습니다.',
        'Center alignment translates only. The unsigned deviation map samples every triangle at three vertices and its centroid in each direction. Dashed rings mark peak samples.',
      ),
    );
    p(
      t(
        '단면을 켜면 현재 평면의 교선을 DXF로 저장할 수 있습니다. 분해와 측정은 동시에 쓸 수 없습니다. 도면은 이 탭에서만 처리하고 새로고침 시 지웁니다.',
        'Enable a section to export the plane intersection as DXF. Measuring reassembles the model. Processing stays in this tab. Reloading clears all inputs.',
      ),
    );
    button(t('라이선스', 'Licenses'), () => btn('licenses').click());
  } else {
    set('dialogTitle', t('3D 내보내기', 'Export 3D'));
    p(
      t(
        '적용한 치수로 전체 형상을 저장합니다. STL은 mm, GLB는 m입니다. 복원 근거는 JSON에 포함됩니다. 가공 전 원본을 대조하세요.',
        'Exports use the resized whole model. STL in mm, GLB in metres. JSON includes reconstruction details. Check against the original before fabrication.',
      ),
    );
    p(
      t(
        '3면도 DXF는 정면·평면·우측면을 다른 레이어로 저장합니다. 숨은 모서리도 포함한 검토용 선화입니다.',
        'Drawing DXF uses separate front, top and right layers. This review drawing includes hidden edges.',
      ),
    );
    const columns = document.createElement('div');
    columns.className = 'pair3';
    body.append(columns);
    for (const [i, m] of items.entries()) {
      const col = document.createElement('div');
      columns.append(col);
      const prefix = 'CutDiff-' + label(i);
      for (const kind of ['stl', 'glb'] as const)
        button(
          label(i) + ' · ' + kind.toUpperCase(),
          async () => {
            const bytes = await exportMesh(m, kind);
            save(prefix + '.' + kind, bytes, 'model/' + (kind === 'glb' ? 'gltf-binary' : 'stl'));
          },
          col,
        );
      button(
        label(i) + t(' · 3면도 DXF', ' · Views DXF'),
        () => save(prefix + '-views.dxf', drawingDXF(m), 'image/vnd.dxf'),
        col,
      );
      button(
        label(i) + t(' · 치수 도면 SVG', ' · Dimension sheet SVG'),
        () => save(prefix + '-sheet.svg', sheetSVG(m, label(i), false), 'image/svg+xml'),
        col,
      );
      if (m.openings?.length)
        button(
          label(i) + t(' · 구멍 좌표 CSV', ' · Opening coordinates CSV'),
          () => save(prefix + '-openings.csv', openingCSV(m), 'text/csv'),
          col,
        );
      if (view && state.cut !== null) {
        const axis = state.cut,
          z = view.slice(i);
        button(
          label(i) + t(' · 단면 DXF ', ' · Cut DXF ') + 'XYZ'[axis],
          () => save(prefix + '-section.dxf', sectionDXF(section(m, axis, z)), 'image/vnd.dxf'),
          col,
        );
      }
    }
    if (view)
      button(t('3D 화면 · PNG', '3D view · PNG'), () => {
        const a = document.createElement('a');
        a.href = view!.capture();
        a.download = 'CutDiff.png';
        a.click();
      });
    const drawing = el('draftContent').querySelector<SVGSVGElement | HTMLCanvasElement>(
      'svg,canvas',
    );
    if (view && state.layout === 'drawing' && drawing)
      button(
        drawing instanceof HTMLCanvasElement
          ? t('입력 도면 + 3D · PNG', 'Source + 3D · PNG')
          : t('도면 + 3D · PNG', 'Drawing + 3D · PNG'),
        async () => {
          const id = label(state.active);
          const blob = await reviewPNG(
            drawing,
            view!.capture(),
            el('drawingName').textContent ?? '',
            id,
          );
          save('CutDiff-' + id + '-review.png', blob, 'image/png');
        },
      );
    button(t('검토 데이터 · JSON', 'Inspection · JSON'), () =>
      save('CutDiff-3D.json', JSON.stringify(report3(), null, 2), 'application/json'),
    );
    button(t('형상 수치 · CSV', 'Geometry · CSV'), () => {
      const lines = [
        'Revision,X_mm,Y_mm,Z_mm,Surface_mm2,Volume_mm3,Mass_g,Parts,Triangles,Bad_edges,Degenerate,SampleMax_mm,RMS_mm,P95_mm,Threshold_mm,Samples_over,Sample_count',
        ...stats.map((s, i) =>
          [
            label(i),
            ...s.dims,
            s.area,
            s.volume,
            mass(s.volume),
            s.parts,
            s.count,
            s.badEdges,
            s.invalid,
            fields?.[i].max,
            fields?.[i].rms,
            fields ? bandStats(fields[i], threshold).p95 : undefined,
            fields ? threshold : undefined,
            fields ? bandStats(fields[i], threshold).exceeded : undefined,
            fields?.[i].samples,
          ].join(','),
        ),
      ];
      save('CutDiff-3D.csv', '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
    });
    button(t('인쇄 / PDF 저장', 'Print / Save PDF'), () => {
      modal.close();
      window.print();
    });
    p(
      t(
        '공유 전에 파일명, 부품명과 형상 공개 범위를 확인하세요.',
        'Review file names, component names and geometry before sharing.',
      ),
    );
  }
  modal.showModal();
  body.scrollTop = 0;
}
