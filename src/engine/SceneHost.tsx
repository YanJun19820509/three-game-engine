import { useEffect, useSyncExternalStore } from 'react'
import { PrefabInstance, PrefabRoot } from 'react-three-game/viewer'
import { useStoreSelector } from './core/store'
import { useEngine } from './EngineProvider'

/** 按 engine 当前场景 id 渲染内联预制体或远程预制体。 */
export function SceneHost() {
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

  if (scene.prefab) {
    return <PrefabRoot id={scene.id} data={scene.prefab} />
  }

  return null
}
