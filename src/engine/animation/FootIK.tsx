import { useFrame, useThree } from '@react-three/fiber'
import { useMemo } from 'react'
import { Quaternion, Vector3, type Object3D } from 'three'
import {
  registerComponent,
  useGameObject,
  type Component,
  type ComponentViewProps,
} from 'react-three-game/viewer'
import { CHARACTER_CONTROLLER_COMPONENT } from '../character/CharacterController'
import { usePhysicsQueries } from '../physics/PhysicsProvider'
import { BoneTracker } from './bones'
import { alignBoneUp, solveTwoBoneIK } from './ik'

export interface FootIKProperties {
  /** 骨架所在节点 id；留空表示当前节点 */
  rigNodeId: string
  leftHipBone: string
  leftKneeBone: string
  leftFootBone: string
  rightHipBone: string
  rightKneeBone: string
  rightFootBone: string
  /** 膝盖朝向（骨架局部空间） */
  pole: [number, number, number]
  /** 脚底相对地面的余量（米） */
  footOffset: number
  /** 单脚最大上下调整距离（米） */
  maxAdjust: number
  /** 权重 0-1 */
  weight: number
  /** 是否把脚掌上方向对齐地面法线 */
  alignFoot: boolean
}

const GROUND_RADIUS = 0.04

const scratchFoot = new Vector3()
const scratchTarget = new Vector3()
const scratchPole = new Vector3()
const scratchRigQuat = new Quaternion()
const scratchNormal = new Vector3()

/**
 * 脚部贴地 IK（G-14）：
 * - 逐脚向下地面检测，把脚底目标抬/降到地面高度
 * - 通过两骨 IK 调整大腿/小腿，膝盖朝向由 pole 控制
 * - 无物理查询或地面超出 maxAdjust 时保持动画姿态
 */
function FootIKView({ properties, children }: ComponentViewProps<FootIKProperties>) {
  const rigObject = useGameObject(properties.rigNodeId || undefined)
  const scene = useThree((state) => state.scene)
  const queries = usePhysicsQueries()
  const tracker = useMemo(
    () =>
      new BoneTracker([
        properties.leftHipBone,
        properties.leftKneeBone,
        properties.leftFootBone,
        properties.rightHipBone,
        properties.rightKneeBone,
        properties.rightFootBone,
      ]),
    [
      properties.leftHipBone,
      properties.leftKneeBone,
      properties.leftFootBone,
      properties.rightHipBone,
      properties.rightKneeBone,
      properties.rightFootBone,
    ],
  )

  useFrame(() => {
    if (!queries || properties.weight <= 0) return

    const rig: Object3D | null = properties.rigNodeId ? rigObject.transform : scene
    const bones = tracker.resolve(rig, performance.now() / 1000)
    if (!bones || !rig) return

    const bodyId = rigObject.getComponent(CHARACTER_CONTROLLER_COMPONENT)?.bodyId ?? null
    const excludeBodyIds = bodyId !== null ? [bodyId] : undefined

    rig.getWorldQuaternion(scratchRigQuat)
    scratchPole.set(properties.pole[0], properties.pole[1], properties.pole[2])
    if (scratchPole.lengthSq() < 1e-8) scratchPole.set(0, 0, 1)
    scratchPole.applyQuaternion(scratchRigQuat).normalize()

    const weight = Math.min(1, Math.max(0, properties.weight))
    const maxAdjust = Math.max(0, properties.maxAdjust)

    const solveLeg = (upper: Object3D, lower: Object3D, foot: Object3D): void => {
      foot.updateWorldMatrix(true, false)
      foot.getWorldPosition(scratchFoot)

      const startY = scratchFoot.y + maxAdjust
      const hit = queries.groundCheck([scratchFoot.x, startY, scratchFoot.z], {
        maxDistance: maxAdjust * 2 + 0.15,
        radius: GROUND_RADIUS,
        maxSlopeAngle: 65,
        includeSensors: false,
        excludeBodyIds,
      })
      if (!hit) return

      const targetY = hit.point[1] + properties.footOffset
      if (Math.abs(targetY - scratchFoot.y) > maxAdjust) return

      scratchTarget.set(scratchFoot.x, targetY, scratchFoot.z)
      const solved = solveTwoBoneIK(upper, lower, foot, scratchTarget, scratchPole, weight)
      if (solved.solved && properties.alignFoot) {
        scratchNormal.set(hit.normal[0], hit.normal[1], hit.normal[2])
        if (scratchNormal.lengthSq() > 1e-8) alignBoneUp(foot, scratchNormal.normalize(), weight)
      }
    }

    solveLeg(bones[0], bones[1], bones[2])
    solveLeg(bones[3], bones[4], bones[5])
  })

  return <>{children}</>
}

/** 脚部贴地 IK 组件（G-14）：基于地面检测的两腿贴地 */
export const FootIKComponent: Component<FootIKProperties> = {
  name: 'FootIK',
  description: '脚部贴地：逐脚地面检测 + 两骨 IK，支持脚掌法线对齐',
  properties: {
    rigNodeId: { type: 'string', default: '', description: '骨架节点 id；留空为当前节点' },
    leftHipBone: { type: 'string', default: '', description: '左大腿骨骼名' },
    leftKneeBone: { type: 'string', default: '', description: '左小腿骨骼名' },
    leftFootBone: { type: 'string', default: '', description: '左脚骨骼名' },
    rightHipBone: { type: 'string', default: '', description: '右大腿骨骼名' },
    rightKneeBone: { type: 'string', default: '', description: '右小腿骨骼名' },
    rightFootBone: { type: 'string', default: '', description: '右脚骨骼名' },
    pole: { type: 'vector3', default: [0, 0, 1], description: '膝盖朝向（骨架局部空间）' },
    footOffset: { default: 0.03, step: 0.01, min: -0.5, description: '脚底离地余量（米）' },
    maxAdjust: { default: 0.5, step: 0.05, min: 0, description: '单脚最大调整距离（米）' },
    weight: { default: 1, step: 0.05, min: 0, max: 1, description: 'IK 权重' },
    alignFoot: { type: 'boolean', default: false, description: '脚掌上方向对齐地面法线' },
  },
  View: FootIKView,
}

registerComponent(FootIKComponent)
