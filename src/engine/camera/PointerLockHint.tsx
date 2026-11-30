import { useEffect, useState } from 'react'
import { useEnginePaused } from '../EngineProvider'

/**
 * 鼠标视角锁定提示（G-04）：
 * 未锁定指针、未暂停且为鼠标设备时显示，锁定后自动隐藏。
 */
export function PointerLockHint() {
  const paused = useEnginePaused()
  const [locked, setLocked] = useState(() => document.pointerLockElement !== null)
  const [enabled, setEnabled] = useState(false)

  useEffect(() => {
    const onLockChange = () => setLocked(document.pointerLockElement !== null)
    onLockChange()
    document.addEventListener('pointerlockchange', onLockChange)
    setEnabled(
      navigator.maxTouchPoints === 0 && !window.matchMedia('(pointer: coarse)').matches,
    )
    return () => document.removeEventListener('pointerlockchange', onLockChange)
  }, [])

  if (!enabled || locked || paused) return null

  return (
    <div className="pointer-hint">
      点击画面锁定鼠标视角 · <kbd>V</kbd> 切换第一/第三人称
    </div>
  )
}
