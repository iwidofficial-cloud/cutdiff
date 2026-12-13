import type { NativeDrawing } from './dwg.ts';
declare const DWG_CODE: string;
export function localWorker(code: string) {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  try {
    const worker = new Worker(url);
    const release = () => URL.revokeObjectURL(url);
    worker.addEventListener('message', release, { once: true });
    worker.addEventListener('error', release, { once: true });
    const stop = worker.terminate.bind(worker);
    worker.terminate = () => {
      release();
      stop();
    };
    return worker;
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}
export async function nativeDrawing(file: File, signal?: AbortSignal) {
  if (file.size > 24 * 1024 * 1024) throw Error('DWG limit: 24 MiB');
  const bytes = await file.arrayBuffer();
  signal?.throwIfAborted();
  return new Promise<NativeDrawing>((resolve, reject) => {
    const worker = localWorker(DWG_CODE);
    const timer = setTimeout(() => fail('DWG timeout · 30 s'), 30000);
    function end() {
      worker.terminate();
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
    function fail(msg: string) {
      end();
      reject(Error(msg));
    }
    const abort = () => fail('Cancelled');
    signal?.addEventListener('abort', abort, { once: true });
    worker.onerror = () => fail('DWG decoder failed');
    worker.onmessage = ({ data }) => {
      end();
      if (data.error) reject(Error(data.error));
      else resolve(data);
    };
    worker.postMessage(bytes, [bytes]);
  });
}
