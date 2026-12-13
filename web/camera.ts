import { Matrix4, Quaternion, Vector3 } from 'three';

const axis = (s: string) =>
  s === 'top'
    ? [0, 0, 1]
    : s === 'front'
      ? [0, -1, 0]
      : s === 'right'
        ? [1, 0, 0]
        : [0.7, -1, 1.04];
export function pose(s: string) {
  const up = s === 'top' ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
  return new Quaternion()
    .setFromRotationMatrix(new Matrix4().lookAt(new Vector3(...axis(s)), new Vector3(), up))
    .invert();
}
export function controls(
  el: HTMLElement,
  render: () => void,
  pick: (x: number, y: number) => void,
) {
  const rot = pose('iso'),
    pan = { x: 0, y: 0 };
  let zoom = 1,
    down = [0, 0],
    drag = false,
    move = false;
  const pts = new Map<number, { x: number; y: number }>();
  function turn(x: number, y: number) {
    const len = Math.hypot(x, y);
    if (len)
      rot
        .premultiply(new Quaternion().setFromAxisAngle(new Vector3(y, x, 0).normalize(), len))
        .normalize();
    render();
  }
  function magnify(f: number, x = 0, y = 0) {
    const next = Math.min(40, Math.max(0.2, zoom * f));
    pan.x = x + ((pan.x - x) * next) / zoom;
    pan.y = y + ((pan.y - y) * next) / zoom;
    zoom = next;
    render();
  }
  function fit(view = 'iso') {
    zoom = 1;
    pan.x = pan.y = 0;
    rot.copy(pose(view));
    render();
  }
  function metric() {
    const [a, b] = [...pts.values()];
    return b
      ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, len: Math.hypot(a.x - b.x, a.y - b.y) }
      : { ...a, len: 0 };
  }
  el.oncontextmenu = (e) => e.preventDefault();
  el.onpointerdown = (e) => {
    if (pts.size >= 2) return;
    el.focus({ preventScroll: true });
    el.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    down = [e.clientX, e.clientY];
    drag = pts.size > 1;
    move = e.button !== 0 || e.shiftKey;
  };
  el.onpointermove = (e) => {
    if (!pts.has(e.pointerId)) return;
    if (!drag && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 4) return;
    drag = true;
    const a = metric();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const b = metric(),
      dx = b.x - a.x,
      dy = b.y - a.y;
    if (a.len || move) {
      pan.x += dx;
      pan.y += dy;
      magnify(a.len && b.len ? b.len / a.len : 1);
    } else turn(dx * 0.009, dy * 0.009);
  };
  el.onpointerup = (e) => {
    if (!pts.delete(e.pointerId)) return;
    if (!drag && !move) {
      const r = el.getBoundingClientRect();
      pick(e.clientX - r.left, e.clientY - r.top);
    }
  };
  el.onpointercancel = el.onlostpointercapture = (e) => {
    pts.delete(e.pointerId);
    drag = true;
  };
  el.onwheel = (e) => {
    e.preventDefault();
    magnify(Math.exp(-e.deltaY * 0.0012));
  };
  el.onkeydown = (e) => {
    const k = e.key,
      v = ((e.shiftKey ? 1 : 10) * Math.PI) / 180;
    if (k.startsWith('Arrow'))
      turn(
        k === 'ArrowLeft' ? -v : k === 'ArrowRight' ? v : 0,
        k === 'ArrowUp' ? -v : k === 'ArrowDown' ? v : 0,
      );
    else if (k === '+' || k === '=' || k === '-') magnify(k === '-' ? 0.8 : 1.25);
    else if (k === '0' || k === 'Home') fit();
    else if (k === 'Enter' || k === ' ') pick(el.clientWidth / 2, el.clientHeight / 2);
    else return;
    e.preventDefault();
  };
  return {
    rot,
    pan,
    fit,
    magnify,
    get zoom() {
      return zoom;
    },
  };
}
