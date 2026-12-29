// 3D replay of a finished route ride: the recorded per-second positions are
// played back on the terrain map with a chase camera and a live HUD.

import { PREFIX } from './scope.js';
import { Map3D } from './map3d.js';
import { fmtDuration } from './history.js';

const $ = (id) => document.getElementById(id);
const SPEEDS = [10, 30, 60, 120, 300];

/** Route-like track (what Map3D needs) built from ride samples with positions. */
class SampleTrack {
  constructor(samples) {
    const pts = [];
    for (const s of samples) {
      if (s.lat == null || s.lon == null) continue;
      if (pts.length && s.dist <= pts.at(-1).dist) continue; // standing still or paused
      pts.push(s);
    }
    const n = pts.length;
    this.x = new Float64Array(n);
    this.lat = new Float64Array(n);
    this.lon = new Float64Array(n);
    this.ele = new Float64Array(n);
    pts.forEach((p, i) => { this.x[i] = p.dist; this.lat[i] = p.lat; this.lon[i] = p.lon; this.ele[i] = p.ele ?? 0; });
    this.start = n ? this.x[0] : 0;
    this.total = n ? this.x[n - 1] : 0;
    this.hasEle = pts.some((p) => p.ele != null);
  }
  get length() { return this.x.length; }
  #lerp(a, d) {
    const x = this.x;
    if (d <= x[0]) return a[0];
    if (d >= x[x.length - 1]) return a[x.length - 1];
    let lo = 0, hi = x.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (x[m] <= d) lo = m; else hi = m; }
    return a[lo] + (a[hi] - a[lo]) * ((d - x[lo]) / (x[hi] - x[lo]));
  }
  posAt(d) { return { lat: this.#lerp(this.lat, d), lon: this.#lerp(this.lon, d) }; }
  eleAt(d) { return this.#lerp(this.ele, d); }
  gradeAt(d) {
    const a = Math.max(this.start, d - 50), b = Math.min(this.total, d + 50);
    return b - a > 5 ? ((this.eleAt(b) - this.eleAt(a)) / (b - a)) * 100 : 0;
  }
}

let state = null; // { samples, track, map, t, playing, speed, raf, last }
let getMapOptions = () => ({});

export function canReplay(samples) {
  return (samples || []).filter((s) => s.lat != null).length >= 2;
}

/** Index of the last sample at or before ride time t. */
function sampleIndex(samples, t) {
  let lo = 0, hi = samples.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (samples[m].t <= t) lo = m; else hi = m - 1; }
  return lo;
}

function distAt(samples, t) {
  const i = sampleIndex(samples, t), a = samples[i], b = samples[i + 1];
  if (!b || b.t === a.t) return a.dist;
  return a.dist + (b.dist - a.dist) * Math.min(1, (t - a.t) / (b.t - a.t));
}

/** Ride time at which `dist` was first reached. */
function timeAtDist(samples, dist) {
  let lo = 0, hi = samples.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (samples[m].dist < dist) lo = m + 1; else hi = m; }
  const b = samples[lo], a = samples[lo - 1];
  if (!a || b.dist === a.dist) return b.t;
  return a.t + (b.t - a.t) * ((dist - a.dist) / (b.dist - a.dist));
}

function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

function drawProfile() {
  const { track, samples, t } = state;
  const c = $('rpProfile');
  const dpr = devicePixelRatio || 1;
  const W = (c.width = Math.round(c.clientWidth * dpr));
  const H = (c.height = Math.round(c.clientHeight * dpr));
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  if (!W || track.length < 2) return;
  const span = track.total - track.start || 1;
  const x = (d) => ((d - track.start) / span) * W;
  let lo = Infinity, hi = -Infinity;
  for (const e of track.ele) { lo = Math.min(lo, e); hi = Math.max(hi, e); }
  hi = Math.max(hi, lo + 20);
  const y = (e) => H - 2 * dpr - ((e - lo) / (hi - lo)) * (H - 8 * dpr);
  const pos = distAt(samples, t);

  const area = (from, to, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x(from), H);
    for (let i = 0; i < track.length; i++) {
      const d = track.x[i];
      if (d < from) continue;
      if (d > to) break;
      ctx.lineTo(x(d), y(track.ele[i]));
    }
    ctx.lineTo(x(to), y(track.eleAt(to)));
    ctx.lineTo(x(to), H);
    ctx.fill();
  };
  area(track.start, track.total, css('--surface-2') || '#2a2f3a');
  area(track.start, Math.max(track.start, pos), 'rgb(255 122 26 / .75)');
  ctx.fillStyle = '#ff7a1a';
  ctx.fillRect(x(pos) - dpr, 0, 2 * dpr, H);
}

function renderHud() {
  const { samples, track, t } = state;
  const i = sampleIndex(samples, t);
  const s = samples[i];
  // 3 s average keeps the power number readable at high playback speeds.
  let p = 0, n = 0;
  for (let k = Math.max(0, i - 2); k <= i; k++) { p += samples[k].power; n++; }
  const dist = distAt(samples, t);
  $('rpPower').textContent = Math.round(p / n);
  $('rpSpeed').textContent = ((s.speed || 0) * 3.6).toFixed(1);
  $('rpGrade').textContent = track.hasEle ? track.gradeAt(dist).toFixed(1) : '—';
  $('rpTimeHud').textContent = fmtDuration(t);
  $('rpDist').textContent = (dist / 1000).toFixed(2);
  $('rpHr').textContent = s.hr > 0 ? s.hr : '—';
  $('rpCad').textContent = s.cad > 0 ? s.cad : '—';
  $('rpEle').textContent = s.ele != null ? Math.round(s.ele) : '—';
  $('rpLeft').textContent = (Math.max(0, track.total - dist) / 1000).toFixed(2);
  $('rpClock').textContent = `${fmtDuration(t)} / ${fmtDuration(state.end)}`;
  if (!state.seeking) $('rpSeek').value = Math.round(((dist - track.start) / (track.total - track.start || 1)) * 1000);
  drawProfile();
  state.map?.update(dist);
}

function setPlaying(on) {
  if (!state) return;
  if (on && state.t >= state.end) state.t = state.begin; // replay from the start
  state.playing = on;
  $('rpPlay').textContent = on ? '❚❚' : '▶';
  $('rpPlay').setAttribute('aria-label', on ? 'Pause' : 'Play');
  if (on) {
    state.map?.setFollow(true);
    state.last = performance.now();
    if (!state.raf) state.raf = requestAnimationFrame(tick);
  }
}

function tick(now) {
  if (!state) return;
  state.raf = 0;
  if (!state.playing) return;
  const dt = Math.min(0.25, (now - state.last) / 1000);
  state.last = now;
  state.t = Math.min(state.end, state.t + dt * state.speed);
  renderHud();
  if (state.t >= state.end) return setPlaying(false);
  state.raf = requestAnimationFrame(tick);
}

export async function openReplay(ride, samples) {
  const pts = samples.filter((s) => s.lat != null).sort((a, b) => a.t - b.t);
  const track = new SampleTrack(pts);
  if (track.length < 2) return;
  const speed = Number(localStorage.getItem(PREFIX + 'replaySpeed')) || 60;
  state = { samples: pts, track, map: null, t: pts[0].t, begin: pts[0].t, end: pts.at(-1).t, playing: false, speed, raf: 0, last: 0, seeking: false };

  $('rpTitle').textContent = ride.name;
  $('rpSpeedSel').value = String(SPEEDS.includes(speed) ? speed : 60);
  $('rpMsg').hidden = false;
  $('rpMsg').textContent = 'Loading 3D map…';
  $('replayDialog').showModal();
  renderHud();

  const map = new Map3D($('rpMap'));
  map.smooth = false;
  map.addEventListener('followchange', () => $('rpFollow').classList.toggle('active', map.follow));
  try {
    await map.init(getMapOptions());
  } catch (e) {
    $('rpMsg').textContent = e.message;
    return;
  }
  if (!state || state.track !== track) { map.destroy(); return; } // closed while loading
  state.map = map;
  $('rpMsg').hidden = true;
  map.setRoute(track);
  map.update(distAt(state.samples, state.t));
  // Show the whole ride first, then fly in and start.
  setTimeout(() => { if (state?.map === map && !state.playing) setPlaying(true); }, 1600);
}

function closeReplay() {
  if (!state) return;
  cancelAnimationFrame(state.raf);
  state.map?.destroy();
  state = null;
  $('rpMap').innerHTML = '';
}

export function setupReplay(mapOptions) {
  getMapOptions = mapOptions;
  const sel = $('rpSpeedSel');
  sel.innerHTML = SPEEDS.map((s) => `<option value="${s}">${s}×</option>`).join('');
  sel.onchange = () => {
    if (!state) return;
    state.speed = Number(sel.value);
    try { localStorage.setItem(PREFIX + 'replaySpeed', sel.value); } catch { /* ignore */ }
  };
  $('rpPlay').onclick = () => setPlaying(!state?.playing);
  $('rpFollow').onclick = () => state?.map?.setFollow(true);
  $('rpOverview').onclick = () => state?.map?.overview();
  $('rpClose').onclick = () => $('replayDialog').close();
  $('replayDialog').addEventListener('close', closeReplay);

  const seek = $('rpSeek');
  seek.oninput = () => {
    if (!state) return;
    state.seeking = true;
    const { track, samples } = state;
    const d = track.start + (Number(seek.value) / 1000) * (track.total - track.start);
    state.t = timeAtDist(samples, d);
    renderHud();
  };
  seek.onchange = () => { if (state) state.seeking = false; };
  window.addEventListener('resize', () => { if (state) drawProfile(); });
}
