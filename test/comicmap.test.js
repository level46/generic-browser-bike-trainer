// The drawn map (js/comicmap.js): MapLibre refuses a layer whose id is taken, and with it the whole map.
import test from 'node:test';
import assert from 'node:assert/strict';

// what scope.js asks the browser for
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null, setItem() {}, removeItem() {} }, configurable: true });
const { LOOKS, PAINT, drawnLayers, drawnNames, inkLayer, readLook } = await import('../js/comicmap.js');

test('every drawn look has its own paint, and no layer id is used twice', () => {
  for (const look of Object.keys(LOOKS).filter((l) => l !== 'real')) {
    assert.ok(PAINT[look].sky && PAINT[look].houses.length === 3);
    const all = [...drawnLayers(look, 'v', 's'), inkLayer(look), ...drawnNames('v')], ids = all.map((l) => l.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.every((id) => id.startsWith('drawn-'))); // how map3d.js finds them again
    assert.ok(!JSON.stringify(all).includes('null'), 'a colour or width is missing');
  }
});
test('without a stored choice the look is the comic', () => assert.equal(readLook(), 'comic'));
