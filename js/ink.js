// Stroke geometry and drawing. All coordinates are "page units": a page is 1000 wide.
export const PAGE_W = 1000;
export const PAGE_H = 1414;     // A4 proportions
export const PAGE_GAP = 28;
export const pageTop = (i) => i * (PAGE_H + PAGE_GAP);
export const docHeight = (pages) => pages * PAGE_H + Math.max(0, pages - 1) * PAGE_GAP;

export const PAPER_COLORS = { white: '#ffffff', cream: '#fbf6e6', gray: '#f1f1f3' };
const LINE_GAP = 40;

const pressureFactor = (p) => 0.42 + Math.min(1, Math.max(0, p)) * 1.16; // 0.5 -> 1.0

/** Half the visual width at point i (page units). */
function radiusAt(s, i) {
  return s.tool === 'highlighter' ? s.size / 2 : Math.max(0.45, s.size * 0.5 * pressureFactor(s.pts[i * 3 + 2]));
}

export function invalidate(s) { s._path = null; s._bb = null; }

export function getBounds(s) {
  if (s._bb) return s._bb;
  const p = s.pts;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i] < minX) minX = p[i]; if (p[i] > maxX) maxX = p[i];
    if (p[i + 1] < minY) minY = p[i + 1]; if (p[i + 1] > maxY) maxY = p[i + 1];
  }
  const pad = (s.tool === 'highlighter' ? s.size / 2 : s.size * 0.8) + 1;
  s._bb = { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  return s._bb;
}

/** Round numbers so notes take less space. */
export function finalizeStroke(s) {
  s.pts = s.pts.map((v, i) => (i % 3 === 2 ? Math.round(v * 100) / 100 : Math.round(v * 10) / 10));
  invalidate(s);
  return s;
}

function smoothRun(path, arr, reverse) {
  const m = arr.length / 2;
  const X = (i) => arr[(reverse ? m - 1 - i : i) * 2];
  const Y = (i) => arr[(reverse ? m - 1 - i : i) * 2 + 1];
  path.lineTo(X(0), Y(0));
  for (let i = 1; i < m - 1; i++) path.quadraticCurveTo(X(i), Y(i), (X(i) + X(i + 1)) / 2, (Y(i) + Y(i + 1)) / 2);
  if (m > 1) path.lineTo(X(m - 1), Y(m - 1));
}

/** Pen: a filled outline whose width follows pencil pressure. */
function buildPen(s) {
  const pts = s.pts, n = pts.length / 3;
  const poly = new Path2D();
  let dots = null;
  const X = (i) => pts[i * 3], Y = (i) => pts[i * 3 + 1], R = (i) => radiusAt(s, i);
  if (n < 2) { poly.arc(X(0), Y(0), R(0), 0, Math.PI * 2); return { poly, dots }; }
  const L = [], Rt = [];
  let a0 = 0, aN = 0;
  for (let i = 0; i < n; i++) {
    const ip = Math.max(0, i - 1), inx = Math.min(n - 1, i + 1);
    let dx = X(inx) - X(ip), dy = Y(inx) - Y(ip);
    let len = Math.hypot(dx, dy);
    if (len < 1e-6) { dx = 1; dy = 0; len = 1; }
    const nx = -dy / len, ny = dx / len, r = R(i);
    L.push(X(i) + nx * r, Y(i) + ny * r);
    Rt.push(X(i) - nx * r, Y(i) - ny * r);
    if (i === 0) a0 = Math.atan2(ny, nx);
    if (i === n - 1) aN = Math.atan2(ny, nx);
  }
  poly.moveTo(L[0], L[1]);
  smoothRun(poly, L, false);
  poly.arc(X(n - 1), Y(n - 1), R(n - 1), aN, aN - Math.PI, true);
  smoothRun(poly, Rt, true);
  poly.arc(X(0), Y(0), R(0), a0 + Math.PI, a0, true);
  poly.closePath();
  // Round "knuckles" where the stroke turns sharply, so corners stay solid.
  for (let i = 1; i < n - 1; i++) {
    const ax = X(i) - X(i - 1), ay = Y(i) - Y(i - 1), bx = X(i + 1) - X(i), by = Y(i + 1) - Y(i);
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < 1e-6 || lb < 1e-6) continue;
    if ((ax * bx + ay * by) / (la * lb) < 0.3) {
      if (!dots) dots = new Path2D();
      dots.moveTo(X(i) + R(i), Y(i));
      dots.arc(X(i), Y(i), R(i), 0, Math.PI * 2);
    }
  }
  return { poly, dots };
}

/** Highlighter: an even-width band, built as one filled shape (a round dot at each
 *  point joined by straight bands). Safari's thick-line stroking leaves white gaps
 *  when Apple Pencil points bunch up, so we don't use ctx.stroke here.
 *  Every piece winds the same way, so the non-zero fill merges them with no holes. */
function buildLine(s) {
  const p = s.pts, n = p.length / 3, r = s.size / 2;
  const poly = new Path2D();
  const minGap = Math.max(0.6, r * 0.2);
  const dot = (x, y) => { poly.moveTo(x + r, y); poly.arc(x, y, r, 0, Math.PI * 2, false); poly.closePath(); };
  let px = p[0], py = p[1];
  dot(px, py);
  for (let i = 1; i < n; i++) {
    const x = p[i * 3], y = p[i * 3 + 1];
    const dx = x - px, dy = y - py, d = Math.hypot(dx, dy);
    if (d < minGap && i < n - 1) continue;
    if (d > 0.01) {
      const nx = -dy / d * r, ny = dx / d * r;
      // corners ordered so the band winds the same way as the dots (positive area)
      const q = [px + nx, py + ny, x + nx, y + ny, x - nx, y - ny, px - nx, py - ny];
      let area = 0;
      for (let k = 0; k < 8; k += 2) area += q[k] * q[(k + 3) % 8] - q[(k + 2) % 8] * q[k + 1];
      if (area < 0) { poly.moveTo(q[6], q[7]); poly.lineTo(q[4], q[5]); poly.lineTo(q[2], q[3]); poly.lineTo(q[0], q[1]); }
      else { poly.moveTo(q[0], q[1]); poly.lineTo(q[2], q[3]); poly.lineTo(q[4], q[5]); poly.lineTo(q[6], q[7]); }
      poly.closePath();
      dot(x, y);
    }
    px = x; py = y;
  }
  return { poly };
}

function getPath(s) {
  if (!s._path) s._path = s.tool === 'highlighter' ? buildLine(s) : buildPen(s);
  return s._path;
}

export function drawStroke(ctx, s, alpha = 1) {
  const p = getPath(s);
  if (s.tool === 'highlighter') {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = alpha;
    ctx.fillStyle = s.color;
    ctx.fill(p.poly, 'nonzero');
    ctx.restore();
  } else {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = s.color;
    ctx.fill(p.poly);
    if (p.dots) ctx.fill(p.dots);
    ctx.globalAlpha = 1;
  }
}

function drawPaper(ctx, doc, i, visTop, visBottom, s) {
  const top = pageTop(i);
  ctx.fillStyle = PAPER_COLORS[doc.paperColor] || '#fff';
  ctx.fillRect(0, top, PAGE_W, PAGE_H);
  const y0 = Math.max(top, visTop), y1 = Math.min(top + PAGE_H, visBottom);
  if (y1 <= y0) return;
  const lw = Math.max(0.7, 1 / s);
  const style = doc.paper || 'lined';
  if (style === 'lined') {
    ctx.fillStyle = 'rgba(96, 140, 205, 0.38)';
    const start = top + 120;
    for (let y = start + Math.max(0, Math.ceil((y0 - start) / LINE_GAP)) * LINE_GAP; y <= y1 && y < top + PAGE_H - 30; y += LINE_GAP) {
      ctx.fillRect(0, y - lw / 2, PAGE_W, lw);
    }
  } else if (style === 'grid') {
    ctx.fillStyle = 'rgba(96, 140, 205, 0.24)';
    for (let y = top + Math.ceil((y0 - top) / LINE_GAP) * LINE_GAP; y <= y1; y += LINE_GAP) ctx.fillRect(0, y - lw / 2, PAGE_W, lw);
    for (let x = LINE_GAP; x < PAGE_W; x += LINE_GAP) ctx.fillRect(x - lw / 2, y0, lw, y1 - y0);
  } else if (style === 'dotted') {
    ctx.fillStyle = 'rgba(110, 110, 125, 0.5)';
    const r = Math.max(1.4, 1.2 / s);
    for (let y = top + Math.ceil((y0 - top) / LINE_GAP) * LINE_GAP; y <= y1; y += LINE_GAP) {
      for (let x = LINE_GAP; x < PAGE_W; x += LINE_GAP) ctx.fillRect(x - r / 2, y - r / 2, r, r);
    }
  }
}

/**
 * Draw the visible part of the document.
 * v: {s, ox, oy, width, height, dpr, bg, fadeAfter, shadow}
 */
export function renderScene(ctx, doc, v) {
  ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = v.bg || '#e8e8ee';
  ctx.fillRect(0, 0, v.width, v.height);
  ctx.setTransform(v.dpr * v.s, 0, 0, v.dpr * v.s, v.dpr * v.ox, v.dpr * v.oy);
  const visTop = -v.oy / v.s, visBottom = (v.height - v.oy) / v.s;
  const visLeft = -v.ox / v.s, visRight = (v.width - v.ox) / v.s;
  for (let i = 0; i < doc.pages; i++) {
    const top = pageTop(i);
    if (top > visBottom || top + PAGE_H < visTop) continue;
    if (v.shadow !== false) {
      ctx.fillStyle = 'rgba(0,0,0,0.07)';
      ctx.fillRect(-1.5 / v.s * 2, top - 1 / v.s, PAGE_W + 3 / v.s * 2, PAGE_H + 4 / v.s);
    }
    drawPaper(ctx, doc, i, visTop, visBottom, v.s);
  }
  const fade = v.fadeAfter;
  for (const s of doc.strokes) {
    const b = getBounds(s);
    if (b.maxY < visTop || b.minY > visBottom || b.maxX < visLeft || b.minX > visRight) continue;
    drawStroke(ctx, s, fade != null && s.t > fade ? 0.16 : 1);
  }
}

/** Typed text for PDF / previews (on screen, text boxes are real HTML). */
export function drawTexts(ctx, texts) {
  for (const t of texts) {
    if (!t.text) continue;
    const size = t.size, lh = size * 1.3, pad = 4;
    ctx.font = `${size}px -apple-system, "SF Pro Text", system-ui, sans-serif`;
    ctx.fillStyle = t.color;
    ctx.textBaseline = 'top';
    const maxW = (t.w || Math.max(80, PAGE_W - t.x - 12)) - pad * 2 + 1;
    let y = t.y + pad + (lh - size) / 2;
    for (const para of t.text.split('\n')) {
      let line = '';
      for (const word of para.split(/(\s+)/)) {
        const test = line + word;
        if (line && ctx.measureText(test).width > maxW && word.trim()) {
          ctx.fillText(line, t.x + pad, y); y += lh; line = word.trimStart();
        } else line = test;
      }
      ctx.fillText(line, t.x + pad, y); y += lh;
    }
  }
}

/** Draw one page into a new canvas (used for PDF export and previews). */
export function renderPage(doc, i, widthPx, heightPx = Math.round(widthPx * PAGE_H / PAGE_W)) {
  const c = document.createElement('canvas');
  c.width = widthPx; c.height = heightPx;
  const ctx = c.getContext('2d');
  const s = widthPx / PAGE_W;
  renderScene(ctx, doc, { s, ox: 0, oy: -pageTop(i) * s, width: widthPx, height: heightPx, dpr: 1, bg: '#ffffff', shadow: false });
  ctx.setTransform(s, 0, 0, s, 0, -pageTop(i) * s);
  drawTexts(ctx, doc.texts.filter((t) => t.y < pageTop(i) + PAGE_H && t.y + (t.h || 40) > pageTop(i)));
  return c;
}

/** Lowest point that has writing or text. */
export function contentBottom(doc) {
  let bottom = 0;
  for (const s of doc.strokes) bottom = Math.max(bottom, getBounds(s).maxY);
  for (const t of doc.texts) if (t.text) bottom = Math.max(bottom, t.y + (t.h || t.size * 1.6));
  return bottom;
}

export function lastUsedPage(doc) {
  const b = contentBottom(doc);
  return Math.min(doc.pages - 1, Math.max(0, Math.floor(b / (PAGE_H + PAGE_GAP))));
}

// ---------- Hit testing / erasing ----------
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function hitStroke(s, x, y, r) {
  const p = s.pts, n = p.length / 3;
  const rr = r + (s.tool === 'highlighter' ? s.size / 2 : s.size * 0.55);
  if (n === 1) return Math.hypot(x - p[0], y - p[1]) <= rr;
  for (let i = 0; i < n - 1; i++) {
    if (segDist(x, y, p[i * 3], p[i * 3 + 1], p[i * 3 + 3], p[i * 3 + 4]) <= rr) return true;
  }
  return false;
}

/** Erase a circle out of a stroke. Returns the remaining pieces, or null if nothing was touched. */
export function splitStroke(s, x, y, r) {
  if (!hitStroke(s, x, y, r)) return null;
  const p = s.pts, n = p.length / 3;
  const step = Math.max(0.6, r / 3);
  const dense = [];
  for (let i = 0; i < n; i++) {
    const ax = p[i * 3], ay = p[i * 3 + 1], ap = p[i * 3 + 2];
    dense.push(ax, ay, ap);
    if (i < n - 1) {
      const bx = p[i * 3 + 3], by = p[i * 3 + 4], bp = p[i * 3 + 5];
      const d = Math.hypot(bx - ax, by - ay), k = Math.floor(d / step);
      for (let j = 1; j < k; j++) { const t = j / k; dense.push(ax + (bx - ax) * t, ay + (by - ay) * t, ap + (bp - ap) * t); }
    }
  }
  const w = s.tool === 'highlighter' ? s.size / 2 : s.size * 0.4;
  const parts = [];
  let run = [];
  let removedAny = false;
  for (let i = 0; i < dense.length; i += 3) {
    if (Math.hypot(dense[i] - x, dense[i + 1] - y) <= r + w) {
      removedAny = true;
      if (run.length >= 6) parts.push(run);
      run = [];
    } else run.push(dense[i], dense[i + 1], dense[i + 2]);
  }
  if (run.length >= 6) parts.push(run);
  if (!removedAny) return null;
  return parts.map((pts, k) => ({
    id: s.id + '-' + Date.now().toString(36) + k + Math.random().toString(36).slice(2, 5),
    tool: s.tool, color: s.color, size: s.size, t: s.t, pts: finalizeStroke({ pts }).pts,
  }));
}

export function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function stripStroke(s) {
  return { id: s.id, tool: s.tool, color: s.color, size: s.size, t: s.t, pts: s.pts };
}

export function stripText(t) {
  return { id: t.id, x: t.x, y: t.y, w: t.w, h: t.h, text: t.text, size: t.size, color: t.color, t: t.t };
}
