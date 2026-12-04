import { createContext, useContext, type ReactNode } from 'react'
import type { InteractionService } from './interactionService'

const InteractionContext = createContext<InteractionService | null>(null)

export interface InteractionProviderProps {
  /** 由 game.ts 创建并持有的交互服务实例 */
  service: InteractionService
  children?: ReactNode
}

/** 交互服务桥：向组件树提供准星射线交互服务。 */
export function InteractionProvider({ service, children }: InteractionProviderProps) {
  return <InteractionContext.Provider value={service}>{children}</InteractionContext.Provider>
}

/** 获取当前交互服务；缺失时给出明确的接入提示。 */
export function useInteraction(): InteractionService {
  const service = useContext(InteractionContext)
  if (!service) throw new Error('useInteraction 必须在 <InteractionProvider> 内使用')
  return service
}
