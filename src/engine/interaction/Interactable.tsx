import { useEffect, useMemo, useRef } from 'react'
import { MathUtils } from 'three'
import {
  createNodeComponentType,
  registerComponent,
  useGameEvents,
  useGameObject,
  useRegisterNodeComponent,
  type Component,
  type ComponentViewProps,
} from 'react-three-game/viewer'
import { useEngine } from '../EngineProvider'
import { Easing } from '../tween/tween'
import { useInteraction } from './InteractionProvider'

export interface InteractableProperties {
  /** 准星对准时显示的提示文案 */
  prompt: string
  /** 是否参与交互，默认 true */
  enabled: boolean
  /** 交互时派发的 GameEvents 名称，留空不派发 */
  eventName: string
  /** 交互后隐藏并注销（拾取），默认 false */
  hideOnInteract: boolean
  /** 交互后补间到的欧拉角（角度制），null 不旋转 */
  openRotation: [number, number, number] | null
  /** 开门补间时长（秒），默认 0.6 */
  openDuration: number
}

export interface InteractableHandle {
  readonly nodeId: string
}

export const INTERACTABLE_COMPONENT = createNodeComponentType<InteractableHandle>('Interactable')

function InteractableView({ properties, children }: ComponentViewProps<InteractableProperties>) {
  const engine = useEngine()
  const service = useInteraction()
  const gameEvents = useGameEvents()
  const gameObject = useGameObject()
  const runtimeId = gameObject.id

  /** 拾取 / 开门只生效一次，避免重复触发 */
  const activatedRef = useRef(false)
  /** 当前注册返回的注销函数，便于补间完成后主动注销 */
  const unregisterRef = useRef<(() => void) | null>(null)

  const handle = useMemo<InteractableHandle>(() => ({ nodeId: runtimeId }), [runtimeId])
  useRegisterNodeComponent(INTERACTABLE_COMPONENT, handle)

  // 挂载或属性变化时重新注册；不逐帧重建
  useEffect(() => {
    // transform 由场景注册表按需解析，必须在 effect 内读取
    const object = gameObject.transform
    if (!object || !object.visible) return

    activatedRef.current = false
    const { prompt, enabled, eventName, hideOnInteract, openRotation, openDuration } = properties

    const unregister = service.registerTarget({
      id: runtimeId,
      object,
      prompt,
      enabled,
      onInteract: () => {
        if (activatedRef.current) return
        activatedRef.current = true
        // 触发后立即注销，避免补间期间继续显示提示
        unregisterRef.current?.()

        if (eventName) gameEvents.emit(eventName, { sourceNodeId: runtimeId })

        if (hideOnInteract) {
          object.visible = false
          return
        }

        if (openRotation) {
          engine.tweens.tween(
            object.rotation,
            {
              x: MathUtils.degToRad(openRotation[0]),
              y: MathUtils.degToRad(openRotation[1]),
              z: MathUtils.degToRad(openRotation[2]),
            },
            {
              duration: openDuration,
              ease: Easing.cubicOut,
            },
          )
        }
      },
    })
    unregisterRef.current = unregister

    return () => {
      unregister()
      if (unregisterRef.current === unregister) unregisterRef.current = null
    }
  }, [
    service,
    gameObject,
    runtimeId,
    gameEvents,
    engine,
    properties.prompt,
    properties.enabled,
    properties.eventName,
    properties.hideOnInteract,
    properties.openDuration,
    properties.openRotation?.[0],
    properties.openRotation?.[1],
    properties.openRotation?.[2],
  ])

  // 组件本身不渲染 DOM，仅透传 children
  return <>{children}</>
}

/** 可交互目标组件：准星提示、按键触发事件、拾取隐藏与开门补间 */
export const InteractableComponent: Component<InteractableProperties> = {
  name: 'Interactable',
  description: '准星交互目标：提示、按键触发事件、拾取隐藏、开门补间（非物理网格 BVH 拾取）',
  properties: {
    prompt: { type: 'string', default: '交互', description: '准星对准时显示的提示文案' },
    enabled: { type: 'boolean', default: true, description: '是否参与交互' },
    eventName: {
      type: 'string',
      default: '',
      description: '交互时派发的 GameEvents 名称，留空不派发',
    },
    hideOnInteract: { type: 'boolean', default: false, description: '交互后隐藏并注销（拾取）' },
    openRotation: {
      type: 'vector3',
      default: null,
      description: '交互后补间到的欧拉角（角度制），null 不旋转（开门）',
    },
    openDuration: { default: 0.6, step: 0.1, description: '开门补间时长（秒）' },
  },
  View: InteractableView,
}

registerComponent(InteractableComponent)
