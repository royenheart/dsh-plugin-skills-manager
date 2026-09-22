# dsh patches

Two general-purpose UI/transport seams for **dsh 0.1.7-alpha.1**. They do not
implement the three-layer override store or model-catalog enforcement (those
live in the plugin).

- `0001-feat-add-sidebar-workspaces.entry.patch`
  - Declares `sidebar.workspaces.entry` (list slot: `id` / `order` / `label` /
    `icon`) and projects those rows between Rename and Delete on the workspace
    overflow menu, each opened by the browser in a dialog that receives the
    target workspace's path. The projection is exposed as a ledger-backed
    `hooks.workspaceEntries` observable, so a contribution registered after the
    sidebar mounted still reaches the menu.
  - Target tree: `packages/client/ui-slots`, `packages/client/ui-workspace`
    (`rows/WorkspaceBrowser.tsx`, `rows/Rows.tsx`, `contract/slots.ts`,
    `client/index.ts`), plus the two ui-workspace component/registration specs.
  - Discussion: <https://github.com/deepseek-ai/deepseek-harness/discussions/1413>.
- `0003-fix-forward-skills-change-to-web-clients.patch`
  - Forwards host `skills/change` (`{ event, mode: 'emit' }`) and clears
    `ui-skill`'s per-session `/` picker cache, so a provider- or runtime-side
    catalog change (including a skills-manager toggle) reaches an open session.
  - Also adds a compile-time type-only import of `@deepseek-ai/dsh-skill`
    (`dsh-api-remotes` devDependency + tsconfig references + a 3-line
    `pnpm-lock.yaml` importer) because the event is declared on that package's
    root, which publishes no `./types` subpath.
  - Discussion: <https://github.com/deepseek-ai/deepseek-harness/discussions/5374>.
  - No equivalent official path: `settings/document-updated` is already
    forwarded but `ui-skill` does not subscribe to it, and a settings-wide bust
    would be coarser than `skills/change`.

Apply on a clean `dsh-v0.1.7-alpha.1` checkout. Both files are mailbox-format
patches (`git am`) and plain diffs (`git apply`):

```sh
git am /path/to/dsh-plugin-skills-manager/patches/0001-feat-add-sidebar-workspaces.entry.patch
git am /path/to/dsh-plugin-skills-manager/patches/0003-fix-forward-skills-change-to-web-clients.patch
```

Both patches are rebased from the 0.1.2-alpha.2 files; apply the files in this
directory only.

Removed (do not apply on 0.1.7):

- Old `0002` deny-wins + `skill.list` `source`/`cwd` — standing-layer registration + plugin HTTP list.
- Old `0004` lookup `sessionId` — a live agent lookup already uses the Agent as `scope` (`scope.id` is the session id).
