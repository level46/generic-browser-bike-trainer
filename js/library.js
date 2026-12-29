// Local storage in IndexedDB: saved routes and rides.
//
// routes: { id, name, total, gain, addedAt, text, summary }
// rides:  { id, startedAt, name, mode, routeId, duration, distance, work, avgPower, maxPower, np,
//           avgHr, maxHr, avgCadence, elevationGain, samples (count) }
// rideSamples: { id, samples: [...] }  (kept apart so listing the history stays fast)

import { DB_NAME } from './scope.js';
let dbPromise = null;

function db() {
  return (dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('routes')) d.createObjectStore('routes', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('rides')) d.createObjectStore('rides', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('rideSamples')) d.createObjectStore('rideSamples', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  }));
}

async function run(storeName, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(storeName, mode);
    const req = fn(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}

function makeStore(name, sortKey) {
  return {
    async list() {
      const all = (await run(name, 'readonly', (s) => s.getAll())) || [];
      return all.sort((a, b) => b[sortKey] - a[sortKey]);
    },
    get: (id) => run(name, 'readonly', (s) => s.get(id)),
    put: (rec) => run(name, 'readwrite', (s) => s.put(rec)),
    remove: (id) => run(name, 'readwrite', (s) => s.delete(id)),
  };
}

export const library = makeStore('routes', 'addedAt');
export const rideStore = makeStore('rides', 'startedAt');
export const sampleStore = makeStore('rideSamples', 'id');
