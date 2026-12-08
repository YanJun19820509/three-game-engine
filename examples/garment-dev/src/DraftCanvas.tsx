import { useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  RULER_SIZE,
  annotationLength,
  nearestOutlineHit,
  outlineControls,
  outlineVertices,
  panViewport,
  pointInPolygon,
  rulerMarks,
  sampleOutline,
  screenGrid,
  screenToWorld,
  seamAllowanceOutline,
  snapToGrid,
  worldToScreen,
  zoomViewport,
  type Annotation,
  type DraftState,
  type PatternPiece,
  type Vec2,
  type Viewport,
} from 'three-game-engine/garment'

/** 点击落点距起点多少屏内像素算作闭合。 */
const CLOSE_RADIUS = 12
/** 手柄命中半径（屏幕像素）。 */
const HANDLE_RADIUS = 10
/** 点在轮廓边附近也算选中该版片的容差（屏幕像素）。 */
const EDGE_SELECT_RADIUS = 12
/** 剪口刻度半长（毫米）。 */
const NOTCH_HALF = 4

export type PieceHandle =
  | { readonly kind: 'vertex'; readonly index: number }
  | { readonly kind: 'control'; readonly index: number }

export interface SelectedPiece {
  readonly pieceId: string
  readonly handle: PieceHandle | null
}

/** 结构工具产生的可拖动手柄：key 由应用层解释成具体编辑操作。 */
export interface StructureHandle {
  readonly key: string
  readonly point: Vec2
}

/** 画布叠加层：选中的缝合边或已建立的缝合关系，用带箭头的折线表示方向。 */
export interface CanvasOverlay {
  readonly key: string
  readonly kind: 'picked' | 'seam'
  readonly points: readonly Vec2[]
}

export interface DraftCanvasProps {
  pieces: readonly PatternPiece[]
  annotations?: readonly Annotation[]
  draft: DraftState | null
  selection: SelectedPiece | null
  /** 网格吸附步长（毫米）；null 表示关闭。 */
  snap: number | null
  showRuler: boolean
  viewport: Viewport
  structureHandles?: readonly StructureHandle[]
  overlays?: readonly CanvasOverlay[]
  /** 结构工具激活时接管左键点击；未提供表示结构工具关闭。 */
  onStructurePoint?: (point: Vec2) => void
  onMoveStructureHandle?: (key: string, point: Vec2) => void
  onEndStructureHandle?: () => void
  onViewportChange: (viewport: Viewport) => void
  onPoint: (point: Vec2) => void
  onClose: () => void
  onSelect: (selection: SelectedPiece | null) => void
  onMoveHandle: (selection: SelectedPiece, point: Vec2) => void
  onEndHandle: () => void
}

type PointerState =
  | { mode: 'pan'; x: number; y: number }
  | { mode: 'handle'; selection: SelectedPiece }
  | { mode: 'structure'; key: string }
  | null

/** 2D 绘制/编辑画布：左键落点或拖动手柄，右键/中键平移，滚轮缩放。 */
export function DraftCanvas({
  pieces,
  annotations = [],
  draft,
  selection,
  snap,
  showRuler,
  viewport,
  structureHandles = [],
  overlays = [],
  onStructurePoint,
  onMoveStructureHandle,
  onEndStructureHandle,
  onViewportChange,
  onPoint,
  onClose,
  onSelect,
  onMoveHandle,
  onEndHandle,
}: DraftCanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const pointerRef = useRef<PointerState>(null)
  const viewportRef = useRef(viewport)
  const changeRef = useRef(onViewportChange)
  const [size, setSize] = useState({ width: 0, height: 0 })
  viewportRef.current = viewport
  changeRef.current = onViewportChange

  // React 的 wheel 监听是 passive 的，缩放要自己挂原生监听才能 preventDefault
  useEffect(() => {
    const element = svgRef.current
    if (!element) return

    const handleWheel = (event: globalThis.WheelEvent) => {
      event.preventDefault()
      const rect = element.getBoundingClientRect()
      const anchor: Vec2 = [event.clientX - rect.left, event.clientY - rect.top]
      const factor = Math.exp(-event.deltaY * 0.0015)
      changeRef.current(zoomViewport(viewportRef.current, factor, anchor))
    }

    element.addEventListener('wheel', handleWheel, { passive: false })
    return () => element.removeEventListener('wheel', handleWheel)
  }, [])

  useEffect(() => {
    const element = svgRef.current
    if (!element) return

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) setSize({ width: rect.width, height: rect.height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const selectedPiece = selection
    ? pieces.find((piece) => piece.id === selection.pieceId) ?? null
    : null
  const handles = selectedPiece
    ? { vertices: outlineVertices(selectedPiece.outline), controls: outlineControls(selectedPiece.outline) }
    : null

  const scale = viewport.scale
  const snapPoint = (point: Vec2): Vec2 =>
    snap === null ? point : [snapToGrid(point[0], snap), snapToGrid(point[1], snap)]

  const screenOf = (event: PointerEvent<SVGSVGElement>): Vec2 => {
    const rect = event.currentTarget.getBoundingClientRect()
    return [event.clientX - rect.left, event.clientY - rect.top]
  }

  const handlePointerDown = (event: PointerEvent<SVGSVGElement>) => {
    const screen = screenOf(event)

    // 右键或中键拖动平移，避免和左键落点冲突
    if (event.button === 1 || event.button === 2) {
      event.currentTarget.setPointerCapture(event.pointerId)
      pointerRef.current = { mode: 'pan', x: event.clientX, y: event.clientY }
      return
    }
    if (event.button !== 0) return

    if (selection && handles) {
      const hit = hitHandle(handles, screen, viewport)
      if (hit) {
        event.currentTarget.setPointerCapture(event.pointerId)
        pointerRef.current = { mode: 'handle', selection: { pieceId: selection.pieceId, handle: hit } }
        onSelect({ pieceId: selection.pieceId, handle: hit })
        return
      }
    }

    // 结构工具手柄优先于落点，保证拖动时不会误加新结构
    const structureHit = structureHandles.find(
      (handle) => distance(worldToScreen(handle.point, viewport), screen) <= HANDLE_RADIUS,
    )
    if (structureHit) {
      event.currentTarget.setPointerCapture(event.pointerId)
      pointerRef.current = { mode: 'structure', key: structureHit.key }
      return
    }

    const world = screenToWorld(screen, viewport)
    if (onStructurePoint) {
      onStructurePoint(snapPoint(world))
      return
    }

    const piece = pieces.find((item) => pointInPolygon(world, sampleOutline(item.outline)))
    if (piece) {
      onSelect({ pieceId: piece.id, handle: null })
      return
    }
    // 点在轮廓边附近同样算选中该版片，保证点边时 3D 同步高亮而不是清空选中
    const nearEdge = pieces.find(
      (item) => nearestOutlineHit(item.outline, world).distance <= EDGE_SELECT_RADIUS / scale,
    )
    if (nearEdge) {
      onSelect({ pieceId: nearEdge.id, handle: null })
      return
    }
    if (selection) {
      onSelect(null)
      return
    }

    if (draft && distance(worldToScreen(draft.start, viewport), screen) <= CLOSE_RADIUS) {
      onClose()
      return
    }
    onPoint(snapPoint(world))
  }

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const state = pointerRef.current
    if (!state) return

    if (state.mode === 'pan') {
      const delta: Vec2 = [event.clientX - state.x, event.clientY - state.y]
      state.x = event.clientX
      state.y = event.clientY
      changeRef.current(panViewport(viewportRef.current, delta))
      return
    }

    const world = snapPoint(screenToWorld(screenOf(event), viewportRef.current))
    if (state.mode === 'structure') {
      onMoveStructureHandle?.(state.key, world)
      return
    }
    onMoveHandle(state.selection, world)
  }

  const handlePointerEnd = (event: PointerEvent<SVGSVGElement>) => {
    const state = pointerRef.current
    if (!state) return
    pointerRef.current = null
    if (state.mode === 'handle') onEndHandle()
    if (state.mode === 'structure') onEndStructureHandle?.()
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const draftPoints = draft ? sampleOutline({ start: draft.start, segments: draft.segments }) : []
  const draftPointsText = polygonPoints(draftPoints)
  const grid = snap !== null && snap * scale >= 6 ? screenGrid(size, viewport, snap) : null

  return (
    <div className="canvas-wrap">
      <svg
        ref={svgRef}
        className="draft-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onContextMenu={(event) => event.preventDefault()}
      >
        <defs>
          <marker
            id="seam-arrow"
            viewBox="0 0 6 6"
            refX="5"
            refY="3"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M0,0 L6,3 L0,6 z" className="seam-arrow-head" />
          </marker>
        </defs>
        {grid && (
          <g className="grid" pointerEvents="none">
            {grid.vertical.map((x) => (
              <line key={`v${x}`} x1={x} y1={0} x2={x} y2={size.height} />
            ))}
            {grid.horizontal.map((y) => (
              <line key={`h${y}`} x1={0} y1={y} x2={size.width} y2={y} />
            ))}
          </g>
        )}

        <g transform={`translate(${viewport.offset[0]} ${viewport.offset[1]}) scale(${scale})`}>
          {pieces.map((piece) => (
            <g key={piece.id}>
              {piece.seamAllowance && piece.seamAllowance.visible && piece.seamAllowance.width > 0 && (
                <polygon
                  className="seam-allowance"
                  points={polygonPoints(
                    seamAllowanceOutline(piece.outline, piece.seamAllowance.width),
                  )}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              )}
              <polygon
                className={piece.id === selection?.pieceId ? 'piece-shape selected' : 'piece-shape'}
                points={polygonPoints(sampleOutline(piece.outline))}
                vectorEffect="non-scaling-stroke"
              />
              {(piece.darts ?? []).map((dart, index) => (
                <polygon
                  key={`dart-${index}`}
                  className="dart-shape"
                  points={polygonPoints([dart.left, dart.right, dart.apex])}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              ))}
              {(piece.internalLines ?? []).map((line) => (
                <line
                  key={line.id}
                  className="internal-line"
                  x1={line.from[0]}
                  y1={line.from[1]}
                  x2={line.to[0]}
                  y2={line.to[1]}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              ))}
              {notchTicks(piece).map((tick) => (
                <line
                  key={tick.key}
                  className="notch"
                  x1={tick.from[0]}
                  y1={tick.from[1]}
                  x2={tick.to[0]}
                  y2={tick.to[1]}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              ))}
            </g>
          ))}

          {overlays.map((overlay) => (
            <polyline
              key={overlay.key}
              className={`overlay ${overlay.kind}`}
              points={polygonPoints(overlay.points)}
              vectorEffect="non-scaling-stroke"
              markerEnd="url(#seam-arrow)"
              pointerEvents="none"
            />
          ))}

          {annotations.map((annotation) => {
            const mid: Vec2 = [
              (annotation.from[0] + annotation.to[0]) / 2,
              (annotation.from[1] + annotation.to[1]) / 2,
            ]
            return (
              <g key={annotation.id} className="annotation" pointerEvents="none">
                <line
                  x1={annotation.from[0]}
                  y1={annotation.from[1]}
                  x2={annotation.to[0]}
                  y2={annotation.to[1]}
                  vectorEffect="non-scaling-stroke"
                />
                <text x={mid[0]} y={mid[1] - 4 / scale} fontSize={11 / scale} textAnchor="middle">
                  {annotation.label} {annotationLength(annotation.from, annotation.to).toFixed(0)}mm
                </text>
              </g>
            )
          })}

          {draftPoints.length > 1 && (
            <polyline
              className="draft-shape"
              points={draftPointsText}
              vectorEffect="non-scaling-stroke"
            />
          )}

          {handles?.vertices.map((point, index) => (
            <circle
              key={`vertex-${index}`}
              className={
                selection?.handle?.kind === 'vertex' && selection.handle.index === index
                  ? 'handle vertex active'
                  : 'handle vertex'
              }
              cx={point[0]}
              cy={point[1]}
              r={4 / scale}
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {handles?.controls.map(({ segmentIndex, point }) => (
            <rect
              key={`control-${segmentIndex}`}
              className={
                selection?.handle?.kind === 'control' && selection.handle.index === segmentIndex
                  ? 'handle control active'
                  : 'handle control'
              }
              x={point[0] - 4 / scale}
              y={point[1] - 4 / scale}
              width={8 / scale}
              height={8 / scale}
              transform={`rotate(45 ${point[0]} ${point[1]})`}
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {structureHandles.map((handle) => (
            <circle
              key={handle.key}
              className="handle structure"
              cx={handle.point[0]}
              cy={handle.point[1]}
              r={3.5 / scale}
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {draft && (
            <>
              <circle
                className="draft-start"
                cx={draft.start[0]}
                cy={draft.start[1]}
                r={7 / scale}
                vectorEffect="non-scaling-stroke"
              />
              {draft.pending && (
                <circle
                  className="draft-pending"
                  cx={draft.pending.point[0]}
                  cy={draft.pending.point[1]}
                  r={5 / scale}
                />
              )}
            </>
          )}
        </g>

        {showRuler && (
          <g className="ruler" pointerEvents="none">
            <rect x={0} y={0} width={size.width} height={RULER_SIZE} className="ruler-strip" />
            <rect x={0} y={0} width={RULER_SIZE} height={size.height} className="ruler-strip" />
            {rulerMarks(size, viewport).map(({ x, y, text }) => (
              <text key={`${x}-${y}-${text}`} x={x} y={y}>
                {text}
              </text>
            ))}
          </g>
        )}
      </svg>
    </div>
  )
}

/** 每个剪口在轮廓上按相邻边法线画一小段刻度。 */
function notchTicks(piece: PatternPiece): Array<{ key: string; from: Vec2; to: Vec2 }> {
  const notches = piece.notches ?? []
  if (notches.length === 0) return []

  return notches.map((notch) => {
    const { normal } = nearestOutlineHit(piece.outline, notch.at)
    return {
      key: notch.id,
      from: [notch.at[0] - normal[0] * NOTCH_HALF, notch.at[1] - normal[1] * NOTCH_HALF],
      to: [notch.at[0] + normal[0] * NOTCH_HALF, notch.at[1] + normal[1] * NOTCH_HALF],
    }
  })
}

function hitHandle(
  handles: { vertices: readonly Vec2[]; controls: readonly { segmentIndex: number; point: Vec2 }[] },
  screen: Vec2,
  viewport: Viewport,
): PieceHandle | null {
  for (let index = 0; index < handles.vertices.length; index += 1) {
    if (distance(worldToScreen(handles.vertices[index], viewport), screen) <= HANDLE_RADIUS) {
      return { kind: 'vertex', index }
    }
  }
  for (const { segmentIndex, point } of handles.controls) {
    if (distance(worldToScreen(point, viewport), screen) <= HANDLE_RADIUS) {
      return { kind: 'control', index: segmentIndex }
    }
  }
  return null
}

function polygonPoints(points: readonly Vec2[]): string {
  return points.map(([x, y]) => `${x},${y}`).join(' ')
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1])
}
