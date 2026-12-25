import { h, icon } from '../ui.js';
import { createCanvas, snap, fit, INK, RED, PAPER, FONT, WIDTH, HEIGHT } from '../render.js';
import { slotPicker, sendPicture } from '../send.js';
import { longDate, clock } from '../weather-data.js';

const ROWS = 6;
const font = (size, weight = 500) => `${weight} ${size}px ${FONT}`;

function text(ctx, value, x, y, { size = 22, weight = 500, color = INK, align = 'left' } = {}) {
  ctx.font = font(size, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(value, x, y);
}

function drawList(ctx, todos, now) {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  text(ctx, 'Việc cần làm', 12, 33, { size: 28, weight: 700 });
  text(ctx, longDate(now), 388, 33, { size: 18, color: RED, align: 'right' });
  ctx.fillStyle = INK;
  ctx.fillRect(12, 44, 376, 3);

  const open = todos.filter(t => !t.done);
  const shown = open.length > ROWS ? open.slice(0, ROWS - 1) : open;
  const done = todos.filter(t => t.done).slice(0, ROWS - shown.length - (open.length > shown.length ? 1 : 0));

  [...shown, ...done].forEach((todo, i) => {
    const y = 54 + i * 36;
    const color = todo.important && !todo.done ? RED : INK;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.strokeRect(14, y + 7, 20, 20);
    ctx.font = font(22, todo.important && !todo.done ? 700 : 500);
    const label = fit(ctx, todo.text, 340);
    text(ctx, label, 46, y + 25, { weight: todo.important && !todo.done ? 700 : 500, color });
    if (todo.done) {
      ctx.beginPath();
      ctx.moveTo(18, y + 17);
      ctx.lineTo(23, y + 23);
      ctx.lineTo(31, y + 11);
      ctx.stroke();
      ctx.fillStyle = INK;
      ctx.fillRect(46, y + 17, ctx.measureText(label).width, 2);
    }
  });
  if (open.length > shown.length) text(ctx, `+${open.length - shown.length} việc nữa`, 46, 54 + shown.length * 36 + 25, { weight: 700 });
  if (!todos.length) {
    text(ctx, 'Chưa có việc nào', 200, 150, { size: 28, weight: 700, align: 'center' });
    text(ctx, 'Thảnh thơi nhé!', 200, 186, { size: 20, align: 'center' });
  }
  text(ctx, `Cập nhật ${clock(now)}`, 388, 292, { size: 16, align: 'right' });
  snap(ctx);
}

export default {
  title: 'Việc cần làm',
  mount(main, ctx) {
    const { device, store, confirm } = ctx;
    let todos = store.get('todos', []);

    const { canvas, ctx: draw } = createCanvas();
    canvas.className = 'screen';
    canvas.setAttribute('role', 'img');
    const picker = slotPicker({ device, store, value: store.get('todo.slot', 4), onChange: i => store.set('todo.slot', i) });
    const send = h('button', { class: 'btn primary block' });
    const input = h('input', { class: 'input', 'aria-label': 'Việc mới', placeholder: 'Thêm việc mới', maxlength: 80, enterkeyhint: 'done' });
    const important = h('input', { type: 'checkbox' });
    const list = h('ul', { class: 'todos' });
    const empty = h('p', { class: 'empty' }, 'Chưa có việc nào. Thêm việc đầu tiên ở trên.');
    const clear = h('button', { class: 'btn danger', type: 'button' }, 'Xóa việc đã xong');

    function paint() {
      drawList(draw, todos, new Date());
      const open = todos.filter(t => !t.done);
      canvas.setAttribute('aria-label', open.length ? `Việc cần làm: ${open.map(t => t.text).join('; ')}` : 'Không có việc cần làm');
    }

    function refresh() {
      const s = device.state;
      const connected = s.status === 'connected';
      send.textContent = connected && s.redrawing
        ? `Chờ vẽ lại (${s.redrawLeft}s)…`
        : connected ? 'Gửi lên màn' : 'Kết nối để gửi';
      send.disabled = connected && s.redrawing;
    }

    function update(focus) {
      store.set('todos', todos);
      paint();
      list.replaceChildren(...todos.map(row));
      empty.hidden = !!todos.length;
      clear.hidden = !todos.some(t => t.done);
      if (focus === '__input__') input.focus();
      else if (focus) list.querySelector(`[data-key="${focus}"]`)?.focus();
    }

    function move(i, step) {
      [todos[i], todos[i + step]] = [todos[i + step], todos[i]];
    }

    function row(todo, i) {
      const button = (action, label, content, onclick, extra = {}) => h('button', { type: 'button', class: `iconbtn ${action}`, 'data-key': `${todo.id}:${action}`, 'aria-label': `${label}: ${todo.text}`, title: label, onclick, ...extra }, content);
      return h('li', { class: todo.done ? 'done' : '' },
        h('label', {},
          h('input', { type: 'checkbox', checked: todo.done, 'data-key': `${todo.id}:done`, onchange: () => { todo.done = !todo.done; update(`${todo.id}:done`); } }),
          h('span', {}, todo.text)),
        h('div', { class: 'tools' },
          button('flag', 'Quan trọng', '!', () => { todo.important = !todo.important; update(`${todo.id}:flag`); }, { 'aria-pressed': String(!!todo.important) }),
          button('up', 'Chuyển lên', icon('chevron', 20), () => { move(i, -1); update(`${todo.id}:up`); }, { disabled: i === 0 }),
          button('down', 'Chuyển xuống', icon('chevron', 20), () => { move(i, 1); update(`${todo.id}:down`); }, { disabled: i === todos.length - 1 }),
          button('remove', 'Xóa', '✕', () => {
            todos.splice(i, 1);
            const nextTodo = todos[i] || todos[i - 1];
            update(nextTodo ? `${nextTodo.id}:remove` : '__input__');
          })));
    }

    function add(event) {
      event.preventDefault();
      const value = input.value.trim();
      if (!value) return;
      todos.push({ id: Date.now().toString(36), text: value, important: important.checked, done: false });
      input.value = '';
      important.checked = false;
      update();
      input.focus();
    }

    clear.addEventListener('click', async () => {
      if (!await confirm({ title: 'Xóa việc đã xong?', body: 'Các việc đã đánh dấu xong sẽ bị xóa hẳn.', ok: 'Xóa', danger: true })) return;
      todos = todos.filter(t => !t.done);
      update();
    });
    send.addEventListener('click', async () => {
      send.disabled = true;
      paint(); // stamp the time of sending
      await sendPicture(ctx, canvas, picker.value);
      picker.refresh();
      refresh();
    });

    main.className = 'split';
    main.append(
      h('div', { class: 'columns lead' },
        h('div', { class: 'card' }, canvas, picker),
        h('div', { class: 'actionbar' }, send)),
      h('div', { class: 'columns' },
        h('div', { class: 'card' },
          h('form', { onsubmit: add, class: 'stack' },
            h('div', { class: 'entry' }, input, h('button', { class: 'btn tonal' }, 'Thêm')),
            h('label', { class: 'switch' }, 'Đánh dấu quan trọng', important)),
          list, empty, clear),
        h('p', { class: 'muted' }, 'Màn không tự cập nhật: sau khi sửa danh sách, hãy gửi lại.')));

    const onChange = () => { picker.refresh(); refresh(); };
    device.addEventListener('change', onChange);
    update();
    refresh();
    return () => device.removeEventListener('change', onChange);
  },
};
