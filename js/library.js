// Home screen: folders on the left, notes on the right.
import * as store from './store.js';
import { h, menu, toast, choose, folderDialog, pickFolder, promptText, onLongPress, sheet, offerFile, FOLDER_COLORS } from './ui.js';
import { icon } from './icons.js';
import { fmtDate } from './util.js';
import { makeBackup, restoreBackup } from './backup.js';

const APP_VERSION = '1.0';

function loadSel() {
  try { return JSON.parse(localStorage.getItem('ink-sel')) || { type: 'all' }; } catch (_) { return { type: 'all' }; }
}

export function mountLibrary(root, { openNote }) {
  const ui = { sel: loadSel(), query: '', sort: localStorage.getItem('ink-sort') || 'updated', sidebar: false };
  const expanded = new Set(JSON.parse(localStorage.getItem('ink-expanded') || '[]'));

  const sidebar = h('aside', { class: 'sidebar' });
  const titleEl = h('h1', { class: 'lib-title' });
  const crumbs = h('div', { class: 'crumbs' });
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Search notes', enterkeyhint: 'search' });
  search.addEventListener('input', () => { ui.query = search.value; renderContent(); });
  const sortBtn = h('button', { class: 'icon-btn', title: 'Sort', 'aria-label': 'Sort', onClick: (e) => sortMenu(e.currentTarget) }, icon('sort'));
  const newBtn = h('button', { class: 'btn primary new-note', onClick: newNote }, icon('plus'), h('span', {}, 'New Note'));
  const sideBtn = h('button', { class: 'icon-btn side-toggle', 'aria-label': 'Folders', onClick: () => toggleSidebar() }, icon('sidebar'));
  const content = h('div', { class: 'lib-content' });
  const main = h('main', { class: 'lib-main' },
    h('header', { class: 'lib-head' },
      h('div', { class: 'lib-head-row' }, sideBtn, h('div', { class: 'lib-titles' }, crumbs, titleEl), newBtn),
      h('div', { class: 'lib-head-row' }, h('label', { class: 'search-wrap' }, icon('search'), search), sortBtn)),
    content);
  const scrim = h('div', { class: 'scrim', onClick: () => toggleSidebar(false) });
  const el = h('div', { class: 'library' }, sidebar, scrim, main);
  root.append(el);

  const unsub = store.subscribe(render);
  render();

  function render() {
    if (ui.sel.type === 'folder' && !store.getFolder(ui.sel.id)) ui.sel = { type: 'all' };
    renderSidebar();
    renderContent();
  }

  function select(sel) {
    ui.sel = sel;
    localStorage.setItem('ink-sel', JSON.stringify(sel));
    if (sel.type === 'folder') store.ancestors(sel.id).forEach((f) => expanded.add(f.id));
    saveExpanded();
    search.value = ''; ui.query = '';
    toggleSidebar(false);
    render();
    content.scrollTop = 0;
  }

  function saveExpanded() { localStorage.setItem('ink-expanded', JSON.stringify([...expanded])); }

  function toggleSidebar(open = !ui.sidebar) {
    ui.sidebar = open;
    el.classList.toggle('sidebar-open', open);
  }

  // ----- Sidebar -----
  function isSel(sel) {
    return ui.sel.type === sel.type && (sel.type !== 'folder' || ui.sel.id === sel.id);
  }

  function navItem(sel, ic, label, count) {
    return h('button', { class: 'sb-item' + (isSel(sel) ? ' active' : ''), onClick: () => select(sel) },
      h('span', { class: 'chev-space' }), icon(ic, 'sb-ic'), h('span', { class: 'sb-label' }, label), h('span', { class: 'sb-count' }, count || ''));
  }

  function folderRows(parentId, depth) {
    return store.childFolders(parentId).flatMap((f) => {
      const kids = store.childFolders(f.id);
      const open = expanded.has(f.id);
      const row = h('div', { class: 'sb-item folder' + (isSel({ type: 'folder', id: f.id }) ? ' active' : ''), style: { paddingLeft: (6 + depth * 18) + 'px' }, role: 'button', onClick: () => select({ type: 'folder', id: f.id }) },
        kids.length
          ? h('button', { class: 'chev' + (open ? ' open' : ''), 'aria-label': open ? 'Collapse' : 'Expand', onClick: (e) => { e.stopPropagation(); if (open) expanded.delete(f.id); else expanded.add(f.id); saveExpanded(); renderSidebar(); } }, icon('chevronRight'))
          : h('span', { class: 'chev-space' }),
        h('span', { class: 'folder-ic', style: { color: f.color } }, icon('folderFill')),
        h('span', { class: 'sb-label' }, f.name),
        h('span', { class: 'sb-count' }, store.countDeep(f.id) || ''),
        h('button', { class: 'icon-btn small sb-more', 'aria-label': 'Folder options', onClick: (e) => { e.stopPropagation(); folderMenu(e.currentTarget, f); } }, icon('more')));
      onLongPress(row, () => folderMenu(row.querySelector('.sb-more'), f));
      return [row, ...(open ? folderRows(f.id, depth + 1) : [])];
    });
  }

  function renderSidebar() {
    const unfiled = store.state.notes.filter((n) => !n.folderId).length;
    sidebar.replaceChildren(
      h('div', { class: 'sb-head' },
        h('div', { class: 'sb-brand' }, h('img', { src: 'icons/icon-192.png', alt: '', class: 'brand-icon' }), 'Ink Notes'),
        h('button', { class: 'icon-btn', title: 'Settings & backup', 'aria-label': 'Settings', onClick: openSettings }, icon('settings'))),
      h('nav', { class: 'sb-nav' },
        navItem({ type: 'all' }, 'tray', 'All Notes', store.state.notes.length),
        navItem({ type: 'unfiled' }, 'doc', 'Unfiled', unfiled)),
      h('div', { class: 'sb-section' }, h('span', {}, 'Folders'),
        h('button', { class: 'icon-btn small', title: 'New folder', 'aria-label': 'New folder', onClick: () => newFolder(null) }, icon('folderPlus'))),
      h('div', { class: 'sb-tree' },
        folderRows(null, 0),
        store.state.folders.length ? null : h('p', { class: 'sb-empty' }, 'No folders yet')),
      h('button', { class: 'sb-add', onClick: () => newFolder(null) }, icon('plus'), 'New Folder'));
  }

  // ----- Main area -----
  function renderContent() {
    const sel = ui.sel;
    let title = 'All Notes';
    crumbs.replaceChildren();
    if (sel.type === 'unfiled') title = 'Unfiled';
    if (sel.type === 'folder') {
      const f = store.getFolder(sel.id);
      title = f.name;
      const chain = store.ancestors(f.id);
      if (chain.length) {
        crumbs.append(...chain.flatMap((a) => [h('button', { class: 'crumb', onClick: () => select({ type: 'folder', id: a.id }) }, a.name), h('span', { class: 'crumb-sep' }, '›')]));
      }
    }
    titleEl.replaceChildren(...[
      sel.type === 'folder' ? h('span', { class: 'title-dot', style: { background: store.getFolder(sel.id).color } }) : null,
      title].filter(Boolean));

    const subfolders = sel.type === 'folder' && !ui.query ? store.childFolders(sel.id) : [];
    const notes = store.notesFor(sel, ui.query, ui.sort);
    const showFolder = sel.type === 'all' || !!ui.query;

    const parts = [];
    if (subfolders.length || sel.type === 'folder') {
      parts.push(h('div', { class: 'folder-grid' },
        subfolders.map(folderTile),
        sel.type === 'folder' && !ui.query ? h('button', { class: 'folder-tile add', onClick: () => newFolder(sel.id) }, icon('folderPlus'), h('span', {}, 'New Subfolder')) : null));
    }
    if (notes.length) parts.push(h('div', { class: 'note-grid' }, notes.map((n) => noteCard(n, showFolder))));
    else parts.push(emptyState());
    content.replaceChildren(...parts);
  }

  function folderTile(f) {
    const tile = h('button', { class: 'folder-tile', onClick: () => select({ type: 'folder', id: f.id }) },
      h('span', { class: 'folder-ic big', style: { color: f.color } }, icon('folderFill')),
      h('span', { class: 'ft-name' }, f.name),
      h('span', { class: 'ft-count' }, countLabel(store.countDeep(f.id))));
    onLongPress(tile, () => folderMenu(tile, f));
    return tile;
  }

  const countLabel = (n) => n === 1 ? '1 note' : `${n} notes`;

  function noteCard(n, showFolder) {
    const folder = store.getFolder(n.folderId);
    const more = h('button', { class: 'icon-btn small card-more', 'aria-label': 'Note options', onClick: (e) => { e.stopPropagation(); noteMenu(e.currentTarget, n); } }, icon('more'));
    const card = h('div', { class: 'card', role: 'button', onClick: () => openNote(n.id) },
      h('div', { class: 'card-thumb paper-' + (n.paper || 'lined') },
        n.thumb ? h('img', { src: n.thumb, alt: '', draggable: 'false' }) : null,
        n.hasAudio ? h('span', { class: 'card-badge', title: 'Has audio' }, icon('mic')) : null),
      h('div', { class: 'card-info' },
        h('div', { class: 'card-text' },
          h('div', { class: 'card-title' }, n.title || 'Untitled'),
          h('div', { class: 'card-meta' },
            showFolder && folder ? [h('span', { class: 'dot', style: { background: folder.color } }), h('span', { class: 'card-folder' }, folder.name), ' · '] : null,
            fmtDate(n.updatedAt))),
        more));
    onLongPress(card, () => noteMenu(more, n));
    return card;
  }

  function emptyState() {
    if (ui.query) return h('div', { class: 'empty' }, icon('search', 'empty-ic'), h('h3', {}, 'No matching notes'), h('p', {}, 'Try a different word.'));
    return h('div', { class: 'empty' }, icon('edit', 'empty-ic'), h('h3', {}, 'No notes here yet'),
      h('p', {}, 'Create a note and start writing with your Apple Pencil.'),
      h('button', { class: 'btn primary', onClick: newNote }, icon('plus'), 'New Note'));
  }

  // ----- Actions -----
  async function newNote() {
    const n = await store.createNote(ui.sel.type === 'folder' ? ui.sel.id : null);
    openNote(n.id);
  }

  async function newFolder(parentId) {
    const used = new Set(store.state.folders.map((f) => f.color));
    const color = FOLDER_COLORS.find((c) => !used.has(c)) || FOLDER_COLORS[store.state.folders.length % FOLDER_COLORS.length];
    const parent = parentId ? store.getFolder(parentId) : null;
    const r = await folderDialog({ title: parent ? `New folder inside “${parent.name}”` : 'New Folder', color });
    if (!r) return;
    const f = await store.createFolder(r.name, r.color, parentId);
    if (parentId) expanded.add(parentId);
    select({ type: 'folder', id: f.id });
  }

  function folderMenu(anchor, f) {
    menu(anchor, [
      { label: 'New Subfolder', icon: 'folderPlus', onClick: () => newFolder(f.id) },
      { label: 'Rename & Color', icon: 'edit', onClick: () => editFolder(f) },
      { label: 'Move Folder…', icon: 'move', onClick: () => moveFolder(f) },
      'divider',
      { label: 'Delete Folder', icon: 'trash', danger: true, onClick: () => deleteFolder(f) },
    ]);
  }

  async function editFolder(f) {
    const r = await folderDialog({ title: 'Edit Folder', name: f.name, color: f.color, ok: 'Save' });
    if (r) await store.updateFolder(f.id, r);
  }

  async function moveFolder(f) {
    const blocked = new Set(store.descendantIds(f.id));
    const id = await pickFolder({ title: `Move “${f.name}” into…`, folders: store.state.folders.filter((x) => !blocked.has(x.id)), current: f.parentId });
    if (id === null) return;
    await store.updateFolder(f.id, { parentId: id || null });
    if (id) expanded.add(id);
    saveExpanded();
    renderSidebar();
  }

  async function deleteFolder(f) {
    const count = store.countDeep(f.id);
    const kids = store.childFolders(f.id).length;
    const what = [count ? countLabel(count) : null, kids ? `${kids} subfolder${kids > 1 ? 's' : ''}` : null].filter(Boolean).join(' and ');
    const buttons = what
      ? [{ label: 'Delete Folder, Keep Notes', value: 'keep' }, { label: 'Delete Folder and Everything Inside', value: 'all', kind: 'danger' }]
      : [{ label: 'Delete Folder', value: 'keep', kind: 'danger' }];
    const mode = await choose({
      title: `Delete “${f.name}”?`,
      message: what ? `It contains ${what}. If you keep them, they move up one level.` : '',
      buttons,
    });
    if (!mode) return;
    await store.deleteFolder(f.id, mode);
    toast('Folder deleted');
  }

  function noteMenu(anchor, n) {
    menu(anchor, [
      { label: 'Rename', icon: 'edit', onClick: async () => { const t = await promptText({ title: 'Rename Note', value: n.title || '' }); if (t) store.updateNote(n.id, { title: t }); } },
      { label: 'Move to…', icon: 'move', onClick: async () => {
        const id = await pickFolder({ title: 'Move to…', folders: store.state.folders, current: n.folderId });
        if (id !== null) { await store.updateNote(n.id, { folderId: id || null }); toast('Moved'); }
      } },
      { label: 'Duplicate', icon: 'copy', onClick: () => store.duplicateNote(n.id) },
      'divider',
      { label: 'Delete', icon: 'trash', danger: true, onClick: async () => {
        const ok = await choose({ title: `Delete “${n.title || 'Untitled'}”?`, message: 'This cannot be undone.', buttons: [{ label: 'Delete Note', value: true, kind: 'danger' }] });
        if (ok) { await store.deleteNote(n.id); toast('Note deleted'); }
      } },
    ]);
  }

  function sortMenu(anchor) {
    const set = (s) => { ui.sort = s; localStorage.setItem('ink-sort', s); renderContent(); };
    menu(anchor, [
      { label: 'Last edited', checked: ui.sort === 'updated', onClick: () => set('updated') },
      { label: 'Date created', checked: ui.sort === 'created', onClick: () => set('created') },
      { label: 'Title (A–Z)', checked: ui.sort === 'title', onClick: () => set('title') },
    ]);
  }

  async function openSettings() {
    toggleSidebar(false);
    const usage = h('p', { class: 'dialog-msg' }, 'Checking storage…');
    const fileInput = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
    const s = sheet('Settings',
      h('p', { class: 'dialog-msg' }, 'Your notes are saved only on this iPad, inside this app. They are never uploaded anywhere.'),
      usage,
      h('div', { class: 'settings-list' },
        h('button', { class: 'settings-row', onClick: async () => {
          try {
            const blob = await makeBackup();
            const d = new Date();
            const name = `Ink Notes Backup ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
            s.close();
            offerFile(blob, name, { title: 'Backup ready', message: 'Choose “Save to Files” and keep it somewhere safe (for example iCloud Drive). You can restore it later.', label: 'Save Backup' });
          } catch (e) { console.error(e); toast('Backup failed'); }
        } }, icon('backup'), h('span', {}, h('b', {}, 'Back up all notes'), h('small', {}, 'Saves one file with every folder, note and recording'))),
        h('button', { class: 'settings-row', onClick: () => fileInput.click() }, icon('restore'),
          h('span', {}, h('b', {}, 'Restore from backup'), h('small', {}, 'Adds the notes from a backup file to this iPad')))),
      fileInput,
      h('p', { class: 'dialog-foot' }, `Ink Notes ${APP_VERSION}`));
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      if (!file) return;
      try {
        const r = await restoreBackup(file);
        await store.reload();
        s.close();
        toast(`Restored ${r.notes} notes and ${r.folders} folders`);
      } catch (e) { toast(e.message || 'Could not restore this file', { duration: 6000 }); }
    });
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      const mb = (b) => (b / 1024 / 1024).toFixed(1) + ' MB';
      const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      usage.textContent = `Using ${mb(est.usage || 0)} of storage.` + (persisted ? ' Storage is protected from automatic clean-up.' : '');
    } else usage.textContent = '';
  }

  return { destroy() { unsub(); el.remove(); } };
}
