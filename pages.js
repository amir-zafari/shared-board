// Coloring pages: line art drawn with code (no image files).
// Each page is drawn back-to-front on a white canvas (each shape is filled white then
// outlined, so hidden lines disappear). Afterwards the picture is converted to a
// transparent "lines only" layer + a barrier mask used by the bucket-fill tool.
(() => {
  'use strict';
  const W = 1600, H = 900;
  const PI = Math.PI;

  // ---------------------------- path builders ----------------------------
  const poly = (pts, close = true) => (c) => {
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    if (close) c.closePath();
  };
  const circ = (x, y, r) => (c) => { c.moveTo(x + r, y); c.arc(x, y, r, 0, PI * 2); };
  const ell = (x, y, rx, ry, rot = 0) => (c) => {
    c.moveTo(x + rx * Math.cos(rot), y + rx * Math.sin(rot));
    c.ellipse(x, y, rx, ry, rot, 0, PI * 2);
  };
  const rrect = (x, y, w, h, r = 0) => (c) => {
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  };
  const starPts = (cx, cy, R, r, n = 5, rot = -PI / 2) => {
    const pts = [];
    for (let i = 0; i < n * 2; i++) {
      const a = rot + (i * PI) / n;
      const rad = i % 2 ? r : R;
      pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
    }
    return pts;
  };

  // ------------------------------ painters ------------------------------
  function shape(c, p, lw = 7) {
    c.beginPath(); p(c);
    c.fillStyle = '#fff'; c.fill();
    c.lineWidth = lw; c.stroke();
  }
  function open(c, p, lw = 6) {
    c.beginPath(); p(c);
    c.lineWidth = lw; c.stroke();
  }
  function line(c, x1, y1, x2, y2, lw = 6) {
    open(c, (k) => { k.moveTo(x1, y1); k.lineTo(x2, y2); }, lw);
  }
  // outline of the union of several shapes (clouds, bushes...)
  function union(c, parts, lw = 7) {
    c.lineWidth = lw * 2;
    for (const p of parts) { c.beginPath(); p(c); c.stroke(); }
    c.fillStyle = '#fff';
    for (const p of parts) { c.beginPath(); p(c); c.fill(); }
  }

  function cloud(c, x, y, s = 1) {
    union(c, [
      circ(x, y, 40 * s), circ(x + 55 * s, y - 28 * s, 52 * s), circ(x + 120 * s, y - 4 * s, 42 * s),
      ell(x + 60 * s, y + 12 * s, 95 * s, 34 * s),
    ]);
  }
  function sun(c, x, y, r = 70, rays = 12) {
    for (let k = 0; k < rays; k++) {
      const a = (k * 2 * PI) / rays;
      line(c, x + Math.cos(a) * (r + 18), y + Math.sin(a) * (r + 18), x + Math.cos(a) * (r + 58), y + Math.sin(a) * (r + 58), 7);
    }
    shape(c, circ(x, y, r));
  }
  function ground(c, y0 = 760) {
    shape(c, (k) => {
      k.moveTo(0, y0);
      k.quadraticCurveTo(400, y0 - 60, 800, y0 - 20);
      k.quadraticCurveTo(1200, y0 + 20, 1600, y0 - 40);
      k.lineTo(1600, H + 10); k.lineTo(0, H + 10); k.closePath();
    });
  }
  function flower(c, x, y, s, bottom, n = 9) {
    // stem + leaves first, then petals and the centre on top
    shape(c, rrect(x - 12 * s, y, 24 * s, bottom - y, 8 * s), 6);
    const mid = y + (bottom - y) * 0.6;
    shape(c, ell(x - 70 * s, mid, 70 * s, 26 * s, -0.5), 6);
    shape(c, ell(x + 70 * s, mid - 40 * s, 70 * s, 26 * s, 0.5), 6);
    const cr = 58 * s, d = cr + 52 * s;
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * PI) / n;
      shape(c, ell(x + Math.cos(a) * d, y + Math.sin(a) * d, 66 * s, 34 * s, a), 6);
    }
    shape(c, circ(x, y, cr), 6);
    shape(c, circ(x, y, cr * 0.5), 5);
  }
  function leafP(pol, r1, r2, a, w, rm) {
    return (c) => {
      const p0 = pol(r1, a), tip = pol(r2, a), c1 = pol(rm, a - w), c2 = pol(rm, a + w);
      c.moveTo(p0[0], p0[1]);
      c.quadraticCurveTo(c1[0], c1[1], tip[0], tip[1]);
      c.quadraticCurveTo(c2[0], c2[1], p0[0], p0[1]);
      c.closePath();
    };
  }

  // -------------------------------- pages --------------------------------
  const pages = [
    {
      id: 'mandala', name: 'ماندالا',
      draw(c) {
        const cx = 800, cy = 450;
        const pol = (r, a) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
        shape(c, circ(cx, cy, 438));
        for (let k = 0; k < 36; k++) { const q = pol(404, (k * 2 * PI) / 36); shape(c, circ(q[0], q[1], 25), 6); }
        shape(c, circ(cx, cy, 372));
        for (let k = 0; k < 18; k++) {
          const a = (k * 2 * PI) / 18;
          shape(c, leafP(pol, 215, 362, a, 0.26, 330), 6);
          const q = pol(305, a);
          shape(c, circ(q[0], q[1], 15), 5);
          const l1 = pol(232, a), l2 = pol(280, a);
          line(c, l1[0], l1[1], l2[0], l2[1], 5);
        }
        shape(c, circ(cx, cy, 208));
        for (let k = 0; k < 12; k++) {
          const a = (k * 2 * PI) / 12 + PI / 12;
          shape(c, leafP(pol, 106, 198, a, 0.4, 170), 6);
          const q = pol(150, a);
          shape(c, circ(q[0], q[1], 11), 5);
        }
        shape(c, circ(cx, cy, 104));
        for (let k = 0; k < 8; k++) shape(c, leafP(pol, 36, 98, (k * 2 * PI) / 8, 0.5, 78), 5);
        shape(c, circ(cx, cy, 38));
        shape(c, circ(cx, cy, 15), 5);
      },
    },
    {
      id: 'flowers', name: 'باغ گل',
      draw(c) {
        sun(c, 1380, 130, 64);
        cloud(c, 120, 150, 1.1);
        cloud(c, 560, 90, 0.8);
        ground(c, 770);
        flower(c, 300, 520, 0.6, 790);
        flower(c, 1300, 500, 0.66, 800);
        flower(c, 540, 650, 0.4, 820);
        flower(c, 1060, 660, 0.42, 830);
        flower(c, 800, 300, 1.0, 800, 10);
      },
    },
    {
      id: 'house', name: 'خانه',
      draw(c) {
        sun(c, 200, 150, 66);
        cloud(c, 620, 110, 1.0);
        cloud(c, 1180, 170, 0.8);
        // birds
        for (const [bx, by] of [[900, 90], [980, 140], [860, 160]]) {
          open(c, (k) => { k.moveTo(bx - 28, by); k.quadraticCurveTo(bx - 14, by - 22, bx, by); k.quadraticCurveTo(bx + 14, by - 22, bx + 28, by); }, 5);
        }
        ground(c, 770);
        // path
        shape(c, poly([[720, 770], [820, 770], [900, 900], [640, 900]]), 6);
        // tree
        shape(c, rrect(1230, 520, 64, 270, 10));
        union(c, [circ(1262, 430, 110), circ(1160, 500, 90), circ(1364, 500, 90), circ(1262, 335, 82)]);
        // house
        shape(c, rrect(540, 440, 480, 330, 6));
        shape(c, rrect(900, 250, 62, 130, 4));
        shape(c, poly([[500, 450], [780, 230], [1060, 450]]));
        shape(c, circ(780, 360, 44), 6);
        line(c, 780, 316, 780, 404, 5); line(c, 736, 360, 824, 360, 5);
        shape(c, rrect(728, 580, 104, 190, 8));
        shape(c, circ(810, 680, 8), 5);
        for (const wx of [575, 870]) {
          shape(c, rrect(wx, 490, 120, 110, 6));
          line(c, wx + 60, 490, wx + 60, 600, 5); line(c, wx, 545, wx + 120, 545, 5);
        }
        // fence
        shape(c, rrect(60, 690, 400, 22, 4), 5);
        shape(c, rrect(60, 740, 400, 22, 4), 5);
        for (let x = 70; x < 440; x += 62) shape(c, poly([[x, 790], [x, 660], [x + 20, 630], [x + 40, 660], [x + 40, 790]]), 5);
      },
    },
    {
      id: 'cat', name: 'گربه',
      draw(c) {
        // body + head
        shape(c, ell(800, 860, 340, 170));
        shape(c, poly([[480, 330], [455, 80], [690, 215]]));
        shape(c, poly([[1120, 330], [1145, 80], [910, 215]]));
        shape(c, poly([[520, 280], [505, 160], [620, 225]]), 6);
        shape(c, poly([[1080, 280], [1095, 160], [980, 225]]), 6);
        shape(c, ell(800, 470, 340, 290));
        // forehead stripes
        for (const dx of [-70, 0, 70]) line(c, 800 + dx, 205, 800 + dx * 0.9, 285, 8);
        // eyes
        for (const sx of [-1, 1]) {
          const ex = 800 + sx * 140;
          shape(c, ell(ex, 430, 64, 80));
          shape(c, ell(ex, 440, 24, 52), 6);
          shape(c, circ(ex - sx * 18, 400, 11), 4);
        }
        // nose, mouth, cheeks, whiskers
        shape(c, poly([[765, 520], [835, 520], [800, 560]]), 6);
        open(c, (k) => { k.moveTo(800, 560); k.lineTo(800, 600); }, 6);
        open(c, (k) => { k.moveTo(800, 600); k.quadraticCurveTo(760, 650, 715, 610); }, 6);
        open(c, (k) => { k.moveTo(800, 600); k.quadraticCurveTo(840, 650, 885, 610); }, 6);
        for (const sx of [-1, 1]) {
          shape(c, circ(800 + sx * 235, 560, 40), 5);
          line(c, 800 + sx * 330, 520, 800 + sx * 560, 470, 5);
          line(c, 800 + sx * 330, 570, 800 + sx * 580, 580, 5);
          line(c, 800 + sx * 330, 620, 800 + sx * 550, 690, 5);
        }
        // collar + bell
        shape(c, rrect(560, 725, 480, 56, 28), 6);
        shape(c, circ(800, 800, 42), 6);
        line(c, 800, 770, 800, 838, 5);
      },
    },
    {
      id: 'fish', name: 'ماهی و دریا',
      draw(c) {
        for (const [x, y, r] of [[230, 300, 34], [170, 200, 22], [300, 140, 15], [1380, 170, 30], [1450, 280, 18], [1320, 90, 14]]) shape(c, circ(x, y, r), 6);
        // seaweed
        const weed = (x, h, w) => (k) => {
          k.moveTo(x, 850);
          k.quadraticCurveTo(x - w, 850 - h * 0.5, x + 10, 850 - h);
          k.quadraticCurveTo(x + w, 850 - h * 0.5, x + 36, 850);
          k.closePath();
        };
        shape(c, weed(90, 330, 70), 6); shape(c, weed(160, 240, 60), 6);
        shape(c, weed(1400, 360, 70), 6); shape(c, weed(1490, 250, 60), 6);
        // tail, fins, body
        shape(c, (k) => { k.moveTo(1070, 430); k.bezierCurveTo(1160, 330, 1290, 210, 1400, 220); k.bezierCurveTo(1340, 330, 1340, 530, 1400, 640); k.bezierCurveTo(1290, 650, 1160, 530, 1070, 430); k.closePath(); });
        shape(c, (k) => { k.moveTo(650, 290); k.quadraticCurveTo(760, 110, 960, 230); k.lineTo(900, 300); k.closePath(); });
        shape(c, (k) => { k.moveTo(700, 590); k.quadraticCurveTo(690, 730, 580, 750); k.quadraticCurveTo(640, 660, 600, 570); k.closePath(); });
        shape(c, ell(780, 430, 340, 205));
        // scales
        for (const [sx, sy] of [[790, 330], [870, 330], [950, 360], [750, 410], [830, 410], [910, 410], [990, 430], [790, 490], [870, 490], [950, 490]]) {
          open(c, (k) => { k.arc(sx, sy, 34, -0.9, 0.9 + PI * 0.0); }, 4);
        }
        // gill, eye, mouth
        open(c, (k) => { k.arc(640, 430, 120, -1.0, 1.0); }, 6);
        shape(c, circ(560, 390, 42), 6);
        shape(c, circ(556, 390, 18), 5);
        open(c, (k) => { k.moveTo(470, 470); k.quadraticCurveTo(505, 505, 540, 480); }, 6);
        // sand + friends
        shape(c, (k) => { k.moveTo(0, 810); k.quadraticCurveTo(400, 760, 800, 800); k.quadraticCurveTo(1200, 840, 1600, 790); k.lineTo(1600, 910); k.lineTo(0, 910); k.closePath(); });
        shape(c, poly(starPts(1180, 835, 62, 28)), 6);
        shape(c, (k) => { k.moveTo(480, 850); k.quadraticCurveTo(480, 760, 560, 765); k.quadraticCurveTo(640, 770, 630, 850); k.closePath(); }, 6);
        for (const dx of [-30, 0, 30]) line(c, 555 + dx, 850, 555 + dx * 0.6, 775, 4);
        // little fish
        shape(c, poly([[395, 650], [480, 600], [480, 700]]), 5);
        shape(c, ell(320, 650, 85, 50), 5);
        shape(c, circ(278, 638, 9), 4);
      },
    },
    {
      id: 'rocket', name: 'موشک فضایی',
      draw(c) {
        for (const [x, y, r] of [[120, 120, 30], [380, 90, 24], [250, 310, 20], [1010, 110, 28], [1450, 540, 30], [980, 620, 22], [140, 600, 28], [1500, 130, 22]]) {
          shape(c, poly(starPts(x, y, r, r * 0.45)), 5);
        }
        // ringed planet
        shape(c, ell(1250, 280, 230, 52, -0.3), 6);
        shape(c, circ(1250, 280, 130));
        for (const [x, y, r] of [[1210, 240, 26], [1300, 330, 20], [1290, 220, 12]]) shape(c, circ(x, y, r), 5);
        open(c, (k) => { k.ellipse(1250, 280, 230, 52, -0.3, 0.05, PI - 0.05); }, 7);
        // small moon
        shape(c, circ(900, 780, 70)); shape(c, circ(880, 760, 16), 5); shape(c, circ(925, 800, 11), 5);
        // rocket: fins, flame, body
        shape(c, (k) => { k.moveTo(480, 400); k.quadraticCurveTo(360, 450, 340, 600); k.lineTo(485, 560); k.closePath(); });
        shape(c, (k) => { k.moveTo(720, 400); k.quadraticCurveTo(840, 450, 860, 600); k.lineTo(715, 560); k.closePath(); });
        shape(c, (k) => { k.moveTo(540, 600); k.quadraticCurveTo(600, 840, 600, 860); k.quadraticCurveTo(600, 840, 660, 600); k.closePath(); });
        shape(c, (k) => { k.moveTo(572, 600); k.quadraticCurveTo(600, 740, 600, 750); k.quadraticCurveTo(600, 740, 628, 600); k.closePath(); }, 5);
        const body = (k) => {
          k.moveTo(600, 60);
          k.bezierCurveTo(700, 150, 730, 280, 725, 470);
          k.lineTo(715, 610); k.lineTo(485, 610); k.lineTo(475, 470);
          k.bezierCurveTo(470, 280, 500, 150, 600, 60);
          k.closePath();
        };
        shape(c, body);
        c.save(); c.beginPath(); body(c); c.clip();
        shape(c, rrect(440, 500, 320, 40, 0), 6);
        c.restore();
        shape(c, rrect(530, 608, 140, 38, 8), 6);
        shape(c, circ(600, 300, 66)); shape(c, circ(600, 300, 42), 6);
      },
    },
    {
      id: 'butterfly', name: 'پروانه',
      draw(c) {
        sun(c, 1430, 120, 56, 10);
        cloud(c, 120, 120, 0.9);
        ground(c, 800);
        flower(c, 200, 660, 0.42, 850, 8);
        flower(c, 1400, 640, 0.46, 850, 8);
        const wings = (sx) => {
          c.save(); c.translate(800, 0); c.scale(sx, 1); c.translate(-800, 0);
          shape(c, (k) => { k.moveTo(818, 440); k.bezierCurveTo(880, 250, 1080, 50, 1320, 90); k.bezierCurveTo(1470, 120, 1450, 330, 1290, 420); k.bezierCurveTo(1190, 470, 1000, 470, 818, 440); k.closePath(); });
          shape(c, (k) => { k.moveTo(818, 470); k.bezierCurveTo(1000, 480, 1230, 470, 1270, 570); k.bezierCurveTo(1290, 700, 1110, 790, 1010, 730); k.bezierCurveTo(930, 680, 840, 560, 818, 470); k.closePath(); });
          shape(c, circ(1240, 200, 78), 6); shape(c, circ(1240, 200, 38), 5);
          shape(c, circ(1090, 330, 48), 6);
          shape(c, circ(1090, 640, 56), 6); shape(c, circ(1090, 640, 24), 5);
          shape(c, circ(1230, 540, 30), 5);
          c.restore();
        };
        wings(1); wings(-1);
        shape(c, ell(800, 470, 30, 190));
        shape(c, circ(800, 262, 38));
        open(c, (k) => { k.moveTo(790, 232); k.quadraticCurveTo(740, 130, 680, 110); }, 6);
        open(c, (k) => { k.moveTo(810, 232); k.quadraticCurveTo(860, 130, 920, 110); }, 6);
        shape(c, circ(676, 108, 12), 5); shape(c, circ(924, 108, 12), 5);
      },
    },
    {
      id: 'car', name: 'ماشین',
      draw(c) {
        sun(c, 1380, 130, 60, 10);
        cloud(c, 140, 140, 1.0);
        cloud(c, 700, 90, 0.7);
        shape(c, poly([[0, 560], [260, 270], [520, 560]]));
        shape(c, poly([[360, 560], [640, 330], [920, 560]]));
        shape(c, poly([[1000, 560], [1250, 300], [1500, 560]]));
        shape(c, rrect(-20, 560, 1640, 360, 0));
        shape(c, rrect(-20, 760, 1640, 20, 0), 5);
        for (let x = 40; x < 1600; x += 260) shape(c, rrect(x, 840, 150, 26, 6), 5);
        // car
        shape(c, poly([[540, 470], [650, 290], [1000, 290], [1130, 470]]));
        shape(c, poly([[585, 450], [670, 318], [770, 318], [770, 450]]), 6);
        shape(c, poly([[800, 450], [800, 318], [985, 318], [1085, 450]]), 6);
        shape(c, rrect(280, 440, 1030, 220, 50));
        line(c, 790, 450, 790, 600, 6);
        shape(c, rrect(720, 480, 56, 14, 7), 4); shape(c, rrect(830, 480, 56, 14, 7), 4);
        shape(c, ell(1280, 510, 24, 36), 5);
        shape(c, ell(320, 510, 22, 34), 5);
        shape(c, rrect(250, 590, 90, 36, 14), 5);
        shape(c, rrect(1250, 590, 90, 36, 14), 5);
        for (const wx of [510, 1070]) {
          shape(c, circ(wx, 670, 112));
          shape(c, circ(wx, 670, 68), 6);
          shape(c, circ(wx, 670, 22), 5);
          for (let k = 0; k < 5; k++) { const a = (k * 2 * PI) / 5; line(c, wx + Math.cos(a) * 26, 670 + Math.sin(a) * 26, wx + Math.cos(a) * 66, 670 + Math.sin(a) * 66, 5); }
        }
      },
    },
  ];

  // ------------------------------ rendering ------------------------------
  const cache = {};
  function build(id) {
    const page = pages.find((p) => p.id === id);
    const barrier = new Uint8Array(W * H);
    if (!page) return { canvas: null, barrier };
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
    c.strokeStyle = '#111'; c.lineJoin = 'round'; c.lineCap = 'round';
    page.draw(c);
    const img = c.getImageData(0, 0, W, H);
    const d = img.data;
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      const a = Math.min(255, Math.round((255 - d[i]) * 1.07));
      barrier[j] = a > 110 ? 1 : 0;
      d[i] = 17; d[i + 1] = 17; d[i + 2] = 17; d[i + 3] = a;
    }
    c.putImageData(img, 0, 0);
    return { canvas: cv, barrier };
  }

  window.Pages = {
    W, H,
    list: [{ id: 'blank', name: 'بوم خالی' }].concat(pages.map((p) => ({ id: p.id, name: p.name }))),
    has: (id) => id === 'blank' || pages.some((p) => p.id === id),
    get(id) {
      if (!cache[id]) cache[id] = build(id);
      return cache[id];
    },
  };
})();
