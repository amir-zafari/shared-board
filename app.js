(() => {
  'use strict';

  // ------------------------------------------------------------------
  // Shared drawing board over WebRTC (PeerJS).
  // Everyone who opens the same link (#room) lands in the same room.
  // The first one to arrive becomes the "host" (a peer with a well-known id),
  // everyone else connects to it. The host relays messages between guests.
  // No server of our own is needed -> works on GitHub Pages.
  // ------------------------------------------------------------------

  const W = 1600, H = 900;
  const PREFIX = 'sharedboard-v1-';
  const COLORS = ['#1f2937', '#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#ffffff'];

  const $ = (id) => document.getElementById(id);
  const canvas = $('board');
  const ctx = canvas.getContext('2d');
  const cursorsEl = $('cursors');

  const me = Math.random().toString(36).slice(2, 9);
  let seq = 0;
  let tool = 'pen';
  let color = COLORS[0];
  let size = 6;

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

  // --------------------------- strokes ---------------------------
  const strokes = [];          // ordered list of all strokes
  const byId = new Map();

  function addStroke(s) {
    strokes.push(s);
    byId.set(s.id, s);
  }

  function setupCtx(s) {
    ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = s.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  function drawDot(s, p) {
    ctx.save();
    setupCtx(s);
    ctx.beginPath();
    ctx.arc(p[0], p[1], s.size / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawSeg(s, a, b) {
    ctx.save();
    setupCtx(s);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
    ctx.restore();
  }

  function redraw() {
    ctx.clearRect(0, 0, W, H);
    for (const s of strokes) {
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

  function plain(s) {
    return { id: s.id, owner: s.owner, color: s.color, size: s.size, erase: s.erase, pts: s.pts };
  }

  // merge strokes we do not have yet; returns true if anything changed
  function mergeStrokes(list) {
    let changed = false;
    for (const s of list || []) {
      if (!byId.has(s.id)) { addStroke(plain(s)); changed = true; }
    }
    if (changed) redraw();
    return changed;
  }

  // ------------------------- local drawing -------------------------
  let cur = null;          // stroke currently being drawn by me
  let pending = [];        // points not yet sent
  let flushTimer = null;
  let lastCursorSent = 0;

  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return [
      Math.round(((e.clientX - r.left) * W) / r.width),
      Math.round(((e.clientY - r.top) * H) / r.height),
    ];
  }

  function flush() {
    flushTimer = null;
    if (cur && pending.length) {
      send({ t: 'pts', id: cur.id, pts: pending });
      pending = [];
    }
  }

  function sendCursor(p, hide) {
    const now = performance.now();
    if (!hide && now - lastCursorSent < 40) return;
    lastCursorSent = now;
    send({ t: 'cur', o: me, x: p ? p[0] / W : 0, y: p ? p[1] / H : 0, c: tool === 'eraser' ? '#64748b' : color, hide: !!hide });
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const p = pos(e);
    cur = { id: me + '-' + (++seq), owner: me, color, size, erase: tool === 'eraser', pts: [p] };
    addStroke(cur);
    drawDot(cur, p);
    send({ t: 'begin', s: plain(cur) });
  });

  canvas.addEventListener('pointermove', (e) => {
    const p = pos(e);
    sendCursor(p, false);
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
    if (!flushTimer) flushTimer = setTimeout(flush, 30);
  });

  function endStroke() {
    if (!cur) return;
    flush();
    cur = null;
  }
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  canvas.addEventListener('pointerleave', () => sendCursor(null, true));

  // ----------------------------- actions -----------------------------
  function undo() {
    for (let i = strokes.length - 1; i >= 0; i--) {
      if (strokes[i].owner === me) {
        const s = strokes[i];
        removeStroke(s.id);
        send({ t: 'undo', id: s.id });
        return;
      }
    }
  }

  function removeStroke(id) {
    const i = strokes.findIndex((s) => s.id === id);
    if (i < 0) return;
    strokes.splice(i, 1);
    byId.delete(id);
    redraw();
  }

  function clearAll() {
    strokes.length = 0;
    byId.clear();
    redraw();
  }

  function save() {
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const c = out.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, W, H);
    c.drawImage(canvas, 0, 0);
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
  const cursors = new Map(); // owner -> {el, t}
  function showCursor(o, x, y, c, hide) {
    let entry = cursors.get(o);
    if (hide) { if (entry) entry.el.style.opacity = '0'; return; }
    if (!entry) {
      const el = document.createElement('div');
      el.className = 'cursor';
      el.innerHTML = '<i></i><b>همکار</b>';
      cursorsEl.appendChild(el);
      entry = { el, t: 0 };
      cursors.set(o, entry);
    }
    entry.t = performance.now();
    entry.el.style.setProperty('--c', c || '#6366f1');
    entry.el.style.left = (x * 100) + '%';
    entry.el.style.top = (y * 100) + '%';
    entry.el.style.opacity = '1';
  }
  setInterval(() => {
    const now = performance.now();
    for (const [o, entry] of cursors) {
      if (now - entry.t > 5000) { entry.el.remove(); cursors.delete(o); }
    }
  }, 2000);

  // ----------------------------- network -----------------------------
  let peer = null;
  let isHost = false;
  let hostConn = null;               // guest -> host connection
  const guests = new Set();          // host: open guest connections
  let online = 1;
  let restartTimer = null;

  function setStatus(state, text) {
    $('status').dataset.state = state;
    $('statusText').textContent = text;
  }

  function refreshStatus() {
    if (!peer) return;
    if (online > 1) setStatus('online', online + ' نفر متصل');
    else setStatus('waiting', 'منتظر نفر دوم — لینک را برایش بفرست');
  }

  function send(msg) {
    if (isHost) {
      for (const c of guests) if (c.open) c.send(msg);
    } else if (hostConn && hostConn.open) {
      hostConn.send(msg);
    }
  }

  function broadcastCount() {
    online = guests.size + 1;
    for (const c of guests) if (c.open) c.send({ t: 'count', n: online });
    refreshStatus();
  }

  function handle(msg, from) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'begin': {
        if (!byId.has(msg.s.id)) {
          const s = plain(msg.s);
          addStroke(s);
          drawDot(s, s.pts[0]);
        }
        break;
      }
      case 'pts': {
        const s = byId.get(msg.id);
        if (!s) break;
        for (const q of msg.pts) {
          drawSeg(s, s.pts[s.pts.length - 1], q);
          s.pts.push(q);
        }
        break;
      }
      case 'undo': removeStroke(msg.id); break;
      case 'clear': clearAll(); break;
      case 'cur': showCursor(msg.o, msg.x, msg.y, msg.c, msg.hide); break;
      case 'count': online = msg.n; refreshStatus(); break;
      case 'sync': mergeStrokes(msg.strokes); break;
      case 'hello': {
        // a guest (re)joined and tells us what it has drawn so far
        if (isHost) {
          mergeStrokes(msg.strokes);
          const all = strokes.map(plain);
          for (const c of guests) if (c.open) c.send({ t: 'sync', strokes: all });
        }
        return;
      }
      default: return;
    }
    // host relays everything a guest sends to the other guests
    if (isHost && from && msg.t !== 'count' && msg.t !== 'sync') {
      for (const c of guests) if (c !== from && c.open) c.send(msg);
    }
  }

  function teardown() {
    clearTimeout(restartTimer);
    restartTimer = null;
    if (peer) { try { peer.destroy(); } catch (_) { /* ignore */ } }
    peer = null;
    hostConn = null;
    guests.clear();
    isHost = false;
    online = 1;
  }

  function restart(delay) {
    teardown();
    setStatus('connecting', 'در حال اتصال مجدد…');
    restartTimer = setTimeout(start, delay != null ? delay : 800 + Math.random() * 1500);
  }

  function start() {
    teardown();
    setStatus('connecting', 'در حال اتصال…');
    becomeHost();
  }

  function becomeHost() {
    const p = new Peer(PREFIX + room);
    peer = p;

    p.on('open', () => {
      isHost = true;
      online = 1;
      refreshStatus();
    });

    p.on('connection', (c) => {
      c.on('open', () => {
        guests.add(c);
        c.send({ t: 'sync', strokes: strokes.map(plain) });
        broadcastCount();
      });
      c.on('data', (m) => handle(m, c));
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
    const p = new Peer();
    peer = p;
    let timeout = null;

    p.on('open', () => {
      const c = p.connect(PREFIX + room, { reliable: true });
      hostConn = c;
      timeout = setTimeout(() => { if (!c.open && peer === p) restart(); }, 12000);

      c.on('open', () => {
        clearTimeout(timeout);
        isHost = false;
        online = 2;
        refreshStatus();
        c.send({ t: 'hello', strokes: strokes.map(plain) });
      });
      c.on('data', (m) => handle(m, null));
      c.on('close', () => { if (peer === p) restart(); });
      c.on('error', () => { if (peer === p) restart(); });
    });

    p.on('error', (err) => {
      if (peer !== p) return;
      clearTimeout(timeout);
      if (err.type === 'peer-unavailable') restart(500 + Math.random() * 1000); // host vanished: try to take over
      else fatal(err);
    });
  }

  function fatal(err) {
    console.warn('peer error', err);
    setStatus('offline', 'اتصال برقرار نشد — دوباره تلاش می‌کنم…');
    restart(3000);
  }

  // ------------------------------ UI ------------------------------
  let toastTimer = null;
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
  }

  function setColor(c) {
    color = c;
    if (tool === 'eraser') setTool('pen');
    $('colorInput').value = c;
    document.querySelectorAll('.swatch').forEach((el) => el.classList.toggle('active', el.dataset.c === c));
  }

  function setTool(t) {
    tool = t;
    $('penBtn').classList.toggle('active', t === 'pen');
    $('eraserBtn').classList.toggle('active', t === 'eraser');
    $('penBtn').setAttribute('aria-pressed', String(t === 'pen'));
    $('eraserBtn').setAttribute('aria-pressed', String(t === 'eraser'));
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
  $('eraserBtn').addEventListener('click', () => setTool('eraser'));
  $('sizeInput').addEventListener('input', (e) => {
    size = Number(e.target.value);
    $('sizeLabel').textContent = size;
  });
  $('undoBtn').addEventListener('click', undo);
  $('clearBtn').addEventListener('click', () => {
    if (!strokes.length) return;
    if (!confirm('کل بوم برای همه پاک شود؟')) return;
    clearAll();
    send({ t: 'clear' });
  });
  $('saveBtn').addEventListener('click', save);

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

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
    }
  });

  window.addEventListener('hashchange', () => location.reload());

  if (typeof Peer === 'undefined') {
    setStatus('offline', 'کتابخانهٔ اتصال بارگذاری نشد (اینترنت؟)');
  } else {
    start();
  }
})();
