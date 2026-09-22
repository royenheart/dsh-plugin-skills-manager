# Remote browser persistence for skills-manager

Status: implemented on dsh 0.1.7-alpha.1 through official seams only.

## Problem

The skills-manager client writes skill overrides through the settings transport.
dsh deliberately keeps a browser whose page URL is not loopback on a
process-local settings path:

- `ui-settings` resolves `persistence = ctx.remote.$host.isLoopback ? 'host' : 'memory'`
  (`packages/client/ui-settings/src/client/index.ts`), and the shared
  `ConfigForms`/`ConfigFormController` it provides refuses every write in
  `memory` mode (`enqueue()` returns `false` without calling the Host).
- `ctx.remote.$host.isLoopback` comes from `ctx.connection.isLoopback`, which is
  `isLoopbackHostname(location.hostname)` for a served page
  (`packages/client/connection/src/client/index.ts`).
- `isLoopbackHostname` only accepts `localhost`, `[::1]`, and `127.x.x.x`
  (`packages/client/connection/src/loopback-hostname.ts`).

So a browser that reaches dsh through a reverse proxy from another machine
(e.g. `https://<proxy-host>:<proxy-port>`) gets a settings form whose status is
`unavailable` and whose writes are no-ops. Without a fallback the panel would
report the `compat.settings` banner and disable every write.

This is not a proxy configuration bug. Rewriting `Host` / `Origin` upstream
only satisfies dsh's server-side `/api` trust fence; it cannot change the
browser's `location.hostname`, so the client-side persistence gate still
applies.

## Design

The plugin keeps using the official per-entry settings form on loopback and
falls back to the official **settings Remote** when that form reports
`unavailable`. It registers no RPC channel of its own.

### Namespace

The plugin's settings namespace is its own profile entry id (`skills-manager`,
set by `cordis.patch.yml`). dsh 0.1.7 derives settings namespaces from profile
entries: the schema is the plugin's exported `Config`, the form is served for
that entry, and edits persist into the profile patch rather than
`settings.yaml`. The plugin's `global` / `workspaces` / `sessions` fields are
declared `.volatile()`, so the settings form edits them without remounting and
the host re-reads them on `loader/volatile-update`.

### Channel

No plugin-owned channel. The fallback calls the official
`ctx.remote.settings` namespace (`SettingsController` in
`packages/api/settings-controller`):

- `describe()` — returns every namespace's redacted value and revision; the
  plugin picks `skills-manager`.
- `update(ns, patch, expectedRevision)` — merges one field and answers with the
  namespace's new view and revision.

Every Remote method answers with a `RemoteResult` envelope (`{ ok: true, value }`
or `{ ok: false, error }`); the plugin unwraps it in one place
(`src/core/remote-result.ts`) and treats a refusal as the existing
`compat.settings` degradation. All payloads and responses are JSON-serializable
plain objects; failures arrive as `RemoteError`s and surface as the existing
`compat.settings` degradation.

### Authentication and trust

`ctx.remote.settings` rides the ordinary Gateway Remote stream. The Host
applies its normal request rejection first — Host/Origin trust fence
(`isTrustedApiRequest`) and dsh web session cookie verification
(`BrowserAuth.isAuthenticated`) — exactly like dsh's own settings pages. The
plugin therefore introduces no unauthenticated write path and no second
transport.

Because the channel is authenticated by the same session cookie as the rest of
the web UI, it works both on loopback and through a proxy that forwards the
cookie (or injects one, as the deploy layer does). HTTPS is not required by
this channel itself; the session cookie is not `Secure`-flagged. Transport
encryption remains a deployment decision for the whole dsh web, exactly as
before.

### Host side

- `SkillManagerService` no longer registers a namespace or persists writes. It
  reads its resolved `Config` (`global` / `workspaces` / `sessions`) into the
  store, invalidates providers on `loader/volatile-update`, and exposes the
  enforcement/list HTTP route.
- `syncStandingBinds` retains each preset generation with
  `agentPresets.acquireScope(id)` and registers the rank-50 block provider into
  that scope; the lease is released when the bind is replaced or the plugin
  disposes.
- A write from the browser goes through `ctx.settings` on the Host (owned by
  `SettingsController`), which persists it and emits the Loader volatile merge
  the plugin listens for. Headless/minimal compositions without a connection
  service keep working: the client simply reports the settings degradation and
  shows the panel read-only.

### Client side

- `apply` binds `ctx.configForms.get('skills-manager')` as the primary
  transport.
- Each panel computes `settingsUnavailable = form.getSnapshot().status === 'unavailable'`.
- When it is `true`, `useRemoteSettings` probes `ctx.remote.settings.describe()`
  once; if the namespace is served, the panel reads/writes through
  `ctx.remote.settings.update` and is fully functional.
- If the probe fails (namespace absent, 401/403, network error), the panel
  reports the existing `compat.settings` degradation and keeps writes disabled,
  so the UI never pretends a write persisted.

### Proxy / deploy notes

No proxy changes are required. The deploy layer already forwards all paths to
the loopback dsh port and injects the Host/Origin/Cookie headers needed by the
trust fence and browser authentication; `/api` carries this fallback like every
other Remote call.

Security boundary: with the proxy rewriting Host/Origin and injecting the
session cookie, the proxy itself is the trust boundary — the same boundary that
already applies to dsh's own `/api`. The fallback adds no weaker path. Keep the
proxy bound to trusted interfaces (or add firewall / basic auth) exactly as
recommended for dsh web itself.
