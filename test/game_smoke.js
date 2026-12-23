// Smoke test for game.js + audio.js + shell.html in jsdom, with stub WaxPhysics / Renderer.
// Run: node test/game_smoke.js
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require(process.env.JSDOM_PATH || 'jsdom');

const SRC = path.join(__dirname, '..', 'src');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

let failures = 0;
function ok(cond, msg) {
  if (cond) console.log('  ok  ' + msg);
  else { failures++; console.log('  FAIL ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- stubs (test only)
const PHYSICS_STUB = `
var WaxPhysics = (function(){
  var CONST = {C:500, VIEW_R:480, DRUM_R:120, DRUM_EDGE:150, EXIT_R:470, TIP_R:14};
  var ctl = { rem: 1, forcePain: 0, steps: 0, lastInput: null, emitAll: true };
  function createWorld(def, seed){
    return { def: def, seed: seed, pieces: def.pieces.map(function(p,i){ return {id:i+1, type:p.type, state:'wall'}; }),
      skinRed: new Float32Array(64*64), pain: 0, painTotal: 0, tip:{x:500,y:760,down:false,vx:0,vy:0},
      carryId: null, events: [], stats: {removedCells:0, wholeSheets:0, tears:0, totalCells:100} };
  }
  function step(w, input, dt){
    ctl.steps++;
    if (!(dt > 0 && dt <= 1/30 + 1e-9)) throw new Error('bad dt ' + dt);
    if (!isFinite(input.x) || !isFinite(input.y)) throw new Error('bad input');
    var px = w.tip.x, py = w.tip.y;
    w.tip.x = input.x; w.tip.y = input.y; w.tip.down = input.down;
    ctl.lastInput = {x:input.x, y:input.y, down:input.down};
    var sp = Math.hypot(input.x-px, input.y-py)/dt;
    if (input.down && sp > 0) w.events.push({t:'scrape', x:input.x, y:input.y, speed:sp, onWax:true});
    if (ctl.emitAll) {
      ctl.emitAll = false;
      w.events.push({t:'pry',x:1,y:1,amount:0.3},{t:'crack',x:1,y:1,size:0.6},{t:'peel',x:1,y:1,rate:20},
        {t:'tear',x:1,y:1,cells:30},{t:'detach',x:1,y:1,id:1,cells:300,whole:true},{t:'remove',x:1,y:1,id:1,cells:300,whole:true},
        {t:'drop',x:1,y:1,id:1},{t:'pain',x:1,y:1,amount:0.5,drum:false},{t:'pain',x:1,y:1,amount:0.9,drum:true},{t:'debris',x:1,y:1,n:3,type:'dry'});
      w.stats.wholeSheets = 1; w.stats.tears = 1;
    }
    if (ctl.forcePain) w.pain = 1; else w.pain = Math.max(0, w.pain - dt);
  }
  function remainingFraction(w){ return ctl.rem; }
  function randomLevel(seed, diff){
    if (!(diff >= 0 && diff <= 1)) throw new Error('diff out of 0..1: ' + diff);
    return { pieces: [{type:'dry', x:500, y:250, size:80}, {type:'sheet', x:300, y:600, size:120}] };
  }
  return { CONST:CONST, createWorld:createWorld, step:step, remainingFraction:remainingFraction, randomLevel:randomLevel, makePiece:function(){}, __ctl: ctl };
})();`;

const RENDER_STUB = `
var Renderer = (function(){
  var st = { init:0, resize:[], setLevel:0, draw:0, events:0, snaps:0, canvas:null };
  return {
    init: function(c, o){ st.init++; st.canvas = c; var g = c.getContext && c.getContext('2d'); /* may be null in jsdom */ },
    resize: function(s, dpr){ st.resize.push([s, dpr]); },
    setLevel: function(w, seed){ st.setLevel++; },
    draw: function(w, tip, t){ st.draw++; if (!w || !tip || !isFinite(tip.x)) throw new Error('bad draw args'); },
    handleEvents: function(ev){ st.events += ev.length; },
    snapshot: function(){ st.snaps++; var c = document.createElement('canvas'); c.width = 64; c.height = 64; return c; },
    __st: st
  };
})();`;

function buildHTML(physics, render, audio, game) {
  let html = read('shell.html');
  for (const ph of ['/*__PHYSICS__*/', '/*__RENDER__*/', '/*__AUDIO__*/', '/*__GAME__*/']) {
    const n = html.split(ph).length - 1;
    if (n !== 1) throw new Error('placeholder ' + ph + ' appears ' + n + ' times');
  }
  // use functions as replacement to avoid $& patterns
  return html.replace('/*__PHYSICS__*/', () => physics).replace('/*__RENDER__*/', () => render)
    .replace('/*__AUDIO__*/', () => audio).replace('/*__GAME__*/', () => game);
}

function makeDom(html, extra) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => {
    const m = String(e && e.message || e);
    if (/Not implemented/i.test(m)) return; // canvas getContext, etc.
    errors.push(m + (e.detail ? ' :: ' + (e.detail.stack || e.detail) : ''));
  });
  vc.on('error', (...a) => errors.push('console.error: ' + a.map(String).join(' ')));
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.test/',
    virtualConsole: vc,
    beforeParse(win) {
      win.__errs = [];
      win.addEventListener('error', (e) => errors.push('window error: ' + (e.error && e.error.stack || e.message)));
      if (extra) extra(win);
    }
  });
  return { dom, win: dom.window, errors };
}

function ptr(win, target, type, x, y, id, extra) {
  const ev = new win.PointerEvent(type, Object.assign({ bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: id || 1, pointerType: 'touch', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 }, extra || {}));
  target.dispatchEvent(ev);
}
function click(win, el) { el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true })); }

// ---------------------------------------------------------------- mock AudioContext (to exercise audio.js code paths)
function installMockAudio(win) {
  const stats = { nodes: 0, starts: 0, vib: 0 };
  win.__audioStats = stats;
  function param(v) {
    const chk = (x, name) => { if (!Number.isFinite(x)) throw new TypeError(name + ' non-finite ' + x); };
    return {
      value: v,
      setValueAtTime(x, t) { chk(x, 'setValueAtTime'); chk(t, 't'); this.value = x; },
      linearRampToValueAtTime(x, t) { chk(x, 'linRamp'); chk(t, 't'); },
      exponentialRampToValueAtTime(x, t) { chk(x, 'expRamp'); chk(t, 't'); if (x <= 0) throw new RangeError('expRamp to <= 0'); },
      setTargetAtTime(x, t, c) { chk(x, 'setTarget'); chk(t, 't'); chk(c, 'tc'); if (c <= 0) throw new RangeError('tc<=0'); },
      cancelScheduledValues(t) { chk(t, 't'); }
    };
  }
  function node(props) {
    stats.nodes++;
    return Object.assign({
      connect(n) { if (!n) throw new Error('connect to nothing'); return n; },
      disconnect() {}
    }, props);
  }
  function src(extra) {
    return node(Object.assign({
      start(t) { if (this._s) throw new Error('start twice'); this._s = 1; stats.starts++; },
      stop() {}, onended: null
    }, extra));
  }
  class MockAC {
    constructor() { this.currentTime = 0.5; this.sampleRate = 48000; this.state = 'running'; this.destination = node({}); }
    createBuffer(ch, len, sr) { if (!(len > 0)) throw new Error('len ' + len); const d = new Float32Array(len); return { length: len, sampleRate: sr, numberOfChannels: ch, getChannelData: () => d }; }
    createBufferSource() { return src({ buffer: null, loop: false, playbackRate: param(1) }); }
    createOscillator() { return src({ type: 'sine', frequency: param(440) }); }
    createBiquadFilter() { return node({ type: 'lowpass', frequency: param(350), Q: param(1), gain: param(0) }); }
    createGain() { return node({ gain: param(1) }); }
    createDynamicsCompressor() { return node({ threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25) }); }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
  }
  win.AudioContext = MockAC;
  Object.defineProperty(win.navigator, 'vibrate', { value: () => { stats.vib++; return true; }, configurable: true });
}

// ---------------------------------------------------------------- tests
async function testAudioNoContext() {
  console.log('audio.js without AudioContext');
  const { win, errors } = makeDom('<!DOCTYPE html><body><script>' + read('audio.js') + '</script></body>');
  let threw = null;
  try {
    ok(typeof win.Sfx === 'object', 'Sfx global exists');
    win.Sfx.unlock();
    win.Sfx.handleEvents([{ t: 'scrape', speed: 500, onWax: true }, { t: 'crack', size: 1 }, { t: 'detach', whole: true }, { t: 'pain', amount: 1 }, { t: 'bogus' }, null]);
    win.Sfx.update(1 / 60, { x: 1, y: 1, down: true });
    win.Sfx.update(undefined, undefined);
    win.Sfx.setMuted(true); win.Sfx.setMuted(false);
    ['start', 'win', 'star', 'click', 'fail', 'nope'].forEach((n) => win.Sfx.play(n));
    win.Sfx.stopAmbient();
    win.Sfx.handleEvents(null);
  } catch (e) { threw = e; }
  ok(!threw, 'no throw without AudioContext' + (threw ? ': ' + threw.stack : ''));
  ok(errors.length === 0, 'no page errors ' + (errors.length ? JSON.stringify(errors) : ''));
  win.close();
}

async function testAudioMock() {
  console.log('audio.js with mock AudioContext (catch blocks re-routed to collect errors)');
  // Make swallowed errors visible
  const src = read('audio.js').replace(/catch \(e\) \{\s*\}/g, 'catch (e) { (window.__errs = window.__errs || []).push(e); }');
  const { win, errors } = makeDom('<!DOCTYPE html><body><script>' + src + '</script></body>', installMockAudio);
  const S = win.Sfx;
  S.unlock();
  S.unlock();
  S.play('start');
  const all = ['pry', 'crack', 'tear', 'detach', 'remove', 'drop', 'pain', 'debris'];
  for (let f = 0; f < 240; f++) {
    const evs = [{ t: 'scrape', x: 1, y: 1, speed: (f * 13) % 2000, onWax: f % 2 === 0 }, { t: 'peel', x: 1, y: 1, rate: (f % 60) }];
    if (f % 10 === 0) evs.push({ t: all[(f / 10) % all.length], x: 1, y: 1, size: 0.7, cells: 120, whole: f % 20 === 0, amount: 0.6, drum: f % 30 === 0, n: 3, id: 1 });
    S.handleEvents(evs);
    S.update(1 / 60, { x: 1, y: 1, down: f % 50 !== 0 });
  }
  S.setMuted(true); S.setMuted(false);
  ['win', 'star', 'star', 'star', 'click', 'fail', 'start'].forEach((n) => S.play(n));
  S.stopAmbient();
  const errs = win.__errs || [];
  ok(errs.length === 0, 'no swallowed audio errors' + (errs.length ? ': ' + errs.slice(0, 3).map((e) => e.stack || e).join('\n') : ''));
  ok(win.__audioStats.starts > 50, 'audio sources started: ' + win.__audioStats.starts);
  ok(win.__audioStats.vib > 0, 'vibrate called: ' + win.__audioStats.vib);
  ok(errors.length === 0, 'no page errors ' + (errors.length ? JSON.stringify(errors) : ''));
  win.close();
}

function checkLevels(levels) {
  console.log('level layout checks');
  ok(Array.isArray(levels) && levels.length === 12, '12 levels');
  const types = new Set(['dry', 'flaky', 'soft', 'crust', 'sheet']);
  let worst = Infinity, worstAt = '';
  levels.forEach((L, li) => {
    ok(L.name && L.hint && L.par > 0 && L.pieces.length > 0, `L${li + 1} "${L.name}" has name/hint/par/pieces (${L.pieces.length} pieces, par ${L.par})`);
    L.pieces.forEach((p, i) => {
      const r = Math.hypot(p.x - 500, p.y - 500);
      if (!(types.has(p.type) && r >= 170 && r <= 440 && p.size >= 50 && p.size <= 180)) ok(false, `L${li + 1} piece ${i} out of spec: ${JSON.stringify(p)} r=${r.toFixed(0)}`);
      if (r - p.size / 2 * Math.max(1, p.elong || 1) < 135) ok(false, `L${li + 1} piece ${i} reaches into the eardrum zone`);
      if (r + p.size / 2 * Math.max(1, p.elong || 1) > 485) ok(false, `L${li + 1} piece ${i} pokes past view edge`);
      for (let j = 0; j < i; j++) {
        const q = L.pieces[j];
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        const need = p.size / 2 * Math.pow(p.elong || 1, 0.75) + q.size / 2 * Math.pow(q.elong || 1, 0.75);
        const gap = d - need;
        if (gap < worst) { worst = gap; worstAt = `L${li + 1} pieces ${j}&${i}`; }
        if (gap < 0) ok(false, `L${li + 1} pieces ${j}&${i} overlap (gap ${gap.toFixed(1)})`);
      }
    });
  });
  const tps = levels.map((L) => [...new Set(L.pieces.map((p) => p.type))].join('+'));
  console.log('    types per level: ' + tps.join(' | '));
  console.log('    tightest gap: ' + worst.toFixed(1) + ' at ' + worstAt);
  ok(levels[0].pieces.length === 1 && levels[0].pieces[0].type === 'sheet', 'L1 is one sheet');
  ok(levels[6].pieces.some((p) => p.type === 'crust') && !levels.slice(0, 6).some((L) => L.pieces.some((p) => p.type === 'crust')), 'crust first appears in L7');
}

async function testGame() {
  console.log('game.js in shell.html (stub physics/render, real audio)');
  const html = buildHTML(PHYSICS_STUB, RENDER_STUB, read('audio.js'), read('game.js'));
  const store = {};
  const { win, errors } = makeDom(html, (w) => {
    // hot-reload hook present but without ready(): game should call start(hot.data)
    w.claude = { hot: { data: {}, snapshot(fn) { w.__hotFn = fn; } } };
  });
  const D = win.document;
  await sleep(50);
  const G = win.EarGame;
  ok(!!G, 'EarGame debug global exists');
  const meta = D.querySelector('meta[name="claude:search"]');
  ok(D.title === '挖耳屎' && meta && meta.content.length > 40, 'title + claude:search meta');
  ok(D.querySelector('meta[name=viewport]').content.includes('viewport-fit=cover'), 'viewport meta');
  ok(D.getElementById('scr-start').classList.contains('on'), 'start screen visible');
  ok(win.Renderer.__st.init === 1 && win.Renderer.__st.resize.length >= 1, 'Renderer.init + resize called');
  ok(typeof win.__hotFn === 'function', 'hot snapshot registered');
  checkLevels(G.levels);

  // select screen
  click(win, D.querySelector('#scr-start [data-act="select"]'));
  ok(D.getElementById('scr-select').classList.contains('on') && D.querySelectorAll('#sel-grid .lvl').length === 12, 'level select with 12 cells');
  click(win, D.querySelector('#scr-select [data-act="home"]'));

  // start
  click(win, D.querySelector('#scr-start [data-act="start"]'));
  ok(G.phase === 'play' && !D.getElementById('scr-start').classList.contains('on'), 'playing after 开始');
  ok(win.Renderer.__st.setLevel === 1, 'Renderer.setLevel called');
  await sleep(120);
  ok(win.Renderer.__st.draw > 2, 'frames drawn: ' + win.Renderer.__st.draw);
  ok(win.Renderer.__st.snaps >= 1, 'before snapshot taken');
  ok(D.getElementById('hud-name').textContent.includes('第 1 关'), 'HUD level name: ' + D.getElementById('hud-name').textContent);

  // pointer drag on stage (touch on the hint area, not the canvas)
  const stage = D.getElementById('stage');
  const hintEl = D.getElementById('hint');
  const t0 = { x: G.tip.x, y: G.tip.y };
  ok(t0.x === 500 && t0.y === 760, 'tip starts at (500,760)');
  ptr(win, hintEl, 'pointerdown', 100, 100, 7);
  ok(G.tip.down === true, 'down after pointerdown');
  for (let i = 1; i <= 5; i++) ptr(win, stage, 'pointermove', 100 + i * 4, 100 - i * 6, 7);
  const k = 1000 / G.canvasSize;
  const ex = 500 + 20 * k, ey = 760 - 30 * k;
  ok(Math.abs(G.tip.x - ex) < 1e-6 && Math.abs(G.tip.y - ey) < 1e-6, `relative drag: tip=(${G.tip.x.toFixed(1)},${G.tip.y.toFixed(1)}) expected (${ex.toFixed(1)},${ey.toFixed(1)}) [canvas ${G.canvasSize}px]`);
  // second finger is ignored for movement
  ptr(win, stage, 'pointerdown', 300, 300, 8);
  ptr(win, stage, 'pointermove', 400, 400, 8);
  ok(Math.abs(G.tip.x - ex) < 1e-6, 'second finger does not move tip');
  ptr(win, stage, 'pointerup', 400, 400, 8, { buttons: 0 });
  ok(G.tip.down === true, 'still down with first finger');
  // big drag clamps to r<=490
  ptr(win, stage, 'pointermove', 100 + 20, 100 + 5000, 7);
  const r = Math.hypot(G.tip.x - 500, G.tip.y - 500);
  ok(r <= 490 + 1e-6, 'tip clamped r=' + r.toFixed(1));
  await sleep(60);
  ok(win.WaxPhysics.__ctl.lastInput.down === true, 'physics received down=true');
  ptr(win, stage, 'pointerup', 120, 5100, 7, { buttons: 0 });
  ok(G.tip.down === false, 'up after pointerup');
  // HUD buttons do not steer
  const before = G.tip.x;
  ptr(win, D.getElementById('btn-mute'), 'pointerdown', 10, 10, 9);
  ok(G.tip.down === false, 'pressing a HUD button is not contact');
  ptr(win, D.getElementById('btn-mute'), 'pointerup', 10, 10, 9, { buttons: 0 });
  ok(G.tip.x === before, 'tip unchanged by button press');

  // hints from events (stub emitted every event type on first step)
  ok(D.getElementById('hint-txt').textContent.length > 0, 'hint text: ' + D.getElementById('hint-txt').textContent);

  // pause / resume
  click(win, D.getElementById('btn-pause'));
  ok(G.phase === 'paused' && D.getElementById('scr-pause').classList.contains('on'), 'pause menu');
  const steps = win.WaxPhysics.__ctl.steps;
  await sleep(80);
  ok(win.WaxPhysics.__ctl.steps === steps, 'no physics steps while paused');
  const sens = D.getElementById('p-sens'); sens.value = '1.5'; sens.dispatchEvent(new win.Event('input', { bubbles: true }));
  ok(D.getElementById('p-sens-val').textContent === '1.5×', 'sensitivity slider label');
  click(win, D.getElementById('p-sound'));
  ok(D.getElementById('btn-mute').getAttribute('aria-pressed') === 'true', 'sound toggle mutes');
  click(win, D.querySelector('#scr-pause [data-act="resume"]'));
  ok(G.phase === 'play', 'resumed');
  // sensitivity applied
  ptr(win, stage, 'pointerdown', 0, 0, 3);
  const bx = G.tip.x;
  ptr(win, stage, 'pointermove', -10, 0, 3);
  ok(Math.abs((bx - G.tip.x) - 10 * k * 1.5) < 1e-6 || Math.hypot(G.tip.x - 500, G.tip.y - 500) > 489, 'sensitivity 1.5× applied');
  ptr(win, stage, 'pointerup', -10, 0, 3, { buttons: 0 });

  // win
  win.WaxPhysics.__ctl.rem = 0.01;
  await sleep(1100);
  ok(G.phase === 'result', 'result after win (phase=' + G.phase + ')');
  ok(D.getElementById('scr-result').classList.contains('on'), 'result screen visible');
  ok(D.querySelectorAll('#r-stars .star').length === 3, 'three star slots');
  await sleep(1200);
  const lit = D.querySelectorAll('#r-stars .star.on').length;
  ok(lit >= 1 && lit <= 3, 'stars lit: ' + lit);
  ok(D.querySelectorAll('#r-stats div').length === 4, 'stats tiles: ' + D.getElementById('r-stats').textContent);
  ok(D.querySelector('#cmp-before canvas') && D.querySelector('#cmp-after-wrap canvas'), 'before/after snapshots placed');
  const rng = D.getElementById('cmp-range'); rng.value = '30'; rng.dispatchEvent(new win.Event('input', { bubbles: true }));
  ok(D.getElementById('cmp-div').style.left === '30%' && /inset\(0(px)? 70%/.test(D.getElementById('cmp-before').style.clipPath), 'divider moves with range: ' + D.getElementById('cmp-before').style.clipPath);
  let saved = null; try { saved = JSON.parse(win.localStorage.getItem('waerxi.save.v1')); } catch (e) {}
  ok(saved && saved.best && saved.best[0] >= 1, 'best stars saved: ' + JSON.stringify(saved && saved.best));
  const hot = win.__hotFn();
  ok(hot && hot.mode === 'level' && hot.level === 0 && hot.sens === 1.5 && hot.muted === true, 'hot snapshot data ' + JSON.stringify(hot));

  // next level, then fail by pain
  win.WaxPhysics.__ctl.rem = 1;
  click(win, D.getElementById('r-next'));
  ok(G.phase === 'play' && G.levelIndex === 1, 'next level started');
  win.WaxPhysics.__ctl.forcePain = 1;
  await sleep(1000);
  ok(G.phase === 'fail' && D.getElementById('scr-fail').classList.contains('on'), 'fail screen after sustained pain');
  win.WaxPhysics.__ctl.forcePain = 0;
  click(win, D.querySelector('#scr-fail [data-act="retry"]'));
  ok(G.phase === 'play' && G.levelIndex === 1, 'retry restarts same level');

  // endless
  G.startEndless(1);
  await sleep(80);
  ok(G.mode === 'endless' && D.getElementById('hud-name').textContent.includes('无尽'), 'endless mode: ' + D.getElementById('hud-name').textContent);
  win.WaxPhysics.__ctl.rem = 0;
  await sleep(1000);
  ok(G.phase === 'result' && D.getElementById('r-next').textContent === '下一局', 'endless result → 下一局');
  win.WaxPhysics.__ctl.rem = 1;
  click(win, D.getElementById('r-next'));
  ok(D.getElementById('hud-name').textContent.includes('第 2 局'), 'endless round 2');

  // every level can be started
  let startErr = null;
  try { for (let i = 0; i < 12; i++) G.startLevel(i); } catch (e) { startErr = e; }
  ok(!startErr, 'all 12 levels start' + (startErr ? ': ' + startErr : ''));
  await sleep(60);

  ok(errors.length === 0, 'no page errors' + (errors.length ? ':\n' + errors.join('\n') : ''));
  win.close();
}

async function testHotRestore() {
  console.log('hot reload restore via claude.hot.ready');
  const html = buildHTML(PHYSICS_STUB, RENDER_STUB, read('audio.js'), read('game.js'));
  const { win, errors } = makeDom(html, (w) => {
    w.claude = { hot: { ready(cb) { setTimeout(() => cb({ mode: 'level', level: 6, best: { 0: 3 }, sens: 0.8, muted: false }), 0); }, snapshot() {} } };
  });
  await sleep(120);
  ok(win.EarGame.phase === 'play' && win.EarGame.levelIndex === 6, 'restored into level 7');
  ok(win.document.getElementById('hud-name').textContent.includes('硬痂'), 'level 7 name');
  ok(errors.length === 0, 'no page errors' + (errors.length ? ':\n' + errors.join('\n') : ''));
  win.close();
}

(async () => {
  try {
    await testAudioNoContext();
    await testAudioMock();
    await testGame();
    await testHotRestore();
  } catch (e) {
    failures++;
    console.log('CRASH', e && e.stack || e);
  }
  console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})();
