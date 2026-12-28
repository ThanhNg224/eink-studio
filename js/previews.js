// 400x300 sketches of the layouts the firmware draws by itself. They follow what each layout
// contains; the panel renders the real thing (exact fonts, holiday countdown, zodiac hours).

import { batteryLabel, clockText, panelLook } from './render.js';

const K = '#1B1D22', R = '#C62828', W = '#fff';
const WEEKDAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const HEADS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const CAN = ['Giáp', 'Ất', 'Bính', 'Đinh', 'Mậu', 'Kỷ', 'Canh', 'Tân', 'Nhâm', 'Quý'];
const CHI = ['Tý', 'Sửu', 'Dần', 'Mão', 'Thìn', 'Tỵ', 'Ngọ', 'Mùi', 'Thân', 'Dậu', 'Tuất', 'Hợi'];
const HOLIDAY = 'Đếm ngược ngày lễ';

// The Chinese calendar matches the Vietnamese one on all but a few days.
const lunarFormat = new Intl.DateTimeFormat('en-u-ca-chinese', { year: 'numeric', month: 'numeric', day: 'numeric' });

export function lunar(date) {
  const parts = lunarFormat.formatToParts(date);
  const part = type => parts.find(p => p.type === type).value;
  const year = Number(part('relatedYear'));
  const julian = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000) + 2440588;
  return {
    day: Number(part('day')),
    month: parseInt(part('month'), 10),
    leap: part('month').endsWith('bis'),
    yearName: `${CAN[(year + 6) % 10]} ${CHI[(year + 8) % 12]}`,
    dayName: `${CAN[(julian + 9) % 10]} ${CHI[(julian + 1) % 12]}`,
  };
}

const t = (x, y, s, size, { fill = K, anchor = 'middle', weight = 700 } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}" font-family="system-ui,sans-serif">${s}</text>`;
const digits = (x, y, s, size, fill = K) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="middle" font-weight="700" font-family="ui-monospace,Menlo,monospace" letter-spacing="-2">${s}</text>`;
/** Red part then black part, centred together. */
const duo = (x, y, red, rest, size) =>
  `<text x="${x}" y="${y}" font-size="${size}" text-anchor="middle" font-weight="700" font-family="system-ui,sans-serif"><tspan fill="${R}">${red}</tspan><tspan fill="${K}">${rest}</tspan></text>`;
const box = (x, y, w, h, fill = K, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`;
const frame = (x, y, w, h, stroke = K, sw = 2, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="none" stroke="${stroke}" stroke-width="${sw}"/>`;
const rule = (x1, y1, x2, y2, stroke = K, sw = 2) => `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${stroke}" stroke-width="${sw}"/>`;
const battery = (x, y, fill = K) => frame(x, y, 24, 12, fill, 2) + box(x + 24, y + 3, 3, 6, fill) + box(x + 3, y + 3, 15, 6, fill) +
  t(x - 4, y + 11, batteryLabel(), 12, { fill, anchor: 'end' });

/** Month grid. (x, y) is the centre of the first column's heading, or of the first row without one. */
function month(x, y, cw, rh, date, { heads = true, today = true, sub = false, size = Math.min(16, cw * .42) } = {}) {
  const first = (new Date(date.getFullYear(), date.getMonth(), 1).getDay() + 6) % 7;
  const count = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  let out = heads ? HEADS.map((head, i) => t(x + i * cw, y, head, size * .8, { fill: i > 4 ? R : K })).join('') : '';
  const top = heads ? y + rh : y;
  for (let d = 1; d <= count; d++) {
    const i = first + d - 1;
    const cx = x + (i % 7) * cw, cy = top + rh * Math.floor(i / 7);
    const current = today && d === date.getDate();
    if (current) out += `<circle cx="${cx}" cy="${cy - size * .35 + (sub ? 4 : 0)}" r="${Math.min(cw, rh) * (sub ? .52 : .46)}" fill="${R}"/>`;
    out += t(cx, cy, d, size, { fill: current ? W : i % 7 > 4 ? R : K });
    if (sub) out += t(cx, cy + size * .75, lunar(new Date(date.getFullYear(), date.getMonth(), d)).day, size * .6, { fill: current ? W : K, weight: 400 });
  }
  return out;
}

/** Black/red weekday header above a full-width grid with lunar days, ending above `bottom`. */
function calendar(top, bottom, size, now) {
  const weeks = Math.ceil(((new Date(now.getFullYear(), now.getMonth(), 1).getDay() + 6) % 7 + new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()) / 7);
  const rowHeight = (bottom - top - 24) / weeks;
  return box(8, top, 278, 24) + box(286, top, 106, 24, R) + HEADS.map((head, i) => t(36 + i * 55, top + 17, head, 13, { fill: W })).join('') +
    month(36, top + 24 + rowHeight * .55, 55, rowHeight, now, { heads: false, sub: true, size: Math.min(size, rowHeight * .45) });
}

function dial(cx, cy, r, now) {
  const at = (turn, len) => [cx + Math.sin(turn * 2 * Math.PI) * len, cy - Math.cos(turn * 2 * Math.PI) * len];
  const hand = (turn, len, sw) => rule(cx, cy, ...at(turn, len), K, sw);
  const numbers = r > 60
    ? Array.from({ length: 12 }, (_, i) => { const [x, y] = at((i + 1) / 12, r * .8); return t(x, y + r * .06, i + 1, r * .17, { fill: (i + 1) % 3 ? K : R }); }).join('')
    : '';
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${W}" stroke="${K}" stroke-width="4"/>${numbers}` +
    hand((now.getHours() % 12 + now.getMinutes() / 60) / 12, r * .5, 6) + hand(now.getMinutes() / 60, r * .75, 4) +
    `<circle cx="${cx}" cy="${cy}" r="5" fill="${R}"/>`;
}

const skyline = heights => heights.map((h, i) => box(i * 50 + 4, 250 - h, 42, h) +
  Array.from({ length: Math.floor(h / 16) }, (_, j) => box(i * 50 + 12, 258 - h + j * 16, 6, 6, W) + box(i * 50 + 32, 258 - h + j * 16, 6, 6, W)).join('')).join('');

const DRAW = {
  month: c => t(10, 24, `Tháng ${c.month} - ${c.year}`, 18, { anchor: 'start' }) + t(322, 24, `ÂL ${c.lunarDate} ${c.yearName}`, 14, { anchor: 'end' }) + battery(362, 8) +
    calendar(36, 298, 18, c.now),

  clockCalendar: c => frame(3, 3, 394, 294) + t(14, 30, c.full, 17, { fill: R, anchor: 'start' }) + t(236, 30, c.weekday, 16, { fill: R }) + battery(352, 16) + rule(3, 44, 397, 44) +
    dial(98, 137, 82, c.now) + month(220, 70, 27, 25, c.now, { size: 12 }) + rule(3, 228, 397, 228) + rule(140, 228, 140, 297) + rule(294, 228, 294, 297) +
    t(12, 254, c.yearName, 14, { fill: R, anchor: 'start' }) + t(12, 278, `Âm lịch ${c.lunarDate}`, 14, { fill: R, anchor: 'start' }) + t(217, 266, HOLIDAY, 12, { fill: R }) + t(346, 272, c.temp, 24),

  desk: c => box(0, 0, 400, 300) + box(8, 8, 146, 180, R, 14) + dial(81, 72, 52, c.now) + box(20, 136, 122, 38, W, 8) + digits(81, 165, c.time, 26) +
    digits(40, 250, c.day, 38, W) + t(114, 236, c.yearName, 12, { fill: W }) + battery(96, 252, W) + t(114, 282, `${c.lunarDate} ÂL`, 12, { fill: W }) +
    box(170, 8, 222, 284, W, 12) + t(380, 36, `${c.year}-${String(c.month).padStart(2, '0')}`, 17, { anchor: 'end' }) + rule(180, 52, 382, 52, K, 4) + month(188, 80, 31, 33, c.now, { size: 13 }),

  vietnamese: c => t(10, 24, c.full, 19, { fill: R, anchor: 'start' }) + t(10, 46, `Ngày ${c.dayName}`, 14, { anchor: 'start', weight: 400 }) + t(10, 64, `Năm ${c.yearName}`, 14, { anchor: 'start', weight: 400 }) + battery(362, 8) +
    calendar(72, 282, 16, c.now) + t(10, 296, 'Tiết khí trong tháng', 11, { anchor: 'start', weight: 400 }),

  digital: c => t(10, 28, `${c.weekday}, ${c.full}`, 17, { anchor: 'start' }) + battery(362, 16) + rule(10, 40, 390, 40) +
    digits(200, 150, c.time, 100) + duo(200, 204, `Âm lịch ${c.lunarDate}`, ` - Ngày ${c.dayName} - Năm ${c.yearName}`, 13) +
    rule(10, 248, 390, 248, K, 1) + t(10, 280, c.temp, 14, { anchor: 'start' }) + t(216, 280, HOLIDAY, 14, { fill: R }),

  analog: c => t(10, 22, c.temp, 14, { anchor: 'start' }) + battery(362, 8) + dial(200, 142, 118, c.now) +
    duo(200, 288, c.weekday, ` - ${c.full} - Âm lịch ${c.lunarDate}`, 15),

  tearOff: c => box(0, 0, 400, 50, R) + t(200, 33, `Tháng ${c.month} - ${c.year}`, 19, { fill: W }) + battery(362, 19, W) + t(200, 160, c.day, 104, { fill: R }) + t(200, 196, c.weekday, 18) +
    rule(70, 210, 330, 210) + duo(200, 242, `Âm lịch ${c.lunarDate}`, ` - Ngày ${c.dayName} - Năm ${c.yearName}`, 14) + t(200, 270, HOLIDAY, 14, { fill: R }),

  week: c => t(10, 26, `Tháng ${c.month} - ${c.year}`, 17, { anchor: 'start' }) + t(160, 26, `Âm lịch tháng ${c.lunarMonth}`, 16, { fill: R, anchor: 'start' }) + battery(362, 13) + rule(10, 42, 390, 42) +
    c.week.map((d, i) => {
      const x = 10 + i * 55, on = d.toDateString() === c.now.toDateString();
      return (on ? box(x, 58, 50, 150, R, 8) : frame(x, 58, 50, 150, K, 2, 8)) + t(x + 25, 84, HEADS[i], 14, { fill: on ? W : i > 4 ? R : K }) +
        t(x + 25, 145, d.getDate(), 22, { fill: on ? W : K }) + t(x + 25, 188, lunar(d).day, 12, { fill: on ? W : K, weight: 400 });
    }).join('') +
    rule(10, 222, 390, 222, K, 1) + t(200, 252, HOLIDAY, 15, { fill: R }) + t(200, 282, `${c.temp} - Ngày ${c.dayName}`, 14),

  clockMonth: c => digits(100, 54, c.time, 50) + battery(362, 6) + t(390, 36, c.weekday, 14, { fill: R, anchor: 'end' }) + t(390, 56, c.full, 17, { anchor: 'end' }) +
    t(390, 72, `Âm lịch ${c.lunarDate} - ${c.temp}`, 12, { anchor: 'end', weight: 400 }) + rule(10, 80, 390, 80) + month(36, 98, 55, 31, c.now, { sub: true, size: 13 }),

  dialCard: c => dial(112, 150, 98, c.now) + rule(226, 20, 226, 280) + t(312, 56, c.weekday, 17, { fill: R }) + t(312, 148, c.day, 76) +
    t(312, 188, `Tháng ${c.month} - ${c.year}`, 15) + t(312, 212, `Âm lịch ${c.lunarDate}`, 14, { fill: R }) + t(312, 236, `Ngày ${c.dayName}`, 14) +
    rule(240, 254, 384, 254, K, 1) + t(244, 280, c.temp, 13, { anchor: 'start' }) + battery(354, 268),

  minimal: c => t(200, 76, c.weekday, 34) + t(200, 186, `${c.day}.${c.month}`, 90, { fill: R }) + t(200, 228, `${c.year} - Âm lịch ${c.lunarDate} - Năm ${c.yearName}`, 15) + battery(188, 256),

  perpetual: c => box(0, 0, 176, 46, R) + t(88, 29, `Tháng ${c.month} - ${c.year}`, 15, { fill: W }) + rule(178, 0, 178, 300, K, 3) + t(88, 140, c.day, 92, { fill: R }) +
    t(88, 180, c.weekday, 15) + t(88, 206, `Âm lịch ${c.lunarDate}`, 14, { fill: R }) + t(88, 228, 'Tiết khí', 13) +
    t(190, 28, `Ngày ${c.dayName}`, 16, { anchor: 'start' }) + battery(362, 15) + rule(190, 42, 390, 42, K, 1) +
    t(190, 70, 'Giờ hoàng đạo', 15, { fill: R, anchor: 'start' }) + rule(190, 172, 390, 172, K, 1) + t(190, 196, 'Giờ hắc đạo', 15, { anchor: 'start' }) +
    [0, 1, 2].map(i => box(190, 90 + i * 24, 80, 8, R) + box(292, 90 + i * 24, 80, 8, R) + box(190, 216 + i * 24, 80, 8) + box(292, 216 + i * 24, 80, 8)).join(''),

  lunarSolar: c => box(0, 0, 400, 44) + t(12, 30, c.time, 22, { fill: W, anchor: 'start' }) + t(200, 30, c.weekday, 22, { fill: W }) + battery(362, 16, W) + rule(200, 58, 200, 256) +
    t(100, 80, 'DƯƠNG LỊCH', 15) + t(100, 170, c.day, 84) + t(100, 208, `Tháng ${c.month}`, 22) + t(100, 236, `Năm ${c.year}`, 15) +
    t(300, 80, 'ÂM LỊCH', 15, { fill: R }) + t(300, 170, c.lunarDay, 84, { fill: R }) + t(300, 208, `Tháng ${c.lunarMonth}`, 22, { fill: R }) + t(300, 236, `Năm ${c.yearName}`, 15) +
    t(200, 284, 'Hôm nay: ngày lễ (nếu có)', 13),

  twoMonths: c => t(10, 24, `Hôm nay: ${c.weekday} ${c.day}/${c.month} - Âm lịch ${c.lunarDate}`, 14, { anchor: 'start' }) + battery(362, 8) + rule(200, 44, 200, 272, K, 1) +
    t(102, 58, `Tháng ${c.month}`, 15, { fill: R }) + month(18, 82, 28, 30, c.now, { size: 12 }) +
    t(300, 58, `Tháng ${c.nextMonth.getMonth() + 1}`, 15) + month(216, 82, 28, 30, c.nextMonth, { today: false, size: 12 }) + t(200, 292, `Tiết khí - ${HOLIDAY}`, 12, { fill: R }),

  year: c => duo(200, 24, '', `Năm ${c.year} - ${c.yearName}`, 17) + battery(362, 8) + Array.from({ length: 12 }, (_, m) => {
    const x = 12 + (m % 4) * 97, y = 46 + Math.floor(m / 4) * 84, current = m + 1 === c.month;
    const first = (new Date(c.year, m, 1).getDay() + 6) % 7, count = new Date(c.year, m + 1, 0).getDate();
    return t(x + 39, y, `Tháng ${m + 1}`, 10, { fill: current ? R : K }) + Array.from({ length: count }, (_, d) => {
      const i = first + d;
      return t(x + (i % 7) * 13, y + 12 + Math.floor(i / 7) * 11, d + 1, 8, { fill: (current && d + 1 === c.day) || i % 7 > 4 ? R : K, weight: current && d + 1 === c.day ? 900 : 400 });
    }).join('') + (current ? frame(x - 8, y - 12, 94, 82, R) : '');
  }).join(''),

  thermometer: c => t(10, 26, `${c.weekday}, ${c.full} - Âm lịch ${c.lunarDate}`, 14, { anchor: 'start' }) + battery(362, 13) + rule(10, 40, 390, 40) +
    digits(140, 140, c.temp, 72) + frame(300, 62, 26, 130, K, 4, 13) + `<circle cx="313" cy="200" r="24" fill="${R}"/>` + box(308, 110, 10, 80, R) +
    rule(10, 224, 390, 224, K, 1) + t(200, 252, 'Cao nhất / thấp nhất hôm nay', 14) + digits(200, 284, c.time, 24),

  note: c => t(10, 26, `${c.weekday}, ${c.full} - ${c.time}`, 14, { anchor: 'start' }) + battery(362, 13) + rule(10, 40, 390, 40) +
    frame(30, 66, 340, 170, R, 3) + box(30, 66, 340, 32, R) + t(200, 88, 'GHI CHÚ', 15, { fill: W }) + t(200, 160, 'Nội dung ghi chú', 22) + t(200, 192, 'bạn đã gửi', 22) +
    t(200, 276, `Âm lịch ${c.lunarDate} - Ngày ${c.dayName} - ${HOLIDAY}`, 12),

  sunset: c => box(0, 0, 400, 116) + box(112, 16, 176, 92, W) + digits(200, 68, c.time, 48) + t(200, 96, `${c.day}/${c.month} - ÂL ${c.lunarDate} - ${c.temp}`, 11) + box(40, 56, 48, 10, W) + box(316, 34, 36, 10, W) +
    `<path d="M0 250L70 160L100 176L150 140L215 210L260 168L300 180L340 162L400 230V250Z" fill="${R}"/><path d="M131 155L150 140L169 162L150 154Z" fill="${W}"/>` +
    box(0, 250, 400, 8) + box(0, 270, 400, 30) + Array.from({ length: 10 }, (_, i) => `<path d="M${22 + i * 40} 214L${36 + i * 40} 250H${8 + i * 40}Z" fill="${K}"/>` + box(10 + i * 40, 284, 20, 4, W)).join(''),

  city: c => digits(200, 70, c.time, 66) + box(120, 90, 160, 34, W) + frame(120, 90, 160, 34) + t(200, 113, `${String(c.day).padStart(2, '0')}-${String(c.month).padStart(2, '0')}-${c.year}`, 16) +
    t(200, 142, `Âm lịch ${c.lunarDate}`, 13) + skyline([70, 96, 84, 100, 56, 92, 104, 66]) + box(0, 250, 400, 26, R) + box(0, 276, 400, 24) + t(62, 268, c.temp, 12, { fill: W }),

  custom: () => frame(20, 20, 360, 260, K, 3) + box(50, 56, 140, 60) + box(220, 56, 130, 20, R) + box(50, 170, 300, 16) + t(200, 242, 'Thiết kế của bạn', 18),

  timetable: () => box(16, 16, 368, 40, R) + t(200, 43, 'THỜI KHÓA BIỂU', 18, { fill: W }) +
    Array.from({ length: 7 }, (_, i) => rule(16 + i * 61.3, 56, 16 + i * 61.3, 284)).join('') +
    Array.from({ length: 6 }, (_, i) => rule(16, 56 + i * 45.6, 384, 56 + i * 45.6)).join(''),
};

/** What each layout puts on the panel, for the picker: thumbnails are too small to read. */
export const CONTENTS = {
  month: 'Lịch tháng, âm lịch',
  clockCalendar: 'Giờ, lịch, âm lịch, ngày lễ, °C',
  desk: 'Giờ, lịch tháng, âm lịch',
  vietnamese: 'Lịch tháng, âm lịch, can chi',
  digital: 'Giờ, ngày, âm lịch, ngày lễ, °C',
  analog: 'Giờ, ngày, âm lịch, °C',
  tearOff: 'Ngày, âm lịch, ngày lễ',
  week: 'Tuần, âm lịch, ngày lễ, °C',
  clockMonth: 'Giờ, lịch tháng, âm lịch, °C',
  dialCard: 'Giờ, ngày, âm lịch, °C',
  minimal: 'Ngày, âm lịch',
  perpetual: 'Ngày, âm lịch, giờ tốt xấu',
  lunarSolar: 'Giờ, ngày dương và âm, ngày lễ',
  twoMonths: 'Hai tháng, âm lịch, ngày lễ',
  year: 'Lịch cả năm, can chi',
  thermometer: '°C, giờ, âm lịch',
  note: 'Ghi chú, giờ, âm lịch, ngày lễ',
  sunset: 'Giờ, ngày, âm lịch, °C',
  city: 'Giờ, ngày, âm lịch, °C',
  custom: 'Chỉ những gì bạn đặt vào',
  timetable: 'Bảng bạn nhập',
};

/** SVG markup for a preview kind (see LAYOUTS in protocol.js). */
export function previewSvg(kind, { now = new Date() } = {}) {
  const today = lunar(now);
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7);
  const lunarMonth = `${today.month}${today.leap ? ' nhuận' : ''}`;
  const context = {
    now,
    day: now.getDate(),
    month: now.getMonth() + 1,
    year: now.getFullYear(),
    full: `${now.getDate()}/${now.getMonth() + 1}/${now.getFullYear()}`,
    weekday: WEEKDAYS[now.getDay()],
    time: clockText(now),
    temp: `${panelLook.temp ?? '--'}°C`,
    lunarDay: today.day,
    lunarMonth,
    lunarDate: `${today.day}/${lunarMonth}`,
    yearName: today.yearName,
    dayName: today.dayName,
    week: Array.from({ length: 7 }, (_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)),
    nextMonth: new Date(now.getFullYear(), now.getMonth() + 1, 1),
  };
  return `<svg viewBox="0 0 400 300" role="img" aria-hidden="true">${box(0, 0, 400, 300, W)}${(DRAW[kind] || DRAW.custom)(context)}</svg>`;
}
