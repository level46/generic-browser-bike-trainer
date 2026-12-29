// The ride view: a cyclist rides the route through a real landscape. The land (hills, woods, houses, water, roads) comes
// piece by piece from ride-worker.js; this file draws it, moves the rider and the camera, and gets rid of what lies behind.
import * as THREE from '../vendor/three.module.js';
import { routeLine, NEAR, FAR, surface } from './rideland.js';
import { buildCyclist, BIKES } from './cyclist.js';
import { Comic } from './comic.js';
import { Pace } from './pace.js';
export { BIKES };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), STEP = 5;
const SKY = { top: 0x4a86c5, low: 0xc6dbe8 }, SUN = new THREE.Vector3(-.5, .72, .48).normalize();
const FARVIEW = 11000, KEEP = 1700;
export const VIEWS = ['behind', 'close', 'side', 'front', 'eyes'];
const CAM = {      // angle round the rider, distance, height, what it looks at (metres ahead, height), n: metres that must fit in the picture's height
  behind: { a: 0, d: 5.6, h: 2.3, f: 5, y: 1.15 }, close: { a: .5, d: 3.1, h: 1.6, f: .7, y: .88, n: 2.65 }, side: { a: 1.45, d: 4.6, h: 1.25, f: .2, y: .85 }, front: { a: 2.75, d: 4.6, h: 1.5, f: .3, y: .95 }, eyes: { eyes: true },
};
const NOISE = `float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = mod(floor(p), 512.), j = mod(i + 1., 512.), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h21(i), h21(vec2(j.x, i.y)), f.x), mix(h21(vec2(i.x, j.y)), h21(j), f.x), f.y); }`;

// the comic's colours (linear): lime land, dark green woods, yellow fields, lavender towns and roads, clear water
const LAND = `if (uComic > .5) { vec3 g = diffuseColor.rgb; float hi = max(.001, max(g.r, g.b)), green = smoothstep(1.02, 1.3, g.g / hi), blue = smoothstep(1.05, 1.4, g.b / max(.001, g.r)) * (1. - green), lum = dot(g, vec3(.3, .59, .11)), grey = (1. - smoothstep(.12, .3, 1. - min(g.r, g.b) / max(.001, max(hi, g.g)))) * (1. - smoothstep(.55, .75, lum));
  vec3 lime = mix(vec3(.11, .26, .045), vec3(.33, .53, .06), smoothstep(.1, .24, lum)); lime *= 1. - .14 * smoothstep(.55, .6, vn(vP * vec2(.21, .09)));
  diffuseColor.rgb = mix(mix(mix(min(vec3(.75), g * vec3(1.7, 1.7, 1.3)), vec3(.4, .36, .56), grey), lime, green), vec3(.06, .4, .66), blue); }`;
const ROAD = 'if (uComic > .5) { float hi = max(diffuseColor.r, diffuseColor.b); diffuseColor.rgb = hi > .5 ? diffuseColor.rgb : diffuseColor.r > diffuseColor.b * 1.3 ? min(vec3(.75), diffuseColor.rgb * 1.5) : vec3(.23, .215, .3) * (.8 + 1.1 * diffuseColor.g); }';

function canvas(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t; }
function roadPicture(kind) {      // 10 m of road
  return canvas(256, 512, (g, w, h) => {
    g.fillStyle = kind === 2 ? '#b5a37e' : '#6f7275'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) { const v = Math.random(); g.fillStyle = kind === 2 ? `rgba(${v > .5 ? '225,212,180' : '110,96,70'},${.25 * Math.random()})` : `rgba(${v > .5 ? '190,192,194' : '40,42,46'},${.2 * Math.random()})`; const s = 1 + Math.random() * (kind === 2 ? 3 : 1.6); g.fillRect(Math.random() * w, Math.random() * h, s, s); }
    if (kind === 2) { for (const x of [.27, .73]) { const q = g.createLinearGradient((x - .11) * w, 0, (x + .11) * w, 0); q.addColorStop(0, 'rgba(215,203,172,0)'); q.addColorStop(.5, 'rgba(215,203,172,.75)'); q.addColorStop(1, 'rgba(215,203,172,0)'); g.fillStyle = q; g.fillRect(0, 0, w, h); } return; }
    for (const x of [.25, .75]) { const q = g.createLinearGradient((x - .14) * w, 0, (x + .14) * w, 0); q.addColorStop(0, 'rgba(50,52,55,0)'); q.addColorStop(.5, 'rgba(50,52,55,.16)'); q.addColorStop(1, 'rgba(50,52,55,0)'); g.fillStyle = q; g.fillRect(0, 0, w, h); }
    if (kind === 1) { g.fillStyle = 'rgba(238,238,232,.88)'; g.fillRect(w / 2 - 2.5, 0, 5, h * .4); g.fillRect(6, 0, 4, h); g.fillRect(w - 10, 0, 4, h); }
  });
}
const wallPicture = () => canvas(128, 128, (g, w, h) => {      // one window, plain wall in the corner; tinted by the house's own colour
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#e9e6de'; g.fillRect(38, 30, 52, 66); g.fillStyle = '#4c5a66'; g.fillRect(43, 35, 42, 56); g.fillStyle = '#6f818f'; g.fillRect(43, 35, 42, 18); g.fillStyle = '#e9e6de'; g.fillRect(62, 35, 4, 56); g.fillRect(43, 58, 42, 3); g.fillStyle = '#c9c4b8'; g.fillRect(34, 96, 60, 5);
});

// trees: [geometry of a leaf tree, of a spruce], once with more and once with fewer faces. White parts take the tree's own green.
function treeShapes(fine) {
  const bake = (parts) => { const p = [], n = [], c = []; for (const [g0, col] of parts) { const g = g0.index ? g0.toNonIndexed() : g0, a = g.attributes.position.array, b = g.attributes.normal.array; for (let i = 0; i < a.length; i += 3) { p.push(a[i], a[i + 1], a[i + 2]); n.push(b[i], b[i + 1], b[i + 2]); const k = col === 0 ? clamp(.62 + a[i + 1] / 15 * .55, .5, 1.12) : 1, q = col || [1, 1, 1]; c.push(q[0] * k, q[1] * k, q[2] * k); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); return g; };
  const BARK = [1.9, .8, 1], rough = (g, k) => { const a = g.attributes.position; for (let i = 0; i < a.count; i++) { const x = a.getX(i), y = a.getY(i), z = a.getZ(i), f = 1 + k * Math.sin(x * 5.1 + y * 3.7) * Math.cos(z * 4.3 - y * 2.9); a.setXYZ(i, x * f, y * f, z * f); } return g; };
  const ball = (r, x, y, z, sy = 1) => { const g = rough(new THREE.IcosahedronGeometry(1, fine ? 2 : 0), .13); const a = g.attributes.position, n = g.attributes.normal; for (let i = 0; i < a.count; i++) { const l = Math.hypot(a.getX(i), a.getY(i), a.getZ(i)); n.setXYZ(i, a.getX(i) / l, a.getY(i) / l * .8 + .25, a.getZ(i) / l); } return g.scale(r, r * sy, r).translate(x, y, z); };
  const trunk = (r, h) => new THREE.CylinderGeometry(r * .6, r, h, fine ? 7 : 3, 1, true).translate(0, h / 2, 0);
  const leaf = fine ? [[trunk(.2, 4.6), BARK], [ball(2.7, 0, 7.4, 0, 1.05), 0], [ball(1.9, 1.5, 5.6, .7), 0], [ball(1.8, -1.3, 5.9, -.9), 0], [ball(1.7, -.4, 5.2, 1.5), 0], [ball(1.6, .3, 9.6, -.3), 0]] : [[trunk(.2, 4.2), BARK], [ball(2.7, 0, 6.4, 0, 1.4), 0], [ball(1.9, .5, 9, -.3), 0]];
  const cone = (r, h, y, n) => new THREE.ConeGeometry(r, h, n, 1, true).translate(0, y + h / 2, 0), layers = fine ? 7 : 3, spruce = [[trunk(.19, 2.4), BARK]]; for (let i = 0; i < layers; i++) { const t = i / layers; spruce.push([cone(2.5 * (1 - t) ** .85 + .35, 13.5 / layers * 1.55, 1.3 + t * 12.2, fine ? 11 : 6), 0]); }
  return [bake(leaf), bake(spruce)];
}

export class Ride3D extends EventTarget {
  constructor(el) { super(); this.el = el; this.near = new Map(); this.far = new Map(); this.asked = new Set(); this.pos = 0; this.goal = { dist: 0, v: 0, cadence: 0, running: false }; this.angle = 0; this.roll = 0; this.view = 'behind'; this.orbit = { a: 0, h: 0, z: 1 }; this.id = 0; this.wait = 0; this.bike = 'race'; this.drawn = 'real'; this.uComic = { value: 0 }; }

  async init() {
    if (typeof OffscreenCanvas === 'undefined' || typeof Worker === 'undefined') throw new Error('This browser is too old for the ride view.');
    const small = this.small = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 700;
    let r; try { r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); } catch { throw new Error('This device cannot draw the ride view.'); }
    this.pacer = new Pace(); r.setPixelRatio(this.grain()); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.domElement.className = 'ride-canvas'; this.el.append(r.domElement);
    const note = document.createElement('div'); note.className = 'ride-credit'; note.innerHTML = '© <a href="https://openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · Terrain: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Tilezen Joerd</a>'; this.el.append(note);
    const s = this.scene = new THREE.Scene(); s.fog = new THREE.Fog(SKY.low, 900, FARVIEW); this.camera = new THREE.PerspectiveCamera(52, 1, .12, 26000);
    s.add(new THREE.HemisphereLight(0xd9e8f5, 0x8a8f6c, 1.9)); const sun = this.sun = new THREE.DirectionalLight(0xfff0d6, 3.1); sun.castShadow = true; sun.shadow.mapSize.setScalar(small ? 1024 : 2048); Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 160 }); sun.shadow.bias = -.0006; sun.shadow.normalBias = .03; s.add(sun, sun.target);
    this.sky(); this.stuff(); this.setBike(this.bike);
    this.worker = new Worker(new URL('./ride-worker.js', import.meta.url), { type: 'module' }); this.worker.onmessage = (e) => this.got(e.data); this.worker.onerror = () => this.dispatchEvent(new CustomEvent('trouble', { detail: 'The landscape could not be worked out in this browser.' }));
    r.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.stop(); this.dispatchEvent(new CustomEvent('trouble', { detail: 'The graphics of this device stopped the ride view.' })); });
    new ResizeObserver(() => this.size()).observe(this.el); this.size(); this.hands(r.domElement);
  }
  sky() {
    const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, uniforms: { top: { value: new THREE.Color(SKY.top) }, low: { value: new THREE.Color(SKY.low) }, sun: { value: SUN }, uComic: this.uComic }, vertexShader: 'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.); gl_Position = p.xyww; }',
      fragmentShader: `uniform vec3 top, low, sun; uniform float uComic; varying vec3 d; ${NOISE} float fb(vec2 p){ return vn(p) * .55 + vn(p * 2.3 + 5.) * .28 + vn(p * 5.1 + 9.) * .17; }
      void main(){ vec3 n = normalize(d); float h = max(n.y, 0.); vec3 c = mix(low, mix(top, vec3(.07, .42, .82), uComic), pow(h, .55)); vec2 q = n.xz / (h + .14); float k = smoothstep(mix(.52, .6, uComic), mix(.8, .61, uComic), fb(q * 1.5 + 40.)) * smoothstep(.02, .22, h); c = mix(c, vec3(1., .99, .97), k * .8); float s = max(dot(n, sun), 0.); c += vec3(1., .85, .6) * (pow(s, 700.) * 1.4 + pow(s, 12.) * .12); gl_FragColor = vec4(c, 1.); #include <colorspace_fragment>
      }`.replace('#include', '\n#include') }); const b = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), m); b.frustumCulled = false; b.renderOrder = -10; this.scene.add(b);
  }
  stuff() {
    const L = (o) => new THREE.MeshLambertMaterial(o); this.roads = [0, 1, 2].map((k) => { const m = L({ map: roadPicture(k) }); m.onBeforeCompile = (s) => { s.uniforms.uComic = this.uComic; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uComic;').replace('#include <map_fragment>', '#include <map_fragment>\n' + ROAD); }; m.customProgramCacheKey = () => 'road'; return m; });
    this.wall = L({ map: wallPicture(), vertexColors: true }); this.leaves = L({ vertexColors: true, side: THREE.DoubleSide }); this.rough = treeShapes(false); this.R = this.small ? 60 : 110; this.hide = { value: new THREE.Vector3(1e9, 1e9, 0) };
    this.dull = L({ vertexColors: true, side: THREE.DoubleSide }); this.dull.onBeforeCompile = (s) => { s.uniforms.hide = this.hide; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform vec3 hide;').replace('#include <project_vertex>', 'if (distance((modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xz, hide.xy) < hide.z) transformed *= 0.;\n#include <project_vertex>'); };
    this.fine = treeShapes(true).map((g) => { const m = new THREE.InstancedMesh(g, this.leaves, this.small ? 220 : 700); m.setColorAt(0, new THREE.Color()); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.count = 0; this.scene.add(m); return m; });
    // grass beside the road and marker posts, only around the rider
    const N = this.small ? 900 : 2200, p = [], n = [], c = []; for (let b = 0; b < 7; b++) { const a = b * 2.4, x = Math.cos(a) * .09 * (b % 3), z = Math.sin(a) * .09 * (b % 3), w = .012, h = .13 + .035 * (b % 4), lx = Math.cos(a * 1.7) * .07, lz = Math.sin(a * 1.7) * .07; p.push(x - w * Math.sin(a), 0, z + w * Math.cos(a), x + w * Math.sin(a), 0, z - w * Math.cos(a), x + lx, h, z + lz); for (let i = 0; i < 3; i++) { n.push(0, 1, 0); c.push(...(i === 2 ? [1.15, 1.15, 1] : [.6, .6, .55])); } }
    const g = new THREE.BufferGeometry(); for (const [k, v] of [['position', p], ['normal', n], ['color', c]]) g.setAttribute(k, new THREE.Float32BufferAttribute(v, 3)); this.grass = new THREE.InstancedMesh(g, this.leaves.clone(), N); this.grass.renderOrder = 2; this.setLook(this.drawn); this.grass.frustumCulled = false; this.grass.receiveShadow = true; this.tufts = new Int32Array(N).fill(-1); const col = new THREE.Color(); for (let i = 0; i < N; i++) this.grass.setColorAt(i, col.setHSL(.2 + .07 * Math.random(), .38, .3 + .12 * Math.random())); this.grass.count = 0; this.scene.add(this.grass);
    const post = canvas(32, 256, (q, w, h) => { q.fillStyle = '#f3f3ee'; q.fillRect(0, 0, w, h); q.fillStyle = '#1b1c1e'; q.fillRect(0, h * .16, w, h * .24); q.fillStyle = '#e8e2cf'; q.fillRect(w * .3, h * .2, w * .4, h * .16); }); this.posts = new THREE.InstancedMesh(new THREE.BoxGeometry(.045, 1, .11).translate(0, .5, 0), L({ map: post }), 24); this.posts.castShadow = true; this.posts.frustumCulled = false; this.posts.count = 0; this.scene.add(this.posts);
  }
  groundMaterial(map, holes) {
    // the ground gives way to the road, not the road to the front: that would hide the lowest part of the tyres
    const m = new THREE.MeshLambertMaterial({ map, polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 8 }), u = { holes: { value: holes }, uComic: this.uComic };
    m.onBeforeCompile = (s) => { Object.assign(s.uniforms, u); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vP; varying float vD;').replace('#include <project_vertex>', '#include <project_vertex>\nvP = position.xz; vD = -mvPosition.z;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vP; varying float vD; uniform float uComic; ${holes ? 'uniform sampler2D holes;' : ''} ${NOISE}`).replace('#include <map_fragment>', `${holes ? 'if (texture2D(holes, vMapUv).r > .5) discard;' : ''}
        #include <map_fragment>
        ${LAND}
        float n1 = vn(vP * .045), n2 = vn(vP * .31 + 7.); diffuseColor.rgb *= .8 + .2 * n1 + .2 * n2;
        ${holes ? '' : 'float f = 1. - smoothstep(25., 120., vD); if (f > 0.) { float a = vn(vP * 2.7), b = vn(vP * 11.3 + 3.), c = vn(vP * vec2(37., 29.)); diffuseColor.rgb *= mix(1., .62 + .28 * a + .26 * b + .24 * c, f); }'}`); }; m.customProgramCacheKey = () => (holes ? 'far' : 'near'); return m;
  }

  // ---- route and landscape
  setRoute(route) {
    this.id++; this.clear(); this.line = null; this.ready = false; this.scene && (this.rider.visible = false); if (!route) return;
    const l = this.line = routeLine(route); this.route = route; this.w = new Float32Array(l.n).fill(5); this.y = Float64Array.from(l.ele); this.pos = clamp(this.goal.dist - l.start, 0, (l.n - 1) * STEP); this.worker.postMessage({ type: 'route', id: this.id, line: { ...l }, small: this.small }); this.dispatchEvent(new CustomEvent('loading', { detail: true }));
  }
  clear() { for (const m of [this.near, this.far]) { for (const o of m.values()) this.drop(o); m.clear(); } this.asked.clear(); if (this.tufts) { this.tufts.fill(-1); this.placed = this.fineAt = null; for (const f of this.fine) f.count = 0; this.grass.count = 0; this.posts.count = 0; } this.wait = 0; }
  drop(o) { this.scene.remove(o.g); o.g.traverse((m) => { if (m.isInstancedMesh) m.dispose(); else if (m.isMesh) m.geometry.dispose(); }); o.map.dispose(); o.map.image.close?.(); o.mat.dispose(); o.holes?.dispose(); }
  got(m) {
    if (m.id !== this.id) return; if (m.type === 'line') { this.y = m.y; this.ready = true; this.rider.visible = true; this.need(true); this.wake(); return; }
    this.wait--; const key = `${m.x}/${m.y}`; if (m.error) { console.warn('ride view', m.error); setTimeout(() => this.asked.delete(m.type + key), 15000); return; }
    const { r } = m, g = new THREE.Group(); g.position.set(r.X0, 0, r.Z0); const map = new THREE.Texture(r.picture); map.flipY = false; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8; map.needsUpdate = true;
    const geo = (o) => { const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.BufferAttribute(o.pos, 3)); q.setAttribute('normal', new THREE.BufferAttribute(o.nor, 3)); q.setAttribute('uv', new THREE.BufferAttribute(o.uv, 2)); if (o.col) q.setAttribute('color', new THREE.BufferAttribute(o.col, 3)); if (o.ix) q.setIndex(new THREE.BufferAttribute(o.ix, 1)); return q; };
    const o = { g, map, x: r.X0 + r.size / 2, z: r.Z0 + r.size / 2 }, put = (q, mat) => { const e = new THREE.Mesh(q, mat); e.receiveShadow = true; g.add(e); return e; };
    if (m.type === 'far') { const N = 2 ** (NEAR - FAR); o.holes = new THREE.DataTexture(new Uint8Array(N * N * 4), N, N); o.tile = [m.x, m.y]; o.mat = this.groundMaterial(map, o.holes); put(geo(r.ground), o.mat); this.far.set(key, o); }
    else {
      o.mat = this.groundMaterial(map, null); put(geo(r.ground), o.mat); r.road.kinds.forEach((k, i) => { if (k) put(geo(k), this.roads[i]).renderOrder = 1; }); if (r.houses.pos.length) put(geo(r.houses), this.wall).castShadow = true;
      for (let i = 0; i < r.road.width.length; i += 2) this.w[r.road.width[i]] = r.road.width[i + 1]; o.trees = this.plant(g, r.trees.near); this.plant(g, r.trees.far); this.fineAt = null; this.near.set(key, o); if (!r.map) this.noMap = true;
    }
    this.scene.add(g); this.punch(); this.need(); this.wake(); if (!this.wait || this.near.has(this.under())) this.dispatchEvent(new CustomEvent('loading', { detail: false }));
  }
  // the detailed trees stand round the rider only; the simple ones make room for them
  close(x, z) {
    if (this.fineAt && Math.hypot(this.fineAt[0] - x, this.fineAt[1] - z) < 18) return; this.fineAt = [x, z]; const n = [0, 0], M = this.M2 ??= new THREE.Matrix4(), c = this.C2 ??= new THREE.Color(), R = this.R; let full = 1e9;
    const list = []; for (const o of this.near.values()) { if (Math.abs(o.x - x) > 1000 || Math.abs(o.z - z) > 1000) continue; for (const [k, m] of o.trees.entries()) { if (!m) continue; const a = m.instanceMatrix.array, X = o.g.position.x - x, Z = o.g.position.z - z; for (let i = 0; i < m.count; i++) { const d = Math.hypot(a[i * 16 + 12] + X, a[i * 16 + 14] + Z); if (d < R) list.push([d, k, m, i, o.g.position]); } } }
    list.sort((a, b) => a[0] - b[0]); for (const [d, k, m, i, p] of list) { const f = this.fine[k]; if (n[k] >= f.instanceMatrix.count) { full = d; break; } m.getMatrixAt(i, M); M.elements[12] += p.x; M.elements[14] += p.z; f.setMatrixAt(n[k], M); m.getColorAt(i, c); f.setColorAt(n[k]++, c); }
    this.hide.value.set(x, z, Math.min(R, full)); this.fine.forEach((f, k) => { f.count = n[k]; f.instanceMatrix.needsUpdate = f.instanceColor.needsUpdate = true; });
  }
  plant(g, T) {
    const n = [0, 0], M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color(); for (let i = 0; i < T.length; i += 5) n[T[i + 4] >= 1 ? 1 : 0]++;
    const m = this.rough.map((shape, k) => { if (!n[k]) return null; const e = new THREE.InstancedMesh(shape, this.dull, n[k]); g.add(e); return e; }), at = [0, 0];
    for (let i = 0; i < T.length; i += 5) { const k = T[i + 4] >= 1 ? 1 : 0, f = T[i + 4] - k, z = T[i + 3], j = at[k]++; q.setFromAxisAngle(up, f * 39); m[k].setMatrixAt(j, M.compose(p.set(T[i], T[i + 1], T[i + 2]), q, s.set(z * (.85 + .3 * f), z * (1.1 + .25 * ((f * 7) % 1)), z * (.85 + .3 * f)))); m[k].setColorAt(j, k ? c.setHSL(.31 + .05 * f, .32, .17 + .06 * ((f * 13) % 1)) : c.setHSL(.225 + .07 * f, .46, .19 + .08 * ((f * 13) % 1))); }
    for (const e of m) e?.computeBoundingSphere(); return m;
  }
  // the far hills have a hole where the detailed ground lies
  punch() { const N = 2 ** (NEAR - FAR); for (const o of this.far.values()) { const d = o.holes.image.data; d.fill(0); for (const k of this.near.keys()) { const [x, y] = k.split('/').map(Number), i = x - o.tile[0] * N, j = y - o.tile[1] * N; if (i >= 0 && j >= 0 && i < N && j < N) d[(j * N + i) * 4] = 255; } o.holes.needsUpdate = true; } }
  tile(z, x, y) { const n = 2 ** z, l = this.line; return [Math.floor((x / l.S + l.ox) * n), Math.floor((y / l.S + l.oy) * n)]; }
  under() { const p = this.at(this.pos); return this.tile(NEAR, p.x, p.z).join('/'); }
  /** ask for the pieces around the rider and along the next kilometres; forget those far behind */
  need(now) {
    if (!this.ready) return; const p = this.at(this.pos), size = this.line.S / 2 ** NEAR, want = new Map(), ask = (type, x, y, d) => { const k = `${x}/${y}`; if (!this.asked.has(type + k) && !(want.get(type + k)?.d <= d)) want.set(type + k, { type, x, y, d }); };
    const R = this.small ? 900 : 1300; for (let a = -R; a <= R; a += R / 2) for (let b = -R; b <= R; b += R / 2) { const [x, y] = this.tile(NEAR, p.x + a, p.z + b); ask('chunk', x, y, 300 + Math.hypot(a, b) * (a || b ? 1 : 0)); }
    for (let d = 0; d <= 1600; d += 200) { const q = this.at(this.pos + d); for (const e of [-160, 160]) { const [x, y] = this.tile(NEAR, q.x + e, q.z + e); ask('chunk', x, y, d); } }
    const [fx, fy] = this.tile(FAR, p.x, p.z); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) ask('far', fx + a, fy + b, 700 + 900 * Math.hypot(a, b));
    for (const w of [...want.values()].sort((a, b) => a.d - b.d)) { if (this.wait >= 3) break; this.asked.add(w.type + `${w.x}/${w.y}`); this.wait++; this.worker.postMessage({ ...w, id: this.id }); }
    for (const [k, o] of this.near) if (Math.max(Math.abs(o.x - p.x), Math.abs(o.z - p.z)) > R + KEEP + size / 2) { this.drop(o); this.near.delete(k); this.asked.delete('chunk' + k); this.punch(); }
    for (const [k, o] of this.far) if (Math.max(Math.abs(o.tile[0] - fx), Math.abs(o.tile[1] - fy)) > 2) { this.drop(o); this.far.delete(k); this.asked.delete('far' + k); }
  }
  at(s) { const l = this.line, u = clamp(s / STEP, 0, l.n - 1.001), i = Math.floor(u), t = u - i, m = (A) => A[i] + (A[i + 1] - A[i]) * t; return { x: m(l.x), z: m(l.z), y: m(this.y), w: m(this.w), i }; }
  dir(s, r = 4) { const a = this.at(s - r), b = this.at(s + r), x = b.x - a.x, z = b.z - a.z, l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l, g: (b.y - a.y) / l }; }

  // ---- riding
  /** from the app, a few times a second: where the ride is and what the legs do */
  update(o) {
    const G = this.goal, still = !this.demo && !o.running && !G.running && Math.abs((o.dist ?? G.dist) - G.dist) < .01; Object.assign(G, o); this.stamp = performance.now(); if (still) return;      // nothing new to draw
    if (this.demo && o.running) { this.demo = false; this.dispatchEvent(new CustomEvent('preview', { detail: false })); } this.wake();
  }
  /** show another place of the route, at once */
  seek(d) {
    this.goal.dist = d; if (!this.line) return; this.pos = clamp(d - this.line.start, 0, (this.line.n - 1) * STEP); this.eye = null; if (!this.ready) return;
    if (!this.near.has(this.under())) this.dispatchEvent(new CustomEvent('loading', { detail: true })); this.need(); this.wake();
  }
  /** ride along without a trainer, to have a look */
  preview(on) { const was = this.demo; this.demo = on && this.ready; if (!was && !this.demo) return; if (this.demo) this.began = this.dist; else this.goal.dist = this.dist; this.dispatchEvent(new CustomEvent('preview', { detail: !!this.demo })); this.wake(); }
  setBike(kind) {
    this.bike = BIKES[kind] ? kind : 'race'; if (!this.scene) return; const old = this.rider; if (old?.userData.kind === this.bike) return;
    const r = this.rider = buildCyclist(this.bike); r.rotation.order = 'YZX'; r.visible = !!this.ready; if (old) { r.position.copy(old.position); r.rotation.copy(old.rotation); this.scene.remove(old); old.userData.dispose(); } this.scene.add(r); this.wake();
  }
  /** metres along the route where the rider is shown, also during the preview */
  get dist() { return this.pos + (this.line?.start ?? 0); }
  nextView() { this.setView(VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length]); }
  setView(v) { this.view = CAM[v] ? v : 'behind'; this.orbit = { a: 0, h: 0, z: 1 }; this.eye = null; if (this.renderer) this.size(); this.wake(); }
  hands(c) {      // drag to look around, pinch or wheel for the distance, double tap to go back
    const P = new Map(); let gap = 0; c.addEventListener('pointerdown', (e) => { P.set(e.pointerId, [e.clientX, e.clientY]); c.setPointerCapture(e.pointerId); gap = 0; });
    c.addEventListener('pointermove', (e) => { const q = P.get(e.pointerId); if (!q) return; const dx = e.clientX - q[0], dy = e.clientY - q[1]; q[0] = e.clientX; q[1] = e.clientY; if (P.size === 1) { this.orbit.a -= dx * .008; this.orbit.h = clamp(this.orbit.h + dy * .006, -.35, 1.2); } else { const [a, b] = [...P.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (gap) this.zoom(gap / d); gap = d; } this.wake(); });
    for (const k of ['pointerup', 'pointercancel']) c.addEventListener(k, (e) => { P.delete(e.pointerId); gap = 0; }); c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * .0012)); }, { passive: false }); c.addEventListener('dblclick', () => { this.orbit = { a: 0, h: 0, z: 1 }; this.wake(); });
  }
  zoom(f) { this.orbit.z = clamp(this.orbit.z * f, .5, 5); this.wake(); }
  size() { const w = this.el.clientWidth, h = this.el.clientHeight; if (!w || !h) return; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.fov = this.view === 'eyes' ? 84 : w < h ? 64 : 52; this.cover(); this.wake(); }
  // the panel with the numbers lies on top of the picture: show the rider in the middle of what is left, and all of them
  cover() {
    const w = this.el.clientWidth, h = this.el.clientHeight, c = this.camera, eyes = this.view === 'eyes', low = this.below?.() ?? 48, top = Math.min(h * .6, this.panel?.() ?? 0), free = Math.max(60, h - top - low); this.hidden = top;
    c.setViewOffset(w, h, 0, -Math.round(eyes ? 0 : (top - low) / 2), w, h); this.fit = eyes ? 1 : Math.max(1, (CAM[this.view].n ?? 2.1) / (2 * CAM[this.view].d * Math.tan(c.fov * Math.PI / 360)) * h / free);
  }
  /** 'real', 'manga' or 'comic' */
  setLook(v) { this.drawn = v; this.uComic.value = v === 'comic' ? 1 : 0; if (this.grass) this.grass.material.depthWrite = v === 'real';      /* no ink round every blade */ if (v === 'real') this.comic?.dispose(); if (this.renderer && this.pacer) { this.pacer.reset(); this.refine(); } this.wake(); }
  // pixels of the picture to one of the page. A drawn look goes over every pixel twice, and its thick lines need no more than one and a half
  grain() { return Math.max(.75, Math.min(devicePixelRatio || 1, this.drawn !== 'real' ? 1.5 : this.small ? 1.6 : 2) * this.pacer.share); }
  refine() { this.renderer.setPixelRatio(this.grain()); this.sun.castShadow = this.pacer.shadows; this.size(); }
  paint() { if (this.drawn === 'real') this.renderer.render(this.scene, this.camera); else (this.comic ??= new Comic()).draw(this.renderer, this.scene, this.camera, this.drawn, this.small ? 2 : 4); }
  start() { this.on = true; this.last = 0; this.pacer.rest(); this.size(); this.wake(); }
  stop() { this.on = false; if (this.demo) this.preview(false); cancelAnimationFrame(this.raf); this.raf = 0; }
  wake() { this.busy = performance.now() + 1500; if (this.on && !this.raf) this.raf = requestAnimationFrame((t) => this.frame(t)); }
  frame(t) {
    this.raf = 0; if (!this.on) return; const dt = this.last ? Math.min(.1, (t - this.last) / 1000) : .016; this.pace(t - (this.last || t)); this.last = t; this.step(dt);
    // drawing can itself wake the view (a coarser picture, a new size): then the next picture is already ordered. Never two:
    // each would order the next, and everything would be drawn several times over from then on
    if (!this.on || this.raf) return; if (this.moving || t < this.busy) this.raf = requestAnimationFrame((q) => this.frame(q)); else this.last = 0;      // standing still costs nothing
  }
  // too slow? a coarser picture, then no shadows (pace.js)
  pace(ms) { if (!this.wait && this.pacer.frame(ms)) this.refine(); }
  step(dt) {
    if (!this.line || !this.ready) { this.paint(); this.moving = false; return; }
    const G = this.goal, end = (this.line.n - 1) * STEP; let v, cad;
    if (this.demo) { const g = this.dir(this.pos, 10).g; v = this.demoV = (this.demoV ?? 5) + (clamp(8 - g * 60, 2.8, 14) - (this.demoV ?? 5)) * Math.min(1, dt * .5); cad = g < -.04 ? 0 : 84; this.pos += v * dt; if (this.pos >= end) { this.seek(this.began ?? 0); this.preview(false); return; } }
    else { v = G.running ? G.v : 0; cad = G.running ? G.cadence : 0; const goal = G.dist - this.line.start + v * Math.min(.6, (performance.now() - this.stamp) / 1000 || 0), gap = goal - this.pos; if (Math.abs(gap) > 40) { this.pos = goal; this.eye = null; } else this.pos += v * dt + gap * Math.min(1, dt * 1.6); }
    this.pos = clamp(this.pos, 0, end); this.moving = v > .02 || cad > 0; this.cad = (this.cad ?? 0) + (cad - (this.cad ?? 0)) * Math.min(1, dt * 4); this.angle = (this.angle + this.cad / 60 * Math.PI * 2 * dt) % (Math.PI * 2);
    const R = this.rider, u = R.userData, p = this.at(this.pos), d = this.dir(this.pos, 3.5), d2 = this.dir(this.pos + 5, 5), d1 = this.dir(this.pos - 5, 5); this.roll = (this.roll + v * dt / u.wheel) % (Math.PI * 2);
    const bend = (d1.x * d2.z - d1.z * d2.x) / 10, lean = clamp(Math.atan(v * v * bend / 9.81), -.5, .5); this.lean = (this.lean ?? 0) + (lean - (this.lean ?? 0)) * Math.min(1, dt * 3); const off = this.off = (this.off ?? 1) + (p.w * .24 - (this.off ?? 1)) * Math.min(1, dt);
    // both wheels stand on the road as it is drawn
    const X = p.x - d.z * off, Z = p.z + d.x * off, [back, front] = u.axles, on = (s) => { const h = surface(this.line, this.y, this.w, X + d.x * s, Z + d.z * s, p.i); return Number.isFinite(h) ? h : p.y + d.g * s; }, hb = on(back), rise = (on(front) - hb) / (front - back);
    R.position.set(X, hb - back * rise + .002, Z); R.rotation.set(this.lean + .008 * Math.sin(this.angle), -Math.atan2(d.z, d.x), Math.atan(rise)); u.turn(this.angle, this.roll, v); u.head.rotation.set(-this.lean * .7, -clamp(bend * 14, -.5, .5), 0); u.hideHead(this.view === 'eyes');
    this.look(p, d, dt); this.sun.target.position.copy(R.position); this.sun.position.copy(R.position).addScaledVector(SUN, 80); this.around(p.i); this.close(p.x, p.z); if ((this.tick = (this.tick ?? 0) + 1) % 30 === 0) { this.need(); if (Math.min(this.el.clientHeight * .6, this.panel?.() ?? 0) !== this.hidden) this.cover(); }
    this.paint();
  }
  look(p, d, dt) {
    const c = this.camera, R = this.rider, o = this.orbit, h0 = Math.atan2(d.z, d.x); this.head ??= h0; let turn = h0 - this.head; turn = Math.atan2(Math.sin(turn), Math.cos(turn)); this.head = this.eye ? this.head + turn * Math.min(1, dt * 2.6) : h0; const V = CAM[this.view], fast = this.eye ? Math.min(1, dt * 8) : 1; const y = this.lift = this.eye ? this.lift + (R.position.y - this.lift) * Math.min(1, dt * 6) : R.position.y;
    if (V.eyes) { const a = h0 + o.a, e = R.userData.eye.clone().applyEuler(R.rotation); c.position.copy(R.position).add(e); c.up.set(0, 1, 0); const f = this.dir(this.pos + 9, 6); const b = Math.atan2(f.z, f.x) - h0, s = Math.atan2(Math.sin(b), Math.cos(b)) * .5; c.lookAt(c.position.x + Math.cos(a + s) * 10, c.position.y - 2.9 - o.h * 8 + f.g * 10, c.position.z + Math.sin(a + s) * 10); this.eye = c.position; return; }
    const a = this.head + Math.PI - V.a - o.a, D = V.d * o.z * this.fit, up = V.h * (1 + (o.z - 1) * .8) + o.h * D, x = R.position.x + Math.cos(a) * D, z = R.position.z + Math.sin(a) * D, back = -d.g * Math.cos(V.a + o.a) * D, low = y + Math.max(.35, up) + Math.max(-D * .3, back * .85);
    this.eye ??= new THREE.Vector3(x, low, z); this.eye.set(x, this.eye.y + (low - this.eye.y) * fast, z); c.position.copy(this.eye); const cos = Math.cos(this.head), sin = Math.sin(this.head), f = V.f / Math.sqrt(o.z) * Math.max(0, Math.cos(o.a)); c.lookAt(R.position.x + cos * f, y + V.y + d.g * f, R.position.z + sin * f);
  }
  // tufts of grass and marker posts stand where the rider is, and move on ahead once they are behind
  around(i0) {
    const M = this.M ??= new THREE.Matrix4(), q = this.q ??= new THREE.Quaternion(), N = this.tufts.length, span = 14, per = N / span; if (this.placed === i0 && this.grass.count) return; this.placed = i0; const l = this.line, up = this.up ??= new THREE.Vector3(0, 1, 0), s = this.sv ??= new THREE.Vector3(), t = this.tv ??= new THREE.Vector3(), R = (k) => { const v = Math.sin(k * 91.7 + 3.1) * 47453.5; return v - Math.floor(v); };
    for (let k = 0; k < N; k++) { const slot = k % span, i = i0 - 3 + ((slot - (i0 - 3)) % span + span) % span; if (this.tufts[k] === i) continue; this.tufts[k] = i; const e = k + i * 7.13, a = this.at((i + R(e)) * STEP), d = this.dir((i + .5) * STEP), sd = k % 2 ? 1 : -1, o = sd * (a.w / 2 + .12 + 4.2 * R(e + .5) ** 1.7), size = i < 0 || i >= l.n - 1 || a.w < 2.7 && Math.abs(o) < 1.6 ? 0 : .7 + .9 * R(e + .3); M.compose(t.set(a.x - d.z * o, a.y - .07, a.z + d.x * o), q.setFromAxisAngle(up, R(e + .7) * 6), s.setScalar(size)); this.grass.setMatrixAt(k, M); }
    this.grass.count = N; this.grass.instanceMatrix.needsUpdate = true;
    let c = 0; for (let i = Math.ceil((i0 - 10) / 10) * 10; i < i0 + 100 && c < 23; i += 10) { if (i < 0 || i >= l.n - 1) continue; const a = this.at(i * STEP), d = this.dir(i * STEP); if (a.w < 5.9) continue; for (const sd of [-1, 1]) { const o = sd * (a.w / 2 + .7); M.compose(t.set(a.x - d.z * o, a.y - .08, a.z + d.x * o), q.setFromAxisAngle(up, -Math.atan2(d.z, d.x)), s.setScalar(1)); this.posts.setMatrixAt(c++, M); } } this.posts.count = c; this.posts.instanceMatrix.needsUpdate = true;
  }
}
