import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import {
  registerComponent,
  useGameObject,
  type Component,
  type ComponentViewProps,
} from 'react-three-game/viewer'
import { getPhysicsMaterial, toCombineMode } from './materials'
import { usePhysics } from './PhysicsProvider'

export interface PhysicsMaterialProperties {
  /** 已注册的物理材质 id；为空时使用 CrashcatPhysics 自身参数 */
  materialId: string
}

/**
 * 物理材质组件（G-05）：把命名材质的摩擦/弹性/组合模式应用到节点刚体。
 * 刚体由 CrashcatPhysics 创建，组件在刚体就绪后写入一次。
 */
function PhysicsMaterialView({
  properties,
  children,
}: ComponentViewProps<PhysicsMaterialProperties>) {
  const { api } = usePhysics()
  const gameObject = useGameObject()
  const appliedRef = useRef<{ bodyId: number; signature: string } | null>(null)

  useFrame(() => {
    if (!api || !properties.materialId) return
    const material = getPhysicsMaterial(properties.materialId)
    if (!material) return
    const body = api.getBody(gameObject.id)
    if (!body) return

    const signature = [
      properties.materialId,
      material.friction,
      material.restitution,
      material.frictionCombineMode ?? 'average',
      material.restitutionCombineMode ?? 'average',
    ].join('|')
    const applied = appliedRef.current
    if (applied && applied.bodyId === body.id && applied.signature === signature) return

    body.friction = material.friction
    body.restitution = material.restitution
    body.frictionCombineMode = toCombineMode(material.frictionCombineMode)
    body.restitutionCombineMode = toCombineMode(material.restitutionCombineMode)
    appliedRef.current = { bodyId: body.id, signature }
  })

  return <>{children}</>
}

/** 命名物理材质组件，需先在 game 入口 registerPhysicsMaterial */
export const PhysicsMaterialComponent: Component<PhysicsMaterialProperties> = {
  name: 'PhysicsMaterial',
  description: '把注册表里的物理材质（摩擦/弹性/组合模式）应用到节点刚体',
  properties: {
    materialId: { type: 'string', default: '', description: '已注册的物理材质 id' },
  },
  View: PhysicsMaterialView,
}

registerComponent(PhysicsMaterialComponent)
