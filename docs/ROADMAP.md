# React Three Game 能力缺口与实施计划

> 本文档用于指导本引擎（`three-game-engine`）的组件与功能补齐。
> 判定原则：**react-three-game 明确交给应用层（host/userland）的能力**，以及**游戏开发中高频、但缺失会迫使开发者重复造轮子或接入第三方**的功能，才纳入补齐范围。

## 0. 基线与依据

| 项目 | 值 |
| --- | --- |
| react-three-game | `0.0.115`（已安装，锁定版本） |
| three / R3F / React | `0.187` / `9.8` / `19.3` |
| 渲染后端 | WebGPU（`GameCanvas` 不支持 WebGPU 时直接抛错） |
| 官方资料 | GitHub `prnthh/react-three-game` 的 README、ARCHITECTURE、PREFABS、COMPONENTS、LIGHTING 文档 |

**版本差异提示**：官方文档（main 分支）已描述 `ChunkSettings`、`Sky`、`RenderSettings`、`PostProcessing`、`ClusteredLighting`、`DiffuseLightProbe`、`BoneAttachment`，但 `0.0.115` 发布包中没有对应导出。缺口清单中此类项标注为「版本差异」，实现前先确认升级是否可获得，避免重复开发。

---

## 1. 现有能力基线（不重复实现）

官方边界原话：*「The host owns authoritative game state, simulation scheduling, input, networking and persistence.」*
因此以下能力由 react-three-game 提供，本引擎只做适配与组合：

| 能力 | 具体内容 |
| --- | --- |
| 场景文档 | Prefab JSON（节点 + 组件 + 材质表）、打包/引用（PrefabRef）、`PrefabRoot` / `PrefabInstance`、资源预编译后激活 |
| 编辑与 Agent | `PrefabEditor`（选择/变换/撤销）、`window.scene` 批量命令 API、组件 schema 自动生成检查面板 |
| 渲染 | WebGPU `GameCanvas`、阴影、雾、Environment 捕获、5 类灯光、CascadedDirectionalLight |
| 内置组件（21 个） | Transform、Mesh、Geometry、BufferGeometry、Model、AnimatedModel、Sprite、Text、Material、Directional/Point/Spot/Hemisphere/AmbientLight、Environment、Fog、Camera、CameraFollow、Sound、Data、PrefabRef |
| 资源 | `loadModel/loadTexture/loadSound`、AssetRuntime 共享缓存、`useTextureAsset` 等订阅钩子 |
| 事件 | GameEvents：`sensor:enter/exit`、`collision:enter/exit`、pointer 系列；节点级点击事件名 |
| 音频 | `SoundManager`：master/sfx/music 三路音量、BGM 单通道、SoundComponent 支持 3D 衰减与随机音高 |
| 物理（可选插件） | `plugins/crashcat`：fixed/dynamic/kinematicPosition/kinematicVelocity、cuboid/ball/capsule/cylinder/hull/trimesh、sensor、碰撞事件名、Ragdoll、kinematic 工具 |
| 动画 | AnimatedModel：动画状态切换、淡入、句柄 API |
| 工具链 | Node CLI（Prefab ↔ GLB 转换）、headless 构建（文档描述） |

**本引擎已完成（M0）**：引擎状态容器、固定步长调度、系统注册表、暂停/时间缩放、输入动作映射（键盘/鼠标/指针锁定）、音频门面、场景注册与切换、示例场景与扩展组件。
**M1 进行中**：物理运行时封装（`PhysicsProvider`：复用官方 `CrashcatRuntime` 步进，暂停即冻结；碰撞/传感器事件总线、碰撞层暴露、命名物理材质）、查询 API（raycast / shapeCast / overlap / 地面坡度检测）、碰撞体线框调试（`?physicsDebug=1`）、胶囊角色控制器（`CharacterController` 组件：重力/跳跃/斜坡台阶/空中控制/移动平台承载，含内部刚体可被 sensor/射线探测）、输入体系扩展（手柄/触屏虚拟摇杆/重绑定/输入上下文/死区/组合键）、相机装置（`CameraRig`：弹簧臂/遮挡避让/第一人称/FOV/震屏）、鼠标视角设置（灵敏度/反转/平滑 + 锁定提示）。

---

## 2. 能力缺口清单

优先级定义：
- **P0**：不做就无法产出可玩原型（角色、相机、物理、UI、游戏状态机）。
- **P1**：首个完整游戏必需（动画、AI、存档、音频、加载、调试）。
- **P2**：增强项（网络、回放、平台适配、LOD）。

> 说明：「建议实现」列括号内为调研到的现成第三方方案，按 npm 周下载量与生态适配度取最主流者；与 WebGPU 或「单物理世界」约束冲突的已注明。

> **实现状态（截至当前）**：G-01 ✅；G-02 ✅；G-03 ✅；G-04 ✅；G-05 ✅；G-06 ✅；G-07 ✅；G-08 ✅；G-09 🚧 部分实现（移动平台承载，载具/力场/可破坏物待按需实现）；G-10 ✅ 动画状态机；G-11 ✅ 动画事件与根运动；G-12 ✅ 补间/时间轴；G-13 ✅ 粒子与特效；G-14 ✅ 骨骼挂点、Look-at 与 IK。

### A. 角色、输入与相机

| ID | 能力 | 0.0.115 现状 | 缺口带来的痛点 | 建议实现 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| G-01 | 角色控制器（胶囊、重力、跳跃、斜坡/台阶、空中控制、移动平台承载） | 无；官方 demo（parkour）为应用层代码 | 每个项目都要手写并调碰撞参数 | ✅ 已实现：基于 crashcat KCC 的 `CharacterController` 组件；`ecctrl` 因依赖 Rapier 形成双物理世界未采用 | **P0** |
| G-02 | 输入体系扩展：手柄、触屏摇杆、按键重绑定、输入上下文（UI/游戏切换）、死区与组合键 | 键盘动作 + 指针锁定（手柄/触屏/重绑定/上下文已补齐） | 上线前临时补手柄/重绑定，返工大 | ✅ 已实现：`InputManager` 扩展 + `TouchJoystick`，无新增依赖 | **P0** |
| G-03 | 相机系统：第三人称弹簧臂、遮挡避让、第一人称、FOV/震屏、相机状态切换 | 仅 `CameraFollow`（`CameraRig` 已补齐） | 相机穿墙、跟随生硬 | ✅ 已实现：`CameraRig`（弹簧臂 + raycast 遮挡避让 + 第一人称 + FOV/震屏 + `useCameraRig` 模式切换） | **P0** |
| G-04 | 鼠标视角：灵敏度、反转、平滑、锁定提示 | 指针锁定与增量已配置化 | 手感需每个项目重调 | ✅ 已实现：`Engine.look`（灵敏度/水平垂直反转/平滑时间）+ `CameraRig` 消费 + `PointerLockHint` | P1 |

### B. 物理与碰撞

| ID | 能力 | 0.0.115 现状 | 缺口带来的痛点 | 建议实现 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| G-05 | 物理运行时封装：世界创建、固定步长驱动、碰撞层/矩阵、物理材质、事件桥接 | 仅有 crashcat 组件与 ragdoll 导出（已封装） | 需自行把物理接入帧循环与事件系统 | ✅ 已实现：`PhysicsProvider`（世界/查询/暂停冻结）+ 事件总线 + 碰撞层暴露 + 命名物理材质 `PhysicsMaterial`；物理时间缩放列入后续（见 §5.7） | **P0** |
| G-06 | 查询 API：raycast、shapeCast、overlap、地面/坡度检测 | 已导出查询门面 | 角色控制器、拾取、AI 视线全部无法实现 | ✅ 已实现：`PhysicsQueries`（raycast / shapeCast / overlap / `groundCheck` + `slopeAngleFromNormal`）；无碰撞体的渲染网格拾取遗留 three-mesh-bvh | **P0** |
| G-07 | 触发器区域组件（一次性触发、区域计数、进出回调、调试可视化） | sensor 事件已有，组件已补齐 | 门、检查点、伤害区每次重写 | ✅ 已实现：`TriggerVolume`（box/sphere/capsule 传感器、once/冷却、区域计数、`onEnter/onExit` + GameEvents、`?physicsDebug=1` 线框）；遗留：跟随移动节点的触发体同步 | P1 |
| G-08 | 动画 ↔ 布娃娃切换（死亡切换、恢复、命中冲量） | 有 `CrashcatRagdoll`，无与动画的状态切换（已补齐） | 死亡表现需手写 | ✅ 已实现：`RagdollController`（死亡事件触发、命中冲量、隐藏节点 + portal 布娃娃、手动/自动恢复）；遗留：恢复位置不回写节点、需与角色控制器联动禁用 | P1 |
| G-09 | 移动平台、载具、力场、可破坏物 | 无（移动平台已补齐） | 关卡设计受限 | 🚧 部分实现：`MovingPlatform`（kinematicPosition 往返平台，角色承载已验证）；载具/力场/可破坏物按需实现 | P2 |

### C. 动画与表现

| ID | 能力 | 0.0.115 现状 | 缺口带来的痛点 | 建议实现 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| G-10 | 动画状态机：条件过渡、混合、参数、分层（上身/全身） | 仅 `setAnimationState` 单层切换（已补齐） | 角色动作越多越难维护 | ✅ 已实现：`AnimationStateMachine`（条件/trigger/优先级/最短停留/退出时间、全身+上身遮罩分层、交叉淡化）；遗留：无动画资源未做可视化验收、上身遮罩按骨骼名启发式过滤 | P1 |
| G-11 | 动画事件与根运动（脚步音、攻击判定、位移） | 无（已补齐） | 命中时机与位移靠手写计时器 | ✅ 已实现：状态机片段定时事件（派发 GameEvents）+ 根骨骼位移提取（`applyRootMotion` 或 `consumeRootMotion()`）；遗留：根旋转未支持、与 KCC 联动需消费句柄 | P1 |
| G-12 | 补间/时间轴（位移、缩放、材质、相机、UI） | 无（已补齐） | 过场与交互反馈重复实现 | ✅ 已实现：`engine.tweens`（延迟/缓动/重复/yoyo/暂停终止，受暂停与 timeScale 控制）+ `playTimeline`；目标为任意数值属性对象 | P1 |
| G-13 | 粒子与特效（命中、拖尾、环境粒子、贴花） | 无（已补齐） | 打击感与场景氛围缺失 | ✅ 已实现：`ParticleEffect`（CPU 模拟）/ `GpuParticleEffect`（ComputeNode + StorageInstancedBufferAttribute）双路径，InstancedMesh + TSL 公告板，逐实例颜色/透明度，WebGPU 兼容；6 种预设（spark/fire/smoke/dust/trail/muzzle）+ `ParticleEmitter` 组件（持续发射/爆发/事件触发/编辑器 schema，`gpu` 开关）+ `engine.fx` 命令式服务（`burst`/`hit`/`decal`）+ 程序化贴花 | P1 |
| G-14 | 骨骼挂点与 IK（武器挂点、Look-at、脚部贴地） | 文档提及 BoneAttachment，0.0.115 无导出（版本差异） | 换装/持枪/瞄准需手写 | ✅ 已实现：`BoneAttachment`（骨骼名查找 + 异步重试 + 缩放补偿）、`BoneLookAt`（多骨骼叠加、最大偏转、绝对角度恢复）、`TwoBoneIK` / `FootIK`（两骨解析解、pole 弯曲方向、物理地面检测、可选脚掌法线对齐）、共享 `BoneTracker`；遗留：无脊柱注视权重分配、足部仅垂直贴地、IK 假设均匀缩放 | P2 |
| G-15 | 外观变体（换装、队伍色、材质覆盖持久化） | 有 MaterialOverrides 底层 | 角色自定义需重做资源管线 | 变体表 + 材质覆盖组件 | P2 |

### D. 导航与 AI

| ID | 能力 | 0.0.115 现状 | 缺口带来的痛点 | 建议实现 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| G-16 | NavMesh 生成、寻路、路径跟随、避障 | 无 | 任何带敌人的 3D 游戏都需要 | `recast-navigation-js` + `@recast-navigation/three` 封装 + 组件；轻量场景可用 `three-pathfinding` | P1 |
| G-17 | AI 行为框架：状态机/行为树、巡逻/追击/攻击/脱战 | 无（killbox demo 为应用层） | 每种敌人重复写逻辑 | 行为树运行时 + 可编辑节点数据；现成 `yuka`（状态机/转向/感知）、`behavior3js`（行为树） | P1 |
| G-18 | 感知系统：视野锥、射线视线、听觉、仇恨值 | 无（G-06 查询是前置） | AI 无法发现玩家 | 感知组件（依赖查询 API）；`yuka` `Vision` 可直接复用（视野锥 + 障碍遮挡） | P2 |
| G-19 | 刷怪/波次/生成表（含对象池配合） | 无（已补齐） | 关卡节奏需手写 | ✅ 已实现：`createWaveSpawner`（数据表驱动波次：条目间隔、存活统计、清波自动进下一波、关卡完成事件、随时结束；生成/回收全走 `engine.pool`，切场景自动重置） | P1 |

### E. 游戏框架

| ID | 能力 | 0.0.115 现状 | 缺口带来的痛点 | 建议实现 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| G-20 | 游戏状态机（Boot/Menu/Loading/Play/Pause/GameOver）+ 过场 | 本引擎只有 `paused` 与场景 id | 流程散落在 React 组件里 | `GameFlow` 状态机 + 场景切换集成；现成 `xstate`（状态可序列化，便于存档与调试） | **P0** |
| G-21 | 实体生命周期与对象池（生成、回收、跨场景清理） | PrefabInstance 有加载/卸载，对象池无 | 弹幕/敌人频繁生成时 GC 抖动 | ✅ 已实现：`engine.pool`（`registerKind` / `spawn` / `release` / `clear`、槽位复用、句柄失效检测、场景切换自动清空）；刷怪器见 G-19 | P1 |
| G-22 | 存档/读档（文档状态与运行时状态分离、自动存档、版本迁移） | 无 | 上线前必须补，且难 retrofit | ✅ 已实现：`createSaveSystem`（版本字段 + 迁移链 + 损坏/不兼容提示 + 读档失败回滚；存档含 sceneId、活跃实体、应用层状态；暂停菜单存档/读档，玩家位置经 `CharacterController.teleport` 恢复）；遗留：自动存档、异步存储（localforage/IndexedDB）、zod 校验 | P1 |
| G-23 | 设置持久化（画质、音量、按键、语言） | 无（音频有音量 API） | 每个项目写一遍 localStorage | ✅ 已实现：`createSettingsService`（四类设置即时生效 + 单键分区存储 + 分区级容错）+ 暂停菜单设置面板 + 极简中英文字典；画质映射到阴影开关与像素比 | P1 |
| G-24 | 交互系统（可交互物、提示、按键触发、拾取/打开） | 有 pointer 事件，无交互规则 | 点击式玩法重复实现 | ✅ 已实现：`createInteractionService`（准星射线、提示、按键触发、可交互/不可交互区分）+ `Interactable` 组件（事件/拾取隐藏/开门补间）+ `InteractionPrompt` HUD；非物理网格用 `three-mesh-bvh` 加速拾取；暂停与 UI 上下文自动禁用 | P1 |
| G-25 | 对话/任务/剧情（分支、条件、奖励） | 无（point&click demo 为应用层） | 叙事型项目成本高 | 数据驱动对话/任务运行时；对话脚本用 `inkjs`（Ink 剧本编译产物） | P2 |
| G-26 | 属性/伤害/战斗结算/掉落 | 无 | 战斗玩法需从零搭建 | Stats + DamagePipeline + LootTable | P1 |
| G-27 | 数据表与热更新（关卡、敌人、道具配置） | 场景文档可 JSON 化，但无数据表体系 | 数值调整需改代码 | JSON 表 + 校验 + 覆盖机制；校验用 `zod` 或 `ajv` | P2 |

### F. UI / HUD

| ID | 能力 | 0.0.115 现状 | 缺口带来的痛点 | 建议实现 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| G-28 | DOM UI 层：菜单、HUD、背包、设置、对话框，与 3D 事件/状态双向桥接 | 只有 3D Text / Sprite，无 DOM UI 方案 | 每个项目自建 UI 架构 | React DOM 覆盖层 + UI 路由 + GameEvents 桥；3D 锚定用 drei `Html`，组件用 `@radix-ui` 原语 | **P0** |
| G-29 | 输入焦点与手柄 UI 导航 | 无 | 主机/手柄体验缺失 | UI focus manager（配合 G-02）；现成 `@noriginmedia/norigin-spatial-navigation`（TV/手柄空间导航） | P1 |
| G-30 | 常用 HUD 组件（血条、准星、伤害数字、交互提示、小地图） | 无 | 重复开发 | HUD 组件库（3D 锚定 + DOM）；锚定用 drei `Html`，样式用 CSS/Tailwind | P2 |
| G-31 | 本地化（文案表、字体、数字/日期格式） | 无 | 出海项目返工 | i18n 服务 + Text 组件接入；现成 `i18next` + `react-i18next` | P2 |

### G. 音频

| ID | 能力 | 0.0.115 现状 | 缺口带来的痛点 | 建议实现 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| G-32 | BGM 管理：场景切换、淡入淡出、交叉淡化、停战/战斗分层音轨 | `SoundManager` 单 BGM 通道，无淡化 | 切场景音乐硬切 | ✅ 已实现：`createMusicDirector`（sceneId 变化淡出→换曲→淡入、用户音量与过渡进度相乘、未登记场景静音）；遗留：交叉淡化与分层音轨需双通道 | P1 |
| G-33 | 音频池与并发策略：同帧同名音效限流、优先级、3D 衰减校验 | 有 3D 参数，无并发控制 | 连击时爆音/掉帧 | ✅ 已实现：`createSfxPool`（同名并发上限、高优先级抢占、冷却、播放结束归还名额、`stopAll`）；遗留：3D 衰减校验 | P1 |

### H. 资源、性能与调试

| ID | 能力 | 0.0.115 现状 | 缺口带来的痛点 | 建议实现 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| G-34 | 预加载编排与加载页（阶段化进度、失败重试、后台预取） | AssetRuntime 有 pending 计数 | 首次进入黑屏/卡顿 | ✅ 已实现：`createLoadingPipeline`（阶段加权进度、失败记录、从失败阶段续跑）+ `GameFlow.loading/retry` + 加载页进度条（阶段文案/百分比/错误/重试）；遗留：后台预取 | P1 |
| G-35 | 调试面板：FPS、系统耗时、实体数、物理体数、绘制调用、时间缩放、场景热重载 | 无 | 性能问题定位困难 | ✅ 已实现：`?debug=1` 挂载 `DebugPanel`（4Hz 快照：FPS/帧耗时/实体/物理体/绘制调用/最慢系统）+ 时间缩放滑块 0-2；引擎 `metrics` 采集系统耗时，Canvas/物理层分别写入绘制调用与刚体数；遗留：场景热重载 | P1 |
| G-36 | 静态场景流式加载（距离分块、预加载、卸载） | 官方文档有 `ChunkSettings`，0.0.115 未发布（版本差异） | 大场景内存与启动时间 | 先确认升级；否则自研分块加载 | P1 |
| G-37 | LOD、合批、Instancing 易用层与内存预算 | RTG 底层有 mesh batching/instancing | 大规模植被/建筑性能差 | 组件化 LOD + 批处理配置 + 预算告警；three `LOD`/`BatchedMesh`，drei `Instances` 简化 | P2 |
| G-38 | 资源泄漏检测（卸载后对象/纹理/材质残留） | 无 | 长会话内存增长 | 资源审计工具（开发模式） | P2 |

### I. 网络、工具链与发布

| ID | 能力 | 0.0.115 现状 | 缺口带来的痛点 | 建议实现 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| G-39 | 网络同步（权威服务器、快照、插值、预测回滚） | 官方明确由 host 负责 | 多人玩法需从零开始 | 先定义实体同步接口；现成方案 `colyseus`（权威状态同步），传输层可叠 `socket.io` | P2 |
| G-40 | 录制/回放、确定性重放 | FPS demo 有 replay（应用层） | 调试与 Bug 复现困难 | 输入+快照录制（固定步长保证确定性） | P2 |
| G-41 | 测试与 CI：组件单测、headless 场景冒烟、截图回归 | 无 | 引擎改动易回归 | Vitest + `@playwright/test` 冒烟 + drei 场景快照 | P1 |
| G-42 | 平台适配：WebGPU 不可用提示/降级、移动端触控、包体分包 | `GameCanvas` 无 WebGPU 直接抛错 | 部分用户白屏 | 启动能力检测 + 提示页 + 分包；GPU 能力检测用 `detect-gpu` | P1 |
| G-43 | Prefab/存档 schema 版本迁移与校验 | 文档无版本字段约定 | 升级后旧存档/场景失效 | schemaVersion + 迁移器 + 校验；用 `zod` 定义 schema 并做迁移后校验 | P1 |

---

## 3. 实施计划

原则：**先形成可玩的垂直切片，再横向扩展系统**。每个里程碑都以一个可验收 Demo 为终点，避免只交付“框架代码”。

### M0 引擎底座（已完成）

- 引擎状态容器、系统注册表（order / fixed / runWhilePaused）
- 固定步长 + 时间缩放 + 暂停
- 输入动作映射（键盘 / 鼠标 / 指针锁定）
- 音频门面、场景注册与切换、示例场景与扩展组件
- 验收：`npm run typecheck` / `npm run build` 通过；浏览器 WebGPU 场景渲染正常

### M1 可玩角色切片（P0：G-01 ~ G-06、G-20、G-28）

交付物：
1. ✅ `PhysicsProvider`：crashcat 世界（1/60 固定细分步进）、暂停冻结、碰撞层暴露、碰撞/传感器事件总线、命名物理材质、调试线框
2. ✅ 查询 API：raycast / shapeCast / overlap / 地面坡度检测（`groundCheck`）
3. ✅ 角色控制器：胶囊角色体、重力、跳跃、斜坡与台阶、空中控制、移动平台承载
4. ✅ 相机系统：第三人称弹簧臂 + 遮挡避让 + 第一人称切换
5. 游戏流程骨架：Boot → Loading → Play → Pause → GameOver
6. DOM UI 覆盖层：HUD 基础框架 + 暂停菜单

验收：
- 第三人称角色可在含斜坡/台阶/箱子的场景中稳定移动，60 FPS 无抖动
- 相机不穿墙；指针锁定下视角平滑
- 通过菜单开始游戏、暂停、返回主菜单，状态不泄漏

风险：物理固定步长与渲染帧的同步（建议渲染插值）；crashcat 角色控制能力需先做技术验证。

### M2 玩法框架（P1：G-19、G-21 ~ G-24、G-32 ~ G-35）

交付物：
1. ✅ 对象池 + Spawner/波次生成（G-19 / G-21）
2. ✅ 存档/读档 + 设置持久化 + schema 版本迁移
3. ✅ 交互系统（射线交互、提示、按键触发）
4. ✅ 加载流水线与加载页
5. ✅ BGM 导演（淡化/切换）+ 音效池
6. ✅ 调试面板（性能、时间缩放、实体统计）
7. ✅ 触发器区域（G-07）：一次性/冷却、区域计数、进出回调、调试线框（遗留：移动触发体同步）

验收：
- 可从主菜单进入关卡、击杀一波敌人、存档、退出、读档恢复
- 调试面板可定位一个系统耗时热点

### M3 战斗与表现（P1：G-10 ~ G-13、G-26）

交付物：
1. ✅ 属性/伤害管线/受击反馈/掉落（#14）：属性组件与伤害结算、命中事件、DOM 伤害飘字、掉落表、敌人对象池接入、受击闪白 + 特效 + 音效、击杀掉落与准星拾取
2. ✅ 动画状态机 + 动画事件 + 根运动（G-10 / G-11）
3. ✅ 补间系统（G-12）+ 相机震屏（G-03 `useCameraRig().shake`）
4. ✅ 粒子与命中特效（G-13）：预设粒子发射器 + 命令式 `engine.fx`（爆发/命中火花/贴花）
5. ✅ 动画 ↔ 布娃娃切换（G-08）：死亡事件触发、命中冲量、手动/自动恢复（遗留：恢复位置回写、与角色控制器联动禁用）

验收：
- 角色具备 idle/move/attack/hit/death 完整动画与判定
- 命中时有受击动画、特效、音效、伤害数字四件套

### M4 导航与 AI（P1：G-16 ~ G-18）

交付物：
1. NavMesh 烘焙与寻路封装（recast-navigation-js）
2. 行为树运行时与可视化调试
3. 感知（视野/视线/仇恨）+ 巡逻/追击/攻击/脱战
4. 刷怪与关卡节奏配置

验收：
- 敌人可绕障碍巡逻、发现玩家后追击并攻击、丢失目标后脱战

### M5 内容与发布准备（P1/P2：G-29 ~ G-31、G-36 ~ G-38、G-41 ~ G-43）

交付物：
1. HUD 组件库、手柄 UI 导航、本地化
2. 静态场景流式（先确认 RTG 升级是否提供 `ChunkSettings`）
3. LOD/合批/内存预算工具
4. 测试与 CI、WebGPU 能力检测与提示、分包
5. schema 迁移与校验

验收：
- 移动端触控可完成一次完整关卡
- 大场景内存峰值受控；CI 可自动跑场景冒烟

### M6 增强（P2）

网络同步接口与最小实现、录制回放、载具/可破坏物/力场（移动平台已在 G-09 完成）、换装、对话/任务系统。

---

## 4. 技术选型建议

| 领域 | 选择 | 理由 |
| --- | --- | --- |
| 物理 | 继续使用 crashcat（官方插件） | 与 RTG 的组件/事件模型已打通；避免引入 rapier 造成双物理世界 |
| 寻路 | `recast-navigation-js` | three 生态成熟，可离线烘焙 + 运行时查询 |
| 动画 | 自研轻量状态机（three AnimationMixer） | 避免再引一层运行时；与 Prefab 组件 schema 天然兼容 |
| 补间 | 基于 `Engine` 系统自研 | 不新增 rAF 循环，受暂停/时间缩放统一控制 |
| UI | React DOM 覆盖层 + CSS | 与 RTG 的 React 视图模型一致，无需额外 UI 框架 |
| 粒子 | 自研 InstancedMesh + TSL（默认 GPU compute，CPU 模拟兜底） | 保证 WebGPU 兼容；第三方粒子库多为 WebGL 材质 |
| 状态管理 | 引擎内 store + 场景文档 | 运行时状态不进 React 树，避免每帧重渲染 |
| 测试 | Vitest + Playwright | 组件单测 + 浏览器冒烟/截图回归 |

### G-13 GPU 粒子实现方案

- **数据布局**：位置/速度（vec3）、年龄/寿命（float）、缩放（float）各存一份 `StorageInstancedBufferAttribute`，容量固定、槽位轮转复用。
- **模拟（GPU）**：`ComputeNode` 每帧以 `delta` uniform 派发，在 GPU 上积分重力、阻尼与寿命；CPU 仅写入新粒子并维护寿命镜像用于存活计数与对象池复用，无 GPU→CPU 回读。
- **渲染**：`InstancedMesh` 四边形；顶点着色器用 `storage(...).element(instanceIndex)` 读取位置，配合 `positionNode`、`modelWorldMatrixInverse` 与相机朝向的网格旋转做公告板；年龄/寿命派生透明度与颜色，经 varying 传入片元。
- **降级**：组件 `gpu: false`（或渲染器无 `compute()`）时使用 CPU 模拟路径，两套实现共享 `ParticleRuntime` 接口与预设。
- **限制**：连续发射的 CPU 上传为整块缓冲区更新；如需十万级粒子应改为纯 GPU 生成 + 间接绘制。

---

## 5. 约束与风险

1. **WebGPU 硬依赖**：`GameCanvas` 在无 WebGPU 环境直接抛错，必须在启动阶段做能力检测与提示（G-42）。
2. **版本漂移**：官方 main 文档领先于 `0.0.115`，升级前需核对导出差异（`ChunkSettings`、`Sky`、`RenderSettings`、`PostProcessing` 等）。
3. **固定步长一致性**：物理、AI、动画事件应统一走固定步长；渲染插值需单独设计，避免相机抖动。
4. **组件 schema 可序列化**：所有扩展组件的属性必须可 JSON 序列化，否则无法进入编辑器与场景文档。
5. **React 重渲染纪律**：逐帧数据只进引擎可变对象（`engine.time`），React 只订阅离散状态。
6. **对象卸载安全**：PrefabInstance 卸载会释放对象，跨场景句柄需提供失效检测（对应 G-21）。
7. **物理步进由官方 runtime 独占**：`CrashcatRuntime` 以 1/60 固定细分步进，且不读取引擎 `timeScale`；物理时间缩放、自定义碰撞层矩阵与确定性重放需替换其步进逻辑（遗留项，转入 G-40 一并处理）。
8. **运行时 AI 只装配、不创造**：模型不能生成新组件或执行代码，缺口通过 `capability_missing` 声明、由宿主在开发态补齐；契约与生成器见 `docs/ai/runtime-data-rules.md`，决策见 `docs/adr/0001-ai-runtime-component-boundary.md`。

---

## 6. 第一迭代开工清单（M1）

- [x] `src/engine/physics/PhysicsProvider.tsx`：crashcat 世界封装（复用官方运行时步进 + 暂停冻结）
- [x] `src/engine/physics/queries.ts`：raycast / shapeCast / overlap / `groundCheck` 地面坡度检测
- [x] 非物理网格拾取：无碰撞体的渲染网格改用 `three-mesh-bvh`（转入 G-24 交互系统）
- [x] 物理调试线框：复用 crashcat `debugRenderer`（`?physicsDebug=1`）
- [x] 物理事件总线：collision / sensor 事件归一化到引擎层（`physicsEvents.ts`）
- [x] 命名物理材质：`registerPhysicsMaterial` + `PhysicsMaterial` 组件
- [x] 碰撞层暴露：`layers.static` / `layers.moving`
- [ ] 物理时间缩放与自定义碰撞层矩阵（依赖替换 `CrashcatRuntime` 步进，转入 G-40）
- [x] `src/engine/character/CharacterController.tsx`：胶囊移动、跳跃、斜坡台阶
- [x] `src/engine/camera/CameraRig.tsx`：第三人称弹簧臂 + 遮挡避让 + 第一人称
- [x] `src/engine/input/`：手柄/触屏设备抽象、输入上下文与 `TouchJoystick`
- [ ] `src/engine/flow/GameFlow.ts`：Boot / Loading / Play / Pause / GameOver
- [ ] `src/ui/`：HUD 覆盖层与暂停菜单
- [ ] `src/game/scenes/`：角色测试场景（斜坡、台阶、箱子、移动平台）
- [ ] 验收脚本：Playwright 冒烟（进入游戏 → 移动 → 跳跃 → 暂停）

> 后续迭代按 M2 → M5 顺序推进；每个里程碑结束更新本文档的完成状态与新增缺口。
