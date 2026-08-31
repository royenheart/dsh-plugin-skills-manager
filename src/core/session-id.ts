/**
 * Read the viewing session id out of a skill-provider lookup's borrowed options.
 *
 * Live-agent lookups carry the Agent as `scope`, so `scope.id` is the session
 * id. An informational `sessionId` field (when a harness forwards one) wins
 * over that fallback. Preset standing keys and viewless lookups resolve to
 * undefined, so only workspace/global overrides apply.
 */
export function sessionIdOf(options: unknown): string | undefined {
  const sessionId = (options as { sessionId?: unknown } | undefined)?.sessionId
  if (typeof sessionId === 'string' && sessionId !== '') return sessionId
  const scope = (options as { scope?: unknown } | undefined)?.scope as { id?: unknown } | undefined
  return typeof scope?.id === 'string' ? scope.id : undefined
}
