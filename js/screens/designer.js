import { h, toast, reveal } from '../ui.js';
import { packIcon, MAX_WIDGETS, TEXT_FIELDS, TEXT_MAX_BYTES } from '../protocol.js';
import { createCanvas, fileImage, loadImage, photoBackground, lookKey, WIDTH, HEIGHT, wholePicture } from '../render.js';
import { designSlots, sendLayout } from '../send.js';
import * as W from '../widgets.js';
import { ICONS, ICON_SIZE, drawIcon } from '../icons.js';

const ICON_MAX = 128;
const MAX_HISTORY = 30;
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
  mount(main, { device, store, confirm, connect }) {
    main.className = 'split ds-screen';
    let slot = store.get('design.last', 0) === 1 ? 1 : 0;
    let design, env, selected = null, drag = null, alive = true, paintFrame = 0;
    let history = [];
    let dragSnapshot = null;

    // Pre-generate built-in icon data URLs once on mount instead of every render.
    const iconCache = ICONS.map(({ id, name }) => {
      const art = drawIcon(id);
      return { id, name, url: art.toDataURL() };
    });

    const { canvas, ctx } = createCanvas();
    canvas.className = 'screen';
    canvas.setAttribute('aria-hidden', 'true');
    const outline = h('div', { class: 'ds-outline', hidden: true });
    const stage = h('div', { class: 'ds-stage', tabindex: '0', role: 'application', 'aria-label': 'Bản thiết kế. Phím mũi tên để dời, giữ Shift để dời 10 điểm ảnh, Escape để bỏ chọn.' }, canvas, outline);
    const undoBtn = h('button', { type: 'button', class: 'ds-chip', disabled: true, onclick: () => undo() }, 'Hoàn tác');
    const slots = designSlots({ device, store, value: slot, word: 'Đang sửa', onPick: i => open(i) });
    const templatesBody = h('div', { class: 'stack' });
    const templatesCard = h('details', { class: 'card ds-group' }, h('summary', {}, 'Thay Thiết kế bằng mẫu'), templatesBody);
    const placed = h('div', { class: 'ds-chips' });
    const props = h('div', { class: 'card' });
    const palette = h('div', { class: 'card' });
    const textBody = h('div', { class: 'stack' });
    const textFields = h('details', { class: 'card ds-group', open: false }, h('summary', {}, 'Tất cả ô chữ (Chữ 1–6)'), textBody);
    const extras = h('div', { class: 'card' });
    const send = h('button', { type: 'button', class: 'btn primary block' });

    let thumbs;
    const save = () => {
      if (!store.set(`design.${slot}`, design)) toast('Không đủ bộ nhớ để lưu. Hãy gỡ ảnh nền hoặc biểu tượng.', { error: true });
      // Redraw the thumbnails once editing pauses; on every key their pictures would flicker.
      clearTimeout(thumbs);
      thumbs = setTimeout(slots.refresh, 400);
      refreshSend();
    };
    const updateUndoBtn = () => { undoBtn.disabled = history.length === 0; };
    const pushUndo = () => {
      history.push(structuredClone(design));
      if (history.length > MAX_HISTORY) history.shift();
      updateUndoBtn();
    };
    async function undo() {
      if (!history.length) return;
      cancelAnimationFrame(paintFrame);
      paintFrame = 0;
      design = history.pop();
      env.texts = design.texts;
      if (selected !== null && !design.widgets[selected]) selected = null;
      updateUndoBtn();
      renderTexts();
      renderPanels();
      save();
      clearTimeout(thumbs);
      slots.refresh();
      await refreshImages().catch(() => {});
      toast('Đã hoàn tác.');
    }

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

    const schedulePaint = () => {
      if (paintFrame) return;
      paintFrame = requestAnimationFrame(() => { paintFrame = 0; paint(); });
    };

    const commit = () => { paint(); save(); };
    /** Keeps widgets on the panel after their size changed with the text or icon. */
    const refit = () => design.widgets.forEach(w => { const { x, y } = W.box(w, env); W.place(w, x, y, env); });

    function select(index) {
      selected = index;
      paint();
      renderPanels();
    }

    /** Apply a change to the selected widget, keeping its top-left corner where it is. */
    function change(apply, rebuild = true, recordUndo = true) {
      if (recordUndo) pushUndo();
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

    function add(type, recordUndo = true) {
      if (recordUndo) pushUndo();
      const widget = W.create(type);
      const b = W.box(widget, env);
      W.place(widget, (WIDTH - b.w) / 2, (HEIGHT - b.h) / 2, env);
      design.widgets.push(widget);
      select(design.widgets.length - 1);
      save();
      stage.scrollIntoView({ block: 'nearest' });
    }

    function remove() {
      pushUndo();
      design.widgets.splice(selected, 1);
      select(null);
      save();
      stage.focus({ preventScroll: true });
    }

    function reorder(step) {
      pushUndo();
      const list = design.widgets, to = selected + step;
      [list[selected], list[to]] = [list[to], list[selected]];
      select(to);
      save();
    }

    function iconGrid() {
      return h('div', { class: 'ds-icons' }, iconCache.map(({ id, name, url }) => {
        const img = h('img', { src: url, alt: '', width: ICON_SIZE, height: ICON_SIZE });
        return h('button', {
          type: 'button',
          class: 'ds-icon',
          'aria-label': name,
          title: name,
          'aria-pressed': String(design.icon?.url === url),
          onclick: () => { picks.icon = (picks.icon || 0) + 1; useIcon(drawIcon(id), url, ICON_SIZE, ICON_SIZE); },
        }, img);
      }));
    }

    function renderProps() {
      const widget = design.widgets[selected];
      if (!widget) {
        props.replaceChildren(h('p', { class: 'muted' }, design.widgets.length ? 'Chạm vào một thành phần để chỉnh, kéo để di chuyển.' : 'Bản thiết kế đang trống. Thêm thành phần hoặc chọn một mẫu bên dưới.'));
        return;
      }
      const o = W.options(widget.type);
      const tIdx = W.textIndex(widget.type);
      const align = (widget.flags >> 2) & 3;
      const toggle = (label, bit) => h('label', { class: 'switch' }, label,
        h('input', { type: 'checkbox', checked: !!(widget.flags & bit), onchange: () => change(w => { w.flags ^= bit; }) }));
      const size = spec => {
        if (spec.options) return segmented(spec.label, spec.options, widget.size, value => change(w => { w.size = value; }));
        const output = h('span', { class: 'muted num' }, String(widget[spec.key]));
        let sliderSnapshotTaken = false;
        return h('label', { class: 'field' }, h('span', { class: 'row between' }, spec.label, output),
          h('input', { type: 'range', min: spec.min, max: spec.max, step: spec.step, value: String(widget[spec.key]),
            onpointerdown: () => { sliderSnapshotTaken = false; },
            oninput: e => {
              output.textContent = e.target.value;
              const record = !sliderSnapshotTaken;
              sliderSnapshotTaken = true;
              change(w => { w[spec.key] = Number(e.target.value); }, false, record);
            } }));
      };
      const copy = () => {
        pushUndo();
        const next = { ...widget };
        const { x, y } = W.box(widget, env);
        design.widgets.push(W.place(next, x + 10, y + 10, env));
        select(design.widgets.length - 1);
        save();
      };
      const inlineText = () => {
        if (tIdx < 0) return null;
        const meter = h('span', { class: 'muted num' });
        const input = h('input', { type: 'text', maxlength: TEXT_MAX_BYTES, value: design.texts[tIdx] || '' });
        const count = () => {
          const used = new TextEncoder().encode(input.value.normalize('NFC')).length;
          meter.textContent = `${used}/${TEXT_MAX_BYTES} byte`;
          meter.classList.toggle('ds-over', used > TEXT_MAX_BYTES);
          input.setAttribute('aria-invalid', String(used > TEXT_MAX_BYTES));
        };
        input.addEventListener('input', () => {
          design.texts[tIdx] = input.value;
          count();
          renderTexts();
          refit();
          commit();
        });
        count();
        return h('label', { class: 'field' }, h('span', { class: 'row between' }, `Nội dung chữ ${tIdx + 1}`, meter), input);
      };
      const inlineIcons = () => {
        if (widget.type !== 10) return null;
        return h('div', { class: 'stack' },
          iconGrid(),
          h('div', { class: 'row' },
            h('button', { type: 'button', class: 'btn', onclick: () => chooseFile('icon', setIcon) }, 'Dùng hình của bạn'),
            design.icon ? h('button', { type: 'button', class: 'btn danger', onclick: async () => {
              pushUndo();
              const target = design;
              picks.icon = (picks.icon || 0) + 1;
              design.icon = null;
              save();
              await refreshImages();
              if (alive && target === design) { refit(); commit(); renderProps(); }
            } }, 'Gỡ biểu tượng') : null));
      };
      const action = (label, onclick, disabled = false, extra = '') => h('button', { type: 'button', class: `btn ${extra}`, disabled, onclick }, label);
      props.replaceChildren(...[
        h('h2', {}, W.widgetName(widget.type)),
        inlineText(),
        inlineIcons(),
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
      const openGroups = [...palette.querySelectorAll('details')].map(d => d.open);
      palette.replaceChildren(
        h('div', { class: 'row between' }, h('h2', {}, 'Thêm thành phần'), h('span', { class: 'muted num' }, `${design.widgets.length}/${MAX_WIDGETS}`)),
        ...W.GROUPS.map(([name, types], i) => h('details', { class: 'ds-group', open: openGroups[i] ?? i === 0 },
          h('summary', {}, name),
          h('div', { class: 'ds-chips' }, types.map(type => h('button', {
            type: 'button', class: 'ds-chip', onclick: () => add(type),
            disabled: full || ([8, 9].includes(type) && design.widgets.some(w => w.type === type)),
          }, W.widgetName(type)))))));
    }

    function renderTexts() {
      textBody.replaceChildren(...Array.from({ length: TEXT_FIELDS }, (_, i) => {
        const meter = h('span', { class: 'muted num' });
        const input = h('input', { type: 'text', maxlength: TEXT_MAX_BYTES, value: design.texts[i] || '' });
        const count = () => {
          const used = new TextEncoder().encode(input.value.normalize('NFC')).length;
          meter.textContent = `${used}/${TEXT_MAX_BYTES} byte`;
          meter.classList.toggle('ds-over', used > TEXT_MAX_BYTES);
          input.setAttribute('aria-invalid', String(used > TEXT_MAX_BYTES));
        };
        input.addEventListener('input', () => {
          design.texts[i] = input.value;
          count();
          refit();
          commit();
          if (selected !== null && W.textIndex(design.widgets[selected]?.type) === i) renderProps();
        });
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
    const setBackground = async image => {
      pushUndo();
      design.bg = (design.photo ? photoBackground(image, design.photo) : wholePicture(image)).toDataURL();
      save();
      await refreshImages();
    };
    // Icon and its widget are saved together, so no tab switch can come between them.
    const useIcon = (image, url, w, h) => {
      pushUndo();
      design.icon = { url, w, h };
      env.icon = { w, h, image };
      if (!design.widgets.some(w => w.type === 10) && design.widgets.length < MAX_WIDGETS) add(10, false);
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
      pushUndo();
      for (const key of ['bg', 'icon']) picks[key] = (picks[key] || 0) + 1; // drop files still decoding
      const next = W.fromTemplate(t);
      Object.assign(design, next.design);
      Object.assign(env, { texts: design.texts, icon: next.env.icon, bg: null }); // refit() must see the new pictures
      refit();
      renderTexts();
      select(null);
      templatesCard.open = false;
      save();
      stage.scrollIntoView({ block: 'center' });
      if (t.photo) chooseFile('bg', setBackground);
      else toast(`Đã đặt mẫu vào Thiết kế ${slot + 1}. Bấm gửi để đưa lên màn.`);
      await refreshImages();
    };

    function renderTemplates() {
      templatesCard.querySelector('summary').textContent = `Thay Thiết kế ${slot + 1} bằng mẫu`;
      templatesCard.open = design.widgets.length === 0 && !design.bg;
      templatesBody.replaceChildren(
        h('div', { class: 'ds-templates' }, W.TEMPLATES.map(t => h('button', { type: 'button', class: 'ds-template', onclick: () => applyTemplate(t) }, W.templatePreview(t), t.name))));
    }

    function renderExtras() {
      const upload = (label, key, onFile) => h('button', { type: 'button', class: 'btn', onclick: () => chooseFile(key, onFile) }, label);
      const gỡ = (key, label) => design[key] ? h('button', { type: 'button', class: 'btn danger', onclick: async () => {
        pushUndo();
        const target = design;
        picks[key] = (picks[key] || 0) + 1; // a file still decoding must not bring it back
        design[key] = null;
        save();
        await refreshImages();
        if (alive && target === design) { refit(); commit(); }
      } }, label) : null;
      extras.replaceChildren(...[
        h('h2', {}, 'Viền màn'),
        segmented('Viền màn', [[0, 'Không'], [1, 'Viền đơn'], [2, 'Viền đôi']], design.frame, f => { pushUndo(); design.frame = f; commit(); renderExtras(); }),
        h('h2', {}, 'Hình ảnh'),
        h('div', { class: 'row' }, upload(design.photo ? (design.bg ? 'Đổi ảnh trong khung' : 'Chọn ảnh cho khung') : design.bg ? 'Đổi ảnh nền' : 'Chọn ảnh nền', 'bg', setBackground), gỡ('bg', design.photo ? 'Gỡ ảnh' : 'Gỡ ảnh nền')),
        iconGrid(),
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
      if (selected !== null && design.widgets[selected]?.type === 10) renderProps();
    }

    function open(index) {
      slot = index;
      store.set('design.last', slot);
      design = { frame: 0, widgets: [], texts: [], bg: null, photo: null, icon: null, ...store.get(`design.${slot}`, {}) };
      env = { texts: design.texts, bg: null, icon: null };
      selected = null;
      drag = null;
      dragSnapshot = null;
      history = [];
      updateUndoBtn();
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
      const r = canvas.getBoundingClientRect();
      const minW = r.width ? 36 * WIDTH / r.width : 36;
      const minH = r.height ? 36 * HEIGHT / r.height : 36;
      const px = Math.max(0, (minW - b.w) / 2), py = Math.max(0, (minH - b.h) / 2);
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
      dragSnapshot = structuredClone(design);
      drag = { id: e.pointerId, dx: p.x - b.x, dy: p.y - b.y, moved: false };
      stage.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    stage.addEventListener('pointermove', e => {
      if (drag?.id !== e.pointerId) return;
      const p = point(e);
      if (!drag.moved) {
        drag.moved = true;
        if (dragSnapshot) {
          history.push(dragSnapshot);
          if (history.length > MAX_HISTORY) history.shift();
          updateUndoBtn();
          dragSnapshot = null;
        }
      }
      W.place(design.widgets[selected], p.x - drag.dx, p.y - drag.dy, env);
      schedulePaint();
    });
    const drop = e => {
      if (!drag) return;
      if (e && e.pointerId !== undefined && drag.id !== e.pointerId) return;
      const moved = drag.moved;
      drag = null;
      dragSnapshot = null;
      if (moved) { paint(); save(); }
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(type, drop);
    const onWindowBlur = () => drop();
    addEventListener('blur', onWindowBlur);

    const onKeyUndo = e => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        undo();
      }
    };
    addEventListener('keydown', onKeyUndo);

    stage.addEventListener('keydown', e => {
      if (e.key === 'Escape' && selected !== null) {
        select(null);
        e.preventDefault();
        return;
      }
      if (selected === null) return;
      const step = e.shiftKey ? 10 : 1;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (delta) { pushUndo(); move(...delta); save(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') remove();
      else return;
      e.preventDefault();
    });

    const refreshSend = () => {
      const s = device.state;
      const connected = s.status === 'connected';
      if (needsPhoto()) {
        send.textContent = 'Chọn ảnh cho khung';
        send.disabled = false;
      } else if (connected && s.redrawing) {
        send.textContent = `Chờ vẽ lại (${s.redrawLeft}s)…`;
        send.disabled = true;
      } else {
        send.textContent = connected ? `Gửi vào Thiết kế ${slot + 1}` : 'Kết nối để gửi';
        send.disabled = s.status === 'connecting';
      }
    };

    const showProblem = ({ part, widget, text }) => {
      if (widget !== undefined) { select(widget); reveal(props); }
      else if (text !== undefined) { textFields.open = true; reveal(textBody.querySelectorAll('input')[text]); }
      else if (part === 'icon') reveal(extras.querySelector('.ds-icons'));
      else if (part === 'empty') { templatesCard.open = true; reveal(templatesCard); }
    };

    send.addEventListener('click', async () => {
      if (needsPhoto()) return chooseFile('bg', setBackground);
      if (device.state.status !== 'connected') {
        if (!(await connect())) return;
      }
      send.disabled = true;
      await sendLayout({ device }, slot, design, showProblem);
      refreshSend();
    });

    main.append(
      h('div', { class: 'columns lead ds-lead' },
        h('div', { class: 'card' },
          slots,
          stage,
          h('div', { class: 'row between' },
            h('p', { class: 'muted', style: 'flex:1;min-width:160px' }, 'Hình xem trước gần đúng; màn tự vẽ. Âm lịch là số ví dụ; nhiệt độ và pin theo lần màn báo gần nhất.'),
            undoBtn),
          placed),
        props,
        h('div', { class: 'actionbar' }, send)),
      h('div', { class: 'columns' }, templatesCard, palette, textFields, extras));

    let drawnLook = lookKey();
    const followLook = () => {
      if (lookKey() === drawnLook) return;
      drawnLook = lookKey();
      paint();
      templatesBody.querySelectorAll('canvas').forEach((old, i) => old.replaceWith(W.templatePreview(W.TEMPLATES[i])));
    };
    const onChange = () => { followLook(); slots.refresh(); refreshSend(); };
    device.addEventListener('change', onChange);
    const onMinute = () => { followLook(); slots.refresh(); };
    addEventListener('minute', onMinute);
    open(slot);
    return () => {
      alive = false;
      cancelAnimationFrame(paintFrame);
      clearTimeout(thumbs);
      device.removeEventListener('change', onChange);
      removeEventListener('minute', onMinute);
      removeEventListener('blur', onWindowBlur);
      removeEventListener('keydown', onKeyUndo);
    };
  },
};
