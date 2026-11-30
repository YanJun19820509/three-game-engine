import {
  AdditiveBlending,
  Color,
  InstancedMesh,
  NormalBlending,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Blending,
} from 'three'
import {
  MeshBasicNodeMaterial,
  StorageInstancedBufferAttribute,
  type ComputeNode,
} from 'three/webgpu'
import {
  Fn,
  If,
  float,
  instanceIndex,
  mix,
  modelWorldMatrixInverse,
  positionLocal,
  smoothstep,
  step,
  storage,
  uniform,
  uv,
  varying,
  vec3,
  vec4,
} from 'three/tsl'
import {
  PARTICLE_PRESETS,
  type ParticleEffectOptions,
  type ParticlePreset,
  type ParticlePresetName,
  type ParticleRenderer,
  type ParticleRuntime,
  type Vector3Tuple,
} from './particles'

const MIN_CAPACITY = 1
const MAX_CAPACITY = 8192
const MAX_EMIT_PER_FRAME = 64

const scratchAxis = new Vector3()
const scratchTangent = new Vector3()
const scratchBitangent = new Vector3()
const scratchDirection = new Vector3()

function randomRange([min, max]: [number, number]): number {
  return min + Math.random() * (max - min)
}

/**
 * GPU 计算粒子（G-13 增强）：
 * - 位置/速度/寿命/缩放存于 `StorageInstancedBufferAttribute`
 * - 每帧用 ComputeNode 在 GPU 上积分运动（重力、阻尼、寿命）
 * - 渲染阶段在顶点着色器读取 storage 并做相机朝向公告板，无需 CPU 回读
 * - CPU 只负责发射（写入新粒子）与存活计数，容量满时轮转覆盖最旧粒子
 */
export class GpuParticleEffect implements ParticleRuntime {
  readonly mesh: InstancedMesh
  readonly material: MeshBasicNodeMaterial

  private readonly preset: ParticlePreset
  private readonly capacity: number
  private readonly geometry: PlaneGeometry
  private readonly positionAttribute: StorageInstancedBufferAttribute
  private readonly velocityAttribute: StorageInstancedBufferAttribute
  private readonly ageAttribute: StorageInstancedBufferAttribute
  private readonly lifeAttribute: StorageInstancedBufferAttribute
  private readonly scaleAttribute: StorageInstancedBufferAttribute
  private readonly mirrorLife: Float32Array
  private readonly computeNode: ComputeNode

  private readonly deltaUniform = uniform(0)
  private readonly gravityUniform = uniform(new Vector3())
  private readonly dragUniform = uniform(0)
  private readonly sizeStartUniform = uniform(0)
  private readonly sizeEndUniform = uniform(0)
  private readonly opacityUniform = uniform(1)
  private readonly colorStartUniform = uniform(new Vector3(1, 1, 1))
  private readonly colorEndUniform = uniform(new Vector3(1, 1, 1))
  private readonly colorStart = new Color()
  private readonly colorEnd = new Color()

  private direction = new Vector3(0, 1, 0)
  private spread: number
  private radius = 0
  private rate = 0
  private sizeScale = 1
  private speedScale = 1
  private lifetimeScale = 1

  private cursor = 0
  private emitAccumulator = 0
  private alive = 0
  private disposed = false

  constructor(presetName: ParticlePresetName, options: ParticleEffectOptions = {}) {
    this.preset = PARTICLE_PRESETS[presetName]
    this.capacity = Math.min(
      MAX_CAPACITY,
      Math.max(MIN_CAPACITY, Math.floor(options.maxParticles ?? 512)),
    )
    this.spread = this.preset.spread
    this.mirrorLife = new Float32Array(this.capacity)

    this.positionAttribute = new StorageInstancedBufferAttribute(
      new Float32Array(this.capacity * 3),
      3,
    )
    this.velocityAttribute = new StorageInstancedBufferAttribute(
      new Float32Array(this.capacity * 3),
      3,
    )
    this.ageAttribute = new StorageInstancedBufferAttribute(new Float32Array(this.capacity), 1)
    this.lifeAttribute = new StorageInstancedBufferAttribute(new Float32Array(this.capacity), 1)
    this.scaleAttribute = new StorageInstancedBufferAttribute(new Float32Array(this.capacity), 1)
    this.scaleAttribute.array.fill(1)

    this.gravityUniform.value.set(
      this.preset.gravity[0],
      this.preset.gravity[1],
      this.preset.gravity[2],
    )
    this.dragUniform.value = this.preset.drag

    this.computeNode = this.createComputeNode()

    this.geometry = new PlaneGeometry(1, 1)
    this.material = this.createMaterial()
    this.mesh = new InstancedMesh(this.geometry, this.material, this.capacity)
    this.mesh.frustumCulled = false
    this.mesh.count = this.capacity

    this.colorStart.set(this.preset.colorStart)
    this.colorEnd.set(this.preset.colorEnd)
    this.setOptions(options)
  }

  get particleCount(): number {
    return this.alive
  }

  setRate(rate: number): void {
    this.rate = Math.max(0, rate)
  }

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
    if (options.opacity !== undefined) {
      this.opacityUniform.value = Math.min(1, Math.max(0, options.opacity))
    }
    if (options.radius !== undefined) this.radius = Math.max(0, options.radius)
    if (options.rate !== undefined) this.setRate(options.rate)

    this.colorStartUniform.value.set(this.colorStart.r, this.colorStart.g, this.colorStart.b)
    this.colorEndUniform.value.set(this.colorEnd.r, this.colorEnd.g, this.colorEnd.b)
    this.sizeStartUniform.value = this.preset.sizeStart * this.sizeScale
    this.sizeEndUniform.value = this.preset.sizeEnd * this.sizeScale
  }

  burst(count: number, origin: Vector3, direction?: Vector3Tuple): void {
    if (this.disposed) return
    const total = Math.max(1, Math.floor(count))
    for (let i = 0; i < total; i++) this.spawn(origin, direction)
    this.upload()
  }

  clear(): void {
    this.lifeAttribute.array.fill(0)
    this.ageAttribute.array.fill(0)
    this.mirrorLife.fill(0)
    this.alive = 0
    this.emitAccumulator = 0
    this.upload()
  }

  update(
    delta: number,
    cameraRotation: Quaternion,
    origin: Vector3,
    renderer?: ParticleRenderer,
  ): void {
    if (this.disposed) return

    // 四边形始终与相机同向；顶点着色器会把世界坐标反变换到该局部空间
    this.mesh.quaternion.copy(cameraRotation)

    if (delta > 0 && this.rate > 0) {
      this.emitAccumulator += this.rate * delta
      let emit = Math.floor(this.emitAccumulator)
      if (emit > 0) {
        this.emitAccumulator -= emit
        emit = Math.min(emit, MAX_EMIT_PER_FRAME)
        for (let i = 0; i < emit; i++) this.spawn(origin)
        this.upload()
      }
    }

    if (delta > 0) {
      let alive = 0
      for (let i = 0; i < this.capacity; i++) {
        const remaining = this.mirrorLife[i] - delta
        if (remaining > 0) {
          this.mirrorLife[i] = remaining
          alive++
        } else {
          this.mirrorLife[i] = 0
        }
      }
      this.alive = alive
    }

    if (delta > 0 && this.alive > 0 && renderer) {
      this.deltaUniform.value = delta
      renderer.compute(this.computeNode)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.geometry.dispose()
    this.material.dispose()
    this.mesh.dispose()
  }

  private createComputeNode(): ComputeNode {
    const positions = storage(this.positionAttribute, 'vec3', this.capacity)
    const velocities = storage(this.velocityAttribute, 'vec3', this.capacity)
    const ages = storage(this.ageAttribute, 'float', this.capacity)
    const lives = storage(this.lifeAttribute, 'float', this.capacity)
    const delta = this.deltaUniform
    const gravity = this.gravityUniform
    const drag = this.dragUniform

    return Fn(() => {
      const position = positions.element(instanceIndex)
      const velocity = velocities.element(instanceIndex)
      const age = ages.element(instanceIndex)
      const life = lives.element(instanceIndex)

      If(age.lessThan(life), () => {
        age.addAssign(delta)
        velocity.addAssign(gravity.mul(delta))
        velocity.mulAssign(float(1).div(float(1).add(drag.mul(delta))))
        position.addAssign(velocity.mul(delta))
      })
    })().compute(this.capacity)
  }

  private createMaterial(): MeshBasicNodeMaterial {
    const blending: Blending =
      this.preset.blending === 'normal' ? NormalBlending : AdditiveBlending
    const material = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending,
      toneMapped: false,
    })

    const positions = storage(this.positionAttribute, 'vec3', this.capacity)
    const ages = storage(this.ageAttribute, 'float', this.capacity)
    const lives = storage(this.lifeAttribute, 'float', this.capacity)
    const scales = storage(this.scaleAttribute, 'float', this.capacity)

    const age = ages.element(instanceIndex)
    const life = lives.element(instanceIndex)
    const progress = age.div(life.max(1e-4)).clamp(0, 1)
    const size = mix(this.sizeStartUniform, this.sizeEndUniform, progress).mul(
      scales.element(instanceIndex),
    )

    // 世界坐标 -> 网格局部（网格朝向 = 相机朝向），再加四边形局部偏移
    const worldPosition = positions.element(instanceIndex)
    const localPosition = modelWorldMatrixInverse.mul(vec4(worldPosition, 1)).xyz
    material.positionNode = localPosition.add(
      vec3(positionLocal.x.mul(size), positionLocal.y.mul(size), 0),
    )

    const fadeIn = progress.div(0.08).min(1)
    const fadeOut = float(1).sub(smoothstep(0.55, 1, progress))
    const alive = step(age, life)
    const alpha = alive
      .mul(fadeIn)
      .mul(fadeOut)
      .mul(this.opacityUniform)
      .mul(this.preset.opacity)

    const radial = float(1).sub(smoothstep(0.24, 0.5, uv().sub(0.5).length()))
    material.opacityNode = radial.mul(varying(alpha))
    material.colorNode = varying(mix(this.colorStartUniform, this.colorEndUniform, progress))

    return material
  }

  private spawn(origin: Vector3, directionOverride?: Vector3Tuple): void {
    const index = this.cursor
    this.cursor = (index + 1) % this.capacity
    const p = index * 3

    const positions = this.positionAttribute.array as Float32Array
    const velocities = this.velocityAttribute.array as Float32Array

    const radius = this.radius
    if (radius > 0) {
      const theta = Math.random() * Math.PI * 2
      const z = Math.random() * 2 - 1
      const radial = radius * Math.cbrt(Math.random())
      const sin = Math.sqrt(Math.max(0, 1 - z * z))
      positions[p] = origin.x + Math.cos(theta) * sin * radial
      positions[p + 1] = origin.y + z * radial
      positions[p + 2] = origin.z + Math.sin(theta) * sin * radial
    } else {
      positions[p] = origin.x
      positions[p + 1] = origin.y
      positions[p + 2] = origin.z
    }

    const [dx, dy, dz] = directionOverride ?? this.preset.direction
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

    const speed = randomRange(this.preset.speed) * this.speedScale
    velocities[p] = scratchDirection.x * speed
    velocities[p + 1] = scratchDirection.y * speed
    velocities[p + 2] = scratchDirection.z * speed

    const life = Math.max(0.02, randomRange(this.preset.lifetime) * this.lifetimeScale)
    ;(this.ageAttribute.array as Float32Array)[index] = 0
    ;(this.lifeAttribute.array as Float32Array)[index] = life
    this.mirrorLife[index] = life
    ;(this.scaleAttribute.array as Float32Array)[index] = 0.7 + Math.random() * 0.6
  }

  private upload(): void {
    this.positionAttribute.needsUpdate = true
    this.velocityAttribute.needsUpdate = true
    this.ageAttribute.needsUpdate = true
    this.lifeAttribute.needsUpdate = true
    this.scaleAttribute.needsUpdate = true
  }
}
