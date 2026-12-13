// The binary decoder is bundled in a disposable worker, never executed on the UI thread.
import {
  Arc,
  Circle,
  DwgReader,
  Face3D,
  Insert,
  Line,
  LwPolyline,
  Mesh,
  Polyline2D,
  type Entity,
  type XYZ,
} from '@node-projects/acad-ts';

export interface NativeDrawing {
  version: string;
  unitCode: number;
  raw: string;
  faces: Float32Array;
  notices: number;
  entities: number;
  unsupported: string[];
}
export function decodeDwg(bytes: ArrayBuffer): NativeDrawing {
  const version = new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 6)));
  if (!/^AC10(14|15|18|21|24|27|32)$/.test(version) || bytes.byteLength < 512)
    throw Error('Invalid or unsupported DWG header');
  let notices = 0,
    entities = 0;
  const doc = DwgReader.readFromStream(bytes, (_, e) => {
    // Some writers include unused styles for section/detail view annotations.
    // Ignore only these two dictionary warnings, never unknown graphical objects.
    if (
      e.notificationType === 2 &&
      (/^Unlisted object with DXF name ACDB(?:SECTION|DETAIL)VIEWSTYLE has been read as an UnknownNonGraphicalObject$/.test(
        e.message,
      ) ||
        /^Entry not found .+ for dictionary ACAD_(?:SECTION|DETAIL)VIEWSTYLE\|\d+$/.test(e.message))
    )
      return;
    if (e.notificationType !== 0) notices++;
  });
  if (!doc.header || !doc.modelSpace) throw Error('Missing DWG model space');
  const unitCode = Number(doc.header.insUnits) || 0;
  const raw: (string | number)[] = [
    0,
    'SECTION',
    2,
    'HEADER',
    9,
    '$INSUNITS',
    70,
    unitCode,
    0,
    'ENDSEC',
    0,
    'SECTION',
    2,
    'ENTITIES',
  ];
  const triangles: number[] = [],
    unsupported = new Set<string>();
  function face(a: XYZ, b: XYZ, c: XYZ, d?: XYZ) {
    if (!a || !b || !c || triangles.length >= 3600000) throw Error('Invalid or oversized DWG mesh');
    for (const p of [a, b, c]) triangles.push(p.x, p.y, p.z);
    if (d && (c.x !== d.x || c.y !== d.y || c.z !== d.z)) face(a, c, d);
  }
  function visit(e: Entity, parent = '0', depth = 0) {
    if (++entities > 50000 || raw.length > 600000 || depth > 12)
      throw Error('DWG complexity limit');
    const layer = e.layer?.name && e.layer.name !== '0' ? e.layer.name : parent;
    if (/[\r\n\0]/.test(layer) || layer.length > 255 || layer.trim() !== layer)
      throw Error('Invalid DWG layer name');
    const start = (type: string) => raw.push(0, type, 8, layer);
    const reject = (name: string) => {
      unsupported.add(name);
      start('UNSUPPORTED_' + name.replace(/[^A-Z0-9_]/gi, '_'));
    };
    if (e instanceof Insert) {
      if (
        !e.block ||
        e.isMultiple ||
        e.xScale <= 0 ||
        e.xScale !== e.yScale ||
        e.xScale !== e.zScale ||
        e.normal.z !== 1
      )
        return reject('INSERT');
      for (const member of e.explode()) visit(member, layer, depth + 1);
    } else if (e instanceof Face3D) {
      face(e.firstCorner, e.secondCorner, e.thirdCorner, e.fourthCorner);
      start('3DFACE');
    } else if (e instanceof Mesh) {
      if (e.subdivisionLevel > 0) return reject('SUBDIVISION');
      for (const row of e.faces) {
        if (row.length < 3 || row.length > 4) throw Error('DWG mesh needs triangles or quads');
        const [a, b, c, d] = row.map((i) => e.vertices[i]);
        if (row.length === 4 && !d) throw Error('Invalid DWG mesh index');
        face(a, b, c, d);
      }
      start('MESH');
    } else if (
      e instanceof Line ||
      e instanceof Circle ||
      e instanceof LwPolyline ||
      e instanceof Polyline2D
    ) {
      if (e.thickness || e.normal.x || e.normal.y || e.normal.z !== 1) return reject('NON_PLANAR');
      if (e instanceof Line) {
        const a = e.startPoint,
          b = e.endPoint;
        start('LINE');
        raw.push(10, a.x, 20, a.y, 30, a.z, 11, b.x, 21, b.y, 31, b.z);
      } else if (e instanceof Circle) {
        start(e instanceof Arc ? 'ARC' : 'CIRCLE');
        raw.push(10, e.center.x, 20, e.center.y, 30, e.center.z, 40, e.radius);
        if (e instanceof Arc)
          raw.push(50, (e.startAngle * 180) / Math.PI, 51, (e.endAngle * 180) / Math.PI);
      } else {
        if (e.elevation || (e instanceof LwPolyline ? e.constantWidth : e.startWidth || e.endWidth))
          return reject('POLYLINE_WIDTH_OR_Z');
        const v = Array.from(
          e.vertices as Iterable<{
            location: { x: number; y: number; z?: number };
            startWidth: number;
            endWidth: number;
            bulge: number;
          }>,
        );
        if (v.length > 12000) throw Error('DWG polyline limit');
        start('LWPOLYLINE');
        raw.push(90, v.length, 70, e.isClosed ? 1 : 0);
        for (const p of v) {
          if (!p.location || p.location.z || p.startWidth || p.endWidth)
            throw Error('Use flat zero-width polylines');
          raw.push(10, p.location.x, 20, p.location.y, 42, p.bulge ?? 0);
        }
      }
    } else if (
      !/^(TEXT|MTEXT|DIMENSION|LEADER|MLEADER|MULTILEADER|POINT|VIEWPORT|ATTRIB|ATTDEF)$/.test(
        e.objectName,
      )
    )
      reject(e.objectName);
  }
  for (const entity of doc.modelSpace.entities) visit(entity);
  raw.push(0, 'ENDSEC', 0, 'EOF');
  if (triangles.length > 3600000 || raw.length > 600000) throw Error('DWG complexity limit');
  return {
    version,
    unitCode,
    raw: raw.join('\n') + '\n',
    faces: new Float32Array(triangles),
    notices,
    entities,
    unsupported: [...unsupported],
  };
}
