import { useEffect, useState } from 'react'
import type { InteractionHit } from './interactionService'
import { useInteraction } from './InteractionProvider'

/**
 * HUD 覆盖层：屏幕中心准星，命中可交互目标时在下方显示提示文案。
 * 只在目标离散变化时更新 React 状态，不逐帧重渲染。
 */
export function InteractionPrompt() {
  const service = useInteraction()
  const [prompt, setPrompt] = useState<string | null>(null)

  useEffect(() => {
    const sync = (hit: InteractionHit | null) => {
      setPrompt(hit?.target.prompt ?? null)
    }
    sync(service.hit)
    return service.subscribe(sync)
  }, [service])

  return (
    <div className="interaction-prompt" aria-hidden="true">
      <span className="interaction-crosshair" />
      {prompt ? <span className="interaction-hint">{prompt}</span> : null}
    </div>
  )
}
