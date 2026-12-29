// The bikes and riders of the trainer's ride view: the measurements must fit together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BIKES, buildCyclist, layout } from '../js/cyclist.js';

for (const kind of Object.keys(BIKES)) {
  test(`${BIKES[kind].name}: wheels, reach and legs fit`, () => {
    const l = layout(kind), B = l.B;
    assert.ok(Math.abs(B.rear[1] - B.wheel) < 1e-9 && Math.abs(B.front[1] - B.wheel) < 1e-9, 'both wheels stand on the ground');
    assert.ok(l.h0.distanceTo(l.front) > B.wheel + .015, 'the front wheel clears the frame');
    assert.ok(l.rear.distanceTo(l.bb) > B.wheel + .03, 'the rear wheel clears the bottom bracket');
    const arm = l.shoulder.clone().setZ(.16).distanceTo(l.grip); assert.ok(arm > .48 && arm < .61, `arm ${arm}`);
    const r = buildCyclist(kind); let n = 0;
    r.traverse((m) => { if (!m.isMesh) return; n += m.geometry.attributes.position.count / 3; assert.ok(m.geometry.attributes.position.array.every(Number.isFinite)); });
    assert.ok(n < 90000, `${n} triangles`);
    // all the way round: thigh and shin meet the shoe, so the leg is long enough
    const legs = r.children.filter((c) => c.children.length === 1 || c.children.length === 0); assert.ok(legs.length);
    for (let a = 0; a < 6.3; a += .2) { const p = l.bb.clone(); p.x -= Math.sin(a) * .1725 + .08; p.y -= Math.cos(a) * .1725 - .13; assert.ok(p.distanceTo(l.hip) < .435 + .43, `leg at ${a}`); r.userData.turn(a, a, 8); }
    r.userData.dispose();
  });
}
test('an unknown bike becomes the race bike', () => assert.equal(buildCyclist('tandem').userData.kind, 'race'));
