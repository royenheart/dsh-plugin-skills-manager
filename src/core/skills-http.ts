/**
 * Plugin Fetch list surface: query parsing and JSON shape.
 * The browser fetches this instead of extending the first-party
 * `ctx.remote.skills` catalog, which is session-addressed and carries no
 * `source`.
 */

import type { ResolvedSkillState, ScopeView } from './scope.ts'

/**
 * GET /api/skills-manager/skills
 *
 * Registered through `ctx.connection.fetch`, so the route lives below the
 * same `/api` prefix that applies dsh's Host/Origin trust fence and browser
 * authentication to every request.
 */
export const SKILLS_ENDPOINT = '/api/skills-manager/skills'

/** One row returned to the management panel. */
export interface SkillListRow {
  readonly name: string
  readonly source: string
  readonly description: string
  readonly managed: boolean
  readonly state: ResolvedSkillState
}

/** JSON body of a successful list response. */
export interface SkillsListResponse {
  readonly ok: true
  readonly skills: readonly SkillListRow[]
  /**
   * False when a global/workspace disable is still model-invocable on the
   * standing catalog (enforcement did not win this view). Session-only views
   * report true once at least one standing bind is live — the live agent
   * lookup uses Agent scope, which this standing snapshot cannot prove.
   */
  readonly enforcementOk: boolean
}

/** Parse `cwd` / `sessionId` search params into a scope view. */
export function parseSkillsListQuery(search: string): ScopeView {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const cwd = params.get('cwd')
  const sessionId = params.get('sessionId')
  return {
    ...(cwd !== null && cwd !== '' ? { workspacePath: cwd } : {}),
    ...(sessionId !== null && sessionId !== '' ? { sessionId } : {}),
  }
}

/** Build the JSON body the client panel consumes. */
export function toSkillsListResponse(
  skills: readonly SkillListRow[],
  enforcementOk: boolean,
): SkillsListResponse {
  return { ok: true, skills, enforcementOk }
}
