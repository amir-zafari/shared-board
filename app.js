(() => {
  'use strict';

  // ------------------------------------------------------------------
  // Shared drawing / coloring board over WebRTC (PeerJS).
  // Everyone who opens the same link (#room) lands in the same room.
  // The first one to arrive becomes the "host" (a peer with a well-known id),
  // everyone else connects to it. The host relays messages between guests.
  // Drawings are also saved in each browser (localStorage) so a refresh keeps them.
  // ------------------------------------------------------------------

  const W = 1600, H = 900;
  const PREFIX = 'sharedboard-v1-';
  const COLORS = ['#1f2937', '#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#a16207', '#ffffff'];
  const DEFAULT_PAGE = 'house';

  const ICE = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' },
      // public relay used only when a direct connection is impossible
      {
        urls: ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443', 'turn:openrelay.metered.ca:443?transport=tcp'],
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
    ],
  };

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const canvas = $('board');
  const ctx = canvas.getContext('2d');
  const artCtx = $('art').getContext('2d');
  const cursorsEl = $('cursors');
  const stage = $('stage');
  const view = $('view');

  const me = Math.random().toString(36).slice(2, 9);
  let seq = 0;
  let tool = 'pen';
  // every person gets their own pen: colour, thickness and name are local to them
  let color = COLORS[1 + Math.floor(Math.random() * (COLORS.length - 2))];
  let size = 8;
  let myName = '';
  try { myName = localStorage.getItem('sb-name') || ''; } catch (_) { /* ignore */ }
  if (!myName) myName = 'مهمان ' + (10 + Math.floor(Math.random() * 90));

  // ---------------------------- room ----------------------------
  function makeRoomCode() {
    const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
    let s = '';
    for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)];
    return s;
  }
  let room = decodeURIComponent(location.hash.slice(1)).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  if (!room) {
    room = makeRoomCode();
    history.replaceState(null, '', '#' + room);
  }

  // --------------------------- state ---------------------------
  const strokes = [];          // ordered list of all strokes (every page)
  const byId = new Map();
  let page = DEFAULT_PAGE;     // current coloring page ("blank" = empty board)
  // ids of strokes removed by undo/clear, so a late sync never brings them back
  const deleted = new Set();
  const deletedQ = [];
  function tombstone(id) {
    if (deleted.has(id)) return;
    deleted.add(id);
    deletedQ.push(id);
    if (deletedQ.length > 3000) deleted.delete(deletedQ.shift());
  }

  function plain(s) {
    const o = { id: s.id, owner: s.owner, color: s.color, size: s.size, erase: !!s.erase, fill: !!s.fill, pg: s.pg, ts: s.ts || 0, pts: s.pts };
    if (s.runs) o.runs = s.runs;
    return o;
  }

  // Every stroke carries a logical timestamp; all peers keep strokes sorted by (ts, id)
  // so everybody renders the same picture whatever order the messages arrived in.
  let maxTs = 0;
  function nextTs() { maxTs = Math.max(Date.now(), maxTs + 1); return maxTs; }
  const cmpStroke = (a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  // returns true when the stroke ended up last (so it can be drawn on top incrementally)
  function addStroke(s) {
    s.ts = s.ts || 0;
    if (s.ts > maxTs) maxTs = s.ts;
    let i = strokes.length;
    while (i > 0 && cmpStroke(strokes[i - 1], s) > 0) i--;
    strokes.splice(i, 0, s);
    byId.set(s.id, s);
    persist();
    return i === strokes.length - 1;
  }

  let redrawQueued = false;
  function scheduleRedraw() {
    if (redrawQueued) return;
    redrawQueued = true;
    requestAnimationFrame(() => { redrawQueued = false; redraw(); });
  }

  // ---------------------- save in this browser ----------------------
  const STORE = 'sb-room-' + room;
  let persistTimer = null;
  function persist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(saveNow, 1500);   // not too often: big drawings are slow to serialise on phones
  }
  // debug: ?nostore makes a tab behave like a separate device (no shared browser storage)
  const NO_STORE = /[?&]nostore\b/.test(location.search);
  function saveNow() {
    if (NO_STORE) return;
    try { localStorage.setItem(STORE, JSON.stringify({ page, strokes: strokes.map(plain), del: deletedQ.slice(-1000) })); } catch (_) { /* quota / private mode */ }
  }
  function restore() {
    if (NO_STORE) return;
    try {
      const d = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (!d) return;
      for (const id of d.del || []) tombstone(id);
      for (const s of d.strokes || []) if (!byId.has(s.id) && !deleted.has(s.id)) addStroke(plain(s));
      if (d.page && Pages.has(d.page)) page = d.page;
    } catch (_) { /* ignore */ }
  }
  window.addEventListener('pagehide', saveNow);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(); });

  // --------------------------- drawing ---------------------------
  function setupCtx(s) {
    ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = s.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }
  function drawDot(s, p) {
    ctx.save(); setupCtx(s);
    ctx.beginPath(); ctx.arc(p[0], p[1], s.size / 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function drawSeg(s, a, b) {
    ctx.save(); setupCtx(s);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    ctx.restore();
  }

  // ---- bucket fill: flood the region (bounded by the picture's lines) ----
  function hexToRgb(h) {
    const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
    const n = m ? parseInt(m[1], 16) : 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  // old method (only the picture's lines count as walls) - kept for strokes saved by older versions
  function computeFillLegacy(s) {
    const barrier = Pages.get(s.pg).barrier;
    let sx = clamp(s.pts[0][0], 0, W - 1), sy = clamp(s.pts[0][1], 0, H - 1);
    let found = false;
    search: for (let r = 0; r <= 4; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = sx + dx, y = sy + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          if (!barrier[y * W + x]) { sx = x; sy = y; found = true; break search; }
        }
      }
    }
    if (!found) return null;

    const region = new Uint8Array(W * H);
    const stack = [sx, sy];
    let minX = W, maxX = 0, minY = H, maxY = 0;
    while (stack.length) {
      const y = stack.pop(), x = stack.pop();
      const row = y * W;
      if (region[row + x] || barrier[row + x]) continue;
      let l = x; while (l > 0 && !barrier[row + l - 1] && !region[row + l - 1]) l--;
      let r = x; while (r < W - 1 && !barrier[row + r + 1] && !region[row + r + 1]) r++;
      for (let i = l; i <= r; i++) region[row + i] = 1;
      if (l < minX) minX = l; if (r > maxX) maxX = r;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (const ny of [y - 1, y + 1]) {
        if (ny < 0 || ny >= H) continue;
        const nrow = ny * W;
        let span = false;
        for (let i = l; i <= r; i++) {
          const free = !barrier[nrow + i] && !region[nrow + i];
          if (free && !span) { stack.push(i, ny); span = true; } else if (!free) span = false;
        }
      }
    }

    // grow the region by 2px so the colour tucks under the line (no white halo)
    const pad = 3;
    const bx = Math.max(0, minX - pad), by = Math.max(0, minY - pad);
    const bw = Math.min(W - 1, maxX + pad) - bx + 1, bh = Math.min(H - 1, maxY + pad) - by + 1;
    const a = new Uint8Array(bw * bh), b = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) a[y * bw + x] = region[(y + by) * W + x + bx];
    }
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        let v = 0;
        for (let k = -2; k <= 2 && !v; k++) { const xx = x + k; if (xx >= 0 && xx < bw && a[y * bw + xx]) v = 1; }
        b[y * bw + x] = v;
      }
    }
    const tmp = document.createElement('canvas');
    tmp.width = bw; tmp.height = bh;
    const tctx = tmp.getContext('2d');
    const img = tctx.createImageData(bw, bh);
    const [cr, cg, cb] = hexToRgb(s.color);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        let v = 0;
        for (let k = -2; k <= 2 && !v; k++) { const yy = y + k; if (yy >= 0 && yy < bh && b[yy * bw + x]) v = 1; }
        if (v) { const i = (y * bw + x) * 4; img.data[i] = cr; img.data[i + 1] = cg; img.data[i + 2] = cb; img.data[i + 3] = 255; }
      }
    }
    tctx.putImageData(img, 0, 0);
    return { x: bx, y: by, canvas: tmp };
  }
  // ---- paint-bucket: the region is every connected pixel that looks like the clicked one.
  // Walls = the coloring page's lines AND anything drawn with the pen that has a different colour.
  // The result is sent to the others as run-lengths, so every peer paints exactly the same pixels.
  function computeRegion(px, py, pg) {
    const barrier = Pages.get(pg).barrier;
    const d = ctx.getImageData(0, 0, W, H).data;
    let sx = clamp(px, 0, W - 1), sy = clamp(py, 0, H - 1);
    let found = false;
    search: for (let r = 0; r <= 4; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = sx + dx, y = sy + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          if (!barrier[y * W + x]) { sx = x; sy = y; found = true; break search; }
        }
      }
    }
    if (!found) return null;

    // colour of a pixel as seen on the white page
    const si = (sy * W + sx) * 4, sa = d[si + 3], sk = 255 - sa;
    const br = (d[si] * sa + 255 * sk) / 255, bg = (d[si + 1] * sa + 255 * sk) / 255, bb = (d[si + 2] * sa + 255 * sk) / 255;
    const TOL = 60;
    const similar = (j) => {
      const i = j * 4, a = d[i + 3];
      let r, g, b;
      if (a === 255) { r = d[i]; g = d[i + 1]; b = d[i + 2]; }
      else if (a === 0) { r = 255; g = 255; b = 255; }
      else { const k = 255 - a; r = (d[i] * a + 255 * k) / 255; g = (d[i + 1] * a + 255 * k) / 255; b = (d[i + 2] * a + 255 * k) / 255; }
      return Math.abs(r - br) <= TOL && Math.abs(g - bg) <= TOL && Math.abs(b - bb) <= TOL;
    };

    const region = new Uint8Array(W * H);
    const free = (j) => !barrier[j] && !region[j] && similar(j);
    const stack = [sx, sy];
    let minX = W, maxX = 0, minY = H, maxY = 0;
    while (stack.length) {
      const y = stack.pop(), x = stack.pop();
      const row = y * W;
      if (!free(row + x)) continue;
      let l = x; while (l > 0 && free(row + l - 1)) l--;
      let r = x; while (r < W - 1 && free(row + r + 1)) r++;
      for (let i = l; i <= r; i++) region[row + i] = 1;
      if (l < minX) minX = l; if (r > maxX) maxX = r;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (const ny of [y - 1, y + 1]) {
        if (ny < 0 || ny >= H) continue;
        const nrow = ny * W;
        let span = false;
        for (let i = l; i <= r; i++) {
          const f = free(nrow + i);
          if (f && !span) { stack.push(i, ny); span = true; } else if (!f) span = false;
        }
      }
    }

    // run-length encode: [firstRow, rowCount, (runsInRow, x0, len, x0, len...) per row]
    const runs = [minY, maxY - minY + 1];
    for (let y = minY; y <= maxY; y++) {
      const row = y * W, rr = [];
      let x = minX;
      while (x <= maxX) {
        if (region[row + x]) {
          let e = x; while (e < maxX && region[row + e + 1]) e++;
          rr.push(x, e - x + 1); x = e + 1;
        } else x++;
      }
      runs.push(rr.length / 2);
      for (let k = 0; k < rr.length; k++) runs.push(rr[k]);
    }
    return runs;
  }

  function fillFromRuns(s) {
    const runs = s.runs, y0 = runs[0], rows = runs[1];
    let minX = W, maxX = 0, p = 2;
    for (let r = 0; r < rows; r++) {
      const n = runs[p++];
      for (let k = 0; k < n; k++) {
        const x = runs[p++], len = runs[p++];
        if (x < minX) minX = x;
        if (x + len - 1 > maxX) maxX = x + len - 1;
      }
    }
    if (minX > maxX) return null;
    const pad = 2;
    const bx = Math.max(0, minX - pad), by = Math.max(0, y0 - pad);
    const bw = Math.min(W - 1, maxX + pad) - bx + 1, bh = Math.min(H - 1, y0 + rows - 1 + pad) - by + 1;
    const a = new Uint8Array(bw * bh);
    p = 2;
    for (let r = 0; r < rows; r++) {
      const base = (y0 + r - by) * bw - bx, n = runs[p++];
      for (let k = 0; k < n; k++) {
        const x = runs[p++], len = runs[p++];
        for (let i = 0; i < len; i++) a[base + x + i] = 1;
      }
    }
    // grow by 1px so the colour reaches the anti-aliased edge of the wall
    const b = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const j = y * bw + x;
        if (a[j] || (x > 0 && a[j - 1]) || (x < bw - 1 && a[j + 1])) b[j] = 1;
      }
    }
    const tmp = document.createElement('canvas');
    tmp.width = bw; tmp.height = bh;
    const tctx = tmp.getContext('2d');
    const img = tctx.createImageData(bw, bh);
    const [cr, cg, cb] = hexToRgb(s.color);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const j = y * bw + x;
        if (b[j] || (y > 0 && b[j - bw]) || (y < bh - 1 && b[j + bw])) {
          const i = j * 4;
          img.data[i] = cr; img.data[i + 1] = cg; img.data[i + 2] = cb; img.data[i + 3] = 255;
        }
      }
    }
    tctx.putImageData(img, 0, 0);
    return { x: bx, y: by, canvas: tmp };
  }

  function drawFill(s) {
    if (!s._fill) s._fill = (s.runs ? fillFromRuns(s) : computeFillLegacy(s)) || { x: 0, y: 0, canvas: null };
    if (!s._fill.canvas) return false;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(s._fill.canvas, s._fill.x, s._fill.y);
    ctx.restore();
    return true;
  }

  function redraw() {
    ctx.clearRect(0, 0, W, H);
    for (const s of strokes) {
      if (s.pg !== page) continue;
      if (s.fill) { drawFill(s); continue; }
      if (s.pts.length === 1) { drawDot(s, s.pts[0]); continue; }
      ctx.save();
      setupCtx(s);
      ctx.beginPath();
      ctx.moveTo(s.pts[0][0], s.pts[0][1]);
      for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0], s.pts[i][1]);
      ctx.stroke();
      ctx.restore();
    }
  }

  function paintArt() {
    artCtx.clearRect(0, 0, W, H);
    const art = Pages.get(page);
    if (art.canvas) artCtx.drawImage(art.canvas, 0, 0);
  }

  function setPage(id, broadcast) {
    if (!Pages.has(id)) id = 'blank';
    page = id;
    paintArt();
    redraw();
    markPages();
    persist();
    if (broadcast) send({ t: 'page', id });
  }

  // merge strokes we do not have yet (or have only partly); returns true if anything changed
  function mergeStrokes(list) {
    let changed = false;
    for (const s of list || []) {
      if (deleted.has(s.id)) continue;
      const mine = byId.get(s.id);
      if (!mine) { addStroke(plain(s)); changed = true; }
      else if (s.pts && s.pts.length > mine.pts.length) {
        // some of its points were lost on the way: take the complete version
        mine.pts = s.pts;
        changed = true;
      }
    }
    if (changed) { redraw(); persist(); }
    return changed;
  }

  // compact list of what I have: "id,points;id,points;..."
  function digest() { return strokes.map((s) => s.id + ',' + s.pts.length).join(';'); }
  function parseDigest(d) {
    const m = new Map();
    if (typeof d === 'string' && d) {
      for (const part of d.split(';')) {
        const i = part.lastIndexOf(',');
        if (i > 0) m.set(part.slice(0, i), +part.slice(i + 1));
      }
    }
    return m;
  }
  function digestHash() {
    const d = digest();
    let h = 2166136261;
    for (let i = 0; i < d.length; i++) { h ^= d.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36) + ':' + strokes.length;
  }
  function applyDeleted(list) {
    for (const id of list || []) {
      if (byId.has(id)) removeStroke(id);
      else tombstone(id);
    }
  }

  // ------------------------- view (zoom / pan) -------------------------
  const zoom = { s: 1, x: 0, y: 0 };
  function applyZoom() {
    const sw = stage.clientWidth, sh = stage.clientHeight;
    zoom.s = clamp(zoom.s, 1, 6);
    zoom.x = clamp(zoom.x, sw * (1 - zoom.s), 0);
    zoom.y = clamp(zoom.y, sh * (1 - zoom.s), 0);
    view.style.transform = `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})`;
    view.style.setProperty('--inv', String(1 / zoom.s));
  }
  function zoomAt(cx, cy, ns) {
    ns = clamp(ns, 1, 6);
    const vx = (cx - zoom.x) / zoom.s, vy = (cy - zoom.y) / zoom.s;
    zoom.s = ns; zoom.x = cx - vx * ns; zoom.y = cy - vy * ns;
    applyZoom();
  }
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, zoom.s * Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });
  $('zoomIn').addEventListener('click', () => zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, zoom.s * 1.5));
  $('zoomOut').addEventListener('click', () => zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, zoom.s / 1.5));
  $('zoomReset').addEventListener('click', () => { zoom.s = 1; zoom.x = 0; zoom.y = 0; applyZoom(); });

  // keep the board as big as possible in the space between header and toolbar
  function fit() {
    const wrap = $('stageWrap');
    const cs = getComputedStyle(wrap);
    const h = wrap.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    document.documentElement.style.setProperty('--avail-h', Math.max(120, h) + 'px');
    applyZoom();
  }
  if (window.ResizeObserver) new ResizeObserver(fit).observe($('stageWrap'));
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', () => setTimeout(fit, 150));

  // ------------------------- local drawing -------------------------
  let cur = null;          // stroke currently being drawn by me
  let pending = [];        // points not yet sent
  let flushTimer = null;
  let lastCursorSent = 0;
  let fillPending = null;
  const touches = new Map();
  let gesture = null;
  let mousePan = null;
  let spaceDown = false;

  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return [
      clamp(Math.round(((e.clientX - r.left) * W) / r.width), 0, W),
      clamp(Math.round(((e.clientY - r.top) * H) / r.height), 0, H),
    ];
  }

  function flush() {
    flushTimer = null;
    if (cur && pending.length) {
      send({ t: 'pts', id: cur.id, pts: pending });
      pending = [];
    }
  }

  let isDown = false;       // my pen/finger is pressed right now
  let lastPos = [W / 2, H / 2];
  function sendCursor(p, hide, force) {
    const now = performance.now();
    if (p) lastPos = p;
    // while a pen stroke is being drawn the others follow it from the points themselves
    if (!hide && !force && cur) return;
    if (!hide && !force && now - lastCursorSent < 40) return;
    lastCursorSent = now;
    const q = p || lastPos;
    send({ t: 'cur', o: me, n: myName, x: q[0] / W, y: q[1] / H, c: color, tl: tool, sz: size, dn: isDown, hide: !!hide });
  }

  function cancelCurrent() {
    isDown = false;
    fillPending = null;
    if (cur) {
      const id = cur.id;
      cur = null; pending = [];
      removeStroke(id);
      send({ t: 'undo', id });
    }
  }

  function gestureState() {
    const pts = [...touches.values()].slice(0, 2);
    const r = stage.getBoundingClientRect();
    return {
      cx: (pts[0][0] + pts[1][0]) / 2 - r.left,
      cy: (pts[0][1] + pts[1][1]) / 2 - r.top,
      d: Math.max(1, Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1])),
    };
  }

  function doFill(p) {
    const s = { id: me + '-' + (++seq), owner: me, color, size: 0, erase: false, fill: true, pg: page, ts: nextTs(), pts: [p] };
    s.runs = computeRegion(p[0], p[1], page);
    s._fill = s.runs ? fillFromRuns(s) : null;
    if (!s._fill) { toast('اینجا خط است؛ داخل یکی از قسمت‌ها بزن'); return; }
    addStroke(s);
    drawFill(s);
    send({ t: 'begin', s: plain(s) });
  }

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, [e.clientX, e.clientY]);
      canvas.setPointerCapture(e.pointerId);
      if (touches.size === 2) { cancelCurrent(); gesture = gestureState(); return; }
      if (touches.size > 2) return;
    } else if (e.button === 1 || e.button === 2 || spaceDown) {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      mousePan = { x: e.clientX, y: e.clientY, tx: zoom.x, ty: zoom.y };
      return;
    } else if (e.button !== 0) {
      return;
    }
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const p = pos(e);
    isDown = true;
    sendCursor(p, false, true);
    renderPeople();
    if (tool === 'fill') { fillPending = { p, x: e.clientX, y: e.clientY }; return; }
    cur = { id: me + '-' + (++seq), owner: me, color, size, erase: tool === 'eraser', fill: false, pg: page, ts: nextTs(), pts: [p] };
    addStroke(cur);
    drawDot(cur, p);
    send({ t: 'begin', s: plain(cur) });
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      if (touches.has(e.pointerId)) touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (gesture && touches.size >= 2) {
        const g = gestureState();
        const ns = clamp(zoom.s * (g.d / gesture.d), 1, 6);
        const vx = (gesture.cx - zoom.x) / zoom.s, vy = (gesture.cy - zoom.y) / zoom.s;
        zoom.s = ns; zoom.x = g.cx - vx * ns; zoom.y = g.cy - vy * ns;
        applyZoom();
        gesture = g;
        return;
      }
      if (touches.size > 1) return;
    }
    if (mousePan) {
      zoom.x = mousePan.tx + (e.clientX - mousePan.x);
      zoom.y = mousePan.ty + (e.clientY - mousePan.y);
      applyZoom();
      return;
    }
    const p = pos(e);
    sendCursor(p, false);
    if (fillPending) {
      if (Math.hypot(e.clientX - fillPending.x, e.clientY - fillPending.y) > 12) fillPending = null;
      return;
    }
    if (!cur) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of events.length ? events : [e]) {
      const q = pos(ev);
      const last = cur.pts[cur.pts.length - 1];
      if (q[0] === last[0] && q[1] === last[1]) continue;
      drawSeg(cur, last, q);
      cur.pts.push(q);
      pending.push(q);
    }
    // over the relay send fewer, bigger batches (each message costs a round trip on mobile)
    if (!flushTimer) flushTimer = setTimeout(flush, relayNeeded() ? 70 : 30);
  });

  function onUp(e) {
    if (e.pointerType === 'touch') {
      touches.delete(e.pointerId);
      if (touches.size < 2) gesture = null;
      if (touches.size > 0) return;
    }
    if (mousePan) { mousePan = null; return; }
    if (isDown) {
      isDown = false;
      sendCursor(null, e.pointerType === 'touch', true); // a lifted finger leaves a dimmed cursor
      renderPeople();
    }
    if (fillPending && e.type === 'pointerup') {
      const p = fillPending.p;
      fillPending = null;
      doFill(p);
      return;
    }
    fillPending = null;
    if (cur) { flush(); cur = null; persist(); }
  }
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') sendCursor(null, true); });

  // ----------------------------- actions -----------------------------
  function undo() {
    for (let i = strokes.length - 1; i >= 0; i--) {
      if (strokes[i].owner === me && strokes[i].pg === page) {
        const s = strokes[i];
        removeStroke(s.id);
        send({ t: 'undo', id: s.id });
        return;
      }
    }
  }

  function removeStroke(id) {
    tombstone(id);
    const i = strokes.findIndex((s) => s.id === id);
    if (i < 0) return;
    const pg = strokes[i].pg;
    strokes.splice(i, 1);
    byId.delete(id);
    if (pg === page) redraw();
    persist();
  }

  function clearPage(pg) {
    for (let i = strokes.length - 1; i >= 0; i--) {
      if (strokes[i].pg === pg) { tombstone(strokes[i].id); byId.delete(strokes[i].id); strokes.splice(i, 1); }
    }
    if (pg === page) redraw();
    persist();
  }

  function save() {
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const c = out.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, W, H);
    c.drawImage(canvas, 0, 0);
    c.drawImage($('art'), 0, 0);
    out.toBlob((blob) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'drawing-' + room + '.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, 'image/png');
  }

  // -------------------------- remote cursors --------------------------
  const TOOL_NAMES = { pen: 'قلم', fill: 'سطل رنگ', eraser: 'پاک‌کن' };
  // owner -> { name, color, tool, down, pos:[x,y] (0..1), t (last heard), moved, hide, el, label }
  const people = new Map();

  function touchPerson(o, d) {
    let p = people.get(o);
    if (!p) {
      p = { name: 'همکار', color: '#6366f1', tool: 'pen', down: false, pos: null, t: 0, moved: 0, hide: false, el: null, label: null };
      people.set(o, p);
    }
    p.t = performance.now();
    if (d.n) p.name = d.n;
    if (d.c) p.color = d.c;
    if (d.tl) p.tool = d.tl;
    return p;
  }

  function paintCursor(p) {
    if (!p.el) return;
    p.label.textContent = p.name + ' · ' + (TOOL_NAMES[p.tool] || '');
    p.el.style.setProperty('--c', p.color);
    p.el.classList.toggle('down', !!p.down);
    p.el.classList.toggle('eraser', p.tool === 'eraser');
  }

  function showCursor(msg) {
    const p = touchPerson(msg.o, msg);
    p.down = !!msg.dn;
    p.hide = !!msg.hide;
    p.moved = performance.now();
    p.pos = [msg.x, msg.y];
    if (!p.el) {
      const el = document.createElement('div');
      el.className = 'cursor';
      el.innerHTML = '<i></i><b></b>';
      cursorsEl.appendChild(el);
      p.el = el;
      p.label = el.querySelector('b');
    }
    p.el.style.left = (msg.x * 100) + '%';
    p.el.style.top = (msg.y * 100) + '%';
    p.el.classList.toggle('idle', p.hide);
    paintCursor(p);
    renderPeople();
  }

  // move someone's cursor along the stroke they are drawing (no separate cursor messages needed)
  function followStroke(o, q) {
    const p = people.get(o);
    if (!p || !p.el || !q) return;
    p.pos = [q[0] / W, q[1] / H];
    p.moved = performance.now();
    p.el.style.left = (p.pos[0] * 100) + '%';
    p.el.style.top = (p.pos[1] * 100) + '%';
  }

  function onPresence(msg) {
    paintCursor(touchPerson(msg.o, msg));
    renderPeople();
  }

  // an expanding ring where somebody just filled a region
  function ripple(x, y, c) {
    const r = document.createElement('div');
    r.className = 'ripple';
    r.style.left = (x / W * 100) + '%';
    r.style.top = (y / H * 100) + '%';
    r.style.setProperty('--c', c);
    cursorsEl.appendChild(r);
    setTimeout(() => r.remove(), 1300);
  }

  let peopleSig = '';
  function renderPeople() {
    refreshStatus();
    const list =[['me', { name: myName, color, tool, down: isDown, me: true }]];
    for (const [o, p] of people) list.push([o, p]);
    const lagText = (p) => (p.lag ? ' · تأخیر ' + (p.lag < 1000 ? Math.round(p.lag / 10) * 10 + 'ms' : (p.lag / 1000).toFixed(1) + 's') : '');
    const sig = list.map(([o, p]) => o + p.name + p.color + p.tool + (p.down ? 1 : 0) + lagText(p)).join('|');
    if (sig === peopleSig) return;
    peopleSig = sig;
    const host = $('people');
    host.textContent = '';
    for (const [o, p] of list) {
      const chip = document.createElement(p.me ? 'span' : 'button');
      chip.className = 'chip' + (p.down ? ' down' : '');
      chip.style.setProperty('--c', p.color);
      if (!p.me) {
        chip.type = 'button';
        chip.title = 'برو به جایی که ' + p.name + ' کار می‌کند';
        chip.addEventListener('click', () => focusOn(o));
      }
      const dot = document.createElement('i');
      const nm = document.createElement('b');
      nm.textContent = p.me ? p.name + ' (تو)' : p.name;
      const tl = document.createElement('small');
      tl.textContent = (p.down ? (p.tool === 'fill' ? 'رنگ می‌زند…' : p.tool === 'eraser' ? 'پاک می‌کند…' : 'می‌کشد…') : (TOOL_NAMES[p.tool] || '')) + lagText(p);
      chip.append(dot, nm, tl);
      host.appendChild(chip);
    }
  }

  // move my view to where somebody else is working
  function focusOn(o) {
    const p = people.get(o);
    if (!p || !p.pos) { toast('هنوز نشانگرش را ندیده‌ام'); return; }
    const sw = stage.clientWidth, sh = stage.clientHeight;
    zoom.s = Math.max(zoom.s, 2.5);
    zoom.x = sw / 2 - p.pos[0] * sw * zoom.s;
    zoom.y = sh / 2 - p.pos[1] * sh * zoom.s;
    applyZoom();
  }

  function sendPresence() { send({ t: 'pres', o: me, n: myName, c: color, tl: tool }); }
  setInterval(sendPresence, 4000);

  setInterval(() => {
    const now = performance.now();
    for (const [o, p] of people) {
      if (now - p.t > 12000) { if (p.el) p.el.remove(); people.delete(o); continue; }
      if (p.el) p.el.classList.toggle('idle', p.hide || now - p.moved > 6000);
    }
    renderPeople();
  }, 2000);

  // ----------------------------- network -----------------------------
  // Two transports run side by side; every message carries an id and is applied only once:
  //  1) WebRTC through PeerJS: direct and fast, but often blocked on mobile data / strict NATs.
  //  2) A relay over MQTT-over-WebSocket (free public brokers): works almost everywhere.
  // Add ?relay to the address (before the #) to test with the relay only.
  const RELAY_ONLY = /[?&]relay\b/.test(location.search);
  let peer = null;
  let peerOpen = false;
  let isHost = false;
  let hostConn = null;               // guest -> host connection
  const guests = new Set();          // host: open guest connections
  let restartTimer = null;
  let failures = 0;                  // consecutive failed attempts to reach the host
  const bootAt = performance.now();

  let mseq = 0;
  const seen = new Set();
  const seenQ = [];
  function markSeen(m) {
    seen.add(m);
    seenQ.push(m);
    if (seenQ.length > 5000) seen.delete(seenQ.shift());
  }

  function setStatus(state, text) {
    $('status').dataset.state = state;
    $('statusText').textContent = text;
  }

  function refreshStatus() {
    const n = 1 + people.size;
    if (n > 1) { setStatus('online', n + ' نفر متصل'); return; }
    if (mqUp || (peerOpen && (isHost || (hostConn && hostConn.open)))) {
      setStatus('waiting', 'منتظر نفر دوم — لینک را برایش بفرست');
    }
  }

  // status coming from the WebRTC side only matters when nothing else is working
  function netStatus(state, text) {
    if (people.size || mqUp) { refreshStatus(); return; }
    setStatus(state, text);
  }

  // explain what is wrong when we stay disconnected for a while
  setInterval(() => {
    if (people.size || mqUp || (peerOpen && isHost)) return;
    if (performance.now() - bootAt < 12000) return;
    if (!peerOpen) setStatus('offline', 'به هیچ سرور اتصالی دسترسی نیست — برای تست اتصال اینجا بزن');
    else setStatus('connecting', 'اتصال مستقیم برقرار نمی‌شود و رله هم در دسترس نیست — برای تست اینجا بزن');
  }, 3000);

  function send(msg) {
    msg.f = me;
    msg.m = me + ':' + (++mseq);
    if (isHost) {
      for (const c of guests) if (c.open) c.send(msg);
    } else if (hostConn && hostConn.open) {
      hostConn.send(msg);
    }
    relayPublish(msg);
  }

  function broadcastCount() { refreshStatus(); }

  // via = 'rtc' (WebRTC) or the relay object the message came through
  function handle(msg, from, via) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.f === me) {                               // my own message coming back from the relay
      if (msg.t === 'ping' && via && via !== 'rtc') {
        const d = performance.now() - msg.k;
        via.rtt = via.rtt ? via.rtt * 0.7 + d * 0.3 : d;
      }
      return;
    }
    notePath(msg.f, via);
    if (msg.to && msg.to !== me) {                    // addressed to somebody else
      if (isHost && from) for (const c of guests) if (c !== from && c.open) c.send(msg);
      return;
    }
    if (msg.m) { if (seen.has(msg.m)) return; markSeen(msg.m); }
    switch (msg.t) {
      case 'begin': {
        if (!byId.has(msg.s.id) && !deleted.has(msg.s.id)) {
          const s = plain(msg.s);
          const onTop = addStroke(s);
          if (s.pg === page) {
            if (s.fill && drawFill(s)) ripple(s.pts[0][0], s.pts[0][1], s.color);
            if (!onTop) scheduleRedraw();           // arrived "in the past": re-render in the agreed order
            else if (!s.fill) drawDot(s, s.pts[0]);
          }
        }
        break;
      }
      case 'pts': {
        const s = byId.get(msg.id);
        if (!s) { if (msg.m) seen.delete(msg.m); break; } // its stroke has not arrived yet: accept a later copy
        const onTop = strokes[strokes.length - 1] === s;
        for (const q of msg.pts) {
          if (s.pg === page && onTop) drawSeg(s, s.pts[s.pts.length - 1], q);
          s.pts.push(q);
        }
        followStroke(s.owner, s.pts[s.pts.length - 1]);
        if (s.pg === page && !onTop) scheduleRedraw();
        persist();
        break;
      }
      case 'undo': removeStroke(msg.id); break;
      case 'clear': clearPage(msg.pg || 'blank'); break;
      case 'page': if (msg.id !== page) setPage(msg.id, false); break;
      case 'cur': showCursor(msg); break;
      case 'pres': onPresence(msg); break;
      case 'sync':
        applyDeleted(msg.del);
        mergeStrokes(msg.strokes);
        if (msg.page && msg.page !== page) setPage(msg.page, false);
        break;
      case 'who':
        // somebody (re)connected through the relay and told us what they have:
        // send only what they are missing, and tell them what we have
        applyDeleted(msg.del);
        sendMissing(msg.f, parseDigest(msg.have), true);
        send({ t: 'have', to: msg.f, have: digest(), del: deletedQ.slice(-500) });
        return;
      case 'have':
        applyDeleted(msg.del);
        sendMissing(msg.f, parseDigest(msg.have), false);
        return;
      case 'sum': {
        // periodic check: if our pictures differ, exchange the missing pieces
        if (msg.h !== digestHash()) {
          const last = lastReconcile.get(msg.f) || 0;
          if (performance.now() - last > 10000) {
            lastReconcile.set(msg.f, performance.now());
            send({ t: 'have', to: msg.f, have: digest(), del: deletedQ.slice(-500) });
          }
        }
        return;
      }
      case 'pp': send({ t: 'pr', to: msg.f, k: msg.k }); return;          // latency probe
      case 'pr': {
        const p = people.get(msg.f);
        if (p) { const d = performance.now() - msg.k; p.lag = p.lag ? p.lag * 0.6 + d * 0.4 : d; renderPeople(); }
        return;
      }
      case 'hello': {
        // a guest (re)joined over WebRTC and tells us what it has drawn so far
        if (isHost) {
          mergeStrokes(msg.strokes);
          const all = strokes.map(plain);
          for (const c of guests) if (c.open) c.send({ t: 'sync', strokes: all, page });
        }
        return;
      }
      default: return;
    }
    // host relays everything a guest sends to the other guests
    if (isHost && from && msg.t !== 'sync') {
      for (const c of guests) if (c !== from && c.open) c.send(msg);
    }
  }

  // ------------------------- relay (MQTT over WebSocket) -------------------------
  // Several free public brokers. We connect to every one we can reach and publish on all of
  // them, so two devices only need ONE broker in common (duplicates are dropped by message id).
  // The shiftr.io one listens on port 443, which mobile networks rarely block.
  const BROKERS = [
    { url: 'wss://public.cloud.shiftr.io', opts: { username: 'public', password: 'public' } },
    { url: 'wss://broker.emqx.io:8084/mqtt' },
    { url: 'wss://broker.hivemq.com:8884/mqtt' },
    { url: 'wss://broker-cn.emqx.io:8084/mqtt' },
  ];
  const TOPIC = 'sharedboard/v1/' + room;
  // debug: ?brokers=0,2 uses only those brokers (to simulate a network that blocks the others)
  const ONLY_BROKERS = ((location.search.match(/[?&]brokers=([\d,]+)/) || [])[1] || '').split(',').filter(Boolean).map(Number);
  const relays = BROKERS
    .filter((b, i) => !ONLY_BROKERS.length || ONLY_BROKERS.includes(i))
    .map((b) => ({ b, c: null, up: false, tries: 0, timer: null }));
  let mqUp = false;
  let lastRelayCur = 0;
  let lastRelayDn = false;

  function updateMqUp() {
    mqUp = relays.some((r) => r.up);
    refreshStatus();
  }

  function pub(r, msg) {
    if (!r.up || !r.c) return;
    try { r.c.publish(TOPIC, typeof msg === 'string' ? msg : JSON.stringify(msg), { qos: 0 }); } catch (_) { /* ignore */ }
    r.sent = (r.sent || 0) + 1;
  }
  // for troubleshooting from the browser console: __sbRelays()
  window.__sbRelays = () => relays.map((r) => ({ url: r.b.url, up: r.up, rtt: Math.round(r.rtt || 0), sent: r.sent || 0 }));
  // debug: simulate a mobile connection dropping for a few seconds
  window.__sbDropRelay = (ms = 5000) => relays.forEach((r) => {
    if (!r.c) return;
    const c = r.c;
    r.c = null; r.up = false;
    try { c.end(true); } catch (_) { /* ignore */ }
    updateMqUp();
    clearTimeout(r.timer);
    r.timer = setTimeout(() => connectRelay(r), ms);
  });

  // ---- smart routing: for every person, remember how their messages reach us ----
  // paths: sender id -> { rtc: last time seen over WebRTC, relays: Map(relay -> last time seen) }
  const paths = new Map();
  function notePath(f, via) {
    if (!f || !via) return;
    let p = paths.get(f);
    if (!p) { p = { rtc: 0, relays: new Map() }; paths.set(f, p); }
    if (via === 'rtc') p.rtc = performance.now();
    else p.relays.set(via, performance.now());
  }

  // which brokers to publish drawing data on: for each person who is NOT reachable over
  // WebRTC, the fastest broker on which we recently heard them. Nobody known -> all brokers.
  function relayTargets(to) {
    const up = relays.filter((r) => r.up);
    if (!to && !people.size) return up;
    const now = performance.now();
    const set = new Set();
    for (const id of (to ? [to] : people.keys())) {
      const p = paths.get(id);
      if (p && now - p.rtc < 8000) continue;            // direct link works for this person
      let best = null;
      if (p) {
        for (const [r, t] of p.relays) {
          if (r.up && now - t < 12000 && (!best || (r.rtt || 9e9) < (best.rtt || 9e9))) best = r;
        }
      }
      if (!best) return up;                              // not sure how to reach them: use all
      set.add(best);
    }
    return [...set];
  }

  // does anybody depend on the (slower) relay right now?
  function relayNeeded() {
    if (!mqUp || !people.size) return false;
    const now = performance.now();
    for (const id of people.keys()) {
      const p = paths.get(id);
      if (!p || now - p.rtc >= 8000) return true;
    }
    return false;
  }

  function relayPublish(msg) {
    if (!mqUp) return;
    // presence goes everywhere so people on any broker can find us
    const targets = (msg.t === 'pres' || msg.t === 'who') ? relays.filter((r) => r.up) : relayTargets(msg.to);
    if (!targets.length) return;
    if (msg.t === 'cur') {
      const now = performance.now();
      if (!msg.hide && msg.dn === lastRelayDn && now - lastRelayCur < 150) return;
      lastRelayCur = now;
      lastRelayDn = msg.dn;
    }
    const s = JSON.stringify(msg);
    for (const r of targets) pub(r, s);
  }

  // measure each broker's round trip with a tiny message we receive back ourselves
  setInterval(() => {
    for (const r of relays) if (r.up) pub(r, { t: 'ping', f: me, k: performance.now() });
  }, 5000);

  // send a person only the strokes they lack (or have only partly), in small chunks so live
  // drawing messages are not stuck behind one huge message on a slow connection
  const lastReconcile = new Map();
  function sendMissing(to, theirs, withPage) {
    const list = strokes.filter((s) => !theirs.has(s.id) || theirs.get(s.id) < s.pts.length).map(plain);
    if (!list.length && !withPage) return;
    let chunk = [], size = 0;
    const out = (last) => {
      const msg = { t: 'sync', to, strokes: chunk };
      if (withPage && last) msg.page = page;
      send(msg);
      chunk = []; size = 0;
    };
    for (const st of list) {
      const len = JSON.stringify(st).length;
      if (size + len > 30000 && chunk.length) out(false);
      chunk.push(st);
      size += len;
    }
    out(true);
  }

  // every 15s: a tiny fingerprint of my picture, so lost messages get repaired automatically
  setInterval(() => { if (people.size) send({ t: 'sum', h: digestHash() }); }, 15000);
  // every 5s: measure the real delay to each person (shown next to their name)
  setInterval(() => { if (people.size) send({ t: 'pp', k: performance.now() }); }, 5000);

  function retryRelay(r) {
    r.tries++;
    clearTimeout(r.timer);
    r.timer = setTimeout(() => connectRelay(r), Math.min(30000, 2000 * r.tries));
  }

  function connectRelay(r) {
    if (typeof mqtt === 'undefined') return;
    clearTimeout(r.timer);
    let c;
    try {
      c = mqtt.connect(r.b.url, Object.assign({
        clientId: 'sb_' + me + '_' + Math.random().toString(16).slice(2, 8),
        reconnectPeriod: 0,
        connectTimeout: 25000,         // some mobile networks need ~10s just to open the connection
        keepalive: 30,
        clean: true,
      }, r.b.opts || {}));
    } catch (_) {
      retryRelay(r);
      return;
    }
    r.c = c;
    c.on('connect', () => {
      if (r.c !== c) return;
      r.up = true;
      r.tries = 0;
      c.subscribe(TOPIC, { qos: 0 });
      // say hello with a compact list of what I have; others answer with only what I lack
      pub(r, { t: 'who', f: me, m: me + ':' + (++mseq), have: digest(), del: deletedQ.slice(-500) });
      updateMqUp();
      sendPresence();
    });
    c.on('message', (topic, payload) => {
      let msg;
      try { msg = JSON.parse(payload.toString()); } catch (_) { return; }
      handle(msg, null, r);
    });
    const down = () => {
      if (r.c !== c) return;
      r.c = null;
      r.up = false;
      try { c.end(true); } catch (_) { /* ignore */ }
      updateMqUp();
      retryRelay(r);
    };
    c.on('close', down);
    c.on('error', down);
    c.on('offline', down);
  }

  function startRelay() { relays.forEach(connectRelay); }

  // ------------------------------ WebRTC ------------------------------
  function teardown() {
    clearTimeout(restartTimer);
    restartTimer = null;
    if (peer) { try { peer.destroy(); } catch (_) { /* ignore */ } }
    peer = null;
    peerOpen = false;
    hostConn = null;
    guests.clear();
    isHost = false;
  }

  function restart(delay) {
    teardown();
    netStatus('connecting', failures > 1 ? 'دوباره تلاش می‌کنم برای وصل شدن…' : 'در حال اتصال مجدد…');
    restartTimer = setTimeout(start, delay != null ? delay : 800 + Math.random() * 1500);
  }

  function start() {
    teardown();
    netStatus('connecting', 'در حال اتصال…');
    becomeHost();
  }

  function becomeHost() {
    const p = new Peer(PREFIX + room, { config: ICE });
    peer = p;

    p.on('open', () => {
      isHost = true;
      peerOpen = true;
      failures = 0;
      refreshStatus();
    });

    p.on('connection', (c) => {
      c.on('open', () => {
        guests.add(c);
        c.send({ t: 'sync', strokes: strokes.map(plain), page });
        broadcastCount();
        sendPresence();
      });
      c.on('data', (m) => handle(m, c, 'rtc'));
      c.on('close', () => { guests.delete(c); broadcastCount(); });
      c.on('error', () => { guests.delete(c); broadcastCount(); });
    });

    p.on('disconnected', () => { try { p.reconnect(); } catch (_) { /* ignore */ } });

    p.on('error', (err) => {
      if (peer !== p) return;
      if (err.type === 'unavailable-id') {
        // somebody is already host of this room -> join them
        p.destroy();
        joinHost();
      } else {
        fatal(err);
      }
    });
  }

  function joinHost() {
    const p = new Peer({ config: ICE });
    peer = p;
    let timeout = null;
    netStatus('connecting', 'در حال وصل شدن به دوستت…');

    const giveUp = () => {
      if (peer !== p) return;
      failures++;
      restart(failures >= 2 ? 6000 : undefined);
    };

    p.on('open', () => {
      peerOpen = true;
      const c = p.connect(PREFIX + room, { reliable: true });
      hostConn = c;
      timeout = setTimeout(() => { if (!c.open) giveUp(); }, 15000);

      c.on('open', () => {
        clearTimeout(timeout);
        failures = 0;
        isHost = false;
        refreshStatus();
        c.send({ t: 'hello', strokes: strokes.map(plain) });
        sendPresence();
      });
      c.on('data', (m) => handle(m, null, 'rtc'));
      c.on('close', () => { if (peer === p) restart(); });
      c.on('error', () => { if (peer === p) giveUp(); });
    });

    p.on('error', (err) => {
      if (peer !== p) return;
      clearTimeout(timeout);
      if (err.type === 'peer-unavailable') {
        // host vanished (or is still registered but dead): try to take over after a moment
        failures++;
        restart(500 + Math.random() * 1000);
      } else {
        fatal(err);
      }
    });
  }

  function fatal(err) {
    console.warn('peer error', err);
    failures++;
    restart(3000);
  }

  // ------------------------------ UI ------------------------------
  let toastTimer = null;
  function toast(text, ms = 2000) {
    const t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  function setTool(t) {
    tool = t;
    for (const [id, name] of [['penBtn', 'pen'], ['fillBtn', 'fill'], ['eraserBtn', 'eraser']]) {
      $(id).classList.toggle('active', t === name);
      $(id).setAttribute('aria-pressed', String(t === name));
    }
    canvas.style.cursor = t === 'fill' ? 'cell' : 'crosshair';
    renderPeople();
    sendPresence();
  }

  function setColor(c) {
    color = c;
    if (tool === 'eraser') setTool('pen');
    $('colorInput').value = c;
    document.querySelectorAll('.swatch').forEach((el) => el.classList.toggle('active', el.dataset.c === c));
    renderPeople();
    sendPresence();
  }

  const swatches = $('swatches');
  for (const c of COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.background = c;
    b.dataset.c = c;
    b.setAttribute('aria-label', 'رنگ ' + c);
    b.addEventListener('click', () => setColor(c));
    swatches.appendChild(b);
  }
  setColor(color);

  $('colorInput').addEventListener('input', (e) => setColor(e.target.value));
  $('penBtn').addEventListener('click', () => setTool('pen'));
  $('fillBtn').addEventListener('click', () => setTool('fill'));
  $('eraserBtn').addEventListener('click', () => setTool('eraser'));
  $('sizeInput').addEventListener('input', (e) => {
    size = Number(e.target.value);
    $('sizeLabel').textContent = size;
  });
  $('undoBtn').addEventListener('click', undo);
  $('clearBtn').addEventListener('click', () => {
    if (!strokes.some((s) => s.pg === page)) return;
    if (!confirm('رنگ‌ها و خط‌های این صفحه برای همه پاک شود؟')) return;
    clearPage(page);
    send({ t: 'clear', pg: page });
  });
  $('saveBtn').addEventListener('click', save);

  // when we cannot connect, tapping the status opens the connection test page
  $('status').addEventListener('click', () => {
    const st = $('status').dataset.state;
    if (st === 'offline' || st === 'connecting') window.open('diag.html', '_blank');
  });

  $('nameInput').value = myName;
  $('nameInput').addEventListener('input', (e) => {
    const v = e.target.value.trim().slice(0, 14);
    if (v) {
      myName = v;
      try { localStorage.setItem('sb-name', v); } catch (_) { /* ignore */ }
      renderPeople();
      sendPresence();
    }
  });

  $('shareBtn').addEventListener('click', async () => {
    const url = location.href;
    try {
      await navigator.clipboard.writeText(url);
      toast('لینک کپی شد — برای دوستت بفرست');
    } catch (_) {
      window.prompt('این لینک را کپی کن:', url);
    }
  });

  $('newRoomBtn').addEventListener('click', () => {
    location.href = location.pathname + '#' + makeRoomCode();
    location.reload();
  });

  // pictures dialog
  const dlg = $('pagesDlg');
  let gridBuilt = false;
  function markPages() {
    document.querySelectorAll('#pageGrid .card').forEach((el) => el.classList.toggle('active', el.dataset.id === page));
  }
  function buildGrid() {
    const grid = $('pageGrid');
    for (const p of Pages.list) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'card';
      card.dataset.id = p.id;
      const cv = document.createElement('canvas');
      cv.width = 320; cv.height = 180;
      const c = cv.getContext('2d');
      c.fillStyle = '#fff'; c.fillRect(0, 0, 320, 180);
      const art = Pages.get(p.id);
      if (art.canvas) c.drawImage(art.canvas, 0, 0, 320, 180);
      const label = document.createElement('span');
      label.textContent = p.name;
      card.append(cv, label);
      card.addEventListener('click', () => {
        setPage(p.id, true);
        dlg.close();
        toast('«' + p.name + '» برای همه باز شد');
      });
      grid.appendChild(card);
    }
    gridBuilt = true;
    markPages();
  }
  $('pagesBtn').addEventListener('click', () => {
    if (!gridBuilt) buildGrid();
    markPages();
    dlg.showModal();
  });
  $('closeDlg').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  window.addEventListener('keydown', (e) => {
    const typing = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    if (e.code === 'Space' && !typing) { spaceDown = true; e.preventDefault(); }
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') spaceDown = false; });

  window.addEventListener('hashchange', () => location.reload());

  // ------------------------------ boot ------------------------------
  restore();
  fit();
  if (window.matchMedia('(max-width: 720px) and (orientation: portrait)').matches) {
    setTimeout(() => toast('برای بوم بزرگ‌تر گوشی را افقی بگیر؛ با دو انگشت هم می‌شود زوم کرد', 4500), 1200);
  }
  paintArt();
  redraw();
  if (typeof Peer === 'undefined' && typeof mqtt === 'undefined') {
    setStatus('offline', 'کتابخانهٔ اتصال بارگذاری نشد (اینترنت؟)');
  } else {
    setStatus('connecting', 'در حال اتصال…');
    if (!RELAY_ONLY && typeof Peer !== 'undefined') start();
    startRelay();
  }
})();
