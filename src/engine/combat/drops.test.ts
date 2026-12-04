import { describe, expect, it } from 'vitest'
import { rollDrops } from './drops'

describe('掉落表', () => {
  it('按几率过滤并按数量产出', () => {
    const samples = [0.1, 0.9]
    let index = 0
    const rng = () => samples[index++]

    const stacks = rollDrops(
      [
        { id: 'coin', chance: 1, count: 3 },
        { id: 'gem', chance: 0.5 },
        { id: 'key', chance: 0.3 },
      ],
      rng,
    )

    expect(stacks).toEqual([
      { id: 'coin', count: 3 },
      { id: 'gem', count: 1 },
    ])
  })

  it('几率 0 必不掉，几率 1 必掉，数量至少 1', () => {
    const stacks = rollDrops(
      [
        { id: 'never', chance: 0 },
        { id: 'always', chance: 1, count: 0 },
      ],
      () => 0,
    )

    expect(stacks).toEqual([{ id: 'always', count: 1 }])
  })

  it('空表返回空结果', () => {
    expect(rollDrops([], () => 0.5)).toEqual([])
  })
})
