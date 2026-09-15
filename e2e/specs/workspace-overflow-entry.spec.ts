/**
 * Feature: workspace overrides from the sidebar workspace overflow menu
 * (`sidebar.workspaces.entry`, README feature 2, first half).
 *
 * STATE: unknown — this feature cannot be exercised end to end on the target
 * harness. dsh-v0.1.6-alpha.1 does not declare `sidebar.workspaces.entry`; the
 * slot only exists once the plugin's `patches/0001-feat-add-sidebar-workspaces.entry.patch`
 * is applied and the harness is rebuilt (README "Required dsh patches"). The
 * plugin registers through `slots.inject`, so on an unpatched harness the
 * callback never runs and no row appears — the silent-degradation path the
 * README's compatibility table documents.
 *
 * The tests below stay in the suite (rather than being deleted) so the ledger has
 * a home for the feature and so a patched build can flip them on by declaring the
 * slot in `support/harness-boot.js`'s `HARNESS_SLOTS` and removing the skip.
 * Until then the honest state is "unknown", not "passing": the client fixture
 * cannot emulate a slot the target harness does not declare, and the fullstack
 * project cannot apply patch 0001 (it needs a harness source build).
 */

import { expect, test } from '../support/client-fixtures'

test.describe('workspace overflow entry (sidebar.workspaces.entry)', () => {
  test.skip(
    true,
    'dsh-v0.1.6-alpha.1 does not declare sidebar.workspaces.entry without patch 0001; '
    + 'the slot cannot be reached end to end on the target harness.',
  )

  test('the workspace overflow menu offers a Manage skills row', async ({ harness }) => {
    const { page } = harness
    await page.getByRole('button', { name: 'Manage skills', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Workspace Skill Settings', level: 2 })).toBeVisible()
  })
})
