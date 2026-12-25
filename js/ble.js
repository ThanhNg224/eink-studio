// Web Bluetooth transport. MockTransport (mock.js) implements the same surface.
export const SERVICE = '62750001-d828-918d-fb46-b6c11c675aec';
const CHAR_DATA = '62750002-d828-918d-fb46-b6c11c675aec';
const CONNECT_TIMEOUT_MS = 15000;
const WRITE_TIMEOUT_MS = 8000;
const ADV_TIMEOUT_MS = 5000;

class TimeoutError extends Error {}

const withTimeout = (promise, ms, message) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new TimeoutError(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
};

/** Browser errors are English; show ours instead. */
const translated = (error, message) => (error instanceof DOMException ? new Error(message, { cause: error }) : error);

export class BleTransport {
  static supported() { return !!navigator.bluetooth; }
  static canAutoReconnect() { return typeof navigator.bluetooth?.getDevices === 'function'; }

  device = null;
  characteristic = null;
  #listener = null;
  #attempt = 0; // a cancelled or timed-out setup must not finish later
  #needsDiscovery = false;
  #watchAbort = null;

  get name() { return this.device?.name || ''; }
  get id() { return this.device?.id || ''; }
  get hasDevice() { return !!this.device; }
  get canForget() { return typeof this.device?.forget === 'function'; }

  /** Must be called from a user gesture. */
  async request() {
    let picked;
    try {
      picked = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: 'DIY-4_2-' }],
        optionalServices: [SERVICE],
      });
    } catch (e) {
      // NotFoundError here means the chooser was closed without picking a panel.
      if (e.name === 'NotFoundError') throw Object.assign(new Error('Chưa chọn màn.'), { cancelled: true });
      throw translated(e, 'Không mở được danh sách Bluetooth. Kiểm tra Bluetooth đã bật.');
    }
    this.device = picked;
    this.#needsDiscovery = false;
  }

  /** Restore a previously permitted device without prompting (requires Chrome persistent permissions). */
  async restore(preferredId = null, { exact = false } = {}) {
    if (this.device) return !exact || !preferredId || this.device.id === preferredId;
    if (typeof navigator.bluetooth?.getDevices !== 'function') return false;
    try {
      const devices = (await navigator.bluetooth.getDevices()).filter(d => d.name?.startsWith('DIY-4_2-'));
      if (!devices.length) return false;
      const match = preferredId ? devices.find(d => d.id === preferredId) : null;
      if (exact && preferredId && !match) return false;
      this.device = match || devices[0];
      this.#needsDiscovery = true;
      return true;
    } catch {
      return false;
    }
  }

  async #waitForAdvertisement(device, timeoutMs = ADV_TIMEOUT_MS) {
    if (!this.#needsDiscovery || typeof device.watchAdvertisements !== 'function' || device.gatt?.connected) return;
    this.#watchAbort?.abort();
    const controller = new AbortController();
    this.#watchAbort = controller;
    let timer;
    const seen = new Promise((resolve, reject) => {
      const onAdv = () => resolve();
      device.addEventListener('advertisementreceived', onAdv, { once: true, signal: controller.signal });
      timer = setTimeout(() => reject(new TimeoutError('Không tìm thấy màn ở gần.')), timeoutMs);
    });
    try {
      try {
        await device.watchAdvertisements({ signal: controller.signal });
      } catch (e) {
        if (e?.name === 'NotSupportedError' || e?.name === 'InvalidStateError') return;
        throw e;
      }
      await seen;
    } finally {
      clearTimeout(timer);
      controller.abort();
      if (this.#watchAbort === controller) this.#watchAbort = null;
    }
  }

  async connect(onNotify, onDisconnect) {
    this.#forget();
    const attempt = ++this.#attempt;
    const stillWanted = () => { if (attempt !== this.#attempt) throw new Error('Đã dừng kết nối.'); };
    const device = this.device;
    if (!device) throw new Error('Chưa chọn màn.');
    const onGone = () => { this.characteristic = null; onDisconnect(); };
    device.addEventListener('gattserverdisconnected', onGone);
    this.#listener = [device, onGone];
    const setUp = async () => {
      await this.#waitForAdvertisement(device);
      stillWanted();
      const server = await device.gatt.connect();
      this.#needsDiscovery = false;
      stillWanted();
      const service = await server.getPrimaryService(SERVICE);
      const characteristic = await service.getCharacteristic(CHAR_DATA);
      stillWanted();
      characteristic.addEventListener('characteristicvaluechanged', e => {
        if (attempt !== this.#attempt) return;
        const v = e.target.value;
        onNotify(new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice());
      });
      this.characteristic = characteristic;
      await this.resubscribe();
      stillWanted();
    };
    try {
      await withTimeout(setUp(), CONNECT_TIMEOUT_MS, 'Không kết nối được tới màn.');
    } catch (e) {
      if (attempt === this.#attempt) this.#attempt++;
      throw translated(e, 'Không kết nối được tới màn.');
    }
  }

  /** Rewriting the CCCD makes the panel send its status burst again. */
  async resubscribe() {
    const characteristic = this.characteristic;
    if (!characteristic) throw new Error('Chưa kết nối.');
    const restart = async () => {
      await characteristic.stopNotifications().catch(() => {});
      await characteristic.startNotifications();
    };
    await withTimeout(restart(), WRITE_TIMEOUT_MS, 'Màn không phản hồi.');
  }

  async write(bytes, { response = true } = {}) {
    if (!this.characteristic) throw new Error('Chưa kết nối.');
    const data = Uint8Array.from(bytes);
    const op = response ? this.characteristic.writeValueWithResponse(data) : this.characteristic.writeValueWithoutResponse(data);
    try {
      await withTimeout(op, WRITE_TIMEOUT_MS, 'Màn không phản hồi.');
    } catch (e) {
      // A timed-out write may still land later, so nothing else may follow on this link.
      if (e instanceof TimeoutError) this.device.gatt.disconnect();
      throw translated(e, 'Lỗi Bluetooth khi gửi dữ liệu.');
    }
  }

  #forget() {
    this.#watchAbort?.abort();
    this.#watchAbort = null;
    if (this.#listener) this.#listener[0].removeEventListener('gattserverdisconnected', this.#listener[1]);
    this.#listener = null;
    this.characteristic = null;
  }

  /** silent: drop the link between connection attempts without reporting a loss. */
  disconnect({ silent = false } = {}) {
    this.#attempt++;
    this.#watchAbort?.abort();
    this.#watchAbort = null;
    if (silent) this.#forget();
    this.device?.gatt?.disconnect();
  }

  async forget() {
    this.disconnect({ silent: true });
    await this.device?.forget?.().catch(() => {});
    this.device = null;
    this.#needsDiscovery = false;
  }
}
