import * as store from './store.js';
import { mountLibrary } from './library.js';
import { openEditor } from './editor.js';
import { toast } from './ui.js';

const app = document.getElementById('app');
let current = null;
let routeSeq = 0;

async function route() {
  const seq = ++routeSeq;
  if (current) { const c = current; current = null; await c.destroy(); }
  if (seq !== routeSeq) return;
  app.replaceChildren();
  const m = location.hash.match(/^#note=(.+)$/);
  const id = m && decodeURIComponent(m[1]);
  if (id && store.getNote(id)) {
    current = await openEditor(app, id, { onClose: () => { current = null; history.replaceState(null, '', location.pathname); route(); } });
  } else {
    if (m) history.replaceState(null, '', location.pathname);
    current = mountLibrary(app, { openNote: (nid) => { location.hash = 'note=' + encodeURIComponent(nid); } });
  }
}

async function start() {
  try {
    await store.load();
  } catch (e) {
    console.error(e);
    app.textContent = 'Ink Notes could not open its storage. Please close and reopen the app.';
    return;
  }
  window.addEventListener('hashchange', route);
  route();

  // Ask the iPad to keep this app's data safe from automatic clean-up.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // Offline support + updates.
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      toast('A new version of Ink Notes is ready', { action: 'Update', duration: 0, onAction: async () => { if (current) await current.destroy(); location.reload(); } });
    });
  }
}

// Stop the whole page from bouncing / zooming on iPad.
document.addEventListener('gesturestart', (e) => e.preventDefault());
start();
