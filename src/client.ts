/**
 * Client (browser) half of the skills-manager plugin.
 *
 * Data flow (no custom Typert Remote):
 *   - OVERRIDES: `ctx.settingsScope.bind({ namespace: 'skills-manager' })`, the
 *     same settings transport every preference row uses; a non-loopback page
 *     falls back to the plugin's authenticated `/skills-manager` RPC channel;
 *   - SKILL LIST: GET the plugin's exact connection Fetch route (host
 *     `ctx.skills.list` already has `source` and `{ cwd }`). Falls back to the
 *     first-party session-addressed `ctx.remote.skills.list` Remote when that
 *     route is missing.
 *
 * Two dsh patches remain for UX only (workspace overflow + `/` picker
 * freshness). Enforcement lives on each preset standing layer and does not
 * need a registry merge patch. Missing capabilities surface through dsh's
 * native transient Toast plus an inline panel banner.
 *
 * Surfaces:
 *   - `settings.section` page for GLOBAL skill settings and a workspace tab
 *     (the workspace list comes from `ctx.workspaces`, so no dsh slot);
 *   - `sidebar.workspaces.entry` per-workspace overflow-menu entry, when the
 *     host dsh declares that slot (the patch in `patches/0001`);
 *   - `conversation.view` tab ("技能") beside the trajectory tab for
 *     EXISTING sessions (the session id arrives through the registration's
 *     `inject` factory — 0.1.6 removed it from the component props);
 *   - `conversation.input.right` trigger beside the model selector for a
 *     (new) session's skill panel.
 */

import * as React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { IconSkillOutline16, IconWarningOutline16, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
// The `Context.locale` / `Context.slots` / `Context.settingsScope` /
// `Context.sessions` / `Context.workspaces` client-side augmentations live in
// each package's `./client` types subpath (not the root). 0.1.6 dropped the
// `dsh-client-runtime` umbrella: the SlotRegistry merge is owned by
// ui-renderer and the controller merges by their own controller packages.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'

import { dictionaries, NAMESPACE } from './locales/index.ts'
import type { SkillManagerKey } from './locales/keys.ts'
import { normalizeSection, resetScopeInSection, setOverrideInSection, setOverridesInSection, SETTINGS_NAMESPACE, toStoreData, type SkillsManagerSection } from './core/settings-schema.ts'
import { allOverrideNames, EMPTY_STORE, resolveSkillState, type ScopeId, type ScopeKind, type SkillStateStoreData } from './core/scope.ts'
import { isGlobalSource, isManagedSource } from './core/skill-filter.ts'
import { OVERRIDES_CHANNEL, OVERRIDES_ENDPOINTS } from './core/overrides-rpc.ts'
import { SKILLS_ENDPOINT, type SkillsListResponse } from './core/skills-http.ts'

// Merge the skills-manager namespace into the locale key map so
// `ctx.locale.register('skills-manager', ...)` type-checks.
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'skills-manager': SkillManagerKey
  }
}

type Translate = (key: string, params?: Record<string, string>) => string

/**
 * Per-page-load compatibility notices. `announceOnce` lets several mounted
 * panels detect the same missing dsh patch without stacking duplicate Toasts:
 * only the first panel to claim a capability shows the transient toast.
 */
const compatAnnounced = new Set<string>()
function announceOnce(key: string): boolean {
  if (compatAnnounced.has(key)) return false
  compatAnnounced.add(key)
  return true
}

/** The settings-scope face this client consumes. */
interface BoundScope {
  getSnapshot(): { status: string; value?: SkillsManagerSection }
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<void>
  unset(field: string): Promise<void>
}

/** Result shape returned by the connection RPC caller. */
interface OverridesRpcResultLike {
  readonly ok: boolean
  readonly value?: unknown
  readonly error?: { readonly code?: string; readonly message?: string }
}

/** The connection rpc face the remote-browser fallback calls through. */
interface RpcOverridesCaller {
  call(channel: string, endpoint: string, payload: unknown): Promise<OverridesRpcResultLike>
}

/**
 * Remote-browser overrides fallback. On loopback the settings scope is used
 * and this hook stays inert. In memory mode (a non-loopback page) it probes
 * the plugin's authenticated `/skills-manager` RPC channel; success makes the
 * panel fully functional, failure reports `degraded` so the caller keeps the
 * existing compat banner and disables writes.
 */
function useOverridesRpc(
  scope: BoundScope,
  rpc: RpcOverridesCaller | undefined,
): {
  store: SkillStateStoreData
  ready: boolean
  degraded: boolean
  mutate: (endpoint: string, payload: unknown) => Promise<boolean>
} {
  const settingsUnavailable = scope.getSnapshot().status === 'unavailable'
  const [store, setStore] = React.useState<SkillStateStoreData>(EMPTY_STORE)
  const [probe, setProbe] = React.useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')

  React.useEffect(() => {
    if (!settingsUnavailable || rpc === undefined) {
      setStore(EMPTY_STORE)
      setProbe('idle')
      return
    }
    let cancelled = false
    setProbe('loading')
    const load = async () => {
      try {
        const result = await rpc.call(OVERRIDES_CHANNEL, OVERRIDES_ENDPOINTS.get, {})
        if (cancelled) return
        if (result.ok && result.value !== undefined) {
          setStore(toStoreData(normalizeSection(result.value)))
          setProbe('ready')
        } else {
          setStore(EMPTY_STORE)
          setProbe('failed')
        }
      } catch {
        if (!cancelled) {
          setStore(EMPTY_STORE)
          setProbe('failed')
        }
      }
    }
    void load()
    return () => { cancelled = true }
  }, [settingsUnavailable, rpc, scope])

  const mutate = React.useCallback(async (endpoint: string, payload: unknown): Promise<boolean> => {
    if (rpc === undefined) return false
    try {
      const result = await rpc.call(OVERRIDES_CHANNEL, endpoint, payload)
      if (result.ok && result.value !== undefined) {
        setStore(toStoreData(normalizeSection(result.value)))
        setProbe('ready')
        return true
      }
      return false
    } catch {
      return false
    }
  }, [rpc])

  return {
    store,
    ready: probe === 'ready',
    degraded: settingsUnavailable && (rpc === undefined || probe === 'failed'),
    mutate,
  }
}

/** The skills Remote face this client consumes (`ctx.remote.skills`). */
interface SkillsApiFace {
  list(
    request: { sessionId: string },
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; value?: { skills: readonly SkillEntry[] }; error?: { message?: string } }>
}

interface SkillEntry {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly modelInvocable?: boolean
  /** Present on the plugin Fetch list route; absent on the first-party Remote list. */
  readonly source?: string
}

/** The sessions-service face we read the current session from (global discovery). */
interface SessionsFace {
  list: {
    getSnapshot(): { current?: string; byId?: Record<string, { cwd?: string }> }
    subscribe(fn: () => void): () => void
  }
}

/** The workspaces-service face we read the workspace directory list from. */
interface WorkspacesFace {
  list: {
    getSnapshot(): { items?: readonly WorkspaceItem[] }
    subscribe(fn: () => void): () => void
  }
}

interface WorkspaceItem {
  readonly workspaceId: string
  readonly path: string
  readonly title: string
}

/** Load the management list from the plugin Fetch route. Undefined on any miss. */
async function fetchPluginSkillList(
  request: { sessionId?: string; cwd?: string },
  signal: AbortSignal,
): Promise<SkillsListResponse | undefined> {
  if (typeof fetch !== 'function') return undefined
  const params = new URLSearchParams()
  if (request.cwd !== undefined) params.set('cwd', request.cwd)
  if (request.sessionId !== undefined) params.set('sessionId', request.sessionId)
  const query = params.toString()
  const url = query === '' ? SKILLS_ENDPOINT : `${SKILLS_ENDPOINT}?${query}`
  try {
    const response = await fetch(url, { method: 'GET', signal })
    if (!response.ok) return undefined
    const body = await response.json() as Partial<SkillsListResponse>
    if (body.ok !== true || !Array.isArray(body.skills) || typeof body.enforcementOk !== 'boolean') return undefined
    return { ok: true, skills: body.skills, enforcementOk: body.enforcementOk }
  } catch {
    return undefined
  }
}

// 声明插件注入的服务 (Cordis guard: 直接访问 ctx.<name> 必须先声明 inject)。
export const inject = ['locale', 'settingsScope', 'slots', 'connection', 'remote', 'sessions', 'workspaces']

export function apply(ctx: Context): void {
  ctx.locale.register(NAMESPACE, dictionaries)
  const t = ctx.locale.bind(NAMESPACE) as unknown as Translate

  const scope = ctx.settingsScope.bind({ namespace: SETTINGS_NAMESPACE, decode: normalizeSection }) as unknown as BoundScope
  // The browser reaches the first-party session catalog through the generated
  // Remote namespace (`ctx.remote.skills.list`), the same face the `/`-trigger
  // picker uses. It is optional: a composition without the skills Remote
  // leaves `skills` undefined and the panel keeps its manual-name degrade.
  const api = ctx.get('remote') as unknown as { skills?: SkillsApiFace } | undefined
  // The connection service exposes the generic rpc caller used by the
  // remote-browser overrides fallback.
  const connection = ctx.get('connection') as unknown as {
    rpc?: RpcOverridesCaller
  } | undefined
  const rpc = connection?.rpc

  // The current session, for global-scope discovery. Defensive: the runtime
  // always provides it, but a minimal mount may not.
  let sessions: SessionsFace | undefined
  try {
    sessions = ctx.sessions as unknown as SessionsFace
  } catch {
    sessions = undefined
  }

  // The workspace directory list, for the settings-page workspace tab.
  let workspaces: WorkspacesFace | undefined
  try {
    workspaces = ctx.workspaces as unknown as WorkspacesFace
  } catch {
    workspaces = undefined
  }

  const slots = ctx.slots
  if (!slots) return

  injectStyles()

  registerSettingsSection(slots, t, scope, api, rpc, sessions, workspaces)
  registerSessionTab(slots, t, scope, api, rpc, sessions)
  registerNewSessionControl(slots, t, scope, api, rpc, sessions)
  registerWorkspaceEntry(slots, t, scope, api, rpc, sessions)
}

function SkillPanel(props: {
  title: string
  scopeKind: ScopeKind
  scopeKey?: string
  sessionId?: string
  t: Translate
  scope: BoundScope
  api?: { skills?: SkillsApiFace }
  rpc?: RpcOverridesCaller
  sessions?: SessionsFace
}): React.ReactElement {
  const { title, scopeKind, scopeKey, sessionId, t, scope, api, rpc, sessions } = props
  const rpcFallback = useOverridesRpc(scope, rpc)
  const [, force] = React.useReducer((n: number) => n + 1, 0)
  const [entries, setEntries] = React.useState<readonly SkillEntry[]>([])
  const [newName, setNewName] = React.useState('')
  const [selection, setSelection] = React.useState<ReadonlySet<string>>(new Set<string>())
  const [anchor, setAnchor] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState('')
  /** Workspace listing degradation loaded for `loadedListingKey`:
   * none | session fallback | manual names only. */
  const [loadedListingFallback, setLoadedListingFallback] = React.useState<'none' | 'session' | 'manual'>('none')
  /** Host standing-layer enforcement probe from the plugin Fetch list. */
  const [enforcementOk, setEnforcementOk] = React.useState<boolean | undefined>(undefined)
  /** Native dsh transient toast owned by this panel (keyed by seq for repeats). */
  const [notice, setNotice] = React.useState<{ seq: number; text: string } | null>(null)
  const noticeSeq = React.useRef(0)
  /** Settings writes must refetch the catalog: the host reflects the fresh
   * enforcement state, while `entries` above is only a local snapshot. */
  const [listingEpoch, bumpListing] = React.useReducer((n: number) => n + 1, 0)
  /** The listing key `entries` was loaded for; the derived `listingFresh`
   * below is true only while that key equals the current request, so a stale
   * snapshot is un-judgeable in the same render — before the reload effect
   * has had a chance to run. */
  const [loadedListingKey, setLoadedListingKey] = React.useState<string | undefined>(undefined)

  React.useEffect(() => scope.subscribe(() => {
    force()
    bumpListing()
  }), [scope])

  // Follow the current session so the GLOBAL page lists the skills available
  // right now (the first-party Remote is session-addressed).
  const [currentSessionId, setCurrentSessionId] = React.useState<string | undefined>(
    () => sessions?.list.getSnapshot().current,
  )
  React.useEffect(() => {
    if (!sessions) return
    return sessions.list.subscribe(() => {
      setCurrentSessionId(sessions.list.getSnapshot().current)
      force()
    })
  }, [sessions])

  // The session id used for skill discovery:
  //   - session: its own id;
  //   - global:  the current session (the Remote is session-addressed; its
  //              skills are filtered to global sources below);
  //   - workspace: the workspace path (plugin Fetch route, else a same-cwd
  //              session's Remote catalog).
  const discoverySessionId =
    scopeKind === 'session' ? (scopeKey ?? sessionId)
    : scopeKind === 'global' ? currentSessionId
    : undefined
  const discoveryCwd = scopeKind === 'workspace' ? scopeKey : undefined

  // Current request identity. `loadedListingKey` only advances when a load
  // settles, so any settings/session/scope change makes `listingFresh` false
  // in the same render — before the effect below starts the refetch.
  const listingKey = `${scopeKind}:${discoverySessionId ?? ''}:${discoveryCwd ?? ''}:${listingEpoch}`
  const listingFresh = loadedListingKey === listingKey
  // Same keying for the cwd fallback flag: a stale fallback from a previous
  // request must not mark the current one as degraded before it settles.
  const listingFallback = listingFresh ? loadedListingFallback : 'none'

  React.useEffect(() => {
    const primaryRequest = scopeKind === 'workspace'
      ? (discoveryCwd === undefined ? undefined : { cwd: discoveryCwd })
      : (discoverySessionId === undefined ? undefined : { sessionId: discoverySessionId })
    if (primaryRequest === undefined) {
      setEntries([])
      setLoadedListingFallback('none')
      setEnforcementOk(undefined)
      setLoadedListingKey(listingKey)
      return
    }
    const controller = new AbortController()
    const load = async () => {
      const pluginList = await fetchPluginSkillList(primaryRequest, controller.signal)
      if (controller.signal.aborted) return
      if (pluginList !== undefined) {
        setEntries(pluginList.skills.map(row => ({
          name: row.name,
          description: row.description,
          source: row.source,
        })))
        setLoadedListingFallback('none')
        setEnforcementOk(pluginList.enforcementOk)
        setLoadedListingKey(listingKey)
        return
      }
      setEnforcementOk(undefined)
      // The first-party catalog Remote is session-addressed; a workspace view
      // reaches it through an attached session under the same cwd below.
      const remoteSessionId = scopeKind === 'workspace' ? undefined : discoverySessionId
      const primary = remoteSessionId === undefined
        ? undefined
        : await api?.skills?.list({ sessionId: remoteSessionId }, controller.signal).catch(() => undefined)
      if (controller.signal.aborted) return
      if (primary?.ok === true && primary.value !== undefined) {
        setEntries(primary.value.skills)
        setLoadedListingFallback('none')
        setLoadedListingKey(listingKey)
        return
      }
      // Fallback when the plugin Fetch route is missing: reuse an attached
      // session under the same workspace for its session-addressed catalog.
      if (scopeKind === 'workspace' && discoveryCwd !== undefined && sessions) {
        const byId = sessions.list.getSnapshot().byId ?? {}
        for (const [fallbackSessionId, info] of Object.entries(byId)) {
          if (info?.cwd !== discoveryCwd) continue
          const fallback = await api?.skills?.list({ sessionId: fallbackSessionId }, controller.signal).catch(() => undefined)
          if (controller.signal.aborted) return
          if (fallback?.ok === true && fallback.value !== undefined) {
            setEntries(fallback.value.skills)
            setLoadedListingFallback('session')
            setLoadedListingKey(listingKey)
            return
          }
        }
      }
      // No listing path works: the panel still shows every name already
      // carrying an override, and the user can add skills by name.
      setEntries([])
      setLoadedListingFallback('manual')
      setLoadedListingKey(listingKey)
    }
    void load()
    return () => controller.abort()
  }, [api, scopeKind, discoverySessionId, discoveryCwd, sessions, listingEpoch])

  const snapshot = scope.getSnapshot()
  const section = snapshot.value ?? {}
  const settingsUnavailable = snapshot.status === 'unavailable'
  // On a non-loopback page the settings scope is memory-mode/unavailable; when
  // the authenticated RPC fallback is ready, it supplies the store instead.
  const store = settingsUnavailable ? rpcFallback.store : toStoreData(section)

  // Concrete scope id for RPC writes. Global is always valid; workspace and
  // session scopes must name their key, otherwise there is nothing to persist.
  const sessionScopeKey = scopeKey ?? sessionId
  const scopeId: ScopeId | undefined = scopeKind === 'global'
    ? { kind: 'global' }
    : scopeKind === 'workspace'
      ? (scopeKey !== undefined ? { kind: 'workspace', key: scopeKey } : undefined)
      : (sessionScopeKey !== undefined ? { kind: 'session', key: sessionScopeKey } : undefined)

  // Writes stay disabled while the settings namespace is unavailable AND the
  // RPC fallback has not proven ready (or has no concrete scope to write to).
  const writesDisabled = settingsUnavailable && (!rpcFallback.ready || scopeId === undefined)

  // The session scope's workspace link is the session's own cwd (a session
  // belongs to exactly one workspace). Without it the chain is session -> global
  // and the panel skips the workspace override layer entirely.
  const sessionWorkspacePath = scopeKind === 'session' && sessionId !== undefined
    ? sessions?.list.getSnapshot().byId?.[sessionId]?.cwd
    : undefined
  const view = {
    workspacePath: scopeKind === 'workspace' ? scopeKey : sessionWorkspacePath,
    sessionId: scopeKind === 'session' ? (scopeKey ?? sessionId) : undefined,
  }

  // ---- dsh-patch compatibility probes -------------------------------------
  // Remote-list rows without a source string → the plugin Fetch route is absent; the
  // fallback below treats every discovered entry as managed.
  const sourceMissing = listingFresh && entries.length > 0 && entries.some(entry => typeof entry.source !== 'string' || entry.source === '')
  // Plugin HTTP reports whether standing-layer enforcement won. On the
  // first-party Remote fallback, a disabled name still listed means the
  // host catalog did not hide it.
  const denyBroken = listingFresh && (
    enforcementOk === false
    || (enforcementOk === undefined && entries.some(entry => !resolveSkillState(store, entry.name, view).enabled))
  )
  const degradations: { key: string; text: string }[] = []
  if (settingsUnavailable && rpcFallback.degraded) degradations.push({ key: 'settings', text: t('compat.settings') })
  if (sourceMissing) degradations.push({ key: 'source', text: t('compat.source') })
  if (scopeKind === 'workspace' && listingFallback !== 'none') degradations.push({ key: 'cwd', text: t('compat.cwd') })
  if (denyBroken) degradations.push({ key: 'deny', text: t('compat.deny') })
  // Announce each missing capability once per page load through dsh's native
  // transient Toast; the winning panel only, so overlapping panels never stack
  // duplicate toasts. The inline banner below keeps the message visible.
  const degradationKey = degradations.map(item => item.key).join(',')
  React.useEffect(() => {
    // Aggregate every newly detected capability into ONE transient toast, so
    // several missing patches do not fire back-to-back banners. The inline
    // compatibility block keeps the individual messages visible afterwards.
    const fresh = degradations.filter(item => !compatAnnounced.has(item.key))
    if (fresh.length === 0) return
    for (const item of fresh) compatAnnounced.add(item.key)
    noticeSeq.current += 1
    setNotice({ seq: noticeSeq.current, text: fresh.map(item => item.text).join(' ') })
    // Re-evaluate only when the set of detected degradations changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [degradationKey])

  // Union of discovered names and every name already carrying an override, so a
  // disabled skill stays visible (and re-enableable). Discovered names are
  // limited to the manager's sources; the GLOBAL page further limits to
  // globally-available (user-level) sources, since a workspace-scoped skill has
  // no meaning at the global scope. Without the source patch, every discovered
  // entry is treated as managed (source-filter fallback).
  const names = new Set<string>()
  for (const entry of entries) {
    if (!sourceMissing && !isManagedSource(entry.source ?? '')) continue
    if (!sourceMissing && scopeKind === 'global' && !isGlobalSource(entry.source ?? '')) continue
    names.add(entry.name)
  }
  for (const name of allOverrideNames(store)) names.add(name)
  const sortedNames = [...names].sort()
  // Live filter over name + description (case-insensitive).
  const normalizedQuery = query.trim().toLowerCase()
  const visibleNames = normalizedQuery === ''
    ? sortedNames
    : sortedNames.filter((name) => {
        const entry = entries.find((e) => e.name === name)
        return name.toLowerCase().includes(normalizedQuery)
          || (entry?.description ?? '').toLowerCase().includes(normalizedQuery)
      })
  const rows = visibleNames.map((name) => ({
    name,
    description: entries.find((e) => e.name === name)?.description ?? '',
    state: resolveSkillState(store, name, view),
  }))

  // Persist one RPC mutation and refresh the skill listing (enforcement state
  // may have changed host-side).
  const rpcWrite = async (endpoint: string, payload: unknown) => {
    const ok = await rpcFallback.mutate(endpoint, payload)
    if (ok) bumpListing()
  }

  const toggle = (name: string, enabled: boolean) => {
    if (writesDisabled) return
    if (settingsUnavailable) {
      if (scopeId !== undefined) {
        void rpcWrite(OVERRIDES_ENDPOINTS.apply, { scope: scopeId, set: { [name]: enabled } })
      }
      return
    }
    const { field, value } = setOverrideInSection(section, scopeKind, scopeKey ?? sessionId, name, enabled)
    scope.set(field, value).catch(() => {})
  }

  const toggleSelected = (enabled: boolean) => {
    if (writesDisabled) {
      setSelection(new Set<string>())
      setAnchor(null)
      return
    }
    if (settingsUnavailable) {
      if (scopeId !== undefined) {
        const set: Record<string, boolean> = {}
        for (const name of selection) set[name] = enabled
        void rpcWrite(OVERRIDES_ENDPOINTS.apply, { scope: scopeId, set })
      }
      setSelection(new Set<string>())
      setAnchor(null)
      return
    }
    const { field, value } = setOverridesInSection(section, scopeKind, scopeKey ?? sessionId, [...selection], enabled)
    scope.set(field, value).catch(() => {})
    setSelection(new Set<string>())
    setAnchor(null)
  }

  const clearSelection = () => {
    setSelection(new Set<string>())
    setAnchor(null)
  }

  const resetScope = () => {
    if (writesDisabled) return
    if (settingsUnavailable) {
      if (scopeId !== undefined) {
        void rpcWrite(OVERRIDES_ENDPOINTS.reset, { scope: scopeId })
      }
      clearSelection()
      return
    }
    const { field, value } = resetScopeInSection(section, scopeKind, scopeKey ?? sessionId)
    scope.set(field, value).catch(() => {})
    clearSelection()
  }

  // Add a skill by name (useful for scopes where the session-addressed
  // no catalog is available); the new override starts as "disabled" so it
  // appears in the list and can be toggled.
  const addSkill = () => {
    const name = newName.trim()
    if (!name) return
    if (writesDisabled) return
    if (settingsUnavailable) {
      if (scopeId !== undefined) {
        void rpcWrite(OVERRIDES_ENDPOINTS.apply, { scope: scopeId, set: { [name]: false } })
      }
      setNewName('')
      return
    }
    const { field, value } = setOverrideInSection(section, scopeKind, scopeKey ?? sessionId, name, false)
    scope.set(field, value).catch(() => {})
    setNewName('')
  }

  // Shift = continuous range from the last anchor; Ctrl/Cmd = independent
  // toggle; plain click = single selection.
  const select = (name: string, event: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => {
    if (event.shiftKey && anchor) {
      const i1 = visibleNames.indexOf(anchor)
      const i2 = visibleNames.indexOf(name)
      if (i1 >= 0 && i2 >= 0) {
        const [lo, hi] = i1 < i2 ? [i1, i2] : [i2, i1]
        setSelection(new Set(visibleNames.slice(lo, hi + 1)))
        return
      }
    }
    if (event.ctrlKey || event.metaKey) {
      const next = new Set(selection)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      setSelection(next)
      setAnchor(name)
      return
    }
    setSelection(new Set([name]))
    setAnchor(name)
  }

  return React.createElement(
    React.Fragment,
    null,
    React.createElement(
      'div',
      { className: 'skills-manager-panel' },
      React.createElement('header', { className: 'skills-manager-panel__header' },
        React.createElement('h2', null, title),
        React.createElement('p', { className: 'skills-manager-panel__description' }, t('page.description')),
      ),
      degradations.length > 0
        ? React.createElement('div', { className: 'skills-manager-compat', role: 'status' },
            degradations.map((item) => React.createElement('p', { key: item.key }, item.text)),
          )
        : null,
      React.createElement('div', { className: 'skills-manager-search' },
      React.createElement('input', {
        className: 'skills-manager-search__input',
        value: query,
        placeholder: t('search.placeholder'),
        onChange: (e: { target: { value: string } }) => setQuery(e.target.value),
      }),
      React.createElement('button', { className: 'skills-manager-btn', onClick: () => setQuery('') }, t('action.clear-search')),
    ),
    React.createElement('div', { className: 'skills-manager-toolbar' },
      selection.size > 0
        ? React.createElement(React.Fragment, null,
            React.createElement('button', { className: 'skills-manager-btn skills-manager-btn--primary', onClick: () => toggleSelected(true) }, t('action.enable-selected', { count: String(selection.size) })),
            React.createElement('button', { className: 'skills-manager-btn', onClick: () => toggleSelected(false) }, t('action.disable-selected', { count: String(selection.size) })),
            React.createElement('button', { className: 'skills-manager-btn', onClick: clearSelection }, t('action.clear-selection')),
          )
        : null,
      React.createElement('button', { className: 'skills-manager-btn', onClick: resetScope }, t('action.reset')),
      React.createElement('div', { className: 'skills-manager-add' },
        React.createElement('input', { value: newName, placeholder: 'skill-name', onChange: (e: { target: { value: string } }) => setNewName(e.target.value) }),
        React.createElement('button', { className: 'skills-manager-btn', onClick: addSkill }, t('action.add-skill')),
      ),
    ),
    rows.length === 0
      ? React.createElement('p', { className: 'skills-manager-empty' }, t('status.no-skills'))
      : React.createElement('ul', { className: 'skills-manager-list' }, rows.map((row) => {
          const selected = selection.has(row.name)
          const originLabel = row.state.origin === 'default'
            ? t('hint.default-enabled')
            : t('hint.inherited-from', { scope: t('scope.' + row.state.origin) })
          return React.createElement('li', {
            key: row.name,
            className: 'skills-manager-row' + (selected ? ' skills-manager-row--selected' : ''),
            title: [row.description, originLabel].filter(Boolean).join(' · ') || row.name,
            onClick: (e: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => select(row.name, e),
          },
            React.createElement('input', {
              type: 'checkbox',
              className: 'skills-manager-row__check',
              checked: selected,
              onChange: () => {},
              onClick: (e: { stopPropagation: () => void }) => {
                e.stopPropagation()
                select(row.name, { ctrlKey: true })
              },
            }),
            React.createElement('span', { className: 'skills-manager-row__name' }, row.name),
            React.createElement('span', {
              className: 'skills-manager-row__status' + (row.state.enabled ? ' skills-manager-row__status--enabled' : ' skills-manager-row__status--disabled'),
            }, row.state.enabled ? t('status.enabled') : t('status.disabled')),
            React.createElement('button', {
              className: 'skills-manager-btn',
              onClick: (e: { stopPropagation: () => void }) => { e.stopPropagation(); toggle(row.name, !row.state.enabled) },
            }, row.state.enabled ? t('action.disable') : t('action.enable')),
          )
        })),
    ),
    notice !== null
      ? React.createElement(Toast, {
          key: notice.seq,
          text: notice.text,
          icon: React.createElement(IconWarningOutline16, { size: 14 }),
          onDone: () => { setNotice(null) },
        })
      : null,
  )
}

function SkillsSettingsSection(props: {
  t: Translate
  scope: BoundScope
  api?: { skills?: SkillsApiFace }
  rpc?: RpcOverridesCaller
  sessions?: SessionsFace
  workspaces?: WorkspacesFace
}): React.ReactElement {
  const { t, scope, api, rpc, sessions, workspaces } = props
  const [tab, setTab] = React.useState<'global' | 'workspace'>('global')
  const [workspacePath, setWorkspacePath] = React.useState<string | undefined>(undefined)
  const [, force] = React.useReducer((n: number) => n + 1, 0)

  React.useEffect(() => {
    if (!workspaces) return
    return workspaces.list.subscribe(() => {
      force()
    })
  }, [workspaces])

  const items = workspaces?.list.getSnapshot().items ?? []
  const selectedWorkspace = items.find((item) => item.path === workspacePath)
  const effectiveWorkspacePath = selectedWorkspace !== undefined ? selectedWorkspace.path : workspacePath

  return React.createElement(
    'div',
    { className: 'skills-manager-settings' },
    React.createElement('div', { className: 'skills-manager-tabs' },
      React.createElement('button', {
        className: 'skills-manager-btn' + (tab === 'global' ? ' skills-manager-btn--primary' : ''),
        onClick: () => setTab('global'),
      }, t('scope.global')),
      React.createElement('button', {
        className: 'skills-manager-btn' + (tab === 'workspace' ? ' skills-manager-btn--primary' : ''),
        onClick: () => setTab('workspace'),
      }, t('scope.workspace')),
    ),
    tab === 'global'
      ? React.createElement(SkillPanel, { title: t('page.global-title'), scopeKind: 'global', t, scope, api, rpc, sessions })
      : React.createElement(React.Fragment, null,
          React.createElement('div', { className: 'skills-manager-workspace-bar' },
            React.createElement('select', {
              className: 'skills-manager-workspace-select',
              value: effectiveWorkspacePath ?? '',
              onChange: (e: { target: { value: string } }) => setWorkspacePath(e.target.value),
            },
              React.createElement('option', { value: '' }, t('workspace.placeholder')),
              items.map((item) => React.createElement('option', { key: item.workspaceId, value: item.path }, item.title)),
            ),
          ),
          effectiveWorkspacePath !== undefined
            ? React.createElement(SkillPanel, { title: t('page.workspace-title'), scopeKind: 'workspace', scopeKey: effectiveWorkspacePath, t, scope, api, rpc, sessions })
            : React.createElement('p', { className: 'skills-manager-empty' }, t('workspace.empty')),
        ),
  )
}

function registerSettingsSection(slots: Slots, t: Translate, scope: BoundScope, api?: { skills?: SkillsApiFace }, rpc?: RpcOverridesCaller, sessions?: SessionsFace, workspaces?: WorkspacesFace): void {
  slots.inject('settings.section', () => slots.register({ name: 'settings.section', id: 'skills-manager', order: 900, label: t('nav.settings-section') }, () =>
    React.createElement(SkillsSettingsSection, { t, scope, api, rpc, sessions, workspaces }),
  ))
}

function registerSessionTab(slots: Slots, t: Translate, scope: BoundScope, api?: { skills?: SkillsApiFace }, rpc?: RpcOverridesCaller, sessions?: SessionsFace): void {
  // Session-scoped slots hand the framework-resolved sessionId to the
  // registration's `inject` factory, not to the component props.
  slots.inject('conversation.view', () => slots.register({
    name: 'conversation.view',
    id: 'skills',
    order: 200,
    label: t('nav.session-tab'),
    inject: (sessionId: string) => ({ sessionId }),
  }, (props: { sessionId: string }) =>
    React.createElement(SkillPanel, { title: t('page.session-title'), scopeKind: 'session', sessionId: props.sessionId, t, scope, api, rpc, sessions }),
  ))
}

function registerNewSessionControl(slots: Slots, t: Translate, scope: BoundScope, api?: { skills?: SkillsApiFace }, rpc?: RpcOverridesCaller, sessions?: SessionsFace): void {
  slots.inject('conversation.input.right', () => slots.register({
    name: 'conversation.input.right',
    id: 'skills-manager',
    order: 100,
    inject: (sessionId: string) => ({ sessionId }),
  }, (props: { sessionId: string }) =>
    React.createElement(SkillsTrigger, { t, scope, api, rpc, sessionId: props.sessionId, sessions }),
  ))
}

/**
 * A "技能" trigger beside the model selector for a (new) session: a
 * select-like button that pops a self-contained overlay hosting the session
 * skill panel.
 */
function SkillsTrigger(props: {
  t: Translate
  scope: BoundScope
  api?: { skills?: SkillsApiFace }
  rpc?: RpcOverridesCaller
  sessionId?: string
  sessions?: SessionsFace
}): React.ReactElement {
  const { t, scope, api, rpc, sessionId, sessions } = props
  const rpcFallback = useOverridesRpc(scope, rpc)
  const [open, setOpen] = React.useState(false)
  const [notice, setNotice] = React.useState<{ seq: number; text: string } | null>(null)
  const noticeSeq = React.useRef(0)
  const [, force] = React.useReducer((n: number) => n + 1, 0)

  // Re-render when the settings scope settles (loading -> ready/unavailable),
  // so the RPC fallback probe starts/ends at the right time.
  React.useEffect(() => scope.subscribe(() => { force() }), [scope])

  // The composer trigger is mounted for the whole page, so it is the earliest
  // surface that can tell the user about load-time degradations: the missing
  // workspace slot, and overrides that can neither use the settings namespace
  // nor the authenticated RPC fallback (the probe settles to 'failed').
  React.useEffect(() => {
    if (rpcFallback.degraded && announceOnce('settings')) {
      noticeSeq.current += 1
      setNotice({ seq: noticeSeq.current, text: t('compat.settings') })
    }
  }, [rpcFallback.degraded, t])

  return React.createElement(
    React.Fragment,
    null,
    React.createElement('button', {
      className: 'skills-manager-trigger',
      onClick: () => setOpen(true),
      'aria-label': t('nav.new-session'),
      'aria-haspopup': 'dialog',
      'aria-expanded': open,
    },
      React.createElement('span', { className: 'skills-manager-trigger__label' }, t('nav.new-session')),
      React.createElement('svg', {
        width: 14,
        height: 14,
        viewBox: '0 0 14 14',
        fill: 'none',
        className: 'skills-manager-trigger__chevron' + (open ? ' skills-manager-trigger__chevron--open' : ''),
        'aria-hidden': true,
      },
        React.createElement('path', {
          d: 'M11.8486 5.5L11.4238 5.92383L8.69727 8.65137C8.44157 8.90706 8.21562 9.13382 8.01172 9.29785C7.79912 9.46883 7.55595 9.61756 7.25 9.66602C7.08435 9.69222 6.91565 9.69222 6.75 9.66602C6.44405 9.61756 6.20088 9.46883 5.98828 9.29785C5.78438 9.13382 5.55843 8.90706 5.30273 8.65137L2.57617 5.92383L2.15137 5.5L3 4.65137L3.42383 5.07617L6.15137 7.80273C6.42595 8.07732 6.59876 8.24849 6.74023 8.3623C6.87291 8.46904 6.92272 8.47813 6.9375 8.48047C6.97895 8.48703 7.02105 8.48703 7.0625 8.48047C7.07728 8.47813 7.12709 8.46904 7.25977 8.3623C7.40124 8.24849 7.57405 8.07732 7.84863 7.80273L10.5762 5.07617L11 4.65137L11.8486 5.5Z',
          fill: 'currentColor',
        }),
      ),
    ),
    open && React.createElement(
      'div',
      { className: 'skills-manager-overlay', onClick: () => setOpen(false) },
      React.createElement(
        'div',
        { className: 'skills-manager-modal', onClick: (event: { stopPropagation: () => void }) => event.stopPropagation() },
        React.createElement('button', { className: 'skills-manager-close', onClick: () => setOpen(false) }, t('action.close')),
        React.createElement(SkillPanel, { title: t('page.session-title'), scopeKind: 'session', sessionId, t, scope, api, rpc, sessions }),
      ),
    ),
    notice !== null
      ? React.createElement(Toast, {
          key: notice.seq,
          text: notice.text,
          icon: React.createElement(IconWarningOutline16, { size: 14 }),
          onDone: () => { setNotice(null) },
        })
      : null,
  )
}

/**
 * Workspace-level entry: a per-workspace "技能管理" row on the workspace
 * overflow menu (`sidebar.workspaces.entry`, patch 0001).
 *
 * Must use `slots.inject`, not a direct `register()`. Out-of-tree bundles
 * often apply before ui-workspace declares the child slot; an eager
 * `register()` throws "slot is not declared", the old try/catch swallowed
 * that, and the settings workspace tab became the only surface even on a
 * patched dest. `inject` waits for the declaration the same way settings /
 * conversation seats do. An unpatched harness never declares the slot, so
 * this callback never runs and the settings tab remains the fallback.
 *
 * The `icon` option rides the patched list slot (patches/0001 teaches the
 * shared list options the field) so the overflow row shows a leading SVG like
 * Rename/Delete; an older patch revision that declares the slot without
 * `icon` ignores the unknown field.
 */
function registerWorkspaceEntry(
  slots: Slots,
  t: Translate,
  scope: BoundScope,
  api?: { skills?: SkillsApiFace },
  rpc?: RpcOverridesCaller,
  sessions?: SessionsFace,
): void {
  slots.inject('sidebar.workspaces.entry', () => slots.register({
    name: 'sidebar.workspaces.entry',
    id: 'skills-manager',
    label: t('nav.workspace-entry'),
    order: 100,
    icon: React.createElement(IconSkillOutline16),
  }, (owner: { workspacePath?: string }) =>
    React.createElement(SkillPanel, { title: t('page.workspace-title'), scopeKind: 'workspace', scopeKey: owner.workspacePath, t, scope, api, rpc, sessions }),
  ))
}

/** Inject one scoped stylesheet (idempotent) matching dsh's design tokens. */
function injectStyles(): void {
  if (typeof document === 'undefined') return
  if (document.getElementById('skills-manager-styles')) return
  const style = document.createElement('style')
  style.id = 'skills-manager-styles'
  style.textContent = css
  document.head.appendChild(style)
}

const css = `.skills-manager-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  max-height: 80vh;
  overflow: hidden;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
  font: var(--dsw-font-xxs-12);
}
/* The workspace entry renders inside dsh's generic Modal (default width
   380px). Widen only the dialog that hosts this panel so the toolbar and
   skill grid do not wrap; dsh itself keeps no plugin-specific modal CSS. */
div[role='dialog']:has(.skills-manager-panel) {
  width: min(760px, 92vw);
}
.skills-manager-panel__header {
  padding: 12px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l2);
}
.skills-manager-panel__header h2 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}
.skills-manager-panel__description {
  margin: 4px 0 0;
  color: var(--dsw-alias-label-tertiary);
}
/* Inline fallback notices: persistent companion to the transient Toast, so a
   missing dsh patch stays visible for as long as the affected panel is open. */
.skills-manager-compat {
  padding: 8px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l2);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
}
.skills-manager-compat p {
  margin: 2px 0;
  color: var(--dsw-alias-state-warn-primary);
}
.skills-manager-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l2);
}
.skills-manager-tabs .skills-manager-btn {
  height: 22px;
}
.skills-manager-workspace-bar {
  padding: 8px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l2);
}
.skills-manager-workspace-select {
  width: 100%;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 4px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  font: var(--dsw-font-xxs-12);
}
.skills-manager-search {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l2);
}
.skills-manager-search__input {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 4px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  font: var(--dsw-font-xxs-12);
}
.skills-manager-search__input:focus-visible {
  outline: 1px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}
.skills-manager-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  row-gap: 6px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l2);
}
.skills-manager-btn {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border: 0;
  border-radius: 3px;
  color: var(--dsw-alias-label-tertiary);
  background: transparent;
  cursor: pointer;
  font: var(--dsw-font-xxs-12);
}
.skills-manager-btn:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
}
.skills-manager-btn:focus-visible {
  outline: 1px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}
.skills-manager-btn--primary {
  color: var(--dsw-alias-state-business-primary);
}
.skills-manager-add {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
.skills-manager-add input {
  height: 20px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 3px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  font: var(--dsw-font-xxs-12);
}
.skills-manager-list {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 6px;
  overflow-y: auto;
  overflow-x: hidden;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 6px;
  align-content: start;
}
.skills-manager-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  padding: 4px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 4px;
  cursor: pointer;
}
.skills-manager-row:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.skills-manager-row--selected {
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-state-business-primary);
}
.skills-manager-row__check {
  flex: none;
  width: 13px;
  height: 13px;
  margin: 0;
  accent-color: var(--dsw-alias-state-business-primary);
}
.skills-manager-row__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.skills-manager-row__status {
  flex: none;
  font-size: 11px;
}
.skills-manager-row__status--enabled {
  color: var(--dsw-alias-state-business-primary);
}
.skills-manager-row__status--disabled {
  color: var(--dsw-alias-label-dimmed);
}
.skills-manager-empty {
  padding: 16px;
  color: var(--dsw-alias-label-tertiary);
}
/* Composer trigger: a select-like chip beside the model selector
   (matches ui-model-selection's ToggleButton). */
.skills-manager-trigger {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  height: 28px;
  padding: 0 4px 0 8px;
  border: none;
  border-radius: 24px;
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  cursor: pointer;
}
.skills-manager-trigger:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.skills-manager-trigger:focus-visible {
  box-shadow: 0 0 0 2px var(--dsw-alias-border-l3);
}
.skills-manager-trigger__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.skills-manager-trigger__chevron {
  flex: 0 0 auto;
  color: var(--dsw-alias-label-caption);
  transition: transform 120ms ease;
}
.skills-manager-trigger__chevron--open {
  transform: rotate(180deg);
}
/* Centered overlay + dialog hosting the session panel (Modal primitive
   material: mask + blur, r24 dialog, layer-2 fill, inverted border). */
.skills-manager-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: var(--dsw-alias-bg-mask-1);
  backdrop-filter: var(--dsw-mask-blur);
}
.skills-manager-modal {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  width: min(560px, 90vw);
  max-height: 80vh;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-inverted);
  border-radius: 24px;
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: var(--dsw-shadow-lv3);
}
/* Let the hosted panel fill the dialog: the panel's own height:100% has
   no definite parent here, so turn it into a shrinkable flex item whose
   height is bounded by the dialog's max-height instead. */
.skills-manager-modal > .skills-manager-panel {
  height: auto;
  flex: 1 1 auto;
  min-height: 0;
  max-height: none;
}
.skills-manager-close {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 12px;
  border: none;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-xxs-12);
  cursor: pointer;
}
.skills-manager-close:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
`

interface Slots {
  register(
    decl: { inject?: (...args: never[]) => Record<string, unknown> } & Record<string, unknown>,
    component: (props: never) => React.ReactElement,
  ): unknown
  inject(slot: string, effect: () => unknown): unknown
}
