import {
  AmbientLight,
  DirectionalLight,
  EdgesGeometry,
  ExtrudeGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  Path,
  Scene,
  Shape,
  Vector2,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { points, type Part } from '../src/index.ts';

export function createSolids(stage: HTMLElement, pair: Part[], thickness: number) {
  const canvas = document.createElement('canvas');
  if (!canvas.getContext('webgl2', { alpha: true, antialias: true })) throw Error('WebGL 2');
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  stage.replaceChildren(canvas);
  const scene = new Scene(),
    camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  const span = Math.max(...pair.map((p) => Math.hypot(p.width, p.height, thickness)));
  const parts = pair.map((p, i) => {
    const center = p.contours[0].center;
    const [rim, ...holes] = p.contours.map((c) =>
      points(c).map(({ x, y }) => new Vector2((x - center.x) / span, (y - center.y) / span)),
    );
    const sheet = new Shape(rim);
    sheet.holes = holes.map((h) => new Path(h));
    const shape = new ExtrudeGeometry(sheet, {
      depth: thickness / span,
      bevelEnabled: false,
      steps: 1,
    });
    shape.translate(0, 0, -thickness / (2 * span));
    const piece = new Mesh(
      shape,
      new MeshStandardMaterial({
        color: i ? 0xbad69e : 0xdfbfa4,
        metalness: 0.28,
        roughness: 0.58,
      }),
    );
    const edge = new LineSegments(
      new EdgesGeometry(shape, 28),
      new LineBasicMaterial({ color: i ? 0xd7ffaf : 0xffdbb9 }),
    );
    const model = new Group();
    model.add(piece, edge);
    scene.add(model);
    return {
      model,
      dispose() {
        shape.dispose();
        piece.material.dispose();
        edge.geometry.dispose();
        edge.material.dispose();
      },
    };
  });
  const lamp = new DirectionalLight(0xffffff, 2.4),
    rim = new DirectionalLight(0xd9ebff, 2);
  lamp.position.set(-2, 3, 4);
  rim.position.set(2, -2, -3);
  scene.add(new AmbientLight(0xf0faff, 1.65), lamp, rim);
  camera.position.set(1.4, -2.8, 5);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enablePan = false;
  orbit.minZoom = 0.45;
  orbit.maxZoom = 12;
  orbit.update();
  orbit.saveState();
  function render() {
    const w = stage.clientWidth,
      h = stage.clientHeight,
      stack = w < 485;
    const tw = stack ? w : w / 2,
      th = stack ? h / 2 : h;
    const ratio = tw / th,
      view = Math.max(0.56, 0.56 / ratio);
    camera.left = -view * ratio;
    camera.right = view * ratio;
    camera.top = view;
    camera.bottom = -view;
    camera.updateProjectionMatrix();
    if (
      canvas.width !== Math.floor(w * renderer.getPixelRatio()) ||
      canvas.height !== Math.floor(h * renderer.getPixelRatio())
    )
      renderer.setSize(w, h, false);
    renderer.setScissorTest(true);
    parts.forEach(({ model }, i) => {
      parts.forEach((p) => (p.model.visible = p.model === model));
      const x = stack ? 0 : tw * i,
        y = stack ? th * (1 - i) : 0;
      renderer.setViewport(x, y, tw, th);
      renderer.setScissor(x, y, tw, th);
      renderer.render(scene, camera);
    });
    renderer.setScissorTest(false);
  }
  orbit.addEventListener('change', render);
  render();
  return {
    render,
    turn(x: number, y: number) {
      orbit.rotateLeft(x);
      orbit.rotateUp(y);
      orbit.update();
      render();
    },
    zoom(f: number) {
      if (f === 0) orbit.reset();
      else camera.zoom = Math.min(12, Math.max(0.45, camera.zoom * f));
      render();
    },
    dispose() {
      orbit.removeEventListener('change', render);
      orbit.dispose();
      for (const p of parts) p.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
