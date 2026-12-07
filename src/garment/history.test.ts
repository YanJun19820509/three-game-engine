import { describe, expect, it } from 'vitest'
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  redoHistory,
  undoHistory,
} from './index'

describe('撤销重做历史', () => {
  it('压入新状态后可撤销，撤销后可重做', () => {
    const history = pushHistory(pushHistory(createHistory('a'), 'b'), 'c')

    expect(canUndo(history)).toBe(true)
    expect(canRedo(history)).toBe(false)

    const undone = undoHistory(history)
    expect(undone.present).toBe('b')
    expect(canRedo(undone)).toBe(true)

    const redone = redoHistory(undone)
    expect(redone.present).toBe('c')
  })

  it('撤销后再压入新状态会丢弃重做分支', () => {
    const history = undoHistory(pushHistory(createHistory('a'), 'b'))
    const branched = pushHistory(history, 'c')

    expect(branched.present).toBe('c')
    expect(canRedo(branched)).toBe(false)
    expect(undoHistory(branched).present).toBe('a')
  })

  it('没有可撤销/可重做状态时保持原样', () => {
    const history = createHistory('a')

    expect(undoHistory(history)).toBe(history)
    expect(redoHistory(history)).toBe(history)
    expect(canUndo(history)).toBe(false)
    expect(canRedo(history)).toBe(false)
  })

  it('历史长度受上限约束，丢弃最旧状态', () => {
    let history = createHistory(0)
    for (let value = 1; value <= 5; value += 1) {
      history = pushHistory(history, value, 3)
    }

    expect(history.past).toEqual([2, 3, 4])
  })
})
