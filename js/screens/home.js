import { h, icon, toast, confirmDialog, reveal } from '../ui.js';
import { LAYOUTS, TEXT_MAX_BYTES, batteryPercent } from '../protocol.js';
import { previewSvg, CONTENTS } from '../previews.js';
import { createCanvas, fileImage, loadImage, lookKey, photoBackground, wholePicture } from '../render.js';
import { designSlots, hasDesign, sendLayout } from '../send.js';
import * as W from '../widgets.js';

const QUICK = [['note', 'Ghi chú', 'note'], ['timetable', 'Thời khóa biểu', 'table'], ['designer', 'Tự thiết kế', 'design']];
const FILTERS = [
  ['all', 'Tất cả'],
  ['clock', 'Đồng hồ'],
  ['calendar', 'Lịch'],
  ['other', 'Khác'],
];
const CLOCK_MODES = new Set([2, 5, 6, 9, 10, 19, 21]);
const CALENDAR_MODES = new Set([1, 3, 4, 7, 8, 12, 13, 14, 15]);
const OTHER_MODES = new Set([11, 16, 17, 24]);

function matchesFilter(layout, filter) {
  if (filter === 'clock') return CLOCK_MODES.has(layout.mode);
  if (filter === 'calendar') return CALENDAR_MODES.has(layout.mode);
  if (filter === 'other') return OTHER_MODES.has(layout.mode);
  return true;
}

export default {
  title: 'Màn hình',
  mount(main, { device, store, connect, navigate }) {
    main.className = 'split';
    const lead = h('div', { class: 'columns lead' });
    const rest = h('div', { class: 'columns' });
    main.append(lead, rest);

    /** The slot whose empty card was tapped; the next template goes there unless changed. */
    let wanted = null;
    let layoutFilter = 'all';
    let lastPreviewKey = '';

    const run = fn => async () => {
      try { await fn(); } catch (e) { toast(e.message, { error: true }); }
    };

    /** Warns when a redraw would replace a sent picture. */
    async function keepImage() {
      if (device.state.mode !== 0) return false;
      return !(await confirmDialog({ title: 'Thay ảnh đang hiện?', body: 'Màn đang hiện ảnh. Đồng hồ hoặc giao diện mới sẽ thay ảnh đó (ảnh đã lưu trong khe vẫn còn).', ok: 'Thay' }));
    }

    const pick = mode => run(async () => {
      if (device.state.status !== 'connected') {
        if (!(await connect())) return;
      }
      if (device.state.mode === mode) return toast('Màn đang hiện giao diện này.');
      if (await keepImage()) return;
      await device.syncTime(mode);
      toast('Đã đổi giao diện. Màn đang vẽ lại, chờ khoảng 30 giây.');
    });

    /** Must be called straight from a tap, or the browser will not open the file chooser. */
    const choosePhoto = () => new Promise(resolve => {
      const done = () => { resolve(input.files[0] || null); input.remove(); };
      const input = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: done, oncancel: done });
      main.append(input);
      input.click();
    });

    /** Inputs for the template's lines; every change repaints the preview with the text sized to fit. */
    function textFields(t, design, paint) {
      const max = Math.floor(t.room / 8);
      return t.texts.map((initial, i) => {
        const input = h('input', { type: 'text', class: 'input', value: initial, maxlength: max, required: true });
        const update = () => {
          design.texts[i] = input.value.trim().normalize('NFC');
          const long = new TextEncoder().encode(design.texts[i]).length > TEXT_MAX_BYTES;
          input.setCustomValidity(long ? 'Câu quá dài cho màn, hãy rút gọn.' : design.texts[i] ? '' : 'Hãy nhập chữ.');
          design.widgets = W.fitTexts(t.widgets, design.texts, t.room);
          paint();
        };
        input.addEventListener('input', update);
        const chips = t.texts.length === 1 && h('div', { class: 'ds-chips' }, [initial, ...W.QUOTES.filter(q => q !== initial)].map(quote =>
          h('button', { type: 'button', class: 'ds-chip', onclick: () => { input.value = quote; update(); } }, quote)));
        const label = t.texts.length === 1 ? 'Câu khẩu hiệu' : `Dòng ${i + 1}`;
        return [chips, h('label', { class: 'field' }, `${label} (tối đa ${max} ký tự)`, input)];
      }).flat();
    }

    const pickTemplate = t => run(async () => {
      if (device.state.status !== 'connected') {
        if (!(await connect())) return;
      }
      const file = t.photo ? await choosePhoto() : null;
      if (t.photo && !file) return;
      const { design, env } = W.fromTemplate(t);
      if (file) {
        env.bg = photoBackground(await fileImage(file), design.photo);
        design.bg = env.bg.toDataURL();
      }
      const { canvas, ctx } = createCanvas();
      canvas.className = 'screen';
      const paint = () => W.paintDesign(ctx, design, env);
      paint();
      // Offer an empty slot first, so sending does not replace something by default.
      const free = [0, 1].find(i => !hasDesign(store.get(`design.${i}`)));
      const slots = designSlots({ device, store, value: wanted ?? free ?? (store.get('design.last', 0) === 1 ? 1 : 0), word: 'Sẽ lưu vào đây' });
      const content = [slots, canvas, ...textFields(t, design, paint)].filter(Boolean);
      if (!(await confirmDialog({ title: `Cho «${t.name}» vào ô nào?`, body: 'Chọn Thiết kế 1 hoặc 2. Thiết kế đang có trong ô đó sẽ bị thay.', content, ok: 'Gửi' }))) return;
      const slot = slots.value;
      if (!(await sendLayout({ device }, slot, design))) return;
      store.set(`design.${slot}`, design);
      store.set('design.last', slot);
      wanted = null;
      lastPreviewKey = '';
      render();
    });

    /** The custom design on screen, if this browser has it and it has a line or a picture to change. */
    function editableSlot(s) {
      if (s.status !== 'connected' || (s.mode !== 22 && s.mode !== 23)) return null;
      const design = store.get(`design.${s.mode - 22}`);
      const has = design?.photo || design?.bg || design?.widgets?.some(w => W.textIndex(w.type) >= 0);
      return has && hasDesign(design) ? s.mode - 22 : null;
    }

    async function show(slot) {
      await device.syncTime(22 + slot);
      toast('Đã đổi giao diện. Màn đang vẽ lại, chờ khoảng 30 giây.');
    }

    /**
     * One dialog per design: change its lines or picture, or just put it on screen.
     * The panel redraws once at most, and not at all when there is nothing new to show.
     */
    async function openDesign(slot) {
      if (device.state.status !== 'connected') {
        if (!(await connect())) return;
      }
      const title = `Thiết kế ${slot + 1}`;
      const overPicture = device.state.mode === 0 ? 'Ảnh đang hiện sẽ được thay (ảnh trong khe vẫn còn).' : '';
      const design = store.get(`design.${slot}`);
      if (!hasDesign(design)) {
        const unsaved = 'Trình duyệt này chưa lưu thiết kế này nên không xem trước hay sửa được.';
        if (device.state.mode === 22 + slot) return toast(`${title} đang hiện trên màn. ${unsaved}`);
        if (await confirmDialog({ title, body: `${unsaved} ${overPicture}`, ok: 'Hiện lên màn' })) await show(slot);
        return;
      }

      const texts = Array.from(design.texts || [], t => t || '');
      let draft = { ...design, texts };
      let reading = 0; // pictures still being read
      let decoding = Promise.resolve();
      const load = url => (url ? loadImage(url).catch(() => null) : null);
      const [bg, image] = await Promise.all([load(design.bg), load(design.icon?.url)]);
      const env = { texts, bg: bg ?? (design.photo ? W.photoPlaceholder(design.photo) : null), icon: image ? { w: design.icon.w, h: design.icon.h, image } : null };
      const { canvas, ctx } = createCanvas();
      canvas.className = 'screen';
      const paint = () => { env.texts = draft.texts; W.paintDesign(ctx, draft, env); };

      const used = [...new Set(design.widgets.map(w => W.textIndex(w.type)).filter(i => i >= 0))].sort();
      const changed = () => draft.bg !== design.bg || used.some(i => (draft.texts[i] || '') !== (texts[i] || ''));

      /** The main button says what it will do, and is off when that would be nothing. */
      let ok;
      const label = () => {
        if (!ok) return;
        const { status, redrawing, redrawLeft, mode } = device.state;
        const offline = status !== 'connected'; // keep the dialog and the typed text until it is back
        const idle = !changed() && mode === 22 + slot;
        ok.textContent = offline ? 'Mất kết nối' : reading ? 'Đang đọc ảnh…' : redrawing ? `Chờ vẽ lại (${redrawLeft}s)…`
          : changed() ? 'Gửi' : idle ? 'Đang hiện trên màn' : 'Hiện lên màn';
        ok.disabled = !!(offline || reading || redrawing || idle);
      };

      const fields = used.map(i => {
        const widget = design.widgets.find(w => W.textIndex(w.type) === i);
        const template = W.templateOf(design, widget);
        const max = template ? Math.floor(template.room / 8) : TEXT_MAX_BYTES;
        const initial = texts[i] || '';
        const input = h('input', { type: 'text', class: 'input', value: initial, maxlength: max, required: !!initial });
        const update = () => {
          const next = [...draft.texts];
          next[i] = input.value.trim().normalize('NFC');
          draft = { ...W.retext(design, next), bg: draft.bg };
          const long = new TextEncoder().encode(next[i]).length > TEXT_MAX_BYTES
            || draft.widgets.some(w => W.textIndex(w.type) === i && !W.fits(w, { texts: next, icon: design.icon }));
          input.setCustomValidity(long ? 'Câu quá dài cho màn, hãy rút gọn.' : initial && !next[i] ? 'Hãy nhập chữ.' : '');
          paint();
          label();
        };
        input.addEventListener('input', update);
        const chips = used.length === 1 && h('div', { class: 'ds-chips' }, W.QUOTES.filter(q => q.length <= max).map(quote =>
          h('button', { type: 'button', class: 'ds-chip', onclick: () => { input.value = quote; update(); } }, quote)));
        const name = used.length === 1 ? 'Chữ trên màn' : `Chữ ${i + 1}`;
        return [h('label', { class: 'field' }, `${name} (tối đa ${max} ký tự)`, input), chips];
      });

      let photoRow = null;
      if (design.photo || design.bg) {
        const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
        file.addEventListener('change', () => {
          const chosen = file.files[0];
          if (!chosen) return;
          reading++;
          label();
          decoding = decoding.then(run(async () => {
            const picture = await fileImage(chosen);
            env.bg = design.photo ? photoBackground(picture, design.photo) : wholePicture(picture);
            draft = { ...draft, bg: env.bg.toDataURL() };
            paint();
          })).then(() => { reading--; label(); });
        });
        photoRow = h('div', {}, h('button', { type: 'button', class: 'btn', onclick: () => file.click() }, 'Đổi ảnh'), file);
      }

      paint();
      const content = [canvas, photoRow, ...fields.flat()].filter(Boolean);
      const answer = confirmDialog({ title, body: overPicture, content, ok: 'Gửi', cancel: 'Đóng' });
      ok = canvas.closest('dialog').querySelector('button[value=yes]');
      label();
      device.addEventListener('change', label);
      const yes = await answer;
      device.removeEventListener('change', label);
      if (!yes) return;
      if (!changed()) return show(slot);
      if (!(await sendLayout({ device }, slot, draft, undefined, { keepBackground: draft.bg === design.bg }))) return;
      store.set(`design.${slot}`, draft);
      store.set('design.last', slot);
      lastPreviewKey = '';
      render();
    }

    function buildPreview(s) {
      if (s.status !== 'connected') {
        return h('div', { class: 'screen empty' },
          icon('screen', 36),
          h('strong', {}, 'Chưa kết nối màn'),
          h('span', { class: 'muted' }, 'Kết nối để xem nội dung đang hiện và đổi giao diện.'));
      }
      if (s.mode === 0) {
        const thumb = store.get(`thumb.${s.mac}.${s.curSlot}`);
        return thumb
          ? h('img', { class: 'screen', src: thumb, alt: `Ảnh trong khe ${s.curSlot + 1}` })
          : h('div', { class: 'screen empty' }, 'Màn đang hiện ảnh gửi từ nơi khác.');
      }
      const design = (s.mode === 22 || s.mode === 23) && store.get(`design.${s.mode - 22}`);
      if (hasDesign(design)) {
        const canvas = W.designCanvas(design);
        canvas.className = 'screen';
        return canvas;
      }
      const layout = LAYOUTS.find(l => l.mode === s.mode);
      return h('div', { class: 'screen', style: 'overflow:hidden', html: previewSvg(layout?.kind || 'month') });
    }

    // ---- Static lead elements updated in place ----
    const actBanner = h('a', { class: 'banner', href: '#settings', hidden: true }, 'Màn chưa kích hoạt. Mở Thiết bị để nhập mã.');
    const previewHolder = h('div', {});
    const statusTitle = h('strong', {});
    const factsEl = h('span', { class: 'muted num' });
    const previewNote = h('p', { class: 'muted', hidden: true }, 'Hình minh họa theo bản lưu trên máy này. Sửa mà chưa gửi thì màn vẫn hiện bản cũ.');
    const primaryBtn = h('button', { type: 'button', class: 'btn primary block' });
    primaryBtn.addEventListener('click', run(async () => {
      const s = device.state;
      if (s.status !== 'connected') return connect();
      if (await keepImage()) return;
      await device.syncTime();
      toast('Đã đồng bộ giờ. Màn đang vẽ lại, chờ khoảng 30 giây.');
    }));

    const quickBtn = h('button', { type: 'button', class: 'btn tonal block', hidden: true, onclick: run(async () => {
      const slot = editableSlot(device.state);
      if (slot !== null) await openDesign(slot);
    }) }, 'Đổi chữ, ảnh');

    lead.append(
      actBanner,
      h('div', { class: 'card' },
        previewHolder,
        h('div', { class: 'row between' }, statusTitle, factsEl),
        previewNote),
      h('div', { class: 'actionbar' }, quickBtn, primaryBtn));

    // ---- Static rest elements (built once, updated in place to keep focus & avoid SVG rebuilds) ----
    const mine = designSlots({ device, store, value: -1, onPick: i => {
      // Nothing is on screen yet just because its card was tapped.
      mine.value = device.state.status === 'connected' ? device.state.mode - 22 : -1;
      mine.refresh();
      // Connected, any slot can be shown, even one this browser has no copy of.
      if (device.state.status === 'connected' || hasDesign(store.get(`design.${i}`))) return run(() => openDesign(i))();
      wanted = i;
      toast(`Chạm một mẫu để cho vào Thiết kế ${i + 1}.`);
      reveal(templateTitle);
      templateList.querySelector('button')?.focus({ preventScroll: true });
    } });

    const templateTitle = h('h2', {}, 'Mẫu có sẵn');
    const templateButtons = W.TEMPLATES.map(t => h('button', { type: 'button', class: 'layout', onclick: pickTemplate(t) },
      W.templatePreview(t), h('strong', {}, t.name), h('span', { class: 'muted' }, t.note)));
    const templateList = h('div', { class: 'layouts' }, templateButtons);

    const filterBar = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Lọc giao diện' },
      FILTERS.map(([id, label]) => h('button', {
        type: 'button',
        'data-filter': id,
        'aria-pressed': String(id === layoutFilter),
        onclick: () => {
          layoutFilter = id;
          for (const b of filterBar.children) b.setAttribute('aria-pressed', String(b.dataset.filter === layoutFilter));
          updateLayouts();
        },
      }, label)));

    const builtinItems = LAYOUTS.filter(l => l.mode !== 22 && l.mode !== 23).map(l => ({
      layout: l,
      btn: h('button', { type: 'button', class: 'layout', onclick: pick(l.mode) },
        h('span', { html: previewSvg(l.kind) }),
        h('strong', {}, l.name),
        h('span', { class: 'muted' }, CONTENTS[l.kind]),
        h('span', { class: 'muted' }, l.everyMinute ? 'Cập nhật mỗi phút' : 'Cập nhật lúc 0h')),
    }));
    const builtinList = h('div', { class: 'layouts' }, builtinItems.map(item => item.btn));

    rest.append(
      h('div', { class: 'quick' }, QUICK.map(([id, label, ic]) => h('button', { type: 'button', onclick: () => navigate(id) }, icon(ic), label))),
      h('h2', {}, 'Hai thiết kế trên màn'),
      mine,
      h('p', { class: 'muted' }, 'Chạm ô để sửa chữ, ảnh hoặc hiện lên màn. Muốn thay bằng mẫu, chọn bên dưới.'),
      templateTitle,
      h('p', { class: 'muted' }, 'Chạm một mẫu, rồi chọn cho vào Thiết kế 1 hay 2.'),
      templateList,
      h('h2', {}, 'Giao diện của màn (hầu hết có âm lịch)'),
      filterBar,
      builtinList);

    function updateLayouts() {
      const s = device.state;
      const connected = s.status === 'connected';
      const busyRedraw = connected && s.redrawing;
      for (const { layout, btn } of builtinItems) {
        btn.hidden = !matchesFilter(layout, layoutFilter);
        btn.setAttribute('aria-pressed', String(connected && s.mode === layout.mode));
        btn.disabled = busyRedraw;
      }
      for (const btn of templateButtons) btn.disabled = busyRedraw;
    }

    let drawnLook = lookKey();
    /** The small pictures are built once; redraw them when the panel's look or the minute changes. */
    function redrawThumbnails() {
      if (lookKey() === drawnLook) return;
      drawnLook = lookKey();
      templateButtons.forEach((button, i) => button.firstChild.replaceWith(W.templatePreview(W.TEMPLATES[i])));
      for (const { layout, btn } of builtinItems) btn.firstChild.innerHTML = previewSvg(layout.kind);
    }

    function render() {
      redrawThumbnails();
      const s = device.state;
      const connected = s.status === 'connected';
      const layout = LAYOUTS.find(l => l.mode === s.mode);
      const batteryText = s.battery ? `Pin ${batteryPercent(s.battery * 1000)}% (${s.battery.toFixed(2).replace('.', ',')} V)` : null;
      const facts = connected ? [batteryText, s.temp != null ? `${s.temp} °C` : null].filter(Boolean).join(' · ') : '';

      actBanner.hidden = !(connected && s.activated === false);

      const previewKey = connected
        ? `${s.status}:${s.mac}:${s.mode}:${s.curSlot}:${lookKey()}`
        : 'disconnected';
      if (previewKey !== lastPreviewKey) {
        lastPreviewKey = previewKey;
        previewHolder.replaceChildren(buildPreview(s));
      }

      statusTitle.textContent = !connected ? 'Chưa kết nối' : s.mode === 0 ? 'Đang hiện ảnh' : layout?.name || 'Đang đọc…';
      factsEl.textContent = facts;
      previewNote.hidden = !(connected && s.mode !== 0);
      const unsaved = connected && (s.mode === 22 || s.mode === 23) && !hasDesign(store.get(`design.${s.mode - 22}`));
      previewNote.textContent = unsaved
        ? 'Trình duyệt này chưa lưu thiết kế đang hiện, nên không xem trước hay đổi nhanh được. Gửi lại một lần từ đây là được.'
        : 'Hình minh họa theo bản lưu trên máy này. Sửa mà chưa gửi thì màn vẫn hiện bản cũ.';
      quickBtn.hidden = editableSlot(s) === null;
      quickBtn.disabled = s.redrawing;

      if (connected) {
        primaryBtn.disabled = s.redrawing;
        primaryBtn.replaceChildren(...[
          s.redrawing ? null : icon('clock', 20),
          s.redrawing ? `Chờ vẽ lại (${s.redrawLeft}s)…` : 'Đồng bộ giờ',
        ].filter(Boolean));
      } else {
        primaryBtn.disabled = s.status === 'connecting' || s.reconnecting;
        primaryBtn.textContent = s.reconnecting
          ? 'Đang nối lại…'
          : s.status === 'connecting'
            ? 'Đang kết nối…'
            : device.hasRememberedDevice
              ? 'Kết nối lại màn'
              : 'Kết nối màn';
      }

      mine.value = connected ? s.mode - 22 : -1;
      mine.refresh();
      updateLayouts();
    }

    device.addEventListener('change', render);
    addEventListener('minute', render);
    render();
    return () => {
      device.removeEventListener('change', render);
      removeEventListener('minute', render);
    };
  },
};
