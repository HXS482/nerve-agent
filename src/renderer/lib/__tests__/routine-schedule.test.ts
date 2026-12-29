import { describe, expect, it } from 'vitest'
import { upcomingRuns } from '../routine-schedule'

describe('routine schedule timeline', () => {
  it('单次提醒只返回一次未来触发点', () => {
    expect(upcomingRuns('at:500', 100, 8)).toEqual([500])
    expect(upcomingRuns('at:50', 100, 8)).toEqual([])
  })
})
