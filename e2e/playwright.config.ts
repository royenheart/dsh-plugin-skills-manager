/**
 * Playwright + Chromium configuration for the skills-manager plugin end-to-end
 * suite (the same browser tooling the DeepSeek Harness repository uses for its
 * own web end-to-end lane: one Chromium per file, fresh context per scenario,
 * pinned viewport, role/text anchors, console tripwires).
 *
 * Two projects:
 *
 *   client-fixture — the shipped `lib/client.js` bundle runs in Chromium against
 *                    a scripted host seam served over real HTTP by
 *                    `support/fixture-server.ts`. Hermetic: no dsh install, no
 *                    network, no model key. Covers the plugin's browser UI.
 *
 *   fullstack      — a real `dsh web` profile (dsh-v0.1.6-alpha.1) with the
 *                    plugin materialized as a profile bundle. Self-skips when no
 *                    dsh binary is found; see e2e/README.md.
 *
 * No `webServer` block: the client-fixture server is started in-process by the
 * worker fixture so each spec can reset scripted host state deterministically
 * without a network round trip to a shared process.
 */

import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  testMatch: ['specs/**/*.spec.ts', 'fullstack/**/*.spec.ts'],
  // Deterministic and serial: the client harness keeps one scripted host state
  // and the full-stack project boots one dsh host per worker.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: '.report' }]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'client-fixture',
      testMatch: /specs\/.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'fullstack',
      testMatch: /fullstack\/.*\.spec\.ts/,
      timeout: 180_000,
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
