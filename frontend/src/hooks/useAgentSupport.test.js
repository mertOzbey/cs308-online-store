import { describe, expect, it } from 'vitest'
import { formatWaitDuration, unreadCount } from './useAgentSupport.js'

describe('formatWaitDuration', () => {
  it('formats sub-hour and multi-hour waits', () => {
    const now = Date.parse('2026-12-29T12:00:00.000Z')
    expect(formatWaitDuration('2026-12-29T11:59:30.000Z', now)).toBe('under 1 min')
    expect(formatWaitDuration('2026-12-29T11:30:00.000Z', now)).toBe('30 min')
    expect(formatWaitDuration('2026-12-29T09:15:00.000Z', now)).toBe('2 h 45 min')
  })
})

describe('unreadCount', () => {
  it('counts only owner messages after the last seen sequence', () => {
    const conversation = { status: 'claimed' }
    const messages = [
      { sequence: 1, sender: 'owner' },
      { sequence: 2, sender: 'agent' },
      { sequence: 3, sender: 'owner' },
    ]
    expect(unreadCount(conversation, messages, 1)).toBe(1)
    expect(unreadCount({ status: 'closed' }, messages, 0)).toBe(0)
  })
})