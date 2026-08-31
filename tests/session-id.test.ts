import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { sessionIdOf } from '../src/core/session-id.ts'

describe('sessionIdOf', () => {
  it('prefers an informational sessionId when a harness forwards one', () => {
    assert.equal(sessionIdOf({ sessionId: 's1', scope: { id: 'agent-s1' } }), 's1')
  })

  it('falls back to the live agent scope id', () => {
    assert.equal(sessionIdOf({ scope: { id: 's1' } }), 's1')
  })

  it('ignores empty or non-string session ids', () => {
    assert.equal(sessionIdOf({ sessionId: '', scope: { id: 's1' } }), 's1')
    assert.equal(sessionIdOf({ sessionId: 7, scope: { id: 's1' } }), 's1')
  })

  it('resolves to undefined for preset standing keys and viewless lookups', () => {
    assert.equal(sessionIdOf({ scope: { agentPreset: 'standard' } }), undefined)
    assert.equal(sessionIdOf({ cwd: '/workspace' }), undefined)
    assert.equal(sessionIdOf(undefined), undefined)
  })
})
