# 2D 斯诺克项目（`vanoct/snooker-game-2D`）资产与复用总结

> **2D 源项目本地路径**：`E:\合作项目\台球小游戏`  
> **2D 源项目 GitHub 仓库**：`https://github.com/vanoct/snooker-game-2D`（`main` 最新基线 `8105d26`，16 个测试文件 / 157 项测试全绿）  
> **用途**：供 `vanoct/snooker-game-3D`（本目录 `E:\合作项目\3D斯诺克`）开发 M0 及后续切片时，直接查找与复用 2D 项目经过多轮实测验证的核心代码、音频素材、工程治理配置与手感经验。

---

## 一、可直接 100% 复用的核心资产清单

### 1. 零 DOM 确定性物理与 WPBSA 规则核心（`src/core/`）
**来源目录**：`E:\合作项目\台球小游戏\src\core\`（由 `tsconfig.core.json` 强门禁校验，零 DOM / 零 Node / 零 `Math.random()`）

| 文件 | 核心职责 | 3D 项目复用方式 |
| --- | --- | --- |
| `config.ts` | 标准 12ft 斯诺克球台尺寸（`3.569m × 1.778m`、`R = 0.02625m`）与经用户多轮实测定型的 2.5D 物理参数 | **原封不动复用**，勿随意修改物理手感参数 |
| `types.ts` | 全量领域类型（`BallState`, `TableDimensions`, `PhysicsConfig`, `StrikeInput`, `SessionSnapshot`, `MatchSnapshot`, `CuePostImpactTrail` 等） | **直接复用** |
| `pockets.ts` | `buildTableGeometry(table)` 输出 6 条直库 `segments`、12 处弧形袋角 `jaws`、6 处袋口 `pockets` | **3D 球台唯一几何真源**，`tableBuilder.ts` 直接读取它构建 3D 球台确保零穿模 |
| `quat.ts` | 球体 3D 滚动四元数积分与向量旋转 | **直接复用**，通过 `mesh.quaternion.set(q.x, -q.z, q.y, q.w)` 驱动 3D 球体滚动 |
| `physics.ts` | 120Hz Strang 分裂 2.5D 动力学：CCD 碰撞、齿轮效应（Throw）、弧形袋角反弹、高低杆/加塞滑转耦合、`computeCueStrikeSpeed` | **直接复用**（v2 如需加让点/滑杆/顺逆毛/抬杆扎杆，作为可开关项平滑扩展） |
| `prng.ts` | 确定性种子随机数 | **直接复用** |
| `rack.ts` | 标准 15 红开球阵型 + 蛇彩清台（`snake-clearance`）+ 黑球围球 + 长台拉杆 | **直接复用** |
| `escapeDrills.ts` | 12 种经典固定母球解球训练球形（含清彩黄球解球与参考路线） | **直接复用** |
| `rules.ts` | 完整 WPBSA 规则：开球区摆球、红彩轮换、指球、彩球复位、复合犯规、障碍球（斯诺克）几何判定、自由球、Miss、超分计算 | **直接复用** |
| `aimPreview.ts` | 扫掠射线假想球、分离角与目标袋口自动识别 | **直接复用**，映射到 3D 台面绘制 |
| `stunGuide.ts` | 精确闭合解析定杆 / 90° 分离角推荐（`computeStunTipRecommendation`） | **直接复用**，直接喂给 `CueTipControl` |
| `cueTrajectoryPreview.ts` | 新手档真实 2.5D 物理前瞻母球撞后弯曲轨迹（含加塞吃库、二次碰球、摔袋预警） | **直接复用**，映射到 3D 台面绘制 |
| `shotTrail.ts` | 上一杆母球/目标球轨迹采样记录 | **直接复用** |
| `practiceSession.ts` | 单人自由练球会话（规则清台练习、自由摆球、12 种解球固定母球、多步悔杆） | **直接复用** |
| `matchSession.ts` | 双人对局会话（BO1/3/5、对手犯规 4 选 1、认输本局、平分争黑、合法进球球种统计 `pottedBallCounts`） | **M0 同步迁入，v2 接入 3D 双人 UI** |

### 2. 真实斯诺克采样音效与规划层
- **实录音效素材**：`E:\合作项目\台球小游戏\public\audio\`（全部已裁剪调优的真实 WAV 采样：击球、撞球、开球、撞库、轻推/大力落袋等）。
  - ⚠️ 注意：2D 仓库根目录未跟踪的 `sound/` 为用户原始长录音，**不要**提交到 Git，仅复制 `public/audio/` 即可。
- **音频引擎代码**：`E:\合作项目\台球小游戏\src\audio\soundPlanner.ts` 与 `soundEngine.ts`（零外部依赖 Web Audio API，直接复用；3D 版后续可按需加立体声声像 `StereoPannerNode`）。

### 3. 可参考或直接复用的 React HUD 组件与工程脚本
- **组件参考**（`E:\合作项目\台球小游戏\src\components\`）：
  - `CueTipControl.tsx`（放大版母球击球点控制 + W/A/S/D 微调 + 定杆水平参考线/靶心环/一键对齐，**可直接复用**）
  - `MatchScoreBar.tsx` / `MatchScorePanel.tsx` / `MatchSetupModal.tsx` / `MatchSummaryModal.tsx`（v2 双人对局可直接参考）
- **一键启动框架**：`E:\合作项目\台球小游戏\launcher\` + `一键启动.bat`（UTF-8 无 BOM + CRLF + 自动检测构建与端口顺延 + 自动打开浏览器，3D 仓库按需精简掉 `server` 部分或保留单端构建即可复用）。
- **工程治理与技能体系**：
  - `AGENTS.md`（需将仓库名改为 `vanoct/snooker-game-3D`，保留最新的模型分工：Neon High 方案 → Helium High 编码/修复 → Helium High 并行双轴审查）
  - `GLOSSARY.md`（已沉淀全部斯诺克领域术语，3D 仓库直接沿用并补充 3D 视角/回放术语）
  - `.agents/skills/`（全套汉化项目级 Skills：`code-review`、`tdd`、`grilling`、`domain-modeling`、`writing-for-agents` 等）
  - `docs/agents/`（`domain.md`、`issue-tracker.md`、`triage-labels.md`）与 `docs/adr/0001~0003`
  - `.github/workflows/`（GitHub Pages 自动构建发布工作流）
- **测试基线**（`E:\合作项目\台球小游戏\tests\`）：`physics25d.test.ts`、`rulesBreak.test.ts`、`foulFreeBallMiss.test.ts`、`freeTableAndUndo.test.ts`、`practiceSession.test.ts`、`matchSession.test.ts`、`matchFoulDecisions.test.ts`、`escapeDrills.test.ts`、`rackPlacement.test.ts`、`stunGuide.test.ts`、`cueTrajectoryPreview.test.ts`、`aimAndFastForward.test.ts`、`soundAndLayout.test.ts`（全部可直接迁入守护零回归）。

---

## 二、2D 阶段已敲定的用户偏好与关键踩坑

1. **已定型的操作手感（3D 版应延续）**：
   - **两段式锁定出杆**：移鼠/微调瞄准 → 左键锁定方向 → 调力度与击球点 → 再次左键出杆（右键 / `Esc` 解锁）。
   - **每杆结束后自动归中**：球停稳后击球点自动归中、力度自动恢复默认 `50%`。
   - **四档辅助线**：练习模式为 `新手（真实撞后曲线）→ 练习 → 标准 → 硬核`；对抗模式严格锁定 `练习 / 标准 / 硬核` 三档，且定杆参考辅助仅在练习非硬核档显示。
   - **解球训练语义**：规则清台下加载 12 种解球球形必须**固定母球直接进入 `AIMING`**，不可随意摆母球；摔袋犯规后按规则在 D 区重摆。
   - **球体观感**：保持饱和明亮色泽（避免粉球偏紫偏暗），支持纯白母球与 6 红点职业杯母球切换。
2. **Windows 开发环境注意**：
   - 本机为 Windows PowerShell 5.1（不支持 `&&`/`||`，需用 `;`），执行 `npm.cmd`、`git` 与 `gh.exe`（`'C:\Program Files\GitHub CLI\gh.exe'`）若遇沙盒权限拦截按需提权重试。
   - 批处理文件（如 `一键启动.bat`）必须保持 **UTF-8 无 BOM + CRLF**。
   - 重大切片完成后，先由用户在本地实测确认手感与画面，再推送 `origin/main` 并关闭对应 GitHub Issue。
