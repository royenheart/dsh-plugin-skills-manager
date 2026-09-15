/**
 * Features that cannot be exercised end to end on dsh-v0.1.6-alpha.1.
 *
 * Each block records *why* the coverage ledger marks the feature `unknown`
 * rather than `passing` or `failing`. Nothing here is skipped for convenience:
 * a feature belongs in this file only when the target harness cannot host the
 * state the test would need, or when exercising it needs a live model key.
 */

import { test } from '../support/client-fixtures'

test.describe('not exercisable on the target harness', () => {
  /**
   * Feature: model-catalog enforcement — a disabled skill disappears from the
   * model's `<available_skills>` catalog and from user `/name` invocation
   * (README "How disable reaches the model").
   *
   * Why unknown: the assertion needs a live agent turn (a headless `dsh` run
   * with `DEEPSEEK_API_KEY`) so the plugin's standing-layer provider can be
   * observed winning over `skill-filesystem`. Two independent blockers:
   *   1. no model key is available in the test environment, and the plugin has
   *      no keyless replay adapter of its own;
   *   2. on this harness the plugin's host row does not load at all (see
   *      `fullstack/host-integration.spec.ts`), so even a keyed run would fail
   *      before enforcement could be observed.
   * The unit tests in `tests/scope.test.ts` / `tests/standing-bind.test.ts`
   * cover the pure decision logic; the end-to-end effect remains unverified.
   */
  test.skip(true, 'needs a live model turn and a loading host row; see the block comment')
  test('a disabled skill is absent from the model catalog', async () => {
    // Intentionally empty: the ledger records this as unknown.
  })

  /**
   * Feature: `/`-picker freshness after a toggle.
   *
   * Why unknown: dsh-v0.1.6-alpha.1 does not forward the host `skills/change`
   * event to web clients, so the `/` picker's per-session cache stays stale
   * after a toggle until a preset switch or reconnect (README "Required dsh
   * patches", `patches/0003`). The plugin cannot fix this from its own bundle:
   * the allowlist in `API_REMOTE_FORWARDED_EVENTS` and `ui-skill`'s cache both
   * live in first-party packages. Verifying it needs a harness built with patch
   * 0003 applied, which this suite cannot do (it would require a full harness
   * source build). The `/` picker itself is also not reachable while the plugin
   * host row fails to load.
   */
  test.skip(true, 'needs a harness built with patch 0003; see the block comment')
  test('the slash picker reflects a toggle without reconnecting', async () => {
    // Intentionally empty: the ledger records this as unknown.
  })

  /**
   * Feature: profile install (`python3 install.py install`, `dsh plugin add`).
   *
   * Why unknown: `install.py` runs `npm run build` (writing `lib/` into the
   * plugin tree) and reconciles the profile through pnpm, so exercising it from
   * the test suite would mutate the checkout under test. The `fullstack`
   * scaffold performs the same *installed state* — the package manifest,
   * `cordis.patch.yml` and the built `lib/` are materialized into a throwaway
   * profile's `node_modules` and added to `dsh.profile.bundles`, which is
   * exactly what the installer reconciles — and that state currently fails to
   * load. Installer correctness itself (build invocation, profile defaults) is
   * not covered.
   */
  test.skip(true, 'install.py mutates the plugin tree and needs pnpm; see the block comment')
  test('install.py installs the plugin into the selected profile', async () => {
    // Intentionally empty: the ledger records this as unknown.
  })
})
