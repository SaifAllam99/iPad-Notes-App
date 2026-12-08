// Folders and notes, kept in memory and saved to the device.
import * as db from './db.js';
import { uid } from './util.js';

export const state = { folders: [], notes: [] };
const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { listeners.forEach((fn) => fn()); }

export async function load() {
  const [folders, notes] = await Promise.all([db.getAll('folders'), db.getAll('notes')]);
  state.folders = folders;
  state.notes = notes;
  if (!localStorage.getItem('ink-initialized')) {
    localStorage.setItem('ink-initialized', '1');
    if (!folders.length && !notes.length) {
      await createFolder('Work', '#4f7cff', null);
      await createFolder('Study', '#2fb36d', null);
    }
  }
  emit();
}

// ---------- Folders ----------
export const getFolder = (id) => state.folders.find((f) => f.id === id) || null;

export function childFolders(parentId) {
  return state.folders.filter((f) => (f.parentId || null) === (parentId || null))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export function descendantIds(id) {
  const out = [id];
  for (let i = 0; i < out.length; i++) {
    state.folders.forEach((f) => { if (f.parentId === out[i]) out.push(f.id); });
  }
  return out;
}

export function ancestors(id) {
  const chain = [];
  let f = getFolder(id);
  while (f && f.parentId) { f = getFolder(f.parentId); if (f) chain.unshift(f); }
  return chain;
}

export async function createFolder(name, color, parentId) {
  const f = { id: uid(), name, color, parentId: parentId || null, createdAt: Date.now() };
  state.folders.push(f);
  await db.put('folders', f);
  emit();
  return f;
}

export async function updateFolder(id, changes) {
  const f = getFolder(id);
  if (!f) return;
  Object.assign(f, changes);
  await db.put('folders', f);
  emit();
}

/** mode 'keep': notes and subfolders move up to the parent. mode 'all': delete everything inside. */
export async function deleteFolder(id, mode) {
  const f = getFolder(id);
  if (!f) return;
  if (mode === 'all') {
    const ids = new Set(descendantIds(id));
    for (const n of state.notes.filter((n) => ids.has(n.folderId))) await removeNoteData(n.id);
    state.notes = state.notes.filter((n) => !ids.has(n.folderId));
    for (const fid of ids) await db.del('folders', fid);
    state.folders = state.folders.filter((x) => !ids.has(x.id));
  } else {
    const parent = f.parentId || null;
    for (const n of state.notes) if (n.folderId === id) { n.folderId = parent; await db.put('notes', n); }
    for (const c of state.folders) if (c.parentId === id) { c.parentId = parent; await db.put('folders', c); }
    await db.del('folders', id);
    state.folders = state.folders.filter((x) => x.id !== id);
  }
  emit();
}

export function countDeep(folderId) {
  const ids = new Set(descendantIds(folderId));
  return state.notes.filter((n) => ids.has(n.folderId)).length;
}

// ---------- Notes ----------
export const getNote = (id) => state.notes.find((n) => n.id === id) || null;

export function notesFor(sel, query = '', sort = 'updated') {
  const q = query.trim().toLowerCase();
  let list;
  if (sel.type === 'all') list = state.notes.slice();
  else if (sel.type === 'unfiled') list = state.notes.filter((n) => !n.folderId);
  else if (q) { const ids = new Set(descendantIds(sel.id)); list = state.notes.filter((n) => ids.has(n.folderId)); }
  else list = state.notes.filter((n) => n.folderId === sel.id);
  if (q) list = list.filter((n) => (n.title || '').toLowerCase().includes(q) || (n.searchText || '').toLowerCase().includes(q));
  const by = {
    updated: (a, b) => b.updatedAt - a.updatedAt,
    created: (a, b) => b.createdAt - a.createdAt,
    title: (a, b) => (a.title || '').localeCompare(b.title || '', undefined, { numeric: true }),
  }[sort] || ((a, b) => b.updatedAt - a.updatedAt);
  return list.sort(by);
}

export async function createNote(folderId) {
  const now = Date.now();
  const d = new Date(now);
  const title = 'Note ' + d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  const n = {
    id: uid(), title, folderId: folderId || null, createdAt: now, updatedAt: now,
    paper: localStorage.getItem('ink-paper') || 'lined', thumb: null, hasAudio: false, searchText: '',
  };
  state.notes.push(n);
  await db.put('notes', n);
  await db.put('contents', { id: n.id, strokes: [], texts: [], pages: 1 });
  emit();
  return n;
}

export async function updateNote(id, changes, { silent = false } = {}) {
  const n = getNote(id);
  if (!n) return;
  Object.assign(n, changes);
  await db.put('notes', n);
  if (!silent) emit();
}

export async function duplicateNote(id) {
  const n = getNote(id);
  if (!n) return null;
  const content = await loadContent(id);
  const now = Date.now();
  const copy = { ...n, id: uid(), title: (n.title || 'Untitled') + ' copy', createdAt: now, updatedAt: now, hasAudio: false };
  state.notes.push(copy);
  await db.put('notes', copy);
  await db.put('contents', { ...content, id: copy.id });
  emit();
  return copy;
}

async function removeNoteData(id) {
  await db.del('notes', id);
  await db.del('contents', id);
  for (const r of await db.getByNote(id)) await db.del('recordings', r.id);
}

export async function deleteNote(id) {
  await removeNoteData(id);
  state.notes = state.notes.filter((n) => n.id !== id);
  emit();
}

export async function loadContent(id) {
  return (await db.get('contents', id)) || { id, strokes: [], texts: [], pages: 1 };
}

export async function saveContent(content) {
  await db.put('contents', content);
}

// ---------- Audio recordings ----------
export async function listRecordings(noteId) {
  const list = await db.getByNote(noteId);
  return list.sort((a, b) => a.startTime - b.startTime);
}

export async function addRecording(rec) {
  await db.put('recordings', rec);
  await updateNote(rec.noteId, { hasAudio: true });
}

export async function deleteRecording(rec) {
  await db.del('recordings', rec.id);
  const left = await db.getByNote(rec.noteId);
  await updateNote(rec.noteId, { hasAudio: left.length > 0 });
}

export async function reload() {
  await load();
}
