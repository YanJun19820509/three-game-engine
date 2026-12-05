import { mainScene } from '../game/scenes/mainScene'
import { createAiDocument } from './document'

/**
 * 应用级活动文档：启动时载入示例场景，并尝试恢复上一次 AI 编辑结果。
 * 玩家节点受保护，AI 不能删除或改结构。
 */
export const aiDocument = createAiDocument({
  prefab: mainScene,
  protectedIds: ['player'],
})

aiDocument.restore()
