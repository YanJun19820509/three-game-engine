import { Mesh, PlaneGeometry, Quaternion, Vector3 } from 'three'
import { float, smoothstep, uv } from 'three/tsl'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import type { Vector3Tuple } from './particles'

export interface DecalOptions {
  /** 贴花直径（米） */
  size?: number
  /** 存活时间（秒） */
  lifetime?: number
  /** 初始不透明度 0-1 */
  opacity?: number
  color?: string
}

const DECAL_NORMAL = new Vector3(0, 0, 1)
const scratchNormal = new Vector3()
const scratchQuaternion = new Quaternion()
const scratchSpin = new Quaternion()

function smooth01(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/**
 * 轻量贴花（G-13）：沿表面法线放置的程序化烧灼/弹孔四边形，
 * 支持淡出与自动回收，材质使用 TSL 以兼容 WebGPU。
 */
export class Decal {
  readonly mesh: Mesh
  private readonly geometry: PlaneGeometry
  private readonly material: MeshBasicNodeMaterial
  private readonly lifetime: number
  private readonly baseOpacity: number
  private age = 0

  constructor(position: Vector3Tuple, normal: Vector3Tuple = [0, 1, 0], options: DecalOptions = {}) {
    const size = Math.max(0.01, options.size ?? 0.8)
    this.lifetime = Math.max(0.1, options.lifetime ?? 6)
    this.baseOpacity = Math.min(1, Math.max(0, options.opacity ?? 0.85))

    this.geometry = new PlaneGeometry(1, 1)
    this.material = new MeshBasicNodeMaterial({
      color: options.color ?? '#0b0f14',
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    })

    // 深色弹孔 + 柔和烧灼环
    const distance = uv().sub(0.5).length()
    const hole = float(1).sub(smoothstep(0.09, 0.17, distance))
    const ring = smoothstep(0.24, 0.29, distance).mul(
      float(1).sub(smoothstep(0.36, 0.42, distance)),
    )
    this.material.opacityNode = hole.mul(0.9).max(ring.mul(0.45))

    scratchNormal.set(normal[0], normal[1], normal[2])
    if (scratchNormal.lengthSq() < 1e-8) scratchNormal.set(0, 1, 0)
    else scratchNormal.normalize()

    scratchQuaternion.setFromUnitVectors(DECAL_NORMAL, scratchNormal)
    scratchSpin.setFromAxisAngle(scratchNormal, Math.random() * Math.PI * 2)
    scratchQuaternion.premultiply(scratchSpin)

    this.mesh = new Mesh(this.geometry, this.material)
    this.mesh.position.set(position[0], position[1], position[2])
    this.mesh.position.addScaledVector(scratchNormal, 0.01)
    this.mesh.quaternion.copy(scratchQuaternion)
    this.mesh.scale.setScalar(size)
    this.mesh.renderOrder = 1
  }

  /** 推进淡出；返回 false 表示已到期 */
  update(delta: number): boolean {
    this.age += delta
    const t = this.age / this.lifetime
    if (t >= 1) return false
    this.material.opacity = this.baseOpacity * (1 - smooth01(0.65, 1, t))
    return true
  }

  dispose(): void {
    this.geometry.dispose()
    this.material.dispose()
  }
}
