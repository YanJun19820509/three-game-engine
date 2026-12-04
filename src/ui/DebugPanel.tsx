import { useEffect, useState } from 'react'
import type { Engine } from '../engine/Engine'
import { useStoreSelector } from '../engine/core/store'

/** 面板刷新间隔：4Hz 足够看趋势，又不会让调试 UI 自己拖慢帧率 */
const REFRESH_MS = 250
/** 系统耗时只展示最慢的几个，避免长列表挤压画面 */
const MAX_SYSTEMS = 5

interface DebugSnapshot {
  fps: number
  frameMs: number
  entityCount: number
  bodyCount: number
  drawCalls: number
  systemMs: Array<[string, number]>
}

function readSnapshot(engine: Engine): DebugSnapshot {
  return {
    fps: engine.metrics.fps,
    frameMs: engine.metrics.frameMs,
    entityCount: engine.pool.activeCount,
    bodyCount: engine.metrics.bodyCount,
    drawCalls: engine.metrics.drawCalls,
    systemMs: Object.entries(engine.metrics.systemMs)
      .sort((left, right) => right[1] - left[1])
      .slice(0, MAX_SYSTEMS),
  }
}

/**
 * 调试面板（#12）：`?debug=1` 时由 App 挂载。
 * 指标按固定间隔读快照，时间缩放直接写引擎，保证调整立即对游戏生效。
 */
export function DebugPanel({ engine }: { engine: Engine }) {
  const [snapshot, setSnapshot] = useState(() => readSnapshot(engine))
  const timeScale = useStoreSelector(engine.store, (state) => state.timeScale)

  useEffect(() => {
    if (typeof setInterval === 'undefined') return
    const timer = setInterval(() => setSnapshot(readSnapshot(engine)), REFRESH_MS)
    return () => clearInterval(timer)
  }, [engine])

  return (
    <aside className="debug-panel" aria-label="调试面板">
      <div className="debug-row">
        <span>FPS</span>
        <strong>{Math.round(snapshot.fps)}</strong>
      </div>
      <div className="debug-row">
        <span>帧耗时</span>
        <strong>{snapshot.frameMs.toFixed(1)} ms</strong>
      </div>
      <div className="debug-row">
        <span>实体 / 物理体 / Draw</span>
        <strong>
          {snapshot.entityCount} / {snapshot.bodyCount} / {snapshot.drawCalls}
        </strong>
      </div>
      <label className="debug-timescale">
        时间缩放 {timeScale.toFixed(1)}
        <input
          type="range"
          min={0}
          max={2}
          step={0.1}
          value={timeScale}
          onChange={(event) => engine.setTimeScale(Number(event.target.value))}
        />
      </label>
      {snapshot.systemMs.length > 0 ? (
        <ul className="debug-systems">
          {snapshot.systemMs.map(([name, ms]) => (
            <li key={name}>
              <span>{name}</span>
              <span>{ms.toFixed(2)} ms</span>
            </li>
          ))}
        </ul>
      ) : null}
    </aside>
  )
}
