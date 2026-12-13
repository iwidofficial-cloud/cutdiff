import { compareSurfaces } from './spatial.ts';
import { MAX_PARTS, MAX_TRIANGLES, validate, type Item3 } from './mesh.ts';

interface CadFace {
  name: string;
  attributes: { position: { array: number[] } };
  index: { array: number[] };
  color?: number[];
}
declare function occtimportjs(opt: { wasmBinary: Uint8Array }): Promise<{
  ReadFile: (
    format: string,
    bytes: Uint8Array,
    options: object,
  ) => { success: boolean; meshes: CadFace[] };
}>;
declare const wasm64: string;
const send = (value: unknown, transfer: ArrayBuffer[] = []) =>
  self.postMessage(value, { transfer });
self.onmessage = async ({ data }) => {
  try {
    if (data.kind === 'distance') {
      const fields = compareSurfaces(data.pair, data.center);
      send(
        { value: fields },
        fields.flatMap((f) => [
          f.sorted.buffer as ArrayBuffer,
          ...f.values.map((v) => v.buffer as ArrayBuffer),
        ]),
      );
      return;
    }
    const raw = atob(wasm64),
      wasm = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) wasm[i] = raw.charCodeAt(i);
    const occt = await occtimportjs({ wasmBinary: wasm });
    const out = occt.ReadFile(data.kind, new Uint8Array(data.bytes), {
      linearUnit: 'millimeter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: 0.00055,
      angularDeflection: 0.22,
    });
    if (!out.success || !out.meshes?.length) throw Error('Cannot read CAD');
    if (
      out.meshes.length > MAX_PARTS ||
      out.meshes.reduce((s, m) => s + m.index.array.length, 0) > MAX_TRIANGLES * 3
    )
      throw Error('400,000 triangles · 256 parts');
    const model: Item3 = validate({
      name: data.name,
      format: data.kind.toUpperCase(),
      parts: out.meshes.map((m, j) => {
        const pos = m.attributes.position.array,
          index = m.index.array;
        const xyz = new Float32Array(index.length * 3);
        for (let i = 0; i < index.length; i++)
          for (let k = 0; k < 3; k++) xyz[i * 3 + k] = pos[index[i] * 3 + k];
        const color = m.color
          ?.slice(0, 3)
          .reduce((c, x) => c * 256 + Math.round(Math.max(0, Math.min(1, x)) * 255), 0);
        return { name: m.name || '#' + (j + 1), color, xyz };
      }),
    });
    send(
      { value: model },
      model.parts.map((p) => p.xyz.buffer as ArrayBuffer),
    );
  } catch (e) {
    send({ error: e instanceof Error ? e.message : 'Invalid model' });
  }
};
