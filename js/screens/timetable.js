import { h, toast, reveal } from '../ui.js';
import { encodeTimetable, timetableIndex, timetableMaxChars } from '../protocol.js';
import { createCanvas, snap, fit, WIDTH, HEIGHT, INK, RED, PAPER, FONT } from '../render.js';

const DAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const SESSIONS = ['Sáng', 'Chiều'];
const today = () => (new Date().getDay() + 6) % 7;

/** Approximation of the panel's drawing (docs/protocol.md §6). */
function drawPreview(ctx, { sixDays, title, cells }) {
  const days = sixDays ? 6 : 7;
  const colW = Math.floor(398 / days), left = Math.floor((WIDTH - colW * days) / 2);
  const rows = [0, 1].map(s => [4, 3, 2, 1, 0].find(p => DAYS.slice(0, days).some((_, d) => cells[timetableIndex(s, p, d)]?.trim())) + 1 || 0);
  const label = (s, x, y, color, size = 14, weight = 500, max = colW - 1) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(fit(ctx, s, max), x, y);
  };
  const line = (x, y, w, h) => { ctx.fillStyle = INK; ctx.fillRect(x, y, w, h); };

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  let y = 0;
  if (title) {
    ctx.fillStyle = RED;
    ctx.fillRect(0, 0, WIDTH, 24);
    label('THỜI KHÓA BIỂU', WIDTH / 2, 13, PAPER, 16, 700, WIDTH);
    y = 24;
  }
  const gridTop = y;
  DAYS.slice(0, days).forEach((day, d) => label(day, left + colW * (d + 0.5), y + 12, d === 6 ? RED : INK, 15, 700));
  y += 22;
  line(left, y - 1, colW * days, 1);
  const total = rows[0] + rows[1];
  const rowH = total ? Math.floor((298 - y - rows.filter(Boolean).length * 16) / total) : 0;
  rows.forEach((count, s) => {
    if (!count) return;
    line(left, y, colW * days, 16);
    label(SESSIONS[s].toUpperCase(), WIDTH / 2, y + 9, PAPER, 13, 700, WIDTH);
    y += 16;
    for (let p = 0; p < count; p++, y += rowH) {
      for (let d = 0; d < days; d++) label((cells[timetableIndex(s, p, d)] || '').trim(), left + colW * (d + 0.5), y + rowH / 2, INK);
      line(left, y + rowH - 1, colW * days, 1);
    }
  });
  for (let d = 1; d < days; d++) line(left + colW * d, gridTop, 1, 22);
  if (today() < days) {
    ctx.strokeStyle = RED;
    ctx.lineWidth = 2;
    ctx.strokeRect(left + colW * today() + 1, gridTop + 1, colW - 1, y - gridTop - 2);
  }
  snap(ctx);
}

export default {
  title: 'Thời khóa biểu',
  mount(main, { device, store, busy, connect }) {
    main.className = 'tt';
    const table = { sixDays: false, title: true, cells: Array(70).fill(''), ...store.get('timetable', {}) };
    let day = today();

    const { canvas, ctx } = createCanvas();
    canvas.className = 'screen';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Xem trước thời khóa biểu');
    const tabs = h('div', { class: 'segmented tt-tabs', role: 'group', 'aria-label': 'Chọn ngày' });
    const grid = h('div', { class: 'tt-grid' });
    const hint = h('p', { class: 'muted' });
    const send = h('button', { class: 'btn primary block' });

    const save = () => {
      if (!store.set('timetable', table)) toast('Không lưu được thời khóa biểu trên máy này.', { error: true });
    };
    const paint = () => drawPreview(ctx, table);
    const mark = input => input.setAttribute('aria-invalid', String(input.value.normalize('NFC').trim().length > timetableMaxChars(table.sixDays)));

    function cell(session, period, d) {
      const index = timetableIndex(session, period, d);
      const input = h('input', {
        type: 'text', class: 'input tt-cell', 'data-day': String(d), autocomplete: 'off', autocapitalize: 'sentences',
        'aria-label': `${DAYS[d]}, ${SESSIONS[session].toLowerCase()} tiết ${period + 1}`,
      });
      input.value = table.cells[index] || '';
      mark(input);
      const update = composing => {
        // Cutting text while an IME is still composing would break Vietnamese typing.
        const value = input.value.normalize('NFC').slice(0, timetableMaxChars(table.sixDays));
        if (!composing) { input.value = value; mark(input); }
        table.cells[index] = value;
        paint();
        save();
      };
      input.addEventListener('input', e => update(e.isComposing));
      input.addEventListener('compositionend', () => update(false));
      return input;
    }

    function selectDay(next) {
      day = next;
      for (const button of tabs.children) button.setAttribute('aria-pressed', String(Number(button.dataset.day) === day));
      for (const el of grid.querySelectorAll('[data-day]')) el.toggleAttribute('data-on', Number(el.dataset.day) === day);
    }

    function render() {
      const days = table.sixDays ? 6 : 7;
      const names = DAYS.slice(0, days);
      grid.style.setProperty('--days', days);
      tabs.replaceChildren(...names.map((name, d) => h('button', { type: 'button', 'data-day': String(d), onclick: () => selectDay(d) }, name)));
      grid.replaceChildren(
        h('span', { class: 'tt-head' }),
        ...names.map((name, d) => h('strong', { class: 'tt-head', 'data-day': String(d) }, name)),
        ...SESSIONS.flatMap((session, s) => [
          h('h2', { class: 'tt-session' }, session),
          ...[0, 1, 2, 3, 4].flatMap(p => [h('span', { class: 'muted num' }, `Tiết ${p + 1}`), ...names.map((_, d) => cell(s, p, d))]),
        ]));
      hint.textContent = `Mỗi ô tối đa ${timetableMaxChars(table.sixDays)} ký tự.`;
      selectDay(Math.min(day, days - 1));
      paint();
    }

    const dayCount = [[true, '6 ngày'], [false, '7 ngày']].map(([six, name]) =>
      h('button', { type: 'button', 'aria-pressed': String(table.sixDays === six), onclick: e => {
        table.sixDays = six;
        for (const b of e.currentTarget.parentElement.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
        save();
        render();
      } }, name));

    const refreshSend = () => {
      const s = device.state;
      const connected = s.status === 'connected';
      send.disabled = (connected && s.redrawing) || s.status === 'connecting';
      send.textContent = connected && s.redrawing
        ? `Chờ vẽ lại (${s.redrawLeft}s)…`
        : connected ? 'Gửi thời khóa biểu' : s.status === 'connecting' ? 'Đang kết nối…' : 'Kết nối để gửi';
    };
    /** Shows the cell to fix: the first over-long one, else where to start typing. */
    function showCell() {
      const input = grid.querySelector('input[aria-invalid="true"]') || grid.querySelector('input');
      selectDay(Number(input.dataset.day));
      reveal(input);
    }
    send.addEventListener('click', async () => {
      try { encodeTimetable(table); } catch (e) {
        toast(e.message, { error: true });
        return showCell();
      }
      if (device.state.status !== 'connected') {
        if (!(await connect())) return;
      }
      const progress = busy('Đang gửi thời khóa biểu');
      try {
        await device.sendTimetable(table, { onProgress: (done, total) => progress.progress(done, total) });
        toast('Đã gửi thời khóa biểu. Màn đang vẽ lại, chờ khoảng 30 giây.');
      } catch (e) {
        toast(e.message, { error: true });
      } finally {
        progress.close();
        refreshSend();
      }
    });

    const previewCard = h('div', { class: 'card tt-preview' },
      canvas,
      h('p', { class: 'muted' }, 'Hình minh họa; màn tự vẽ nội dung thật. Khung đỏ là hôm nay.'),
      h('label', { class: 'switch' }, 'Hiện thanh tiêu đề',
        h('input', { type: 'checkbox', checked: table.title, onchange: e => { table.title = e.target.checked; save(); paint(); } })));

    main.append(
      h('div', { class: 'card tt-editor' },
        h('div', { class: 'segmented', role: 'group', 'aria-label': 'Số ngày học' }, dayCount),
        tabs, grid, hint),
      h('div', { class: 'columns lead tt-lead' },
        previewCard,
        h('div', { class: 'actionbar' }, send)));

    device.addEventListener('change', refreshSend);
    render();
    refreshSend();
    return () => device.removeEventListener('change', refreshSend);
  },
};
