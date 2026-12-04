import { registerComponent } from 'react-three-game/viewer'
import { CrashcatPhysicsComponent } from 'react-three-game/plugins/crashcat'
import '../engine/character/CharacterController'
import '../engine/animation/AnimationStateMachine'
import '../engine/animation/BoneAttachment'
import '../engine/animation/BoneLookAt'
import '../engine/animation/TwoBoneIK'
import '../engine/animation/FootIK'
import '../engine/character/RagdollController'
import '../engine/physics/PhysicsMaterial'
import '../engine/physics/TriggerVolume'
import '../engine/physics/MovingPlatform'
import '../engine/fx/ParticleEmitter'
import '../engine/interaction/Interactable'
import './components/SpinComponent'
import './components/BoneDemo'
import {
  createEngine,
  createEffectsService,
  createGameFlow,
  createInteractionService,
  createSaveSystem,
  createSettingsService,
  registerPhysicsMaterial,
  type QualityLevel,
} from '../engine'
import { mainScene } from './scenes/mainScene'
import { characterScene } from './scenes/characterScene'
import { createPauseSystem } from './systems/pauseSystem'

registerComponent(CrashcatPhysicsComponent)

/** 命名物理材质：场景节点通过 PhysicsMaterial 组件引用 */
registerPhysicsMaterial('ground', { friction: 0.9, restitution: 0 })
registerPhysicsMaterial('bouncy', {
  friction: 0.25,
  restitution: 0.75,
  restitutionCombineMode: 'max',
})

/** 物理调试线框：`?physicsDebug=1` */
export const physicsDebug =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('physicsDebug') === '1'

/** 游戏入口：集中注册扩展组件、场景与系统。 */
export const engine = createEngine({
  fixedStep: 1 / 60,
  bindings: {
    pause: ['Escape', { button: 9 }],
    moveForward: ['KeyW', 'ArrowUp', { axis: 1, direction: -1 }],
    moveBackward: ['KeyS', 'ArrowDown', { axis: 1, direction: 1 }],
    moveLeft: ['KeyA', 'ArrowLeft', { axis: 0, direction: -1 }],
    moveRight: ['KeyD', 'ArrowRight', { axis: 0, direction: 1 }],
    jump: ['Space', { button: 0 }],
    interact: ['KeyE', { button: 2 }],
    toggleCamera: ['KeyV', { button: 3 }],
  },
  // paused 后只保留 pause，避免 UI 状态误触游戏动作
  inputContexts: { game: null, ui: ['pause'] },
  gamepadDeadzone: 0.15,
})

engine.scenes.register({ id: 'main', name: '示例场景', prefab: mainScene })

/** 角色验收场景：同时作为主菜单入口，避免 id 与名称两处维护 */
const characterSceneEntry = {
  id: 'character',
  name: '角色验收场景',
  prefab: characterScene,
}
engine.scenes.register(characterSceneEntry)

/** 主菜单中除默认场景外的可选入口 */
export const menuScenes = [{ id: characterSceneEntry.id, label: characterSceneEntry.name }]

/** 游戏流程（G-20）：由 App 挂载时启动 Boot → Loading → Play，Esc 暂停/继续 */
export const gameFlow = createGameFlow(engine, { sceneId: 'main' })
engine.addSystem(createPauseSystem(gameFlow))

/** 玩家位置存档适配器：无 React 时拿不到角色句柄，由画布内的 PlayerSaveBridge 注册 */
export interface PlayerSaveAdapter {
  capture(): Record<string, unknown> | null
  restore(state: Record<string, unknown>): void
}

let playerAdapter: PlayerSaveAdapter | null = null

/** 注册 / 清空玩家存档适配器（传 null 表示当前没有可用角色） */
export function registerPlayerSaveAdapter(adapter: PlayerSaveAdapter | null) {
  playerAdapter = adapter
}

/** 存档系统（issue #8）：版本 1，录制玩家位置 */
export const save = createSaveSystem(engine, {
  version: 1,
  capture: () => ({
    // 适配器未就绪（无角色句柄）时记录 null，读档时保持当前进度
    player: playerAdapter?.capture() ?? null,
  }),
  restore: (state) => {
    if (!state.player) return
    // 存档里有玩家位置却没有适配器时必须报错，避免"读档成功但位置没恢复"
    if (!playerAdapter) throw new Error('角色尚未就绪，无法恢复玩家位置')
    playerAdapter.restore(state.player as Record<string, unknown>)
  },
})

/** 画质适配器：渲染层就绪后才能修改 shadowMap 与像素比 */
type QualityAdapter = (level: QualityLevel) => void

let qualityAdapter: QualityAdapter | null = null
/** 适配器注册前恢复出的画质，注册时补应用一次 */
let pendingQuality: QualityLevel | null = null

/** 注册 / 清空画质适配器（传 null 表示画布已卸载） */
export function registerQualityAdapter(adapter: QualityAdapter | null) {
  qualityAdapter = adapter
  if (!adapter || pendingQuality === null) return
  const level = pendingQuality
  pendingQuality = null
  adapter(level)
}

/** 设置服务（G-23）：画质、音量、按键、语言统一持久化 */
export const settings = createSettingsService({
  audio: engine.audio,
  input: engine.input,
  onQualityChange: (level) => {
    // 画布未挂载时先记下，等 QualityApplicator 注册后补应用
    if (qualityAdapter) qualityAdapter(level)
    else pendingQuality = level
  },
  onLanguageChange: (language) => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en'
    }
  },
})

/** 命令式特效服务：粒子爆发与贴花（G-13） */
export const fx = createEffectsService(engine)

/** 准星射线交互服务（G-24）：提示、按键触发、非物理网格 BVH 拾取 */
// 第三人称相机位于玩家后上方约 4.5m，交互距离需覆盖玩家前方约 3m
export const interaction = createInteractionService(engine, { maxDistance: 8 })
