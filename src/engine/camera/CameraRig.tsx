import { useFrame, useThree } from '@react-three/fiber'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Euler, Vector3, type PerspectiveCamera } from 'three'
import { useSceneComponents } from 'react-three-game/viewer'
import {
  CHARACTER_CONTROLLER_COMPONENT,
  type CharacterControllerHandle,
} from '../character/CharacterController'
import { useEngine, useEnginePaused } from '../EngineProvider'
import { usePhysicsQueries } from '../physics/PhysicsProvider'

export type CameraMode = 'third' | 'first'

export interface CameraRigApi {
  readonly mode: CameraMode
  setMode(mode: CameraMode): void
  toggleMode(): void
  /** 设置目标视野角（度） */
  setFov(fov: number): void
  /** 叠加一次震屏；intensity 为世界单位振幅 */
  shake(intensity: number, duration?: number): void
}

const CameraRigContext = createContext<CameraRigApi | null>(null)

/** 读取相机控制 API；必须在 <CameraRig> 子树内使用 */
export function useCameraRig(): CameraRigApi {
  const api = useContext(CameraRigContext)
  if (!api) throw new Error('useCameraRig 必须在 <CameraRig> 子树内使用')
  return api
}

export interface CameraRigProps {
  /** 第三人称距离（米） */
  distance?: number
  /** 观察点相对角色原点的高度（米） */
  height?: number
  /** 遮挡收缩后的最小距离（米） */
  minDistance?: number
  /** 遮挡检测留白（米） */
  collisionPadding?: number
  /** 跟随平滑速度 */
  followSpeed?: number
  /** 目标视野角（度），默认沿用相机当前 FOV */
  fov?: number
}

/**
 * 相机装置（G-03）：
 * - 第三人称弹簧臂 + 射线遮挡避让
 * - 第一人称（指针锁定 + 鼠标视角）
 * - FOV 控制与震屏
 * - 通过 useCameraRig 切换模式
 */
export function CameraRig({
  distance = 4.5,
  height = 0.6,
  minDistance = 0.6,
  collisionPadding = 0.25,
  followSpeed = 12,
  fov,
}: CameraRigProps) {
  const engine = useEngine()
  const paused = useEnginePaused()
  const queries = usePhysicsQueries()
  const characters = useSceneComponents(CHARACTER_CONTROLLER_COMPONENT)
  const { camera, gl } = useThree()

  const [mode, setModeState] = useState<CameraMode>('third')
  const modeRef = useRef<CameraMode>('third')
  const yawRef = useRef(0)
  const pitchRef = useRef(-0.25)
  const targetYawRef = useRef(0)
  const targetPitchRef = useRef(-0.25)
  const pivotRef = useRef(new Vector3())
  const targetPivotRef = useRef(new Vector3())
  const forwardRef = useRef(new Vector3())
  const eulerRef = useRef(new Euler(0, 0, 0, 'YXZ'))
  const distanceRef = useRef(distance)
  const initializedRef = useRef(false)
  const toggleDownRef = useRef(false)
  const shakeRef = useRef({ timeLeft: 0, duration: 1, intensity: 0 })
  const shakeClockRef = useRef(0)
  const fovRef = useRef(fov ?? (camera as PerspectiveCamera).fov)

  useEffect(() => {
    if (fov !== undefined) fovRef.current = fov
  }, [fov])

  // 点击画布进入指针锁定；Esc 由浏览器退出
  useEffect(() => {
    const canvas = gl.domElement
    const onPointerDown = () => {
      if (engine.isPaused) return
      if (document.pointerLockElement !== canvas) engine.input.requestPointerLock(canvas)
    }
    canvas.addEventListener('pointerdown', onPointerDown)
    return () => canvas.removeEventListener('pointerdown', onPointerDown)
  }, [engine, gl])

  const api = useMemo<CameraRigApi>(
    () => ({
      mode,
      setMode(next) {
        modeRef.current = next
        setModeState(next)
      },
      toggleMode() {
        const next = modeRef.current === 'third' ? 'first' : 'third'
        modeRef.current = next
        setModeState(next)
      },
      setFov(value) {
        fovRef.current = value
      },
      shake(intensity, duration = 0.25) {
        shakeRef.current = { intensity, duration, timeLeft: duration }
      },
    }),
    [mode],
  )

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1)
    const input = engine.input

    // 模式切换：用 isDown 边沿，避免与引擎 endFrame 的时序耦合
    const toggleDown = input.isDown('toggleCamera')
    if (toggleDown && !toggleDownRef.current) {
      const next = modeRef.current === 'third' ? 'first' : 'third'
      modeRef.current = next
      setModeState(next)
    }
    toggleDownRef.current = toggleDown

    // 鼠标视角：灵敏度/反转/平滑均来自引擎设置（G-04）
    const look = engine.state.look
    if (!paused && (input.pointer.locked || input.isMouseDown(0))) {
      targetYawRef.current +=
        (look.invertX ? 1 : -1) * input.pointer.deltaX * look.sensitivity
      targetPitchRef.current +=
        (look.invertY ? 1 : -1) * input.pointer.deltaY * look.sensitivity
    }

    const isFirstPerson = modeRef.current === 'first'
    const pitchMin = isFirstPerson ? -1.35 : -1.1
    const pitchMax = isFirstPerson ? 1.35 : 0.6
    targetPitchRef.current = Math.max(pitchMin, Math.min(pitchMax, targetPitchRef.current))
    pitchRef.current = Math.max(pitchMin, Math.min(pitchMax, pitchRef.current))

    const smoothing =
      look.smoothing > 0 ? 1 - Math.exp(-dt / look.smoothing) : 1
    yawRef.current += (targetYawRef.current - yawRef.current) * smoothing
    pitchRef.current += (targetPitchRef.current - pitchRef.current) * smoothing

    const entry = characters[0] as { value: CharacterControllerHandle } | undefined
    const position = entry?.value.position
    if (!position) return
    const characterBodyId = entry?.value.bodyId ?? null

    targetPivotRef.current.set(position[0], position[1] + height, position[2])
    if (!initializedRef.current) {
      pivotRef.current.copy(targetPivotRef.current)
      initializedRef.current = true
    } else {
      pivotRef.current.lerp(targetPivotRef.current, 1 - Math.exp(-followSpeed * dt))
    }

    const yaw = yawRef.current
    const pitch = pitchRef.current
    const cosPitch = Math.cos(pitch)
    forwardRef.current.set(-Math.sin(yaw) * cosPitch, Math.sin(pitch), -Math.cos(yaw) * cosPitch)

    if (isFirstPerson) {
      camera.position.copy(pivotRef.current).addScaledVector(forwardRef.current, 0.15)
      eulerRef.current.set(pitch, yaw, 0, 'YXZ')
      camera.quaternion.setFromEuler(eulerRef.current)
    } else {
      let targetDistance = distance
      if (queries) {
        const pivot = pivotRef.current
        const forward = forwardRef.current
        const hit = queries.raycast(
          [pivot.x, pivot.y, pivot.z],
          [-forward.x, -forward.y, -forward.z],
          {
            maxDistance: distance + collisionPadding,
            includeSensors: false,
            excludeBodyIds: characterBodyId !== null ? [characterBodyId] : undefined,
          },
        )
        if (hit) targetDistance = Math.max(minDistance, hit.distance - collisionPadding)
      }

      // 拉近快、推远慢，避免遮挡解除时镜头猛跳
      const pullSpeed = targetDistance < distanceRef.current ? 30 : 8
      distanceRef.current +=
        (targetDistance - distanceRef.current) * (1 - Math.exp(-pullSpeed * dt))
      camera.position.copy(pivotRef.current).addScaledVector(forwardRef.current, -distanceRef.current)
      camera.lookAt(pivotRef.current)
    }

    // 震屏（叠加在最终位置上）
    shakeClockRef.current += dt
    const shake = shakeRef.current
    if (shake.timeLeft > 0) {
      shake.timeLeft = Math.max(0, shake.timeLeft - dt)
      const falloff = shake.duration > 0 ? shake.timeLeft / shake.duration : 0
      const amplitude = shake.intensity * falloff
      const time = shakeClockRef.current
      camera.position.x += Math.sin(time * 37.1) * amplitude
      camera.position.y += Math.sin(time * 41.7 + 1.3) * amplitude
      camera.position.z += Math.sin(time * 29.3 + 2.1) * amplitude
      camera.rotateZ(Math.sin(time * 23.7) * amplitude * 0.15)
    }

    const perspective = camera as PerspectiveCamera
    if (Math.abs(perspective.fov - fovRef.current) > 0.01) {
      perspective.fov = fovRef.current
      perspective.updateProjectionMatrix()
    }
  }, -3)

  return <CameraRigContext.Provider value={api} />
}
