import {
  AmbientLight,
  Box3,
  BufferGeometry,
  Color,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  EquirectangularReflectionMapping,
  Float32BufferAttribute,
  FloatType,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  Plane,
  Raycaster,
  RGBAFormat,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  Matrix4,
} from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { controls } from './camera.ts';
import { bounds, geometry, section, type Axis, type Item3 } from './mesh.ts';
import { translation, type Field } from './spatial.ts';
import { fmt } from './view.ts';
import { extensionLines } from './extents.ts';

function studioLight() {
  // Broad photographic light panels reflected by machined surfaces. Generated locally.
  const w = 512,
    h = 256,
    data = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w,
        v = y / h,
        i = (y * w + x) * 4;
      const panel = (a: number, b: number, s: number, t: number) =>
        Math.exp(-(((u - a) / s) ** 8 + ((v - b) / t) ** 6));
      const l =
        0.16 +
        0.18 * v +
        panel(0.23, 0.69, 0.12, 0.14) * 3.7 +
        panel(0.42, 0.64, 0.02, 0.3) * 4.4 +
        panel(0.81, 0.34, 0.08, 0.15) * 2.4 +
        panel(0.61, 0.76, 0.12, 0.055) * 4 +
        panel(0.14, 0.23, 0.075, 0.06) * 1.2 +
        panel(0.69, 0.46, 0.23, 0.014) * 1.9;
      data[i] = l * 0.97;
      data[i + 1] = l;
      data[i + 2] = l * 1.05;
      data[i + 3] = 1;
    }
  const tex = new DataTexture(data, w, h, RGBAFormat, FloatType);
  tex.mapping = EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}
export interface Display {
  layout: string;
  style: string;
  finish: number;
  metal: number | null;
  explode: number;
  cut: Axis | null;
  fraction: number;
  center: boolean;
  isolate: number;
  focus: number;
  active: number;
  measure: boolean;
  snap: boolean;
  tolerance: number;
  split?: number;
  dimensions?: boolean;
}
export type Pick = { side: number; index: number; point: Vector3 };
export function createStage(el: HTMLElement, state: Display, select: (p: Pick) => void) {
  const canvas = document.createElement('canvas');
  el.replaceChildren(canvas);
  const context = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  if (!context) throw Error('WebGL 2');
  const renderer = new WebGLRenderer({
    canvas,
    context,
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  });
  renderer.setClearColor(0x000000, 0);
  renderer.localClippingEnabled = true;
  const overlay = document.createElement('div');
  overlay.className = 'overlay3';
  el.append(overlay);
  canvas.addEventListener('webglcontextrestored', () => render());
  const camera = new OrthographicCamera(),
    scene = new Scene();
  const env = studioLight();
  scene.environment = env;
  const key = new DirectionalLight(0xfff5e0, 1.55),
    rim = new DirectionalLight(0xdcefff, 1.6);
  key.position.set(-3, 5, 7);
  rim.position.set(5, -3, 1);
  scene.add(key, rim, new AmbientLight(0xd9ecff, 0.46));
  const plane = new Plane(),
    ray = new Raycaster();
  let items: Item3[] = [],
    marks: Pick[] = [],
    fields: Field[] | undefined;
  const clipping = [plane];
  const divider = document.createElement('div');
  divider.className = 'divider3';
  let wipe = false,
    turning = false;
  const handle = document.createElement('div');
  handle.className = 'curtain3';
  handle.tabIndex = 0;
  handle.hidden = true;
  handle.setAttribute('role', 'slider');
  handle.setAttribute('aria-label', 'A / B');
  handle.setAttribute('aria-valuemin', '5');
  handle.setAttribute('aria-valuemax', '95');
  handle.innerHTML = '<span>‹  ›</span>';
  el.append(handle);
  const split = () => state.split ?? 0.5;
  function slide(f: number) {
    state.split = Math.min(0.95, Math.max(0.05, f));
    render();
  }
  const seek = (x: number) => slide((x - el.getBoundingClientRect().left) / el.clientWidth);
  handle.onpointerdown = (e) => {
    e.stopPropagation();
    handle.setPointerCapture(e.pointerId);
    seek(e.clientX);
  };
  handle.onpointermove = (e) => {
    if (handle.hasPointerCapture(e.pointerId)) {
      e.stopPropagation();
      seek(e.clientX);
    }
  };
  handle.onpointerup = (e) => e.stopPropagation();
  handle.ondblclick = () => slide(0.5);
  handle.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      slide(split() + (e.key === 'ArrowRight' ? 0.02 : -0.02));
    } else if (e.key === 'Home') slide(0.05);
    else if (e.key === 'End') slide(0.95);
  };
  const origin = new Vector3(),
    delta = new Vector3();
  const box = new Box3();
  let span = 1,
    unit = 1,
    visible = true;
  const spanUniform = { value: 1 };
  const viewport: { x: number; y: number; w: number; h: number; side: number }[] = [];
  function create(item: Item3, side: number) {
    const root = new Group();
    scene.add(root);
    const center = bounds(item).getCenter(new Vector3());
    const fine = item.parts.reduce((n, p) => n + p.xyz.length / 9, 0) < 130000;
    const bodies = item.parts.map(({ xyz, color }, index) => {
      const group = new Group(),
        mat = new MeshStandardMaterial({
          side: DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        });
      // A broad studio reflection gives parallel faces a readable falloff in orthographic view.
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.inspectionSpan = spanUniform;
        shader.fragmentShader =
          'uniform float inspectionSpan;\n' +
          shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `
          #ifdef USE_COLOR
            outgoingLight=diffuseColor.rgb;
          #endif
          if (metalness > 0.5) {
            vec2 xy = vViewPosition.xy / inspectionSpan;
            float d = xy.x - xy.y * 0.58 + normal.x * 0.28;
            float stripe = exp(-95.0 * (d - 0.11)*(d - 0.11)) + .58*exp(-220.0*(d+.27)*(d+.27));
            float grain = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898,78.233))) * 43758.5453);
            float light = (.58+1.32*stripe+0.055*grain) * (.82+.2*abs(normal.z));
            outgoingLight *= mix(light, 1.0, roughness);
            outgoingLight += diffuseColor.rgb * .125 * pow(1.0-abs(normal.z), 3.0);
          }
          #include <opaque_fragment>`,
          );
      };
      const geo = geometry(xyz);
      if (fine) toCreasedNormals(geo, 0.55);
      const mesh = new Mesh(geo, mat);
      const bodyBounds = new Box3().setFromArray(xyz);
      const pos = bodyBounds.getCenter(new Vector3());
      const direction = pos.clone().sub(center);
      if (direction.length() < 1e-5) direction.set(0, 0, index % 2 === 0 ? 1 : -1);
      const lines = new LineSegments(
        fine ? new EdgesGeometry(geo, 26) : new BufferGeometry(),
        new LineBasicMaterial({ transparent: true }),
      );
      const accent = new LineSegments(
        new BufferGeometry(),
        new LineBasicMaterial({ color: 0xffb857, depthTest: false, transparent: true }),
      );
      accent.renderOrder = 5;
      group.add(mesh, lines, accent);
      root.add(group);
      return {
        group,
        mesh,
        lines,
        accent,
        color,
        dir: direction.normalize(),
        index,
        side,
        position: pos,
        bodyBounds,
        cutKey: '',
        xyz,
      };
    });
    return { root, bodies, box: bounds(item) };
  }
  let views: ReturnType<typeof create>[] = [];
  function disposeView({ root, bodies }: ReturnType<typeof create>) {
    for (const b of bodies)
      for (const obj of [b.mesh, b.lines, b.accent]) {
        obj.geometry.dispose();
        obj.material.dispose();
      }
    scene.remove(root);
  }
  function clear() {
    for (const child of views) disposeView(child);
    views = [];
  }
  function load(pair: Item3[]) {
    clear();
    items = pair.slice();
    marks = [];
    fields = undefined;
    views = items.map(create);
    if (!items.length) overlay.replaceChildren();
    refresh();
  }
  function limits() {
    delta.copy(translation(items, state.center));
    box.copy(bounds(items[0]));
    if (items.length > 1) box.union(bounds(items[1]).translate(delta));
    // Retain the common clipping plane even when fitting one drawing's model.
    const fitBox = state.layout === 'drawing' ? views[state.active].box.clone() : box;
    if (fitBox !== box && state.active) fitBox.translate(delta);
    fitBox.getCenter(origin);
    span = Math.max(0.001, fitBox.getSize(new Vector3()).length());
    if (state.isolate >= 0) {
      const part = items[state.active]?.parts[state.isolate];
      if (part) {
        const focus = new Box3().setFromArray(part.xyz);
        if (state.active) focus.translate(delta);
        focus.getCenter(origin);
        span = Math.max(0.001, focus.getSize(new Vector3()).length());
      }
    }
  }
  function level(axis: Axis) {
    return (
      box.min.getComponent(axis) +
      (box.max.getComponent(axis) - box.min.getComponent(axis)) * state.fraction
    );
  }
  function slice(i: number) {
    const a = state.cut;
    if (a === null) throw Error('Section off');
    return level(a) - (i ? delta.getComponent(a) : 0);
  }
  const palette = [0x214d83, 0x08b3c6, 0xa5db71, 0xffbc41, 0xf33829].map((x) => new Color(x));
  function paint(field?: Field[]) {
    fields = field;
    if (fields)
      for (const { bodies } of views)
        for (const b of bodies) {
          const d = fields[b.side].values[b.index];
          const rgb = new Float32Array(3 * d.length),
            color = new Color();
          for (let k = 0; k < d.length; k++) {
            const v = Math.min(4, (d[k] / state.tolerance) * 4),
              i = Math.min(3, Math.floor(v));
            color.lerpColors(palette[i], palette[i + 1], v - i).toArray(rgb, k * 3);
          }
          b.mesh.geometry.setAttribute('color', new Float32BufferAttribute(rgb, 3));
        }
    refresh();
  }
  function refresh() {
    if (!items.length) return;
    limits();
    const xray = state.style === 'xray',
      ink = state.style === 'line',
      heat = state.style === 'delta' && !!fields;
    for (const { bodies } of views)
      for (const b of bodies) {
        const { mesh, lines, group, side, index, accent } = b;
        const active = state.active === side && state.focus === index;
        group.visible = state.isolate < 0 || (state.active === side && index === state.isolate);
        const shift = side ? delta.clone() : new Vector3();
        const amt = state.cut === null && state.isolate < 0 ? state.explode : 0;
        const spread = amt * span * 0.32;
        group.position.copy(shift).sub(origin).addScaledVector(b.dir, spread);
        if (amt && items[side].parts.length > 1)
          group.position.z +=
            ((spread * (b.position.z - (side ? origin.z - delta.z : origin.z))) / span) * 2;
        const motion = items[side].parts[index].motion;
        if (amt && motion) {
          group.position.copy(shift).sub(origin);
          group.position.z += spread * motion.level * 0.67;
        } else if (amt && items[side].format === 'DEMO' && items[side].name.startsWith('FH-110')) {
          const tier =
            index < 4 ? [-0.6, 0.25, 1.1, 0.67][index] : [0, 0.57, -0.63][(index - 4) % 3];
          group.position.copy(shift).sub(origin);
          if (index >= 4)
            group.position.addScaledVector(new Vector3(b.dir.x, b.dir.y, 0), spread * 0.64);
          group.position.z += tier * spread;
        }
        const m = mesh.material;
        m.color.setHex(
          heat ? 0xffffff : ink ? 0x243b49 : xray ? 0x68d3e7 : (state.metal ?? b.color ?? 0xb6c2ce),
        );
        m.emissive.setHex(active && !heat ? 0x6d4e10 : ink ? 0x152735 : 0);
        m.vertexColors = heat;
        m.metalness = heat || ink || xray ? 0 : 0.82;
        m.roughness = heat || ink ? 1 : state.finish;
        m.envMapIntensity = heat ? 0 : ink ? 0.18 : 0.93;
        m.opacity = xray ? 0.17 : 1;
        m.transparent = xray;
        m.depthWrite = !xray;
        m.clippingPlanes = lines.material.clippingPlanes = state.cut === null ? null : clipping;
        m.needsUpdate = true;
        lines.material.color.setHex(
          active ? 0xffc35b : ink ? 0xc3ebfa : xray ? 0x92dbed : 0x152330,
        );
        lines.material.opacity = active ? 0.94 : ink ? 0.95 : xray ? 0.54 : heat ? 0.18 : 0.32;
        lines.material.needsUpdate = true;
        const a = state.cut;
        accent.visible = a !== null && group.visible;
        if (a !== null && accent.visible) {
          const pos = slice(side),
            id = a + '/' + pos;
          if (id !== b.cutKey) {
            const raw = section({ ...items[side], parts: [items[side].parts[index]] }, a, pos);
            const coords = new Float32Array((raw.length / 2) * 3);
            for (let k = 0; k < raw.length; k += 2) {
              const j = (k / 2) * 3;
              coords[j + a] = pos;
              coords[j + ((a + 1) % 3)] = raw[k];
              coords[j + ((a + 2) % 3)] = raw[k + 1];
            }
            accent.geometry.dispose();
            accent.geometry = new BufferGeometry().setAttribute(
              'position',
              new Float32BufferAttribute(coords, 3),
            );
            b.cutKey = id;
          }
        }
      }
    render();
  }
  function screen(v: Vector3, i: number) {
    const entry = viewport.find((p) => p.side === i);
    if (!entry) return;
    const p = v.clone().applyQuaternion(input.rot);
    const { x, y, w, h } = entry;
    const u = w / 2 + input.pan.x + p.x * unit,
      t = h / 2 + input.pan.y - p.y * unit;
    if (u < 0 || t < 0 || u > w || t > h) return;
    if (wipe && i !== +(u >= w * split())) return;
    return { x: x + u, y: y + t };
  }
  function annotate() {
    const nodes: string[] = [];
    const rot = input.rot;
    const axes = ['X', 'Y', 'Z']
      .map((c, i) => {
        const d = new Vector3().setComponent(i, 22).applyQuaternion(rot);
        return `<g stroke="${['#ff966e', '#c3ec80', '#67cafa'][i]}"><line x1="34" y1="34" x2="${34 + d.x}" y2="${34 - d.y}"/><text x="${34 + d.x * 1.3}" y="${37 - d.y * 1.3}" fill="${['#ff966e', '#c3ec80', '#67cafa'][i]}" stroke="none">${c}</text></g>`;
      })
      .join('');
    nodes.push(`<svg class="axes3" viewBox="0 0 68 68">${axes}</svg>`);
    for (const { side, x, y, w, h } of viewport) {
      const metric = fields?.[side],
        shape = state.isolate < 0 ? views[side].box : views[side].bodies[state.isolate].bodyBounds,
        d = shape.getSize(new Vector3());
      const tag = wipe && side ? 'right:14px' : 'left:' + (x + 14) + 'px';
      nodes.push(
        `<span class="tile3 label${side}" style="${tag};top:${y + 11}px"><b>${side ? 'B' : 'A'}</b> ${
          wipe
            ? ''
            : d
                .toArray()
                .map((n) => fmt(n, 2))
                .join(' × ') + ' mm'
        }</span>`,
      );
      if (state.dimensions && !wipe && !state.explode && !turning)
        nodes.push(
          extensionLines(
            shape,
            (side ? delta.clone() : new Vector3()).sub(origin),
            rot,
            { side, x, y, w, h },
            unit,
            input.pan,
          ),
        );
      if (state.style === 'delta' && metric && metric.max > 1e-7 && state.isolate < 0) {
        const p = screen(
          new Vector3()
            .fromArray(metric.peak)
            .add(side ? delta : new Vector3())
            .sub(origin),
          side,
        );
        if (p && state.cut === null && !state.explode) {
          nodes.push(`<i class="peak3" style="left:${p.x}px;top:${p.y}px"></i>`);
        }
      }
      if (viewport.length === 2 && !x && !y) {
        divider.style.cssText = viewport[1].x
          ? `left:${w}px;top:0;height:100%;width:1px`
          : `top:${h}px;left:0;width:100%;height:1px`;
      }
    }
    const p = marks.map(({ point, side, index }) =>
      screen(point.clone().add(views[side].bodies[index].group.position), side),
    );
    for (const q of p) if (q) nodes.push(`<i class="dot3" style="left:${q.x}px;top:${q.y}px"></i>`);
    if (p[0] && p[1]) {
      const [a, b] = p;
      nodes.push(
        `<svg class="guide3"><line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/></svg><span class="measure3" style="left:${Math.max(62, Math.min(el.clientWidth - 62, (a.x + b.x) / 2))}px;top:${Math.max(28, (a.y + b.y) / 2)}px">${fmt(marks[0].point.distanceTo(marks[1].point), 3)} mm</span>`,
      );
    }
    const bar = 10 ** Math.floor(Math.log10(90 / unit));
    const size = bar * ([5, 2, 1].find((s) => s * bar * unit <= 90) ?? 1);
    nodes.push(`<span class="ruler3" style="width:${size * unit}px">${fmt(size, 6)} mm</span>`);
    overlay.innerHTML = nodes.join('');
    if (viewport.length === 2 && !wipe) overlay.append(divider);
    handle.hidden = !wipe;
    if (wipe) {
      handle.style.left = split() * 100 + '%';
      handle.setAttribute('aria-valuenow', String(Math.round(split() * 100)));
    }
  }
  function render(force = false, exportScale = 0) {
    if (
      !items.length ||
      !el.clientWidth ||
      !el.clientHeight ||
      (!force && (!visible || document.hidden))
    )
      return;
    const W = el.clientWidth,
      H = el.clientHeight;
    const ratio = Math.min(
      exportScale || Math.min(2, window.devicePixelRatio),
      Math.sqrt(5200000 / (W * H)),
    );
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    if (canvas.width !== Math.floor(W * ratio) || canvas.height !== Math.floor(H * ratio))
      renderer.setSize(W, H, false);
    wipe = state.layout === 'wipe' && state.isolate < 0 && items.length === 2;
    const single = !wipe && (state.isolate >= 0 || items.length < 2 || state.layout !== 'pair');
    const row = !single && !wipe && W / H > 1.13;
    const w = row ? W / 2 : W,
      h = single || row || wipe ? H : H / 2;
    // Bound the rotated solids themselves. A box wastes up to 40% of the view on round parts.
    const R = new Matrix4().makeRotationFromQuaternion(input.rot).elements;
    let rx = span * 0.03,
      ry = span * 0.03;
    for (const { bodies } of views)
      for (const { xyz: p, group, side } of bodies) {
        if (!group.visible || (state.layout === 'drawing' && side !== state.active)) continue;
        const q = turning ? origin.clone().negate() : group.position;
        for (let i = 0; i < p.length; i += 3) {
          const x = p[i] + q.x,
            y = p[i + 1] + q.y,
            z = p[i + 2] + q.z;
          rx = Math.max(rx, Math.abs(x * R[0] + y * R[4] + z * R[8]));
          ry = Math.max(ry, Math.abs(x * R[1] + y * R[5] + z * R[9]));
        }
      }
    spanUniform.value = span;
    const dimensioned = state.dimensions && !wipe && !state.explode && !turning;
    if (dimensioned) {
      const shape =
        state.isolate >= 0
          ? views[state.active].bodies[state.isolate].bodyBounds
          : state.layout === 'drawing'
            ? views[state.active].box
            : box;
      const corners = shape.getSize(new Vector3()).multiplyScalar(0.5);
      rx = Math.abs(R[0]) * corners.x + Math.abs(R[4]) * corners.y + Math.abs(R[8]) * corners.z;
      ry = Math.abs(R[1]) * corners.x + Math.abs(R[5]) * corners.y + Math.abs(R[9]) * corners.z;
    }
    const fit = Math.min(
      (w - (dimensioned ? 112 : 42)) / (2 * rx),
      (h - (dimensioned ? 110 : 74)) / (2 * ry),
    );
    unit = Math.max(0.0000001, fit * input.zoom);
    const pan = input.pan;
    camera.left = (-w / 2 - pan.x) / unit;
    camera.right = (w / 2 - pan.x) / unit;
    camera.top = (h / 2 + pan.y) / unit;
    camera.bottom = (-h / 2 + pan.y) / unit;
    camera.position.z = span * 4;
    camera.near = span * 0.001;
    camera.far = span * 9;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if (state.cut !== null) {
      const a = state.cut;
      plane.normal.set(0, 0, 0).setComponent(a, -1).applyQuaternion(input.rot);
      plane.constant = level(a) - origin.getComponent(a);
    }
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);
    viewport.length = 0;
    for (let j = 0; j < (single ? 1 : 2); j++) {
      const side = single
        ? state.isolate >= 0 || state.layout === 'drawing'
          ? state.active
          : state.layout === 'b' && items.length > 1
            ? 1
            : 0
        : j;
      const x = row ? w * j : 0,
        y = row || wipe ? 0 : h * j;
      viewport.push({ x, y, w, h, side });
      views.forEach(({ root }, i) => {
        root.visible = i === side;
        root.quaternion.copy(input.rot);
      });
      renderer.setViewport(x, H - y - h, w, h);
      const border = Math.round(w * split() * ratio) / ratio;
      if (wipe) renderer.setScissor(j ? border : 0, 0, j ? w - border : border, h);
      else renderer.setScissor(x, H - y - h, w, h);
      renderer.render(scene, camera);
    }
    renderer.setScissorTest(false);
    annotate();
  }
  function pick(x: number, y: number) {
    if (turning) return;
    const view = wipe
      ? viewport[+(x >= el.clientWidth * split())]
      : viewport.find((v) => x >= v.x && x < v.x + v.w && y >= v.y && y < v.y + v.h);
    if (!view) return;
    const { side, w, h } = view;
    const bodies = views[side].bodies.filter((b) => b.group.visible);
    views[side].root.updateMatrixWorld(true);
    ray.setFromCamera(new Vector2(((x - view.x) / w) * 2 - 1, 1 - ((y - view.y) / h) * 2), camera);
    const hit = ray
      .intersectObjects(
        bodies.map((b) => b.mesh),
        false,
      )
      .find((h) => state.cut === null || plane.distanceToPoint(h.point) >= -1e-5);
    if (!hit) return;
    const b = bodies.find((v) => v.mesh === hit.object)!;
    const point = b.mesh.worldToLocal(hit.point.clone());
    if (state.snap && state.measure && hit.face) {
      const { a, b: i, c } = hit.face;
      const pos = b.mesh.geometry.getAttribute('position');
      const near = [a, i, c]
        .map((index) => new Vector3().fromBufferAttribute(pos, index))
        .filter((p) => state.cut === null || p.getComponent(state.cut) <= slice(side) + 1e-6)
        .sort((a, b) => a.distanceTo(point) - b.distanceTo(point));
      if (near.length) point.copy(near[0]);
    }
    select({ side, index: b.index, point });
  }
  const input = controls(el, render, pick);
  const resize = new ResizeObserver(() => render());
  resize.observe(el);
  const monitor = new IntersectionObserver((e) => {
    visible = e[0].isIntersecting;
    if (visible) render();
  });
  monitor.observe(el);
  document.addEventListener('visibilitychange', () => render());
  return {
    load,
    replaceSide(side: number, model: Item3) {
      const next = create(model, side);
      disposeView(views[side]);
      views[side] = next;
      items[side] = model;
      marks = [];
      fields = undefined;
      refresh();
    },
    previewScale(side: number, factor: Vector3) {
      views[side].root.scale.copy(factor);
      render();
    },
    refresh,
    paint,
    render,
    slice,
    level,
    input,
    drive(angle: number | null) {
      turning = angle !== null;
      const a = angle ?? 0;
      for (const { bodies } of views)
        for (const b of bodies) {
          const m = items[b.side].parts[b.index].motion;
          if (!m) continue;
          const [x, y] = m.pivot,
            r = m.spin * a,
            c = m.orbit * a;
          b.group.rotation.z = r;
          b.group.position
            .set(
              x * (Math.cos(c) - Math.cos(r)) - y * (Math.sin(c) - Math.sin(r)),
              x * (Math.sin(c) - Math.sin(r)) + y * (Math.cos(c) - Math.cos(r)),
              0,
            )
            .sub(origin);
        }
      if (turning) render();
      else refresh();
    },
    mark(points: Pick[]) {
      marks = points;
      render();
    },
    capture() {
      // Re-render for the target sheet density instead of upscaling the viewport.
      render(true, Math.min(4, Math.max(2, 1500 / Math.max(1, el.clientWidth))));
      const out = document.createElement('canvas');
      out.width = canvas.width;
      out.height = canvas.height;
      const ctx = out.getContext('2d')!;
      ctx.fillStyle = '#142330';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(canvas, 0, 0);
      ctx.scale(renderer.getPixelRatio(), renderer.getPixelRatio());
      render(true);
      ctx.font = 'bold 13px monospace';
      for (const v of viewport) {
        ctx.fillStyle = v.side ? '#63e6d8' : '#ffa36c';
        ctx.textAlign = wipe && v.side ? 'right' : 'left';
        ctx.fillText(
          (v.side ? 'B' : 'A') +
            '   ' +
            (state.isolate < 0 ? views[v.side].box : views[v.side].bodies[state.isolate].bodyBounds)
              .getSize(new Vector3())
              .toArray()
              .map((n) => fmt(n, 2))
              .join(' × ') +
            ' mm',
          wipe && v.side ? v.w - 15 : v.x + 15,
          v.y + 24,
        );
      }
      ctx.textAlign = 'left';
      // Mirror the projected dimension overlay into both PNG and print capture.
      for (const group of overlay.querySelectorAll('.extentGraphic')) {
        ctx.save();
        ctx.strokeStyle = '#9bebe4';
        ctx.lineWidth = 1.1;
        for (const path of group.querySelectorAll('path'))
          ctx.stroke(new Path2D(path.getAttribute('d')!));
        for (const r of group.querySelectorAll('rect')) {
          ctx.fillStyle = '#143137';
          ctx.beginPath();
          ctx.roundRect(
            r.x.baseVal.value,
            r.y.baseVal.value,
            r.width.baseVal.value,
            r.height.baseVal.value,
            3,
          );
          ctx.fill();
          ctx.stroke();
        }
        ctx.fillStyle = '#cefff7';
        ctx.font = '11px monospace';
        ctx.textAlign = 'center';
        for (const n of group.querySelectorAll('text'))
          ctx.fillText(
            n.textContent ?? '',
            Number(n.getAttribute('x')),
            Number(n.getAttribute('y')),
          );
        ctx.restore();
      }
      if (wipe) {
        ctx.fillStyle = '#68d9d7';
        ctx.fillRect(el.clientWidth * split(), 0, 1.5, el.clientHeight);
      }
      if (state.style === 'delta' && fields) {
        const x = el.clientWidth / 2 - 65,
          y = el.clientHeight - 18;
        const gradient = ctx.createLinearGradient(x, 0, x + 130, 0);
        palette.forEach((c, i) => gradient.addColorStop(i / 4, '#' + c.getHexString()));
        ctx.fillStyle = gradient;
        ctx.fillRect(x, y, 130, 7);
        ctx.fillStyle = '#eaffff';
        ctx.fillText('0', x - 15, y + 8);
        ctx.fillText('≥' + fmt(state.tolerance, 4) + ' mm', x + 135, y + 8);
      }
      if (marks.length) {
        const pixel = marks.map(({ point, side, index }) =>
          screen(point.clone().add(views[side].bodies[index].group.position), side),
        );
        ctx.strokeStyle = '#fff590';
        ctx.fillStyle = '#fff590';
        ctx.lineWidth = 2;
        for (const v of pixel)
          if (v) {
            ctx.beginPath();
            ctx.arc(v.x, v.y, 4, 0, 2 * Math.PI);
            ctx.fill();
          }
        const [a, b] = pixel;
        if (a && b) {
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          const text = fmt(marks[0].point.distanceTo(marks[1].point), 3) + ' mm';
          const x = (a.x + b.x) / 2,
            y = (a.y + b.y) / 2;
          ctx.textAlign = 'center';
          ctx.fillStyle = '#132632';
          ctx.fillRect(x - 52, y - 20, 104, 20);
          ctx.fillStyle = '#fff590';
          ctx.fillText(text, x, y - 6);
        }
      }
      return out.toDataURL('image/png');
    },
  };
}
