import { getDocument, PDFWorker, OPS } from 'pdfjs-dist';
import { localWorker } from './local-worker.ts';
import { candidates, distance, ring, type Pt, type Ring, type Profile } from './trace.ts';
import type { Label } from './restore.ts';
declare const PDF_CODE: string;
export function sheet(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  if (!c.width || !c.height || c.width * c.height > 5200000) throw Error('Page size limit');
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}
export async function imageSheet(file: File) {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    if (image.width * image.height > 48000000) throw Error('Image exceeds 48 MP');
    const s = Math.min(1, 2100 / Math.max(image.width, image.height));
    const c = sheet(image.width * s, image.height * s);
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, c.width, c.height);
    return c;
  } finally {
    image.close();
  }
}
function vectorPaths(
  fn: number[],
  args: unknown[][],
  start: number[],
  width: number,
  height: number,
): Profile[] {
  let matrix = new DOMMatrix(start),
    dash = false;
  const stack: { matrix: DOMMatrix; dash: boolean }[] = [],
    closed: Ring[] = [],
    open: Pt[][] = [];
  let budget = 400000;
  const add = (p: Pt[], close: boolean, curved = false) => {
    if (p.length < 2) return;
    if (distance(p[0], p[p.length - 1]) < 0.45) {
      close = true;
      p.pop();
    }
    if (close) {
      const loop = ring(p, 0.08, curved);
      if (loop && loop.x >= 0 && loop.y >= 0 && loop.x <= width && loop.y <= height)
        closed.push(loop);
    } else open.push(p);
  };
  for (let i = 0; i < fn.length; i++) {
    const op = fn[i],
      a = args[i];
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) stack.push({ matrix, dash });
    if (op === OPS.transform || (op === OPS.paintFormXObjectBegin && a?.[0]))
      matrix = matrix.multiply(new DOMMatrix((op === OPS.transform ? a : a[0]) as number[]));
    if (op === OPS.restore || op === OPS.paintFormXObjectEnd) {
      const last = stack.pop();
      if (last) {
        matrix = last.matrix;
        dash = last.dash;
      }
    }
    if (op === OPS.setDash) dash = (a[0] as number[]).length > 0;
    if (op !== OPS.constructPath || dash || a[0] === OPS.endPath) continue;
    if (closed.length + open.length > 18000) break;
    const stream = (a[1] as Float32Array[])?.[0];
    if (!stream) continue;
    let p: Pt[] = [],
      j = 0,
      curved = false;
    const point = (): Pt => {
      const x = stream[j++],
        y = stream[j++];
      return [matrix.a * x + matrix.c * y + matrix.e, matrix.b * x + matrix.d * y + matrix.f];
    };
    while (j < stream.length) {
      if (--budget < 0) return [];
      const kind = stream[j++];
      if (kind === 0) {
        add(p, false, curved);
        p = [point()];
        curved = false;
      } else if (kind === 1) p.push(point());
      else if (kind === 2 && p.length) {
        curved = true;
        const u = p[p.length - 1],
          v = point(),
          q = point(),
          z = point();
        const n = Math.max(
          2,
          Math.min(48, Math.ceil((distance(u, v) + distance(v, q) + distance(q, z)) / 5)),
        );
        budget -= n;
        for (let k = 1; k <= n; k++) {
          const t = k / n,
            s = 1 - t;
          const f = (i: number) =>
            s * s * s * u[i] + 3 * s * s * t * v[i] + 3 * s * t * t * q[i] + t * t * t * z[i];
          p.push([f(0), f(1)]);
        }
      } else if (kind === 4) {
        add(p, true, curved);
        p = [];
        curved = false;
      } else break;
    }
    add(
      p,
      a[0] === OPS.closeStroke || a[0] === OPS.closeFillStroke || a[0] === OPS.closeEOFillStroke,
      curved,
    );
  }
  // Join separate strokes only where exactly two path ends meet.
  const key = (p: Pt) => Math.round(p[0] * 4) + ',' + Math.round(p[1] * 4);
  const nodes = new Map<string, number[]>(),
    used = new Set<number>();
  open.forEach((p, i) => {
    for (const k of [key(p[0]), key(p[p.length - 1])]) {
      if (!nodes.has(k)) nodes.set(k, []);
      nodes.get(k)!.push(i);
    }
  });
  for (let i = 0; i < open.length; i++) {
    if (used.has(i)) continue;
    const p = [...open[i]];
    used.add(i);
    while (p.length < 12000) {
      const end = key(p[p.length - 1]);
      if (end === key(p[0])) {
        add(p, true);
        break;
      }
      const links = nodes.get(end);
      if (links?.length !== 2) break;
      const next = links.find((n) => !used.has(n));
      if (next === undefined) break;
      const part = open[next];
      used.add(next);
      if (part.length > 12000) break;
      p.push(...(key(part[0]) === end ? part : part.reverse()).slice(1));
    }
  }
  return candidates(closed, width, height);
}

export async function pdfSource(file: File, signal: AbortSignal) {
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const port = localWorker(PDF_CODE),
    worker = PDFWorker.create({ port });
  const loading = getDocument({
    data,
    worker,
    enableXfa: false,
    useWasm: false,
    useSystemFonts: true,
    useWorkerFetch: false,
    isImageDecoderSupported: false,
    maxImageSize: 48000000,
    verbosity: 0,
  });
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', dispose);
    const stop = () => {
      worker.destroy();
      port.terminate();
    };
    const fallback = window.setTimeout(stop, 750);
    void loading
      .destroy()
      .catch(() => {})
      .finally(() => {
        clearTimeout(fallback);
        if (!worker.destroyed) stop();
      });
  }
  signal.addEventListener('abort', dispose, { once: true });
  let timeout = 0;
  const failure = new Promise<never>((_, reject) => {
    port.addEventListener('error', () => reject(Error('PDF worker failed')), { once: true });
    timeout = window.setTimeout(() => reject(Error('PDF timeout · 30 s')), 30000);
    signal.addEventListener('abort', () => reject(Error('Cancelled')), { once: true });
  });
  const doc = await Promise.race([loading.promise, failure])
    .catch((e) => {
      dispose();
      throw e;
    })
    .finally(() => clearTimeout(timeout));
  return {
    pages: doc.numPages,
    dispose,
    async render(pageNumber: number) {
      const page = await doc.getPage(pageNumber);
      try {
        const base = page.getViewport({ scale: 1 }),
          scale = 2100 / Math.max(base.width, base.height);
        const viewport = page.getViewport({ scale }),
          canvas = sheet(viewport.width, viewport.height);
        const [ops, text] = await Promise.all([
          page.getOperatorList(),
          page.getTextContent(),
          page.render({ canvas, viewport }).promise,
        ]);
        const labels: Label[] = [];
        for (const item of text.items) {
          if (!('str' in item) || !item.str.trim()) continue;
          const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
          labels.push({
            x: x + (item.width * scale) / 2,
            y: y - (item.height * scale) / 2,
            value: item.str,
          });
          if (labels.length > 4500) break;
        }
        const vectors = vectorPaths(
          ops.fnArray,
          ops.argsArray,
          viewport.transform,
          canvas.width,
          canvas.height,
        );
        return { canvas, vectors, labels, scale: 25.4 / (72 * scale) };
      } finally {
        page.cleanup();
      }
    },
  };
}
