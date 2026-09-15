# End-to-end suite — `@royenheart/dsh-plugin-skills-manager`

Playwright + Chromium, the same browser tooling the DeepSeek Harness repository
uses for its own web end-to-end lane. Target harness: **dsh-v0.1.6-alpha.1**.

```bash
cd ..                      # plugin root
npm install && npm run build   # the suite drives the built lib/client.js
cd e2e
npm install
npx playwright install chromium
npx playwright test
```

Two projects:

| Project | What it boots | Needs |
|---|---|---|
| `client-fixture` | the shipped `lib/client.js` in Chromium against a scripted dsh host seam served over real HTTP (`support/fixture-server.ts`) | `npm run build`, Chromium |
| `fullstack` | a real `dsh web` profile with the plugin installed as a bundle, in a throwaway `DSH_HOME` | a dsh launcher (see below); self-skips without one |

```bash
npx playwright test --project client-fixture   # hermetic UI coverage
npx playwright test --project fullstack        # real host; needs a dsh binary
```

Environment overrides (all optional):

| Variable | Meaning |
|---|---|
| `DSH_E2E_PLUGIN_ROOT` | plugin root; defaults to the parent of `e2e/` |
| `DSH_E2E_CLIENT_BUNDLE` | built bundle; defaults to `<root>/lib/client.js` |
| `DSH_E2E_REACT_ROOT` | directory shipping `react/umd` + `react-dom/umd` |
| `DSH_E2E_PORT` | client-fixture port, default `4319` |
| `DSH_E2E_DSH_BIN` | dsh launcher for the `fullstack` project |

## Why two projects

The plugin has a browser half (`src/client.ts`, shipped as `lib/client.js`) and a
host half (`src/index.ts`, mounted as a profile bundle row).

* The browser half is a pure dsh client plugin: it only touches documented client
  seams (`locale`, `settingsScope`, `slots`, `connection.rpc`, `remote.skills`,
  `sessions`, `workspaces`) plus the plugin's own authenticated Fetch route. The
  `client-fixture` project loads the **real built bundle** through the real
  `window.__ModuleLoader__.load({ id, factory })` contract and scripts those
  seams, so every UI behaviour — scope precedence, batch selection, degradation
  probes, the settings-write path, the RPC fallback — is exercised for real in
  Chromium.
* The host half can only be proven by a real harness, so `fullstack` boots one.

## Status of the `fullstack` project on dsh-v0.1.6-alpha.1

**The plugin's host row does not load.** `dsh web` aborts before serving:

```
Error: dsh: plugin tree failed to load: failed to apply loader entry skills-manager
(@royenheart/dsh-plugin-skills-manager): cannot get property "webServer" without inject
    at HostConnectionService.register (@deepseek-ai/dsh-client-connection/lib/index.js)
    at Object.handle (@deepseek-ai/dsh-client-connection/lib/index.js)
    at [cordis.init] (…/dsh-plugin-skills-manager/lib/index.js)
```

`connection.rpc.handle()` registers its channel through the **reading** context
(Cordis service tracing: `owner = this.ctx` is the caller), and registration ends
in `owner.webServer.register(route)`. `src/index.ts` reaches the channel via
`this.ctx.get('connection')` from the service's own context, which does not
inject `webServer`, so the access throws and the whole tree fails to load. The
in-tree pattern in `@deepseek-ai/dsh-api-gateway` is
`ctx.inject(['connection', 'webServer'], (webCtx) => …)`.

Consequences: `GET /api/skills-manager/skills` and the `/skills-manager` RPC
channel are unreachable on the target harness, and no browser surface is served
at all. The four tests in `fullstack/host-integration.spec.ts` are the regression
harness for this; their failure message carries the boot output. `index.json`
records the affected features as `failing`.

## Determinism rules used by every spec

* **No network-idle waits.** Navigation uses `domcontentloaded` plus a harness
  readiness gate; feature readiness is asserted through roles/text.
* **No single-sample DOM assertions.** `support/settle.ts` polls until two
  consecutive reads agree for counts and text; state assertions rely on
  happens-before (a row flips only after its settings write round-trips).
* **Roles and accessible names, not host internals.** No dsh `data-*` attribute
  is ever read. The only class selectors are the plugin's own
  `skills-manager-*` containers, used to scope a heading to its panel.
* **Geometry without baselines.** `support/geometry.ts` asserts containment,
  non-overlap and no horizontal overflow instead of screenshot diffs.
* **A console/pageerror tripwire on every spec** (`support/client-fixtures.ts`):
  any `console.error`, page error or unhandled rejection fails the test.

## Layout

```
e2e/
  playwright.config.ts        two projects, serial, pinned viewport
  specs/                      client-fixture specs (one per user-visible surface)
  fullstack/                  real dsh web host specs
  support/
    fixture-server.ts         scripted dsh host: Fetch route, RPC channel, control plane
    harness-page.html         inert host page with the slot mount points
    harness-boot.js           module loader + ctx double + slot mounts (browser side)
    client-fixtures.ts        Playwright fixtures (server, scenario, journal, tripwire)
    dsh-host.ts               real `dsh web` scaffold for the fullstack project
    settle.ts                 poll-until-two-consecutive-reads-agree
    geometry.ts               containment / overlap / overflow invariants
    ui.ts                     panel + row locators, row-state assertions
    scenario.ts               scripted host state and interaction journal
```

## Coverage ledger

`../index.json` lists every user-visible feature with the spec that covers it.
Conventions used here:

* `state` is the observed result of this suite on dsh-v0.1.6-alpha.1:
  22 tests pass in `client-fixture`, the 5 `fullstack` tests fail on the boot
  defect above, and 4 tests are skipped with their reason
  (`specs/workspace-overflow-entry.spec.ts`, `specs/unexercised-on-target.spec.ts`).
* `lastPassedFor` is `null` whenever the feature has not been observed passing on
  any harness version — a row is never credited to a version it did not pass on.
* The three `unknown` features (workspace overflow row, model-catalog
  enforcement, `/`-picker freshness) plus the installer each carry their reason
  in the spec file's comment, as required.

