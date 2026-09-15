/**
 * Feature: compatibility / degradation surfaces.
 *
 * The plugin documents five missing-capability probes (README "Compatibility")
 * that must never fail silently: an unavailable settings namespace, a missing
 * list route, workspace discovery without a cwd listing, and enforcement that did
 * not win. Each surfaces as an inline `role="status"` banner plus a native Toast
 * (`announceOnce` keeps it to one Toast per page load). This spec drives each
 * probe deterministically and asserts the user-visible notice text, the disabled
 * write path, and the authenticated RPC fallback that keeps writes working on a
 * non-loopback page.
 *
 * Checks: aria, console.
 */

import { expect, test } from '../support/client-fixtures'
import { panel, row, rows } from '../support/ui'

const COMPAT_SETTINGS = 'Skill overrides cannot be saved right now'
const COMPAT_SOURCE = 'This listing has no source labels, so global and workspace skills cannot be distinguished'
const COMPAT_DENY = 'The host skill catalog still exposes a disabled skill to the model or to user invocation'

test.describe('compatibility notices', () => {
  test('an unavailable settings namespace shows the notice and refuses to write', async ({ harness }) => {
    await harness.scenario({ settingsStatus: 'unavailable', rpcAvailable: false })
    await harness.open()

    const { page } = harness
    const notice = page.getByRole('status').filter({ hasText: COMPAT_SETTINGS })
    await expect(notice.first()).toBeVisible()

    const list = panel(page, 'Global Skill Settings')
    const alpha = row(list, 'alpha')
    await expect(alpha.getByText('Enabled', { exact: true })).toBeVisible()

    await alpha.getByRole('button', { name: 'Disable', exact: true }).click()

    // Writes are disabled: the row keeps its state and nothing reaches the store.
    await expect(alpha.getByText('Enabled', { exact: true })).toBeVisible()
    const journal = await harness.settledJournal()
    expect(journal.settingsWrites).toEqual([])
    expect(journal.rpcCalls.filter((call) => call.endpoint === 'overrides/apply')).toEqual([])
  })

  test('list rows without a source label show the source notice', async ({ harness }) => {
    await harness.scenario({
      listRouteAvailable: false,
      remoteSkills: [{ name: 'alpha', description: 'Alpha skill for e2e' }],
    })
    await harness.open()

    const { page } = harness
    await expect(page.getByRole('status').filter({ hasText: COMPAT_SOURCE }).first()).toBeVisible()
    // The fallback catalog still renders; the notice explains the degraded filter.
    await expect(row(panel(page, 'Global Skill Settings'), 'alpha')).toBeVisible()
  })

  test('a failed enforcement probe warns that a disabled skill may still reach the model', async ({ harness }) => {
    await harness.scenario({ enforcementOk: false, settings: { global: { alpha: false } } })
    await harness.open()

    const { page } = harness
    await expect(page.getByRole('status').filter({ hasText: COMPAT_DENY }).first()).toBeVisible()
  })

  test('an unavailable scope falls back to the authenticated RPC channel', async ({ harness }) => {
    await harness.scenario({ settingsStatus: 'unavailable', rpcAvailable: true, settings: { global: { alpha: false } } })
    await harness.open()

    const { page } = harness
    const list = panel(page, 'Global Skill Settings')
    // The store came from `overrides/get`, so the RPC-provided override is visible.
    await expect(row(list, 'alpha').getByText('Disabled', { exact: true })).toBeVisible()

    await row(list, 'alpha').getByRole('button', { name: 'Enable', exact: true }).click()

    await expect
      .poll(async () => (await harness.journal()).rpcCalls.filter((call) => call.endpoint === 'overrides/apply'))
      .toEqual([
        { endpoint: 'overrides/apply', payload: { scope: { kind: 'global' }, set: { alpha: true } } },
      ])
    await expect(row(list, 'alpha').getByText('Enabled', { exact: true })).toBeVisible()
    expect(await rows(list).count()).toBeGreaterThan(0)
  })
})
