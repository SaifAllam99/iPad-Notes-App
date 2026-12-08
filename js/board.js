// The writing surface: pencil input, finger scrolling/zooming, tools, undo.
import {
  PAGE_W, PAGE_H, PAGE_GAP, pageTop, docHeight, renderScene, drawStroke, getBounds,
  hitStroke, splitStroke, finalizeStroke, invalidate, contentBottom, pointInPoly,
} from './ink.js';
import { h } from './ui.js';
import { icon } from './icons.js';
import { uid, clamp } from './util.js';

const MIN_Z = 0.5, MAX_Z = 5, TOP_PAD = 18;

const centroid = (pts) => ({ x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length });
const spread = (pts) => Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);

export class Board {
  constructor(host, doc, cb = {}) {
    this.host = host;
    this.doc = doc;
    this.cb = cb;
    host.classList.add('board');
    this.base = h('canvas', { class: 'board-canvas' });
    this.live = h('canvas', { class: 'board-canvas live' });
    this.layer = h('div', { class: 'text-layer' });
    this.selBox = h('div', { class: 'sel-box hidden' });
    this.selBar = h('div', { class: 'sel-bar hidden' });
    host.append(this.base, this.layer, this.live, this.selBox, this.selBar);
    this.ctx = this.base.getContext('2d');
    this.lctx = this.live.getContext('2d');
    this.view = { z: 1, s: 1, ox: 0, oy: TOP_PAD };
    this.w = 0; this.hgt = 0; this.dpr = 1;
    this.tool = { name: 'pen', color: '#1c1c1e', size: 3, mode: 'precise' };
    this.fingerDraw = false;
    this.history = []; this.future = [];
    this.touches = new Map();
    this.active = null; this.gesture = null; this.tapInfo = null;
    this.selection = null;
    this.fadeAfter = null;
    this.textEls = new Map();
    this.lastPenTime = 0;
    this.bind();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.syncTexts();
  }

  destroy() {
    this.ro.disconnect();
    this.stopMomentum();
    if (this.raf) cancelAnimationFrame(this.raf);
  }

  // ---------- View ----------
  baseScale() { const m = this.w > 700 ? 28 : 10; return Math.max(0.1, (this.w - 2 * m) / PAGE_W); }

  resize() {
    const r = this.host.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const docTop = this.sized ? -this.view.oy / this.view.s : null;
    this.w = r.width; this.hgt = r.height; this.dpr = dpr;
    for (const c of [this.base, this.live]) {
      c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
      c.style.width = r.width + 'px'; c.style.height = r.height + 'px';
    }
    this.bg = getComputedStyle(this.host).getPropertyValue('--board-bg').trim() || '#e6e6ec';
    this.view.s = this.baseScale() * this.view.z;
    this.view.oy = docTop == null ? TOP_PAD : -docTop * this.view.s;
    this.sized = true;
    this.clamp();
    this.renderNow();
  }

  clamp() {
    const v = this.view, cw = PAGE_W * v.s, ch = docHeight(this.doc.pages) * v.s;
    if (cw <= this.w) v.ox = (this.w - cw) / 2;
    else v.ox = clamp(v.ox, this.w - cw - 16, 16);
    const minOy = Math.min(TOP_PAD, this.hgt - ch - 140);
    v.oy = clamp(v.oy, minOy, TOP_PAD);
  }

  zoomAt(sx, sy, z) {
    const v = this.view;
    z = clamp(z, MIN_Z, MAX_Z);
    const ax = (sx - v.ox) / v.s, ay = (sy - v.oy) / v.s;
    v.z = z; v.s = this.baseScale() * z;
    v.ox = sx - ax * v.s; v.oy = sy - ay * v.s;
    this.clamp();
    this.requestRender();
  }

  resetZoom() { this.zoomAt(this.w / 2, this.hgt / 2, 1); }

  scrollToPage(i) {
    this.view.oy = TOP_PAD - pageTop(i) * this.view.s;
    this.clamp();
    this.requestRender();
  }

  currentPage() {
    const y = (this.hgt / 2 - this.view.oy) / this.view.s;
    return clamp(Math.floor(y / (PAGE_H + PAGE_GAP)), 0, this.doc.pages - 1);
  }

  toDoc(e) {
    const r = this.rect || (this.rect = this.host.getBoundingClientRect());
    return { x: (e.clientX - r.left - this.view.ox) / this.view.s, y: (e.clientY - r.top - this.view.oy) / this.view.s };
  }

  requestRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.renderNow(); });
  }

  renderNow() {
    if (!this.w) return;
    renderScene(this.ctx, this.doc, { ...this.view, width: this.w, height: this.hgt, dpr: this.dpr, bg: this.bg, fadeAfter: this.fadeAfter });
    const v = this.view;
    this.layer.style.transform = `translate(${v.ox}px, ${v.oy}px) scale(${v.s})`;
    this.layer.style.height = docHeight(this.doc.pages) + 'px';
    this.updateSelectionUI();
    this.cb.onView && this.cb.onView();
  }

  setFadeAfter(t) {
    this.fadeAfter = t;
    for (const tx of this.doc.texts) {
      const el = this.textEls.get(tx.id);
      if (el) el.style.opacity = t != null && tx.t > t ? '0.18' : '';
    }
    this.requestRender();
  }

  // ---------- Input ----------
  bind() {
    const host = this.host;
    host.addEventListener('pointerdown', (e) => this.onDown(e));
    host.addEventListener('pointermove', (e) => this.onMove(e));
    host.addEventListener('pointerup', (e) => this.onUp(e, false));
    host.addEventListener('pointercancel', (e) => this.onUp(e, true));
    host.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    // Stop iPad Safari from showing the magnifier / selecting text while writing.
    host.addEventListener('touchstart', (e) => { if (!e.target.closest('.tedit, .sel-bar')) e.preventDefault(); }, { passive: false });
    host.addEventListener('contextmenu', (e) => e.preventDefault());
    host.addEventListener('dblclick', (e) => e.preventDefault());
  }

  onDown(e) {
    if (e.target.closest('.tbox, .sel-box, .sel-bar')) return;
    this.rect = this.host.getBoundingClientRect();
    if (e.pointerType === 'touch') { this.touchDown(e); return; }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.active) return;
    if (e.pointerType === 'pen') this.cancelTouches();
    try { this.host.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    this.startTool(e);
  }

  touchDown(e) {
    // Palm rejection: ignore touches while the pencil is writing, or just after.
    if (this.active && this.active.type === 'pen') return;
    if (!this.fingerDraw && performance.now() - this.lastPenTime < 250 && this.touches.size === 0) return;
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
    try { this.host.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    this.stopMomentum();
    if (this.touches.size === 1) this.tapInfo = { start: performance.now(), max: 1, moved: false };
    else if (this.tapInfo) this.tapInfo.max = Math.max(this.tapInfo.max, this.touches.size);
    if (this.active && this.active.type === 'touch') this.cancelTool();
    if (this.fingerDraw && this.touches.size === 1 && !this.active) { this.startTool(e); return; }
    this.beginGesture();
  }

  onMove(e) {
    if (this.active && this.active.id === e.pointerId) {
      const list = (e.getCoalescedEvents && e.getCoalescedEvents().length) ? e.getCoalescedEvents() : [e];
      for (const ev of list) this.moveTool(ev);
      this.afterMove();
      return;
    }
    const t = this.touches.get(e.pointerId);
    if (t) {
      t.x = e.clientX; t.y = e.clientY;
      if (this.tapInfo && Math.hypot(t.x - t.sx, t.y - t.sy) > 10) this.tapInfo.moved = true;
      if (!this.active) this.updateGesture();
    }
  }

  onUp(e, cancelled) {
    const wasTouch = this.touches.delete(e.pointerId);
    if (this.active && this.active.id === e.pointerId) {
      if (cancelled) this.cancelTool(); else this.endTool(e);
      if (e.pointerType === 'pen') this.lastPenTime = performance.now();
      if (wasTouch && this.touches.size === 0) { this.tapInfo = null; this.gesture = null; }
      return;
    }
    if (!wasTouch) return;
    if (this.touches.size === 0) {
      const ti = this.tapInfo;
      this.tapInfo = null;
      if (ti && !ti.moved && !cancelled && performance.now() - ti.start < 350) {
        if (ti.max === 2) this.undo();
        else if (ti.max === 1) this.handleTap(e);
      } else this.startMomentum();
      this.gesture = null;
    } else this.beginGesture();
  }

  cancelTouches() {
    this.touches.clear();
    this.gesture = null;
    this.tapInfo = null;
    this.stopMomentum();
  }

  beginGesture() {
    const pts = [...this.touches.values()];
    if (!pts.length) { this.gesture = null; return; }
    const c = centroid(pts);
    this.gesture = {
      cx: c.x, cy: c.y, d: pts.length > 1 ? spread(pts) : 0, n: pts.length,
      s0: this.view.s, z0: this.view.z, ox0: this.view.ox, oy0: this.view.oy,
      lastT: performance.now(), lastX: c.x, lastY: c.y, vx: 0, vy: 0,
    };
  }

  updateGesture() {
    const g = this.gesture;
    if (!g) return;
    const pts = [...this.touches.values()];
    if (pts.length !== g.n) { this.beginGesture(); return; }
    const c = centroid(pts), r = this.rect;
    let z = g.z0;
    if (g.n > 1 && g.d > 0) z = clamp(g.z0 * spread(pts) / g.d, MIN_Z, MAX_Z);
    const s = this.baseScale() * z;
    const ax = (g.cx - r.left - g.ox0) / g.s0, ay = (g.cy - r.top - g.oy0) / g.s0;
    this.view.z = z; this.view.s = s;
    this.view.ox = c.x - r.left - ax * s;
    this.view.oy = c.y - r.top - ay * s;
    this.clamp();
    const now = performance.now(), dt = now - g.lastT;
    if (dt > 0) {
      g.vx = 0.8 * ((c.x - g.lastX) / dt) + 0.2 * g.vx;
      g.vy = 0.8 * ((c.y - g.lastY) / dt) + 0.2 * g.vy;
      g.lastT = now; g.lastX = c.x; g.lastY = c.y;
    }
    this.requestRender();
  }

  startMomentum() {
    const g = this.gesture;
    if (!g || g.n !== 1 || performance.now() - g.lastT > 80) return;
    let vx = g.vx, vy = g.vy;
    if (Math.hypot(vx, vy) < 0.15) return;
    let last = performance.now();
    const step = () => {
      const now = performance.now(), dt = Math.min(32, now - last);
      last = now;
      this.view.ox += vx * dt; this.view.oy += vy * dt;
      const decay = Math.pow(0.9955, dt);
      vx *= decay; vy *= decay;
      this.clamp();
      this.renderNow();
      this.mom = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(step) : 0;
    };
    this.mom = requestAnimationFrame(step);
  }

  stopMomentum() { if (this.mom) { cancelAnimationFrame(this.mom); this.mom = 0; } }

  onWheel(e) {
    e.preventDefault();
    this.stopMomentum();
    if (e.ctrlKey || e.metaKey) {
      const r = this.host.getBoundingClientRect();
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, this.view.z * Math.exp(-e.deltaY * 0.01));
    } else {
      this.view.ox -= e.deltaX; this.view.oy -= e.deltaY;
      this.clamp();
      this.requestRender();
    }
  }

  handleTap(e) {
    const p = this.toDoc(e);
    if (this.tool.name === 'text') { this.textTap(p); return; }
    if (this.selection) { this.clearSelection(); return; }
    this.cb.onTap && this.cb.onTap(p);
  }

  /** The stroke under a point (for "tap writing to hear that moment"). */
  strokeAt(p) {
    const r = 12 / this.view.s;
    for (let i = this.doc.strokes.length - 1; i >= 0; i--) {
      const s = this.doc.strokes[i], b = getBounds(s);
      if (p.x < b.minX - r || p.x > b.maxX + r || p.y < b.minY - r || p.y > b.maxY + r) continue;
      if (hitStroke(s, p.x, p.y, r)) return s;
    }
    return null;
  }

  // ---------- Tools ----------
  setTool(tool) {
    if (tool.name !== this.tool.name) {
      this.clearSelection();
      this.blurText();
      this.pruneEmptyTexts();
    }
    this.tool = { ...tool };
    this.host.classList.toggle('mode-text', tool.name === 'text');
    this.host.dataset.tool = tool.name;
    const ed = this.focusedText();
    if (ed && tool.name === 'text') {
      const t = this.doc.texts.find((x) => x.id === ed.parentElement.dataset.id);
      if (t) { t.color = tool.color; t.size = tool.size; this.applyTextStyle(ed.parentElement, t); this.changed(); }
    }
  }

  setFingerDraw(on) { this.fingerDraw = on; }

  startTool(e) {
    const p = this.toDoc(e);
    const name = this.tool.name;
    const a = this.active = { id: e.pointerId, type: e.pointerType, tool: name, start: p, sx: e.clientX, sy: e.clientY, moved: false };
    if (name === 'pen' || name === 'highlighter') {
      this.clearSelection();
      a.stroke = { id: uid(), tool: name, color: this.tool.color, size: this.tool.size, pts: [], t: Date.now() };
      this.live.classList.toggle('multiply', name === 'highlighter');
      this.addPoint(a, p, e);
      this.drawLive();
    } else if (name === 'eraser') {
      this.clearSelection();
      a.removed = []; a.added = new Set(); a.last = p; a.cursor = p;
      this.eraseAt(a, p);
      this.drawLive();
      this.requestRender();
    } else if (name === 'lasso') {
      this.clearSelection();
      a.poly = [p.x, p.y];
    }
  }

  addPoint(a, p, e) {
    const pts = a.stroke.pts, n = pts.length;
    let pr = e.pointerType === 'pen' ? (e.pressure > 0 ? e.pressure : 0.5) : 0.5;
    if (n) {
      const lx = pts[n - 3], ly = pts[n - 2], lp = pts[n - 1];
      if (Math.hypot(p.x - lx, p.y - ly) < 0.8 / this.view.s) return;
      const k = 0.62;
      p = { x: lx + (p.x - lx) * k, y: ly + (p.y - ly) * k };
      pr = lp + (pr - lp) * 0.45;
    }
    pts.push(p.x, p.y, pr);
  }

  moveTool(ev) {
    const a = this.active, p = this.toDoc(ev);
    if (Math.hypot(ev.clientX - a.sx, ev.clientY - a.sy) > 6) a.moved = true;
    if (a.tool === 'pen' || a.tool === 'highlighter') this.addPoint(a, p, ev);
    else if (a.tool === 'eraser') { this.eraseAlong(a, a.last, p); a.last = p; a.cursor = p; }
    else if (a.tool === 'lasso') a.poly.push(p.x, p.y);
  }

  afterMove() {
    const a = this.active;
    if (!a) return;
    if (a.tool === 'eraser' && a.changed) { a.changed = false; this.requestRender(); }
    this.drawLive();
  }

  drawLive() {
    const a = this.active, c = this.lctx, v = this.view;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.live.width, this.live.height);
    if (!a) return;
    c.setTransform(this.dpr * v.s, 0, 0, this.dpr * v.s, this.dpr * v.ox, this.dpr * v.oy);
    if (a.stroke) { invalidate(a.stroke); drawStroke(c, a.stroke); }
    else if (a.tool === 'eraser' && a.cursor) {
      c.beginPath();
      c.arc(a.cursor.x, a.cursor.y, this.tool.size, 0, Math.PI * 2);
      c.fillStyle = 'rgba(255,255,255,0.5)'; c.fill();
      c.lineWidth = 1.5 / v.s; c.strokeStyle = 'rgba(60,60,70,0.7)'; c.stroke();
    } else if (a.tool === 'lasso' && a.poly.length > 2) {
      c.beginPath();
      c.moveTo(a.poly[0], a.poly[1]);
      for (let i = 2; i < a.poly.length; i += 2) c.lineTo(a.poly[i], a.poly[i + 1]);
      c.lineWidth = 1.6 / v.s;
      c.setLineDash([6 / v.s, 5 / v.s]);
      c.strokeStyle = '#5a54e0';
      c.stroke();
      c.setLineDash([]);
    }
  }

  clearLive() { this.lctx.setTransform(1, 0, 0, 1, 0, 0); this.lctx.clearRect(0, 0, this.live.width, this.live.height); }

  endTool(e) {
    const a = this.active;
    this.active = null;
    if (a.tool === 'pen' || a.tool === 'highlighter') {
      const s = a.stroke, n = s.pts.length, p = this.toDoc(e);
      if (n && Math.hypot(p.x - s.pts[n - 3], p.y - s.pts[n - 2]) > 0.3) s.pts.push(p.x, p.y, s.pts[n - 1]);
      finalizeStroke(s);
      this.doc.strokes.push(s);
      this.pushHistory({ type: 'replace', removed: { strokes: [], texts: [] }, added: { strokes: [s], texts: [] } });
      this.clearLive();
      if (this.fadeAfter != null) this.requestRender();
      else {
        const v = this.view;
        this.ctx.setTransform(this.dpr * v.s, 0, 0, this.dpr * v.s, this.dpr * v.ox, this.dpr * v.oy);
        drawStroke(this.ctx, s);
      }
      this.ensurePages();
      this.changed();
    } else if (a.tool === 'eraser') {
      this.clearLive();
      if (a.removed.length || a.added.size) {
        this.pushHistory({ type: 'replace', removed: { strokes: a.removed, texts: [] }, added: { strokes: [...a.added], texts: [] } });
        this.changed();
      }
      this.requestRender();
    } else if (a.tool === 'lasso') {
      this.clearLive();
      this.finishLasso(a.poly);
    } else if (a.tool === 'text') {
      if (!a.moved) this.textTap(a.start);
    }
  }

  cancelTool() {
    const a = this.active;
    this.active = null;
    this.clearLive();
    if (a && a.tool === 'eraser' && (a.removed.length || a.added.size)) {
      this.pushHistory({ type: 'replace', removed: { strokes: a.removed, texts: [] }, added: { strokes: [...a.added], texts: [] } });
      this.changed();
    }
    this.requestRender();
  }

  eraseAlong(a, from, to) {
    const r = this.tool.size, d = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(d / (r * 0.5)));
    for (let i = 1; i <= steps; i++) this.eraseAt(a, { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps });
  }

  eraseAt(a, p) {
    const r = this.tool.size, strokes = this.doc.strokes;
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i], b = getBounds(s);
      if (p.x < b.minX - r || p.x > b.maxX + r || p.y < b.minY - r || p.y > b.maxY + r) continue;
      if (this.tool.mode === 'stroke') {
        if (!hitStroke(s, p.x, p.y, r)) continue;
        strokes.splice(i, 1);
      } else {
        const parts = splitStroke(s, p.x, p.y, r);
        if (!parts) continue;
        strokes.splice(i, 1, ...parts);
        parts.forEach((q) => a.added.add(q));
      }
      if (a.added.has(s)) a.added.delete(s); else a.removed.push(s);
      a.changed = true;
    }
  }

  // ---------- Lasso selection ----------
  finishLasso(poly) {
    if (poly.length < 8) return;
    const sel = { strokes: new Set(), texts: new Set() };
    for (const s of this.doc.strokes) {
      const n = s.pts.length / 3, step = Math.max(1, Math.floor(n / 24));
      let inside = 0, total = 0;
      for (let i = 0; i < n; i += step) { total++; if (pointInPoly(s.pts[i * 3], s.pts[i * 3 + 1], poly)) inside++; }
      if (total && inside / total >= 0.5) sel.strokes.add(s.id);
    }
    for (const t of this.doc.texts) {
      const el = this.textEls.get(t.id);
      const w = el ? el.offsetWidth : 100, hh = el ? el.offsetHeight : 30;
      if (pointInPoly(t.x + w / 2, t.y + hh / 2, poly)) sel.texts.add(t.id);
    }
    if (sel.strokes.size || sel.texts.size) {
      this.selection = sel;
      this.buildSelBar();
      this.requestRender();
    }
  }

  selectionBounds() {
    const sel = this.selection;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of this.doc.strokes) if (sel.strokes.has(s.id)) {
      const b = getBounds(s);
      minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY); maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
    }
    for (const t of this.doc.texts) if (sel.texts.has(t.id)) {
      const el = this.textEls.get(t.id), w = el ? el.offsetWidth : 100, hh = el ? el.offsetHeight : 30;
      minX = Math.min(minX, t.x); minY = Math.min(minY, t.y); maxX = Math.max(maxX, t.x + w); maxY = Math.max(maxY, t.y + hh);
    }
    return { minX, minY, maxX, maxY };
  }

  updateSelectionUI() {
    if (!this.selection) { this.selBox.classList.add('hidden'); this.selBar.classList.add('hidden'); return; }
    const b = this.selectionBounds(), v = this.view;
    if (!isFinite(b.minX)) { this.clearSelection(); return; }
    const x = v.ox + b.minX * v.s - 6, y = v.oy + b.minY * v.s - 6;
    const w = (b.maxX - b.minX) * v.s + 12, hh = (b.maxY - b.minY) * v.s + 12;
    Object.assign(this.selBox.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: hh + 'px' });
    this.selBox.classList.remove('hidden');
    this.selBar.classList.remove('hidden');
    const bw = this.selBar.offsetWidth, bh = this.selBar.offsetHeight;
    let bx = clamp(x + w / 2 - bw / 2, 8, this.w - bw - 8);
    let by = y - bh - 10;
    if (by < 8) by = Math.min(this.hgt - bh - 8, y + hh + 10);
    Object.assign(this.selBar.style, { left: bx + 'px', top: by + 'px' });
  }

  buildSelBar() {
    const colors = (this.cb.selectionColors && this.cb.selectionColors()) || ['#1c1c1e', '#3a5ad9', '#d93a3a', '#2f9e55'];
    this.selBar.replaceChildren(...[
      h('button', { class: 'sel-btn', title: 'Delete', onClick: () => this.deleteSelection() }, icon('trash')),
      h('button', { class: 'sel-btn', title: 'Duplicate', onClick: () => this.duplicateSelection() }, icon('copy')),
      h('span', { class: 'sel-sep' }),
      colors.map((c) => h('button', { class: 'swatch', style: { '--c': c }, title: 'Change color', onClick: () => this.recolorSelection(c) })),
      h('span', { class: 'sel-sep' }),
      h('button', { class: 'sel-btn', title: 'Done', onClick: () => this.clearSelection() }, icon('check')),
    ].flat());
    if (!this.selBoxBound) {
      this.selBoxBound = true;
      this.selBox.addEventListener('pointerdown', (e) => this.startSelDrag(e));
      this.selBar.addEventListener('pointerdown', (e) => e.stopPropagation());
    }
  }

  clearSelection() {
    if (!this.selection) return;
    this.selection = null;
    this.updateSelectionUI();
  }

  startSelDrag(e) {
    e.preventDefault(); e.stopPropagation();
    const box = this.selBox, sx = e.clientX, sy = e.clientY;
    let dx = 0, dy = 0;
    try { box.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const ndx = (ev.clientX - sx) / this.view.s, ndy = (ev.clientY - sy) / this.view.s;
      this.translateSelection(ndx - dx, ndy - dy);
      dx = ndx; dy = ndy;
      this.syncTexts();
      this.requestRender();
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      box.removeEventListener('pointermove', move);
      box.removeEventListener('pointerup', up);
      box.removeEventListener('pointercancel', up);
      if (Math.abs(dx) + Math.abs(dy) > 0.5) {
        this.pushHistory({ type: 'move', strokes: [...this.selection.strokes], texts: [...this.selection.texts], dx, dy });
        this.ensurePages();
        this.changed();
      }
    };
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
  }

  translateSelection(dx, dy, sel = this.selection) {
    const ids = new Set(sel.strokes);
    for (const s of this.doc.strokes) if (ids.has(s.id)) {
      for (let i = 0; i < s.pts.length; i += 3) { s.pts[i] += dx; s.pts[i + 1] += dy; }
      invalidate(s);
    }
    const tids = new Set(sel.texts);
    for (const t of this.doc.texts) if (tids.has(t.id)) { t.x += dx; t.y += dy; }
  }

  deleteSelection() {
    const sel = this.selection;
    const strokes = this.doc.strokes.filter((s) => sel.strokes.has(s.id));
    const texts = this.doc.texts.filter((t) => sel.texts.has(t.id));
    this.doc.strokes = this.doc.strokes.filter((s) => !sel.strokes.has(s.id));
    this.doc.texts = this.doc.texts.filter((t) => !sel.texts.has(t.id));
    this.pushHistory({ type: 'replace', removed: { strokes, texts }, added: { strokes: [], texts: [] } });
    this.clearSelection();
    this.syncTexts();
    this.requestRender();
    this.changed();
  }

  duplicateSelection() {
    const sel = this.selection, off = 24;
    const strokes = this.doc.strokes.filter((s) => sel.strokes.has(s.id))
      .map((s) => ({ id: uid(), tool: s.tool, color: s.color, size: s.size, t: Date.now(), pts: s.pts.map((v, i) => (i % 3 === 2 ? v : v + off)) }));
    const texts = this.doc.texts.filter((t) => sel.texts.has(t.id))
      .map((t) => ({ ...t, id: uid(), x: t.x + off, y: t.y + off, t: Date.now() }));
    this.doc.strokes.push(...strokes);
    this.doc.texts.push(...texts);
    this.pushHistory({ type: 'replace', removed: { strokes: [], texts: [] }, added: { strokes, texts } });
    this.selection = { strokes: new Set(strokes.map((s) => s.id)), texts: new Set(texts.map((t) => t.id)) };
    this.syncTexts();
    this.ensurePages();
    this.requestRender();
    this.changed();
  }

  recolorSelection(color) {
    const sel = this.selection, items = [];
    for (const s of this.doc.strokes) if (sel.strokes.has(s.id) && s.tool === 'pen') { items.push({ id: s.id, from: s.color, to: color }); s.color = color; }
    for (const t of this.doc.texts) if (sel.texts.has(t.id)) { items.push({ id: t.id, from: t.color, to: color, text: true }); t.color = color; }
    if (!items.length) return;
    this.pushHistory({ type: 'recolor', items });
    this.syncTexts();
    this.requestRender();
    this.changed();
  }

  // ---------- Typed text ----------
  focusedText() {
    const a = document.activeElement;
    return a && a.classList && a.classList.contains('tedit') && this.layer.contains(a) ? a : null;
  }

  blurText() { const ed = this.focusedText(); if (ed) ed.blur(); }

  textTap(p) {
    if (this.focusedText()) { this.blurText(); return; }
    const size = this.tool.size;
    const t = { id: uid(), x: clamp(p.x - 6, 0, PAGE_W - 60), y: p.y - size * 0.8, text: '', size, color: this.tool.color, t: Date.now(), isNew: true };
    this.doc.texts.push(t);
    this.syncTexts();
    const el = this.textEls.get(t.id);
    el.querySelector('.tedit').focus();
  }

  syncTexts() {
    const ids = new Set(this.doc.texts.map((t) => t.id));
    for (const [id, el] of this.textEls) if (!ids.has(id)) { el.remove(); this.textEls.delete(id); }
    for (const t of this.doc.texts) {
      let el = this.textEls.get(t.id);
      if (!el) { el = this.makeTextEl(t); this.textEls.set(t.id, el); this.layer.append(el); }
      this.applyTextStyle(el, t);
    }
  }

  makeTextEl(t) {
    const ed = h('div', { class: 'tedit', contenteditable: 'plaintext-only', spellcheck: 'true', 'data-placeholder': 'Type here' });
    ed.textContent = t.text;
    const grip = h('div', { class: 'tgrip', title: 'Drag to move' });
    const el = h('div', { class: 'tbox', 'data-id': t.id }, grip, ed);
    ed.addEventListener('focus', () => { el.classList.add('editing'); el.before = this.findText(t.id)?.text || ''; });
    ed.addEventListener('input', () => {
      const tt = this.findText(t.id);
      if (tt) { tt.text = ed.innerText.replace(/\n$/, ''); this.changed(); }
    });
    ed.addEventListener('blur', () => this.textBlur(t.id, el));
    grip.addEventListener('pointerdown', (e) => this.startTextDrag(e, t.id, el));
    return el;
  }

  findText(id) { return this.doc.texts.find((x) => x.id === id); }

  applyTextStyle(el, t) {
    el.style.left = t.x + 'px';
    el.style.top = t.y + 'px';
    el.style.fontSize = t.size + 'px';
    el.style.color = t.color;
    el.style.maxWidth = Math.max(80, PAGE_W - t.x - 12) + 'px';
    const ed = el.querySelector('.tedit');
    if (document.activeElement !== ed && ed.innerText.replace(/\n$/, '') !== t.text) ed.textContent = t.text;
  }

  textBlur(id, el) {
    el.classList.remove('editing');
    const t = this.findText(id);
    if (!t) return;
    t.w = el.offsetWidth; t.h = el.offsetHeight;
    const before = el.before || '';
    const isNew = t.isNew;
    delete t.isNew;
    if (!t.text.trim()) {
      this.doc.texts = this.doc.texts.filter((x) => x.id !== id);
      this.syncTexts();
      if (!isNew) this.pushHistory({ type: 'replace', removed: { strokes: [], texts: [{ ...t, text: before }] }, added: { strokes: [], texts: [] } });
      this.changed();
      return;
    }
    if (isNew) this.pushHistory({ type: 'replace', removed: { strokes: [], texts: [] }, added: { strokes: [], texts: [t] } });
    else if (before !== t.text) this.pushHistory({ type: 'textEdit', id, from: before, to: t.text });
    this.ensurePages();
    this.changed();
  }

  pruneEmptyTexts() {
    const keep = this.doc.texts.filter((t) => t.text.trim() || (this.textEls.get(t.id) && this.textEls.get(t.id).contains(document.activeElement)));
    if (keep.length !== this.doc.texts.length) { this.doc.texts = keep; this.syncTexts(); }
  }

  startTextDrag(e, id, el) {
    e.preventDefault(); e.stopPropagation();
    const t = this.findText(id);
    if (!t) return;
    const grip = e.currentTarget, sx = e.clientX, sy = e.clientY, x0 = t.x, y0 = t.y;
    try { grip.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    const move = (ev) => {
      t.x = clamp(x0 + (ev.clientX - sx) / this.view.s, 0, PAGE_W - 40);
      t.y = Math.max(0, y0 + (ev.clientY - sy) / this.view.s);
      this.applyTextStyle(el, t);
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      const dx = t.x - x0, dy = t.y - y0;
      if (Math.abs(dx) + Math.abs(dy) > 0.5) {
        this.pushHistory({ type: 'move', strokes: [], texts: [id], dx, dy });
        this.ensurePages();
        this.changed();
      }
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  }

  // ---------- Pages ----------
  ensurePages() {
    const bottom = contentBottom(this.doc);
    if (bottom > pageTop(this.doc.pages - 1) + 10) {
      this.doc.pages = Math.floor(bottom / (PAGE_H + PAGE_GAP)) + 2;
      this.clamp();
      this.requestRender();
      this.changed();
    }
  }

  addPage() {
    this.doc.pages += 1;
    this.clamp();
    this.scrollToPage(this.doc.pages - 1);
    this.changed();
  }

  // ---------- Undo / redo ----------
  pushHistory(op) {
    this.history.push(op);
    if (this.history.length > 300) this.history.shift();
    this.future.length = 0;
    this.cb.onHistory && this.cb.onHistory();
  }

  undo() {
    const op = this.history.pop();
    if (!op) return;
    this.blurText();
    this.clearSelection();
    this.apply(op, true);
    this.future.push(op);
    this.afterApply();
  }

  redo() {
    const op = this.future.pop();
    if (!op) return;
    this.blurText();
    this.clearSelection();
    this.apply(op, false);
    this.history.push(op);
    this.afterApply();
  }

  afterApply() {
    this.syncTexts();
    this.setFadeAfter(this.fadeAfter);
    this.requestRender();
    this.changed();
    this.cb.onHistory && this.cb.onHistory();
  }

  apply(op, reverse) {
    if (op.type === 'replace') {
      const rem = reverse ? op.added : op.removed, add = reverse ? op.removed : op.added;
      const rs = new Set(rem.strokes.map((s) => s.id)), rt = new Set(rem.texts.map((t) => t.id));
      this.doc.strokes = this.doc.strokes.filter((s) => !rs.has(s.id)).concat(add.strokes);
      this.doc.texts = this.doc.texts.filter((t) => !rt.has(t.id)).concat(add.texts);
    } else if (op.type === 'move') {
      const k = reverse ? -1 : 1;
      this.translateSelection(op.dx * k, op.dy * k, { strokes: op.strokes, texts: op.texts });
    } else if (op.type === 'recolor') {
      for (const it of op.items) {
        const obj = it.text ? this.findText(it.id) : this.doc.strokes.find((s) => s.id === it.id);
        if (obj) obj.color = reverse ? it.from : it.to;
      }
    } else if (op.type === 'textEdit') {
      const t = this.findText(op.id);
      if (t) t.text = reverse ? op.from : op.to;
    }
  }

  canUndo() { return this.history.length > 0; }
  canRedo() { return this.future.length > 0; }

  changed() { this.cb.onChange && this.cb.onChange(); }
}
