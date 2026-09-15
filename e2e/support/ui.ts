/**
 * Role/text scoping helpers.
 *
 * The plugin renders the same `SkillPanel` into four different host surfaces, so
 * specs scope themselves to one panel by its heading — an ARIA landmark — before
 * asserting anything. The plugin's own `skills-manager-*` class name is used
 * *only* as the container of that heading; no dsh `data-*` attribute and no host
 * internal selector is ever read.
 */

import { expect, type Locator, type Page } from '@playwright/test'

/** The panel whose `<h2>` heading carries `title`. */
export function panel(page: Page, title: string): Locator {
  return page.locator('.skills-manager-panel', {
    has: page.getByRole('heading', { name: title, exact: true }),
  })
}

/** The skill rows of a panel. */
export function rows(scope: Locator): Locator {
  return scope.getByRole('listitem')
}

/** The skill row whose text contains `name`. */
export function row(scope: Locator, name: string): Locator {
  return scope.getByRole('listitem').filter({ hasText: name })
}

/** Assert the row's visible status label and its origin hint (`title` attribute). */
export async function expectRowState(
  target: Locator,
  state: 'Enabled' | 'Disabled',
  originHint: string,
): Promise<void> {
  await expect(target.getByText(state, { exact: true })).toBeVisible()
  await expect(target).toHaveAttribute('title', new RegExp(`${escapeRegExp(originHint)}$`))
}

/** The per-row toggle button (`Enable` when disabled, `Disable` when enabled). */
export function rowToggle(target: Locator, label: 'Enable' | 'Disable'): Locator {
  return target.getByRole('button', { name: label, exact: true })
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
