/**
 * Feature: workspace skill overrides — the settings page's "Workspace" tab.
 *
 * Entry point: settings page → "Skills" section → "Workspace" tab → pick a
 * workspace from the selector. This is the surface that survives without dsh
 * patch 0001 (the README documents it as the fallback for the workspace overflow
 * row, which needs the patch and is covered by
 * `workspace-overflow-entry.spec.ts`).
 *
 * Discovery uses the plugin's own Fetch route with `?cwd=<workspace path>`, so
 * the spec also asserts the request the browser actually issues.
 *
 * Checks: aria, geometry:overflow, console.
 */

import { expect, test } from '../support/client-fixtures'
import { expectInside, expectNoHorizontalOverflow, expectNoOverlap } from '../support/geometry'
import { settledCount } from '../support/settle'
import { expectRowState, panel, row, rowToggle, rows } from '../support/ui'

const WORKSPACE_PATH = '/tmp/e2e-ws-one'
const EMPTY_WORKSPACES = 'No workspaces yet. Add one from the sidebar first.'

test.describe('workspace skill scope', () => {
  test.beforeEach(async ({ harness }) => {
    await harness.open()
  })

  test('the Workspace tab asks for a workspace and lists skills discovered by cwd', async ({ harness }) => {
    const { page } = harness
    await page.getByRole('button', { name: 'Workspace', exact: true }).click()

    // Nothing selected yet: the plugin shows its workspace placeholder state.
    await expect(page.getByText(EMPTY_WORKSPACES)).toBeVisible()
    const picker = page.getByRole('combobox')
    await expect(picker).toBeVisible()
    await expect(picker.locator('option')).toHaveCount(2)
    await expect(picker.locator('option').first()).toHaveText('Select a workspace…')

    await picker.selectOption({ label: 'e2e-ws-one' })

    const list = panel(page, 'Workspace Skill Settings')
    await expect(list).toBeVisible()
    expect(await settledCount(rows(list))).toBe(3)
    await expect(row(list, 'alpha')).toBeVisible()
    await expect(row(list, 'beta')).toBeVisible()
    await expect(row(list, 'gamma')).toBeVisible()
    // Unmanaged sources never enter a workspace panel either.
    await expect(row(list, 'zeta')).toHaveCount(0)

    // The browser discovers through the plugin's authenticated Fetch route with
    // the workspace directory (not a session id).
    const journal = await harness.settledJournal()
    expect(journal.listRequests.some((search) => search === `?cwd=${encodeURIComponent(WORKSPACE_PATH)}`)).toBe(true)
  })

  test('a workspace override wins over the global value and is stored per path', async ({ harness }) => {
    await harness.scenario({ settings: { global: { alpha: false } } })
    await harness.open()

    const { page } = harness
    await page.getByRole('button', { name: 'Workspace', exact: true }).click()
    await page.getByRole('combobox').selectOption({ label: 'e2e-ws-one' })

    const list = panel(page, 'Workspace Skill Settings')
    const alpha = row(list, 'alpha')
    // Inherited from the nearer-of-two decision: global disabled it.
    await expectRowState(alpha, 'Disabled', 'Inherited from Global')

    await rowToggle(alpha, 'Enable').click()
    await expectRowState(alpha, 'Enabled', 'Inherited from Workspace')

    await expect.poll(async () => (await harness.journal()).settingsWrites).toEqual([
      { field: 'workspaces', value: { [WORKSPACE_PATH]: { alpha: true } } },
    ])
  })

  test('a workspace override stays in its scope and does not leak into the global view', async ({ harness }) => {
    await harness.scenario({ settings: { workspaces: { [WORKSPACE_PATH]: { beta: false } } } })
    await harness.open()

    const { page } = harness
    await page.getByRole('button', { name: 'Workspace', exact: true }).click()
    await page.getByRole('combobox').selectOption({ label: 'e2e-ws-one' })
    await expectRowState(row(panel(page, 'Workspace Skill Settings'), 'beta'), 'Disabled', 'Inherited from Workspace')

    await page.getByRole('button', { name: 'Global', exact: true }).click()
    const globalPanel = panel(page, 'Global Skill Settings')
    await expect(globalPanel.getByRole('heading', { name: 'Global Skill Settings' })).toBeVisible()
    // A name carrying an override anywhere stays listed in every scope so it can
    // be re-enabled and cleared (the panel unions the catalog with the override
    // names). In the *global* view the workspace decision does not apply, so
    // `beta` — a project source with no global override — resolves as enabled.
    await expectRowState(row(globalPanel, 'beta'), 'Enabled', 'Enabled by default')

    await page.getByRole('button', { name: 'Workspace', exact: true }).click()
    await page.getByRole('combobox').selectOption({ label: 'e2e-ws-one' })
    await expectRowState(row(panel(page, 'Workspace Skill Settings'), 'beta'), 'Disabled', 'Inherited from Workspace')
  })

  test('the workspace panel keeps its selector, toolbar and rows inside their boxes', async ({ harness }) => {
    const { page } = harness
    await page.getByRole('button', { name: 'Workspace', exact: true }).click()
    await page.getByRole('combobox').selectOption({ label: 'e2e-ws-one' })

    const list = panel(page, 'Workspace Skill Settings')
    const rowsBox = list.getByRole('list')
    const toolbar = list.getByRole('button', { name: 'Reset', exact: true }).locator('xpath=..')

    await expectNoOverlap(page.getByRole('combobox'), list, 'workspace selector and panel')
    await expectNoOverlap(toolbar, rowsBox, 'toolbar and skill list')
    await expectNoHorizontalOverflow(rowsBox, 'workspace skill list')

    const items = rows(list)
    const count = await settledCount(items)
    for (let index = 0; index < count; index += 1) {
      await expectInside(items.nth(index), rowsBox, `workspace row ${index}`)
    }
  })
})
