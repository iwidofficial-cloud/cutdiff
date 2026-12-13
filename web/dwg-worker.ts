import { decodeDwg } from './dwg.ts';
self.onmessage = ({ data }) => {
  try {
    const decoded = decodeDwg(data);
    self.postMessage(decoded, { transfer: [decoded.faces.buffer] });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message.slice(0, 100) : 'DWG decode failed' });
  }
};
