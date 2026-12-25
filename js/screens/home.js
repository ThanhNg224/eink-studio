import { h, icon, toast, confirmDialog } from '../ui.js';
import { LAYOUTS } from '../protocol.js';
import { previewSvg, CONTENTS } from '../previews.js';
import { createCanvas, loadImage } from '../render.js';
import { sendLayout } from '../send.js';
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

    const pickTemplate = t => run(async () => {
      if (device.state.status !== 'connected') return connect();
      if (!(await confirmDialog({ title: `Gửi «${t.name}» lên màn?`, body: 'Mẫu này sẽ thay «Thiết kế 1» trên màn và trong ứng dụng.', ok: 'Gửi' }))) return;
      const { design } = W.fromTemplate(t);
      if (!(await sendLayout({ device }, 0, design))) return;
      store.set('design.0', design);
      store.set('design.last', 0);
      render();
    });

    /** The design saved for this slot, painted once its pictures have loaded. */
    function savedDesign(design) {
      const { canvas, ctx } = createCanvas();
      canvas.className = 'screen';
      const env = { texts: design.texts || [], bg: null, icon: null };
      W.paintDesign(ctx, design, env);
      Promise.all([design.bg, design.icon?.url].map(url => (url ? loadImage(url) : null))).then(([bg, image]) => {
        env.bg = bg;
        env.icon = image ? { w: design.icon.w, h: design.icon.h, image } : null;
        W.paintDesign(ctx, design, env);
      }).catch(() => {}); // the designer screen reports unreadable pictures
      return canvas;
    }

    function currentPreview() {
      const s = device.state;
      if (s.mode === 0) {
        const thumb = store.get(`thumb.${s.mac}.${s.curSlot}`);
        return thumb ? h('img', { class: 'screen', src: thumb, alt: `Ảnh trong khe ${s.curSlot + 1}` }) : h('div', { class: 'screen empty' }, 'Màn đang hiện ảnh gửi từ nơi khác.');
      }
      const design = (s.mode === 22 || s.mode === 23) && store.get(`design.${s.mode - 22}`);
      if (design?.widgets?.length) return savedDesign(design);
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

      rest.replaceChildren(
        h('div', { class: 'quick' }, QUICK.map(([id, label, ic]) => h('button', { onclick: () => navigate(id) }, icon(ic), label))),
        h('h2', {}, 'Mẫu không âm lịch'),
        h('div', { class: 'layouts' }, templates.map(([t, thumb]) => h('button', { class: 'layout', onclick: pickTemplate(t) },
          thumb, h('strong', {}, t.name), h('span', { class: 'muted' }, t.note)))),
        h('h2', {}, 'Giao diện của màn (hầu hết có âm lịch)'),
        h('div', { class: 'layouts' }, LAYOUTS.map(l => h('button', { class: 'layout', 'aria-pressed': String(connected && s.mode === l.mode), onclick: pick(l.mode) },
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
