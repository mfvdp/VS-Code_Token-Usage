// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { budget } from './helpers/budget'
import { Aggregator, SESSION_CAP } from '../src/agg'
import { OTHER_PROJECTS, PROJECT_CAP, projectKeyOf } from '../src/project'
import { addDays, dayOf, dayOfHour, daysBetween, hourIndex, TimeConfig } from '../src/time'
import { Bucket } from '../src/types'
import { claudeLine, ctxFor } from './fixtures/helpers'

const utc: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
const berlin: TimeConfig = { ...utc, zone: 'Europe/Berlin' }
const CTX = ctxFor()
const DAY = 86_400_000
/** 2026-09-03 12:00 UTC. */
const NOW = Date.UTC(2026, 8, 3, 12, 0)

const COUNTERS: Array<keyof Bucket> = [
  'input', 'cacheWrite', 'cacheWrite1h', 'cacheRead', 'output', 'reasoning', 'requests', 'outputFinal', 'webSearch', 'webFetch',
]

function totals(buckets: Bucket[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const k of COUNTERS) out[k] = buckets.reduce((s, b) => s + (b[k] as number), 0)
  return out
}

let seq = 0
function add(agg: Aggregator, ts: number, model = 'claude-opus-4-6', output = 10): string {
  const id = `msg_${++seq}`
  agg.addClaudeLine(claudeLine({
    id, ts, model,
    usage: { input: 100, cacheWrite: 40, cacheWrite1h: 15, cacheRead: 900, output, thinking: 3, webSearch: 1 },
    final: true,
  }), CTX)
  return id
}

test('rollup folds old hours into days and old days into months, sums preserved, idempotent', () => {
  const agg = new Aggregator()
  add(agg, NOW - 3_600_000)               // recent → stays an hour bucket
  add(agg, NOW - 50 * DAY)                // → day bucket
  add(agg, NOW - 50 * DAY + 3_600_000)    // same day, other hour → same day bucket
  add(agg, NOW - 60 * DAY, 'claude-sonnet-4-6')
  add(agg, NOW - 500 * DAY)               // → month bucket
  const before = totals(agg.all())
  assert.equal(agg.all().length, 5)

  const r = agg.rollup(NOW, 45, 400, utc)
  assert.deepEqual(r, { hoursMerged: 4, daysMerged: 1 })
  const after = agg.all()
  assert.deepEqual(totals(after), before)
  assert.deepEqual(after.map((b) => b.res).sort(), ['d', 'd', 'h', 'm'])
  const st = agg.stats()
  assert.equal(st.hourBuckets, 1)
  assert.equal(st.dayBuckets, 2)
  assert.equal(st.monthBuckets, 1)

  const day = after.find((b) => b.res === 'd' && b.model === 'claude-opus-4-6')!
  assert.equal(day.hour, null)
  assert.equal(day.day, dayOf(NOW - 50 * DAY, utc))
  assert.equal(day.requests, 2)
  const month = after.find((b) => b.res === 'm')!
  assert.equal(month.day, dayOf(NOW - 500 * DAY, utc).slice(0, 7))
  assert.equal(st.oldestDay, `${month.day}-01`)

  // A second run changes nothing.
  assert.deepEqual(agg.rollup(NOW, 45, 400, utc), { hoursMerged: 0, daysMerged: 0 })
  assert.deepEqual(totals(agg.all()), before)
  const snap = agg.toSnapshot()
  assert.deepEqual(snap.rollup, { lastRun: NOW, hourRetentionDays: 45, retentionDays: 400 })
  // Restored state carries the horizon along.
  const back = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(snap)))
  assert.deepEqual(back.rollup(NOW, 45, 400, utc), { hoursMerged: 0, daysMerged: 0 })
})

test('rollup with a zone: the day bucket is named by the configured calendar', () => {
  const agg = new Aggregator()
  const ts = Date.UTC(2026, 0, 1, 23, 30) // 2026-01-02 00:30 in Berlin
  add(agg, ts)
  agg.rollup(NOW, 45, 400, berlin)
  const b = agg.all()[0]
  assert.equal(b.res, 'd')
  assert.equal(b.day, '2026-01-02')
  // Once folded, the day string is final — a UTC query still finds it on the Berlin day.
  assert.equal(agg.sum('2026-01-02', '2026-01-02', utc).input, 100)
  assert.equal(agg.sum('2026-01-01', '2026-01-01', utc).input, 0)
})

test('a late Claude line for a message whose hour was rolled up lands in the day bucket', () => {
  const agg = new Aggregator()
  const ts = NOW - 50 * DAY
  const id = add(agg, ts)
  add(agg, NOW - 1000)
  assert.deepEqual(agg.rollup(NOW, 45, 400, utc), { hoursMerged: 1, daysMerged: 0 })
  const dayKey = dayOfHour(hourIndex(ts), utc)

  const late = claudeLine({
    id, ts: ts + 2000,
    usage: { input: 100, cacheWrite: 40, cacheWrite1h: 15, cacheRead: 900, output: 25, thinking: 3, webSearch: 1 },
    final: true,
  })
  assert.equal(agg.addClaudeLine(late, CTX), true)
  const all = agg.all()
  assert.equal(all.length, 2, 'no hour bucket was resurrected')
  const d = all.find((b) => b.res === 'd')!
  assert.equal(d.day, dayKey)
  assert.equal(d.output, 25)
  assert.equal(d.requests, 1)
  assert.equal(all.find((b) => b.res === 'h')!.output, 10)
  // And a further roll-up has nothing new to fold.
  assert.deepEqual(agg.rollup(NOW, 45, 400, utc), { hoursMerged: 0, daysMerged: 0 })
})

test('2.1.3 F5 (review R1-6): after a raised hourRetentionDays, a late line for an hour already folded joins the day formed for it — never an hour bucket beside it under the zone of now', () => {
  const tokyo: TimeConfig = { ...utc, zone: 'Asia/Tokyo' }
  const agg = new Aggregator()
  // 20:30 UTC, 60 days ago: the next day in Tokyo.
  const ts = NOW - 60 * DAY + 8.5 * 3_600_000
  const id = add(agg, ts)
  add(agg, NOW - 1000)
  agg.rollup(NOW, 45, 400, tokyo)
  const tokyoDay = dayOfHour(hourIndex(ts), tokyo)
  assert.notEqual(tokyoDay, dayOfHour(hourIndex(ts), utc))
  // The horizon moves back to 90 days, the zone to UTC: the hour 60 days ago lies above the setting's horizon, but it was
  // folded into Tokyo's day.
  agg.rollup(NOW + 60_000, 90, 400, utc)
  const late = claudeLine({
    id, ts: ts + 2000,
    usage: { input: 100, cacheWrite: 40, cacheWrite1h: 15, cacheRead: 900, output: 25, thinking: 3, webSearch: 1 },
    final: true,
  })
  assert.equal(agg.addClaudeLine(late, CTX), true)
  const old = agg.all().filter((b) => b.res !== 'h' || b.hour! < hourIndex(NOW - DAY))
  assert.deepEqual(old.map((b) => [b.res, b.day, b.output, b.requests]), [['d', tokyoDay, 25, 1]], 'an hour bucket beside the formed day')
})

test('a late line for a message beyond the day horizon lands in the month bucket', () => {
  const agg = new Aggregator()
  const ts = NOW - 10 * DAY
  const id = add(agg, ts)
  assert.deepEqual(agg.rollup(NOW, 1, 2, utc), { hoursMerged: 1, daysMerged: 1 })
  assert.equal(agg.all()[0].res, 'm')
  agg.addClaudeLine(claudeLine({
    id, ts: ts + 500,
    usage: { input: 100, cacheWrite: 40, cacheWrite1h: 15, cacheRead: 900, output: 70, thinking: 3, webSearch: 1 },
  }), CTX)
  const all = agg.all()
  assert.equal(all.length, 1)
  assert.equal(all[0].res, 'm')
  assert.equal(all[0].output, 70)
  assert.equal(all[0].day, dayOf(ts, utc).slice(0, 7))
})

test('a snapshot restored in a worker keeps addressing late lines the same way', () => {
  const agg = new Aggregator()
  const ts = NOW - 50 * DAY
  const id = add(agg, ts)
  agg.rollup(NOW, 45, 400, berlin)
  const worker = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(agg.toSnapshot())))
  worker.timeConfig = berlin
  worker.addClaudeLine(claudeLine({ id, ts: ts + 500, usage: { input: 100, cacheWrite: 40, cacheWrite1h: 15, cacheRead: 900, output: 99, thinking: 3, webSearch: 1 } }), CTX)
  assert.equal(worker.all().length, 1)
  assert.equal(worker.all()[0].res, 'd')
  assert.equal(worker.all()[0].output, 99)
})

test('sum maps hour buckets to days in the configured zone and honours dayBoundaryHour', () => {
  const agg = new Aggregator()
  add(agg, Date.UTC(2026, 0, 1, 23, 30))
  assert.equal(agg.sum('2026-01-01', '2026-01-01', utc).input, 100)
  assert.equal(agg.sum('2026-01-02', '2026-01-02', utc).input, 0)
  assert.equal(agg.sum('2026-01-01', '2026-01-01', berlin).input, 0)
  assert.equal(agg.sum('2026-01-02', '2026-01-02', berlin).input, 100)

  const night = new Aggregator()
  add(night, Date.UTC(2026, 2, 10, 2, 0))
  assert.equal(night.sum('2026-03-10', '2026-03-10', utc).input, 100)
  assert.equal(night.sum('2026-03-09', '2026-03-09', { ...utc, dayBoundaryHour: 6 }).input, 100)
  assert.equal(night.sum('2026-03-10', '2026-03-10', { ...utc, dayBoundaryHour: 6 }).input, 0)

  // Every counter is summed, and the returned bucket names the filtered source.
  const s = agg.sum('2026-01-01', '2026-01-01', utc, { source: 'claude' })
  assert.equal(s.source, 'claude')
  assert.equal(s.cacheWrite1h, 15)
  assert.equal(s.reasoning, 3)
  assert.equal(s.webSearch, 1)
  assert.equal(s.outputFinal, 1)
  assert.equal(agg.sum('2026-01-01', '2026-01-01', utc, { source: 'codex' }).input, 0)
})

test('month buckets count only when the whole month lies inside the range', () => {
  const agg = new Aggregator()
  const inApril = Date.UTC(2025, 3, 15, 10, 0)
  add(agg, inApril)
  agg.rollup(NOW, 1, 2, utc)
  assert.equal(agg.all()[0].res, 'm')
  assert.equal(agg.all()[0].day, '2025-04')
  assert.equal(agg.sum('2025-04-01', '2025-04-30', utc).input, 100)
  assert.equal(agg.sum('2025-03-01', '2025-05-31', utc).input, 100)
  assert.equal(agg.sum('2025-04-02', '2025-04-30', utc).input, 0)
  assert.equal(agg.sum('2025-04-01', '2025-04-29', utc).input, 0)
  // In a series the month shows on its first day, nowhere else.
  const days = daysBetween('2025-03-31', '2025-05-01')
  const s = agg.series(days, utc)
  assert.equal(s[days.indexOf('2025-04-01')], 100 + 40 + 10)
  assert.equal(s.reduce((a, b) => a + b, 0), 150)
  assert.equal(agg.series(daysBetween('2025-04-02', '2025-04-30'), utc).reduce((a, b) => a + b, 0), 0)
})

test('series: metrics, zone placement and cost', () => {
  const agg = new Aggregator()
  const ts = Date.UTC(2026, 0, 1, 23, 30)
  add(agg, ts, 'claude-opus-4-6', 10)
  add(agg, ts + DAY, 'claude-opus-4-6', 30)
  const days = daysBetween('2026-01-01', '2026-01-03')
  assert.deepEqual(agg.series(days, utc), [150, 170, 0])
  assert.deepEqual(agg.series(days, berlin), [0, 150, 170])
  assert.deepEqual(agg.series(days, utc, undefined, 'output'), [10, 30, 0])
  assert.deepEqual(agg.series(days, utc, undefined, 'cacheRead'), [900, 900, 0])
  assert.deepEqual(agg.series(days, utc, undefined, 'requests'), [1, 1, 0])
  assert.deepEqual(agg.series(days, utc, undefined, 'reasoning'), [3, 3, 0])
  const cost = agg.series(days, utc, undefined, 'cost', {})
  assert.ok(cost[0] > 0 && cost[1] > cost[0] && cost[2] === 0)
  // Without a price the cost series stays at zero rather than guessing.
  const unknown = new Aggregator()
  add(unknown, ts, 'claude-zeta-9')
  assert.deepEqual(unknown.series(days, utc, undefined, 'cost', {}), [0, 0, 0])
  assert.deepEqual(agg.series([], utc), [])
})

test('sumHours: hour-rounded interval, only hour buckets, incomplete below the horizon', () => {
  const agg = new Aggregator()
  const h0 = Date.UTC(2026, 8, 1, 10, 0)
  add(agg, h0 + 600_000)          // 10:10
  add(agg, h0 + 3_600_000 + 60_000) // 11:01
  add(agg, h0 + 2 * 3_600_000)      // 12:00
  const a = agg.sumHours(h0, h0 + 2 * 3_600_000)
  assert.equal(a.bucket.requests, 2)
  assert.equal(a.complete, true)
  // Rounded outward: a start at 10:30 still takes the whole 10:00 hour.
  assert.equal(agg.sumHours(h0 + 1_800_000, h0 + 2 * 3_600_000).bucket.requests, 2)
  assert.equal(agg.sumHours(h0, h0 + 2 * 3_600_000 + 1).bucket.requests, 3)
  assert.equal(agg.sumHours(h0, h0).bucket.requests, 0)
  assert.equal(agg.sumHours(h0, h0, { source: 'codex' }).complete, true)

  const old = new Aggregator()
  add(old, NOW - 50 * DAY)
  add(old, NOW - 1000)
  old.rollup(NOW, 45, 400, utc)
  const r = old.sumHours(NOW - 51 * DAY, NOW)
  assert.equal(r.bucket.requests, 1, 'the folded hour is not counted')
  assert.equal(r.complete, false)
  assert.equal(old.sumHours(NOW - 40 * DAY, NOW).complete, true)
})

// 2.1.3 FP (review R-2): after tokenPace.hourRetentionDays is raised, the hours between the last fold and the new horizon
// are days, which sumHours does not read — a span starting among them is a lower bound (the ≈ mark), not complete.
test('2.1.3 FP (review R-2): sumHours and sumHoursMany call a span incomplete when it starts among hours already folded, after a raised hourRetentionDays', () => {
  const now = Date.UTC(2026, 11, 4, 12)
  const a = new Aggregator()
  a.timeConfig = utc
  for (let d = 10; d >= 0; d--) {
    a.addClaudeLine(claudeLine({ id: `msg_rfp2_${d}`, ts: now - d * DAY, cwd: null, sessionId: null, final: true, usage: { input: 100, output: 1 } }), CTX)
  }
  // hourRetentionDays 1: every hour older than a day folds into its day; then raised to 45.
  a.rollup(now, 1, 400, utc)
  a.rollup(now + 1000, 45, 400, utc)
  const r = a.sumHours(now - 7 * DAY, now + 1)
  assert.equal(r.bucket.input, 200, 'the hours of the span still held as hours')
  assert.equal(r.complete, false, 'six of the eight replies of the span lie in day buckets')
  assert.deepEqual(a.sumHoursMany([{ fromMs: now - 7 * DAY, toMs: now + 1 }]), [r])
  // A span from the last fold on is complete.
  const fold = a.sumHours(now - 24 * 3_600_000, now + 1)
  assert.equal(fold.complete, true)
  assert.equal(a.sumHoursMany([{ fromMs: now - 24 * 3_600_000, toMs: now + 1 }])[0].complete, true)
})

test('cost uses the bucket day in the configured zone and the first day of a month', () => {
  const agg = new Aggregator()
  add(agg, Date.UTC(2026, 0, 1, 23, 30))
  assert.ok(agg.cost('2026-01-02', '2026-01-02', berlin, {}).usd > 0)
  assert.equal(agg.cost('2026-01-02', '2026-01-02', utc, {}).usd, 0)
  agg.rollup(NOW, 1, 2, utc)
  assert.equal(agg.all()[0].res, 'm')
  const c = agg.cost('2026-01-01', '2026-01-31', utc, {})
  assert.ok(c.usd > 0)
  assert.deepEqual(c.unpricedModels, [])
  assert.equal(addDays('2026-01-31', 1), '2026-02-01')
})

// ---------------------------------------------------------------------------
// 1.14 P4 (§3 A2 rule 3, §3 A3): the project key through the roll-up, the cap, the idle fold and the session records.
// ---------------------------------------------------------------------------

const P_SALT = 'salt-1'
const P_ROOT = '/virtual/claude/projects'
const projectCtx = (slug: string, file = 'sess.jsonl') => ctxFor({ attribution: 'project', projectSalt: P_SALT, file: `${P_ROOT}/${slug}/${file}` })

function addTo(agg: Aggregator, slug: string, ts: number, input = 10, file?: string): void {
  agg.addClaudeLine(claudeLine({ id: `msg_${++seq}`, ts, cwd: null, sessionId: null, usage: { input, output: 1 }, final: true }), projectCtx(slug, file))
}

test('1.14 §3 A2 rule 3: an hour of project p folds into p\'s day, p\'s day into p\'s month — two projects stay two', () => {
  const agg = new Aggregator()
  const old = NOW - 500 * DAY
  const mid = NOW - 60 * DAY
  for (const slug of ['-home-u-a', '-home-u-b']) {
    addTo(agg, slug, old, 7)
    addTo(agg, slug, mid, 5)
    // A recent line keeps the project from the idle fold.
    addTo(agg, slug, NOW - DAY, 1)
  }
  const before = totals(agg.all())
  agg.rollup(NOW, 45, 400, utc)
  const a = projectKeyOf(P_SALT, '-home-u-a')
  const b = projectKeyOf(P_SALT, '-home-u-b')
  const byRes = (res: string, key: string) => agg.all().filter((x) => x.res === res && x.project === key)
  for (const key of [a, b]) {
    assert.equal(byRes('m', key).length, 1, 'the month of the old line')
    assert.equal(byRes('m', key)[0].input, 7)
    assert.equal(byRes('d', key).length, 1, 'the day of the line 60 days back')
    assert.equal(byRes('d', key)[0].input, 5)
    assert.equal(byRes('h', key).length, 1)
  }
  assert.deepEqual(totals(agg.all()), before)
  assert.equal(agg.all().every((x) => x.project === a || x.project === b), true)
  // A late line of an old message follows it into its project's month.
  assert.equal(agg.all().length, 6)
})

test('1.14 §3 A3 rule 1: 250 projects (PROJECT_CAP + 50, one line each) → 200 kept, the 50 least recent in other projects, totals exact', () => {
  const agg = new Aggregator()
  const slugs = Array.from({ length: PROJECT_CAP + 50 }, (_, i) => `-home-u-gen-${String(i).padStart(3, '0')}`)
  // Project i's line is i minutes after the first: the first 50 are the least recently active.
  slugs.forEach((slug, i) => addTo(agg, slug, NOW - 2 * DAY + i * 60_000, i + 1))
  const before = totals(agg.all())
  const started = Date.now()
  agg.rollup(NOW, 45, 400, utc)
  const ms = Date.now() - started
  const labels = agg.projects()
  const own = Object.keys(labels).filter((k) => k !== OTHER_PROJECTS)
  assert.equal(own.length, PROJECT_CAP)
  assert.deepEqual(own.sort(), slugs.slice(50).map((s) => projectKeyOf(P_SALT, s)).sort())
  assert.equal(labels[OTHER_PROJECTS].folded, 50)
  assert.equal(labels[OTHER_PROJECTS].lastTs, NOW - 2 * DAY + 49 * 60_000)
  const other = agg.all().filter((b) => b.project === OTHER_PROJECTS)
  assert.equal(other.reduce((s, b) => s + b.input, 0), (50 * 51) / 2)
  assert.deepEqual(totals(agg.all()), before)
  // The session records of the folded projects (one transcript each) take the key of other projects.
  assert.equal(agg.sessions().filter((s) => s.project === OTHER_PROJECTS).length, 50)
  // Running it again folds nothing more.
  assert.equal(agg.foldProjects(NOW, 400), 0)
  assert.ok(ms < budget(2000), `the fold of 250 projects took ${ms} ms`)
})

test('1.14 §3 A3 rules 1, 3: the folded projects\' session records take the key of other projects; a record that goes on takes its key back', () => {
  const agg = new Aggregator()
  for (let i = 0; i < PROJECT_CAP + 1; i++) addTo(agg, `-home-u-p${i}`, NOW - DAY + i * 1000, 1, `s${i}.jsonl`)
  agg.rollup(NOW, 45, 400, utc)
  const rec = agg.sessions().find((s) => s.sessionId === 's0')
  assert.equal(rec?.project, OTHER_PROJECTS)
  assert.equal(agg.sessions().filter((s) => s.project === OTHER_PROJECTS).length, 1)
  addTo(agg, '-home-u-p0', NOW, 1, 's0.jsonl')
  assert.equal(agg.sessions().find((s) => s.sessionId === 's0')?.project, projectKeyOf(P_SALT, '-home-u-p0'))
})

test('1.14 §3 A3 rule 2: a project idle 401 days folds into other projects, one idle 399 days stays — its months keep their totals', () => {
  const agg = new Aggregator()
  addTo(agg, '-home-u-idle', NOW - 401 * DAY, 11)
  addTo(agg, '-home-u-kept', NOW - 399 * DAY, 13)
  const before = totals(agg.all())
  agg.rollup(NOW, 45, 400, utc)
  const idle = projectKeyOf(P_SALT, '-home-u-idle')
  const kept = projectKeyOf(P_SALT, '-home-u-kept')
  const labels = agg.projects()
  assert.equal(idle in labels, false)
  assert.equal(kept in labels, true)
  assert.equal(labels[OTHER_PROJECTS].folded, 1)
  assert.equal(agg.all().filter((b) => b.project === OTHER_PROJECTS).reduce((s, b) => s + b.input, 0), 11)
  assert.equal(agg.all().filter((b) => b.project === kept).reduce((s, b) => s + b.input, 0), 13)
  assert.equal(agg.all().some((b) => b.project === idle), false)
  assert.deepEqual(totals(agg.all()), before)
})

test('1.14 §3 A3 rule 3: session records older than hourRetentionDays go at the roll-up; 2100 records (SESSION_CAP + 100) → the 2000 newest', () => {
  const agg = new Aggregator()
  addTo(agg, '-home-u-a', NOW - 44 * DAY, 1, 'young.jsonl')
  addTo(agg, '-home-u-a', NOW - 46 * DAY, 1, 'old.jsonl')
  agg.rollup(NOW, 45, 400, utc)
  assert.deepEqual(agg.sessions().map((s) => s.sessionId), ['young'])

  const many = new Aggregator()
  for (let i = 0; i < SESSION_CAP + 100; i++) addTo(many, '-home-u-b', NOW - DAY + i * 1000, 1, `r${i}.jsonl`)
  assert.equal(many.sessions().length, SESSION_CAP + 100)
  many.rollup(NOW, 45, 400, utc)
  assert.equal(many.sessions().length, SESSION_CAP)
  const ids = new Set(many.sessions().map((s) => s.sessionId))
  assert.equal(ids.has('r99'), false)
  assert.equal(ids.has('r100'), true)
  assert.equal(ids.has(`r${SESSION_CAP + 99}`), true)
  assert.equal(SESSION_CAP, 2000)
})

// ---------------------------------------------------------------------------
// 2.1.2 C1 (audit A3-2): the stored history carried over a re-read of every transcript.
// ---------------------------------------------------------------------------

/**
 * One line into each of the given aggregators — the same message id, so a line that is in the stored snapshot and in the
 * re-read is the same reply. `keep` false stands for a transcript Claude Code deleted before the re-read: the line is in
 * the stored snapshot only.
 */
function both(stored: Aggregator, reread: Aggregator | null, ts: number, o: { input?: number; slug?: string; file?: string; tool?: string; storedProjects?: boolean } = {}): void {
  const id = `msg_c1_${++seq}`
  const slug = o.slug ?? '-home-u-a'
  const line = claudeLine({
    id, ts, cwd: null, sessionId: null, final: true,
    usage: { input: o.input ?? 10, cacheWrite: 4, cacheWrite1h: 2, cacheRead: 30, output: 3, thinking: 1 },
    ...(o.tool ? { tools: [{ name: o.tool }] } : {}),
  })
  stored.addClaudeLine(line, o.storedProjects ? projectCtx(slug, o.file) : CTX)
  if (reread) reread.addClaudeLine(line, projectCtx(slug, o.file))
}

const snapOf = (agg: Aggregator) => JSON.parse(JSON.stringify(agg.toSnapshot()))
const rereadUnder = (attribution: 'project' | 'session' | 'none' = 'project'): Aggregator => {
  const a = Aggregator.fromSnapshot(undefined, attribution)
  a.timeConfig = utc
  return a
}

test('2.1.2 C1 (audit A3-2): none → project — the stored months, days and hours the transcripts no longer hold are carried under no project, the re-read keeps its projects, nothing is counted twice, and the roll-up keeps the sums', () => {
  const stored = new Aggregator()
  stored.timeConfig = utc
  // Older than Claude Code's 30 days: in the snapshot only.
  both(stored, null, NOW - 500 * DAY, { input: 7, tool: 'Read' })
  both(stored, null, NOW - 60 * DAY, { input: 11, tool: 'Read' })
  both(stored, null, NOW - 40 * DAY, { input: 13 })
  // Still on disk: in both.
  const reread = rereadUnder('project')
  both(stored, reread, NOW - 20 * DAY, { input: 17, tool: 'Read' })
  both(stored, reread, NOW - 2 * 3_600_000, { input: 19 })
  stored.rollup(NOW, 45, 400, utc)
  const before = totals(stored.all())
  const snapshot = snapOf(stored)
  // New after the snapshot was written: in the re-read only.
  both(new Aggregator(), reread, NOW - 3_600_000, { input: 23, slug: '-home-u-b' })
  const newOnly = totals(reread.all().filter((b) => b.project === projectKeyOf(P_SALT, '-home-u-b')))
  const r = reread.carryHistory(Aggregator.carryFrom(snapshot))
  assert.ok(r.buckets >= 3, JSON.stringify(r))
  const after = totals(reread.all())
  // What the snapshot held, and the new reply once.
  for (const k of COUNTERS) assert.equal(after[k], before[k] + newOnly[k], k)
  // The carried part sits under the unattributed key, the re-read's under its projects.
  const none = reread.all().filter((b) => b.project === '')
  assert.equal(none.reduce((s, b) => s + b.input, 0), 7 + 11 + 13)
  // 40 days back is still an hour of the snapshot (hourRetentionDays 45), 60 days a day, 500 days a month.
  assert.deepEqual(none.map((b) => b.res).sort(), ['d', 'h', 'm'])
  assert.equal(reread.all().filter((b) => b.project === projectKeyOf(P_SALT, '-home-u-a')).reduce((s, b) => s + b.input, 0), 17 + 19)
  assert.ok('' in reread.projects(), 'the label of the unattributed key')
  // The tool rows of the deleted transcripts come back (the one 500 days back went at the stored roll-up: the tool table
  // keeps 90 days); the first ingest is the stored one.
  assert.equal(reread.tools().rows.filter((t) => t.name === 'Read').reduce((s, t) => s + t.calls, 0), 2)
  assert.equal(reread.firstIngest, stored.firstIngest)
  // The roll-up keeps the sums.
  reread.rollup(NOW, 45, 400, utc)
  assert.deepEqual(totals(reread.all()), after)
})

test('2.1.2 C1 (audit A3-2): repeated — none → project → none → project with usage in between and a transcript deleted each time: nothing accumulates, nothing shrinks', () => {
  const stored = new Aggregator()
  stored.timeConfig = utc
  both(stored, null, NOW - 90 * DAY, { input: 5 })
  const disk: Array<{ ts: number; input: number }> = [{ ts: NOW - 10 * DAY, input: 6 }, { ts: NOW - 5 * DAY, input: 8 }]
  for (const l of disk) both(stored, null, l.ts, { input: l.input })
  stored.rollup(NOW, 45, 400, utc)
  let snapshot = snapOf(stored)
  let expected = totals(stored.all())
  const lines: Array<{ ts: number; input: number; id: string }> = []
  // The transcripts on disk as lines with their ids, so a re-read reads the same replies.
  const rereadOf = (): Aggregator => {
    const a = rereadUnder('project')
    for (const l of lines) a.addClaudeLine(claudeLine({ id: l.id, ts: l.ts, cwd: null, sessionId: null, final: true, usage: { input: l.input, cacheWrite: 4, cacheWrite1h: 2, cacheRead: 30, output: 3, thinking: 1 } }), projectCtx('-home-u-a'))
    return a
  }
  // The lines of `disk` were written with ids msg_c1_<n>: read them again under the same ids.
  lines.push({ ts: disk[0].ts, input: 6, id: `msg_c1_${seq - 1}` }, { ts: disk[1].ts, input: 8, id: `msg_c1_${seq}` })
  for (let round = 0; round < 3; round++) {
    const reread = rereadOf()
    reread.carryHistory(Aggregator.carryFrom(snapshot))
    reread.rollup(NOW, 45, 400, utc)
    assert.deepEqual(totals(reread.all()), expected, `round ${round}: on`)
    // Switched off: the projects fold back, sums exact.
    reread.clearSessions()
    assert.deepEqual(totals(reread.all()), expected, `round ${round}: off`)
    // Usage arrives (written to disk and counted), and the oldest transcript still on disk is deleted.
    const id = `msg_c1_new_${round}`
    const ts = NOW - 3_600_000 * (round + 1)
    reread.addClaudeLine(claudeLine({ id, ts, cwd: null, sessionId: null, final: true, usage: { input: 2, cacheWrite: 4, cacheWrite1h: 2, cacheRead: 30, output: 3, thinking: 1 } }), CTX)
    lines.push({ ts, input: 2, id })
    lines.shift()
    snapshot = snapOf(reread)
    expected = totals(reread.all())
  }
})

test('2.1.2 C1 (audit A3-2): a names switch (stored under project) keeps a deleted transcript\'s project key on its remainder, with its label and its session record; a transcript still on disk is the re-read\'s alone', () => {
  const stored = rereadUnder('project')
  both(stored, null, NOW - 40 * DAY, { slug: '-home-u-gone', file: 'gone.jsonl', input: 31, storedProjects: true })
  const reread = rereadUnder('project')
  both(stored, reread, NOW - 2 * DAY, { slug: '-home-u-kept', file: 'kept.jsonl', input: 37, storedProjects: true })
  const gone = projectKeyOf(P_SALT, '-home-u-gone')
  const kept = projectKeyOf(P_SALT, '-home-u-kept')
  const snapshot = snapOf(stored)
  assert.equal(snapshot.attribution, 'project')
  const r = reread.carryHistory(Aggregator.carryFrom(snapshot))
  assert.equal(r.sessions, 1)
  assert.equal(reread.all().filter((b) => b.project === gone).reduce((s, b) => s + b.input, 0), 31)
  assert.equal(reread.all().filter((b) => b.project === kept).reduce((s, b) => s + b.input, 0), 37)
  assert.equal(reread.all().some((b) => b.project === ''), false)
  assert.deepEqual(totals(reread.all()), totals(stored.all()))
  assert.equal(reread.projects()[gone].lastTs, stored.projects()[gone].lastTs)
  assert.deepEqual(reread.sessions().map((s) => s.sessionId).sort(), ['gone', 'kept'])
})

test('2.1.2 C1 (audit A3-2): one form for both sides — a re-read rolled up later than the stored snapshot, and one never rolled up, against a snapshot whose hours lie on both sides of its horizon: no remainder where the transcripts are all there; a cell of new and deleted usage gives max(stored, re-read), its subsets never above their whole', () => {
  for (const rereadRollsUp of [false, true]) {
    const stored = new Aggregator()
    stored.timeConfig = utc
    const reread = rereadUnder('project')
    for (const back of [500, 120, 46, 44, 30, 1]) both(stored, reread, NOW - back * DAY, { input: back })
    // The stored snapshot was rolled up ten days ago, the re-read now.
    stored.rollup(NOW - 10 * DAY, 45, 400, utc)
    if (rereadRollsUp) reread.rollup(NOW, 45, 400, utc)
    const r = reread.carryHistory(Aggregator.carryFrom(snapOf(stored)))
    assert.equal(r.buckets, 0, `rolled up: ${rereadRollsUp}`)
    assert.deepEqual(totals(reread.all()), totals(stored.all()))
  }
  // One hour: the stored snapshot holds a reply of a transcript since deleted; the re-read holds a new reply of the same
  // hour, with other proportions. Every counter is the larger of the two; the cache write of one hour stays within it.
  const stored = new Aggregator()
  stored.timeConfig = utc
  const H = NOW - 3 * 3_600_000
  stored.addClaudeLine(claudeLine({ id: 'msg_c1_gone', ts: H, final: true, usage: { input: 50, cacheWrite: 10, cacheWrite1h: 10, output: 5 } }), CTX)
  const reread = rereadUnder('project')
  reread.addClaudeLine(claudeLine({ id: 'msg_c1_new', ts: H + 60_000, cwd: null, sessionId: null, final: true, usage: { input: 20, cacheWrite: 30, cacheWrite1h: 0, output: 9 } }), projectCtx('-home-u-a'))
  reread.carryHistory(Aggregator.carryFrom(snapOf(stored)))
  const t = totals(reread.all())
  assert.equal(t.input, 50)
  assert.equal(t.cacheWrite, 30)
  assert.equal(t.output, 9)
  assert.equal(t.requests, 1)
  for (const b of reread.all()) {
    assert.ok(b.cacheWrite1h <= b.cacheWrite && b.outputFinal <= b.requests && b.reasoning <= b.output, JSON.stringify(b))
  }
})

test('2.1.2 C1 (audit A3-2): rereadsStoredHistory names exactly the snapshots fromSnapshot hands back empty for a re-read', async () => {
  const { rereadsStoredHistory } = await import('../src/agg')
  const agg = new Aggregator()
  add(agg, NOW - DAY)
  const none = snapOf(agg)
  const project = { ...none, attribution: 'project', projectNames: 'hash' }
  assert.equal(rereadsStoredHistory(undefined, 'project', false), false)
  assert.equal(rereadsStoredHistory(none, 'none', false), false)
  assert.equal(rereadsStoredHistory(none, 'project', false), true)
  assert.equal(rereadsStoredHistory(none, 'session', true), true)
  assert.equal(rereadsStoredHistory({ ...none, version: 8 }, 'session', false), true)
  assert.equal(rereadsStoredHistory({ ...none, version: 8 }, 'none', false), false)
  assert.equal(rereadsStoredHistory(project, 'project', false), false)
  assert.equal(rereadsStoredHistory(project, 'project', true), true)
  assert.equal(rereadsStoredHistory({ ...project, projectNames: 'basename' }, 'project', true), false)
  assert.equal(rereadsStoredHistory({ ...none, version: 4 }, 'project', false), false)
  for (const [s, attribution, names] of [[none, 'project', false], [{ ...none, version: 8 }, 'session', false], [project, 'project', true]] as const) {
    assert.equal(Aggregator.fromSnapshot(s as never, attribution, names).all().length, 0)
  }
  assert.ok(Aggregator.fromSnapshot(project as never, 'project', false).all().length > 0)
})

// ---------------------------------------------------------------------------
// 2.1.2 C2 (audit L-2): Re-read Token History keeps what the transcripts no longer hold — the `before` rule.
// ---------------------------------------------------------------------------

test('2.1.2 C2 (audit L-2): Re-read Token History (before) — the stored cells before the re-read\'s first day are kept unchanged, with their tool rows and first ingest; from that day on the re-read alone counts, a wrong stored count replaced; the roll-up keeps the sums and a second re-read changes nothing', () => {
  const stored = new Aggregator()
  stored.timeConfig = utc
  // Older than Claude Code's 30 days: in the snapshot only — a month, a day and an hour of the snapshot.
  both(stored, null, NOW - 500 * DAY, { input: 7, tool: 'Read' })
  both(stored, null, NOW - 60 * DAY, { input: 11, tool: 'Read' })
  both(stored, null, NOW - 40 * DAY, { input: 13 })
  // Still on disk: in both. The first of them makes the re-read's first day (20 days back).
  const reread = rereadUnder('none')
  both(stored, reread, NOW - 20 * DAY, { input: 17, tool: 'Read' })
  both(stored, reread, NOW - 2 * 3_600_000, { input: 19 })
  // A wrong count inside the period the transcripts cover: the snapshot holds a reply no transcript gives (counted twice
  // by an older build, say). The re-read replaces it.
  both(stored, null, NOW - 10 * DAY, { input: 1000 })
  stored.rollup(NOW, 45, 400, utc)
  const snapshot = snapOf(stored)
  const kept = totals(stored.all().filter((b) => (b.res === 'h' && b.hour !== null ? dayOfHour(b.hour, utc) : b.day) < dayOf(NOW - 20 * DAY, utc)))
  const r = reread.carryHistory(Aggregator.carryFrom(snapshot), NOW, 'before')
  assert.equal(r.buckets, 3, JSON.stringify(r))
  const after = totals(reread.all())
  const fromDisk = totals(stored.all().filter((b) => b.input === 17 || b.input === 19))
  for (const k of COUNTERS) assert.equal(after[k], kept[k] + fromDisk[k], k)
  assert.equal(reread.all().reduce((s, b) => s + b.input, 0), 7 + 11 + 13 + 17 + 19, 'the wrong count of 1000 is gone')
  // The carried cells keep their form: a month, a day and an hour.
  assert.deepEqual(reread.all().filter((b) => b.input === 7 || b.input === 11 || b.input === 13).map((b) => b.res).sort(), ['d', 'h', 'm'])
  // Tool rows: the stored one 60 days back comes back, the one 20 days back is the re-read's own (once).
  assert.equal(reread.tools().rows.filter((t) => t.name === 'Read').reduce((s, t) => s + t.calls, 0), 2)
  assert.equal(reread.firstIngest, stored.firstIngest)
  reread.rollup(NOW, 45, 400, utc)
  assert.deepEqual(totals(reread.all()), after)
  // A second re-read of the same disk over the result: nothing changes.
  const again = rereadUnder('none')
  both(new Aggregator(), again, NOW - 20 * DAY, { input: 17, tool: 'Read' })
  both(new Aggregator(), again, NOW - 2 * 3_600_000, { input: 19 })
  again.carryHistory(Aggregator.carryFrom(snapOf(reread)), NOW, 'before')
  again.rollup(NOW, 45, 400, utc)
  assert.deepEqual(totals(again.all()), after)
})

test('2.1.2 C2 (audit L-2): before — a provider the re-read found nothing for keeps all its stored history; a stored month the re-read\'s first day falls in keeps the larger of the two; under max the same snapshot gives max per cell (C1 unchanged)', () => {
  // A month of the snapshot: two replies in one month 500 days back, the first since deleted; the re-read holds the second.
  const monthStart = Date.UTC(new Date(NOW - 500 * DAY).getUTCFullYear(), new Date(NOW - 500 * DAY).getUTCMonth(), 1, 12)
  const stored = new Aggregator()
  stored.timeConfig = utc
  both(stored, null, monthStart + DAY, { input: 5 })
  const reread = rereadUnder('none')
  both(stored, reread, monthStart + 3 * DAY, { input: 9 })
  stored.rollup(NOW, 45, 400, utc)
  assert.deepEqual(stored.all().map((b) => b.res), ['m'])
  const snapshot = snapOf(stored)
  // Another provider's history the re-read found no file of (a Codex directory not configured any more): all of it kept.
  const codex = { ...snapshot.buckets[0], source: 'codex', model: 'gpt-5.4-synthetic', input: 41 }
  snapshot.buckets.push(codex)
  reread.carryHistory(Aggregator.carryFrom(snapshot), NOW, 'before')
  assert.equal(reread.all().filter((b) => b.source === 'claude').reduce((s, b) => s + b.input, 0), 5 + 9, 'the month keeps the deleted reply')
  assert.equal(reread.all().filter((b) => b.source === 'codex').reduce((s, b) => s + b.input, 0), 41)
})

test('2.1.2 C2 (audit L-2): before — the counted Claude ids of the days before the re-read\'s first one are carried, so a copy of a carried reply (a resumed session) is not counted beside it; a session record of a deleted transcript is kept before the first day and dropped after it', () => {
  const stored = rereadUnder('project')
  stored.timeConfig = utc
  const gone = claudeLine({ id: 'msg_c2_gone', ts: NOW - 40 * DAY, cwd: null, sessionId: null, final: true, usage: { input: 23, output: 2 } })
  stored.addClaudeLine(gone, projectCtx('-home-u-gone', 'gone.jsonl'))
  // A transcript deleted although its reply lies inside the period the re-read covers.
  stored.addClaudeLine(claudeLine({ id: 'msg_c2_late', ts: NOW - 5 * DAY, cwd: null, sessionId: null, final: true, usage: { input: 3, output: 1 } }), projectCtx('-home-u-late', 'late.jsonl'))
  const reread = rereadUnder('project')
  const disk = claudeLine({ id: 'msg_c2_disk', ts: NOW - 20 * DAY, cwd: null, sessionId: null, final: true, usage: { input: 29, output: 2 } })
  stored.addClaudeLine(disk, projectCtx('-home-u-kept', 'kept.jsonl'))
  reread.addClaudeLine(disk, projectCtx('-home-u-kept', 'kept.jsonl'))
  stored.rollup(NOW, 45, 400, utc)
  const r = reread.carryHistory(Aggregator.carryFrom(snapOf(stored)), NOW, 'before')
  assert.equal(r.sessions, 1)
  assert.deepEqual(reread.sessions().map((s) => s.sessionId).sort(), ['gone', 'kept'])
  const sum = (): number => reread.all().reduce((s, b) => s + b.input, 0)
  assert.equal(sum(), 23 + 29)
  // The copy: the same reply in a new file (claude --resume --fork-session) — passed over.
  reread.addClaudeLine(gone, projectCtx('-home-u-gone', 'fork.jsonl'))
  assert.equal(sum(), 23 + 29, 'the copy of a carried reply was counted beside it')
  // 2.1.2 C3 (audit R-1, pinned and changed): under max every stored id is kept beside the re-read's (C1 kept the
  // re-read's table alone, and counted this copy again) — the carry no longer fingerprints a file it did not meet.
  const maxed = rereadUnder('project')
  maxed.addClaudeLine(disk, projectCtx('-home-u-kept', 'kept.jsonl'))
  maxed.carryHistory(Aggregator.carryFrom(snapOf(stored)), NOW)
  maxed.addClaudeLine(gone, projectCtx('-home-u-gone', 'fork.jsonl'))
  assert.equal(maxed.all().reduce((s, b) => s + b.input, 0), 23 + 3 + 29, 'under max the copy of a carried reply was counted beside it')
})

// 2.1.2 C3 (audit R-3 (d)): the before rule's cut of the tool rows was held by no test — a stored row on or after the
// re-read's first day with more calls than the re-read's own was max-merged instead of replaced.
test('2.1.2 C3 (audit R-3 (d)): before — a stored tool row on or after the re-read\'s first day ends at the re-read\'s count (a wrong stored count replaced), a stored row of a day the re-read has none for after that day is dropped, and one before it is kept', () => {
  const stored = new Aggregator()
  stored.timeConfig = utc
  const reread = rereadUnder('none')
  // Before the first day: the stored row alone (a deleted transcript).
  both(stored, null, NOW - 40 * DAY, { tool: 'Grep' })
  // The first day: one call on disk; the snapshot holds three (two counted by an older build, say).
  both(stored, reread, NOW - 20 * DAY, { tool: 'Read' })
  both(stored, null, NOW - 20 * DAY + 60_000, { tool: 'Read' })
  both(stored, null, NOW - 20 * DAY + 120_000, { tool: 'Read' })
  // After it, a row the transcripts no longer give.
  both(stored, null, NOW - 10 * DAY, { tool: 'Edit' })
  const calls = (a: Aggregator, name: string): number => a.tools().rows.filter((t) => t.name === name).reduce((n, t) => n + t.calls, 0)
  assert.deepEqual([calls(stored, 'Grep'), calls(stored, 'Read'), calls(stored, 'Edit')], [1, 3, 1])
  reread.carryHistory(Aggregator.carryFrom(snapOf(stored)), NOW, 'before')
  assert.deepEqual([calls(reread, 'Grep'), calls(reread, 'Read'), calls(reread, 'Edit')], [1, 1, 0])
  // Under max the same snapshot keeps the larger count of each row.
  const maxed = rereadUnder('none')
  both(new Aggregator(), maxed, NOW - 20 * DAY, { tool: 'Read' })
  maxed.carryHistory(Aggregator.carryFrom(snapOf(stored)), NOW, 'max')
  assert.deepEqual([calls(maxed, 'Grep'), calls(maxed, 'Read'), calls(maxed, 'Edit')], [1, 3, 1])
})

// ---------------------------------------------------------------------------
// 2.1.2 C3 (audit R-2): the day buckets of a snapshot keep the labels their roll-up gave them, under the zone and the
// day boundary of that time. A re-read hour compared with a stored day was brought to a day under today's — after a
// change of tokenPace.timezone, of tokenPace.dayBoundaryHour or of the machine's zone, the usage near midnight was in
// two different day cells on the two sides, and the max rule kept both. The snapshot now records which configuration
// labelled which hours (`dayLabels`), and the carry maps a re-read hour through it.
// ---------------------------------------------------------------------------

const tokyo: TimeConfig = { ...utc, zone: 'Asia/Tokyo' }
const boundary6: TimeConfig = { ...utc, dayBoundaryHour: 6 }
const newYork: TimeConfig = { ...utc, zone: 'America/New_York' }
const r2Line = (id: string, ts: number, input = 10): string =>
  claudeLine({ id, ts, cwd: null, sessionId: null, final: true, usage: { input, output: 1 } })
const inputOf = (a: Aggregator): number => a.all().reduce((n, b) => n + b.input, 0)

for (const [label, A, B] of [
  ['tokenPace.timezone utc → Asia/Tokyo', utc, tokyo],
  ['tokenPace.dayBoundaryHour 0 → 6', utc, boundary6],
] as Array<[string, TimeConfig, TimeConfig]>) {
  for (const rule of ['max', 'before'] as const) {
    test(`2.1.2 C3 (audit R-2): ${label}, then a re-read (${rule}) with nothing deleted — the totals stay; a deleted reply near midnight is carried exactly once`, () => {
      const stored = new Aggregator()
      stored.timeConfig = A
      const reread = rereadUnder('project')
      reread.timeConfig = B
      let n = 0
      // Two replies a day at 03:30 and 23:30 UTC, 5 to 14 days back; every transcript still on disk.
      for (let d = 5; d < 15; d++) {
        for (const h of [3.5, 23.5]) {
          const line = r2Line(`msg_r2_${label}_${rule}_${++n}`, Date.UTC(2026, 8, 3) - d * DAY + h * 3_600_000)
          stored.addClaudeLine(line, CTX)
          reread.addClaudeLine(line, projectCtx('-home-u-a'))
        }
      }
      // Deleted before the re-read: a reply at 23:45 UTC 20 days back (before the re-read's first day) and, under max, one
      // at 23:45 UTC 8 days back among the replies still on disk — in the snapshot only.
      stored.addClaudeLine(r2Line(`msg_r2_${label}_${rule}_gone`, Date.UTC(2026, 8, 3) - 20 * DAY + 23.75 * 3_600_000, 1000), CTX)
      if (rule === 'max') stored.addClaudeLine(r2Line(`msg_r2_${label}_${rule}_gone2`, Date.UTC(2026, 8, 3) - 8 * DAY + 23.75 * 3_600_000, 3000), CTX)
      stored.rollup(NOW, 2, 400, A)
      const before = inputOf(stored)
      assert.equal(before, 200 + 1000 + (rule === 'max' ? 3000 : 0))
      reread.carryHistory(Aggregator.carryFrom(snapOf(stored)), NOW, rule)
      assert.equal(inputOf(reread), before, 'usage near midnight counted twice, or the deleted reply lost or doubled')
      reread.rollup(NOW, 2, 400, B)
      assert.equal(inputOf(reread), before)
      // A second re-read under B over the result changes nothing.
      const again = rereadUnder('project')
      again.timeConfig = B
      n = 0
      for (let d = 5; d < 15; d++) {
        for (const h of [3.5, 23.5]) again.addClaudeLine(r2Line(`msg_r2_${label}_${rule}_${++n}`, Date.UTC(2026, 8, 3) - d * DAY + h * 3_600_000), projectCtx('-home-u-a'))
      }
      again.carryHistory(Aggregator.carryFrom(snapOf(reread)), NOW, rule)
      assert.equal(inputOf(again), before)
    })
  }
}

test('2.1.2 C3 (audit R-2): weekday evening work over eight weeks older than the hour horizon, the laptop moved from Berlin to New York, then attribution switched on (max) — the totals stay (the reviewer\'s r2b: +6.7 % before)', () => {
  const stored = new Aggregator()
  stored.timeConfig = berlin
  const reread = rereadUnder('project')
  reread.timeConfig = newYork
  let n = 0
  for (let d = 60; d < 116; d++) {
    const dayStart = Date.UTC(2026, 8, 3) - d * DAY
    const wd = new Date(dayStart).getUTCDay()
    if (wd === 0 || wd === 6) continue
    for (const h of [16, 21.5, 27]) {
      const line = r2Line(`msg_r2b_${++n}`, dayStart + h * 3_600_000, 100)
      stored.addClaudeLine(line, CTX)
      reread.addClaudeLine(line, projectCtx('-home-u-a'))
    }
  }
  stored.rollup(NOW, 45, 400, berlin)
  const before = inputOf(stored)
  reread.carryHistory(Aggregator.carryFrom(snapOf(stored)), NOW, 'max')
  reread.rollup(NOW, 45, 400, newYork)
  assert.equal(inputOf(reread), before)
})

test('2.1.2 C3 (audit R-2): two changes in a row — days rolled up under UTC, later ones under Tokyo, the re-read under New York: every hour is compared with the day the roll-up that folded it gave it; the totals stay, deleted replies carried once', () => {
  const stored = new Aggregator()
  stored.timeConfig = utc
  const reread = rereadUnder('project')
  reread.timeConfig = newYork
  let n = 0
  let deleted = 0
  for (let d = 3; d < 40; d++) {
    for (const h of [0.5, 9, 15.5, 23.5]) {
      const line = r2Line(`msg_r2c_${++n}`, Date.UTC(2026, 8, 3) - d * DAY + h * 3_600_000)
      stored.addClaudeLine(line, CTX)
      // Every seventh reply's transcript is gone before the re-read.
      if (n % 7 === 0) deleted += 10
      else reread.addClaudeLine(line, projectCtx('-home-u-a'))
    }
  }
  stored.rollup(NOW - 20 * DAY, 2, 400, utc)
  stored.timeConfig = tokyo
  stored.rollup(NOW, 2, 400, tokyo)
  const snap = snapOf(stored)
  assert.equal(snap.dayLabels.length, 2, JSON.stringify(snap.dayLabels))
  assert.deepEqual(snap.dayLabels.map((l: { zone: string }) => l.zone), ['UTC', 'Asia/Tokyo'])
  const before = inputOf(stored)
  assert.ok(deleted > 0)
  reread.carryHistory(Aggregator.carryFrom(snap), NOW, 'max')
  assert.equal(inputOf(reread), before)
  reread.rollup(NOW, 2, 400, newYork)
  assert.equal(inputOf(reread), before)
})

test('2.1.2 C3 (audit R-2): dayLabels — written by the roll-up (a resolved zone, never "system"; one segment while nothing changes, a new one for the hours a changed configuration rolls; a change within the hour replaces the last one\'s configuration), read back by shape, a malformed list read as none; a late line for a folded hour lands in the day that roll-up gave it; a 2.1.1 snapshot (no list) keeps today\'s behaviour, and the next roll-up starts a list', () => {
  const a = new Aggregator()
  a.addClaudeLine(r2Line('msg_r2d_1', NOW - 10 * DAY + 23.5 * 3_600_000), CTX)
  a.rollup(NOW - 3_600_000 * 5, 2, 400, { ...utc, zone: 'system' })
  const sys = new Intl.DateTimeFormat().resolvedOptions().timeZone
  assert.deepEqual(snapOf(a).dayLabels, [{ before: hourIndex(NOW - 3_600_000 * 5) - 48, zone: sys, dayBoundaryHour: 0 }])
  a.rollup(NOW - 3_600_000 * 2, 2, 400, utc)
  // `system` under TZ=UTC resolves to UTC: the same configuration, one segment that grows.
  const one = snapOf(a).dayLabels
  assert.equal(one.length, sys === 'UTC' ? 1 : 2)
  a.rollup(NOW - 3_600_000 * 2, 2, 400, tokyo)
  a.rollup(NOW - 3_600_000 * 2 + 600_000, 2, 400, boundary6)
  const tail = snapOf(a).dayLabels
  assert.deepEqual(tail[tail.length - 1], { before: hourIndex(NOW - 3_600_000 * 2) - 48, zone: 'UTC', dayBoundaryHour: 6 })
  assert.equal(tail.length, one.length + 1, 'a change within the hour adds one segment, not one per change')
  a.rollup(NOW, 2, 400, tokyo)
  const labels = snapOf(a).dayLabels
  assert.deepEqual(labels[labels.length - 1], { before: hourIndex(NOW) - 48, zone: 'Asia/Tokyo', dayBoundaryHour: 0 })
  // Read back as written; malformed lists are none.
  assert.deepEqual(snapOf(Aggregator.fromSnapshot(snapOf(a))).dayLabels, labels)
  for (const bad of [
    [{ before: 5, zone: 'system', dayBoundaryHour: 0 }],
    [{ before: 5, zone: 'Not/AZone', dayBoundaryHour: 0 }],
    [{ before: 5, zone: 'UTC', dayBoundaryHour: 24 }],
    [{ before: 9, zone: 'UTC', dayBoundaryHour: 0 }, { before: 5, zone: 'Asia/Tokyo', dayBoundaryHour: 0 }],
    [{ before: 1.5, zone: 'UTC', dayBoundaryHour: 0 }],
    'UTC', 5, [null],
  ]) {
    assert.equal(snapOf(Aggregator.fromSnapshot({ ...snapOf(a), dayLabels: bad })).dayLabels, undefined, JSON.stringify(bad))
  }
  // A late line for an hour the UTC roll-up folded, arriving after the zone changed to Tokyo: in the UTC day.
  const late = new Aggregator()
  const midnight = Date.UTC(2026, 8, 3) - 10 * DAY
  late.addClaudeLine(r2Line('msg_r2d_2', midnight + 20 * 3_600_000), CTX)
  late.rollup(NOW, 2, 400, utc)
  late.timeConfig = tokyo
  // 23:30 UTC is the next day in Tokyo; the UTC roll-up put this hour in the day before.
  assert.notEqual(dayOf(midnight + 23.5 * 3_600_000, tokyo), dayOf(midnight, utc))
  late.addClaudeLine(r2Line('msg_r2d_3', midnight + 23.5 * 3_600_000), CTX)
  assert.deepEqual(late.all().map((b) => [b.res, b.day, b.input]), [['d', dayOf(midnight, utc), 20]])
  // A 2.1.1 snapshot: no list — compared under today's configuration, as before; the next roll-up starts a list.
  const old = snapOf(late)
  delete old.dayLabels
  const back = Aggregator.fromSnapshot(old)
  assert.equal(snapOf(back).dayLabels, undefined)
  back.rollup(NOW + DAY, 2, 400, tokyo)
  assert.deepEqual(snapOf(back).dayLabels, [{ before: hourIndex(NOW + DAY) - 48, zone: 'Asia/Tokyo', dayBoundaryHour: 0 }])
})

test('2.1.2 C3 (audit R-2): the stored day horizon is the one its last roll-up had — rolled up under Tokyo at 23:30 UTC (already the next day there), compared under UTC: a day the roll-up folded into its month is compared as that month on both sides, not counted twice', () => {
  const stored = new Aggregator()
  stored.timeConfig = tokyo
  const reread = rereadUnder('project')
  reread.timeConfig = utc
  const lastRun = Date.UTC(2026, 8, 3, 23, 30)
  // The day horizon: under Tokyo 2026-08-25, under UTC 2026-08-24 — 2026-08-24 is in the month bucket of the snapshot.
  assert.equal(addDays(dayOf(lastRun, tokyo), -10), '2026-08-25')
  const line = r2Line('msg_r2e_1', Date.UTC(2026, 7, 24, 3, 0), 50)
  stored.addClaudeLine(line, CTX)
  reread.addClaudeLine(line, projectCtx('-home-u-a'))
  stored.addClaudeLine(r2Line('msg_r2e_2', Date.UTC(2026, 7, 10, 3, 0), 7), CTX)
  stored.rollup(lastRun, 2, 10, tokyo)
  assert.deepEqual(stored.all().map((b) => b.res), ['m'])
  reread.carryHistory(Aggregator.carryFrom(snapOf(stored)), lastRun, 'max')
  assert.equal(inputOf(reread), 57)
})

// ---------------------------------------------------------------------------
// 2.1.2 C4 (audit V-1): the carry compared a re-read hour with the stored side by the horizon of the stored snapshot's
// setting of now. After tokenPace.hourRetentionDays (or retentionDays) was raised, the next roll-up stored the new value:
// the horizon moved back while the stored side still held the hours (days) in between as days (months), the re-read's
// hours were compared as hours, the two never met, and the max kept both. The form now follows what the sides hold.
// ---------------------------------------------------------------------------

/** Replies of 100 input each: one a day 1–60 days back (the hour horizon's range) and 380–440 days back (the day horizon's). */
function v1Lines(tag: string): string[] {
  const out: string[] = []
  let n = 0
  for (const d of [...Array.from({ length: 60 }, (_, i) => i + 1), ...Array.from({ length: 61 }, (_, i) => i + 380)]) {
    out.push(r2Line(`msg_v1_${tag}_${++n}`, NOW - d * DAY, 100))
  }
  return out
}

for (const [label, from, to] of [
  ['hourRetentionDays raised 45 → 90', [45, 400], [90, 400]],
  ['hourRetentionDays lowered 90 → 45', [90, 400], [45, 400]],
  ['retentionDays raised 400 → 800', [45, 400], [45, 800]],
  ['retentionDays lowered 800 → 400', [45, 800], [45, 400]],
  ['both raised (45, 400) → (90, 800)', [45, 400], [90, 800]],
] as Array<[string, [number, number], [number, number]]>) {
  for (const between of [true, false]) {
    for (const legacy of [false, true]) {
      for (const rule of ['max', 'before'] as const) {
        test(`2.1.2 C4 (audit V-1): ${label}, ${between ? 'a roll-up in between' : 'no roll-up in between'}${legacy ? ', a 2.1.1 snapshot (no dayLabels)' : ''}, then a re-read (${rule}) — the totals stay, a deleted reply carried once`, () => {
          const tag = `${label}_${between}_${legacy}_${rule}`
          const stored = new Aggregator()
          stored.timeConfig = utc
          const reread = rereadUnder('project')
          for (const line of v1Lines(tag)) {
            stored.addClaudeLine(line, CTX)
            reread.addClaudeLine(line, projectCtx('-home-u-a'))
          }
          // Deleted before the re-read, under max among the replies still on disk (70 days back: between the two hour
          // horizons), under before ahead of the re-read's first day.
          stored.addClaudeLine(r2Line(`msg_v1_${tag}_gone`, NOW - (rule === 'max' ? 70 : 500) * DAY + 3_600_000, 1000), CTX)
          stored.rollup(NOW - 60_000, from[0], from[1], utc)
          if (between) stored.rollup(NOW, to[0], to[1], utc)
          const before = inputOf(stored)
          assert.equal(before, 121 * 100 + 1000)
          const snap = snapOf(stored)
          if (legacy) delete snap.dayLabels
          reread.carryHistory(Aggregator.carryFrom(snap), NOW, rule)
          assert.equal(inputOf(reread), before, 'counted twice or lost at the carry')
          reread.rollup(NOW, to[0], to[1], utc)
          assert.equal(inputOf(reread), before, 'after the roll-up')
          // A second switch over the result changes nothing.
          const again = rereadUnder('project')
          for (const line of v1Lines(tag)) again.addClaudeLine(line, projectCtx('-home-u-a'))
          again.carryHistory(Aggregator.carryFrom(snapOf(reread)), NOW, rule)
          assert.equal(inputOf(again), before, 'a second carry')
        })
      }
    }
  }
}

test('2.1.2 C4 (audit V-1): the verifier\'s case — 60 daily replies, rolled up under 45 then 90 days, re-read under project (max): 6000, not 7500', () => {
  const stored = new Aggregator()
  stored.timeConfig = utc
  const reread = rereadUnder('project')
  for (let d = 1; d <= 60; d++) {
    const line = r2Line(`msg_v1v_${d}`, NOW - d * DAY, 100)
    stored.addClaudeLine(line, CTX)
    reread.addClaudeLine(line, projectCtx('-home-u-a'))
  }
  stored.rollup(NOW - 60_000, 45, 400, utc)
  stored.rollup(NOW, 90, 400, utc)
  // The horizon of now is 90 days back; the last label still records the 45 days the first roll-up folded.
  assert.equal(snapOf(stored).dayLabels[0].before, hourIndex(NOW - 60_000) - 45 * 24)
  const r = reread.carryHistory(Aggregator.carryFrom(snapOf(stored)), NOW, 'max')
  assert.equal(r.buckets, 0)
  assert.equal(inputOf(reread), 6000)
})

// 2.1.2 C5 (audit T-5): the hour part of V-1 (`foldedHourBoundary`), which the day and month witnesses hide unless the
// raise comes with a change of zone — the verifier's v1z: reverting it to the horizon of the setting passed every test.
for (const rule of ['max', 'before'] as const) {
  test(`2.1.2 C5 (audit T-5): 100 daily replies at 20:30 UTC, rolled up under Tokyo with 45 days, then under UTC with hourRetentionDays raised to 90, then a re-read under UTC (${rule}) — 55000, not 74900`, () => {
    const stored = new Aggregator()
    stored.timeConfig = tokyo
    const reread = rereadUnder(rule === 'max' ? 'project' : 'none')
    let total = 0
    for (let d = 100; d >= 1; d--) {
      const input = d % 2 ? 1000 : 100
      total += input
      // 20:30 UTC: the next day in Tokyo.
      const line = r2Line(`msg_t5_${rule}_${d}`, NOW - d * DAY + 8.5 * 3_600_000, input)
      stored.addClaudeLine(line, CTX)
      reread.addClaudeLine(line, rule === 'max' ? projectCtx('-home-u-a') : CTX)
    }
    assert.equal(total, 55000)
    stored.rollup(NOW - 60_000, 45, 400, tokyo)
    stored.rollup(NOW, 90, 400, utc)
    assert.equal(inputOf(stored), 55000)
    reread.carryHistory(Aggregator.carryFrom(snapOf(stored)), NOW, rule)
    assert.equal(inputOf(reread), 55000, 'the hours between the two horizons compared under UTC with the days Tokyo formed')
  })
}

// 2.1.2 C5 (audit B-1, found by the generated histories at 120 steps, seed 600019): days folded before the record of day
// labels existed, then the first 2.1.2 roll-up under a raised hourRetentionDays, then a change of zone, then a carry. The
// record started at the raised horizon, before those days, so the carry took their hours under the zone of now.
for (const shape of ['a 2.1.1 snapshot', 'a 2.1.1 window\'s save (the labels dropped)'] as const) {
  for (const rule of ['max', 'before'] as const) {
    test(`2.1.2 C5 (audit B-1): days folded under UTC by ${shape}, the first 2.1.2 roll-up with hourRetentionDays raised 45 → 90, the zone since New York, then a re-read (${rule}) — 8800, not 12800`, () => {
      const T = Date.UTC(2026, 0, 11, 10)
      // 3400 and 1400 on Jan 11, 4000 at 00:30 UTC on Jan 12 — Jan 11 under New York.
      const lines = [[T, 3400], [T + 3_600_000, 1400], [Date.UTC(2026, 0, 12, 0, 30), 4000]]
        .map(([ts, input], i) => r2Line(`msg_b1_${shape.length}_${rule}_${i}`, ts, input))
      const first = new Aggregator()
      first.timeConfig = utc
      for (const l of lines) first.addClaudeLine(l, CTX)
      first.rollup(Date.UTC(2026, 2, 1, 10), 45, 400, utc)
      assert.deepEqual(first.all().map((b) => [b.res, b.day]).sort(), [['d', '2026-01-11'], ['d', '2026-01-12']])
      const old = snapOf(first)
      delete old.dayLabels
      if (shape === 'a 2.1.1 snapshot') { delete old.goneFiles; delete old.claudeSeen }
      // 2.1.2, hourRetentionDays raised: the horizon of now is Dec 4, before the days 2.1.1 folded.
      const now = Date.UTC(2026, 2, 4, 10)
      const stored = Aggregator.fromSnapshot(old)
      stored.timeConfig = utc
      stored.rollup(now, 90, 400, utc)
      // The record starts after the newest day it holds (Jan 12 under UTC), not at the raised horizon.
      assert.deepEqual(snapOf(stored).dayLabels, [{ before: hourIndex(Date.UTC(2026, 0, 13)), zone: 'UTC', dayBoundaryHour: 0 }])
      const reread = rereadUnder(rule === 'max' ? 'project' : 'none')
      reread.timeConfig = newYork
      for (const l of lines) reread.addClaudeLine(l, rule === 'max' ? projectCtx('-home-u-a') : CTX)
      reread.carryHistory(Aggregator.carryFrom(snapOf(stored)), now, rule)
      assert.equal(inputOf(reread), 8800, 'the reply at 00:30 UTC counted twice — the stored Jan 12 and the re-read hour on Jan 11 under New York')
      reread.rollup(now, 90, 400, newYork)
      assert.equal(inputOf(reread), 8800, 'after the roll-up')
      // A second carry over the result changes nothing.
      const again = rereadUnder(rule === 'max' ? 'project' : 'none')
      again.timeConfig = newYork
      for (const l of lines) again.addClaudeLine(l, rule === 'max' ? projectCtx('-home-u-a') : CTX)
      again.carryHistory(Aggregator.carryFrom(snapOf(reread)), now, rule)
      assert.equal(inputOf(again), 8800, 'a second carry')
    })
  }
}

// 2.1.3 F5 (review R1-1): the first record of day labels over a snapshot without one starts after the newest DAY it
// holds — a month's last day lies up to 30 days after the hours actually folded — and never at an hour still held as an
// hour. With tokenPace.retentionDays 60 and hourRetentionDays 45 the record claimed twelve days of hour buckets, and
// after a change of zone those hours folded under the old zone.
for (const R of [60, 45] as const) {
  test(`2.1.3 F5 (review R1-1): a snapshot without day labels, retentionDays ${R} and hourRetentionDays 45 — the first record ends at the oldest hour still held, and hours folded after a change of zone take the new zone's day`, () => {
    const HOUR = 3_600_000
    const now0 = Date.UTC(2026, 11, 4, 12)
    const agg = new Aggregator()
    agg.timeConfig = utc
    // One reply at 23:30 UTC every day for 120 days — the next day in Tokyo.
    for (let d = 120; d >= 1; d--) agg.addClaudeLine(r2Line(`msg_r11_${R}_${d}`, now0 - d * DAY + 11.5 * HOUR, 100), CTX)
    agg.rollup(now0, 45, R, utc)
    const old = snapOf(agg)
    delete old.dayLabels
    const a = Aggregator.fromSnapshot(old)
    a.timeConfig = utc
    a.rollup(now0 + 1000, 45, R, utc)
    const [first] = snapOf(a).dayLabels!
    const oldestHour = Math.min(...a.all().filter((b) => b.res === 'h').map((b) => b.hour!))
    assert.ok(first.before <= oldestHour, `the record claims ${(first.before - oldestHour) / 24} days of hours still held as hours`)
    assert.ok(first.before >= hourIndex(now0 + 1000) - 45 * 24)
    // The zone since Tokyo; fourteen daily roll-ups fold fourteen of those hours, each into Tokyo's day.
    const total = inputOf(a)
    const dayInput = (): Map<string, number> => {
      const m = new Map<string, number>()
      for (const b of a.all()) if (b.res === 'd') m.set(b.day, (m.get(b.day) ?? 0) + b.input)
      return m
    }
    let folded = 0
    for (let d = 1; d <= 14; d++) {
      const held = new Map(a.all().filter((b) => b.res === 'h').map((b) => [b.hour!, b.input]))
      const before = dayInput()
      a.rollup(now0 + d * DAY, 45, R, tokyo)
      const after = dayInput()
      const stillHeld = new Set(a.all().filter((b) => b.res === 'h').map((b) => b.hour!))
      for (const [h, input] of held) {
        if (stillHeld.has(h)) continue
        folded++
        const day = dayOfHour(h, tokyo)
        assert.notEqual(day, dayOfHour(h, utc))
        assert.equal((after.get(day) ?? 0) - (before.get(day) ?? 0), input, `the hour ${new Date(h * HOUR).toISOString()} folded under UTC after the change to Tokyo`)
      }
    }
    assert.equal(folded, 14)
    assert.equal(inputOf(a), total)
  })
}

test('2.1.3 F5 (review R1-1): a table of months only keeps the month fallback — the record starts after the newest month, clamped at the oldest hour held', () => {
  const now0 = Date.UTC(2026, 11, 4, 12)
  const agg = new Aggregator()
  agg.timeConfig = utc
  for (let d = 120; d >= 50; d--) agg.addClaudeLine(r2Line(`msg_r11m_${d}`, now0 - d * DAY, 100), CTX)
  agg.rollup(now0, 45, 0, utc)
  assert.deepEqual([...new Set(agg.all().map((b) => b.res))], ['m'])
  const old = snapOf(agg)
  delete old.dayLabels
  const a = Aggregator.fromSnapshot(old)
  a.rollup(now0 + 1000, 90, 0, utc)
  // The newest month is October 2026: the record starts at November 1 — after the horizon of the raised setting.
  assert.deepEqual(snapOf(a).dayLabels, [{ before: hourIndex(Date.UTC(2026, 10, 1)), zone: 'UTC', dayBoundaryHour: 0 }])
  // An hour held beside it (a reply of October 25, after the stored horizon, held as an hour) clamps the record.
  const b = Aggregator.fromSnapshot(old)
  b.addClaudeLine(r2Line('msg_r11m_hour', Date.UTC(2026, 9, 25, 7), 5), CTX)
  assert.ok(b.all().some((x) => x.res === 'h'))
  b.rollup(now0 + 1000, 90, 0, utc)
  assert.equal(snapOf(b).dayLabels![0].before, hourIndex(Date.UTC(2026, 9, 25, 7)))
})

// 2.1.3 FP (review R-1): the clamp of R1-1 sees only the hours a fold can have left beside the newest formed day — a
// 2.1.1 snapshot can hold a stray hour bucket deep below its formed days (2.1.1's bucketFor gave a late line an hour
// after a raised tokenPace.hourRetentionDays, R1-6), and a record that ended at that stray left the formed days above
// it outside: after a change of zone a switch's carry compared them under the zone of now and kept both sides.
test('2.1.3 FP (review R-1): a snapshot without day labels that holds a stray hour bucket inside a formed day — the first record still covers every formed day, and a carry after a change of zone counts each reply once', () => {
  const HOUR = 3_600_000
  const now0 = Date.UTC(2026, 11, 4, 12)
  for (const stray of [false, true]) {
    const first = new Aggregator()
    first.timeConfig = utc
    // One reply at 23:30 UTC every day for 120 days, distinct figures — the next day in Tokyo.
    const lines: string[] = []
    for (let d = 120; d >= 1; d--) lines.push(r2Line(`msg_rfp1_${stray}_${d}`, now0 - d * DAY + 11.5 * HOUR, 1000 + 10 * d))
    for (const l of lines) first.addClaudeLine(l, CTX)
    first.rollup(now0, 45, 400, utc)
    const old = snapOf(first)
    delete old.dayLabels
    delete old.goneFiles
    delete old.claudeSeen
    let expected = inputOf(first)
    const strayHour = hourIndex(now0 - 60 * DAY + 11.5 * HOUR)
    if (stray) {
      // What 2.1.1's bucketFor made of a late line after a raised hourRetentionDays: an hour bucket beside its own day.
      const strayDay = new Date(strayHour * HOUR).toISOString().slice(0, 10)
      assert.ok(first.all().some((b) => b.res === 'd' && b.day === strayDay), 'the stray hour\'s day is held as a day')
      const template = first.all().find((b) => b.res === 'h')!
      old.buckets.push({ ...template, res: 'h', hour: strayHour, day: strayDay, input: 7, output: 1, requests: 1, outputFinal: 1 })
      expected += 7
    }
    const stored = Aggregator.fromSnapshot(old)
    stored.timeConfig = utc
    // tokenPace.hourRetentionDays raised to 90: the stray stays an hour.
    stored.rollup(now0 + 1000, 90, 400, utc)
    const snap = snapOf(stored)
    const newestDay = stored.all().filter((b) => b.res === 'd').map((b) => b.day).sort().pop()!
    assert.equal(snap.dayLabels[0].before, hourIndex(Date.parse(`${newestDay}T00:00:00Z`)) + 24, `stray ${stray}: the record ends after the newest formed day`)
    assert.equal(stored.all().some((b) => b.res === 'h' && b.hour === strayHour), stray)
    // The zone since Tokyo; a re-read (the attribution switch) reads the same lines and carries the stored history.
    const reread = new Aggregator()
    reread.timeConfig = tokyo
    for (const l of lines) reread.addClaudeLine(l, CTX)
    reread.carryHistory(Aggregator.carryFrom(snapOf(stored)), now0 + 2000, 'max')
    assert.equal(inputOf(reread), expected, `stray ${stray}: the carry under Tokyo`)
    reread.rollup(now0 + 2000, 90, 400, tokyo)
    assert.equal(inputOf(reread), expected, `stray ${stray}: the roll-up after the carry`)
  }
})

// 2.1.3 FP (review L-1): the zone changed BEFORE the first roll-up over a 2.1.1 snapshot — the record's first entry names
// the zone of now for days the old zone formed, and its end is computed under the zone of now (formedDaysEnd). The
// figure that moves is the documented limit (docs/counting.md, "What a re-read keeps": days formed before a 2.1.1 save are
// compared under the zone of the first roll-up after it): a carry under either rule counts the newest formed day's
// replies that the new zone puts on the next day twice. Ending the record at the hour the old zone ended that day (an experiment,
// not a build) gives the same figures — nothing but the zone the snapshot does not hold would; this test pins them.
test('2.1.3 FP (review L-1): a change of zone before the first roll-up over a snapshot without day labels — the roll-up moves no figure, and a carry under either rule counts twice only the formed day\'s replies the new zone puts on another day (the documented limit)', () => {
  const HOUR = 3_600_000
  const now0 = Date.UTC(2026, 11, 4, 12)
  for (const [label, zone, twice] of [['Asia/Tokyo', tokyo, 2960], ['America/New_York', newYork, 0]] as Array<[string, TimeConfig, number]>) {
    for (const rule of ['before', 'max'] as const) {
      const first = new Aggregator()
      first.timeConfig = utc
      // Three days, replies at 16:30 and 22:30 UTC — the next day in Tokyo, the same day in New York.
      const lines: string[] = []
      for (const d of [46, 45, 44]) {
        for (const o of [16.5, 22.5]) lines.push(r2Line(`msg_rfpl1_${d}_${o}`, now0 - d * DAY - 12 * HOUR + o * HOUR, 1000 + 10 * d + Math.round(o)))
      }
      for (const l of lines) first.addClaudeLine(l, CTX)
      first.rollup(now0, 45, 400, utc)
      const old = snapOf(first)
      delete old.dayLabels
      delete old.goneFiles
      delete old.claudeSeen
      const expected = inputOf(first)
      assert.deepEqual(first.all().filter((b) => b.res === 'd').map((b) => b.day), ['2026-10-19'], 'one formed day, the rest hours')
      // 2.1.3's first roll-up, the zone changed since the 2.1.1 window's save.
      const stored = Aggregator.fromSnapshot(old)
      stored.timeConfig = zone
      stored.rollup(now0 + 1000, 45, 400, zone)
      assert.equal(inputOf(stored), expected, `${label}: the first roll-up`)
      assert.equal(snapOf(stored).dayLabels[0].zone, label)
      const reread = new Aggregator()
      reread.timeConfig = zone
      for (const l of lines) reread.addClaudeLine(l, CTX)
      reread.carryHistory(Aggregator.carryFrom(snapOf(stored)), now0 + 2000, rule)
      reread.rollup(now0 + 2000, 45, 400, zone)
      // 2960: 2026-10-19's two replies (1477 + 1483), both on 2026-10-20 in Tokyo.
      assert.equal(inputOf(reread) - expected, twice, `${label} ${rule}: the carry`)
    }
  }
})

test('2.1.2 C4 (audit V-3): the carry takes the stored open messages the re-read neither holds nor counted — under project a carried one grows the unattributed key; one the re-read counted and has let go (more than 4000 replies read after it) is not taken, so its growth is never counted twice; the newest Codex turn is the newer of the two', () => {
  const stored = new Aggregator()
  stored.timeConfig = utc
  const T = NOW - 2 * 3_600_000
  const open = (id: string, output: number, final = false): string =>
    claudeLine({ id, ts: T, cwd: null, sessionId: null, final, usage: { input: 100, output } })
  // Two replies open at the save: X (its transcript missed by the re-read) and Y (read by the re-read, then let go).
  stored.addClaudeLine(open('msg_v3_X', 5), CTX)
  stored.addClaudeLine(open('msg_v3_Y', 5), CTX)
  const snap = snapOf(stored)
  const reread = rereadUnder('project')
  // Y grew to 50 by the time the re-read read it, and 4000 other replies came after it.
  reread.addClaudeLine(open('msg_v3_Y', 50), projectCtx('-home-u-a'))
  // 2.1.3 F5 (review R1-4, pinned and changed: the 4000 in Y's own transcript): each in a transcript of its own — the last
  // reply of a transcript stays in the open messages; replies of a transcript that moved on go beyond 256.
  for (let i = 0; i < 4000; i++) reread.addClaudeLine(r2Line(`msg_v3_fill_${i}`, T - DAY, 1), projectCtx('-home-u-a', `fill-${i}.jsonl`))
  reread.carryHistory(Aggregator.carryFrom(snap), NOW, 'max')
  const output = (): number => reread.all().reduce((n, b) => n + b.output, 0) - 4000
  // After the carry: X's 5 is a remainder (max per cell: the stored hour holds 10, the re-read 50 there) — the cell's
  // larger figure stands.
  assert.equal(output(), 50)
  reread.addClaudeLine(open('msg_v3_X', 400, true), projectCtx('-home-u-a'))
  reread.addClaudeLine(open('msg_v3_Y', 400, true), projectCtx('-home-u-a'))
  // X's growth (395) is counted, into the unattributed key its first line had; Y's is not counted again from the stored 5.
  assert.equal(output(), 50 + 395)
  const x = reread.all().filter((b) => b.hour === hourIndex(T) && b.project === '')
  assert.equal(x.reduce((n, b) => n + b.output, 0), 395)
  assert.ok(output() <= 400 + 400, 'counted twice')
  // The newest Codex turn (the Codex card's last-turn line): the stored one where the re-read has none or an older one,
  // the re-read's where it is newer.
  const withTurn = { ...snap, codexLast: { at: NOW - 60_000, model: 'gpt-5.4' } }
  const none = rereadUnder('project')
  none.carryHistory(Aggregator.carryFrom(withTurn), NOW, 'max')
  assert.deepEqual(none.codexLastTurn(), { at: NOW - 60_000, model: 'gpt-5.4' })
  const newer = Aggregator.fromSnapshot({ ...snapOf(rereadUnder('none')), codexLast: { at: NOW - 30_000, model: 'gpt-5.5' } })
  newer.carryHistory(Aggregator.carryFrom(withTurn), NOW, 'before')
  assert.deepEqual(newer.codexLastTurn(), { at: NOW - 30_000, model: 'gpt-5.5' })
})

test('2.1.2 C4 (audit F-5, found by the generated histories): the history a carry keeps stays labelled by the roll-ups that formed it — a reply near midnight folded under UTC, missed by a switch (its file unreadable) and kept as a stored day, the zone since New York with a day boundary of 6: the next roll-up and a second switch that reads the reply again count it once', () => {
  const D = Date.UTC(2026, 7, 20)
  const ny6: TimeConfig = { ...newYork, dayBoundaryHour: 6 }
  // 03:00 UTC on D: day D under UTC, D − 1 under New York with the day from 06:00.
  const R = r2Line('msg_f5_R', D + 3 * 3_600_000, 20)
  const other = r2Line('msg_f5_other', D - 5 * DAY, 10)
  assert.notEqual(dayOf(D + 3 * 3_600_000, ny6), dayOf(D + 3 * 3_600_000, utc))
  const stored = new Aggregator()
  stored.timeConfig = utc
  stored.addClaudeLine(R, CTX)
  stored.addClaudeLine(other, CTX)
  stored.rollup(NOW, 2, 400, utc)
  // The first switch, under New York +6: the transcript of R cannot be read — R is kept as the stored day D.
  const first = rereadUnder('project')
  first.timeConfig = ny6
  first.addClaudeLine(other, projectCtx('-home-u-a'))
  first.carryHistory(Aggregator.carryFrom(snapOf(stored)), NOW, 'max')
  assert.equal(inputOf(first), 30)
  first.rollup(NOW, 2, 400, ny6)
  assert.equal(inputOf(first), 30)
  // A second switch: the transcript is readable again, R read with the rest.
  const second = rereadUnder('project')
  second.timeConfig = ny6
  second.addClaudeLine(R, projectCtx('-home-u-a'))
  second.addClaudeLine(other, projectCtx('-home-u-a'))
  second.carryHistory(Aggregator.carryFrom(snapOf(first)), NOW, 'max')
  assert.equal(inputOf(second), 30, 'R counted twice: the kept day under UTC, the re-read hour under New York')
  // The result keeps the labels of the history it holds, and a late line for R's hour lands in the day UTC gave it.
  assert.equal(snapOf(first).dayLabels[0].zone, 'UTC')
})

test('2.1.3 FP2 (verify V-1, found by the generated histories): a carry under another zone keeps the share of a transcript it cannot read as the hour it is, not as the day its local day already holds — after a second change of zone, a carry that reads the transcript again counts the reply once (800, not 1270 before)', () => {
  const at = (h: number, m: number, d: number) => Date.UTC(2026, 2, d, h, m)
  const line = (id: string, ts: number, model: string, input: number) =>
    claudeLine({ id, ts, cwd: null, sessionId: null, final: true, model, usage: { input, output: 1 } })
  const utc4: TimeConfig = { ...utc, dayBoundaryHour: 4 }
  const ny6: TimeConfig = { ...newYork, dayBoundaryHour: 6 }
  const ny0: TimeConfig = { ...newYork, dayBoundaryHour: 0 }
  const X = line('msg_v1_x', at(9, 10, 1), 'claude-sonnet-4-5', 100)
  // 09:20 UTC on 2 March: 04:20 in New York, the local day 1 March with the day from 06:00.
  const Y = line('msg_v1_y', at(9, 20, 2), 'claude-opus-4-6', 470)
  const Z = line('msg_v1_z', at(9, 30, 2), 'claude-sonnet-4-5', 230)
  const yHour = hourIndex(at(9, 20, 2))
  assert.equal(dayOfHour(yHour, ny6), '2026-03-01')
  const stored = new Aggregator()
  stored.timeConfig = utc4
  for (const l of [X, Y, Z]) stored.addClaudeLine(l, CTX)
  const t1 = at(4, 30, 3)
  // Under UTC with the day from 04:00: X's hour is folded into the day 1 March, Y and Z stay hours.
  stored.rollup(t1, 1, 400, utc4)
  assert.ok(stored.all().some((b) => b.res === 'd' && b.day === '2026-03-01' && b.input === 100))
  // The zone since New York +6; a carry whose re-read cannot read Y's transcript.
  const first = new Aggregator()
  first.timeConfig = ny6
  for (const l of [X, Z]) first.addClaudeLine(l, CTX)
  const t2 = t1 + 3_600_000
  first.carryHistory(Aggregator.carryFrom(snapOf(stored)), t2, 'max')
  assert.equal(inputOf(first), 800)
  const opus = first.all().filter((b) => b.model === 'claude-opus-4-6')
  assert.deepEqual(opus.map((b) => [b.res, b.hour, b.input]), [['h', yHour, 470]], 'Y\'s share kept as its hour, not as the day 1 March')
  first.rollup(t2, 1, 400, ny6)
  assert.equal(inputOf(first), 800)
  // The zone since New York +0; a carry that reads Y's transcript again.
  const second = new Aggregator()
  second.timeConfig = ny0
  for (const l of [X, Y, Z]) second.addClaudeLine(l, CTX)
  second.carryHistory(Aggregator.carryFrom(snapOf(first)), t2 + 3_600_000, 'max')
  assert.equal(inputOf(second), 800, 'Y counted twice: the kept day 1 March and the re-read hour')
  second.rollup(t2 + 3_600_000, 1, 400, ny0)
  assert.equal(inputOf(second), 800)
})

// ---------------------------------------------------------------------------
// 2.1.2 C4 (audit V-4, V-6 (b) (c)): the cap of the day labels, and the before rule's first day and session cut under the
// labels — three branches of C3 that survived their mutation.
// ---------------------------------------------------------------------------

test('2.1.2 C4 (audit V-4): DAY_LABELS_CAP is 512 — 80 zone changes over 160 days (a traveller, the verifier\'s case) are all kept and a switch keeps the totals; 600 changes keep the newest 512, a stored list of 513 is read as its newest 512', async () => {
  const { DAY_LABELS_CAP } = await import('../src/agg')
  assert.equal(DAY_LABELS_CAP, 512)
  const T0 = Date.UTC(2026, 0, 1)
  const stored = new Aggregator()
  stored.timeConfig = utc
  const reread = rereadUnder('project')
  let n = 0
  for (let d = 0; d < 160; d++) {
    for (const h of [2.5, 14.5, 20.5]) {
      const line = r2Line(`msg_v4_${++n}`, T0 + d * DAY + h * 3_600_000, 10 + (d % 5) * 10)
      stored.addClaudeLine(line, CTX)
      reread.addClaudeLine(line, projectCtx('-home-u-a'))
    }
  }
  // A roll-up a day, the zone alternating every second day: 80 changes, more than the 64 C3 kept.
  for (let d = 0; d < 162; d++) stored.rollup(T0 + d * DAY + 12 * 3_600_000, 1, 400, Math.floor(d / 2) % 2 === 0 ? utc : tokyo)
  const snap = snapOf(stored)
  assert.ok(snap.dayLabels.length > 64 && snap.dayLabels.length <= DAY_LABELS_CAP, String(snap.dayLabels.length))
  const before = inputOf(stored)
  reread.timeConfig = Math.floor(161 / 2) % 2 === 0 ? utc : tokyo
  reread.carryHistory(Aggregator.carryFrom(snap), T0 + 161 * DAY + 12 * 3_600_000, 'max')
  assert.equal(inputOf(reread), before, 'usage near midnight counted twice (C3 with 64 segments: +280)')
  // At the cap: the newest kept.
  const many = new Aggregator()
  for (let d = 0; d < 600; d++) many.rollup(T0 + d * 3_600_000, 0, 400, d % 2 === 0 ? utc : tokyo)
  const labels = snapOf(many).dayLabels
  assert.equal(labels.length, DAY_LABELS_CAP)
  assert.deepEqual(labels[labels.length - 1], { before: hourIndex(T0 + 599 * 3_600_000), zone: 'Asia/Tokyo', dayBoundaryHour: 0 })
  const extra = [{ before: labels[0].before - 1, zone: 'Asia/Tokyo', dayBoundaryHour: 0 }, ...labels]
  assert.deepEqual(snapOf(Aggregator.fromSnapshot({ ...snapOf(many), dayLabels: extra })).dayLabels, labels)
})

test('2.1.2 C4 (audit V-6 (b) (c)): before — the re-read\'s first day and a gone session\'s last reply are taken on the day the stored roll-up gave their hour, not the day under the zone of now: a wrong count on that day is replaced, a session of the day before is kept', () => {
  const D = Date.UTC(2026, 7, 20)
  const stored = rereadUnder('project')
  const reread = rereadUnder('project')
  // The first hour the transcripts give: 20:00 UTC on D — day D under UTC, D + 1 in Tokyo.
  const first = r2Line('msg_v6_first', D + 20 * 3_600_000, 10)
  stored.addClaudeLine(first, projectCtx('-home-u-a', 'kept.jsonl'))
  reread.addClaudeLine(first, projectCtx('-home-u-a', 'kept.jsonl'))
  // A wrong count on D in the snapshot (an older build's double count).
  stored.addClaudeLine(r2Line('msg_v6_wrong', D + 20 * 3_600_000 + 600_000, 1000), projectCtx('-home-u-a', 'kept.jsonl'))
  stored.rollup(NOW, 2, 400, utc)
  // A deleted transcript whose last reply was 20:30 UTC on D − 1 — D − 1 under UTC, D in Tokyo —, read after the roll-up
  // (a late line: into the day UTC gave it), so that its session record is not pruned with the hours.
  stored.addClaudeLine(r2Line('msg_v6_gone', D - DAY + 20.5 * 3_600_000, 7), projectCtx('-home-u-b', 'gone.jsonl'))
  reread.timeConfig = tokyo
  reread.carryHistory(Aggregator.carryFrom(snapOf(stored)), NOW, 'before')
  // (b) The first day is D (the stored label): the stored D is the re-read's alone, the wrong 1000 replaced; under the
  // zone of now it was D + 1 and the stored D kept by the larger of the two (1017).
  assert.equal(inputOf(reread), 10 + 7)
  // (c) The gone transcript's session ends on D − 1, before the first day: kept; under the zone of now it ended on D and
  // was dropped.
  assert.deepEqual(reread.sessions().map((s) => s.sessionId).sort(), ['gone', 'kept'])
})

test('2.1.2 C4 (audit V-5): the Re-read log line names the providers a file not read kept on the larger of the two — ids and counts, no path', async () => {
  const { carryLogLine } = await import('../src/agg')
  const base = { buckets: 3, tools: 1, sessions: 0, keptByMax: [] as Array<{ source: 'claude' | 'codex' | 'gemini'; files: number }> }
  assert.equal(carryLogLine('max', base), 'Re-read: the stored history kept where the transcripts no longer hold it — 3 bucket(s), 1 tool row(s), 0 session record(s).')
  assert.equal(carryLogLine('before', { ...base, keptByMax: [{ source: 'claude', files: 2 }, { source: 'gemini', files: 1 }] }),
    'Re-read: the stored history kept where the transcripts no longer hold it (before the first day they hold) — 3 bucket(s), 1 tool row(s), 0 session record(s). Kept by the larger of the two, as the files are there but were not read: claude (2 file(s)); gemini (1 file(s)).')
})
