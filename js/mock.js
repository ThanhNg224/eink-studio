// Fake panel for development and tests: open the app with ?mock (add &locked for an unactivated one).
// Same surface as BleTransport; answers the way docs/protocol.md says the panel does.
const text = s => new TextEncoder().encode(s);

export class MockTransport {
  writes = [];
  name = 'DIY-4_2-MOCK';
  id = 'mock-device-1';
  hasDevice = false;
  canForget = false;

  constructor(params = new URLSearchParams()) {
    this.locked = params.has('locked');
    if (params.has('remembered')) this.hasDevice = true;
    globalThis.__mock = this;
  }

  async request() { this.hasDevice = true; }
  async restore() { return this.hasDevice; }
  async forget() { this.disconnect(); this.hasDevice = false; }
  async connect(onNotify, onDisconnect) {
    this.onNotify = onNotify;
    this.onDisconnect = onDisconnect;
    this.burstSent = false;
  }
  async resubscribe() { this.burstSent = false; this.status(); }
  async readVersion() { return 0x33; }
  disconnect() { this.onNotify = null; }

  reply(message) {
    const bytes = typeof message === 'string' ? text(message) : message;
    queueMicrotask(() => this.onNotify?.(bytes));
  }

  status() {
    const config = new Uint8Array(222);
    config[7] = 0x02;
    config[11] = 13;
    config[214] = 0b00001;
    config[217] = 2;
    ['mac=7975AABBCCDD', this.locked ? 'act=off' : 'act=on', 'env=22,3010', config, 'fw=v3.3'].forEach(m => this.reply(m));
    this.burstSent = true;
  }

  async write(bytes) {
    if (!this.onNotify) throw new Error('Chưa kết nối.');
    const b = Uint8Array.from(bytes);
    this.writes.push(b);
    switch (b[0]) {
      case 0x01: if (!this.burstSent) this.status(); this.reply('mtu=244'); break;
      case 0x2e: this.status(); break;
      case 0x22: this.reply(`note=${b.length - 1}`); break;
      case 0x26: this.locked = false; this.reply('act=ok'); break;
      case 0x27: if (b[1] === 1) this.reply('img=rdy'); break;
      case 0x2d:
        if (b[1] === 0) { this.timetableBytes = 0; this.reply('tkb=rdy'); }
        else if ((this.timetableBytes += b.length - 2) >= 1960) this.reply('tkb=done');
        break;
      case 0x25:
        if (b[1] === 3) { this.iconLeft = b[5] * Math.ceil(b[3] / 8) * b[4] - (b.length - 6); }
        else this.iconLeft -= b.length - 2;
        if (this.iconLeft <= 0) this.reply('icon=done');
        break;
      case 0x24:
        if (b[1] === 0xf0 && b[3] === 0 && b[4] === 0) this.widgetCount = b[5];
        if (b[1] === 0xf1) this.reply(`layout=${this.widgetCount}`);
        break;
    }
  }
}
