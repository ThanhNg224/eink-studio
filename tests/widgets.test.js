import test from 'node:test';
import assert from 'node:assert/strict';
import * as W from '../js/widgets.js';
import { encodeLayout } from '../js/protocol.js';
import { batteryLabel, clockText, followPanel, panelLook } from '../js/render.js';

const env = { texts: ['Xin chào'], icon: null };

test('box follows the alignment anchor and the size formulas', () => {
  assert.deepEqual(W.box({ type: 8, size: 32, flags: 4, param: 0, x: 200, y: 10 }, env), { x: 136, y: 10, w: 128, h: 32 });
  assert.deepEqual(W.box({ type: 1, size: 32, flags: 0, param: 0, x: 0, y: 0 }, env), { x: 0, y: 0, w: 238, h: 104 });
});

test('place keeps the box on the panel', () => {
  const widget = W.place({ ...W.create(16), flags: 8 }, 900, -5, env);
  assert.deepEqual(W.box(widget, env), { x: 290, y: 0, w: 110, h: 16 });
});

test('fits rejects widgets larger than the panel', () => {
  assert.equal(W.fits({ ...W.create(18), size: 75 }, env), true);
  assert.equal(W.fits({ ...W.create(18), size: 100 }, env), false);
  assert.equal(W.fits({ ...W.create(34), size: 48 }, env), false);
});

test('a photo template keeps its widgets off the photo', () => {
  for (const t of W.TEMPLATES.filter(t => t.photo)) {
    for (const w of t.widgets) assert.ok(W.box(w, { texts: t.texts, icon: null }).x >= t.photo.x + t.photo.w, `${t.name}: type ${w.type}`);
  }
});

test('every offered line fits its template, shrinking when it must', () => {
  for (const t of W.TEMPLATES.filter(t => t.texts.length === 1)) {
    for (const quote of W.QUOTES) {
      assert.ok(8 * quote.length <= t.room && Buffer.byteLength(quote) <= 47, `${t.name}: ${quote}`);
      const widgets = W.fitTexts(t.widgets, [quote], t.room);
      for (const w of widgets.filter(w => w.type === 8)) assert.ok(W.box(w, { texts: [quote], icon: null }).w <= t.room, `${t.name}: ${quote}`);
      encodeLayout({ ...t, widgets, texts: [quote] });
    }
  }
});

test('templates use no month grid and no lunar calendar', () => {
  const banned = [6, 7, 24, 25, 26, 27, 29, 30, 33, 34];
  for (const t of W.TEMPLATES) assert.ok(!t.widgets.some(w => banned.includes(w.type)), t.name);
});

test('every template fits the panel and encodes', () => {
  for (const t of W.TEMPLATES) {
    for (const widget of t.widgets) {
      const b = W.box(widget, { texts: t.texts, icon: null });
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 400 && b.y + b.h <= 300, `${t.name}: ${W.widgetName(widget.type)}`);
    }
    encodeLayout(t);
  }
});

test('new lines resize template text and leave moved text alone', () => {
  const t = W.TEMPLATES.find(t => t.name === 'Bảng thông tin');
  const long = 'Cố lên, sắp cuối tuần rồi!';
  const { design } = { design: { widgets: structuredClone(t.widgets), texts: ['Chào'] } };
  const shrunk = W.retext({ ...design, widgets: W.fitTexts(t.widgets, design.texts, t.room) }, [long]);
  assert.deepEqual(shrunk.widgets, W.fitTexts(t.widgets, [long], t.room));
  assert.deepEqual(W.retext(shrunk, ['Chào']).widgets, W.fitTexts(t.widgets, ['Chào'], t.room));

  const reminder = W.TEMPLATES.find(t => t.name === 'Lời nhắc');
  assert.doesNotThrow(() => W.retext({ widgets: reminder.widgets, texts: reminder.texts }, ['Một dòng']));

  const moved = design.widgets.map(w => (w.type === 8 ? { ...w, x: w.x - 10 } : w));
  assert.deepEqual(W.retext({ ...design, widgets: moved }, [long]).widgets, moved);
});

test('previews follow the settings and readings of a connected panel', () => {
  const before = { ...panelLook };
  const evening = new Date(2026, 0, 1, 21, 5);
  followPanel({ status: 'connected', battStyle: 1, timeFmt: 1, battery: 3.1, temp: 24 });
  assert.equal(batteryLabel(), '100%');
  assert.equal(clockText(evening), '09:05');
  followPanel({ status: 'disconnected', battStyle: 0, timeFmt: 0, battery: null, temp: null });
  assert.equal(batteryLabel(), '100%');
  followPanel({ status: 'connected', battStyle: 2, timeFmt: 0, battery: 3.1, temp: 24 });
  assert.equal(batteryLabel(), '3.1V');
  assert.equal(clockText(evening), '21:05');
  Object.assign(panelLook, before);
});
