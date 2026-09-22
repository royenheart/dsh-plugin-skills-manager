# `@royenheart/dsh-plugin-skills-manager`

[![dsh](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Froyenheart%2Fdsh-plugin-skills-manager%2Frefs%2Fheads%2Fdsh-migrate%2Fstate%2Fbadge.json)](https://github.com/royenheart/dsh-plugin-skills-manager/tree/dsh-migrate/state)

dsh plugin: enable or disable skills in **session > workspace > global** scopes (then `default(enabled)`). A disable applies to both the model skill catalog and user `/skill` invocation.

---

<center> <img style="width:95%;border-radius: 0.3125em; box-shadow: 0 2px 4px 0 rgba(34,36,38,.12),0 2px 10px 0 rgba(34,36,38,.08);" src="./assets/global-skill-manage.png"> <br> <div style="color:orange; border-bottom: 1px solid #d9d9d9; display: inline-block; color: #999; padding: 2px;margin-bottom:1em">Global skill settings</div> </center>

<center> <img style="width:95%;border-radius: 0.3125em; box-shadow: 0 2px 4px 0 rgba(34,36,38,.12),0 2px 10px 0 rgba(34,36,38,.08);" src="./assets/session-skill-manage.png"> <br> <div style="color:orange; border-bottom: 1px solid #d9d9d9; display: inline-block; color: #999; padding: 2px;margin-bottom:1em">Session skill settings</div> </center>

---

## Required dsh patches (UX only)

Baseline: **dsh 0.1.7-alpha.1**. Enforcement no longer needs a harness merge-rule or `skill.list` wire patch. Two general-purpose seams are still missing upstream; apply them before a full UX match:

| Gap | Patch |
|---|---|
| Workspace overflow has no per-entry list slot, so the plugin cannot add "Manage skills" | `patches/0001` ([Discussion #1413](https://github.com/deepseek-ai/deepseek-harness/discussions/1413)) |
| Host `skills/change` is not forwarded; the `/` picker cache stays stale after a toggle | `patches/0003` ([Discussion #5374](https://github.com/deepseek-ai/deepseek-harness/discussions/5374)) |

```bash
cd /path/to/deepseek-harness          # clean dsh-v0.1.7-alpha.1
git am /path/to/dsh-plugin-skills-manager/patches/0001-feat-add-sidebar-workspaces.entry.patch
git am /path/to/dsh-plugin-skills-manager/patches/0003-fix-forward-skills-change-to-web-clients.patch
pnpm install
pnpm run build
```

- `0001`: declares the generic `sidebar.workspaces.entry` list slot (`id/label/order/icon`) and projects those rows between Rename and Delete in the workspace overflow menu, each opened by the browser in a dialog that receives the target workspace path.
- `0003`: adds `{ event: 'skills/change', mode: 'emit' }` to `API_REMOTE_FORWARDED_EVENTS` and has `ui-skill` clear every session catalog cache.

Dropped versus earlier releases (do **not** apply the old files):

- **deny-wins / `skill.list` `source`+`cwd` (old 0002)** — the plugin registers enforcement on each preset **standing layer** (same layer as `skill-filesystem`, rank 50) and lists skills through plugin HTTP (`GET /plugins/@royenheart/dsh-plugin-skills-manager/skills`).
- **lookup `sessionId` (old 0004)** — a live agent lookup already uses the Agent as `scope` (`scope.id` is the session id). A blank session's `/` menu may still list a session-disabled name until the first step; the model catalog does not.

Absorbed by dsh 0.1.7 (removed from the plugin, no patch needed):

- **runtime settings namespace + `ctx.settingsScope`** — a plugin's settings namespace is now its own profile entry: the store lives in the plugin's volatile `Config`, `ctx.settings` persists edits to the profile patch, and the browser reads/writes it through `ctx.configForms` (loopback) or the official `ctx.remote.settings` Remote (any browser). The plugin's private `/skills-manager` RPC channel is retired; see `docs/remote-rpc-persistence.md`.
- **`agentPresets.standingKeyFor`** — replaced by `agentPresets.acquireScope(id)`, whose generation lease the plugin keeps for as long as its rank-50 provider is registered.

Without 0001 the settings-page workspace tab still works. Without 0003, disable still hides the skill from the **model** catalog; the `/` menu and `/name` chips update only after a preset switch or reconnect.

## Features

1. **Global skill settings** — settings page; overrides live in the `skills-manager` profile entry's `global` field.
2. **Workspace overrides** — overflow "Manage skills" (patch 0001) and the settings workspace tab. Discovery uses host `ctx.skills.list({ cwd })` via the plugin HTTP route.
3. **Session overrides** — conversation "Skills" tab; Shift range-select / Ctrl toggle, then batch enable/disable.

The override store is the plugin's own volatile `Config` (`global` / `workspaces` / `sessions`). dsh persists edits into the profile patch through `ctx.settings`, and the browser reaches them through `ctx.configForms` on loopback or the official `ctx.remote.settings` Remote on any other browser.

## Managed sources

Only `.agents` and dsh skill roots:

| source | path | meaning |
|---|---|---|
| `project-dsh` | `<project>/.dsh/skills` | dsh project dir |
| `project-agents` | `<project>/.agents/skills` | shared `.agents` |
| `user-dsh` | `$DSH_HOME/skills` | dsh user dir |
| `user-agents` | `~/.agents/skills` | user `.agents` |

Other agent trees (`.claude/skills`, `.codex/skills`, …) and `bundled`/`runtime`/`custom` are ignored. See `src/core/skill-filter.ts`.

## Install

The package is a **dsh profile bundle**. `dsh plugin add` reconciles `dsh.profile.bundles`.

```bash
cd dsh-plugin-skills-manager
python3 install.py install     # build + link into the profile
python3 install.py uninstall
```

`DSH_PROFILE` (default `web`), `DSH_HOME` (default `~/.dsh`).

The bundle patch inserts the host row as `id: skills-manager`. That id is also the plugin's settings namespace (dsh 0.1.7 derives namespaces from profile entries), so the client's `SETTINGS_NAMESPACE` and the row id must stay equal. Rebuilding after a peer-dependency bump refreshes `package-lock.json`; the checked-in lock lists the 0.1.7 peer set.

## How disable reaches the model

The three-layer store is the plugin's own volatile Config, not a dsh patch. On start (and on every `loader/volatile-update` that a settings write triggers) the host:

1. reads `global` / `workspaces` / `sessions` from its resolved Config
2. `agentPresets.list()` / `acquireScope(id)` for every mountable preset (the lease keeps that generation alive)
3. `createScope(ctx, key)` using that **same key object**
4. `registerProvider` on that scoped context (rank 50)

A remount mints a new key object; the plugin drops the old bind and its lease, and registers again. Override rows in the profile patch are unchanged.

The model catalog (`tool-skill`'s `<available_skills>`) keeps only `modelInvocable === true` entries. After the standing bind wins, a disabled name is absent from that catalog — the model never sees `foo`.

## Compatibility

| Probe | When the seam is missing | Notice |
|---|---|---|
| `sidebar.workspaces.entry` undeclared | `slots.inject` never fires; settings workspace tab remains | Silent |
| `ctx.configForms` unavailable **and** `ctx.remote.settings` unreachable | Panel is read-only | Toast + banner |
| List rows have no `source` | No `.agents`/dsh filter; every discovered name is shown | Toast + banner |
| Plugin HTTP and `ctx.remote.skills.list` both fail | Workspace tab falls back to a same-cwd session, then manual names | Toast + banner |
| Standing enforcement did not win | Panel still stores overrides; banner warns the model may still see the skill | Toast + banner |

## Tests

```bash
npm test            # node --test tests/*.test.ts
npm run build       # tsdown host + client
```
