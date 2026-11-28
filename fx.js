/* イライラ洗濯物 - 演出（雨雲の接近・雨・コンボ演出・効果音、UMD）
   DOM には依存しない（効果音の AudioContext だけは、あれば使い、なければ無音）。
   座標は論理サイズ 480x720。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IrairaFx = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var W = 480, H = 720;
  var RAIN_START = 0.65;     // 雨粒が降り始める進行度（雨タイマーの65%経過＝残り35%）
  var DARK_MAX = 0.5;        // 暗さの最大の濃さ

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function smooth(a, b, v) { var x = clamp((v - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); }
  function hash(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

  // 雨タイマーの進行度 0（開始）〜1（雨）
  function progress(state) { return clamp(1 - state.timeLeft / state.config.rainTime, 0, 1); }

  // 雨雲：画面の左端の外から入ってきて、だんだん大きくなりながら中央上へ
  function cloudAt(p) {
    var e = smooth(0, 0.7, p);
    return { x: -170 + (240 + 170) * e, y: 100 - 10 * e, s: 0.55 + 0.55 * e, visible: p > 0.02 };
  }
  function darkness(p) { return DARK_MAX * smooth(0.25, 1, p); }
  function rainIntensity(p) { return p < RAIN_START ? 0 : smooth(0, 1, (p - RAIN_START) / (1 - RAIN_START)); }
  function dropCount(p) { return Math.round(130 * rainIntensity(p)); }

  // 画面全体を暗くする（洗濯物の上から薄くかける。HUD より下）
  function drawDark(c, p) {
    var d = darkness(p);
    if (d <= 0.005) return;
    c.save();
    c.fillStyle = 'rgba(22,32,52,' + d.toFixed(3) + ')'; c.fillRect(0, 0, W, H);
    // 雲のある上の方はさらに暗く
    var g = c.createLinearGradient(0, 0, 0, 360);
    g.addColorStop(0, 'rgba(10,16,30,' + (d * 0.6).toFixed(3) + ')'); g.addColorStop(1, 'rgba(10,16,30,0)');
    c.fillStyle = g; c.fillRect(0, 0, W, 360);
    c.restore();
  }

  // 雨粒（時刻 t だけから決まる）
  function drawRain(c, p, t) {
    var n = dropCount(p);
    if (!n) return;
    var inten = rainIntensity(p), len = 14 + 14 * inten;
    c.save(); c.lineCap = 'round';
    c.strokeStyle = 'rgba(200,225,255,' + (0.35 + 0.35 * inten).toFixed(2) + ')'; c.lineWidth = 1.6;
    c.beginPath();
    for (var i = 0; i < n; i++) {
      var sp = 520 + hash(i + 7) * 380, ph = hash(i + 91);
      var y = ((t * sp + ph * (H + 80)) % (H + 80)) - 60;
      var x = hash(i + 3) * (W + 80) - 40 - y * 0.18;
      c.moveTo(x, y); c.lineTo(x - len * 0.18, y + len);
    }
    c.stroke();
    // 床のはねかえり
    c.strokeStyle = 'rgba(220,235,255,0.5)'; c.lineWidth = 1.2;
    for (var k = 0; k < Math.round(n / 5); k++) {
      var ph2 = (t * 3 + hash(k + 40)) % 1, bx = hash(k + 200) * W, by = 570 + hash(k + 11) * 140;
      c.globalAlpha = 1 - ph2; c.beginPath(); c.ellipse(bx, by, 3 + 7 * ph2, 1.5 + 2.5 * ph2, 0, 0, 7); c.stroke();
    }
    c.restore();
  }

  // 雨が近いことを示す画面の縁の暗がり（残りわずかで脈打つ）
  function drawVignette(c, p, t) {
    if (p < 0.8) return;
    var a = (p - 0.8) / 0.2 * (0.28 + 0.07 * Math.sin(t * 6));
    var g = c.createRadialGradient(240, 360, 200, 240, 360, 440);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(30,10,20,' + a.toFixed(3) + ')');
    c.save(); c.fillStyle = g; c.fillRect(0, 0, W, H); c.restore();
  }

  // ---------- コンボ演出 ----------
  // 干せた瞬間のキラキラ。level：コンボ段階（スッキリボーナスごとに 1, 2, 3…。0＝通常）
  function burst(list, x, y, level, born) {
    var n = level ? 14 + level * 6 : 6, ring = level > 0;
    list.push({ x: x, y: y, level: level, n: n, ring: ring, born: born, life: level ? 0.9 : 0.5 });
    if (list.length > 20) list.shift();
  }
  var COLORS = ['#ffd54f', '#fff59d', '#ffffff', '#ffab40', '#80deea'];
  function drawBursts(c, list, t) {
    list.forEach(function (b) {
      var a = (t - b.born) / b.life;
      if (a < 0 || a >= 1) return;
      c.save(); c.globalAlpha = 1 - a;
      if (b.ring) {
        c.strokeStyle = '#fff176'; c.lineWidth = 5 * (1 - a) + 1; c.beginPath(); c.arc(b.x, b.y, 14 + 70 * a, 0, 7); c.stroke();
      }
      for (var i = 0; i < b.n; i++) {
        var ang = hash(i * 3.1 + b.born * 7) * 6.283, sp = (40 + hash(i + 17) * (b.level ? 110 : 60));
        var px = b.x + Math.cos(ang) * sp * a, py = b.y + Math.sin(ang) * sp * a + 40 * a * a;
        c.fillStyle = COLORS[i % COLORS.length];
        var r = (b.level ? 4 : 3) * (1 - a * 0.6);
        c.beginPath();   // 4つ角の星
        for (var k = 0; k < 8; k++) { var rr = k % 2 ? r * 0.4 : r * 1.6, aa = k * Math.PI / 4 + a * 3; c.lineTo(px + Math.cos(aa) * rr, py + Math.sin(aa) * rr); }
        c.closePath(); c.fill();
      }
      c.restore();
    });
  }
  // コンボ段階（スッキリが出たとき）の画面の光
  function drawFlash(c, born, t, level) {
    var a = (t - born) / 0.45;
    if (born < 0 || a < 0 || a >= 1) return;
    c.save(); c.globalAlpha = (1 - a) * Math.min(0.45, 0.2 + level * 0.08);
    var g = c.createRadialGradient(240, 300, 20, 240, 300, 420);
    g.addColorStop(0, '#fffde7'); g.addColorStop(1, 'rgba(255,241,118,0)');
    c.fillStyle = g; c.fillRect(0, 0, W, H); c.restore();
  }

  // ---------- 効果音（WebAudio 自前生成。使えない環境では無音） ----------
  function createSfx(AC) {
    var ctx = null, muted = false;
    AC = AC || (typeof self !== 'undefined' && (self.AudioContext || self.webkitAudioContext));
    function ensure() {
      if (ctx || !AC) return ctx;
      try { ctx = new AC(); } catch (e) { ctx = null; }
      return ctx;
    }
    function tone(freq, dur, type, vol, delay, slideTo) {
      var a = ensure(); if (!a || muted) return;
      var t0 = a.currentTime + (delay || 0), o = a.createOscillator(), g = a.createGain();
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t0);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol || 0.15, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(a.destination); o.start(t0); o.stop(t0 + dur + 0.05);
    }
    function noise(dur, vol, freq) {
      var a = ensure(); if (!a || muted) return;
      var n = Math.floor(a.sampleRate * dur), buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
      s.buffer = buf; f.type = 'bandpass'; f.frequency.value = freq || 3000; g.gain.value = vol || 0.1;
      s.connect(f); f.connect(g); g.connect(a.destination); s.start();
    }
    var sounds = {
      hang: function () { tone(660, 0.09, 'triangle', 0.14); tone(990, 0.07, 'sine', 0.06, 0.03); },   // ぴたっ
      combo: function (lv) { [523, 659, 784, 1047, 1319].slice(0, Math.min(5, 2 + (lv || 1))).forEach(function (f, i) { tone(f, 0.18, 'triangle', 0.13, i * 0.07); }); },
      miss: function () { tone(220, 0.22, 'sawtooth', 0.09, 0, 110); },
      event: function () { tone(330, 0.1, 'square', 0.06); tone(262, 0.14, 'square', 0.06, 0.09); },
      rain: function () { noise(1.2, 0.12, 2500); tone(90, 0.8, 'sine', 0.1, 0, 60); },   // ごろごろ＋ざあ
      clear: function () { [523, 659, 784, 1047].forEach(function (f, i) { tone(f, 0.3, 'triangle', 0.15, i * 0.12); }); },
      fail: function () { [392, 330, 262, 196].forEach(function (f, i) { tone(f, 0.3, 'sawtooth', 0.08, i * 0.14); }); }
    };
    return {
      play: function (name, arg) { try { if (sounds[name]) sounds[name](arg); } catch (e) { /* 無音で続ける */ } },
      unlock: function () { var a = ensure(); if (a && a.state === 'suspended') a.resume(); },
      setMuted: function (m) { muted = !!m; },
      names: Object.keys(sounds)
    };
  }

  return {
    RAIN_START: RAIN_START, DARK_MAX: DARK_MAX,
    progress: progress, cloudAt: cloudAt, darkness: darkness, rainIntensity: rainIntensity, dropCount: dropCount,
    drawDark: drawDark, drawRain: drawRain, drawVignette: drawVignette,
    burst: burst, drawBursts: drawBursts, drawFlash: drawFlash, createSfx: createSfx
  };
}));
