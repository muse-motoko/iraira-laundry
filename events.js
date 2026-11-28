/* イライラ洗濯物 - イライライベント1〜7（sock / shirt / hanger / clothespin / gust / sheet / lastOne、UMD）
   状態は game.event に1つだけ持つ（同時に起きるイベントは1つ）。
   対処できればペナルティなし（少しスッキリ）。時間切れ・落下で logic.js の EVENTS の delta を加算する。
   絵文字は使わず、吹き出しのアイコンは Canvas のパスで自前描画する。座標は論理サイズ 480x720。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./logic.js'), require('./laundry.js'), require('./render.js'));
  } else root.IrairaEvents = factory(root.IrairaLogic, root.IrairaLaundry, root.IrairaRender);
}(typeof self !== 'undefined' ? self : this, function (Logic, Laundry, Render) {
  'use strict';

  var LAYOUT = Render.LAYOUT;
  var IMPLEMENTED = ['sock', 'shirt', 'hanger', 'clothespin', 'gust', 'sheet', 'lastOne'];
  var LIMIT = { sock: 14, shirt: 14, hanger: 10, gust: 14, sheet: 14, lastOne: 14 };    // 対処できる制限時間（秒）
  var WARN = 1.2;          // バサミが光ってから落ち始めるまで
  var GRAVITY = 760;       // 落下の加速度（px/s^2）
  var LAND_Y = 586;        // 床に落ちる高さ
  var RELIEF = { sock: -4, shirt: -4, hanger: -4, clothespin: -2, spare: -2, gust: -4, sheet: -4, lastOne: -3 };
  var CARD = { x: 56, y: 404, w: 190, h: 158 };        // シャツ手直しの台
  var SHIRT_AT = { x: 151, y: 414 };
  var KNOT = { x: 151, y: 480 };                       // 袖の結び目
  var TRAY = { x: 384, y: 566, w: 88, h: 48 };         // カゴ脇の予備バサミ
  var BASKET_AREA = function () { var b = LAYOUT.basket; return { x0: b.x - 80, x1: b.x + 80, y0: b.y - b.h - 90, y1: b.y + 20 }; };
  var GUST_SHIFT = 44, GUST_OK = 26;                  // 突風：ずれる量／元の位置とみなす距離
  var SHEET_NEED = 300, SHEET_TURNS = 3;               // シーツ：ほどくのに必要なドラッグ量（px）／巻き数
  var REVEAL = 0.9;                                    // 「まだある」演出の長さ（秒）
  var TAP_MAX = 14, UNTIE_DIST = 46, SWING_LEN = 35, SWINGS = 3;

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function inBox(r, x, y) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }
  function inBasket(x, y) { var a = BASKET_AREA(); return x >= a.x0 && x <= a.x1 && y >= a.y0 && y <= a.y1; }
  function defOf(id) { return Logic.EVENTS.filter(function (e) { return e.id === id; })[0]; }
  function sockW() { var d = Laundry.DEFS.sock; return d.w * (d.scale || 1); }

  // 竿に干した洗濯物の、1つ目の洗濯バサミの位置
  function pegPos(h) {
    var d = Laundry.DEFS[h.type], sc = d.scale || 1;
    return { x: h.x + d.pegs[0] * sc, y: LAYOUT.poles[h.pole].y + 3 + 6 * sc + (h.loose ? 12 : 0) };
  }

  // ---------- 開始 ----------
  // 干した靴下の隣で、同じ柄の靴下が干せる空きを探す
  function sockCandidates(game) {
    var out = [];
    game.hung.forEach(function (h) {
      if (h.type !== 'sock') return;
      [1, -1].some(function (dir) {
        var cx = h.x + dir * sockW();
        var s = game.findSlot({ type: 'sock' }, cx, LAYOUT.poles[h.pole].y);
        // 隣（隙間があれば少しずれた位置）に干せるなら候補
        if (s && s.pole === h.pole && Math.abs(s.x - h.x) >= sockW() - 20 && Math.abs(s.x - h.x) <= 130) { out.push({ h: h, pole: h.pole, x: s.x }); return true; }
        return false;
      });
    });
    return out;
  }
  function shirtIndex(game) {
    for (var i = game.next; i < game.queue.length; i++) {
      if (game.queue[i].type === 'shirt' || game.queue[i].type === 'tshirt') return i;
    }
    return -1;
  }
  function pegged(game) { return game.hung.filter(function (h) { return Laundry.DEFS[h.type].pegs && !h.loose; }); }

  function itemHalf(h) { return Laundry.DEFS[h.type].w * (Laundry.DEFS[h.type].scale || 1) / 2; }
  function sheetHandle(ev) { return { x: ev.x + 50, y: LAYOUT.poles[ev.pole].y + 118 }; }

  // 追加の1枚（ハンカチ）が干せる空きが竿にあるか（なければ「まだある」は起こさない）
  function hasRoomFor(game, type) {
    return LAYOUT.poles.some(function (p) {
      for (var x = p.x1; x <= p.x2; x += 8) if (game.findSlot({ type: type }, x, p.y)) return true;
      return false;
    });
  }

  function canStart(game, id) {
    if (game.event || game.screen !== 'playing') return false;
    if (id === 'sock') return !game.drag && sockCandidates(game).length > 0;
    if (id === 'shirt') return !game.drag && shirtIndex(game) >= 0;
    if (id === 'hanger') return !game.drag && game.next < game.queue.length;
    if (id === 'clothespin') return pegged(game).length > 0;
    if (id === 'gust') return !game.drag && game.hung.length > 0;
    if (id === 'sheet') return !game.drag;
    // 最後の1枚を干した直後（クリア直前）にだけ起きる。抽選では起きない
    if (id === 'lastOne') return !game.drag && !game.lastOneUsed && game.next >= game.queue.length && game.state.hung >= game.state.config.target && hasRoomFor(game, 'hanky');
    return false;
  }

  function pick(game, list) { return list[Math.min(list.length - 1, Math.floor(game.rng() * list.length))]; }

  function start(game, id) {
    if (!canStart(game, id)) return null;
    var ev = { id: id, def: defOf(id), age: 0 };
    if (id === 'sock') {
      var c = pick(game, sockCandidates(game));
      ev.pole = c.pole; ev.x = c.x; ev.variant = c.h.variant;
      game.queue.splice(game.next, 0, { type: 'sock', variant: c.h.variant, partner: true });
    } else if (id === 'shirt') {
      var i = shirtIndex(game), it = game.queue.splice(i, 1)[0];
      it.tangled = true;
      game.queue.splice(game.next, 0, it);
      ev.item = it; ev.flipped = false; ev.untied = false; ev.hold = null;
    } else if (id === 'hanger') {
      ev.swings = 0; ev.seg = 0; ev.dir = 0; ev.hold = null;
    } else if (id === 'gust') {
      startGust(game, ev);
    } else if (id === 'sheet') {
      startSheet(game, ev);
    } else if (id === 'lastOne') {
      game.lastOneUsed = true;
      if (game.state.status === 'cleared') game.state.status = 'playing';   // 「クリア」を取り消す
      game.state.config.target += 1;
      ev.item = { type: 'hanky', lastOne: true };
      game.queue.push(ev.item);
      ev.hold = null;
    } else {
      var h = pick(game, pegged(game)), p = pegPos(h);
      h.skipPeg = 0;
      ev.target = h; ev.phase = 'warn'; ev.x0 = p.x; ev.px = p.x; ev.py = p.y; ev.vy = 0; ev.hold = null;
    }
    game.event = ev;
    return ev;
  }

  // 突風：干した洗濯物を最大2枚、隣に向かって（くっつくように）ずらす
  function startGust(game, ev) {
    var pool = game.hung.slice(), n = Math.min(2, pool.length);
    ev.items = [];
    while (ev.items.length < n) {
      var h = pool.splice(Math.min(pool.length - 1, Math.floor(game.rng() * pool.length)), 1)[0], p = LAYOUT.poles[h.pole];
      var near = null;
      game.hung.forEach(function (o) { if (o !== h && o.pole === h.pole && (!near || Math.abs(o.x - h.x) < Math.abs(near.x - h.x))) near = o; });
      var dir = near ? (near.x >= h.x ? 1 : -1) : (game.rng() < 0.5 ? -1 : 1), half = itemHalf(h);
      var nx = clamp(h.x + dir * GUST_SHIFT, p.x1 + half, p.x2 - half);
      if (Math.abs(nx - h.x) < 20) nx = clamp(h.x - dir * GUST_SHIFT, p.x1 + half, p.x2 - half);
      h.ox = h.x; h.x = nx; ev.items.push(h);
    }
    ev.hold = null;
  }

  // シーツ：空いている竿の空きにぐるぐる巻き付く
  function startSheet(game, ev) {
    ev.pole = game.rng() < 0.5 ? 0 : 1;
    var best = 240, bd = -1, x;
    for (x = 110; x <= 370; x += 20) {
      var d = 999;
      game.hung.forEach(function (h) { if (h.pole === ev.pole) d = Math.min(d, Math.abs(x - h.x) - itemHalf(h)); });
      if (d > bd) { bd = d; best = x; }
    }
    ev.x = best; ev.prog = 0; ev.hold = null;
    var hd = sheetHandle(ev); ev.hx = hd.x; ev.hy = hd.y;
  }

  // 干し終わった直後に呼ぶ：クリア直前なら「まだある」。追加の1枚が干せたらイベント解消
  function afterHang(game, item) {
    var ev = game.event;
    if (ev && ev.id === 'lastOne' && item && item.lastOne) { finish(game, ev, 'ほんとに全部！', 240, 430); return; }
    if (game.state.status === 'cleared' && game.state.config.eventChance > 0 && !ev && canStart(game, 'lastOne') && game.rng() < game.state.config.eventChance) start(game, 'lastOne');
  }

  // ---------- 終了 ----------
  function finish(game, ev, text, x, y) {
    if (text) game.floater(text, x, y, '#2e7d32');
    if (ev.id === 'gust') ev.items.forEach(function (h) { delete h.ox; delete h.fixed; });
    if (RELIEF[ev.id]) Logic.applyEvent(game.state, { id: 'relief', delta: RELIEF[ev.id] });
    game.event = null;
  }
  function fail(game, ev) {
    if (ev.id === 'sock') {
      if (game.drag && game.drag.item.partner) { game.drag = null; }
      else if (game.queue[game.next] && game.queue[game.next].partner) game.queue.splice(game.next, 1);
    }
    if (ev.id === 'shirt') ev.item.tangled = false;
    if (ev.id === 'gust') ev.items.forEach(function (h) { if (!h.fixed) h.x = h.ox; delete h.ox; delete h.fixed; });   // 風がやんで元に戻る
    Logic.applyEvent(game.state, ev.def);
    game.shake = 0.4;
    game.floater('あぁもう！', 240, 420, '#c62828');
    game.event = null;
  }

  // ---------- 毎フレーム ----------
  function update(game, dt) {
    var ev = game.event;
    if (!ev) {
      var cfg = game.state.config;
      if (!(cfg.eventChance > 0) || game.state.timeLeft < 6) return;
      game.evClock += dt;
      while (game.evClock >= cfg.eventInterval) {
        game.evClock -= cfg.eventInterval;
        if (game.rng() >= cfg.eventChance) continue;
        var list = Logic.EVENTS.filter(function (e) { return e.id !== 'lastOne' && canStart(game, e.id); });
        if (list.length && start(game, Logic.pickEvent(game.rng, list).id)) break;
      }
      return;
    }
    ev.age += dt;
    if (ev.id !== 'clothespin') { if (ev.age >= LIMIT[ev.id]) fail(game, ev); return; }
    if (ev.phase === 'warn' && ev.age >= WARN) { ev.phase = 'fall'; ev.vy = 0; ev.hold = null; }
    else if (ev.phase === 'fall') {
      ev.vy += GRAVITY * dt; ev.py += ev.vy * dt;
      if (ev.py >= LAND_Y) {       // 落ちた：イライラ加算、洗濯物がだらんと下がる
        ev.py = LAND_Y; ev.phase = 'fell'; ev.target.loose = true;
        Logic.applyEvent(game.state, ev.def);
        game.shake = 0.4; game.floater('落ちた！', ev.px, LAND_Y - 40, '#c62828');
      }
    }
  }

  // ---------- 入力（消費したら true）----------
  function pointerDown(game, x, y, id) {
    var ev = game.event;
    if (!ev) return false;
    if (ev.id === 'shirt') {
      if (inBox(CARD, x, y)) { ev.hold = { id: id, sx: x, sy: y, onKnot: !ev.untied && Math.hypot(x - KNOT.x, y - KNOT.y) <= 34 }; return true; }
      if (inBasket(x, y)) { game.floater('先にシャツを直そう', 300, 480, '#c62828'); return true; }
    } else if (ev.id === 'hanger') {
      if (inBasket(x, y)) { ev.hold = { id: id, lx: x }; return true; }
    } else if (ev.id === 'gust') {
      var hit = null;
      ev.items.forEach(function (h) {
        var py = LAYOUT.poles[h.pole].y;
        if (!h.fixed && Math.abs(x - h.x) <= itemHalf(h) + 8 && y >= py - 26 && y <= py + 110) hit = h;
      });
      if (hit) { ev.hold = { id: id, h: hit, off: x - hit.x }; return true; }
      if (inBasket(x, y)) { game.floater('先にずれを直そう', 300, 480, '#c62828'); return true; }
    } else if (ev.id === 'sheet') {
      if (Math.hypot(x - ev.hx, y - ev.hy) <= 46) { ev.hold = { id: id, lx: x, ly: y }; return true; }
      if (inBasket(x, y)) { game.floater('先にシーツをほどこう', 300, 480, '#c62828'); return true; }
    } else if (ev.id === 'lastOne') {
      if (ev.age < REVEAL && inBasket(x, y)) return true;     // 演出中はカゴに触れない
    } else if (ev.id === 'clothespin') {
      if ((ev.phase === 'warn' || ev.phase === 'fall') && Math.hypot(x - ev.px, y - ev.py) <= 48) {
        ev.target.skipPeg = undefined;
        finish(game, ev, 'ナイスキャッチ！', ev.px, ev.py - 30);
        return true;
      }
      if (ev.phase === 'fell' && inBox({ x: TRAY.x - 6, y: TRAY.y - 24, w: TRAY.w + 12, h: TRAY.h + 40 }, x, y)) {
        ev.hold = { id: id, x: x, y: y }; return true;
      }
    }
    return false;
  }

  function mine(ev, id) { return ev && ev.hold && (id === undefined || ev.hold.id === undefined || ev.hold.id === id); }

  function pointerMove(game, x, y, id) {
    var ev = game.event;
    if (!mine(ev, id)) return false;
    var hd = ev.hold;
    if (ev.id === 'shirt') {
      if (hd.onKnot && !ev.untied && Math.hypot(x - hd.sx, y - hd.sy) >= UNTIE_DIST) {
        ev.untied = true; game.floater('ほどけた！', KNOT.x, KNOT.y - 20, '#2e7d32'); shirtCheck(game, ev);
      }
    } else if (ev.id === 'hanger') {
      var dx = x - hd.lx; hd.lx = x;
      if (dx !== 0) {
        var s = dx > 0 ? 1 : -1;
        if (ev.dir === 0 || s === ev.dir) { ev.dir = s; ev.seg += Math.abs(dx); }
        else { if (ev.seg >= SWING_LEN) ev.swings++; ev.dir = s; ev.seg = Math.abs(dx); }
        if (ev.seg >= SWING_LEN && ev.swings >= SWINGS - 1) { ev.swings = SWINGS; }
        if (ev.swings >= SWINGS) finish(game, ev, 'はずれた！', 300, 470);
      }
    } else if (ev.id === 'gust') {
      var pl = LAYOUT.poles[hd.h.pole], hf = itemHalf(hd.h);
      hd.h.x = clamp(x - hd.off, pl.x1 + hf, pl.x2 - hf);
    } else if (ev.id === 'sheet') {
      ev.prog += Math.hypot(x - hd.lx, y - hd.ly); hd.lx = x; hd.ly = y;
      ev.hx = clamp(x, 20, 460); ev.hy = clamp(y, LAYOUT.poles[ev.pole].y + 40, 560);
      if (ev.prog >= SHEET_NEED) { ev.hold = null; finish(game, ev, 'ほどけた！', ev.x, LAYOUT.poles[ev.pole].y + 30); }
    } else if (ev.id === 'clothespin') { hd.x = x; hd.y = y; }
    return true;
  }

  function shirtCheck(game, ev) {
    if (ev.flipped && ev.untied) { ev.item.tangled = false; finish(game, ev, 'きれいになった！', SHIRT_AT.x, SHIRT_AT.y + 40); }
  }

  function pointerUp(game, x, y, id) {
    var ev = game.event;
    if (!mine(ev, id)) return false;
    var hd = ev.hold;
    ev.hold = null;
    if (ev.id === 'shirt') {
      if (Math.hypot(x - hd.sx, y - hd.sy) <= TAP_MAX && !ev.flipped) {
        ev.flipped = true; game.floater('裏返した！', SHIRT_AT.x, SHIRT_AT.y + 20, '#2e7d32'); shirtCheck(game, ev);
      }
    } else if (ev.id === 'gust') {
      if (Math.abs(hd.h.x - hd.h.ox) <= GUST_OK) {
        hd.h.x = hd.h.ox; hd.h.fixed = true; game.floater('元に戻した！', hd.h.x, LAYOUT.poles[hd.h.pole].y - 20, '#2e7d32');
        if (ev.items.every(function (h) { return h.fixed; })) finish(game, ev, 'ぜんぶ戻った！', 240, 430);
      }
    } else if (ev.id === 'sheet') {
      var rest = sheetHandle(ev); ev.hx = rest.x; ev.hy = rest.y;     // 手を離すと端はぶらんと戻る（巻きは戻らない）
    } else if (ev.id === 'clothespin' && ev.phase === 'fell') {
      var p = pegPos(ev.target);
      if (Math.abs(x - p.x) <= 60 && Math.abs(y - p.y) <= 90) { ev.target.loose = false; ev.target.skipPeg = undefined; finish(game, ev, 'つけ直した！', p.x, p.y - 20); }
    }
    return true;
  }

  // 靴下の相方をドロップ：置けたら true（相方の消費）。置けなければカゴに戻す（罰なし）
  function dropPartner(game, d) {
    var ev = game.event, slot = game.findSlot(d.item, d.x, d.y);
    if (ev && ev.id === 'sock' && slot && slot.pole === ev.pole && Math.abs(slot.x - ev.x) <= 60) {
      game.hung.push({ type: 'sock', variant: ev.variant, pole: ev.pole, x: ev.x, phase: 2.1, born: game.time });
      finish(game, ev, 'そろった！', ev.x, LAYOUT.poles[ev.pole].y - 30);
      return true;
    }
    game.next--;
    game.floater('隣の「？」へ', d.x, d.y, '#c62828');
    return false;
  }

  // ---------- 描画 ----------
  var FONT = '"Hiragino Sans","Yu Gothic","Noto Sans CJK JP","Noto Sans JP",sans-serif';
  function text(c, s, x, y, size, color, align, stroke) {
    c.font = 'bold ' + size + 'px ' + FONT; c.textAlign = align || 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = Math.max(3, size / 5); c.strokeText(s, x, y); }
    c.fillStyle = color; c.fillText(s, x, y);
  }

  // アイコン（32x32 程度、中心 (0,0)）。絵文字ではなくパスで描く
  var ICONS = {
    sock: function (c) {
      c.beginPath(); c.moveTo(-8, -14); c.lineTo(4, -14); c.lineTo(4, 2); c.lineTo(13, 8); c.lineTo(13, 14); c.lineTo(-8, 14); c.closePath();
      c.fillStyle = '#e8564a'; c.fill(); c.strokeStyle = '#7a2a22'; c.lineWidth = 2; c.stroke();
      c.fillStyle = '#fff'; c.fillRect(-8, -9, 12, 3); c.fillRect(-8, -3, 12, 3);
      text(c, '?', 14, -8, 22, '#2b2f36', 'center', '#fff');
    },
    shirt: function (c) {
      c.beginPath();
      [[-6, -13], [6, -13], [15, -6], [11, 2], [7, -2], [7, 14], [-7, 14], [-7, -2], [-11, 2], [-15, -6]].forEach(function (p, i) { if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); });
      c.closePath(); c.fillStyle = '#7fb2e5'; c.fill(); c.strokeStyle = '#2b4a7a'; c.lineWidth = 2; c.stroke();
      c.setLineDash([3, 3]); c.beginPath(); c.moveTo(0, -12); c.lineTo(0, 14); c.moveTo(-7, -2); c.lineTo(-7, 14); c.stroke(); c.setLineDash([]);
      c.strokeStyle = '#e53935'; c.lineWidth = 3; c.beginPath(); c.arc(-1, 5, 5, 0, 6.28); c.stroke();
    },
    hanger: function (c) {
      c.strokeStyle = '#e53935'; c.lineWidth = 3; c.lineCap = 'round'; c.lineJoin = 'round';
      c.beginPath(); c.arc(0, -10, 4.5, Math.PI * 0.9, Math.PI * 2.4); c.stroke();
      c.beginPath(); c.moveTo(0, -5); c.lineTo(0, -2); c.lineTo(-15, 9); c.lineTo(15, 9); c.lineTo(0, -2); c.stroke();
      c.strokeStyle = '#b71c1c'; c.lineWidth = 2; c.beginPath(); c.moveTo(-17, -6); c.lineTo(-9, 2); c.moveTo(17, -6); c.lineTo(9, 2); c.stroke();
    },
    gust: function (c) {
      c.strokeStyle = '#1e88e5'; c.lineWidth = 3; c.lineCap = 'round'; c.lineJoin = 'round';
      c.beginPath(); c.moveTo(-15, -7); c.lineTo(5, -7); c.arc(5, -11, 4, Math.PI / 2, -Math.PI * 0.9, true); c.stroke();
      c.beginPath(); c.moveTo(-15, 2); c.lineTo(11, 2); c.arc(11, 7, 5, -Math.PI / 2, Math.PI * 0.9); c.stroke();
      c.beginPath(); c.moveTo(-15, 11); c.lineTo(2, 11); c.stroke();
      c.strokeStyle = '#e53935'; c.beginPath(); c.moveTo(8, -13); c.lineTo(16, -9); c.lineTo(8, -5); c.stroke();
    },
    sheet: function (c) {
      c.strokeStyle = '#5f86b0'; c.lineWidth = 2; c.fillStyle = '#e3eefa';
      Render.rrect(c, -15, -6, 30, 12, 3); c.fill(); c.stroke();
      [-9, -3, 3, 9].forEach(function (x) { c.beginPath(); c.moveTo(x - 2, -6); c.lineTo(x + 3, 6); c.stroke(); });
      c.strokeStyle = '#e53935'; c.lineWidth = 3; c.lineCap = 'round';
      c.beginPath(); c.arc(0, 0, 14, Math.PI * 0.15, Math.PI * 1.7); c.stroke();
      c.beginPath(); c.moveTo(-6, -17); c.lineTo(-13, -10); c.lineTo(-4, -8); c.stroke();
    },
    lastOne: function (c) {
      c.fillStyle = '#c98a4b'; c.strokeStyle = '#6b4a2b'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(-15, -1); c.lineTo(15, -1); c.lineTo(11, 14); c.lineTo(-11, 14); c.closePath(); c.fill(); c.stroke();
      c.fillStyle = '#e3eefa'; c.strokeStyle = '#5f86b0'; c.beginPath(); c.moveTo(-9, -1); c.lineTo(-5, -9); c.lineTo(5, -9); c.lineTo(9, -1); c.closePath(); c.fill(); c.stroke();
      text(c, '!', 0, -12, 22, '#e53935', 'center', '#fff');
    },
    clothespin: function (c) {
      Render.drawPeg(c, 0, 0, 'wood');
      c.strokeStyle = '#e53935'; c.lineWidth = 3; c.lineCap = 'round';
      c.beginPath(); c.moveTo(-14, -8); c.lineTo(-14, 10); c.moveTo(14, -8); c.lineTo(14, 10); c.stroke();
      c.beginPath(); c.moveTo(-18, 5); c.lineTo(-14, 11); c.lineTo(-10, 5); c.moveTo(10, 5); c.lineTo(14, 11); c.lineTo(18, 5); c.stroke();
    }
  };

  // 頭上の吹き出し。(tx, ty) は指し示す点
  function bubble(c, tx, ty, label, icon, t, color) {
    var w = 66 + label.length * 17, h = 46, bob = Math.sin(t * 6) * 2;
    var cx = clamp(tx, w / 2 + 6, 474 - w / 2), top = ty - 16 - h + bob;
    var tailX = clamp(tx, cx - w / 2 + 22, cx + w / 2 - 22);
    c.save(); c.lineWidth = 3; c.strokeStyle = color; c.fillStyle = '#fff'; c.lineJoin = 'round';
    Render.rrect(c, cx - w / 2, top, w, h, 15); c.fill(); c.stroke();
    c.beginPath(); c.moveTo(tailX - 9, top + h - 1); c.lineTo(tx, ty + bob); c.lineTo(tailX + 9, top + h - 1); c.fillStyle = '#fff'; c.fill(); c.stroke();
    c.fillStyle = '#fff'; c.fillRect(tailX - 7, top + h - 4, 14, 6);
    c.translate(cx - w / 2 + 28, top + h / 2); c.scale(0.9, 0.9); ICONS[icon](c);
    c.restore();
    text(c, label, cx - w / 2 + 50, top + h / 2 + 1, 17, '#2b2f36', 'left');
  }

  function ring(c, x, y, r, t, color) {
    c.save(); c.strokeStyle = color; c.lineWidth = 4; c.setLineDash([7, 5]); c.lineDashOffset = -t * 30;
    c.beginPath(); c.arc(x, y, r + Math.sin(t * 7) * 3, 0, 6.28); c.stroke();
    c.globalAlpha = 0.2; c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, 6.28); c.fill(); c.restore();
  }

  // 矢印（動いて見える）。(x1,y1) から (x2,y2) へ
  function arrow(c, x1, y1, x2, y2, t, color) {
    var a = Math.atan2(y2 - y1, x2 - x1), k = (Math.sin(t * 7) + 1) / 2 * 8, ox = Math.cos(a) * k, oy = Math.sin(a) * k;
    c.save(); c.translate(ox, oy); c.lineCap = 'round'; c.lineJoin = 'round';
    [['#fff', 9], [color, 5]].forEach(function (s) {
      c.strokeStyle = s[0]; c.lineWidth = s[1];
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
      c.beginPath(); c.moveTo(x2 - Math.cos(a - 0.5) * 16, y2 - Math.sin(a - 0.5) * 16); c.lineTo(x2, y2);
      c.lineTo(x2 - Math.cos(a + 0.5) * 16, y2 - Math.sin(a + 0.5) * 16); c.stroke();
    });
    c.restore();
  }

  function timerBar(c, x, y, w, ratio, color) {
    c.save(); Render.rrect(c, x, y, w, 7, 3); c.fillStyle = 'rgba(0,0,0,0.35)'; c.fill();
    if (ratio > 0) { Render.rrect(c, x, y, Math.max(7, w * ratio), 7, 3); c.fillStyle = color; c.fill(); }
    c.restore();
  }

  function drawSock(c, game, ev, t) {
    var y = LAYOUT.poles[ev.pole].y, d = Laundry.DEFS.sock, b = LAYOUT.basket;
    // 空き洗濯バサミ（点線の枠＋「？」）
    c.save(); c.strokeStyle = '#fff'; c.lineWidth = 3; c.setLineDash([6, 5]); c.fillStyle = 'rgba(255,255,255,0.28)';
    Render.rrect(c, ev.x - 26, y - 12, 52, 24, 8); c.fill(); c.stroke(); c.restore();
    ring(c, ev.x, y + 6, 22, t, '#ff7043');
    Render.drawPeg(c, ev.x, y + 8, 'plastic', '#9aa3ab');
    text(c, '？', ev.x, y + 52, 34, '#e8564a', 'center', '#fff');
    // 同じ柄を見せる（相方の靴下のゴースト）
    c.save(); c.globalAlpha = 0.4;
    Laundry.drawItem(c, { type: 'sock', variant: ev.variant, x: ev.x, y: y, phase: 0.5 }, t, { gain: 0 }); c.restore();
    // カゴ → 空きバサミへの矢印
    var top = b.y - b.h - 56;
    arrow(c, b.x, top, b.x, top - 44, t, '#ff7043');
    text(c, '同じ柄をここへ', b.x, top + 12, 14, '#fff', 'center', '#2b2f36');
    c.save(); c.strokeStyle = 'rgba(255,112,67,0.9)'; c.lineWidth = 3; c.setLineDash([3, 8]); c.lineCap = 'round'; c.lineDashOffset = -t * 40;
    c.beginPath(); c.moveTo(b.x - 18, b.y - b.h - 108); c.quadraticCurveTo((b.x + ev.x) / 2, y + 140, ev.x + 6, y + 70); c.stroke(); c.restore();
    var nx = game.queue[game.next];
    if (nx && nx.partner && !game.drag) ring(c, b.x, b.y - b.h - 8, 40, t, '#ff7043');
    bubble(c, ev.x, y - 16, 'ひとつ足りない', 'sock', t, '#e8564a');
    timerBar(c, ev.x - 30, y - 74 - 8, 60, 1 - ev.age / LIMIT.sock, '#e8564a');
  }

  function stitchShape(c, type, x, y, flipped, t) {
    var d = Laundry.DEFS[type], sc = d.scale || 1;
    c.save(); c.translate(x, y + 3); c.scale(sc, sc);
    d.shapes.forEach(function (s) {
      var p = Laundry.dense(s, true, 7); c.beginPath();
      p.forEach(function (q, i) { if (i) c.lineTo(q[0], q[1]); else c.moveTo(q[0], q[1]); }); c.closePath();
      if (!flipped) { c.fillStyle = 'rgba(238,236,226,0.5)'; c.fill(); }
      c.setLineDash([3 / sc * 1.6, 3 / sc * 1.6]); c.lineWidth = 1.6 / sc; c.strokeStyle = flipped ? 'rgba(0,0,0,0)' : '#d84315'; c.stroke();
    });
    c.setLineDash([]);
    if (!flipped) {   // 洗濯表示のタグ
      c.fillStyle = '#fff'; c.strokeStyle = '#d84315'; c.lineWidth = 1.5 / sc; Render.rrect(c, -9, d.pin + 4, 18, 13, 2); c.fill(); c.stroke();
    }
    c.restore();
  }

  function drawShirt(c, game, ev, t) {
    var it = ev.item, wob = ev.untied ? 0 : Math.sin(t * 9) * 1.5;
    c.save();
    c.fillStyle = 'rgba(255,255,255,0.88)'; c.strokeStyle = '#d84315'; c.lineWidth = 3; Render.rrect(c, CARD.x, CARD.y, CARD.w, CARD.h, 14); c.fill(); c.stroke();
    c.beginPath(); Render.rrect(c, CARD.x, CARD.y, CARD.w, CARD.h, 14); c.clip();
    Laundry.drawItem(c, { type: it.type, variant: it.variant, x: SHIRT_AT.x + wob, y: SHIRT_AT.y, phase: 0.5 }, t, { gain: 0.2 });
    stitchShape(c, it.type, SHIRT_AT.x + wob, SHIRT_AT.y, ev.flipped, t);
    if (!ev.untied) {   // 結ばれた袖
      var kx = KNOT.x + wob;
      c.lineCap = 'round';
      [['#fff', 12], ['#2b4a7a', 7]].forEach(function (s) {
        c.strokeStyle = s[0]; c.lineWidth = s[1];
        c.beginPath(); c.moveTo(kx - 58, 456); c.bezierCurveTo(kx - 40, 500, kx - 10, 462, kx + 4, 482);
        c.moveTo(kx + 58, 456); c.bezierCurveTo(kx + 40, 500, kx + 10, 462, kx - 4, 482); c.stroke();
      });
      c.fillStyle = '#2b4a7a'; c.strokeStyle = '#fff'; c.lineWidth = 3; c.beginPath(); c.arc(kx, KNOT.y + 2, 11, 0, 6.28); c.fill(); c.stroke();
    }
    c.restore();
    if (!ev.untied) {   // ほどく：結び目 → 横にドラッグ
      ring(c, KNOT.x, KNOT.y + 2, 24, t, '#ff7043');
      arrow(c, KNOT.x + 30, KNOT.y + 50, KNOT.x + 78, KNOT.y + 50, t, '#ff7043');
    }
    if (!ev.flipped) ring(c, SHIRT_AT.x - 30, SHIRT_AT.y + 62, 16, t + 0.3, '#43a047');
    // やることリスト（済んだら緑）
    [[ev.flipped, 'タップで裏返す'], [ev.untied, '結び目を引っぱってほどく']].forEach(function (r, i) {
      var y = 580 + i * 22;
      c.beginPath(); c.arc(CARD.x + 8, y, 7, 0, 6.28); c.fillStyle = r[0] ? '#43a047' : '#fff'; c.fill(); c.strokeStyle = '#2b2f36'; c.lineWidth = 2; c.stroke();
      if (r[0]) { c.strokeStyle = '#fff'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(CARD.x + 4, y); c.lineTo(CARD.x + 7, y + 3); c.lineTo(CARD.x + 12, y - 4); c.stroke(); }
      text(c, r[1], CARD.x + 22, y + 1, 14, '#fff', 'left', '#2b2f36');
    });
    bubble(c, SHIRT_AT.x, CARD.y - 2, '裏返しで袖がからまってる', 'shirt', t, '#d84315');
    timerBar(c, CARD.x + 20, CARD.y + 8, CARD.w - 40, 1 - ev.age / LIMIT.shirt, '#d84315');
  }

  function hangerShape(c, x, y, rot) {
    c.save(); c.translate(x, y); c.rotate(rot); c.lineCap = 'round'; c.lineJoin = 'round';
    [['#fff', 7], ['#e53935', 4]].forEach(function (s) {
      c.strokeStyle = s[0]; c.lineWidth = s[1];
      c.beginPath(); c.arc(0, -22, 6, Math.PI * 0.8, Math.PI * 2.3); c.stroke();
      c.beginPath(); c.moveTo(0, -16); c.lineTo(0, -10); c.lineTo(-30, 8); c.lineTo(30, 8); c.lineTo(0, -10); c.stroke();
    });
    c.restore();
  }

  function drawHanger(c, game, ev, t) {
    var b = LAYOUT.basket, prog = clamp((ev.swings + clamp(ev.seg / SWING_LEN, 0, 1)) / SWINGS, 0, 1);
    var shake = Math.sin(t * 22) * (1 - prog * 0.7);
    c.save(); c.globalAlpha = 0.25 + 0.15 * Math.sin(t * 9); c.fillStyle = '#e53935';
    c.beginPath(); c.ellipse(b.x, b.y - b.h + 2, 74, 46, 0, 0, 6.28); c.fill(); c.restore();
    hangerShape(c, b.x - 14 + shake * 4, b.y - b.h - 4, -0.5 + shake * 0.16);
    hangerShape(c, b.x + 12 - shake * 4, b.y - b.h - 8, 0.55 - shake * 0.16);
    hangerShape(c, b.x + shake * 2, b.y - b.h - 16, 0.05 + shake * 0.1);
    // 左右にドラッグの矢印
    arrow(c, b.x - 28, b.y - b.h - 62, b.x - 96, b.y - b.h - 62, t, '#e53935');
    arrow(c, b.x + 28, b.y - b.h - 62, b.x + 96, b.y - b.h - 62, t, '#e53935');
    text(c, '左右にドラッグ', b.x, b.y - b.h - 40, 15, '#fff', 'center', '#2b2f36');
    // ほどけ具合
    c.save(); Render.rrect(c, b.x - 50, b.y + 8, 100, 10, 5); c.fillStyle = 'rgba(0,0,0,0.4)'; c.fill();
    if (prog > 0) { Render.rrect(c, b.x - 50, b.y + 8, Math.max(10, 100 * prog), 10, 5); c.fillStyle = '#43a047'; c.fill(); }
    c.restore();
    bubble(c, b.x, b.y - b.h - 82, 'ハンガーがからまった', 'hanger', t, '#e53935');
    timerBar(c, b.x - 50, b.y + 22, 100, 1 - ev.age / LIMIT.hanger, '#e53935');
  }

  function drawClothespin(c, game, ev, t) {
    var h = ev.target, tp = pegPos(h), pole = LAYOUT.poles[h.pole].y;
    if (ev.phase === 'warn') {
      var k = ev.age / WARN, sh = Math.sin(t * 40) * 2.5 * k;
      c.save(); c.globalAlpha = 0.5 + 0.3 * Math.sin(t * 16); c.fillStyle = '#fff176';
      c.beginPath(); c.arc(ev.px, ev.py, 30 + k * 6, 0, 6.28); c.fill(); c.restore();
      ring(c, ev.px, ev.py, 28, t, '#ffb300');
      c.save(); c.translate(ev.px + sh, ev.py); c.rotate(sh * 0.05); c.scale(0.62, 0.62); Render.drawPeg(c, 0, 0, 'wood'); c.restore();
      bubble(c, ev.px, pole - 18, 'バサミがはずれる', 'clothespin', t, '#ff8f00');
      text(c, 'タップ！', ev.px, ev.py + 46, 18, '#fff', 'center', '#e65100');
    } else if (ev.phase === 'fall') {
      c.save(); c.strokeStyle = 'rgba(255,255,255,0.7)'; c.lineWidth = 3; c.lineCap = 'round';
      [-8, 0, 8].forEach(function (o) { c.beginPath(); c.moveTo(ev.px + o, ev.py - 50); c.lineTo(ev.px + o, ev.py - 16); c.stroke(); }); c.restore();
      ring(c, ev.px, ev.py, 30, t, '#ffb300');
      c.save(); c.translate(ev.px, ev.py); c.rotate(t * 9); c.scale(0.8, 0.8); Render.drawPeg(c, 0, 0, 'wood'); c.restore();
      bubble(c, ev.px, Math.max(pole + 10, ev.py - 44), '落ちる！タップ', 'clothespin', t, '#e53935');
    } else {   // 落ちた：予備を取ってつけ直す
      c.save(); c.translate(ev.px, LAND_Y + 6); c.rotate(1.2); c.scale(0.7, 0.7); Render.drawPeg(c, 0, 0, 'wood'); c.restore();
      ring(c, tp.x, tp.y, 24, t, '#43a047');
      arrow(c, TRAY.x + 10, TRAY.y - 22, Math.min(tp.x + 34, TRAY.x - 30), TRAY.y - 70, t, '#43a047');
      text(c, '予備をドラッグ', TRAY.x + 40, TRAY.y - 34, 14, '#fff', 'center', '#2b2f36');
      bubble(c, tp.x, pole - 8, 'バサミがない', 'clothespin', t, '#43a047');
    }
  }

  // 風の線（左から右へ流れる）
  function windLines(c, t, alpha) {
    c.save(); c.strokeStyle = 'rgba(255,255,255,' + alpha + ')'; c.lineWidth = 3; c.lineCap = 'round';
    for (var i = 0; i < 7; i++) {
      var y = 100 + i * 56 + (i % 2) * 14, len = 70 + (i % 3) * 26, x0 = ((t * 300 + i * 113) % 640) - 100;
      c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + len, y); c.arc(x0 + len, y - 7, 7, Math.PI / 2, -Math.PI * 0.8, true); c.stroke();
    }
    c.restore();
  }

  function drawGust(c, game, ev, t) {
    var first = null;
    windLines(c, t, 0.7);
    ev.items.forEach(function (h) {
      var py = LAYOUT.poles[h.pole].y, w = itemHalf(h) * 2;
      if (h.fixed) { text(c, '✓', h.x, py + 40, 30, '#43a047', 'center', '#fff'); return; }
      if (!first) first = h;
      // 元の位置（点線の枠）
      c.save(); c.strokeStyle = '#43a047'; c.lineWidth = 3; c.setLineDash([6, 5]); c.fillStyle = 'rgba(67,160,71,0.22)';
      Render.rrect(c, h.ox - w / 2, py - 12, w, 24, 8); c.fill(); c.stroke(); c.restore();
      ring(c, h.ox, py + 2, 22, t, '#43a047');
      // ずれた洗濯物：ハイライト＋矢印で元の位置へ
      ring(c, h.x, py + 2, 26, t, '#ff7043');
      var dir = h.ox > h.x ? 1 : -1;
      arrow(c, h.x + dir * 20, py + 56, h.ox - dir * 10, py + 56, t, '#ff7043');
    });
    if (first) {
      var fy = LAYOUT.poles[first.pole].y;
      bubble(c, first.x, fy - 18, '突風でずれた！', 'gust', t, '#1e88e5');
    }
    var left = ev.items.filter(function (h) { return !h.fixed; }).length;
    text(c, 'ずれた洗濯物を、元の位置へドラッグ（あと' + left + '枚）', 240, 472, 15, '#fff', 'center', '#2b2f36');
    timerBar(c, 150, 490, 180, 1 - ev.age / LIMIT.gust, '#1e88e5');
  }

  function drawSheetWrap(c, x, py, turns, t) {
    var n = Math.max(2, Math.ceil(turns * 3)), wd = 24 + turns * 16, i;
    c.save(); c.lineJoin = 'round';
    for (i = 0; i < n; i++) {
      var xi = x - wd / 2 + (n === 1 ? 0 : i * wd / (n - 1)) + Math.sin(t * 5 + i) * 0.8;
      c.beginPath(); c.moveTo(xi - 8, py - 16); c.lineTo(xi + 4, py - 16); c.lineTo(xi + 10, py + 16); c.lineTo(xi - 2, py + 16); c.closePath();
      c.fillStyle = i % 2 ? '#d5e6f7' : '#e8f1fb'; c.fill(); c.strokeStyle = '#5f86b0'; c.lineWidth = 2; c.stroke();
    }
    c.restore();
  }

  function drawSheet(c, game, ev, t) {
    var py = LAYOUT.poles[ev.pole].y, prog = clamp(ev.prog / SHEET_NEED, 0, 1), turns = SHEET_TURNS * (1 - prog);
    // 端（ぶら下がったシーツ）：巻きから端のつまみまで
    var sx = ev.x + 24, sy = py + 8;
    c.save(); c.lineCap = 'round';
    [['#5f86b0', 30], ['#e8f1fb', 25]].forEach(function (s) {
      c.strokeStyle = s[0]; c.lineWidth = s[1];
      c.beginPath(); c.moveTo(sx, sy); c.quadraticCurveTo(sx + 10, (sy + ev.hy) / 2 + 10, ev.hx, ev.hy - 10); c.stroke();
    });
    c.restore();
    drawSheetWrap(c, ev.x, py, turns, t);
    c.save(); Render.rrect(c, ev.hx - 20, ev.hy - 12, 40, 24, 6); c.fillStyle = '#fff'; c.fill(); c.strokeStyle = '#e53935'; c.lineWidth = 3; c.stroke(); c.restore();
    ring(c, ev.x, py, 46, t, '#ff7043');                 // 巻き付いた所
    if (!ev.hold) {
      ring(c, ev.hx, ev.hy, 34, t + 0.4, '#43a047');     // つかむ所
      arrow(c, ev.hx + 6, ev.hy + 30, ev.hx - 40, ev.hy + 78, t, '#43a047');
    }
    bubble(c, ev.x, py - 22, 'シーツが巻き付いた', 'sheet', t, '#5f86b0');
    text(c, '端をつかんで、ぐるぐるドラッグ！', clamp(ev.hx, 130, 350), ev.hy + 100, 15, '#fff', 'center', '#2b2f36');
    timerBar(c, 190, 490, 100, 1 - ev.age / LIMIT.sheet, '#5f86b0');
    timerBar(c, 190, 502, 100, prog, '#43a047');
  }

  function drawLastOne(c, game, ev, t) {
    var b = LAYOUT.basket, top = b.y - b.h;
    if (ev.age < REVEAL) {      // 「まだある」演出：集中線と大きな文字
      var k = ev.age / REVEAL;
      c.save(); c.fillStyle = 'rgba(20,25,35,' + (0.45 * (1 - k)).toFixed(2) + ')'; c.fillRect(0, 66, 480, 654);
      c.strokeStyle = 'rgba(255,213,79,0.85)'; c.lineWidth = 4; c.lineCap = 'round';
      for (var i = 0; i < 14; i++) {
        var a = i / 14 * 6.283, r0 = 50 + k * 30, r1 = 110 + k * 70;
        c.beginPath(); c.moveTo(b.x + Math.cos(a) * r0, top + Math.sin(a) * r0); c.lineTo(b.x + Math.cos(a) * r1, top + Math.sin(a) * r1); c.stroke();
      }
      c.restore();
      var rise = Math.sin(Math.min(1, k * 1.4) * Math.PI / 2);
      Laundry.drawItem(c, { type: ev.item.type, variant: ev.item.variant, x: b.x, y: b.y - b.h + 24 - rise * 56, phase: 0.5 }, t, { gain: 0.5 });
      text(c, 'まだある！', 240, 330 + Math.sin(t * 30) * 2 * (1 - k), 54 + 10 * Math.sin(k * 3.14), '#ffd54f', 'center', '#b71c1c');
      return;
    }
    c.save(); c.globalAlpha = 0.25 + 0.15 * Math.sin(t * 8); c.fillStyle = '#ffb300';
    c.beginPath(); c.ellipse(b.x, top + 6, 80, 40, 0, 0, 6.28); c.fill(); c.restore();
    ring(c, b.x, top - 6, 44, t, '#ff7043');
    arrow(c, b.x, top - 62, b.x, top - 112, t, '#ff7043');
    text(c, 'もう1枚干そう', b.x, top - 124, 15, '#fff', 'center', '#2b2f36');
    bubble(c, b.x, top - 144, 'カゴの底に1枚', 'lastOne', t, '#c98a4b');
    timerBar(c, b.x - 50, b.y + 22, 100, 1 - ev.age / LIMIT.lastOne, '#c98a4b');
  }

  function drawTray(c, game, t) {
    var ev = game.event, active = ev && ev.id === 'clothespin' && ev.phase === 'fell', i;
    c.save();
    c.fillStyle = '#6b4a2b'; Render.rrect(c, TRAY.x, TRAY.y + 14, TRAY.w, 34, 6); c.fill();
    c.fillStyle = '#8a6232'; Render.rrect(c, TRAY.x - 3, TRAY.y + 10, TRAY.w + 6, 8, 3); c.fill();
    for (i = 0; i < 3; i++) {
      if (active && ev.hold && i === 0) continue;
      c.save(); c.translate(TRAY.x + 16 + i * 28, TRAY.y + 6); c.rotate(i === 1 ? 0.15 : -0.1); c.scale(0.62, 0.62); Render.drawPeg(c, 0, 0, 'plastic', ['#3f8fd8', '#f0b429', '#4fb286'][i]); c.restore();
    }
    if (active) { c.strokeStyle = '#43a047'; c.lineWidth = 3; c.setLineDash([6, 4]); Render.rrect(c, TRAY.x - 6, TRAY.y - 12, TRAY.w + 12, TRAY.h + 28, 8); c.stroke(); }
    c.restore();
    text(c, '予備', TRAY.x + TRAY.w / 2, TRAY.y + 62, 12, '#fff', 'center', '#2b2f36');
  }

  function draw(game, c) {
    var ev = game.event, t = game.time;
    drawTray(c, game, t);
    if (!ev) return;
    if (ev.id === 'sock') drawSock(c, game, ev, t);
    else if (ev.id === 'shirt') drawShirt(c, game, ev, t);
    else if (ev.id === 'hanger') drawHanger(c, game, ev, t);
    else if (ev.id === 'gust') drawGust(c, game, ev, t);
    else if (ev.id === 'sheet') drawSheet(c, game, ev, t);
    else if (ev.id === 'lastOne') drawLastOne(c, game, ev, t);
    else drawClothespin(c, game, ev, t);
  }

  // 予備バサミをドラッグ中の描画
  function drawHold(game, c) {
    var ev = game.event;
    if (!ev || ev.id !== 'clothespin' || !ev.hold || ev.phase !== 'fell') return;
    c.save(); c.translate(ev.hold.x, ev.hold.y - 30); c.scale(1.1, 1.1); Render.drawPeg(c, 0, 0, 'plastic', '#3f8fd8'); c.restore();
  }

  return {
    IMPLEMENTED: IMPLEMENTED, LIMIT: LIMIT, WARN: WARN, CARD: CARD, KNOT: KNOT, SHIRT_AT: SHIRT_AT, TRAY: TRAY,
    canStart: canStart, start: start, update: update, draw: draw, drawHold: drawHold,
    pointerDown: pointerDown, pointerMove: pointerMove, pointerUp: pointerUp, dropPartner: dropPartner, afterHang: afterHang, SHEET_NEED: SHEET_NEED, REVEAL: REVEAL, GUST_SHIFT: GUST_SHIFT, sheetHandle: sheetHandle, pegPos: pegPos
  };
}));
