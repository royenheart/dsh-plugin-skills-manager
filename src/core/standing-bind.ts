/**
 * Standing-layer enforcement bookkeeping.
 *
 * Each agent preset owns one standing scope key (object identity). Enforcement
 * must register on that exact key so it shares a layer with the preset's
 * filesystem provider. When the preset composition is remounted, harness
 * mints a new key object; the previous bind is then stale and must be replaced.
 */

/** True when the next standing key is a different object than the bound one. */
export function shouldRebindStanding(boundKey: object | undefined, nextKey: object): boolean {
  return boundKey !== nextKey
}

/**
 * Drop bind ids that are no longer on the roster, keep the rest.
 * @param boundIds - ids currently holding a live registration
 * @param rosterIds - ids discovered on this pass
 */
export function staleStandingIds(
  boundIds: readonly string[],
  rosterIds: readonly string[],
): string[] {
  const live = new Set(rosterIds)
  return boundIds.filter(id => !live.has(id))
}
