import {
  AdditiveBlending,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  NormalBlending,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Blending,
} from 'three'
import { attribute, float, smoothstep, uv, varying } from 'three/tsl'
import { MeshBasicNodeMaterial, type ComputeNode } from 'three/webgpu'

export type Vector3Tuple = [number, number, number]
export type ParticlePresetName = 'spark' | 'fire' | 'smoke' | 'dust' | 'trail' | 'muzzle'
export type ParticleBlending = 'additive' | 'normal'

export interface ParticlePreset {
  /** 寿命范围（秒） */
  lifetime: [number, number]
  /** 初速度范围（米/秒） */
  speed: [number, number]
  /** 起始尺寸（米） */
  sizeStart: number
  /** 结束尺寸（米） */
  sizeEnd: number
  /** 默认发射方向（世界空间） */
  direction: Vector3Tuple
  /** 锥形散射半角（弧度），Math.PI 为全向 */
  spread: number
  /** 重力加速度（米/秒²） */
  gravity: Vector3Tuple
  /** 速度阻尼（每秒） */
  drag: number
  colorStart: string
  colorEnd: string
  blending: ParticleBlending
  /** 整体不透明度 */
  opacity: number
}

/**
 * G-13 内置粒子预设：
 * - spark 命中火花、fire 火焰、smoke 烟雾
 * - dust 环境尘埃、trail 拖尾、muzzle 枪口闪光
 */
export const PARTICLE_PRESETS: Record<ParticlePresetName, ParticlePreset> = {
  spark: {
    lifetime: [0.22, 0.5],
    speed: [3.5, 9],
    sizeStart: 0.16,
    sizeEnd: 0.02,
    direction: [0, 1, 0],
    spread: 1.1,
    gravity: [0, -14, 0],
    drag: 1.4,
    colorStart: '#fff7cc',
    colorEnd: '#f97316',
    blending: 'additive',
    opacity: 1,
  },
  fire: {
    lifetime: [0.45, 0.85],
    speed: [0.5, 1.8],
    sizeStart: 0.32,
    sizeEnd: 0.9,
    direction: [0, 1, 0],
    spread: 0.4,
    gravity: [0, 1.1, 0],
    drag: 0.9,
    colorStart: '#fde68a',
    colorEnd: '#dc2626',
    blending: 'additive',
    opacity: 0.85,
  },
  smoke: {
    lifetime: [1.2, 2.4],
    speed: [0.2, 0.7],
    sizeStart: 0.45,
    sizeEnd: 1.8,
    direction: [0, 1, 0],
    spread: 0.6,
    gravity: [0, 0.35, 0],
    drag: 0.5,
    colorStart: '#9ca3af',
    colorEnd: '#475569',
    blending: 'normal',
    opacity: 0.32,
  },
  dust: {
    lifetime: [2.5, 5],
    speed: [0.05, 0.3],
    sizeStart: 0.06,
    sizeEnd: 0.02,
    direction: [0, 1, 0],
    spread: Math.PI,
    gravity: [0, 0.03, 0],
    drag: 0,
    colorStart: '#e2e8f0',
    colorEnd: '#94a3b8',
    blending: 'additive',
    opacity: 0.6,
  },
  trail: {
    lifetime: [0.25, 0.55],
    speed: [0.1, 0.5],
    sizeStart: 0.22,
    sizeEnd: 0.02,
    direction: [0, 1, 0],
    spread: Math.PI,
    gravity: [0, 0.2, 0],
    drag: 1.2,
    colorStart: '#a5f3fc',
    colorEnd: '#3b82f6',
    blending: 'additive',
    opacity: 0.9,
  },
  muzzle: {
    lifetime: [0.08, 0.16],
    speed: [1.5, 3.5],
    sizeStart: 0.5,
    sizeEnd: 1.2,
    direction: [0, 0, 1],
    spread: 0.5,
    gravity: [0, 0, 0],
    drag: 3,
    colorStart: '#ffffff',
    colorEnd: '#fbbf24',
    blending: 'additive',
    opacity: 1,
  },
}

export interface ParticleEffectOptions {
  /** 粒子池容量 */
  maxParticles?: number
  /** 发射方向（世界空间） */
  direction?: Vector3Tuple
  /** 锥形散射半角（弧度） */
  spread?: number
  /** 起始颜色覆盖 */
  colorStart?: string
  /** 结束颜色覆盖 */
  colorEnd?: string
  sizeScale?: number
  speedScale?: number
  lifetimeScale?: number
  /** 整体不透明度 0-1 */
  opacity?: number
  /** 发射区域半径（粒子初始位置在球内随机） */
  radius?: number
  /** 持续发射速率（个/秒） */
  rate?: number
}

/** 计算派发能力（WebGPU 渲染器），用于驱动 GPU 粒子 */
export interface ParticleRenderer {
  compute(node: ComputeNode | ComputeNode[]): unknown
}

/** CPU / GPU 粒子运行时的公共接口 */
export interface ParticleRuntime {
  readonly mesh: InstancedMesh
  readonly particleCount: number
  setRate(rate: number): void
  setOptions(options: ParticleEffectOptions): void
  burst(count: number, origin: Vector3, direction?: Vector3Tuple): void
  clear(): void
  /**
   * 推进粒子。
   * @param renderer GPU 粒子用它派发计算；CPU 粒子忽略此参数
   */
  update(
    delta: number,
    cameraRotation: Quaternion,
    origin: Vector3,
    renderer?: ParticleRenderer,
  ): void
  dispose(): void
}

const MIN_CAPACITY = 1
const MAX_CAPACITY = 8192
const MAX_EMIT_PER_FRAME = 64

const scratchPosition = new Vector3()
const scratchScale = new Vector3()
const scratchMatrix = new Matrix4()
const scratchColor = new Color()
const scratchAxis = new Vector3()
const scratchTangent = new Vector3()
const scratchBitangent = new Vector3()
const scratchDirection = new Vector3()

function randomRange([min, max]: [number, number]): number {
  return min + Math.random() * (max - min)
}

function smooth01(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/**
 * 单套粒子系统（G-13）：
 * - CPU 模拟 + InstancedMesh 四边形公告板，逐实例颜色/透明度
 * - 材质为 MeshBasicNodeMaterial + TSL，兼容 WebGPU
 * - 支持持续发射与 burst 爆发，可被引擎/组件复用
 */
export class ParticleEffect implements ParticleRuntime {
  readonly mesh: InstancedMesh
  readonly material: MeshBasicNodeMaterial

  private readonly preset: ParticlePreset
  private readonly capacity: number
  private readonly geometry: PlaneGeometry
  private readonly alphaAttribute: InstancedBufferAttribute
  private readonly colorStart = new Color()
  private readonly colorEnd = new Color()

  private direction = new Vector3(0, 1, 0)
  private spread: number
  private radius = 0
  private rate = 0
  private sizeScale = 1
  private speedScale = 1
  private lifetimeScale = 1
  private opacity = 1

  private readonly position: Float32Array
  private readonly velocity: Float32Array
  private readonly age: Float32Array
  private readonly life: Float32Array
  private readonly sizeStart: Float32Array
  private readonly sizeEnd: Float32Array
  private readonly alpha: Float32Array

  private cursor = 0
  private emitAccumulator = 0
  private alive = 0
  private lastWrite = 0
  private disposed = false

  constructor(presetName: ParticlePresetName, options: ParticleEffectOptions = {}) {
    this.preset = PARTICLE_PRESETS[presetName]
    this.capacity = Math.min(
      MAX_CAPACITY,
      Math.max(MIN_CAPACITY, Math.floor(options.maxParticles ?? 256)),
    )
    this.spread = this.preset.spread
    this.colorStart.set(this.preset.colorStart)
    this.colorEnd.set(this.preset.colorEnd)

    this.position = new Float32Array(this.capacity * 3)
    this.velocity = new Float32Array(this.capacity * 3)
    this.age = new Float32Array(this.capacity)
    this.life = new Float32Array(this.capacity)
    this.sizeStart = new Float32Array(this.capacity)
    this.sizeEnd = new Float32Array(this.capacity)
    this.alpha = new Float32Array(this.capacity)

    this.geometry = new PlaneGeometry(1, 1)
    this.alphaAttribute = new InstancedBufferAttribute(this.alpha, 1)
    this.alphaAttribute.setUsage(DynamicDrawUsage)
    this.geometry.setAttribute('aAlpha', this.alphaAttribute)

    const blending: Blending =
      this.preset.blending === 'normal' ? NormalBlending : AdditiveBlending
    this.material = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending,
      toneMapped: false,
    })
    // 圆形软边 + 逐实例透明度（属性在顶点阶段取样后以 varying 传入片元）
    const radial = float(1).sub(smoothstep(0.24, 0.5, uv().sub(0.5).length()))
    this.material.opacityNode = radial.mul(varying(attribute('aAlpha', 'float')))

    this.mesh = new InstancedMesh(this.geometry, this.material, this.capacity)
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.instanceColor = new InstancedBufferAttribute(
      new Float32Array(this.capacity * 3),
      3,
    ).setUsage(DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.count = 0

    this.setOptions(options)
  }

  /** 当前存活粒子数 */
  get particleCount(): number {
    return this.alive
  }

  /** 持续发射速率（个/秒），0 表示关闭 */
  setRate(rate: number): void {
    this.rate = Math.max(0, rate)
  }

  /** 更新预设与外观参数（可在运行时调用） */
  setOptions(options: ParticleEffectOptions): void {
    if (options.direction) {
      this.direction.set(options.direction[0], options.direction[1], options.direction[2])
      if (this.direction.lengthSq() < 1e-8) this.direction.set(0, 1, 0)
      this.direction.normalize()
    }
    if (options.spread !== undefined) this.spread = Math.max(0, options.spread)
    if (options.colorStart) this.colorStart.set(options.colorStart)
    if (options.colorEnd) this.colorEnd.set(options.colorEnd)
    if (options.sizeScale !== undefined) this.sizeScale = Math.max(0, options.sizeScale)
    if (options.speedScale !== undefined) this.speedScale = Math.max(0, options.speedScale)
    if (options.lifetimeScale !== undefined) {
      this.lifetimeScale = Math.max(0.01, options.lifetimeScale)
    }
    if (options.opacity !== undefined) this.opacity = Math.min(1, Math.max(0, options.opacity))
    if (options.radius !== undefined) this.radius = Math.max(0, options.radius)
    if (options.rate !== undefined) this.setRate(options.rate)
  }

  /** 在指定世界坐标爆发一组粒子 */
  burst(count: number, origin: Vector3, direction?: Vector3Tuple): void {
    if (this.disposed) return
    const total = Math.max(1, Math.floor(count))
    for (let i = 0; i < total; i++) this.spawn(origin, direction)
  }

  /** 立即清空所有粒子 */
  clear(): void {
    for (let i = 0; i < this.capacity; i++) {
      this.age[i] = 0
      this.life[i] = 0
    }
    this.alive = 0
    this.lastWrite = 0
    this.emitAccumulator = 0
    this.mesh.count = 0
  }

  /**
   * 推进模拟并写入实例数据。
   * @param delta 已按 timeScale 缩放的时间（暂停时为 0）
   * @param cameraRotation 相机朝向，用于四边形公告板
   * @param origin 持续发射的发射点（世界坐标）
   */
  update(
    delta: number,
    cameraRotation: Quaternion,
    origin: Vector3,
    _renderer?: ParticleRenderer,
  ): void {
    if (this.disposed) return

    if (delta > 0 && this.rate > 0) {
      this.emitAccumulator += this.rate * delta
      let emit = Math.floor(this.emitAccumulator)
      if (emit > 0) {
        this.emitAccumulator -= emit
        emit = Math.min(emit, MAX_EMIT_PER_FRAME)
        for (let i = 0; i < emit; i++) this.spawn(origin)
      }
    }

    const [gx, gy, gz] = this.preset.gravity
    const dragFactor = delta > 0 ? 1 / (1 + this.preset.drag * delta) : 1
    let write = 0

    for (let i = 0; i < this.capacity; i++) {
      const life = this.life[i]
      if (life <= 0) continue

      const nextAge = this.age[i] + delta
      if (nextAge >= life) {
        this.life[i] = 0
        continue
      }
      this.age[i] = nextAge

      const p = i * 3
      this.velocity[p] = (this.velocity[p] + gx * delta) * dragFactor
      this.velocity[p + 1] = (this.velocity[p + 1] + gy * delta) * dragFactor
      this.velocity[p + 2] = (this.velocity[p + 2] + gz * delta) * dragFactor
      this.position[p] += this.velocity[p] * delta
      this.position[p + 1] += this.velocity[p + 1] * delta
      this.position[p + 2] += this.velocity[p + 2] * delta

      if (write !== i) this.copySlot(i, write)

      const t = nextAge / life
      scratchPosition.set(
        this.position[write * 3],
        this.position[write * 3 + 1],
        this.position[write * 3 + 2],
      )
      const size =
        (this.sizeStart[write] + (this.sizeEnd[write] - this.sizeStart[write]) * t) *
        this.sizeScale
      scratchScale.set(size, size, size)
      scratchMatrix.compose(scratchPosition, cameraRotation, scratchScale)
      this.mesh.setMatrixAt(write, scratchMatrix)

      scratchColor.copy(this.colorStart).lerp(this.colorEnd, t)
      this.mesh.setColorAt(write, scratchColor)

      const fadeIn = Math.min(1, t / 0.08)
      const fadeOut = 1 - smooth01(0.55, 1, t)
      this.alpha[write] = fadeIn * fadeOut * this.opacity * this.preset.opacity

      write++
    }

    this.alive = write
    this.mesh.count = write

    if (write > 0 || this.lastWrite > 0) {
      this.mesh.instanceMatrix.needsUpdate = true
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
      this.alphaAttribute.needsUpdate = true
    }
    this.lastWrite = write
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.geometry.dispose()
    this.material.dispose()
    this.mesh.dispose()
  }

  private spawn(origin: Vector3, directionOverride?: Vector3Tuple): void {
    const index = this.allocate()
    const p = index * 3

    const base = this.preset
    const radius = this.radius
    if (radius > 0) {
      const theta = Math.random() * Math.PI * 2
      const z = Math.random() * 2 - 1
      const radial = radius * Math.cbrt(Math.random())
      const sin = Math.sqrt(Math.max(0, 1 - z * z))
      this.position[p] = origin.x + Math.cos(theta) * sin * radial
      this.position[p + 1] = origin.y + z * radial
      this.position[p + 2] = origin.z + Math.sin(theta) * sin * radial
    } else {
      this.position[p] = origin.x
      this.position[p + 1] = origin.y
      this.position[p + 2] = origin.z
    }

    const [dx, dy, dz] = directionOverride ?? base.direction
    scratchAxis.set(dx, dy, dz)
    if (scratchAxis.lengthSq() < 1e-8) scratchAxis.set(0, 1, 0)
    scratchAxis.normalize()
    if (Math.abs(scratchAxis.y) < 0.99) scratchTangent.set(0, 1, 0)
    else scratchTangent.set(1, 0, 0)
    scratchBitangent.crossVectors(scratchAxis, scratchTangent).normalize()
    scratchTangent.crossVectors(scratchBitangent, scratchAxis).normalize()

    const cosMax = Math.cos(this.spread)
    const cosTheta = 1 - Math.random() * (1 - cosMax)
    const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta))
    const phi = Math.random() * Math.PI * 2
    scratchDirection
      .copy(scratchAxis)
      .multiplyScalar(cosTheta)
      .addScaledVector(scratchTangent, Math.cos(phi) * sinTheta)
      .addScaledVector(scratchBitangent, Math.sin(phi) * sinTheta)
      .normalize()

    const speed = randomRange(base.speed) * this.speedScale
    this.velocity[p] = scratchDirection.x * speed
    this.velocity[p + 1] = scratchDirection.y * speed
    this.velocity[p + 2] = scratchDirection.z * speed

    this.age[index] = 0
    this.life[index] = Math.max(0.02, randomRange(base.lifetime) * this.lifetimeScale)
    const sizeJitter = 0.7 + Math.random() * 0.6
    this.sizeStart[index] = base.sizeStart * sizeJitter
    this.sizeEnd[index] = base.sizeEnd * sizeJitter
  }

  /** 复用死亡槽位；全部存活时覆盖最旧粒子 */
  private allocate(): number {
    for (let n = 0; n < this.capacity; n++) {
      const i = (this.cursor + n) % this.capacity
      if (this.life[i] <= 0 || this.age[i] >= this.life[i]) {
        this.cursor = (i + 1) % this.capacity
        return i
      }
    }
    const i = this.cursor
    this.cursor = (i + 1) % this.capacity
    return i
  }

  private copySlot(from: number, to: number): void {
    const f = from * 3
    const t = to * 3
    this.position[t] = this.position[f]
    this.position[t + 1] = this.position[f + 1]
    this.position[t + 2] = this.position[f + 2]
    this.velocity[t] = this.velocity[f]
    this.velocity[t + 1] = this.velocity[f + 1]
    this.velocity[t + 2] = this.velocity[f + 2]
    this.age[to] = this.age[from]
    this.life[to] = this.life[from]
    this.sizeStart[to] = this.sizeStart[from]
    this.sizeEnd[to] = this.sizeEnd[from]
  }
}
