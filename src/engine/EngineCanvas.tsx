import { useFrame } from '@react-three/fiber'
import { GameCanvas, type GameCanvasProps } from 'react-three-game/viewer'
import type { ReactNode } from 'react'
import { useEngine } from './EngineProvider'

export interface EngineCanvasProps extends Omit<GameCanvasProps, 'children'> {
  children?: ReactNode
}

/** 基于 react-three-game GameCanvas 的渲染根，自动驱动引擎帧循环。 */
export function EngineCanvas({ children, ...props }: EngineCanvasProps) {
  return (
    <GameCanvas {...props}>
      <EngineRuntime>{children}</EngineRuntime>
    </GameCanvas>
  )
}

function EngineRuntime({ children }: { children?: ReactNode }) {
  const engine = useEngine()
  useFrame((frame, delta) => engine.update(delta, frame))
  return <>{children}</>
}
