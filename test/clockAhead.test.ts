// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 2.1.3 review round 3 R9-1: the wiring tests that copy a dated fixture (test/fixtures/gemini/gemini-dir, recorded on
 * 2026-09-30) run once more here, in a child process whose clock — and the file times it reads — stand 400 days ahead
 * (test/helpers/dateShift.cjs). One of them compared sums the activation's roll-up had folded once the fixture's hours
 * aged past the default hour retention of 45 days: the suite was red on every machine from 2026-11-14 on. A fixture-
 * copying test that depends on today's date fails here today, not on the day its records age out.
 */

import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

const AHEAD_MS = 400 * 86_400_000

function findRepoRoot(start: string): string {
  let dir = start
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'build.mjs')) && fs.existsSync(path.join(dir, 'package.json'))) return dir
    const up = path.dirname(dir)
    if (up === dir) break
    dir = up
  }
  throw new Error(`no repository root above ${start}`)
}

const REPO = findRepoRoot(__dirname)
const PRELOAD = path.join(REPO, 'test', 'helpers', 'dateShift.cjs')

/** The bundles of the tests that copy the Gemini fixture, and a pattern that names each of those tests. */
const COPYING: Array<{ bundle: string, names: RegExp[] }> = [
  { bundle: 'extension.test.js', names: [/Gemini CLI's recordings: none of their content, thoughts, tool arguments or results/] },
  { bundle: 'extension.part3.test.js', names: [/2\.0 §0a\.5: a follower restores a snapshot a 1\.15 build saved over a 2\.0 one/] },
  { bundle: 'extension.part4.test.js', names: [/2\.1 §3 A3 rules 4, 6, 7 \(§0a\.1, §0a\.2\): with the fold on \(as on win32\)/] },
]

/** A child `node` with the clock 400 days ahead, in a home of its own, never inside this runner's test context. */
function runAhead(args: string[], timeout: number): { status: number | null, out: string, home: string } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-clock-ahead-'))
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, TP_SHIFT_MS: String(AHEAD_MS) }
  delete env.NODE_TEST_CONTEXT
  const run = spawnSync(process.execPath, ['-r', PRELOAD, ...args], { cwd: REPO, env, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 })
  try {
    return { status: run.status, out: `${run.stdout ?? ''}${run.stderr ?? ''}`, home }
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
}

test('2.1.3 review round 3 R9-1: the preload moves the clock and the file times 400 days ahead', () => {
  const before = Date.now()
  const probe = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tp-clock-probe-')), 'f')
  try {
    fs.writeFileSync(probe, 'x')
    const { status, out } = runAhead(['-e', `const fs = require('fs'); console.log(JSON.stringify({ now: Date.now(), made: new Date().getTime(), mtime: fs.statSync(${JSON.stringify(probe)}).mtimeMs }))`], 30_000)
    assert.equal(status, 0, out)
    const seen = JSON.parse(out.trim().split('\n').pop()!) as { now: number, made: number, mtime: number }
    const real = fs.statSync(probe).mtimeMs
    for (const [what, at] of [['Date.now()', seen.now], ['new Date()', seen.made]] as const) {
      assert.ok(at >= before + AHEAD_MS && at <= Date.now() + AHEAD_MS, `${what} is not 400 days ahead: ${new Date(at).toISOString()}`)
    }
    assert.equal(seen.mtime, real + AHEAD_MS, 'a file time is not moved with the clock')
  } finally {
    fs.rmSync(path.dirname(probe), { recursive: true, force: true })
  }
})

for (const { bundle, names } of COPYING) {
  test(`2.1.3 review round 3 R9-1: the fixture-copying tests of ${bundle} pass with the clock 400 days ahead`, { timeout: 300_000 }, () => {
    const file = path.join(__dirname, bundle)
    assert.ok(fs.existsSync(file), `${file} is not built — node build.mjs --tests`)
    const pattern = names.map((n) => n.source).join('|')
    const { status, out } = runAhead(['--test', '--test-reporter=tap', `--test-name-pattern=${pattern}`, file], 280_000)
    const count = (what: string): number => Number(new RegExp(`^# ${what} (\\d+)$`, 'm').exec(out)?.[1] ?? NaN)
    const failed = out.split('\n').filter((l) => /^\s*not ok /.test(l))
    assert.deepEqual(failed, [], `failed 400 days ahead:\n${out.slice(-6000)}`)
    assert.equal(status, 0, out.slice(-6000))
    assert.equal(count('pass'), names.length, `not every named test ran (a name changed?):\n${out.slice(-3000)}`)
  })
}
