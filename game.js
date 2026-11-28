/* イライラ洗濯物 - ゲーム本体（操作・画面遷移・HUD、UMD）
   DOM には依存しない。座標は論理サイズ 480x720。
   index.html が Pointer Events を pointerDown / pointerMove / pointerUp に橋渡しする。
   screen: 'start' | 'playing' | 'cleared' | 'failed' */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./logic.js'), require('./laundry.js'), require('./render.js'), require('./events.js'), require('./fx.js'));
  } else root.IrairaGame = factory(root.IrairaLogic, root.IrairaLaundry, root.IrairaRender, root.IrairaEvents, root.IrairaFx);
}(typeof self !== 'undefined' ? self : this, function (Logic, Laundry, Render, Events, Fx) {
  'use strict';

  var LAYOUT = Render.LAYOUT;
  // カゴに入っている洗濯物（この順に取り出す）。10枚＝クリア枚数
  var QUEUE = [
    { type: 'sock', variant: 'stripe' }, { type: 'tshirt', variant: 'blue' }, { type: 'towel' },
    { type: 'hanky' }, { type: 'shirt' }, { type: 'sock', variant: 'dot' }, { type: 'pants' },
    { type: 'sheet' }, { type: 'hanky' }, { type: 'sock', variant: 'stripe' }
  ];
  var SNAP_Y = 46;          // 竿からこの距離以内で離すと留まる
  var OVERLAP = 20;         // 洗濯物同士の重なりの許容（px）
  var PICK_RADIUS_X = 80;   // カゴを掴める範囲
  var DRAG_LIFT = 44;       // 指で隠れないよう、洗濯物の留め位置を指より上にずらす量
  var START_BTN = { x: 140, y: 470, w: 200, h: 60 };
  var RETRY_BTN = { x: 140, y: 470, w: 200, h: 60 };

  function itemWidth(type) { var d = Laundry.DEFS[type]; return d.w * (d.scale || 1); }
  function inRect(r, x, y) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }

  function Game(opts) {
    opts = opts || {};
    this.baseQueue = opts.queue || QUEUE;
    this.rng = opts.rng || Math.random;
    this.sound = opts.sound || null;   // function (name, arg)：効果音（なければ無音）
    // eventChance 既定 0＝イベントなし（index.html が CONFIG の値を渡す）
    this.stateOpts = Object.assign({ eventChance: 0, target: this.baseQueue.length }, opts.config || {});
    this.screen = 'start';
    this.time = 0;
    this.reset();
  }

  Game.prototype.reset = function () {
    this.state = Logic.createState(this.stateOpts);
    this.queue = this.baseQueue.map(function (q) { return Object.assign({}, q); });   // イベントで増減・印がつく
    this.event = null;     // いま起きているイライライベント（events.js）
    this.evClock = 0;
    this.lastOneUsed = false;   // 「カゴの底に1枚」は1ゲームに1回
    this.hung = [];        // 竿に留まった洗濯物 { type, variant, pole, x, phase, born }
    this.next = 0;         // 次にカゴから出る queue の位置
    this.drag = null;      // { item, x, y, startX, startY, pointerId }
    this.floaters = [];    // 一時的な表示 { text, x, y, born, color }
    this.shake = 0;        // 干し損ねで ゲージを揺らす残り秒
    this.bursts = [];      // コンボのキラキラ（fx.js）
    this.flashAt = -9; this.flashLv = 0;   // 画面の光
    this.comboPop = -9;    // コンボ表示が弾んだ時刻
    this.rainStarted = false;   // 雨粒が降り始めた（効果音を1回鳴らす）
    this.endSound = false;
  };

  Game.prototype.start = function () { this.reset(); this.screen = 'playing'; };

  Game.prototype.remaining = function () { return this.queue.length - this.next + (this.drag ? 1 : 0); };

  // 離した位置 (x, y)＝洗濯物の留め位置 から、どの竿のどこに留まるか。置けなければ null
  Game.prototype.findSlot = function (item, x, y) {
    var w = itemWidth(item.type), half = w / 2, best = null, bestD = SNAP_Y + 1, self = this;
    LAYOUT.poles.forEach(function (p, pi) {
      var d = Math.abs(y - p.y);
      if (d >= bestD) return;
      var lo = p.x1 + half, hi = p.x2 - half;
      if (lo > hi) return;
      // 重ならない位置を、離した x に最も近いものから探す
      var spans = self.hung.filter(function (h) { return h.pole === pi; }).map(function (h) {
        var hh = itemWidth(h.type) / 2;
        return [h.x - hh + OVERLAP / 2, h.x + hh - OVERLAP / 2];
      });
      var cands = [Math.min(hi, Math.max(lo, x))];
      spans.forEach(function (s) { cands.push(s[0] - half, s[1] + half); });
      var pick = null, pd = Infinity;
      cands.forEach(function (cx) {
        if (cx < lo - 0.01 || cx > hi + 0.01) return;
        var ok = spans.every(function (s) { return cx + half <= s[0] + 0.01 || cx - half >= s[1] - 0.01; });
        if (ok && Math.abs(cx - x) < pd) { pd = Math.abs(cx - x); pick = cx; }
      });
      if (pick !== null && pd <= 90) { best = { pole: pi, x: pick }; bestD = d; }
    });
    return best;
  };

  Game.prototype.sfx = function (name, arg) { if (this.sound) this.sound(name, arg); };

  Game.prototype.floater = function (text, x, y, color) {
    this.floaters.push({ text: text, x: x, y: y, born: this.time, color: color });
  };

  // ---------- 入力 ----------
  Game.prototype.pointerDown = function (x, y, id) {
    if (this.screen === 'start') { if (inRect(START_BTN, x, y)) this.start(); return; }
    if (this.screen !== 'playing') {
      if (this.time - this.endAt > 0.6 && inRect(RETRY_BTN, x, y)) this.start();
      return;
    }
    if (Events.pointerDown(this, x, y, id)) return;
    if (this.drag || this.next >= this.queue.length) return;
    var b = LAYOUT.basket;
    if (Math.abs(x - b.x) <= PICK_RADIUS_X && y >= b.y - b.h - 90 && y <= b.y + 20) {
      var q = this.queue[this.next];
      this.drag = { item: q, x: x, y: y - DRAG_LIFT, startX: x, startY: y, pointerId: id };
      this.next++;
    }
  };

  Game.prototype.pointerMove = function (x, y, id) {
    if (this.screen === 'playing' && Events.pointerMove(this, x, y, id)) return;
    if (!this.drag || (id !== undefined && this.drag.pointerId !== undefined && id !== this.drag.pointerId)) return;
    this.drag.x = x; this.drag.y = y - DRAG_LIFT;
  };

  Game.prototype.pointerUp = function (x, y, id) {
    if (this.screen === 'playing' && Events.pointerUp(this, x, y, id)) { this.checkEnd(); return; }
    var d = this.drag;
    if (!d || (id !== undefined && d.pointerId !== undefined && id !== d.pointerId)) return;
    this.drag = null;
    var moved = Math.hypot(x - d.startX, y - d.startY);
    if (d.item.partner) { Events.dropPartner(this, d); this.checkEnd(); return; }   // 片方だけ靴下の相方
    var slot = this.findSlot(d.item, d.x, d.y);
    if (slot) {
      this.hung.push({ type: d.item.type, variant: d.item.variant, pole: slot.pole, x: slot.x,
        phase: (this.hung.length * 1.37) % 6.28, born: this.time });
      Logic.hangSuccess(this.state);
      var s = this.state, big = s.combo % s.config.comboStep === 0, lv = big ? s.combo / s.config.comboStep : 0;
      this.floater(big ? 'スッキリ！ ' + s.combo + 'コンボ' : 'ぴたっ', slot.x, LAYOUT.poles[slot.pole].y - 30, big ? '#e65100' : '#2e7d32');
      Fx.burst(this.bursts, slot.x, LAYOUT.poles[slot.pole].y + 10, lv, this.time);
      if (s.combo >= 2) this.comboPop = this.time;
      if (big) { this.flashAt = this.time; this.flashLv = lv; this.sfx('combo', lv); } else this.sfx('hang');
      Events.afterHang(this, d.item);   // クリア直前なら「まだある」
    } else {
      this.next--;                       // カゴに戻る
      if (moved > 24) {                  // ちょっと触っただけ（タップ）は罰なし
        Logic.hangMiss(this.state);
        this.shake = 0.4;
        this.floater('落ちた…', d.x, d.y, '#c62828');
        this.sfx('miss');
      }
    }
    this.checkEnd();
  };

  Game.prototype.checkEnd = function () {
    if (this.screen !== 'playing') return;
    var st = Logic.judge(this.state);
    if (st !== 'playing') { this.screen = st; this.endAt = this.time; this.drag = null; this.sfx(st === 'cleared' ? 'clear' : 'fail'); }
  };

  Game.prototype.update = function (dt) {
    this.time += dt;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt);
    var self = this;
    this.floaters = this.floaters.filter(function (f) { return self.time - f.born < 1; });
    if (this.screen === 'playing') {
      Logic.tick(this.state, dt, function () { return 1; });   // 雨タイマーだけ進める（イベントは Events が抽選）
      Events.update(this, dt);
      if (!this.rainStarted && Fx.progress(this.state) >= Fx.RAIN_START) { this.rainStarted = true; this.sfx('rain'); }
      this.checkEnd();
    }
  };

  // ---------- 描画 ----------
  function text(c, s, x, y, size, color, align, stroke) {
    c.font = 'bold ' + size + 'px "Hiragino Sans","Yu Gothic","Noto Sans CJK JP","Noto Sans JP",sans-serif'; c.textAlign = align || 'center'; c.textBaseline = 'middle';
    c.lineJoin = 'round';
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = Math.max(3, size / 5); c.strokeText(s, x, y); }
    c.fillStyle = color; c.fillText(s, x, y);
  }
  function button(c, r, label) {
    Render.rrect(c, r.x, r.y, r.w, r.h, 14); c.fillStyle = '#e8564a'; c.fill();
    c.strokeStyle = '#fff'; c.lineWidth = 3; c.stroke();
    text(c, label, r.x + r.w / 2, r.y + r.h / 2 + 1, 26, '#fff');
  }
  function bar(c, x, y, w, h, ratio, color, back) {
    Render.rrect(c, x, y, w, h, h / 2); c.fillStyle = back; c.fill();
    if (ratio > 0) { Render.rrect(c, x, y, Math.max(h, w * ratio), h, h / 2); c.fillStyle = color; c.fill(); }
    Render.rrect(c, x, y, w, h, h / 2); c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 2; c.stroke();
  }

  Game.prototype.drawHud = function (c) {
    var s = this.state, cfg = s.config, shake = this.shake > 0 ? Math.sin(this.time * 80) * 3 : 0;
    c.save();
    c.fillStyle = 'rgba(30,34,42,0.78)'; c.fillRect(0, 0, 480, 66);
    // 残り枚数
    text(c, 'のこり', 14, 16, 12, '#cfd6df', 'left');
    text(c, String(cfg.target - s.hung), 14 + 40, 42, 34, '#fff', 'center');
    text(c, '枚', 14 + 66, 46, 14, '#cfd6df', 'left');
    // 雨までのタイマー
    var tr = s.timeLeft / cfg.rainTime, urgent = s.timeLeft < 10;
    text(c, '☂ 雨まで ' + Math.ceil(s.timeLeft) + '秒', 120, 16, 12, urgent ? '#ff8a80' : '#cfd6df', 'left');
    bar(c, 120, 28, 160, 16, tr, urgent ? '#e53935' : '#4aa3df', '#39404b');
    // イライラゲージ
    var gr = s.gauge / cfg.gaugeMax, gc = gr > 0.7 ? '#e53935' : gr > 0.4 ? '#f0a020' : '#6bbf59';
    text(c, 'イライラ', 304 + shake, 16, 12, gr > 0.7 ? '#ff8a80' : '#cfd6df', 'left');
    bar(c, 304 + shake, 28, 160, 16, gr, gc, '#39404b');
    if (s.combo >= 2) {
      var pa = Math.max(0, 1 - (this.time - this.comboPop) / 0.35), sc = 1 + 0.6 * pa;   // 干せるたび弾む
      c.save(); c.translate(464, 56); c.scale(sc, sc);
      text(c, s.combo + ' コンボ', 0, 0, 12 + Math.min(4, s.combo / 3 | 0), s.combo >= s.config.comboStep ? '#ffb300' : '#ffd54f', 'right');
      c.restore();
    }
    c.restore();
  };

  Game.prototype.drawOverlay = function (c) {
    var s = this.state;
    c.save();
    if (this.screen === 'start') {
      c.fillStyle = 'rgba(20,25,35,0.62)'; c.fillRect(0, 0, 480, 720);
      text(c, 'イライラ洗濯物', 240, 190, 46, '#fff', 'center', '#2b2f36');
      text(c, '雨が降る前に、全部干しきれ！', 240, 250, 18, '#ffe9a8', 'center', '#2b2f36');
      ['カゴから洗濯物をドラッグして、', '竿の近くで離すと洗濯バサミで留まります。', '落とすとイライラがたまり、',
       'ゲージが満タンになるか雨が降ったら失敗。'].forEach(function (l, i) {
        text(c, l, 240, 318 + i * 28, 16, '#fff', 'center', '#2b2f36');
      });
      button(c, START_BTN, 'スタート');
    } else if (this.screen === 'cleared' || this.screen === 'failed') {
      var ok = this.screen === 'cleared';
      c.fillStyle = ok ? 'rgba(255,248,225,0.72)' : 'rgba(20,25,35,0.72)'; c.fillRect(0, 0, 480, 720);
      text(c, ok ? 'ぜんぶ干せた！' : (s.gauge >= s.config.gaugeMax ? 'イライラ爆発！' : '雨が降ってきた…'),
        240, 190, 44, ok ? '#e8564a' : '#fff', 'center', ok ? '#fff' : '#2b2f36');
      if (ok) {
        text(c, '評価', 240, 262, 16, '#6b5b3a');
        text(c, '「' + Logic.rating(s) + '」', 240, 308, 30, '#2b2f36', 'center', '#fff');
        text(c, '残り ' + Math.ceil(s.timeLeft) + '秒 / イライラ ' + Math.round(s.gauge) + ' / 最大 ' + s.maxCombo + 'コンボ',
          240, 366, 16, '#4a4030');
      } else {
        text(c, s.hung + ' / ' + s.config.target + ' 枚 干せました', 240, 275, 20, '#fff', 'center', '#2b2f36');
        text(c, 'もう一度、落ち着いて…', 240, 320, 16, '#ffe9a8', 'center', '#2b2f36');
      }
      button(c, RETRY_BTN, ok ? 'もう一度' : 'リトライ');
    }
    c.restore();
  };

  Game.prototype.draw = function (c) {
    var self = this, t = this.time, s = this.state;
    var p = this.screen === 'start' ? 0 : Fx.progress(s), cl = Fx.cloudAt(p);
    var items = this.hung.map(function (h) {
      var age = t - h.born, pop = age < 0.25 ? -14 * Math.pow(1 - age / 0.25, 2) : 0;
      return { type: h.type, variant: h.variant, pole: h.pole, x: h.x, phase: h.phase, dy: pop + (h.loose ? 12 : 0), skipPeg: h.skipPeg };
    });
    var next = this.next < this.queue.length ? this.queue[this.next] : null;
    var b = LAYOUT.basket;
    Render.drawScene(c, t, {
      items: items,
      cloud: this.screen === 'start' ? undefined : (cl.visible ? cl : null),
      beforeBasket: function (cx, io) {
        // 次の洗濯物がカゴの縁から顔を出す
        if (next && !next.tangled && self.screen !== 'start') {
          Laundry.drawItem(cx, { type: next.type, variant: next.variant, x: b.x, y: b.y - b.h - 18, phase: 0.5 }, t, io);
        }
      },
      after: function (cx, io) {
        if (self.screen !== 'start') Fx.drawDark(cx, p);
        if (self.screen === 'playing') { Events.draw(self, cx); self.drawDrag(cx, io); Events.drawHold(self, cx); }
        if (self.screen !== 'start') { Fx.drawRain(cx, p, t); Fx.drawVignette(cx, p, t); }
        Fx.drawFlash(cx, self.flashAt, t, self.flashLv);
        Fx.drawBursts(cx, self.bursts, t);
        self.drawHud(cx);
        self.floaters.forEach(function (f) {
          var a = 1 - (t - f.born);
          cx.save(); cx.globalAlpha = Math.max(0, Math.min(1, a * 1.5));
          text(cx, f.text, f.x, f.y - (t - f.born) * 30, 20, f.color, 'center', '#fff');
          cx.restore();
        });
        if (self.screen === 'playing' && !self.drag && self.next < self.queue.length && s.hung === 0 && !self.event && t < 600) {
          text(cx, '↑ カゴの洗濯物をドラッグ', b.x, b.y - b.h - 110, 15, '#fff', 'center', '#2b2f36');
        }
        self.drawOverlay(cx);
      }
    });
  };

  Game.prototype.drawDrag = function (c, io) {
    var d = this.drag;
    if (!d) return;
    var slot = this.findSlot(d.item, d.x, d.y);
    if (slot) {   // 留まる位置を示す
      var p = LAYOUT.poles[slot.pole], w = itemWidth(d.item.type);
      c.save(); c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = 3; c.setLineDash([6, 5]);
      Render.rrect(c, slot.x - w / 2, p.y - 12, w, 24, 8); c.stroke(); c.restore();
    }
    Laundry.drawItem(c, { type: d.item.type, variant: d.item.variant, x: d.x, y: d.y, phase: 0.5 }, this.time,
      { peg: io.peg, gain: 1.6 });
  };

  return { Game: Game, QUEUE: QUEUE, START_BTN: START_BTN, RETRY_BTN: RETRY_BTN, SNAP_Y: SNAP_Y, itemWidth: itemWidth };
}));
