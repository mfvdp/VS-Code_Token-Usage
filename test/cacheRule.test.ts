// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 2.0 §3 A1 rule 3: the cache rule moved into the registry without a figure moving. Before 2.0 the
 * rule was written out in four places beside the adapters — `agg.billable`, the bar's composition
 * line (`statusText.compositionLine`), the hit parts (`stats.cacheHitParts`) and the price
 * (`prices.costWith`) —, each testing `source === 'codex'`. Those four formulas are copied here,
 * verbatim but for their names, as the reference; for every bucket of the test worlds and a grid of
 * edge buckets, the shipped functions must give the same value — a number to the last bit
 * (`assert.equal` is `Object.is`), a string to the last character.
 *
 * Synthetic data only, built in memory; nothing is read from or written to disk.
 */

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { cacheHitParts, freshInput } from '../src/adapters'
import { Aggregator, billable } from '../src/agg'
import { t } from '../src/i18n'
import {
  ModelPrice, PricingOptions, US_INFERENCE_MULTIPLIER, WEB_SEARCH_USD_PER_1K, costOfBucket, priceOf,
} from '../src/prices'
import { compact, percentOf } from '../src/render'
import { compositionLine } from '../src/statusText'
import { Bucket, Source, Tier, emptyBucket } from '../src/types'
import { agentWorld } from './fixtures/agentWorld'
import { addCacheSession, agentShareAgg, buildAgg, NOW } from './fixtures/viewFixtures'

// ---------------------------------------------------------------------------
// The four copies as they stood at 4e243b2 (2.0 P1), the reference
// ---------------------------------------------------------------------------

/** agg.ts `billable` before 2.0 P2. */
function oldBillable(b: Bucket): number {
  const fresh = b.source === 'codex' ? Math.max(0, b.input - b.cacheRead) : b.input
  return fresh + b.cacheWrite + b.output
}

/** stats.ts `freshInput` before 2.0 P2: the adapter's (Claude `b.input`, Codex the difference), else `b.input`. */
function oldFreshInput(b: Bucket): number {
  return b.source === 'codex' ? Math.max(0, b.input - b.cacheRead) : b.input
}

/** stats.ts `cacheHitParts` before 2.0 P2. */
function oldCacheHitParts(b: Bucket): { num: number; den: number } {
  return b.source === 'codex'
    ? { num: b.cacheRead, den: b.input }
    : { num: b.cacheRead, den: b.input + b.cacheRead }
}

/** statusText.ts `tokenText`, unchanged — the composition line's figures. */
function tokenText(n: number): string {
  return n > 0 ? compact(n) : '–'
}

/** statusText.ts `compositionLine` before 2.0 P2. */
function oldCompositionLine(b: Bucket, source: Source): string {
  const fresh = source === 'codex' ? Math.max(0, b.input - b.cacheRead) : b.input
  const hit = source === 'codex'
    ? percentOf(b.cacheRead, b.input)
    : percentOf(b.cacheRead, b.input + b.cacheRead)
  const w1h = b.cacheWrite1h > 0 ? ` (1 h ${compact(b.cacheWrite1h)})` : ''
  return t('today: fresh {0} · cache write {1}{2} · cache read {3} · output {4} · reasoning {5} · cache hit {6}',
    tokenText(fresh), tokenText(b.cacheWrite), w1h, tokenText(b.cacheRead), tokenText(b.output),
    tokenText(b.reasoning), hit)
}

/** prices.ts `fastRates`, unchanged — `costWith` reads it. */
function fastRates(p: ModelPrice, baseInput: number): ModelPrice {
  if (!p.fast) return p
  const factor = Number.isFinite(baseInput) && baseInput > 0 ? p.fast.input / baseInput : 1
  return {
    input: p.fast.input,
    output: p.fast.output,
    cacheRead: p.cacheRead * factor,
    cacheWrite5m: p.cacheWrite5m * factor,
    cacheWrite1h: p.cacheWrite1h * factor,
    fast: { ...p.fast },
  }
}

function isFast(b: Bucket): boolean {
  return b.tier === 'fast' || b.tier === 'fast-us'
}

/** prices.ts `costWith` before 2.0 P2: a Codex branch and a branch for everything else. */
function oldCostWith(b: Bucket, price: ModelPrice, multiplier: number, baseInput: number): number {
  const p = isFast(b) ? fastRates(price, baseInput) : price
  const geo = b.tier === 'us' || b.tier === 'fast-us' ? US_INFERENCE_MULTIPLIER : 1
  const M = 1e6
  let tokens: number
  if (b.source === 'codex') {
    const fresh = Math.max(0, b.input - b.cacheRead)
    tokens = (fresh * p.input + b.cacheRead * p.cacheRead + b.output * p.output) / M
  } else {
    const write5m = Math.max(0, b.cacheWrite - b.cacheWrite1h)
    tokens =
      (b.input * p.input +
        write5m * p.cacheWrite5m +
        b.cacheWrite1h * p.cacheWrite1h +
        b.cacheRead * p.cacheRead +
        b.output * p.output) /
      M
  }
  const tools = b.source === 'codex' ? 0 : (b.webSearch / 1000) * WEB_SEARCH_USD_PER_1K
  return (tokens * geo + tools) * multiplier
}

// ---------------------------------------------------------------------------
// The buckets
// ---------------------------------------------------------------------------

/** Every bucket of the view fixtures' worlds: two providers' days, the agent share, the agent tree, the cache sessions. */
function worldBuckets(): Bucket[] {
  const cache = new Aggregator()
  addCacheSession(cache, { sessionId: 'c1', at: NOW - 600_000, write: 40_000, read: 900_000, input: 1200, output: 800 })
  addCacheSession(cache, { sessionId: 'c2', at: NOW - 7_200_000, ttl: '5m', write: 12_000, read: 0, input: 300, output: 90 })
  const aggs = [buildAgg(), buildAgg('session'), agentShareAgg(), agentShareAgg({ asMain: true }), agentWorld().agg, cache]
  return aggs.flatMap((a) => a.all())
}

/**
 * 2 sources and one this build does not know × 4 tiers × 4 models (fast rates, Codex, a family-less
 * Claude model, no price at all) × 6 shapes = 288 buckets. The shapes reach every branch the copies
 * had: cache reads beyond the reported input, a 1 h write larger than the whole write, a bare
 * web-search counter, nothing at all — and odd counters of every kind at once.
 */
function edgeBuckets(): Bucket[] {
  const shapes: Array<Partial<Bucket>> = [
    { input: 4000, cacheWrite: 2000, cacheWrite1h: 500, cacheRead: 90_000, output: 3000, reasoning: 900, webSearch: 3 },
    { input: 100, cacheRead: 500, output: 7 },
    { input: 1234, cacheWrite: 300, cacheWrite1h: 900, cacheRead: 77, output: 11, webSearch: 1 },
    { webSearch: 250 },
    {},
    // Odd counters of every kind at once, the 1 h write a part of the write.
    { input: 123_457, cacheWrite: 98_765, cacheWrite1h: 4_321, cacheRead: 7_777_777, output: 33_333, webSearch: 13 },
  ]
  const out: Bucket[] = []
  for (const source of ['claude', 'codex', 'gemini'] as Source[]) {
    for (const tier of ['standard', 'fast', 'us', 'fast-us'] as Tier[]) {
      for (const model of ['claude-opus-4-6', 'gpt-5.3-codex', 'claude-sonnet-4-6', 'no-such-model-x']) {
        for (const shape of shapes) {
          out.push({ ...emptyBucket(source, model, false, tier, 'd', null, '2026-09-03'), requests: 1, ...shape })
        }
      }
    }
  }
  return out
}

/** The price a bucket had before 2.0 P2, at the options given; null where `costOfBucket` has no price. */
function oldCost(b: Bucket, opts?: PricingOptions): { usd: number; listUsd: number } | 'unpriced' | null {
  const lookup = priceOf(b.model, b.day, opts)
  if (!lookup) return null
  if (isFast(b) && !lookup.price.fast) return 'unpriced'
  const m = opts?.multiplier ?? 1
  const baseInput = lookup.rule ? lookup.rule.input : lookup.price.input
  const usd = oldCostWith(b, lookup.price, m, baseInput)
  let listUsd = oldCostWith(b, lookup.price, 1, baseInput)
  if (opts?.overrides) {
    const list = priceOf(b.model, b.day)
    listUsd = list ? oldCostWith(b, list.price, 1, list.rule ? list.rule.input : list.price.input) : usd
  }
  return { usd, listUsd }
}

const CONTRACT: PricingOptions = { overrides: {}, multiplier: 0.8, unknownModel: 'strict' }

// ---------------------------------------------------------------------------
// 2.1.3 F1 (review R5-2): Codex's rule as it stands since — its cache writes inside the input as well, and billed
// ---------------------------------------------------------------------------

/**
 * Fresh input of a Codex bucket since 2.1.3: OpenAI's `cache_write_tokens` is a part of `input_tokens` ("1,000 input
 * tokens are ordinary input: 12000 - 4000 - 7000"), so the writes come out of the input with the reads.
 */
function codexFresh213(b: Bucket): number {
  return Math.max(0, b.input - b.cacheRead - b.cacheWrite)
}

/** The 2.0 one-formula `costWith` read for Codex since 2.1.3: the writes priced at the rule's write rates. */
function codexCostWith213(b: Bucket, price: ModelPrice, multiplier: number, baseInput: number): number {
  const p = isFast(b) ? fastRates(price, baseInput) : price
  const geo = b.tier === 'us' || b.tier === 'fast-us' ? US_INFERENCE_MULTIPLIER : 1
  let sum = codexFresh213(b) * p.input
  sum += Math.max(0, b.cacheWrite - b.cacheWrite1h) * p.cacheWrite5m
  sum += b.cacheWrite1h * p.cacheWrite1h
  sum += b.cacheRead * p.cacheRead
  sum += b.output * p.output
  return (sum / 1e6) * geo * multiplier
}

/** The composition line drawn for Codex since 2.1.3. */
function codexCompositionLine213(b: Bucket): string {
  const w1h = b.cacheWrite1h > 0 ? ` (1 h ${compact(b.cacheWrite1h)})` : ''
  return t('today: fresh {0} · cache write {1}{2} · cache read {3} · output {4} · reasoning {5} · cache hit {6}',
    tokenText(codexFresh213(b)), tokenText(b.cacheWrite), w1h, tokenText(b.cacheRead), tokenText(b.output),
    tokenText(b.reasoning), percentOf(b.cacheRead, b.input))
}

/** The reference price of a bucket: the 2.0 copies for Claude and Gemini CLI, the 2.1.3 reading for Codex. */
function refCost(b: Bucket, opts?: PricingOptions): { usd: number; listUsd: number } | 'unpriced' | null {
  if (b.source !== 'codex') return oldCost(asOld(b), opts)
  const lookup = priceOf(b.model, b.day, opts)
  if (!lookup) return null
  if (isFast(b) && !lookup.price.fast) return 'unpriced'
  const baseInput = lookup.rule ? lookup.rule.input : lookup.price.input
  const usd = codexCostWith213(b, lookup.price, opts?.multiplier ?? 1, baseInput)
  let listUsd = codexCostWith213(b, lookup.price, 1, baseInput)
  if (opts?.overrides) {
    const list = priceOf(b.model, b.day)
    listUsd = list ? codexCostWith213(b, list.price, 1, list.rule ? list.rule.input : list.price.input) : usd
  }
  return { usd, listUsd }
}

/**
 * 2.0 P5 (pinned and changed: Gemini CLI is a provider now, and its cache rule is Codex's — cache reads inside the input,
 * no cache write billed, no server tool priced. At 4e243b2 the id was unknown and every old copy gave it the plain
 * reading; so a Gemini bucket is compared with the old formulas read as Codex's — the one rule it has).
 */
function asOld<T extends { source: Source }>(b: T): T {
  return b.source === 'gemini' ? { ...b, source: 'codex' } : b
}
const oldIdOf = (source: Source): Source => (source === 'gemini' ? 'codex' : source)

// 2.1.3 F1 (review R5-2, pinned and changed: a Codex bucket is held to Codex's reading since 2.1.3 — its cache writes a
// part of its input and billed —, a Claude or a Gemini CLI bucket to the four old copies, to the last bit as before).
test('the cache rule moved into the registry and no figure moved: billable, fresh input, the hit parts, the composition line and the price equal the four old copies on every bucket of the view fixture worlds and 288 edge buckets (2.0 §3 A1 rule 3)', () => {
  const world = worldBuckets()
  const edges = edgeBuckets()
  // 41 at 2.0 P2: a world that grows is fine, one that empties would make the comparison vacuous.
  assert.ok(world.length >= 41, `${world.length} world buckets`)
  assert.equal(edges.length, 288)
  // The worlds are the view fixtures': both providers, and Claude's 5 m and 1 h writes among them.
  assert.ok(world.some((b) => b.source === 'claude') && world.some((b) => b.source === 'codex'))
  assert.ok(world.some((b) => b.cacheWrite1h > 0) && world.some((b) => b.cacheRead > 0))
  let priced = 0
  for (const b of [...world, ...edges]) {
    const at = `${b.source}/${b.model}/${b.tier}/${b.day}/${b.hour}`
    const codex = b.source === 'codex'
    assert.equal(billable(b), codex ? codexFresh213(b) + b.cacheWrite + b.output : oldBillable(asOld(b)), `billable ${at}`)
    assert.equal(freshInput(b), codex ? codexFresh213(b) : oldFreshInput(asOld(b)), `freshInput ${at}`)
    assert.deepEqual(cacheHitParts(b), oldCacheHitParts(asOld(b)), `cacheHitParts ${at}`)
    // The bar draws the line for the provider it sums, whatever the summed bucket's own source says.
    for (const source of ['claude', 'codex', 'gemini'] as Source[]) {
      const want = source === 'codex' ? codexCompositionLine213(b) : oldCompositionLine(b, oldIdOf(source))
      assert.equal(compositionLine(b, source), want, `compositionLine ${source} ${at}`)
    }
    for (const opts of [undefined, CONTRACT]) {
      const want = refCost(b, opts)
      const got = costOfBucket(b, opts)
      if (want === null) {
        assert.equal(got, null, `cost ${at}`)
      } else if (want === 'unpriced') {
        assert.equal(got?.unpriced, true, `cost ${at}`)
        assert.equal(got?.usd, 0, `cost ${at}`)
      } else {
        assert.ok(got !== null, `cost ${at}`)
        assert.equal(got.usd, want.usd, `cost ${at}`)
        assert.equal(got.listUsd, want.listUsd, `list cost ${at}`)
        if (want.usd > 0) priced++
      }
    }
  }
  // Enough of them carried a price for the comparison to mean something.
  assert.ok(priced > 250, `only ${priced} priced comparisons`)
})

// ---------------------------------------------------------------------------
// 2.1.3 F1 (review R5-2): one Codex response with cache writes, through every view
// ---------------------------------------------------------------------------

/**
 * Review R5-2: a Codex response of 100,000 input tokens — 40,000 of them cache reads and 60,000 cache writes, both a
 * part of the input as OpenAI reports them (codex-rs `parses_cache_write_token_usage`: input 100 = cached 40 + write 60)
 * — and 10,000 output tokens, by gpt-5.6-terra on the day its write rate was read. Its usage is 70,000 (fresh input 0,
 * the writes once, the output; 2.1.2 said 130,000, the writes twice) and its cost $0.278 (the writes at the page's 30m
 * write rate, $2.50 per 1M; 2.1.2 said $0.248, at the input rate). The Summary, the Models table, the export and the
 * status bar each say so — one chain, not four copies.
 */
test('2.1.3 F1 (review R5-2): a Codex response with cache writes counts each written token once and prices it at the 30-minute write rate — the Summary, the Models table, the export and the status bar agree', () => {
  const { codexMeta, codexTokenCount, codexTurnContext, ctxFor } = require('./fixtures/helpers') as typeof import('./fixtures/helpers')
  const { buildViewModel } = require('../src/viewModel') as typeof import('../src/viewModel')
  const { toJson } = require('../src/exporter') as typeof import('../src/exporter')
  const { buildItems } = require('../src/statusText') as typeof import('../src/statusText')
  const { makeConfig, makeInput, timeConfig } = require('./fixtures/viewFixtures') as typeof import('./fixtures/viewFixtures')
  const { PRICES_RECHECKED } = require('../src/prices') as typeof import('../src/prices')
  const { rangeFor } = require('../src/time') as typeof import('../src/time')

  const now = Date.parse(`${PRICES_RECHECKED}T12:00:00Z`)
  const at = now - 2 * 3_600_000
  const agg = new Aggregator()
  const cur = { offset: 0, size: 0, ino: 7, dev: 1 }
  const ctx = ctxFor({ file: '/virtual/codex/sessions/rollout-r52.jsonl' })
  for (const line of [
    codexMeta({ ts: at - 60_000 }),
    codexTurnContext(at - 60_000, 'gpt-5.6-terra'),
    codexTokenCount({ ts: at, total: { input: 100_000, cached: 40_000, write: 60_000, output: 10_000, total: 110_000 } }),
  ]) agg.addCodexLine(line, cur, ctx)
  const [b] = agg.all()
  assert.deepEqual([b.source, b.model, b.input, b.cacheRead, b.cacheWrite, b.cacheWrite1h, b.output],
    ['codex', 'gpt-5.6-terra', 100_000, 40_000, 60_000, 0, 10_000])
  // The chain: fresh input 0, usage 70,000, cost (0 × $2 + 60,000 × $2.50 + 40,000 × $0.20 + 10,000 × $12) / 1M.
  assert.equal(freshInput(b), 0)
  assert.equal(billable(b), 70_000)
  const cost = costOfBucket(b)
  assert.ok(cost !== null && !cost.unpriced && cost.ruleFrom === PRICES_RECHECKED)
  assert.ok(Math.abs(cost.usd - 0.278) < 1e-12, `${cost.usd}`)
  // A day before the write rate was read keeps the table's figures then: the writes at the input rate, $0.248.
  const before = costOfBucket({ ...b, day: '2026-12-03' })
  assert.ok(before !== null && Math.abs(before.usd - 0.248) < 1e-12, `${before?.usd}`)

  const cfg = makeConfig({ 'tokenPace.statusBar.show': ['tokens', 'cost'], 'tokenPace.summary.scope': 'codex' })
  const tcfg = timeConfig(cfg)
  const day = PRICES_RECHECKED
  // The Models table and the Summary.
  const vm = buildViewModel({ ...makeInput({ agg, cfg, range: rangeFor('today', now, tcfg, day) }), now })
  const row = vm.models.rows.find((r) => r.model === 'gpt-5.6-terra')
  assert.ok(row, vm.models.rows.map((r) => r.model).join())
  assert.equal(row.usage, 70_000)
  assert.ok(Math.abs(row.cost - 0.278) < 1e-12, `${row.cost}`)
  const summary = vm.digest.join('\n')
  assert.ok(summary.includes('70K') && !summary.includes('130K'), summary)
  assert.ok(summary.includes('$0.28') && !summary.includes('$0.25'), summary)
  // The export: the bucket's input as Codex recorded it, its writes, and the usage and cost of the chain.
  const j = JSON.parse(toJson(agg, { from: day, to: day }, cfg, tcfg, now)) as {
    buckets: Array<{ input: number; cacheWrite5m: number; cacheRead: number; costUsd: number }>; totals: { usage: number; input: number; costUsd: number }
  }
  assert.deepEqual([j.buckets[0].input, j.buckets[0].cacheWrite5m, j.buckets[0].cacheRead, j.buckets[0].costUsd], [100_000, 60_000, 40_000, 0.278])
  assert.equal(j.totals.usage, 70_000)
  assert.equal(j.totals.input, 100_000)
  // The status bar's tokens and cost items, today, Codex.
  const items = buildItems({ quotas: [], agg, cfg, now, forecasts: new Map(), role: 'single', scanning: false, consent: 'granted' })
  const texts = items.map((m) => m.text)
  assert.ok(texts.includes('Σ 70K · today'), texts.join(' | '))
  assert.ok(texts.includes('~$0.28 · today'), texts.join(' | '))
})
