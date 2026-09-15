/**
 * Scripted host state for the client-fixture project.
 *
 * The shape mirrors the documented contracts the plugin's browser half consumes
 * (see the plugin README "Notable official seams" and `src/core/skills-http.ts`,
 * `src/core/overrides-rpc.ts`, `src/core/scope.ts`). It is deliberately a plain
 * data object: specs mutate it through `POST /__harness/scenario` before the
 * page loads, so a scenario is fully determined before the first render.
 */

/** One row of `GET /api/skills-manager/skills`. */
export interface SkillRow {
  readonly name: string
  /** One of the plugin's managed source ids (`user-agents`, `project-dsh`, ...) or an ignored id. */
  readonly source: string
  readonly description: string
}

/** The `skills-manager` settings section (raw, undecoded, as settings.yaml stores it). */
export interface Section {
  global?: Record<string, boolean>
  workspaces?: Record<string, Record<string, boolean>>
  sessions?: Record<string, Record<string, boolean>>
}

/** A workspace row as `ctx.workspaces.list.getSnapshot()` exposes it. */
export interface WorkspaceItem {
  readonly workspaceId: string
  readonly path: string
  readonly title: string
}

/** A session row as `ctx.sessions.list.getSnapshot()` exposes it. */
export interface SessionItem {
  readonly cwd?: string
}

/** Everything a scenario can script. */
export interface Scenario {
  /** Section the settings scope starts from. */
  settings: Section
  /** `ready` serves the section; `unavailable` forces the RPC fallback path. */
  settingsStatus: 'ready' | 'unavailable'
  /** When false the plugin Fetch route answers 404 and the client falls back to the Remote. */
  listRouteAvailable: boolean
  /** Value of the host enforcement probe in the Fetch response. */
  enforcementOk: boolean
  /** Catalog returned by the plugin Fetch route. */
  skills: readonly SkillRow[]
  /** Catalog returned by the session-addressed `ctx.remote.skills.list` fallback (no `source`). */
  remoteSkills: readonly { name: string; description: string }[]
  /** When false `/skills-manager` RPC calls fail (settings scope unavailable + no fallback). */
  rpcAvailable: boolean
  workspaces: readonly WorkspaceItem[]
  sessions: { current?: string; byId: Record<string, SessionItem> }
}

/** Deterministic default: two global sources, one project source, one ignored source. */
export const DEFAULT_SCENARIO: Scenario = {
  settings: {},
  settingsStatus: 'ready',
  listRouteAvailable: true,
  enforcementOk: true,
  skills: [
    { name: 'alpha', source: 'user-agents', description: 'Alpha skill for e2e' },
    { name: 'beta', source: 'project-agents', description: 'Beta skill for e2e' },
    { name: 'gamma', source: 'user-dsh', description: 'Gamma skill for e2e' },
    { name: 'zeta', source: 'bundled', description: 'Unmanaged skill' },
  ],
  remoteSkills: [{ name: 'alpha', description: 'Alpha skill for e2e' }],
  rpcAvailable: true,
  workspaces: [{ workspaceId: 'ws-1', path: '/tmp/e2e-ws-one', title: 'e2e-ws-one' }],
  sessions: { current: 'sess-1', byId: { 'sess-1': { cwd: '/tmp/e2e-ws-one' } } },
}

/**
 * Deep-clone a scenario so a spec cannot mutate the shared default in place.
 *
 * @param scenario - scenario to copy.
 * @returns an independent deep copy.
 */
export function cloneScenario(scenario: Scenario): Scenario {
  return JSON.parse(JSON.stringify(scenario)) as Scenario
}

/** Interaction record the specs assert against, written by the scripted host. */
export interface Journal {
  /** Raw query strings of every `GET /api/skills-manager/skills`. */
  listRequests: string[]
  /** Every settings-scope write (`{ field, value }`). */
  settingsWrites: { field: string; value: unknown }[]
  /** Every settings-scope unset field name. */
  settingsUnsets: string[]
  /** Every `connection.rpc.call(channel, endpoint, payload)`. */
  rpcCalls: { endpoint: string; payload: unknown }[]
}

/** @returns an empty journal. */
export function emptyJournal(): Journal {
  return { listRequests: [], settingsWrites: [], settingsUnsets: [], rpcCalls: [] }
}
