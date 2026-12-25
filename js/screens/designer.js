import { h, toast, reveal } from '../ui.js';
import { packIcon, MAX_WIDGETS, TEXT_FIELDS, TEXT_MAX_BYTES } from '../protocol.js';
import { createCanvas, dither, fileImage, loadImage, photoBackground, pixels, WIDTH, HEIGHT } from '../render.js';
import { designSlots, sendLayout } from '../send.js';
import * as W from '../widgets.js';
import { ICONS, ICON_SIZE, drawIcon } from '../icons.js';

const ICON_MAX = 128;
const COLORS = ['Đen', 'Đỏ', 'Trắng'];

/** Threshold to the icon inks (black, red, transparent) at most `max` px wide or tall. */
function iconArt(image, max) {
  const k = Math.min(1, max / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * k)), height = Math.max(1, Math.round(image.height * k));
  const { canvas, ctx } = createCanvas(width, height);
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const art = ctx.getImageData(0, 0, width, height);
  const d = art.data;
  for (let i = 0; i < d.length; i += 4) {
    const red = d[i] > 160 && d[i] > 1.5 * d[i + 1] && d[i] > 1.5 * d[i + 2];
    const black = !red && 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < 140;
    const ink = d[i + 3] > 127 && (red || black);
    d.set([ink && red ? 255 : 0, 0, 0, ink ? 255 : 0], i);
  }
  ctx.putImageData(art, 0, 0);
  return { art, canvas, url: canvas.toDataURL(), w: width, h: height };
}

/** A segmented control; entries are [value, label]. */
const segmented = (label, entries, current, pick) =>
  h('div', { class: 'segmented', role: 'group', 'aria-label': label },
    entries.map(([value, name]) => h('button', { type: 'button', 'aria-pressed': String(value === current), onclick: () => pick(value) }, name)));

export default {
  title: 'Tự thiết kế',
  mount(main, { device, store, confirm, busy, connect }) {
    main.className = 'split';
    let slot = store.get('design.last', 0) === 1 ? 1 : 0;
    let design, env, selected = null, drag = null, alive = true;

    const { canvas, ctx } = createCanvas();
    canvas.className = 'screen';
    canvas.setAttribute('aria-hidden', 'true');
    const outline = h('div', { class: 'ds-outline', hidden: true });
    const stage = h('div', { class: 'ds-stage', tabindex: '0', role: 'application', 'aria-label': 'Bản thiết kế. Phím mũi tên để dời, giữ Shift để dời 10 điểm ảnh.' }, canvas, outline);
    const slots = designSlots({ device, store, value: slot, word: 'Đang sửa', onPick: i => open(i) });
    const templatesCard = h('div', { class: 'card' });
    const placed = h('div', { class: 'ds-chips' });
    const props = h('div', { class: 'card' });
    const palette = h('div', { class: 'card' });
    const textFields = h('div', { class: 'card' });
    const extras = h('div', { class: 'card' });
    const send = h('button', { class: 'btn primary block' });

    let thumbs;
    const save = () => {
      if (!store.set(`design.${slot}`, design)) toast('Không đủ bộ nhớ để lưu. Hãy gỡ ảnh nền hoặc biểu tượng.', { error: true });
      // Redraw the thumbnails once editing pauses; on every key their pictures would flicker.
      clearTimeout(thumbs);
      thumbs = setTimeout(slots.refresh, 400);
      refreshSend();
    };
    const needsPhoto = () => !!design.photo && !design.bg;

    function paint() {
      W.paintDesign(ctx, design, env);
      const widget = design.widgets[selected];
      outline.hidden = !widget;
      if (widget) {
        const b = W.box(widget, env);
        Object.assign(outline.style, { left: `${b.x / WIDTH * 100}%`, top: `${b.y / HEIGHT * 100}%`, width: `${b.w / WIDTH * 100}%`, height: `${b.h / HEIGHT * 100}%` });
      }
    }

    const commit = () => { paint(); save(); };
    /** Keeps widgets on the panel after their size changed with the text or icon. */
    const refit = () => design.widgets.forEach(w => { const { x, y } = W.box(w, env); W.place(w, x, y, env); });

    function select(index) {
      selected = index;
      paint();
      renderPanels();
    }

    /** Apply a change to the selected widget, keeping its top-left corner where it is. */
    function change(apply, rebuild = true) {
      const widget = design.widgets[selected];
      const { x, y } = W.box(widget, env);
      apply(widget);
      W.place(widget, x, y, env);
      commit();
      if (rebuild) renderProps();
    }

    function move(dx, dy) {
      const widget = design.widgets[selected];
      if (!widget) return;
      const { x, y } = W.box(widget, env);
      W.place(widget, x + dx, y + dy, env);
      paint();
    }

    function add(type) {
      const widget = W.create(type);
      const b = W.box(widget, env);
      W.place(widget, (WIDTH - b.w) / 2, (HEIGHT - b.h) / 2, env);
      design.widgets.push(widget);
      select(design.widgets.length - 1);
      save();
      stage.scrollIntoView({ block: 'nearest' });
    }

    function remove() {
      design.widgets.splice(selected, 1);
      select(null);
      save();
    }

    function reorder(step) {
      const list = design.widgets, to = selected + step;
      [list[selected], list[to]] = [list[to], list[selected]];
      select(to);
      save();
    }

    function renderProps() {
      const widget = design.widgets[selected];
      if (!widget) {
        props.replaceChildren(h('p', { class: 'muted' }, design.widgets.length ? 'Chạm vào một thành phần để chỉnh, kéo để di chuyển.' : 'Bản thiết kế đang trống. Thêm thành phần hoặc chọn một mẫu bên dưới.'));
        return;
      }
      const o = W.options(widget.type);
      const align = (widget.flags >> 2) & 3;
      const toggle = (label, bit) => h('label', { class: 'switch' }, label,
        h('input', { type: 'checkbox', checked: !!(widget.flags & bit), onchange: () => change(w => { w.flags ^= bit; }) }));
      const size = spec => {
        if (spec.options) return segmented(spec.label, spec.options, widget.size, value => change(w => { w.size = value; }));
        const output = h('span', { class: 'muted num' }, String(widget[spec.key]));
        return h('label', { class: 'field' }, h('span', { class: 'row between' }, spec.label, output),
          h('input', { type: 'range', min: spec.min, max: spec.max, step: spec.step, value: String(widget[spec.key]), oninput: e => {
            output.textContent = e.target.value;
            change(w => { w[spec.key] = Number(e.target.value); }, false);
          } }));
      };
      const copy = () => {
        const next = { ...widget };
        const { x, y } = W.box(widget, env);
        design.widgets.push(W.place(next, x + 10, y + 10, env));
        select(design.widgets.length - 1);
        save();
      };
      const action = (label, onclick, disabled = false, extra = '') => h('button', { type: 'button', class: `btn ${extra}`, disabled, onclick }, label);
      props.replaceChildren(...[
        h('h3', {}, W.widgetName(widget.type)),
        ...o.sizes.map(size),
        o.colors.length ? segmented('Màu', o.colors.map(c => [c, COLORS[c]]), widget.flags & 3, c => change(w => { w.flags = (w.flags & ~3) | c; })) : null,
        o.blackOnly ? h('p', { class: 'muted' }, 'Cập nhật mỗi phút nên chỉ hiện màu đen.') : null,
        (widget.flags & 3) === 2 && o.colors.includes(2) ? h('p', { class: 'muted' }, 'Chữ trắng chỉ thấy được trên khối đặc.') : null,
        o.align ? segmented('Căn chữ', [[0, 'Trái'], [1, 'Giữa'], [2, 'Phải']], align, a => change(w => { w.flags = (w.flags & ~12) | (a << 2); })) : null,
        o.bold ? toggle('Chữ đậm', 0x20) : null,
        o.filled ? toggle('Tô đặc', 0x10) : null,
        h('div', { class: 'grid-2' },
          action('Đưa lên trên', () => reorder(1), selected === design.widgets.length - 1),
          action('Đưa xuống dưới', () => reorder(-1), selected === 0),
          action('Nhân đôi', copy, design.widgets.length >= MAX_WIDGETS || [8, 9].includes(widget.type)),
          action('Xóa', remove, false, 'danger')),
      ].filter(Boolean));
    }

    function renderPanels() {
      placed.replaceChildren(...design.widgets.map((widget, i) =>
        h('button', { type: 'button', class: 'ds-chip', 'aria-pressed': String(i === selected), onclick: () => select(i) }, W.widgetName(widget.type))));
      renderProps();
      const full = design.widgets.length >= MAX_WIDGETS;
      const open = [...palette.querySelectorAll('details')].map(d => d.open);
      palette.replaceChildren(
        h('div', { class: 'row between' }, h('h2', {}, 'Thêm thành phần'), h('span', { class: 'muted num' }, `${design.widgets.length}/${MAX_WIDGETS}`)),
        ...W.GROUPS.map(([name, types], i) => h('details', { class: 'ds-group', open: open[i] ?? i === 0 },
          h('summary', {}, name),
          h('div', { class: 'ds-chips' }, types.map(type => h('button', {
            type: 'button', class: 'ds-chip', onclick: () => add(type),
            disabled: full || ([8, 9].includes(type) && design.widgets.some(w => w.type === type)),
          }, W.widgetName(type)))))));
    }

    function renderTexts() {
      textFields.replaceChildren(h('h2', {}, 'Nội dung chữ'), ...Array.from({ length: TEXT_FIELDS }, (_, i) => {
        const meter = h('span', { class: 'muted num' });
        const input = h('input', { type: 'text', maxlength: TEXT_MAX_BYTES, value: design.texts[i] || '' });
        const count = () => {
          const used = new TextEncoder().encode(input.value.normalize('NFC')).length;
          meter.textContent = `${used}/${TEXT_MAX_BYTES} byte`;
          meter.classList.toggle('ds-over', used > TEXT_MAX_BYTES);
          input.setAttribute('aria-invalid', String(used > TEXT_MAX_BYTES));
        };
        input.addEventListener('input', () => { design.texts[i] = input.value; count(); refit(); commit(); });
        count();
        return h('label', { class: 'field' }, h('span', { class: 'row between' }, `Chữ ${i + 1}`, meter), input);
      }));
    }

    const picks = {};
    /** Must be called straight from a tap, or the browser will not open the file chooser. */
    function chooseFile(key, onFile) {
      const target = design;
      const input = h('input', { type: 'file', accept: 'image/*', hidden: true, oncancel: () => input.remove(), onchange: async () => {
        const file = input.files[0];
        input.remove();
        if (!file) return;
        const pick = (picks[key] = (picks[key] || 0) + 1); // a slower, older file must not win
        try {
          const image = await fileImage(file);
          if (alive && target === design && pick === picks[key]) await onFile(image);
        } catch (e) { toast(e.message || 'Không đọc được ảnh.', { error: true }); }
      } });
      main.append(input);
      input.click();
    }

    // A photo slot is filled edge to edge; a plain background keeps the whole picture.
    const wholePicture = image => {
      const { canvas: fitted, ctx: c } = createCanvas();
      const k = Math.min(WIDTH / image.width, HEIGHT / image.height);
      c.drawImage(image, (WIDTH - image.width * k) / 2, (HEIGHT - image.height * k) / 2, image.width * k, image.height * k);
      c.putImageData(dither(c.getImageData(0, 0, WIDTH, HEIGHT)), 0, 0);
      return fitted;
    };
    const setBackground = async image => {
      design.bg = (design.photo ? photoBackground(image, design.photo) : wholePicture(image)).toDataURL();
      save();
      await refreshImages();
    };
    // Icon and its widget are saved together, so no tab switch can come between them.
    const useIcon = (image, url, w, h) => {
      design.icon = { url, w, h };
      env.icon = { w, h, image };
      if (!design.widgets.some(w => w.type === 10) && design.widgets.length < MAX_WIDGETS) add(10);
      else { refit(); commit(); renderPanels(); }
      refreshImages().catch(() => toast('Không mở được ảnh đã lưu.', { error: true })); // the new URL voided any decode in flight
    };
    const setIcon = image => {
      let icon = iconArt(image, ICON_MAX);
      // Two-colour art at full size overflows the panel's icon memory.
      try { packIcon(icon.art.data, icon.w, icon.h); } catch { icon = iconArt(image, 120); }
      useIcon(icon.canvas, icon.url, icon.w, icon.h);
    };

    const applyTemplate = async t => {
      const target = design;
      const used = design.widgets.length || design.bg || design.icon || design.texts.some(Boolean);
      if (used && !(await confirm({ title: `Thay Thiết kế ${slot + 1} bằng «${t.name}»?`, body: 'Thành phần, chữ và hình đang có trong ô này sẽ mất.', ok: 'Thay' }))) return;
      if (!alive || target !== design) return; // left or switched while the dialog was open
      for (const key of ['bg', 'icon']) picks[key] = (picks[key] || 0) + 1; // drop files still decoding
      const next = W.fromTemplate(t);
      Object.assign(design, next.design);
      Object.assign(env, { texts: design.texts, icon: next.env.icon, bg: null }); // refit() must see the new pictures
      refit();
      renderTexts();
      select(null);
      save();
      stage.scrollIntoView({ block: 'center' });
      if (t.photo) chooseFile('bg', setBackground);
      else toast(`Đã đặt mẫu vào Thiết kế ${slot + 1}. Bấm gửi để đưa lên màn.`);
      await refreshImages();
    };

    function renderTemplates() {
      templatesCard.replaceChildren(
        h('h2', {}, `Thay Thiết kế ${slot + 1} bằng mẫu`),
        h('div', { class: 'ds-templates' }, W.TEMPLATES.map(t => h('button', { type: 'button', class: 'ds-template', onclick: () => applyTemplate(t) }, W.templatePreview(t), t.name))));
    }

    function renderExtras() {
      const upload = (label, key, onFile) => h('button', { type: 'button', class: 'btn', onclick: () => chooseFile(key, onFile) }, label);
      const gỡ = (key, label) => design[key] ? h('button', { type: 'button', class: 'btn danger', onclick: async () => {
        const target = design;
        picks[key] = (picks[key] || 0) + 1; // a file still decoding must not bring it back
        design[key] = null;
        save();
        await refreshImages();
        if (alive && target === design) { refit(); commit(); }
      } }, label) : null;
      extras.replaceChildren(...[
        h('h2', {}, 'Viền màn'),
        segmented('Viền màn', [[0, 'Không'], [1, 'Viền đơn'], [2, 'Viền đôi']], design.frame, f => { design.frame = f; commit(); renderExtras(); }),
        h('h2', {}, 'Hình ảnh'),
        h('div', { class: 'row' }, upload(design.photo ? (design.bg ? 'Đổi ảnh trong khung' : 'Chọn ảnh cho khung') : design.bg ? 'Đổi ảnh nền' : 'Chọn ảnh nền', 'bg', setBackground), gỡ('bg', design.photo ? 'Gỡ ảnh' : 'Gỡ ảnh nền')),
        h('div', { class: 'ds-icons' }, ICONS.map(({ id, name }) => {
          const art = drawIcon(id);
          const url = art.toDataURL();
          return h('button', { type: 'button', class: 'ds-icon', 'aria-label': name, title: name, 'aria-pressed': String(design.icon?.url === url), onclick: () => { picks.icon = (picks.icon || 0) + 1; useIcon(drawIcon(id), url, ICON_SIZE, ICON_SIZE); } }, art);
        })),
        h('div', { class: 'row' }, upload('Dùng hình của bạn', 'icon', setIcon), gỡ('icon', 'Gỡ biểu tượng')),
        h('p', { class: 'muted' }, 'Biểu tượng được chuyển thành đen và đỏ trên nền trong suốt.'),
      ].filter(Boolean));
    }

    async function refreshImages() {
      const target = design;
      const urls = [target.bg, target.icon?.url];
      const [bg, icon] = await Promise.all(urls.map(url => (url ? loadImage(url) : null)));
      if (!alive || target !== design || urls[0] !== target.bg || urls[1] !== target.icon?.url) return;
      env.bg = bg ?? (target.photo ? W.photoPlaceholder(target.photo) : null);
      env.icon = icon ? { w: target.icon.w, h: target.icon.h, image: icon } : null;
      paint();
      renderExtras();
    }

    function open(index) {
      slot = index;
      store.set('design.last', slot);
      design = { frame: 0, widgets: [], texts: [], bg: null, photo: null, icon: null, ...store.get(`design.${slot}`, {}) };
      env = { texts: design.texts, bg: null, icon: null };
      selected = null;
      drag = null;
      slots.value = slot;
      slots.refresh();
      refreshSend();
      renderTemplates();
      renderTexts();
      renderExtras();
      paint();
      renderPanels();
      refreshImages().catch(() => toast('Không mở được ảnh đã lưu.', { error: true }));
    }

    const point = e => {
      const r = canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left) / r.width * WIDTH, y: (e.clientY - r.top) / r.height * HEIGHT };
    };
    const hit = (widget, p) => {
      const b = W.box(widget, env);
      const px = Math.max(0, (24 - b.w) / 2), py = Math.max(0, (24 - b.h) / 2);
      return p.x >= b.x - px && p.x <= b.x + b.w + px && p.y >= b.y - py && p.y <= b.y + b.h + py;
    };
    stage.addEventListener('pointerdown', e => {
      if (drag || e.button) return;
      const p = point(e);
      let index = design.widgets.findLastIndex(w => hit(w, p));
      if (index < 0) index = null;
      select(index);
      stage.focus({ preventScroll: true });
      if (index === null) return;
      const b = W.box(design.widgets[index], env);
      drag = { id: e.pointerId, dx: p.x - b.x, dy: p.y - b.y };
      stage.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    stage.addEventListener('pointermove', e => {
      if (drag?.id !== e.pointerId) return;
      const p = point(e);
      W.place(design.widgets[selected], p.x - drag.dx, p.y - drag.dy, env);
      paint();
    });
    const drop = e => { if (drag?.id === e.pointerId) { drag = null; save(); } };
    stage.addEventListener('pointerup', drop);
    stage.addEventListener('pointercancel', drop);
    stage.addEventListener('keydown', e => {
      if (selected === null) return;
      const step = e.shiftKey ? 10 : 1;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (delta) { move(...delta); save(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') remove();
      else return;
      e.preventDefault();
    });

    const refreshSend = () => {
      send.textContent = needsPhoto() ? 'Chọn ảnh cho khung' : device.state.status === 'connected' ? `Gửi vào Thiết kế ${slot + 1}` : 'Kết nối để gửi';
    };

    const showProblem = ({ part, widget, text }) => {
      if (widget !== undefined) { select(widget); reveal(props); }
      else if (text !== undefined) reveal(textFields.querySelectorAll('input')[text]);
      else if (part === 'icon') reveal(extras.querySelector('.ds-icons'));
      else if (part === 'empty') reveal(templatesCard);
    };

    send.addEventListener('click', async () => {
      if (needsPhoto()) return chooseFile('bg', setBackground);
      if (device.state.status !== 'connected') return connect();
      send.disabled = true;
      await sendLayout({ device }, slot, design, showProblem);
      send.disabled = false;
    });

    main.append(
      h('div', { class: 'columns lead ds-lead' },
        h('div', { class: 'card' }, slots, stage,
          h('p', { class: 'muted' }, 'Hình xem trước gần đúng; màn tự vẽ. Âm lịch, nhiệt độ và pin chỉ là số ví dụ.'),
          placed),
        props),
      h('div', { class: 'columns' }, templatesCard, palette, textFields, extras),
      h('div', { class: 'actionbar tools-actions' }, send));

    const onChange = () => { slots.refresh(); refreshSend(); };
    device.addEventListener('change', onChange);
    open(slot);
    return () => {
      alive = false;
      device.removeEventListener('change', onChange);
    };
  },
};
