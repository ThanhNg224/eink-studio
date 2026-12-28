// Panel session: connection state and every multi-step exchange. Operations are serialised,
// because the panel resets if another command lands inside a transfer, and are refused while
// the panel redraws. Each connection is a new session; work from an old one can never write.
import * as P from './protocol.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const INIT = [0x01], CLEAR = [0x02], REFRESH = [0x05], INFO = [0x2e];
const REDRAW_MS = 30000;
const MIN_DESIGN_MTU = 37; // smallest write limit that fits a layout packet
const KNOWN_MODES = new Set(P.LAYOUTS.map(l => l.mode));

const BLANK = {
  status: 'disconnected', name: '', fw: '', mac: '', activated: null, battery: null, temp: null,
  mode: null, curSlot: 0, slotMask: 0, auto: false, interval: 1, configKnown: false, redrawing: false, redrawLeft: 0, reconnecting: false,
  hourlyFull: 0, darkBoost: 0, battStyle: 0, timeFmt: 0, mtu: 20, asset: '',
};

export class Device extends EventTarget {
  state = { ...BLANK };
  log = [];
  #waiters = new Set();
  #queue = Promise.resolve();
  #session = 0;
  #current = 0; // session of the operation now running
  #connecting = false;
  #mtuKnown = false;
  #redrawUntil = 0;
  #redrawName = '';
  #redrawTimer = null;
  #redrawTick = null;
  #userDisconnected = false;
  #reconnectTimer = null;
  #lostDeviceId = null;

  constructor(transport, {
    delay = sleep,
    redrawMs = REDRAW_MS,
    autoReconnect = false,
    reconnectDelays = [1500, 4000],
    getPreferredId = () => null,
    setPreferredId = () => {},
  } = {}) {
    super();
    this.transport = transport;
    this.sleep = delay;
    this.redrawMs = redrawMs;
    this.autoReconnect = autoReconnect;
    this.reconnectDelays = reconnectDelays;
    this.getPreferredId = getPreferredId;
    this.setPreferredId = setPreferredId;
  }

  get hasRememberedDevice() { return !!this.transport.hasDevice; }

  #changed(patch) {
    Object.assign(this.state, patch);
    this.dispatchEvent(new Event('change'));
  }

  #note(line) {
    this.log.push(`${new Date().toLocaleTimeString('vi-VN')} ${line}`);
    if (this.log.length > 300) this.log.shift();
  }

  #onNotify(bytes) {
    const msg = P.parseNotification(bytes);
    if (!msg) return;
    if (msg.type === 'config') {
      this.#note(`← cấu hình ${bytes.length} byte, chế độ ${msg.config.mode}`);
      // Only a block that carries the slot mask proves which slots are empty.
      return this.#changed({ ...msg.config, configKnown: this.state.configKnown || msg.config.slotMask !== undefined });
    }
    const { key, value } = msg;
    this.#note(`← ${key}=${value}`);
    if (key === 'mtu') {
      const mtu = Number(value);
      if (!Number.isInteger(mtu) || mtu < 20 || mtu > 244) return; // a tiny value would never finish a transfer
      this.#mtuKnown = true;
      this.#changed({ mtu });
    } else if (key === 'fw') this.#changed({ fw: value });
    else if (key === 'mac') this.#changed({ mac: value });
    else if (key === 'act') this.#changed({ activated: value === 'on' || value === 'ok' });
    else if (key === 'asset') this.#changed({ asset: value });
    else if (key === 'env') {
      const [temp, mv] = value.split(',').map(Number);
      if (Number.isFinite(temp) && Number.isFinite(mv)) this.#changed({ temp, battery: mv / 1000 });
    }
    for (const waiter of [...this.#waiters]) waiter.take(key, value);
  }

  /**
   * Listens for the next `key=` notification; arm it before writing. `start(ms)` begins the
   * deadline (defaults to now), so long transfers can start it after the last packet.
   */
  #expect(key, ms, failure) {
    const waiter = { value: undefined };
    let timer, settled = false;
    waiter.promise = new Promise((resolve, reject) => {
      waiter.take = (k, value) => { if (k === key) { settled = true; waiter.value = value; resolve(value); } };
      waiter.fail = error => { settled = true; reject(error); };
    }).finally(() => {
      clearTimeout(timer);
      this.#waiters.delete(waiter);
    });
    waiter.promise.catch(() => {}); // awaited by the caller after writing
    waiter.start = (wait = ms) => {
      if (!settled) timer = setTimeout(() => waiter.fail(Object.assign(new Error(failure), { timeout: true })), wait);
      return waiter.promise;
    };
    this.#waiters.add(waiter);
    return waiter;
  }

  #dropWaiters() {
    for (const waiter of [...this.#waiters]) waiter.fail(new Error('Đã dừng thao tác.'));
  }

  #endSession() {
    this.#session++;
    this.#dropWaiters();
    this.#mtuKnown = false; // the redraw deadline stays: the panel keeps drawing without us
  }

  #checkSession() {
    if (this.#current !== this.#session) throw new Error('Mất kết nối giữa chừng.');
  }

  #redraw() {
    if (!this.redrawMs) return;
    this.#redrawUntil = Date.now() + this.redrawMs;
    this.#redrawName = this.state.name || this.#redrawName;
    clearTimeout(this.#redrawTimer);
    clearInterval(this.#redrawTick);
    this.#redrawTick = null;
    const redrawLeft = Math.ceil(this.redrawMs / 1000);
    this.#redrawTimer = setTimeout(() => {
      clearInterval(this.#redrawTick);
      this.#redrawTick = null;
      this.#changed({ redrawing: false, redrawLeft: 0 });
    }, this.redrawMs);
    if (this.redrawMs >= 1000) {
      this.#redrawTick = setInterval(() => {
        const left = Math.max(0, Math.ceil((this.#redrawUntil - Date.now()) / 1000));
        if (left !== this.state.redrawLeft) this.#changed({ redrawLeft: left });
      }, 1000);
      this.#redrawTick.unref?.();
    }
    this.#changed({ redrawing: true, redrawLeft });
  }

  /** Run one user operation alone, on the session it was requested in. */
  #locked(task, { allowLocked = false } = {}) {
    const session = this.#session;
    const result = this.#queue.then(async () => {
      if (session !== this.#session || this.state.status !== 'connected') throw new Error('Chưa kết nối.');
      const wait = Math.ceil((this.#redrawUntil - Date.now()) / 1000);
      if (wait > 0) throw new Error(`Màn đang vẽ lại, thử lại sau ${wait} giây.`);
      if (!allowLocked && this.state.activated === false) throw new Error('Màn chưa kích hoạt. Mở Thiết bị để nhập mã.');
      this.#current = session;
      try {
        return await task();
      } catch (e) {
        // A reply that may still arrive could confirm the next command, so start afresh.
        if (e.timeout && session === this.#session) {
          this.disconnect();
          e.message = `${e.message} Hãy kết nối lại.`;
        }
        throw e;
      } finally {
        this.#dropWaiters(); // a late reply must not satisfy the next operation
      }
    });
    this.#queue = result.catch(() => {});
    return result;
  }

  async #write(bytes, options) {
    this.#checkSession();
    this.#note(`→ ${P.hex(bytes.slice(0, 1))} (${bytes.length} byte)`); // payloads hold keys and personal text
    await this.transport.write(bytes, options);
    this.#checkSession();
  }

  /** A write that makes the panel redraw; the cooldown holds even if its outcome is unknown. */
  async #trigger(bytes) {
    this.#checkSession();
    try {
      await this.#write(bytes);
    } finally {
      this.#redraw();
    }
  }

  // ---- Connection ----

  #clearReconnect() {
    clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = null;
  }

  #scheduleReconnect(attempt) {
    this.#clearReconnect();
    if (attempt >= this.reconnectDelays.length) {
      this.#lostDeviceId = null;
      this.#changed({ reconnecting: false });
      this.dispatchEvent(new Event('lost'));
      return;
    }
    this.#changed({ reconnecting: true });
    this.#reconnectTimer = setTimeout(async () => {
      this.#reconnectTimer = null;
      if (this.#userDisconnected || this.state.status !== 'disconnected') return;
      const ok = await this.connect({ silent: true, _reconnecting: true, _exactId: this.#lostDeviceId });
      if (ok) {
        this.#lostDeviceId = null;
        this.dispatchEvent(new Event('reconnected'));
      } else if (!this.#userDisconnected && this.state.status === 'disconnected') {
        this.#scheduleReconnect(attempt + 1);
      }
    }, this.reconnectDelays[attempt]);
    this.#reconnectTimer.unref?.();
  }

  async connect({ pick = false, silent = false, _reconnecting = false, _exactId = null } = {}) {
    if (!_reconnecting) this.#clearReconnect();
    if (this.#connecting) return false;
    if (!pick && this.state.status !== 'disconnected') return false;
    this.#connecting = true;
    const prevConnected = pick && this.state.status === 'connected';
    if (!silent) this.#userDisconnected = false;
    try {
      if (pick) {
        // Request the replacement BEFORE disconnecting so cancelling preserves the working link.
        const oldDevice = this.transport.device;
        await this.transport.request();
        if (prevConnected && oldDevice && this.transport.device === oldDevice) {
          return true;
        }
        if (prevConnected) this.transport.disconnect({ silent: true });
      } else if (silent) {
        const targetId = _exactId || this.getPreferredId();
        const ok = await this.transport.restore?.(targetId, { exact: !!_exactId });
        if (!ok || (_exactId && this.transport.id && this.transport.id !== _exactId)) {
          if (!_reconnecting && this.state.reconnecting) this.#changed({ reconnecting: false });
          return false;
        }
      } else if (!this.transport.hasDevice) {
        await this.transport.request();
      }
      this.#endSession();
      await this.#queue; // whatever was running must be gone before the new session starts
      const session = this.#current = this.#session;
      const name = this.transport.name;
      if (name !== this.#redrawName) {
        this.#redrawUntil = 0;
        clearInterval(this.#redrawTick);
        this.#redrawTick = null;
      }
      const wait = this.#redrawUntil - Date.now();
      this.#changed({ ...BLANK, status: 'connecting', name, reconnecting: _reconnecting, redrawing: wait > 0, redrawLeft: wait > 0 ? Math.ceil(wait / 1000) : 0 });
      try {
        if (wait > 0) {
          await this.sleep(wait);
          this.#checkSession();
        }
        const maxAttempts = silent ? 1 : 3;
        for (let attempt = 1; ; attempt++) {
          try {
            await this.transport.connect(
              bytes => { if (session === this.#session) this.#onNotify(bytes); },
              () => { if (session === this.#session) this.#lost(); });
            this.#checkSession();
            break;
          } catch (e) {
            this.#checkSession();
            if (attempt >= maxAttempts) throw e;
            this.transport.disconnect({ silent: true });
            await this.sleep(500 * (attempt + 1));
            this.#checkSession();
          }
        }
        await this.#write(INIT);
        const complete = () => this.state.fw && this.state.configKnown;
        for (let i = 0; i < 3 && !complete(); i++) {
          await this.sleep(1200);
          this.#checkSession();
          if (complete()) break;
          await this.#write(INFO);
          await this.sleep(300);
          this.#checkSession();
          if (!complete()) await this.transport.resubscribe();
        }
        const { fw, configKnown, activated } = this.state;
        if (!fw && !configKnown && activated === null) throw new Error('Màn không trả lời. Tắt mở màn rồi kết nối lại.');
        if (this.transport.id) this.setPreferredId(this.transport.id);
        this.#changed({ status: 'connected', reconnecting: false });
        return true;
      } catch (e) {
        if (session === this.#session) {
          this.#endSession();
          this.transport.disconnect();
          this.#changed({ ...BLANK, reconnecting: _reconnecting && !this.#userDisconnected });
        }
        if (silent) return false;
        throw e;
      }
    } finally {
      this.#connecting = false;
    }
  }

  async autoConnect() {
    if (this.#userDisconnected || this.#connecting || this.#reconnectTimer || this.state.reconnecting || this.state.status !== 'disconnected') return false;
    return this.connect({ silent: true });
  }

  #lost() {
    const wasConnected = this.state.status === 'connected';
    const lostId = this.transport.id || null;
    this.#endSession();
    this.#changed({ ...BLANK });
    if (wasConnected && this.autoReconnect && !this.#userDisconnected && this.transport.hasDevice) {
      this.#lostDeviceId = lostId;
      this.#scheduleReconnect(0);
    } else if (wasConnected) {
      this.dispatchEvent(new Event('lost'));
    }
  }

  disconnect() {
    this.#userDisconnected = true;
    this.#lostDeviceId = null;
    this.#clearReconnect();
    this.#endSession();
    this.#changed({ ...BLANK });
    this.transport.disconnect();
  }

  async forget() {
    this.#userDisconnected = true;
    this.#lostDeviceId = null;
    this.#clearReconnect();
    this.#endSession();
    await this.transport.forget?.();
    this.setPreferredId('');
    this.#changed({ ...BLANK });
  }

  // ---- Simple commands ----

  /** Sync the clock and (optionally) switch layout. Picture mode falls back to the month view. */
  syncTime(mode) {
    return this.#locked(async () => {
      let next = mode ?? this.state.mode;
      if (next === null) throw new Error('Chưa đọc được giao diện đang hiện. Hãy chọn một giao diện.');
      if (!KNOWN_MODES.has(next)) next = 1;
      await this.#trigger(P.timePacket(Date.now(), -new Date().getTimezoneOffset(), next));
      this.#changed({ mode: next });
    });
  }

  setSetting(key, value) {
    return this.#locked(async () => {
      const packet = P.settingPacket(key, value);
      await (key === 'hourlyFull' ? this.#write(packet) : this.#trigger(packet));
      this.#changed({ [key]: value });
    });
  }

  clear() {
    return this.#locked(() => this.#trigger(CLEAR));
  }

  sendNote(text) {
    return this.#locked(async () => {
      const packet = P.notePacket(text);
      const reply = this.#expect('note', 6000, 'Màn không xác nhận ghi chú.');
      await this.#trigger(packet);
      if (Number(await reply.start()) !== packet.length - 1) throw new Error('Màn nhận thiếu ghi chú, hãy gửi lại.');
      this.#changed({ mode: 17 });
    });
  }

  activate(key) {
    return this.#locked(async () => {
      const bytes = P.activationPacket(key);
      const reply = this.#expect('act', 4000, 'Màn không phản hồi mã kích hoạt.');
      await this.#write(bytes);
      if (await reply.start() !== 'ok') {
        this.#changed({ activated: false });
        throw new Error('Mã kích hoạt không đúng với màn này.');
      }
      await this.#write(INFO);
    }, { allowLocked: true });
  }

  // ---- Bulk transfers ----

  /** No bulk data before the panel has reported its write limit. */
  async #negotiate() {
    const reply = this.#expect('mtu', 1500, 'Màn không báo kích thước gói tin.');
    await this.#write(INIT);
    await reply.start();
  }

  /** Image packets mix write types: 8 with response, then 4 without + 1 with. */
  async #writePlane(packets, onSent) {
    let noReply = 0;
    for (let k = 0; k < packets.length; k++) {
      const response = k < 8 || noReply <= 0;
      const send = async options => {
        this.#checkSession();
        await this.transport.write(packets[k], options);
      };
      try {
        await send({ response });
      } catch {
        await this.sleep(250);
        try {
          await send();
        } catch {
          await this.sleep(500);
          await send();
        }
      }
      noReply = response ? 4 : noReply - 1;
      onSent();
    }
    this.#checkSession();
  }

  /** Open, stream both planes, commit. `erased` marks errors after which the old picture is gone or unknown. */
  async #picture(slot, { bw, red }, onProgress) {
    const opened = this.#expect('img', 8000, 'Màn chưa sẵn sàng nhận ảnh.');
    await this.#write(P.slotOpen(slot));
    const ready = await opened.start().catch(e => { throw Object.assign(e, { erased: !!e.timeout }); });
    if (ready !== 'rdy') throw new Error('Màn từ chối nhận ảnh.');
    try {
      const planes = [P.imagePackets(bw, 'bw', this.state.mtu), P.imagePackets(red, 'red', this.state.mtu)];
      const total = planes[0].length + planes[1].length;
      let sent = 0;
      for (const packets of planes) await this.#writePlane(packets, () => onProgress(++sent, total));
      await this.#write(P.slotCommit());
    } catch (e) {
      // The slot no longer holds its old picture.
      if (this.#current === this.#session) this.#changed({ slotMask: this.state.slotMask & ~(1 << slot) });
      throw Object.assign(e, { erased: true });
    }
    this.#changed({ slotMask: this.state.slotMask | (1 << slot) });
  }

  #pictureSlot(slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= P.PICTURE_SLOTS) throw new Error('Khe ảnh không hợp lệ.');
  }

  /** planes from packPlanes(); slot 0-4, shown after sending. */
  sendImage(slot, planes, { onProgress = () => {} } = {}) {
    return this.#locked(async () => {
      this.#pictureSlot(slot);
      await this.#negotiate();
      await this.#picture(slot, planes, onProgress);
      try {
        await this.#trigger(REFRESH);
      } catch (e) {
        throw Object.assign(e, { committed: true });
      }
      this.#changed({ curSlot: slot, mode: 0 });
    });
  }

  showSlot(slot) {
    return this.#locked(async () => {
      this.#pictureSlot(slot);
      await this.#trigger(P.slotShow(slot));
      this.#changed({ curSlot: slot, mode: 0 });
    });
  }

  deleteSlot(slot) {
    return this.#locked(async () => {
      this.#pictureSlot(slot);
      await this.#write(P.slotDelete(slot));
      this.#changed({ slotMask: this.state.slotMask & ~(1 << slot) });
    });
  }

  setAutoCycle(on, interval) {
    return this.#locked(async () => {
      if (![1, 12, 15, 24, 30, 40, 45].includes(interval)) throw new Error('Chu kỳ đổi ảnh không hợp lệ.');
      await this.#write(P.slotAutoCycle(on, interval));
      this.#changed({ auto: on, interval });
    });
  }

  // ---- Timetable and designer ----

  sendTimetable(table, { onProgress = () => {} } = {}) {
    return this.#locked(async () => {
      const encoded = P.encodeTimetable(table);
      if (!this.#mtuKnown) await this.#negotiate();
      const ready = this.#expect('tkb', 6000, 'Màn chưa sẵn sàng nhận thời khóa biểu.');
      await this.#write(P.timetableOpen(encoded));
      if (await ready.start() !== 'rdy') throw new Error('Màn từ chối thời khóa biểu.');
      const packets = P.timetablePackets(encoded.data, this.state.mtu);
      const done = this.#expect('tkb', 8000, 'Màn không xác nhận thời khóa biểu.');
      const failed = () => done.value === 'err';
      for (let i = 0; i < packets.length && !failed(); i++) {
        await (i === packets.length - 1 ? this.#trigger(packets[i]) : this.#write(packets[i]));
        onProgress(i + 1, packets.length);
      }
      if (await done.start() !== 'done') throw new Error('Màn báo lỗi khi lưu thời khóa biểu.');
      this.#changed({ mode: 24 });
    });
  }

  /**
   * design 0|1; layout {frame,widgets,texts}; icon from packIcon() when a widget has type 10;
   * background: planes, or null to remove the stored one. Everything is checked before the
   * first write that changes the panel.
   */
  sendDesign(design, layout, icon, { background = null, keepBackground = false, onProgress = () => {} } = {}) {
    return this.#locked(async () => {
      if (design !== 0 && design !== 1) throw new Error('Thiết kế không hợp lệ.');
      const buffer = P.encodeLayout(layout);
      if (!this.#mtuKnown || background) await this.#negotiate();
      if (this.state.mtu < MIN_DESIGN_MTU) throw new Error('Kết nối này gửi gói quá nhỏ để tải thiết kế.');
      const iconWrites = icon ? P.iconPackets(design, icon, this.state.mtu) : [];
      const layoutWrites = P.layoutPackets(design, buffer, this.state.mtu);
      const slot = P.PICTURE_SLOTS + design;

      if (background) await this.#picture(slot, background, onProgress);
      else if (!keepBackground) {
        await this.#write(P.slotDelete(slot));
        this.#changed({ slotMask: this.state.slotMask & ~(1 << slot) });
      }

      const total = iconWrites.length + layoutWrites.length;
      let sent = 0;
      const send = async (packets, key, expected, failure, redraws = false) => {
        const reply = this.#expect(key, 8000, failure);
        for (const bytes of packets) {
          await (redraws && bytes === packets.at(-1) ? this.#trigger(bytes) : this.#write(bytes));
          onProgress(++sent, total);
        }
        if (await reply.start() !== expected) throw new Error(failure);
      };
      if (icon) await send(iconWrites, 'icon', 'done', 'Màn không nhận được biểu tượng.');
      await send(layoutWrites, 'layout', String(layout.widgets.length), 'Màn không nhận được bố cục.', true);
      this.#changed({ mode: 22 + design });
    });
  }
}
