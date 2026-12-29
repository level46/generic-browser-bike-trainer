// The ride view's helper: works out the landscape (rideland.js) beside the page, so that riding stays smooth.
import { Land, buffers } from './rideland.js';
let land = null, id = 0, chain = Promise.resolve();
const make = (w, h) => new OffscreenCanvas(w, h);
self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'route') { id = m.id; land = new Land(m.line, { make, small: m.small }); const l = land; chain = l.level().then((y) => { if (land === l) self.postMessage({ type: 'line', id: m.id, y }); }).catch((err) => self.postMessage({ type: 'line', id: m.id, y: l.y, error: String(err) })); return; }
  if (m.id !== id) return; const l = land;
  chain.then(async () => {      // the road's heights first: the ground is laid against them
    try { const r = await l[m.type](m.x, m.y); if (l !== land) return; r.picture = r.picture.transferToImageBitmap(); self.postMessage({ type: m.type, id: m.id, x: m.x, y: m.y, r }, [...buffers(r), r.picture]); }
    catch (err) { self.postMessage({ type: m.type, id: m.id, x: m.x, y: m.y, error: String(err?.stack || err) }); }
  });
};
