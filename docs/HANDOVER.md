# Ink Notes – handover

## What this is
Personal iPad notes app (web app / PWA) for work and study. The user is not technical: give
tap-by-tap steps. Layout inspired by Notability (folders sidebar + note grid; top toolbar with
pen/highlighter/eraser/lasso/text, color + size strip, microphone). No outside libraries, no build step.

## Links
- Repository: https://github.com/SaifAllam99/iPad-Notes-App
- App address (GitHub Pages, branch main, folder /root): https://saifallam99.github.io/iPad-Notes-App/
- To update the app: change files, run `node scripts/stamp.mjs`, commit and push to main. Pages redeploys in about 1 minute,
  and the iPad shows "A new version is ready → Update" the next time the app is opened.

## Decisions so far
- Web app instead of a native app, chosen by the user: it's free and installs from the Home Screen.
  Apple's own PencilKit palette is not available, so the tools are custom.
- All data stays on the iPad in IndexedDB. Backup and restore make a single JSON file.
- Hosted on GitHub Pages (free; the repository must be public. Only the code is public, never the notes).
- Audio recording and typed text are in v1. PDF import / annotating is planned for v2.

## How it works
- Page coordinates: a page is 1000 × 1414 units; pages are stacked with a 28-unit gap (`js/ink.js`).
- Strokes: `{id, tool, color, size, pts:[x,y,pressure,...], t}`, where `t` is the time written
  (used for audio sync).
- Input (`js/board.js`): pen and mouse draw, touch scrolls (one finger) or zooms (two fingers),
  a two-finger tap undoes, touches are ignored while the pencil is down or for 250 ms after it lifts,
  and an optional finger-drawing mode.
- Text boxes are HTML `contenteditable` elements in a layer that has the same transform as the canvas.
- `sw.js` caches the app for offline use. Run `node scripts/stamp.mjs` before each publish.

## Apple Pencil limits (web app)
Web apps can't receive Pencil double-tap, squeeze or barrel roll (only native apps can). The replacement is
the round quick-switch button at the bottom-left of a note (eraser ⇄ last pen/highlighter), plus keyboard keys:
P pen, H highlighter, E eraser, L lasso, T text, Space or X to swap, Cmd+Z undo.

## Tested
In desktop Chromium (Playwright) at iPad sizes: folders, notes, pen and pressure, highlighter,
eraser, lasso, text, undo, audio record and playback, PDF, backup, reload persistence, touch scroll,
pinch, palm rejection, two-finger undo, dark mode. **Not yet tested on a real iPad.**

## Things to check on the real iPad
- Text tool: does the keyboard appear right away on tap? If not, tapping the box again should work.
- How Pencil writing feels (smoothing, lag) and palm rejection.
- Microphone permission in Home Screen mode.
- Share sheet for the PDF and the backup ("Save to Files").

## Next ideas
PDF import and annotation, drag notes onto folders, page thumbnails / page manager,
shapes and straight lines, more paper templates, a pencil-style tool, favorites pens.
