/**
 * Feature: the composer skill trigger — `conversation.input.right`.
 *
 * Entry point: the button beside the model selector in the composer, labelled
 * "Manage skills" (`nav.new-session`, `aria-label` + visible label). It opens a
 * self-contained overlay hosting the session skill panel, so a brand-new session
 * (which has no conversation view tab strip yet) can still manage skills.
 *
 * Fidelity note for reviewers: the trigger advertises `aria-haspopup="dialog"`,
 * but the overlay it opens has no `role="dialog"` and no accessible name, so no
 * `getByRole('dialog')` assertion is possible — the specs assert the ARIA
 * attributes that do exist plus the visible heading. This is recorded as an
 * accessibility observation, not a passing contract.
 *
 * Checks: aria, geometry:overflow, visual, console.
 */

import { expect, test } from '../support/client-fixtures'
import { expectInside, expectInsideViewport, expectNoHorizontalOverflow } from '../support/geometry'
import { panel } from '../support/ui'

test.describe('composer skill trigger', () => {
  test.beforeEach(async ({ harness }) => {
    await harness.open()
  })

  test('the trigger exposes its dialog affordance and expands on click', async ({ harness }) => {
    const { page } = harness
    const trigger = page.getByRole('button', { name: 'Manage skills', exact: true })

    await expect(trigger).toBeVisible()
    await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')

    await trigger.click()

    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('heading', { name: 'Session Skill Settings', level: 2 })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeVisible()
  })

  test('the overlay is contained by the viewport and hosts an unclipped panel', async ({ harness }) => {
    const { page } = harness
    await page.getByRole('button', { name: 'Manage skills', exact: true }).click()

    const overlay = page.locator('.skills-manager-overlay')
    const modal = page.locator('.skills-manager-modal')
    const list = panel(page, 'Session Skill Settings')

    await expect(overlay).toBeVisible()
    await expectInsideViewport(modal, 'skills dialog')
    await expectInside(list.getByRole('heading', { name: 'Session Skill Settings' }), modal, 'dialog heading')
    await expectInside(list.getByRole('list'), modal, 'dialog skill list')
    await expectNoHorizontalOverflow(list.getByRole('list'), 'dialog skill list')

    // The modal sits inside the mask; the mask itself covers the viewport.
    const mask = await overlay.boundingBox()
    const viewport = page.viewportSize()
    expect(mask).not.toBeNull()
    expect(viewport).not.toBeNull()
    expect(mask?.width ?? 0).toBeGreaterThanOrEqual((viewport?.width ?? 0) - 2)
    expect(mask?.height ?? 0).toBeGreaterThanOrEqual((viewport?.height ?? 0) - 2)
  })

  test('Close and the mask both dismiss the overlay', async ({ harness }) => {
    const { page } = harness
    const trigger = page.getByRole('button', { name: 'Manage skills', exact: true })

    await trigger.click()
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Session Skill Settings', level: 2 })).toHaveCount(0)
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')

    await trigger.click()
    await expect(page.getByRole('heading', { name: 'Session Skill Settings', level: 2 })).toBeVisible()
    // Click the mask far away from the centred dialog.
    await page.mouse.click(4, 4)
    await expect(page.getByRole('heading', { name: 'Session Skill Settings', level: 2 })).toHaveCount(0)
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })
})
