import { h, toast, confirmDialog, reveal } from '../ui.js';
import { loadImage } from '../render.js';

/** A truncated picture passes the header check, so decode every one before importing. */
async function checkPictures(backup) {
  const urls = Object.entries(backup?.data ?? {}) // only the keys that hold pictures; a note may quote a data URL
    .flatMap(([key, v]) => (key.startsWith('thumb.') ? [v] : key.startsWith('design.') ? [v?.bg, v?.icon?.url] : []))
    .filter(url => typeof url === 'string' && url.startsWith('data:image/png'));
  await Promise.all(urls.map(loadImage)).catch(() => { throw new Error('File sao lưu có ảnh bị hỏng. Chưa thay đổi gì.'); });
}

export default {
  title: 'Thiết bị',
  mount(main, { device, store, connect }) {
    const act = fn => async () => {
      try { await fn(); } catch (e) { toast(e.message, { error: true }); }
      render();
    };

    function segmented(label, key, options) {
      return h('div', { class: 'field' }, label,
        h('div', { class: 'segmented', role: 'group', 'aria-label': label }, options.map(([value, text]) =>
          h('button', { type: 'button', 'aria-pressed': String(device.state[key] === value), disabled: device.state.status !== 'connected', onclick: act(() => device.setSetting(key, value)) }, text))));
    }
    function toggle(label, key) {
      const input = h('input', { type: 'checkbox', checked: !!device.state[key], disabled: device.state.status !== 'connected' });
      input.addEventListener('change', act(() => device.setSetting(key, input.checked ? 1 : 0)));
      return h('label', { class: 'switch' }, h('span', {}, label), input);
    }

    // Created once so a status update cannot wipe a half-pasted key.
    const keyInput = h('input', { class: 'input', autocomplete: 'off', spellcheck: false, 'aria-label': 'Mã kích hoạt' });
    function activationCard() {
      return h('div', { class: 'card' },
        h('h2', {}, 'Màn chưa kích hoạt'),
        h('p', {}, 'Gửi mã máy này cho người bán để nhận mã kích hoạt: ', h('strong', { class: 'num' }, device.state.mac || '—')),
        keyInput,
        h('button', { class: 'btn tonal', onclick: act(async () => {
          try { await device.activate(keyInput.value); } catch (e) { reveal(keyInput); throw e; }
          toast('Đã kích hoạt.');
        }) }, 'Kích hoạt'));
    }

    function exportData() {
      const url = URL.createObjectURL(new Blob([JSON.stringify(store.exportAll())], { type: 'application/json' }));
      h('a', { href: url, download: 'eink-studio-backup.json' }).click();
      URL.revokeObjectURL(url);
    }
    const importInput = h('input', { type: 'file', accept: 'application/json', hidden: true });
    importInput.addEventListener('change', act(async () => {
      const file = importInput.files[0];
      importInput.value = ''; // picking the same file again must fire 'change'
      if (!file) return;
      const backup = JSON.parse(await file.text());
      await checkPictures(backup);
      store.importAll(backup);
      toast('Đã nhập dữ liệu.');
    }));

    const body = h('div', { class: 'stack' });
    function render() {
      const typing = document.activeElement === keyInput;
      const s = device.state;
      const connected = s.status === 'connected';
      const info = [['Tên', s.name], ['Firmware', s.fw], ['Địa chỉ', s.mac], ['Pin', s.battery ? `${s.battery.toFixed(2).replace('.', ',')} V` : ''], ['Nhiệt độ', s.temp != null ? `${s.temp} °C` : '']];
      body.replaceChildren(...[
        connected && s.activated === false ? activationCard() : null,
        !connected ? h('div', { class: 'card' }, h('p', {}, 'Kết nối để xem và đổi cài đặt của màn.'), h('button', { class: 'btn primary', onclick: connect }, 'Kết nối')) : null,
        connected ? h('div', { class: 'card' }, h('h2', {}, 'Thông tin'),
          h('dl', { class: 'grid-2', style: 'margin:0' }, info.map(([k, v]) => h('div', {}, h('dt', { class: 'muted' }, k), h('dd', { class: 'num', style: 'margin:0;overflow-wrap:anywhere' }, v || '—'))))) : null,
        h('div', { class: 'card' }, h('h2', {}, 'Hiển thị'),
          segmented('Hiển thị pin', 'battStyle', [[0, 'Biểu tượng'], [1, 'Phần trăm'], [2, 'Điện áp']]),
          segmented('Định dạng giờ', 'timeFmt', [[0, '24 giờ'], [1, '12 giờ']]),
          toggle('Làm mới toàn màn mỗi giờ', 'hourlyFull'),
          toggle('Chữ đậm hơn (cho mực đen nhạt)', 'darkBoost'),
          h('button', { class: 'btn danger', disabled: !connected, onclick: act(async () => {
            if (await confirmDialog({ title: 'Xóa màn hình?', body: 'Nội dung đang hiện sẽ bị xóa trắng.', ok: 'Xóa', danger: true })) await device.clear();
          }) }, 'Xóa màn hình')),
        h('div', { class: 'card' }, h('h2', {}, 'Dữ liệu trên máy này'),
          h('p', { class: 'muted' }, 'Ghi chú, việc cần làm, thời khóa biểu và thiết kế được lưu trong trình duyệt.'),
          h('div', { class: 'row' }, h('button', { class: 'btn', onclick: exportData }, 'Xuất file'), h('button', { class: 'btn', onclick: () => importInput.click() }, 'Nhập file'), importInput)),
        h('details', { class: 'card' }, h('summary', {}, 'Nhật ký kết nối'),
          h('pre', { style: 'white-space:pre-wrap;overflow-wrap:anywhere;font-size:.75rem;margin:0' }, device.log.slice(-80).join('\n') || 'Chưa có gì.')),
      ].filter(Boolean));
      if (typing && keyInput.isConnected) keyInput.focus({ preventScroll: true });
    }

    main.append(body);
    device.addEventListener('change', render);
    render();
    return () => device.removeEventListener('change', render);
  },
};
