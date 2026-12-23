# 挖耳屎

手机竖屏解压小游戏：用可视耳勺的内窥镜视角，从翘起的边撬进去，把耳屎慢慢整片剥下来，拖出视野就算取出。12 关加无尽模式，不依赖任何外部库。

![游戏画面](docs/screenshot.png)

## 目录

- `src/`：源码（`physics.js` 剥离手感，`render.js` 画面，`audio.js` 音效，`game.js` 关卡和流程，`shell.html` 页面外壳）
- `build.js`：把 `src/` 合成一个文件 `dist/index.html`
- `dist/`：要发布的网页
- `test/`：测试脚本
- `CONTRACT.md`：各模块之间的约定

## 本地构建

需要 Node.js，不用安装任何依赖：

```
node build.js
```

然后用浏览器打开 `dist/index.html`。改了 `src/` 之后，先构建再提交。

## 发布到 Cloudflare Pages

| 设置 | 填写 |
| --- | --- |
| Production branch | `main` |
| Framework preset | None |
| Build command | `node build.js` |
| Build output directory | `dist` |

之后每次推送到 `main`，网站会自动更新。

## 测试

`node test/physics_test.js` 不用装依赖。目前有一条「慢慢拉」的计时检查不通过（剥得比预设的 1.2 秒快一点），是调过手感后的已知情况。其他测试需要另外安装 `jsdom` 和 `@napi-rs/canvas`。
