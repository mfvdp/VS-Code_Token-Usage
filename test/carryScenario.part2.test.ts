// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The generated histories of the history carry, part 2 (2.1.3 review round 3 R9-2; test/carryScenario.test.ts says what
 * they are and what they hold): seeds 54–100 of the suite's batch, the longer batch and the pinned seeds — a process of
 * its own beside part 1 (seeds 1–53). All three are skipped while TP_CARRY_SEEDS runs another batch in part 1.
 */

import { strict as assert } from 'node:assert'
import { after, test } from 'node:test'
import { configureRoots } from '../src/discover'
import { faultsPossible, runScenario, runSeeds } from './helpers/carry'

after(() => { configureRoots() })

const range = process.env.TP_CARRY_SEEDS
const STEPS = Number(process.env.TP_CARRY_STEPS ?? 40)
/** The second part of the suite's batch: seeds 54–100. */
const SECOND: [number, number] = [54, 47]

test(`2.1.2 C4 (audit L-5): ${SECOND[1]} generated histories (seeds ${SECOND[0]}–${SECOND[0] + SECOND[1] - 1}, ${STEPS} steps each) over the three providers — the carry's invariants hold after every step`, { skip: range !== undefined }, async (t) => {
  const faults = faultsPossible()
  if (!faults) t.diagnostic('running with the right to read any file: the scenarios run without unreadable files and directories')
  const failures = await runSeeds(SECOND[0], SECOND[1], STEPS, faults, 3)
  assert.deepEqual(failures, [], failures.join('\n\n'))
})

/**
 * 2.1.2 C5: longer histories — the seeds that failed at 120 steps, pinned (each named with the finding it found). Skipped
 * while TP_CARRY_SEEDS runs another batch.
 * 2.1.3 FP2 (verify V-7): a pinned seed keeps the history it was pinned with — `more` says which generator made it: false
 * for the seeds found by 2.1.2's batches (without the steps 2.1.3 added), true for those found by a 2.1.3 batch, which
 * runs every seed with them (`runSeeds`). A seed of a 2.1.3 batch run without them is another history, one that did not
 * fail.
 */
const PINNED_LONG: Array<[number, number, string, boolean]> = [
  [600019, 120, 'audit B-1: days folded before the record of day labels, a raised hourRetentionDays, then a change of zone', false],
  [600098, 120, 'audit B-2: a reply both sides hold open, the re-read at a fork\'s older figures', false],
  [1001895, 40, 'F-6: an unfinished reply aged out of the seven days, its last line behind a burst', false],
  [2000644, 40, 'L-6: a fork of a reply still being written and the burst — excluded, the documented limit', false],
  [9458, 80, 'review B-2: a day formed before a 2.1.1 window\'s save, read back as hours, folded under a later zone — excluded, the documented limit', true],
  [7000053, 120, 'verify V-1: a carry under another zone kept an unreadable transcript\'s hour as the day it falls on, a later carry counted it twice', true],
]

/** 2.1.2 C5 (audit T-1): a short batch of longer histories in the suite — fresh seeds, 120 steps each (about 9 s). */
const LONG_BATCH: [number, number, number] = [610001, 6, 120]

test(`2.1.2 C5 (audit T-1): ${LONG_BATCH[1]} longer generated histories (seeds ${LONG_BATCH[0]}–${LONG_BATCH[0] + LONG_BATCH[1] - 1}, ${LONG_BATCH[2]} steps each) — the carry's invariants hold after every step`, { skip: range !== undefined }, async () => {
  const failures = await runSeeds(LONG_BATCH[0], LONG_BATCH[1], LONG_BATCH[2], faultsPossible())
  assert.deepEqual(failures, [], failures.join('\n\n'))
})

/** Histories of a model priced by prompt length (`byLength`): seeds, steps. TP_CARRY_LENGTH=<first>:<count> runs others. */
const lengthRange = process.env.TP_CARRY_LENGTH
const LENGTH_BATCH: [number, number] = lengthRange && /^\d+:\d+$/.test(lengthRange) ? lengthRange.split(':').map(Number) as [number, number] : [710001, 25]

test(`Claude Haiku 5.5: ${LENGTH_BATCH[1]} generated histories (seeds ${LENGTH_BATCH[0]}–${LENGTH_BATCH[0] + LENGTH_BATCH[1] - 1}, ${STEPS} steps each) of replies filed by prompt length, over snapshots stored without it — the carry counts nothing twice, loses nothing and files what it reads`, { skip: range !== undefined }, async () => {
  const failures = await runSeeds(LENGTH_BATCH[0], LENGTH_BATCH[1], STEPS, faultsPossible(), 3, true)
  assert.deepEqual(failures, [], failures.join('\n\n'))
})

for (const [seed, steps, what, more] of PINNED_LONG) {
  test(`2.1.2 C5: the generated history of seed ${seed} at ${steps} steps${more ? ' with the steps of 2.1.3' : ''} (${what}) — the carry's invariants hold after every step`, { skip: range !== undefined }, async () => {
    await runScenario(seed, { faults: faultsPossible(), more }, steps)
  })
}
