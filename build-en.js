// 把 dist/index.html（中文版）转成英文版 dist/en/index.html。先跑 node build.js，再跑 node build-en.js。
// 只替换文字；原文改过或漏译会直接报错。
'use strict';
const fs = require('fs'), path = require('path');
let t = fs.readFileSync(path.join(__dirname, 'dist/index.html'), 'utf8');
const TITLE = 'Earwax Scoop';
function swap(a, b) { if (!t.includes(a)) throw new Error('中文版里找不到：' + a); t = t.split(a).join(b); }

// 注释先去掉，免得和界面文字混在一起（只删整行注释和行尾的中文注释）
t = t.split('\n').filter(l => !/^\s*(\/\/|\/\*.*\*\/\s*$)/.test(l))
  .map(l => /[\u4e00-\u9fff]/.test(l) ? l.replace(/\s\/\/ ?[^'"]*[\u4e00-\u9fff][^'"]*$/, '').replace(/\/\*[^*]*[\u4e00-\u9fff][^*]*\*\//g, '') : l).join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, m => /[\u4e00-\u9fff]/.test(m) ? '' : m)
  .replace(/^.*\/\/[^'"\n]*[\u4e00-\u9fff].*$/gm, l => l.replace(/\/\/.*$/, ''));

const DESC = 'A calm earwax cleaning game seen through an ear camera. Slide the scoop under the edge, peel slowly, and pull the wax out in one whole piece.';
swap('<html lang="zh-CN">', '<html lang="en">');
t = t.replace(/<meta name="claude:search"[^>]*>/, '<meta name="description" content="' + DESC + '">');
swap('"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", system-ui', 'system-ui, -apple-system, "Segoe UI", Roboto');
swap('.title { font-size: 44px; text-align: center; letter-spacing: 0.2em; padding-left: 0.2em; }', '.title { font-size: 40px; text-align: center; letter-spacing: 0.02em; }');

const LEVELS = [
  ['第一片', 'First Flake', '按住拖动，从翘起的边撬进去', 'Hold and drag. Slide in under the raised edge'],
  ['两片薄膜', 'Two Sheets', '从边缘慢慢撬起，整片拉下来最舒服', 'Lift the edge slowly. One whole piece feels best'],
  ['干耳屎', 'Dry Wax', '干的容易碎，下手轻一点', 'Dry wax crumbles, so go gently'],
  ['皮屑堆', 'Flaky Pile', '碎皮屑粘得浅，一点点刮下来', 'Flakes sit loose. Scrape them off bit by bit'],
  ['软耳屎', 'Soft Wax', '软的粘得牢，慢慢拉会被拉长', 'Soft wax is sticky. Pull slowly and it stretches'],
  ['什么都有', 'Mixed Bag', '不同的耳屎，手感不一样', 'Every kind of wax feels different'],
  ['硬痂', 'Hard Crust', '硬痂要来回多刮几下', 'Scrape back and forth to loosen hard crust'],
  ['硬的软的', 'Hard and Soft', '先刮裂硬痂，再从裂缝撬起来', 'Crack the crust first, then pry it up from the crack'],
  ['碎碎的', 'Bits Everywhere', '小块很多，耐心一点', 'Lots of little bits. Take your time'],
  ['深处', 'Deep Inside', '靠近鼓膜了，小心别碰中间', 'Close to the eardrum. Stay away from the middle'],
  ['大扫除', 'Big Cleanup', '全都清干净', 'Clear it all out'],
  ['陈年老耳屎', 'Ancient Wax', '陈年老耳屎，慢慢来', 'Years of buildup. No rush']
];
for (const [a, b, c, d] of LEVELS) { swap("name: '" + a + "'", "name: '" + b + "'"); swap("hint: '" + c + "'", "hint: '" + d + "'"); }

const T = [
  ['<title>挖耳屎</title>', '<title>' + TITLE + '</title>'], ['<h1 class="title">挖耳屎</h1>', '<h1 class="title">' + TITLE + '</h1>'], ["'[挖耳屎]'", "'[ear]'"],
  ['内窥镜视角 · 慢慢挖 · 整片取出最解压', 'Go slow. Peel it whole. So satisfying.'],
  ["'无尽 · 第 ' + endlessRound + ' 局'", "'Endless · Round ' + endlessRound"], ["'无尽 · 第 ' + round + ' 局'", "'Endless · Round ' + round"],
  ["'第 ' + (levelIdx + 1) + ' 关 · '", "'Level ' + (levelIdx + 1) + ' · '"],
  ['无尽模式：一局比一局多', 'Endless mode: more wax every round'], ['慢慢来，整片取出最解压', 'Take it slow and get it out in one piece'],
  ["'新纪录！'", "'New record!'"], ["'无尽最高：第 ' + endlessRound + ' 局'", "'Endless best: round ' + endlessRound"],
  ["'无'", "'None'"], ["'轻微'", "'Mild'"], ["'有点疼'", "'Some'"], ["'很疼'", "'Ouch'"],
  ["['整片取出！', '完美，一整片', '太舒服了', '干净利落']", "['Out in one piece!', 'Perfect, one whole sheet', 'So satisfying', 'Clean and easy']"],
  ['慢一点，快断了', 'Slow down, it is about to tear'], ['慢慢拉，整片才不会断', 'Pull slowly to keep it whole'], ['别碰中间的鼓膜，很疼', 'Ouch! Stay off the eardrum in the middle'], ['太快了，会疼', 'Too fast, that hurts'],
  ['拖到边缘外取出', 'Drag it past the edge to take it out'], ['带着耳屎别松手，会掉回去', 'Keep holding, or the wax falls back in'], ['裂开了，从裂缝撬起来', 'It cracked. Pry it up from there'],
  ["'第 ' + (i + 1) + ' 关 ' + LEVELS[i].name + '，' + b + ' 星'", "'Level ' + (i + 1) + ' ' + LEVELS[i].name + ', ' + b + ' stars'"],
  ["'无尽模式 · 最高第 ' + save.endlessBest + ' 局'", "'Endless · Best: round ' + save.endlessBest"],
  ["'第 ' + endlessRound + ' 局 · 清理完成'", "'Round ' + endlessRound + ' · All clean'"], ["' · 清理完成'", "' · All clean'"], ['>清理完成<', '>All clean<'],
  ["r.stars + ' 星'", "r.stars + ' stars'"], ["'用时'", "'Time'"], ["'整片取出'", "'Whole'"], ["'撕断'", "'Tears'"], ["'疼痛'", "'Pain'"],
  ["'下一局'", "'Next round'"], ["'下一关'", "'Next level'"], ['>下一关<', '>Next level<'], ["'无尽模式'", "'Endless mode'"], ['>无尽模式<', '>Endless mode<'],
  ["'打开声音'", "'Turn sound on'"], ["'静音'", "'Mute'"], ['aria-label="静音"', 'aria-label="Mute"'], ["'关' : '开'", "'Off' : 'On'"], ['>开<', '>On<'],
  ['>第 1 关<', '>Level 1<'], ['aria-label="暂停"', 'aria-label="Pause"'], ['>清洁度<', '>Clean<'], ['>疼痛<', '>Pain<'], ['耳道内窥镜画面', 'View through the ear camera'],
  ['>开始<', '>Start<'], ['>选关<', '>Levels<'], ['aria-label="返回"', 'aria-label="Back"'], ['>暂停<', '>Paused<'], ['>继续<', '>Resume<'], ['>重新开始<', '>Restart<'], ['>声音<', '>Sound<'], ['>灵敏度<', '>Sensitivity<'],
  ['aria-label="星级"', 'aria-label="Stars"'], ['>挖之前<', '>Before<'], ['>挖之后<', '>After<'], ['前后对比分割线', 'Before and after slider'], ['>再来一次<', '>Again<'],
  ['>太疼了<', '>Too much pain<'], ['动作轻一点、慢一点，别刮光秃的皮肤，也别碰中间的鼓膜。', 'Go lighter and slower. Keep off bare skin and the eardrum in the middle.'],
  ['>再试一次<', '>Try again<'], ['🎬 看广告，接着挖', '🎬 Watch an ad to keep going']
];
for (const [a, b] of T) swap(a, b);
const left = t.split('\n').filter(l => /[\u3000-\u303f\u4e00-\u9fff\uff01-\uffee]/.test(l));
if (left.length) throw new Error('还有没翻译的中文：\n' + left.map(l => l.trim().slice(0, 160)).join('\n'));
fs.mkdirSync(path.join(__dirname, 'dist/en'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist/en/index.html'), t);
console.log('dist/en/index.html', t.length);
