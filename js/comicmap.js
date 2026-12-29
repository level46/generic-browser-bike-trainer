// The 3D map as a drawn picture. A photo or a printed map only looks smudged with ink on it, so in these looks the map itself is
// drawn: woods, fields, water, roads and places from OpenFreeMap's vector tiles, the hills shaded from the terrain. On top lies
// one layer that inks the ridges and houses and, for manga, prints the shade as dots.
import { PREFIX } from './scope.js';

export const LOOKS = { real: 'Real', manga: 'Manga', comic: 'Comic' };
const KEY = PREFIX + 'look';
export const readLook = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return LOOKS[v] ? v : 'comic'; } catch { return 'comic'; } };
export const saveLook = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode */ } };
export function fillLooks(select, change) {
  select.innerHTML = '';
  for (const [id, name] of Object.entries(LOOKS)) select.add(new Option(name, id));
  select.value = readLook();
  select.onchange = () => { saveLook(select.value); change(select.value); };
}

export const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
export const CREDIT = '© <a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const INK = '#17151a';
export const PAINT = {
  manga: { land: '#a9c65a', wood: '#4f8a3c', grass: '#b9d468', field: '#e3cf72', rock: '#b9b2a4', sand: '#f0dd9c', ice: '#f4f8fb', town: '#dfd2b8', works: '#c9c2b6', water: '#4a9bd8', road: '#ffffff', major: '#ffd23a', track: '#f3e3b4', rail: '#5a5560', shade: '#26331f', light: '#fff6cf', houses: ['#f6e3c0', '#ecc99a', '#d9b48c'],
    sky: { 'sky-color': '#3f95df', 'horizon-color': '#d3ebfa', 'fog-color': '#dcecf4' } },
  comic: { land: '#9fcb3c', wood: '#5d9a2c', grass: '#aed648', field: '#d8d860', rock: '#aaa3bd', sand: '#efe0a4', ice: '#f3f4ff', town: '#c3b9dc', works: '#aea5c9', water: '#45b4dc', road: '#f4f0ff', major: '#8f84b8', track: '#e4dcb8', rail: '#6c6390', shade: '#3a4a68', light: '#fbffd0', houses: ['#f7f1ff', '#dccff2', '#bcaee0'],
    sky: { 'sky-color': '#58b8ee', 'horizon-color': '#e6f5ff', 'fog-color': '#e4eefa' } },
};
const cls = (...c) => ['match', ['get', 'class'], c, true, false];
const lines = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
const wide = (a, b, c) => ['interpolate', ['exponential', 1.6], ['zoom'], 9, a, 13, b, 17, c];

/** The drawn map's layers, from the ground up; `vector` and `shade` are the names of the sources. */
export function drawnLayers(look, vector, shade) {
  const P = PAINT[look], from = (id, type, layer, filter, paint, more = {}) => ({ id: `drawn-${id}`, type, source: vector, 'source-layer': layer, ...(filter && { filter }), paint, ...more });
  const round = { layout: { 'line-cap': 'round', 'line-join': 'round' } }, fill = (id, layer, filter, color) => from(id, 'fill', layer, filter, { 'fill-color': color, 'fill-antialias': false });
  const road = (id, filter, w, color, minzoom) => [from(`${id}-edge`, 'line', 'transportation', ['all', lines, filter], { 'line-color': INK, 'line-width': wide(...w.map((v) => v * 1.2 + 1.2)) }, { ...round, minzoom }), from(id, 'line', 'transportation', ['all', lines, filter], { 'line-color': color, 'line-width': wide(...w) }, { ...round, minzoom })];
  const [e1, m1] = road('minor', cls('minor', 'service'), [.4, 1.6, 10], P.road, 12), [e2, m2] = road('second', cls('secondary', 'tertiary'), [.8, 2.6, 14], P.road, 9), [e3, m3] = road('main', cls('motorway', 'trunk', 'primary'), [1.4, 3.8, 18], P.major, 5);
  return [
    { id: 'drawn-land', type: 'background', paint: { 'background-color': P.land } },
    fill('town', 'landuse', cls('residential', 'suburb', 'neighbourhood', 'school', 'hospital'), P.town), fill('works', 'landuse', cls('industrial', 'commercial', 'retail', 'railway', 'quarry'), P.works),
    fill('field', 'landcover', cls('farmland'), P.field), fill('grass', 'landcover', cls('grass', 'wetland'), P.grass), fill('sand', 'landcover', cls('sand'), P.sand), fill('rock', 'landcover', cls('rock'), P.rock), fill('ice', 'landcover', cls('ice'), P.ice), fill('wood', 'landcover', cls('wood'), P.wood),
    { id: 'drawn-shade', type: 'hillshade', source: shade, paint: { 'hillshade-shadow-color': P.shade, 'hillshade-highlight-color': P.light, 'hillshade-accent-color': P.shade, 'hillshade-exaggeration': .55, 'hillshade-illumination-anchor': 'map' } },
    from('stream', 'line', 'waterway', ['!=', ['get', 'brunnel'], 'tunnel'], { 'line-color': P.water, 'line-width': wide(.6, 1.8, 7) }, round),
    fill('water', 'water', null, P.water), from('shore', 'line', 'water', null, { 'line-color': INK, 'line-width': 1.4 }, { minzoom: 9 }),
    from('track', 'line', 'transportation', ['all', lines, cls('track', 'path')], { 'line-color': P.track, 'line-width': wide(.2, 1, 4), 'line-dasharray': [3, 1.5] }, { minzoom: 13 }),
    from('rail', 'line', 'transportation', ['all', lines, cls('rail')], { 'line-color': P.rail, 'line-width': wide(.5, 1.4, 4) }, { minzoom: 10 }),
    e1, e2, e3, m1, m2, m3,
  ];
}
/** Names of towns and summits: written after the ink, so that they stay clean. */
export function drawnNames(vector) {
  const say = ['coalesce', ['get', 'name'], ['get', 'name:latin']], look = { 'text-color': INK, 'text-halo-color': '#ffffff', 'text-halo-width': 2 }, text = (layer, id, filter, layout, minzoom) => ({ id: `drawn-name-${id}`, type: 'symbol', source: vector, 'source-layer': layer, filter, minzoom, layout: { 'text-field': say, 'text-font': ['Noto Sans Bold'], 'text-padding': 8, ...layout }, paint: look });
  return [text('mountain_peak', 'peak', ['has', 'name'], { 'text-field': ['concat', '▲ ', say], 'text-size': 11 }, 12), text('place', 'village', cls('village', 'suburb', 'hamlet'), { 'text-size': 12 }, 11), text('place', 'town', cls('city', 'town'), { 'text-size': 15 }, 6)];
}

const VERT = 'attribute vec2 p; varying vec2 uv; void main() { uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }';
const FRAG = `precision highp float; varying vec2 uv; uniform sampler2D tC, tD; uniform vec2 px, dpx, nf; uniform float unit, comic, ridges; uniform vec3 haze;
// between land and sky there may be nothing: haze stands there
vec3 C(vec2 o) { vec4 t = texture2D(tC, clamp(uv + o * px, px, 1. - px)); return t.rgb + haze * (1. - t.a); }
// one over the distance: runs straight across anything flat, so only ridges bend it. MapLibre keeps the terrain's depth packed in a picture of its own.
float Q(vec2 o) { vec4 t = texture2D(tD, clamp(uv + o * dpx, dpx, 1. - dpx)); float d = dot(t, vec4(1. / 16777216., 1. / 65536., 1. / 256., 1.)); return dot(t, vec4(1.)) < .001 ? 1. / nf.y : max(1. / nf.y, ((nf.y + nf.x) - d * (nf.y - nf.x)) / (2. * nf.y * nf.x)); }
float dots(float cover, float size) { vec2 p = mat2(.7071, .7071, -.7071, .7071) * gl_FragCoord.xy / size, q = fract(p) - .5; float r = sqrt(cover / 3.1416), aa = .75 / size; return cover < .01 ? 0. : 1. - smoothstep(r - aa, r + aa, length(q)); }
void main() {
  float w = unit, ink = 0.; vec3 c = C(vec2(0.)), l = C(vec2(-w, 0.)), r = C(vec2(w, 0.)), u = C(vec2(0., w)), n = C(vec2(0., -w));
  if (ridges > .5) { float d = Q(vec2(0.)), a = Q(vec2(-1., 0.)), b = Q(vec2(1., 0.)), e = Q(vec2(0., 1.)), f = Q(vec2(0., -1.)), m = max(d, max(max(a, b), max(e, f))); ink = smoothstep(.1, .28, (abs(a + b - 2. * d) + abs(e + f - 2. * d)) / m); }
  float edge = max(length(l - r), length(u - n)); ink = max(ink, smoothstep(mix(.34, .4, comic), .75, edge) * mix(.75, .5, comic));
  float v = max(c.r, max(c.g, c.b)); vec3 o;
  if (comic < .5) {
    float q = mix(floor(v * 6. + .5) / 6., v, .4), lum = dot(c, vec3(.3, .59, .11)); vec3 h = clamp(mix(vec3(dot(c / max(v, .01), vec3(.333))), c / max(v, .01), 1.25), 0., 1.); o = h * q;
    o = mix(o, o * .62, dots(lum < .22 ? .42 : lum < .36 ? .28 : lum < .46 ? .12 : 0., 4.6 * unit));
  } else o = mix(vec3(dot(c, vec3(.3, .55, .15))), c, 1.1);
  gl_FragColor = vec4(mix(o, vec3(.09, .08, .1), ink), 1.);
}`;
/** The layer that inks what is drawn below it. */
export function inkLayer(look) {
  let map, prog, buf, tex, at, L; const make = (gl, type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  return {
    id: 'drawn-ink', type: 'custom', renderingMode: '2d',
    onAdd(m, gl) {
      map = m; prog = gl.createProgram(); const v = make(gl, gl.VERTEX_SHADER, VERT), f = make(gl, gl.FRAGMENT_SHADER, FRAG); gl.attachShader(prog, v); gl.attachShader(prog, f); gl.linkProgram(prog); gl.deleteShader(v); gl.deleteShader(f);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('map ink', gl.getProgramInfoLog(prog)); prog = null; return; }
      at = gl.getAttribLocation(prog, 'p'); L = Object.fromEntries(['tC', 'tD', 'px', 'dpx', 'nf', 'unit', 'comic', 'ridges', 'haze'].map((k) => [k, gl.getUniformLocation(prog, k)]));
      buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); for (const [k, q] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, q);
    },
    render(gl, o) {
      if (!prog) return; const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, deep = map.terrain?._fboDepthTexture, k = map.getPixelRatio();      // the depth picture is the library's own (5.24.2): without it there are no ridge lines, the rest stays
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE); gl.bindVertexArray?.(null);
      gl.useProgram(prog); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 0, 0, w, h, 0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, deep?.texture ?? null);
      gl.uniform1i(L.tC, 0); gl.uniform1i(L.tD, 1); gl.uniform2f(L.px, 1 / w, 1 / h); const s = deep?.size ?? [w, h]; gl.uniform2f(L.dpx, 1 / s[0], 1 / s[1]); gl.uniform2f(L.nf, o?.nearZ ?? 1, o?.farZ ?? 1000); gl.uniform1f(L.unit, Math.max(.8, k * .55)); gl.uniform3fv(L.haze, [1, 3, 5].map((i) => parseInt(PAINT[look].sky['horizon-color'].slice(i, i + 2), 16) / 255)); gl.uniform1f(L.comic, look === 'comic' ? 1 : 0); gl.uniform1f(L.ridges, deep?.texture && o?.farZ ? 1 : 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0);
    },
    onRemove(_, gl) { gl.deleteProgram(prog); gl.deleteBuffer(buf); gl.deleteTexture(tex); prog = null; },
  };
}
