import { GpuParticleEffect } from './gpuParticles'
import {
  ParticleEffect,
  type ParticleEffectOptions,
  type ParticlePresetName,
  type ParticleRuntime,
} from './particles'

export interface CreateParticleOptions extends ParticleEffectOptions {
  /** 使用 GPU 计算粒子，默认 true（需要 WebGPU 渲染器） */
  gpu?: boolean
}

/** 按需创建 CPU 或 GPU 粒子运行时 */
export function createParticleEffect(
  preset: ParticlePresetName,
  options: CreateParticleOptions = {},
): ParticleRuntime {
  const { gpu = true, ...effectOptions } = options
  return gpu ? new GpuParticleEffect(preset, effectOptions) : new ParticleEffect(preset, effectOptions)
}
