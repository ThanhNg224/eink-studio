// Designer widgets (docs/protocol.md §7): metadata, boxes, starting templates and an approximate preview.
import { createCanvas, loadImage, snap, batteryLabel, clockText, panelLook, INK, RED, PAPER, FONT } from './render.js';
import { WIDTH, HEIGHT } from './protocol.js';
import { drawIcon } from './icons.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const scale = size => clamp(Math.round(size / 16), 1, 3);

const STEPS = { label: 'Cỡ', options: [[16, 'Nhỏ'], [32, 'Vừa'], [48, 'Lớn']] };
const range = (key, label, min, max, step = 1) => ({ key, label, min, max, step });
const WH = [range('size', 'Rộng', 5, 100), range('param', 'Cao', 1, 100)];
const LINE = [range('size', 'Dài', 1, 100), range('param', 'Độ dày', 1, 4)];

/** Text widgets whose width grows with the size step: type -> [name, width at 1x, sample]. */
const LABELS = {
  4: ['Nhiệt độ', 50, () => `${panelLook.temp ?? 28}°C`],
  5: ['Thứ, ngày tháng', 195, d => `${weekday(d)}, ${date(d)}`],
  6: ['Âm lịch + can chi', 195, () => 'Âm Lịch 17/11 - Bính Ngọ'],
  15: ['Thứ', 100, d => weekday(d)],
  16: ['Ngày dương', 110, d => date(d)],
  22: ['Tháng - năm', 125, d => `Tháng ${d.getMonth() + 1} - ${d.getFullYear()}`],
  25: ['Ngày can chi', 135, () => 'Ngày Giáp Tý'],
  26: ['Năm can chi', 125, () => 'Năm Bính Ngọ'],
  32: ['Nhiệt cao / thấp', 205, () => 'Cao 31°C - Thấp 24°C'],
  33: ['Âm lịch ngắn', 115, () => 'Âm Lịch 17/11'],
};
const TEXT_TYPES = [8, 9, 11, 12, 13, 14];
const MINUTE_TYPES = [1, 2, 4, 32];
export const textIndex = type => TEXT_TYPES.indexOf(type);

const OTHER = {
  1: 'Đồng hồ số', 2: 'Đồng hồ kim', 3: 'Pin', 7: 'Lịch tháng', 10: 'Biểu tượng', 17: 'Kẻ ngang', 18: 'Kẻ dọc',
  19: 'Khung / khối', 20: 'Số ngày cỡ lớn', 21: 'Ngày.tháng cỡ lớn', 23: 'Đếm ngược ngày lễ', 24: 'Âm lịch đầy đủ',
  27: 'Lịch tháng âm dương', 28: 'Dải 7 ngày', 29: 'Lịch 12 tháng', 30: 'Giờ hoàng đạo', 34: 'Lịch tháng sau',
};
export const widgetName = type => (textIndex(type) >= 0 ? `Chữ ${textIndex(type) + 1}` : LABELS[type]?.[0] ?? OTHER[type]);

export const GROUPS = [
  ['Giờ và ngày', [1, 2, 15, 16, 5, 22, 20, 21, 23]],
  ['Âm lịch', [33, 6, 24, 25, 26, 30]],
  ['Lịch', [7, 34, 27, 28, 29]],
  ['Chữ và hình', [...TEXT_TYPES, 10]],
  ['Đường và khung', [17, 18, 19]],
  ['Pin và thời tiết', [3, 4, 32]],
];

/** Which controls apply to a type. */
export function options(type) {
  const isText = textIndex(type) >= 0;
  const label = type in LABELS;
  let sizes = [];
  if (label || isText || type === 10 || type === 34) sizes = [STEPS];
  else if (type === 1) sizes = [range('size', 'Cỡ', 8, 64, 8)];
  else if (type === 2) sizes = [range('size', 'Cỡ', 5, 60)];
  else if (type === 7) sizes = [range('size', 'Cỡ', 10, 36)];
  else if (type === 17 || type === 18) sizes = LINE;
  else if ([19, 27, 28].includes(type)) sizes = WH;
  let colors = [0, 1];
  if (MINUTE_TYPES.includes(type) || type === 10 || type === 23) colors = [];
  else if (label || isText) colors = [0, 1, 2];
  return { sizes, colors, align: label || isText, bold: label && type !== 3, filled: type === 19, blackOnly: MINUTE_TYPES.includes(type) };
}

export function create(type) {
  const size = { 1: 32, 2: 16, 3: 16, 7: 16, 17: 50, 18: 40, 19: 40, 27: 75, 28: 90 }[type] ?? ([20, 21, 23, 24, 29, 30].includes(type) ? 0 : 16);
  const param = { 17: 2, 18: 2, 19: 20, 27: 45, 28: 20 }[type] ?? 0;
  return { type, size, flags: 0, param, x: 0, y: 0 };
}

/** env: {texts, icon: {w,h}|null} */
function dimensions({ type, size, param }, env) {
  const k = scale(size);
  if (textIndex(type) >= 0) return [8 * (env.texts[textIndex(type)] || widgetName(type)).length * k, 16 * k];
  if (type in LABELS) {
    const width = LABELS[type][1] * k;
    return [type === 5 || type === 6 ? Math.min(396, width) : width, 16 * k]; // only these two are capped by the panel
  }
  switch (type) {
    case 1: { const c = clamp(Math.round((size + 4) / 8), 1, 8); return [46 * c + 8, 20 * c + 4]; }
    case 2: { const r = clamp(Math.round(40 * size / 16), 12, 150); return [2 * r, 2 * r]; }
    case 3: return [88, 14];
    case 7: case 34: return [clamp(Math.round(180 * size / 16), 112, 400), 6 * clamp(Math.round(26 * size / 16), 12, 60) + 14];
    case 10: return env.icon ? [env.icon.w * k, env.icon.h * k] : [48 * k, 48 * k];
    case 17: return [4 * size, param];
    case 18: return [param, 4 * size];
    case 19: case 27: case 28: return [4 * size, 4 * param];
    case 20: return [72, 92];
    case 21: return [210, 92];
    case 23: return [225, 16];
    case 24: return [340, 16];
    case 29: return [388, 265];
    case 30: return [200, 200];
    default: return [48, 16];
  }
}

/** Fraction of the width that lies left of x. */
const anchor = w => (w.type === 23 || w.type === 24 ? 0.5 : ((w.flags >> 2) & 3) / 2);

export function box(widget, env) {
  const [w, h] = dimensions(widget, env);
  return { x: Math.round(widget.x - w * anchor(widget)), y: widget.y, w, h };
}

/** Put the box's top-left corner at (left, top), kept on the panel. */
export function place(widget, left, top, env) {
  const [w, h] = dimensions(widget, env);
  widget.x = clamp(Math.round(clamp(left, 0, Math.max(0, WIDTH - w)) + w * anchor(widget)), 0, WIDTH); // oversized drafts stay savable
  widget.y = Math.round(clamp(top, 0, Math.max(0, HEIGHT - h)));
  return widget;
}

/** False when the widget is wider or taller than the panel. */
export function fits(widget, env) {
  const [w, h] = dimensions(widget, env);
  return w <= WIDTH && h <= HEIGHT;
}

// ---- Templates ----

const at = (type, x, y, extra = {}) => ({ ...create(type), x, y, ...extra });
const RED_FLAG = 1, WHITE_FLAG = 2, CENTER = 4, RIGHT = 8, FILLED = 0x10;

// A picture on the left; 224 px remain on the right, enough for the 220 px date at 2×.
const SIDE = { x: 0, y: 0, w: 176, h: 300 };
const BESIDE_PHOTO = [
  at(1, 192, 28, { size: 24 }), at(15, 288, 130, { size: 32, flags: CENTER | RED_FLAG }), at(16, 288, 170, { size: 32, flags: CENTER }),
  at(17, 208, 212, { size: 40, flags: RED_FLAG }), at(4, 244, 228, { flags: CENTER }), at(3, 280, 229), at(8, 288, 264, { flags: CENTER | 0x20 }),
];

/** Ready-made lines offered when sending a template with one line of text. */
export const QUOTES = ['Đi làm vì đam mê!', 'Cố lên, sắp cuối tuần rồi!', 'Uống đủ nước nhé!', 'Bình tĩnh mà sống', 'Tiền về như nước!', 'Hôm nay trời đẹp quá!'];

/** Text widgets sized for their place: a line wider than `room` px drops to a smaller size. */
export function fitTexts(widgets, texts, room) {
  return widgets.map(widget => {
    const i = textIndex(widget.type);
    if (i < 0) return { ...widget };
    const from = scale(widget.size);
    let k = from;
    while (k > 1 && 8 * texts[i].length * k > room) k--;
    return k === from ? { ...widget } : { ...widget, size: 16 * k, y: widget.y + 8 * (from - k) };
  });
}

const sixTexts = texts => Array.from({ length: 6 }, (_, i) => texts?.[i] || '');

/** The template that placed this text widget, or undefined once it was moved or restyled. */
export function templateOf(design, widget) {
  const texts = sixTexts(design.texts);
  return TEMPLATES.find(t => t.texts.length && fitTexts(t.widgets, texts, t.room)
    .some(w => w.type === widget.type && ['size', 'flags', 'param', 'x', 'y'].every(k => w[k] === widget[k])));
}

/** A copy of the design with new lines; text a template placed is resized to fit them. */
export function retext(design, texts) {
  const widgets = design.widgets.map(widget => {
    const t = textIndex(widget.type) >= 0 && templateOf(design, widget);
    return t ? fitTexts(t.widgets, sixTexts(texts), t.room).find(w => w.type === widget.type) : widget;
  });
  return { ...design, texts, widgets };
}

// No month grids and no lunar calendar: the day and the month are enough.
// `room` is the width in px each line of text may take.
export const TEMPLATES = [
  {
    name: 'Bảng thông tin', note: 'Giờ, ngày, ngày lễ, pin, nhiệt độ, khẩu hiệu', frame: 0, texts: ['Đi làm vì đam mê!'], room: 308, icon: () => drawIcon('coffee'),
    widgets: [
      at(19, 0, 0, { size: 100, param: 12, flags: FILLED | RED_FLAG }), at(15, 14, 8, { size: 32, flags: WHITE_FLAG }), at(16, 386, 16, { flags: RIGHT | WHITE_FLAG }),
      at(1, 10, 60), at(19, 260, 58, { size: 32, param: 27 }), at(4, 324, 70, { size: 32, flags: CENTER }), at(17, 284, 114, { size: 20, param: 1 }), at(3, 280, 132),
      at(17, 10, 178, { size: 95, param: 3, flags: RED_FLAG }), at(23, 200, 192),
      at(19, 10, 220, { size: 95, param: 18 }), at(10, 24, 236), at(8, 222, 240, { size: 32, flags: CENTER }),
    ],
  },
  {
    name: 'Ảnh và giờ', note: 'Ảnh của bạn bên trái; giờ, ngày, pin, nhiệt độ', frame: 0, texts: ['Đi làm vì đam mê!'], room: 216,
    photo: SIDE, widgets: BESIDE_PHOTO,
  },
  {
    name: 'Pixel art và giờ', note: 'Pixel art bên trái, giữ nét; giờ, ngày, pin, nhiệt độ', frame: 0, texts: ['Đi làm vì đam mê!'], room: 216,
    photo: { ...SIDE, pixel: true }, widgets: BESIDE_PHOTO,
  },
  {
    name: 'Giờ thật to', note: 'Giờ, thứ ngày, ngày lễ, pin, nhiệt độ', frame: 2, texts: [],
    widgets: [
      at(1, 12, 14, { size: 64 }), at(23, 200, 188), at(17, 40, 214, { size: 80, flags: RED_FLAG }),
      at(5, 200, 224, { size: 32, flags: CENTER | RED_FLAG }), at(4, 20, 266), at(3, 292, 267),
    ],
  },
  {
    name: 'Tờ lịch ngày', note: 'Ngày lớn, giờ, ngày lễ, pin, nhiệt độ', frame: 1, texts: ['Chúc bạn một ngày vui'], room: 384,
    widgets: [
      at(19, 12, 12, { size: 38, param: 11, flags: FILLED | RED_FLAG }), at(19, 12, 12, { size: 38, param: 55 }), at(15, 88, 26, { flags: CENTER | WHITE_FLAG }),
      at(20, 52, 76, { flags: RED_FLAG }), at(22, 88, 196, { flags: CENTER }),
      at(1, 186, 30, { size: 24 }), at(17, 188, 132, { size: 47, flags: RED_FLAG }), at(4, 282, 150, { size: 32, flags: CENTER }), at(3, 238, 200),
      at(23, 200, 250), at(8, 200, 274, { flags: CENTER }),
    ],
  },
  {
    name: 'Giờ và ngày', note: 'Giờ, thứ, ngày', frame: 0, texts: [],
    widgets: [at(1, 12, 30, { size: 64 }), at(15, 200, 212, { size: 32, flags: CENTER | RED_FLAG }), at(16, 200, 250, { size: 32, flags: CENTER })],
  },
  { name: 'Chỉ giờ', note: 'Chỉ đồng hồ', frame: 0, texts: [], widgets: [at(1, 12, 68, { size: 64 })] },
  {
    name: 'Lời nhắc', note: 'Hai dòng chữ, giờ, ngày', frame: 0, texts: ['Nhắc việc hôm nay', 'Uống đủ nước nhé!'], room: 384,
    widgets: [at(19, 0, 0, { size: 100, param: 14, flags: FILLED | RED_FLAG }), at(8, 200, 12, { size: 32, flags: CENTER | WHITE_FLAG }), at(9, 200, 76, { size: 32, flags: CENTER }), at(17, 40, 118, { size: 80 }), at(1, 81, 134, { size: 32 }), at(5, 200, 264, { flags: CENTER })],
  },
];

/** Stands in for the photo until one is picked. */
export function photoPlaceholder({ x, y, w, h, pixel }) {
  const { canvas, ctx } = createCanvas();
  ctx.strokeStyle = ctx.fillStyle = INK;
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 8, y + 8, w - 16, h - 16);
  ctx.beginPath();
  [[0.1, 0.7], [0.35, 0.45], [0.52, 0.6], [0.68, 0.48], [0.9, 0.7]].forEach(([px, py]) => ctx.lineTo(x + px * w, y + py * h));
  ctx.fill();
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.arc(x + w * 0.68, y + h * 0.28, Math.min(w, h) * 0.09, 0, 2 * Math.PI);
  ctx.fill();
  text(ctx, pixel ? 'Pixel art' : 'Ảnh của bạn', x + w / 2, y + h * 0.82, 20, { weight: 700, color: INK, maxWidth: w - 24 });
  return canvas;
}

/** A template as an editable design plus what draw() needs to preview it. */
export function fromTemplate(t) {
  const art = t.icon?.();
  const texts = [...t.texts];
  return {
    design: { frame: t.frame, widgets: structuredClone(t.widgets), texts, bg: null, photo: t.photo ? { ...t.photo } : null, icon: art ? { url: art.toDataURL(), w: art.width, h: art.height } : null },
    env: { texts, bg: t.photo ? photoPlaceholder(t.photo) : null, icon: art ? { w: art.width, h: art.height, image: art } : null },
  };
}

/** A canvas showing a saved design, repainted once its pictures have loaded. */
export function designCanvas(design) {
  const { canvas, ctx } = createCanvas();
  const env = { texts: design.texts || [], bg: design.photo ? photoPlaceholder(design.photo) : null, icon: null };
  paintDesign(ctx, design, env);
  Promise.all([design.bg, design.icon?.url].map(url => (url ? loadImage(url) : null))).then(([bg, image]) => {
    if (bg) env.bg = bg;
    env.icon = image ? { w: design.icon.w, h: design.icon.h, image } : null;
    paintDesign(ctx, design, env);
  }).catch(() => {}); // the designer screen reports unreadable pictures
  return canvas;
}

/** A new canvas showing the template. */
export function templatePreview(t) {
  const { canvas, ctx } = createCanvas();
  const { design, env } = fromTemplate(t);
  paintDesign(ctx, design, env);
  canvas.setAttribute('aria-hidden', 'true');
  return canvas;
}

// ---- Preview ----

const WEEKDAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const SHORT = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const pad = n => String(n).padStart(2, '0');
const weekday = d => WEEKDAYS[d.getDay()];
const date = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;

function text(ctx, s, x, y, size, { align = 'center', weight = 500, color, maxWidth } = {}) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  if (color) ctx.fillStyle = color;
  ctx.fillText(s, x, y, maxWidth); // squeezes rather than truncates
}

const SEGMENTS = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];
function sevenSegment(ctx, x, y, c, value) {
  const w = 9 * c, h = 20 * c, t = Math.max(2, Math.round(1.8 * c)), half = h / 2;
  const bars = { a: [0, 0, w, t], g: [0, half - t / 2, w, t], d: [0, h - t, w, t], f: [0, 0, t, half], b: [w - t, 0, t, half], e: [0, half, t, half], c: [w - t, half, t, half] };
  [...value].forEach((digit, i) => {
    const left = x + [0, 11, 26, 37][i] * c;
    for (const s of SEGMENTS[digit]) ctx.fillRect(left + bars[s][0], y + bars[s][1], bars[s][2], bars[s][3]);
  });
  for (const dy of [6, 12]) ctx.fillRect(x + 22 * c, y + dy * c, t, t);
}

function month(ctx, { x, y, w, h }, color, first, today) {
  const cw = w / 7, rh = (h - 14) / 6, size = Math.min(rh * 0.7, cw * 0.55);
  SHORT.forEach((s, i) => text(ctx, s, x + cw * (i + 0.5), y + 7, 11, { weight: 700, color: i === 6 ? RED : color }));
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  for (let d = 1; d <= days; d++) {
    const i = offset + d - 1;
    const cx = x + cw * (i % 7), cy = y + 14 + rh * Math.floor(i / 7);
    if (d === today) { ctx.fillStyle = RED; ctx.fillRect(cx + 1, cy, cw - 2, rh); }
    text(ctx, String(d), cx + cw / 2, cy + rh / 2, size, { color: d === today ? PAPER : color });
  }
}

/** Draw one widget roughly the way the panel would. env: {texts, icon: {w,h,image}|null} */
export function draw(ctx, widget, env, now = new Date()) {
  const b = box(widget, env);
  const { x, y, w, h } = b;
  const { type, flags } = widget;
  const color = options(type).blackOnly ? INK : [INK, RED, PAPER, INK][flags & 3];
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  const index = textIndex(type);
  if (index >= 0 || type in LABELS) {
    const align = ['left', 'center', 'right'][(flags >> 2) & 3] || 'left';
    const value = index >= 0 ? env.texts[index] || widgetName(type) : LABELS[type][2](now);
    ctx.font = `${index >= 0 || flags & 0x20 ? 700 : 500} ${h}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(value, x + w * anchor(widget), y + h / 2, w);
  } else if (type === 1) {
    sevenSegment(ctx, x + 4, y + 2, (w - 8) / 46, clockText(now).replace(':', ''));
  } else if (type === 2) {
    const r = w / 2, cx = x + r, cy = y + r;
    ctx.lineWidth = Math.max(2, r / 18);
    ctx.beginPath(); ctx.arc(cx, cy, r - ctx.lineWidth / 2, 0, 2 * Math.PI); ctx.stroke();
    for (const [turn, length] of [[(now.getHours() % 12 + now.getMinutes() / 60) / 12, 0.5], [now.getMinutes() / 60, 0.75]]) {
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.sin(turn * 2 * Math.PI) * r * length, cy - Math.cos(turn * 2 * Math.PI) * r * length); ctx.stroke();
    }
  } else if (type === 3) {
    ctx.strokeRect(x + 0.5, y + 1.5, 26, 11); ctx.fillRect(x + 28, y + 4, 2, 6); ctx.fillRect(x + 3, y + 4, 17, 6);
    text(ctx, batteryLabel(), x + 34, y + 8, 13, { align: 'left' });
  } else if (type === 7 || type === 34) {
    const next = type === 34 ? 1 : 0;
    month(ctx, b, color, new Date(now.getFullYear(), now.getMonth() + next, 1), next ? 0 : now.getDate());
  } else if (type === 10) {
    if (env.icon) { ctx.imageSmoothingEnabled = false; ctx.drawImage(env.icon.image, x, y, w, h); }
    else { ctx.setLineDash([4, 3]); ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1); text(ctx, 'Hình', x + w / 2, y + h / 2, 13); }
  } else if (type === 17 || type === 18) {
    ctx.fillRect(x, y, w, h);
  } else if (type === 19) {
    if (flags & 0x10) ctx.fillRect(x, y, w, h);
    else ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  } else if (type === 20 || type === 21) {
    const value = type === 20 ? String(now.getDate()) : `${pad(now.getDate())}.${pad(now.getMonth() + 1)}`;
    text(ctx, value, x + w / 2, y + h / 2, type === 20 ? 88 : 84, { weight: 700, maxWidth: w });
  } else if (type === 23) {
    text(ctx, 'Còn 7 ngày đến Tết Dương lịch', x + w / 2, y + 8, 15, { maxWidth: w });
  } else if (type === 24) {
    text(ctx, 'Ngày 17 tháng 11 - Giáp Tý, Bính Ngọ', x + w / 2, y + 8, 15, { color: RED, maxWidth: w });
  } else if (type === 27) {
    ctx.fillRect(x, y, w, 16);
    SHORT.forEach((s, i) => text(ctx, s, x + w / 7 * (i + 0.5), y + 8, 11, { color: PAPER }));
    const offset = (new Date(now.getFullYear(), now.getMonth(), 1).getDay() + 6) % 7;
    const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const rh = (h - 16) / 6;
    for (let d = 1; d <= days; d++) {
      const i = offset + d - 1, cx = x + w / 7 * (i % 7 + 0.5), cy = y + 16 + rh * Math.floor(i / 7);
      text(ctx, String(d), cx, cy + rh * 0.35, Math.min(16, rh * 0.6), { weight: 700, color: d === now.getDate() ? RED : color });
      text(ctx, String((d + 12) % 30 + 1), cx, cy + rh * 0.78, Math.min(10, rh * 0.35));
    }
  } else if (type === 28) {
    const monday = now.getDate() - (now.getDay() + 6) % 7;
    SHORT.forEach((s, i) => {
      const day = new Date(now.getFullYear(), now.getMonth(), monday + i).getDate();
      const cx = x + w / 7 * i, today = day === now.getDate();
      ctx.fillStyle = today ? RED : color;
      ctx.strokeStyle = color;
      if (today) ctx.fillRect(cx + 1, y, w / 7 - 2, h); else ctx.strokeRect(cx + 1.5, y + 0.5, w / 7 - 3, h - 1);
      text(ctx, s, cx + w / 14, y + h * 0.28, Math.min(14, h * 0.25), { color: today ? PAPER : color });
      text(ctx, String(day), cx + w / 14, y + h * 0.68, Math.min(28, h * 0.4), { weight: 700 });
    });
  } else if (type === 29) {
    for (let i = 0; i < 12; i++) {
      const cx = x + (i % 4) * (w / 4), cy = y + Math.floor(i / 4) * (h / 3);
      ctx.strokeStyle = color;
      ctx.strokeRect(cx + 3.5, cy + 3.5, w / 4 - 7, h / 3 - 7);
      text(ctx, `Tháng ${i + 1}`, cx + w / 8, cy + 16, 13, { weight: 700, color: i === now.getMonth() ? RED : color });
    }
  } else if (type === 30) {
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    [['Giờ hoàng đạo', ['Tý (23-1)', 'Sửu (1-3)', 'Mão (5-7)']], ['Giờ hắc đạo', ['Dần (3-5)', 'Thìn (7-9)', 'Tỵ (9-11)']]].forEach(([title, hours], col) => {
      const cx = x + w * (col ? 0.75 : 0.25);
      text(ctx, title, cx, y + 18, 12, { weight: 700, color: col ? color : RED });
      hours.forEach((s, i) => text(ctx, s, cx, y + 46 + i * 24, 13, { color }));
    });
  }
  ctx.restore();
}

/** The whole design as the panel would show it. env: see draw(); env.bg is an optional background image. */
export function paintDesign(ctx, { frame, widgets }, env) {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (env.bg) ctx.drawImage(env.bg, 0, 0);
  for (const widget of widgets) draw(ctx, widget, env);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1;
  if (frame) ctx.strokeRect(0.5, 0.5, WIDTH - 1, HEIGHT - 1);
  if (frame === 2) ctx.strokeRect(4.5, 4.5, WIDTH - 9, HEIGHT - 9);
  snap(ctx);
}
