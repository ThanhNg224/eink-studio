import { h, toast, reveal } from '../ui.js';
import { NOTE_MAX_BYTES } from '../protocol.js';

export default {
  title: 'Ghi chú',
  mount(main, { device, store, connect, confirm }) {
    const bytes = s => new TextEncoder().encode(s).length;
    const area = h('textarea', { id: 'note-text', rows: 5, maxlength: NOTE_MAX_BYTES, 'aria-describedby': 'note-meter' });
    area.value = store.get('note', '');
    const meter = h('p', { id: 'note-meter', class: 'muted num' });
    const send = h('button', { class: 'btn primary block' });

    const refresh = () => {
      const s = device.state;
      const used = bytes(area.value.trim());
      const over = used > NOTE_MAX_BYTES;
      meter.textContent = `${used}/${NOTE_MAX_BYTES} byte${over ? ': quá dài, hãy rút gọn' : ' (chữ có dấu tốn 2–3 byte)'}`;
      meter.style.color = over ? 'var(--danger)' : '';
      area.setAttribute('aria-invalid', String(over));
      const connected = s.status === 'connected';
      send.textContent = connected && s.redrawing
        ? `Chờ vẽ lại (${s.redrawLeft}s)…`
        : connected ? 'Gửi ghi chú' : 'Kết nối để gửi';
      send.disabled = connected && s.redrawing; // a too-long note is explained on tap
    };
    area.addEventListener('input', () => { store.set('note', area.value); refresh(); });
    send.addEventListener('click', async () => {
      const text = area.value.trim();
      if (bytes(text) > NOTE_MAX_BYTES) {
        toast('Ghi chú quá dài, hãy rút gọn.', { error: true });
        return reveal(area);
      }
      if (device.state.status !== 'connected') {
        if (!(await connect())) return;
      }
      // An empty note clears the one on the panel.
      if (!text && !await confirm({ title: 'Xóa ghi chú trên màn?', body: 'Ô ghi chú đang trống, gửi đi sẽ xóa ghi chú màn đang lưu.', ok: 'Xóa' })) return;
      send.disabled = true;
      try {
        await device.sendNote(text);
        toast('Đã gửi ghi chú. Màn đang vẽ lại, chờ khoảng 30 giây.');
      } catch (e) { toast(e.message, { error: true }); }
      refresh();
    });

    main.append(
      h('div', { class: 'card' },
        h('label', { class: 'field' }, 'Nội dung ghi chú', area), meter,
        h('p', { class: 'muted' }, 'Màn tự vẽ ghi chú và chuyển sang giao diện «Ghi chú».')),
      h('div', { class: 'actionbar' }, send));
    device.addEventListener('change', refresh);
    refresh();
    return () => device.removeEventListener('change', refresh);
  },
};
