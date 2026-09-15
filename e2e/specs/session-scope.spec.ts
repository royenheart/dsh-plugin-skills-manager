/**
 * Feature: session skill overrides — the conversation "Skills" tab
 * (`nav.session-tab`) registered on `conversation.view`.
 *
 * Entry point: a conversation's view tab strip → "Skills". The tab label and the
 * settings-section label share the English string "Skills", so the spec anchors
 * on the tab role (`role=tab`, from the conversation view strip) rather than on
 * text alone. The session id reaches the plugin through the registration's
 * `inject` factory — the 0.1.6 slot contract — which the harness supplies from
 * the scripted current session.
 *
 * Checks: aria, geometry:overflow, console.
 */

import { expect, test } from '../support/client-fixtures'
import { expectNoHorizontalOverflow } from '../support/geometry'
import { settledCount } from '../support/settle'
import { expectRowState, panel, row, rowToggle, rows } from '../support/ui'

const SESSION_ID = 'sess-1'
const WORKSPACE_PATH = '/tmp/e2e-ws-one'

test.describe('session skill scope', () => {
  test.beforeEach(async ({ harness }) => {
    await harness.open()
  })

  test('the conversation Skills tab lists the session catalog', async ({ harness }) => {
    const { page } = harness
    const tab = page.getByRole('tab', { name: 'Skills', exact: true })
    await expect(tab).toBeVisible()
    await expect(tab).toHaveAttribute('aria-selected', 'false')

    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')

    const list = panel(page, 'Session Skill Settings')
    await expect(list).toBeVisible()
    expect(await settledCount(rows(list))).toBe(3)
    await expect(row(list, 'alpha')).toBeVisible()
    await expect(row(list, 'beta')).toBeVisible()
    await expect(row(list, 'gamma')).toBeVisible()

    // Discovery is session-addressed for this scope.
    const journal = await harness.settledJournal()
    expect(journal.listRequests.some((search) => search === `?sessionId=${SESSION_ID}`)).toBe(true)
  })

  test('a session override wins over workspace and global values', async ({ harness }) => {
    await harness.scenario({
      settings: {
        global: { alpha: false },
        workspaces: { [WORKSPACE_PATH]: { alpha: true } },
        sessions: { [SESSION_ID]: { alpha: false } },
      },
    })
    await harness.open()

    const { page } = harness
    await page.getByRole('tab', { name: 'Skills', exact: true }).click()

    const list = panel(page, 'Session Skill Settings')
    const alpha = row(list, 'alpha')
    await expectRowState(alpha, 'Disabled', 'Inherited from Session')

    await rowToggle(alpha, 'Enable').click()
    await expectRowState(alpha, 'Enabled', 'Inherited from Session')

    await expect.poll(async () => (await harness.journal()).settingsWrites).toEqual([
      { field: 'sessions', value: { [SESSION_ID]: { alpha: true } } },
    ])
  })

  test('the session panel does not overflow its box', async ({ harness }) => {
    const { page } = harness
    await page.getByRole('tab', { name: 'Skills', exact: true }).click()

    const list = panel(page, 'Session Skill Settings')
    await expectNoHorizontalOverflow(list.getByRole('list'), 'session skill list')
    expect(await settledCount(rows(list))).toBe(3)
  })
})
