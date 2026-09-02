import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  applyOverridesRequest,
  OVERRIDES_CHANNEL,
  OVERRIDES_ENDPOINTS,
  parseOverridesApplyRequest,
  parseOverridesResetRequest,
  parseScopeId,
  resetScopeRequest,
} from '../src/core/overrides-rpc.ts'
import { EMPTY_STORE, withOverride, type SkillStateStoreData } from '../src/core/scope.ts'

function storeWithGlobal(name: string, enabled: boolean): SkillStateStoreData {
  return withOverride(EMPTY_STORE, { kind: 'global' }, name, enabled)
}

describe('OVERRIDES_CHANNEL', () => {
  it('is a single-segment logical channel', () => {
    assert.equal(OVERRIDES_CHANNEL, '/skills-manager')
    assert.match(OVERRIDES_CHANNEL, /^\/[A-Za-z0-9._~-]+$/)
  })

  it('declares get/apply/reset endpoints', () => {
    assert.equal(OVERRIDES_ENDPOINTS.get, 'overrides/get')
    assert.equal(OVERRIDES_ENDPOINTS.apply, 'overrides/apply')
    assert.equal(OVERRIDES_ENDPOINTS.reset, 'overrides/reset')
  })
})

describe('parseScopeId', () => {
  it('accepts the three scope kinds', () => {
    assert.deepEqual(parseScopeId({ kind: 'global' }), { kind: 'global' })
    assert.deepEqual(parseScopeId({ kind: 'workspace', key: '/srv' }), { kind: 'workspace', key: '/srv' })
    assert.deepEqual(parseScopeId({ kind: 'session', key: 'sess-1' }), { kind: 'session', key: 'sess-1' })
  })

  it('rejects malformed or unknown scopes', () => {
    assert.equal(parseScopeId(undefined), undefined)
    assert.equal(parseScopeId(null), undefined)
    assert.equal(parseScopeId('global'), undefined)
    assert.equal(parseScopeId({ kind: 'other' }), undefined)
    assert.equal(parseScopeId({ kind: 'workspace' }), undefined)
    assert.equal(parseScopeId({ kind: 'workspace', key: '' }), undefined)
    assert.equal(parseScopeId({ kind: 'session', key: 1 }), undefined)
  })
})

describe('parseOverridesApplyRequest', () => {
  it('accepts set, clear, or both', () => {
    assert.deepEqual(
      parseOverridesApplyRequest({ scope: { kind: 'global' }, set: { pdf: false } }),
      { scope: { kind: 'global' }, set: { pdf: false } },
    )
    assert.deepEqual(
      parseOverridesApplyRequest({ scope: { kind: 'global' }, clear: ['pdf'] }),
      { scope: { kind: 'global' }, clear: ['pdf'] },
    )
    assert.deepEqual(
      parseOverridesApplyRequest({ scope: { kind: 'session', key: 's' }, set: { pdf: true }, clear: ['x'] }),
      { scope: { kind: 'session', key: 's' }, set: { pdf: true }, clear: ['x'] },
    )
  })

  it('rejects invalid skill names and non-boolean values', () => {
    assert.equal(parseOverridesApplyRequest({ scope: { kind: 'global' }, set: { 'Bad Name': true } }), undefined)
    assert.equal(parseOverridesApplyRequest({ scope: { kind: 'global' }, set: { pdf: 1 } }), undefined)
    assert.equal(parseOverridesApplyRequest({ scope: { kind: 'global' }, clear: ['Bad Name'] }), undefined)
    assert.equal(parseOverridesApplyRequest({ scope: { kind: 'global' }, clear: 'pdf' }), undefined)
  })

  it('rejects requests that neither set nor clear', () => {
    assert.equal(parseOverridesApplyRequest({ scope: { kind: 'global' } }), undefined)
    assert.equal(parseOverridesApplyRequest({ scope: { kind: 'global' }, set: {} }), undefined)
  })
})

describe('parseOverridesResetRequest', () => {
  it('accepts a valid scope', () => {
    assert.deepEqual(parseOverridesResetRequest({ scope: { kind: 'global' } }), { scope: { kind: 'global' } })
  })

  it('rejects missing or invalid scopes', () => {
    assert.equal(parseOverridesResetRequest(undefined), undefined)
    assert.equal(parseOverridesResetRequest({}), undefined)
    assert.equal(parseOverridesResetRequest({ scope: { kind: 'session' } }), undefined)
  })
})

describe('applyOverridesRequest', () => {
  it('sets and clears names in one scope', () => {
    const initial = withOverride(
      withOverride(storeWithGlobal('pdf', false), { kind: 'global' }, 'x', false),
      { kind: 'global' },
      'keep',
      false,
    )
    const next = applyOverridesRequest(initial, {
      scope: { kind: 'global' },
      set: { pdf: true, added: false },
      clear: ['x'],
    })
    assert.equal(next.global.get('pdf'), true)
    assert.equal(next.global.get('added'), false)
    assert.equal(next.global.has('x'), false)
    assert.equal(next.global.get('keep'), false)
  })

  it('does not mutate the input store', () => {
    const initial = storeWithGlobal('pdf', false)
    const next = applyOverridesRequest(initial, {
      scope: { kind: 'global' },
      set: { pdf: true },
    })
    assert.equal(initial.global.get('pdf'), false)
    assert.equal(next.global.get('pdf'), true)
  })
})

describe('resetScopeRequest', () => {
  it('clears a global scope', () => {
    const initial = withOverride(storeWithGlobal('pdf', false), { kind: 'global' }, 'x', true)
    const next = resetScopeRequest(initial, { kind: 'global' })
    assert.equal(next.global.size, 0)
  })

  it('removes one workspace or session entry only', () => {
    const initial = withOverride(
      withOverride(EMPTY_STORE, { kind: 'workspace', key: '/a' }, 'pdf', false),
      { kind: 'workspace', key: '/b' },
      'pdf',
      false,
    )
    const next = resetScopeRequest(initial, { kind: 'workspace', key: '/a' })
    assert.equal(next.workspaces.has('/a'), false)
    assert.equal(next.workspaces.get('/b')?.get('pdf'), false)
  })
})
