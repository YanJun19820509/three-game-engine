import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { Bone, BoxGeometry, Group, Mesh, SphereGeometry, type BufferGeometry, type Material } from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { registerComponent, type Component, type ComponentViewProps } from 'react-three-game/viewer'
import { useEngine } from '../../engine'

export interface BoneDemoProperties {
  /** 身体颜色 */
  color: string
  /** 骨盆摆动幅度（弧度） */
  sway: number
  /** 摆动速度 */
  speed: number
  /** 模型整体缩放，用于验证挂点缩放补偿 */
  modelScale: number
}

interface BoneDemoModel {
  root: Group
  pelvis: Bone
  dispose(): void
}

/** 程序化人形骨骼链：pelvis/head/shoulder/elbow/hand/hip/knee/foot，用于演示挂点、注视与 IK */
function createModel(color: string, modelScale: number): BoneDemoModel {
  const material = new MeshBasicNodeMaterial({ color, toneMapped: false })
  const markerMaterial = new MeshBasicNodeMaterial({ color: '#facc15', toneMapped: false })
  const geometries: BufferGeometry[] = []
  const materials: Material[] = [material, markerMaterial]

  const addBox = (
    parent: Bone,
    size: [number, number, number],
    position: [number, number, number],
    useMarker = false,
  ): Mesh => {
    const geometry = new BoxGeometry(size[0], size[1], size[2])
    geometries.push(geometry)
    const mesh = new Mesh(geometry, useMarker ? markerMaterial : material)
    mesh.position.set(position[0], position[1], position[2])
    parent.add(mesh)
    return mesh
  }

  const addSphere = (
    parent: Bone,
    radius: number,
    position: [number, number, number],
    useMarker = false,
  ): Mesh => {
    const geometry = new SphereGeometry(radius, 16, 12)
    geometries.push(geometry)
    const mesh = new Mesh(geometry, useMarker ? markerMaterial : material)
    mesh.position.set(position[0], position[1], position[2])
    parent.add(mesh)
    return mesh
  }

  const addSegment = (parent: Bone, length: number, thickness: number): void => {
    addBox(parent, [thickness, length, thickness], [0, -length / 2, 0])
  }

  // 躯干与头（head 用于 LookAt，鼻尖标记朝向）
  const pelvis = new Bone()
  pelvis.name = 'pelvis'
  pelvis.position.set(0, 1, 0)
  addBox(pelvis, [0.5, 0.7, 0.28], [0, 0.35, 0])

  const head = new Bone()
  head.name = 'head'
  head.position.set(0, 0.85, 0)
  addBox(head, [0.28, 0.28, 0.28], [0, 0.14, 0])
  addSphere(head, 0.055, [0, 0.12, 0.17], true)
  pelvis.add(head)

  // 左右手臂
  for (const side of [-1, 1] as const) {
    const tag = side > 0 ? 'L' : 'R'
    const shoulder = new Bone()
    shoulder.name = `shoulder${tag}`
    shoulder.position.set(side * 0.33, 0.6, 0)
    addSegment(shoulder, 0.5, 0.12)

    const elbow = new Bone()
    elbow.name = `elbow${tag}`
    elbow.position.set(0, -0.5, 0)
    addSegment(elbow, 0.45, 0.1)

    const hand = new Bone()
    hand.name = `hand${tag}`
    hand.position.set(0, -0.45, 0)
    addBox(hand, [0.13, 0.14, 0.13], [0, -0.05, 0])

    shoulder.add(elbow)
    elbow.add(hand)
    pelvis.add(shoulder)
  }

  // 左右腿
  for (const side of [-1, 1] as const) {
    const tag = side > 0 ? 'L' : 'R'
    const hip = new Bone()
    hip.name = `hip${tag}`
    hip.position.set(side * 0.16, 0, 0)
    addSegment(hip, 0.5, 0.15)

    const knee = new Bone()
    knee.name = `knee${tag}`
    knee.position.set(0, -0.5, 0)
    addSegment(knee, 0.5, 0.13)

    const foot = new Bone()
    foot.name = `foot${tag}`
    foot.position.set(0, -0.5, 0)
    addBox(foot, [0.16, 0.08, 0.26], [0, -0.02, 0.06])

    hip.add(knee)
    knee.add(foot)
    pelvis.add(hip)
  }

  const root = new Group()
  root.scale.setScalar(modelScale)
  root.add(pelvis)

  return {
    root,
    pelvis,
    dispose() {
      for (const item of materials) item.dispose()
      for (const geometry of geometries) geometry.dispose()
    },
  }
}

function BoneDemoView({ properties, children }: ComponentViewProps<BoneDemoProperties>) {
  const engine = useEngine()
  const model = useMemo(
    () => createModel(properties.color, properties.modelScale),
    [properties.color, properties.modelScale],
  )

  useFrame(() => {
    model.pelvis.rotation.y = Math.sin(engine.time.elapsed * properties.speed) * properties.sway
  })

  useEffect(() => () => model.dispose(), [model])

  return (
    <>
      <primitive object={model.root} />
      {children}
    </>
  )
}

/** 示例：程序化人形骨骼链，供挂点、Look-at、两骨 IK 与脚部 IK 演示 */
export const BoneDemoComponent: Component<BoneDemoProperties> = {
  name: 'BoneDemo',
  description:
    '程序化人形骨骼链（head/shoulder/elbow/hand/hip/knee/foot），用于演示骨骼挂点与 IK',
  properties: {
    color: { type: 'string', default: '#f472b6', description: '身体颜色' },
    sway: { default: 0.15, step: 0.01, min: 0, description: '骨盆摆动幅度（弧度）' },
    speed: { default: 0.8, step: 0.1, min: 0, description: '摆动速度' },
    modelScale: { default: 0.9, step: 0.05, min: 0.05, description: '模型整体缩放' },
  },
  View: BoneDemoView,
}

registerComponent(BoneDemoComponent)
