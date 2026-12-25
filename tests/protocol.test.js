// Expected bytes come from docs/protocol.md §9 (produced by the vendor page's own encoders).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../js/protocol.js';

const UTC = 1798164000 * 1000;
const enc = s => new TextEncoder().encode(s);

test('time sync matches the vendor bytes', () => {
  assert.equal(P.hex(P.timePacket(UTC, 420, 1)), '20 6b 2d ce 2a 07 01');
  assert.equal(P.hex(P.timePacket(UTC, 420, 22)), '20 6b 2d ce 2a 07 16');
  assert.equal(P.hex(P.timePacket(UTC, -300, 5)), '20 6b 2d ce 2a fb 05');
});

test('half-hour zones keep the minutes in the timestamp', () => {
  const b = P.timePacket(UTC, 330, 1);
  const ts = new DataView(b.buffer).getUint32(1);
  assert.equal(ts + 5 * 3600, 1798164000 + 10 + 330 * 60);
});

function pixels(rows) {
  const colour = { K: [0, 0, 0], W: [255, 255, 255], R: [255, 0, 0] };
  return Uint8ClampedArray.from(rows.join('').split('').flatMap(c => [...colour[c], 255]));
}

test('plane packing and image packet flags', () => {
  const { bw, red } = P.packPlanes(pixels(['KRWWWWWWKKKKRRRR', 'RRRRRRRRWWWWWWWK']), 16, 2);
  assert.equal(P.hex(bw), '3f 00 00 fe');
  assert.equal(P.hex(red), 'bf f0 00 ff');
  assert.deepEqual([...P.imagePackets(bw, 'bw', 4), ...P.imagePackets(red, 'red', 4)].map(P.hex),
    ['30 0f 3f 00', '30 ff 00 fe', '30 00 bf f0', '30 f0 00 ff']);
});

test('full-screen planes split into 62 packets each at MTU 244', () => {
  const packets = P.imagePackets(new Uint8Array(15000), 'bw', 244);
  assert.equal(packets.length, 62);
  assert.equal(packets[0].length, 244);
  assert.equal(packets.at(-1).length, 240);
});

test('timetable buffer and packets', () => {
  const cells = Array(70).fill('');
  cells[P.timetableIndex(0, 0, 0)] = 'Toán';
  cells[P.timetableIndex(0, 1, 2)] = 'Văn';
  cells[P.timetableIndex(1, 0, 4)] = 'Anh';
  const t = P.encodeTimetable({ sixDays: false, title: true, cells });
  assert.equal(P.hex(P.timetableOpen(t)), '2d 00 02 02 01');
  assert.equal(t.data.length, 1960);
  for (const [at, word] of [[0, 'Toán'], [252, 'Văn'], [1092, 'Anh']]) assert.deepEqual(t.data.slice(at, at + enc(word).length), enc(word));
  assert.equal(t.data.filter(Boolean).length, enc('ToánVănAnh').length);
  const packets = P.timetablePackets(t.data, 244);
  assert.deepEqual(packets.map(p => p.length), [...Array(8).fill(240), 58]);
});

test('timetable rejects empty and overlong cells', () => {
  const cells = Array(70).fill('');
  assert.throws(() => P.encodeTimetable({ cells }), /trống/);
  cells[0] = 'Giáo dục';
  assert.throws(() => P.encodeTimetable({ sixDays: false, cells }), /7 ký tự/);
  assert.doesNotThrow(() => P.encodeTimetable({ sixDays: true, cells }));
});

test('designer layout and icon writes', () => {
  const widgets = [
    { type: 1, size: 16, flags: 0, param: 0, x: 20, y: 20 },
    { type: 8, size: 16, flags: 0x05, param: 0, x: 200, y: 120 },
    { type: 19, size: 50, flags: 0x11, param: 10, x: 100, y: 200 },
    { type: 10, size: 0, flags: 0, param: 0, x: 300, y: 10 },
  ];
  const buffer = P.encodeLayout({ frame: 1, widgets, texts: ['Xin chào'] });
  assert.equal(P.hex(buffer.slice(0, 34)),
    '04 01 01 10 00 00 14 00 14 00 08 10 05 00 c8 00 78 00 13 32 11 0a 64 00 c8 00 0a 00 00 00 2c 01 0a 00');
  assert.deepEqual(buffer.slice(162, 171), enc('Xin chào'));
  const packets = P.layoutPackets(0, buffer, 244);
  assert.deepEqual(packets.map(p => P.hex(p.slice(0, 5))), ['24 f0 00 00 00', '24 f0 00 ea 00', '24 f1 00 c2 01']);
  const icon = P.packIcon(pixels(['KKKKWWWW', 'WWWWKKKK']), 8, 2);
  assert.deepEqual(P.iconPackets(0, icon, 244).map(P.hex), ['25 03 00 08 02 01 f0 0f']);
});

test('note, settings, activation', () => {
  assert.equal(P.hex(P.notePacket('Xin chào')), '22 58 69 6e 20 63 68 c3 a0 6f');
  assert.equal(P.hex(P.notePacket('')), '22');
  assert.throws(() => P.notePacket('ạ'.repeat(64)), /quá dài/);
  assert.equal(P.hex(P.settingPacket('battStyle', 2)), '29 02');
  assert.equal(P.activationPacket('26' + 'ab '.repeat(128)).length, 129);
  assert.throws(() => P.activationPacket('abcd'), /256/);
});

test('notifications: text lines and the config block', () => {
  assert.deepEqual(P.parseNotification(enc('env=22,3600')), { type: 'text', key: 'env', value: '22,3600' });
  const block = new Uint8Array(222).fill(0);
  block.set([13], 11);
  block.set([0xff, 0, 0, 0, 0, 0, 0, 1, 15, 3, 2, 1, 2, 1], 205);
  assert.deepEqual(P.parseNotification(block).config,
    { mode: 13, hourlyFull: 1, auto: true, interval: 15, slotMask: 3, curSlot: 2, darkBoost: 1, battStyle: 2, timeFmt: 1 });
  assert.equal(P.parseNotification(Uint8Array.of(1, 2)), null);
  assert.equal(P.batteryPercent(3600), 100);
  assert.equal(P.batteryPercent(2650), 30);
});

test('no icon write exceeds the MTU', () => {
  const icon = P.packIcon(new Uint8ClampedArray(64 * 64 * 4).map((_, i) => (i % 4 === 3 ? 255 : 0)), 64, 64);
  const packets = P.iconPackets(0, icon, 244);
  assert.ok(packets.every(p => p.length <= 244));
  assert.equal(packets.reduce((n, p, i) => n + p.length - (i ? 2 : 6), 0), 512);
});
