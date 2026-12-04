// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 2.1.2 C4 (audit L-5): the history carry (`Aggregator.carryHistory` under `max` and `before`, with the read positions,
 * the fingerprints, the counted Claude ids, the open messages and the day labels) held by generated histories, not by
 * hand-picked cases alone. Each scenario is a seeded list of steps over real transcripts in a temporary directory — the
 * three providers' roots all set there — replayed against the real Aggregator and scan: replies appended (a Claude reply
 * streamed over several lines of one id), transcripts deleted, a Codex rollout archived and unarchived, a Gemini CLI
 * recording deleted and a new one written on its inode, a file or a directory made unreadable and readable again, a save
 * and a restore (also as a 2.1.1 window leaves it), roll-ups with the retention settings raised and lowered, the zone and
 * the day boundary changed, a late line for a folded hour, a Claude transcript copied into a new file (a fork), and at
 * random points a switch (the `max` rule) or *Re-read Token History* (the `before` rule), also twice in a row and over a
 * 2.1.1-shaped snapshot. Since 2.1.3 (review round 3 R1-8) also a Codex rollout forked from another (`forked_from_id`,
 * the parent's turns copied in before its own, with and without the `task_started` marker) and a Claude Code subagent's
 * transcript beside its session — not for the pinned seeds, which keep the histories they were pinned with.
 *
 * The generator knows the truth: every reply counted once, at its final figures. Per provider it keeps what the
 * transcripts hold that no scan could read yet (`out`: lines of a file that is unreadable, or written since the last
 * scan) and what a carry was allowed to lose (`lag`, below). The invariants, per provider:
 *  (a) nothing is counted twice: result ≤ truth, after every step;
 *  (b) nothing the stored table held is lost under `max` (result ≥ stored), and the re-read's own figures are never
 *      undercut under either rule (result ≥ re-read);
 *  (c) exact: after every full scan, result = truth − out − lag, where lag is 0 while no transcript of that provider was
 *      ever deleted, stays as it was over a `max` carry that met nothing new, and grows over a carry by at most what the
 *      documented limits allow (`max`: new usage sharing a cell with deleted usage; `before`: deleted usage on or after
 *      the re-read's first day);
 *  (d) a second identical carry over the result changes no total;
 *  (e) lines appended after a carry are each counted once — (c) after the following scans;
 * and a roll-up, a save and a restore change no total. 2.1.2 C5 (audit T-1) adds where the usage lies, not only how much:
 *  (b') per provider, the months wholly before the re-read's first month hold after a carry exactly what the stored table
 *       held there, under both rules (the verifier's block; a `before` that dropped them passed (a)–(e));
 *  (c') after every full scan, per provider whose lag is 0, each month holds the truth of the replies of that month;
 *  (f)  with attribution on, per provider whose lag is 0, that never lost a transcript and whose files a carry always
 *       read, each project holds exactly the truth of its transcripts, and no figure lies under no project;
 *  (g)  a session record never holds more than its transcript gave;
 *  (h)  (2.1.3, review round 3 R1-8) after every full scan and every roll-up, per provider whose lag is 0, each day holds
 *       the truth of the replies formed into it: a folded hour on the day the first roll-up whose horizon passed it
 *       gave it, under that roll-up's zone and boundary, an hour still held as an hour under the configuration of now;
 *       the days of a month already folded into a month are left aside, and where one hour is held both as an hour and
 *       in the day a roll-up folded it into (a re-read with a raised hour retention read the hour again from the files it
 *       could read, while a file it could not read kept its share in the stored day — review round 3 R1-7) the two
 *       days are compared as one.
 *
 * Excluded by design, each with the sentence of docs/counting.md that says so:
 *  - a 2.1.1-shaped snapshot after a change of zone or day boundary, and a zone change before the first roll-up after it
 *    ("days formed before, or while a 2.1.1 window saved the snapshot, are compared under the zone and boundary of the
 *    first roll-up after it, and usage near midnight of such a day can be counted twice when the zone or boundary had
 *    changed before");
 *  - a fork of a transcript with a reply older than 40 days, or a copy read after its replies passed 43 days ("A copy of
 *    a reply older than 45 days … is counted again");
 *  - under `max` (and `before` where a file cannot be read), usage the reading cannot give and usage it reads that the
 *    snapshot did not hold yet sharing one cell ("the figure is the larger of the two, not their sum"): the lag may grow
 *    by at most the new usage;
 *  - under `before`, a deleted transcript's usage on or after the re-read's first day ("a transcript deleted although its
 *    usage lies after that day loses that usage"): no bound beyond (a) and (b);
 *  - a reply's last lines read more than seven days after they were written, behind 4000 replies of other files ("a
 *    reply of the last seven days whose last line has not come yet is let go after the finished ones");
 *  - a 2.1.1 window's save followed by a fork, or before a fork's copy is read, once 4000 newer replies pushed the copied
 *    ones out of the open messages ("A 2.1.1 window passes over the table and counts a copy as before");
 *  - (2.1.2 C5, L-6) a fork of a reply still being written in a history with the 4100-reply burst ("A reply copied into a
 *    fork while it was still being written, read again more than seven days later in a re-read behind 4,000 replies of
 *    other files, keeps the copy's figures");
 *  - the tool table ("the tool calls of the hours near midnight in the last 90 days can be counted twice in the tool
 *    table — the token figures are not affected"): only the token figures are compared;
 *  - (b') and (c') after any change of zone or day boundary: the months are compared under UTC with the day from 00:00
 *    (the months a roll-up formed under another zone hold its days — "The roll-up folds hours into local days under the
 *    time zone and `tokenPace.dayBoundaryHour` of that moment, and a day it has formed keeps its date");
 *  - (f) and (g) for Claude Code after a fork: a reply's later lines grow the project and the session record of the file
 *    its first line was read in, the copy's or the original's ("A reply whose lines span two hours stays with its
 *    project"); (f) for a provider with a project folded ("the figures fold into *other projects* with their sums exact").
 *
 * A failing scenario prints its seed and its steps. TP_CARRY_SEEDS=<first>:<count> runs other seeds (a fresh batch) in
 * this file — carryScenario.part2.test.ts skips its tests then —, TP_CARRY_STEPS another number of steps.
 *
 * 2.1.3 (review round 3 R9-2): the generator lives in test/helpers/carry.ts, and the 100 seeds run as two files beside
 * each other — seeds 1–53 here, seeds 54–100 with the longer batch and the pinned seeds in carryScenario.part2.test.ts.
 */

import { strict as assert } from 'node:assert'
import { after, test } from 'node:test'
import { configureRoots } from '../src/discover'
import { faultsPossible, runSeeds } from './helpers/carry'

after(() => { configureRoots() })

const range = process.env.TP_CARRY_SEEDS
/** Without TP_CARRY_SEEDS: seeds 1–53 here, 54–100 in carryScenario.part2.test.ts (2.1.3 R9-2). */
const [FIRST, COUNT] = range && /^\d+:\d+$/.test(range) ? range.split(':').map(Number) : [1, 53]
const STEPS = Number(process.env.TP_CARRY_STEPS ?? 40)

test(`2.1.2 C4 (audit L-5): ${COUNT} generated histories (seeds ${FIRST}–${FIRST + COUNT - 1}, ${STEPS} steps each) over the three providers — the carry's invariants hold after every step`, async (t) => {
  const faults = faultsPossible()
  if (!faults) t.diagnostic('running with the right to read any file: the scenarios run without unreadable files and directories')
  const failures = await runSeeds(FIRST, COUNT, STEPS, faults, 3)
  assert.deepEqual(failures, [], failures.join('\n\n'))
})
