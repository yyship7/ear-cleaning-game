/* game.js — 挖耳屎小游戏主逻辑：主循环、输入、关卡、计分、界面。
   依赖（先加载）：WaxPhysics（physics.js）、Renderer（render.js）、Sfx（audio.js）。
   只暴露一个全局：EarGame（调试/测试用）。 */
(function () {
  'use strict';

  var W = window, D = document;
  var LS_KEY = 'waerxi.save.v1';
  var CX = 500, CY = 500, TIP_MAX_R = 490;
  var TIP_START = { x: 500, y: 760 };
  var WIN_FRACTION = 0.03;
  var PAIN_FAIL_HOLD = 0.6;     // 疼痛满了持续多少秒算失败
  var PAIN_SMALL = 1.5;         // 疼痛积分（∫pain dt，秒）低于它算"几乎不疼"
  var PAIN_HEAVY = 6.0;         // 高于它减一星
  var END_DELAY = 0.7;          // 清干净后再播一会儿取出动画

  // ---------------------------------------------------------------------------
  // 关卡（手工设计）。用极坐标摆放：r 距中心，deg 角度（屏幕坐标，0°=右，90°=下）。
  // o: {e: 拉长比, a: 't' 沿圆周 | 'r' 沿半径 | 数字(度), c: 卷边 0..1}
  function P(type, r, deg, size, o) {
    var a = deg * Math.PI / 180;
    var p = { type: type, x: Math.round(CX + r * Math.cos(a)), y: Math.round(CY + r * Math.sin(a)), size: size };
    if (o) {
      if (o.e) p.elong = o.e;
      if (o.a != null) {
        var ad = o.a === 't' ? deg + 90 : o.a === 'r' ? deg : o.a;
        p.angle = Math.round(((ad % 180) * Math.PI / 180) * 1000) / 1000;
      }
      if (o.c != null) p.curl = o.c;
    }
    return p;
  }

  var LEVELS = [
    { name: '第一片', par: 45, hint: '按住拖动，从翘起的边撬进去',
      pieces: [P('sheet', 300, 60, 180, { e: 1.3, a: 't', c: 0.75 })] },

    { name: '两片薄膜', par: 70, hint: '从边缘慢慢撬起，整片拉下来最舒服',
      pieces: [
        P('sheet', 300, -35, 150, { e: 1.2, a: 't', c: 0.6 }),
        P('sheet', 290, 165, 140, { e: 1.3, a: 'r', c: 0.55 }),
        P('flaky', 330, 75, 80)
      ] },

    { name: '干耳屎', par: 70, hint: '干的容易碎，下手轻一点',
      pieces: [
        P('dry', 290, -100, 95),
        P('dry', 320, -5, 100, { e: 1.3, a: 't' }),
        P('dry', 300, 115, 85),
        P('dry', 380, 200, 70),
        P('dry', 220, 50, 60)
      ] },

    { name: '皮屑堆', par: 80, hint: '碎皮屑粘得浅，一点点刮下来',
      pieces: [
        P('flaky', 330, -75, 80),
        P('flaky', 375, -28, 70),
        P('flaky', 320, 15, 85, { e: 1.3, a: 't' }),
        P('flaky', 225, -40, 60),
        P('flaky', 410, 45, 55),
        P('flaky', 300, 160, 90),
        P('flaky', 250, 225, 60)
      ] },

    { name: '软耳屎', par: 85, hint: '软的粘得牢，慢慢拉会被拉长',
      pieces: [
        P('soft', 290, -120, 110, { e: 1.4, a: 'r' }),
        P('soft', 310, 30, 120),
        P('soft', 330, 150, 100, { e: 1.2, a: 't' })
      ] },

    { name: '什么都有', par: 100, hint: '不同的耳屎，手感不一样',
      pieces: [
        P('sheet', 300, -50, 150, { e: 1.2, a: 't', c: 0.5 }),
        P('dry', 300, 70, 90),
        P('flaky', 330, 170, 80),
        P('soft', 285, -150, 100, { e: 1.2, a: 'r' }),
        P('flaky', 410, 20, 60)
      ] },

    { name: '硬痂', par: 100, hint: '硬痂要来回多刮几下',
      pieces: [
        P('crust', 300, -90, 130),
        P('crust', 310, 50, 110, { e: 1.2, a: 't' }),
        P('flaky', 370, 165, 70)
      ] },

    { name: '硬的软的', par: 120, hint: '先刮裂硬痂，再从裂缝撬起来',
      pieces: [
        P('crust', 320, -40, 130),
        P('soft', 300, 85, 110, { e: 1.3, a: 't' }),
        P('crust', 290, 185, 100),
        P('soft', 360, -125, 80),
        P('dry', 220, 135, 55)
      ] },

    { name: '碎碎的', par: 130, hint: '小块很多，耐心一点',
      pieces: [
        P('dry', 210, -90, 55), P('flaky', 300, -70, 60), P('dry', 400, -95, 55),
        P('flaky', 260, -20, 55), P('dry', 380, -40, 60), P('flaky', 330, 15, 60),
        P('dry', 420, 50, 50), P('flaky', 250, 70, 55), P('dry', 340, 100, 60),
        P('flaky', 280, 150, 60), P('dry', 400, 170, 55), P('flaky', 230, 205, 55),
        P('dry', 360, 225, 60), P('flaky', 300, 265, 55)
      ] },

    { name: '深处', par: 110, hint: '靠近鼓膜了，小心别碰中间',
      pieces: [
        P('dry', 190, -90, 55), P('flaky', 188, -30, 55), P('dry', 192, 30, 55),
        P('flaky', 188, 90, 55), P('dry', 190, 150, 55), P('soft', 192, 210, 55),
        P('sheet', 340, -60, 110, { e: 1.2, a: 't', c: 0.5 }),
        P('flaky', 360, 120, 70)
      ] },

    { name: '大扫除', par: 160, hint: '全都清干净',
      pieces: [
        P('sheet', 310, -45, 160, { e: 1.25, a: 't', c: 0.6 }),
        P('crust', 300, 60, 120),
        P('soft', 300, 165, 110, { e: 1.3, a: 'r' }),
        P('dry', 300, -135, 80),
        P('dry', 220, 110, 60),
        P('flaky', 410, 15, 60),
        P('flaky', 410, 225, 70),
        P('flaky', 200, -90, 55)
      ] },

    { name: '陈年老耳屎', par: 220, hint: '陈年老耳屎，慢慢来',
      pieces: [
        P('sheet', 320, -60, 170, { e: 1.2, a: 't', c: 0.65 }),
        P('sheet', 330, 140, 130, { e: 1.3, a: 'r', c: 0.5 }),
        P('crust', 310, 40, 140),
        P('crust', 320, -155, 100),
        P('soft', 340, 255, 100, { e: 1.2, a: 't' }),
        P('soft', 205, 90, 70),
        P('dry', 420, -15, 60),
        P('dry', 420, 90, 55),
        P('flaky', 205, -100, 60),
        P('flaky', 210, -10, 55),
        P('flaky', 205, 175, 55),
        P('dry', 190, 220, 55),
        P('flaky', 435, -105, 50)
      ] }
  ];

  // ---------------------------------------------------------------------------
  // 存档
  var save = { best: {}, sens: 1, muted: false, endlessBest: 0 };
  function loadSave() {
    try {
      var raw = W.localStorage && W.localStorage.getItem(LS_KEY);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && typeof o === 'object') {
          if (o.best && typeof o.best === 'object') save.best = o.best;
          if (typeof o.sens === 'number') save.sens = o.sens;
          if (typeof o.muted === 'boolean') save.muted = o.muted;
          if (typeof o.endlessBest === 'number') save.endlessBest = o.endlessBest;
        }
      }
    } catch (e) {}
  }
  function writeSave() {
    try { if (W.localStorage) W.localStorage.setItem(LS_KEY, JSON.stringify(save)); } catch (e) {}
  }

  // ---------------------------------------------------------------------------
  // 状态
  var mode = 'menu';            // 'menu' | 'level' | 'endless'
  var phase = 'menu';           // 'menu' | 'play' | 'paused' | 'ending' | 'result' | 'fail'
  var levelIdx = 0, endlessRound = 1, endlessBase = 1;
  var def = null, world = null, seed = 0;
  var tip = { x: TIP_START.x, y: TIP_START.y, down: false };
  var elapsed = 0, painSec = 0, painFullT = 0, endT = 0, t = 0;
  var beforeSnap = null, afterSnap = null, needBefore = false;
  var counts = { tears: 0, whole: 0, removed: 0, detach: 0 };
  var canvasCss = 300, dpr = 1;
  var lastNow = 0;
  var sessionTips = { carry: 0, drop: 0, crack: 0 };
  var levelFlags = {};
  var errT = -10;

  // DOM
  var $ = function (id) { return D.getElementById(id); };
  var el = {};

  // ---------------------------------------------------------------------------
  // 小工具
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function fmtTime(s) {
    s = Math.max(0, Math.floor(s));
    return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  }
  function rng(s) {
    s = (s >>> 0) || 1;
    return function () { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }
  function sfx(fn, a, b) {
    try { if (W.Sfx && typeof W.Sfx[fn] === 'function') W.Sfx[fn](a, b); } catch (e) {}
  }
  function hasSheet(d) {
    if (!d || !d.pieces) return false;
    for (var i = 0; i < d.pieces.length; i++) if (d.pieces[i].type === 'sheet') return true;
    return false;
  }
  function reduceMotion() {
    try { return W.matchMedia && W.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }
  function safeSnapshot() {
    try { return (W.Renderer && Renderer.snapshot) ? Renderer.snapshot() : null; } catch (e) { return null; }
  }
  function copyCanvas(src) {
    if (!src) return null;
    try {
      var c = D.createElement('canvas');
      c.width = src.width || 1; c.height = src.height || 1;
      var g = c.getContext && c.getContext('2d');
      if (!g) return src;
      g.drawImage(src, 0, 0);
      return c;
    } catch (e) { return src; }
  }

  // ---------------------------------------------------------------------------
  // 提示语
  var hint = { base: '', timer: 0, prio: 0, last: {} };
  function setHintText(text, kind) {
    if (!el.hintTxt) return;
    if (el.hintTxt.textContent !== text) el.hintTxt.textContent = text;
    el.hint.className = kind || '';
  }
  function baseHint(text) {
    hint.base = text || ''; hint.timer = 0; hint.prio = 0;
    setHintText(hint.base, '');
  }
  // 临时提示：dur 秒后回到关卡提示。prio 高的会压住低的。cool：同一句的冷却时间。
  function tipHint(text, kind, dur, prio, cool) {
    prio = prio || 1;
    var now = t, last = hint.last[text];
    if (cool && last != null && now - last < cool) return;
    if (hint.timer > 0 && prio < hint.prio) return;
    hint.last[text] = now;
    hint.timer = dur || 2.5; hint.prio = prio;
    setHintText(text, kind || 'tip');
  }
  function updateHint(dt) {
    if (hint.timer > 0) {
      hint.timer -= dt;
      if (hint.timer <= 0) { hint.prio = 0; setHintText(hint.base, ''); }
    }
  }

  // ---------------------------------------------------------------------------
  // 关卡流程
  function levelTitle() {
    if (mode === 'endless') return '无尽 · 第 ' + endlessRound + ' 局';
    return '第 ' + (levelIdx + 1) + ' 关 · ' + (def && def.name || '');
  }

  function estimatePar(d) {
    var s = 20;
    for (var i = 0; i < d.pieces.length; i++) {
      var p = d.pieces[i], k = { sheet: 0.18, dry: 0.16, flaky: 0.12, soft: 0.2, crust: 0.3 }[p.type] || 0.18;
      s += 6 + (p.size || 80) * k;
    }
    return Math.round(s / 5) * 5;
  }

  function endlessDifficulty(round) { return clamp((round - 1) / 12, 0, 1); }

  // 物理模块没有 randomLevel 时的后备随机关卡
  function fallbackRandomLevel(sd, diff) {
    var r = rng(sd * 2654435761), types = ['flaky', 'dry', 'sheet', 'soft', 'crust'];
    var n = 3 + Math.round(diff * 8), pieces = [], tries = 0;
    while (pieces.length < n && tries++ < 400) {
      var tmax = Math.min(types.length, 2 + Math.floor(diff * 4) + 1);
      var type = types[Math.floor(r() * tmax)];
      var size = Math.round(55 + r() * (60 + diff * 60));
      var rad = 170 + size / 2 + r() * (440 - 170 - size / 2);
      if (rad > 440) rad = 440;
      var p = P(type, rad, r() * 360, size, type === 'sheet' ? { e: 1.2, a: 't', c: 0.5 } : null);
      var ok = true;
      for (var i = 0; i < pieces.length; i++) {
        var q = pieces[i], dx = p.x - q.x, dy = p.y - q.y;
        if (Math.sqrt(dx * dx + dy * dy) < (p.size + q.size) * 0.6 + 12) { ok = false; break; }
      }
      if (ok) pieces.push(p);
    }
    return { pieces: pieces };
  }

  function makeEndlessDef(round) {
    var sd = endlessBase + round * 7919;
    var d = null;
    try {
      if (W.WaxPhysics && typeof WaxPhysics.randomLevel === 'function') d = WaxPhysics.randomLevel(sd, endlessDifficulty(round));
    } catch (e) { d = null; }
    if (!d || !d.pieces || !d.pieces.length) d = fallbackRandomLevel(sd, endlessDifficulty(round));
    var out = {};
    for (var k in d) if (Object.prototype.hasOwnProperty.call(d, k)) out[k] = d[k];
    out.name = '无尽 · 第 ' + round + ' 局';
    out.hint = d.hint || (round === 1 ? '无尽模式：一局比一局多' : '慢慢来，整片取出最解压');
    out.par = d.par || estimatePar(out);
    return { def: out, seed: sd };
  }

  function begin(d, sd) {
    def = d; seed = sd;
    world = WaxPhysics.createWorld(d, sd);
    if (!world.events) world.events = [];
    try { Renderer.setLevel(world, sd); } catch (e) { logErr(e); }
    tip.x = TIP_START.x; tip.y = TIP_START.y; tip.down = false;
    clearPointers();
    elapsed = 0; painSec = 0; painFullT = 0; endT = 0;
    counts = { tears: 0, whole: 0, removed: 0, detach: 0 };
    levelFlags = {};
    beforeSnap = null; afterSnap = null; needBefore = true;
    for (var k = 0; k < starTimers.length; k++) clearTimeout(starTimers[k]);
    starTimers = [];
    el.name.textContent = levelTitle();
    hud.clean = -1; hud.pain = -1; hud.time = -1; hud.hot = null;
    updateHUD(true);
    baseHint(d.hint || '');
    phase = 'play';
    show(null);
    sfx('play', 'start');
    lastNow = 0;
    if (W.Plat) { Plat.levelStart(mode === 'endless' ? endlessRound : levelIdx + 1, mode); Plat.play(); }
  }

  function startLevel(i) {
    mode = 'level';
    levelIdx = clamp(i | 0, 0, LEVELS.length - 1);
    begin(LEVELS[levelIdx], 1000 + levelIdx * 37);
  }
  function startEndless(round, keepBase) {
    mode = 'endless';
    if (!keepBase) endlessBase = ((Date.now() >>> 3) & 0xfffff) + 1;
    endlessRound = Math.max(1, round | 0);
    var e = makeEndlessDef(endlessRound);
    begin(e.def, e.seed);
  }
  function restart() {
    if (mode === 'endless') startEndless(endlessRound, true);
    else startLevel(levelIdx);
  }
  function firstUncleared() {
    for (var i = 0; i < LEVELS.length; i++) if (!save.best[i]) return i;
    return 0;
  }

  function pause() {
    if (phase !== 'play') return;
    phase = 'paused';
    if (W.Plat) Plat.stop();
    clearPointers();
    syncSettingsUI();
    show('scr-pause');
  }
  function resume() {
    if (phase !== 'paused') return;
    phase = 'play';
    lastNow = 0;
    show(null);
    if (W.Plat) Plat.play();
  }
  function toMenu(screen) {
    phase = 'menu'; mode = 'menu';
    if (W.Plat) { Plat.stop(); Plat.levelQuit(); }
    clearPointers();
    sfx('stopAmbient');
    if (screen === 'scr-select') buildSelect();
    show(screen || 'scr-start');
  }

  // ---------------------------------------------------------------------------
  // 计分
  function calcStars(time, pain, sheets, d) {
    var par = d.par || estimatePar(d);
    var stars = 1;
    if (time <= 2 * par) stars = 2;
    var sheetOk = !hasSheet(d) || sheets >= 1;
    if (time <= par && pain < PAIN_SMALL && sheetOk) stars = 3;
    if (pain > PAIN_HEAVY) stars = Math.max(1, stars - 1);
    return stars;
  }
  function painWord(p) {
    if (p < 0.3) return '无';
    if (p < PAIN_SMALL) return '轻微';
    if (p < PAIN_HEAVY) return '有点疼';
    return '很疼';
  }

  function finishWin() {
    afterSnap = safeSnapshot();
    phase = 'result';
    if (W.Plat) Plat.stop();
    clearPointers();
    var st = world.stats || {};
    var sheets = typeof st.wholeSheets === 'number' ? st.wholeSheets : counts.whole;
    var tears = typeof st.tears === 'number' ? st.tears : counts.tears;
    var stars = calcStars(elapsed, painSec, sheets, def);
    if (W.Plat) Plat.levelEnd(true, { stars: stars });
    var note = '';
    if (mode === 'level') {
      var prev = save.best[levelIdx] || 0;
      if (stars > prev) { save.best[levelIdx] = stars; if (prev) note = '新纪录！'; }
      writeSave();
    } else {
      if (endlessRound > (save.endlessBest || 0)) { save.endlessBest = endlessRound; note = '无尽最高：第 ' + endlessRound + ' 局'; writeSave(); }
    }
    sfx('play', 'win');
    showResult({ stars: stars, time: elapsed, sheets: sheets, tears: tears, pain: painSec, note: note });
  }

  function finishFail() {
    phase = 'fail';
    if (W.Plat) { Plat.stop(); Plat.levelEnd(false); }
    clearPointers();
    sfx('play', 'fail');
    syncRevive();
    show('scr-fail');
  }
  // 平台版：看完广告接着挖，进度保留，每局一次。网站版没有 Plat，按钮一直不出现
  function syncRevive() { if (el.revive) el.revive.hidden = !(W.Plat && Plat.canReward && !levelFlags.revived); }
  function revive() {
    if (phase !== 'fail' || !W.Plat || levelFlags.revived) return;
    Plat.reward('revive', function () {
      if (phase !== 'fail') return;
      levelFlags.revived = true;
      world.pain = 0; painFullT = 0;
      tip.x = TIP_START.x; tip.y = TIP_START.y; tip.down = false;
      phase = 'play'; lastNow = 0;
      show(null); updateHUD(true);
      Plat.levelRevive(); Plat.play();
    });
  }
  function goNext() {
    if (mode === 'endless') startEndless(endlessRound + 1, true);
    else if (levelIdx < LEVELS.length - 1) startLevel(levelIdx + 1);
    else startEndless(1);
  }

  // ---------------------------------------------------------------------------
  // 事件 → 提示 / 计数
  var PRAISE = ['整片取出！', '完美，一整片', '太舒服了', '干净利落'];
  function reactEvents(evs) {
    if (world && world.strain > 0.72 && world.flapId != null) tipHint('慢一点，快断了', 'warn', 1.2, 2, 1.5);
    for (var i = 0; i < evs.length; i++) {
      var ev = evs[i]; if (!ev) continue;
      switch (ev.t) {
        case 'tear':
          counts.tears++;
          tipHint('慢慢拉，整片才不会断', 'tip', 2.8, 2, 4);
          break;
        case 'pain':
          if (ev.drum) tipHint('别碰中间的鼓膜，很疼', 'warn', 2.2, 3, 1.5);
          else if ((ev.amount || 0) > 0.05) tipHint('太快了，会疼', 'warn', 2, 3, 2);
          break;
        case 'detach':
          counts.detach++;
          if (sessionTips.carry < 2 || (mode === 'level' && levelIdx === 0 && !levelFlags.carry)) {
            sessionTips.carry++; levelFlags.carry = true;
            tipHint('拖到边缘外取出', 'tip', 3.5, 2);
          }
          break;
        case 'remove':
          counts.removed++;
          if (ev.whole) {
            counts.whole++;
            if ((ev.cells || 0) > 200 || piecesType(ev.id) === 'sheet') tipHint(PRAISE[(counts.whole - 1) % PRAISE.length], 'tip', 1.8, 1);
          }
          break;
        case 'drop':
          if (sessionTips.drop < 2) { sessionTips.drop++; tipHint('带着耳屎别松手，会掉回去', 'tip', 2.8, 2); }
          break;
        case 'crack':
          if (!levelFlags.crack && sessionTips.crack < 2 && hasType('crust')) {
            levelFlags.crack = true; sessionTips.crack++;
            tipHint('裂开了，从裂缝撬起来', 'tip', 2.5, 1);
          }
          break;
      }
    }
  }
  function piecesType(id) {
    if (!world || !world.pieces) return null;
    for (var i = 0; i < world.pieces.length; i++) if (world.pieces[i].id === id) return world.pieces[i].type;
    return null;
  }
  function hasType(ty) {
    if (!def || !def.pieces) return false;
    for (var i = 0; i < def.pieces.length; i++) if (def.pieces[i].type === ty) return true;
    return false;
  }

  // ---------------------------------------------------------------------------
  // HUD
  var hud = { clean: -1, pain: -1, time: -1, hot: null };
  function updateHUD(force, remKnown) {
    if (!world) return;
    var rem = 1;
    if (typeof remKnown === 'number') rem = remKnown;
    else { try { rem = WaxPhysics.remainingFraction(world); } catch (e) {} }
    var clean = clamp(Math.floor((1 - rem) * 100 + 1e-6), 0, 100);
    if (rem < WIN_FRACTION) clean = 100;
    if (force || clean !== hud.clean) {
      hud.clean = clean;
      el.cleanFill.style.width = clean + '%';
      el.cleanTxt.textContent = clean + '%';
    }
    var pain = Math.round(clamp(world.pain || 0, 0, 1) * 100);
    if (force || pain !== hud.pain) { hud.pain = pain; el.painFill.style.width = pain + '%'; }
    var hot = pain > 60;
    if (force || hot !== hud.hot) { hud.hot = hot; el.mPain.classList.toggle('hot', hot); }
    var sec = Math.floor(elapsed);
    if (force || sec !== hud.time) { hud.time = sec; el.time.textContent = fmtTime(sec); }
  }

  // ---------------------------------------------------------------------------
  // 主循环
  function tick(dt) {
    var playing = phase === 'play';
    var input = { x: tip.x, y: tip.y, down: playing && tip.down };
    WaxPhysics.step(world, input, dt);
    var evs = world.events || (world.events = []);
    try { Renderer.handleEvents(evs); } catch (e) { logErr(e); }
    sfx('handleEvents', evs);
    reactEvents(evs);
    evs.length = 0;
    sfx('update', dt, input);
    try { Renderer.draw(world, input, t); } catch (e) { logErr(e); }
    if (needBefore) { beforeSnap = safeSnapshot(); needBefore = false; }

    if (playing) {
      elapsed += dt;
      painSec += clamp(world.pain || 0, 0, 1) * dt;
      var rem = WaxPhysics.remainingFraction(world);
      if (rem < WIN_FRACTION && world.carryId == null) {
        phase = 'ending'; endT = END_DELAY; tip.down = false;
      } else if ((world.pain || 0) >= 0.999) {
        painFullT += dt;
        if (painFullT > PAIN_FAIL_HOLD) { updateHUD(); finishFail(); return; }
      } else painFullT = 0;
      updateHUD(false, rem);
    } else if (phase === 'ending') {
      endT -= dt;
      updateHUD();
      if (endT <= 0) finishWin();
    }
  }

  function frame(now) {
    W.requestAnimationFrame(frame);
    if (typeof now !== 'number') now = Date.now();
    var dt = lastNow ? (now - lastNow) / 1000 : 1 / 60;
    lastNow = now;
    if (!(dt > 0)) dt = 0;
    if (dt > 1 / 30) dt = 1 / 30;
    t += dt;
    try {
      if ((phase === 'play' || phase === 'ending') && world) tick(dt);
      else sfx('update', dt, { x: tip.x, y: tip.y, down: false });
      updateHint(dt);
    } catch (e) { logErr(e); }
  }

  function logErr(e) {
    if (t - errT > 2) { errT = t; try { console.error('[挖耳屎]', e); } catch (x) {} }
  }

  // ---------------------------------------------------------------------------
  // 输入：整个舞台都是触控区，相对拖动（像触控板）
  var pointers = {}, activeId = null, hover = null;
  function isUI(target) {
    return !!(target && target.closest && target.closest('button, input, label, a, select, .screen'));
  }
  function moveTip(dx, dy) {
    var k = (1000 / Math.max(1, canvasCss)) * (save.sens || 1);
    tip.x += dx * k; tip.y += dy * k;
    var ox = tip.x - CX, oy = tip.y - CY, r = Math.sqrt(ox * ox + oy * oy);
    if (r > TIP_MAX_R) { tip.x = CX + ox / r * TIP_MAX_R; tip.y = CY + oy / r * TIP_MAX_R; }
  }
  function refreshDown() { tip.down = activeId != null && phase === 'play'; }
  function clearPointers() {
    for (var id in pointers) { try { el.stage.releasePointerCapture(+id); } catch (e) {} }
    pointers = {}; activeId = null; hover = null; tip.down = false;
  }
  function onDown(e) {
    sfx('unlock');
    if (isUI(e.target)) return;
    if (e.cancelable) e.preventDefault();
    if (phase !== 'play') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (activeId == null) activeId = e.pointerId;
    try { el.stage.setPointerCapture(e.pointerId); } catch (x) {}
    hover = null;
    refreshDown();
  }
  function onMove(e) {
    var p = pointers[e.pointerId];
    if (p) {
      if (e.cancelable) e.preventDefault();
      var dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (e.pointerId === activeId && phase === 'play') moveTip(dx, dy);
      return;
    }
    // 鼠标悬停（没按键）也能移动勺尖，但不接触
    if (e.pointerType === 'mouse' && !e.buttons && phase === 'play' && !isUI(e.target)) {
      if (hover) moveTip(e.clientX - hover.x, e.clientY - hover.y);
      hover = { x: e.clientX, y: e.clientY };
    } else hover = null;
  }
  function onUp(e) {
    if (!pointers[e.pointerId]) return;
    delete pointers[e.pointerId];
    try { el.stage.releasePointerCapture(e.pointerId); } catch (x) {}
    if (activeId === e.pointerId) {
      activeId = null;
      for (var id in pointers) { activeId = +id; break; }
    }
    if (e.pointerType === 'mouse') hover = { x: e.clientX, y: e.clientY };
    refreshDown();
  }

  // ---------------------------------------------------------------------------
  // 界面
  var SCREENS = ['scr-start', 'scr-select', 'scr-pause', 'scr-result', 'scr-fail'];
  function show(id) {
    for (var i = 0; i < SCREENS.length; i++) {
      var s = $(SCREENS[i]); if (s) s.classList.toggle('on', SCREENS[i] === id);
    }
    if (id) {
      var first = $(id).querySelector('.btn-primary, button');
      if (first && first.focus && !('ontouchstart' in W)) { try { first.focus({ preventScroll: true }); } catch (e) {} }
    }
  }

  function starsHTML(n) {
    var s = '';
    for (var i = 0; i < 3; i++) s += i < n ? '<b>★</b>' : '☆';
    return s;
  }
  function buildSelect() {
    var g = el.selGrid; g.innerHTML = '';
    var total = 0;
    for (var i = 0; i < LEVELS.length; i++) {
      var b = save.best[i] || 0; total += b;
      var btn = D.createElement('button');
      btn.type = 'button';
      btn.className = 'lvl' + (b ? ' done' : '');
      btn.setAttribute('data-act', 'level');
      btn.setAttribute('data-i', String(i));
      btn.setAttribute('aria-label', '第 ' + (i + 1) + ' 关 ' + LEVELS[i].name + '，' + b + ' 星');
      btn.innerHTML = '<span class="n">' + (i + 1) + '</span><span class="nm"></span><span class="st">' + starsHTML(b) + '</span>';
      btn.querySelector('.nm').textContent = LEVELS[i].name;
      g.appendChild(btn);
    }
    el.selTotal.textContent = '★ ' + total + ' / ' + (LEVELS.length * 3);
    el.selEndless.textContent = save.endlessBest ? '无尽模式 · 最高第 ' + save.endlessBest + ' 局' : '无尽模式';
  }

  var STAR_SVG = '<svg class="star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.85 6.03 6.6.8-4.87 4.53 1.27 6.53L12 17.3l-5.85 3.19 1.27-6.53L2.55 9.43l6.6-.8z"/></svg>';
  var starTimers = [];
  function showResult(r) {
    el.rTitle.textContent = mode === 'endless' ? '第 ' + endlessRound + ' 局 · 清理完成' : (def.name + ' · 清理完成');
    el.rBest.textContent = r.note || '';
    // 星星
    for (var k = 0; k < starTimers.length; k++) clearTimeout(starTimers[k]);
    starTimers = [];
    el.rStars.innerHTML = STAR_SVG + STAR_SVG + STAR_SVG;
    el.rStars.setAttribute('aria-label', r.stars + ' 星');
    var nodes = el.rStars.querySelectorAll('.star');
    var rm = reduceMotion();
    for (var i = 0; i < 3; i++) {
      if (i >= r.stars) continue;
      (function (n, idx) {
        if (rm) { n.classList.add('on'); return; }
        starTimers.push(setTimeout(function () { n.classList.add('on'); sfx('play', 'star'); }, 450 + idx * 300));
      })(nodes[i], i);
    }
    // 前后对比
    el.cmpAfter.innerHTML = ''; el.cmpBefore.innerHTML = '';
    var a = copyCanvas(afterSnap), b = copyCanvas(beforeSnap);
    if (a && a.nodeType === 1) el.cmpAfter.appendChild(a);
    if (b && b.nodeType === 1) el.cmpBefore.appendChild(b);
    setSplit(50);
    // 数据
    el.rStats.innerHTML = '';
    var items = [[fmtTime(r.time), '用时'], [r.sheets, '整片取出'], [r.tears, '撕断'], [painWord(r.pain), '疼痛']];
    for (var j = 0; j < items.length; j++) {
      var d = D.createElement('div');
      var bb = D.createElement('b'); bb.textContent = String(items[j][0]);
      var sp = D.createElement('span'); sp.textContent = items[j][1];
      d.appendChild(bb); d.appendChild(sp); el.rStats.appendChild(d);
    }
    el.rNext.textContent = mode === 'endless' ? '下一局' : (levelIdx < LEVELS.length - 1 ? '下一关' : '无尽模式');
    show('scr-result');
  }

  function setSplit(pct) {
    pct = clamp(+pct || 0, 0, 100);
    var clip = 'inset(0 ' + (100 - pct) + '% 0 0)';
    el.cmpBefore.style.clipPath = clip;
    el.cmpBefore.style.webkitClipPath = clip;
    el.cmpDiv.style.left = pct + '%';
    if (+el.cmpRange.value !== Math.round(pct)) el.cmpRange.value = String(Math.round(pct));
  }
  function bindCompare() {
    var dragging = null;
    function pos(e) {
      var r = el.cmp.getBoundingClientRect();
      if (!r.width) return 50;
      return (e.clientX - r.left) / r.width * 100;
    }
    el.cmp.addEventListener('pointerdown', function (e) {
      dragging = e.pointerId;
      try { el.cmp.setPointerCapture(e.pointerId); } catch (x) {}
      setSplit(pos(e));
      if (e.cancelable) e.preventDefault();
    });
    el.cmp.addEventListener('pointermove', function (e) { if (dragging === e.pointerId) setSplit(pos(e)); });
    var end = function (e) { if (dragging === e.pointerId) dragging = null; };
    el.cmp.addEventListener('pointerup', end);
    el.cmp.addEventListener('pointercancel', end);
    el.cmpRange.addEventListener('input', function () { setSplit(el.cmpRange.value); });
  }

  function syncSettingsUI() {
    el.mute.setAttribute('aria-pressed', save.muted ? 'true' : 'false');
    el.mute.setAttribute('aria-label', save.muted ? '打开声音' : '静音');
    el.pSound.textContent = save.muted ? '关' : '开';
    el.pSens.value = String(save.sens);
    el.pSensVal.textContent = (+save.sens).toFixed(1) + '×';
  }
  function setMuted(m) {
    save.muted = !!m;
    sfx('setMuted', save.muted);
    syncSettingsUI();
    writeSave();
  }

  function onAction(act, btn) {
    if (act !== 'toggle-sound') sfx('play', 'click');
    switch (act) {
      case 'start': startLevel(firstUncleared()); break;
      case 'select': toMenu('scr-select'); break;
      case 'home': toMenu('scr-start'); break;
      case 'endless': startEndless(1); break;
      case 'level': startLevel(+btn.getAttribute('data-i')); break;
      case 'resume': resume(); break;
      case 'restart': restart(); break;
      case 'retry': restart(); break;
      case 'next':
        if (W.Plat) Plat.next(goNext); else goNext();
        break;
      case 'revive': revive(); break;
      case 'toggle-sound': setMuted(!save.muted); sfx('play', 'click'); break;
    }
  }

  // ---------------------------------------------------------------------------
  // 布局
  var layoutQueued = false;
  function layout() {
    layoutQueued = false;
    var vw = el.view.clientWidth || 0, vh = el.view.clientHeight || 0;
    var s = Math.floor(Math.min(vw - 8, vh));
    if (!(s > 0)) s = Math.floor(Math.min(W.innerWidth || 320, (W.innerHeight || 480) - 140));
    s = Math.max(160, s);
    dpr = Math.min(W.devicePixelRatio || 1, 2);
    if (s * dpr > 1440) dpr = Math.max(1, 1440 / s);   // 电脑大屏：限制画布像素，保持流畅
    if (s !== canvasCss || !layout.done) {
      canvasCss = s;
      el.canvas.style.width = s + 'px';
      el.canvas.style.height = s + 'px';
      try { Renderer.resize(s, dpr); } catch (e) { logErr(e); }
      layout.done = true;
    }
  }
  function queueLayout() {
    if (layoutQueued) return;
    layoutQueued = true;
    W.requestAnimationFrame(layout);
  }

  // ---------------------------------------------------------------------------
  // 启动
  var started = false;
  function start(data) {
    if (started) return;
    started = true;
    if (!data || typeof data !== 'object') data = (W.claude && W.claude.hot && W.claude.hot.data) || {};

    loadSave();
    if (data.best && typeof data.best === 'object') save.best = data.best;
    if (typeof data.sens === 'number') save.sens = clamp(data.sens, 0.5, 2);
    if (typeof data.muted === 'boolean') save.muted = data.muted;
    save.sens = clamp(+save.sens || 1, 0.5, 2);

    el.stage = $('stage'); el.view = $('view'); el.canvas = $('cv');
    el.hint = $('hint'); el.hintTxt = $('hint-txt');
    el.name = $('hud-name'); el.time = $('hud-time');
    el.cleanFill = $('hud-clean-fill'); el.cleanTxt = $('hud-clean-txt');
    el.painFill = $('hud-pain-fill'); el.mPain = $('m-pain');
    el.revive = $('f-revive');
    if (W.Plat) Plat.onChange(syncRevive);
    el.mute = $('btn-mute'); el.pause = $('btn-pause');
    el.selGrid = $('sel-grid'); el.selTotal = $('sel-total'); el.selEndless = $('sel-endless');
    el.pSound = $('p-sound'); el.pSens = $('p-sens'); el.pSensVal = $('p-sens-val');
    el.rTitle = $('r-title'); el.rStars = $('r-stars'); el.rBest = $('r-best'); el.rStats = $('r-stats'); el.rNext = $('r-next');
    el.cmp = $('cmp'); el.cmpAfter = $('cmp-after-wrap'); el.cmpBefore = $('cmp-before'); el.cmpDiv = $('cmp-div'); el.cmpRange = $('cmp-range');

    try { Renderer.init(el.canvas, { dpr: Math.min(W.devicePixelRatio || 1, 2) }); } catch (e) { logErr(e); }
    layout();

    // 输入
    el.stage.addEventListener('pointerdown', onDown, { passive: false });
    el.stage.addEventListener('pointermove', onMove, { passive: false });
    el.stage.addEventListener('pointerup', onUp);
    el.stage.addEventListener('pointercancel', onUp);
    el.stage.addEventListener('lostpointercapture', function (e) { if (pointers[e.pointerId]) onUp(e); });
    el.stage.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') hover = null; });
    // 第一次触碰任何地方都解锁声音（包括菜单按钮）
    D.addEventListener('pointerdown', function () { sfx('unlock'); }, true);

    // 防止滚动、缩放、长按菜单、选中文字
    var stopIfStage = function (e) { if (!(e.target && e.target.closest && e.target.closest('.screen'))) { if (e.cancelable) e.preventDefault(); } };
    D.addEventListener('touchmove', stopIfStage, { passive: false });
    D.addEventListener('touchstart', function (e) { if (e.touches && e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
    D.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    D.addEventListener('selectstart', function (e) { if (!(e.target && e.target.closest && e.target.closest('input'))) e.preventDefault(); });
    D.addEventListener('dblclick', function (e) { e.preventDefault(); }, { passive: false });
    D.addEventListener('gesturestart', function (e) { e.preventDefault(); });

    // 按钮
    D.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('[data-act]');
      if (b) { onAction(b.getAttribute('data-act'), b); }
    });
    el.pause.addEventListener('click', function () { sfx('play', 'click'); pause(); });
    el.mute.addEventListener('click', function () { sfx('unlock'); setMuted(!save.muted); });
    el.pSens.addEventListener('input', function () {
      save.sens = clamp(parseFloat(el.pSens.value) || 1, 0.5, 2);
      el.pSensVal.textContent = save.sens.toFixed(1) + '×';
      writeSave();
    });
    D.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        if (phase === 'play') pause(); else if (phase === 'paused') resume();
      }
    });

    bindCompare();
    W.addEventListener('resize', queueLayout);
    W.addEventListener('orientationchange', queueLayout);
    if (W.visualViewport) W.visualViewport.addEventListener('resize', queueLayout);
    D.addEventListener('visibilitychange', function () { if (D.hidden) pause(); });
    W.addEventListener('blur', function () { clearPointers(); });

    sfx('setMuted', save.muted);
    syncSettingsUI();
    buildSelect();

    // 热重载：保存少量状态（不保存 world）
    try {
      if (W.claude && W.claude.hot && typeof W.claude.hot.snapshot === 'function') {
        W.claude.hot.snapshot(function () {
          return { level: mode === 'endless' ? endlessRound : levelIdx, mode: mode, best: save.best, sens: save.sens, muted: save.muted };
        });
      }
    } catch (e) {}

    if (data.mode === 'level' && typeof data.level === 'number') startLevel(data.level);
    else if (data.mode === 'endless' && typeof data.level === 'number') startEndless(data.level);
    else show('scr-start');

    W.requestAnimationFrame(frame);
  }

  function boot() {
    var hot = window.claude?.hot;
    hot?.ready ? hot.ready(start) : start(hot?.data ?? {});
  }

  // 调试 / 测试接口
  W.EarGame = {
    levels: LEVELS,
    get phase() { return phase; },
    get mode() { return mode; },
    get world() { return world; },
    get tip() { return tip; },
    get levelIndex() { return levelIdx; },
    get canvasSize() { return canvasCss; },
    startLevel: function (i) { startLevel(i); },
    startEndless: function (r) { startEndless(r || 1); },
    pause: pause, resume: resume,
    calcStars: calcStars
  };

  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
