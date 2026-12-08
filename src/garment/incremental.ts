import { createBodyProxy } from './body'
import {
  assembleGarment,
  compilePieceBlock,
  type CompileOptions,
  type GarmentMesh,
  type PieceBlock,
} from './compile'
import type { GarmentDocument } from './document'

/** 编译缓存：体型、渲染模式与各版片的编译块。 */
export interface CompileCache {
  readonly body: GarmentDocument['body']
  readonly flat: boolean
  readonly blocks: ReadonlyMap<string, PieceBlock>
}

export interface IncrementalCompileResult {
  readonly mesh: GarmentMesh
  readonly cache: CompileCache
  /** 本次重新三角化的版片 ID；只改缝合或版片顺序不会触发重建。 */
  readonly rebuilt: readonly string[]
}

/**
 * 增量编译：版片对象引用未变就复用其编译块，只重建改动过的版片。
 * 拼装与缝合松弛每次统一执行，保证结果与整衣重建逐字节一致。
 */
export function compileIncremental(
  document: GarmentDocument,
  cache: CompileCache | null = null,
  options: CompileOptions = {},
): IncrementalCompileResult {
  const flat = options.flat === true
  const reusable = cache && cache.body === document.body && cache.flat === flat ? cache.blocks : null
  const blocks = new Map<string, PieceBlock>()
  const ordered: PieceBlock[] = []
  const rebuilt: string[] = []
  let proxy: ReturnType<typeof createBodyProxy> | null = null

  for (const piece of document.pieces) {
    const cached = reusable?.get(piece.id)
    if (cached && cached.piece === piece) {
      blocks.set(piece.id, cached)
      ordered.push(cached)
      continue
    }

    proxy ??= createBodyProxy(document.body)
    const block = compilePieceBlock(piece, proxy, options)
    blocks.set(piece.id, block)
    ordered.push(block)
    rebuilt.push(piece.id)
  }

  return {
    mesh: assembleGarment(ordered, document),
    cache: { body: document.body, flat, blocks },
    rebuilt,
  }
}

/** 性能预算：30 版片 / 5 万三角面，局部重建 100ms、整体重建 1000ms。 */
export const COMPILE_BUDGET = {
  maxPieces: 30,
  maxTriangles: 50_000,
  localMs: 100,
  fullMs: 1000,
} as const

export interface CompileStats {
  readonly pieceCount: number
  readonly triangleCount: number
  readonly rebuiltPieces: number
  readonly elapsedMs: number
}

/** 超出规模或耗时预算时返回可见告警文案；未超预算返回空数组。 */
export function budgetWarnings(stats: CompileStats): string[] {
  const warnings: string[] = []

  if (stats.pieceCount > COMPILE_BUDGET.maxPieces) {
    warnings.push(`版片数量 ${stats.pieceCount} 超过预算 ${COMPILE_BUDGET.maxPieces}`)
  }
  if (stats.triangleCount > COMPILE_BUDGET.maxTriangles) {
    warnings.push(`三角面 ${stats.triangleCount} 超过预算 ${COMPILE_BUDGET.maxTriangles}`)
  }

  const full = stats.rebuiltPieces >= stats.pieceCount
  const limit = full ? COMPILE_BUDGET.fullMs : COMPILE_BUDGET.localMs
  if (stats.elapsedMs > limit) {
    warnings.push(
      `${full ? '整体' : '局部'}重建 ${Math.round(stats.elapsedMs)}ms 超过预算 ${limit}ms`,
    )
  }

  return warnings
}
