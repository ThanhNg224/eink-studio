// Shared send flows: pictures (image, weather, to-do) and custom designs (designer, home).
import { h, toast, confirmDialog, busy } from './ui.js';
import { encodeLayout, packIcon, packPlanes, PICTURE_SLOTS, TEXT_MAX_BYTES } from './protocol.js';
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
  if (device.state.status !== 'connected') {
    const ok = await connect();
    if (!ok) return false;
  }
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

export const hasDesign = design => !!(design?.widgets?.length || design?.bg);

/**
 * The panel's two design slots as cards with what each one holds.
 * `value` is the highlighted slot (-1 for none) and `word` says what highlighting means here.
 */
export function designSlots({ device, store, value = 0, word = '', onPick = () => {} }) {
  const el = h('div', { class: 'design-slots', role: 'group', 'aria-label': 'Hai ô thiết kế của màn' });
  el.value = value;
  el.refresh = () => {
    const focused = [...el.children].indexOf(document.activeElement);
    const { status, mode } = device.state;
    el.replaceChildren(...[0, 1].map(i => {
      const design = store.get(`design.${i}`);
      const showing = status === 'connected' && mode === 22 + i;
      const blankText = status === 'connected' ? 'Chưa lưu trên máy này' : 'Chưa có bản xem trước';
      const note = [i === el.value && word, showing && 'Đang hiện trên màn'].filter(Boolean).join(' · ');
      return h('button', { type: 'button', class: 'design-slot', 'aria-pressed': String(i === el.value), onclick: () => { el.value = i; el.refresh(); onPick(i); } },
        hasDesign(design) ? W.designCanvas(design) : h('span', { class: 'design-blank' }, blankText),
        h('strong', {}, `Thiết kế ${i + 1}`),
        h('span', { class: 'design-note' }, note || (hasDesign(design) ? 'Đã có thiết kế' : 'Chạm để hiện hoặc sửa')));
    }));
    if (focused >= 0) el.children[focused].focus({ preventScroll: true });
  };
  el.refresh();
  return el;
}

const problem = (message, where) => Object.assign(new Error(message), { where });

/**
 * Send a custom design to design slot 0 or 1 and show it. Returns true when sent.
 * `onProblem` gets where the design needs fixing: {part}, {widget} or {text}.
 * `keepBackground` leaves an unchanged picture on the panel instead of uploading it again.
 */
export async function sendLayout({ device }, slot, design, onProblem, { keepBackground = false } = {}) {
  // Copy before the first await so later edits or a tab switch cannot mix into this send.
  const snapshot = structuredClone(design);
  snapshot.texts ||= [];
  const layout = { frame: snapshot.frame, widgets: snapshot.widgets, texts: snapshot.texts };
  const usesIcon = snapshot.widgets.some(w => w.type === 10);
  let dialog;
  try {
    // An empty design would wipe the panel's, e.g. from a browser that never had it.
    if (!snapshot.widgets.length && !snapshot.bg) throw problem('Thiết kế đang trống. Thêm thành phần hoặc chọn một mẫu trước khi gửi.', { part: 'empty' });
    if (snapshot.photo && !snapshot.bg) throw problem('Hãy chọn ảnh cho khung ảnh trước khi gửi.', { part: 'photo' });
    const long = snapshot.texts.findIndex(t => new TextEncoder().encode((t || '').normalize('NFC')).length > TEXT_MAX_BYTES);
    if (long >= 0) throw problem(`Chữ ${long + 1} dài quá, hãy rút gọn.`, { text: long });
    encodeLayout(layout); // fail before anything reaches the panel
    if (usesIcon && !snapshot.icon) throw problem('Hãy chọn hình cho biểu tượng, hoặc xóa thành phần đó.', { part: 'icon' });
    const sizes = { texts: snapshot.texts, icon: snapshot.icon };
    const tooBig = snapshot.widgets.find(w => !W.fits(w, sizes));
    if (tooBig) throw problem(`«${W.widgetName(tooBig.type)}» lớn hơn màn. Hãy giảm cỡ hoặc rút ngắn chữ.`, { widget: snapshot.widgets.indexOf(tooBig) });
    snapshot.widgets.forEach(w => { const { x, y } = W.box(w, sizes); W.place(w, x, y, sizes); }); // keep every box on the panel
    const icon = usesIcon ? packIcon(pixels(await loadImage(snapshot.icon.url)).data, snapshot.icon.w, snapshot.icon.h) : null;
    // Only skip the upload when the panel says it still has a picture for this design.
    const keep = keepBackground && !!snapshot.bg && !!(device.state.slotMask & (1 << (PICTURE_SLOTS + slot)));
    const background = snapshot.bg && !keep ? packPlanes(pixels(await loadImage(snapshot.bg)).data) : null;
    dialog = busy('Đang gửi thiết kế');
    dialog.step('Đang gửi thiết kế', 'Giữ điện thoại gần màn.');
    await device.sendDesign(slot, layout, icon, { background, keepBackground: keep, onProgress: (done, total) => dialog.progress(done, total) });
    toast('Đã gửi. Màn vẽ lại sau khoảng 30 giây.');
    return true;
  } catch (e) {
    toast(e.message, { error: true });
    if (e.where) onProblem?.(e.where);
    return false;
  } finally {
    dialog?.close();
  }
}
