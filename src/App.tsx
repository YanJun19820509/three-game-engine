import { useEffect, useState } from 'react'
import { useThree } from '@react-three/fiber'
import type { Object3D } from 'three'
import { useGameEvent, useSceneComponents } from 'react-three-game/viewer'
import {
  CHARACTER_CONTROLLER_COMPONENT,
  CameraRig,
  DamageNumberBridge,
  EngineCanvas,
  EngineProvider,
  InteractionPrompt,
  InteractionProvider,
  PhysicsProvider,
  PointerLockHint,
  PhysicsMetrics,
  SceneHost,
  TouchJoystick,
  usePhysics,
} from './engine'
import { RaycastProbe } from './game/components/RaycastProbe'
import { EffectDemo } from './game/components/EffectDemo'
import { PlayerSaveBridge } from './game/components/PlayerSaveBridge'
import { QualityApplicator } from './game/components/QualityApplicator'
import { engine, gameFlow, interaction, menuScenes, physicsDebug, save, settings, debugMode, combat, damageFeed } from './game/game'
import { aiDocument } from './ai/instance'
import { ChatPanel } from './ui/ChatPanel'
import { GameUi, useGameFlowState } from './ui/GameUi'
import { DebugPanel } from './ui/DebugPanel'
import { DamageNumbers } from './ui/DamageNumbers'

/** 冒烟测试模式：?e2e=1 时挂载只读探针供 Playwright 断言 */
const e2eMode =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('e2e') === '1'

export default function App() {
  return (
    <EngineProvider engine={engine}>
      <InteractionProvider service={interaction}>
        <div className="app">
          <EngineCanvas camera={{ position: [10, 8, 14], fov: 45 }}>
            <PhysicsProvider debug={physicsDebug}>
              <SceneHost document={aiDocument} />
              <CameraRig />
              <QualityApplicator />
              <PlayerSaveBridge />
              <RaycastProbe />
              <EffectDemo />
              {e2eMode ? <E2eProbe /> : null}
              {debugMode ? <PhysicsMetrics engine={engine} /> : null}
              <DamageNumberBridge combat={combat} feed={damageFeed} />
            </PhysicsProvider>
          </EngineCanvas>
          <GameUi
            flow={gameFlow}
            scenes={menuScenes}
            onSave={save.save}
            onLoad={save.load}
            settings={settings}
          />
          <Hud />
          <InteractionPrompt />
          <PointerLockHint />
          <TouchJoystick />
          {debugMode ? <DebugPanel engine={engine} /> : null}
          <DamageNumbers feed={damageFeed} />
          <ChatPanel document={aiDocument} />
        </div>
      </InteractionProvider>
    </EngineProvider>
  )
}

function Hud() {
  const flowState = useGameFlowState(gameFlow)
  const [checkpoint, setCheckpoint] = useState(false)
  useGameEvent('checkpoint:enter', () => setCheckpoint(true))

  // 回到主菜单时重置演示状态，避免重新开始时残留
  useEffect(() => {
    if (flowState === 'boot') setCheckpoint(false)
  }, [flowState])

  if (flowState !== 'play' && flowState !== 'pause') return null
  const paused = flowState === 'pause'

  return (
    <div className="hud">
      <h1>Three Game Engine</h1>
      <p className="hud-subtitle">基于 react-three-game 的引擎骨架</p>
      <p className={paused ? 'hud-status is-paused' : 'hud-status'}>
        {paused ? '已暂停' : '运行中'}
      </p>
      <ul className="hud-keys">
        <li>
          <kbd>Esc</kbd> 暂停 / 继续（物理同步冻结）
        </li>
        <li>
          <kbd>WASD</kbd> 移动 / <kbd>Space</kbd> 跳跃（角色控制器）
        </li>
        <li>
          <kbd>J</kbd> / 鼠标左键 攻击（准星对准敌人）；<kbd>E</kbd> 拾取掉落物
        </li>
        <li>手柄：左摇杆移动 / A 跳跃 / Start 暂停；触屏：左下摇杆</li>
        <li>
          <kbd>V</kbd> 切换第一/第三人称；点击画面锁定鼠标视角
        </li>
        <li>触发器：{checkpoint ? '检查点已触发' : '未触发（走进场景中间区域）'}</li>
        <li>粒子：火堆 / 环境尘埃 / 平台拖尾；检查点触发火花与贴花</li>
        <li>骨骼挂点：机械臂末端的蓝色球体随 hand 骨骼摆动</li>
        <li>骨骼注视 / IK：头部看向玩家、右手伸向橙色目标、右脚踩上台阶</li>
        <li>红点：相机射线命中点（物理查询）</li>
        <li>
          加 <kbd>?physicsDebug=1</kbd> 显示碰撞体线框
        </li>
      </ul>
    </div>
  )
}

/** 冒烟测试探针：仅在 ?e2e=1 时把只读状态快照挂到 window.__gameTest */
function E2eProbe() {
  const characters = useSceneComponents(CHARACTER_CONTROLLER_COMPONENT)
  const character = characters[0]?.value ?? null
  const scene = useThree((state) => state.scene)
  const physics = usePhysics()

  useEffect(() => {
    const findObject = (id: string): Object3D | null => {
      let found: Object3D | null = null
      scene.traverse((object) => {
        if (!found && object.userData?.prefabNodeId === id) found = object
      })
      return found
    }

    const target = window as unknown as { __gameTest?: unknown }
    target.__gameTest = {
      get state() {
        return gameFlow.state
      },
      get position() {
        return character?.position ?? null
      },
      get grounded() {
        return character?.grounded ?? false
      },
      get revision() {
        return aiDocument.revision
      },
      get nodeCount() {
        return aiDocument.summary().nodeCount
      },
      nodePosition(id: string) {
        const position = aiDocument.nodeComponents(id)?.transform?.properties?.position
        return Array.isArray(position) ? position : null
      },
      applyCommands(batch: unknown) {
        const outcome = aiDocument.apply(batch)
        return { ok: outcome.ok, revision: outcome.revision, issues: outcome.issues }
      },
      /** 渲染层：节点对应 Object3D 的本地坐标 */
      renderedPosition(id: string) {
        const object = findObject(id)
        return object ? [object.position.x, object.position.y, object.position.z] : null
      },
      /** 渲染层对象身份：重建后 uuid 会变化 */
      objectUuid(id: string) {
        return findObject(id)?.uuid ?? null
      },
      /** 物理层刚体 id：刚体重建后 id 会变化（body 以 `prefabId/nodeId` 注册） */
      bodyId(id: string) {
        const api = physics.api
        if (!api) return null
        const direct = api.getBody(id)
        if (direct) return direct.id
        const prefabId = aiDocument.prefabId
        return (prefabId ? api.getBody(`${prefabId}/${id}`) : null)?.id ?? null
      },
    }
    return () => {
      delete target.__gameTest
    }
  }, [character, scene, physics])

  return null
}
