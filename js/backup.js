// A copy of everything in one file: courses, rides with every second, and the rider's settings.
//
// One JSON object a line, so that years of rides never have to fit into one text:
//   { kind: 'trainer-backup', v: 1, savedAt }   { kind: 'settings', … }   { kind: 'route', … }   { kind: 'ride', …, data: [samples] }
// Loading only adds what is missing. A file may come from anywhere, so nothing is taken over unseen:
// numbers must be numbers, texts are cut to a length, unknown fields are dropped.

import { PREFIX } from './scope.js';
import { library, rideStore, sampleStore } from './library.js';
import { parseGpx, summarizeRoute } from './gpx.js';

const KIND = 'trainer-backup';
const SETTINGS = ['ftp', 'riderKg', 'bikeKg', 'cda', 'crr', 'maxGrade', 'minGrade']; // the MapTiler key stays out: files get passed on
const RIDE = ['startedAt', 'duration', 'distance', 'work', 'avgPower', 'maxPower', 'np', 'avgHr', 'maxHr', 'avgCadence', 'elevationGain', 'ftp', 'samples'];
const SAMPLE = ['time', 't', 'power', 'cad', 'hr', 'speed', 'dist', 'lat', 'lon', 'ele'];
const MODES = ['route', 'erg', 'free'];

const readSettings = () => { try { return JSON.parse(localStorage.getItem(PREFIX + 'settings')); } catch { return null; } };
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, num(o[k])]));
const okId = (v) => typeof v === 'string' && /^[\w-]{1,64}$/.test(v);

/** Ask the browser not to throw the data away when space runs short. */
export function keepForGood() { navigator.storage?.persist?.().catch(() => {}); }

export function cleanSettings(o) {
  return Object.fromEntries(SETTINGS.filter((k) => num(o?.[k]) != null).map((k) => [k, o[k]]));
}

export function cleanRoute(o) {
  if (!okId(o.id) || typeof o.text !== 'string') return null;
  const r = parseGpx(o.text); // throws when it is no route
  return { id: o.id, name: text(o.name, 200) || r.name, total: r.total, gain: r.gain, addedAt: num(o.addedAt) ?? Date.now(), text: o.text, summary: summarizeRoute(r) };
}

export function cleanRide(o) {
  if (!okId(o.id) || !MODES.includes(o.mode) || !Array.isArray(o.data)) return null;
  const ride = { id: o.id, name: text(o.name, 200) || 'Ride', mode: o.mode, routeId: okId(o.routeId) ? o.routeId : null, ...pick(o, RIDE) };
  if (ride.startedAt == null || ride.duration == null || ride.distance == null || ride.work == null) return null;
  const samples = [];
  for (const p of o.data) {
    if (!p || num(p.t) == null || num(p.time) == null) continue;
    const s = {};
    for (const k of SAMPLE) if (num(p[k]) != null) s[k] = p[k];
    for (const k of ['power', 'cad', 'hr', 'speed', 'dist']) s[k] ??= 0;
    samples.push(s);
  }
  ride.samples = samples.length;
  return { ride, samples };
}

export async function saveBackup() {
  const lines = [], add = (o) => lines.push(JSON.stringify(o) + '\n');
  add({ kind: KIND, v: 1, savedAt: Date.now() });
  add({ kind: 'settings', ...cleanSettings(readSettings()) });
  const [routes, rides] = await Promise.all([library.list(), rideStore.list()]);
  for (const { id, name, addedAt, text: gpx } of routes) add({ kind: 'route', id, name, addedAt, text: gpx });
  for (const r of rides) add({ kind: 'ride', ...r, data: (await sampleStore.get(r.id))?.samples || [] });
  return { blob: new Blob(lines, { type: 'application/x-ndjson' }), rides: rides.length, routes: routes.length };
}

async function* linesOf(file) {
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const parts = (rest + value).split('\n');
    rest = parts.pop();
    yield* parts;
  }
  if (rest) yield rest;
}

/** Adds what the file has and this browser has not. Settings are taken only where none were saved yet. */
export async function loadBackup(file) {
  const out = { rides: 0, routes: 0, skipped: 0, settings: {} };
  let first = true;
  for await (const line of linesOf(file)) {
    if (!line.trim()) continue;
    let o = null;
    try { o = JSON.parse(line); } catch { /* counted below */ }
    if (first) {
      if (o?.kind !== KIND) throw new Error('this is not a backup of this app.');
      if (o.v !== 1) throw new Error('it comes from a newer version of this app.');
      first = false;
      continue;
    }
    try {
      if (o?.kind === 'settings') {
        if (!readSettings()) { out.settings = cleanSettings(o); localStorage.setItem(PREFIX + 'settings', JSON.stringify(out.settings)); }
      } else if (o?.kind === 'route') {
        const r = cleanRoute(o);
        if (!r) out.skipped++;
        else if (!(await library.get(r.id))) { await library.put(r); out.routes++; }
      } else if (o?.kind === 'ride') {
        const r = cleanRide(o);
        if (!r) out.skipped++;
        else if (!(await rideStore.get(r.ride.id))) { await sampleStore.put({ id: r.ride.id, samples: r.samples }); await rideStore.put(r.ride); out.rides++; }
      } else out.skipped++;
    } catch (e) {
      if (e?.name === 'QuotaExceededError') throw new Error('this browser has no more space.');
      out.skipped++;
    }
  }
  if (first) throw new Error('the file is empty.');
  return out;
}
