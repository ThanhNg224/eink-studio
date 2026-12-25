// Pure encoders/decoders for the panel's BLE protocol (see docs/protocol.md). No DOM, no I/O.

export const NOTE_MAX_BYTES = 190;
export const PICTURE_SLOTS = 5; // slots 0-4; 5 and 6 are the designer backgrounds
export const WIDTH = 400;
export const HEIGHT = 300;

export const LAYOUTS = [
  [1, 'Lịch tháng', false, 'month'],
  [2, 'Đồng hồ + lịch', true, 'clockCalendar'],
  [3, 'Lịch để bàn', true, 'desk'],
  [4, 'Lịch Việt (can chi)', false, 'vietnamese'],
  [5, 'Đồng hồ số', true, 'digital'],
  [6, 'Đồng hồ kim', true, 'analog'],
  [7, 'Lịch bloc', false, 'tearOff'],
  [8, 'Lịch tuần', true, 'week'],
  [9, 'Giờ + lịch tháng', true, 'clockMonth'],
  [10, 'Kim + thẻ ngày', true, 'dialCard'],
  [11, 'Tối giản', false, 'minimal'],
  [12, 'Lịch vạn niên', false, 'perpetual'],
  [13, 'Lịch dương + âm', true, 'lunarSolar'],
  [14, 'Hai tháng', false, 'twoMonths'],
  [15, 'Lịch cả năm', false, 'year'],
  [16, 'Nhiệt kế', true, 'thermometer'],
  [17, 'Ghi chú', true, 'note'],
  [19, 'Hoàng hôn 8-bit', true, 'sunset'],
  [21, 'Thành phố 8-bit', true, 'city'],
  [22, 'Tự thiết kế 1', true, 'custom'],
  [23, 'Tự thiết kế 2', true, 'custom'],
  [24, 'Thời khóa biểu', false, 'timetable'],
].map(([mode, name, everyMinute, kind]) => ({ mode, name, everyMinute, kind }));

const utf8 = s => new TextEncoder().encode(s);
const lo = n => n & 0xff;
const hi = n => (n >> 8) & 0xff;
const packet = (...parts) => Uint8Array.from(parts.flatMap(p => (typeof p === 'number' ? [p] : Array.from(p))));
export const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ');

/**
 * 0x20: set clock and display mode. offsetMinutes is minutes east of UTC.
 * The panel only takes whole hours, so the leftover 30/45 minutes are folded into the timestamp
 * (inferred from the protocol, untested on hardware for such zones).
 */
export function timePacket(nowMs, offsetMinutes, mode) {
  const offset = offsetMinutes * 60;
  const tz = Math.trunc(offset / 3600);
  const ts = Math.floor(nowMs / 1000) + (offset - tz * 3600) + 10; // +10 s covers transfer and first draw
  return packet(0x20, (ts >>> 24) & 0xff, (ts >>> 16) & 0xff, (ts >>> 8) & 0xff, ts & 0xff, tz & 0xff, mode);
}

export function notePacket(text) {
  const data = utf8(text);
  if (data.length > NOTE_MAX_BYTES) throw new Error(`Ghi chú quá dài (${data.length}/${NOTE_MAX_BYTES} byte).`);
  return packet(0x22, data);
}

const SETTING_OPCODES = { hourlyFull: 0x23, darkBoost: 0x28, battStyle: 0x29, timeFmt: 0x2a };
export function settingPacket(key, value) {
  if (!(key in SETTING_OPCODES)) throw new Error(`Cài đặt không hỗ trợ: ${key}`);
  return packet(SETTING_OPCODES[key], value);
}

/** Accepts the seller's key as 256 hex chars (or 258 starting with "26"), with any separators. */
export function activationPacket(text) {
  let digits = text.replace(/[^0-9a-f]/gi, '');
  if (digits.length === 258 && digits.startsWith('26')) digits = digits.slice(2);
  if (digits.length !== 256) throw new Error('Mã kích hoạt phải gồm 256 ký tự hex.');
  return packet(0x26, digits.match(/../g).map(h => parseInt(h, 16)));
}

// ---- Notifications ----

/** Returns {type:'text', key, value}, {type:'config', config} or null. */
export function parseNotification(bytes) {
  const eq = bytes.indexOf(0x3d);
  if (bytes.length >= 3 && bytes.length <= 64 && eq > 0 && eq < 8) {
    const key = bytes.subarray(0, eq);
    const value = bytes.subarray(eq + 1);
    const letter = b => (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a);
    if (key.every(letter) && value.every(b => b >= 0x20 && b <= 0x7e)) {
      return { type: 'text', key: String.fromCharCode(...key), value: String.fromCharCode(...value) };
    }
  }
  return bytes.length >= 12 ? { type: 'config', config: parseConfig(bytes) } : null;
}

export function parseConfig(b) {
  const c = { mode: b[11] };
  if (b.length > 205) c.hourlyFull = b[205] ? 1 : 0;
  if (b.length > 218) {
    c.auto = b[212] === 1;
    c.interval = b[213];
    c.slotMask = b[214] > 0x7f ? 0 : b[214];
    if (b[215] < PICTURE_SLOTS) c.curSlot = b[215];
    c.darkBoost = b[216] === 1 ? 1 : 0;
    if (b[217] <= 2) c.battStyle = b[217];
    if (b[218] <= 1) c.timeFmt = b[218];
  }
  return c;
}

export function batteryPercent(mv) {
  const points = [[2400, 0], [2500, 10], [2600, 22], [2700, 38], [2800, 56], [2900, 72], [3000, 87], [3100, 100]];
  if (mv <= points[0][0]) return 0;
  for (let i = 1; i < points.length; i++) {
    const [v1, p1] = points[i - 1], [v2, p2] = points[i];
    if (mv <= v2) return Math.round(p1 + ((mv - v1) / (v2 - v1)) * (p2 - p1));
  }
  return 100;
}

// ---- Pictures ----

/** RGBA pixels to the two 1-bit planes. MSB = leftmost; bw: 1 = white; red: 0 = red. */
export function packPlanes(rgba, width = WIDTH, height = HEIGHT) {
  const stride = Math.ceil(width / 8);
  const bw = new Uint8Array(stride * height);
  const red = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const at = y * stride + (x >> 3), bit = 0x80 >> (x & 7);
      if (Math.round(0.299 * r + 0.587 * g + 0.114 * b) >= 140) bw[at] |= bit;
      if (!(r > 160 && r > g && r > b)) red[at] |= bit;
    }
  }
  return { bw, red };
}

/** 0x30 packets for one plane ('bw' or 'red'). Every packet is exactly mtu bytes except the last. */
export function imagePackets(plane, name, mtu) {
  const size = mtu - 2;
  const [first, rest] = name === 'bw' ? [0x0f, 0xff] : [0x00, 0xf0];
  const out = [];
  for (let at = 0; at < plane.length; at += size) out.push(packet(0x30, at ? rest : first, plane.subarray(at, at + size)));
  return out;
}

export const slotOpen = slot => packet(0x27, 0x01, slot);
export const slotCommit = () => packet(0x27, 0x02);
export const slotAutoCycle = (on, interval) => packet(0x27, 0x03, on ? 1 : 0, interval);
export const slotDelete = slot => packet(0x27, 0x04, slot);
export const slotShow = slot => packet(0x27, 0x05, slot);

// ---- Timetable (0x2D): 2 sessions x 5 periods x 7 days of 28-byte UTF-8 cells ----

const CELL_BYTES = 28;
export const timetableIndex = (session, period, day) => (session * 5 + period) * 7 + day;
export const timetableMaxChars = sixDays => (sixDays ? 8 : 7);

/** table: {sixDays, title, cells: string[70]}. Returns {flags, rows:[am, pm], data}. */
export function encodeTimetable({ sixDays = false, title = true, cells }) {
  const data = new Uint8Array(70 * CELL_BYTES);
  const rows = [0, 0];
  const max = timetableMaxChars(sixDays);
  for (let session = 0; session < 2; session++) {
    for (let period = 0; period < 5; period++) {
      for (let day = 0; day < (sixDays ? 6 : 7); day++) {
        const index = timetableIndex(session, period, day);
        const text = (cells[index] || '').normalize('NFC').trim();
        if (!text) continue;
        const bytes = utf8(text);
        if (text.length > max || bytes.length >= CELL_BYTES) throw new Error(`Ô «${text}» dài quá ${max} ký tự.`);
        data.set(bytes, index * CELL_BYTES);
        rows[session] = period + 1;
      }
    }
  }
  if (!rows[0] && !rows[1]) throw new Error('Thời khóa biểu đang trống.');
  return { flags: (sixDays ? 1 : 0) | (title ? 2 : 0), rows, data };
}

export const timetableOpen = ({ flags, rows }) => packet(0x2d, 0x00, flags, rows[0], rows[1]);
export function timetablePackets(data, mtu) {
  const size = Math.max(16, mtu - 6);
  const out = [];
  for (let at = 0; at < data.length; at += size) out.push(packet(0x2d, 0x01, data.subarray(at, at + size)));
  return out;
}

// ---- Custom designer (0x24 layout, 0x25 icon) ----

export const LAYOUT_BYTES = 450;
export const MAX_WIDGETS = 20;
export const TEXT_FIELDS = 6;
export const TEXT_MAX_BYTES = 47;

/** widgets: [{type,size,flags,param,x,y}], texts: up to 6 strings, frame: 0|1|2. */
export function encodeLayout({ frame = 0, widgets = [], texts = [] }) {
  if (widgets.length > MAX_WIDGETS) throw new Error(`Tối đa ${MAX_WIDGETS} thành phần.`);
  const out = new Uint8Array(LAYOUT_BYTES);
  out[0] = widgets.length;
  out[1] = frame;
  widgets.forEach((w, i) => {
    const x = Math.round(w.x), y = Math.round(w.y);
    out.set([w.type, w.size || 0, w.flags || 0, w.param || 0, lo(x), hi(x), lo(y), hi(y)], 2 + i * 8);
  });
  texts.slice(0, TEXT_FIELDS).forEach((text, i) => {
    const bytes = utf8((text || '').normalize('NFC'));
    if (bytes.length > TEXT_MAX_BYTES) throw new Error(`Chữ ${i + 1} dài quá ${TEXT_MAX_BYTES} byte.`);
    out.set(bytes, 162 + i * 48);
  });
  return out;
}

export function layoutPackets(design, buffer, mtu) {
  const size = Math.max(32, mtu - 10);
  const out = [];
  for (let at = 0; at < buffer.length; at += size) out.push(packet(0x24, 0xf0, design, lo(at), hi(at), buffer.subarray(at, at + size)));
  out.push(packet(0x24, 0xf1, design, lo(buffer.length), hi(buffer.length)));
  return out;
}

/** RGBA to the icon planes: 1 = black (or red), MSB first. red is null when the art has no red. */
export function packIcon(rgba, width, height) {
  if (width > 176 || height > 176) throw new Error('Biểu tượng tối đa 176×176.');
  const stride = Math.ceil(width / 8);
  const black = new Uint8Array(stride * height);
  const red = new Uint8Array(stride * height);
  let hasRed = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const [r, g, b, a] = [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]];
      if (a <= 127) continue;
      const at = y * stride + (x >> 3), bit = 0x80 >> (x & 7);
      if (r > 160 && r > 1.5 * g && r > 1.5 * b) { red[at] |= bit; hasRed = true; }
      else if (0.299 * r + 0.587 * g + 0.114 * b < 140) black[at] |= bit;
    }
  }
  const icon = { width, height, black, red: hasRed ? red : null };
  if (8 + (hasRed ? 2 : 1) * stride * height > 4096) throw new Error('Biểu tượng quá lớn, hãy thu nhỏ.');
  return icon;
}

export function iconPackets(design, { width, height, black, red }, mtu) {
  const data = packet(black, red || []);
  // The first packet has a 6-byte header, later ones 2; no write may exceed mtu.
  const first = Math.max(1, mtu - 6);
  const size = Math.max(16, mtu - 5);
  const out = [packet(0x25, 0x03, design, width, height, red ? 2 : 1, data.subarray(0, first))];
  for (let at = first; at < data.length; at += size) out.push(packet(0x25, 0x01, data.subarray(at, at + size)));
  return out;
}
