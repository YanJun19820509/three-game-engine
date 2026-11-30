import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useEngine } from '../EngineProvider'

export interface TouchJoystickProps {
  /** 水平动作 [负向, 正向]，默认 ['moveLeft', 'moveRight'] */
  horizontal?: [string, string]
  /** 垂直动作 [负向, 正向]，默认 ['moveBackward', 'moveForward'] */
  vertical?: [string, string]
  /** 跳跃动作；传 null 隐藏跳跃键，默认 'jump' */
  jumpAction?: string | null
}

/** 触屏死区 */
const DEADZONE = 0.15
/** 摇杆半径（px），与 CSS 尺寸保持一致 */
const STICK_RADIUS = 56

function normalizeAxis(value: number): number {
  const magnitude = Math.abs(value)
  if (magnitude <= DEADZONE) return 0
  return Math.sign(value) * Math.min(1, (magnitude - DEADZONE) / (1 - DEADZONE))
}

/**
 * 触屏虚拟摇杆（G-02）：仅在触摸设备渲染，
 * 通过 `input.setVirtualAction` 写入模拟量，与手柄/键盘共用同一套动作。
 */
export function TouchJoystick({
  horizontal = ['moveLeft', 'moveRight'],
  vertical = ['moveBackward', 'moveForward'],
  jumpAction = 'jump',
}: TouchJoystickProps) {
  const engine = useEngine()
  const [enabled, setEnabled] = useState(false)
  const baseRef = useRef<HTMLDivElement>(null)
  const knobRef = useRef<HTMLDivElement>(null)
  const pointerIdRef = useRef<number | null>(null)

  const [negativeX, positiveX] = horizontal
  const [negativeY, positiveY] = vertical

  useEffect(() => {
    setEnabled(
      typeof window !== 'undefined' &&
        (navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches),
    )
  }, [])

  useEffect(() => {
    const input = engine.input
    return () => {
      input.setVirtualAction(negativeX, 0)
      input.setVirtualAction(positiveX, 0)
      input.setVirtualAction(negativeY, 0)
      input.setVirtualAction(positiveY, 0)
      if (jumpAction) input.setVirtualAction(jumpAction, 0)
    }
  }, [engine, negativeX, positiveX, negativeY, positiveY, jumpAction])

  const applyStick = (dx: number, dy: number, max: number) => {
    const input = engine.input
    const x = normalizeAxis(dx / max)
    const y = normalizeAxis(dy / max)
    input.setVirtualAction(positiveX, Math.max(0, x))
    input.setVirtualAction(negativeX, Math.max(0, -x))
    // 屏幕上方为前进
    input.setVirtualAction(positiveY, Math.max(0, -y))
    input.setVirtualAction(negativeY, Math.max(0, y))
  }

  const updateStick = (clientX: number, clientY: number) => {
    const base = baseRef.current
    if (!base) return
    const rect = base.getBoundingClientRect()
    const max = rect.width / 2
    let dx = clientX - (rect.left + max)
    let dy = clientY - (rect.top + max)
    const distance = Math.hypot(dx, dy)
    if (distance > max) {
      dx = (dx / distance) * max
      dy = (dy / distance) * max
    }
    if (knobRef.current) {
      knobRef.current.style.transform = `translate(${dx}px, ${dy}px)`
    }
    applyStick(dx, dy, max)
  }

  const releaseStick = () => {
    pointerIdRef.current = null
    if (knobRef.current) knobRef.current.style.transform = 'translate(0px, 0px)'
    applyStick(0, 0, 1)
  }

  const onStickDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointerIdRef.current = event.pointerId
    event.currentTarget.setPointerCapture(event.pointerId)
    updateStick(event.clientX, event.clientY)
  }

  const onStickMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== event.pointerId) return
    updateStick(event.clientX, event.clientY)
  }

  const onStickUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== event.pointerId) return
    releaseStick()
  }

  if (!enabled) return null

  return (
    <div className="touch-controls">
      <div
        className="touch-stick"
        ref={baseRef}
        style={{ width: STICK_RADIUS * 2, height: STICK_RADIUS * 2 }}
        onPointerDown={onStickDown}
        onPointerMove={onStickMove}
        onPointerUp={onStickUp}
        onPointerCancel={onStickUp}
      >
        <div
          className="touch-stick-knob"
          ref={knobRef}
          style={{ width: STICK_RADIUS, height: STICK_RADIUS }}
        />
      </div>
      {jumpAction ? (
        <button
          type="button"
          className="touch-button"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId)
            engine.input.setVirtualAction(jumpAction, 1)
          }}
          onPointerUp={() => engine.input.setVirtualAction(jumpAction, 0)}
          onPointerCancel={() => engine.input.setVirtualAction(jumpAction, 0)}
        >
          跳
        </button>
      ) : null}
    </div>
  )
}
