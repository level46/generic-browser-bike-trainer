// How fine the ride view is drawn (js/pace.js), on made-up devices.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Pace, STEPS } from '../js/pace.js';

// a device: fixed work plus work per pixel, shown on the next beat of the screen
const ride = (pace, { fixed = 2, area = 10, beat = 1000 / 60, secs = 40 } = {}) => {
  let changes = 0, t = 0, ms = beat;
  while (t < secs * 1000) { ms = Math.max(1, Math.ceil((fixed + area * pace.share ** 2 + (pace.shadows ? 0 : -4)) / beat - 1e-6)) * beat; t += ms; if (pace.frame(ms)) changes++; }
  return { ms, changes };
};

test('a device that is fast enough keeps the finest picture', () => {
  const p = new Pace();
  assert.equal(ride(p).changes, 0);
  assert.equal(p.share, 1);
});
test('a device that is a little too slow gets a coarser picture and runs smoothly', () => {
  const p = new Pace(), r = ride(p, { area: 21 }); // 23 ms: every second beat is missed
  assert.ok(r.ms < 17 && p.share < 1 && p.shadows, `${r.ms} ms at ${p.share}`);
});
test('a screen with 30 pictures a second keeps the fine picture', () => {
  const p = new Pace(), r = ride(p, { beat: 1000 / 30 });
  assert.equal(p.share, 1); assert.ok(p.shadows);
  assert.ok(r.changes <= 3, `${r.changes} changes`);
});
test('a very slow device ends at the coarsest step without shadows, and stays there', () => {
  const p = new Pace(); ride(p, { fixed: 30, area: 120, beat: 1 });
  assert.equal(p.share, STEPS.at(-1)); assert.equal(p.shadows, false);
  assert.equal(ride(p, { fixed: 30, area: 120, beat: 1 }).changes, 0);
});
test('pauses do not count, and a new look begins afresh', () => {
  const p = new Pace(); for (let i = 0; i < 500; i++) assert.equal(p.frame(i % 2 ? 900 : 16), false);
  ride(p, { area: 21 }); p.reset(); assert.equal(p.share, 1);
});
