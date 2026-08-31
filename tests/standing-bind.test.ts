import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { shouldRebindStanding, staleStandingIds } from '../src/core/standing-bind.ts'

describe('shouldRebindStanding', () => {
  it('rebinds when nothing is bound yet', () => {
    const next = { agentPreset: 'standard' }
    assert.equal(shouldRebindStanding(undefined, next), true)
  })

  it('keeps the bind when the standing key is the same object', () => {
    const key = { agentPreset: 'standard' }
    assert.equal(shouldRebindStanding(key, key), false)
  })

  it('rebinds when remount minted a new key object', () => {
    const previous = { agentPreset: 'standard' }
    const next = { agentPreset: 'standard' }
    assert.equal(shouldRebindStanding(previous, next), true)
  })
})

describe('staleStandingIds', () => {
  it('drops ids that left the roster and keeps the rest', () => {
    assert.deepEqual(staleStandingIds(['standard', 'code', 'gone'], ['standard', 'opencode-omo']), ['code', 'gone'])
  })

  it('returns nothing when every bind is still on the roster', () => {
    assert.deepEqual(staleStandingIds(['standard'], ['standard', 'code']), [])
  })
})
