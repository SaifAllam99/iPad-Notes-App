// Back up everything into one file, and restore from it.
import * as db from './db.js';

const toDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });

export async function makeBackup() {
  const [folders, notes, contents, recordings] = await Promise.all(['folders', 'notes', 'contents', 'recordings'].map((s) => db.getAll(s)));
  const recs = [];
  for (const r of recordings) { const { blob, ...meta } = r; recs.push({ ...meta, data: await toDataUrl(blob) }); }
  const data = { app: 'ink-notes', version: 1, exportedAt: Date.now(), folders, notes, contents, recordings: recs };
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}

/** Adds everything from the backup file (notes with the same id are replaced). Returns counts. */
export async function restoreBackup(file) {
  const data = JSON.parse(await file.text());
  if (!data || data.app !== 'ink-notes') throw new Error('This is not an Ink Notes backup file.');
  await db.putMany('folders', data.folders || []);
  await db.putMany('notes', data.notes || []);
  await db.putMany('contents', data.contents || []);
  const recs = [];
  for (const r of data.recordings || []) {
    const { data: url, ...meta } = r;
    const blob = await (await fetch(url)).blob();
    recs.push({ ...meta, blob });
  }
  if (recs.length) await db.putMany('recordings', recs);
  return { folders: (data.folders || []).length, notes: (data.notes || []).length };
}
