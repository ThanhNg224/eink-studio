// Small DOM helpers and shared UI: toast, confirm, busy dialog, icons.

/** h('div', {class: 'x', onclick}, child, 'text') */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
  return el;
}

const PATHS = {
  screen: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h6M7 13h10"/>',
  content: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9.5" r="1.5"/><path d="m5 17 5-5 4 4 2-2 3 3"/>',
  device: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  note: '<path d="M6 4h9l4 4v12H6zM14 4v5h5M9 13h7M9 17h5"/>',
  table: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16M10 10v9M15 10v9"/>',
  design: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 18 6-6 4 4 3-3 4 4"/>',
  weather: '<path d="M7 18a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.600 1.200A3.500 3.500 0 0 1 17 18z"/>',
  todo: '<path d="m4 7 2 2 3-4M4 17l2 2 3-4M12 7h8M12 17h8"/>',
};
export function icon(name, size = 24) {
  const span = document.createElement('span');
  span.style.display = 'inline-flex';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${PATHS[name] || ''}</svg>`;
  return span;
}

export function toast(message, { error = false } = {}) {
  const el = h('div', { class: error ? 'toast error' : 'toast' }, message);
  document.getElementById('toasts').append(el);
  const region = document.getElementById(error ? 'sr-alert' : 'sr-status');
  if (region) {
    region.textContent = '';
    setTimeout(() => { region.textContent = message; }, 20);
  }
  setTimeout(() => el.remove(), error ? 7000 : 3500);
}

/** Bring the user to what needs fixing: scroll there, focus it and outline it for a moment. */
export function reveal(el) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.classList.add('flash'); // first, so its scroll margin counts
  el.scrollIntoView({ block: el.offsetHeight > innerHeight / 2 ? 'start' : 'center', behavior: still ? 'auto' : 'smooth' });
  (el.matches('input, textarea, select, button') ? el : el.querySelector('input, textarea, select, button'))?.focus({ preventScroll: true });
  setTimeout(() => el.classList.remove('flash'), 2500);
}

/** Resolves true when the user confirms. */
export function confirmDialog({ title, body, content = [], ok = 'Tiếp tục', cancel = 'Hủy', danger = false }) {
  return new Promise(resolve => {
    const d = h('dialog', {},
      h('form', { method: 'dialog' },
        h('h2', {}, title),
        body ? h('p', {}, body) : null,
        content,
        h('div', { class: 'actions' },
          // Not a submit button, so Enter in a field means OK.
          h('button', { type: 'button', class: 'btn', onclick: () => d.close('no') }, cancel),
          h('button', { class: danger ? 'btn danger' : 'btn tonal', value: 'yes' }, ok))));
    d.addEventListener('close', () => { d.remove(); resolve(d.returnValue === 'yes'); });
    document.body.append(d);
    d.showModal();
  });
}

/** Blocking progress dialog; keeps the screen awake while open. */
export function busy(title) {
  const heading = h('h2', { tabindex: '-1' }, title);
  const detail = h('p', { class: 'muted', 'aria-live': 'polite' }, '');
  const bar = h('progress', { max: 1 });
  const d = h('dialog', { oncancel: e => e.preventDefault() }, h('div', { class: 'stack' }, heading, bar, detail));
  document.body.append(d);
  d.showModal();
  heading.focus({ preventScroll: true });
  let lock = null, closed = false;
  navigator.wakeLock?.request('screen').then(l => { if (closed) l.release(); else lock = l; }).catch(() => {});
  return {
    step(text, note = '') { heading.textContent = text; detail.textContent = note; bar.removeAttribute('value'); },
    progress(done, total) { bar.value = total ? Math.min(1, done / total) : 0; },
    close() { closed = true; lock?.release(); d.close(); d.remove(); },
  };
}
