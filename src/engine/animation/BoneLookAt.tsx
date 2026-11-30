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

export interface BoneLookAtProperties {
  /** 骨架所在节点 id；留空表示当前节点 */
  rigNodeId: string
  /** 注视目标节点 id；留空时使用 targetPosition */
  targetNodeId: string
  /** 静态注视目标（世界坐标），targetNodeId 为空时生效 */
  targetPosition: [number, number, number]
  /** 参与注视的骨骼名（如 head、neck），按顺序叠加 */
  bones: string[]
  /** 每根骨骼的权重，缺省为 1 */
  weights: number[]
  /** 全局权重 0-1 */
  weight: number
  /** 相对当前朝向的最大偏转角度（度） */
  maxAngle: number
  /** 骨骼的模型前向轴 */
  forwardAxis: 'z' | '-z' | 'x' | '-x'
}

const IDENTITY = new Quaternion()
const FORWARD_AXES: Record<string, Vector3> = {
  z: new Vector3(0, 0, 1),
  '-z': new Vector3(0, 0, -1),
  x: new Vector3(1, 0, 0),
  '-x': new Vector3(-1, 0, 0),
}

const scratchOrigin = new Vector3()
const scratchDirection = new Vector3()
const scratchForward = new Vector3()
const scratchClamped = new Vector3()
const scratchCurrent = new Quaternion()
const scratchBaseLocal = new Quaternion()
const scratchBaseWorld = new Quaternion()
const scratchParent = new Quaternion()
const scratchParentInverse = new Quaternion()
const scratchDelta = new Quaternion()
const scratchDeltaLocal = new Quaternion()
const scratchPartial = new Quaternion()
const scratchLocal = new Quaternion()

interface LookState {
  lastLocal: Quaternion
  lastDeltaInverse: Quaternion
  applied: boolean
}

function applyLookAt(
  bone: Object3D,
  target: Vector3,
  axis: Vector3,
  maxAngle: number,
  weight: number,
  state: LookState,
): void {
  bone.updateWorldMatrix(true, false)
  bone.getWorldPosition(scratchOrigin)
  scratchDirection.copy(target).sub(scratchOrigin)
  if (scratchDirection.lengthSq() < 1e-8) return
  scratchDirection.normalize()

  // 若上一帧写入的局部旋转仍生效，撤销它，恢复动画/静止基础局部朝向
  scratchCurrent.copy(bone.quaternion)
  const restore = state.applied && scratchCurrent.dot(state.lastLocal) > 0.9995
  if (restore) scratchBaseLocal.copy(state.lastDeltaInverse).multiply(scratchCurrent)
  else scratchBaseLocal.copy(scratchCurrent)

  if (bone.parent) {
    bone.parent.getWorldQuaternion(scratchParent)
    scratchParentInverse.copy(scratchParent).invert()
  } else {
    scratchParent.copy(IDENTITY)
    scratchParentInverse.copy(IDENTITY)
  }
  scratchBaseWorld.copy(scratchParent).multiply(scratchBaseLocal)

  if (weight <= 0) {
    if (restore) bone.quaternion.copy(scratchBaseLocal)
    state.applied = false
    return
  }

  // 限制相对于基础朝向的最大偏转
  scratchForward.copy(axis).applyQuaternion(scratchBaseWorld)
  const dot = Math.min(1, Math.max(-1, scratchForward.dot(scratchDirection)))
  const angle = Math.acos(dot)
  if (angle > maxAngle) {
    scratchPartial.setFromUnitVectors(scratchForward, scratchDirection)
    scratchPartial.slerp(IDENTITY, 1 - maxAngle / angle)
    scratchClamped.copy(scratchForward).applyQuaternion(scratchPartial)
  } else {
    scratchClamped.copy(scratchDirection)
  }

  scratchDelta.setFromUnitVectors(scratchForward, scratchClamped)
  if (weight < 1) scratchDelta.slerp(IDENTITY, 1 - weight)

  // 世界增量转换到父空间，叠加在基础局部朝向上
  scratchDeltaLocal.copy(scratchParentInverse).multiply(scratchDelta).multiply(scratchParent)
  scratchLocal.copy(scratchDeltaLocal).multiply(scratchBaseLocal)
  bone.quaternion.copy(scratchLocal)

  state.lastLocal.copy(scratchLocal)
  state.lastDeltaInverse.copy(scratchDeltaLocal).invert()
  state.applied = true
}

/**
 * 骨骼注视（G-14 Look-at）：
 * - 让 head/neck 等骨骼朝向目标节点或世界坐标
 * - 单帧最大偏转限制，避免头部剧转
 * - 支持多骨骼叠加与逐骨骼权重
 */
function BoneLookAtView({
  properties,
  children,
}: ComponentViewProps<BoneLookAtProperties>) {
  const own = useGameObject()
  const targetObject = useGameObject(properties.targetNodeId || undefined)
  const scene = useThree((state) => state.scene)
  const tracker = useMemo(() => new BoneTracker(properties.bones), [properties.bones])
  const states = useRef(new Map<Object3D, LookState>())
  const targetRef = useRef(new Vector3())

  useFrame(() => {
    const rig: Object3D | null = properties.rigNodeId ? own.transform : scene
    const bones = tracker.resolve(rig, performance.now() / 1000)
    if (!bones) return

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

    const axis = FORWARD_AXES[properties.forwardAxis] ?? FORWARD_AXES.z
    const maxAngle = (Math.max(0, properties.maxAngle) * Math.PI) / 180

    for (let index = 0; index < bones.length; index += 1) {
      const bone = bones[index]
      let state = states.current.get(bone)
      if (!state) {
        state = {
          lastLocal: new Quaternion(),
          lastDeltaInverse: new Quaternion(),
          applied: false,
        }
        states.current.set(bone, state)
      }
      const boneWeight =
        Math.min(1, Math.max(0, properties.weights[index] ?? 1)) *
        Math.min(1, Math.max(0, properties.weight))
      applyLookAt(bone, targetRef.current, axis, maxAngle, boneWeight, state)
    }
  })

  return <>{children}</>
}

/** 骨骼注视组件（G-14）：按骨骼名让头部/颈部看向目标 */
export const BoneLookAtComponent: Component<BoneLookAtProperties> = {
  name: 'BoneLookAt',
  description: '骨骼注视：head/neck 看向目标节点或世界坐标，带最大偏转角与权重',
  properties: {
    rigNodeId: { type: 'string', default: '', description: '骨架节点 id；留空为当前节点' },
    targetNodeId: { type: 'string', default: '', description: '注视目标节点 id' },
    targetPosition: {
      type: 'vector3',
      default: [0, 0, 0],
      description: '静态注视目标（世界坐标）',
    },
    bones: { type: 'string[]', default: ['head'], description: '参与注视的骨骼名' },
    weights: { type: 'number[]', default: [1], description: '每根骨骼的权重' },
    weight: { default: 1, step: 0.05, min: 0, max: 1, description: '全局权重' },
    maxAngle: { default: 60, step: 1, min: 0, max: 180, description: '最大偏转角度（度）' },
    forwardAxis: {
      type: 'select',
      default: 'z',
      options: [
        { value: 'z', label: '+Z' },
        { value: '-z', label: '-Z' },
        { value: 'x', label: '+X' },
        { value: '-x', label: '-X' },
      ],
      description: '骨骼模型前向轴',
    },
  },
  View: BoneLookAtView,
}

registerComponent(BoneLookAtComponent)
