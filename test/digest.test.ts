// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { DigestInput, digest } from '../src/digest'
import { setBundle } from '../src/i18n'
import { ROOT } from './helpers/nls'
import { buildViewModel } from '../src/viewModel'
import { NOW, addGeminiResponse, buildAgg, fillHistory, makeConfig, makeHistory, makeInput, state, timeConfig, win } from './fixtures/viewFixtures'
import { rangeFor } from '../src/time'
import { Aggregator } from '../src/agg'
import { CLAUDE_MAIN, CLAUDE_SUB, claudeLine, ctxFor } from './fixtures/helpers'
import { SOURCES } from '../src/adapters'

function input(over: Partial<DigestInput> = {}): DigestInput {
  return {
    kpis: [{ key: 'today', label: 'Today', value: '200', spark: [100, 100, 100, 100, 100, 100, 100, 200] }],
    models: {
      byModel: [
        { model: 'claude-opus-4-6', cost: 12.5, costShare: '62 %', usage: 900, share: '60 %' },
        { model: 'gpt-5.3-codex', cost: 3.1, costShare: '15 %', usage: 600, share: '40 %' },
      ],
    },
    cacheEconomy: [{ source: 'claude', hitRate: '91 %', hitValue: 91, savedUsd: '~$4.20' }],
    quotas: [{
      title: 'Claude Code',
      windows: [
        { label: '5 h', percent: 22, display: 'normal', verdict: { text: 'on pace' } },
        { label: '7 d', percent: 78, display: 'normal', verdict: { text: '12 % ahead of pace' } },
      ],
    }],
    unpricedModels: [],
    totals: [{ source: 'claude', title: 'Claude Code', rows: [{ label: 'Today', usage: '10K' }] }],
    showCost: true,
    ...over,
  }
}

test('the digest stays between three and five sentences', () => {
  const s = digest(input())
  assert.ok(s.length >= 3 && s.length <= 5, `got ${s.length}`)
})

test('the digest is deterministic', () => {
  assert.deepEqual(digest(input()), digest(input()))
})

test('every sentence carries a number', () => {
  for (const s of digest(input())) assert.match(s, /\d/, s)
})

test('the digest gives no advice', () => {
  const forbidden = /\b(should|try|switch to|consider|recommend|better to|you could)\b/i
  for (const s of digest(input())) assert.doesNotMatch(s, forbidden, s)
})

test('today is compared against the days before it, with the direction named', () => {
  const up = digest(input())[0]
  assert.match(up, /Today's usage is 100 % above the 7-day average \(200 vs 100 tokens per day\)\./)
  const down = digest(input({
    kpis: [{ key: 'today', label: 'Today', value: '50', spark: [100, 100, 100, 100, 100, 100, 100, 50] }],
  }))[0]
  assert.match(down, /50 % below/)
})

test('the cache rate is classified by the documented thresholds', () => {
  const rate = (v: number): string => digest(input({
    cacheEconomy: [{ source: 'claude', hitRate: `${v} %`, hitValue: v, savedUsd: '–' }],
  })).find((s) => s.startsWith('Cache hit rate')) as string
  assert.match(rate(80), /\(excellent\)/)
  assert.match(rate(79), /\(good\)/)
  assert.match(rate(50), /\(good\)/)
  assert.match(rate(49), /\(low\)/)
})

test('a provider without a denominator is left out of the cache sentence', () => {
  const s = digest(input({ cacheEconomy: [{ source: 'claude', hitRate: '–', hitValue: null, savedUsd: '–' }] }))
  assert.equal(s.find((x) => x.startsWith('Cache hit rate')), undefined)
  // 1.10 B2 D9: the other provider alone takes the one-provider sentence.
  const codexOnly = digest(input({ cacheEconomy: [
    { source: 'claude', hitRate: '–', hitValue: null, savedUsd: '–' },
    { source: 'codex', hitRate: '62 %', hitValue: 62, savedUsd: '–' },
  ] })).find((x) => x.startsWith('Cache hit rate'))
  assert.equal(codexOnly, 'Cache hit rate — Codex 62 % (good).')
})

test('the cache sentence is whole, for one provider and for two — the code joins nothing, the German writes its own (1.10 B2 D9)', () => {
  const two = [
    { source: 'claude' as const, hitRate: '91 %', hitValue: 91, savedUsd: '~$4.20' },
    { source: 'codex' as const, hitRate: '42 %', hitValue: 42, savedUsd: '–' },
  ]
  const cache = (over: Partial<DigestInput>): string | undefined => digest(input(over)).find((x) => /^Cache/.test(x))
  assert.equal(cache({}), 'Cache hit rate — Claude Code 91 % (excellent).')
  assert.equal(cache({ cacheEconomy: two }), 'Cache hit rate — Claude Code 91 % (excellent), Codex 42 % (low).')
  const bundle = JSON.parse(readFileSync(join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  assert.equal(bundle['Cache hit rate — {0}.'], undefined, 'the joined sentence is gone from the German')
  try {
    setBundle(bundle)
    assert.equal(cache({}), `Cache-Trefferquote — Claude Code 91 % (${bundle['excellent']}).`)
    assert.equal(cache({ cacheEconomy: two }), `Cache-Trefferquote — Claude Code 91 % (${bundle['excellent']}), Codex 42 % (${bundle['low']}).`)
  } finally {
    setBundle(undefined)
  }
})

test('2.0 P7 (§3 B10 rule 2, R1a-F7, §7a Q13): three providers take the third whole key — every row in the registry\'s order, none dropped, the code joining nothing; and in German; a fourth provider needs a fourth key', () => {
  const three = [
    { source: 'claude' as const, hitRate: '91 %', hitValue: 91, savedUsd: '~$4.20' },
    { source: 'codex' as const, hitRate: '42 %', hitValue: 42, savedUsd: '–' },
    { source: 'gemini' as const, hitRate: '55 %', hitValue: 55, savedUsd: '~$0.10' },
  ]
  const cache = (over: Partial<DigestInput>): string | undefined => digest(input(over)).find((x) => /^Cache/.test(x))
  assert.equal(cache({ cacheEconomy: three }), 'Cache hit rate — Claude Code 91 % (excellent), Codex 42 % (low), Gemini CLI 55 % (good).')
  // Any two of the three keep the two-row key, the one left the one-row key — a row without a rate is left out, not a slot.
  assert.equal(cache({ cacheEconomy: [three[0], { ...three[1], hitRate: '–', hitValue: null }, three[2]] }),
    'Cache hit rate — Claude Code 91 % (excellent), Gemini CLI 55 % (good).')
  assert.equal(cache({ cacheEconomy: [three[2]] }), 'Cache hit rate — Gemini CLI 55 % (good).')
  // From a view model: the cache economy's rows are the registry's, so is the sentence (the view fixtures' world plus a
  // Gemini CLI response with a cache read).
  const agg = buildAgg()
  addGeminiResponse(agg, NOW - 3_600_000, 'g-cache', { input: 10_000, output: 100, cached: 5_000 })
  const vm = buildViewModel(makeInput({ agg }))
  const line = vm.digest.find((x) => x.startsWith('Cache hit rate — '))
  assert.ok(line && /^Cache hit rate — Claude Code [^,]+, Codex [^,]+, Gemini CLI 50 % \(good\)\.$/.test(line), line)
  const bundle = JSON.parse(readFileSync(join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(bundle)
    assert.equal(cache({ cacheEconomy: three }),
      `Cache-Trefferquote — Claude Code 91 % (${bundle['excellent']}), Codex 42 % (${bundle['low']}), Gemini CLI 55 % (${bundle['good']}).`)
  } finally {
    setBundle(undefined)
  }
  // The keys are whole sentences for one, two and three rows; a fourth provider in the registry is a fourth key first.
  assert.equal(SOURCES.length, 3, 'a fourth provider: write the four-row cache sentence of digest.ts first')
})

test('unpriced models are named as the reason the cost is a lower bound', () => {
  const s = digest(input({ unpricedModels: ['claude-experimental-x'] }))
    .find((x) => x.includes('without a price'))
  assert.match(String(s), /1 model without a price on file \(claude-experimental-x\), so every cost figure here is a lower bound\./)

  // One model and several are two sentences, not one with an 's' appended.
  const two = digest(input({ unpricedModels: ['claude-experimental-x', 'gpt-unknown'] }))
    .find((x) => x.includes('without a price'))
  assert.equal(two, '2 models without a price on file (claude-experimental-x, gpt-unknown), '
    + 'so every cost figure here is a lower bound.')
})

test('the fullest window is the one reported, with its verdict', () => {
  const s = digest(input()).find((x) => x.startsWith('The fullest quota window'))
  assert.equal(s, 'The fullest quota window is Claude Code 7 d at 78 % — 12 % ahead of pace.')
})

test('a window whose reset has passed is not reported as the fullest one', () => {
  const s = digest(input({
    quotas: [{
      title: 'Claude Code',
      windows: [
        // The last reading before a reset that has already happened: still the highest
        // number on file, and no longer a statement about a window that exists.
        { label: '5 h', percent: 87, display: 'resetDue', verdict: { text: '13 % of the window still spare' } },
        { label: '7 d', percent: 40, display: 'normal', verdict: { text: 'on pace' } },
      ],
    }],
  })).find((x) => x.startsWith('The fullest quota window'))
  assert.equal(s, 'The fullest quota window is Claude Code 7 d at 40 % — on pace.')
})

test('a measuring verdict ends the fullest-window sentence at the percentage', () => {
  const s = digest(input({
    quotas: [{
      title: 'Claude Code',
      windows: [{
        label: '5 h', percent: 2, display: 'normal',
        verdict: { text: 'measuring · window just reset', measuring: true },
      }],
    }],
  })).find((x) => x.startsWith('The fullest quota window'))
  assert.equal(s, 'The fullest quota window is Claude Code 5 h at 2 %.')
  // And through a real view model: a window that has just reset measures, and the Summary
  // says so nowhere — the same rule the quota card, the tooltip and the text views apply.
  const history = makeHistory()
  fillHistory(history)
  const vm = buildViewModel(makeInput({
    history,
    quotas: [state('claude', { windows: [win({ percent: 3, resetsAt: NOW + 5 * 3_600_000 - 30_000, windowMinutes: 300 })] })],
  }))
  assert.equal(vm.quotas[0].windows[0].verdict.measuring, true)
  for (const line of vm.digest) assert.doesNotMatch(line, /measuring/)
  assert.ok(vm.digest.some((line) => line === 'The fullest quota window is Claude Code 5 h at 3 %.'), vm.digest.join('\n'))
})

test('a window without a limit has no fullness to report', () => {
  const s = digest(input({
    quotas: [{
      title: 'Codex',
      windows: [{ label: '5 h', percent: 99, display: 'unlimited', verdict: { text: 'on pace' } }],
    }],
  }))
  assert.equal(s.find((x) => x.startsWith('The fullest quota window')), undefined)
})

test('a reset-due reading of a real view model never reaches the digest', () => {
  const vm = buildViewModel(makeInput({
    quotas: [state('claude', {
      fetchedAt: Math.round((NOW - 3 * 3_600_000) / 1000),
      windows: [win({ percent: 87, resetsAt: NOW - 60_000 })],
    })],
  }))
  assert.equal(vm.quotas[0].windows[0].display, 'resetDue')
  for (const line of vm.digest) assert.doesNotMatch(line, /fullest quota window/)
})

test('without cost the digest falls back to the busiest model', () => {
  const s = digest(input({ showCost: false })).find((x) => x.includes('model in this range'))
  assert.match(String(s), /^Busiest model in this range: claude-opus-4-6 with 900 tokens, 60 % of the total\.$/)
})

test('an empty world produces no invented sentences', () => {
  const s = digest(input({
    kpis: [{ key: 'today', label: 'Today', value: '–', spark: [] }],
    models: { byModel: [] },
    cacheEconomy: [],
    quotas: [],
    unpricedModels: [],
  }))
  assert.deepEqual(s, [])
})

test('the digest of a real view model is the view model’s own summary', () => {
  const history = makeHistory()
  fillHistory(history)
  const vm = buildViewModel(makeInput({ history }))
  assert.deepEqual(vm.digest, digest(vm))
  assert.ok(vm.digest.length >= 3)
})

test('2.1.3 R6-1: the Summary\'s "Today" sentence is about today whatever range is selected — its first figure is the Today tile\'s', () => {
  const cfg = makeConfig()
  const tcfg = timeConfig(cfg)
  for (const preset of ['30d', 'yesterday', 'lastMonth'] as const) {
    const range = rangeFor(preset, NOW, tcfg, '2026-07-01')
    const vm = buildViewModel(makeInput({ cfg, range }))
    const tile = vm.kpis.find((k) => k.key === 'today')
    assert.ok(tile, 'the Today tile')
    const todayTokens = tile.value.split(' · ')[0]
    const line = vm.digest[0]
    assert.match(line, /^Today's usage is \d+ % (above|below) the 7-day average \(/, `${preset}: ${line}`)
    assert.ok(line.includes(`(${todayTokens} vs `), `${preset}: the sentence's first figure is the Today tile's ${todayTokens}: ${line}`)
    assert.deepEqual(vm.digest, digest(vm))
  }
})

test('2.1.3 R6-1: the sentence reads the Today tile\'s spark, not the usage KPI\'s (which ends at the range\'s end)', () => {
  const s = digest(input({
    kpis: [
      { key: 'usage', label: 'Usage', value: '9', spark: [1, 1, 1, 1, 1, 1, 1, 9] },
      { key: 'today', label: 'Today', value: '200', spark: [100, 100, 100, 100, 100, 100, 100, 200] },
    ],
  }))
  assert.match(s[0], /\(200 vs 100 tokens per day\)/)
})

/** 2.1.3 R6-2: one model used by the main session and a subagent, beside a second model larger than either row alone. */
function mainAndSubWorld(): Aggregator {
  const agg = new Aggregator()
  agg.cursors.set(CLAUDE_MAIN, { offset: 0, size: 0, ino: 1, dev: 1 })
  agg.cursors.set(CLAUDE_SUB, { offset: 0, size: 0, ino: 2, dev: 1 })
  let n = 0
  const add = (model: string, output: number, isSub: boolean): void => {
    agg.addClaudeLine(claudeLine({
      id: `r62-${++n}`, ts: NOW - 3600_000, model, final: true,
      usage: { input: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, output, thinking: 0 },
    }), ctxFor({ isSub, file: isSub ? CLAUDE_SUB : CLAUDE_MAIN }))
  }
  add('claude-opus-4-6', 40_000, false)
  add('claude-opus-4-6', 35_000, true)
  add('claude-sonnet-4-6', 45_000, false)
  return agg
}

test('2.1.3 R6-2: the busiest model sums its main-session and subagent rows', () => {
  const cfg = makeConfig({ 'tokenPace.showCost': false })
  const range = rangeFor('7d', NOW, timeConfig(cfg))
  const vm = buildViewModel(makeInput({ cfg, agg: mainAndSubWorld(), range }))
  assert.equal(vm.models.rows.length, 3, 'the table keeps its three rows')
  const line = vm.digest.find((x) => x.startsWith('Busiest model'))
  assert.equal(line, 'Busiest model in this range: claude-opus-4-6 with 75K tokens, 63 % of the total.')
})

test('2.1.3 R6-2: the model sentence ignores the table\'s cap and sort (tokenPace.dashboard.modelRows below the count)', () => {
  const cfg = makeConfig({ 'tokenPace.dashboard.modelRows': 1 })
  const range = rangeFor('7d', NOW, timeConfig(cfg))
  const agg = mainAndSubWorld()
  const vm = buildViewModel(makeInput({ cfg, agg, range, ui: { sort: { key: 'model', dir: 'asc' } } as never }))
  assert.deepEqual(vm.models.rows.map((r) => r.model), ['claude-opus-4-6'], 'the table shows one row')
  const line = String(vm.digest.find((x) => /model in this range/.test(x)))
  // Opus's two rows together; the main row alone was ~$1.00, 39 %.
  assert.match(line, /^Most expensive model in this range: claude-opus-4-6 at ~\$1\.88, \d+ % of the API equivalent\.$/, line)
  const whole = vm.models.byModel.find((m) => m.model === 'claude-opus-4-6')
  assert.ok(whole)
  assert.ok(line.includes(`, ${whole.costShare} of the API equivalent`), line)
  assert.notEqual(whole.costShare, '39 %')
})

test('2.1.3 R6-11: the fullest-window sentence follows tokenPace.overflowDisplay — clamped at 100 % as the card prints it', () => {
  const over = (overflowDisplay?: 'clamp' | 'actual'): string | undefined => digest(input({
    quotas: [{ title: 'Claude Code', windows: [{ label: '5 h', percent: 112, display: 'overflow', verdict: { text: 'limit reached' } }] }],
    overflowDisplay,
  })).find((x) => x.startsWith('The fullest quota window'))
  assert.equal(over('clamp'), 'The fullest quota window is Claude Code 5 h at 100 % — limit reached.')
  assert.equal(over('actual'), 'The fullest quota window is Claude Code 5 h at 112 % — limit reached.')
  assert.equal(over(), 'The fullest quota window is Claude Code 5 h at 112 % — limit reached.')
  // Through the view model: the card's figure and the sentence's agree.
  const quotas = [state('claude', { windows: [win({ percent: 112, resetsAt: NOW + 3_600_000, windowMinutes: 300 })] })]
  const vm = buildViewModel(makeInput({ cfg: makeConfig({ 'tokenPace.overflowDisplay': 'clamp' }), quotas }))
  assert.equal(vm.quotas[0].windows[0].percentText, '100%')
  const line = String(vm.digest.find((x) => x.startsWith('The fullest quota window')))
  assert.match(line, /^The fullest quota window is Claude Code 5 h at 100 %/, line)
})
