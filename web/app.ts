import { nativeDrawing } from './local-worker.ts';
import {
  readDXF,
  MAX_BYTES,
  measure,
  compare,
  estimate,
  demoTerms,
  alloys,
  type Drawing,
  type Unit,
  type Part,
  type Terms,
} from '../src/index.ts';
import { demos } from './examples.ts';
import { attachPan, fmt, home, plate, type Mode, type Model } from './view.ts';
import {
  csv,
  describe,
  ko,
  printReport,
  report,
  setLanguage,
  summary,
  table,
  t,
} from './report.ts';
import { createSolids } from './solid.ts';
import { fromPart } from './mesh.ts';
import { initStudio, inStudio, installModels, sync, tools3, workspace } from './studio.ts';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const sel = (id: string) => byId<HTMLSelectElement>(id);
const inp = (id: string) => byId<HTMLInputElement>(id);
const form = byId<HTMLFormElement>('terms'),
  stage = byId('stage');
const modal = byId<HTMLDialogElement>('modal'),
  body = byId('body');
const letter = (i: number) => (i ? 'B' : 'A');
const fileName = (d: number, i: number) => demos[d].code + '-' + letter(i) + '.dxf';
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
function localError(message: string) {
  if (!ko) return message;
  const translation: Record<string, string> = {
    'Select drawing units': '단위 정보가 없습니다. 원본 단위를 선택하세요.',
    'Select a cutting layer': '절단할 레이어를 선택하세요.',
    'Open path': '열린 윤곽선',
    'Branch or duplicate': '분기점 또는 중복 선',
    'Touching, duplicate or overlapping contours': '서로 닿거나 중복된 윤곽선입니다.',
    'Select one part and one projection': '한 부품의 한 투상도만 선택하세요.',
    'Nested island inside a hole': '구멍 내부에 별도 윤곽선이 있습니다.',
    'Self-intersection or zero area': '자기 교차 또는 면적이 없는 윤곽선입니다.',
    'Part does not fit the stock sheet': '현재 여백과 판재 규격으로는 부품이 들어가지 않습니다.',
    'Unsupported entity': '지원하지 않는 객체',
    'File exceeds 8 MiB': '8 MiB를 초과합니다.',
    'Missing ENTITIES, model geometry or EOF': 'DXF 구조 또는 모델 형상을 확인하세요.',
    'Binary DXF is not supported': '텍스트 형식의 DXF만 지원합니다.',
    'Use flat XY geometry at Z=0': 'Z=0인 평면 형상만 지원합니다.',
  };
  const match = Object.keys(translation).find((k) => message.startsWith(k));
  return match ? translation[match] + message.slice(match.length) : message;
}

interface Input {
  name: string;
  data?: Drawing;
  unit?: Unit;
  layers: string[];
  problem?: string;
  part?: Part;
  sample?: string;
}
let sources: Input[] = [],
  model: Model | undefined,
  mode: Mode = 'diff',
  selected = -1;
let solid: ReturnType<typeof createSolids> | undefined;
let detach: (() => void) | undefined;
let pan = home();
let version = 0;
const generation = [0, 0];
function source(name: string, raw: string, sample = false): Input {
  const data = readDXF(raw);
  const layers = data.layers.size === 1 ? [...data.layers.keys()] : [];
  return { data, name, unit: data.unit, layers, sample: sample ? raw : undefined };
}
function loadDemo(d: number) {
  version++;
  generation[0]++;
  generation[1]++;
  sources = demos[d].files.map((raw, i) => source(fileName(d, i), raw, true));
  sel('demo').value = String(d);
  resetView();
  rebuild();
}
async function loadFile(i: number, f: File) {
  const rev = ++generation[i];
  const epoch = version;
  sources[i] = { name: f.name, layers: [], problem: t('읽는 중…', 'Reading…') };
  sel('demo').value = 'local';
  resetView();
  rebuild();
  try {
    if (!/\.(dxf|dwg)$/i.test(f.name))
      throw Error(t('DWG 또는 DXF 파일을 선택하세요.', 'Choose a DWG or DXF file.'));
    if (f.size > MAX_BYTES) throw Error('File exceeds 8 MiB');
    const native = /\.dwg$/i.test(f.name) ? await nativeDrawing(f) : undefined;
    if (native?.notices)
      throw Error(
        t('DWG 해석 경고가 있어 원가 계산을 중단했습니다.', 'DWG reader warnings prevent quoting.'),
      );
    const raw = native?.raw ?? (await f.text());
    if (rev !== generation[i] || version !== epoch) return;
    sources[i] = source(f.name, raw);
  } catch (e) {
    if (rev !== generation[i] || version !== epoch) return;
    sources[i] = { name: f.name, layers: [], problem: err(e) };
  }
  rebuild();
  if (sources[i].data && (!sources[i].layers.length || !sources[i].unit) && !modal.open)
    chooseLayers(i);
}
function dialog(title: string) {
  byId('dialogTitle').textContent = title;
  body.replaceChildren();
  if (!modal.open) modal.showModal();
  body.scrollTop = 0;
}
function button(text: string, action: () => void, cls = 'dl') {
  const b = document.createElement('button');
  b.className = cls;
  b.textContent = text;
  b.onclick = action;
  body.append(b);
}
function message(text: string) {
  const p = document.createElement('p');
  p.textContent = text;
  body.append(p);
}
function chooseLayers(i: number) {
  const s = sources[i];
  if (!s.data) return;
  dialog(letter(i) + ' · ' + t('단위와 절단 레이어', 'Units & cut layers'));
  message(
    s.name +
      ' · ' +
      t(
        '한 부품의 평면 윤곽과 구멍을 함께 선택하세요.',
        'Select the outline and all openings of one flat part.',
      ),
  );
  const u = document.createElement('select');
  u.add(new Option(t('단위 선택', 'Choose unit'), ''));
  for (const name of ['mm', 'cm', 'm', 'in', 'ft']) u.add(new Option(name, name));
  u.value = s.unit ?? '';
  const field = document.createElement('label');
  field.textContent = t('원본 단위', 'Drawing units');
  field.append(u);
  body.append(field);
  message(
    t('자동 감지', 'Detected') +
      ' · ' +
      (s.data.unit ?? '—') +
      '   /   ' +
      t('주석 제외', 'Annotations excluded') +
      ' ' +
      s.data.annotations,
  );
  const checks = new Map<string, HTMLInputElement>();
  for (const [name, items] of s.data.layers) {
    const label = document.createElement('label'),
      check = document.createElement('input'),
      count = document.createElement('span');
    check.type = 'checkbox';
    check.checked = s.layers.includes(name);
    checks.set(name, check);
    label.className = 'check';
    count.textContent = String(items.length);
    label.append(check, document.createTextNode(name), count);
    body.append(label);
  }
  button(
    t('선택 적용', 'Apply selection'),
    () => {
      s.unit = (u.value || undefined) as Unit | undefined;
      s.layers = [...checks].filter(([, c]) => c.checked).map(([name]) => name);
      s.part = undefined;
      modal.close();
      resetView();
      rebuild();
    },
    'cta',
  );
}
for (const i of [0, 1]) {
  const input = inp('file' + i),
    box = byId('pick' + i).closest('.source') as HTMLElement;
  byId('pick' + i).onclick = () => input.click();
  input.onchange = () => {
    const f = input.files?.[0];
    if (f) void loadFile(i, f);
    input.value = '';
  };
  byId('layer' + i).onclick = () => chooseLayers(i);
  box.ondragover = (e) => {
    e.preventDefault();
    box.classList.add('drag');
  };
  box.ondragleave = () => box.classList.remove('drag');
  box.ondrop = (e) => {
    e.preventDefault();
    box.classList.remove('drag');
    const files = e.dataTransfer?.files;
    if (!files?.length) return;
    if (files.length === 2) {
      void loadFile(0, files[0]);
      void loadFile(1, files[1]);
    } else if (files.length === 1) void loadFile(i, files[0]);
    else {
      dialog(t('파일 수 확인', 'Check selection'));
      message(t('한 번에 최대 두 파일을 선택하세요.', 'Choose up to two files.'));
    }
  };
}
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());
byId('swap').onclick = () => {
  if (sources.some((s) => !s.data)) return;
  sources.reverse();
  resetView();
  rebuild();
};
sel('demo').onchange = () => loadDemo(+sel('demo').value);
sel('align').onchange = sel('tol').onchange = () => {
  resetView();
  rebuild();
};
function nameBox(i: number) {
  const s = sources[i],
    b = byId<HTMLButtonElement>('layer' + i);
  byId('name' + i).textContent = s.name;
  byId('pick' + i).title = t('디스크에서 DWG·DXF 열기', 'Open a local DWG or DXF') + ' · ' + s.name;
  byId('pick' + i).setAttribute('aria-label', letter(i) + ' · ' + byId('pick' + i).title);
  b.disabled = !s.data;
  b.textContent = !s.data
    ? t('파일 확인', 'Check file')
    : (s.unit ?? '?') +
      ' · ' +
      (s.layers.length === 0
        ? t('레이어 선택', 'Select layers')
        : s.layers.length === 1
          ? s.layers[0]
          : s.layers.length + ' layers');
  b.title = t('단위와 레이어', 'Units & layers') + ' · ' + s.layers.join(', ');
}
function resetView() {
  selected = -1;
  pan = home();
}
function rebuild() {
  model = undefined;
  const pair: Part[] = [],
    problems: string[] = [];
  sources.forEach((s, i) => {
    nameBox(i);
    try {
      if (!s.data) throw Error(s.problem);
      if (!s.unit) throw Error('Select drawing units');
      s.part ??= measure(s.data, { layers: s.layers, unit: s.unit });
      pair.push(s.part);
    } catch (e) {
      problems.push(letter(i) + ' · ' + localError(err(e)));
    }
  });
  byId<HTMLButtonElement>('swap').disabled = sources.some((s) => !s.data);
  if (!problems.length) {
    const diff = compare(pair[0], pair[1], {
      tolerance: +sel('tol').value,
      alignment: sel('align').value as 'origin' | 'center',
    });
    model = { pair, diff, selected };
    if (diff.uncertain)
      problems.push(
        t(
          '구멍 대응이 모호합니다. 추가·삭제 내역을 대조하세요.',
          'Ambiguous matches. Review additions and removals.',
        ),
      );
    pair.forEach((p, i) => {
      if (p.otherLayers.length || p.annotations || p.paperSpace)
        problems.push(
          letter(i) +
            ' · ' +
            t('제외한 레이어 ', 'Excluded layers ') +
            p.otherLayers.length +
            t('개, 주석 ', ' · annotations ') +
            p.annotations +
            t('개, 배치 공간 ', ' · paper space ') +
            p.paperSpace +
            t('개', ''),
        );
      if (p.unit !== sources[i].data?.unit)
        problems.push(letter(i) + ' · ' + t('직접 지정한 단위', 'Unit override') + ' ' + p.unit);
    });
    try {
      const terms = readTerms();
      model.terms = terms;
      if (sources.filter((s) => s.sample).length === 1)
        throw Error(
          t(
            '반대쪽은 예제입니다. 나머지 도면도 열어야 비용을 계산할 수 있습니다.',
            'One side is a sample. Open the other file to enable costing.',
          ),
        );
      model.estimates = pair.map((p) => estimate(p, terms));
      if (model.estimates.some((e) => !e.layout))
        problems.push(
          t(
            '판재에 들어가지 않아 순중량 기준으로만 계산합니다.',
            'Stock does not fit. Net mass only.',
          ),
        );
    } catch (e) {
      problems.push(localError(err(e)));
    }
  }
  byId('notice').textContent = problems.join('\n');
  byId('summary').innerHTML = model?.estimates
    ? summary(model.estimates, model.terms!.quantity)
    : '<div class="empty">' +
      t('견적 보류 · 입력을 확인하세요.', 'Estimate withheld · Check inputs.') +
      '</div>';
  byId('costs').innerHTML = model?.estimates ? table(model.estimates) : '—';
  byId('batch').textContent = model?.estimates
    ? fmt(model.terms!.quantity, 0) + t('개 · KRW', ' pcs · KRW')
    : '';
  if (!inStudio()) byId<HTMLButtonElement>('export').disabled = !model?.estimates;
  byId<HTMLButtonElement>('bridge3').disabled =
    !model?.terms || sources.filter((s) => s.sample).length === 1;
  byId('paper').innerHTML = model?.estimates
    ? printReport(
        model,
        sources.map((s) => s.name),
      )
    : '';
  listChanges();
  mount();
}

function listChanges() {
  const list = byId('changes');
  list.replaceChildren();
  byId('count').textContent = String(model?.diff.changes.length ?? '—');
  byId<HTMLButtonElement>('showall').disabled = !model || selected < 0;
  if (!model || !model.diff.changes.length) {
    list.innerHTML =
      '<div class="empty">' +
      (!model ? '—' : t('허용차 안에서 동일합니다.', 'Identical within tolerance.')) +
      '</div>';
    return;
  }
  const m = model;
  m.diff.changes.forEach((c, k) => {
    const b = document.createElement('button'),
      d = describe(c, m);
    b.className = 'row';
    b.setAttribute('aria-pressed', String(selected === k));
    b.innerHTML =
      '<span>' +
      String(k + 1).padStart(2, '0') +
      '</span><span><b>' +
      d.label +
      '</b><small>' +
      d.detail +
      '</small></span><span>' +
      d.size +
      '</span>';
    b.title = d.label + ' · ' + d.detail + ' · ' + d.size + ' mm';
    b.onclick = () => selectChange(k === selected ? -1 : k);
    list.append(b);
  });
}
function selectChange(k: number) {
  if (!model) return;
  model.selected = selected = k;
  pan = home();
  if (k !== -1) mode = 'diff';
  byId('changes')
    .querySelectorAll('button')
    .forEach((b, i) => b.setAttribute('aria-pressed', String(i === k)));
  byId<HTMLButtonElement>('showall').disabled = k < 0;
  mount();
  if (stage.getBoundingClientRect().bottom < 80) byId('files').scrollIntoView({ block: 'start' });
}
byId('showall').onclick = () => selectChange(-1);
function setMessage(text: string, action?: () => void) {
  const p = document.createElement('div');
  p.className = 'message';
  p.textContent = text;
  if (action) {
    const btn = document.createElement('button');
    btn.textContent = t('2D로 보기', 'View in 2D');
    btn.onclick = action;
    p.append(btn);
  }
  stage.replaceChildren(p);
}
function draw() {
  if (!model) return;
  if (solid) {
    solid.render();
    return;
  }
  if (mode === 'solid' || (mode === 'sheet' && !model.estimates) || !stage.clientWidth) return;
  const w = stage.clientWidth,
    h = stage.clientHeight;
  stage.innerHTML = plate(model, mode, w, h, pan);
  byId('scale').textContent = fmt(pan.z * 100, 0) + '% · mm';
}
function mount() {
  solid?.dispose();
  solid = undefined;
  detach?.();
  detach = undefined;
  const impact = byId('impact');
  impact.textContent = '';
  const c = model?.diff.changes[selected];
  if (c && model?.estimates && model.terms) {
    const terms = model.terms;
    const a = c.a === null ? 0 : model.pair[0].contours[c.a].length;
    const b = c.b === null ? 0 : model.pair[1].contours[c.b].length;
    const length = ((b - a) * terms.quantity) / 1000;
    const pierces = (Number(c.b !== null) - Number(c.a !== null)) * terms.quantity;
    impact.textContent =
      t('선택 항목의 가공비 변화', 'Selected machining delta') +
      ' · ' +
      fmt(length, 3, true) +
      ' m · ' +
      fmt(pierces, 0, true) +
      t('회', ' starts') +
      ' · ' +
      fmt(length * terms.perMetre + pierces * terms.perPierce, 0, true) +
      t('원', ' KRW');
  }
  stage.classList.toggle('double', mode !== 'diff');
  for (const el of document.querySelectorAll<HTMLElement>('[data-mode]'))
    el.setAttribute('aria-pressed', String(el.dataset.mode === mode));
  const legend = byId('legend');
  legend.replaceChildren();
  byId('scale').textContent = '';
  if (!model) {
    setMessage(t('도면을 확인하세요.', 'Check drawing inputs.') + ' ' + byId('notice').textContent);
    return;
  }
  function key(cls: string, name: string) {
    const item = document.createElement('span'),
      line = document.createElement('i');
    line.className = cls;
    item.append(line, name);
    legend.append(item);
  }
  if (mode === 'sheet') {
    if (!model.estimates) {
      setMessage(t('판재와 비용 조건을 확인하세요.', 'Check sheet settings.'));
      return;
    }
    legend.textContent = t(
      '첫 장 배치 · 장당 수량 / 전체 수율',
      'First sheet · Capacity / overall yield',
    );
    if (model.estimates.some((e) => e.layout && e.layout.capacity > 3000))
      legend.textContent = t('고밀도 · 배치 영역만 표시', 'High density · Row spans only');
  } else {
    if (mode !== 'solid') key('', t('공통', 'Shared'));
    key('a', 'A · ' + t('기준', 'Original'));
    key('b', 'B · ' + t('변경', 'Revised'));
  }
  if (mode === 'solid') {
    if (!model.terms) {
      setMessage(t('두께를 확인하세요.', 'Check thickness.'));
      return;
    }
    byId('scale').textContent = model.terms.thickness + ' mm';
    try {
      solid = createSolids(stage, model.pair, model.terms.thickness);
    } catch {
      setMessage(
        t('이 기기에서는 3D를 표시할 수 없습니다.', '3D unavailable on this device.'),
        () => {
          mode = 'diff';
          mount();
        },
      );
    }
    return;
  }
  detach = attachPan(stage, pan, draw);
  draw();
}
new ResizeObserver(draw).observe(stage);
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
  b.onclick = () => {
    mode = b.dataset.mode as Mode;
    resetView();
    if (model) model.selected = -1;
    listChanges();
    mount();
  };
}
function zoom(f: number) {
  if (solid) return solid.zoom(f);
  if (f === 0) Object.assign(pan, home());
  else pan.z = Math.min(24, Math.max(0.35, pan.z * f));
  draw();
}
byId('more').onclick = () => zoom(1.25);
byId('less').onclick = () => zoom(0.8);
byId('fit').onclick = () => zoom(0);
stage.onkeydown = (e) => {
  if (['+', '=', '-', '0'].includes(e.key)) {
    e.preventDefault();
    zoom(e.key === '0' ? 0 : e.key === '-' ? 0.8 : 1.25);
  }
  if (solid && e.key.startsWith('Arrow')) {
    e.preventDefault();
    const angle = ((e.shiftKey ? 1 : 10) * Math.PI) / 180;
    solid.turn(
      (e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowRight' ? -1 : 0) * angle,
      (e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0) * angle,
    );
  } else if (!solid && e.key.startsWith('Arrow')) {
    e.preventDefault();
    pan.x += (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0) * 15;
    pan.y += (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0) * 15;
    draw();
  }
};

const field = (key: string) => form.elements.namedItem(key) as HTMLInputElement;
function readTerms(): Terms {
  if (!form.checkValidity())
    throw Error(t('수량·규격·단가를 확인하세요.', 'Check quantity, dimensions and rates.'));
  const val = (k: string) => field(k).valueAsNumber;
  return {
    quantity: val('quantity'),
    thickness: val('thickness'),
    density: val('density'),
    perKg: val('perKg'),
    perMetre: val('perMetre'),
    perPierce: val('perPierce'),
    setup: val('setup'),
    basis: sel('basis').value as Terms['basis'],
    sheet: {
      width: val('width'),
      height: val('height'),
      spacing: val('spacing'),
      margin: val('margin'),
      rotate: inp('rotate').checked,
    },
  };
}
function resetTerms() {
  for (const [k, v] of Object.entries({ ...demoTerms, ...demoTerms.sheet }))
    if (typeof v === 'number') field(k).value = String(v);
  sel('basis').value = demoTerms.basis;
  sel('alloy').value = String(demoTerms.density);
  inp('rotate').checked = demoTerms.sheet.rotate;
}
form.onsubmit = (e) => e.preventDefault();
form.oninput = (e) => {
  if (e.target === sel('alloy') && sel('alloy').value) field('density').value = sel('alloy').value;
  else if (e.target === field('density')) sel('alloy').value = '';
  rebuild();
};
byId('reset').onclick = () => {
  resetTerms();
  rebuild();
};
function save(name: string, type: string, data: string) {
  const url = URL.createObjectURL(new Blob([data], { type })),
    a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
byId('export').onclick = () => {
  if (inStudio()) return tools3('export');
  if (!model?.estimates) return;
  const m = model,
    names = sources.map((s) => s.name);
  dialog(t('내보내기', 'Export review'));
  message(
    t(
      '보고서에 파일명, 단가, 변경 위치와 선택한 레이어가 포함됩니다.',
      'Reports include file names, rates, changed positions and layer selection.',
    ),
  );
  button(t('인쇄 / PDF 저장', 'Print / Save PDF'), () => {
    modal.close();
    window.print();
  });
  button(t('원가와 변경 내역 · CSV', 'Costs and changes · CSV'), () =>
    save('cutdiff.csv', 'text/csv;charset=utf-8', csv(m, names)),
  );
  button(t('상세 데이터 · JSON', 'Review data · JSON'), () =>
    save('cutdiff.json', 'application/json', JSON.stringify(report(m, names), null, 2)),
  );
  for (const s of sources)
    if (s.sample)
      button(t('예제 파일 · ', 'Sample · ') + s.name, () =>
        save(s.name, 'image/vnd.dxf', s.sample!),
      );
};
byId('help').onclick = () => {
  if (inStudio()) return tools3('help');
  dialog(t('CutDiff 사용법', 'Using CutDiff'));
  message(
    t(
      'A와 B의 파일명을 눌러 DWG 또는 텍스트 DXF를 열거나 두 파일을 끌어 놓으세요. 파일은 이 창의 메모리에서만 처리됩니다. 새로 고치면 작업이 사라집니다.',
      'Open or drop two DWGs or text DXFs on the file names. Processing stays in this tab. Reloading clears the session.',
    ),
  );
  message(
    t(
      '단위와 레이어를 확인하고 한 부품의 닫힌 외곽과 모든 구멍을 선택하세요. LINE, ARC, CIRCLE, 2D POLYLINE, LWPOLYLINE을 지원합니다. 블록은 분해하고 치수선·중심선은 제외하세요.',
      'Check units and select a single closed outline with every hole. Supports LINE, ARC, CIRCLE and 2D POLYLINE/LWPOLYLINE. Explode blocks. Exclude dimensions and centerlines.',
    ),
  );
  message(
    t(
      '이동은 가까운 윤곽끼리 대응시킨 추정입니다. 외곽 중심 정렬은 평행 이동만 보정합니다. 허용차는 변경 분류에만 적용하며 원가는 각각의 원래 치수로 계산합니다.',
      'Moves are inferred from nearby contours. Center alignment compensates translation only. Tolerance affects classifications, never costs.',
    ),
  );
  message(
    t(
      '변경 항목을 누르면 위치가 강조됩니다. 드래그로 이동하거나 3D를 회전하고 휠·핀치로 확대하세요. 3D는 입력한 두께로 평면을 돌출한 모형입니다.',
      'Select a change to highlight it. Drag to pan or orbit, wheel or pinch to zoom. 3D extrudes the selected profile at your thickness.',
    ),
  );
  message(
    t(
      '피어싱은 각 윤곽을 자르기 시작할 때 소재를 뚫는 작업으로 윤곽당 1회로 추정합니다. 판재는 절단 폭과 여유를 고려해 부품 간격을 직접 입력하세요.',
      'One pierce is assumed per closed contour. Include cut width and clearance in the stock gap.',
    ),
  );
};
byId('licenses').onclick = () => {
  dialog(t('라이선스', 'Licenses'));
  const pre = document.createElement('pre');
  pre.textContent = byId('licenseText').textContent;
  body.append(pre);
};
byId('close').onclick = () => modal.close();
function translate() {
  document.documentElement.lang = ko ? 'ko' : 'en';
  byId('lang').textContent = ko ? 'EN' : '한국어';
  for (const el of document.querySelectorAll<HTMLElement>('[data-ko]'))
    el.textContent = (ko ? el.dataset.ko : el.dataset.en)!;
  const example = sel('demo'),
    previous = example.value;
  example.replaceChildren();
  const names = ko ? ['고정판', '플랜지', '베이스판'] : ['Mount', 'Flange', 'Base'];
  demos.forEach((d, i) => example.add(new Option(d.code + ' · ' + names[i], String(i))));
  const custom = new Option(t('내 도면', 'Local DXF'), 'local');
  custom.disabled = true;
  example.add(custom);
  example.value = previous || '0';
  const alloy = sel('alloy'),
    value = alloy.value;
  alloy.replaceChildren();
  for (const [name, density] of alloys) alloy.add(new Option(name, String(density)));
  alloy.add(new Option(t('직접 입력', 'Custom'), ''));
  alloy.value = value;
  byId('fit').title = t('화면에 맞춤 (0)', 'Fit view (0)');
  byId('swap').title = t('두 파일 맞바꾸기', 'Swap revisions');
}
byId('lang').onclick = () => {
  setLanguage(!ko);
  translate();
  rebuild();
  if (inStudio()) sync();
};
byId('go2').onclick = () => {
  workspace(false);
  rebuild();
};
byId('go3').onclick = () => workspace(true);
byId('bridge3').onclick = () => {
  if (!model?.terms) return;
  try {
    const thickness = model.terms.thickness;
    const pair = model.pair.map((p, i) => fromPart(p, thickness, sources[i].name));
    workspace(true);
    installModels(pair);
    byId('studio3').scrollIntoView({ block: 'start' });
  } catch (e) {
    byId('notice').textContent = localError(err(e));
  }
};
translate();
resetTerms();
loadDemo(0);
window.addEventListener('load', () => requestAnimationFrame(initStudio));
