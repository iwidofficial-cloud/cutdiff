import { readDXF, type Drawing, type Part, type Unit } from '../src/index.ts';
import { measureViews } from '../src/geometry.ts';
import { paths } from '../src/dxf.ts';
import { Arc } from '@flatten-js/core';
import { analyze, validate, references, type Item3 } from './mesh.ts';
import { createStage } from './scene.ts';
import { t } from './report.ts';
import { fmt } from './view.ts';
import { imageSheet, pdfSource, sheet } from './paper.ts';
import { nativeDrawing } from './local-worker.ts';
import type { NativeDrawing } from './dwg.ts';
import { distance, inside, rectify, traceScan, type Profile, type Pt, type Ring } from './trace.ts';
import {
  dwgProfile,
  hints,
  meridian,
  reconstruct,
  openingCircle,
  type Evidence,
  type Label,
} from './restore.ts';
import { rotatePoint, alignVector } from './precision.ts';

const el = (id: string) => document.getElementById(id)!;
const sel = (id: string) => el(id) as HTMLSelectElement;
const input = (id: string) => el(id) as HTMLInputElement;
const btn = (id: string) => el(id) as HTMLButtonElement;
const text = (id: string, s: string) => {
  el(id).textContent = s;
};
const show = (id: string, on: boolean) => {
  el(id).hidden = !on;
};
const nice = (v: number) => String(+v.toFixed(5));
const dims = (d: number[]) => d.map((v) => fmt(v, 2)).join(' × ') + ' mm';
const reason = (e: unknown) => (e instanceof Error ? e.message.slice(0, 150) : '');

// A valid DWG can contain open linework. Show it for review without bridging
// any gaps or treating the lines as a plate.
function wirePreview(d: Drawing, layers: string[], unit: Unit) {
  const c = sheet(1500, 1060),
    pen = c.getContext('2d')!;
  try {
    const edges = paths(d, layers, unit || 'mm');
    if (!edges.length) return c;
    const boxes = edges.map((e) => e.box);
    const x = Math.min(...boxes.map((b) => b.xmin)),
      y = Math.min(...boxes.map((b) => b.ymin));
    const w = Math.max(...boxes.map((b) => b.xmax)) - x,
      h = Math.max(...boxes.map((b) => b.ymax)) - y;
    const s = 0.82 * Math.min(c.width / w, c.height / h);
    pen.translate(c.width / 2, c.height / 2);
    pen.scale(s, -s);
    pen.translate(-x - w / 2, -y - h / 2);
    pen.lineWidth = 4 / s;
    pen.strokeStyle = '#16616e';
    pen.beginPath();
    for (const edge of edges) {
      pen.moveTo(edge.start.x, edge.start.y);
      if (edge instanceof Arc)
        pen.arc(
          edge.pc.x,
          edge.pc.y,
          edge.r,
          edge.startAngle,
          edge.startAngle + (edge.counterClockwise ? 1 : -1) * edge.sweep,
          !edge.counterClockwise,
        );
      else pen.lineTo(edge.end.x, edge.end.y);
    }
    pen.stroke();
  } catch {
    /* Unsupported entities stay blocked by the validation message. */
  }
  return c;
}
const names = (k: Evidence['scale'] | Evidence['depth']) =>
  ({
    text: t('PDF 치수 추정', 'PDF dimension estimate'),
    paper: t('인쇄 축척 추정', 'Paper scale estimate'),
    assumed: t('임시 기준 · 실측 필요', 'Assumed · calibrate'),
    drawing: t('DWG 도면 단위', 'DWG units'),
    calibrated: t('두 점 거리 기준', 'Calibrated distance'),
    manual: t('직접 입력', 'Manual'),
    projection: t('측면도 추정', 'Side view estimate'),
    default: t('기본값 · 확인 필요', 'Default · verify'),
    revolved: t('회전 대칭 추정', 'Axial symmetry'),
    mesh: t('원본 면', 'Native faces'),
  })[k];
export function provenance(e: Evidence) {
  const method =
    e.method === 'mesh'
      ? t('DWG 면 모델', 'DWG faces')
      : e.method === 'turn'
        ? t('회전체 추정', 'Revolved estimate')
        : t('판재 복원 추정', 'Plate estimate');
  return (
    method +
    ' · ' +
    t('축척 ', 'Scale ') +
    names(e.scale) +
    (e.method === 'plate' ? ' / ' + t('두께 ', 'Thickness ') + names(e.depth) : '') +
    (e.pockets?.length ? t(' · 막힌 홈 ', ' · Pockets ') + e.pockets.length : '') +
    (e.correctedCircles ? t(' · 수동 보정 ', ' · Edited circles ') + e.correctedCircles : '') +
    (e.resized ? t(' · 크기 조정됨', ' · resized') : '') +
    (e.notices ? t(' · 해석 경고 ', ' · Reader notices ') + e.notices : '')
  );
}
declare const SAMPLE_SHEET: string;
export const sampleSheet = () =>
  new File([Uint8Array.from(atob(SAMPLE_SHEET), (c) => c.charCodeAt(0))], 'CD-120.pdf', {
    type: 'application/pdf',
  });
let preview: ReturnType<typeof createStage> | undefined;
function stage() {
  if (!preview)
    preview = createStage(
      el('mini3'),
      {
        layout: 'a',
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
      },
      () => {},
    );
  return preview;
}
export const recoverable = /\.(?:pdf|jpe?g|png|webp|dwg)$/i;
export function recover(file: File, signal: AbortSignal): Promise<Item3 | undefined> {
  if (file.size > 32 * 1024 * 1024) throw Error('PDF / image limit: 32 MiB');
  const dialog = el('recover') as HTMLDialogElement;
  const canvas = el('tracePaper') as HTMLCanvasElement,
    ctx = canvas.getContext('2d')!;
  const width = input('sheetWidth'),
    depth = input('sheetDepth'),
    kind = sel('shapeKind'),
    page = input('sheetNo');
  const apply = btn('commitRestore'),
    save = btn('profileSave');
  const controller = new AbortController();
  const session = controller.signal;
  const isDwg = /\.dwg$/i.test(file.name),
    isPdf = /\.pdf$/i.test(file.name);
  let pdf: Awaited<ReturnType<typeof pdfSource>> | undefined,
    native: NativeDrawing | undefined,
    drawing: Drawing | undefined;
  let base = sheet(800, 600),
    original = base,
    labels: Label[] = [],
    vectors: Profile[] = [],
    paperScale = 0,
    profiles: Profile[] = [];
  let profile: Profile | undefined,
    part: Part | undefined,
    result: Item3 | undefined,
    dxf = '';
  let views: Part[] = [];
  let skew = 0,
    repaired = 0;
  let ambiguous = false;
  let scale: Evidence['scale'] = 'assumed',
    basis: Evidence['depth'] = 'default',
    index = 0,
    epoch = 0;
  let action = '',
    marks: Pt[] = [],
    skip = new Set<number>(),
    busy = false,
    mesh = false;
  const pockets = new Map<number, number>();
  const edit = sel('boreIndex'),
    bore = el('boreTools') as HTMLDetailsElement;
  const edited = new Set<number>();
  function boreValues() {
    const h = profile?.holes[+edit.value],
      o = profile?.outer;
    const k = o ? width.valueAsNumber / o.w : 0;
    input('boreX').value = h && o && k ? nice((h.x - o.x + o.w / 2) * k) : '';
    input('boreY').value = h && o && k ? nice((o.y + o.h / 2 - h.y) * k) : '';
    input('boreDiameter').value = h && k ? nice(h.w * k) : '';
  }
  function circles(selected = edit.value) {
    edit.replaceChildren(new Option(t('새 원 추가', 'New circle'), '-1'));
    profile?.holes.forEach((h, i) => {
      if (h.radius && !skip.has(i))
        edit.add(
          new Option(
            i + 1 + ' · Ø' + fmt((h.w * width.valueAsNumber) / profile!.outer.w, 3),
            String(i),
          ),
        );
    });
    edit.value = selected;
    if (edit.selectedIndex < 0) edit.selectedIndex = 0;
    btn('boreUndo').disabled = !edited.size;
    boreValues();
  }
  const opening = sel('opening'),
    pocketDepth = input('pocketDepth');
  function pocketValue() {
    pocketDepth.value = String(pockets.get(+opening.value) ?? '');
    btn('through').disabled = !pockets.has(+opening.value);
  }
  const pixels = () => base.getContext('2d')!.getImageData(0, 0, base.width, base.height);
  const enable = (ok: boolean) => {
    apply.disabled = !ok || busy || !!action;
    save.disabled = !ok || !dxf || busy || !!action;
  };
  function invalidate(error = '') {
    result = undefined;
    dxf = '';
    enable(false);
    text('restoreError', error);
    text('solidSize', '—');
    text('solidStats', '');
    el('mini3').style.visibility = 'hidden';
  }
  function paint() {
    canvas.width = base.width;
    canvas.height = base.height;
    ctx.drawImage(base, 0, 0);
    const line = Math.max(1, base.width / 400, base.height / 330);
    function draw(r: Ring, color: string, fill: string) {
      ctx.beginPath();
      r.path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.strokeStyle = color;
      ctx.lineWidth = line;
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.stroke();
    }
    if (profile && !action) {
      ctx.save();
      ctx.translate(base.width / 2, base.height / 2);
      ctx.rotate((skew * Math.PI) / 180);
      ctx.translate(-base.width / 2, -base.height / 2);
      draw(profile.outer, '#007975', '#2ebfad28');
      profile.holes.forEach((h, i) =>
        draw(
          h,
          skip.has(i) ? '#89908f' : pockets.has(i) ? '#7043bd' : '#d76529',
          skip.has(i) ? '#fff8' : pockets.has(i) ? '#9461fb4d' : '#ff8a432f',
        ),
      );
      if (kind.value === 'turn') {
        ctx.beginPath();
        ctx.strokeStyle = '#cc6828';
        ctx.setLineDash([line * 4, line * 2]);
        ctx.moveTo(0, profile.outer.y);
        ctx.lineTo(canvas.width, profile.outer.y);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (marks.length) {
      ctx.beginPath();
      ctx.lineWidth = line;
      ctx.strokeStyle = '#ff6226';
      marks.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (marks.length === 4) ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = '#dd4b16';
      for (const [x, y] of marks) {
        ctx.beginPath();
        ctx.arc(x, y, 2 * line, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
  }
  function guide() {
    const count = marks.length + 1;
    const instructions: Record<string, string> = {
      crop: t(
        '여백을 포함해 왼쪽 위와 오른쪽 아래 두 점을 찍으세요.',
        'Select top left and bottom right. Include a margin.',
      ),
      warp:
        t(
          '사각형의 왼쪽 위부터 시계 방향으로 네 모서리를 찍으세요.',
          'Pick four corners clockwise from top left.',
        ) +
        ' ' +
        Math.min(4, count) +
        '/4',
      scale: t(
        '길이를 아는 선의 양 끝점을 찍고 실제 거리(mm)를 입력하세요.',
        'Pick two endpoints, then enter the known distance in mm.',
      ),
    };
    text(
      'paperGuide',
      instructions[action] ??
        (mesh
          ? t(
              'DWG 모델 공간의 면을 표시합니다. 다른 2D 항목은 제외합니다.',
              'Showing faces in model space. Other 2D entities are excluded.',
            )
          : isDwg
            ? t(
                '같은 투영도의 절단 레이어를 선택하세요. DWG의 원과 원호는 원래 치수로 계산합니다.',
                'Choose profile layers for a single view. DWG arcs and circles retain their dimensions.',
              )
            : t(
                '청록색은 외곽선, 주황색은 관통부입니다. 구멍을 눌러 제외하거나 다른 윤곽을 선택하세요.',
                'Teal marks the boundary. Orange marks through cuts. Tap a hole to exclude it or select another profile.',
              )),
    );
    for (const [id, v] of [
      ['cropPaper', 'crop'],
      ['warpPaper', 'warp'],
      ['calibrate', 'scale'],
    ])
      btn(id).setAttribute('aria-pressed', String(action === v));
    show('refTools', !!action);
    btn('calibrate').disabled = !profile;
    const ready = action === 'warp' ? marks.length === 4 : action === 'scale' && marks.length === 2;
    el('refLabel').parentElement!.hidden = !ready;
    show('refUse', ready);
    text(
      'refLabel',
      action === 'warp'
        ? t('실제 가로/세로 비율 (선택)', 'Actual width/height ratio (optional)')
        : t('실제 거리 · mm', 'Distance · mm'),
    );
    enable(!!result);
  }
  function clearAction() {
    action = '';
    marks = [];
    input('refValue').value = '';
    guide();
    paint();
  }
  function present(model: Item3, stats: ReturnType<typeof analyze>) {
    result = model;
    text('solidSize', dims(stats.dims));
    text(
      'solidStats',
      stats.volume !== null
        ? t('닫힌 메시', 'Closed mesh') +
            '  /  ' +
            fmt(stats.volume, 1) +
            ' mm³  /  ' +
            fmt(stats.count, 0) +
            t(' 삼각형', ' triangles')
        : t('열린 면 · 부피 미확정', 'Open surface · no volume'),
    );
    el('mini3').style.visibility = 'visible';
    try {
      stage().load([model]);
      stage().input.fit();
      stage().render(true);
    } catch {
      text('solidStats', t('미리보기에 WebGL 2가 필요합니다.', 'WebGL 2 required for preview.'));
    }
    enable(true);
  }
  function update() {
    invalidate();
    if (busy || (!profile && !mesh)) return;
    const turn = kind.value === 'turn';
    const unit = sel('nativeUnit').value as Unit;
    const meta: Evidence = {
      source: mesh
        ? 'dwg-mesh'
        : isDwg
          ? 'dwg'
          : !isPdf
            ? 'photo'
            : sel('pathMode').value === 'vector'
              ? 'pdf-vector'
              : 'pdf-pixels',
      page: isPdf ? page.valueAsNumber : undefined,
      view: mesh ? undefined : index + 1,
      scale,
      depth: mesh ? 'mesh' : turn ? 'revolved' : basis,
      method: mesh ? 'mesh' : turn ? 'turn' : 'plate',
      widthMm: width.valueAsNumber,
      thicknessMm: mesh || turn ? undefined : depth.valueAsNumber,
      correctedCircles:
        !turn && edited.size ? [...edited].filter((i) => !skip.has(i)).length : undefined,
      layers: part?.layers,
      unit: isDwg ? unit : undefined,
      notices: native?.notices,
      version: native?.version,
      rectified: base !== original && !isDwg,
      dimensionConflict: ambiguous || undefined,
      trace: !isDwg
        ? { refined: input('preciseScan').checked, skewDegrees: skew, repairedPixels: repaired }
        : undefined,
    };
    show('depthBox', !turn);
    show('boreTools', !isDwg && !turn && !!profile);
    text('widthBasis', names(scale));
    if (ambiguous && scale !== 'manual' && scale !== 'calibrated')
      text('widthBasis', t('치수 후보 중복 · 실측 필요', 'Conflicting sizes · calibrate'));
    text('depthBasis', names(basis));
    paint();
    guide();
    try {
      if (mesh && native) {
        const factor = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }[unit];
        if (!factor) throw Error(t('도면 단위를 선택하세요.', 'Select units.'));
        const m = validate({
          name: file.name,
          format: 'DWG',
          parts: [{ name: 'Model space', xyz: native.faces.map((v) => v * factor) }],
        });
        const stats = analyze(m);
        m.reconstruction = { ...meta, widthMm: stats.dims[0] };
        present(m, stats);
        return;
      }
      if (!profile) return;
      const n = profile.holes.length;
      const blind = [...pockets.keys()].filter((i) => !skip.has(i)).length;
      text(
        'cutCount',
        t('관통부 ', 'Through cuts ') +
          (n - skip.size - blind) +
          ' / ' +
          n +
          (blind ? t(' · 막힌 홈 ', ' · Pockets ') + blind : ''),
      );
      text(
        'toggleCuts',
        n === skip.size ? t('전체 포함', 'Include all') : t('전체 제외', 'Exclude all'),
      );
      btn('toggleCuts').disabled = !n || isDwg;
      el('cutChoices').replaceChildren();
      show('pocketTools', !turn && n > skip.size);
      const previous = opening.value;
      opening.replaceChildren();
      profile.holes.forEach((h, i) => {
        const b = document.createElement('button'),
          mm = width.valueAsNumber / profile!.outer.w;
        b.textContent =
          i +
          1 +
          ' · ' +
          (h.radius ? 'Ø' + fmt(h.w * mm, 2) : fmt(h.w * mm, 2) + ' × ' + fmt(h.h * mm, 2));
        if (pockets.has(i)) {
          b.className = 'blind';
          b.textContent += ' ↓ ' + pockets.get(i);
        }
        if (!skip.has(i)) opening.add(new Option(b.textContent, String(i)));
        if (isDwg) return;
        b.setAttribute('aria-pressed', String(!skip.has(i)));
        b.onclick = () => toggle(i);
        el('cutChoices').append(b);
      });
      if (previous && !skip.has(+previous)) opening.value = previous;
      if (opening.selectedIndex < 0 && opening.length) opening.selectedIndex = 0;
      pocketValue();
      if (!isDwg && !turn) circles();
      const rebuilt = reconstruct(file.name, profile, meta, skip, part, pockets);
      if (!isDwg && !blind) dxf = rebuilt.dxf;
      present(rebuilt.model, rebuilt.stats);
    } catch (e) {
      invalidate(
        (turn
          ? t(
              '가로축 대칭과 내부 구멍을 확인하세요. ',
              'Check horizontal symmetry and internal cuts. ',
            )
          : t('치수와 윤곽을 확인하세요. ', 'Check dimensions and contours. ')) + reason(e),
      );
    }
  }
  function toggle(i: number) {
    if (skip.has(i)) skip.delete(i);
    else skip.add(i);
    update();
  }
  function select(i: number) {
    part = views[i];
    index = i;
    profile = profiles[i] ? { ...profiles[i], holes: profiles[i].holes.slice() } : undefined;
    edited.clear();
    edit.replaceChildren();
    bore.hidden = true;
    bore.open = false;
    skip = new Set();
    pockets.clear();
    sel('profileNo').value = String(i);
    show('pocketTools', false);
    (el('pocketTools') as HTMLDetailsElement).open = false;
    el('cutChoices').replaceChildren();
    show('shapeTools', !!profile);
    if (!profile) {
      invalidate(
        t(
          '닫힌 윤곽을 찾지 못했습니다. 부품만 남도록 여백을 두고 영역을 지정하거나 대비를 조절하세요.',
          'No closed profile. Crop around one view with a margin, or adjust contrast.',
        ),
      );
      clearAction();
      return;
    }
    const hint = hints(profiles, index, labels, paperScale);
    ambiguous = hint.ambiguous;
    width.value = nice(part?.width ?? hint.width);
    depth.value = nice(hint.depth);
    basis = hint.basis;
    scale = isDwg ? 'drawing' : hint.scale;
    if (part) {
      const outer = part.contours[0];
      const side = views.find(
        (p) =>
          p !== part &&
          p.contours.length === 1 &&
          p.height < part!.height * 0.65 &&
          Math.abs(p.width - part!.width) < 0.0001 &&
          Math.abs(p.contours[0].center.x - outer.center.x) < 0.0001,
      );
      depth.value = nice(side?.height ?? 3);
      basis = side ? 'projection' : 'default';
    }
    const shaft = meridian(profile.outer);
    kind.value =
      shaft &&
      shaft.length > 3 &&
      !profile.holes.length &&
      labels.some((l) => /REVOLVE|SHAFT|회전축/i.test(l.value))
        ? 'turn'
        : 'plate';
    clearAction();
    update();
  }
  function detect() {
    if (busy || isDwg) return;
    const vector = sel('pathMode').value === 'vector';
    show('contrastBox', !vector);
    show('pathMode', !!vectors.length && base === original);
    show('traceReview', !vector);
    text('sheetSource', vector ? 'PDF' : isPdf ? t('스캔', 'Scan') : t('사진', 'Photo'));
    try {
      skew = repaired = 0;
      if (vector) {
        const turned = alignVector(vectors, base.width, base.height);
        show('traceReview', turned.degrees !== 0);
        skew = input('preciseScan').checked ? turned.degrees : 0;
        profiles = skew ? turned.profiles : vectors;
        text('traceResult', t('PDF 검출 각도 ', 'PDF tilt ') + fmt(turned.degrees, 2) + '°');
      } else {
        const precise = input('preciseScan').checked;
        const scan = traceScan(
          pixels().data,
          base.width,
          base.height,
          +input('ink').value,
          precise,
        );
        profiles = scan.profiles;
        skew = scan.degrees;
        repaired = scan.repaired;
        text(
          'traceResult',
          precise
            ? t('검출 각도 ', 'Detected tilt ') +
                fmt(skew, 2) +
                '° · ' +
                t('짧은 끊김 보정 ', 'Gap repair ') +
                repaired +
                ' px'
            : t('기본 윤곽 추적', 'Basic tracing'),
        );
      }
      sel('profileNo').replaceChildren(
        ...profiles.map(
          (p, i) =>
            new Option(
              t('윤곽 ', 'Profile ') + (i + 1) + ' · ' + p.holes.length + t('공', ' cuts'),
              String(i),
            ),
        ),
      );
      show('profileNo', profiles.length > 1);
      select(0);
    } catch (e) {
      profiles = [];
      select(0);
      text('restoreError', reason(e));
    }
  }
  function nativeShape() {
    if (!drawing || !native) return;
    const unit = sel('nativeUnit').value as Unit;
    const layers = Array.from(
      el('nativeLayers').querySelectorAll('input:checked'),
      (e) => (e as HTMLInputElement).value,
    );
    scale = 'drawing';
    if (mesh) {
      update();
      return;
    }
    try {
      views = measureViews(drawing, { unit, layers });
      base = sheet(1500, 1060);
      profiles = views.map((p) => dwgProfile(p, base.width, base.height));
      sel('profileNo').replaceChildren(
        ...views.map((p, i) => new Option(i + 1 + ' · ' + dims([p.width, p.height]), String(i))),
      );
      show('profileNo', views.length > 1);
      select(0);
    } catch (e) {
      part = profile = undefined;
      profiles = [];
      views = [];
      show('profileNo', false);
      base = wirePreview(drawing, layers, unit);
      paint();
      show('shapeTools', false);
      show('pocketTools', false);
      invalidate(
        (reason(e).startsWith('Open path')
          ? t(
              '열린 선은 2D로만 표시합니다. 닫힌 외곽선 레이어를 선택하세요. ',
              'Open linework is preview-only. Select a closed profile layer. ',
            )
          : t('단위와 도면 레이어를 확인하세요. ', 'Check units and drawing layers. ')) + reason(e),
      );
    }
  }
  function configureNative(data: NativeDrawing) {
    native = data;
    if (data.unsupported.some((n) => /3DSOLID|BODY|REGION|SURFACE|SUBDIVISION/i.test(n)))
      throw Error(
        t(
          '지원하지 않는 입체가 있습니다. STEP 또는 IGES로 열어 주세요.',
          'Unsupported solid. Open a STEP or IGES export.',
        ),
      );
    drawing = readDXF(data.raw);
    mesh = !!data.faces.length;
    show('paperPane', !mesh);
    show('shapeTools', !mesh);
    el('solidPane').parentElement!.classList.toggle('mesh', mesh);
    sel('nativeUnit').value = drawing.unit ?? '';
    text(
      'nativeNote',
      data.version +
        ' · ' +
        data.entities +
        t('개 객체', ' entities') +
        (data.notices ? t(' · 경고 ', ' · notices ') + data.notices : '') +
        (data.unsupported.length ? ' · ' + data.unsupported.join(', ').slice(0, 110) : ''),
    );
    text('sheetSource', t('DWG 모델 공간', 'DWG model space'));
    el('nativeLayers').replaceChildren();
    if (!mesh)
      for (const [name, records] of drawing.layers) {
        const label = document.createElement('label'),
          check = document.createElement('input');
        check.type = 'checkbox';
        check.value = name;
        check.checked = true;
        check.onchange = nativeShape;
        label.append(check, document.createTextNode(name + ' (' + records.length + ')'));
        el('nativeLayers').append(label);
      }
    nativeShape();
  }
  async function readPage() {
    if (!pdf || session.aborted) return;
    const number = page.valueAsNumber,
      n = ++epoch;
    busy = true;
    invalidate(t('페이지를 분석합니다…', 'Analyzing page…'));
    if (!Number.isInteger(number) || number < 1 || number > pdf.pages) {
      invalidate(t('페이지 번호를 확인하세요.', 'Check page number.'));
      return;
    }
    try {
      const result = await pdf.render(number);
      if (session.aborted || epoch !== n) return;
      original = base = result.canvas;
      labels = result.labels;
      vectors = result.vectors;
      paperScale = result.scale;
      sel('pathMode').value = vectors.length ? 'vector' : 'pixels';
      busy = false;
      detect();
    } catch (e) {
      if (!session.aborted && epoch === n) invalidate(reason(e));
    }
  }
  function mapped(e: MouseEvent): Pt | undefined {
    const b = canvas.getBoundingClientRect(),
      s = Math.min(b.width / canvas.width, b.height / canvas.height);
    const x = (e.clientX - b.left - b.width / 2) / s + canvas.width / 2,
      y = (e.clientY - b.top - b.height / 2) / s + canvas.height / 2;
    if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height) return [x, y];
  }
  function crop() {
    const [a, b] = marks,
      x = Math.min(a[0], b[0]),
      y = Math.min(a[1], b[1]),
      w = Math.abs(a[0] - b[0]),
      h = Math.abs(a[1] - b[1]);
    if (w < 40 || h < 40) {
      clearAction();
      text('restoreError', t('넓게 선택하세요.', 'Select a larger area.'));
      return;
    }
    const c = sheet(w, h);
    c.getContext('2d')!.drawImage(base, x, y, w, h, 0, 0, w, h);
    labels = labels.map((l) => ({ ...l, x: l.x - x, y: l.y - y }));
    base = c;
    sel('pathMode').value = 'pixels';
    detect();
  }
  return new Promise((resolve) => {
    let done = false;
    function finish(item?: Item3) {
      if (done) return;
      if (item && !isDwg) references.set(item, original);
      done = true;
      signal.removeEventListener('abort', cancel);
      controller.abort();
      preview?.load([]);
      dialog.oncancel = null;
      if (dialog.open) dialog.close();
      canvas.width = canvas.height = 1;
      for (const node of dialog.querySelectorAll<HTMLElement>('button,input,select,canvas')) {
        node.onclick = node.onchange = node.oninput = null;
      }
      el('cutChoices').replaceChildren();
      el('nativeLayers').replaceChildren();
      resolve(item);
    }
    function cancel() {
      finish();
    }
    signal.addEventListener('abort', cancel, { once: true });
    dialog.oncancel = (e) => {
      e.preventDefault();
      cancel();
    };
    btn('cancelRestore').onclick = cancel;
    apply.onclick = () => {
      if (result && !apply.disabled) finish(result);
    };
    save.onclick = () => {
      if (!dxf || save.disabled) return;
      const url = URL.createObjectURL(new Blob([dxf], { type: 'image/vnd.dxf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'CutDiff-profile.dxf';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    };
    page.oninput = () => {
      busy = true;
      epoch++;
      invalidate();
    };
    page.onchange = () => void readPage();
    sel('nativeUnit').onchange = nativeShape;
    btn('restoreFit').onclick = () => preview?.input.fit();
    input('ink').onchange = detect;
    input('preciseScan').checked = true;
    input('preciseScan').onchange = () => {
      const w = width.value,
        d = depth.value,
        keepWidth = scale === 'manual',
        keepDepth = basis === 'manual';
      const position = index;
      detect();
      if (!profile || index !== position) return;
      if (keepWidth) {
        width.value = w;
        scale = 'manual';
      }
      if (keepDepth) {
        depth.value = d;
        basis = 'manual';
      }
      if (keepWidth || keepDepth) update();
    };
    show('traceReview', false);
    input('ink').value = '28';
    sel('pathMode').onchange = detect;
    sel('profileNo').onchange = () => select(+sel('profileNo').value);
    kind.onchange = update;
    width.oninput = () => {
      scale = 'manual';
      if (basis === 'projection' && profile && width.valueAsNumber > 0)
        depth.value = nice(hints(profiles, index, [], width.valueAsNumber / profile.outer.w).depth);
      update();
    };
    depth.oninput = () => {
      basis = 'manual';
      update();
    };
    opening.onchange = pocketValue;
    edit.onchange = boreValues;
    btn('boreSet').onclick = () => {
      if (!profile || isDwg || action || busy || kind.value !== 'plate') return;
      const previous = profile.holes.slice();
      const i = +edit.value < 0 ? previous.length : +edit.value;
      const fields = ['boreX', 'boreY', 'boreDiameter'].map((k) => [k, input(k).value]);
      const old = edited.has(i);
      try {
        profile.holes[i] = openingCircle(
          profile.outer,
          width.valueAsNumber,
          input('boreX').valueAsNumber,
          input('boreY').valueAsNumber,
          input('boreDiameter').valueAsNumber,
        );
        edited.add(i);
        update();
        if (!result) throw Error(el('restoreError').textContent ?? '');
        circles(String(i));
        opening.value = String(i);
        pocketValue();
      } catch {
        profile.holes = previous;
        if (!old) edited.delete(i);
        update();
        for (const [k, v] of fields) input(k).value = v;
        text(
          'restoreError',
          t(
            '적용하지 않았습니다. 중심과 지름, 다른 윤곽과의 겹침을 확인하세요.',
            'Edit skipped. Check the centre, diameter and clearance from other contours.',
          ),
        );
      }
    };
    btn('boreUndo').onclick = () => {
      if (!profile || isDwg) return;
      profile.holes = profiles[index].holes.slice();
      for (const i of edited)
        if (i >= profile.holes.length) {
          pockets.delete(i);
          skip.delete(i);
        }
      edited.clear();
      update();
    };
    btn('usePocket').onclick = () => {
      const d = pocketDepth.valueAsNumber;
      if (!(d > 0 && d < depth.valueAsNumber)) {
        text(
          'restoreError',
          t(
            '홈 깊이는 0보다 크고 판 두께보다 작아야 합니다.',
            'Depth must be positive and smaller than the plate thickness.',
          ),
        );
        return;
      }
      pockets.set(+opening.value, d);
      update();
    };
    btn('through').onclick = () => {
      pockets.delete(+opening.value);
      update();
    };
    btn('toggleCuts').onclick = () => {
      if (profile) {
        skip =
          skip.size === profile.holes.length ? new Set() : new Set(profile.holes.map((_, i) => i));
        update();
      }
    };
    for (const [id, v] of [
      ['cropPaper', 'crop'],
      ['warpPaper', 'warp'],
      ['calibrate', 'scale'],
    ])
      btn(id).onclick = () => {
        if (busy) return;
        const stop = action === v;
        clearAction();
        if (!stop) {
          action = v;
          guide();
          paint();
        }
      };
    btn('refCancel').onclick = clearAction;
    btn('resetPaper').onclick = () => {
      base = original;
      input('ink').value = '28';
      sel('pathMode').value = vectors.length ? 'vector' : 'pixels';
      if (pdf) void readPage();
      else detect();
    };
    canvas.onclick = (e) => {
      const raw = mapped(e);
      const p =
        raw && !action ? rotatePoint(raw, (-skew * Math.PI) / 180, base.width, base.height) : raw;
      if (!p || busy || isDwg) return;
      if (action) {
        if (marks.length === (action === 'warp' ? 4 : 2)) marks = [];
        marks.push(p);
        paint();
        guide();
        if (action === 'crop' && marks.length === 2) crop();
        return;
      }
      const i = profile?.holes.findIndex((r) => inside(p, r)) ?? -1;
      if (profile && bore.open && !bore.hidden && inside(p, profile.outer)) {
        if (i >= 0 && profile.holes[i].radius && !skip.has(i)) {
          edit.value = String(i);
          boreValues();
        } else if (i < 0) {
          const o = profile.outer,
            k = width.valueAsNumber / o.w;
          input('boreX').value = nice((p[0] - o.x + o.w / 2) * k);
          input('boreY').value = nice((o.y + o.h / 2 - p[1]) * k);
        }
        return;
      }
      if (i >= 0) {
        toggle(i);
        return;
      }
      const next = profiles.findIndex(({ outer }) => inside(p, outer));
      if (next >= 0 && next !== index) select(next);
    };
    btn('refUse').onclick = () => {
      const v = input('refValue').valueAsNumber;
      try {
        if (action === 'scale' && profile && marks.length === 2) {
          const dist = distance(...(marks as [Pt, Pt]));
          if (!(dist > 3 && v > 0))
            throw Error(t('거리와 두 점을 확인하세요.', 'Check reference distance and points.'));
          width.value = nice((v * profile.outer.w) / dist);
          scale = 'calibrated';
          if (basis === 'projection')
            depth.value = nice(hints(profiles, index, [], v / dist).depth);
          clearAction();
          update();
        } else if (action === 'warp' && marks.length === 4) {
          const image = rectify(
            pixels().data,
            base.width,
            base.height,
            marks,
            Number.isFinite(v) ? v : undefined,
          );
          base = sheet(image.width, image.height);
          base
            .getContext('2d')!
            .putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
          labels = [];
          paperScale = 0;
          sel('pathMode').value = 'pixels';
          detect();
        }
      } catch (e) {
        text('restoreError', reason(e));
      }
    };
    el('solidPane').parentElement!.classList.remove('mesh');
    text('restoreName', file.name);
    text('sheetSource', '');
    text('paperGuide', '');
    text('nativeNote', '');
    canvas.width = 800;
    canvas.height = 600;
    btn('calibrate').disabled = true;
    show('shapeTools', false);
    show('pocketTools', false);
    show('choosePage', false);
    show('nativeTools', isDwg);
    show('traceTools', !isDwg);
    show('paperPane', true);
    show('refTools', false);
    show('profileNo', false);
    show('pathMode', false);
    show('profileSave', !isDwg);
    width.readOnly = isDwg;
    sel('pathMode').value = 'pixels';
    busy = true;
    invalidate(t('기기에서 도면을 분석합니다…', 'Reading locally…'));
    dialog.showModal();
    dialog.scrollTop = 0;
    void (async () => {
      if (isDwg) {
        const data = await nativeDrawing(file, session);
        if (session.aborted) return;
        busy = false;
        configureNative(data);
      } else if (isPdf) {
        pdf = await pdfSource(file, session);
        if (session.aborted) return;
        show('choosePage', true);
        page.value = '1';
        page.max = String(pdf.pages);
        text('sheetTotal', '/ ' + pdf.pages);
        await readPage();
      } else {
        const c = await imageSheet(file);
        if (session.aborted) return;
        original = base = c;
        busy = false;
        detect();
      }
    })().catch((e) => {
      if (!session.aborted) {
        busy = true;
        invalidate(t('이 파일을 열 수 없습니다. ', 'Cannot open file. ') + reason(e));
      }
    });
  });
}
