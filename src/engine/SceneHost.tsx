import { useEffect, useSyncExternalStore } from 'react'
import type { Prefab } from 'react-three-game/core'
import { PrefabInstance, PrefabRoot, type PrefabStoreApi } from 'react-three-game/viewer'
import { useStoreSelector } from './core/store'
import { useEngine } from './EngineProvider'

export interface SceneHostProps {
  /**
   * 活动文档：传入时渲染 store 模式，支持运行期增量更新（AI 命令直接改场景）。
   * 不传则保持只读的注册表模式。
   */
  document?: {
    readonly prefabId: string | undefined
    readonly store: PrefabStoreApi
    load(prefab: Prefab): void
  }
}

/** 按 engine 当前场景 id 渲染内联预制体或远程预制体。 */
export function SceneHost({ document }: SceneHostProps = {}) {
  const engine = useEngine()
  const sceneId = useStoreSelector(engine.store, (state) => state.sceneId)
  // 重试时 attempt 自增，换 key 让 PrefabInstance 重新加载
  const sceneAttempt = useSyncExternalStore(
    engine.sceneLoad.subscribe,
    () => engine.sceneLoad.state.attempt,
    () => engine.sceneLoad.state.attempt,
  )

  // 场景卸载（回主菜单）时结束未完成的等待，下次进入从头加载
  useEffect(() => {
    if (!sceneId) return
    return () => engine.sceneLoad.reset()
  }, [engine, sceneId])

  // 切换到另一个内联场景时，把该场景的预制体装进活动文档
  useEffect(() => {
    if (!document || !sceneId) return
    const scene = engine.scenes.get(sceneId)
    if (scene?.prefab && document.prefabId !== scene.id) document.load(scene.prefab)
  }, [document, engine, sceneId])

  if (!sceneId) return null

  const scene = engine.scenes.get(sceneId)
  if (!scene) return null

  if (scene.url) {
    return (
      <PrefabInstance
        key={sceneAttempt}
        id={scene.id}
        url={scene.url}
        onStatus={(status) => engine.sceneLoad.report(status, sceneAttempt)}
      />
    )
  }

  if (document) {
    return <PrefabRoot id={scene.id} store={document.store} />
  }

  if (scene.prefab) {
    return <PrefabRoot id={scene.id} data={scene.prefab} />
  }

  return null
}
