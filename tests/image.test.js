import test from 'node:test';
import assert from 'node:assert/strict';
import { place, zoomAt, adjust } from '../js/image-edit.js';

const view = { turns: 0, fit: false, zoom: 1, x: 0, y: 0 };

test('fill covers the frame and never opens a gap; fit keeps the whole picture', () => {
  const fill = place(800, 300, { ...view, x: 999, y: 999 });
  assert.deepEqual(fill.rect, { left: 0, top: 0, width: 800, height: 300 });
  const fit = place(800, 300, { ...view, fit: true, y: -999 });
  assert.deepEqual(fit.rect, { left: 0, top: 0, width: 400, height: 150 });
  assert.deepEqual(place(300, 400, { ...view, turns: 1 }).rect, { left: 0, top: 0, width: 400, height: 300 });
});

test('zoomAt keeps the anchor point still', () => {
  const next = zoomAt(view, 2, 100, 50);
  assert.deepEqual([next.x, next.y], [-100, -50]);
});

test('black/white mode removes colour before brightness', () => {
  const data = adjust(new Uint8ClampedArray([255, 0, 0, 255]), { gray: true, brightness: 10 });
  assert.deepEqual([...data], [86, 86, 86, 255]);
});
