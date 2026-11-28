'use strict';
var assert = require('assert');
var L = require('./logic.js');
var passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok   - ' + name); }
  catch (e) { failed++; console.log('FAIL - ' + name + '\n       ' + e.message); }
}
function seq(vals) { var i = 0; return function () { return vals[i++ % vals.length]; }; }

// イベント発生
test('抽選: rng が確率以上ならイベントなし', function () {
  assert.strictEqual(L.rollEvent(L.createState(), seq([0.9])), null);
});
test('抽選: 重みに応じたイベントが選ばれる', function () {
  var s = L.createState();
  var ids = [[0.0, 'sock'], [0.2, 'shirt'], [0.4, 'hanger'], [0.6, 'clothespin'],
             [0.8, 'gust'], [0.9, 'sheet'], [0.99, 'lastOne']];
  ids.forEach(function (p) {
    assert.strictEqual(L.rollEvent(s, seq([0.0, p[0]])).id, p[1]);
  });
});
test('tick: 間隔ごとにイベントが発生しゲージに反映', function () {
  var s = L.createState();
  var fired = L.tick(s, 5, seq([0.0, 0.0])); // sock +8
  assert.strictEqual(fired.length, 1);
  assert.strictEqual(s.gauge, 28);
  assert.strictEqual(s.timeLeft, 55);
});
test('tick: 間隔未満ならイベントなし', function () {
  var s = L.createState();
  assert.strictEqual(L.tick(s, 4, seq([0.0, 0.0])).length, 0);
  assert.strictEqual(s.gauge, 20);
});

// ゲージ増減
test('ゲージ: 干せると減る', function () {
  var s = L.createState();
  L.hangSuccess(s);
  assert.strictEqual(s.gauge, 20 - L.CONFIG.hangRelief);
});
test('ゲージ: 干し損ねで増える', function () {
  var s = L.createState();
  L.hangMiss(s);
  assert.strictEqual(s.gauge, 20 + L.CONFIG.missPenalty);
});
test('ゲージ: 0 未満・最大超過にならない', function () {
  var s = L.createState({ gaugeStart: 1, target: 99 });
  L.hangSuccess(s);
  assert.strictEqual(s.gauge, 0);
  L.applyEvent(s, { id: 'x', delta: 1000 });
  assert.strictEqual(s.gauge, 100);
});
test('イベント: 企画の7イベントが定義されている', function () {
  assert.deepStrictEqual(L.EVENTS.map(function (e) { return e.id; }),
    ['sock', 'shirt', 'hanger', 'clothespin', 'gust', 'sheet', 'lastOne']);
});
test('ゲージ: イベントでイライラが増える', function () {
  var s = L.createState();
  L.applyEvent(s, L.EVENTS[5]); // sheet +12
  assert.strictEqual(s.gauge, 32);
});

// コンボ
test('コンボ: 連続成功で加算、3回目でボーナス', function () {
  var s = L.createState({ gaugeStart: 50, target: 99 });
  L.hangSuccess(s); L.hangSuccess(s);
  assert.strictEqual(s.combo, 2);
  assert.strictEqual(s.gauge, 50 - 2 * L.CONFIG.hangRelief);
  L.hangSuccess(s); // 基本 + ボーナス
  assert.strictEqual(s.gauge, 50 - 3 * L.CONFIG.hangRelief - L.CONFIG.comboRelief);
});
test('コンボ: 失敗で途切れ、最大コンボは保持', function () {
  var s = L.createState({ target: 99 });
  L.hangSuccess(s); L.hangSuccess(s); L.hangMiss(s);
  assert.strictEqual(s.combo, 0);
  assert.strictEqual(s.maxCombo, 2);
});
test('コンボ: 6回目はボーナスが段階的に増える', function () {
  var s = L.createState({ gaugeStart: 90, target: 99 });
  for (var i = 0; i < 5; i++) L.hangSuccess(s);
  var before = s.gauge;
  L.hangSuccess(s); // 基本 + ボーナス×2段階
  assert.strictEqual(before - s.gauge, L.CONFIG.hangRelief + L.CONFIG.comboRelief * 2);
});

// クリア・失敗
test('クリア: 目標枚数を干すと cleared', function () {
  var s = L.createState({ target: 3 });
  L.hangSuccess(s); L.hangSuccess(s); L.hangSuccess(s);
  assert.strictEqual(s.status, 'cleared');
});
test('失敗: ゲージ最大で failed', function () {
  var s = L.createState({ gaugeStart: 95 });
  L.hangMiss(s);
  assert.strictEqual(s.status, 'failed');
});
test('失敗: 雨までに目標未達で failed', function () {
  var s = L.createState({ rainTime: 10 });
  L.tick(s, 10, seq([0.9]));
  assert.strictEqual(s.timeLeft, 0);
  assert.strictEqual(s.status, 'failed');
});
test('雨までのタイマー: 経過で減り、0 未満にならない', function () {
  var s = L.createState({ rainTime: 3 });
  L.tick(s, 2, seq([0.9]));
  assert.strictEqual(s.timeLeft, 1);
  L.tick(s, 5, seq([0.9]));
  assert.strictEqual(s.timeLeft, 0);
});
test('終了後は状態が変化しない', function () {
  var s = L.createState({ target: 1 });
  L.hangSuccess(s);
  var g = s.gauge;
  L.hangMiss(s); L.tick(s, 10, seq([0.0, 0.0]));
  assert.strictEqual(s.status, 'cleared');
  assert.strictEqual(s.gauge, g);
});
test('判定: 干した結果ゲージが下がれば cleared、満タンのまま判定すれば failed', function () {
  var s = L.createState({ target: 1, gaugeStart: 100 });
  L.hangSuccess(s); // 100-3=97 → cleared
  assert.strictEqual(s.status, 'cleared');
  var t = L.createState({ target: 1, gaugeStart: 100 });
  t.hung = 1; L.judge(t);
  assert.strictEqual(t.status, 'failed');
});

// 描画レイアウト（比率・スケールの異常検知）
var R = require('./render.js');
test('描画: 竿は2本で画面内に収まり、手すりより上にある', function () {
  assert.strictEqual(R.LAYOUT.poles.length, 2);
  R.LAYOUT.poles.forEach(function (p) {
    assert.ok(p.x1 >= 0 && p.x2 <= R.W);
    assert.ok(p.y > 0 && p.y < R.LAYOUT.railTop);
  });
});
test('描画: 雨雲・カゴ・植木鉢が画面内、カゴは床の上', function () {
  var c = R.LAYOUT.cloud, b = R.LAYOUT.basket;
  assert.ok(c.y - 86 * c.s >= 0, '雨雲が上端で切れない');
  assert.ok(b.x - b.w / 2 >= 0 && b.x + b.w / 2 <= R.W);
  assert.ok(b.y > R.LAYOUT.floorTop && b.y <= R.H);
  R.LAYOUT.pots.forEach(function (p) { assert.ok(p.x > 0 && p.x < R.W && p.y <= R.H); });
});

// 洗濯物（S3）
var LA = require('./laundry.js');
// 呼び出しを数えるだけの偽 ctx（DOM 不要で描画コードを実行する）
function mockCtx() {
  var n = { fill: 0, stroke: 0, clip: 0, fillStyles: {} }, p;
  p = new Proxy({}, {
    get: function (o, k) {
      if (k === 'fill' || k === 'stroke' || k === 'clip') return function () { n[k]++; };
      if (k in o) return o[k];
      return function () { return p; };
    },
    set: function (o, k, v) { o[k] = v; if (k === 'fillStyle') n.fillStyles[typeof v === 'string' ? v : 'gradient'] = 1; return true; }
  });
  p.counts = n;
  return p;
}
var TYPES = ['sock', 'tshirt', 'shirt', 'towel', 'hanky', 'sheet', 'pants'];
test('洗濯物: 企画のアイテムがすべて定義されている', function () {
  TYPES.forEach(function (k) { assert.ok(LA.DEFS[k], k); assert.ok(LA.DEFS[k].name); });
  var used = {}; LA.ITEMS.forEach(function (i) { used[i.type + ':' + (i.variant || '')] = 1; });
  assert.ok(used['sock:stripe'] && used['sock:dot'], '靴下は縞とドット');
  TYPES.forEach(function (k) { assert.ok(LA.ITEMS.some(function (i) { return i.type === k; }), k + ' が竿にある'); });
});
test('洗濯物: 各アイテムは情報量のある描き方（形・色・柄・影・しわ）', function () {
  LA.ITEMS.forEach(function (it) {
    var c = mockCtx();
    LA.drawItem(c, { type: it.type, variant: it.variant, x: 100, y: 190, phase: it.phase }, 1.5, { peg: R.drawPeg });
    assert.ok(c.counts.fill >= 20, it.type + ' の塗り回数 ' + c.counts.fill);
    assert.ok(c.counts.stroke >= 6, it.type + ' の線の回数 ' + c.counts.stroke);
    assert.ok(c.counts.clip >= 1, it.type + ' は柄をクリップして描く');
    assert.ok(Object.keys(c.counts.fillStyles).length >= 8, it.type + ' は色数が少ない');
  });
});
test('風: 竿に留めた上部は動かず、下ほど大きく揺れる', function () {
  TYPES.forEach(function (k) {
    var d = LA.DEFS[k], w = LA.makeWarp(d, 0.5, 3.7);
    assert.deepStrictEqual(w(10, d.pin), [10, d.pin]);
    var top = w(0, d.pin + 10), bot = w(0, d.h);
    assert.ok(Math.abs(bot[0]) > Math.abs(top[0]) * 0.5 || Math.abs(bot[0]) > 1, k);
  });
});
test('風: 時間で揺れが変わり、最大変位は amp の範囲に収まる', function () {
  var d = LA.DEFS.sheet, xs = [], t, max = 0;
  for (t = 0; t < 20; t += 0.1) {
    var p = LA.makeWarp(d, 1, t)(0, d.h); xs.push(p[0]);
    max = Math.max(max, Math.abs(p[0]));
  }
  assert.ok(Math.max.apply(null, xs) - Math.min.apply(null, xs) > d.amp * 0.5, '揺れが動く');
  assert.ok(max <= d.amp * 2.2, '揺れすぎない');
  assert.deepStrictEqual(LA.makeWarp(d, 1, 2)(5, 80), LA.makeWarp(d, 1, 2)(5, 80), '同じ時刻なら同じ形');
});
test('洗濯物: 全アイテムが竿の範囲に収まり、手すり・下の竿と干渉しない', function () {
  LA.ITEMS.forEach(function (it) {
    var d = LA.DEFS[it.type], sc = d.scale || 1, pole = R.LAYOUT.poles[it.pole];
    assert.ok(it.x - d.w * sc / 2 >= pole.x1 - 4 && it.x + d.w * sc / 2 <= pole.x2 + 4, it.type + ' が竿からはみ出さない');
    var bottom = pole.y + 3 + (d.h + d.amp) * sc;
    var limit = it.pole === 0 ? R.LAYOUT.poles[1].y + 14 : R.LAYOUT.railTop;
    assert.ok(bottom <= limit, it.type + ' の裾 ' + bottom + ' > ' + limit);
  });
});
test('描画: drawScene が時刻つきで通しで動く', function () {
  var c = mockCtx(); R.drawScene(c, 3.2, { labels: true });
  assert.ok(c.counts.fill > 500);
});

// ---- S4: ゲームの流れ・操作 ----
var GM = require('./game.js');
function newGame(cfg) { var g = new GM.Game({ config: cfg }); g.start(); return g; }
// カゴから1枚取って (x, y) の竿の位置で離す（y は竿の座標）
function dragTo(g, x, y) { g.pointerDown(300, 560, 1); g.pointerMove(x, y + 44, 1); g.pointerUp(x, y + 44, 1); }
var POLE_Y = R.LAYOUT.poles.map(function (p) { return p.y; });
test('操作: 開始画面→スタートボタンでプレイ開始', function () {
  var g = new GM.Game(); assert.strictEqual(g.screen, 'start');
  g.pointerDown(10, 10, 1); assert.strictEqual(g.screen, 'start');
  g.pointerDown(GM.START_BTN.x + 5, GM.START_BTN.y + 5, 1); assert.strictEqual(g.screen, 'playing');
});
test('操作: カゴからドラッグして竿の近くで離すと留まる', function () {
  var g = newGame(); dragTo(g, 100, POLE_Y[0]);
  assert.strictEqual(g.hung.length, 1); assert.strictEqual(g.state.hung, 1); assert.strictEqual(g.remaining(), 9);
  assert.strictEqual(g.hung[0].pole, 0);
});
test('操作: 竿から遠い所で離すとカゴに戻りイライラが増える', function () {
  var g = newGame(); dragTo(g, 100, 420);
  assert.strictEqual(g.hung.length, 0); assert.strictEqual(g.remaining(), 10);
  assert.strictEqual(g.state.gauge, 20 + L.CONFIG.missPenalty); assert.strictEqual(g.drag, null);
});
test('操作: カゴをタップしただけなら罰なし', function () {
  var g = newGame(); g.pointerDown(300, 560, 1); g.pointerUp(302, 561, 1);
  assert.strictEqual(g.state.gauge, 20); assert.strictEqual(g.remaining(), 10);
});
test('操作: カゴ以外を押してもドラッグは始まらない', function () {
  var g = newGame(); g.pointerDown(60, 400, 1); assert.strictEqual(g.drag, null);
});
test('操作: 別の指（pointerId）の移動・離しは無視する', function () {
  var g = newGame(); g.pointerDown(300, 560, 1); g.pointerMove(100, 234, 2); g.pointerUp(100, 234, 2);
  assert.ok(g.drag, 'まだ掴んでいる');
});
test('操作: 洗濯物同士は重ならず、満杯の竿には留まらない（隣の空きへ寄る）', function () {
  var g = newGame(); dragTo(g, 100, POLE_Y[0]); dragTo(g, 100, POLE_Y[0]);
  var a = g.hung[0], b = g.hung[1];
  var gap = Math.abs(a.x - b.x) - (GM.itemWidth(a.type) + GM.itemWidth(b.type)) / 2;
  assert.ok(gap >= -20.01, '重なり許容内 ' + gap);
});
test('操作: 竿の端でも洗濯物が竿からはみ出さない', function () {
  var g = newGame(); dragTo(g, 5, POLE_Y[0]); var h = g.hung[0], w = GM.itemWidth(h.type);
  assert.ok(h.x - w / 2 >= R.LAYOUT.poles[0].x1 - 0.01);
});
test('流れ: 10枚干すとクリア、評価タイトルが付く', function () {
  var g = newGame(), i, xs = [60, 140, 220, 300, 380];
  for (i = 0; i < 10; i++) dragTo(g, xs[i % 5], POLE_Y[i < 5 ? 0 : 1]);
  assert.strictEqual(g.state.hung, 10); assert.strictEqual(g.screen, 'cleared');
  assert.ok(L.rating(g.state).length > 0);
});
test('流れ: 干し損ねが続くとイライラ爆発で失敗', function () {
  var g = newGame(), i;
  for (i = 0; i < 10 && g.screen === 'playing'; i++) dragTo(g, 100, 420);
  assert.strictEqual(g.screen, 'failed'); assert.strictEqual(g.state.status, 'failed');
});
test('流れ: 雨のタイマーが尽きると失敗', function () {
  var g = newGame(), i;
  for (i = 0; i < 65 && g.screen === 'playing'; i++) g.update(1);
  assert.strictEqual(g.screen, 'failed'); assert.strictEqual(g.state.timeLeft, 0);
});
test('流れ: イベントなし（S4）では放置してもゲージは増えない', function () {
  var g = newGame(); g.update(30); assert.strictEqual(g.state.gauge, 20);
});
test('流れ: 終了画面のボタンでやり直せる（直後の誤タップは無視）', function () {
  var g = newGame(), i;
  for (i = 0; i < 60; i++) g.update(1);
  g.pointerDown(GM.RETRY_BTN.x + 5, GM.RETRY_BTN.y + 5, 1); assert.strictEqual(g.screen, 'failed', '直後は無視');
  g.update(1);
  g.pointerDown(GM.RETRY_BTN.x + 5, GM.RETRY_BTN.y + 5, 1);
  assert.strictEqual(g.screen, 'playing'); assert.strictEqual(g.state.hung, 0); assert.strictEqual(g.remaining(), 10);
});
test('流れ: クリアするとそれ以上操作できない', function () {
  var g = newGame(), i, xs = [60, 140, 220, 300, 380];
  for (i = 0; i < 10; i++) dragTo(g, xs[i % 5], POLE_Y[i < 5 ? 0 : 1]);
  g.pointerDown(300, 560, 1); assert.strictEqual(g.drag, null);
});
test('評価: 状況に応じたタイトルが決まる', function () {
  function r(o) { return L.rating(Object.assign({ gauge: 50, timeLeft: 15, maxCombo: 2 }, o)); }
  assert.strictEqual(r({ gauge: 5, timeLeft: 30 }), '洗濯の神');
  assert.strictEqual(r({ gauge: 5, timeLeft: 5 }), '無我の境地の干し職人');
  assert.strictEqual(r({ gauge: 30, timeLeft: 30 }), 'ご近所の干し名人');
  assert.strictEqual(r({ timeLeft: 3 }), '雨ギリギリの綱渡り');
  assert.strictEqual(r({ gauge: 90 }), 'イライラの末の辛勝');
  assert.strictEqual(r({ maxCombo: 7 }), 'リズム干しの達人');
  assert.strictEqual(r({}), 'そこそこの干し係');
});
test('描画: 全画面（開始・プレイ中・ドラッグ中・クリア・失敗）が描ける', function () {
  var c = mockCtx(), g = new GM.Game(); g.draw(c);
  g.start(); g.update(0.5); g.draw(c);
  g.pointerDown(300, 560, 1); g.pointerMove(100, 234, 1); g.draw(c); g.pointerUp(100, 234, 1); g.update(0.1); g.draw(c);
  g.state.gauge = 100; g.checkEnd(); g.draw(c);
  var g2 = newGame(), i, xs = [60, 140, 220, 300, 380];
  for (i = 0; i < 10; i++) dragTo(g2, xs[i % 5], POLE_Y[i < 5 ? 0 : 1]);
  g2.draw(c);
});

// ---- S5: イライライベント1〜4 ----
var EV = require('./events.js');
function evGame() { var g = newGame(); g.rng = function () { return 0; }; return g; }
function step(g, sec) { for (var i = 0; i < Math.round(sec / 0.05); i++) g.update(0.05); }
function hangFirst(g, n) { var xs = [60, 190, 300, 400], i; for (i = 0; i < n; i++) dragTo(g, xs[i], i ? POLE_Y[1] : POLE_Y[0]); }
test('イベント: 7つとも実装され、logic.js の EVENTS に対応する', function () {
  assert.deepStrictEqual(EV.IMPLEMENTED, ['sock', 'shirt', 'hanger', 'clothespin', 'gust', 'sheet', 'lastOne']);
  EV.IMPLEMENTED.forEach(function (id) { assert.ok(L.EVENTS.some(function (e) { return e.id === id; }), id); });
});
test('イベント1 靴下: 同じ柄を隣の「？」に干すと解消、枚数は増えない', function () {
  var g = evGame(); hangFirst(g, 1);          // 縞の靴下を干す
  var ev = EV.start(g, 'sock'); assert.ok(ev, '発生する');
  assert.strictEqual(g.queue[g.next].partner, true); assert.strictEqual(g.queue[g.next].variant, 'stripe');
  var gauge = g.state.gauge;
  g.pointerDown(300, 560, 1); g.pointerMove(ev.x, POLE_Y[ev.pole] + 44, 1); g.pointerUp(ev.x, POLE_Y[ev.pole] + 44, 1);
  assert.strictEqual(g.event, null); assert.strictEqual(g.hung.length, 2); assert.strictEqual(g.state.hung, 1);
  assert.ok(g.state.gauge < gauge, '少しスッキリ');
});
test('イベント1 靴下: 違う場所に置くとカゴに戻り、罰はない', function () {
  var g = evGame(); hangFirst(g, 1); var ev = EV.start(g, 'sock'), gauge = g.state.gauge;
  dragTo(g, 400, POLE_Y[1]);
  assert.ok(g.event); assert.strictEqual(g.hung.length, 1); assert.strictEqual(g.state.gauge, gauge); assert.strictEqual(g.queue[g.next].partner, true);
});
test('イベント1 靴下: 時間切れで delta が加算され、相方は消える', function () {
  var g = evGame(); hangFirst(g, 1); EV.start(g, 'sock'); var gauge = g.state.gauge, n = g.queue.length;
  step(g, EV.LIMIT.sock + 0.2);
  assert.strictEqual(g.event, null); assert.strictEqual(g.state.gauge, gauge + 8); assert.strictEqual(g.queue.length, n - 1);
});
test('イベント2 シャツ: タップで裏返し・ドラッグで袖をほどくと解消', function () {
  var g = evGame(); var ev = EV.start(g, 'shirt'); assert.ok(ev);
  assert.ok(/shirt$/i.test(g.queue[g.next].type), 'シャツ類が先頭に来る'); assert.ok(g.queue[g.next].tangled);
  g.pointerDown(300, 560, 1); assert.strictEqual(g.drag, null, '直すまでカゴから出せない');
  var K = EV.KNOT;
  g.pointerDown(K.x, K.y, 2); g.pointerMove(K.x + 70, K.y, 2); g.pointerUp(K.x + 70, K.y, 2);
  assert.ok(ev.untied && !ev.flipped && g.event);
  g.pointerDown(120, 450, 3); g.pointerUp(120, 450, 3);
  assert.strictEqual(g.event, null); assert.ok(!g.queue[g.next].tangled);
  dragTo(g, 100, POLE_Y[0]); assert.strictEqual(g.state.hung, 1);
});
test('イベント2 シャツ: 時間切れで delta が加算される', function () {
  var g = evGame(); EV.start(g, 'shirt'); var gauge = g.state.gauge; step(g, EV.LIMIT.shirt + 0.2);
  assert.strictEqual(g.event, null); assert.strictEqual(g.state.gauge, gauge + 6);
});
test('イベント3 ハンガー: 左右にドラッグすると外れる（途中はカゴから出せない）', function () {
  var g = evGame(); var ev = EV.start(g, 'hanger'); assert.ok(ev);
  g.pointerDown(300, 540, 1); assert.strictEqual(g.drag, null);
  g.pointerMove(240, 540, 1); assert.ok(g.event, 'まだ外れない');
  g.pointerMove(350, 540, 1); g.pointerMove(240, 540, 1); g.pointerMove(350, 540, 1);
  assert.strictEqual(g.event, null); g.pointerUp(350, 540, 1);
  dragTo(g, 100, POLE_Y[0]); assert.strictEqual(g.state.hung, 1);
});
test('イベント3 ハンガー: 一方向に動かすだけでは外れない／時間切れで加算', function () {
  var g = evGame(); EV.start(g, 'hanger'); g.pointerDown(300, 540, 1); g.pointerMove(100, 540, 1); g.pointerMove(0, 540, 1);
  assert.ok(g.event); var gauge = g.state.gauge; step(g, EV.LIMIT.hanger + 0.2);
  assert.strictEqual(g.event, null); assert.strictEqual(g.state.gauge, gauge + 10);
});
test('イベント4 バサミ: 光って落ちる前にタップでキャッチ', function () {
  var g = evGame(); hangFirst(g, 1); var ev = EV.start(g, 'clothespin'); assert.strictEqual(ev.phase, 'warn');
  assert.strictEqual(g.hung[0].skipPeg, 0, '外れたバサミは描かない');
  step(g, 0.5); g.pointerDown(ev.px, ev.py, 1);
  assert.strictEqual(g.event, null); assert.strictEqual(g.hung[0].skipPeg, undefined);
});
test('イベント4 バサミ: 落ち始めてからでもタップでキャッチできる', function () {
  var g = evGame(); hangFirst(g, 1); var ev = EV.start(g, 'clothespin');
  step(g, EV.WARN + 0.3); assert.strictEqual(ev.phase, 'fall'); assert.ok(ev.py > ev.x0 * 0 + 150);
  g.pointerDown(ev.px, ev.py, 1); assert.strictEqual(g.event, null);
});
test('イベント4 バサミ: 落ちたら加算され、カゴ脇の予備を竿に運んで取り直す', function () {
  var g = evGame(); hangFirst(g, 1); var ev = EV.start(g, 'clothespin'), gauge = g.state.gauge;
  step(g, 4); assert.strictEqual(ev.phase, 'fell'); assert.strictEqual(g.state.gauge, gauge + 7);
  assert.ok(g.hung[0].loose);
  var T = EV.TRAY, p = EV.pegPos(g.hung[0]);
  g.pointerDown(T.x + 20, T.y + 10, 1); g.pointerMove(p.x, p.y + 30, 1); g.draw(mockCtx()); g.pointerUp(p.x, p.y + 20, 1);
  assert.strictEqual(g.event, null); assert.ok(!g.hung[0].loose); assert.strictEqual(g.hung[0].skipPeg, undefined);
});
test('イベント4 バサミ: 予備を的外れに離しても取り直せない', function () {
  var g = evGame(); hangFirst(g, 1); var ev = EV.start(g, 'clothespin'); step(g, 4);
  var T = EV.TRAY; g.pointerDown(T.x + 20, T.y + 10, 1); g.pointerUp(400, 450, 1);
  assert.ok(g.event && g.hung[0].loose);
});
test('イベント: 同時に起きるのは1つだけ。干した物がないと靴下・バサミは起きない', function () {
  var g = evGame(); assert.ok(!EV.canStart(g, 'sock') && !EV.canStart(g, 'clothespin'));
  assert.ok(EV.start(g, 'hanger')); assert.strictEqual(EV.start(g, 'shirt'), null);
});
test('イベント: 抽選でゲーム中に自動発生し、対処不要ならゲージが増える', function () {
  var g = newGame({ eventChance: 1, eventInterval: 1 }); g.rng = function () { return 0.6; };   // 起こせるイベント（shirt / hanger / sheet）の真ん中＝hanger
  step(g, 1.1); assert.ok(g.event && g.event.id === 'hanger');
  step(g, EV.LIMIT.hanger + 0.2); assert.ok(g.state.gauge >= 30);
});
test('イベント: 既定ではイベントは起きない（eventChance 0）', function () {
  var g = newGame(); step(g, 30); assert.strictEqual(g.event, null);
});
test('描画: 各イベント発生中の画面が描ける', function () {
  ['sock', 'shirt', 'hanger', 'clothespin', 'gust', 'sheet'].forEach(function (id) {
    var g = evGame(); hangFirst(g, 2); EV.start(g, id);
    g.draw(mockCtx()); step(g, 1.5); g.draw(mockCtx()); step(g, 3); g.draw(mockCtx());
  });
});

// ---- S6: イライライベント5〜7 ----
function hangAnywhere(g) {   // 次の洗濯物が干せる空きを探して干す
  var it = g.queue[g.next], n = g.hung.length;
  [0, 1].forEach(function (pi) { for (var x = 30; x <= 450; x += 8) { var sl = g.hung.length === n && g.findSlot(it, x, POLE_Y[pi]); if (sl) { dragTo(g, sl.x, POLE_Y[pi]); break; } } });
}
function lastGame() {   // 最後の1枚を干す直前まで進めたゲーム
  var g = newGame({ eventChance: 0.6 }); g.rng = function () { return 0; };
  var i, xs = [40, 110, 180, 250, 320, 400];
  for (i = 0; i < 9; i++) dragTo(g, xs[i % 6] + (i >= 6 ? 20 : 0), POLE_Y[i < 5 ? 0 : 1]);
  return g;
}
test('イベント5 突風: 干した洗濯物がずれ、ドラッグで元の位置に戻すと解消', function () {
  var g = evGame(); hangFirst(g, 3); var xs = g.hung.map(function (h) { return h.x; });
  var ev = EV.start(g, 'gust'); assert.ok(ev && ev.items.length === 2);
  ev.items.forEach(function (h) { assert.ok(Math.abs(h.x - h.ox) >= 20, 'ずれた'); });
  g.pointerDown(300, 560, 9); assert.strictEqual(g.drag, null, '直すまでカゴから出せない');
  ev.items.slice().forEach(function (h) {
    var py = POLE_Y[h.pole]; g.pointerDown(h.x, py + 40, 1); g.pointerMove(h.ox + 10, py + 40, 1); g.pointerUp(h.ox + 10, py + 40, 1);
  });
  assert.strictEqual(g.event, null);
  assert.deepStrictEqual(g.hung.map(function (h) { return h.x; }), xs, '元の位置に戻る');
});
test('イベント5 突風: 元の位置から遠く離すと戻らない／時間切れで加算され元に戻る', function () {
  var g = evGame(); hangFirst(g, 2); var ev = EV.start(g, 'gust'), h = ev.items[0], py = POLE_Y[h.pole], xs0 = h.ox;
  g.pointerDown(h.x, py + 40, 1); g.pointerMove(h.ox + 120 * (h.ox > 240 ? -1 : 1), py + 40, 1); g.pointerUp(h.ox, py + 40, 1);
  assert.ok(g.event); var gauge = g.state.gauge; step(g, EV.LIMIT.gust + 0.2);
  assert.strictEqual(g.event, null); assert.strictEqual(g.state.gauge, gauge + 10);
  assert.strictEqual(h.x, xs0); g.hung.forEach(function (x) { assert.strictEqual(x.ox, undefined); });
});
test('イベント5 突風: 干した物がないと起きない', function () { assert.ok(!EV.canStart(evGame(), 'gust')); });
test('イベント6 シーツ: 端をドラッグしてほどくと解消（手を離すと端は戻る）', function () {
  var g = evGame(); var ev = EV.start(g, 'sheet'); assert.ok(ev); var H = EV.sheetHandle(ev);
  g.pointerDown(300, 560, 9); assert.strictEqual(g.drag, null, 'ほどくまでカゴから出せない');
  g.pointerDown(H.x, H.y, 1); g.pointerMove(H.x + 100, H.y + 40, 1); g.pointerUp(H.x + 100, H.y + 40, 1);
  assert.ok(g.event && ev.prog > 0); assert.strictEqual(ev.hx, H.x);
  g.pointerDown(H.x, H.y, 1); g.pointerMove(H.x + 150, H.y, 1); g.pointerMove(H.x - 150, H.y, 1); g.pointerUp(H.x, H.y, 1);
  assert.strictEqual(g.event, null);
  dragTo(g, 100, POLE_Y[0]); assert.strictEqual(g.state.hung, 1);
});
test('イベント6 シーツ: 端以外を触っても進まない／時間切れで加算', function () {
  var g = evGame(); var ev = EV.start(g, 'sheet'); g.pointerDown(20, 650, 1); g.pointerMove(400, 650, 1); assert.strictEqual(ev.prog, 0);
  var gauge = g.state.gauge; step(g, EV.LIMIT.sheet + 0.2); assert.strictEqual(g.event, null); assert.strictEqual(g.state.gauge, gauge + 12);
});
test('イベント7 まだある: 最後の1枚の直後にクリアが取り消され、追加で1枚干すと解消→クリア', function () {
  var g = lastGame(); assert.strictEqual(g.state.hung, 9);
  hangAnywhere(g);
  assert.ok(g.event && g.event.id === 'lastOne'); assert.strictEqual(g.screen, 'playing'); assert.strictEqual(g.state.hung, 10);
  assert.strictEqual(g.remaining(), 1); assert.strictEqual(g.state.config.target, 11);
  step(g, EV.REVEAL + 0.1); var gauge = g.state.gauge;
  hangAnywhere(g);
  assert.strictEqual(g.event, null); assert.strictEqual(g.screen, 'cleared'); assert.ok(g.state.gauge <= gauge);
});
test('イベント7 まだある: 演出中はカゴに触れない／時間切れで加算、1ゲームに1回だけ', function () {
  var g = lastGame(); hangAnywhere(g); assert.ok(g.event);
  g.pointerDown(300, 560, 1); assert.strictEqual(g.drag, null, '演出中は取れない');
  step(g, EV.LIMIT.lastOne + 0.2); assert.strictEqual(g.event, null);
  hangAnywhere(g); assert.strictEqual(g.screen, 'cleared', '2回目は起きずにクリア');
});
test('イベント7 まだある: eventChance 0（既定）では起きずに普通にクリア', function () {
  var g = newGame(); var i, xs = [40, 110, 180, 250, 320, 400];
  for (i = 0; i < 10; i++) dragTo(g, xs[i % 6] + (i >= 6 ? 20 : 0), POLE_Y[i < 5 ? 0 : 1]);
  assert.strictEqual(g.screen, 'cleared'); assert.strictEqual(g.event, null);
});
test('描画: まだある（演出中・演出後）の画面が描ける', function () {
  var g = lastGame(); hangAnywhere(g); g.draw(mockCtx()); step(g, 0.3); g.draw(mockCtx()); step(g, 1); g.draw(mockCtx());
});

// ---- S7 演出と調整 ----
var FX = require('./fx.js');
test('S7 雨雲: 時間とともに画面端から近づき、大きく・暗くなる', function () {
  var a = FX.cloudAt(0.05), b = FX.cloudAt(0.5), c = FX.cloudAt(1);
  assert.ok(FX.cloudAt(0).visible === false);
  assert.ok(a.x < 0, '最初は画面の左端の外から');
  assert.ok(a.x < b.x && b.x < c.x); assert.ok(a.s < b.s && b.s < c.s);
  assert.ok(FX.darkness(0.1) < FX.darkness(0.5) && FX.darkness(0.5) < FX.darkness(1));
  assert.strictEqual(FX.darkness(0), 0);
});
test('S7 雨: 雨粒は降り始め(RAIN_START)から出て、だんだん増える', function () {
  assert.strictEqual(FX.dropCount(0), 0); assert.strictEqual(FX.dropCount(FX.RAIN_START - 0.01), 0);
  var n1 = FX.dropCount(FX.RAIN_START + 0.1), n2 = FX.dropCount(0.95);
  assert.ok(n1 > 0 && n2 > n1);
});
test('S7 進行度: 雨タイマーから 0〜1 で決まる', function () {
  var s = L.createState(); assert.strictEqual(FX.progress(s), 0);
  s.timeLeft = s.config.rainTime / 2; assert.strictEqual(FX.progress(s), 0.5);
  s.timeLeft = 0; assert.strictEqual(FX.progress(s), 1);
});
test('S7 効果音: 干す・コンボ・失敗・雨・クリア/失敗の各音が鳴る（AudioContext なしでも落ちない）', function () {
  var log = [], g = new GM.Game({ sound: function (n, a) { log.push(n); } }); g.start();
  dragTo(g, 100, POLE_Y[0]); assert.deepStrictEqual(log, ['hang']);
  dragTo(g, 200, POLE_Y[0]); dragTo(g, 300, POLE_Y[0]); assert.strictEqual(log[log.length - 1], 'combo');
  g.pointerDown(300, 560, 1); g.pointerMove(100, 420, 1); g.pointerUp(100, 420, 1); assert.strictEqual(log[log.length - 1], 'miss');
  g.state.timeLeft = g.state.config.rainTime * (1 - FX.RAIN_START) - 0.5; g.update(1); g.update(1);
  assert.strictEqual(log.filter(function (n) { return n === 'rain'; }).length, 1, '雨の音は1回だけ');
  var sfx = FX.createSfx(null); sfx.unlock(); sfx.names.forEach(function (n) { sfx.play(n, 1); });
  var g2 = new GM.Game({ sound: function (n) { log.push(n); } }); g2.start(); log.length = 0;
  g2.state.gauge = 100; g2.checkEnd(); assert.deepStrictEqual(log, ['fail']);
});
test('S7 コンボ演出: 干すとキラキラが出て、スッキリの段階で光る', function () {
  var g = newGame(); dragTo(g, 100, POLE_Y[0]); assert.strictEqual(g.bursts.length, 1); assert.strictEqual(g.bursts[0].level, 0);
  assert.ok(g.flashAt < 0);
  dragTo(g, 200, POLE_Y[0]); dragTo(g, 300, POLE_Y[0]);
  assert.strictEqual(g.bursts[2].level, 1); assert.ok(g.flashAt >= 0 && g.flashLv === 1);
  assert.ok(g.bursts[2].n > g.bursts[0].n);
});
test('S7 描画: 雨雲・雨・コンボ演出つきの画面が描ける', function () {
  var g = newGame(); dragTo(g, 100, POLE_Y[0]); dragTo(g, 200, POLE_Y[0]); dragTo(g, 300, POLE_Y[0]);
  [0, 0.3, 0.7, 0.9, 1].forEach(function (p) { g.state.timeLeft = g.state.config.rainTime * (1 - p); g.draw(mockCtx()); });
  g.update(0.1); g.draw(mockCtx());
});
// 通しプレイ（決まった乱数で、イベントは放置する最悪ケース）：普通の速さ・普通のミスなら多くがクリアでき、
// ゆっくりすぎると雨に間に合わない。ゲージはミスが重なれば失敗になる＝どちらも破綻していない
function playThrough(seed, interval, miss) {
  var s = seed >>> 0, r = function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  var g = new GM.Game({ rng: r, config: { eventChance: L.CONFIG.eventChance } }); g.start();
  var next = 1;
  for (var t = 0; t < 80 && g.screen === 'playing'; t += 0.05) {
    g.update(0.05);
    if (t < next || g.next >= g.queue.length || g.drag) continue;
    next = t + interval * (0.7 + 0.6 * r());
    var item = g.queue[g.next]; g.pointerDown(300, 560, 1);
    if (!g.drag) { next = t + 0.3; continue; }
    if (r() < miss) { g.pointerMove(300, 300, 1); g.pointerUp(300, 330, 1); continue; }
    var ok = false;
    for (var pi = 0; pi < 2 && !ok; pi++) for (var x = 40; x < 450 && !ok; x += 10) {
      var sl = g.findSlot(item, x, POLE_Y[pi]);
      if (sl) { g.pointerMove(sl.x, POLE_Y[pi] + 44, 1); g.pointerUp(sl.x, POLE_Y[pi] + 44, 1); ok = true; }
    }
    if (!ok) g.pointerUp(300, 560, 1);
  }
  return g;
}
function clearRate(interval, miss) {
  var c = 0, N = 60; for (var i = 1; i <= N; i++) if (playThrough(i * 7919, interval, miss).screen === 'cleared') c++;
  return c / N;
}
test('S7 通しプレイ: 手際のよい人は高確率でクリア、ゆっくりな人は雨に間に合わないことが多い', function () {
  var good = clearRate(2.5, 0.05), mid = clearRate(3.5, 0.15), slow = clearRate(6, 0.3);
  assert.ok(good >= 0.7, 'good ' + good); assert.ok(mid >= 0.3 && mid < good, 'mid ' + mid); assert.ok(slow <= 0.3, 'slow ' + slow);
});
test('S7 通しプレイ: ミスだらけならイライラ爆発で失敗、全部成功ならゲージは満タンにならない', function () {
  var g = playThrough(1, 2.5, 1); assert.strictEqual(g.screen, 'failed'); assert.ok(g.state.gauge >= 100);
  var g2 = playThrough(3, 2.5, 0); assert.ok(g2.state.gauge < 100);
});

// S8 公開準備
test('S8 メタタグ: OGP・Twitter カードが絶対 URL で入っている', function () {
  var fs = require('fs'), path = require('path');
  var html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  var base = 'https://muse-motoko.github.io/iraira-laundry/';
  ['og:title', 'og:description', 'og:url', 'og:image', 'twitter:card', 'twitter:image'].forEach(function (k) {
    assert.ok(html.indexOf('"' + k + '"') >= 0, k + ' がない');
  });
  assert.ok(html.indexOf('content="' + base + 'ogp.png"') >= 0);
  var png = fs.readFileSync(path.join(__dirname, 'ogp.png'));
  assert.strictEqual(png.readUInt32BE(16), 1200); assert.strictEqual(png.readUInt32BE(20), 630);
});
test('S8 個人情報: ソースに個人名・メール・ローカルパスがない', function () {
  var fs = require('fs'), path = require('path');
  var bad = /muse(?!-motoko\.github\.io)|motoko(?!\.github\.io)|wagom|ちょこ|素子|[\w.-]+@[\w-]+\.[a-z]+|\/home\/|\/Users\//i;
  fs.readdirSync(__dirname).filter(function (f) { return /\.(js|html)$/.test(f) && f !== 'test.js'; }).forEach(function (f) {
    assert.ok(!bad.test(fs.readFileSync(path.join(__dirname, f), 'utf8')), f + ' に個人を特定しうる表記がある');
  });
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
