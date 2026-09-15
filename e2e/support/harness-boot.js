/*
 * Browser boot for the client-fixture project.
 *
 * It loads the plugin's *shipped* browser bundle (lib/client.js) through the
 * real dsh client-module contract — `window.__ModuleLoader__.load({ id, factory })`
 * with `react` and `@deepseek-ai/dsh-client-ui-primitives` resolved from a module
 * table — and mounts the slots the plugin registers into inert host surfaces.
 *
 * Everything the plugin talks to is scripted by support/fixture-server.ts:
 * the skill-list Fetch route, the settings scope, the `connection.rpc` fallback,
 * the sessions/workspaces controllers and the slot registry.
 *
 * Deliberate fidelity notes:
 *   - the slots are declared *after* `apply()`, exercising the plugin's
 *     `slots.inject` late-declaration path (the real boot order for out-of-tree
 *     bundles);
 *   - `sidebar.workspaces.entry` is NOT declared, mirroring stock
 *     dsh-v0.1.6-alpha.1 where that slot only exists with patch 0001;
 *   - the Toast primitive is a stub that renders `props.text` in a `role=status`
 *     region, so degradation notices stay assertable by text without pulling the
 *     whole first-party primitives bundle into the harness.
 */
(async function boot() {
  'use strict'

  const params = new URLSearchParams(window.location.search)
  const locale = params.get('locale') === 'zh' ? 'zh' : 'en'

  const readJson = async (url, init) => {
    const response = await fetch(url, init)
    if (!response.ok) throw new Error(`harness: ${url} -> ${response.status}`)
    return response.json()
  }
  const postJson = (url, body) => readJson(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

  const scenario = await readJson('/__harness/scenario')

  // ---- module table ------------------------------------------------------
  const primitives = {
    Toast: (props) => React.createElement('div', { role: 'status', className: 'harness-toast' }, props.text),
    IconSkillOutline16: () => React.createElement('svg', { width: 16, height: 16, 'aria-hidden': 'true' }),
    IconWarningOutline16: () => React.createElement('svg', { width: 14, height: 14, 'aria-hidden': 'true' }),
  }
  const loaded = new Map()
  window.__ModuleLoader__ = {
    load(entry) {
      if (typeof entry.factory !== 'function') throw new Error('harness: module entry has no factory')
      loaded.set(entry.id, entry.factory((name) => {
        if (name === 'react') return window.React
        if (name === '@deepseek-ai/dsh-client-ui-primitives') return primitives
        throw new Error(`harness: unmocked client external ${name}`)
      }))
    },
  }

  // ---- settings scope double --------------------------------------------
  const scopeState = {
    section: JSON.parse(JSON.stringify(scenario.settings)),
    status: scenario.settingsStatus,
    listeners: new Set(),
  }
  const notifyScope = () => { for (const listener of scopeState.listeners) listener() }

  // ---- slots -------------------------------------------------------------
  const declarations = new Map()
  const pending = new Map()
  const declared = new Set()
  let scheduled = false
  const scheduleRender = () => {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => { scheduled = false; render() })
  }
  const runPending = (slot) => {
    const effects = pending.get(slot) ?? []
    pending.set(slot, [])
    for (const effect of effects) effect()
  }
  const slots = {
    inject(slot, effect) {
      const effects = pending.get(slot) ?? []
      effects.push(effect)
      pending.set(slot, effects)
      if (declared.has(slot)) runPending(slot)
    },
    register(decl, component) {
      if (decl === null || typeof decl !== 'object' || typeof decl.name !== 'string') {
        throw new Error('harness: slot registration without a slot name')
      }
      const entries = declarations.get(decl.name) ?? []
      entries.push({ decl, component })
      declarations.set(decl.name, entries)
      scheduleRender()
    },
  }
  const declare = (slot) => { declared.add(slot); runPending(slot) }

  // ---- the ctx the plugin's apply() receives -----------------------------
  const i18n = { dictionaries: null, namespace: null }
  const ctx = {
    locale: {
      register(namespace, dictionaries) { i18n.namespace = namespace; i18n.dictionaries = dictionaries },
      bind() {
        return (key, values) => {
          const template = (i18n.dictionaries?.[locale] ?? i18n.dictionaries?.en ?? {})[key]
          if (typeof template !== 'string') return key
          return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (whole, name) => (
            values && name in values ? values[name] : whole
          ))
        }
      },
    },
    settingsScope: {
      bind(options) {
        const decode = typeof options?.decode === 'function' ? options.decode : (value) => value
        return {
          getSnapshot: () => (scopeState.status === 'ready'
            ? { status: 'ready', value: decode(scopeState.section) }
            : { status: 'unavailable' }),
          subscribe(listener) {
            scopeState.listeners.add(listener)
            return () => scopeState.listeners.delete(listener)
          },
          async set(field, value) {
            await postJson('/__harness/settings', { field, value })
            scopeState.section[field] = value
            notifyScope()
          },
          async unset(field) {
            await postJson('/__harness/settings', { unset: field })
            delete scopeState.section[field]
            notifyScope()
          },
        }
      },
    },
    get(name) {
      if (name === 'remote') {
        return {
          skills: {
            list: async (request) => {
              if (!scenario.listRouteAvailable && typeof request?.sessionId !== 'string') return { ok: false }
              return { ok: true, value: { skills: scenario.remoteSkills } }
            },
          },
        }
      }
      if (name === 'connection') {
        return {
          rpc: {
            call: async (channel, endpoint, payload) => {
              const result = await postJson('/__harness/rpc', { channel, endpoint, payload })
              return result
            },
          },
        }
      }
      return undefined
    },
    sessions: {
      list: {
        getSnapshot: () => scenario.sessions,
        subscribe: () => () => {},
      },
    },
    workspaces: {
      list: {
        getSnapshot: () => ({ items: scenario.workspaces }),
        subscribe: () => () => {},
      },
    },
    slots,
  }

  // ---- host surfaces that host the registered slots ----------------------
  const HARNESS_SLOTS = ['settings.section', 'conversation.view', 'conversation.input.right']

  function SettingsMount() {
    const sections = declarations.get('settings.section') ?? []
    const [active, setActive] = React.useState(0)
    if (sections.length === 0) return null
    const index = Math.min(active, sections.length - 1)
    const current = sections[index]
    return React.createElement(
      React.Fragment,
      null,
      React.createElement('nav', { 'aria-label': 'Settings sections' },
        sections.map((entry, entryIndex) => React.createElement('button', {
          key: entry.decl.id,
          type: 'button',
          'aria-current': entryIndex === index ? 'true' : undefined,
          onClick: () => setActive(entryIndex),
        }, entry.decl.label))),
      React.createElement('main', { className: 'harness-panel' }, React.createElement(current.component, {})),
    )
  }

  function ConversationMount() {
    const views = declarations.get('conversation.view') ?? []
    // No view is selected initially: a dsh conversation opens on the chat view,
    // and a contributed view's panel only mounts once its tab is chosen. This
    // keeps exactly one SkillPanel mounted per surface, as in the real client.
    const [active, setActive] = React.useState(null)
    if (views.length === 0) return null
    const current = active === null ? undefined : views[Math.min(active, views.length - 1)]
    const props = current !== undefined && typeof current.decl.inject === 'function'
      ? current.decl.inject(scenario.sessions.current)
      : {}
    return React.createElement(
      React.Fragment,
      null,
      React.createElement('div', { role: 'tablist', 'aria-label': 'Conversation views' },
        views.map((entry, entryIndex) => React.createElement('button', {
          key: entry.decl.id,
          type: 'button',
          role: 'tab',
          'aria-selected': entryIndex === active ? 'true' : 'false',
          onClick: () => setActive(entryIndex),
        }, entry.decl.label))),
      current === undefined
        ? null
        : React.createElement('div', { className: 'harness-panel' }, React.createElement(current.component, props)),
    )
  }

  function ComposerMount() {
    const controls = declarations.get('conversation.input.right') ?? []
    return React.createElement(
      'div',
      { className: 'harness-composer' },
      controls.map((entry) => {
        const props = typeof entry.decl.inject === 'function'
          ? entry.decl.inject(scenario.sessions.current)
          : {}
        return React.createElement(entry.component, { key: entry.decl.id, ...props })
      }),
    )
  }

  const roots = new Map()
  function mount(id, element) {
    let root = roots.get(id)
    if (root === undefined) {
      root = ReactDOM.createRoot(document.getElementById(id))
      roots.set(id, root)
    }
    root.render(element)
  }
  function render() {
    mount('mount-settings', React.createElement(SettingsMount))
    mount('mount-conversation', React.createElement(ConversationMount))
    mount('mount-composer-right', React.createElement(ComposerMount))
    document.documentElement.setAttribute('data-harness-ready', '1')
  }

  // ---- load and apply ----------------------------------------------------
  const loadScript = (src) => new Promise((resolveLoad, rejectLoad) => {
    const element = document.createElement('script')
    element.src = src
    element.onload = () => resolveLoad()
    element.onerror = () => rejectLoad(new Error(`harness: failed to load ${src}`))
    document.head.appendChild(element)
  })

  await loadScript('/plugin/client.js')
  const plugin = loaded.get('@royenheart/dsh-plugin-skills-manager')
  if (plugin === undefined || typeof plugin.apply !== 'function') {
    throw new Error('harness: /plugin/client.js did not register the skills-manager client plugin')
  }
  plugin.apply(ctx)
  for (const slot of HARNESS_SLOTS) declare(slot)
  render()
})().catch((error) => {
  document.documentElement.setAttribute('data-harness-error', String(error && error.message ? error.message : error))
  const target = document.getElementById('harness-root')
  if (target !== null) {
    const failure = document.createElement('p')
    failure.className = 'harness-failure'
    failure.textContent = `harness boot failed: ${String(error)}`
    target.appendChild(failure)
  }
  throw error
})
