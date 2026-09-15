/**
 * Determinism helpers.
 *
 * The suite never asserts on a single transient DOM sample: every state read is
 * polled until two consecutive reads agree (the same rule the DeepSeek Harness
 * web lane uses, expressed as a small helper instead of a fixed delay).
 */

import type { Locator } from '@playwright/test'

export interface SettleOptions {
  /** Total budget for reaching two consecutive equal reads. */
  timeoutMs?: number
  /** Delay between reads. */
  intervalMs?: number
  /** Name used in the failure message. */
  label?: string
}

/**
 * Poll `read` until two consecutive reads are deep-equal.
 *
 * @param read - async reader returning the observed value.
 * @param options - budget, interval and label.
 * @returns the first value that was observed twice in a row.
 * @throws when the budget elapses without two consecutive equal reads.
 */
export async function settle<T>(read: () => Promise<T>, options: SettleOptions = {}): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 10_000
  const intervalMs = options.intervalMs ?? 100
  const label = options.label ?? 'value'
  const deadline = Date.now() + timeoutMs
  let previous = await read()
  while (Date.now() < deadline) {
    await delay(intervalMs)
    const next = await read()
    if (JSON.stringify(next) === JSON.stringify(previous)) return next
    previous = next
  }
  throw new Error(
    `e2e: ${label} never settled — two consecutive reads disagreed within ${timeoutMs}ms; `
    + `last read: ${JSON.stringify(previous)}`,
  )
}

/**
 * Settled `innerText` of a locator.
 *
 * @param locator - element to read.
 * @param options - settle budget.
 * @returns the text once two consecutive reads agree.
 */
export function settledText(locator: Locator, options: SettleOptions = {}): Promise<string> {
  return settle(() => locator.innerText(), { label: 'element text', ...options })
}

/**
 * Settled `count()` of a locator.
 *
 * @param locator - collection to count.
 * @param options - settle budget.
 * @returns the count once two consecutive reads agree.
 */
export function settledCount(locator: Locator, options: SettleOptions = {}): Promise<number> {
  return settle(() => locator.count(), { label: 'element count', ...options })
}

/**
 * Await a fixed delay.
 *
 * @param ms - milliseconds to wait.
 */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}
