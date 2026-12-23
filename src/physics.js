/* physics.js — 挖耳屎小游戏的耳屎物理（撬边、剥离、撕裂、带出、疼痛）
   定义全局 WaxPhysics。纯脚本，无依赖。见 CONTRACT.md。

   核心模型（简述）：
   - 每块耳屎是格子网格（cell=4 世界单位），每格有 adh(粘附)、lift(翘起)、hooked(已挂到勺上)。
   - 撬：勺尖圆盘压在"暴露"的格子上（边缘 / 邻接已翘起或已挂上的格子），朝耳屎内部移动 → lift 增加，
     lift 到 1 → hooked，形成一片"舌头"(flap)。沿边缘移动只是刮，不撬。
   - 剥：舌头挂在勺上。勺尖远离舌头时积累"张力" S（拉出来、前沿还没供上的长度）。前沿格子(仍粘着且
     邻接舌头)以 v = peelGain·(S·w/adh − peelThresh) 推进（上限 vmax），推进多少就消耗多少 S：
     慢拉时前沿跟着勺尖走（勺尖走整片长度多一点就剥完）；快拉 → S 超过撕裂强度 → 断。
   - 舌头几乎不可伸长：勺尖到铰线(离勺尖最近的前沿点 H)的距离不能超过 舌头长度 Lg×stretch + 勺头余量，
     超出 geoTear 也断。显示上舌头是"翻折+透视缩短"：绕铰线翻过来、朝勺尖方向铺开，投影长度
     E ∈ [phiMin·Lg, stretch·Lg]，靠近前沿的几排压得更紧（卷起的鼓包），不会被拉成长条。
   - 撕：S > tear 或几何超限 → 舌头分裂成新 Piece（carried），墙上剩下的边缘保留卷边。
   - 整片：墙上剩余格子很少时整块离墙 → detach whole → carried → 拖到 r>EXIT_R → remove。
*/
var WaxPhysics = (function () {
  'use strict';

  var CONST = { C: 500, VIEW_R: 480, DRUM_R: 120, DRUM_EDGE: 150, EXIT_R: 470, TIP_R: 14 };
  var C = CONST.C;
  var CELL = 4;
  var TIP_MAX_R = 490;

  // ------------------------------------------------------------------ 可调参数
  var TUNE = {
    substep: 1 / 120,     // 内部子步长
    maxDt: 1 / 30,        // 输入 dt 上限
    // 撬
    pryRate: 2.2,         // 撬边时 lift 增长系数
    pryMinSpeed: 8,       // 推进速度低于此不撬
    flapPry: 0.3,         // 剥离中，勺头压在前沿上时撬的效果打折（前沿主要靠张力推进，速度有上限）
    // 剥离（张力模型 + 不可伸长的舌头）
    // S = 勺尖拉出、前沿还没"供上"的长度（世界单位）。前沿推进速度 v = peelGain·(S·w/adh − peelThresh)，
    // 上限 = 类型的 vmax（世界单位/秒）；推进多少就消耗多少 S（勺尖走多少，前沿就跟多少）。
    peelGain: 9,          // 1/秒
    peelThresh: 6,        // S 低于这个（×adh）前沿不动：静摩擦，手感上的"阻力"
    stressFalloff: 70,    // 前沿离勺尖越远受力越小（世界单位）
    lateralFalloff: 0.4,  // 横向距离按这个比例算（<1：前沿更直）
    flapFollow: 18,       // 舌头显示位置跟随目标的速度（1/秒）
    straighten: 1.2,      // 落后的前沿额外受力（让前沿变直）；类型 stiff 再乘
    stressFloor: 0.5,     // 前沿最小受力比例（保证整片都能剥下来）
    slack: 1.0,           // 勺尖朝舌头回退时张力释放速度比例
    sidePull: 0.3,        // 横向移动也产生一点张力
    gripSlack: 20,        // 勺头抓着舌头末端的余量（勺头半径 + 一点）
    frontFloor: 0.3,      // 前沿格子一成为前沿就至少翘这么多（显示平滑；推进量按此补偿）
    nearLift: 0.12,       // 前沿后面一排还粘着的格子轻微翘起
    tearMul: 1.0,         // 全局撕裂强度倍率（调难度：越小越容易断）
    snapFraction: 0.05,   // 墙上剩余格子 < 这个比例时整片脱落
    minRemnant: 6,        // 撕断后墙上剩下的小块 < 这么多格就直接变碎渣
    // 刮
    crackRate: 0.008,     // 硬痂每单位刮擦距离的裂纹增长
    crackAdhDrop: 0.88,   // 裂纹满时粘附下降比例
    crackRadius: 2.2,     // 裂纹影响半径 = TIP_R × 这个
    chunkCrack: 0.5,      // 硬痂崩块时，裂纹 ≥ 这个的相连格子一起掉
    chunkMax: 180,        // 一次崩块最多带走的格数
    flakeScrape: 0.0085,  // 皮屑型：刮擦直接让皮屑翘起
    // 疼痛
    gentleSpeed: 250,     // 刮光皮肤超过此速度开始疼
    painRate: 0.75,       // 疼痛增长（每秒，按超速/gentleSpeed）
    painHoldMul: 2.0,     // 勺子带着耳屎/舌头时，疼痛阈值放宽倍数
    drumEdgeRate: 2.2,    // 碰到鼓膜边缘每秒疼痛
    drumRate: 3.0,        // 碰到鼓膜每秒疼痛
    painDecay: 0.35,      // 每秒消退
    redRate: 0.9,         // 皮肤发红增长
    redFade: 0.012,       // 每秒发红消退（很慢）
    painEventInterval: 0.125,
    // 带走
    carrySpring: 900,     // 挂在勺上的耳屎跟随勺尖的弹簧
    carryDamp: 34,
    swing: 0.035,         // 横向移动时的摆动
    wobble: 0.04,
    // 回贴
    restickLift: 0.6,     // 松手时舌头回贴后的卷边
    restickAdh: 0.5,      // 回贴后粘附倍率
    dropAdh: 0.3,         // 掉落回墙后粘附倍率
    fallTime: 0.3         // 掉落动画时长（秒）
  };

  // ------------------------------------------------------------------ 类型参数
  // adh: 基础粘附；vmax: 前沿最大剥离速度（世界单位/秒）；tear: 撕裂所需张力 S；
  // geoTear: 勺尖超出"舌头材料长度×stretch+勺头余量"多少就断；stretch: 舌头最多能拉长的比例；
  // phiMin: 舌头显示的最小投影长度比例（太小就成一条线）；crumple: 挂在勺上时的皱缩程度
  // jag: 边缘锯齿；lumpy: 外形起伏；minFrag: 撕下来少于这么多格就变碎渣
  var TYPES = {
    sheet: { adh: 1.0, vmax: 330, stiff: 1.0, tear: 115, geoTear: 100, stretch: 1.12, phiMin: 0.45, crumple: 0.3,  thick: 0.45, jag: 0.16, lumpy: 0.16, minFrag: 5,  crack: 0,   scrapeLift: 0,    elong: [1.15, 1.7], curl: 0.55 },
    soft:  { adh: 1.5, vmax: 240, stiff: 0.5, tear: 110, geoTear: 90, stretch: 1.6,  phiMin: 0.3,  crumple: 0.4,  thick: 0.9,  jag: 0.06, lumpy: 0.2,  minFrag: 5,  crack: 0,   scrapeLift: 0,    elong: [1.0, 1.5],  curl: 0.25 },
    dry:   { adh: 0.9, vmax: 280, stiff: 1.0, tear: 55, geoTear: 48, stretch: 1.05, phiMin: 0.4,  crumple: 0.15, thick: 0.6,  jag: 0.2,  lumpy: 0.22, minFrag: 6,  crack: 0.45, scrapeLift: 0.25, elong: [0.9, 1.4],  curl: 0.3 },
    flaky: { adh: 0.35, vmax: 160, stiff: 0.5, tear: 4.5, geoTear: 5,  stretch: 1.03, phiMin: 0.45, crumple: 0.15, thick: 0.3,  jag: 0.26, lumpy: 0.25, minFrag: 40, noTearStat: 1, crack: 0,   scrapeLift: 1.0,  elong: [0.9, 1.5],  curl: 0.35 },
    crust: { adh: 7.0, vmax: 140, stiff: 0.5, tear: 22, geoTear: 10, stretch: 1.02, phiMin: 0.5,  crumple: 0.08, chunk: 1,  thick: 1.0,  jag: 0.12, lumpy: 0.18, minFrag: 6,  crack: 1.0, scrapeLift: 0,    elong: [0.9, 1.3],  curl: 0.1 }
  };

  // ------------------------------------------------------------------ 工具
  function mulberry32(a) {
    a = a >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash2(ix, iy, s) {
    var h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(s, 982451653)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function vnoise(x, y, s) {   // 0..1 值噪声
    var ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    var a = hash2(ix, iy, s), b = hash2(ix + 1, iy, s), c = hash2(ix, iy + 1, s), d = hash2(ix + 1, iy + 1, s);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smoothstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

  var _globalId = 1;
  var MAX_TWIST = 1.15;   // 舌头最多跟着勺尖方向转这么多（弧度），再多就是"沿着铰线拽"，只拖不转
  // n → u 的转角（夹在 ±MAX_TWIST），返回 [cos, sin]
  function twist(nx, ny, ux, uy, out) {
    var a = Math.atan2(nx * uy - ny * ux, nx * ux + ny * uy);
    if (a > MAX_TWIST) a = MAX_TWIST; else if (a < -MAX_TWIST) a = -MAX_TWIST;
    out[0] = Math.cos(a); out[1] = Math.sin(a);
    return out;
  }
  var _tw = [1, 0];

  function allocPiece(type, gw, gh) {
    var n = gw * gh;
    return {
      id: 0, type: type, state: 'wall',
      gw: gw, gh: gh, cell: CELL,
      ox: 0, oy: 0, angle: 0, px: 0, py: 0,
      mask: new Uint8Array(n), thick: new Float32Array(n), tone: new Float32Array(n),
      adh: new Float32Array(n), lift: new Float32Array(n), hooked: new Uint8Array(n),
      crack: new Float32Array(n), dx: new Float32Array(n), dy: new Float32Array(n),
      version: 1, shapeVersion: 1, initialCells: 0, cells: 0,
      // ---- 内部 ----
      _P: TYPES[type], _adh0: new Float32Array(n),
      _stuck: 0, _intact: true, _whole: false,
      _flap: false, _S: 0, _gx: 0, _gy: 0, _gn: 0, _hcx: 0, _hcy: 0, _nHooked: 0,
      _front: null, _fd: null, _fw: null, _isFront: null, _sd: null, _q: null,
      _nFront: 0, _frontDirty: true, _dfDirty: true, _dfValid: false,
      _Hx: 0, _Hy: 0, _Lg: 4, _nx: 0, _ny: 0, _ux: 0, _uy: 0, _geoEx: 0, _tx: null, _ty: null,
      _relax: false, _dirty: false, _moved: false,
      _ox0: 0, _oy0: 0, _ax: 0, _ay: 0, _cpx: 0, _cpy: 0, _cvx: 0, _cvy: 0,
      _hx: 0, _hy: 0, _av: 0, _phase: 0, _fallT: 0, _settled: false
    };
  }
  function ensureBuffers(p) {
    var n = p.gw * p.gh;
    if (!p._front || p._front.length < n) {
      p._front = new Int32Array(n); p._fd = new Float32Array(n); p._fw = new Float32Array(n);
      p._isFront = new Uint8Array(n); p._sd = new Float32Array(n); p._q = new Int32Array(n);
    }
  }

  // 4 连通分量标记：lab[k] = 分量号(1..)，返回每个分量大小数组（下标=分量号）
  var _scrA = new Int32Array(4096), _scrB = new Int32Array(4096);   // 复用的临时缓冲，避免每次分配
  function scratchA(n) { if (_scrA.length < n) _scrA = new Int32Array(n); return _scrA; }
  function scratchB(n) { if (_scrB.length < n) _scrB = new Int32Array(n); return _scrB; }

  function labelComponents(p, lab) {
    var gw = p.gw, gh = p.gh, n = gw * gh, m = p.mask;
    var q = scratchB(n), sizes = [0], cur = 0;
    for (var k = 0; k < n; k++) lab[k] = 0;
    for (k = 0; k < n; k++) {
      if (!m[k] || lab[k]) continue;
      cur++; var head = 0, tail = 0, cnt = 0;
      q[tail++] = k; lab[k] = cur;
      while (head < tail) {
        var c = q[head++]; cnt++;
        var i = c % gw, j = (c - i) / gw;
        if (i > 0 && m[c - 1] && !lab[c - 1]) { lab[c - 1] = cur; q[tail++] = c - 1; }
        if (i < gw - 1 && m[c + 1] && !lab[c + 1]) { lab[c + 1] = cur; q[tail++] = c + 1; }
        if (j > 0 && m[c - gw] && !lab[c - gw]) { lab[c - gw] = cur; q[tail++] = c - gw; }
        if (j < gh - 1 && m[c + gw] && !lab[c + gw]) { lab[c + gw] = cur; q[tail++] = c + gw; }
      }
      sizes.push(cnt);
    }
    return sizes;
  }

  // 到边缘的距离（格），边缘格=0
  function edgeDistance(p) {
    var gw = p.gw, gh = p.gh, n = gw * gh, m = p.mask;
    var ed = new Uint8Array(n), q = new Int32Array(n), head = 0, tail = 0;
    for (var k = 0; k < n; k++) {
      ed[k] = 255;
      if (!m[k]) continue;
      var i = k % gw, j = (k - i) / gw;
      if (i === 0 || j === 0 || i === gw - 1 || j === gh - 1 || !m[k - 1] || !m[k + 1] || !m[k - gw] || !m[k + gw]) {
        ed[k] = 0; q[tail++] = k;
      }
    }
    while (head < tail) {
      var c = q[head++], d = ed[c] + 1, ci = c % gw;
      if (ci > 0 && m[c - 1] && ed[c - 1] > d) { ed[c - 1] = d; q[tail++] = c - 1; }
      if (ci < gw - 1 && m[c + 1] && ed[c + 1] > d) { ed[c + 1] = d; q[tail++] = c + 1; }
      if (c - gw >= 0 && m[c - gw] && ed[c - gw] > d) { ed[c - gw] = d; q[tail++] = c - gw; }
      if (c + gw < n && m[c + gw] && ed[c + gw] > d) { ed[c + gw] = d; q[tail++] = c + gw; }
    }
    return ed;
  }

  // 重新数格子；墙上的块顺便把 px,py 设为格子重心（方便渲染/游戏取位置）
  function recount(p) {
    var n = p.gw * p.gh, gw = p.gw, c = 0, s = 0, sx = 0, sy = 0;
    for (var k = 0; k < n; k++) if (p.mask[k]) {
      c++; if (!p.hooked[k]) s++;
      var i = k % gw; sx += i; sy += (k - i) / gw;
    }
    p.cells = c; p._stuck = s;
    if (c && p.state === 'wall') { p.px = p.ox + (sx / c + 0.5) * p.cell; p.py = p.oy + (sy / c + 0.5) * p.cell; }
  }

  // ------------------------------------------------------------------ makePiece
  function makePiece(type, cx, cy, size, seed, opts) {
    opts = opts || {};
    if (!TYPES[type]) type = 'dry';
    var P = TYPES[type];
    var rng = mulberry32(((seed >>> 0) ^ 0x9e3779b9) >>> 0);
    var ns = (rng() * 1e9) | 0;
    var rr = Math.hypot(cx - C, cy - C);
    var radial = rr > 1 ? Math.atan2(cy - C, cx - C) : 0;
    var elong = opts.elong != null ? +opts.elong : P.elong[0] + rng() * (P.elong[1] - P.elong[0]);
    elong = clamp(elong, 0.4, 4);
    var axis = opts.angle != null ? +opts.angle : radial + (rng() - 0.5) * 0.6;   // 默认长轴沿耳道（径向）
    var curl = opts.curl != null ? +opts.curl : P.curl * (0.6 + 0.8 * rng());
    var curlDir = opts.curlDir != null ? +opts.curlDir : rng() * Math.PI * 2;
    size = Math.max(12, +size || 80);
    var a = size * 0.5 * Math.sqrt(elong), b = size * 0.5 / Math.sqrt(elong);
    var ext = Math.max(a, b) * 1.45 + 2 * CELL;
    var gw = Math.ceil(2 * ext / CELL), gh = gw, n = gw * gh;
    var p = allocPiece(type, gw, gh);
    p.id = opts.id != null ? opts.id : _globalId++;
    p.ox = cx - gw * CELL * 0.5; p.oy = cy - gh * CELL * 0.5; p.px = cx; p.py = cy;

    var H = 5, hk = [], ha = [], hp = [];
    for (var h = 0; h < H; h++) {
      hk.push(h + 2); ha.push(P.lumpy * (0.4 + 0.9 * rng()) / Math.pow(h + 2, 0.75)); hp.push(rng() * 6.2832);
    }
    var ca = Math.cos(axis), sa = Math.sin(axis);
    var qv = new Float32Array(n);
    var i, j, k, wx, wy;
    for (j = 0; j < gh; j++) for (i = 0; i < gw; i++) {
      k = j * gw + i;
      wx = p.ox + (i + 0.5) * CELL; wy = p.oy + (j + 0.5) * CELL;
      var r = Math.hypot(wx - C, wy - C);
      if (r < CONST.DRUM_EDGE + 3 || r > CONST.VIEW_R - 4) continue;   // 只在耳道壁上
      var lx = wx - cx, ly = wy - cy;
      var u = lx * ca + ly * sa, v = -lx * sa + ly * ca;
      var nu = u / a, nv = v / b, d = Math.sqrt(nu * nu + nv * nv), th = Math.atan2(nv, nu);
      var bound = 1;
      for (h = 0; h < H; h++) bound += ha[h] * Math.sin(hk[h] * th + hp[h]);
      bound += 0.3 * (vnoise(wx / 26, wy / 26, ns) - 0.5);
      bound += P.jag * (vnoise(wx / 7, wy / 7, ns + 7) - 0.5) * 2;    // 锯齿薄边
      if (d < bound) { p.mask[k] = 1; qv[k] = d / bound; }
    }
    // 只留最大连通块
    var lab = scratchA(n), sizes = labelComponents(p, lab), best = 0;
    for (h = 1; h < sizes.length; h++) if (!best || sizes[h] > sizes[best]) best = h;
    for (k = 0; k < n; k++) if (p.mask[k] && lab[k] !== best) p.mask[k] = 0;

    var ed = edgeDistance(p);
    for (j = 0; j < gh; j++) for (i = 0; i < gw; i++) {
      k = j * gw + i;
      if (!p.mask[k]) continue;
      wx = p.ox + (i + 0.5) * CELL; wy = p.oy + (j + 0.5) * CELL;
      var q = Math.min(qv[k], 1);
      var th2 = P.thick * (0.3 + 0.7 * Math.pow(1 - q, 0.55)) * (0.78 + 0.44 * vnoise(wx / 14, wy / 14, ns + 3));
      if (type === 'crust') th2 *= 0.85 + 0.15 * Math.floor(vnoise(wx / 20, wy / 20, ns + 5) * 3) / 2; // 分层
      if (type === 'flaky') th2 *= 0.6 + 0.8 * vnoise(wx / 5, wy / 5, ns + 9);
      p.thick[k] = clamp(th2, 0.02, 1);
      p.tone[k] = clamp(0.65 * vnoise(wx / 20, wy / 20, ns + 13) + 0.35 * vnoise(wx / 6, wy / 6, ns + 17), 0, 1);
      var edF = 0.45 + 0.55 * smoothstep(0, 3, ed[k]);              // 边缘粘得弱
      var ad = P.adh * (0.65 + 0.7 * vnoise(wx / 12, wy / 12, ns + 11)) * edF;
      // 初始卷边：curlDir 方向那一段边缘先翘起来
      if (curl > 0 && ed[k] <= 2) {
        var phi = Math.atan2(wy - cy, wx - cx), cc = Math.cos(phi - curlDir);
        if (cc > 0.35) {
          var l = curl * smoothstep(0.35, 0.9, cc) * (1 - ed[k] / 3) * (0.75 + 0.25 * vnoise(wx / 9, wy / 9, ns + 21));
          p.lift[k] = Math.min(0.92, l);
          ad *= 1 - 0.5 * Math.min(1, l);
        }
      }
      p._adh0[k] = ad; p.adh[k] = ad;
    }
    recount(p);
    p.initialCells = p.cells;
    return p;
  }

  // ------------------------------------------------------------------ 关卡
  function randomLevel(seed, difficulty) {
    var rng = mulberry32(((seed >>> 0) * 2654435761 + 12345) >>> 0);
    var d = clamp(+difficulty || 0, 0, 1);
    var n = clamp(Math.round(3 + rng() * 2 + d * 3), 3, 8);
    var W = { sheet: 1.4 - 1.0 * d, flaky: 1.0 - 0.4 * d, dry: 1.0, soft: 0.3 + 1.2 * d, crust: 0.1 + 1.4 * d };
    var SZ = { sheet: [110, 165], soft: [70, 120], dry: [60, 105], flaky: [60, 115], crust: [65, 115] };
    var names = ['sheet', 'flaky', 'dry', 'soft', 'crust'], tot = 0, t;
    for (t = 0; t < names.length; t++) tot += W[names[t]];
    var out = [], placed = [];
    for (var pi = 0; pi < n; pi++) {
      var x = rng() * tot, type = names[0];
      for (t = 0; t < names.length; t++) { x -= W[names[t]]; if (x <= 0) { type = names[t]; break; } }
      var size = (SZ[type][0] + rng() * (SZ[type][1] - SZ[type][0])) * (1 - 0.15 * d);
      var el = (type === 'sheet' || type === 'soft') ? 1.1 + rng() * 0.7 : 0.9 + rng() * 0.5;
      var curl = (0.15 + 0.6 * rng()) * (1 - 0.75 * d);
      if (type === 'sheet') curl = Math.max(curl, 0.3 + 0.3 * (1 - d));
      if (type === 'crust') curl *= 0.3;
      var ok = false;
      for (var tries = 0; tries < 120 && !ok; tries++) {
        if (tries && tries % 30 === 0) size *= 0.88;
        var rad = size * 0.5 * Math.sqrt(el) * 1.12;
        var rmin = CONST.DRUM_EDGE + rad * 0.8 + 15, rmax = CONST.VIEW_R - rad * 0.8 - 12;
        if (rmax < rmin) continue;
        var r = rmin + rng() * (rmax - rmin), th = rng() * Math.PI * 2;
        var px = C + r * Math.cos(th), py = C + r * Math.sin(th);
        ok = true;
        for (var q = 0; q < placed.length; q++) {
          var o = placed[q];
          if (Math.hypot(px - o.x, py - o.y) < rad + o.rad + 6) { ok = false; break; }
        }
        if (ok) {
          placed.push({ x: px, y: py, rad: rad });
          var ang = th + (rng() < 0.5 ? 0 : Math.PI / 2) + (rng() - 0.5) * 0.4; // 沿径向或沿圆周
          out.push({ type: type, x: Math.round(px), y: Math.round(py), size: Math.round(size),
            elong: Math.round(el * 100) / 100, angle: Math.round(ang * 1000) / 1000, curl: Math.round(curl * 100) / 100 });
        }
      }
    }
    return { pieces: out, hairs: Math.round(30 + rng() * 40), seed: seed, difficulty: d };
  }

  function createWorld(levelDef, seed) {
    seed = (seed >>> 0) || 1;
    levelDef = levelDef || randomLevel(seed, 0.3);
    var world = {
      pieces: [], skinRed: new Float32Array(64 * 64), pain: 0, painTotal: 0,
      tip: { x: 500, y: 760, down: false, vx: 0, vy: 0 },
      carryId: null, flapId: null, events: [],
      stats: { removedCells: 0, wholeSheets: 0, tears: 0, totalCells: 0, debrisCells: 0 },
      time: 0, seed: seed, strain: 0,
      _nextId: 1, _rng: mulberry32((seed ^ 0x51f15e) >>> 0),
      _acc: { pry: 0, peel: 0, crack: 0, debris: 0, onWax: false, painRate: 0, drum: false, fx: 0, fy: 0 },
      _lastPain: -1, _lastCrack: -1, _crackAcc: 0, _debAcc: 0, _redMax: 0
    };
    var defs = levelDef.pieces || [];
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i];
      var ps = d.seed != null ? d.seed : ((seed * 31 + i * 7919 + 17) >>> 0);
      var p = makePiece(d.type, d.x, d.y, d.size, ps,
        { elong: d.elong, angle: d.angle, curl: d.curl, curlDir: d.curlDir, id: world._nextId++ });
      if (p.cells > 0) { world.pieces.push(p); world.stats.totalCells += p.initialCells; }
    }
    return world;
  }

  function byId(world, id) {
    if (id == null) return null;
    for (var i = 0; i < world.pieces.length; i++) if (world.pieces[i].id === id) return world.pieces[i];
    return null;
  }

  // 仍在墙上的耳屎比例。注意：正在剥的舌头(hooked)还连着墙，默认也算"在墙上"
  // （否则剥到一半、勺子还没带走时游戏就会判定过关）。excludeHooked=true 时按字面只数 hooked=0 的格子。
  function remainingFraction(world, excludeHooked) {
    var s = 0;
    for (var i = 0; i < world.pieces.length; i++) {
      var p = world.pieces[i];
      if (p.state === 'wall') s += excludeHooked ? p._stuck : p.cells;
      else if (p.state === 'falling') s += p.cells;   // 掉下去的马上会贴回墙上
    }
    return world.stats.totalCells > 0 ? clamp(s / world.stats.totalCells, 0, 1) : 0;
  }

  function emit(world, ev) { world.events.push(ev); }

  // ------------------------------------------------------------------ 舌头 / 前沿
  function hookCell(world, p, k) {
    if (p.hooked[k]) return;
    p.hooked[k] = 1; p.lift[k] = 1; p._stuck--;
    p._frontDirty = true; p._dfDirty = true; p._dirty = true;
    var i = k % p.gw, j = (k - i) / p.gw;
    var rx = p.ox + (i + 0.5) * p.cell, ry = p.oy + (j + 0.5) * p.cell;
    if (!p._flap) {
      ensureBuffers(p);
      p._flap = true; p._S = 0; p._gx = rx; p._gy = ry; p._gn = 1;
      world.flapId = p.id; p._relax = false; p._dfValid = false; p._geoEx = 0;
      // 初始铰线方向：从抓点指向耳屎内部（重心）
      var vx = p.px - rx, vy = p.py - ry, vl = Math.sqrt(vx * vx + vy * vy);
      if (vl < 1) { vx = world.tip.x - rx; vy = world.tip.y - ry; vl = Math.sqrt(vx * vx + vy * vy) || 1; }
      p._nx = vx / vl; p._ny = vy / vl; p._ux = p._nx; p._uy = p._ny;
      p._Hx = rx + p._nx * p.cell; p._Hy = ry + p._ny * p.cell; p._Lg = p.cell;
    } else if (p._gn < 6) {   // 抓点 = 最先挂上的几格的平均
      p._gn++; p._gx += (rx - p._gx) / p._gn; p._gy += (ry - p._gy) / p._gn;
    }
  }
  function canHook(world, p) {
    return world.carryId == null && (world.flapId == null || world.flapId === p.id);
  }

  function rebuildFront(p) {
    var gw = p.gw, gh = p.gh, n = gw * gh, m = p.mask, hk = p.hooked, lift = p.lift;
    var fr = p._front, isF = p._isFront, nf = 0, sx = 0, sy = 0, nh = 0, c = p.cell;
    var FL = TUNE.frontFloor, NL = TUNE.nearLift;
    for (var k = 0; k < n; k++) {
      isF[k] = 0;
      if (!m[k]) continue;
      var i = k % gw, j = (k - i) / gw;
      if (hk[k]) { nh++; sx += i; sy += j; continue; }
      if ((i > 0 && hk[k - 1]) || (i < gw - 1 && hk[k + 1]) || (j > 0 && hk[k - gw]) || (j < gh - 1 && hk[k + gw])) {
        fr[nf++] = k; isF[k] = 1;
        if (lift[k] < FL) lift[k] = FL;          // 前沿一排已经微微翘起（剥离量里补偿了这部分）
      }
    }
    // 前沿后面一排（还粘着）轻轻翘一点，避免 0→1 的硬台阶
    for (var f = 0; f < nf; f++) {
      var q = fr[f], qi = q % gw, qj = (q - qi) / gw;
      if (qi > 0 && m[q - 1] && !hk[q - 1] && !isF[q - 1] && lift[q - 1] < NL) lift[q - 1] = NL;
      if (qi < gw - 1 && m[q + 1] && !hk[q + 1] && !isF[q + 1] && lift[q + 1] < NL) lift[q + 1] = NL;
      if (qj > 0 && m[q - gw] && !hk[q - gw] && !isF[q - gw] && lift[q - gw] < NL) lift[q - gw] = NL;
      if (qj < gh - 1 && m[q + gw] && !hk[q + gw] && !isF[q + gw] && lift[q + gw] < NL) lift[q + gw] = NL;
    }
    p._nFront = nf; p._nHooked = nh;
    if (nh) { p._hcx = p.ox + (sx / nh + 0.5) * c; p._hcy = p.oy + (sy / nh + 0.5) * c; }
    p._frontDirty = false;
  }

  // 舌头内每格到前沿的距离（世界单位，倒角距离变换：直 1 格、斜 √2 格），前沿格 = 0
  function computeDf(p) {
    var gw = p.gw, gh = p.gh, n = gw * gh, m = p.mask, hk = p.hooked, sd = p._sd, isF = p._isFront;
    var c = p.cell, cd = c * 1.41421356, BIG = 1e9, i, j, k, v;
    for (k = 0; k < n; k++) sd[k] = !m[k] ? -1 : hk[k] ? BIG : isF[k] ? 0 : -1;
    for (var it = 0; it < 2; it++) {
      for (j = 0; j < gh; j++) for (i = 0; i < gw; i++) {
        k = j * gw + i; v = sd[k]; if (v <= 0) continue;
        if (i > 0 && sd[k - 1] >= 0 && sd[k - 1] + c < v) v = sd[k - 1] + c;
        if (j > 0) {
          if (sd[k - gw] >= 0 && sd[k - gw] + c < v) v = sd[k - gw] + c;
          if (i > 0 && sd[k - gw - 1] >= 0 && sd[k - gw - 1] + cd < v) v = sd[k - gw - 1] + cd;
          if (i < gw - 1 && sd[k - gw + 1] >= 0 && sd[k - gw + 1] + cd < v) v = sd[k - gw + 1] + cd;
        }
        sd[k] = v;
      }
      for (j = gh - 1; j >= 0; j--) for (i = gw - 1; i >= 0; i--) {
        k = j * gw + i; v = sd[k]; if (v <= 0) continue;
        if (i < gw - 1 && sd[k + 1] >= 0 && sd[k + 1] + c < v) v = sd[k + 1] + c;
        if (j < gh - 1) {
          if (sd[k + gw] >= 0 && sd[k + gw] + c < v) v = sd[k + gw] + c;
          if (i < gw - 1 && sd[k + gw + 1] >= 0 && sd[k + gw + 1] + cd < v) v = sd[k + gw + 1] + cd;
          if (i > 0 && sd[k + gw - 1] >= 0 && sd[k + gw - 1] + cd < v) v = sd[k + gw - 1] + cd;
        }
        sd[k] = v;
      }
    }
    var mx = c;
    for (k = 0; k < n; k++) if (sd[k] > mx && sd[k] < BIG) mx = sd[k];
    for (k = 0; k < n; k++) if (sd[k] >= BIG) sd[k] = mx;   // 和前沿不相连的（极少）当作最远
    p._dfDirty = false; p._dfValid = true;
  }

  // 把 sel[k]===val 的格子切成新 Piece（裁剪包围盒）
  function extractPiece(world, src, sel, val) {
    var gw = src.gw, gh = src.gh, i0 = gw, i1 = -1, j0 = gh, j1 = -1, i, j, k;
    for (j = 0; j < gh; j++) for (i = 0; i < gw; i++) {
      k = j * gw + i;
      if (src.mask[k] && sel[k] === val) { if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
    }
    if (i1 < 0) return null;
    var nw = i1 - i0 + 1, nh = j1 - j0 + 1;
    var p = allocPiece(src.type, nw, nh);
    p.id = world._nextId++; p.state = src.state; p.cell = src.cell;
    p.ox = src.ox + i0 * src.cell; p.oy = src.oy + j0 * src.cell;
    p.px = p.ox + nw * src.cell / 2; p.py = p.oy + nh * src.cell / 2;
    p._intact = false;
    // 舌头的朝向（挂到勺上时沿用，保证画面连续）
    p._nx = src._nx; p._ny = src._ny; p._ux = src._ux; p._uy = src._uy;
    for (j = 0; j < nh; j++) for (i = 0; i < nw; i++) {
      var ks = (j + j0) * gw + (i + i0), kd = j * nw + i;
      if (!src.mask[ks] || sel[ks] !== val) continue;
      p.mask[kd] = 1; p.thick[kd] = src.thick[ks]; p.tone[kd] = src.tone[ks];
      p.adh[kd] = src.adh[ks]; p._adh0[kd] = src._adh0[ks]; p.lift[kd] = src.lift[ks];
      p.hooked[kd] = src.hooked[ks]; p.crack[kd] = src.crack[ks]; p.dx[kd] = src.dx[ks]; p.dy[kd] = src.dy[ks];
      src.mask[ks] = 0; src.hooked[ks] = 0; src.lift[ks] = 0; src.dx[ks] = 0; src.dy[ks] = 0;
    }
    recount(p); p.initialCells = p.cells;
    recount(src); src._dirty = true; src._frontDirty = true; src._dfDirty = true;
    return p;
  }

  function removeCellsAsDebris(world, p, sel, val) {
    var n = p.gw * p.gh, cnt = 0, sx = 0, sy = 0;
    for (var k = 0; k < n; k++) {
      if (!p.mask[k] || sel[k] !== val) continue;
      var i = k % p.gw, j = (k - i) / p.gw;
      sx += p.ox + (i + 0.5) * p.cell + p.dx[k]; sy += p.oy + (j + 0.5) * p.cell + p.dy[k];
      p.mask[k] = 0; p.hooked[k] = 0; p.lift[k] = 0; p.dx[k] = 0; p.dy[k] = 0; cnt++;
    }
    if (cnt) {
      recount(p); p._dirty = true; p._frontDirty = true;
      world.stats.debrisCells += cnt;
      emit(world, { t: 'debris', x: sx / cnt, y: sy / cnt, n: Math.max(1, Math.round(cnt / 2)), type: p.type, cells: cnt });
    }
    return cnt;
  }

  // 撕裂/取下后，墙上剩下的部分可能断成几块：分成独立 Piece，太小的变碎渣
  function splitRemnants(world, p) {
    if (p.cells > 0 && p.cells < TUNE.minRemnant) removeCellsAsDebris(world, p, p.mask, 1);
    if (p.cells === 0) { p.state = 'removed'; p._empty = true; return; }
    var n = p.gw * p.gh, lab = scratchA(n), sizes = labelComponents(p, lab);
    if (sizes.length <= 2) return;
    var best = 1;
    for (var h = 2; h < sizes.length; h++) if (sizes[h] > sizes[best]) best = h;
    for (h = 1; h < sizes.length; h++) {
      if (h === best) continue;
      if (sizes[h] < TUNE.minRemnant) removeCellsAsDebris(world, p, lab, h);   // 太小的残渣直接掉落
      else { var np = extractPiece(world, p, lab, h); if (np) { np.state = 'wall'; world.pieces.push(np); } }
    }
  }

  function endFlap(world, p) {
    p._flap = false; p._S = 0;
    if (world.flapId === p.id) world.flapId = null;
    p._relax = true; p._frontDirty = true; p._dirty = true;
  }

  function tear(world, p, why) {
    var P = p._P, tip = world.tip, rng = world._rng;
    if (p._frontDirty) rebuildFront(p);
    // 断口处的墙上格子保持卷边
    for (var f = 0; f < p._nFront; f++) {
      var k = p._front[f];
      p.lift[k] = Math.max(p.lift[k], Math.min(0.9, 0.5 + 0.3 * rng()));
    }
    var nh = p._nHooked, gx = p._gx, gy = p._gy;
    endFlap(world, p);
    p._intact = false;
    var chunk = false;
    if (P.chunk) nh += growChunk(p), chunk = true;   // 硬痂：沿裂缝整块崩下来
    if (nh < P.minFrag) {
      removeCellsAsDebris(world, p, p.hooked, 1);
      if (P.crack) emit(world, { t: 'crack', x: tip.x, y: tip.y, size: clamp(nh / 30, 0.1, 1) });
    } else {
      var frag = extractPiece(world, p, p.hooked, 1);
      frag.state = 'wall';
      world.pieces.push(frag);
      if (P.crack) emit(world, { t: 'crack', x: tip.x, y: tip.y, size: clamp(frag.cells / 60, 0.15, 1) });
      if (chunk) {
        emit(world, { t: 'detach', x: tip.x, y: tip.y, id: frag.id, cells: frag.cells, whole: false, chunk: true });
      } else {
        if (!P.noTearStat) world.stats.tears++;
        emit(world, { t: 'tear', x: tip.x, y: tip.y, cells: frag.cells, id: frag.id, from: p.id, why: why || 'speed' });
      }
      startCarry(world, frag, gx, gy, false);
    }
    splitRemnants(world, p);
  }

  // 硬痂崩块：从已挂上的格子出发，沿"已刮裂、粘附变弱"的格子扩展，一起带下来
  function growChunk(p) {
    var gw = p.gw, gh = p.gh, n = gw * gh, m = p.mask, hk = p.hooked, q = p._q, head = 0, tail = 0, add = 0;
    var thr = TUNE.chunkCrack, cap = TUNE.chunkMax;
    for (var k = 0; k < n; k++) if (m[k] && hk[k]) q[tail++] = k;
    while (head < tail && add < cap) {
      var c = q[head++], ci = c % gw, cj = (c - ci) / gw;
      for (var d = 0; d < 4; d++) {
        var nk = d === 0 ? (ci > 0 ? c - 1 : -1) : d === 1 ? (ci < gw - 1 ? c + 1 : -1) : d === 2 ? (cj > 0 ? c - gw : -1) : (cj < gh - 1 ? c + gw : -1);
        if (nk < 0 || !m[nk] || hk[nk]) continue;
        if (p.crack[nk] < thr && p.lift[nk] < 0.5) continue;
        hk[nk] = 1; p.lift[nk] = 1; q[tail++] = nk; add++;
      }
    }
    if (add) recount(p);
    return add;
  }

  // 舌头已经和墙上其余部分不相连（前沿为空）：干净地取下这部分
  function freeFragment(world, p) {
    var gx = p._gx, gy = p._gy;
    endFlap(world, p);
    var frag = extractPiece(world, p, p.hooked, 1);
    if (!frag) return;
    frag.state = 'wall'; world.pieces.push(frag);
    emit(world, { t: 'detach', x: world.tip.x, y: world.tip.y, id: frag.id, cells: frag.cells, whole: false });
    startCarry(world, frag, gx, gy, false);
    splitRemnants(world, p);
  }

  function detachWhole(world, p) {
    var n = p.gw * p.gh, gx = p._gx, gy = p._gy;
    var whole = p._intact && p.cells >= p.initialCells * 0.9;
    // 剩下的零星几格也一起带走
    for (var k = 0; k < n; k++) if (p.mask[k] && !p.hooked[k]) { p.hooked[k] = 1; p.lift[k] = 1; }
    p._stuck = 0;
    endFlap(world, p);
    emit(world, { t: 'detach', x: world.tip.x, y: world.tip.y, id: p.id, cells: p.cells, whole: whole });
    startCarry(world, p, gx, gy, whole);
  }

  function startCarry(world, p, gx, gy, whole) {
    var tip = world.tip, n = p.gw * p.gh, c = p.cell;
    p.state = 'carried'; p._whole = !!whole;
    world.carryId = p.id;
    if (world.flapId === p.id) world.flapId = null;
    p._flap = false; p._relax = false;
    var sx = 0, sy = 0, cnt = 0;
    for (var k = 0; k < n; k++) {
      if (!p.mask[k]) continue;
      p.hooked[k] = 1; p.lift[k] = 1;
      var i = k % p.gw, j = (k - i) / p.gw;
      sx += p.ox + (i + 0.5) * c; sy += p.oy + (j + 0.5) * c; cnt++;
    }
    p._stuck = 0;
    p._ox0 = p.ox; p._oy0 = p.oy; p._ax = gx; p._ay = gy;
    p._cpx = tip.x; p._cpy = tip.y; p._cvx = tip.vx * 0.3; p._cvy = tip.vy * 0.3;
    var tx = p._cpx - gx, ty = p._cpy - gy;
    for (k = 0; k < n; k++) if (p.mask[k]) { p.dx[k] -= tx; p.dy[k] -= ty; }  // 保持视觉位置连续
    p.ox = p._ox0 + tx; p.oy = p._oy0 + ty;
    p.px = p._cpx; p.py = p._cpy; p.angle = 0; p._av = 0;
    p._hx = cnt ? sx / cnt - gx : 0; p._hy = cnt ? sy / cnt - gy : 0;
    p._phase = world._rng() * 6.2832; p._settled = false;
    carryTargets(p);
    p._dirty = true; p._moved = true;
  }

  // 挂在勺上的样子：整片从勺尖垂下（沿剥离时的方向 u 往回铺，像翻过来的舌头展开），
  // 抓点附近皱缩、变窄，整体尺寸不超过原来。结果是每格的 dx/dy 目标（_tx/_ty）。
  function carryTargets(p) {
    var n = p.gw * p.gh, gw = p.gw, c = p.cell, P = p._P, cr = P.crumple || 0;
    if (!p._tx || p._tx.length < n) { p._tx = new Float32Array(n); p._ty = new Float32Array(n); }
    var nx = p._nx, ny = p._ny, ux = p._ux, uy = p._uy;
    if (!(nx * nx + ny * ny > 0.25)) { nx = 1; ny = 0; }
    if (!(ux * ux + uy * uy > 0.25)) { ux = nx; uy = ny; }
    twist(nx, ny, ux, uy, _tw);
    var rux = nx * _tw[0] - ny * _tw[1], ruy = nx * _tw[1] + ny * _tw[0];   // 转过的 n（和舌头最后的样子一致）
    var tx = -ny, ty = nx, gx = p._ax, gy = p._ay, k, i, j, amax = c, lmax = c;
    var rtx = -ruy, rty = rux;
    for (k = 0; k < n; k++) {
      if (!p.mask[k]) continue;
      i = k % gw; j = (k - i) / gw;
      var rx = p._ox0 + (i + 0.5) * c - gx, ry = p._oy0 + (j + 0.5) * c - gy;
      var a = rx * nx + ry * ny, l = Math.abs(rx * tx + ry * ty);
      if (a > amax) amax = a; if (l > lmax) lmax = l;
    }
    var ph = p._phase, wl = 2 * Math.PI / 38;
    for (k = 0; k < n; k++) {
      if (!p.mask[k]) { p._tx[k] = 0; p._ty[k] = 0; continue; }
      i = k % gw; j = (k - i) / gw;
      var rx2 = p._ox0 + (i + 0.5) * c - gx, ry2 = p._oy0 + (j + 0.5) * c - gy;
      var a2 = rx2 * nx + ry2 * ny, l2 = rx2 * tx + ry2 * ty;
      var near = 1 - clamp(Math.abs(a2) / amax, 0, 1);           // 1 = 抓点附近
      var fold = 1 - cr * 0.18 * (1 + Math.sin(a2 * wl + l2 * 0.07 + ph));   // 横向的褶
      var along = -a2 * 0.86 * (1 - 0.45 * cr * near) * fold;
      var lat = l2 * (1 - cr * (0.25 + 0.75 * near));
      // 褶皱：沿 u 的垂直方向轻微起伏（幅度很小，不增大尺寸）
      var wob = cr * 1.6 * Math.sin(a2 * wl * 1.3 + ph * 2) * (1 - near);
      var ox = rux * along + rtx * lat - ruy * wob, oy = ruy * along + rty * lat + rux * wob;
      p._tx[k] = ox - rx2; p._ty[k] = oy - ry2;
    }
  }

  function removePiece(world, p) {
    p.state = 'removed';
    world.carryId = null;
    world.stats.removedCells += p.cells;
    if (p._whole) world.stats.wholeSheets++;
    emit(world, { t: 'remove', x: world.tip.x, y: world.tip.y, id: p.id, cells: p.cells, whole: p._whole });
    p._moved = true;
  }

  function release(world) {
    var tip = world.tip;
    if (world.carryId != null) {
      var p = byId(world, world.carryId);
      world.carryId = null;
      if (p && p.state === 'carried') {
        p.state = 'falling'; p._fallT = TUNE.fallTime; p._settled = false;
        emit(world, { t: 'drop', x: tip.x, y: tip.y, id: p.id });
      }
    }
    if (world.flapId != null) {
      var f = byId(world, world.flapId);
      if (f) {
        var n = f.gw * f.gh;
        for (var k = 0; k < n; k++) {
          if (!f.mask[k] || !f.hooked[k]) continue;
          f.hooked[k] = 0; f.lift[k] = TUNE.restickLift;
          f._adh0[k] *= TUNE.restickAdh;
          f.adh[k] = f._adh0[k] * (1 - TUNE.crackAdhDrop * f.crack[k]);
        }
        recount(f);
        endFlap(world, f);
      } else world.flapId = null;
    }
  }

  function land(world, p) {
    var n = p.gw * p.gh, c = p.cell, P = p._P, k, i, j;
    p.ox = p._ox0 + (p._cpx - p._ax); p.oy = p._oy0 + (p._cpy - p._ay);
    p.angle = 0;
    // 推回耳道壁环带内
    for (var it = 0; it < 4; it++) {
      var rmin = 1e9, rmax = 0, sx = 0, sy = 0, cnt = 0;
      for (k = 0; k < n; k++) {
        if (!p.mask[k]) continue;
        i = k % p.gw; j = (k - i) / p.gw;
        var wx = p.ox + (i + 0.5) * c, wy = p.oy + (j + 0.5) * c, r = Math.hypot(wx - C, wy - C);
        if (r < rmin) rmin = r; if (r > rmax) rmax = r; sx += wx; sy += wy; cnt++;
      }
      if (!cnt) break;
      var cx = sx / cnt - C, cy = sy / cnt - C, cl = Math.hypot(cx, cy) || 1, shift = 0;
      if (rmax > CONST.VIEW_R - 4) shift = -(rmax - (CONST.VIEW_R - 4));
      else if (rmin < CONST.DRUM_EDGE + 4) shift = CONST.DRUM_EDGE + 4 - rmin;
      if (!shift) break;
      p.ox += cx / cl * shift; p.oy += cy / cl * shift;
    }
    var gw = p.gw, gh = p.gh;
    for (k = 0; k < n; k++) {
      p.dx[k] = 0; p.dy[k] = 0;
      if (!p.mask[k]) continue;
      i = k % gw; j = (k - i) / gw;
      var edge = i === 0 || j === 0 || i === gw - 1 || j === gh - 1 || !p.mask[k - 1] || !p.mask[k + 1] || !p.mask[k - gw] || !p.mask[k + gw];
      p.hooked[k] = 0; p.lift[k] = edge ? 0.55 : 0.2;
      p._adh0[k] = Math.max(P.adh * 0.12, p._adh0[k] * TUNE.dropAdh);
      p.adh[k] = p._adh0[k] * (1 - TUNE.crackAdhDrop * p.crack[k]);
    }
    p.state = 'wall';
    recount(p);
    p._dirty = true; p._moved = true;
    emit(world, { t: 'land', x: p._cpx, y: p._cpy, id: p.id });
  }

  // ------------------------------------------------------------------ 接触（撬、刮）
  function contact(world, h, vx, vy, speed) {
    var tip = world.tip, A = world._acc, R = CONST.TIP_R, Rc = R + CELL * 0.5, R7 = R * 0.7;
    var tx = tip.x, ty = tip.y, onWax = false, busy = world.carryId != null;
    for (var pi = 0; pi < world.pieces.length; pi++) {
      var p = world.pieces[pi];
      if (p.state !== 'wall') continue;
      var c = p.cell, gw = p.gw, gh = p.gh, P = p._P;
      var Rs = P.crack ? R * TUNE.crackRadius : Rc;      // 裂纹影响范围比勺头大一圈
      var i0 = Math.max(0, Math.floor((tx - Rs - p.ox) / c)), i1 = Math.min(gw - 1, Math.floor((tx + Rs - p.ox) / c));
      var j0 = Math.max(0, Math.floor((ty - Rs - p.oy) / c)), j1 = Math.min(gh - 1, Math.floor((ty + Rs - p.oy) / c));
      if (i0 > i1 || j0 > j1) continue;
      var m = p.mask, hk = p.hooked, lift = p.lift, hookOK = !busy && canHook(world, p);
      for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) {
        var k = j * gw + i;
        if (!m[k] || hk[k]) continue;
        var cxw = p.ox + (i + 0.5) * c, cyw = p.oy + (j + 0.5) * c;
        var ddx = cxw - tx, ddy = cyw - ty, d = Math.sqrt(ddx * ddx + ddy * ddy);
        if (d > Rs) continue;
        if (busy || speed < 1) { if (d < R7) onWax = true; continue; }   // 带着东西时只能搬运
        // --- 刮：硬痂/干耳屎出裂纹（勺头周围一圈都受影响）---
        if (P.crack && p.crack[k] < 1) {
          var dc = TUNE.crackRate * P.crack * speed * h * (1 - d / Rs) * (0.7 + 0.6 * p.tone[k]);
          var oc = p.crack[k], nc = Math.min(1, oc + dc);
          p.crack[k] = nc; A.crack += nc - oc;
          p.adh[k] = p._adh0[k] * (1 - TUNE.crackAdhDrop * nc);
          p._dirty = true;
        }
        if (d > Rc) continue;
        if (d < R7) onWax = true;
        var wd = 1 - d / Rc;
        var dl = 0;
        // --- 撬：暴露的格子 + 朝耳屎内部推 ---
        var e = 0, gxn = 0, gyn = 0;
        var L = i > 0 ? k - 1 : -1, Rr = i < gw - 1 ? k + 1 : -1, U = j > 0 ? k - gw : -1, D = j < gh - 1 ? k + gw : -1;
        if (L < 0 || !m[L] || hk[L]) e = 1; else { gxn -= 1; if (lift[L] > 0.5 && e < 0.6) e = 0.6; }
        if (Rr < 0 || !m[Rr] || hk[Rr]) e = 1; else { gxn += 1; if (lift[Rr] > 0.5 && e < 0.6) e = 0.6; }
        if (U < 0 || !m[U] || hk[U]) e = 1; else { gyn -= 1; if (lift[U] > 0.5 && e < 0.6) e = 0.6; }
        if (D < 0 || !m[D] || hk[D]) e = 1; else { gyn += 1; if (lift[D] > 0.5 && e < 0.6) e = 0.6; }
        if (lift[k] > 0.15) { var el = 0.4 + 0.6 * lift[k]; if (el > e) e = el; }
        if (e > 0) {
          // 指向耳屎内部的方向（粘着邻格的方向）
          var gl = Math.sqrt(gxn * gxn + gyn * gyn), nx, ny;
          if (gl > 0.5) { nx = gxn / gl; ny = gyn / gl; } else { nx = ddx / (d || 1); ny = ddy / (d || 1); }
          var vin = vx * nx + vy * ny - TUNE.pryMinSpeed;
          if (vin > 0) {
            var pr = TUNE.pryRate * e * wd * Math.min(vin, 400) / 100 * h / p.adh[k] * (1 + 1.5 * lift[k]);
            if (p._flap && p._isFront[k]) pr *= TUNE.flapPry;   // 正在剥的前沿主要靠拉（张力）推进
            dl += pr; A.pry += pr;
          }
        }
        if (P.crack) A.debris += speed * h * 0.004 * P.crack * wd;
        // --- 皮屑直接被刮翘 ---
        if (P.scrapeLift) {
          var fl = TUNE.flakeScrape * P.scrapeLift * speed * h * wd / Math.max(0.2, p.adh[k]);
          dl += fl; A.debris += speed * h * 0.003;
        }
        if (dl > 0) {
          var nl = lift[k] + dl;
          if (nl >= 1) { if (hookOK) hookCell(world, p, k); else lift[k] = 0.97; }
          else lift[k] = nl;
          p._dirty = true;
        }
      }
    }
    return onWax;
  }

  // 舌头张力 → 前沿剥离 / 撕裂
  function flapStep(world, h, vx, vy) {
    var p = byId(world, world.flapId);
    if (!p || p.state !== 'wall' || !p._flap) { world.flapId = null; return; }
    if (p._frontDirty) rebuildFront(p);
    var P = p._P, tip = world.tip, A = world._acc;
    if (p._nHooked === 0) { endFlap(world, p); return; }
    if (p._nFront === 0) { if (p._stuck === 0) detachWhole(world, p); else freeFragment(world, p); return; }
    // 张力：勺尖离开舌头（已挂部分的原位置中心）方向的移动
    var ux = tip.x - p._hcx, uy = tip.y - p._hcy, ul = Math.sqrt(ux * ux + uy * uy);
    var sp = Math.sqrt(vx * vx + vy * vy);
    if (ul > 6) { ux /= ul; uy /= ul; } else if (sp > 1) { ux = vx / sp; uy = vy / sp; } else { ux = 0; uy = 0; }
    var along = vx * ux + vy * uy, tang = Math.abs(vx * uy - vy * ux);
    var dS = (along > 0 ? along : along * TUNE.slack) + TUNE.sidePull * tang;
    p._S = Math.max(0, p._S + dS * h);
    // 前沿受力
    var fr = p._front, fd = p._fd, fw = p._fw, nf = p._nFront, c = p.cell, gw = p.gw;
    // 受力按"椭圆距离"衰减：沿拉的方向衰减快、横向衰减慢 → 前沿比较直（像撕胶带），舌头能干净地翻折
    var dmin = 1e9, kmin = fr[0], emin = 1e9, f, k, i, j, LF = TUNE.lateralFalloff;
    var ax = ux, ay = uy; if (!(ax || ay)) { ax = p._nx; ay = p._ny; }
    for (f = 0; f < nf; f++) {
      k = fr[f]; i = k % gw; j = (k - i) / gw;
      var ex = p.ox + (i + 0.5) * c - tip.x, ey = p.oy + (j + 0.5) * c - tip.y;
      var pa = ex * ax + ey * ay, pl = ex * ay - ey * ax;
      var dd = Math.sqrt(pa * pa + pl * pl * LF * LF); fd[f] = dd;
      if (dd < emin) emin = dd;
      var de = ex * ex + ey * ey;
      if (de < dmin) { dmin = de; kmin = k; }
    }
    dmin = emin;
    // 落后的前沿（沿 n 方向比最前面的点靠后）受力更大 → 前沿趋向一条直线（薄片有横向刚度，像胶带）
    var fo = TUNE.stressFalloff, fl = TUNE.stressFloor, nx0 = p._nx, ny0 = p._ny, amax = -1e9, gx0 = p._gx, gy0 = p._gy;
    var stn = TUNE.straighten * (P.stiff != null ? P.stiff : 1);
    for (f = 0; f < nf; f++) {
      k = fr[f]; i = k % gw; j = (k - i) / gw;
      var aa = (p.ox + (i + 0.5) * c - gx0) * nx0 + (p.oy + (j + 0.5) * c - gy0) * ny0;
      fw[f] = aa; if (aa > amax) amax = aa;
    }
    for (f = 0; f < nf; f++) {
      var lag = amax - fw[f];
      var z = (fd[f] - dmin) / fo, w = 1 / (1 + z * z);
      if (w < fl) w = fl;
      var lb = smoothstep(0, 24, lag);
      fw[f] = w * (1 + stn * lb);
      fd[f] = 1 + stn * 0.6 * lb;          // 落后处的速度上限也放宽（复用 fd 存 vmax 倍率）
    }
    // 铰线点 H = 离勺尖最近的前沿点（平滑），舌头长度 Lg = 抓点到 H
    i = kmin % gw; j = (kmin - i) / gw;
    var ah = Math.min(1, h * 20);
    p._Hx += (p.ox + (i + 0.5) * c - p._Hx) * ah; p._Hy += (p.oy + (j + 0.5) * c - p._Hy) * ah;
    // 铰线方向：拟合受力最大那段前沿的直线，n = 它的法线（指向还粘着的一侧）；舌头还小时用 抓点→H
    var hgx = p._Hx - p._gx, hgy = p._Hy - p._gy, hl = Math.sqrt(hgx * hgx + hgy * hgy);
    var tnx = p._nx, tny = p._ny;
    if (hl > 0.5) { tnx = hgx / hl; tny = hgy / hl; }
    var sw = 0, mx = 0, my = 0, sxx = 0, syy = 0, sxy = 0;
    for (f = 0; f < nf; f++) {
      k = fr[f]; i = k % gw; j = (k - i) / gw;
      var ww = fw[f] * fw[f], px = p.ox + (i + 0.5) * c, py = p.oy + (j + 0.5) * c;
      sw += ww; mx += ww * px; my += ww * py; sxx += ww * px * px; syy += ww * py * py; sxy += ww * px * py;
    }
    if (sw > 0 && nf >= 4) {
      mx /= sw; my /= sw; sxx = sxx / sw - mx * mx; syy = syy / sw - my * my; sxy = sxy / sw - mx * my;
      var tr = sxx + syy, dq = Math.sqrt(Math.max(0, (sxx - syy) * (sxx - syy) / 4 + sxy * sxy));
      var l1 = tr / 2 + dq, l2 = tr / 2 - dq, th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      var fnx = -Math.sin(th), fny = Math.cos(th);
      if ((mx - p._hcx) * fnx + (my - p._hcy) * fny < 0) { fnx = -fnx; fny = -fny; }
      var wfit = smoothstep(3 * c, 8 * c, hl) * smoothstep(3, 10, l1 / Math.max(1, l2)) * 0.85;
      tnx = tnx * (1 - wfit) + fnx * wfit; tny = tny * (1 - wfit) + fny * wfit;
    }
    var an = Math.min(1, h * 10), nnx = p._nx + (tnx - p._nx) * an, nny = p._ny + (tny - p._ny) * an;
    var nl2 = Math.sqrt(nnx * nnx + nny * nny);
    if (nl2 > 1e-3) { p._nx = nnx / nl2; p._ny = nny / nl2; }
    p._Lg = Math.max(c, hgx * p._nx + hgy * p._ny);     // 抓点到铰线的距离 = 舌头材料长度
    // 剥离：前沿以 v 推进，消耗等量的 S
    var K = p._S, kp = TUNE.peelGain, S0 = TUNE.peelThresh, vmax = P.vmax, FL = TUNE.frontFloor;
    var sum = 0, Wact = 0, lift = p.lift, kfl = h / c * (1 - FL);
    for (f = 0; f < nf; f++) {
      k = fr[f];
      if (p.hooked[k]) continue;
      var v = kp * (K * fw[f] / p.adh[k] - S0);
      if (v <= 0) continue;
      if (v > vmax * fd[f]) v = vmax * fd[f];
      Wact += fw[f];
      var dl = v * kfl;
      if (lift[k] + dl >= 1) { dl = 1 - lift[k]; hookCell(world, p, k); }
      else lift[k] += dl;
      sum += dl;
    }
    if (sum > 0) {
      p._dirty = true;
      p._S = Math.max(0, p._S - c * sum / ((1 - FL) * Math.max(1, Wact)));
      A.peel += sum;
      A.fx = p._Hx; A.fy = p._Hy;
    }
    // 不可伸长：勺尖到铰线的距离 > 舌头长度×stretch + 勺头余量 → 超出量
    var dgx = tip.x - (p._gx + p._nx * p._Lg), dgy = tip.y - (p._gy + p._ny * p._Lg), Dg = Math.sqrt(dgx * dgx + dgy * dgy);
    p._geoEx = Dg - p._Lg * P.stretch - TUNE.gripSlack;
    if (p._S > P.tear * TUNE.tearMul) tear(world, p, 'speed');
    else if (p._geoEx > P.geoTear * TUNE.tearMul) tear(world, p, 'reach');
    else if (p._stuck <= Math.max(2, TUNE.snapFraction * p.cells)) detachWhole(world, p);
  }

  // ------------------------------------------------------------------ 疼痛
  function addRed(world, x, y, amt) {
    var s = 1000 / 64, rad = CONST.TIP_R + 8;
    var gi0 = Math.max(0, Math.floor((x - rad) / s)), gi1 = Math.min(63, Math.floor((x + rad) / s));
    var gj0 = Math.max(0, Math.floor((y - rad) / s)), gj1 = Math.min(63, Math.floor((y + rad) / s));
    for (var gj = gj0; gj <= gj1; gj++) for (var gi = gi0; gi <= gi1; gi++) {
      var cx = (gi + 0.5) * s - x, cy = (gj + 0.5) * s - y, d = Math.sqrt(cx * cx + cy * cy);
      if (d > rad + s * 0.5) continue;
      var w = 1 - d / (rad + s * 0.5), k = gj * 64 + gi;
      var v = world.skinRed[k] + amt * w;
      world.skinRed[k] = v > 1 ? 1 : v;
      if (v > world._redMax) world._redMax = Math.min(1, v);
    }
  }

  function painStep(world, h, speed, down, onWax) {
    world.pain = Math.max(0, world.pain - TUNE.painDecay * h);
    if (!down) return;
    var tip = world.tip, A = world._acc;
    var r = Math.hypot(tip.x - C, tip.y - C), rate = 0, drum = false, red = 0;
    if (r < CONST.DRUM_EDGE) {
      drum = true;
      rate = r < CONST.DRUM_R ? TUNE.drumRate
        : TUNE.drumEdgeRate * (0.4 + 0.6 * (CONST.DRUM_EDGE - r) / (CONST.DRUM_EDGE - CONST.DRUM_R));
      rate += TUNE.painRate * speed / 300;
      red = 0.3;
    } else if (!onWax) {
      var holding = world.carryId != null || world.flapId != null;
      var thr = TUNE.gentleSpeed * (holding ? TUNE.painHoldMul : 1), ex = speed - thr;
      if (ex > 0) { rate = TUNE.painRate * ex / TUNE.gentleSpeed; red = ex / TUNE.gentleSpeed; }
    }
    if (rate > 0) {
      world.pain = Math.min(1, world.pain + rate * h);
      world.painTotal += rate * h;
      if (rate > A.painRate) A.painRate = rate;
      if (drum) A.drum = true;
      addRed(world, tip.x, tip.y, Math.min(2, red) * TUNE.redRate * h);
    }
  }

  // ------------------------------------------------------------------ 带走 / 掉落
  function carriedStep(world, h, speed) {
    var tip = world.tip, rt = Math.hypot(tip.x - C, tip.y - C);
    for (var pi = 0; pi < world.pieces.length; pi++) {
      var p = world.pieces[pi];
      if (p.state === 'carried') {
        var ax = (tip.x - p._cpx) * TUNE.carrySpring - p._cvx * TUNE.carryDamp;
        var ay = (tip.y - p._cpy) * TUNE.carrySpring - p._cvy * TUNE.carryDamp;
        p._cvx += ax * h; p._cvy += ay * h;
        p._cpx += p._cvx * h; p._cpy += p._cvy * h;
        // 摆动：勺子横着走，挂着的耳屎往后甩
        var hl = Math.sqrt(p._hx * p._hx + p._hy * p._hy) + 20;
        var cr = (p._cvx * p._hy - p._cvy * p._hx) / hl;
        var target = clamp(cr * TUNE.swing * 0.01, -0.45, 0.45) +
          TUNE.wobble * Math.sin(world.time * 9 + p._phase) * Math.min(1, speed / 200);
        p._av += ((target - p.angle) * 160 - p._av * 14) * h;
        p.angle += p._av * h;
        p.ox = p._ox0 + p._cpx - p._ax; p.oy = p._oy0 + p._cpy - p._ay;
        p.px = p._cpx; p.py = p._cpy; p._moved = true;
        if (rt > CONST.EXIT_R && world.carryId === p.id) removePiece(world, p);
      } else if (p.state === 'falling') {
        p._cpx += p._cvx * h; p._cpy += p._cvy * h;
        var damp = Math.max(0, 1 - 6 * h);
        p._cvx *= damp; p._cvy *= damp;
        p.angle *= Math.max(0, 1 - 10 * h);
        p.ox = p._ox0 + p._cpx - p._ax; p.oy = p._oy0 + p._cpy - p._ay;
        p.px = p._cpx; p.py = p._cpy; p._moved = true;
        p._fallT -= h;
        if (p._fallT <= 0) land(world, p);
      }
    }
  }

  // ------------------------------------------------------------------ 每帧显示更新
  // 剥离中的舌头：绕铰线翻过来，朝勺尖方向铺开（透视缩短），长度不超过 材料长度×stretch。
  //   每格：s = 到前沿的材料距离（取 到铰线的直线距离 与 到最近前沿的距离 的较小者，侧边自然跟着），
  //   目标位置 = 原位 + n·s + u·E·g(s/Lg)。n = 抓点→铰线，u = 铰线→勺尖，E = 舌头投影长度，
  //   g 在前沿附近压缩（卷起的鼓包），在抓点附近间距 ≤ stretch。
  function displayFlap(world, p, dt) {
    if (p._frontDirty) rebuildFront(p);
    if (p._dfDirty || !p._dfValid) computeDf(p);
    var P = p._P, tip = world.tip, n = p.gw * p.gh, gw = p.gw, c = p.cell, st = P.stretch || 1;
    var al = Math.min(1, dt * TUNE.flapFollow), gx = p._gx, gy = p._gy, sd = p._sd, isF = p._isFront, lift = p.lift, ch = 0;
    var nx = p._nx, ny = p._ny, Lg = p._Lg, Hx = gx + nx * Lg, Hy = gy + ny * Lg;   // 抓点在铰线上的垂足
    var vx = tip.x - Hx, vy = tip.y - Hy, Dg = Math.sqrt(vx * vx + vy * vy);
    var ux = nx, uy = ny;
    if (Dg > 1e-3) { var wb = smoothstep(2, 12, Dg); ux = nx * (1 - wb) + vx / Dg * wb; uy = ny * (1 - wb) + vy / Dg * wb; }
    var a2 = Math.min(1, dt * 14);
    ux = p._ux + (ux - p._ux) * a2; uy = p._uy + (uy - p._uy) * a2;
    var ull = Math.sqrt(ux * ux + uy * uy);
    if (ull > 1e-3) { ux /= ull; uy /= ull; } else { ux = nx; uy = ny; }
    p._ux = ux; p._uy = uy;
    var E = Math.max(Dg, (P.phiMin || 0.35) * Lg); if (E > st * Lg) E = st * Lg;
    var kap = clamp(st * Lg / E - 1, 0, 0.6), EL = E;
    // 先按 n 翻折（A），再整体绕抓点垂足 H 转到勺尖方向（B）；靠近前沿用 A（还连着墙），靠近抓点用 B
    twist(nx, ny, ux, uy, _tw);
    var rc = _tw[0], rs = _tw[1];
    var bulgeCap = (st - 1) * 4 * c + 1;
    for (var k = 0; k < n; k++) {
      if (!p.mask[k]) continue;
      var i = k % gw, j = (k - i) / gw, tx = 0, ty = 0;
      var rx = p.ox + (i + 0.5) * c, ry = p.oy + (j + 0.5) * c;
      if (p.hooked[k]) {
        // 前沿基本是直线时按铰线算（刚性翻折，不拉伸）；真正的前沿明显更近时（侧边/弯曲处）才按实际距离，免得和墙上脱节
        var sc = sd[k], sl = Lg - ((rx - gx) * nx + (ry - gy) * ny), sv = sc < sl ? sc : sl;
        if (sv < 0) sv = 0;
        var x = sv / Lg, g = x <= 1 ? x + kap * (x * x - x) : 1 + 0.4 * (x - 1);
        var ax = rx + nx * (sv + EL * g), ay = ry + ny * (sv + EL * g);
        var qx = ax - Hx, qy = ay - Hy, bx = Hx + qx * rc - qy * rs, by = Hy + qx * rs + qy * rc;
        var wb2 = smoothstep(0.1, 1, x);
        tx = ax + (bx - ax) * wb2 - rx; ty = ay + (by - ay) * wb2 - ry;
        // 翘起程度在前沿附近 3~4 格内渐变到 1
        var nl = 0.55 + 0.45 * smoothstep(0.5 * c, 3.5 * c, sc);
        if (lift[k] !== nl) { lift[k] = nl; ch += 0.1; }
      } else if (isF[k] && lift[k] > 0.02) {
        // 还粘着的前沿被拉得往勺尖方向微微鼓起（软耳屎多一点）
        var sg = 0.06 * lift[k] * st;
        tx = (tip.x - rx) * sg; ty = (tip.y - ry) * sg;
        var tl = Math.sqrt(tx * tx + ty * ty);
        if (tl > bulgeCap * lift[k]) { tx *= bulgeCap * lift[k] / tl; ty *= bulgeCap * lift[k] / tl; }
      }
      var ndx = p.dx[k] + (tx - p.dx[k]) * al, ndy = p.dy[k] + (ty - p.dy[k]) * al;
      ch += Math.abs(ndx - p.dx[k]) + Math.abs(ndy - p.dy[k]);
      p.dx[k] = ndx; p.dy[k] = ndy;
    }
    if (ch > 0.01) p._dirty = true;
  }

  // mode: 0 = 回到原形（dx→0），1 = 挂在勺上的形状（dx→_tx/_ty）
  function displayRelax(p, dt, mode) {
    var n = p.gw * p.gh, al = Math.min(1, dt * (mode ? 6 : 8)), mx = 0;
    var T = mode && p._tx ? p._tx : null, TY = T ? p._ty : null;
    for (var k = 0; k < n; k++) {
      if (!p.mask[k]) continue;
      var tx = T ? T[k] : 0, ty = T ? TY[k] : 0;
      var ex = tx - p.dx[k], ey = ty - p.dy[k];
      p.dx[k] += ex * al; p.dy[k] += ey * al;
      var e = Math.abs(ex) + Math.abs(ey); if (e > mx) mx = e;
    }
    if (mx > 0.02) p._dirty = true;
    else return true;   // 已收敛
    return false;
  }

  // ------------------------------------------------------------------ step
  function step(world, input, dt) {
    dt = +dt || 0;
    if (dt <= 0) return;
    if (dt > TUNE.maxDt) dt = TUNE.maxDt;
    var tip = world.tip, A = world._acc;
    A.pry = 0; A.peel = 0; A.crack = 0; A.onWax = false; A.painRate = 0; A.drum = false;
    var ix = +input.x, iy = +input.y;
    if (!(ix === ix)) ix = tip.x; if (!(iy === iy)) iy = tip.y;
    var rr = Math.hypot(ix - C, iy - C);
    if (rr > TIP_MAX_R) { ix = C + (ix - C) * TIP_MAX_R / rr; iy = C + (iy - C) * TIP_MAX_R / rr; }
    var down = !!input.down;
    var x0 = tip.x, y0 = tip.y;
    var vx = (ix - x0) / dt, vy = (iy - y0) / dt, speed = Math.sqrt(vx * vx + vy * vy);
    tip.vx = vx; tip.vy = vy;
    if (tip.down && !down) release(world);
    tip.down = down;

    var ns = Math.max(1, Math.ceil(dt / TUNE.substep - 1e-6)), h = dt / ns;
    for (var s = 0; s < ns; s++) {
      var f = (s + 1) / ns;
      tip.x = x0 + (ix - x0) * f; tip.y = y0 + (iy - y0) * f;
      world.time += h;
      var onWax = false;
      if (down) {
        onWax = contact(world, h, vx, vy, speed);
        if (world.flapId != null && world.carryId == null) flapStep(world, h, vx, vy);
      }
      if (onWax) A.onWax = true;
      painStep(world, h, speed, down, onWax);
      carriedStep(world, h, speed);
    }

    // 舌头张力占撕裂强度的比例 0..1（给渲染/音效做"快断了"的提示）
    var fp = world.flapId != null ? byId(world, world.flapId) : null;
    world.strain = fp ? clamp(Math.max(fp._S / fp._P.tear, fp._geoEx / fp._P.geoTear) / TUNE.tearMul, 0, 1) : 0;

    // ---- 事件 ----
    var t = world.time;
    if (down && speed > 2) emit(world, { t: 'scrape', x: tip.x, y: tip.y, speed: speed, onWax: A.onWax });
    if (A.pry > 0.003) emit(world, { t: 'pry', x: tip.x, y: tip.y, amount: Math.min(1, A.pry) });
    if (A.peel > 0.001) emit(world, { t: 'peel', x: A.fx, y: A.fy, rate: A.peel / dt });
    world._crackAcc += A.crack;
    if (world._crackAcc > 0.5 && t - world._lastCrack > 0.07) {
      emit(world, { t: 'crack', x: tip.x, y: tip.y, size: clamp(world._crackAcc / 5, 0.08, 1) });
      world._crackAcc = 0; world._lastCrack = t;
    }
    world._debAcc += A.debris; A.debris = 0;
    if (world._debAcc >= 1) {
      var nd = Math.floor(world._debAcc); world._debAcc -= nd;
      emit(world, { t: 'debris', x: tip.x, y: tip.y, n: nd, type: nearestType(world, tip.x, tip.y) || 'flaky' });
    }
    if (A.painRate > 0 && t - world._lastPain >= TUNE.painEventInterval) {
      emit(world, { t: 'pain', x: tip.x, y: tip.y, amount: clamp(A.painRate / 3, 0.05, 1), drum: A.drum, level: world.pain });
      world._lastPain = t;
    }

    // ---- 显示更新（dx/dy）----
    for (var pi = 0; pi < world.pieces.length; pi++) {
      var p = world.pieces[pi];
      if (p.state === 'wall') {
        if (p._flap && world.flapId === p.id) displayFlap(world, p, dt);
        else if (p._relax) { if (displayRelax(p, dt, 0)) p._relax = false; }
      } else if (p.state === 'carried') {
        if (!p._settled && displayRelax(p, dt, 1)) p._settled = true;
      } else if (p.state === 'falling') {
        displayRelax(p, dt, 0);
      }
      if (p._dirty) { p.shapeVersion++; p.version++; }
      else if (p._moved) p.version++;
      p._dirty = false; p._moved = false;
    }

    // 皮肤发红慢慢消退
    if (world._redMax > 0) {
      var dec = TUNE.redFade * dt, sr = world.skinRed, mx = 0;
      for (var k = 0; k < 4096; k++) {
        var v = sr[k];
        if (v > 0) { v -= dec; if (v < 0) v = 0; sr[k] = v; if (v > mx) mx = v; }
      }
      world._redMax = mx;
    }
  }

  function nearestType(world, x, y) {
    var best = null, bd = 1e9;
    for (var i = 0; i < world.pieces.length; i++) {
      var p = world.pieces[i];
      if (p.state !== 'wall') continue;
      var d = Math.hypot(p.px - x, p.py - y);
      if (d < bd) { bd = d; best = p.type; }
    }
    return best;
  }

  // 便利函数：格子 k 的世界坐标（含变换），写入 out={x,y}
  function cellWorld(p, k, out) {
    out = out || {};
    var i = k % p.gw, j = (k - i) / p.gw;
    var x = p.ox + (i + 0.5) * p.cell + p.dx[k], y = p.oy + (j + 0.5) * p.cell + p.dy[k];
    if (p.angle) {
      var ca = Math.cos(p.angle), sa = Math.sin(p.angle), rx = x - p.px, ry = y - p.py;
      x = p.px + rx * ca - ry * sa; y = p.py + rx * sa + ry * ca;
    }
    out.x = x; out.y = y;
    return out;
  }

  return {
    CONST: CONST, TUNE: TUNE, TYPES: TYPES,
    makePiece: makePiece, createWorld: createWorld, step: step,
    remainingFraction: remainingFraction, randomLevel: randomLevel,
    cellWorld: cellWorld, byId: byId, rng: mulberry32
  };
})();
if (typeof module !== 'undefined') module.exports = WaxPhysics;
