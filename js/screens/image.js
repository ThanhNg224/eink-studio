import { h, icon } from '../ui.js';
import { WIDTH, HEIGHT, INK, RED, PAPER, FONT, createCanvas, dither, snap, wrapText } from '../render.js';
import { PICTURE_SLOTS } from '../protocol.js';
import { slotPicker, sendPicture } from '../send.js';
import { place, zoomAt, adjust, MAX_ZOOM } from '../image-edit.js';

const METHODS = [['floyd', 'Mịn (Floyd–Steinberg)'], ['atkinson', 'Sắc nét (Atkinson)'], ['bayer', 'Ô lưới (Bayer)'], ['none', 'Không chấm hạt']];
const INTERVALS = [[15, '15 phút'], [30, '30 phút'], [45, '45 phút'], [1, '1 giờ'], [12, '12 giờ'], [24, '24 giờ']];
const START_VIEW = { turns: 0, fit: false, zoom: 1, x: 0, y: 0 };
const PAN_STEP = 10;

export default {
  title: 'Ảnh',
  mount(main, ctx) {
    const { device, store, toast, confirm, connect } = ctx;
    main.className = 'split image-screen';

    let bitmap = null, frame = 0, alive = true, sending = false, chosenInterval = null, loads = 0, status = device.state.status;
    let view = { ...START_VIEW };
    const look = { method: 'floyd', contrast: 1.2, brightness: 0, red: true };
    const caption = { text: '', color: INK, position: 'bottom' };

    // ---- Preview ----

    const { canvas, ctx: g } = createCanvas();
    canvas.className = 'screen image-canvas';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', 'Xem trước ảnh. Phím mũi tên để di chuyển, phím + và − để phóng to, thu nhỏ.');

    function draw() {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!bitmap) return;
      const p = place(bitmap.width, bitmap.height, view);
      view = { ...view, zoom: p.zoom, x: p.x, y: p.y };
      zoomInput.value = p.zoom;

      g.fillStyle = PAPER;
      g.fillRect(0, 0, WIDTH, HEIGHT);
      g.save();
      g.imageSmoothingQuality = 'high';
      g.translate(WIDTH / 2 + p.x, HEIGHT / 2 + p.y);
      g.rotate(view.turns * Math.PI / 2);
      g.drawImage(bitmap, -bitmap.width * p.scale / 2, -bitmap.height * p.scale / 2, bitmap.width * p.scale, bitmap.height * p.scale);
      g.restore();

      const image = g.getImageData(0, 0, WIDTH, HEIGHT);
      adjust(image.data, { brightness: look.brightness, gray: !look.red });
      g.putImageData(dither(image, look), 0, 0);

      // Margins stay clean white whatever the brightness does.
      const { left, top, width, height } = p.rect;
      const x0 = Math.max(0, Math.round(left)), x1 = Math.min(WIDTH, Math.round(left + width));
      const y0 = Math.max(0, Math.round(top)), y1 = Math.min(HEIGHT, Math.round(top + height));
      g.fillStyle = PAPER;
      g.fillRect(0, 0, x0, HEIGHT);
      g.fillRect(x1, 0, WIDTH - x1, HEIGHT);
      g.fillRect(0, 0, WIDTH, y0);
      g.fillRect(0, y1, WIDTH, HEIGHT - y1);

      drawCaption();
    }

    function drawCaption() {
      const text = caption.text.trim();
      if (!text) return;
      g.font = `700 24px ${FONT}`;
      const lines = wrapText(g, text, WIDTH - 24, 2);
      const band = lines.length * 30 + 10;
      const top = caption.position === 'top' ? 0 : HEIGHT - band;
      g.fillStyle = PAPER;
      g.fillRect(0, top, WIDTH, band);
      g.fillStyle = look.red ? caption.color : INK;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      lines.forEach((line, i) => g.fillText(line, WIDTH / 2, top + 20 + i * 30));
      snap(g);
    }

    const schedule = () => { frame ||= requestAnimationFrame(draw); };
    const setView = next => {
      if (!bitmap) return;
      // Clamp immediately so dragging past an edge does not build up slack.
      const p = place(bitmap.width, bitmap.height, next);
      view = { ...next, zoom: p.zoom, x: p.x, y: p.y };
      schedule();
    };

    // ---- Direct manipulation ----

    const pointers = new Map();
    const toFrame = e => {
      const r = canvas.getBoundingClientRect();
      const k = WIDTH / r.width;
      return { x: (e.clientX - r.left) * k - WIDTH / 2, y: (e.clientY - r.top) * k - HEIGHT / 2 };
    };
    const centre = () => {
      const [a, b = a] = [...pointers.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, toFrame(e));
    });
    canvas.addEventListener('pointermove', e => {
      if (!pointers.has(e.pointerId)) return;
      const before = centre();
      pointers.set(e.pointerId, toFrame(e));
      const after = centre();
      let next = { ...view, x: view.x + after.x - before.x, y: view.y + after.y - before.y };
      if (before.spread && after.spread) next = zoomAt(next, next.zoom * after.spread / before.spread, after.x, after.y);
      setView(next);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, e => pointers.delete(e.pointerId));
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const at = toFrame(e);
      // ctrlKey marks a trackpad pinch, which reports much smaller deltas.
      setView(zoomAt(view, view.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), at.x, at.y));
    }, { passive: false });
    canvas.addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (move) setView({ ...view, x: view.x + move[0] * PAN_STEP, y: view.y + move[1] * PAN_STEP });
      else if (e.key === '+' || e.key === '=') setView(zoomAt(view, view.zoom * 1.1));
      else if (e.key === '-') setView(zoomAt(view, view.zoom / 1.1));
      else return;
      e.preventDefault();
    });

    // ---- Loading a file ----

    const fileInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
    const choose = () => fileInput.click();

    async function load(file) {
      const id = ++loads;
      const stale = () => !alive || id !== loads;
      let next;
      try {
        next = await createImageBitmap(file);
      } catch {
        if (!stale()) toast('Không mở được ảnh này. Hãy chọn ảnh JPG hoặc PNG.', { error: true });
        return;
      }
      if (stale()) return next.close();
      bitmap?.close();
      bitmap = next;
      view = { ...START_VIEW, fit: view.fit };
      refresh();
      draw();
    }
    fileInput.addEventListener('change', () => {
      if (fileInput.files[0]) load(fileInput.files[0]);
      fileInput.value = '';
    });

    const hasFiles = e => e.dataTransfer?.types.includes('Files');
    const onDragOver = e => { if (hasFiles(e)) e.preventDefault(); };
    const onDrop = e => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const file = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'));
      if (file) load(file);
      else toast('Đây không phải file ảnh.', { error: true });
    };
    const onPaste = e => {
      const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
      if (!file) return;
      e.preventDefault();
      load(file);
    };
    addEventListener('dragover', onDragOver);
    addEventListener('drop', onDrop);
    document.addEventListener('paste', onPaste);

    // ---- Controls ----

    const segmented = (label, options, current, onPick) => {
      const el = h('div', { class: 'segmented', role: 'group', 'aria-label': label });
      el.sync = () => {
        for (const [i, button] of [...el.children].entries()) button.setAttribute('aria-pressed', String(options[i][0] === current()));
      };
      el.append(...options.map(([value, text]) => h('button', { type: 'button', onclick: () => { onPick(value); el.sync(); } }, text)));
      el.sync();
      return el;
    };
    const slider = (label, { min, max, step, value }, onInput) => {
      const input = h('input', { type: 'range', min, max, step });
      input.value = value;
      input.addEventListener('input', () => onInput(Number(input.value)));
      return [h('label', { class: 'field' }, label, input), input];
    };

    const [zoomField, zoomInput] = slider('Phóng to', { min: 1, max: MAX_ZOOM, step: 0.01, value: 1 }, v => setView(zoomAt(view, v)));
    const fitMode = segmented('Cách đặt ảnh', [[false, 'Lấp đầy'], [true, 'Vừa khung']], () => view.fit, fit => setView({ ...view, fit, zoom: 1, x: 0, y: 0 }));
    const cropCard = h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: choose }, icon('image', 20), 'Đổi ảnh'),
        h('button', { type: 'button', class: 'btn', onclick: () => setView({ ...view, turns: (view.turns + 1) % 4, x: 0, y: 0 }) }, 'Xoay 90°')),
      fitMode, zoomField);

    const method = h('select', {}, METHODS.map(([value, text]) => h('option', { value }, text)));
    method.addEventListener('change', () => { look.method = method.value; schedule(); });
    const redToggle = h('input', { type: 'checkbox', checked: true });
    redToggle.addEventListener('change', () => { look.red = redToggle.checked; colorMode.hidden = !look.red; schedule(); });
    const lookCard = h('div', { class: 'card' },
      h('label', { class: 'field' }, 'Kiểu chấm hạt', method),
      slider('Tương phản', { min: 0.6, max: 2, step: 0.05, value: look.contrast }, v => { look.contrast = v; schedule(); })[0],
      slider('Độ sáng', { min: -100, max: 100, step: 5, value: look.brightness }, v => { look.brightness = v; schedule(); })[0],
      h('label', { class: 'switch' }, 'Dùng màu đỏ', redToggle));

    const captionInput = h('input', { type: 'text', maxLength: 80, placeholder: 'Không bắt buộc' });
    captionInput.addEventListener('input', () => { caption.text = captionInput.value; schedule(); });
    const colorMode = segmented('Màu chữ', [[INK, 'Chữ đen'], [RED, 'Chữ đỏ']], () => caption.color, c => { caption.color = c; schedule(); });
    const captionCard = h('div', { class: 'card' },
      h('label', { class: 'field' }, 'Chú thích trên ảnh', captionInput),
      colorMode,
      segmented('Vị trí chữ', [['top', 'Ở trên'], ['bottom', 'Ở dưới']], () => caption.position, p => { caption.position = p; schedule(); }));

    // ---- Slots ----

    const picker = slotPicker({ device, store, value: store.get('imageSlot', 0), onChange: i => { store.set('imageSlot', i); refresh(); } });
    const run = async fn => {
      try { await fn(); } catch (e) { toast(e.message, { error: true }); }
      if (alive) refresh();
    };
    const show = h('button', { type: 'button', class: 'btn', onclick: () => run(async () => {
      await device.showSlot(picker.value);
      toast('Màn đang vẽ lại ảnh, chờ khoảng 30 giây.');
    }) }, 'Hiện lên màn');
    const remove = h('button', { type: 'button', class: 'btn danger', onclick: () => run(async () => {
      const i = picker.value, { mac } = device.state;
      if (!await confirm({ title: `Xóa ảnh ở khe ${i + 1}?`, body: 'Ảnh sẽ bị xóa khỏi màn và không lấy lại được.', ok: 'Xóa', danger: true })) return;
      await device.deleteSlot(i);
      store.remove(`thumb.${mac}.${i}`);
    }) }, 'Xóa ảnh');

    const auto = h('input', { type: 'checkbox' });
    const interval = h('select', {}, INTERVALS.map(([value, text]) => h('option', { value: String(value) }, text)));
    // The pick only holds until it is written (or fails); then the panel's own value rules.
    const setCycle = on => run(async () => {
      try { await device.setAutoCycle(on, Number(interval.value)); } finally { chosenInterval = null; }
    });
    auto.addEventListener('change', () => setCycle(auto.checked));
    interval.addEventListener('change', () => {
      chosenInterval = Number(interval.value);
      if (device.state.auto) setCycle(true);
    });
    const cycleHint = h('p', { class: 'muted' });

    const slotCard = h('div', { class: 'card' },
      h('h2', {}, 'Ảnh đã lưu trên màn'),
      picker,
      h('div', { class: 'grid-2' }, show, remove),
      h('label', { class: 'switch' }, 'Tự đổi ảnh', auto),
      h('label', { class: 'field' }, 'Đổi sau mỗi', interval),
      cycleHint);

    // ---- Send ----

    const send = h('button', { type: 'button', class: 'btn primary block' });
    send.addEventListener('click', async () => {
      if (!bitmap) return choose();
      draw();
      sending = true;
      refresh();
      try {
        await sendPicture({ device, store, connect }, canvas, picker.value);
      } catch (e) {
        toast(e.message, { error: true });
      }
      sending = false;
      if (alive) refresh();
    });

    const empty = h('button', { type: 'button', class: 'image-empty', onclick: choose },
      icon('image', 40),
      h('strong', {}, 'Chọn ảnh để đưa lên màn'),
      h('span', { class: 'muted image-drop-hint' }, 'Hoặc kéo thả, dán ảnh vào đây'));
    const hint = h('p', { class: 'muted' }, 'Kéo để chỉnh vị trí, chụm hoặc cuộn để phóng to.');
    const preview = h('div', { class: 'card' }, empty, canvas, hint, fileInput);

    const sendBar = h('div', { class: 'actionbar' }, send);
    main.append(
      h('div', { class: 'columns lead' },
        preview,
        sendBar),
      h('div', { class: 'columns' },
        cropCard, lookCard, captionCard, slotCard,
        h('p', { class: 'muted' }, 'Gửi ảnh sẽ thay đồng hồ đang hiện trên màn.')));

    function refresh() {
      const s = device.state;
      const connected = s.status === 'connected';
      if (s.status !== status) { status = s.status; chosenInterval = null; }
      empty.hidden = !!bitmap;
      for (const el of [canvas, hint, cropCard, lookCard, captionCard]) el.hidden = !bitmap;

      picker.refresh();
      const waiting = connected && s.redrawing;
      const filled = Array.from({ length: PICTURE_SLOTS }, (_, i) => !!(s.slotMask & (1 << i))).filter(Boolean).length;
      const current = connected && !!(s.slotMask & (1 << picker.value));
      show.disabled = remove.disabled = !current || waiting;
      auto.checked = connected && s.auto;
      // Turning rotation off stays possible after pictures are deleted.
      auto.disabled = !connected || waiting || (!s.auto && filled < 2);
      interval.disabled = !connected || waiting || filled < 2;
      const wanted = chosenInterval ?? s.interval;
      interval.value = String(INTERVALS.some(([v]) => v === wanted) ? wanted : 1);
      cycleHint.textContent = !connected ? 'Kết nối màn để quản lý ảnh đã lưu.' : filled < 2 ? 'Cần ít nhất 2 ảnh để tự đổi.' : '';
      cycleHint.hidden = !cycleHint.textContent;

      sendBar.hidden = !bitmap;
      send.textContent = !bitmap ? 'Chọn ảnh' : s.status === 'connecting' ? 'Đang kết nối…' : waiting ? `Chờ vẽ lại (${s.redrawLeft}s)…` : connected ? 'Gửi lên màn' : 'Kết nối để gửi';
      send.disabled = sending || waiting || (!!bitmap && s.status === 'connecting');
    }

    device.addEventListener('change', refresh);
    refresh();

    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      device.removeEventListener('change', refresh);
      removeEventListener('dragover', onDragOver);
      removeEventListener('drop', onDrop);
      document.removeEventListener('paste', onPaste);
      bitmap?.close();
    };
  },
};
