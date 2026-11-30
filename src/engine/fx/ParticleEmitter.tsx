import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { Vector3 } from 'three'
import {
  createNodeComponentType,
  registerComponent,
  useGameEvents,
  useGameObject,
  useNode,
  useRegisterNodeComponent,
  type Component,
  type ComponentViewProps,
} from 'react-three-game/viewer'
import { useEngine } from '../EngineProvider'
import { type ParticlePresetName, type ParticleRenderer, type Vector3Tuple } from './particles'
import { createParticleEffect } from './runtime'

export interface ParticleEmitterProperties {
  /** 粒子预设 */
  preset: ParticlePresetName
  /** 使用 GPU 计算粒子（默认开启；关闭后走 CPU 模拟） */
  gpu: boolean
  /** 是否发射（关闭时清空现有粒子） */
  emitting: boolean
  /** 持续发射速率（个/秒），0 表示只做爆发 */
  rate: number
  /** 每次爆发的粒子数 */
  burstCount: number
  /** 挂载时立即爆发一次 */
  burstOnStart: boolean
  /** 自动重复爆发间隔（秒），0 表示不重复 */
  burstInterval: number
  /** 触发爆发的 GameEvents 名称，留空不监听 */
  triggerEvent: string
  /** 发射方向（世界空间） */
  direction: Vector3Tuple
  /** 发射点相对节点的偏移 */
  offset: Vector3Tuple
  /** 发射区域半径（米），粒子初始位置在球内随机 */
  radius: number
  /** 起始颜色覆盖，留空使用预设 */
  colorStart: string
  /** 结束颜色覆盖，留空使用预设 */
  colorEnd: string
  sizeScale: number
  speedScale: number
  lifetimeScale: number
  /** 整体不透明度 0-1 */
  opacity: number
  /** 粒子池容量 */
  maxParticles: number
}

/** 供游戏逻辑触发爆发、读取粒子数的节点句柄 */
export interface ParticleEmitterHandle {
  readonly nodeId: string
  readonly particleCount: number
  /** 以节点当前世界位置立即爆发 */
  burst(count?: number): void
}

export const PARTICLE_EMITTER_COMPONENT =
  createNodeComponentType<ParticleEmitterHandle>('ParticleEmitter')

function ParticleEmitterView({
  properties,
  children,
}: ComponentViewProps<ParticleEmitterProperties>) {
  const engine = useEngine()
  const gameObject = useGameObject()
  const gameEvents = useGameEvents()
  const { editMode } = useNode()
  const scene = useThree((state) => state.scene)
  const gl = useThree((state) => state.gl)

  const effect = useMemo(
    () =>
      createParticleEffect(properties.preset, {
        maxParticles: properties.maxParticles,
        gpu: properties.gpu,
      }),
    [properties.preset, properties.maxParticles, properties.gpu],
  )

  // WebGPU 渲染器提供 compute()，用于驱动 GPU 粒子
  const renderer = useMemo<ParticleRenderer | undefined>(() => {
    const candidate = gl as unknown as Partial<ParticleRenderer>
    return typeof candidate.compute === 'function' ? (candidate as ParticleRenderer) : undefined
  }, [gl])

  const offset = useMemo(
    () => new Vector3(properties.offset[0], properties.offset[1], properties.offset[2]),
    [properties.offset],
  )

  const origin = useRef(new Vector3())
  const nextBurst = useRef(0)
  const started = useRef(false)

  // 预设与外观参数同步到运行时
  useEffect(() => {
    effect.setOptions({
      direction: properties.direction,
      colorStart: properties.colorStart || undefined,
      colorEnd: properties.colorEnd || undefined,
      sizeScale: properties.sizeScale,
      speedScale: properties.speedScale,
      lifetimeScale: properties.lifetimeScale,
      opacity: properties.opacity,
      radius: properties.radius,
      rate: properties.emitting ? properties.rate : 0,
    })
    if (!properties.emitting) effect.clear()
  }, [
    effect,
    properties.direction,
    properties.colorStart,
    properties.colorEnd,
    properties.sizeScale,
    properties.speedScale,
    properties.lifetimeScale,
    properties.opacity,
    properties.radius,
    properties.emitting,
    properties.rate,
  ])

  // 挂到场景根：粒子在世界空间模拟，不继承节点缩放/旋转
  useEffect(() => {
    scene.add(effect.mesh)
    return () => {
      effect.mesh.removeFromParent()
      effect.dispose()
    }
  }, [scene, effect])

  useEffect(() => {
    started.current = false
  }, [effect])

  const resolveOrigin = (): Vector3 => {
    const object = gameObject.transform
    if (object) object.getWorldPosition(origin.current)
    else origin.current.set(0, 0, 0)
    origin.current.add(offset)
    return origin.current
  }

  useFrame((state) => {
    if (editMode || !properties.emitting) return

    const position = resolveOrigin()
    if (!started.current) {
      started.current = true
      if (properties.burstOnStart) effect.burst(properties.burstCount, position)
      nextBurst.current =
        engine.time.elapsed +
        (properties.burstInterval > 0 ? properties.burstInterval : Number.POSITIVE_INFINITY)
    }

    if (properties.burstInterval > 0 && engine.time.elapsed >= nextBurst.current) {
      effect.burst(properties.burstCount, position)
      nextBurst.current = engine.time.elapsed + properties.burstInterval
    }

    effect.update(engine.time.scaledDelta, state.camera.quaternion, position, renderer)
  })

  // 由 GameEvents 驱动的爆发（如受击、爆炸）
  useEffect(() => {
    if (!properties.triggerEvent) return
    return gameEvents.on(properties.triggerEvent, () => {
      if (editMode || !properties.emitting) return
      effect.burst(properties.burstCount, resolveOrigin())
    })
  }, [
    gameEvents,
    properties.triggerEvent,
    properties.burstCount,
    properties.emitting,
    gameObject,
    effect,
    offset,
    editMode,
  ])

  const handle = useMemo<ParticleEmitterHandle>(
    () => ({
      nodeId: gameObject.id,
      get particleCount() {
        return effect.particleCount
      },
      burst(count) {
        effect.burst(count ?? properties.burstCount, resolveOrigin())
      },
    }),
    [gameObject.id, gameObject, effect, offset, properties.burstCount],
  )
  useRegisterNodeComponent(PARTICLE_EMITTER_COMPONENT, handle)

  return <>{children}</>
}

/** 粒子发射器组件（G-13）：预设粒子、持续发射、事件触发爆发 */
export const ParticleEmitterComponent: Component<ParticleEmitterProperties> = {
  name: 'ParticleEmitter',
  description: 'WebGPU 粒子发射器：预设粒子、持续发射、GameEvents 触发爆发',
  properties: {
    preset: {
      type: 'select',
      default: 'spark',
      options: [
        { value: 'spark', label: '火花 Spark' },
        { value: 'fire', label: '火焰 Fire' },
        { value: 'smoke', label: '烟雾 Smoke' },
        { value: 'dust', label: '尘埃 Dust' },
        { value: 'trail', label: '拖尾 Trail' },
        { value: 'muzzle', label: '枪口 Muzzle' },
      ],
    },
    gpu: { type: 'boolean', default: true, description: '使用 GPU 计算粒子' },
    emitting: { type: 'boolean', default: true, description: '是否发射' },
    rate: { default: 0, step: 1, min: 0, description: '持续发射速率（个/秒）' },
    burstCount: { default: 16, step: 1, min: 1, description: '每次爆发的粒子数' },
    burstOnStart: { type: 'boolean', default: false, description: '挂载时立即爆发一次' },
    burstInterval: { default: 0, step: 0.1, min: 0, description: '自动重复爆发间隔（秒）' },
    triggerEvent: { type: 'string', default: '', description: '触发爆发的 GameEvents 名称' },
    direction: { type: 'vector3', default: [0, 1, 0], description: '发射方向（世界空间）' },
    offset: { type: 'vector3', default: [0, 0, 0], description: '发射点相对节点的偏移' },
    radius: { default: 0, step: 0.1, min: 0, description: '发射区域半径（米）' },
    colorStart: { type: 'string', default: '', description: '起始颜色覆盖（留空用预设）' },
    colorEnd: { type: 'string', default: '', description: '结束颜色覆盖（留空用预设）' },
    sizeScale: { default: 1, step: 0.1, min: 0, description: '尺寸缩放' },
    speedScale: { default: 1, step: 0.1, min: 0, description: '速度缩放' },
    lifetimeScale: { default: 1, step: 0.1, min: 0, description: '寿命缩放' },
    opacity: { default: 1, step: 0.05, min: 0, max: 1, description: '整体不透明度' },
    maxParticles: { default: 256, step: 16, min: 8, max: 4096, description: '粒子池容量' },
  },
  View: ParticleEmitterView,
}

registerComponent(ParticleEmitterComponent)
