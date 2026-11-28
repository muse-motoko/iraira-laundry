/* イライラ洗濯物 - 純粋ロジック（DOM/Canvas 非依存、UMD） */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IrairaLogic = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CONFIG = {
    gaugeMax: 100,        // これ以上でイライラ爆発（失敗）
    gaugeStart: 20,
    rainTime: 60,         // 雨までの秒数
    target: 10,           // 雨までに干す枚数（クリア条件）
    hangRelief: 2,        // 干せたときのゲージ減少（基本）
    missPenalty: 10,      // 干し損ねのゲージ増加
    comboStep: 3,         // この回数ごとにスッキリボーナス
    comboRelief: 4,       // スッキリボーナスの追加ゲージ減少（コンボ段階ごと）
    eventInterval: 5,     // イベント抽選の間隔（秒）
    eventChance: 0.6      // 抽選時にイベントが発生する確率
  };

  // delta: ゲージ増減（正=イライラ増、負=スッキリ）。weight: 抽選の重み
  var EVENTS = [
    { id: 'sock',       delta: 8,  weight: 3 },  // 靴下が片方だけない
    { id: 'shirt',      delta: 6,  weight: 3 },  // シャツが裏返し・袖が絡まっている
    { id: 'hanger',     delta: 10, weight: 3 },  // ハンガーがカゴの中で絡まって取れない
    { id: 'clothespin', delta: 7,  weight: 3 },  // 洗濯バサミを落とす
    { id: 'gust',       delta: 10, weight: 3 },  // 突風で干した洗濯物が煽られる
    { id: 'sheet',      delta: 12, weight: 2 },  // 大きなシーツが竿に巻き付く
    { id: 'lastOne',    delta: 9,  weight: 1 }   // 干し終わったと思ったらカゴの底にもう1枚
  ];

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function createState(opts) {
    var c = Object.assign({}, CONFIG, opts || {});
    return {
      config: c,
      gauge: c.gaugeStart,
      timeLeft: c.rainTime,
      hung: 0,
      combo: 0,
      maxCombo: 0,
      eventClock: 0,
      status: 'playing'     // 'playing' | 'cleared' | 'failed'
    };
  }

  // rng は 0以上1未満を返す関数（テストで差し替え可能）
  function pickEvent(rng, events) {
    var list = events || EVENTS;
    var total = 0, i;
    for (i = 0; i < list.length; i++) total += list[i].weight;
    var r = rng() * total;
    for (i = 0; i < list.length; i++) {
      r -= list[i].weight;
      if (r < 0) return list[i];
    }
    return list[list.length - 1];
  }

  // イベント抽選：発生しなければ null
  function rollEvent(state, rng) {
    if (rng() >= state.config.eventChance) return null;
    return pickEvent(rng);
  }

  function judge(state) {
    if (state.status !== 'playing') return state.status;
    if (state.gauge >= state.config.gaugeMax) state.status = 'failed';
    else if (state.hung >= state.config.target) state.status = 'cleared';
    else if (state.timeLeft <= 0) state.status = 'failed';
    return state.status;
  }

  function addGauge(state, delta) {
    state.gauge = clamp(state.gauge + delta, 0, state.config.gaugeMax);
  }

  function applyEvent(state, ev) {
    if (state.status !== 'playing' || !ev) return state;
    addGauge(state, ev.delta);
    judge(state);
    return state;
  }

  // 洗濯物を干せた：スッキリコンボ加算
  function hangSuccess(state) {
    if (state.status !== 'playing') return state;
    var c = state.config;
    state.combo += 1;
    state.hung += 1;
    if (state.combo > state.maxCombo) state.maxCombo = state.combo;
    var relief = c.hangRelief;
    if (state.combo % c.comboStep === 0) {
      relief += c.comboRelief * (state.combo / c.comboStep);
    }
    addGauge(state, -relief);
    judge(state);
    return state;
  }

  // 干し損ね：コンボ途切れ、ゲージ上昇
  function hangMiss(state) {
    if (state.status !== 'playing') return state;
    state.combo = 0;
    addGauge(state, state.config.missPenalty);
    judge(state);
    return state;
  }

  // 時間経過：雨タイマー減少とイベント抽選。発生したイベントの配列を返す
  function tick(state, dt, rng) {
    var fired = [];
    if (state.status !== 'playing') return fired;
    state.timeLeft = Math.max(0, state.timeLeft - dt);
    state.eventClock += dt;
    while (state.eventClock >= state.config.eventInterval && state.status === 'playing') {
      state.eventClock -= state.config.eventInterval;
      var ev = rollEvent(state, rng);
      if (ev) { fired.push(ev); applyEvent(state, ev); }
    }
    judge(state);
    return fired;
  }

  // クリア時の評価タイトル（ゲージの余裕・残り時間・最大コンボで決まる）
  function rating(state) {
    var g = state.gauge, t = state.timeLeft;
    if (g <= 10 && t >= 20) return '洗濯の神';
    if (g <= 10) return '無我の境地の干し職人';
    if (t >= 25 && g <= 40) return 'ご近所の干し名人';
    if (t < 10) return '雨ギリギリの綱渡り';
    if (g >= 70) return 'イライラの末の辛勝';
    if (state.maxCombo >= 6) return 'リズム干しの達人';
    return 'そこそこの干し係';
  }

  return {
    rating: rating,
    CONFIG: CONFIG, EVENTS: EVENTS,
    createState: createState, pickEvent: pickEvent, rollEvent: rollEvent,
    applyEvent: applyEvent, hangSuccess: hangSuccess, hangMiss: hangMiss,
    tick: tick, judge: judge
  };
}));
