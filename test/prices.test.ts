// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { test } from 'node:test'
import * as assert from 'node:assert/strict'

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SOURCES, adapterFor } from '../src/adapters'
import {
  GEMINI_25_PRO_ROUTED,
  GEMINI_CHECKED,
  GEMINI_PROMO_UNTIL,
  GEMINI_4_ARGON_ROUTED,
  LEGACY_CHECKED,
  MODEL_MEMO_MAX,
  OPUS_5_5_CHECKED,
  PRICES,
  PRICES_AS_OF,
  PRICES_CHECKED_WHOLE,
  PRICES_FIRST_READ,
  PRICES_RECHECKED,
  PRICES_CHECKED_LATER,
  PRICE_MEMO_MAX,
  PRICE_SOURCES,
  PRICE_SOURCE_PAGES,
  US_INFERENCE_MULTIPLIER,
  WEB_SEARCH_USD_PER_1K,
  PriceRule,
  PricingOptions,
  TIERS,
  cacheRatesOf,
  costOfBucket,
  isCustomPricing,
  longContextAbove,
  normalizeModel,
  priceOf,
  priceTableSummary,
  providerOfSource,
  resetPriceMemos,
  ruleForDay,
} from '../src/prices'
import { Aggregator, billable } from '../src/agg'
import { TimeConfig, addDays } from '../src/time'
import { Bucket, Source, Tier, emptyBucket } from '../src/types'

const M = 1_000_000

function close(actual: number, expected: number, what = 'value'): void {
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `${what}: expected ${expected}, got ${actual}`,
  )
}

interface BucketParts {
  model: string
  source?: Source
  tier?: Tier
  day?: string
  input?: number
  cacheWrite?: number
  cacheWrite1h?: number
  cacheRead?: number
  output?: number
  webSearch?: number
  webFetch?: number
}

function bucket(p: BucketParts): Bucket {
  const b = emptyBucket(p.source ?? 'claude', p.model, false, p.tier ?? 'standard', 'd', null, p.day ?? PRICES_FIRST_READ)
  b.input = p.input ?? 0
  b.cacheWrite = p.cacheWrite ?? 0
  b.cacheWrite1h = p.cacheWrite1h ?? 0
  b.cacheRead = p.cacheRead ?? 0
  b.output = p.output ?? 0
  b.webSearch = p.webSearch ?? 0
  b.webFetch = p.webFetch ?? 0
  b.requests = 1
  return b
}

function costOf(b: Bucket, opts?: PricingOptions): { usd: number; listUsd: number } {
  const c = costOfBucket(b, opts)
  assert.ok(c, `expected a price for ${b.model}`)
  assert.equal(c.unpriced, false)
  return c
}

// ---------------------------------------------------------------- normalizeModel

test('normalizeModel strips date suffix, context suffix, vendor prefix and case', () => {
  assert.equal(normalizeModel('claude-haiku-4-5-20251001'), 'claude-haiku-4-5')
  assert.equal(normalizeModel('claude-opus-5[1m]'), 'claude-opus-5')
  assert.equal(normalizeModel('  claude-sonnet-5  '), 'claude-sonnet-5')
  assert.equal(normalizeModel('Claude-Opus-4-6'), 'claude-opus-4-6')
  assert.equal(normalizeModel('anthropic/claude-opus-4-6'), 'claude-opus-4-6')
  assert.equal(normalizeModel('openai/GPT-5.6-Sol'), 'gpt-5.6-sol')
  assert.equal(normalizeModel('openrouter/anthropic/claude-3-opus'), 'claude-3-opus')
  assert.equal(normalizeModel('claude-sonnet-4-5-20250929[1m]'), 'claude-sonnet-4-5')
  assert.equal(normalizeModel(''), '')
})

// ---------------------------------------------------------------- dated rules

const OLD: PriceRule = {
  input: 2, output: 10, cacheRead: 0.2, cacheWrite5m: 2.5, cacheWrite1h: 4,
  from: '2025-01-01', until: '2026-06-01', source: 'test',
}
const NEW: PriceRule = {
  input: 4, output: 20, cacheRead: 0.4, cacheWrite5m: 5, cacheWrite1h: 8,
  from: '2026-06-01', source: 'test',
}

test('ruleForDay picks the rule in force on the day', () => {
  const rules = [NEW, OLD]
  assert.equal(ruleForDay(rules, '2026-07-01')?.rule.input, 4)
  assert.equal(ruleForDay(rules, '2026-05-31')?.rule.input, 2)
  // `until` is exclusive: the successor owns its own first day.
  assert.equal(ruleForDay(rules, '2026-06-01')?.rule.input, 4)
  assert.equal(ruleForDay(rules, '2026-07-01')?.approximate, false)
  assert.equal(ruleForDay(rules, '2026-05-31')?.approximate, false)
})

test('ruleForDay falls back to the nearest rule and says so', () => {
  const rules = [NEW, OLD]
  const before = ruleForDay(rules, '2024-12-31')
  assert.equal(before?.rule.input, 2, 'oldest rule for a day before the table')
  assert.equal(before?.approximate, true)
  // A closed rule with no successor: the day is after `until`, still approximate.
  const orphan = ruleForDay([OLD], '2026-08-01')
  assert.equal(orphan?.rule.input, 2)
  assert.equal(orphan?.approximate, true)
  assert.equal(ruleForDay([], '2026-08-01'), null)
})

test('priceOf marks days the table does not cover', () => {
  const exact = priceOf('claude-opus-5', PRICES_FIRST_READ)
  assert.ok(exact)
  assert.equal(exact.confidence, 'exact')
  assert.equal(exact.approximate, false)
  assert.equal(exact.rule?.from, PRICES_FIRST_READ)
  close(exact.price.input, 5, 'input')
  close(exact.price.output, 25, 'output')
  close(exact.price.cacheRead, 0.5, 'cacheRead')
  close(exact.price.cacheWrite5m, 6.25, 'cacheWrite5m')
  close(exact.price.cacheWrite1h, 10, 'cacheWrite1h')

  const older = priceOf('claude-opus-5', '2026-01-15')
  assert.ok(older)
  assert.equal(older.confidence, 'exact', 'the rate itself is the published one')
  assert.equal(older.approximate, true, 'but the day predates the check')
  close(older.price.input, 5)

  // Rolled-up month buckets carry "YYYY-MM" and are dated to the first of the month.
  assert.equal(priceOf('claude-opus-5', '2026-09')?.approximate, true)
  assert.equal(priceOf('claude-opus-5', '2026-10')?.approximate, false)
})

test('legacy Anthropic rows are priced with their own check date', () => {
  const haiku = priceOf('claude-3-5-haiku', '2026-08-20')
  assert.ok(haiku)
  assert.equal(haiku.approximate, false)
  close(haiku.price.input, 0.8, 'input')
  close(haiku.price.output, 4, 'output')
  close(haiku.price.cacheRead, 0.08, 'cacheRead')
  close(haiku.price.cacheWrite1h, 1.6, 'cacheWrite1h')
  close(priceOf('claude-opus-4-1', '2026-08-20')!.price.input, 15)
  close(priceOf('claude-3-opus', '2026-08-20')!.price.output, 75)
  close(priceOf('claude-3-haiku', '2026-08-20')!.price.input, 0.25)
  assert.equal(priceOf('claude-3-5-haiku', '2026-01-01')?.approximate, true)
})

// ---------------------------------------------------------------- fast mode

test('the models with published fast rates are Opus 5.6, Opus 5.5, Opus 5, Opus 4.8, Opus 4.6 and GPT-6 Astra', () => {
  // Opus 5.5, 5 and 4.8: twice the standard rate. Opus 4.6: fast requests run at standard speed
  // and are billed at standard rates, so its fast rates are its standard rates. 1.8 P5 (pinned and
  // changed: the list): Opus 5.5 joins it with its row.
  assert.deepEqual(priceOf('claude-opus-5-5', OPUS_5_5_CHECKED)?.price.fast, { input: 8, output: 40 })
  assert.deepEqual(priceOf('claude-opus-5', PRICES_FIRST_READ)?.price.fast, { input: 10, output: 50 })
  assert.deepEqual(priceOf('claude-opus-4-8', PRICES_FIRST_READ)?.price.fast, { input: 10, output: 50 })
  assert.deepEqual(priceOf('claude-opus-4-6', PRICES_FIRST_READ)?.price.fast, { input: 5, output: 25 })
  assert.equal(priceOf('claude-opus-4-7', PRICES_FIRST_READ)?.price.fast, undefined, 'Opus 4.7 refuses fast requests')
  const withFast = Object.entries(PRICES)
    .filter(([, rules]) => rules.some((r) => r.fast))
    .map(([model]) => model)
    .sort()
  // 2.1.3 F1 (review R5-1, pinned and changed: Fable 5.2 and Mythos 5.2 join the list, $16 / $80).
  assert.deepEqual(withFast, ['claude-fable-5-2', 'claude-mythos-5-2', 'claude-opus-4-6', 'claude-opus-4-8', 'claude-opus-5', 'claude-opus-5-5', 'claude-opus-5-6', 'gpt-6-astra'])
})

test('GPT-6 Astra is priced from the OpenAI page: 10 / 1 cached / 50, fast exactly double', () => {
  // 1.11 P5 (rewritten: the table's day as its constant, not the literal '2026-09-06' — §3 C5 rule 3: a re-check changes
  // prices.ts and docs/cost.md only).
  const p = priceOf('gpt-6-astra', PRICES_FIRST_READ)
  assert.ok(p && p.rule, 'the rule exists')
  assert.equal(p!.confidence, 'exact')
  close(p!.price.input, 10); close(p!.price.cacheRead, 1); close(p!.price.output, 50)
  assert.deepEqual(p!.price.fast, { input: 20, output: 100 })
  assert.equal(p!.rule!.from, PRICES_FIRST_READ)
  // Usage from the days before the page was read takes the nearest rule and says so.
  const earlier = priceOf('gpt-6-astra', '2026-09-01')
  close(earlier!.price.input, 10)
  assert.equal(earlier!.approximate, true)
  // A standard bucket of a million in and out: $60; the same turns in fast mode: $120.
  close(costOf(bucket({ model: 'gpt-6-astra', input: M, output: M })).usd, 60)
  close(costOf(bucket({ model: 'gpt-6-astra', tier: 'fast', input: M, output: M })).usd, 120)
})

test('fast turns of Opus 5 are billed at 10/50, Opus 4.6 fast turns at the standard rate', () => {
  const c = costOf(bucket({ model: 'claude-opus-5', tier: 'fast', input: M, output: M }))
  close(c.usd, 60, 'fast usd')
  close(c.listUsd, 60, 'fast list usd')
  // The standard bucket of the same size costs half.
  close(costOf(bucket({ model: 'claude-opus-5', input: M, output: M })).usd, 30)
  // Cache rates follow the input rate, so they carry the same factor (0.5 -> 1).
  close(costOf(bucket({ model: 'claude-opus-5', tier: 'fast', cacheRead: M })).usd, 1, 'fast cacheRead')
  // Opus 4.6: the fast bucket costs exactly what the standard one costs.
  close(costOf(bucket({ model: 'claude-opus-4-6', tier: 'fast', input: M, output: M })).usd, 30)
})

test('fast turns of a model without fast rates are unpriced, not silently standard', () => {
  const c = costOfBucket(bucket({ model: 'claude-sonnet-5', tier: 'fast', input: M, output: M }))
  assert.ok(c, 'the tokens are known, so the bucket is reported, not dropped')
  assert.equal(c.unpriced, true)
  assert.equal(c.reason, 'fast rate unknown')
  assert.equal(c.usd, 0)
  assert.equal(c.listUsd, 0)
  assert.equal(c.confidence, 'exact')
  // fast-us behaves the same way.
  assert.equal(costOfBucket(bucket({ model: 'claude-haiku-4-5', tier: 'fast-us', input: M }))?.reason, 'fast rate unknown')
})

test('an override can supply the missing fast rates', () => {
  const opts: PricingOptions = { overrides: { 'claude-sonnet-5': { fast: { input: 4, output: 20 } } } }
  const c = costOf(bucket({ model: 'claude-sonnet-5', tier: 'fast', input: M, output: M }), opts)
  close(c.usd, 24, 'custom fast usd')
  // No published fast rate to compare against — the list column falls back to the custom figure
  // instead of pretending a discount.
  close(c.listUsd, 24, 'custom fast list usd')
})

test('an input override never rescales the derived fast cache rates', () => {
  // Opus 5: list 5/25 in, fast 10/50 — the fast cache rates are the list cache rates
  // times 10/5. A user override of the *standard* input rate must not touch that factor.
  const b = bucket({
    model: 'claude-opus-5', tier: 'fast',
    input: M, cacheWrite: M, cacheWrite1h: 0.4 * M, cacheRead: M, output: M,
  })
  const list = costOf(b)
  close(list.usd, 10 + 0.6 * 12.5 + 0.4 * 20 + 1 + 50, 'fast list usd')

  // A cheaper stated input rate cannot make the bill go up (it used to: factor 10/1).
  const cheaper = costOf(b, { overrides: { 'claude-opus-5': { input: 1 } } })
  close(cheaper.usd, list.usd, 'fast usd under a cheaper input override')
  close(cheaper.listUsd, list.usd, 'list usd stays the published figure')
  // ...and a dearer one cannot make it go down.
  const dearer = costOf(b, { overrides: { 'claude-opus-5': { input: 20 } } })
  close(dearer.usd, list.usd, 'fast usd under a dearer input override')

  // An overridden cache rate is still scaled by the published fast factor, once.
  const cache = costOf(bucket({ model: 'claude-opus-5', tier: 'fast', cacheRead: M }), {
    overrides: { 'claude-opus-5': { cacheRead: 1 } },
  })
  close(cache.usd, 2, 'overridden cache read at the fast factor')
})

test('a model priced only by an override derives its fast cache rates from that override', () => {
  const opts: PricingOptions = {
    overrides: { 'claude-mystery-9': { input: 2, output: 10, fast: { input: 12, output: 60 } } },
  }
  const c = costOf(bucket({ model: 'claude-mystery-9', tier: 'fast', cacheRead: M, output: M }), opts)
  // cacheRead defaults to 0.1x input (0.2), scaled by the fast factor 12/2 = 6.
  close(c.usd, 1.2 + 60, 'override-only fast usd')
})

// ---------------------------------------------------------------- family fallback

test('family fallback is opt-in, named and marked', () => {
  assert.equal(priceOf('claude-opus-4-9', PRICES_FIRST_READ), null, 'strict is the default')
  const fam = priceOf('claude-opus-4-9', PRICES_FIRST_READ, { unknownModel: 'family' })
  assert.ok(fam)
  assert.equal(fam.confidence, 'family')
  // 1.8 P5 (pinned and changed: the donor): the newest priced Opus — Opus 5.6 since its row came (PRICES_CHECKED_WHOLE);
  // its rule was read after PRICES_FIRST_READ, so that day is priced approximate.
  assert.equal(fam.family, 'claude-opus-5-6')
  close(fam.price.input, 4)
  assert.equal(fam.approximate, true)
  assert.equal(priceOf('claude-opus-4-9', PRICES_CHECKED_WHOLE, { unknownModel: 'family' })?.approximate, false)

  // 2.1.3 F1 (review R5-1, pinned and changed: the newest priced Sonnet, 5.6 since PRICES_CHECKED_WHOLE).
  assert.equal(priceOf('claude-sonnet-4-9', PRICES_FIRST_READ, { unknownModel: 'family' })?.family, 'claude-sonnet-5-6')
  assert.equal(priceOf('gpt-5.7', PRICES_FIRST_READ, { unknownModel: 'family' })?.family, 'gpt-5.5')
  assert.equal(priceOf('gpt-5.7-mini', PRICES_FIRST_READ, { unknownModel: 'family' })?.family, 'gpt-5.4-mini')
  assert.equal(priceOf('gpt-5.7-codex', PRICES_FIRST_READ, { unknownModel: 'family' })?.family, 'gpt-5.3-codex')
  // No relative, no invention.
  assert.equal(priceOf('llama-4-maverick', PRICES_FIRST_READ, { unknownModel: 'family' }), null)
  assert.equal(priceOf('', PRICES_FIRST_READ, { unknownModel: 'family' }), null)
})

test('a family-priced bucket carries the marker into the cost breakdown', () => {
  const c = costOfBucket(bucket({ model: 'claude-opus-4-9', input: M }), { unknownModel: 'family' })
  assert.ok(c)
  assert.equal(c.confidence, 'family')
  // 1.8 P5 (pinned and changed: the donor): Opus 5.5, $4 per 1M input.
  assert.equal(c.family, 'claude-opus-5-6')
  close(c.usd, 4)
  assert.equal(costOfBucket(bucket({ model: 'claude-opus-4-9', input: M })), null, 'strict stays unpriced')
})

// ---------------------------------------------------------------- overrides

test('overrides merge field-wise and mark the price custom', () => {
  const p = priceOf('claude-opus-5', PRICES_FIRST_READ, { overrides: { 'claude-opus-5': { input: 1 } } })
  assert.ok(p)
  assert.equal(p.confidence, 'custom')
  close(p.price.input, 1, 'overridden input')
  close(p.price.output, 25, 'untouched output')
  close(p.price.cacheWrite5m, 6.25, 'untouched cacheWrite5m')
})

test('override keys are normalized like model names', () => {
  const p = priceOf('claude-opus-5[1m]', PRICES_FIRST_READ, {
    overrides: { 'Claude-Opus-5-20260101': { output: 3 } },
  })
  close(p!.price.output, 3)
  assert.equal(p!.confidence, 'custom')
})

test('a bare override prices an unknown model only with input and output', () => {
  const claude = priceOf('claude-mystery-9', PRICES_FIRST_READ, {
    overrides: { 'claude-mystery-9': { input: 2, output: 8 } },
  })
  assert.ok(claude)
  assert.equal(claude.confidence, 'custom')
  close(claude.price.cacheRead, 0.2, 'anthropic read multiple')
  close(claude.price.cacheWrite5m, 2.5, 'anthropic 5m multiple')
  close(claude.price.cacheWrite1h, 4, 'anthropic 1h multiple')

  const other = priceOf('mistral-large', PRICES_FIRST_READ, {
    overrides: { 'mistral-large': { input: 2, output: 8 } },
  })
  assert.ok(other)
  close(other.price.cacheRead, 0.2)
  // 2.1.3 F1 (review R5-2, pinned and changed: "no cache-write charge outside Anthropic" → OpenAI's shape before GPT-5.6,
  // no ADDITIONAL charge — a write costs the input rate, as an input token does; it priced writes at nothing while Codex
  // billed none, which since 2.1.3 it does).
  close(other.price.cacheWrite5m, 2, 'a write at the input rate outside Anthropic')
  close(other.price.cacheWrite1h, 2)

  // Half an override is no price.
  assert.equal(priceOf('zzz-model', PRICES_FIRST_READ, { overrides: { 'zzz-model': { input: 2 } } }), null)
})

test('non-finite and negative override values are discarded, not clamped', () => {
  const p = priceOf('claude-opus-5', PRICES_FIRST_READ, {
    overrides: { 'claude-opus-5': { input: -3, output: Number.NaN, cacheRead: Number.POSITIVE_INFINITY } },
  })
  assert.ok(p)
  close(p.price.input, 5)
  close(p.price.output, 25)
  close(p.price.cacheRead, 0.5)
})

// ---------------------------------------------------------------- multiplier vs list price

test('the multiplier scales the cost while listUsd keeps the list price visible', () => {
  const b = bucket({ model: 'claude-opus-5', input: M })
  close(costOf(b).usd, 5, 'list')
  const discounted = costOf(b, { multiplier: 0.5 })
  close(discounted.usd, 2.5, 'discounted')
  close(discounted.listUsd, 5, 'list stays visible')

  const custom = costOf(b, { overrides: { 'claude-opus-5': { input: 1 } } })
  close(custom.usd, 1)
  close(custom.listUsd, 5)

  const both = costOf(b, { multiplier: 0.5, overrides: { 'claude-opus-5': { input: 1 } } })
  close(both.usd, 0.5)
  close(both.listUsd, 5)

  // An invalid multiplier is ignored rather than turning the cost into 0 or NaN.
  close(costOf(b, { multiplier: Number.NaN }).usd, 5)
  close(costOf(b, { multiplier: 0 }).usd, 5)
})

test('isCustomPricing flags every deviation from the list price', () => {
  assert.equal(isCustomPricing(), false)
  assert.equal(isCustomPricing({}), false)
  assert.equal(isCustomPricing({ multiplier: 1 }), false)
  assert.equal(isCustomPricing({ overrides: {} }), false)
  assert.equal(isCustomPricing({ multiplier: 0.85 }), true)
  assert.equal(isCustomPricing({ overrides: { 'claude-opus-5': { input: 1 } } }), true)
  assert.equal(isCustomPricing({ unknownModel: 'family' }), false, 'a fallback is not a custom rate')
})

// ---------------------------------------------------------------- tiers and server tools

test('web search costs one cent per request, web fetch is free', () => {
  close(costOf(bucket({ model: 'claude-sonnet-5', webSearch: 1 })).usd, WEB_SEARCH_USD_PER_1K / 1000)
  close(costOf(bucket({ model: 'claude-sonnet-5', webSearch: 1 })).usd, 0.01)
  close(costOf(bucket({ model: 'claude-sonnet-5', webSearch: 250 })).usd, 2.5)
  close(costOf(bucket({ model: 'claude-sonnet-5', webSearch: 1, webFetch: 99 })).usd, 0.01)
  // The discount applies to tool calls too.
  close(costOf(bucket({ model: 'claude-sonnet-5', webSearch: 100 }), { multiplier: 0.5 }).usd, 0.5)
})

test('US-only inference multiplies token cost by 1.1, not the tool calls', () => {
  close(costOf(bucket({ model: 'claude-opus-5', tier: 'us', input: M })).usd, 5 * US_INFERENCE_MULTIPLIER)
  close(costOf(bucket({ model: 'claude-opus-5', tier: 'us', input: M, webSearch: 1 })).usd, 5 * 1.1 + 0.01)
  close(costOf(bucket({ model: 'claude-opus-5', tier: 'fast-us', input: M })).usd, 10 * 1.1)
})

test('Claude cache writes split by TTL', () => {
  // 1M writes of which 400k have the 1-hour TTL: 600k at 1.25x, 400k at 2x the input rate.
  const c = costOf(bucket({ model: 'claude-opus-5', cacheWrite: M, cacheWrite1h: 400_000 }))
  close(c.usd, (600_000 * 6.25 + 400_000 * 10) / M)
})

// ---------------------------------------------------------------- 1.8: Claude Opus 5.5, and the rates of the cache comparison

test('Claude Opus 5.5 is priced as the pricing page states it on its check day: 4 / 5 / 8 / 0.20 / 20, fast 8 / 40 (1.8 §0b.7)', () => {
  assert.equal(OPUS_5_5_CHECKED, '2026-09-24')
  const p = priceOf('claude-opus-5-5', OPUS_5_5_CHECKED)
  assert.ok(p && p.rule)
  assert.equal(p.confidence, 'exact')
  assert.equal(p.approximate, false)
  assert.equal(p.rule.from, OPUS_5_5_CHECKED)
  assert.equal(PRICES['claude-opus-5-5'].length, 1, 'one rule: the page publishes today\'s rate, not a history')
  close(p.price.input, 4, 'input'); close(p.price.cacheWrite5m, 5, '5m write'); close(p.price.cacheWrite1h, 8, '1h write')
  close(p.price.cacheRead, 0.2, 'cache hit'); close(p.price.output, 20, 'output')
  // "Cache hits and refreshes on Claude Opus 5.5 are priced at 0.05x the base input price."
  close(p.price.cacheRead / p.price.input, 0.05, 'the read multiple')
  close(p.price.cacheWrite1h / p.price.input, 2, 'the 1 h write multiple')
  assert.deepEqual(p.price.fast, { input: 8, output: 40 })
  // The model id as transcripts and the status line write it.
  assert.equal(priceOf('claude-opus-5-5[1m]', OPUS_5_5_CHECKED)?.rule?.from, OPUS_5_5_CHECKED)
  // A day before the check is priced from the row and marked, as every such day is.
  const before = priceOf('claude-opus-5-5', '2026-09-20')
  assert.equal(before?.confidence, 'exact')
  assert.equal(before?.approximate, true)
  // A million of each: 4 + 0.25 × 5 + 0.75 × 8 + 0.20 + 20; the fast bucket doubles input and output
  // and scales the cache rates by the same factor (8 / 4).
  const b = bucket({ model: 'claude-opus-5-5', day: OPUS_5_5_CHECKED, input: M, cacheWrite: M, cacheWrite1h: 0.75 * M, cacheRead: M, output: M })
  close(costOf(b).usd, 4 + 0.25 * 5 + 0.75 * 8 + 0.2 + 20)
  close(costOf({ ...b, tier: 'fast' }).usd, 8 + 2 * (0.25 * 5 + 0.75 * 8 + 0.2) + 40)
  // The other Anthropic rows keep the table's check date — 2.1.3 F1 (review R5-1, pinned and changed): but for the three
  // rows read from the pricing page on PRICES_RECHECKED and the two of PRICES_CHECKED_WHOLE, held by their own tests.
  for (const [model, rules] of Object.entries(PRICES)) {
    if (model === 'claude-opus-5-5' || !model.startsWith('claude-') || rules[0].from >= PRICES_RECHECKED) continue
    // 1.11 P5 (rewritten: LEGACY_CHECKED, exported since, in place of its literal).
    for (const r of rules) assert.ok(r.from === PRICES_FIRST_READ || r.from === LEGACY_CHECKED, `${model} moved: ${r.from}`)
  }
})

test('cacheRatesOf: the rule of the day, the overrides and the multiplier, standard speed — the same answer priceOf gives (1.8 A4)', () => {
  // The factors are the table's own quotients, never a literal: Opus 5.5 reads at 0.05×, Fable 5.1 at 0.025×.
  const opus = cacheRatesOf('claude-opus-5-5', OPUS_5_5_CHECKED)
  assert.deepEqual(opus, { input: 4, write1h: 8, read: 0.2, confidence: 'exact', approximate: false })
  const fable = cacheRatesOf('claude-fable-5-1', PRICES_FIRST_READ)
  assert.ok(fable)
  close(fable.read / fable.input, 0.025); close(fable.write1h / fable.input, 2)
  const sonnet = cacheRatesOf('claude-sonnet-5', PRICES_FIRST_READ)
  assert.ok(sonnet)
  close(sonnet.read / sonnet.input, 0.1)
  // A day no rule covers is marked; the rates are the nearest rule's.
  assert.equal(cacheRatesOf('claude-opus-5-5', '2026-09-01')?.approximate, true)
  // The contract multiplier scales every rate and no factor.
  const disc = cacheRatesOf('claude-opus-5-5', OPUS_5_5_CHECKED, { multiplier: 0.5 })
  assert.ok(disc)
  close(disc.input, 2); close(disc.write1h, 4); close(disc.read, 0.1)
  assert.equal(disc.confidence, 'exact')
  // The user's own rates merge field-wise and say so.
  const custom = cacheRatesOf('claude-opus-5-5', OPUS_5_5_CHECKED, { overrides: { 'claude-opus-5-5': { cacheRead: 0.4 } } })
  assert.ok(custom)
  assert.equal(custom.confidence, 'custom')
  close(custom.read, 0.4); close(custom.input, 4)
  // A borrowed rate says it is borrowed; an unpriced model has none.
  assert.equal(cacheRatesOf('claude-opus-9', OPUS_5_5_CHECKED, { unknownModel: 'family' })?.confidence, 'family')
  assert.equal(cacheRatesOf('claude-opus-9', OPUS_5_5_CHECKED), null)
  assert.equal(cacheRatesOf('', OPUS_5_5_CHECKED), null)
  // Standard speed: the fast rates never enter.
  assert.equal(cacheRatesOf('claude-opus-5', PRICES_FIRST_READ)?.input, 5)
  // Every priced Claude row: the rates are the lookup's, times the multiplier.
  for (const model of Object.keys(PRICES).filter((m) => m.startsWith('claude-'))) {
    const day = PRICES[model][0].from
    const p = priceOf(model, day, { multiplier: 0.8 })!
    const r = cacheRatesOf(model, day, { multiplier: 0.8 })!
    close(r.input, p.price.input * 0.8, `${model} input`)
    close(r.write1h, p.price.cacheWrite1h * 0.8, `${model} 1 h write`)
    close(r.read, p.price.cacheRead * 0.8, `${model} read`)
  }
})

// ---------------------------------------------------------------- Codex

test('Codex input already contains the cached tokens', () => {
  const b = bucket({ model: 'gpt-5', source: 'codex', input: M, cacheRead: 400_000, output: 0 })
  close(costOf(b).usd, (600_000 * 1.25 + 400_000 * 0.125) / M)
  // 2.1.3 F1 (review R5-2, pinned and changed: "cache writes cost nothing on Codex" → a write is a part of the input,
  // and a model before GPT-5.6 bills it at the input rate — the same figure as before; a stray web-search counter still
  // costs nothing).
  const noisy = bucket({ model: 'gpt-5', source: 'codex', input: M, cacheRead: 400_000, cacheWrite: 300_000, webSearch: 1000 })
  close(costOf(noisy).usd, costOf(b).usd)
  // Never negative when the cached count exceeds the reported input.
  close(costOf(bucket({ model: 'gpt-5', source: 'codex', input: 100, cacheRead: 500 })).usd, (500 * 0.125) / M)
})

/**
 * 2.1.3 F1 (review R5-3): the OpenAI rows the page states on PRICES_RECHECKED that changed or were missing — Standard,
 * short context: input, cached input, output, 30m write (developers.openai.com/api/docs/pricing, read 2026-12-04).
 */
const OPENAI_PAGE_2026_12_04: Record<string, [input: number, cached: number, output: number, write30m: number]> = {
  'gpt-6.2-astra': [8, 0.4, 40, 10],
  'gpt-6.2-sol': [2, 0.1, 10, 2.5],
  'gpt-6.1-sol': [2, 0.1, 10, 2.5],
  'gpt-6.1-terra': [1, 0.05, 5, 1.25],
  'gpt-6-sol': [2, 0.2, 10, 2.5],
  'gpt-6-luna': [0.1, 0.01, 0.5, 0.125],
  'gpt-6-cyber': [20, 2, 100, 25],
  'gpt-6-astra': [10, 1, 50, 12.5],
  'gpt-5.6-sol': [5, 0.5, 30, 6.25],
  'gpt-5.6-terra': [2, 0.2, 12, 2.5],
  'gpt-5.6-luna': [0.2, 0.02, 1.2, 0.25],
  'gpt-5.6-cyber': [12.5, 1.25, 75, 15.625],
}

test('2.1.3 F1 (review R5-3): the GPT-6.x rows and GPT-5.6 Sol\'s new rates are the page\'s, from the day they were read; GPT-5.6 Sol keeps $4 / $0.40 / $20 before it; an unknown 6.x name stays unpriced', () => {
  for (const [model, [input, cached, output, write]] of Object.entries(OPENAI_PAGE_2026_12_04)) {
    const r = PRICES[model]?.[0]
    assert.ok(r, `${model} has no row`)
    assert.deepEqual([r.input, r.cacheRead, r.output, r.cacheWrite5m, r.cacheWrite1h, r.from, r.until],
      [input, cached, output, write, write, PRICES_RECHECKED, undefined], model)
    assert.equal(r.source, `developers.openai.com/api/docs/pricing (checked ${PRICES_RECHECKED})`, model)
  }
  // GPT-5.6 Sol: 1M in + 1M out was priced $24 — the page says $5 + $30.
  close(costOf(bucket({ source: 'codex', model: 'gpt-5.6-sol', input: M, output: M, day: PRICES_RECHECKED })).usd, 35)
  const old = costOfBucket(bucket({ source: 'codex', model: 'gpt-5.6-sol', input: M, output: M, day: addDays(PRICES_RECHECKED, -1) }))
  assert.ok(old !== null && old.approximate === undefined, 'the day before is covered by the old rule')
  close(old.usd, 24)
  // GPT-6.2 Astra is priced as itself, not as GPT-6 Astra under the family rule ($8 / $40, not $10 / $50).
  const astra = priceOf('gpt-6.2-astra', PRICES_RECHECKED, { unknownModel: 'family' })
  assert.deepEqual([astra?.confidence, astra?.price.input, astra?.price.output], ['exact', 8, 40])
  // No family of 'gpt-6' is added: a 6.x name the page does not list stays unpriced under the default.
  assert.equal(priceOf('gpt-6.3-terra', PRICES_RECHECKED), null)
})

test('2.1.3 F1 (review R5-2): a Codex cache write is a part of the input, counted once and priced at the model\'s 30-minute write rate — 1.25× input for GPT-5.6 and later from the day it was read, the input rate before it and for the models before GPT-5.6', () => {
  // codex-rs parses_cache_write_token_usage: input 100 = cached 40 + cache_write 60, output 10.
  const shape = { source: 'codex' as Source, input: 100, cacheRead: 40, cacheWrite: 60, output: 10 }
  const terra = bucket({ ...shape, model: 'gpt-5.6-terra', day: PRICES_RECHECKED })
  // OpenAI: "multiply ordinary input tokens by the model's input price, cached_tokens by its cached-input price,
  // ttl_30m_tokens by 1.25× its input price" — ordinary input 100 − 40 − 60 = 0.
  close(costOf(terra).usd, (0 * 2 + 60 * 2.5 + 40 * 0.2 + 10 * 12) / M)
  // 2.1.2 priced the 60 written tokens as fresh input: (60 × 2 + 40 × 0.2 + 10 × 12) / 1M.
  assert.ok(costOf(terra).usd > (60 * 2 + 40 * 0.2 + 10 * 12) / M)
  // The day before the write rate was read: the rule the table held, a write at the input rate.
  close(costOf(bucket({ ...shape, model: 'gpt-5.6-terra', day: addDays(PRICES_RECHECKED, -1) })).usd, (60 * 2 + 40 * 0.2 + 10 * 12) / M)
  // A model before GPT-5.6 has "no additional cache-write charge": its writes cost the input rate, every day.
  close(costOf(bucket({ ...shape, model: 'gpt-5.5', day: PRICES_RECHECKED })).usd, (60 * 5 + 40 * 0.5 + 10 * 30) / M)
  // Every GPT-5.6 and later row on file bills its writes at 1.25× its input rate from PRICES_RECHECKED on (a 6.x row
  // read later in the same commit series is held with its row); the rows before GPT-5.6 at their input rate.
  for (const [model, rules] of Object.entries(PRICES)) {
    if (!model.startsWith('gpt-')) continue
    const rule = rules[0]
    const later = /^gpt-(?:5\.(?:[6-9]|[1-9]\d)|(?:[6-9]|[1-9]\d)(?:\.\d+)?)(?:-|$)/.test(model)
    if (later) {
      const added = model === 'gpt-6.3-astra' || model === 'gpt-6.2-cyber'
      assert.equal(rule.from, added ? PRICES_CHECKED_WHOLE : PRICES_RECHECKED, `${model}: the day its write rate was read`)
      close(rule.cacheWrite5m, rule.input * 1.25, `${model} 30m write`)
    } else close(rule.cacheWrite5m, rule.input, `${model}: no additional cache-write charge`)
    assert.equal(rule.cacheWrite1h, rule.cacheWrite5m, `${model}: the rollout has no lifetime split — one write rate`)
  }
  // Claude's and Gemini CLI's prices of the same counters did not move: Claude's writes beside the input, Gemini's none.
  close(costOf(bucket({ ...shape, source: 'claude', model: 'claude-sonnet-4-6' })).usd, (100 * 3 + 60 * 3.75 + 40 * 0.3 + 10 * 15) / M)
  close(costOf(bucket({ ...shape, source: 'gemini', model: 'gemini-2.5-flash', day: '2026-10-01' })).usd, (60 * 0.3 + 40 * 0.03 + 10 * 2.5) / M)
})

/**
 * 2.0 §3 A1 rule 4: a provider whose id is not 'codex' but whose cache rule is Codex's — cache reads
 * inside the input, no write billed, no server tool priced. The registry has no door for a third
 * adapter (P5 adds Gemini's), so the rule is put under Claude's id for the length of `run` (Claude's
 * adapter object, its four cache fields swapped and restored in a `finally`). A price that still asks
 * `source === 'codex'` charges this provider Claude's terms, and the case fails.
 */
function asThirdProvider<T>(run: (id: Source) => T): T {
  const a = adapterFor('claude')
  // 2.1.3 F1 (review R5-2, pinned and changed: Codex's rule counts its writes inside the input and bills them).
  const saved = {
    cacheReadsInInput: a.cacheReadsInInput, cacheWritesInInput: a.cacheWritesInInput, billsCacheWrite: a.billsCacheWrite,
    billsServerTools: a.billsServerTools, cacheNote: a.cacheNote,
  }
  Object.assign(a, { cacheReadsInInput: true, cacheWritesInInput: true, billsCacheWrite: true, billsServerTools: false, cacheNote: adapterFor('codex').cacheNote })
  try {
    return run(a.id)
  } finally {
    Object.assign(a, saved)
  }
}

test('one formula prices every provider, each term by the provider\'s cache rule, never by its id (2.0 §3 A1)', () => {
  const shape = { model: 'gpt-5', input: M, cacheRead: 400_000, cacheWrite: 500_000, cacheWrite1h: 300_000, output: 50_000, webSearch: 1000 }
  const codex = costOf(bucket({ ...shape, source: 'codex' })).usd
  // Codex: fresh input = input − cache reads − (2.1.3 F1, review R5-2, pinned and changed) cache writes, the reads and
  // the writes at their rates — gpt-5's write rate is its input rate —, no web search.
  close(codex, (100_000 * 1.25 + 500_000 * 1.25 + 400_000 * 0.125 + 50_000 * 10) / M)
  // Claude's rule for the same counters: every token of `input` is fresh, the writes and the searches are billed.
  const claude = costOf(bucket({ ...shape, source: 'claude' })).usd
  assert.ok(claude > codex)
  // A third provider with Codex's rule pays Codex's price for Codex's counters, in every tier.
  for (const tier of ['standard', 'us'] as Tier[]) {
    const want = costOf(bucket({ ...shape, source: 'codex', tier }))
    asThirdProvider((id) => assert.deepEqual(costOf(bucket({ ...shape, source: id, tier })), want, tier))
  }
  // Restored: Claude's terms again.
  assert.equal(costOf(bucket({ ...shape, source: 'claude' })).usd, claude)
})

// ---------------------------------------------------------------- table hygiene

test('unknown models stay unpriced', () => {
  assert.equal(costOfBucket(bucket({ model: 'some-unknown-model', input: M })), null)
  assert.equal(costOfBucket(bucket({ model: '', input: M })), null)
})

test('priceTableSummary reports the table and its sources', () => {
  const s = priceTableSummary()
  assert.equal(s.models, Object.keys(PRICES).length)
  // 1.11 P5 (rewritten: the literal '2026-09-06' beside the constant dropped — §3 C5 rule 3).
  assert.equal(s.asOf, PRICES_AS_OF)
  assert.match(s.asOf, /^\d{4}-\d{2}-\d{2}$/)
  assert.deepEqual(s.sources, PRICE_SOURCES)
  assert.ok(s.models >= 25, 'current and legacy rows')
  s.sources.push('mutation')
  assert.equal(priceTableSummary().sources.length, PRICE_SOURCES.length, 'summary hands out a copy')
})

/** The provider a model of the table belongs to, by its name — what each row's source must name. */
function providerOfModel(model: string): Source {
  return model.startsWith('gpt-') ? 'codex' : model.startsWith('gemini-') ? 'gemini' : 'claude'
}

test('no row was read after the table\'s check, and the check day is apart from the rows\' first day', () => {
  // Pinned and changed: until 2.1.3 PRICES_AS_OF was the first day of most rows, and 31 rows stood beside it with later
  // days of their own. The whole table was held against the pages on PRICES_CHECKED_WHOLE, so none does.
  const checkDays = Object.values(PRICES).flat().map((r) => r.checked ?? r.from)
  assert.equal(PRICES_AS_OF, PRICES_CHECKED_WHOLE)
  assert.equal(checkDays.sort().at(-1), PRICES_AS_OF, 'the newest reading is the table\'s day')
  assert.deepEqual(PRICES_CHECKED_LATER, [])
  assert.ok(Object.isFrozen(PRICES_CHECKED_LATER))
  // The re-check moved no first day: usage since the first reading is priced exactly, not approximately.
  assert.equal(PRICES_FIRST_READ, '2026-09-06')
  for (const model of ['claude-opus-5', 'claude-sonnet-4-6', 'gpt-5.5']) {
    assert.equal(priceOf(model, PRICES_FIRST_READ)?.approximate, false, model)
    assert.equal(priceOf(model, addDays(PRICES_FIRST_READ, -1))?.approximate, true, model)
  }
  for (const [at, days] of [[0, [PRICES_FIRST_READ, LEGACY_CHECKED, OPUS_5_5_CHECKED, PRICES_RECHECKED]],
    [1, [PRICES_FIRST_READ, PRICES_RECHECKED]], [2, []], [3, [GEMINI_CHECKED, PRICES_RECHECKED]]] as Array<[number, string[]]>) {
    for (const day of [...days, PRICES_AS_OF]) assert.ok(PRICE_SOURCES[at].includes(day), PRICE_SOURCES[at])
  }
})

test('Claude Opus 5.6 and Sonnet 5.6, GPT-6.3 Astra and GPT-6.2 Cyber, and Gemini Helium hold the pages\' rates of the day they were read', () => {
  // [input, 5 m / 30 m write, 1 h write, cache read, output] as the three pages state them on 2026-12-22.
  const PAGE: Record<string, { row: [number, number, number, number, number]; fast?: [number, number]; source: string }> = {
    'claude-opus-5-6': { row: [4, 5, 8, 0.2, 20], fast: [8, 40], source: 'platform.claude.com model table' },
    'claude-sonnet-5-6': { row: [2, 2.5, 4, 0.1, 10], source: 'platform.claude.com model table' },
    'gpt-6.3-astra': { row: [8, 10, 10, 0.4, 40], source: 'developers.openai.com/api/docs/pricing' },
    'gpt-6.2-cyber': { row: [40, 50, 50, 2, 200], source: 'developers.openai.com/api/docs/pricing' },
    'gemini-helium': { row: [1.5, 0, 0, 0.075, 7.5], source: 'aistudio.google.com/docs/pricing' },
  }
  assert.equal(PRICES_CHECKED_WHOLE, '2026-12-22')
  for (const [model, page] of Object.entries(PAGE)) {
    assert.equal(PRICES[model]?.length, 1, model)
    const r = PRICES[model][0]
    for (const [k, got] of [r.input, r.cacheWrite5m, r.cacheWrite1h, r.cacheRead, r.output].entries()) close(got, page.row[k], `${model} ${k}`)
    assert.deepEqual(r.fast ? [r.fast.input, r.fast.output] : undefined, page.fast, model)
    assert.deepEqual([r.from, r.until, r.checked, r.long, r.source],
      [PRICES_CHECKED_WHOLE, undefined, undefined, undefined, `${page.source} (checked ${PRICES_CHECKED_WHOLE})`], model)
  }
  // As a transcript and the status line write them.
  close(costOf(bucket({ model: 'claude-opus-5-6[1m]', input: M, output: M, day: PRICES_CHECKED_WHOLE })).usd, 24)
  close(costOf(bucket({ model: 'claude-sonnet-5-6', tier: 'us', input: M, day: PRICES_CHECKED_WHOLE })).usd, 2 * US_INFERENCE_MULTIPLIER)
  assert.equal(costOfBucket(bucket({ model: 'claude-sonnet-5-6', tier: 'fast', input: M, day: PRICES_CHECKED_WHOLE }))?.reason, 'fast rate unknown')
})

test('gemini-2.5-pro is billed at Gemini 3.8 Flash\'s rates from 2026-12-01, whatever tier its bucket was filed under', () => {
  assert.equal(GEMINI_25_PRO_ROUTED, '2026-12-01')
  const at = (day: string, tier: Tier): number => costOf(geminiBucket('gemini-2.5-pro', day, { input: 2 * M, cacheRead: M, output: M, tier })).usd
  close(at('2026-11-30', 'standard'), 1.25 + 0.125 + 10)
  close(at('2026-11-30', 'long'), 2.5 + 0.25 + 15)
  // 2.1.3 filed a prompt above 200k tokens under 'long' after the change too: the same rates, not unpriced.
  for (const tier of ['standard', 'long'] as Tier[]) {
    for (const day of ['2026-12-01', '2026-12-31', '2027-01-01', '2027-06-30']) {
      close(at(day, tier), costOf(geminiBucket('gemini-3.8-flash', day, { input: 2 * M, cacheRead: M, output: M })).usd, `${day} ${tier}`)
    }
    close(at('2026-12-01', tier), 0.75 + 0.075 + 3.75, tier)
    close(at('2027-01-01', tier), 1.5 + 0.15 + 7.5, tier)
  }
  // The threshold outlives the old rule: a re-read files a response as 2.1.3 stored it (agg.promptLength.test.ts).
  assert.equal(longContextAbove('gemini-2.5-pro', '2026-11-30'), 200_000)
  assert.equal(longContextAbove('gemini-2.5-pro', '2026-12-01'), 200_000)
})

test('every rule is dated, sourced and newest first', () => {
  for (const [model, rules] of Object.entries(PRICES)) {
    assert.ok(rules.length > 0, `${model} has no rule`)
    for (let i = 1; i < rules.length; i++) {
      assert.ok(rules[i - 1].from > rules[i].from, `${model} is not ordered newest first`)
    }
    for (const r of rules) {
      assert.match(r.from, /^\d{4}-\d{2}-\d{2}$/, `${model} has no check date`)
      // A rule begins on a day a page was read, or on one the page itself names (`checked` is then the day it was read).
      const day = r.checked ?? r.from
      const gemini = model.startsWith('gemini-')
      const read = gemini ? [GEMINI_CHECKED, PRICES_RECHECKED, PRICES_CHECKED_WHOLE]
        : model.startsWith('claude-') ? [PRICES_FIRST_READ, LEGACY_CHECKED, OPUS_5_5_CHECKED, PRICES_RECHECKED, PRICES_CHECKED_WHOLE]
          : [PRICES_FIRST_READ, PRICES_RECHECKED, PRICES_CHECKED_WHOLE]
      assert.ok(read.includes(day), `${model}: ${r.from} / ${r.checked}`)
      assert.equal(r.checked === undefined, r.from === day, `${model}: checked only where from is not the check day`)
      if (r.checked !== undefined) assert.ok(gemini && [GEMINI_PROMO_UNTIL, GEMINI_4_ARGON_ROUTED, GEMINI_25_PRO_ROUTED].includes(r.from), `${model}: ${r.from}`)
      assert.equal(r.from === OPUS_5_5_CHECKED, model === 'claude-opus-5-5', 'the Opus 5.5 row is dated by its own check')
      assert.ok(r.source.endsWith(`(checked ${day})`), `${model}: ${r.source}`)
      assert.ok(r.source.length > 0, `${model} names no source`)
      assert.ok(!r.source.includes('://'), 'sources stay free of URLs (privacy scan)')
      for (const rate of [r.input, r.output, r.cacheRead, r.cacheWrite5m, r.cacheWrite1h, ...(r.long ? [r.long.input, r.long.output, r.long.cacheRead] : [])]) {
        assert.ok(Number.isFinite(rate) && rate >= 0, `${model} has an impossible rate`)
      }
      if (r.long) assert.ok(Number.isInteger(r.long.above) && r.long.above > 0, `${model} has an impossible long-context threshold`)
    }
  }
})

// ---------------------------------------------------------------- 1.8 L-2: one lookup per model and day

/** Every option set a caller hands in: none, the extension's default, the family rule, overrides, a discount. */
function memoOptionSets(): Array<[string, PricingOptions | undefined]> {
  return [
    ['no options', undefined],
    ['the default settings', { overrides: {}, multiplier: 1, unknownModel: 'strict' }],
    ['the family rule', { overrides: {}, multiplier: 1, unknownModel: 'family' }],
    ['overrides', { overrides: { 'Claude-Opus-4-6[1m]': { input: 1, output: 4 }, 'claude-mystery-9': { input: 2, output: 8 }, 'gpt-local': { input: 1, output: 2 } } }],
    ['overrides, the family rule and a discount', {
      overrides: { 'claude-opus-5': { cacheRead: 0.1, fast: { input: 20, output: 80 } } }, multiplier: 0.8, unknownModel: 'family',
    }],
  ]
}

/** The models of the table, their spellings in transcripts, and names the table does not know. */
const MEMO_MODELS = [
  ...Object.keys(PRICES), 'claude-opus-4-6[1m]', 'anthropic/Claude-Opus-5', 'claude-haiku-4-5-20251001', 'claude-mystery-9',
  'claude-opus-4-9', 'gpt-5.7-mini', 'gpt-local', 'llama-4-maverick', '', '  ',
  // 2.0 P6 (pinned and changed: + Gemini's spellings and names the table does not know, and the promotional rule's edges).
  'Gemini-2.5-Pro', 'models/gemini-3.8-flash', 'gemini-2.5-pro-002', 'gemini-3-pro-preview', 'auto',
]
const MEMO_DAYS = [PRICES_FIRST_READ, '2026-01-15', '2026-08-20', '2026-09', '2026-10', '2027-03-01', '2026-12-31', '2027-01']

/** What every lookup and every bucket's cost comes to — the same world asked twice gives the same list. */
function pricedWorld(): unknown[] {
  const out: unknown[] = []
  for (const [what, opts] of memoOptionSets()) {
    for (const model of MEMO_MODELS) {
      for (const day of MEMO_DAYS) {
        out.push([what, model, day, normalizeModel(model), priceOf(model, day, opts)])
        // 2.0 P6 (pinned and changed: + the tier 'long' and the source 'gemini' — every tier and provider of the build).
        for (const tier of TIERS) {
          for (const source of SOURCES) {
            const b = bucket({ model, source, tier, day, input: 1000, cacheWrite: 400, cacheWrite1h: 100, cacheRead: 9000, output: 700, webSearch: 2 })
            out.push([what, model, day, tier, source, costOfBucket(b, opts)])
          }
        }
      }
    }
  }
  return out
}

test('the memoised prices equal the unmemoised ones: every model of the table and its spellings, six days, five option sets, every tier (1.8 L-2)', () => {
  try {
    resetPriceMemos(false)
    const plain = pricedWorld()
    resetPriceMemos()
    const cold = pricedWorld()
    const warm = pricedWorld()
    assert.deepEqual(cold, plain, 'a memo filled by this very walk changed a price or a cost')
    assert.deepEqual(warm, plain, 'a warm memo changed a price or a cost')
    const held = resetPriceMemos()
    assert.ok(held.models > 0 && held.lookups > 0, 'the walk kept nothing — it compared the unmemoised path with itself')
  } finally {
    resetPriceMemos()
  }
})

test('two options objects with different overrides for one model and day are two lookups; a repeated one is the same kept answer (1.8 L-2)', () => {
  resetPriceMemos()
  const one: PricingOptions = { overrides: { 'claude-opus-4-6': { input: 1 } } }
  const two: PricingOptions = { overrides: { 'claude-opus-4-6': { input: 2 } } }
  const a = priceOf('claude-opus-4-6', PRICES_FIRST_READ, one)
  const b = priceOf('claude-opus-4-6', PRICES_FIRST_READ, two)
  assert.ok(a && b)
  close(a.price.input, 1, 'the first object\'s override')
  close(b.price.input, 2, 'the second object\'s override — not the first one\'s kept answer')
  close(priceOf('claude-opus-4-6', PRICES_FIRST_READ)!.price.input, 5, 'without options: the list price')
  close(priceOf('claude-opus-4-6', PRICES_FIRST_READ, one)!.price.input, 1)
  // The same object, model and day: the kept answer itself. A month and its first day are one day.
  assert.equal(priceOf('claude-opus-4-6', PRICES_FIRST_READ, one), a)
  assert.equal(priceOf('Claude-Opus-4-6[1m]', PRICES_FIRST_READ, one), a, 'two spellings of one model share the answer')
  assert.equal(priceOf('claude-opus-4-6', '2026-10', one), priceOf('claude-opus-4-6', '2026-10-01', one))
  assert.notEqual(priceOf('claude-opus-4-6', '2026-10-02', one), priceOf('claude-opus-4-6', '2026-10-01', one))
  // A cost follows its own object's override, whichever object asked before.
  const cost = (opts: PricingOptions): number => costOfBucket(bucket({ model: 'claude-opus-4-6', input: M }), opts)!.usd
  close(cost(two), 2)
  close(cost(one), 1)
  resetPriceMemos()
})

test('a kept lookup is frozen: no caller can change what the next one reads (1.8 L-2)', () => {
  resetPriceMemos()
  const l = priceOf('claude-opus-5', PRICES_FIRST_READ, { overrides: {} })
  assert.ok(l && l.price.fast)
  assert.ok(Object.isFrozen(l) && Object.isFrozen(l.price) && Object.isFrozen(l.price.fast))
  assert.equal(Reflect.set(l.price, 'input', 99), false)
  assert.equal(Reflect.set(l.price.fast, 'output', 99), false)
  assert.equal(Reflect.set(l, 'approximate', true), false)
  const again = priceOf('claude-opus-5', PRICES_FIRST_READ)
  assert.ok(again && Object.isFrozen(again.price))
  close(again.price.input, 5)
  close(again.price.fast!.output, 50)
  resetPriceMemos()
})

test('the name memo holds at most MODEL_MEMO_MAX names and the price memo PRICE_MEMO_MAX lookups, each cleared whole when full (1.8 L-2)', () => {
  resetPriceMemos()
  for (let i = 0; i < MODEL_MEMO_MAX; i++) assert.equal(normalizeModel(`Claude-Opus-${i}-20260101[1m]`), `claude-opus-${i}`)
  normalizeModel('Claude-Opus-0-20260101[1m]')
  assert.equal(resetPriceMemos().models, MODEL_MEMO_MAX)
  for (let i = 0; i <= MODEL_MEMO_MAX; i++) normalizeModel(`m-${i}`)
  assert.equal(resetPriceMemos().models, 1, 'one name past the cap clears the memo and keeps the new one')
  let day = '1990-01-01'
  for (let i = 0; i < PRICE_MEMO_MAX; i++, day = addDays(day, 1)) priceOf('claude-opus-5', day)
  priceOf('claude-opus-5', '1990-01-01')
  assert.equal(resetPriceMemos().lookups, PRICE_MEMO_MAX)
  day = '1990-01-01'
  for (let i = 0; i <= PRICE_MEMO_MAX; i++, day = addDays(day, 1)) priceOf('claude-opus-5', day)
  assert.equal(resetPriceMemos().lookups, 1, 'one lookup past the cap clears the memo and keeps the new one')
  // Off, nothing is kept and nothing is frozen; the answers are the same.
  try {
    resetPriceMemos(false)
    const plain = priceOf('claude-opus-5', PRICES_FIRST_READ)
    assert.ok(plain && !Object.isFrozen(plain))
    close(plain.price.input, 5)
    assert.deepEqual(resetPriceMemos(), { models: 0, lookups: 0 })
  } finally {
    resetPriceMemos()
  }
})

// ---------------------------------------------------------------- 1.11 C4: the rule a bucket was priced by

test('1.11 C4: a cost breakdown names the day of the rule it was priced by — the donor\'s under the family rule, none for an override alone', () => {
  // The table's rows, the legacy rows and the row read later, each by its own check day.
  assert.equal(costOfBucket(bucket({ model: 'claude-opus-4-6', input: M }))?.ruleFrom, PRICES_FIRST_READ)
  assert.equal(costOfBucket(bucket({ model: 'claude-3-5-haiku', input: M }))?.ruleFrom, LEGACY_CHECKED)
  assert.equal(costOfBucket(bucket({ model: 'claude-opus-5-5', day: OPUS_5_5_CHECKED, input: M }))?.ruleFrom, OPUS_5_5_CHECKED)
  assert.equal(costOfBucket(bucket({ model: 'gpt-5', source: 'codex', input: M }))?.ruleFrom, PRICES_FIRST_READ)
  // A day no rule covers: the nearest rule's day, and marked approximate.
  const early = costOfBucket(bucket({ model: 'claude-opus-4-6', day: '2026-01-15', input: M }))
  assert.deepEqual([early?.ruleFrom, early?.approximate], [PRICES_FIRST_READ, true])
  // The family rule borrows Opus 5.6's rule — and its day.
  assert.equal(costOfBucket(bucket({ model: 'claude-opus-4-9', input: M }), { unknownModel: 'family' })?.ruleFrom, PRICES_CHECKED_WHOLE)
  // An override over a rule keeps the rule's day; an override alone has none.
  assert.equal(costOfBucket(bucket({ model: 'claude-opus-4-6', input: M }), { overrides: { 'claude-opus-4-6': { input: 1 } } })?.ruleFrom, PRICES_FIRST_READ)
  const alone = costOfBucket(bucket({ model: 'claude-mystery-9', input: M }), { overrides: { 'claude-mystery-9': { input: 2, output: 8 } } })
  assert.ok(alone && alone.confidence === 'custom')
  assert.equal(alone.ruleFrom, undefined)
  assert.equal('ruleFrom' in alone, false)
  // A multiplier changes the amount, never the rule.
  assert.equal(costOfBucket(bucket({ model: 'claude-opus-4-6', input: M }), { multiplier: 0.9 })?.ruleFrom, PRICES_FIRST_READ)
})

// ---------------------------------------------------------------- 1.11 C5: the table's hygiene

/**
 * Models whose newest rule carries an `until` with no rule after it — a rate withdrawn without a successor, which
 * ruleForDay then prices `approximate`. Allowed only when PRICES says why in a comment naming the model (checked below).
 * None today.
 */
const CLOSED_ON_PURPOSE: readonly string[] = []

/**
 * What is wrong with a price table's windows and sources, one sentence per fault — empty for a sound table. Per model:
 * newest first; every older rule closed by an `until` equal to the next newer rule's `from` (no gap, no overlap); every
 * `until` after its own `from`; the newest rule open unless the model is in `closedOnPurpose`; every source naming one
 * of PRICE_SOURCE_PAGES' hosts (`providerOfSource`) and never a URL.
 */
function tableProblems(table: Record<string, PriceRule[]>, closedOnPurpose: readonly string[] = CLOSED_ON_PURPOSE): string[] {
  const out: string[] = []
  for (const [model, rules] of Object.entries(table)) {
    if (rules.length === 0) out.push(`${model}: no rule`)
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i]
      if (r.until !== undefined && !(r.until > r.from)) out.push(`${model}: the rule from ${r.from} ends on ${r.until}, not after it`)
      if (i === 0) {
        if (r.until !== undefined && !closedOnPurpose.includes(model)) out.push(`${model}: the newest rule ends on ${r.until} with no rule after it`)
      } else {
        const newer = rules[i - 1]
        if (!(newer.from > r.from)) out.push(`${model}: not newest first (${newer.from} before ${r.from})`)
        if (r.until === undefined) out.push(`${model}: overlap — the rule from ${r.from} never ends, though ${newer.from} follows it`)
        else if (r.until < newer.from) out.push(`${model}: gap — ${r.until} to ${newer.from} has no rule`)
        else if (r.until > newer.from) out.push(`${model}: overlap — the rule from ${r.from} runs to ${r.until}, past ${newer.from}`)
      }
      if (providerOfSource(r.source) === null) out.push(`${model}: the source "${r.source}" names none of the price source pages`)
      if (r.source.includes('://')) out.push(`${model}: the source "${r.source}" is a URL`)
    }
  }
  return out
}

/** A documented change: OLD until NEW's first day, then NEW — the pattern of the dated-rules tests above, with real hosts. */
const CHANGED = (until: string | undefined): Record<string, PriceRule[]> => ({
  'claude-changed': [
    { ...NEW, source: `docs.claude.com model table (checked ${NEW.from})` },
    { ...OLD, until, source: `docs.claude.com model table (checked ${OLD.from})` },
  ],
})

test('1.11 C5: the table\'s windows neither leave a gap nor overlap, and every source names a known page — the table itself', () => {
  assert.deepEqual(tableProblems(PRICES), [])
  // 2.0 P6 (pinned and changed: "today no model has two rules" → the three Gemini Flash rows with the page's promotional
  // rate have two, the first ending the day the second begins — the fixture below holds the rule as well).
  // 2.1.3 F1 (review R5-2, pinned and changed: the GPT-5.6 and later rows whose 30-minute write rate was read on
  // PRICES_RECHECKED have two as well, the older ending that day).
  const twoRules = Object.entries(PRICES).filter(([, rules]) => rules.length > 1).map(([m]) => m)
  // 2.1.3 F1 (review R5-8, pinned and changed: gemini-4-argon has two — its own until the routing day, Carbon's from it).
  assert.deepEqual(twoRules.filter((m) => m.startsWith('gemini-')), ['gemini-4-argon', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-2.5-pro'])
  for (const m of twoRules.filter((m) => !m.startsWith('gemini-'))) {
    assert.deepEqual([PRICES[m].length, PRICES[m][0].from, PRICES[m][1].until], [2, PRICES_RECHECKED, PRICES_RECHECKED], m)
  }
  // A rule closed with no successor is allowed only with a comment in PRICES that names the model.
  const src = readFileSync(join(__dirname, '..', 'src', 'prices.ts'), 'utf8')
  const table = src.slice(src.indexOf('export const PRICES:'), src.indexOf('\n}\n', src.indexOf('export const PRICES:')))
  for (const model of CLOSED_ON_PURPOSE) {
    assert.ok(table.split('\n').some((l) => l.trim().startsWith('//') && l.includes(model)), `${model} ends with no successor and no comment says why`)
  }
})

test('1.11 C5: a gap, an overlap, an until before its from and a closed newest rule are each refused (fixtures)', () => {
  // The documented change as it should be: OLD ends the day NEW begins (until is exclusive).
  assert.deepEqual(tableProblems(CHANGED(NEW.from)), [])
  assert.equal(ruleForDay(CHANGED(NEW.from)['claude-changed'], '2026-05-31')?.rule.input, OLD.input)
  // A gap: OLD ends a month early — May 2026 would be priced approximate with no reason.
  assert.deepEqual(tableProblems(CHANGED('2026-05-01')), ['claude-changed: gap — 2026-05-01 to 2026-06-01 has no rule'])
  // An overlap: OLD runs one day past NEW's first day.
  assert.deepEqual(tableProblems(CHANGED('2026-06-02')), ['claude-changed: overlap — the rule from 2025-01-01 runs to 2026-06-02, past 2026-06-01'])
  // An older rule that never ends overlaps every newer one.
  assert.deepEqual(tableProblems(CHANGED(undefined)), ['claude-changed: overlap — the rule from 2025-01-01 never ends, though 2026-06-01 follows it'])
  // An until that is not after its own from.
  const inverted = { 'claude-x': [{ ...NEW, until: NEW.from, source: 'docs.claude.com model table (checked 2026-06-01)' }] }
  assert.ok(tableProblems(inverted, ['claude-x']).includes('claude-x: the rule from 2026-06-01 ends on 2026-06-01, not after it'))
  // Out of order.
  const reversed = { 'claude-changed': [...CHANGED(NEW.from)['claude-changed']].reverse() }
  assert.ok(tableProblems(reversed).some((p) => p.startsWith('claude-changed: not newest first')), tableProblems(reversed).join(' | '))
  // The newest rule closed with no successor: refused, unless the model is named as closed on purpose.
  const withdrawn = { 'claude-changed': [{ ...NEW, until: '2026-08-01', source: 'docs.claude.com model table (checked 2026-06-01)' }] }
  assert.deepEqual(tableProblems(withdrawn), ['claude-changed: the newest rule ends on 2026-08-01 with no rule after it'])
  assert.deepEqual(tableProblems(withdrawn, ['claude-changed']), [])
})

test('1.11 C5: a source naming another host, a host inside a longer name or a URL is refused; each provider\'s rows name its own pages', () => {
  const sourced = (source: string): Record<string, PriceRule[]> => ({ 'claude-x': [{ ...NEW, source }] })
  assert.deepEqual(tableProblems(sourced('docs.claude.com model table (checked 2026-06-01)')), [])
  assert.deepEqual(tableProblems(sourced('developers.openai.com/api/docs/pricing (checked 2026-06-01)')), [])
  assert.deepEqual(tableProblems(sourced('example.com pricing (checked 2026-06-01)')),
    ['claude-x: the source "example.com pricing (checked 2026-06-01)" names none of the price source pages'])
  assert.equal(providerOfSource('docs.claude.com.example.org model table'), null, 'a known host is a whole name, not a prefix')
  assert.equal(providerOfSource('platform.claude.comics table'), null)
  assert.deepEqual(tableProblems(sourced('https://docs.claude.com/en/docs/about-claude/pricing')), [
    'claude-x: the source "https://docs.claude.com/en/docs/about-claude/pricing" names none of the price source pages',
    'claude-x: the source "https://docs.claude.com/en/docs/about-claude/pricing" is a URL',
  ])
  // The pages: host names in the registry's order, frozen, each named by some rule — the footer never names a page no
  // rule was read from.
  assert.deepEqual(Object.keys(PRICE_SOURCE_PAGES), [...SOURCES])
  // 2.0 P5 (pinned and changed: Gemini CLI is in the registry before its prices — no rule, so no page until 2.0 P6, §3 B3).
  // 2.0 P6 (pinned and changed: Google's page, ai.google.dev — §3 B3 rule 5).
  assert.deepEqual(PRICE_SOURCE_PAGES, { claude: ['docs.claude.com', 'platform.claude.com'], codex: ['developers.openai.com'], gemini: ['ai.google.dev', 'aistudio.google.com'] })
  assert.ok(Object.isFrozen(PRICE_SOURCE_PAGES) && Object.isFrozen(PRICE_SOURCE_PAGES.claude) && Object.isFrozen(PRICE_SOURCE_PAGES.codex) && Object.isFrozen(PRICE_SOURCE_PAGES.gemini))
  const rules = Object.entries(PRICES).flatMap(([model, rs]) => rs.map((r) => ({ model, r })))
  for (const [provider, hosts] of Object.entries(PRICE_SOURCE_PAGES)) {
    for (const host of hosts) {
      assert.match(host, /^[a-z0-9-]+(\.[a-z0-9-]+)+$/, `${host} is a host name`)
      assert.ok(rules.some(({ r }) => r.source.startsWith(`${host} `) || r.source.startsWith(`${host}/`)), `no rule was read from ${host} (${provider})`)
    }
  }
  // Each row names its own provider's page: an OpenAI model an OpenAI page, a Claude model Anthropic's.
  // 2.0 P6 (pinned and changed: a Gemini model Google's).
  for (const { model, r } of rules) assert.equal(providerOfSource(r.source), providerOfModel(model), `${model}: ${r.source}`)
  // §7a Q9: the Opus 5.5 row names the page it was read from, platform.claude.com; every other Claude row the model table.
  assert.equal(PRICES['claude-opus-5-5'][0].source, `platform.claude.com model table (checked ${OPUS_5_5_CHECKED})`)
  // 2.1.3 F1 (review R5-1, pinned and changed): so do the three rows read from the pricing page on PRICES_RECHECKED.
  for (const { model, r } of rules) {
    if (!model.startsWith('claude-') || model === 'claude-opus-5-5') continue
    if (r.from >= PRICES_RECHECKED) assert.equal(r.source, `platform.claude.com model table (checked ${r.from})`, model)
    else assert.ok(r.source.startsWith('docs.claude.com '), `${model}: ${r.source}`)
  }
  // The later-checked rows take their provider from the page their source names.
  for (const later of PRICES_CHECKED_LATER) assert.equal(later.source, providerOfSource(PRICES[later.model][0].source))
})

// ---------------------------------------------------------------- 2.0 §3 B3: Gemini's prices

/**
 * 2.0 §3 B3 rule 1: the Gemini rows as Google's Gemini Developer API pricing page states them on GEMINI_CHECKED (the
 * Standard tier's paid rates per 1M tokens: input, context caching, output including thinking tokens; the long-context
 * rates for a prompt above 200k tokens) — a literal copy of the page, so a row typed wrong in the table fails here.
 */
const GEMINI_PAGE: Record<string, { input: number; cached: number; output: number; long?: { input: number; cached: number; output: number } }> = {
  'gemini-3.5-flash': { input: 1.5, cached: 0.15, output: 9 },
  'gemini-3.5-flash-lite': { input: 0.3, cached: 0.03, output: 2.5 },
  'gemini-3.1-flash-lite': { input: 0.25, cached: 0.025, output: 1.5 },
  'gemini-3.1-pro-preview': { input: 2, cached: 0.2, output: 12, long: { input: 4, cached: 0.4, output: 18 } },
  'gemini-3-flash-preview': { input: 0.5, cached: 0.05, output: 3 },
  // Its first rule, until Google routed it to 3.8 Flash (GEMINI_25_PRO_ROUTED).
  'gemini-2.5-pro': { input: 1.25, cached: 0.125, output: 10, long: { input: 2.5, cached: 0.25, output: 15 } },
  'gemini-2.5-flash': { input: 0.3, cached: 0.03, output: 2.5 },
  'gemini-2.5-flash-lite': { input: 0.1, cached: 0.01, output: 0.4 },
}
/**
 * 2.1.3 F1 (review R5-8): the Gemini 4 rows as the page states them on PRICES_RECHECKED (Standard tier, paid, per 1M
 * tokens; no long-context rate on the page) — a literal copy of the page.
 */
const GEMINI_4_PAGE: Record<string, { input: number; cached: number; output: number }> = {
  'gemini-4-carbon': { input: 4, cached: 0.2, output: 20 },
  'gemini-4-neon': { input: 3, cached: 0.15, output: 15 },
  'gemini-4-hydrogen': { input: 1.5, cached: 0.075, output: 7.5 },
  'gemini-4-argon': { input: 4, cached: 0.2, output: 20 },
}
/** The three Flash rows with the page's promotional rate: "$0.75 through December 31, 2026.$1.50 starting January 1, 2027." */
const GEMINI_PROMO = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash'] as const

/** A Gemini day bucket: `prompt` the response's prompt (cached tokens inside it), as the reader files one. */
function geminiBucket(model: string, day: string, p: { input?: number; cacheRead?: number; output?: number; tier?: Tier; res?: 'd' | 'm' } = {}): Bucket {
  const b = emptyBucket('gemini', model, false, p.tier ?? 'standard', p.res ?? 'd', null, day)
  b.input = p.input ?? 0
  b.cacheRead = p.cacheRead ?? 0
  b.output = p.output ?? 0
  b.requests = 1
  return b
}

test('2.0 §3 B3 rule 1: every Gemini row holds the rates the page states, read on its check day, from Google\'s page — no cache write, no server tool, no fast rate', () => {
  // 2.1.3 F1 (review R5-8, pinned and changed: the Gemini 4 rows read on PRICES_RECHECKED are held by their own test).
  const rows = Object.keys(PRICES).filter((m) => m.startsWith('gemini-') && !(m in GEMINI_4_PAGE) && m !== 'gemini-helium')
  assert.deepEqual([...rows].sort(), [...Object.keys(GEMINI_PAGE), ...GEMINI_PROMO].sort())
  for (const [model, page] of Object.entries(GEMINI_PAGE)) {
    const routed = model === 'gemini-2.5-pro'
    assert.equal(PRICES[model].length, routed ? 3 : 1, `${model}'s rules`)
    const r = PRICES[model].at(-1)!
    assert.deepEqual([r.input, r.cacheRead, r.output, r.cacheWrite5m, r.cacheWrite1h, r.fast], [page.input, page.cached, page.output, 0, 0, undefined], model)
    assert.deepEqual(r.long, page.long ? { input: page.long.input, cacheRead: page.long.cached, output: page.long.output, above: 200_000 } : undefined, model)
    assert.deepEqual([r.from, r.until, r.checked, r.source], [GEMINI_CHECKED, routed ? GEMINI_25_PRO_ROUTED : undefined, undefined, `ai.google.dev/gemini-api/docs/pricing (checked ${GEMINI_CHECKED})`], model)
    assert.equal(providerOfSource(r.source), 'gemini')
  }
  for (const model of GEMINI_PROMO) {
    const [full, promo] = PRICES[model]
    assert.deepEqual([full.input, full.cacheRead, full.output, full.from, full.until, full.checked], [1.5, 0.15, 7.5, GEMINI_PROMO_UNTIL, undefined, GEMINI_CHECKED], model)
    assert.deepEqual([promo.input, promo.cacheRead, promo.output, promo.from, promo.until, promo.checked], [0.75, 0.075, 3.75, GEMINI_CHECKED, GEMINI_PROMO_UNTIL, undefined], model)
    for (const r of [full, promo]) {
      assert.deepEqual([r.cacheWrite5m, r.cacheWrite1h, r.long, r.fast], [0, 0, undefined, undefined], model)
      assert.equal(r.source, `ai.google.dev/gemini-api/docs/pricing (checked ${GEMINI_CHECKED})`)
    }
  }
  assert.deepEqual([GEMINI_CHECKED, GEMINI_PROMO_UNTIL], ['2026-10-01', '2027-01-01'])
  // The cache rule is the provider's (2.0 §3 A1): fresh input = input − cache reads at the input rate, cache reads at
  // the cached rate, output at its rate — a cache write or a web search on a Gemini bucket is priced at nothing.
  const b = geminiBucket('gemini-2.5-pro', GEMINI_CHECKED, { input: 1_030_000, cacheRead: 600_000, output: 250_000 })
  b.cacheWrite = 5_000
  b.webSearch = 9
  close(costOf(b).usd, 0.43 * 1.25 + 0.6 * 0.125 + 0.25 * 10, 'gemini-2.5-pro')
})

test('2.1.3 F1 (review R5-8): the Gemini 4 rows hold the page\'s rates from the day it was read again — gemini-4-argon at Carbon\'s rates once it routes there, no row before the check day', () => {
  for (const [model, page] of Object.entries(GEMINI_4_PAGE)) {
    const newest = PRICES[model][0]
    for (const r of PRICES[model]) {
      assert.deepEqual([r.input, r.cacheRead, r.output, r.cacheWrite5m, r.cacheWrite1h, r.long, r.fast], [page.input, page.cached, page.output, 0, 0, undefined, undefined], model)
      assert.equal(r.source, `ai.google.dev/gemini-api/docs/pricing (checked ${PRICES_RECHECKED})`, model)
      assert.equal(providerOfSource(r.source), 'gemini')
    }
    if (model !== 'gemini-4-argon') assert.deepEqual([PRICES[model].length, newest.from, newest.until, newest.checked], [1, PRICES_RECHECKED, undefined, undefined], model)
    // 1M input (400k of it cached) and 1M output on the check day: fresh 600k at input, 400k at the cached rate, output.
    const b = geminiBucket(model, PRICES_RECHECKED, { input: M, cacheRead: 400_000, output: M })
    close(costOfBucket(b)!.usd, 0.6 * page.input + 0.4 * page.cached + page.output, model)
    // The day before the check the strict table has no rule; the default options price it approximately from the check.
    const before = costOfBucket(geminiBucket(model, addDays(PRICES_RECHECKED, -1), { input: M, output: M }))
    assert.deepEqual([before?.approximate, before?.ruleFrom], [true, PRICES_RECHECKED], model)
  }
  // "Effective December 15, 2026, API requests to gemini-4-argon will automatically route to Gemini 4 Carbon … at
  // Gemini 4 Carbon rates": Argon's own rule ends that day, Carbon's begins — the same figures.
  const [carbonRates, own] = PRICES['gemini-4-argon']
  assert.deepEqual([own.from, own.until, own.checked], [PRICES_RECHECKED, GEMINI_4_ARGON_ROUTED, undefined])
  assert.deepEqual([carbonRates.from, carbonRates.until, carbonRates.checked], [GEMINI_4_ARGON_ROUTED, undefined, PRICES_RECHECKED])
  assert.equal(GEMINI_4_ARGON_ROUTED, '2026-12-15')
  for (const day of [addDays(GEMINI_4_ARGON_ROUTED, -1), GEMINI_4_ARGON_ROUTED]) {
    const c = costOfBucket(geminiBucket('gemini-4-argon', day, { input: M, output: M }))!
    assert.deepEqual([c.usd, c.approximate === true], [24, false], day)
  }
  // A model the page lists with no row of ours (an audio model Gemini CLI does not send), and a Gemini 4 name the page
  // does not list, stay unpriced — no family fallback of Gemini's own.
  for (const model of ['gemini-4-live', 'gemini-4-live-translate', 'gemini-4-boron']) {
    assert.equal(costOfBucket(geminiBucket(model, PRICES_RECHECKED, { input: M, output: M })), null, model)
  }
})

test('2.0 §3 B3 rule 1: the promotional Flash rate holds through 2026-12-31 and the full rate from 2027-01-01, a day bucket and a month bucket alike', () => {
  for (const model of GEMINI_PROMO) {
    const at = (day: string, res: 'd' | 'm' = 'd'): number => costOf(geminiBucket(model, day, { input: M, output: M, res })).usd
    close(at('2026-12-31'), 0.75 + 3.75, `${model} on 2026-12-31`)
    close(at(GEMINI_CHECKED), 0.75 + 3.75, `${model} on its check day`)
    close(at('2027-01-01'), 1.5 + 7.5, `${model} on 2027-01-01`)
    close(at('2027-06-30'), 1.5 + 7.5, `${model} later`)
    // A month bucket is priced by the rule of its first day (dayKey).
    close(at('2027-01', 'm'), 1.5 + 7.5, `${model} in January 2027`)
    close(at('2026-12', 'm'), 0.75 + 3.75, `${model} in December 2026`)
    // Before the check day the nearest rule — the promotional one — and marked approximate.
    const early = costOfBucket(geminiBucket(model, '2026-09-20', { input: M }))
    assert.deepEqual([early?.usd, early?.approximate, early?.ruleFrom], [0.75, true, GEMINI_CHECKED], model)
    assert.equal(costOfBucket(geminiBucket(model, '2027-01-01', { input: M }))?.ruleFrom, GEMINI_PROMO_UNTIL)
    assert.equal(costOfBucket(geminiBucket(model, '2027-01-01', { input: M }))?.approximate, undefined)
  }
  // The cache rate follows the same day.
  close(costOf(geminiBucket('gemini-3.8-flash', '2026-12-31', { input: M, cacheRead: M })).usd, 0.075)
  close(costOf(geminiBucket('gemini-3.8-flash', '2027-01-01', { input: M, cacheRead: M })).usd, 0.15)
})

test('2.0 §3 B3 rule 3: a long-context bucket is priced at the long-context rates, one of a model without them is unpriced with its reason — never at the base rates', () => {
  const pro = geminiBucket('gemini-2.5-pro', GEMINI_CHECKED, { input: 2 * M, cacheRead: M, output: M, tier: 'long' })
  close(costOf(pro).usd, 1 * 2.5 + 1 * 0.25 + 1 * 15, 'gemini-2.5-pro long')
  close(costOf({ ...pro, tier: 'standard' }).usd, 1 * 1.25 + 1 * 0.125 + 1 * 10, 'gemini-2.5-pro standard')
  const preview = geminiBucket('gemini-3.1-pro-preview', GEMINI_CHECKED, { input: M, output: M, tier: 'long' })
  close(costOf(preview).usd, 4 + 18, 'gemini-3.1-pro-preview long')
  // The list price beside a discount: both at the long-context rates.
  const off = costOfBucket(pro, { multiplier: 0.5 })
  assert.ok(off)
  close(off.usd, (2.5 + 0.25 + 15) / 2)
  close(off.listUsd, 2.5 + 0.25 + 15)
  // An override of the base rates leaves the long-context rates the list's (no override names them).
  const over = costOfBucket(pro, { overrides: { 'gemini-2.5-pro': { input: 1, output: 2 } } })
  assert.ok(over)
  assert.equal(over.confidence, 'custom')
  close(over.usd, 2.5 + 0.25 + 15)
  // A model the table prices the same at every length has no long-context rate on file: unpriced, its reason named.
  for (const opts of [undefined, { multiplier: 0.8 }, { overrides: { 'gemini-2.5-flash': { input: 1 } } }] as Array<PricingOptions | undefined>) {
    const flash = costOfBucket(geminiBucket('gemini-2.5-flash', GEMINI_CHECKED, { input: M, output: M, tier: 'long' }), opts)
    assert.ok(flash)
    assert.deepEqual([flash.unpriced, flash.reason, flash.usd, flash.listUsd, flash.ruleFrom], [true, 'long-context rate unknown', 0, 0, GEMINI_CHECKED])
  }
  // The thresholds the reader files a response by (agg.ts): the Pro rows' 200k, none where the page states none.
  assert.equal(longContextAbove('gemini-2.5-pro', GEMINI_CHECKED), 200_000)
  assert.equal(longContextAbove('Gemini-3.1-Pro-Preview', '2026-09-01'), 200_000)
  for (const model of ['gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3-pro-preview', 'claude-opus-5-5', 'gpt-5', '']) {
    assert.equal(longContextAbove(model, GEMINI_CHECKED), null, model)
  }
  // A lookup is frozen to its long-context rates as well.
  const kept = priceOf('gemini-2.5-pro', GEMINI_CHECKED)
  assert.ok(kept?.price.long && Object.isFrozen(kept.price.long))
})

test('2.0 §3 B3 rule 1 (§7a Q11): a Gemini model the page does not list is unpriced, never $0.00 — and has no family of Gemini\'s own', () => {
  for (const model of ['gemini-3-pro-preview', 'gemini-3-flash', 'auto', 'auto-gemini-3', 'pro', 'flash', 'flash-lite']) {
    for (const opts of [undefined, { unknownModel: 'strict' }, { unknownModel: 'family' }] as Array<PricingOptions | undefined>) {
      assert.equal(costOfBucket(geminiBucket(model, GEMINI_CHECKED, { input: M, output: M }), opts), null, `${model} ${opts?.unknownModel}`)
      assert.equal(priceOf(model, GEMINI_CHECKED, opts), null, `${model} ${opts?.unknownModel}`)
    }
  }
  // The family rule's one Gemini case: a priced name with a trailing version number (familyOf's generic rule).
  assert.equal(costOfBucket(geminiBucket('gemini-2.5-pro-002', GEMINI_CHECKED, { input: M })), null)
  const family = costOfBucket(geminiBucket('gemini-2.5-pro-002', GEMINI_CHECKED, { input: M }), { unknownModel: 'family' })
  assert.deepEqual([family?.usd, family?.confidence, family?.family], [1.25, 'family', 'gemini-2.5-pro'])
})

test('2.1.3 F1 (review R6-6): a bucket of a tier this build does not know is unpriced with no price — never priced at the standard rates — and the snapshot keeps its tokens', () => {
  // Every member of Tier is priced: TIERS is a record over the union (prices.ts), so a tier added to the type without a
  // place there fails the build.
  // Pinned and changed: + the tiers of a Claude model priced by prompt length.
  assert.deepEqual([...TIERS], ['standard', 'fast', 'us', 'fast-us', 'long', 'short', 'short-us', 'long-us'])
  assert.ok(Object.isFrozen(TIERS))
  for (const tier of TIERS) {
    const c = costOfBucket(bucket({ model: 'claude-opus-5', tier, input: M, output: M }))
    assert.notEqual(c?.reason, 'no price', tier)
  }
  // The review's case (gemini-2.5-pro, 1M in + 1M out): 'long-us' was priced at the standard $11.25, without the US
  // factor (a tier of this build since Claude Haiku 5.5's row); a later tier, a hand edit, a key of Object's prototype — all unpriced now.
  for (const tier of ['fast-long', 'long-fast', 'priority', 'flex', '', 'toString', '__proto__', 'constructor']) {
    for (const b of [geminiBucket('gemini-2.5-pro', GEMINI_CHECKED, { input: M, output: M, tier: tier as Tier }),
      bucket({ model: 'claude-opus-5', tier: tier as Tier, input: M, output: M }),
      bucket({ source: 'codex', model: 'gpt-5.5', tier: tier as Tier, input: M, output: M })]) {
      const c = costOfBucket(b)
      assert.deepEqual([c?.unpriced, c?.reason, c?.usd, c?.listUsd], [true, 'no price', 0, 0], `${b.model} ${tier}`)
      const custom = costOfBucket(b, { overrides: { [b.model]: { input: 1, output: 1 } }, multiplier: 0.5 })
      assert.deepEqual([custom?.unpriced, custom?.reason], [true, 'no price'], `${b.model} ${tier} with an override`)
    }
  }
  // The aggregator: the bucket is restored (its tokens are real), its tokens and model are reported unpriced — a lower
  // bound, as an unknown model's — and the priced buckets beside it are summed as before.
  const utc: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
  const snap = new Aggregator().toSnapshot()
  const known = bucket({ model: 'claude-opus-5', input: M, output: M, day: '2026-09-10' })
  const odd = { ...bucket({ model: 'claude-sonnet-5', input: 2 * M, output: M, day: '2026-09-10' }), tier: 'priority' as Tier }
  const back = Aggregator.fromSnapshot(JSON.parse(JSON.stringify({ ...snap, buckets: [known, odd] })))
  assert.equal(back.toSnapshot().buckets.length, 2, 'the bucket of an unknown tier is kept')
  const c = back.cost('2026-09-10', '2026-09-10', utc, {})
  close(c.usd, costOf(known).usd)
  assert.deepEqual([c.unpricedModels, c.unpricedTokens, c.fastUnpricedTokens, c.longUnpricedTokens], [['claude-sonnet-5'], billable(odd), 0, 0])
})

test('2.1.3 F1 (review R5-1): Claude Fable 5.2, Mythos 5.2 and Sonnet 5.5 hold the rates Anthropic\'s page states on the day it was read', () => {
  // platform.claude.com/docs/en/about-claude/pricing on PRICES_RECHECKED: base input, 5 m write, 1 h write, cache hit,
  // output; fast mode input and output.
  const PAGE: Record<string, { row: [number, number, number, number, number]; fast?: [number, number] }> = {
    'claude-fable-5-2': { row: [8, 10, 16, 0.2, 40], fast: [16, 80] },
    'claude-mythos-5-2': { row: [8, 10, 16, 0.2, 40], fast: [16, 80] },
    'claude-sonnet-5-5': { row: [2, 2.5, 4, 0.1, 10] },
  }
  for (const [model, page] of Object.entries(PAGE)) {
    assert.equal(PRICES[model].length, 1, model)
    const r = PRICES[model][0]
    for (const [got, want] of [[r.input, page.row[0]], [r.cacheWrite5m, page.row[1]], [r.cacheWrite1h, page.row[2]], [r.cacheRead, page.row[3]], [r.output, page.row[4]]]) close(got, want, model)
    assert.deepEqual(r.fast ? [r.fast.input, r.fast.output] : undefined, page.fast, model)
    assert.deepEqual([r.from, r.until, r.checked, r.long], [PRICES_RECHECKED, undefined, undefined, undefined], model)
    assert.equal(r.source, `platform.claude.com model table (checked ${PRICES_RECHECKED})`, model)
    assert.equal(providerOfSource(r.source), 'claude')
  }
  // 1M input and 1M output on the check day; fast twice the rate; US inference 1.1x.
  close(costOf(bucket({ model: 'claude-sonnet-5-5', input: M, output: M, day: PRICES_RECHECKED })).usd, 12)
  close(costOf(bucket({ model: 'claude-fable-5-2', input: M, output: M, day: PRICES_RECHECKED })).usd, 48)
  close(costOf(bucket({ model: 'claude-mythos-5-2', tier: 'fast', input: M, output: M, day: PRICES_RECHECKED })).usd, 96)
  close(costOf(bucket({ model: 'claude-sonnet-5-5', tier: 'us', input: M, day: PRICES_RECHECKED })).usd, 2 * US_INFERENCE_MULTIPLIER)
  // A cache hit at the page's flat rate, not 0.1x.
  close(costOf(bucket({ model: 'claude-fable-5-2', cacheRead: M, day: PRICES_RECHECKED })).usd, 0.2)
  // The family fallback of an unknown Sonnet or Fable now borrows the newest rows.
  assert.equal(priceOf('claude-sonnet-5-9', PRICES_RECHECKED, { unknownModel: 'family' })?.family, 'claude-sonnet-5-6')
  assert.equal(priceOf('claude-fable-5-3', PRICES_RECHECKED, { unknownModel: 'family' })?.family, 'claude-fable-5-2')
})

test('Claude Haiku 5.5 holds both rows of Anthropic\'s page: every figure up to 100,000 tokens and over, the US factor on both, an unfiled bucket without a price, and no other model borrowing it', () => {
  // platform.claude.com/docs/en/about-claude/pricing on PRICES_CHECKED_WHOLE (the same on PRICES_RECHECKED): input, 5 m write,
  // 1 h write, cache hit, output. "On Claude Haiku 5.5, the multiplier also applies to the higher prices for prompts over
  // 100,000 tokens."
  const PAGE = { short: [0.1, 0.125, 0.2, 0.01, 0.5], long: [0.5, 0.625, 1, 0.05, 2.5] } as const
  const model = 'claude-haiku-5-5'
  const day = PRICES_CHECKED_WHOLE
  const [r, ...older] = PRICES[model]
  assert.equal(older.length, 0)
  assert.deepEqual([r.from, r.until, r.checked, r.fast, r.long?.above, r.byPromptLength], [PRICES_RECHECKED, undefined, undefined, undefined, 100_000, true])
  assert.equal(r.source, `platform.claude.com model table (checked ${PRICES_RECHECKED})`)
  const parts: Array<Partial<BucketParts>> = [{ input: M }, { cacheWrite: M }, { cacheWrite: M, cacheWrite1h: M }, { cacheRead: M }, { output: M }]
  for (const tier of ['short', 'long'] as const) {
    parts.forEach((p, i) => {
      const c = costOfBucket(bucket({ model, day, tier, ...p }))
      assert.ok(c)
      close(c.usd, PAGE[tier][i], `${tier} ${JSON.stringify(p)}`)
      assert.deepEqual([c.confidence, c.approximate, c.ruleFrom], ['exact', undefined, PRICES_RECHECKED])
      close(costOf(bucket({ model, day, tier: `${tier}-us`, ...p })).usd, PAGE[tier][i] * US_INFERENCE_MULTIPLIER, `${tier}-us ${JSON.stringify(p)}`)
    })
  }
  // Stored without its prompt length: no price, under either rule for unknown models; a fast turn: no fast rate on file.
  for (const unknownModel of ['strict', 'family'] as const) {
    for (const tier of ['standard', 'us'] as const) {
      const c = costOfBucket(bucket({ model, day, tier, input: M }), { unknownModel })
      assert.deepEqual([c?.unpriced, c?.reason, c?.usd, c?.family], [true, 'no price', 0, undefined])
    }
  }
  assert.equal(costOfBucket(bucket({ model, day, tier: 'fast', input: M }))?.reason, 'fast rate unknown')
  // The family fallback of an unknown Haiku is what it was.
  const borrowed = priceOf('claude-haiku-6', day, { unknownModel: 'family' })
  assert.deepEqual([borrowed?.family, borrowed?.price.input], ['claude-haiku-4-5', 1])
  // The user's own flat rate prices what was stored without a length, as it did before the row; a partial one does not.
  const own = { overrides: { [model]: { input: 0.3, output: 1 } } }
  for (const tier of ['standard', 'short'] as const) close(costOf(bucket({ model, day, tier, input: M, output: M }), own).usd, 1.3, tier)
  close(costOf(bucket({ model, day, tier: 'long', input: M, output: M }), own).usd, 3, 'the long rates stay the list\'s')
  assert.equal(costOfBucket(bucket({ model, day, input: M }), { overrides: { [model]: { cacheRead: 0.02 } } })?.reason, 'no price')
  // The prompt-cache comparison takes the rates of the prompt's own length.
  const rates = (prompt?: number) => { const x = cacheRatesOf(model, day, {}, prompt)!; return [x.input, x.write1h, x.read] }
  assert.deepEqual([rates(), rates(100_000), rates(100_001)], [[0.1, 0.2, 0.01], [0.1, 0.2, 0.01], [0.5, 1, 0.05]])
})
