/* イライラ洗濯物 - 洗濯物の描画と風の揺れ（Canvas 2D 自前描画、UMD）
   各アイテムはローカル座標（原点＝竿との接点、y は下向き）で形を定義し、
   描くすべての頂点を warp()（正弦波）で歪ませて風に揺らす。
   ctx を受け取るだけで DOM には依存しない。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IrairaLaundry = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PI = Math.PI;

  // ---------- 幾何ヘルパー ----------
  function rng(seed) {
    var s = seed >>> 0;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  // ['M',x,y] ['L',x,y] ['C',x1,y1,x2,y2,x,y] から折れ線を作る
  function path(cmds) {
    var pts = [], cx = 0, cy = 0, j, t, u;
    cmds.forEach(function (s) {
      if (s[0] === 'C') {
        for (j = 1; j <= 12; j++) {
          t = j / 12; u = 1 - t;
          pts.push([u * u * u * cx + 3 * u * u * t * s[1] + 3 * u * t * t * s[3] + t * t * t * s[5],
                    u * u * u * cy + 3 * u * u * t * s[2] + 3 * u * t * t * s[4] + t * t * t * s[6]]);
        }
        cx = s[5]; cy = s[6];
      } else { cx = s[1]; cy = s[2]; pts.push([cx, cy]); }
    });
    return pts;
  }
  // 辺を細かく刻む（刻まないと風で歪ませたときに直線のままになる）
  function dense(pts, closed, step) {
    var out = [], n = pts.length, m = closed ? n : n - 1, i, j, a, b, k;
    for (i = 0; i < m; i++) {
      a = pts[i]; b = pts[(i + 1) % n];
      k = Math.max(1, Math.ceil(Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1])) / step));
      for (j = 0; j < k; j++) out.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]);
    }
    if (!closed) out.push(pts[n - 1]);
    return out;
  }
  function mirror(pts) { return pts.map(function (p) { return [-p[0], p[1]]; }).reverse(); }
  function rect(x, y, w, h) { return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; }
  function circle(cx, cy, r, n) {
    var out = [], i; n = n || 10;
    for (i = 0; i < n; i++) out.push([cx + Math.cos(i / n * 2 * PI) * r, cy + Math.sin(i / n * 2 * PI) * r]);
    return out;
  }
  function ellipse(cx, cy, rx, ry, n) {
    var out = [], i; n = n || 14;
    for (i = 0; i < n; i++) out.push([cx + Math.cos(i / n * 2 * PI) * rx, cy + Math.sin(i / n * 2 * PI) * ry]);
    return out;
  }

  // ---------- 風 ----------
  // 全体の風の強さ（0 付近〜1.2 付近でゆっくり変わる突風）
  function windAt(t) {
    return { lean: 0.55 + 0.45 * Math.sin(t * 0.55) + 0.2 * Math.sin(t * 1.9) };
  }
  // 頂点を正弦波で歪ませる関数を返す。竿に留めた上部(pin 以上)は動かず、下に行くほど大きく揺れる
  function makeWarp(def, phase, t, gain) {
    var A = def.amp * (gain === undefined ? 1 : gain), span = def.h - def.pin, wnd = windAt(t);
    return function (x, y) {
      var k = (y - def.pin) / span;
      if (k <= 0) return [x, y];
      if (k > 1) k = 1;
      k = Math.pow(k, 1.2);
      var dx = A * k * (0.55 * Math.sin(t * 2.3 + y * 0.045 + phase) +
                        0.35 * Math.sin(t * 4.1 + y * 0.1 + x * 0.05 + phase * 2) + 0.9 * wnd.lean);
      var dy = A * 0.3 * k * Math.sin(t * 3.3 + x * 0.08 + phase) - Math.abs(dx) * 0.12 * k;
      return [x + dx, y + dy];
    };
  }

  // ---------- 描画ヘルパー（G = { c, w }）----------
  function trace(G, pts, closed) {
    var c = G.c, p = dense(pts, closed, 7), i, q;
    c.beginPath();
    for (i = 0; i < p.length; i++) {
      q = G.w(p[i][0], p[i][1]);
      if (i) c.lineTo(q[0], q[1]); else c.moveTo(q[0], q[1]);
    }
    if (closed) c.closePath();
  }
  function fillP(G, pts, style) { trace(G, pts, true); G.c.fillStyle = style; G.c.fill(); }
  function strokeP(G, pts, style, w, closed, dash) {
    var c = G.c;
    trace(G, pts, closed);
    c.strokeStyle = style; c.lineWidth = w; c.lineJoin = 'round'; c.lineCap = 'round';
    c.setLineDash(dash || []); c.stroke(); c.setLineDash([]);
  }
  function clipP(G, pts) { trace(G, pts, true); G.c.clip(); }
  function line(G, x1, y1, x2, y2, style, w, dash) { strokeP(G, [[x1, y1], [x2, y2]], style, w, false, dash); }
  function lerpColor(a, b, k) { return 'rgb(' + a.map(function (v, i) { return Math.round(v + (b[i] - v) * k); }).join(',') + ')'; }

  // 縦のしわ（布のたるみ）：暗い帯を重ねてぼかし、隣に明るい筋を置く
  function fold(G, cx, w, y0, y1, tilt, a) {
    var s, ss = [1, 0.62, 0.3];
    for (s = 0; s < 3; s++)
      fillP(G, [[cx - w * ss[s] / 2, y0], [cx + w * ss[s] / 2, y0], [cx + w * ss[s] / 2 + tilt, y1], [cx - w * ss[s] / 2 + tilt, y1]],
        'rgba(20,20,45,' + (a / 3) + ')');
    fillP(G, [[cx + w * 0.7, y0], [cx + w * 1.0, y0], [cx + w * 1.0 + tilt, y1], [cx + w * 0.7 + tilt, y1]],
      'rgba(255,255,255,' + (a * 0.75) + ')');
  }
  // 斜めの短いしわ（脇・袖の付け根）
  function crease(G, x1, y1, x2, y2, bend, a) {
    var mx = (x1 + x2) / 2 + bend, my = (y1 + y2) / 2;
    strokeP(G, [[x1, y1], [mx, my], [x2, y2]], 'rgba(15,15,40,' + a + ')', 1.6, false);
    strokeP(G, [[x1 + 2, y1 + 1], [mx + 2, my + 1], [x2 + 2, y2 + 1]], 'rgba(255,255,255,' + (a * 0.8) + ')', 1, false);
  }
  // 下に行くほど暗くなる陰（クリップ内で使う。グラデーションはローカル座標）
  function vshade(G, x0, y0, x1, y1, a) {
    var c = G.c, g = c.createLinearGradient(0, y0 + (y1 - y0) * 0.45, 0, y1);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(10,10,30,' + a + ')');
    c.fillStyle = g; c.fillRect(x0 - 20, y0 - 20, x1 - x0 + 90, y1 - y0 + 60);
  }
  function outline(G, pts, a) { strokeP(G, pts, 'rgba(20,20,35,' + (a || 0.5) + ')', 1.3, true); }
  function button(G, x, y, r, col) {
    fillP(G, circle(x + 0.8, y + 0.8, r, 9), 'rgba(0,0,0,0.25)');
    fillP(G, circle(x, y, r, 9), col);
    strokeP(G, circle(x, y, r * 0.62, 9), 'rgba(0,0,0,0.25)', 0.6, true);
    fillP(G, circle(x - r * 0.28, y - r * 0.28, r * 0.28, 5), 'rgba(0,0,0,0.5)');
    fillP(G, circle(x + r * 0.28, y + r * 0.28, r * 0.28, 5), 'rgba(0,0,0,0.5)');
  }
  function drawHanger(c) {
    c.save();
    c.strokeStyle = '#8e969d'; c.lineWidth = 2; c.lineJoin = 'round'; c.lineCap = 'round';
    c.beginPath(); c.moveTo(0, 9); c.lineTo(0, 3); c.arc(0, -2, 5, PI * 0.5, PI * 2, false); c.stroke();
    c.beginPath(); c.moveTo(0, 9); c.lineTo(-46, 25); c.lineTo(46, 25); c.closePath(); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 0.8;
    c.beginPath(); c.moveTo(1, 10); c.lineTo(46, 25); c.stroke();
    c.restore();
  }

  // ---------- 各アイテム ----------
  // 靴下（脚のゴム編み口が上、足先が右）
  var SOCK = path([['M', -17, 0], ['L', 17, 0], ['L', 16, 52], ['C', 18, 66, 48, 64, 52, 78],
    ['C', 55, 92, 20, 96, -2, 94], ['C', -18, 92, -21, 80, -18, 66], ['L', -17, 0]]);
  function paintSock(G, v) {
    var c = G.c, i, j, stripe = v === 'stripe';
    var base = stripe ? '#f4efe4' : '#33508d', acc = stripe ? '#d8453b' : '#f2c744';
    c.save(); clipP(G, SOCK);
    fillP(G, rect(-30, -4, 100, 110), base);
    if (stripe) {
      for (i = 0; i < 6; i++) fillP(G, rect(-30, 17 + i * 11, 40, 5.5), acc);          // 脚の縞
      fillP(G, [[16, 52], [60, 56], [60, 100], [-30, 100], [-30, 66]], base);
      for (i = 0; i < 3; i++) line(G, 8 + i * 14, 62 - i * 2, 14 + i * 14, 98, 'rgba(216,69,59,0.9)', 5); // 足の縞
    } else {
      for (j = 0; j < 11; j++) for (i = 0; i < 7; i++)                                 // 水玉
        fillP(G, circle(-12 + i * 9 + (j % 2) * 4.5, 20 + j * 8.2, 2.6, 8), 'rgba(250,250,250,0.92)');
    }
    // かかと・つま先の補強
    fillP(G, ellipse(-8, 82, 14, 14), acc); fillP(G, ellipse(48, 78, 11, 14), acc);
    // 編み目（V字のうね）
    for (j = 14; j < 100; j += 4) for (i = -18; i < 56; i += 4)
      line(G, i, j, i + 1.5, j + 2.5, 'rgba(0,0,0,0.07)', 0.7);
    // ゴム編みの口
    fillP(G, rect(-20, -2, 40, 14), stripe ? '#e9e1cf' : '#273f78');
    for (i = -16; i <= 16; i += 4) line(G, i, 0, i, 12, 'rgba(0,0,0,0.2)', 1.1);
    line(G, -20, 12.5, 20, 12.5, 'rgba(0,0,0,0.35)', 1.4);
    fold(G, -6, 9, 14, 92, -3, 0.2); fold(G, 40, 7, 66, 94, -6, 0.16);
    vshade(G, -20, 0, 56, 96, 0.28);
    c.restore();
    outline(G, SOCK);
  }

  // Tシャツ
  var TSHIRT = path([['M', -14, 20], ['L', 14, 20], ['L', 44, 26], ['L', 70, 56], ['L', 56, 70], ['L', 42, 52],
    ['L', 40, 112], ['C', 20, 117, -20, 117, -40, 112], ['L', -42, 52], ['L', -56, 70], ['L', -70, 56], ['L', -44, 26]]);
  var TS_NECK = path([['M', -14, 20], ['C', -10, 34, 10, 34, 14, 20]]);
  function paintTshirt(G, v) {
    var c = G.c, i, base = v === 'red' ? '#d2493f' : '#3b7fc4', dark = v === 'red' ? '#a8322b' : '#2a63a0';
    drawHanger(c);
    c.save(); clipP(G, TSHIRT);
    fillP(G, rect(-75, 15, 150, 110), base);
    fillP(G, TS_NECK.concat([[0, 14]]), '#1d2740');                 // 襟ぐりの奥（背中側の内側）
    // 肩〜袖の縫い目
    strokeP(G, [[44, 26], [41, 52]], 'rgba(0,0,0,0.35)', 1, false, [3, 2]);
    strokeP(G, [[-44, 26], [-41, 52]], 'rgba(0,0,0,0.35)', 1, false, [3, 2]);
    // 袖口の白いライン
    fillP(G, [[66, 61], [70, 56], [56, 70], [52, 66]].slice(0, 4), '#f1f4f8');
    fillP(G, mirror([[66, 61], [70, 56], [56, 70], [52, 66]]), '#f1f4f8');
    // 胸のプリント（不機嫌な太陽）
    fillP(G, circle(0, 66, 17, 18), '#f2c23b');
    for (i = 0; i < 12; i++) {
      var a = i / 12 * 2 * PI;
      fillP(G, [[Math.cos(a - 0.12) * 18, 66 + Math.sin(a - 0.12) * 18], [Math.cos(a) * 25, 66 + Math.sin(a) * 25],
        [Math.cos(a + 0.12) * 18, 66 + Math.sin(a + 0.12) * 18]], '#f2c23b');
    }
    strokeP(G, circle(0, 66, 17, 18), 'rgba(160,100,10,0.6)', 1, true);
    fillP(G, circle(-6, 64, 2.2, 6), '#3a2a12'); fillP(G, circle(6, 64, 2.2, 6), '#3a2a12');
    line(G, -10, 58, -3, 61, '#3a2a12', 1.6); line(G, 10, 58, 3, 61, '#3a2a12', 1.6);
    strokeP(G, [[-6, 73], [0, 70], [6, 73]], '#3a2a12', 1.5, false);
    // しわ
    fold(G, -14, 12, 34, 114, -3, 0.2); fold(G, 18, 10, 40, 114, 4, 0.18); fold(G, -58, 9, 52, 68, 5, 0.18);
    crease(G, -41, 50, -22, 62, 3, 0.22); crease(G, 41, 50, 24, 60, -3, 0.22); crease(G, -40, 80, -26, 90, 2, 0.15);
    // 裾（二重縫い）
    fillP(G, rect(-45, 103, 90, 14), 'rgba(0,0,0,0.1)');
    strokeP(G, [[-40, 104], [0, 105.5], [40, 104]], 'rgba(255,255,255,0.45)', 1, false, [3, 2]);
    vshade(G, -70, 20, 70, 116, 0.3);
    c.restore();
    // 襟のリブ
    strokeP(G, TS_NECK, dark, 5.5, false);
    strokeP(G, TS_NECK, 'rgba(255,255,255,0.25)', 1, false, [2, 2]);
    outline(G, TSHIRT);
  }

  // ワイシャツ（長袖）
  var SH_BODY = path([['M', -12, 20], ['L', 12, 20], ['L', 40, 28], ['L', 38, 138], ['C', 20, 147, -20, 147, -38, 138], ['L', -40, 28]]);
  var SH_SLEEVE = path([['M', 40, 26], ['L', 56, 34], ['L', 66, 118], ['L', 50, 126], ['L', 40, 60]]);
  var SH_CUFF = [[65, 105], [66.5, 121], [50, 128], [48.5, 112]];
  var SH_COLLAR = path([['M', -13, 16], ['L', -1, 29], ['L', -9, 45], ['L', -25, 30]]);
  function paintShirt(G) {
    var c = G.c, i, blue = '#8db0dc', white = '#f4f6f9';
    drawHanger(c);
    function sleeves(fn) { fn(SH_SLEEVE); fn(mirror(SH_SLEEVE)); }
    // 後ろ襟
    fillP(G, [[-13, 16], [13, 16], [11, 26], [0, 31], [-11, 26]], '#dfe5ec');
    // 袖（体の後ろ）
    sleeves(function (s) {
      c.save(); clipP(G, s); fillP(G, rect(-80, 20, 160, 120), white);
      for (i = -80; i < 80; i += 7) line(G, i, 20, i + 8, 130, blue, 2.2);              // 袖の縦縞
      fold(G, s[0][0] > 0 ? 54 : -54, 8, 36, 124, s[0][0] > 0 ? 5 : -5, 0.2);
      c.restore(); outline(G, s, 0.45);
    });
    // 身頃
    c.save(); clipP(G, SH_BODY);
    fillP(G, rect(-45, 15, 90, 140), white);
    for (i = -42; i < 44; i += 7) line(G, i, 20, i, 148, blue, 2.2);                      // ストライプ
    fold(G, -18, 12, 30, 146, -3, 0.2); fold(G, 20, 10, 34, 146, 4, 0.2); fold(G, -35, 7, 40, 140, 2, 0.16);
    crease(G, -38, 54, -22, 66, 2, 0.2); crease(G, 38, 54, 24, 64, -2, 0.2); crease(G, -36, 96, -24, 104, 2, 0.14);
    // 前立て（ボタンの帯）と胸ポケット
    fillP(G, rect(-4.5, 28, 9, 120), 'rgba(255,255,255,0.75)');
    line(G, -4.5, 28, -4.5, 146, 'rgba(0,0,0,0.25)', 0.9); line(G, 4.5, 28, 4.5, 146, 'rgba(0,0,0,0.25)', 0.9);
    var pk = [[12, 62], [31, 62], [31, 78], [21.5, 84], [12, 78]];
    fillP(G, pk, 'rgba(255,255,255,0.35)'); strokeP(G, pk, 'rgba(40,60,100,0.55)', 1, true);
    strokeP(G, [[14, 65], [29, 65]], 'rgba(40,60,100,0.35)', 0.9, false, [2, 2]);
    // 裾の丸み
    strokeP(G, [[-37, 134], [0, 140], [37, 134]], 'rgba(0,0,0,0.2)', 1, false, [3, 2]);
    vshade(G, -45, 20, 45, 148, 0.28);
    c.restore();
    for (i = 0; i < 6; i++) button(G, 0, 38 + i * 19, 2.4, '#fbfbf8');
    outline(G, SH_BODY, 0.5);
    // 襟
    [SH_COLLAR, mirror(SH_COLLAR)].forEach(function (cl) {
      fillP(G, cl, '#ffffff'); strokeP(G, cl, 'rgba(30,40,70,0.55)', 1.2, true);
      strokeP(G, dense(cl.slice(0, 3), false, 5), 'rgba(0,0,0,0.12)', 4, false);
    });
    button(G, 0, 26, 2.2, '#fbfbf8');
    // 袖口（カフス）
    sleeves(function (s) {
      var cf = s[0][0] > 0 ? SH_CUFF : mirror(SH_CUFF);
      fillP(G, cf, '#eef2f7'); strokeP(G, cf, 'rgba(30,40,70,0.6)', 1.2, true);
      strokeP(G, [[cf[0][0] + (s[0][0] > 0 ? -2 : 2), cf[0][1] + 3], [cf[3][0] + (s[0][0] > 0 ? 2 : -2), cf[3][1] - 3]], 'rgba(0,0,0,0.2)', 0.8, false, [2, 2]);
      button(G, s[0][0] > 0 ? 58 : -58, 117, 2.2, '#fbfbf8');
    });
  }

  // タオル（パイル地）
  var TOWEL = path([['M', -38, 0], ['L', 38, 0], ['L', 39, 104], ['L', -39, 104]]);
  var TOWEL_PILE = (function () {
    var r = rng(11), out = [], i;
    for (i = 0; i < 380; i++) out.push([-38 + r() * 76, 6 + r() * 98, r() < 0.5 ? 0 : 1, r() * 2 - 1]);
    return out;
  })();
  function paintTowel(G) {
    var c = G.c, i, p;
    c.save(); clipP(G, TOWEL);
    fillP(G, rect(-45, -5, 90, 125), '#46aeb4');
    // パイルのループ（明暗の短い線）
    [['rgba(255,255,255,0.32)', 0], ['rgba(0,45,55,0.22)', 1]].forEach(function (st) {
      c.beginPath();
      for (i = 0; i < TOWEL_PILE.length; i++) {
        p = TOWEL_PILE[i]; if (p[2] !== st[1]) continue;
        var a = G.w(p[0], p[1]), b = G.w(p[0] + 3.2, p[1] + p[3] * 2);
        c.moveTo(a[0], a[1]); c.quadraticCurveTo(a[0] + 1.2, a[1] - 2.4, b[0], b[1]);
      }
      c.strokeStyle = st[0]; c.lineWidth = 1.3; c.lineCap = 'round'; c.stroke();
    });
    // 織り柄のボーダー（パイルのない平織り）
    [[78, 7, '#fbfbf7'], [88, 4, '#fbfbf7'], [94, 3, '#2e8a90']].forEach(function (b) {
      fillP(G, rect(-45, b[0], 90, b[1]), b[2]);
      line(G, -40, b[0] + b[1] / 2, 40, b[0] + b[1] / 2, 'rgba(0,0,0,0.1)', 0.6, [1.5, 1.5]);
    });
    // 上端の折り返し
    fillP(G, rect(-45, 0, 90, 11), 'rgba(0,0,0,0.12)');
    line(G, -40, 11, 40, 11, 'rgba(0,0,0,0.3)', 1.2);
    fold(G, -20, 14, 8, 104, -4, 0.28); fold(G, 18, 12, 8, 104, 5, 0.28);
    crease(G, -36, 30, -26, 44, 2, 0.15);
    vshade(G, -40, 0, 40, 104, 0.3);
    c.restore();
    // 房（フリンジ）
    for (i = -36; i <= 36; i += 3.6) line(G, i, 104, i + Math.sin(i) * 1.4, 112 + (i * 7 % 3), '#e9f3f3', 1.5);
    outline(G, TOWEL);
  }

  // ハンカチ（ギンガムチェック・レース縁・刺繍・折れた角）
  var HANKY = [[-23, 0], [23, 0], [23, 32], [9, 46], [-23, 46]];
  function paintHanky(G) {
    var c = G.c, i, j;
    c.save(); clipP(G, HANKY);
    fillP(G, rect(-30, -3, 60, 56), '#fff7dc');
    for (i = 0; i < 6; i++) fillP(G, rect(-23 + i * 8, -3, 4, 56), 'rgba(240,150,60,0.5)');
    for (j = 0; j < 6; j++) fillP(G, rect(-30, 0 + j * 8, 60, 4), 'rgba(240,150,60,0.5)');
    // レースの縁
    strokeP(G, rect(-20.5, 3, 41, 40), 'rgba(255,255,255,0.9)', 2.2, true, [2, 2]);
    // 刺繍の花
    for (i = 0; i < 5; i++) {
      var a = i / 5 * 2 * PI;
      fillP(G, circle(-9 + Math.cos(a) * 4.2, 33 + Math.sin(a) * 4.2, 3, 7), '#e9739b');
    }
    fillP(G, circle(-9, 33, 2.2, 7), '#f6c945');
    line(G, -9, 38, -6, 45, '#4d9a58', 1.2);
    fold(G, -2, 7, 2, 46, 3, 0.18); fold(G, 14, 5, 2, 40, -2, 0.12);
    c.restore();
    // 折れた角（裏地が見える）
    var fd = [[23, 32], [9, 46], [9, 32]];
    fillP(G, fd, '#fffdf2'); strokeP(G, fd, 'rgba(120,90,40,0.5)', 1, true);
    strokeP(G, [[10.5, 33], [10.5, 43]], 'rgba(0,0,0,0.12)', 3, false);
    outline(G, HANKY);
  }

  // シーツ（大判・格子柄）。上辺は3か所の洗濯バサミ間でたるむ
  var SHEET = (function () {
    var pts = [], x, y;
    for (x = -80; x <= 80; x += 4) {
      y = Math.abs(x) <= 60 ? 7 * (0.5 - 0.5 * Math.cos(2 * PI * x / 60)) : (Math.abs(x) - 60) * 0.5;
      pts.push([x, y]);
    }
    for (x = 80; x >= -80; x -= 4) pts.push([x, 132 + 4 * Math.sin(x * 0.07)]);
    return pts;
  })();
  function paintSheet(G) {
    var c = G.c, i;
    c.save(); clipP(G, SHEET);
    fillP(G, rect(-90, -5, 180, 150), '#e9f1fb');
    for (i = -84; i < 90; i += 14) fillP(G, rect(i, -5, 5, 150), 'rgba(88,140,205,0.5)');   // 格子（縦）
    for (i = 4; i < 140; i += 14) fillP(G, rect(-90, i, 180, 5), 'rgba(88,140,205,0.5)');    // 格子（横）
    for (i = -84; i < 90; i += 14) line(G, i + 2.5, -5, i + 2.5, 145, 'rgba(255,255,255,0.35)', 0.8);
    // 縁取りとステッチ
    fillP(G, rect(-90, 118, 180, 18), 'rgba(255,255,255,0.55)');
    line(G, -85, 122, 85, 122, 'rgba(60,100,160,0.5)', 1, [4, 3]);
    line(G, -85, 128, 85, 128, 'rgba(60,100,160,0.5)', 1, [4, 3]);
    fillP(G, rect(-90, 0, 180, 9), 'rgba(255,255,255,0.45)');
    line(G, -85, 9, 85, 9, 'rgba(60,100,160,0.5)', 1, [4, 3]);
    // 洗濯バサミから放射状に落ちる大きなしわ
    [[-60, 12, 8], [-60, 8, -10], [-30, 10, 2], [0, 12, 6], [0, 9, -8], [30, 10, -2], [60, 12, 4], [60, 8, -9],
     [-78, 8, -4], [78, 8, 6]].forEach(function (f) { fold(G, f[0], f[1], 6, 132, f[2], 0.3); });
    crease(G, -45, 40, -20, 70, 3, 0.15); crease(G, 25, 50, 50, 84, -3, 0.15);
    vshade(G, -85, 0, 85, 134, 0.3);
    c.restore();
    outline(G, SHEET);
  }

  // ジーンズ
  var PANTS = path([['M', -35, 0], ['L', 35, 0], ['L', 37, 28], ['L', 38, 128], ['L', 6, 128], ['L', 2, 52],
    ['L', -2, 52], ['L', -6, 128], ['L', -38, 128], ['L', -37, 28]]);
  function paintPants(G) {
    var c = G.c, i;
    c.save(); clipP(G, PANTS);
    fillP(G, rect(-45, -5, 90, 140), '#3d5f94');
    // 色落ちとヒゲ
    fillP(G, ellipse(-18, 50, 12, 20), 'rgba(140,175,225,0.28)'); fillP(G, ellipse(19, 50, 12, 20), 'rgba(140,175,225,0.28)');
    for (i = 0; i < 4; i++) {
      strokeP(G, [[-24 + i * 2, 38 + i * 3], [-8, 46 + i * 4]], 'rgba(160,195,235,0.3)', 1, false);
      strokeP(G, [[24 - i * 2, 38 + i * 3], [8, 46 + i * 4]], 'rgba(160,195,235,0.3)', 1, false);
    }
    // デニムの綾目
    for (i = -40; i < 44; i += 3) line(G, i, 0, i + 9, 130, 'rgba(0,0,0,0.07)', 0.8);
    // 裾（色落ちしたダブルステッチ）
    fillP(G, rect(-45, 118, 90, 10), 'rgba(150,185,230,0.32)');
    line(G, -38, 121, 38, 121, '#e3a43c', 1, [3, 2]);
    line(G, -38, 124, -6, 124, 'rgba(0,0,0,0.2)', 0.8); line(G, 6, 124, 38, 124, 'rgba(0,0,0,0.2)', 0.8);
    // 股の縫い目・内股のたるみ
    line(G, 0, 52, 0, 12, '#e3a43c', 1, [3, 2]);
    fold(G, -21, 12, 14, 128, -2, 0.25); fold(G, 22, 12, 14, 128, 2, 0.25);
    crease(G, -34, 56, -22, 62, 2, 0.2); crease(G, 34, 70, 22, 76, -2, 0.2); crease(G, -30, 92, -18, 98, 2, 0.16);
    // フロントポケット（縫い目）とフライ
    strokeP(G, [[-34, 12], [-22, 20], [-18, 38]], '#e3a43c', 1.1, false, [3, 2]);
    strokeP(G, [[34, 12], [22, 20], [18, 38]], '#e3a43c', 1.1, false, [3, 2]);
    strokeP(G, [[-1, 12], [-1, 34], [-7, 42]], '#e3a43c', 1.1, false, [3, 2]);
    // ウエストバンドとベルトループ
    fillP(G, rect(-45, 0, 90, 12), '#2f4c7d');
    line(G, -37, 12, 37, 12, '#e3a43c', 1, [3, 2]);
    [-26, -9, 9, 26].forEach(function (x) { fillP(G, rect(x - 2, -1, 4, 15), '#34558a'); line(G, x - 2, 14, x + 2, 14, 'rgba(0,0,0,0.3)', 0.8); });
    vshade(G, -40, 0, 40, 128, 0.32);
    c.restore();
    button(G, 0, 7, 3.4, '#c9ccd2');
    outline(G, PANTS);
  }

  // ---------- 定義表 ----------
  // w,h: ローカル座標での大きさ  pin: これより上は動かない  amp: 揺れの大きさ
  // pegs: 洗濯バサミの x 位置  hanger: ハンガー掛け  shapes: 影用のシルエット
  var DEFS = {
    sock:   { name: '靴下', w: 52, h: 96, pin: 6, amp: 8, pegs: [0], shapes: [SOCK], paint: paintSock },
    tshirt: { name: 'Tシャツ', w: 140, h: 118, pin: 26, amp: 9, hanger: true, scale: 0.8, shapes: [TSHIRT], paint: paintTshirt },
    shirt:  { name: 'ワイシャツ', w: 132, h: 148, pin: 28, amp: 9, hanger: true, scale: 0.84,
              shapes: [SH_BODY, SH_SLEEVE, mirror(SH_SLEEVE)], paint: paintShirt },
    towel:  { name: 'タオル', w: 78, h: 112, pin: 8, amp: 6, pegs: [-22, 22], shapes: [TOWEL], paint: paintTowel },
    hanky:  { name: 'ハンカチ', w: 46, h: 46, pin: 4, amp: 10, pegs: [0], shapes: [HANKY], paint: paintHanky },
    sheet:  { name: 'シーツ', w: 160, h: 136, pin: 6, amp: 14, pegs: [-60, 0, 60], shapes: [SHEET], paint: paintSheet },
    pants:  { name: 'ジーンズ', w: 76, h: 128, pin: 8, amp: 7, pegs: [-24, 24], shapes: [PANTS], paint: paintPants }
  };

  // 竿に吊るす順番（x は画面座標、y は竿の中心。phase は揺れのずれ）
  var PEG_STYLES = [['wood', '#e8564a'], ['plastic', '#3f8fd8'], ['plastic', '#f0b429'], ['wood', '#4fb286']];
  var ITEMS = [
    { type: 'sock', variant: 'stripe', pole: 0, x: 54, phase: 0.3 },
    { type: 'sock', variant: 'dot', pole: 0, x: 128, phase: 1.4 },
    { type: 'hanky', pole: 0, x: 198, phase: 2.2 },
    { type: 'tshirt', variant: 'blue', pole: 0, x: 276, phase: 0.9 },
    { type: 'towel', pole: 0, x: 392, phase: 3.1 },
    { type: 'shirt', pole: 1, x: 100, phase: 1.9 },
    { type: 'pants', pole: 1, x: 214, phase: 4.0 },
    { type: 'sheet', pole: 1, x: 352, phase: 0.6 }
  ];

  // 1枚描く。it = { type, variant, x, y, phase }。opts.peg(c,x,y,kind,color) で洗濯バサミを描く
  function drawItem(c, it, t, opts) {
    var def = DEFS[it.type], sc = def.scale || 1, ph = it.phase || 0, i;
    var gain = opts && opts.gain !== undefined ? opts.gain : 1;
    var G = { c: c, w: makeWarp(def, ph, t, gain) };
    c.save();
    c.translate(it.x, it.y + 3);
    if (def.hanger) c.rotate(Math.sin(t * 1.7 + ph) * 0.025 * (0.4 + windAt(t).lean) * gain);
    c.scale(sc, sc);
    // 床・壁に落ちる影（ずらして薄く塗る）
    c.save(); c.translate(7 / sc, 6 / sc);
    def.shapes.forEach(function (s) { fillP(G, s, 'rgba(40,50,70,0.16)'); });
    c.restore();
    def.paint(G, it.variant);
    if (def.pegs && opts && opts.peg) {
      for (i = 0; i < def.pegs.length; i++) {
        if (it.skipPeg === i) continue;   // 外れた洗濯バサミ（イベント）
        var st = PEG_STYLES[(i + (it.phase * 7 | 0)) % 4];
        c.save(); c.translate(def.pegs[i], 6); c.scale(0.62, 0.62);
        opts.peg(c, 0, 0, st[0], st[1]);
        c.restore();
      }
    }
    c.restore();
  }

  return {
    DEFS: DEFS, ITEMS: ITEMS, makeWarp: makeWarp, windAt: windAt, drawItem: drawItem,
    path: path, dense: dense
  };
}));
