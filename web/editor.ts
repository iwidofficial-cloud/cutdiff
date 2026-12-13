import { Vector3 } from 'three';
import { plans, type Plan } from './draft.ts';
import { analyze, plates, type Item3 } from './mesh.ts';
import { factors, History, inspectChange, modify, type Parameter } from './modify.ts';
import { t } from './report.ts';
import type { Display } from './scene.ts';

const el = (id: string) => document.getElementById(id)!;
const input = (id: string) => el(id) as HTMLInputElement;
const button = (id: string) => el(id) as HTMLButtonElement;
const labels = ['x', 'y', 'z', 'diameter', 'depth'] as const;
const clean = (n: number) => String(+n.toPrecision(8));
type Stats = ReturnType<typeof analyze>;
type Revision = { model: Item3; stats: Stats };
export function createEditor(
  state: Display,
  read: () => Revision,
  apply: (v: Revision) => void,
  preview: (v: Vector3) => void,
) {
  const strip = el('liveDims'),
    content = el('draftContent'),
    message = el('liveResult');
  const target = el('activeCut') as HTMLSelectElement,
    plan = el('draftPlan') as HTMLSelectElement;
  const link = button('linkDims'),
    undo = button('undoDim'),
    redo = button('redoDim');
  const inputs = ['dimX', 'dimY', 'dimZ', 'dimD', 'dimT'].map(input);
  let history = [new History(), new History()];
  let floating: HTMLInputElement | undefined;
  function dock() {
    if (!floating) return;
    floating.classList.remove('onPaper');
    floating.style.removeProperty('left');
    floating.style.removeProperty('top');
    floating.parentElement!.removeAttribute('data-value');
    floating = undefined;
  }
  function position() {
    if (!floating || !Object.hasOwn(plans, plan.value)) return;
    const axes = plans[plan.value as Plan];
    const selector =
      cut < 0
        ? '[data-dimension="' +
          (inputs.indexOf(floating) === axes[0] ? 'horizontal' : 'vertical') +
          '"] text'
        : '[data-opening="' + cut + '"] circle';
    const anchor = content.querySelector(selector);
    if (!anchor) {
      dock();
      return;
    }
    const b = el('draftBoard').getBoundingClientRect(),
      a = anchor.getBoundingClientRect();
    const area = el('draftSurface').getBoundingClientRect();
    const left = Math.max(5, Math.min(b.width - 103, a.left + a.width / 2 - b.left - 49));
    const top = Math.max(
      area.top - b.top + 2,
      Math.min(area.bottom - b.top - 36, a.top + a.height / 2 - b.top - 17 - (cut >= 0 ? 32 : 0)),
    );
    floating.style.left = left + 'px';
    floating.style.top = top + 'px';
    floating.parentElement!.dataset.value = floating.value;
  }
  new ResizeObserver(position).observe(el('draftSurface'));
  new MutationObserver(position).observe(content, { attributes: true, attributeFilter: ['style'] });
  let revision = -1,
    linked = false,
    cut = -1,
    waiting = 0,
    timer = 0,
    stretched = false;
  let session:
    | { key: Parameter; start: Revision; value: number; field: HTMLInputElement }
    | undefined;
  function status(s = '', bad = false) {
    clearTimeout(timer);
    message.hidden = !s;
    message.textContent = s;
    message.classList.toggle('bad', bad);
    if (s && !bad)
      timer = window.setTimeout(() => {
        message.hidden = true;
      }, 2500);
  }
  function buttons() {
    const stack = history[state.active];
    undo.disabled = !(stack.past.length || (session && session.start.model !== read().model));
    redo.disabled = !stack.future.length || !!session;
    undo.title = t('치수 실행 취소', 'Undo size edit');
    redo.title = t('치수 다시 실행', 'Redo size edit');
    link.title = t('전체 비율 유지', 'Scale all axes proportionally');
    link.setAttribute('aria-pressed', String(linked));
  }
  function fields() {
    const { model, stats } = read();
    const hole = model.openings?.[cut];
    const values = hole ? [hole.x, hole.y, undefined, hole.diameter, hole.depth ?? 0] : stats.dims;
    const names = hole
      ? [
          t('중심 X', 'Centre X'),
          t('중심 Y', 'Centre Y'),
          '',
          t('지름', 'Diameter'),
          t('윗면부터 깊이 · 0 = 관통', 'Depth from top · 0 = through'),
        ]
      : [
          t('전체 가로', 'Overall width'),
          t('전체 세로', 'Overall length'),
          t('전체 높이', 'Overall height'),
        ];
    inputs.forEach((f, i) => {
      const value = values[i];
      f.parentElement!.hidden = value === undefined;
      f.disabled = value === undefined || (!hole && !value);
      f.title = (names[i] ?? '') + ' · mm';
      f.setAttribute('aria-label', f.title);
      if (f !== session?.field) f.value = value === undefined ? '' : clean(value);
    });
    link.hidden = !!hole;
    target.value = String(cut);
    strip.classList.toggle('feature', !!hole);
    for (const node of content.querySelectorAll<SVGGElement>('[data-opening]'))
      node.classList.toggle('chosen', Number(node.dataset.opening) === cut);
    buttons();
  }
  function makeLive(node: SVGElement, name: string, action: () => void) {
    node.setAttribute('data-live', '');
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', name);
    node.setAttribute('tabindex', '0');
    node.onclick = (e) => {
      e.stopPropagation();
      action();
    };
    node.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        action();
      }
    };
  }
  function choose(index: number, field: number) {
    if (floating) floating.blur();
    finish(false);
    dock();
    cut = index;
    fields();
    const f = inputs[field];
    if (!f.disabled) {
      dock();
      floating = f;
      f.classList.add('onPaper');
      position();
      f.focus({ preventScroll: true });
      f.select();
    }
  }
  function annotate() {
    if (strip.hidden || !Object.hasOwn(plans, plan.value)) return;
    const { model } = read();
    const axes = plans[plan.value as Plan];
    for (const group of content.querySelectorAll<SVGGElement>('g[data-dimension]')) {
      const i = axes[group.dataset.dimension === 'vertical' ? 1 : 0];
      const text = group.querySelector('text')!;
      if (text.hasAttribute('data-live')) continue;
      const x = Number(text.getAttribute('x')),
        w = Math.max(64, (text.textContent?.length ?? 1) * 14 + 22);
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      const attrs = {
        x: x - w / 2,
        y: -32,
        width: w,
        height: 32,
        rx: 7,
        fill: '#d2f4f3',
        stroke: '#268497',
      };
      for (const [k, v] of Object.entries(attrs)) rect.setAttribute(k, String(v));
      group.insertBefore(rect, text);
      text.setAttribute('stroke', 'none');
      text.setAttribute('y', '-9');
      const go = () => choose(-1, i);
      makeLive(
        text,
        t('치수 편집 ', 'Edit dimension ') + 'XYZ'[i] + ' ' + text.textContent + ' mm',
        go,
      );
      rect.setAttribute('data-live', '');
      rect.onclick = go;
    }
    if (!plates.has(model)) return;
    for (const g of content.querySelectorAll<SVGGElement>('g[data-opening]')) {
      const id = Number(g.dataset.opening);
      if (g.hasAttribute('data-live')) continue;
      const hit = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      hit.setAttribute('r', '13');
      hit.setAttribute('fill', 'transparent');
      g.prepend(hit);
      makeLive(g, t('구멍 수정 H', 'Edit opening H') + (id + 1), () =>
        choose(id, model.openings![id].diameter ? 3 : 0),
      );
    }
    position();
  }
  function refresh() {
    if (revision !== state.active) {
      cut = -1;
      revision = state.active;
      status();
    }
    strip.hidden = state.isolate >= 0;
    if (strip.hidden) {
      buttons();
      return;
    }
    const { model } = read();
    const count = plates.has(model) ? (model.openings?.length ?? 0) : 0;
    if (cut >= count) cut = -1;
    target.hidden = !count;
    if (target.length !== count + 1)
      target.replaceChildren(
        new Option('', '-1'),
        ...Array.from({ length: count }, (_, i) => new Option('H' + (i + 1), String(i))),
      );
    target.options[0].text = t('외곽', 'Size');
    target.title = t('외곽 또는 구멍 편집', 'Edit size or opening');
    fields();
    annotate();
    position();
  }
  function resetPreview() {
    if (stretched) {
      preview(new Vector3(1, 1, 1));
      stretched = false;
    }
  }
  function flush() {
    if (!session || !waiting) return;
    clearTimeout(waiting);
    waiting = 0;
    const { start, field, key, value } = session;
    try {
      const m = modify(start.model, start.stats.dims, { key, value, opening: cut, linked });
      const stats = inspectChange(start.model, m);
      stretched = false;
      apply({ model: m, stats });
      field.removeAttribute('aria-invalid');
      const delta = value - initial(start, key);
      status(
        (cut < 0
          ? 'XYZ'[labels.indexOf(key)]
          : 'H' + (cut + 1) + ' · ' + ['X', 'Y', '', 'Ø', '↧'][labels.indexOf(key)]) +
          '   ' +
          (delta > 0 ? '+' : '') +
          +delta.toFixed(4) +
          ' mm  ·  ' +
          t('3D 반영', '3D updated'),
      );
    } catch (e) {
      resetPreview();
      field.setAttribute('aria-invalid', 'true');
      status(
        e instanceof Error && e.message === 'Depth'
          ? t('홈 깊이는 두께보다 작게 입력하세요.', 'Depth must be less than thickness.')
          : t(
              '외곽과 구멍의 겹침 또는 치수를 확인하세요.',
              'Check dimensions and opening clearance.',
            ),
        true,
      );
    }
  }
  function initial(start: Revision, key: Parameter) {
    return cut < 0
      ? start.stats.dims[labels.indexOf(key)]
      : Number(start.model.openings![cut][key as 'x' | 'y' | 'depth' | 'diameter'] ?? 0);
  }
  function finish(cancel: boolean) {
    if (!session) return;
    if (!cancel) flush();
    clearTimeout(waiting);
    waiting = 0;
    resetPreview();
    const { field, start } = session;
    session = undefined;
    const invalid = field.hasAttribute('aria-invalid');
    field.removeAttribute('aria-invalid');
    if (cancel || invalid) {
      if (start.model !== read().model) apply(start);
      status(t('변경 취소 · 이전 치수 유지', 'Cancelled · previous dimensions retained'));
    } else if (start.model !== read().model) history[state.active].save(start.model);
    fields();
  }
  function onInput(field: HTMLInputElement, key: Parameter) {
    if (!session || session.field !== field) {
      finish(false);
      session = { start: read(), key, field, value: 0 };
    }
    clearTimeout(waiting);
    waiting = 0;
    const value = field.valueAsNumber;
    if (!Number.isFinite(value) || value < (key === 'depth' ? 0 : 0.0001) || value > 1000000) {
      resetPreview();
      field.setAttribute('aria-invalid', 'true');
      status(t('유효한 mm 값을 입력하세요.', 'Enter a valid size in mm.'), true);
      return;
    }
    field.removeAttribute('aria-invalid');
    session.value = value;
    const { start } = session;
    if (cut < 0 && !state.explode && state.cut === null && (!plates.has(start.model) || linked)) {
      const factor = factors(start.stats.dims, { key, value, opening: cut, linked });
      factor.multiply(
        new Vector3(...start.stats.dims.map((d, i) => (d ? d / read().stats.dims[i] : 1))),
      );
      if (factor.toArray().every((k) => k > 0.08 && k < 3)) {
        stretched = true;
        preview(factor);
      } else resetPreview();
    }
    waiting = window.setTimeout(flush, 75);
  }
  function step(forward: boolean) {
    finish(false);
    const model = history[state.active].step(read().model, forward);
    if (model) {
      apply({ model, stats: analyze(model) });
      status(forward ? t('다시 실행', 'Redone') : t('실행 취소', 'Undone'));
    }
  }
  for (const [i, field] of inputs.entries()) {
    const key = labels[i];
    field.oninput = () => {
      onInput(field, key);
      position();
    };
    field.onblur = () => {
      dock();
      finish(false);
    };
    field.onfocus = () => {
      field.select();
      status(
        cut >= 0
          ? t('좌측 하단 기준 · 깊이 0 = 관통', 'Lower-left origin · depth 0 = through')
          : linked
            ? t('모든 축 비율 유지', 'Proportional scaling')
            : plates.has(read().model)
              ? t('구멍 위치와 크기 고정', 'Opening positions and sizes stay fixed')
              : t('한 축만 조정 · Esc 취소', 'Single axis · Esc cancels'),
      );
    };
    field.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(e.key === 'Escape');
        field.blur();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const v =
          field.valueAsNumber +
          (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1 : e.altKey ? 0.01 : 0.1);
        if (Number.isFinite(v) && v >= Number(field.min)) {
          field.value = clean(v);
          onInput(field, key);
          position();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (session) finish(true);
        else step(e.shiftKey);
      }
    };
  }
  el('draftSurface').addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && e.target.closest('[data-live]')) e.preventDefault();
  });
  plan.addEventListener('change', () => {
    dock();
    annotate();
  });
  button('ghostEdges').addEventListener('click', () => annotate());
  target.onchange = () => {
    cut = Number(target.value);
    fields();
    status(
      cut >= 0 ? t('좌측 하단 기준 · 깊이 0 = 관통', 'Lower-left origin · depth 0 = through') : '',
    );
  };
  link.onclick = () => {
    linked = !linked;
    buttons();
    status(linked ? t('전체 비율 유지', 'Proportional scaling') : t('축별 편집', 'Single axis'));
  };
  undo.onclick = () => step(false);
  redo.onclick = () => step(true);
  return {
    refresh,
    finish,
    reset() {
      dock();
      finish(true);
      history = [new History(), new History()];
      revision = -1;
      cut = -1;
      status();
    },
    save(m: Item3) {
      history[state.active].save(m);
      buttons();
    },
  };
}
