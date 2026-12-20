# 0004：采用原生 Three.js 3D 渲染层与统一坐标桥接

Status: accepted

我们在 `vanoct/snooker-game-3D` 中保留零 DOM 的 `src/core/` 2.5D 确定性物理与 WPBSA 规则内核，同时以原生 **Three.js（r180+）** 取代 `HTML5 Canvas 2D` 作为浏览器 3D 渲染层，并通过单一坐标/四元数桥接层与单一几何真源确保物理、规则与视觉严格一致。

## 唯一权威坐标与四元数映射

`src/core/` 采用右手坐标系（`+x` 由开球库指向顶库，`+y` 横向穿过台面，`+z` 垂直向下进入台面）；Three.js 采用右手 Y-up 坐标系（台面水平处于 `XZ` 平面，`+Y` 竖直向上）。后续 `src/renderer3d/coords.ts` 是唯一允许执行坐标变换的模块：

- **位置映射**（绕 X 轴保向旋转 $R_x(+90^\circ)$，$\det = +1$，自动保持开球区「左绿中棕右黄」）：
  - $X = x - W/2$
  - $Y = -z$（在台球球心 $z = -R \Rightarrow Y = +R$）
  - $Z = y - H/2$
- **四元数映射**（保持前滚、低杆倒转、左右塞自转方向 100% 一致）：
  - `mesh.quaternion.set(q.x, -q.z, q.y, q.w)`
- **方向向量映射**：
  - 瞄准前向：$\vec{d}_{3D} = (\cos\alpha, 0, \sin\alpha)$
  - 瞄准右向：$\vec{r}_{3D} = (-\sin\alpha, 0, \cos\alpha)$

## 单一几何真源

3D 球台建模（`src/renderer3d/tableBuilder.ts`）必须直接消费 `src/core/pockets.ts` 的 `buildTableGeometry(table)`（6 条直库、12 处圆弧袋角、6 处袋口）与 `src/core/config.ts` 的 `getTableSpots(table)`，禁止在渲染层硬编码另一套库边或点位尺寸，以消除视觉与物理之间的穿模或偏差。

## Considered Options

- **继续使用 Canvas 2D 伪 3D**：无法提供真实的贴杆视角（Cue-Line View）、自由环绕观察、库边遮挡景深以及球房灯箱 PBR 反射质感。
- **引入 React Three Fiber（R3F）**：增加 React 版本耦合与声明式 reconciler 抽象开销；斯诺克场景对象数量少（22 颗球 + 1 张静态台面 + 1 支球杆）且需要与 120Hz 定步长仿真循环和细粒度材质/阴影/相机阻尼紧密配合，原生 Three.js 更直接可控。
- **改用通用 3D 刚体物理引擎（Cannon / Rapier / Ammo）**：会破坏已调校验证的 2.5D 斯诺克手感（齿轮效应 Throw、弧形袋角吃吐袋、低杆倒转、确定性种子开球），且增加大幅测试与回归成本。
- **原生 Three.js r180+ + 纯 TS 物理内核 + 统一坐标/几何桥接（已采纳）**：最小化依赖锁定与运行时开销，完全复用现有 15 个核心模块与全部 core 单测。

## Consequences

- `src/core/` 继续严禁引入 `three`、`window`、`document`、Node API 或 `Math.random()`；`tsconfig.core.json`（含 `"lib": ["ES2022"]` 与 `"types": []`）持续守卫零 DOM 及零 Node / 外部全局类型边界。
- 所有 3D 渲染、相机、射线检测（Raycaster）与瞄准辅助线均需经由唯一坐标桥接函数与核心层交换位置、方向和四元数，严禁在各组件内手写分散的轴翻转公式。
- 物理落袋与库边碰撞判定以 `buildTableGeometry(table)` 为唯一权威来源，任何球台尺寸调整会自动同步至 3D 几何构建。
