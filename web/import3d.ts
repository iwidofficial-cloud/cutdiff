import { LoadingManager, Mesh } from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { measure, readDXF } from '../src/index.ts';
import { MAX_TRIANGLES, fromPart, triangles, validate, type Body3, type Item3 } from './mesh.ts';
import type { Field } from './spatial.ts';

declare const JOB_CODE: string;
export const extensions = '.step,.stp,.iges,.igs,.brep,.brp,.stl,.obj,.glb,.dxf';
const limit = 40 * 1024 * 1024;
export function run<T>(
  payload: { kind: string; bytes?: ArrayBuffer; [key: string]: unknown },
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) return Promise.reject(Error('Cancelled'));
  if (payload.kind !== 'distance') return cad<T>(payload, signal);
  const url = URL.createObjectURL(new Blob([JOB_CODE], { type: 'text/javascript' }));
  return new Promise<T>((resolve, reject) => {
    const w = new Worker(url);
    const timer = setTimeout(() => close('Timeout'), 90000);
    function cancel() {
      close('Cancelled');
    }
    function close(problem?: string, result?: T) {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      w.terminate();
      if (problem) reject(Error(problem));
      else resolve(result!);
    }
    signal.addEventListener('abort', cancel, { once: true });
    w.onerror = (e) => {
      e.preventDefault();
      close(e.message || 'Worker unavailable');
    };
    w.onmessage = (e) => close(e.data.error, e.data.value);
    w.postMessage(payload, payload.bytes ? [payload.bytes] : []);
  }).finally(() => URL.revokeObjectURL(url));
}
// The embedded Emscripten bindings generate JS at runtime. Restrict that capability
// to a sandboxed local document and a single disposable worker, never the app.
function cad<T>(payload: { bytes?: ArrayBuffer }, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const frame = document.createElement('iframe'),
      ports = new MessageChannel();
    frame.hidden = true;
    frame.sandbox.add('allow-scripts');
    const timer = setTimeout(() => close('Check cad-reader.html / timeout'), 90000);
    function cancel() {
      close('Cancelled');
    }
    function close(error?: string, value?: T) {
      signal.removeEventListener('abort', cancel);
      clearTimeout(timer);
      ports.port1.close();
      frame.remove();
      if (error) reject(Error(error));
      else resolve(value!);
    }
    signal.addEventListener('abort', cancel, { once: true });
    ports.port1.onmessage = (e) => close(e.data.error, e.data.value);
    frame.onerror = () => close('Missing cad-reader.html');
    frame.onload = () =>
      frame.contentWindow?.postMessage(payload, '*', [ports.port2, payload.bytes!]);
    frame.src = './cad-reader.html';
    document.body.append(frame);
  });
}
export const deviation = (pair: Item3[], center: boolean, signal: AbortSignal) =>
  run<Field[]>({ kind: 'distance', pair, center }, signal);

// Import static geometry only. No external buffers, decoders, textures or network requests.
function localGLB(buf: ArrayBuffer) {
  const v = new DataView(buf);
  if (
    v.byteLength < 28 ||
    v.getUint32(0, true) !== 0x46546c67 ||
    v.getUint32(4, true) !== 2 ||
    v.getUint32(8, true) !== buf.byteLength ||
    v.getUint32(16, true) !== 0x4e4f534a
  )
    throw Error('GLB 2.0');
  const len = v.getUint32(12, true);
  if (len > 8388608 || len + 28 > buf.byteLength) throw Error('GLB header');
  const info = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, len)));
  if (
    info.buffers?.length !== 1 ||
    info.buffers[0].uri !== undefined ||
    info.images?.some((m: { uri?: string }) => m.uri !== undefined) ||
    info.extensionsRequired?.length ||
    info.skins?.length ||
    info.animations?.length ||
    info.nodes?.length > 2048
  )
    throw Error('Static embedded GLB only');
  if (
    info.accessors?.some(
      (a: { count: number; sparse?: unknown }) =>
        !Number.isSafeInteger(a.count) || a.count < 0 || a.count > MAX_TRIANGLES * 3 || a.sparse,
    )
  )
    throw Error('Invalid GLB accessor');
  let vertices = 0;
  for (const mesh of info.meshes ?? [])
    for (const prim of mesh.primitives) {
      const access = info.accessors[prim.indices ?? prim.attributes.POSITION];
      vertices += access.count;
      if (
        prim.targets ||
        prim.extensions ||
        (prim.mode !== undefined && prim.mode !== 4) ||
        access.sparse ||
        vertices > MAX_TRIANGLES * 3
      )
        throw Error('Static uncompressed triangles only');
      if (prim.material !== undefined && !info.materials?.[prim.material])
        throw Error('Invalid GLB material');
    }
  // Keep geometry only so embedded images are never decoded.
  delete info.images;
  delete info.textures;
  delete info.extensions;
  if (info.materials)
    info.materials = info.materials.map(
      (m: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }) => {
        const value = m.pbrMetallicRoughness?.baseColorFactor;
        return Array.isArray(value) && value.length === 4 && value.every(Number.isFinite)
          ? { pbrMetallicRoughness: { baseColorFactor: value } }
          : {};
      },
    );
  delete info.extensionsUsed;
  for (const n of info.nodes ?? []) delete n.extensions;
  const text = new TextEncoder().encode(JSON.stringify(info)),
    n = (text.length + 3) & ~3;
  const copy = new Uint8Array(buf.byteLength - len + n);
  copy.set(new Uint8Array(buf, 0, 20));
  copy.fill(32, 20, 20 + n);
  copy.set(text, 20);
  copy.set(new Uint8Array(buf, 20 + len), 20 + n);
  const header = new DataView(copy.buffer);
  header.setUint32(8, copy.length, true);
  header.setUint32(12, n, true);
  return copy.buffer;
}
export async function openModel(file: File, signal: AbortSignal, thickness = 3): Promise<Item3> {
  const name = file.name,
    ext = name.toLowerCase().split('.').pop()!;
  if (!extensions.split(',').includes('.' + ext))
    throw Error('STEP · IGES · BREP · STL · GLB · OBJ · DXF');
  if (file.size > (ext === 'dxf' ? 8 * 1024 * 1024 : limit))
    throw Error(ext === 'dxf' ? '8 MiB' : '40 MiB');
  if (ext === 'dxf') return fromPart(measure(readDXF(await file.text())), thickness, name);
  const bytes = await file.arrayBuffer();
  if (signal.aborted) throw Error('Cancelled');
  const format = ext.toUpperCase();
  if (ext === 'stl') {
    const head = new DataView(bytes);
    const count = bytes.byteLength >= 84 ? head.getUint32(80, true) : 0;
    if (count > MAX_TRIANGLES && 84 + count * 50 === bytes.byteLength)
      throw Error('400,000 triangles');
    if (
      84 + count * 50 !== bytes.byteLength &&
      !/^\s*solid/i.test(new TextDecoder().decode(bytes.slice(0, 64)))
    )
      throw Error('Invalid STL');
    const g = new STLLoader().parse(bytes);
    try {
      return validate({ name, format, parts: [{ name: 'Mesh', xyz: triangles(g) }] });
    } finally {
      g.dispose();
    }
  }
  if (ext !== 'glb' && ext !== 'obj') {
    const kind =
      ext === 'step' || ext === 'stp' ? 'step' : ext === 'iges' || ext === 'igs' ? 'iges' : 'brep';
    return run<Item3>({ kind, bytes, name }, signal);
  }
  const manager = new LoadingManager();
  manager.setURLModifier(() => {
    throw Error('External references blocked');
  });
  const root =
    ext === 'glb'
      ? (await new GLTFLoader(manager).parseAsync(localGLB(bytes), '')).scene
      : new OBJLoader(manager).parse(new TextDecoder().decode(bytes));
  const parts: Body3[] = [];
  root.updateMatrixWorld(true);
  let count = 0;
  root.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;
    const g = obj.geometry.clone().applyMatrix4(obj.matrixWorld);
    count += (g.index?.count ?? g.getAttribute('position').count) / 3;
    if (count > MAX_TRIANGLES) throw Error('400,000 triangles');
    const xyz = triangles(g);
    g.dispose();
    for (let j = 0; j < xyz.length; j += 9) {
      if (ext === 'glb')
        for (let k = j; k < j + 9; k += 3) {
          const up = xyz[k + 1];
          xyz[k] *= 1000;
          xyz[k + 1] = -xyz[k + 2] * 1000;
          xyz[k + 2] = up * 1000;
        }
      if (obj.matrixWorld.determinant() < 0)
        for (let k = j; k < j + 3; k++) [xyz[k], xyz[k + 3]] = [xyz[k + 3], xyz[k]];
    }
    const material = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    parts.push({
      name: obj.name || '#' + (parts.length + 1),
      xyz,
      color: ext === 'glb' ? material?.color?.getHex() : undefined,
    });
  });
  return validate({ name, format, parts });
}
