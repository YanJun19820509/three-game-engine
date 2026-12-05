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
  createAttributes,
  createCombatService,
  createDamageFeed,
  createEngine,
  createEffectsService,
  createGameFlow,
  createInteractionService,
  createLoadingPipeline,
  createMusicDirector,
  createSaveSystem,
  createSettingsService,
  createSfxPool,
  engineSceneSource,
  registerPhysicsMaterial,
  type QualityLevel,
  type SceneLoadPhase,
} from '../engine'
import { mainScene } from './scenes/mainScene'
import { characterScene } from './scenes/characterScene'
import { createPauseSystem } from './systems/pauseSystem'
import { createCombatDirector } from './combat/combatDirector'

registerComponent(CrashcatPhysicsComponent)

/** 命名物理材质：场景节点通过 PhysicsMaterial 组件引用 */
registerPhysicsMaterial('ground', { friction: 0.9, restitution: 0 })
registerPhysicsMaterial('bouncy', {
  friction: 0.25,
  restitution: 0.75,
  restitutionCombineMode: 'max',
})

/** 读取 `?name=1` 形式的调试开关 */
const hasQueryFlag = (name: string) =>
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get(name) === '1'

/** 物理调试线框：`?physicsDebug=1` */
export const physicsDebug = hasQueryFlag('physicsDebug')

/** 调试面板：`?debug=1` */
export const debugMode = hasQueryFlag('debug')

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
    attack: ['KeyJ', { button: 5 }],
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

/** 场景 BGM 表：资源接入后在此登记 sceneId → 音频路径 */
const BGM_TRACKS: Record<string, string> = {}

/** BGM 导演（#10）：随场景切换淡出 / 淡入，未登记曲目的场景静音 */
export const music = createMusicDirector(engine.audio, engineSceneSource(engine), {
  tracks: BGM_TRACKS,
})

/** 音效池（#10）：同名并发上限、优先级抢占与冷却 */
export const sfx = createSfxPool(engine.audio)

/** 命中/拾取音效（#14）：同名音效并发上限交给音效池，不为连击单独限流 */
// 跟随 base 路径，子路径部署时资源仍可命中
const SFX_BASE = `${import.meta.env.BASE_URL}audio/`
const SFX_LIBRARY: Record<string, string> = {
  hit: `${SFX_BASE}hit.wav`,
  'hit-kill': `${SFX_BASE}hit-kill.wav`,
  pickup: `${SFX_BASE}pickup.wav`,
}
for (const [name, path] of Object.entries(SFX_LIBRARY)) {
  sfx.define(name, { path, maxConcurrent: 2, cooldown: 0.03 })
}

/** 战斗服务（#14）：属性绑定与统一伤害结算入口；其他实体接入时在此注册 */
export const combat = createCombatService()
combat.register('player', createAttributes({ maxHealth: 120, attack: 12, defense: 4 }))

/** 伤害飘字数据源（#14）：画布内投影写入，DOM 叠层展示 */
export const damageFeed = createDamageFeed()

// 音乐音量交给导演合成（用户音量 × 淡入淡出进度），避免设置面板绕过过渡直接改增益
music.setVolume(settings.settings.volumes.music)
settings.subscribe((next) => music.setVolume(next.volumes.music))

/** 加载阶段（#13）：远程场景等 PrefabInstance 就绪，音频预载 BGM；资源为空时阶段立即完成 */
const loadingPipeline = createLoadingPipeline([
  {
    id: 'scene',
    load: async (report) => {
      const scene = engine.state.sceneId ? engine.scenes.get(engine.state.sceneId) : undefined
      // 内联预制体同步就绪
      if (!scene?.url) {
        report(1)
        return
      }
      // 远程场景：由 SceneHost 把 PrefabInstance 的 loading / compiling / ready 报给加载门
      const gate = engine.sceneLoad
      gate.prepare(scene.id)
      const reportPhase = (phase: SceneLoadPhase) => {
        if (phase === 'loading') report(0.2)
        if (phase === 'compiling') report(0.8)
      }
      // 订阅不会回放已发生的阶段，先补一次当前状态再订阅
      reportPhase(gate.state.phase)
      const unsubscribe = gate.subscribe((state) => reportPhase(state.phase))
      try {
        await gate.wait()
        report(1)
      } finally {
        unsubscribe()
      }
    },
  },
  {
    id: 'audio',
    load: async (report) => {
      const paths = Object.values(BGM_TRACKS)
      if (paths.length === 0) {
        report(1)
        return
      }
      let done = 0
      for (const path of paths) {
        await engine.audio.manager.load(path)
        done += 1
        report(done / paths.length)
      }
    },
  },
])

/** 游戏流程（G-20）：Boot → Loading → Play，Esc 暂停/继续；加载失败停在加载页等待重试 */
export const gameFlow = createGameFlow(engine, { sceneId: 'main', pipeline: loadingPipeline })
engine.addSystem(createPauseSystem(gameFlow))

/** 命令式特效服务：粒子爆发与贴花（G-13） */
export const fx = createEffectsService(engine)

/** 准星射线交互服务（G-24）：提示、按键触发、非物理网格 BVH 拾取 */
// 第三人称相机位于玩家后上方约 4.5m，交互距离需覆盖玩家前方约 3m
export const interaction = createInteractionService(engine, { maxDistance: 8 })

/**
 * 战斗导演（#14）：敌人对象池、受击反馈、掉落与准星攻击。
 * 进入 play 才开始刷怪；暂停由引擎冻结，回菜单时结束关卡并回收敌人。
 */
export const enemies = createCombatDirector(engine, { combat, fx, sfx, interaction })
gameFlow.subscribe((state) => {
  if (state === 'play') enemies.start()
  else if (state === 'boot' || state === 'gameover') enemies.stop()
})
