// The ride view as a drawn picture: the finished picture is redrawn with ink round everything that stands in
// front of something else. Manga: strong flat colours, shade as printed dots. Comic: clean paint, thin ink; its lime land and
// lavender roads are mixed in ride3d.js (LAND, ROAD).
import * as THREE from '../vendor/three.module.js';

const frag = /* glsl */`
uniform sampler2D tC, tD; uniform vec2 px; uniform float unit, drift, near; varying vec2 vUv;
// counted in whole pixels, the same to every side: a neighbour one pixel further off on one side only makes every flat road an edge
float D(vec2 o) { ivec2 s = textureSize(tD, 0), p = ivec2(gl_FragCoord.xy) + ivec2(sign(o) * floor(abs(o) + .5)); return texelFetch(tD, clamp(p, ivec2(0), s - 1), 0).x; }
vec3 C(vec2 o) { return linearToOutputTexel(vec4(clamp(texture2D(tC, clamp(vUv + o * px, px, 1. - px)).rgb, 0., 1.), 1.)).rgb; }
float dots(float cover, float size) { vec2 p = mat2(.7071, .7071, -.7071, .7071) * gl_FragCoord.xy / size, q = fract(p) - .5; float r = sqrt(cover / 3.1416), aa = .75 / size; return cover < .01 ? 0. : 1. - smoothstep(r - aa, r + aa, length(q)); }
void main() {
  float w = mix(1.05, .8, drift) * unit, d = D(vec2(0.)), l = D(vec2(-w, 0.)), r = D(vec2(w, 0.)), u = D(vec2(0., w)), n = D(vec2(0., -w)), a = D(vec2(-w, w) * .7), b = D(vec2(w, -w) * .7), e = D(vec2(w, w) * .7), f = D(vec2(-w, -w) * .7);
  // depth as the card keeps it runs straight across anything flat: only edges bend it
  float close = 1. - min(d, min(min(l, r), min(u, n))), z = near / max(1. - d, 1e-7), bend = (abs(l + r - 2. * d) + abs(u + n - 2. * d) + abs(a + b - 2. * d) + abs(e + f - 2. * d)) / max(close, 1e-7);
  bool sky = d > .999999; float ink = smoothstep(.1, .3, bend) * (1. - smoothstep(250., 1500., near / max(close, 1e-7)) * .8);
  float by = 1. - smoothstep(6., 11., z); ink = max(ink, by * smoothstep(.02, .05, bend) * .85);      // folds and limbs of the rider
  vec3 c = C(vec2(0.)), cl = C(vec2(-w, 0.)), cu = C(vec2(0., w)); if (!sky) ink = max(ink, smoothstep(.5, .85, length(c - cl) + length(c - cu)) * (1. - smoothstep(20., 70., z)) * (1. - .75 * drift));
  // areas are flat in a drawing: away from the edges the grain of the road and the grass is evened out
  if (!sky) { float s = 3.2 * unit; vec3 m = (C(vec2(s, s * .4)) + C(vec2(-s, -s * .4)) + C(vec2(-s * .4, s)) + C(vec2(s * .4, -s)) + C(vec2(s * 2., -s)) + C(vec2(-s * 2., s)) + c) / 7.; c = mix(m, c, smoothstep(mix(.12, .04, drift), mix(.3, .12, drift), length(m - c))); }
  float size = 4.6 * unit, v = max(c.r, max(c.g, c.b)), s = min(c.r, min(c.g, c.b)); vec3 o;
  if (drift < .5) {
    float q = floor(v * 5. + .5) / 5.; vec3 h = v > .01 ? c / v : vec3(1.); h = clamp(mix(vec3(dot(h, vec3(.333))), h, 1.45), 0., 1.); q = mix(q, v, sky ? .8 : .25);
    o = h * max(q, .07) * 1.06; float shade = sky ? smoothstep(.8, .4, s) * .1 : v < .2 ? .42 : v < .36 ? .26 : v < .46 ? .08 : 0.; o = mix(o, o * .6, dots(shade, size));
  } else o = mix(vec3(dot(c, vec3(.3, .55, .15))), c, 1.12);
  gl_FragColor = vec4(mix(o, vec3(.055, .05, .06), ink), 1.);
}`;

export class Comic {
  constructor() {
    this.scene = new THREE.Scene(); this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.size = new THREE.Vector2(); this.target = null;
    this.u = { tC: { value: null }, tD: { value: null }, px: { value: new THREE.Vector2() }, unit: { value: 1 }, drift: { value: 0 }, near: { value: .12 } };
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.u, depthTest: false, depthWrite: false, fragmentShader: frag, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }' }));
    quad.frustumCulled = false; this.scene.add(quad);
  }
  // 8 bits a colour, kept the way a screen keeps them: half the memory to move of a finer format, and no steps in the dark
  room(renderer, samples) {
    const s = renderer.getDrawingBufferSize(this.size), t = this.target; if (t && t.width === s.x && t.height === s.y) return t; this.dispose();
    return (this.target = new THREE.WebGLRenderTarget(s.x, s.y, { colorSpace: THREE.SRGBColorSpace, samples, depthTexture: new THREE.DepthTexture(s.x, s.y, THREE.UnsignedIntType) }));
  }
  draw(renderer, scene, camera, look, samples) {
    const t = this.room(renderer, samples), u = this.u, k = renderer.getPixelRatio(); renderer.setRenderTarget(t); renderer.render(scene, camera); renderer.setRenderTarget(null);
    u.tC.value = t.texture; u.tD.value = t.depthTexture; u.px.value.set(1 / t.width, 1 / t.height); u.near.value = camera.near; u.drift.value = look === 'comic' ? 1 : 0; u.unit.value = Math.max(.8, t.height / k / 760 * .5 + k * .5); renderer.render(this.scene, this.camera);
  }
  dispose() { this.target?.depthTexture?.dispose(); this.target?.dispose(); this.target = null; }
}
