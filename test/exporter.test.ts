// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Aggregator } from '../src/agg'
import { AGENT_RETENTION_DAYS } from '../src/agentTree'
import {
  AGENTS_CSV_COLUMNS, AGENTS_FILE_SUFFIX, CSV_COLUMNS, EXPORT_SCHEMA_VERSION, PROJECT_NOTE, SESSIONS_NOTE, TOOLS_CSV_COLUMNS,
  TOOLS_FILE_SUFFIX, agentRows, agentsCsv, companionPath, toCsv, toJson, toMarkdownSummary, toolsCsv,
} from '../src/exporter'
import { agentTreeFor, buildViewModel } from '../src/viewModel'
import { AGENT_WORLD, agentNode, agentWorld, treeNodes } from './fixtures/agentWorld'
import {
  FINGERPRINT, NOW, TODAY, buildAgg, fillHistory, makeConfig, makeHistory, makeInput, state, timeConfig, win,
} from './fixtures/viewFixtures'
import { markdownDocument, projectsTableLines } from '../src/textViews'
import { projectKeyOf, slugOf } from '../src/project'
import { claudeLine, codexMeta, codexTokenCount, codexTurnContext } from './fixtures/helpers'
import { toolAgg } from './helpers/toolAgg'
import { readFileSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { join } from 'node:path'
import { setBundle, setLang, setLocale } from '../src/i18n'
import { SOURCES, SOURCE_TITLE } from '../src/adapters'
import { GEMINI_CHECKED, OPUS_5_5_CHECKED, PRICES, PRICES_AS_OF, PRICES_CHECKED_LATER, PRICES_RECHECKED, PRICE_SOURCE_PAGES } from '../src/prices'
import { Bucket, emptyBucket } from '../src/types'

const cfg = makeConfig()
const tcfg = timeConfig(cfg)
const range = { from: '2026-08-25', to: TODAY, label: 'Last 10 days', preset: 'custom' }

function csvRows(text: string): string[][] {
  return text.trim().split('\n').map((l) => l.split(','))
}

test('the CSV header is the documented column list', () => {
  const rows = csvRows(toCsv(buildAgg(), range, cfg, tcfg))
  assert.deepEqual(rows[0], [...CSV_COLUMNS])
  // 1.11 P5 (rewritten: 18 → 21 columns, §3 C4): the three price columns are appended after `priced`, so the
  // eighteen of schema 1–3 keep their positions. 1.14 P7 (pinned and changed: 21 → 22 columns, §3 A6 rule 1): `project`
  // is appended after them, so the twenty-one of schema 4 keep theirs.
  assert.equal(rows[0].length, 22)
  assert.deepEqual(rows[0].slice(0, 18), ['day', 'hour', 'source', 'model', 'isSub', 'tier', 'res', 'input', 'cacheWrite5m',
    'cacheWrite1h', 'cacheRead', 'output', 'reasoning', 'requests', 'outputFinal', 'webSearch', 'costUsd', 'priced'])
  assert.deepEqual(rows[0].slice(18), ['listCostUsd', 'priceFrom', 'priceApproximate', 'project'])
})

test('every row is one stored bucket, in calendar order', () => {
  const rows = csvRows(toCsv(buildAgg(), range, cfg, tcfg)).slice(1, -1)
  assert.ok(rows.length >= 5)
  const days = rows.map((r) => r[0])
  assert.deepEqual(days, [...days].sort())
  for (const r of rows) {
    assert.match(r[0], /^\d{4}-\d{2}-\d{2}$/)
    assert.ok(['claude', 'codex'].includes(r[2]))
    assert.ok(['h', 'd', 'm'].includes(r[6]))
  }
})

test('days without data produce no row — gaps stay gaps', () => {
  const days = new Set(csvRows(toCsv(buildAgg(), range, cfg, tcfg)).slice(1, -1).map((r) => r[0]))
  // The fixture is idle on 26 August; a zero row there would claim it measured nothing used.
  assert.equal(days.has('2026-08-26'), false)
  assert.equal(days.has('2026-08-28'), true)
})

test('the TOTAL row sums every counter and flags a partial cost', () => {
  const rows = csvRows(toCsv(buildAgg(), range, cfg, tcfg))
  const body = rows.slice(1, -1)
  const total = rows[rows.length - 1]
  assert.equal(total[0], 'TOTAL')
  for (const i of [1, 2, 3, 4, 5, 6]) assert.equal(total[i], '')
  const sumAt = (i: number): number => body.reduce((s, r) => s + Number(r[i]), 0)
  for (const i of [7, 8, 9, 10, 11, 12, 13, 14, 15]) assert.equal(Number(total[i]), sumAt(i))
  // The unpriced model makes the total a lower bound, and the column says so.
  assert.equal(total[17], 'lowerBound')
})

test('an unpriced bucket leaves the cost cell empty instead of writing zero', () => {
  const rows = csvRows(toCsv(buildAgg(), range, cfg, tcfg)).slice(1, -1)
  const unpriced = rows.find((r) => r[3] === 'claude-experimental-x')
  assert.ok(unpriced)
  assert.equal(unpriced?.[16], '')
  assert.equal(unpriced?.[17], 'none')
  const priced = rows.find((r) => r[3] === 'claude-opus-4-6')
  assert.match(String(priced?.[16]), /^\d+\.\d{6}$/)
  assert.equal(priced?.[17], 'exact')
})

test('hour buckets carry their UTC hour index and their day in the configured zone', () => {
  const rows = csvRows(toCsv(buildAgg(), range, cfg, tcfg)).slice(1, -1)
  for (const r of rows) {
    if (r[6] !== 'h') continue
    assert.match(r[1], /^\d+$/)
    // The hour index resolves back to the day the row claims.
    const hourMs = Number(r[1]) * 3_600_000
    assert.equal(new Date(hourMs).toISOString().slice(0, 10), r[0])
  }
})

test('an empty range exports a header and a TOTAL row, nothing else', () => {
  const text = toCsv(new Aggregator(), range, cfg, tcfg)
  const rows = csvRows(text)
  assert.equal(rows.length, 2)
  assert.equal(rows[1][0], 'TOTAL')
  assert.equal(rows[1][16], '0.000000')
  assert.equal(rows[1][17], '')
})

test('the JSON export states its schema, its range, its zone and its prices', () => {
  const j = JSON.parse(toJson(buildAgg(), range, cfg, tcfg))
  assert.equal(j.schema_version, EXPORT_SCHEMA_VERSION)
  assert.match(j.writer, /^token-pace\//)
  assert.deepEqual(j.range, { from: range.from, to: range.to, label: range.label, preset: 'custom' })
  assert.equal(j.timezone.zone, 'utc')
  assert.equal(j.timezone.start_of_week, 'monday')
  assert.match(j.pricing.as_of, /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(j.pricing.custom, false)
  assert.equal(j.pricing.multiplier, 1)
  assert.ok(j.notes.length >= 3)
})

/**
 * 1.13 lead fix after Review 2 (F2): a hand-picked range's label is data every outlet shares and keeps → in every
 * language (time.ts) — the clipboard summary's heading (Review 2's probe read "# Token Pace — 2026-08-05 ← 2026-09-03
 * (2026-08-05 → 2026-09-03)") and the JSON export's range.label hold → and no ← in a right-to-left language, and no
 * bidi control (§0a.3).
 */
test('1.13 lead fix after Review 2 (F2): right to left, the clipboard summary\'s heading and the JSON export\'s range.label hold a hand-picked range\'s → and no ←, and no bidi control', () => {
  const i18n = require('../src/i18n') as typeof import('../src/i18n')
  const { rangeFor } = require('../src/time') as typeof import('../src/time')
  const { BIDI_CONTROLS } = require('../src/bidi') as typeof import('../src/bidi')
  const { pseudoRtlBundle } = require('./helpers/nls') as typeof import('./helpers/nls')
  try {
    setBundle(pseudoRtlBundle())
    setLocale('ar-u-ca-gregory-nu-latn')
    setLang('ar')
    i18n.setDir('rtl')
    const custom = rangeFor({ from: '2026-08-25', to: TODAY }, NOW, tcfg)
    assert.equal(custom.label, `2026-08-25 → ${TODAY}`)
    const j = JSON.parse(toJson(buildAgg(), custom, cfg, tcfg))
    assert.deepEqual(j.range, { from: '2026-08-25', to: TODAY, label: `2026-08-25 → ${TODAY}`, preset: 'custom' })
    assert.equal(BIDI_CONTROLS.test(j.range.label), false)
    const history = makeHistory()
    fillHistory(history)
    const md = toMarkdownSummary(buildViewModel(makeInput({ history, range: custom })))
    const heading = md.split('\n')[0]
    assert.ok(heading.startsWith('# ') && heading.includes(`2026-08-25 → ${TODAY} (2026-08-25 → ${TODAY})`), heading)
    assert.equal((heading.match(/→/g) ?? []).length, 2, heading)
    assert.equal(heading.includes('←'), false, heading)
    assert.equal(BIDI_CONTROLS.test(md), false)
    assert.match(md, /كلمة/)
  } finally {
    setBundle(undefined)
    setLocale(undefined)
    setLang(undefined)
    i18n.setDir(undefined)
  }
})

test('the JSON buckets mirror the CSV rows and null out what has no price', () => {
  const j = JSON.parse(toJson(buildAgg(), range, cfg, tcfg))
  const csv = csvRows(toCsv(buildAgg(), range, cfg, tcfg)).slice(1, -1)
  assert.equal(j.buckets.length, csv.length)
  const unpriced = j.buckets.find((b: { model: string }) => b.model === 'claude-experimental-x')
  assert.equal(unpriced.costUsd, null)
  assert.equal(unpriced.priced, 'none')
  assert.equal(j.totals.lowerBound, true)
  assert.ok(j.totals.unpricedTokens > 0)
  assert.equal(typeof j.totals.usage, 'number')
})

test('session rows are exported only with attribution on, and the notes say what is in them', () => {
  const off = JSON.parse(toJson(buildAgg(), range, cfg, tcfg))
  assert.equal(off.sessions, undefined)

  const onCfg = makeConfig({ 'tokenPace.attribution': 'project' })
  const on = JSON.parse(toJson(buildAgg('project'), range, onCfg, timeConfig(onCfg)))
  assert.ok(Array.isArray(on.sessions))
  assert.ok(on.sessions.length >= 1)
  assert.ok(on.sessions[0].project)
  // 1.14 P7 (pinned and changed: "project labels as stored" → the range's sessions and the label, §3 A6 rule 1): a record
  // stores the key since 1.14, and the file writes the label its buckets carry.
  assert.ok(on.notes.includes(SESSIONS_NOTE), on.notes.join(' | '))
  // Never the working directory itself — only the label the snapshot already holds.
  assert.equal(JSON.stringify(on).includes('/home/t/'), false)
})

test('a field with a comma is quoted, and decimals use a dot', () => {
  const custom = makeConfig({ 'tokenPace.pricing.multiplier': 0.5 })
  const text = toCsv(buildAgg(), range, custom, tcfg)
  assert.equal(text.includes(';'), false)
  for (const line of text.trim().split('\n').slice(1)) {
    const cost = line.split(',')[16]
    if (cost) assert.match(cost, /^\d+\.\d+$/)
  }
})

test('the markdown summary keeps the windows, the totals and the markers', () => {
  const vm = buildViewModel(makeInput())
  const md = toMarkdownSummary(vm)
  for (const q of vm.quotas) {
    assert.ok(md.includes(q.title), q.title)
    for (const w of q.windows) assert.ok(md.includes(`| ${w.label} |`), w.label)
  }
  for (const t of vm.totals) {
    for (const r of t.rows) assert.ok(md.includes(`| ${r.label} |`), r.label)
  }
  // The honesty markers have to survive the trip to the clipboard.
  assert.ok(md.includes('~$'))
  assert.ok(md.includes('lower bound'))
  assert.ok(md.includes('~ = estimate'))
  assert.ok(md.includes('hypothetical'))
})

test('the clipboard summary prints no measuring sentence and describes the gaps as they are drawn', () => {
  // A window that has just reset: the verdict measures. The pace cell is the absence marker,
  // as in the tooltip and the text views — never "measuring · window just reset".
  const history = makeHistory()
  const then = NOW - 4 * 3_600_000
  // One reading four hours ago, then two hours of silence, then the last two hours every 15 min.
  history.add(state('claude', { fetchedAt: Math.round(then / 1000), windows: [win({ percent: 10 })] }), FINGERPRINT, then)
  fillHistory(history)
  const vm = buildViewModel(makeInput({
    history,
    quotas: [state('claude', { windows: [win({ percent: 3, resetsAt: NOW + 5 * 3_600_000 - 30_000, windowMinutes: 300 })] })],
  }))
  assert.equal(vm.quotas[0].windows[0].verdict.measuring, true)
  const md = toMarkdownSummary(vm)
  assert.equal(/measuring|reading over|just reset/.test(md), false, md)
  assert.ok(md.includes('| 5 h | 3% | 0 % | – |'), md)
  // The gap footnote says what the sparkline does with a hole: bridged without a reset inside,
  // open across one — not the "drawn broken" of the old one-notch-per-reading line.
  assert.ok(vm.quotas.some((q) => q.windows.some((w) => w.gaps > 0)), 'the fixture has a gap')
  assert.match(md, /gap\(s\) in the last 24 h; a hole with no reset inside it is bridged by a dashed line, a hole across a reset stays open\./)
  assert.equal(md.includes('drawn broken'), false)
})

test('the clipboard summary says the failed attempt under the provider\'s heading, as the markdown document does (1.7 P4b)', () => {
  const failed = state('claude', {
    fetchedAt: Math.round((NOW - 2 * 3_600_000) / 1000), nextAttemptAt: NOW + 72 * 60_000,
    lastFailure: { at: NOW - 20 * 60_000, problem: 'HTTP 429 — backing off before the next attempt', kind: 'retry' },
  })
  const vm = buildViewModel(makeInput({ quotas: [failed, state('codex')] }))
  const sentence = 'Last attempt at 11:40 failed: HTTP 429 — backing off before the next attempt · next attempt in 1h12m'
  assert.equal(vm.quotas[0].lastFailure, sentence)
  const lines = toMarkdownSummary(vm).split('\n')
  const head = lines.findIndex((l) => l.startsWith('## Claude Code'))
  assert.ok(head >= 0, lines.join('\n'))
  assert.deepEqual(lines.slice(head + 1, head + 4), ['', `_${sentence}_`, ''])
  assert.equal(lines.filter((l) => l.includes('Last attempt at')).length, 1)
  // The line the markdown document prints, word for word.
  assert.ok(markdownDocument(vm).split('\n').includes(`_${sentence}_`))
  // A pipe or a backslash in a borrowed reason cannot break out of the line.
  const odd = buildViewModel(makeInput({ quotas: [state('claude', { ...failed, lastFailure: { ...failed.lastFailure!, problem: 'a|b\\c' } })] }))
  assert.ok(toMarkdownSummary(odd).includes('_Last attempt at 11:40 failed: a\\|b\\\\c · next attempt in 1h12m_'), toMarkdownSummary(odd))
  // Without a failure, or with a permanent cause beside the reading, not a word of one.
  assert.equal(toMarkdownSummary(buildViewModel(makeInput())).includes('Last attempt'), false)
  const permanent = buildViewModel(makeInput({ quotas: [state('claude', { ...failed,
    lastFailure: { at: NOW - 20 * 60_000, problem: 'credentials rejected — sign in to Claude Code again', kind: 'unauthorized' } })] }))
  assert.equal(toMarkdownSummary(permanent).includes('Last attempt'), false)
  assert.equal(toMarkdownSummary(permanent).includes('credentials rejected'), false)
})

test('the clipboard summary keeps a configured plan name marked as configured', () => {
  const provided = toMarkdownSummary(buildViewModel(makeInput()))
  assert.ok(provided.includes('plan max20'), provided.slice(0, 200))
  assert.equal(provided.includes('as configured'), false)

  const configured = toMarkdownSummary(buildViewModel(makeInput({
    cfg: makeConfig({ 'tokenPace.planName': { claude: 'Max 20x' } }),
    quotas: [state('claude', { planType: null })],
  })))
  assert.ok(configured.includes('plan Max 20x (as configured)'), configured.slice(0, 200))
})

test('the clipboard summary carries the local estimate with its caveat, or not at all', () => {
  const vm = buildViewModel(makeInput({
    quotas: [state('claude', { ok: false, problem: 'no token', problemKind: 'noToken', windows: [] })],
  }))
  const text = vm.quotas[0].localBlock?.text
  assert.ok(text)
  const md = toMarkdownSummary(vm)
  assert.ok(md.includes(text), md)
  // Pasted into a chat it must still say what it is not — the caveat travels with the number.
  assert.ok(md.includes('no limit is known'), md)

  // With a real window there is no local figure to confuse it with.
  assert.equal(toMarkdownSummary(buildViewModel(makeInput())).includes('Local estimate'), false)
})

// ---------------------------------------------------------------------------
// Tool calls
// ---------------------------------------------------------------------------

test('the tool table is its own CSV, one row per day, provider, model and name', () => {
  const t = toolAgg(NOW)
  const rows = csvRows(toolsCsv(t.agg, { from: t.range.from, to: t.range.to }))
  assert.deepEqual(rows[0], [...TOOLS_CSV_COLUMNS])
  const body = rows.slice(1, -1)
  // Two groups on the first day, three Claude groups and the Codex call on the second: a
  // name is counted per model, so `Bash` on two models is two rows, never one.
  assert.equal(body.length, 6)
  for (const r of body) {
    assert.match(r[0], /^\d{4}-\d{2}-\d{2}$/)
    assert.ok(['claude', 'codex'].includes(r[1]))
    assert.match(r[4], /^\d+$/)
  }
  const total = rows[rows.length - 1]
  assert.equal(total[0], 'TOTAL')
  assert.equal(Number(total[4]), body.reduce((s, r) => s + Number(r[4]), 0))
  assert.equal(Number(total[4]), 7)
  // The bucket CSV keeps its own columns — a tool number on a bucket row would be a guess.
  assert.equal(CSV_COLUMNS.some((c) => c.includes('tool')), false)
})

test('a range with no tool call still exports a header and a zero total', () => {
  const rows = csvRows(toolsCsv(new Aggregator(), range))
  assert.equal(rows.length, 2)
  assert.deepEqual(rows[0], [...TOOLS_CSV_COLUMNS])
  assert.deepEqual(rows[1], ['TOTAL', '', '', '', '0'])
})

test('the tools CSV keeps a day outside the range out of the file', () => {
  const t = toolAgg(NOW)
  const rows = csvRows(toolsCsv(t.agg, { from: t.days[1], to: t.days[1] })).slice(1, -1)
  assert.equal(rows.every((r) => r[0] === t.days[1]), true)
  assert.equal(rows.length, 4)
})

test('the JSON export carries the tool table and says what it does not contain', () => {
  const t = toolAgg(NOW)
  const j = JSON.parse(toJson(t.agg, { from: t.range.from, to: t.range.to }, cfg, tcfg))
  assert.equal(j.tools.length, 6)
  assert.equal(j.toolsTruncated, false)
  const read = j.tools.filter((x: { tool: string }) => x.tool === 'Read')
  assert.equal(read.reduce((s: number, x: { calls: number }) => s + x.calls, 0), 3)
  assert.deepEqual(Object.keys(j.tools[0]).sort(), ['calls', 'day', 'model', 'source', 'tool'])
  // Names only: no input, no result, no argument of a call anywhere in the file.
  assert.ok(j.notes.some((n: string) => n.includes('names only, never inputs or results')), j.notes.join(' | '))
  // An install that never counted a tool exports the field as an empty list, not as absent.
  const empty = JSON.parse(toJson(buildAgg(), range, cfg, tcfg))
  assert.deepEqual(empty.tools, [])
  assert.equal(empty.toolsTruncated, false)
})

test('the clipboard summary carries every budget with the sentence that qualifies it', () => {
  const vm = buildViewModel(makeInput({
    agg: buildAgg(),
    cfg: makeConfig({
      'tokenPace.budgets': [
        { scope: 'total', period: 'month', unit: 'usd', limit: 20 },
        { scope: 'claude', period: 'day', unit: 'tokens', limit: 5_000_000 },
      ],
    }),
  }))
  const md = toMarkdownSummary(vm)
  assert.ok(md.includes('## Budgets'), md)
  // Word for word the sentence the panel shows; a pasted summary may not reword a limit.
  for (const b of vm.budgets) assert.ok(md.includes(b.text), b.text)
  assert.ok(md.includes('not a bill'), md)

  // Nothing configured, no heading — never an empty section suggesting a budget exists.
  assert.equal(toMarkdownSummary(buildViewModel(makeInput({ agg: buildAgg() }))).includes('## Budgets'), false)
})

// ---------------------------------------------------------------------------
// 1.6 O2: the agents — schema 3, agents[] and the agents file
// ---------------------------------------------------------------------------

/** The Agents world's day, and the view model's clock the world was written against. */
const WORLD_DAY = { from: '2026-09-01', to: TODAY }

/** An agent row's JSON keys, in the order the export writes them — the spec's list (1.6 §3 O2). */
const AGENT_KEYS = [
  'agentId', 'sessionId', 'workflowId', 'type', 'model', 'models', 'effort', 'state', 'derived', 'outcome',
  'outcomeStatus', 'attempt', 'firstTs', 'lastTs', 'requests', 'outputFinal', 'input', 'cacheWrite5m',
  'cacheWrite1h', 'cacheRead', 'output', 'reasoning', 'usage', 'toolCalls', 'toolErrors', 'spawnedBy', 'report',
]

test('the JSON export carries agents[] (schema 3 on): the documented fields, and the note that says what they are', () => {
  // 1.11 P5 (rewritten: schema 3 → 4, §3 C4): 1.11 added the price fields; agents[] is as schema 3 wrote it.
  // 1.14 P7 (pinned and changed: schema 4 → 5, §3 A6): 1.14 added the project fields; agents[] is still schema 3's.
  // 2.0 P7 (pinned and changed: schema 5 → 6, §3 B10 rule 1, §7a Q5 — no field added: `source` may be gemini, `tier` long).
  assert.equal(EXPORT_SCHEMA_VERSION, 6)
  const { agg } = agentWorld()
  const j = JSON.parse(toJson(agg, WORLD_DAY, cfg, tcfg, NOW))
  // 2.0 P7 (pinned and changed: schema 5 → 6, §3 B10 rule 1, §7a Q5 — no field added: `source` may be gemini, `tier` long).
  assert.equal(j.schema_version, 6)
  // Everything version 2 carried is still there.
  for (const k of ['range', 'timezone', 'pricing', 'totals', 'buckets', 'tools', 'toolsTruncated', 'notes']) assert.ok(k in j, k)
  assert.ok(Array.isArray(j.agents) && j.agents.length > 0)
  for (const a of j.agents) assert.deepEqual(Object.keys(a), AGENT_KEYS)
  // The agents file's columns are the same fields, the report as three.
  assert.deepEqual([...AGENTS_CSV_COLUMNS], [
    ...AGENT_KEYS.filter((k) => k !== 'report'), 'reportTokens', 'reportDurationMs', 'reportToolUses',
  ])
  // §7a Q14, word for word, with the retention the tables keep.
  assert.ok(j.notes.includes('agents[] holds the agent records whose activity overlaps the exported range\'s days, within the '
    + `agent tables' ${AGENT_RETENTION_DAYS}-day retention; ids, names and counts only — never a path, a description or a prompt`),
  j.notes.join(' | '))
  // And that an agent's tokens are the isSub buckets' own, never to be added to them.
  assert.ok(j.notes.some((n: string) => n.includes('never added') && n.includes('isSub')), j.notes.join(' | '))
  // An install without agents exports the field as an empty list, not as absent.
  assert.deepEqual(JSON.parse(toJson(buildAgg(), range, cfg, tcfg, NOW)).agents, [])
})

test('every agent record of the tree is a row, with the state, type and model its row shows — a collector\'s member too', () => {
  const { agg } = agentWorld()
  const W = AGENT_WORLD
  const rows = agentRows(agg, WORLD_DAY, cfg, tcfg, NOW)
  // Every record, each once, the first to start first: the launch nobody has written to and the
  // agent the journal started without a transcript have no record, so no row.
  assert.deepEqual(rows.map((r) => r.agentId), [
    W.guide, W.explore, W.plan, W.silent, W.stopped, W.wfDone, W.wfFailed, W.wfRetryFail, W.wfRetry, W.wfReplaced,
    W.wfRunning, W.wfRejected,
  ])
  assert.deepEqual(rows.map((r) => r.firstTs), [...rows.map((r) => r.firstTs)].sort())
  const tree = agentTreeFor(makeInput({ agg, cfg }), 'text')
  for (const r of rows) {
    if (r.agentId === W.wfRejected) continue
    const node = agentNode(tree.roots, r.agentId)
    assert.equal(r.state, node.state, r.agentId)
    assert.equal(r.derived, node.derived, r.agentId)
    // The row's name is its type · its model · its short id.
    assert.equal(node.fullLabel.startsWith(`${r.type ?? 'Agent'} · ${r.model ?? '–'} · `), true, `${node.fullLabel} / ${r.type} / ${r.model}`)
  }
  const by = new Map(rows.map((r) => [r.agentId, r]))
  const row = (id: string): NonNullable<ReturnType<typeof by.get>> => {
    const r = by.get(id)
    assert.ok(r, id)
    return r
  }
  // The member of the run's collector (D4): failed, as the journal recorded it — its record counted nothing.
  assert.deepEqual([row(W.wfRejected).state, row(W.wfRejected).derived, row(W.wfRejected).requests, row(W.wfRejected).usage],
    ['failed', false, 0, 0])
  assert.ok(treeNodes(tree.roots).some((n) => n.kind === 'noreply'), 'the world lost its collector')
  // The inferred states say so; the recorded ones do not.
  assert.deepEqual([row(W.wfRunning).state, row(W.wfRunning).derived], ['running', true])
  assert.deepEqual([row(W.silent).state, row(W.silent).derived, row(W.silent).type], ['unknown', true, null])
  // What the parent recorded, with its own word; the journal's ends are the state's, not the outcome's.
  assert.deepEqual([row(W.stopped).state, row(W.stopped).outcome, row(W.stopped).outcomeStatus], ['stopped', 'stopped', 'killed'])
  assert.deepEqual([row(W.wfFailed).outcome, row(W.wfFailed).outcomeStatus], ['failed', 'failed'])
  assert.deepEqual([row(W.wfDone).state, row(W.wfDone).outcome], ['done', null])
  // The attempts at their step, as the journal numbers them (D7) — none outside a run or without a step.
  assert.deepEqual([W.wfRetryFail, W.wfRetry, W.wfReplaced, W.wfRunning, W.wfDone, W.wfFailed, W.explore].map((id) => row(id).attempt),
    [1, 2, 1, 2, 1, null, null])
  // Who launched it: the session, an agent of the session by id, or nobody known — a run's agent.
  assert.deepEqual([W.explore, W.plan, W.guide, W.wfFailed, W.wfDone].map((id) => row(id).spawnedBy),
    ['session', W.explore, 'session', 'session', null])
  // Claude Code's own report, only where there is one.
  assert.deepEqual(row(W.explore).report, { tokens: 98_400, durationMs: 755_000, toolUses: 4 })
  assert.deepEqual(row(W.plan).report, { tokens: 38_200, durationMs: 575_000, toolUses: 2 })
  assert.equal(row(W.silent).report, null)
  // The counts as the record holds them, the usage as the row counts it, the times in ISO.
  assert.deepEqual(row(W.guide), {
    agentId: W.guide, sessionId: W.quiet, workflowId: null, type: 'claude-code-guide', model: 'claude-haiku-4-5',
    models: ['claude-haiku-4-5'], effort: 'high', state: 'done', derived: false, outcome: 'completed', outcomeStatus: 'completed',
    attempt: null, firstTs: '2026-09-03T08:52:05.000Z', lastTs: '2026-09-03T08:52:53.000Z', requests: 2, outputFinal: 2,
    input: 9, cacheWrite5m: 9400, cacheWrite1h: 0, cacheRead: 8100, output: 1070, reasoning: 0, usage: 9 + 9400 + 1070,
    // 1.6 P13a (O3, pinned and changed): the record counts its tool errors now — none of its one call.
    toolCalls: 1, toolErrors: 0, spawnedBy: 'session', report: { tokens: 18_900, durationMs: 51_000, toolUses: 1 },
  })
  assert.equal(row(W.wfRunning).workflowId, W.workflow)
  // Every session's agents, not only the sessions the page lists: both sessions are here.
  assert.deepEqual([...new Set(rows.map((r) => r.sessionId))].sort(), [W.session, W.quiet].sort())
})

test('the agents of the export are those whose activity touches a day of the range, within the seven days the tables keep', () => {
  const { agg } = agentWorld()
  const ids = (from: string, to: string, now = NOW): string[] => agentRows(agg, { from, to }, cfg, tcfg, now).map((r) => r.agentId)
  assert.equal(ids(TODAY, TODAY).length, 12)
  // Days before or after the world's own export no agent at all.
  assert.deepEqual(ids('2026-08-01', '2026-09-02'), [])
  assert.deepEqual(ids('2026-09-04', '2026-09-30', NOW + 86_400_000), [])
  // A range that holds the day, exported a week and a day later: past the retention, no row.
  assert.deepEqual(ids('2026-08-01', '2026-09-30', NOW + (AGENT_RETENTION_DAYS + 1) * 86_400_000), [])
  // The day an agent is on is the configured zone's: 08:52 UTC is still 2 September at UTC−10.
  const hawaii = makeConfig({ 'tokenPace.timezone': 'Pacific/Honolulu' })
  const early = agentRows(agg, { from: '2026-09-02', to: '2026-09-02' }, hawaii, timeConfig(hawaii), NOW).map((r) => r.agentId)
  assert.ok(early.includes(AGENT_WORLD.guide), early.join(', '))
  assert.equal(early.includes(AGENT_WORLD.wfRunning), false, early.join(', '))
})

test('the agents file has the documented columns, the same rows as agents[], and an empty cell where JSON says null', () => {
  const { agg } = agentWorld()
  const text = agentsCsv(agg, WORLD_DAY, cfg, tcfg, NOW)
  const rows = csvRows(text)
  assert.deepEqual(rows[0], [...AGENTS_CSV_COLUMNS])
  const json = JSON.parse(toJson(agg, WORLD_DAY, cfg, tcfg, NOW)).agents as Array<Record<string, unknown>>
  const body = rows.slice(1)
  assert.equal(body.length, json.length)
  // No TOTAL line: an agent's tokens are the isSub buckets' own.
  assert.equal(body.some((r) => r[0] === 'TOTAL'), false)
  const col = (name: string): number => (AGENTS_CSV_COLUMNS as readonly string[]).indexOf(name)
  for (const [i, r] of body.entries()) {
    const j = json[i]
    assert.equal(r.length, AGENTS_CSV_COLUMNS.length, r.join(','))
    for (const k of AGENT_KEYS.filter((x) => x !== 'report' && x !== 'models')) {
      const v = j[k]
      // Absent is empty — never 0, never "null".
      assert.equal(r[col(k)], v === null ? '' : String(v), `${String(j.agentId)} ${k}`)
    }
    assert.equal(r[col('models')], (j.models as string[]).join(' '))
    const report = j.report as { tokens: number; durationMs: number; toolUses: number } | null
    assert.deepEqual([r[col('reportTokens')], r[col('reportDurationMs')], r[col('reportToolUses')]],
      report === null ? ['', '', ''] : [String(report.tokens), String(report.durationMs), String(report.toolUses)])
  }
  // A range without an agent still has its header.
  assert.equal(agentsCsv(agg, { from: '2026-08-01', to: '2026-08-02' }, cfg, tcfg, NOW), `${AGENTS_CSV_COLUMNS.join(',')}\n`)
  assert.equal(agentsCsv(new Aggregator(), range, cfg, tcfg, NOW), `${AGENTS_CSV_COLUMNS.join(',')}\n`)
})

test('an agent row is identifiers, words of a fixed set and numbers: a record from elsewhere cannot put anything else in', () => {
  // A snapshot of another build's making may hold anything: the export checks once more on the way out.
  const { agg } = agentWorld()
  const records = agg.agents()
  const forged = records.map((r) => (r.agentId === AGENT_WORLD.explore
    ? { ...r, meta: r.meta && { ...r.meta, agentType: 'Explore <script>' }, models: ['claude-haiku-4-5', 'a model, with "quotes"'] }
    : r))
  agg.agents = () => forged
  const row = agentRows(agg, WORLD_DAY, cfg, tcfg, NOW).find((r) => r.agentId === AGENT_WORLD.explore)
  assert.ok(row)
  assert.equal(row.type, null)
  assert.deepEqual(row.models, ['claude-haiku-4-5'])
  const csv = agentsCsv(agg, WORLD_DAY, cfg, tcfg, NOW)
  assert.equal(/script|quotes/.test(csv), false, csv)
  // A record whose id is none of an id's shape is no row at all.
  agg.agents = () => records.map((r) => (r.agentId === AGENT_WORLD.plan ? { ...r, agentId: 'plan/../../etc' } : r))
  assert.equal(agentRows(agg, WORLD_DAY, cfg, tcfg, NOW).some((r) => r.agentId.includes('/')), false)
})

test('a companion file is the chosen name with its extension replaced — the tools file and the agents file side by side', () => {
  assert.equal(TOOLS_FILE_SUFFIX, '.tools.csv')
  assert.equal(AGENTS_FILE_SUFFIX, '.agents.csv')
  const chosen = '/home/t/exports/token-pace-2026-09-01_2026-09-03-20260903-1200.csv'
  assert.equal(companionPath(chosen, TOOLS_FILE_SUFFIX), '/home/t/exports/token-pace-2026-09-01_2026-09-03-20260903-1200.tools.csv')
  assert.equal(companionPath(chosen, AGENTS_FILE_SUFFIX), '/home/t/exports/token-pace-2026-09-01_2026-09-03-20260903-1200.agents.csv')
  // A name without an extension gains the suffix; a dot in a directory's name is no extension.
  assert.equal(companionPath('/home/t/v1.2/export', AGENTS_FILE_SUFFIX), '/home/t/v1.2/export.agents.csv')
  assert.equal(companionPath('C:\\Users\\t\\v1.2\\export.csv', AGENTS_FILE_SUFFIX), 'C:\\Users\\t\\v1.2\\export.agents.csv')
  assert.notEqual(companionPath(chosen, TOOLS_FILE_SUFFIX), companionPath(chosen, AGENTS_FILE_SUFFIX))
})

test('the CSV and JSON exports are byte for byte the same under a German page (1.10 B4, §3.0 h)', () => {
  // The views' decimals follow the language since 1.10; an export is read by a machine and keeps its '.' and its
  // English in every language — the buckets, the tools and the agents file, the JSON with its notes.
  const bundle = JSON.parse(readFileSync(join(__dirname, '..', 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  const { agg: agents } = agentWorld()
  const tools = toolAgg(NOW)
  const all = (): string[] => [
    toCsv(buildAgg(), range, cfg, tcfg),
    toJson(buildAgg(), range, cfg, tcfg, NOW),
    toolsCsv(tools.agg, tools.range),
    agentsCsv(agents, WORLD_DAY, cfg, tcfg, NOW),
    toJson(agents, WORLD_DAY, cfg, tcfg, NOW),
  ].map((text) => text.replace(/"generated_at": "[^"]*"/, '"generated_at": "<now>"'))
  const en = all()
  // Decimals are there to compare: the cost columns are written with six decimals and a '.'.
  assert.match(en[0], /,\d+\.\d{6}(,|\n|$)/)
  try {
    setBundle(bundle)
    setLocale('de')
    setLang('de')
    const de = all()
    for (let i = 0; i < en.length; i++) assert.equal(de[i], en[i], `export ${i} changed under de`)
  } finally {
    setBundle(undefined)
    setLocale(undefined)
    setLang(undefined)
  }
})

// ---------------------------------------------------------------------------
// 1.11 C4 (§0a.5): both amounts, the dated rule and "approximate" per bucket — schema 4
// ---------------------------------------------------------------------------

/**
 * A world of four buckets for the price fields and nothing else: a Claude day after the table's check
 * (priced exact), a Claude hour before it (priced from the nearest rule: approximate), a model the table
 * does not know (unpriced) and a Codex day — plus whatever a test adds.
 */
const PRICE_WORLD_RANGE = { from: '2026-09-01', to: '2026-09-10', label: 'Price world', preset: 'custom' }
function priceWorld(extra: Bucket[] = []): Aggregator {
  const agg = new Aggregator()
  const counts = (b: Bucket, c: Partial<Bucket>): Bucket => Object.assign(b, c)
  const hour = Date.UTC(2026, 8, 1, 10) / 3_600_000
  const buckets = [
    counts(emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, '2026-09-10'),
      { input: 1_000_000, cacheWrite: 400_000, cacheWrite1h: 100_000, cacheRead: 2_000_000, output: 300_000, webSearch: 3, requests: 4, outputFinal: 4 }),
    counts(emptyBucket('claude', 'claude-sonnet-4-6', false, 'standard', 'h', hour, '2026-09-01'),
      { input: 500_000, output: 100_000, requests: 2, outputFinal: 2 }),
    counts(emptyBucket('claude', 'claude-experimental-x', false, 'standard', 'd', null, '2026-09-02'),
      { input: 200_000, output: 50_000, requests: 1, outputFinal: 1 }),
    counts(emptyBucket('codex', 'gpt-5', false, 'standard', 'd', null, '2026-09-10'),
      { input: 800_000, cacheRead: 300_000, output: 90_000, reasoning: 20_000, requests: 3, outputFinal: 3 }),
    ...extra,
  ]
  agg.all = () => buckets.map((b) => ({ ...b }))
  return agg
}

/** The price world's rows by model, the CSV's cells named by their column. */
function csvByModel(text: string): Map<string, Record<string, string>> {
  const [head, ...body] = csvRows(text)
  const out = new Map<string, Record<string, string>>()
  for (const r of body) out.set(r[3] === '' ? r[0] : r[3], Object.fromEntries(head.map((k, i) => [k, r[i]])))
  return out
}

test('1.11 C4: the CSV carries the list amount, the rule\'s day and "approximate" after priced — by hand, at a multiplier of 0.9', () => {
  const discount = makeConfig({ 'tokenPace.pricing.multiplier': 0.9 })
  const text = toCsv(priceWorld(), PRICE_WORLD_RANGE, discount, timeConfig(discount))
  // One whole row: Opus 4.6 on a day its rule covers — list $16.405 (5 + 1.875 + 1 + 1 + 7.5 for the tokens, $0.03 for three
  // searches), 0.9 of it configured; the rule read on PRICES_AS_OF; not approximate. 1.14 P7 (pinned and changed: one more
  // empty cell at the end — schema 5's `project`, empty under attribution none).
  assert.ok(text.split('\n').includes(
    `2026-09-10,,claude,claude-opus-4-6,false,standard,d,1000000,300000,100000,2000000,300000,0,4,4,3,14.764500,exact,16.405000,${PRICES_AS_OF},,`), text)
  const rows = csvByModel(text)
  // Sonnet 4.6's hour on 1 September, before its rule's day: priced from the nearest rule, and it says so.
  assert.deepEqual([rows.get('claude-sonnet-4-6')?.costUsd, rows.get('claude-sonnet-4-6')?.listCostUsd, rows.get('claude-sonnet-4-6')?.priceFrom,
    rows.get('claude-sonnet-4-6')?.priceApproximate], ['2.700000', '3.000000', PRICES_AS_OF, 'true'])
  // Codex: the input holds the cached tokens (0.625 + 0.0375 + 0.9 at list).
  assert.deepEqual([rows.get('gpt-5')?.costUsd, rows.get('gpt-5')?.listCostUsd, rows.get('gpt-5')?.priceFrom, rows.get('gpt-5')?.priceApproximate],
    ['1.406250', '1.562500', PRICES_AS_OF, ''])
  // Unpriced: every price cell empty — never 0, never a rule it did not have.
  assert.deepEqual([rows.get('claude-experimental-x')?.costUsd, rows.get('claude-experimental-x')?.priced, rows.get('claude-experimental-x')?.listCostUsd,
    rows.get('claude-experimental-x')?.priceFrom, rows.get('claude-experimental-x')?.priceApproximate], ['', 'none', '', '', ''])
  // TOTAL: the list amounts of the priced buckets summed; a sum has no rule and no day.
  const total = rows.get('TOTAL')
  assert.deepEqual([total?.costUsd, total?.priced, total?.listCostUsd, total?.priceFrom, total?.priceApproximate],
    ['18.870750', 'lowerBound', '20.967500', '', ''])
  const body = [...rows.values()].filter((r) => r.day !== 'TOTAL' && r.listCostUsd !== '')
  assert.equal(Number(total?.listCostUsd), Number(body.reduce((sum, r) => sum + Number(r.listCostUsd), 0).toFixed(6)))
  // At list prices the two amounts are the same figure.
  const list = csvByModel(toCsv(priceWorld(), PRICE_WORLD_RANGE, cfg, tcfg))
  for (const [model, r] of list) if (r.costUsd !== '') assert.equal(r.listCostUsd, r.costUsd, model)
})

test('1.11 C4: a custom price — an override alone has no rule and no list amount of its own; one over a rule keeps the rule\'s day and the list amount', () => {
  const custom = makeConfig({
    'tokenPace.pricing.multiplier': 0.9,
    'tokenPace.customPrices': { 'claude-experimental-x': { input: 2, output: 8 }, 'claude-opus-4-6': { input: 1 } },
  })
  const rows = csvByModel(toCsv(priceWorld(), PRICE_WORLD_RANGE, custom, timeConfig(custom)))
  // Priced by the override alone ($0.40 + $0.40, 0.9 of it): no published rule, so no day and no discount against one.
  const alone = rows.get('claude-experimental-x')
  assert.deepEqual([alone?.priced, alone?.costUsd, alone?.listCostUsd, alone?.priceFrom, alone?.priceApproximate], ['custom', '0.720000', '0.720000', '', ''])
  // An input override over Opus 4.6's rule: $1 instead of $5 for the million input tokens, at 0.9; the list amount is the rule's.
  const over = rows.get('claude-opus-4-6')
  assert.deepEqual([over?.priced, over?.costUsd, over?.listCostUsd, over?.priceFrom], ['custom', '11.164500', '16.405000', PRICES_AS_OF])
  // JSON: the same, the absent rule as null.
  const j = JSON.parse(toJson(priceWorld(), PRICE_WORLD_RANGE, custom, timeConfig(custom), NOW))
  const b = j.buckets.find((x: { model: string }) => x.model === 'claude-experimental-x')
  assert.deepEqual([b.costUsd, b.listCostUsd, b.priceFrom, b.priceApproximate], [0.72, 0.72, null, false])
})

test('1.11 C4: under the family rule the rule is the donor\'s — its day, and "approximate" before it', () => {
  const family = makeConfig({ 'tokenPace.unknownModelPricing': 'family' })
  const opus49 = Object.assign(emptyBucket('claude', 'claude-opus-4-9', false, 'standard', 'd', null, '2026-09-10'), { input: 1_000_000, requests: 1 })
  const rows = csvByModel(toCsv(priceWorld([opus49]), PRICE_WORLD_RANGE, family, timeConfig(family)))
  const r = rows.get('claude-opus-4-9')
  // Opus 5.5's $4 input, read on OPUS_5_5_CHECKED — after 10 September, so the day is priced from the nearest rule.
  assert.deepEqual([r?.priced, r?.costUsd, r?.listCostUsd, r?.priceFrom, r?.priceApproximate], ['family', '4.000000', '4.000000', OPUS_5_5_CHECKED, 'true'])
})

test('1.11 C4: the JSON buckets carry the same three fields — null and false where the CSV is empty — and the totals the list sum', () => {
  const discount = makeConfig({ 'tokenPace.pricing.multiplier': 0.9 })
  const j = JSON.parse(toJson(priceWorld(), PRICE_WORLD_RANGE, discount, timeConfig(discount), NOW))
  // 1.14 P7 (pinned and changed: schema 4 → 5; under attribution none the buckets are schema 4's).
  // 2.0 P7 (pinned and changed: schema 5 → 6, §3 B10 rule 1, §7a Q5 — no field added: `source` may be gemini, `tier` long).
  assert.equal(j.schema_version, 6)
  const by = new Map<string, Record<string, unknown>>(j.buckets.map((b: Record<string, unknown>) => [b.model as string, b]))
  const facts = (m: string): unknown[] => ['costUsd', 'listCostUsd', 'priceFrom', 'priceApproximate'].map((k) => by.get(m)?.[k])
  assert.deepEqual(facts('claude-opus-4-6'), [14.7645, 16.405, PRICES_AS_OF, false])
  assert.deepEqual(facts('claude-sonnet-4-6'), [2.7, 3, PRICES_AS_OF, true])
  assert.deepEqual(facts('gpt-5'), [1.40625, 1.5625, PRICES_AS_OF, false])
  // Unpriced: null, never 0 — the list amount of a price that does not exist is no amount.
  assert.deepEqual(facts('claude-experimental-x'), [null, null, null, false])
  // The new keys follow `priced`, in the CSV's order.
  assert.deepEqual(Object.keys(by.get('gpt-5') ?? {}).slice(-4), ['priced', 'listCostUsd', 'priceFrom', 'priceApproximate'])
  assert.equal(j.totals.listCostUsd, 20.9675)
  assert.equal(j.totals.costUsd, 18.87075)
  // The CSV and the JSON say the same of every bucket.
  const csv = csvByModel(toCsv(priceWorld(), PRICE_WORLD_RANGE, discount, timeConfig(discount)))
  for (const [model, b] of by) {
    const r = csv.get(model)
    assert.equal(r?.listCostUsd, b.listCostUsd === null ? '' : (b.listCostUsd as number).toFixed(6), model)
    assert.equal(r?.priceFrom, b.priceFrom ?? '', model)
    assert.equal(r?.priceApproximate, b.priceApproximate ? 'true' : '', model)
  }
})

/**
 * 1.12 D11 (1.11 Review 2 F9): the JSON's note on the three price fields, word for word — with the exception docs/export.md
 * states for the CSV: a model only a custom price prices has no published list price, and its list amount is its cost.
 */
const LIST_COST_NOTE = 'listCostUsd is the same usage at the published list price (multiplier 1, no custom price); where a custom price '
  + 'alone priced a model, it equals costUsd; priceFrom is the day the price rule used was read; priceApproximate means no rule covered '
  + 'that day and the nearest one was used'

test('1.11 C4: pricing names every provider\'s later-checked rows and the source pages by host, and a note says what the three fields mean', () => {
  const j = JSON.parse(toJson(priceWorld(), PRICE_WORLD_RANGE, cfg, tcfg, NOW))
  // Every provider's, whatever the dashboard shows (§7a Q10): the export follows no view.
  assert.deepEqual(j.pricing.checked_later, PRICES_CHECKED_LATER.map((r) => ({ model: r.model, checked: r.checked })))
  // 2.0 P6 (pinned and changed: Claude Opus 5.5 alone → beside it the eleven Gemini rows, each with Google's check day,
  // never the day a promotional rate ends; three hosts → four, Google's ai.google.dev — 2.0 §3 B3 rule 5).
  // 2.1.3 F1 (review R5-8, pinned and changed: the eleven of GEMINI_CHECKED; the Gemini 4 rows are among the rechecked).
  const gemini = Object.keys(PRICES).filter((m) => m.startsWith('gemini-') && (PRICES[m][0].checked ?? PRICES[m][0].from) === GEMINI_CHECKED)
  assert.equal(gemini.length, 11)
  // 2.1.3 F1 (review round 3, pinned and changed: the rows read again on PRICES_RECHECKED stand among them, in the table's
  // order, each with that day).
  const rechecked = Object.keys(PRICES).filter((m) => (PRICES[m][0].checked ?? PRICES[m][0].from) === PRICES_RECHECKED)
  assert.ok(rechecked.length > 0)
  assert.deepEqual(j.pricing.checked_later.filter((r: { checked: string }) => r.checked !== PRICES_RECHECKED),
    [{ model: 'claude-opus-5-5', checked: OPUS_5_5_CHECKED }, ...gemini.map((model) => ({ model, checked: GEMINI_CHECKED }))])
  assert.deepEqual(j.pricing.checked_later.filter((r: { checked: string }) => r.checked === PRICES_RECHECKED).map((r: { model: string }) => r.model), rechecked)
  assert.deepEqual(j.pricing.sources, SOURCES.flatMap((s) => [...PRICE_SOURCE_PAGES[s]]))
  assert.deepEqual(j.pricing.sources, ['docs.claude.com', 'platform.claude.com', 'developers.openai.com', 'ai.google.dev'])
  for (const host of j.pricing.sources) assert.match(host, /^[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'a host name, never a URL or a path')
  assert.deepEqual(Object.keys(j.pricing), ['as_of', 'custom', 'multiplier', 'unknown_model', 'checked_later', 'sources'])
  // 1.12 D11 (rewritten: the note gained the custom price's exception — the test below pins it and holds it to the export).
  assert.ok(j.notes.includes(LIST_COST_NOTE), j.notes.join(' | '))
})

test('1.12 D11: the note on listCostUsd names the custom price\'s exception, and the export keeps it — a bucket a custom price alone priced carries listCostUsd = costUsd', () => {
  const custom = makeConfig({
    'tokenPace.pricing.multiplier': 0.9,
    'tokenPace.customPrices': { 'claude-experimental-x': { input: 2, output: 8 }, 'claude-opus-4-6': { input: 1 } },
  })
  const j = JSON.parse(toJson(priceWorld(), PRICE_WORLD_RANGE, custom, timeConfig(custom), NOW))
  // One note on the fields, this one, in the place 1.11 gave it (after the six of versions 1–3).
  assert.deepEqual(j.notes.filter((n: string) => n.startsWith('listCostUsd')), [LIST_COST_NOTE])
  assert.equal(j.notes.indexOf(LIST_COST_NOTE), 6, j.notes.join(' | '))
  // What the sentence claims, held by the export: priced by the custom price alone (no rule, so no day), list = cost.
  const alone = j.buckets.filter((b: { priced: string; priceFrom: string | null }) => b.priced === 'custom' && b.priceFrom === null)
  assert.deepEqual(alone.map((b: { model: string }) => b.model), ['claude-experimental-x'])
  for (const b of alone) assert.equal(b.listCostUsd, b.costUsd, b.model)
  // A custom price over a published rule is no exception: the list amount stays the rule's, above the configured cost.
  const over = j.buckets.find((b: { model: string }) => b.model === 'claude-opus-4-6')
  assert.equal(over.priced, 'custom')
  assert.ok(over.listCostUsd > over.costUsd, JSON.stringify(over))
})

/**
 * 1.10.0's JSON export (schema 3) of the price world at a multiplier of 0.9 — written by the exporter at 0bff209, the tip
 * before 1.11 P5, without `generated_at` and `writer` (a time and a build). What a reader of schema 3 read.
 */
const SCHEMA_3_PRICE_WORLD = {
  schema_version: 3,
  range: { from: '2026-09-01', to: '2026-09-10', label: 'Price world', preset: 'custom' },
  timezone: { zone: 'utc', day_boundary_hour: 0, start_of_week: 'monday' },
  pricing: { as_of: '2026-09-06', custom: true, multiplier: 0.9, unknown_model: 'strict' },
  totals: { usage: 3140000, input: 2500000, cacheWrite5m: 300000, cacheWrite1h: 100000, cacheRead: 2300000, output: 540000, reasoning: 20000,
    requests: 10, outputFinal: 10, webSearch: 3, webFetch: 0, costUsd: 18.87075, unpricedTokens: 250000, lowerBound: true },
  buckets: [
    { day: '2026-09-01', hour: 496738, source: 'claude', model: 'claude-sonnet-4-6', isSub: false, tier: 'standard', res: 'h', input: 500000, cacheWrite5m: 0,
      cacheWrite1h: 0, cacheRead: 0, output: 100000, reasoning: 0, requests: 2, outputFinal: 2, webSearch: 0, webFetch: 0, costUsd: 2.7, priced: 'exact' },
    { day: '2026-09-02', hour: null, source: 'claude', model: 'claude-experimental-x', isSub: false, tier: 'standard', res: 'd', input: 200000, cacheWrite5m: 0,
      cacheWrite1h: 0, cacheRead: 0, output: 50000, reasoning: 0, requests: 1, outputFinal: 1, webSearch: 0, webFetch: 0, costUsd: null, priced: 'none' },
    { day: '2026-09-10', hour: null, source: 'claude', model: 'claude-opus-4-6', isSub: false, tier: 'standard', res: 'd', input: 1000000, cacheWrite5m: 300000,
      cacheWrite1h: 100000, cacheRead: 2000000, output: 300000, reasoning: 0, requests: 4, outputFinal: 4, webSearch: 3, webFetch: 0, costUsd: 14.7645, priced: 'exact' },
    { day: '2026-09-10', hour: null, source: 'codex', model: 'gpt-5', isSub: false, tier: 'standard', res: 'd', input: 800000, cacheWrite5m: 0,
      cacheWrite1h: 0, cacheRead: 300000, output: 90000, reasoning: 20000, requests: 3, outputFinal: 3, webSearch: 0, webFetch: 0, costUsd: 1.40625, priced: 'exact' },
  ],
  tools: [],
  toolsTruncated: false,
  agents: [],
  notes: [
    'usage = fresh input + cache write + output',
    'costUsd is hypothetical API cost, not a bill; null means the model has no price on file',
    'days without data have no row — gaps are gaps, not zeros',
    'tools[] counts tool calls by name and day; names only, never inputs or results. toolsTruncated means a day had more than 100 distinct tools and the rarest were not counted',
    'agents[] holds the agent records whose activity overlaps the exported range\'s days, within the agent tables\' 7-day retention; ids, names and counts only — never a path, a description or a prompt',
    'an agent row counts the agent whole: the same tokens the buckets with isSub true count hour by hour, so the two are never added; state is the Agents section\'s, inferred where derived is true; report is Claude Code\'s own figure for the agent, never part of a total',
  ],
}

test('1.11 C4: a reader of schema 3 reads the same values from a schema 4 file — every old field unchanged, deep-equal after dropping the new ones', () => {
  const discount = makeConfig({ 'tokenPace.pricing.multiplier': 0.9 })
  const j = JSON.parse(toJson(priceWorld(), PRICE_WORLD_RANGE, discount, timeConfig(discount), NOW))
  assert.equal(typeof j.generated_at, 'string')
  assert.match(j.writer, /^token-pace\//)
  delete j.generated_at
  delete j.writer
  // Drop exactly what schema 4 added: three fields per bucket, one total, two pricing fields, one note — and the version.
  for (const b of j.buckets) {
    for (const k of ['listCostUsd', 'priceFrom', 'priceApproximate']) {
      assert.ok(k in b, k)
      delete b[k]
    }
  }
  assert.ok('listCostUsd' in j.totals)
  delete j.totals.listCostUsd
  assert.ok('checked_later' in j.pricing && 'sources' in j.pricing)
  delete j.pricing.checked_later
  delete j.pricing.sources
  assert.equal(j.notes.filter((n: string) => n.startsWith('listCostUsd is')).length, 1)
  j.notes = j.notes.filter((n: string) => !n.startsWith('listCostUsd is'))
  // 1.14 P7 (pinned and changed: schema 4 → 5): under attribution none schema 5 adds nothing to the JSON — no project, no
  // note —, so the same drop still gives 1.10.0's file.
  // 2.0 P7 (pinned and changed: schema 5 → 6, §3 B10 rule 1, §7a Q5 — no field added: `source` may be gemini, `tier` long).
  assert.equal(j.schema_version, 6)
  // The table's day is today's constant, whatever a re-check makes it; everything else is 1.10.0's file as it was.
  assert.deepEqual(j, { ...SCHEMA_3_PRICE_WORLD, schema_version: 6, pricing: { ...SCHEMA_3_PRICE_WORLD.pricing, as_of: PRICES_AS_OF } })
})

test('1.11 §0a.5: the new fields hold amounts, days, true and host names — neither export names a path or a URL', () => {
  const onCfg = makeConfig({ 'tokenPace.attribution': 'session', 'tokenPace.pricing.multiplier': 0.9 })
  const { agg: agents } = agentWorld('session')
  const texts: Array<[string, string]> = [
    ['price world json', toJson(priceWorld(), PRICE_WORLD_RANGE, onCfg, timeConfig(onCfg), NOW)],
    ['price world csv', toCsv(priceWorld(), PRICE_WORLD_RANGE, onCfg, timeConfig(onCfg))],
    ['fixture json', toJson(buildAgg('session'), range, onCfg, timeConfig(onCfg), NOW)],
    ['fixture csv', toCsv(buildAgg('session'), range, onCfg, timeConfig(onCfg))],
    ['agents json', toJson(agents, WORLD_DAY, onCfg, timeConfig(onCfg), NOW)],
  ]
  for (const [what, text] of texts) {
    assert.equal(text.includes('/home/'), false, `${what} names a home directory`)
    assert.equal(text.includes('://'), false, `${what} carries a URL`)
  }
  // Each new value is one of four shapes: a six-place amount, an ISO day, true, or nothing.
  for (const [what, text] of texts.filter(([w]) => w.endsWith('csv'))) {
    const rows = csvRows(text).slice(1)
    assert.ok(rows.length >= 2, what)
    for (const r of rows) {
      assert.equal(r.length, CSV_COLUMNS.length, `${what}: ${r.join(',')}`)
      assert.match(r[18], /^(\d+\.\d{6})?$/, `${what} listCostUsd`)
      assert.match(r[19], /^(\d{4}-\d{2}-\d{2})?$/, `${what} priceFrom`)
      assert.match(r[20], /^(true)?$/, `${what} priceApproximate`)
    }
  }
})

// ---------------------------------------------------------------------------
// 1.14 P7 (§3 A6; §0a.7): schema 5 — the CSV's project column, buckets[].project, sessions[] of the range, the notes,
// the markdown summary's filter line and Projects table
// ---------------------------------------------------------------------------

/** Schema 4's twenty-one columns, as 1.11–1.13 wrote them — what a reader by position of schema 4 reads. */
const SCHEMA_4_CSV_COLUMNS = ['day', 'hour', 'source', 'model', 'isSub', 'tier', 'res', 'input', 'cacheWrite5m', 'cacheWrite1h',
  'cacheRead', 'output', 'reasoning', 'requests', 'outputFinal', 'webSearch', 'costUsd', 'priced', 'listCostUsd', 'priceFrom',
  'priceApproximate']

/** The two folders of the two-project world, and their keys under the fixtures' salt. */
const UNO = projectKeyOf('salt', '-home-u-proj-uno')
const DOS = projectKeyOf('salt', slugOf('/home/u/proj-dos'))
/** buildAgg's two projects (viewModel.test's ALPHA and BETA): the Claude folder /home/t/alpha, the Codex rollout of /home/t/beta. */
const ALPHA = projectKeyOf('salt', '-home-t-alpha')
const BETA = projectKeyOf('salt', slugOf('/home/t/beta'))
const PROJECT_DAY = { from: TODAY, to: TODAY, label: 'Today', preset: 'today' }

/**
 * Two Claude projects in one hour with one model — two buckets of one coordinate — and a Codex rollout without a working
 * directory (unattributed). The ingest reads the folders' names (hashProjects false), as it does under basename; the
 * config decides whether a file shows them.
 */
function twoProjectHour(attribution: 'none' | 'project' = 'project'): Aggregator {
  const agg = new Aggregator()
  agg.attribution = attribution
  const ts = Date.UTC(2026, 8, 3, 9, 20)
  for (const [name, input, ino] of [['proj-uno', 1000, 1], ['proj-dos', 3000, 2]] as const) {
    const file = `/virtual/claude/projects/${slugOf(`/home/u/${name}`)}/sess-${name}.jsonl`
    agg.cursors.set(file, { offset: 0, size: 0, ino, dev: 1 })
    agg.addClaudeLine(claudeLine({ id: `msg-${name}`, ts: ts + ino * 60_000, model: 'claude-opus-4-6', final: true, cwd: `/home/u/${name}`,
      sessionId: `sess-${ino}`, usage: { input, output: input / 10 } }), { isSub: false, file, attribution, projectSalt: 'salt', hashProjects: false })
  }
  const rollout = '/virtual/codex/sessions/2026/09/03/rollout-bare.jsonl'
  const cur = { offset: 0, size: 0, ino: 3, dev: 1 }
  agg.cursors.set(rollout, cur)
  const x = { isSub: false, file: rollout, attribution, projectSalt: 'salt', hashProjects: false }
  agg.addCodexLine(codexMeta({ ts, id: 'thread-bare', cwd: null }), cur, x)
  agg.addCodexLine(codexTurnContext(ts, 'gpt-5.3-codex'), cur, x)
  agg.addCodexLine(codexTokenCount({ ts: ts + 5 * 60_000, total: { input: 500, cached: 100, output: 50, total: 550 } }), cur, x)
  return agg
}

const projectCfg = (names: 'hash' | 'basename'): ReturnType<typeof makeConfig> =>
  makeConfig({ 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': names })

/** A CSV's body rows as records by column name — a reader by name. */
function csvRecords(text: string): Array<Record<string, string>> {
  const [head, ...body] = csvRows(text)
  return body.map((r) => Object.fromEntries(head.map((k, i) => [k, r[i]])))
}

test('1.14 §3 A6 rule 1: schema 5 — the CSV\'s last column is project, always in the header; the twenty-one of schema 4 where they were; empty under attribution none', () => {
  // 2.0 P7 (pinned and changed: schema 5 → 6, §3 B10 rule 1, §7a Q5 — no field added: `source` may be gemini, `tier` long).
  assert.equal(EXPORT_SCHEMA_VERSION, 6)
  const none = toCsv(twoProjectHour('none'), PROJECT_DAY, cfg, tcfg)
  const on = toCsv(twoProjectHour(), PROJECT_DAY, projectCfg('hash'), tcfg)
  // One header for every file of schema 5, whatever the attribution.
  assert.equal(none.split('\n')[0], on.split('\n')[0])
  const head = csvRows(none)[0]
  assert.deepEqual(head, [...CSV_COLUMNS])
  assert.deepEqual(head.slice(0, 21), SCHEMA_4_CSV_COLUMNS)
  assert.equal(head[21], 'project')
  assert.equal(head.length, 22)
  // Under none every row — the TOTAL too — has the cell, empty: no project leaves the machine.
  for (const r of csvRows(none).slice(1)) {
    assert.equal(r.length, 22, r.join(','))
    assert.equal(r[21], '', r.join(','))
  }
  // A reader by position of schema 4 reads the same twenty-one cells: under none the file is schema 4's plus an empty cell.
  assert.equal(none.split('\n').slice(1).every((l) => l === '' || l.endsWith(',')), true)
  // With attribution on the TOTAL row's cell stays empty — the total is every project's of the range.
  const total = csvRows(on).slice(-1)[0]
  assert.deepEqual([total[0], total[21]], ['TOTAL', ''])
  // The JSON under none: no bucket carries project, and there is no sessions[].
  const j = JSON.parse(toJson(twoProjectHour('none'), PROJECT_DAY, cfg, tcfg, NOW))
  // 2.0 P7 (pinned and changed: schema 5 → 6, §3 B10 rule 1, §7a Q5 — no field added: `source` may be gemini, `tier` long).
  assert.equal(j.schema_version, 6)
  assert.equal(j.buckets.some((b: Record<string, unknown>) => 'project' in b), false)
  assert.equal('sessions' in j, false)
  assert.equal(JSON.stringify(j).includes('project'), false, 'a none JSON file names a project')
})

test('1.14 §3 A6 rule 1: a two-project hour is two rows, each with its project\'s label as the dashboard shows it — the pseudonym under hash, the folder\'s name under basename, (no project) for a rollout without a working directory; their sum the none file\'s row', () => {
  const opus = (text: string): Array<Record<string, string>> => csvRecords(text).filter((r) => r.model === 'claude-opus-4-6')
  const none = opus(toCsv(twoProjectHour('none'), PROJECT_DAY, cfg, tcfg))
  assert.equal(none.length, 1)
  const hashed = opus(toCsv(twoProjectHour(), PROJECT_DAY, projectCfg('hash'), tcfg))
  assert.equal(hashed.length, 2)
  // One hour, one model: the same coordinate twice, in the order of the keys.
  for (const k of ['day', 'hour', 'source', 'model', 'isSub', 'tier', 'res']) assert.equal(new Set(hashed.map((r) => r[k])).size, 1, k)
  assert.deepEqual(hashed.map((r) => r.project), [UNO, DOS].sort().map((k) => `p:${k}`))
  // The two rows add up to the none file's one row, column by column — a reader of schema 4 who sums a coordinate's rows
  // reads the figures it read before.
  for (const k of ['input', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead', 'output', 'reasoning', 'requests', 'outputFinal', 'webSearch']) {
    assert.equal(hashed.reduce((n, r) => n + Number(r[k]), 0), Number(none[0][k]), k)
  }
  assert.equal(Number((hashed.reduce((n, r) => n + Number(r.costUsd), 0)).toFixed(6)), Number(none[0].costUsd))
  const named = opus(toCsv(twoProjectHour(), PROJECT_DAY, projectCfg('basename'), tcfg))
  assert.deepEqual(named.map((r) => [r.project, r.input]).sort(), [['proj-dos', '3000'], ['proj-uno', '1000']])
  // The rollout without a working directory: unattributed, in words.
  const codex = csvRecords(toCsv(twoProjectHour(), PROJECT_DAY, projectCfg('basename'), tcfg)).filter((r) => r.source === 'codex')
  assert.deepEqual(codex.map((r) => r.project), ['(no project)'])
  // The JSON: the same rows, project the last field of each bucket, the same labels as the CSV.
  const j = JSON.parse(toJson(twoProjectHour(), PROJECT_DAY, projectCfg('basename'), tcfg, NOW))
  const csv = csvRecords(toCsv(twoProjectHour(), PROJECT_DAY, projectCfg('basename'), tcfg))
  assert.equal(j.buckets.length, csv.length - 1)
  for (const b of j.buckets) assert.equal(Object.keys(b).slice(-1)[0], 'project')
  assert.deepEqual(j.buckets.map((b: { project: string }) => b.project), csv.slice(0, -1).map((r) => r.project))
  // A reader of schema 4: dropping what schema 5 added and summing a coordinate's rows gives the none file.
  const off = JSON.parse(toJson(twoProjectHour('none'), PROJECT_DAY, cfg, tcfg, NOW))
  const merged = new Map<string, Record<string, number>>()
  for (const b of j.buckets) {
    const key = ['day', 'hour', 'source', 'model', 'isSub', 'tier', 'res'].map((k) => String(b[k])).join('|')
    const m = merged.get(key) ?? {}
    for (const k of ['input', 'output', 'cacheRead', 'requests']) m[k] = (m[k] ?? 0) + (b[k] as number)
    merged.set(key, m)
  }
  assert.equal(merged.size, off.buckets.length)
  for (const b of off.buckets) {
    const key = ['day', 'hour', 'source', 'model', 'isSub', 'tier', 'res'].map((k) => String(b[k])).join('|')
    for (const k of ['input', 'output', 'cacheRead', 'requests']) assert.equal(merged.get(key)?.[k], b[k], `${key} ${k}`)
  }
  assert.deepEqual(j.totals, off.totals)
})

test('1.14 §0a.7: under basename the files name the folder and never its key beside it; under hash the pseudonym and never the name; the words for no project and other projects stay English; a value that is no key, or a name outside the alphabet, names nothing', () => {
  const texts = (names: 'hash' | 'basename'): string[] => [
    toCsv(twoProjectHour(), PROJECT_DAY, projectCfg(names), tcfg), toJson(twoProjectHour(), PROJECT_DAY, projectCfg(names), tcfg, NOW),
  ]
  for (const text of texts('basename')) {
    assert.ok(text.includes('proj-uno') && text.includes('proj-dos'), text.slice(0, 300))
    // A name and its pseudonym together would link a file shared under hash with its folder.
    for (const key of [UNO, DOS]) assert.equal(text.includes(key), false, `basename: the file holds the key ${key}`)
  }
  for (const text of texts('hash')) {
    assert.ok(text.includes(`p:${UNO}`) && text.includes(`p:${DOS}`), text.slice(0, 300))
    // (The salt is privacy.test's: this world's is the word 'salt', which the project note's "salted" holds.)
    for (const name of ['proj-uno', 'proj-dos', '/home/u']) assert.equal(text.includes(name), false, `hash: the file holds ${name}`)
  }
  // The files stay English in every language (i18n.ts): the two words are data, not the dashboard's translation.
  try {
    setBundle({ '(no project)': '(kein Projekt)', 'other projects': 'weitere Projekte' })
    const csv = toCsv(twoProjectHour(), PROJECT_DAY, projectCfg('hash'), tcfg)
    assert.ok(csv.includes('(no project)') && !csv.includes('kein Projekt'), csv)
  } finally {
    setBundle(undefined)
  }
  // Whatever a snapshot from elsewhere held: other projects' key in words, a value that is no key unattributed, a name
  // outside the names' alphabet no name — never a path.
  const K = '0123456789ab'
  const hour = Date.UTC(2026, 8, 3, 9) / 3_600_000
  const odd = (project: string): Bucket => Object.assign(emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'h', hour, TODAY), { input: 10, requests: 1, project })
  const agg = new Aggregator()
  agg.all = () => [odd('*'), odd('/home/u/secret-path'), odd(K)]
  agg.projects = () => ({ [K]: { lastTs: NOW, name: 'bad name/../x' } })
  const rows = csvRecords(toCsv(agg, PROJECT_DAY, projectCfg('basename'), tcfg)).slice(0, -1)
  assert.deepEqual(rows.map((r) => r.project).sort(), ['(no project)', 'other projects', `p:${K}`].sort())
  const json = toJson(agg, PROJECT_DAY, projectCfg('basename'), tcfg, NOW)
  assert.equal(json.includes('secret-path') || json.includes('bad name'), false, json)
})

test('1.14 §3 A6 rule 1: sessions[] holds the range\'s sessions only — the overlap rule of agents[] and the Sessions table —, the first to start first, each by its buckets\' label; absent under none', () => {
  const onCfg = makeConfig({ 'tokenPace.attribution': 'project' })
  const agg = buildAgg('project')
  const sessions = (from: string, to: string): Array<{ sessionId: string; project: string; firstTs: string }> =>
    JSON.parse(toJson(agg, { from, to }, onCfg, tcfg, NOW)).sessions
  // sess-alpha's lines run from 20 July to 3 September, thread-1's from 2 to 3 September.
  assert.deepEqual(sessions('2026-07-01', '2026-07-31').map((s) => s.sessionId), ['sess-alpha'])
  assert.deepEqual(sessions('2026-08-10', '2026-08-20').map((s) => s.sessionId), ['sess-alpha'])
  assert.deepEqual(sessions('2026-09-02', TODAY).map((s) => s.sessionId), ['sess-alpha', 'thread-1'])
  assert.deepEqual(sessions('2026-09-04', '2026-09-10'), [])
  const all = sessions('2026-07-01', TODAY)
  assert.deepEqual(all.map((s) => s.firstTs), [...all.map((s) => s.firstTs)].sort())
  // The label the session's buckets carry: the pseudonym under hash.
  assert.deepEqual(all.map((s) => [s.sessionId, s.project]), [['sess-alpha', `p:${ALPHA}`], ['thread-1', `p:${BETA}`]])
  const json = JSON.parse(toJson(agg, { from: '2026-07-01', to: TODAY }, onCfg, tcfg, NOW))
  for (const s of all) {
    const own = json.buckets.filter((b: { source: string }) => b.source === (s.sessionId === 'thread-1' ? 'codex' : 'claude'))
    assert.deepEqual([...new Set(own.map((b: { project: string }) => b.project))], [s.project], s.sessionId)
  }
  // The shape of 1.0–1.13's rows, unchanged.
  assert.deepEqual(Object.keys(json.sessions[0]), ['sessionId', 'project', 'source', 'isSub', 'parent', 'firstTs', 'lastTs', 'models', 'input',
    'cacheWrite5m', 'cacheWrite1h', 'cacheRead', 'output', 'reasoning', 'requests', 'outputFinal'])
  assert.equal('sessions' in JSON.parse(toJson(buildAgg(), range, cfg, tcfg, NOW)), false)
})

test('1.14 §3 A6 rule 1: the JSON\'s notes — under none the seven of versions 1–4, unchanged; with attribution on the sessions note and then the project note after them', () => {
  const off = JSON.parse(toJson(buildAgg(), range, cfg, tcfg, NOW)).notes as string[]
  assert.equal(off.length, 7)
  assert.equal(off.includes(PROJECT_NOTE) || off.includes(SESSIONS_NOTE), false)
  const onCfg = makeConfig({ 'tokenPace.attribution': 'session' })
  const on = JSON.parse(toJson(buildAgg('session'), range, onCfg, tcfg, NOW)).notes as string[]
  assert.deepEqual(on.slice(0, 7), off)
  assert.deepEqual(on.slice(7), [SESSIONS_NOTE, PROJECT_NOTE])
  // §3 A6 rule 1's sentence, word for word.
  assert.equal(PROJECT_NOTE, 'project is the project\'s label as the dashboard shows it — the folder\'s name with showProjectNames basename, '
    + 'else a salted pseudonym; buckets of several projects in one hour are separate rows')
  assert.equal(on.some((n) => n.includes('as stored')), false, 'the note of 1.0–1.13 is still written')
})

test('1.14 §3 A6 rule 2: the files follow no filter — a pressed project chip, a model chip or the provider switch leaves both exports as they were', () => {
  const onCfg = projectCfg('hash')
  const agg = buildAgg('project')
  const csv = toCsv(agg, range, onCfg, tcfg)
  const json = toJson(agg, range, onCfg, tcfg, NOW)
  // The view model follows the chip; the files are built from the aggregator and the range alone.
  const vm = buildViewModel(makeInput({ cfg: onCfg, agg, ui: { projects: [BETA], providers: ['codex'], models: ['gpt-5.3-codex'] } }))
  assert.deepEqual(vm.projects.rows.map((r) => r.key), [BETA])
  assert.equal(toCsv(agg, range, onCfg, tcfg), csv)
  assert.equal(toJson(agg, range, onCfg, tcfg, NOW).replace(/"generated_at": "[^"]*"/, ''), json.replace(/"generated_at": "[^"]*"/, ''))
  const labels = new Set(csvRecords(csv).slice(0, -1).map((r) => r.project))
  assert.deepEqual([...labels].sort(), [`p:${ALPHA}`, `p:${BETA}`].sort())
})

test('1.14 §3 A6 rule 3: the markdown summary follows the project filter — its heading names it as it names the provider, and it carries the markdown document\'s Projects table, with attribution on only', () => {
  const onCfg = makeConfig({ 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': 'basename' })
  const agg = buildAgg('project')
  const block = (md: string, lines: string[]): boolean => md.includes(lines.join('\n'))
  // No chip: every project of the range, the heading without a filter.
  const whole = buildViewModel(makeInput({ cfg: onCfg, agg }))
  const md = toMarkdownSummary(whole)
  const table = projectsTableLines(whole)
  assert.equal(table[0], '## Projects')
  assert.equal(table[2], '| Project | Usage | API cost | Requests | Cache hit | Share | Sessions | Last activity |')
  assert.ok(block(md, table), md)
  // Word for word the document's lines, so the clipboard and the document cannot differ.
  assert.ok(block(markdownDocument(whole), table))
  assert.deepEqual(whole.projects.rows.map((r) => r.project), ['alpha', 'beta'])
  assert.equal(md.split('\n')[0].includes('project filter'), false, md.split('\n')[0])
  // A chip pressed: the heading names the filter after the range, the table lists the chosen project alone.
  const beta = buildViewModel(makeInput({ cfg: onCfg, agg, ui: { projects: [BETA] } }))
  const heading = toMarkdownSummary(beta).split('\n')[0]
  assert.ok(heading.endsWith(') · project filter: beta'), heading)
  assert.ok(block(toMarkdownSummary(beta), projectsTableLines(beta)))
  assert.deepEqual(beta.projects.rows.map((r) => r.project), ['beta'])
  // Under one provider, both: the provider as since 1.7, then the filter.
  const codex = buildViewModel(makeInput({ cfg: onCfg, agg, ui: { projects: [BETA], providers: ['codex'] } }))
  assert.ok(toMarkdownSummary(codex).split('\n')[0].endsWith(') · Codex only · project filter: beta'), toMarkdownSummary(codex).split('\n')[0])
  // Under basename the name, never the key beside it; under hash the pseudonym, never the name.
  assert.equal(md.includes(ALPHA) || md.includes(BETA), false)
  const hashed = toMarkdownSummary(buildViewModel(makeInput({ cfg: makeConfig({ 'tokenPace.attribution': 'project' }), agg })))
  assert.ok(hashed.includes(`| p:${ALPHA} |`) && hashed.includes(`| p:${BETA} |`), hashed)
  assert.equal(/\| (alpha|beta) \|/.test(hashed), false, hashed)
  // The price date stands once, in the footnotes.
  assert.equal(md.split('\n').filter((l) => l.includes('Prices as of')).length, 1, md)
  // Under none: no table, no filter line — a pressed key in the view state names nothing.
  const none = toMarkdownSummary(buildViewModel(makeInput({ cfg, agg: buildAgg(), ui: { projects: [BETA] } })))
  assert.equal(none.includes('## Projects') || none.includes('project filter'), false, none)
})

// 2.1.1 audit A4-5: the clipboard summary's cache-economy lines printed the provider's id and dropped the ⚠ of a saving that
// is a lower bound, both of which the markdown document prints.
test('2.1.1 audit A4-5: Copy Usage Summary\'s cache-economy lines name the provider by its title and keep the lower bound\'s ⚠', () => {
  const vm = buildViewModel(makeInput())
  assert.ok(vm.cacheEconomy.length > 0)
  const partial = { ...vm, cacheEconomy: vm.cacheEconomy.map((c, i) => (i === 0 ? { ...c, partial: true } : { ...c, partial: false })) }
  const md = toMarkdownSummary(partial)
  const first = partial.cacheEconomy[0]
  assert.ok(md.includes(`- **${SOURCE_TITLE[first.source]}**: hit ${first.hitRate} · realised ${first.savedUsd} ⚠ · blended`), md)
  for (const c of partial.cacheEconomy) assert.equal(md.includes(`**${c.source}**:`), false, md)
  if (partial.cacheEconomy.length > 1) {
    const second = partial.cacheEconomy[1]
    assert.ok(md.includes(`- **${SOURCE_TITLE[second.source]}**: hit ${second.hitRate} · realised ${second.savedUsd} · blended`), md)
  }
})

// 2.1.1 audit A4-7: a text cell starting with =, +, -, @ was a formula to a spreadsheet.
test('2.1.1 audit A4-7: a CSV text cell that a spreadsheet would run as a formula starts with a quote; numbers, the TOTAL row and plain names are untouched', () => {
  const day = (model: string, source: 'claude' | 'codex' = 'claude'): Bucket =>
    Object.assign(emptyBucket(source, model, false, 'standard', 'd', null, '2026-09-03'), { input: 10, output: 1, requests: 1, outputFinal: 1 })
  const agg = new Aggregator()
  const buckets = [day('=HYPERLINK("http://x.invalid","click")'), day('@SUM(1+1)', 'codex'), day('+A1'), day('-A1+B1'), day('-2'), day('claude-opus-4-6')]
  agg.all = () => buckets.map((b) => ({ ...b }))
  const csv = toCsv(agg, { from: '2026-09-01', to: '2026-09-10' }, cfg, tcfg)
  assert.ok(csv.includes(`,"'=HYPERLINK(""http://x.invalid"",""click"")",`), csv)
  assert.ok(csv.includes(",'@SUM(1+1),"), csv)
  assert.ok(csv.includes(",'+A1,"), csv)
  assert.ok(csv.includes(",'-A1+B1,"), csv)
  // A cell that is a number written out is no formula: it stays as it is.
  assert.ok(csv.includes(',-2,'), csv)
  assert.ok(csv.includes(',claude-opus-4-6,'), csv)
  const total = csv.trim().split('\n').pop() as string
  assert.ok(total.startsWith('TOTAL,,,,,,,60,'), total)
  for (const line of csv.trim().split('\n').slice(1)) assert.equal(/,'\d/.test(line), false, line)
})

// 2.1.1 audit A4-8: the CSV's TOTAL said lowerBound for an unpriced bucket of cache reads alone, the JSON's totals false.
test('2.1.1 audit A4-8: the CSV and the JSON agree on the lower bound — an unpriced bucket of cache reads alone makes both one; an unpriced bucket with no token makes neither', () => {
  const unknown = (over: Partial<Bucket>): Bucket => Object.assign(emptyBucket('claude', 'claude-experimental-x', false, 'standard', 'd', null, '2026-09-05'), over)
  const lower = (extra: Bucket[]): [string, boolean] => {
    const agg = priceWorld(extra)
    const ranged = { from: '2026-09-03', to: '2026-09-10', label: 'x', preset: 'custom' }
    const total = csvRows(toCsv(agg, ranged, cfg, tcfg)).pop() as string[]
    return [total[17], (JSON.parse(toJson(agg, ranged, cfg, tcfg)) as { totals: { lowerBound: boolean } }).totals.lowerBound]
  }
  // The range leaves the world's own unpriced bucket (2026-09-02) out.
  assert.deepEqual(lower([]), ['', false])
  assert.deepEqual(lower([unknown({ cacheRead: 900_000, requests: 1 })]), ['lowerBound', true])
  assert.deepEqual(lower([unknown({ requests: 1 })]), ['', false])
})

test('2.1.3 R4-4: a quota card\'s reason naming a path in the home directory reaches the card, the clipboard summary and the markdown document as ~/… — the failed attempt\'s sentence too', () => {
  const home = os.homedir()
  const file = path.join(home, '.cache', 'claude-usage', 'state.json')
  const missing = state('claude', { ok: false, windows: [], problem: `No quota file at ${file}`, problemKind: 'noFile' })
  const failed = state('codex', {
    fetchedAt: Math.round((NOW - 2 * 3_600_000) / 1000), nextAttemptAt: NOW + 72 * 60_000,
    lastFailure: { at: NOW - 20 * 60_000, problem: `app-server said: cannot read ${path.join(home, '.codex', 'auth.json')}`, kind: 'unknown' },
  })
  const vm = buildViewModel(makeInput({ quotas: [missing, failed] }))
  const tilde = `~${path.sep}.cache${path.sep}claude-usage${path.sep}state.json`
  assert.equal(vm.quotas[0].problem, `No quota file at ${tilde}`)
  assert.ok(vm.quotas[1].lastFailure?.includes(`~${path.sep}.codex`), vm.quotas[1].lastFailure ?? '')
  for (const [what, text] of [['summary', toMarkdownSummary(vm)], ['markdown document', markdownDocument(vm)], ['view model', JSON.stringify(vm)]] as const) {
    assert.equal(text.includes(home), false, `${what} names the home directory`)
  }
  assert.ok(toMarkdownSummary(vm).includes(`> ⚠ No quota file at ${tilde}`), toMarkdownSummary(vm))
})

test('2.1.3 R6-10: the rows sort by the local day (an hour after midnight in the zone is the next day\'s), then hour, source, model, tier — and a month on its first day', () => {
  const berlin = timeConfig(makeConfig({ 'tokenPace.timezone': 'Europe/Berlin' }))
  const hourOf = (iso: string): number => Math.floor(Date.parse(iso) / 3_600_000)
  const b = (source: 'claude' | 'codex', model: string, res: Bucket['res'], hour: number | null, day: string): Bucket => ({
    ...emptyBucket(source, model, false, 'standard', res, hour, day), input: 10, output: 5, requests: 1, outputFinal: 1,
  })
  // 22:30 UTC on 1 September is 00:30 on 2 September in Berlin: stored under the UTC day, exported under the local one.
  const buckets: Bucket[] = [
    b('codex', 'gpt-5.3-codex', 'h', hourOf('2026-09-01T22:00:00Z'), '2026-09-01'),
    b('claude', 'claude-opus-4-6', 'd', null, '2026-09-02'),
    b('claude', 'claude-opus-4-6', 'h', hourOf('2026-09-01T21:00:00Z'), '2026-09-01'),
    b('claude', 'claude-sonnet-4-6', 'h', hourOf('2026-09-01T22:00:00Z'), '2026-09-01'),
    b('claude', 'claude-opus-4-6', 'h', hourOf('2026-09-01T22:00:00Z'), '2026-09-01'),
    b('claude', 'claude-opus-4-6', 'm', null, '2026-07'),
    b('claude', 'claude-opus-4-6', 'd', null, '2026-08-31'),
  ]
  const agg = Aggregator.fromSnapshot({
    version: 5, buckets, cursors: {}, pending: {}, sessions: {}, attribution: 'none',
    rollup: { lastRun: 0, hourRetentionDays: 0, retentionDays: 0 }, firstIngest: NOW - 86_400_000,
  }, 'none')
  const rows = csvRows(toCsv(agg, { from: '2026-07-01', to: '2026-09-03', label: 'x', preset: 'custom' }, cfg, berlin)).slice(1, -1)
  assert.deepEqual(rows.map((r) => [r[0], r[1], r[2], r[3], r[6]]), [
    ['2026-07-01', '', 'claude', 'claude-opus-4-6', 'm'],
    ['2026-08-31', '', 'claude', 'claude-opus-4-6', 'd'],
    ['2026-09-01', String(hourOf('2026-09-01T21:00:00Z')), 'claude', 'claude-opus-4-6', 'h'],
    ['2026-09-02', '', 'claude', 'claude-opus-4-6', 'd'],
    ['2026-09-02', String(hourOf('2026-09-01T22:00:00Z')), 'claude', 'claude-opus-4-6', 'h'],
    ['2026-09-02', String(hourOf('2026-09-01T22:00:00Z')), 'claude', 'claude-sonnet-4-6', 'h'],
    ['2026-09-02', String(hourOf('2026-09-01T22:00:00Z')), 'codex', 'gpt-5.3-codex', 'h'],
  ])
  const json = JSON.parse(toJson(agg, { from: '2026-07-01', to: '2026-09-03', label: 'x', preset: 'custom' }, cfg, berlin, NOW)) as { buckets: { day: string }[] }
  assert.deepEqual(json.buckets.map((x) => x.day), rows.map((r) => r[0]))
})
