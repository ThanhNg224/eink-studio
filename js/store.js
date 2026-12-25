// localStorage wrapper. Every key is namespaced so export/import covers the whole app.
// Imported files are untrusted: only known keys with the expected shape are accepted.
const PREFIX = 'eink.';

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isString = v => typeof v === 'string';
// Imported text is drawn and measured on screen; nothing the app saves comes near this.
const isText = v => isString(v) && v.length <= 2000;
const isFlag = v => v === undefined || typeof v === 'boolean';
const isNumber = v => Number.isFinite(v);
const isSlot = v => Number.isInteger(v) && v >= 0 && v < 5;
/** [width, height] of a local PNG data URL, else null. Anything else could call an outside server. */
function pngSize(v) {
  const prefix = 'data:image/png;base64,';
  if (!isString(v) || !v.startsWith(prefix)) return null;
  const body = v.slice(prefix.length);
  if (body.length < 32 || !/^[A-Za-z0-9+/]+=*$/.test(body)) return null;
  const head = atob(body.slice(0, 32)); // signature, then the IHDR chunk
  if (!head.startsWith('\x89PNG\r\n\x1a\n') || head.slice(12, 16) !== 'IHDR') return null;
  const u32 = at => [0, 1, 2, 3].reduce((n, i) => n * 256 + head.charCodeAt(at + i), 0);
  return [u32(16), u32(20)];
}
const isPicture = (v, width, height) => {
  const size = pngSize(v);
  return !!size && size[0] === width && size[1] === height;
};

const within = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const isWidget = w => isObject(w) && within(w.type, 1, 34) && w.type !== 31
  && within(w.x, 0, 400) && within(w.y, 0, 300)
  && ['size', 'flags', 'param'].every(k => within(w[k], 0, 255));
const isIcon = v => isObject(v) && within(v.w, 1, 176) && within(v.h, 1, 176) && isPicture(v.url, v.w, v.h);

const isArea = a => isObject(a) && within(a.x, 0, 399) && within(a.y, 0, 299) && within(a.w, 1, 400 - a.x) && within(a.h, 1, 300 - a.y) && isFlag(a.pixel);

const isDesign = v => isObject(v)
  && (v.frame === undefined || within(v.frame, 0, 2))
  && Array.isArray(v.widgets) && v.widgets.length <= 20 && v.widgets.every(isWidget)
  && (v.texts === undefined || (Array.isArray(v.texts) && v.texts.every(t => t === null || isText(t))))
  && (!v.bg || isPicture(v.bg, 400, 300))
  && (!v.photo || isArea(v.photo))
  && (!v.icon || isIcon(v.icon));

const SCHEMA = [
  [/^note$/, isText],
  [/^todos$/, v => Array.isArray(v) && v.every(t => isObject(t) && isText(t.text)
    && isString(t.id) && /^[a-z0-9]+$/i.test(t.id) && isFlag(t.done) && isFlag(t.important))
    && new Set(v.map(t => t.id)).size === v.length],
  [/^timetable$/, v => isObject(v) && Array.isArray(v.cells) && v.cells.length <= 70 && v.cells.every(c => c === null || isText(c))],
  [/^design\.[01]$/, isDesign],
  [/^design\.last$/, v => v === 0 || v === 1],
  [/^weather\.place$/, v => isObject(v) && isText(v.name) && isNumber(v.lat) && isNumber(v.lon)],
  [/^(weather\.slot|todo\.slot|imageSlot)$/, isSlot],
];

export function validateEntry(key, value) {
  if (/^thumb\.[0-9A-Fa-f]*\.[0-4]$/.test(key)) return isPicture(value, 400, 300);
  return SCHEMA.some(([pattern, check]) => pattern.test(key) && check(value));
}

export const store = {
  /** Set by the app to report failed writes. */
  onError: null,
  get(key, fallback = null) {
    try { // Chrome throws on any access when site storage is blocked
      const raw = localStorage.getItem(PREFIX + key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch { return fallback; }
  },
  set(key, value) {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
      return true;
    } catch {
      this.onError?.();
      return false;
    }
  },
  remove(key) {
    try { localStorage.removeItem(PREFIX + key); } catch { this.onError?.(); }
  },
  exportAll() {
    const data = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith(PREFIX)) data[k.slice(PREFIX.length)] = this.get(k.slice(PREFIX.length));
    }
    return { app: 'eink-studio', version: 1, data };
  },
  /** All or nothing: validates first, and restores the previous values if a write fails. */
  importAll(backup) {
    if (backup?.app !== 'eink-studio' || backup.version !== 1 || !isObject(backup.data)) throw new Error('File không phải bản sao lưu của E-ink Studio.');
    const entries = Object.entries(backup.data);
    const bad = entries.find(([k, v]) => !validateEntry(k, v));
    if (bad) throw new Error(`File sao lưu bị hỏng (mục «${bad[0]}»). Chưa thay đổi gì.`);
    const previous = entries.map(([k]) => [k, localStorage.getItem(PREFIX + k)]);
    try {
      for (const [k, v] of entries) localStorage.setItem(PREFIX + k, JSON.stringify(v));
    } catch {
      for (const [k] of previous) localStorage.removeItem(PREFIX + k);
      for (const [k, raw] of previous) if (raw !== null) localStorage.setItem(PREFIX + k, raw);
      throw new Error('Bộ nhớ trình duyệt đã đầy. Chưa nhập gì.');
    }
  },
};
