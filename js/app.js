import { PREFIX } from './scope.js';
import { FtmsTrainer, DemoTrainer, HeartRateMonitor, bluetoothAvailable } from './ble.js';
import { parseGpx, summarizeRoute } from './gpx.js';
import { renderCourses, ensureSummary, courseButtonHtml } from './courses.js';
import { PRESETS, parseWorkoutText, parseZwo, workoutToText, workoutDuration, targetAt, segmentWatts } from './workout.js';
import { buildTcx } from './tcx.js';
import { library, rideStore } from './library.js';
import { saveBackup, loadBackup, keepForGood } from './backup.js';
import { saveRide, renderHistory, setupRideDialog } from './history.js';
import { Map3D, BASEMAPS, buildingsOn } from './map3d.js';
import { fillLooks, readLook } from './comicmap.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(PREFIX + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(PREFIX + k, JSON.stringify(v)); } catch { /* quota / private mode */ } },
};

// ---------- state ----------
// Shown in Settings and in connection errors, so you can tell which version is running.
// Keep in sync with CACHE in sw.js.
const APP_VERSION = 'v4';

const DEFAULTS = { ftp: 200, riderKg: 75, bikeKg: 9, cda: 0.32, crr: 0.004, maxGrade: 15, minGrade: -10, maptilerKey: '' };
const settings = { ...DEFAULTS, ...store.get('settings', {}) };

const live = { power: 0, cadence: 0, hr: 0, trainerHr: 0, lastData: 0, hasCadence: false };
let trainer = null;
let hrm = null;
let mode = store.get('mode', 'route');
let route = null;
let workout = null;
let difficulty = store.get('difficulty', 50);
let intensity = 100;
const free = { kind: 'grade', grade: 0, power: 150, ...store.get('free', {}) };
let lastCmd = { kind: null, value: null, at: 0 };
let wakeLock = null;
let ride = newRide();

function newRide() {
  return { id: crypto.randomUUID(), state: 'idle', elapsed: 0, dist: 0, from: 0, v: 0, work: 0, samples: [], lastSample: 0, name: '', mode: null, routeId: null, saved: false };
}

// ---------- where on the route ----------
// ride.dist is what has been ridden; ride.from is where on the route the ride began. Before a ride,
// startAt is the point chosen on the profile (null: none chosen), used by the preview and the next ride.
let startAt = null;
const riding = () => ride.state === 'running' || ride.state === 'paused';
const at = () => (startAt != null && !riding() ? startAt : ride.from + ride.dist);
/** Where the ridden (orange) part of the route begins. */
const riddenFrom = () => (startAt != null && !riding() ? startAt : Math.max(0, ride.from));
/** May the place on the route be chosen now? Before a ride always; during one only on the demo trainer, a real ride stays where it is. */
const canSeek = () => !!route && (!riding() || trainer instanceof DemoTrainer);
/** The next ride's start: the chosen point, unless it is (nearly) the finish. */
const nextFrom = () => (route && startAt > 0 && startAt < route.total - 50 ? startAt : 0);

// ---------- helpers ----------
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function fmtTime(s) {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
}
let bannerTimer;
/** Show a message; `action` adds a button: { label, onClick }. */
function banner(msg, sticky = false, action = null) {
  $('bannerText').textContent = msg;
  $('banner').hidden = false;
  const btn = $('bannerAction');
  btn.hidden = !action;
  if (action) {
    btn.textContent = action.label;
    btn.onclick = () => { $('banner').hidden = true; action.onClick(); };
  }
  clearTimeout(bannerTimer);
  if (!sticky && !action) bannerTimer = setTimeout(() => ($('banner').hidden = true), 7000);
}
$('bannerClose').onclick = () => ($('banner').hidden = true);
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// ---------- devices ----------
const PAIRING_TIPS =
  'Trainer not found? Check:\n' +
  '• Trainer plugged in, its light flashing (pedal a few strokes to wake it)\n' +
  '• Not connected to anything else: close other training apps and their companion apps — on every phone, tablet and computer nearby\n' +
  '• Not paired in Android Bluetooth settings (if listed there: Forget it)\n' +
  '• Bluetooth on, and Chrome allowed to use "Nearby devices" (Android Settings → Apps → Chrome → Permissions)';

async function connectTrainer(demo = false, all = false) {
  if (trainer) { trainer.disconnect(); return; }
  if (!demo) {
    if (!bluetoothAvailable()) {
      return banner('This browser can\'t use Bluetooth. On Android open the app in Chrome (not Firefox, Samsung Internet or an in-app browser).', true);
    }
    // false = Bluetooth is off or the browser may not use it at all.
    const radio = await navigator.bluetooth.getAvailability?.().catch(() => true);
    if (radio === false) {
      return banner('Bluetooth is off, or Chrome isn\'t allowed to use it. Turn Bluetooth on and allow Chrome the "Nearby devices" permission (Android Settings → Apps → Chrome → Permissions), then try again.', true);
    }
  }
  const t = demo ? new DemoTrainer() : new FtmsTrainer();
  setChip('btnTrainer', 'busy', 'Connecting…');
  try {
    await t.connect({ all });
  } catch (e) {
    setChip('btnTrainer', '', 'Trainer');
    console.warn('Trainer connection failed', e);
    const showAll = { label: 'Show all devices', onClick: () => connectTrainer(false, true) };
    const retry = { label: 'Try again', onClick: () => connectTrainer(false, all) };
    if (e.name === 'NotFoundError') {
      // Chooser closed: either nothing showed up or it was cancelled.
      banner(PAIRING_TIPS + (all ? '' : '\n\nIf the list stayed empty, search all devices and pick the trainer.'), true, all ? retry : showAll);
    } else if (e.name === 'NoFtmsError') {
      // Wrong device picked → let them choose again from all devices; empty cache → retry.
      banner(`${e.message}\n(App ${APP_VERSION})`, true, e.services?.length ? showAll : retry);
    } else if (e.name === 'SecurityError' || e.name === 'NotAllowedError') {
      banner('Bluetooth is blocked for this site. In Chrome tap the ⋮ menu → ⓘ / Site settings → allow Bluetooth, then try again.', true, retry);
    } else if (e.name === 'NetworkError') {
      banner(
        `${e.attempts ? e.message : 'Found the trainer but could not connect (' + e.message + ').'}\n` +
        'Try in this order:\n' +
        '1. Close other training apps on every phone, tablet, PC and TV (some reconnect by themselves)\n' +
        '2. Unplug the trainer for 10 seconds, plug it in, pedal until the LEDs flash\n' +
        '3. Android Settings → Connected devices: "Forget" the trainer if listed, then switch Bluetooth off and on\n' +
        `(App ${APP_VERSION})`,
        true, retry);
    } else {
      banner(`Trainer connection failed (${e.name}): ${e.message}\n(App ${APP_VERSION})`, true, retry);
    }
    return;
  }
  trainer = t;
  live.hasCadence = false;
  lastCmd = { kind: null, value: null, at: 0 };
  setChip('btnTrainer', 'on', t.name);
  t.addEventListener('data', (e) => {
    const d = e.detail;
    if (d.power != null) live.power = Math.max(0, d.power);
    if (d.cadence != null) live.cadence = d.cadence;
    if (d.cadence > 0) live.hasCadence = true;
    if (d.hr) live.trainerHr = d.hr;
    live.lastData = performance.now();
  });
  t.addEventListener('disconnected', () => {
    if (trainer !== t) return;
    trainer = null;
    live.power = live.cadence = 0;
    setChip('btnTrainer', '', 'Trainer');
    if (ride.state === 'running') { ride.state = 'paused'; banner('Trainer disconnected — ride paused. Tap "Reconnect trainer", then Resume.', true); }
  });
  if (t.powerRange) console.info('Trainer power range', t.powerRange);
}

async function connectHr() {
  if (hrm) { hrm.disconnect(); return; }
  const h = new HeartRateMonitor();
  setChip('btnHr', 'busy', 'Connecting…');
  try {
    await h.connect();
  } catch (e) {
    setChip('btnHr', '', 'HR');
    if (e.name !== 'NotFoundError') banner('Heart-rate connection failed: ' + e.message);
    return;
  }
  hrm = h;
  setChip('btnHr', 'on', h.name);
  h.addEventListener('data', (e) => (live.hr = e.detail.hr));
  h.addEventListener('disconnected', () => { hrm = null; live.hr = 0; setChip('btnHr', '', 'HR'); });
}

function setChip(id, cls, label) {
  const el = $(id);
  el.classList.toggle('on', cls === 'on');
  el.classList.toggle('busy', cls === 'busy');
  el.querySelector('.lbl').textContent = label;
}

// ---------- trainer control ----------
function desiredControl() {
  if (ride.state !== 'running') return { kind: 'grade', value: 0 };
  if (mode === 'route' && route) {
    const g = route.gradeAt(at()) * (difficulty / 100);
    return { kind: 'grade', value: Math.round(clamp(g, settings.minGrade, settings.maxGrade) * 10) / 10 };
  }
  if (mode === 'erg' && workout) {
    const t = targetAt(workout, ride.elapsed, settings.ftp);
    if (!t || t.watts == null) return { kind: 'grade', value: 0 };
    return { kind: 'power', value: Math.round(t.watts * intensity / 100) };
  }
  if (mode === 'free') return free.kind === 'power' ? { kind: 'power', value: free.power } : { kind: 'grade', value: free.grade };
  return { kind: 'grade', value: 0 };
}

function applyControl() {
  if (!trainer) return;
  const c = desiredControl();
  const now = performance.now();
  // Send on change, and re-send every 10 s in case the trainer dropped a command.
  if (c.kind === lastCmd.kind && c.value === lastCmd.value && now - lastCmd.at < 10000) return;
  lastCmd = { ...c, at: now };
  if (c.kind === 'power') trainer.setTargetPower(c.value);
  else trainer.setGrade(c.value, settings.crr);
}

// Virtual speed from power, grade, mass and drag (with inertia).
function stepSpeed(v, power, grade, dt) {
  const m = settings.riderKg + settings.bikeKg;
  const th = Math.atan(grade / 100);
  const sub = 10, h = dt / sub;
  for (let i = 0; i < sub; i++) {
    const fRes = m * 9.81 * (settings.crr * Math.cos(th) + Math.sin(th)) + 0.5 * 1.225 * settings.cda * v * v;
    // Force = power / speed, limited near standstill. The limit must be low: at
    // 2 m/s, steep climbs below ~170 W got stuck at 0 km/h although you pedal.
    const fProp = power / Math.max(v, 0.5);
    v = Math.max(0, v + ((fProp - fRes) / (m + 1.5)) * h);
  }
  return v;
}

// ---------- ride loop ----------
let lastTick = performance.now();
function tick() {
  const now = performance.now();
  const dt = Math.min(2, (now - lastTick) / 1000);
  lastTick = now;

  // Trainers stop notifying when you stop pedalling.
  if (now - live.lastData > 3000) { live.power = 0; live.cadence = 0; }

  if (ride.state === 'running') {
    ride.elapsed += dt;
    let grade = 0;
    if (mode === 'route' && route) grade = route.gradeAt(at());
    else if (mode === 'free' && free.kind === 'grade') grade = free.grade;
    ride.v = stepSpeed(ride.v, live.power, grade, dt);
    ride.dist += ride.v * dt;
    ride.work += live.power * dt;
    if (mode === 'route' && route && at() >= route.total) {
      ride.dist = route.total - ride.from;
      record(now, true);
      finish('Route complete! 🎉');
    }
    record(now);
  }
  applyControl();
  render();
}

// Trainers without a cadence sensor send none, or always 0. The rider in the ride view then pedals at a
// likely cadence: faster with more power, slower uphill, still when coasting. Only for the picture, never recorded.
function legCadence() {
  if (live.hasCadence) return live.cadence;
  if (live.power < 15) return 0;
  const climb = mode === 'route' && route ? Math.max(0, route.gradeAt(at())) : 0;
  return Math.min(100, Math.max(60, 84 + (live.power / (settings.ftp || 200) - 0.6) * 18 - climb * 1.2));
}

function record(now, force = false) {
  if (!force && now - ride.lastSample < 1000) return;
  ride.lastSample = now - ride.lastSample < 2000 ? ride.lastSample + 1000 : now; // keeps to whole seconds, though the ticks come a little late
  const s = {
    time: Date.now(), t: ride.elapsed, power: live.power, cad: live.cadence, hr: hrm ? live.hr : live.trainerHr,
    speed: ride.v, dist: ride.dist, lat: null, lon: null, ele: null,
  };
  if (mode === 'route' && route) Object.assign(s, route.posAt(at()), { ele: route.eleAt(at()) });
  ride.samples.push(s);
}

async function lockWake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not critical */ }
}
function releaseWake() { wakeLock?.release().catch(() => {}); wakeLock = null; }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && ride.state === 'running') lockWake();
});

function onStart() {
  if (ride.state === 'running') { ride.state = 'paused'; releaseWake(); return render(); }
  // No trainer yet: the main button pairs it (the ride stays paused/idle until you tap again).
  if (!trainer) return connectTrainer().then(render);
  if (ride.state === 'paused') { ride.state = 'running'; lockWake(); return render(); }
  if (mode === 'route' && !route) return banner('Load a GPX file first.');
  if (mode === 'erg' && !workout) return banner('Pick a workout first.');
  const from = mode === 'route' ? nextFrom() : 0;
  ride = newRide();
  ride.from = from;
  if (mode === 'route') startAt = null;
  ride.state = 'running';
  ride.name = mode === 'route' ? route.name : mode === 'erg' ? workout.name : 'Free ride';
  ride.mode = mode;
  ride.routeId = mode === 'route' ? routeId : null;
  if (mode === 'route') map3d?.setFollow(true);
  lockWake();
  render();
}

function finish(msg) {
  if (ride.state !== 'running' && ride.state !== 'paused') return;
  ride.state = 'finished';
  releaseWake();
  applyControl();
  render();
  // Rides shorter than a minute are treated as false starts and not kept.
  if (ride.elapsed < 60 || !ride.samples.length) {
    banner(msg || 'Ride was shorter than a minute — not saved to history.');
    return;
  }
  const r = ride;
  saveRide(r, settings.ftp)
    .then(async () => {
      r.saved = true;
      keepForGood();
      const open = (await rideStore.list()).filter((x) => x.startedAt > store.get('backupAt', 0)).length;
      banner(`${msg ? msg + ' ' : ''}Saved to history: ${(r.dist / 1000).toFixed(2)} km in ${fmtTime(r.elapsed)}.${open >= 5 ? ` ${open} rides are not in a backup yet: Settings, “Save everything”.` : ''}`);
    })
    .catch((e) => banner('Could not save the ride: ' + e.message + ' — use Export TCX to keep it.', true));
}

function exportTcx() {
  if (!ride.samples.length) return banner('Nothing recorded yet.');
  const xml = buildTcx(ride);
  const d = new Date(ride.samples[0].time);
  const stamp = d.toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.garmin.tcx+xml' }));
  a.download = `ride-${stamp}.tcx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

window.addEventListener('beforeunload', (e) => {
  if (ride.state === 'running' || ride.state === 'paused') { e.preventDefault(); e.returnValue = ''; }
});

// ---------- rendering ----------
function render() {
  const has = !!trainer;
  $('mPower').textContent = has ? Math.round(live.power) : '--';
  $('mCad').textContent = has ? Math.round(live.cadence) : '--';
  const hr = hrm ? live.hr : live.trainerHr;
  $('mHr').textContent = hr ? hr : '--';
  $('mSpeed').textContent = (ride.v * 3.6).toFixed(1);
  $('mDist').textContent = (ride.dist / 1000).toFixed(2);
  $('mTime').textContent = fmtTime(ride.elapsed);

  const c = desiredControl();
  const target = ride.state === 'running' ? c : previewControl();
  if (target.kind === 'power') {
    $('mTargetLabel').textContent = 'Target';
    $('mTarget').textContent = target.value;
    $('mTargetUnit').textContent = 'W';
  } else {
    $('mTargetLabel').textContent = mode === 'route' && difficulty < 100 ? `Grade · ${difficulty}%` : 'Grade';
    $('mTarget').textContent = target.value == null ? '--' : target.value.toFixed(1);
    $('mTargetUnit').textContent = '%';
  }

  if (mode === 'route') {
    $('mExtraLabel').textContent = 'Elevation';
    $('mExtra').textContent = route ? Math.round(route.eleAt(at())) : '--';
    $('mExtraUnit').textContent = 'm';
  } else {
    $('mExtraLabel').textContent = 'Avg power';
    $('mExtra').textContent = ride.elapsed > 0 ? Math.round(ride.work / ride.elapsed) : '--';
    $('mExtraUnit').textContent = 'W';
  }

  const active = ride.state === 'running' || ride.state === 'paused';
  const browsing = mode === 'history' && !active;
  document.querySelector('.metrics').hidden = browsing;
  document.querySelector('.actions').hidden = browsing;
  const connecting = $('btnTrainer').classList.contains('busy');
  $('btnStart').textContent =
    ride.state === 'running' ? 'Pause' :
    !trainer ? (connecting ? 'Connecting…' : ride.state === 'paused' ? 'Reconnect trainer' : 'Connect trainer') :
    ride.state === 'paused' ? 'Resume' :
    (ride.state === 'finished' ? 'New ride' : 'Start') + (mode === 'route' && nextFrom() ? ` at ${(nextFrom() / 1000).toFixed(1)} km` : '');
  $('btnStart').disabled = connecting;
  $('btnFinish').disabled = !active;
  $('btnExport').disabled = !ride.samples.length || active;
  document.querySelectorAll('.tab').forEach((b) => (b.disabled = active && b.dataset.mode !== mode));

  document.body.classList.toggle('mode-route', mode === 'route');
  document.body.classList.toggle('mode-erg', mode === 'erg');
  document.body.classList.toggle('mode-free', mode === 'free');
  document.body.classList.toggle('riding', active);

  if (mode === 'route') {
    if (ride3d?.demo && !riding()) startAt = ride3d.dist;
    $('btnFromStart').hidden = !canSeek() || !((riding() ? at() : startAt) > 0);
    $('profile').classList.toggle('scrub', canSeek());
    $('profile').setAttribute('aria-valuetext', route ? `${(at() / 1000).toFixed(1)} of ${(route.total / 1000).toFixed(1)} km` : '');
    renderHud(has, hr, target);
    drawProfile();
    if (mapView === '2d') drawMap();
    else if (mapView === 'ride') {
      ride3d?.update({ dist: at(), v: ride.v, cadence: legCadence(), running: ride.state === 'running' });
      moveMini();
    }
    else if (map3d) { map3d.from = riddenFrom(); map3d.update(at()); }
    renderAhead();
  }
  if (mode === 'erg') { drawWorkout(); renderErgInfo(); }
  if (mode === 'free') {
    $('freeVal').textContent = free.kind === 'power' ? `${free.power} W` : `${free.grade.toFixed(1)} %`;
    renderFreeHud(has, hr, target);
    drawFreeChart();
  }
}

// Ride numbers on top of the map (route mode).
function renderHud(hasTrainer, hr, target) {
  $('hPower').textContent = hasTrainer ? Math.round(live.power) : '--';
  $('hGrade').textContent = target.value == null ? '--' : target.value.toFixed(1);
  $('hGradeLabel').textContent = difficulty < 100 ? `Grade · ${difficulty}%` : 'Grade';
  $('hSpeed').textContent = (ride.v * 3.6).toFixed(1);
  $('hCad').textContent = hasTrainer ? Math.round(live.cadence) : '--';
  $('hHr').textContent = hr || '--';
  $('hNext').textContent = route ? route.avgGrade(at(), 500).toFixed(1) : '--';
  $('hDist').textContent = (ride.dist / 1000).toFixed(2);
  $('hTime').textContent = fmtTime(ride.elapsed);
  $('hToGo').textContent = route ? ((route.total - at()) / 1000).toFixed(1) : '--';
}

// What the target will be once you press Start (shown while idle).
function previewControl() {
  if (mode === 'route') return { kind: 'grade', value: route ? clamp(route.gradeAt(at()) * difficulty / 100, settings.minGrade, settings.maxGrade) : null };
  if (mode === 'erg' && workout) {
    const t = targetAt(workout, ride.state === 'paused' ? ride.elapsed : 0, settings.ftp);
    return t?.watts != null ? { kind: 'power', value: Math.round(t.watts * intensity / 100) } : { kind: 'grade', value: 0 };
  }
  if (mode === 'free') return free.kind === 'power' ? { kind: 'power', value: free.power } : { kind: 'grade', value: free.grade };
  return { kind: 'grade', value: null };
}

function fitCanvas(c) {
  const r = c.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; return true; }
  return false;
}

function gradeColor(g) {
  if (g < -2) return '#4aa3ff';
  if (g < 3) return '#3dd6a0';
  if (g < 6) return '#e8d34a';
  if (g < 9) return '#ff9a3d';
  if (g < 12) return '#ff5d5d';
  return '#b44bff';
}

let profileCache = null;
function drawProfile() {
  const c = $('profile');
  if (!c.offsetParent) return;
  const resized = fitCanvas(c);
  const dpr = window.devicePixelRatio || 1;
  const W = c.width, H = c.height;
  const pad = { l: 44 * dpr, r: 10 * dpr, t: 12 * dpr, b: 22 * dpr };
  if (resized || !profileCache || profileCache.route !== route) {
    const off = document.createElement('canvas');
    off.width = W; off.height = H;
    const ctx = off.getContext('2d');
    let meta = {};
    ctx.font = `${11 * dpr}px "Avenir Next", system-ui`;
    ctx.fillStyle = css('--muted');
    if (!route) {
      ctx.textAlign = 'center';
      ctx.fillText('Load a GPX file to see the elevation profile', W / 2, H / 2);
    } else {
      const lo = route.minEle - 5, hi = Math.max(route.maxEle + 5, lo + 50);
      const y = (e) => pad.t + (1 - (e - lo) / (hi - lo)) * (H - pad.t - pad.b);
      const pw = W - pad.l - pad.r;
      for (let px = 0; px < pw; px++) {
        const d0 = (px / pw) * route.total, d1 = ((px + 1) / pw) * route.total;
        ctx.fillStyle = gradeColor(route.avgGrade(d0, Math.max(10, d1 - d0)));
        const yy = y(route.eleAt(d0));
        ctx.fillRect(pad.l + px, yy, 1.5, H - pad.b - yy);
      }
      ctx.fillStyle = css('--muted');
      ctx.textAlign = 'right';
      ctx.fillText(Math.round(route.maxEle) + ' m', pad.l - 6 * dpr, y(route.maxEle) + 4 * dpr);
      ctx.fillText(Math.round(route.minEle) + ' m', pad.l - 6 * dpr, y(route.minEle) + 4 * dpr);
      ctx.textAlign = 'left';
      ctx.fillText('0', pad.l, H - 6 * dpr);
      ctx.textAlign = 'right';
      ctx.fillText((route.total / 1000).toFixed(1) + ' km', W - pad.r, H - 6 * dpr);
      meta = { y, pw };
    }
    profileCache = { route, canvas: off, ...meta };
  }
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(profileCache.canvas, 0, 0);
  if (route && profileCache.y) {
    const x = pad.l + (at() / route.total) * profileCache.pw;
    const yy = profileCache.y(route.eleAt(at()));
    const x0 = pad.l + (riddenFrom() / route.total) * profileCache.pw;
    ctx.fillStyle = 'rgba(16,24,46,0.55)';
    ctx.fillRect(x0, pad.t, x - x0, H - pad.t - pad.b);
    ctx.strokeStyle = css('--text');
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, H - pad.b); ctx.stroke();
    ctx.fillStyle = css('--text');
    ctx.beginPath(); ctx.arc(x, yy, (startAt != null && !riding() ? 7 : 5) * dpr, 0, Math.PI * 2); ctx.fill();
    if (startAt > 0 && !riding()) { // the chosen point: where, how high, how steep
      const g = route.avgGrade(startAt, 100);
      const text = `${(startAt / 1000).toFixed(1)} km · ${Math.round(route.eleAt(startAt))} m · ${g > 0 ? '+' : ''}${g.toFixed(1)} %`;
      ctx.font = `600 ${11 * dpr}px "Avenir Next", system-ui`;
      ctx.textAlign = 'left';
      const w = ctx.measureText(text).width + 14 * dpr, h = 20 * dpr;
      const left = x + 10 * dpr + w < W ? x + 10 * dpr : x - 10 * dpr - w;
      ctx.fillStyle = 'rgba(16,24,46,0.92)';
      ctx.beginPath(); ctx.roundRect(left, 3 * dpr, w, h, 5 * dpr); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(text, left + 7 * dpr, 3 * dpr + 14 * dpr);
    }
  }
}

// Before a ride the profile is a slider: drag along it to look at any place of the route; the preview
// and the next ride start there. On the demo trainer it also works during a ride: the ride goes on from there,
// the metres ridden so far stay as they are.
function seek(d) {
  if (!canSeek()) return;
  if (riding()) {
    ride.from += clamp(d, 0, Math.max(0, route.total - 50)) - at();
  } else startAt = clamp(d, 0, route.total);
  ride3d?.seek(at());
  render();
}
{
  const c = $('profile');
  let drag = false;
  const to = (e) => { const r = c.getBoundingClientRect(); seek(((e.clientX - r.left - 44) / (r.width - 54)) * route.total); };
  c.addEventListener('pointerdown', (e) => { if (!canSeek() || e.button) return; drag = true; c.setPointerCapture(e.pointerId); to(e); });
  c.addEventListener('pointermove', (e) => { if (drag) to(e); });
  for (const ev of ['pointerup', 'pointercancel']) c.addEventListener(ev, () => { drag = false; });
  c.addEventListener('keydown', (e) => {
    if (!canSeek()) return;
    const by = { ArrowRight: 100, ArrowUp: 100, ArrowLeft: -100, ArrowDown: -100, PageUp: 1000, PageDown: -1000 }[e.key];
    if (by == null && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    seek(e.key === 'Home' ? 0 : e.key === 'End' ? route.total : at() + by);
  });
  $('btnFromStart').onclick = () => seek(0);
}

let mapCache = null;
function drawMap() {
  const c = $('map');
  if (!c.offsetParent) return;
  const resized = fitCanvas(c);
  const dpr = window.devicePixelRatio || 1;
  const W = c.width, H = c.height, pad = 14 * dpr;
  // Keep the track clear of the HUD (top) and the map controls (bottom).
  const padT = ($('hud').offsetHeight + 14) * dpr;
  const padB = ($('mapwrap').querySelector('.map-ctl').offsetHeight + 20) * dpr;
  if (resized || !mapCache || mapCache.route !== route || mapCache.padT !== padT) {
    const off = document.createElement('canvas');
    off.width = W; off.height = H;
    const ctx = off.getContext('2d');
    let proj = null;
    if (route) {
      const k = Math.cos((route.lat[0] * Math.PI) / 180);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < route.lat.length; i++) {
        const x = route.lon[i] * k, y = route.lat[i];
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      const s = Math.min((W - 2 * pad) / (maxX - minX || 1e-6), Math.max(10, H - padT - padB) / (maxY - minY || 1e-6));
      const ox = (W - (maxX - minX) * s) / 2, oy = padB + (H - padT - padB - (maxY - minY) * s) / 2;
      proj = (lat, lon) => [ox + (lon * k - minX) * s, H - (oy + (lat - minY) * s)];
      ctx.strokeStyle = css('--accent');
      ctx.lineWidth = 3 * dpr;
      ctx.lineJoin = ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < route.lat.length; i++) {
        const [x, y] = proj(route.lat[i], route.lon[i]);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
      const [fx, fy] = proj(route.lat.at(-1), route.lon.at(-1));
      ctx.fillStyle = css('--danger');
      ctx.fillRect(fx - 4 * dpr, fy - 4 * dpr, 8 * dpr, 8 * dpr);
    } else {
      ctx.fillStyle = css('--muted');
      ctx.font = `${11 * dpr}px "Avenir Next", system-ui`;
      ctx.textAlign = 'center';
      ctx.fillText('Route map', W / 2, H / 2);
    }
    mapCache = { route, canvas: off, proj, padT };
  }
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(mapCache.canvas, 0, 0);
  if (route && mapCache.proj) {
    const p = route.posAt(at());
    const [x, y] = mapCache.proj(p.lat, p.lon);
    ctx.fillStyle = css('--text');
    ctx.strokeStyle = css('--bg');
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath(); ctx.arc(x, y, 6 * dpr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
}

function renderAhead() {
  const el = $('aheadInfo');
  if (!route) { el.innerHTML = ''; return; }
  const left = route.total - at();
  const rows = [
    ['Now', route.gradeAt(at()).toFixed(1) + ' %'],
    ['Next 500 m', route.avgGrade(at(), 500).toFixed(1) + ' %'],
    ['Next 2 km', route.avgGrade(at(), 2000).toFixed(1) + ' %'],
    ['To go', (left / 1000).toFixed(2) + ' km'],
    ['Climbing left', Math.round(route.gainFrom(at())) + ' m'],
  ];
  el.innerHTML = rows.map(([k, v]) => `<span class="muted">${k}</span><b>${v}</b>`).join('');
}

function zoneColor(pct) {
  if (pct < 0.55) return '#7d8597';
  if (pct < 0.75) return '#4aa3ff';
  if (pct < 0.9) return '#3dd6a0';
  if (pct < 1.05) return '#e8d34a';
  if (pct < 1.2) return '#ff9a3d';
  return '#ff5d5d';
}

function drawWorkout() {
  const c = $('workoutChart');
  if (!c.offsetParent) return;
  fitCanvas(c);
  const dpr = window.devicePixelRatio || 1;
  const W = c.width, H = c.height;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  if (!workout) return;
  const ftp = settings.ftp;
  const total = workoutDuration(workout);
  // Leave room for the HUD (top) and the intensity buttons (bottom).
  const pad = {
    l: 8 * dpr, r: 8 * dpr,
    t: ($('hudErg').offsetHeight + 16) * dpr,
    b: ($('ergwrap').querySelector('.map-ctl').offsetHeight + 18) * dpr,
  };
  let peak = ftp * 1.3;
  for (const s of workout.segments) if (s.unit !== 'free') peak = Math.max(peak, segmentWatts(s, 0, ftp), segmentWatts(s, 1, ftp));
  peak *= 1.08;
  const x = (t) => pad.l + (t / total) * (W - pad.l - pad.r);
  const y = (w) => H - pad.b - (w / peak) * (H - pad.t - pad.b);

  let t0 = 0;
  for (const s of workout.segments) {
    const a = s.unit === 'free' ? ftp * 0.5 : segmentWatts(s, 0, ftp);
    const b = s.unit === 'free' ? ftp * 0.5 : segmentWatts(s, 1, ftp);
    ctx.fillStyle = s.unit === 'free' ? '#555b69' : zoneColor((a + b) / 2 / ftp);
    ctx.beginPath();
    ctx.moveTo(x(t0) + 0.5, H - pad.b);
    ctx.lineTo(x(t0) + 0.5, y(a));
    ctx.lineTo(x(t0 + s.dur) - 0.5, y(b));
    ctx.lineTo(x(t0 + s.dur) - 0.5, H - pad.b);
    ctx.fill();
    t0 += s.dur;
  }
  // FTP line
  ctx.strokeStyle = css('--muted');
  ctx.setLineDash([4 * dpr, 4 * dpr]);
  ctx.lineWidth = 1 * dpr;
  ctx.beginPath(); ctx.moveTo(pad.l, y(ftp)); ctx.lineTo(W - pad.r, y(ftp)); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = css('--muted');
  ctx.font = `${10 * dpr}px "Avenir Next", system-ui`;
  ctx.fillText('FTP', pad.l + 4 * dpr, y(ftp) - 4 * dpr);

  const now = Math.min(ride.elapsed, total);
  if (now > 0) {
    ctx.fillStyle = 'rgba(16,24,46,0.55)';
    ctx.fillRect(pad.l, pad.t, x(now) - pad.l, H - pad.t - pad.b);
    // actual power
    ctx.strokeStyle = css('--text');
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    ride.samples.forEach((s, i) => {
      if (s.t > total) return;
      const px = x(s.t), py = y(Math.min(peak, s.power));
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    });
    ctx.stroke();
    ctx.strokeStyle = css('--text');
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath(); ctx.moveTo(x(now), pad.t); ctx.lineTo(x(now), H - pad.b); ctx.stroke();
  }
}

// Free ride numbers on top of the live chart.
function renderFreeHud(hasTrainer, hr, target) {
  const power = target.kind === 'power';
  $('fPower').textContent = hasTrainer ? Math.round(live.power) : '--';
  $('fTargetLabel').textContent = power ? 'Target' : 'Grade';
  $('fTarget').textContent = target.value == null ? '--' : power ? target.value : target.value.toFixed(1);
  $('fTargetUnit').textContent = power ? 'W' : '%';
  $('fCad').textContent = hasTrainer ? Math.round(live.cadence) : '--';
  $('fSpeed').textContent = (ride.v * 3.6).toFixed(1);
  $('fHr').textContent = hr || '--';
  $('fDist').textContent = (ride.dist / 1000).toFixed(2);
  $('fTime').textContent = fmtTime(ride.elapsed);
  $('fAvg').textContent = ride.elapsed > 0 ? Math.round(ride.work / ride.elapsed) : '--';
  $('fWork').textContent = Math.round(ride.work / 1000);
}

// Last 10 minutes of power (and heart rate) behind the free-ride HUD.
const FREE_WINDOW = 600;
function drawFreeChart() {
  const c = $('freeChart');
  if (!c.offsetParent) return;
  fitCanvas(c);
  const dpr = window.devicePixelRatio || 1;
  const W = c.width, H = c.height;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const pad = {
    l: 8 * dpr, r: 8 * dpr,
    t: ($('hudFree').offsetHeight + 16) * dpr,
    b: ($('freewrap').querySelector('.map-ctl').offsetHeight + 18) * dpr,
  };
  const s = ride.samples;
  if (!s.length) {
    ctx.fillStyle = css('--muted');
    ctx.font = `${12 * dpr}px "Avenir Next", system-ui`;
    ctx.textAlign = 'center';
    ctx.fillText('Your power and heart rate will be graphed here', W / 2, (pad.t + H - pad.b) / 2);
    return;
  }
  // The window grows from 1 to 10 minutes, so a fresh ride isn't squeezed into a corner.
  const span = clamp(ride.elapsed, 60, FREE_WINDOW);
  const t0 = Math.max(0, ride.elapsed - span);
  const recent = s.filter((p) => p.t >= t0);
  if (!recent.length) return;
  const x = (t) => pad.l + ((t - t0) / span) * (W - pad.l - pad.r);
  const ftp = settings.ftp;
  const pMax = Math.max(ftp * 1.4, ...recent.map((p) => p.power)) * 1.05;
  const y = (w) => H - pad.b - (w / pMax) * (H - pad.t - pad.b);

  // FTP and (in power mode) target reference lines
  ctx.setLineDash([4 * dpr, 4 * dpr]);
  ctx.lineWidth = 1 * dpr;
  ctx.strokeStyle = css('--muted');
  ctx.beginPath(); ctx.moveTo(pad.l, y(ftp)); ctx.lineTo(W - pad.r, y(ftp)); ctx.stroke();
  if (free.kind === 'power') {
    ctx.strokeStyle = css('--accent');
    ctx.beginPath(); ctx.moveTo(pad.l, y(free.power)); ctx.lineTo(W - pad.r, y(free.power)); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.fillStyle = css('--muted');
  ctx.font = `${10 * dpr}px "Avenir Next", system-ui`;
  ctx.textAlign = 'left';
  ctx.fillText('FTP', pad.l + 4 * dpr, y(ftp) - 4 * dpr);
  ctx.textAlign = 'right';
  ctx.fillText(`last ${Math.max(1, Math.round(span / 60))} min`, W - pad.r - 4 * dpr, pad.t - 2 * dpr);

  // Power as a filled area
  ctx.beginPath();
  ctx.moveTo(x(recent[0].t), H - pad.b);
  for (const p of recent) ctx.lineTo(x(p.t), y(p.power));
  ctx.lineTo(x(recent.at(-1).t), H - pad.b);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 210, 58, 0.18)';
  ctx.fill();
  ctx.strokeStyle = css('--accent');
  ctx.lineWidth = 1.6 * dpr;
  ctx.beginPath();
  recent.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(p.power)) : ctx.moveTo(x(p.t), y(p.power))));
  ctx.stroke();

  // Heart rate on its own scale
  const hrs = recent.filter((p) => p.hr > 0);
  if (hrs.length > 1) {
    const hMin = Math.max(40, Math.min(...hrs.map((p) => p.hr)) - 10);
    const hMax = Math.max(...hrs.map((p) => p.hr)) + 10;
    const yh = (h) => H - pad.b - ((h - hMin) / (hMax - hMin)) * (H - pad.t - pad.b);
    ctx.strokeStyle = css('--danger');
    ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath();
    hrs.forEach((p, i) => (i ? ctx.lineTo(x(p.t), yh(p.hr)) : ctx.moveTo(x(p.t), yh(p.hr))));
    ctx.stroke();
  }
}

// ERG ride numbers on top of the workout chart.
function renderErgInfo() {
  const hasTrainer = !!trainer;
  const hr = hrm ? live.hr : live.trainerHr;
  $('intensity').textContent = intensity + '%';
  $('ePower').textContent = hasTrainer ? Math.round(live.power) : '--';
  $('eCad').textContent = hasTrainer ? Math.round(live.cadence) : '--';
  $('eHr').textContent = hr || '--';
  $('eTime').textContent = fmtTime(ride.elapsed);
  $('eAvg').textContent = ride.elapsed > 0 ? Math.round(ride.work / ride.elapsed) : '--';
  $('eTargetLabel').textContent = intensity !== 100 ? `Target · ${intensity}%` : 'Target';
  if (!workout) return;

  const total = workoutDuration(workout);
  $('eRemain').textContent = fmtTime(Math.max(0, total - ride.elapsed));
  const t = targetAt(workout, ride.elapsed, settings.ftp);
  if (!t) {
    $('eTarget').textContent = '--';
    $('eLeft').textContent = 'done';
    $('eNext').textContent = '—';
    return;
  }
  $('eTarget').textContent = t.watts == null ? 'free' : Math.round(t.watts * intensity / 100);
  $('eLeft').textContent = fmtTime(t.remaining);
  const n = t.next;
  $('eNext').textContent = !n ? 'finish' : n.unit === 'free' ? 'free' : Math.round(segmentWatts(n, 0, settings.ftp) * intensity / 100) + ' W';
}

// ---------- mode & inputs ----------
function setMode(m) {
  mode = m;
  store.set('mode', m);
  // A finished ride belongs to its own mode: don't show its power curve and numbers in another one.
  if (ride.state === 'finished' && m !== 'history' && ride.mode !== m) ride = newRide();
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
  for (const id of ['route', 'erg', 'free', 'history']) $('panel-' + id).hidden = id !== m;
  render();
  if (m === 'history') renderHistory();
}
document.querySelectorAll('.tab').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));

// ---------- route library ----------
let routes = [];
let routeId = store.get('routeId', null);

async function refreshRoutes() {
  try { routes = await library.list(); } catch (e) { routes = []; banner('Could not open the route library: ' + e.message); }
  await renderCourseButton();
  if ($('coursesDialog').open) renderCourseGrid();
}

async function renderCourseButton() {
  const rec = routes.find((r) => r.id === routeId) || null;
  if (rec) await ensureSummary(rec);
  $('btnCourse').innerHTML = courseButtonHtml(rec);
}

function selectRoute(rec) {
  if (ride.state === 'running' || ride.state === 'paused') return banner('Finish the current ride before switching routes.');
  try {
    route = rec ? parseGpx(rec.text) : null;
  } catch (e) { banner(e.message); route = null; }
  if (route && rec.name) route.name = rec.name;
  routeId = route ? rec.id : null;
  store.set('routeId', routeId);
  if (ride.state === 'idle' || ride.state === 'finished') ride = newRide();
  renderCourseButton();
  ride3d?.preview(false);
  startAt = null;
  if (map3d) map3d.from = 0;
  map3d?.setRoute(route);
  ride3d?.update({ dist: 0, v: 0, cadence: 0, running: false });
  ride3d?.setRoute(route);
  showMini();
  if (mapView === 'ride') showMapMsg(route ? 'Building the landscape…' : 'Choose a course to ride through its landscape.');
  render();
}

// ---------- courses gallery ----------
function renderCourseGrid() {
  return renderCourses($('courseGrid'), {
    routes,
    currentId: routeId,
    query: $('courseSearch').value,
    sort: $('courseSort').value,
    onSelect: (rec) => { $('coursesDialog').close(); selectRoute(rec); },
    onRename: renameCourse,
    onDelete: deleteCourse,
  });
}

function openCourses() {
  if (ride.state === 'running' || ride.state === 'paused') return banner('Finish the current ride before switching courses.');
  $('courseSearch').value = '';
  $('courseSort').value = store.get('courseSort', 'recent');
  $('coursesDialog').showModal();
  renderCourseGrid();
}

/** Ask for a new name in a small dialog. Resolves to the trimmed name, or null when cancelled. */
function askName(current) {
  const dlg = $('renameDialog');
  $('renameInput').value = current;
  dlg.returnValue = '';
  dlg.showModal();
  $('renameInput').select();
  return new Promise((resolve) => dlg.addEventListener('close', () => {
    const v = $('renameInput').value.trim();
    resolve(dlg.returnValue === 'save' && v ? v : null);
  }, { once: true }));
}

async function renameCourse(rec) {
  const name = await askName(rec.name);
  if (!name || name === rec.name) return;
  const cur = await library.get(rec.id);
  if (!cur) return;
  const { _count, _last, ...clean } = cur;
  await library.put({ ...clean, name });
  if (rec.id === routeId && route) route.name = name;
  await refreshRoutes();
}

async function deleteCourse(rec) {
  if (!rec || !confirm(`Delete "${rec.name}" from your courses? Your ride history is kept.`)) return;
  await library.remove(rec.id);
  await refreshRoutes();
  if (rec.id === routeId) selectRoute(routes[0] || null);
  renderCourseGrid();
}

$('btnCourse').onclick = openCourses;
$('coursesClose').onclick = () => $('coursesDialog').close();
$('courseSearch').oninput = () => renderCourseGrid();
$('courseSort').onchange = () => { store.set('courseSort', $('courseSort').value); renderCourseGrid(); };

/** Import GPX files (from picker, drag & drop, file handler or share sheet). */
async function importGpxFiles(files) {
  let last = null, ok = 0;
  const failed = [];
  for (const f of files) {
    try {
      const text = await f.text();
      const r = parseGpx(text);
      const fileName = (f.name || '').replace(/\.gpx$/i, '');
      const name = r.name && r.name !== 'Route' ? r.name : fileName || 'Route';
      const dup = routes.find((x) => x.name === name && Math.abs(x.total - r.total) < 1);
      const rec = { id: dup?.id || crypto.randomUUID(), name, total: r.total, gain: r.gain, addedAt: Date.now(), text, summary: summarizeRoute(r) };
      await library.put(rec);
      last = rec;
      ok++;
    } catch (e) {
      failed.push(`${f.name || 'file'}: ${e.message}`);
    }
  }
  await refreshRoutes();
  // Importing from inside the gallery keeps it open so you see the new card(s).
  if (last && !$('coursesDialog').open) { setMode('route'); selectRoute(last); }
  if (failed.length) banner(`Could not import ${failed.join('; ')}`);
  else if (ok > 1) banner(`Imported ${ok} routes.`);
}

/** The first visit starts with a course to ride. Once deleted it stays away. */
async function addSampleCourse() {
  if (store.get('sampleAdded', false)) return;
  try {
    const res = await fetch(new URL('../courses/sample.gpx', import.meta.url));
    if (!res.ok) return;
    const text = await res.text(), r = parseGpx(text);
    await library.put({ id: 'sample-1', name: r.name, total: r.total, gain: r.gain, addedAt: Date.now(), text, summary: summarizeRoute(r) });
    store.set('sampleAdded', true);
  } catch { /* offline: next time */ }
}

$('gpxFile').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) importGpxFiles(files);
};

// ---------- backup ----------
// Everything is kept in this browser only; a file holds a copy (js/backup.js).
function renderBackup() {
  const when = store.get('backupAt', 0);
  $('backupStatus').textContent = when ? `Last saved ${new Date(when).toLocaleDateString()}` : 'Never saved yet';
}
$('btnBackup').onclick = async () => {
  try {
    const { blob, rides, routes: n } = await saveBackup();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `trainer-backup-${new Date().toISOString().slice(0, 10)}.jsonl`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    store.set('backupAt', Date.now());
    $('backupStatus').textContent = `${rides} rides and ${n} courses saved to a file`;
  } catch (e) { $('backupStatus').textContent = 'Could not save: ' + e.message; }
};
$('backupFile').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  $('backupStatus').textContent = 'Loading…';
  try {
    const r = await loadBackup(f);
    for (const k of Object.keys(DEFAULTS)) if (k in r.settings) { settings[k] = r.settings[k]; if (form.elements[k]) form.elements[k].value = settings[k]; }
    await refreshRoutes();
    if (!route && routes[0]) selectRoute(routes[0]);
    if (mode === 'history') renderHistory();
    $('backupStatus').textContent = `Added ${r.rides} rides and ${r.routes} courses${r.skipped ? `, ${r.skipped} unreadable entries left out` : ''}. What was here already stayed as it was.`;
  } catch (err) { $('backupStatus').textContent = 'Could not load: ' + err.message; }
};
setupRideDialog(banner, () => renderHistory(), () => ({ basemap, key: settings.maptilerKey }));

// Drag & drop .gpx (routes) or .zwo (workouts) anywhere on the page.
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; document.body.classList.add('dragging'); } });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const files = [...(e.dataTransfer?.files || [])];
  const zwo = files.find((f) => /\.zwo$/i.test(f.name));
  if (zwo) {
    try { const w = parseZwo(await zwo.text()); useWorkout(w, workoutToText(w), 'custom'); setMode('erg'); } catch (err) { banner(err.message); }
  }
  const gpx = files.filter((f) => !/\.zwo$/i.test(f.name));
  if (gpx.length) importGpxFiles(gpx);
});

// Files shared to the installed app from another app (Android share sheet); the service worker parks them here.
async function importSharedFiles() {
  if (!('caches' in window) || !(await caches.has('gbbt-share-inbox'))) return;
  const cache = await caches.open('gbbt-share-inbox');
  const files = [];
  for (const req of await cache.keys()) {
    const res = await cache.match(req);
    const name = decodeURIComponent(res.headers.get('x-name') || 'shared.gpx');
    files.push(new File([await res.blob()], name));
    await cache.delete(req);
  }
  if (location.search.includes('shared')) history.replaceState(null, '', location.pathname);
  if (files.length) importGpxFiles(files);
}

// ---------- map view (3D / 2D) ----------
let mapView = store.get('mapView', 'ride');
let basemap = store.get('basemap', 'topo');
let map3d = null;
let ride3d = null; // the ride view (js/ride3d.js), loaded the first time it is chosen

function fillBasemaps() {
  const sel = $('basemap');
  sel.innerHTML = '';
  for (const [id, b] of Object.entries(BASEMAPS)) {
    const o = new Option(b.needsKey && !settings.maptilerKey ? `${b.label} (needs key)` : b.label, id);
    o.disabled = !!b.needsKey && !settings.maptilerKey;
    sel.add(o);
  }
  if (sel.querySelector(`option[value="${basemap}"]:not(:disabled)`)) sel.value = basemap;
  else { basemap = 'topo'; sel.value = 'topo'; }
}
$('basemap').onchange = (e) => {
  basemap = e.target.value;
  store.set('basemap', basemap);
  map3d?.setBasemap(basemap, settings.maptilerKey);
};

// how the ride view and the 3D map are drawn; a drawn look brings its own map
const lookChanged = (v) => {
  $('basemap').disabled = v !== 'real';
  $('basemap').title = v !== 'real' ? 'The Manga and Comic looks draw their own map' : '';
};
fillLooks($('look'), (v) => { lookChanged(v); ride3d?.setLook(v); map3d?.setLook(v); mini?.setLook(v); miniCredit?.(); });
lookChanged(readLook());

function showMapMsg(msg) {
  $('mapMsg').textContent = msg || '';
  $('mapMsg').hidden = !msg;
}

async function openRideView() {
  if (ride3d) { ride3d.start(); if (!route) showMapMsg('Choose a course to ride through its landscape.'); return; }
  showMapMsg('Building the landscape…');
  try {
    const { Ride3D } = await import('./ride3d.js');
    if (ride3d) return;
    const r = new Ride3D($('ride3d'));
    r.addEventListener('loading', (e) => { if (mapView === 'ride') showMapMsg(e.detail ? 'Building the landscape…' : ''); });
    r.addEventListener('preview', (e) => { if (!riding() && route) startAt = r.dist; $('btnRidePreview').classList.toggle('active', e.detail); $('btnRidePreview').setAttribute('aria-pressed', String(e.detail)); });
    r.addEventListener('trouble', async (e) => { if (mapView === 'ride') { await setMapView('3d'); showMapMsg(e.detail + ' Showing the 3D map instead.'); } });
    r.bike = $('bikeKind').value;
    r.panel = () => ($('hud').offsetHeight ? $('hud').offsetTop + $('hud').offsetHeight : 0);
    r.below = () => document.querySelector('#mapwrap .map-ctl').offsetHeight + 14;
    await r.init();
    ride3d = r;
    r.setBike($('bikeKind').value);
    r.setLook(readLook());
    r.setView(store.get('rideCam', 'behind'));
    r.update({ dist: route ? at() : 0 });
    r.setRoute(route);
    if (!route) showMapMsg('Choose a course to ride through its landscape.');
    if (mapView === 'ride') r.start();
  } catch (e) {
    $('ride3d').innerHTML = '';
    if (mapView !== 'ride') return;
    await setMapView('3d');
    showMapMsg(e.message + ' Showing the 3D map instead.');
  }
}
$('btnRideView').onclick = () => { ride3d?.nextView(); if (ride3d) store.set('rideCam', ride3d.view); };
$('bikeKind').value = store.get('bike', 'race');
if (!$('bikeKind').value) $('bikeKind').value = 'race';
$('bikeKind').onchange = (e) => { store.set('bike', e.target.value); ride3d?.setBike(e.target.value); };
$('btnRidePreview').onclick = () => ride3d?.preview(!ride3d.demo);

// The little overview in the ride view: the 3D map once more, small. It exists only while it is
// open, so that a collapsed one costs neither memory nor data.
let mini = null;
let miniCredit = null; // writes the caption below it
let miniFor = null; // the route it shows
let miniAt = -1;
let miniWhole = store.get('miniWhole', false);
const hudEnd = () => { if ($('hud').offsetHeight) $('mapwrap').style.setProperty('--hud-end', `${$('hud').offsetTop + $('hud').offsetHeight}px`); };
new ResizeObserver(hudEnd).observe($('hud'));
async function showMini() {
  const can = mapView === 'ride' && !!route, open = can && store.get('miniMap', true);
  $('miniOpen').hidden = !can || open;
  $('miniWrap').hidden = !open;
  if (mini && (!open || miniFor !== route)) { mini.destroy(); mini = null; $('miniMap').innerHTML = ''; }
  if (!open || mini) return;
  const m = (mini = new Map3D($('miniMap'), { mini: true }));
  miniFor = route;
  let shown = basemap;
  miniCredit = () => { $('miniCredit').innerHTML = m.credit || (BASEMAPS[shown] || BASEMAPS.topo).attribution.replace('</a> contributors', '</a>'); };
  m.addEventListener('basemapfallback', () => { shown = 'osm'; miniCredit(); });
  miniCredit();
  try {
    await m.init({ basemap, key: settings.maptilerKey });
    if (mini !== m) return m.destroy(); // closed again, or another route, while it was loading
    m.setRoute(route);
    miniAt = -1;
    if (!miniWhole) m.setFollow(true);
    moveMini();
  } catch {
    if (mini !== m) return;
    mini = null;
    $('miniMap').innerHTML = '';
    $('miniWrap').hidden = true;
    $('miniOpen').hidden = false; // tap to try again
  }
}
function moveMini() {
  if (!mini?.ready || !ride3d) return;
  const d = ride3d.dist;
  if (Math.abs(d - miniAt) < 5) return; // less than one pixel there
  miniAt = d;
  mini.from = riddenFrom();
  mini.update(d);
}
$('miniClose').onclick = () => { store.set('miniMap', false); showMini(); };
$('miniOpen').onclick = () => { store.set('miniMap', true); showMini(); };
$('miniMap').onclick = () => {
  if (!mini?.ready) return;
  miniWhole = !miniWhole;
  store.set('miniWhole', miniWhole);
  if (miniWhole) mini.overview(); else mini.setFollow(true);
};
$('miniMap').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('miniMap').click(); } };

async function setMapView(v) {
  mapView = v;
  store.set('mapView', v);
  document.querySelectorAll('input[name="mapView"]').forEach((r) => (r.checked = r.value === v));
  $('map3d').hidden = v !== '3d';
  $('map').hidden = v !== '2d';
  $('ride3d').hidden = v !== 'ride';
  document.querySelector('.map-ctl-3d').hidden = v !== '3d';
  $('look').hidden = v === '2d';
  document.querySelector('.map-ctl-ride').hidden = v !== 'ride';
  showMapMsg('');
  if (v !== 'ride') ride3d?.stop();
  else await openRideView();
  if (mapView !== v) return;
  showMini();
  if (v === '3d' && !map3d) {
    const m = new Map3D($('map3d'));
    map3d = m;
    m.addEventListener('followchange', () => $('btnFollow').classList.toggle('active', m.follow));
    m.addEventListener('basemapfallback', () => banner('The Topo map server is not responding right now, so Streets is shown instead. Topo is used again next time.'));
    showMapMsg('Loading 3D map…');
    try {
      await m.init({ basemap, key: settings.maptilerKey });
      showMapMsg('');
      m.setRoute(route);
      if (ride.state === 'running') m.setFollow(true);
    } catch (e) {
      map3d = null;
      $('map3d').innerHTML = '';
      await setMapView('2d');
      showMapMsg(e.message + ' Showing the 2D map instead.');
    }
  }
  render();
}
document.querySelectorAll('input[name="mapView"]').forEach((r) => (r.onchange = () => setMapView(r.value)));
$('btnFollow').onclick = () => map3d?.setFollow(true);
$('btnOverview').onclick = () => map3d?.overview();
function showBuildingsBtn(on) {
  $('btnBuildings').classList.toggle('active', on);
  $('btnBuildings').setAttribute('aria-pressed', String(on));
}
showBuildingsBtn(buildingsOn());
$('btnBuildings').onclick = () => {
  const on = !buildingsOn();
  if (map3d) map3d.setBuildings(on); else try { localStorage.setItem(PREFIX + 'buildings', on ? 'on' : 'off'); } catch { /* ignore */ }
  showBuildingsBtn(on);
};
function setDifficulty(v, rerender = true) {
  difficulty = clamp(Math.round(v / 5) * 5, 0, 100);
  $('difficulty').value = difficulty;
  $('diffOut').textContent = difficulty + '%';
  $('diffVal').textContent = difficulty + '%';
  store.set('difficulty', difficulty);
  if (rerender) render();
}
setDifficulty(difficulty, false);
$('difficulty').oninput = (e) => setDifficulty(+e.target.value);
$('diffDown').onclick = () => setDifficulty(difficulty - 10);
$('diffUp').onclick = () => setDifficulty(difficulty + 10);

// Workouts
function fillWorkoutSelect(customName) {
  const sel = $('workoutSelect');
  sel.innerHTML = '';
  PRESETS.forEach((p, i) => sel.add(new Option(p.name, 'p' + i)));
  sel.add(new Option(customName ? `Custom: ${customName}` : 'Custom…', 'custom'));
}
function useWorkout(w, text, selValue) {
  workout = w;
  store.set('workout', { name: w.name, text, sel: selValue });
  fillWorkoutSelect(selValue === 'custom' ? w.name : null);
  $('workoutSelect').value = selValue;
  render();
}
$('workoutSelect').onchange = (e) => {
  const v = e.target.value;
  if (v === 'custom') return openWorkoutEditor();
  const p = PRESETS[+v.slice(1)];
  useWorkout(parseWorkoutText(p.text, p.name), p.text, v);
};
function openWorkoutEditor() {
  const saved = store.get('workout', null);
  $('wName').value = workout?.name || 'My workout';
  $('wText').value = saved?.text || (workout ? workoutToText(workout) : '');
  $('wError').hidden = true;
  $('workoutDialog').showModal();
}
$('btnEditWorkout').onclick = openWorkoutEditor;
$('workoutForm').addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;
  try {
    const name = $('wName').value.trim() || 'My workout';
    const text = $('wText').value;
    useWorkout(parseWorkoutText(text, name), text, 'custom');
  } catch (err) {
    e.preventDefault();
    $('wError').textContent = err.message;
    $('wError').hidden = false;
  }
});
// Cancel/Escape leaves the previous workout selected.
$('workoutDialog').addEventListener('close', () => {
  $('workoutSelect').value = store.get('workout', {})?.sel || 'p0';
});
$('zwoFile').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const w = parseZwo(await f.text());
    useWorkout(w, workoutToText(w), 'custom');
  } catch (err) { banner(err.message); }
};
$('intDown').onclick = () => { intensity = Math.max(50, intensity - 5); render(); };
$('intUp').onclick = () => { intensity = Math.min(150, intensity + 5); render(); };

// Free ride
document.querySelectorAll('input[name="freeKind"]').forEach((r) => {
  r.checked = r.value === free.kind;
  r.onchange = () => { free.kind = r.value; store.set('free', free); render(); };
});
function nudgeFree(dir) {
  if (free.kind === 'power') free.power = clamp(free.power + dir * 10, 0, 1500);
  else free.grade = Math.round(clamp(free.grade + dir * 0.5, settings.minGrade, settings.maxGrade) * 10) / 10;
  store.set('free', free);
  render();
}
$('freeDown').onclick = () => nudgeFree(-1);
$('freeUp').onclick = () => nudgeFree(1);

// Buttons
$('btnTrainer').onclick = () => connectTrainer(false);
$('btnHr').onclick = connectHr;
$('btnStart').onclick = onStart;
$('btnFinish').onclick = () => finish();
$('btnExport').onclick = exportTcx;

// Settings
const form = $('settingsForm');
$('appVersion').textContent = APP_VERSION;
$('btnSettings').onclick = () => {
  for (const k of Object.keys(DEFAULTS)) if (form.elements[k]) form.elements[k].value = settings[k];
  renderBackup();
  $('settingsDialog').showModal();
};
form.addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;
  for (const k of Object.keys(DEFAULTS)) {
    const el = form.elements[k];
    if (!el) continue;
    if (typeof DEFAULTS[k] === 'string') { settings[k] = el.value.trim(); continue; }
    const v = parseFloat(el.value);
    if (Number.isFinite(v)) settings[k] = v;
  }
  store.set('settings', settings);
  fillBasemaps();
  map3d?.setBasemap(basemap, settings.maptilerKey);
  lastCmd.at = 0;
  render();
});
function useDemo() {
  $('settingsDialog').close();
  if (trainer) trainer.disconnect();
  setTimeout(() => connectTrainer(true), 50);
}
$('btnDemo').onclick = useDemo;
// First visit: what this is, and a way in without a trainer.
$('welcomeDialog').addEventListener('close', () => { store.set('welcomed', true); if ($('welcomeDialog').returnValue === 'demo') useDemo(); });

// ---------- boot ----------
{
  const saved = store.get('workout', null);
  try {
    if (saved?.sel === 'custom') useWorkout(parseWorkoutText(saved.text, saved.name), saved.text, 'custom');
    else {
      const i = saved?.sel ? +saved.sel.slice(1) : 1;
      const p = PRESETS[i] || PRESETS[0];
      useWorkout(parseWorkoutText(p.text, p.name), p.text, 'p' + PRESETS.indexOf(p));
    }
  } catch { useWorkout(parseWorkoutText(PRESETS[0].text, PRESETS[0].name), PRESETS[0].text, 'p0'); }
  fillBasemaps();
  setMode(mode);
  setMapView(mapView);
  (async () => {
    await addSampleCourse();
    await refreshRoutes();
    const rec = routes.find((r) => r.id === routeId) || routes[0];
    if (rec && !route) selectRoute(rec);
    await importSharedFiles();
    if (!store.get('welcomed', false)) $('welcomeDialog').showModal();
  })();
  // Opened via "Open with…" (installed desktop PWA) on a .gpx file.
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (params) => {
      const files = await Promise.all((params.files || []).map((h) => h.getFile()));
      if (files.length) importGpxFiles(files);
    });
  }
  if (!bluetoothAvailable()) {
    banner('This browser has no Web Bluetooth. Use Chrome or Edge on Android, Mac, Windows or ChromeOS — on iPhone/iPad use the Bluefy browser. The demo trainer in Settings works anywhere.', true);
  }
  setInterval(tick, 250);
  window.addEventListener('resize', () => { profileCache = null; mapCache = null; render(); });
  if ('serviceWorker' in navigator) {
    // When a new version takes over, reload once so its code is used — but never mid-ride.
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      if (ride.state === 'running' || ride.state === 'paused') {
        banner('An app update is ready — it will load after this ride.', false);
        return;
      }
      reloading = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js').then((reg) => reg.update()).catch(() => {});
  }
}
