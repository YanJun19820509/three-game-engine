import { Vector3, type Scene } from 'three'
import type { Engine } from '../Engine'
import type { SystemContext } from '../core/systems'
import { Decal, type DecalOptions } from './decals'
import {
  type ParticleEffectOptions,
  type ParticlePresetName,
  type ParticleRenderer,
  type ParticleRuntime,
  type Vector3Tuple,
} from './particles'
import { createParticleEffect } from './runtime'

export interface EffectsServiceOptions {
  /** 单个爆发效果的粒子池容量 */
  maxParticles?: number
  /** 每种预设同时存在的效果上限（超出后复用最旧的） */
  maxEffectsPerPreset?: number
  /** 同时存在的贴花上限（超出后回收最旧的） */
  maxDecals?: number
  /** 使用 GPU 计算粒子，默认 true（WebGPU） */
  gpu?: boolean
}

export interface BurstOptions extends ParticleEffectOptions {
  /** 本次爆发的粒子数 */
  count?: number
}

export interface HitEffectOptions {
  /** 命中表面法线（世界空间），决定火花方向 */
  normal?: Vector3Tuple
  /** 火花数量 */
  count?: number
  colorStart?: string
  colorEnd?: string
  /** 是否同时留下贴花，默认 true */
  decal?: boolean
  decalSize?: number
  decalLifetime?: number
  decalColor?: string
}

/**
 * 命令式特效服务（G-13）：
 * - `burst()` 在任意世界坐标播放预设粒子爆发
 * - `hit()` 命中四件套中的火花 + 贴花
 * - 由引擎系统驱动，自动受暂停与 timeScale 控制
 *
 * 粒子效果按预设池化复用，适合高频命中特效。
 */
export interface EffectsService {
  burst(preset: ParticlePresetName, position: Vector3Tuple, options?: BurstOptions): void
  hit(position: Vector3Tuple, options?: HitEffectOptions): void
  decal(position: Vector3Tuple, normal?: Vector3Tuple, options?: DecalOptions): void
  /** 清空所有粒子与贴花 */
  clear(): void
  /** 移除系统并释放资源 */
  dispose(): void
  readonly particleCount: number
  readonly decalCount: number
}

export function createEffectsService(
  engine: Engine,
  options: EffectsServiceOptions = {},
): EffectsService {
  const maxParticles = Math.min(4096, Math.max(8, Math.floor(options.maxParticles ?? 256)))
  const maxEffectsPerPreset = Math.max(1, Math.floor(options.maxEffectsPerPreset ?? 6))
  const maxDecals = Math.max(1, Math.floor(options.maxDecals ?? 32))
  const useGpu = options.gpu !== false

  const pools = new Map<ParticlePresetName, ParticleRuntime[]>()
  const decals: Decal[] = []
  const origin = new Vector3()
  let scene: Scene | null = null
  let recycleCursor = 0

  const removeSystem = engine.addSystem({
    name: 'effects',
    order: 1000,
    update(context: SystemContext) {
      scene = context.frame.scene
      const camera = context.frame.camera
      const delta = context.scaledDelta

      // WebGPU 渲染器提供 compute()，用于驱动 GPU 粒子
      const gl = context.frame.gl as unknown as Partial<ParticleRenderer>
      const renderer =
        typeof gl.compute === 'function' ? (gl as ParticleRenderer) : undefined

      for (const pool of pools.values()) {
        for (const effect of pool) {
          if (effect.mesh.parent !== scene) {
            effect.mesh.removeFromParent()
            scene.add(effect.mesh)
          }
          effect.update(delta, camera.quaternion, origin, renderer)
        }
      }

      for (let i = decals.length - 1; i >= 0; i--) {
        const decal = decals[i]
        if (decal.mesh.parent !== scene) {
          decal.mesh.removeFromParent()
          scene.add(decal.mesh)
        }
        if (!decal.update(delta)) {
          decal.mesh.removeFromParent()
          decal.dispose()
          decals.splice(i, 1)
        }
      }
    },
  })

  function acquire(preset: ParticlePresetName): ParticleRuntime {
    let pool = pools.get(preset)
    if (!pool) {
      pool = []
      pools.set(preset, pool)
    }

    const free = pool.find((effect) => effect.particleCount === 0)
    if (free) return free

    if (pool.length < maxEffectsPerPreset) {
      const effect = createParticleEffect(preset, { maxParticles, gpu: useGpu })
      if (scene) scene.add(effect.mesh)
      pool.push(effect)
      return effect
    }

    const effect = pool[recycleCursor % pool.length]
    recycleCursor += 1
    return effect
  }

  function toVector(position: Vector3Tuple): Vector3 {
    return origin.set(position[0], position[1], position[2])
  }

  const service: EffectsService = {
    burst(preset, position, burstOptions = {}) {
      const effect = acquire(preset)
      effect.setRate(0)
      effect.setOptions(burstOptions)
      effect.burst(burstOptions.count ?? 16, toVector(position), burstOptions.direction)
    },

    hit(position, hitOptions = {}) {
      const normal = hitOptions.normal ?? [0, 1, 0]
      service.burst('spark', position, {
        count: hitOptions.count ?? 18,
        direction: normal,
        colorStart: hitOptions.colorStart,
        colorEnd: hitOptions.colorEnd,
      })
      if (hitOptions.decal !== false) {
        service.decal(position, normal, {
          size: hitOptions.decalSize,
          lifetime: hitOptions.decalLifetime,
          color: hitOptions.decalColor,
        })
      }
    },

    decal(position, normal = [0, 1, 0], decalOptions = {}) {
      const decal = new Decal(position, normal, decalOptions)
      decals.push(decal)
      if (scene) scene.add(decal.mesh)
      while (decals.length > maxDecals) {
        const oldest = decals.shift()
        if (!oldest) break
        oldest.mesh.removeFromParent()
        oldest.dispose()
      }
    },

    clear() {
      for (const pool of pools.values()) {
        for (const effect of pool) effect.clear()
      }
      for (const decal of decals) {
        decal.mesh.removeFromParent()
        decal.dispose()
      }
      decals.length = 0
    },

    dispose() {
      removeSystem()
      for (const pool of pools.values()) {
        for (const effect of pool) {
          effect.mesh.removeFromParent()
          effect.dispose()
        }
      }
      pools.clear()
      for (const decal of decals) {
        decal.mesh.removeFromParent()
        decal.dispose()
      }
      decals.length = 0
    },

    get particleCount() {
      let total = 0
      for (const pool of pools.values()) {
        for (const effect of pool) total += effect.particleCount
      }
      return total
    },

    get decalCount() {
      return decals.length
    },
  }

  return service
}
