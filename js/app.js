// App shell: hash routing, navigation, connection chip. Each screen module exports
// { title, mount(main, ctx) } and may return a cleanup function from mount.
import { h, icon, toast, confirmDialog, busy } from './ui.js';
import { store } from './store.js';
import { BleTransport } from './ble.js';
import { MockTransport } from './mock.js';
import { Device } from './device.js';
import { followPanel } from './render.js';
import home from './screens/home.js';
import content from './screens/content.js';
import settings from './screens/settings.js';
import note from './screens/note.js';
import image from './screens/image.js';
import weather from './screens/weather.js';
import todo from './screens/todo.js';
import timetable from './screens/timetable.js';
import designer from './screens/designer.js';

const LAST_DEVICE_KEY = 'eink_last_device_id';
const getPreferredId = () => {
  try { return localStorage.getItem(LAST_DEVICE_KEY) || null; } catch { return null; }
};
const setPreferredId = id => {
  try {
    if (id) localStorage.setItem(LAST_DEVICE_KEY, id);
    else localStorage.removeItem(LAST_DEVICE_KEY);
  } catch {}
};

const params = new URLSearchParams(location.search);
const mock = params.has('mock');
const device = new Device(mock ? new MockTransport(params) : new BleTransport(), {
  redrawMs: mock ? 2000 : 30000,
  autoReconnect: !mock,
  getPreferredId,
  setPreferredId,
});
store.onError = () => toast('Không lưu được: bộ nhớ trình duyệt đã đầy.', { error: true });

const routes = { home, content, settings, note, image, weather, todo, timetable, designer };
const parents = { note: 'home', timetable: 'home', designer: 'home', image: 'content', weather: 'content', todo: 'content' };
const tabs = [['home', 'Màn hình', 'screen'], ['content', 'Nội dung', 'content'], ['settings', 'Thiết bị', 'device']];

const view = document.getElementById('view');
const chip = document.getElementById('conn');
const back = document.getElementById('back');
let cleanup = null;

async function connect(options = {}) {
  if (!mock && !BleTransport.supported()) {
    toast('Trình duyệt này không có Web Bluetooth. Dùng Chrome trên Mac hoặc Android.', { error: true });
    return false;
  }
  try {
    return await device.connect(options);
  } catch (e) {
    if (!e.cancelled) toast(e.message || 'Kết nối thất bại.', { error: true });
    return false;
  }
}

const chooseDevice = () => connect({ pick: true });
const ctx = { device, store, toast, confirm: confirmDialog, busy, connect, chooseDevice, navigate: id => { location.hash = id; } };

function render() {
  const id = Object.hasOwn(routes, location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  const screen = routes[id];
  cleanup?.();
  view.className = '';
  view.replaceChildren();
  document.getElementById('title').textContent = id === 'home' ? 'E-ink Studio' : screen.title;
  document.title = id === 'home' ? 'E-ink Studio' : `${screen.title} · E-ink Studio`;
  back.hidden = !parents[id];
  back.onclick = () => ctx.navigate(parents[id]);
  for (const a of document.querySelectorAll('#nav a')) {
    a.toggleAttribute('aria-current', false);
    if (a.dataset.id === (parents[id] || id)) a.setAttribute('aria-current', 'page');
  }
  cleanup = screen.mount(view, ctx) || null;
  view.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function renderChip() {
  const { status, redrawing, redrawLeft, reconnecting } = device.state;
  chip.dataset.state = redrawing || reconnecting || status === 'connecting' ? 'busy' : status === 'connected' ? 'on' : 'off';
  chip.textContent = redrawing
    ? (redrawLeft > 0 ? `Đang vẽ lại (${redrawLeft}s)` : 'Đang vẽ lại…')
    : reconnecting
      ? 'Đang nối lại…'
      : status === 'connected'
        ? device.state.name.replace('DIY-4_2-', 'Màn ')
        : status === 'connecting'
          ? 'Đang kết nối…'
          : 'Kết nối';
}

document.getElementById('nav').append(...tabs.map(([id, label, ic]) =>
  h('a', { href: `#${id}`, 'data-id': id }, h('span', { class: 'pill' }, icon(ic)), label)));
back.append(icon('back'));
chip.addEventListener('click', async () => {
  const { status, reconnecting } = device.state;
  if (status === 'disconnected' && !reconnecting) return connect();
  const prompt = reconnecting
    ? { title: 'Hủy kết nối lại?', body: 'Dừng tự động kết nối lại với màn.', ok: 'Hủy' }
    : status === 'connecting'
      ? { title: 'Hủy kết nối?', body: 'Dừng kết nối đang thử.', ok: 'Hủy kết nối' }
      : { title: 'Ngắt kết nối?', body: 'Màn giữ nguyên nội dung đang hiện.', ok: 'Ngắt' };
  if (await confirmDialog(prompt)) device.disconnect();
});
// Registered before any screen mounts, so their redraws already see the new settings.
device.addEventListener('change', () => followPanel(device.state));
device.addEventListener('change', renderChip);
// Previews show a clock: tell the screen on show when the minute turns.
let minute = Math.floor(Date.now() / 60000);
setInterval(() => {
  const now = Math.floor(Date.now() / 60000);
  if (now === minute || document.hidden) return;
  minute = now;
  dispatchEvent(new Event('minute'));
}, 2000);
device.addEventListener('reconnected', () => toast('Đã kết nối lại với màn.'));
device.addEventListener('lost', () => toast('Mất kết nối với màn.', { error: true }));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !mock && BleTransport.supported()) device.autoConnect();
});
addEventListener('hashchange', render);
renderChip();
render();
if (!mock && BleTransport.supported()) device.autoConnect();
