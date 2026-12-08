import { icon } from './icons.js';

// Tiny DOM helper: h('div', {class:'x', onClick: fn}, child, child...)
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v)) {
        if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv;
      }
    }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const FOLDER_COLORS = ['#4f7cff', '#2fb36d', '#f08c00', '#e5484d', '#8e5cf7', '#e85d9f', '#e0b400', '#12a4b5', '#8b8b95'];

function overlay(onDismiss) {
  const ov = h('div', { class: 'modal-overlay' });
  ov.addEventListener('pointerdown', (e) => { if (e.target === ov) onDismiss(); });
  document.body.append(ov);
  requestAnimationFrame(() => ov.classList.add('show'));
  return ov;
}

/** Ask for a line of text. Resolves to the text, or null if cancelled. */
export function promptText({ title, value = '', placeholder = '', ok = 'Save' }) {
  return new Promise((resolve) => {
    let done = false;
    const close = (v) => { if (done) return; done = true; ov.remove(); resolve(v); };
    const ov = overlay(() => close(null));
    const input = h('input', { class: 'field', type: 'text', value, placeholder, autocapitalize: 'sentences', enterkeyhint: 'done' });
    const form = h('form', { class: 'dialog', onSubmit: (e) => { e.preventDefault(); close(input.value.trim() || null); } },
      h('h3', {}, title),
      input,
      h('div', { class: 'dialog-buttons' },
        h('button', { type: 'button', class: 'btn', onClick: () => close(null) }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn primary' }, ok)));
    ov.append(form);
    setTimeout(() => { input.focus(); input.select(); }, 60);
  });
}

/** Folder name + color. Resolves to {name, color} or null. */
export function folderDialog({ title, name = '', color = FOLDER_COLORS[0], ok = 'Create' }) {
  return new Promise((resolve) => {
    let done = false, chosen = color;
    const close = (v) => { if (done) return; done = true; ov.remove(); resolve(v); };
    const ov = overlay(() => close(null));
    const input = h('input', { class: 'field', type: 'text', value: name, placeholder: 'Folder name, e.g. Biology', autocapitalize: 'words', enterkeyhint: 'done' });
    const swatches = h('div', { class: 'color-row' });
    const drawSwatches = () => swatches.replaceChildren(...FOLDER_COLORS.map((c) =>
      h('button', { type: 'button', class: 'swatch big' + (c === chosen ? ' on' : ''), style: { '--c': c }, 'aria-label': c, onClick: () => { chosen = c; drawSwatches(); } })));
    drawSwatches();
    const form = h('form', { class: 'dialog', onSubmit: (e) => { e.preventDefault(); const n = input.value.trim(); if (n) close({ name: n, color: chosen }); } },
      h('h3', {}, title),
      input,
      h('div', { class: 'dialog-label' }, 'Color'),
      swatches,
      h('div', { class: 'dialog-buttons' },
        h('button', { type: 'button', class: 'btn', onClick: () => close(null) }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn primary' }, ok)));
    ov.append(form);
    setTimeout(() => input.focus(), 60);
  });
}

/** A dialog with a message and a list of buttons. Resolves to the chosen button's value, or null. */
export function choose({ title, message = '', buttons }) {
  return new Promise((resolve) => {
    let done = false;
    const close = (v) => { if (done) return; done = true; ov.remove(); resolve(v); };
    const ov = overlay(() => close(null));
    const box = h('div', { class: 'dialog' },
      h('h3', {}, title),
      message ? h('p', { class: 'dialog-msg' }, message) : null,
      h('div', { class: 'dialog-buttons stack' },
        buttons.map((b) => h('button', { type: 'button', class: 'btn ' + (b.kind || ''), onClick: () => close(b.value) }, b.label)),
        h('button', { type: 'button', class: 'btn', onClick: () => close(null) }, 'Cancel')));
    ov.append(box);
  });
}

/** A dialog with custom content. Returns {close, el}. */
export function sheet(title, ...content) {
  let closed = false;
  const close = () => { if (closed) return; closed = true; ov.remove(); };
  const ov = overlay(close);
  const box = h('div', { class: 'dialog wide' },
    h('div', { class: 'dialog-head' }, h('h3', {}, title),
      h('button', { class: 'icon-btn', 'aria-label': 'Close', onClick: close }, icon('close'))),
    ...content);
  ov.append(box);
  return { close, el: box };
}

/** Pick a folder. Resolves to a folder id, '' for Unfiled, or null if cancelled. */
export function pickFolder({ title, folders, current }) {
  return new Promise((resolve) => {
    let done = false;
    const close = (v) => { if (done) return; done = true; ov.remove(); resolve(v); };
    const ov = overlay(() => close(null));
    const rows = [];
    const add = (parentId, depth) => {
      folders.filter((f) => (f.parentId || null) === parentId)
        .sort((a, b) => a.name.localeCompare(b.name))
        .forEach((f) => {
          rows.push(h('button', { type: 'button', class: 'pick-row' + (f.id === current ? ' on' : ''), style: { paddingLeft: (14 + depth * 20) + 'px' }, onClick: () => close(f.id) },
            h('span', { class: 'folder-ic', style: { color: f.color } }, icon('folderFill')), f.name,
            f.id === current ? icon('check', 'right') : null));
          add(f.id, depth + 1);
        });
    };
    add(null, 0);
    const box = h('div', { class: 'dialog' },
      h('h3', {}, title),
      h('div', { class: 'pick-list' },
        h('button', { type: 'button', class: 'pick-row' + (!current ? ' on' : ''), onClick: () => close('') },
          h('span', { class: 'folder-ic muted' }, icon('doc')), 'Unfiled', !current ? icon('check', 'right') : null),
        rows),
      h('div', { class: 'dialog-buttons' }, h('button', { type: 'button', class: 'btn', onClick: () => close(null) }, 'Cancel')));
    ov.append(box);
  });
}

/** Popover menu next to an element. items: {label, icon, onClick, danger, checked} or 'divider' */
export function menu(anchor, items) {
  const pop = h('div', { class: 'menu' },
    items.map((it) => it === 'divider' ? h('div', { class: 'menu-div' }) :
      h('button', {
        type: 'button', class: 'menu-item' + (it.danger ? ' danger' : ''),
        onClick: () => { closeMenu(); it.onClick && it.onClick(); },
      },
      it.icon ? icon(it.icon) : h('span', { class: 'ic' }),
      h('span', { class: 'menu-label' }, it.label),
      it.checked ? icon('check', 'right') : null)));
  const catcher = h('div', { class: 'menu-catcher' });
  const closeMenu = () => { pop.remove(); catcher.remove(); };
  catcher.addEventListener('pointerdown', (e) => { e.preventDefault(); closeMenu(); });
  document.body.append(catcher, pop);
  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let x = Math.min(r.right - pw, window.innerWidth - pw - 8);
  x = Math.max(8, x);
  let y = r.bottom + 6;
  if (y + ph > window.innerHeight - 8) y = Math.max(8, r.top - ph - 6);
  pop.style.left = x + 'px';
  pop.style.top = y + 'px';
  return closeMenu;
}

let toastEl = null;
export function toast(message, { action, onAction, duration = 3200 } = {}) {
  if (toastEl) toastEl.remove();
  const el = toastEl = h('div', { class: 'toast' }, h('span', {}, message),
    action ? h('button', { class: 'toast-btn', onClick: () => { el.remove(); onAction && onAction(); } }, action) : null);
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  if (duration) setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, duration);
}

/** Calls cb after pressing and holding for 500ms. Suppresses the click that follows. */
export function onLongPress(el, cb) {
  let timer = 0, sx = 0, sy = 0, fired = false;
  el.addEventListener('pointerdown', (e) => {
    fired = false; sx = e.clientX; sy = e.clientY;
    clearTimeout(timer);
    timer = setTimeout(() => { fired = true; if (navigator.vibrate) navigator.vibrate(10); cb(); }, 500);
  });
  el.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - sx, e.clientY - sy) > 8) clearTimeout(timer); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => el.addEventListener(t, () => clearTimeout(timer)));
  el.addEventListener('click', (e) => { if (fired) { e.stopPropagation(); e.preventDefault(); fired = false; } }, true);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

/** Share a file (iPad share sheet: Save to Files, AirDrop, Mail...), or download it as a fallback. */
export async function shareFile(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true; }
    catch (e) { if (e && e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 20000);
  return true;
}

/** Shows a "ready" dialog with a button, so sharing happens on a fresh tap (required by iPad Safari). */
export function offerFile(blob, name, { title = 'Ready', message = '', label = 'Share / Save' } = {}) {
  const s = sheet(title,
    message ? h('p', { class: 'dialog-msg' }, message) : null,
    h('div', { class: 'dialog-buttons' },
      h('button', { class: 'btn primary', onClick: async () => { await shareFile(blob, name); s.close(); } }, icon('share'), label)));
}
