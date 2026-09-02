/**
 * RPC contract for the skills-manager overrides channel.
 *
 * The browser normally reads/writes the `skills-manager` settings namespace
 * through `settingsScope`. That transport is loopback-only by design in dsh:
 * on a non-loopback page the bound scope reports `status: 'unavailable'` and
 * its writes are no-ops. For those pages the client falls back to this small
 * RPC surface, which the host plugin registers with
 * `ctx.connection.rpc.handle(OVERRIDES_CHANNEL, handler)`.
 *
 * Authentication is inherited from `client-connection`: the physical route
 * runs every request through the same Host/Origin trust fence and dsh web
 * session cookie verification as the `/api` RPC. The plugin never registers
 * a bare `webServer` write route.
 *
 * This module is pure (no dsh imports) so the parsing/application logic is
 * unit-testable in isolation.
 */

import { isSkillName } from './skill-filter.ts'
import {
  withOverride,
  withoutOverride,
  type ScopeId,
  type SkillStateStoreData,
} from './scope.ts'

/** Single-segment logical channel name (required by `client-connection`). */
export const OVERRIDES_CHANNEL = '/skills-manager'

/** Endpoints owned by the channel. */
export const OVERRIDES_ENDPOINTS = {
  get: 'overrides/get',
  apply: 'overrides/apply',
  reset: 'overrides/reset',
} as const

export type OverridesEndpoint = (typeof OVERRIDES_ENDPOINTS)[keyof typeof OVERRIDES_ENDPOINTS]

/** Success/failure result shape mirrored from the dsh connection RPC result. */
export interface OverridesRpcSuccess {
  readonly ok: true
  readonly value: unknown
}

export interface OverridesRpcFailure {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly message: string
    readonly details: Record<string, never>
  }
}

export type OverridesRpcResult = OverridesRpcSuccess | OverridesRpcFailure

/** `overrides/apply` request: atomically set and/or clear names in one scope. */
export interface OverridesApplyRequest {
  readonly scope: ScopeId
  readonly set?: Record<string, boolean>
  readonly clear?: readonly string[]
}

/** `overrides/reset` request: clear every override in one scope. */
export interface OverridesResetRequest {
  readonly scope: ScopeId
}

/**
 * Validate a wire scope id. Only the three known kinds are accepted, and
 * workspace/session scopes must name a non-empty key.
 */
export function parseScopeId(raw: unknown): ScopeId | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const kind = (raw as Record<string, unknown>).kind
  if (kind === 'global') return { kind: 'global' }
  if (kind === 'workspace' || kind === 'session') {
    const key = (raw as Record<string, unknown>).key
    if (typeof key !== 'string' || key === '') return undefined
    return { kind, key }
  }
  return undefined
}

function parseOverrideMap(raw: unknown): Record<string, boolean> | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, boolean> = {}
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'boolean' || !isSkillName(name)) return undefined
    out[name] = value
  }
  return out
}

/**
 * Parse an `overrides/apply` payload. Rejects malformed shapes, invalid skill
 * names, non-boolean values, and requests that do neither set nor clear.
 */
export function parseOverridesApplyRequest(raw: unknown): OverridesApplyRequest | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const scope = parseScopeId(obj.scope)
  if (scope === undefined) return undefined
  const request: { scope: ScopeId; set?: Record<string, boolean>; clear?: string[] } = { scope }
  if (obj.set !== undefined) {
    const set = parseOverrideMap(obj.set)
    if (set === undefined) return undefined
    if (Object.keys(set).length > 0) request.set = set
  }
  if (obj.clear !== undefined) {
    if (!Array.isArray(obj.clear)) return undefined
    const clear: string[] = []
    for (const name of obj.clear) {
      if (typeof name !== 'string' || !isSkillName(name)) return undefined
      clear.push(name)
    }
    if (clear.length > 0) request.clear = clear
  }
  if (request.set === undefined && request.clear === undefined) return undefined
  return request
}

/** Parse an `overrides/reset` payload. */
export function parseOverridesResetRequest(raw: unknown): OverridesResetRequest | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const scope = parseScopeId((raw as Record<string, unknown>).scope)
  return scope === undefined ? undefined : { scope }
}

/** Apply a validated `overrides/apply` request to immutable store data. */
export function applyOverridesRequest(
  data: SkillStateStoreData,
  request: OverridesApplyRequest,
): SkillStateStoreData {
  let next = data
  for (const name of request.clear ?? []) next = withoutOverride(next, request.scope, name)
  for (const [name, enabled] of Object.entries(request.set ?? {})) {
    next = withOverride(next, request.scope, name, enabled)
  }
  return next
}

/** Clear every override in one scope. */
export function resetScopeRequest(data: SkillStateStoreData, scope: ScopeId): SkillStateStoreData {
  if (scope.kind === 'global') return { ...data, global: new Map() }
  if (scope.kind === 'workspace') {
    const workspaces = new Map(data.workspaces)
    workspaces.delete(scope.key as string)
    return { ...data, workspaces }
  }
  const sessions = new Map(data.sessions)
  sessions.delete(scope.key as string)
  return { ...data, sessions }
}
