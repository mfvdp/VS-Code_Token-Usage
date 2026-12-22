// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Claude Haiku 5.5, priced by prompt length: which tier the Claude reader files a reply under, that no path — a streamed
 * reply, a roll-up, a save, a re-read — counts it twice or loses it, that usage stored without its prompt length stays
 * unpriced until its transcript is read again, and that every other Claude model is filed as before. The generated
 * histories of the same model are in carryScenario.part2.test.ts.
 */

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import * as path from 'path'
import { Aggregator, CarryRule } from '../src/agg'
import { modelTable } from '../src/stats'
import { toCsv, toJson } from '../src/exporter'
import { PRICES, claudeTier, costOfBucket } from '../src/prices'
import { projectKeyOf } from '../src/project'
import { TimeConfig } from '../src/time'
import { Bucket, Snapshot, Tier } from '../src/types'
import { CLAUDE_MAIN, claudeLine, ctxFor } from './fixtures/helpers'
import { makeConfig, timeConfig } from './fixtures/viewFixtures'

const HAIKU = 'claude-haiku-5-5'
const DAY = 86_400_000
const HOUR = 3_600_000
/** 2026-12-22 12:00 UTC. */
const NOW = Date.UTC(2026, 11, 22, 12, 0)
const utc: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
const CTX = ctxFor()

interface Usage {
  input?: number; cacheWrite?: number; cacheWrite1h?: number; cacheRead?: number; output?: number
  webSearch?: number; speed?: 'fast'; geo?: 'us'
}
let n = 0
function reply(agg: Aggregator, usage: Usage, o: { ts?: number; model?: string; id?: string; final?: boolean; ctx?: typeof CTX } = {}): string {
  const id = o.id ?? `msg_len_${++n}`
  agg.addClaudeLine(claudeLine({ id, ts: o.ts ?? NOW, model: o.model ?? HAIKU, final: o.final ?? true, usage }), o.ctx ?? CTX)
  return id
}
const fresh = (): Aggregator => { const a = new Aggregator(); a.timeConfig = utc; return a }
const snapOf = (a: Aggregator): Snapshot => JSON.parse(JSON.stringify(a.toSnapshot()))
const tiers = (a: Aggregator): string[] => a.all().map((b) => `${b.tier}:${b.input}/${b.cacheRead}/${b.cacheWrite}/${b.output}:${b.requests}`).sort()
const FIELDS = ['input', 'cacheWrite', 'cacheWrite1h', 'cacheRead', 'output', 'reasoning', 'requests', 'outputFinal', 'webSearch', 'webFetch'] as const
const totals = (a: Aggregator): Record<string, number> => Object.fromEntries(FIELDS.map((f) => [f, a.all().reduce((s, b) => s + b[f], 0)]))
/** With no reply held open any more (`Snapshot.pending`): most of a history, which the carry compares bucket by bucket. */
function settled(s: Snapshot): Snapshot {
  s.pending = {}
  return s
}
/** The snapshot as 2.1.3 and earlier wrote it: no prompt length on a bucket or an open message. */
function unfiled(s: Snapshot): Snapshot {
  const old: Partial<Record<Tier, Tier>> = { short: 'standard', long: 'standard', 'short-us': 'us', 'long-us': 'us' }
  for (const x of [...s.buckets, ...Object.values(s.pending)]) x.tier = old[x.tier] ?? x.tier
  return s
}
const close = (a: number, b: number, what = ''): void => assert.ok(Math.abs(a - b) < 1e-9, `${what} ${a} ≠ ${b}`)

test('a Haiku 5.5 reply is filed by its own prompt length: short at exactly 100,000 tokens, long at 100,001 — fresh input, cache reads and cache writes all count, output does not', () => {
  const at = (u: Usage): string => { const a = fresh(); reply(a, u); assert.equal(a.all().length, 1); return a.all()[0].tier }
  assert.equal(at({ input: 100_000, output: 5_000 }), 'short')
  assert.equal(at({ input: 100_001 }), 'long')
  assert.equal(at({ input: 10, cacheRead: 99_990 }), 'short')
  assert.equal(at({ input: 10, cacheRead: 99_991 }), 'long')
  assert.equal(at({ input: 10, cacheWrite: 40_000, cacheWrite1h: 40_000, cacheRead: 59_990 }), 'short')
  assert.equal(at({ input: 10, cacheWrite: 40_001, cacheRead: 59_990 }), 'long')
  // US-only inference is filed by length as well; a fast turn keeps its tier (no fast rate is on file).
  assert.equal(at({ input: 100_000, geo: 'us' }), 'short-us')
  assert.equal(at({ input: 100_001, geo: 'us' }), 'long-us')
  assert.equal(at({ input: 100_001, speed: 'fast' }), 'fast')
  assert.equal(at({ input: 5, speed: 'fast', geo: 'us' }), 'fast-us')
})

test('two Haiku 5.5 replies of one hour on both sides of the threshold are two buckets, each at its own rates; the US factor covers both', () => {
  const a = fresh()
  reply(a, { input: 1_000, cacheWrite: 30_000, cacheWrite1h: 10_000, cacheRead: 50_000, output: 2_000, webSearch: 1 })
  reply(a, { input: 1_000, cacheWrite: 30_000, cacheWrite1h: 10_000, cacheRead: 150_000, output: 2_000 })
  assert.deepEqual(tiers(a), ['long:1000/150000/30000/2000:1', 'short:1000/50000/30000/2000:1'])
  const short = (1_000 * 0.1 + 20_000 * 0.125 + 10_000 * 0.2 + 50_000 * 0.01 + 2_000 * 0.5) / 1e6
  const long = (1_000 * 0.5 + 20_000 * 0.625 + 10_000 * 1 + 150_000 * 0.05 + 2_000 * 2.5) / 1e6
  const c = a.cost('2026-12-22', '2026-12-22', utc, {})
  close(c.usd, short + long + 0.01)
  assert.deepEqual([c.unpricedTokens, c.unpricedModels, c.longUnpricedTokens], [0, [], 0])
  const us = fresh()
  reply(us, { input: 1_000, cacheWrite: 30_000, cacheWrite1h: 10_000, cacheRead: 50_000, output: 2_000, geo: 'us' })
  reply(us, { input: 1_000, cacheWrite: 30_000, cacheWrite1h: 10_000, cacheRead: 150_000, output: 2_000, geo: 'us' })
  close(us.cost('2026-12-22', '2026-12-22', utc, {}).usd, (short + long) * 1.1)
})

test('every other Claude model is filed as before, at any prompt length', () => {
  for (const model of [...Object.keys(PRICES).filter((m) => m.startsWith('claude-') && m !== HAIKU), 'claude-mystery-9']) {
    const a = fresh()
    reply(a, { input: 500_000 }, { model })
    reply(a, { input: 500_000, geo: 'us' }, { model })
    assert.deepEqual(a.all().map((b) => b.tier).sort(), ['standard', 'us'], model)
    for (const t of ['standard', 'us', 'fast', 'fast-us'] as Tier[]) assert.equal(claudeTier(t, model, '2026-12-22', 1e6), t)
  }
  // The dated and the gateway spelling are the same model.
  const a = fresh()
  reply(a, { input: 1 }, { model: 'claude-haiku-5-5-20261020' })
  reply(a, { input: 1 }, { model: 'anthropic/claude-haiku-5-5' })
  assert.deepEqual(a.all().map((b) => b.tier), ['short', 'short'])
})

test('the lines of one streamed Haiku 5.5 reply stay one reply: repeated figures add nothing, and a later line that takes the prompt over the threshold moves the whole reply to long', () => {
  const a = fresh()
  const other = { input: 7_000, cacheRead: 1_000, output: 11 }
  reply(a, other)
  const u = { input: 2_000, cacheRead: 90_000, cacheWrite: 4_000, cacheWrite1h: 1_000 }
  const id = reply(a, { ...u, output: 3 }, { final: false })
  reply(a, { ...u, output: 3 }, { id, final: false })
  assert.deepEqual(tiers(a), ['short:9000/91000/4000/14:2'])
  // The closing line states cumulative figures: 100,001 tokens of prompt now.
  reply(a, { ...u, input: 6_001, output: 40, webSearch: 2 }, { id })
  assert.deepEqual(tiers(a), ['long:6001/90000/4000/40:1', 'short:7000/1000/0/11:1'])
  const long = a.all().find((b) => b.tier === 'long')!
  assert.deepEqual([long.cacheWrite1h, long.outputFinal, long.webSearch], [1_000, 1, 2])
  assert.deepEqual(totals(a), { input: 13_001, cacheWrite: 4_000, cacheWrite1h: 1_000, cacheRead: 91_000, output: 51, reasoning: 0, requests: 2, outputFinal: 2, webSearch: 2, webFetch: 0 })
  // A shrunken repeat does not bring it back; alone in its bucket, a moved reply leaves none behind.
  reply(a, { input: 1, output: 40 }, { id })
  assert.equal(tiers(a)[0], 'long:6001/90000/4000/40:1')
  const b = fresh()
  const only = reply(b, { input: 90_000, output: 1 }, { final: false })
  reply(b, { input: 120_000, output: 9 }, { id: only })
  assert.deepEqual(tiers(b), ['long:120000/0/0/9:1'])
})

test('a reply that crosses the threshold after a save, a roll-up of its hour, or under a project moves within the bucket that holds it', () => {
  const ctx = ctxFor({ attribution: 'project', projectSalt: 'salt' })
  const a = fresh()
  const id = reply(a, { input: 90_000, output: 1 }, { ts: NOW - 60 * DAY, final: false, ctx })
  a.rollup(NOW, 45, 400, utc)
  const back = Aggregator.fromSnapshot(snapOf(a), 'project')
  back.timeConfig = utc
  assert.equal(back.all()[0].res, 'd')
  const key = back.all()[0].project
  reply(back, { input: 130_000, output: 9 }, { ts: NOW - 60 * DAY, id, ctx })
  const all = back.all()
  assert.deepEqual(all.map((b) => [b.tier, b.res, b.input, b.output, b.requests, b.outputFinal, b.project]), [['long', 'd', 130_000, 9, 1, 1, key]])
})

test('the snapshot keeps the prompt length: buckets, open messages and roll-ups under their tiers, the same cost after a save and a restore', () => {
  const a = fresh()
  for (const ts of [NOW, NOW - 60 * DAY, NOW - 500 * DAY]) {
    reply(a, { input: 50_000, output: 10 }, { ts })
    reply(a, { input: 150_000, output: 10, geo: 'us' }, { ts })
  }
  const open = reply(a, { input: 60_000 }, { final: false })
  a.rollup(NOW, 45, 400, utc)
  const s = snapOf(a)
  assert.deepEqual(s.buckets.map((b) => `${b.res} ${b.tier}`).sort(), ['d long-us', 'd short', 'h long-us', 'h short', 'm long-us', 'm short'])
  assert.equal(s.pending[open].tier, 'short')
  const back = Aggregator.fromSnapshot(s)
  assert.deepEqual(back.all(), a.all())
  assert.equal(back.cost('2025-01-01', '2026-12-31', utc, {}).usd, a.cost('2025-01-01', '2026-12-31', utc, {}).usd)
  assert.equal(back.cost('2025-01-01', '2026-12-31', utc, {}).unpricedTokens, 0)
})

test('usage stored without its prompt length stays unpriced beside the new, filed usage of the same hour — also a reply that was being written then, and under the family fallback', () => {
  const stored = fresh()
  reply(stored, { input: 80_000, output: 100 })
  const open = reply(stored, { input: 70_000, output: 1 }, { final: false })
  const a = Aggregator.fromSnapshot(unfiled(snapOf(stored)))
  a.timeConfig = utc
  reply(a, { input: 80_000, output: 100 })
  // The open reply goes on in the bucket that holds its first lines, over the threshold too.
  reply(a, { input: 170_000, output: 50 }, { id: open })
  assert.deepEqual(tiers(a), ['short:80000/0/0/100:1', 'standard:250000/0/0/150:2'])
  for (const unknownModel of ['strict', 'family'] as const) {
    const c = a.cost('2026-12-22', '2026-12-22', utc, { unknownModel })
    close(c.usd, (80_000 * 0.1 + 100 * 0.5) / 1e6)
    assert.deepEqual([c.unpricedTokens, c.unpricedModels, c.familyPriced], [250_150, [HAIKU], []])
  }
  const c = costOfBucket(a.all().find((b) => b.tier === 'standard')!)
  assert.deepEqual([c?.unpriced, c?.reason, c?.usd], [true, 'no price', 0])
})

for (const rule of ['max', 'before'] as CarryRule[]) for (const held of [true, false]) {
  test(`a re-read files what the transcripts still hold and keeps the rest unpriced (${rule}, the stored replies ${held ? 'still held open' : 'settled'}): no figure twice, none lost, and a second one changes nothing`, () => {
    const build = (gone: boolean): Aggregator => {
      const a = fresh()
      n = 9_000
      // Deleted since: 40 days back, and (under `max` alone, whose cells are compared) one in an hour of the kept ones.
      const lost: Usage[] = [{ input: 30_000, output: 7 }, { input: 140_000, output: 8 }]
      for (const u of lost) if (gone) reply(a, u, { ts: NOW - 40 * DAY }); else n++
      if (gone && rule === 'max') reply(a, { input: 20_000, output: 5 }, { ts: NOW - HOUR }); else n++
      reply(a, { input: 60_000, output: 10 }, { ts: NOW - HOUR })
      reply(a, { input: 160_000, output: 20 }, { ts: NOW - HOUR })
      reply(a, { input: 1_000, cacheRead: 160_000, output: 30, geo: 'us' }, { ts: NOW - HOUR })
      reply(a, { input: 40, output: 4 }, { ts: NOW - HOUR, model: 'claude-opus-5-6' })
      return a
    }
    const stored = build(true)
    const keep = held ? (x: Snapshot): Snapshot => x : settled
    const old = keep(unfiled(snapOf(stored)))
    const carry = (from: Snapshot): Aggregator => {
      const re = build(false)
      re.carryHistory(Aggregator.carryFrom(from), NOW, rule)
      return re
    }
    const once = carry(old)
    assert.deepEqual(totals(once), totals(stored))
    const kept = rule === 'max' ? 170_000 + 20_000 : 170_000
    assert.deepEqual(tiers(once), [
      'long-us:1000/160000/0/30:1', 'long:160000/0/0/20:1', 'short:60000/0/0/10:1', 'standard:170000/0/0/15:2', 'standard:40/0/0/4:1',
      ...(rule === 'max' ? ['standard:20000/0/0/5:1'] : []),
    ].sort())
    const c = once.cost('2026-01-01', '2026-12-31', utc, {})
    assert.equal(c.unpricedTokens, kept + 15 + (rule === 'max' ? 5 : 0))
    const twice = carry(keep(snapOf(once)))
    assert.deepEqual(tiers(twice), tiers(once))
    // Filed on both sides: a reply gone since keeps its tier.
    const filed = build(true)
    const re = build(false)
    re.carryHistory(Aggregator.carryFrom(keep(snapOf(filed))), NOW, rule)
    assert.deepEqual(totals(re), totals(filed))
    assert.equal(re.cost('2026-01-01', '2026-12-31', utc, {}).unpricedTokens, 0)
  })
}

test('a re-read under attribution finds stored usage without its prompt length under other projects: the rest stays, nothing twice', () => {
  const project = (slug: string) => ctxFor({ attribution: 'project', projectSalt: 'salt', file: CLAUDE_MAIN.replace(/(projects[\\/])[^\\/]+/, (_, p) => `${p}${slug}`) })
  const [pa, pb] = [project('-home-u-a'), project('-home-u-b')]
  const stored = Aggregator.fromSnapshot(undefined, 'project')
  stored.timeConfig = utc
  reply(stored, { input: 50_000 }, { id: 'msg_pa', ctx: pa })
  reply(stored, { input: 50_000 }, { id: 'msg_pb', ctx: pb })
  // The first is gone; the second comes back under another folder.
  const re = Aggregator.fromSnapshot(undefined, 'project')
  re.timeConfig = utc
  reply(re, { input: 50_000 }, { id: 'msg_pb', ctx: project('-home-u-c') })
  re.carryHistory(Aggregator.carryFrom(settled(unfiled(snapOf(stored)))), NOW, 'max')
  const all = re.all().map((b) => [b.tier, b.input, b.requests, b.project]).sort()
  assert.equal(all.reduce((s, b) => s + (b[1] as number), 0), 100_000)
  assert.deepEqual(all.map((b) => b[0]), ['short', 'standard'])
  assert.equal(all[0][3], projectKeyOf('salt', '-home-u-c'))
})

test('of the unfiled usage of two projects, what stays after a re-read is that of the project whose transcript is gone', () => {
  const project = (slug: string) => ctxFor({ attribution: 'project', projectSalt: 'salt', file: CLAUDE_MAIN.replace(/(projects[\\/])[^\\/]+/, (_, p) => `${p}${slug}`) })
  const slugs = ['-home-u-a', '-home-u-b']
  for (const [gone, left] of [slugs, [...slugs].reverse()]) {
    const build = (which: string[]): Aggregator => {
      const a = Aggregator.fromSnapshot(undefined, 'project')
      a.timeConfig = utc
      for (const s of which) reply(a, { input: 50_000 }, { id: `msg_${s}`, ctx: project(s) })
      return a
    }
    const re = build([left])
    re.carryHistory(Aggregator.carryFrom(settled(unfiled(snapOf(build(slugs))))), NOW, 'max')
    assert.deepEqual(re.all().map((b) => [b.tier, b.input, b.project]).sort(), [['short', 50_000, projectKeyOf('salt', left)], ['standard', 50_000, projectKeyOf('salt', gone)]])
  }
})

test('a filed reply that comes back under another project takes nothing from the unfiled usage stored under that project', () => {
  const project = (slug: string) => ctxFor({ attribution: 'project', projectSalt: 'salt', file: CLAUDE_MAIN.replace(/(projects[\\/])[^\\/]+/, (_, p) => `${p}${slug}`) })
  const attributed = (): Aggregator => { const a = Aggregator.fromSnapshot(undefined, 'project'); a.timeConfig = utc; return a }
  // Stored: 50,000 unfiled tokens of project a, whose transcript is gone, and a filed reply of project b.
  const before = attributed()
  reply(before, { input: 50_000 }, { id: 'msg_gone', ctx: project('-home-u-a') })
  const stored = Aggregator.fromSnapshot(unfiled(snapOf(before)), 'project')
  stored.timeConfig = utc
  reply(stored, { input: 50_000 }, { id: 'msg_moved', ctx: project('-home-u-b') })
  // The re-read finds the second under project a.
  const re = attributed()
  reply(re, { input: 50_000 }, { id: 'msg_moved', ctx: project('-home-u-a') })
  re.carryHistory(Aggregator.carryFrom(settled(snapOf(stored))), NOW, 'max')
  const a = projectKeyOf('salt', '-home-u-a')
  assert.deepEqual(re.all().map((b) => [b.tier, b.input, b.requests, b.project]).sort(), [['short', 50_000, 1, a], ['standard', 50_000, 1, a]])
})

test('a model not filed by prompt length is compared tier by tier as before: a stored Gemini `standard` figure stays beside a new `long` one', () => {
  const gemini = (tier: Tier): Snapshot => {
    const a = fresh()
    reply(a, { input: 50_000 }, { id: 'msg_shape' })
    const s = settled(snapOf(a))
    for (const b of s.buckets) Object.assign(b, { source: 'gemini', model: 'gemini-3.1-pro-preview', tier })
    return s
  }
  const re = Aggregator.fromSnapshot(gemini('long'))
  re.timeConfig = utc
  re.carryHistory(Aggregator.carryFrom(gemini('standard')), NOW, 'max')
  assert.deepEqual(tiers(re), ['long:50000/0/0/0:1', 'standard:50000/0/0/0:1'])
})

test('a long gemini-2.5-pro response of the days since its reroute is filed as 2.1.3 stored it: a re-read counts it once', () => {
  const file = path.join('/virtual', 'gemini-home', 'tmp', 'app', 'chats', 'session-2026-12-10T12-00-0a1b2c3d.jsonl')
  const ctx = ctxFor({ file })
  const read = (): Aggregator => {
    const a = fresh()
    const line = JSON.stringify({
      id: 'g-long', timestamp: new Date(Date.UTC(2026, 11, 10, 12)).toISOString(), type: 'gemini', content: [],
      model: 'gemini-2.5-pro', tokens: { input: 300_000, output: 10, total: 300_010 },
    })
    assert.equal(a.addGeminiLine(line, { offset: 0, size: 0, ino: 0, dev: 0 }, ctx), true)
    return a
  }
  const stored = settled(snapOf(read()))
  for (const b of stored.buckets) b.tier = 'long'
  const re = read()
  re.carryHistory(Aggregator.carryFrom(stored), NOW, 'max')
  assert.deepEqual(tiers(re), ['long:300000/0/0/10:1'])
})

test('a reply both sides hold open under different tiers is brought to one: stored unfiled, or read further by one side than the other', () => {
  const lines = (a: Aggregator, k: number): Aggregator => {
    const L = [{ input: 90_000, output: 1 }, { input: 90_000, output: 5 }, { input: 120_000, output: 9 }]
    for (const u of L.slice(0, k)) reply(a, u, { id: 'msg_open', final: false })
    return a
  }
  for (const [stored, read, old] of [[1, 2, true], [2, 1, true], [1, 3, false], [3, 1, false], [3, 1, true], [1, 3, true]] as const) {
    const s = snapOf(lines(fresh(), stored))
    const re = lines(fresh(), read)
    re.carryHistory(Aggregator.carryFrom(old ? unfiled(s) : s), NOW, 'max')
    const most = Math.max(stored, read)
    const what = `${stored} lines stored${old ? ' unfiled' : ''}, ${read} read`
    assert.deepEqual(tiers(re), [most === 3 ? 'long:120000/0/0/9:1' : 'short:90000/0/0/5:1'], what)
    // Its last line adds its growth once.
    reply(re, { input: 120_000, output: 30 }, { id: 'msg_open' })
    assert.deepEqual(tiers(re), ['long:120000/0/0/30:1'], what)
  }
})

test('the Models table marks a long prompt with the word it has for Gemini, a short one with nothing; the unfiled row says no price is on file; the exports name every tier', () => {
  const cfg = makeConfig()
  const tcfg = timeConfig(cfg)
  const stored = fresh()
  reply(stored, { input: 5_000, output: 1 })
  const a = Aggregator.fromSnapshot(unfiled(snapOf(stored)))
  for (const [input, geo] of [[10_000, undefined], [110_000, undefined], [20_000, 'us'], [120_000, 'us']] as const) reply(a, { input, output: 1, ...(geo ? { geo } : {}) })
  const range = { from: '2026-12-21', to: '2026-12-23' }
  const { rows } = modelTable({ agg: a, tcfg, pricing: {}, now: NOW, sources: ['claude'], models: [], showCost: true }, { ...range, label: '', preset: 'custom' }, { key: 'usage', dir: 'asc' }, 10)
  assert.deepEqual(rows.map((r) => [r.tier, r.tierMarks, r.priced, r.price]), [
    ['standard', [], 'none', 'no price on file'],
    ['short', [], 'exact', '$0.10 / $0.50 per 1M, list as of 2026-12-22'],
    ['short-us', ['us'], 'exact', '$0.10 / $0.50 per 1M, list as of 2026-12-22'],
    ['long', ['long'], 'exact', '$0.50 / $2.50 per 1M, list as of 2026-12-22'],
    ['long-us', ['long', 'us'], 'exact', '$0.50 / $2.50 per 1M, list as of 2026-12-22'],
  ])
  const csv = toCsv(a, range, cfg, tcfg).trim().split('\n').slice(1, -1).map((l) => l.split(','))
  assert.deepEqual(csv.map((r) => [r[5], r[7], r[17], r[19]]).sort(), [
    ['long', '110000', 'exact', '2026-12-04'], ['long-us', '120000', 'exact', '2026-12-04'], ['short', '10000', 'exact', '2026-12-04'],
    ['short-us', '20000', 'exact', '2026-12-04'], ['standard', '5000', 'none', ''],
  ])
  const j = JSON.parse(toJson(a, range, cfg, tcfg, NOW)) as { schema_version: number; buckets: Bucket[] }
  assert.equal(j.schema_version, 7)
  assert.deepEqual(j.buckets.map((b) => b.tier).sort(), ['long', 'long-us', 'short', 'short-us', 'standard'])
})
