import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { remoteValue } from '../src/core/remote-result.ts'

describe('remoteValue', () => {
  it('unwraps a successful answer', () => {
    assert.deepEqual(remoteValue({ ok: true, value: { skills: [] } }), { skills: [] })
  })

  it('drops a refused answer', () => {
    assert.equal(
      remoteValue({ ok: false, error: { code: 'gateway/internal', message: 'boom' } }),
      undefined,
    )
  })

  it('passes a bare value through', () => {
    const value = { ns: 'skills-manager', value: {}, revision: 3 }
    assert.equal(remoteValue(value), value)
  })

  it('treats an absent answer as missing', () => {
    assert.equal(remoteValue(undefined), undefined)
  })
})
