// Shared send flows: pictures (image, weather, to-do) and custom designs (designer, home).
import { h, toast, confirmDialog, busy } from './ui.js';
import { encodeLayout, packIcon, packPlanes, PICTURE_SLOTS } from './protocol.js';
import { loadImage, pixels } from './render.js';
import * as W from './widgets.js';

/** Slot chooser; shows which slots already hold a picture. Call .refresh() on device changes. */
export function slotPicker({ device, store, value = 0, onChange = () => {} }) {
  const el = h('div', { class: 'slots', role: 'group', 'aria-label': 'Khe ảnh' });
  el.value = Number.isInteger(value) && value >= 0 && value < PICTURE_SLOTS ? value : 0;
  el.refresh = () => {
    const { slotMask, mac } = device.state;
    el.replaceChildren(...Array.from({ length: PICTURE_SLOTS }, (_, i) => {
      const filled = !!(slotMask & (1 << i));
      const thumb = filled ? store.get(`thumb.${mac}.${i}`) : null;
      return h('button', { type: 'button', class: 'slot', 'aria-pressed': String(i === el.value), 'aria-label': `Khe ${i + 1}${filled ? ', đang có ảnh' : ', trống'}`, onclick: () => { el.value = i; el.refresh(); onChange(i); } },
        thumb ? h('img', { src: thumb, alt: '' }) : h('span', { class: 'slot-blank' }, filled ? 'Có ảnh' : 'Trống'),
        h('span', {}, `Khe ${i + 1}`));
    }));
  };
  el.refresh();
  return el;
}

/**
 * Send a canvas that already contains only black, white and red pixels.
 * Connects first if needed; asks before overwriting a filled slot. Returns true when sent.
 */
export async function sendPicture({ device, store, connect }, canvas, slot) {
  if (device.state.status !== 'connected') { await connect(); return false; }
  if (device.state.redrawing) { toast('Màn đang vẽ lại, chờ một chút rồi gửi.'); return false; }
  const { configKnown, slotMask } = device.state;
  if (!configKnown || slotMask & (1 << slot)) {
    const body = configKnown ? 'Ảnh đang lưu trong khe này sẽ bị thay.' : 'Chưa đọc được khe nào đang có ảnh. Ảnh cũ trong khe này (nếu có) sẽ bị thay.';
    if (!await confirmDialog({ title: `Ghi đè khe ${slot + 1}?`, body, ok: 'Ghi đè' })) return false;
  }
  const ctx = canvas.getContext('2d');
  const planes = packPlanes(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  const thumb = canvas.toDataURL('image/png');
  const mac = device.state.mac;
  const key = `thumb.${mac}.${slot}`;
  // A stale thumbnail would name the wrong picture, so drop it if the new one cannot be saved.
  const remember = () => { if (!store.set(key, thumb)) store.remove(key); };
  const dialog = busy('Đang gửi ảnh…');
  try {
    await device.sendImage(slot, planes, { onProgress: (done, total) => dialog.progress(done, total) });
    remember();
    toast('Đã gửi. Màn đang vẽ lại, chờ khoảng 30 giây.');
    return true;
  } catch (e) {
    if (e.committed) remember();
    else if (e.erased) store.remove(key);
    toast(e.committed ? `${e.message} Ảnh đã lưu vào khe, bấm «Hiện lên màn» ở mục Ảnh.` : `${e.message} Hãy gửi lại.`, { error: true });
    return false;
  } finally {
    dialog.close();
  }
}

/** Send a custom design to design slot 0 or 1 and show it. Returns true when sent. */
export async function sendLayout({ device }, slot, design) {
  // Copy before the first await so later edits or a tab switch cannot mix into this send.
  const snapshot = structuredClone(design);
  snapshot.texts ||= [];
  const layout = { frame: snapshot.frame, widgets: snapshot.widgets, texts: snapshot.texts };
  const usesIcon = snapshot.widgets.some(w => w.type === 10);
  let dialog;
  try {
    // An empty design would wipe the panel's, e.g. from a browser that never had it.
    if (!snapshot.widgets.length && !snapshot.bg) throw new Error('Thiết kế đang trống. Thêm thành phần hoặc chọn một mẫu trước khi gửi.');
    encodeLayout(layout); // fail before anything reaches the panel
    if (usesIcon && !snapshot.icon) throw new Error('Hãy chọn hình cho biểu tượng, hoặc xóa thành phần đó.');
    const sizes = { texts: snapshot.texts, icon: snapshot.icon };
    const tooBig = snapshot.widgets.find(w => !W.fits(w, sizes));
    if (tooBig) throw new Error(`«${W.widgetName(tooBig.type)}» lớn hơn màn. Hãy giảm cỡ hoặc rút ngắn chữ.`);
    snapshot.widgets.forEach(w => { const { x, y } = W.box(w, sizes); W.place(w, x, y, sizes); }); // keep every box on the panel
    const icon = usesIcon ? packIcon(pixels(await loadImage(snapshot.icon.url)).data, snapshot.icon.w, snapshot.icon.h) : null;
    const background = snapshot.bg ? packPlanes(pixels(await loadImage(snapshot.bg)).data) : null;
    dialog = busy('Đang gửi thiết kế');
    dialog.step('Đang gửi thiết kế', 'Giữ điện thoại gần màn.');
    await device.sendDesign(slot, layout, icon, { background, onProgress: (done, total) => dialog.progress(done, total) });
    toast('Đã gửi. Màn vẽ lại sau khoảng 30 giây.');
    return true;
  } catch (e) {
    toast(e.message, { error: true });
    return false;
  } finally {
    dialog?.close();
  }
}
