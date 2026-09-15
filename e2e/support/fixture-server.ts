/**
 * Scripted dsh host for the client-fixture project.
 *
 * It serves, over real HTTP on 127.0.0.1:
 *
 *   /                      the harness page (support/harness-page.html)
 *   /harness-boot.js       the browser boot script (support/harness-boot.js)
 *   /vendor/react.js       React UMD (the bundle's external module-table entry)
 *   /vendor/react-dom.js   ReactDOM UMD
 *   /plugin/client.js      the plugin's shipped browser bundle (lib/client.js)
 *
 * and it emulates the two host contracts the browser half consumes:
 *
 *   GET  /api/skills-manager/skills?cwd=&sessionId=     (plugin Fetch route)
 *   POST /skills-manager/overrides/{get,apply,reset}     (authenticated RPC channel)
 *
 * plus a control plane used only by the specs:
 *
 *   GET  /__harness/scenario   current scenario
 *   POST /__harness/scenario   replace the scenario (JSON body)
 *   POST /__harness/reset      scenario back to the default, journal cleared
 *   GET  /__harness/journal    recorded interactions
 *   POST /__harness/settings   settings-scope write from the browser double
 *   POST /__harness/rpc        RPC call from the browser double
 *
 * This is a *seam* double, not a dsh reimplementation: it answers the exact
 * documented payloads so the plugin's own request/response handling, scope
 * precedence and degradation probes are exercised for real. The dsh host itself
 * is exercised by the `fullstack` project.
 */

import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { resolve } from 'node:path'

import { clientBundlePath, e2eRoot, resolveReactUmd } from './paths'
import {
  cloneScenario,
  DEFAULT_SCENARIO,
  emptyJournal,
  type Journal,
  type Scenario,
  type Section,
} from './scenario'

/** A running scripted host. */
export interface FixtureServer {
  readonly url: string
  readonly port: number
  /** Current scenario; specs replace it through the control plane. */
  readonly state: { scenario: Scenario; journal: Journal }
  /** Stop listening and release the port. */
  close(): Promise<void>
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }

/**
 * Start the scripted host.
 *
 * @param port - listen port; 0 lets the OS choose.
 * @returns the running server handle.
 */
export async function startFixtureServer(port = 0): Promise<FixtureServer> {
  const state = { scenario: cloneScenario(DEFAULT_SCENARIO), journal: emptyJournal() }

  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      response.writeHead(500, JSON_HEADERS)
      response.end(JSON.stringify({ ok: false, error: String(error) }))
    })
  })

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', rejectListen)
      resolveListen()
    })
  })

  const address = server.address()
  const boundPort = typeof address === 'object' && address !== null ? address.port : port
  return {
    url: `http://127.0.0.1:${boundPort}`,
    port: boundPort,
    state,
    close: () => closeServer(server),
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname

    if (path === '/healthz') return text(response, 200, 'ok')
    if (path === '/') return file(response, resolve(e2eRoot, 'support/harness-page.html'), 'text/html; charset=utf-8')
    if (path === '/harness-boot.js') return file(response, resolve(e2eRoot, 'support/harness-boot.js'), 'text/javascript; charset=utf-8')
    if (path === '/plugin/client.js') return file(response, clientBundlePath, 'text/javascript; charset=utf-8')
    if (path === '/vendor/react.js') return file(response, resolveReactUmd('react', 'react.production.min.js'), 'text/javascript; charset=utf-8')
    if (path === '/vendor/react-dom.js') return file(response, resolveReactUmd('react-dom', 'react-dom.production.min.js'), 'text/javascript; charset=utf-8')

    if (path === '/api/skills-manager/skills') return skillsRoute(url, response)
    if (path.startsWith('/skills-manager/')) return rpcTransport(path, request, response)

    if (path === '/__harness/scenario') {
      if (request.method === 'POST') {
        state.scenario = JSON.parse(await readBody(request)) as Scenario
      }
      return json(response, 200, state.scenario)
    }
    if (path === '/__harness/reset' && request.method === 'POST') {
      state.scenario = cloneScenario(DEFAULT_SCENARIO)
      state.journal = emptyJournal()
      return json(response, 200, { ok: true })
    }
    if (path === '/__harness/journal') return json(response, 200, state.journal)
    if (path === '/__harness/settings' && request.method === 'POST') {
      const body = JSON.parse(await readBody(request)) as { field?: string; value?: unknown; unset?: string }
      if (typeof body.unset === 'string') {
        state.journal.settingsUnsets.push(body.unset)
        delete (state.scenario.settings as Record<string, unknown>)[body.unset]
      } else if (typeof body.field === 'string') {
        state.journal.settingsWrites.push({ field: body.field, value: body.value })
        ;(state.scenario.settings as Record<string, unknown>)[body.field] = body.value
      }
      return json(response, 200, { ok: true, value: state.scenario.settings })
    }
    if (path === '/__harness/rpc' && request.method === 'POST') return rpcControl(request, response)

    return text(response, 404, 'not found')
  }

  /** `GET /api/skills-manager/skills` — the plugin's authenticated Fetch route. */
  function skillsRoute(url: URL, response: ServerResponse): void {
    state.journal.listRequests.push(url.search)
    if (!state.scenario.listRouteAvailable) return text(response, 404, 'not found')
    json(response, 200, {
      ok: true,
      skills: state.scenario.skills,
      enforcementOk: state.scenario.enforcementOk,
    })
  }

  /** The wire transport around the RPC endpoint (envelope + status codes). */
  async function rpcTransport(path: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const endpoint = path.slice('/skills-manager/'.length)
    if (request.method !== 'POST') return text(response, 404, 'not found')
    if (request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
      return text(response, 415, 'content type must be application/json')
    }
    let envelope: { rpcId?: string; method?: string; payload?: unknown }
    try {
      envelope = JSON.parse(await readBody(request)) as typeof envelope
    } catch {
      return text(response, 400, 'body is not JSON')
    }
    if (endpoint !== envelope.method) {
      return json(response, 200, {
        type: 'server-response',
        rpcId: envelope.rpcId ?? '',
        result: { ok: false, error: { code: 'gateway/bad-request', message: 'method does not match endpoint', details: {} } },
      })
    }
    if (!state.scenario.rpcAvailable) return text(response, 500, 'handler failure: channel unavailable')
    state.journal.rpcCalls.push({ endpoint, payload: envelope.payload })
    json(response, 200, {
      type: 'server-response',
      rpcId: envelope.rpcId ?? '',
      result: { ok: true, value: applyEndpoint(endpoint, envelope.payload) },
    })
  }

  /** `/__harness/rpc` — `connection.rpc.call` from the browser double. */
  async function rpcControl(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = JSON.parse(await readBody(request)) as { endpoint?: string; payload?: unknown }
    const endpoint = String(body.endpoint ?? '')
    if (!state.scenario.rpcAvailable) return json(response, 200, { ok: false, error: { code: 'unavailable' } })
    state.journal.rpcCalls.push({ endpoint, payload: body.payload })
    json(response, 200, { ok: true, value: applyEndpoint(endpoint, body.payload) })
  }

  /** The three documented RPC endpoints, applied to the scripted section. */
  function applyEndpoint(endpoint: string, payload: unknown): Section {
    const section = state.scenario.settings
    if (endpoint === 'overrides/get') return section
    const request = (payload ?? {}) as {
      scope?: { kind?: string; key?: string }
      set?: Record<string, boolean>
      clear?: string[]
    }
    const kind = request.scope?.kind
    const key = request.scope?.key
    if (endpoint === 'overrides/apply') {
      if (kind === 'global') section.global = writeScope(section.global, request.set, request.clear)
      if (kind === 'workspace' && key !== undefined) {
        section.workspaces = { ...section.workspaces, [key]: writeScope(section.workspaces?.[key], request.set, request.clear) }
      }
      if (kind === 'session' && key !== undefined) {
        section.sessions = { ...section.sessions, [key]: writeScope(section.sessions?.[key], request.set, request.clear) }
      }
      return section
    }
    if (endpoint === 'overrides/reset') {
      if (kind === 'global') section.global = {}
      if (kind === 'workspace' && key !== undefined && section.workspaces !== undefined) {
        const next = { ...section.workspaces }
        delete next[key]
        section.workspaces = next
      }
      if (kind === 'session' && key !== undefined && section.sessions !== undefined) {
        const next = { ...section.sessions }
        delete next[key]
        section.sessions = next
      }
      return section
    }
    throw new Error(`harness: unknown RPC endpoint ${endpoint}`)
  }
}

/** Apply one override batch, clears first then sets (the documented host order). */
function writeScope(
  current: Record<string, boolean> | undefined,
  set: Record<string, boolean> | undefined,
  clear: string[] | undefined,
): Record<string, boolean> {
  const next = { ...(current ?? {}) }
  for (const name of clear ?? []) delete next[name]
  for (const [name, enabled] of Object.entries(set ?? {})) next[name] = enabled
  return next
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolveClose, rejectClose) => {
    server.close((error) => (error === undefined ? resolveClose() : rejectClose(error)))
  })
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => resolveBody(body))
    request.on('error', rejectBody)
  })
}

async function file(response: ServerResponse, path: string, contentType: string): Promise<void> {
  try {
    const body = await readFile(path)
    response.writeHead(200, { 'content-type': contentType, 'cache-control': 'no-store' })
    response.end(body)
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    response.end(`harness: cannot read ${path}. Run "npm install" and "npm run build" in the plugin root first.`)
  }
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, JSON_HEADERS)
  response.end(JSON.stringify(body))
}

function text(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
  response.end(body)
}
