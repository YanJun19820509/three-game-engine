# 运行时数据规则（AI 生成契约）

> `rulesVersion`: 1
> 适用范围：运行时由 AI 生成「节点 + 组件 + 属性」命令，经校验后增量应用到场景文档。
> 本文档同时是人类可读规范与模型输入。**第 6 节（能力清单）由 `getComponents()` 生成，禁止手改。**

## 0. 使用方式

- 运行时只注入文档中「注入开始」与「注入结束」两个标记之间的内容（避免正文里的标记字样干扰解析）。
- 能力清单（L1）单独维护，按需求裁剪后注入，避免超出上下文预算。
- 模型输出必须经过第 7 节的校验；校验不过不得应用到文档。

注入预算参考：

| 层 | 内容 | 预算 |
| --- | --- | --- |
| L0 | 第 1–5 节（硬约束与语法） | ≈ 700 tokens |
| L1 | 第 6 节裁剪后的组件清单 | ≤ 2500 tokens |
| L2 | 第 8 节按需求检索的 2–3 条示例 | ≤ 450 tokens |

<!-- INJECT:START -->

## 1. 输出契约

1. **只输出一个 JSON 对象**，不要 Markdown 围栏、不要解释文字、不要注释：

```json
{
  "expectedRevision": "rev_12",
  "commands": []
}
```

2. **命令是增量补丁**。禁止输出整份场景，禁止"清空后重建"。
3. **单批次上限**：≤ 30 条命令，≤ 50 个新增节点。超出请拆成多批并在回复中说明。
4. **不确定就声明，不要猜**。目标能力不存在时输出：

```json
{ "op": "capability_missing", "need": "开炮", "reason": "无弹道/伤害能力", "fallback": "用粒子+音效近似" }
```

5. 除 `capability_missing` 外，其余命令必须可被第 7 节校验器接受；一次失败会自动重试最多 2 次，仍失败则整批丢弃。

## 2. 单位与坐标系

- 长度：米；角度：弧度；向上轴：`+Y`；右手系。
- `position` / `rotation` / `scale` 均为**相对父节点**的局部坐标；`rotation` 为 XYZ 欧拉角。
- 节点缺省 `Transform` 为 `position [0,0,0]`、`rotation [0,0,0]`、`scale [1,1,1]`。

## 3. 节点规则

1. `id` 必须匹配 `^[a-z][a-z0-9_-]{2,63}$`，全局唯一；不得复用已删除的 id。
2. 新增节点必须指定存在的 `parentId`；根节点 id 由宿主在场景摘要中给出。
3. 每个节点**最多一个 `Transform`**；几何槽、材质槽各最多一个。
4. 节点级开关只能通过 `hidden` / `disabled`，不要用 `scale: [0,0,0]` 隐藏。
5. 受保护节点：场景摘要里的 `protectedIds` 中的 id 不得删除、不得改 `type`、不得移除组件；只允许改数值属性。
6. 删除父节点会级联删除子树；确认子节点不再需要时才可删除。

## 4. 命令表

| op | 必填 | 说明 |
| --- | --- | --- |
| `add` | `parentId`, `node` | 新增子树。`node` 为 `{ id, name?, components: { key: { type, properties } } }` |
| `patch` | `id`, `components` | 属性深合并。只写要改的键，未写的保持原值 |
| `replaceComponent` | `id`, `key`, `component` | 整体替换某槽位组件；`component: null` 等于移除 |
| `remove` | `id` | 移除节点及其子树 |
| `move` | `id`, `parentId` | 换父节点，保留局部变换 |
| `transform` | `id` | 写 `position` / `rotation` / `scale` 中的任意项 |
| `material` | `id`, `material` | 新建或覆盖材质定义，并在节点上引用 |
| `capability_missing` | `need` | 声明缺口（见第 1 节） |

示例：

```json
{
  "expectedRevision": "rev_12",
  "commands": [
    {
      "op": "add",
      "parentId": "world",
      "node": {
        "id": "crate-left",
        "components": {
          "transform": { "type": "Transform", "properties": { "position": [-3, 1, 0] } },
          "mesh": { "type": "Mesh", "properties": { "castShadow": true } },
          "geometry": { "type": "Geometry", "properties": { "geometryType": "box", "args": [1, 1, 1] } },
          "material": { "type": "Material", "properties": { "materialId": "stone" } },
          "physics": { "type": "CrashcatPhysics", "properties": { "type": "dynamic", "colliders": "cuboid" } }
        }
      }
    },
    { "op": "patch", "id": "crate-left", "components": { "geometry": { "properties": { "args": [2, 1, 1] } } } }
  ]
}
```

## 5. 属性取值规则

| 类型 | 允许值 | 说明 |
| --- | --- | --- |
| `string` | JSON 字符串 | 不得为空字符串，除非清单声明允许 |
| `number` | JSON 数字 | 必须在 `min`/`max` 之间；禁止 `NaN` / `Infinity` |
| `boolean` | `true` / `false` | — |
| `color` | `"#rrggbb"` | 小写十六进制 |
| `select` | `options` 中的某个 `value` | 不得自造枚举值 |
| `vector2` | `[x, y]` | 长度必须为 2 |
| `vector3` | `[x, y, z]` | 长度必须为 3 |
| `array` | JSON 数组 | 元素类型按组件清单声明 |
| `object` | JSON 对象 | 必须是可序列化字面量 |

硬性禁止：

- 函数、表达式、模板字符串、正则、`undefined`、`NaN`、`Infinity`、注释、稀疏数组。
- 清单里未列出的属性键（包括拼写变体、驼峰/下划线混用）。
- 用字符串代替数值（`"1.5"`），或用数值代替数组（`1` 代替 `[1, 0, 0]`）。
- 组件 `type` 使用清单外的名称；组件 `key` 重复。

组件 `key` 约定：默认取 `type` 的小写形式（`Transform` → `transform`）；同类型需要多个实例时用 `type_1`、`type_2`（仅对有该能力的组件有效）。

## 6. 能力清单（L1，由 registry 生成）

> 本节由 `npm run rules:build` 从 `getComponents()` 生成，包含每个组件的 `name` / `slot` / `description` / 属性类型 / 默认值 / 取值范围。
> 运行时按需求裁剪：只注入本次会用到的 3–8 个组件，避免上下文膨胀。

<!-- GENERATED:CAPABILITIES:START -->
> 由 `npm run rules:build` 从组件注册表生成，共 36 个组件；digest `2891ef29d27d`。请勿手改。
> 注入时按需求裁剪：只给本次会用到的 3–8 个组件。

| 组件 | 槽位 | 说明 | 属性（名 类型 = 默认值） |
| --- | --- | --- | --- |
| `AmbientLight` | `object` | — | `color` color = `"#ffffff"`<br>`intensity` number = `1` （0–…） |
| `AnimatedModel` | `object` | — | `filename` string = `""`<br>`animationState` string = `""`<br>`fadeDuration` number = `0.18`<br>`castShadow` boolean = `true`<br>`receiveShadow` boolean = `true`<br>`frustumCulled` boolean = `false`<br>`autoUpdate` boolean = `true`<br>`emitClickEvent` boolean = `false`<br>`clickEventName` string = `""` |
| `AnimationStateMachine` | — | 基于自建 AnimationMixer 的状态机：条件过渡、参数/trigger、全身与上身遮罩分层；需与 AnimatedModel 同节点 | `definitionJson` string = `"{\"states\":[],\"transitions\":[]}"` ：状态机 JSON：states / transitions / defaultState<br>`upperBodyBones` string = `"spine,chest,neck,head,shoulder,upperarm"` ：上身层轨道匹配的骨骼名关键字（逗号分隔）<br>`applyRootMotion` boolean = `false` ：自动把根运动位移应用到节点<br>`rootMotionBone` string = `"root"` ：根骨骼名<br>`rootMotionScale` number = `1` ：根运动缩放 |
| `BoneAttachment` | — | 把节点绑定到目标骨骼：偏移/旋转/缩放、骨骼缩放补偿、异步加载重试 | `boneName` string = `""` ：目标骨骼名称（大小写不敏感）<br>`targetNodeId` string = `""` ：目标节点 id；留空则在场景中查找<br>`offset` vector3 = `[0,0,0]` ：相对骨骼的偏移（米）<br>`rotation` vector3 = `[0,0,0]` ：相对骨骼的旋转（弧度）<br>`scale` number = `1` （0.001–…） ：挂点本地缩放<br>`compensateScale` boolean = `true` ：抵消骨骼/模型缩放，保持挂点世界尺寸 |
| `BoneDemo` | — | 程序化人形骨骼链（head/shoulder/elbow/hand/hip/knee/foot），用于演示骨骼挂点与 IK | `color` string = `"#f472b6"` ：身体颜色<br>`sway` number = `0.15` （0–…） ：骨盆摆动幅度（弧度）<br>`speed` number = `0.8` （0–…） ：摆动速度<br>`modelScale` number = `0.9` （0.05–…） ：模型整体缩放 |
| `BoneLookAt` | — | 骨骼注视：head/neck 看向目标节点或世界坐标，带最大偏转角与权重 | `rigNodeId` string = `""` ：骨架节点 id；留空为当前节点<br>`targetNodeId` string = `""` ：注视目标节点 id<br>`targetPosition` vector3 = `[0,0,0]` ：静态注视目标（世界坐标）<br>`bones` string[] = `["head"]` ：参与注视的骨骼名<br>`weights` number[] = `[1]` ：每根骨骼的权重<br>`weight` number = `1` （0–1） ：全局权重<br>`maxAngle` number = `60` （0–180） ：最大偏转角度（度）<br>`forwardAxis` select = `"z"` （可选：z / -z / x / -x） ：骨骼模型前向轴 |
| `BufferGeometry` | `geometry` | — | `positions` number[] = `[0,0,0,1,0,0,0,1,0]`<br>`indices` number[] = `[0,1,2]`<br>`normals` number[] = `[]`<br>`uvs` number[] = `[0,0,1,0,0,1]`<br>`groups` array = `[]`<br>`computeVertexNormals` boolean = `true` |
| `Camera` | `object` | — | `projection` select = `"perspective"` （可选：perspective / orthographic）<br>`fov` number = `50` （1–179）<br>`near` number = `0.1` （0.001–…）<br>`zoom` number = `1` （0.01–…）<br>`far` number = `1000` （0.1–…）<br>`orthographicSize` number = `10` （0.01–…）<br>`focus` number = `10` （0.001–…）<br>`filmGauge` number = `35` （0.01–…）<br>`filmOffset` number = `0` |
| `CameraFollow` | — | — | `targetId` string = `""`<br>`positionOffset` vector3 = `[0,16,20]`<br>`targetOffset` vector3 = `[0,1,0]`<br>`followSpeed` number = `7.5` （0–…） |
| `CharacterController` | — | 胶囊角色控制器：重力、跳跃、斜坡台阶、空中控制、移动平台承载 | `moveSpeed` number = `5` ：水平移动速度（米/秒）<br>`jumpSpeed` number = `6.5` ：起跳初速度（米/秒）<br>`gravity` number = `20` ：重力加速度（米/秒²）<br>`airControl` number = `0.35` ：空中水平控制比例（0-1）<br>`turnSpeed` number = `12` ：转身平滑速度<br>`stepHeight` number = `0.4` ：可跨越台阶高度（米）<br>`capsuleRadius` number = `0.35` ：胶囊半径（米）<br>`capsuleHalfHeight` number = `0.6` ：胶囊圆柱段半高（米）<br>`maxSlopeAngle` number = `50` ：可行走最大坡度（度）<br>`cameraRelative` boolean = `true` ：是否按相机朝向移动 |
| `CrashcatPhysics` | — | — | `type` select = `"fixed"` （可选：fixed / dynamic / kinematicPosition / kinematicVelocity）<br>`colliders` select = `"cuboid"` （可选：cuboid / ball / capsule / cylinder / hull / trimesh）<br>`sensor` boolean = `false`<br>`friction` number = — （0–1） ：摩擦系数<br>`restitution` number = — （0–1） ：弹性系数<br>`capsuleRadius` number = — （0.01–…） ：胶囊半径（米）<br>`capsuleHalfHeight` number = — （0–…） ：胶囊圆柱段半高（米）<br>`cylinderRadius` number = — （0.01–…） ：圆柱半径（米）<br>`cylinderHalfHeight` number = — （0–…） ：圆柱半高（米）<br>`linearVelocity` vector3 = `[0,0,0]`<br>`angularVelocity` vector3 = `[0,0,0]`<br>`collisionEnterEventName` string = `""`<br>`collisionExitEventName` string = `""`<br>`sensorEnterEventName` string = `""`<br>`sensorExitEventName` string = `""` |
| `Data` | `data` | — | `data` object = `{}` |
| `DirectionalLight` | `object` | — | `color` color = `"#ffffff"`<br>`intensity` number = `1`<br>`castShadow` boolean = `false`<br>`shadowMapSize` number = `512`<br>`shadowBias` number = `0`<br>`shadowNormalBias` number = `0`<br>`shadowIntensity` number = `1` （0–1）<br>`shadowRadius` number = `1` （0–…）<br>`shadowCascades` number = `1` （1–4）<br>`shadowDistance` number = `100` （1–…）<br>`shadowAutoUpdate` boolean = `true`<br>`shadowCameraNear` number = `0.5`<br>`shadowCameraFar` number = `500`<br>`shadowCameraTop` number = `5`<br>`shadowCameraBottom` number = `-5`<br>`shadowCameraLeft` number = `-5`<br>`shadowCameraRight` number = `5`<br>`targetOffset` vector3 = `[0,-5,0]` |
| `Environment` | `environment` | — | `intensity` number = `1` （0–…）<br>`resolution` number = `256` （64–…）<br>`background` boolean = `true`<br>`backgroundIntensity` number = `1` （0–…）<br>`backgroundBlurriness` number = `0` （0–1）<br>`environmentRotation` vector3 = `[0,0,0]`<br>`backgroundRotation` vector3 = `[0,0,0]` |
| `Fog` | `fog` | — | `color` color = `"#ffffff"`<br>`near` number = `10` （0–…）<br>`far` number = `100` （0–…） |
| `FootIK` | — | 脚部贴地：逐脚地面检测 + 两骨 IK，支持脚掌法线对齐 | `rigNodeId` string = `""` ：骨架节点 id；留空为当前节点<br>`leftHipBone` string = `""` ：左大腿骨骼名<br>`leftKneeBone` string = `""` ：左小腿骨骼名<br>`leftFootBone` string = `""` ：左脚骨骼名<br>`rightHipBone` string = `""` ：右大腿骨骼名<br>`rightKneeBone` string = `""` ：右小腿骨骼名<br>`rightFootBone` string = `""` ：右脚骨骼名<br>`pole` vector3 = `[0,0,1]` ：膝盖朝向（骨架局部空间）<br>`footOffset` number = `0.03` （-0.5–…） ：脚底离地余量（米）<br>`maxAdjust` number = `0.5` （0–…） ：单脚最大调整距离（米）<br>`weight` number = `1` （0–1） ：IK 权重<br>`alignFoot` boolean = `false` ：脚掌上方向对齐地面法线 |
| `Geometry` | `geometry` | Shared primitive geometry. For repeated boxes use args [1,1,1] and Transform.scale for dimensions, so differently sized pieces can batch. | `geometryType` select = `"box"` （可选：box / sphere / plane / cylinder / torus）<br>`args` number[] = （动态） ：Ordered geometry constructor arguments. Meanings depend on geometryType. |
| `HemisphereLight` | `object` | — | `skyColor` color = `"#ffffff"`<br>`groundColor` color = `"#444444"`<br>`intensity` number = `1` （0–…） |
| `Interactable` | — | 准星交互目标：提示、按键触发事件、拾取隐藏、开门补间（非物理网格 BVH 拾取） | `prompt` string = `"交互"` ：准星对准时显示的提示文案<br>`enabled` boolean = `true` ：是否参与交互<br>`eventName` string = `""` ：交互时派发的 GameEvents 名称，留空不派发<br>`hideOnInteract` boolean = `false` ：交互后隐藏并注销（拾取）<br>`openRotation` vector3 = — ：交互后补间到的欧拉角（角度制），null 不旋转（开门）<br>`openDuration` number = `0.6` ：开门补间时长（秒） |
| `Material` | `material` | — | `attach` string = `"material"`<br>`materialId` string = `"default"` |
| `Mesh` | `object` | Renderable mesh. Compatible shared geometry/materials instance automatically; keep instanced enabled for repeated pieces. | `visible` boolean = `true`<br>`castShadow` boolean = `true`<br>`receiveShadow` boolean = `true`<br>`instanced` boolean = `true` ：Allow automatic batching with matching geometry, material and shadow flags. Selection and click events can require separate meshes.<br>`emitClickEvent` boolean = `false`<br>`clickEventName` string = `""` |
| `Model` | `object` | — | `filename` string = `""` ：Model asset path, relative to the prefab basePath, or an absolute URL.<br>`emitClickEvent` boolean = `false`<br>`clickEventName` string = `""`<br>`repeat` boolean = `false`<br>`repeatAxes` array = `[{"axis":"x","count":1,"offset":1}]` |
| `MovingPlatform` | — | 往返移动平台；需同时挂 CrashcatPhysics(type=kinematicPosition) 才能承载角色 | `offset` vector3 = `[0,0,-6]` ：往返位移（米）<br>`speed` number = `1.2` （0–…） ：移动速度（米/秒）<br>`pauseDuration` number = `0.5` （0–…） ：端点停留时间（秒）<br>`phase` number = `0` ：起始相位（0-1） |
| `ParticleEmitter` | — | WebGPU 粒子发射器：预设粒子、持续发射、GameEvents 触发爆发 | `preset` select = `"spark"` （可选：spark / fire / smoke / dust / trail / muzzle）<br>`gpu` boolean = `true` ：使用 GPU 计算粒子<br>`emitting` boolean = `true` ：是否发射<br>`rate` number = `0` （0–…） ：持续发射速率（个/秒）<br>`burstCount` number = `16` （1–…） ：每次爆发的粒子数<br>`burstOnStart` boolean = `false` ：挂载时立即爆发一次<br>`burstInterval` number = `0` （0–…） ：自动重复爆发间隔（秒）<br>`triggerEvent` string = `""` ：触发爆发的 GameEvents 名称<br>`direction` vector3 = `[0,1,0]` ：发射方向（世界空间）<br>`offset` vector3 = `[0,0,0]` ：发射点相对节点的偏移<br>`radius` number = `0` （0–…） ：发射区域半径（米）<br>`colorStart` string = `""` ：起始颜色覆盖（留空用预设）<br>`colorEnd` string = `""` ：结束颜色覆盖（留空用预设）<br>`sizeScale` number = `1` （0–…） ：尺寸缩放<br>`speedScale` number = `1` （0–…） ：速度缩放<br>`lifetimeScale` number = `1` （0–…） ：寿命缩放<br>`opacity` number = `1` （0–1） ：整体不透明度<br>`maxParticles` number = `256` （8–4096） ：粒子池容量 |
| `PhysicsMaterial` | — | 把注册表里的物理材质（摩擦/弹性/组合模式）应用到节点刚体 | `materialId` string = `""` ：已注册的物理材质 id |
| `PointLight` | `object` | — | `color` color = `"#ffffff"`<br>`intensity` number = `1` （0–…）<br>`distance` number = `0` （0–…）<br>`decay` number = `2` （0–…）<br>`castShadow` boolean = `false`<br>`shadowMapSize` number = `512` （64–2048）<br>`shadowBias` number = `0` （-1–1）<br>`shadowNormalBias` number = `0` （-1–1）<br>`shadowIntensity` number = `1` （0–1）<br>`shadowRadius` number = `1` （0–…）<br>`shadowAutoUpdate` boolean = `true`<br>`shadowCameraNear` number = `0.5` （0.001–…）<br>`shadowCameraFar` number = `500` （0.1–…） |
| `PrefabRef` | — | — | `url` string = `""` |
| `RagdollController` | — | 动画与布娃娃切换：死亡事件触发、命中冲量、恢复/自动恢复 | `scale` number = `1` ：布娃娃缩放<br>`color` color = `"#f97316"` ：布娃娃颜色<br>`stabilize` boolean = `true` ：启用稳定约束<br>`positionOffset` vector3 = `[0,-0.95,0]` ：布娃娃生成位置相对节点的偏移<br>`deathEventName` string = `""` ：触发死亡的 GameEvents 名称<br>`hitImpulse` number = `0` （0–…） ：命中冲量强度<br>`autoRestore` boolean = `false` ：是否自动恢复<br>`restoreDelay` number = `4` （0–…） ：自动恢复延迟（秒） |
| `Sound` | — | — | `eventName` string = `""`<br>`autoplay` boolean = `false`<br>`loop` boolean = `false`<br>`clips` string[] = `[]`<br>`clipMode` select = `"single"` （可选：single / random / sequence）<br>`positional` boolean = `false`<br>`refDistance` number = `1`<br>`maxDistance` number = `24`<br>`rolloffFactor` number = `1`<br>`distanceModel` select = `"inverse"` （可选：inverse / linear / exponential）<br>`pitch` number = `1`<br>`randomizePitch` boolean = `false`<br>`minPitch` number = `0.96`<br>`maxPitch` number = `1.04`<br>`volume` number = `1`<br>`randomizeVolume` boolean = `false`<br>`minVolume` number = `0.9`<br>`maxVolume` number = `1` |
| `Spin` | — | 按固定角速度持续旋转节点 | `speed` number = `1` ：角速度（弧度/秒）<br>`axis` select = `"y"` （可选：x / y / z） |
| `SpotLight` | `object` | — | `color` color = `"#ffffff"`<br>`intensity` number = `1` （0–…）<br>`angle` number = `1.0471975511965976` （0–1.5707963267948966）<br>`penumbra` number = `0` （0–1）<br>`distance` number = `0` （0–…）<br>`decay` number = `2` （0–…）<br>`castShadow` boolean = `false`<br>`shadowMapSize` number = `512` （64–2048）<br>`shadowBias` number = `0` （-1–1）<br>`shadowNormalBias` number = `0` （-1–1）<br>`shadowIntensity` number = `1` （0–1）<br>`shadowRadius` number = `1` （0–…）<br>`shadowAutoUpdate` boolean = `true`<br>`shadowCameraNear` number = `0.5` （0.001–…）<br>`shadowCameraFar` number = `500` （0.1–…）<br>`targetOffset` vector3 = `[0,-5,0]`<br>`map` string = — |
| `Sprite` | `object` | — | `center` vector2 = `[0.5,0.5]`<br>`emitClickEvent` boolean = `false`<br>`clickEventName` string = `"node:click"` |
| `Text` | `object` | — | `text` string = `"Hello World"`<br>`color` color = `"#888888"`<br>`font` string = `"/fonts/NotoSans-Regular.ttf"`<br>`size` number = `0.5` （0.01–…）<br>`depth` number = `0` （0–…）<br>`width` number = `5` （0–…）<br>`align` select = `"center"` （可选：left / center / right） |
| `Transform` | `transform` | — | `position` vector3 = `[0,0,0]`<br>`rotation` vector3 = `[0,0,0]`<br>`scale` vector3 = `[1,1,1]` |
| `TriggerVolume` | — | 传感器触发区域：一次性/冷却、区域计数、进出回调、调试线框（?physicsDebug=1） | `shape` select = `"box"` （可选：box / sphere / capsule）<br>`size` vector3 = `[2,2,2]` ：box 尺寸（米）<br>`radius` number = `1` ：sphere / capsule 半径<br>`halfHeight` number = `0.5` ：capsule 圆柱段半高<br>`once` boolean = `false` ：只触发一次<br>`cooldown` number = `0.5` ：重复触发冷却（秒）<br>`enterEventName` string = `""` ：进入时派发的 GameEvents 名称<br>`exitEventName` string = `""` ：离开时派发的 GameEvents 名称 |
| `TwoBoneIK` | — | 两骨 IK：把手/脚等末端骨骼拉到目标节点或世界坐标，通过 pole 控制弯曲方向 | `rigNodeId` string = `""` ：骨架节点 id；留空为当前节点<br>`targetNodeId` string = `""` ：IK 目标节点 id<br>`targetPosition` vector3 = `[0,0,0]` ：静态目标（世界坐标）<br>`upperBone` string = `""` ：上段骨骼名<br>`lowerBone` string = `""` ：下段骨骼名<br>`endBone` string = `""` ：末端骨骼名<br>`pole` vector3 = `[0,0,1]` ：弯曲极向量（骨架局部空间）<br>`weight` number = `1` （0–1） ：求解权重 |
<!-- GENERATED:CAPABILITIES:END -->

## 7. 校验与错误码

模型输出先解析、再校验、后应用。任何一条命令失败则整批不生效（原子性）。

| code | 含义 | 修复提示 |
| --- | --- | --- |
| `E001` | 组件类型未注册 | 从能力清单里选一个已注册的 `type` |
| `E002` | 属性键不在清单中 | 删除该键或改用清单中的键 |
| `E003` | 属性值类型/范围不符 | 按第 5 节类型表修正 |
| `E004` | `id` 重复或格式非法 | 换一个唯一且符合命名规则的 id |
| `E005` | `parentId` 不存在 | 先 `add` 父节点，或改用场景摘要中的现有 id |
| `E006` | 引用失效（`targetNodeId` 等） | 引用本批次已创建的 id 或场景摘要中的 id |
| `E007` | 槽位冲突（多个 `Transform` 等） | 合并为一个组件 |
| `E008` | 改动了受保护节点 | 撤回对 `protectedIds` 的改动 |
| `E009` | `expectedRevision` 与当前不符 | 重新读取场景摘要后重试 |
| `E010` | 批次超限 | 拆成多批，每批 ≤ 30 条命令 |
| `E011` | 输出不是合法批次（解析失败/缺 `expectedRevision`/缺 `commands`） | 只输出一个 JSON 对象，不要追加解释 |
| `E012` | 命令结构非法（未知 `op`、缺必填字段、删根节点、移动成环） | 按第 4 节命令表补全字段 |

## 8. 示例

**正例 1：放置三个箱子**

```json
{ "expectedRevision": "rev_12", "commands": [
  { "op": "add", "parentId": "world", "node": { "id": "crate-1", "components": {
    "transform": { "type": "Transform", "properties": { "position": [2, 1, 6] } },
    "geometry": { "type": "Geometry", "properties": { "geometryType": "box", "args": [1, 1, 1] } },
    "material": { "type": "Material", "properties": { "materialId": "stone" } },
    "mesh": { "type": "Mesh", "properties": {} },
    "physics": { "type": "CrashcatPhysics", "properties": { "type": "dynamic", "colliders": "cuboid" } }
  } } }
] }
```

**正例 2：把箱子变长并抬高**

```json
{ "expectedRevision": "rev_13", "commands": [
  { "op": "patch", "id": "crate-1", "components": { "geometry": { "properties": { "args": [2, 1, 1] } } } },
  { "op": "transform", "id": "crate-1", "position": [2, 2, 6] }
] }
```

**正例 3：能力缺失**

```json
{ "expectedRevision": "rev_13", "commands": [
  { "op": "capability_missing", "need": "让门在被攻击时破碎", "reason": "无可破坏物/破碎能力", "fallback": "用 TriggerVolume + 粒子近似" }
] }
```

**反例**：

- ❌ 输出整份场景 / 带 `"root"` 的完整 Prefab。
- ❌ `{ "type": "Turret", "properties": { "atk": 5 } }`（组件未注册、属性不存在）。
- ❌ `{ "properties": { "position": "0,1,0" } }`（字符串代替 vector3）。
- ❌ 同一节点放两个 `Transform`。
- ❌ 用 `onUpdate: "x += 1"` 之类的表达式。
- ❌ 删除 `protectedIds` 中的节点。
- ❌ 输出 Markdown 围栏或解释文字。

<!-- INJECT:END -->

## 9. 维护

1. 能力清单由 registry 生成，提交前跑 `npm run rules:build`，CI 校验生成结果与仓库一致。
2. `rulesVersion` 与 `registryRevision` 绑定；不匹配时宿主拒绝应用并提示刷新，避免模型用旧规则改新文档。
3. 新增/修改组件的流程：改组件 → 重新生成 L1 → 更新快照测试 → 视需要补第 8 节示例。
4. 第 1–5、7–9 节为人工维护；改动需同步升级 `rulesVersion`。
