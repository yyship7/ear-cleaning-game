#!/usr/bin/env node
// 把英文版网页打成各平台的上传包：node portal/build.mjs [输出目录]（默认 portal/out）
// 先跑各仓库自己的构建，生成最新的英文版。需要系统里有 zip。
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), cfg = JSON.parse(readFileSync(join(here, 'game.json'), 'utf8'));
const out = resolve(process.argv[2] || join(here, 'out'));
const plat = readFileSync(join(here, 'plat.js'), 'utf8');
const SDK = {
  crazygames: '<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>',
  playgama: '<script src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script>',
  itch: '', demo: ''
};

function page(target) {
  let h = readFileSync(join(here, '..', cfg.page), 'utf8');
  h = h.replace(/<meta name="claude:search"[^>]*>\n?/g, '').replace(/<link rel="alternate"[^>]*>\n?/g, '')
    .replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis[^>]*>\n?/g, '');
  // 游戏脚本先不执行，等平台 SDK 准备好再由 plat.js 按顺序执行
  let n = 0; h = h.replace(/<script>/g, () => (n++, '<script type="text/plain" data-game>'));
  if (!n) throw new Error('没有找到游戏脚本');
  const conf = { platform: target === 'itch' ? 'none' : target, keys: cfg.saveKeys, version: cfg.version };
  h = h.replace('</head>', () => `${SDK[target]}\n<script>window.__PLAT=${JSON.stringify(conf)}</script>\n<script>\n${plat}</script>\n</head>`);
  const ext = [...h.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)].map(m => m[1]).filter(u => !SDK[target].includes(u));
  if (ext.length) throw new Error('还有外部资源：' + ext.join(', '));
  return h;
}

for (const target of Object.keys(SDK)) {
  const dir = join(out, cfg.id + '-' + target), zip = dir + '.zip';
  rmSync(dir, { recursive: true, force: true }); rmSync(zip, { force: true }); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), page(target));
  if (target === 'playgama') writeFileSync(join(dir, 'playgama-bridge-config.json'), JSON.stringify({ advertisement: { minimumDelayBetweenInterstitial: 180 } }, null, 2) + '\n');
  if (target !== 'demo') { execFileSync('zip', ['-qr9X', zip, '.'], { cwd: dir }); console.log(zip); }
}
