# 挖耳屎小游戏 —— 模块约定（三个模块并行开发，最后合成一个 HTML）

手机网页游戏（竖屏）。画面是"可视耳勺"内窥镜看到的耳道：圆形视野，四周是耳道壁（粉肉色皮肤、细汗毛、皮屑），
中心深处是鼓膜（半透明珍珠灰，有光锥反光）。墙上贴着各种耳屎。玩家用手指**相对拖动**控制耳勺尖（像触控板：
手指移动多少，勺尖就移动多少，手指放在屏幕任何地方都行，不挡视线）。手指按下 = 勺尖贴壁接触；抬起 = 离开。
撬起耳屎边缘 → 慢慢剥下一整片（阻力、卷边）→ 拖到视野边缘外 = 取出。拉太快会撕断，只剥下一部分。
刮到光秃的皮肤太快会疼（发红），碰到中间鼓膜很疼。目标是像看挖耳屎短视频一样解压、逼真、有点难度。

不用任何外部库。纯 Canvas2D + WebAudio。所有代码都是普通脚本（不是 ES module），各自定义一个全局对象：
`WaxPhysics`（physics.js）、`Renderer`（render.js）、`Sfx`（audio.js）、游戏主逻辑在 game.js。
加载顺序：physics.js, render.js, audio.js, game.js。不要用 `export`/`import`。整体包在 IIFE 里，只暴露一个全局名。

## 坐标
世界坐标是 1000×1000 的正方形，代表内窥镜视野。中心 C=(500,500)。
- 视野圆半径 VIEW_R = 480（圆外是黑色镜框）。
- 鼓膜：r < 120 为鼓膜（危险区），120–150 是鼓膜边缘过渡。
- 耳道壁：150 ≤ r ≤ 480。越靠近中心越深、越暗（透视感）。
- 取出：勺尖带着耳屎拖到 r > 470 时，这块算取出。
- 勺尖被限制在 r ≤ 490 以内。
常量放在 `WaxPhysics.CONST = {C:500, VIEW_R:480, DRUM_R:120, DRUM_EDGE:150, EXIT_R:470, TIP_R:14}`。

## Piece（耳屎块；墙上的和被带走的都是同一种对象）
```
{
  id: number,
  type: 'dry' | 'flaky' | 'soft' | 'crust' | 'sheet',
     // dry   干硬片状，黄褐色，中等粘，易碎（撕裂强度低）
     // flaky 薄碎皮屑型，浅黄灰白，粘得浅，碎成小片
     // soft  湿软型，焦糖到深棕，有油光，粘性强但能拉长、撕裂强度中
     // crust 硬痂型，深褐，分层，粘得很牢，要多刮几下才裂开
     // sheet 大片完整薄膜，浅金黄，边缘自然卷起，最解压，撕裂强度高
  state: 'wall' | 'carried' | 'falling' | 'removed',
  gw, gh: 网格宽高（格数）,  cell: 每格世界单位（默认 4）,
  ox, oy: 网格 (0,0) 格左上角的世界坐标（未变换前）,
  angle: 弧度, px, py: 旋转中心（世界坐标）。state==='wall' 时 angle=0。
     格子 (i,j) 中心的世界坐标 = rotate( (ox+(i+0.5)*cell+dx[k], oy+(j+0.5)*cell+dy[k]), 绕(px,py)转 angle )，k=j*gw+i
  mask:  Uint8Array(gw*gh)   1=这格有耳屎
  thick: Float32Array        0..1 厚度/高度（渲染做凹凸光照）
  tone:  Float32Array        0..1 颜色变化噪声（渲染按 type+tone 决定颜色）
  adh:   Float32Array        粘附强度（物理用）
  lift:  Float32Array        0..1 翘起程度（0 平贴，1 完全离开墙面）。渲染：越大阴影越远、越亮、边缘高光
  hooked: Uint8Array         1=这格已离墙、挂在勺子上（剥离中的那一片"舌头"）
  crack: Float32Array        0..1 裂纹程度（crust 被刮出的裂缝，渲染画暗线）
  dx, dy: Float32Array       每格的额外位移（世界单位），剥离时舌头被拉向勺尖、卷边
  version: number            每次数据变化 +1，渲染据此决定要不要重画缓存
  initialCells: number       创建时的格数
}
```

## WaxPhysics（physics.js）
```
WaxPhysics.CONST
WaxPhysics.makePiece(type, cx, cy, size, seed, opts?) -> Piece
    // 在 (cx,cy) 附近生成一块不规则形状的耳屎（size=大致直径，世界单位），形状、厚度、tone、adh 用 seed 决定（可复现）。
    // 只能放在耳道壁区域；opts 可含 {elong: 拉长比, angle: 长轴方向, curl: 初始卷边程度 0..1}
WaxPhysics.createWorld(levelDef, seed) -> world
    // levelDef = { pieces: [{type, x, y, size, elong?, angle?, curl?}], hairs?: number, ... }
world = {
  pieces: Piece[],          // 墙上的 + 带走的 + 已取出的（state 区分）
  skinRed: Float32Array(64*64),  // 皮肤发红程度 0..1，覆盖整个 1000×1000（每格 15.625 单位），渲染叠一层红
  pain: 0..1,               // 当前疼痛（会慢慢消退）
  painTotal: number,        // 累计疼痛（计分用）
  tip: {x, y, down, vx, vy},   // 物理内部记录的勺尖（由 step 的输入更新）
  carryId: id|null,         // 当前挂在勺子上的 piece（state==='carried'）
  events: []                // 每次 step 往里 push，游戏每帧读完后清空
  stats: {removedCells, wholeSheets, tears, totalCells}
}
WaxPhysics.step(world, input, dt)
    // input = {x, y, down}：本帧勺尖世界坐标和是否接触。dt 秒（≤ 1/30，内部可再分步）。
WaxPhysics.remainingFraction(world) -> 0..1  仍在墙上的耳屎格数 / 初始总格数
```
事件（world.events 里的对象，都带 x,y 世界坐标）：
- `{t:'scrape', x,y, speed, onWax:bool}` 每帧接触移动时一次（speed=世界单位/秒）
- `{t:'pry', x,y, amount}` 撬边缘（翘起增加）
- `{t:'crack', x,y, size}` 硬痂裂开 / 干耳屎碎裂，size 0..1
- `{t:'peel', x,y, rate}` 剥离进行中（rate = 每秒离墙格数），持续剥时每帧一次
- `{t:'tear', x,y, cells}` 拉太快撕断，舌头成为独立碎片被带走
- `{t:'detach', x,y, id, cells, whole}` 一块完全离开墙面挂在勺上（whole=true 表示整片没断）
- `{t:'remove', x,y, id, cells, whole}` 带出视野，取出成功
- `{t:'drop', x,y, id}` 带着耳屎时抬手，碎片掉下去重新贴回墙上（弱粘附）
- `{t:'pain', x,y, amount, drum:bool}` 疼了（amount 0..1，drum=碰到鼓膜）
- `{t:'debris', x,y, n, type}` 掉出一些小碎渣（渲染画粒子）

## Renderer（render.js）
```
Renderer.init(canvas, opts)          // canvas 是正方形主画布（CSS 尺寸由游戏决定，内部按 devicePixelRatio 设置像素）
Renderer.resize(cssSize, dpr)
Renderer.setLevel(world, seed)       // 生成该关的耳道背景（皮肤纹理、汗毛、皮屑、鼓膜），缓存到离屏画布
Renderer.draw(world, tip, t)         // 每帧画：背景 → 发红 → 墙上耳屎 → 碎渣粒子 → 带走的耳屎（有投影）→ 耳勺 → LED 光照/暗角/镜框
     // tip = {x, y, down}；t 秒
Renderer.handleEvents(events)        // 读事件生成粒子、闪光等（不要清空数组，游戏负责清空）
Renderer.snapshot() -> HTMLCanvasElement   // 当前画面拷贝（结算时做前后对比）
```
画面要求：写实、好看、舒服（不要恶心、不要卡通）。参考可视耳勺内窥镜画面：暖色 LED 从勺子旁边打光，近处亮、深处暗，
画面中心偏下是耳勺尖（金属勺头，略带反光），周边强暗角，圆形视野外黑色。耳屎要有立体感：厚度凹凸光照、边缘半透明、
翘起的边有投影和高光、湿软的有油光、硬痂有分层和裂纹、干的有颗粒。皮肤：粉肉色，细毛孔，细汗毛顺着耳道方向，
少量白色皮屑。被刮红的地方叠半透明红。
耳勺：从视野下方伸进来的细金属杆 + 椭圆小勺头，勺头中心就是勺尖坐标（不要偏移！之前的教训：工具尖画在别处导致勾不到）。
按下时勺头略压暗/有接触阴影，抬起时有一点悬空投影。
性能：手机 60fps。背景只在 setLevel 时生成一次。每个 Piece 用 version 判断是否重画其缓存（建议每块用 ImageData 按格子算颜色+光照，
再 drawImage 放大并平滑）。被拉动的格子（dx,dy≠0 或 lift>0）可以单独画。

## Sfx（audio.js）
```
Sfx.unlock()            // 第一次触摸时调用（iOS 需要）
Sfx.handleEvents(events)
Sfx.update(dt, tip)     // 持续音（刮擦沙沙声随速度，剥离时的细碎噼啪），没动时淡出
Sfx.setMuted(bool)
Sfx.play(name)          // 'start'|'win'|'star'|'click'|'fail'
```
全部 WebAudio 合成（噪声 + 滤波 + 包络），没有音频文件。要像挖耳屎视频的 ASMR 声：贴近、沙沙、细碎噼啪、湿软的"啵"、
整片撕下的"嘶啦"。不要刺耳。疼痛时轻微低沉提示。也配合 navigator.vibrate（有就用，try/catch）。

## game.js
主循环、输入、关卡、计分、界面（中文）。
- 输入：pointer 事件，整个屏幕都是触控区；相对拖动：tip += (手指位移) × SENS（世界单位/CSS像素，默认按画布大小换算 ×1.0，可在设置里调）。
  按下即 down=true；抬起 down=false。勺尖初始在 (500, 760)。电脑上鼠标也能玩。
- 关卡：12 关，从易到难，引入不同耳屎类型；之后无尽模式（随机生成）。每关有提示语。
- 过关：剩余耳屎 < 3%（或清空）。失败：疼痛条满（pain 到 1 并持续）→ "太疼了"。
- 星级：按用时、疼痛累计、整片取出数量给 1–3 星。存 localStorage（try/catch）。
- 结算界面：星级、用时、整片数、疼痛，前后对比（可左右拖动的分割线）。
- HUD：关卡名、清洁度百分比、疼痛条、计时、暂停/静音按钮。界面竖屏、safe-area。
