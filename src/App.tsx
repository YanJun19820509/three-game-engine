import { useState } from 'react'
import { useGameEvent } from 'react-three-game/viewer'
import {
  CameraRig,
  EngineCanvas,
  EngineProvider,
  PhysicsProvider,
  PointerLockHint,
  SceneHost,
  TouchJoystick,
  useEngine,
  useStoreSelector,
} from './engine'
import { RaycastProbe } from './game/components/RaycastProbe'
import { EffectDemo } from './game/components/EffectDemo'
import { engine, physicsDebug } from './game/game'

export default function App() {
  return (
    <EngineProvider engine={engine}>
      <div className="app">
        <EngineCanvas camera={{ position: [10, 8, 14], fov: 45 }}>
          <PhysicsProvider debug={physicsDebug}>
            <SceneHost />
            <CameraRig />
            <RaycastProbe />
            <EffectDemo />
          </PhysicsProvider>
        </EngineCanvas>
        <Hud />
        <PointerLockHint />
        <TouchJoystick />
      </div>
    </EngineProvider>
  )
}

function Hud() {
  const engine = useEngine()
  const paused = useStoreSelector(engine.store, (state) => state.paused)
  const [checkpoint, setCheckpoint] = useState(false)
  useGameEvent('checkpoint:enter', () => setCheckpoint(true))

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
