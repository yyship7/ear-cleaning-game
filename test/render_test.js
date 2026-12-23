// node test/render_test.js  —— 用手搭的假 world 渲染几帧到 test/out/
var path = require('path');
var fs = require('fs');
var NC = require('@napi-rs/canvas');
var Renderer = require(path.join(__dirname, '../src/render.js'));

var OUT = path.join(__dirname, 'out');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

function rng(seed) {
  var a = seed >>> 0 || 1;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function noise2(seed) {
  var r = rng(seed), N = 64, tab = new Float32Array(N * N);
  for (var i = 0; i < N * N; i++) tab[i] = r();
  return function (x, y) {
    var ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    var i0 = ix & 63, i1 = (ix + 1) & 63, j0 = (iy & 63) * N, j1 = ((iy + 1) & 63) * N;
    var a = tab[j0 + i0], b = tab[j0 + i1], c = tab[j1 + i0], d = tab[j1 + i1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

var nextId = 1;
// 假的 makePiece：不规则形状 + 厚度/色调/翘边/钩住的舌头/裂纹
function fakePiece(type, cx, cy, size, seed, o) {
  o = o || {};
  var cell = 4, r = rng(seed), nz = noise2(seed * 3 + 1), nz2 = noise2(seed * 5 + 2);
  var elong = o.elong || 1, ang = o.angle || 0;
  var a = size / 2 * Math.sqrt(elong), b = size / 2 / Math.sqrt(elong);
  var ext = Math.max(a, b) * 1.4;
  var gw = Math.ceil(ext * 2 / cell) + 2, gh = gw;
  var ox = cx - gw * cell / 2, oy = cy - gh * cell / 2;
  var N = gw * gh;
  var p = {
    id: nextId++, type: type, state: 'wall', gw: gw, gh: gh, cell: cell, ox: ox, oy: oy, angle: 0, px: cx, py: cy,
    mask: new Uint8Array(N), thick: new Float32Array(N), tone: new Float32Array(N), adh: new Float32Array(N),
    lift: new Float32Array(N), hooked: new Uint8Array(N), crack: new Float32Array(N),
    dx: new Float32Array(N), dy: new Float32Array(N), version: 1, initialCells: 0
  };
  var ca = Math.cos(-ang), sa = Math.sin(-ang);
  var rough = type === 'flaky' ? 0.55 : type === 'sheet' ? 0.3 : type === 'soft' ? 0.25 : 0.4;
  for (var j = 0; j < gh; j++) for (var i = 0; i < gw; i++) {
    var x = ox + (i + 0.5) * cell - cx, y = oy + (j + 0.5) * cell - cy;
    var u = x * ca - y * sa, v = x * sa + y * ca;
    var rr = Math.sqrt((u / a) * (u / a) + (v / b) * (v / b));
    var th = Math.atan2(v, u);
    var edge = 1 + rough * (nz(Math.cos(th) * 2 + 10, Math.sin(th) * 2 + 10) - 0.5) * 1.6 + 0.25 * (nz2(i * 0.35, j * 0.35) - 0.5);
    var kk = j * gw + i;
    if (rr < edge) { p.mask[kk] = 1; p.initialCells++; }
  }
  // 厚度：离边缘的距离（腐蚀次数）
  var dist = new Float32Array(N), cur = p.mask.slice();
  for (var it = 1; it < 12; it++) {
    var nxt = new Uint8Array(N);
    for (j = 1; j < gh - 1; j++) for (i = 1; i < gw - 1; i++) {
      var q = j * gw + i;
      if (cur[q] && cur[q - 1] && cur[q + 1] && cur[q - gw] && cur[q + gw]) nxt[q] = 1;
    }
    for (q = 0; q < N; q++) if (cur[q]) dist[q] = it;
    cur = nxt;
  }
  var tmax = type === 'sheet' ? 3 : type === 'flaky' ? 3 : 6;
  for (q = 0; q < N; q++) {
    if (!p.mask[q]) continue;
    i = q % gw; j = (q / gw) | 0;
    p.thick[q] = Math.min(1, dist[q] / tmax) * (0.55 + 0.45 * nz2(i * 0.2 + 5, j * 0.2 + 5));
    p.tone[q] = Math.min(1, Math.max(0, (o.tone != null ? o.tone : 0.5) + (nz(i * 0.18 + 30, j * 0.18 + 30) - 0.5) * 0.9));
    p.adh[q] = 0.5;
  }
  if (o.liftDir != null) {
    var ldx = Math.cos(o.liftDir), ldy = Math.sin(o.liftDir);
    for (q = 0; q < N; q++) {
      if (!p.mask[q]) continue;
      i = q % gw; j = (q / gw) | 0;
      var px = (i - gw / 2) * cell, py = (j - gh / 2) * cell;
      var proj = (px * ldx + py * ldy) / (size / 2);
      if (proj > 0.35 && dist[q] < 4) p.lift[q] = Math.min(1, (proj - 0.35) * 1.8) * (1 - (dist[q] - 1) / 4) * (o.liftAmt || 0.8);
    }
  }
  if (o.crack) {
    for (q = 0; q < N; q++) {
      if (!p.mask[q]) continue;
      i = q % gw; j = (q / gw) | 0;
      p.crack[q] = Math.max(0, Math.min(1, (nz2(i * 0.15 + 50, j * 0.15 + 50) - 0.35) * 2.5)) * o.crack;
    }
  }
  if (o.hook) {
    // 钩住的舌头：沿拉的方向最前面的一部分，向勺尖拉长
    var hx = o.hook.x, hy = o.hook.y;
    var dxh = hx - cx, dyh = hy - cy, dl = Math.sqrt(dxh * dxh + dyh * dyh);
    var ux = dxh / dl, uy = dyh / dl;
    var pmin = 1e9, pmax = -1e9;
    for (q = 0; q < N; q++) if (p.mask[q]) {
      i = q % gw; j = (q / gw) | 0;
      var pr = (ox + (i + 0.5) * cell - cx) * ux + (oy + (j + 0.5) * cell - cy) * uy;
      if (pr < pmin) pmin = pr; if (pr > pmax) pmax = pr;
    }
    var p0 = pmax - (pmax - pmin) * o.hook.frac;
    for (q = 0; q < N; q++) if (p.mask[q]) {
      i = q % gw; j = (q / gw) | 0;
      var wx = ox + (i + 0.5) * cell, wy = oy + (j + 0.5) * cell;
      pr = (wx - cx) * ux + (wy - cy) * uy;
      if (pr > p0) {
        var f = (pr - p0) / (pmax - p0);
        p.hooked[q] = f > 0.25 ? 1 : 0;
        p.lift[q] = Math.min(1, 0.4 + f);
        var pull = o.hook.pull * Math.pow(f, 1.2);
        // 横向向勺尖收拢
        var lat = (wx - cx) * -uy + (wy - cy) * ux;
        p.dx[q] = ux * pull + uy * lat * 0.25 * f;
        p.dy[q] = uy * pull - ux * lat * 0.25 * f;
      }
    }
  }
  return p;
}

function buildWorld(seed) {
  nextId = 1;
  var r = rng(seed * 101 + 7);
  var pieces = [];
  function polar(rad, deg) { var a = deg * Math.PI / 180; return [500 + Math.cos(a) * rad, 500 + Math.sin(a) * rad]; }
  var c;
  c = polar(330, 200 + r() * 20); pieces.push(fakePiece('dry', c[0], c[1], 95, seed + 1, { elong: 1.6, angle: 0.4, tone: 0.45, liftDir: 0.5, liftAmt: 0.7 }));
  c = polar(250, 135 + r() * 20); pieces.push(fakePiece('dry', c[0], c[1], 48, seed + 2, { tone: 0.6, crack: 0.6 }));
  c = polar(390, 300 + r() * 20); pieces.push(fakePiece('flaky', c[0], c[1], 85, seed + 3, { elong: 1.4, angle: 1.2, tone: 0.4, liftDir: -1.5, liftAmt: 0.9 }));
  c = polar(215, 60 + r() * 20); pieces.push(fakePiece('flaky', c[0], c[1], 40, seed + 4, { tone: 0.5 }));
  c = polar(300, 20 + r() * 15); pieces.push(fakePiece('soft', c[0], c[1], 80, seed + 5, { elong: 1.3, angle: -0.6, tone: 0.55 }));
  c = polar(205, 240 + r() * 20); pieces.push(fakePiece('soft', c[0], c[1], 44, seed + 6, { tone: 0.8 }));
  c = polar(355, 95 + r() * 10); pieces.push(fakePiece('crust', c[0], c[1], 78, seed + 7, { tone: 0.5, crack: 1 }));
  c = polar(420, 160 + r() * 15); pieces.push(fakePiece('sheet', c[0], c[1], 120, seed + 8, { elong: 1.8, angle: 1.9, tone: 0.4, liftDir: 0, liftAmt: 0.6 }));
  // 一块正在被钩住剥离的 sheet，舌头拉向勺尖
  var tip = { x: 560, y: 720, down: true };
  c = polar(255, 52);
  var hooked = fakePiece('sheet', 560, 640, 90, seed + 9, { elong: 1.3, angle: 1.0, tone: 0.35, hook: { x: tip.x, y: tip.y, frac: 0.45, pull: 34 } });
  pieces.push(hooked);
  // 一块挂在勺子上被带走的 soft
  var carried = fakePiece('dry', 0, 0, 46, seed + 10, { tone: 0.5, liftDir: 0, liftAmt: 0.4 });
  carried.state = 'carried';
  carried.ox += 380; carried.oy += 810; carried.px = 380; carried.py = 810; carried.angle = 0.7;
  pieces.push(carried);
  var removed = fakePiece('dry', 500, 300, 60, seed + 11, {}); removed.state = 'removed'; pieces.push(removed);
  var skinRed = new Float32Array(64 * 64);
  for (var j = 0; j < 64; j++) for (var i = 0; i < 64; i++) {
    var wx = (i + 0.5) * 15.625, wy = (j + 0.5) * 15.625;
    var d1 = ((wx - 640) * (wx - 640) + (wy - 560) * (wy - 560)) / (55 * 55);
    var d2 = ((wx - 300) * (wx - 300) + (wy - 650) * (wy - 650)) / (40 * 40);
    skinRed[j * 64 + i] = Math.min(1, 0.75 * Math.exp(-d1) + 0.5 * Math.exp(-d2));
  }
  return {
    pieces: pieces, skinRed: skinRed, pain: 0, painTotal: 0, tip: tip, carryId: carried.id, events: [],
    stats: { removedCells: 0, wholeSheets: 0, tears: 0, totalCells: 0 }
  };
}

function render(seed, file, opts) {
  opts = opts || {};
  var size = opts.size || 860;
  var cv = NC.createCanvas(size, size);
  var w = buildWorld(seed);
  Renderer.init(cv, { createCanvas: function (a, b) { return NC.createCanvas(a, b); } });
  var t0 = Date.now();
  Renderer.setLevel(w, seed);
  var tSet = Date.now() - t0;
  if (opts.events) Renderer.handleEvents(opts.events);
  var tip = opts.tip || w.tip;
  if (opts.tipUp) tip = { x: tip.x, y: tip.y, down: false };
  // 预热（生成缓存）
  Renderer.draw(w, tip, 0);
  var N = opts.frames || 30, t1 = Date.now();
  for (var f = 1; f <= N; f++) Renderer.draw(w, tip, f / 60);
  var per = (Date.now() - t1) / N;
  // 模拟剥离中：每帧 version 变化的那块
  var hooked = w.pieces[8];
  var t2 = Date.now();
  for (f = 0; f < 20; f++) { hooked.version++; Renderer.draw(w, tip, (N + f) / 60); }
  var perPeel = (Date.now() - t2) / 20;
  fs.writeFileSync(path.join(OUT, file), cv.toBuffer('image/png'));
  return { setLevel: tSet, frame: per, framePeel: perPeel, canvas: cv };
}

var res = render(3, 'frame_seed3.png');
console.log('seed3 setLevel %d ms, frame %s ms, frame while peeling %s ms', res.setLevel, res.frame.toFixed(2), res.framePeel.toFixed(2));
var res2 = render(3, 'frame_seed3_events.png', {
  tipUp: true, events: [
    { t: 'debris', x: 330, y: 420, n: 8, type: 'dry' }, { t: 'crack', x: 480, y: 850, size: 0.8 },
    { t: 'tear', x: 600, y: 700, cells: 20 }, { t: 'pain', x: 500, y: 500, amount: 0.6, drum: false }
  ], frames: 8
});
console.log('events frame %s ms', res2.frame.toFixed(2));

// 2×2 拼图
var sheet = NC.createCanvas(860, 860), sc = sheet.getContext('2d');
var seeds = [11, 23, 37, 58];
for (var s = 0; s < 4; s++) {
  var rr = render(seeds[s], 'frame_seed' + seeds[s] + '.png', { frames: 2 });
  sc.drawImage(rr.canvas, (s % 2) * 430, ((s / 2) | 0) * 430, 430, 430);
}
fs.writeFileSync(path.join(OUT, 'contact_sheet.png'), sheet.toBuffer('image/png'));
// 小尺寸（dpr 1 手机）检查
var small = render(5, 'frame_small_390.png', { size: 390, frames: 30 });
console.log('390px: setLevel %d ms, frame %s ms, peel %s ms', small.setLevel, small.frame.toFixed(2), small.framePeel.toFixed(2));
console.log('done ->', OUT);

// 剥离序列：舌头越拉越长 → 断开后被带走
(function () {
  var seq = NC.createCanvas(860, 860), sq = seq.getContext('2d');
  var pulls = [8, 30, 60, 95];
  for (var s = 0; s < 4; s++) {
    var cv = NC.createCanvas(860, 860);
    nextId = 1;
    var w = buildWorld(3);
    var tip = { x: 560, y: 640 + 30 + pulls[s] * 0.9, down: true };
    var hp = fakePiece('sheet', 560, 640, 90, 12, { elong: 1.3, angle: 1.0, tone: 0.35, hook: { x: tip.x, y: tip.y, frac: 0.25 + s * 0.15, pull: pulls[s] } });
    hp.id = 99;
    w.pieces[8] = hp;
    if (s === 3) { // 最后一格：整片挂在勺上被带走
      hp.state = 'carried'; hp.angle = 0.3; hp.px = tip.x; hp.py = tip.y;
      for (var q = 0; q < hp.mask.length; q++) if (hp.mask[q]) { hp.hooked[q] = 1; hp.lift[q] = 1; }
      hp.ox += 0; hp.oy += 110;
    }
    Renderer.init(cv, { createCanvas: function (a, b) { return NC.createCanvas(a, b); } });
    Renderer.setLevel(w, 3);
    Renderer.draw(w, tip, 0);
    sq.drawImage(cv, 380, 480, 360, 360, (s % 2) * 430, ((s / 2) | 0) * 430, 430, 430);
  }
  fs.writeFileSync(path.join(OUT, 'peel_sequence.png'), seq.toBuffer('image/png'));
})();
// API 健壮性：缺字段的 piece、先 draw 后 setLevel、resize、snapshot
(function () {
  var cv = NC.createCanvas(300, 300);
  Renderer.init(cv, { createCanvas: function (a, b) { return NC.createCanvas(a, b); } });
  Renderer.draw(null, { x: 500, y: 760, down: false }, 0);
  var w = buildWorld(4);
  ['lift', 'hooked', 'crack', 'dx', 'dy', 'tone'].forEach(function (f) { w.pieces[0][f] = null; });
  Renderer.setLevel(w, 4);
  Renderer.resize(200, 2);
  Renderer.draw(w, w.tip, 0.1);
  var snap = Renderer.snapshot();
  console.log('robustness ok, canvas', cv.width, 'snapshot', snap.width);
})();
