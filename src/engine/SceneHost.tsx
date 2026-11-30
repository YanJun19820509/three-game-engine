import { PrefabInstance, PrefabRoot } from 'react-three-game/viewer'
import { useStoreSelector } from './core/store'
import { useEngine } from './EngineProvider'

/** 按 engine 当前场景 id 渲染内联预制体或远程预制体。 */
export function SceneHost() {
  const engine = useEngine()
  const sceneId = useStoreSelector(engine.store, (state) => state.sceneId)
  if (!sceneId) return null

  const scene = engine.scenes.get(sceneId)
  if (!scene) return null

  if (scene.url) {
    return <PrefabInstance id={scene.id} url={scene.url} />
  }

  if (scene.prefab) {
    return <PrefabRoot id={scene.id} data={scene.prefab} />
  }

  return null
}
