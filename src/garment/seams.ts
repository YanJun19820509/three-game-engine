import type { Seam, SeamEdge } from './document'

/** 编译后的缝合关系：a/b 为两侧在网格顶点数组中的索引，松弛后逐点重合。 */
export interface CompiledSeam {
  id: string
  a: number[]
  b: number[]
}

export interface PieceVertexRange {
  base: number
  contourLength: number
  /** 文档采样轮廓索引 → 网格轮廓顶点索引（绕序归一可能反转）。 */
  indexMap: readonly number[]
}

/** 静态松弛的迭代次数；固定的有限次数保证结果确定。 */
const RELAX_PASSES = 8

/**
 * 对缝合关系做静态松弛：容差内把两侧对应顶点逐次取中点，使缝合边闭合。
 * 纯数据处理，无时间步、无重力，同输入结果确定。
 */
export function applySeams(
  positions: number[],
  coordinates: readonly number[],
  seams: readonly Seam[],
  ranges: ReadonlyMap<string, PieceVertexRange>,
): CompiledSeam[] {
  const pairs = seams.map((seam) => {
    const a = edgeIndices(seam.a, ranges, false)
    const b = edgeIndices(seam.b, ranges, seam.reversed === true)

    if (a.length !== b.length) {
      throw new Error(`缝合 ${seam.id}：两侧顶点数不一致（${a.length} 与 ${b.length}）`)
    }

    // 容差按版片 2D 长度判定，避免受贴附曲面的弦长影响
    const difference = Math.abs(
      polylineLength(coordinates, a) - polylineLength(coordinates, b),
    )
    if (difference > seam.tolerance) {
      throw new Error(
        `缝合 ${seam.id}：两侧长度差 ${difference.toFixed(2)}mm 超出容差 ${seam.tolerance}mm`,
      )
    }

    return { id: seam.id, a, b }
  })

  for (let pass = 0; pass < RELAX_PASSES; pass += 1) {
    for (const { a, b } of pairs) {
      for (let i = 0; i < a.length; i += 1) {
        for (let axis = 0; axis < 3; axis += 1) {
          const midpoint = (positions[a[i] * 3 + axis] + positions[b[i] * 3 + axis]) / 2
          positions[a[i] * 3 + axis] = midpoint
          positions[b[i] * 3 + axis] = midpoint
        }
      }
    }
  }

  return pairs
}

function edgeIndices(
  edge: SeamEdge,
  ranges: ReadonlyMap<string, PieceVertexRange>,
  reversed: boolean,
): number[] {
  const range = ranges.get(edge.pieceId)
  if (!range) throw new Error(`缝合引用了不存在的版片：${edge.pieceId}`)

  const count = range.contourLength
  const delta = (edge.endVertex - edge.startVertex + count) % count
  // 起点终点重合表示绕整圈，否则跨度是「段数 + 1」个顶点
  const span = delta === 0 ? count : delta + 1
  const indices: number[] = []
  for (let offset = 0; offset < span; offset += 1) {
    const vertex = (((edge.startVertex + offset) % count) + count) % count
    indices.push(range.base + range.indexMap[vertex])
  }

  return reversed ? [...indices].reverse() : indices
}

/** 按 2D 版片坐标计算折线长度（coordinates 为每顶点 xy 连续存放）。 */
function polylineLength(coordinates: readonly number[], indices: readonly number[]): number {
  let length = 0
  for (let i = 0; i < indices.length - 1; i += 1) {
    length += Math.hypot(
      coordinates[indices[i] * 2] - coordinates[indices[i + 1] * 2],
      coordinates[indices[i] * 2 + 1] - coordinates[indices[i + 1] * 2 + 1],
    )
  }
  return length
}
