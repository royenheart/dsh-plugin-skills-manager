# dsh patches

Two general-purpose UI seams for **dsh 0.1.2-alpha.3**. They do not implement the three-layer override store or model-catalog enforcement (those live in the plugin).

- `0001-feat-add-sidebar-workspaces.entry.patch`
  - Declares `sidebar.workspaces.entry` (list slot: `id` / `order` / `label` / `icon`) and projects those rows between Rename and Delete on the workspace overflow menu.
  - Target tree: `packages/client/ui-slots`, `packages/client/ui-workspace` (`rows/WorkspaceBrowser.tsx`, `rows/Rows.tsx`, `contract/slots.ts`).
- `0003-fix-forward-skills-change-to-web-clients.patch`
  - Forwards host `skills/change` (`{ event, mode: 'emit' }`) and clears `ui-skill`'s per-session `/` picker cache.
  - Also adds a remotes compile-time type import of `@deepseek-ai/dsh-skill` (package.json + tsconfig references + a 3-line `pnpm-lock.yaml` importer).

Verified on a clean `dsh-v0.1.2-alpha.3` checkout: both patches apply cleanly, `pnpm run typecheck` passes, and the patched package tests pass (ui-workspace 52 + ui-skill 20).

No equivalent official path: `settings/document-updated` is already forwarded but `ui-skill` does not subscribe to it, and a settings-wide bust would be coarser than `skills/change`.

Apply on a clean `dsh-v0.1.2-alpha.3` / master checkout:

```sh
git am /path/to/dsh-plugin-skills-manager/patches/0001-feat-add-sidebar-workspaces.entry.patch
git am /path/to/dsh-plugin-skills-manager/patches/0003-fix-forward-skills-change-to-web-clients.patch
```

Removed (do not apply on 0.1.2):

- Old `0002` deny-wins + `skill.list` `source`/`cwd` — standing-layer registration + plugin HTTP list.
- Old `0004` lookup `sessionId` — live agent `scope.id` is enough for the model catalog.
