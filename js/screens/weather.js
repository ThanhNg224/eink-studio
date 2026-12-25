import { h, reveal } from '../ui.js';
import { createCanvas, snap, fit, INK, RED, PAPER, FONT, WIDTH, HEIGHT } from '../render.js';
import { slotPicker, sendPicture } from '../send.js';
import { condition, searchUrl, forecastUrl, parsePlaces, parseForecast, longDate, weekday, clock, dayMonth } from '../weather-data.js';

const font = (size, weight = 500) => `${weight} ${size}px ${FONT}`;

function text(ctx, value, x, y, { size = 18, weight = 500, color = INK, align = 'left', maxWidth } = {}) {
  ctx.font = font(size, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(maxWidth ? fit(ctx, value, maxWidth) : value, x, y);
}

function circle(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function line(ctx, x1, y1, x2, y2, width, color = INK) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function sun(ctx, x, y, s) {
  circle(ctx, x, y, s * 0.24, RED);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, c = Math.cos(a), d = Math.sin(a);
    line(ctx, x + c * s * 0.34, y + d * s * 0.34, x + c * s * 0.46, y + d * s * 0.46, Math.max(3, s * 0.07), RED);
  }
}

function moon(ctx, x, y, s) {
  circle(ctx, x, y, s * 0.32, INK);
  circle(ctx, x + s * 0.16, y - s * 0.12, s * 0.27, PAPER);
}

/** Outlined cloud: the union of the shapes in ink, then the same union inset in paper. */
function cloud(ctx, x, y, s) {
  const edge = Math.max(3, s * 0.06);
  for (const [color, inset] of [[INK, 0], [PAPER, edge]]) {
    circle(ctx, x - s * 0.24, y + s * 0.08, s * 0.2 - inset, color);
    circle(ctx, x + s * 0.02, y - s * 0.06, s * 0.28 - inset, color);
    circle(ctx, x + s * 0.27, y + s * 0.09, s * 0.19 - inset, color);
    ctx.fillStyle = color;
    ctx.fillRect(x - s * 0.24, y + s * 0.08, s * 0.51, s * 0.2 - inset);
  }
}

function weatherIcon(ctx, kind, night, x, y, s) {
  const clear = night ? moon : sun;
  if (kind === 'clear') return clear(ctx, x, y, s);
  if (kind === 'partly') {
    clear(ctx, x + s * 0.17, y - s * 0.17, s * 0.7);
    return cloud(ctx, x - s * 0.05, y + s * 0.08, s * 0.85);
  }
  if (kind === 'cloud') return cloud(ctx, x, y, s);
  cloud(ctx, x, y - s * 0.14, s * 0.9);
  const width = Math.max(2.5, s * 0.055);
  if (kind === 'fog') {
    for (const dy of [0.26, 0.4]) line(ctx, x - s * 0.34, y + s * dy, x + s * 0.34, y + s * dy, width);
  } else if (kind === 'storm') {
    ctx.fillStyle = RED;
    ctx.beginPath();
    for (const [px, py] of [[0.02, 0.08], [-0.16, 0.32], [-0.02, 0.32], [-0.08, 0.5], [0.16, 0.22], [0.02, 0.22], [0.1, 0.08]]) ctx.lineTo(x + s * px, y + s * py);
    ctx.fill();
  } else {
    for (const dx of [-0.22, 0.02, 0.26]) {
      if (kind === 'snow') circle(ctx, x + s * dx, y + s * 0.34, width, INK);
      else line(ctx, x + s * dx, y + s * 0.26, x + s * (dx - 0.08), y + s * 0.44, width);
    }
  }
}

const shown = value => value ?? '–';

function drawForecast(ctx, place, data, fetched) {
  const date = longDate(data.today.date);
  text(ctx, date, 388, 30, { align: 'right' });
  const dateWidth = ctx.measureText(date).width;
  text(ctx, place.name, 12, 30, { size: 26, weight: 700, maxWidth: 360 - dateWidth });
  line(ctx, 12, 42, 388, 42, 2);

  const now = condition(data.code);
  weatherIcon(ctx, now.kind, data.night, 62, 94, 92);
  text(ctx, `${shown(data.temp)}°`, 122, 124, { size: 84, weight: 700 });
  text(ctx, `Cao ${shown(data.today.high)}°`, 388, 72, { size: 26, weight: 700, align: 'right' });
  text(ctx, `Thấp ${shown(data.today.low)}°`, 388, 104, { size: 24, align: 'right' });
  if (data.today.rain != null) text(ctx, `Mưa ${data.today.rain}%`, 388, 136, { size: 24, weight: 700, color: data.today.rain >= 50 ? RED : INK, align: 'right' });
  text(ctx, now.text, 12, 166, { size: 26, weight: 700, maxWidth: 376 });
  line(ctx, 12, 178, 388, 178, 2);

  data.next.forEach((day, i) => {
    const x = 50 + i * 100;
    text(ctx, weekday(day.date), x, 200, { weight: 700, align: 'center' });
    weatherIcon(ctx, condition(day.code).kind, false, x, 227, 42);
    text(ctx, `${shown(day.high)}°`, x - 3, 268, { size: 22, weight: 700, align: 'right' });
    text(ctx, `${shown(day.low)}°`, x + 3, 268, { size: 20 });
  });
  text(ctx, `Cập nhật ${clock(fetched)} ${dayMonth(fetched)}`, 388, 293, { size: 16, align: 'right' });
}

function drawMessage(ctx, title, hint) {
  weatherIcon(ctx, 'partly', false, 200, 96, 100);
  text(ctx, title, 200, 196, { size: 28, weight: 700, align: 'center', maxWidth: 376 });
  text(ctx, hint, 200, 232, { size: 20, align: 'center', maxWidth: 376 });
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export default {
  title: 'Thời tiết',
  mount(main, ctx) {
    const { device, store } = ctx;
    let place = store.get('weather.place');
    let data = null, fetched = null, loading = false, error = '', request = 0, searchRequest = 0, locateRequest = 0, alive = true;

    const { canvas, ctx: draw } = createCanvas();
    canvas.className = 'screen';
    canvas.setAttribute('role', 'img');
    const picker = slotPicker({ device, store, value: store.get('weather.slot', 3), onChange: i => store.set('weather.slot', i) });
    const send = h('button', { class: 'btn primary block' });
    const status = h('p', { class: 'muted', role: 'status' });
    const reload = h('button', { class: 'btn', type: 'button', onclick: () => load() }, 'Làm mới dự báo');
    const query = h('input', { class: 'input', type: 'search', 'aria-label': 'Tên thành phố', placeholder: 'Tên thành phố', enterkeyhint: 'search' });
    const results = h('div', { class: 'list' });
    const searchNote = h('p', { class: 'muted', role: 'status' });
    const chosen = h('p', {});

    function paint() {
      draw.fillStyle = PAPER;
      draw.fillRect(0, 0, WIDTH, HEIGHT);
      if (data) drawForecast(draw, place, data, fetched);
      else if (!place) drawMessage(draw, 'Chưa chọn địa điểm', 'Tìm thành phố để xem dự báo');
      else if (loading) drawMessage(draw, 'Đang tải dự báo…', place.name);
      else drawMessage(draw, 'Chưa có dự báo', 'Kiểm tra mạng rồi thử lại');
      snap(draw);
      canvas.setAttribute('aria-label', data
        ? `${place.name}: ${shown(data.temp)} độ, ${condition(data.code).text}, cao ${shown(data.today.high)}, thấp ${shown(data.today.low)}`
        : 'Chưa có dự báo');
    }

    function formatPlace(p) {
      if (!p) return 'Chưa chọn địa điểm.';
      const parts = [p.name, ...(p.region ? p.region.split(', ') : [])]
        .map(s => s.trim())
        .filter((s, i, arr) => s && arr.findIndex(x => x.toLowerCase() === s.toLowerCase()) === i);
      return `Đang xem: ${parts.join(', ')}`;
    }

    function refresh() {
      const s = device.state;
      const connected = s.status === 'connected';
      const waiting = connected && s.redrawing;
      // With nothing to send, the button leads to what is missing.
      send.textContent = !place ? 'Chọn địa điểm' : !data && !loading ? 'Tải lại dự báo' : waiting ? `Chờ vẽ lại (${s.redrawLeft}s)…` : connected ? 'Gửi lên màn' : 'Kết nối để gửi';
      send.disabled = loading || (!!place && !!data && waiting);
      reload.hidden = !place;
      reload.disabled = loading;
      status.textContent = loading ? 'Đang tải dự báo…' : error;
      chosen.textContent = formatPlace(place);
    }

    async function load() {
      if (!place) return;
      const id = ++request;
      loading = true;
      error = '';
      paint();
      refresh();
      try {
        const next = parseForecast(await getJson(forecastUrl(place)));
        if (id !== request || !alive) return;
        data = next;
        fetched = new Date();
      } catch {
        if (id !== request || !alive) return;
        error = data ? 'Không làm mới được. Đang giữ dự báo cũ.' : 'Không tải được dự báo. Kiểm tra mạng rồi thử lại.';
      }
      loading = false;
      paint();
      refresh();
    }

    function choose(next) {
      locateRequest++;
      place = next;
      data = null;
      store.set('weather.place', place);
      results.replaceChildren();
      searchNote.textContent = '';
      query.value = '';
      load();
    }

    async function search(event) {
      event.preventDefault();
      const name = query.value.trim();
      if (!name) return;
      const id = ++searchRequest;
      results.replaceChildren();
      searchNote.textContent = 'Đang tìm…';
      try {
        const places = parsePlaces(await getJson(searchUrl(name)));
        if (id !== searchRequest) return;
        searchNote.textContent = places.length ? '' : 'Không tìm thấy. Thử tên khác.';
        results.replaceChildren(...places.map(p => h('button', { type: 'button', onclick: () => choose(p) },
          h('span', { class: 'grow' }, h('strong', {}, p.name), h('br'), h('span', { class: 'muted' }, p.region)))));
      } catch {
        if (id === searchRequest) searchNote.textContent = 'Không tìm được. Kiểm tra mạng rồi thử lại.';
      }
    }

    function locate() {
      searchNote.textContent = 'Đang lấy vị trí…';
      const id = ++locateRequest;
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => { if (alive && id === locateRequest) choose({ name: 'Vị trí của bạn', lat: +coords.latitude.toFixed(2), lon: +coords.longitude.toFixed(2) }); },
        () => { if (id === locateRequest) searchNote.textContent = 'Không lấy được vị trí. Hãy tìm theo tên thành phố.'; },
        { timeout: 10000 });
    }

    send.addEventListener('click', async () => {
      if (!place) return reveal(query);
      if (!data) return load();
      send.disabled = true;
      await sendPicture(ctx, canvas, picker.value);
      picker.refresh();
      refresh();
    });

    main.className = 'split';
    main.append(
      h('div', { class: 'columns lead' },
        h('div', { class: 'card' }, canvas, status, picker),
        h('div', { class: 'actionbar' }, send)),
      h('div', { class: 'columns' },
        h('div', { class: 'card' },
          h('h2', {}, 'Địa điểm'), chosen,
          h('form', { class: 'entry', onsubmit: search }, query, h('button', { class: 'btn tonal' }, 'Tìm')),
          searchNote, results,
          h('button', { class: 'btn', type: 'button', onclick: locate }, 'Dùng vị trí hiện tại'),
          reload),
        h('p', { class: 'muted' }, 'Màn không tự cập nhật: muốn dự báo mới, mở trang này và gửi lại. Dữ liệu từ ',
          h('a', { href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener', style: 'white-space:nowrap' }, 'Open-Meteo'), '.')));

    const onChange = () => { picker.refresh(); refresh(); };
    device.addEventListener('change', onChange);
    paint();
    refresh();
    load();
    return () => { alive = false; device.removeEventListener('change', onChange); };
  },
};
