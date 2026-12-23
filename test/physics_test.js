// node test/physics_test.js —— 用脚本手势在 60fps 下模拟，打印事件统计和耗时
'use strict';
var WP = require('../src/physics.js');
var DT = 1 / 60;
var C = 500;
var fails = 0;
var PULL = [[985, 500], [955, 260], [760, 90]];   // 撬起后：向外拉过耳屎表面，到视野边缘后沿边缘转弯继续拉

function check(name, ok, info) {
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (info ? '  — ' + info : ''));
  if (!ok) fails++;
}

function summarize(evs) {
  var c = {};
  evs.forEach(function (e) { c[e.t] = (c[e.t] || 0) + 1; });
  return Object.keys(c).map(function (k) { return k + ':' + c[k]; }).join(' ');
}

// 让勺尖不接触地移到 (x,y)
function hover(world, x, y) {
  WP.step(world, { x: x, y: y, down: false }, DT);
  world.events.length = 0;
}

// 按住沿折线以 speed 移动；until(ev, world) 为真时停止。返回 {t, evs, stopEv}
function drive(world, pts, speed, opts) {
  opts = opts || {};
  var evs = [], t = 0, tip = world.tip, stop = null;
  var maxT = opts.maxT || 30;
  for (var s = 0; s < pts.length && !stop; s++) {
    var tx = pts[s][0], ty = pts[s][1];
    while (!stop) {
      var dx = tx - tip.x, dy = ty - tip.y, d = Math.hypot(dx, dy), stepLen = speed * DT;
      var nx, ny;
      if (d <= stepLen) { nx = tx; ny = ty; } else { nx = tip.x + dx / d * stepLen; ny = tip.y + dy / d * stepLen; }
      WP.step(world, { x: nx, y: ny, down: true }, DT);
      t += DT;
      for (var i = 0; i < world.events.length; i++) {
        var e = world.events[i]; evs.push(e);
        if (opts.until && opts.until(e, world)) stop = e;
      }
      world.events.length = 0;
      if (t > maxT) { stop = { t: 'timeout' }; break; }
      if (d <= stepLen) break;
    }
  }
  return { t: t, evs: evs, stop: stop };
}
function holdStill(world, x, y, sec, down) {
  var evs = [];
  for (var t = 0; t < sec; t += DT) {
    WP.step(world, { x: x, y: y, down: down }, DT);
    for (var i = 0; i < world.events.length; i++) evs.push(world.events[i]);
    world.events.length = 0;
  }
  return evs;
}
function leftEdgeX(p, rowY) {   // 某一行最左边的耳屎格 x
  var j = Math.round((rowY - p.oy) / p.cell - 0.5);
  for (var i = 0; i < p.gw; i++) if (p.mask[j * p.gw + i]) return p.ox + (i + 0.5) * p.cell;
  return null;
}
function sheetWorld(seed, type, size) {
  return WP.createWorld({ pieces: [{ type: type || 'sheet', x: 790, y: 500, size: size || 140, elong: 1.4, angle: 0, curl: 0.7, curlDir: Math.PI }] }, seed);
}
function sumBy(evs, t, f) { return evs.filter(function (e) { return e.t === t; }).reduce(function (a, e) { return a + (f ? e[f] : 1); }, 0); }

// 舌头的显示几何：①舌头沿拉的方向(u)从铰线 H 伸出的长度 / (舌头材料长度×stretch)；②相邻已挂格子显示间距 / 格宽（最大、95%）
function flapGeom(w) {
  if (w.flapId == null) return null;
  var p = WP.byId(w, w.flapId), st = p._P.stretch, c = p.cell, gw = p.gw, ext = 0, sp = [], Lm = p._Lg;
  for (var k = 0; k < p.mask.length; k++) {
    if (!p.mask[k] || !p.hooked[k]) continue;
    var i = k % gw, j = (k - i) / gw, rx = p.ox + (i + .5) * c, ry = p.oy + (j + .5) * c, x = rx + p.dx[k], y = ry + p.dy[k];
    ext = Math.max(ext, (x - p._Hx) * p._ux + (y - p._Hy) * p._uy);
    Lm = Math.max(Lm, Math.min(p._sd[k], p._Lg - ((rx - p._gx) * p._nx + (ry - p._gy) * p._ny)));
    [[1, 0], [0, 1]].forEach(function (d) {
      var i2 = i + d[0], j2 = j + d[1], k2 = j2 * gw + i2;
      if (i2 >= gw || j2 >= p.gh || !p.mask[k2] || !p.hooked[k2]) return;
      var x2 = p.ox + (i2 + .5) * c + p.dx[k2], y2 = p.oy + (j2 + .5) * c + p.dy[k2];
      sp.push(Math.hypot(x2 - x, y2 - y) / c);
    });
  }
  return { ext: ext, lim: Lm * st + c, sp: sp, st: st };
}
function sheetLen(p) { var a = 1e9, b = -1e9; for (var k = 0; k < p.mask.length; k++) if (p.mask[k]) { var i = k % p.gw; a = Math.min(a, i); b = Math.max(b, i); } return (b - a + 1) * p.cell; }

// 先撬：从卷起的内侧边缘外面推进去，直到挂上（pry→hooked）
function pryIn(world, p) {
  var ex = leftEdgeX(p, 500);
  hover(world, ex - 20, 500);
  var r = drive(world, [[ex + 40, 500]], 60, { until: function (e, w) { return w.flapId != null; } });
  return { ex: ex, r: r };
}

// ---------------------------------------------------------------------------
console.log('\n[1] sheet 140，从卷边撬起后慢拉（a: 拉过耳屎表面向外）');
[80, 110, 150].forEach(function (spd) {
  [3, 11, 29].forEach(function (seed) {
    var w = sheetWorld(seed), p = w.pieces[0], cells = p.cells;
    var pr = pryIn(w, p), len = sheetLen(p);
    var g = { ext: 0 }, fr = 0, pool = [];
    var r = drive(w, PULL, spd, { until: function (e, ww) {
      if (e.t === 'scrape' && (fr++ % 2) === 0) { var q = flapGeom(ww); if (q) { g.ext = Math.max(g.ext, q.ext / q.lim); pool = pool.concat(q.sp); } }
      return e.t === 'detach' || e.t === 'tear'; } });
    pool.sort(function (a, b) { return a - b; });
    g.sp50 = pool[Math.floor(pool.length * 0.5)] || 0; g.sp95 = pool[Math.floor(pool.length * 0.95)] || 0; g.sp99 = pool[Math.floor(pool.length * 0.99)] || 0;
    var det = r.stop && r.stop.t === 'detach' ? r.stop : null;
    var travel = r.t * spd;
    var rem = null;
    if (det) rem = drive(w, [[990, w.tip.y + 0.01], [995, 500]], spd, { until: function (e) { return e.t === 'remove'; }, maxT: 5 });
    var line = 'speed ' + spd + ' seed ' + seed + ': cells ' + cells + ', len ' + len + ', hook after ' + pr.r.t.toFixed(2) +
      's, peel time ' + r.t.toFixed(2) + 's, pull ' + travel.toFixed(0) + ' (' + (travel / len).toFixed(2) + '×len)' +
      ', flap ext/(Lmat×stretch) max ' + g.ext.toFixed(2) + ', cell spacing p50/p95/p99 ' + g.sp50.toFixed(2) + '/' + g.sp95.toFixed(2) + '/' + g.sp99.toFixed(2) + ', stop=' + (r.stop && r.stop.t) + (det ? ' whole=' + det.whole + ' cells=' + det.cells : '') +
      ', tears=' + w.stats.tears + (rem ? ', removed=' + w.stats.removedCells + ' wholeSheets=' + w.stats.wholeSheets : '') +
      ', remaining=' + WP.remainingFraction(w).toFixed(3) + ', pain=' + w.painTotal.toFixed(2) + '  [' + summarize(r.evs) + ']';
    console.log('   ' + line);
    if (spd === 110) {
      check('slow pull ' + spd + ' seed ' + seed + ' → detach whole (pull ≤1.5×len, 1.2–4s), then remove',
        !!det && det.whole && r.t >= 1.2 && r.t <= 4 && travel <= 1.5 * len && w.stats.wholeSheets === 1 && w.stats.removedCells === cells,
        'peel ' + r.t.toFixed(2) + 's, pull ' + (travel / len).toFixed(2) + '×len');
      check('flap does not stretch (ext ≤ Lmat×stretch; spacing p95 ≤ stretch, p99 ≤ 1.35)', g.ext <= 1.0 && g.sp95 <= p._P.stretch && g.sp99 <= 1.35,
        'ext ' + g.ext.toFixed(2) + ' p95 ' + g.sp95.toFixed(2) + ' p99 ' + g.sp99.toFixed(2));
    }
  });
});

console.log('\n[1b] sheet：撬起后沿垂直方向拉开（b: 拉离耳屎，越过皮肤）');
[3, 11].forEach(function (seed) {
  var w = sheetWorld(seed), p = w.pieces[0];
  var pr = pryIn(w, p);
  var tx = w.tip.x;
  var r = drive(w, [[tx, 220], [tx + 120, 150]], 110, { until: function (e) { return e.t === 'detach' || e.t === 'tear'; } });
  console.log('   seed ' + seed + ': ' + r.t.toFixed(2) + 's stop=' + (r.stop && r.stop.t) + (r.stop && r.stop.t === 'detach' ? ' whole=' + r.stop.whole : '') +
    ' tears=' + w.stats.tears + ' remaining=' + WP.remainingFraction(w).toFixed(3) + '  [' + summarize(r.evs) + ']');
});

// ---------------------------------------------------------------------------
console.log('\n[1c] 剥到一半：舌头还连着墙，算"剩余"；strain 随拉速变化');
(function () {
  var w = sheetWorld(3), p = w.pieces[0];
  pryIn(w, p);
  var maxStrain = { 80: 0, 250: 0 };
  [80, 250].forEach(function (spd) {
    var ww = sheetWorld(3); pryIn(ww, ww.pieces[0]);
    var t = 0;
    drive(ww, PULL, spd, { maxT: 0.8, until: function (e, x) { if (x.strain > maxStrain[spd]) maxStrain[spd] = x.strain; return e.t === 'tear' || e.t === 'detach'; } });
  });
  drive(w, PULL, 110, { maxT: 1.2 });
  var hooked = 0; for (var k = 0; k < p.mask.length; k++) if (p.hooked[k]) hooked++;
  var remAll = WP.remainingFraction(w), remStuck = WP.remainingFraction(w, true);
  console.log('   mid-peel: hooked ' + hooked + ', remainingFraction ' + remAll.toFixed(3) + ' (excludeHooked ' + remStuck.toFixed(3) + '), strain ' + w.strain.toFixed(2) +
    '; max strain @80 ' + maxStrain[80].toFixed(2) + ' @250 ' + maxStrain[250].toFixed(2));
  check('flap still counts as on wall', hooked > 100 && remAll > 0.99 && remStuck < remAll);
  check('strain higher when pulling faster', maxStrain[250] > maxStrain[80]);
})();

console.log('\n[2] 同一片 sheet，快拉 600');
[3, 11, 29].forEach(function (seed) {
  var w = sheetWorld(seed), p = w.pieces[0];
  pryIn(w, p);
  var r = drive(w, [[985, 500], [900, 300]], 600, { until: function (e) { return e.t === 'detach'; }, maxT: 3 });
  // 继续把带着的碎片拖出去，再来几次
  var parts = w.pieces.filter(function (q) { return q.state !== 'removed' || q.cells > 0; }).length;
  var tears = sumBy(r.evs, 'tear');
  console.log('   seed ' + seed + ': tears=' + tears + ' first tear cells=' + (r.evs.filter(function (e) { return e.t === 'tear'; })[0] || {}).cells +
    ', pieces now ' + parts + ', remaining=' + WP.remainingFraction(w).toFixed(3) + '  [' + summarize(r.evs) + ']');
  check('fast pull seed ' + seed + ' tears into 2+ parts', tears >= 1 && parts >= 2);
});

// 中速，看看断不断
console.log('\n[2b] 不同拉速下的结果（seed 3）');
[60, 200, 300, 400].forEach(function (spd) {
  var w = sheetWorld(3), p = w.pieces[0];
  pryIn(w, p);
  var r = drive(w, PULL, spd, { until: function (e) { return e.t === 'detach' || e.t === 'tear'; } });
  console.log('   speed ' + spd + ': ' + (r.stop && r.stop.t) + (r.stop && r.stop.t === 'detach' ? ' whole=' + r.stop.whole : ' cells=' + (r.stop && r.stop.cells)) + ' at ' + r.t.toFixed(2) + 's');
});

// soft / dry / flaky 慢拉
console.log('\n[2c] 其他类型慢拉 110 / 快拉 400（size 110）');
['soft', 'dry', 'flaky', 'crust'].forEach(function (ty) {
  [110, 400].forEach(function (spd) {
    var w = sheetWorld(5, ty, 110), p = w.pieces[0];
    var pr = pryIn(w, p);
    var r = drive(w, PULL, spd, { until: function (e) { return e.t === 'detach'; }, maxT: 6 });
    console.log('   ' + ty + ' speed ' + spd + ': hooked=' + (w.flapId != null || r.evs.length > 0) + ' stop=' + (r.stop && r.stop.t) +
      (r.stop && r.stop.t === 'detach' ? ' whole=' + r.stop.whole : '') + ' t=' + r.t.toFixed(2) + ' tears=' + w.stats.tears +
      ' debrisCells=' + w.stats.debrisCells + ' remaining=' + WP.remainingFraction(w).toFixed(3) + ' [' + summarize(r.evs) + ']');
  });
});

// ---------------------------------------------------------------------------
console.log('\n[3] crust：来回刮');
[3, 11, 29].forEach(function (seed) {
  var w = WP.createWorld({ pieces: [{ type: 'crust', x: 790, y: 500, size: 110 }] }, seed);
  var p = w.pieces[0];
  var cells = p.cells;
  var ex = leftEdgeX(p, 500), x1 = ex - 15, x2 = ex + 90;
  hover(w, x1, 500);
  var firstOff = null, cracks = 0, crackSize = 0, strokes = 0, all = [];
  for (strokes = 1; strokes <= 16 && !firstOff; strokes++) {
    var y = 490 + (strokes % 3) * 10;
    var r = drive(w, [[(strokes % 2) ? x2 : x1, y]], 300, {
      until: function (e) { return e.t === 'tear' || e.t === 'detach' || (e.t === 'debris' && e.cells); }
    });
    all = all.concat(r.evs);
    cracks += sumBy(r.evs, 'crack'); crackSize += sumBy(r.evs, 'crack', 'size');
    if (r.stop) firstOff = r.stop;
    // 带着的东西拖出去
    if (w.carryId != null) drive(w, [[985, w.tip.y]], 200, { until: function (e) { return e.t === 'remove'; }, maxT: 4 });
  }
  strokes--;
  var mc = 0, mcrack = 0;
  for (var k = 0; k < p.mask.length; k++) if (p.mask[k]) { mc++; mcrack += p.crack[k]; }
  console.log('   seed ' + seed + ': cells ' + cells + ', first piece off after stroke ' + strokes + ' (' + (firstOff && firstOff.t) + ' ' + (firstOff && firstOff.cells) +
    ' cells), crack events ' + cracks + ' (Σsize ' + crackSize.toFixed(2) + '), avg crack ' + (mcrack / Math.max(1, mc)).toFixed(2) + '  [' + summarize(all) + ']');
  check('crust seed ' + seed + ' needs >=4 strokes', firstOff && strokes >= 4 && strokes <= 12, 'strokes=' + strokes);
});
console.log('   crust：刮裂后继续来回 + 撬，看能不能清掉');
(function () {
  var w = WP.createWorld({ pieces: [{ type: 'crust', x: 790, y: 500, size: 110 }] }, 3);
  var p = w.pieces[0], ex = leftEdgeX(p, 500);
  hover(w, ex - 15, 500);
  var all = [];
  for (var s = 0; s < 40 && WP.remainingFraction(w) > 0.03; s++) {
    var y = 450 + (s * 23) % 100;
    var r = drive(w, [[s % 2 ? ex - 15 : ex + 110, y]], 250, {});
    all = all.concat(r.evs);
    if (w.carryId != null) { all = all.concat(drive(w, [[990, w.tip.y]], 200, { until: function (e) { return e.t === 'remove'; }, maxT: 4 }).evs); hover(w, ex - 15, 500); }
  }
  console.log('   after ' + s + ' strokes remaining=' + WP.remainingFraction(w).toFixed(3) + ' removed=' + w.stats.removedCells + ' tears=' + w.stats.tears +
    ' debrisCells=' + w.stats.debrisCells + ' pieces=' + w.pieces.length + '  [' + summarize(all) + ']');
})();

console.log('\n[3b] flaky：来回刮');
(function () {
  var w = WP.createWorld({ pieces: [{ type: 'flaky', x: 790, y: 500, size: 100 }] }, 7);
  var p = w.pieces[0], ex = leftEdgeX(p, 500), all = [];
  hover(w, ex - 10, 500);
  for (var s = 0; s < 30 && WP.remainingFraction(w) > 0.03; s++) {
    var y = 450 + (s * 17) % 100;
    var r = drive(w, [[s % 2 ? ex - 10 : ex + 100, y]], 200, {});
    all = all.concat(r.evs);
    if (w.carryId != null) { all = all.concat(drive(w, [[990, w.tip.y]], 200, { until: function (e) { return e.t === 'remove'; }, maxT: 4 }).evs); hover(w, ex - 10, 500); }
  }
  console.log('   flaky after ' + s + ' strokes remaining=' + WP.remainingFraction(w).toFixed(3) + ' removed=' + w.stats.removedCells +
    ' debrisCells=' + w.stats.debrisCells + ' tears=' + w.stats.tears + ' pain=' + w.painTotal.toFixed(2) + '  [' + summarize(all) + ']');
  check('flaky comes off by scraping, with debris', WP.remainingFraction(w) < 0.5 && sumBy(all, 'debris') > 3);
})();

// ---------------------------------------------------------------------------
console.log('\n[4] 疼痛');
(function () {
  function skin(speed) {
    var w = WP.createWorld({ pieces: [] }, 1);
    hover(w, 300, 760);
    var evs = [];
    for (var i = 0; i < 4; i++) evs = evs.concat(drive(w, [[i % 2 ? 300 : 700, 760]], speed, {}).evs);
    var red = 0; for (var k = 0; k < 4096; k++) red = Math.max(red, w.skinRed[k]);
    return { w: w, evs: evs, red: red };
  }
  var slow = skin(150), fast = skin(600);
  console.log('   skin slow 150: pain=' + slow.w.pain.toFixed(3) + ' total=' + slow.w.painTotal.toFixed(3) + ' painEvents=' + sumBy(slow.evs, 'pain') + ' maxRed=' + slow.red.toFixed(2));
  console.log('   skin fast 600: pain=' + fast.w.pain.toFixed(3) + ' total=' + fast.w.painTotal.toFixed(3) + ' painEvents=' + sumBy(fast.evs, 'pain') +
    ' (per s ' + (sumBy(fast.evs, 'pain') / (1600 / 600)).toFixed(1) + ') maxRed=' + fast.red.toFixed(2));
  check('slow scrape on skin: no pain', slow.w.painTotal === 0);
  check('fast scrape on skin: pain', fast.w.painTotal > 0.5 && fast.red > 0.2);
  // 刮耳屎不疼
  var ww = WP.createWorld({ pieces: [{ type: 'crust', x: 790, y: 500, size: 130 }] }, 2);
  hover(ww, 760, 470);
  var we = [];
  for (var i = 0; i < 4; i++) we = we.concat(drive(ww, [[i % 2 ? 760 : 820, 470 + i * 6]], 600, {}).evs);
  console.log('   fast 600 scraping on crust interior: painTotal=' + ww.painTotal.toFixed(3));
  check('scraping over wax never hurts', ww.painTotal === 0);
  // 鼓膜
  var wd = WP.createWorld({ pieces: [] }, 1);
  hover(wd, 500, 640);                               // r=140 鼓膜边缘
  var de = holdStill(wd, 500, 640, 0.3, true);
  var pEdge = wd.pain;
  var wd2 = WP.createWorld({ pieces: [] }, 1);
  hover(wd2, 500, 560);
  var de2 = holdStill(wd2, 500, 560, 0.3, true);    // r=60 鼓膜
  console.log('   touch drum edge (r=140) 0.3s still: pain=' + pEdge.toFixed(3) + ' events=' + summarize(de) + ' drum=' + de.some(function (e) { return e.drum; }));
  console.log('   touch drum (r=60) 0.3s still: pain=' + wd2.pain.toFixed(3) + ' events=' + summarize(de2));
  check('drum raises pain quickly', wd2.pain > 0.6 && pEdge > 0.2);
  // 消退
  holdStill(wd2, 500, 560, 1.0, false);
  console.log('   1s after lifting: pain=' + wd2.pain.toFixed(3));
})();

// ---------------------------------------------------------------------------
console.log('\n[5] 带着耳屎松手 → 掉回墙上');
(function () {
  var w = sheetWorld(11), p = w.pieces[0];
  pryIn(w, p);
  var r = drive(w, PULL, 110, { until: function (e) { return e.t === 'detach' || e.t === 'tear'; } });
  var carried = WP.byId(w, w.carryId);
  // 往回拖到视野里面再松手
  drive(w, [[760, 420]], 150, { maxT: 3 });
  var before = carried && carried.state;
  var ev = holdStill(w, 760, 420, 0.6, false);
  var cid = carried && carried.id;
  var pc = WP.byId(w, cid);
  var avgAdh = 0, n = 0;
  if (pc) for (var k = 0; k < pc.mask.length; k++) if (pc.mask[k]) { avgAdh += pc.adh[k]; n++; }
  console.log('   carried state before release: ' + before + ', events: ' + summarize(ev) + ', state now: ' + (pc && pc.state) +
    ', avg adh ' + (avgAdh / Math.max(1, n)).toFixed(2) + ', remaining=' + WP.remainingFraction(w).toFixed(3));
  check('drop re-sticks piece on wall', pc && pc.state === 'wall' && sumBy(ev, 'drop') === 1 && WP.remainingFraction(w) > 0.5);
  // 再抓一次应该更容易
  var lx = leftEdgeX(pc, Math.round(pc.py / 4) * 4 + 2) || pc.ox;
  hover(w, pc.ox - 10, pc.py);
  var t1 = drive(w, [[pc.px, pc.py]], 60, { until: function (e, ww) { return ww.flapId != null; }, maxT: 4 });
  console.log('   re-grab: hooked again after ' + t1.t.toFixed(2) + 's (flap=' + (w.flapId != null) + ')');
  // 舌头没撕下来时松手 → 回贴卷边
  var w2 = sheetWorld(3), p2 = w2.pieces[0];
  pryIn(w2, p2);
  drive(w2, [[w2.tip.x + 30, 500]], 80, {});
  var hookedN = 0; for (k = 0; k < p2.mask.length; k++) if (p2.hooked[k]) hookedN++;
  holdStill(w2, w2.tip.x, 500, 0.5, false);
  var curled = 0, hk2 = 0, maxd = 0;
  for (k = 0; k < p2.mask.length; k++) if (p2.mask[k]) { if (p2.lift[k] >= 0.55) curled++; if (p2.hooked[k]) hk2++; maxd = Math.max(maxd, Math.abs(p2.dx[k]) + Math.abs(p2.dy[k])); }
  console.log('   flap release: hooked before ' + hookedN + ', after ' + hk2 + ', curled cells ' + curled + ', max |d| after 0.5s ' + maxd.toFixed(2) + ', flapId=' + w2.flapId);
  check('flap relaxes on release', hk2 === 0 && curled >= hookedN * 0.8 && w2.flapId == null);
})();

// ---------------------------------------------------------------------------
console.log('\n[6] 性能');
(function () {
  var def = { pieces: [
    { type: 'sheet', x: 790, y: 500, size: 150, elong: 1.4, angle: 0, curl: 0.7, curlDir: Math.PI },
    { type: 'crust', x: 500, y: 200, size: 120 }, { type: 'soft', x: 230, y: 500, size: 120 },
    { type: 'flaky', x: 500, y: 830, size: 110 }, { type: 'dry', x: 300, y: 270, size: 100 },
    { type: 'dry', x: 720, y: 760, size: 100 }] };
  var w = WP.createWorld(def, 9);
  console.log('   total cells ' + w.stats.totalCells);
  var p = w.pieces[0];
  // 预热
  pryIn(w, p);
  var N = 0, t0 = process.hrtime.bigint(), worst = 0;
  var path = [[985, 500], [800, 300], [520, 230], [470, 180], [560, 240], [300, 500], [250, 520], [480, 820], [540, 840], [700, 700]];
  var tip = w.tip, maxStep = 0n;
  for (var rep = 0; rep < 3; rep++) for (var s = 0; s < path.length; s++) {
    var tx = path[s][0], ty = path[s][1];
    for (var it = 0; it < 400; it++) {
      var dx = tx - tip.x, dy = ty - tip.y, d = Math.hypot(dx, dy), L = 140 * DT;
      if (d < 1) break;
      var nx = d <= L ? tx : tip.x + dx / d * L, ny = d <= L ? ty : tip.y + dy / d * L;
      var a = process.hrtime.bigint();
      WP.step(w, { x: nx, y: ny, down: (it % 200) < 190 }, DT);
      var b = process.hrtime.bigint();
      if (b - a > maxStep) maxStep = b - a;
      w.events.length = 0; N++;
    }
  }
  var t1 = process.hrtime.bigint();
  var avg = Number(t1 - t0) / N / 1e6;
  console.log('   ' + N + ' steps, avg ' + avg.toFixed(3) + ' ms/step, worst ' + (Number(maxStep) / 1e6).toFixed(3) + ' ms; remaining ' + WP.remainingFraction(w).toFixed(3) +
    ', stats ' + JSON.stringify(w.stats));
  check('avg step < 1.5ms', avg < 1.5);
  // 极限：一整片大舌头每帧更新
  var w3 = sheetWorld(3, 'sheet', 180), p3 = w3.pieces[0];
  pryIn(w3, p3);
  var tt = process.hrtime.bigint(), n3 = 0;
  for (var i = 0; i < 120; i++) { WP.step(w3, { x: w3.tip.x + 1.5, y: 500, down: true }, DT); w3.events.length = 0; n3++; }
  console.log('   big flap (' + p3.cells + ' cells) peel: avg ' + (Number(process.hrtime.bigint() - tt) / n3 / 1e6).toFixed(3) + ' ms/step');
})();

// ---------------------------------------------------------------------------
console.log('\n[7] randomLevel / 确定性');
(function () {
  [0, 0.5, 1].forEach(function (d) {
    var L = WP.randomLevel(42, d);
    var types = L.pieces.map(function (p) { return p.type + ':' + p.size; }).join(' ');
    var w = WP.createWorld(L, 42);
    var bad = 0;
    w.pieces.forEach(function (p) {
      for (var k = 0; k < p.mask.length; k++) if (p.mask[k]) {
        var i = k % p.gw, j = (k - i) / p.gw, x = p.ox + (i + .5) * 4, y = p.oy + (j + .5) * 4, r = Math.hypot(x - C, y - C);
        if (r < 150 || r > 480) bad++;
      }
    });
    console.log('   diff ' + d + ': ' + L.pieces.length + ' pieces [' + types + '] cells=' + w.stats.totalCells + ' outOfAnnulus=' + bad);
    check('level diff ' + d + ' has 3-8 pieces in annulus', L.pieces.length >= 3 && L.pieces.length <= 8 && bad === 0);
  });
  function run(seed) {
    var w = sheetWorld(seed); pryIn(w, w.pieces[0]);
    drive(w, [[985, 500], [900, 300]], 300, {});
    return JSON.stringify(w.stats) + w.pieces.length + w.painTotal.toFixed(6);
  }
  check('deterministic with seed', run(5) === run(5));
})();

console.log('\n' + (fails ? fails + ' FAILED' : 'ALL PASS'));
process.exitCode = fails ? 1 : 0;
