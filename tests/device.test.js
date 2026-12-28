// The transfer sequences, run against the fake panel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Device } from '../js/device.js';
import { MockTransport } from '../js/mock.js';
import { hex } from '../js/protocol.js';

async function connected(options = {}) {
  const mock = new MockTransport();
  const device = new Device(mock, { delay: async () => {}, redrawMs: 0, ...options });
  await device.connect();
  mock.writes.length = 0;
  return { mock, device };
}

test('connect reads status and config', async () => {
  const { device } = await connected();
  const s = device.state;
  assert.deepEqual([s.status, s.fw, s.mac, s.activated, s.mode, s.battery, s.temp, s.mtu, s.battStyle],
    ['connected', 'v3.3', '7975AABBCCDD', true, 13, 3.01, 22, 244, 2]);
});

test('picture send follows the documented 128-write sequence', async () => {
  const { mock, device } = await connected();
  const blank = () => new Uint8Array(15000);
  await device.sendImage(1, { bw: blank(), red: blank() });
  const w = mock.writes;
  assert.equal(w.length, 128);
  assert.deepEqual([w[0], w[1], w[126], w[127]].map(hex), ['01', '27 01 01', '27 02', '05']);
  assert.deepEqual([w[2], w[3], w[64], w[65]].map(p => hex(p.slice(0, 2))), ['30 0f', '30 ff', '30 00', '30 f0']);
  assert.deepEqual([device.state.mode, device.state.curSlot, device.state.slotMask], [0, 1, 0b11]);
});

test('a failed image packet is retried, then the transfer is abandoned without commit', async () => {
  const { mock, device } = await connected();
  const write = mock.write.bind(mock);
  let attempts = 0;
  mock.write = async bytes => {
    if (bytes[0] === 0x30) { attempts++; throw new Error('GATT'); }
    return write(bytes);
  };
  await assert.rejects(device.sendImage(0, { bw: new Uint8Array(15000), red: new Uint8Array(15000) }), /GATT/);
  assert.equal(attempts, 3);
  assert.ok(!mock.writes.some(p => hex(p) === '27 02' || hex(p) === '05'));
});

test('commands queued during a transfer wait for it', async () => {
  const { mock, device } = await connected();
  const blank = () => new Uint8Array(15000);
  await Promise.all([device.sendImage(0, { bw: blank(), red: blank() }), device.setSetting('timeFmt', 1)]);
  assert.equal(hex(mock.writes.at(-1)), '2a 01');
});

test('timetable, design, note and activation get their replies', async () => {
  const { device } = await connected();
  const cells = Array(70).fill('');
  cells[0] = 'Toán';
  await device.sendTimetable({ cells });
  assert.equal(device.state.mode, 24);
  const icon = { width: 8, height: 2, black: Uint8Array.of(240, 15), red: null };
  await device.sendDesign(1, { widgets: [{ type: 10, x: 0, y: 0 }] }, icon);
  assert.equal(device.state.mode, 23);
  await device.sendNote('Xin chào');
  assert.equal(device.state.mode, 17);
  await device.activate('ab'.repeat(128));
});

test('operations after disconnect fail', async () => {
  const { device } = await connected();
  device.disconnect();
  await assert.rejects(device.clear(), /Chưa kết nối/);
});

test('commands are refused while the panel redraws', async () => {
  const { mock, device } = await connected({ redrawMs: 50 });
  await device.syncTime(5);
  assert.equal(device.state.redrawing, true);
  assert.equal(device.state.redrawLeft, 1);
  const writes = mock.writes.length;
  await assert.rejects(device.clear(), /đang vẽ lại/);
  assert.equal(mock.writes.length, writes);
  await new Promise(r => setTimeout(r, 70));
  assert.equal(device.state.redrawing, false);
  assert.equal(device.state.redrawLeft, 0);
  await device.clear();
});

test('work queued before a reconnect never writes to the new session', async () => {
  const { mock, device } = await connected();
  const first = device.sendImage(0, { bw: new Uint8Array(15000), red: new Uint8Array(15000) });
  const queued = device.clear();
  device.disconnect();
  await device.connect();
  mock.writes.length = 0;
  await assert.rejects(first);
  await assert.rejects(queued);
  assert.deepEqual(mock.writes, []);
});

test('a locked panel only takes the activation key', async () => {
  const mock = new MockTransport(new URLSearchParams('locked'));
  const device = new Device(mock, { delay: async () => {}, redrawMs: 0 });
  await device.connect();
  await assert.rejects(device.clear(), /chưa kích hoạt/);
  await device.activate('ab'.repeat(128));
  await device.clear();
});

test('a nonsense MTU is ignored and a missing MTU stops the transfer before the erase', async () => {
  const { mock, device } = await connected();
  mock.onNotify(new TextEncoder().encode('mtu=2'));
  assert.equal(device.state.mtu, 244);
  const write = mock.write.bind(mock);
  mock.write = async bytes => (bytes[0] === 0x01 ? undefined : write(bytes));
  await assert.rejects(device.sendImage(0, { bw: new Uint8Array(15000), red: new Uint8Array(15000) }), /kích thước gói/);
  assert.ok(!mock.writes.some(p => p[0] === 0x27));
});

test('only picture slots 1-5 accept pictures; designs clear or send their own background', async () => {
  const { mock, device } = await connected();
  const planes = { bw: new Uint8Array(15000), red: new Uint8Array(15000) };
  await assert.rejects(device.sendImage(5, planes), /không hợp lệ/);
  assert.equal(mock.writes.length, 0);
  const layout = { widgets: [{ type: 1, x: 0, y: 0 }] };
  await device.sendDesign(0, layout, null);
  assert.equal(hex(mock.writes[0]), '27 04 05');
  mock.writes.length = 0;
  await device.sendDesign(1, layout, null, { background: planes });
  assert.deepEqual(mock.writes.slice(0, 2).map(hex), ['01', '27 01 06']);
  assert.ok(!mock.writes.some(p => hex(p) === '05'));
});

test('keeping the background neither deletes nor re-uploads it', async () => {
  const { mock, device } = await connected();
  mock.writes.length = 0;
  await device.sendDesign(0, { widgets: [{ type: 1, x: 0, y: 0 }] }, null, { keepBackground: true });
  assert.ok(mock.writes.every(p => p[0] !== 0x27));
});

test('a timetable error stops the stream', async () => {
  const { mock, device } = await connected();
  const write = mock.write.bind(mock);
  mock.write = async bytes => {
    await write(bytes);
    if (bytes[0] === 0x2d && bytes[1] === 1) mock.reply('tkb=err');
  };
  const cells = Array(70).fill('');
  cells[0] = 'Toán';
  await assert.rejects(device.sendTimetable({ cells }), /báo lỗi/);
  assert.equal(mock.writes.filter(p => p[0] === 0x2d && p[1] === 1).length, 1);
});

test('a design with several widgets is confirmed by its count', async () => {
  const { device } = await connected();
  await device.sendDesign(0, { widgets: [1, 5, 15].map(type => ({ type, x: 0, y: 0 })) }, null);
  assert.equal(device.state.mode, 22);
});

test('an old transfer cannot reach the panel after a reconnect', async () => {
  const { mock, device } = await connected();
  const write = mock.write.bind(mock);
  let release, held;
  const reached = new Promise(r => { held = r; });
  mock.write = async bytes => {
    if (bytes[0] === 0x30 && !release) await new Promise(r => { release = r; held(); });
    return write(bytes);
  };
  const old = assert.rejects(device.sendImage(0, { bw: new Uint8Array(15000), red: new Uint8Array(15000) }));
  await reached;
  device.disconnect();
  const again = device.connect();
  await new Promise(r => setTimeout(r, 10));
  mock.writes.length = 0;
  release();
  await Promise.all([old, again]);
  assert.ok(!mock.writes.some(p => p[0] === 0x30 || hex(p) === '27 02' || hex(p) === '05'));
});

test('a rejected slot keeps its picture; a short config proves nothing about slots', async () => {
  const { mock, device } = await connected();
  mock.write = async bytes => {
    if (bytes[0] === 0x01) mock.reply('mtu=244');
    if (bytes[0] === 0x27) mock.reply('img=err');
  };
  const error = await device.sendImage(0, { bw: new Uint8Array(15000), red: new Uint8Array(15000) }).catch(e => e);
  assert.ok(!error.erased);
  assert.equal(device.state.slotMask, 1);

  const short = new MockTransport();
  short.status = () => { short.reply(new Uint8Array(12)); short.reply('fw=v3.3'); short.burstSent = true; };
  const other = new Device(short, { delay: async () => {}, redrawMs: 0 });
  await other.connect();
  assert.equal(other.state.configKnown, false);
});

test('a lost reply ends the session but keeps the redraw cooldown', async () => {
  const { mock, device } = await connected({ redrawMs: 7000 }); // outlasts the 6 s reply timeout
  mock.write = async () => {};
  mock.reply = () => {};
  await assert.rejects(device.sendNote('a'), /Hãy kết nối lại/);
  assert.equal(device.state.status, 'disconnected');
  delete mock.write;
  delete mock.reply;
  await device.connect();
  await assert.rejects(device.clear(), /đang vẽ lại/);
});

test('same-session reconnect skips request() unless pick is true', async () => {
  const { mock, device } = await connected();
  let requests = 0;
  const origRequest = mock.request.bind(mock);
  mock.request = async () => { requests++; return origRequest(); };

  device.disconnect();
  assert.equal(device.hasRememberedDevice, true);
  assert.equal(await device.connect(), true);
  assert.equal(requests, 0);

  device.disconnect();
  assert.equal(await device.connect({ pick: true }), true);
  assert.equal(requests, 1);
});

test('autoConnect connects silently when a device is remembered and stays quiet otherwise', async () => {
  const emptyMock = new MockTransport();
  const emptyDevice = new Device(emptyMock, { delay: async () => {}, redrawMs: 0 });
  assert.equal(await emptyDevice.autoConnect(), false);
  assert.equal(emptyDevice.state.status, 'disconnected');

  const rememberedMock = new MockTransport(new URLSearchParams('remembered'));
  const rememberedDevice = new Device(rememberedMock, { delay: async () => {}, redrawMs: 0 });
  assert.equal(await rememberedDevice.autoConnect(), true);
  assert.equal(rememberedDevice.state.status, 'connected');

  rememberedDevice.disconnect();
  assert.equal(await rememberedDevice.autoConnect(), false);
});

test('unexpected disconnect auto-reconnects when enabled and fires reconnected or lost', async () => {
  const mock = new MockTransport(new URLSearchParams('remembered'));
  const device = new Device(mock, { delay: async () => {}, redrawMs: 0, autoReconnect: true, reconnectDelays: [10, 20] });
  let reconnected = 0, lost = 0;
  device.addEventListener('reconnected', () => reconnected++);
  device.addEventListener('lost', () => lost++);

  await device.connect();
  assert.equal(device.state.status, 'connected');

  // Recover on unexpected drop
  mock.onDisconnect();
  assert.equal(device.state.reconnecting, true);
  await new Promise(r => setTimeout(r, 50));
  assert.equal(device.state.status, 'connected');
  assert.equal(device.state.reconnecting, false);
  assert.equal(reconnected, 1);
  assert.equal(lost, 0);

  // Exhaust retries when connect keeps failing
  const origConnect = mock.connect.bind(mock);
  mock.connect = async () => { throw new Error('offline'); };
  mock.onDisconnect();
  await new Promise(r => setTimeout(r, 80));
  assert.equal(device.state.status, 'disconnected');
  assert.equal(device.state.reconnecting, false);
  assert.equal(lost, 1);

  mock.connect = origConnect;
  // Explicit disconnect must not auto-reconnect
  await device.connect();
  device.disconnect();
  await new Promise(r => setTimeout(r, 40));
  assert.equal(device.state.status, 'disconnected');
  assert.equal(reconnected, 1);
});

test('autoConnect does not preempt active retries and pick cancellation keeps working link', async () => {
  const mock = new MockTransport(new URLSearchParams('remembered'));
  const device = new Device(mock, { delay: async () => {}, redrawMs: 0, autoReconnect: true, reconnectDelays: [40, 40] });
  let reconnected = 0;
  device.addEventListener('reconnected', () => reconnected++);

  await device.connect();
  mock.onDisconnect();
  assert.equal(device.state.reconnecting, true);
  assert.equal(await device.autoConnect(), false);
  await new Promise(r => setTimeout(r, 90));
  assert.equal(device.state.status, 'connected');
  assert.equal(reconnected, 1);

  // Cancel choosing a replacement device while connected
  mock.request = async () => { throw Object.assign(new Error('Chưa chọn màn.'), { cancelled: true }); };
  await assert.rejects(device.connect({ pick: true }), /Chưa chọn màn/);
  assert.equal(device.state.status, 'connected');
});

test('loss-triggered reconnect refuses a different device returned by restore', async () => {
  const mock = new MockTransport(new URLSearchParams('remembered'));
  const device = new Device(mock, { delay: async () => {}, redrawMs: 0, autoReconnect: true, reconnectDelays: [10] });
  let lost = 0, reconnected = 0;
  device.addEventListener('lost', () => lost++);
  device.addEventListener('reconnected', () => reconnected++);

  await device.connect();
  mock.restore = async () => { mock.id = 'other-device-2'; return true; };
  mock.onDisconnect();
  await new Promise(r => setTimeout(r, 50));
  assert.equal(device.state.status, 'disconnected');
  assert.equal(lost, 1);
  assert.equal(reconnected, 0);
});
