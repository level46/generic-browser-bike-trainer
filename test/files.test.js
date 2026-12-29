// The files fit together: versions, the offline list, and nothing left that needs a server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url), read = (p) => readFileSync(new URL(p, root), 'utf8');
const js = readdirSync(new URL('js/', root)).filter((f) => f.endsWith('.js')), sw = read('sw.js');

test('the offline copy carries the version of the app', () => assert.equal(sw.match(/CACHE = 'gbbt-(v\d+)'/)[1], read('js/app.js').match(/APP_VERSION = '(v\d+)'/)[1]));
test('the offline copy lists every module, and only files that exist', () => {
  for (const f of js) assert.ok(sw.includes(`'./js/${f}'`), f);
  for (const [, f] of sw.matchAll(/'\.\/([\w./-]+\.\w+)'/g)) assert.ok(existsSync(new URL(f, root)), f);
});
test('every address is relative, so the app runs in any folder', () => {
  assert.doesNotMatch(read('ride.html'), /(src|href)="\//);
  const m = JSON.parse(read('manifest.webmanifest'));
  for (const u of [m.id, m.start_url, m.scope, m.share_target.action, ...m.file_handlers.map((h) => h.action), ...m.icons.map((i) => i.src)]) assert.ok(!u.startsWith('/'), u);
  for (const f of js) assert.doesNotMatch(read(`js/${f}`), /(fetch|import)\(['"`]\//, f);
});
test('every element the code asks for is on the page', () => {
  const ids = new Set([...read('ride.html').matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const f of ['app.js', 'history.js', 'replay.js']) { const s = read(`js/${f}`); for (const [, id] of s.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(ids.has(id) || s.includes(`id="${id}"`), `${f}: ${id}`); }
});

test('the page about the app leads to the app, and all it links to is there', () => {
  const page = read('index.html');
  const own = [...page.matchAll(/(?:href|src)="([^"#]+)"/g)].map((m) => m[1]).concat([...page.matchAll(/srcset="([^"]+)"/g)].flatMap((m) => m[1].split(',').map((s) => s.trim().split(' ')[0]))).filter((u) => !/^https?:/.test(u));
  assert.ok(own.includes('ride.html'));
  for (const f of own) assert.ok(existsSync(new URL(f, root)), f);
  assert.equal(JSON.parse(read('manifest.webmanifest')).start_url, 'ride.html');
  // A browser reads the id from the root of the address, not from this folder: './' would be the same app as any other one there.
  assert.match(JSON.parse(read('manifest.webmanifest')).id, /^generic-browser-bike-trainer\//);
});
