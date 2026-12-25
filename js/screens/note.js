import { h, toast, reveal } from '../ui.js';
import { NOTE_MAX_BYTES } from '../protocol.js';

export default {
  title: 'Ghi chú',
  mount(main, { device, store, connect, confirm }) {
    const bytes = s => new TextEncoder().encode(s).length;
    const area = h('textarea', { id: 'note-text', rows: 5, maxlength: NOTE_MAX_BYTES });
    area.value = store.get('note', '');
    const meter = h('p', { class: 'muted num' });
    const send = h('button', { class: 'btn primary block' });

    const refresh = () => {
      const used = bytes(area.value.trim());
      meter.textContent = `${used}/${NOTE_MAX_BYTES} byte${used > NOTE_MAX_BYTES ? ': quá dài, hãy rút gọn' : ' (chữ có dấu tốn 2–3 byte)'}`;
      meter.style.color = used > NOTE_MAX_BYTES ? 'var(--danger)' : '';
      const connected = device.state.status === 'connected';
      send.textContent = connected ? 'Gửi ghi chú' : 'Kết nối để gửi';
      send.disabled = false; // a too-long note is explained on tap
    };
    area.addEventListener('input', () => { store.set('note', area.value); refresh(); });
    send.addEventListener('click', async () => {
      if (device.state.status !== 'connected') return connect();
      const text = area.value.trim();
      if (bytes(text) > NOTE_MAX_BYTES) {
        toast('Ghi chú quá dài, hãy rút gọn.', { error: true });
        return reveal(area);
      }
      // An empty note clears the one on the panel.
      if (!text && !await confirm({ title: 'Xóa ghi chú trên màn?', body: 'Ô ghi chú đang trống, gửi đi sẽ xóa ghi chú màn đang lưu.', ok: 'Xóa' })) return;
      send.disabled = true;
      try {
        await device.sendNote(text);
        toast('Đã gửi ghi chú. Màn đang vẽ lại.');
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
