/**
 * Baseline-free geometry invariants.
 *
 * These assert layout facts that must hold for any correct rendering — content
 * clipped by its box, elements overlapping, collapsed layout — so no screenshot
 * baseline is needed and no host-internal attribute is read. The only class
 * selectors used are the plugin's own (`skills-manager-*`), never a dsh `data-*`
 * attribute.
 */

import { expect, type Locator } from '@playwright/test'

/** A viewport-relative rectangle. */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

const EDGE_TOLERANCE = 1.5

/**
 * Read the bounding box of a visible element.
 *
 * @param locator - element to measure.
 * @returns its bounding box.
 * @throws when the element is not visible / has no box.
 */
export async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  if (box === null) throw new Error(`e2e: ${String(locator)} has no layout box (not visible?)`)
  return box
}

/**
 * Assert an element is not collapsed and is fully inside another element.
 *
 * @param child - element expected inside.
 * @param parent - containing element.
 * @param label - description used in the failure message.
 */
export async function expectInside(child: Locator, parent: Locator, label: string): Promise<void> {
  const inner = await boxOf(child)
  const outer = await boxOf(parent)
  expect(inner.width, `${label}: collapsed width`).toBeGreaterThan(0)
  expect(inner.height, `${label}: collapsed height`).toBeGreaterThan(0)
  expect(inner.x, `${label}: clipped on the left`).toBeGreaterThanOrEqual(outer.x - EDGE_TOLERANCE)
  expect(inner.y, `${label}: clipped on the top`).toBeGreaterThanOrEqual(outer.y - EDGE_TOLERANCE)
  expect(inner.x + inner.width, `${label}: clipped on the right`)
    .toBeLessThanOrEqual(outer.x + outer.width + EDGE_TOLERANCE)
  expect(inner.y + inner.height, `${label}: clipped on the bottom`)
    .toBeLessThanOrEqual(outer.y + outer.height + EDGE_TOLERANCE)
}

/**
 * Assert two elements do not overlap (no occlusion).
 *
 * @param a - first element.
 * @param b - second element.
 * @param label - description used in the failure message.
 */
export async function expectNoOverlap(a: Locator, b: Locator, label: string): Promise<void> {
  const first = await boxOf(a)
  const second = await boxOf(b)
  const overlapX = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x)
  const overlapY = Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y)
  expect(
    overlapX > EDGE_TOLERANCE && overlapY > EDGE_TOLERANCE,
    `${label}: boxes overlap by ${overlapX.toFixed(1)}x${overlapY.toFixed(1)}px`,
  ).toBe(false)
}

/**
 * Assert an element's content is not wider than its own box (no hidden
 * horizontal scroll), and that it is not collapsed vertically.
 *
 * @param locator - scroll container to measure.
 * @param label - description used in the failure message.
 */
export async function expectNoHorizontalOverflow(locator: Locator, label: string): Promise<void> {
  const metrics = await locator.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    clientHeight: element.clientHeight,
  }))
  expect(metrics.clientHeight, `${label}: collapsed box`).toBeGreaterThan(0)
  expect(metrics.scrollWidth, `${label}: content overflows horizontally`)
    .toBeLessThanOrEqual(metrics.clientWidth + 1)
}

/**
 * Assert an element is fully inside the browser viewport.
 *
 * @param locator - element to measure.
 * @param label - description used in the failure message.
 */
export async function expectInsideViewport(locator: Locator, label: string): Promise<void> {
  const box = await boxOf(locator)
  const viewport = locator.page().viewportSize()
  if (viewport === null) throw new Error('e2e: viewport size is not pinned')
  expect(box.width, `${label}: collapsed width`).toBeGreaterThan(0)
  expect(box.height, `${label}: collapsed height`).toBeGreaterThan(0)
  expect(box.x, `${label}: off-screen left`).toBeGreaterThanOrEqual(-EDGE_TOLERANCE)
  expect(box.y, `${label}: off-screen top`).toBeGreaterThanOrEqual(-EDGE_TOLERANCE)
  expect(box.x + box.width, `${label}: off-screen right`).toBeLessThanOrEqual(viewport.width + EDGE_TOLERANCE)
  expect(box.y + box.height, `${label}: off-screen bottom`).toBeLessThanOrEqual(viewport.height + EDGE_TOLERANCE)
}
