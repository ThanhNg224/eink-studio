import { h, icon, toast, confirmDialog, reveal } from '../ui.js';
import { LAYOUTS, TEXT_MAX_BYTES } from '../protocol.js';
import { previewSvg, CONTENTS } from '../previews.js';
import { createCanvas, fileImage, photoBackground } from '../render.js';
import { designSlots, hasDesign, sendLayout } from '../send.js';
import * as W from '../widgets.js';

const QUICK = [['note', 'Ghi chú', 'note'], ['timetable', 'Thời khóa biểu', 'table'], ['designer', 'Tự thiết kế', 'design']];

export default {
  title: 'Màn hình',
  mount(main, { device, store, connect, navigate }) {
    main.className = 'split';
    const lead = h('div', { class: 'columns lead' });
    const rest = h('div', { class: 'columns' });
    main.append(lead, rest);

    // Painted once: 'change' events re-render the screen often.
    const templates = W.TEMPLATES.map(t => [t, W.templatePreview(t)]);
    const placeholder = W.templatePreview(W.TEMPLATES[0]);
    placeholder.className = 'screen';
    placeholder.style.opacity = '.45';

    /** The slot whose empty card was tapped; the next template goes there unless changed. */
    let wanted = null;

    const run = fn => async () => {
      try { await fn(); } catch (e) { toast(e.message, { error: true }); }
    };

    /** Warns when a redraw would replace a sent picture. */
    async function keepImage() {
      if (device.state.mode !== 0) return false;
      return !(await confirmDialog({ title: 'Thay ảnh đang hiện?', body: 'Màn đang hiện ảnh. Đồng hồ hoặc giao diện mới sẽ thay ảnh đó (ảnh đã lưu trong khe vẫn còn).', ok: 'Thay' }));
    }

    const pick = mode => run(async () => {
      if (device.state.status !== 'connected') return connect();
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
      if (device.state.status !== 'connected') return connect();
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
      render();
    });

    function currentPreview() {
      const s = device.state;
      if (s.mode === 0) {
        const thumb = store.get(`thumb.${s.mac}.${s.curSlot}`);
        return thumb ? h('img', { class: 'screen', src: thumb, alt: `Ảnh trong khe ${s.curSlot + 1}` }) : h('div', { class: 'screen empty' }, 'Màn đang hiện ảnh gửi từ nơi khác.');
      }
      const design = (s.mode === 22 || s.mode === 23) && store.get(`design.${s.mode - 22}`);
      if (hasDesign(design)) {
        const canvas = W.designCanvas(design);
        canvas.className = 'screen';
        return canvas;
      }
      const layout = LAYOUTS.find(l => l.mode === s.mode);
      return h('div', { class: 'screen', style: 'overflow:hidden', html: previewSvg(layout?.kind || 'month', { temp: s.temp }) });
    }

    function render() {
      const s = device.state;
      const connected = s.status === 'connected';
      const layout = LAYOUTS.find(l => l.mode === s.mode);
      const facts = connected ? [s.battery ? `Pin ${s.battery.toFixed(2).replace('.', ',')} V` : null, s.temp != null ? `${s.temp} °C` : null].filter(Boolean).join(' · ') : '';

      lead.replaceChildren(...[
        connected && s.activated === false ? h('a', { class: 'banner', href: '#settings' }, 'Màn chưa kích hoạt. Mở Thiết bị để nhập mã.') : null,
        h('div', { class: 'card' },
          connected ? currentPreview() : placeholder,
          h('div', { class: 'row between' },
            h('strong', {}, !connected ? 'Chưa kết nối' : s.mode === 0 ? 'Đang hiện ảnh' : layout?.name || 'Đang đọc…'),
            h('span', { class: 'muted num' }, facts)),
          connected && s.mode !== 0 ? h('p', { class: 'muted' }, 'Hình minh họa theo bản lưu trên máy này. Sửa mà chưa gửi thì màn vẫn hiện bản cũ.') : null),
        h('div', { class: 'actionbar' },
          connected
            ? h('button', { class: 'btn primary block', onclick: run(async () => {
                if (await keepImage()) return;
                await device.syncTime();
                toast('Đã đồng bộ giờ.');
              }) }, icon('clock', 20), 'Đồng bộ giờ')
            : h('button', { class: 'btn primary block', disabled: s.status === 'connecting', onclick: connect }, s.status === 'connecting' ? 'Đang kết nối…' : 'Kết nối màn')),
      ].filter(Boolean));

      // The panel keeps two designs; switching between them needs no new upload.
      const mine = designSlots({ device, store, value: connected ? s.mode - 22 : -1, onPick: i => {
        if (hasDesign(store.get(`design.${i}`))) {
          if (!connected) { mine.value = -1; mine.refresh(); } // nothing is showing yet
          return pick(22 + i)();
        }
        wanted = i;
        toast(`Chạm một mẫu để cho vào Thiết kế ${i + 1}.`);
        reveal(templateTitle);
        templateList.querySelector('button').focus({ preventScroll: true });
      } });
      const templateTitle = h('h2', {}, 'Mẫu có sẵn');
      const templateList = h('div', { class: 'layouts' }, templates.map(([t, thumb]) => h('button', { class: 'layout', onclick: pickTemplate(t) },
        thumb, h('strong', {}, t.name), h('span', { class: 'muted' }, t.note))));

      rest.replaceChildren(
        h('div', { class: 'quick' }, QUICK.map(([id, label, ic]) => h('button', { onclick: () => navigate(id) }, icon(ic), label))),
        h('h2', {}, 'Hai thiết kế trên màn'),
        mine,
        h('p', { class: 'muted' }, 'Chạm ô đã có để hiện lên màn. Muốn thay, chọn một mẫu bên dưới.'),
        templateTitle,
        h('p', { class: 'muted' }, 'Chạm một mẫu, rồi chọn cho vào Thiết kế 1 hay 2.'),
        templateList,
        h('h2', {}, 'Giao diện của màn (hầu hết có âm lịch)'),
        h('div', { class: 'layouts' }, LAYOUTS.filter(l => l.mode !== 22 && l.mode !== 23).map(l => h('button', { class: 'layout', 'aria-pressed': String(connected && s.mode === l.mode), onclick: pick(l.mode) },
          h('span', { html: previewSvg(l.kind, { temp: s.temp }) }),
          h('strong', {}, l.name),
          h('span', { class: 'muted' }, CONTENTS[l.kind]),
          h('span', { class: 'muted' }, l.everyMinute ? 'Cập nhật mỗi phút' : 'Cập nhật lúc 0h')))));
    }

    device.addEventListener('change', render);
    render();
    return () => device.removeEventListener('change', render);
  },
};
