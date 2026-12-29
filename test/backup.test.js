// A backup file may come from anywhere: only clean values get in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanRide, cleanRoute, cleanSettings } from '../js/backup.js';

const good = { id: 'a-1', name: 'Evening', mode: 'route', startedAt: 1, duration: 60, distance: 500, work: 9000, avgPower: 150, maxPower: 200, data: [{ time: 1, t: 1, power: 150, cad: 80, hr: 120, speed: 8, dist: 8, lat: 43, lon: 11, ele: 300 }] };

test('a ride comes back as it was', () => {
  const { ride, samples } = cleanRide(good);
  assert.equal(ride.name, 'Evening'); assert.equal(ride.samples, 1); assert.deepEqual(samples, good.data);
});
test('no text gets in where a number belongs', () => {
  const { ride, samples } = cleanRide({ ...good, maxPower: '<img src=x onerror=alert(1)>', extra: '<b>', data: [{ ...good.data[0], power: '<b>' }, null, 7] });
  assert.equal(ride.maxPower, null); assert.ok(!('extra' in ride)); assert.equal(samples.length, 1); assert.equal(samples[0].power, 0);
});
test('rides with a strange id, mode or without data are left out', () => {
  for (const bad of [{ id: '"><b>' }, { mode: '<b>' }, { data: 'x' }, { duration: null }]) assert.equal(cleanRide({ ...good, ...bad }), null);
});
test('a course needs an id and a text', () => { assert.equal(cleanRoute({ id: 'a' }), null); assert.equal(cleanRoute({ id: '<', text: '' }), null); });
test('settings: only known numbers, and never the key', () => {
  assert.deepEqual(cleanSettings({ ftp: 250, cda: '1', maptilerKey: 'secret', x: 1 }), { ftp: 250 }); assert.deepEqual(cleanSettings(null), {});
});
