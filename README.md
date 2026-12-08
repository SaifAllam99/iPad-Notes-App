# Ink Notes

A handwriting notes app for iPad, inspired by the layout of apps like Notability.
It is a web app you add to your Home Screen. It works fully offline, and every note,
folder and recording is saved only on the iPad (in the browser's private storage). Nothing is uploaded.

## Features
- Library with folders and subfolders, colors, search (titles + typed text), sort
- Apple Pencil writing with pressure, palm rejection, finger scrolling and pinch zoom
- Pen, highlighter, eraser (partial or whole stroke), lasso (move / recolor / duplicate / delete), typed text
- Lined, grid, dotted or blank paper; white, cream or gray
- Audio recording while writing; playback shows what you wrote at that moment; tap writing to jump to it
- Undo / redo (also two-finger tap), share as PDF, back up / restore everything

## Files
- `index.html`, `css/app.css`: page and styles
- `js/main.js`: start-up and switching between library and note
- `js/library.js`: home screen; `js/editor.js`: note screen; `js/board.js`: writing surface
- `js/ink.js`: stroke drawing and paper; `js/store.js` + `js/db.js`: saving (IndexedDB)
- `js/audio.js`, `js/pdf.js`, `js/backup.js`
- `sw.js`: offline copy of the app. **Run `node scripts/stamp.mjs` before every publish** so iPads get the update.
