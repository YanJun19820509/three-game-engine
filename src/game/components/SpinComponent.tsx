import { useFrame } from '@react-three/fiber'
import {
  registerComponent,
  useGameObject,
  useNode,
  type Component,
  type ComponentViewProps,
} from 'react-three-game/viewer'
import { useEnginePaused } from '../../engine'

export interface SpinProperties {
  /** 角速度（弧度/秒） */
  speed: number
  axis: 'x' | 'y' | 'z'
}

function SpinView({ properties, children }: ComponentViewProps<SpinProperties>) {
  const object = useGameObject()
  const { editMode } = useNode()
  const paused = useEnginePaused()

  useFrame((_, delta) => {
    const transform = object.transform
    if (!transform || editMode || paused) return
    transform.rotation[properties.axis] += properties.speed * delta
  })

  // 必须透传 children，否则会截断后续组件与子节点的渲染
  return <>{children}</>
}

/**
 * 示例扩展组件：注册后即可在场景 JSON 中使用 `{ type: 'Spin' }`，
 * 同时自动获得编辑器检查面板字段。
 */
export const SpinComponent: Component<SpinProperties> = {
  name: 'Spin',
  description: '按固定角速度持续旋转节点',
  properties: {
    speed: { default: 1, step: 0.1, description: '角速度（弧度/秒）' },
    axis: {
      type: 'select',
      default: 'y',
      options: [
        { value: 'x', label: 'X' },
        { value: 'y', label: 'Y' },
        { value: 'z', label: 'Z' },
      ],
    },
  },
  View: SpinView,
}

registerComponent(SpinComponent)
