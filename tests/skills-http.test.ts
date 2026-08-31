import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { parseSkillsListQuery, SKILLS_ENDPOINT, toSkillsListResponse } from '../src/core/skills-http.ts'

describe('parseSkillsListQuery', () => {
  it('reads cwd and sessionId', () => {
    assert.deepEqual(parseSkillsListQuery('?cwd=/tmp/proj&sessionId=s1'), {
      workspacePath: '/tmp/proj',
      sessionId: 's1',
    })
  })

  it('ignores empty params', () => {
    assert.deepEqual(parseSkillsListQuery('cwd=&sessionId='), {})
    assert.deepEqual(parseSkillsListQuery(''), {})
  })
})

describe('toSkillsListResponse', () => {
  it('wraps rows and the enforcement probe', () => {
    const row = {
      name: 'foo',
      source: 'user-dsh',
      description: '',
      managed: true,
      state: { enabled: false, origin: 'global' as const },
    }
    assert.deepEqual(toSkillsListResponse([row], true), {
      ok: true,
      skills: [row],
      enforcementOk: true,
    })
  })
})

describe('SKILLS_ENDPOINT', () => {
  it('is the scoped plugin HTTP path', () => {
    assert.equal(SKILLS_ENDPOINT, '/plugins/@royenheart/dsh-plugin-skills-manager/skills')
  })
})
