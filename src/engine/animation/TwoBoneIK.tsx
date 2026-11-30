import { useFrame, useThree } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import { Quaternion, Vector3, type Object3D } from 'three'
import {
  registerComponent,
  useGameObject,
  type Component,
  type ComponentViewProps,
} from 'react-three-game/viewer'
import { BoneTracker } from './bones'
import { solveTwoBoneIK } from './ik'

export interface TwoBoneIKProperties {
  /** 骨架所在节点 id；留空表示当前节点 */
  rigNodeId: string
  /** IK 目标节点 id；留空时使用 targetPosition */
  targetNodeId: string
  /** 静态 IK 目标（世界坐标） */
  targetPosition: [number, number, number]
  /** 上段骨骼名（大腿/上臂） */
  upperBone: string
  /** 下段骨骼名（小腿/前臂） */
  lowerBone: string
  /** 末端骨骼名（脚/手） */
  endBone: string
  /** 弯曲极向量（骨架局部空间），决定膝盖/肘部朝向 */
  pole: [number, number, number]
  /** 求解权重 0-1 */
  weight: number
}

const scratchTarget = new Vector3()
const scratchPole = new Vector3()
const scratchRigQuat = new Quaternion()

/**
 * 两骨 IK 组件（G-14）：手部/武器瞄准、脚部等通用末端到达。
 * 由 `solveTwoBoneIK` 驱动，对上段/下段骨骼做世界空间旋转。
 */
function TwoBoneIKView({ properties, children }: ComponentViewProps<TwoBoneIKProperties>) {
  const rigObject = useGameObject(properties.rigNodeId || undefined)
  const targetObject = useGameObject(properties.targetNodeId || undefined)
  const scene = useThree((state) => state.scene)
  const tracker = useMemo(
    () => new BoneTracker([properties.upperBone, properties.lowerBone, properties.endBone]),
    [properties.upperBone, properties.lowerBone, properties.endBone],
  )
  const targetRef = useRef(new Vector3())

  useFrame(() => {
    if (properties.weight <= 0) return

    const rig: Object3D | null = properties.rigNodeId ? rigObject.transform : scene
    const bones = tracker.resolve(rig, performance.now() / 1000)
    if (!bones || !rig) return

    if (properties.targetNodeId) {
      const targetTransform = targetObject.transform
      if (!targetTransform) return
      targetTransform.updateWorldMatrix(true, false)
      targetTransform.getWorldPosition(targetRef.current)
    } else {
      targetRef.current.set(
        properties.targetPosition[0],
        properties.targetPosition[1],
        properties.targetPosition[2],
      )
    }

    rig.getWorldQuaternion(scratchRigQuat)
    scratchPole.set(properties.pole[0], properties.pole[1], properties.pole[2])
    if (scratchPole.lengthSq() < 1e-8) scratchPole.set(0, 0, 1)
    scratchPole.applyQuaternion(scratchRigQuat).normalize()

    solveTwoBoneIK(
      bones[0],
      bones[1],
      bones[2],
      scratchTarget.copy(targetRef.current),
      scratchPole,
      Math.min(1, Math.max(0, properties.weight)),
    )
  })

  return <>{children}</>
}

/** 两骨 IK 组件：手/脚等末端到达目标 */
export const TwoBoneIKComponent: Component<TwoBoneIKProperties> = {
  name: 'TwoBoneIK',
  description: '两骨 IK：把手/脚等末端骨骼拉到目标节点或世界坐标，通过 pole 控制弯曲方向',
  properties: {
    rigNodeId: { type: 'string', default: '', description: '骨架节点 id；留空为当前节点' },
    targetNodeId: { type: 'string', default: '', description: 'IK 目标节点 id' },
    targetPosition: { type: 'vector3', default: [0, 0, 0], description: '静态目标（世界坐标）' },
    upperBone: { type: 'string', default: '', description: '上段骨骼名' },
    lowerBone: { type: 'string', default: '', description: '下段骨骼名' },
    endBone: { type: 'string', default: '', description: '末端骨骼名' },
    pole: { type: 'vector3', default: [0, 0, 1], description: '弯曲极向量（骨架局部空间）' },
    weight: { default: 1, step: 0.05, min: 0, max: 1, description: '求解权重' },
  },
  View: TwoBoneIKView,
}

registerComponent(TwoBoneIKComponent)
