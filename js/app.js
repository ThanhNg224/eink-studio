// App shell: hash routing, navigation, connection chip. Each screen module exports
// { title, mount(main, ctx) } and may return a cleanup function from mount.
import { h, icon, toast, confirmDialog, busy } from './ui.js';
import { store } from './store.js';
import { BleTransport } from './ble.js';
import { MockTransport } from './mock.js';
import { Device } from './device.js';
import home from './screens/home.js';
import content from './screens/content.js';
import settings from './screens/settings.js';
import note from './screens/note.js';
import image from './screens/image.js';
import weather from './screens/weather.js';
import todo from './screens/todo.js';
import timetable from './screens/timetable.js';
import designer from './screens/designer.js';

const params = new URLSearchParams(location.search);
const mock = params.has('mock');
const device = new Device(mock ? new MockTransport(params) : new BleTransport(), mock ? { redrawMs: 2000 } : {});
store.onError = () => toast('Không lưu được: bộ nhớ trình duyệt đã đầy.', { error: true });

const routes = { home, content, settings, note, image, weather, todo, timetable, designer };
const parents = { note: 'home', timetable: 'home', designer: 'home', image: 'content', weather: 'content', todo: 'content' };
const tabs = [['home', 'Màn hình', 'screen'], ['content', 'Nội dung', 'content'], ['settings', 'Thiết bị', 'device']];

const view = document.getElementById('view');
const chip = document.getElementById('conn');
const back = document.getElementById('back');
let cleanup = null;

async function connect() {
  if (!mock && !BleTransport.supported()) {
    toast('Trình duyệt này không có Web Bluetooth. Dùng Chrome trên Mac hoặc Android.', { error: true });
    return;
  }
  try {
    await device.connect();
  } catch (e) {
    if (!e.cancelled) toast(e.message || 'Kết nối thất bại.', { error: true });
  }
}

const ctx = { device, store, toast, confirm: confirmDialog, busy, connect, navigate: id => { location.hash = id; } };

function render() {
  const id = Object.hasOwn(routes, location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  const screen = routes[id];
  cleanup?.();
  view.className = '';
  view.replaceChildren();
  document.getElementById('title').textContent = id === 'home' ? 'E-ink Studio' : screen.title;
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
  const { status } = device.state;
  chip.dataset.state = device.state.redrawing ? 'busy' : status === 'connected' ? 'on' : status === 'connecting' ? 'busy' : 'off';
  chip.textContent = device.state.redrawing ? 'Đang vẽ lại…' : status === 'connected' ? device.state.name.replace('DIY-4_2-', 'Màn ') : status === 'connecting' ? 'Đang kết nối…' : 'Kết nối';
}

document.getElementById('nav').append(...tabs.map(([id, label, ic]) =>
  h('a', { href: `#${id}`, 'data-id': id }, h('span', { class: 'pill' }, icon(ic)), label)));
back.append(icon('back'));
chip.addEventListener('click', async () => {
  if (device.state.status === 'disconnected') return connect();
  if (await confirmDialog({ title: 'Ngắt kết nối?', body: 'Màn giữ nguyên nội dung đang hiện.', ok: 'Ngắt' })) device.disconnect();
});
device.addEventListener('change', renderChip);
device.addEventListener('lost', () => toast('Mất kết nối với màn.', { error: true }));
addEventListener('hashchange', render);
renderChip();
render();
