import type { Prefab } from 'react-three-game/core'

export interface SceneDefinition {
  /** 场景唯一标识，供 engine.setScene(id) 使用 */
  id: string
  name?: string
  /** 内联预制体（代码中定义） */
  prefab?: Prefab
  /** 远程预制体 JSON 路径（经 PrefabInstance 流式加载） */
  url?: string
}

export interface SceneRegistry {
  register(definition: SceneDefinition): () => void
  unregister(id: string): void
  get(id: string): SceneDefinition | undefined
  list(): readonly SceneDefinition[]
}

export function createSceneRegistry(): SceneRegistry {
  const scenes = new Map<string, SceneDefinition>()

  const registry: SceneRegistry = {
    register(definition) {
      if (!definition.prefab && !definition.url) {
        throw new Error(`场景 ${definition.id} 必须提供 prefab 或 url`)
      }
      scenes.set(definition.id, definition)
      return () => registry.unregister(definition.id)
    },
    unregister(id) {
      scenes.delete(id)
    },
    get(id) {
      return scenes.get(id)
    },
    list() {
      return [...scenes.values()]
    },
  }

  return registry
}
