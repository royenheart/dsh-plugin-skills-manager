/**
 * Unary answers from the Typert Remote carrier.
 *
 * dsh projects every `@Remote` method as `RemoteResult<T>`: `{ ok: true, value }`
 * on success, `{ ok: false, error }` on a business refusal. The plugin reads
 * the `settings` and `skills` namespaces through structural faces, so this is
 * the one place the envelope is unwrapped; a bare value passes through for a
 * carrier that answers with the method's own result.
 */

/** One unary answer from the Remote carrier. */
export type RemoteAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }

/**
 * Unwrap one Remote answer.
 * @param answer - the carrier's answer, the bare value, or no answer at all.
 * @returns the value, or undefined for a refusal or an absent answer.
 */
export function remoteValue<T>(answer: RemoteAnswer<T> | T | undefined): T | undefined {
  if (answer === undefined) return undefined
  if (typeof answer === 'object' && answer !== null && 'ok' in answer) {
    const result = answer as RemoteAnswer<T>
    return result.ok ? result.value : undefined
  }
  return answer as T
}
