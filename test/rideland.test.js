// The landscape of the trainer's ride view: the route's own line, the ground beside it and the shapes of houses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { routeLine, Land, earcut, area, buffers, surface } from '../js/rideland.js';

// 3 km out and the same way back, GPS a little off
const route = { lat: [43.05], lon: [11.65], total: 6000, eleAt: (d) => 500 + 20 * Math.sin((d < 3000 ? d : 6000 - d) / 300),
  posAt: (d) => { const q = d < 3000 ? d : 6000 - d; return { lat: 43.05 + q / 111000 * .6 + (d >= 3000 ? 2e-5 : 0), lon: 11.65 + q / 81350 * .8 }; } };
const land = () => { const l = new Land(routeLine(route), { make: null }); return { l, f: l.frame(14, Math.floor(l.ox * 2 ** 14), Math.floor(l.oy * 2 ** 14)) }; };

test('the way back uses the same road', () => {
  const L = routeLine(route);
  assert.equal(L.n, 1201);
  for (const i of [800, 1000, 1150]) { assert.ok(L.same[i] >= 0); assert.equal(L.x[i], L.x[L.same[i]]); }
  assert.ok(Math.hypot(L.x[600], L.z[600]) > 2900 && Math.hypot(L.x[600], L.z[600]) < 3050);
});

test('points of the road are 5 m apart', () => {
  const L = routeLine(route);
  for (let i = 1; i < 580; i++) assert.ok(Math.abs(Math.hypot(L.x[i] - L.x[i - 1], L.z[i] - L.z[i - 1]) - 5) < .2);
});

test('the ground has no holes and lies just under the road', () => {
  const { l, f } = land(), g = l.ground(f.X0, f.Z0, f.size);
  assert.ok(g.pos.every(Number.isFinite) && g.nor.every(Number.isFinite));
  assert.ok(g.ix.every((i) => i < g.pos.length / 3));
  for (const i of [20, 90, 160]) assert.ok(Math.abs(l.height(l.x[i], l.z[i]) - (l.y[i] - .06)) < .02);
});

test('a road is drawn once, gravel only where most of it is gravel', () => {
  const { l, f } = land(), vote = new Map(); for (let i = 0; i < 200; i++) vote.set(i, { s: 1, w: 4, rough: i % 10 === 0 });
  const r = l.road(f.X0, f.Z0, f.size, vote);
  assert.ok(r.kinds[0]); assert.equal(r.kinds[2], null);
  assert.ok(r.kinds[0].ix.length / 6 < 250);
});

test('roofs cover the whole house, also an L-shaped one', () => {
  const P = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]], t = earcut(P);
  assert.ok(area(P) > 0);
  assert.ok(Math.abs(t.reduce((s, q) => s + area(q.map((i) => P[i])), 0) - area(P)) < 1e-9);
});

test('every list of an answer is handed over', () => {
  assert.equal(buffers({ a: new Float32Array(2), b: [null, { c: new Uint32Array(1) }], d: 3 }).length, 2);
});

test('the wheels stand on the road as it is drawn, also beside its middle in a bend on a hill', () => {
  // a winding road, 10 % up
  const bends = { lat: [43.0379], lon: [11.6565], total: 1500, eleAt: (d) => 400 + d * .1, posAt: (d) => ({ lat: 43.0379 + d / 111000 * .7, lon: 11.6565 + 30 * Math.sin(d / 25) / 81350 }) };
  const l = new Land(routeLine(bends), { make: null }), f = l.frame(14, Math.floor(l.ox * 2 ** 14), Math.floor(l.oy * 2 ** 14)), r = l.road(f.X0, f.Z0, f.size, new Map()), w = new Float32Array(l.n).fill(5);
  for (let i = 0; i < r.width.length; i += 2) w[r.width[i]] = r.width[i + 1];
  const drawn = (x, z, y0) => { let best = NaN; for (const k of r.kinds) if (k) for (let i = 0; i < k.ix.length; i += 3) { const [p, q, s] = [0, 1, 2].map((e) => k.pos.subarray(k.ix[i + e] * 3, k.ix[i + e] * 3 + 3)), X = x - f.X0, Z = z - f.Z0, D = (q[2] - s[2]) * (p[0] - s[0]) + (s[0] - q[0]) * (p[2] - s[2]), u = ((q[2] - s[2]) * (X - s[0]) + (s[0] - q[0]) * (Z - s[2])) / D, v = ((s[2] - p[2]) * (X - s[0]) + (p[0] - s[0]) * (Z - s[2])) / D; if (u >= 0 && v >= 0 && u + v <= 1) { const h = u * p[1] + v * q[1] + (1 - u - v) * s[1]; if (Math.abs(h - y0) < 3 && !(h <= best)) best = h; } } return best; };
  let n = 0, worst = 0, before = 0;
  for (let i = 3; i < 150; i++) { const dx = l.x[i + 1] - l.x[i - 1], dz = l.z[i + 1] - l.z[i - 1], q = Math.hypot(dx, dz), x = l.x[i] - dz / q * 1.2 + dx / q * .5, z = l.z[i] + dx / q * 1.2 + dz / q * .5, h = drawn(x, z, l.y[i]); if (!Number.isFinite(h)) continue; n++; worst = Math.max(worst, Math.abs(surface(l, l.y, w, x, z, i) - h)); before = Math.max(before, h - (l.y[i] + .05)); }
  assert.ok(n > 100); assert.ok(worst < .002, `off by ${worst}`); if (process.env.SHOW) console.log({ n, worst, before });
});
