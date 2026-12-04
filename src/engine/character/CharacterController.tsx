import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Euler, Quaternion, Vector3, type Object3D } from 'three'
import { capsule, kcc, rigidBody, type KCC } from 'crashcat'
import {
  createNodeComponentType,
  registerComponent,
  useGameObject,
  useNode,
  useRegisterNodeComponent,
  type Component,
  type ComponentViewProps,
} from 'react-three-game/viewer'
import { useEngine, useEnginePaused } from '../EngineProvider'
import { usePhysics } from '../physics/PhysicsProvider'

export interface CharacterControllerProperties {
  /** 水平移动速度（米/秒） */
  moveSpeed: number
  /** 起跳初速度（米/秒） */
  jumpSpeed: number
  /** 重力加速度（米/秒²） */
  gravity: number
  /** 空中水平加速度相对地面的比例（0-1） */
  airControl: number
  /** 转身平滑速度 */
  turnSpeed: number
  /** 可跨越的台阶高度（米） */
  stepHeight: number
  /** 胶囊半径（米） */
  capsuleRadius: number
  /** 胶囊圆柱段半高（米） */
  capsuleHalfHeight: number
  /** 可行走最大坡度（度） */
  maxSlopeAngle: number
  /** 是否按相机朝向移动 */
  cameraRelative: boolean
}

/** 供相机、AI 等系统读取的角色运行时状态 */
export interface CharacterControllerHandle {
  /** 角色胶囊中心的世界坐标；尚未就绪时为 null */
  readonly position: readonly [number, number, number] | null
  readonly yaw: number
  readonly grounded: boolean
  /** 物理世界中的角色刚体 id（用于查询排除），尚未就绪时为 null */
  readonly bodyId: number | null
  /** 传送角色到指定位置（读档恢复等）；角色或物理尚未就绪时返回 false */
  teleport(position: readonly [number, number, number], yaw?: number): boolean
}

export const CHARACTER_CONTROLLER_COMPONENT =
  createNodeComponentType<CharacterControllerHandle>('CharacterController')

/** 与 CrashcatRuntime 的物理步长保持一致 */
const FIXED_STEP = 1 / 60
const MAX_STEPS = 4
const MAX_FRAME_DELTA = 0.1
/** 地面水平加速度（米/秒²），空中按 airControl 缩放 */
const GROUND_ACCEL = 50
/** 离开地面后仍可起跳的宽限时间（秒） */
const COYOTE_TIME = 0.1
/** 起跳输入缓冲时间（秒） */
const JUMP_BUFFER = 0.12
/** 贴地时施加的向下速度，保证下坡/下台阶不悬空 */
const GROUND_STICK_VELOCITY = -1
const MAX_FALL_SPEED = 40
/** 掉出世界后的重置高度 */
const RESPAWN_Y = -20

const UP = new Vector3(0, 1, 0)

const scratchPosition = new Vector3()
const scratchQuaternion = new Quaternion()
const parentQuaternion = new Quaternion()
const forwardVector = new Vector3()
const rightVector = new Vector3()
const euler = new Euler()

/** 把世界坐标写入节点（节点可能带父级变换） */
function setObjectWorldTransform(
  object: Object3D,
  position: Vector3,
  quaternion: Quaternion,
): void {
  if (!object.parent) {
    object.position.copy(position)
    object.quaternion.copy(quaternion)
    object.updateMatrixWorld(true)
    return
  }

  scratchPosition.copy(position)
  object.parent.worldToLocal(scratchPosition)
  object.position.copy(scratchPosition)

  object.parent.getWorldQuaternion(parentQuaternion)
  scratchQuaternion.copy(parentQuaternion).invert().multiply(quaternion)
  object.quaternion.copy(scratchQuaternion)
  object.updateMatrixWorld(true)
}

function CharacterControllerView({
  properties,
  children,
}: ComponentViewProps<CharacterControllerProperties>) {
  const engine = useEngine()
  const paused = useEnginePaused()
  const { api } = usePhysics()
  const gameObject = useGameObject()
  const { editMode } = useNode()
  const { camera } = useThree()

  const characterRef = useRef<KCC | null>(null)
  const innerBodyIdRef = useRef<number | null>(null)
  const updateSettingsRef = useRef<ReturnType<typeof kcc.createDefaultUpdateSettings> | null>(
    null,
  )
  const spawnRef = useRef<[number, number, number]>([0, 0, 0])
  const velocityRef = useRef<[number, number, number]>([0, 0, 0])
  const yawRef = useRef(0)
  const groundedRef = useRef(false)
  const coyoteRef = useRef(0)
  const jumpBufferRef = useRef(0)
  const accumulatorRef = useRef(0)
  /** 供传送等命令式操作读取最新物理 api（不把 api 放进 handle 依赖） */
  const apiRef = useRef(api)
  apiRef.current = api

  const handle = useMemo<CharacterControllerHandle>(
    () => ({
      get position() {
        const character = characterRef.current
        if (!character) return null
        return [character.position[0], character.position[1], character.position[2]] as const
      },
      get yaw() {
        return yawRef.current
      },
      get grounded() {
        return groundedRef.current
      },
      get bodyId() {
        return innerBodyIdRef.current
      },
      teleport(position, yaw) {
        const character = characterRef.current
        const physics = apiRef.current
        if (!character || !physics) return false
        kcc.setPosition(physics.world, character, [position[0], position[1], position[2]])
        velocityRef.current = [0, 0, 0]
        groundedRef.current = false
        if (yaw !== undefined) yawRef.current = yaw
        return true
      },
    }),
    [],
  )
  useRegisterNodeComponent(CHARACTER_CONTROLLER_COMPONENT, handle)

  useEffect(() => {
    if (!api) return
    const object = gameObject.transform
    if (!object) return

    const spherePosition = new Vector3()
    const sphereQuaternion = new Quaternion()
    object.getWorldPosition(spherePosition)
    object.getWorldQuaternion(sphereQuaternion)

    const shape = capsule.create({
      radius: properties.capsuleRadius,
      halfHeightOfCylinder: properties.capsuleHalfHeight,
    })
    const character = kcc.create(
      {
        shape,
        // 质量只影响推动动态物体的力度
        mass: 70,
        maxSlopeAngle: (properties.maxSlopeAngle * Math.PI) / 180,
        // 内部刚体让角色可被射线命中、可触发 sensor、可与动态体接触
        innerRigidBody: { shape, objectLayer: api.movingObjectLayer },
      },
      [spherePosition.x, spherePosition.y, spherePosition.z],
      [sphereQuaternion.x, sphereQuaternion.y, sphereQuaternion.z, sphereQuaternion.w],
    )
    kcc.add(api.world, character)

    const innerBodyId = character.innerRigidBodyId
    const innerBody = innerBodyId === -1 ? null : rigidBody.get(api.world, innerBodyId)
    if (innerBody) innerBody.userData = { nodeId: gameObject.id }
    innerBodyIdRef.current = innerBody ? innerBody.id : null

    const updateSettings = kcc.createDefaultUpdateSettings()
    updateSettings.walkStairsStepUp = [0, properties.stepHeight, 0]
    updateSettings.stickToFloorStepDown = [0, -0.5, 0]

    characterRef.current = character
    updateSettingsRef.current = updateSettings
    spawnRef.current = [spherePosition.x, spherePosition.y, spherePosition.z]
    velocityRef.current = [0, 0, 0]
    groundedRef.current = false
    coyoteRef.current = 0
    jumpBufferRef.current = 0
    accumulatorRef.current = 0
    euler.setFromQuaternion(sphereQuaternion, 'YXZ')
    yawRef.current = euler.y

    return () => {
      kcc.remove(api.world, character)
      characterRef.current = null
      innerBodyIdRef.current = null
      updateSettingsRef.current = null
    }
  }, [
    api,
    gameObject,
    properties.capsuleRadius,
    properties.capsuleHalfHeight,
    properties.maxSlopeAngle,
    properties.stepHeight,
  ])

  // 先于 CrashcatRuntime（-1）执行：角色移动后再步进物理世界
  useFrame((_, delta) => {
    const character = characterRef.current
    const updateSettings = updateSettingsRef.current
    const object = gameObject.transform
    if (!character || !updateSettings || !object || !api) return
    if (paused || editMode) return

    const input = engine.input
    if (input.wasPressed('jump')) jumpBufferRef.current = JUMP_BUFFER

    // 相机朝向的水平基向量
    const forwardAxis = input.axis('moveBackward', 'moveForward')
    const rightAxis = input.axis('moveLeft', 'moveRight')
    const hasInput = forwardAxis !== 0 || rightAxis !== 0
    let dirX = 0
    let dirZ = 0

    if (hasInput) {
      if (properties.cameraRelative) {
        camera.getWorldDirection(forwardVector)
        forwardVector.y = 0
        if (forwardVector.lengthSq() < 1e-6) forwardVector.set(0, 0, -1)
        forwardVector.normalize()
        rightVector.crossVectors(forwardVector, UP).normalize()
        dirX = forwardVector.x * forwardAxis + rightVector.x * rightAxis
        dirZ = forwardVector.z * forwardAxis + rightVector.z * rightAxis
      } else {
        dirX = rightAxis
        dirZ = -forwardAxis
      }
      const length = Math.hypot(dirX, dirZ)
      if (length > 1) {
        dirX /= length
        dirZ /= length
      }
    }

    const gravity = [0, -properties.gravity, 0] as [number, number, number]

    const simulate = (dt: number) => {
      coyoteRef.current = groundedRef.current
        ? COYOTE_TIME
        : Math.max(0, coyoteRef.current - dt)
      jumpBufferRef.current = Math.max(0, jumpBufferRef.current - dt)

      let vy = groundedRef.current
        ? GROUND_STICK_VELOCITY
        : velocityRef.current[1] - properties.gravity * dt

      if (jumpBufferRef.current > 0 && coyoteRef.current > 0) {
        vy = properties.jumpSpeed
        jumpBufferRef.current = 0
        coyoteRef.current = 0
        groundedRef.current = false
      }

      // 水平速度：地面直接响应，空中按 airControl 收敛
      const targetX = dirX * properties.moveSpeed
      const targetZ = dirZ * properties.moveSpeed
      const accel = (groundedRef.current ? GROUND_ACCEL : GROUND_ACCEL * properties.airControl) * dt
      const vx =
        velocityRef.current[0] +
        Math.max(-accel, Math.min(accel, targetX - velocityRef.current[0]))
      const vz =
        velocityRef.current[2] +
        Math.max(-accel, Math.min(accel, targetZ - velocityRef.current[2]))

      // 移动平台承载：叠加脚下平台的世界速度
      const groundVx = groundedRef.current ? character.ground.velocity[0] : 0
      const groundVz = groundedRef.current ? character.ground.velocity[2] : 0
      character.linearVelocity[0] = vx + groundVx
      character.linearVelocity[1] = vy
      character.linearVelocity[2] = vz + groundVz

      kcc.update(api.world, character, dt, gravity, updateSettings, undefined, api.queryFilter)

      groundedRef.current = character.ground.state === kcc.GroundState.ON_GROUND
      vy = character.linearVelocity[1]
      if (groundedRef.current && vy < 0) vy = GROUND_STICK_VELOCITY
      if (!groundedRef.current && vy < -MAX_FALL_SPEED) vy = -MAX_FALL_SPEED
      velocityRef.current[0] = vx
      velocityRef.current[1] = vy
      velocityRef.current[2] = vz

      if (hasInput) {
        const targetYaw = Math.atan2(dirX, dirZ)
        let difference = targetYaw - yawRef.current
        difference = ((difference + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI
        yawRef.current += difference * (1 - Math.exp(-properties.turnSpeed * dt))
      }

      if (character.position[1] < RESPAWN_Y) {
        kcc.setPosition(api.world, character, spawnRef.current)
        velocityRef.current = [0, 0, 0]
        groundedRef.current = false
      }
    }

    accumulatorRef.current = Math.min(
      accumulatorRef.current + Math.min(delta, MAX_FRAME_DELTA),
      FIXED_STEP * MAX_STEPS,
    )
    while (accumulatorRef.current >= FIXED_STEP) {
      accumulatorRef.current -= FIXED_STEP
      simulate(FIXED_STEP)
    }

    scratchPosition.set(character.position[0], character.position[1], character.position[2])
    scratchQuaternion.setFromAxisAngle(UP, yawRef.current)
    setObjectWorldTransform(object, scratchPosition, scratchQuaternion)
  }, -2)

  return <>{children}</>
}

/**
 * 胶囊角色控制器（G-01）：基于 crashcat KCC + 形状投射，
 * 支持重力、跳跃、斜坡、台阶、空中控制与移动平台承载。
 * 节点原点位于胶囊中心。
 */
export const CharacterControllerComponent: Component<CharacterControllerProperties> = {
  name: 'CharacterController',
  description: '胶囊角色控制器：重力、跳跃、斜坡台阶、空中控制、移动平台承载',
  properties: {
    moveSpeed: { default: 5, step: 0.1, description: '水平移动速度（米/秒）' },
    jumpSpeed: { default: 6.5, step: 0.1, description: '起跳初速度（米/秒）' },
    gravity: { default: 20, step: 0.5, description: '重力加速度（米/秒²）' },
    airControl: { default: 0.35, step: 0.05, description: '空中水平控制比例（0-1）' },
    turnSpeed: { default: 12, step: 0.5, description: '转身平滑速度' },
    stepHeight: { default: 0.4, step: 0.05, description: '可跨越台阶高度（米）' },
    capsuleRadius: { default: 0.35, step: 0.05, description: '胶囊半径（米）' },
    capsuleHalfHeight: {
      default: 0.6,
      step: 0.05,
      description: '胶囊圆柱段半高（米）',
    },
    maxSlopeAngle: { default: 50, step: 1, description: '可行走最大坡度（度）' },
    cameraRelative: { type: 'boolean', default: true, description: '是否按相机朝向移动' },
  },
  View: CharacterControllerView,
}

registerComponent(CharacterControllerComponent)
