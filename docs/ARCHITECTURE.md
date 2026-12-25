# WORLD ROAMER — 架构与模块契约

> 面向开发者（含并行开发的各模块作者）。改动公共契约前请先看这里。

## 1. 技术选型

| 领域 | 方案 | 原因 |
| --- | --- | --- |
| 渲染 | Three.js `WebGLRenderer`（WebGL2），自研 HDR 后期管线 | 兼容微信内置浏览器 / iOS Safari；不依赖 WebGPU |
| 画面 | 实时 3D + 大量程序化着色器（地形、天空、水、云、粒子） | 不依赖外部美术资源即可做到统一的电影感；包体极小 |
| 地球 | NASA Blue Marble 实拍贴图（公有领域）+ 自研大气/昼夜/云层着色 | 真实大陆轮廓与夜间灯光 |
| 声音 | WebAudio 全程序化合成（环境声 + 生成式音乐） | 零音频文件、零版权风险、离线可用 |
| UI | 原生 DOM + CSS（无框架） | 体积小，排版可控 |
| AI | 浏览器 → 自有服务端 `/api/ai` → 模型供应商；无服务端时自动回退到本地「模拟导演」 | 密钥只在服务端；静态部署也能完整游玩 |
| 构建 | Vite + TypeScript，场景按需加载（每个场景一个 chunk） | 首屏只下载地球 |

不使用任何运行时 CDN / 外链字体 / 第三方在线服务，全部资源同源，可在中国大陆网络环境直接访问。

## 2. 目录

```
src/
  core/      应用循环、场景管理、输入、质量自适应、数学工具
  gfx/       后期管线(post)、天空大气(atmosphere)、GLSL 噪声库、地形/水/云引擎
  scenes/    globe / flight / train / flyover / places/*   （每个目录一个场景，默认导出场景类）
  audio/     AudioEngine 契约(types.ts) 与 WebAudio 实现
  game/      世界数据(world/)、存档(store)、动作(actions)、流程控制(controller)、对话契约(dialogue)
  ai/        AI 导演：适配器（mock / remote）、提示词、结构化动作校验
  ui/        DOM 界面：标题、地球面板、HUD、对话、手账、照片、设置
  dev/       开发用场景直达
server/      Node 服务：静态托管 + /api/ai 代理
tools/       截图脚本、资源处理脚本
docs/        文档
```

## 3. 场景契约（`src/core/types.ts`）

```ts
interface GameScene {
  id: string;
  init(ctx: SceneContext, params): Promise<void> | void;   // 创建资源；可异步
  update(dt, time): void;                                   // dt 已乘 timeScale
  render(): void;                                           // 必须经由 ctx.post 输出
  resize(view): void;
  dispose(): void;                                          // 释放几何体/材质/贴图/事件监听
  camera?: THREE.Camera;
  timeline?: SceneTimeline;                                 // 交通/飞越类场景
  debug?(cmd, value): void;
}
```

* 场景文件 `export default class XxxScene implements GameScene`，在 `src/scenes/registry.ts` 以懒加载方式注册。
* **渲染**：`ctx.post.render(scene, camera)`；需要多次绘制时用 `ctx.post.begin()` → 任意 `renderer.render(...)` → `ctx.post.end()`。场景输出**线性 HDR**，不要自己做 tone mapping / sRGB 转换（`ShaderMaterial` 不要加 `colorspace_fragment`/`tonemapping_fragment`）。
* **画面风格**：`ctx.post.setLook({ exposure, bloom, bloomThreshold, contrast, saturation, vignette, grain, lift, gain, temperature }, immediate?)`。切场景时自动重置为默认。
* **需要读场景深度**（体积云、软粒子）：`ctx.post.enableDepthTexture(true)`，然后读 `ctx.post.depthTexture`。
* **质量分级**：`ctx.quality.tier`（0 手机/弱 GPU，1 中，2 桌面独显）。步进次数、实例数量、阴影等必须按 tier 降级；tier 0 必须能在中端手机 30fps 以上运行。分辨率缩放由框架自动处理。
* **输入**：`ctx.input.on('drag' | 'tap' | 'zoom' | 'down' | 'up' | 'key', …)`，返回取消函数，`dispose` 时必须调用。视角环顾统一使用 `core/look.ts` 的 `LookController`。
* **向宿主发事件**：`ctx.emit(event, payload)`。约定事件：
  * 交通/飞越：`'chapter' { title, subtitle? }`、`'done'`（旅程结束，宿主负责切到下一场景）
  * 地球：`'hover' { id | null }`、`'select' { id | null }`
  * 任意：`'notice' { text }`
* **声音**：`ctx.audio`（见 `src/audio/types.ts`）。地球 / 交通 / 飞越场景自己管理 `setAmbience` / `setMusic` / `setParam`；**地点场景的环境声与音乐由控制器按世界数据设置**，场景只需按需 `setParam` 与 `sfx`。

### 3.1 交通场景（flight / train / road / flyover）

`init(ctx, params)`，`params`：

```ts
{ from: { id, name, nameEn?, lat?, lon?, airport? },
  to:   { id, name, nameEn, country, lat, lon, airport? },
  variant?: string,      // train: 'arrival' | 'ascent' | 'descent'
  tod?: number,          // 出发地当地时间（小时）
  rideLength: number }   // 0.6 短 … 1 标准 … 1.6 长，按比例缩放默认时长
```

必须提供 `timeline`：`{ duration, position, paused, linger, chapters, skip() }`

* `position` 可被外部写入（跳转），`paused` 暂停，`linger = true` 时在最美的巡航段循环而不结束（自由欣赏模式）。
* 结束或 `skip()` 时 `ctx.emit('done')`（只发一次）。`skip()` 应快速淡出而不是硬切。
* 每进入一个章节 `ctx.emit('chapter', { title, subtitle })`。

### 3.2 地点场景（places/*）

实现 `PlaceScene`：`camera`、`hotspots()`（世界坐标，id 必须与 `src/game/world/destinations.ts` 中该节点的 hotspot id 一一对应）、`setTimeOfDay(hours, immediate?)`、`setWeather(weather, immediate?)`、`focus?(hotspotId)`、`setPhotoMode?(on)`。

`params`：`{ node, tod, weather, arrival }`。

* 玩家可以拖拽环顾（`LookController`），可选沿预设路径「漫步」（见各场景）。镜头要有极轻微的呼吸感，不允许完全静止。
* 时间与天气变化要平滑过渡（几秒），不要瞬切，除非 `immediate`。
* 标记为 `secret` 的热点位置应放在需要转头/走近才看得到的地方。

### 3.3 地球场景

实现 `GlobeSceneApi`（`src/game/controller.ts`）：`setData`、`select`、`playRoute`、`diveTo`、`setTitleMode`、`markers()`。目的地文字标签由 UI 用 DOM 绘制（读取 `markers()` 的屏幕坐标），地球场景只画 3D 标记点/光环/航线。

## 4. 天空与光照（`src/gfx/atmosphere.ts`）

所有户外场景共用 `Atmosphere`（按太阳高度角插值的艺术化调色板）与 `SKY_GLSL`：

```ts
const atmo = new Atmosphere();
atmo.setTimeOfDay(17.2, { peak: 50, azimuthAtNoon: 180 });   // 或 atmo.setSun(elevDeg, azimDeg)
atmo.setOvercast(0.7); atmo.setFog(0.0004);
atmo.update(dt);                                             // 每帧
material.uniforms = { ...atmo.uniforms, ...own };            // uniform 对象按引用共享
scene.add(new SkyDome(atmo));
// three 内置材质的灯光：atmo.lightDir / atmo.lightColor / uniforms.uAmbientSky / uAmbientGround
```

GLSL：`wrSky(rd)`、`wrSkyBase(rd)`、`wrFog(col, dist, rd)`、`wrHeightFog(col, ro, rd, dist)`、`wrFogColor(rd)`、`wrAmbient(n)`，以及 `uSunDir / uSunColor / uNight …`。统一时间常量见 `TIMES`。

噪声库：`src/gfx/glsl/noise.ts`（`HASH`、`NOISE`、`WORLEY`、`NOISE_TEX`）。

## 5. 游戏状态

* `Store`（`game/store.ts`）：唯一状态 `store.state: GameState`，`store.on(event, fn)`；自动存档到 `localStorage`，照片存 IndexedDB。
* `GameActions`（`game/actions.ts`）：**唯一允许的状态修改入口**，全部对照世界数据校验，非法请求返回 `false`。
* `GameController`（`game/controller.ts`）：流程编排（标题 → 地球 → 交通 → 抵达 → 地点），UI 只与它交互。
* `World`（`game/world`）：静态世界数据查询。
* `Dialogue`（`game/dialogue.ts`）：UI 与 AI 导演之间的契约。

## 6. AI 导演

```
玩家输入 / 世界事件
      │
      ▼
 Dialogue (src/ai)  ──►  Adapter:  remote(/api/ai)  或  mock(本地规则导演)
      │                         │
      │◄── 结构化回复 { lines[], actions[], options[] } ──┘
      ▼
 校验器：动作类型白名单 + id 必须存在于 World + 当前状态下是否可执行
      ▼
 GameActions / DirectorHost.goNode …  →  场景、时间、天气、手账、关系、行程实际改变
```

模型永远拿不到「任意执行」的能力：它只能从固定的动作集合里选，并且每个参数都会被程序校验；校验失败的动作被丢弃，文字仍然展示。真实知识（`factual`）与虚构内容在数据与 UI 两层都做了区分。

## 7. 开发工具

* 场景直达：`/?scene=<id>&p=<json>&t=<秒>&pause=1&q=low|medium|high`
* 截图：`node tools/shot.mjs "scene=dev-sky&p={\"tod\":18.2}" shots/x.png [--w 1280 --h 720] [--mobile] [--landscape] [--seek 30] [--wait 1500] [--shots 3 --every 800] [--eval "js"] [--port 5173]`
  （无 `scene=` 时进入完整游戏流程；`window.__wr = { app, game, ready }`）

## 8. 地形引擎（`src/gfx/terrain/terrain.ts`）

自然景观（雪山、湖泊、峡谷、海岸、冰原）统一用地形引擎渲染：**烘焙的宏观地貌 + 程序化细节**。

```ts
import { Terrain, type TerrainProfile } from '@/gfx/terrain/terrain';

const profile: TerrainProfile = {
  name: 'my-valley',
  waterLevel: 560,                 // 无水面则为 null
  range: [0, 5000],                // 宏观高度范围（米），烘焙时会被钳制
  fineSize: 16000, coarseSize: 72000,   // 精细/粗略高度图覆盖边长（米）。贴地场景可把 fineSize 设小（如 4000–6000 → 约 2–3 m/texel）
  water: { shallow: 0x3fb3a6, deep: 0x0a3d4a, absorb: 0.05, waves: 0.35, foam: 0.25 },
  // 可以很昂贵：只在 init 时烘焙一次。单位：米。
  macro: `float wrMacroH(vec2 p){ ... return h; }`,
  // 可选：高度图分辨率以下的细节（必须便宜）。平整地面（铁轨、道路、建筑地基）请在这里返回 0。
  detail: `float wrDetailH(vec2 p, float minWave, float baseH, float slope){ ... }`,
  // 材质：填 s.albedo / s.rough / s.spec / s.snow / s.emissive
  surface: `void wrSurface(inout WrSurface s){ ... }`,
  uniforms: { /* 自定义 uniform，macro/detail/surface 中声明后即可使用 */ },
};
const terrain = new Terrain(ctx.renderer, atmo, profile, { tier: ctx.quality.tier, center: [cx, cz], baseCell: 2 });
scene.add(terrain.object);
// 每帧：
terrain.update(camera, ctx.post.bufferSize.h, dt);
// CPU 查询（宏观高度，不含细节）：terrain.field.heightAt(x, z) / normalAt / maxAround；含水面：terrain.surfaceAt(x, z)
// 精确高度（含细节，与渲染一致；一次性 GPU 往返，用于摆放物体）：terrain.queryHeights(renderer, [x0,z0,x1,z1,…])
```

* GLSL 可用工具：`noised(p)`（值+导数）、`snoise`、`sfbm`、`wrFbm / wrFbmE / wrFbmR / wrFbmD`、`wrErosion(p, slope, slopeStrength, branch, octaves)`（沿坡向的侵蚀沟壑，见 `profiles.ts` 的 ALPS 示例）、`wrOct(wave0, minWave)`、`wrHash22`；在 `detail`/`surface` 中还可用 `wrBaseH(p)`、`wrBaseGrad(p, e)`、`uWaterLevel`、`uTime`、`uCamPos`。
* `WrSurface` 字段：`pos, n, nLo, h, slope(0 平…1 垂直), slopeLo, dist, mw` 输入；`albedo, rough, spec, snow, emissive` 输出。
* 想要「指定构图」的地貌（U 形谷、一面巨大的北壁、马特洪式尖峰、瀑布悬崖、平整的轨道路基、湖岸村庄台地），直接在 `macro` 里用解析形状与噪声混合（`mix / smoothstep / 距离函数`），再叠加 `wrErosion`。
* 相机远裁剪面建议 ≥ 60000，近裁剪面 ≥ 0.5；地形网格外半径 `terrain.radius`（默认约 37 km）。
* 质量分级已内置（阴影步数、网格密度、高度图分辨率）。tier 0 高度图 1024²。
* 开发预览：`/?scene=dev-terrain&p={"profile":"ALPS","cx":-23500,"cz":10000,"x":-21000,"z":9000,"alt":900,"yaw":1.9,"pitch":-0.12,"tod":17.4,"az":250,"fog":0.00011}`（`src/scenes/dev/terrainTest.ts` 是最小用法示例；WASD/QE 飞行）。
* 在地形上放置的物体（树、房屋、栈桥）用普通 three 网格 / InstancedMesh，自己的材质里 `include SKY_GLSL` 并调用 `wrHeightFog`，这样与地形共享同一套空气透视。
* 体积云：`src/gfx/clouds.ts`（见文件头注释）。
