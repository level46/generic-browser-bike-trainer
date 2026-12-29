// Courses gallery: thumbnail cards for the saved GPX routes.

import { parseGpx, summarizeRoute } from './gpx.js';
import { library, rideStore } from './library.js';

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

function gradeColor(g) {
  if (g < -2) return '#4aa3ff';
  if (g < 3) return '#3dd6a0';
  if (g < 6) return '#e8d34a';
  if (g < 9) return '#ff9a3d';
  if (g < 12) return '#ff5d5d';
  return '#b44bff';
}

const DIFFICULTY = { flat: 'Flat', rolling: 'Rolling', hilly: 'Hilly', mountain: 'Mountain' };

/** Make sure a saved route has its gallery summary (those from a backup don't). */
export async function ensureSummary(rec) {
  if (rec.summary) return rec.summary;
  try {
    rec.summary = summarizeRoute(parseGpx(rec.text));
    await library.put({ ...rec });
  } catch {
    rec.summary = null;
  }
  return rec.summary;
}

/** SVG thumbnail: route outline on top, elevation profile (coloured by grade) below. */
export function courseThumbSvg(rec, { w = 160, h = 120 } = {}) {
  const s = rec.summary;
  if (!s) return `<svg viewBox="0 0 ${w} ${h}" class="thumb" aria-hidden="true"><rect width="${w}" height="${h}" fill="var(--surface-2)"/></svg>`;
  const pad = Math.round(w * 0.08);
  const mapH = Math.round(h * 0.64);
  const profTop = mapH + 2, profBottom = h;

  // Outline, fitted into the map area and centred.
  const xr = Math.max(...s.track.map((p) => p[0])) || 1e-6;
  const yr = Math.max(...s.track.map((p) => p[1])) || 1e-6;
  const scale = Math.min((w - 2 * pad) / xr, (mapH - 2 * pad) / yr);
  const ox = (w - xr * scale) / 2, oy = (mapH - yr * scale) / 2;
  const pts = s.track.map(([x, y]) => [(ox + x * scale).toFixed(1), (oy + y * scale).toFixed(1)]);
  const d = 'M' + pts.map((p) => p.join(' ')).join('L');
  const [sx, sy] = pts[0], [fx, fy] = pts.at(-1);

  // Profile, one coloured slice per sample gap.
  const lo = s.minEle, hi = Math.max(s.maxEle, lo + 20);
  const n = s.profile.length;
  const px = (i) => ((i / (n - 1)) * w).toFixed(1);
  const py = (e) => (profBottom - ((e - lo) / (hi - lo)) * (profBottom - profTop - 4)).toFixed(1);
  const segLen = rec.total / (n - 1);
  let slices = '';
  for (let i = 0; i < n - 1; i++) {
    const g = ((s.profile[i + 1] - s.profile[i]) / segLen) * 100;
    slices += `<path d="M${px(i)} ${profBottom}L${px(i)} ${py(s.profile[i])}L${px(i + 1)} ${py(s.profile[i + 1])}L${px(i + 1)} ${profBottom}Z" fill="${gradeColor(g)}"/>`;
  }

  return `<svg viewBox="0 0 ${w} ${h}" class="thumb" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
    <rect width="${w}" height="${h}" fill="var(--thumb-bg)"/>
    <path d="${d}" fill="none" stroke="var(--thumb-casing)" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="${d}" fill="none" stroke="#fff" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${fx}" cy="${fy}" r="3.6" fill="#e5316b" stroke="#fff" stroke-width="1.4"/>
    <circle cx="${sx}" cy="${sy}" r="3.6" fill="#ffd23a" stroke="#10182e" stroke-width="1.4"/>
    <g opacity=".9">${slices}</g>
  </svg>`;
}

function fmtDate(ms) {
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** Ride count and last ride per route, from the history. */
async function rideStatsByRoute() {
  const stats = new Map();
  for (const r of await rideStore.list().catch(() => [])) {
    if (!r.routeId) continue;
    const s = stats.get(r.routeId) || { count: 0, last: 0 };
    s.count++;
    s.last = Math.max(s.last, r.startedAt);
    stats.set(r.routeId, s);
  }
  return stats;
}

const SORTS = {
  recent: (a, b) => b.addedAt - a.addedAt,
  ridden: (a, b) => (b._last || 0) - (a._last || 0) || b.addedAt - a.addedAt,
  name: (a, b) => a.name.localeCompare(b.name),
  distance: (a, b) => a.total - b.total,
  climbing: (a, b) => b.gain - a.gain,
};

/**
 * Render course cards into `grid`.
 * opts: { routes, currentId, query, sort, onSelect(rec), onRename(rec), onDelete(rec) }
 */
let renderSeq = 0;
export async function renderCourses(grid, { routes, currentId, query = '', sort = 'recent', onSelect, onRename, onDelete }) {
  // Typing quickly starts several renders; only the latest one may write the grid.
  const seq = ++renderSeq;
  const stats = await rideStatsByRoute();
  for (const r of routes) await ensureSummary(r);
  if (seq !== renderSeq) return;

  const q = query.trim().toLowerCase();
  const list = routes
    .map((r) => Object.assign(r, { _count: stats.get(r.id)?.count || 0, _last: stats.get(r.id)?.last || 0 }))
    .filter((r) => !q || r.name.toLowerCase().includes(q))
    .sort(SORTS[sort] || SORTS.recent);

  if (!routes.length) {
    grid.innerHTML = `<div class="courses-empty">
      <p><b>No courses yet.</b></p>
      <p class="muted small">Import GPX files exported from Komoot, Strava, Garmin Connect or RideWithGPS — or drag &amp; drop them onto the page.</p>
    </div>`;
    return;
  }
  if (!list.length) {
    grid.innerHTML = `<div class="courses-empty"><p class="muted">No course matches “${esc(query)}”.</p></div>`;
    return;
  }

  grid.innerHTML = list.map((r) => {
    const s = r.summary;
    const ridden = r._count ? `Ridden ${r._count}× · last ${fmtDate(r._last)}` : 'Not ridden yet';
    return `<article class="course-card${r.id === currentId ? ' current' : ''}" data-id="${esc(r.id)}">
      <button type="button" class="course-open" aria-label="Ride ${esc(r.name)}">
        <div class="course-thumb">
          ${courseThumbSvg(r)}
          ${s ? `<span class="diff ${s.difficulty}">${DIFFICULTY[s.difficulty]}</span>` : ''}
          ${r.id === currentId ? '<span class="sel">Selected</span>' : ''}
        </div>
        <div class="course-body">
          <h3>${esc(r.name)}</h3>
          <div class="course-stats">
            <span><b>${(r.total / 1000).toFixed(1)}</b> km</span>
            <span><b>↑${Math.round(r.gain)}</b> m</span>
            ${s ? `<span>max <b>${s.maxGrade}</b>%</span>` : ''}
          </div>
          <div class="course-meta">${ridden}</div>
        </div>
      </button>
      <button type="button" class="course-ren" aria-label="Rename ${esc(r.name)}" title="Rename course">✎</button>
      <button type="button" class="course-del" aria-label="Delete ${esc(r.name)}" title="Delete course">🗑</button>
    </article>`;
  }).join('');

  grid.querySelectorAll('.course-card').forEach((card) => {
    const rec = routes.find((r) => r.id === card.dataset.id);
    card.querySelector('.course-open').onclick = () => onSelect(rec);
    card.querySelector('.course-ren').onclick = (e) => { e.stopPropagation(); onRename(rec); };
    card.querySelector('.course-del').onclick = (e) => { e.stopPropagation(); onDelete(rec); };
  });
}

/** Compact "current course" button content for the route screen. */
export function courseButtonHtml(rec) {
  if (!rec) {
    return `<span class="cb-thumb cb-empty">＋</span>
      <span class="cb-text"><b>Choose a course</b><small>Import GPX or pick a saved course</small></span>
      <span class="cb-go">Courses ›</span>`;
  }
  const s = rec.summary;
  return `<span class="cb-thumb">${courseThumbSvg(rec, { w: 96, h: 72 })}</span>
    <span class="cb-text"><b>${esc(rec.name)}</b>
      <small>${(rec.total / 1000).toFixed(1)} km · ↑${Math.round(rec.gain)} m${s ? ` · max ${s.maxGrade}% · ${DIFFICULTY[s.difficulty]}` : ''}</small></span>
    <span class="cb-go">Courses ›</span>`;
}
