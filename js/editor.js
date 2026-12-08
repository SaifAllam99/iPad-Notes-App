// The note screen: toolbar, colors, audio, saving.
import * as store from './store.js';
import { Board } from './board.js';
import { h, menu, toast, choose, offerFile, pickFolder } from './ui.js';
import { icon } from './icons.js';
import { Recorder } from './audio.js';
import { makePdf } from './pdf.js';
import { renderPage, stripStroke, stripText } from './ink.js';
import { debounce, fmtTime, fmtDate, uid } from './util.js';

const PEN_COLORS = ['#1c1c1e', '#3b5bdb', '#e03131', '#2f9e44', '#9c36b5', '#f08c00', '#0c8599', '#868e96'];
const HL_COLORS = ['#ffe066', '#b2f2bb', '#a5d8ff', '#ffc9c9', '#e5dbff', '#ffd8a8'];
const SIZES = { pen: [2, 3.5, 6], highlighter: [14, 22, 34], eraser: [7, 16, 34], text: [18, 24, 34] };
const TOOL_NAMES = { pen: 'Pen', highlighter: 'Highlighter', eraser: 'Eraser', lasso: 'Lasso (select & move)', text: 'Text' };
const PAPERS = [['blank', 'Blank'], ['lined', 'Lined'], ['grid', 'Grid'], ['dotted', 'Dotted']];
const PAPER_COLORS = [['white', 'White'], ['cream', 'Cream'], ['gray', 'Light gray']];

function loadTools() {
  const def = {
    current: 'pen',
    pen: { color: PEN_COLORS[0], size: 3.5 },
    highlighter: { color: HL_COLORS[0], size: 22 },
    eraser: { mode: 'precise', size: 16 },
    text: { color: PEN_COLORS[0], size: 24 },
    lasso: {},
    lastWriting: 'pen',
  };
  try {
    const s = JSON.parse(localStorage.getItem('ink-tools') || 'null');
    if (s) for (const k of Object.keys(def)) def[k] = (def[k] && typeof def[k] === 'object') ? { ...def[k], ...(s[k] || {}) } : (s[k] || def[k]);
  } catch (_) { /* use defaults */ }
  return def;
}

export async function openEditor(root, noteId, { onClose }) {
  const note = store.getNote(noteId);
  const content = await store.loadContent(noteId);
  const doc = {
    strokes: content.strokes || [], texts: content.texts || [], pages: content.pages || 1,
    paper: note.paper || 'lined', paperColor: note.paperColor || 'white',
  };
  const tools = loadTools();
  let fingerDraw = localStorage.getItem('ink-finger') === '1';
  let dirty = false, finished = false, panelOpen = false;
  const recorder = new Recorder();
  let recordings = await store.listRecordings(noteId);
  let player = null;
  let recTimer = 0;
  let rowRefs = {};
  let board = null;

  // ----- Top bar -----
  const titleInput = h('input', { class: 'title-input', value: note.title || '', placeholder: 'Untitled', enterkeyhint: 'done', autocapitalize: 'sentences' });
  titleInput.addEventListener('input', () => store.updateNote(noteId, { title: titleInput.value, updatedAt: Date.now() }, { silent: true }));
  titleInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') titleInput.blur(); });
  const recTime = h('span', { class: 'rec-time' });
  const recBtn = h('button', { class: 'tb-btn rec', title: 'Record audio', onClick: toggleRecord }, icon('mic'), recTime);
  const badge = h('span', { class: 'badge' });
  const listBtn = h('button', { class: 'tb-btn', title: 'Recordings', onClick: () => setPanel(!panelOpen) }, icon('wave'), badge);
  const shareBtn = h('button', { class: 'tb-btn', title: 'Share as PDF', onClick: sharePdf }, icon('share'));
  const moreBtn = h('button', { class: 'tb-btn', title: 'More', onClick: (e) => moreMenu(e.currentTarget) }, icon('more'));
  const top = h('header', { class: 'ed-top' },
    h('button', { class: 'tb-btn back', onClick: () => finish(true) }, icon('chevronLeft'), h('span', {}, 'Notes')),
    titleInput,
    h('div', { class: 'ed-top-right' }, recBtn, listBtn, shareBtn, moreBtn));

  // ----- Tool bar -----
  const toolBtns = {};
  for (const n of Object.keys(TOOL_NAMES)) {
    toolBtns[n] = h('button', { class: 'tool-btn', title: TOOL_NAMES[n], 'aria-label': TOOL_NAMES[n], onClick: () => selectTool(n) }, icon(n));
  }
  const optsEl = h('div', { class: 'tool-opts' });
  const undoBtn = h('button', { class: 'tool-btn', title: 'Undo (or tap with two fingers)', onClick: () => board.undo() }, icon('undo'));
  const redoBtn = h('button', { class: 'tool-btn', title: 'Redo', onClick: () => board.redo() }, icon('redo'));
  const fingerBtn = h('button', { class: 'tool-btn' + (fingerDraw ? ' on' : ''), title: 'Draw with finger', onClick: toggleFinger }, icon('hand'));
  const toolbar = h('div', { class: 'ed-tools' },
    h('div', { class: 'tool-group' }, Object.values(toolBtns)),
    h('span', { class: 'tool-sep' }),
    optsEl,
    h('div', { class: 'tool-group right' }, fingerBtn, h('span', { class: 'tool-sep' }), undoBtn, redoBtn));
  // Keep the keyboard open while picking text colors/sizes.
  toolbar.addEventListener('pointerdown', (e) => { if (!e.target.closest('input, label')) e.preventDefault(); });

  // ----- Body -----
  const boardHost = h('div', { class: 'ed-board' });
  const pageInd = h('button', { class: 'page-ind', onClick: () => board.resetZoom() });
  const quickBtn = h('button', { class: 'quick-swap', onClick: quickSwap });
  quickBtn.addEventListener('pointerdown', (e) => e.preventDefault());
  const audioPanel = h('div', { class: 'audio-panel hidden' });
  const el = h('div', { class: 'editor' }, top, toolbar, h('div', { class: 'ed-body' }, boardHost, quickBtn, pageInd, audioPanel));
  root.append(el);

  board = new Board(boardHost, doc, {
    onChange: () => { dirty = true; saveSoon(); },
    onHistory: updateUndo,
    onView: updatePageInd,
    onTap: tapSeek,
    selectionColors: () => PEN_COLORS.slice(0, 5),
  });
  board.setFingerDraw(fingerDraw);
  selectTool(tools.current);
  updateUndo();
  updateBadge();

  // ----- Tools -----
  function toolState(n) { return { name: n, ...tools[n] }; }

  function selectTool(n) {
    tools.current = n;
    if (n === 'pen' || n === 'highlighter') tools.lastWriting = n;
    board.setTool(toolState(n));
    persistTools();
    renderOpts();
  }

  function setOpt(changes, rerender = true) {
    Object.assign(tools[tools.current], changes);
    board.setTool(toolState(tools.current));
    persistTools();
    if (rerender) renderOpts();
  }

  // One-tap switch between the eraser and the last pen/highlighter (web apps can't see Pencil double-tap).
  function quickSwap() {
    selectTool(tools.current === 'eraser' ? (tools.lastWriting || 'pen') : 'eraser');
  }

  function updateQuick() {
    const erasing = tools.current === 'eraser';
    const target = erasing ? (tools.lastWriting || 'pen') : 'eraser';
    quickBtn.replaceChildren(icon(target));
    quickBtn.classList.toggle('erasing', erasing);
    quickBtn.title = erasing ? 'Back to ' + TOOL_NAMES[target] : 'Switch to Eraser';
    quickBtn.setAttribute('aria-label', quickBtn.title);
  }

  function persistTools() { localStorage.setItem('ink-tools', JSON.stringify(tools)); }

  function sizeVisual(n, i, color) {
    if (n === 'pen') { const d = [4, 7, 11][i]; return h('span', { class: 'size-dot', style: { width: d + 'px', height: d + 'px', background: color } }); }
    if (n === 'highlighter') { const d = [6, 10, 15][i]; return h('span', { class: 'size-bar', style: { height: d + 'px', background: color } }); }
    if (n === 'eraser') { const d = [8, 13, 20][i]; return h('span', { class: 'size-ring', style: { width: d + 'px', height: d + 'px' } }); }
    return h('span', { class: 'size-a', style: { fontSize: [13, 17, 22][i] + 'px', color } }, 'A');
  }

  function customSwatch(t, palette) {
    const isCustom = !palette.includes(t.color);
    const input = h('input', { type: 'color', class: 'color-input', value: isCustom ? t.color : '#ff6b00', 'aria-label': 'Custom color' });
    const label = h('label', { class: 'swatch custom' + (isCustom ? ' on' : ''), title: 'Custom color', style: isCustom ? { '--c': t.color } : null }, input);
    input.addEventListener('input', () => { setOpt({ color: input.value }, false); label.style.setProperty('--c', input.value); label.classList.add('on'); });
    input.addEventListener('change', () => renderOpts());
    return label;
  }

  function renderOpts() {
    const n = tools.current, t = tools[n];
    for (const [k, b] of Object.entries(toolBtns)) b.classList.toggle('on', k === n);
    updateQuick();
    const parts = [];
    if (n === 'pen' || n === 'highlighter' || n === 'text') {
      const palette = n === 'highlighter' ? HL_COLORS : PEN_COLORS;
      parts.push(h('div', { class: 'swatches' },
        palette.map((c) => h('button', { class: 'swatch' + (t.color === c ? ' on' : ''), style: { '--c': c }, 'aria-label': 'Color ' + c, onClick: () => setOpt({ color: c }) })),
        customSwatch(t, palette)));
      parts.push(h('span', { class: 'tool-sep' }));
      parts.push(h('div', { class: 'sizes' }, SIZES[n].map((sz, i) =>
        h('button', { class: 'size-btn' + (t.size === sz ? ' on' : ''), title: ['Thin', 'Medium', 'Thick'][i], onClick: () => setOpt({ size: sz }) }, sizeVisual(n, i, t.color)))));
      if (n === 'text') parts.push(h('span', { class: 'hint' }, 'Tap the page to add text'));
    } else if (n === 'eraser') {
      parts.push(h('div', { class: 'segmented' }, [['precise', 'Partial'], ['stroke', 'Whole stroke']].map(([m, l]) =>
        h('button', { class: t.mode === m ? 'on' : '', onClick: () => setOpt({ mode: m }) }, l))));
      parts.push(h('span', { class: 'tool-sep' }));
      parts.push(h('div', { class: 'sizes' }, SIZES.eraser.map((sz, i) =>
        h('button', { class: 'size-btn' + (t.size === sz ? ' on' : ''), title: ['Small', 'Medium', 'Large'][i], onClick: () => setOpt({ size: sz }) }, sizeVisual('eraser', i)))));
    } else if (n === 'lasso') {
      parts.push(h('span', { class: 'hint' }, 'Circle writing to select it, then drag it to move'));
    }
    optsEl.replaceChildren(...parts);
  }

  function toggleFinger() {
    fingerDraw = !fingerDraw;
    localStorage.setItem('ink-finger', fingerDraw ? '1' : '0');
    board.setFingerDraw(fingerDraw);
    fingerBtn.classList.toggle('on', fingerDraw);
    toast(fingerDraw ? 'Finger drawing ON — scroll with two fingers' : 'Finger drawing OFF — Apple Pencil writes, finger scrolls');
  }

  function updateUndo() {
    if (!board) return;
    undoBtn.disabled = !board.canUndo();
    redoBtn.disabled = !board.canRedo();
  }

  function updatePageInd() {
    if (!board) return;
    const z = Math.round(board.view.z * 100);
    pageInd.textContent = `Page ${board.currentPage() + 1} of ${doc.pages}` + (z !== 100 ? ` · ${z}%` : '');
  }

  // ----- Saving -----
  const saveSoon = debounce(() => save(), 900);
  let saving = Promise.resolve();
  function save() {
    saving = saving.then(async () => {
      if (!dirty) return;
      dirty = false;
      const texts = doc.texts.filter((t) => t.text && t.text.trim());
      await store.saveContent({ id: noteId, strokes: doc.strokes.map(stripStroke), texts: texts.map(stripText), pages: doc.pages });
      const thumb = renderPage(doc, 0, 360, 450).toDataURL('image/jpeg', 0.72);
      const searchText = texts.map((t) => t.text).join(' ').slice(0, 4000);
      await store.updateNote(noteId, { updatedAt: Date.now(), thumb, searchText }, { silent: true });
    }).catch((err) => { console.error(err); toast('Could not save — is the iPad storage full?'); });
    return saving;
  }

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      saveSoon.cancel();
      if (recorder.active) stopRecording();
      save();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  const onKey = (e) => {
    if (board.focusedText() || document.activeElement === titleInput) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) board.redo(); else board.undo(); return; }
    if (mod || e.altKey) return;
    const keys = { p: 'pen', h: 'highlighter', e: 'eraser', l: 'lasso', t: 'text' };
    const k = e.key.toLowerCase();
    if (keys[k]) { e.preventDefault(); selectTool(keys[k]); }
    else if (k === ' ' || k === 'x') { e.preventDefault(); quickSwap(); }
  };
  window.addEventListener('keydown', onKey);

  // ----- Audio -----
  function updateBadge() {
    badge.textContent = recordings.length ? String(recordings.length) : '';
    listBtn.classList.toggle('has', recordings.length > 0);
  }

  function micError(err) {
    if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) {
      return 'Microphone is blocked. Open the iPad Settings app → Apps → Safari → Microphone, choose "Ask" or "Allow", then try again.';
    }
    return 'Could not start recording: ' + (err && err.message ? err.message : 'microphone not available');
  }

  async function toggleRecord() {
    if (recorder.active) { await stopRecording(); return; }
    try { await recorder.start(); } catch (err) { toast(micError(err), { duration: 7000 }); return; }
    recBtn.classList.add('recording');
    const tick = () => { recTime.textContent = fmtTime(recorder.elapsed); };
    tick();
    recTimer = setInterval(tick, 500);
    toast('Recording… tap the red button to stop');
  }

  async function stopRecording() {
    clearInterval(recTimer);
    recBtn.classList.remove('recording');
    recTime.textContent = '';
    const r = await recorder.stop();
    if (!r || !r.blob.size) return;
    const rec = { id: uid(), noteId, startTime: r.startTime, duration: r.duration, mimeType: r.mimeType, blob: r.blob, name: 'Recording ' + (recordings.length + 1) };
    await store.addRecording(rec);
    recordings.push(rec);
    updateBadge();
    if (panelOpen) renderPanel();
    toast('Recording saved');
  }

  function setPanel(open) {
    panelOpen = open;
    audioPanel.classList.toggle('hidden', !open);
    listBtn.classList.toggle('on', open);
    if (open) renderPanel(); else stopPlayer();
  }

  function renderPanel() {
    rowRefs = {};
    const head = h('div', { class: 'ap-head' },
      h('b', {}, 'Recordings'),
      recordings.length ? h('span', { class: 'ap-tip' }, 'Tip: tap any writing to hear that moment') : null,
      h('button', { class: 'icon-btn small', 'aria-label': 'Close', onClick: () => setPanel(false) }, icon('close')));
    if (!recordings.length) {
      audioPanel.replaceChildren(head, h('p', { class: 'ap-empty' }, 'No recordings yet. Tap the microphone at the top to record while you write.'));
      return;
    }
    const rows = recordings.map((r) => {
      const playBtn = h('button', { class: 'ap-play', 'aria-label': 'Play', onClick: () => togglePlay(r) }, icon('play'));
      const range = h('input', { type: 'range', class: 'ap-range', min: 0, max: Math.max(0.1, r.duration), step: 0.1, value: 0 });
      range.addEventListener('input', () => {
        if (!player || player.rec.id !== r.id) startPlayer(r, false);
        player.audio.currentTime = +range.value;
        updateFade();
        updatePlayerUI();
      });
      const time = h('span', { class: 'ap-time' }, `0:00 / ${fmtTime(r.duration)}`);
      const del = h('button', { class: 'icon-btn small', 'aria-label': 'Delete recording', onClick: () => deleteRec(r) }, icon('trash'));
      const row = h('div', { class: 'ap-row' }, playBtn,
        h('div', { class: 'ap-info' }, h('div', { class: 'ap-name' }, r.name, h('span', { class: 'ap-date' }, ' · ' + fmtDate(r.startTime))), range),
        time, del);
      rowRefs[r.id] = { row, playBtn, range, time };
      return row;
    });
    audioPanel.replaceChildren(head, h('div', { class: 'ap-list' }, rows));
    updatePlayerUI();
  }

  function updatePlayerUI() {
    for (const [id, ref] of Object.entries(rowRefs)) {
      const cur = player && player.rec.id === id;
      ref.row.classList.toggle('on', !!cur);
      ref.playBtn.replaceChildren(icon(cur && !player.audio.paused ? 'pause' : 'play'));
      const t = cur ? player.audio.currentTime : 0;
      if (document.activeElement !== ref.range) ref.range.value = t;
      const rec = recordings.find((x) => x.id === id);
      ref.time.textContent = `${fmtTime(t)} / ${fmtTime(rec ? rec.duration : 0)}`;
    }
  }

  function startPlayer(r, autoplay = true) {
    stopPlayer();
    const url = URL.createObjectURL(r.blob);
    const audio = new Audio(url);
    audio.preload = 'auto';
    player = { rec: r, audio, url };
    audio.addEventListener('timeupdate', () => { updateFade(); updatePlayerUI(); });
    audio.addEventListener('play', updatePlayerUI);
    audio.addEventListener('pause', updatePlayerUI);
    audio.addEventListener('ended', updatePlayerUI);
    if (autoplay) audio.play().catch(() => toast('Could not play this recording'));
    updateFade();
    updatePlayerUI();
  }

  function stopPlayer() {
    if (!player) return;
    player.audio.pause();
    URL.revokeObjectURL(player.url);
    player = null;
    board.setFadeAfter(null);
    updatePlayerUI();
  }

  function togglePlay(r) {
    if (player && player.rec.id === r.id) {
      if (player.audio.paused) player.audio.play().catch(() => {}); else player.audio.pause();
    } else startPlayer(r);
  }

  function updateFade() {
    if (player) board.setFadeAfter(player.rec.startTime + player.audio.currentTime * 1000);
  }

  function tapSeek(p) {
    if (!panelOpen || !recordings.length) return;
    const s = board.strokeAt(p);
    if (!s) return;
    const r = recordings.find((x) => s.t >= x.startTime - 500 && s.t <= x.startTime + x.duration * 1000 + 500);
    if (!r) { toast('This writing was not made during a recording'); return; }
    if (!player || player.rec.id !== r.id) startPlayer(r, false);
    player.audio.currentTime = Math.max(0, (s.t - r.startTime) / 1000 - 1.5);
    player.audio.play().catch(() => {});
    updateFade();
  }

  async function deleteRec(r) {
    const ok = await choose({ title: 'Delete this recording?', message: r.name + ' will be removed. Your writing stays.', buttons: [{ label: 'Delete Recording', value: true, kind: 'danger' }] });
    if (!ok) return;
    if (player && player.rec.id === r.id) stopPlayer();
    await store.deleteRecording(r);
    recordings = recordings.filter((x) => x.id !== r.id);
    updateBadge();
    renderPanel();
  }

  // ----- Menus / sharing -----
  async function sharePdf() {
    board.blurText();
    shareBtn.disabled = true;
    try {
      const blob = await makePdf(doc);
      const name = ((titleInput.value.trim() || 'Note').replace(/[\\/:*?"<>|]/g, '').slice(0, 80) || 'Note') + '.pdf';
      offerFile(blob, name, { title: 'PDF ready', message: `“${name}” — choose “Save to Files” to keep a copy, or send it to someone.`, label: 'Share / Save PDF' });
    } catch (err) {
      console.error(err);
      toast('Could not make the PDF');
    } finally { shareBtn.disabled = false; }
  }

  function setPaper(changes) {
    Object.assign(doc, changes);
    if (changes.paper) localStorage.setItem('ink-paper', changes.paper);
    store.updateNote(noteId, changes, { silent: true });
    dirty = true;
    saveSoon();
    board.requestRender();
  }

  function moreMenu(anchor) {
    menu(anchor, [
      ...PAPERS.map(([k, l]) => ({ label: l + ' paper', icon: 'page', checked: doc.paper === k, onClick: () => setPaper({ paper: k }) })),
      'divider',
      ...PAPER_COLORS.map(([k, l]) => ({ label: l, icon: 'palette', checked: doc.paperColor === k, onClick: () => setPaper({ paperColor: k }) })),
      'divider',
      { label: 'Add a page', icon: 'pagePlus', onClick: () => board.addPage() },
      { label: 'Back to 100% zoom', icon: 'search', onClick: () => board.resetZoom() },
      { label: 'Move to folder…', icon: 'move', onClick: moveNote },
      'divider',
      { label: 'Delete note', icon: 'trash', danger: true, onClick: deleteNote },
    ]);
  }

  async function moveNote() {
    const n = store.getNote(noteId);
    const id = await pickFolder({ title: 'Move to…', folders: store.state.folders, current: n.folderId });
    if (id === null) return;
    await store.updateNote(noteId, { folderId: id || null }, { silent: true });
    const f = store.getFolder(id);
    toast('Moved to ' + (f ? f.name : 'Unfiled'));
  }

  async function deleteNote() {
    const ok = await choose({ title: 'Delete this note?', message: 'The note and its recordings will be deleted. This cannot be undone.', buttons: [{ label: 'Delete Note', value: true, kind: 'danger' }] });
    if (!ok) return;
    finished = true;
    if (recorder.active) await recorder.stop();
    stopPlayer();
    cleanup();
    await store.deleteNote(noteId);
    onClose();
  }

  // ----- Closing -----
  function cleanup() {
    saveSoon.cancel();
    clearInterval(recTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('keydown', onKey);
    board.destroy();
    el.remove();
  }

  async function finish(callClose) {
    if (finished) return;
    finished = true;
    if (recorder.active) await stopRecording();
    stopPlayer();
    board.blurText();
    board.pruneEmptyTexts();
    saveSoon.cancel();
    await save();
    if (!titleInput.value.trim()) await store.updateNote(noteId, { title: 'Untitled' }, { silent: true });
    cleanup();
    if (callClose) onClose();
  }

  return { destroy: () => finish(false) };
}
