import { h, toast, confirmDialog, reveal } from '../ui.js';
import { batteryPercent } from '../protocol.js';
import { loadImage } from '../render.js';

/** A truncated picture passes the header check, so decode every one before importing. */
async function checkPictures(backup) {
  const urls = Object.entries(backup?.data ?? {}) // only the keys that hold pictures; a note may quote a data URL
    .flatMap(([key, v]) => (key.startsWith('thumb.') ? [v] : key.startsWith('design.') ? [v?.bg, v?.icon?.url] : []))
    .filter(url => typeof url === 'string' && url.startsWith('data:image/png'));
  await Promise.all(urls.map(loadImage)).catch(() => { throw new Error('File sao lưu có ảnh bị hỏng. Chưa thay đổi gì.'); });
}

const CHROME_FLAG_URL = 'chrome://flags/#enable-web-bluetooth-new-permissions-backend';

export default {
  title: 'Thiết bị',
  mount(main, { device, store, connect, chooseDevice }) {
    const act = fn => async () => {
      try { await fn(); } catch (e) { toast(e.message, { error: true }); }
      render();
    };

    const busyControls = () => device.state.status !== 'connected' || device.state.redrawing;

    function segmented(label, key, options) {
      return h('div', { class: 'field' }, label,
        h('div', { class: 'segmented', role: 'group', 'aria-label': label }, options.map(([value, text]) =>
          h('button', {
            type: 'button',
            'data-focus': `${key}:${value}`,
            'aria-pressed': String(device.state[key] === value),
            disabled: busyControls(),
            onclick: act(async () => {
              await device.setSetting(key, value);
              toast('Đã đổi cài đặt. Màn đang vẽ lại, chờ khoảng 30 giây.');
            }),
          }, text))));
    }
    function toggle(label, key) {
      const input = h('input', {
        type: 'checkbox',
        'data-focus': key,
        checked: !!device.state[key],
        disabled: busyControls(),
      });
      input.addEventListener('change', act(async () => {
        await device.setSetting(key, input.checked ? 1 : 0);
        toast(key === 'hourlyFull' ? 'Đã lưu cài đặt.' : 'Đã đổi cài đặt. Màn đang vẽ lại, chờ khoảng 30 giây.');
      }));
      return h('label', { class: 'switch' }, h('span', {}, label), input);
    }

    // Created once so a status update cannot wipe a half-pasted key.
    const keyInput = h('input', {
      class: 'input',
      'data-focus': 'act-key',
      autocomplete: 'off',
      spellcheck: false,
      placeholder: 'Dán mã 256 ký tự hex từ người bán',
      'aria-label': 'Mã kích hoạt',
    });
    function activationCard() {
      const copyMac = h('button', {
        type: 'button',
        class: 'btn',
        'data-focus': 'copy-mac',
        disabled: !device.state.mac,
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(device.state.mac);
            toast('Đã chép địa chỉ MAC.');
          } catch {
            toast('Không chép được tự động, hãy chọn và chép thủ công.', { error: true });
          }
        },
      }, 'Sao chép');
      return h('div', { class: 'card' },
        h('h2', {}, 'Màn chưa kích hoạt'),
        h('p', {}, 'Gửi mã máy này cho người bán để nhận mã kích hoạt:'),
        h('div', { class: 'row between' },
          h('strong', { class: 'num', style: 'overflow-wrap:anywhere' }, device.state.mac || '—'),
          copyMac),
        keyInput,
        h('button', { class: 'btn tonal', 'data-focus': 'activate', onclick: act(async () => {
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
      let backup;
      try {
        backup = JSON.parse(await file.text());
      } catch {
        throw new Error('File sao lưu không hợp lệ.');
      }
      await checkPictures(backup);
      if (!(await confirmDialog({
        title: 'Nhập dữ liệu từ file?',
        body: 'Ghi chú, việc cần làm, thời khóa biểu và thiết kế trên máy này sẽ bị thay bằng nội dung trong file.',
        ok: 'Nhập file',
        danger: true,
      }))) return;
      store.importAll(backup);
      toast('Đã nhập dữ liệu.');
    }));

    const body = h('div', { class: 'stack' });
    function render() {
      const activeFocus = document.activeElement?.dataset?.focus || (document.activeElement === keyInput ? 'act-key' : null);
      const s = device.state;
      const connected = s.status === 'connected';
      const battery = s.battery ? `${batteryPercent(s.battery * 1000)}% (${s.battery.toFixed(2).replace('.', ',')} V)` : '';
      const info = [['Tên', s.name], ['Firmware', s.fw], ['Địa chỉ', s.mac], ['Pin', battery], ['Nhiệt độ', s.temp != null ? `${s.temp} °C` : '']];
      const redrawNotice = connected && s.redrawing
        ? h('p', { class: 'muted', role: 'status' }, `Đang vẽ lại (${s.redrawLeft}s)… Chờ xong rồi đổi cài đặt tiếp.`)
        : null;
      const remembered = device.hasRememberedDevice;
      const connectCard = !connected ? h('div', { class: 'card' },
        h('p', {}, s.reconnecting ? 'Đang tự động kết nối lại với màn…' : 'Kết nối để xem và đổi cài đặt của màn.'),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', 'data-focus': 'connect', disabled: s.status === 'connecting' || s.reconnecting, onclick: connect },
            s.reconnecting ? 'Đang nối lại…' : s.status === 'connecting' ? 'Đang kết nối…' : remembered ? 'Kết nối lại' : 'Kết nối'),
          remembered ? h('button', { class: 'btn', 'data-focus': 'choose-device', disabled: s.status === 'connecting' || s.reconnecting, onclick: chooseDevice }, 'Chọn màn khác') : null)) : null;
      const infoCard = connected ? h('div', { class: 'card' }, h('h2', {}, 'Thông tin'),
        h('dl', { class: 'grid-2', style: 'margin:0' }, info.map(([k, v]) => h('div', {}, h('dt', { class: 'muted' }, k), h('dd', { class: 'num', style: 'margin:0;overflow-wrap:anywhere' }, v || '—')))),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn', 'data-focus': 'switch-device', onclick: act(async () => {
            await chooseDevice();
          }) }, 'Đổi màn khác'),
          device.transport.canForget ? h('button', { type: 'button', class: 'btn danger', 'data-focus': 'forget-device', onclick: act(async () => {
            if (await confirmDialog({ title: 'Quên thiết bị này?', body: 'Lần sau Chrome sẽ hỏi chọn lại màn khi kết nối.', ok: 'Quên', danger: true })) {
              await device.forget();
              toast('Đã quên thiết bị.');
            }
          }) }, 'Quên thiết bị') : null)) : null;
      const autoConnectHelp = h('details', { class: 'card' },
        h('summary', { 'data-focus': 'auto-help' }, 'Tự động kết nối trên Chrome'),
        h('div', { class: 'stack' },
          h('p', { class: 'muted' }, 'Mặc định Chrome không nhớ quyền Bluetooth sau khi tải lại trang. Để tự động kết nối khi mở web trên Mac và Android, mở đường dẫn sau, chọn Enabled rồi khởi động lại Chrome:'),
          h('div', { class: 'row between' },
            h('code', { style: 'font-size:.8125rem;overflow-wrap:anywhere;flex:1;min-width:0' }, CHROME_FLAG_URL),
            h('button', { type: 'button', class: 'btn', 'data-focus': 'copy-flag', onclick: async () => {
              try {
                await navigator.clipboard.writeText(CHROME_FLAG_URL);
                toast('Đã chép đường dẫn.');
              } catch {
                toast('Không chép được tự động, hãy chọn và chép thủ công.', { error: true });
              }
            } }, 'Sao chép đường dẫn'))));
      // Rebuilding must not fold away a section the user has open.
      const open = [...body.querySelectorAll('details')].map(d => d.open);
      body.replaceChildren(...[
        connected && s.activated === false ? activationCard() : null,
        connectCard,
        infoCard,
        h('div', { class: 'card' }, h('h2', {}, 'Hiển thị'),
          redrawNotice,
          segmented('Hiển thị pin', 'battStyle', [[0, 'Biểu tượng'], [1, 'Phần trăm'], [2, 'Điện áp']]),
          segmented('Định dạng giờ', 'timeFmt', [[0, '24 giờ'], [1, '12 giờ']]),
          toggle('Làm mới toàn màn mỗi giờ', 'hourlyFull'),
          toggle('Chữ đậm hơn (cho mực đen nhạt)', 'darkBoost'),
          h('button', { class: 'btn danger', 'data-focus': 'clear', disabled: busyControls(), onclick: act(async () => {
            if (await confirmDialog({ title: 'Xóa màn hình?', body: 'Nội dung đang hiện sẽ bị xóa trắng.', ok: 'Xóa', danger: true })) {
              await device.clear();
              toast('Đã gửi lệnh xóa màn. Chờ khoảng 30 giây.');
            }
          }) }, 'Xóa màn hình')),
        h('div', { class: 'card' }, h('h2', {}, 'Dữ liệu trên máy này'),
          h('p', { class: 'muted' }, 'Ghi chú, việc cần làm, thời khóa biểu và thiết kế được lưu trong trình duyệt.'),
          h('div', { class: 'row' },
            h('button', { class: 'btn', 'data-focus': 'export', onclick: exportData }, 'Xuất file'),
            h('button', { class: 'btn', 'data-focus': 'import', onclick: () => importInput.click() }, 'Nhập file'),
            importInput)),
        autoConnectHelp,
        h('details', { class: 'card' }, h('summary', { 'data-focus': 'log' }, 'Nhật ký kết nối'),
          h('pre', { style: 'white-space:pre-wrap;overflow-wrap:anywhere;font-size:.75rem;margin:0' }, device.log.slice(-80).join('\n') || 'Chưa có gì.')),
      ].filter(Boolean));
      body.querySelectorAll('details').forEach((d, i) => { d.open = !!open[i]; });
      if (activeFocus) {
        const next = body.querySelector(`[data-focus="${activeFocus}"]`);
        if (next && !next.disabled) next.focus({ preventScroll: true });
      }
    }

    main.append(body);
    device.addEventListener('change', render);
    render();
    return () => device.removeEventListener('change', render);
  },
};
