// The landscape of the ride view (ride3d.js), worked out in a web worker (ride-worker.js) so that riding never stutters:
// hills from the AWS terrain tiles, woods, water, roads and houses from OpenStreetMap (OpenFreeMap's vector tiles).
// No three.js in here: it returns plain arrays and pictures. World coordinates are metres, x east, z south, y up; the
// ground is cut into chunks, one web-map tile of zoom 14 each (about 1.5 km), and zoom 11 for the hills far away.
export const EARTH = 40075016.686;
export const NEAR = 14, FAR = 11;
const DEM_NEAR = 13, STEP = 5;                       // the route has a point every 5 m
const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const TILEJSON = 'https://tiles.openfreemap.org/planet';
const FALLBACK = 'https://tiles.openfreemap.org/planet/20261214_190122_pt/{z}/{x}/{y}.pbf';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const hash = (a, b = 0) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

/** the road's direction to the side at point i of the line */
const side = (l, i) => { const a = Math.max(0, i - 1), b = Math.min(l.n - 1, i + 1), dx = l.x[b] - l.x[a], dz = l.z[b] - l.z[a], q = Math.hypot(dx, dz) || 1; return [-dz / q, dx / q]; };
/** The height of the road as it is drawn (Land.road) at a place near point i, or NaN beside it. l: the line, y: heights, w: widths */
export function surface(l, y, w, x, z, i) {
  let top = NaN; const P = (q, s) => { const [a, b] = side(l, q); return [l.x[q] + a * w[q] / 2 * s, y[q], l.z[q] + b * w[q] / 2 * s]; };
  for (let k = Math.max(0, i - 2); k <= Math.min(l.n - 2, i + 2); k++) {
    const a = P(k, -1), b = P(k, 1), c = P(k + 1, -1), d = P(k + 1, 1);
    for (const [p, q, r] of [[a, b, c], [b, d, c]]) {
      const D = (q[2] - r[2]) * (p[0] - r[0]) + (r[0] - q[0]) * (p[2] - r[2]); if (Math.abs(D) < 1e-9) continue;
      const u = ((q[2] - r[2]) * (x - r[0]) + (r[0] - q[0]) * (z - r[2])) / D, v = ((r[2] - p[2]) * (x - r[0]) + (p[0] - r[0]) * (z - r[2])) / D, t = 1 - u - v;
      if (u > -1e-6 && v > -1e-6 && t > -1e-6) { const h = u * p[1] + v * q[1] + t * r[1]; if (!(h <= top)) top = h; }
    }
  }
  return top;
}

// ---------------------------------------------------------------- vector tiles (protobuf)
const zz = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
const utf8 = new TextDecoder();
class Pbf {
  constructor(b, p = 0, end = b.length) { this.b = b; this.p = p; this.end = end; }
  varint() { let v = 0, s = 1, b; do { b = this.b[this.p++]; v += (b & 0x7f) * s; s *= 128; } while (b & 0x80); return v; }
  sub() { const n = this.varint(), r = new Pbf(this.b, this.p, this.p + n); this.p += n; return r; }
  text() { const r = this.sub(); return utf8.decode(this.b.subarray(r.p, r.end)); }
  view(n) { const d = new DataView(this.b.buffer, this.b.byteOffset + this.p, n); this.p += n; return d; }
  skip(t) { if (t === 0) this.varint(); else if (t === 1) this.p += 8; else if (t === 2) { const n = this.varint(); this.p += n; } else if (t === 5) this.p += 4; }
  packed() { const r = this.sub(), a = []; while (r.p < r.end) a.push(r.varint()); return a; }
}
function value(r) {
  let v = null;
  while (r.p < r.end) {
    const tag = r.varint(), f = tag >> 3;
    if (f === 1) v = r.text(); else if (f === 2) v = r.view(4).getFloat32(0, true); else if (f === 3) v = r.view(8).getFloat64(0, true);
    else if (f === 4 || f === 5) v = r.varint(); else if (f === 6) v = zz(r.varint()); else if (f === 7) v = !!r.varint(); else r.skip(tag & 7);
  }
  return v;
}
/** The wanted layers: { name: [{ type, props, rings }] }, coordinates 0 … 1 across the tile */
export function readTile(buf, wanted) {
  const out = Object.fromEntries(wanted.map((n) => [n, []])), r = new Pbf(new Uint8Array(buf));
  while (r.p < r.end) {
    const tag = r.varint();
    if (tag >> 3 !== 3) { r.skip(tag & 7); continue; }
    const l = r.sub(), keys = [], vals = [], feats = []; let name = '', extent = 4096;
    while (l.p < l.end) {
      const t = l.varint(), f = t >> 3;
      if (f === 1) name = l.text(); else if (f === 2) feats.push(l.sub()); else if (f === 3) keys.push(l.text()); else if (f === 4) vals.push(value(l.sub()));
      else if (f === 5) extent = l.varint(); else l.skip(t & 7);
    }
    if (!out[name]) continue;
    for (const q of feats) {
      let type = 0, tags = [], geom = [];
      while (q.p < q.end) { const t = q.varint(), f = t >> 3; if (f === 2) tags = q.packed(); else if (f === 3) type = q.varint(); else if (f === 4) geom = q.packed(); else q.skip(t & 7); }
      const props = {}, rings = []; for (let i = 0; i < tags.length; i += 2) props[keys[tags[i]]] = vals[tags[i + 1]];
      let ring = null, x = 0, y = 0;
      for (let i = 0; i < geom.length;) {
        const cmd = geom[i] & 7, n = geom[i++] >> 3;
        if (cmd === 7) { if (ring) ring.push(ring[0]); continue; }
        for (let k = 0; k < n; k++) { x += zz(geom[i++]); y += zz(geom[i++]); if (cmd === 1) rings.push(ring = [[x / extent, y / extent]]); else ring.push([x / extent, y / extent]); }
      }
      out[name].push({ type, props, rings });
    }
  }
  return out;
}

// ---------------------------------------------------------------- polygons
export function area(P) { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
function convex(P) { let sign = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], c = P[(i + 2) % P.length], k = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); if (Math.abs(k) < 1e-6) continue; if (!sign) sign = Math.sign(k); else if (Math.sign(k) !== sign) return false; } return true; }
export function earcut(P) {
  const n = P.length, idx = [...Array(n).keys()], out = [], cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let cut = false;
    for (let k = 0; k < idx.length && !cut; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length], a = P[i0], b = P[i1], c = P[i2];
      if (cross(a, b, c) <= 1e-9 || idx.some((j) => j !== i0 && j !== i1 && j !== i2 && cross(a, b, P[j]) >= 0 && cross(b, c, P[j]) >= 0 && cross(c, a, P[j]) >= 0)) continue;
      out.push([i0, i1, i2]); idx.splice(k, 1); cut = true;
    }
    if (!cut) break;
  }
  for (let k = 1; k < idx.length - 1; k++) out.push([idx[0], idx[k], idx[k + 1]]);
  return out;
}

// ---------------------------------------------------------------- the route's own line
/** The line the rider follows, a point every 5 m: corners rounded, GPS noise calmed. Where the route comes along the same
 *  road again, it takes the line of the first time (same[i] = that point), so that there is one road and not two. */
export function routeLine(route) {
  const lat0 = (route.lat[0] * Math.PI) / 180, S = EARTH * Math.cos(lat0), n = Math.max(2, Math.ceil((route.total - (route.start || 0)) / STEP) + 1), start = route.start || 0;
  const mx = (lon) => (lon + 180) / 360, my = (lat) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;
  const ox = mx(route.lon[0]), oy = my(route.lat[0]), X = new Float64Array(n), Z = new Float64Array(n), ele = new Float32Array(n);
  for (let i = 0; i < n; i++) { const d = Math.min(route.total, start + i * STEP), p = route.posAt(d); X[i] = (mx(p.lon) - ox) * S; Z[i] = (my(p.lat) - oy) * S; ele[i] = route.eleAt(d); }
  const calm = (A, r, only) => { const B = A.slice(); for (let i = 1; i < n - 1; i++) { if (only && !only(i)) continue; const q = Math.min(r, i, n - 1 - i); let s = 0, w = 0; for (let k = -q; k <= q; k++) { const f = q + 1 - Math.abs(k); s += A[i + k] * f; w += f; } B[i] = s / w; } return B; };
  let x = calm(X, 3), z = calm(Z, 3);
  const same = new Int32Array(n).fill(-1), H = new Map(), C = 12, key = (a, b) => a * 1000003 + b;
  for (let i = 0; i < n; i++) {
    const a = Math.floor(x[i] / C), b = Math.floor(z[i] / C); let best = 9 * 9;
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (const j of H.get(key(a + u, b + v)) ?? []) { if (i - j < 40) continue; const q = (x[i] - x[j]) ** 2 + (z[i] - z[j]) ** 2; if (q < best) { best = q; same[i] = j; } }
    if (same[i] >= 0) { x[i] = x[same[i]]; z[i] = z[same[i]]; } else { const k = key(a, b); (H.get(k) ?? H.set(k, []).get(k)).push(i); }
  }
  const edge = (i) => { for (let k = -5; k <= 5; k++) if (i + k > 0 && i + k < n && (same[i + k] < 0) !== (same[i + k - 1] < 0)) return true; return false; };
  x = calm(x, 4, edge); z = calm(z, 4, edge);
  return { S, ox, oy, n, x, z, ele, same, start };
}

// ---------------------------------------------------------------- what the map means for the ground
const PAPER = '#8da85c', FIELDS = ['#b9ae62', '#a3b465', '#c4b56c', '#8fab58', '#ab9c60', '#9cb05e'];
const COVER = { wood: '#4d6b38', grass: '#8bab55', farmland: null, wetland: '#7d9a63', sand: '#d8c993', rock: '#98948a', ice: '#eef3f6' };
const USE = { residential: '#93a672', suburb: '#93a672', neighbourhood: '#93a672', commercial: '#b0aa9b', retail: '#b0aa9b', industrial: '#aaa79c', quarry: '#b5ab97', railway: '#a49c8e', cemetery: '#86a462', pitch: '#7fb257', stadium: '#9fae7c', school: '#a9ad8b', hospital: '#aeac97', playground: '#c1b985', garages: '#a9a69c' };
const WIDE = { motorway: 14, trunk: 10, primary: 7.5, secondary: 6.8, tertiary: 6, minor: 5, service: 3.6, track: 3, path: 2.2, pedestrian: 5 };
const roadOf = (p) => {      // { w: metres wide, rough: gravel or earth } of a road on the map, or null
  const way = p.subclass === 'cycleway' || p.subclass === 'footway' || p.subclass === 'pedestrian' || p.class === 'pedestrian', w = p.subclass === 'cycleway' ? 3 : WIDE[p.class];
  if (!w || p.brunnel === 'tunnel' || p.subclass === 'steps') return null;
  return { w, rough: p.surface === 'unpaved' || p.surface !== 'paved' && (p.class === 'track' || p.class === 'path' && !way) };
};

/** make(w, h) gives a canvas; the worker uses an OffscreenCanvas, the page an ordinary one */
export class Land {
  constructor(line, { make, small = false }) {
    Object.assign(this, line); this.make = make; this.small = small; this.dem = new Map(); this.y = Float64Array.from(line.ele); this.grid = new Map();
    for (let i = 0; i < this.n; i++) { const k = this.cell(this.x[i], this.z[i]); (this.grid.get(k) ?? this.grid.set(k, []).get(k)).push(i); }
  }
  cell(x, z) { return Math.floor(x / 40) * 1000003 + Math.floor(z / 40); }
  /** the nearest place on the route within 40 m: { d, i, t } or null */
  near(x, z) {
    let q = 1600, hit = -1; const a = Math.floor(x / 40), b = Math.floor(z / 40);
    for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) { const l = this.grid.get((a + u) * 1000003 + b + v); if (l) for (const i of l) { const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (d < q) { q = d; hit = i; } } }
    if (hit < 0) return null;
    let best = { d: Math.sqrt(q), i: hit, t: 0 };
    for (const i of [hit - 1, hit]) { if (i < 0 || i + 1 >= this.n) continue; const dx = this.x[i + 1] - this.x[i], dz = this.z[i + 1] - this.z[i], l = dx * dx + dz * dz; if (!l) continue; const t = clamp(((x - this.x[i]) * dx + (z - this.z[i]) * dz) / l, 0, 1), d = Math.hypot(this.x[i] + dx * t - x, this.z[i] + dz * t - z); if (d < best.d) best = { d, i, t }; }
    return best;
  }

  // ---- heights
  async demTile(z, x, y) {
    const n = 2 ** z, k = z * 1e12 + (((x % n) + n) % n) * 1e6 + y; let t = this.dem.get(k);
    if (t) return t.ready;
    t = { h: null }; this.dem.set(k, t); if (this.dem.size > 90) for (const [q, o] of this.dem) { if (o.h && this.dem.size > 70) this.dem.delete(q); }
    t.ready = (async () => {
      try {
        const res = await fetch(`${DEM}/${z}/${((x % n) + n) % n}/${y}.png`); if (!res.ok) throw new Error(`terrain ${res.status}`);
        const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), c = this.make(256, 256), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0); const p = g.getImageData(0, 0, 256, 256).data, h = new Float32Array(65536);
        for (let i = 0; i < 65536; i++) h[i] = p[i * 4] * 256 + p[i * 4 + 1] + p[i * 4 + 2] / 256 - 32768; t.h = h;
      } catch { this.dem.delete(k); }
    })();
    return t.ready;
  }
  demAt(z, x, zz_) {      // metres above sea level, or NaN where the tile is missing
    const n = 2 ** z, u = (x / this.S + this.ox) * n * 256 - .5, v = (zz_ / this.S + this.oy) * n * 256 - .5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    const at = (p, q) => { const tx = Math.floor(p / 256), ty = Math.floor(q / 256), t = this.dem.get(z * 1e12 + (((tx % n) + n) % n) * 1e6 + ty); return t?.h ? t.h[(q - ty * 256) * 256 + p - tx * 256] : NaN; };
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
  }
  /** The road's height: the route's own ups and downs, moved so that over a few hundred metres it lies on the terrain */
  async level() {
    const n = this.n, T = 2 ** FAR, want = new Set(); for (let i = 0; i < n; i += 20) { const u = (this.x[i] / this.S + this.ox) * T, v = (this.z[i] / this.S + this.oy) * T; for (const a of [-.03, .03]) for (const b of [-.03, .03]) want.add(`${Math.floor(u + a)}/${Math.floor(v + b)}`); }
    await Promise.all([...want].slice(0, 60).map((k) => this.demTile(FAR, ...k.split('/').map(Number))));
    const off = new Float64Array(n); let last = 0; const raw = []; for (let i = 0; i < n; i++) { const h = this.demAt(FAR, this.x[i], this.z[i]); raw.push(Number.isFinite(h) ? h - this.ele[i] : NaN); }
    last = raw.find((v) => Number.isFinite(v)) ?? 0; for (let i = 0; i < n; i++) off[i] = last = Number.isFinite(raw[i]) ? raw[i] : last;
    const box = (A, r) => { const P = new Float64Array(n + 1); for (let i = 0; i < n; i++) P[i + 1] = P[i] + A[i]; return A.map((_, i) => { const q = Math.min(r, i, n - 1 - i) || Math.min(r, Math.max(i, n - 1 - i)), a = Math.max(0, i - q), b = Math.min(n - 1, i + q); return (P[b + 1] - P[a]) / (b - a + 1); }); };
    const o = box(box(off, 50), 50); for (let i = 0; i < n; i++) this.y[i] = this.ele[i] + o[i];
    for (let q = 0; q < 2; q++) { for (let i = 0; i < n; i++) if (this.same[i] >= 0) this.y[i] = this.y[this.same[i]]; this.y = box(this.y, 3); }
    return this.y;
  }
  roadY(i, t) { return i + 1 < this.n ? this.y[i] + (this.y[i + 1] - this.y[i]) * t : this.y[i]; }
  /** the ground at a place: the terrain, but level with the road beside it */
  height(x, z, near = this.near(x, z)) {
    let h = this.demAt(DEM_NEAR, x, z); if (!Number.isFinite(h)) h = this.demAt(FAR, x, z);
    if (!near) return Number.isFinite(h) ? h : this.flat ?? 0;
    const y = this.roadY(near.i, near.t) - .06; if (!Number.isFinite(h)) return y;
    return y + (h - y) * smooth((near.d - 8) / clamp(8 + Math.abs(h - y) * 1.4, 10, 31));
  }

  // ---- the map
  async map(z, x, y, layers) {
    const n = 2 ** z; if (y < 0 || y >= n) return null;
    this.url ??= fetch(TILEJSON).then((r) => r.json()).then((j) => j.tiles[0]).catch(() => FALLBACK);
    try { const res = await fetch((await this.url).replace('{z}', z).replace('{x}', ((x % n) + n) % n).replace('{y}', y)); return res.ok && res.status !== 204 ? readTile(await res.arrayBuffer(), layers) : null; } catch { return null; }
  }
  paint(tile, px, size, X0, Z0, near) {
    const c = this.make(px, px), g = c.getContext('2d'), k = px / size, vote = new Map(); g.fillStyle = PAPER; g.fillRect(0, 0, px, px); g.lineCap = g.lineJoin = 'round';
    const shape = (f, G = g, s = px) => { G.beginPath(); for (const r of f.rings) { r.forEach(([a, b], i) => (i ? G.lineTo(a * s, b * s) : G.moveTo(a * s, b * s))); if (f.type === 3) G.closePath(); } };
    const mp = near ? 512 : 0, m = near && this.make(mp, mp), M = m && m.getContext('2d', { willReadFrequently: true }), ms = mp / size; if (M) { M.lineCap = M.lineJoin = 'round'; M.globalCompositeOperation = 'lighter'; }
    const mask = (f, col) => { if (!M) return; M.fillStyle = col; shape(f, M, mp); M.fill('evenodd'); };
    if (tile) {
      for (const f of tile.landuse ?? []) if (f.type === 3 && USE[f.props.class]) { g.fillStyle = USE[f.props.class]; shape(f); g.fill('evenodd'); if (near && /residential|suburb|neighbourhood/.test(f.props.class)) mask(f, '#300000'); if (near && /industrial|commercial|retail|pitch|stadium|railway|quarry/.test(f.props.class)) mask(f, '#000080'); }
      for (const f of tile.landcover ?? []) if (f.type === 3 && f.props.class in COVER) { const q = f.rings[0]?.[0] ?? [0, 0]; g.fillStyle = COVER[f.props.class] ?? FIELDS[Math.floor(hash(q[0] * 97, q[1] * 89) * FIELDS.length)]; shape(f); g.fill('evenodd'); if (f.props.class === 'wood') mask(f, '#f00'); else if (/rock|ice|sand|wetland|farmland/.test(f.props.class)) mask(f, '#000080'); }
      for (const f of tile.waterway ?? []) if (f.type === 2 && f.props.brunnel !== 'tunnel') { g.strokeStyle = '#5b8fb0'; g.lineWidth = Math.max(1, (f.props.class === 'river' ? 9 : 2.2) * k); shape(f); g.stroke(); if (M) { M.strokeStyle = '#0f0'; M.lineWidth = 6 * ms; shape(f, M, mp); M.stroke(); } }
      for (const f of tile.water ?? []) if (f.type === 3) { g.fillStyle = '#5b8fb0'; shape(f); g.fill('evenodd'); mask(f, '#0f0'); }
      const ways = (tile.transportation ?? []).filter((f) => f.type === 2).map((f) => ({ f, r: f.props.class === 'rail' ? { w: 3, rail: true } : roadOf(f.props) })).filter((o) => o.r && (near || o.r.w >= 6)).sort((a, b) => a.r.w - b.r.w);
      for (const { f, r } of ways) {
        g.strokeStyle = r.rail ? '#8b837a' : r.rough ? '#bba981' : '#85878a'; g.lineWidth = Math.max(near ? 1.2 : .7, r.w * k);
        for (const ring of f.rings) for (let i = 1; i < ring.length; i++) {
          const [a, b] = [ring[i - 1], ring[i]], l = Math.hypot(b[0] - a[0], b[1] - a[1]) * size, parts = near ? Math.max(1, Math.round(l / 12)) : 1; g.beginPath(); let pen = false;
          for (let q = 0; q < parts; q++) {
            const p0 = [a[0] + (b[0] - a[0]) * q / parts, a[1] + (b[1] - a[1]) * q / parts], p1 = [a[0] + (b[0] - a[0]) * (q + 1) / parts, a[1] + (b[1] - a[1]) * (q + 1) / parts];
            if (near && !r.rail) { const x = X0 + (p0[0] + p1[0]) / 2 * size, z = Z0 + (p0[1] + p1[1]) / 2 * size, e = this.near(x, z); if (e && e.d < 13 && l > .5) { const j = Math.min(e.i, this.n - 2), dx = this.x[j + 1] - this.x[j], dz = this.z[j + 1] - this.z[j], cos = Math.abs(dx * (b[0] - a[0]) + dz * (b[1] - a[1])) * size / l / (Math.hypot(dx, dz) || 1); if (cos > .88) { const s = e.d + (f.props.class === 'path' ? 3 : 0); if (!(vote.get(j)?.s < s)) vote.set(j, { s, ...r }); pen = false; continue; } } }      // that is the road we ride on
            if (!pen) g.moveTo(p0[0] * px, p0[1] * px); g.lineTo(p1[0] * px, p1[1] * px); pen = true;
          }
          g.stroke();
        }
        if (M) { M.strokeStyle = '#0f0'; M.lineWidth = (r.w + 5) * ms; shape(f, M, mp); M.stroke(); }
      }
      if (near) for (const f of tile.building ?? []) if (f.type === 3) { g.fillStyle = '#7f7c70'; shape(f); g.fill('evenodd'); mask(f, '#0f0'); if (M) { M.strokeStyle = '#0f0'; M.lineWidth = 5 * ms; M.stroke(); } }
    }
    return { c, vote, mask: M && { px: mp, d: M.getImageData(0, 0, mp, mp).data } };
  }

  // ---- one chunk of ground with everything on it
  frame(z, x, y) { const n = 2 ** z; return { size: this.S / n, X0: (x / n - this.ox) * this.S, Z0: (y / n - this.oy) * this.S }; }
  async chunk(tx, ty) {
    const { size, X0, Z0 } = this.frame(NEAR, tx, ty), D = 2 ** (NEAR - DEM_NEAR), want = []; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) want.push(`${Math.floor((tx + .5 + a * .6) / D)}/${Math.floor((ty + .5 + b * .6) / D)}`);
    const [tile] = await Promise.all([this.map(NEAR, tx, ty, ['landcover', 'landuse', 'water', 'waterway', 'transportation', 'building']), ...[...new Set(want)].map((k) => this.demTile(DEM_NEAR, ...k.split('/').map(Number)))]);
    this.flat ??= this.y[0]; const P = this.paint(tile, this.small ? 768 : 1024, size, X0, Z0, true);
    return { X0, Z0, size, ground: this.ground(X0, Z0, size), road: this.road(X0, Z0, size, P.vote), trees: this.trees(X0, Z0, size, P.mask), houses: this.houses(tile?.building ?? [], X0, Z0, size), picture: P.c, map: !!tile };
  }
  async far(tx, ty) {
    const { size, X0, Z0 } = this.frame(FAR, tx, ty), jobs = []; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) jobs.push(this.demTile(FAR, tx + a, ty + b));
    const [tile] = await Promise.all([this.map(FAR, tx, ty, ['landcover', 'landuse', 'water', 'waterway', 'transportation']), ...jobs]); const n = this.small ? 56 : 80, h = (x, z) => { const v = this.demAt(FAR, x, z); return Number.isFinite(v) ? v : this.y[0]; };
    const pos = [], nor = [], uv = [], ix = [], s = size / n; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const x = X0 + i * s, z = Z0 + j * s, gx = (h(x + 60, z) - h(x - 60, z)) / 120, gz = (h(x, z + 60) - h(x, z - 60)) / 120, l = Math.hypot(gx, 1, gz); pos.push(i * s, h(x, z), j * s); nor.push(-gx / l, 1 / l, -gz / l); uv.push(i / n, j / n); if (i < n && j < n) { const a = j * (n + 1) + i; ix.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); } }
    return { X0, Z0, size, ground: pack(pos, nor, uv, ix), picture: this.paint(tile, 512, size, X0, Z0, false).c };
  }
  // squares of 32 m, near the route eight times finer; the edge of a fine square follows its coarse neighbour, so there are no cracks
  ground(X0, Z0, size) {
    const N = 48, F = 8, s = size / N, pos = [], nor = [], uv = [], ix = [], fine = new Map(), isFine = (i, j) => { const k = i * 1000 + j; let v = fine.get(k); if (v === undefined) { const e = this.near(X0 + (i + .5) * s, Z0 + (j + .5) * s); fine.set(k, v = !!e && e.d < s * .71 + 12); } return v; };
    const put = (x, z, y, eps) => { const e = eps, gx = (this.height(x + e, z) - this.height(x - e, z)) / (2 * e), gz = (this.height(x, z + e) - this.height(x, z - e)) / (2 * e), l = Math.hypot(gx, 1, gz); pos.push(x - X0, y, z - Z0); nor.push(-gx / l, 1 / l, -gz / l); uv.push((x - X0) / size, (z - Z0) / size); return pos.length / 3 - 1; };
    const C = new Map(), H = (i, j) => { const k = i * 1000 + j; let v = C.get(k); if (v === undefined) C.set(k, v = this.height(X0 + i * s, Z0 + j * s)); return v; }, V = new Map(), corner = (i, j) => { const k = i * 1000 + j; let v = V.get(k); if (v === undefined) V.set(k, v = put(X0 + i * s, Z0 + j * s, H(i, j), 12)); return v; };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (!isFine(i, j)) { const a = corner(i, j), b = corner(i + 1, j), c = corner(i, j + 1), d = corner(i + 1, j + 1); ix.push(a, c, b, b, c, d); continue; }
      const L = !isFine(i - 1, j), R = !isFine(i + 1, j), T = !isFine(i, j - 1), B = !isFine(i, j + 1), o = pos.length / 3, mix = (a, b, t) => a + (b - a) * t;
      for (let v = 0; v <= F; v++) for (let u = 0; u <= F; u++) { const x = X0 + (i + u / F) * s, z = Z0 + (j + v / F) * s; let y; if (u === 0 && L) y = mix(H(i, j), H(i, j + 1), v / F); else if (u === F && R) y = mix(H(i + 1, j), H(i + 1, j + 1), v / F); else if (v === 0 && T) y = mix(H(i, j), H(i + 1, j), u / F); else if (v === F && B) y = mix(H(i, j + 1), H(i + 1, j + 1), u / F); else y = this.height(x, z); put(x, z, y, 3); if (u < F && v < F) { const a = o + v * (F + 1) + u; ix.push(a, a + F + 1, a + 1, a + 1, a + F + 1, a + F + 2); } }
    }
    // a skirt all round hides the gap to the far hills
    for (const [f, q] of [[(t) => [t, 0], 1], [(t) => [t, N], -1], [(t) => [0, t], -1], [(t) => [N, t], 1]]) for (let t = 0; t < N; t++) { const [a, b] = [corner(...f(t)), corner(...f(t + 1))], low = (v) => { pos.push(pos[v * 3], pos[v * 3 + 1] - 70, pos[v * 3 + 2]); nor.push(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]); uv.push(uv[v * 2], uv[v * 2 + 1]); return pos.length / 3 - 1; }, c = low(a), d = low(b); if (q > 0) ix.push(a, b, c, b, d, c); else ix.push(a, c, b, b, c, d); }
    return pack(pos, nor, uv, ix);
  }
  // the road itself: kind 0 plain tarmac, 1 with lines, 2 gravel
  road(X0, Z0, size, vote) {
    const mine = []; for (let i = 0; i < this.n; i++) if (this.x[i] >= X0 && this.x[i] < X0 + size && this.z[i] >= Z0 && this.z[i] < Z0 + size) mine.push(i);
    const find = (i) => { for (let k = 0; k < 40; k++) { const v = vote.get(i + k) ?? vote.get(i - k); if (v) return v; } return { w: 5, rough: false }; }, W = new Map(), R = new Map(); for (const i of mine) for (let k = -14; k <= 14; k++) if (!W.has(i + k)) { const v = find(i + k); W.set(i + k, clamp(v.w, 2.6, 8)); R.set(i + k, v.rough); }
    const rough = (i) => { let s = 0; for (let k = -14; k <= 14; k++) s += R.has(i + k) && i + k >= 0 && i + k < this.n ? (R.get(i + k) ? 1 : -1) : 0; return s > 0; };      // what most of the 140 m around it is
    const wide = (i) => { let s = 0, c = 0; for (let k = -5; k <= 5; k++) if (W.has(i + k)) { s += W.get(i + k); c++; } return s / c; };
    const kinds = [0, 1, 2].map(() => ({ pos: [], nor: [], uv: [], ix: [] })), width = [];
    for (const i of mine) { const w0 = wide(i); width.push(i, w0); if (i + 1 >= this.n || this.same[i] >= 0 && this.same[i + 1] >= 0) continue; const K = kinds[rough(i) ? 2 : w0 >= 5.9 ? 1 : 0], o = K.pos.length / 3; for (const e of [i, i + 1]) { const q = e, w = wide(q) / 2, [a, b] = side(this, q), out = i === 0 && e === 0 ? 30 : i === this.n - 2 && e === i + 1 ? -30 : 0; for (const s of [-1, 1]) { K.pos.push(this.x[q] + a * w * s - X0 - b * out, this.y[q], this.z[q] + b * w * s - Z0 + a * out); K.nor.push(0, 1, 0); K.uv.push((s + 1) / 2, (q * STEP - out) / 10); } } K.ix.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
    return { kinds: kinds.map((k) => (k.ix.length ? pack(k.pos, k.nor, k.uv, k.ix) : null)), width: Float32Array.from(width) };
  }
  // trees: dense beside the road, thinner further off. [x, y, z, size, colour] each; near ones in one list, the others in another
  trees(X0, Z0, size, mask) {
    const near = [], far = [], thin = this.small ? 1.35 : 1, at = (x, z, k) => { const u = Math.floor((x - X0) / size * mask.px), v = Math.floor((z - Z0) / size * mask.px); return u < 0 || v < 0 || u >= mask.px || v >= mask.px ? 0 : mask.d[(v * mask.px + u) * 4 + k]; };
    const sow = (gap, from, to, wild) => { const n = Math.floor(size / gap); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = X0 + i * 7.3 + j * 3.1 + gap, x = X0 + (i + .1 + .8 * hash(a, j)) * gap, z = Z0 + (j + .1 + .8 * hash(j + a, i)) * gap, red = at(x, z, 0), wood = red > 200, garden = red > 20 && !wood; if (wood === !!wild || at(x, z, 1) > 60) continue; if (wild && (hash(i, j + X0) > (garden ? .5 : .16) || at(x, z, 2) > 60 && hash(j, i) > .12)) continue;
      const e = this.near(x, z), d = e ? e.d : 41 + 200 * hash(1), far_ = this.edge(x, z); if (e && d < 6.2) continue; const reach = e ? d : far_; if (reach < from || reach >= to) continue;
      const y = this.height(x, z, e); if (y > 1950 + 150 * hash(i, j)) continue; const s = (garden ? .36 : wild ? .55 : .8) + .5 * hash(z, x), pine = y > 500 + 500 * hash(i * 3, j) || hash(Math.floor(x / 170), Math.floor(z / 170)) > .68; (reach < 45 ? near : far).push(x - X0, y - .1, z - Z0, s, (pine ? 1 : 0) + hash(x, z) * .99); } };
    sow(7.5 * thin, 0, 40, false); sow(14 * thin, 40, 260, false); sow(30 * thin, 260, 1e9, false); sow(20, 0, 1e9, true);
    return { near: Float32Array.from(near), far: Float32Array.from(far) };
  }
  // roughly how far a place is from the route, in steps of 80 m
  edge(x, z) { this.wideGrid ??= (() => { const s = new Set(); for (let i = 0; i < this.n; i += 8) s.add(Math.floor(this.x[i] / 80) * 1000003 + Math.floor(this.z[i] / 80)); return s; })(); const a = Math.floor(x / 80), b = Math.floor(z / 80); for (let r = 0; r <= 3; r++) for (let u = -r; u <= r; u++) for (let v = -r; v <= r; v++) if (Math.max(Math.abs(u), Math.abs(v)) === r && this.wideGrid.has((a + u) * 1000003 + b + v)) return Math.max(41, r * 80); return 400; }
  houses(list, X0, Z0, size) {
    const pos = [], nor = [], uv = [], col = [], tri = (a, b, c, n, t, k) => { for (const [p, q] of [[a, t[0]], [b, t[1]], [c, t[2]]]) { pos.push(...p); nor.push(...n); uv.push(...q); col.push(...k); } }, WALL = [[.93, .9, .82], [.9, .84, .72], [.86, .86, .84], [.95, .93, .9], [.84, .76, .66], [.88, .8, .74]], ROOF = [[.58, .27, .2], [.5, .24, .18], [.42, .29, .24], [.35, .35, .37], [.62, .33, .24]], O = [[.02, .02], [.02, .02], [.02, .02]];
    for (const f of list) {
      if (f.type !== 3 || f.props.hide_3d) continue; const H = Math.max(2.8, Number(f.props.render_height) || 6), H0 = Math.min(H - 1, Math.max(0, Number(f.props.render_min_height) || 0));
      let solid = null; const bodies = []; for (const r of f.rings) { const P = r.slice(0, -1).map(([a, b]) => [a * size, b * size]); if (area(P) > 0) bodies.push(solid = { P, holes: [] }); else solid?.holes.push(P); }
      for (const { P, holes } of bodies) {
        const A = area(P), cx = P.reduce((s, p) => s + p[0], 0) / P.length, cz = P.reduce((s, p) => s + p[1], 0) / P.length; if (A < 9 || cx < 0 || cz < 0 || cx >= size || cz >= size) continue;      // it belongs to the chunk its middle is in
        let low = Infinity, blocked = false; P.forEach((p, i) => { const q = P[(i + 1) % P.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.ceil(l / 4)); for (let k = 0; k < n; k++) { const e = this.near(X0 + p[0] + (q[0] - p[0]) * k / n, Z0 + p[1] + (q[1] - p[1]) * k / n); if (e && e.d < 4.2) blocked = true; } low = Math.min(low, this.height(X0 + p[0], Z0 + p[1])); }); if (blocked) continue;
        const h = hash(X0 + cx, Z0 + cz), wall = A > 900 ? [.8, .8, .78] : WALL[Math.floor(h * WALL.length)], roof = A > 700 ? [.52, .52, .5] : ROOF[Math.floor(hash(h * 91) * ROOF.length)], y0 = low - 1 + H0, y1 = low + H;
        for (const R of [P, ...holes]) R.forEach((p, i) => { const q = R[(i + 1) % R.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l < .05) return; const n = [(q[1] - p[1]) / l, 0, -(q[0] - p[0]) / l], u = Math.max(1, Math.round(l / 3.2)), v = Math.max(1, Math.round((y1 - y0 - 1) / 2.9)), a = [p[0], y0, p[1]], b = [q[0], y0, q[1]], c = [q[0], y1, q[1]], d = [p[0], y1, p[1]], big = l > 2; const t = big ? [[0, -1 / 2.9], [u, -1 / 2.9], [u, v], [0, v]] : [[.02, .02], [.02, .02], [.02, .02], [.02, .02]]; tri(a, c, b, n, [t[0], t[2], t[1]], wall); tri(a, d, c, n, [t[0], t[3], t[2]], wall); });
        if (!holes.length && A < 380 && H <= 11 && H0 === 0 && P.length <= 12 && convex(P)) this.roof(P, y1, A, roof, wall, tri, O);
        else for (const [i, j, k] of earcut(P)) tri([P[i][0], y1, P[i][1]], [P[k][0], y1, P[k][1]], [P[j][0], y1, P[j][1]], [0, 1, 0], O, roof);
      }
    }
    return { pos: Float32Array.from(pos), nor: Float32Array.from(nor), uv: Float32Array.from(uv), col: Float32Array.from(col) };
  }
  // a gable roof over a house with four corners, a hipped one over any other
  roof(P, y, A, roof, wall, tri, O) {
    const face = (a, b, c, k) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1, s = k === roof && n[1] < 0 ? -1 : 1; if (s < 0) tri(a, c, b, n.map((q) => -q / l), O, k); else tri(a, b, c, n.map((q) => q / l), O, k); };
    if (P.length === 4) {
      const L = (i) => Math.hypot(P[(i + 1) % 4][0] - P[i][0], P[(i + 1) % 4][1] - P[i][1]), s = L(0) + L(2) >= L(1) + L(3) ? 0 : 1, q = [0, 1, 2, 3].map((k) => P[(k + s) % 4]), top = y + Math.min(4.5, (L(1 - s) + L(3 - s)) / 4 * .85), m = (a, b) => [(a[0] + b[0]) / 2, top, (a[1] + b[1]) / 2], g1 = m(q[1], q[2]), g0 = m(q[3], q[0]), v = q.map((p) => [p[0], y, p[1]]);
      face(v[0], g0, g1, roof); face(v[0], g1, v[1], roof); face(v[2], g1, g0, roof); face(v[2], g0, v[3], roof); face(v[1], g1, v[2], wall); face(v[3], g0, v[0], wall); return;
    }
    const c = [P.reduce((s, p) => s + p[0], 0) / P.length, y + clamp(Math.sqrt(A) / 3.4, 1.8, 4.5), P.reduce((s, p) => s + p[1], 0) / P.length]; P.forEach((p, i) => { const q = P[(i + 1) % P.length]; face([p[0], y, p[1]], c, [q[0], y, q[1]], roof); });
  }
}
const pack = (pos, nor, uv, ix) => ({ pos: Float32Array.from(pos), nor: Float32Array.from(nor), uv: Float32Array.from(uv), ix: Uint32Array.from(ix) });
/** every array in an answer, to hand over without copying */
export function buffers(o, out = []) { if (ArrayBuffer.isView(o)) out.push(o.buffer); else if (o && typeof o === 'object' && Object.getPrototypeOf(o) === Object.prototype || Array.isArray(o)) for (const v of Object.values(o)) buffers(v, out); return out; }
