/**
 * Host plugin for the skills manager.
 *
 * Provides `ctx.skillManager` — the scoped enable/disable registry with the
 * session > workspace > global override relationship — and registers:
 *
 *   1. the `skills-manager` profile entry's own volatile Config fields
 *      (`global` / `workspaces` / `sessions`) as the override store, so the
 *      browser reads and writes them through dsh's settings Remote and the
 *      plugin re-reads them on `loader/volatile-update`;
 *   2. a skill provider on each agent-preset standing layer (same layer as
 *      that preset's filesystem provider, rank 50) so disabled skills drop
 *      out of the model catalog and human `/name` invocation;
 *   3. a plugin HTTP list route the browser fetches (host `ctx.skills.list`
 *      already exposes `source` and `{ cwd }`; no first-party RPC extension).
 *
 * dsh 0.1.7 absorbed the previous runtime settings namespace and the plugin's
 * private `/skills-manager` RPC channel: the profile entry's Config is the
 * namespace, `ctx.settings` persists edits to the profile patch, and the
 * browser reaches it through `ctx.configForms` / `ctx.remote.settings`.
 */

import { Service, type Context, type Volatile } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type { SkillCandidate, SkillDefinition, SkillProvider, SkillProviderControl } from '@deepseek-ai/dsh-skill'
import { createScope } from '@deepseek-ai/dsh-scope'
// Type-only: pulls `ctx.on('loader/volatile-update')` and the Loader entry id
// into this program's event/context faces.
import type {} from '@deepseek-ai/cordis-plugin-loader'

import {
  disabledSkillNames,
  resolveSkillState,
  type ResolvedSkillState,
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
  normalizeSection,
  toStoreData,
} from './core/settings-schema.ts'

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
  /** Global scope overrides (`<skill>` -> enabled). Live: the settings form edits it. */
  global: Volatile<Record<string, boolean>>
  /** Per-workspace overrides (`<path>` -> `<skill>` -> enabled). Live. */
  workspaces: Volatile<Record<string, Record<string, boolean>>>
  /** Per-session overrides (`<session id>` -> `<skill>` -> enabled). Live. */
  sessions: Volatile<Record<string, Record<string, boolean>>>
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

/** One retained preset generation; dispose it once the bind no longer needs it. */
interface StandingLease {
  readonly key: object
  [Symbol.asyncDispose](): Promise<void>
}

interface AgentPresetsFace {
  list(): Promise<readonly { id: string; broken?: string }[]>
  /** Retain the standing generation for `id` (the default when omitted) and return its scope key. */
  acquireScope(id?: string): Promise<StandingLease>
}

/** Minimal structural face for the webServer route handler inputs. */
interface WebRequest {
  readonly method?: string
  readonly url?: string
}

interface WebResponse {
  writeHead(status: number, headers?: Record<string, string>): void
  end(body?: string): void
}

interface WebServerFace {
  register(route: { kind: 'exact'; path: string; handler: (req: WebRequest, res: WebResponse) => void }): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    skillManager: SkillManagerService
  }
}

export class SkillManagerService extends Service {
  static inject = ['skills']

  /** Live override store; volatility keeps every edit in the settings form. */
  static Config = Schema.object({
    providerName: Schema.string(),
    enforceRank: Schema.number(),
    global: Schema.dict(Schema.boolean()).default({}).volatile(),
    workspaces: Schema.dict(Schema.dict(Schema.boolean())).default({}).volatile(),
    sessions: Schema.dict(Schema.dict(Schema.boolean())).default({}).volatile(),
  })

  private readonly providerName: string
  private readonly enforceRank: number
  /** Resolved plugin config; its volatile store fields are live references. */
  private readonly config: Config

  private store: SkillStateStoreData = toStoreData({})
  private readonly listeners = new Set<() => void>()
  /** Invalidation controls from every live standing (or global fallback) bind. */
  private readonly providerControls = new Set<SkillProviderControl>()
  private readonly standingBinds = new Map<string, StandingBind>()
  private globalFallbackDispose: (() => void) | undefined

  constructor(ctx: Context, config: Config) {
    super(ctx, 'skillManager')
    this.config = config
    this.providerName = config.providerName ?? ENFORCE_PROVIDER
    this.enforceRank = config.enforceRank ?? ENFORCE_RANK
  }

  async *[Service.init]() {
    this.syncFromConfig()
    // The settings form writes into this plugin's own profile entry, so a live
    // edit arrives as a Loader volatile merge rather than a watched namespace.
    // Re-resolve the store, invalidate every live catalog, and rebind when the
    // preset roster changed with the same edit.
    this.ctx.on('loader/volatile-update', () => {
      this.syncFromConfig()
      this.emit()
      void this.syncStandingBinds()
    })

    yield () => {
      this.disposeAllBinds()
    }

    await this.syncStandingBinds()

    const webServer = this.ctx.get('webServer') as WebServerFace | undefined
    if (webServer !== undefined) {
      const disposeRoute = webServer.register({
        kind: 'exact',
        path: SKILLS_ENDPOINT,
        handler: (req, res) => { void this.handleSkillsHttp(req, res) },
      })
      yield disposeRoute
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
        const lease = await presets.acquireScope(id)
        const key = lease.key
        const bound = this.standingBinds.get(id)
        if (!shouldRebindStanding(bound?.key, key)) {
          await lease[Symbol.asyncDispose]()
          continue
        }
        bound?.dispose()
        const minted = createScope(this.ctx, key)
        const skills = minted.ctx.get('skills') as { registerProvider: (create: (control: SkillProviderControl) => SkillProvider) => () => void } | undefined
        if (skills === undefined) {
          await minted.dispose()
          await lease[Symbol.asyncDispose]()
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
            // The lease kept this preset generation alive for the provider
            // above; release it once the registration is gone.
            void lease[Symbol.asyncDispose]()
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

  private syncFromConfig() {
    this.store = toStoreData(normalizeSection({
      global: this.config.global.get(),
      workspaces: this.config.workspaces.get(),
      sessions: this.config.sessions.get(),
    }))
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

  /**
   * Run `read` with the default preset's standing scope key, when a roster is
   * mounted. The key is borrowed from a retained generation lease that is
   * released as soon as the read settles, so a plain catalog read never keeps
   * a preset generation alive by itself.
   */
  private async withStandingScope<T>(read: (scope: object | undefined) => Promise<T>): Promise<T> {
    const presets = this.ctx.get('agentPresets') as AgentPresetsFace | undefined
    if (presets === undefined) return read(undefined)
    try {
      const lease = await presets.acquireScope()
      try {
        return await read(lease.key)
      } finally {
        await lease[Symbol.asyncDispose]()
      }
    } catch {
      return read(undefined)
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
    const summaries = await this.withStandingScope(
      scope => this.ctx.skills.list({ cwd: view.workspacePath, scope }),
    )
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
    const summaries = await this.withStandingScope(
      scope => this.ctx.skills.list({ cwd: view.workspacePath, scope }),
    )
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

  /** Snapshot of the full store (for tests and diagnostics). */
  getStoreData(): SkillStateStoreData {
    return this.store
  }

  /** Subscribe to store changes; returns a disposer. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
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

  private async handleSkillsHttp(req: WebRequest, res: WebResponse): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'method not allowed' }))
      return
    }
    const url = new URL(req.url ?? '/', 'http://dsh.internal')
    const view = parseSkillsListQuery(url.search)
    try {
      const skills = await this.list(view)
      const enforcementOk = await this.enforcementOk(view)
      const body = toSkillsListResponse(skills, enforcementOk)
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      res.end(JSON.stringify(body))
    } catch (error) {
      this.ctx.logger.warn('skills-manager: list route failed', error)
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'list failed' }))
    }
  }
}

export default SkillManagerService
