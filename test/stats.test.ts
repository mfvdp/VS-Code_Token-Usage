// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { adapterFor } from '../src/adapters'
import { Aggregator, billable } from '../src/agg'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setBundle, setLocale } from '../src/i18n'
import { intlTag, LANGUAGES } from '../src/languages'
import { usd } from '../src/render'
import {
  CHART_MODEL_SERIES_PER_PROVIDER, HourSums, cacheHitHow, KpiExplain, MIN_P90_SAMPLES, StatsCtx, bucketsIn, cacheEconomy, cacheHitParts,
  cacheStateOf, calendar, chart, costOfBucketOn, costText, dayOfBucket, drill, filterFor, heatmap, hours, kpis, localBlock, modelTable,
  niceCeil, planFactors, projectPeriod, projectRows, projectUsage, sessionRows, tokens, totalRow, totalsFor, totalsWindowSpans,
  durationText,
} from '../src/stats'
import { SESSION_CAP } from '../src/agg'
import { DayRange, TimeConfig, addDays, clockStamp, dayOf, dayOfHour, daysBetween, previousRange, rangeFor, resetTimeMemos } from '../src/time'
import { Bucket, SessionRec, Snapshot, Source, emptyBucket } from '../src/types'
import { NOW, TODAY, buildAgg, makeConfig, timeConfig } from './fixtures/viewFixtures'
import { ROOT } from './helpers/nls'
import { GEMINI_CHECKED } from '../src/prices'

const cfg = makeConfig()
const tcfg = timeConfig(cfg)

function ctxOf(agg: Aggregator, over: Partial<StatsCtx> = {}): StatsCtx {
  return {
    agg,
    tcfg,
    pricing: { overrides: {}, multiplier: 1, unknownModel: 'strict' },
    now: NOW,
    sources: ['claude', 'codex'],
    models: [],
    showCost: true,
    ...over,
  }
}

function range(preset: 'today' | '7d' | '30d' | 'all' = '30d'): DayRange {
  return rangeFor(preset, NOW, tcfg, '2026-07-01')
}

/** A hand-built aggregator: one bucket, exactly the numbers the formula is checked against. */
function single(over: Partial<Bucket>): Aggregator {
  const agg = new Aggregator()
  const b: Bucket = { ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, TODAY), ...over }
  // The aggregator has no public "add a bucket"; the snapshot road is the supported one.
  return Aggregator.fromSnapshot({
    version: 5,
    buckets: [b],
    cursors: {},
    pending: {},
    sessions: {},
    attribution: 'none',
    rollup: { lastRun: 0, hourRetentionDays: 0, retentionDays: 0 },
    firstIngest: NOW - 86_400_000,
  }, 'none') ?? agg
}

/** The same road as `single`, for a world that needs more than one bucket. */
function fromBuckets(buckets: Bucket[], rolledUp = false): Aggregator {
  const snap: Snapshot = {
    version: 5, buckets, cursors: {}, pending: {}, sessions: {}, attribution: 'none',
    // A roll-up that has already run and keeps no hours at all: every span reaching into the
    // past is then a lower bound, which is what puts the `≈` on a window row.
    rollup: rolledUp
      ? { lastRun: NOW, hourRetentionDays: 0, retentionDays: 400 }
      : { lastRun: 0, hourRetentionDays: 0, retentionDays: 0 },
    firstIngest: NOW - 86_400_000,
  }
  return Aggregator.fromSnapshot(snap, 'none')
}

/** One hour bucket of Claude usage, `n` hours before NOW. */
function hourBucket(hoursAgo: number, over: Partial<Bucket> = {}): Bucket {
  const ms = NOW - hoursAgo * 3_600_000
  return {
    ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'h',
      Math.floor(ms / 3_600_000), dayOf(ms, tcfg)),
    input: 1000, output: 500, requests: 1, outputFinal: 1, ...over,
  }
}

/** One session record with only the fields a test cares about filled in. */
function session(over: Partial<SessionRec>): SessionRec {
  return {
    source: 'claude', sessionId: 's', project: 'p', isSub: false, parent: null,
    firstTs: NOW, lastTs: NOW, models: [], input: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0,
    output: 0, reasoning: 0, requests: 0, outputFinal: 0, lastCacheTtl: null,
    lastCacheWriteTs: null, turnGapsMs: [], ...over,
  }
}

/**
 * 1.14: a hand-built aggregator of per-project buckets and a label table, read as a version 9 snapshot under `project`
 * (the store's road — fromSnapshot checks every key); `names` restores the label table's names (showProjectNames basename).
 */
function projectAgg(buckets: Bucket[], projects: Record<string, { lastTs: number; name?: string; folded?: number }>, names = false): Aggregator {
  return Aggregator.fromSnapshot({
    version: 9, buckets, cursors: {}, pending: {}, sessions: {}, attribution: 'project', projects,
    rollup: { lastRun: 0, hourRetentionDays: 0, retentionDays: 0 },
    firstIngest: NOW - 90 * 86_400_000,
  }, 'project', names)
}

/** An aggregator whose session table is handed in verbatim. */
function withSessions(agg: Aggregator, list: SessionRec[]): Aggregator {
  const out = Object.create(agg) as Aggregator
  out.sessions = () => list
  return out
}

test('the cache hit rate uses each provider’s own denominator', () => {
  const claude = { ...emptyBucket('claude', 'm', false, 'standard', 'd', null, TODAY), input: 100, cacheRead: 900 }
  // Claude reports cache reads next to fresh input: 900 of 1000.
  assert.deepEqual(cacheHitParts(claude), { num: 900, den: 1000 })
  const codex = { ...emptyBucket('codex', 'm', false, 'standard', 'd', null, TODAY), input: 1000, cacheRead: 900 }
  // Codex reports them inside input: 900 of 1000, not of 1900.
  assert.deepEqual(cacheHitParts(codex), { num: 900, den: 1000 })
})

test('a cache that is written and never read shows a negative saving', () => {
  const agg = single({ input: 1000, cacheWrite: 20000, cacheWrite1h: 0, cacheRead: 0, output: 100, requests: 1 })
  const rows = cacheEconomy(ctxOf(agg, { sources: ['claude'] }), range('today'))
  assert.equal(rows.length, 1)
  assert.match(rows[0].savedUsd, /^~-\$/)
  assert.equal(rows[0].hitRate, '0 %')
  assert.match(rows[0].note, /counterfactual/)
})

// 2.1.3 F1 (review R5-2, pinned and changed: "Codex without a write term" → Codex's cache writes are a part of its input
// and billed, so its row subtracts what they cost, as Claude's does, and says so; a Codex row without a write keeps its
// own sentence).
test('cache reads that beat their write cost show a positive saving, Codex\'s writes subtracted as Claude\'s are', () => {
  const claude = single({ input: 1000, cacheWrite: 1000, cacheRead: 500_000, output: 100, requests: 1 })
  const saved = cacheEconomy(ctxOf(claude, { sources: ['claude'] }), range('today'))[0]
  assert.match(saved.savedUsd, /^~\$/)
  const codexOf = (cacheWrite: number): Aggregator => Aggregator.fromSnapshot({
    version: 5,
    buckets: [{ ...emptyBucket('codex', 'gpt-5.3-codex', false, 'standard', 'd', null, TODAY), input: 100_000, cacheRead: 80_000, cacheWrite, output: 500, requests: 1 }],
    cursors: {}, pending: {}, sessions: {}, attribution: 'none',
    rollup: { lastRun: 0, hourRetentionDays: 0, retentionDays: 0 }, firstIngest: NOW,
  }, 'none')
  const codex = cacheEconomy(ctxOf(codexOf(4_000), { sources: ['codex'] }), range('today'))[0]
  // The read discount, 80,000 × ($1.75 − $0.175), less the 4,000 written tokens at gpt-5.3-codex's write rate — its
  // input rate: $0.126 − $0.007.
  assert.equal(codex.savedUsd, '~$0.12')
  assert.match(codex.note, /minus what the writes cost/)
  // Without a write: the read discount alone, and the sentence that no write was billed.
  const plain = cacheEconomy(ctxOf(codexOf(0), { sources: ['codex'] }), range('today'))[0]
  assert.equal(plain.savedUsd, '~$0.13')
  assert.match(plain.note, /no cache write/)
})

test('the cache-economy note is the provider\'s own sentence, asked of its adapter (2.0 §3 A1)', () => {
  const agg = fromBuckets([
    { ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, TODAY), input: 1000, cacheWrite: 1000, cacheRead: 50_000, output: 100, requests: 1 },
    { ...emptyBucket('codex', 'gpt-5.3-codex', false, 'standard', 'd', null, TODAY), input: 10_000, cacheRead: 8_000, output: 500, requests: 1 },
  ])
  const rows = cacheEconomy(ctxOf(agg), range('today'))
  assert.deepEqual(rows.map((r) => r.source), ['claude', 'codex'])
  // The two sentences the card printed before 2.0, unchanged and each with its provider.
  assert.equal(rows[0].note, 'counterfactual: cache reads at the input rate, minus what the writes cost')
  assert.equal(rows[1].note, 'counterfactual: cache reads at the input rate (Codex bills no cache write)')
  for (const r of rows) assert.equal(r.note, adapterFor(r.source).cacheNote())
  // In German too: the keys moved into the registry module and kept their translations.
  const de = JSON.parse(readFileSync(join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  setBundle(de)
  try {
    const german = cacheEconomy(ctxOf(agg), range('today'))
    assert.equal(german[0].note, de['counterfactual: cache reads at the input rate, minus what the writes cost'])
    assert.equal(german[1].note, de['counterfactual: cache reads at the input rate (Codex bills no cache write)'])
    assert.notEqual(german[1].note, rows[1].note)
  } finally {
    setBundle(undefined)
  }
})

test('the blended rate divides the cost by every priced token', () => {
  const agg = single({ input: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, requests: 1 })
  const row = cacheEconomy(ctxOf(agg, { sources: ['claude'] }), range('today'))[0]
  // One million input tokens of a $5/1M model: $5 over 1M tokens is $5 per 1M.
  assert.equal(row.blendedPerM, '~$5.00')
})

test('a fast-mode bucket without a published fast rate is left out of the blend and flagged', () => {
  // One million standard input tokens at $5/1M, plus a million fast-mode tokens whose model
  // publishes no fast rate. Pricing those at the standard rate would halve the blended rate.
  const agg = fromBuckets([
    { ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, TODAY), input: 1_000_000, requests: 1, outputFinal: 1 },
    { ...emptyBucket('claude', 'claude-sonnet-4-6', false, 'fast', 'd', null, TODAY), input: 1_000_000, requests: 1, outputFinal: 1 },
  ])
  const row = cacheEconomy(ctxOf(agg, { sources: ['claude'] }), range('today'))[0]
  assert.equal(row.blendedPerM, '~$5.00')
  assert.equal(row.partial, true)
})

test('the saving stays on the same rate basis as the blended rate', () => {
  const buckets: Bucket[] = [{
    ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, TODAY),
    input: 1000, cacheRead: 1_000_000, requests: 1, outputFinal: 1,
  }]
  const list = cacheEconomy(ctxOf(fromBuckets(buckets), { sources: ['claude'] }), range('today'))[0]
  // A contract discount moves both columns, not just one of them.
  const half = cacheEconomy(
    ctxOf(fromBuckets(buckets), { sources: ['claude'], pricing: { multiplier: 0.5 } }),
    range('today'),
  )[0]
  const value = (t: string): number => Number(t.replace(/[^0-9.]/g, ''))
  assert.ok(value(list.savedUsd) > 0)
  assert.ok(Math.abs(value(half.savedUsd) - value(list.savedUsd) / 2) < 0.01)
  assert.ok(Math.abs(value(half.blendedPerM) - value(list.blendedPerM) / 2) < 0.01)
})

test('an absent denominator is a dash, never a zero percent', () => {
  const agg = new Aggregator()
  const row = totalRow(ctxOf(agg), 'Today', TODAY, TODAY, 'claude')
  assert.equal(row.cacheHit, '–')
  assert.equal(row.usage, '–')
  assert.equal(row.perRequest, '–')
  assert.equal(row.cost, '–')
})

test('heatmap levels come from the quantiles of the active days', () => {
  const h = heatmap(ctxOf(buildAgg()), 'usage', '2026-07-01')
  assert.equal(h.weeks.length, 53)
  for (const w of h.weeks) assert.equal(w.days.length, 7)
  const levels = h.weeks.flatMap((w) => w.days).filter((d) => d.level !== null && d.level > 0)
  assert.ok(levels.length >= 4)
  // The busiest day must land in the top level, the quietest active day must not.
  const sorted = [...levels].sort((a, b) => b.value - a.value)
  assert.equal(sorted[0].level, 4)
  assert.ok((sorted[sorted.length - 1].level ?? 0) < 4)
})

test('days before the first ingest are outside coverage, not zero', () => {
  const h = heatmap(ctxOf(buildAgg()), 'usage', '2026-08-01')
  const before = h.weeks.flatMap((w) => w.days).filter((d) => d.day < '2026-08-01')
  assert.ok(before.length > 0)
  for (const d of before) {
    assert.equal(d.level, null)
    assert.equal(d.text, 'outside coverage')
  }
})

test('streaks count the run that is still alive', () => {
  const h = heatmap(ctxOf(buildAgg()), 'usage', '2026-07-01')
  // The fixture works on 1, 2 and 3 September — three days in a row up to today.
  assert.equal(h.streak, 3)
  assert.ok(h.longestStreak >= 3)
  assert.equal(h.activeDays, 5)
  assert.equal(h.peakDay?.day, TODAY)
})

test('variability stays silent below a week of active days', () => {
  assert.equal(heatmap(ctxOf(buildAgg()), 'usage', '2026-07-01').variability, null)
})

test('the hour profile switches zone without moving the tokens', () => {
  const ctx = ctxOf(buildAgg())
  const local = hours(ctx, range('30d'), 'local')
  const utc = hours(ctx, range('30d'), 'utc')
  const sum = (h: ReturnType<typeof hours>): number => h.profile.reduce((a, b) => a + b.value, 0)
  assert.equal(sum(local), sum(utc))
  // The fixture zone is UTC, so both views agree; the shape is the same array of 24.
  assert.equal(local.profile.length, 24)
  assert.equal(utc.profile.length, 24)
  assert.equal(utc.zone, 'utc')

  const nyCtx = ctxOf(buildAgg(), { tcfg: { ...tcfg, zone: 'America/New_York' } })
  const ny = hours(nyCtx, rangeFor('all', NOW, { ...tcfg, zone: 'America/New_York' }, '2026-07-01'), 'local')
  const nyUtc = hours(nyCtx, rangeFor('all', NOW, { ...tcfg, zone: 'America/New_York' }, '2026-07-01'), 'utc')
  assert.notDeepEqual(ny.profile.map((p) => p.value), nyUtc.profile.map((p) => p.value))
})

test('the hour profile names how many days it stands on', () => {
  const h = hours(ctxOf(buildAgg()), range('30d'), 'local')
  assert.equal(h.days, 4)
  assert.equal(h.peakHour, 9)
  assert.equal(h.note, null)
  assert.equal(h.weekdayLabels[0], 'Mon')
})

/** One hour bucket per day, at the same hour, over `n` consecutive days ending on TODAY. */
function daysOfHourBuckets(n: number, hourOfDay = 10): Bucket[] {
  const out: Bucket[] = []
  for (let i = 0; i < n; i++) {
    const ts = Date.UTC(2026, 8, 3 - i, hourOfDay, 0)
    const day = new Date(ts).toISOString().slice(0, 10)
    out.push({
      ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'h',
        Math.floor(ts / 3_600_000), day),
      input: 10_000, output: 1_000, requests: 1, outputFinal: 1,
    })
  }
  return out
}

test('a weekday × 4-hour cell is drawn from the days it has, and hatched only without one', () => {
  // A week of work at 10:00: one cell per weekday in the 08–12 block, the other 35 empty.
  const grid = hours(ctxOf(fromBuckets(daysOfHourBuckets(7))), range('7d'), 'local').grid
  assert.equal(grid.length, 42)
  const filled = grid.filter((c) => c.value !== null)
  assert.equal(filled.length, 7)
  for (const c of filled) {
    assert.equal(c.block, 2)
    assert.equal(c.samples, 1)
    assert.equal(c.value, 11_000)
  }
  // Every other cell has no day at all behind it — that, and only that, is hatched.
  for (const c of grid.filter((x) => x.value === null)) assert.equal(c.samples, 0)
  assert.equal(new Set(filled.map((c) => c.weekday)).size, 7)
})

test('the grid says how many weeks it stands on, and below three that it is no habit yet — an observation, never a record (1.12 D7)', () => {
  const week = hours(ctxOf(fromBuckets(daysOfHourBuckets(7))), range('7d'), 'local')
  // 1.12 D7 (pinned and changed: "a record, not a habit", and the title's "that it is a record"): "record" is only the
  // Records section's personal best.
  assert.deepEqual(week.basis, { weeks: 1, days: 7, text: 'based on 1 week — a single observation, not a habit' })
  const two = hours(ctxOf(fromBuckets(daysOfHourBuckets(10))), range('30d'), 'local')
  assert.deepEqual(two.basis, { weeks: 2, days: 10, text: 'based on 2 weeks — observations, not yet a habit' })

  // Twenty-two days of usage round up to four weeks — past the point where the picture is
  // allowed to be called a habit, so the qualifier is gone.
  const month = hours(ctxOf(fromBuckets(daysOfHourBuckets(22))), range('30d'), 'local')
  assert.deepEqual(month.basis, { weeks: 4, days: 22, text: 'based on 4 weeks' })

  // Nothing measured is not "0 weeks" of anything.
  const empty = hours(ctxOf(new Aggregator()), range('30d'), 'local')
  assert.deepEqual(empty.basis, { weeks: 0, days: 0, text: 'no day with usage in this range' })
  assert.equal(empty.grid.filter((c) => c.value !== null).length, 0)
})

test('rolled-up buckets are named as missing from the hour profile', () => {
  const agg = single({ input: 1000, output: 100, requests: 1 })
  const h = hours(ctxOf(agg), range('today'), 'local')
  assert.match(String(h.note), /rolled-up/)
  // 1.10 B2 D1: one bucket takes the singular's verbs — "has … is", never "have … are" — and German keeps its sentence.
  assert.equal(h.note, '1 rolled-up bucket in this range has no hour left and is not in the profile')
  const bundle = JSON.parse(readFileSync(join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(bundle)
    assert.equal(hours(ctxOf(agg), range('today'), 'local').note,
      '1 zusammengefasster Bucket in diesem Zeitraum hat keine Stunde mehr und ist nicht im Profil enthalten')
  } finally {
    setBundle(undefined)
  }
})

test('turn P90 needs enough samples, the average does not', () => {
  const sessions = (n: number): SessionRec[] => ([{
    source: 'claude' as Source,
    sessionId: 's1',
    project: 'alpha',
    isSub: false,
    parent: null,
    firstTs: NOW - 3_600_000,
    lastTs: NOW,
    models: ['claude-opus-4-6'],
    input: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, reasoning: 0,
    requests: 0, outputFinal: 0,
    lastCacheTtl: null, lastCacheWriteTs: null,
    turnGapsMs: Array.from({ length: n }, (_, i) => 1000 + i * 10),
  }])
  const agg = buildAgg()
  const withFew = Object.create(agg) as Aggregator
  withFew.sessions = () => sessions(MIN_P90_SAMPLES - 1)
  const few = modelTable(ctxOf(withFew), range('30d'), { key: 'usage', dir: 'desc' }, 20).rows
    .find((r) => r.model === 'claude-opus-4-6')
  assert.ok(few?.turnAvg)
  assert.equal(few?.turnP90, null)

  const withMany = Object.create(agg) as Aggregator
  withMany.sessions = () => sessions(MIN_P90_SAMPLES)
  const many = modelTable(ctxOf(withMany), range('30d'), { key: 'usage', dir: 'desc' }, 20).rows
    .find((r) => r.model === 'claude-opus-4-6')
  assert.ok(many?.turnP90)
})

test('the model table sorts, caps and reports what it hid', () => {
  const ctx = ctxOf(buildAgg())
  const all = modelTable(ctx, range('30d'), { key: 'usage', dir: 'desc' }, 0)
  assert.equal(all.hidden, 0)
  assert.ok(all.rows.length >= 4)
  const desc = all.rows.map((r) => r.usage)
  assert.deepEqual(desc, [...desc].sort((a, b) => b - a))

  const asc = modelTable(ctx, range('30d'), { key: 'usage', dir: 'asc' }, 0).rows.map((r) => r.usage)
  assert.deepEqual(asc, [...desc].sort((a, b) => a - b))

  const capped = modelTable(ctx, range('30d'), { key: 'usage', dir: 'desc' }, 2)
  assert.equal(capped.rows.length, 2)
  assert.equal(capped.hidden, all.rows.length - 2)
})

test('one model’s row is the totals row, column for column', () => {
  const agg = single({
    input: 4000, cacheWrite: 2000, cacheWrite1h: 500, cacheRead: 90_000, output: 3000,
    reasoning: 900, requests: 4, outputFinal: 4,
  })
  const ctx = ctxOf(agg, { sources: ['claude'] })
  const total = totalRow(ctx, 'Today', TODAY, TODAY, 'claude')
  const rows = modelTable(ctx, range('today'), { key: 'usage', dir: 'desc' }, 0).rows
  assert.equal(rows.length, 1)
  const row = rows[0]
  // Every counted column of the totals table, formatted by the same helpers: with one model
  // in the range the two tables are the same numbers, or one of them is wrong.
  for (const key of ['freshInput', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead', 'output',
    'reasoning', 'requests', 'cacheHit', 'perRequest'] as const) {
    assert.equal(row[key], total[key], key)
  }
  assert.equal(row.usageText, total.usage)
  assert.equal(row.costText, total.cost)
  // The raw counts behind the cells, so a sort never has to read "1.2M" back as a number.
  assert.equal(row.freshInputN, 4000)
  assert.equal(row.cacheWrite5mN, 1500)
  assert.equal(row.cacheWrite1hN, 500)
  assert.equal(row.cacheReadN, 90_000)
  assert.equal(row.outputN, 3000)
  assert.equal(row.reasoningN, 900)
  assert.equal(row.requestsN, 4)
  assert.equal(row.perRequestN, row.usage / 4)
})

test('an absent figure is a dash in the model table too, never a zero', () => {
  const agg = single({ input: 1000, output: 100, requests: 1, outputFinal: 1 })
  const row = modelTable(ctxOf(agg, { sources: ['claude'] }), range('today'),
    { key: 'usage', dir: 'desc' }, 0).rows[0]
  assert.equal(row.cacheWrite5m, '–')
  assert.equal(row.cacheWrite1h, '–')
  assert.equal(row.cacheRead, '–')
  assert.equal(row.reasoning, '–')
  assert.equal(row.perRequest, '1.1K')
})

test('the model table sorts on the raw counts of the new columns', () => {
  const buckets: Bucket[] = [
    { ...emptyBucket('claude', 'big-reader', false, 'standard', 'd', null, TODAY), input: 100, cacheRead: 900_000, output: 10, requests: 1, outputFinal: 1 },
    { ...emptyBucket('claude', 'big-writer', false, 'standard', 'd', null, TODAY), input: 100, cacheWrite: 50_000, cacheWrite1h: 40_000, output: 10, requests: 1, outputFinal: 1 },
    { ...emptyBucket('claude', 'big-thinker', false, 'standard', 'd', null, TODAY), input: 100, reasoning: 7000, output: 8000, requests: 2, outputFinal: 2 },
  ]
  const ctx = ctxOf(fromBuckets(buckets), { sources: ['claude'] })
  const first = (key: 'cacheRead' | 'cacheWrite1h' | 'reasoning' | 'perRequest', dir: 'asc' | 'desc'): string =>
    modelTable(ctx, range('today'), { key, dir }, 0).rows[0].model
  assert.equal(first('cacheRead', 'desc'), 'big-reader')
  assert.equal(first('cacheWrite1h', 'desc'), 'big-writer')
  assert.equal(first('reasoning', 'desc'), 'big-thinker')
  // Per request is usage over requests, not usage: the writer's 50K over one request wins.
  assert.equal(first('perRequest', 'desc'), 'big-writer')
  // Ascending puts the same column the other way round; ties keep their alphabetical order.
  const asc = modelTable(ctx, range('today'), { key: 'cacheRead', dir: 'asc' }, 0).rows.map((r) => r.model)
  assert.equal(asc[asc.length - 1], 'big-reader')
  assert.deepEqual(asc.slice(0, 2), ['big-thinker', 'big-writer'])
})

test('the hit-rate sort follows the share it was formatted from, not the digits in the cell', () => {
  // Reading a percentage back out of its own cell means parsing the reader's digit grouping,
  // and that grouping is not the same in every language. The row carries the share itself.
  const buckets: Bucket[] = [
    // 900_000 of 900_100 input read from the cache — the highest hit rate here.
    { ...emptyBucket('claude', 'hot', false, 'standard', 'd', null, TODAY), input: 100, cacheRead: 900_000, output: 10, requests: 1, outputFinal: 1 },
    // Half its input from the cache.
    { ...emptyBucket('claude', 'warm', false, 'standard', 'd', null, TODAY), input: 1000, cacheRead: 1000, output: 10, requests: 1, outputFinal: 1 },
    // No cache read at all, but input to divide by: a real 0 %.
    { ...emptyBucket('claude', 'cold', false, 'standard', 'd', null, TODAY), input: 1000, output: 10, requests: 1, outputFinal: 1 },
    // No input at all: no denominator, so the cell is a dash and the row sorts below zero.
    { ...emptyBucket('claude', 'blank', false, 'standard', 'd', null, TODAY), output: 10, requests: 1, outputFinal: 1 },
  ]
  const ctx = ctxOf(fromBuckets(buckets), { sources: ['claude'] })
  const order = (dir: 'asc' | 'desc'): string[] =>
    modelTable(ctx, range('today'), { key: 'cacheHit', dir }, 0).rows.map((r) => r.model)
  assert.deepEqual(order('desc'), ['hot', 'warm', 'cold', 'blank'])
  assert.deepEqual(order('asc'), ['blank', 'cold', 'warm', 'hot'])
  const rows = modelTable(ctx, range('today'), { key: 'cacheHit', dir: 'desc' }, 0).rows
  assert.equal(rows[3].cacheHit, '–')
  assert.equal(rows[3].cacheHitN, -1)
  assert.equal(rows[1].cacheHit, '50 %')
  assert.equal(rows[1].cacheHitN, 0.5)
})

test('a model without a price is marked, not costed', () => {
  const row = modelTable(ctxOf(buildAgg()), range('30d'), { key: 'usage', dir: 'desc' }, 0).rows
    .find((r) => r.model === 'claude-experimental-x')
  assert.equal(row?.priced, 'none')
  assert.equal(row?.price, 'no price on file')
  assert.equal(row?.costText, '–')
})

test('a fast-mode row is not labelled with rates that were never applied to it', () => {
  const agg = fromBuckets([{
    ...emptyBucket('claude', 'claude-sonnet-4-6', false, 'fast', 'd', null, TODAY),
    input: 1_000_000, output: 500_000, requests: 1, outputFinal: 1,
  }])
  const row = modelTable(ctxOf(agg), range('today'), { key: 'usage', dir: 'desc' }, 0).rows[0]
  assert.equal(row.tier, 'fast')
  assert.equal(row.costText, '–')
  assert.equal(row.priced, 'none')
  assert.equal(row.price, 'fast rate unknown — no rate on file for this tier')
  assert.doesNotMatch(row.price, /per 1M/)
})

test('the price column names the date the list price was checked', () => {
  const row = modelTable(ctxOf(buildAgg()), range('30d'), { key: 'usage', dir: 'desc' }, 0).rows
    .find((r) => r.model === 'claude-opus-4-6')
  assert.match(String(row?.price), /per 1M, list as of \d{4}-\d{2}-\d{2}/)
})

test('the month projection stays silent below five active days and speaks above it', () => {
  const quiet = calendar(ctxOf(buildAgg())).thisMonth
  assert.equal(quiet.projection, null)
  assert.equal(quiet.projectionBasis, null)

  // Five active days in a month that still has days left to project over.
  const buckets: Bucket[] = []
  for (let d = 1; d <= 5; d++) {
    buckets.push({
      ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, `2026-09-0${d}`),
      input: 200_000, output: 10_000, requests: 4, outputFinal: 4,
    })
  }
  const agg = Aggregator.fromSnapshot({
    version: 5, buckets, cursors: {}, pending: {}, sessions: {}, attribution: 'none',
    rollup: { lastRun: 0, hourRetentionDays: 0, retentionDays: 0 }, firstIngest: Date.UTC(2026, 8, 1),
  }, 'none')
  // Twenty days into the month: five active days, and days left to project over.
  const loud = calendar(ctxOf(agg, { now: Date.UTC(2026, 8, 20, 12, 0, 0) })).thisMonth
  assert.ok(loud.projection?.startsWith('~$'))
  assert.match(String(loud.projectionBasis), /^so far \$.* · Avg \$.*\/day · \d+ days left$/)
})

/** Five active days in a month that still has days left to project over. */
function fiveActiveDays(): Aggregator {
  const buckets: Bucket[] = []
  for (let d = 1; d <= 5; d++) {
    buckets.push({
      ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, `2026-09-0${d}`),
      input: 200_000, output: 10_000, requests: 4, outputFinal: 4,
    })
  }
  return Aggregator.fromSnapshot({
    version: 5, buckets, cursors: {}, pending: {}, sessions: {}, attribution: 'none',
    rollup: { lastRun: 0, hourRetentionDays: 0, retentionDays: 0 }, firstIngest: Date.UTC(2026, 8, 1),
  }, 'none')
}

test('the month card and any other period are projected by one implementation', () => {
  const ctx = ctxOf(fiveActiveDays(), { now: Date.UTC(2026, 8, 20, 12, 0, 0) })
  const card = calendar(ctx).thisMonth
  const p = projectPeriod(ctx, '2026-09-01', '2026-09-20', '2026-09-30')
  assert.equal(p.projection, card.projection)
  assert.equal(p.projectionBasis, card.projectionBasis)
  // The card prints the text; a budget row needs the same figure as a number.
  assert.equal(p.remaining, 10)
  assert.ok(p.total !== null && p.perDay !== null)
  assert.ok(Math.abs((p.total ?? 0) - ((p.perDay ?? 0) * 30)) < 0.01)
})

test('a token projection does not wait for the cost switch, a cost projection does', () => {
  const ctx = ctxOf(fiveActiveDays(), { now: Date.UTC(2026, 8, 20, 12, 0, 0), showCost: false })
  assert.deepEqual(projectPeriod(ctx, '2026-09-01', '2026-09-20', '2026-09-30'),
    { projection: null, projectionBasis: null, total: null, perDay: null, remaining: 0 })
  const usage = projectPeriod(ctx, '2026-09-01', '2026-09-20', '2026-09-30', 'usage')
  // Five days of 210K billable tokens, spread over twenty elapsed days and thirty days total.
  assert.equal(usage.total, 1_575_000)
  assert.equal(usage.projection, '~1.6M')
  assert.equal(usage.projectionBasis, 'so far 1.1M · Avg 52.5K/day · 10 days left')
})

test('a period projection stays silent below five active days and on the last day', () => {
  const quiet = projectPeriod(ctxOf(buildAgg()), '2026-09-01', TODAY, '2026-09-30')
  assert.equal(quiet.projection, null)
  assert.equal(quiet.total, null)
  // Nothing left to project over is not a projection of zero.
  const ctx = ctxOf(fiveActiveDays(), { now: Date.UTC(2026, 8, 30, 12, 0, 0) })
  assert.equal(projectPeriod(ctx, '2026-09-01', '2026-09-30', '2026-09-30').projection, null)
})

test('the plan factor appears only when a plan price was stated', () => {
  const ctx = ctxOf(buildAgg())
  assert.deepEqual(planFactors(ctx, {}), [])
  const rows = planFactors(ctx, { claude: 100 })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].source, 'claude')
  assert.match(rows[0].text, /API equivalent this month ÷ \$100\.00 plan = /)
  assert.equal(rows[0].partial, true)
})

test('the plan price keeps its cents so two plans cannot look like two currencies', () => {
  // One million input tokens of a $5/1M model: exactly $5 of hypothetical API cost.
  const ctx = ctxOf(single({ input: 1_000_000, requests: 1, outputFinal: 1 }), { sources: ['claude'] })
  // $200 keeps its cents here although `usd` would drop them — otherwise the Opus plan reads
  // "$200" one line above the Codex plan's "$20.00" and the two look unrelated.
  assert.equal(
    planFactors(ctx, { claude: 200 })[0].text,
    '~$5.00 API equivalent this month ÷ $200.00 plan = ×0.03',
  )
  assert.equal(
    planFactors(ctx, { claude: 20 })[0].text,
    '~$5.00 API equivalent this month ÷ $20.00 plan = ×0.3',
  )
  // The "no usage yet" sentence names the plan the same way.
  const idle = ctxOf(single({ requests: 0 }), { sources: ['claude'] })
  assert.equal(
    planFactors(idle, { claude: 200 })[0].text,
    'no priced usage this month against the $200.00 plan',
  )
})

test('the month cost in the plan sentence follows the same rule as every other cost', () => {
  // Thirty million input tokens of a $5/1M model: $150, i.e. over the $100 line where `usd`
  // drops the cents. The plan sentence sits directly under the month projection's "so far
  // …", so the same month must not be $150 there and $150.00 here.
  const ctx = ctxOf(single({ input: 30_000_000, requests: 1, outputFinal: 1 }), { sources: ['claude'] })
  assert.equal(
    planFactors(ctx, { claude: 200 })[0].text,
    '~$150 API equivalent this month ÷ $200.00 plan = ×0.8',
  )
  assert.equal(planFactors(ctx, { claude: 200 })[0].text.split(' API')[0], `~${usd(150)}`)
})

test('the plan factor never rounds a month of usage down to ×0.0', () => {
  const ctx = ctxOf(single({ input: 1_000_000, requests: 1, outputFinal: 1 }), { sources: ['claude'] })
  // Two decimals below 0.1, one from 0.1 up — and a bound below a hundredth, because
  // "×0.0" would state that this month cost nothing against the plan.
  const factor = (plan: number): string => String(planFactors(ctx, { claude: plan })[0].text.split('= ')[1])
  assert.equal(factor(5000), '<×0.01')
  assert.equal(factor(500), '×0.01')
  assert.equal(factor(200), '×0.03')
  assert.equal(factor(50), '×0.1')
  assert.equal(factor(4), '×1.3')
  for (const plan of [5000, 500, 200, 100, 50, 20, 4]) {
    assert.notEqual(factor(plan), '×0.0')
  }
})

test('the totals table never shows two rows with the same label', () => {
  const ctx = ctxOf(buildAgg())
  for (const preset of ['today', '7d', '30d', 'all'] as const) {
    const r = rangeFor(preset, NOW, tcfg, '2026-07-01')
    const rows = totalsFor(ctx, 'claude', r, null, '2026-07-01')
    const labels = rows.map((row) => row.label)
    assert.equal(new Set(labels).size, labels.length, `duplicate label for ${preset}`)
  }
  // The selected range *is* the fixed row, so the fixed one is dropped rather than printed
  // twice, and the numbers stay where the reader expects them. Six calendar rows plus the
  // two window rows every table carries.
  const thirty = totalsFor(ctx, 'claude', rangeFor('30d', NOW, tcfg), null, '2026-07-01')
  assert.equal(thirty.length, 6 + 2)
  assert.equal(thirty[0].label, 'Last 30 days')
  assert.equal(thirty.filter((row) => row.label === 'Last 30 days').length, 1)

  // A range of its own keeps every fixed row for comparison.
  const custom = totalsFor(
    ctx, 'claude', rangeFor({ from: '2026-08-01', to: '2026-08-15' }, NOW, tcfg), null, '2026-07-01',
  )
  assert.equal(custom.length, 6 + 1 + 2)
  assert.equal(custom[0].label, '2026-08-01 → 2026-08-15')
})

test('the totals table leads its fixed rows with the two running windows', () => {
  // Two hours of usage, one of them inside the reported five-hour window, both inside the week.
  const ctx = ctxOf(fromBuckets([hourBucket(1), hourBucket(20)]), { sources: ['claude'] })
  const windows = [
    { id: 'session:300', label: '5 h', resetsAt: NOW + 2 * 3_600_000, windowMinutes: 300 },
    { id: 'weekly_all:10080', label: '7 d', resetsAt: NOW + 3 * 86_400_000, windowMinutes: 10080 },
  ]
  const rows = totalsFor(ctx, 'claude', range('30d'), null, '2026-07-01', false, windows)
  // Directly above 'Today': the spans a reader checks against the quota cards, then the calendar.
  const labels = rows.map((r) => r.label)
  assert.deepEqual(labels.slice(1, 4), ['Current 5 h window', 'Current 7 d window', 'Today'])

  const five = rows[1]
  // The window opened three hours ago, so only the newer of the two hours is in it.
  assert.equal(five.usage, '1.5K')
  assert.equal(five.requests, '1')
  assert.equal(five.approx, false)
  assert.equal(five.spanText, '09:00 → now')
  const week = rows[2]
  assert.equal(week.usage, '3K')
  assert.equal(week.requests, '2')
  // A span that started on an earlier day names the day, so the clock time is not ambiguous.
  assert.equal(week.spanText, '2026-08-30 12:00 → now')
})

test('a provider that reports no window of that length gets a trailing span, named as one', () => {
  const ctx = ctxOf(fromBuckets([hourBucket(1)]), { sources: ['claude'] })
  const rows = totalsFor(ctx, 'claude', range('30d'), null, '2026-07-01')
  assert.deepEqual(rows.slice(1, 3).map((r) => r.label), ['Last 5 h', 'Last 7 d'])
  assert.equal(rows[1].spanText, '07:00 → now')
  // A reported window without a reset time is not a window we can bound, so it falls back too.
  const noReset = totalsFor(ctx, 'claude', range('30d'), null, '2026-07-01', false,
    [{ id: 'session:300', label: '5 h', resetsAt: null, windowMinutes: 300 }])
  assert.equal(noReset[1].label, 'Last 5 h')
})

test('a window row is bounded by the length the provider reported, not by the nominal span', () => {
  // The match tolerates a minute of drift either way, so a window reported as 301 minutes is
  // still the 5 h row — but the row is summed over the window that was reported. Hour buckets
  // are rounded outward, so that minute decides a whole bucket: 08:00 lies inside
  // [08:59, 14:00) and outside the nominal [09:00, 14:00).
  const ctx = ctxOf(fromBuckets([hourBucket(4), hourBucket(1)]), { sources: ['claude'] })
  const reported = (windowMinutes: number) => totalsFor(
    ctx, 'claude', range('30d'), null, '2026-07-01', false,
    [{ id: 'session:300', label: '5 h', resetsAt: NOW + 2 * 3_600_000, windowMinutes }],
  )[1]
  assert.equal(reported(301).label, 'Current 5 h window')
  assert.equal(reported(301).spanText, '08:59 → now')
  assert.equal(reported(301).usage, '3K')
  // The nominal span still names the row and still decides which row it is.
  assert.equal(reported(300).spanText, '09:00 → now')
  assert.equal(reported(300).usage, '1.5K')
})

test('a window row whose oldest hours are rolled up marks every figure it prints', () => {
  const ctx = ctxOf(fromBuckets([hourBucket(1)], true), { sources: ['claude'] })
  const rows = totalsFor(ctx, 'claude', range('30d'), null, '2026-07-01')
  const five = rows[1]
  assert.equal(five.approx, true)
  assert.equal(five.usage, '≈1.5K')
  assert.equal(five.requests, '≈1')
  assert.equal(five.output, '≈500')
  assert.equal(five.cacheHit, '≈0 %')
  // The cost keeps the single mark it already carries: `~` says an API cost is an estimate
  // whatever the span, and a second glyph in front of it would put two caveats with two
  // meanings on one figure. That the row is a lower bound is said by every other cell.
  assert.equal(five.cost.startsWith('~'), true, five.cost)
  assert.equal(five.cost.indexOf('≈'), -1, five.cost)
  // A day-bounded row is summed from the day buckets, which the roll-up does not touch.
  const today = rows.find((r) => r.label === 'Today')
  assert.equal(today?.approx, false)
  assert.equal(today?.usage.startsWith('≈'), false)
})

test('2.0 P8: a rolled-up span with nothing counted is no lower bound — every cell a dash, no ≈, no note asked for (a provider without data, Gemini CLI\'s table for a reader without it), while the same span with a figure is one', () => {
  const ctx = ctxOf(fromBuckets([hourBucket(1)], true), { sources: ['claude', 'codex'] })
  const empty = totalsFor(ctx, 'codex', range('30d'), null, '2026-07-01')
  const five = empty[1]
  assert.equal(five.usage, '–')
  assert.equal(five.requests, '–')
  assert.equal(five.approx, false)
  assert.equal(empty.some((r) => r.approx), false, JSON.stringify(empty.map((r) => [r.label, r.usage, r.approx])))
  // The provider with a figure in the same rolled-up span keeps its mark.
  const full = totalsFor(ctx, 'claude', range('30d'), null, '2026-07-01')
  assert.equal(full[1].approx, true)
  assert.equal(full[1].usage, '≈1.5K')
})

test('an unused window is a measured zero, printed like every other row', () => {
  const ctx = ctxOf(fromBuckets([]), { sources: ['claude'] })
  const rows = totalsFor(ctx, 'claude', range('30d'), null, '2026-07-01')
  assert.equal(rows[1].label, 'Last 5 h')
  // Absence is a dash here as everywhere; what matters is that the row exists at all.
  assert.equal(rows[1].usage, '–')
  assert.equal(rows[1].approx, false)
})

test('a calendar row carries its own span as the tooltip text', () => {
  const ctx = ctxOf(buildAgg())
  const rows = totalsFor(ctx, 'claude', range('30d'), null, '2026-07-01')
  const today = rows.find((r) => r.label === 'Today')
  assert.equal(today?.spanText, TODAY)
  const week = rows.find((r) => r.label === 'Last 7 days')
  assert.equal(week?.spanText, '2026-08-28 → 2026-09-03')
})

test('a selected range that only shares a label with a fixed row says which one it is', () => {
  const ctx = ctxOf(buildAgg())
  // "All time" over a first day the fixed row does not use: two different spans, so both
  // rows stay and the selected one is named rather than silently shadowing the other.
  const rows = totalsFor(ctx, 'claude', rangeFor('all', NOW, tcfg, '2026-08-01'), null, '2026-07-01')
  assert.equal(rows[0].label, 'Selected range (All time)')
  assert.equal(rows[0].from, '2026-08-01')
  assert.equal(rows.filter((r) => r.label === 'All time').length, 1)
  assert.equal(rows.find((r) => r.label === 'All time')?.from, '2026-07-01')
})

test('the chart condenses to weekly bars beyond four months', () => {
  const ctx = ctxOf(buildAgg())
  const short = chart(ctx, range('30d'), 'usage')
  assert.equal(short.weekly, false)
  assert.equal(short.days.length, 30)
  assert.equal(short.ticks.length, 4)
  assert.ok(short.max >= Math.max(...short.series.flatMap((s) => s.values)))

  const long = chart(ctx, { from: '2026-01-01', to: TODAY, label: 'long', preset: 'custom' }, 'usage')
  assert.equal(long.weekly, true)
  assert.ok(long.days.length < 60)
  const sum = (values: number[][]): number => values.flat().reduce((a, b) => a + b, 0)
  assert.equal(
    sum(long.series.map((s) => s.values)),
    sum(chart(ctx, { from: '2026-01-01', to: TODAY, label: 'l', preset: 'custom' }, 'usage').series.map((s) => s.values)),
  )
})

test('the chart stacks every column by model, one band per provider and model', () => {
  const ctx = ctxOf(buildAgg())
  const r = range('30d')
  const c = chart(ctx, r, 'usage')
  // A stack is a partition of each provider's own series: splitting the column by model may
  // not move a single token, so a provider's bands sum to what its own filter counts.
  for (const source of ['claude', 'codex'] as const) {
    const own = ctx.agg.series(c.days, tcfg, { source }, 'usage', ctx.pricing)
    const bands = c.series.filter((x) => x.source === source)
    assert.ok(bands.length > 0, source)
    for (let i = 0; i < c.days.length; i++) {
      assert.equal(bands.reduce((sum, x) => sum + x.values[i], 0), own[i], `${source} ${c.days[i]}`)
    }
  }
  // The key names the provider and the model, the label the model alone, and every band
  // belongs to exactly one provider.
  for (const s of c.series) {
    assert.equal(s.key, `${s.source}:${s.label}`)
    assert.equal(s.values.every((v) => Number.isFinite(v)), true)
  }
  assert.ok(c.series.some((x) => x.key === 'claude:claude-opus-4-6'), JSON.stringify(c.series.map((x) => x.key)))
  assert.ok(c.series.some((x) => x.key === 'codex:gpt-5.3-codex'))
  // Claude's bands first, then Codex's; within a provider largest first, ranked from 0.
  const sources = c.series.map((x) => x.source)
  assert.ok(sources.lastIndexOf('claude') < sources.indexOf('codex'), sources.join(','))
  for (const source of ['claude', 'codex'] as const) {
    const bands = c.series.filter((x) => x.source === source)
    const totals = bands.map((x) => x.values.reduce((a, b) => a + b, 0))
    assert.deepEqual(totals, [...totals].sort((a, b) => b - a))
    assert.deepEqual(bands.map((x) => x.rank), bands.map((_, i) => i))
  }
  // Three Claude models and one Codex model, so nothing is folded away yet.
  assert.equal(c.series.some((x) => x.rank === 'other'), false)
  // The style is the setting's word, carried for the view; the default is the pattern.
  assert.equal(c.modelStyle, 'pattern')
  assert.equal(chart(ctx, r, 'usage', 'both').modelStyle, 'both')
  assert.equal('stack' in c, false)
})

test('an hour bucket lands on the day its own zone puts it on, however often it is asked', () => {
  // Placing an hour in a zone costs an Intl format, and one rebuild asks it of every bucket
  // several times over, so the answer is remembered — keyed by the zone and by the hour a
  // day begins at. Both have to invalidate it, or a changed setting would be answered out of
  // the old table for the rest of the session.
  const b = hourBucket(10) // 2026-09-03 02:00 UTC
  assert.equal(dayOfBucket(b, tcfg), '2026-09-03')
  assert.equal(dayOfBucket(b, { ...tcfg, zone: 'America/New_York' }), '2026-09-02')
  assert.equal(dayOfBucket(b, { ...tcfg, dayBoundaryHour: 4 }), '2026-09-02')
  assert.equal(dayOfBucket(b, tcfg), '2026-09-03')
  // A day bucket carries its day, and a month bucket is placed on its first day.
  assert.equal(dayOfBucket({ ...b, res: 'd', hour: null, day: '2026-08-01' }, tcfg), '2026-08-01')
  assert.equal(dayOfBucket({ ...b, res: 'm', hour: null, day: '2026-08' }, tcfg), '2026-08-01')
})

test('the day of an hour bucket is dayOfHour\'s: 5000 hours × ten zones × boundary hours 0, 4, 23, asked a setting at a time and with the zone and the boundary changed between calls (1.9 L-7)', () => {
  // The memo keeps the answers of one zone and one boundary hour and compares the two fields as they
  // are (no key string per bucket): a change of either empties it. Held to dayOfHour with the
  // calendar-parts memo off as well, so no memo stands behind the answers it is held to.
  const zones = [
    'system', 'UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Kathmandu', 'Australia/Lord_Howe', 'America/St_Johns',
    'Pacific/Chatham', 'Asia/Kolkata', 'America/Sao_Paulo',
  ]
  const boundaries = [0, 4, 23]
  const cfgs: TimeConfig[][] = zones.map((zone) => boundaries.map((dayBoundaryHour) => ({ ...tcfg, zone, dayBoundaryHour })))
  // 5000 distinct hours of 2000–2099, drawn by a seeded generator (mulberry32), so every run asks the same.
  let seed = 0x1907 >>> 0
  const draw = (): number => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296
  }
  const from = Date.UTC(2000, 0, 1) / 3_600_000
  const span = Date.UTC(2100, 0, 1) / 3_600_000 - from
  const hours = new Set<number>()
  while (hours.size < 5000) hours.add(from + Math.floor(draw() * span))
  const buckets = [...hours].map((h) => ({ ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'h', h, '2000-01-01') }))
  const want: string[][][] = []
  try {
    resetTimeMemos(false)
    for (const row of cfgs) want.push(row.map((c) => buckets.map((b) => dayOfHour(b.hour!, c))))
  } finally {
    resetTimeMemos()
  }
  // A setting at a time — every hour, then every hour again from the memo — zone by zone, the boundary
  // changing alone inside a zone.
  cfgs.forEach((row, z) => row.forEach((c, k) => {
    for (const pass of ['cold', 'warm']) {
      buckets.forEach((b, i) => assert.equal(dayOfBucket(b, c), want[z][k][i], `${pass} ${c.zone}, boundary ${c.dayBoundaryHour}: hour ${b.hour}`))
    }
  }))
  // Then the setting changed between two calls: one hour after another, every setting in turn and each
  // asked twice (the second from the memo) — zone by zone for one hour, boundary by boundary for the next,
  // so a call right after the boundary changed alone, the zone alone and both is each asked many times.
  let boundaryAlone = 0
  let zoneAlone = 0
  let last: TimeConfig | null = null
  buckets.forEach((b, i) => {
    const steps: Array<[number, number]> = []
    if (i % 2 === 0) zones.forEach((_, z) => boundaries.forEach((_, k) => steps.push([z, k])))
    else boundaries.forEach((_, k) => zones.forEach((_, z) => steps.push([z, k])))
    for (const [z, k] of steps) {
      const c = cfgs[z][k]
      if (last && last.zone === c.zone && last.dayBoundaryHour !== c.dayBoundaryHour) boundaryAlone++
      if (last && last.zone !== c.zone && last.dayBoundaryHour === c.dayBoundaryHour) zoneAlone++
      last = c
      assert.equal(dayOfBucket(b, c), want[z][k][i], `${c.zone}, boundary ${c.dayBoundaryHour}: hour ${b.hour}, right after a change`)
      assert.equal(dayOfBucket(b, c), want[z][k][i], `${c.zone}, boundary ${c.dayBoundaryHour}: hour ${b.hour}, asked again`)
    }
  })
  assert.ok(boundaryAlone > 10_000 && zoneAlone > 10_000, `${boundaryAlone} boundary-only and ${zoneAlone} zone-only changes`)
  // The hours do fall on other days under other settings — the test can tell a stale answer from a right one.
  const differ = buckets.filter((_, i) => want[2][0][i] !== want[2][1][i]).length
  assert.ok(differ > 500, `only ${differ} hours move between Berlin's boundary 0 and 4`)
})

test('a band is the same figure however it was summed, in every metric', () => {
  // The bands are grouped out of the buckets in one pass; the aggregator answers the same
  // question per provider with a pass of its own. Splitting a column by model may not move a
  // token or a cent, so the two have to agree in every metric the chart offers.
  const ctx = ctxOf(buildAgg())
  const r = range('30d')
  for (const metric of ['usage', 'output', 'cacheRead', 'requests', 'reasoning', 'cost'] as const) {
    const c = chart(ctx, r, metric)
    for (const source of ['claude', 'codex'] as const) {
      const own = ctx.agg.series(c.days, tcfg, { source }, metric, ctx.pricing)
      const bands = c.series.filter((x) => x.source === source)
      for (let i = 0; i < c.days.length; i++) {
        const sum = bands.reduce((t, x) => t + x.values[i], 0)
        assert.ok(Math.abs(sum - own[i]) < 1e-9, `${metric} ${source} ${c.days[i]}: ${sum} vs ${own[i]}`)
      }
    }
  }
})

test('a model used under both providers is two bands, one per provider', () => {
  const buckets = [
    { ...emptyBucket('claude', 'shared-model', false, 'standard' as const, 'd' as const, null, TODAY), output: 70, requests: 1 },
    { ...emptyBucket('codex', 'shared-model', false, 'standard' as const, 'd' as const, null, TODAY), output: 30, requests: 1 },
  ]
  const c = chart(ctxOf(fromBuckets(buckets)), range('today'), 'usage')
  assert.deepEqual(c.series.map((x) => [x.key, x.label, x.source, x.rank]), [
    ['claude:shared-model', 'shared-model', 'claude', 0],
    ['codex:shared-model', 'shared-model', 'codex', 0],
  ])
  assert.equal(c.series[0].values.reduce((a, b) => a + b, 0), 70)
  assert.equal(c.series[1].values.reduce((a, b) => a + b, 0), 30)
})

test('beyond five models a provider folds the rest into its own other band, never dropped', () => {
  // Eight Claude models and two Codex models on one day, each smaller than the one before.
  const claude = Array.from({ length: 8 }, (_, i) => ({
    ...emptyBucket('claude', `m${i}`, false, 'standard' as const, 'd' as const, null, TODAY),
    output: 100 - i * 10,
    requests: 1,
  }))
  const codex = Array.from({ length: 2 }, (_, i) => ({
    ...emptyBucket('codex', `x${i}`, false, 'standard' as const, 'd' as const, null, TODAY),
    output: 20 - i * 5,
    requests: 1,
  }))
  const r = range('today')
  const c = chart(ctxOf(fromBuckets([...claude, ...codex])), r, 'usage')
  assert.equal(CHART_MODEL_SERIES_PER_PROVIDER, 5)
  assert.deepEqual(c.series.map((x) => x.key), [
    'claude:m0', 'claude:m1', 'claude:m2', 'claude:m3', 'claude:m4', 'claude:other', 'codex:x0', 'codex:x1',
  ])
  assert.deepEqual(c.series.map((x) => x.rank), [0, 1, 2, 3, 4, 'other', 0, 1])
  const other = c.series[5]
  assert.equal(other.label, 'other')
  // The fold is the provider's own: it names Claude, and Codex, with two models, has none.
  assert.equal(other.source, 'claude')
  // 50 + 40 + 30 = the three models the top five left over.
  assert.equal(other.values.reduce((a, b) => a + b, 0), 120)
  const sum = c.series.reduce((t, x) => t + x.values.reduce((a, b) => a + b, 0), 0)
  assert.equal(sum, 100 + 90 + 80 + 70 + 60 + 120 + 20 + 15)
  // Under a Codex-only filter the ranks start from 0 again: they are per provider.
  const only = chart(ctxOf(fromBuckets([...claude, ...codex]), { sources: ['codex'] }), r, 'usage')
  assert.deepEqual(only.series.map((x) => [x.key, x.rank]), [['codex:x0', 0], ['codex:x1', 1]])
})

test('the bands come in registry order, whatever order the provider switch lists the providers in', () => {
  const c = chart(ctxOf(buildAgg(), { sources: ['codex', 'claude'] }), range('30d'), 'usage')
  assert.equal(c.series[0].source, 'claude')
  assert.equal(c.series[c.series.length - 1].source, 'codex')
})

test('a model with nothing in the selected metric is no band and no colour', () => {
  const buckets = [
    { ...emptyBucket('claude', 'thinker', false, 'standard' as const, 'd' as const, null, TODAY), output: 50, reasoning: 40, requests: 1 },
    { ...emptyBucket('claude', 'quiet', false, 'standard' as const, 'd' as const, null, TODAY), output: 50, reasoning: 0, requests: 1 },
  ]
  const ctx = ctxOf(fromBuckets(buckets), { sources: ['claude'] })
  const c = chart(ctx, range('today'), 'reasoning')
  assert.deepEqual(c.series.map((x) => x.key), ['claude:thinker'])
})

test('the weekly condensation keeps the model bands it was given', () => {
  const ctx = ctxOf(buildAgg())
  const long = { from: '2026-01-01', to: TODAY, label: 'long', preset: 'custom' as const }
  const weekly = chart(ctx, long, 'usage')
  assert.equal(weekly.weekly, true)
  assert.equal(weekly.series.every((x) => x.values.length === weekly.days.length), true)
  assert.equal(weekly.series.every((x) => x.key === `${x.source}:${x.label}`), true)
  // Condensing the days into weeks moves nothing: a provider's weekly bands still sum to the
  // provider's own series over the same days.
  const days = daysBetween(long.from, long.to)
  for (const source of ['claude', 'codex'] as const) {
    const own = ctx.agg.series(days, tcfg, { source }, 'usage', ctx.pricing).reduce((a, b) => a + b, 0)
    const bands = weekly.series.filter((x) => x.source === source)
    assert.equal(bands.reduce((t, x) => t + x.values.reduce((a, b) => a + b, 0), 0), own, source)
  }
})

/**
 * 1.6 O2: a world with both parts under both providers — main sessions and subagents of Claude,
 * main threads and forks of Codex — over three days and two models each, so the split and the
 * model split group the very same buckets two different ways.
 */
function splitWorld(): Bucket[] {
  const days = [addDays(TODAY, -2), addDays(TODAY, -1), TODAY]
  const out: Bucket[] = []
  days.forEach((day, d) => {
    for (const [source, models] of [['claude', ['claude-opus-4-6', 'claude-haiku-4-5']], ['codex', ['gpt-5.3-codex', 'gpt-5.3-codex-mini']]] as const) {
      models.forEach((model, m) => {
        for (const isSub of [false, true]) {
          // Day 0 has no Codex fork at all, and the Claude subagents write Haiku only.
          if (isSub && source === 'codex' && d === 0) continue
          if (isSub && source === 'claude' && m === 0) continue
          const k = (d + 1) * (m + 1) * (isSub ? 3 : 7)
          out.push({
            ...emptyBucket(source, model, isSub, 'standard', 'd', null, day),
            input: 100 * k, cacheWrite: 20 * k, cacheRead: 900 * k, output: 40 * k, reasoning: 5 * k,
            requests: k, outputFinal: k,
          })
        }
      })
    }
  })
  return out
}

test('split by main session and subagent, a column is two bands per provider that sum to the unsplit column, day by day and in every metric (1.6 O2)', () => {
  const ctx = ctxOf(fromBuckets(splitWorld()))
  const r = range('7d')
  const byModel = chart(ctx, r, 'usage')
  const split = chart(ctx, r, 'usage', 'pattern', 'agents')
  // What the chart was split into travels with it; the default is the models.
  assert.equal(byModel.split, 'model')
  assert.equal(split.split, 'agents')
  assert.equal(chart(ctx, r, 'usage', 'pattern', 'something' as never).split, 'model')
  // Two bands per provider, main sessions first — the plain hue, rank 0 — then the subagents,
  // rank 1; each label names its provider, the legend of the split having no provider headings.
  assert.deepEqual(split.series.map((s) => [s.key, s.label, s.source, s.rank]), [
    ['claude:main', 'Claude Code · main sessions', 'claude', 0],
    ['claude:sub', 'Claude Code · subagents', 'claude', 1],
    ['codex:main', 'Codex · main sessions', 'codex', 0],
    ['codex:sub', 'Codex · subagents', 'codex', 1],
  ])
  // Same days, same labels, same axis: only the bands inside a column differ.
  assert.deepEqual([split.days, split.labels, split.max, split.ticks, split.weekly],
    [byModel.days, byModel.labels, byModel.max, byModel.ticks, byModel.weekly])
  const sum = (series: typeof split.series, i: number, source?: string): number =>
    series.filter((s) => source === undefined || s.source === source).reduce((t, s) => t + s.values[i], 0)
  for (const metric of ['usage', 'output', 'cacheRead', 'requests', 'reasoning', 'cost'] as const) {
    const m = chart(ctx, r, metric)
    const a = chart(ctx, r, metric, 'pattern', 'agents')
    for (let i = 0; i < m.days.length; i++) {
      for (const source of [undefined, 'claude', 'codex']) {
        assert.ok(Math.abs(sum(a.series, i, source) - sum(m.series, i, source)) < 1e-9,
          `${metric} ${source ?? 'all'} ${m.days[i]}: ${sum(a.series, i, source)} vs ${sum(m.series, i, source)}`)
      }
    }
  }
  // The subagents' band is exactly the isSub buckets of its provider, the main sessions' the rest.
  const day = split.days.indexOf(TODAY)
  const want = (source: Source, isSub: boolean): number => splitWorld()
    .filter((b) => b.source === source && b.isSub === isSub && b.day === TODAY).reduce((t, b) => t + billable(b), 0)
  assert.deepEqual(split.series.map((s) => s.values[day]), [want('claude', false), want('claude', true), want('codex', false), want('codex', true)])
  // A day without forks is a zero in Codex's subagent band, never a missing column.
  assert.equal(split.series[3].values[split.days.indexOf(addDays(TODAY, -2))], 0)
})

test('the split draws no band for a part that counted nothing, and follows the provider and model filters (1.6 O2)', () => {
  const r = range('7d')
  // No subagent anywhere: one band per provider, its main sessions, still in their rank.
  const mainOnly = chart(ctxOf(fromBuckets(splitWorld().filter((b) => !b.isSub))), r, 'usage', 'pattern', 'agents')
  assert.deepEqual(mainOnly.series.map((s) => [s.key, s.rank]), [['claude:main', 0], ['codex:main', 0]])
  // Only subagents: the band keeps rank 1 — its paint says "subagents" whichever part is the larger.
  const subOnly = chart(ctxOf(fromBuckets(splitWorld().filter((b) => b.isSub))), r, 'usage', 'pattern', 'agents')
  assert.deepEqual(subOnly.series.map((s) => [s.key, s.rank]), [['claude:sub', 1], ['codex:sub', 1]])
  // A metric one part never emits is no band of that part.
  const noReasoning = splitWorld().map((b) => (b.isSub ? { ...b, reasoning: 0 } : b))
  assert.deepEqual(chart(ctxOf(fromBuckets(noReasoning)), r, 'reasoning', 'pattern', 'agents').series.map((s) => s.key),
    ['claude:main', 'codex:main'])
  // The provider switch and the model filter narrow the split as they narrow the models.
  const codex = chart(ctxOf(fromBuckets(splitWorld()), { sources: ['codex'] }), r, 'usage', 'pattern', 'agents')
  assert.deepEqual(codex.series.map((s) => s.key), ['codex:main', 'codex:sub'])
  const opus = chart(ctxOf(fromBuckets(splitWorld()), { models: ['claude-opus-4-6'] }), r, 'usage', 'pattern', 'agents')
  // Claude's subagents wrote no Opus: the Opus filter leaves the main sessions alone.
  assert.deepEqual(opus.series.map((s) => s.key), ['claude:main'])
  const byModel = chart(ctxOf(fromBuckets(splitWorld()), { models: ['claude-opus-4-6'] }), r, 'usage')
  assert.deepEqual(opus.series[0].values, byModel.series[0].values)
  // An empty range is no band at all.
  const nothing = chart(ctxOf(fromBuckets([])), r, 'usage', 'pattern', 'agents')
  assert.deepEqual(nothing.series, [])
})

test('the weekly condensation keeps the split\'s bands and their sums (1.6 O2)', () => {
  const ctx = ctxOf(buildAgg())
  const long = { from: '2026-01-01', to: TODAY, label: 'long', preset: 'custom' as const }
  const weekly = chart(ctx, long, 'usage', 'pattern', 'agents')
  assert.equal(weekly.weekly, true)
  assert.equal(weekly.split, 'agents')
  assert.equal(weekly.series.every((x) => x.values.length === weekly.days.length), true)
  const days = daysBetween(long.from, long.to)
  for (const source of ['claude', 'codex'] as const) {
    const own = ctx.agg.series(days, tcfg, { source }, 'usage', ctx.pricing).reduce((a, b) => a + b, 0)
    const bands = weekly.series.filter((x) => x.source === source)
    assert.ok(bands.length > 0, source)
    assert.equal(bands.reduce((t, x) => t + x.values.reduce((a, b) => a + b, 0), 0), own, source)
    // Each part is its provider's own filter of the same dimension.
    for (const [part, isSub] of [['main', false], ['sub', true]] as const) {
      const band = bands.find((x) => x.key === `${source}:${part}`)
      const mine = ctx.agg.series(days, tcfg, { source, isSub }, 'usage', ctx.pricing).reduce((a, b) => a + b, 0)
      assert.equal(band ? band.values.reduce((a, b) => a + b, 0) : 0, mine, `${source}:${part}`)
    }
  }
})

test('niceCeil rounds the axis to something a person reads', () => {
  assert.equal(niceCeil(0), 1)
  assert.equal(niceCeil(7), 10)
  assert.equal(niceCeil(12_345), 20_000)
  assert.equal(niceCeil(4_800), 5_000)
})

test('the KPI row reports "new" when there is no previous period to compare with', () => {
  const list = kpis(ctxOf(buildAgg()), range('30d'), null)
  // "Today" is not about the selected range and has its own comparison — yesterday — which
  // exists whether or not the range has a period before it.
  for (const k of list.filter((x) => x.key !== 'today')) {
    assert.equal(k.delta?.text, 'new')
    // "new" is the whole badge; a glyph beside it would be printed as "new new".
    assert.equal(k.delta?.glyph, '')
  }
  assert.deepEqual(list.map((k) => k.key),
    ['today', 'usage', 'cost', 'requests', 'cacheHit', 'activeDays', 'avgPerActiveDay'])
})

test('the first tile is today, with its cost, whatever range is selected', () => {
  const list = kpis(ctxOf(buildAgg()), range('all'), null)
  const today = list[0]
  assert.equal(today.key, 'today')
  assert.equal(today.label, 'Today')
  // Usage and the hypothetical amount in one tile — the amount keeps its estimate marker.
  assert.match(today.value, /^[\d.]+[KMG]? · ~\$/)
  assert.equal(today.provenance, 'measured')
  // Without costs the tile is the token figure alone, never a bare separator.
  const plain = kpis(ctxOf(buildAgg(), { showCost: false }), range('all'), null)[0]
  assert.equal(plain.value.includes('·'), false)
  assert.equal(plain.value.includes('$'), false)
})

test('a day with nothing on it is a dash with no change to report', () => {
  // Neither today nor yesterday has usage: "±0%" would be a comparison of two measurements
  // that were never taken, and "0" a usage figure nobody produced.
  const empty = kpis(ctxOf(new Aggregator()), range('30d'), null)[0]
  assert.equal(empty.key, 'today')
  assert.equal(empty.value, '–')
  assert.equal(empty.delta, null)
})

test('every KPI states which direction is the good one, and none states a colour', () => {
  const list = kpis(ctxOf(buildAgg()), range('30d'), null)
  const polarity = Object.fromEntries(list.map((k) => [k.key, k.polarity]))
  assert.deepEqual(polarity, {
    today: 'upBad',
    usage: 'upBad',
    cost: 'upBad',
    requests: 'upBad',
    cacheHit: 'upGood',
    activeDays: 'neutral',
    avgPerActiveDay: 'neutral',
  })
})

test('every key figure explains itself, in the words its own number was built with', () => {
  const r = range('30d')
  const prev = previousRange(r)
  const list = kpis(ctxOf(buildAgg()), r, prev)
  for (const k of list) {
    const e = k.explain
    assert.ok(e, k.key)
    for (const [field, text] of Object.entries({
      what: e.what, how: e.how, period: e.period, provenance: e.provenance, sparkNote: e.sparkNote,
    })) {
      assert.notEqual(text, '', `${k.key}.${field} is empty`)
    }
    // The shape beside every figure is the same fourteen days, and it says so.
    assert.equal(e.sparkNote, 'last 14 days · one point per day')
  }
  const by = Object.fromEntries(list.map((k) => [k.key, k.explain]))
  // The range with its dates, read as a fragment behind a "Period" label.
  assert.equal(by.usage.period, `last 30 days · ${r.from} → ${r.to}`)
  // "Today" is not about the selected range and says which day it is about.
  assert.equal(by.today.period, `since the day boundary · ${TODAY}`)
  assert.equal(by.today.compare?.against, 'yesterday')
  // The comparison is the previous period, named and dated the same way.
  assert.equal(by.usage.compare?.against, `previous 30 days · ${prev?.from} → ${prev?.to}`)
  // The previous value is formatted exactly like the value it is compared with.
  assert.match(String(by.usage.compare?.previous), /^[\d.]+[KMG]?$/)
  assert.match(String(by.cost.compare?.previous), /^~\$/)
  assert.match(String(by.cacheHit.compare?.previous), / %$/)
  assert.match(String(by.activeDays.compare?.previous), /^\d+ of 30$/)
  // The formula is the one the code applies, both denominators named.
  assert.match(by.cacheHit.how, /cache reads ÷ all input/)
  // 2.0 P9 (pinned and changed: Review 2 F2 — each shown provider's rule from the registry; this context shows two).
  assert.equal(by.cacheHit.how, 'cache reads ÷ all input — counted beside fresh input (Claude Code); reported inside the input (Codex)')
  // Each basis is spelled out rather than left as the one-word badge.
  assert.equal(by.usage.provenance, 'measured')
  assert.equal(by.avgPerActiveDay.provenance, 'derived from measured figures')
  assert.match(by.cost.provenance, /^estimated \(~\)/)
})

test('2.0 Review 2 F2: the Requests and Cache hit cards explain what the shown providers do, by the registry\'s capabilities — a Gemini-only view names neither Codex\'s token_count events nor Claude\'s cache rule; All names all three; German', () => {
  const r = range('30d')
  const explained = (sources: Source[]): { note: string | null; how: string; cache: string } => {
    const by = Object.fromEntries(kpis(ctxOf(buildAgg(), { sources }), r, previousRange(r)).map((k) => [k.key, k]))
    return { note: by.requests.note, how: by.requests.explain.how, cache: by.cacheHit.explain.how }
  }
  const CODEX_NOTE = 'a Codex token_count event is not necessarily one turn'
  assert.deepEqual(explained(['gemini']), { note: 'one per recorded response', how: 'one per recorded response', cache: 'cache reads ÷ all input — reported inside the input (Gemini CLI)' })
  assert.deepEqual(explained(['claude']), { note: 'one per recorded response', how: 'one per recorded response', cache: 'cache reads ÷ all input — counted beside fresh input (Claude Code)' })
  assert.deepEqual(explained(['codex']), { note: CODEX_NOTE, how: `one per recorded response; ${CODEX_NOTE}`, cache: 'cache reads ÷ all input — reported inside the input (Codex)' })
  assert.deepEqual(explained(['claude', 'codex', 'gemini']), {
    note: CODEX_NOTE, how: `one per recorded response; ${CODEX_NOTE}`,
    cache: 'cache reads ÷ all input — counted beside fresh input (Claude Code); reported inside the input (Codex, Gemini CLI)',
  })
  // The groups follow the capability, not an id: the registry's rule decides which half a provider is in.
  for (const s of ['claude', 'codex', 'gemini'] as const) {
    const half = adapterFor(s).cacheReadsInInput ? 'reported inside the input' : 'counted beside fresh input'
    assert.ok(cacheHitHow([s]).includes(`${half} (${adapterFor(s).title})`), s)
  }
  // Nothing selected explains every provider, as the figures' own fallback does.
  assert.equal(explained([]).cache, explained(['claude', 'codex', 'gemini']).cache)
  const de = JSON.parse(readFileSync(join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  setBundle(de)
  try {
    assert.deepEqual(explained(['claude', 'codex', 'gemini']), {
      note: 'ein token_count-Ereignis von Codex ist nicht zwingend ein Turn',
      how: 'eine je aufgezeichnete Antwort; ein token_count-Ereignis von Codex ist nicht zwingend ein Turn',
      cache: 'Cache-Lesen ÷ gesamte Eingabe — neben der frischen Eingabe gezählt (Claude Code); innerhalb der Eingabe gemeldet (Codex, Gemini CLI)',
    })
    assert.equal(explained(['gemini']).note, 'eine je aufgezeichnete Antwort')
  } finally {
    setBundle(undefined)
  }
})

test('the explanation splits per provider only while both providers are in the filter', () => {
  const r = range('30d')
  const both = kpis(ctxOf(buildAgg()), r, previousRange(r))
  for (const k of both) {
    assert.ok(k.explain.split, `${k.key} has no split`)
    // 2.0 §3 A3 rule 9: a list, one entry per provider of the filter, in registry order.
    assert.deepEqual(k.explain.split?.map((x) => x.source), ['claude', 'codex'], k.key)
    for (const x of k.explain.split ?? []) assert.notEqual(x.text, '', k.key)
  }
  const by = Object.fromEntries(both.map((k) => [k.key, k.explain]))
  const of = (e: KpiExplain, s: Source): string | undefined => e.split?.find((x) => x.source === s)?.text
  // Formatted like the card's value, per provider — a raw count beside a compacted one
  // would read as a different quantity.
  assert.match(String(of(by.usage, 'claude')), /^[\d.]+[KMG]?$/)
  assert.match(String(of(by.cost, 'codex')), /^~\$/)
  assert.match(String(of(by.activeDays, 'claude')), /^\d+ of 30$/)
  // One provider selected: a split would print a figure the rest of the card excludes.
  const alone = kpis(ctxOf(buildAgg(), { sources: ['claude'] }), r, previousRange(r))
  for (const k of alone) assert.equal(k.explain.split, null, k.key)
  // And the tile that counts both accounts stops saying that it does.
  assert.equal(alone[0].explain.what, 'Tokens processed since the day boundary, Claude Code')
})

test('a range with no period before it has nothing to compare against', () => {
  const list = kpis(ctxOf(buildAgg()), range('all'), null)
  for (const k of list.filter((x) => x.key !== 'today')) {
    assert.equal(k.explain.compare, null, k.key)
  }
  // Today keeps its own comparison whatever the range is: yesterday always exists.
  assert.equal(list[0].explain.compare?.against, 'yesterday')
  // A hand-picked range is named by its days; the period line prints them once, not twice.
  const custom = rangeFor({ from: '2026-08-01', to: '2026-08-03' }, NOW, tcfg)
  assert.equal(kpis(ctxOf(buildAgg()), custom, null)[1].explain.period, '2026-08-01 → 2026-08-03')
})

test('1.13 (Review 1 F1): the host\'s ranges take their arrow from the words\' direction — a calendar row\'s and a window row\'s span, a key figure\'s period, which still prints a hand-picked range\'s days once', () => {
  const i18n = require('../src/i18n') as typeof import('../src/i18n')
  const windows = [{ id: 'session:300', label: '5 h', resetsAt: NOW + 2 * 3_600_000, windowMinutes: 300 }]
  const spans = (): string[] => {
    const rows = totalsFor(ctxOf(buildAgg()), 'claude', range('30d'), null, '2026-07-01', false, windows)
    const custom = rangeFor({ from: '2026-08-01', to: '2026-08-03' }, NOW, tcfg)
    return [rows[1].spanText, String(rows.find((r) => r.label === 'Last 7 days')?.spanText), kpis(ctxOf(buildAgg()), custom, null)[1].explain.period]
  }
  try {
    i18n.setDir('rtl')
    assert.deepEqual(spans(), ['09:00 ← now', '2026-08-28 ← 2026-09-03', '2026-08-01 ← 2026-08-03'])
  } finally {
    i18n.setDir(undefined)
  }
  assert.deepEqual(spans(), ['09:00 → now', '2026-08-28 → 2026-09-03', '2026-08-01 → 2026-08-03'])
})

test('the cache TTL countdown is an estimate and expires', () => {
  const base: SessionRec = {
    source: 'claude', sessionId: 's', project: 'p', isSub: false, parent: null,
    firstTs: NOW - 3_600_000, lastTs: NOW, models: [], input: 0, cacheWrite: 0, cacheWrite1h: 0,
    cacheRead: 0, output: 0, reasoning: 0, requests: 0, outputFinal: 0,
    lastCacheTtl: '5m', lastCacheWriteTs: NOW - 60_000, turnGapsMs: [],
  }
  assert.equal(cacheStateOf(base, NOW), '~cache likely cold in 4 min')
  assert.equal(cacheStateOf({ ...base, lastCacheWriteTs: NOW - 10 * 60_000 }, NOW), '~cache likely cold')
  assert.equal(cacheStateOf({ ...base, lastCacheTtl: null, lastCacheWriteTs: null }, NOW), null)
})

test('a session start is printed in the calendar the session is filed under', () => {
  // Berlin is UTC+2 in September: 23:30 UTC is half past one on the next local day.
  const berlin = { ...tcfg, zone: 'Europe/Berlin', hourCycle: 'h23' as const }
  const firstTs = Date.UTC(2026, 8, 2, 23, 30)
  const agg = withSessions(buildAgg(), [session({
    sessionId: 'night', project: 'alpha', firstTs, lastTs: firstTs + 60_000,
  })])
  const ctx = ctxOf(agg, { tcfg: berlin })
  // 1.14 P5 (pinned and changed: sessionRows takes the range — the records active in it, §3 A4 rule 6).
  const row = sessionRows(ctx, range('30d')).find((r) => r.session === 'night')
  assert.equal(row?.started, '2026-09-03 01:30')
  // The same calendar the drill-down files the row under — one day, not two.
  const onDay = drill(ctx, '2026-09-03', { key: 'usage', dir: 'desc' }, 0).sessions
  assert.ok(onDay.some((r) => r.session === 'night'))
})

test('the weekday grid reads the same clock as the hour axis', () => {
  // Three Mondays at 23:00 UTC — 01:00 on Tuesday in Berlin, so the two calendars disagree.
  const buckets = [0, 7, 14].map((d) => ({
    ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'h',
      Math.floor(Date.UTC(2026, 7, 3 + d, 23, 0) / 3_600_000), `2026-08-${String(3 + d).padStart(2, '0')}`),
    input: 10_000, requests: 1, outputFinal: 1,
  }))
  const berlin = { ...tcfg, zone: 'Europe/Berlin' }
  const ctx = ctxOf(fromBuckets(buckets), { tcfg: berlin })
  const r: DayRange = { from: '2026-08-01', to: TODAY, label: 'august', preset: 'custom' }
  const filled = (zone: 'local' | 'utc'): { weekday: number; block: number }[] =>
    hours(ctx, r, zone).grid.filter((c) => c.value !== null).map((c) => ({ weekday: c.weekday, block: c.block }))
  // Local: Tuesday (index 1 with Monday first), first four-hour block.
  assert.deepEqual(filled('local'), [{ weekday: 1, block: 0 }])
  // UTC: the hour is 23, so the weekday has to be the UTC one — Monday, last block.
  assert.deepEqual(filled('utc'), [{ weekday: 0, block: 5 }])
})

// 1.14 P5 (pinned and changed: the Projects table is the range's buckets, not the sessions' lifetime sums — §3 A4 rule 2;
// the session count is a string, '1', of the main records whose activity overlaps the range — rule 3).
test('a project share without a denominator is a dash, not a zero', () => {
  // A bucket of three requests that produced no billable token: no denominator anywhere.
  const key = '0123456789ab'
  const agg = withSessions(projectAgg([{ ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, TODAY), project: key, requests: 3 }],
    { [key]: { lastTs: NOW } }), [session({ project: key, requests: 3 })])
  const rows = projectRows(ctxOf(agg), range('30d'))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].usage, '–')
  assert.equal(rows[0].share, '–')
  assert.equal(rows[0].sessions, '1')
})

test('a duration rounds to the unit it prints before it splits — "20 min 00 s", never "19 min 60 s"', () => {
  // 1.6 D13. The seconds were rounded after the minutes were floored, so 19 min 59.6 s read
  // "19 min 60 s"; the same at every step up. Each form now rounds first.
  const cases: Array<[number, string]> = [
    [999.4, '999 ms'], [999.6, '1.0 s'], [1_450, '1.5 s'], [59_949, '59.9 s'], [59_950, '1 min 00 s'],
    [119_499, '1 min 59 s'], [119_500, '2 min 00 s'], [1_199_600, '20 min 00 s'], [3_599_499, '59 min 59 s'],
    [3_599_500, '1 h 00 min'], [7_170_000, '2 h 00 min'], [125_000, '2 min 05 s'],
  ]
  for (const [ms, text] of cases) assert.equal(durationText(ms), text, String(ms))
  // Nothing measured is a dash, as before.
  for (const ms of [0, -5, NaN, Infinity]) assert.equal(durationText(ms), '–', String(ms))
  // No form ever prints the next unit's worth of its own.
  for (let ms = 1; ms < 4 * 3_600_000; ms += 997) {
    const t = durationText(ms)
    const m = /^(\d+) (?:min (\d+) s|h (\d+) min)$/.exec(t)
    if (m) assert.ok(Number(m[2] ?? m[3]) < 60, `${ms}: ${t}`)
    if (/ ms$/.test(t)) assert.ok(parseInt(t, 10) < 1000, `${ms}: ${t}`)
    if (/^\d+\.\d s$/.test(t)) assert.ok(parseFloat(t) < 60, `${ms}: ${t}`)
  }
})

test('a duration under a minute is written in the German digits on a German page', () => {
  setLocale('de')
  try {
    assert.equal(durationText(59_949), '59,9 s')
    assert.equal(durationText(999.6), '1,0 s')
  } finally {
    setLocale(undefined)
  }
})

test('the bucket walks read the context\'s one copy when it carries one, and a copy of their own otherwise (1.7 P-A)', () => {
  // A copy that disagrees with the aggregator — Claude's buckets only — shows which of the two a
  // walk read. A view-model build hands every walk the same copy of `agg.all()`; any other caller
  // leaves `buckets` out and each walk copies for itself, as before 1.7.
  const agg = buildAgg()
  const real = agg.all.bind(agg)
  let calls = 0
  agg.all = () => { calls++; return real() }
  const claudeOnly: readonly Bucket[] = real().filter((b) => b.source === 'claude')
  const r = range('30d')
  const own = bucketsIn(ctxOf(agg), r.from, r.to)
  assert.equal(calls, 1)
  assert.deepEqual([...new Set(own.map((b) => b.source))].sort(), ['claude', 'codex'])
  const shared = bucketsIn(ctxOf(agg, { buckets: claudeOnly }), r.from, r.to)
  assert.equal(calls, 1, 'a walk with the shared copy took one of its own')
  assert.deepEqual([...new Set(shared.map((b) => b.source))], ['claude'])
  assert.deepEqual(shared, own.filter((b) => b.source === 'claude'))
  // The hour sums' model lists: from the constructor's copy, or a copy of their own on the first question.
  assert.deepEqual(new HourSums(agg, claudeOnly).modelsOf('codex'), [])
  assert.equal(calls, 1)
  assert.deepEqual(new HourSums(agg).modelsOf('codex'), ['gpt-5.3-codex'])
  assert.equal(calls, 2)
  // The local block's first hour walks the buckets too (its token sum is the aggregator's own). 2.1.3 R6-8 (pinned and
  // changed): its cost, which no view printed, walked them a second time and is gone.
  const none = localBlock(ctxOf(agg, { buckets: [] }), 'claude')
  assert.equal(calls, 2)
  const whole = localBlock(ctxOf(agg), 'claude')
  assert.equal(calls, 3, 'the first used hour copies the buckets once without a shared copy')
  assert.deepEqual([none?.usage, none?.firstAt], [whole?.usage, null])
  assert.equal(whole?.firstAt, '09:00')
})

test('the plan factor, its bound and the heat map\'s variability are written in the reader\'s decimal mark (1.10 B4)', () => {
  // toFixed wrote "×0.4" and "CV 0.35" in every language; the page prints them in sentences of the reader's words.
  const ctx = ctxOf(single({ input: 1_000_000, requests: 1, outputFinal: 1 }), { sources: ['claude'] })
  const factor = (plan: number): string => String(planFactors(ctx, { claude: plan })[0].text.split('= ')[1])
  // Ten active days of uneven usage up to TODAY: enough for the variability (MIN_VARIABILITY_DAYS).
  const buckets: Bucket[] = []
  for (let i = 0; i < 10; i++) {
    buckets.push({
      ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, addDays(TODAY, -i)),
      input: 100_000 * (1 + (i % 3) * 2), output: 1_000, requests: 2, outputFinal: 2,
    })
  }
  const cv = (): string => String(heatmap(ctxOf(fromBuckets(buckets)), 'usage', '2026-07-01').variability?.cv)
  const en = cv()
  assert.match(en, /^\d\.\d\d$/)
  assert.deepEqual([factor(5000), factor(200), factor(4)], ['<×0.01', '×0.03', '×1.3'])
  // 1.13 P2 (pinned and changed: the plain locale): each language under the tag the host sets for it — its locale through
  // intlTag, which pins Arabic's, Hebrew's and Persian's digits to 0–9 (§0a.2); Persian's own default writes ۲٫۵.
  for (const { id, locale: base } of LANGUAGES) {
    const locale = intlTag(base, id)
    const m = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === 'decimal')?.value ?? '?'
    setLocale(locale)
    try {
      assert.deepEqual([factor(5000), factor(200), factor(4)], [`<×0${m}01`, `×0${m}03`, `×1${m}3`], id)
      assert.equal(cv(), en.replace('.', m), id)
    } finally {
      setLocale(undefined)
    }
  }
})

test('1.11 C3 (Review 2 F2): the API equivalent tile explains itself at list prices, or at your configured rates while custom rates apply', () => {
  const at = (pricing: StatsCtx['pricing']): string => JSON.stringify(kpis(ctxOf(buildAgg(), { pricing }), range('30d'), null).find((k) => k.key === 'cost')?.explain ?? null)
  const list = at({ overrides: {}, multiplier: 1, unknownModel: 'strict' })
  assert.ok(list.includes('What the same tokens would have cost through the API at list prices') && !list.includes('your configured rates'), list)
  const custom = at({ overrides: {}, multiplier: 0.9, unknownModel: 'strict' })
  assert.ok(custom.includes('What the same tokens would have cost through the API at your configured rates') && !custom.includes('at list prices'), custom)
})

// ---------------------------------------------------------------------------
// 1.14 §3 A4 (P5): the project filter through the bucket readers, the Projects table from the range
// ---------------------------------------------------------------------------

const KA = 'aaaaaaaaaaaa'
const KB = 'bbbbbbbbbbbb'
const KC = 'cccccccccccc'

/** A day bucket of one project — `project` the key, the counters given. */
function pday(project: string, model: string, over: Partial<Bucket> = {}, day = TODAY, source: Source = 'claude'): Bucket {
  return { ...emptyBucket(source, model, false, 'standard', 'd', null, day), project, ...over }
}

/**
 * Three named projects — alpha on a priced model, beta on a model with no price, gamma on one priced from its family —, a
 * Codex rollout without a working directory (the unattributed key '') with the most usage, and other projects' fold.
 */
function threeProjects(names = true): Aggregator {
  return projectAgg([
    pday(KA, 'claude-opus-4-6', { input: 1000, cacheRead: 3000, output: 500, requests: 2, outputFinal: 2 }),
    pday(KB, 'claude-experimental-x', { input: 3000, output: 1000, requests: 1, outputFinal: 1 }),
    pday(KB, 'claude-opus-4-6', { input: 100, output: 100, requests: 1, outputFinal: 1 }, addDays(TODAY, -1)),
    pday(KC, 'claude-opus-4-9', { input: 200, output: 100, requests: 1, outputFinal: 1 }),
    pday('', 'gpt-5.3-codex', { input: 9000, cacheRead: 6000, output: 3000, requests: 1, outputFinal: 1 }, TODAY, 'codex'),
    pday('*', 'claude-opus-4-6', { input: 50, output: 50, requests: 1, outputFinal: 1 }),
  ], {
    [KA]: { lastTs: NOW - 3_600_000, name: 'alpha' },
    [KB]: { lastTs: NOW - 86_400_000, name: 'beta' },
    [KC]: { lastTs: NOW - 2 * 86_400_000, name: 'gamma' },
    '': { lastTs: NOW - 7_200_000 },
    '*': { lastTs: NOW - 5 * 86_400_000, folded: 3 },
  }, names)
}

test('1.14 §3 A4 rule 2: the Projects table of a three-project world — its columns, the cost of a priced, an unpriced and a family-priced model, the order with (no project) and other projects last, the last activity', () => {
  const agg = withSessions(threeProjects(), [
    session({ sessionId: 'a1', project: KA, firstTs: NOW - 2 * 3_600_000, lastTs: NOW - 3_600_000 }),
    session({ sessionId: 'a2', project: KA, firstTs: NOW - 86_400_000, lastTs: NOW - 86_000_000 }),
    // A subagent's record is no session of its own; a session of last month is outside the range.
    session({ sessionId: 'a3', project: KA, isSub: true }),
    session({ sessionId: 'b1', project: KB, firstTs: NOW - 40 * 86_400_000, lastTs: NOW - 39 * 86_400_000 }),
  ])
  const ctx = ctxOf(agg, { pricing: { unknownModel: 'family' }, projectNames: true })
  const rows = projectRows(ctx, range('30d'))
  assert.deepEqual(rows.map((r) => r.key), [KB, KA, KC, '', '*'])
  assert.deepEqual(rows.map((r) => r.project), ['beta', 'alpha', 'gamma', '(no project)', 'other projects'])
  const cost = (b: Bucket[]): string => costText(b.reduce((sum, x) => {
    const c = costOfBucketOn(x, ctx)
    return sum + (c && !c.unpriced ? c.usd : 0)
  }, 0))
  const [beta, alpha, gamma, none, other] = rows
  assert.deepEqual(alpha, {
    key: KA, project: 'alpha', usage: '1.5K',
    cost: cost([pday(KA, 'claude-opus-4-6', { input: 1000, cacheRead: 3000, output: 500 })]),
    costLowerBound: false, costFamily: false, requests: '2', cacheHit: '75 %', share: '12 %',
    sessions: '2', sessionsLowerBound: false, lastActive: '11:00',
  })
  // beta: its priced day is a figure and its unpriced one makes it a lower bound (⚠); gamma priced from its family.
  assert.equal(beta.cost, cost([pday(KB, 'claude-opus-4-6', { input: 100, output: 100 }, addDays(TODAY, -1))]))
  assert.deepEqual([beta.costLowerBound, beta.costFamily, beta.sessions, beta.lastActive], [true, false, '0', '2026-09-02 12:00'])
  assert.deepEqual([gamma.costLowerBound, gamma.costFamily], [false, true])
  assert.match(gamma.cost, /^~<?\$/)
  // The unattributed usage is the largest and still after the named projects; its share of the whole.
  assert.deepEqual([none.usage, none.share, none.lastActive], ['6K', '50 %', '10:00'])
  assert.deepEqual([other.usage, other.lastActive], ['100', '2026-08-29 12:00'])
  // The shares are of the range's usage in the view — together about the whole.
  assert.equal(rows.reduce((sum, r) => sum + parseInt(r.share, 10), 0), 100)
  // The names are the table's under basename only: without them every project is its pseudonym.
  assert.deepEqual(projectRows(ctxOf(agg, { projectNames: false }), range('30d')).map((r) => r.project),
    [`p:${KB}`, `p:${KA}`, `p:${KC}`, '(no project)', 'other projects'])
  // With costs off no cost and no mark.
  assert.deepEqual(projectRows(ctxOf(agg, { showCost: false }), range('30d')).map((r) => [r.cost, r.costLowerBound, r.costFamily]),
    rows.map(() => ['–', false, false]))
  // A project without a label (none restored) has no last activity: a dash, never a zero.
  const bare = projectAgg([pday(KA, 'claude-opus-4-6', { input: 10, requests: 1 })], {})
  assert.equal(projectRows(ctxOf(bare), range('30d'))[0].lastActive, '–')
  assert.equal(clockStamp(NOW - 3_600_000, NOW, tcfg), '11:00')
})

test('1.14 §3 A4 rule 2: the Projects table follows the range — a project active only last month is absent from this week, and its session record does not bring it back', () => {
  const agg = withSessions(projectAgg([
    pday(KA, 'claude-opus-4-6', { input: 1000, requests: 1 }),
    pday(KC, 'claude-opus-4-6', { input: 5000, requests: 3 }, '2026-08-10'),
  ], { [KA]: { lastTs: NOW }, [KC]: { lastTs: Date.UTC(2026, 7, 10, 12) } }),
  // A lifetime session record of gamma that reaches into this week: the table is the range's buckets, never a session's sums.
  [session({ project: KC, firstTs: Date.UTC(2026, 7, 10, 12), lastTs: NOW, input: 9000, requests: 9 })])
  const week = rangeFor('thisWeek', NOW, tcfg, '2026-07-01')
  assert.deepEqual(projectRows(ctxOf(agg), week).map((r) => r.key), [KA])
  assert.deepEqual(projectRows(ctxOf(agg), range('30d')).map((r) => [r.key, r.usage, r.requests]), [[KC, '5K', '3'], [KA, '1K', '1']])
  // The chips' list (viewModel.ts): the projects with usage in the range.
  assert.deepEqual(projectUsage(ctxOf(agg), week).map((u) => u.key), [KA])
})

test('1.14 §3 A4 rule 2: the share is of the range\'s usage in the view — the chosen projects under a chip, a dash without any usage', () => {
  const agg = threeProjects()
  const chip = projectRows(ctxOf(agg, { projects: [KA] }), range('30d'))
  assert.deepEqual(chip.map((r) => [r.key, r.share]), [[KA, '100 %']])
  const two = projectRows(ctxOf(agg, { projects: [KA, KC] }), range('30d'))
  assert.deepEqual(two.map((r) => [r.key, r.share]), [[KA, '83 %'], [KC, '17 %']])
  // A range without any bucket: no row, no denominator.
  assert.deepEqual(projectRows(ctxOf(agg), { from: '2026-01-01', to: '2026-01-02', label: 'jan', preset: 'custom' }), [])
})

test('1.14 §3 A4 rule 3: the sessions per project are exact while the range starts inside the records\' horizon — a lower bound ⚠ from the day the horizon falls on, and from the oldest kept record at the cap', () => {
  const agg = withSessions(projectAgg([pday(KA, 'claude-opus-4-6', { input: 1000, requests: 1 })], { [KA]: { lastTs: NOW } }),
    [session({ project: KA, firstTs: NOW - 3 * 86_400_000, lastTs: NOW })])
  const back = (days: number): DayRange => ({ from: addDays(TODAY, -days), to: TODAY, label: `${days}`, preset: 'custom' })
  const at = (days: number, kept = 45): [string, boolean] => {
    const r = projectRows(ctxOf(agg, { hourRetentionDays: kept }), back(days))[0]
    return [r.sessions, r.sessionsLowerBound]
  }
  assert.deepEqual(at(44), ['1', false])
  assert.deepEqual(at(45), ['⚠ 1', true], 'the horizon\'s own day may have lost a record')
  assert.deepEqual(at(46), ['⚠ 1', true])
  assert.deepEqual(at(46, 60), ['1', false])
  // Without a stated horizon a count is not called a lower bound.
  assert.equal(projectRows(ctxOf(agg), back(400))[0].sessions, '1')
  // At SESSION_CAP records (2000, built as objects — no file) the oldest kept one is the horizon.
  const many = Array.from({ length: SESSION_CAP }, (_, i) => session({
    sessionId: `s${i}`, project: KA, firstTs: NOW - 10 * 86_400_000, lastTs: NOW - 10 * 86_400_000 + i * 1000,
  }))
  const capped = withSessions(agg, many)
  const r = projectRows(ctxOf(capped, { hourRetentionDays: 45 }), back(20))[0]
  assert.deepEqual([r.sessions, r.sessionsLowerBound], ['⚠ 2000', true])
  assert.equal(projectRows(ctxOf(capped, { hourRetentionDays: 45 }), back(5))[0].sessionsLowerBound, false)
})

// 1.14 fix pass after Review 2 (F4): "⚠ 0" — at least none — was drawn for a project with no main session record once the
// range reached the records' horizon (the harness's agent-only project); §0 anti-fake: nothing known is absence.
test('1.14 §3 A4 rule 3 (Review 2 F4): a lower bound of no session record is absence — "–" and no lower bound, never "⚠ 0"; an exact 0 stays 0', () => {
  const agg = withSessions(projectAgg([
    pday(KA, 'claude-opus-4-6', { input: 1000, requests: 1 }),
    pday(KB, 'claude-opus-4-6', { input: 500, requests: 1 }),
  ], { [KA]: { lastTs: NOW }, [KB]: { lastTs: NOW } }), [
    session({ sessionId: 'a1', project: KA, firstTs: NOW - 3 * 86_400_000, lastTs: NOW }),
    // KB: an agent's record alone — its session's own transcript is not on disk, so no main session of it is known.
    session({ sessionId: 'b-sub', project: KB, isSub: true, firstTs: NOW - 86_400_000, lastTs: NOW }),
  ])
  const back = (days: number): DayRange => ({ from: addDays(TODAY, -days), to: TODAY, label: `${days}`, preset: 'custom' })
  const rows = (days: number): Array<[string, string, boolean]> =>
    projectRows(ctxOf(agg, { hourRetentionDays: 45 }), back(days)).map((r) => [r.key, r.sessions, r.sessionsLowerBound])
  assert.deepEqual(rows(46), [[KA, '⚠ 1', true], [KB, '–', false]])
  assert.deepEqual(rows(44), [[KA, '1', false], [KB, '0', false]])
})

test('1.14 §3 A4 rule 1: the project filter is one conjunction with the provider and the models — bucketsIn, filterFor and the aggregator\'s sums answer alike, and an empty filter passes a none bucket', () => {
  const agg = projectAgg([
    pday(KA, 'claude-opus-4-6', { input: 100, requests: 1 }),
    pday(KA, 'claude-sonnet-4-6', { input: 200, requests: 1 }),
    pday(KB, 'claude-opus-4-6', { input: 400, requests: 1 }),
    pday(KA, 'gpt-5.3-codex', { input: 800, requests: 1 }, TODAY, 'codex'),
  ], { [KA]: { lastTs: NOW }, [KB]: { lastTs: NOW } })
  const ctx = ctxOf(agg, { sources: ['claude'], models: ['claude-opus-4-6'], projects: [KA] })
  assert.deepEqual(bucketsIn(ctx, TODAY, TODAY).map((b) => [b.source, b.model, b.project]), [['claude', 'claude-opus-4-6', KA]])
  assert.deepEqual(filterFor(ctx, 'claude'), { source: 'claude', models: ['claude-opus-4-6'], projects: [KA] })
  assert.equal(billable(agg.sum(TODAY, TODAY, tcfg, filterFor(ctx, 'claude'))), 100)
  assert.equal(billable(agg.sum(TODAY, TODAY, tcfg, { projects: [KA] })), 100 + 200 + 800)
  assert.deepEqual(agg.series([TODAY], tcfg, { projects: [KB] }), [400])
  assert.deepEqual(projectRows(ctx, range('30d')).map((r) => [r.key, r.usage]), [[KA, '100']])
  // A none bucket carries no project: it passes an empty filter and no other.
  const none = fromBuckets([pday(KA, 'claude-opus-4-6', { input: 100, requests: 1 })])
  assert.equal(none.all()[0].project, undefined)
  assert.equal(billable(none.sum(TODAY, TODAY, tcfg, { projects: [] })), 100)
  assert.equal(billable(none.sum(TODAY, TODAY, tcfg, { projects: [KA] })), 0)
  assert.equal(bucketsIn(ctxOf(none, { projects: [] }), TODAY, TODAY).length, 1)
})

test('1.14 §3 A4 rule 1: the hour sums tell two project filters apart — each span summed once per filter, the window rows filtered', () => {
  const hour = Math.floor((NOW - 3_600_000) / 3_600_000)
  const hb = (project: string, input: number): Bucket => ({
    ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'h', hour, dayOf(hour * 3_600_000, tcfg)), project, input, requests: 1, outputFinal: 1,
  })
  const agg = projectAgg([hb(KA, 100), hb(KB, 400)], { [KA]: { lastTs: NOW }, [KB]: { lastTs: NOW } })
  const hours = new HourSums(agg)
  const from = NOW - 5 * 3_600_000
  hours.prefetch([{ fromMs: from, toMs: NOW, filter: { source: 'claude', projects: [KA] } }])
  assert.equal(billable(hours.get(from, NOW, { source: 'claude', projects: [KA] }).bucket), 100)
  assert.equal(billable(hours.get(from, NOW, { source: 'claude', projects: [KB] }).bucket), 400)
  assert.equal(billable(hours.get(from, NOW, { source: 'claude' }).bucket), 500)
  // The totals table's 5 h row of a context with the chip: that project's local usage in the window.
  const windows = [{ id: 'session:300', label: '5 h', resetsAt: NOW + 3_600_000, windowMinutes: 300 }]
  const five = (projects: string[]): string =>
    totalsFor(ctxOf(agg, { projects, hours: new HourSums(agg) }), 'claude', null, null, TODAY, false, windows)[0].usage
  assert.deepEqual([five([KA]), five([KB]), five([])], ['100', '400', '500'])
})

// 2.1.1 audit A4-2: a rolled-up month bucket names no day — its days cannot be told apart any more — so it is no active day
// and its usage is no part of the average per active day; it stays in the range's usage, as it stays out of the records.
test('2.1.1 audit A4-2: a rolled-up month is no active day — "Active days" counts the day buckets\' days, "Avg per active day" divides their usage; the month stays in the range\'s usage, and the calendar\'s average follows', () => {
  const month = { ...emptyBucket('codex', 'gpt-5.2', false, 'standard', 'm', null, '2025-06'), input: 33_000_000, requests: 30 }
  const days = [1, 2, 3].map((i) => ({ ...emptyBucket('codex', 'gpt-5.2', false, 'standard', 'd', null, addDays(TODAY, -i)), input: 1_100_000, requests: 1 }))
  const ctx = ctxOf(fromBuckets([month, ...days]))
  const r: DayRange = { from: '2025-06-01', to: TODAY, label: 'Custom', preset: 'custom' } as DayRange
  const k = kpis(ctx, r, null)
  const value = (key: string): string => String(k.find((x) => x.key === key)?.value)
  const len = daysBetween(r.from, r.to).length
  assert.equal(value('activeDays'), `3 of ${len}`)
  assert.equal(value('avgPerActiveDay'), '1.1M')
  assert.equal(value('usage'), '36.3M')
  // The card's explanation computes the same quotient.
  const avg = k.find((x) => x.key === 'avgPerActiveDay')
  assert.ok(JSON.stringify(avg?.explain).includes('1.1M'), JSON.stringify(avg?.explain))
  // Without the month the figures are the same three days.
  const plain = kpis(ctxOf(fromBuckets(days)), r, null)
  assert.equal(String(plain.find((x) => x.key === 'avgPerActiveDay')?.value), '1.1M')
  // The calendar's year row: a month of this year rolled up, and the same three days.
  const january = { ...month, day: '2026-01' }
  const year = calendar(ctxOf(fromBuckets([january, ...days]))).year
  assert.equal(year.activeDays, 3)
  assert.equal(year.avgPerDay, '1.1M')
  assert.equal(year.usage, tokens(36_300_000))
})

// 2.1.1 audit A4-1: a fast-mode group is priced at the fast rates, and its Price column named the standard ones.
test('2.1.1 audit A4-1: a fast-mode row\'s Price names the fast rates it was costed at — claude-opus-5 $10 / $50, fast-us too; the standard row keeps $5 / $25', () => {
  const b = (tier: 'standard' | 'fast' | 'fast-us') => ({ ...emptyBucket('claude', 'claude-opus-5', false, tier, 'd', null, TODAY), input: 1_000_000, output: 1_000_000, requests: 1, outputFinal: 1 })
  const rows = modelTable(ctxOf(fromBuckets([b('standard'), b('fast'), b('fast-us')])), range('today'), { key: 'usage', dir: 'desc' }, 0).rows
  const price = (tier: string): string => String(rows.find((r) => r.tier === tier)?.price)
  assert.match(price('fast'), /^\$10\.00 \/ \$50\.00 per 1M, list as of /)
  assert.match(price('fast-us'), /^\$10\.00 \/ \$50\.00 per 1M, list as of /)
  assert.match(price('standard'), /^\$5\.00 \/ \$25\.00 per 1M, list as of /)
})

// 2.1.1 audit A4-6: a reported window whose reset has passed ended — its row is the trailing span until a reading names the
// next one, as the card says "reset due".
test('2.1.1 audit A4-6: a reported window whose reset has passed is no "current" window — the row falls back to the trailing span; one still running keeps its bounds', () => {
  const now = Date.UTC(2026, 9, 3, 15, 0)
  const passed = totalsWindowSpans(now, [{ windowMinutes: 300, resetsAt: Date.UTC(2026, 9, 3, 10, 0) }] as never)
  assert.deepEqual(passed[0], { label: passed[0].label, reported: false, fromMs: now - 300 * 60_000, toMs: now })
  const running = totalsWindowSpans(now, [{ windowMinutes: 300, resetsAt: Date.UTC(2026, 9, 3, 17, 0) }] as never)
  assert.deepEqual(running[0], { label: running[0].label, reported: true, fromMs: Date.UTC(2026, 9, 3, 12, 0), toMs: now })
})

// 2.1.1 audit A4-15: the Flash rows' full-rate rule starts on the announced day and was read on GEMINI_CHECKED; a range in
// 2027 named the announced day as the day the list price was read.
test('2.1.1 audit A4-15: a row priced by a rule announced ahead names the day the price was read, never the announced one', () => {
  const day = '2027-01-05'
  // A snapshot that names Gemini CLI among its writers (`sources`, 2.0), or its buckets are a 1.15 build's and read again.
  const agg = Aggregator.fromSnapshot({
    version: 9, buckets: [{ ...emptyBucket('gemini', 'gemini-3.8-flash', false, 'standard', 'd', null, day), input: 1_000_000, output: 1_000, requests: 1, outputFinal: 1 }],
    cursors: {}, pending: {}, sessions: {}, attribution: 'none', sources: ['claude', 'codex', 'gemini'],
    rollup: { lastRun: 0, hourRetentionDays: 0, retentionDays: 0 }, firstIngest: NOW - 86_400_000,
  } as Snapshot, 'none')
  const r: DayRange = { from: day, to: day, label: 'Custom', preset: 'custom' } as DayRange
  const row = modelTable(ctxOf(agg, { sources: ['gemini'] }), r, { key: 'usage', dir: 'desc' }, 0).rows[0]
  assert.match(String(row.price), new RegExp(`list as of ${GEMINI_CHECKED}$`))
  assert.doesNotMatch(String(row.price), /2027-01-01/)
})

test('2.1.3 R6-3: a rolled-up month in the heatmap\'s year is no day — no peak, no active day, its days outside coverage', () => {
  const day = (d: string, output: number, model = 'claude-opus-4-6'): Bucket => ({
    ...emptyBucket('claude', model, false, 'standard', 'd', null, d), output, requests: 1, outputFinal: 1,
  })
  const buckets: Bucket[] = [
    // May rolled up whole; June rolled up but for its last day, which the roll-up's horizon kept as a day.
    { ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'm', null, '2026-05'), output: 310_000, requests: 31, outputFinal: 31 },
    { ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'm', null, '2026-06'), output: 290_000, requests: 29, outputFinal: 29 },
    day('2026-06-30', 10_000),
  ]
  for (let i = 1; i <= 5; i++) buckets.push(day(addDays(TODAY, -i), 20_000))
  const h = heatmap(ctxOf(fromBuckets(buckets)), 'usage', '2026-01-01')
  const cells = new Map(h.weeks.flatMap((w) => w.days).map((d) => [d.day, d]))
  assert.equal(h.activeDays, 6, 'five recent days and June 30th; the months add none')
  assert.deepEqual(h.peakDay, { day: addDays(TODAY, -5), text: '20K' }, 'the first of the equal recent days, not May 1st with the month')
  assert.equal(h.longestStreak, 5)
  for (const d of ['2026-05-01', '2026-05-02', '2026-05-31', '2026-06-01', '2026-06-29']) {
    assert.deepEqual([cells.get(d)?.level, cells.get(d)?.text], [null, 'outside coverage'], d)
  }
  assert.equal(cells.get('2026-06-30')?.text, '2026-06-30: 10K')
  assert.equal(cells.get('2026-07-15')?.text, '2026-07-15: no usage', 'a watched day of a month with no roll-up')
  assert.equal(cells.get('2026-04-30')?.text, '2026-04-30: no usage')
})

// 2.1.3 FP (review B-1): the month that holds the roll-up's horizon is folded only up to it — its days from the horizon
// on are day buckets of watched days. R6-3 called every idle one of them "outside coverage" and skipped it in the streak,
// so active days apart joined one streak; and a day outside coverage between two active days bridged them.
test('2.1.3 FP (review B-1): the heatmap — an idle day of the horizon month after the roll-up\'s horizon reads "no usage", and a day outside coverage breaks a streak', () => {
  const utc0: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
  const start = Date.UTC(2026, 8, 1)
  const buckets: Bucket[] = []
  // Usage on every third day, 2026-09-01 … 2026-12-03.
  for (let d = 0; d < 94; d += 3) {
    buckets.push({ ...emptyBucket('claude', 'claude-sonnet-4-5', false, 'standard', 'd', null, dayOf(start + d * 86_400_000, utc0)), input: 1000, output: 100, requests: 1, outputFinal: 1 })
  }
  const agg = Aggregator.fromSnapshot({
    version: 9, buckets, cursors: {}, pending: {}, sessions: {}, attribution: 'none',
    rollup: { lastRun: 0, hourRetentionDays: 45, retentionDays: 60 }, firstIngest: start,
  } as Snapshot, 'none')
  const now = Date.UTC(2026, 11, 4, 12)
  // retentionDays 60: the horizon is 2026-10-05 — September folds whole, October up to its 4th.
  agg.rollup(now, 45, 60, utc0)
  assert.deepEqual(agg.all().filter((b) => b.res === 'm').map((b) => b.day).sort(), ['2026-09', '2026-10'])
  assert.ok(agg.all().some((b) => b.res === 'd' && b.day === '2026-10-07'))
  const h = heatmap(ctxOf(agg, { tcfg: utc0, now }), 'usage', '2026-09-01')
  const cells = new Map(h.weeks.flatMap((w) => w.days).map((d) => [d.day, d]))
  for (const d of ['2026-10-05', '2026-10-06', '2026-10-08', '2026-10-09', '2026-10-11', '2026-10-30']) {
    assert.deepEqual([cells.get(d)?.level, cells.get(d)?.text], [0, `${d}: no usage`], d)
  }
  assert.equal(cells.get('2026-10-07')?.text, '2026-10-07: 1.1K')
  for (const d of ['2026-09-02', '2026-10-01', '2026-10-02', '2026-10-04']) {
    assert.deepEqual([cells.get(d)?.level, cells.get(d)?.text], [null, 'outside coverage'], d)
  }
  assert.equal(h.longestStreak, 1, 'usage on every third day is no streak longer than one day')
})

test('2.1.3 FP (review B-1): a day outside coverage between two active days breaks the streak', () => {
  const day = (d: string): Bucket => ({ ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, d), output: 1000, requests: 1, outputFinal: 1 })
  // June rolled up but for its last day; July 1st and 2nd active — and May 31st active, June 1st … 29th outside.
  const buckets: Bucket[] = [
    day('2026-05-30'), day('2026-05-31'),
    { ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'm', null, '2026-06'), output: 290_000, requests: 29, outputFinal: 29 },
    day('2026-06-30'), day('2026-07-01'), day('2026-07-02'),
  ]
  const h = heatmap(ctxOf(fromBuckets(buckets)), 'usage', '2026-01-01')
  assert.equal(h.longestStreak, 3, 'June 30th to July 2nd — not May 30th joined over the month nobody kept the days of')
})

test('2.1.3 R6-4: the cost heatmap — a day used only with a model without a price reads "–", not "no usage", and stays in the streak; a partly priced day carries ⚠', () => {
  const day = (d: string, model: string, output: number): Bucket => ({
    ...emptyBucket('claude', model, false, 'standard', 'd', null, d), input: 5_000, output, requests: 1, outputFinal: 1,
  })
  const d1 = addDays(TODAY, -2)
  const d2 = addDays(TODAY, -1)
  const buckets = [
    day(d1, 'claude-opus-4-6', 20_000),
    // An unknown model under the strict rule: no price on file.
    day(d2, 'claude-r64-unpriced', 20_000),
    day(TODAY, 'claude-opus-4-6', 10_000),
    day(TODAY, 'claude-r64-unpriced', 10_000),
  ]
  const ctx = ctxOf(fromBuckets(buckets))
  const h = heatmap(ctx, 'cost', '2026-07-01')
  const cells = new Map(h.weeks.flatMap((w) => w.days).map((x) => [x.day, x]))
  assert.match(String(cells.get(d1)?.text), new RegExp(`^${d1}: ~\\$\\d+\\.\\d\\d$`))
  assert.equal(cells.get(d2)?.text, `${d2}: –`)
  assert.match(String(cells.get(TODAY)?.text), new RegExp(`^${TODAY}: ~\\$\\d+\\.\\d\\d ⚠$`))
  assert.equal(h.activeDays, 3, 'every day with usage is active, priced or not')
  assert.equal(h.streak, 3)
  assert.equal(h.longestStreak, 3)
  assert.equal(h.peakDay?.day, d1)
  // The usage metric is unchanged by the prices.
  const u = heatmap(ctx, 'usage', '2026-07-01')
  assert.deepEqual([u.activeDays, u.streak], [3, 3])
  assert.equal(new Map(u.weeks.flatMap((w) => w.days).map((x) => [x.day, x.text])).get(d2), `${d2}: 25K`)
})

test('2.1.3 R6-4: a calendar period with unpriced usage is marked a lower bound, as the totals rows are; a priced one is not', () => {
  const day = (d: string, model: string): Bucket => ({
    ...emptyBucket('claude', model, false, 'standard', 'd', null, d), input: 5_000, output: 20_000, requests: 1, outputFinal: 1,
  })
  const priced = calendar(ctxOf(fromBuckets([day(TODAY, 'claude-opus-4-6')])))
  assert.deepEqual([priced.thisWeek.costPartial, priced.thisMonth.costPartial, priced.year.costPartial], [false, false, false])
  const mixed = calendar(ctxOf(fromBuckets([day(TODAY, 'claude-opus-4-6'), day(TODAY, 'claude-r64-unpriced')])))
  assert.deepEqual([mixed.thisWeek.costPartial, mixed.thisMonth.costPartial, mixed.year.costPartial, mixed.lastMonth.costPartial],
    [true, true, true, false])
  const off = calendar(ctxOf(fromBuckets([day(TODAY, 'claude-r64-unpriced')]), { showCost: false }))
  assert.equal(off.thisWeek.costPartial, false, 'no cost shown, no mark')
})

test('2.1.3 R6-9: the totals rows and the KPI sparklines, each from one walk, are the aggregator\'s own sums and costs — months, hours, unpriced and fast buckets, filters', () => {
  // A world with every kind of bucket a row meets: a rolled-up month (inside "All time", outside the 30 days), days, hours
  // around midnight in Berlin, an unknown model (no price), a fast bucket of a model with no fast rate, two providers.
  const b = (source: Source, model: string, tier: Bucket['tier'], res: Bucket['res'], hour: number | null, day: string, n: number): Bucket => ({
    ...emptyBucket(source, model, false, tier, res, hour, day),
    input: 1_000 * n + 7, cacheWrite: 300 * n, cacheWrite1h: 100 * n, cacheRead: 2_000 * n, output: 500 * n + 3, reasoning: 50 * n,
    requests: n, outputFinal: n,
  })
  const hourOf = (iso: string): number => Math.floor(Date.parse(iso) / 3_600_000)
  const buckets: Bucket[] = [
    b('claude', 'claude-opus-4-6', 'standard', 'm', null, '2026-05', 31),
    b('claude', 'claude-opus-4-6', 'standard', 'd', null, '2026-08-20', 3),
    b('claude', 'claude-r69-unpriced', 'standard', 'd', null, '2026-08-21', 2),
    b('claude', 'claude-sonnet-4-6', 'fast', 'd', null, '2026-08-30', 1),
    b('claude', 'claude-opus-4-6', 'standard', 'h', hourOf('2026-09-02T22:00:00Z'), '2026-09-02', 4),
    b('claude', 'claude-opus-4-6', 'standard', 'h', hourOf('2026-09-03T09:00:00Z'), '2026-09-03', 5),
    b('codex', 'gpt-5.3-codex', 'standard', 'h', hourOf('2026-09-03T10:00:00Z'), '2026-09-03', 6),
    b('codex', 'gpt-5.3-codex', 'standard', 'd', null, '2026-07-15', 9),
  ]
  const agg = fromBuckets(buckets)
  const berlin: TimeConfig = { ...tcfg, zone: 'Europe/Berlin' }
  for (const over of [{}, { tcfg: berlin }, { models: ['claude-opus-4-6'] }, { showCost: false }] as Partial<StatsCtx>[]) {
    const ctx = ctxOf(agg, { ...over, buckets: agg.all() })
    for (const source of ['claude', 'codex'] as Source[]) {
      const range = rangeFor('30d', NOW, ctx.tcfg)
      for (const row of totalsFor(ctx, source, range, previousRange(range), '2026-01-01', true, [])) {
        // The 5 h and 7 d window rows are hour spans (hourSpanRow), not day ranges: not this walk's.
        if (/^(Last 5 h|Last 7 d|Current 5 h window|Current 7 d window)$/.test(row.label)) continue
        const f = filterFor(ctx, source)
        const sum = agg.sum(row.from, row.to, ctx.tcfg, f)
        const cost = agg.cost(row.from, row.to, ctx.tcfg, ctx.pricing, f)
        const want = [tokens(billable({ ...sum, source })), tokens(sum.cacheRead), tokens(sum.output), tokens(sum.requests),
          ctx.showCost ? costText(cost.usd) : '–', ctx.showCost && cost.listUsd > 0 ? costText(cost.listUsd) : null,
          cost.unpricedTokens > 0 || cost.fastUnpricedTokens > 0 || cost.longUnpricedTokens > 0,
          sum.requests > 0 && sum.outputFinal < sum.requests]
        assert.deepEqual([row.usage, row.cacheRead, row.output, row.requests, row.cost, row.listCost, row.costPartial, row.incomplete],
          want, `${source} ${row.label} ${JSON.stringify(over)}`)
      }
    }
    // The sparklines: each provider's Aggregator.series, added in the providers' order.
    const range = rangeFor('7d', NOW, ctx.tcfg)
    const days = daysBetween(addDays(range.to, -13), range.to)
    const series = (metric: 'usage' | 'cost' | 'requests' | 'cacheRead'): number[] => {
      const out = new Array<number>(days.length).fill(0)
      for (const s of ctx.sources) {
        const v = agg.series(days, ctx.tcfg, filterFor(ctx, s), metric, ctx.pricing)
        for (let i = 0; i < out.length; i++) out[i] += v[i]
      }
      return out
    }
    const k = kpis(ctx, range, null)
    const spark = (key: string): number[] | undefined => k.find((x) => x.key === key)?.spark
    assert.deepEqual(spark('usage'), series('usage'))
    // Without costs the cost tile is not built at all.
    assert.deepEqual(spark('cost'), ctx.showCost ? series('cost') : undefined)
    assert.deepEqual(spark('cacheHit'), series('cacheRead'))
    assert.deepEqual(spark('requests'), series('requests'))
  }
})
