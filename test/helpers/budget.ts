// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Wall-clock budgets in the tests (2.1.3 review round 3 R9-6). A test that measures how long something took, or that
 * bounds itself with node:test's `timeout`, takes its figure through `budget()`: as written on a developer's machine,
 * ten times as long on a hosted CI runner (`GITHUB_ACTIONS`), where a loaded virtual machine can be that much slower.
 * A widened assertion and the test's own timeout move together, so the timeout never cancels a test before its widened
 * budget can apply. A real hang then takes longer to fail on CI, bounded by the widened timeout.
 */

/** The factor on a hosted CI runner. */
export const SLOW_RUNNER = process.env.GITHUB_ACTIONS === 'true' ? 10 : 1

/** A wall-clock budget in milliseconds, widened on a hosted CI runner. */
export function budget(ms: number): number {
  return ms * SLOW_RUNNER
}

/** node:test's options for a test bounded at `ms` — widened as `budget()` widens. */
export function timeoutOf(ms: number): { timeout: number } {
  return { timeout: budget(ms) }
}
