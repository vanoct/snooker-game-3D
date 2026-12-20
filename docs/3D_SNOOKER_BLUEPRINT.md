# `vanoct/snooker-game-3D` 架构蓝图与开发流程总纲

> **GitHub 仓库**：https://github.com/vanoct/snooker-game-3D  
> **关联工单**：`#1`（v1 父工单）、`#2`（M0）、`#3`（T1）、`#4`（T2）、`#5`（T3）、`#6`（T4）、`#7`（T5）  
> **2D 复用资产清单**：详见 [2D_PROJECT_REUSE_SUMMARY.md](./2D_PROJECT_REUSE_SUMMARY.md)

---

## 一、核心技术架构

- **技术栈**：React 19 + TypeScript 5.7（`strict`）+ Vite 6 + **Three.js（r180+）** + Vitest 3。
- **物理与规则零重写**：100% 复用 `E:\合作项目\台球小游戏\src\core\` 的零 DOM 确定性 120Hz 2.5D 物理与 WPBSA 规则引擎（不引入 Cannon/Rapier/Ammo 等通用刚体物理引擎）。
- **2D Core ↔ Three.js 唯一权威坐标映射（`src/renderer3d/coords.ts`）**：
  - 位置：$X = x - W/2,\ Y = -z\ (\text{在台 } +R),\ Z = y - H/2$（保向旋转 $R_x(+90^\circ),\ \det = +1$，自动满足 WPBSA 开球区「左绿中棕右黄」）。
  - 四元数：`mesh.quaternion.set(q.x, -q.z, q.y, q.w)`（保证前滚、低杆倒转、左右塞自转方向 100% 正确）。
  - 瞄准前向 $\vec{d}_{3D} = (\cos\alpha, 0, \sin\alpha)$，右向 $\vec{r}_{3D} = (-\sin\alpha, 0, \cos\alpha)$。
- **程序化 12ft 球台零穿模（`src/renderer3d/tableBuilder.ts`）**：直接读取 `buildTableGeometry(table)` 的 6 条直库、12 处圆弧袋角、6 处袋口及 `getTableSpots(table)`，胶边鼻高 `1.38R`，袋口真实镂空配深暗袋井与 0.28s 视觉落袋动画。

---

## 二、相机、操控与画质分级

- **多机位平滑相机（`cameraController.ts`）**：`1` 贴杆视角（眼高 `0.10m~0.65m` 可调 + 库边防穿模抬头）、`2` 自由环绕视角、`3` 经典顶视视角，出杆后支持「起身跟球」或「保持眼位」，帧率无关指数阻尼插值。
- **两段式 3D 出杆交互**：自由瞄准（`Shift` 精密微调）→ 左键锁定方向 → 纵向拖鼠拉杆或力度条调力 + `CueTipControl` → 再次左键 / `Space` 出杆（右键 / `Esc` 解锁）；3D 球杆贴库微抬防穿模 + 四段出杆动画。
- **球房质感与三档画质（`lightingEnv.ts` / `qualityProfile.ts`）**：程序化球房 PMREM 顶部三联灯箱反射 + `MeshPhysicalMaterial` 清漆球体 + 6 红点 Pro-Cup 母球 + 轻量贴地接触阴影（Contact Shadow）+ 近景台呢微纤维 PBR 纹理；支持 **流畅 / 均衡 / 精细** 热切换与持久化。

---

## 三、v1 里程碑切片与工单映射

1. **M0（`#2`）**：新仓库脚手架、核心物理/规则与实录音效底座迁移（`typecheck` + `tsconfig.core.json` + 全量 core 单测 + `build` 全绿）。
2. **T1（`#3`）**：Three.js 场景底座、`coords.ts` 坐标/四元数桥接、程序化 12ft 球台与 22 颗球渲染（含 `coords.test.ts`）。
3. **T2（`#4`）**：多视角相机、两段式 3D 操瞄/出杆、Raycaster 3D 摆球，接通 `PracticeSession` 与实录音效形成完整可玩闭环。
4. **T3（`#5`）**：3D 瞄准辅助线体系（4 档 + 定杆参考 + 新手撞后曲线 + 轨迹残影）与 3D 球杆四段动画。
5. **T4（`#6`）**：PMREM 球房灯箱环境光、清漆球、接触阴影、近景台呢微纤维与三档画质热切换。
6. **T5（`#7`）**：零 DOM 确定性多倍速慢放回放（`src/core/shotReplay.ts`，`0.25x/0.5x/1x/2x`）与 v1 体验收口。

---

## 四、开发流程与模型分工

- **开发方案**：`Gemini Neon (High)` 生成每个切片的边界、接口与测试方案。
- **代码编写与修复**：带写权限的 `Gemini Helium (High)` 子智能体实施业务代码、配置、测试与审查修复。
- **双轴代码审查**：每轮实现后并行派发两个独立只读 `Gemini Helium (High)` 子智能体，按 `.agents/skills/code-review/SKILL.md` 分别执行 **Standards** 与 **Spec** 审查并分开汇报。
- **提交与发布**：门禁全绿（`typecheck` + `test` + `build`）且经用户实测确认后，再推送 `main` 并关闭对应 GitHub Issue。
