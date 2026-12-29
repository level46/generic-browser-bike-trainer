// The ride view (js/ride3d.js) orders one picture at a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Ride3D } from '../js/ride3d.js';

test('a view that wakes itself while drawing still draws once per refresh', () => {
  let queue = [], now = 0;
  const was = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame];
  globalThis.requestAnimationFrame = (f) => queue.push(f);
  globalThis.cancelAnimationFrame = () => {};
  try {
    const r = new Ride3D(null); let drawn = 0;
    r.on = true; r.pace = () => {}; r.step = () => { drawn++; r.moving = true; r.wake(); }; // as a change of fineness does
    r.wake();
    for (let i = 0; i < 20; i++) { const q = queue; queue = []; now += 16; for (const f of q) f(now); }
    assert.equal(drawn, 20);
  } finally { [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = was; }
});
