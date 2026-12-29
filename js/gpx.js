// GPX parsing and route geometry (resampled every 10 m with smoothed elevation).

const EARTH_R = 6371000;
const STEP = 10; // metres between resampled points
const SMOOTH_RADIUS = 4; // ± points for elevation smoothing (≈ ±40 m)
const MAX_GRADE = 25;

function haversine(a, b) {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('This is not a valid GPX file.');
  let nodes = [...doc.getElementsByTagNameNS('*', 'trkpt')];
  if (nodes.length < 2) nodes = [...doc.getElementsByTagNameNS('*', 'rtept')];
  if (nodes.length < 2) throw new Error('The GPX file contains no track points.');

  const name = doc.getElementsByTagNameNS('*', 'name')[0]?.textContent?.trim() || 'Route';
  const raw = [];
  let d = 0;
  for (const n of nodes) {
    const lat = parseFloat(n.getAttribute('lat'));
    const lon = parseFloat(n.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eleNode = n.getElementsByTagNameNS('*', 'ele')[0];
    const ele = eleNode ? parseFloat(eleNode.textContent) : NaN;
    const p = { lat, lon, ele, d };
    if (raw.length) {
      const step = haversine(raw[raw.length - 1], p);
      if (step < 0.5) continue; // drop duplicate points
      d += step;
      p.d = d;
    }
    raw.push(p);
  }
  if (raw.length < 2 || d < 50) throw new Error('The route is too short.');

  let last = raw.find((p) => Number.isFinite(p.ele))?.ele ?? 0;
  for (const p of raw) {
    if (Number.isFinite(p.ele)) last = p.ele;
    else p.ele = last;
  }
  return new Route(name, raw);
}

/**
 * Small, storable summary of a route for the Courses gallery: a simplified outline,
 * an elevation profile, and a few stats. Computed once and kept with the saved route.
 */
export function summarizeRoute(route) {
  const n = route.lat.length;
  // Outline: ~80 points, projected to a flat plane (x scaled by cos(lat)), normalized to 0..1.
  const k = Math.cos((route.lat[0] * Math.PI) / 180);
  const step = Math.max(1, Math.floor(n / 80));
  const raw = [];
  for (let i = 0; i < n; i += step) raw.push([route.lon[i] * k, route.lat[i]]);
  raw.push([route.lon[n - 1] * k, route.lat[n - 1]]);
  const xs = raw.map((p) => p[0]), ys = raw.map((p) => p[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY) || 1e-9;
  const track = raw.map(([x, y]) => [+((x - minX) / span).toFixed(4), +(1 - (y - minY) / span).toFixed(4)]);
  const aspect = (Math.max(...xs) - minX) / ((Math.max(...ys) - minY) || 1e-9);

  // Elevation profile: 48 samples along the route.
  const profile = [];
  for (let i = 0; i < 48; i++) profile.push(Math.round(route.eleAt((i / 47) * route.total)));

  // Steepest 200 m stretch (smoother than the raw 10 m grades).
  let maxGrade = 0;
  for (let d = 0; d + 200 <= route.total; d += 50) maxGrade = Math.max(maxGrade, route.avgGrade(d, 200));

  // Difficulty from climbing per km.
  const perKm = route.gain / (route.total / 1000);
  const difficulty = perKm < 5 ? 'flat' : perKm < 12 ? 'rolling' : perKm < 20 ? 'hilly' : 'mountain';

  return { track, aspect: +aspect.toFixed(3), profile, maxGrade: +maxGrade.toFixed(1), difficulty, minEle: Math.round(route.minEle), maxEle: Math.round(route.maxEle) };
}

export class Route {
  constructor(name, raw) {
    this.name = name;
    this.total = raw[raw.length - 1].d;
    const n = Math.ceil(this.total / STEP) + 1;
    this.x = new Float64Array(n);
    this.lat = new Float64Array(n);
    this.lon = new Float64Array(n);
    const ele = new Float64Array(n);

    let j = 0;
    for (let i = 0; i < n; i++) {
      const x = Math.min(i * STEP, this.total);
      while (j < raw.length - 2 && raw[j + 1].d < x) j++;
      const a = raw[j], b = raw[j + 1];
      const t = Math.min(1, Math.max(0, (x - a.d) / (b.d - a.d || 1)));
      this.x[i] = x;
      this.lat[i] = a.lat + (b.lat - a.lat) * t;
      this.lon[i] = a.lon + (b.lon - a.lon) * t;
      ele[i] = a.ele + (b.ele - a.ele) * t;
    }

    // Moving-average smoothing removes GPS elevation noise that would feel like bumps.
    this.ele = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let sum = 0, cnt = 0;
      for (let k = Math.max(0, i - SMOOTH_RADIUS); k <= Math.min(n - 1, i + SMOOTH_RADIUS); k++) { sum += ele[k]; cnt++; }
      this.ele[i] = sum / cnt;
    }

    this.grade = new Float64Array(n);
    let gain = 0;
    for (let i = 0; i < n - 1; i++) {
      const dx = this.x[i + 1] - this.x[i];
      const de = this.ele[i + 1] - this.ele[i];
      this.grade[i] = dx > 1 ? Math.max(-MAX_GRADE, Math.min(MAX_GRADE, (de / dx) * 100)) : (this.grade[i - 1] ?? 0);
      if (de > 0) gain += de;
    }
    this.grade[n - 1] = this.grade[n - 2] ?? 0;
    this.gain = gain;
    this.minEle = Math.min(...this.ele);
    this.maxEle = Math.max(...this.ele);
  }

  #index(d) {
    return Math.max(0, Math.min(this.x.length - 1, Math.floor(d / STEP)));
  }

  #lerp(arr, d) {
    d = Math.max(0, Math.min(this.total, d));
    const i = Math.min(this.x.length - 2, this.#index(d));
    const span = this.x[i + 1] - this.x[i] || 1;
    const t = (d - this.x[i]) / span;
    return arr[i] + (arr[i + 1] - arr[i]) * t;
  }

  gradeAt(d) { return this.grade[this.#index(d)]; }
  eleAt(d) { return this.#lerp(this.ele, d); }
  posAt(d) { return { lat: this.#lerp(this.lat, d), lon: this.#lerp(this.lon, d) }; }

  /** Average grade over the next `len` metres. */
  avgGrade(d, len) {
    const end = Math.min(this.total, d + len);
    if (end - d < 1) return 0;
    return ((this.eleAt(end) - this.eleAt(d)) / (end - d)) * 100;
  }

  /** Climbing left from `d` to the finish. */
  gainFrom(d) {
    let g = 0;
    for (let i = this.#index(d); i < this.x.length - 1; i++) g += Math.max(0, this.ele[i + 1] - this.ele[i]);
    return g;
  }
}
