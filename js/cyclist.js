// The cyclist of the ride view and their bikes, built from simple shapes. Metres; x forward, y up, z to the right, the ground
// at y = 0. The frames follow real geometry (head angle, fork length, chain stays …); the rider is laid between saddle,
// pedals and handlebar. turn(crank, wheels) moves the legs with the pedals: hip, knee and ankle follow from the pedal's place.
import * as THREE from '../vendor/three.module.js';

const V = (x, y, z = 0) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0), PI = Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const BLACK = 0x17191c, DARK = 0x2a2d31, GREY = 0x9aa0a6, STEEL = 0xc3c7cb, SKIN = 0xd3a07c, WHITE = 0xf1f1ec;

// wheel: radius with tyre; ha: head angle, rake and ac (axle to crown) of the fork, ht: head tube; rise and stem lead to the handlebar
export const BIKES = {
  race: { name: 'Race bike', wheel: .336, tyre: .0135, rim: .05, spokes: 20, rear: [-.5, .336], front: [.49, .336], bb: [-.09, .27], ha: 73, rake: .045, ac: .375, ht: .145, rise: .03, stem: .11, cluster: .74, ring: .1, bar: 'drop', wide: .205, flare: 0, shoulder: [.13, 1.36], colour: 0xd71921, second: 0x1a1b1e, disc: .07,
    kit: { top: 0x1d5fd1, stripe: WHITE, legs: BLACK, helmet: WHITE, helmet2: 0x1d5fd1, shoe: WHITE, sock: WHITE, glove: BLACK, glasses: true } },
  gravel: { name: 'Gravel bike', wheel: .35, tyre: .021, rim: .03, spokes: 24, rear: [-.515, .35], front: [.53, .35], bb: [-.085, .28], ha: 71, rake: .048, ac: .395, ht: .165, rise: .035, stem: .085, cluster: .7, ring: .085, bar: 'drop', wide: .215, flare: .05, shoulder: [.12, 1.4], colour: 0x5d6f4e, second: 0xd9c9a3, disc: .08, knobs: .003, bags: true,
    kit: { top: 0xb5532a, stripe: 0xe7d9b8, legs: 0x2f3437, helmet: 0xd9c9a3, helmet2: BLACK, shoe: 0x4a4038, sock: 0xb5532a, glove: 0x3a3a35, glasses: true } },
  mtb: { name: 'Mountain bike', wheel: .37, tyre: .029, rim: .022, spokes: 28, rear: [-.535, .37], front: [.635, .37], bb: [-.1, .31], ha: 66.5, rake: .045, ac: .525, ht: .11, rise: .03, stem: .045, cluster: .6, ring: .068, bar: 'flat', wide: .37, sweep: .04, lift: .025, shoulder: [.07, 1.455], colour: 0x1fa3a0, second: 0xf28c1e, disc: .09, knobs: .006, shocks: true, flats: true,
    kit: { top: 0xf28c1e, stripe: 0x23272b, legs: 0x3b4148, helmet: 0x23272b, helmet2: 0xf28c1e, shoe: 0x23272b, sock: 0xf28c1e, glove: 0xf28c1e, glasses: true, loose: true, long: true, peak: true } },
  mini: { name: 'Mini velo', wheel: .25, tyre: .017, rim: .018, spokes: 20, rear: [-.475, .25], front: [.505, .25], bb: [-.08, .275], ha: 72, rake: .035, ac: .305, ht: .165, rise: .235, stem: .085, cluster: .72, ring: .092, bar: 'flat', wide: .275, sweep: .045, lift: .005, shoulder: [.05, 1.452], colour: 0xe9dfc6, second: 0x8a5230, thin: true, guards: true, flats: true,
    kit: { top: 0x2f4a6d, stripe: 0xe9dfc6, legs: 0x8b7a5e, helmet: 0x7fae9c, helmet2: 0x5d8a7a, shoe: 0xd8d4c8, sock: 0x2f4a6d, loose: true, city: true } },
};

function merge(list) {      // [geometry, colour] → one geometry with vertex colours; without a colour it brings its own
  const pos = [], nor = [], col = [], c = new THREE.Color();
  for (const [g0, hex] of list) { const g = g0.index ? g0.toNonIndexed() : g0, p = g.attributes.position.array, n = g.attributes.normal.array; for (let i = 0; i < p.length; i++) { pos.push(p[i]); nor.push(n[i]); } if (hex == null) for (const v of g.attributes.color.array) col.push(v); else { c.set(hex); for (let i = 0; i < p.length / 3; i++) col.push(c.r, c.g, c.b); } g0.dispose(); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); return g;
}
const between = (g, a, b) => g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
const tube = (a, b, r, r2 = r, n = 12) => between(new THREE.CylinderGeometry(r2, r, a.distanceTo(b), n), a, b);
const pill = (a, b, r, n = 10) => between(new THREE.CapsuleGeometry(r, a.distanceTo(b), 4, n), a, b);
const bent = (pts, r, n = 24, m = 8) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n, r, m);
const axle = (at, r, w, n = 20, r2 = r) => new THREE.CylinderGeometry(r, r2, w, n).rotateX(PI / 2).translate(at.x, at.y, at.z);
const ball = (at, r, sx = 1, sy = 1, sz = 1, n = 14) => new THREE.SphereGeometry(r, n, Math.ceil(n * .7)).scale(sx, sy, sz).translate(at.x, at.y, at.z);
const box = (at, w, h, d, turn = 0) => new THREE.BoxGeometry(w, h, d).rotateZ(turn).translate(at.x, at.y, at.z);

/** a skin over rings: [{ p: middle, u: direction, w: half width, f: half depth in front, b: behind }]; colour(t, angle) gives a hex */
function loft(rings, colour, n = 28) {
  const pt = (r, k) => { const a = k / n * PI * 2, c = Math.cos(a), s = Math.sin(a), nx = r.u.y, ny = -r.u.x, d = c > 0 ? r.f : r.b, e = .86, q = (v) => Math.sign(v) * Math.abs(v) ** e; return V(r.p.x + nx * q(c) * d, r.p.y + ny * q(c) * d, q(s) * r.w); };
  const m = rings.length, idx = new THREE.BufferGeometry(), P = [], I = []; for (const r of rings) for (let k = 0; k < n; k++) { const p = pt(r, k); P.push(p.x, p.y, p.z); }
  for (let j = 0; j + 1 < m; j++) for (let k = 0; k < n; k++) { const a = j * n + k, b = j * n + (k + 1) % n; I.push(a, a + n, b, b, a + n, b + n); }
  idx.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); idx.setIndex(I); idx.computeVertexNormals(); const g = idx.toNonIndexed(), col = [], c = new THREE.Color(); idx.dispose();
  for (let j = 0; j + 1 < m; j++) for (let k = 0; k < n; k++) { c.set(colour((j + .5) / (m - 1), (k + .5) / n * PI * 2)); for (let i = 0; i < 6; i++) col.push(c.r, c.g, c.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); return g;
}
/** a limb hanging down from the origin: [[how far down, radius, shift forward]], round at both ends */
function limb(P, from = 0, to = 1) {
  const at = (t, k) => { let i = 0; while (i < P.length - 2 && P[i + 1][0] < t) i++; const f = clamp((t - P[i][0]) / (P[i + 1][0] - P[i][0]), 0, 1), s = f * f * (3 - 2 * f); return P[i][k] + (P[i + 1][k] - P[i][k]) * s; }, len = P.at(-1)[0], out = [], r0 = at(from * len, 1), r1 = at(to * len, 1);
  const pts = []; for (let i = 0; i <= 4; i++) { const a = PI / 2 - i / 4 * PI / 2; pts.push([-from * len + Math.sin(a) * r0 * (from ? .12 : 1), Math.cos(a) * r0]); } for (let i = 1; i < 14; i++) { const t = (from + (to - from) * i / 14) * len; pts.push([-t, at(t, 1)]); } for (let i = 0; i <= 4; i++) { const a = i / 4 * PI / 2; pts.push([-to * len - Math.sin(a) * r1 * (to < 1 ? .12 : 1), Math.cos(a) * r1]); }
  for (const [y, r] of pts.reverse()) out.push(new THREE.Vector2(Math.max(0, r), y)); const g = new THREE.LatheGeometry(out, 18), q = g.attributes.position; for (let i = 0; i < q.count; i++) q.setX(i, q.getX(i) + at(clamp(-q.getY(i), 0, len), 2)); return g;
}
const place = (g, a, b) => g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, -1, 0), b.clone().sub(a).normalize())).translate(a.x, a.y, a.z);

/** the places a rider touches and the joints of the frame, worked out from the numbers above */
export function layout(kind) {
  const B = BIKES[kind], a = B.ha * PI / 180, up = V(-Math.cos(a), Math.sin(a)), out = V(Math.sin(a), Math.cos(a)), rear = V(...B.rear), front = V(...B.front), bb = V(...B.bb);
  const base = front.clone().addScaledVector(out, -B.rake), h0 = base.clone().addScaledVector(up, B.ac), h1 = h0.clone().addScaledVector(up, B.ht), clamp_ = h1.clone().addScaledVector(up, B.rise), bar = clamp_.clone().add(V(B.stem, .012 + (B.lift ?? 0)));
  const seat = bb.clone().add(V(-.203, .692)), hip = seat.clone().add(V(.02, .067)), grip = B.bar === 'drop' ? bar.clone().add(V(.095, .042, B.wide + B.flare * .2)) : bar.clone().add(V(-B.sweep * .8, 0, B.wide - .055));
  return { B, up, out, rear, front, bb, base, h0, h1, clamp: clamp_, bar, seat, hip, grip, top: bb.clone().lerp(seat, B.cluster), shoulder: V(...B.shoulder) };
}

export function buildCyclist(kind = 'race') {
  if (!BIKES[kind]) kind = 'race';
  const { B, up, out, rear, front, bb, base, h0, h1, clamp: neck, bar, seat, hip: hips, grip, top, shoulder: S } = layout(kind), K = B.kit, C = B.colour, C2 = B.second, own = [];
  const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .34, metalness: .18 }), cloth = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .82 }), rubber = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .93 }), lamp = new THREE.MeshBasicMaterial({ vertexColors: true }); own.push(paint, cloth, rubber, lamp);
  const root = new THREE.Group(), add = (to, parts, mat = paint) => { const m = new THREE.Mesh(merge(parts), mat); own.push(m.geometry); m.castShadow = true; to.add(m); return m; };
  const at = (p, z) => p.clone().setZ(z), mix = (a, b, t) => a.clone().lerp(b, t), sides = [-1, 1], thin = B.thin ? .74 : 1;

  // ---- frame, fork, seat post
  const f = [], soft = [], lights = [], hub = B.tyre + .045, W = B.tyre + .012;
  const t1 = mix(h1, h0, .2), d1 = mix(h0, h1, .22), cut = mix(bb, d1, .42), cut2 = mix(bb, d1, .74);
  f.push([tube(bb, top, .0165 * thin), C], [tube(mix(top, bb, .05), t1, .016 * thin, .0185 * thin), C], [tube(bb, cut, .025 * thin, .024 * thin), C], [tube(cut, cut2, .0243 * thin, .0238 * thin), C2], [tube(cut2, d1, .0238 * thin, .023 * thin), C]);
  f.push([tube(h0, h1, .0235 * thin + .002, .021 * thin + .002, 18), C], [tube(h1, h1.clone().addScaledVector(up, .012), .021, .019, 18), BLACK], [tube(h0.clone().addScaledVector(up, -.01), h0, .023, .025, 18), BLACK], [axle(bb, .023, .072), BLACK], [axle(bb, .026, .05), C]);
  f.push([tube(top, mix(top, seat, .06), .0195, .0195), BLACK], [tube(top, seat.clone().add(V(.004, -.04)), .0136), B.thin ? STEEL : BLACK], [box(seat.clone().add(V(.004, -.036)), .045, .018, .03), BLACK]);
  if (B.thin) for (const [p, d] of [[h0, up], [h1, up.clone().negate()], [bb, top.clone().sub(bb).normalize()], [top, bb.clone().sub(top).normalize()]]) f.push([tube(p, p.clone().addScaledVector(d, .03), .0235, .0185), C2]);
  for (const s of sides) {
    const r = at(rear, s * hub), k = mix(bb, rear, .16);
    f.push([tube(at(bb, s * .022), at(k, s * (W + .006)), .012 * thin, .0115 * thin), C], [tube(at(k, s * (W + .006)), r, .0115 * thin, .0085 * thin), C], [tube(at(mix(top, bb, .1), s * .012), at(mix(top, rear, .3), s * (W + .004)), .0085 * thin, .008 * thin), C], [tube(at(mix(top, rear, .3), s * (W + .004)), r, .008 * thin, .0065 * thin), C], [box(r, .034, .03, .006), C], [axle(at(rear, s * (hub + .006)), .009, .008), STEEL]);
  }
  f.push([tube(at(mix(top, rear, .32), -W), at(mix(top, rear, .32), W), .006), C]);
  const crown = h0.clone().addScaledVector(up, -.018), fw = B.tyre + .02;
  if (B.shocks) {      // a suspension fork: gold tubes above, black ones below
    f.push([box(crown.clone().addScaledVector(out, .012), .06, .034, .15, -(PI / 2 - B.ha * PI / 180)), BLACK]);
    for (const s of sides) { const z = s * .062, u = crown.clone().addScaledVector(out, .02), m = front.clone().addScaledVector(up, B.ac * .6), low = front.clone().addScaledVector(up, .01); f.push([tube(at(u, z), at(m, z), .0155, .0155, 16), 0xb98f4a], [tube(at(m, z), at(low, z), .0215, .0185, 16), BLACK], [tube(at(m.clone().addScaledVector(up, .008), z), at(m, z), .019, .0225, 16), DARK], [tube(at(u.clone().addScaledVector(up, .026), z), at(u, z), .017, .019, 16), s > 0 ? C2 : GREY], [axle(at(front, s * .058), .013, .03), BLACK]); }
    f.push([bent([at(front.clone().addScaledVector(up, B.ac * .56), -.062), front.clone().addScaledVector(up, B.wheel + .035).addScaledVector(out, .02), at(front.clone().addScaledVector(up, B.ac * .56), .062)], .012, 14), BLACK]);
  } else {
    f.push([ball(crown, .027, 1, .8, 1.25), C]); for (const s of sides) { const knee_ = base.clone().addScaledVector(up, B.ac * .5).addScaledVector(out, .006); f.push([bent([at(crown, s * .016), at(crown.clone().addScaledVector(up, -.035).addScaledVector(out, .004), s * fw), at(knee_, s * (fw + .012)), at(front, s * .05)], .0112 * thin + .001, 18), s > 0 && !B.thin ? C2 : C], [axle(at(front, s * .056), .009, .008), STEEL], [box(at(front, s * .05), .022, .026, .007), C]); }
  }

  // ---- saddle
  { const g = new THREE.SphereGeometry(1, 26, 14), q = g.attributes.position; for (let i = 0; i < q.count; i++) { const x = q.getX(i), t = (x + 1) / 2, y = q.getY(i), z = q.getZ(i), w = .072 - .05 * clamp(t * 1.15, 0, 1) ** .8; q.setXYZ(i, x * .134, (y > 0 ? y * (.018 + .008 * (1 - t)) : y * .036) - (y > 0 ? .012 * Math.exp(-z * z * 9) * (t < .75 ? 1 : .3) : 0) + .008 * (1 - t) ** 3, z * w); } g.computeVertexNormals(); g.translate(seat.x + .02, seat.y - .012, 0); soft.push([g, B.thin ? C2 : BLACK]); for (const s of sides) f.push([bent([V(seat.x - .075, seat.y - .02, s * .034), V(seat.x - .03, seat.y - .036, s * .023), V(seat.x + .05, seat.y - .036, s * .022), V(seat.x + .115, seat.y - .02, s * .012)], .0035, 14, 6), STEEL]); }

  // ---- stem, handlebar, controls
  f.push([tube(h1.clone().addScaledVector(up, .01), neck, .0155, .015, 16), B.thin ? STEEL : BLACK]); if (!B.thin) for (let i = 1; i < 3; i++) f.push([tube(h1.clone().addScaledVector(up, i * .011), h1.clone().addScaledVector(up, i * .011 + .001), .0175), GREY]);
  const sb = bar.clone().add(V(0, -(B.lift ?? 0) * .8)); f.push([tube(neck.clone().addScaledVector(up, -.016), neck.clone().addScaledVector(up, .018), .02, .019, 16), B.thin ? STEEL : BLACK], [tube(neck, sb, .0165, .0155), B.thin ? STEEL : BLACK], [axle(sb, .0205, .042), B.thin ? STEEL : BLACK], [ball(neck.clone().addScaledVector(up, .02), .012), GREY]);
  const hose = (pts) => f.push([bent(pts, .0028, 20, 5), BLACK]);
  if (B.bar === 'drop') {
    f.push([tube(at(bar, -.09), at(bar, .09), .0155), BLACK]); for (const s of sides) {
      const z = s * B.wide, p = bar, o = (k) => z + s * B.flare * k; f.push([tube(at(bar, s * .08), at(bar, s * (B.wide - .02)), .0145, .0135), BLACK]);
      soft.push([bent([V(p.x, p.y, s * .12), V(p.x + .004, p.y, z - s * .03), V(p.x + .035, p.y + .003, z), V(p.x + .078, p.y - .008, o(.1)), V(p.x + .102, p.y - .045, o(.4)), V(p.x + .085, p.y - .092, o(.75)), V(p.x + .035, p.y - .122, o(1)), V(p.x - .045, p.y - .128, o(1.1))], .0163, 40, 10), B.bags ? C2 : BLACK], [axle(V(p.x - .047, p.y - .128, o(1.1)), .001, .001), BLACK], [ball(V(p.x - .047, p.y - .128, o(1.1)), .0163), BLACK]);
      soft.push([pill(V(p.x + .058, p.y + .006, o(.1)), V(p.x + .118, p.y + .026, o(.15)), .019, 12), BLACK], [pill(V(p.x + .124, p.y + .022, o(.15)), V(p.x + .133, p.y + .052, o(.15)), .0165, 12), BLACK]);
      f.push([bent([V(p.x + .128, p.y + .012, o(.2)), V(p.x + .142, p.y - .028, o(.35)), V(p.x + .128, p.y - .075, o(.65)), V(p.x + .118, p.y - .1, o(.85))], .0052, 14, 7), DARK]);
    }
    hose([at(bar, .05), V(bar.x + .055, bar.y - .05, .035), V(h0.x + .06, h0.y + .06, .03), mix(crown, front, .2).setZ(-fw - .012)]);
  } else {
    const rise = B.lift ?? 0; for (const s of sides) {
      const end = V(bar.x - B.sweep, bar.y, s * B.wide), i0 = V(bar.x - B.sweep * .45, bar.y, s * (B.wide - .13)); f.push([bent([at(sb, 0), at(sb, s * .05), V(bar.x, bar.y - rise * .1, s * .11), i0], .0125, 20), B.thin ? STEEL : BLACK]); soft.push([tube(i0, end, .0165, .0165, 14), B.thin ? C2 : BLACK]); for (const k of [0, 1]) f.push([tube(mix(i0, end, k * .93), mix(i0, end, k * .93 + .07), .0185, .0185, 14), k ? C2 : DARK]);
      const c = mix(sb.clone().setZ(s * .1), i0, .62); f.push([box(c, .03, .022, .034), DARK], [bent([c.clone().add(V(.02, -.004, 0)), c.clone().add(V(.05, -.012, s * .03)), i0.clone().add(V(.055, -.02, s * .055))], .0048, 10, 7), DARK], [axle(c.clone().add(V(-.012, -.018, s * .012)), .009, .016), GREY]); hose([c.clone().add(V(.02, 0, -s * .02)), V(bar.x + .085, bar.y - .03, s * .05), V(h1.x + .055, h1.y - .02, s * .025), mix(h1, h0, .6).add(V(.024, 0, s * .012))]);
    }
  }
  f.push([box(bar.clone().add(V(.045, .024)), .072, .009, .046, .12), BLACK]); lights.push([box(bar.clone().add(V(.045, .0292)), .058, .001, .038, .12), 0x9fc3a6], [box(mix(top, seat, .52).add(V(-.021, 0)), .008, .034, .022, .28), 0xff2a1f]);

  // ---- bottles, bags, mudguards
  const down = d1.clone().sub(bb).normalize(), dn = V(-down.y, down.x), flask = (a, b, col) => { const m = mix(a, b, .72); f.push([tube(a, m, .036, .036, 20), col], [tube(a.clone().lerp(b, .22), a.clone().lerp(b, .42), .0366, .0366, 20), C2 === BLACK ? C : C2], [tube(m, mix(a, b, .82), .036, .026, 20), col], [tube(mix(a, b, .82), mix(a, b, .93), .026, .024, 16), BLACK], [ball(b, .011), BLACK]); const d = b.clone().sub(a).normalize(); for (const s of sides) f.push([pill(at(a.clone().addScaledVector(d, -.004), s * .02), at(mix(a, b, .62), s * .038), .0032, 6), BLACK]); };
  { const a = mix(bb, d1, B.shocks ? .3 : .27).addScaledVector(dn, .064), b = a.clone().addScaledVector(down, .2); flask(a, b, B.thin ? STEEL : WHITE); }
  if (kind === 'race') { const d = top.clone().sub(bb).normalize(), n = V(d.y, -d.x), a = mix(bb, top, .34).addScaledVector(n, .056); flask(a, a.clone().addScaledVector(d, .2), WHITE); }
  if (B.bags) {      // a bag in the frame under the top tube, one behind the saddle, a roll at the bar
    const a = mix(top, t1, .1), b = mix(top, t1, .9) , sh = new THREE.Shape([[a.x, a.y - .018], [b.x, b.y - .018], [b.x - .012, b.y - .085], [mix(top, bb, .24).x + .03, mix(top, bb, .24).y]].map((p) => new THREE.Vector2(...p))); soft.push([new THREE.ExtrudeGeometry(sh, { depth: .036, bevelEnabled: true, bevelSize: .006, bevelThickness: .008, bevelSegments: 2 }).translate(0, 0, -.018), 0x4a4238]); f.push([pill(V(a.x + .06, a.y - .034, .029), V(b.x - .04, b.y - .034, .029), .0022, 5), C2]);
    soft.push([pill(seat.clone().add(V(-.02, -.075)), seat.clone().add(V(-.15, -.035)), .042, 14).scale(1, 1, 1.15), 0x4a4238], [tube(seat.clone().add(V(-.085, -.055)), seat.clone().add(V(-.095, -.052)), .0435, .0435, 16).scale(1, 1, 1.15), C2], [axle(bar.clone().add(V(.055, -.052)), .042, .2, 18), 0x4a4238]); for (const s of sides) soft.push([axle(bar.clone().add(V(.055, -.052, s * .06)), .0435, .014, 18), C2]);
  }
  if (B.guards) { const arc = (p, a0, a1) => { const pts = []; for (let i = 0; i <= 18; i++) { const a = a0 + (a1 - a0) * i / 18; pts.push(V(p.x + Math.cos(a) * (B.wheel + .016), p.y + Math.sin(a) * (B.wheel + .016))); } const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 36, .024, 10); const q = g.attributes.position; for (let i = 0; i < q.count; i++) { const x = q.getX(i) - p.x, y = q.getY(i) - p.y, l = Math.hypot(x, y), k = B.wheel + .016 + Math.max(-.004, l - B.wheel - .016) * .5; q.setXY(i, p.x + x / l * k, p.y + y / l * k); } g.computeVertexNormals(); return g; }; f.push([arc(rear, .1, 3.3), STEEL], [arc(front, .55, 2.9), STEEL]); for (const s of sides) f.push([pill(at(rear, s * hub), V(rear.x - .235, rear.y + .13, s * .02), .0022, 5), STEEL], [pill(at(front, s * .05), V(front.x - .23, front.y + .14, s * .02), .0022, 5), STEEL]);
    f.push([axle(crown.clone().add(V(.065, .035)), .001, .001), BLACK], [between(new THREE.SphereGeometry(.03, 16, 12), crown.clone().add(V(.04, .035)), crown.clone().add(V(.08, .035))), STEEL]); lights.push([ball(crown.clone().add(V(.078, .035)), .024, .55, 1, 1), 0xfff6d8]); }

  // ---- chain, cassette, derailleur; brakes
  const cz = .046, dir = rear.clone().sub(bb).normalize(), nn = V(-dir.y, dir.x); const jock = rear.clone().add(V(.012, -.066)), jock2 = rear.clone().add(V(.048, -.125 * (B.wheel > .3 ? 1 : .8)));
  f.push([tube(at(bb.clone().addScaledVector(nn, -B.ring), cz), at(rear.clone().addScaledVector(nn, -.036), cz), .0036, .0036, 6), 0x5c5f63], [tube(at(bb.clone().addScaledVector(nn, B.ring), cz), at(jock2.clone().add(V(0, -.012)), cz), .0036, .0036, 6), 0x5c5f63]); for (let i = 0; i < 7; i++) f.push([axle(at(rear, .026 + i * .0036), .052 - i * .0044 + (B.shocks ? .016 : 0), .0018, 26), i % 2 ? 0x84888d : 0xa4a8ad]);
  f.push([axle(at(jock, cz), .014, .006, 14), DARK], [axle(at(jock2, cz), .014, .006, 14), DARK], [pill(at(jock, cz + .007), at(jock2, cz + .007), .008), BLACK], [pill(at(rear.clone().add(V(-.004, -.018)), hub + .012), at(jock, cz + .014), .0095), BLACK]);
  if (B.disc) { f.push([box(at(rear.clone().add(V(.045, .06)), -hub + .012), .05, .03, .024, .9), BLACK], [box(at(front.clone().add(V(-.055, .055)), -.044), .028, .055, .026, .25), BLACK]); }
  else for (const [p, a] of [[crown.clone().add(V(.03, -.004)), 0], [mix(top, rear, .34).add(V(-.012, .02)), .6]]) for (const s of sides) f.push([bent([p, V(p.x, p.y - .012, s * .034), V(p.x - .006, p.y - .052, s * .026)], .0052, 10, 6).rotateZ(0 * a), STEEL]);
  add(root, f); add(root, soft, rubber); add(root, lights, lamp).castShadow = false;

  // ---- wheels: tyre with its tread, rim, hub, disc, and spokes that become a haze when they turn fast
  const spokes = new THREE.MeshStandardMaterial({ color: 0xb9bdc2, roughness: .4, transparent: true }), haze = new THREE.MeshBasicMaterial({ color: 0x8f9499, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }); own.push(spokes, haze);
  const wheels = [rear, front].map((p, k) => {
    const w = new THREE.Group(); w.position.copy(p); const R = B.wheel - (B.knobs ?? 0), T = B.tyre, bed = R - 2 * T + .004, in_ = bed - B.rim, prof = [[in_, 0], [in_ + .006, .0085], [bed - .012, .0125], [bed - .002, .0115], [bed, 0], [bed - .002, -.0115], [bed - .012, -.0125], [in_ + .006, -.0085], [in_, 0]];
    const ty = [[new THREE.TorusGeometry(R - T, T, 14, 72), 0x1b1c1e]]; if (B.thin || B.bags) for (const s of sides) ty.push([new THREE.TorusGeometry(R - T * 1.25, T * .93, 10, 72).scale(1, 1, 1.05).translate(0, 0, s * .0006), 0xb08a5a]);
    if (B.knobs) { const n = B.shocks ? 58 : 76; for (let i = 0; i < n; i++) for (const s of B.shocks ? [-1, 0, 1] : [-.7, .7]) { const a = (i + (s ? 0 : .5)) / n * PI * 2, q = s * .62, r = R - T + Math.cos(q) * (T + B.knobs * .3); ty.push([new THREE.BoxGeometry(B.knobs * 1.6, B.shocks ? .015 : .009, B.shocks ? .013 : .008).rotateY(-q).translate(r, 0, Math.sin(q) * T * 1.04).rotateZ(a), 0x232427]); } }
    add(w, ty, rubber); const hz_ = k ? .03 : .034, parts = [[new THREE.LatheGeometry(prof.map((q) => new THREE.Vector2(...q)), 72).rotateX(PI / 2), B.thin ? STEEL : 0x202226], [axle(V(0, 0), k ? .011 : .015, .07), B.thin ? STEEL : BLACK], [pill(V(bed - B.rim + .002, 0), V(in_ - .026, 0), .0022, 5), STEEL]]; for (const s of sides) parts.push([axle(V(0, 0, s * hz_ * .8), .021, .003), B.thin ? STEEL : DARK]);
    if (kind === 'race') for (const s of sides) for (const a of [0, PI]) for (let i = 0; i < 9; i++) parts.push([box(V(0, 0), .022, .0104, .0008).rotateY(0).translate(bed - B.rim * .55, 0, s * .0118).rotateZ(a + i * .034), C]);
    if (B.disc) { parts.push([new THREE.TorusGeometry(B.disc - .007, .0072, 4, 48).scale(1, 1, .14).translate(0, 0, -.04), STEEL], [axle(V(0, 0, -.04), .024, .004), BLACK]); for (let i = 0; i < 6; i++) { const a = i / 6 * PI * 2; parts.push([pill(V(Math.cos(a) * .02, Math.sin(a) * .02, -.04), V(Math.cos(a + .5) * (B.disc - .012), Math.sin(a + .5) * (B.disc - .012), -.04), .0024, 5), GREY]); } }
    add(w, parts); const s = []; for (let i = 0; i < B.spokes; i++) { const a = i / B.spokes * PI * 2, b = a + (i % 2 ? .75 : -.75), z = i % 4 < 2 ? hz_ * .8 : -hz_ * .8; s.push([tube(V(Math.cos(b) * .019, Math.sin(b) * .019, z), V(Math.cos(a) * (in_ + .003), Math.sin(a) * (in_ + .003), 0), .0011, .0011, 4), WHITE]); }
    add(w, s, spokes).castShadow = false; const hz = new THREE.Mesh(new THREE.RingGeometry(.022, in_, 48), haze); own.push(hz.geometry); w.add(hz); root.add(w); return w;
  });

  // ---- cranks, chain rings, pedals (which stay level under the shoe)
  const L = .1725, Z = .122, crank = new THREE.Group(); crank.position.copy(bb); root.add(crank); const metal = B.thin ? STEEL : BLACK, cr = [];
  for (const [r, z] of B.shocks || B.bags || B.thin ? [[B.ring, cz]] : [[B.ring, cz + .003], [B.ring * .76, cz - .005]]) { cr.push([new THREE.TorusGeometry(r - .004, .0042, 6, 56).scale(1, 1, .6).translate(0, 0, z), DARK]); const n = Math.round(r * 420); for (let i = 0; i < n; i++) cr.push([box(V(r + .001, 0, z), .006, .0055, .002).rotateZ(i / n * PI * 2), GREY]); }
  for (let i = 0; i < 4; i++) { const a = i * PI / 2 + .6; cr.push([tube(V(0, 0, .052), V(Math.cos(a) * (B.ring - .006), Math.sin(a) * (B.ring - .006), cz + .004), .011, .007), metal]); } cr.push([axle(V(0, 0, .055), .021, .016), metal], [axle(V(0, 0, -.055), .018, .012), metal]);
  for (const s of sides) cr.push([between(new THREE.CapsuleGeometry(.0125, L, 4, 12).scale(1, 1, .62), V(0, 0, s * .068), V(0, -s * L, s * .08)), metal], [axle(V(0, -s * L, s * .092), .0065, .022), STEEL]); add(crank, cr);
  const pedals = sides.map(() => { const g = new THREE.Group(); add(g, B.flats ? [[box(V(0, 0), .1, .014, .088), DARK], [box(V(0, 0), .06, .0142, .05), BLACK], ...[-1, 1].flatMap((a) => [-1, 0, 1].map((b) => [box(V(a * .044, .008, b * .036), .004, .005, .004), GREY]))] : [[box(V(.004, 0), .062, .011, .048), DARK], [box(V(.03, .002), .02, .014, .034), GREY]]); root.add(g); return g; });

  // ---- rider: trunk and head
  const man = new THREE.Group(); root.add(man); const back = S.clone().sub(hips), len = back.length(), u0 = back.clone().normalize(), n0 = V(-u0.y, u0.x), arch = kind === 'race' ? .062 : .048, spine = (t) => hips.clone().addScaledVector(u0, (t * 1.16 - .1) * len).addScaledVector(n0, arch * Math.sin(clamp(t * 1.05, 0, 1) * PI) - .012), sec = K.loose ? [[0, .06, .05, .06], [.05, .13, .09, .1], [.14, .165, .11, .118], [.3, .158, .112, .108], [.5, .162, .118, .106], [.72, .178, .122, .108], [.86, .186, .108, .1], [.94, .15, .082, .082], [1, .068, .058, .056]] : [[0, .055, .045, .055], [.05, .125, .085, .1], [.14, .158, .104, .115], [.32, .138, .1, .1], [.5, .147, .11, .1], [.72, .17, .118, .104], [.86, .18, .104, .096], [.94, .142, .078, .078], [1, .062, .054, .052]];
  const rings = []; for (let i = 0; i <= 44; i++) { const t = i / 44, a = spine(t - .01), b = spine(t + .01); let k = 0; while (k < sec.length - 2 && sec[k + 1][0] < t) k++; const g = clamp((t - sec[k][0]) / (sec[k + 1][0] - sec[k][0]), 0, 1), e = g * g * (3 - 2 * g), v = (j) => sec[k][j] + (sec[k + 1][j] - sec[k][j]) * e; rings.push({ p: spine(t), u: b.sub(a).normalize(), w: v(1), f: v(2), b: v(3) }); }
  const hem = K.loose ? .16 : .2, dark = new THREE.Color(K.top).multiplyScalar(.72).getHex(); const trunk = [[loft(rings, (t, a) => { const zip = a < .11 || a > PI * 2 - .11, rear_ = Math.abs(a - PI) < 1.25; if (t < hem) return K.legs; if (K.city) return t > .5 && t < .8 && Math.floor(t * 44) % 5 < 2 ? K.stripe : K.top; if (t > .975) return K.stripe; if (zip && !K.loose) return DARK; if (!K.loose && rear_ && t > .24 && t < .43) return t > .405 || Math.abs(Math.abs(a - PI) - .42) < .07 ? dark : K.top; if (t > .6 && t < .68) return K.stripe; if (t > .68 && t < .7 || Math.abs(Math.abs(a - PI) - PI / 2) < .16 && t < .6) return dark; return K.top; })]];
  for (const s of sides) trunk.push([ball(hips.clone().add(V(-.02, .002, s * .07)), .094, .98, .92, .92, 20), K.legs]); add(man, trunk, cloth);
  const head = new THREE.Group(), nape = S.clone().addScaledVector(u0, .03); head.position.copy(nape).add(V(.062 + (kind === 'race' ? .02 : 0), .068)); add(man, [[tube(nape.clone().add(V(-.018, -.045)), head.position.clone().add(V(-.005, .03)), .06, .05, 18), SKIN]], cloth); man.add(head);
  { const c = V(.03, .085), H = [], hair = 0x3d2b20, G = K.helmet, G2 = K.helmet2;
    H.push([ball(c, 1, .094, .112, .076, 24), SKIN], [ball(V(.062, .028), 1, .052, .036, .05, 16), SKIN], [ball(V(.126, .068), 1, .017, .015, .0115, 10), SKIN], [pill(V(.117, .094), V(.128, .072), .008), SKIN], [ball(V(.108, .033), 1, .011, .0045, .021, 10), 0xb06a5c], [ball(V(-.012, .072), 1, .068, .07, .071, 18), hair]); for (const s of sides) H.push([ball(V(.018, .072, s * .076), 1, .015, .023, .008, 10), SKIN], [bent([V(.05, .12, s * .076), V(.05, .06, s * .0775), V(.056, .015, s * .056), V(.056, -.006, s * .02), V(.056, -.009, 0)], .0028, 16, 5), BLACK], [bent([V(-.012, .12, s * .073), V(.02, .055, s * .0775), V(.05, .02, s * .061)], .0028, 10, 5), BLACK]);
    if (K.glasses) { const lens = new THREE.SphereGeometry(1, 28, 8, PI * .56, PI * .88, PI * .385, PI * .15).scale(.1, .122, .083).translate(.034, .088, 0); H.push([lens, 0x14161b], [new THREE.SphereGeometry(1, 28, 3, PI * .54, PI * .92, PI * .37, PI * .02).scale(.102, .124, .085).translate(.034, .088, 0), C]); } else for (const s of sides) H.push([ball(V(.113, .092, s * .03), 1, .008, .0085, .0125, 10), WHITE], [ball(V(.1195, .092, s * .03), 1, .004, .0055, .0055, 8), 0x2a1d14], [pill(V(.117, .11, s * .02), V(.111, .111, s * .042), .0032, 5), hair]);
    const shell = new THREE.SphereGeometry(1, 36, 18, 0, PI * 2, 0, PI * .53).scale(K.city ? .128 : .142, K.city ? .108 : .112, K.city ? .102 : .1).rotateZ(-.1).translate(.024, .108, 0); H.push([shell, G], [new THREE.TorusGeometry(1, .06, 6, 40).rotateX(PI / 2).scale(K.city ? .125 : .138, .1, K.city ? .099 : .097).rotateZ(-.1).translate(.024, .103, 0), G2]);
    // vents: dark slots along the shell
    const sk = (a, z, lift = 1) => { const rx = (K.city ? .128 : .142) * lift, ry = (K.city ? .108 : .112) * lift, rz = (K.city ? .102 : .1), q = Math.sqrt(Math.max(0, 1 - (z / rz) ** 2)), x = Math.cos(a) * rx * q, y = Math.sin(a) * ry * q, co = Math.cos(-.1), si = Math.sin(-.1); return V(.024 + x * co - y * si, .108 + x * si + y * co, z); };
    const slot = (a0, a1, z, r, col) => { const p = []; for (let i = 0; i <= 6; i++) p.push(sk(a0 + (a1 - a0) * i / 6, z, .985)); H.push([bent(p, r, 14, 7), col]); }; if (K.city) for (const z of [-.05, 0, .05]) slot(1.1, 1.9, z, .006, BLACK); else for (const z of [-.068, -.036, 0, .036, .068]) { slot(.42, 1.18, z, .0088, BLACK); slot(1.42, 2.2, z, .0088, BLACK); slot(2.42, 2.85, z, .007, BLACK); }
    if (K.peak) { const g = new THREE.CylinderGeometry(.098, .108, .006, 24, 1, false, PI * .2, PI * .6).scale(1.15, 1, .95).rotateZ(.12).translate(.075, .15, 0); H.push([g, G2]); } add(head, H, cloth); }

  // ---- arms: sleeve, forearm, glove with fingers round the bar
  const sleeves = [], arms = [], A1 = .315, A2 = .3; for (const s of sides) {
    const a = S.clone().add(V(-.004, -.022, s * .16)), h = at(grip, s * grip.z).add(V(B.bar === 'drop' ? -.05 : -.022, B.bar === 'drop' ? .022 : .03, 0)), e = knee(a, h, A1, A2, B.shocks ? V(-.25, -.55, s * .9) : V(-.35, -1, s * .4)), P1 = [[0, .06, 0], [.08, .055, 0], [.17, .045, 0], [.25, .04, 0], [A1, .038, 0]], P2 = [[0, .038, 0], [.06, .0415, 0], [.15, .034, 0], [.24, .025, 0], [A2, .0235, 0]], fat = (P, k, q = 0) => P.map(([y, r, x]) => [y, r * k + q, x]);
    if (K.long) { sleeves.push([place(limb(fat(P1, 1.06, .006)), a, e), K.top]); arms.push([place(limb(fat(P2, 1, .007), 0, .9), e, h), K.stripe], [place(limb(fat(P2, 1, .009), .86, .93), e, h), K.top]); } else { sleeves.push([place(limb(fat(P1, K.loose ? 1.12 : 1.03, K.loose ? .006 : .002), 0, K.loose ? .62 : .8), a, e), K.top], [place(limb(fat(P1, K.loose ? 1.14 : 1.05, K.loose ? .007 : .002), K.loose ? .58 : .74, K.loose ? .63 : .81), a, e), K.stripe], [place(limb(P1), a, e), SKIN]); arms.push([place(limb(P2), e, h), SKIN]); }
    const G = K.glove ?? SKIN, d = h.clone().sub(e).normalize(); if (B.bar === 'drop') { const p = at(grip, s * grip.z), q = V(1, .3).normalize(); arms.push([pill(h.clone().addScaledVector(d, .005), p.clone().addScaledVector(q, -.012).add(V(0, .006)), .0265, 12), G]); for (let i = 0; i < 4; i++) { const r = p.clone().addScaledVector(q, .026 - i * .0175).add(V(0, .004)); arms.push([bent([r.clone().add(V(0, .014, 0)), r.clone().add(V(.004, .008, s * .024)), r.clone().add(V(.008, -.018, s * .025)), r.clone().add(V(.006, -.032, s * .006))], .0088, 10, 7), i ? G : SKIN]); } arms.push([pill(p.clone().add(V(-.02, .01, -s * .018)), p.clone().add(V(.022, .006, -s * .024)), .0098), G]); }
    else { const p = V(bar.x - B.sweep * .75, bar.y, s * (B.wide - .058)); arms.push([ball(p.clone().add(V(-.012, .022)), 1, .034, .02, .044, 14), G], [pill(h, p.clone().add(V(-.02, .02)), .024, 12), G]); for (let i = 0; i < 4; i++) { const z = p.z + (i - 1.5) * .0195; arms.push([bent([V(p.x - .012, p.y + .025, z), V(p.x + .02, p.y + .018, z), V(p.x + .026, p.y - .008, z), V(p.x + .004, p.y - .024, z)], .0092, 10, 7), G]); } arms.push([bent([V(p.x - .02, p.y + .008, p.z - s * .035), V(p.x - .012, p.y - .014, p.z - s * .045), V(p.x + .012, p.y - .02, p.z - s * .048)], .0098, 8, 7), G]); }
  } add(man, sleeves, cloth); const armMesh = add(root, arms, cloth);

  // ---- legs with joints
  const L1 = .435, L2 = .43, T = [[0, .086, .004], [.1, .083, .012], [.24, .069, .012], [.36, .054, .004], [L1, .05, 0]], Q = [[0, .05, 0], [.05, .046, -.004], [.13, .054, -.014], [.24, .042, -.008], [.35, .03, 0], [L2, .031, 0]], big = (P, k, q) => P.map(([y, r, x]) => [y, r * k + q, x]);
  const legs = [1, -1].map((s) => {
    const thigh = new THREE.Group(), shin = new THREE.Group(), foot = new THREE.Group(), th = [[limb(T), SKIN], [ball(V(.012, -L1 + .004), .043, .9, 1, .95), SKIN]]; if (K.loose) th.push([limb([[0, .096, .004], [.12, .094, .01], [.26, .085, .01], [L1, .078, .004]], 0, .86), K.legs], [limb([[0, .096, .004], [.26, .0865, .01], [L1, .0795, .004]], .82, .87), kind === 'mtb' ? C2 : K.legs]); else th.push([limb(big(T, 1.02, .003), 0, .73), K.legs], [limb(big(T, 1.02, .0042), .68, .74), kind === 'race' ? K.top : C2]);
    add(thigh, th, cloth); add(shin, [[limb(Q), SKIN], [limb(big(Q, 1, .0035), K.city ? .84 : .68, .99), K.sock], [limb(big(Q, 1, .0045), K.city ? .84 : .68, K.city ? .86 : .71), kind === 'race' ? K.top : C2]], cloth);
    const sho = [], sole = K.city ? WHITE : B.flats ? 0x8a6a45 : BLACK, last = (k, dy, h, col) => { const g = new THREE.SphereGeometry(1, 24, 14), q = g.attributes.position; for (let i = 0; i < q.count; i++) { const x = q.getX(i), y = q.getY(i), z = q.getZ(i), t = (x + 1) / 2, tall = h * (1 - .52 * clamp(t * 1.3 - .25, 0, 1)); q.setXYZ(i, .068 + x * .14 * k, dy + (y > 0 ? y * tall : y * .012), z * (.034 + .014 * Math.sin(clamp(t * 1.1, 0, 1) * PI * .85) + (t > .5 ? .004 : 0)) * k); } g.computeVertexNormals(); sho.push([g, col]); };
    last(1, -.088, .075, K.shoe); last(1.035, -.094, .012, sole); sho.push([tube(V(-.012, -.045), V(-.004, .012), .042, .037, 16), K.shoe]); if (B.flats) for (let i = 0; i < 4; i++) sho.push([pill(V(.052 + i * .021, -.031 - i * .0085, -.018), V(.052 + i * .021, -.031 - i * .0085, .018), .0032, 5), K.city ? WHITE : C2]); else { sho.push([axle(V(0, 0), .011, .006, 14).rotateX(PI / 2).rotateZ(-.45).translate(.06, -.026, 0), DARK], [axle(V(0, 0), .008, .005, 12).rotateX(PI / 2).rotateZ(-.4).translate(.1, -.043, 0), DARK], [box(V(.105, -.106), .04, .01, .032), DARK]); }
    add(foot, sho, cloth); root.add(thigh, shin, foot); return { s, thigh, shin, foot };
  });

  const below = V(0, -1, 0), a = V(0, 0), k = V(0, 0), h = V(0, 0), q = V(0, 0), fwd = V(1, .4, 0);
  function turn(angle, roll, speed = 0) {
    crank.rotation.z = -angle; for (const w of wheels) w.rotation.z = -roll; const blur = clamp((speed - 3) / 5, 0, 1); spokes.opacity = 1 - .85 * blur; haze.opacity = .16 * blur;
    man.position.y = .003 * Math.sin(angle * 2); man.rotation.x = .01 * Math.sin(angle);
    legs.forEach(({ s, thigh, shin, foot }, i) => {
      const t = angle + (s > 0 ? 0 : PI), px = bb.x - Math.sin(t) * L, py = bb.y - Math.cos(t) * L, tip = -.17 - .16 * Math.sin(t + .5);      // the toes point down a little, most on the way up
      pedals[i].position.set(px, py, s * Z); pedals[i].rotation.z = tip; const c = Math.cos(tip), n = Math.sin(tip); a.set(px - (.105 * c + .115 * n), py - .105 * n + .115 * c, s * Z); foot.position.copy(a); foot.rotation.z = tip;
      h.set(hips.x, hips.y + .003 * Math.sin(t), s * .085); knee(h, a, L1, L2, fwd, k); thigh.position.copy(h); thigh.quaternion.setFromUnitVectors(below, q.copy(k).sub(h).normalize()); shin.position.copy(k); shin.quaternion.setFromUnitVectors(below, q.copy(a).sub(k).normalize());
    });
  }
  turn(.6, 0);
  root.userData = { kind, man, head, hideHead: (on) => { man.visible = !on; armMesh.castShadow = !on; }, wheel: B.wheel, axles: [B.rear[0], B.front[0]], eye: V(bar.x - .33, bar.y - (B.lift ?? 0) + .5), turn, dispose: () => own.forEach((o) => o.dispose()) };
  return root;
}
/** the middle joint of a limb from a to b with the lengths l1 and l2, bent towards `to` */
export function knee(a, b, l1, l2, to, out = V(0, 0)) {
  const d = b.clone().sub(a), l = Math.min(d.length(), l1 + l2 - 1e-4), u = d.normalize(), x = (l1 * l1 - l2 * l2 + l * l) / (2 * l), y = Math.sqrt(Math.max(0, l1 * l1 - x * x)), n = to.clone().addScaledVector(u, -to.dot(u)).normalize();
  return out.copy(a).addScaledVector(u, x).addScaledVector(n, y);
}
