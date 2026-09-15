/**
 * Feature: global skill settings — the `settings.section` page
 * (`nav.settings-section` = "Skills"), global scope.
 *
 * Entry point: the settings page's "Skills" section, which renders the "Global"
 * tab first. Scope precedence is session > workspace > global; the global tab
 * lists only globally available (user-level) sources.
 *
 * How it is exercised: the shipped `lib/client.js` bundle runs in Chromium
 * against the scripted dsh host seam (`support/fixture-server.ts`) — the plugin's
 * real Fetch route call, real settings-scope writes and real slot registrations.
 * See e2e/README.md for why the client half is exercised against a seam double
 * and what the `fullstack` project adds.
 *
 * Checks: aria, geometry:overflow, console.
 */

import { expect, test } from '../support/client-fixtures'
import { expectInside, expectInsideViewport, expectNoHorizontalOverflow, expectNoOverlap } from '../support/geometry'
import { settledCount } from '../support/settle'
import { expectRowState, panel, row, rowToggle, rows } from '../support/ui'

const DESCRIPTION =
  'Enable or disable skills. Scope precedence: session > workspace > global. '
  + 'Shift-select a range or Ctrl-select individual skills to batch enable/disable.'

test.describe('global skill settings', () => {
  test.beforeEach(async ({ harness }) => {
    await harness.open()
  })

  test('the Skills settings section lists the globally available skills', async ({ harness }) => {
    const { page } = harness
    await expect(page.getByRole('button', { name: 'Skills', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Global Skill Settings', level: 2 })).toBeVisible()

    const list = panel(page, 'Global Skill Settings')
    await expect(list.getByText(DESCRIPTION)).toBeVisible()
    expect(await settledCount(rows(list))).toBe(2)

    // Only the two user-level sources survive the global filter; the project
    // source (`beta`) and the unmanaged `bundled` source (`zeta`) do not.
    await expect(row(list, 'alpha')).toBeVisible()
    await expect(row(list, 'gamma')).toBeVisible()
    await expect(row(list, 'beta')).toHaveCount(0)
    await expect(row(list, 'zeta')).toHaveCount(0)

    await expectRowState(row(list, 'alpha'), 'Enabled', 'Enabled by default')
    await expectRowState(row(list, 'gamma'), 'Enabled', 'Enabled by default')
  })

  test('disabling a skill writes a global override and flips the row', async ({ harness }) => {
    const { page } = harness
    const list = panel(page, 'Global Skill Settings')
    const alpha = row(list, 'alpha')

    await rowToggle(alpha, 'Disable').click()

    await expectRowState(alpha, 'Disabled', 'Inherited from Global')
    await expect(rowToggle(alpha, 'Enable')).toBeVisible()

    // The row flips only after the settings write round-trips, so the journal is
    // already ordered by the time the DOM settles.
    await expect.poll(async () => (await harness.journal()).settingsWrites).toEqual([
      { field: 'global', value: { alpha: false } },
    ])
  })

  test('re-enabling a skill clears the per-name override in the same scope', async ({ harness }) => {
    await harness.scenario({ settings: { global: { alpha: false } } })
    await harness.open()

    const { page } = harness
    const list = panel(page, 'Global Skill Settings')
    const alpha = row(list, 'alpha')
    await expectRowState(alpha, 'Disabled', 'Inherited from Global')

    await rowToggle(alpha, 'Enable').click()

    await expectRowState(alpha, 'Enabled', 'Inherited from Global')
    await expect.poll(async () => (await harness.journal()).settingsWrites).toEqual([
      { field: 'global', value: { alpha: true } },
    ])
  })

  test('search filters by name and Clear search restores the list', async ({ harness }) => {
    const { page } = harness
    const list = panel(page, 'Global Skill Settings')
    const search = list.getByRole('textbox', { name: 'Search skills…' })

    await search.fill('gam')
    expect(await settledCount(rows(list))).toBe(1)
    await expect(row(list, 'gamma')).toBeVisible()

    await list.getByRole('button', { name: 'Clear search', exact: true }).click()
    expect(await settledCount(rows(list))).toBe(2)
  })

  test('Add skill creates a disabled override for a name the catalog does not list', async ({ harness }) => {
    const { page } = harness
    const list = panel(page, 'Global Skill Settings')

    await list.getByRole('textbox', { name: 'skill-name' }).fill('manual-skill')
    await list.getByRole('button', { name: 'Add skill', exact: true }).click()

    const added = row(list, 'manual-skill')
    await expect(added).toBeVisible()
    await expectRowState(added, 'Disabled', 'Inherited from Global')
    await expect.poll(async () => (await harness.journal()).settingsWrites).toEqual([
      { field: 'global', value: { 'manual-skill': false } },
    ])
  })

  test('Reset clears every override in the scope', async ({ harness }) => {
    await harness.scenario({ settings: { global: { alpha: false, gamma: false } } })
    await harness.open()

    const { page } = harness
    const list = panel(page, 'Global Skill Settings')
    await expectRowState(row(list, 'alpha'), 'Disabled', 'Inherited from Global')

    await list.getByRole('button', { name: 'Reset', exact: true }).click()

    await expectRowState(row(list, 'alpha'), 'Enabled', 'Enabled by default')
    await expectRowState(row(list, 'gamma'), 'Enabled', 'Enabled by default')
    await expect.poll(async () => (await harness.journal()).settingsWrites).toEqual([
      { field: 'global', value: {} },
    ])
  })

  test('Ctrl-selection batches an enable over the selected rows', async ({ harness }) => {
    await harness.scenario({ settings: { global: { alpha: false, gamma: false } } })
    await harness.open()

    const { page } = harness
    const list = panel(page, 'Global Skill Settings')
    await row(list, 'alpha').getByRole('checkbox').click()
    await row(list, 'gamma').getByRole('checkbox').click()

    const batch = page.getByRole('button', { name: 'Enable (2)', exact: true })
    await expect(batch).toBeVisible()
    await expect(page.getByRole('button', { name: 'Disable (2)', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Clear selection', exact: true })).toBeVisible()

    await batch.click()

    await expectRowState(row(list, 'alpha'), 'Enabled', 'Inherited from Global')
    await expectRowState(row(list, 'gamma'), 'Enabled', 'Inherited from Global')
    await expect.poll(async () => (await harness.journal()).settingsWrites).toEqual([
      { field: 'global', value: { alpha: true, gamma: true } },
    ])
    await expect(page.getByRole('button', { name: 'Enable (2)', exact: true })).toHaveCount(0)
  })

  test('the panel is not clipped, does not overlap its toolbar and does not scroll sideways', async ({ harness }) => {
    const { page } = harness
    const list = panel(page, 'Global Skill Settings')
    const listBox = list.getByRole('list')
    const toolbar = page.getByRole('button', { name: 'Reset', exact: true }).locator('xpath=..')

    await expectInsideViewport(list, 'global settings panel')
    await expectInside(list.getByRole('heading', { name: 'Global Skill Settings' }), list, 'panel header')
    await expectNoOverlap(toolbar, listBox, 'toolbar and skill list')
    await expectNoHorizontalOverflow(listBox, 'skill list')

    const items = rows(list)
    const count = await settledCount(items)
    for (let index = 0; index < count; index += 1) {
      await expectInside(items.nth(index), listBox, `skill row ${index}`)
      if (index > 0) await expectNoOverlap(items.nth(index - 1), items.nth(index), `skill rows ${index - 1}/${index}`)
    }
  })
})
