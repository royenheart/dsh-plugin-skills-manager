/**
 * Client (browser) half of the skills-manager plugin.
 *
 * Data flow:
 *   - OVERRIDES: `ctx.configForms.get('skills-manager')`, the official
 *     settings form for this plugin's own profile entry. On a non-loopback
 *     page dsh keeps that form process-local, so the client falls back to the
 *     official `ctx.remote.settings` Remote (describe + update) — the same
 *     authenticated settings RPC every settings page uses, with no plugin
 *     channel of its own;
 *   - SKILL LIST: GET the plugin HTTP route (host `ctx.skills.list` already
 *     has `source` and `{ cwd }`). Falls back to the official session-addressed
 *     `ctx.remote.skills.list` when that route is missing.
 *
 * Two dsh patches remain for UX only (workspace overflow + `/` picker
 * freshness). Enforcement lives on each preset standing layer and does not
 * need a registry merge patch. Missing capabilities surface through dsh's
 * native transient Toast plus an inline panel banner.
 *
 * Surfaces:
 *   - `settings.section` page for GLOBAL skill settings and a workspace tab
 *     (the workspace list comes from `ctx.workspaces`, so no dsh slot);
 *   - `sidebar.workspaces.entry` per-workspace overflow-menu entry (patch
 *     0001 declares the slot);
 *   - `conversation.view` tab ("技能") beside the trajectory tab for
 *     EXISTING sessions;
 *   - `conversation.input.right` trigger beside the model selector for a
 *     (new) session's skill panel.
 */

import * as React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { IconSkillOutlineRegular, IconWarningOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
// The `Context.locale` / `Context.slots` / `Context.configForms` /
// `Context.remote` / `Context.sessions` client-side augmentations live in each
// package's `./client` types subpath (not the root).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the SlotRegistry service merge (ctx.slots).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-api-remotes/client'

import { dictionaries, NAMESPACE } from './locales/index.ts'
import type { SkillManagerKey } from './locales/keys.ts'
import { normalizeSection, resetScopeInSection, setOverrideInSection, setOverridesInSection, SETTINGS_NAMESPACE, fromStoreData, toStoreData, type SkillsManagerSection } from './core/settings-schema.ts'
import { allOverrideNames, EMPTY_STORE, resolveSkillState, type ScopeKind, type SkillStateStoreData } from './core/scope.ts'
import { isGlobalSource, isManagedSource } from './core/skill-filter.ts'
import { SKILLS_ENDPOINT, type SkillsListResponse } from './core/skills-http.ts'
import { remoteValue, type RemoteAnswer } from './core/remote-result.ts'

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

/** The official per-entry settings form this client consumes (`ctx.configForms.get`). */
interface ConfigFormFace {
  getSnapshot(): { status: string; value?: SkillsManagerSection; revision?: number }
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<boolean>
  unset(field: string): Promise<boolean>
}

/** One namespace row from the official settings Remote's `describe`. */
interface SettingsNamespaceLike {
  readonly ns: string
  readonly value: unknown
  readonly revision: number
}

/**
 * The official `settings` Remote namespace (`ctx.remote.settings`). dsh resolves
 * the Host persistence for this transport itself, so a non-loopback browser
 * reaches the same profile-entry write path as a loopback one. Every method is
 * a Typert `@Remote` unary call, so the answer is a `RemoteResult` envelope.
 */
interface SettingsRemoteFace {
  describe(): Promise<RemoteAnswer<{ readonly namespaces: readonly SettingsNamespaceLike[] }>>
  update(
    ns: string,
    patch: Record<string, unknown>,
    expectedRevision: number | undefined,
  ): Promise<RemoteAnswer<SettingsNamespaceLike>>
}

/**
 * Remote-browser overrides fallback. `ctx.configForms` keeps a non-loopback
 * page process-local (its snapshot is `unavailable`), so on that arm this hook
 * reads and writes the same settings namespace through the official settings
 * Remote. Success makes the panel fully functional; failure reports `degraded`
 * so the caller keeps the compat banner and disables writes.
 */
function useRemoteSettings(
  form: ConfigFormFace,
  remote: SettingsRemoteFace | undefined,
): {
  store: SkillStateStoreData
  ready: boolean
  degraded: boolean
  mutate: (field: string, value: unknown) => Promise<boolean>
} {
  const settingsUnavailable = form.getSnapshot().status === 'unavailable'
  const [store, setStore] = React.useState<SkillStateStoreData>(EMPTY_STORE)
  const [probe, setProbe] = React.useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  /** Revision of the last accepted namespace view; fences the next write. */
  const revision = React.useRef<number | undefined>(undefined)

  React.useEffect(() => {
    if (!settingsUnavailable || remote === undefined) {
      setStore(EMPTY_STORE)
      revision.current = undefined
      setProbe('idle')
      return
    }
    let cancelled = false
    setProbe('loading')
    const load = async () => {
      try {
        // 0.1.7 answers `{ ok, value }`; a carrier that returns the bare
        // describe view passes it through unchanged.
        const view = remoteValue(await remote.describe())
          ?.namespaces.find(candidate => candidate.ns === SETTINGS_NAMESPACE)
        if (cancelled) return
        if (view !== undefined) {
          setStore(toStoreData(normalizeSection(view.value)))
          revision.current = view.revision
          setProbe('ready')
        } else {
          setStore(EMPTY_STORE)
          revision.current = undefined
          setProbe('failed')
        }
      } catch {
        if (!cancelled) {
          setStore(EMPTY_STORE)
          revision.current = undefined
          setProbe('failed')
        }
      }
    }
    void load()
    return () => { cancelled = true }
  }, [settingsUnavailable, remote, form])

  const mutate = React.useCallback(async (field: string, value: unknown): Promise<boolean> => {
    if (remote === undefined) return false
    try {
      const view = remoteValue(
        await remote.update(SETTINGS_NAMESPACE, { [field]: value }, revision.current),
      )
      if (view === undefined) return false
      setStore(toStoreData(normalizeSection(view.value)))
      revision.current = view.revision
      setProbe('ready')
      return true
    } catch {
      return false
    }
  }, [remote])

  return {
    store,
    ready: probe === 'ready',
    degraded: settingsUnavailable && (remote === undefined || probe === 'failed'),
    mutate,
  }
}

/** The session-addressed skill catalog face the first-party fallback consumes (`ctx.remote.skills`). */
interface SkillsRemoteFace {
  list(
    request: { sessionId: string },
    signal?: AbortSignal,
  ): Promise<RemoteAnswer<{ readonly skills: readonly SkillEntry[] }>>
}

interface SkillEntry {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly modelInvocable?: boolean
  /** Present on the plugin HTTP list and on a patched first-party skill.list. */
  readonly source?: string
}

/**
 * The sessions-service face we read the workspace link from. `current` is a
 * legacy selection field: dsh 0.1.7 keeps Session selection in the workspace
 * view, so the list snapshot carries only `byId` and the global page falls back
 * to a session-less list request.
 */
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

/** Load the management list from the plugin HTTP route. Undefined on any miss. */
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
export const inject = ['locale', 'configForms', 'slots', 'remote', 'sessions', 'workspaces']

export function apply(ctx: Context): void {
  ctx.locale.register(NAMESPACE, dictionaries)
  const t = ctx.locale.bind(NAMESPACE) as unknown as Translate

  // The plugin's profile entry IS its settings namespace, so the official
  // per-entry form is the loopback transport. On a non-loopback page that form
  // reports `unavailable` and the panel switches to the official settings
  // Remote (see `useRemoteSettings`).
  const scope = ctx.configForms.get(SETTINGS_NAMESPACE) as unknown as ConfigFormFace
  // Official Remote namespaces: `settings` for the overrides fallback and
  // `skills` for the session-addressed first-party catalog.
  const remote = ctx.remote as unknown as {
    settings?: SettingsRemoteFace
    skills?: SkillsRemoteFace
  }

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

  registerSettingsSection(slots, t, scope, remote, sessions, workspaces)
  registerSessionTab(slots, t, scope, remote, sessions)
  registerNewSessionControl(slots, t, scope, remote, sessions)
  registerWorkspaceEntry(slots, t, scope, remote, sessions)
}

/** The Remote namespaces every panel reads through. */
interface RemoteFaces {
  readonly settings?: SettingsRemoteFace
  readonly skills?: SkillsRemoteFace
}

function SkillPanel(props: {
  title: string
  scopeKind: ScopeKind
  scopeKey?: string
  sessionId?: string
  t: Translate
  scope: ConfigFormFace
  remote?: RemoteFaces
  sessions?: SessionsFace
}): React.ReactElement {
  const { title, scopeKind, scopeKey, sessionId, t, scope, remote, sessions } = props
  const settingsFallback = useRemoteSettings(scope, remote?.settings)
  const [, force] = React.useReducer((n: number) => n + 1, 0)
  const [entries, setEntries] = React.useState<readonly SkillEntry[]>([])
  const [newName, setNewName] = React.useState('')
  const [selection, setSelection] = React.useState<ReadonlySet<string>>(new Set<string>())
  const [anchor, setAnchor] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState('')
  /** Workspace listing degradation loaded for `loadedListingKey`:
   * none | session fallback | manual names only. */
  const [loadedListingFallback, setLoadedListingFallback] = React.useState<'none' | 'session' | 'manual'>('none')
  /** Host standing-layer enforcement probe from the plugin HTTP list. */
  const [enforcementOk, setEnforcementOk] = React.useState<boolean | undefined>(undefined)
  /** Native dsh transient toast owned by this panel (keyed by seq for repeats). */
  const [notice, setNotice] = React.useState<{ seq: number; text: string } | null>(null)
  const noticeSeq = React.useRef(0)
  /** Settings writes must refetch skill.list: the RPC reflects the host's fresh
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
  // right now (the skill.list RPC is session-addressed).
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
  //   - global:  the current session (the RPC is session-addressed; its skills
  //              are filtered to global sources below);
  //   - workspace: the workspace path (plugin HTTP, or first-party { cwd }).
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
    // The plugin HTTP list is standing-scope addressed, so the global page can
    // query it without a Session: dsh 0.1.7's Session list snapshot carries no
    // selection field, and an empty request resolves the default standing
    // scope. A session-addressed request is used when a session id is known.
    const primaryRequest = scopeKind === 'workspace'
      ? (discoveryCwd === undefined ? undefined : { cwd: discoveryCwd })
      : scopeKind === 'global'
        ? (discoverySessionId === undefined ? {} : { sessionId: discoverySessionId })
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
      // Official session-addressed catalog: user-invocable skills without a
      // source string, so every row takes the `sourceMissing` fallback below
      // (shown, with the source-compat notice). The answer is a RemoteResult.
      const primaryAnswer = discoverySessionId === undefined
        ? undefined
        : await remote?.skills?.list({ sessionId: discoverySessionId }, controller.signal).catch(() => undefined)
      const primary = remoteValue(primaryAnswer)
      if (controller.signal.aborted) return
      if (primary !== undefined) {
        setEntries(primary.skills)
        setLoadedListingFallback('none')
        setLoadedListingKey(listingKey)
        return
      }
      // Fallback when the plugin HTTP route is missing and the primary list
      // cannot address this scope: reuse an attached session under the same
      // workspace.
      if (scopeKind === 'workspace' && discoveryCwd !== undefined && sessions) {
        const byId = sessions.list.getSnapshot().byId ?? {}
        for (const [fallbackSessionId, info] of Object.entries(byId)) {
          if (info?.cwd !== discoveryCwd) continue
          const fallbackAnswer = await remote?.skills?.list({ sessionId: fallbackSessionId }, controller.signal).catch(() => undefined)
          const fallback = remoteValue(fallbackAnswer)
          if (controller.signal.aborted) return
          if (fallback !== undefined) {
            setEntries(fallback.skills)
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
  }, [remote, scopeKind, discoverySessionId, discoveryCwd, sessions, listingEpoch])

  const snapshot = scope.getSnapshot()
  const section = snapshot.value ?? {}
  const settingsUnavailable = snapshot.status === 'unavailable'
  // On a non-loopback page the settings form is memory-mode/unavailable; when
  // the official settings Remote fallback is ready, it supplies the store and
  // the section every write is computed from.
  const store = settingsUnavailable ? settingsFallback.store : toStoreData(section)
  const writeSection = settingsUnavailable ? fromStoreData(settingsFallback.store) : section

  // Writes stay disabled while the settings form is unavailable AND the
  // settings Remote fallback has not proven ready.
  const writesDisabled = settingsUnavailable && !settingsFallback.ready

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
  // skill.list rows without a source string → the source patch is absent; the
  // fallback below treats every discovered entry as managed.
  const sourceMissing = listingFresh && entries.length > 0 && entries.some(entry => typeof entry.source !== 'string' || entry.source === '')
  // Plugin HTTP reports whether standing-layer enforcement won. On the
  // first-party skill.list fallback, a disabled name still listed means the
  // host catalog did not hide it.
  const denyBroken = listingFresh && (
    enforcementOk === false
    || (enforcementOk === undefined && entries.some(entry => !resolveSkillState(store, entry.name, view).enabled))
  )
  const degradations: { key: string; text: string }[] = []
  if (settingsUnavailable && settingsFallback.degraded) degradations.push({ key: 'settings', text: t('compat.settings') })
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

  // Union of skill.list names and every name already carrying an override, so a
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

  // Persist one field write through whichever official transport is live, and
  // refresh the skill listing after a fallback write (the settings form's own
  // subscription already bumps it on the loopback arm).
  const persist = (field: string, value: unknown) => {
    if (!settingsUnavailable) {
      scope.set(field, value).catch(() => {})
      return
    }
    void settingsFallback.mutate(field, value).then((ok) => { if (ok) bumpListing() })
  }

  const toggle = (name: string, enabled: boolean) => {
    if (writesDisabled) return
    const { field, value } = setOverrideInSection(writeSection, scopeKind, scopeKey ?? sessionId, name, enabled)
    persist(field, value)
  }

  const toggleSelected = (enabled: boolean) => {
    if (writesDisabled) {
      setSelection(new Set<string>())
      setAnchor(null)
      return
    }
    const { field, value } = setOverridesInSection(writeSection, scopeKind, scopeKey ?? sessionId, [...selection], enabled)
    persist(field, value)
    setSelection(new Set<string>())
    setAnchor(null)
  }

  const clearSelection = () => {
    setSelection(new Set<string>())
    setAnchor(null)
  }

  const resetScope = () => {
    if (writesDisabled) return
    const { field, value } = resetScopeInSection(writeSection, scopeKind, scopeKey ?? sessionId)
    persist(field, value)
    clearSelection()
  }

  // Add a skill by name (useful for scopes where the session-addressed
  // skill.list is unavailable); the new override starts as "disabled" so it
  // appears in the list and can be toggled.
  const addSkill = () => {
    const name = newName.trim()
    if (!name) return
    if (writesDisabled) return
    const { field, value } = setOverrideInSection(writeSection, scopeKind, scopeKey ?? sessionId, name, false)
    persist(field, value)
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
          icon: React.createElement(IconWarningOutlineRegular, { size: 14 }),
          onDone: () => { setNotice(null) },
        })
      : null,
  )
}

function SkillsSettingsSection(props: {
  t: Translate
  scope: ConfigFormFace
  remote?: RemoteFaces
  sessions?: SessionsFace
  workspaces?: WorkspacesFace
}): React.ReactElement {
  const { t, scope, remote, sessions, workspaces } = props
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
      ? React.createElement(SkillPanel, { title: t('page.global-title'), scopeKind: 'global', t, scope, remote, sessions })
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
            ? React.createElement(SkillPanel, { title: t('page.workspace-title'), scopeKind: 'workspace', scopeKey: effectiveWorkspacePath, t, scope, remote, sessions })
            : React.createElement('p', { className: 'skills-manager-empty' }, t('workspace.empty')),
        ),
  )
}

function registerSettingsSection(slots: Slots, t: Translate, scope: ConfigFormFace, remote?: RemoteFaces, sessions?: SessionsFace, workspaces?: WorkspacesFace): void {
  // A label thunk (not a resolved string) so the shell re-reads it after a
  // locale switch, matching every shipped registrant.
  slots.inject('settings.section', () => slots.register({ name: 'settings.section', id: 'skills-manager', order: 900, label: () => t('nav.settings-section') }, () =>
    React.createElement(SkillsSettingsSection, { t, scope, remote, sessions, workspaces }),
  ))
}

function registerSessionTab(slots: Slots, t: Translate, scope: ConfigFormFace, remote?: RemoteFaces, sessions?: SessionsFace): void {
  slots.inject('conversation.view', () => slots.register({ name: 'conversation.view', id: 'skills', order: 200, label: () => t('nav.session-tab') }, (inject: { sessionId?: string }) =>
    React.createElement(SkillPanel, { title: t('page.session-title'), scopeKind: 'session', sessionId: inject.sessionId, t, scope, remote, sessions }),
  ))
}

function registerNewSessionControl(slots: Slots, t: Translate, scope: ConfigFormFace, remote?: RemoteFaces, sessions?: SessionsFace): void {
  slots.inject('conversation.input.right', () => slots.register({ name: 'conversation.input.right', id: 'skills-manager', order: 100 }, (inject: { sessionId?: string }) =>
    React.createElement(SkillsTrigger, { t, scope, remote, sessionId: inject.sessionId, sessions }),
  ))
}

/**
 * A "技能" trigger beside the model selector for a (new) session: a
 * select-like button that pops a self-contained overlay hosting the session
 * skill panel.
 */
function SkillsTrigger(props: {
  t: Translate
  scope: ConfigFormFace
  remote?: RemoteFaces
  sessionId?: string
  sessions?: SessionsFace
}): React.ReactElement {
  const { t, scope, remote, sessionId, sessions } = props
  const settingsFallback = useRemoteSettings(scope, remote?.settings)
  const [open, setOpen] = React.useState(false)
  const [notice, setNotice] = React.useState<{ seq: number; text: string } | null>(null)
  const noticeSeq = React.useRef(0)
  const [, force] = React.useReducer((n: number) => n + 1, 0)

  // Re-render when the settings form settles (loading -> ready/unavailable),
  // so the settings Remote fallback probe starts/ends at the right time.
  React.useEffect(() => scope.subscribe(() => { force() }), [scope])

  // The composer trigger is mounted for the whole page, so it is the earliest
  // surface that can tell the user about load-time degradations: the missing
  // workspace slot, and overrides that can neither use the settings namespace
  // nor the official settings Remote fallback (the probe settles to 'failed').
  React.useEffect(() => {
    if (settingsFallback.degraded && announceOnce('settings')) {
      noticeSeq.current += 1
      setNotice({ seq: noticeSeq.current, text: t('compat.settings') })
    }
  }, [settingsFallback.degraded, t])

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
        React.createElement(SkillPanel, { title: t('page.session-title'), scopeKind: 'session', sessionId, t, scope, remote, sessions }),
      ),
    ),
    notice !== null
      ? React.createElement(Toast, {
          key: notice.seq,
          text: notice.text,
          icon: React.createElement(IconWarningOutlineRegular, { size: 14 }),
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
 * The `icon` option rides the patched list slot so the overflow row shows a
 * leading SVG like Rename/Delete; a build that declares the slot but
 * predates `icon` ignores the unknown field.
 */
function registerWorkspaceEntry(
  slots: Slots,
  t: Translate,
  scope: ConfigFormFace,
  remote?: RemoteFaces,
  sessions?: SessionsFace,
): void {
  slots.inject('sidebar.workspaces.entry', () => slots.register({
    name: 'sidebar.workspaces.entry',
    id: 'skills-manager',
    label: () => t('nav.workspace-entry'),
    order: 100,
    icon: React.createElement(IconSkillOutlineRegular),
  }, (inject: { workspacePath?: string }) =>
    React.createElement(SkillPanel, { title: t('page.workspace-title'), scopeKind: 'workspace', scopeKey: inject.workspacePath, t, scope, remote, sessions }),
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
  register(decl: object, component: (inject: Record<string, unknown>) => React.ReactElement): unknown
  inject(slot: string, effect: () => unknown): unknown
}
