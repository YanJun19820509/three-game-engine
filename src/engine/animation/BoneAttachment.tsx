import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  Euler,
  Matrix4,
  Quaternion,
  Vector3,
  type Object3D,
} from 'three'
import {
  createNodeComponentType,
  registerComponent,
  useGameObject,
  useRegisterNodeComponent,
  type Component,
  type ComponentViewProps,
} from 'react-three-game/viewer'
import { BoneTracker } from './bones'

export interface BoneAttachmentProperties {
  /** 目标骨骼名称（大小写不敏感） */
  boneName: string
  /** 目标节点 id；留空时在整个场景中查找骨骼 */
  targetNodeId: string
  /** 相对骨骼的偏移（米） */
  offset: [number, number, number]
  /** 相对骨骼的旋转（弧度） */
  rotation: [number, number, number]
  /** 挂点本地缩放 */
  scale: number
  /** 抵消骨骼世界缩放，使挂点内容保持世界尺寸 */
  compensateScale: boolean
}

/** 骨骼挂点句柄：供武器、特效等逻辑读取挂点位置 */
export interface BoneAttachmentHandle {
  readonly nodeId: string
  /** 已绑定的骨骼；未找到时为 null */
  readonly bone: Object3D | null
  readonly attached: boolean
  /** 写入挂点当前世界坐标；未就绪返回 false */
  getWorldPosition(out: Vector3): boolean
}

export const BONE_ATTACHMENT_COMPONENT =
  createNodeComponentType<BoneAttachmentHandle>('BoneAttachment')

const scratchBonePosition = new Vector3()
const scratchBoneQuaternion = new Quaternion()
const scratchBoneScale = new Vector3()
const scratchOffset = new Vector3()
const scratchScale = new Vector3()
const scratchRotation = new Quaternion()
const scratchEuler = new Euler()
const scratchMatrix = new Matrix4()
const scratchParentInverse = new Matrix4()

/**
 * 骨骼挂点（G-14）：
 * - 把当前节点挂到目标节点的指定骨骼上（武器、手持道具、特效锚点）
 * - 支持偏移/旋转/缩放，并可抵消骨骼与模型的继承缩放
 * - 模型异步加载时会持续重试查找骨骼
 *
 * 注意：本组件驱动节点自身变换，节点上的 Transform 位置会被每帧覆盖。
 */
function BoneAttachmentView({
  properties,
  children,
}: ComponentViewProps<BoneAttachmentProperties>) {
  const gameObject = useGameObject()
  const target = useGameObject(properties.targetNodeId || undefined)
  const scene = useThree((state) => state.scene)
  const tracker = useMemo(() => new BoneTracker([properties.boneName]), [properties.boneName])
  const boneRef = useRef<Object3D | null>(null)

  useFrame(() => {
    const group = gameObject.transform
    if (!group) return

    const root: Object3D | null = properties.targetNodeId ? target.transform : scene
    const resolved = tracker.resolve(root, performance.now() / 1000)
    const bone = resolved?.[0] ?? null
    boneRef.current = bone
    if (!bone) return

    // 骨骼世界变换（先更新祖先链，减小动画与挂点之间的延迟）
    bone.updateWorldMatrix(true, false)
    bone.matrixWorld.decompose(scratchBonePosition, scratchBoneQuaternion, scratchBoneScale)

    scratchOffset.set(properties.offset[0], properties.offset[1], properties.offset[2])
    if (properties.compensateScale) {
      const sx = Math.abs(scratchBoneScale.x) > 1e-6 ? scratchBoneScale.x : 1
      const sy = Math.abs(scratchBoneScale.y) > 1e-6 ? scratchBoneScale.y : 1
      const sz = Math.abs(scratchBoneScale.z) > 1e-6 ? scratchBoneScale.z : 1
      scratchOffset.set(scratchOffset.x / sx, scratchOffset.y / sy, scratchOffset.z / sz)
      scratchScale.set(properties.scale / sx, properties.scale / sy, properties.scale / sz)
    } else {
      scratchScale.setScalar(properties.scale)
    }
    scratchOffset.applyQuaternion(scratchBoneQuaternion)

    scratchEuler.set(properties.rotation[0], properties.rotation[1], properties.rotation[2])
    scratchRotation.setFromEuler(scratchEuler).premultiply(scratchBoneQuaternion)

    // 目标世界矩阵 -> 节点父空间
    scratchMatrix.compose(
      scratchOffset.add(scratchBonePosition),
      scratchRotation,
      scratchScale,
    )
    if (group.parent) {
      group.parent.updateWorldMatrix(true, false)
      scratchParentInverse.copy(group.parent.matrixWorld).invert()
      scratchMatrix.premultiply(scratchParentInverse)
    }
    scratchMatrix.decompose(group.position, group.quaternion, group.scale)
  })

  useEffect(() => {
    boneRef.current = null
  }, [tracker])

  const handle = useMemo<BoneAttachmentHandle>(
    () => ({
      nodeId: gameObject.id,
      get bone() {
        return boneRef.current
      },
      get attached() {
        return boneRef.current !== null
      },
      getWorldPosition(out) {
        const group = gameObject.transform
        if (!group || !boneRef.current) return false
        group.updateWorldMatrix(true, false)
        group.getWorldPosition(out)
        return true
      },
    }),
    [gameObject],
  )
  useRegisterNodeComponent(BONE_ATTACHMENT_COMPONENT, handle)

  return <>{children}</>
}

/** 骨骼挂点组件（G-14）：按名称把节点绑定到骨骼并跟随其变换 */
export const BoneAttachmentComponent: Component<BoneAttachmentProperties> = {
  name: 'BoneAttachment',
  description: '把节点绑定到目标骨骼：偏移/旋转/缩放、骨骼缩放补偿、异步加载重试',
  properties: {
    boneName: { type: 'string', default: '', description: '目标骨骼名称（大小写不敏感）' },
    targetNodeId: { type: 'string', default: '', description: '目标节点 id；留空则在场景中查找' },
    offset: { type: 'vector3', default: [0, 0, 0], description: '相对骨骼的偏移（米）' },
    rotation: { type: 'vector3', default: [0, 0, 0], description: '相对骨骼的旋转（弧度）' },
    scale: { default: 1, step: 0.1, min: 0.001, description: '挂点本地缩放' },
    compensateScale: {
      type: 'boolean',
      default: true,
      description: '抵消骨骼/模型缩放，保持挂点世界尺寸',
    },
  },
  View: BoneAttachmentView,
}

registerComponent(BoneAttachmentComponent)
