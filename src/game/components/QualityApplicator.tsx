import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import type { QualityLevel } from '../../engine'
import { registerQualityAdapter, settings } from '../game'

/** 各画质档位的像素比：high 按设备像素比超采样但不超过 2 */
function pixelRatioFor(level: QualityLevel): number {
  if (level === 'low') return 0.75
  if (level === 'medium') return 1
  return Math.min((window.devicePixelRatio || 1) * 1.5, 2)
}

/**
 * 画质应用桥（G-23）：把 settings 中的画质落到 WebGL 渲染器，
 * 不渲染任何 DOM。low 关闭阴影并降低像素比，medium/high 开启阴影。
 */
export function QualityApplicator() {
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)

  useEffect(() => {
    /** 阴影开关会改变材质编译宏，需要让已有材质重新编译 */
    const recompileMaterials = () => {
      scene.traverse((object) => {
        const mesh = object as { material?: unknown }
        const material = mesh.material
        if (!material) return
        for (const item of Array.isArray(material) ? material : [material]) {
          const target = item as { needsUpdate?: boolean }
          target.needsUpdate = true
        }
      })
    }

    const apply = (level: QualityLevel) => {
      const shadows = level !== 'low'
      if (gl.shadowMap.enabled !== shadows) {
        gl.shadowMap.enabled = shadows
        gl.shadowMap.needsUpdate = true
        recompileMaterials()
      }
      gl.setPixelRatio(pixelRatioFor(level))
    }

    // 注册给 settings 服务：之后每次 setQuality 都会回调到这里
    registerQualityAdapter(apply)
    // 立即应用当前画质（含适配器注册前恢复出的已保存值）
    apply(settings.settings.quality)

    return () => {
      registerQualityAdapter(null)
    }
  }, [gl, scene])

  return null
}
