/**
 * Host plugin for the skills manager.
 *
 * Provides `ctx.skillManager` — the scoped enable/disable registry with the
 * session > workspace > global override relationship — and registers:
 *
 *   1. a `skills-manager` settings namespace holding ALL scopes' overrides
 *      (global / workspaces / sessions), so the browser reads and writes them
 *      through the existing settings transport;
 *   2. a skill provider on each agent-preset standing layer (same layer as
 *      that preset's filesystem provider, rank 50) so disabled skills drop
 *      out of the model catalog and human `/name` invocation;
 *   3. an exact Fetch list route on Connection's authenticated `/api` channel
 *      that the browser fetches (host `ctx.skills.list` already exposes
 *      `source` and `{ cwd }`; no first-party RPC extension).
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { SkillCandidate, SkillDefinition, SkillProvider, SkillProviderControl } from '@deepseek-ai/dsh-skill'
import { createScope } from '@deepseek-ai/dsh-scope'
// Type-only: pulls `ctx.settings` into the Context merge for this program.
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'

import {
  disabledSkillNames,
  explicitOverrides,
  resolveSkillState,
  withOverride,
  withoutOverride,
  type ResolvedSkillState,
  type ScopeId,
  type ScopeView,
  type SkillStateStoreData,
} from './core/scope.ts'
import { isManagedSource } from './core/skill-filter.ts'
import { sessionIdOf } from './core/session-id.ts'
import { shouldRebindStanding, staleStandingIds } from './core/standing-bind.ts'
import {
  parseSkillsListQuery,
  SKILLS_ENDPOINT,
  toSkillsListResponse,
} from './core/skills-http.ts'
import {
  fromStoreData,
  normalizeSection,
  SETTINGS_NAMESPACE,
  toStoreData,
} from './core/settings-schema.ts'
import {
  applyOverridesRequest,
  OVERRIDES_CHANNEL,
  OVERRIDES_ENDPOINTS,
  parseOverridesApplyRequest,
  parseOverridesResetRequest,
  resetScopeRequest,
  type OverridesRpcResult,
} from './core/overrides-rpc.ts'

export { sessionIdOf } from './core/session-id.ts'
export { SKILLS_ENDPOINT } from './core/skills-http.ts'

/** Rank used by enforcement block candidates. Must beat the filesystem
 * provider's project/user ranks (100-500) so a block wins within one layer. */
export const ENFORCE_RANK = 50

/** Provider name registered on `ctx.skills` for enforcement blocks. */
export const ENFORCE_PROVIDER = 'skills-manager'

export interface Config {
  /** Provider name used for enforcement blocks on `ctx.skills`. */
  providerName?: string
  /** Rank for enforcement blocks (default ENFORCE_RANK). */
  enforceRank?: number
}

/** A resolved skill row as consumed by the client UI. */
export interface ResolvedSkillRow {
  readonly name: string
  readonly source: string
  readonly description: string
  readonly managed: boolean
  readonly state: ResolvedSkillState
}

interface StandingBind {
  readonly key: object
  readonly dispose: () => void
}

interface AgentPresetsFace {
  list(): Promise<readonly { id: string; broken?: string }[]>
  standingKeyFor(id?: string): Promise<object>
}

/** Minimal structural faces for the connection registries the plugin consumes. */
interface ConnectionFetchRoute {
  readonly path: string
  readonly methods: readonly ('GET' | 'HEAD' | 'POST')[]
  readonly requestBody: 'buffered' | 'streaming'
  readonly fetch: (request: Request) => Promise<Response>
}

interface ConnectionFaces {
  rpc?: {
    handle(channel: string, handler: (endpoint: string, payload: unknown) => Promise<OverridesRpcResult>): () => void
  }
  fetch?: {
    register(route: ConnectionFetchRoute): (() => void) | (() => Promise<void>)
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    skillManager: SkillManagerService
  }
}

export class SkillManagerService extends Service {
  static inject = ['skills', 'settings']

  private readonly providerName: string
  private readonly enforceRank: number

  private store: SkillStateStoreData = toStoreData({})
  private readonly listeners = new Set<() => void>()
  /** Invalidation controls from every live standing (or global fallback) bind. */
  private readonly providerControls = new Set<SkillProviderControl>()
  private readonly standingBinds = new Map<string, StandingBind>()
  private globalFallbackDispose: (() => void) | undefined
  private settingsScope?: {
    get(): unknown
    watch(cb: (next: unknown, prev: unknown) => void | Promise<void>): () => void
    replace(section: object): Promise<void>
  }

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'skillManager')
    this.providerName = config.providerName ?? ENFORCE_PROVIDER
    this.enforceRank = config.enforceRank ?? ENFORCE_RANK
  }

  async *[Service.init]() {
    const schema = Schema.object({
      global: Schema.dict(Schema.boolean()),
      workspaces: Schema.dict(Schema.dict(Schema.boolean())),
      sessions: Schema.dict(Schema.dict(Schema.boolean())),
    })
    // Registering the namespace is exposing it: the Web settings plane serves
    // every namespace `ctx.settings.describe()` answers, so no opt-in or dsh
    // patch is needed.
    const registerOptions = { applies: 'live' } as const
    this.settingsScope = this.ctx.settings.register(
      SETTINGS_NAMESPACE as SettingsNamespace,
      schema,
      registerOptions,
    )

    this.syncFromSettings()
    const unwatch = this.settingsScope.watch(() => {
      this.syncFromSettings()
      this.emit()
      void this.syncStandingBinds()
    })
    yield unwatch

    yield () => {
      this.disposeAllBinds()
    }

    await this.syncStandingBinds()

    // The browser list route is an exact Fetch route on the shared `/api`
    // channel: Connection applies the Host/Origin trust fence and browser
    // session authentication before dispatching, so the plugin owns no bare
    // webServer route of its own. Headless compositions without a connection
    // service have no browser to serve and skip it.
    const connection = this.ctx.get('connection') as ConnectionFaces | undefined
    if (connection?.fetch !== undefined) {
      const disposeRoute = connection.fetch.register({
        path: SKILLS_ENDPOINT,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: request => this.handleSkillsFetch(request),
      })
      yield disposeRoute
    }

    // Remote-browser persistence. `connection.rpc.handle` registers an
    // authenticated absolute channel prefix on the same carrier, so this is
    // the same trust boundary as the `/api` RPC — not an unauthenticated
    // webServer write route. Headless compositions without a connection
    // service skip the channel and keep the loopback settings-scope behavior.
    if (connection?.rpc !== undefined) {
      const disposeRpc = connection.rpc.handle(OVERRIDES_CHANNEL, (endpoint, payload) => {
        return this.handleOverridesRpc(endpoint, payload)
      })
      yield disposeRpc
    }
  }

  private makeProvider(): SkillProvider {
    return {
      name: this.providerName,
      // The registry forwards the viewing scope to providers at runtime (the
      // `scope` field on the borrowed options object) even though the public
      // `SkillLookupOptions` type only names `cwd`/`signal`. For an agent the
      // scope key IS the Agent, so `.id` is the session id.
      list: async (options) => this.listBlocks(options.cwd, sessionIdOf(options)),
      get: async (candidate) => this.blockDefinition(candidate),
    }
  }

  /**
   * Register enforcement on every mountable preset's standing layer, and
   * replace a bind when remount minted a new key object. Without agentPresets,
   * fall back to the host global layer (useless on web — filesystem is nearer —
   * but keeps headless/minimal compositions working).
   */
  async syncStandingBinds(): Promise<void> {
    const presets = this.ctx.get('agentPresets') as AgentPresetsFace | undefined
    if (presets === undefined) {
      this.ensureGlobalFallback()
      return
    }
    this.disposeGlobalFallback()

    let roster: readonly { id: string; broken?: string }[]
    try {
      roster = await presets.list()
    } catch (error) {
      this.ctx.logger.warn('skills-manager: preset list failed', error)
      this.ensureGlobalFallback()
      return
    }

    const ids = roster.filter(preset => preset.broken === undefined).map(preset => preset.id)
    for (const id of staleStandingIds([...this.standingBinds.keys()], ids)) {
      this.standingBinds.get(id)?.dispose()
      this.standingBinds.delete(id)
    }

    for (const id of ids) {
      try {
        const key = await presets.standingKeyFor(id)
        const bound = this.standingBinds.get(id)
        if (!shouldRebindStanding(bound?.key, key)) continue
        bound?.dispose()
        const minted = createScope(this.ctx, key)
        const skills = minted.ctx.get('skills') as { registerProvider: (create: (control: SkillProviderControl) => SkillProvider) => () => void } | undefined
        if (skills === undefined) {
          await minted.dispose()
          this.ctx.logger.warn(`skills-manager: no skills service on standing scope "${id}"`)
          continue
        }
        const unregister = skills.registerProvider((control) => {
          this.providerControls.add(control)
          control.signal.addEventListener('abort', () => { this.providerControls.delete(control) }, { once: true })
          return this.makeProvider()
        })
        this.standingBinds.set(id, {
          key,
          dispose: () => {
            unregister()
            void minted.dispose()
          },
        })
      } catch (error) {
        this.ctx.logger.warn(`skills-manager: standing bind failed for "${id}"`, error)
      }
    }

    if (this.standingBinds.size === 0) this.ensureGlobalFallback()
  }

  private ensureGlobalFallback(): void {
    if (this.globalFallbackDispose !== undefined) return
    this.globalFallbackDispose = this.ctx.skills.registerProvider((control) => {
      this.providerControls.add(control)
      control.signal.addEventListener('abort', () => { this.providerControls.delete(control) }, { once: true })
      return this.makeProvider()
    })
  }

  private disposeGlobalFallback(): void {
    this.globalFallbackDispose?.()
    this.globalFallbackDispose = undefined
  }

  private disposeAllBinds(): void {
    for (const bind of this.standingBinds.values()) bind.dispose()
    this.standingBinds.clear()
    this.disposeGlobalFallback()
  }

  private syncFromSettings() {
    this.store = toStoreData(normalizeSection(this.settingsScope?.get()))
  }

  private listBlocks(cwd?: string, sessionId?: string) {
    return this.disabledNamesFor(cwd, sessionId).map((name) => ({
      name,
      description: 'Disabled by skills-manager',
      whenToUse: undefined,
      invocation: { modelInvocable: false, userInvocable: false },
      source: 'custom',
      provider: this.providerName,
      rank: this.enforceRank,
      locator: name,
    }))
  }

  private blockDefinition(candidate: SkillCandidate): SkillDefinition {
    return {
      name: candidate.name,
      description: 'Disabled by skills-manager',
      invocation: { modelInvocable: false, userInvocable: false },
      source: 'custom',
      provider: this.providerName,
      content: '',
    }
  }

  /**
   * Every skill name currently disabled for the given view (session + workspace
   * + global). Delegates to the pure `disabledSkillNames` so the enforcement
   * predicate is unit-tested in isolation.
   */
  private disabledNamesFor(cwd?: string, sessionId?: string): string[] {
    return disabledSkillNames(this.store, { workspacePath: cwd, sessionId })
  }

  /** Default preset's standing scope key, when a preset roster is mounted. */
  private async standingScope(): Promise<object | undefined> {
    const presets = this.ctx.get('agentPresets') as AgentPresetsFace | undefined
    if (presets === undefined) return undefined
    try {
      return await presets.standingKeyFor()
    } catch {
      return undefined
    }
  }

  // ---- public API --------------------------------------------------------

  /**
   * List the discovered skills that this manager recognises (`.agents` + dsh
   * roots only), each with its resolved enable/disable state for `view`.
   * With no session to present, resolve the default preset's standing scope
   * so the web profile's per-preset filesystem layer is included (the host
   * global layer has no filesystem provider in web compositions).
   */
  async list(view: ScopeView = {}): Promise<ResolvedSkillRow[]> {
    await this.syncStandingBinds()
    const scope = await this.standingScope()
    const summaries = await this.ctx.skills.list({ cwd: view.workspacePath, scope })
    const rows: ResolvedSkillRow[] = []
    for (const summary of summaries) {
      rows.push({
        name: summary.name,
        source: summary.source,
        description: summary.description ?? '',
        managed: isManagedSource(summary.source),
        state: resolveSkillState(this.store, summary.name, view),
      })
    }
    rows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    return rows
  }

  /**
   * Whether global/workspace disables won on the standing catalog for `view`.
   * Session-only views return true once any standing bind is live.
   */
  async enforcementOk(view: ScopeView = {}): Promise<boolean> {
    await this.syncStandingBinds()
    if (this.standingBinds.size === 0 && this.globalFallbackDispose === undefined) return false
    if (view.sessionId !== undefined && view.workspacePath === undefined) return this.standingBinds.size > 0
    const scope = await this.standingScope()
    const summaries = await this.ctx.skills.list({ cwd: view.workspacePath, scope })
    const disabled = this.disabledNamesFor(view.workspacePath, view.sessionId)
    return disabled.every((name) => {
      const summary = summaries.find(entry => entry.name === name)
      return summary === undefined || summary.invocation.modelInvocable === false
    })
  }

  /** Resolve one skill's effective state for a view. */
  resolve(name: string, view: ScopeView = {}): ResolvedSkillState {
    return resolveSkillState(this.store, name, view)
  }

  /** Set (or clear, when `enabled` is undefined) one override in one scope. */
  async setState(scope: ScopeId, name: string, enabled: boolean | undefined): Promise<void> {
    this.store = enabled === undefined
      ? withoutOverride(this.store, scope, name)
      : withOverride(this.store, scope, name, enabled)
    await this.persistAll()
    this.emit()
  }

  /** Clear every override in one scope. */
  async reset(scope: ScopeId): Promise<void> {
    const overrides = explicitOverrides(this.store, scope)
    for (const name of overrides.keys()) {
      this.store = withoutOverride(this.store, scope, name)
    }
    await this.persistAll()
    this.emit()
  }

  /** Dispatch one `overrides/*` RPC endpoint from the remote browser fallback. */
  private async handleOverridesRpc(endpoint: string, payload: unknown): Promise<OverridesRpcResult> {
    if (endpoint === OVERRIDES_ENDPOINTS.get) {
      return { ok: true, value: fromStoreData(this.store) }
    }
    if (endpoint === OVERRIDES_ENDPOINTS.apply) {
      const request = parseOverridesApplyRequest(payload)
      if (request === undefined) {
        return {
          ok: false,
          error: {
            code: 'skills-manager/bad-request',
            message: 'invalid overrides/apply payload',
            details: {},
          },
        }
      }
      this.store = applyOverridesRequest(this.store, request)
      await this.persistAll()
      this.emit()
      return { ok: true, value: fromStoreData(this.store) }
    }
    if (endpoint === OVERRIDES_ENDPOINTS.reset) {
      const request = parseOverridesResetRequest(payload)
      if (request === undefined) {
        return {
          ok: false,
          error: {
            code: 'skills-manager/bad-request',
            message: 'invalid overrides/reset payload',
            details: {},
          },
        }
      }
      this.store = resetScopeRequest(this.store, request.scope)
      await this.persistAll()
      this.emit()
      return { ok: true, value: fromStoreData(this.store) }
    }
    return {
      ok: false,
      error: {
        code: 'skills-manager/bad-endpoint',
        message: `unknown endpoint ${String(endpoint)}`,
        details: {},
      },
    }
  }

  /** Snapshot of the full store (for tests and diagnostics). */
  getStoreData(): SkillStateStoreData {
    return this.store
  }

  /** Subscribe to store changes; returns a disposer. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private async persistAll() {
    await this.settingsScope?.replace(fromStoreData(this.store))
  }

  private emit() {
    // Invalidate every live registration so the next agent step rebuilds the
    // catalog. The registry caches by (cwd, scope chain, revision).
    for (const control of this.providerControls) {
      try {
        control.invalidate()
      } catch (error) {
        this.ctx.logger.warn('skills-manager: invalidate failed', error)
      }
    }
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch (error) {
        this.ctx.logger.warn('skills-manager: listener failed', error)
      }
    }
  }

  /**
   * Serve one authenticated list request from the plugin's Fetch route.
   * @param request - the request Connection already admitted through its trust fence.
   * @returns the JSON list body, or a 500 envelope when discovery failed.
   */
  private async handleSkillsFetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const view = parseSkillsListQuery(url.search)
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
    try {
      const skills = await this.list(view)
      const enforcementOk = await this.enforcementOk(view)
      return Response.json(toSkillsListResponse(skills, enforcementOk), { headers })
    } catch (error) {
      this.ctx.logger.warn('skills-manager: list route failed', error)
      return Response.json({ ok: false, error: 'list failed' }, { status: 500, headers })
    }
  }
}

export default SkillManagerService
