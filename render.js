/* イライラ洗濯物 - 静的描画（Canvas 2D 自前描画、UMD）
   論理サイズ 480x720。ctx を受け取るだけで DOM には依存しない。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IrairaRender = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var W = 480, H = 720;
  // レイアウト（比率の基準。テストからも参照する）
  var LAYOUT = {
    poles: [{ y: 190, x1: 28, x2: 452 }, { y: 300, x1: 28, x2: 452 }],
    poleThickness: 9,
    railTop: 470,
    floorTop: 560,
    basket: { x: 300, y: 600, w: 130, h: 90 },
    pots: [{ x: 70, y: 600, s: 1 }, { x: 150, y: 612, s: 0.7 }],
    cloud: { x: 240, y: 100, s: 0.9 }
  };

  // 疑似乱数（描画が毎回同じになるよう固定シード）
  function rng(seed) {
    var s = seed >>> 0;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  function rrect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
  }

  function drawBackground(c) {
    var g = c.createLinearGradient(0, 0, 0, LAYOUT.railTop);
    g.addColorStop(0, '#a9c7e0'); g.addColorStop(0.6, '#d3e4ef'); g.addColorStop(1, '#eef0e6');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    // 遠景の街並み
    var r = rng(7), x = 0;
    while (x < W) {
      var bw = 30 + r() * 40, bh = 60 + r() * 110;
      c.fillStyle = 'rgba(' + (150 + (r() * 20 | 0)) + ',' + (165 + (r() * 15 | 0)) + ',185,0.55)';
      c.fillRect(x, LAYOUT.railTop - bh, bw, bh);
      c.fillStyle = 'rgba(255,255,255,0.35)';
      for (var wy = LAYOUT.railTop - bh + 10; wy < LAYOUT.railTop - 10; wy += 16)
        for (var wx = x + 6; wx < x + bw - 8; wx += 12) c.fillRect(wx, wy, 5, 7);
      x += bw;
    }
    // 左右の壁（竿受け）
    [0, W - 20].forEach(function (wx) {
      var wg = c.createLinearGradient(wx, 0, wx + 20, 0);
      wg.addColorStop(0, '#d8d2c6'); wg.addColorStop(1, '#bdb6a8');
      c.fillStyle = wg; c.fillRect(wx, 0, 20, LAYOUT.floorTop);
    });
  }

  function drawFloor(c) {
    var f = LAYOUT.floorTop;
    var g = c.createLinearGradient(0, f, 0, H);
    g.addColorStop(0, '#9b9a96'); g.addColorStop(1, '#7c7b78');
    c.fillStyle = g; c.fillRect(0, f, W, H - f);
    // コンクリのざらつき
    var r = rng(42), i;
    for (i = 0; i < 900; i++) {
      var v = 100 + (r() * 70 | 0);
      c.fillStyle = 'rgba(' + v + ',' + v + ',' + (v - 4) + ',' + (0.15 + r() * 0.25) + ')';
      c.fillRect(r() * W, f + r() * (H - f), 1 + r() * 2, 1 + r() * 2);
    }
    // 目地とひび
    c.strokeStyle = 'rgba(50,50,50,0.35)'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, f + 70); c.lineTo(W, f + 70); c.moveTo(W * 0.55, f + 70); c.lineTo(W * 0.5, H); c.stroke();
    c.lineWidth = 1; c.strokeStyle = 'rgba(40,40,40,0.4)';
    c.beginPath(); c.moveTo(110, f + 100); c.lineTo(122, f + 118); c.lineTo(115, f + 135); c.lineTo(131, f + 150); c.stroke();
    // 手前に向かう陰
    var sh = c.createLinearGradient(0, f, 0, f + 14);
    sh.addColorStop(0, 'rgba(0,0,0,0.3)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = sh; c.fillRect(0, f, W, 14);
  }

  function drawRailing(c) {
    var top = LAYOUT.railTop, bot = LAYOUT.floorTop, x;
    // 縦格子
    for (x = 20; x < W - 10; x += 26) {
      var g = c.createLinearGradient(x, 0, x + 6, 0);
      g.addColorStop(0, '#6d747a'); g.addColorStop(0.4, '#c9d0d4'); g.addColorStop(1, '#5a6066');
      c.fillStyle = g; c.fillRect(x, top, 6, bot - top);
    }
    // 下桟と手すり本体
    c.fillStyle = '#596067'; c.fillRect(0, bot - 14, W, 10);
    var hg = c.createLinearGradient(0, top - 8, 0, top + 6);
    hg.addColorStop(0, '#e6eaec'); hg.addColorStop(0.45, '#aab2b8'); hg.addColorStop(1, '#575e64');
    c.fillStyle = hg; rrect(c, 0, top - 8, W, 14, 6); c.fill();
  }

  function drawPot(c, p) {
    var s = p.s, x = p.x, y = p.y, w = 64 * s, h = 52 * s, i;
    // 葉
    var r = rng(p.x);
    for (i = 0; i < 9; i++) {
      var a = -Math.PI / 2 + (i - 4) * 0.28, len = (38 + r() * 26) * s;
      c.save(); c.translate(x, y - h + 4);
      c.rotate(a + Math.PI / 2);
      var lg = c.createLinearGradient(0, 0, 0, -len);
      lg.addColorStop(0, '#2f6b35'); lg.addColorStop(1, '#6fb359');
      c.fillStyle = lg;
      c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(10 * s, -len * 0.5, 0, -len);
      c.quadraticCurveTo(-10 * s, -len * 0.5, 0, 0); c.fill();
      c.restore();
    }
    // 鉢（台形＋縁）
    var g = c.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
    g.addColorStop(0, '#9a4c2e'); g.addColorStop(0.35, '#d8805a'); g.addColorStop(1, '#7d3a22');
    c.fillStyle = g;
    c.beginPath(); c.moveTo(x - w / 2, y - h); c.lineTo(x + w / 2, y - h);
    c.lineTo(x + w * 0.38, y); c.lineTo(x - w * 0.38, y); c.closePath(); c.fill();
    c.fillStyle = '#b8603c'; rrect(c, x - w / 2 - 4 * s, y - h - 8 * s, w + 8 * s, 12 * s, 3 * s); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(x - w / 2 - 2 * s, y - h - 7 * s, w + 4 * s, 3 * s);
    // 接地影
    c.fillStyle = 'rgba(0,0,0,0.25)'; c.beginPath(); c.ellipse(x, y + 2, w * 0.5, 5 * s, 0, 0, 7); c.fill();
  }

  function drawPole(c, pole) {
    var t = LAYOUT.poleThickness, y = pole.y - t / 2, x1 = pole.x1, x2 = pole.x2;
    // 受け金具
    c.fillStyle = '#4a5056';
    rrect(c, x1 - 8, pole.y - 14, 18, 28, 4); c.fill();
    rrect(c, x2 - 10, pole.y - 14, 18, 28, 4); c.fill();
    // 影
    c.fillStyle = 'rgba(0,0,0,0.18)'; c.fillRect(x1, y + t, x2 - x1, 4);
    // 金属の筒（縦グラデで光沢）
    var g = c.createLinearGradient(0, y, 0, y + t);
    g.addColorStop(0, '#7f8a92'); g.addColorStop(0.2, '#f4f8fa'); g.addColorStop(0.45, '#c3ccd2');
    g.addColorStop(0.8, '#6c767d'); g.addColorStop(1, '#4b535a');
    c.fillStyle = g; rrect(c, x1, y, x2 - x1, t, t / 2); c.fill();
    // ハイライトの筋と反射
    c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(x1 + 10, y + 2, x2 - x1 - 20, 1.5);
    var sg = c.createLinearGradient(x1, 0, x2, 0);
    sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(0.3, 'rgba(255,255,255,0.5)');
    sg.addColorStop(0.36, 'rgba(255,255,255,0)'); sg.addColorStop(0.72, 'rgba(255,255,255,0.4)');
    sg.addColorStop(0.77, 'rgba(255,255,255,0)');
    c.fillStyle = sg; c.fillRect(x1, y, x2 - x1, t);
  }

  // kind: 'wood' | 'plastic'。(x, y) はバネ部の中心。縦 44 × 横 14 が基準
  function drawPeg(c, x, y, kind, color) {
    var w = 14, h = 44, i;
    c.save(); c.translate(x, y);
    c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(-w / 2 + 2, -h / 2 + 3, w, h);
    if (kind === 'wood') {
      var g = c.createLinearGradient(-w / 2, 0, w / 2, 0);
      g.addColorStop(0, '#a9794a'); g.addColorStop(0.5, '#d6a574'); g.addColorStop(1, '#8c5e36');
      [-1, 1].forEach(function (side) {
        c.fillStyle = g;
        c.beginPath();
        c.moveTo(side * 1, -h / 2); c.lineTo(side * w / 2, -h / 2); c.lineTo(side * (w / 2 - 1), h / 2);
        c.lineTo(side * 2.5, h / 2); c.closePath(); c.fill();
      });
      // 木目
      c.strokeStyle = 'rgba(90,55,25,0.45)'; c.lineWidth = 0.8;
      for (i = 0; i < 4; i++) {
        c.beginPath(); c.moveTo(-w / 2 + 3 + i * 2, -h / 2 + 3); c.lineTo(-w / 2 + 4 + i * 1.6, h / 2 - 3); c.stroke();
        c.beginPath(); c.moveTo(w / 2 - 3 - i * 2, -h / 2 + 3); c.lineTo(w / 2 - 4 - i * 1.6, h / 2 - 3); c.stroke();
      }
      // 金属バネ
      c.strokeStyle = '#8a9096'; c.lineWidth = 2;
      c.beginPath(); c.arc(0, -4, 4, 0, 7); c.stroke();
    } else {
      var col = color || '#e8564a';
      var pg = c.createLinearGradient(-w / 2, 0, w / 2, 0);
      pg.addColorStop(0, shade(col, -0.25)); pg.addColorStop(0.35, shade(col, 0.2)); pg.addColorStop(1, shade(col, -0.3));
      c.fillStyle = pg;
      rrect(c, -w / 2, -h / 2, w, h * 0.55, 5); c.fill();
      rrect(c, -w / 2 + 1, h * 0.05, w - 2, h * 0.45, 4); c.fill();
      // つまみの凹み・光沢
      c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(-w / 2 + 3, -h / 2 + 4, w - 6, 2);
      c.fillRect(-w / 2 + 3, -h / 2 + 8, w - 6, 2);
      c.fillStyle = 'rgba(255,255,255,0.55)'; c.fillRect(-w / 2 + 2, -h / 2 + 12, 2.5, h * 0.5);
      c.fillStyle = '#d9dde0'; c.beginPath(); c.arc(0, -2, 3.2, 0, 7); c.fill();
      c.strokeStyle = '#7b8288'; c.lineWidth = 1; c.stroke();
    }
    c.restore();
  }
  function shade(hex, amt) {
    var n = parseInt(hex.slice(1), 16), ch = [n >> 16, (n >> 8) & 255, n & 255].map(function (v) {
      v = amt < 0 ? v * (1 + amt) : v + (255 - v) * amt; return Math.max(0, Math.min(255, v | 0));
    });
    return 'rgb(' + ch.join(',') + ')';
  }

  function drawBasket(c, b) {
    var x = b.x, y = b.y, w = b.w, h = b.h, i;
    var topW = w, botW = w * 0.82;
    c.save();
    c.fillStyle = 'rgba(0,0,0,0.25)'; c.beginPath(); c.ellipse(x, y + 3, w * 0.55, 7, 0, 0, 7); c.fill();
    // 籠の外形でクリップして編み目を描く
    c.beginPath(); c.moveTo(x - topW / 2, y - h); c.lineTo(x + topW / 2, y - h);
    c.lineTo(x + botW / 2, y); c.lineTo(x - botW / 2, y); c.closePath(); c.clip();
    var g = c.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
    g.addColorStop(0, '#9c7440'); g.addColorStop(0.5, '#d2a566'); g.addColorStop(1, '#8a6232');
    c.fillStyle = g; c.fillRect(x - w / 2, y - h, w, h);
    // 縦ひごと横ひご（互い違いに編む）
    var vStep = 14, hStep = 11, row = 0, vy;
    for (vy = y - h + 10; vy < y; vy += hStep, row++) {
      for (i = -w / 2; i < w / 2; i += vStep) {
        var vx = x + i + (row % 2 ? vStep / 2 : 0);
        c.fillStyle = (row % 2) ? '#b98a50' : '#e1b97c';
        rrect(c, vx, vy - 4, vStep - 2, hStep - 2, 3); c.fill();
        c.fillStyle = 'rgba(60,35,10,0.35)'; c.fillRect(vx, vy + hStep - 6, vStep - 2, 1.5);
      }
    }
    c.restore();
    // 縁（ふち）
    var rg = c.createLinearGradient(0, y - h - 7, 0, y - h + 7);
    rg.addColorStop(0, '#e8c58a'); rg.addColorStop(1, '#8d6531');
    c.fillStyle = rg; rrect(c, x - topW / 2 - 5, y - h - 7, topW + 10, 14, 6); c.fill();
    // 持ち手の穴
    c.fillStyle = 'rgba(40,25,10,0.7)';
    rrect(c, x - 22, y - h + 14, 44, 10, 5); c.fill();
    // 暗い内側の見え
    c.fillStyle = 'rgba(40,25,10,0.5)'; c.beginPath(); c.ellipse(x, y - h - 2, topW / 2 - 4, 3, 0, 0, 7); c.fill();
  }

  function drawCloud(c, cl) {
    var s = cl.s, x = cl.x, y = cl.y, i;
    c.save(); c.translate(x, y); c.scale(s, s);
    var puffs = [[-90, 10, 42], [-45, -14, 54], [10, -24, 62], [62, -8, 52], [100, 12, 40], [-20, 14, 56], [40, 16, 54]];
    var g = c.createLinearGradient(0, -80, 0, 70);
    g.addColorStop(0, '#8a919b'); g.addColorStop(1, '#4f5560');
    c.fillStyle = 'rgba(0,0,0,0.15)';
    for (i = 0; i < puffs.length; i++) { c.beginPath(); c.arc(puffs[i][0] + 4, puffs[i][1] + 8, puffs[i][2], 0, 7); c.fill(); }
    c.fillStyle = g;
    for (i = 0; i < puffs.length; i++) { c.beginPath(); c.arc(puffs[i][0], puffs[i][1], puffs[i][2], 0, 7); c.fill(); }
    // 上側の明るい縁
    c.fillStyle = 'rgba(210,218,228,0.35)';
    for (i = 0; i < 5; i++) { c.beginPath(); c.arc(puffs[i][0] - 4, puffs[i][1] - 10, puffs[i][2] * 0.7, Math.PI * 1.05, Math.PI * 1.75); c.lineTo(puffs[i][0], puffs[i][1]); c.fill(); }
    // 不機嫌な目
    c.fillStyle = '#23272e';
    c.beginPath(); c.arc(-12, 10, 6, 0, 7); c.arc(34, 10, 6, 0, 7); c.fill();
    c.strokeStyle = '#23272e'; c.lineWidth = 4; c.lineCap = 'round';
    c.beginPath(); c.moveTo(-26, -2); c.lineTo(-2, 5); c.moveTo(48, -2); c.lineTo(24, 5); c.stroke();
    c.restore();
  }

  // 洗濯物（laundry.js）。Node ではテストのため require、ブラウザでは先に読み込んだ IrairaLaundry を使う
  var Laundry = (typeof module === 'object' && module.exports) ? require('./laundry.js') : self.IrairaLaundry;

  // t: 経過秒（風の揺れ）。opts.labels: 名前札を描く / opts.gain: 揺れの強さ倍率
  function drawScene(ctx, t, opts) {
    t = t || 0; opts = opts || {};
    var iopts = { peg: drawPeg, gain: opts.gain };
    drawBackground(ctx);
    if (opts.cloud === undefined) drawCloud(ctx, LAYOUT.cloud);
    else if (opts.cloud) drawCloud(ctx, opts.cloud);   // ゲーム中は雨雲が近づく（null＝雲なし）
    // 奥の竿 → その洗濯物 → 手前の竿 → その洗濯物（手前の竿が奥の洗濯物の裾を隠す）
    LAYOUT.poles.forEach(function (p, pi) {
      drawPole(ctx, p);
      (opts.items || Laundry.ITEMS).forEach(function (it) {
        if (it.pole !== pi) return;
        Laundry.drawItem(ctx, { type: it.type, variant: it.variant, x: it.x, y: p.y + (it.dy || 0), phase: it.phase, skipPeg: it.skipPeg }, t, iopts);
      });
    });
    if (opts.labels) drawLabels(ctx);
    drawFloor(ctx);
    drawRailing(ctx);
    // 手すりは鉢の奥にあるので、鉢とカゴは手すりより後に描く
    LAYOUT.pots.forEach(function (p) { drawPot(ctx, p); });
    // ゲーム用：カゴの中身（カゴの縁から覗く）はカゴより先に描く
    if (opts.beforeBasket) opts.beforeBasket(ctx, iopts);
    drawBasket(ctx, LAYOUT.basket);
    if (opts.after) opts.after(ctx, iopts);
  }

  function drawLabels(c) {
    c.save(); c.font = 'bold 12px sans-serif'; c.textAlign = 'center'; c.lineJoin = 'round';
    Laundry.ITEMS.forEach(function (it) {
      var d = Laundry.DEFS[it.type], y = LAYOUT.poles[it.pole].y + 3 + d.h * (d.scale || 1) + 18;
      if (it.pole === 0) y = Math.min(y, LAYOUT.poles[1].y - 12);
      c.strokeStyle = 'rgba(0,0,0,0.65)'; c.lineWidth = 3; c.strokeText(d.name, it.x, y);
      c.fillStyle = '#fff'; c.fillText(d.name, it.x, y);
    });
    c.restore();
  }

  return {
    W: W, H: H, LAYOUT: LAYOUT, drawScene: drawScene, drawBackground: drawBackground,
    drawFloor: drawFloor, drawRailing: drawRailing, drawPot: drawPot, drawPole: drawPole,
    drawPeg: drawPeg, rrect: rrect, drawLabels: drawLabels, drawBasket: drawBasket, drawCloud: drawCloud
  };
}));
