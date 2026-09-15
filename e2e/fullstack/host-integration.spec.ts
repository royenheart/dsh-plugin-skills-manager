/**
 * Full-stack project: a real dsh-v0.1.6-alpha.1 web profile with the plugin
 * installed as a profile bundle (`package.json` + `cordis.patch.yml` + `lib/`,
 * exactly what `dsh plugin add` reconciles).
 *
 * This is the only project that proves the plugin's *host* half: the loader row
 * mounting, the authenticated `GET /api/skills-manager/skills` Fetch route, and
 * the `/skills-manager` RPC channel. It needs a dsh launcher; set
 * `DSH_E2E_DSH_BIN` or keep a checkout under `<plugin>/.dsh-migrate/dsh/*`.
 *
 * STATUS (target dsh-v0.1.6-alpha.1): the plugin row fails to load, so the whole
 * profile tree fails and the web app never serves. The harness reports
 * `dsh: plugin tree failed to load: failed to apply loader entry skills-manager
 * (@royenheart/dsh-plugin-skills-manager): cannot get property "webServer"
 * without inject`, raised from `connection.rpc.handle` -> `owner.webServer`.
 * `connection.rpc` scopes its registrations to the *reading* context (Cordis
 * service tracing), so the caller must reach the channel from a context that
 * injects `connection` and `webServer` — the in-tree pattern in
 * `@deepseek-ai/dsh-api-gateway` is
 * `ctx.inject(['connection', 'webServer'], (webCtx) => …)`. `src/index.ts`
 * currently calls `this.ctx.get('connection')` and registers from the service's
 * own context.
 *
 * The tests below are the regression harness for that defect: they are expected
 * to fail until the plugin's host half injects the web seam, and the failure
 * message is the boot output above.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { expect, test as base } from '@playwright/test'

import { bootDshWeb, findDshBin, type DshHost } from '../support/dsh-host'

const dshBin = findDshBin()
const SKILLS_ENDPOINT = '/api/skills-manager/skills'
const OVERRIDES_CHANNEL = '/skills-manager'

/** No test-scoped fixtures: the host is booted once per file (worker scope). */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
type Fixtures = {}
type WorkerFixtures = { host: DshHost }

const test = base.extend<Fixtures, WorkerFixtures>({
  host: [async ({}, use) => {
    const host = await bootDshWeb({
      timeoutMs: 120_000,
      seed: async (roots) => {
        await seedSkill(join(roots.root, '.agents/skills'), 'alpha-e2e', 'Project skill seeded for e2e')
        await seedSkill(join(roots.home, 'skills'), 'beta-e2e', 'User skill seeded for e2e')
      },
    })
    await use(host)
    await host.stop()
  }, { scope: 'worker' }],
})

test.describe('dsh web host integration', () => {
  test.skip(dshBin === undefined, 'no dsh launcher found; set DSH_E2E_DSH_BIN to run the fullstack project')

  test('the plugin bundle loads into the web profile and serves the application', async ({ host, page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => { errors.push(error.message) })

    const response = await page.goto(host.launchUrl, { waitUntil: 'domcontentloaded' })
    expect(response?.status(), `index response for ${host.launchUrl}`).toBe(200)

    // The plugin's own ARIA anchor on `conversation.input.right`: the composer's
    // "Manage skills" trigger (nav.new-session). Seeing it means the client
    // bundle was served, loaded through the module loader, and mounted its slot.
    await expect(
      page.getByRole('button', { name: 'Manage skills', exact: true }),
      'the plugin client bundle never mounted its composer trigger',
    ).toBeVisible()
    expect(errors).toEqual([])
  })

  test('the skills list route answers the documented payload with discovered skills', async ({ host, request }) => {
    const response = await request.get(`${host.appUrl}${SKILLS_ENDPOINT}?cwd=${encodeURIComponent(host.root)}`, {
      headers: { cookie: host.cookie },
    })
    expect(response.status(), `route body: ${await response.text()}`).toBe(200)
    const body = (await response.json()) as {
      ok: boolean
      skills: { name: string; source: string; managed: boolean }[]
      enforcementOk: boolean
    }
    expect(body.ok).toBe(true)
    expect(typeof body.enforcementOk).toBe('boolean')
    const seeded = body.skills.find((skill) => skill.name === 'alpha-e2e')
    expect(seeded, `alpha-e2e among ${body.skills.map((skill) => skill.name).join(', ')}`).toBeDefined()
    expect(seeded?.source).toBe('project-agents')
    expect(seeded?.managed).toBe(true)
  })

  test('the skills list route rejects an unauthenticated request', async ({ host, request }) => {
    const response = await request.get(`${host.appUrl}${SKILLS_ENDPOINT}`)
    expect([401, 403]).toContain(response.status())
  })

  test('the overrides RPC channel answers the documented envelope', async ({ host, request }) => {
    const response = await request.post(`${host.appUrl}${OVERRIDES_CHANNEL}/overrides/get`, {
      headers: { cookie: host.cookie, 'content-type': 'application/json' },
      data: { type: 'client-request', rpcId: 'e2e-1', method: 'overrides/get', payload: {} },
    })
    expect(response.status(), `channel body: ${await response.text()}`).toBe(200)
    const body = (await response.json()) as {
      type: string
      result: { ok: boolean; value?: { global?: Record<string, boolean> } }
    }
    expect(body.type).toBe('server-response')
    expect(body.result.ok).toBe(true)
    expect(body.result.value).toBeDefined()
  })

  test('an override written through the channel is persisted to settings.yaml', async ({ host, request }) => {
    const response = await request.post(`${host.appUrl}${OVERRIDES_CHANNEL}/overrides/apply`, {
      headers: { cookie: host.cookie, 'content-type': 'application/json' },
      data: {
        type: 'client-request',
        rpcId: 'e2e-2',
        method: 'overrides/apply',
        payload: { scope: { kind: 'global' }, set: { 'alpha-e2e': false } },
      },
    })
    expect(response.status(), `channel body: ${await response.text()}`).toBe(200)

    // The host-side settings scope persists into the harness home's document.
    const document = await readFile(join(host.home, 'settings.yaml'), 'utf8')
    expect(document).toContain('skills-manager')
    expect(document).toMatch(/alpha-e2e:\s*false/)
  })
})

/** Write one SKILL.md into a managed skill root. */
async function seedSkill(root: string, name: string, description: string): Promise<void> {
  await mkdir(join(root, name), { recursive: true })
  await writeFile(
    join(root, name, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n\nSeeded by the skills-manager e2e suite.\n`,
  )
}
