// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 2.0 P7: Gemini CLI in the views — the quota card of a provider without a quota (§3 B6), its retention sentence (B4
 * rule 5), the Gemini reader's data-quality lines (B10), the price footnote's fold (the lead's decision after P6), and
 * the export of schema 6 (B10 rule 1, F4). The worlds are the view fixtures' with one synthetic recording read by the
 * reader itself (`addGeminiResponse`).
 */

import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { SOURCES, adapterFor } from '../src/adapters'
import { Aggregator, GEMINI_SEEN_CAP } from '../src/agg'
import { CSV_COLUMNS, EXPORT_SCHEMA_VERSION, toCsv, toJson, toMarkdownSummary } from '../src/exporter'
import { listOf, setBundle, setLocale } from '../src/i18n'
import { GEMINI_CHECKED, PRICES_CHECKED_LATER } from '../src/prices'
import { full } from '../src/render'
import { markdownDocument, quickPickItems } from '../src/textViews'
import { Source } from '../src/types'
import { LATER_CHECKS_FOLD_ABOVE, buildViewModel, geminiQualityNotes, laterChecksText } from '../src/viewModel'
import { NOW, TODAY, addGeminiResponse, buildAgg, makeConfig, makeInput, timeConfig } from './fixtures/viewFixtures'
import { ROOT } from './helpers/nls'

const NO_QUOTA = 'Gemini CLI keeps no quota on this machine, and its plans count requests, not tokens — Token Pace shows no limit, no reset and no pace for it.'
const RETENTION = 'Gemini CLI deletes chat recordings after 30 days by default; usage Token Pace had not read before then is not counted.'
const HOUR = 3_600_000
/** 2.1.3 F1: the footnote's later rows under All, as the table stands — each later price commit of 2.1.3 moves it. */
const LATER_ALL = 'claude-fable-5-2 (2026-12-04), claude-mythos-5-2 (2026-12-04), claude-sonnet-5-5 (2026-12-04), claude-opus-5-5 (2026-09-24), 12 Codex models (2026-12-04), 4 Gemini models (2026-12-04), 11 Gemini models (2026-10-01)'

/** The view fixtures' Claude and Codex world, and one Gemini CLI response `ago` before NOW. */
function geminiWorld(ago: number): Aggregator {
  const agg = buildAgg()
  addGeminiResponse(agg, NOW - ago, 'g-1')
  return agg
}

// ---------------------------------------------------------------------------
// §3 B6: the quota card without a quota
// ---------------------------------------------------------------------------

test('2.0 P7 (§3 B6 rules 1, 2, 7): the Gemini CLI card is built from the capability — its title, a configured plan, the one sentence, the local estimate and the retention sentence; no window, problem, repair, freshness, page or cache line', () => {
  const cfg = makeConfig({ 'tokenPace.usagePageLinks': true, 'tokenPace.planName': { gemini: 'AI Pro' } })
  const vm = buildViewModel(makeInput({ agg: geminiWorld(HOUR), cfg }))
  assert.deepEqual(vm.quotas.map((q) => q.source), ['claude', 'codex', 'gemini'])
  const g = vm.quotas[2]
  assert.equal(g.title, 'Gemini CLI')
  assert.equal(g.noQuota, NO_QUOTA)
  assert.equal(g.retention, RETENTION)
  assert.deepEqual([g.planType, g.planSource, g.planText], ['AI Pro', 'configured', 'plan AI Pro (as configured)'])
  assert.deepEqual(g.windows, [])
  // A capability, not a fault (§3 B6 rule 2): no problem, no kind, no repair — `quotaOff` never reaches it.
  assert.deepEqual([g.problem, g.problemKind, g.problemAction, g.lastFailure, g.sourceNote, g.sourceAction], [null, null, null, null, null, null])
  assert.deepEqual([g.ageText, g.stale, g.origin, g.extra], [null, false, null, null])
  assert.deepEqual(g.freshness, { lastCheck: null, lastData: null, lastEvent: null, nextRefresh: null, snapshotAge: null })
  // §0: no usage page — even with tokenPace.usagePageLinks on.
  assert.equal(g.usagePageUrl, null)
  assert.deepEqual([g.promptCache, g.cacheWatch, g.codexCache], [null, null, null])
  // The local estimate of the last five hours, the other providers' sentence (stats.localBlock).
  assert.ok(g.localBlock, 'no local estimate for a response an hour ago')
  assert.equal(g.localBlock!.source, 'gemini')
  assert.ok(g.localBlock!.text.startsWith('Local estimate — ') && g.localBlock!.text.endsWith('Not the provider’s window; no limit is known.'), g.localBlock!.text)
  // The cards of the providers with a quota carry neither sentence.
  for (const q of vm.quotas.slice(0, 2)) assert.deepEqual([q.noQuota, q.retention], [null, null], q.title)
})

test('2.0 P7 (§3 B6 rules 6, 7): without tokens in the last five hours — an old response, or no Gemini CLI at all — the card keeps its sentence and shows no estimate; nothing counted is nothing to say', () => {
  for (const agg of [geminiWorld(2 * 24 * HOUR), buildAgg(), new Aggregator()]) {
    const g = buildViewModel(makeInput({ agg })).quotas.find((q) => q.source === 'gemini')
    assert.ok(g, 'no Gemini CLI card under All')
    assert.equal(g!.noQuota, NO_QUOTA)
    assert.equal(g!.retention, RETENTION)
    assert.equal(g!.localBlock, null)
    assert.equal(g!.problem, null)
  }
})

test('2.0 P7 (§3 B6, 1.7 F1): the card follows the provider switch, and with no quota state at all it is still the capability\'s card — never a quotaOff problem', () => {
  const agg = geminiWorld(HOUR)
  const only = (providers: Source[]): string[] => buildViewModel(makeInput({ agg, ui: { providers } })).quotas.map((q) => q.source)
  assert.deepEqual(only(['gemini']), ['gemini'])
  assert.deepEqual(only(['claude']), ['claude'])
  assert.deepEqual(only(['codex']), ['codex'])
  const bare = buildViewModel(makeInput({ agg, quotas: [] }))
  assert.deepEqual(bare.quotas.map((q) => [q.source, q.problemKind]), [['gemini', null]])
  // §3.0 (d): a world with Gemini CLI data alone — its card, no agent-tree root, no prompt-cache line.
  const solo = new Aggregator()
  addGeminiResponse(solo, NOW - HOUR, 'g-solo')
  const s = buildViewModel(makeInput({ agg: solo, quotas: [] }))
  assert.deepEqual(s.quotas.map((q) => [q.source, q.promptCache, q.cacheWatch]), [['gemini', null, null]])
  assert.equal(JSON.stringify(s.agents ?? null).includes('gemini'), false)
})

test('2.0 P7 (§3 B6 rule 4): the Quick Pick, the markdown document and the copied summary say the card\'s sentence and its retention line; the document gives it no freshness line, and "No quota reading." stands while no provider with a quota has a card', () => {
  const vm = buildViewModel(makeInput({ agg: geminiWorld(HOUR) }))
  const items = quickPickItems(vm)
  const row = items.find((i) => i.label === 'Gemini CLI')
  assert.ok(row, items.map((i) => i.label).join('\n'))
  assert.equal(row!.detail, NO_QUOTA)
  assert.equal(row!.command, undefined)
  const after = items.slice(items.indexOf(row!) + 1, items.indexOf(row!) + 3)
  assert.ok(after[0].label.startsWith('Local estimate — ') && after[0].description === 'Gemini CLI', after[0].label)
  assert.deepEqual([after[1].label, after[1].description], [RETENTION, 'Gemini CLI'])
  const md = markdownDocument(vm)
  const at = md.indexOf('### Gemini CLI')
  assert.ok(at > 0, md)
  const card = md.slice(at, md.indexOf('\n#', at + 1))
  assert.ok(card.startsWith('### Gemini CLI\n\n_' + NO_QUOTA + '_\n'), card)
  assert.ok(card.includes('\n' + RETENTION + '\n'), card)
  assert.equal(card.includes('Freshness'), false, card)
  assert.equal(md.split('Freshness — ').length - 1, 2, 'the two cards with a quota keep their freshness line')
  assert.equal(md.includes('_No quota reading._'), false)
  assert.ok(markdownDocument(buildViewModel(makeInput({ agg: geminiWorld(HOUR), quotas: [] }))).includes('_No quota reading._'))
  const summary = toMarkdownSummary(vm)
  assert.ok(summary.includes('## Gemini CLI\n\n_' + NO_QUOTA + '_\n'), summary)
  assert.ok(summary.includes('\n' + RETENTION + '\n'), summary)
})

test('2.0 fix pass (rw, F-RW-200-1): the document follows the page\'s rule — "No quota reading." stands under All while no provider with a quota has a card, and with no card at all, never above the Gemini CLI view\'s card; the Quick Pick has no such line', () => {
  const agg = geminiWorld(HOUR)
  const quotaPart = (md: string): string => md.slice(md.indexOf('## Quota'), md.indexOf('\n## ', md.indexOf('## Quota') + 1))
  for (const quotas of [undefined, []]) {
    const what = quotas ? 'no quota state' : 'Claude Code and Codex with a reading'
    const vm = buildViewModel(makeInput({ agg, ui: { providers: ['gemini'] }, ...(quotas ? { quotas } : {}) }))
    assert.equal(vm.provider, 'gemini')
    assert.deepEqual(vm.quotas.map((q) => q.source), ['gemini'], what)
    const part = quotaPart(markdownDocument(vm))
    assert.equal(part.includes('No quota reading'), false, `${what}: ${part}`)
    assert.ok(part.includes('### Gemini CLI\n\n_' + NO_QUOTA + '_\n'), `${what}: ${part}`)
    assert.equal(quickPickItems(vm).some((i) => /No quota reading/.test([i.label, i.description, i.detail].join(' '))), false, what)
  }
  // Under All with no card of a provider with a quota — the Gemini card alone —, the line stands above it, as the invitation does on the page.
  const all = quotaPart(markdownDocument(buildViewModel(makeInput({ agg, quotas: [] }))))
  assert.ok(all.startsWith('## Quota\n\n_No quota reading._\n\n### Gemini CLI\n'), all)
  // The view of a provider with a quota and no card at all keeps it (the page: no card, the invitation).
  const claude = buildViewModel(makeInput({ agg, ui: { providers: ['claude'] }, quotas: [] }))
  assert.deepEqual(claude.quotas, [])
  assert.ok(quotaPart(markdownDocument(claude)).startsWith('## Quota\n\n_No quota reading._\n'), quotaPart(markdownDocument(claude)))
})

test('2.0 P7 (§3 B6, §6): the card\'s two sentences in German, from the shipped bundle', () => {
  const de = JSON.parse(readFileSync(join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(de)
    const g = buildViewModel(makeInput({ agg: geminiWorld(HOUR) })).quotas.find((q) => q.source === 'gemini')!
    assert.equal(g.noQuota, 'Gemini CLI speichert auf diesem Rechner kein Kontingent, und seine Tarife zählen Anfragen, keine Token — Token Pace zeigt dafür kein Limit, keinen Reset und kein Tempo.')
    assert.equal(g.retention, 'Gemini CLI löscht Chat-Aufzeichnungen standardmäßig nach 30 Tagen; Nutzung, die Token Pace bis dahin nicht gelesen hatte, wird nicht gezählt.')
  } finally {
    setBundle(undefined)
  }
})

// ---------------------------------------------------------------------------
// §3 B4 rule 5, B10: the data quality
// ---------------------------------------------------------------------------

test('2.0 P7 (§3 B4 rule 5, B10): Data quality carries the retention sentence while the view shows Gemini CLI, and the Gemini reader\'s set-aside counts on any view — each line only while its count is above 0', () => {
  const agg = geminiWorld(HOUR)
  const notes = (providers?: Source[]): string[] => buildViewModel(makeInput({ agg, ...(providers ? { ui: { providers } } : {}) })).dataQuality.notes
  assert.deepEqual(notes(), [RETENTION])
  assert.deepEqual(notes(['gemini']), [RETENTION])
  assert.deepEqual(notes(['claude']), [])
  assert.deepEqual(notes(['codex']), [])
  // The reader's counts — the window's (its cold scan's added) and the files at the cap.
  assert.deepEqual(geminiQualityNotes({ totalsShort: 0, toolsDropped: 0, idsForgotten: 0, filesAtCap: 0 }), [])
  // 2.0 P9 (pinned and changed: Review 2 F7 — "this VS Code window", the quota window's word kept for the quota; a count of
  // one in the singular, its own key, a count above it through full()).
  assert.deepEqual(geminiQualityNotes({ totalsShort: 2, toolsDropped: 1, idsForgotten: 7, filesAtCap: 1 }), [
    'Since this VS Code window opened: 2 Gemini CLI responses with a recorded total below input + output, counted as recorded.',
    'Since this VS Code window opened: 1 Gemini CLI tool call without a usable name or id, not counted.',
    `1 Gemini CLI recording holds ${full(GEMINI_SEEN_CAP)} counted ids, the most kept per recording — a rewrite of it may count a forgotten id again.`,
  ])
  assert.deepEqual(geminiQualityNotes({ totalsShort: 1, toolsDropped: 1234, idsForgotten: 0, filesAtCap: 2 }), [
    'Since this VS Code window opened: 1 Gemini CLI response with a recorded total below input + output, counted as recorded.',
    `Since this VS Code window opened: ${full(1234)} Gemini CLI tool calls without a usable name or id, not counted.`,
    `2 Gemini CLI recordings hold ${full(GEMINI_SEEN_CAP)} counted ids, the most kept per recording — a rewrite of one may count a forgotten id again.`,
  ])
  // No line says "window" alone — on this page a window is the quota window.
  for (const line of geminiQualityNotes({ totalsShort: 3, toolsDropped: 3, idsForgotten: 3, filesAtCap: 3 })) {
    assert.equal(/\bthis window\b/.test(line), false, line)
  }
  // A response whose total is short of input + output: counted as recorded, said under Claude Code's view too.
  const short = buildAgg()
  addGeminiResponse(short, NOW - HOUR, 'g-short', { input: 1000, output: 200, total: 900 })
  assert.equal(short.geminiQuality().totalsShort, 1)
  const claudeView = buildViewModel(makeInput({ agg: short, ui: { providers: ['claude'] } })).dataQuality.notes
  assert.deepEqual(claudeView, ['Since this VS Code window opened: 1 Gemini CLI response with a recorded total below input + output, counted as recorded.'])
  // The text views print the lines where the page has them.
  const md = markdownDocument(buildViewModel(makeInput({ agg: short })))
  assert.ok(md.includes(`- ${RETENTION}\n`) && md.includes('- Since this VS Code window opened: 1 Gemini CLI response with'), md)
})

// 2.0 fix pass (Review 3 F4): the counts above one go through full() — held by a count with a group separator, as
// literals in the English and in the German digits (a test below 1000 cannot tell full(n) from n).
test('2.0 fix pass (Review 3 F4): the Data quality Gemini lines print a count above one in the locale\'s digits — 1234 as "1,234" in English and "1.234" under the German dictionary, the cap as "20,000" / "20.000"', () => {
  const q = { totalsShort: 1234, toolsDropped: 1234, idsForgotten: 0, filesAtCap: 1234 }
  assert.equal(GEMINI_SEEN_CAP, 20_000)
  assert.deepEqual(geminiQualityNotes(q), [
    'Since this VS Code window opened: 1,234 Gemini CLI responses with a recorded total below input + output, counted as recorded.',
    'Since this VS Code window opened: 1,234 Gemini CLI tool calls without a usable name or id, not counted.',
    '1,234 Gemini CLI recordings hold 20,000 counted ids, the most kept per recording — a rewrite of one may count a forgotten id again.',
  ])
  const de = JSON.parse(readFileSync(join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  let german: string[] = []
  try {
    setBundle(de)
    setLocale('de')
    german = geminiQualityNotes(q)
  } finally {
    setBundle(undefined)
    setLocale(undefined)
  }
  assert.deepEqual(german, [
    'Seit dem Öffnen dieses VS-Code-Fensters: 1.234 Antworten von Gemini CLI mit einer aufgezeichneten Summe unter Eingabe + Ausgabe, gezählt wie aufgezeichnet.',
    'Seit dem Öffnen dieses VS-Code-Fensters: 1.234 Tool-Aufrufe von Gemini CLI ohne verwendbaren Namen oder verwendbare ID, nicht gezählt.',
    '1.234 Aufzeichnungen von Gemini CLI enthalten 20.000 gezählte IDs, das Höchstmaß je Aufzeichnung — wird eine davon neu geschrieben, kann eine vergessene ID erneut gezählt werden.',
  ])
})

test('2.0 P7 (§3 B10): a scan worker\'s Gemini counts reach the aggregator its snapshot becomes — whole numbers ≥ 0 only', () => {
  const agg = new Aggregator()
  agg.addGeminiQuality({ totalsShort: 3, toolsDropped: 2, idsForgotten: 1, filesAtCap: 99 })
  agg.addGeminiQuality({ totalsShort: -1, toolsDropped: 1.5, idsForgotten: Number.NaN })
  agg.addGeminiQuality({ totalsShort: '4' as unknown as number })
  // filesAtCap is the cursors' — never taken from a worker's count.
  assert.deepEqual(agg.geminiQuality(), { totalsShort: 3, toolsDropped: 2, idsForgotten: 1, filesAtCap: 0 })
})

// 2.0 fix pass (Review L, the reader's repository fact): a provider without a quota (§3 B6 — the registry's `quota` false)
// has no quota sources to list, so Data quality draws no "Quota sources" line for it — before, the rows looped over every
// shown provider and Gemini CLI's empty list printed "Quota sources gemini: no source answered", a failure's words for a
// capability. The page, the Quick Pick and the markdown document draw `dataQuality.quota`, the view model's rows.
test('2.0 fix pass (Review L): Data quality lists the quota sources of the providers with a quota only — no "Quota sources gemini" line in a Gemini CLI world, under All or Gemini CLI alone; Claude Code\'s and Codex\'s lines unchanged', () => {
  assert.equal(adapterFor('gemini').quota, false)
  const withQuota = SOURCES.filter((s) => adapterFor(s).quota)
  assert.deepEqual(withQuota, ['claude', 'codex'])
  const solo = new Aggregator()
  addGeminiResponse(solo, NOW - HOUR, 'g-solo-dq')
  for (const agg of [solo, geminiWorld(HOUR)]) {
    for (const quotas of [undefined, []]) {
      const input = makeInput({ agg, ...(quotas ? { quotas } : {}) })
      const vm = buildViewModel(input)
      // Claude Code's and Codex's rows as the quota manager's table gives them; none for Gemini CLI.
      assert.deepEqual(vm.dataQuality.quota, withQuota.map((source) => ({
        source, candidates: input.candidates[source], drift: input.drift[source],
      })))
      const md = markdownDocument(vm)
      assert.equal(md.includes('Quota sources gemini'), false, md)
      assert.equal(md.includes('no source answered'), false, md)
      assert.ok(md.includes('\n- Quota sources claude: cacheFile 3 min · poll no token\n'), md)
      assert.ok(md.includes('\n- Quota sources codex: transcript 120 min\n'), md)
      assert.ok(md.includes('\n- Unrendered fields claude: spend.used.amount_minor\n'), md)
      assert.deepEqual(quickPickItems(vm).filter((i) => i.label.startsWith('Quota sources ')).map((i) => i.label), [
        'Quota sources claude: cacheFile 3 min · poll no token',
        'Quota sources codex: transcript 120 min',
      ])
      // The view of Gemini CLI alone lists no quota source at all — its card already says it keeps no quota.
      const only = buildViewModel(makeInput({ agg, ...(quotas ? { quotas } : {}), ui: { providers: ['gemini'] } }))
      assert.deepEqual(only.dataQuality.quota, [])
      const mdOnly = markdownDocument(only)
      assert.equal(mdOnly.includes('Quota sources '), false, mdOnly)
      assert.equal(quickPickItems(only).some((i) => i.label.startsWith('Quota sources ')), false)
    }
  }
})

// ---------------------------------------------------------------------------
// The price footnote's fold (the lead's decision after P6)
// ---------------------------------------------------------------------------

test('2.0 P7 (the lead\'s fold): more than three rows of one provider checked on one day are one item — the count, the provider\'s name and the day, where the first of them stood; three are named one by one', () => {
  assert.equal(LATER_CHECKS_FOLD_ABOVE, 3)
  const row = (model: string, checked: string, source: Source): { model: string; checked: string; source: Source } => ({ model, checked, source })
  const four = [row('claude-x', '2026-09-24', 'claude'), ...['a', 'b', 'c', 'd'].map((m) => row(`gemini-${m}`, '2026-10-01', 'gemini'))]
  assert.equal(laterChecksText(['claude', 'gemini'], four), 'claude-x (2026-09-24), 4 Gemini models (2026-10-01)')
  const three = four.slice(0, 4)
  assert.equal(laterChecksText(['claude', 'gemini'], three), 'claude-x (2026-09-24), gemini-a (2026-10-01), gemini-b (2026-10-01), gemini-c (2026-10-01)')
  // Per provider and day: four Gemini rows on two days stay named; four Claude rows of one day fold under Claude's name;
  // a provider the view leaves out is neither named nor counted.
  const split = ['a', 'b'].map((m) => row(`gemini-${m}`, '2026-10-01', 'gemini')).concat(['c', 'd'].map((m) => row(`gemini-${m}`, '2026-10-02', 'gemini')))
  assert.equal(laterChecksText(['gemini'], split), 'gemini-a (2026-10-01), gemini-b (2026-10-01), gemini-c (2026-10-02), gemini-d (2026-10-02)')
  const claude4 = ['1', '2', '3', '4'].map((m) => row(`claude-${m}`, '2026-09-24', 'claude'))
  assert.equal(laterChecksText(['claude', 'codex', 'gemini'], [...claude4, ...four.slice(1)]), '4 Claude models (2026-09-24), 4 Gemini models (2026-10-01)')
  assert.equal(laterChecksText(['claude'], four), 'claude-x (2026-09-24)')
  assert.equal(laterChecksText(['codex'], four), null)
  // The table as it stands: Claude Opus 5.5 by name, the eleven Gemini rows of GEMINI_CHECKED by their count — in the
  // footnote, every tooltip of the scope `both` and the markdown document alike (they all print laterChecksText).
  // 2.1.3 F1 (review R5-8, pinned and changed: the four Gemini 4 rows read on PRICES_RECHECKED fold beside them).
  assert.equal(PRICES_CHECKED_LATER.filter((r) => r.source === 'gemini' && r.checked === GEMINI_CHECKED).length, 11)
  // 2.1.3 F1 (review round 3, pinned and changed: the Codex rows read again on 2026-12-04 fold the same way).
  const vm = buildViewModel(makeInput())
  assert.equal(vm.pricing.later, LATER_ALL)
  assert.ok(markdownDocument(vm).includes(`checked later: ${LATER_ALL}.`))
  const de = JSON.parse(readFileSync(join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(de)
    assert.equal(laterChecksText(['claude', 'gemini'], four), listOf(['claude-x (2026-09-24)', '4 Gemini-Modelle (2026-10-01)']))
  } finally {
    setBundle(undefined)
  }
})

// ---------------------------------------------------------------------------
// §3 B10 rule 1, F4: the export of schema 6
// ---------------------------------------------------------------------------

test('2.0 P7 (§3 B10 rule 1, F4): schema 6 — a Gemini bucket is a row like any other, `source` gemini; the CSV keeps every column of schema 5 where it was; pricing.sources names Google\'s page', () => {
  assert.equal(EXPORT_SCHEMA_VERSION, 6)
  // Schema 5's columns, as 1.15 wrote them — a reader by position keeps working.
  assert.deepEqual([...CSV_COLUMNS], [
    'day', 'hour', 'source', 'model', 'isSub', 'tier', 'res', 'input', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead', 'output',
    'reasoning', 'requests', 'outputFinal', 'webSearch', 'costUsd', 'priced', 'listCostUsd', 'priceFrom', 'priceApproximate', 'project',
  ])
  const cfg = makeConfig()
  const tcfg = timeConfig(cfg)
  const agg = new Aggregator()
  addGeminiResponse(agg, NOW - HOUR, 'g-long', { input: 260_000, output: 1_000, cached: 10_000 }, 'gemini-2.5-pro')
  const range = { from: TODAY, to: TODAY }
  const csv = toCsv(agg, range, cfg, tcfg).split('\n')
  assert.equal(csv[0], CSV_COLUMNS.join(','))
  const cells = csv[1].split(',')
  assert.deepEqual([cells[2], cells[3], cells[5], cells[7], cells[10], cells[11]], ['gemini', 'gemini-2.5-pro', 'long', '260000', '10000', '1000'])
  const j = JSON.parse(toJson(agg, range, cfg, tcfg, NOW)) as {
    schema_version: number; buckets: Array<{ source: string; tier: string }>; pricing: { sources: string[] }
  }
  assert.equal(j.schema_version, 6)
  assert.deepEqual(j.buckets.map((b) => [b.source, b.tier]), [['gemini', 'long']])
  assert.ok(j.pricing.sources.includes('ai.google.dev'), j.pricing.sources.join())
  assert.deepEqual(j.pricing.sources.slice(-1), ['ai.google.dev'])
  // A world without Gemini CLI: no gemini row, the same header.
  const plain = toCsv(buildAgg(), { from: '2026-09-01', to: TODAY }, cfg, tcfg).split('\n')
  assert.equal(plain[0], CSV_COLUMNS.join(','))
  assert.equal(plain.slice(1).some((l) => l.split(',')[2] === 'gemini'), false)
  assert.equal(SOURCES.length, 3)
})
