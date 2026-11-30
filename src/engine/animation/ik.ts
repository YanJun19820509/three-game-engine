import { Quaternion, Vector3, type Object3D } from 'three'

export interface TwoBoneIKResult {
  /** 是否完成求解 */
  readonly solved: boolean
  /** 目标是否在可达范围内 */
  readonly reachable: boolean
}

const EPS = 1e-5

const scratchA = new Vector3()
const scratchB = new Vector3()
const scratchC = new Vector3()
const scratchToTarget = new Vector3()
const scratchAxis = new Vector3()
const scratchPole = new Vector3()
const scratchKnee = new Vector3()
const scratchUpperDir = new Vector3()
const scratchLowerDir = new Vector3()
const scratchDesiredUpper = new Vector3()
const scratchDesiredLower = new Vector3()
const scratchUpperWorld = new Quaternion()
const scratchLowerWorld = new Quaternion()
const scratchParentWorld = new Quaternion()
const scratchDeltaUpper = new Quaternion()
const scratchDeltaLower = new Quaternion()
const scratchNewUpperWorld = new Quaternion()
const scratchNewLowerWorld = new Quaternion()
const scratchLocalUpper = new Quaternion()
const scratchLocalLower = new Quaternion()
const scratchIdentity = new Quaternion()

const scratchUp = new Vector3()
const scratchBoneWorld = new Quaternion()
const scratchAlignDelta = new Quaternion()
const scratchAlignWorld = new Quaternion()
const scratchAlignParent = new Quaternion()
const scratchAlignLocal = new Quaternion()

/**
 * 两骨 IK（G-14）：
 * - 输入 upper → lower → end 的骨骼链、末端目标世界坐标与弯曲极向量
 * - 直接改写 upper / lower 的局部四元数，支持权重混合
 * - 目标超出可达范围时返回 reachable=false，链会指向目标方向
 */
export function solveTwoBoneIK(
  upper: Object3D,
  lower: Object3D,
  end: Object3D,
  target: Vector3,
  poleDirection: Vector3,
  weight = 1,
): TwoBoneIKResult {
  if (weight <= 0) return { solved: false, reachable: true }

  // 基于当前动画姿态求世界坐标（允许一帧延迟，避免与动画系统耦合）
  upper.updateWorldMatrix(true, false)
  lower.updateWorldMatrix(true, false)
  end.updateWorldMatrix(true, false)
  upper.getWorldPosition(scratchA)
  lower.getWorldPosition(scratchB)
  end.getWorldPosition(scratchC)

  const lengthUpper = scratchA.distanceTo(scratchB)
  const lengthLower = scratchB.distanceTo(scratchC)
  if (lengthUpper < EPS || lengthLower < EPS) return { solved: false, reachable: true }

  scratchToTarget.copy(target).sub(scratchA)
  let distance = scratchToTarget.length()
  if (distance < EPS) return { solved: false, reachable: true }

  const reachable =
    distance <= lengthUpper + lengthLower + EPS &&
    distance >= Math.abs(lengthUpper - lengthLower) - EPS

  scratchAxis.copy(scratchToTarget).multiplyScalar(1 / distance)
  distance = Math.min(
    lengthUpper + lengthLower - EPS,
    Math.max(Math.abs(lengthUpper - lengthLower) + EPS, distance),
  )

  // 极向量投影到与骨链轴垂直的平面，决定膝盖/肘部朝向
  scratchPole.copy(poleDirection).addScaledVector(scratchAxis, -poleDirection.dot(scratchAxis))
  if (scratchPole.lengthSq() < 1e-8) {
    scratchPole.set(0, 1, 0)
    if (Math.abs(scratchPole.dot(scratchAxis)) > 0.99) scratchPole.set(1, 0, 0)
    scratchPole.addScaledVector(scratchAxis, -scratchPole.dot(scratchAxis))
  }
  scratchPole.normalize()

  const cosUpper = Math.min(
    1,
    Math.max(
      -1,
      (lengthUpper * lengthUpper + distance * distance - lengthLower * lengthLower) /
        (2 * lengthUpper * distance),
    ),
  )
  const along = lengthUpper * cosUpper
  const height = Math.sqrt(Math.max(0, lengthUpper * lengthUpper - along * along))
  scratchKnee
    .copy(scratchA)
    .addScaledVector(scratchAxis, along)
    .addScaledVector(scratchPole, height)

  // 上段：把当前方向旋转到求解后的膝/肘位置
  upper.getWorldQuaternion(scratchUpperWorld)
  scratchUpperDir.copy(scratchB).sub(scratchA).normalize()
  scratchDesiredUpper.copy(scratchKnee).sub(scratchA).normalize()
  scratchDeltaUpper.setFromUnitVectors(scratchUpperDir, scratchDesiredUpper)
  if (weight < 1) scratchDeltaUpper.slerp(scratchIdentity, 1 - weight)
  scratchNewUpperWorld.copy(scratchDeltaUpper).multiply(scratchUpperWorld)

  // 下段：考虑上段旋转后的当前方向，再转向目标
  lower.getWorldQuaternion(scratchLowerWorld)
  scratchLowerDir.copy(scratchC).sub(scratchB).normalize().applyQuaternion(scratchDeltaUpper)
  scratchDesiredLower.copy(target).sub(scratchKnee).normalize()
  scratchDeltaLower.setFromUnitVectors(scratchLowerDir, scratchDesiredLower)
  if (weight < 1) scratchDeltaLower.slerp(scratchIdentity, 1 - weight)
  scratchNewLowerWorld
    .copy(scratchDeltaLower)
    .multiply(scratchDeltaUpper)
    .multiply(scratchLowerWorld)

  // 世界旋转 -> 局部旋转
  if (upper.parent) {
    upper.parent.getWorldQuaternion(scratchParentWorld)
    scratchLocalUpper.copy(scratchParentWorld).invert().multiply(scratchNewUpperWorld)
  } else {
    scratchLocalUpper.copy(scratchNewUpperWorld)
  }
  scratchLocalLower.copy(scratchNewUpperWorld).invert().multiply(scratchNewLowerWorld)

  upper.quaternion.copy(scratchLocalUpper)
  lower.quaternion.copy(scratchLocalLower)

  return { solved: true, reachable }
}

/**
 * 把骨骼的世界“上方向”对齐到给定法线（用于脚掌贴地）。
 * 保持骨骼其余朝向不变，按权重混合。
 */
export function alignBoneUp(bone: Object3D, normal: Vector3, weight = 1): void {
  if (weight <= 0) return
  bone.updateWorldMatrix(true, false)
  bone.getWorldQuaternion(scratchBoneWorld)
  scratchUp.set(0, 1, 0).applyQuaternion(scratchBoneWorld)
  if (scratchUp.dot(normal) > 0.9999) return

  scratchAlignDelta.setFromUnitVectors(scratchUp, normal)
  if (weight < 1) scratchAlignDelta.slerp(scratchIdentity, 1 - weight)
  scratchAlignWorld.copy(scratchAlignDelta).multiply(scratchBoneWorld)

  if (bone.parent) {
    bone.parent.getWorldQuaternion(scratchAlignParent)
    scratchAlignLocal.copy(scratchAlignParent).invert().multiply(scratchAlignWorld)
  } else {
    scratchAlignLocal.copy(scratchAlignWorld)
  }
  bone.quaternion.copy(scratchAlignLocal)
}
