// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { cacheRuleOf, freshInput } from './adapters/read'
import { Bucket, Source, Tier } from './types'

/**
 * Provider list prices, in USD per 1M tokens, as dated rules.
 *
 * IMPORTANT: anyone working through a subscription (Claude Pro/Max, ChatGPT/Codex)
 * does NOT pay these amounts. The figure only answers "what would this same usage
 * have cost through the API" — it has no billing relationship.
 *
 * Every rule carries the day the rate was read from the published table (`from`) and
 * names that table (`source`). A rate therefore never applies retroactively without
 * being visible as such: for a day that no rule covers, `priceOf` still answers with
 * the nearest known rule but flags the answer `approximate`. The exports carry the flag
 * (`priceApproximate`); the dashboard marks no single figure (2.1.2 C2, audit A4-13: the
 * mark would stand on most history before a row's first check) and names the days the
 * prices were read instead — the Models table's `list as of` date and the footnote.
 * Guessing is never silent — that is the whole point of this module.
 */

/**
 * The day most rows of the Anthropic and OpenAI tables were first read; their rules' `from`. Until 2.1.3 this was
 * PRICES_AS_OF itself. The two are apart because a `from` never moves with a later check: a rate that reads the same
 * months later has applied since its first reading, and no day in between turns `approximate`.
 */
export const PRICES_FIRST_READ = '2026-09-06'

/**
 * The day the whole table was last held against the published price lists: platform.claude.com/docs/en/about-claude/pricing,
 * developers.openai.com/api/docs/pricing and Google's page, which answers at aistudio.google.com/docs/pricing now
 * (ai.google.dev/gemini-api/docs/pricing redirects there). Every row still on those pages read the same. The rows added or
 * changed that day begin on it. A row that has left its page keeps the figures last read there (docs/cost.md names them).
 */
export const PRICES_CHECKED_WHOLE = '2026-12-22'

/** Day the table below was last checked against the published price lists: the date every view prints. */
export const PRICES_AS_OF = PRICES_CHECKED_WHOLE

/**
 * Legacy Anthropic rows (Claude 4.x and 3.x) come from an older check of the same
 * table. Their `from` day is that check date, NOT the model's launch day — nobody
 * published a price history, so this is the earliest day for which the rate is proven.
 * 1.11 C5: exported, so that the docs test holds docs/cost.md to it instead of to a literal.
 */
export const LEGACY_CHECKED = '2026-08-13'

/**
 * 1.8: the day the Claude Opus 5.5 row was read from Anthropic's pricing table,
 * platform.claude.com/docs/en/about-claude/pricing (read 2026-09-24) — the other rows keep
 * PRICES_FIRST_READ. Its `from` is this check date: usage of the days before it is priced from the row and
 * flagged `approximate` (the exports' `priceApproximate`), as every day before a rule's check is.
 */
export const OPUS_5_5_CHECKED = '2026-09-24'

/**
 * 2.0 §3 B3: the day the Gemini rows were read from Google's Gemini Developer API pricing page,
 * ai.google.dev/gemini-api/docs/pricing ("Last updated 2026-10-01 UTC", read 2026-10-01). Every Gemini rule's `checked`
 * day; a rule the page announces for a later day (the end of a promotional rate) has that day as its `from`.
 */
export const GEMINI_CHECKED = '2026-10-01'

/**
 * 2.1.3 F1 (review round 3, R5-1/R5-2/R5-3/R5-8): the day the OpenAI and Google pages were read again and the Anthropic
 * pricing page's new rows were read — developers.openai.com/api/docs/pricing and its prompt-caching guide,
 * ai.google.dev/gemini-api/docs/pricing, platform.claude.com/docs/en/about-claude/pricing. A row whose figures changed
 * that day, or that the table did not have, has a rule from it; the rule before it ends on it (`until`), so a day before
 * the check keeps the figures the table held for it.
 */
export const PRICES_RECHECKED = '2026-12-04'

/**
 * 2.0 §3 B3 rule 1: the first day of the Gemini Flash rows' second rule — the page's "$0.75 through December 31, 2026.
 * $1.50 starting January 1, 2027." (gemini-3.8-flash, -3.7-flash, -3.6-flash): the promotional rule ends the day before
 * (`until` is exclusive), the full rate begins on it.
 */
export const GEMINI_PROMO_UNTIL = '2027-01-01'

/**
 * 2.1.3 F1 (review R5-8): the day the Gemini pricing page (read on PRICES_RECHECKED) says gemini-4-argon starts routing
 * to Gemini 4 Carbon at Carbon's rates — "Effective December 15, 2026". Argon's own rule ends on it, Carbon's begins.
 */
export const GEMINI_4_ARGON_ROUTED = '2026-12-15'

/**
 * The day Google began to answer gemini-2.5-pro with Gemini 3.8 Flash "at Gemini 3.8 Flash rates" (its deprecations page
 * and the release notes of 2 November and 1 December 2026, read on PRICES_CHECKED_WHOLE). 2.5 Pro's own rule ends on it.
 */
export const GEMINI_25_PRO_ROUTED = '2026-12-01'

/**
 * 1.11 C2/C5: the pages each provider's rules were read from, as host names — never a URL (the
 * privacy scan holds the bundle to its allow-list of `https://` literals, and an export carries these
 * as they stand). Every rule's `source` starts with one of its provider's hosts (a test). Anthropic has
 * two: the model table on docs.claude.com, and the pricing page on platform.claude.com the Claude
 * Opus 5.5 row was read from (§7a Q9 of the 1.11 spec: the source names the page that was read). In
 * the provider registry's order; frozen, because the footer, the tooltips and the JSON export read it.
 */
export const PRICE_SOURCE_PAGES: Readonly<Record<Source, readonly string[]>> = Object.freeze({
  claude: Object.freeze(['docs.claude.com', 'platform.claude.com']),
  codex: Object.freeze(['developers.openai.com']),
  // 2.0 §3 B3 rule 5: Google's Gemini Developer API pricing page — a host name, never opened.
  // The page moved to aistudio.google.com; a rule names the host it was read from.
  gemini: Object.freeze(['ai.google.dev', 'aistudio.google.com']),
})

/** Human-readable provenance of the table (`priceTableSummary`). */
export const PRICE_SOURCES = [
  `Anthropic model and pricing table — docs.claude.com (first read ${PRICES_FIRST_READ}, legacy rows ${LEGACY_CHECKED}), platform.claude.com (Claude Opus 5.5 row ${OPUS_5_5_CHECKED}; Claude Fable 5.2, Mythos 5.2, Sonnet 5.5 and Haiku 5.5 rows ${PRICES_RECHECKED}; checked whole ${PRICES_AS_OF})`,
  `OpenAI API pricing — developers.openai.com/api/docs/pricing (first read ${PRICES_FIRST_READ}, read again ${PRICES_RECHECKED}, checked whole ${PRICES_AS_OF})`,
  `Anthropic web search — $10 per 1,000 searches, platform.claude.com (checked ${PRICES_AS_OF})`,
  `Google Gemini API pricing — ai.google.dev/gemini-api/docs/pricing (first read ${GEMINI_CHECKED}, read again ${PRICES_RECHECKED}), aistudio.google.com/docs/pricing (checked whole ${PRICES_AS_OF})`,
]

/** Anthropic bills web search per request, not per token; web fetch is free. */
export const WEB_SEARCH_USD_PER_1K = 10

/** Surcharge for requests pinned to US-only inference (`usage.inference_geo === 'us'`). */
export const US_INFERENCE_MULTIPLIER = 1.1

export interface ModelPrice {
  input: number
  output: number
  cacheRead: number
  cacheWrite5m: number
  cacheWrite1h: number
  /**
   * Fast-mode rates, only for models whose fast rates the table actually states.
   * Absent means unknown — such usage is reported as unpriced, never billed at the
   * standard rate (that would understate fast turns by a factor of 2–6).
   */
  fast?: { input: number; output: number }
  /**
   * 2.0 §3 B3 rule 3: the long-context rates, only for models whose table states them — Google prices a request
   * whose prompt exceeds `above` tokens at these rates, the whole request. A response of such a prompt is filed under
   * the tier 'long' at ingest (`longContextAbove`), so the two prices never mix in one bucket. Absent means unknown
   * (the `fast` rule): a 'long' bucket of a model without them is unpriced, never priced at the base rates.
   * `cacheWrite5m` and `cacheWrite1h` where the table states write rates for such a prompt too (Claude Haiku 5.5); absent,
   * the base write rates stay (Google bills no write).
   */
  long?: { input: number; output: number; cacheRead: number; above: number; cacheWrite5m?: number; cacheWrite1h?: number }
  /**
   * Claude only: the base rates hold for a prompt of at most `long.above` tokens and nothing else, and the reader files
   * every reply of the model as short or long. A `standard` or `us` bucket of it was stored before that, with short and
   * long prompts mixed: it has no price ('no price'), it is never guessed. No family fallback borrows such a row
   * (`familyMatch`): the borrowing model's replies are not filed by length. A custom price that states input and output
   * is the user's flat rate for the model and prices such a bucket (`mergeOverride`).
   */
  byPromptLength?: true
}

export interface PriceRule extends ModelPrice {
  /** First day (YYYY-MM-DD) this rate is known to apply — the day the table was read. */
  from: string
  /** First day it no longer applies; absent = still current. */
  until?: string
  /**
   * 2.0 §3 B3: the day the rate was read, where it is not `from` — a rate the page announces for a later day (Google's
   * Flash rows from GEMINI_PROMO_UNTIL on), or for a day already past (gemini-2.5-pro from GEMINI_25_PRO_ROUTED on).
   * Absent = `from` (every rule before 2.0). The footnote's "checked later" names this day, never an announced one.
   */
  checked?: string
  /** Which table, checked when. */
  source: string
}

/**
 * Anthropic: cache prices are fixed multiples of the input rate — write 1.25x
 * for the 5-minute TTL, 2x for the 1-hour TTL, read 0.1x.
 *
 * `cacheRead` overrides that last multiple, because it is not universal: Fable
 * 5.1 reads cache at a flat $0.25/MTok, a quarter of what the rule would give.
 * Guessing it from the multiple would overstate cache-heavy usage fourfold.
 */
function anthropic(input: number, output: number, cacheRead = input * 0.1): ModelPrice {
  return {
    input,
    output,
    cacheRead,
    cacheWrite5m: input * 1.25,
    cacheWrite1h: input * 2,
  }
}

/**
 * A Claude model priced by prompt length: the rates up to `above` tokens, and those of a longer prompt — the whole
 * request, its cache writes and reads included. The page states all five figures of both rows, and each pair keeps
 * Anthropic's multiples (write 1.25x and 2x, read 0.1x).
 */
function anthropicByLength(short: ModelPrice, long: ModelPrice, above: number): ModelPrice {
  return {
    ...short,
    long: {
      input: long.input, output: long.output, cacheRead: long.cacheRead, above,
      cacheWrite5m: long.cacheWrite5m, cacheWrite1h: long.cacheWrite1h,
    },
    byPromptLength: true,
  }
}

/**
 * OpenAI: the cached-read rate is stated separately. 2.1.3 F1 (review R5-2): a cache write is a part of `input_tokens`
 * billed at its own rate — "Cache-write pricing is not an additive fee: input tokens use the uncached-input,
 * cached-input, or cache-write rate" (the prompt-caching guide). `write` is the page's *30m write* rate, which GPT-5.6
 * and later state (1.25× input); the models before it have "no additional cache-write charge", so a write of theirs
 * costs the input rate, the default. Codex's rollout does not split its writes by lifetime, so the 12-hour rate (2.5×)
 * is never applied — a lower bound where a 12-hour lifetime was chosen — and both write fields hold the 30-minute rate.
 */
function openai(input: number, cachedInput: number, output: number, write = input): ModelPrice {
  return { input, output, cacheRead: cachedInput, cacheWrite5m: write, cacheWrite1h: write }
}

/**
 * 2.0 §3 B3: Google — the cached-input rate ("Context caching price") is stated separately; no cache write is
 * charged per token (the implicit cache; an explicit cache's storage is billed per hour, which a recording does not
 * show). `long`: the rates for a prompt above `above` tokens, where the page states them.
 */
function google(
  input: number, cachedInput: number, output: number,
  long?: { input: number; cacheRead: number; output: number; above: number },
): ModelPrice {
  const p: ModelPrice = { input, output, cacheRead: cachedInput, cacheWrite5m: 0, cacheWrite1h: 0 }
  if (long) p.long = { input: long.input, output: long.output, cacheRead: long.cacheRead, above: long.above }
  return p
}

/**
 * gemini-2.5-pro since GEMINI_25_PRO_ROUTED: 3.8 Flash's rates, the same at every prompt length. 2.1.3 filed a prompt
 * above 200,000 tokens of those days under 'long', and the filing must stay as it was: a re-read that filed the same
 * response under 'standard' would stand beside the stored 'long' one, and the carry would keep both. So the threshold
 * stays, and the long rates are the rule's own again.
 */
function flashForPro(input: number, cachedInput: number, output: number): ModelPrice {
  return google(input, cachedInput, output, { input, cacheRead: cachedInput, output, above: GEMINI_LONG_ABOVE })
}

/** The prompt length above which Claude Haiku 5.5 costs more — the page's "for prompts up to 100,000 tokens" / "over". */
const HAIKU_5_5_LONG_ABOVE = 100_000

/** 2.0 §3 B3: the long-context threshold of the Gemini Pro rows — the page's "prompts <= 200k tokens" / "> 200k". */
const GEMINI_LONG_ABOVE = 200_000

/**
 * One dated rule from an Anthropic table; `from` doubles as the check date. `host` names the page
 * the rule was read from — one of PRICE_SOURCE_PAGES.claude: the model table on docs.claude.com for
 * the rows first read there, the pricing page on platform.claude.com for Claude Opus 5.5's and every later one.
 */
function anthropicRule(from: string, price: ModelPrice, host = 'docs.claude.com'): PriceRule {
  return { ...price, from, source: `${host} model table (checked ${from})` }
}

/** One dated rule from the OpenAI pricing page; `until` closes a rule its successor replaced (2.1.3 F1). */
function openaiRule(from: string, price: ModelPrice, until?: string): PriceRule {
  const rule: PriceRule = { ...price, from, source: `developers.openai.com/api/docs/pricing (checked ${from})` }
  if (until !== undefined) rule.until = until
  return rule
}

/**
 * 2.0 §3 B3: one dated rule from Google's Gemini Developer API pricing page, read on `checked` (GEMINI_CHECKED, or
 * PRICES_RECHECKED for the rows read again in 2.1.3, or PRICES_CHECKED_WHOLE, when the page had moved to
 * aistudio.google.com). `from` is the check day, or the later day the page announces the
 * rate for; `until` closes a rule the day its successor begins. The source names the day the page was read, whatever
 * `from` says.
 */
function googleRule(from: string, price: ModelPrice, until?: string, checked: string = GEMINI_CHECKED): PriceRule {
  const page = checked < PRICES_CHECKED_WHOLE ? 'ai.google.dev/gemini-api/docs/pricing' : 'aistudio.google.com/docs/pricing'
  const rule: PriceRule = { ...price, from, source: `${page} (checked ${checked})` }
  if (until !== undefined) rule.until = until
  if (from !== checked) rule.checked = checked
  return rule
}

/**
 * 2.0 §3 B3 rule 1: the Flash rows whose rate the page halves until GEMINI_PROMO_UNTIL — "$0.75 through December 31,
 * 2026. $1.50 starting January 1, 2027." (input), $3.75 / $7.50 (output), $0.075 / $0.15 (context caching): two rules,
 * the full rate from that day, the promotional rate read on GEMINI_CHECKED until it.
 */
function googlePromo(): PriceRule[] {
  return [
    googleRule(GEMINI_PROMO_UNTIL, google(1.5, 0.15, 7.5)),
    googleRule(GEMINI_CHECKED, google(0.75, 0.075, 3.75), GEMINI_PROMO_UNTIL),
  ]
}

/**
 * Dated rules per model, newest first. One entry per model is the normal case: a
 * provider publishes today's rate, not a history. A second entry is added only when
 * a rate change is actually documented, with the old rule given an `until` day.
 */
export const PRICES: Record<string, PriceRule[]> = {
  // ---- Anthropic, current table ----
  // 2.1.3 F1 (review R5-1): platform.claude.com/docs/en/about-claude/pricing as it reads on PRICES_RECHECKED —
  // Claude Fable 5.2 and Claude Mythos 5.2: "$8 / MTok", "$10 / MTok" (5-minute write), "$16 / MTok" (1-hour write),
  // "$0.20 / MTok" (cache hit, "priced at 0.025x the base input price"), "$40 / MTok"; fast mode "$16 USD / MTok" /
  // "$80 USD / MTok". Claude Sonnet 5.5: "$2 / MTok", "$2.50 / MTok", "$4 / MTok", "$0.10 / MTok" (0.05x), "$10 / MTok".
  // Claude Opus 5.6 and Claude Sonnet 5.6, read on PRICES_CHECKED_WHOLE: Opus "$4 / MTok", "$5 / MTok", "$8 / MTok",
  // "$0.20 / MTok" (0.05x), "$20 / MTok", fast mode "$8 USD / MTok" / "$40 USD / MTok"; Sonnet "$2 / MTok", "$2.50 / MTok",
  // "$4 / MTok", "$0.10 / MTok" (0.05x), "$10 / MTok", no fast rate.
  // Claude Haiku 5.5, read on PRICES_RECHECKED and the same on PRICES_CHECKED_WHOLE: priced by prompt length — "for prompts
  // up to 100,000 tokens" $0.10, $0.125 (5-minute write), $0.20 (1-hour write), $0.01 (cache hit), $0.50; "for prompts over
  // 100,000 tokens" $0.50, $0.625, $1, $0.05, $2.50. "A request's prompt length counts all of its input tokens, including
  // cache reads and cache writes"; the US-only multiplier "also applies to the higher prices". No fast rate.
  'claude-opus-5-6': [anthropicRule(PRICES_CHECKED_WHOLE, { ...anthropic(4, 20, 0.2), fast: { input: 8, output: 40 } }, 'platform.claude.com')],
  'claude-sonnet-5-6': [anthropicRule(PRICES_CHECKED_WHOLE, anthropic(2, 10, 0.1), 'platform.claude.com')],
  'claude-fable-5-2': [anthropicRule(PRICES_RECHECKED, { ...anthropic(8, 40, 0.2), fast: { input: 16, output: 80 } }, 'platform.claude.com')],
  'claude-mythos-5-2': [anthropicRule(PRICES_RECHECKED, { ...anthropic(8, 40, 0.2), fast: { input: 16, output: 80 } }, 'platform.claude.com')],
  'claude-sonnet-5-5': [anthropicRule(PRICES_RECHECKED, anthropic(2, 10, 0.1), 'platform.claude.com')],
  // Claude Opus 5.5, as platform.claude.com/docs/en/about-claude/pricing states it on 2026-09-24
  // (OPUS_5_5_CHECKED): $4 input, $5 5-minute write, $8 1-hour write, $0.20 cache hit ("Cache hits and
  // refreshes on Claude Opus 5.5 are priced at 0.05x the base input price"), $20 output; fast mode
  // $8 / $40 — twice the standard rate, as for Opus 5 and 4.8.
  // 1.11 C5 (§7a Q9): its source names that page's host, platform.claude.com — until 1.10 it said
  // "docs.claude.com model table", a page the row was not read from.
  'claude-opus-5-5': [anthropicRule(OPUS_5_5_CHECKED, { ...anthropic(4, 20, 0.2), fast: { input: 8, output: 40 } }, 'platform.claude.com')],
  'claude-haiku-5-5': [anthropicRule(PRICES_RECHECKED, anthropicByLength(anthropic(0.1, 0.5, 0.01), anthropic(0.5, 2.5, 0.05), HAIKU_5_5_LONG_ABOVE), 'platform.claude.com')],
  'claude-fable-5-1': [anthropicRule(PRICES_FIRST_READ, anthropic(10, 50, 0.25))],
  // Same tier and per-token price as Fable 5.1, including the 0.025x cache read the pricing
  // page states for both (confirmed 2026-09-06).
  'claude-mythos-5-1': [anthropicRule(PRICES_FIRST_READ, anthropic(10, 50, 0.25))],
  'claude-fable-5': [anthropicRule(PRICES_FIRST_READ, anthropic(10, 50))],
  'claude-mythos-5': [anthropicRule(PRICES_FIRST_READ, anthropic(10, 50))],
  'claude-opus-5': [anthropicRule(PRICES_FIRST_READ, { ...anthropic(5, 25), fast: { input: 10, output: 50 } })],
  'claude-opus-4-8': [anthropicRule(PRICES_FIRST_READ, { ...anthropic(5, 25), fast: { input: 10, output: 50 } })],
  'claude-opus-4-7': [anthropicRule(PRICES_FIRST_READ, anthropic(5, 25))],
  // Fast mode as the pricing page states it on 2026-09-06: Opus 5 and Opus 4.8 at twice the
  // standard rate (10 / 50); Opus 4.6 accepts `speed: "fast"` but runs at standard speed and is
  // billed at standard rates, so its fast rates ARE its standard rates; Opus 4.7 refuses fast
  // requests. Every other model's fast turns count as unpriced, reason 'fast rate unknown'.
  // Opus 4.8's fast mode ended on 2026-11-30 and left the page; its fast rates stay for the turns before.
  'claude-opus-4-6': [
    anthropicRule(PRICES_FIRST_READ, { ...anthropic(5, 25), fast: { input: 5, output: 25 } }),
  ],
  'claude-opus-4-5': [anthropicRule(PRICES_FIRST_READ, anthropic(5, 25))],
  'claude-sonnet-5': [anthropicRule(PRICES_FIRST_READ, anthropic(2, 10))],
  'claude-sonnet-4-6': [anthropicRule(PRICES_FIRST_READ, anthropic(3, 15))],
  'claude-haiku-4-5': [anthropicRule(PRICES_FIRST_READ, anthropic(1, 5))],
  // ---- Anthropic, legacy (still reachable through the API; without these rows the
  // models ran as "unpriced"). Dates are the check date of the table, not the launch. ----
  'claude-opus-4-1': [anthropicRule(LEGACY_CHECKED, anthropic(15, 75))],
  'claude-opus-4': [anthropicRule(LEGACY_CHECKED, anthropic(15, 75))],
  'claude-sonnet-4-5': [anthropicRule(LEGACY_CHECKED, anthropic(3, 15))],
  'claude-sonnet-4': [anthropicRule(LEGACY_CHECKED, anthropic(3, 15))],
  'claude-3-7-sonnet': [anthropicRule(LEGACY_CHECKED, anthropic(3, 15))],
  'claude-3-5-sonnet': [anthropicRule(LEGACY_CHECKED, anthropic(3, 15))],
  'claude-3-5-haiku': [anthropicRule(LEGACY_CHECKED, anthropic(0.8, 4))],
  'claude-3-haiku': [anthropicRule(LEGACY_CHECKED, anthropic(0.25, 1.25))],
  'claude-3-opus': [anthropicRule(LEGACY_CHECKED, anthropic(15, 75))],
  // ---- OpenAI ----
  // GPT-6 Astra, on the OpenAI pricing page since the 2026-09-06 check: standard $10 / $1 cached /
  // $50 per 1M; fast mode is stated as exactly double, so the fast rates are on file. The page
  // prices a request above 272K input tokens at its long-context rates — for GPT-6 Astra $20 in,
  // $2 cached, $75 out (twice the input, 1.5 times the output; 2.1.3 F1, review R5-3: this comment
  // said "doubles the whole request"), and so for GPT-5.4, GPT-5.5 and every GPT-5.6 and 6.x row;
  // Codex's rollout records no request's prompt size per turn that the reader files by, so that rate
  // is not applied and such turns are priced at the short-context rate (a lower bound, never an
  // invented number).
  // 2.1.3 F1 (review R5-2): GPT-5.6 and later bill a cache write — the page's "Short context 30m write" column, 1.25×
  // input (gpt-6-astra $12.50, gpt-5.6-sol $6.25, gpt-5.6-terra $2.50, gpt-5.6-luna $0.25, gpt-5.6-cyber $15.625 in the
  // Trusted Access table), read on PRICES_RECHECKED; the rule before it keeps the figures the table held, a write at
  // the input rate. gpt-5.6-sol's rates changed as well (review R5-3): "$5.00 | $30.00 | $0.50 | $6.25", where the table
  // held $4 / $20 / $0.40.
  // 2.1.3 F1 (review R5-3): the GPT-6.x rows the page lists since the 2026-09-06 check, read on PRICES_RECHECKED —
  // Standard, short context: input, cached input, output and the 30m write ("| gpt-6.2-astra | $8.00 | $40.00 | $0.40 |
  // $10.00 |", "| gpt-6.2-sol | $2.00 | $10.00 | $0.10 | $2.50 |", "| gpt-6.1-sol | $2.00 | $10.00 | $0.10 | $2.50 |",
  // "| gpt-6.1-terra | $1.00 | $5.00 | $0.05 | $1.25 |", "| gpt-6-sol | $2.00 | $10.00 | $0.20 | $2.50 |",
  // "| gpt-6-luna | $0.10 | $0.50 | $0.01 | $0.125 |"); gpt-6-cyber from the Trusted Access table ("gpt-6-cyber (short
  // context) | $20.00 | $100.00 | $2.00 | $25.00"). Their fast rates are not taken: Codex files every turn standard.
  // gpt-6.3-astra ($8 in, $0.40 cached, $40 out, $10 30m write; Codex's default model since 0.178) and gpt-6.2-cyber
  // (Trusted Access, short context: $40, $2, $200, $50), read on PRICES_CHECKED_WHOLE.
  'gpt-6.3-astra': [openaiRule(PRICES_CHECKED_WHOLE, openai(8, 0.4, 40, 10))],
  'gpt-6.2-cyber': [openaiRule(PRICES_CHECKED_WHOLE, openai(40, 2, 200, 50))],
  'gpt-6.2-astra': [openaiRule(PRICES_RECHECKED, openai(8, 0.4, 40, 10))],
  'gpt-6.2-sol': [openaiRule(PRICES_RECHECKED, openai(2, 0.1, 10, 2.5))],
  'gpt-6.1-sol': [openaiRule(PRICES_RECHECKED, openai(2, 0.1, 10, 2.5))],
  'gpt-6.1-terra': [openaiRule(PRICES_RECHECKED, openai(1, 0.05, 5, 1.25))],
  'gpt-6-sol': [openaiRule(PRICES_RECHECKED, openai(2, 0.2, 10, 2.5))],
  'gpt-6-luna': [openaiRule(PRICES_RECHECKED, openai(0.1, 0.01, 0.5, 0.125))],
  'gpt-6-cyber': [openaiRule(PRICES_RECHECKED, openai(20, 2, 100, 25))],
  'gpt-6-astra': [
    openaiRule(PRICES_RECHECKED, { ...openai(10, 1, 50, 12.5), fast: { input: 20, output: 100 } }),
    openaiRule(PRICES_FIRST_READ, { ...openai(10, 1, 50), fast: { input: 20, output: 100 } }, PRICES_RECHECKED),
  ],
  'gpt-5.6-sol': [openaiRule(PRICES_RECHECKED, openai(5, 0.5, 30, 6.25)), openaiRule(PRICES_FIRST_READ, openai(4, 0.4, 20), PRICES_RECHECKED)],
  'gpt-5.6-terra': [openaiRule(PRICES_RECHECKED, openai(2, 0.2, 12, 2.5)), openaiRule(PRICES_FIRST_READ, openai(2, 0.2, 12), PRICES_RECHECKED)],
  'gpt-5.6-luna': [openaiRule(PRICES_RECHECKED, openai(0.2, 0.02, 1.2, 0.25)), openaiRule(PRICES_FIRST_READ, openai(0.2, 0.02, 1.2), PRICES_RECHECKED)],
  'gpt-5.6-cyber': [openaiRule(PRICES_RECHECKED, openai(12.5, 1.25, 75, 15.625)), openaiRule(PRICES_FIRST_READ, openai(12.5, 1.25, 75), PRICES_RECHECKED)],
  'gpt-5.5': [openaiRule(PRICES_FIRST_READ, openai(5, 0.5, 30))],
  'gpt-5.5-pro': [openaiRule(PRICES_FIRST_READ, openai(30, 0, 180))],
  'gpt-5.4-pro': [openaiRule(PRICES_FIRST_READ, openai(30, 0, 180))],
  'gpt-5.2-pro': [openaiRule(PRICES_FIRST_READ, openai(21, 0, 168))],
  'gpt-5.4': [openaiRule(PRICES_FIRST_READ, openai(2.5, 0.25, 15))],
  'gpt-5.4-mini': [openaiRule(PRICES_FIRST_READ, openai(0.75, 0.075, 4.5))],
  'gpt-5.4-nano': [openaiRule(PRICES_FIRST_READ, openai(0.2, 0.02, 1.25))],
  'gpt-5.3-codex': [openaiRule(PRICES_FIRST_READ, openai(1.75, 0.175, 14))],
  'gpt-5.2': [openaiRule(PRICES_FIRST_READ, openai(1.75, 0.175, 14))],
  'gpt-5.1': [openaiRule(PRICES_FIRST_READ, openai(1.25, 0.125, 10))],
  'gpt-5': [openaiRule(PRICES_FIRST_READ, openai(1.25, 0.125, 10))],
  'gpt-5-mini': [openaiRule(PRICES_FIRST_READ, openai(0.25, 0.025, 2))],
  'gpt-5-nano': [openaiRule(PRICES_FIRST_READ, openai(0.05, 0.005, 0.4))],
  'gpt-5-pro': [openaiRule(PRICES_FIRST_READ, openai(15, 0, 120))],
  // ---- Google (2.0 §3 B3) ----
  // The Gemini Developer API pricing page as it reads on GEMINI_CHECKED ("Last updated 2026-10-01 UTC"): the Standard
  // tier's paid rates per 1M tokens — input, context caching (a cache read), output "including thinking tokens". A
  // recording does not split its tokens by modality, so a row with an audio rate of its own is priced at its text /
  // image / video rate (gemini-2.5-flash, -2.5-flash-lite, -3.1-flash-lite, -3-flash-preview). Batch, Flex and Priority
  // are not modelled (Gemini CLI sends standard requests), nor an explicit cache's storage per hour.
  // 2.1.3 F1 (review R5-8): the Gemini 4 rows, read again on PRICES_RECHECKED — the Standard tier's paid rates, no
  // long-context tier on the page. gemini-4-carbon: "$4.00", "$20.00", "$0.20"; gemini-4-neon: "$3.00", "$15.00",
  // "$0.15"; gemini-4-hydrogen: "$1.50", "$7.50", "$0.075". gemini-4-argon: "$4.00", "$20.00", "$0.20", and "Effective
  // December 15, 2026, API requests to gemini-4-argon will automatically route to Gemini 4 Carbon … at Gemini 4 Carbon
  // rates" — its own rule until that day, Carbon's rates (the same figures) from it. Gemini 4 Live and Live Translate
  // are audio models Gemini CLI does not send, so they have no row.
  'gemini-4-carbon': [googleRule(PRICES_RECHECKED, google(4, 0.2, 20), undefined, PRICES_RECHECKED)],
  'gemini-4-neon': [googleRule(PRICES_RECHECKED, google(3, 0.15, 15), undefined, PRICES_RECHECKED)],
  'gemini-4-hydrogen': [googleRule(PRICES_RECHECKED, google(1.5, 0.075, 7.5), undefined, PRICES_RECHECKED)],
  'gemini-4-argon': [
    googleRule(GEMINI_4_ARGON_ROUTED, google(4, 0.2, 20), undefined, PRICES_RECHECKED),
    googleRule(PRICES_RECHECKED, google(4, 0.2, 20), GEMINI_4_ARGON_ROUTED, PRICES_RECHECKED),
  ],
  // gemini-helium, generally available since 2026-12-18: "$1.50", "$7.50", "$0.075", no long-context tier.
  'gemini-helium': [googleRule(PRICES_CHECKED_WHOLE, google(1.5, 0.075, 7.5), undefined, PRICES_CHECKED_WHOLE)],
  // gemini-3.8-flash, -3.7-flash, -3.6-flash: "$0.75 through December 31, 2026.$1.50 starting January 1, 2027." —
  // output $3.75 / $7.50, context caching $0.075 / $0.15.
  'gemini-3.8-flash': googlePromo(),
  'gemini-3.7-flash': googlePromo(),
  'gemini-3.6-flash': googlePromo(),
  // gemini-3.5-flash: "$1.50", "$9.00", "$0.15". Off the page since, its requests answered by gemini-3.6-flash; Google does
  // not say at whose rates, so the row keeps its own.
  'gemini-3.5-flash': [googleRule(GEMINI_CHECKED, google(1.5, 0.15, 9))],
  // gemini-3.5-flash-lite: "$0.30 (text / image / video / audio)", "$2.50", "$0.03".
  'gemini-3.5-flash-lite': [googleRule(GEMINI_CHECKED, google(0.3, 0.03, 2.5))],
  // gemini-3.1-flash-lite: "$0.25 (text / image / video)$0.50 (audio)", "$1.50", "$0.025 (text / image / video)".
  'gemini-3.1-flash-lite': [googleRule(GEMINI_CHECKED, google(0.25, 0.025, 1.5))],
  // gemini-3.1-pro-preview: "$2.00, prompts <= 200k tokens / $4.00, prompts > 200k tokens", output "$12.00 … / $18.00",
  // context caching "$0.20 … / $0.40, prompts > 200k".
  'gemini-3.1-pro-preview': [googleRule(GEMINI_CHECKED, google(2, 0.2, 12, { input: 4, cacheRead: 0.4, output: 18, above: GEMINI_LONG_ABOVE }))],
  // gemini-3-flash-preview: "$0.50 (text / image / video)$1.00 (audio)", "$3.00", "$0.05 (text / image / video)".
  'gemini-3-flash-preview': [googleRule(GEMINI_CHECKED, google(0.5, 0.05, 3))],
  // gemini-2.5-pro: "$1.25, prompts <= 200k tokens / $2.50, prompts > 200k tokens", output "$10.00 … / $15.00",
  // context caching "$0.125 … / $0.25, prompts > 200k". From GEMINI_25_PRO_ROUTED "at Gemini 3.8 Flash rates": the
  // promotional rate until GEMINI_PROMO_UNTIL, the full one from it.
  'gemini-2.5-pro': [
    googleRule(GEMINI_PROMO_UNTIL, flashForPro(1.5, 0.15, 7.5), undefined, PRICES_CHECKED_WHOLE),
    googleRule(GEMINI_25_PRO_ROUTED, flashForPro(0.75, 0.075, 3.75), GEMINI_PROMO_UNTIL, PRICES_CHECKED_WHOLE),
    googleRule(GEMINI_CHECKED, google(1.25, 0.125, 10, { input: 2.5, cacheRead: 0.25, output: 15, above: GEMINI_LONG_ABOVE }), GEMINI_25_PRO_ROUTED),
  ],
  // gemini-2.5-flash: "$0.30 (text / image / video) / $1.00 (audio)", "$2.50", "$0.03 (text / image / video)". Since
  // 2026-12-01 billed "at Gemini 3.5 Flash-Lite rates", the same three figures, so one rule serves.
  'gemini-2.5-flash': [googleRule(GEMINI_CHECKED, google(0.3, 0.03, 2.5))],
  // gemini-2.5-flash-lite: "$0.10 (text / image / video) / $0.30 (audio)", "$0.40", "$0.01 (text / image / video)".
  'gemini-2.5-flash-lite': [googleRule(GEMINI_CHECKED, google(0.1, 0.01, 0.4))],
  // Not on the page, so unpriced ('–', §7a Q11 — no family fallback of Gemini's own): gemini-3-pro-preview (Gemini CLI's
  // preview default), gemini-3-flash (its legacy Flash) and every alias (auto, pro, flash, flash-lite …).
}

/**
 * 1.11 C5: the provider whose page a rule's `source` names — the one of PRICE_SOURCE_PAGES whose host
 * the source starts with, followed by a space or a slash —, or null for a source that names none of
 * them (the table test refuses such a rule).
 */
export function providerOfSource(source: string): Source | null {
  for (const [provider, hosts] of Object.entries(PRICE_SOURCE_PAGES) as Array<[Source, readonly string[]]>) {
    if (hosts.some((h) => source.startsWith(`${h} `) || source.startsWith(`${h}/`))) return provider
  }
  return null
}

/**
 * 1.8 (§7c wave 2 fact 13): the rows read after PRICES_AS_OF — none since the whole table was checked on
 * PRICES_CHECKED_WHOLE — each with the day of its own check and the provider whose page it came from
 * (1.11 C5: the provider whose PRICE_SOURCE_PAGES host the rule's source names), in the table's
 * order. The page's footnote names them beside PRICES_AS_OF, so no row's date is hidden behind the
 * table's — under the provider switch only the rows of the providers it shows.
 */
export const PRICES_CHECKED_LATER: ReadonlyArray<{ readonly model: string; readonly checked: string; readonly source: Source }> = Object.freeze(
  Object.entries(PRICES).flatMap(([model, rules]) => {
    const newest = rules.reduce((r, x) => (x.from > r.from ? x : r))
    // 2.0 §3 B3: the day the row was read — a rule announced for a later day names the day it was read on.
    const checked = newest.checked ?? newest.from
    if (!(checked > PRICES_AS_OF)) return []
    const source: Source = providerOfSource(newest.source) ?? 'claude'
    return [Object.freeze({ model, checked, source })]
  }),
)

/**
 * 1.8 L-2: a view-model build prices every bucket, and the buckets name a handful of models on a
 * few hundred days — so each model name is normalised once, and each price looked up once per
 * model and day (per options object; `priceOf`). At most `MODEL_MEMO_MAX` names and
 * `PRICE_MEMO_MAX` lookups per memo are kept; a full memo is cleared whole — no bookkeeping in
 * the hot path. A kept lookup is frozen: every caller reads it, none writes into it.
 */
export const MODEL_MEMO_MAX = 1024
export const PRICE_MEMO_MAX = 20_000
const modelMemo = new Map<string, string>()
/**
 * The lookups of one memo, by normalised model and then by day (`dayKey`) — the pair is the key;
 * two maps rather than one joined string, so that a hit builds no string. `size` counts them all.
 */
interface LookupMemo { byModel: Map<string, Map<string, PriceLookup | null>>; size: number }
function lookupMemoOf(): LookupMemo { return { byModel: new Map(), size: 0 } }
/** The lookups of one options object — it lives as long as the object (in the extension: one build). */
let lookupMemo = new WeakMap<PricingOptions, LookupMemo>()
/** The lookups made without options (the list price, strict about unknown models). */
const plainMemo = lookupMemoOf()
let priceMemoOn = true

/**
 * For tests: empties the name and price memos and hands back how many entries the two module-level
 * ones held (the per-options memos go with their objects). With `memoise: false` the memos also
 * stay off until the next call — every name normalised and every price looked up anew, the path
 * before 1.8 that the tests hold the memos to.
 */
export function resetPriceMemos(memoise = true): { models: number; lookups: number } {
  const held = { models: modelMemo.size, lookups: plainMemo.size }
  modelMemo.clear()
  plainMemo.byModel.clear()
  plainMemo.size = 0
  lookupMemo = new WeakMap()
  priceMemoOn = memoise
  return held
}

/**
 * "claude-haiku-4-5-20251001" -> "claude-haiku-4-5", "claude-opus-5[1m]" -> "claude-opus-5",
 * "anthropic/Claude-Opus-5" -> "claude-opus-5". Gateways and routers prefix the vendor and
 * vary the case; the table is keyed on the bare lower-case name.
 */
export function normalizeModel(model: string): string {
  if (!priceMemoOn || typeof model !== 'string') return normalizeName(model)
  let name = modelMemo.get(model)
  if (name === undefined) {
    name = normalizeName(model)
    if (modelMemo.size >= MODEL_MEMO_MAX) modelMemo.clear()
    modelMemo.set(model, name)
  }
  return name
}

function normalizeName(model: string): string {
  let s = String(model ?? '').trim().toLowerCase()
  // Strip vendor routing prefixes ("anthropic/", "openai/", "openrouter/anthropic/").
  const slash = s.lastIndexOf('/')
  if (slash >= 0) s = s.slice(slash + 1)
  return s
    .replace(/\[[^\]]*\]$/, '')
    .replace(/-\d{8}$/, '')
    .trim()
}

/**
 * Month buckets carry "YYYY-MM". Dating them to the first of the month keeps the older
 * rule in force for the whole month: a rate change mid-month counts from the next one,
 * which under-, never overstates a rise.
 */
function dayKey(day: string): string {
  // The length first: a day ("YYYY-MM-DD") is never a month, and the test runs once per bucket.
  return typeof day === 'string' && day.length === 7 && /^\d{4}-\d{2}$/.test(day) ? `${day}-01` : day
}

/**
 * The rule in force on `day`. When no rule covers the day — usage older than the first
 * check, or after an `until` with no successor — the nearest known rule is returned with
 * `approximate: true`: the best available approximation, and marked as one.
 *
 * Exported so tests and callers with their own rule list can use the same selection.
 */
export function ruleForDay(
  rules: PriceRule[],
  day: string,
): { rule: PriceRule; approximate: boolean } | null {
  if (!rules.length) return null
  const d = dayKey(day)
  let match: PriceRule | null = null
  let newestBefore: PriceRule | null = null
  let oldest: PriceRule = rules[0]
  for (const r of rules) {
    if (r.from < oldest.from) oldest = r
    if (r.from <= d) {
      if (!newestBefore || r.from > newestBefore.from) newestBefore = r
      const covered = r.until === undefined || d < r.until
      if (covered && (!match || r.from > match.from)) match = r
    }
  }
  if (match) return { rule: match, approximate: false }
  return { rule: newestBefore ?? oldest, approximate: true }
}

/** Drop the bookkeeping fields — consumers price with rates, not with provenance. */
function toPrice(r: PriceRule): ModelPrice {
  const p: ModelPrice = {
    input: r.input,
    output: r.output,
    cacheRead: r.cacheRead,
    cacheWrite5m: r.cacheWrite5m,
    cacheWrite1h: r.cacheWrite1h,
  }
  if (r.fast) p.fast = { ...r.fast }
  if (r.long) p.long = { ...r.long }
  if (r.byPromptLength) p.byPromptLength = true
  return p
}

/**
 * Family of a model name, for the opt-in fallback:
 *   claude-<family>-<version…>  and the older claude-<version…>-<family>  -> "claude-<family>"
 *     ("claude-opus-4-9" and "claude-3-opus" both -> "claude-opus")
 *   gpt-<major>[.<minor>][-<suffix>] -> "gpt-<major>[-<suffix>]"
 *     ("gpt-5.7" -> "gpt-5", "gpt-5.7-mini" -> "gpt-5-mini", "gpt-5.3-codex" -> "gpt-5-codex")
 * Anything else: the name with its trailing version groups removed.
 */
function familyOf(normalized: string): string | null {
  if (!normalized) return null
  const parts = normalized.split('-')
  if (parts[0] === 'claude') {
    const name = parts.slice(1).find((p) => p.length > 0 && !/^\d/.test(p))
    return name ? `claude-${name}` : null
  }
  if (parts[0] === 'gpt') {
    const major = (parts[1] ?? '').split('.')[0]
    if (!/^\d+$/.test(major)) return null
    const suffix = parts.slice(2).filter((p) => p.length > 0 && !/^\d/.test(p))
    return ['gpt', major, ...suffix].join('-')
  }
  const stripped = normalized.replace(/(?:-\d+(?:\.\d+)*)+$/, '')
  return stripped || null
}

/** Version tuple for "newest wins": "gpt-5.6-sol" -> [5,6], "claude-opus-4-8" -> [4,8]. */
function versionOf(normalized: string): number[] {
  const groups = normalized.match(/\d+(?:\.\d+)*/g) ?? []
  return groups.join('.').split('.').filter((s) => s.length > 0).map(Number)
}

function newerVersion(a: number[], b: number[]): boolean {
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x > y
  }
  return false
}

/**
 * Newest priced model of the same family, or null. Never used unless opted in. A row priced by prompt length is not
 * borrowed: the borrowing model's replies are not filed by length, so none of its two rates would be known to apply.
 */
function familyMatch(key: string): string | null {
  const fam = familyOf(key)
  if (!fam) return null
  let best: string | null = null
  let bestVersion: number[] = []
  for (const candidate of Object.keys(PRICES)) {
    if (candidate === key || familyOf(candidate) !== fam || PRICES[candidate].some((r) => r.byPromptLength)) continue
    const v = versionOf(candidate)
    if (!best || newerVersion(v, bestVersion)) {
      best = candidate
      bestVersion = v
    }
  }
  return best
}

export interface PricingOptions {
  /** Per-model partial rates, keyed by model name (normalized on lookup). */
  overrides?: Record<string, Partial<ModelPrice>>
  /** Contract discount factor applied to token and web-search cost; 1 = list price. */
  multiplier?: number
  /** What to do with a model the table does not know. Default: nothing ('strict'). */
  unknownModel?: 'strict' | 'family'
}

export interface PriceLookup {
  price: ModelPrice
  confidence: 'exact' | 'family' | 'custom'
  /** The model whose list price was borrowed (unknownModel: 'family'). */
  family?: string
  /** The dated rule the list price came from; absent when only an override priced it. */
  rule?: PriceRule
  /** No rule covers `day`; the nearest known rule was applied. Display layers mark it. */
  approximate: boolean
}

/** Take the numeric fields an override actually states — NaN, negatives and Infinity are dropped, not clamped. */
function usable(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0
}

function findOverride(
  key: string,
  overrides?: Record<string, Partial<ModelPrice>>,
): Partial<ModelPrice> | null {
  if (!overrides) return null
  const direct = overrides[key]
  if (direct) return direct
  // Users write what they see in the transcript ("claude-opus-5[1m]", "Anthropic/GPT-5");
  // normalizing their keys too is cheaper than making them guess ours.
  for (const k of Object.keys(overrides)) {
    if (normalizeModel(k) === key) return overrides[k]
  }
  return null
}

function mergeOverride(base: ModelPrice, o: Partial<ModelPrice>): ModelPrice {
  const merged: ModelPrice = { ...base }
  if (usable(o.input)) merged.input = o.input
  if (usable(o.output)) merged.output = o.output
  if (usable(o.cacheRead)) merged.cacheRead = o.cacheRead
  if (usable(o.cacheWrite5m)) merged.cacheWrite5m = o.cacheWrite5m
  if (usable(o.cacheWrite1h)) merged.cacheWrite1h = o.cacheWrite1h
  if (o.fast && usable(o.fast.input) && usable(o.fast.output)) {
    merged.fast = { input: o.fast.input, output: o.fast.output }
  }
  if (base.fast && !merged.fast) merged.fast = { ...base.fast }
  // 2.0 §3 B3: no override states long-context rates (tokenPace.customPrices has no such field) — the list's stay.
  if (base.long) merged.long = { ...base.long }
  // Input and output stated: the user's rate for whatever was stored without its prompt length, as before the row existed.
  if (usable(o.input) && usable(o.output)) delete merged.byPromptLength
  return merged
}

/**
 * A model the table does not know, priced solely by the user's override: input and
 * output are mandatory (without both there is no price at all). The missing cache
 * rates follow the vendor's own rule — Anthropic's fixed multiples for claude-* names,
 * and for everything else OpenAI's shape: no additional cache-write charge (2.1.3: a write
 * costs the input rate, where the provider bills writes at all) and a cached read at
 * 0.1x input. Documented here because it is an assumption, not a published rate.
 */
function baseForOverride(key: string, o: Partial<ModelPrice>): ModelPrice | null {
  if (!usable(o.input) || !usable(o.output)) return null
  if (key.startsWith('claude-')) return anthropic(o.input, o.output, o.cacheRead ?? o.input * 0.1)
  return openai(o.input, usable(o.cacheRead) ? o.cacheRead : o.input * 0.1, o.output)
}

function listPriceOf(key: string, day: string, unknown: 'strict' | 'family'): PriceLookup | null {
  const rules = PRICES[key]
  if (rules) {
    const picked = ruleForDay(rules, day)
    if (!picked) return null
    return {
      price: toPrice(picked.rule),
      confidence: 'exact',
      rule: picked.rule,
      approximate: picked.approximate,
    }
  }
  if (unknown !== 'family') return null
  const relative = familyMatch(key)
  if (!relative) return null
  const picked = ruleForDay(PRICES[relative], day)
  if (!picked) return null
  return {
    price: toPrice(picked.rule),
    confidence: 'family',
    family: relative,
    rule: picked.rule,
    approximate: picked.approximate,
  }
}

/**
 * The rate for `model` on `day`. `day` selects the dated rule; overrides merge field-wise
 * over the list price and turn the answer 'custom'; an unknown model answers null unless
 * the family fallback is opted in, and then says so via `confidence` and `family`.
 *
 * 1.8 L-2: the answer is kept per options object, model and day, and handed out frozen. An options
 * object is read as it stands at its first lookup — a caller that changed its `overrides` in place
 * afterwards would read the old answers; none does: the extension builds a new one for every view-
 * model build, status-bar render and export (`pricingOf`, `makeContext`), and one build shares its one.
 */
export function priceOf(model: string, day: string, opts?: PricingOptions): PriceLookup | null {
  const key = normalizeModel(model)
  if (!key) return null
  if (!priceMemoOn) return lookUp(key, day, opts)
  let memo = plainMemo
  if (opts) {
    const own = lookupMemo.get(opts)
    if (own) memo = own
    else lookupMemo.set(opts, memo = lookupMemoOf())
  }
  const d = dayKey(day)
  let days = memo.byModel.get(key)
  if (days) {
    const hit = days.get(d)
    if (hit !== undefined) return hit
  }
  const found = frozen(lookUp(key, day, opts))
  if (memo.size >= PRICE_MEMO_MAX) {
    memo.byModel.clear()
    memo.size = 0
    days = undefined
  }
  if (!days) memo.byModel.set(key, days = new Map())
  days.set(d, found)
  memo.size++
  return found
}

/** A kept lookup is shared by every caller that asks again: none may change it. */
function frozen(l: PriceLookup | null): PriceLookup | null {
  if (!l) return l
  if (l.price.fast) Object.freeze(l.price.fast)
  if (l.price.long) Object.freeze(l.price.long)
  Object.freeze(l.price)
  return Object.freeze(l)
}

/**
 * The options of the list price under the family rule — no overrides, no multiplier: what
 * `costOfBucket` holds a custom price against. Its strict twin is a lookup without options.
 */
const FAMILY_LIST: PricingOptions = Object.freeze({ unknownModel: 'family' })

function lookUp(key: string, day: string, opts?: PricingOptions): PriceLookup | null {
  const list = listPriceOf(key, day, opts?.unknownModel ?? 'strict')
  const override = findOverride(key, opts?.overrides)
  if (!override) return list
  const base = list ? list.price : baseForOverride(key, override)
  if (!base) return list
  const lookup: PriceLookup = {
    price: mergeOverride(base, override),
    confidence: 'custom',
    approximate: list ? list.approximate : false,
  }
  if (list?.family) lookup.family = list.family
  if (list?.rule) lookup.rule = list.rule
  return lookup
}

/** True as soon as the shown cost is no longer the list price ("at your configured rates"). */
export function isCustomPricing(opts?: PricingOptions): boolean {
  if (!opts) return false
  if (effectiveMultiplier(opts) !== 1) return true
  return Object.keys(opts.overrides ?? {}).length > 0
}

function effectiveMultiplier(opts?: PricingOptions): number {
  const m = opts?.multiplier
  return typeof m === 'number' && Number.isFinite(m) && m > 0 ? m : 1
}

/**
 * Fast mode: the table states input and output only. Anthropic's cache rates are fixed
 * multiples of the input rate, so they are scaled by the same factor the fast input rate
 * carries (6x for Opus 4.6). Stated openly rather than applied silently — and it only ever
 * runs for a model that has published fast rates at all.
 *
 * `baseInput` is the input rate the fast rates were published against, not the one in
 * `p`: a user override may have replaced `p.input` while the cache and fast rates stayed
 * at list level, and dividing by the overridden rate would move the derived cache rates
 * in the opposite direction to the override.
 */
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

/**
 * 2.1.3 F1 (review R6-6): every tier this build prices. A bucket of another tier — one a later version files (a
 * downgrade) or a hand-edited snapshot holds — is not priced at the standard rates: `tierUnknown` answers 'no price',
 * so its tokens are unpriced and every view marks the total a lower bound. The record names each member of `Tier` once,
 * so a tier added to the type without a place here fails the build.
 */
const TIER_SET: Readonly<Record<Tier, true>> = Object.freeze({
  standard: true, fast: true, us: true, 'fast-us': true, long: true, short: true, 'short-us': true, 'long-us': true,
})
export const TIERS: readonly Tier[] = Object.freeze(Object.keys(TIER_SET) as Tier[])

/** 2.1.3 F1 (review R6-6): a tier this build prices (`TIERS`) — an own key of the record, never one of Object's. */
export function isKnownTier(tier: unknown): tier is Tier {
  return typeof tier === 'string' && Object.prototype.hasOwnProperty.call(TIER_SET, tier)
}

function isFast(b: Bucket): boolean {
  return b.tier === 'fast' || b.tier === 'fast-us'
}

function isLong(tier: Tier): boolean {
  return tier === 'long' || tier === 'long-us'
}

/** US-only inference, at any speed and any prompt length. */
function isUs(tier: Tier): boolean {
  return tier === 'us' || tier === 'fast-us' || tier === 'short-us' || tier === 'long-us'
}

/**
 * 2.0 §3 B3 rule 3: a long-context bucket at the long-context rates — input, cache read and output, and the cache writes
 * where the table states a rate for them (else the base ones stay: Google bills no write). Only called where `p.long`
 * exists.
 */
function longRates(p: ModelPrice): ModelPrice {
  if (!p.long) return p
  return {
    input: p.long.input,
    output: p.long.output,
    cacheRead: p.long.cacheRead,
    cacheWrite5m: p.long.cacheWrite5m ?? p.cacheWrite5m,
    cacheWrite1h: p.long.cacheWrite1h ?? p.cacheWrite1h,
    long: { ...p.long },
  }
}

/**
 * Why a tier-priced bucket has no price although its model has one: its tier's rates are not on file — a fast-mode
 * bucket without published fast rates, a long-context bucket without published long-context rates (2.0 §3 B3), a bucket
 * of a model priced by prompt length that was stored without it; null when the tier is priced.
 */
function tierUnknown(b: Bucket, price: ModelPrice): 'no price' | 'fast rate unknown' | 'long-context rate unknown' | null {
  // 2.1.3 F1 (review R6-6): a tier this build does not know has no rate on file at all.
  if (!isKnownTier(b.tier)) return 'no price'
  if (isFast(b) && !price.fast) return 'fast rate unknown'
  if (isLong(b.tier) && !price.long) return 'long-context rate unknown'
  if ((b.tier === 'standard' || b.tier === 'us') && price.byPromptLength) return 'no price'
  return null
}

/**
 * 2.0 §3 B3 rule 3: the prompt size above which `model` is priced at its long-context rates on `day` — the list rule
 * of that day (the nearest rule where none covers it, as every price is chosen), no overrides; null for a model the
 * table does not know or whose rule states no long-context rates. A reader files a response whose prompt exceeds it
 * under the tier 'long' (Gemini CLI's, `agg.ts` geminiMessage).
 */
export function longContextAbove(model: string, day: string): number | null {
  return priceOf(model, day)?.price.long?.above ?? null
}

/** The two tiers a reply that pays no fast rate is filed under by prompt length: up to the threshold, and above it. */
const BY_LENGTH = { standard: ['short', 'long'], us: ['short-us', 'long-us'] } as const

/**
 * The tier a Claude Code reply is filed under: `tier` (its speed and region) for every model but one priced by prompt
 * length, whose reply is short up to the threshold and long above it. `prompt` is all its input tokens, cache reads and
 * cache writes included. A fast-mode reply of such a model keeps its tier (no fast rate is on file). A tier already
 * filed by length is answered by its region again, so a reply whose figures grew can be asked once more; which bucket was
 * stored without a length is the caller's to know.
 */
export function claudeTier(tier: Tier, model: string, day: string, prompt: number): Tier {
  const pair = tier === 'standard' || tier === 'short' || tier === 'long' ? BY_LENGTH.standard
    : tier === 'us' || tier === 'short-us' || tier === 'long-us' ? BY_LENGTH.us : null
  if (pair === null) return tier
  const price = priceOf(model, day)?.price
  if (!price?.byPromptLength || !price.long) return tier
  return prompt > price.long.above ? pair[1] : pair[0]
}

/**
 * The tiers a bucket of `model` stored without its prompt length can come back as when its transcript is read again: none
 * for a model whose replies are not filed by length, whatever its provider.
 */
export function lengthTiersOf(tier: Tier, model: string, day: string): readonly Tier[] {
  return (tier === 'standard' || tier === 'us') && priceOf(model, day)?.price.byPromptLength ? BY_LENGTH[tier] : []
}

/**
 * 2.0 §3 A1: one formula for every provider, its terms decided by the provider's cache rule
 * (`cacheRuleOf`, the registry) — never by its id. Fresh input is the registry's: a provider that
 * counts cache reads inside `input` would otherwise pay for them twice. Cache writes are priced only
 * where the provider bills them, server tools (web search per 1,000 calls, web fetch not at all)
 * only where it reports a priced counter. The terms are added one by one in the order the two
 * branches before 2.0 added them, so every figure is the same number to the last bit.
 */
function costWith(b: Bucket, price: ModelPrice, multiplier: number, baseInput: number): number {
  const p = isFast(b) ? fastRates(price, baseInput) : isLong(b.tier) ? longRates(price) : price
  const geo = isUs(b.tier) ? US_INFERENCE_MULTIPLIER : 1
  const M = 1e6
  const rule = cacheRuleOf(b.source)
  let sum = freshInput(b) * p.input
  if (rule.billsCacheWrite) {
    sum += Math.max(0, b.cacheWrite - b.cacheWrite1h) * p.cacheWrite5m
    sum += b.cacheWrite1h * p.cacheWrite1h
  }
  sum += b.cacheRead * p.cacheRead
  sum += b.output * p.output
  const tokens = sum / M
  const tools = rule.billsServerTools ? (b.webSearch / 1000) * WEB_SEARCH_USD_PER_1K : 0
  return (tokens * geo + tools) * multiplier
}

export interface CostBreakdown {
  usd: number
  /** The same computation at multiplier 1 and without overrides — makes a discount visible. */
  listUsd: number
  unpriced: boolean
  reason?: 'no price' | 'fast rate unknown' | 'long-context rate unknown'
  confidence: 'exact' | 'family' | 'custom'
  /** Set when the rate was borrowed from another model. */
  family?: string
  /** Set when no dated rule covered the bucket's day. */
  approximate?: boolean
  /**
   * 1.11 C4: the `from` of the dated rule the lookup used — the borrowed model's under the family
   * rule, the list rule an override was merged over —; absent when an override alone priced the
   * model (no published rule behind it). The export's `priceFrom`.
   */
  ruleFrom?: string
}

/**
 * What one bucket would have cost through the API. Returns null when there is no price
 * at all — the caller records the model as unpriced instead of showing a wrong number.
 *
 * A fast-mode bucket whose model has no published fast rate is NOT null: it comes back
 * `unpriced` with reason 'fast rate unknown' and usd 0, so the caller can still attribute
 * its tokens (they are known, only their price is not). 2.0 §3 B3: so does a long-context
 * bucket whose model has no published long-context rate ('long-context rate unknown').
 */
export function costOfBucket(b: Bucket, opts?: PricingOptions): CostBreakdown | null {
  const lookup = priceOf(b.model, b.day, opts)
  if (!lookup) return null
  const unknownTier = tierUnknown(b, lookup.price)
  if (unknownTier !== null) {
    const out: CostBreakdown = {
      usd: 0,
      listUsd: 0,
      unpriced: true,
      reason: unknownTier,
      confidence: lookup.confidence,
    }
    if (lookup.family) out.family = lookup.family
    if (lookup.approximate) out.approximate = true
    if (lookup.rule) out.ruleFrom = lookup.rule.from
    return out
  }
  // The fast-mode cache rates are derived from the published input rate the fast rates
  // belong to; an override of `input` must not rescale them (see `fastRates`).
  const baseInput = lookup.rule ? lookup.rule.input : lookup.price.input
  const usd = costWith(b, lookup.price, effectiveMultiplier(opts), baseInput)
  // The list figure deliberately ignores overrides and the multiplier. Where a model has
  // no list price of its own (priced only by an override), list equals the custom figure —
  // claiming a discount against a price that was never published would be an invention.
  let listUsd = usd
  if (opts?.overrides) {
    // Without overrides only the rule for unknown models matters, and a lookup without options
    // is the strict one — so the two constant cases share their memos across the buckets.
    const listLookup = priceOf(b.model, b.day, opts.unknownModel === 'family' ? FAMILY_LIST : undefined)
    if (listLookup && tierUnknown(b, listLookup.price) === null) {
      const listBase = listLookup.rule ? listLookup.rule.input : listLookup.price.input
      listUsd = costWith(b, listLookup.price, 1, listBase)
    }
  } else {
    listUsd = costWith(b, lookup.price, 1, baseInput)
  }
  if (!Number.isFinite(usd) || !Number.isFinite(listUsd)) return null
  const out: CostBreakdown = { usd, listUsd, unpriced: false, confidence: lookup.confidence }
  if (lookup.family) out.family = lookup.family
  if (lookup.approximate) out.approximate = true
  if (lookup.rule) out.ruleFrom = lookup.rule.from
  return out
}

/**
 * 1.8 A4: the rates (USD per 1M tokens) the prompt-cache cost comparison multiplies by — the list rule
 * of `day`, the user's overrides merged, the contract multiplier applied, standard speed (the status
 * line's `fast_mode` is not read, and a transcript's request says nothing of the next one's speed) and
 * no US-inference surcharge. The same `priceOf` answer every cost of the page is computed from, so
 * `confidence` says whether the rates are the table's (`exact`), a borrowed model's (`family`) or the
 * user's (`custom`), and `approximate` whether no rule covers `day`. Null when `priceOf` answers null,
 * and for a rate that is not a finite number. `prompt`: the length of the prompt the rates are asked for — above the
 * threshold of a model priced by prompt length they are its long ones.
 */
export function cacheRatesOf(
  model: string, day: string, opts?: PricingOptions, prompt = 0,
): { input: number; write1h: number; read: number; confidence: 'exact' | 'family' | 'custom'; approximate: boolean } | null {
  const lookup = priceOf(model, day, opts)
  if (!lookup) return null
  const m = effectiveMultiplier(opts)
  const price = lookup.price.long && prompt > lookup.price.long.above ? longRates(lookup.price) : lookup.price
  const input = price.input * m
  const write1h = price.cacheWrite1h * m
  const read = price.cacheRead * m
  if (!Number.isFinite(input) || !Number.isFinite(write1h) || !Number.isFinite(read)) return null
  return { input, write1h, read, confidence: lookup.confidence, approximate: lookup.approximate }
}

/** Size and provenance of the table, for the data-quality section. */
export function priceTableSummary(): { models: number; asOf: string; sources: string[] } {
  return { models: Object.keys(PRICES).length, asOf: PRICES_AS_OF, sources: [...PRICE_SOURCES] }
}
