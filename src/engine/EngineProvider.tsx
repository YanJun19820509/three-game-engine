import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { GameEventsProvider } from 'react-three-game/viewer'
import { useStoreSelector } from './core/store'
import type { Engine } from './Engine'

const EngineContext = createContext<Engine | null>(null)

export interface EngineProviderProps {
  engine: Engine
  children: ReactNode
}

/** 提供引擎实例，并在挂载时接管输入监听与音频解锁。 */
export function EngineProvider({ engine, children }: EngineProviderProps) {
  useEffect(() => engine.mount(window), [engine])

  return (
    <EngineContext.Provider value={engine}>
      <GameEventsProvider>{children}</GameEventsProvider>
    </EngineContext.Provider>
  )
}

export function useEngine(): Engine {
  const engine = useContext(EngineContext)
  if (!engine) throw new Error('useEngine 必须在 <EngineProvider> 内使用')
  return engine
}

/** 订阅暂停状态；自定义组件应据此跳过自身帧逻辑。 */
export function useEnginePaused(): boolean {
  const engine = useEngine()
  return useStoreSelector(engine.store, (state) => state.paused)
}
