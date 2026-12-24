/* plat.js：平台层。只在“平台包”里加载，网站版没有它，游戏里的 window.Plat 判断都会跳过。
 * window.__PLAT = { platform: 'crazygames' | 'playgama' | 'none' | 'demo', keys: [存档键名], version: 版本号 }，由 portal/build.mjs 写入。
 * 负责：初始化平台 SDK → 换上平台存档 → 启动游戏；通关间隙广告、自愿看的奖励广告；放广告时停游戏、关声音。
 * 还负责记关卡进度（第几关、用时、过没过），只发给 Playgama 自带的统计，不含任何个人信息；其他平台不发。
 * 'demo' 用假广告走一遍流程，只用来自测，不要上传。
 */
(function () {
  'use strict';
  var W = window, D = document, C = W.__PLAT || { platform: 'none', keys: [] };
  var RULE = { minLevels: 2, minGap: 180 };          // 至少玩完 2 关、距上一条广告 180 秒，才放间隙广告
  var INIT_LIMIT = 6000, OPEN_LIMIT = 12000;         // SDK 起不来或广告迟迟不开，都不能卡住玩家
  var now = function () { return Date.now() / 1000; };
  function quiet(fn) { try { return fn(); } catch (e) { return undefined; } }

  // ---------------------------------------------------------------- 停游戏、关声音（不用改各个游戏）
  var frozen = false, blocks = {}, waiting = [], ctxs = [];
  var realRaf = W.requestAnimationFrame.bind(W);
  W.requestAnimationFrame = function (cb) {
    return realRaf(function run(t) { if (frozen) waiting.push(cb); else cb(t); });
  };
  var AC = W.AudioContext || W.webkitAudioContext;
  if (AC) {
    var realResume = AC.prototype.resume;
    AC.prototype.resume = function () {
      if (ctxs.indexOf(this) < 0) ctxs.push(this);
      return isMuted() ? Promise.resolve() : realResume.call(this);
    };
    var Wrapped = function (o) { var c = o ? new AC(o) : new AC(); ctxs.push(c); if (isMuted()) quiet(function () { c.suspend(); }); return c; };
    Wrapped.prototype = AC.prototype;
    if (W.AudioContext) W.AudioContext = Wrapped;
    if (W.webkitAudioContext) W.webkitAudioContext = Wrapped;
  }
  function isMuted() { return !!(blocks.ad || blocks.pause || blocks.mute); }
  var shield = null;
  function setBlock(name, on) {
    if (!!blocks[name] === !!on) return;
    blocks[name] = !!on;
    ctxs.forEach(function (c) {
      if (c.state === 'closed') return;
      quiet(function () { var p = isMuted() ? c.suspend() : (!D.hidden && realResume.call(c)); if (p && p.catch) p.catch(function () {}); });
    });
    frozen = !!(blocks.ad || blocks.pause);
    if (frozen && !shield && D.body) {
      shield = D.createElement('div');
      shield.style.cssText = 'position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.35);touch-action:none';
      D.body.appendChild(shield);
    } else if (!frozen && shield) { shield.remove(); shield = null; }
    if (!frozen) { var q = waiting; waiting = []; q.forEach(function (cb) { W.requestAnimationFrame(cb); }); }
  }

  // ---------------------------------------------------------------- 存档：游戏照旧用 localStorage，这里换成平台的
  function useStore(read, write) {
    var mem = {};
    C.keys.forEach(function (k) { var v = read[k]; if (v != null) mem[k] = String(v); });
    var shim = {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
      setItem: function (k, v) { mem[k] = String(v); quiet(function () { write(k, mem[k]); }); },
      removeItem: function (k) { delete mem[k]; quiet(function () { write(k, null); }); }
    };
    quiet(function () { Object.defineProperty(W, 'localStorage', { value: shim, configurable: true }); });
  }

  // ---------------------------------------------------------------- 各平台
  // interstitial / rewarded：开始放时调 opened()，结束时调 closed(拿到奖励没有)
  var none = {
    init: function () { return Promise.resolve(); }, start: function () {}, stop: function () {}, happy: function () {}, ready: function () {},
    track: function () {}, canReward: function () { return false; }, interstitial: function (o, c) { c(false); }, rewarded: function (o, c) { c(false); }
  };
  var adapters = {
    none: none,
    demo: Object.assign({}, none, {
      log: [], start: function () { this.log.push('start'); }, stop: function () { this.log.push('stop'); }, happy: function () { this.log.push('happy'); }, ready: function () { this.log.push('ready'); },
      events: [], track: function (name, data) { this.events.push([name, data]); },
      canReward: function () { return true; },
      interstitial: function (o, c) { this.log.push('interstitial'); o(); setTimeout(function () { c(false); }, 400); },
      rewarded: function (o, c) { this.log.push('rewarded'); o(); setTimeout(function () { c(true); }, 400); }
    }),
    crazygames: Object.assign({}, none, {
      noAds: false,
      init: function () {
        var me = this, S = W.CrazyGames.SDK;
        return S.init().then(function () {
          me.S = S;
          quiet(function () { S.game.loadingStart(); });
          quiet(function () {
            var read = {}; C.keys.forEach(function (k) { read[k] = S.data.getItem(k); });
            useStore(read, function (k, v) { if (v == null) S.data.removeItem(k); else S.data.setItem(k, v); });
          });
          var apply = function (s) { setBlock('mute', !!(s && s.muteAudio)); };
          quiet(function () { apply(S.game.settings); S.game.addSettingsChangeListener(apply); });
          quiet(function () { S.ad.hasAdblock().then(function (b) { me.noAds = me.noAds || !!b; Plat.changed(); }, function () {}); });
        });
      },
      ready: function () { var S = this.S; quiet(function () { S.game.loadingStop(); }); },
      start: function () { var S = this.S; quiet(function () { S.game.gameplayStart(); }); },
      stop: function () { var S = this.S; quiet(function () { S.game.gameplayStop(); }); },
      happy: function () { var S = this.S; quiet(function () { S.game.happytime(); }); },
      canReward: function () { return !!this.S && !this.noAds; },
      ask: function (type, opened, closed) {
        var me = this;
        me.S.ad.requestAd(type, {
          adStarted: opened,
          adFinished: function () { closed(true); },
          adError: function (e) {                      // 基础上线阶段没有广告：收起奖励按钮
            if (e && /adsDisabled|adblock/.test(e.code || '')) { me.noAds = true; Plat.changed(); }
            closed(false);
          }
        });
      },
      interstitial: function (o, c) { this.ask('midgame', o, function () { c(false); }); },
      rewarded: function (o, c) { this.ask('rewarded', o, c); }
    }),
    playgama: Object.assign({}, none, {
      init: function () {
        var me = this, B = W.bridge;
        quiet(function () { B.gameVersion = C.version || null; });
        return B.initialize().then(function () {
          me.B = B;
          var E = B.EVENT_NAME;
          quiet(function () {
            setBlock('mute', B.platform.isAudioEnabled === false);
            B.platform.on(E.AUDIO_STATE_CHANGED, function (on) { setBlock('mute', !on); });
            B.platform.on(E.PAUSE_STATE_CHANGED, function (p) { setBlock('pause', !!p); });
          });
          B.advertisement.on(E.INTERSTITIAL_STATE_CHANGED, function (s) { me.onState('interstitial', s); });
          B.advertisement.on(E.REWARDED_STATE_CHANGED, function (s) { me.onState('rewarded', s); });
          return B.storage.get(C.keys, false).then(function (vals) {
            var read = {}; C.keys.forEach(function (k, i) { read[k] = vals[i]; });
            useStore(read, function (k, v) { (v == null ? B.storage.delete(k) : B.storage.set(k, v)).catch(function () {}); });
          }, function () {});
        });
      },
      onState: function (kind, s) {
        var j = this.job; if (!j || j.kind !== kind) return;
        if (s === 'opened') j.opened();
        else if (s === 'rewarded') j.got = true;
        else if (s === 'closed' || s === 'failed') { this.job = null; j.closed(!!j.got); }
      },
      msg: function (m) { var B = this.B; if (B) quiet(function () { var p = B.platform.sendMessage(m); if (p && p.catch) p.catch(function () {}); }); },
      ready: function () { this.msg('game_ready'); }, start: function () { this.msg('gameplay_started'); }, stop: function () { this.msg('gameplay_stopped'); },
      happy: function () { this.msg('player_got_achievement'); },
      track: function (name, data) { var B = this.B; if (B && B.analytics && B.analytics.send) B.analytics.send(name, data); },   // Bridge 2.3 起才有
      canReward: function () { return !!(this.B && this.B.advertisement.isRewardedSupported); },
      interstitial: function (o, c) { this.job = { kind: 'interstitial', opened: o, closed: c }; this.B.advertisement.showInterstitial('next_level'); },
      rewarded: function (o, c, id) { this.job = { kind: 'rewarded', opened: o, closed: c }; this.B.advertisement.showRewarded(id); }
    })
  };
  var A = adapters[C.platform] || none;

  // ---------------------------------------------------------------- 给游戏用的接口
  var playing = false, busy = false, booting = true, wants = false, levels = 0, lastAd = now(), listeners = [];
  function runAd(kind, id, done) {
    if (busy) return;
    busy = true;
    var ended = false, opened = false, timer = 0;
    var end = function (got) {
      if (ended) return; ended = true; busy = false; clearTimeout(timer);
      if (opened) lastAd = now();
      setBlock('ad', false);
      done(!!got, opened);
    };
    timer = setTimeout(function () { if (!opened) end(false); }, OPEN_LIMIT);
    Plat.stop();
    try { A[kind](function () { if (ended) return; opened = true; setBlock('ad', true); }, end, id); } catch (e) { end(false); }
  }
  // ---------------------------------------------------------------- 关卡进度：start 之后必有 complete / fail / quit 之一；直接关网页的只有 start
  var run = null, lastRun = null, tries = {};
  // 用时按画面帧累计：暂停、放广告、切到后台都不算
  var lastFrame = 0;
  realRaf(function tick(t) {
    if (run && playing && !frozen) run.t += Math.min(1, Math.max(0, (t - lastFrame) / 1000));
    lastFrame = t; realRaf(tick);
  });
  function track(name, r, more) {
    var d = { level: r.level, mode: r.mode, attempt: r.attempt }, k;
    if (name !== 'level_start') d.seconds = Math.round(r.t);
    if (r.revived) d.revived = 1;
    for (k in r.info) d[k] = r.info[k];
    for (k in more) d[k] = more[k];
    quiet(function () { A.track(name, d); });
  }
  function endRun(name, more) { if (!run) return; track(name, run, more); lastRun = run; run = null; }

  var Plat = W.Plat = {
    platform: C.platform, adapter: A, rule: RULE,
    get canReward() { return !!quiet(function () { return A.canReward(); }); },
    onChange: function (fn) { listeners.push(fn); },           // 能不能看奖励广告变了，刷新按钮
    changed: function () { listeners.forEach(function (fn) { quiet(fn); }); },
    play: function () { if (booting) { wants = true; return; } if (!playing) { playing = true; A.start(); } },
    stop: function () { wants = false; if (playing) { playing = false; A.stop(); } },
    happy: function () { A.happy(); },
    levelStart: function (level, mode, info) {
      endRun('level_quit');                                    // 没打完就重开或换关
      var key = mode + level; tries[key] = (tries[key] || 0) + 1;
      run = { level: level, mode: mode, attempt: tries[key], info: info || {}, t: 0 };
      track('level_start', run);
    },
    levelStep: function (step) { if (run) track('level_step', run, { step: step }); },
    levelEnd: function (won, more) { endRun(won ? 'level_complete' : 'level_fail', more); },
    levelQuit: function () { endRun('level_quit'); },
    levelRevive: function () { if (!run && lastRun) { run = lastRun; run.revived = 1; } },   // 失败后看广告接着玩
    // 玩家点了“下一关”：该放广告就先放，放完（或放不了）再继续
    next: function (go) {
      levels++;
      if (busy) return;
      if (levels < RULE.minLevels || now() - lastAd < RULE.minGap) { go(); return; }
      runAd('interstitial', 'next_level', function () { go(); });
    },
    // 玩家主动点了带 🎬 的按钮。只有完整看完才 grant
    reward: function (id, grant, fail) {
      runAd('rewarded', id, function (got) { if (got) grant(); else if (fail) fail(); });
    }
  };

  // ---------------------------------------------------------------- 启动：平台准备好（或超时）后，按顺序执行游戏脚本
  function boot() {
    var list = D.querySelectorAll('script[data-game]');
    for (var i = 0; i < list.length; i++) { var s = D.createElement('script'); s.textContent = list[i].textContent; list[i].replaceWith(s); }
    A.ready();
    booting = false;
    if (wants) Plat.play();
  }
  function init() {
    var gone = false, once = function () { if (gone) return; gone = true; boot(); };
    var p; try { p = Promise.resolve(A.init()); } catch (e) { p = Promise.reject(e); }
    p.then(once, function () { A = Plat.adapter = none; once(); });
    setTimeout(function () { if (!gone) { A = Plat.adapter = none; once(); } }, INIT_LIMIT);
  }
  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', init); else init();
})();
