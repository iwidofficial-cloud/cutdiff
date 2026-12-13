import { crossSection, drawing, project, sheetSVG, type Plan } from './draft.ts';
import { references, type Item3 } from './mesh.ts';
import type { Display } from './scene.ts';
import { ko, t } from './report.ts';

const byId = (id: string) => document.getElementById(id)!;
const button = (id: string) => byId(id) as HTMLButtonElement;
export function createBoard(
  save: (name: string, data: string, mime: string) => void,
  focusPart: (id: number) => void,
) {
  const surface = byId('draftSurface'),
    content = byId('draftContent'),
    panel = byId('draftBoard'),
    select = byId('draftPlan') as HTMLSelectElement;
  const ghost = button('ghostEdges'),
    output = button('vectorSave'),
    home = button('planHome');
  let current: Item3 | undefined,
    reference: HTMLCanvasElement | undefined,
    side = 0,
    focus = -1,
    hidden = false,
    zoom = 1,
    x = 0,
    y = 0;
  let last = '',
    level: number | undefined,
    axis: Display['cut'] = null,
    drag = false,
    start: [number, number] | undefined;
  function offset() {
    const limit = (n: number, range: number) => Math.min(range, Math.max(-range, n));
    x = limit(x, (surface.clientWidth * (zoom - 0.75)) / 2);
    y = limit(y, (surface.clientHeight * (zoom - 0.75)) / 2);
    content.style.transform = `translate(${x}px,${y}px) scale(${zoom})`;
    home.textContent = Math.round(zoom * 100) + '%';
  }
  function magnify(by: number, cx = 0, cy = 0) {
    const prev = zoom;
    zoom = Math.max(1, Math.min(16, zoom * by));
    x = cx + ((x - cx) * zoom) / prev;
    y = cy + ((y - cy) * zoom) / prev;
    offset();
  }
  function reset() {
    zoom = 1;
    x = y = 0;
    offset();
  }
  function draw() {
    if (!current || panel.hidden) return;
    const view = select.value,
      key = [view, hidden, focus, ko, view === 'section' ? axis + ' ' + level : ''].join('/');
    if (last === key) return;
    last = key;
    content.replaceChildren();
    ghost.disabled = view === 'section' || view === 'source';
    const tab = byId('drawingRevision');
    tab.textContent = side ? 'B' : 'A';
    tab.className = 'tag' + side;
    byId('drawingName').textContent =
      current.name + (view === 'source' ? '  /  ' + t('입력 도면', 'SOURCE') : '  /  mm');
    try {
      if (view === 'source' && reference) {
        const copy = document.createElement('canvas');
        copy.width = reference.width;
        copy.height = reference.height;
        copy.getContext('2d')!.drawImage(reference, 0, 0);
        content.append(copy);
      } else {
        const section = view === 'section' && axis !== null && level !== undefined;
        const d = section ? crossSection(current, axis!, level!) : project(current, view as Plan);
        content.innerHTML = drawing(d, hidden, focus);
      }
    } catch (e) {
      content.textContent =
        e instanceof Error && e.message === 'Empty section'
          ? t('이 위치에는 교선이 없습니다.', 'No intersection here.')
          : t(
              '표시 범위를 초과했습니다. 3D에서 부품 하나를 선택하세요.',
              'Projection too large. Isolate a component in 3D.',
            );
    }
  }
  ghost.onclick = () => {
    hidden = !hidden;
    ghost.setAttribute('aria-pressed', String(hidden));
    draw();
  };
  output.onclick = () => {
    if (!current) return;
    try {
      save(
        'CutDiff-' + (side ? 'B' : 'A') + '-sheet.svg',
        sheetSVG(current, side ? 'B' : 'A', hidden),
        'image/svg+xml',
      );
    } catch {
      byId('alert3').textContent = t(
        '도면이 너무 복잡해 저장하지 못했습니다.',
        'Drawing too complex to export.',
      );
    }
  };
  select.onchange = () => {
    reset();
    draw();
  };
  home.onclick = reset;
  button('planPlus').onclick = () => magnify(1.3);
  button('planMinus').onclick = () => magnify(1 / 1.3);
  surface.onwheel = (e) => {
    e.preventDefault();
    const b = surface.getBoundingClientRect();
    magnify(
      Math.exp(-e.deltaY * 0.0018),
      e.clientX - b.left - b.width / 2,
      e.clientY - b.top - b.height / 2,
    );
  };
  surface.onpointerdown = (e) => {
    if (e.target instanceof Element && e.target.closest('[data-live]')) return;
    if (start) return;
    start = [e.clientX - x, e.clientY - y];
    drag = false;
    surface.setPointerCapture(e.pointerId);
    surface.focus({ preventScroll: true });
  };
  surface.onpointermove = (e) => {
    if (!start || !surface.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - start[0],
      dy = e.clientY - start[1];
    if (Math.hypot(dx - x, dy - y) > 3) drag = true;
    if (drag) {
      x = dx;
      y = dy;
      offset();
    }
  };
  surface.onpointercancel = surface.onlostpointercapture = () => {
    start = undefined;
  };
  surface.onpointerup = (e) => {
    if (!start) return;
    start = undefined;
    if (!drag && select.value !== 'source') {
      const body = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<SVGGElement>('g[data-body]');
      if (body && content.contains(body) && !single) focusPart(+body.dataset.body!);
    }
  };
  surface.ondblclick = (e) => {
    if (!(e.target instanceof Element && e.target.closest('[data-live]')))
      zoom === 1 ? magnify(2) : reset();
  };
  surface.onkeydown = (e) => {
    if (e.key === '0' || e.key === 'Home') reset();
    else if (['+', '=', '-'].includes(e.key)) magnify(e.key === '-' ? 0.8 : 1.25);
    else return;
    e.preventDefault();
  };
  let linkedSource: Item3 | undefined;
  let single: Item3 | undefined,
    model: Item3 | undefined,
    index = -1;
  return (items: Item3[], state: Display, source: Item3[], z?: number) => {
    const on = state.layout === 'drawing';
    panel.hidden = !on;
    byId('viewShell').classList.toggle('paired', on);
    byId('revisionSelect').hidden = !on;
    if (!on) return;
    const m = items[state.active];
    if (model !== m || index !== state.isolate) {
      const indexBefore = index;
      model = m;
      index = state.isolate;
      single = index < 0 ? undefined : { ...m, parts: [m.parts[index]], name: m.parts[index].name };
      current = single ?? m;
      reference = single ? undefined : references.get(source[state.active]);
      const src = select.querySelector<HTMLOptionElement>('[value=source]')!;
      src.hidden = src.disabled = !reference;
      if (select.value === 'source' && !reference) select.value = 'top';
      last = '';
      if (linkedSource !== source[state.active] || index !== indexBefore) reset();
      linkedSource = source[state.active];
    }
    const cut = select.querySelector<HTMLOptionElement>('[value=section]')!;
    cut.hidden = cut.disabled = state.cut === null;
    if (state.cut !== null && axis === null) select.value = 'section';
    if (state.cut === null && select.value === 'section') select.value = 'top';
    if (side !== state.active) last = '';
    side = state.active;
    focus = single ? 0 : state.focus;
    axis = state.cut;
    level = z;
    draw();
  };
}

// Export the complete current drawing beside the current 3D camera view.
// A PDF/photo is used only when the user explicitly chooses the Source pane.
export async function reviewPNG(
  draft: SVGSVGElement | HTMLCanvasElement,
  render: string,
  name: string,
  revision: string,
) {
  const page = document.createElement('canvas');
  page.width = 2400;
  page.height = 1230;
  const ctx = page.getContext('2d')!;
  ctx.fillStyle = '#132433';
  ctx.fillRect(0, 0, page.width, page.height);
  ctx.fillStyle = '#80e3d5';
  ctx.font = 'bold 34px monospace';
  ctx.fillText('IWID  /  CutDiff     ' + revision, 48, 62);
  ctx.fillStyle = '#f2f7ff';
  ctx.textAlign = 'right';
  ctx.font = '32px monospace';
  ctx.fillText(name, 2352, 62, 1650);
  ctx.fillStyle = '#f1f7fb';
  ctx.fillRect(0, 98, 1170, 1064);
  ctx.fillStyle = '#142330';
  ctx.fillRect(1170, 98, 1230, 1064);
  function place(img: HTMLCanvasElement | HTMLImageElement, x: number, width: number) {
    const k = Math.min(width / img.width, 1064 / img.height);
    ctx.drawImage(
      img,
      x + (width - img.width * k) / 2,
      98 + (1064 - img.height * k) / 2,
      img.width * k,
      img.height * k,
    );
  }
  if (draft instanceof HTMLCanvasElement) place(draft, 0, 1170);
  else {
    const svg = draft.cloneNode(true) as SVGSVGElement;
    svg.setAttribute('width', '1200');
    svg.setAttribute('height', '1092');
    // Scale the strokes with the print resolution.
    for (const p of svg.querySelectorAll('[vector-effect]')) {
      p.removeAttribute('vector-effect');
      const scale = p
        .parentElement!.parentElement!.getAttribute('transform')
        ?.match(/scale\((.+?)\)/);
      if (scale)
        p.setAttribute(
          'stroke-width',
          String(Number(p.getAttribute('stroke-width')) / Number(scale[1])),
        );
    }
    const img = new Image();
    img.src =
      'data:image/svg+xml;charset=utf-8,' +
      encodeURIComponent(new XMLSerializer().serializeToString(svg));
    await img.decode();
    place(img, 0, 1170);
  }
  const model = new Image();
  model.src = render;
  await model.decode();
  place(model, 1170, 1230);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#afc9db';
  ctx.font = '23px monospace';
  ctx.fillText(
    'DESIGN REVIEW    /    ' +
      (draft instanceof HTMLCanvasElement ? 'SOURCE' : 'PROJECTION') +
      '   +   3D         mm     ·     NTS     ·     VERIFY DIMENSIONS',
    48,
    1207,
  );
  return new Promise<Blob>((ok, fail) => page.toBlob((v) => (v ? ok(v) : fail(Error('PNG')))));
}
