/**
 * Playwright fixtures for the client-fixture project.
 *
 * One scripted host per worker, one fresh browser context per test, and a
 * console/pageerror tripwire on every test: a page error, an unhandled
 * rejection or any `console.error` fails the test that produced it (the plugin's
 * browser half has no expected error output, so an empty log is the contract).
 */

import { test as base, expect, type Page } from '@playwright/test'

import { startFixtureServer, type FixtureServer } from './fixture-server'
import { fixturePort } from './paths'
import { cloneScenario, DEFAULT_SCENARIO, type Journal, type Scenario } from './scenario'
import { settle } from './settle'

/** The per-test handle a spec drives. */
export interface Harness {
  readonly page: Page
  readonly server: FixtureServer
  /** Replace the scripted host scenario (call before `open`). */
  scenario: (patch: Partial<Scenario>) => Promise<void>
  /** Restore the default scenario and clear the journal. */
  reset: () => Promise<void>
  /** Current interaction journal. */
  journal: () => Promise<Journal>
  /** Journal once two consecutive reads agree. */
  settledJournal: () => Promise<Journal>
  /** Load the harness page and wait for the plugin bundle to be mounted. */
  open: (query?: string) => Promise<void>
}

type Fixtures = { harness: Harness }
type WorkerFixtures = { server: FixtureServer }

export const test = base.extend<Fixtures, WorkerFixtures>({
  server: [async ({}, use) => {
    const server = await startFixtureServer(fixturePort)
    await use(server)
    await server.close()
  }, { scope: 'worker' }],

  harness: async ({ page, server }, use) => {
    const consoleErrors: string[] = []
    page.on('pageerror', (error) => { consoleErrors.push(`pageerror: ${error.message}`) })
    page.on('console', (message) => {
      if (message.type() !== 'error') return
      const text = message.text()
      const url = message.location().url ?? ''
      // The scripted "list route missing" scenario deliberately answers 404 on
      // the plugin Fetch route, and the browser logs any failed resource as a
      // console error. That single, scenario-owned 404 is the only tolerated
      // error; everything else fails the test.
      if (text.includes('Failed to load resource') && url.includes('/api/skills-manager/skills')) return
      consoleErrors.push(`console.error: ${text}`)
    })

    await postJson(server, '/__harness/reset', {})

    const harness: Harness = {
      page,
      server,
      async scenario(patch) {
        const current = await getJson<Scenario>(server, '/__harness/scenario')
        await postJson(server, '/__harness/scenario', { ...current, ...patch })
      },
      async reset() {
        await postJson(server, '/__harness/reset', {})
      },
      async journal() {
        return getJson<Journal>(server, '/__harness/journal')
      },
      async settledJournal() {
        return settle(() => harness.journal(), { label: 'harness journal' })
      },
      async open(query = '') {
        const suffix = query === '' ? '' : (query.startsWith('?') ? query : `?${query}`)
        await page.goto(`${server.url}/${suffix}`, { waitUntil: 'domcontentloaded' })
        // Readiness gate only (never a feature assertion): the harness sets one
        // of these two attributes once the plugin bundle has been applied.
        await page.waitForFunction(() => {
          const root = document.documentElement
          return root.hasAttribute('data-harness-ready') || root.hasAttribute('data-harness-error')
        }, undefined, { timeout: 20_000 })
        const bootError = await page.evaluate(
          () => document.documentElement.getAttribute('data-harness-error'),
        )
        if (bootError !== null) throw new Error(`client harness failed to boot: ${bootError}`)
      },
    }

    await use(harness)

    expect(consoleErrors, 'console/pageerror tripwire (no error output is expected)').toEqual([])
  },
})

export { expect }

/** Default scenario, exported so specs can assert against the same fixture data. */
export { DEFAULT_SCENARIO, cloneScenario }

async function getJson<T>(server: FixtureServer, path: string): Promise<T> {
  const response = await fetch(`${server.url}${path}`)
  if (!response.ok) throw new Error(`e2e: GET ${path} -> ${response.status}`)
  return response.json() as Promise<T>
}

async function postJson(server: FixtureServer, path: string, body: unknown): Promise<void> {
  const response = await fetch(`${server.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`e2e: POST ${path} -> ${response.status}`)
}
