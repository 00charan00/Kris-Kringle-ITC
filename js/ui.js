// Shared UI helpers: DOM builder, toasts, dialogs, confetti, formatting, illustrations.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Tiny hyperscript helper. Strings are always inserted as text (never HTML), so user content is safe. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child);
  }
  return el;
}

export const debounce = (fn, ms = 200) => {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
};

/* ---------- formatting ---------- */
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
export const formatDate = (ts) => (ts ? dateFmt.format(new Date(ts)) : '—');

/** "just now", "5 min ago", "3 h ago", "yesterday", then a date. Clock skew never shows "in the future". */
export function timeAgo(ts, now = Date.now()) {
  if (!ts) return '';
  const min = Math.floor(Math.max(0, now - ts) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs} h ago`;
  if (hrs < 48) return 'yesterday';
  return formatDate(ts);
}

/** Short human duration: "under a minute", "12 min", "3 h 5 min", "2 days". */
export function formatDuration(ms) {
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return min % 60 ? `${hrs} h ${min % 60} min` : `${hrs} h`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}
export const formatDateTime = (ts) => (ts ? `${dateFmt.format(new Date(ts))}, ${timeFmt.format(new Date(ts))}` : '—');

/* ---------- Christmas flavour ---------- */
const MESSAGES = [
  'Spread the Christmas spirit. Complete the unexpected!',
  'Santa is watching. Dares must be done with a smile. 🎅',
  'Jingle all the way, one dare at a time. 🔔',
  'Be brave, be merry, be bold. 🎄',
  'The best gifts are the stories you tell later. 🎁',
  'Dash through the snow and through your dare. ⛄',
  'Fa-la-la-la-lava your fears. ✨',
  'Naughty or nice? Complete a dare and find out! 😇',
  'Elves approve of this dare. 🧝',
  'Make this office holiday one nobody forgets. ⭐',
  'Hot cocoa fuels brave deeds. ☕',
  'Peace, joy, and mild public embarrassment. 🎶',
];
export const randomMessage = (exclude) => {
  const pool = MESSAGES.filter((m) => m !== exclude);
  return pool[Math.floor(Math.random() * pool.length)];
};

/* ---------- toasts ---------- */
export function toast(message, type = 'info', ms = 4000, icon = null) {
  let box = $('#toasts');
  if (!box) {
    box = h('div', { id: 'toasts', class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(box);
  }
  const glyph = icon || { success: '✅', error: '⚠️', info: '🎄' }[type] || '🎄';
  const el = h('div', { class: `toast toast-${type}` }, h('span', { 'aria-hidden': 'true' }, glyph), h('span', {}, message));
  box.append(el);
  const remove = () => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 250);
  };
  setTimeout(remove, ms);
  el.addEventListener('click', remove);
}

/* ---------- dialogs ---------- */
function mountDialog(dlg) {
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close('cancel'); // click on backdrop
  });
  document.body.append(dlg);
  dlg.showModal();
}

export function confirmDialog({ title = 'Are you sure?', message = '', confirmText = 'Confirm', cancelText = 'Cancel', danger = false } = {}) {
  return new Promise((resolve) => {
    const dlg = h(
      'dialog',
      { class: 'modal modal-sm', 'aria-label': title },
      h(
        'form',
        { method: 'dialog', class: 'modal-body' },
        h('h2', { class: 'modal-title' }, title),
        message ? h('p', { class: 'modal-text' }, message) : null,
        h(
          'div',
          { class: 'modal-actions' },
          h('button', { class: 'btn btn-ghost', value: 'cancel' }, cancelText),
          h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, value: 'ok', autofocus: true }, confirmText)
        )
      )
    );
    dlg.addEventListener('close', () => {
      const ok = dlg.returnValue === 'ok';
      dlg.remove();
      resolve(ok);
    });
    mountDialog(dlg);
  });
}

/**
 * Generic form modal. fields: [{ name, label, type, value, required, maxlength, rows, hint, placeholder }]
 * validate(values) may return an error string. Resolves with trimmed values, or null if cancelled.
 */
export function formDialog({ title, description, fields, submitText = 'Save', validate }) {
  return new Promise((resolve) => {
    const inputs = {};
    const uid = Math.random().toString(36).slice(2, 7);
    const rows = fields.map((f) => {
      const id = `f-${uid}-${f.name}`;
      const attrs = { id, name: f.name, required: f.required, maxlength: f.maxlength, placeholder: f.placeholder };
      const input =
        f.type === 'textarea'
          ? h('textarea', { ...attrs, rows: f.rows || 4 })
          : h('input', { ...attrs, type: f.type || 'text', autocomplete: 'off' });
      input.value = f.value ?? '';
      inputs[f.name] = input;
      return h('div', { class: 'field' }, h('label', { for: id, class: 'field-label' }, f.label), input, f.hint ? h('small', { class: 'hint' }, f.hint) : null);
    });
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const dlg = h(
      'dialog',
      { class: 'modal', 'aria-label': title },
      h(
        'form',
        { class: 'modal-body', novalidate: true },
        h('h2', { class: 'modal-title' }, title),
        description ? h('p', { class: 'modal-text' }, description) : null,
        ...rows,
        error,
        h(
          'div',
          { class: 'modal-actions' },
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => dlg.close('cancel') }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-primary' }, submitText)
        )
      )
    );
    let result = null;
    dlg.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const values = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value.trim()]));
      const missing = fields.find((f) => f.required && !values[f.name]);
      const msg = missing ? `${missing.label} is required.` : validate?.(values);
      if (msg) {
        error.textContent = msg;
        error.hidden = false;
        return;
      }
      result = values;
      dlg.close('ok');
    });
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(result);
    });
    mountDialog(dlg);
    Object.values(inputs)[0]?.focus();
  });
}

/* ---------- clipboard / download ---------- */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { style: 'position:fixed;opacity:0', 'aria-hidden': 'true' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export function download(filename, content, mime = 'text/plain') {
  const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const safeFilename = (s) => s.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'game';

/* ---------- confetti (no library) ---------- */
export function confetti() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = h('canvas', { class: 'confetti', 'aria-hidden': 'true' });
  const dpr = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  document.body.append(canvas);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const colors = ['#b8332b', '#1f6b45', '#d4af37', '#fff6df', '#e07a5f'];
  const parts = Array.from({ length: 140 }, () => ({
    x: window.innerWidth / 2 + (Math.random() - 0.5) * 120,
    y: window.innerHeight * 0.55,
    vx: (Math.random() - 0.5) * 14,
    vy: -Math.random() * 14 - 6,
    size: 5 + Math.random() * 6,
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  (function frame(now) {
    const t = now - start;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (const p of parts) {
      p.vy += 0.35;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t / 2800);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    }
    if (t < 2800) requestAnimationFrame(frame);
    else canvas.remove();
  })(start);
}

/* ---------- empty-state illustrations (static SVG strings, no user data) ---------- */
const ART = {
  tree: '<svg viewBox="0 0 120 120" width="96" height="96" aria-hidden="true"><path d="M60 14l22 28H70l20 26H74l22 28H24l22-28H30l20-26H38z" fill="#2f7a52"/><rect x="54" y="96" width="12" height="14" rx="2" fill="#8a5a33"/><path d="M60 4l3.5 7.4 8 1.1-5.8 5.6 1.4 8-7.1-3.8-7.1 3.8 1.4-8-5.8-5.6 8-1.1z" fill="#d4af37"/><circle cx="48" cy="70" r="4" fill="#b8332b"/><circle cx="72" cy="58" r="4" fill="#d4af37"/><circle cx="64" cy="84" r="4" fill="#b8332b"/></svg>',
  gift: '<svg viewBox="0 0 120 120" width="96" height="96" aria-hidden="true"><rect x="18" y="48" width="84" height="58" rx="8" fill="#b8332b"/><rect x="12" y="34" width="96" height="22" rx="7" fill="#c9433a"/><rect x="54" y="34" width="12" height="72" fill="#d4af37"/><path d="M60 34c-8-18-30-18-26-6 3 8 18 6 26 6zM60 34c8-18 30-18 26-6-3 8-18 6-26 6z" fill="none" stroke="#d4af37" stroke-width="6" stroke-linecap="round"/></svg>',
  snowman: '<svg viewBox="0 0 120 120" width="96" height="96" aria-hidden="true"><circle cx="60" cy="84" r="27" fill="#fffaf0" stroke="#cfc7b2" stroke-width="3"/><circle cx="60" cy="44" r="19" fill="#fffaf0" stroke="#cfc7b2" stroke-width="3"/><rect x="45" y="18" width="30" height="9" rx="2" fill="#1f3d2e"/><rect x="38" y="26" width="44" height="5" rx="2" fill="#1f3d2e"/><circle cx="54" cy="41" r="2.4" fill="#1f3d2e"/><circle cx="66" cy="41" r="2.4" fill="#1f3d2e"/><path d="M60 46l12 3-12 3z" fill="#e07a2f"/><circle cx="60" cy="76" r="2.6" fill="#1f3d2e"/><circle cx="60" cy="88" r="2.6" fill="#1f3d2e"/></svg>',
  search: '<svg viewBox="0 0 120 120" width="96" height="96" aria-hidden="true"><circle cx="52" cy="52" r="28" fill="#fffaf0" stroke="#1f6b45" stroke-width="8"/><path d="M73 73l28 28" stroke="#b8332b" stroke-width="10" stroke-linecap="round"/><path d="M42 52h20M52 42v20" stroke="#d4af37" stroke-width="5" stroke-linecap="round" transform="rotate(45 52 52)"/></svg>',
};

export function emptyState(kind, title, text) {
  const wrap = h('div', { class: 'empty' });
  const art = h('div', { class: 'empty-art' });
  art.innerHTML = ART[kind] || ART.tree;
  wrap.append(art, h('p', { class: 'empty-title' }, title), text ? h('p', { class: 'empty-text' }, text) : null);
  return wrap;
}
