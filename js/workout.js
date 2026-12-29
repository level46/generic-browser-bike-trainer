// Workouts: a small text format plus Zwift .zwo import.
// A segment is { dur (s), from, to, unit: 'pct' | 'w' | 'free' }; pct values are fractions of FTP.

export const PRESETS = [
  { name: 'Endurance 45 min', text: '5m 45%-65%\n35m 68%\n5m 65%-45%' },
  { name: 'Sweet spot 3×10', text: '10m 45%-75%\n3x(10m 90%, 4m 55%)\n8m 60%-40%' },
  { name: 'Threshold 2×20', text: '12m 45%-80%\n2x(20m 98%, 5m 55%)\n8m 60%-40%' },
  { name: 'VO2max 5×3', text: '12m 45%-75%\n3x(1m 100%, 1m 50%)\n2m 50%\n5x(3m 118%, 3m 50%)\n8m 60%-40%' },
  { name: 'Over-unders 3×9', text: '12m 45%-75%\n3x(3x(2m 95%, 1m 108%), 5m 55%)\n8m 60%-40%' },
  { name: 'Recovery 30 min', text: '30m 50%' },
];

function parseDuration(s) {
  const m = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m(?!s))?(?:(\d+(?:\.\d+)?)s)?$/i.exec(s);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Math.round((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0));
}

function parsePower(s, fallbackUnit) {
  const m = /^(\d+(?:\.\d+)?)\s*(%|w)?$/i.exec(s);
  if (!m) return null;
  const unit = m[2] ? (m[2] === '%' ? 'pct' : 'w') : fallbackUnit;
  if (!unit) return null;
  return { v: unit === 'pct' ? +m[1] / 100 : +m[1], unit };
}

function parseStep(src) {
  const parts = src.trim().split(/\s+/);
  if (parts.length < 2) throw new Error(`"${src.trim()}" needs a duration and a target`);
  const dur = parseDuration(parts[0]);
  if (!dur) throw new Error(`"${parts[0]}" is not a duration (try 10m, 30s, 1h, 2m30s)`);
  const target = parts.slice(1).join('');
  if (/^free$/i.test(target)) return { dur, from: 0, to: 0, unit: 'free' };
  const [a, b] = target.split('-');
  const from = parsePower(a);
  if (!from) throw new Error(`"${target}" is not a target (try 75%, 250W, 50%-75%)`);
  const to = b ? parsePower(b, from.unit) : from;
  if (!to || to.unit !== from.unit) throw new Error(`"${target}": use the same unit on both ends of a ramp`);
  return { dur, from: from.v, to: to.v, unit: from.unit };
}

// Split on top-level commas only, so nested repeats work: 3x(3x(2m 95%, 1m 108%), 5m 55%)
function splitTopLevel(s) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function parseItem(src) {
  const s = src.trim();
  const rep = /^(\d+)\s*[x×]\s*\((.*)\)$/i.exec(s);
  if (rep) {
    const inner = splitTopLevel(rep[2]).flatMap(parseItem);
    const out = [];
    for (let i = 0; i < +rep[1]; i++) out.push(...inner.map((x) => ({ ...x })));
    return out;
  }
  return [parseStep(s)];
}

export function parseWorkoutText(text, name = 'Custom workout') {
  const segments = [];
  text.split('\n').forEach((line, i) => {
    const s = line.replace(/#.*/, '').trim();
    if (!s) return;
    try { segments.push(...parseItem(s)); } catch (e) { throw new Error(`Line ${i + 1}: ${e.message}`); }
  });
  if (!segments.length) throw new Error('The workout has no steps.');
  return { name, segments };
}

export function parseZwo(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('This is not a valid .zwo file.');
  const root = doc.getElementsByTagName('workout')[0];
  if (!root) throw new Error('No <workout> element found.');
  const num = (el, a, d = 0) => (el.hasAttribute(a) ? parseFloat(el.getAttribute(a)) : d);
  const segments = [];
  for (const el of root.children) {
    const tag = el.tagName.toLowerCase();
    const dur = Math.round(num(el, 'Duration'));
    if (tag === 'warmup' || tag === 'cooldown' || tag === 'ramp') {
      segments.push({ dur, from: num(el, 'PowerLow'), to: num(el, 'PowerHigh'), unit: 'pct' });
    } else if (tag === 'steadystate') {
      const p = el.hasAttribute('Power') ? num(el, 'Power') : (num(el, 'PowerLow') + num(el, 'PowerHigh')) / 2;
      segments.push({ dur, from: p, to: p, unit: 'pct' });
    } else if (tag === 'intervalst') {
      const on = el.hasAttribute('OnPower') ? num(el, 'OnPower') : num(el, 'PowerOnHigh', num(el, 'PowerOnLow'));
      const off = el.hasAttribute('OffPower') ? num(el, 'OffPower') : num(el, 'PowerOffLow', num(el, 'PowerOffHigh'));
      for (let i = 0; i < num(el, 'Repeat', 1); i++) {
        segments.push({ dur: Math.round(num(el, 'OnDuration')), from: on, to: on, unit: 'pct' });
        segments.push({ dur: Math.round(num(el, 'OffDuration')), from: off, to: off, unit: 'pct' });
      }
    } else if (tag === 'freeride' || tag === 'maxeffort') {
      segments.push({ dur, from: 0, to: 0, unit: 'free' });
    }
  }
  const valid = segments.filter((s) => s.dur > 0);
  if (!valid.length) throw new Error('The .zwo file has no usable steps.');
  const name = doc.getElementsByTagName('name')[0]?.textContent?.trim() || 'Imported workout';
  return { name, segments: valid };
}

function fmtDur(s) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? h + 'h' : '') + (m ? m + 'm' : '') + (sec || (!h && !m) ? sec + 's' : '');
}

export function workoutToText(w) {
  return w.segments.map((s) => {
    if (s.unit === 'free') return `${fmtDur(s.dur)} free`;
    const f = (v) => (s.unit === 'pct' ? Math.round(v * 100) + '%' : Math.round(v) + 'W');
    return `${fmtDur(s.dur)} ${f(s.from)}${s.to !== s.from ? '-' + f(s.to) : ''}`;
  }).join('\n');
}

export function workoutDuration(w) {
  return w.segments.reduce((a, s) => a + s.dur, 0);
}

export function segmentWatts(seg, frac, ftp) {
  if (seg.unit === 'free') return null;
  const v = seg.from + (seg.to - seg.from) * frac;
  return seg.unit === 'pct' ? v * ftp : v;
}

/** Target at elapsed time `t`: { index, seg, watts, remaining, next } or null when finished. */
export function targetAt(w, t, ftp) {
  let start = 0;
  for (let i = 0; i < w.segments.length; i++) {
    const seg = w.segments[i];
    if (t < start + seg.dur) {
      const frac = (t - start) / seg.dur;
      return {
        index: i,
        seg,
        watts: segmentWatts(seg, frac, ftp),
        remaining: start + seg.dur - t,
        next: w.segments[i + 1] ?? null,
      };
    }
    start += seg.dur;
  }
  return null;
}
