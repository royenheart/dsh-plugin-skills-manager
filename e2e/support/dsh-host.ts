/**
 * Real-host scaffold for the `fullstack` project.
 *
 * It boots a genuine `dsh web` profile of the target harness (default
 * dsh-v0.1.6-alpha.1) in a throwaway `DSH_HOME`, materializes the plugin as a
 * profile bundle — the same three files `dsh plugin add` would install: the
 * package manifest, `cordis.patch.yml`, and the built `lib/` — and returns the
 * authenticated URL. No network, no model key: the web profile boots keyless and
 * the model adapter is never exercised.
 *
 * The plugin bundle is *copied*, not symlinked: Node resolves a symlinked
 * package's dependencies from its real path, which would give the plugin a
 * second copy of `@deepseek-ai/cordis` next to the profile's own and break
 * service identity. A copy keeps one instance of every harness package.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { pluginRoot as defaultPluginRoot } from './paths'
import { delay } from './settle'

/** Plugin bundle id and package name, from the package manifest's patch row. */
const PLUGIN_PACKAGE = '@royenheart/dsh-plugin-skills-manager'
const PROFILE_NAME = 'web'

/** A booted dsh web host. */
export interface DshHost {
  /** Clean application URL; requires the browser session cookie. */
  readonly appUrl: string
  /** Token URL — visiting it establishes the browser session. */
  readonly launchUrl: string
  /** Throwaway DSH_HOME. */
  readonly home: string
  /** Throwaway working directory the host was started in. */
  readonly root: string
  /** `Cookie: ...` header value for direct HTTP probes. */
  readonly cookie: string
  /** Everything the host wrote to stdout/stderr so far. */
  output: () => string
  /** Kill the host and remove its temp roots. */
  stop: () => Promise<void>
}

/** Options for {@link bootDshWeb}. */
export interface BootOptions {
  /** Plugin repository root (defaults to the e2e suite's parent). */
  pluginRoot?: string
  /** How long to wait for the printed URL. */
  timeoutMs?: number
  /**
   * Seed the throwaway roots before the host starts (skill trees, settings.yaml).
   * Runs after the profile is bootstrapped and before `dsh web` is spawned, so
   * discovery never races a first listing.
   */
  seed?: (roots: { root: string; home: string }) => Promise<void>
}

/**
 * Locate the dsh launcher used by the full-stack project.
 *
 * Order: `DSH_E2E_DSH_BIN`, the migration checkout under
 * `<pluginRoot>/.dsh-migrate/dsh/*\/bin/dsh` (newest version last), then a
 * `dsh` binary on `PATH`.
 *
 * @returns absolute path of a launcher, or undefined when none is available.
 */
export function findDshBin(): string | undefined {
  const fromEnv = process.env.DSH_E2E_DSH_BIN
  if (fromEnv !== undefined && fromEnv !== '' && existsSync(fromEnv)) return resolve(fromEnv)

  const versionsRoot = join(defaultPluginRoot, '.dsh-migrate/dsh')
  if (existsSync(versionsRoot)) {
    for (const version of readdirSync(versionsRoot).sort().reverse()) {
      const candidate = join(versionsRoot, version, 'bin/dsh')
      if (existsSync(candidate)) return candidate
    }
  }

  const local = join(defaultPluginRoot, 'node_modules/.bin/dsh')
  if (existsSync(local)) return local

  for (const dir of (process.env.PATH ?? '').split(':')) {
    const candidate = join(dir, 'dsh')
    if (dir !== '' && existsSync(candidate)) return candidate
  }
  return undefined
}

/** `readdirSync` keeps version discovery independent of the async fs surface. */
function launcher(bin: string): { command: string; prefix: string[] } {
  const head = existsSync(bin) ? readFileSync(bin, 'utf8').slice(0, 200) : ''
  const isNodeShebang = head.startsWith('#!') && head.split('\n', 1)[0]?.includes('node') === true
  return isNodeShebang ? { command: process.execPath, prefix: [bin] } : { command: bin, prefix: [] }
}

/**
 * Boot a real dsh web profile with the plugin installed as a bundle.
 *
 * @param options - plugin root and boot timeout.
 * @returns the running host handle.
 * @throws when the profile cannot be bootstrapped or the plugin row fails to load.
 */
export async function bootDshWeb(options: BootOptions = {}): Promise<DshHost> {
  const bin = findDshBin()
  if (bin === undefined) {
    throw new Error('dsh-e2e: no dsh launcher found; set DSH_E2E_DSH_BIN to run the fullstack project')
  }
  const pluginRoot = resolve(options.pluginRoot ?? defaultPluginRoot)
  const timeoutMs = options.timeoutMs ?? 90_000

  const root = await mkdtemp(join(tmpdir(), 'dsh-e2e-'))
  const home = join(root, 'home')
  const env: NodeJS.ProcessEnv = { ...process.env, DSH_HOME: home, NO_COLOR: '1', CI: '1' }
  delete env.DEEPSEEK_API_KEY

  const cleanup = async (): Promise<void> => {
    await rm(root, { recursive: true, force: true })
  }

  // 1. Bootstrap the profile from the shipped template (idempotent, offline).
  const bootstrap = await runToCompletion(bin, ['web', '--help'], { env, cwd: root, timeoutMs })
  if (bootstrap.code !== 0) {
    await cleanup()
    throw new Error(`dsh-e2e: profile bootstrap failed (exit ${String(bootstrap.code)})\n${tail(bootstrap.output)}`)
  }

  const profileDir = join(home, 'profiles', PROFILE_NAME)
  const profileManifest = join(profileDir, 'package.json')
  if (!existsSync(profileManifest)) {
    await cleanup()
    throw new Error(`dsh-e2e: ${profileManifest} was not created by "dsh web --help"`)
  }

  // 2. Materialize the plugin into the profile's node_modules + bundle list.
  const manifest = JSON.parse(await readFile(profileManifest, 'utf8')) as {
    dsh?: { profile?: { bundles?: string[] } }
  }
  const bundles = manifest.dsh?.profile?.bundles ?? []
  if (!bundles.includes(PLUGIN_PACKAGE)) bundles.push(PLUGIN_PACKAGE)
  await writeFile(profileManifest, `${JSON.stringify({ ...manifest, dsh: { ...manifest.dsh, profile: { ...manifest.dsh?.profile, bundles } } }, null, 2)}\n`)

  const installed = join(home, 'profiles/node_modules', PLUGIN_PACKAGE)
  await cp(join(pluginRoot, 'lib'), join(installed, 'lib'), { recursive: true })
  await cp(join(pluginRoot, 'package.json'), join(installed, 'package.json'))
  await cp(join(pluginRoot, 'cordis.patch.yml'), join(installed, 'cordis.patch.yml'))

  // 3. Optional seed, then serve.
  if (options.seed !== undefined) await options.seed({ root, home })

  const child = spawnHost(bin, ['web', '--no-open', '--port', '0'], env, root)
  let log = ''
  child.stdout.on('data', (chunk: Buffer) => { log += chunk.toString() })
  child.stderr.on('data', (chunk: Buffer) => { log += chunk.toString() })
  let exited: number | undefined
  child.on('exit', (code) => { exited = code ?? 0 })

  const deadline = Date.now() + timeoutMs
  let launchUrl: string | undefined
  while (Date.now() < deadline) {
    const match = /http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+/.exec(log)
    if (match !== null) { launchUrl = match[0]; break }
    if (exited !== undefined) break
    await delay(250)
  }
  if (launchUrl === undefined) {
    await stopHost(child)
    await cleanup()
    throw new Error(
      'dsh-e2e: the dsh web profile did not publish a URL'
      + (exited === undefined ? ` within ${timeoutMs}ms` : ` (process exited with ${exited})`)
      + `.\n--- dsh output (head and tail) ---\n${summarize(log)}`,
    )
  }

  const cookie = await authorize(launchUrl)
  const appUrl = new URL(launchUrl)
  appUrl.search = ''

  return {
    appUrl: appUrl.href.replace(/\/$/, ''),
    launchUrl,
    home,
    root,
    cookie,
    output: () => log,
    stop: async () => {
      await stopHost(child)
      await cleanup()
    },
  }
}

/** Exchange the launch token for the browser-session cookie. */
async function authorize(launchUrl: string): Promise<string> {
  const response = await fetch(launchUrl, { redirect: 'manual' })
  const setCookie = response.headers.get('set-cookie') ?? ''
  const cookie = setCookie.split(';', 1)[0] ?? ''
  if (cookie === '') {
    throw new Error(`dsh-e2e: ${launchUrl} did not set a browser session cookie (status ${response.status})`)
  }
  return cookie
}

function spawnHost(
  bin: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
): ChildProcessWithoutNullStreams {
  const { command, prefix } = launcher(bin)
  return spawn(command, [...prefix, ...args], { env, cwd, stdio: 'pipe' })
}

async function stopHost(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  child.kill('SIGTERM')
  const deadline = Date.now() + 5_000
  while (child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
    await delay(100)
  }
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
}

interface RunResult { code: number | null; output: string }

function runToCompletion(
  bin: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv; cwd: string; timeoutMs: number },
): Promise<RunResult> {
  return new Promise((resolveRun) => {
    const child = spawnHost(bin, args, options.env, options.cwd)
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString() })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolveRun({ code: null, output: `${output}\n[dsh-e2e] timed out after ${options.timeoutMs}ms` })
    }, options.timeoutMs)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolveRun({ code, output })
    })
  })
}

function tail(text: string, lines = 30): string {
  return text.trimEnd().split('\n').slice(-lines).join('\n')
}

/**
 * A bounded, de-duplicated boot diagnostic: the loader/plugin error lines plus
 * the end of the output, so a failing boot message stays readable.
 */
function summarize(text: string): string {
  const lines = text.trimEnd().split('\n')
  const key = lines
    .filter((line) => /plugin tree failed to load|cannot get property|^\s*Error:/.test(line))
    .slice(0, 4)
  return [...new Set([...key, '…', ...lines.slice(-8)])].join('\n')
}
