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
import './components/SpinComponent'
import './components/BoneDemo'
import {
  createEngine,
  createEffectsService,
  createGameFlow,
  registerPhysicsMaterial,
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

/** 命令式特效服务：粒子爆发与贴花（G-13） */
export const fx = createEffectsService(engine)
