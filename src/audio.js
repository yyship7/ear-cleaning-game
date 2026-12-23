/* audio.js — 挖耳屎小游戏音效。全部 WebAudio 合成（噪声 + 滤波 + 包络），没有音频文件。
   全局：Sfx。API：unlock() handleEvents(events) update(dt, tip) setMuted(bool) play(name)
   额外（game.js 可选调用）：stopAmbient()
   没有 AudioContext 时所有调用都安全返回。 */
var Sfx = (function () {
  'use strict';

  var ctx = null;          // AudioContext（unlock 时懒创建）
  var master = null;       // 静音开关用的总音量
  var bus = null;          // 所有声音进这里 → 低通 → 压缩 → master
  var muted = false;
  var noiseBuf = null, brownBuf = null, clickBufs = [];
  var loops = null;        // 持续音：scrape / grit / hiss
  var ambient = null;      // 耳道里闷闷的底噪
  var voices = 0, MAX_VOICES = 56;

  // 持续音状态
  var scrapeSeen = false, scrapeTarget = 0, gritTarget = 0, scrapeSpeed = 0;
  var scrapeCur = 0, gritCur = 0;
  var peelTarget = 0, peelCur = 0, peelSeenT = -1;
  var gritAcc = 0, peelAcc = 0, pryAcc = 0;
  var lastPain = -10, lastDebris = -10, lastPry = -10;
  var starIdx = 0, lastStar = -10;
  var clock = 0;           // 自己累计的时间（秒），用于限速，不依赖 ctx

  function rnd(a, b) { return a + Math.random() * (b - a); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function vib(ms) { try { if (navigator && navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }
  function T() { return ctx ? ctx.currentTime : 0; }
  function live() { return !!(ctx && bus && ctx.state !== 'closed'); }

  // ---------- 缓冲区 ----------
  function makeBuffers() {
    var sr = ctx.sampleRate, n = Math.floor(sr * 2), i;
    noiseBuf = ctx.createBuffer(1, n, sr);
    var d = noiseBuf.getChannelData(0);
    for (i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;

    // 棕噪声（低沉的底噪）
    brownBuf = ctx.createBuffer(1, n, sr);
    var b = brownBuf.getChannelData(0), last = 0, peak = 0;
    for (i = 0; i < n; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      b[i] = last; if (Math.abs(last) > peak) peak = Math.abs(last);
    }
    var norm = peak > 0 ? 0.9 / peak : 1;
    // 首尾交叉淡化，循环无咔哒
    var fade = Math.floor(sr * 0.05);
    for (i = 0; i < n; i++) {
      var w = 1;
      if (i < fade) w = i / fade; else if (i > n - fade) w = (n - i) / fade;
      b[i] *= norm * (0.5 + 0.5 * w);
    }

    // 小噼啪：几毫秒的衰减脉冲，有的带两三个微尖峰（更"脆"）
    clickBufs = [];
    for (var k = 0; k < 8; k++) {
      var len = Math.floor(sr * rnd(0.002, 0.011));
      var cb = ctx.createBuffer(1, len, sr), c = cb.getChannelData(0);
      var spikes = 1 + (k % 3);
      for (var s = 0; s < spikes; s++) {
        var off = Math.floor(s * len * 0.28), amp = 1 / (1 + s * 0.7);
        var tau = len * rnd(0.12, 0.3);
        for (i = off; i < len; i++) c[i] += (Math.random() * 2 - 1) * amp * Math.exp(-(i - off) / tau);
      }
      clickBufs.push(cb);
    }
  }

  // ---------- 节点小工具 ----------
  function track(src) {
    voices++;
    src.onended = function () { voices = Math.max(0, voices - 1); try { src.disconnect(); } catch (e) {} };
  }
  function filt(type, freq, q) {
    var f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q != null) f.Q.value = q; return f;
  }
  function gainNode(v) { var g = ctx.createGain(); g.gain.value = v; return g; }
  // 包络：起音 a 秒到 peak，再指数衰减 d 秒
  function env(g, t, peak, a, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  // 一个噼啪
  function crackle(t, amp, fLo, fHi) {
    if (!live() || voices >= MAX_VOICES || !clickBufs.length) return;
    var src = ctx.createBufferSource();
    src.buffer = clickBufs[(Math.random() * clickBufs.length) | 0];
    src.playbackRate.value = rnd(0.75, 1.5);
    var bp = filt('bandpass', rnd(fLo || 2200, fHi || 6500), rnd(1.2, 4));
    var g = gainNode(amp * rnd(0.55, 1));
    src.connect(bp); bp.connect(g); g.connect(bus);
    track(src);
    src.start(t);
  }

  // 噪声一击（带滤波和包络）
  function noiseHit(t, type, freq, q, peak, a, d, sweepTo) {
    if (!live() || voices >= MAX_VOICES) return;
    var src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    var f = filt(type, freq, q);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + a + d);
    var g = ctx.createGain();
    env(g, t, peak, a, d);
    src.connect(f); f.connect(g); g.connect(bus);
    track(src);
    src.start(t, Math.random() * 1.5);
    src.stop(t + a + d + 0.05);
  }

  // 正弦一击（带下滑音高），过低通
  function toneHit(t, f0, f1, peak, a, d, lp, type) {
    if (!live() || voices >= MAX_VOICES) return;
    var o = ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + a + d);
    var g = ctx.createGain();
    env(g, t, peak, a, d);
    var out = g;
    if (lp) { var l = filt('lowpass', lp, 0.7); g.connect(l); out = l; }
    o.connect(g); out.connect(bus);
    track(o);
    o.start(t);
    o.stop(t + a + d + 0.05);
  }

  // 柔和的木琴/马林巴式拨音（UI）
  function pluck(t, freq, amp, dur) {
    toneHit(t, freq, freq, amp, 0.005, dur, 3200);
    toneHit(t, freq * 3.98, freq * 3.98, amp * 0.12, 0.003, dur * 0.25, 5000);
    toneHit(t, freq * 2, freq * 2, amp * 0.08, 0.004, dur * 0.5, 4000);
  }

  function makeLoop(freq, q, type) {
    var src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    var f = filt(type || 'bandpass', freq, q);
    var g = gainNode(0);
    src.connect(f); f.connect(g); g.connect(bus);
    src.start(0, Math.random() * 1.8);
    return { src: src, f: f, g: g };
  }

  function build() {
    master = gainNode(muted ? 0 : 1);
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 14; comp.ratio.value = 4;
    comp.attack.value = 0.003; comp.release.value = 0.18;
    var soft = filt('lowpass', 9500, 0.5);   // 削掉刺耳的高频
    var hp = filt('highpass', 35, 0.5);       // 去直流/超低频
    bus = gainNode(0.9);
    bus.connect(hp); hp.connect(soft); soft.connect(comp); comp.connect(master); master.connect(ctx.destination);

    makeBuffers();

    // 持续音：刮擦沙沙（2–6kHz）、颗粒感（中频）、剥离的"嘶"（高频）
    var scrape = makeLoop(3400, 0.6);
    var sh = filt('highshelf', 6000, null); sh.gain.value = -6;
    try { scrape.f.disconnect(); scrape.f.connect(sh); sh.connect(scrape.g); } catch (e) {}
    loops = {
      scrape: scrape,
      grit: makeLoop(1700, 1.4),
      hiss: makeLoop(5200, 1.1)
    };
  }

  function startAmbient() {
    if (!live() || ambient) return;
    var src = ctx.createBufferSource();
    src.buffer = brownBuf; src.loop = true;
    var lp = filt('lowpass', 260, 0.6);
    var g = gainNode(0);
    src.connect(lp); lp.connect(g); g.connect(bus);
    src.start(0, Math.random() * 1.5);
    // 极轻的低频"嗡"，像耳朵被堵住时听到的自己的血流
    var o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 52;
    var og = gainNode(0.22);
    var lfo = ctx.createOscillator(); lfo.frequency.value = 0.9;
    var lg = gainNode(0.1);
    lfo.connect(lg); lg.connect(og.gain);
    o.connect(og); og.connect(g);
    o.start(); lfo.start();
    var t = T();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.05, t + 1.5);
    ambient = { src: src, g: g, o: o, lfo: lfo };
  }
  function stopAmbient() {
    if (!ambient) return;
    var a = ambient; ambient = null;
    try {
      var t = T();
      a.g.gain.cancelScheduledValues(t);
      a.g.gain.setValueAtTime(a.g.gain.value, t);
      a.g.gain.linearRampToValueAtTime(0, t + 0.8);
      a.src.stop(t + 0.9); a.o.stop(t + 0.9); a.lfo.stop(t + 0.9);
    } catch (e) {}
  }

  // ---------- 各种事件声 ----------
  function sCrack(size) {
    var t = T() + 0.005, s = clamp(size == null ? 0.5 : size, 0, 1);
    noiseHit(t, 'bandpass', rnd(1900, 2600), 1.1, 0.32 + 0.3 * s, 0.001, 0.035);
    noiseHit(t, 'highpass', 3500, 0.7, 0.12 + 0.1 * s, 0.001, 0.015);
    toneHit(t, 280, 120, 0.12 + 0.1 * s, 0.002, 0.05, 900);
    var n = 3 + Math.round(4 * s);
    for (var i = 0; i < n; i++) crackle(t + 0.02 + Math.pow(Math.random(), 1.6) * 0.22, 0.28 * (1 - i / (n + 1)), 1800, 6000);
    vib(10 + Math.round(5 * s));
  }
  function sTear(cells) {
    var t = T() + 0.005, n = 10 + Math.min(14, Math.round((cells || 10) / 8));
    for (var i = 0; i < n; i++) {
      var u = i / n;
      crackle(t + u * u * 0.06 + u * 0.08 + Math.random() * 0.01, 0.3 * (1 - u * 0.6), 2500, 7000);
    }
    noiseHit(t, 'bandpass', 4200, 1.3, 0.1, 0.02, 0.12, 6500);
  }
  function sDetach(whole, cells) {
    var t = T() + 0.005;
    if (whole) {
      // 整片：更饱满的"啵" + 细碎尾巴
      toneHit(t, 160, 58, 0.36, 0.004, 0.16, 520);
      toneHit(t, 320, 115, 0.1, 0.003, 0.09, 900);
      noiseHit(t, 'lowpass', 420, 0.8, 0.16, 0.002, 0.07);
      for (var i = 0; i < 9; i++) crackle(t + 0.04 + Math.random() * 0.26, 0.2 * (1 - i / 10), 2200, 6000);
      vib(15);
    } else {
      toneHit(t, 190, 85, 0.24, 0.003, 0.09, 600);
      noiseHit(t, 'lowpass', 380, 0.8, 0.1, 0.002, 0.05);
      for (var j = 0; j < 3; j++) crackle(t + 0.02 + Math.random() * 0.12, 0.14, 2200, 6000);
      vib(9);
    }
  }
  function sRemove(cells, whole) {
    var t = T() + 0.005;
    var k = clamp((cells || 50) / 600, 0, 1);
    var base = 430 + 200 * k;
    toneHit(t, base * 1.55, base, 0.2, 0.003, 0.07, 2200);
    toneHit(t + 0.004, base * 2.1, base * 1.4, 0.05, 0.003, 0.05, 3000);
    noiseHit(t + 0.01, 'bandpass', 700, 0.9, 0.06 + (whole ? 0.02 : 0), 0.08, 0.22, 2600);
  }
  function sDrop() {
    var t = T() + 0.005;
    toneHit(t, 210, 140, 0.14, 0.002, 0.06, 500);
    noiseHit(t, 'lowpass', 300, 0.7, 0.05, 0.001, 0.04);
  }
  function sPain(amount, drum) {
    if (clock - lastPain < 0.4) return;
    lastPain = clock;
    var t = T() + 0.005, a = clamp(amount == null ? 0.5 : amount, 0, 1);
    var f0 = drum ? 62 : 78;
    toneHit(t, f0, f0 * 0.72, 0.22 + 0.2 * a, 0.01, drum ? 0.32 : 0.22, 260);
    noiseHit(t, 'lowpass', 160, 0.6, 0.1 + 0.08 * a, 0.01, 0.18);
    vib(30);
  }
  function sDebris(n) {
    if (clock - lastDebris < 0.06) return;
    lastDebris = clock;
    var t = T() + 0.005, m = clamp(n || 1, 1, 4);
    for (var i = 0; i < m; i++) crackle(t + Math.random() * 0.08, 0.035, 4500, 8000);
  }
  function sPry(amount) {
    pryAcc += clamp(amount || 0, 0, 1) * 6;
    if (pryAcc >= 1 && clock - lastPry > 0.05) {
      pryAcc = 0; lastPry = clock;
      crackle(T() + 0.005, 0.07, 1800, 4500);
    }
  }

  // ---------- 公开 API ----------
  function unlock() {
    try {
      if (ctx) {
        if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
        return;
      }
      var AC = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
      if (!AC) return;
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { ctx = new AC(); }
      build();
      // iOS：放一个无声的 buffer 解锁
      var sb = ctx.createBuffer(1, 1, ctx.sampleRate);
      var s = ctx.createBufferSource(); s.buffer = sb; s.connect(ctx.destination); s.start(0);
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
    } catch (e) {
      ctx = null; bus = null; loops = null;
    }
  }

  function handleEvents(events) {
    if (!events || !events.length) return;
    try {
      for (var i = 0; i < events.length; i++) {
        var ev = events[i]; if (!ev) continue;
        switch (ev.t) {
          case 'scrape': {
            var sp = Math.max(0, ev.speed || 0);
            var v = Math.pow(clamp(sp / 900, 0, 1), 0.7);
            var w = ev.onWax ? v : 0;
            if (!scrapeSeen) { scrapeTarget = v; gritTarget = w; scrapeSpeed = sp; }
            else { scrapeTarget = Math.max(scrapeTarget, v); gritTarget = Math.max(gritTarget, w); scrapeSpeed = Math.max(scrapeSpeed, sp); }
            scrapeSeen = true;
            break;
          }
          case 'peel':
            peelTarget = Math.max(peelTarget, Math.max(0, ev.rate || 0));
            peelSeenT = clock;
            break;
          case 'pry': if (live()) sPry(ev.amount); break;
          case 'crack': if (live()) sCrack(ev.size); else vib(12); break;
          case 'tear': if (live()) sTear(ev.cells); break;
          case 'detach': if (live()) sDetach(!!ev.whole, ev.cells); else vib(ev.whole ? 15 : 9); break;
          case 'remove': if (live()) sRemove(ev.cells, !!ev.whole); break;
          case 'drop': if (live()) sDrop(); break;
          case 'pain':
            if (live()) sPain(ev.amount, !!ev.drum);
            else if (clock - lastPain >= 0.4) { lastPain = clock; vib(30); }
            break;
          case 'debris': if (live()) sDebris(ev.n); break;
        }
      }
    } catch (e) {}
  }

  function update(dt, tip) {
    dt = Math.max(0, Math.min(dt || 0, 0.1));
    clock += dt;
    try {
      var down = !tip || tip.down !== false;
      if (!scrapeSeen || !down) { scrapeTarget = 0; gritTarget = 0; }
      if (clock - peelSeenT > 0.12 || !down) peelTarget = 0;

      // 平滑：起得快，收得稍慢
      var ka = Math.min(1, dt * 28), kr = Math.min(1, dt * 9);
      scrapeCur += (scrapeTarget - scrapeCur) * (scrapeTarget > scrapeCur ? ka : kr);
      gritCur += (gritTarget - gritCur) * (gritTarget > gritCur ? ka : kr);
      var peelNorm = clamp(peelTarget / 40, 0, 1);
      peelCur += (peelNorm - peelCur) * (peelNorm > peelCur ? ka : Math.min(1, dt * 7));

      if (live() && loops) {
        var t = T();
        loops.scrape.g.gain.setTargetAtTime(scrapeCur * 0.2, t, 0.025);
        loops.scrape.f.frequency.setTargetAtTime(2600 + 1800 * scrapeCur, t, 0.05);
        loops.grit.g.gain.setTargetAtTime(gritCur * 0.1, t, 0.025);
        loops.hiss.g.gain.setTargetAtTime(peelCur * 0.07, t, 0.03);

        // 在耳屎上刮：稀疏的小颗粒噼啪（更"沙"）
        if (gritCur > 0.03) {
          gritAcc += dt * (4 + scrapeSpeed / 45) * gritCur;
          var g = 0;
          while (gritAcc >= 1 && g < 3) { gritAcc -= 1; g++; crackle(t + Math.random() * dt, 0.06 + 0.06 * gritCur, 2500, 7000); }
          if (gritAcc > 3) gritAcc = 0;
        }
        // 剥离：细碎噼啪流，密度跟剥离速度
        if (peelCur > 0.01) {
          var dens = 14 + peelTarget * 3.2;
          if (dens > 130) dens = 130;
          peelAcc += dt * dens * clamp(peelCur * 1.5, 0, 1);
          var c = 0;
          while (peelAcc >= 1 && c < 6) {
            peelAcc -= 1; c++;
            crackle(t + Math.random() * dt, 0.1 + 0.16 * peelCur, 2000, 7500);
          }
          if (peelAcc > 6) peelAcc = 0;
        }
      }
    } catch (e) {}
    scrapeSeen = false;
  }

  function setMuted(m) {
    muted = !!m;
    try { if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : 1, T(), 0.03); } catch (e) {}
  }

  function play(name) {
    try {
      if (name === 'start') { startAmbient(); }
      if (name === 'win' || name === 'fail') { stopAmbient(); }
      if (!live()) return;
      var t = T() + 0.01;
      switch (name) {
        case 'start':
          pluck(t, 392, 0.16, 0.5);
          pluck(t + 0.11, 523.25, 0.15, 0.7);
          break;
        case 'win':
          pluck(t, 523.25, 0.15, 0.6);
          pluck(t + 0.12, 659.25, 0.15, 0.6);
          pluck(t + 0.24, 783.99, 0.15, 0.7);
          pluck(t + 0.38, 1046.5, 0.14, 1.1);
          break;
        case 'star': {
          if (clock - lastStar > 1.4) starIdx = 0;
          lastStar = clock;
          var notes = [783.99, 880, 1046.5, 1174.66];
          pluck(t, notes[Math.min(starIdx, notes.length - 1)], 0.14, 0.8);
          starIdx++;
          break;
        }
        case 'click':
          toneHit(t, 950, 820, 0.06, 0.002, 0.035, 2500);
          break;
        case 'fail':
          pluck(t, 329.63, 0.13, 0.6);
          pluck(t + 0.18, 261.63, 0.12, 0.9);
          toneHit(t, 90, 65, 0.1, 0.01, 0.3, 240);
          break;
      }
    } catch (e) {}
  }

  // 切到后台时暂停声音
  try {
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', function () {
        try {
          if (!ctx) return;
          if (document.hidden) { if (ctx.suspend) ctx.suspend(); }
          else if (ctx.resume) ctx.resume();
        } catch (e) {}
      });
    }
  } catch (e) {}

  return {
    unlock: unlock,
    handleEvents: handleEvents,
    update: update,
    setMuted: setMuted,
    play: play,
    stopAmbient: function () { try { stopAmbient(); } catch (e) {} },
    get muted() { return muted; }
  };
})();
