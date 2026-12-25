import test from 'node:test';
import assert from 'node:assert/strict';
import { store, validateEntry } from '../js/store.js';

const data = new Map();
let failOn = null;
globalThis.localStorage = {
  get length() { return data.size; },
  key: i => [...data.keys()][i],
  getItem: k => data.get(k) ?? null,
  setItem: (k, v) => { if (k === failOn) throw new Error('quota'); data.set(k, v); },
  removeItem: k => data.delete(k),
};
// Signature + IHDR is all the validator reads.
function png(width, height) {
  const head = Buffer.alloc(33);
  head.write('\x89PNG\r\n\x1a\n', 0, 'latin1');
  head.writeUInt32BE(13, 8);
  head.write('IHDR', 12);
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return `data:image/png;base64,${head.toString('base64')}`;
}
const PNG = png(400, 300);
const backup = entries => ({ app: 'eink-studio', version: 1, data: entries });

test('accepts what the app saves, including links typed into text', () => {
  assert.ok(validateEntry('note', 'https://example.com'));
  assert.ok(validateEntry('todos', [{ id: 'a', text: 'http://x', done: false }]));
  assert.ok(validateEntry('design.0', { frame: 1, widgets: [{ type: 1, size: 32, flags: 0, param: 0, x: 0, y: 0 }], texts: ['a'], bg: PNG, icon: { url: png(8, 8), w: 8, h: 8 } }));
  assert.ok(validateEntry('weather.place', { name: 'Hà Nội', lat: 21, lon: 105.8 }));
});

test('rejects remote pictures, bad shapes, unknown keys and background slots', () => {
  const url = 'https://evil.example/x.png';
  for (const [k, v] of [['thumb.ab.0', url], ['design.0', { widgets: [], bg: url }], ['design.0', { widgets: [], icon: { url, w: 1, h: 1 } }],
    ['todos', {}], ['thumb.ab.0', 'data:image/png;base64,AAAA'], ['design.0', { widgets: [], bg: png(8, 8) }],
    ['design.0', { widgets: [{ type: 999, x: 0, y: 0 }] }], ['design.0', { widgets: [{ type: 1, x: -10, y: 999 }] }],
    ['design.0', { widgets: [], icon: { url: png(8, 8), w: 9, h: 8 } }],
    ['design.0', { widgets: [{ type: 1, x: 0, y: 0 }] }], ['todos', [{ id: 'a"]', text: 'x' }]], ['todos', [{ text: 'x' }]], ['todos', [{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }]], ['todos', [{ id: 'a', text: 'x', done: 'false' }]], ['timetable', { cells: null }], ['imageSlot', 5], ['other', 1]]) assert.ok(!validateEntry(k, v), k);
});

test('import is all or nothing', () => {
  data.clear();
  store.set('note', 'cũ');
  assert.throws(() => store.importAll(backup({ note: 'mới', todos: {} })), /bị hỏng/);
  assert.equal(store.get('note'), 'cũ');
  failOn = 'eink.todos';
  assert.throws(() => store.importAll(backup({ note: 'mới', todos: [] })), /đầy/);
  failOn = null;
  assert.equal(store.get('note'), 'cũ');
});
