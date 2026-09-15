/**
 * Filesystem and port resolution for the e2e suite.
 *
 * The suite is written to live at `<plugin-repo>/e2e/`. Every path is derived
 * from this file's location and can be overridden by environment variables so
 * the same sources run unchanged from a staging directory or a CI checkout:
 *
 *   DSH_E2E_PLUGIN_ROOT  plugin repository root (default: the parent of e2e/)
 *   DSH_E2E_CLIENT_BUNDLE  built client bundle (default: <root>/lib/client.js)
 *   DSH_E2E_REACT_ROOT   directory holding react/ and react-dom/ UMD builds
 *   DSH_E2E_PORT         client-fixture HTTP port (default 4319)
 *   DSH_E2E_DSH_BIN      dsh launcher for the full-stack project
 */

import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

/** Absolute path of the `e2e/` directory. */
export const e2eRoot = resolve(here, '..')

/** Plugin repository root, i.e. the directory holding `lib/`, `src/`, `package.json`. */
export const pluginRoot = resolve(process.env.DSH_E2E_PLUGIN_ROOT ?? resolve(e2eRoot, '..'))

/** The built browser half of the plugin (`npm run build` produces this file). */
export const clientBundlePath = resolve(
  process.env.DSH_E2E_CLIENT_BUNDLE ?? resolve(pluginRoot, 'lib/client.js'),
)

/** Port the client-fixture host listens on. */
export const fixturePort = Number(process.env.DSH_E2E_PORT ?? 4319)

/**
 * Resolve one React UMD build that the harness installs as the browser module
 * table entry for the bundle's external `react` / `react-dom` imports.
 *
 * @param pkg - package directory name.
 * @param file - UMD file inside `<pkg>/umd/`.
 * @returns absolute path of the UMD build.
 * @throws when no candidate root ships the requested build.
 */
export function resolveReactUmd(pkg: 'react' | 'react-dom', file: string): string {
  const roots = [
    process.env.DSH_E2E_REACT_ROOT,
    resolve(e2eRoot, 'node_modules'),
    resolve(pluginRoot, 'node_modules'),
  ].filter((value): value is string => typeof value === 'string' && value !== '')
  for (const root of roots) {
    const candidate = resolve(root, pkg, 'umd', file)
    if (existsSync(candidate)) return candidate
  }
  throw new Error(
    `e2e: cannot find ${pkg}/umd/${file}. Run "npm install" inside ${e2eRoot} `
    + `(react and react-dom are devDependencies of the e2e package) or point `
    + 'DSH_E2E_REACT_ROOT at a directory that ships them.',
  )
}
