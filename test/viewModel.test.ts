// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { strict as assert } from 'node:assert'
import * as path from 'node:path'
import { test } from 'node:test'
import { Aggregator } from '../src/agg'
import { DEFAULT_FORECAST_CONFIG } from '../src/forecast'
import { dayOf, rangeFor } from '../src/time'
import { QUOTA_SOURCES, SOURCES, adapterFor, hasStatusLineSource } from '../src/adapters'
import { budgetRows } from '../src/budget'
import { StatsCtx, cacheEconomy, calendar, composition, planFactors, totalsFor } from '../src/stats'
import { AgentLaunch, AgentRec, MainRec, ProblemKind, QuotaSample, QuotaState, QuotaWindow, Source, TOOL_NAME_CAP, emptyBucket } from '../src/types'
import { paceVerdict, windowElapsed } from '../src/pace'
import { QuotaHistory, THIN_RECENT_DAYS, THIN_RECENT_SLOT_MS } from '../src/quotaHistory'
import { RESET_JITTER_MS } from '../src/resetRule'
import { EARLIER_KEY, MAX_AGENT_MORE, MAX_MORE_PAGES } from '../src/agentTree'
import {
  AGENT_SELECTED_IN, DASHBOARD_SECTION_KEYS, isAgentSelectedIn, MAX_AGENT_EXPANDED, MAX_AGENT_KEY_CHARS, problemActions, SOURCE_TITLE, SPARK_DAYS,
  SPARK_SLOTS, SPARK_SLOT_MS, WEBVIEW_COMMANDS, WindowVm, agentShareOf, agentTreeFor, applyMessage, buildViewModel, defaultUiState,
  forecastsFor, SparkVm, parseWebviewMessage, pricingOf, providerViewOf, resetLineOf, retroText, sparkOf, viewSources,
  PROJECT_FILTER_IGNORED, UiState, restoreProjectFilter, quotaSourceNote,
} from '../src/viewModel'
import { projectKeyOf, slugOf } from '../src/project'
import { setBundle } from '../src/i18n'
import {
  CLAUDE_FILE, FINGERPRINT, NOW, SHARE_AGENTS, TODAY, addCacheSession, addGeminiResponse, agentShareAgg, buildAgg, daysAgo, fillHistory, makeConfig,
  makeHistory, makeInput, state, timeConfig, win,
} from './fixtures/viewFixtures'
import { claudeLine, codexMeta, codexTokenCount, codexTurnContext, ctxFor } from './fixtures/helpers'
import type { PromptCacheReading } from '../src/quotaSources'
import { markdownDocument } from '../src/textViews'
import { watchCaches } from '../src/cacheWatch'
import { readTimeConfig } from '../src/config'
import { buildItems } from '../src/statusText'
import { toolAgg } from './helpers/toolAgg'
import { ROOT, rawManifest } from './helpers/nls'
import { readFileSync } from 'node:fs'
import { resetTimeMemos } from '../src/time'
import { GEMINI_CHECKED, OPUS_5_5_CHECKED, PRICES, PRICES_CHECKED_LATER, PRICES_RECHECKED, resetPriceMemos } from '../src/prices'
import type { PromptsRead } from '../src/prompts'
import type { PromptsVm, PromptTargetInput } from '../src/viewModel'

/** 1.10 P4: the target line's facts where a test is about something else — no terminal runs Claude Code or Codex. */
const NO_TARGET: PromptTargetInput = { state: 'none' }

const cfg = makeConfig()
const tcfg = timeConfig(cfg)

// ---------------------------------------------------------------------------
// buildViewModel
// ---------------------------------------------------------------------------

test('the view model is built from the aggregator, the history and the quota states', () => {
  const history = makeHistory()
  fillHistory(history)
  const vm = buildViewModel(makeInput({ history }))

  assert.equal(vm.now, NOW)
  assert.deepEqual(vm.sections, cfg.dashboard.sections)
  assert.equal(vm.range.preset, '30d')
  assert.equal(vm.range.to, TODAY)
  assert.ok(vm.range.previous)
  assert.equal(vm.range.presets.length, 10)

  // 2.0 P7 (pinned and changed: §3 B6 — a third card, Gemini CLI's, built from its capability: no quota, so no state).
  assert.equal(vm.quotas.length, 3)
  assert.deepEqual(vm.quotas.map((q) => [q.title, q.noQuota !== null]), [['Claude Code', false], ['Codex', false], ['Gemini CLI', true]])
  assert.equal(vm.quotas[0].title, 'Claude Code')
  assert.equal(vm.quotas[0].windows.length, 2)
  assert.equal(vm.quotas[0].problem, null)
  assert.equal(vm.quotas[0].usagePageUrl, 'https://claude.ai/settings/usage')

  // The two running windows, today, 7d, 30d, this week, this month, all time — fixed periods
  // only: the table sits above the filter bar and follows no chip, so there is no selected
  // range and no previous period in it.
  for (const t of vm.totals) assert.equal(t.rows.length, 8)
  // The windows the provider reported, held against the same bounds the quota card draws.
  assert.deepEqual(vm.totals[0].rows.slice(0, 2).map((r) => r.label),
    ['Current 5 h window', 'Current 7 d window'])
  assert.equal(vm.totals[0].rows[2].label, 'Today')
  // Six figures over the range plus the "today" tile that opens the row.
  assert.equal(vm.kpis.length, 7)
  assert.equal(vm.kpis[0].key, 'today')
  assert.ok(vm.digest.length >= 3 && vm.digest.length <= 5)
  assert.equal(vm.chart.days.length, 30)
  assert.equal(vm.heatmap.weeks.length, 53)
  assert.equal(vm.hours.profile.length, 24)
  assert.ok(vm.footnotes.length >= 3)
  assert.equal(vm.firstRun, null)
  assert.equal(vm.preview, false)
})

test('a window carries its verdict, its clock and its accessibility text', () => {
  const vm = buildViewModel(makeInput())
  const w = vm.quotas[0].windows[0]
  assert.equal(w.percentText, '40%')
  assert.equal(w.elapsed, 60)
  assert.equal(w.verdict.text, '20 % of the window still spare')
  assert.equal(w.level, 'ok')
  assert.equal(w.display, 'normal')
  assert.equal(w.reset, '2h')
  assert.ok(w.resetAbsolute.length > 0)
  assert.deepEqual(w.aria, { now: 40, max: 100, text: '5 h: 40% used, 20 % of the window still spare' })
  // The "keeps it to the reset" rate is gone from every view, and with it from the model.
  assert.equal('sustainable' in w, false)
})

test('an unreadable quota names its cause and offers exactly one repair step', () => {
  const broken = state('claude', {
    ok: false, problem: 'no OAuth token found', problemKind: 'noToken', windows: [],
    nextAttemptAt: NOW + 12 * 60_000,
  })
  const vm = buildViewModel(makeInput({ quotas: [broken] }))
  const card = vm.quotas[0]
  assert.equal(card.problem, 'no OAuth token found')
  assert.equal(card.problemKind, 'noToken')
  assert.equal(card.problemAction?.command, 'tokenPace.showOutput')
  assert.ok(WEBVIEW_COMMANDS.includes(card.problemAction?.command as never))
  assert.equal(card.freshness.nextRefresh, '12m')
})

// 1.7 W1: our own fetch failed after the reading a card shows — one sentence on the card.
const FAILED_429 = { at: NOW - 20 * 60_000, problem: 'HTTP 429 — backing off before the next attempt', kind: 'retry' as const }

test('a card whose reading outlived a failed fetch of ours carries the sentence; no other card does (1.7 W1)', () => {
  const failed = state('claude', { fetchedAt: Math.round((NOW - 2 * 3_600_000) / 1000), lastFailure: FAILED_429, nextAttemptAt: NOW + 72 * 60_000 })
  const vm = buildViewModel(makeInput({ quotas: [failed, state('codex')] }))
  assert.equal(vm.quotas[0].lastFailure,
    'Last attempt at 11:40 failed: HTTP 429 — backing off before the next attempt · next attempt in 1h12m')
  assert.equal(vm.quotas[0].stale, true)
  assert.equal(vm.quotas[0].problem, null)
  assert.equal(vm.quotas[0].freshness.nextRefresh, '1h12m')
  assert.equal(vm.quotas[1].lastFailure, null)
  // The same world without the failure: the card is the 1.6 card, the new field null.
  const plain = buildViewModel(makeInput())
  assert.equal(plain.quotas[0].lastFailure, null)
  // A card without a reading says the failure as its problem, never twice.
  const broken = state('claude', { ok: false, problem: 'HTTP 429 — backing off before the next attempt', problemKind: 'retry', windows: [], lastFailure: FAILED_429 })
  const card = buildViewModel(makeInput({ quotas: [broken] })).quotas[0]
  assert.equal(card.lastFailure, null)
  assert.equal(card.problem, 'HTTP 429 — backing off before the next attempt')
  // Held for focus: the sentence ends so.
  const held = state('claude', { lastFailure: FAILED_429, nextAttemptAt: NOW - 60_000, attemptHeld: 'focus' })
  assert.equal(buildViewModel(makeInput({ quotas: [held] })).quotas[0].lastFailure,
    'Last attempt at 11:40 failed: HTTP 429 — backing off before the next attempt · next attempt waiting for focus')
})

test('a permanent cause beside a reading gives no card a sentence; a transient one does (1.7 P4b, Review 1 #2)', () => {
  const at = { fetchedAt: Math.round((NOW - 2 * 3_600_000) / 1000), nextAttemptAt: NOW + 72 * 60_000 }
  const sentence = (kind: ProblemKind): string | null => buildViewModel(makeInput({ quotas: [
    state('claude', { ...at, lastFailure: { ...FAILED_429, kind } }), state('codex'),
  ] })).quotas[0].lastFailure
  for (const kind of ['retry', 'offline', 'unknown'] as const) {
    assert.equal(sentence(kind), 'Last attempt at 11:40 failed: HTTP 429 — backing off before the next attempt · next attempt in 1h12m', kind)
  }
  for (const kind of ['noToken', 'tokenExpired', 'unauthorized', 'forbidden', 'noBinary', 'empty', 'paused', 'noFile',
    'consentPending', 'modeCache', 'quotaOff', 'follower'] as const) {
    assert.equal(sentence(kind), null, kind)
  }
  // A kind no build knows — a state from anywhere else — is no transient one either.
  assert.equal(sentence('teapot' as ProblemKind), null)
  // The Codex case of Review 1: no binary beside its transcript reading — the card is the card without it.
  const plain = buildViewModel(makeInput({ quotas: [state('claude'), state('codex', { origin: 'transcript' })] }))
  const noBinary = buildViewModel(makeInput({ quotas: [state('claude'), state('codex', { origin: 'transcript',
    lastFailure: { at: NOW - 20 * 60_000, problem: 'codex executable not found', kind: 'noBinary' } })] }))
  assert.deepEqual(noBinary.quotas, plain.quotas)
  assert.equal(markdownDocument(noBinary).includes('Last attempt'), false)
})

test('the freshness block\'s next refresh is an attempt: a countdown, due, waiting for focus — never "reset due" (1.7 W2)', () => {
  const next = (over: Partial<QuotaState>): string | null =>
    buildViewModel(makeInput({ quotas: [state('claude', over)] })).quotas[0].freshness.nextRefresh
  assert.equal(next({ nextAttemptAt: NOW + 72 * 60_000 }), '1h12m')
  assert.equal(next({ nextAttemptAt: NOW - 1 }), 'due')
  assert.equal(next({ nextAttemptAt: NOW }), 'due')
  assert.equal(next({ nextAttemptAt: NOW - 1, attemptHeld: 'focus' }), 'waiting for focus')
  assert.equal(next({ nextAttemptAt: null }), null)
  assert.equal(next({ nextAttemptAt: NaN }), null)
  for (let m = -120; m <= 120; m += 7) assert.notEqual(next({ nextAttemptAt: NOW + m * 60_000 }), 'reset due', `${m} min`)
})

test('the freshness block reports five different clocks', () => {
  const history = makeHistory()
  fillHistory(history)
  const vm = buildViewModel(makeInput({ history }))
  const f = vm.quotas[0].freshness
  assert.equal(f.lastCheck, '5 min ago')
  assert.equal(f.lastData, 'just now')
  assert.equal(f.lastEvent, '2 h ago')
  assert.equal(f.snapshotAge, TODAY)
  // Codex has no samples of its own — that is a dash, not a borrowed timestamp.
  assert.equal(vm.quotas[1].freshness.lastData, null)
})

test('the data-quality section reports coverage, sources, drift and retention', () => {
  const history = makeHistory()
  fillHistory(history)
  const vm = buildViewModel(makeInput({ history }))
  const d = vm.dataQuality
  assert.deepEqual(d.roots, ['~/.claude', '~/.codex'])
  assert.equal(d.files, 2)
  assert.equal(d.oldestDay, '2026-07-20')
  assert.equal(d.newestDay, TODAY)
  assert.equal(d.buckets.hour > 0, true)
  assert.equal(d.snapshotBytes, 40960)
  assert.deepEqual(d.unpricedModels, ['claude-experimental-x'])
  assert.equal(d.quota[0].drift[0], 'spend.used.amount_minor')
  assert.equal(d.quota[0].candidates.length, 2)
  assert.equal(d.consent, 'network access granted')
  assert.equal(d.leader, 'leader')
  assert.deepEqual(d.retention, { hourDays: 45, days: 400, historyDays: 30 })
  assert.equal(d.history.samples, 9)
  assert.equal(d.attribution, 'none')
  assert.deepEqual(d.calibration, [])
})

test('the calibration factor appears only when it was switched on', () => {
  const history = makeHistory()
  fillHistory(history)
  const vm = buildViewModel(makeInput({
    history, cfg: makeConfig({ 'tokenPace.calibration.show': true }),
  }))
  assert.ok(vm.dataQuality.calibration.length > 0)
  for (const c of vm.dataQuality.calibration) {
    assert.ok(c.text === 'not enough data' || c.text.startsWith('~'))
  }
})

test('the calibration factor, its band and its basis are written in the page\'s own digits — Intl for the locale, never toFixed (1.9 P19, §7c item 8)', () => {
  const { setLocale } = require('../src/i18n') as typeof import('../src/i18n')
  const history = makeHistory()
  fillHistory(history)
  const texts = (tag: string | undefined): string[] => {
    try {
      setLocale(tag)
      resetTimeMemos()
      return buildViewModel(makeInput({ history, cfg: makeConfig({ 'tokenPace.calibration.show': true }) })).dataQuality.calibration.map((c) => c.text)
    } finally {
      setLocale(undefined)
      resetTimeMemos()
    }
  }
  const english = texts(undefined)
  const measured = english.filter((x) => x !== 'not enough data')
  assert.ok(measured.length > 0, `no window has a calibration to write: ${JSON.stringify(english)}`)
  // English keeps its digits: one decimal, a point.
  for (const x of measured) assert.match(x, /^~server counts \d+\.\d % of the window per 1M local tokens \(band \d+\.\d–\d+\.\d, \d+\.\d h of basis\)$/, x)
  for (const tag of ['de', 'fr', 'pl', 'ja', 'pt-BR', 'cs']) {
    const shown = texts(tag)
    assert.equal(shown.length, english.length, tag)
    english.forEach((en, i) => {
      // The English text with each of its four figures in the locale's own digits: Intl decides, not a list of marks.
      const want = en.replace(/\d+\.\d/g, (n) => Number(n).toLocaleString(tag, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false }))
      assert.equal(shown[i], want, `${tag}: ${shown[i]}`)
    })
    // A decimal comma where the language writes one — the '.' of toFixed is gone.
    if (tag !== 'ja') assert.ok(shown.filter((x) => x !== 'not enough data').every((x) => !/\d\.\d/.test(x) && /\d,\d/.test(x)), `${tag}: ${JSON.stringify(shown)}`)
  }
})

test('an empty install gets a first-run card instead of a wall of dashes', () => {
  const empty = buildViewModel(makeInput({ agg: new Aggregator(), quotas: [] }))
  assert.ok(empty.firstRun)
  assert.equal(empty.firstRun?.scanning, false)
  assert.match(String(empty.firstRun?.text), /No transcripts found/)

  const scanning = buildViewModel({ ...makeInput({ agg: new Aggregator(), quotas: [] }), scanning: true })
  assert.equal(scanning.firstRun?.scanning, true)
  assert.equal(scanning.firstRun?.text, 'Reading history…')
})

test('the totals table gets the windows of its own provider, and nobody else\u2019s', () => {
  // Claude reports both windows, Codex reports none: the first table holds its rows against
  // the reported bounds, the second falls back to a trailing span and says so in its label.
  const vm = buildViewModel(makeInput({
    quotas: [state('claude'), state('codex', { ok: false, problem: 'no token', windows: [] })],
  }))
  const claude = vm.totals.find((t) => t.source === 'claude')
  const codex = vm.totals.find((t) => t.source === 'codex')
  assert.deepEqual(claude?.rows.slice(0, 2).map((r) => r.label),
    ['Current 5 h window', 'Current 7 d window'])
  assert.deepEqual(codex?.rows.slice(0, 2).map((r) => r.label), ['Last 5 h', 'Last 7 d'])
  // The window row's span is the window's own, not the range's.
  assert.equal(claude?.rows[0].spanText, '09:00 \u2192 now')
})

test('projects and sessions stay empty until attribution is switched on', () => {
  const off = buildViewModel(makeInput())
  assert.equal(off.projects.enabled, false)
  assert.deepEqual(off.projects.rows, [])
  assert.deepEqual(off.sessions.rows, [])

  const on = buildViewModel(makeInput({
    cfg: makeConfig({ 'tokenPace.attribution': 'project' }),
    agg: buildAgg('project'),
  }))
  assert.equal(on.projects.enabled, true)
  assert.ok(on.projects.rows.length >= 1)
  assert.ok(on.sessions.rows.length >= 1)
})

test('the price date is stated once, in the footnote that needs it', () => {
  const vm = buildViewModel(makeInput())
  const dated = vm.footnotes.filter((f) => f.includes('Prices as of'))
  assert.equal(dated.length, 1)
  assert.ok(dated[0].startsWith('API cost is hypothetical'))
  // 1.8 P11 (pinned and changed: the sentence ended on the table's day): a row read after the table's
  // check — Claude Opus 5.5 — is named with its own day beside it, and the view model carries the words.
  // 2.0 P7 (pinned and changed: the lead's fold — the eleven Gemini rows of one day are one item, see below).
  // 2.1.3 F1 (review round 3, pinned and changed: the five Codex rows read again on PRICES_RECHECKED, folded).
  // 2.1.3 F1 (review R5-8, pinned and changed: the four Gemini 4 rows read on PRICES_RECHECKED, folded before the eleven).
  // 2.1.3 F1 (review R5-1, pinned and changed: the three Claude rows read on PRICES_RECHECKED lead, named one by one).
  assert.equal(vm.pricing.later, `claude-fable-5-2 (${PRICES_RECHECKED}), claude-mythos-5-2 (${PRICES_RECHECKED}), claude-sonnet-5-5 (${PRICES_RECHECKED}), claude-opus-5-5 (${OPUS_5_5_CHECKED}), 12 Codex models (${PRICES_RECHECKED}), 4 Gemini models (${PRICES_RECHECKED}), 11 Gemini models (${GEMINI_CHECKED})`)
  assert.equal(PRICES_CHECKED_LATER.length, 31)
  // Under the Codex view no Claude row is named (1.7 F1): the sentence names the Codex rows alone (2.1.3, pinned and
  // changed: it ended on the table's day while no Codex row was read later).
  const codex = buildViewModel(makeInput({ ui: { providers: ['codex'] } }))
  assert.equal(codex.pricing.later, `12 Codex models (${PRICES_RECHECKED})`)
  assert.ok(codex.footnotes.some((f) => f.endsWith(`Prices as of ${codex.pricing.asOf}; checked later: 12 Codex models (${PRICES_RECHECKED}).`)), codex.footnotes.join('\n'))
  // 1.11 P9 (pinned and changed — P5's spec error 1: the day was a literal): the row's own check day from the constant.
  // 2.0 P6 (pinned and changed: Claude Opus 5.5 alone → beside it the eleven Gemini rows, read on GEMINI_CHECKED —
  // 2.0 §3 B3 rule 5; under All every provider's rows, under the Gemini CLI view Gemini's alone).
  // 2.0 P7 (pinned and changed: the fold — more than three rows of one provider on one day are named by their count).
  // 2.1.3 F1 (review R5-8, pinned and changed: the eleven of GEMINI_CHECKED; the four Gemini 4 rows of PRICES_RECHECKED
  // fold beside them, first, as the table lists them).
  const gemini = Object.keys(PRICES).filter((m) => m.startsWith('gemini-') && (PRICES[m][0].checked ?? PRICES[m][0].from) === GEMINI_CHECKED)
  assert.equal(gemini.length, 11)
  assert.ok(dated[0].endsWith(`Prices as of ${vm.pricing.asOf}; checked later: ${vm.pricing.later}.`), dated[0])
  assert.equal(buildViewModel(makeInput({ ui: { providers: ['gemini'] } })).pricing.later, `4 Gemini models (${PRICES_RECHECKED}), 11 Gemini models (${GEMINI_CHECKED})`)
  // 2.1.3 F1 (review R5-1, pinned and changed: the three Claude rows read on PRICES_RECHECKED, named one by one).
  assert.equal(buildViewModel(makeInput({ ui: { providers: ['claude'] } })).pricing.later,
    `claude-fable-5-2 (${PRICES_RECHECKED}), claude-mythos-5-2 (${PRICES_RECHECKED}), claude-sonnet-5-5 (${PRICES_RECHECKED}), claude-opus-5-5 (${OPUS_5_5_CHECKED})`)
  // Configured rates are a separate statement and stay beside it.
  const custom = buildViewModel(makeInput({
    cfg: makeConfig({ 'tokenPace.customPrices': { 'claude-opus-4-6': { input: 1, output: 2 } } }),
  }))
  assert.equal(custom.pricing.custom, true)
  assert.equal(custom.footnotes.filter((f) => f.includes('Prices as of')).length, 1)
  assert.equal(custom.footnotes.filter((f) => f.includes('configured rates')).length, 1)
})

test('1.11 C2: a footnote names the price sources right after the price sentence — every host under All, the provider\'s own under a provider view, none with the costs off; host names as text, in every view that prints the footnotes; in German too', () => {
  const { PRICE_SOURCE_PAGES } = require('../src/prices') as typeof import('../src/prices')
  const { quickPickItems } = require('../src/textViews') as typeof import('../src/textViews')
  const { toMarkdownSummary } = require('../src/exporter') as typeof import('../src/exporter')
  const all = buildViewModel(makeInput())
  // Under All every page of the registry's providers, in the registry's order, as PRICE_SOURCE_PAGES names them.
  // 2.0 P6 (pinned and changed: three hosts → four — Google's ai.google.dev, 2.0 §3 B3 rule 5; every literal below).
  assert.equal(all.pricing.sources, 'docs.claude.com, platform.claude.com, developers.openai.com, ai.google.dev')
  assert.equal(all.pricing.sources, SOURCES.flatMap((s) => PRICE_SOURCE_PAGES[s]).join(', '))
  const at = all.footnotes.findIndex((f) => f.startsWith('API cost is hypothetical'))
  assert.ok(at >= 0, all.footnotes.join('\n'))
  assert.equal(all.footnotes[at + 1], 'Price sources: docs.claude.com, platform.claude.com, developers.openai.com, ai.google.dev.')
  assert.equal(all.footnotes.filter((f) => f.startsWith('Price sources: ')).length, 1)
  // A host name, never a URL: nothing a view could turn into a link to a path.
  assert.equal(all.footnotes.some((f) => f.includes('://')), false)
  // A provider view names its own pages only.
  const codex = buildViewModel(makeInput({ ui: { providers: ['codex'] } }))
  assert.equal(codex.pricing.sources, 'developers.openai.com')
  assert.ok(codex.footnotes.includes('Price sources: developers.openai.com.'), codex.footnotes.join('\n'))
  const claude = buildViewModel(makeInput({ ui: { providers: ['claude'] } }))
  assert.ok(claude.footnotes.includes('Price sources: docs.claude.com, platform.claude.com.'), claude.footnotes.join('\n'))
  const gem = buildViewModel(makeInput({ ui: { providers: ['gemini'] } }))
  assert.ok(gem.footnotes.includes('Price sources: ai.google.dev.'), gem.footnotes.join('\n'))
  // Custom rates change nothing of it: the sources stay, the rates sentence follows.
  const custom = buildViewModel(makeInput({ cfg: makeConfig({ 'tokenPace.pricing.multiplier': 0.9 }) }))
  const ci = custom.footnotes.indexOf('Price sources: docs.claude.com, platform.claude.com, developers.openai.com, ai.google.dev.')
  assert.ok(ci > 0 && custom.footnotes[ci + 1] === 'Costs use your configured rates, not the published list prices.', custom.footnotes.join('\n'))
  // With the costs off no price is shown, so none is sourced.
  const off = buildViewModel(makeInput({ cfg: makeConfig({ 'tokenPace.showCost': false }) }))
  assert.equal(off.footnotes.some((f) => f.includes('Price sources')), false, off.footnotes.join('\n'))
  // Every view that prints the footnotes prints it: the markdown document, the Quick Pick, Copy Usage Summary.
  const line = 'Price sources: docs.claude.com, platform.claude.com, developers.openai.com, ai.google.dev.'
  assert.ok(markdownDocument(all).includes(line))
  assert.ok(quickPickItems(all).some((i) => i.label === line || i.description === line || i.detail === line), 'the Quick Pick')
  assert.ok(toMarkdownSummary(all).includes(line), 'Copy Usage Summary')
  // German: the words translated, the host names as they are.
  const { setBundle } = require('../src/i18n') as typeof import('../src/i18n')
  const bundle = JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(bundle)
    const de = buildViewModel(makeInput())
    assert.ok(de.footnotes.includes('Preisquellen: docs.claude.com, platform.claude.com, developers.openai.com, ai.google.dev.'), de.footnotes.join('\n'))
  } finally {
    setBundle(undefined)
  }
})

// 1.7 F1 (pinned and changed): 1.6's provider chips stopped at the Tokens section, which showed every
// provider whatever they said. The provider switch stands above the whole page, so it reaches the
// Tokens section too; the model chips still do not.
test('the model filter and the provider switch reach every filtered section; the switch reaches the Tokens section and the model filter does not (1.7 F1)', () => {
  const only = buildViewModel(makeInput({ ui: { providers: ['codex'], models: ['gpt-5.3-codex'] } }))
  assert.deepEqual(only.models.rows.map((r) => r.model), ['gpt-5.3-codex'])
  assert.equal(only.chart.series.length, 1)
  // The Tokens section is fixed periods of every model of the provider the switch shows — a table
  // up there that quietly narrowed to a model chip would be read as the provider's whole.
  const whole = buildViewModel(makeInput())
  const codex = buildViewModel(makeInput({ ui: { providers: ['codex'] } }))
  assert.equal(only.totals.length, 1)
  assert.deepEqual(only.totals.map((t) => t.source), ['codex'])
  // The model chip does not reach it: the same tables as the switch alone gives.
  assert.deepEqual(only.totals, codex.totals)
  assert.deepEqual(only.composition, codex.composition)
  assert.deepEqual(only.cacheEconomy, codex.cacheEconomy)
  assert.deepEqual(only.calendar, codex.calendar)
  assert.deepEqual(only.planFactor, codex.planFactor)
  // And they are the Codex part of All's, figure for figure: the switch hides, it recomputes nothing.
  assert.deepEqual(only.totals, whole.totals.filter((t) => t.source === 'codex'))
  assert.deepEqual(only.composition, whole.composition.filter((c) => c.source === 'codex'))
  assert.deepEqual(only.cacheEconomy, whole.cacheEconomy.filter((c) => c.source === 'codex'))
  assert.equal(only.cacheEconomy.length, 1)
  // The calendar periods are one sum over the view's providers: Codex's alone is less than both.
  assert.notDeepEqual(only.calendar, whole.calendar)
})

test('the chart is stacked by provider and model and carries the configured style', () => {
  const vm = buildViewModel(makeInput())
  assert.equal(vm.chart.modelStyle, 'pattern')
  assert.ok(vm.chart.series.length > 1)
  assert.equal(vm.chart.series.every((s) => s.key === `${s.source}:${s.label}`), true)
  // No stacking by provider to switch any more: neither the chart nor the UI state carries one.
  // (1.6 O2's split by main session and subagent is `split` / `chartSplit`, by model by default.)
  assert.equal('stack' in vm.chart, false)
  assert.equal('chartStack' in vm.ui, false)
  assert.deepEqual([vm.chart.split, vm.ui.chartSplit], ['model', 'model'])
  const shaded = buildViewModel(makeInput({ cfg: makeConfig({ 'tokenPace.chart.modelStyle': 'shade' }) }))
  assert.equal(shaded.chart.modelStyle, 'shade')
})

test('the drill-down opens one day and nothing else', () => {
  const vm = buildViewModel(makeInput({ ui: { drillDay: TODAY } }))
  assert.equal(vm.drill?.day, TODAY)
  assert.ok((vm.drill?.models.length ?? 0) >= 2)
  assert.equal(buildViewModel(makeInput()).drill, null)
})

// ---------------------------------------------------------------------------
// forecasts and sparklines
// ---------------------------------------------------------------------------

test('forecastsFor keys every window of every source', () => {
  const history = makeHistory()
  fillHistory(history)
  const map = forecastsFor(
    [state('claude'), state('codex')], history, { claude: FINGERPRINT, codex: FINGERPRINT, gemini: '' },
    DEFAULT_FORECAST_CONFIG, NOW, cfg.pace, tcfg,
  )
  assert.deepEqual([...map.keys()].sort(), [
    'claude:session:300', 'claude:weekly_all:10080', 'codex:session:300', 'codex:weekly_all:10080',
  ])
  // Nine readings rising three points every quarter hour: a real slope, and the window
  // resets before it could run empty.
  assert.equal(map.get('claude:session:300')?.state, 'resetsFirst')
  assert.equal(map.get('claude:weekly_all:10080')?.state, 'none')
})

test('a broken quota state contributes no forecast at all', () => {
  const history = makeHistory()
  fillHistory(history)
  const map = forecastsFor(
    [state('claude', { ok: false, problem: 'offline', windows: [] })], history,
    { claude: FINGERPRINT, codex: FINGERPRINT, gemini: '' }, DEFAULT_FORECAST_CONFIG, NOW, cfg.pace,
  )
  assert.equal(map.size, 0)
})

const MIN = 60_000
const DAY = 24 * 3_600_000
const sample = (t: number, p: number, r: number | null = null): QuotaSample =>
  ({ s: 'claude', w: 'w', t, p, r, o: 'poll', f: FINGERPRINT })

test('the sparkline grid is seven days of quarter hours ending in the slot that holds now', () => {
  assert.equal(SPARK_SLOT_MS, 15 * MIN)
  assert.equal(SPARK_DAYS, 7)
  assert.equal(SPARK_SLOTS, 672)
  // The history thins to the same grid, so one stored sample is one slot.
  assert.equal(THIN_RECENT_SLOT_MS, SPARK_SLOT_MS)
  assert.equal(THIN_RECENT_DAYS, SPARK_DAYS)
  const vm = sparkOf([], NOW, 300, cfg.pace, tcfg)
  assert.equal(vm.slots, SPARK_SLOTS)
  assert.equal(vm.to - vm.from, SPARK_DAYS * DAY)
  assert.ok(vm.from <= NOW && NOW < vm.to, 'now lies inside the grid')
  assert.equal(vm.to, Math.floor(NOW / SPARK_SLOT_MS) * SPARK_SLOT_MS + SPARK_SLOT_MS, 'slots are aligned to the quarter hour')
  assert.ok(NOW - vm.from >= (SPARK_SLOTS - 1) * SPARK_SLOT_MS, 'at most one partial slot is missing from the seven days')
  assert.deepEqual(vm.points, [])
  // An unaligned now still ends in the slot that contains it.
  const odd = sparkOf([sample(NOW + 7 * MIN, 10)], NOW + 7 * MIN, 300, cfg.pace, tcfg)
  assert.equal(odd.points[0].i, SPARK_SLOTS - 1)
  assert.ok(odd.from <= NOW + 7 * MIN - (SPARK_SLOTS - 1) * SPARK_SLOT_MS)
})

test('samples land in the slot their time falls into; older than the grid they are dropped', () => {
  const { from } = sparkOf([], NOW, 300, cfg.pace, tcfg)
  const vm = sparkOf([
    sample(from - 1, 5),               // one millisecond before the grid: gone, not stretched
    sample(from, 10),                  // start of the grid (seven days less one slot before now)
    sample(NOW - 15 * MIN, 40),        // one slot before the slot of now
    sample(NOW, 42),                   // the slot of now is the last one
    sample(NOW - 3 * DAY, 30),
  ], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(vm.points.map((p) => [p.i, p.p]), [
    [0, 10], [SPARK_SLOTS - 1 - 3 * 96, 30], [SPARK_SLOTS - 2, 40], [SPARK_SLOTS - 1, 42],
  ])
  // Older than the whole window: nothing at all rather than a line from nowhere.
  assert.deepEqual(sparkOf([sample(NOW - 40 * DAY, 90)], NOW, 300, cfg.pace, tcfg).points, [])
  // Ascending, unique, inside the grid — the renderer relies on it.
  const ids = vm.points.map((p) => p.i)
  assert.deepEqual(ids, [...new Set(ids)].sort((a, b) => a - b))
  assert.ok(ids.every((i) => i >= 0 && i < SPARK_SLOTS))
})

test('the last reading of a slot wins', () => {
  const t0 = Math.floor(NOW / SPARK_SLOT_MS) * SPARK_SLOT_MS - SPARK_SLOT_MS
  const vm = sparkOf([sample(t0 + 9 * MIN, 30), sample(t0 + MIN, 10), sample(t0 + 5 * MIN, 20)], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(vm.points.map((p) => [p.i, p.p]), [[SPARK_SLOTS - 2, 30]])
})

test('every point carries the pace level the bar would have shown at that time', () => {
  const r = NOW + 2 * 3_600_000
  const t = NOW - 30 * MIN
  const vm = sparkOf([sample(t, 70, r), sample(NOW, 20, r)], NOW, 300, cfg.pace, tcfg)
  const expected = paceVerdict(70, windowElapsed(r, 300, t), cfg.pace)
  assert.equal(expected.level, 'warn', 'the fixture is ahead of pace, or the test proves nothing')
  assert.equal(vm.points[0].level, 'warn')
  assert.equal(vm.points[1].level, paceVerdict(20, windowElapsed(r, 300, NOW), cfg.pace).level)
  assert.equal(vm.points[1].level, 'ok')
  // No clock: no verdict — from the sample's side or from the window's.
  assert.equal(sparkOf([sample(t, 70, null)], NOW, 300, cfg.pace, tcfg).points[0].level, null)
  assert.equal(sparkOf([sample(t, 70, r)], NOW, null, cfg.pace, tcfg).points[0].level, null)
  // Except nothing used, which is on pace by any clock — an idle window reports no reset
  // time, and a neutral stroke along the floor would read as a reset that never happened.
  assert.equal(sparkOf([sample(t, 0, null)], NOW, 300, cfg.pace, tcfg).points[0].level, 'ok')
  assert.equal(sparkOf([sample(t, 0, r)], NOW, null, cfg.pace, tcfg).points[0].level, 'ok')
  // Exhausted is a fact, not a pace: 'error' with or without a clock, like the bar.
  assert.equal(sparkOf([sample(t, 100, r)], NOW, 300, cfg.pace, tcfg).points[0].level, 'error')
  assert.equal(sparkOf([sample(t, 99.5, null)], NOW, null, cfg.pace, tcfg).points[0].level, 'error')
})

test('a young window heavy with usage is judged by every view, not left measuring', () => {
  // Half a minute into a five-hour window with 60 % of it already spent: the clock has barely
  // run, but the reading is far too big to be an artefact of that. Bar colour, verdict
  // sentence, accessibility text and the sparkline all read the one verdict, so they turn
  // together — there is no second rule anywhere.
  const resetsAt = NOW + 5 * 3_600_000 - 30_000
  const vm = buildViewModel(makeInput({
    quotas: [state('claude', { windows: [win({ percent: 60, resetsAt, windowMinutes: 300 })] })],
  }))
  const w = vm.quotas[0].windows[0]
  assert.equal(w.verdict.measuring, false)
  assert.equal(w.level, 'warn')
  assert.equal(w.verdict.text, '60 % ahead of pace')
  assert.equal(w.aria.text, '5 h: 60% used, 60 % ahead of pace')
  assert.equal(sparkOf([sample(NOW, 60, resetsAt)], NOW, 300, cfg.pace, tcfg).points[0].level, 'warn')
  // A small bill in the same young window still gets the benefit of the doubt.
  const small = buildViewModel(makeInput({
    quotas: [state('claude', { windows: [win({ percent: 6, resetsAt, windowMinutes: 300 })] })],
  })).quotas[0].windows[0]
  assert.equal(small.verdict.measuring, true)
  assert.equal(small.level, 'ok')
  assert.equal(small.aria.text, '5 h: 6% used')
  assert.equal(sparkOf([sample(NOW, 6, resetsAt)], NOW, 300, cfg.pace, tcfg).points[0].level, 'ok')
})

test('a reading the window turned over before is flagged so its stroke can stay neutral', () => {
  const r1 = NOW + 3_600_000
  const r2 = NOW + 6 * 3_600_000
  const at = (slotsAgo: number) => NOW - slotsAgo * SPARK_SLOT_MS
  const flags = (vm: SparkVm) => vm.points.map((p) => p.reset)
  const vm = sparkOf([
    sample(at(3), 80, r1), sample(at(2), 90, r1), sample(at(1), 5, r2), sample(at(0), 12, r2),
  ], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(flags(vm), [undefined, undefined, true, undefined])
  // The first point of the whole line never carries it: there is no stroke leading into it.
  assert.equal(sparkOf([sample(at(1), 5, r2)], NOW, 300, cfg.pace, tcfg).points[0].reset, undefined)
  // The reset history's rule, plus a fall: a moved reset time the value ROSE across — a new
  // window already in use when it was first read — turned over, but there is no drop to
  // draw, so its stroke stays an ordinary one in the pace colour. A fall of five points
  // without a moved reset is a reset the provider did not announce.
  const rose = sparkOf([sample(at(1), 2, r1), sample(at(0), 22, r2)], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(flags(rose), [undefined, undefined])
  const fell = sparkOf([sample(at(1), 20, r1), sample(at(0), 4, r1)], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(flags(fell), [undefined, true])
  const dipped = sparkOf([sample(at(1), 20, r1), sample(at(0), 16, r1)], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(flags(dipped), [undefined, undefined], 'a four-point dip is a correction')
  // A missing reset time says nothing: appearing or vanishing is not a turn of the window.
  const appears = sparkOf([sample(at(1), 5, null), sample(at(0), 6, r2)], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(flags(appears), [undefined, undefined])
  const vanishes = sparkOf([sample(at(1), 5, r2), sample(at(0), 6, null)], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(flags(vanishes), [undefined, undefined])
  // Claude Code's usage cache writes the reset time with sub-second jitter: not a reset. The
  // whole line was neutral once because every reading looked like one.
  const jitter = sparkOf([
    sample(at(3), 20, r1), sample(at(2), 25, r1 - 114), sample(at(1), 30, r1 + 18), sample(at(0), 35, r1 + RESET_JITTER_MS),
  ], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(flags(jitter), [undefined, undefined, undefined, undefined])
  // An idle rolling window reports "now + window length": the reset time rides along with
  // the clock, and that is not a reset either.
  const riding = sparkOf([
    sample(at(2), 0, at(2) + 5 * 3_600_000), sample(at(1), 0, at(1) + 5 * 3_600_000 + 1000),
    sample(at(0), 0, at(0) + 5 * 3_600_000),
  ], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(flags(riding), [undefined, undefined, undefined])
  // A stretch without readings changes nothing: the flag is about the two readings either
  // side of it, and the renderer draws the stroke across whatever lies between them.
  const hole = sparkOf([sample(at(9), 20, r1), sample(at(2), 25, r1)], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(flags(hole), [undefined, undefined])
  const dark = sparkOf([sample(at(9), 20, r1), sample(at(2), 3, r2)], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(flags(dark), [undefined, true])
})

test('every point carries its time, its reset clock and a label with the day, the clock and the percentage', () => {
  const r = NOW + 2 * 3_600_000
  const t = NOW - 30 * MIN
  const [pt] = sparkOf([sample(t, 37.4, r)], NOW, 300, cfg.pace, tcfg).points
  assert.equal(pt.t, t)
  assert.equal(pt.r, r)
  // The fixture's clock: UTC, 24 hours; NOW is a Thursday noon. The percentage is rounded
  // to the whole percent every other view prints.
  assert.equal(pt.label, 'Thu 3 Sep · 11:30 · 37 %')
  // The label follows the configured hour cycle and zone exactly as the reset times do.
  assert.equal(sparkOf([sample(t, 37.4, r)], NOW, 300, cfg.pace, { ...tcfg, hourCycle: 'h12' }).points[0].label,
    'Thu 3 Sep · 11:30 AM · 37 %')
  assert.equal(sparkOf([sample(t, 37.4, r)], NOW, 300, cfg.pace, { ...tcfg, zone: 'Europe/Berlin' }).points[0].label,
    'Thu 3 Sep · 13:30 · 37 %')
  // A day boundary in the zone: 23:30 UTC is already Friday in Berlin.
  const late = NOW + 11.5 * 3_600_000
  assert.equal(sparkOf([sample(late, 5)], late, 300, cfg.pace, { ...tcfg, zone: 'Europe/Berlin' }).points[0].label,
    'Fri 4 Sep · 01:30 · 5 %')
  // No reset time stays null — never a 0, never a clock invented for the drop to stand at.
  assert.equal(sparkOf([sample(t, 1)], NOW, 300, cfg.pace, tcfg).points[0].r, null)
  assert.equal(sparkOf([sample(t, 1, NaN)], NOW, 300, cfg.pace, tcfg).points[0].r, null)
  // A flagged reading says so.
  const r2 = NOW + 6 * 3_600_000
  const flagged = sparkOf([sample(NOW - 15 * MIN, 80, r), sample(NOW, 5, r2)], NOW, 300, cfg.pace, tcfg).points
  assert.equal(flagged[1].reset, true)
  assert.equal(flagged[1].label, 'Thu 3 Sep · 12:00 · 5 % · reset')
  assert.equal(flagged[0].label, 'Thu 3 Sep · 11:45 · 80 %')
})

test('the line is described in words for the screen reader', () => {
  const r = NOW + 2 * 3_600_000
  assert.equal(sparkOf([], NOW, 300, cfg.pace, tcfg).aria, 'quota sparkline, 7 days, no readings')
  assert.equal(sparkOf([sample(NOW, 5, r)], NOW, 300, cfg.pace, tcfg).aria,
    'quota sparkline, 7 days, 1 reading, peak 5 %')
  assert.equal(sparkOf([sample(NOW - 30 * MIN, 70.4, r), sample(NOW, 20, r)], NOW, 300, cfg.pace, tcfg).aria,
    'quota sparkline, 7 days, 2 readings, peak 70 %')
})

test('a pinned Codex window that ends under five points is flagged where it dropped', () => {
  // Fixed at 4 % for its five hours; when it ended the value fell to 0 and the reset clock
  // rode along with the time again. resetMoved cannot see that, and the fall is under five
  // points — the passed reset with the fall after it is the mark (resetRule.resetPassed).
  const at = (slotsAgo: number) => NOW - slotsAgo * SPARK_SLOT_MS
  const pinned = sample(at(24), 4, at(24) + 5 * 3_600_000)
  const ended = sample(at(2), 0, at(2) + 5 * 3_600_000)
  const vm = sparkOf([pinned, ended], NOW, 300, cfg.pace, tcfg)
  assert.deepEqual(vm.points.map((p) => p.reset), [undefined, true])
  assert.equal(vm.points[1].label.endsWith(' · reset'), true)
  // The reset the drop stands at is carried on the point before it.
  assert.equal(vm.points[0].r, at(24) + 5 * 3_600_000)
})

test('the quota card carries the sparkline and its own gap count', () => {
  const history = makeHistory()
  fillHistory(history)
  const vm = buildViewModel(makeInput({ history }))
  const card = vm.quotas[0].windows.find((w) => w.id === 'session:300') as WindowVm
  assert.equal(card.spark.points.length, 9, 'nine readings a quarter hour apart: nine slots')
  assert.equal(card.spark.points[8].i, SPARK_SLOTS - 1)
  // Readings a quarter hour apart leave no hole between them.
  assert.equal(card.gaps, 0)
  // A window with no series at all has no reading to count a gap against.
  const bare = vm.quotas[0].windows.find((w) => w.id === 'weekly_all:10080') as WindowVm
  assert.equal(bare.gaps, 0)

  // One reading ten hours before the series is a stretch nobody measured, and the exporter's
  // footnote counts it off the card.
  const holed = makeHistory()
  holed.add(
    { source: 'claude', ok: true, origin: 'poll', fetchedAt: Math.round((NOW - 10 * 3_600_000) / 1000), planType: null, windows: [win({ percent: 5 })] },
    FINGERPRINT,
    NOW - 10 * 3_600_000,
  )
  fillHistory(holed)
  const gapped = buildViewModel(makeInput({ history: holed }))
  const w5 = gapped.quotas[0].windows.find((w) => w.id === 'session:300') as WindowVm
  assert.equal(w5.gaps, 1)
})

// ---------------------------------------------------------------------------
// message protocol
// ---------------------------------------------------------------------------

// 2.1.1 audit A5-4: the page's ready — no payload; whatever else it carries is dropped.
test('2.1.1 audit A5-4: parseWebviewMessage accepts the page\'s ready, with nothing of what else it carries', () => {
  assert.deepEqual(parseWebviewMessage({ type: 'ready' }), { type: 'ready' })
  assert.deepEqual(parseWebviewMessage({ type: 'ready', html: '<p>', sections: 9 }), { type: 'ready' })
})

// 1.10 P5 (pinned and changed: the acknowledgement was the count alone): it also names the sections the page drew
// (Review 1b F7) — known section keys, each once; anything else drops the message whole.
test('parseWebviewMessage accepts the rendered acknowledgement only with a sane count and the drawn sections\' keys', () => {
  assert.deepEqual(parseWebviewMessage({ type: 'rendered', sections: 3, drawn: [] }), { type: 'rendered', sections: 3, drawn: [] })
  assert.deepEqual(parseWebviewMessage({ type: 'rendered', sections: 2.9, drawn: ['quota', 'prompts'] }),
    { type: 'rendered', sections: 2, drawn: ['quota', 'prompts'] })
  for (const bad of ['3', -1, Number.NaN, Number.POSITIVE_INFINITY, undefined, null]) {
    assert.equal(parseWebviewMessage({ type: 'rendered', sections: bad, drawn: [] }), null, String(bad))
  }
  // No list, a list of something else, an unknown or a repeated key, a list longer than the keys there are.
  for (const drawn of [undefined, null, 'quota', {}, [1], ['quota', 'quota'], ['forecast'], ['__proto__'],
    Array.from({ length: DASHBOARD_SECTION_KEYS.length + 1 }, () => 'quota')]) {
    assert.equal(parseWebviewMessage({ type: 'rendered', sections: 1, drawn }), null, JSON.stringify(drawn))
  }
  // Built from its own fields: nothing else of the message comes along.
  assert.deepEqual(parseWebviewMessage({ type: 'rendered', sections: 1, drawn: ['quota'], extra: 'x' }), { type: 'rendered', sections: 1, drawn: ['quota'] })
})

test('parseWebviewMessage accepts exactly the documented shapes', () => {
  assert.deepEqual(parseWebviewMessage({ type: 'setRange', preset: '7d' }), { type: 'setRange', preset: '7d' })
  assert.deepEqual(parseWebviewMessage({ type: 'setRange', from: '2026-01-01', to: '2026-01-31' }),
    { type: 'setRange', from: '2026-01-01', to: '2026-01-31' })
  assert.deepEqual(parseWebviewMessage({ type: 'setSort', key: 'cost', dir: 'asc' }),
    { type: 'setSort', key: 'cost', dir: 'asc' })
  // 1.14 P5 (pinned and changed: a filter message without the project field reads projects [] — §0a.8, a page that
  // sends no project filter; with it, the keys as sent, each once).
  assert.deepEqual(parseWebviewMessage({ type: 'setFilter', providers: ['claude'], models: ['a'] }),
    { type: 'setFilter', providers: ['claude'], models: ['a'], projects: [] })
  assert.deepEqual(parseWebviewMessage({ type: 'setFilter', providers: ['claude'], models: [], projects: ['0123456789ab', '', '*', '0123456789ab'] }),
    { type: 'setFilter', providers: ['claude'], models: [], projects: ['0123456789ab', '', '*'] })
  assert.deepEqual(parseWebviewMessage({ type: 'setMetric', metric: 'cacheRead' }),
    { type: 'setMetric', metric: 'cacheRead' })
  assert.deepEqual(parseWebviewMessage({ type: 'setCompositionCache', mode: 'noCache' }),
    { type: 'setCompositionCache', mode: 'noCache' })
  assert.deepEqual(parseWebviewMessage({ type: 'setCompositionCache', mode: 'all' }),
    { type: 'setCompositionCache', mode: 'all' })
  assert.deepEqual(parseWebviewMessage({ type: 'setHeatmapMetric', metric: 'cost' }),
    { type: 'setHeatmapMetric', metric: 'cost' })
  assert.deepEqual(parseWebviewMessage({ type: 'setHourZone', zone: 'utc' }), { type: 'setHourZone', zone: 'utc' })
  assert.deepEqual(parseWebviewMessage({ type: 'drill', day: '2026-09-01' }), { type: 'drill', day: '2026-09-01' })
  assert.deepEqual(parseWebviewMessage({ type: 'drill', day: null }), { type: 'drill', day: null })
  assert.deepEqual(parseWebviewMessage({ type: 'refresh' }), { type: 'refresh' })
  assert.deepEqual(parseWebviewMessage({ type: 'command', id: 'tokenPace.rescan' }),
    { type: 'command', id: 'tokenPace.rescan' })
  assert.deepEqual(parseWebviewMessage({ type: 'openSectionSettings', key: 'quota' }),
    { type: 'openSectionSettings', key: 'quota' })
})

test('the section gear names a section, never a setting', () => {
  // The webview may ask for one of the sections it renders; which settings that section is
  // made of is decided in the extension, so a message can never point the settings editor at
  // something the page made up.
  for (const key of DASHBOARD_SECTION_KEYS) {
    assert.deepEqual(parseWebviewMessage({ type: 'openSectionSettings', key }),
      { type: 'openSectionSettings', key })
  }
  for (const raw of [{ type: 'openSectionSettings' },
    { type: 'openSectionSettings', key: 'tokenPace.debug' },
    { type: 'openSectionSettings', key: 'controls' },
    { type: 'openSectionSettings', key: 7 }]) {
    assert.equal(parseWebviewMessage(raw), null, JSON.stringify(raw))
  }
  // Opening the settings changes no view state, so the UI state comes back unchanged — by
  // identity, which is what tells the caller there is nothing to persist.
  const ui = defaultUiState(cfg)
  assert.equal(applyMessage(ui, { type: 'openSectionSettings', key: 'kpis' }), ui)
})

test('parseWebviewMessage drops everything else', () => {
  const bad: unknown[] = [
    null, undefined, 42, 'setRange', [], { }, { type: 'eval' }, { type: 'setRange' },
    { type: 'setRange', preset: 'lastCentury' },
    { type: 'setRange', from: '2026-13-01', to: '2026-13-02' },
    { type: 'setRange', from: '2026-02-01', to: '2026-01-01' },
    // Six years of days: beyond the documented five-year ceiling.
    { type: 'setRange', from: '2020-01-01', to: '2026-01-01' },
    { type: 'setSort', key: 'password', dir: 'desc' },
    { type: 'setSort', key: 'cost', dir: 'sideways' },
    { type: 'setFilter', providers: ['claude', 'evil'], models: [] },
    { type: 'setFilter', providers: [], models: Array.from({ length: 51 }, (_, i) => `m${i}`) },
    { type: 'setFilter', providers: [], models: ['x'.repeat(81)] },
    { type: 'setFilter', providers: [], models: [123] },
    { type: 'setMetric', metric: 'passwords' },
    { type: 'setHeatmapMetric', metric: 'requests' },
    // The stacking message of older pages (by provider / by model, gone since 1.2.2) is nothing —
    // 1.6's split by main session and subagent is a message of its own, `setChartSplit`.
    { type: 'setChartStack', stack: 'model' },
    { type: 'setChartStack', stack: 'provider' },
    { type: 'setChartStack' },
    { type: 'setCompositionCache', mode: 'none' },
    { type: 'setCompositionCache' },
    { type: 'setHourZone', zone: 'mars' },
    { type: 'drill', day: 'yesterday' },
    { type: 'command', id: 'workbench.action.terminal.new' },
    { type: 'command', id: 'tokenPace.disconnectStatusLine' },
    { type: 'toggleSection' },
    { type: 'toggleSection', key: 'passwords' },
    { type: 'toggleSection', key: 42 },
  ]
  for (const raw of bad) assert.equal(parseWebviewMessage(raw), null, JSON.stringify(raw) ?? 'undefined')
})

test('parseWebviewMessage keeps the command allow-list to thirteen harmless commands', () => {
  // Eleven, not nine: the empty quota state offers the two ways to get a reading, and both
  // of those commands ask before they act — connecting the status line goes through its own
  // write consent and writes its own backup. Twelve since 1.6 (D11): the details' Copy ID
  // copies the id the panel already shows and takes no argument the page could choose.
  // Thirteen since 1.10 (P3, §0a.2, pinned and changed): the Prompts section's restore button — it brings
  // back only the shipped prompts missing from the reader's list, writes nothing when none is, and takes no
  // argument.
  assert.equal(WEBVIEW_COMMANDS.length, 13)
  assert.equal(WEBVIEW_COMMANDS.includes('tokenPace.copyAgentId'), true)
  assert.equal(WEBVIEW_COMMANDS.includes('tokenPace.restoreDefaultPrompts'), true)
  for (const id of WEBVIEW_COMMANDS) {
    assert.deepEqual(parseWebviewMessage({ type: 'command', id }), { type: 'command', id })
    assert.match(id, /^tokenPace\./)
  }
  // Nothing that undoes a user's setting behind their back.
  assert.equal(WEBVIEW_COMMANDS.includes('tokenPace.disconnectStatusLine' as never), false)
})

test('every repair step a card offers is a command its own view can run', () => {
  for (const [kind, action] of Object.entries(problemActions())) {
    assert.ok(
      WEBVIEW_COMMANDS.includes(action.command as never),
      `${kind}: ${action.command} is offered as a button the webview cannot send`,
    )
  }
})

test('every problem kind names one repair step, and the follower is sent to the dashboard', () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(problemActions()).map(([k, a]) => [k, a.command])),
    {
      noToken: 'tokenPace.showOutput',
      tokenExpired: 'tokenPace.showOutput',
      consentPending: 'tokenPace.refreshQuota',
      modeCache: 'tokenPace.openSettings',
      retry: 'tokenPace.refreshQuota',
      offline: 'tokenPace.refreshQuota',
      forbidden: 'tokenPace.showOutput',
      unauthorized: 'tokenPace.showOutput',
      noBinary: 'tokenPace.openSettings',
      quotaOff: 'tokenPace.openSettings',
      noFile: 'tokenPace.rescan',
      empty: 'tokenPace.rescan',
      paused: 'tokenPace.refreshQuota',
      follower: 'tokenPace.showDashboard',
      unknown: 'tokenPace.showOutput',
    },
  )
  const labels = new Set(Object.values(problemActions()).map((a) => a.label))
  assert.deepEqual([...labels].sort(),
    ['Fetch quota now', 'Open dashboard', 'Open settings', 'Re-read history', 'Show log'])
})

test('applyMessage folds a message into the UI state and nothing more', () => {
  const ui = defaultUiState(cfg)
  assert.deepEqual(ui, {
    range: '30d',
    sort: { key: 'usage', dir: 'desc' },
    // 2.0 P5 (pinned and changed: every provider of the registry — Gemini CLI the third).
    providers: ['claude', 'codex', 'gemini'],
    models: [],
    // 1.14 P5 (pinned and changed: the view state gains the project filter, empty by default — §0a.8).
    projects: [],
    metric: 'usage',
    compositionCache: 'all',
    heatmapMetric: 'usage',
    hourZone: 'local',
    drillDay: null,
    collapsed: [],
    agentsExpanded: [],
    agentSelected: null,
    agentSelectedIn: 'tree',
    agentsMore: [],
    // 1.6 L3: the 7-day block starts closed.
    agentsWeekOpen: false,
    // 1.6 O2: the chart is split by model until the reader presses its "subagents" chip.
    chartSplit: 'model',
  })

  const drilled = applyMessage(ui, { type: 'drill', day: '2026-09-01' })
  assert.equal(drilled.drillDay, '2026-09-01')
  // A new range closes a drill that the range may no longer cover.
  assert.equal(applyMessage(drilled, { type: 'setRange', preset: 'today' }).drillDay, null)
  assert.deepEqual(applyMessage(ui, { type: 'setRange', from: '2026-01-01', to: '2026-01-02' }).range,
    { from: '2026-01-01', to: '2026-01-02' })
  assert.deepEqual(applyMessage(ui, { type: 'setSort', key: 'cost', dir: 'asc' }).sort,
    { key: 'cost', dir: 'asc' })
  assert.equal(applyMessage(ui, { type: 'setMetric', metric: 'output' }).metric, 'output')
  assert.equal(
    applyMessage(ui, { type: 'setCompositionCache', mode: 'noCache' }).compositionCache, 'noCache')
  assert.equal(applyMessage(ui, { type: 'setHeatmapMetric', metric: 'cost' }).heatmapMetric, 'cost')
  assert.equal(applyMessage(ui, { type: 'setHourZone', zone: 'utc' }).hourZone, 'utc')
  assert.deepEqual(applyMessage(ui, { type: 'setFilter', providers: ['codex'], models: ['m'], projects: [] }).providers, ['codex'])
  // Switching every provider off would leave a dashboard of dashes: the last one stays.
  assert.deepEqual(applyMessage(ui, { type: 'setFilter', providers: [], models: [], projects: [] }).providers,
    ['claude', 'codex', 'gemini'])
  // A refresh and a command change nothing, and say so by identity.
  assert.equal(applyMessage(ui, { type: 'refresh' }), ui)
  assert.equal(applyMessage(ui, { type: 'command', id: 'tokenPace.rescan' }), ui)
})

test('the chart\'s split is one of two words, stored in the UI state and drawn by the view model (1.6 O2)', () => {
  // The chip's message carries the split it asks for, and nothing but the two words passes.
  for (const split of ['model', 'agents'] as const) {
    assert.deepEqual(parseWebviewMessage({ type: 'setChartSplit', split }), { type: 'setChartSplit', split })
  }
  for (const raw of [{ type: 'setChartSplit' }, { type: 'setChartSplit', split: 'provider' }, { type: 'setChartSplit', split: 'Agents' },
    { type: 'setChartSplit', split: 1 }, { type: 'setChartSplit', split: null }, { type: 'setChartSplit', split: ['agents'] }]) {
    assert.equal(parseWebviewMessage(raw), null, JSON.stringify(raw))
  }
  const ui = defaultUiState(cfg)
  const split = applyMessage(ui, { type: 'setChartSplit', split: 'agents' })
  assert.equal(split.chartSplit, 'agents')
  assert.equal(ui.chartSplit, 'model', 'the input state was mutated')
  // Asking for the split already drawn changes nothing: the same object, nothing to store.
  assert.equal(applyMessage(split, { type: 'setChartSplit', split: 'agents' }), split)
  assert.equal(applyMessage(split, { type: 'setChartSplit', split: 'model' }).chartSplit, 'model')
  // Only the chart follows it: every other part of the view model is the one the models split builds.
  const byModel = buildViewModel(makeInput())
  const byAgents = buildViewModel(makeInput({ ui: { chartSplit: 'agents' } }))
  assert.equal(byModel.chart.split, 'model')
  assert.equal(byAgents.chart.split, 'agents')
  assert.ok(byAgents.chart.series.length > 0)
  assert.equal(byAgents.chart.series.every((s) => s.key === `${s.source}:main` || s.key === `${s.source}:sub`), true,
    JSON.stringify(byAgents.chart.series.map((s) => s.key)))
  assert.deepEqual(byAgents.chart.days, byModel.chart.days)
  for (let i = 0; i < byModel.chart.days.length; i++) {
    const col = (vm: typeof byModel): number => vm.chart.series.reduce((t, s) => t + s.values[i], 0)
    assert.equal(col(byAgents), col(byModel), byModel.chart.days[i])
  }
  const { chart: _a, ui: _b, ...restModel } = byModel
  const { chart: _c, ui: _d, ...restAgents } = byAgents
  assert.deepEqual(restAgents, restModel)
})

test('the agents section sits directly after quota, in the fold list and in the manifest default', () => {
  assert.equal(DASHBOARD_SECTION_KEYS[0], 'quota')
  assert.equal(DASHBOARD_SECTION_KEYS[1], 'agents')
  const manifest = rawManifest as {
    contributes: { configuration: Array<{ properties?: Record<string, { default?: unknown }> }> }
  }
  let sections: unknown
  for (const group of manifest.contributes.configuration) {
    const p = group.properties?.['tokenPace.dashboard.sections']
    if (p) sections = p.default
  }
  assert.ok(Array.isArray(sections), 'tokenPace.dashboard.sections has no default array')
  const order = sections as string[]
  assert.equal(order.indexOf('agents'), order.indexOf('quota') + 1, order.join(','))
  // The config's own default says the same as the manifest's; the tree starts with nothing open.
  assert.deepEqual(defaultUiState(cfg).agentsExpanded, [])
  assert.equal(cfg.dashboard.sections.indexOf('agents'), cfg.dashboard.sections.indexOf('quota') + 1)
})

test('an agent node toggle opens and closes it, and the selection sets and clears, by identity when nothing changes', () => {
  const ui = defaultUiState(cfg)
  // The tree starts collapsed: nothing is open until the reader opens it.
  assert.deepEqual(ui.agentsExpanded, [])
  const opened = applyMessage(ui, { type: 'agentToggle', key: 's:9d0eb37a' })
  assert.deepEqual(opened.agentsExpanded, ['s:9d0eb37a'])
  assert.deepEqual(ui.agentsExpanded, [], 'the input state was mutated')
  const both = applyMessage(opened, { type: 'agentToggle', key: 'w:9d0eb37a|wf_1' })
  assert.deepEqual(both.agentsExpanded, ['s:9d0eb37a', 'w:9d0eb37a|wf_1'])
  // The same toggle again closes it, and nothing else.
  assert.deepEqual(applyMessage(both, { type: 'agentToggle', key: 's:9d0eb37a' }).agentsExpanded,
    ['w:9d0eb37a|wf_1'])
  assert.deepEqual(applyMessage(applyMessage(opened, { type: 'agentToggle', key: 's:9d0eb37a' }),
    { type: 'agentToggle', key: 's:9d0eb37a' }).agentsExpanded, ['s:9d0eb37a'], 'toggling twice is back where it was')

  // A selection opens the details and nothing else: which nodes are open stays the reader's.
  const selected = applyMessage(ui, { type: 'agentSelect', key: 'l:toolu_01' })
  assert.equal(selected.agentSelected, 'l:toolu_01')
  assert.deepEqual(selected.agentsExpanded, [], 'a selection opened a node')
  assert.deepEqual(applyMessage(both, { type: 'agentSelect', key: 'a:a94f0001' }).agentsExpanded, both.agentsExpanded)
  assert.equal(applyMessage(selected, { type: 'agentSelect', key: 'l:toolu_01' }), selected)
  assert.equal(applyMessage(selected, { type: 'agentSelect', key: null }).agentSelected, null)
  assert.equal(applyMessage(ui, { type: 'agentSelect', key: null }), ui)
  // Over-long keys change nothing even when they reach applyMessage directly.
  const long = 'x'.repeat(MAX_AGENT_KEY_CHARS + 1)
  assert.equal(applyMessage(ui, { type: 'agentToggle', key: long }), ui)
  assert.equal(applyMessage(ui, { type: 'agentToggle', key: '' }), ui)
  assert.equal(applyMessage(ui, { type: 'agentSelect', key: long }), ui)

  // The parser: strings of 1..200 chars, or null for the selection; nothing else — and the
  // 1.5.0 message `agentFold` is no longer a message at all.
  assert.deepEqual(parseWebviewMessage({ type: 'agentToggle', key: 'w:9d0eb37a|wf_1' }),
    { type: 'agentToggle', key: 'w:9d0eb37a|wf_1' })
  assert.deepEqual(parseWebviewMessage({ type: 'agentToggle', key: 'x'.repeat(MAX_AGENT_KEY_CHARS) }),
    { type: 'agentToggle', key: 'x'.repeat(MAX_AGENT_KEY_CHARS) })
  assert.deepEqual(parseWebviewMessage({ type: 'agentSelect', key: null }), { type: 'agentSelect', key: null })
  assert.deepEqual(parseWebviewMessage({ type: 'agentSelect', key: 'x'.repeat(MAX_AGENT_KEY_CHARS) }),
    { type: 'agentSelect', key: 'x'.repeat(MAX_AGENT_KEY_CHARS) })
  for (const raw of [{ type: 'agentToggle' }, { type: 'agentToggle', key: null }, { type: 'agentToggle', key: '' },
    { type: 'agentToggle', key: long }, { type: 'agentToggle', key: 7 }, { type: 'agentToggle', key: ['s:1'] },
    { type: 'agentFold', key: 's:9d0eb37a' }, { type: 'agentFold' }, { type: 'agentSelect' },
    { type: 'agentSelect', key: long }, { type: 'agentSelect', key: ['a'] }]) {
    assert.equal(parseWebviewMessage(raw), null, JSON.stringify(raw))
  }
})

// 1.6 P10a (L3): pinned the two places of P3b — the tree's row and the running list's; the 7-day
// block's largest agents are a third, `week`, which the parser now passes and the reducer keeps.
test('a selection says which row it came from — the tree\'s, the running list\'s or the 7-day block\'s — and the details open under that one', () => {
  // 1.6 N2: `from` of the message becomes `ui.agentSelectedIn`; without one it is the tree.
  assert.deepEqual([...AGENT_SELECTED_IN], ['tree', 'now', 'week'])
  const ui = defaultUiState(cfg)
  assert.equal(ui.agentSelectedIn, 'tree')
  const fromNow = applyMessage(ui, { type: 'agentSelect', key: 'a:a94f0001', from: 'now' })
  assert.deepEqual([fromNow.agentSelected, fromNow.agentSelectedIn], ['a:a94f0001', 'now'])
  assert.equal(ui.agentSelectedIn, 'tree', 'the input state was mutated')
  // The same node from its other row moves the details there; from the same row again, nothing
  // changes, and says so by identity.
  const moved = applyMessage(fromNow, { type: 'agentSelect', key: 'a:a94f0001', from: 'tree' })
  assert.deepEqual([moved.agentSelected, moved.agentSelectedIn], ['a:a94f0001', 'tree'])
  assert.equal(applyMessage(fromNow, { type: 'agentSelect', key: 'a:a94f0001', from: 'now' }), fromNow)
  assert.equal(applyMessage(moved, { type: 'agentSelect', key: 'a:a94f0001' }), moved)
  // Without a place it is the tree's, from the list too; closing the details forgets the place.
  assert.equal(applyMessage(fromNow, { type: 'agentSelect', key: 'a:a94f0002' }).agentSelectedIn, 'tree')
  const closed = applyMessage(fromNow, { type: 'agentSelect', key: null })
  assert.deepEqual([closed.agentSelected, closed.agentSelectedIn], [null, 'tree'])
  assert.equal(applyMessage(ui, { type: 'agentSelect', key: null, from: 'now' }), ui)
  // A selection moves nothing else: the opened nodes stay the reader's.
  assert.deepEqual(fromNow.agentsExpanded, [])
  // The parser passes a place of the list unchanged and drops a message with any other whole.
  for (const m of [
    { type: 'agentSelect', key: 'a:a94f0001', from: 'tree' },
    { type: 'agentSelect', key: 'a:a94f0001', from: 'now' },
    { type: 'agentSelect', key: 'a:a94f0001', from: 'week' },
    { type: 'agentSelect', key: 'a:a94f0001' },
    { type: 'agentSelect', key: null },
  ]) assert.deepEqual(parseWebviewMessage(m), m)
  for (const from of ['Week', 'weeks', 'Now', '', null, 3, ['now'], { now: true }]) {
    assert.equal(parseWebviewMessage({ type: 'agentSelect', key: 'a:a94f0001', from }), null, JSON.stringify(from))
    assert.equal(parseWebviewMessage({ type: 'agentSelect', key: null, from }), null, JSON.stringify(from))
  }
  assert.equal(isAgentSelectedIn('now'), true)
  assert.equal(isAgentSelectedIn('week'), true)
  assert.equal(isAgentSelectedIn('Week'), false)
  // 1.6 L3: from a row of the 7-day block — the same node, moved there from the running list.
  const fromWeek = applyMessage(fromNow, { type: 'agentSelect', key: 'a:a94f0001', from: 'week' })
  assert.deepEqual([fromWeek.agentSelected, fromWeek.agentSelectedIn], ['a:a94f0001', 'week'])
  // The round trip: what the page posts, parsed, folded in, is the state the page is sent back.
  const round = applyMessage(ui, parseWebviewMessage({ type: 'agentSelect', key: 'l:toolu_01', from: 'now' })!)
  assert.deepEqual([round.agentSelected, round.agentSelectedIn], ['l:toolu_01', 'now'])
})

test('at most MAX_AGENT_EXPANDED nodes are kept open; at the cap an open forgets the oldest, and closing always works', () => {
  assert.equal(MAX_AGENT_EXPANDED, 200)
  let ui = defaultUiState(cfg)
  for (let i = 0; i < MAX_AGENT_EXPANDED; i++) ui = applyMessage(ui, { type: 'agentToggle', key: `a:${i}` })
  assert.equal(ui.agentsExpanded.length, MAX_AGENT_EXPANDED)
  // Nothing prunes the key of a node that has left the tree, so a full list is mostly such
  // keys after a while. The 201st open still opens: the key opened longest ago gives way, and
  // the list stays at the cap.
  const full = ui
  const more = applyMessage(full, { type: 'agentToggle', key: 'a:extra' })
  assert.notEqual(more, full, 'an open at the cap did nothing')
  assert.equal(more.agentsExpanded.length, MAX_AGENT_EXPANDED)
  assert.equal(more.agentsExpanded[MAX_AGENT_EXPANDED - 1], 'a:extra')
  assert.equal(more.agentsExpanded.includes('a:0'), false, 'the oldest key was kept')
  assert.deepEqual(more.agentsExpanded.slice(0, 2), ['a:1', 'a:2'])
  assert.deepEqual(full.agentsExpanded.slice(0, 1), ['a:0'], 'the input state was mutated')
  // Every further open takes the next oldest, however many there are.
  let many = more
  for (let i = 0; i < 3 * MAX_AGENT_EXPANDED; i++) many = applyMessage(many, { type: 'agentToggle', key: `s:new-${i}` })
  assert.equal(many.agentsExpanded.length, MAX_AGENT_EXPANDED)
  assert.equal(many.agentsExpanded[MAX_AGENT_EXPANDED - 1], `s:new-${3 * MAX_AGENT_EXPANDED - 1}`)
  assert.equal(new Set(many.agentsExpanded).size, MAX_AGENT_EXPANDED)
  // Closing one works at the cap, and makes room for one more without forgetting any.
  const closed = applyMessage(full, { type: 'agentToggle', key: 'a:7' })
  assert.equal(closed.agentsExpanded.length, MAX_AGENT_EXPANDED - 1)
  assert.equal(closed.agentsExpanded.includes('a:7'), false)
  const again = applyMessage(closed, { type: 'agentToggle', key: 'a:extra' })
  assert.equal(again.agentsExpanded.length, MAX_AGENT_EXPANDED)
  assert.equal(again.agentsExpanded[0], 'a:0', 'a key was forgotten below the cap')
  assert.equal(again.agentsExpanded[MAX_AGENT_EXPANDED - 1], 'a:extra')
  // An open node closes again, at the cap as anywhere.
  assert.equal(applyMessage(again, { type: 'agentToggle', key: 'a:extra' }).agentsExpanded.includes('a:extra'), false)
})

// ---------------------------------------------------------------------------
// The agent tree
// ---------------------------------------------------------------------------

/**
 * The fixture's aggregator with agent records laid over it, in the shapes the aggregator
 * hands out: the fixture's session `sess-alpha` with one running subagent and one launch whose
 * file was not seen yet. The session table underneath is the fixture's own, project `alpha`.
 */
function withAgents(attribution: 'none' | 'project' = 'project'): { agg: Aggregator; agentKey: string } {
  const agg = buildAgg(attribution)
  const dir = path.dirname(CLAUDE_FILE)
  const sessionFile = path.join(dir, 'sess-alpha.jsonl')
  const counts = {
    input: 300, cacheWrite: 200, cacheWrite1h: 0, cacheRead: 5000, output: 700, reasoning: 0,
    requests: 5, outputFinal: 5, toolCalls: 3,
  }
  const main: MainRec = {
    source: 'claude', sessionId: 'sess-alpha', firstTs: NOW - 3 * 3_600_000, lastTs: NOW - 45 * 60_000,
    models: ['claude-opus-4-6'], ...counts, ccVersion: null, permissionMode: null, compactions: 0, lastCompaction: null, lastRequest: null,
    lastUserAt: null,
  }
  const agent: AgentRec = {
    source: 'claude', agentId: 'a94f0001', sessionId: 'sess-alpha', sessionFile, workflowId: null,
    meta: { agentType: 'Explore', model: 'opus', spawnDepth: 1, toolUseId: 'toolu_01', parentAgentId: null }, metaTries: 1,
    spawnerFile: sessionFile, firstTs: NOW - 20 * 60_000, lastTs: NOW - 60_000, models: ['claude-opus-4-6'],
    ...counts, outcome: null, outcomeTs: null, outcomeStatus: null, rejected: null, lastTool: null, lastToolTs: null, effort: null, efforts: [], lastContext: null, toolErrors: 0, cacheMisses: {}, cacheMissedTokens: 0, ccVersion: null, permissionMode: null, compactions: 0, lastCompaction: null,
  }
  const pending: AgentLaunch = {
    toolUseId: 'toolu_02', file: sessionFile, ts: NOW - 2 * 60_000, agentId: null, typeHint: 'Plan',
    modelHint: null, background: true, outcome: 'launched', outcomeTs: null, outcomeStatus: null, totals: null,
  }
  agg.mains = () => [main]
  agg.agents = () => [agent]
  agg.launches = () => [pending]
  return { agg, agentKey: 'a:a94f0001' }
}

// 1.14 P5 (pinned and changed: the world reads folder names — the fixture's hashProjects false —, so its config says
// showProjectNames basename; under the default hash the tree names the project p:<key> — §3 A4 rule 12).
test('the view model carries the agent tree of the aggregator, with the selection, the attribution and its clock', () => {
  const { agg, agentKey } = withAgents()
  // The session opened: the page carries a node's children only while it is open (1.6 D3).
  const vm = buildViewModel(makeInput({
    agg, cfg: makeConfig({ 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': 'basename' }), ui: { agentSelected: agentKey, agentsExpanded: ['s:sess-alpha'] },
  }))
  const tree = vm.agents
  // The clock is the builder's input, never part of the tree (D12).
  assert.equal('updatedAt' in tree, false)
  assert.equal(tree.roots.length, 1)
  const root = tree.roots[0]
  // 1.6 N6: named by its first line in the configured zone, then its id.
  assert.equal(root.label, 'Session Thu 09:00 · sess-alp')
  // The project label comes from the attribution table — the same one the Sessions table reads.
  assert.equal(root.sub, 'alpha')
  // Quiet itself for 45 minutes, but its agent and its launch run: active, through them.
  assert.equal(root.state, 'active')
  // The newest first (1.6 N6): the launch came after the agent started.
  assert.deepEqual(root.children.map((c) => [c.kind, c.state]), [['pending', 'running'], ['agent', 'running']])
  assert.equal(tree.running, 2)
  // A closed session says what it holds: the agent and the launch below it.
  assert.equal(root.agentCount, 2)
  assert.deepEqual(root.children.map((c) => c.agentCount), [0, 0])
  assert.equal(tree.selected?.key, agentKey)
  assert.equal(tree.selected?.title, 'Explore · claude-opus-4-6 · a94f')
  assert.equal(tree.note, null)
  // The running list: both, the one that started first on top, each with where it sits — the
  // project too, while attribution names one — and a launch with nothing counted as a dash.
  assert.deepEqual(tree.runningNow.map((r) => [r.kind, r.key, r.label, r.context, r.usage, r.waiting]), [
    // 1.6 N6: the row's name has the model short; `fullLabel` keeps the whole id.
    ['agent', agentKey, 'Explore · opus-4-6 · a94f', 'Session sess-alp · alpha', '1.2K', false],
    ['pending', 'l:toolu_02', 'Plan · – · launched', 'Session sess-alp · alpha', '–', false],
  ])
  assert.deepEqual(tree.runningNow.map((r) => r.startTs), [NOW - 20 * 60_000, NOW - 2 * 60_000])
  assert.equal(tree.runningNow[0].fullLabel, 'Explore · claude-opus-4-6 · a94f')
  assert.equal(tree.runningMore, 0)

  // Attribution off: the same tree without a project name, in the running list as well.
  const off = buildViewModel(makeInput({ agg: withAgents('none').agg, ui: { agentSelected: agentKey } }))
  assert.equal(off.agents.roots[0].sub, null)
  assert.equal(off.agents.selected?.key, agentKey)
  assert.deepEqual(off.agents.runningNow.map((r) => r.context), ['Session sess-alp', 'Session sess-alp'])

  // Range-free and chip-free: the tree is the Claude sessions of the last days, whatever the
  // table below is filtered to.
  const filtered = buildViewModel(makeInput({
    agg, cfg: makeConfig({ 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': 'basename' }),
    ui: { agentSelected: agentKey, agentsExpanded: ['s:sess-alpha'], providers: ['codex'], models: ['gpt-5.3-codex'], range: '7d' },
  }))
  assert.deepEqual(filtered.agents, tree)

  // As the tree starts: the session closed, nothing below it in the payload, the same counts —
  // and the running agent's details, since the running list has a row for it.
  const closed = buildViewModel(makeInput({
    agg, cfg: makeConfig({ 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': 'basename' }), ui: { agentSelected: agentKey },
  })).agents
  assert.deepEqual([closed.roots[0].children, closed.roots[0].hasChildren, closed.roots[0].childrenTotal, closed.roots[0].agentCount],
    [[], true, 2, 2])
  assert.equal(closed.selected?.key, agentKey)
  assert.deepEqual(closed.runningNow, tree.runningNow)
  // The markdown's tree opens every node, whatever the page has open.
  const text = agentTreeFor(makeInput({ agg, cfg: makeConfig({ 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': 'basename' }), ui: {} }), 'text')
  assert.deepEqual(text.roots[0].children.map((c) => c.key), tree.roots[0].children.map((c) => c.key))
})

// 1.14 P5 (pinned and changed: showProjectNames basename in the config, as the test above — the context names alpha).
test('the 7-day block is built only while it is open, its costs only while costs are shown, and its message toggles it (1.6 L3)', () => {
  const { agg, agentKey } = withAgents()
  const shown = (over: Record<string, unknown>, ui: Record<string, unknown>) =>
    buildViewModel(makeInput({ agg, cfg: makeConfig({ 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': 'basename', ...over }), ui })).agents
  // Closed — the default — there is no block, and the page is not burdened with one.
  assert.equal(shown({}, {}).week, null)
  assert.equal(defaultUiState(cfg).agentsWeekOpen, false)
  // Open: the one agent with a counted request, one row, its largest agent — the session's is no
  // agent, the launch nobody read a line of counted nothing.
  const open = shown({}, { agentsWeekOpen: true }).week
  assert.ok(open)
  assert.deepEqual(open.rows.map((r) => [r.type, r.model, r.label, r.agents, r.usage, r.share, r.median]),
    [['Explore', 'claude-opus-4-6', 'Explore · opus-4-6', 1, '1.2K', '100 %', '1.2K']])
  assert.deepEqual(open.top.map((x) => [x.key, x.context, x.usage, x.share]), [[agentKey, 'Session sess-alp · alpha', '1.2K', '100 %']])
  assert.deepEqual([open.agents, open.total, open.other], [1, '1.2K', null])
  // Costs are shown by default: an API estimate, marked `~`, on the row, the agent and the total.
  assert.match(open.rows[0].cost ?? '', /^~\$\d/)
  assert.equal(open.top[0].cost, open.rows[0].cost)
  assert.equal(open.totalCost, open.rows[0].cost)
  // With costs off the block names no amount anywhere.
  const noCost = shown({ 'tokenPace.showCost': false }, { agentsWeekOpen: true }).week
  assert.ok(noCost)
  assert.deepEqual([noCost.rows[0].cost, noCost.top[0].cost, noCost.totalCost], [null, null, null])
  assert.equal(JSON.stringify(noCost).includes('$'), false, JSON.stringify(noCost))
  // The markdown's tree carries the block too, while it is open.
  const text = agentTreeFor(makeInput({ agg, cfg: makeConfig({ 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': 'basename' }), ui: { agentsWeekOpen: true } }), 'text')
  assert.deepEqual(text.week, open)
  // The disclosure's message carries nothing; it opens a closed block and closes an open one.
  assert.deepEqual(parseWebviewMessage({ type: 'agentsWeek' }), { type: 'agentsWeek' })
  assert.deepEqual(parseWebviewMessage({ type: 'agentsWeek', open: 'yes' }), { type: 'agentsWeek' })
  const ui = defaultUiState(cfg)
  const opened = applyMessage(ui, { type: 'agentsWeek' })
  assert.equal(opened.agentsWeekOpen, true)
  assert.equal(ui.agentsWeekOpen, false, 'the input state was mutated')
  assert.equal(applyMessage(opened, { type: 'agentsWeek' }).agentsWeekOpen, false)
  // A selection made from one of its rows stays what it is when the block closes.
  const picked = applyMessage(opened, { type: 'agentSelect', key: agentKey, from: 'week' })
  assert.deepEqual([picked.agentSelected, picked.agentSelectedIn], [agentKey, 'week'])
  const closed = applyMessage(picked, { type: 'agentsWeek' })
  assert.deepEqual([closed.agentsWeekOpen, closed.agentSelected, closed.agentSelectedIn], [false, agentKey, 'week'])
})

test('a "more" step raises an open node by one, up to MAX_MORE_PAGES; closing the node forgets it; the list keeps the newest', () => {
  const open = applyMessage(defaultUiState(cfg), { type: 'agentToggle', key: 'w:s|wf_1' })
  const once = applyMessage(open, { type: 'agentMore', key: 'w:s|wf_1' })
  assert.deepEqual(once.agentsMore, [{ key: 'w:s|wf_1', pages: 1 }])
  assert.deepEqual(open.agentsMore, [], 'the input state was mutated')
  let ui = once
  for (let i = 0; i < 20; i++) ui = applyMessage(ui, { type: 'agentMore', key: 'w:s|wf_1' })
  assert.deepEqual(ui.agentsMore, [{ key: 'w:s|wf_1', pages: MAX_MORE_PAGES }])
  // At the last step nothing changes, and says so by identity.
  assert.equal(applyMessage(ui, { type: 'agentMore', key: 'w:s|wf_1' }), ui)
  // A node that is not open has no "more" line: its step is no step.
  assert.equal(applyMessage(open, { type: 'agentMore', key: 's:other' }), open)
  assert.equal(applyMessage(open, { type: 'agentMore', key: '' }), open)
  assert.equal(applyMessage(open, { type: 'agentMore', key: 'x'.repeat(MAX_AGENT_KEY_CHARS + 1) }), open)
  // Closing the node forgets its steps: opened again, it shows its first fifty.
  const shut = applyMessage(ui, { type: 'agentToggle', key: 'w:s|wf_1' })
  assert.deepEqual([shut.agentsExpanded, shut.agentsMore], [[], []])
  const reopened = applyMessage(shut, { type: 'agentToggle', key: 'w:s|wf_1' })
  assert.deepEqual(reopened.agentsMore, [])
  // At most MAX_AGENT_MORE nodes keep their steps; one more forgets the one raised longest ago,
  // and a node raised again is the newest.
  assert.equal(MAX_AGENT_MORE, 200)
  let many = defaultUiState(cfg)
  for (let i = 0; i <= MAX_AGENT_MORE; i++) {
    many = applyMessage(many, { type: 'agentToggle', key: `w:s|wf_${i}` })
    many = applyMessage(many, { type: 'agentMore', key: `w:s|wf_${i}` })
  }
  assert.equal(many.agentsMore.length, MAX_AGENT_MORE)
  assert.equal(many.agentsMore.some((e) => e.key === 'w:s|wf_0'), false, 'the 201st kept the oldest')
  assert.equal(many.agentsMore[MAX_AGENT_MORE - 1].key, `w:s|wf_${MAX_AGENT_MORE}`)
  const raised = applyMessage(many, { type: 'agentMore', key: 'w:s|wf_1' })
  assert.deepEqual(raised.agentsMore[MAX_AGENT_MORE - 1], { key: 'w:s|wf_1', pages: 2 })
  assert.equal(raised.agentsMore.length, MAX_AGENT_MORE)
  // The parser: a key of 1..200 characters, nothing else.
  assert.deepEqual(parseWebviewMessage({ type: 'agentMore', key: 'w:s|wf_1' }), { type: 'agentMore', key: 'w:s|wf_1' })
  for (const raw of [{ type: 'agentMore' }, { type: 'agentMore', key: null }, { type: 'agentMore', key: '' },
    { type: 'agentMore', key: 'x'.repeat(MAX_AGENT_KEY_CHARS + 1) }, { type: 'agentMore', key: 3 }, { type: 'agentMore', key: ['k'] }]) {
    assert.equal(parseWebviewMessage(raw), null, JSON.stringify(raw))
  }
})

test('a session without agents is keyed by its id, never by the transcript path the aggregator holds a cursor for', () => {
  const agg = buildAgg()
  agg.mains = () => [{
    source: 'claude', sessionId: 's1', firstTs: NOW - 3_600_000, lastTs: NOW - 30 * 60_000, models: [],
    input: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, reasoning: 0, requests: 0,
    outputFinal: 0, toolCalls: 0, ccVersion: null, permissionMode: null, compactions: 0, lastCompaction: null, lastRequest: null,
    lastUserAt: null,
  }]
  // 1.7 F2 (pinned and changed): half an hour quiet, the session is an earlier one — inside the
  // group of earlier sessions, which the reader opens to see it.
  const vm = buildViewModel(makeInput({ agg, ui: { agentsExpanded: [EARLIER_KEY] } }))
  assert.deepEqual(vm.agents.roots.map((r) => r.key), [EARLIER_KEY])
  assert.equal(vm.agents.roots[0].children[0].key, 's:s1')
  assert.equal(vm.agents.roots[0].children[0].usage, '–')
})

// ---------------------------------------------------------------------------
// 1.6 N7: the subagent share of each quota window, and the records against the buckets
// ---------------------------------------------------------------------------

test('each Claude window says how much of what was counted over its own bounds came from subagents (1.6 N7)', () => {
  const vm = buildViewModel(makeInput({ agg: agentShareAgg() }))
  const [five, seven] = vm.quotas[0].windows
  // By hand (viewFixtures.agentShareAgg): 5 h = 1.5K main + 4.5K + 1K of agents; 7 d adds 4K of main.
  assert.equal(five.agentShare, 'Subagents 5.5K of 7K counted here (79 %)')
  assert.deepEqual(five.agentShareParts, { sub: '5.5K', total: '7K', share: '79 %' })
  assert.equal(seven.agentShare, 'Subagents 5.5K of 11K counted here (50 %)')
  // The bounds are the totals row's: its "Current … window" usage is the line's whole figure.
  const rows = vm.totals.find((t) => t.source === 'claude')?.rows ?? []
  assert.equal(rows[0].label, 'Current 5 h window')
  assert.equal(rows[0].usage, five.agentShareParts?.total)
  assert.equal(rows[1].usage, seven.agentShareParts?.total)
  // Codex: never — its card has tokens in the same hours, and still no line.
  const codex = vm.quotas.find((q) => q.source === 'codex')
  assert.ok(codex && codex.windows.length > 0)
  for (const w of codex.windows) {
    assert.equal(w.agentShare, null)
    assert.equal(w.agentShareParts, null)
  }
  // A share of tokens, never of the quota: no figure of the card is in the line, and the line is
  // in no sentence of the card.
  for (const w of vm.quotas[0].windows) {
    const said = [w.percentText, w.verdict.text, w.stateText, w.resetLine, w.aria.text, ...w.explain.lines.map(String)].join(' | ')
    assert.equal(said.includes('Subagents'), false, said)
    assert.equal(said.includes('counted here'), false, said)
  }
})

test('the subagent share leaves every figure of the quota card as it was (1.6 N7)', () => {
  // The same tokens in the same hours, once from two agents and once from the main session: the
  // provider's percentage, its verdict, its explanation and its forecast cannot move.
  const quotas = [state('claude'), state('codex')]
  const history = makeHistory()
  fillHistory(history)
  const withAgents = buildViewModel(makeInput({ agg: agentShareAgg(), quotas, history }))
  const noAgents = buildViewModel(makeInput({ agg: agentShareAgg({ asMain: true }), quotas, history }))
  const strip = (w: WindowVm): Record<string, unknown> => {
    const { agentShare, agentShareParts, ...rest } = w
    return rest
  }
  assert.deepEqual(withAgents.quotas.map((q) => q.windows.map(strip)), noAgents.quotas.map((q) => q.windows.map(strip)))
  // 1.6 P10c (pinned by P10b and changed, the lead's call on P10b Q1): the same tokens without an
  // agent anywhere — no agent record, no subagent bucket in the seven days — have no share line at
  // all, rather than "Subagents 0 of 7K counted here (0 %)" on every card.
  assert.equal(noAgents.quotas[0].windows[0].agentShare, null)
  assert.equal(noAgents.quotas[0].windows[0].agentShareParts, null)
  assert.notEqual(withAgents.quotas[0].windows[0].agentShare, noAgents.quotas[0].windows[0].agentShare)
})

test('the subagent share marks both figures ≈ once its window reaches below the hour roll-up (1.6 N7)', () => {
  const agg = agentShareAgg()
  // Two days of hour buckets: the 7 d window starts four days back, the 5 h window this morning.
  agg.rollup(NOW, 2, 400, tcfg)
  const [five, seven] = buildViewModel(makeInput({ agg })).quotas[0].windows
  assert.equal(five.agentShare, 'Subagents 5.5K of 7K counted here (79 %)')
  // The main line three days back is in a day bucket now: the rest is what the hours still hold.
  assert.equal(seven.agentShare, 'Subagents ≈5.5K of ≈9K counted here (61 %)')
  assert.deepEqual(seven.agentShareParts, { sub: '≈5.5K', total: '≈9K', share: '61 %' })
})

test('a ≈ on a subagent share or on the buckets alone still brings the legend that explains it (1.6 N7)', () => {
  const legend = '~ = estimate · ≈ = lower bound · measured = read from the provider · derived = computed from measured values.'
  // Eight days of hour buckets: no totals row reaches below the roll-up, nor do the last seven days
  // of the data-quality line — but a ten-day window nine days in does: its share is marked, and so
  // is the page.
  const agg = agentShareAgg()
  agg.rollup(NOW, 8, 400, tcfg)
  const quotas = [state('claude', { windows: [
    win(),
    win({ id: 'weekly_all:10080', kind: 'weekly', label: '7 d', percent: 62, resetsAt: NOW + 3 * 86_400_000, windowMinutes: 10080 }),
    win({ id: 'other:14400', kind: 'other', label: '10 d', percent: 30, resetsAt: NOW + 86_400_000, windowMinutes: 14400 }),
  ] })]
  const vm = buildViewModel(makeInput({ agg, quotas }))
  assert.equal(vm.totals.some((t) => t.rows.some((r) => r.approx)), false)
  assert.equal(vm.dataQuality.agents?.buckets.startsWith('≈'), false)
  assert.equal(vm.quotas[0].windows[1].agentShare?.includes('≈'), false)
  assert.ok(String(vm.quotas[0].windows[2].agentShare).includes('≈'), String(vm.quotas[0].windows[2].agentShare))
  assert.ok(vm.footnotes.includes(legend), vm.footnotes.join('\n'))
  // Without any ≈ the legend does not mention it.
  const plain = buildViewModel(makeInput({ agg: agentShareAgg(), quotas }))
  assert.equal(plain.footnotes.some((f) => f.includes('≈')), false, plain.footnotes.join('\n'))
})

test('a window without bounds, one not begun, and one nothing was counted in have no subagent line (1.6 N7)', () => {
  const agg = agentShareAgg()
  for (const w of [
    win({ resetsAt: null, windowMinutes: null }),
    win({ resetsAt: null }),
    win({ windowMinutes: null }),
    win({ resetsAt: Number.NaN }),
    win({ windowMinutes: Number.POSITIVE_INFINITY }),
    win({ windowMinutes: 0 }),
    // Its start is still ahead: five hours that end in eleven.
    win({ resetsAt: NOW + 11 * 3_600_000 }),
  ]) {
    assert.equal(agentShareOf(agg, w, NOW), null, JSON.stringify(w))
    const vm = buildViewModel(makeInput({ agg, quotas: [state('claude', { windows: [w] })] }))
    assert.equal(vm.quotas[0].windows[0].agentShare, null)
    assert.equal(vm.quotas[0].windows[0].agentShareParts, null)
  }
  // Nothing counted in the window: "0 of 0" is not a share.
  assert.equal(agentShareOf(new Aggregator(), win(), NOW), null)
  assert.equal(agentShareOf(agg, win({ resetsAt: daysAgo(20), windowMinutes: 300 }), NOW), null)
  const empty = buildViewModel(makeInput({ agg: new Aggregator() }))
  for (const q of empty.quotas) for (const w of q.windows) assert.equal(w.agentShare, null)
  // A reset that has passed: the window the reading belongs to, up to its reset.
  const due = agentShareOf(agg, win({ resetsAt: Date.UTC(2026, 8, 3, 11, 0), windowMinutes: 300 }), NOW)
  assert.equal(due?.text, 'Subagents 1K of 3K counted here (33 %)')
})

test('no share line on any card where the subagents counted nothing and no agent ran in the seven days; a measured zero stays (1.6 P10c)', () => {
  // The lead's call on P10b Q1: with no agent record and no subagent hour bucket in the last seven
  // days (dataQuality.agents null) a reader has no agents, and a "0 %" under every bar would be a
  // line about agents to him. With agents elsewhere, a window they did not reach says its zero.
  const none = buildViewModel(makeInput({ agg: agentShareAgg({ asMain: true }) }))
  assert.equal(none.dataQuality.agents, null)
  for (const q of none.quotas) for (const w of q.windows) assert.deepEqual([w.agentShare, w.agentShareParts], [null, null], w.label)
  // The same world with its agents: an hour before the 5 h window — main tokens only — is a
  // window the agents did not reach, and it says so.
  const agg = agentShareAgg()
  const early = win({ resetsAt: Date.UTC(2026, 8, 3, 9, 0), windowMinutes: 60 })
  assert.equal(agentShareOf(agg, early, NOW)?.text, 'Subagents 0 of 2K counted here (0 %)')
  const vm = buildViewModel(makeInput({ agg, quotas: [state('claude', { windows: [early] })] }))
  assert.notEqual(vm.dataQuality.agents, null)
  assert.equal(vm.quotas[0].windows[0].agentShare, 'Subagents 0 of 2K counted here (0 %)')
  // The caller's word on the seven days decides a zero, and only a zero: a window the agents did
  // reach says what they counted whatever it is told.
  assert.equal(agentShareOf(agg, early, NOW, false), null)
  assert.equal(agentShareOf(agg, early, NOW, true)?.text, 'Subagents 0 of 2K counted here (0 %)')
  assert.equal(agentShareOf(agg, win(), NOW, false)?.text, 'Subagents 5.5K of 7K counted here (79 %)')
  // Without an agent, the function finds the seven days empty itself.
  assert.equal(agentShareOf(agentShareAgg({ asMain: true }), win(), NOW), null)
  // A subagent bucket alone (no agent record — an old transcript's line) is an agent that ran.
  const bucketOnly = agentShareAgg({ asMain: true })
  const stray = path.join('/virtual', 'claude', 'projects', '-home-t-alpha', 's1', 'subagents', 'a.jsonl')
  bucketOnly.addClaudeLine(claudeLine({ id: 'b-1', ts: daysAgo(2), final: true, usage: { input: 700 } }), ctxFor({ file: stray, isSub: true }))
  assert.notEqual(buildViewModel(makeInput({ agg: bucketOnly })).dataQuality.agents, null)
  assert.equal(agentShareOf(bucketOnly, win(), NOW)?.text, 'Subagents 0 of 7K counted here (0 %)')
})

/**
 * 1.6 P10c: a world of two families in the same hours — Opus and Sonnet, each in a main session and
 * in an agent — plus a Haiku agent, so a model window's figures can be told from the whole's.
 *
 *   main   claude-opus-4-6       10:00   4 000
 *   main   claude-sonnet-4-6     10:10   2 000
 *   agent  claude-opus-5[1m]     10:20   1 000   (the family, whatever the version and the suffix)
 *   agent  claude-3-opus         10:30     500   (the older order of the name)
 *   agent  claude-haiku-4-5      10:40   3 000
 *
 * The 7 d window counts 10.5K with 4.5K of subagents; "7 d Opus" 5.5K with 1.5K.
 */
function familyAgg(): Aggregator {
  const agg = new Aggregator()
  const slug = path.join('/virtual', 'claude', 'projects', '-home-t-alpha')
  const main = path.join(slug, 's1.jsonl')
  const sub = (id: string): string => path.join(slug, 's1', 'subagents', `agent-${id}.jsonl`)
  const put = (file: string, isSub: boolean, id: string, minute: number, model: string, input: number): void => {
    agg.addClaudeLine(claudeLine({ id, ts: Date.UTC(2026, 8, 3, 10, minute), model, final: true, sessionId: 's1', usage: { input } }),
      ctxFor({ file, isSub }))
  }
  put(main, false, 'm-1', 0, 'claude-opus-4-6', 4000)
  put(main, false, 'm-2', 10, 'claude-sonnet-4-6', 2000)
  put(sub('a0000000000000011'), true, 's-1', 20, 'claude-opus-5[1m]', 1000)
  put(sub('a0000000000000012'), true, 's-2', 30, 'claude-3-opus', 500)
  put(sub('a0000000000000013'), true, 's-3', 40, 'claude-haiku-4-5', 3000)
  return agg
}

test('a model window counts only its own family in both figures of its share; nothing of that family, no line (1.6 P10c)', () => {
  const agg = familyAgg()
  const week = win({ id: 'weekly_all:10080', kind: 'weekly', label: '7 d', percent: 62, resetsAt: NOW + 3 * 86_400_000, windowMinutes: 10080 })
  const opus = win({ ...week, id: 'weekly_scoped:10080:opus', label: '7 d · Opus', model: 'Opus' })
  assert.equal(agentShareOf(agg, week, NOW)?.text, 'Subagents 4.5K of 10.5K counted here (43 %)')
  assert.equal(agentShareOf(agg, opus, NOW)?.text, 'Subagents 1.5K of 5.5K counted here (27 %)')
  // However the provider spells the family: its short name, lower case, the whole display name.
  for (const model of ['opus', 'OPUS', 'Claude Opus 4.6', 'claude-opus']) {
    assert.equal(agentShareOf(agg, { ...opus, model }, NOW)?.text, 'Subagents 1.5K of 5.5K counted here (27 %)', model)
  }
  // Sonnet: its main session's tokens, no agent of its own — a measured zero, since agents ran.
  assert.equal(agentShareOf(agg, { ...opus, model: 'Sonnet' }, NOW)?.text, 'Subagents 0 of 2K counted here (0 %)')
  // A family nothing was counted for, a name with no family in it, and a scope that names no
  // model at all (the provider's "7 d Cowork") have no line: a denominator of none is no share.
  for (const model of ['Fable', '4.6', 'Cowork', 'Oauth apps']) {
    assert.equal(agentShareOf(agg, { ...opus, model }, NOW), null, model)
  }
  // A family counted for, but not in the window's own hours: no line either.
  assert.equal(agentShareOf(agg, { ...opus, resetsAt: Date.UTC(2026, 8, 3, 10, 0), windowMinutes: 60 }, NOW), null)
  // A window without a model is every model's, as before; an empty model name is none.
  assert.equal(agentShareOf(agg, { ...opus, model: null }, NOW)?.text, 'Subagents 4.5K of 10.5K counted here (43 %)')
  assert.equal(agentShareOf(agg, { ...opus, model: ' ' }, NOW)?.text, 'Subagents 4.5K of 10.5K counted here (43 %)')
  // On the card, beside the window of every model: the two lines differ, the percent is the provider's.
  const vm = buildViewModel(makeInput({ agg, quotas: [state('claude', { windows: [week, { ...opus, percent: 91 }] })] }))
  const [all, scoped] = vm.quotas[0].windows
  assert.equal(all.agentShare, 'Subagents 4.5K of 10.5K counted here (43 %)')
  assert.deepEqual(scoped.agentShareParts, { sub: '1.5K', total: '5.5K', share: '27 %' })
  assert.equal(scoped.percentText, '91%')
  // And the markdown names the window it belongs to.
  assert.ok(markdownDocument(vm).split('\n').includes('- 7 d · Opus: subagents 1.5K of 5.5K counted here (27 %)'), markdownDocument(vm))
})

test('a model window below the hour roll-up marks both of its figures ≈, as the window of every model does (1.6 P10c)', () => {
  const agg = familyAgg()
  // Ten more days of Opus in a main session, then the hours older than two days rolled up: a
  // ten-day window reaches below them.
  const main = path.join('/virtual', 'claude', 'projects', '-home-t-alpha', 's1.jsonl')
  agg.addClaudeLine(claudeLine({ id: 'm-old', ts: daysAgo(5), model: 'claude-opus-4-6', final: true, sessionId: 's1', usage: { input: 9000 } }),
    ctxFor({ file: main, isSub: false }))
  agg.rollup(NOW, 2, 400, tcfg)
  const opus = win({ id: 'other:14400:opus', kind: 'other', label: '10 d · Opus', model: 'Opus', resetsAt: NOW + 86_400_000, windowMinutes: 14400 })
  assert.equal(agentShareOf(agg, opus, NOW)?.text, 'Subagents ≈1.5K of ≈5.5K counted here (27 %)')
})

test('one view-model build sums its hour spans in one pass, the subagent share sharing the totals rows\' sums (1.6 L5, Review 3)', () => {
  // The totals table's two window rows per provider, each Claude window's two share figures —
  // over the very bounds of its totals row — and the data-quality line's seven days: seven passes
  // over the hour buckets and more until P11, one now. The figures are exactly the ones each
  // pass gave alone.
  const agg = familyAgg()
  const week = win({ id: 'weekly_all:10080', kind: 'weekly', label: '7 d', percent: 62, resetsAt: NOW + 3 * 86_400_000, windowMinutes: 10080 })
  const opus = win({ ...week, id: 'weekly_scoped:10080:opus', label: '7 d · Opus', model: 'Opus' })
  const input = makeInput({ agg, quotas: [state('claude', { windows: [win(), week, opus] }), state('codex')] })
  const alone = buildViewModel(input)
  const sums: string[] = []
  let passes = 0
  const one = agg.sumHours.bind(agg)
  const many = agg.sumHoursMany.bind(agg)
  agg.sumHours = (fromMs, toMs, filter) => { sums.push(`${fromMs}|${toMs}`); return one(fromMs, toMs, filter) }
  agg.sumHoursMany = (queries) => { passes++; return many(queries) }
  const shared = buildViewModel(input)
  assert.equal(passes, 1)
  assert.deepEqual(sums, [], `hour spans summed on their own: ${sums.join(', ')}`)
  assert.deepEqual(JSON.parse(JSON.stringify(shared)), JSON.parse(JSON.stringify(alone)))
  // The shares are the ones `agentShareOf` gives alone, and the totals rows the same numbers.
  assert.equal(shared.quotas[0].windows[1].agentShare, agentShareOf(familyAgg(), week, NOW)?.text)
  assert.equal(shared.quotas[0].windows[2].agentShare, 'Subagents 1.5K of 5.5K counted here (27 %)')
  const claudeRows = shared.totals.find((t) => t.source === 'claude')!.rows
  assert.ok(claudeRows.some((r) => r.label === 'Current 7 d window' && r.usage === '10.5K'), JSON.stringify(claudeRows.map((r) => [r.label, r.usage])))
})

test('sumHoursMany answers every query as sumHours does alone, in one pass', () => {
  const agg = familyAgg()
  agg.rollup(NOW, 0, 400, tcfg)
  const fresh = familyAgg()
  const queries = [
    { fromMs: Date.UTC(2026, 8, 3, 10, 0), toMs: NOW },
    { fromMs: Date.UTC(2026, 8, 3, 10, 0), toMs: NOW, filter: { source: 'claude' as const, isSub: true } },
    { fromMs: Date.UTC(2026, 8, 3, 10, 15), toMs: Date.UTC(2026, 8, 3, 10, 45), filter: { models: ['claude-opus-4-6', 'claude-3-opus'] } },
    { fromMs: NOW, toMs: NOW - 1 },
    { fromMs: Number.NaN, toMs: NOW },
    { fromMs: daysAgo(30), toMs: NOW, filter: { source: 'codex' as const } },
  ]
  for (const a of [agg, fresh]) {
    const got = a.sumHoursMany(queries)
    assert.equal(got.length, queries.length)
    queries.forEach((q, i) => assert.deepEqual(got[i], a.sumHours(q.fromMs, q.toMs, q.filter), JSON.stringify(q)))
  }
  assert.deepEqual(fresh.sumHoursMany([]), [])
})

test('the share is a whole percent, "<1 %" or ">99 %" where rounding would say none or all (1.6 N7)', () => {
  const agg = new Aggregator()
  const main = path.join('/virtual', 'claude', 'projects', '-home-t-alpha', 's1.jsonl')
  const sub = path.join('/virtual', 'claude', 'projects', '-home-t-alpha', 's1', 'subagents', 'agent-a0000000000000009.jsonl')
  const put = (file: string, id: string, input: number, h: number): void => {
    agg.addClaudeLine(claudeLine({ id, ts: Date.UTC(2026, 8, 3, h, 0), final: true, usage: { input } }),
      ctxFor({ file, isSub: file === sub }))
  }
  put(main, 'm-1', 1_000_000, 10)
  put(sub, 's-1', 2_000, 11)
  const five = (): string | null => agentShareOf(agg, win(), NOW)?.parts.share ?? null
  assert.equal(five(), '<1 %')
  put(sub, 's-2', 1_000_000_000, 11)
  assert.equal(five(), '>99 %')
  const only = new Aggregator()
  only.addClaudeLine(claudeLine({ id: 's-3', ts: Date.UTC(2026, 8, 3, 11, 0), final: true, usage: { input: 500 } }),
    ctxFor({ file: sub, isSub: true }))
  assert.equal(agentShareOf(only, win(), NOW)?.text, 'Subagents 500 of 500 counted here (100 %)')
})

test('the data-quality line holds the agent records against the subagent hour buckets of the last 7 days (1.6 N7)', () => {
  const agg = agentShareAgg()
  const d = buildViewModel(makeInput({ agg })).dataQuality
  // The long agent whole in its record (3K, its first line eight days back); in the buckets only
  // the hour of each reply inside the seven days.
  assert.deepEqual(d.agents, {
    records: '7.5K',
    buckets: '5.5K',
    // 1.10 B2 D6 (pinned and changed: "a record keeps a whole agent"): an agent entry — a record is a personal best.
    note: 'The two differ by construction: an agent entry keeps a whole agent, a bucket the hour of each reply.',
  })
  // The records are the ones the 7-day block sums, by the same rule.
  const open = buildViewModel(makeInput({ agg, ui: { agentsWeekOpen: true } }))
  assert.equal(open.agents.week?.total, open.dataQuality.agents?.records)
  // The same tokens without an agent: no record, and no subagent bucket either — no line.
  assert.equal(buildViewModel(makeInput({ agg: agentShareAgg({ asMain: true }) })).dataQuality.agents, null)
  assert.equal(buildViewModel(makeInput({ agg: new Aggregator(), quotas: [] })).dataQuality.agents, null)
  // Codex alone has no agent line, whatever its forks.
  assert.equal(buildViewModel(makeInput()).dataQuality.agents, null)
})

test('the data-quality line marks the buckets ≈ below the roll-up and counts a record only in the retention (1.6 N7)', () => {
  const agg = agentShareAgg()
  agg.rollup(NOW, 2, 400, tcfg)
  const d = buildViewModel(makeInput({ agg })).dataQuality.agents
  assert.equal(d?.records, '7.5K')
  assert.equal(d?.buckets, '≈5.5K')
  // An agent whose transcript last changed eight days ago is out of the retention — the record
  // the tree no longer shows is not in the line either — while one read under two paths counts once.
  const old = agentShareAgg()
  const stale = path.join('/virtual', 'claude', 'projects', '-home-t-alpha', 's0', 'subagents', 'agent-a00000000000000aa.jsonl')
  old.addClaudeLine(claudeLine({ id: 'o-1', ts: daysAgo(8), final: true, usage: { input: 90_000 } }), ctxFor({ file: stale, isSub: true }))
  const twice = path.join('/virtual', 'claude', 'projects', '-home-t-beta', 's1', 'subagents', `agent-${SHARE_AGENTS.recent}.jsonl`)
  old.addClaudeLine(claudeLine({ id: 'r-1', ts: Date.UTC(2026, 8, 3, 9, 30), final: true, usage: { input: 40_000 } }),
    ctxFor({ file: twice, isSub: true }))
  // Both are records of the aggregator: the line leaves them out, not the ingest.
  assert.equal(old.agents().filter((r) => r.agentId === SHARE_AGENTS.recent).length, 2)
  assert.ok(old.agents().some((r) => r.agentId === 'a00000000000000aa'))
  const twin = buildViewModel(makeInput({ agg: old })).dataQuality.agents
  // The newer of the two records of one id is its record: the 11:30 one of 4.5K, not the other.
  assert.equal(twin?.records, '7.5K')
  // The buckets hold every reply of the seven days, the second path's included.
  assert.equal(twin?.buckets, '45.5K')
})

test('with nothing ingested the agent tree is empty and says which absence it is', () => {
  const vm = buildViewModel(makeInput({ agg: new Aggregator(), quotas: [], ui: { agentSelected: 's:/gone.jsonl' } }))
  assert.deepEqual(vm.agents.roots, [])
  assert.equal(vm.agents.selected, null)
  assert.equal(vm.agents.running, 0)
  assert.deepEqual(vm.agents.runningNow, [])
  assert.equal(vm.agents.runningMore, 0)
  assert.equal(vm.agents.note, 'No Claude Code session in the last 7 days.')
})

test('every section the dashboard can show can also be folded', () => {
  // The other direction of the `satisfies` in the source: a section added to the config and
  // forgotten here would render a summary whose click the parser drops.
  const all = makeConfig({
    'tokenPace.dashboard.sections': [...DASHBOARD_SECTION_KEYS],
  }).dashboard.sections
  assert.deepEqual([...all].sort(), [...DASHBOARD_SECTION_KEYS].sort())
  for (const key of all) {
    assert.deepEqual(parseWebviewMessage({ type: 'toggleSection', key }), { type: 'toggleSection', key })
  }
})

test('a section fold is remembered, and the same click undoes it', () => {
  const ui = defaultUiState(cfg)
  const folded = applyMessage(ui, { type: 'toggleSection', key: 'models' })
  assert.deepEqual(folded.collapsed, ['models'])
  const two = applyMessage(folded, { type: 'toggleSection', key: 'chart' })
  assert.deepEqual(two.collapsed, ['models', 'chart'])
  assert.deepEqual(applyMessage(two, { type: 'toggleSection', key: 'models' }).collapsed, ['chart'])
  // The fold is view state and nothing else: no section is dropped from the model.
  assert.deepEqual(buildViewModel(makeInput({ ui: { collapsed: ['models'] } })).ui.collapsed, ['models'])
  assert.deepEqual(buildViewModel(makeInput({ ui: { collapsed: ['models'] } })).sections,
    cfg.dashboard.sections)
})

test('the default range follows the setting', () => {
  assert.equal(defaultUiState(makeConfig({ 'tokenPace.dashboard.defaultRange': 'thisWeek' })).range, 'thisWeek')
})

test('a custom range from the webview survives into the view model', () => {
  const custom = rangeFor({ from: '2026-09-01', to: '2026-09-02' }, NOW, tcfg)
  const vm = buildViewModel(makeInput({ range: custom, ui: { range: { from: '2026-09-01', to: '2026-09-02' } } }))
  assert.equal(vm.range.preset, 'custom')
  assert.equal(vm.range.from, '2026-09-01')
  assert.equal(vm.chart.days.length, 2)
  assert.equal(vm.range.previous?.from, '2026-08-30')
})

test('an unlimited window is never given a percentage it does not have', () => {
  const vm = buildViewModel(makeInput({
    quotas: [state('codex', { windows: [win({ id: 'codex:0', unlimited: true, percent: 0, resetsAt: null, windowMinutes: null })] })],
  }))
  const w = vm.quotas[0].windows[0]
  assert.equal(w.percentText, '∞')
  assert.equal(w.display, 'unlimited')
  assert.equal(w.forecast?.state, 'none')
})

test('an unlimited window with a stated reset is given no reserve and no budget', () => {
  // Codex really reports this shape: no limit, a percentage of zero, and a reset in two hours.
  // The clock alone used to be enough to turn that zero into "99 points in reserve" beside the
  // "∞", and into a rate that "keeps it to the reset" — a budget for a limit that does not exist.
  const vm = buildViewModel(makeInput({
    quotas: [state('codex', {
      windows: [win({ id: 'codex:10080', label: 'Opus 7 d', unlimited: true, percent: 0, resetsAt: NOW + 2 * 3_600_000, windowMinutes: 10080 })],
    })],
  }))
  const w = vm.quotas[0].windows[0]
  assert.equal(w.percentText, '∞')
  assert.equal(w.verdict.text, 'unlimited')
  assert.equal(w.verdict.points, null)
  assert.equal(w.verdict.ratio, null)
  assert.equal(w.verdict.level, 'ok')
  assert.equal(w.resetLine, 'resets 2h')
  // The verdict is the state, so the state is not said a second time beside it.
  assert.equal(w.stateText, '')
  assert.equal(w.aria.text, 'Opus 7 d: unlimited')
  // No denominator, so no projection either: the card carries a forecast with nothing in it.
  assert.equal(w.forecast?.state, 'none')
})

// ---------------------------------------------------------------------------
// Window wording: resetLine and stateText
// ---------------------------------------------------------------------------

/** Two hours ahead — a reset the provider states and that is still to come. */
const AHEAD = NOW + 2 * 3_600_000
/** Past, but older than the reading (fetchedAt is NOW − 5 min), so the window is not resetDue. */
const GONE = NOW - 10 * 60_000
/** Past and newer than the reading: the percentage belongs to a window that no longer exists. */
const DUE = NOW - 60_000

/** The one window of a one-window card, built through the real pipeline. */
function windowOf(over: Partial<QuotaWindow>): WindowVm {
  const vm = buildViewModel(makeInput({ quotas: [state('claude', { windows: [win(over)] })] }))
  return vm.quotas[0].windows[0]
}

test('a stated reset is given its verb exactly once, and "reset due" keeps none', () => {
  assert.equal(windowOf({ resetsAt: AHEAD }).resetLine, 'resets 2h')
  // The countdown itself never carries the verb, so the two together are the whole line.
  assert.equal(windowOf({ resetsAt: AHEAD }).reset, '2h')

  // A reset that has come and gone is a whole sentence already: " · resets reset due" is not.
  assert.equal(windowOf({ resetsAt: DUE }).display, 'resetDue')
  assert.equal(windowOf({ resetsAt: DUE }).resetLine, 'reset due')
  assert.equal(windowOf({ resetsAt: GONE }).display, 'normal')
  assert.equal(windowOf({ resetsAt: GONE }).resetLine, 'reset due')

  // No stated reset, no countdown, no verb — never an invented one.
  assert.equal(windowOf({ resetsAt: null, windowMinutes: null }).resetLine, '')
})

test('a clock time takes "resets at", a countdown "resets" — the two messages the status bar and the page pick from, in every language (1.9 P19, §7c item 2)', () => {
  const { setBundle } = require('../src/i18n') as typeof import('../src/i18n')
  const { formatReset } = require('../src/time') as typeof import('../src/time')
  // A countdown, as every view hands it in today: the relative message.
  assert.equal(resetLineOf('normal', '2h14m'), 'resets 2h14m')
  assert.equal(resetLineOf('normal', '3d 5h'), 'resets 3d 5h')
  assert.equal(resetLineOf('normal', '<1m'), 'resets <1m')
  // A clock time — 24 h, 12 h, with the weekday a reset beyond a day carries, the absolute form beside its
  // countdown — takes the message for a time of day, as statusText.ts resetSuffix and the page's fbResetLine do.
  assert.equal(resetLineOf('normal', '06:00'), 'resets at 06:00')
  assert.equal(resetLineOf('normal', '06:00 AM'), 'resets at 06:00 AM')
  assert.equal(resetLineOf('normal', 'Mo 06:00'), 'resets at Mo 06:00')
  const both = formatReset(AHEAD, NOW, 'both', tcfg)
  assert.ok(/\d:\d\d \(in 2h\)$/.test(both), both)
  assert.equal(resetLineOf('normal', both), `resets at ${both}`)
  // "reset due" keeps no verb, whichever form it came in; no reset, no line.
  assert.equal(resetLineOf('resetDue', '06:00'), 'reset due')
  assert.equal(resetLineOf('normal', 'reset due'), 'reset due')
  assert.equal(resetLineOf('normal', '06:00 (reset due)'), '06:00 (reset due)')
  assert.equal(resetLineOf('normal', ''), '')
  // In German the countdown and the clock differ — „Reset in 2h14m", „Reset: 06:00" —, never „Reset in 06:00".
  // 1.13 P6 (pinned and changed: „Reset um 06:00", „Reset um Mo 06:00" → the label form „Reset: …" — §3 B5, §7a Q18).
  const bundle = JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(bundle)
    assert.equal(resetLineOf('normal', '2h14m'), `${bundle['resets {0}'].replace('{0}', '2h14m')}`)
    assert.equal(resetLineOf('normal', '06:00'), `${bundle['resets at {0}'].replace('{0}', '06:00')}`)
    assert.equal(resetLineOf('normal', '06:00'), 'Reset: 06:00')
    assert.equal(resetLineOf('normal', 'Mo 06:00'), 'Reset: Mo 06:00')
    assert.equal(resetLineOf('resetDue', '06:00'), 'Reset fällig')
  } finally {
    setBundle(undefined)
  }
  // The card still gets the countdown's line: the rule changes nothing the views hand in today.
  assert.equal(windowOf({ resetsAt: AHEAD }).resetLine, 'resets 2h')
})

test('every window state reaches the views as words, over all three reset situations', () => {
  const states: Array<{ over: Partial<QuotaWindow>; display: string; word: string; verdict?: string }> = [
    { over: { percent: 40 }, display: 'normal', word: '' },
    // The verdict for a full window already says "exhausted"; saying it twice is not two facts.
    { over: { percent: 99.7 }, display: 'exhausted', word: '' },
    { over: { percent: 101 }, display: 'overflow', word: 'over the limit' },
    // No denominator, so the pace verdict itself is the state; repeating it is not a fact.
    { over: { unlimited: true }, display: 'unlimited', word: '', verdict: 'unlimited' },
    { over: { limitReached: true }, display: 'limitReached', word: 'limit reached' },
  ]
  const resets: Array<{ name: string; resetsAt: number | null; line: string }> = [
    { name: 'reset known', resetsAt: AHEAD, line: 'resets 2h' },
    { name: 'reset passed', resetsAt: GONE, line: 'reset due' },
    { name: 'no reset', resetsAt: null, line: '' },
  ]
  for (const st of states) {
    for (const r of resets) {
      const w = windowOf({
        ...st.over,
        resetsAt: r.resetsAt,
        ...(r.resetsAt === null ? { windowMinutes: null } : {}),
      })
      const where = `${st.display} · ${r.name}`
      assert.equal(w.display, st.display, where)
      assert.equal(w.stateText, st.word, where)
      assert.equal(w.resetLine, r.line, where)
      if (st.verdict) assert.equal(w.verdict.text, st.verdict, where)
    }
  }

  // The sixth state has no "reset known" or "no reset" variant by construction: resetDue only
  // exists because a stated reset has passed. It says so through resetLine and stays silent.
  const due = windowOf({ resetsAt: DUE })
  assert.equal(due.display, 'resetDue')
  assert.equal(due.stateText, '')
  assert.equal(due.resetLine, 'reset due')
})

test('a window never hands a view an identifier or a doubled word to print', () => {
  const overs: Partial<QuotaWindow>[] = [
    { percent: 40 }, { percent: 99.7 }, { percent: 101 }, { unlimited: true },
    { limitReached: true }, { resetsAt: DUE }, { resetsAt: null, windowMinutes: null },
  ]
  for (const over of overs) {
    const w = windowOf(over)
    const line = [w.verdict.text, w.stateText, w.resetLine].filter(Boolean).join(' · ')
    // 'exhausted' and 'unlimited' are words as well as identifiers; these five are only ever
    // identifiers, so finding one means a raw enum reached the sentence.
    assert.equal(/\b(resetDue|limitReached|overflow|normal|resetsFirst)\b/.test(line), false, line)
    assert.equal(line.includes('resets reset due'), false, line)
    // The verb is written once or not at all — never twice in one line.
    assert.ok(line.split('resets').length <= 2, line)
  }
})

test('the provider titles are exported from the view model for the text views', () => {
  assert.equal(SOURCE_TITLE.claude, 'Claude Code')
  assert.equal(SOURCE_TITLE.codex, 'Codex')
  assert.equal(buildViewModel(makeInput()).quotas[0].title, SOURCE_TITLE.claude)
})

test('a "full" reading from before a passed reset is still a full window ahead of one', () => {
  // A 100 % reading from before a reset that has passed: the card shows "reset due" on a
  // neutral bar, and the view that prints the forecast beside it drops the sentence itself.
  const due = buildViewModel(makeInput({
    quotas: [state('claude', { windows: [win({ percent: 100, resetsAt: DUE })] })],
  }))
  assert.equal(due.quotas[0].windows[0].display, 'resetDue')

  // The mirror image keeps its sentence: the same reading with the reset still ahead is the
  // plainest fact the card has.
  const ahead = buildViewModel(makeInput({
    quotas: [state('claude', { windows: [win({ percent: 100, resetsAt: AHEAD })] })],
  }))
  const w = ahead.quotas[0].windows[0]
  assert.equal(w.forecast?.state, 'full')
  assert.equal(w.forecast?.text, 'full until the reset')
})

test('a window that has just reset hands the card no measuring sentence at all', () => {
  // Verdict and forecast both measure a window that has only just started. The card keeps
  // the forecast's marks but gets no sentence for it, and the accessibility text does not
  // read out the measuring verdict either: no view prints it, and the screen reader is not
  // told what the sighted reader is spared. The state and the basis stay, the sentence does
  // not — no view has a "measuring · …" to print.
  const history = makeHistory()
  fillHistory(history)
  const vm = buildViewModel(makeInput({
    history,
    quotas: [state('claude', { windows: [win({ percent: 3, resetsAt: NOW + 5 * 3_600_000 - 30_000, windowMinutes: 300 })] })],
  }))
  const w = vm.quotas[0].windows[0]
  assert.equal(w.verdict.measuring, true)
  assert.equal(w.forecast?.state, 'measuring')
  assert.equal(w.forecast?.text, '')
  assert.equal(w.aria.text, '5 h: 3% used')
  assert.equal(/measuring/.test(w.aria.text), false)
  assert.ok(w.forecast?.basis && w.forecast.basis.samples >= 1)
  assert.equal(/measuring/.test(JSON.stringify(vm.digest)), false, JSON.stringify(vm.digest))
})

test('a measuring forecast is blanked on the card whatever the verdict says', () => {
  // The forecast measures with too few readings while the verdict, three hours into the
  // window, has a pace to report: the card keeps the verdict and still prints no forecast
  // sentence — "measuring · 1 reading over 0 min" reports on the forecast, not on the quota.
  const history = makeHistory()
  history.add(state('claude'), FINGERPRINT, NOW - 60_000)
  const vm = buildViewModel(makeInput({ history, quotas: [state('claude')] }))
  const w = vm.quotas[0].windows[0]
  assert.equal(w.verdict.measuring, false)
  assert.equal(w.forecast?.state, 'measuring')
  assert.equal(w.forecast?.text, '')
  assert.equal(w.forecast?.basis?.samples, 1)
  assert.equal(/measuring/.test(w.aria.text), false)
})

// ---------------------------------------------------------------------------
// Context window (F1) and plan name (F3)
// ---------------------------------------------------------------------------

const READING = { used: 128_000, size: 200_000, usedPct: 64, fetchedAt: Math.round((NOW - 120_000) / 1000) }

test('the context card is built from the status-line reading and from nothing else', () => {
  const vm = buildViewModel({ ...makeInput(), context: READING })
  const c = vm.context
  assert.ok(c)
  assert.equal(c.used, 128_000)
  assert.equal(c.size, 200_000)
  assert.equal(c.percentText, '64 %')
  assert.equal(c.text, '128,000 / 200,000 · 64 %')
  assert.equal(c.note, 'current session, via the status line')
  assert.equal(c.fresh, true)
  assert.equal(c.ageText, '2 min ago')

  // Three days of ingested tokens are on file in the fixture; none of them may produce a
  // context window. There is no way to derive one, so the absent bridge is an absent card.
  assert.equal(buildViewModel(makeInput()).context, null)
  assert.equal(buildViewModel({ ...makeInput(), context: null }).context, null)
})

test('a context reading without a window size is never given a percentage', () => {
  const vm = buildViewModel({
    ...makeInput(),
    context: { used: 128_000, size: null, usedPct: 40, fetchedAt: READING.fetchedAt },
  })
  const c = vm.context
  assert.ok(c)
  assert.equal(c.size, null)
  // A percentage the payload sent without a denominator cannot be checked against anything.
  assert.equal(c.percentText, '–')
  assert.equal(c.text, '128,000 tokens')
  assert.equal(c.text.includes('%'), false)
})

test('a context reading is stale by the same clock as a quota reading', () => {
  const old = { ...READING, fetchedAt: Math.round((NOW - 90 * 60_000) / 1000) }
  assert.equal(buildViewModel({ ...makeInput(), context: old }).context?.fresh, false)
  // An unknown time is not an old time: nothing has shown the reading to be stale.
  const undated = { ...READING, fetchedAt: null }
  const c = buildViewModel({ ...makeInput(), context: undated }).context
  assert.equal(c?.fresh, true)
  assert.equal(c?.ageText, null)
})

test('the configured plan name fills in for a provider that names none, and says so', () => {
  const cfgWithPlan = makeConfig({ 'tokenPace.planName': { claude: 'Max 20x', codex: '  Plus  ' } })
  const vm = buildViewModel(makeInput({
    cfg: cfgWithPlan,
    quotas: [state('claude', { planType: null }), state('codex', { planType: null })],
  }))
  const claude = vm.quotas[0]
  assert.equal(claude.planType, 'Max 20x')
  assert.equal(claude.planSource, 'configured')
  assert.equal(claude.planText, 'plan Max 20x (as configured)')
  assert.equal(vm.quotas[1].planText, 'plan Plus (as configured)')

  // The provider's own word wins and carries no qualifier.
  const stated = buildViewModel(makeInput({ cfg: cfgWithPlan }))
  assert.equal(stated.quotas[0].planType, 'max20')
  assert.equal(stated.quotas[0].planSource, 'provider')
  assert.equal(stated.quotas[0].planText, 'plan max20')

  // Neither source: no name, and nothing invented in its place.
  const none = buildViewModel(makeInput({ quotas: [state('claude', { planType: null })] }))
  assert.equal(none.quotas[0].planType, null)
  assert.equal(none.quotas[0].planSource, null)
  assert.equal(none.quotas[0].planText, null)
})

// ---------------------------------------------------------------------------
// Records (F2) and the local five-hour block (F5)
// ---------------------------------------------------------------------------

test('the records of the range are on the view model, capped by dashboard.topN', () => {
  const vm = buildViewModel(makeInput({
    cfg: makeConfig({ 'tokenPace.attribution': 'session', 'tokenPace.dashboard.topN': 2 }),
    agg: buildAgg('session'),
  }))
  const r = vm.records
  // The fixture's busiest day is the one with three sessions of work on it.
  assert.equal(r.peakDay?.day, TODAY)
  assert.ok(r.streak && r.streak.days >= 3, JSON.stringify(r.streak))
  assert.equal(r.streak?.to, TODAY)
  assert.ok(r.topModels.length > 0)
  // The cap is a cap on rows, so no table may be longer than it — and the shares are shares
  // of everything in the range, not of the two rows that were listed.
  for (const table of [r.topModels, r.topProjects, r.topSessions]) {
    assert.ok(table.length <= 2, `${table.length} rows survived a topN of 2`)
  }
  assert.equal(r.attributionOn, true)
  assert.ok(r.topProjects.length > 0)
  assert.ok(r.topSessions.length > 0)

  // Rows are sorted by usage, and every figure is text the view prints verbatim.
  const first = r.topModels[0]
  assert.equal(typeof first.usage, 'string')
  assert.match(first.share, /%$/)
})

test('1.11 B4 (§0a.4): VmInput.settled false — the Records say "Reading history…" and hold no record; absent or true, the records are there; the other sections are not touched', () => {
  const agg = buildAgg()
  addCacheSession(agg, { sessionId: 'aaaa1111-0000', at: NOW - 56 * 60_000 })
  const input = makeInput({ agg })
  const settled = buildViewModel(input)
  const stated = buildViewModel({ ...input, settled: true })
  const reading = buildViewModel({ ...input, settled: false })
  assert.equal(settled.records.reading, null)
  assert.deepEqual(stated.records, settled.records)
  assert.ok(settled.records.peakDay && settled.records.costDays.length > 0 && settled.records.longestSessions.length > 0
    && settled.records.cacheHours.length > 0)
  assert.equal(reading.records.reading, 'Reading history…')
  const r = reading.records
  assert.deepEqual([r.peakDay, r.streak, r.topModels, r.costDays, r.longestSessions, r.largestSessions, r.cacheHours, r.recordNotes],
    [null, null, [], [], [], [], [], []])
  // Only the Records wait: the rest of the page is the settled one's.
  assert.deepEqual(reading.models, settled.models)
  assert.deepEqual(reading.kpis, settled.kpis)
  assert.deepEqual(reading.agents, settled.agents)
  assert.equal(reading.firstRun, settled.firstRun)
})

test('1.11 B2: the Records name a session as the Agents tree does, without the word Session (the lead\'s pre-freeze fix), and follow dashboard.topN and hourRetentionDays', () => {
  const agg = buildAgg()
  addCacheSession(agg, { sessionId: 'aaaa1111-0000', at: NOW - 56 * 60_000 })
  addCacheSession(agg, { sessionId: 'bbbb2222-0000', at: NOW - 3 * 3_600_000, firstAt: NOW - 9 * 3_600_000 })
  const input = makeInput({ agg, cfg: makeConfig({ 'tokenPace.hourRetentionDays': 10 }) })
  const vm = buildViewModel(input)
  // Every node of the text tree is open: the sessions are among the earlier ones.
  const labels = new Map<string, string>()
  const walk = (nodes: readonly { key: string; label: string; children?: readonly unknown[] }[]): void => {
    for (const n of nodes) {
      labels.set(n.key, n.label)
      walk((n.children ?? []) as { key: string; label: string; children?: readonly unknown[] }[])
    }
  }
  walk(agentTreeFor(input, 'text').roots as unknown as { key: string; label: string }[])
  const longest = vm.records.longestSessions
  // The fixture's own session (its first line in July), then the two added ones.
  assert.deepEqual(longest.map((s) => s.sessionId), ['s1', 'bbbb2222-0000', 'aaaa1111-0000'])
  // 1.11 pre-freeze fix (rewritten): the tree's label less its first word — the column head and the Quick Pick key say it.
  for (const s of [...longest, ...vm.records.largestSessions]) assert.equal(`Session ${s.name}`, labels.get(`s:${s.sessionId}`), s.sessionId)
  assert.equal(longest[1].name, 'Thu 03:00 · bbbb2222')
  // The 30-day range reaches past ten days of hour buckets.
  assert.ok(vm.records.recordNotes.includes('Hour buckets are kept for 10 day(s) (tokenPace.hourRetentionDays); earlier hours are not ranked.'),
    vm.records.recordNotes.join('\n'))
  // dashboard.topN caps every new table (B5).
  const one = buildViewModel(makeInput({ agg, cfg: makeConfig({ 'tokenPace.dashboard.topN': 1 }) }))
  for (const table of [one.records.costDays, one.records.longestSessions, one.records.largestSessions, one.records.cacheHours]) {
    assert.equal(table.length, 1)
  }
  assert.equal(one.records.longestSessions[0].sessionId, 's1')
})

test('without attribution the two lower record tables are empty by consent, not by chance', () => {
  const vm = buildViewModel(makeInput())
  assert.equal(vm.records.attributionOn, false)
  assert.deepEqual(vm.records.topProjects, [])
  assert.deepEqual(vm.records.topSessions, [])
  // The models table needs no consent — it comes from the buckets.
  assert.ok(vm.records.topModels.length > 0)
})

test('a provider with no window at all gets one local estimate, and no window ever does', () => {
  const vm = buildViewModel(makeInput({
    quotas: [state('claude', { ok: false, problem: 'no token', problemKind: 'noToken', windows: [] })],
  }))
  const card = vm.quotas[0]
  const b = card.localBlock
  assert.ok(b, 'a provider without a window has nothing but the local count')
  assert.equal(b.source, 'claude')
  assert.equal(b.hours, 5)
  // The fixture's Claude work starts at 09:00 UTC, inside the five hours before NOW.
  assert.equal(b.firstAt, '09:00')
  assert.ok(b.text.startsWith('Local estimate — '), b.text)
  assert.ok(b.text.includes('in the last 5 h'), b.text)
  assert.ok(b.text.includes('first counted at 09:00'), b.text)
  assert.ok(b.text.endsWith('Not the provider’s window; no limit is known.'), b.text)
  // Nothing that would make it look like a window.
  assert.equal(/%/.test(b.text), false, b.text)
  assert.equal(Object.prototype.hasOwnProperty.call(b, 'percent'), false)

  // A provider that does report a window keeps its window and gets no second figure beside it.
  assert.equal(buildViewModel(makeInput()).quotas[0].localBlock, null)
})

test('a provider with no window and no local tokens gets no estimate either', () => {
  const vm = buildViewModel(makeInput({
    agg: new Aggregator(),
    quotas: [state('codex', { ok: false, problem: 'no token', problemKind: 'noToken', windows: [] })],
  }))
  // An empty span would state a measured idle five hours; the buckets cannot tell an idle
  // hour from one that was never read.
  assert.equal(vm.quotas[0].localBlock, null)
})

// ---------------------------------------------------------------------------
// Tool usage
// ---------------------------------------------------------------------------

function toolVm(over: Record<string, unknown> = {}, opts: { models?: string[]; providers?: ('claude' | 'codex')[] } = {}) {
  const t = toolAgg(NOW)
  return buildViewModel(makeInput({
    agg: t.agg,
    range: t.range,
    cfg: makeConfig(over),
    ui: opts.providers || opts.models
      ? { providers: opts.providers ?? ['claude', 'codex'], models: opts.models ?? [] }
      : undefined,
  }))
}

test('tool calls are grouped by name, busiest first, with the models that made them', () => {
  const t = toolVm().tools
  assert.deepEqual(t.rows.map((r) => r.name), ['Read', 'Bash', 'Edit', 'exec'])
  assert.deepEqual(t.rows.map((r) => r.calls), [3, 2, 1, 1])
  assert.equal(t.rows[0].callsText, '3')
  assert.equal(t.total, 7)
  assert.equal(t.totalText, '7')
  assert.equal(t.distinct, 4)
  assert.equal(t.hidden, 0)
  // The models are named, sorted and de-duplicated — one row can be two models.
  assert.equal(t.rows[0].models, 'claude-opus-4-6')
  assert.equal(t.rows[1].models, 'claude-opus-4-6, claude-sonnet-4-6')
  assert.equal(t.rows[0].sources, SOURCE_TITLE.claude)
  assert.equal(t.rows[3].sources, SOURCE_TITLE.codex)
})

test('a tool share is a share of the calls counted in the range, not of the listed rows', () => {
  const t = toolVm({ 'tokenPace.dashboard.topN': 2 }).tools
  assert.equal(t.rows.length, 2)
  assert.equal(t.hidden, 2)
  assert.equal(t.distinct, 4)
  // 3 of 7, not 3 of the 5 calls the two listed rows hold.
  assert.equal(t.rows[0].share, '43 %')
  assert.equal(t.total, 7)
})

test('the tool table states the day tool counting started, and never invents one', () => {
  const t = toolVm()
  assert.equal(t.tools.since, t.range.from)
  assert.ok(t.tools.notes.some((n) => n === `Tool calls counted since ${t.range.from}.`), t.tools.notes.join(' | '))

  // Nothing counted at all: no day is claimed, and the empty table says why it is empty.
  const empty = buildViewModel(makeInput({ agg: new Aggregator() })).tools
  assert.equal(empty.since, null)
  assert.equal(empty.total, 0)
  assert.equal(empty.totalText, '–')
  assert.deepEqual(empty.rows, [])
  assert.ok(empty.notes.some((n) => n.includes('No tool call has been counted yet')), empty.notes.join(' | '))
})

test('the coverage day survives a range that starts after the first tool call', () => {
  const t = toolAgg(NOW)
  const vm = buildViewModel(makeInput({
    agg: t.agg,
    range: { from: t.days[1], to: t.days[1], label: 'Today', preset: 'today' },
  }))
  // Only the later day is counted, but the table still names the day counting began.
  assert.equal(vm.tools.total, 4)
  assert.equal(vm.tools.since, t.days[0])
})

test('the provider and model filters reach the tool table', () => {
  assert.deepEqual(toolVm({}, { providers: ['codex'] }).tools.rows.map((r) => r.name), ['exec'])
  const sonnet = toolVm({}, { models: ['claude-sonnet-4-6'] }).tools
  assert.deepEqual(sonnet.rows.map((r) => r.name), ['Bash', 'Edit'])
  assert.equal(sonnet.total, 2)
  assert.equal(sonnet.rows[0].share, '50 %')
})

test('a day that hit the tool-name cap says so instead of pretending to be complete', () => {
  const t = toolAgg(NOW)
  for (let i = 0; i < TOOL_NAME_CAP + 5; i++) {
    t.agg.addClaudeLine(claudeLine({
      id: `cap-${i}`, ts: NOW, usage: { input: 1, output: 1 },
      tools: [{ name: `tool_${String(i).padStart(3, '0')}`, id: `toolu_cap_${i}` }],
    }), ctxFor())
  }
  const tools = buildViewModel(makeInput({ agg: t.agg, range: t.range })).tools
  assert.equal(tools.truncated, true)
  assert.ok(tools.notes.some((n) => n.includes(String(TOOL_NAME_CAP))), tools.notes.join(' | '))
})

test('a tool row carries a count and a share, never a limit, a cost or a bar', () => {
  const t = toolVm().tools
  for (const r of t.rows) {
    assert.deepEqual(Object.keys(r).sort(), ['callsText', 'calls', 'models', 'name', 'share', 'sources'].sort())
    assert.equal(/[█▁▏▎▍▌▋▊▉]/.test(JSON.stringify(r)), false, r.name)
    assert.equal(/\$/.test(JSON.stringify(r)), false, r.name)
  }
})

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

const BUDGETS = [
  { scope: 'total', period: 'month', unit: 'usd', limit: 20 },
  { scope: 'claude', period: 'day', unit: 'tokens', limit: 5_000_000 },
]

test('a budget is measured against the number the user typed and nothing else', () => {
  const vm = buildViewModel(makeInput({
    agg: buildAgg(), cfg: makeConfig({ 'tokenPace.budgets': BUDGETS }),
  }))
  assert.equal(vm.budgets.length, 2)
  const [money, tokens] = vm.budgets
  assert.equal(money.limit, 20)
  assert.equal(money.limitText, '$20.00')
  assert.equal(money.unit, 'usd')
  // The month of `now`, not the selected range: a month budget is a question about the month.
  assert.equal(money.from, '2026-09-01')
  assert.equal(money.last, '2026-09-30')
  assert.equal(tokens.from, TODAY)
  assert.equal(tokens.last, TODAY)
  // The share is of the user's own limit; every text is the one the three views print.
  assert.equal(money.shareText, '2 %')
  assert.ok(money.text.startsWith('All providers · this month: ~$'), money.text)
  assert.ok(tokens.text.startsWith('Claude Code · today: '), tokens.text)
})

// 1.7 F1 (pinned and extended): the chips never moved a budget's figures, and the switch does not
// either — it picks the rows: scope `total` and the shown provider's own.
test('the panel filters cannot move a budget; the provider switch only picks its rows (1.7 F1)', () => {
  // A budget is a standing limit. The provider switch and a model chip are a question about the
  // tables below them, and a limit that shrank because one was clicked would be a different
  // question under the same label.
  const cfgWith = makeConfig({ 'tokenPace.budgets': [...BUDGETS, { scope: 'codex', period: 'month', unit: 'tokens', limit: 1_000_000 }] })
  const all = buildViewModel(makeInput({ agg: buildAgg(), cfg: cfgWith }))
  assert.deepEqual(all.budgets.map((b) => b.scope), ['total', 'claude', 'codex'])
  const filtered = buildViewModel(makeInput({
    agg: buildAgg(), cfg: cfgWith, ui: { providers: ['codex'], models: ['gpt-5.3-codex'] },
  }))
  // Under Codex: the total and the Codex budget, the Claude one not shown — every figure All's.
  assert.deepEqual(filtered.budgets.map((b) => b.scope), ['total', 'codex'])
  assert.deepEqual(filtered.budgets, all.budgets.filter((b) => b.scope !== 'claude'))
  assert.deepEqual(filtered.budgets.map((b) => b.used), all.budgets.filter((b) => b.scope !== 'claude').map((b) => b.used))
  // Under Claude Code the other way round.
  const claude = buildViewModel(makeInput({ agg: buildAgg(), cfg: cfgWith, ui: { providers: ['claude'], models: ['claude-opus-4-6'] } }))
  assert.deepEqual(claude.budgets, all.budgets.filter((b) => b.scope !== 'codex'))
  // The status bar and the alerts read every row, whatever the switch shows.
  assert.deepEqual(filtered.allBudgets, all.budgets)
  assert.deepEqual(claude.allBudgets, all.budgets)
  assert.equal(all.allBudgets, all.budgets, 'under All the rows shown are every row')
  // The tables beside them did move, so the filter really was applied.
  assert.notDeepEqual(filtered.models.rows.map((m) => m.model), all.models.rows.map((m) => m.model))
})

test('a budget that cannot be measured keeps its row and says why', () => {
  // A money budget has nothing to measure while the cost column is off — but it is still a
  // budget the reader configured, and a view model that quietly forgets it makes the panel
  // say "No budget configured" about a settings file that plainly configures one.
  const noCost = buildViewModel(makeInput({
    agg: buildAgg(),
    cfg: makeConfig({ 'tokenPace.budgets': BUDGETS, 'tokenPace.showCost': false }),
  }))
  assert.deepEqual(noCost.budgets.map((b) => b.unit), ['usd', 'tokens'])
  assert.equal(noCost.budgets[0].unmeasurable, 'not measured while tokenPace.showCost is off')
  assert.equal(noCost.budgets[0].usedText, '–')
  assert.equal(noCost.budgets[0].share, null)
  assert.equal(noCost.budgets[1].unmeasurable, null)
  // Nothing configured, nothing shown — never a row with an invented limit.
  assert.deepEqual(buildViewModel(makeInput({ agg: buildAgg() })).budgets, [])
})

test('an empty install gives a budget no share at all instead of 0 %', () => {
  const vm = buildViewModel(makeInput({
    agg: new Aggregator(), quotas: [], cfg: makeConfig({ 'tokenPace.budgets': BUDGETS }),
  }))
  for (const b of vm.budgets) {
    assert.equal(b.covered, false)
    assert.equal(b.share, null)
    assert.equal(b.shareText, '–')
    assert.equal(b.projectedText, null)
  }
})

test('budget is a section key the panel can fold', () => {
  assert.ok((DASHBOARD_SECTION_KEYS as readonly string[]).includes('budget'))
  assert.deepEqual(parseWebviewMessage({ type: 'toggleSection', key: 'budget' }),
    { type: 'toggleSection', key: 'budget' })
})

// ---------------------------------------------------------------------------
// Why this colour, and the prompt-cache line
// ---------------------------------------------------------------------------

/** No band and a three-percent measuring phase, stated outright so no preset decides the words. */
const PACE_NO_BAND = {
  'tokenPace.pace.sensitivity': 'custom',
  'tokenPace.pace.tolerancePoints': 0,
  'tokenPace.pace.minElapsedPercent': 3,
}

test('every window explains its colour from the very verdict that coloured it', () => {
  const vm = buildViewModel(makeInput({ cfg: makeConfig(PACE_NO_BAND) }))
  const [five, seven] = vm.quotas[0].windows
  // 40 % used with 60 % of the window gone: green, and the words say by how much.
  assert.equal(five.level, 'ok')
  assert.equal(five.explain.title, 'Why green')
  assert.equal(five.explain.lines[0], 'Used 40 % of the window; 60 % of its time has passed → 20 % behind pace.')
  assert.equal(five.explain.lines[1], 'Yellow as soon as the reading is ahead of pace; green at or behind.')
  // A fresh reading adds no stale line.
  assert.equal(five.explain.lines.length, 2)
  // 62 % used with four of seven days gone: five points ahead, yellow at once without a band —
  // and the gap in the explanation is the gap of the verdict, rounded the same way.
  assert.equal(seven.level, 'warn')
  assert.equal(seven.verdict.text, '5 % ahead of pace')
  assert.equal(seven.explain.title, 'Why yellow')
  assert.equal(seven.explain.lines[0], 'Used 62 % of the window; 57 % of its time has passed → 5 % ahead of pace.')
  // The Codex card explains its windows the same way.
  for (const w of vm.quotas[1].windows) assert.ok(w.explain.lines.length >= 2, w.label)
})

test('the explanation follows the window into every state the card can be in', () => {
  const explainOf = (over: Partial<QuotaWindow>, quota: Parameters<typeof state>[1] = {}) =>
    buildViewModel(makeInput({
      cfg: makeConfig(PACE_NO_BAND),
      quotas: [state('claude', { windows: [win(over)], ...quota })],
    })).quotas[0].windows[0].explain
  // Exhausted: red for that reason, with the reset it waits for, and no yellow rule.
  const full = explainOf({ percent: 100 })
  assert.equal(full.title, 'Why red')
  assert.equal(full.lines[0], '100 % used — exhausted until the reset at 14:00.')
  assert.equal(full.lines.some((l) => l.startsWith('Yellow')), false, JSON.stringify(full.lines))
  // No clock: no pace, and the sentence that says so.
  const noClock = explainOf({ resetsAt: null, windowMinutes: null })
  assert.equal(noClock.title, 'Why green')
  assert.equal(noClock.lines[0], 'Used 40 % of the window.')
  assert.equal(noClock.lines[1], 'This window reports no reset time, so there is no pace; the colour follows the level only.')
  // A passed reset: neutral, and the figure is named as the old window's.
  const due = explainOf({ percent: 62, resetsAt: NOW - 60_000 })
  assert.equal(due.title, 'Why grey')
  assert.ok(due.lines[0].startsWith('The stated reset (11:59) has passed'), due.lines[0])
  assert.equal(due.lines.some((l) => /ahead|behind|on pace/.test(l)), false, JSON.stringify(due.lines))
  // No limit: no share, no pace, no colour.
  assert.equal(explainOf({ unlimited: true, percent: 0 }).title, 'Why no colour')
  // Stale by the same clock as the card's own flag, in the last line.
  const old = buildViewModel(makeInput({
    cfg: makeConfig(PACE_NO_BAND),
    quotas: [state('claude', { fetchedAt: Math.round((NOW - 42 * 60_000) / 1000) })],
  })).quotas[0]
  assert.equal(old.stale, true)
  const lines = old.windows[0].explain.lines
  assert.equal(lines[lines.length - 1], 'The reading is 42 min old (stale after 20 min); the colour may lag.')
})

test('the explanation names the reset\'s weekday a day or more ahead, as the bar does, and a passed reset\'s day — resetClock and clockStamp handed in by the view model, English and German (1.14 B1, R1-F7-113, §7a Q8)', () => {
  const { setBundle, setLocale } = require('../src/i18n') as typeof import('../src/i18n')
  const explainOf = (over: Partial<QuotaWindow>, quota: Parameters<typeof state>[1] = {}) =>
    buildViewModel(makeInput({
      cfg: makeConfig(PACE_NO_BAND),
      quotas: [state('claude', { windows: [win(over)], ...quota })],
    })).quotas[0].windows[0]
  // NOW is Thursday 2026-09-03 12:00 UTC: an exhausted seven-day window resetting in three days waits until Sunday.
  const week = { id: 'weekly_all:10080', kind: 'weekly' as const, label: '7 d', shortLabel: '7d', windowMinutes: 10080 }
  const full = explainOf({ ...week, percent: 100, resetsAt: NOW + 3 * 86_400_000 })
  assert.equal(full.explain.lines[0], '100 % used — exhausted until the reset at Su 12:00.')
  // The Quick Pick's own reset clock of the same window says the same day: one definition (resetClock).
  assert.equal(full.resetAbsolute, 'Su 12:00')
  assert.equal(explainOf({ ...week, percent: 101, resetsAt: NOW + 3 * 86_400_000 }).explain.lines[0], '101 % used — over the limit until the reset at Su 12:00.')
  // The same window resetting today: the clock alone.
  assert.equal(explainOf({ ...week, percent: 100, resetsAt: NOW + 2 * 3_600_000 }).explain.lines[0], '100 % used — exhausted until the reset at 14:00.')
  // A passed reset of yesterday, the reading from before it: its day in front (clockStamp) — one of today its clock alone.
  const yesterday = { fetchedAt: Math.round((NOW - 30 * 3_600_000) / 1000) }
  const due = explainOf({ ...week, percent: 62, resetsAt: NOW - 26 * 3_600_000 }, yesterday)
  assert.equal(due.display, 'resetDue')
  assert.ok(due.explain.lines[0].startsWith('The stated reset (2026-09-02 10:00) has passed'), due.explain.lines[0])
  assert.ok(explainOf({ percent: 62, resetsAt: NOW - 60_000 }).explain.lines[0].startsWith('The stated reset (11:59) has passed'))
  // German: „bis zum Reset (So 12:00)" — the brackets of 1.14, the weekday as the code writes it (two letters, no stop).
  const bundle = JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(bundle)
    setLocale('de')
    resetTimeMemos()
    assert.equal(explainOf({ ...week, percent: 100, resetsAt: NOW + 3 * 86_400_000 }).explain.lines[0], '100 % verbraucht — erschöpft bis zum Reset (So 12:00).')
    assert.equal(explainOf({ ...week, percent: 101, resetsAt: NOW + 3 * 86_400_000 }).explain.lines[0], '101 % verbraucht — über dem Limit bis zum Reset (So 12:00).')
    assert.equal(explainOf({ ...week, percent: 100, resetsAt: NOW + 2 * 3_600_000 }).explain.lines[0], '100 % verbraucht — erschöpft bis zum Reset (14:00).')
    assert.ok(explainOf({ ...week, percent: 62, resetsAt: NOW - 26 * 3_600_000 }, yesterday).explain.lines[0]
      .startsWith('Der angegebene Reset (2026-09-02 10:00) ist vorbei'))
  } finally {
    setBundle(undefined)
    setLocale(undefined)
    resetTimeMemos()
  }
})

test('a measuring window is explained by the phase it is in, with the clock time it ends', () => {
  // A five-point band, so the phase holds up to ten percent under either reading of the rule.
  const vm = buildViewModel(makeInput({
    cfg: makeConfig({ ...PACE_NO_BAND, 'tokenPace.pace.tolerancePoints': 5 }),
    quotas: [state('claude', { windows: [win({ percent: 3, resetsAt: NOW + 5 * 3_600_000 - 30_000, windowMinutes: 300 })] })],
  }))
  const w = vm.quotas[0].windows[0]
  assert.equal(w.verdict.measuring, true)
  assert.equal(w.explain.title, 'Why green')
  assert.equal(w.explain.lines[0], 'Used 3 % of the window; 0 % of its time has passed → 3 % ahead of pace.')
  // The window started 30 s ago; three percent of five hours is nine minutes in.
  assert.equal(w.explain.lines[1],
    'Measuring until 3 % of the window has passed (12:08); no verdict before that unless usage exceeds 10 %.')
  assert.equal(w.explain.lines[2], 'Yellow when more than 5 % ahead of pace (your tolerance band); green at or below that.')
  // The accessibility text and the header still say nothing about the measuring — the
  // explanation is where the phase is named, and only there.
  assert.equal(/measuring/i.test(w.aria.text), false)
})

const CACHE = {
  warm: true, ttl: '5m' as const, expiresAt: NOW + 220_000, hitRatio: 0.82,
  readAt: Math.round((NOW - 60_000) / 1000), sessionId: null, recacheIfCold: null, model: null,
}

test('the prompt-cache line is the Claude card\'s, from the bridge and from nothing else', () => {
  const vm = buildViewModel({ ...makeInput(), promptCache: CACHE })
  const c = vm.quotas[0].promptCache
  assert.ok(c)
  assert.equal(c.text, 'prompt cache warm · expires in 3 m 40 s (5 min TTL) · hit ratio 82 %')
  assert.equal(c.expired, false)
  assert.equal(c.readAt, CACHE.readAt)
  assert.equal(c.warm, true)
  assert.equal(c.note, 'current session, via the status line')
  // Codex has no status line, so it never gets one — and without a reading neither does
  // Claude, three days of ingested cache reads notwithstanding: there is no second source.
  assert.equal(vm.quotas[1].promptCache, null)
  assert.equal(buildViewModel(makeInput()).quotas[0].promptCache, null)
  assert.equal(buildViewModel({ ...makeInput(), promptCache: null }).quotas[0].promptCache, null)
})

test('the countdown is as of the model\'s own clock, and past the expiry the line says so', () => {
  const later = buildViewModel({ ...makeInput(), now: NOW + 60_000, promptCache: CACHE }).quotas[0].promptCache
  assert.ok(later?.text.includes('expires in 2 m 40 s'), later?.text)
  const gone = buildViewModel({ ...makeInput(), now: NOW + 300_000, promptCache: CACHE }).quotas[0].promptCache
  assert.equal(gone?.text, 'prompt cache · expired at 12:03 (last reading) · hit ratio 82 %')
  assert.equal(gone?.expired, true)
  // Every part the payload left out is a dash; none is inferred from the others.
  const bare = buildViewModel({
    ...makeInput(), promptCache: {
      warm: null, ttl: null, expiresAt: null, hitRatio: null, readAt: null, sessionId: null, recacheIfCold: null, model: null,
    },
  }).quotas[0].promptCache
  assert.equal(bare?.text, 'prompt cache – · expires in – (– TTL) · hit ratio –')
  assert.equal(bare?.expired, false)
})

/**
 * A window turning over `cycles` times: four rising readings, then a fall no `resetsAt`
 * announced — the evidence `quotaHistory.cycles()` splits a complete cycle on.
 */
function fillCompleteCycles(history: QuotaHistory, cycles: number): void {
  let t = NOW - 24 * 3_600_000
  for (let c = 0; c <= cycles; c++) {
    for (const percent of [20, 40, 60, 80]) {
      history.add(
        {
          source: 'claude', ok: true, origin: 'poll', fetchedAt: Math.round(t / 1000),
          planType: null, windows: [win({ percent })],
        },
        FINGERPRINT,
        t,
      )
      t += 30 * 60_000
    }
  }
}

test('the retrospective counts complete cycles, and one cycle is not "1 cycles"', () => {
  const one = makeHistory()
  fillCompleteCycles(one, 1)
  const first = buildViewModel(makeInput({ history: one })).retro
    .find((r) => r.windowId === 'session:300')
  assert.equal(first?.text, 'not enough data yet · 1 complete cycle on file')

  const two = makeHistory()
  fillCompleteCycles(two, 2)
  const second = buildViewModel(makeInput({ history: two })).retro
    .find((r) => r.windowId === 'session:300')
  assert.equal(second?.text, 'not enough data yet · 2 complete cycles on file')
})

test('with enough cycles the reset history line puts each figure after its own label, a dash where it has none — in English and German (1.10 B2 D7)', () => {
  const history = makeHistory()
  fillCompleteCycles(history, 3)
  const line = (): string | undefined => buildViewModel(makeInput({ history })).retro.find((r) => r.windowId === 'session:300')?.text
  // Three complete cycles, each ending at 80 %: none hit the limit, a fifth unused at each reset.
  assert.equal(line(), 'Share of complete cycles that hit the limit: 0 % · Avg unused at the reset: 20 %')
  const retro = { windowId: 'session:300', cycles: [], enough: true }
  assert.equal(retroText({ ...retro, cappedShare: null, avgUnused: 12.4 }), 'Share of complete cycles that hit the limit: – · Avg unused at the reset: 12 %')
  assert.equal(retroText({ ...retro, cappedShare: 0.5, avgUnused: null }), 'Share of complete cycles that hit the limit: 50 % · Avg unused at the reset: –')
  const { setBundle } = require('../src/i18n') as typeof import('../src/i18n')
  const bundle = JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(bundle)
    assert.equal(line(), 'Anteil der vollständigen Zyklen am Limit: 0 % · Ø ungenutzt beim Reset: 20 %')
    assert.equal(retroText({ ...retro, cappedShare: null, avgUnused: 12.4 }), 'Anteil der vollständigen Zyklen am Limit: – · Ø ungenutzt beim Reset: 12 %')
  } finally {
    setBundle(undefined)
  }
})

// ---------------------------------------------------------------------------
// 1.7 P-A · one bucket copy per build
// ---------------------------------------------------------------------------

/** Counts `agg.all()` while `run` builds, and hands back every array it gave out. */
function countingAll<T>(agg: Aggregator, run: () => T): { value: T; calls: number; copies: Array<readonly unknown[]> } {
  const own = Object.prototype.hasOwnProperty.call(agg, 'all')
  const real = agg.all
  const copies: Array<readonly unknown[]> = []
  agg.all = function (this: Aggregator) {
    const copy = real.call(this)
    copies.push(copy)
    return copy
  }
  try {
    return { value: run(), calls: copies.length, copies }
  } finally {
    if (own) agg.all = real
    else delete (agg as unknown as { all?: unknown }).all
  }
}

/**
 * The worlds whose tables walk the buckets: the default one, and ones reaching each other walk —
 * each with what proves it reached it.
 */
function sharedCopyWorlds(): Array<[string, () => ReturnType<typeof makeInput>, (vm: ReturnType<typeof buildViewModel>) => boolean]> {
  return [
    ['the default world', () => makeInput(), (vm) => vm.models.rows.length > 0 && vm.totals.every((t) => t.rows.length === 8)],
    // Attribution on (the project and session tables), a model chip, one provider, a drilled day,
    // budgets of both units — every context the build spreads from its own.
    ['attribution, chips, a drill and budgets', () => makeInput({
      agg: buildAgg('session'),
      cfg: makeConfig({ 'tokenPace.attribution': 'session', 'tokenPace.budgets': BUDGETS }),
      ui: { providers: ['claude'], models: ['claude-opus-4-6'], drillDay: TODAY },
    }), (vm) => vm.sessions.rows.length > 0 && vm.projects.rows.length > 0 && vm.drill !== null && vm.budgets.length === 2
      && vm.models.rows.every((m) => m.model === 'claude-opus-4-6')],
    // No quota reading: the local 5-hour block sums its cost and its first used hour from the buckets.
    ['no quota reading', () => makeInput({
      quotas: [state('claude', { ok: false, problem: 'no OAuth token found', problemKind: 'noToken', windows: [] }), state('codex')],
    }), (vm) => vm.quotas[0].localBlock !== null && vm.quotas[0].localBlock.firstAt !== null],
    // A model window (1.6 P10c): its share takes its family's model ids from the hour sums' copy.
    ['a model window', () => {
      const week = win({ id: 'weekly_all:10080', kind: 'weekly', label: '7 d', percent: 62, resetsAt: NOW + 3 * 86_400_000, windowMinutes: 10080 })
      const opus = win({ ...week, id: 'weekly_scoped:10080:opus', label: '7 d · Opus', model: 'Opus' })
      return makeInput({ agg: familyAgg(), quotas: [state('claude', { windows: [week, opus] }), state('codex')] })
    }, (vm) => vm.quotas[0].windows[1].agentShare === 'Subagents 1.5K of 5.5K counted here (27 %)'],
  ]
}

test('a view-model build copies the buckets exactly once, and every table reads that one copy (1.7 P-A)', () => {
  for (const [what, make, reached] of sharedCopyWorlds()) {
    const input = make()
    const shared = countingAll(input.agg, () => buildViewModel(input))
    assert.equal(shared.calls, 1, `${what}: agg.all() was called ${shared.calls} times in one build`)
    assert.ok(reached(shared.value), `${what}: the world no longer reaches the tables it is here for`)
    // Read only: the one copy still holds every bucket, in the aggregator's order.
    const [copy] = shared.copies
    const now = input.agg.all()
    assert.equal(copy.length, now.length, `${what}: the shared copy changed length`)
    assert.ok(copy.every((b, i) => b === now[i]), `${what}: the shared copy was reordered or changed`)
    // The path of 1.6 — every table its own copy — gives the very same view model.
    const unshared = countingAll(input.agg, () => buildViewModel(input, { shareBuckets: false }))
    assert.ok(unshared.calls > 1, `${what}: the unshared build made ${unshared.calls} copies; the comparison compares nothing`)
    assert.deepEqual(shared.value, unshared.value, `${what}: the shared copy changed a figure`)
  }
})

// ---------------------------------------------------------------------------
// 1.8 L-2 · the calendar parts and the prices looked up once per key
// ---------------------------------------------------------------------------

/**
 * The four worlds of 1.7 P-A, and one that reaches the memos' other doors: a named zone with a day
 * boundary, configured prices beside the list prices, the family rule, and the Agents tree's 7-day block
 * with its costs.
 */
function memoWorlds(): Array<[string, () => ReturnType<typeof makeInput>]> {
  const { agg } = withAgents()
  return [
    ...sharedCopyWorlds().map(([what, make]): [string, () => ReturnType<typeof makeInput>] => [what, make]),
    ['Berlin, a day boundary, configured prices, the family rule and the 7-day block', () => makeInput({
      agg,
      cfg: makeConfig({
        'tokenPace.timezone': 'Europe/Berlin', 'tokenPace.dayBoundaryHour': 5, 'tokenPace.attribution': 'project',
        'tokenPace.customPrices': { 'claude-sonnet-4-6': { input: 2, output: 9 } }, 'tokenPace.unknownModelPricing': 'family',
        'tokenPace.pricing.multiplier': 0.9, 'tokenPace.pricing.showListPrice': true, 'tokenPace.budgets': BUDGETS,
      }),
      ui: { agentsWeekOpen: true },
    })],
  ]
}

test('a view-model build with the memos equals the build without them, cold and warm, in five worlds (1.8 L-2)', () => {
  try {
    for (const [what, make] of memoWorlds()) {
      const input = make()
      resetTimeMemos(false)
      resetPriceMemos(false)
      const plain = buildViewModel(input)
      resetTimeMemos()
      resetPriceMemos()
      const cold = buildViewModel(input)
      const warm = buildViewModel(input)
      assert.deepEqual(cold, plain, `${what}: the memos changed the view model`)
      assert.deepEqual(warm, plain, `${what}: a warm memo changed the view model`)
      // The memoised builds did keep answers: the comparison compares the two paths, not one with itself.
      assert.ok(resetTimeMemos() > 0, `${what}: no calendar part was kept`)
      assert.ok(resetPriceMemos().models > 0, `${what}: no model name was kept`)
    }
    // The fifth world reaches what it is there for: its costs in the tree, at the configured rates.
    const input = memoWorlds()[4][1]()
    assert.deepEqual([input.cfg.timezone, input.cfg.dayBoundaryHour, input.cfg.pricing.multiplier, input.cfg.pricing.showListPrice,
      input.cfg.unknownModelPricing, Object.keys(input.cfg.customPrices)], ['Europe/Berlin', 5, 0.9, true, 'family', ['claude-sonnet-4-6']])
    const vm = buildViewModel(input)
    assert.match(vm.agents.week?.totalCost ?? '', /^~\$\d/)
    assert.equal(vm.pricing.custom, true)
    assert.ok(vm.models.rows.some((r) => r.priced === 'custom'), 'the fifth world prices no model at configured rates')
  } finally {
    resetTimeMemos()
    resetPriceMemos()
  }
})

test('one pricing options object per build: the Agents tree takes the build\'s own (1.8 L-2)', () => {
  // agentTreeFor prices with the object it is handed …
  const { agg } = withAgents()
  const input = makeInput({ agg, cfg: makeConfig({ 'tokenPace.attribution': 'project' }), ui: { agentsWeekOpen: true } })
  const own = agentTreeFor(input, 'page').week
  const listed = agentTreeFor(input, 'page', pricingOf(input.cfg)).week
  const halved = agentTreeFor(input, 'page', { ...pricingOf(input.cfg), multiplier: 0.5 }).week
  assert.ok(own && listed && halved)
  assert.deepEqual(listed, own, 'the build\'s own object prices the tree as its own did')
  assert.notEqual(halved.totalCost, own.totalCost, 'the object handed in is not the one the tree priced with')
  // … and with costs off with none at all.
  const off = makeInput({ agg, cfg: makeConfig({ 'tokenPace.attribution': 'project', 'tokenPace.showCost': false }), ui: { agentsWeekOpen: true } })
  assert.equal(agentTreeFor(off, 'page', pricingOf(off.cfg)).week?.totalCost, null)
  // buildViewModel builds exactly one options object and hands that one to the tree.
  const src = readFileSync(path.join(ROOT, 'src', 'viewModel.ts'), 'utf8')
  const start = src.indexOf('export function buildViewModel(')
  const body = src.slice(start, src.indexOf('\n}\n', start))
  assert.equal(body.match(/pricingOf\(/g)?.length, 1, 'buildViewModel builds more than one pricing options object')
  assert.ok(body.includes("agentTreeFor(input, 'page', pricing)"), 'buildViewModel no longer hands its pricing to the Agents tree')
})

// ---------------------------------------------------------------------------
// 1.7 F1: the provider switch — one provider, or every one
// ---------------------------------------------------------------------------

/** Budgets of all three scopes, and the calibration and plan prices shown, so every per-provider part has rows. */
const F1_CFG = {
  'tokenPace.budgets': [
    { scope: 'total', period: 'month', unit: 'usd', limit: 20 },
    { scope: 'claude', period: 'day', unit: 'tokens', limit: 5_000_000 },
    { scope: 'codex', period: 'month', unit: 'tokens', limit: 1_000_000 },
  ],
  'tokenPace.planPriceUsd': { claude: 200, codex: 20 },
  'tokenPace.calibration.show': true,
  'tokenPace.attribution': 'project',
}

/** The switch's world: agents (one running), every per-provider part filled, a reading of the prompt cache. */
function f1Input(providers?: ('claude' | 'codex')[]): ReturnType<typeof makeInput> {
  const { agg } = withAgents()
  const history = makeHistory()
  fillHistory(history)
  fillHistory(history, 'codex')
  const input = makeInput({ agg, history, cfg: makeConfig(F1_CFG), ...(providers ? { ui: { providers } } : {}) })
  return { ...input, promptCache: CACHE }
}

const CLAUDE_ONLY_CODEX = 'Claude Code only — not shown while Codex is selected.'
const SHOWING = (title: string): string => `Showing ${title} only — the provider switch at the top of the dashboard; ‘All’ shows every provider.`

test('under All the switch changes nothing 1.6 built from every provider: each field is its stats function over every source, in registry order, whatever order the list was stored in (1.7 F1)', () => {
  const plain = buildViewModel(f1Input())
  for (const order of [['claude', 'codex'], ['codex', 'claude']] as const) {
    const input = f1Input([...order])
    const vm = buildViewModel(input)
    assert.equal(vm.provider, 'all', order.join())
    assert.equal(vm.claudeOnly, null, order.join())
    // The same stats functions, called here with every source as 1.6 called them.
    const cfgX = input.cfg
    const tcfgX = timeConfig(cfgX)
    const ctx: StatsCtx = {
      agg: input.agg, tcfg: tcfgX, pricing: pricingOf(cfgX), now: NOW, sources: [...SOURCES], models: [],
      showCost: cfgX.showCost, attribution: cfgX.attribution,
    }
    const month = rangeFor('30d', NOW, tcfgX)
    const st = input.agg.stats()
    const firstDay = input.agg.firstIngest !== null ? dayOf(input.agg.firstIngest, tcfgX) : st.oldestDay
    const windowsOf = (source: Source) => input.quotas.find((q) => q.source === source)?.windows ?? []
    assert.deepEqual(vm.totals, SOURCES.map((source) => ({
      source, title: SOURCE_TITLE[source],
      rows: totalsFor(ctx, source, null, null, firstDay, cfgX.pricing.showListPrice, windowsOf(source)),
    })), `${order.join()}: totals`)
    assert.deepEqual(vm.composition, composition(ctx, month), `${order.join()}: composition`)
    assert.deepEqual(vm.cacheEconomy, cacheEconomy(ctx, month), `${order.join()}: cache economy`)
    assert.deepEqual(vm.calendar, calendar(ctx), `${order.join()}: calendar`)
    assert.deepEqual(vm.planFactor, planFactors(ctx, cfgX.planPriceUsd), `${order.join()}: plan factor`)
    assert.deepEqual(vm.budgets, budgetRows(ctx, cfgX.budgets, NOW), `${order.join()}: budgets`)
    // 2.0 fix pass (pinned and changed: Review L — the quota sources of the providers with a quota only, QUOTA_SOURCES;
    // Gemini CLI has none to list).
    assert.deepEqual(vm.dataQuality.quota, QUOTA_SOURCES.map((source) => ({
      source, candidates: input.candidates[source], drift: input.drift[source],
    })), `${order.join()}: data quality`)
    // Every provider still in every one of them, and the rest as the default list builds it.
    // 2.0 P7 (pinned and changed: §3 B6 — Gemini CLI's card after the two with a quota, from its capability).
    assert.deepEqual(vm.quotas.map((q) => q.source), ['claude', 'codex', 'gemini'])
    // 2.0 P5 (pinned and changed: a Tokens table per provider of the registry — Gemini CLI's, all dashes in a world without it).
    assert.deepEqual(vm.totals.map((x) => x.source), ['claude', 'codex', 'gemini'])
    assert.deepEqual(vm.planFactor.map((x) => x.source), ['claude', 'codex'])
    assert.deepEqual([...new Set(vm.retro.map((r) => r.source))], ['claude', 'codex'])
    assert.deepEqual(vm.budgets.map((b) => b.scope), ['total', 'claude', 'codex'])
    for (const field of ['quotas', 'retro', 'dataQuality', 'agents', 'context', 'kpis', 'models', 'chart', 'footnotes'] as const) {
      assert.deepEqual(vm[field], plain[field], `${order.join()}: ${field}`)
    }
    assert.equal(vm.footnotes.some((f) => f.startsWith('Showing ')), false, `${order.join()}: a switch footnote under All`)
  }
})

test('under Codex only Codex is shown — its card, its tokens, its models, its budgets — and the agent tree is still built whole (1.7 F1)', () => {
  const all = buildViewModel(f1Input())
  const vm = buildViewModel(f1Input(['codex']))
  assert.equal(vm.provider, 'codex')
  assert.equal(vm.claudeOnly, CLAUDE_ONLY_CODEX)
  // The quota section: the Codex card alone, the very card All shows.
  assert.deepEqual(vm.quotas.map((q) => q.source), ['codex'])
  assert.deepEqual(vm.quotas, all.quotas.filter((q) => q.source === 'codex'))
  // The Tokens section: Codex only, every model of it, the fixed periods.
  assert.deepEqual(vm.totals.map((x) => x.source), ['codex'])
  assert.deepEqual(vm.totals, all.totals.filter((x) => x.source === 'codex'))
  assert.deepEqual(vm.composition.map((x) => x.source), ['codex'])
  assert.deepEqual(vm.cacheEconomy.map((x) => x.source), ['codex'])
  assert.deepEqual(vm.planFactor.map((x) => x.source), ['codex'])
  // No Claude model anywhere below.
  assert.ok(vm.models.rows.length > 0)
  assert.ok(vm.models.rows.every((r) => r.source === 'codex'), vm.models.rows.map((r) => r.model).join())
  assert.ok(vm.chart.series.length > 0)
  assert.ok(vm.chart.series.every((x) => x.source === 'codex'), vm.chart.series.map((x) => x.key).join())
  assert.deepEqual(toolVm({}, { providers: ['codex'] }).tools.rows.map((r) => r.name), ['exec'])
  // The agent tree is the host's too (the poll, the status bar): whole, the running agent and the
  // launch in it.
  assert.equal(all.agents.running, 2)
  assert.equal(vm.agents.running, all.agents.running)
  assert.deepEqual(vm.agents, all.agents)
  assert.deepEqual(vm.context, all.context)
  // Budgets: the total and the Codex one, not the Claude one — the same figures as under All.
  assert.deepEqual(vm.budgets.map((b) => b.scope), ['total', 'codex'])
  const total = vm.budgets.find((b) => b.scope === 'total')
  assert.equal(total?.used, all.budgets.find((b) => b.scope === 'total')?.used)
  assert.deepEqual(vm.allBudgets, all.budgets)
  // The history and the data quality's per-provider parts: Codex's.
  assert.ok(vm.retro.length > 0)
  assert.ok(vm.retro.every((r) => r.source === 'codex'))
  assert.deepEqual(vm.dataQuality.quota.map((q) => q.source), ['codex'])
  assert.ok(vm.dataQuality.calibration.length > 0)
  assert.ok(vm.dataQuality.calibration.every((c) => c.source === 'codex'))
  assert.notEqual(all.dataQuality.agents, null)
  assert.equal(vm.dataQuality.agents, null)
  // The lines about the machine stay whole.
  for (const key of ['roots', 'files', 'oldestDay', 'newestDay', 'buckets', 'snapshotBytes', 'consent', 'leader', 'retention',
    'history', 'bridge', 'attribution', 'version'] as const) {
    assert.deepEqual(vm.dataQuality[key], all.dataQuality[key], key)
  }
  // The footnote says what the page shows, first, once; All has none.
  assert.equal(vm.footnotes[0], SHOWING('Codex'))
  assert.equal(vm.footnotes.filter((f) => f.startsWith('Showing ')).length, 1)
  assert.equal(all.footnotes.some((f) => f.startsWith('Showing ')), false)
})

test('under Claude Code the Claude card keeps its prompt-cache line and its subagent shares, and nothing is left out (1.7 F1)', () => {
  const all = buildViewModel(f1Input())
  const vm = buildViewModel(f1Input(['claude']))
  assert.equal(vm.provider, 'claude')
  assert.equal(vm.claudeOnly, null)
  assert.deepEqual(vm.quotas.map((q) => q.source), ['claude'])
  assert.deepEqual(vm.quotas, all.quotas.filter((q) => q.source === 'claude'))
  assert.ok(vm.quotas[0].promptCache !== null, 'the prompt-cache line is gone')
  assert.ok(vm.quotas[0].windows.some((w) => w.agentShare !== null), 'the subagent share is gone')
  assert.deepEqual(vm.agents, all.agents)
  assert.ok(vm.agents.roots.length > 0)
  assert.notEqual(vm.dataQuality.agents, null)
  assert.deepEqual(vm.dataQuality.agents, all.dataQuality.agents)
  assert.deepEqual(vm.totals.map((x) => x.source), ['claude'])
  assert.deepEqual(vm.budgets.map((b) => b.scope), ['total', 'claude'])
  assert.equal(vm.footnotes[0], SHOWING('Claude Code'))
  // The subagent share over the same bounds as the Claude totals row: the whole is its usage.
  const rows = vm.totals[0].rows
  assert.equal(rows[0].usage, all.totals[0].rows[0].usage)
})

test('the switch message names one of its states; a new view shows its sources and clears the model chips, the same view is the same object (1.7 F1)', () => {
  // 2.0 P5 (pinned and changed: Gemini CLI is a state of the switch — the stranger is another id; All is all three).
  for (const provider of ['all', 'claude', 'codex', 'gemini'] as const) {
    assert.deepEqual(parseWebviewMessage({ type: 'setProvider', provider }), { type: 'setProvider', provider })
  }
  for (const provider of ['copilot', null, ['claude'], 'CLAUDE', undefined, 1, '', 'All']) {
    assert.equal(parseWebviewMessage({ type: 'setProvider', provider }), null, JSON.stringify(provider) ?? 'undefined')
  }
  assert.equal(parseWebviewMessage({ type: 'setProvider' }), null)
  const ui = { ...defaultUiState(cfg), models: ['claude-opus-4-6'] }
  // The view shown already: nothing to store, by identity.
  assert.equal(applyMessage(ui, { type: 'setProvider', provider: 'all' }), ui)
  const codex = applyMessage(ui, { type: 'setProvider', provider: 'codex' })
  assert.deepEqual(codex.providers, ['codex'])
  assert.deepEqual(codex.models, [], 'a model chip survived the change of provider')
  assert.deepEqual(ui.models, ['claude-opus-4-6'], 'the input state was mutated')
  assert.equal(applyMessage(codex, { type: 'setProvider', provider: 'codex' }), codex)
  const back = applyMessage({ ...codex, models: ['gpt-5.3-codex'] }, { type: 'setProvider', provider: 'all' })
  assert.deepEqual(back.providers, ['claude', 'codex', 'gemini'])
  assert.deepEqual(back.models, [], 'a change to All kept the model chips')
  assert.deepEqual(applyMessage(ui, { type: 'setProvider', provider: 'claude' }).providers, ['claude'])
  // A value that is no state of the switch changes nothing, even past the parser.
  assert.equal(applyMessage(ui, { type: 'setProvider', provider: 'copilot' as never }), ui)
  // The stored list and the view: exactly one known source is that source, anything else All.
  assert.equal(providerViewOf(['claude']), 'claude')
  assert.equal(providerViewOf(['codex']), 'codex')
  assert.equal(providerViewOf(['gemini']), 'gemini')
  for (const list of [[], ['claude', 'codex'], ['codex', 'claude'], ['claude', 'claude'], ['x'], ['all'], ['claude', 'x'], ['claude', 'codex', 'gemini']]) {
    assert.equal(providerViewOf(list as never), 'all', JSON.stringify(list))
  }
  assert.deepEqual(viewSources('all'), ['claude', 'codex', 'gemini'])
  assert.deepEqual(viewSources('gemini'), ['gemini'])
  assert.deepEqual(viewSources('codex'), ['codex'])
  // So the chips' message can store no other subset either: both, in any order, or none, is All.
  for (const providers of [['codex', 'claude'], [], ['claude', 'codex']] as const) {
    assert.deepEqual(applyMessage(ui, { type: 'setFilter', providers: [...providers], models: [], projects: [] }).providers, ['claude', 'codex', 'gemini'])
  }
  assert.deepEqual(applyMessage(ui, { type: 'setFilter', providers: ['codex'], models: ['m'], projects: [] }).models, ['m'],
    'the model chips\' own message cleared the models')
})

// ---------------------------------------------------------------------------
// 1.8 A: the Claude card's prompt-cache block, the 1.3 line beside it, the Codex line
// ---------------------------------------------------------------------------

const PC1 = '9d0eb37a-0000-4000-8000-000000000001'
const PC2 = '5f1c2d3e-0000-4000-8000-000000000002'
const PC3 = '7a7a7a7a-0000-4000-8000-000000000003'
const TX1 = 'aaaa1111-0000-4000-8000-000000000004'
const TX2 = 'bbbb2222-0000-4000-8000-000000000005'

/** A bridge reading of `sessionId`: a warm 1 h cache expiring at `expiresAt`, read a minute ago, 152 300 tokens on Opus 5.5. */
function pcReading(sessionId: string, expiresAt: number, over: Partial<PromptCacheReading> = {}): PromptCacheReading {
  return {
    warm: true, ttl: '1h', expiresAt, hitRatio: 0.9, readAt: Math.floor((NOW - MIN) / 1000),
    sessionId, recacheIfCold: 152_300, model: 'claude-opus-5-5', ...over,
  }
}

/**
 * The fixture's world plus four watched sessions: a transcript session cooling (its newest request
 * 56 minutes ago), a bridge session cooling with 4 m 10 s left, a bridge session cold for 20 minutes
 * and a transcript session warm with 30 minutes left.
 */
function cacheInput(over: Partial<ReturnType<typeof makeInput>> = {}, cfgOver: Record<string, unknown> = {}): ReturnType<typeof makeInput> {
  const agg = buildAgg()
  addCacheSession(agg, { sessionId: TX1, at: NOW - 56 * MIN })
  addCacheSession(agg, { sessionId: TX2, at: NOW - 30 * MIN, model: 'claude-fable-5-1' })
  const promptCaches = [pcReading(PC1, NOW + 4 * MIN + 10_000), pcReading(PC2, NOW - 20 * MIN)]
  return { ...makeInput({ agg, cfg: makeConfig(cfgOver) }), promptCaches, promptCache: promptCaches[0], ...over }
}

test('the Claude card lists its cooling and cold sessions with a cost line each, most urgent first; warm ones only for the markdown (1.8 A5)', () => {
  const vm = buildViewModel(cacheInput())
  const claude = vm.quotas.find((q) => q.source === 'claude')
  const block = claude?.cacheWatch
  assert.ok(block, 'no prompt-cache block')
  assert.deepEqual(block.lines.map((l) => [l.shortId, l.phase, l.source]), [
    ['aaaa1111', 'cooling', 'transcript'], ['9d0eb37a', 'cooling', 'bridge'], ['5f1c2d3e', 'cold', 'bridge'],
  ])
  assert.deepEqual(block.lines.map((l) => l.text), [
    'Session Thu 10:04 · aaaa1111 · prompt cache cools in ~4 m 0 s (1 h TTL, estimated from the transcript)',
    'Session 9d0eb37a · prompt cache cools in 4 m 10 s (1 h TTL)',
    'Session 5f1c2d3e · prompt cache cold since 11:40 (1 h TTL)',
  ])
  assert.deepEqual(block.lines.map((l) => l.cost), [
    'A cold start after ~12:04 re-writes ~152.3K tokens at the 1 h write rate (2× input, ~$1.22) instead of reading them from the cache (0.05× input, ~$0.03).',
    'A cold start after 12:04 re-writes 152.3K tokens at the 1 h write rate (2× input, ~$1.22) instead of reading them from the cache (0.05× input, ~$0.03).',
    'The next request re-writes 152.3K tokens at the 1 h write rate (2× input, ~$1.22) instead of reading them from the cache (0.05× input, ~$0.03).',
  ])
  assert.equal(block.more, 0)
  assert.equal(block.moreText, null)
  // The warm transcript session is watched, and only the markdown's list names it.
  assert.deepEqual(block.all.map((l) => l.shortId), ['aaaa1111', '9d0eb37a', '5f1c2d3e', 'bbbb2222'])
  assert.equal(block.all[3].text, 'Session Thu 10:30 · bbbb2222 · prompt cache warm · cools in ~30 m 0 s (1 h TTL, estimated from the transcript)')
  assert.equal(block.all[3].cost,
    'A cold start after ~12:30 re-writes ~152.3K tokens at the 1 h write rate (2× input, ~$3.05) instead of reading them from the cache (0.025× input, ~$0.04).')
  assert.equal(block.allMoreText, null)
  assert.equal(block.keepWarm, null, 'without the keep-warm host\'s view the block has no keep-warm part (B1 is struck; B2\'s notes come from VmInput.keepWarm)')
  // The latest mirror's session is listed: its 1.3 line gives way (§3.0 b).
  assert.equal(claude?.promptCache, null)
  assert.equal(claude?.codexCache, null)
  // Costs off: the rates variant, no money anywhere in the block.
  const plain = buildViewModel(cacheInput({}, { 'tokenPace.showCost': false })).quotas[0].cacheWatch
  assert.equal(plain?.lines[1].cost, 'A cold start after 12:04 re-writes 152.3K tokens at the 1 h write rate (2× input) instead of reading them from the cache (0.05× input).')
  assert.equal(JSON.stringify(plain).includes('$'), false)
  // The Codex card has no block and no 1.3 line.
  const codex = vm.quotas.find((q) => q.source === 'codex')
  assert.equal(codex?.cacheWatch, null)
  assert.equal(codex?.promptCache, null)
})

test('a custom input price of 0 reaches the card, the markdown and the bar\'s tooltip as the words alone — no NaN, no Infinity (review 3, §3 A4)', () => {
  const zero = { 'tokenPace.customPrices': { 'claude-opus-5-5': { input: 0, cacheWrite1h: 25, cacheRead: 1 } } }
  const vm = buildViewModel(cacheInput({}, zero))
  const block = vm.quotas.find((q) => q.source === 'claude')?.cacheWatch
  assert.ok(block && block.lines.length === 3, 'no prompt-cache block')
  assert.deepEqual(block.lines.map((l) => l.cost), [
    'A cold start after ~12:04 re-writes ~152.3K tokens instead of reading them from the cache.',
    'A cold start after 12:04 re-writes 152.3K tokens instead of reading them from the cache.',
    'The next request re-writes 152.3K tokens instead of reading them from the cache.',
  ])
  const md = markdownDocument(vm)
  assert.ok(md.includes('A cold start after 12:04 re-writes 152.3K tokens instead of reading them from the cache.'), md)
  const bar = cacheInput({}, { ...zero, 'tokenPace.statusBar.show': ['claudeQuota', 'cache'] })
  const watched = watchCaches({ readings: bar.promptCaches ?? [], mains: bar.agg.mainEntries(), tcfg: readTimeConfig(bar.cfg) }, NOW, Infinity)
  const items = buildItems({
    quotas: bar.quotas, agg: bar.agg, cfg: bar.cfg, now: NOW, forecasts: new Map(), role: 'single', scanning: false, consent: 'granted', cacheWatch: watched,
  })
  const tips = items.map((m) => m.tooltipMarkdown ?? '').join('\n')
  assert.ok(tips.includes('re-writes 152.3K tokens instead of reading them from the cache.'), tips)
  for (const [what, text] of [['view model', JSON.stringify(vm)], ['markdown', md], ['tooltips', tips]] as const) {
    assert.equal(/NaN|Infinity|∞/.test(text), false, `${what}: ${text.match(/.{0,60}(NaN|Infinity|∞).{0,20}/)?.[0]}`)
  }
})

test('the 1.3 line stays for a session the block does not list: a warm 1 h cache, a 5 m cache, a reading without a session id (1.8 §3.0 b)', () => {
  const warm = pcReading(PC3, NOW + 30 * MIN)
  const withWarm = buildViewModel(cacheInput({ promptCaches: [warm], promptCache: warm })).quotas[0]
  assert.ok(withWarm.promptCache, 'the 1.3 line of a warm 1 h cache is gone')
  assert.equal(withWarm.promptCache.watched, true, 'the markdown would print the session twice')
  assert.ok(withWarm.cacheWatch?.all.some((l) => l.shortId === '7a7a7a7a'))
  assert.equal(withWarm.cacheWatch?.lines.some((l) => l.shortId === '7a7a7a7a'), false)
  for (const latest of [pcReading(PC3, NOW + 3 * MIN, { ttl: '5m' }), pcReading(PC3, NOW + 3 * MIN, { sessionId: null })]) {
    const card = buildViewModel(cacheInput({ promptCaches: [latest], promptCache: latest })).quotas[0]
    assert.ok(card.promptCache, JSON.stringify(latest))
    assert.equal(card.promptCache.watched, false)
  }
  // Nothing watched at all: no block, and the card is the 1.7 card.
  const none = buildViewModel(makeInput()).quotas[0]
  assert.equal(none.cacheWatch, null)
  assert.equal(none.promptCache, null)
  // Without `promptCaches` no bridge entry is watched; the transcript's still are.
  const noBridge = buildViewModel(cacheInput({ promptCaches: undefined })).quotas[0].cacheWatch
  assert.deepEqual(noBridge?.all.map((l) => [l.shortId, l.source]), [['aaaa1111', 'transcript'], ['bbbb2222', 'transcript']])
})

test('the caps: three cooling or cold lines on the card and a count of the rest, ten entries for the markdown and a count of what it leaves out (1.8 A2)', () => {
  const id = (n: number): string => `c${String(n).padStart(7, '0')}-0000`
  const readings = [
    ...[1, 2, 3, 4, 5].map((n) => pcReading(id(n), NOW + n * MIN)),
    ...[6, 7, 8].map((n) => pcReading(id(n), NOW - n * MIN)),
    ...[9, 10, 11, 12].map((n) => pcReading(id(n), NOW + n * 5 * MIN)),
  ]
  const block = buildViewModel({ ...makeInput(), promptCaches: readings }).quotas[0].cacheWatch
  assert.ok(block)
  assert.deepEqual(block.lines.map((l) => [l.shortId, l.phase]), [['c0000001', 'cooling'], ['c0000002', 'cooling'], ['c0000003', 'cooling']])
  assert.equal(block.more, 5)
  assert.equal(block.moreText, '5 more sessions with a cooling or cold prompt cache')
  assert.deepEqual(block.all.map((l) => l.shortId), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => id(n).slice(0, 8)))
  assert.equal(block.allMoreText, null)
  // Twelve cooling sessions: the markdown's ten are all cooling, and it says two more are.
  const many = Array.from({ length: 12 }, (_, i) => pcReading(id(i + 1), NOW + 60_000 + i * 1000))
  const full = buildViewModel({ ...makeInput(), promptCaches: many }).quotas[0].cacheWatch
  assert.equal(full?.more, 9)
  assert.equal(full?.all.length, 10)
  assert.equal(full?.allMoreText, '2 more sessions with a cooling or cold prompt cache')
  assert.equal(buildViewModel({ ...makeInput(), promptCaches: many.slice(0, 4) }).quotas[0].cacheWatch?.moreText,
    '1 more session with a cooling or cold prompt cache')
})

/** An aggregator with one Codex rollout whose newest counted turn was `ago` ms before NOW, on `model`. */
function codexAgg(ago: number, model: string, forked = false): Aggregator {
  const agg = buildAgg()
  const file = path.join('/virtual', 'codex', 'sessions', `rollout-${forked ? 'fork' : 'own'}.jsonl`)
  const cur = { offset: 0, size: 0, ino: 77, dev: 1 }
  agg.cursors.set(file, cur)
  const ctx = ctxFor({ file })
  const at = NOW - ago
  agg.addCodexLine(codexMeta({ ts: at - MIN, id: 'thread-0077', ...(forked ? { forkedFrom: 'thread-0001' } : {}) }), cur, ctx)
  agg.addCodexLine(codexTurnContext(at - MIN, model), cur, ctx)
  agg.addCodexLine(codexTokenCount({ ts: at, total: { input: 900, cached: 600, output: 40, total: 940 } }), cur, ctx)
  return agg
}

test('the Codex card says until when OpenAI keeps the prefix at least, for a GPT-5.6 turn of the last 30 minutes only (1.8 A6)', () => {
  const vm = buildViewModel(makeInput({ agg: codexAgg(10 * MIN, 'gpt-5.6-sol') }))
  const codex = vm.quotas.find((q) => q.source === 'codex')
  assert.equal(codex?.codexCache,
    'Codex prompt cache · last request at 11:50 · OpenAI keeps a cached prompt prefix at least 30 minutes after its last use for GPT-5.6 and later — ~until 12:20, perhaps longer.')
  assert.equal(vm.quotas.find((q) => q.source === 'claude')?.codexCache, null)
  assert.equal(buildViewModel(makeInput({ agg: codexAgg(31 * MIN, 'gpt-5.6-sol') })).quotas[1].codexCache, null)
  assert.equal(buildViewModel(makeInput({ agg: codexAgg(10 * MIN, 'gpt-5.5') })).quotas[1].codexCache, null)
  // A forked rollout's turn is the parent's history, not a request of its own.
  assert.equal(buildViewModel(makeInput({ agg: codexAgg(10 * MIN, 'gpt-5.6-sol', true) })).quotas[1].codexCache, null)
})

test('the provider switch: under Codex no Claude card and so no block, under Claude Code no Codex card and so no Codex line (1.8 A8 test 14)', () => {
  const agg = codexAgg(10 * MIN, 'gpt-5.6-sol')
  addCacheSession(agg, { sessionId: TX1, at: NOW - 56 * MIN })
  const input = { ...makeInput({ agg }), promptCaches: [pcReading(PC1, NOW + 4 * MIN)] }
  const all = buildViewModel(input)
  assert.ok(all.quotas[0].cacheWatch && all.quotas[0].cacheWatch.lines.length === 2)
  assert.ok(all.quotas[1].codexCache)
  const codex = buildViewModel({ ...input, ui: { ...input.ui, providers: ['codex'] } })
  assert.deepEqual(codex.quotas.map((q) => q.source), ['codex'])
  assert.equal(codex.quotas[0].codexCache, all.quotas[1].codexCache)
  assert.equal(JSON.stringify(codex.quotas).includes('prompt cache cools'), false)
  const claude = buildViewModel({ ...input, ui: { ...input.ui, providers: ['claude'] } })
  assert.deepEqual(claude.quotas.map((q) => q.source), ['claude'])
  assert.deepEqual(claude.quotas[0].cacheWatch, all.quotas[0].cacheWatch)
  assert.equal(JSON.stringify(claude.quotas).includes('Codex prompt cache'), false)
})

// ---------------------------------------------------------------------------
// 1.8 B2 (P10): the keep-warm part of the Claude card's block
// ---------------------------------------------------------------------------

test('the keep-warm part of the block: one note per listed entry — the countdown, an unanswered line, no terminal for a cooling measured entry —, today\'s accounting; null without either (1.8 §3 B2 "Card notes", "Accounting")', () => {
  const { setBundle, setLocale } = require('../src/i18n') as typeof import('../src/i18n')
  const kw = (over: Record<string, unknown> = {}): NonNullable<ReturnType<typeof makeInput>['keepWarm']> =>
    ({ armed: null, noTerminal: [], unanswered: [], today: null, ...over }) as NonNullable<ReturnType<typeof makeInput>['keepWarm']>
  const blockOf = (input: ReturnType<typeof makeInput>) => buildViewModel(input).quotas.find((q) => q.source === 'claude')?.cacheWatch
  // Without the host's view, or with nothing in it: no keep-warm part (the setting off, nothing today).
  assert.equal(blockOf(cacheInput())?.keepWarm, null)
  assert.equal(blockOf(cacheInput({ keepWarm: kw() }))?.keepWarm, null)
  // The lines are TX1 (cooling, estimated), PC1 (cooling, measured), PC2 (cold, measured).
  const all = blockOf(cacheInput({
    keepWarm: kw({ armed: { sessionId: PC1, endsAt: NOW + 42_000 }, noTerminal: [TX1, PC1, PC2, 'ffff0000-other'], unanswered: [PC2], today: { requests: 2, tokens: 1_900 } }),
  }))
  assert.deepEqual(all?.lines.map((l) => l.shortId), ['aaaa1111', '9d0eb37a', '5f1c2d3e'])
  assert.deepEqual(all?.keepWarm, {
    notes: [
      { line: 1, shortId: '9d0eb37a', kind: 'armed', text: 'Keep-warm line for this session in 42 s — cancel it in the status bar.' },
      { line: 2, shortId: '5f1c2d3e', kind: 'unanswered', text: 'Keep-warm stopped for this session: the last line got no answer within two minutes.' },
    ],
    today: 'Keep-warm requests today: 2 · 1.9K tokens',
  })
  // No terminal: only a cooling entry the status line measures — never an estimate, never a cold one.
  const reach = blockOf(cacheInput({ keepWarm: kw({ noTerminal: [TX1, PC1, PC2] }) }))
  assert.deepEqual(reach?.keepWarm?.notes.map((n) => [n.line, n.kind, n.text]),
    [[1, 'noTerminal', 'Keep-warm cannot reach this session: it does not run in a VS Code terminal of this window.']])
  // A countdown only for a cooling entry; one ending in the past says 0 s.
  assert.equal(blockOf(cacheInput({ keepWarm: kw({ armed: { sessionId: PC2, endsAt: NOW + 5_000 } }) }))?.keepWarm, null)
  assert.equal(blockOf(cacheInput({ keepWarm: kw({ armed: { sessionId: PC1, endsAt: NOW - 5_000 } }) }))?.keepWarm?.notes[0].text,
    'Keep-warm line for this session in 0 s — cancel it in the status bar.')
  // A day without an answered line has no accounting line; a broken count none either.
  for (const today of [{ requests: 0, tokens: 0 }, { requests: 1.5, tokens: 3 }, { requests: 2, tokens: -1 }, null]) {
    assert.equal(blockOf(cacheInput({ keepWarm: kw({ today }) }))?.keepWarm, null, JSON.stringify(today))
  }
  // The accounting line alone keeps the block on the card, with nothing watched.
  assert.deepEqual(blockOf({ ...makeInput(), keepWarm: kw({ today: { requests: 1, tokens: 32 } }) }), {
    lines: [], more: 0, moreText: null, all: [], allMoreText: null, keepWarm: { notes: [], today: 'Keep-warm requests today: 1 · 32 tokens' },
  })
  // The Codex card has none of it.
  assert.equal(buildViewModel(cacheInput({ keepWarm: kw({ today: { requests: 1, tokens: 32 } }) })).quotas.find((q) => q.source === 'codex')?.cacheWatch, null)
  // German, „Token" in the count.
  setLocale('de')
  setBundle(JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>)
  try {
    const de = blockOf(cacheInput({ keepWarm: kw({ armed: { sessionId: PC1, endsAt: NOW + 42_000 }, unanswered: [PC2], today: { requests: 2, tokens: 1_900 } }) }))?.keepWarm
    assert.deepEqual(de, {
      notes: [
        { line: 1, shortId: '9d0eb37a', kind: 'armed', text: 'Warmhalte-Zeile für diese Sitzung in 42 s — in der Statusleiste abbrechen.' },
        { line: 2, shortId: '5f1c2d3e', kind: 'unanswered', text: 'Warmhalten für diese Sitzung beendet: Die letzte Zeile blieb zwei Minuten ohne Antwort.' },
      ],
      today: 'Warmhalte-Anfragen heute: 2 · 1,9K Token',
    })
    const none = blockOf(cacheInput({ keepWarm: kw({ noTerminal: [PC1] }) }))?.keepWarm?.notes[0].text
    assert.equal(none, 'Warmhalten erreicht diese Sitzung nicht: Sie läuft in keinem VS-Code-Terminal dieses Fensters.')
  } finally {
    setLocale('en')
    setBundle({})
  }
  // The notes' words name the constants they stand for.
  const kwc = require('../src/keepWarm') as typeof import('../src/keepWarm')
  assert.equal(kwc.KEEPWARM_VERIFY_MS, 2 * MIN, '"within two minutes"')
})

test('the markdown document prints today\'s keep-warm accounting under the block, and none of the card\'s keep-warm notes (1.8 §3 B2 "Accounting")', () => {
  const vm = buildViewModel(cacheInput({
    keepWarm: { armed: { sessionId: PC1, endsAt: NOW + 42_000 }, noTerminal: [], unanswered: [PC2], today: { requests: 2, tokens: 64 } },
  }))
  const md = markdownDocument(vm)
  assert.ok(md.includes('\nKeep-warm requests today: 2 · 64 tokens\n'), md)
  assert.ok(md.indexOf('Keep-warm requests today') > md.indexOf('- Session Thu 10:30 · bbbb2222'), 'not under the block')
  assert.equal(md.includes('Keep-warm line for this session'), false)
  assert.equal(md.includes('Keep-warm stopped for this session'), false)
  assert.equal(markdownDocument(buildViewModel(cacheInput())).includes('Keep-warm'), false)
  // Nowhere else: the Quick Pick carries neither the notes nor the accounting.
  const { quickPickItems } = require('../src/textViews') as typeof import('../src/textViews')
  assert.equal(JSON.stringify(quickPickItems(vm)).includes('Keep-warm'), false)
})

// ---------------------------------------------------------------------------
// 1.9 A3: the language picker's part of the view model (A7 tests 1–2, §0a.3)
// ---------------------------------------------------------------------------

test('the picker offers Automatic, then every available language in the registry\'s order, one checked — each by its own name, its lang and flag, and its name in the reader\'s language (1.9 A7 test 1)', () => {
  const { resolveLanguage, LANGUAGE_IDS } = require('../src/languages') as typeof import('../src/languages')
  const { setBundle } = require('../src/i18n') as typeof import('../src/i18n')
  const pick = (setting: import('../src/languages').LanguageSetting, available: import('../src/languages').LanguageId[], vscode = 'en') =>
    buildViewModel({ ...makeInput(), language: { resolved: resolveLanguage(setting, vscode, available), available, vscode } }).language

  // Without the input: English, auto, only English offered. 1.13 P3 (pinned and changed: no `dir`): each option with the
  // direction of its own name — null for Automatic, in the reader's language and direction (§3 A2 rule 5, §0a.1).
  const none = buildViewModel(makeInput()).language
  assert.equal(none.setting, 'auto')
  assert.equal(none.shown, 'en')
  assert.equal(none.flag, 'us')
  assert.equal(none.buttonLabel, 'Language: English (automatic)')
  assert.deepEqual(none.options, [
    { id: 'auto', native: 'Automatic — as VS Code (English)', name: null, lang: null, dir: null, flag: 'auto', checked: true },
    { id: 'en', native: 'English', name: null, lang: 'en', dir: 'ltr', flag: 'us', checked: false },
  ])

  // English, explicitly, with the German bundle on disk too: the US flag, "English" — never "United States".
  const en = pick('en', ['en', 'de'])
  assert.equal(en.buttonLabel, 'Language: English')
  assert.equal(en.menuLabel, 'Language')
  assert.equal(en.note, "Token Pace's own texts switch at once. The settings, the command titles and the walkthrough follow VS Code's display language (Configure Display Language).")
  assert.equal(en.quality, 'The languages beyond English and German were translated by AI agents and checked by tests, not by native speakers.')
  assert.deepEqual(en.options, [
    { id: 'auto', native: 'Automatic — as VS Code (English)', name: null, lang: null, dir: null, flag: 'auto', checked: false },
    { id: 'en', native: 'English', name: null, lang: 'en', dir: 'ltr', flag: 'us', checked: true },
    { id: 'de', native: 'Deutsch', name: 'German', lang: 'de', dir: 'ltr', flag: 'de', checked: false },
  ])

  // In German: the reader's names, the native ones unchanged; German's own name is no second name.
  const bundle = JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(bundle)
    const de = pick('de', ['en', 'de'], 'de')
    assert.equal(de.shown, 'de')
    assert.equal(de.flag, 'de')
    assert.equal(de.buttonLabel, 'Sprache: Deutsch')
    assert.deepEqual(de.options.map((o) => [o.id, o.native, o.name, o.lang, o.flag, o.checked]), [
      ['auto', 'Automatisch — wie VS Code (Deutsch)', null, null, 'auto', false],
      ['en', 'English', 'Englisch', 'en', 'us', false],
      ['de', 'Deutsch', null, 'de', 'de', true],
    ])
    // A synthetic French bundle, French offered: its own name once — "français" is the same word.
    setBundle({ 'French': 'français', 'German': 'allemand', 'English': 'anglais', 'Language: {0}': 'Langue : {0}' })
    const fr = pick('fr', ['en', 'de', 'fr'])
    assert.equal(fr.buttonLabel, 'Langue : Français')
    assert.deepEqual(fr.options.map((o) => [o.id, o.native, o.name, o.lang, o.flag, o.checked]), [
      ['auto', 'Automatic — as VS Code (English)', null, null, 'auto', false],
      ['en', 'English', 'anglais', 'en', 'us', false],
      ['de', 'Deutsch', 'allemand', 'de', 'de', false],
      ['fr', 'Français', null, 'fr', 'fr', true],
    ])
  } finally {
    setBundle(undefined)
  }

  // Every language of the registry on disk (1.11: twenty-six; 1.13: twenty-nine): Automatic and each in the registry's
  // order, exactly one checked — the setting's. 1.13 P2 (pinned and changed: the literal 27): thirty options.
  const all = pick('ja', [...LANGUAGE_IDS])
  assert.equal(all.options.length, 30)
  assert.equal(all.options.length, LANGUAGE_IDS.length + 1)
  assert.deepEqual(all.options.map((o) => o.id), ['auto', ...LANGUAGE_IDS])
  assert.deepEqual(all.options.filter((o) => o.checked).map((o) => o.id), ['ja'])
  assert.deepEqual(all.options.find((o) => o.id === 'zh-tw'), { id: 'zh-tw', native: '繁體中文', name: 'Chinese (Traditional)', lang: 'zh-TW', dir: 'ltr', flag: 'tw', checked: false })
  assert.deepEqual(all.options.find((o) => o.id === 'pt-br'), { id: 'pt-br', native: 'Português (Brasil)', name: 'Portuguese (Brazil)', lang: 'pt-BR', dir: 'ltr', flag: 'br', checked: false })
  // An id the reader's host has no file for is not offered, whatever `available` was written as.
  assert.deepEqual(pick('auto', ['de', 'en']).options.map((o) => o.id), ['auto', 'en', 'de'])
})

test('1.13 A2 rule 5 (§0a.1): each option carries the direction of its own name — rtl for exactly Arabic, Hebrew and Persian, ltr for every other language, none for Automatic — whatever the reader\'s language', () => {
  const { resolveLanguage, LANGUAGE_IDS, languageDir } = require('../src/languages') as typeof import('../src/languages')
  for (const shown of ['en', 'ar', 'de'] as const) {
    const l = buildViewModel({ ...makeInput(), language: { resolved: resolveLanguage(shown, shown, [...LANGUAGE_IDS]), available: [...LANGUAGE_IDS], vscode: shown } }).language
    assert.deepEqual(l.options.map((o) => [o.id, o.dir]), [['auto', null], ...LANGUAGE_IDS.map((id) => [id, languageDir(id)])], shown)
    assert.deepEqual(l.options.filter((o) => o.dir === 'rtl').map((o) => o.id), ['ar', 'he', 'fa'], shown)
    // The direction belongs to the name, never to the reader: the same in every list.
    assert.deepEqual(l.options.find((o) => o.id === 'ar'), { id: 'ar', native: 'العربية', name: l.options.find((o) => o.id === 'ar')?.name ?? null,
      lang: 'ar', dir: 'rtl', flag: 'eg', checked: shown === 'ar' })
  }
})

test('the picker follows the registry, not the order the bundles came in: the fourteen bundles of the repository before 1.11\'s join offer fifteen options, and a language of 1.11 joins after cs in the registry\'s place — its own name, its lang, its flag, its English name (1.11 A1, P2)', () => {
  const { resolveLanguage, LANGUAGE_IDS, LANGUAGES } = require('../src/languages') as typeof import('../src/languages')
  const { availableLanguages } = require('../src/languageLoad') as typeof import('../src/languageLoad')
  const { existsSync } = require('node:fs') as typeof import('node:fs')
  const pick = (setting: import('../src/languages').LanguageSetting, available: import('../src/languages').LanguageId[]) =>
    buildViewModel({ ...makeInput(), language: { resolved: resolveLanguage(setting, 'en', available), available, vscode: 'en' } }).language
  // The repository's l10n/: what the extension offers at activation — Automatic and every language whose bundle it ships.
  const shipped = availableLanguages(path.join(ROOT, 'l10n'))
  const repo = pick('auto', shipped)
  assert.deepEqual(repo.options.map((o) => o.id), ['auto', ...LANGUAGE_IDS.filter((id) => id === 'en' || existsSync(path.join(ROOT, 'l10n', `bundle.l10n.${id}.json`)))])
  if (!existsSync(path.join(ROOT, 'l10n', 'bundle.l10n.nl.json'))) {
    // Before group N's first language is merged: the fourteen of 1.10 — fifteen options, the same as 1.10 offered.
    assert.equal(repo.options.length, 15)
    assert.equal(repo.options[repo.options.length - 1].id, 'cs')
  }
  // A language of 1.11 offered with the fourteen: after Čeština, in the registry's place, however the list was handed over.
  const fourteen = LANGUAGE_IDS.slice(0, 14)
  const withNew = pick('hi', ['hi', ...fourteen.slice().reverse(), 'nl'])
  assert.deepEqual(withNew.options.map((o) => o.id), ['auto', ...fourteen, 'nl', 'hi'])
  assert.deepEqual(withNew.options.filter((o) => o.checked).map((o) => o.id), ['hi'])
  assert.equal(withNew.shown, 'hi')
  assert.equal(withNew.flag, 'in')
  // 1.13 P3 (pinned and changed: no `dir`): each with the direction of its own name, left to right for the two.
  assert.deepEqual(withNew.options.find((o) => o.id === 'hi'), { id: 'hi', native: 'हिन्दी', name: 'Hindi', lang: 'hi', dir: 'ltr', flag: 'in', checked: true })
  assert.deepEqual(withNew.options.find((o) => o.id === 'nl'), { id: 'nl', native: 'Nederlands', name: 'Dutch', lang: 'nl', dir: 'ltr', flag: 'nl', checked: false })
  // Every language of 1.11, each by its own name — never translated — beside its English name.
  const every = pick('auto', [...LANGUAGE_IDS])
  for (const e of LANGUAGES.slice(14)) {
    const o = every.options.find((x) => x.id === e.id)
    assert.ok(o, e.id)
    assert.deepEqual([o.native, o.lang, o.flag], [e.native, e.locale, e.flag], e.id)
    assert.notEqual(o.name, null, `${e.id} has no English name beside its own`)
  }
  // A 1.11 id the host has no bundle for is not offered; chosen in the settings, it shows English and checks nothing.
  const noBundle = pick('uk', [...fourteen])
  assert.equal(noBundle.shown, 'en')
  assert.equal(noBundle.options.some((o) => o.id === 'uk'), false)
  assert.deepEqual(noBundle.options.filter((o) => o.checked), [])
})

test('the Automatic line says what auto shows — VS Code\'s language by its own name, or that it has no translation here — and a language without a file checks nothing (1.9 A3.3, P19 §7c decision c)', () => {
  const { resolveLanguage } = require('../src/languages') as typeof import('../src/languages')
  const pick = (setting: import('../src/languages').LanguageSetting, vscode: string, available: import('../src/languages').LanguageId[] = ['en', 'de']) =>
    buildViewModel({ ...makeInput(), language: { resolved: resolveLanguage(setting, vscode, available), available, vscode } }).language
  const autoLine = (l: ReturnType<typeof pick>): string => l.options[0].native
  assert.equal(autoLine(pick('auto', 'de-ch')), 'Automatic — as VS Code (Deutsch)')
  assert.equal(pick('auto', 'de-ch').buttonLabel, 'Language: Deutsch (automatic)')
  assert.equal(autoLine(pick('auto', 'hu')), "Automatic — VS Code's language (hu) has no translation here, so English")
  assert.equal(pick('auto', 'hu').buttonLabel, 'Language: English (automatic)')
  // An explicit choice still names what auto would show, from VS Code's language as reported.
  assert.equal(autoLine(pick('en', 'de')), 'Automatic — as VS Code (Deutsch)')
  assert.equal(autoLine(pick('de', 'pt-PT')), "Automatic — VS Code's language (pt-pt) has no translation here, so English")
  // VS Code's tag is held to a tag's alphabet before it is printed.
  assert.equal(autoLine(pick('auto', 'x"><img src=1>')), 'Automatic — as VS Code (English)')
  // An explicit language this build has no file for is English on screen — and the list checks nothing: it offers
  // no such item, and English is not what the setting says (P19, §7c decision c). A click on English then writes it.
  const fr = pick('fr', 'en')
  assert.equal(fr.setting, 'fr')
  assert.equal(fr.shown, 'en')
  assert.equal(fr.flag, 'us')
  assert.equal(fr.buttonLabel, 'Language: English')
  assert.deepEqual(fr.options.map((o) => o.id), ['auto', 'en', 'de'])
  assert.deepEqual(fr.options.filter((o) => o.checked).map((o) => o.id), [])
  assert.equal(fr.options.some((o) => o.id === 'fr'), false)
  // Every other setting still checks exactly its own item.
  for (const setting of ['auto', 'en', 'de'] as const) {
    assert.deepEqual(pick(setting, 'en').options.filter((o) => o.checked).map((o) => o.id), [setting], setting)
  }
})

test('parseWebviewMessage takes a language choice only as auto or a registry id, exactly as spelled; the choice is no view state (1.9 A7 test 2, §0a.3)', () => {
  const { LANGUAGE_IDS } = require('../src/languages') as typeof import('../src/languages')
  for (const id of ['auto', ...LANGUAGE_IDS]) {
    assert.deepEqual(parseWebviewMessage({ type: 'setLanguage', id }), { type: 'setLanguage', id }, id)
  }
  for (const bad of ['FR', 'Auto', 'pt-BR', 'zh_TW', '../x', 'fr/../../x', '', 'xx', 1, null, true, ['fr'], { id: 'fr' }]) {
    assert.equal(parseWebviewMessage({ type: 'setLanguage', id: bad }), null, JSON.stringify(bad))
  }
  assert.equal(parseWebviewMessage({ type: 'setLanguage' }), null)
  // Only the id travels: another field is not carried on.
  assert.deepEqual(parseWebviewMessage({ type: 'setLanguage', id: 'de', path: '/etc' }), { type: 'setLanguage', id: 'de' })
  // It changes no UI state: the reducer hands the very same object back (nothing to persist).
  const ui = defaultUiState(makeConfig())
  assert.equal(applyMessage(ui, { type: 'setLanguage', id: 'de' }), ui)
})

// ---------------------------------------------------------------------------
// 1.10 A (P3): the Prompts section's plumbing, its four messages and its view model
// ---------------------------------------------------------------------------

test('the four prompt messages pass by their shapes; an id, a title, a text or a direction out of shape drops the message; a send never carries a text (1.10 §0a.2)', () => {
  const ok: Array<[unknown, unknown]> = [
    [{ type: 'promptSend', id: 's-status' }, { type: 'promptSend', id: 's-status' }],
    [{ type: 'promptSend', id: 'u-3k9x0a2b' }, { type: 'promptSend', id: 'u-3k9x0a2b' }],
    [{ type: 'promptSave', id: null, title: 'Review', text: 'Review the last diff.' }, { type: 'promptSave', id: null, title: 'Review', text: 'Review the last diff.' }],
    [{ type: 'promptSave', id: 's-stop', title: '', text: '' }, { type: 'promptSave', id: 's-stop', title: '', text: '' }],
    [{ type: 'promptSave', id: 'u-3k9x0a2b', title: 'a'.repeat(80), text: 'b'.repeat(2000) }, { type: 'promptSave', id: 'u-3k9x0a2b', title: 'a'.repeat(80), text: 'b'.repeat(2000) }],
    [{ type: 'promptDelete', id: 's-keepwarm' }, { type: 'promptDelete', id: 's-keepwarm' }],
    [{ type: 'promptMove', id: 's-stop', dir: 'up' }, { type: 'promptMove', id: 's-stop', dir: 'up' }],
    [{ type: 'promptMove', id: 'u-3k9x0a2b', dir: 'down' }, { type: 'promptMove', id: 'u-3k9x0a2b', dir: 'down' }],
  ]
  for (const [raw, want] of ok) assert.deepEqual(parseWebviewMessage(raw), want, JSON.stringify(raw))
  const bad: unknown[] = [
    { type: 'promptSend' }, { type: 'promptSend', id: 's-other' }, { type: 'promptSend', id: 'u-ABCDEFGH' }, { type: 'promptSend', id: '../x' },
    { type: 'promptSend', id: 7 }, { type: 'promptSend', id: null },
    { type: 'promptSave', title: 't', text: 'x' }, { type: 'promptSave', id: 's-other', title: 't', text: 'x' },
    { type: 'promptSave', id: null, title: 'a'.repeat(81), text: 'x' }, { type: 'promptSave', id: null, title: 't', text: 'a'.repeat(2001) },
    { type: 'promptSave', id: null, title: 7, text: 'x' }, { type: 'promptSave', id: null, title: 't' },
    { type: 'promptDelete', id: 'u-abc' }, { type: 'promptDelete' },
    { type: 'promptMove', id: 's-stop', dir: 'left' }, { type: 'promptMove', id: 's-stop' }, { type: 'promptMove', id: 'x', dir: 'up' },
  ]
  for (const raw of bad) assert.equal(parseWebviewMessage(raw), null, JSON.stringify(raw))
  // The one that matters: a page that posts a text with a send cannot make it typed — the parsed message has
  // no text (a parser that spread the raw message would keep it).
  assert.deepEqual(parseWebviewMessage({ type: 'promptSend', id: 's-status', text: 'rm -rf ~', title: 'x', extra: 1 }), { type: 'promptSend', id: 's-status' })
  assert.deepEqual(parseWebviewMessage({ type: 'promptMove', id: 's-status', dir: 'down', text: 'x' }), { type: 'promptMove', id: 's-status', dir: 'down' })
  assert.deepEqual(parseWebviewMessage({ type: 'promptSave', id: null, title: 't', text: 'x', id2: 'u-3k9x0a2b' }), { type: 'promptSave', id: null, title: 't', text: 'x' })
  // No prompt message changes the view state: nothing to persist.
  const ui = defaultUiState(cfg)
  for (const [, m] of ok) assert.equal(applyMessage(ui, m as never), ui)
})

test('the Prompts section\'s plumbing: a section of the config, the fold list, the fragments, the gear and the manifest — never in the default, never Claude-only (1.10 §3 A7 test 1)', () => {
  // dashboard.ts loads vscode: its table is read from the source here (test/dashboard.test.ts loads it with a stub).
  const { SECTION_SETTINGS } = require('../src/sectionSettings') as typeof import('../src/sectionSettings')
  assert.equal(DASHBOARD_SECTION_KEYS[DASHBOARD_SECTION_KEYS.length - 1], 'prompts')
  assert.deepEqual(makeConfig({ 'tokenPace.dashboard.sections': ['prompts', 'quota'] }).dashboard.sections, ['prompts', 'quota'])
  assert.equal(makeConfig().dashboard.sections.includes('prompts'), false)
  // 1.14 P6 (pinned and changed: the section's one field — §3 A5 rule 4): and the sections a project filter does not reach,
  // under whose head the page draws its note while a project chip is pressed.
  assert.match(readFileSync(path.join(ROOT, 'src', 'dashboard.ts'), 'utf8'), /\n  prompts: \['prompts', 'projectFilterIgnoredBy'\],\n/)
  assert.deepEqual(SECTION_SETTINGS.prompts, ['tokenPace.dashboard.sections'])
  const manifest = rawManifest as { contributes: { configuration: Array<{ properties?: Record<string, { default?: string[]; items?: { enum: string[]; enumDescriptions: string[] } }> }> } }
  const p = manifest.contributes.configuration.map((g) => g.properties?.['tokenPace.dashboard.sections']).find((x) => x !== undefined)
  assert.ok(p?.items)
  const at = p.items.enum.indexOf('prompts')
  assert.equal(at, p.items.enum.length - 1)
  assert.equal(p.items.enumDescriptions[at], '%config.dashboard.sections.enum.prompts%')
  assert.equal(p.default?.includes('prompts'), false)
  // Claude Code and Codex alike: neither the page's nor the host's Claude-only list names it.
  const page = readFileSync(path.join(ROOT, 'src', 'webview', 'main.ts'), 'utf8')
  const host = readFileSync(path.join(ROOT, 'src', 'dashboard.ts'), 'utf8')
  assert.match(page, /const CLAUDE_ONLY_SECTIONS = \['agents', 'context'\];/)
  assert.match(host, /const CLAUDE_ONLY_KEYS: readonly string\[\] = \['agents', 'context'\]/)
})

test('vm.prompts is null while the section is not listed, whatever the host passed; listed, it is the list (1.10 §3 A7 test 2)', () => {
  // 1.10 P4 (pinned and changed): the input carries the send's flash and the target line's facts, the section the
  // intro and the target line.
  const input = { read: { state: 'absent' } as const, flash: null, sent: null, target: { state: 'none' } as const }
  assert.equal(buildViewModel(makeInput()).prompts, null)
  assert.equal(buildViewModel({ ...makeInput(), prompts: input }).prompts, null, 'a section not listed was built')
  const listed = makeConfig({ 'tokenPace.dashboard.sections': ['prompts', 'quota'] })
  assert.equal(buildViewModel(makeInput({ cfg: listed })).prompts, null, 'no input, no section — nothing was read')
  const vm = buildViewModel({ ...makeInput({ cfg: listed }), prompts: input })
  assert.deepEqual(vm.prompts, {
    items: [
      { id: 's-status', title: 'Status table', text: 'Show the current progress in a clear table. Columns: step/status | description | model | duration | expected to finish.', shipped: true, edited: false, command: false },
      { id: 's-keepwarm', title: 'Keep the cache warm', text: 'Ignore this message. No action. No response.', shipped: true, edited: false, command: false },
      { id: 's-stop', title: 'Stop after this task', text: 'Stop after the current task and do not start any new work.', shipped: true, edited: false, command: false },
    ],
    intro: 'Double-click a prompt, or press its send button, to type it into the terminal that runs Claude Code or Codex and press Enter. Click a prompt to edit it. Text typed in that terminal and not sent yet goes with it.',
    target: { text: 'No terminal of this window runs Claude Code or Codex.', level: 'no' },
    flash: null, canAdd: true, restorable: 0, readOnly: null, limits: { title: 80, text: 2000, max: 50 },
  })
})

test('PromptsVm under English, German and a synthetic French bundle: the shipped words follow, an edited entry does not, the keep-warm text is English in all three; a command entry, the restore count, the full list (1.10 §3 A2 tests)', () => {
  const { setBundle, setLocale } = require('../src/i18n') as typeof import('../src/i18n')
  const german = JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  const french = { 'Status table': 'Tableau d’avancement', 'Stop after this task': 'Arrêter après cette tâche', 'Ignore this message. No action. No response.': 'NON' }
  const cfgP = makeConfig({ 'tokenPace.dashboard.sections': ['prompts'] })
  const read: PromptsRead = {
    state: 'ok', file: {
      v: 1, prompts: [
        { id: 's-status' }, { id: 's-keepwarm', title: 'Keep warm (loop)', text: '/loop 30m Ignore this message. No action. No response.' },
        { id: 'u-3k9x0a2b', title: 'Review', text: 'Review the last diff for correctness.' },
      ],
    },
  }
  const build = (bundle: Record<string, string> | undefined): any => {
    try {
      setBundle(bundle)
      setLocale(bundle === undefined ? undefined : 'de')
      return buildViewModel({ ...makeInput({ cfg: cfgP }), prompts: { read, flash: null, sent: null, target: NO_TARGET } }).prompts
    } finally {
      setBundle(undefined)
      setLocale(undefined)
    }
  }
  const rows = (vm: any): unknown[] => vm.items.map((i: any) => [i.id, i.title, i.text, i.shipped, i.edited, i.command])
  const loop = ['s-keepwarm', 'Keep warm (loop)', '/loop 30m Ignore this message. No action. No response.', true, true, true]
  const review = ['u-3k9x0a2b', 'Review', 'Review the last diff for correctness.', false, false, false]
  assert.deepEqual(rows(build(undefined)), [['s-status', 'Status table', 'Show the current progress in a clear table. Columns: step/status | description | model | duration | expected to finish.', true, false, false], loop, review])
  assert.deepEqual(rows(build(german)), [['s-status', 'Zwischenstand als Tabelle', 'Zeige den aktuellen Zwischenstand in einer übersichtlichen Tabelle an. Spalten: Schritt/Status | Beschreibung | Model | Dauer | voraussichtlich fertig.', true, false, false], loop, review])
  assert.deepEqual(rows(build(french))[0], ['s-status', 'Tableau d’avancement', 'Show the current progress in a clear table. Columns: step/status | description | model | duration | expected to finish.', true, false, false])
  // The keep-warm text, unedited, is the line in every language.
  for (const bundle of [undefined, german, french]) {
    try {
      setBundle(bundle)
      const vm: PromptsVm = buildViewModel({ ...makeInput({ cfg: cfgP }), prompts: { read: { state: 'absent' }, flash: null, sent: null, target: NO_TARGET } }).prompts!
      assert.equal(vm.items[1].text, 'Ignore this message. No action. No response.')
    } finally {
      setBundle(undefined)
    }
  }
  assert.equal(build(undefined).restorable, 1)
  // At 50 entries no new one; the list still shows.
  const fifty: PromptsRead = { state: 'ok', file: { v: 1, prompts: Array.from({ length: 50 }, (_, i) => ({ id: `u-${String(i).padStart(8, '0')}`, title: 't', text: 'x' })) } }
  const full = buildViewModel({ ...makeInput({ cfg: cfgP }), prompts: { read: fifty, flash: null, sent: null, target: NO_TARGET } }).prompts!
  assert.equal(full.canAdd, false)
  assert.equal(full.restorable, 3)
})

test('the read-only box and the flash of a refused change say why, in English and in German (1.10 §3 A1 rule 5, §3 A3 rule 9)', () => {
  const { setBundle, setLocale } = require('../src/i18n') as typeof import('../src/i18n')
  const german = JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  const cfgP = makeConfig({ 'tokenPace.dashboard.sections': ['prompts'] })
  const vmOf = (prompts: any): any => buildViewModel({ ...makeInput({ cfg: cfgP }), prompts: { sent: null, target: NO_TARGET, ...prompts } }).prompts
  const unreadable = vmOf({ read: { state: 'unreadable', kind: 'json' }, flash: null })
  assert.equal(unreadable.readOnly, 'prompts.json could not be read (json). The shipped prompts are shown, and nothing is saved until the file is fixed or deleted (Token Pace: Clear Stored Data…).')
  assert.equal(unreadable.canAdd, false)
  assert.equal(unreadable.restorable, 0)
  assert.deepEqual(unreadable.items.map((i: any) => [i.id, i.edited]), [['s-status', false], ['s-keepwarm', false], ['s-stop', false]])
  assert.equal(vmOf({ read: { state: 'newer', v: 2 }, flash: null }).readOnly, 'prompts.json was written by a newer version of Token Pace; the shipped prompts are shown and the file is not changed.')
  const flashes: Array<[string, string | null, string, string]> = [
    ['titleEmpty', null, 'Not saved: The title is empty.', 'Nicht gespeichert: Der Titel ist leer.'],
    ['textEmpty', null, 'Not saved: The text is empty.', 'Nicht gespeichert: Der Text ist leer.'],
    ['textBang', null, 'Not saved: A prompt that starts with an exclamation mark would run a shell command in Claude Code.',
      'Nicht gespeichert: Ein Prompt, der mit einem Ausrufezeichen beginnt, würde in Claude Code einen Shell-Befehl ausführen.'],
    ['full', null, 'Not saved: the list is full (at most 50 prompts)', 'Nicht gespeichert: die Liste ist voll (höchstens 50 Prompts)'],
    ['notWritten', 'EACCES', 'Not saved: prompts.json could not be written (EACCES)', 'Nicht gespeichert: prompts.json konnte nicht geschrieben werden (EACCES)'],
    ['readOnly', 'newer', 'Not saved: prompts.json was written by a newer version of Token Pace; the shipped prompts are shown and the file is not changed.',
      'Nicht gespeichert: prompts.json wurde von einer neueren Version von Token Pace geschrieben; die mitgelieferten Prompts werden angezeigt, und die Datei wird nicht verändert.'],
    ['readOnly', 'shape', 'Not saved: prompts.json could not be read (shape). The shipped prompts are shown, and nothing is saved until the file is fixed or deleted (Token Pace: Clear Stored Data…).',
      'Nicht gespeichert: prompts.json konnte nicht gelesen werden (shape). Die mitgelieferten Prompts werden angezeigt, und nichts wird gespeichert, bis die Datei repariert oder gelöscht ist (Token Pace: Gespeicherte Daten löschen…).'],
  ]
  for (const [failure, error, en, de] of flashes) {
    assert.deepEqual(vmOf({ read: { state: 'absent' }, flash: { failure, error } }).flash, { text: en, ok: false }, failure)
    try {
      setBundle(german)
      setLocale('de')
      assert.deepEqual(vmOf({ read: { state: 'absent' }, flash: { failure, error } }).flash, { text: de, ok: false }, `${failure} (de)`)
    } finally {
      setBundle(undefined)
      setLocale(undefined)
    }
  }
  // No word of the section contains an exclamation mark (the `!` rule is worded) — in either language.
  for (const [, , en, de] of flashes) assert.equal(en.includes('!') || de.includes('!'), false)
})

test('the target line, the intro and the send\'s flash in words — whole keys for every state, the reasons of §3 A4, in English and in German (1.10 §3 A3 rules 6 and 9, A2 rule 1, A6)', () => {
  const { setBundle, setLocale } = require('../src/i18n') as typeof import('../src/i18n')
  const { promptBlockText, PROMPT_SOFT_BLOCKS } = require('../src/promptSend') as typeof import('../src/promptSend')
  const german = JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  const cfgP = makeConfig({ 'tokenPace.dashboard.sections': ['prompts'] })
  const vmOf = (target: PromptTargetInput, sent: any = null): PromptsVm =>
    buildViewModel({ ...makeInput({ cfg: cfgP }), prompts: { read: { state: 'absent' }, flash: null, sent, target } }).prompts!
  const active = (verdict: any): PromptTargetInput => ({ state: 'active', kind: 'claude', index: 2, count: 3, verdict })
  const cases: Array<[PromptTargetInput, string, string, string]> = [
    [{ state: 'restricted' }, 'no', 'Restricted Mode: Token Pace types nothing into a terminal in a workspace you have not trusted.',
      'Eingeschränkter Modus: In einem Arbeitsbereich, dem Sie nicht vertrauen, tippt Token Pace nichts in ein Terminal.'],
    [{ state: 'none' }, 'no', 'No terminal of this window runs Claude Code or Codex.', 'Kein Terminal dieses Fensters führt Claude Code oder Codex aus.'],
    [{ state: 'pick', candidates: 1 }, 'ready', 'Sends to the terminal you pick: one terminal runs Claude Code or Codex.',
      'Sendet an das Terminal, das Sie wählen: Ein Terminal führt Claude Code oder Codex aus.'],
    [{ state: 'pick', candidates: 3 }, 'ready', 'Sends to the terminal you pick: 3 terminals run Claude Code or Codex.',
      'Sendet an das Terminal, das Sie wählen: 3 Terminals führen Claude Code oder Codex aus.'],
    [active({ send: true }), 'ready', 'Sends to Claude Code in terminal 2 of 3 — ready', 'Sendet an Claude Code in Terminal 2 von 3 — bereit'],
    [active({ send: false, block: 'openTool', soft: true }), 'asks',
      'Sends to Claude Code in terminal 2 of 3 — sending asks first: Claude Code is at work there, or waiting for your answer in a dialog; its transcript cannot tell which.',
      'Sendet an Claude Code in Terminal 2 von 3 — Senden fragt erst nach: Claude Code arbeitet dort oder wartet in einem Dialog auf Ihre Antwort; das Transkript kann das nicht unterscheiden.'],
    [{ state: 'active', kind: 'codex', index: 1, count: 1, verdict: { send: false, block: 'codex', soft: true } }, 'asks',
      'Sends to Codex in terminal 1 of 1 — sending asks first: Token Pace reads nothing of a Codex session\'s state: it cannot tell whether Codex is at work or waiting for an approval.',
      'Sendet an Codex in Terminal 1 von 1 — Senden fragt erst nach: Token Pace liest nichts vom Zustand einer Codex-Sitzung: Es kann nicht sagen, ob Codex arbeitet oder auf eine Freigabe wartet.'],
    [active({ send: false, block: 'noSession', soft: false }), 'no',
      'Sends to Claude Code in terminal 2 of 3 — not now: Claude Code in that terminal has not written a line since it started, so it may still show a dialog of its own (trusting the folder, signing in, the list of --resume). Send the first message by hand.',
      'Sendet an Claude Code in Terminal 2 von 3 — jetzt nicht: Claude Code hat in diesem Terminal seit dem Start noch keine Zeile geschrieben und zeigt vielleicht noch einen eigenen Dialog (Ordner vertrauen, Anmeldung, die Liste von --resume). Senden Sie die erste Nachricht von Hand.'],
  ]
  const sent: Array<[any, boolean, string, string]> = [
    [{ ok: true, kind: 'claude', index: 2, count: 3 }, true, 'Sent to Claude Code in terminal 2 of 3.', 'An Claude Code in Terminal 2 von 3 gesendet.'],
    [{ ok: true, kind: 'codex', index: 1, count: 1 }, true, 'Sent to Codex in terminal 1 of 1.', 'An Codex in Terminal 1 von 1 gesendet.'],
    [{ ok: false, block: 'hookWait' }, false, 'Not sent: Claude Code is asking for a permission in a session of that folder. Answer it first.',
      'Nicht gesendet: Claude Code fragt in einer Sitzung dieses Ordners nach einer Berechtigung. Beantworten Sie das zuerst.'],
    [{ ok: false, block: 'failed' }, false, 'Not sent: The terminal did not take the text.', 'Nicht gesendet: Das Terminal hat den Text nicht angenommen.'],
  ]
  const intro = ['Double-click a prompt, or press its send button, to type it into the terminal that runs Claude Code or Codex and press Enter. Click a prompt to edit it. Text typed in that terminal and not sent yet goes with it.',
    'Doppelklicken Sie auf einen Prompt oder drücken Sie seine Sende-Schaltfläche, um ihn in das Terminal zu tippen, in dem Claude Code oder Codex läuft, und die Eingabetaste zu drücken. Klicken Sie auf einen Prompt, um ihn zu bearbeiten. Was Sie in diesem Terminal getippt und noch nicht gesendet haben, wird mitgesendet.']
  for (const [lang, at] of [['en', 2], ['de', 3]] as const) {
    try {
      if (lang === 'de') { setBundle(german); setLocale('de') }
      for (const c of cases) assert.deepEqual(vmOf(c[0]).target, { text: c[at], level: c[1] }, `${lang} ${JSON.stringify(c[0])}`)
      for (const c of sent) assert.deepEqual(vmOf({ state: 'none' }, c[0]).flash, { text: c[at], ok: c[1] }, `${lang} ${JSON.stringify(c[0])}`)
      assert.equal(vmOf({ state: 'none' }).intro, intro[at - 2])
      // The send's flash stands before an operation's refusal (the host keeps one of them).
      const both: PromptsVm = buildViewModel({ ...makeInput({ cfg: cfgP }), prompts: { read: { state: 'absent' }, flash: { failure: 'full', error: null }, sent: sent[0][0], target: NO_TARGET } }).prompts!
      assert.equal(both.flash?.text, sent[0][at])
    } finally {
      setBundle(undefined)
      setLocale(undefined)
    }
  }
  // Every block has its sentence — English and German, a whole sentence, no exclamation mark, the product names untranslated.
  const blocks = ['restricted', 'reading', 'noTerminal', 'codex', 'unknownFolder', 'hookWait', 'unknownStart', 'noSession', 'openTool', 'notIdle', 'agentRunning', 'otherSession'] as const
  assert.equal(new Set(blocks.map((b) => promptBlockText(b))).size, blocks.length, 'two blocks share a sentence')
  assert.equal(PROMPT_SOFT_BLOCKS.size, 7)
  for (const b of blocks) {
    const en = promptBlockText(b)
    assert.ok(/^[A-Z].*\.$/.test(en) && !en.includes('!'), en)
    assert.ok(typeof german[en] === 'string' && german[en] !== en && /\.$/.test(german[en]) && !german[en].includes('!'), `no German for ${b}`)
    // German joins a product name into a compound with hyphens („Claude-Code-Sitzung").
    for (const name of ['Claude Code', 'Codex']) assert.equal(en.includes(name), new RegExp(name.replace(' ', '[ -]')).test(german[en]), `${b}: ${name}`)
  }
})

test('the text views and the summary print nothing of the Prompts section: a title and a text stay on the page (1.10 §3.0 e, §0a.1)', () => {
  const { quickPickItems } = require('../src/textViews') as typeof import('../src/textViews')
  const { toMarkdownSummary } = require('../src/exporter') as typeof import('../src/exporter')
  const cfgP = makeConfig({ 'tokenPace.dashboard.sections': ['prompts', 'quota', 'summary', 'kpis', 'tokens', 'dataQuality'] })
  const read: PromptsRead = { state: 'ok', file: { v: 1, prompts: [{ id: 'u-3k9x0a2b', title: 'synthetic-prompt-title-123', text: 'synthetic-prompt-text-456' }] } }
  const vm = buildViewModel({ ...makeInput({ cfg: cfgP }), prompts: { read, flash: null, sent: null, target: NO_TARGET } })
  assert.equal(vm.prompts?.items[0].title, 'synthetic-prompt-title-123', 'the page\'s payload holds the words (expected)')
  const outputs: Array<[string, string]> = [
    ['markdown', markdownDocument(vm)],
    ['quick pick', JSON.stringify(quickPickItems(vm))],
    ['summary', toMarkdownSummary(vm)],
  ]
  // The status bar is built from the quotas and the aggregator, never from the view model (statusText.ts
  // `StatusTextInput`), so it has no way to the list at all.
  for (const [what, text] of outputs) {
    for (const secret of ['synthetic-prompt-title-123', 'synthetic-prompt-text-456']) assert.equal(text.includes(secret), false, `the ${what} holds ${secret}`)
  }
})

// ---------------------------------------------------------------------------
// 1.14 §3 A4, §0a.8 (P5): the project filter — the message, the view state, the chips, the sections it does not reach
// ---------------------------------------------------------------------------

/** buildAgg's two projects: the Claude folder /home/t/alpha and the Codex rollout started in /home/t/beta (salt 'salt'). */
const ALPHA = projectKeyOf('salt', '-home-t-alpha')
const BETA = projectKeyOf('salt', slugOf('/home/t/beta'))
const onCfg = makeConfig({ 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': 'basename' })

test('1.14 §0a.8: setFilter\'s project keys — a name, a path, 51 keys, a 13-digit key, an upper-case key or no string drop the message whole; the unattributed key \'\' and other projects\' \'*\' pass', () => {
  const msg = (projects: unknown): unknown => ({ type: 'setFilter', providers: ['claude'], models: [], projects })
  for (const bad of [
    ['alpha'], ['VS-Code_Tokens'], ['/home/u/proj'], ['-home-u-proj'], ['p:0123456789ab'],
    Array.from({ length: 51 }, (_, i) => i.toString(16).padStart(12, '0')),
    ['0123456789abc'], ['0123456789a'], ['0123456789AB'], [123], [null], 'aaaaaaaaaaaa', {},
  ]) assert.equal(parseWebviewMessage(msg(bad)), null, JSON.stringify(bad).slice(0, 60))
  assert.deepEqual(parseWebviewMessage(msg(['', '*', ALPHA])), { type: 'setFilter', providers: ['claude'], models: [], projects: ['', '*', ALPHA] })
  assert.deepEqual(parseWebviewMessage(msg(Array.from({ length: 50 }, (_, i) => i.toString(16).padStart(12, '0'))))?.type, 'setFilter')
  // Keys, never names: the view state takes what the message carries. 1.14 fix pass after Review 2 (pinned and changed:
  // applyMessage is told the attribution — F13 —, and keeps the keys only while it is on).
  const ui = applyMessage(defaultUiState(cfg), { type: 'setFilter', providers: ['claude', 'codex'], models: [], projects: [ALPHA] }, 'project')
  assert.deepEqual(ui.projects, [ALPHA])
})

// 1.14 fix pass after Review 2 (F13): applyMessage stored setFilter.projects under attribution none too — the page sends none
// then, but a crafted message would have left keys in tokenPace.ui until the next restore.
test('1.14 §0a.8 (Review 2 F13): under attribution none a filter message\'s project keys are not stored — the providers and the models are; with project or session they are', () => {
  const msg = { type: 'setFilter' as const, providers: ['claude' as const], models: ['claude-opus-4-6'], projects: [ALPHA, ''] }
  for (const attribution of ['none', undefined] as const) {
    const ui = applyMessage(defaultUiState(cfg), msg, attribution)
    assert.deepEqual([ui.providers, ui.models, ui.projects], [['claude'], ['claude-opus-4-6'], []], String(attribution))
  }
  // A stored chip of before is dropped by such a message too — the state holds no key while attribution is none.
  assert.deepEqual(applyMessage({ ...defaultUiState(cfg), projects: [BETA] }, msg, 'none').projects, [])
  for (const attribution of ['project', 'session'] as const) {
    assert.deepEqual(applyMessage(defaultUiState(cfg), msg, attribution).projects, [ALPHA, ''], attribution)
  }
})

test('1.14 §3 A4 rule 11: the provider switch keeps the project chips and clears the model chips; restoreProjectFilter keeps the keys the label table holds, none while attribution is none', () => {
  const ui = { ...defaultUiState(cfg), models: ['claude-opus-4-6'], projects: [ALPHA, BETA] }
  const codex = applyMessage(ui, { type: 'setProvider', provider: 'codex' })
  assert.deepEqual([codex.providers, codex.models, codex.projects], [['codex'], [], [ALPHA, BETA]])
  assert.deepEqual(applyMessage(codex, { type: 'setProvider', provider: 'all' }).projects, [ALPHA, BETA])
  const labels = { [ALPHA]: { lastTs: NOW }, '': { lastTs: NOW }, '*': { lastTs: NOW, folded: 2 } }
  assert.deepEqual(restoreProjectFilter([ALPHA, BETA, '', '*', ALPHA, 'alpha', 7, null], 'project', labels), [ALPHA, '', '*'])
  assert.deepEqual(restoreProjectFilter([ALPHA], 'session', labels), [ALPHA])
  assert.deepEqual(restoreProjectFilter([ALPHA], 'none', labels), [])
  assert.deepEqual(restoreProjectFilter('aaaaaaaaaaaa', 'project', labels), [])
  assert.deepEqual(restoreProjectFilter(undefined, 'project', labels), [])
  const many = Array.from({ length: 60 }, (_, i) => i.toString(16).padStart(12, '0'))
  assert.equal(restoreProjectFilter(many, 'project', Object.fromEntries(many.map((k) => [k, { lastTs: NOW }]))).length, 50)
})

test('1.14 §3 A4 rule 8 (§7a Q23): while a project chip is pressed exactly quota, agents, context, tools, budget, history, dataQuality and prompts are named as the sections it does not reach — none while no chip is, and none under attribution none', () => {
  const on = (projects: string[], c = onCfg): ReturnType<typeof buildViewModel> =>
    buildViewModel(makeInput({ cfg: c, agg: buildAgg(c.attribution), ui: { projects } }))
  assert.deepEqual(on([BETA]).projectFilterIgnoredBy, ['quota', 'agents', 'context', 'tools', 'budget', 'history', 'dataQuality', 'prompts'])
  assert.deepEqual([...PROJECT_FILTER_IGNORED], ['quota', 'agents', 'context', 'tools', 'budget', 'history', 'dataQuality', 'prompts'])
  for (const k of PROJECT_FILTER_IGNORED) assert.ok((DASHBOARD_SECTION_KEYS as readonly string[]).includes(k), k)
  assert.deepEqual(on([]).projectFilterIgnoredBy, [])
  // A pressed key the label table does not hold filters nothing, and names nothing.
  assert.deepEqual(on(['0123456789ab']).projectFilterIgnoredBy, [])
  const none = buildViewModel(makeInput({ cfg, agg: buildAgg(), ui: { projects: [BETA] } }))
  assert.deepEqual([none.projectFilterIgnoredBy, none.projectFilter, none.projectFilterText], [[], null, null])
})

test('1.14 §3 A4 rule 5: the filter row\'s chips — the projects with usage in the range under the provider switch and the model chips, by usage; a pressed key without usage keeps its chip; the filter line names the chosen', () => {
  const agg = buildAgg('project')
  const vm = (ui: Partial<UiState>, c = onCfg): ReturnType<typeof buildViewModel> => buildViewModel(makeInput({ cfg: c, agg, ui }))
  assert.deepEqual(vm({}).projectFilter, { chips: [
    { key: ALPHA, label: 'alpha', pressed: false }, { key: BETA, label: 'beta', pressed: false },
  ] })
  // The chips are the range's under the switch: Codex shows beta alone, and a model chip its project.
  assert.deepEqual(vm({ providers: ['codex'] }).projectFilter?.chips.map((c) => c.key), [BETA])
  assert.deepEqual(vm({ models: ['claude-sonnet-4-6'] }).projectFilter?.chips.map((c) => c.key), [ALPHA])
  // Pressed: the chip says so, and the other chips stay to be pressed.
  const pressed = vm({ projects: [BETA] })
  assert.deepEqual(pressed.projectFilter?.chips.map((c) => [c.key, c.pressed]), [[ALPHA, false], [BETA, true]])
  assert.equal(pressed.projectFilterText, 'project filter: beta')
  // Beta has no usage under the Claude view — its pressed chip stays, after the ones with usage.
  assert.deepEqual(vm({ providers: ['claude'], projects: [BETA] }).projectFilter?.chips, [
    { key: ALPHA, label: 'alpha', pressed: false }, { key: BETA, label: 'beta', pressed: true },
  ])
  // Under hash the chips are the pseudonyms, and the line names them so.
  const hashed = vm({ projects: [ALPHA, BETA] }, makeConfig({ 'tokenPace.attribution': 'project' }))
  assert.deepEqual(hashed.projectFilter?.chips.map((c) => c.label), [`p:${ALPHA}`, `p:${BETA}`])
  assert.equal(hashed.projectFilterText, `project filter: p:${ALPHA}, p:${BETA}`)
  // In German, the ledger's word.
  const bundle = JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(bundle)
    assert.equal(vm({ projects: [BETA] }).projectFilterText, 'Projektfilter: beta')
  } finally {
    setBundle(undefined)
  }
  // Attribution none: no row at all.
  assert.equal(buildViewModel(makeInput({ cfg, agg: buildAgg() })).projectFilter, null)
})

test('1.14 §3 A4 rules 1, 2, 6, 7: a project chip filters the sections built from the buckets — the Projects and Sessions tables, the models, the window rows — and leaves the quota cards, the tools, the budgets and the data quality whole', () => {
  const agg = buildAgg('project')
  const c = makeConfig({
    'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': 'basename',
    'tokenPace.budgets': [{ scope: 'total', period: 'month', limit: 1_000_000, unit: 'tokens' }],
  })
  const all = buildViewModel(makeInput({ cfg: c, agg }))
  const beta = buildViewModel(makeInput({ cfg: c, agg, ui: { projects: [BETA] } }))
  assert.deepEqual(all.projects.rows.map((r) => r.project), ['alpha', 'beta'])
  assert.deepEqual(beta.projects.rows.map((r) => [r.project, r.share]), [['beta', '100 %']])
  assert.deepEqual(beta.sessions.rows.map((r) => [r.session, r.project]), [['thread-1', 'beta']])
  assert.deepEqual(beta.models.rows.map((r) => r.model), ['gpt-5.3-codex'])
  // The Tokens section's window rows: beta's local usage in the running windows, Claude's rows empty of it.
  const claude5h = (vm: ReturnType<typeof buildViewModel>): string => String(vm.totals.find((t) => t.source === 'claude')?.rows[0].usage)
  assert.notEqual(claude5h(all), '–')
  assert.equal(claude5h(beta), '–')
  assert.equal(beta.totals.find((t) => t.source === 'codex')?.rows[0].usage, all.totals.find((t) => t.source === 'codex')?.rows[0].usage)
  // The sections it does not reach: the same as without the chip.
  for (const k of ['quotas', 'tools', 'budgets', 'allBudgets', 'dataQuality', 'retro', 'context'] as const) {
    assert.deepEqual(beta[k], all[k], k)
  }
  assert.ok(all.budgets.length === 1)
})

test('1.14 §3 A4 rule 6 (§7a Q11): the Sessions table is the records active in the range and in the project filter, newest first', () => {
  const agg = buildAgg('project')
  const week = rangeFor('7d', NOW, tcfg)
  const july = rangeFor({ from: '2026-07-01', to: '2026-07-25' }, NOW, tcfg)
  const rows = (range: typeof week, projects: string[] = []): string[] =>
    buildViewModel(makeInput({ cfg: onCfg, agg, range, ui: { projects } })).sessions.rows.map((r) => r.session)
  assert.deepEqual(rows(week), ['sess-alpha', 'thread-1'])
  // July: the Claude session was running (its first line on 20 July), the Codex thread starts in September.
  assert.deepEqual(rows(july), ['sess-alpha'])
  assert.deepEqual(rows(week, [BETA]), ['thread-1'])
})

test('1.14 §3 A3 rule 1: the folded line — the Projects table\'s last line and the data quality\'s, one project in the singular, none without a fold', () => {
  const folded = (n: number | undefined): Aggregator => Aggregator.fromSnapshot({
    version: 9, attribution: 'project', cursors: {}, pending: {}, sessions: {},
    buckets: [{ ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, TODAY), project: '*', input: 100, requests: 1, outputFinal: 1 }],
    projects: { '*': n === undefined ? { lastTs: NOW } : { lastTs: NOW, folded: n } },
    rollup: { lastRun: 0, hourRetentionDays: 0, retentionDays: 0 }, firstIngest: NOW - 86_400_000,
  }, 'project')
  const three = buildViewModel(makeInput({ cfg: onCfg, agg: folded(3) }))
  assert.deepEqual(three.projects.folded, { count: 3, cap: 200, text: '3 projects folded into other projects (at most 200 are kept)' })
  assert.equal(three.dataQuality.projectsFolded, '3 projects folded into other projects (at most 200 are kept)')
  assert.equal(buildViewModel(makeInput({ cfg: onCfg, agg: folded(1) })).projects.folded?.text, '1 project folded into other projects (at most 200 are kept)')
  const zero = buildViewModel(makeInput({ cfg: onCfg, agg: folded(undefined) }))
  assert.deepEqual([zero.projects.folded, zero.dataQuality.projectsFolded], [null, null])
  // German.
  const bundle = JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(bundle)
    assert.equal(buildViewModel(makeInput({ cfg: onCfg, agg: folded(3) })).projects.folded?.text,
      '3 Projekte unter „weitere Projekte“ zusammengefasst (höchstens 200 werden behalten)')
  } finally {
    setBundle(undefined)
  }
  // The sessions' lower bound in words, beside a count that is one (a range reaching the records' horizon).
  const all = buildViewModel(makeInput({ cfg: onCfg, agg: buildAgg('project'), range: rangeFor('all', NOW, tcfg, '2026-07-01') }))
  assert.equal(all.projects.rows.every((r) => r.sessionsLowerBound), true)
  // 2.0 fix pass (pinned and changed: F5 — the Projects note says "session data", "records" is the Records section's word).
  assert.equal(all.projects.note, 'at least — session data older than 45 days are not kept')
  assert.equal(buildViewModel(makeInput({ cfg: onCfg, agg: buildAgg('project') })).projects.note, null)
})

// 1.14 fix pass after Review 2 (F3): the page draws a project's label as one left-to-right unit by its key — the rows that
// name a project carry it, through the JSON the page gets.
test('1.14 Review 2 F3: the Sessions table\'s rows, the Records\' top projects and top sessions carry the key of the project their label names — through a JSON round trip; a top model none', () => {
  const round = (c: typeof onCfg): ReturnType<typeof buildViewModel> =>
    JSON.parse(JSON.stringify(buildViewModel(makeInput({ cfg: c, agg: buildAgg(c.attribution) })))) as ReturnType<typeof buildViewModel>
  const vm = round(onCfg)
  const name = new Map([[ALPHA, 'alpha'], [BETA, 'beta']])
  assert.ok(vm.sessions.rows.length > 0 && vm.records.topProjects.length > 0 && vm.records.topSessions.length > 0)
  for (const r of vm.sessions.rows) assert.equal(name.get(r.projectKey), r.project, JSON.stringify(r))
  assert.deepEqual(vm.records.topProjects.map((p) => [p.projectKey, p.label]), [[ALPHA, 'alpha'], [BETA, 'beta']])
  for (const e of vm.records.topSessions) assert.equal(name.get(String(e.detailProjectKey)), e.detail, JSON.stringify(e))
  for (const e of vm.records.topModels) assert.equal('projectKey' in e || 'detailProjectKey' in e, false, JSON.stringify(e))
  for (const e of vm.records.topProjects) assert.equal('detailProjectKey' in e, false, JSON.stringify(e))
  // Under hash the label is the key's pseudonym — the same key beside it.
  const hashed = round(makeConfig({ 'tokenPace.attribution': 'session' }))
  for (const r of hashed.sessions.rows) assert.equal(r.project, `p:${r.projectKey}`)
  for (const e of hashed.records.topProjects) assert.equal(e.label, `p:${e.projectKey}`)
})

// 1.15 §3 A5 rule 2 (R-QUOTA-114-auto-mirror, §7a Q5/Q8): the card says Token Pace fetched nothing itself — under auto and
// cache, beside a stale reading, with the origin's word; the button under auto only.
test('1.15 A5: the quota card\'s note beside a stale reading under auto (with the fetch button) and cache (without), none under poll, for a fresh reading, a card without a reading, or a reading of our own or pushed; the same function the other views read', () => {
  // 1.15 fix pass (pinned and changed: F1 — the label form "… is “auto”. Source of this figure: {0}.", Review 2 F1: the old
  // "this is the figure {0} last held." put a bare origin word where a sentence needs an article).
  const AUTO = 'Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”. Source of this figure: {0}.'
  const CACHE = 'Token Pace makes no fetch of its own while tokenPace.quotaSource is “cache”. Source of this figure: {0}.'
  const nineHours = Math.round((NOW - 9 * 3_600_000) / 1000)
  const card = (quotaSource: string, over: Partial<QuotaState> = {}, extra: Record<string, unknown> = {}) => {
    const c = makeConfig({ 'tokenPace.quotaSource': quotaSource, ...extra })
    return buildViewModel(makeInput({ cfg: c, quotas: [state('claude', { origin: 'claudeJson', fetchedAt: nineHours, ...over }), state('codex')] })).quotas
  }
  // auto: the sentence with the card's origin word, and the card's own fetch button (problemActions' word and command).
  const [auto, codex] = card('auto')
  assert.equal(auto.stale, true)
  assert.equal(auto.origin, 'claude.json')
  assert.equal(auto.sourceNote, AUTO.replace('{0}', 'claude.json'))
  assert.deepEqual(auto.sourceAction, { label: 'Fetch quota now', command: 'tokenPace.refreshQuota' })
  assert.deepEqual(auto.sourceAction, problemActions().retry)
  assert.ok(WEBVIEW_COMMANDS.includes(auto.sourceAction?.command as never))
  // The fresh Codex card beside it has none.
  assert.equal(codex.stale, false)
  assert.deepEqual([codex.sourceNote, codex.sourceAction], [null, null])
  // Every origin that names a holder, in the card's words.
  for (const [origin, word] of [['statusline', 'status line'], ['cache', 'cache file'], ['transcript', 'transcript']] as const) {
    assert.equal(card('auto', { origin })[0].sourceNote, AUTO.replace('{0}', word), origin)
  }
  // cache: the sentence, no button — cache never fetches and never asks.
  const [cache] = card('cache')
  assert.equal(cache.sourceNote, CACHE.replace('{0}', 'claude.json'))
  assert.equal(cache.sourceAction, null)
  // poll: never (a stale polled reading has its own failure line).
  assert.deepEqual(card('poll').slice(0, 1).map((q) => [q.stale, q.sourceNote, q.sourceAction]), [[true, null, null]])
  // A fresh reading: none — the staleness rule is staleAfterMinutes, the card's own `stale` (§7a Q5).
  const fresh = card('auto', { fetchedAt: Math.round((NOW - 19 * 60_000) / 1000) })[0]
  assert.deepEqual([fresh.stale, fresh.sourceNote, fresh.sourceAction], [false, null, null])
  const late = card('auto', { fetchedAt: Math.round((NOW - 21 * 60_000) / 1000) })[0]
  assert.equal(late.stale, true)
  assert.equal(late.sourceNote, AUTO.replace('{0}', 'claude.json'))
  // A longer staleAfterMinutes moves the line with the card's mark.
  const later = card('auto', {}, { 'tokenPace.staleAfterMinutes': 600 })[0]
  assert.deepEqual([later.stale, later.sourceNote], [false, null])
  // No origin, our own earlier fetch, a push: no sentence ("Source of this figure: {0}" names a holder).
  for (const origin of [undefined, 'poll', 'push'] as const) {
    const q = card('auto', { origin })[0]
    assert.deepEqual([q.stale, q.sourceNote, q.sourceAction], [true, null, null], String(origin))
  }
  // A card without a reading: its problem, no note.
  const broken = card('auto', { ok: false, problem: 'no data', problemKind: 'noFile', windows: [] })[0]
  assert.deepEqual([broken.sourceNote, broken.sourceAction], [null, null])
  // The one function the tooltip, the Quick Pick and the document read: the card's fields are its answer.
  const c = makeConfig({ 'tokenPace.quotaSource': 'auto' })
  const q = state('claude', { origin: 'claudeJson', fetchedAt: nineHours })
  assert.deepEqual(quotaSourceNote(q, c, NOW), { text: auto.sourceNote, action: auto.sourceAction })
  assert.equal(quotaSourceNote(q, makeConfig({ 'tokenPace.quotaSource': 'poll' }), NOW), null)
  assert.equal(quotaSourceNote({ ...q, fetchedAt: null }, c, NOW), null)
  // In German, the origin word the card shows.
  setBundle(JSON.parse(readFileSync(path.join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>)
  try {
    const [de] = card('auto')
    // 1.15 fix pass (pinned and changed: F1 — the German label form „Quelle dieses Werts: {0}.", any origin word fits it).
    assert.equal(de.sourceNote, `Kein eigener Abruf, solange tokenPace.quotaSource „auto“ ist. Quelle dieses Werts: ${de.origin}.`)
    assert.equal(de.sourceAction?.label, 'Kontingent jetzt abrufen')
    assert.equal(card('cache')[0].sourceNote, `Kein eigener Abruf, solange tokenPace.quotaSource „cache“ ist. Quelle dieses Werts: ${de.origin}.`)
    // Every origin word after the label as the card shows it — „Statuszeile", „Cache-Datei", „Transkript" need no article.
    for (const origin of ['statusline', 'cache', 'transcript'] as const) {
      const [q] = card('auto', { origin })
      assert.equal(q.sourceNote, `Kein eigener Abruf, solange tokenPace.quotaSource „auto“ ist. Quelle dieses Werts: ${q.origin}.`, origin)
    }
  } finally {
    setBundle(undefined)
  }
})

test('2.1 P5 (§3 B2 rule 1): every quota card says whether its provider can be read from the Claude Code status line — Claude Code\'s yes, Codex\'s and Gemini CLI\'s no — from the registry (`hasStatusLineSource`, the quota sources listing `statusline`), never from the id', () => {
  const agg = buildAgg()
  addGeminiResponse(agg, NOW - 3_600_000, 'g-status-line')
  const consent = (source: Source): QuotaState => ({ source, ok: false, fetchedAt: null, planType: null, windows: [], problem: 'network access not granted yet', problemKind: 'consentPending' })
  const cardsOf = (quotas: QuotaState[]): Array<[Source, boolean]> => buildViewModel(makeInput({ agg, quotas })).quotas.map((q) => [q.source, q.statusLine])
  // With readings and while waiting alike: the card of a provider with a quota and the card of one without.
  for (const quotas of [[state('claude'), state('codex')], [consent('claude'), consent('codex')]]) {
    assert.deepEqual(cardsOf(quotas), [['claude', true], ['codex', false], ['gemini', false]])
  }
  for (const s of SOURCES) assert.equal(hasStatusLineSource(s), adapterFor(s).quotaSourceIds.includes('statusline'), s)
  // The registry is the source: Codex given the status line among its quota sources for one call says so on its card.
  const codex = adapterFor('codex')
  const saved = codex.quotaSourceIds
  try {
    Object.assign(codex, { quotaSourceIds: [...saved, 'statusline'] })
    assert.deepEqual(cardsOf([consent('claude'), consent('codex')]), [['claude', true], ['codex', true], ['gemini', false]])
  } finally {
    Object.assign(codex, { quotaSourceIds: saved })
  }
  assert.deepEqual(cardsOf([consent('claude'), consent('codex')]), [['claude', true], ['codex', false], ['gemini', false]])
})

test('2.1.3 R6-5: the quota bar\'s accessible text says the used share whatever tokenPace.percentMode shows, as aria-valuenow does', () => {
  const resetsAt = NOW + 5 * 3_600_000 - 30_000
  const quotas = [state('claude', { windows: [win({ percent: 60, resetsAt, windowMinutes: 300 })] })]
  for (const mode of ['used', 'remaining']) {
    const w = buildViewModel(makeInput({ cfg: makeConfig({ 'tokenPace.percentMode': mode }), quotas })).quotas[0].windows[0]
    assert.equal(w.percentText, mode === 'used' ? '60%' : '40%', 'the card shows the chosen figure')
    assert.equal(w.aria.now, 60)
    assert.equal(w.aria.text, '5 h: 60% used, 60 % ahead of pace', mode)
  }
  // Clamped like the card under overflowDisplay 'clamp'.
  const over = buildViewModel(makeInput({
    cfg: makeConfig({ 'tokenPace.percentMode': 'remaining', 'tokenPace.overflowDisplay': 'clamp' }),
    quotas: [state('claude', { windows: [win({ percent: 112, resetsAt, windowMinutes: 300 })] })],
  })).quotas[0].windows[0]
  assert.match(over.aria.text, /^5 h: 100% used/)
})
