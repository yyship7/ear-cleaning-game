/* render.js — 可视耳勺内窥镜画面渲染（Canvas2D，无外部库）
 * 全局：Renderer
 *   Renderer.init(canvas, opts)   opts.createCanvas(w,h) 可选（node 测试用）；opts.cssSize/opts.dpr 可选
 *   Renderer.resize(cssSize, dpr)
 *   Renderer.setLevel(world, seed)
 *   Renderer.draw(world, tip, t)
 *   Renderer.handleEvents(events)
 *   Renderer.snapshot()
 */
var Renderer = (function () {
  'use strict';

  var CX = 500, CY = 500, VIEW_R = 480;
  var LED_X = 500, LED_Y = 900;      // 光源（勺子/镜头旁的 LED）在画面上的投影位置
  var STEM_X = 500, STEM_Y = 1150;
  var BG_MAX = 640;                  // 背景像素图案最高分辨率（性能）   // 勺杆从视野下方这个点伸进来
  var CUP_L = 22.5, CUP_W = 14.5;  // 勺头半长 / 半宽（世界单位）：45 × 29
  var TWO_PI = Math.PI * 2;

  var canvas = null, ctx = null, mk = null;
  var S = 0, k = 1, cssSize = 0, dprUsed = 1;
  var world = null, levelSeed = 1;
  var bgCanvas = null, shadeCanvas = null, vignCanvas = null, grainCanvas = null, grainPattern = null;
  var redCanvas = null, redCtx = null, redImg = null, redSum = -1, redAny = false;
  var cache = {};                      // piece id -> cache entry
  var particles = [];
  var sprites = {};
  var PT = null;                        // 共享噪声格（耳屎微纹理）
  var painPulse = 0, painDrum = 0, lastT = null, frameNo = 0;

  // ---------------------------------------------------------------- 工具
  function rng32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash2(x, y, s) {
    var h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function lattice(rnd) {
    var t = new Float32Array(65536);
    for (var i = 0; i < 65536; i++) t[i] = rnd();
    return t;
  }
  // 值噪声，u 方向周期 pm+1（2 的幂），v 方向周期 256
  function vn(tab, u, v, pm) {
    var iu = Math.floor(u), iv = Math.floor(v);
    var fu = u - iu, fv = v - iv;
    fu = fu * fu * (3 - 2 * fu); fv = fv * fv * (3 - 2 * fv);
    var i0 = iu & pm, i1 = (iu + 1) & pm, j0 = (iv & 255) << 8, j1 = ((iv + 1) & 255) << 8;
    var a = tab[j0 + i0], b = tab[j0 + i1], c = tab[j1 + i0], d = tab[j1 + i1];
    return a + (b - a) * fu + (c - a) * fv + (a - b - c + d) * fu * fv;
  }
  // 梯度噪声（Perlin），u 方向周期 pm+1，返回约 0..1。tab 带 .gx/.gy 梯度表
  function gradTab(tab) {
    var gx = new Float32Array(65536), gy = new Float32Array(65536);
    for (var i = 0; i < 65536; i++) { gx[i] = Math.cos(tab[i] * 6.2832); gy[i] = Math.sin(tab[i] * 6.2832); }
    tab.gx = gx; tab.gy = gy;
    return tab;
  }
  function pn(tab, u, v, pm) {
    var iu = Math.floor(u), iv = Math.floor(v);
    var fu = u - iu, fv = v - iv;
    var su = fu * fu * fu * (fu * (fu * 6 - 15) + 10), sv = fv * fv * fv * (fv * (fv * 6 - 15) + 10);
    var i0 = iu & pm, i1 = (iu + 1) & pm, j0 = (iv & 255) << 8, j1 = ((iv + 1) & 255) << 8;
    var GX = tab.gx, GY = tab.gy;
    var a = j0 + i0, b = j0 + i1, c = j1 + i0, d = j1 + i1;
    var n00 = GX[a] * fu + GY[a] * fv;
    var n10 = GX[b] * (fu - 1) + GY[b] * fv;
    var n01 = GX[c] * fu + GY[c] * (fv - 1);
    var n11 = GX[d] * (fu - 1) + GY[d] * (fv - 1);
    var nx0 = n00 + (n10 - n00) * su, nx1 = n01 + (n11 - n01) * su;
    return 0.5 + 0.75 * (nx0 + (nx1 - nx0) * sv);
  }
  function ss(a, b, x) {
    var t = (x - a) / (b - a);
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    return t * t * (3 - 2 * t);
  }
  function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }
  function defaultCreate(w, h) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  function newCanvas(w, h) {
    var c = mk(Math.max(1, w | 0), Math.max(1, h | 0));
    if (c.width !== (Math.max(1, w | 0))) { c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); }
    return c;
  }

  // ---------------------------------------------------------------- 耳屎配色
  // 每种 3 个色标（tone 0→1），以及材质参数
  var TYPES = {
    // pal: tone 0→1 三色标；thin: 薄处透光色；under: 翘起时露出的底面色
    // edge/inner: 边缘/整体不透明度；hs: 厚度→高度；G: 法线强度；gloss/shin: 高光；film: 厚度影响透明度
    dry:   { pal: [[228, 172, 98], [206, 146, 74], [172, 112, 56]], edge: 0.62, inner: 1.0,  hs: 0.8, G: 2.2, gloss: 0.08, shin: 10, sheen: 0.025, vs: 3.6, thin: [230, 200, 148], under: [222, 196, 152], film: 0.15, gain: 1.1 },
    flaky: { pal: [[238, 224, 186], [222, 202, 158], [196, 174, 134]], edge: 0.45, inner: 0.94, hs: 0.45, G: 2.0, gloss: 0.12, shin: 14, sheen: 0.03, vs: 4.2, thin: [242, 236, 222], under: [236, 230, 216], film: 0.3, gain: 1.04 },
    soft:  { pal: [[190, 122, 60], [150, 90, 42], [106, 62, 32]], edge: 0.8, inner: 1.0,  hs: 1.0, G: 1.7, gloss: 0.85, shin: 70, sheen: 0.06, vs: 3.0, thin: [212, 152, 90], under: [180, 126, 74], film: 0.1, gain: 1.1 },
    crust: { pal: [[134, 94, 60], [104, 70, 44], [74, 50, 32]], edge: 0.7, inner: 1.0,  hs: 0.9, G: 2.2, gloss: 0.16, shin: 18, sheen: 0.03, vs: 3.4, thin: [150, 112, 78], under: [140, 108, 80], film: 0.05, gain: 1.0 },
    sheet: { pal: [[240, 200, 112], [228, 174, 80], [206, 146, 60]], edge: 0.34, inner: 0.9, hs: 0.42, G: 2.2, gloss: 0.5, shin: 40, sheen: 0.04, vs: 3.0, thin: [246, 212, 136], under: [238, 214, 160], film: 0.34, gain: 1.16 }
  };
  function typeOf(t) { return TYPES[t] || TYPES.dry; }
  function palColor(pal, t, out) {
    if (t < 0) t = 0; else if (t > 1) t = 1;
    var a, b, f;
    if (t < 0.5) { a = pal[0]; b = pal[1]; f = t * 2; } else { a = pal[1]; b = pal[2]; f = (t - 0.5) * 2; }
    out[0] = a[0] + (b[0] - a[0]) * f; out[1] = a[1] + (b[1] - a[1]) * f; out[2] = a[2] + (b[2] - a[2]) * f;
  }

  // ---------------------------------------------------------------- 初始化 / 尺寸
  function init(cv, opts) {
    opts = opts || {};
    canvas = cv;
    mk = opts.createCanvas || defaultCreate;
    ctx = canvas.getContext('2d');
    PT = lattice(rng32(424242));
    if (opts.cssSize) resize(opts.cssSize, opts.dpr || 1);
    else resize(canvas.width || 400, 1, true);
  }

  function resize(css, dpr, keepStyle) {
    dpr = Math.min(2, Math.max(1, dpr || 1));
    cssSize = css; dprUsed = dpr;
    var ns = Math.max(64, Math.round(css * dpr));
    S = ns; k = S / 1000;
    canvas.width = S; canvas.height = S;
    if (!keepStyle && canvas.style) { canvas.style.width = css + 'px'; canvas.style.height = css + 'px'; }
    genShade();
    genVignette();
    genGrain();
    genSprites();
    if (!redCanvas) {
      redCanvas = newCanvas(64, 64); redCtx = redCanvas.getContext('2d');
      redImg = redCtx.createImageData(64, 64);
    }
    cache = {};
    if (world) genBackground(levelSeed);
  }

  function setLevel(w, seed) {
    world = w;
    levelSeed = (seed == null ? 1 : seed) | 0;
    cache = {};
    particles.length = 0;
    painPulse = 0; redSum = -1;
    genBackground(levelSeed);
  }

  // ---------------------------------------------------------------- 背景：耳道壁 + 鼓膜（setLevel 时生成一次）
  function genBackground(seed) {
    // 皮肤像素图案按 ≤ BG_MAX 的分辨率算（耗时大头），再平滑放大；汗毛/皮屑按全分辨率画
    var W = Math.min(S, BG_MAX), kb = W / 1000;
    var rnd = rng32(seed * 7919 + 13);
    var T1 = gradTab(lattice(rnd)), T2 = gradTab(lattice(rnd));
    var pixC = newCanvas(W, W);
    var pc = pixC.getContext('2d');
    var img = pc.createImageData(W, W), d = img.data;
    var Hm = new Float32Array(W * W), Wet = new Float32Array(W * W), Hs = new Float32Array(W * W), Gl = new Float32Array(W * W);
    var PU = 32, lnS = PU / TWO_PI, invK = 1 / kb;
    var poreSeed = seed * 31 + 7;
    // 鼓膜参数（右耳：锤骨柄指向 1 点钟，光锥指向 5 点钟）
    var ux = 6 + (rnd() - 0.5) * 8, uy = 8 + (rnd() - 0.5) * 8;
    var mA = -Math.PI / 3 + (rnd() - 0.5) * 0.25, cA = Math.PI / 3 + (rnd() - 0.5) * 0.25;
    var mX = Math.cos(mA), mY = Math.sin(mA);
    var ML = 84;
    var lpx = ux + mX * ML, lpy = uy + mY * ML;
    var R2MAX = 490 * 490;

    for (var y = 0; y < W; y++) {
      var wy = (y + 0.5) * invK - CY;
      for (var x = 0; x < W; x++) {
        var i = y * W + x, o = i * 4;
        var wx = (x + 0.5) * invK - CX;
        var r2 = wx * wx + wy * wy;
        if (r2 > R2MAX) { d[o] = d[o + 1] = d[o + 2] = 0; d[o + 3] = 255; continue; }
        var r = Math.sqrt(r2);
        var R = 0, G = 0, B = 0, h = 0, wet = 0;
        var wm = ss(110, 162, r);
        if (wm > 0) {
          var rr = r < 100 ? 100 : r;
          var U = (Math.atan2(wy, wx) / TWO_PI + 0.5) * PU;
          if (U >= PU) U -= PU;
          var rn = rr / 480;
          var V = Math.log(rr) * lnS + 1.2 * rn * rn * rn * rn;   // 轻微鱼眼：边缘纹理压缩
          var unitPx = rr / lnS * kb;                              // 一个纹理单位多少像素
          var big = pn(T1, U * 0.5, V * 0.5, 15);
          var big2 = pn(T1, U, V + 60, 31);
          var colN = vn(T2, U * 0.5, V * 0.5 + 40, 15);
          var mid = pn(T1, U * 2, V * 2 + 80, 63);
          var fine = pn(T2, U * 8, V * 8 + 120, 255);
          var fFine = ss(2, 5, unitPx / 8);
          var fMid = ss(1.5, 4, unitPx / 2);
          // 环形褶皱（沿耳道一圈一圈，软）
          var warp = pn(T2, U, V + 10, 31);
          var fold = 0.5 + 0.5 * Math.sin((V * 0.9 + warp * 1.6) * TWO_PI);
          fold = fold * fold;
          fold *= ss(0.3, 0.75, vn(T1, U * 2, V * 2 + 200, 63));
          var fFold = ss(1.5, 4, unitPx / 1.5);
          // 毛孔（只是颜色上很淡的小点）
          var pu = U * 12, pv = V * 12;
          var pix = Math.floor(pu), piy = Math.floor(pv);
          var pore = 0;
          var pm = pix % 384;
          if (hash2(pm, piy, poreSeed) < 0.14) {
            var jx = 0.3 + 0.4 * hash2(pm, piy, poreSeed + 1), jy = 0.3 + 0.4 * hash2(pm, piy, poreSeed + 2);
            var ddx = pu - pix - jx, ddy = pv - piy - jy;
            pore = Math.exp(-(ddx * ddx + ddy * ddy) / 0.03) * ss(4, 9, unitPx / 12);
          }
          h = 0.9 * big + 0.4 * big2 + 0.12 * mid * fMid + 0.018 * fine * fFine + 0.07 * fold * fFold;
          Hs[i] = 0.9 * big + 0.4 * big2 + 0.05 * fold * fFold + 0.03 * mid * fMid;   // 高光用的平滑表面
          // 底色：健康的浅暖肤色（米桃色），深处只是更暗、略暖，不发红
          R = 247 - 6 * colN; G = 192 - 12 * colN; B = 160 - 12 * colN;
          var deep = 1 - ss(150, 330, r);
          R -= 18 * deep; G -= 34 * deep; B -= 36 * deep;
          // 血色深浅的斑驳变化（很淡）
          var blush = pn(T2, U * 0.7, V * 0.7 + 500, 31);
          var bl = ss(0.45, 0.85, blush), pale = 1 - ss(0.1, 0.35, blush);
          R *= 1 + 0.01 * bl; G *= 1 - 0.05 * bl + 0.02 * pale; B *= 1 - 0.04 * bl + 0.02 * pale;
          var fv = 1 + (fine - 0.5) * 0.07 * fFine + (mid - 0.5) * 0.08;
          R *= fv; G *= fv; B *= fv;
          R *= 1 - 0.07 * pore; G *= 1 - 0.10 * pore; B *= 1 - 0.10 * pore;
          var fl = fold * fFold; R += 5 * fl; G += 6 * fl; B += 6 * fl;
          // 湿润程度：大块变化（有的地方油亮、有的地方哑）
          wet = 0.12 + 0.88 * ss(0.32, 0.78, pn(T2, U * 1.1, V * 1.1 + 300, 31)) * (0.7 + 0.3 * ss(0.3, 0.7, pn(T1, U * 3, V * 3 + 340, 127)));
          // 稀疏的小亮点（湿面上的点状反光）
          var gu = U * 5, gv = V * 5, gix = Math.floor(gu), giy = Math.floor(gv), gm = gix % 160;
          if (hash2(gm, giy, poreSeed + 9) < 0.035) {
            var gjx = 0.25 + 0.5 * hash2(gm, giy, poreSeed + 10), gjy = 0.25 + 0.5 * hash2(gm, giy, poreSeed + 11);
            var gdx = gu - gix - gjx, gdy = gv - giy - gjy;
            Gl[i] = Math.exp(-(gdx * gdx + gdy * gdy) / 0.012) * ss(2, 6, unitPx / 5);
          }
        }
        if (wm < 1) {
          // ---- 鼓膜：浅漏斗形、半透明珍珠灰，放射状纤维，光锥，淡淡的锤骨柄，边缘偏粉
          var q = r / 122;
          var px = wx - ux, py = wy - uy;
          var du = Math.sqrt(px * px + py * py);
          var t2 = ss(0.1, 1.0, q);
          var DR = 172 + 22 * t2, DG = 166 - 12 * t2 * t2, DB = 164 - 20 * t2 * t2;
          var dn = vn(T1, wx * 0.03 + 128, wy * 0.03 + 128, 255);
          var dv = (dn - 0.5) * 10;
          DR += dv; DG += dv; DB += dv;
          // 放射状纤维（绕脐部）
          var th2 = Math.atan2(py, px);
          var fu = (th2 / TWO_PI + 0.5) * 64;
          var fib = (vn(T2, fu, du * 0.03 + 300, 63) - 0.5) * 2 * ss(30, 75, du) * (1 - ss(95, 118, du));
          var fib2 = (vn(T1, fu * 0.5, du * 0.03 + 310, 31) - 0.5) * 2 * ss(20, 60, du);
          DR += 3.5 * fib + 4 * fib2; DG += 3.5 * fib + 4 * fib2; DB += 4 * fib + 3 * fib2;
          // 漏斗深度：朝光锥方向的一半更亮、对面更暗；脐部最深
          var cdx = Math.cos(cA), cdy = Math.sin(cA);
          var dirL = du > 0.5 ? (px * cdx + py * cdy) / du : 0;
          var cone = 1 + 0.22 * dirL * ss(8, 80, du) - 0.12 * Math.exp(-(du * du) / 200);
          // 靠鼓环处被耳道壁挡住一点光
          cone *= 1 - 0.22 * ss(0.78, 1.0, q);
          DR *= cone; DG *= cone; DB *= cone;
          // 锤骨柄（很淡的乳白黄）
          var tm = (px * mX + py * mY) / ML;
          var perp = Math.abs(-px * mY + py * mX);
          var mal = 0;
          if (tm > -0.1 && tm < 1.15) {
            var wd = 6 + 4 * (1 - tm);
            mal = Math.exp(-(perp * perp) / (wd * wd)) * ss(-0.1, 0.1, tm) * (1 - ss(0.95, 1.1, tm));
          }
          var lpd = (wx - lpx) * (wx - lpx) + (wy - lpy) * (wy - lpy);
          mal = Math.max(mal, 0.8 * Math.exp(-lpd / 50));
          DR += (234 - DR) * 0.26 * mal; DG += (214 - DG) * 0.26 * mal; DB += (180 - DB) * 0.26 * mal;
          if (tm > 0 && tm < 1.05) {
            var vs = Math.exp(-((perp - 7) * (perp - 7)) / 4) * 0.12 * (1 - ss(0.8, 1.05, tm));
            DR += (200 - DR) * vs; DG += (140 - DG) * vs; DB += (136 - DB) * vs;
          }
          // 光锥：从脐部向前下方的亮三角
          var ang = th2 - cA;
          while (ang > Math.PI) ang -= TWO_PI;
          while (ang < -Math.PI) ang += TWO_PI;
          var aa = Math.abs(ang);
          var wedge = (1 - ss(0.06, 0.4, aa)) * ss(5, 30, du) * (1 - ss(60, 110, du)) * (0.6 + 0.4 * ss(10, 50, du));
          DR += (250 - DR) * 0.5 * wedge; DG += (246 - DG) * 0.5 * wedge; DB += (236 - DB) * 0.48 * wedge;
          // 珍珠光泽：一圈柔和的亮晕
          var pg = 1 + 0.05 * (-wy / 120) + 0.06 * Math.exp(-((q - 0.5) * (q - 0.5)) / 0.04);
          DR *= pg; DG *= pg; DB *= pg;
          // 鼓环：偏粉的一圈
          var ann = Math.exp(-((q - 0.98) * (q - 0.98)) / 0.004);
          DR += (214 - DR) * 0.5 * ann; DG += (162 - DG) * 0.5 * ann; DB += (156 - DB) * 0.5 * ann;
          var dh = q * 0.3 - 0.04 * Math.exp(-(du * du) / 300) + 0.05 * ann;
          R = DR + (R - DR) * wm; G = DG + (G - DG) * wm; B = DB + (B - DB) * wm;
          h = dh + (h - dh) * wm; Hs[i] = dh + (Hs[i] - dh) * wm; wet = wet * wm; Gl[i] *= wm;
        }
        d[o] = R; d[o + 1] = G; d[o + 2] = B; d[o + 3] = 255;
        Hm[i] = h; Wet[i] = wet;
      }
    }

    // ---- 第二遍：法线 + LED 漫反射 + 湿润高光
    var Gs = 10;
    for (y = 1; y < W - 1; y++) {
      var wy2 = (y + 0.5) * invK;
      for (x = 1; x < W - 1; x++) {
        i = y * W + x;
        var wx2 = (x + 0.5) * invK;
        var ex = wx2 - CX, ey = wy2 - CY;
        if (ex * ex + ey * ey > R2MAX) continue;
        o = i * 4;
        var gx = (Hm[i + 1] - Hm[i - 1]) * 0.5 * kb, gy = (Hm[i + W] - Hm[i - W]) * 0.5 * kb;
        var nx = -gx * Gs, ny = -gy * Gs, nz = 1;
        var inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
        nx *= inv; ny *= inv; nz *= inv;
        var lx = LED_X - wx2, ly = LED_Y - wy2, lz = 520;
        var li = 1 / Math.sqrt(lx * lx + ly * ly + lz * lz);
        lx *= li; ly *= li; lz *= li;
        var ndl = nx * lx + ny * ly + nz * lz;
        var shade = 1 + 1.5 * (ndl - lz);
        if (shade < 0.45) shade = 0.45;
        var hx = lx, hy = ly, hz = lz + 1;
        var hi = 1 / Math.sqrt(hx * hx + hy * hy + hz * hz);
        // 湿润高光：用平滑表面的法线 → 大片柔和的油亮，而不是碎斑
        var sgx = (Hs[i + 1] - Hs[i - 1]) * 0.5 * kb, sgy = (Hs[i + W] - Hs[i - W]) * 0.5 * kb;
        var snx = -sgx * Gs, sny = -sgy * Gs;
        var sinv = 1 / Math.sqrt(snx * snx + sny * sny + 1);
        var ndh = (snx * hx + sny * hy + hz) * hi * sinv;
        var sp = 0, wt = Wet[i];
        if (ndh > 0.6) {
          var p2 = ndh * ndh, p4 = p2 * p2, p8 = p4 * p4, p16 = p8 * p8, p32 = p16 * p16;
          sp = (0.022 * p8 + 0.11 * p32) * wt;
          var gl = Gl[i];
          if (gl > 0.02 && ndh > 0.9) sp += 0.55 * gl * p32 * (0.3 + 0.7 * wt);   // 少量锐利小亮点
        }
        // 次表面：暗处偏红
        var sR = shade < 1 ? Math.pow(shade, 0.8) : shade, sG = shade < 1 ? Math.pow(shade, 1.06) : shade, sB = shade < 1 ? Math.pow(shade, 1.2) : shade;
        d[o] = clamp255(d[o] * sR + 255 * sp);
        d[o + 1] = clamp255(d[o + 1] * sG + 242 * sp);
        d[o + 2] = clamp255(d[o + 2] * sB + 225 * sp);
      }
    }
    pc.putImageData(img, 0, 0);
    bgCanvas = newCanvas(S, S);
    var b = bgCanvas.getContext('2d');
    b.imageSmoothingEnabled = true;
    b.drawImage(pixC, 0, 0, S, S);

    // ---- 汗毛、皮屑（画在背景上）
    b.setTransform(k, 0, 0, k, 0, 0);
    var nHair = 34;
    if (world) {
      if (typeof world.hairs === 'number') nHair = world.hairs;
      else if (world.levelDef && typeof world.levelDef.hairs === 'number') nHair = world.levelDef.hairs;
      else if (world.def && typeof world.def.hairs === 'number') nHair = world.def.hairs;
    }
    drawFlecks(b, rnd, 16 + Math.floor(rnd() * 10));
    drawHairs(b, rnd, nHair);
    // 烘进景深/LED 衰减和暖光热点
    b.globalCompositeOperation = 'multiply';
    b.drawImage(shadeCanvas, 0, 0, 1000, 1000);
    b.globalCompositeOperation = 'lighter';
    var lg = b.createRadialGradient(500, 790, 0, 500, 790, 330);
    lg.addColorStop(0, 'rgba(255,214,170,0.17)');
    lg.addColorStop(0.45, 'rgba(255,190,150,0.07)');
    lg.addColorStop(1, 'rgba(255,180,140,0)');
    b.fillStyle = lg;
    b.fillRect(170, 460, 660, 660);
    b.globalCompositeOperation = 'source-over';
    b.setTransform(1, 0, 0, 1, 0, 0);
    // 圆外纯黑
    b.globalCompositeOperation = 'destination-over';
    b.fillStyle = '#000'; b.fillRect(0, 0, W, W);
    b.globalCompositeOperation = 'source-over';
  }

  // 耳道汗毛：细、浅棕/金色、半透明、略弯，根部粗，一部分迎光有细亮线
  function drawHairs(b, rnd, n) {
    b.lineCap = 'round';
    for (var h = 0; h < n; h++) {
      var r0 = 215 + 265 * Math.sqrt(rnd());
      var th = rnd() * TWO_PI;
      var s = r0 / 480;
      var blurry = r0 > 410 && rnd() < 0.45;
      var outward = rnd() < 0.75;
      var dirA = th + (rnd() - 0.5) * 0.7 + (outward ? 0 : Math.PI);
      var len = (40 + 80 * rnd()) * s * (blurry ? 1.6 : 1);
      var x0 = CX + Math.cos(th) * r0, y0 = CY + Math.sin(th) * r0;
      var x2 = x0 + Math.cos(dirA) * len, y2 = y0 + Math.sin(dirA) * len;
      var bend = (rnd() - 0.5) * len * 0.4;
      var x1 = (x0 + x2) / 2 - Math.sin(dirA) * bend, y1 = (y0 + y2) / 2 + Math.cos(dirA) * bend;
      var w = (blurry ? 5 + 4 * rnd() : 1.3 + 0.8 * rnd()) * s + 0.35;
      var tone = rnd();
      // 金 → 浅棕；只有少数偏深
      var dark = tone < 0.15 ? 0.6 : tone * 0.35;
      var cr = Math.round(214 - 80 * dark), cg = Math.round(172 - 74 * dark), cb = Math.round(122 - 56 * dark);
      if (blurry) {
        for (var p = 0; p < 3; p++) {
          b.strokeStyle = 'rgba(' + Math.min(255, cr + 30) + ',' + Math.min(255, cg + 30) + ',' + Math.min(255, cb + 30) + ',0.05)';
          b.lineWidth = w * (1 + p * 0.55);
          b.beginPath(); b.moveTo(x0, y0); b.quadraticCurveTo(x1, y1, x2, y2); b.stroke();
        }
        b.strokeStyle = 'rgba(255,236,210,0.07)';
        b.lineWidth = w * 0.35;
        b.beginPath(); b.moveTo(x0, y0); b.quadraticCurveTo(x1, y1, x2, y2); b.stroke();
        continue;
      }
      // 很淡的影子（远离光源）
      var sdx = x0 - LED_X, sdy = y0 - LED_Y, sl = Math.sqrt(sdx * sdx + sdy * sdy) || 1;
      var so = 2.4 * s;
      sdx = sdx / sl * so; sdy = sdy / sl * so;
      strokeTaper(b, x0 + sdx * 0.3, y0 + sdy * 0.3, x1 + sdx, y1 + sdy, x2 + sdx * 1.6, y2 + sdy * 1.6, w * 1.6, 'rgba(90,60,40,0.08)');
      // 毛干：半透明
      var al = 0.55 + 0.2 * rnd();
      strokeTaper(b, x0, y0, x1, y1, x2, y2, w, 'rgba(' + cr + ',' + cg + ',' + cb + ',' + al.toFixed(2) + ')');
      // 中间更亮的芯（半透明毛发透光）
      strokeTaper(b, x0, y0, x1, y1, x2, y2, w * 0.45, 'rgba(' + Math.min(255, cr + 30) + ',' + Math.min(255, cg + 30) + ',' + Math.min(255, cb + 24) + ',' + (al * 0.6).toFixed(2) + ')');
      // 一部分迎光：一段细亮线
      if (rnd() < 0.45) {
        var t0 = 0.15 + 0.3 * rnd(), t1 = t0 + 0.25 + 0.25 * rnd();
        var qa = bez(x0, x1, x2, t0), qb = bez(y0, y1, y2, t0), qc = bez(x0, x1, x2, (t0 + t1) / 2), qd = bez(y0, y1, y2, (t0 + t1) / 2), qe = bez(x0, x1, x2, t1), qf = bez(y0, y1, y2, t1);
        b.strokeStyle = 'rgba(255,246,228,' + (0.35 + 0.3 * rnd()).toFixed(2) + ')';
        b.lineWidth = Math.max(0.3, w * 0.35);
        b.beginPath(); b.moveTo(qa, qb); b.quadraticCurveTo(2 * qc - (qa + qe) / 2, 2 * qd - (qb + qf) / 2, qe, qf); b.stroke();
      }
      // 毛根：很淡的小凹点
      b.fillStyle = 'rgba(140,96,72,0.12)';
      b.beginPath(); b.arc(x0, y0, w * 0.9, 0, TWO_PI); b.fill();
    }
  }
  function bez(a, b, c, t) { var it = 1 - t; return it * it * a + 2 * it * t * b + t * t * c; }
  function strokeTaper(b, x0, y0, x1, y1, x2, y2, w, style) {
    var N = 6, px = x0, py = y0;
    b.strokeStyle = style;
    for (var i = 1; i <= N; i++) {
      var t = i / N, it = 1 - t;
      var qx = it * it * x0 + 2 * it * t * x1 + t * t * x2;
      var qy = it * it * y0 + 2 * it * t * y1 + t * t * y2;
      b.lineWidth = Math.max(0.15, w * (1 - (t - 0.5 / N) * 0.85));
      b.beginPath(); b.moveTo(px, py); b.lineTo(qx, qy); b.stroke();
      px = qx; py = qy;
    }
  }
  function drawFlecks(b, rnd, n) {
    for (var f = 0; f < n; f++) {
      var r0 = 175 + 295 * Math.sqrt(rnd());
      var th = rnd() * TWO_PI;
      var s = r0 / 480;
      var cx = CX + Math.cos(th) * r0, cy = CY + Math.sin(th) * r0;
      var rad = (2.5 + 6 * rnd() * rnd()) * s + 0.6;
      var nv = 7, pts = [];
      var el = 0.5 + 0.5 * rnd(), rot = th + Math.PI / 2 + (rnd() - 0.5);
      for (var v = 0; v < nv; v++) {
        var a = v / nv * TWO_PI;
        var rr = rad * (0.6 + 0.5 * rnd());
        var lx = Math.cos(a) * rr, ly = Math.sin(a) * rr * el;
        pts.push(cx + lx * Math.cos(rot) - ly * Math.sin(rot), cy + lx * Math.sin(rot) + ly * Math.cos(rot));
      }
      // 影
      b.fillStyle = 'rgba(90,62,44,0.12)';
      polyFill(b, pts, 0.8 * s, -1.2 * s);
      b.fillStyle = 'rgba(252,246,236,' + (0.42 + 0.3 * rnd()).toFixed(2) + ')';
      polyFill(b, pts, 0, 0);
      b.strokeStyle = 'rgba(255,255,250,0.35)';
      b.lineWidth = 0.5 * s + 0.2;
      b.stroke();
    }
  }
  function polyFill(b, pts, ox, oy) {
    b.beginPath();
    b.moveTo(pts[0] + ox, pts[1] + oy);
    for (var i = 2; i < pts.length; i += 2) b.lineTo(pts[i] + ox, pts[i + 1] + oy);
    b.closePath(); b.fill();
  }

  // ---------------------------------------------------------------- 景深光照（乘法层）、暗角、颗粒
  // 景深 + LED 衰减系数（0..1，三个通道），烘进背景；墙上耳屎在缓存里也乘这个
  function shadeAt(wx, wy, out) {
    var dx = wx - CX, dy = wy - CY;
    var r = Math.sqrt(dx * dx + dy * dy);
    var wallPart = 0.29 + 0.83 * Math.pow(ss(140, 430, r), 0.66);
    var drumPart = 0.7 - 0.16 * (r / 120) * (r / 120);
    var tm = ss(108, 158, r);
    var g = drumPart + (wallPart - drumPart) * tm;
    var lx = wx - LED_X, ly = wy - (LED_Y - 50);
    var led = 0.62 + 0.55 * Math.exp(-(lx * lx + ly * ly) / (380 * 380));
    var m = g * led;
    if (m > 1) m = 1;
    var deep = (1 - ss(130, 360, r)) * tm;
    out[0] = m; out[1] = m * (0.96 - 0.1 * deep); out[2] = m * (0.93 - 0.15 * deep);
  }
  var SGN = 128, SG = null;
  function genShade() {
    var W = Math.max(64, Math.round(S / 2));
    shadeCanvas = newCanvas(W, W);
    var c = shadeCanvas.getContext('2d');
    var img = c.createImageData(W, W), d = img.data;
    var sc = 1000 / W, o3 = [0, 0, 0];
    for (var y = 0; y < W; y++) {
      var wy = (y + 0.5) * sc;
      for (var x = 0; x < W; x++) {
        shadeAt((x + 0.5) * sc, wy, o3);
        var o = (y * W + x) * 4;
        d[o] = clamp255(255 * o3[0]); d[o + 1] = clamp255(255 * o3[1]); d[o + 2] = clamp255(255 * o3[2]); d[o + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
    // 采样网格（世界坐标，给耳屎缓存/碎渣用）
    SG = new Float32Array((SGN + 1) * (SGN + 1) * 3);
    for (var j = 0; j <= SGN; j++) for (var i = 0; i <= SGN; i++) {
      shadeAt(i * 1000 / SGN, j * 1000 / SGN, o3);
      var q = (j * (SGN + 1) + i) * 3;
      SG[q] = o3[0]; SG[q + 1] = o3[1]; SG[q + 2] = o3[2];
    }
  }
  function shadeSample(wx, wy, out) {
    var gx = wx / 1000 * SGN, gy = wy / 1000 * SGN;
    if (gx < 0) gx = 0; else if (gx > SGN - 0.001) gx = SGN - 0.001;
    if (gy < 0) gy = 0; else if (gy > SGN - 0.001) gy = SGN - 0.001;
    var ix = gx | 0, iy = gy | 0, fx = gx - ix, fy = gy - iy;
    var q = (iy * (SGN + 1) + ix) * 3, q2 = q + (SGN + 1) * 3;
    for (var c = 0; c < 3; c++) {
      var a = SG[q + c] + (SG[q + 3 + c] - SG[q + c]) * fx;
      var b = SG[q2 + c] + (SG[q2 + 3 + c] - SG[q2 + c]) * fx;
      out[c] = a + (b - a) * fy;
    }
  }

  function genVignette() {
    vignCanvas = newCanvas(S, S);
    var c = vignCanvas.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#000';
    c.fillRect(0, 0, S, S);
    c.setTransform(k, 0, 0, k, 0, 0);
    c.globalCompositeOperation = 'destination-out';
    c.fillStyle = '#fff';
    c.beginPath(); c.arc(CX, CY, VIEW_R + 0.5, 0, TWO_PI); c.fill();
    c.globalCompositeOperation = 'source-over';
    var g = c.createRadialGradient(CX, CY, 0, CX, CY, VIEW_R + 1);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.6, 'rgba(0,0,0,0)');
    g.addColorStop(0.8, 'rgba(0,0,0,0.16)');
    g.addColorStop(0.92, 'rgba(0,0,0,0.45)');
    g.addColorStop(0.975, 'rgba(0,0,0,0.75)');
    g.addColorStop(1, 'rgba(0,0,0,0.95)');
    c.fillStyle = g;
    c.beginPath(); c.arc(CX, CY, VIEW_R + 1, 0, TWO_PI); c.fill();
    // 很淡的镜框边
    c.strokeStyle = 'rgba(70,64,60,0.55)';
    c.lineWidth = 2.2;
    c.beginPath(); c.arc(CX, CY, VIEW_R + 3, 0, TWO_PI); c.stroke();
    c.strokeStyle = 'rgba(150,140,130,0.22)';
    c.lineWidth = 1.2;
    c.beginPath(); c.arc(CX, CY, VIEW_R + 3.6, Math.PI * 1.05, Math.PI * 1.6); c.stroke();
    // 极淡的边缘色差（暖/冷）
    c.strokeStyle = 'rgba(255,90,40,0.06)';
    c.lineWidth = 3;
    c.beginPath(); c.arc(CX, CY, VIEW_R - 3, 0, TWO_PI); c.stroke();
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  function genGrain() {
    var N = 128;
    grainCanvas = newCanvas(N, N);
    var c = grainCanvas.getContext('2d');
    var img = c.createImageData(N, N), d = img.data;
    var rnd = rng32(9001);
    for (var i = 0; i < N * N; i++) {
      var v = (rnd() + rnd() + rnd() - 1.5) * 60 + 128;
      var o = i * 4;
      d[o] = clamp255(v + 4); d[o + 1] = clamp255(v); d[o + 2] = clamp255(v - 3); d[o + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    try { grainPattern = ctx.createPattern(grainCanvas, 'repeat'); } catch (e) { grainPattern = null; }
  }

  // 碎渣小精灵：每种耳屎 3 个形状
  function genSprites() {
    sprites = {};
    var rnd = rng32(777);
    var N = 24;
    for (var tn in TYPES) {
      var arr = [];
      var pal = TYPES[tn].pal;
      for (var v = 0; v < 3; v++) {
        var c = newCanvas(N, N), x = c.getContext('2d');
        var tone = 0.25 + 0.5 * rnd();
        var col = [0, 0, 0]; palColor(pal, tone, col);
        // 不规则的薄片（不是圆珠）：拉长的多边形，迎光一侧略亮，没有亮点
        var pts = [];
        var nv = 6 + ((rnd() * 3) | 0), el = 0.45 + 0.35 * rnd(), rot = rnd() * Math.PI;
        for (var j = 0; j < nv; j++) {
          var a = j / nv * TWO_PI + (rnd() - 0.5) * 0.5, rr = N * (0.24 + 0.2 * rnd());
          var lx = Math.cos(a) * rr, ly = Math.sin(a) * rr * el;
          pts.push(N / 2 + lx * Math.cos(rot) - ly * Math.sin(rot), N / 2 + lx * Math.sin(rot) + ly * Math.cos(rot));
        }
        var g = x.createLinearGradient(N * 0.5, N * 0.15, N * 0.5, N * 0.85);
        g.addColorStop(0, 'rgb(' + (col[0] * 0.78 | 0) + ',' + (col[1] * 0.76 | 0) + ',' + (col[2] * 0.74 | 0) + ')');
        g.addColorStop(0.6, 'rgb(' + (col[0] | 0) + ',' + (col[1] | 0) + ',' + (col[2] | 0) + ')');
        g.addColorStop(1, 'rgb(' + (Math.min(255, col[0] * 1.1) | 0) + ',' + (Math.min(255, col[1] * 1.1) | 0) + ',' + (Math.min(255, col[2] * 1.08) | 0) + ')');
        x.globalAlpha = 0.92;
        x.fillStyle = g;
        polyFill(x, pts, 0, 0);
        x.globalAlpha = 1;
        x.strokeStyle = 'rgba(' + (Math.min(255, col[0] * 1.15) | 0) + ',' + (Math.min(255, col[1] * 1.15) | 0) + ',' + (Math.min(255, col[2] * 1.12) | 0) + ',0.35)';
        x.lineWidth = 0.8;
        x.stroke();
        // 4 档亮度（深处暗）
        var lv = [];
        for (var L = 0; L < 4; L++) {
          var c2 = newCanvas(N, N), x2 = c2.getContext('2d');
          x2.drawImage(c, 0, 0);
          x2.globalCompositeOperation = 'source-atop';
          x2.fillStyle = 'rgba(30,8,4,' + (0.72 - L * 0.22).toFixed(2) + ')';
          x2.fillRect(0, 0, N, N);
          lv.push(c2);
        }
        lv.push(c);
        arr.push(lv);
      }
      sprites[tn] = arr;
    }
  }

  // ---------------------------------------------------------------- 耳屎块缓存
  var MPAD = 2;
  function getEntry(p) {
    var P = Math.max(2, Math.min(5, Math.round((p.cell || 4) * k)));
    var e = cache[p.id];
    if (!e || e.gw !== p.gw || e.gh !== p.gh || e.P !== P || e.obj !== p) {
      e = newEntry(p, P);
      cache[p.id] = e;
    }
    if (e.version !== p.version || e.state !== p.state) {
      rebuild(p, e);
      e.version = p.version; e.state = p.state;
    }
    return e;
  }

  function newEntry(p, P) {
    return {
      gw: p.gw, gh: p.gh, P: P, obj: p, version: -1, state: null,
      fM: null, fA: null, fT: null, fN: null, fL: null, fK: null, fF: null, fFs: null, tmp: null,
      hb: null, colIx: null, colFx: null, rowIy: null, rowFy: null,
      sHm: null, sN1: null, sTo: null, sMul: null, sAdd: null, sCe: null, sCc: null, sRg: null, sGl: null,
      texS: null, texF: null, imgS: null, imgF: null, d32S: null, d32F: null,
      Q: null, Qc: null, qx0: 0, qy0: 0, qw: 0, qh: 0,
      shC: null, sx0: 0, sy0: 0, sw: 0, sh: 0, shAcc: null, shTmp: null, shImg: null,
      cells: 0, tw: 0, th: 0, hasFlap: false, maxLift: 0,
      bDx: null, bDy: null, bN: null, bF: null, bL: null, bM: null, bTx: null, bTy: null,
      pM: null, pT: null, pN: null, pL: null, pK: null, pF: null,
      fS0: null, fS1: null, fS2: null, onWall: null, lox: 0, loy: 0
    };
  }
  function lightDirLocal(p, out) {
    // 光源方向（在 piece 局部坐标，考虑 angle）
    var cxw, cyw;
    var cell = p.cell || 4;
    cxw = p.ox + p.gw * cell / 2; cyw = p.oy + p.gh * cell / 2;
    var ang = p.state === 'wall' ? 0 : (p.angle || 0);
    if (ang) {
      var c0 = Math.cos(ang), s0 = Math.sin(ang);
      var rx = cxw - p.px, ry = cyw - p.py;
      cxw = p.px + rx * c0 - ry * s0; cyw = p.py + rx * s0 + ry * c0;
    }
    var lx = LED_X - cxw, ly = LED_Y - cyw;
    var l = Math.sqrt(lx * lx + ly * ly) || 1;
    lx /= l; ly /= l;
    if (ang) {
      var c1 = Math.cos(-ang), s1 = Math.sin(-ang);
      var tx = lx * c1 - ly * s1; ly = lx * s1 + ly * c1; lx = tx;
    }
    out[0] = lx; out[1] = ly; out[2] = cxw; out[3] = cyw;
  }

  var _col = [0, 0, 0], _ld = [0, 0, 0, 0], _sh3 = [1, 1, 1];

  function rebuild(p, e) {
    var gw = p.gw, gh = p.gh, m = MPAD, W = gw + 2 * m, H = gh + 2 * m, N = W * H;
    var P = e.P, cell = p.cell || 4;
    var ty = typeOf(p.type);
    if (!e.fM || e.fM.length !== N) {
      e.fM = new Float32Array(N); e.fA = new Float32Array(N); e.fT = new Float32Array(N);
      e.fN = new Float32Array(N); e.fL = new Float32Array(N); e.fK = new Float32Array(N);
      e.fF = new Float32Array(N); e.tmp = new Float32Array(N);
    }
    var fM = e.fM, fA = e.fA, fT = e.fT, fN = e.fN, fL = e.fL, fK = e.fK, fF = e.fF, tmp = e.tmp;
    fM.fill(0); fT.fill(0); fN.fill(0); fL.fill(0); fK.fill(0); fF.fill(0);
    var mask = p.mask, thick = p.thick, tone = p.tone, lift = p.lift, hooked = p.hooked, crack = p.crack, dx = p.dx, dy = p.dy;
    var hasFlap = false, maxLift = 0, cells = 0;
    var i, j, q, kk;
    var NC0 = gw * gh;
    var full = !e.pM || e.pM.length !== NC0 || e.state !== p.state;
    if (!e.pM || e.pM.length !== NC0) { e.pM = new Uint8Array(NC0); e.pT = new Float32Array(NC0); e.pN = new Float32Array(NC0); e.pL = new Float32Array(NC0); e.pK = new Float32Array(NC0); e.pF = new Uint8Array(NC0); }
    var pM = e.pM, pT = e.pT, pN = e.pN, pL = e.pL, pK = e.pK, pF = e.pF;
    var dmi = 1e9, dma = -1, dmj = 1e9, dmb = -1;
    for (j = 0; j < gh; j++) {
      for (i = 0; i < gw; i++) {
        kk = j * gw + i;
        if (!mask[kk]) {
          if (pM[kk]) { pM[kk] = 0; if (i < dmi) dmi = i; if (i > dma) dma = i; if (j < dmj) dmj = j; if (j > dmb) dmb = j; }
          continue;
        }
        q = (j + m) * W + i + m;
        cells++;
        fM[q] = 1;
        fT[q] = thick ? thick[kk] : 0.5;
        fN[q] = tone ? tone[kk] : 0.5;
        var lf = lift ? lift[kk] : 0;
        var hk = hooked ? hooked[kk] : 0;
        if (hk && lf < 0.85) lf = 0.85;
        fL[q] = lf;
        if (lf > maxLift) maxLift = lf;
        fK[q] = crack ? crack[kk] : 0;
        var ddx = dx ? dx[kk] : 0, ddy = dy ? dy[kk] : 0;
        var fl = (hk || ddx * ddx + ddy * ddy > 0.04) ? 1 : 0;
        if (fl) { fF[q] = 1; hasFlap = true; }
        if (!pM[kk] || pT[kk] !== fT[q] || pN[kk] !== fN[q] || pL[kk] !== lf || pK[kk] !== fK[q] || pF[kk] !== fl) {
          pM[kk] = 1; pT[kk] = fT[q]; pN[kk] = fN[q]; pL[kk] = lf; pK[kk] = fK[q]; pF[kk] = fl;
          if (i < dmi) dmi = i; if (i > dma) dma = i; if (j < dmj) dmj = j; if (j > dmb) dmb = j;
        }
      }
    }
    if (hasFlap !== e.hasFlap) full = true;
    e.cells = cells;
    // 把 tone / lift / crack 向外扩一圈（避免边缘插值掉色）
    dilate(fN, fM, W, H, tmp); dilate(fL, fM, W, H, tmp); dilate(fK, fM, W, H, tmp);
    // 掩码模糊一格 → 软边；厚度也平滑一下（避免台阶）
    // 轮廓：多次模糊再取 0.5 等值线 → 圆润不规则的边（不要锯齿）
    if (p.type === 'sheet' || p.type === 'soft') { boxR2(fM, fA, W, H, tmp); boxR2(fA, fA, W, H, tmp); }
    else { blur121(fM, fA, W, H, tmp); blur121(fA, fA, W, H, tmp); blur121(fA, fA, W, H, tmp); blur121(fA, fA, W, H, tmp); }
    blur121(fT, fT, W, H, tmp); blur121(fT, fT, W, H, tmp);
    // 每格的景深光照系数（墙上的才乘；离墙的靠近灯，不乘）
    if (!e.fS0 || e.fS0.length !== N) { e.fS0 = new Float32Array(N); e.fS1 = new Float32Array(N); e.fS2 = new Float32Array(N); }
    var fS0 = e.fS0, fS1 = e.fS1, fS2 = e.fS2;
    var onWall = p.state === 'wall' || p.state === 'falling';
    var _o3 = _sh3;
    for (j = 0; j < H; j++) for (i = 0; i < W; i++) {
      q = j * W + i;
      if (onWall) {
        shadeSample(p.ox + (i - m + 0.5) * cell, p.oy + (j - m + 0.5) * cell, _o3);
        fS0[q] = _o3[0]; fS1[q] = _o3[1]; fS2[q] = _o3[2];
      } else { fS0[q] = 0.86; fS1[q] = 0.82; fS2[q] = 0.78; }
    }
    if (onWall !== e.onWall || p.ox !== e.lox || p.oy !== e.loy) full = true;
    e.lox = p.ox; e.loy = p.oy;
    e.onWall = onWall;
    var fFs = fF;
    if (hasFlap) { if (!e.fFs || e.fFs.length !== N) e.fFs = new Float32Array(N); fFs = e.fFs; fFs.set(fF); }

    var tw = W * P, th = H * P, NP = tw * th;
    if (!e.hb || e.hb.length !== NP) full = true;
    // 只重算变化的格子附近（剥离时通常只有一小块在变）
    var X0 = 0, X1 = tw, Y0 = 0, Y1 = th;
    if (!full) {
      if (dma < 0) { X1 = 0; Y1 = 0; }
      else {
        X0 = Math.max(0, (dmi + m - 3) * P); X1 = Math.min(tw, (dma + m + 4) * P);
        Y0 = Math.max(0, (dmj + m - 3) * P); Y1 = Math.min(th, (dmb + m + 4) * P);
      }
    }
    if (!e.hb || e.hb.length !== NP) {
      e.hb = new Float32Array(NP);
      buildStatic(e, p, ty, tw, th, P);
      e.colIx = new Int32Array(tw); e.colFx = new Float32Array(tw);
      e.rowIy = new Int32Array(th); e.rowFy = new Float32Array(th);
      for (var xx = 0; xx < tw; xx++) { var g = (xx + 0.5) / P - 0.5; var ig = Math.floor(g); if (ig < 0) ig = 0; if (ig > W - 2) ig = W - 2; e.colIx[xx] = ig; e.colFx[xx] = Math.min(1, Math.max(0, g - ig)); }
      for (var yy = 0; yy < th; yy++) { var g2 = (yy + 0.5) / P - 0.5; var ig2 = Math.floor(g2); if (ig2 < 0) ig2 = 0; if (ig2 > H - 2) ig2 = H - 2; e.rowIy[yy] = ig2; e.rowFy[yy] = Math.min(1, Math.max(0, g2 - ig2)); }
      e.texS = null; e.texF = null; e.imgS = null; e.imgF = null;
    }
    var hb = e.hb, colIx = e.colIx, colFx = e.colFx, rowIy = e.rowIy, rowFy = e.rowFy;
    var sHm = e.sHm, sN1 = e.sN1, sTo = e.sTo, sMul = e.sMul, sAdd = e.sAdd, sCe = e.sCe, sCc = e.sCc, sRg = e.sRg;
    var type = p.type, isCrust = type === 'crust';
    var hs = ty.hs;
    var x, y, pi;
    var crackH = isCrust ? 0.35 : 0.25;

    // ---- 第一遍：高度
    for (y = Y0; y < Y1; y++) {
      var iy = rowIy[y], fy = rowFy[y];
      var rb = iy * W;
      for (x = X0; x < X1; x++) {
        pi = y * tw + x;
        var fx = colFx[x];
        var b0 = rb + colIx[x];
        var w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        var A = fA[b0] * w00 + fA[b0 + 1] * w10 + fA[b0 + W] * w01 + fA[b0 + W + 1] * w11;
        if (A < 0.12) { hb[pi] = 0; continue; }
        var T = fT[b0] * w00 + fT[b0 + 1] * w10 + fT[b0 + W] * w01 + fT[b0 + W + 1] * w11;
        var sa = (A - 0.2) / 0.7; sa = sa <= 0 ? 0 : sa >= 1 ? 1 : sa * sa * (3 - 2 * sa);
        var h = T * hs * sa + sHm[pi];
        if (isCrust) h += 0.025 * Math.sin(T * 16 + sRg[pi]);
        var ce = sCe[pi];
        if (ce > 0.01) {
          var K = fK[b0] * w00 + fK[b0 + 1] * w10 + fK[b0 + W] * w01 + fK[b0 + W + 1] * w11;
          if (K > 0.02) h -= crackH * K * ce;
        }
        hb[pi] = h;
      }
    }

    // ---- 第二遍：颜色 + 光照
    if (!e.imgS) { e.texS = newCanvas(tw, th); e.imgS = e.texS.getContext('2d').createImageData(tw, th); }
    if (hasFlap && !e.imgF) { e.texF = newCanvas(tw, th); e.imgF = e.texF.getContext('2d').createImageData(tw, th); }
    if (!e.d32S || e.d32S.buffer !== e.imgS.data.buffer) e.d32S = new Uint32Array(e.imgS.data.buffer, e.imgS.data.byteOffset, tw * th);
    if (hasFlap && (!e.d32F || e.d32F.buffer !== e.imgF.data.buffer)) e.d32F = new Uint32Array(e.imgF.data.buffer, e.imgF.data.byteOffset, tw * th);
    var dS = e.d32S, dF = hasFlap ? e.d32F : dS;
    lightDirLocal(p, _ld);
    var Lx = _ld[0] * 0.55, Ly = _ld[1] * 0.55, Lz = 0.835;
    var Hx = Lx, Hy = Ly, Hz = Lz + 1, Hi = 1 / Math.sqrt(Hx * Hx + Hy * Hy + Hz * Hz);
    Hx *= Hi; Hy *= Hi; Hz *= Hi;
    var Gn = ty.G * P * 0.5;     // 每像素高度差 → 每格斜率（中心差分已含 0.5）
    var pal = ty.pal, edgeT = ty.edge, sheen = ty.sheen, film = ty.film, gain = ty.gain || 1;
    var lut = specLut(ty);
    var tc0 = ty.thin[0], tc1 = ty.thin[1], tc2 = ty.thin[2];
    var uc0 = ty.under[0], uc1 = ty.under[1], uc2 = ty.under[2];
    var p00 = pal[0][0], p01 = pal[0][1], p02 = pal[0][2], p10 = pal[1][0], p11 = pal[1][1], p12 = pal[1][2], p20 = pal[2][0], p21 = pal[2][1], p22 = pal[2][2];
    var isSheet = type === 'sheet', isSoft = type === 'soft';
    var onW = onWall ? 1 : 0;
    var sGl = e.sGl;
    for (y = Y0; y < Y1; y++) {
      var iy2 = rowIy[y], fy2 = rowFy[y], rb2 = iy2 * W;
      for (x = X0; x < X1; x++) {
        pi = y * tw + x;
        var fx2 = colFx[x];
        var c0 = rb2 + colIx[x];
        var v00 = (1 - fx2) * (1 - fy2), v10 = fx2 * (1 - fy2), v01 = (1 - fx2) * fy2, v11 = fx2 * fy2;
        var A2 = fA[c0] * v00 + fA[c0 + 1] * v10 + fA[c0 + W] * v01 + fA[c0 + W + 1] * v11;
        if (A2 < 0.12) { dS[pi] = 0; dF[pi] = 0; continue; }
        var ea = (A2 + sN1[pi] - 0.36) / 0.18;
        if (ea <= 0.01) { dS[pi] = 0; dF[pi] = 0; continue; }
        var al = ea >= 1 ? 1 : ea * ea * (3 - 2 * ea);
        var it = (A2 - 0.5) / 0.45; var interior = it <= 0 ? 0 : it >= 1 ? 1 : it * it * (3 - 2 * it);
        var Tn = fN[c0] * v00 + fN[c0 + 1] * v10 + fN[c0 + W] * v01 + fN[c0 + W + 1] * v11;
        var Lf = fL[c0] * v00 + fL[c0 + 1] * v10 + fL[c0 + W] * v01 + fL[c0 + W + 1] * v11;
        var Tt = fT[c0] * v00 + fT[c0 + 1] * v10 + fT[c0 + W] * v01 + fT[c0 + W + 1] * v11;
        // 薄处透光偏浅、更透明；厚处吸收偏深
        var tw0 = Tt * interior; var tt = (tw0 - 0.04) / 0.62; tt = tt <= 0 ? 0 : tt >= 1 ? 1 : tt * tt * (3 - 2 * tt);
        var op = al * (edgeT + (1 - edgeT) * interior) * (1 - film * (1 - tt));
        var tone2 = Tn + sTo[pi];
        if (isCrust) tone2 += 0.12 * Math.sin(Tt * 16 + sRg[pi]);
        var R, G, B;
        if (tone2 < 0.5) { var f0 = tone2 < 0 ? 0 : tone2 * 2; R = p00 + (p10 - p00) * f0; G = p01 + (p11 - p01) * f0; B = p02 + (p12 - p02) * f0; }
        else { var f1 = tone2 > 1 ? 1 : (tone2 - 0.5) * 2; R = p10 + (p20 - p10) * f1; G = p11 + (p21 - p11) * f1; B = p12 + (p22 - p12) * f1; }
        var tf = 0.45 * (1 - tt);
        R += (tc0 - R) * tf; G += (tc1 - G) * tf; B += (tc2 - B) * tf;
        var ab = (1.04 - 0.14 * Tt) * sMul[pi] * gain;
        R *= ab; G *= ab; B *= ab;
        var ad = sAdd[pi]; R += ad; G += ad * 0.97; B += ad * 0.88;
        var ni2 = 1 - interior;
        var gl = sGl[pi];
        if (isCrust) { var dk = 0.74 + 0.26 * interior; R *= dk; G *= dk; B *= dk; }
        else if (isSheet) { var rimS = ni2 * al; var rb = 1 + 0.1 * rimS; R *= rb; G *= rb; B *= rb; gl *= 1 + 0.9 * rimS; }
        else if (isSoft) { var sb = 1 + 0.08 * ni2; R *= sb; G *= sb; B *= sb; }
        // 裂纹：发丝一样的暗线（沿鳞片边界）
        var cc = sCc[pi];
        if (cc > 0.01) {
          var Kc = fK[c0] * v00 + fK[c0 + 1] * v10 + fK[c0 + W] * v01 + fK[c0 + W + 1] * v11;
          if (Kc > 0.02) { var cd = 1 - 0.72 * Kc * cc; R *= cd; G *= cd * 0.97; B *= cd * 0.95; }
        }
        // 法线
        var xl = x > 0 ? pi - 1 : pi, xr = x < tw - 1 ? pi + 1 : pi;
        var yu = y > 0 ? pi - tw : pi, yd = y < th - 1 ? pi + tw : pi;
        var nx = -(hb[xr] - hb[xl]) * Gn, ny = -(hb[yd] - hb[yu]) * Gn;
        var ni = 1 / Math.sqrt(nx * nx + ny * ny + 1);
        var ndl = (nx * Lx + ny * Ly + Lz) * ni;
        var dif = 0.32 + 0.8 * (ndl > 0 ? ndl : 0);
        var ndh = (nx * Hx + ny * Hy + Hz) * ni;
        var sp = 0;
        if (ndh > 0) sp = lut[(ndh * 255) | 0] * gl + sheen * ndh * ndh;
        // 翘起：离灯近 → 略亮；翘起的边缘露出一点底面（同色系、更浅更哑）
        var rr = (A2 - 0.45) / 0.35; rr = rr <= 0 ? 0 : rr >= 1 ? 1 : rr * rr * (3 - 2 * rr);
        var rimL = Lf * (1 - rr) * al;
        var uw = 0.45 * rimL;
        R += (uc0 - R) * uw; G += (uc1 - G) * uw; B += (uc2 - B) * uw;
        sp *= 1 - 0.5 * uw;
        var bright = (1 + 0.06 * Lf * onW) * (1 + 0.12 * rimL);
        R *= dif * bright; G *= dif * bright; B *= dif * bright;
        var aOut = op * 255;
        // 翘起的部分离镜头/灯更近：景深变暗减弱
        var lk = 0.3 * Lf * onW;
        var s0 = fS0[c0] * v00 + fS0[c0 + 1] * v10 + fS0[c0 + W] * v01 + fS0[c0 + W + 1] * v11;
        var s1 = fS1[c0] * v00 + fS1[c0 + 1] * v10 + fS1[c0 + W] * v01 + fS1[c0 + W + 1] * v11;
        var s2 = fS2[c0] * v00 + fS2[c0 + 1] * v10 + fS2[c0 + W] * v01 + fS2[c0 + W + 1] * v11;
        var m0 = s0 + (1 - s0) * lk, mr = s0 > 0.01 ? m0 / s0 : 1;   // 只提亮，不改色调
        R *= m0; G *= s1 * mr; B *= s2 * mr;
        // 保色相的软压缩（亮处不发白发黄）
        var mx = R > G ? (R > B ? R : B) : (G > B ? G : B);
        if (mx > 205) { var sc = (205 + 46 * (1 - Math.exp(-(mx - 205) / 46))) / mx; R *= sc; G *= sc; B *= sc; }
        var spw = sp * m0;
        R += spw * 250; G += spw * 242; B += spw * 226;
        R = R < 0 ? 0 : R > 255 ? 255 : R; G = G < 0 ? 0 : G > 255 ? 255 : G; B = B < 0 ? 0 : B > 255 ? 255 : B;
        var rgb = (R | 0) | ((G | 0) << 8) | ((B | 0) << 16);
        if (hasFlap) {
          var F = fFs[c0] * v00 + fFs[c0 + 1] * v10 + fFs[c0 + W] * v01 + fFs[c0 + W + 1] * v11 + sN1[pi] * 1.4;
          var fa = (F - 0.12) / 0.33; fa = fa <= 0 ? 0 : fa >= 1 ? 1 : fa * fa * (3 - 2 * fa);
          var fs = (F - 0.55) / 0.35; fs = fs <= 0 ? 0 : fs >= 1 ? 1 : fs * fs * (3 - 2 * fs);
          dS[pi] = (rgb | (((aOut * (1 - fs)) | 0) << 24)) >>> 0;
          // 舌头层几乎不透明（离开墙面，下面是阴影空隙；也避免小块重叠出条纹）
          var aF = 255 * (al < 1 ? al : 1) * (0.25 + 0.75 * (op > 0.0 ? Math.min(1, op * 1.6) : 0));
          // 墙上部分是半透明叠在皮肤上的；不透明的舌头混一点皮肤色，保持同样的色调
          var kmix = (1 - (op < 1 ? op : 1)) * 0.55;
          if (kmix > 0.01) {
            R += (214 * s0 - R) * kmix; G += (138 * s1 - G) * kmix; B += (112 * s2 - B) * kmix;
            rgb = (R | 0) | ((G | 0) << 8) | ((B | 0) << 16);
          }
          // 剥离折弯处：同色、略亮的一道（弯折处迎光）
          var fr = fa * (1 - fs) * Lf;
          if (fr > 0.02) {
            var bf = 1 + 0.14 * fr;
            var R2 = R * bf, G2 = G * bf, B2 = B * bf;
            R2 = R2 > 255 ? 255 : R2; G2 = G2 > 255 ? 255 : G2; B2 = B2 > 255 ? 255 : B2;
            dF[pi] = ((R2 | 0) | ((G2 | 0) << 8) | ((B2 | 0) << 16) | (((aF * fa) | 0) << 24)) >>> 0;
          } else dF[pi] = (rgb | (((aF * fa) | 0) << 24)) >>> 0;
        } else {
          dS[pi] = (rgb | ((aOut | 0) << 24)) >>> 0;
        }
      }
    }
    if (X1 > X0 && Y1 > Y0) {
      if (full) {
        e.texS.getContext('2d').putImageData(e.imgS, 0, 0);
        if (hasFlap) e.texF.getContext('2d').putImageData(e.imgF, 0, 0);
      } else {
        e.texS.getContext('2d').putImageData(e.imgS, 0, 0, X0, Y0, X1 - X0, Y1 - Y0);
        if (hasFlap) e.texF.getContext('2d').putImageData(e.imgF, 0, 0, X0, Y0, X1 - X0, Y1 - Y0);
      }
    }
    e.tw = tw; e.th = th; e.hasFlap = hasFlap; e.maxLift = maxLift;

    // ---- 摆位：被拉动的格子画到位移后的位置（每格一个仿射小块）
    if (!hasFlap) {
      e.Q = e.texS; e.qx0 = -m; e.qy0 = -m; e.qw = W; e.qh = H;
    } else {
      var bx0 = -m, by0 = -m, bx1 = gw + m, by1 = gh + m;
      for (j = 0; j < gh; j++) for (i = 0; i < gw; i++) {
        kk = j * gw + i;
        if (!mask[kk] || !fF[(j + m) * W + i + m]) continue;
        var px0 = i + 0.5 + (dx ? dx[kk] : 0) / cell, py0 = j + 0.5 + (dy ? dy[kk] : 0) / cell;
        if (px0 - 2 < bx0) bx0 = px0 - 2; if (px0 + 2 > bx1) bx1 = px0 + 2;
        if (py0 - 2 < by0) by0 = py0 - 2; if (py0 + 2 > by1) by1 = py0 + 2;
      }
      bx0 = Math.floor(bx0); by0 = Math.floor(by0); bx1 = Math.ceil(bx1); by1 = Math.ceil(by1);
      var qw = bx1 - bx0, qh = by1 - by0;
      var qpw = qw * P, qph = qh * P;
      if (!e.Qc || e.Qc.width < qpw || e.Qc.height < qph) e.Qc = newCanvas(Math.ceil(qpw * 1.3 / 16) * 16 + 16, Math.ceil(qph * 1.3 / 16) * 16 + 16);
      var Q = e.Qc, qc = Q.getContext('2d');
      qc.setTransform(1, 0, 0, 1, 0, 0);
      qc.clearRect(0, 0, Q.width, Q.height);
      qc.imageSmoothingEnabled = true;
      qc.drawImage(e.texS, (-m - bx0) * P, (-m - by0) * P);
      // 舌头：按块（1×1 或 2×2 格）做仿射小块，按翘起程度排序（越翘越在上）
      var nFlap = 0;
      for (q = 0; q < N; q++) if (fF[q]) nFlap++;
      var BS = nFlap > 90 ? 2 : 1;
      var nbx = Math.ceil(gw / BS), nby = Math.ceil(gh / BS), NB = nbx * nby;
      if (!e.bDx || e.bDx.length < NB) { e.bDx = new Float32Array(NB); e.bDy = new Float32Array(NB); e.bN = new Float32Array(NB); e.bF = new Uint8Array(NB); e.bL = new Float32Array(NB); e.bM = new Uint8Array(NB); }
      var bDx = e.bDx, bDy = e.bDy, bN = e.bN, bF = e.bF, bL = e.bL, bM = e.bM;
      for (q = 0; q < NB; q++) { bDx[q] = 0; bDy[q] = 0; bN[q] = 0; bF[q] = 0; bL[q] = 0; bM[q] = 0; }
      for (j = 0; j < gh; j++) for (i = 0; i < gw; i++) {
        kk = j * gw + i;
        if (!mask[kk]) continue;
        var bq = ((j / BS) | 0) * nbx + ((i / BS) | 0);
        bM[bq] = 1;
        if (!fF[(j + m) * W + i + m]) continue;
        bF[bq] = 1; bN[bq]++;
        bDx[bq] += dx ? dx[kk] : 0; bDy[bq] += dy ? dy[kk] : 0;
        var lf2 = lift ? lift[kk] : 0; if (lf2 > bL[bq]) bL[bq] = lf2;
      }
      var list = [];
      for (q = 0; q < NB; q++) {
        if (bN[q]) { bDx[q] /= bN[q] * cell; bDy[q] /= bN[q] * cell; }
        if (bF[q]) list.push(q);
      }
      // 位移场平滑（相邻小块对齐，不出条纹）
      if (!e.bTx || e.bTx.length < NB) { e.bTx = new Float32Array(NB); e.bTy = new Float32Array(NB); }
      var bTx = e.bTx, bTy = e.bTy;
      for (var sp2 = 0; sp2 < 2; sp2++) {
        for (q = 0; q < NB; q++) {
          if (!bF[q]) continue;
          var qi = q % nbx, qj = (q / nbx) | 0, sx2 = bDx[q] * 2, sy2 = bDy[q] * 2, sn = 2;
          if (qi > 0 && bF[q - 1]) { sx2 += bDx[q - 1]; sy2 += bDy[q - 1]; sn++; }
          if (qi < nbx - 1 && bF[q + 1]) { sx2 += bDx[q + 1]; sy2 += bDy[q + 1]; sn++; }
          if (qj > 0 && bF[q - nbx]) { sx2 += bDx[q - nbx]; sy2 += bDy[q - nbx]; sn++; }
          if (qj < nby - 1 && bF[q + nbx]) { sx2 += bDx[q + nbx]; sy2 += bDy[q + nbx]; sn++; }
          bTx[q] = sx2 / sn; bTy[q] = sy2 / sn;
        }
        for (q = 0; q < NB; q++) if (bF[q]) { bDx[q] = bTx[q]; bDy[q] = bTy[q]; }
      }
      list.sort(function (a, b) { return bL[a] - bL[b]; });
      var sw = (BS + 1.1) * P, swE = (BS + 3.2) * P;
      for (var li = 0; li < list.length; li++) {
        var bq2 = list[li], bi = bq2 % nbx, bj = (bq2 / nbx) | 0;
        var rcx = bi * BS + BS / 2, rcy = bj * BS + BS / 2;     // 块中心（格坐标，静止）
        var cxp = rcx + bDx[bq2], cyp = rcy + bDy[bq2];
        var ax = blockAxis(bDx, bDy, bM, nbx, nby, bi, bj, 1, 0, BS), ay = blockAxis(bDx, bDy, bM, nbx, nby, bi, bj, 0, 1, BS);
        // 折叠处的小块几乎压扁（行列式≈0）：把它撑开一点，避免退化变换（又慢又难看）
        var det = ax[0] * ay[1] - ax[1] * ay[0];
        if (det < 0.2 && det > -0.2) {
          var al2 = Math.sqrt(ax[0] * ax[0] + ax[1] * ax[1]) || 1, sg2 = det < 0 ? -1 : 1;
          var pxv = -ax[1] / al2 * 0.4 * sg2, pyv = ax[0] / al2 * 0.4 * sg2;
          var wq = (0.2 - Math.abs(det)) / 0.2;
          ay[0] += (pxv - ay[0]) * wq; ay[1] += (pyv - ay[1]) * wq;
        }
        qc.setTransform(ax[0], ax[1], ay[0], ay[1], (cxp - bx0) * P, (cyp - by0) * P);
        // 舌头外沿的小块取更大的窗口，把软边整个带上（否则方块窗口切出锯齿）
        var edgeB = (bi === 0 || !bF[bq2 - 1]) || (bi === nbx - 1 || !bF[bq2 + 1]) || (bj === 0 || !bF[bq2 - nbx]) || (bj === nby - 1 || !bF[bq2 + nbx]);
        var ww = edgeB ? swE : sw;
        qc.drawImage(e.texF, (rcx + m) * P - ww / 2, (rcy + m) * P - ww / 2, ww, ww, -ww / 2, -ww / 2, ww, ww);
      }
      qc.setTransform(1, 0, 0, 1, 0, 0);
      e.Q = Q; e.qx0 = bx0; e.qy0 = by0; e.qw = qw; e.qh = qh;
    }
    buildShadow(p, e, _ld);
  }

  var _ax = [0, 0], _ay = [0, 0];
  // 块的局部轴向量（每格多少格）：1 + 位移差
  function blockAxis(bDx, bDy, bM, nbx, nby, bi, bj, di, dj, BS) {
    var out = di ? _ax : _ay;
    var ip = bi + di, jp = bj + dj, im = bi - di, jm = bj - dj;
    var vp = ip >= 0 && jp >= 0 && ip < nbx && jp < nby && bM[jp * nbx + ip];
    var vm = im >= 0 && jm >= 0 && im < nbx && jm < nby && bM[jm * nbx + im];
    var c = bj * nbx + bi, ddx = 0, ddy = 0;
    if (vp && vm) { ddx = (bDx[jp * nbx + ip] - bDx[jm * nbx + im]) / (2 * BS); ddy = (bDy[jp * nbx + ip] - bDy[jm * nbx + im]) / (2 * BS); }
    else if (vp) { ddx = (bDx[jp * nbx + ip] - bDx[c]) / BS; ddy = (bDy[jp * nbx + ip] - bDy[c]) / BS; }
    else if (vm) { ddx = (bDx[c] - bDx[jm * nbx + im]) / BS; ddy = (bDy[c] - bDy[jm * nbx + im]) / BS; }
    out[0] = di + ddx; out[1] = dj + ddy;
    var l = Math.sqrt(out[0] * out[0] + out[1] * out[1]);
    if (l < 0.4) { if (l > 1e-4) { out[0] *= 0.4 / l; out[1] *= 0.4 / l; } else { out[0] = di * 0.4; out[1] = dj * 0.4; } }
    else if (l > 3.5) { out[0] *= 3.5 / l; out[1] *= 3.5 / l; }
    return out;
  }
  function cellPos(p, i, j, cell, out) {
    var kk = j * p.gw + i;
    out[0] = i + 0.5 + (p.dx ? p.dx[kk] : 0) / cell;
    out[1] = j + 0.5 + (p.dy ? p.dy[kk] : 0) / cell;
  }
  function validCell(p, i, j) { return i >= 0 && j >= 0 && i < p.gw && j < p.gh && p.mask[j * p.gw + i]; }
  var _pa = [0, 0], _pb = [0, 0];
  function axisVec(p, i, j, di, dj, cell) {
    var out = di ? _ax : _ay;
    var vp = validCell(p, i + di, j + dj), vm = validCell(p, i - di, j - dj);
    if (vp && vm) {
      cellPos(p, i + di, j + dj, cell, _pa); cellPos(p, i - di, j - dj, cell, _pb);
      out[0] = (_pa[0] - _pb[0]) * 0.5; out[1] = (_pa[1] - _pb[1]) * 0.5;
    } else if (vp) {
      cellPos(p, i + di, j + dj, cell, _pa); cellPos(p, i, j, cell, _pb);
      out[0] = _pa[0] - _pb[0]; out[1] = _pa[1] - _pb[1];
    } else if (vm) {
      cellPos(p, i, j, cell, _pa); cellPos(p, i - di, j - dj, cell, _pb);
      out[0] = _pa[0] - _pb[0]; out[1] = _pa[1] - _pb[1];
    } else { out[0] = di; out[1] = dj; }
    var l = Math.sqrt(out[0] * out[0] + out[1] * out[1]);
    if (l < 0.4) { var f = l > 1e-4 ? 0.4 / l : 0; if (f) { out[0] *= f; out[1] *= f; } else { out[0] = di * 0.4; out[1] = dj * 0.4; } }
    else if (l > 3.5) { out[0] *= 3.5 / l; out[1] *= 3.5 / l; }
    return out;
  }

  function dilate(f, msk, W, H, tmp) {
    tmp.set(f);
    for (var j = 0; j < H; j++) for (var i = 0; i < W; i++) {
      var q = j * W + i;
      if (msk[q]) continue;
      var s = 0, n = 0;
      for (var dj = -1; dj <= 1; dj++) for (var di = -1; di <= 1; di++) {
        var ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue;
        var qq = jj * W + ii;
        if (msk[qq]) { s += f[qq]; n++; }
      }
      if (n) tmp[q] = s / n;
    }
    f.set(tmp);
  }
  // 半径 2 的方框模糊（可原地）
  function boxR2(src, dst, W, H, tmp) {
    var i, j, q, s, a;
    for (j = 0; j < H; j++) {
      var row = j * W;
      for (i = 0; i < W; i++) {
        s = 0;
        for (a = -2; a <= 2; a++) { var ii = i + a; if (ii >= 0 && ii < W) s += src[row + ii]; }
        tmp[row + i] = s * 0.2;
      }
    }
    for (j = 0; j < H; j++) for (i = 0; i < W; i++) {
      s = 0;
      for (a = -2; a <= 2; a++) { var jj = j + a; if (jj >= 0 && jj < H) s += tmp[jj * W + i]; }
      dst[j * W + i] = s * 0.2;
    }
  }
  function blur121(src, dst, W, H, tmp) {
    var i, j;
    for (j = 0; j < H; j++) for (i = 0; i < W; i++) {
      var q = j * W + i;
      var l = i > 0 ? src[q - 1] : 0, r = i < W - 1 ? src[q + 1] : 0;
      tmp[q] = (l + 2 * src[q] + r) * 0.25;
    }
    for (j = 0; j < H; j++) for (i = 0; i < W; i++) {
      var q2 = j * W + i;
      var u = j > 0 ? tmp[q2 - W] : 0, d = j < H - 1 ? tmp[q2 + W] : 0;
      dst[q2] = (u + 2 * tmp[q2] + d) * 0.25;
    }
  }

  // 每块耳屎不随数据变化的像素级图案（扭曲的鳞片/分层/细纹、色调噪声）——只算一次
  // 都是低频、经过域扭曲的噪声，避免规则重复的"饼干/海绵"小坑
  function fbm(u, v, o) {
    return 0.55 * vn(PT, u + o, v, 255) + 0.3 * vn(PT, u * 2.03 + 17.3, v * 2.03 + o, 255) + 0.15 * vn(PT, u * 4.1 + o, v * 4.1 + 51.7, 255);
  }
  function buildStatic(e, p, ty, tw, th, P) {
    var NP = tw * th;
    var sHm = e.sHm = new Float32Array(NP), sN1 = e.sN1 = new Float32Array(NP), sTo = e.sTo = new Float32Array(NP);
    var sMul = e.sMul = new Float32Array(NP), sAdd = e.sAdd = new Float32Array(NP), sCe = e.sCe = new Float32Array(NP);
    var sCc = e.sCc = new Float32Array(NP), sRg = e.sRg = new Float32Array(NP), sGl = e.sGl = new Float32Array(NP);
    var vs = ty.vs, sd = (p.id * 131 + 17) | 0, type = p.type;
    var so = (p.id * 37.13) % 200 + 20;
    var flakes = type === 'dry' || type === 'flaky' || type === 'crust';
    for (var y = 0; y < th; y++) {
      var gy = (y + 0.5) / P;
      for (var x = 0; x < tw; x++) {
        var gx = (x + 0.5) / P;
        var pi = y * tw + x;
        // 域扭曲
        var wu = gx + 2.2 * (vn(PT, gx * 0.16 + so, gy * 0.16 + 7, 255) - 0.5);
        var wv = gy + 2.2 * (vn(PT, gx * 0.16 + 40, gy * 0.16 + so, 255) - 0.5);
        var low = fbm(wu * 0.22, wv * 0.22, so);
        // 软边：低频为主，一点点中频（不要锯齿）
        sN1[pi] = (vn(PT, wu * 0.33 + so, wv * 0.33 + 60, 255) - 0.5) * 0.2 + (vn(PT, wu * 0.9 + 9, wv * 0.9 + so, 255) - 0.5) * 0.05;
        sTo[pi] = (low - 0.5) * 0.36;
        sMul[pi] = 1; sAdd[pi] = 0; sGl[pi] = 1; sCe[pi] = 0; sCc[pi] = 0; sRg[pi] = 0;
        var ed = 9, id = 0.5, tilt = 0;
        if (flakes) {
          var vx = wu / vs, vy = wv / vs, cx = Math.floor(vx), cy = Math.floor(vy);
          var f1 = 1e9, f2 = 1e9, sx = 0, sy = 0, sid = 0;
          for (var dj = -1; dj <= 1; dj++) for (var di = -1; di <= 1; di++) {
            var ix = cx + di, iy = cy + dj;
            var fx = ix + 0.05 + 0.9 * hash2(ix, iy, sd), fy = iy + 0.05 + 0.9 * hash2(ix, iy, sd + 1);
            var ddx = vx - fx, ddy = vy - fy, dd = ddx * ddx + ddy * ddy;
            if (dd < f1) { f2 = f1; f1 = dd; sx = ddx; sy = ddy; sid = hash2(ix, iy, sd + 2); }
            else if (dd < f2) f2 = dd;
          }
          ed = (Math.sqrt(f2) - Math.sqrt(f1)) * vs;     // 到鳞片边界的距离（格）
          id = sid;
          // 每片微微倾斜（像叠在一起的鳞片），边界处形成小台阶
          var ta = sid * 6.2832;
          tilt = (sx * Math.cos(ta) + sy * Math.sin(ta)) * vs;
        }
        if (type === 'sheet') {
          // 薄膜：很浅的分层（等高台阶）+ 极淡的细纹
          var lv = low * 3.2, fl = Math.floor(lv), fr = lv - fl;
          var ter = fl + ss(0.55, 1.0, fr);
          sHm[pi] = 0.003 * ter + 0.05 * (low - 0.5) + 0.012 * (vn(PT, wu * 0.35 + so, wv * 0.35 + 3, 255) - 0.5);
          sTo[pi] = (low - 0.5) * 0.5 + (hash2(fl, 3, sd) - 0.5) * 0.16;
          var lip = ss(0.3, 0.9, fr) * (1 - ss(0.9, 1.0, fr));
          sAdd[pi] = 5 * lip;                         // 每层边缘更薄、透光（很淡）
          sGl[pi] = 0.6 + 0.9 * ss(0.3, 0.75, vn(PT, wu * 0.25 + 70, wv * 0.25 + so, 255));
        } else if (type === 'soft') {
          sHm[pi] = 0.09 * (low - 0.5) + 0.02 * (vn(PT, wu * 0.7 + so, wv * 0.7, 255) - 0.5);
          sTo[pi] = (low - 0.5) * 0.45;
          sGl[pi] = 0.7 + 0.6 * ss(0.35, 0.7, vn(PT, wu * 0.3 + 11, wv * 0.3 + so, 255));
        } else if (type === 'dry') {
          var gr = vn(PT, wu * 0.8 + so, wv * 0.8 + 31, 255) - 0.5;
          sHm[pi] = 0.016 * tilt + 0.04 * (id - 0.5) + 0.02 * gr + 0.04 * (low - 0.5) - 0.03 * (1 - ss(0, 0.35, ed));
          sTo[pi] += (id - 0.5) * 0.22;
          sMul[pi] = 0.93 + 0.12 * (fbm(wu * 0.5, wv * 0.5, so + 9) - 0.5) * 2;
          sAdd[pi] = 9 * ss(0.15, 0.35, ed) * (1 - ss(0.35, 0.7, ed)) * id;   // 鳞片翘起的薄边
          sCe[pi] = 1 - ss(0.04, 0.3, ed); sCc[pi] = 1 - ss(0.04, 0.22, ed);
        } else if (type === 'flaky') {
          sHm[pi] = 0.018 * tilt + 0.035 * id * ss(0, 0.5, ed) + 0.015 * (low - 0.5);
          sTo[pi] += (id - 0.5) * 0.35;
          sAdd[pi] = 14 * (1 - ss(0.05, 0.6, ed)) * (0.35 + 0.65 * id);      // 半透明的白边
          sGl[pi] = 0.8 + 0.6 * (1 - ss(0.05, 0.5, ed));
          sCe[pi] = (1 - ss(0.02, 0.2, ed)) * 0.5; sCc[pi] = (1 - ss(0.02, 0.15, ed)) * 0.5;
        } else {   // crust
          sHm[pi] = 0.025 * tilt + 0.05 * (low - 0.5) + 0.012 * (vn(PT, wu * 0.9 + so, wv * 0.9, 255) - 0.5);
          sRg[pi] = low * 7;
          sTo[pi] += (id - 0.5) * 0.12;
          sCe[pi] = 1 - ss(0.03, 0.2, ed); sCc[pi] = 1 - ss(0.03, 0.15, ed);
          sGl[pi] = 0.7 + 0.6 * ss(0.5, 0.8, low);
        }
      }
    }
  }
  var specLuts = {};
  function specLut(ty) {
    var key = ty.gloss + '_' + ty.shin;
    var l = specLuts[key];
    if (!l) {
      l = new Float32Array(257);
      for (var i = 0; i <= 256; i++) l[i] = ty.gloss * Math.pow(i / 255, ty.shin);
      specLuts[key] = l;
    }
    return l;
  }

  // 阴影：低分辨率（每格 1 像素），模糊后放大
  function buildShadow(p, e, ld) {
    var cell = p.cell || 4, gw = p.gw, gh = p.gh;
    var air = p.state !== 'wall';
    var mg = air ? 7 : 6;
    var x0 = e.qx0 - mg, y0 = e.qy0 - mg, sw = e.qw + 2 * mg, sh = e.qh + 2 * mg;
    if (!e.shAcc || e.shAcc.length !== sw * sh) { e.shAcc = new Float32Array(sw * sh); e.shTmp = new Float32Array(sw * sh); }
    var acc = e.shAcc; acc.fill(0);
    var sdx = -ld[0] * 0.8 + 0.35, sdy = -ld[1] * 0.8 - 0.15;   // 远离光源（略偏右上）
    var mask = p.mask, lift = p.lift, hooked = p.hooked, dx = p.dx, dy = p.dy;
    var shW = p.type === 'sheet' || p.type === 'flaky' ? 0.6 : p.type === 'soft' ? 0.85 : 0.75;   // 薄的投影淡
    for (var j = 0; j < gh; j++) for (var i = 0; i < gw; i++) {
      var kk = j * gw + i;
      if (!mask[kk]) continue;
      var lf = lift ? lift[kk] : 0;
      if (hooked && hooked[kk] && lf < 0.85) lf = 0.85;
      var off, w;
      if (air) { off = 0; w = 0.9; }
      else {
        off = 0.9 + 2.9 * lf; w = (0.45 + 0.55 * lf) * shW;
        splat(acc, sw, sh, i + 0.5 + (dx ? dx[kk] : 0) / cell - x0 - 0.5, j + 0.5 + (dy ? dy[kk] : 0) / cell - y0 - 0.5, 0.22 * shW);
      }
      var ovx = 0, ovy = 0;
      if (!air && lf > 0.02) {
        ovx = i + 0.5 - gw / 2; ovy = j + 0.5 - gh / 2;
        var ol = Math.sqrt(ovx * ovx + ovy * ovy) || 1;
        ovx = ovx / ol * lf * 2.4; ovy = ovy / ol * lf * 2.4;
      }
      var px = i + 0.5 + (dx ? dx[kk] : 0) / cell + sdx * off + ovx - x0 - 0.5;
      var py = j + 0.5 + (dy ? dy[kk] : 0) / cell + sdy * off + ovy - y0 - 0.5;
      var ix = Math.floor(px), iy = Math.floor(py);
      if (ix < 0 || iy < 0 || ix >= sw - 1 || iy >= sh - 1) continue;
      var fx = px - ix, fy = py - iy;
      var b = iy * sw + ix;
      acc[b] += w * (1 - fx) * (1 - fy); acc[b + 1] += w * fx * (1 - fy);
      acc[b + sw] += w * (1 - fx) * fy; acc[b + sw + 1] += w * fx * fy;
    }
    var tmp = e.shTmp;
    var passes = air ? 4 : 2;
    for (var ps = 0; ps < passes; ps++) boxBlur(acc, tmp, sw, sh);
    var c = (e.shC && e.shC.width >= sw && e.shC.height >= sh) ? e.shC : newCanvas(Math.ceil(sw * 1.3) + 4, Math.ceil(sh * 1.3) + 4);
    var cx = c.getContext('2d');
    if (!e.shImg || e.shImg.width !== sw || e.shImg.height !== sh) e.shImg = cx.createImageData(sw, sh);
    var img = e.shImg, d = img.data;
    var A0 = air ? 0.38 : 0.62;
    for (var q = 0; q < sw * sh; q++) {
      var v = acc[q]; if (v > 1) v = 1;
      var o = q * 4;
      d[o] = 38; d[o + 1] = 10; d[o + 2] = 5; d[o + 3] = v * A0 * 255;
    }
    cx.putImageData(img, 0, 0);
    e.shC = c; e.sx0 = x0; e.sy0 = y0; e.sw = sw; e.sh = sh;
  }
  function splat(acc, sw, sh, px, py, w) {
    var ix = Math.floor(px), iy = Math.floor(py);
    if (ix < 0 || iy < 0 || ix >= sw - 1 || iy >= sh - 1) return;
    var fx = px - ix, fy = py - iy, b = iy * sw + ix;
    acc[b] += w * (1 - fx) * (1 - fy); acc[b + 1] += w * fx * (1 - fy);
    acc[b + sw] += w * (1 - fx) * fy; acc[b + sw + 1] += w * fx * fy;
  }
  function boxBlur(a, t, W, H) {
    var i, j;
    for (j = 0; j < H; j++) for (i = 0; i < W; i++) {
      var q = j * W + i;
      t[q] = ((i > 0 ? a[q - 1] : 0) + a[q] + (i < W - 1 ? a[q + 1] : 0)) / 3;
    }
    for (j = 0; j < H; j++) for (i = 0; i < W; i++) {
      var q2 = j * W + i;
      a[q2] = ((j > 0 ? t[q2 - W] : 0) + t[q2] + (j < H - 1 ? t[q2 + W] : 0)) / 3;
    }
  }

  function pieceTransform(p) {
    ctx.setTransform(k, 0, 0, k, 0, 0);
    if (p.state !== 'wall' && p.angle) {
      ctx.translate(p.px, p.py);
      ctx.rotate(p.angle);
      ctx.translate(-p.px, -p.py);
    }
  }
  function drawPieceShadow(p, e, extraX, extraY) {
    var cell = p.cell || 4;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    if (extraX || extraY) ctx.translate(extraX, extraY);
    if (p.state !== 'wall' && p.angle) {
      ctx.translate(p.px, p.py); ctx.rotate(p.angle); ctx.translate(-p.px, -p.py);
    }
    ctx.drawImage(e.shC, 0, 0, e.sw, e.sh, p.ox + e.sx0 * cell, p.oy + e.sy0 * cell, e.sw * cell, e.sh * cell);
  }
  function drawPieceBody(p, e) {
    var cell = p.cell || 4;
    pieceTransform(p);
    var ia = typeOf(p.type).inner;
    if (ia < 1) ctx.globalAlpha = ia;
    ctx.drawImage(e.Q, 0, 0, e.qw * e.P, e.qh * e.P, p.ox + e.qx0 * cell, p.oy + e.qy0 * cell, e.qw * cell, e.qh * cell);
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- 粒子
  function handleEvents(events) {
    if (!events) return;
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (!ev) continue;
      switch (ev.t) {
        case 'debris': spawnCrumbs(ev.x, ev.y, Math.min(14, ev.n || 3), ev.type || 'dry', 1); break;
        case 'crack': spawnCrumbs(ev.x, ev.y, 2 + Math.round((ev.size || 0.5) * 5), 'crust', 0.55); break;
        case 'tear': spawnStrands(ev.x, ev.y, ev.type || typeAt(ev)); spawnCrumbs(ev.x, ev.y, 4, typeAt(ev), 0.8); break;
        case 'remove': spawnCrumbs(ev.x, ev.y, 3, typeAt(ev), 0.8); break;
        case 'detach': spawnCrumbs(ev.x, ev.y, 2, typeAt(ev), 0.7); break;
        case 'pain': painPulse = Math.min(1, Math.max(painPulse, (ev.amount || 0.3) * (ev.drum ? 1.2 : 0.8))); if (ev.drum) painDrum = 1; break;
        case 'peel': if (Math.random() < 0.06) spawnCrumbs(ev.x, ev.y, 1, typeAt(ev), 0.6); break;
      }
    }
  }
  function typeAt(ev) {
    if (ev.type) return ev.type;
    if (world && ev.id != null) {
      for (var i = 0; i < world.pieces.length; i++) if (world.pieces[i].id === ev.id) return world.pieces[i].type;
    }
    if (world && world.carryId != null) {
      for (var j = 0; j < world.pieces.length; j++) if (world.pieces[j].id === world.carryId) return world.pieces[j].type;
    }
    return 'dry';
  }
  function spawnCrumbs(x, y, n, type, scale) {
    if (!sprites[type]) type = 'dry';
    for (var i = 0; i < n; i++) {
      if (particles.length > 260) particles.shift();
      var a = Math.random() * TWO_PI, sp = 15 + Math.random() * 55;
      var life = 0.8 + Math.random() * 1.0;
      particles.push({
        k: 0, x: x + (Math.random() - 0.5) * 14, y: y + (Math.random() - 0.5) * 14,
        vx: Math.cos(a) * sp * 1.4, vy: Math.sin(a) * sp * 1.4 - 10, life: life, max: life,
        sz: (5 + Math.random() * 7) * scale, spr: sprites[type][(Math.random() * 3) | 0], type: type
      });
    }
  }
  function spawnStrands(x, y, type) {
    var t = typeOf(type);
    for (var i = 0; i < 3; i++) {
      if (particles.length > 260) particles.shift();
      var c = [0, 0, 0]; palColor(t.pal, 0.3 + Math.random() * 0.5, c);
      shadeSample(x, y, _sh3);
      c[0] *= _sh3[0]; c[1] *= _sh3[1]; c[2] *= _sh3[2];
      var a = Math.random() * TWO_PI;
      particles.push({
        k: 1, x: x, y: y, vx: Math.cos(a) * 20, vy: Math.sin(a) * 20, life: 0.6 + Math.random() * 0.4, max: 1,
        a: a, len: 6 + Math.random() * 10, bend: (Math.random() - 0.5) * 6,
        col: 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')'
      });
    }
  }
  function updateParticles(dt) {
    for (var i = particles.length - 1; i >= 0; i--) {
      var q = particles[i];
      q.life -= dt;
      if (q.life <= 0) { particles.splice(i, 1); continue; }
      // 往深处（中心）漂、略向下落，带阻尼
      var ax = (CX - q.x) * 0.35, ay = (CY - q.y) * 0.35 + 30;
      q.vx += ax * dt; q.vy += ay * dt;
      var damp = Math.max(0, 1 - 2.2 * dt);
      q.vx *= damp; q.vy *= damp;
      q.x += q.vx * dt; q.y += q.vy * dt;
    }
  }
  function drawParticles() {
    ctx.setTransform(k, 0, 0, k, 0, 0);
    for (var i = 0; i < particles.length; i++) {
      var q = particles[i];
      var f = q.life / q.max;
      var a = f < 0.4 ? f / 0.4 : 1;
      var r = Math.sqrt((q.x - CX) * (q.x - CX) + (q.y - CY) * (q.y - CY));
      var persp = 0.45 + 0.55 * Math.min(1, r / 400);
      if (q.k === 0) {
        var s = q.sz * persp * (0.7 + 0.3 * f);
        ctx.globalAlpha = a * 0.2;
        ctx.fillStyle = 'rgb(40,10,5)';
        ctx.beginPath(); ctx.arc(q.x + s * 0.2, q.y - s * 0.28, s * 0.38, 0, TWO_PI); ctx.fill();
        ctx.globalAlpha = a;
        shadeSample(q.x, q.y, _sh3);
        var lvl = Math.max(0, Math.min(4, Math.round((_sh3[0] - 0.2) / 0.16)));
        ctx.drawImage(q.spr[lvl], q.x - s / 2, q.y - s / 2, s, s);
      } else {
        ctx.globalAlpha = a * 0.85;
        ctx.strokeStyle = q.col;
        ctx.lineWidth = 0.9 * persp;
        ctx.lineCap = 'round';
        var ex = q.x + Math.cos(q.a) * q.len * persp, ey = q.y + Math.sin(q.a) * q.len * persp;
        ctx.beginPath(); ctx.moveTo(q.x, q.y);
        ctx.quadraticCurveTo((q.x + ex) / 2 - Math.sin(q.a) * q.bend, (q.y + ey) / 2 + Math.cos(q.a) * q.bend, ex, ey);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- 皮肤发红
  function updateRed(w) {
    var sr = w && w.skinRed;
    if (!sr) { redAny = false; return; }
    var sum = 0, i;
    for (i = 0; i < sr.length; i += 7) sum += sr[i] * (i + 1);
    for (i = 3; i < sr.length; i += 61) sum += sr[i] * 3.7;
    if (sum === redSum) return;
    redSum = sum;
    var d = redImg.data, any = false;
    var n = Math.min(4096, sr.length);
    for (i = 0; i < n; i++) {
      var v = sr[i]; if (v > 1) v = 1; if (v < 0) v = 0;
      if (v > 0.003) any = true;
      var o = i * 4;
      d[o] = 255; d[o + 1] = 92; d[o + 2] = 90; d[o + 3] = v * 225;
    }
    redCtx.putImageData(redImg, 0, 0);
    redAny = any;
  }

  // ---------------------------------------------------------------- 耳勺
  // 不锈钢耳勺：椭圆勺头（沿杆方向长 2*CUP_L，宽 2*CUP_W），勺头中心 = 勺尖坐标
  function drawScoop(tip) {
    var tx = tip.x, ty = tip.y, down = !!tip.down;
    var ux = tx - STEM_X, uy = ty - STEM_Y, L = Math.sqrt(ux * ux + uy * uy) || 1;
    ux /= L; uy /= L;
    var nx = -uy, ny = ux;
    var ang = Math.atan2(uy, ux);
    var sc = down ? 0.97 : 1;
    // 影子方向：远离 LED
    var sx = tx - LED_X, sy = ty - LED_Y, sl = Math.sqrt(sx * sx + sy * sy);
    if (sl < 1) { sx = 0; sy = -1; } else { sx /= sl; sy /= sl; }
    var off = down ? 3 : 13;
    var rT = Math.sqrt((tx - CX) * (tx - CX) + (ty - CY) * (ty - CY));
    var lit = 1 - 0.35 * ss(330, 480, rT);           // 越靠镜框越暗一点
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.save();
    var jx = tx - ux * CUP_L * 0.92 * sc, jy = ty - uy * CUP_L * 0.92 * sc;   // 勺颈
    // 杆从视野圆边进入（不用 clip：CPU 光栅下整圆裁剪很贵）
    var ax0 = STEM_X - CX, ay0 = STEM_Y - CY, dxs = jx - STEM_X, dys = jy - STEM_Y;
    var qa = dxs * dxs + dys * dys, qb = 2 * (ax0 * dxs + ay0 * dys), qc = ax0 * ax0 + ay0 * ay0 - (VIEW_R - 1) * (VIEW_R - 1);
    var disc = qb * qb - 4 * qa * qc, s0 = 0;
    if (disc > 0 && qa > 0) { s0 = (-qb - Math.sqrt(disc)) / (2 * qa); if (s0 < 0) s0 = 0; if (s0 > 0.98) s0 = 0.98; }
    var ex0 = STEM_X + dxs * s0, ey0 = STEM_Y + dys * s0;
    // ---- 影子
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(40,10,5,0.13)';
    ctx.lineWidth = 9;
    ctx.beginPath(); ctx.moveTo(ex0 + sx * off * 1.8, ey0 + sy * off * 1.8); ctx.lineTo(jx + sx * off, jy + sy * off); ctx.stroke();
    ctx.save();
    ctx.translate(tx + sx * off, ty + sy * off); ctx.rotate(ang); ctx.scale(1, CUP_W / CUP_L);
    var sR = CUP_L * (down ? 1.18 : 1.45);
    var sg = ctx.createRadialGradient(0, 0, 0, 0, 0, sR);
    sg.addColorStop(0, down ? 'rgba(40,10,4,0.5)' : 'rgba(40,10,4,0.28)');
    sg.addColorStop(0.62, down ? 'rgba(40,10,4,0.3)' : 'rgba(40,10,4,0.15)');
    sg.addColorStop(1, 'rgba(40,10,4,0)');
    ctx.fillStyle = sg;
    ctx.beginPath(); ctx.arc(0, 0, sR, 0, TWO_PI); ctx.fill();
    ctx.restore();
    if (down) {
      ctx.save();
      ctx.translate(tx, ty); ctx.rotate(ang);
      ctx.strokeStyle = 'rgba(80,18,12,0.3)';
      ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.ellipse(0, 0, CUP_L * sc + 1.5, CUP_W * sc + 1.5, 0, 0, TWO_PI); ctx.stroke();
      ctx.restore();
    }
    // ---- 杆：细、亮的不锈钢；近处（下方）略失焦
    var w1 = 2.6, w0 = 7.5 + (w1 - 7.5) * s0;
    var SX = ex0, SY = ey0;
    ctx.fillStyle = 'rgba(220,214,206,0.10)';
    taperPoly(SX, SY, jx, jy, nx, ny, w0 * 2.0, w1 * 1.6);
    var g0x = SX + (jx - SX) * 0.55, g0y = SY + (jy - SY) * 0.55;
    var wg = w0 * 0.55 + w1 * 0.45;
    var sgr = ctx.createLinearGradient(g0x - nx * wg, g0y - ny * wg, g0x + nx * wg, g0y + ny * wg);
    var c = function (v) { return Math.round(v * lit); };
    sgr.addColorStop(0, 'rgb(' + c(70) + ',' + c(66) + ',' + c(62) + ')');
    sgr.addColorStop(0.18, 'rgb(' + c(150) + ',' + c(145) + ',' + c(138) + ')');
    sgr.addColorStop(0.36, 'rgb(' + c(246) + ',' + c(243) + ',' + c(236) + ')');
    sgr.addColorStop(0.5, 'rgb(' + c(196) + ',' + c(190) + ',' + c(182) + ')');
    sgr.addColorStop(0.78, 'rgb(' + c(126) + ',' + c(114) + ',' + c(108) + ')');
    sgr.addColorStop(1, 'rgb(' + c(86) + ',' + c(72) + ',' + c(68) + ')');
    ctx.fillStyle = sgr;
    taperPoly(SX, SY, jx, jy, nx, ny, w0, w1);
    // 杆上的细高光线（随杆一起变细）
    ctx.fillStyle = 'rgba(255,253,246,' + (0.75 * lit).toFixed(2) + ')';
    taperPoly(SX - nx * w0 * 0.3, SY - ny * w0 * 0.3, jx - nx * w1 * 0.3, jy - ny * w1 * 0.3, nx, ny, w0 * 0.1, w1 * 0.14);
    // 暖色反光（耳道壁映在杆的另一侧）
    ctx.fillStyle = 'rgba(230,130,100,0.18)';
    taperPoly(SX + nx * w0 * 0.62, SY + ny * w0 * 0.62, jx + nx * w1 * 0.62, jy + ny * w1 * 0.62, nx, ny, w0 * 0.16, w1 * 0.2);
    // 靠镜框处渐暗
    var fl2 = Math.min(1, 46 / (Math.sqrt(qa) * (1 - s0) + 1e-3));
    var fdx = SX + (jx - SX) * fl2, fdy = SY + (jy - SY) * fl2;
    var fg = ctx.createLinearGradient(SX, SY, fdx, fdy);
    fg.addColorStop(0, 'rgba(0,0,0,0.6)'); fg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fg;
    taperPoly(SX, SY, fdx, fdy, nx, ny, w0 * 2.05, (w0 + (w1 - w0) * fl2) * 1.7);
    // ---- 勺头
    ctx.save();
    ctx.translate(tx, ty); ctx.rotate(ang); ctx.scale(sc, sc);
    var CL = CUP_L, CW = CUP_W;
    // 勺颈（杆和勺头的连接，略宽）
    ctx.fillStyle = 'rgb(' + c(176) + ',' + c(171) + ',' + c(164) + ')';
    ctx.beginPath();
    ctx.moveTo(-CL * 1.15, -w1 * 1.05); ctx.quadraticCurveTo(-CL * 0.85, -CW * 0.42, -CL * 0.6, -CW * 0.55);
    ctx.lineTo(-CL * 0.6, CW * 0.55); ctx.quadraticCurveTo(-CL * 0.85, CW * 0.42, -CL * 1.15, w1 * 1.05);
    ctx.closePath(); ctx.fill();
    // 外壳（亮钢，横向渐变：一侧亮一侧暗）
    var lg = ctx.createLinearGradient(0, -CW, 0, CW);
    lg.addColorStop(0, 'rgb(' + c(92) + ',' + c(88) + ',' + c(84) + ')');
    lg.addColorStop(0.14, 'rgb(' + c(214) + ',' + c(210) + ',' + c(202) + ')');
    lg.addColorStop(0.3, 'rgb(' + c(255) + ',' + c(253) + ',' + c(248) + ')');
    lg.addColorStop(0.52, 'rgb(' + c(164) + ',' + c(158) + ',' + c(150) + ')');
    lg.addColorStop(0.78, 'rgb(' + c(116) + ',' + c(104) + ',' + c(98) + ')');
    lg.addColorStop(1, 'rgb(' + c(72) + ',' + c(64) + ',' + c(60) + ')');
    ctx.fillStyle = lg;
    ctx.beginPath(); ctx.ellipse(0, 0, CL, CW, 0, 0, TWO_PI); ctx.fill();
    // 内凹勺窝：更暗，映着暖色的耳道壁
    var bx = CL * 0.06, by = CW * 0.06;
    var bg2 = ctx.createRadialGradient(bx - CL * 0.1, by + CW * 0.2, 1, bx, by, CL * 0.82);
    bg2.addColorStop(0, 'rgb(' + c(62) + ',' + c(52) + ',' + c(50) + ')');
    bg2.addColorStop(0.5, 'rgb(' + c(96) + ',' + c(82) + ',' + c(78) + ')');
    bg2.addColorStop(0.82, 'rgb(' + c(150) + ',' + c(138) + ',' + c(130) + ')');
    bg2.addColorStop(1, 'rgb(' + c(200) + ',' + c(192) + ',' + c(184) + ')');
    ctx.fillStyle = bg2;
    ctx.beginPath(); ctx.ellipse(bx, by, CL * 0.8, CW * 0.74, 0, 0, TWO_PI); ctx.fill();
    ctx.fillStyle = 'rgba(226,128,100,0.22)';
    ctx.beginPath(); ctx.ellipse(bx - CL * 0.12, by + CW * 0.28, CL * 0.5, CW * 0.3, 0, 0, TWO_PI); ctx.fill();
    // 勺窝远端内壁迎着 LED 的大高光（柔）+ 一个锐利小亮点
    var hx = CL * 0.42, hy = -CW * 0.18;
    var hg = ctx.createRadialGradient(hx, hy, 0, hx, hy, CL * 0.42);
    hg.addColorStop(0, 'rgba(255,253,246,0.95)');
    hg.addColorStop(0.35, 'rgba(255,248,236,0.5)');
    hg.addColorStop(1, 'rgba(255,248,236,0)');
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.ellipse(hx, hy, CL * 0.42, CW * 0.34, 0, 0, TWO_PI); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,252,0.95)';
    ctx.beginPath(); ctx.ellipse(hx + CL * 0.05, hy - CW * 0.04, CL * 0.11, CW * 0.07, -0.3, 0, TWO_PI); ctx.fill();
    // 近端内壁的弱反光
    ctx.fillStyle = 'rgba(255,240,226,0.22)';
    ctx.beginPath(); ctx.ellipse(-CL * 0.45, CW * 0.2, CL * 0.18, CW * 0.3, 0.3, 0, TWO_PI); ctx.fill();
    // 勺沿细亮线
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = 'rgba(255,252,244,' + (0.85 * lit).toFixed(2) + ')';
    ctx.beginPath(); ctx.ellipse(bx, by, CL * 0.8 + 0.6, CW * 0.74 + 0.6, 0, -Math.PI * 0.95, Math.PI * 0.15); ctx.stroke();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = 'rgba(70,60,56,0.5)';
    ctx.beginPath(); ctx.ellipse(0, 0, CL - 0.4, CW - 0.4, 0, Math.PI * 0.2, Math.PI * 0.85); ctx.stroke();
    if (down) {
      ctx.fillStyle = 'rgba(30,12,8,0.12)';
      ctx.beginPath(); ctx.ellipse(0, 0, CL, CW, 0, 0, TWO_PI); ctx.fill();
    }
    ctx.restore();
    ctx.restore();
  }
  function taperPoly(x0, y0, x1, y1, nx, ny, w0, w1) {
    ctx.beginPath();
    ctx.moveTo(x0 + nx * w0, y0 + ny * w0);
    ctx.lineTo(x1 + nx * w1, y1 + ny * w1);
    ctx.lineTo(x1 - nx * w1, y1 - ny * w1);
    ctx.lineTo(x0 - nx * w0, y0 - ny * w0);
    ctx.closePath(); ctx.fill();
  }

  // ---------------------------------------------------------------- 每帧绘制
  function draw(w, tip, t) {
    if (w) world = w;
    if (!bgCanvas) genBackground(levelSeed);
    tip = tip || (world && world.tip) || { x: 500, y: 760, down: false };
    t = t || 0;
    var dt = lastT == null ? 1 / 60 : Math.min(0.05, Math.max(0, t - lastT));
    lastT = t; frameNo++;
    updateParticles(dt);
    painPulse *= Math.exp(-dt * 2.6);
    painDrum *= Math.exp(-dt * 2.0);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bgCanvas, 0, 0, S, S);

    ctx.setTransform(k, 0, 0, k, 0, 0);

    // 发红
    updateRed(world);
    if (redAny) {
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(redCanvas, 0, 0, 1000, 1000);
      ctx.globalCompositeOperation = 'source-over';
    }

    var pieces = world ? world.pieces : [];
    var air = [];
    var ents = [];
    var i, p, e;
    for (i = 0; i < pieces.length; i++) {
      p = pieces[i];
      if (p.state === 'removed') { if (cache[p.id]) delete cache[p.id]; continue; }
      e = getEntry(p);
      if (p.state === 'wall') ents.push(p, e);
      else air.push(p, e);
    }
    // 墙上耳屎：先全部影子，再本体
    for (i = 0; i < ents.length; i += 2) drawPieceShadow(ents[i], ents[i + 1], 0, 0);
    for (i = 0; i < ents.length; i += 2) drawPieceBody(ents[i], ents[i + 1]);
    drawParticles();

    // 被带走 / 掉落中的耳屎（离开墙面，有投影）
    for (i = 0; i < air.length; i += 2) {
      p = air[i]; e = air[i + 1];
      var cell = p.cell || 4;
      var cxw = p.ox + p.gw * cell / 2, cyw = p.oy + p.gh * cell / 2;
      var ddx = cxw - LED_X, ddy = cyw - LED_Y, dl = Math.sqrt(ddx * ddx + ddy * ddy) || 1;
      var so = p.state === 'falling' ? 9 : 17;
      drawPieceShadow(p, e, ddx / dl * so, ddy / dl * so);
      drawPieceBody(p, e);
    }

    // 暗角 + 镜框（耳勺在镜头前、被 LED 照亮，画在暗角之上，自己按位置略压暗）
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(vignCanvas, 0, 0);
    drawScoop(tip);
    // 疼痛：视野边缘一下暗红
    var pv = Math.max(painPulse, (world && world.pain ? world.pain * 0.35 : 0));
    if (pv > 0.01) {
      ctx.setTransform(k, 0, 0, k, 0, 0);
      var pa = Math.min(1, pv);
      var pg = ctx.createRadialGradient(CX, CY, 170, CX, CY, VIEW_R);
      pg.addColorStop(0, 'rgba(190,20,15,0)');
      pg.addColorStop(0.6, 'rgba(190,20,15,' + (0.22 * pa).toFixed(3) + ')');
      pg.addColorStop(1, 'rgba(190,20,15,' + (0.7 * pa).toFixed(3) + ')');
      ctx.fillStyle = pg;
      ctx.beginPath(); ctx.arc(CX, CY, VIEW_R, 0, TWO_PI); ctx.fill();
    }
    // 颗粒噪声
    if (grainPattern) {
      var gx = (hash2(frameNo, 1, 3) * 128) | 0, gy = (hash2(frameNo, 2, 5) * 128) | 0;
      ctx.setTransform(1, 0, 0, 1, gx, gy);
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.09;
      ctx.fillStyle = grainPattern;
      ctx.fillRect(-gx, -gy, S, S);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function snapshot() {
    var c = newCanvas(S, S);
    c.getContext('2d').drawImage(canvas, 0, 0);
    return c;
  }

  return {
    init: init,
    resize: resize,
    setLevel: setLevel,
    draw: draw,
    handleEvents: handleEvents,
    snapshot: snapshot,
    // 额外（便于游戏/测试）
    getSize: function () { return { css: cssSize, dpr: dprUsed, px: S }; },
    clearParticles: function () { particles.length = 0; painPulse = 0; }
  };
})();
if (typeof module !== 'undefined') module.exports = Renderer;
