# Remote browser persistence for skills-manager

Status: implemented.

## Problem

The skills-manager client writes skill overrides through
`ctx.settingsScope.bind({ namespace: 'skills-manager' })`. That is the correct
transport on loopback, but dsh deliberately disables Host settings persistence
for any browser whose page URL is not loopback:

- `ui-settings` resolves `persistence = ctx.remote.$host.isLoopback ? 'host' : 'memory'`
  (`packages/client/ui-settings/src/client/index.ts`).
- `ctx.remote.$host.isLoopback` comes from `ctx.connection.isLoopback`, which is
  `isLoopbackHostname(location.hostname)` for a served page
  (`packages/client/connection/src/client/index.ts`).
- `isLoopbackHostname` only accepts `localhost`, `[::1]`, and `127.x.x.x`
  (`packages/client/connection/src/loopback-hostname.ts`).

So a browser that reaches dsh through a reverse proxy from another machine
(e.g. `https://<proxy-host>:<proxy-port>`) gets a settings scope whose status is
`unavailable` and whose `set()` is a no-op. The client used to report the
`compat.settings` banner and disable every write.

This is not a proxy configuration bug. Rewriting `Host` / `Origin` upstream
only satisfies dsh's server-side `/api` trust fence; it cannot change the
browser's `location.hostname`, so the client-side settings gate still applies.

## Design

Add a small, authenticated RPC surface owned by the skills-manager host plugin.
The browser keeps using `settingsScope` on loopback, and falls back to this RPC
surface only when the settings scope reports `unavailable` (memory mode).

### Channel

- Channel: `/skills-manager` (a single path segment, as required by
  `client-connection`'s channel pattern).
- Endpoints:
  - `overrides/get` — return the full `skills-manager` section.
  - `overrides/apply` — apply `set` / `clear` operations for one scope.
  - `overrides/reset` — clear every override in one scope.

All payloads and responses are JSON-serializable plain objects. The response
shape follows the dsh connection RPC result shape:
`{ ok: true, value }` or `{ ok: false, error: { code, message, details } }`.

### Authentication

The host plugin registers the channel with `ctx.connection.rpc.handle`. The
`client-connection` host plugin owns the physical route and runs every request
through its normal `requestRejection` first:

1. Host/Origin trust fence (`isTrustedApiRequest`), then
2. dsh web session cookie verification (`BrowserAuth.isAuthenticated`).

This is exactly the same authentication as dsh's own `/api` RPC. The plugin
does **not** register a bare `webServer` write route, so it does not introduce
an unauthenticated write path.

Because the channel is authenticated by the same session cookie as the rest of
the web UI, it works both on loopback and through a proxy that forwards the
cookie (or injects one, as the deploy layer does). HTTPS is not required by
this channel itself; the session cookie is not `Secure`-flagged. Transport
encryption remains a deployment decision for the whole dsh web, exactly as
before.

### Host side

- The channel is registered only when `ctx.get('connection')` provides an
  `rpc.handle` method (web compositions). Headless/minimal compositions skip
  the channel and keep the existing settings-scope behavior.
- The skills **read** route is registered on the same connection service
  (`ctx.connection.fetch`, exact `GET`/`HEAD /api/skills-manager/skills`), so
  the list surface shares this channel's trust boundary instead of the bare
  `webServer` route earlier releases used.
- `overrides/get` returns `fromStoreData(this.store)`.
- `overrides/apply` validates the payload, applies it with the existing pure
  `withOverride` / `withoutOverride` helpers, then persists through the host
  plugin's own `settingsScope.replace(...)` and emits the change. The host-side
  settings scope always runs on the host and is not subject to the browser
  loopback gate, so writes still land in `settings.yaml`.
- `overrides/reset` clears one scope the same way.

The pure parsing/application logic lives in `src/core/overrides-rpc.ts` and is
unit-tested without any dsh dependency.

### Client side

- `apply` passes the connection `rpc` face to the panels alongside the existing
  `settingsScope`.
- Each panel computes:
  - `settingsUnavailable = scope.getSnapshot().status === 'unavailable'`
  - a fallback probe to `overrides/get` when `settingsUnavailable` is true.
- If the probe succeeds, the panel reads/writes through the RPC channel and is
  fully functional.
- If the probe fails (401/403/network error/absent channel), the panel reports
  the existing `compat.settings` degradation and keeps writes disabled, so the
  UI never pretends a write persisted.

### Proxy / deploy notes

No proxy changes are required. The deploy layer already forwards all paths to
the loopback dsh port and injects the Host/Origin/Cookie headers needed by the
trust fence and browser authentication. The new `/skills-manager/*` path is
covered by the same catch-all `reverse_proxy`.

Security boundary: with the proxy rewriting Host/Origin and injecting the
session cookie, the proxy itself is the trust boundary — the same boundary that
already applies to dsh's own `/api`. The channel adds no weaker path. Keep the
proxy bound to trusted interfaces (or add firewall / basic auth) exactly as
recommended for dsh web itself.

## Example requests

```text
POST /skills-manager/overrides/get
content-type: application/json

{"type":"client-request","rpcId":"…","method":"overrides/get","payload":{}}
```

```text
POST /skills-manager/overrides/apply
content-type: application/json

{
  "type": "client-request",
  "rpcId": "…",
  "method": "overrides/apply",
  "payload": {
    "scope": { "kind": "workspace", "key": "/srv/work" },
    "set": { "pdf": false },
    "clear": ["summarize"]
  }
}
```

```text
POST /skills-manager/overrides/reset
content-type: application/json

{
  "type": "client-request",
  "rpcId": "…",
  "method": "overrides/reset",
  "payload": {
    "scope": { "kind": "session", "key": "session-id" }
  }
}
```

`rpcId` is generated by `ctx.connection.rpc.call`; callers do not build the
envelope by hand.
