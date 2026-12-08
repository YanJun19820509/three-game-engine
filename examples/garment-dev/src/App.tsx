import { useMemo, useState } from 'react'
import { createEngine, EngineCanvas, EngineProvider } from 'three-game-engine'
import {
  GARMENT_SCHEMA_VERSION,
  MEASUREMENT_LABELS,
  addAnnotation,
  addDart,
  addInternalLine,
  addNotch,
  addSeam,
  basicTee,
  bodyPresets,
  buildSvg,
  canRedo,
  canUndo,
  closeDraft,
  createDraft,
  createHistory,
  deletePiece,
  deleteVertex,
  draftClick,
  draftIssue,
  draftToPiece,
  duplicatePiece,
  edgePoints,
  insertVertex,
  isEmptyDraft,
  mirrorPiece,
  moveAnnotationPoint,
  moveControl,
  moveDartPoint,
  moveInternalLinePoint,
  moveVertex,
  nearestOutlineHit,
  nearestPieceEdge,
  nextPieceId,
  outlineEdges,
  pushHistory,
  redoHistory,
  removeSeam,
  renamePiece,
  replacePieceOutline,
  roundCorner,
  setSeamAllowance,
  undoDraft,
  undoHistory,
  unpairedEdges,
  unroundCorner,
  type DraftState,
  type DraftTool,
  type EditResult,
  type GarmentDocument,
  type GarmentMeasurements,
  type MeasurementComparison,
  type Outline,
  type PatternPiece,
  type PieceSlot,
  type SeamEdge,
  type Vec2,
  type Viewport,
} from 'three-game-engine/garment'
import { GarmentPreview, type PreviewMode } from 'three-game-engine/garment/preview'
import { DraftCanvas, type CanvasOverlay, type SelectedPiece, type StructureHandle } from './DraftCanvas'

const engine = createEngine()

/** 吸附网格步长，单位毫米。 */
const SNAP_STEP = 10
/** 剪口落点距轮廓的最大屏幕像素距离。 */
const NOTCH_RADIUS = 12
/** 缝合拾边距轮廓的最大屏幕像素距离。 */
const SEAM_RADIUS = 12

const tools: Array<{ value: DraftTool; label: string; hint: string }> = [
  { value: 'line', label: '直线', hint: '连续点击落点' },
  { value: 'quadratic', label: '贝塞尔', hint: '先点控制点，再点终点' },
  { value: 'arc', label: '圆弧', hint: '先点圆心，再点弧终点' },
]

type StructureTool = 'none' | 'dart' | 'internal-line' | 'notch' | 'dimension' | 'seam'

const structureTools: Array<{
  value: Exclude<StructureTool, 'none'>
  label: string
  hint: string
}> = [
  { value: 'dart', label: '省道', hint: '选中版片后依次点左端、右端、省道顶点' },
  { value: 'internal-line', label: '内部线', hint: '选中版片后点两下画内部线' },
  { value: 'notch', label: '剪口', hint: '在版片轮廓附近点击落剪口' },
  { value: 'dimension', label: '尺寸标注', hint: '点两下画标注，再输入名称' },
  { value: 'seam', label: '缝合', hint: '先点一条版片边，再点另一条边建立缝合关系' },
]

/** 待配对的边选择。 */
interface SeamPick {
  readonly pieceId: string
  readonly edgeIndex: number
}

const modes: Array<{ value: PreviewMode; label: string }> = [
  { value: 'solid', label: '实体' },
  { value: 'wireframe', label: '线框' },
  { value: 'seams', label: '缝合边线' },
]

interface Notice {
  kind: 'info' | 'error' | 'ok'
  text: string
}

function emptyDocument(): GarmentDocument {
  return { version: GARMENT_SCHEMA_VERSION, body: bodyPresets.M, pieces: [], seams: [] }
}

/** 按当前版片数量生成名字，编号保证不与现有版片冲突。 */
function createPiece(document: GarmentDocument, outline: Outline, slot: PieceSlot = 'body'): PatternPiece {
  return {
    id: nextPieceId(document),
    name: `版片 ${document.pieces.length + 1}`,
    slot,
    outline,
  }
}

/** 替换整块版片，其余版片保持同一引用。 */
function replacePiece(document: GarmentDocument, piece: PatternPiece): GarmentDocument {
  return {
    ...document,
    pieces: document.pieces.map((item) => (item.id === piece.id ? piece : item)),
  }
}

/** 生成不与已有条目冲突的编号。 */
function nextId(prefix: string, existing: readonly { id: string }[]): string {
  const taken = new Set(existing.map((item) => item.id))
  let index = existing.length + 1
  while (taken.has(`${prefix}-${index}`)) index += 1
  return `${prefix}-${index}`
}

/** 把「第几条轮廓边」翻译成缝合边引用。 */
function seamEdgeOf(document: GarmentDocument, pick: SeamPick): SeamEdge | null {
  const piece = document.pieces.find((item) => item.id === pick.pieceId)
  const edge = piece ? outlineEdges(piece.outline)[pick.edgeIndex] : undefined
  return edge
    ? { pieceId: pick.pieceId, startVertex: edge.startVertex, endVertex: edge.endVertex }
    : null
}

/** 取缝合边的采样点，用于在 2D 上画方向箭头。 */
function pointsOfEdge(document: GarmentDocument, edge: SeamEdge): Vec2[] | null {
  const piece = document.pieces.find((item) => item.id === edge.pieceId)
  return piece ? edgePoints(piece.outline, edge) : null
}

function edgeLabel(document: GarmentDocument, edge: SeamEdge): string {
  const piece = document.pieces.find((item) => item.id === edge.pieceId)
  if (!piece) return '未知版片'
  const index = outlineEdges(piece.outline).findIndex(
    (item) => item.startVertex === edge.startVertex && item.endVertex === edge.endVertex,
  )
  return `${piece.name} 边${index + 1}`
}

/** 未配对边按版片分组，压成一行提示。 */
function groupUnpaired(list: ReturnType<typeof unpairedEdges>): string {
  const groups = new Map<string, number[]>()
  for (const item of list) {
    const indexes = groups.get(item.pieceName) ?? []
    indexes.push(item.edge.index + 1)
    groups.set(item.pieceName, indexes)
  }
  return [...groups].map(([name, indexes]) => `${name}：${indexes.join('、')}`).join('；')
}

export default function App() {
  const [history, setHistory] = useState(() => createHistory(emptyDocument()))
  const [draft, setDraft] = useState<DraftState | null>(null)
  const [tool, setTool] = useState<DraftTool>('line')
  const [viewport, setViewport] = useState<Viewport>({ scale: 1, offset: [80, 80] })
  const [mode, setMode] = useState<PreviewMode>('solid')
  const [notice, setNotice] = useState<Notice>({ kind: 'info', text: '点击画布落下起点' })
  const [selection, setSelection] = useState<SelectedPiece | null>(null)
  const [dragPreview, setDragPreview] = useState<{ pieceId: string; outline: Outline } | null>(null)
  const [structureTool, setStructureTool] = useState<StructureTool>('none')
  const [structurePoints, setStructurePoints] = useState<readonly Vec2[]>([])
  const [structurePreview, setStructurePreview] = useState<GarmentDocument | null>(null)
  const [seamPick, setSeamPick] = useState<SeamPick | null>(null)
  const [snap, setSnap] = useState<number | null>(SNAP_STEP)
  const [showRuler, setShowRuler] = useState(true)
  const [previewWarnings, setPreviewWarnings] = useState<string[]>([])
  const [inspection, setInspection] = useState<{
    measurements: GarmentMeasurements
    comparisons: MeasurementComparison[]
  } | null>(null)

  const garmentDocument = history.present
  // 拖动中的改动先走本地预览，松手才写进历史，保证一次拖动只占一步撤销
  const displayDocument = structurePreview
    ? structurePreview
    : dragPreview
      ? replacePieceOutline(garmentDocument, dragPreview.pieceId, dragPreview.outline)
      : garmentDocument
  const selectedPiece = selection
    ? garmentDocument.pieces.find((piece) => piece.id === selection.pieceId)
    : undefined
  // 结构手柄跟着预览走，拖动时能看到实时位置
  const displayPiece = selection
    ? displayDocument.pieces.find((piece) => piece.id === selection.pieceId)
    : undefined

  // 绘制中的草稿也加入预览，闭合后由正式版片替换；有问题的草稿不进 3D
  const previewDocument = useMemo(() => {
    if (!draft) return displayDocument
    const closing = closeDraft(draft)
    if (!closing.ok) return displayDocument
    return {
      ...displayDocument,
      pieces: [...displayDocument.pieces, draftToPiece(closing.outline, '__draft', '绘制中')],
    }
  }, [displayDocument, draft])

  const structureHandles = useMemo<StructureHandle[]>(() => {
    const handles: StructureHandle[] = []
    if (structureTool === 'dart' && displayPiece) {
      (displayPiece.darts ?? []).forEach((dart, index) => {
        handles.push({ key: `dart:${index}:left`, point: dart.left })
        handles.push({ key: `dart:${index}:right`, point: dart.right })
        handles.push({ key: `dart:${index}:apex`, point: dart.apex })
      })
    }
    if (structureTool === 'internal-line' && displayPiece) {
      (displayPiece.internalLines ?? []).forEach((line) => {
        handles.push({ key: `line:${line.id}:from`, point: line.from })
        handles.push({ key: `line:${line.id}:to`, point: line.to })
      })
    }
    if (structureTool === 'dimension') {
      (displayDocument.annotations ?? []).forEach((annotation) => {
        handles.push({ key: `annotation:${annotation.id}:from`, point: annotation.from })
        handles.push({ key: `annotation:${annotation.id}:to`, point: annotation.to })
      })
    }
    return handles
  }, [structureTool, displayPiece, displayDocument.annotations])

  function commit(next: GarmentDocument) {
    setHistory((current) => pushHistory(current, next))
  }

  function handlePoint(point: Vec2) {
    if (!draft) {
      setDraft(createDraft(point))
      setNotice({ kind: 'info', text: '已落起点，继续点击落点；点击起点或按「闭合版片」闭合' })
      return
    }
    const next = draftClick(draft, tool, point)
    setDraft(next)
    setNotice({ kind: 'info', text: draftHint(next) })
  }

  function handleClose() {
    if (!draft) {
      setNotice({ kind: 'error', text: '还没有开始绘制版片' })
      return
    }

    const closing = closeDraft(draft)
    if (!closing.ok) {
      setNotice({ kind: 'error', text: closing.error })
      return
    }

    const piece = createPiece(garmentDocument, closing.outline)
    commit({ ...garmentDocument, pieces: [...garmentDocument.pieces, piece] })
    setDraft(null)
    setSelection({ pieceId: piece.id, handle: null })
    setNotice({ kind: 'ok', text: `已生成${piece.name}，可拖动轮廓点继续调整` })
  }

  function handleUndoDraft() {
    if (!draft) return
    const next = undoDraft(draft)
    if (isEmptyDraft(next)) {
      setDraft(null)
      setNotice({ kind: 'info', text: '草稿已清空' })
      return
    }
    setDraft(next)
    setNotice({ kind: 'info', text: draftHint(next) })
  }

  function handleClearDraft() {
    setDraft(null)
    setNotice({ kind: 'info', text: '草稿已清空，点击画布重新开始' })
  }

  function handleToolChange(next: DraftTool) {
    setTool(next)
    // 切换工具时放弃未完成的控制点/圆心，避免语义混淆
    if (draft?.pending) setDraft({ ...draft, pending: null })
    const picked = tools.find((item) => item.value === next)
    if (picked) setNotice({ kind: 'info', text: `${picked.label}：${picked.hint}` })
  }

  function handleStructureToolChange(next: Exclude<StructureTool, 'none'>) {
    const value: StructureTool = structureTool === next ? 'none' : next
    setStructureTool(value)
    setStructurePoints([])
    if (value !== 'seam') setSeamPick(null)

    if (value === 'none') {
      setNotice({ kind: 'info', text: '结构工具已关闭' })
      return
    }
    const picked = structureTools.find((item) => item.value === value)
    if (picked) setNotice({ kind: 'info', text: `${picked.label}：${picked.hint}` })
  }

  function handleStructurePoint(point: Vec2) {
    if (structureTool === 'none') return

    if (structureTool === 'seam') {
      const hit = nearestPieceEdge(displayDocument.pieces, point)
      if (!hit || hit.distance > SEAM_RADIUS / viewport.scale) {
        setNotice({ kind: 'error', text: '点击靠近版片轮廓的边来拾取' })
        return
      }
      const pick: SeamPick = { pieceId: hit.pieceId, edgeIndex: hit.edgeIndex }
      const pickedEdge = seamEdgeOf(garmentDocument, pick)
      if (!pickedEdge) return
      // 拾边同时选中该版片，3D 侧同步高亮
      setSelection({ pieceId: pick.pieceId, handle: null })

      if (!seamPick) {
        setSeamPick(pick)
        setNotice({ kind: 'info', text: `已选 ${edgeLabel(garmentDocument, pickedEdge)}，再点另一条边` })
        return
      }
      if (seamPick.pieceId === pick.pieceId && seamPick.edgeIndex === pick.edgeIndex) {
        setSeamPick(null)
        setNotice({ kind: 'info', text: '已取消选边' })
        return
      }

      const firstEdge = seamEdgeOf(garmentDocument, seamPick)
      if (!firstEdge) return
      const result = addSeam(garmentDocument, firstEdge, pickedEdge)
      if (!result.ok) {
        setNotice({ kind: 'error', text: result.error })
        return
      }
      commit(result.document)
      setSeamPick(null)
      setNotice({
        kind: 'ok',
        text: result.flipped
          ? `已缝合 ${edgeLabel(garmentDocument, firstEdge)} ↔ ${edgeLabel(garmentDocument, pickedEdge)}：两侧方向相反，已自动翻转`
          : `已缝合 ${edgeLabel(garmentDocument, firstEdge)} ↔ ${edgeLabel(garmentDocument, pickedEdge)}`,
      })
      return
    }

    if (structureTool === 'notch') {
      if (!selectedPiece) {
        setNotice({ kind: 'error', text: '先选中一个版片再落剪口' })
        return
      }
      const hit = nearestOutlineHit(selectedPiece.outline, point)
      if (hit.distance > NOTCH_RADIUS / viewport.scale) {
        setNotice({ kind: 'error', text: '剪口要落在版片轮廓附近' })
        return
      }
      const result = addNotch(selectedPiece, {
        id: nextId('notch', selectedPiece.notches ?? []),
        at: hit.point,
      })
      if (!result.ok) {
        setNotice({ kind: 'error', text: result.error })
        return
      }
      commit(replacePiece(garmentDocument, result.piece))
      setNotice({ kind: 'ok', text: '已添加剪口' })
      return
    }

    const needed = structureTool === 'dart' ? 3 : 2
    const points = [...structurePoints, point]
    if (points.length < needed) {
      setStructurePoints(points)
      setNotice({ kind: 'info', text: structureHint(structureTool, points.length) })
      return
    }
    setStructurePoints([])

    if (structureTool === 'dimension') {
      const count = (garmentDocument.annotations ?? []).length
      const label = window.prompt('标注名称', `标注 ${count + 1}`)
      if (label === null) {
        setNotice({ kind: 'info', text: '已取消标注' })
        return
      }
      const result = addAnnotation(garmentDocument, {
        id: nextId('annotation', garmentDocument.annotations ?? []),
        label,
        from: points[0],
        to: points[1],
      })
      if (!result.ok) {
        setNotice({ kind: 'error', text: result.error })
        return
      }
      commit(result.document)
      setNotice({ kind: 'ok', text: '已添加尺寸标注' })
      return
    }

    if (!selectedPiece) {
      setNotice({ kind: 'error', text: '先选中一个版片' })
      return
    }

    const result =
      structureTool === 'dart'
        ? addDart(selectedPiece, { left: points[0], right: points[1], apex: points[2] })
        : addInternalLine(selectedPiece, {
            id: nextId('line', selectedPiece.internalLines ?? []),
            from: points[0],
            to: points[1],
          })
    if (!result.ok) {
      setNotice({ kind: 'error', text: result.error })
      return
    }
    commit(replacePiece(garmentDocument, result.piece))
    setNotice({ kind: 'ok', text: structureTool === 'dart' ? '已添加省道' : '已添加内部线' })
  }

  function handleMoveStructureHandle(key: string, point: Vec2) {
    const [kind, ...rest] = key.split(':')
    const base = structurePreview ?? garmentDocument
    const piece = selectedPiece
      ? base.pieces.find((item) => item.id === selectedPiece.id)
      : undefined

    if (kind === 'dart' && piece) {
      const result = moveDartPoint(piece, Number(rest[0]), rest[1] as 'apex' | 'left' | 'right', point)
      if (result.ok) setStructurePreview(replacePiece(base, result.piece))
      return
    }
    if (kind === 'line' && piece) {
      const result = moveInternalLinePoint(piece, rest[0], rest[1] as 'from' | 'to', point)
      if (result.ok) setStructurePreview(replacePiece(base, result.piece))
      return
    }
    if (kind === 'annotation') {
      const result = moveAnnotationPoint(base, rest[0], rest[1] as 'from' | 'to', point)
      if (result.ok) setStructurePreview(result.document)
    }
  }

  function handleEndStructureHandle() {
    if (!structurePreview) return
    commit(structurePreview)
    setStructurePreview(null)
    setNotice({ kind: 'ok', text: '已更新结构' })
  }

  function applySeamAllowance(width: number, visible: boolean) {
    if (!selectedPiece) {
      setNotice({ kind: 'error', text: '先选中一个版片再改缝份' })
      return
    }
    const result = setSeamAllowance(selectedPiece, width, visible)
    if (!result.ok) {
      setNotice({ kind: 'error', text: result.error })
      return
    }
    commit(replacePiece(garmentDocument, result.piece))
    setNotice({ kind: 'ok', text: `缝份 ${width}mm，${visible ? '参与' : '不参与'} 3D 渲染` })
  }

  function handleRenamePiece(name: string) {
    if (!selectedPiece) return
    const result = renamePiece(garmentDocument, selectedPiece.id, name)
    if (!result.ok) {
      setNotice({ kind: 'error', text: result.error })
      return
    }
    commit(result.document)
    setNotice({ kind: 'ok', text: `已重命名为 ${name.trim()}` })
  }

  function handleDuplicatePiece() {
    if (!selectedPiece) return
    const result = duplicatePiece(garmentDocument, selectedPiece.id)
    if (!result.ok) {
      setNotice({ kind: 'error', text: result.error })
      return
    }
    commit(result.document)
    setSelection({ pieceId: result.piece.id, handle: null })
    setNotice({ kind: 'ok', text: `已复制为${result.piece.name}` })
  }

  function handleDeletePiece() {
    if (!selectedPiece) return
    const name = selectedPiece.name
    const result = deletePiece(garmentDocument, selectedPiece.id)
    if (!result.ok) {
      setNotice({ kind: 'error', text: result.error })
      return
    }
    commit(result.document)
    setSelection(null)
    setSeamPick(null)
    setNotice({ kind: 'ok', text: `已删除${name}及其缝合关系` })
  }

  function handleLoadDemo() {
    commit(basicTee())
    setDraft(null)
    setSelection(null)
    setSeamPick(null)
    setNotice({ kind: 'ok', text: '已载入基础 T 恤示例：前片、后片、左右袖与两条侧缝' })
  }

  function handleExportSvg() {
    const { svg } = buildSvg(garmentDocument)
    const blob = new Blob([svg], { type: 'image/svg+xml' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'garment.svg'
    link.click()
    URL.revokeObjectURL(url)
    setNotice({ kind: 'ok', text: '已导出 SVG（毫米尺寸），打印时选 100% 比例即 1:1' })
  }

  function handleRemoveSeam(id: string) {
    const result = removeSeam(garmentDocument, id)
    if (!result.ok) {
      setNotice({ kind: 'error', text: result.error })
      return
    }
    commit(result.document)
    setNotice({ kind: 'ok', text: '已删除缝合关系' })
  }

  function handleMoveHandle(target: SelectedPiece, point: Vec2) {
    if (!target.handle) return
    const piece = garmentDocument.pieces.find((item) => item.id === target.pieceId)
    if (!piece) return

    const outline = dragPreview?.pieceId === piece.id ? dragPreview.outline : piece.outline
    const result =
      target.handle.kind === 'vertex'
        ? moveVertex(outline, target.handle.index, point)
        : moveControl(outline, target.handle.index, point)
    if (result.ok) setDragPreview({ pieceId: piece.id, outline: result.outline })
  }

  function handleEndHandle() {
    if (!dragPreview) return
    commit(replacePieceOutline(garmentDocument, dragPreview.pieceId, dragPreview.outline))
    setDragPreview(null)
  }

  function applyOutlineEdit(edit: (outline: Outline) => EditResult) {
    if (!selectedPiece) {
      setNotice({ kind: 'error', text: '先选中一个版片' })
      return
    }
    const result = edit(selectedPiece.outline)
    if (!result.ok) {
      setNotice({ kind: 'error', text: result.error })
      return
    }
    commit(replacePieceOutline(garmentDocument, selectedPiece.id, result.outline))
    setSelection({ pieceId: selectedPiece.id, handle: null })
    setNotice({ kind: 'ok', text: '已更新版片' })
  }

  function handleInsertVertex() {
    const handle = selection?.handle
    if (!handle || handle.kind !== 'vertex') {
      setNotice({ kind: 'error', text: '先选中一个轮廓点' })
      return
    }
    applyOutlineEdit((outline) => insertVertex(outline, handle.index))
  }

  function handleDeleteVertex() {
    const handle = selection?.handle
    if (!handle || handle.kind !== 'vertex') {
      setNotice({ kind: 'error', text: '先选中一个轮廓点' })
      return
    }
    applyOutlineEdit((outline) => deleteVertex(outline, handle.index))
  }

  function handleToggleCorner() {
    const handle = selection?.handle
    if (!handle) {
      setNotice({ kind: 'error', text: '先选中一个轮廓点或圆角控制点' })
      return
    }
    applyOutlineEdit((outline) =>
      handle.kind === 'vertex' ? roundCorner(outline, handle.index) : unroundCorner(outline, handle.index),
    )
  }

  function handleMirror(axis: 'vertical' | 'horizontal') {
    if (!selectedPiece) {
      setNotice({ kind: 'error', text: '先选中一个版片' })
      return
    }
    const result = mirrorPiece(garmentDocument, selectedPiece.id, axis)
    if (!result.ok) {
      setNotice({ kind: 'error', text: result.error })
      return
    }
    commit(result.document)
    setSelection({ pieceId: result.piece.id, handle: null })
    setNotice({ kind: 'ok', text: `已镜像生成${result.piece.name}` })
  }

  function handleUndoDocument() {
    if (!canUndo(history)) return
    setHistory((current) => undoHistory(current))
    setDragPreview(null)
    setStructurePreview(null)
    setSelection(null)
    setNotice({ kind: 'info', text: '已撤销' })
  }

  function handleRedoDocument() {
    if (!canRedo(history)) return
    setHistory((current) => redoHistory(current))
    setDragPreview(null)
    setStructurePreview(null)
    setSelection(null)
    setNotice({ kind: 'info', text: '已重做' })
  }

  // 草稿自交或退化时实时提示，而不是等到点闭合才报错
  const draftProblem = draft && draft.segments.length >= 2 ? draftIssue(draft) : null
  const footer = draftProblem ? { kind: 'error' as const, text: draftProblem } : notice
  const activeTool = tools.find((item) => item.value === tool)
  const hasHandle = selection?.handle != null
  const allowanceWidth = selectedPiece?.seamAllowance?.width ?? 0
  const allowanceVisible = selectedPiece?.seamAllowance?.visible ?? false
  const unpaired = unpairedEdges(garmentDocument)

  const overlays: CanvasOverlay[] = []
  if (seamPick) {
    const pickedEdge = seamEdgeOf(displayDocument, seamPick)
    const points = pickedEdge ? pointsOfEdge(displayDocument, pickedEdge) : null
    if (points) overlays.push({ key: 'picked', kind: 'picked', points })
  }
  for (const seam of displayDocument.seams ?? []) {
    const a = pointsOfEdge(displayDocument, seam.a)
    const b = pointsOfEdge(displayDocument, seam.b)
    if (a) overlays.push({ key: `${seam.id}-a`, kind: 'seam', points: a })
    if (b) {
      overlays.push({ key: `${seam.id}-b`, kind: 'seam', points: seam.reversed ? [...b].reverse() : b })
    }
  }

  return (
    <EngineProvider engine={engine}>
      <div className="layout">
        <section className="editor-pane">
          <header className="pane-header">
            <h1>2D 打版</h1>
            <span className="hint">左键落点/拖点 · 右键拖动平移 · 滚轮缩放</span>
          </header>

          <div className="tools">
            {tools.map((item) => (
              <button
                key={item.value}
                type="button"
                className={tool === item.value ? 'active' : undefined}
                title={item.hint}
                onClick={() => handleToolChange(item.value)}
              >
                {item.label}
              </button>
            ))}
            <button type="button" onClick={handleClose}>
              闭合版片
            </button>
            <button type="button" onClick={handleUndoDraft}>
              回退绘制
            </button>
            <button type="button" onClick={handleClearDraft}>
              清空草稿
            </button>
            <span className="tool-count">已生成 {garmentDocument.pieces.length} 片</span>
          </div>

          <div className="tools edit-tools">
            <button type="button" disabled={!hasHandle} onClick={handleInsertVertex}>
              插入点
            </button>
            <button type="button" disabled={!hasHandle} onClick={handleDeleteVertex}>
              删除点
            </button>
            <button type="button" disabled={!hasHandle} onClick={handleToggleCorner}>
              圆角/尖角
            </button>
            <button type="button" disabled={!selectedPiece} onClick={() => handleMirror('vertical')}>
              左右镜像
            </button>
            <button type="button" disabled={!selectedPiece} onClick={() => handleMirror('horizontal')}>
              上下镜像
            </button>
            <button type="button" disabled={!canUndo(history)} onClick={handleUndoDocument}>
              撤销
            </button>
            <button type="button" disabled={!canRedo(history)} onClick={handleRedoDocument}>
              重做
            </button>
            <label className="toggle">
              <input
                type="checkbox"
                checked={snap !== null}
                onChange={(event) => setSnap(event.target.checked ? SNAP_STEP : null)}
              />
              网格吸附 {SNAP_STEP}mm
            </label>
            <label className="toggle">
              <input
                type="checkbox"
                checked={showRuler}
                onChange={(event) => setShowRuler(event.target.checked)}
              />
              标尺
            </label>
          </div>

          <div className="tools piece-tools">
            {garmentDocument.pieces.map((piece) => (
              <button
                key={piece.id}
                type="button"
                className={selection?.pieceId === piece.id ? 'active' : undefined}
                onClick={() => setSelection({ pieceId: piece.id, handle: null })}
              >
                {piece.name}
              </button>
            ))}
            {garmentDocument.pieces.length === 0 && <span className="hint">还没有版片</span>}
            <span className="tool-count">未配对边 {unpaired.length}</span>
          </div>

          <div className="tools piece-actions">
            <input
              key={selectedPiece?.id ?? 'none'}
              className="name-input"
              placeholder="版片名称"
              defaultValue={selectedPiece?.name ?? ''}
              disabled={!selectedPiece}
              onKeyDown={(event) => {
                if (event.key === 'Enter') handleRenamePiece(event.currentTarget.value)
              }}
              onBlur={(event) => {
                if (selectedPiece && event.currentTarget.value !== selectedPiece.name) {
                  handleRenamePiece(event.currentTarget.value)
                }
              }}
            />
            <button type="button" disabled={!selectedPiece} onClick={handleDuplicatePiece}>
              复制版片
            </button>
            <button type="button" disabled={!selectedPiece} onClick={handleDeletePiece}>
              删除版片
            </button>
            <button type="button" onClick={handleLoadDemo}>
              载入示例 T 恤
            </button>
            <button
              type="button"
              disabled={garmentDocument.pieces.length === 0}
              onClick={handleExportSvg}
            >
              导出 SVG
            </button>
          </div>

          <div className="tools structure-tools">
            {structureTools.map((item) => (
              <button
                key={item.value}
                type="button"
                className={structureTool === item.value ? 'active' : undefined}
                title={item.hint}
                onClick={() => handleStructureToolChange(item.value)}
              >
                {item.label}
              </button>
            ))}
            <label className="toggle">
              缝份
              <input
                type="number"
                min={0}
                step={1}
                className="width-input"
                disabled={!selectedPiece}
                value={allowanceWidth}
                onChange={(event) => applySeamAllowance(Number(event.target.value), allowanceVisible)}
              />
              mm
            </label>
            <label className="toggle">
              <input
                type="checkbox"
                disabled={!selectedPiece}
                checked={allowanceVisible}
                onChange={(event) => applySeamAllowance(allowanceWidth, event.target.checked)}
              />
              参与 3D
            </label>
          </div>

          <div className="info-panel">
            <div className="info-block">
              <span className="info-title">缝合关系</span>
              {(garmentDocument.seams ?? []).length === 0 ? (
                <span className="hint">暂无，用「缝合」工具点两条边</span>
              ) : (
                (garmentDocument.seams ?? []).map((seam) => (
                  <span key={seam.id} className="seam-row">
                    {edgeLabel(garmentDocument, seam.a)} ↔ {edgeLabel(garmentDocument, seam.b)}
                    {seam.reversed ? '（反向）' : ''}
                    <button type="button" onClick={() => handleRemoveSeam(seam.id)}>
                      删除
                    </button>
                  </span>
                ))
              )}
            </div>
            <div className="info-block">
              <span className="info-title">未配对边</span>
              {unpaired.length === 0 ? (
                <span className="hint">全部已配对</span>
              ) : (
                <span>
                  {unpaired.length} 条：{groupUnpaired(unpaired)}
                </span>
              )}
            </div>
          </div>

          <DraftCanvas
            pieces={displayDocument.pieces}
            annotations={displayDocument.annotations ?? []}
            overlays={overlays}
            draft={draft}
            selection={selection}
            snap={snap}
            showRuler={showRuler}
            viewport={viewport}
            structureHandles={structureHandles}
            onStructurePoint={structureTool === 'none' ? undefined : handleStructurePoint}
            onMoveStructureHandle={handleMoveStructureHandle}
            onEndStructureHandle={handleEndStructureHandle}
            onViewportChange={setViewport}
            onPoint={handlePoint}
            onClose={handleClose}
            onSelect={setSelection}
            onMoveHandle={handleMoveHandle}
            onEndHandle={handleEndHandle}
          />

          <footer className={`notice ${footer.kind}`}>{footer.text}</footer>
        </section>

        <section className="preview-pane">
          <EngineCanvas camera={{ position: [0, 0, 8], fov: 45 }}>
            <GarmentPreview
              document={previewDocument}
              mode={mode}
              selectedPieceId={selection?.pieceId ?? null}
              onSelectPiece={(pieceId) =>
                setSelection({ pieceId, handle: null })
              }
              onWarnings={setPreviewWarnings}
              onInspect={setInspection}
            />
          </EngineCanvas>
          <div className="preview-modes">
            {modes.map((item) => (
              <button
                key={item.value}
                type="button"
                className={mode === item.value ? 'active' : undefined}
                onClick={() => setMode(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="preview-hint">
            {previewWarnings.length > 0 ? (
              <span className="preview-warning">{previewWarnings.join(' · ')}</span>
            ) : structureTool !== 'none' ? (
              structureToolHints[structureTool]
            ) : selectedPiece ? (
              `已选中 ${selectedPiece.name}：拖动手柄改点`
            ) : (
              `${activeTool?.label}：${activeTool?.hint}`
            )}
          </div>
          <div className="measure-panel">
            {inspection && (
              <>
                <span className="hint">
                  实测：衣长 {Math.round(inspection.measurements.length)}mm · 胸围{' '}
                  {Math.round(inspection.measurements.bust)}mm · 袖长{' '}
                  {Math.round(inspection.measurements.sleeve)}mm · 摆围{' '}
                  {Math.round(inspection.measurements.hem)}mm
                </span>
                {inspection.comparisons.length === 0 ? (
                  <span className="hint">
                    用「{Object.values(MEASUREMENT_LABELS).join(' / ')}」命名尺寸标注即可与实测对比
                  </span>
                ) : (
                  inspection.comparisons.map((row, index) => (
                    <span
                      key={`${row.label}-${index}`}
                      className={row.delta === 0 ? 'measure ok' : 'measure warn'}
                    >
                      {row.label} 实测 {Math.round(row.measured)} / 标注{' '}
                      {Math.round(row.annotated)}（
                      {row.delta === 0
                        ? '一致'
                        : `${row.delta > 0 ? '+' : ''}${row.delta.toFixed(0)}mm`}
                      ）
                    </span>
                  ))
                )}
              </>
            )}
          </div>
        </section>
      </div>
    </EngineProvider>
  )
}

const structureToolHints: Record<Exclude<StructureTool, 'none'>, string> = {
  dart: '省道：点左端 → 右端 → 顶点，橙色手柄可拖动',
  'internal-line': '内部线：点起点 → 终点，紫色手柄可拖动',
  notch: '剪口：在选中版片的轮廓上点击',
  dimension: '尺寸标注：点起点 → 终点，绿色手柄可拖动',
  seam: '缝合：点一条边 → 再点另一条边，橙色箭头表示方向',
}

/** 结构工具的多步点击提示。 */
function structureHint(tool: Exclude<StructureTool, 'none'>, taken: number): string {
  if (tool === 'seam') return '再点另一条边建立缝合关系'
  if (tool === 'dart') {
    return taken === 1 ? '已取省道左端，点右端' : '已取右端，点省道顶点'
  }
  if (tool === 'internal-line') return '已取内部线起点，点终点'
  return '已取标注起点，点终点'
}

/** 根据草稿状态给出下一步提示。 */
function draftHint(draft: DraftState): string {
  if (draft.pending) {
    return draft.pending.tool === 'quadratic'
      ? '已取控制点，再点一次确定贝塞尔终点'
      : '已取圆心，再点一次确定圆弧终点'
  }
  return '轮廓未闭合：点击起点或按「闭合版片」闭合'
}
