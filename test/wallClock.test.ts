// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 2.1.3 review round 3 R9-6: the tests' wall-clock budgets go through one helper (test/helpers/budget.ts) — widened
 * tenfold on a hosted CI runner —, and a test that holds such a budget is bounded by a timeout widened the same way, so
 * node:test never cancels it before its widened budget can apply. 2.1.1 widened six budgets by hand and left two SMTP
 * budgets at one second; three widened budgets sat in tests whose own timeout was not.
 */

import { strict as assert } from 'node:assert'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { budget, SLOW_RUNNER, timeoutOf } from './helpers/budget'

const ROOT = join(__dirname, '..')
const TEST_DIR = join(ROOT, 'test')
const files = (): Array<[string, string]> => [
  ...readdirSync(TEST_DIR).filter((f) => f.endsWith('.ts')).map((f): [string, string] => [f, readFileSync(join(TEST_DIR, f), 'utf8')]),
  ...readdirSync(join(TEST_DIR, 'helpers')).filter((f) => f.endsWith('.ts')).map((f): [string, string] => [`helpers/${f}`, readFileSync(join(TEST_DIR, 'helpers', f), 'utf8')]),
]

test('2.1.3 review round 3 R9-6: budget() and timeoutOf() widen tenfold on a hosted CI runner and not elsewhere', () => {
  assert.equal(SLOW_RUNNER, process.env.GITHUB_ACTIONS === 'true' ? 10 : 1)
  assert.equal(budget(1000), 1000 * SLOW_RUNNER)
  assert.deepEqual(timeoutOf(5000), { timeout: budget(5000) })
})

test('2.1.3 review round 3 R9-6: no test reads GITHUB_ACTIONS itself, compares a measured time with a bare number, or bounds a test that holds a budget with a bare timeout', () => {
  const measured = /(\btook|elapsed[A-Za-z]*|Date\.now\(\) - [A-Za-z0-9_.]+|\bms) <=? [0-9][0-9_]*\b/
  const found: string[] = []
  for (const [name, code] of files()) {
    if (name === 'helpers/budget.ts' || name === 'wallClock.test.ts') continue
    const lines = code.split('\n')
    lines.forEach((line, i) => {
      if (line.includes('GITHUB_ACTIONS')) found.push(`${name}:${i + 1} reads GITHUB_ACTIONS`)
      if (/\bassert/.test(line) && measured.test(line)) found.push(`${name}:${i + 1} compares a measured time with a bare number: ${line.trim()}`)
    })
    // A test (from its `test(` line to the next) that holds a budget and declares a literal timeout.
    const starts = lines.map((l, i) => (/^\s*test\(/.test(l) ? i : -1)).filter((i) => i >= 0)
    starts.forEach((at, k) => {
      const body = lines.slice(at, k + 1 < starts.length ? starts[k + 1] : lines.length).join('\n')
      if (/\bbudget\(/.test(body) && /\{ timeout: [0-9]/.test(lines[at])) found.push(`${name}:${at + 1} holds a budget under a bare timeout`)
    })
  }
  assert.deepEqual(found, [])
})
