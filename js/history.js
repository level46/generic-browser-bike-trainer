// Training history: ride summaries, the History tab, and the ride detail dialog.

import { rideStore, sampleStore } from './library.js';
import { buildTcx } from './tcx.js';
import { openReplay, setupReplay, canReplay } from './replay.js';

const $ = (id) => document.getElementById(id);
const r1 = (v) => Math.round(v * 10) / 10;

export function fmtDuration(s) {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

export function tss(r) {
  if (!r.np || !r.ftp || !r.duration) return null;
  const IF = r.np / r.ftp;
  return (r.duration * r.np * IF) / (r.ftp * 3600) * 100;
}

/** Build the summary stored in the history from a finished ride. */
export function summarize(ride, ftp) {
  const s = ride.samples;
  const powers = s.map((x) => x.power);
  let np = null;
  if (powers.length >= 30) {
    let sum = 0, acc = 0, n = 0;
    for (let i = 0; i < powers.length; i++) {
      sum += powers[i];
      if (i >= 30) sum -= powers[i - 30];
      if (i >= 29) { acc += (sum / 30) ** 4; n++; }
    }
    np = (acc / n) ** 0.25;
  }
  const hrs = s.map((x) => x.hr).filter((v) => v > 0);
  const cads = s.map((x) => x.cad).filter((v) => v > 0);
  let gain = 0, hasEle = false;
  for (let i = 1; i < s.length; i++) {
    if (s[i].ele == null || s[i - 1].ele == null) continue;
    hasEle = true;
    gain += Math.max(0, s[i].ele - s[i - 1].ele);
  }
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  return {
    id: ride.id,
    startedAt: s[0].time,
    name: ride.name,
    mode: ride.mode,
    routeId: ride.routeId || null,
    duration: r1(ride.elapsed),
    distance: r1(ride.dist),
    work: Math.round(ride.work),
    avgPower: ride.elapsed ? r1(ride.work / ride.elapsed) : null,
    maxPower: Math.max(0, ...powers),
    np: np && r1(np),
    avgHr: avg(hrs) && r1(avg(hrs)),
    maxHr: hrs.length ? Math.max(...hrs) : null,
    avgCadence: avg(cads) && r1(avg(cads)),
    elevationGain: hasEle ? Math.round(gain) : null,
    ftp,
    samples: s.length,
  };
}

function compact(samples) {
  return samples.map((p) => {
    const o = { time: p.time, t: r1(p.t), power: Math.round(p.power), cad: Math.round(p.cad), hr: Math.round(p.hr || 0), speed: Math.round(p.speed * 100) / 100, dist: r1(p.dist) };
    if (p.lat != null) { o.lat = Math.round(p.lat * 1e6) / 1e6; o.lon = Math.round(p.lon * 1e6) / 1e6; }
    if (p.ele != null) o.ele = r1(p.ele);
    return o;
  });
}

/** Save a finished ride. */
export async function saveRide(ride, ftp) {
  const summary = summarize(ride, ftp);
  await sampleStore.put({ id: summary.id, samples: compact(ride.samples) });
  await rideStore.put(summary);
  return summary;
}

// ---------- History tab ----------
const MODE_LABEL = { route: 'Route', erg: 'ERG', free: 'Free' };

function startOfWeek(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // Monday
  return x;
}

function totals(rides) {
  return rides.reduce((a, r) => ({
    n: a.n + 1, time: a.time + r.duration, dist: a.dist + r.distance, kj: a.kj + r.work / 1000,
    tss: a.tss + (tss(r) || 0), gain: a.gain + (r.elevationGain || 0),
  }), { n: 0, time: 0, dist: 0, kj: 0, tss: 0, gain: 0 });
}

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

let rides = [];

export async function renderHistory() {
  rides = await rideStore.list();
  const now = new Date();
  const week = startOfWeek(now).getTime();
  const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const blocks = [
    ['This week', totals(rides.filter((r) => r.startedAt >= week))],
    ['This month', totals(rides.filter((r) => r.startedAt >= month))],
    ['All time', totals(rides)],
  ];
  $('historyStats').innerHTML = blocks.map(([label, t]) => `
    <div class="stat-card">
      <label>${label}</label>
      <div class="stat-main">${fmtDuration(t.time)}</div>
      <div class="muted small">${t.n} ride${t.n === 1 ? '' : 's'} · ${(t.dist / 1000).toFixed(t.dist < 10000 ? 1 : 0)} km · ${Math.round(t.kj)} kJ${t.tss ? ` · ${Math.round(t.tss)} TSS` : ''}</div>
    </div>`).join('');
  drawWeekly();

  const list = $('historyList');
  if (!rides.length) {
    list.innerHTML = '<p class="muted empty">No rides yet. Finished rides are saved here automatically.</p>';
    return;
  }
  let lastMonth = '';
  list.innerHTML = rides.map((r) => {
    const d = new Date(r.startedAt);
    const m = d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const header = m !== lastMonth ? `<h3 class="month">${m}</h3>` : '';
    lastMonth = m;
    const t = tss(r);
    return `${header}
      <button type="button" class="ride-row" data-id="${esc(r.id)}">
        <div class="ride-date"><b>${d.toLocaleDateString(undefined, { day: 'numeric' })}</b><span>${d.toLocaleDateString(undefined, { weekday: 'short' })}</span></div>
        <div class="ride-main">
          <div class="ride-title"><span class="badge ${r.mode}">${MODE_LABEL[r.mode] || r.mode}</span>${esc(r.name)}</div>
          <div class="ride-stats">
            <span>${fmtDuration(r.duration)}</span>
            <span>${(r.distance / 1000).toFixed(1)} km</span>
            ${avgSpeed(r) ? `<span>${avgSpeed(r).toFixed(1)} km/h</span>` : ''}
            ${r.avgPower ? `<span>${Math.round(r.avgPower)} W avg</span>` : ''}
            ${r.np ? `<span>${Math.round(r.np)} W NP</span>` : ''}
            ${r.elevationGain ? `<span>↑ ${r.elevationGain} m</span>` : ''}
            ${r.avgHr ? `<span>♥ ${Math.round(r.avgHr)}</span>` : ''}
            ${t ? `<span>${Math.round(t)} TSS</span>` : ''}
          </div>
        </div>
      </button>`;
  }).join('');
  list.querySelectorAll('.ride-row').forEach((b) => (b.onclick = () => openRide(b.dataset.id)));
}

function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

function fit(c) {
  const r = c.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  c.width = Math.max(1, Math.round(r.width * dpr));
  c.height = Math.max(1, Math.round(r.height * dpr));
  return dpr;
}

/** Riding hours per week for the last 12 weeks. */
function drawWeekly() {
  const c = $('weeklyChart');
  if (!c.offsetParent) return;
  const dpr = fit(c);
  const ctx = c.getContext('2d');
  const W = c.width, H = c.height;
  const weeks = 12;
  const start = startOfWeek(new Date()).getTime() - (weeks - 1) * 7 * 864e5;
  const hours = new Array(weeks).fill(0);
  for (const r of rides) {
    const i = Math.floor((startOfWeek(r.startedAt).getTime() - start) / (7 * 864e5) + 0.5);
    if (i >= 0 && i < weeks) hours[i] += r.duration / 3600;
  }
  const max = Math.max(1, ...hours);
  const pad = { l: 8 * dpr, r: 8 * dpr, t: 18 * dpr, b: 20 * dpr };
  const bw = (W - pad.l - pad.r) / weeks;
  ctx.font = `${10 * dpr}px "Avenir Next", system-ui`;
  ctx.textAlign = 'center';
  hours.forEach((h, i) => {
    const bh = (h / max) * (H - pad.t - pad.b);
    const x = pad.l + i * bw + bw * 0.15;
    ctx.fillStyle = i === weeks - 1 ? css('--accent') : css('--surface-2');
    ctx.fillRect(x, H - pad.b - bh, bw * 0.7, Math.max(bh, h ? 2 * dpr : 0));
    if (h) {
      ctx.fillStyle = css('--text');
      ctx.fillText(h.toFixed(1), x + bw * 0.35, H - pad.b - bh - 4 * dpr);
    }
    const d = new Date(start + i * 7 * 864e5);
    if (i % 2 === (weeks - 1) % 2) {
      ctx.fillStyle = css('--muted');
      ctx.fillText(`${d.getDate()}.${d.getMonth() + 1}.`, x + bw * 0.35, H - 6 * dpr);
    }
  });
  ctx.textAlign = 'left';
  ctx.fillStyle = css('--muted');
  ctx.fillText('Hours per week', pad.l, 12 * dpr);
}

/** Average speed in km/h (over riding time; pauses are not counted). */
function avgSpeed(r) {
  return r.duration > 0 && r.distance > 0 ? (r.distance / r.duration) * 3.6 : 0;
}

// ---------- ride detail ----------
/** The number in plate lettering, its unit in plain letters: the plates have capitals only. */
const unit = (v) => String(v).replace(/ ([a-z/]+)$/i, ' <small>$1</small>');
let current = null;

async function openRide(id) {
  const r = rides.find((x) => x.id === id);
  if (!r) return;
  current = { ride: r, samples: null };
  const d = new Date(r.startedAt);
  $('rideTitle').textContent = r.name;
  $('rideDate').textContent = d.toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const t = tss(r);
  const cells = [
    ['Time', fmtDuration(r.duration)],
    ['Distance', (r.distance / 1000).toFixed(2) + ' km'],
    ['Avg speed', avgSpeed(r) ? avgSpeed(r).toFixed(1) + ' km/h' : '—'],
    ['Max speed', '…'],
    ['Avg power', r.avgPower ? Math.round(r.avgPower) + ' W' : '—'],
    ['Normalized', r.np ? Math.round(r.np) + ' W' : '—'],
    ['Max power', r.maxPower ? r.maxPower + ' W' : '—'],
    ['Work', Math.round(r.work / 1000) + ' kJ'],
    ['Avg HR', r.avgHr ? Math.round(r.avgHr) + ' bpm' : '—'],
    ['Max HR', r.maxHr ? r.maxHr + ' bpm' : '—'],
    ['Cadence', r.avgCadence ? Math.round(r.avgCadence) + ' rpm' : '—'],
    ['Climbing', r.elevationGain != null ? r.elevationGain + ' m' : '—'],
    ['TSS', t ? Math.round(t) : '—'],
    ['IF', r.np && r.ftp ? (r.np / r.ftp).toFixed(2) : '—'],
  ];
  $('rideStats').innerHTML = cells.map(([k, v]) => `<div><span class="muted">${k}</span><b${k === 'Max speed' ? ' id="rideMaxSpeed"' : ''}>${unit(v)}</b></div>`).join('');
  $('rideMsg').textContent = 'Loading ride data…';
  $('rideMsg').hidden = false;
  $('rideReplay').hidden = true;
  $('rideDialog').showModal();
  try {
    current.samples = (await sampleStore.get(id))?.samples || [];
    const vmax = Math.max(0, ...current.samples.map((p) => p.speed || 0));
    $('rideMaxSpeed').innerHTML = unit(vmax ? (vmax * 3.6).toFixed(1) + ' km/h' : '—');
    $('rideReplay').hidden = !canReplay(current.samples);
    $('rideMsg').hidden = !!current.samples.length;
    $('rideMsg').textContent = current.samples.length ? '' : 'Per-second data is not available for this ride.';
  } catch (e) {
    current.samples = [];
    $('rideMaxSpeed').textContent = '—';
    $('rideMsg').textContent = 'Could not load ride data: ' + e.message;
  }
  requestAnimationFrame(drawRideChart);
}

function drawRideChart() {
  const c = $('rideChart');
  const dpr = fit(c);
  const ctx = c.getContext('2d');
  const W = c.width, H = c.height;
  ctx.clearRect(0, 0, W, H);
  const s = current?.samples || [];
  if (s.length < 2) return;
  const pad = { l: 40 * dpr, r: 50 * dpr, t: 10 * dpr, b: 18 * dpr };
  const T = s.at(-1).t || s.length;
  const x = (t) => pad.l + (t / T) * (W - pad.l - pad.r);

  // Elevation backdrop for route rides.
  const eles = s.filter((p) => p.ele != null);
  if (eles.length > 1) {
    const lo = Math.min(...eles.map((p) => p.ele)), hi = Math.max(lo + 20, ...eles.map((p) => p.ele));
    const ye = (e) => H - pad.b - ((e - lo) / (hi - lo)) * (H - pad.t - pad.b) * 0.6;
    ctx.fillStyle = css('--surface-2');
    ctx.beginPath();
    ctx.moveTo(x(eles[0].t), H - pad.b);
    for (const p of eles) ctx.lineTo(x(p.t), ye(p.ele));
    ctx.lineTo(x(eles.at(-1).t), H - pad.b);
    ctx.fill();
  }

  // Power, 10 s smoothed.
  const smooth = s.map((_, i) => {
    let a = 0, n = 0;
    for (let k = Math.max(0, i - 9); k <= i; k++) { a += s[k].power; n++; }
    return a / n;
  });
  const pMax = Math.max(100, ...smooth) * 1.1;
  const yp = (w) => H - pad.b - (w / pMax) * (H - pad.t - pad.b);
  ctx.strokeStyle = css('--accent');
  ctx.lineWidth = 1.5 * dpr;
  ctx.beginPath();
  smooth.forEach((w, i) => (i ? ctx.lineTo(x(s[i].t), yp(w)) : ctx.moveTo(x(s[i].t), yp(w))));
  ctx.stroke();

  // Heart rate.
  const hrs = s.filter((p) => p.hr > 0);
  let hMax = 0, hMin = 0;
  if (hrs.length > 1) {
    hMax = Math.max(...hrs.map((p) => p.hr)) + 5;
    hMin = Math.max(40, Math.min(...hrs.map((p) => p.hr)) - 10);
    const yh = (h) => H - pad.b - ((h - hMin) / (hMax - hMin)) * (H - pad.t - pad.b);
    ctx.strokeStyle = css('--danger');
    ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath();
    hrs.forEach((p, i) => (i ? ctx.lineTo(x(p.t), yh(p.hr)) : ctx.moveTo(x(p.t), yh(p.hr))));
    ctx.stroke();
  }

  ctx.font = `${10 * dpr}px "Avenir Next", system-ui`;
  ctx.fillStyle = css('--accent');
  ctx.textAlign = 'right';
  ctx.fillText(Math.round(pMax) + ' W', pad.l - 4 * dpr, pad.t + 8 * dpr);
  ctx.fillText('0', pad.l - 4 * dpr, H - pad.b);
  if (hMax) {
    ctx.fillStyle = css('--danger');
    ctx.textAlign = 'left';
    ctx.fillText(Math.round(hMax) + ' bpm', W - pad.r + 4 * dpr, pad.t + 8 * dpr);
    ctx.fillText(Math.round(hMin), W - pad.r + 4 * dpr, H - pad.b);
  }
  ctx.fillStyle = css('--muted');
  ctx.textAlign = 'center';
  for (let i = 0; i <= 4; i++) ctx.fillText(fmtDuration((T * i) / 4), x((T * i) / 4), H - 4 * dpr);
}

export function setupRideDialog(banner, onChanged, mapOptions) {
  setupReplay(mapOptions);
  $('rideClose').onclick = () => $('rideDialog').close();
  $('rideReplay').onclick = () => { if (current?.samples) openReplay(current.ride, current.samples); };
  $('rideExport').onclick = () => {
    const { ride, samples } = current || {};
    if (!samples?.length) return banner('No per-second data to export.');
    const xml = buildTcx({ samples, elapsed: ride.duration, dist: ride.distance, work: ride.work, name: ride.name });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.garmin.tcx+xml' }));
    a.download = `ride-${new Date(ride.startedAt).toISOString().slice(0, 16).replace(/[-:T]/g, '')}.tcx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $('rideDelete').onclick = async () => {
    const { ride } = current || {};
    if (!ride || !confirm(`Delete "${ride.name}" from your history?`)) return;
    await rideStore.remove(ride.id);
    await sampleStore.remove(ride.id);
    $('rideDialog').close();
    onChanged();
  };
}
