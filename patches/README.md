# dsh patches

Two general-purpose UI seams for **dsh 0.1.6-alpha.1**. They do not implement the three-layer override store or model-catalog enforcement (those live in the plugin).

- `0001-feat-add-sidebar-workspaces.entry.patch`
  - Declares `sidebar.workspaces.entry` (list slot: `id` / `order` / `label` / `icon`) and projects those rows between Rename and Delete on the workspace overflow menu.
  - The projected rows are a live `hooks` source keyed by the slot ledger version, so a feature plugin registering after the browser mounted still reaches the menu.
  - Regenerates the client slot catalog (`packages/extensions/cordis-client-runner/src/client/slot-catalog.ts`) and adds the `icon` row to the generator's curated list register options.
  - Target tree: `packages/client/ui-slots`, `packages/client/ui-workspace` (`rows/WorkspaceBrowser.tsx`, `rows/Rows.tsx`, `contract/slots.ts`), `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts`, `scripts/gen-client-catalog.ts`, `docs/subsystems/slots.md(.zh.md)`.
- `0003-fix-forward-skills-change-to-web-clients.patch`
  - Forwards host `skills/change` (`{ event, mode: 'emit' }`) and clears `ui-skill`'s per-session `/` picker cache.
  - Also adds a type-only `@deepseek-ai/dsh-skill` import to the remotes allowlist and to both consumer faces (package.json + tsconfig references + a 3-line `pnpm-lock.yaml` importer).
  - No equivalent official path: `settings/document-updated` is already forwarded but `ui-skill` does not subscribe to it, and a settings-wide bust would be coarser than `skills/change`.

Apply on a clean `dsh-v0.1.6-alpha.1` checkout:

```sh
git am /path/to/dsh-plugin-skills-manager/patches/0001-feat-add-sidebar-workspaces.entry.patch
git am /path/to/dsh-plugin-skills-manager/patches/0003-fix-forward-skills-change-to-web-clients.patch
```

Removed (do not apply on 0.1.6):

- Old `0002` deny-wins + `skill.list` `source`/`cwd` — standing-layer registration + the plugin's authenticated Fetch list route.
- Old `0004` lookup `sessionId` — live agent `scope.id` is enough for the model catalog.
