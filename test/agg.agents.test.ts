// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The agent tables: what the aggregator takes from a Claude transcript for the Agents section,
 * and what it never takes. The paths are laid out the way Claude Code writes them — an agent
 * at `<projects>/<slug>/<sessionId>/subagents/agent-<id>.jsonl`, a workflow run's agents one
 * level deeper under `subagents/workflows/<wf>/` beside the run's `journal.jsonl`.
 */

import { strict as assert } from 'node:assert'
import { after, test } from 'node:test'
import * as fs from 'fs'
import * as path from 'path'
import { adapterFor } from '../src/adapters'
import { AGENT_RETENTION_DAYS, EARLIER_KEY } from '../src/agentTree'
import {
  AGENT_ID_MAX_CHARS, AGENT_MODEL_MAX_CHARS, AGENT_MODELS_MAX, AGENT_NAME_MAX_CHARS, AGENT_TABLES_REVISION, Aggregator,
  IngestContext, claudePlacement, cleanAgentId, cleanAgentName, parseAgentMeta, rejectedOf,
} from '../src/agg'
import { agentTranscriptsOf, configureRoots } from '../src/discover'
import { projectKeyOf } from '../src/project'
import { agentRows, agentsCsv, toCsv, toJson, toolsCsv } from '../src/exporter'
import { AGENT_META_MAX_BYTES, agentReplayFiles, readAgentMeta, replayAgents, scan } from '../src/scan'
import { newCursor } from '../src/tail'
import { TimeConfig } from '../src/time'
import { AgentLaunch, AgentRec, Snapshot, STATE_VERSION, TOOL_NAME_MAX_CHARS } from '../src/types'
import { markdownDocument } from '../src/textViews'
import { agentTreeFor, buildViewModel } from '../src/viewModel'
import {
  CLAUDE_ROOT, CLAUDE_SLUG, agentResultLine, agentToolUseLine, apiErrorLine, claudeLine, codexTokenCount, compactBoundaryLine, ctxFor, iso,
  journalLine, metaJson, promptLine, queueOperationLine, tmpDir, workflowResultLine,
} from './fixtures/helpers'
import { NOW as VNOW, makeConfig, makeInput } from './fixtures/viewFixtures'

/** Roots are module state; the next test file must not inherit a scratch directory. */
after(() => { configureRoots() })

const DAY = 86_400_000
const T0 = Date.UTC(2026, 8, 20, 10, 0, 0)
const utc: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }

const SESSION = '5e551011-0a1b-4c2d-8e3f-000000000001'
const WF = 'wf_0a1b2c3d-123'
const SLUG_DIR = path.join(CLAUDE_ROOT, CLAUDE_SLUG)
const MAIN = path.join(SLUG_DIR, `${SESSION}.jsonl`)
const AGENT = path.join(SLUG_DIR, SESSION, 'subagents', 'agent-abc123.jsonl')
const NESTED = path.join(SLUG_DIR, SESSION, 'subagents', 'agent-0ff1ce.jsonl')
const WF_AGENT = path.join(SLUG_DIR, SESSION, 'subagents', 'workflows', WF, 'agent-def456.jsonl')
const JOURNAL = path.join(SLUG_DIR, SESSION, 'subagents', 'workflows', WF, 'journal.jsonl')

const MAIN_CTX = ctxFor({ file: MAIN })
const AGENT_CTX = ctxFor({ file: AGENT, isSub: true })
const NESTED_CTX = ctxFor({ file: NESTED, isSub: true })
const WF_CTX = ctxFor({ file: WF_AGENT, isSub: true })
const JOURNAL_CTX = ctxFor({ file: JOURNAL, isSub: true })

const TOTALS = { tokens: 12_345, durationMs: 28_000, toolUses: 3 }

function agentOf(agg: Aggregator, file: string): AgentRec {
  const rec = new Map(agg.agentEntries()).get(file)
  assert.ok(rec, `no agent record for ${file}`)
  return rec
}

function launchOf(agg: Aggregator, toolUseId: string): AgentLaunch {
  const launch = agg.launches().find((l) => l.toolUseId === toolUseId)
  assert.ok(launch, `no launch ${toolUseId}`)
  return launch
}

/** Everything the counting side owns in a snapshot — what an agents-only pass may not change. */
function counting(agg: Aggregator): string {
  const s = agg.toSnapshot()
  return JSON.stringify({
    buckets: s.buckets, cursors: s.cursors, pending: s.pending, sessions: s.sessions,
    attribution: s.attribution, rollup: s.rollup, firstIngest: s.firstIngest,
    tools: s.tools, toolsTruncated: s.toolsTruncated,
  })
}

function agentTables(agg: Aggregator): Pick<Snapshot, 'agents' | 'launches' | 'mains' | 'runs'> {
  const s = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  return { agents: s.agents, launches: s.launches, mains: s.mains, runs: s.runs }
}

/** The journal agents of the one run of these tests, as the snapshot writes them. */
function journalOf(agg: Aggregator): Array<{ agentId: string; outcome: string | null }> {
  const run = agg.runs().find((r) => r.workflowId === WF)
  return (run?.agents ?? []).map((a) => ({ agentId: a.agentId, outcome: a.outcome }))
}

// ---------------------------------------------------------------------------
// Placement
// ---------------------------------------------------------------------------

test('claudePlacement anchors on the nearest subagents directory, at both depths', () => {
  assert.deepEqual(claudePlacement(MAIN, false), { slug: CLAUDE_SLUG, parent: null, sessionFile: null, workflowId: null })
  assert.deepEqual(claudePlacement(AGENT, true), { slug: CLAUDE_SLUG, parent: SESSION, sessionFile: MAIN, workflowId: null })
  // One level deeper: counting levels up would take `workflows` for the session here.
  assert.deepEqual(claudePlacement(WF_AGENT, true), { slug: CLAUDE_SLUG, parent: SESSION, sessionFile: MAIN, workflowId: WF })
  assert.equal(claudePlacement(JOURNAL, true).workflowId, WF)
  // A file directly in `workflows/` belongs to no run.
  const loose = path.join(SLUG_DIR, SESSION, 'subagents', 'workflows', 'agent-abc123.jsonl')
  assert.deepEqual(claudePlacement(loose, true), { slug: CLAUDE_SLUG, parent: SESSION, sessionFile: MAIN, workflowId: null })
  // Without a `subagents` directory the reading stays what it always was.
  const odd = path.join(SLUG_DIR, SESSION, 'elsewhere', 'agent-abc123.jsonl')
  assert.deepEqual(claudePlacement(odd, true), { slug: CLAUDE_SLUG, parent: SESSION, sessionFile: null, workflowId: null })
})

// 1.14 P4 (pinned and changed: the record's project is the session folder's key, no longer its slug — §3 A1 rule 1).
test('a workflow agent\'s session record names its real session and project', () => {
  const agg = new Aggregator()
  const ctx = ctxFor({ file: WF_AGENT, isSub: true, attribution: 'session', projectSalt: 'salt' })
  agg.addClaudeLine(claudeLine({ id: 'w1', ts: T0, cwd: null, sessionId: null, agentId: 'def456', usage: { input: 1 } }), ctx)
  const rec = agg.sessions()[0]
  // Before the fix these were "workflows" and "subagents".
  assert.equal(rec.parent, SESSION)
  assert.equal(rec.project, projectKeyOf('salt', CLAUDE_SLUG))
  assert.equal(rec.isSub, true)
})

// ---------------------------------------------------------------------------
// Agent and main session records
// ---------------------------------------------------------------------------

test('an agent transcript gets its record on the first counted line, with the dedupe the buckets use', () => {
  const agg = new Aggregator()
  // The prompt that opens an agent's transcript is not counted and makes no record.
  const prompt = JSON.stringify({
    parentUuid: null, isSidechain: true, agentId: 'abc123', type: 'user',
    message: { role: 'user', content: 'synthetic agent prompt' }, timestamp: iso(T0 - 100),
  })
  assert.equal(agg.addClaudeLine(prompt, AGENT_CTX), false)
  assert.equal(agg.agents().length, 0)

  const base = { input: 100, cacheWrite: 2000, cacheWrite1h: 500, cacheRead: 5000 }
  agg.addClaudeLine(claudeLine({ id: 'msg_1', ts: T0, agentId: 'abc123', usage: { ...base, output: 5, thinking: 1 } }), AGENT_CTX)
  agg.addClaudeLine(claudeLine({ id: 'msg_1', ts: T0 + 400, agentId: 'abc123', usage: { ...base, output: 40, thinking: 3 }, final: true }), AGENT_CTX)
  // A snapshot that shrinks must not subtract, a line read twice must not add.
  agg.addClaudeLine(claudeLine({ id: 'msg_1', ts: T0 + 500, agentId: 'abc123', usage: { ...base, output: 30 } }), AGENT_CTX)
  agg.addClaudeLine(claudeLine({ id: 'msg_1', ts: T0 + 400, agentId: 'abc123', usage: { ...base, output: 40, thinking: 3 }, final: true }), AGENT_CTX)
  agg.addClaudeLine(claudeLine({ id: 'msg_2', ts: T0 + 60_000, model: 'claude-sonnet-4-6', agentId: 'abc123', usage: { input: 7, output: 3 } }), AGENT_CTX)

  assert.deepEqual(agentOf(agg, AGENT), {
    source: 'claude',
    agentId: 'abc123',
    sessionId: SESSION,
    sessionFile: MAIN,
    workflowId: null,
    meta: null,
    metaTries: 0,
    spawnerFile: null,
    firstTs: T0,
    lastTs: T0 + 60_000,
    models: ['claude-opus-4-6', 'claude-sonnet-4-6'],
    input: 107, cacheWrite: 2000, cacheWrite1h: 500, cacheRead: 5000,
    output: 43, reasoning: 3, requests: 2, outputFinal: 1, toolCalls: 0,
    outcome: null,
    outcomeTs: null,
    outcomeStatus: null,
    // 1.6 N3: no request of it was rejected.
    rejected: null,
    // 1.6 N5: it called no tool.
    lastTool: null,
    lastToolTs: null,
    // 1.6 N8: every line of the fixture is written at `high`; L2: its newest request, msg_2, had
    // 7 tokens of input and nothing cached (1.6 P9, pinned and changed: the record's shape).
    effort: 'high',
    efforts: ['high'],
    lastContext: 7,
    // 1.6 P13a (O3, pinned and changed: the record's shape): no tool result marked as an error, no
    // cache miss, the version every fixture line is written by, no permission mode (its prompt line
    // names none), no compaction.
    toolErrors: 0,
    cacheMisses: {},
    cacheMissedTokens: 0,
    ccVersion: '9.9.9',
    permissionMode: null,
    compactions: 0,
    lastCompaction: null,
  })
  // The buckets hold the same figures: the record follows them, it does not count on its own.
  const sub = agg.all().filter((b) => b.isSub)
  assert.equal(sub.reduce((s, b) => s + b.output, 0), 43)
  assert.equal(sub.reduce((s, b) => s + b.requests, 0), 2)
  assert.equal(sub.reduce((s, b) => s + b.outputFinal, 0), 1)
})

test('an agent lists at most eight real model ids, in the order it used them', () => {
  const agg = new Aggregator()
  for (let i = 0; i < AGENT_MODELS_MAX + 4; i++) {
    agg.addClaudeLine(claudeLine({ id: `m${i}`, ts: T0 + i, model: `claude-test-${i}`, agentId: 'abc123', usage: { input: 1 } }), AGENT_CTX)
  }
  const rec = agentOf(agg, AGENT)
  assert.equal(rec.models.length, AGENT_MODELS_MAX)
  assert.deepEqual(rec.models.slice(0, 2), ['claude-test-0', 'claude-test-1'])
  assert.equal(rec.requests, AGENT_MODELS_MAX + 4)
  // A model string outside the alphabet is no model id; the line still counts.
  const other = new Aggregator()
  other.addClaudeLine(claudeLine({ id: 'x', ts: T0, model: 'claude <b>opus</b>', agentId: 'abc123', usage: { input: 1 } }), AGENT_CTX)
  assert.deepEqual(agentOf(other, AGENT).models, [])
  assert.equal(agentOf(other, AGENT).requests, 1)
})

test('no record for a file below subagents that is no agent, nor from a line without a time', () => {
  const agg = new Aggregator()
  const notes = path.join(SLUG_DIR, SESSION, 'subagents', 'notes.jsonl')
  assert.equal(agg.addClaudeLine(claudeLine({ id: 'n1', ts: T0, usage: { input: 1 } }), ctxFor({ file: notes, isSub: true })), true)
  const upper = path.join(SLUG_DIR, SESSION, 'subagents', 'agent-ABC.jsonl')
  agg.addClaudeLine(claudeLine({ id: 'n2', ts: T0, usage: { input: 1 } }), ctxFor({ file: upper, isSub: true }))
  assert.equal(agg.agents().length, 0)
  assert.equal(agg.all().reduce((s, b) => s + b.requests, 0), 2)

  // A record's times are the lines' own: without one there is no record, only the count.
  const raw = JSON.parse(claudeLine({ id: 'late', ts: T0, agentId: 'abc123', usage: { input: 9 } })) as Record<string, unknown>
  delete raw.timestamp
  const timeless = new Aggregator()
  assert.equal(timeless.addClaudeLine(JSON.stringify(raw), AGENT_CTX), true)
  assert.equal(timeless.agents().length, 0)
  assert.equal(timeless.all()[0].input, 9)
})

test('an agent\'s tool calls are the increments the tool table gets: streamed duplicates count once', () => {
  const agg = new Aggregator()
  // Two parallel Reads on two lines of one message; the stream repeats the second line.
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0, agentId: 'abc123', usage: { input: 5 }, tools: [{ name: 'Read', id: 'toolu_r1' }] }), AGENT_CTX)
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0 + 10, agentId: 'abc123', usage: { input: 5 }, tools: [{ name: 'Read', id: 'toolu_r2' }] }), AGENT_CTX)
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0 + 20, agentId: 'abc123', usage: { input: 5 }, tools: [{ name: 'Read', id: 'toolu_r2' }] }), AGENT_CTX)
  // Blocks without an id: the max-per-name rule.
  agg.addClaudeLine(claudeLine({ id: 'm2', ts: T0 + 30, agentId: 'abc123', usage: { input: 5 }, tools: [{ name: 'Bash', id: null }, { name: 'Bash', id: null }] }), AGENT_CTX)
  agg.addClaudeLine(claudeLine({ id: 'm2', ts: T0 + 40, agentId: 'abc123', usage: { input: 5 }, tools: [{ name: 'Bash', id: null }] }), AGENT_CTX)
  assert.equal(agentOf(agg, AGENT).toolCalls, 4)
  assert.equal(agg.tools().rows.reduce((s, t) => s + t.calls, 0), 4)
})

test('a main transcript keeps a session record for the tree, whatever attribution says', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0, usage: { input: 10, cacheRead: 90, output: 5 } }), MAIN_CTX)
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0 + 300, usage: { input: 10, cacheRead: 90, output: 25 }, final: true, tools: [{ name: 'Read', id: 'toolu_1' }] }), MAIN_CTX)
  agg.addClaudeLine(claudeLine({ id: 'm2', ts: T0 + 90_000, model: 'claude-sonnet-4-6', usage: { input: 4, output: 2 } }), MAIN_CTX)
  assert.equal(agg.sessions().length, 0, 'attribution is off: no session table')
  assert.deepEqual(agg.mainEntries(), [[MAIN, {
    source: 'claude',
    sessionId: SESSION,
    firstTs: T0,
    lastTs: T0 + 90_000,
    models: ['claude-opus-4-6', 'claude-sonnet-4-6'],
    input: 14, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 90,
    output: 27, reasoning: 0, requests: 2, outputFinal: 1, toolCalls: 1,
    // 1.6 P13a (O3, pinned and changed: the record's shape): the version that wrote its lines; no
    // permission mode, no compaction. None of an agent's own fields.
    ccVersion: '9.9.9', permissionMode: null, compactions: 0, lastCompaction: null,
    // 1.8 P5 (§0a.2, pinned and changed: the record's shape): m1 read the cache — its first line's time,
    // no write before it (no TTL class), its size over both lines, its stop reason; m2 touched no cache.
    lastRequest: { at: T0, ttl: null, context: 10 + 90 + 25, model: 'claude-opus-4-6', stop: 'end_turn', replyPending: false },
    // 1.9 P17 (§0a.1, pinned and changed: the record's shape): no user line came after its first reply.
    lastUserAt: null,
  }]])
  assert.equal(agg.agents().length, 0)
  // The open message knows which record holds it — by name, not by path.
  const snap = agg.toSnapshot()
  assert.equal(snap.pending.m1.main, SESSION)
  assert.equal(snap.pending.m1.agent, undefined)
})

test('an open message from a version 6 snapshot is linked by its next line and adds its growth', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'a1', ts: T0, agentId: 'abc123', usage: { input: 50, output: 10 } }), AGENT_CTX)
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  // What a version 6 build left: the counting, and no agent tables or links.
  snap.version = 6
  delete snap.pending.a1.agent
  const old = Aggregator.fromSnapshot(snap)
  assert.equal(old.agents().length, 0)
  old.addClaudeLine(claudeLine({ id: 'a1', ts: T0 + 500, agentId: 'abc123', usage: { input: 50, output: 30 }, final: true }), AGENT_CTX)
  const rec = agentOf(old, AGENT)
  // The growth only: the part before is the replay's to rebuild, never counted twice.
  assert.equal(rec.output, 20)
  assert.equal(rec.input, 0)
  assert.equal(rec.requests, 0)
  assert.equal(rec.outputFinal, 1)
  assert.equal(old.toSnapshot().pending.a1.agent, 'agent-abc123')
  // A message held by another transcript adds nothing here.
  old.addClaudeLine(claudeLine({ id: 'a1', ts: T0 + 600, agentId: 'abc123', usage: { input: 50, output: 60 } }), NESTED_CTX)
  assert.equal(new Map(old.agentEntries()).has(NESTED), false)
  assert.equal(rec.output, 20)
})

// ---------------------------------------------------------------------------
// Launches, results, notifications
// ---------------------------------------------------------------------------

test('an Agent or Task tool_use is a launch, made once however often the stream repeats it', () => {
  const agg = new Aggregator()
  const line = agentToolUseLine({ id: 'msg_l', ts: T0, toolUseId: 'toolu_01A', subagentType: 'Explore', model: 'haiku', background: true, final: false })
  assert.equal(agg.addClaudeLine(line, MAIN_CTX), true)
  agg.addClaudeLine(line, MAIN_CTX)
  agg.addClaudeLine(agentToolUseLine({ id: 'msg_l', ts: T0 + 300, toolUseId: 'toolu_01A', subagentType: 'Explore', model: 'haiku', background: true }), MAIN_CTX)
  agg.addClaudeLine(agentToolUseLine({ id: 'msg_t', ts: T0 + 1000, toolUseId: 'toolu_01B', name: 'Task', model: null }), MAIN_CTX)
  // Any other tool is no launch.
  agg.addClaudeLine(claudeLine({ id: 'msg_b', ts: T0 + 2000, tools: [{ name: 'Bash', id: 'toolu_bash' }] }), MAIN_CTX)

  assert.deepEqual(agg.launches(), [
    {
      toolUseId: 'toolu_01A', file: MAIN, ts: T0, agentId: null, typeHint: 'Explore', modelHint: 'haiku',
      background: true, outcome: null, outcomeTs: null, outcomeStatus: null, totals: null,
    },
    {
      toolUseId: 'toolu_01B', file: MAIN, ts: T0 + 1000, agentId: null, typeHint: null, modelHint: null,
      background: false, outcome: null, outcomeTs: null, outcomeStatus: null, totals: null,
    },
  ])
  // The launching message is one request with one tool call, however often it was read.
  const main = agg.mains()[0]
  assert.equal(main.requests, 3)
  assert.equal(main.toolCalls, 3)
  assert.deepEqual(agg.tools().rows.map((t) => [t.name, t.calls]), [['Agent', 1], ['Bash', 1], ['Task', 1]])
})

test('a launch takes its hints only when they fit the alphabet and the cap', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(agentToolUseLine({
    id: 'm1', ts: T0, toolUseId: 'toolu_hint', subagentType: 'Explore <img src=x onerror=alert(1)>', model: 'o'.repeat(AGENT_NAME_MAX_CHARS + 1),
  }), MAIN_CTX)
  agg.addClaudeLine(agentToolUseLine({ id: 'm2', ts: T0, toolUseId: 'toolu_<script>' }), MAIN_CTX)
  agg.addClaudeLine(agentToolUseLine({ id: 'm3', ts: T0, toolUseId: 'toolu_ok', subagentType: 'plugin:reviewer@v2', model: 'claude-opus-4-6' }), MAIN_CTX)
  assert.deepEqual(agg.launches().map((l) => [l.toolUseId, l.typeHint, l.modelHint]), [
    ['toolu_hint', null, null],
    ['toolu_ok', 'plugin:reviewer@v2', 'claude-opus-4-6'],
  ])
})

test('the parent\'s result names the agent and maps its status', () => {
  // 1.6 D7: a stop is not a failure. `killed`, `cancelled` and `stopped` are a stop of their own;
  // only `failed`, `error` and `timeout` fail. The parent's word is kept beside the outcome.
  const cases: Array<[string, AgentLaunch['outcome'], AgentLaunch['outcomeStatus']]> = [
    ['async_launched', 'launched', null],
    ['completed', 'completed', 'completed'],
    ['failed', 'failed', 'failed'],
    ['error', 'failed', 'error'],
    ['timeout', 'failed', 'timeout'],
    ['killed', 'stopped', 'killed'],
    ['cancelled', 'stopped', 'cancelled'],
    ['stopped', 'stopped', 'stopped'],
    ['paused', null, null],
    ['Killed', null, null],
    ['', null, null],
  ]
  for (const [status, want, word] of cases) {
    const agg = new Aggregator()
    agg.addClaudeLine(agentToolUseLine({ id: 'm', ts: T0, toolUseId: 'toolu_s' }), MAIN_CTX)
    agg.addClaudeLine(agentResultLine({ ts: T0 + 5000, toolUseId: 'toolu_s', agentId: 'abc123', status, totals: TOTALS }), MAIN_CTX)
    const launch = launchOf(agg, 'toolu_s')
    assert.equal(launch.agentId, 'abc123', status)
    assert.equal(launch.outcome, want, status)
    assert.equal(launch.outcomeStatus, word, status)
    assert.equal(launch.outcomeTs, want === 'completed' || want === 'failed' || want === 'stopped' ? T0 + 5000 : null, status)
    // The parent's report is kept for a completed sync agent only.
    assert.deepEqual(launch.totals, want === 'completed' ? TOTALS : null, status)
  }
  // A report missing one of its three numbers is no report.
  const partial = new Aggregator()
  partial.addClaudeLine(agentResultLine({ ts: T0, toolUseId: 'toolu_p', agentId: 'abc123', totals: { tokens: 5, durationMs: -1, toolUses: 1 } }), MAIN_CTX)
  assert.equal(launchOf(partial, 'toolu_p').totals, null)
  assert.equal(launchOf(partial, 'toolu_p').outcome, 'completed')
})

test('a result without its launch line stands in for it; the usage it reports is never counted', () => {
  const agg = new Aggregator()
  assert.equal(agg.addClaudeLine(agentResultLine({ ts: T0, toolUseId: 'toolu_x', agentId: 'abc123', totals: TOTALS }), MAIN_CTX), true)
  assert.equal(agg.addClaudeLine(agentResultLine({ ts: T0 + 10, toolUseId: 'toolu_y', agentId: 'def456', status: 'async_launched' }), MAIN_CTX), true)
  assert.deepEqual(launchOf(agg, 'toolu_x'), {
    toolUseId: 'toolu_x', file: MAIN, ts: T0, agentId: 'abc123', typeHint: null, modelHint: null,
    background: false, outcome: 'completed', outcomeTs: T0, outcomeStatus: 'completed', totals: TOTALS,
  })
  assert.equal(launchOf(agg, 'toolu_y').background, true)
  // The agent's own usage summary rides on the result; it was counted in the agent's transcript.
  assert.equal(agg.all().length, 0)
  assert.equal(agg.mains().length, 0)
  // Read again, the same result changes nothing.
  assert.equal(agg.addClaudeLine(agentResultLine({ ts: T0, toolUseId: 'toolu_x', agentId: 'abc123', totals: TOTALS }), MAIN_CTX), false)
})

test('a result reaches the agent record in either order, and brings the spawner', () => {
  const launch = agentToolUseLine({ id: 'm', ts: T0, toolUseId: 'toolu_s' })
  const agentLine = claudeLine({ id: 's1', ts: T0 + 1000, agentId: 'abc123', usage: { input: 1 } })
  const result = agentResultLine({ ts: T0 + 9000, toolUseId: 'toolu_s', agentId: 'abc123', totals: TOTALS })
  // The agent's transcript first — a sync agent is done before its parent writes the result.
  const live = new Aggregator()
  live.addClaudeLine(launch, MAIN_CTX)
  live.addClaudeLine(agentLine, AGENT_CTX)
  live.addClaudeLine(result, MAIN_CTX)
  // The parent's transcript read whole first — the order of a cold scan.
  const cold = new Aggregator()
  cold.addClaudeLine(launch, MAIN_CTX)
  cold.addClaudeLine(result, MAIN_CTX)
  cold.addClaudeLine(agentLine, AGENT_CTX)
  for (const agg of [live, cold]) {
    const rec = agentOf(agg, AGENT)
    assert.equal(rec.outcome, 'completed')
    assert.equal(rec.outcomeTs, T0 + 9000)
    assert.equal(rec.spawnerFile, MAIN)
  }
})

test('a task notification ends a background launch; an unknown id is someone else\'s task', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(agentToolUseLine({ id: 'm', ts: T0, toolUseId: 'toolu_bg', background: true }), MAIN_CTX)
  agg.addClaudeLine(agentResultLine({ ts: T0 + 100, toolUseId: 'toolu_bg', agentId: 'abc123', status: 'async_launched' }), MAIN_CTX)
  agg.addClaudeLine(claudeLine({ id: 's1', ts: T0 + 1000, agentId: 'abc123', usage: { input: 1 } }), AGENT_CTX)
  assert.equal(launchOf(agg, 'toolu_bg').outcome, 'launched')
  assert.equal(agentOf(agg, AGENT).outcome, null)

  // A background shell task reports the same way; its tool call is no launch of an agent.
  assert.equal(agg.addClaudeLine(queueOperationLine({ ts: T0 + 2000, toolUseId: 'toolu_bash', status: 'completed' }), MAIN_CTX), false)
  assert.equal(agg.addClaudeLine(queueOperationLine({ ts: T0 + 2000, toolUseId: null, status: 'completed' }), MAIN_CTX), false)
  // Taking the notification off the queue repeats its text and says nothing new.
  assert.equal(agg.addClaudeLine(queueOperationLine({ ts: T0 + 3000, toolUseId: 'toolu_bg', operation: 'remove' }), MAIN_CTX), false)
  // A status this build does not know is no result.
  assert.equal(agg.addClaudeLine(queueOperationLine({ ts: T0 + 4000, toolUseId: 'toolu_bg', status: 'paused' }), MAIN_CTX), false)
  assert.equal(launchOf(agg, 'toolu_bg').outcome, 'launched')

  assert.equal(agg.addClaudeLine(queueOperationLine({ ts: T0 + 5000, toolUseId: 'toolu_bg', status: 'completed' }), MAIN_CTX), true)
  assert.equal(launchOf(agg, 'toolu_bg').outcome, 'completed')
  assert.equal(launchOf(agg, 'toolu_bg').outcomeTs, T0 + 5000)
  assert.equal(launchOf(agg, 'toolu_bg').totals, null, 'a notification carries no report')
  assert.equal(agentOf(agg, AGENT).outcome, 'completed')
  assert.equal(agentOf(agg, AGENT).outcomeTs, T0 + 5000)
  // A launch report read again does not revive a finished agent.
  assert.equal(agg.addClaudeLine(agentResultLine({ ts: T0 + 100, toolUseId: 'toolu_bg', agentId: 'abc123', status: 'async_launched' }), MAIN_CTX), false)
  assert.equal(launchOf(agg, 'toolu_bg').outcome, 'completed')

  const failing = new Aggregator()
  failing.addClaudeLine(agentToolUseLine({ id: 'm', ts: T0, toolUseId: 'toolu_f', background: true }), MAIN_CTX)
  failing.addClaudeLine(queueOperationLine({ ts: T0 + 700, toolUseId: 'toolu_f', status: 'failed' }), MAIN_CTX)
  assert.equal(launchOf(failing, 'toolu_f').outcome, 'failed')
  assert.equal(launchOf(failing, 'toolu_f').outcomeTs, T0 + 700)
})

test('a stop the parent records is a stop, not a failure, and keeps the parent\'s word', () => {
  // 1.6 D7 (§0a.0): the notification's `killed`, `cancelled` and `stopped` are a stop; its word is
  // kept for the sentence, and reaches the agent's record with the outcome.
  for (const word of ['killed', 'cancelled', 'stopped'] as const) {
    const agg = new Aggregator()
    agg.addClaudeLine(agentToolUseLine({ id: 'm', ts: T0, toolUseId: 'toolu_bg', background: true }), MAIN_CTX)
    agg.addClaudeLine(agentResultLine({ ts: T0 + 100, toolUseId: 'toolu_bg', agentId: 'abc123', status: 'async_launched' }), MAIN_CTX)
    agg.addClaudeLine(claudeLine({ id: 's1', ts: T0 + 1000, agentId: 'abc123', usage: { input: 1 } }), AGENT_CTX)
    assert.equal(launchOf(agg, 'toolu_bg').outcomeStatus, null, 'launched carries no word')
    assert.equal(agg.addClaudeLine(queueOperationLine({ ts: T0 + 5000, toolUseId: 'toolu_bg', status: word }), MAIN_CTX), true)
    const launch = launchOf(agg, 'toolu_bg')
    assert.deepEqual([launch.outcome, launch.outcomeStatus, launch.outcomeTs], ['stopped', word, T0 + 5000], word)
    const rec = agentOf(agg, AGENT)
    assert.deepEqual([rec.outcome, rec.outcomeStatus, rec.outcomeTs], ['stopped', word, T0 + 5000], word)
    // The same stop reported again in another word is the same stop: the first word and time stay.
    const again = word === 'killed' ? 'stopped' : 'killed'
    assert.equal(agg.addClaudeLine(queueOperationLine({ ts: T0 + 6000, toolUseId: 'toolu_bg', status: again }), MAIN_CTX), false)
    assert.deepEqual([launchOf(agg, 'toolu_bg').outcomeStatus, agentOf(agg, AGENT).outcomeStatus], [word, word])
    // A later end of another kind replaces it, word and time together.
    assert.equal(agg.addClaudeLine(queueOperationLine({ ts: T0 + 7000, toolUseId: 'toolu_bg', status: 'completed' }), MAIN_CTX), true)
    assert.deepEqual([agentOf(agg, AGENT).outcome, agentOf(agg, AGENT).outcomeStatus, agentOf(agg, AGENT).outcomeTs],
      ['completed', 'completed', T0 + 7000])
  }
  // A failure keeps its own word too: `failed`, `error` and `timeout` fail, and say which.
  for (const word of ['failed', 'error', 'timeout'] as const) {
    const agg = new Aggregator()
    agg.addClaudeLine(agentToolUseLine({ id: 'm', ts: T0, toolUseId: 'toolu_f', background: true }), MAIN_CTX)
    agg.addClaudeLine(queueOperationLine({ ts: T0 + 700, toolUseId: 'toolu_f', status: word }), MAIN_CTX)
    assert.deepEqual([launchOf(agg, 'toolu_f').outcome, launchOf(agg, 'toolu_f').outcomeStatus], ['failed', word], word)
  }
  // The cold scan's order: the parent's transcript first, the agent's after — the record adopts
  // the stop with its word when it is made.
  const cold = new Aggregator()
  cold.addClaudeLine(agentToolUseLine({ id: 'm', ts: T0, toolUseId: 'toolu_bg', background: true }), MAIN_CTX)
  cold.addClaudeLine(agentResultLine({ ts: T0 + 100, toolUseId: 'toolu_bg', agentId: 'abc123', status: 'async_launched' }), MAIN_CTX)
  cold.addClaudeLine(queueOperationLine({ ts: T0 + 5000, toolUseId: 'toolu_bg', status: 'killed' }), MAIN_CTX)
  cold.addClaudeLine(claudeLine({ id: 's1', ts: T0 + 1000, agentId: 'abc123', usage: { input: 1 } }), AGENT_CTX)
  const rec = agentOf(cold, AGENT)
  assert.deepEqual([rec.outcome, rec.outcomeStatus, rec.outcomeTs], ['stopped', 'killed', T0 + 5000])
  // A word the map does not know is no end at all.
  const odd = new Aggregator()
  odd.addClaudeLine(agentToolUseLine({ id: 'm', ts: T0, toolUseId: 'toolu_o', background: true }), MAIN_CTX)
  assert.equal(odd.addClaudeLine(queueOperationLine({ ts: T0 + 700, toolUseId: 'toolu_o', status: 'aborted' }), MAIN_CTX), false)
  assert.deepEqual([launchOf(odd, 'toolu_o').outcome, launchOf(odd, 'toolu_o').outcomeStatus], [null, null])
})

test('the parent\'s word survives a snapshot round trip, and a stop without its word is no outcome', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(agentToolUseLine({ id: 'm', ts: T0, toolUseId: 'toolu_bg', background: true }), MAIN_CTX)
  agg.addClaudeLine(agentResultLine({ ts: T0 + 100, toolUseId: 'toolu_bg', agentId: 'abc123', status: 'async_launched' }), MAIN_CTX)
  agg.addClaudeLine(claudeLine({ id: 's1', ts: T0 + 1000, agentId: 'abc123', usage: { input: 1 } }), AGENT_CTX)
  agg.addClaudeLine(queueOperationLine({ ts: T0 + 5000, toolUseId: 'toolu_bg', status: 'cancelled' }), MAIN_CTX)
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  const back = Aggregator.fromSnapshot(snap)
  assert.deepEqual(JSON.parse(JSON.stringify(back.toSnapshot())), snap)
  assert.deepEqual([agentOf(back, AGENT).outcome, agentOf(back, AGENT).outcomeStatus], ['stopped', 'cancelled'])
  assert.deepEqual([launchOf(back, 'toolu_bg').outcome, launchOf(back, 'toolu_bg').outcomeStatus], ['stopped', 'cancelled'])

  const edit = (agent: Record<string, unknown>, launch: Record<string, unknown>): Aggregator => {
    const s = JSON.parse(JSON.stringify(snap)) as Snapshot
    const raw = s as unknown as Record<string, Record<string, Record<string, unknown>>>
    for (const [k, v] of Object.entries(agent)) {
      if (v === undefined) delete raw.agents[AGENT][k]
      else raw.agents[AGENT][k] = v
    }
    for (const [k, v] of Object.entries(launch)) {
      if (v === undefined) delete raw.launches.toolu_bg[k]
      else raw.launches.toolu_bg[k] = v
    }
    return Aggregator.fromSnapshot(s)
  }
  // Written before 1.6: a completion or a failure without a word keeps its outcome.
  const before = edit({ outcome: 'failed', outcomeStatus: undefined }, { outcome: 'completed', outcomeStatus: undefined })
  assert.deepEqual([agentOf(before, AGENT).outcome, agentOf(before, AGENT).outcomeStatus, agentOf(before, AGENT).outcomeTs],
    ['failed', null, T0 + 5000])
  assert.deepEqual([launchOf(before, 'toolu_bg').outcome, launchOf(before, 'toolu_bg').outcomeStatus], ['completed', null])
  // A stop needs its word — the sentence quotes it: without one it is no outcome, time and all.
  const wordless = edit({ outcomeStatus: undefined }, { outcomeStatus: null })
  assert.deepEqual([agentOf(wordless, AGENT).outcome, agentOf(wordless, AGENT).outcomeTs], [null, null])
  assert.deepEqual([launchOf(wordless, 'toolu_bg').outcome, launchOf(wordless, 'toolu_bg').outcomeTs], [null, null])
  // A word that is none of the seven, or says another outcome, is dropped; the outcome it says
  // nothing about stays where it can stand without one.
  const odd = edit({ outcome: 'failed', outcomeStatus: 'killed' }, { outcome: 'completed', outcomeStatus: 'EDITED <b>' })
  assert.deepEqual([agentOf(odd, AGENT).outcome, agentOf(odd, AGENT).outcomeStatus], ['failed', null])
  assert.deepEqual([launchOf(odd, 'toolu_bg').outcome, launchOf(odd, 'toolu_bg').outcomeStatus], ['completed', null])
  assert.equal(JSON.stringify(odd.toSnapshot()).includes('EDITED'), false)
})

// ---------------------------------------------------------------------------
// Workflow journal
// ---------------------------------------------------------------------------

// 1.6 P2b (§3 D2): this test pinned 1.5's journal, which wrote its result onto the agent's record
// and kept a result that came before its agent waiting in `journalResults`. The journal's view of
// an agent now lives in its run (`RunRec`) and is joined by the tree; the record keeps the
// parent's outcome alone. Rewritten to that rule — the journal-only cases are in agg.journal.test.ts.
test('the workflow journal records a result on its run, whichever is read first, the agent or the journal', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'w1', ts: T0, agentId: 'def456', usage: { input: 1 } }), WF_CTX)
  assert.equal(agentOf(agg, WF_AGENT).workflowId, WF)
  // A start makes the agent a member of its run now: it counts in the run's state.
  assert.equal(agg.addWorkflowJournalLine(journalLine({ type: 'started', agentId: 'def456' }), JOURNAL_CTX), true)
  assert.equal(agg.addWorkflowJournalLine(journalLine({ type: 'result', agentId: 'def456' }), JOURNAL_CTX), true)
  assert.deepEqual(journalOf(agg), [{ agentId: 'def456', outcome: 'completed' }])
  // The record keeps the parent's outcome alone; the journal writes none onto it, and no time.
  assert.deepEqual([agentOf(agg, WF_AGENT).outcome, agentOf(agg, WF_AGENT).outcomeTs], [null, null])
  // The same line again changes nothing.
  assert.equal(agg.addWorkflowJournalLine(journalLine({ type: 'result', agentId: 'def456' }), JOURNAL_CTX), false)

  // The ordering race: the journal was read before the agent's transcript. Nothing waits: the
  // run holds the result, and the record the transcript makes later is joined to it by id.
  const race = new Aggregator()
  race.addWorkflowJournalLine(journalLine({ type: 'started', agentId: 'def456' }), JOURNAL_CTX)
  race.addWorkflowJournalLine(journalLine({ type: 'result', agentId: 'def456' }), JOURNAL_CTX)
  assert.equal(race.agents().length, 0, 'a journal line makes no agent record')
  assert.deepEqual(journalOf(race), [{ agentId: 'def456', outcome: 'completed' }])
  race.addClaudeLine(claudeLine({ id: 'w1', ts: T0, agentId: 'def456', usage: { input: 1 } }), WF_CTX)
  assert.equal(agentOf(race, WF_AGENT).outcome, null)
  assert.deepEqual(journalOf(race), [{ agentId: 'def456', outcome: 'completed' }])

  // Nothing else in a journal is a start or an end.
  for (const raw of ['{"type":"result"', '{"type":"result","agentId":"<b>x</b>"}', '{"type":"other","agentId":"def456","result":1}',
    '[]', journalLine({ type: 'launched' })]) {
    assert.equal(agg.addWorkflowJournalLine(raw, JOURNAL_CTX), false, raw)
  }
  assert.deepEqual(journalOf(agg), [{ agentId: 'def456', outcome: 'completed' }])
})

test('the Claude adapter reads a journal as a journal, never as a transcript', () => {
  const claude = adapterFor('claude')
  const agg = new Aggregator()
  const cur = newCursor()
  // A line that would count if it were a transcript line counts nothing in a journal.
  assert.equal(claude.ingest(claudeLine({ id: 'j1', ts: T0, usage: { input: 100 } }), cur, JOURNAL_CTX, agg), false)
  assert.equal(claude.ingest(journalLine({ type: 'result', agentId: 'def456' }), cur, JOURNAL_CTX, agg), true)
  assert.equal(agg.all().length, 0)
  assert.deepEqual(journalOf(agg), [{ agentId: 'def456', outcome: 'completed' }])
  // Every other file goes on to the transcript reader.
  assert.equal(claude.ingest(claudeLine({ id: 'j2', ts: T0, agentId: 'def456', usage: { input: 1 } }), cur, WF_CTX, agg), true)
  assert.equal(agentOf(agg, WF_AGENT).requests, 1)
})

// ---------------------------------------------------------------------------
// The sidecar and the links it makes
// ---------------------------------------------------------------------------

test('the sidecar links an agent to its launch, in either order', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(agentToolUseLine({ id: 'm', ts: T0, toolUseId: 'toolu_bg', background: true }), MAIN_CTX)
  agg.addClaudeLine(queueOperationLine({ ts: T0 + 900, toolUseId: 'toolu_bg', status: 'completed' }), MAIN_CTX)
  agg.addClaudeLine(claudeLine({ id: 's1', ts: T0 + 100, agentId: 'abc123', usage: { input: 1 } }), AGENT_CTX)
  // No result named the agent, so nothing ties it to the launch yet.
  assert.equal(agentOf(agg, AGENT).spawnerFile, null)
  assert.equal(agentOf(agg, AGENT).outcome, null)
  assert.equal(agg.needsAgentMeta(AGENT), true)
  agg.setAgentMeta(AGENT, { agentType: 'Explore', model: 'haiku', spawnDepth: 1, toolUseId: 'toolu_bg', parentAgentId: null })
  const rec = agentOf(agg, AGENT)
  assert.deepEqual(rec.meta, { agentType: 'Explore', model: 'haiku', spawnDepth: 1, toolUseId: 'toolu_bg', parentAgentId: null })
  assert.equal(rec.metaTries, 1)
  assert.equal(rec.spawnerFile, MAIN)
  assert.equal(launchOf(agg, 'toolu_bg').agentId, 'abc123')
  // The launch's result goes to a record that had none.
  assert.equal(rec.outcome, 'completed')
  assert.equal(rec.outcomeTs, T0 + 900)
  assert.equal(agg.needsAgentMeta(AGENT), false)

  // A nested agent: its sidecar is read before the launch in its parent agent's transcript.
  const nested = new Aggregator()
  nested.addClaudeLine(claudeLine({ id: 'n1', ts: T0 + 200, agentId: '0ff1ce', usage: { input: 1 } }), NESTED_CTX)
  nested.setAgentMeta(NESTED, { agentType: 'Plan', model: null, spawnDepth: 2, toolUseId: 'toolu_nested', parentAgentId: null })
  assert.equal(agentOf(nested, NESTED).spawnerFile, null)
  nested.addClaudeLine(agentToolUseLine({ id: 'p1', ts: T0 + 150, toolUseId: 'toolu_nested', agentId: 'abc123', subagentType: 'Plan' }), AGENT_CTX)
  assert.equal(agentOf(nested, NESTED).spawnerFile, AGENT)
  assert.equal(launchOf(nested, 'toolu_nested').file, AGENT)
  assert.equal(launchOf(nested, 'toolu_nested').agentId, '0ff1ce')
})

test('a sidecar is asked for three times at most; what it holds is sanitised again on the way in', () => {
  const agg = new Aggregator()
  // No record, no sidecar.
  assert.equal(agg.needsAgentMeta(AGENT), false)
  agg.setAgentMeta(AGENT, { agentType: 'Explore', model: null, spawnDepth: 1, toolUseId: null, parentAgentId: null })
  assert.equal(agg.agents().length, 0)

  agg.addClaudeLine(claudeLine({ id: 's1', ts: T0, agentId: 'abc123', usage: { input: 1 } }), AGENT_CTX)
  for (let i = 1; i <= 3; i++) {
    assert.equal(agg.needsAgentMeta(AGENT), true, `try ${i}`)
    agg.setAgentMeta(AGENT, null)
    assert.equal(agentOf(agg, AGENT).metaTries, i)
  }
  assert.equal(agg.needsAgentMeta(AGENT), false)
  assert.equal(agentOf(agg, AGENT).meta, null)

  const dirty = new Aggregator()
  dirty.addClaudeLine(claudeLine({ id: 's1', ts: T0, agentId: 'abc123', usage: { input: 1 } }), AGENT_CTX)
  dirty.setAgentMeta(AGENT, { agentType: 'T'.repeat(41), model: 'opus', spawnDepth: 0, toolUseId: 'toolu bad', parentAgentId: null })
  assert.deepEqual(agentOf(dirty, AGENT).meta, { agentType: null, model: 'opus', spawnDepth: null, toolUseId: null, parentAgentId: null })
  // Nothing usable at all is a try, not an identity.
  const empty = new Aggregator()
  empty.addClaudeLine(claudeLine({ id: 's1', ts: T0, agentId: 'abc123', usage: { input: 1 } }), AGENT_CTX)
  empty.setAgentMeta(AGENT, { agentType: '<x>', model: '', spawnDepth: 1.5, toolUseId: '', parentAgentId: null })
  assert.equal(agentOf(empty, AGENT).meta, null)
  assert.equal(agentOf(empty, AGENT).metaTries, 1)
})

// ---------------------------------------------------------------------------
// Sanitisers
// ---------------------------------------------------------------------------

test('the sanitisers hold every free string to its alphabet and cap, and drop the rest whole', () => {
  for (const ok of ['general-purpose', 'Explore', 'plugin:reviewer@v2/x.y', 'claude-opus-4-6', 'a'.repeat(AGENT_NAME_MAX_CHARS)]) {
    assert.equal(cleanAgentName(ok), ok)
  }
  assert.equal(cleanAgentName('a'.repeat(AGENT_NAME_MAX_CHARS + 1)), null)
  assert.equal(cleanAgentName('m'.repeat(AGENT_MODEL_MAX_CHARS), AGENT_MODEL_MAX_CHARS), 'm'.repeat(AGENT_MODEL_MAX_CHARS))
  assert.equal(cleanAgentName('m'.repeat(AGENT_MODEL_MAX_CHARS + 1), AGENT_MODEL_MAX_CHARS), null)
  const hostile: unknown[] = [
    '', 'two words', '<script>', 'quote"', "it's", 'tab\there', 'new\nline', 'ümlaut', 'semi;colon', 'a&b', 'a[1m]',
    null, undefined, 7, {}, ['Explore'],
  ]
  for (const bad of hostile) {
    assert.equal(cleanAgentName(bad), null, JSON.stringify(bad))
    assert.equal(cleanAgentId(bad), null, JSON.stringify(bad))
  }
  for (const ok of ['toolu_01AbC-9', 'abc123', 'wf_0a1b2c3d-123', 'x'.repeat(AGENT_ID_MAX_CHARS)]) assert.equal(cleanAgentId(ok), ok)
  for (const bad of ['x'.repeat(AGENT_ID_MAX_CHARS + 1), 'a.b', 'a:b', 'a/b', 'a@b']) assert.equal(cleanAgentId(bad), null, bad)
})

// 1.6 P13a (§0a.11, pinned and changed): four fields became five — the spawning agent's
// `parentAgentId` joins them; every other key of the sidecar stays unread, the ones §0a.11 names
// (its workflow phase, its worktree's path and branch, how it was asked, who stopped it) included.
test('parseAgentMeta reads five fields of a sidecar and nothing else', () => {
  const text = metaJson({
    agentType: 'Explore', model: 'opus', spawnDepth: 2, toolUseId: 'toolu_x', parentAgentId: 'abc123',
    description: 'SIDECAR-DESCRIPTION', prompt: 'SIDECAR-PROMPT', extra: {
      requestShape: 'SIDECAR-SHAPE', requestNonInteractive: true, workflowPhase: 'SIDECAR-PHASE',
      worktreePath: '/home/tester/SIDECAR-WORKTREE', worktreeBranch: 'SIDECAR-BRANCH', spawnedWithWorktree: true, stoppedByUser: true,
    },
  })
  const meta = parseAgentMeta(text)
  assert.deepEqual(meta, { agentType: 'Explore', model: 'opus', spawnDepth: 2, toolUseId: 'toolu_x', parentAgentId: 'abc123' })
  assert.equal(JSON.stringify(meta).includes('SIDECAR'), false)
  // An older or partial sidecar: what is there, the rest absent.
  assert.deepEqual(parseAgentMeta(metaJson({ agentType: 'Plan', model: null, toolUseId: null })), {
    agentType: 'Plan', model: null, spawnDepth: 1, toolUseId: null, parentAgentId: null,
  })
  // The parent's id through the id alphabet: anything else is none — and a sidecar naming nothing
  // but a parent still has an identity.
  for (const bad of ['a b', '../agent', 'a'.repeat(AGENT_ID_MAX_CHARS + 1), '']) {
    assert.equal(parseAgentMeta(metaJson({ parentAgentId: bad }))?.parentAgentId, null, bad)
  }
  assert.equal(parseAgentMeta(JSON.stringify({ parentAgentId: 7 })), null)
  assert.deepEqual(parseAgentMeta(JSON.stringify({ parentAgentId: 'a0ff1ce0000000001' })), {
    agentType: null, model: null, spawnDepth: null, toolUseId: null, parentAgentId: 'a0ff1ce0000000001',
  })
  for (const depth of [0, -1, 1.5, 100, '2']) {
    assert.equal(parseAgentMeta(metaJson({ spawnDepth: depth as number }))?.spawnDepth, null, String(depth))
  }
  assert.equal(parseAgentMeta(metaJson({ spawnDepth: 99 }))?.spawnDepth, 99)
  for (const junk of ['', 'not json', '[]', '"Explore"', '7', 'null', '{}']) assert.equal(parseAgentMeta(junk), null, junk)
  assert.equal(parseAgentMeta(metaJson({ agentType: null, model: null, spawnDepth: null, toolUseId: null })), null)
})

test('no agent or launch record holds a string longer than its cap', () => {
  const agg = new Aggregator()
  // A session directory far longer than any id, and a workflow directory to match.
  const longSession = 'f'.repeat(80)
  const deep = path.join(SLUG_DIR, longSession, 'subagents', 'workflows', `wf_${'x'.repeat(80)}`, 'agent-abcabc.jsonl')
  const deepCtx = ctxFor({ file: deep, isSub: true })
  agg.addClaudeLine(claudeLine({ id: 'h1', ts: T0, agentId: 'abcabc', model: `claude-${'m'.repeat(100)}`, usage: { input: 1 } }), deepCtx)
  agg.addClaudeLine(claudeLine({ id: 'h2', ts: T0 + 1, agentId: 'abcabc', usage: { input: 1 } }), deepCtx)
  agg.setAgentMeta(deep, { agentType: 'T'.repeat(41), model: 'M'.repeat(41), spawnDepth: 1, toolUseId: 'u'.repeat(65), parentAgentId: null })
  agg.addClaudeLine(agentToolUseLine({ id: 'h3', ts: T0 + 2, toolUseId: 't'.repeat(64), subagentType: 'S'.repeat(41) }), MAIN_CTX)
  agg.addClaudeLine(agentToolUseLine({ id: 'h4', ts: T0 + 3, toolUseId: 't'.repeat(65) }), MAIN_CTX)
  agg.addClaudeLine(agentResultLine({ ts: T0 + 4, toolUseId: 't'.repeat(64), agentId: 'a'.repeat(65) }), MAIN_CTX)
  agg.addClaudeLine(agentResultLine({ ts: T0 + 5, toolUseId: 'u'.repeat(65), agentId: 'abcabc' }), MAIN_CTX)
  agg.addClaudeLine(queueOperationLine({ ts: T0 + 6, toolUseId: 'q'.repeat(65), status: 'completed' }), MAIN_CTX)
  // A file name whose id is longer than any id is no agent transcript.
  const tooLong = path.join(SLUG_DIR, SESSION, 'subagents', `agent-${'a'.repeat(65)}.jsonl`)
  agg.addClaudeLine(claudeLine({ id: 'h5', ts: T0 + 7, usage: { input: 1 } }), ctxFor({ file: tooLong, isSub: true }))

  const rec = agentOf(agg, deep)
  assert.equal(agg.agents().length, 1)
  assert.equal(rec.sessionId, 'f'.repeat(AGENT_ID_MAX_CHARS))
  assert.equal(rec.workflowId, null)
  assert.deepEqual(rec.models, ['claude-opus-4-6'])
  assert.deepEqual(rec.meta, { agentType: null, model: null, spawnDepth: 1, toolUseId: null, parentAgentId: null })
  assert.deepEqual(agg.launches().map((l) => [l.toolUseId.length, l.typeHint, l.agentId]), [[64, null, null]])

  const capOf: Record<string, number> = {
    agentId: AGENT_ID_MAX_CHARS, sessionId: AGENT_ID_MAX_CHARS, workflowId: AGENT_ID_MAX_CHARS,
    toolUseId: AGENT_ID_MAX_CHARS, typeHint: AGENT_NAME_MAX_CHARS, modelHint: AGENT_NAME_MAX_CHARS,
    agentType: AGENT_NAME_MAX_CHARS, model: AGENT_NAME_MAX_CHARS,
    // 1.6 P13a (O3, pinned and changed): the sidecar's parent is an id; a version three numbers of at
    // most 3, 3 and 4 digits.
    parentAgentId: AGENT_ID_MAX_CHARS, ccVersion: 12,
  }
  // Fixed vocabularies, not free strings. 1.6 N8: an effort is one of five levels. 1.6 P13a (O3): a
  // permission mode one of five, a compaction's trigger one of two.
  const enums: Record<string, string[]> = {
    source: ['claude'], outcome: ['launched', 'completed', 'failed'], effort: ['low', 'medium', 'high', 'xhigh', 'max'],
    permissionMode: ['default', 'acceptEdits', 'bypassPermissions', 'plan', 'auto'], trigger: ['manual', 'auto'],
  }
  // Paths are keys, not free strings: the transcript's own path is what every cursor holds too.
  const paths = new Set(['sessionFile', 'spawnerFile', 'file'])
  const check = (obj: Record<string, unknown>, where: string): void => {
    for (const [k, v] of Object.entries(obj)) {
      if (paths.has(k)) continue
      if (k in enums) {
        assert.ok(v === null || enums[k].includes(v as string), `${where}.${k} is ${String(v)}`)
      } else if (typeof v === 'string') {
        assert.ok(k in capOf, `${where}.${k} is a string field nobody capped`)
        assert.ok(v.length <= capOf[k], `${where}.${k} holds ${v.length} characters`)
      } else if (Array.isArray(v) && k === 'efforts') {
        for (const m of v) assert.ok(enums.effort.includes(m as string), `${where}.${k} lists ${String(m)}`)
      } else if (Array.isArray(v)) {
        for (const m of v) assert.ok(typeof m === 'string' && m.length <= AGENT_MODEL_MAX_CHARS, `${where}.${k}`)
      } else if (v && typeof v === 'object') {
        check(v as Record<string, unknown>, `${where}.${k}`)
      }
    }
  }
  for (const [file, r] of agg.agentEntries()) check(r as unknown as Record<string, unknown>, file)
  for (const l of agg.launches()) check(l as unknown as Record<string, unknown>, l.toolUseId)
  for (const [file, m] of agg.mainEntries()) check(m as unknown as Record<string, unknown>, file)
})

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------

// 1.6 P4 (N4): pinned that nothing but a response, an agent's result or a notification changes the
// agent tables. The result that answers a `Workflow` call — a `runId` and no `agentId` — is one
// more line that does (asserted at the end); one that only mentions a run changes nothing.
test('a line that is no response, agent or run result, notification, gated prompt or compaction changes nothing', () => {
  const agg = new Aggregator()
  const lines = [
    // A shell's output mentions a run id — inside a string, where the quotes are escaped.
    JSON.stringify({
      type: 'user', timestamp: iso(T0),
      message: { role: 'user', content: [{ tool_use_id: 'toolu_b', type: 'tool_result', content: 'x' }] },
      toolUseResult: { stdout: 'grep "runId" wf_0a1b2c3d-123', stderr: '' },
    }),
    // A result that names no run this build takes: outside the allow-list, or none at all.
    workflowResultLine({ ts: T0, toolUseId: 'toolu_wf', runId: '../wf_x' }),
    workflowResultLine({ ts: T0, toolUseId: 'toolu_wf', runId: 42 }),
    workflowResultLine({ ts: T0, toolUseId: 'toolu_wf' }),
    // A shell's output mentions the words — inside a string, where the quotes are escaped.
    JSON.stringify({
      type: 'user', timestamp: iso(T0),
      message: { role: 'user', content: [{ tool_use_id: 'toolu_b', type: 'tool_result', content: 'x' }] },
      toolUseResult: { stdout: 'grep "agentId" <task-notification> "usage"', stderr: '' },
    }),
    // A todo list reports statuses, but no agent.
    JSON.stringify({
      type: 'user', timestamp: iso(T0),
      message: { role: 'user', content: [{ tool_use_id: 'toolu_t', type: 'tool_result', content: 'x' }] },
      toolUseResult: { oldTodos: [{ content: 'x', status: 'completed' }], newTodos: [] },
    }),
    // A failed tool's result is a plain string.
    JSON.stringify({ type: 'user', timestamp: iso(T0), toolUseResult: 'Error: agentId', message: { role: 'user', content: [] } }),
    // A notification delivered as the user's message is not the queue's record.
    JSON.stringify({ type: 'user', timestamp: iso(T0), message: { role: 'user', content: '<task-notification><tool-use-id>toolu_bg</tool-use-id><status>completed</status></task-notification>' } }),
    JSON.stringify({ type: 'attachment', timestamp: iso(T0), attachment: { type: 'skill_listing', content: 'x' } }),
    JSON.stringify({ type: 'progress', timestamp: iso(T0), data: { message: { type: 'assistant', message: { id: 'p', usage: { input_tokens: 5 } } } } }),
    '{"toolUseResult": {"agentId": broken',
  ]
  agg.addClaudeLine(agentToolUseLine({ id: 'm', ts: T0 - 1, toolUseId: 'toolu_bg', background: true }), MAIN_CTX)
  // 1.9 P17 (§0a.1, pinned and changed): a user line newer than the record's newest raises its
  // `lastUserAt` — a change of its own, of the line's time only. The record has seen one at the lines'
  // time already, so what is tested stays what it was: nothing else of them changes anything.
  assert.equal(agg.addClaudeLine(promptLine({ ts: T0, permissionMode: null }), MAIN_CTX), true)
  assert.equal(agg.mains()[0].lastUserAt, T0)
  const before = JSON.stringify(agg.toSnapshot())
  for (const line of lines) assert.equal(agg.addClaudeLine(line, MAIN_CTX), false, line.slice(0, 60))
  assert.equal(JSON.stringify(agg.toSnapshot()), before)
  // 1.6 P13a (O3, pinned and changed): a user line the permission-mode gate opens and a compaction's
  // line change the session's record now — neither is parsed for anything else.
  const gated = new Aggregator()
  gated.addClaudeLine(agentToolUseLine({ id: 'm', ts: T0 - 1, toolUseId: 'toolu_bg', background: true }), MAIN_CTX)
  const plain = JSON.stringify(gated.toSnapshot())
  assert.equal(gated.addClaudeLine(promptLine({ ts: T0, permissionMode: 'plan' }), MAIN_CTX), true)
  assert.equal(gated.addClaudeLine(compactBoundaryLine({ ts: T0 + 1 }), MAIN_CTX), true)
  assert.notEqual(JSON.stringify(gated.toSnapshot()), plain)
  assert.deepEqual([gated.mains()[0].permissionMode, gated.mains()[0].compactions], ['plan', 1])
  // The result that answers a `Workflow` call names its run: that changes the run launches.
  assert.equal(agg.addClaudeLine(workflowResultLine({ ts: T0, toolUseId: 'toolu_wf', runId: WF }), MAIN_CTX), true)
  assert.notEqual(JSON.stringify(agg.toSnapshot()), before)
  assert.deepEqual(agg.runLaunches().map((l) => [l.toolUseId, l.runId, l.outcome]), [['toolu_wf', WF, 'launched']])
})

// ---------------------------------------------------------------------------
// agentsOnly
// ---------------------------------------------------------------------------

test('agentsOnly fills the agent tables and touches nothing that counts', () => {
  const lines: Array<[string, IngestContext]> = [
    [claudeLine({ id: 'm1', ts: T0, usage: { input: 10, output: 5 }, final: true }), MAIN_CTX],
    [agentToolUseLine({ id: 'm2', ts: T0 + 1000, toolUseId: 'toolu_s', subagentType: 'Explore' }), MAIN_CTX],
    [claudeLine({ id: 'a1', ts: T0 + 2000, agentId: 'abc123', usage: { input: 50, output: 10 }, tools: [{ name: 'Read', id: 'toolu_r' }] }), AGENT_CTX],
    [claudeLine({ id: 'a1', ts: T0 + 2500, agentId: 'abc123', usage: { input: 50, output: 30 }, final: true }), AGENT_CTX],
    [agentResultLine({ ts: T0 + 9000, toolUseId: 'toolu_s', agentId: 'abc123', totals: TOTALS }), MAIN_CTX],
    [queueOperationLine({ ts: T0 + 9500, toolUseId: 'toolu_s', status: 'completed' }), MAIN_CTX],
  ]
  // Both start from the same counting state, written before any of the lines.
  const seed = (agg: Aggregator): void => {
    agg.cursors.set(MAIN, { offset: 10, size: 10, ino: 1, dev: 1, mtime: 5 })
    agg.addClaudeLine(claudeLine({ id: 'old', ts: T0 - 5000, usage: { input: 3 }, tools: [{ name: 'Bash', id: 'toolu_b' }] }), { ...MAIN_CTX, attribution: 'session' })
  }
  const counted = new Aggregator()
  seed(counted)
  for (const [line, ctx] of lines) counted.addClaudeLine(line, { ...ctx, attribution: 'session' })

  const agg = new Aggregator()
  seed(agg)
  const before = counting(agg)
  for (const [line, ctx] of lines) agg.addClaudeLine(line, { ...ctx, attribution: 'session', agentsOnly: true })
  assert.equal(counting(agg), before, 'buckets, open messages, sessions, tools and cursors are as they were')
  // And the agent tables are exactly what counting the lines made of them.
  assert.deepEqual(agentTables(agg), agentTables(counted))
  assert.equal(agentOf(agg, AGENT).toolCalls, 1)
  assert.equal(agentOf(agg, AGENT).output, 30)
})

// ---------------------------------------------------------------------------
// Scanning real files: sidecars, the replay, privacy
// ---------------------------------------------------------------------------

interface World {
  home: string
  main: string
  agent: string
  sync: string
  nested: string
  wfAgent: string
  journal: string
}

function writeLines(file: string, lines: string[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, lines.map((l) => `${l}\n`).join(''))
}

function writeSidecar(file: string, text: string): void {
  fs.writeFileSync(file.replace(/\.jsonl$/, '.meta.json'), text)
}

/**
 * One session on disk: a sync agent, a background agent that launches a nested one, and a
 * workflow run with its journal. Every description, prompt, summary and answer carries
 * `secret`, so a test can look for it anywhere it must not be.
 */
function writeWorld(secret: string): World {
  const home = tmpDir('agents')
  const dir = path.join(home, 'projects', CLAUDE_SLUG)
  const sub = path.join(dir, SESSION, 'subagents')
  const w: World = {
    home,
    main: path.join(dir, `${SESSION}.jsonl`),
    agent: path.join(sub, 'agent-abc123.jsonl'),
    sync: path.join(sub, 'agent-feed01.jsonl'),
    nested: path.join(sub, 'agent-0ff1ce.jsonl'),
    wfAgent: path.join(sub, 'workflows', WF, 'agent-def456.jsonl'),
    journal: path.join(sub, 'workflows', WF, 'journal.jsonl'),
  }
  const text = (what: string): string => `${secret}-${what}`
  writeLines(w.main, [
    claudeLine({ id: 'm1', ts: T0, sessionId: SESSION, usage: { input: 10, output: 5 }, final: true }),
    agentToolUseLine({ id: 'm2', ts: T0 + 1000, toolUseId: 'toolu_sync', subagentType: 'Explore', model: 'haiku', description: text('launch-description'), prompt: text('launch-prompt') }),
    agentToolUseLine({ id: 'm3', ts: T0 + 2000, toolUseId: 'toolu_bg', background: true, description: text('bg-description'), prompt: text('bg-prompt') }),
    agentResultLine({ ts: T0 + 2100, toolUseId: 'toolu_bg', agentId: 'abc123', status: 'async_launched', description: text('async-description'), prompt: text('async-prompt') }),
    agentResultLine({ ts: T0 + 30_000, toolUseId: 'toolu_sync', agentId: 'feed01', totals: TOTALS, prompt: text('sync-prompt'), answer: text('sync-answer') }),
    queueOperationLine({ ts: T0 + 60_000, toolUseId: 'toolu_bg', status: 'completed', summary: text('summary'), outputFile: `/tmp/${text('output-file')}` }),
  ])
  writeLines(w.sync, [
    claudeLine({ id: 's1', ts: T0 + 1500, agentId: 'feed01', model: 'claude-haiku-4-5', usage: { input: 40, output: 8 }, final: true }),
  ])
  writeSidecar(w.sync, metaJson({ agentType: 'Explore', model: 'haiku', toolUseId: 'toolu_sync', description: text('sync-meta-description'), prompt: text('sync-meta-prompt') }))
  writeLines(w.agent, [
    claudeLine({ id: 'a1', ts: T0 + 2500, agentId: 'abc123', usage: { input: 50, output: 10 } }),
    agentToolUseLine({ id: 'a2', ts: T0 + 3000, toolUseId: 'toolu_nested', agentId: 'abc123', subagentType: 'Plan', description: text('nested-description'), prompt: text('nested-prompt') }),
    agentResultLine({ ts: T0 + 20_000, toolUseId: 'toolu_nested', agentId: '0ff1ce', inAgent: 'abc123', totals: { tokens: 99, durationMs: 1000, toolUses: 0 }, answer: text('nested-answer') }),
    claudeLine({ id: 'a3', ts: T0 + 50_000, agentId: 'abc123', usage: { input: 5, output: 40 } }),
  ])
  writeSidecar(w.agent, metaJson({ agentType: 'general-purpose', model: 'opus', toolUseId: 'toolu_bg', description: text('meta-description'), prompt: text('meta-prompt'), extra: { requestShape: text('shape') } }))
  writeLines(w.nested, [
    claudeLine({ id: 'n1', ts: T0 + 3500, agentId: '0ff1ce', usage: { input: 7, output: 2 }, final: true }),
  ])
  writeSidecar(w.nested, metaJson({ agentType: 'Plan', model: null, spawnDepth: 2, toolUseId: 'toolu_nested', parentAgentId: 'abc123', description: text('nested-meta-description') }))
  writeLines(w.wfAgent, [
    claudeLine({ id: 'w1', ts: T0 + 4000, agentId: 'def456', model: 'claude-fable-5', usage: { input: 3, output: 1 } }),
  ])
  writeSidecar(w.wfAgent, metaJson({ agentType: 'workflow-subagent', model: 'fable', toolUseId: null, extra: { worktreePath: `/home/tester/${text('worktree')}`, spawnedWithWorktree: true } }))
  writeLines(w.journal, [
    journalLine({ type: 'started', agentId: 'def456' }),
    journalLine({ type: 'result', agentId: 'def456', result: { summary: text('journal-summary'), commit: text('journal-commit') } }),
  ])
  // An empty Codex home of its own, so a scan never wanders into the machine's real one.
  configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })
  return w
}

test('a scan builds the whole tree\'s records from a session on disk', async () => {
  const w = writeWorld('WORLD')
  const agg = new Aggregator()
  await scan(agg)

  const bg = agentOf(agg, w.agent)
  assert.deepEqual(bg.meta, { agentType: 'general-purpose', model: 'opus', spawnDepth: 1, toolUseId: 'toolu_bg', parentAgentId: null })
  assert.equal(bg.spawnerFile, w.main)
  assert.equal(bg.sessionFile, w.main)
  assert.equal(bg.outcome, 'completed')
  assert.equal(bg.outcomeTs, T0 + 60_000, 'the notification, not the launch report')
  assert.equal(bg.toolCalls, 1)
  assert.equal(bg.requests, 3)

  const sync = agentOf(agg, w.sync)
  assert.equal(sync.outcome, 'completed')
  assert.equal(sync.outcomeTs, T0 + 30_000)
  assert.equal(launchOf(agg, 'toolu_sync').typeHint, 'Explore')
  assert.deepEqual(launchOf(agg, 'toolu_sync').totals, TOTALS)

  // Scanned before its parent agent, the nested agent still finds the launch that made it.
  const nested = agentOf(agg, w.nested)
  assert.equal(nested.meta?.spawnDepth, 2)
  assert.equal(nested.spawnerFile, w.agent)
  assert.equal(nested.outcome, 'completed')
  assert.equal(launchOf(agg, 'toolu_nested').file, w.agent)

  const wf = agentOf(agg, w.wfAgent)
  assert.equal(wf.workflowId, WF)
  assert.equal(wf.sessionFile, w.main)
  // The journal's result is its run's (1.6 D2), not the record's.
  assert.equal(wf.outcome, null)
  assert.deepEqual(journalOf(agg), [{ agentId: 'def456', outcome: 'completed' }])
  const run = agg.runs()[0]
  assert.equal(run.lastTs, fs.statSync(w.journal).mtimeMs, 'the journal\'s mtime, handed over after the read')
  assert.deepEqual(wf.meta, { agentType: 'workflow-subagent', model: 'fable', spawnDepth: 1, toolUseId: null, parentAgentId: null })

  assert.deepEqual(agg.mainEntries().map(([f, m]) => [f, m.requests]), [[w.main, 3]])
  assert.equal(agg.agents().length, 4)
  // Six responses in agent transcripts; the journal is no transcript and counted none.
  assert.equal(agg.all().filter((b) => b.isSub).reduce((s, b) => s + b.requests, 0), 6)
})

test('a device-number change between boots re-counts nothing, and the replay still reads the files', async () => {
  writeWorld('FLIP')
  const first = new Aggregator()
  await scan(first)
  const sum = (a: Aggregator) => a.all().reduce((n, b) => n + b.input + b.cacheWrite + b.cacheRead + b.output + b.requests, 0)
  const before = sum(first)
  assert.ok(before > 0)
  // The next boot: the disk has another number, and the dedupe window no longer holds these
  // message ids (it keeps the last 4000) — the case that doubled a real history.
  const snap = first.toSnapshot()
  for (const c of Object.values(snap.cursors)) c.dev = c.dev + 16
  snap.pending = {}
  const next = Aggregator.fromSnapshot(snap)
  assert.equal(await scan(next), 0, 'no line is counted a second time')
  assert.equal(sum(next), before)
  // And the replay treats the renumbered files as the ones it has read.
  assert.ok(agentReplayFiles(next, T0 + 120_000).length > 0)
  const changed = await replayAgents(next, agentReplayFiles(next, T0 + 120_000))
  assert.ok(changed > 0, 'the replay read the files it would have skipped as replaced')
  assert.equal(sum(next), before, 'and touched no bucket')
})

test('descriptions, prompts, summaries and answers never reach the snapshot', async () => {
  const secret = 'NEVER-STORED-7f3a'
  writeWorld(secret)
  const agg = new Aggregator()
  await scan(agg, { ctx: { attribution: 'session', projectSalt: 'salt', hashProjects: false } })
  const json = JSON.stringify(agg.toSnapshot())
  assert.equal(json.includes(secret), false, 'a description, prompt, summary or answer reached the snapshot')
  for (const word of ['description', 'prompt', 'summary', 'output-file', 'outputFile', 'requestShape', 'worktreePath']) {
    assert.equal(json.includes(`"${word}"`), false, word)
  }
  // The identifiers are all there: the absence above is not an empty snapshot.
  for (const id of ['toolu_bg', 'toolu_sync', 'toolu_nested', 'abc123', 'feed01', '0ff1ce', 'def456', WF]) {
    assert.ok(json.includes(id), id)
  }
})

test('scan reads an agent\'s sidecar after its lines: at most 64 KB, never through a link, three tries', async (t) => {
  const home = tmpDir('sidecar')
  const sub = path.join(home, 'projects', CLAUDE_SLUG, SESSION, 'subagents')
  const file = (id: string): string => path.join(sub, `agent-${id}.jsonl`)
  for (const id of ['a0', 'b16', 'c11', 'd0', 'e1a7e']) {
    writeLines(file(id), [claudeLine({ id: `msg_${id}`, ts: T0, agentId: id, usage: { input: 1 } })])
  }
  writeSidecar(file('a0'), metaJson({ agentType: 'Explore', model: 'haiku', toolUseId: 'toolu_a0' }))
  writeSidecar(file('b16'), metaJson({ agentType: 'Explore', extra: { padding: 'x'.repeat(AGENT_META_MAX_BYTES) } }))
  let linked = true
  try {
    fs.symlinkSync(file('a0').replace(/\.jsonl$/, '.meta.json'), file('c11').replace(/\.jsonl$/, '.meta.json'))
  } catch {
    linked = false
    t.diagnostic('no symlinks here: the link case was not laid out')
  }
  configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })

  const agg = new Aggregator()
  // Five counted lines and one sidecar that gave its record an identity.
  assert.equal(await scan(agg), 6)
  assert.deepEqual(agentOf(agg, file('a0')).meta, { agentType: 'Explore', model: 'haiku', spawnDepth: 1, toolUseId: 'toolu_a0', parentAgentId: null })
  assert.equal(agentOf(agg, file('b16')).meta, null, 'a sidecar beyond 64 KB is absent')
  if (linked) assert.equal(agentOf(agg, file('c11')).meta, null, 'a sidecar behind a link is absent')
  assert.equal(agentOf(agg, file('d0')).metaTries, 1)
  // The files are unchanged, but the records still waiting ask again; a sidecar that turns up is taken.
  writeSidecar(file('e1a7e'), metaJson({ agentType: 'Plan', toolUseId: null }))
  assert.equal(await scan(agg), 1)
  assert.equal(agentOf(agg, file('e1a7e')).meta?.agentType, 'Plan')
  await scan(agg)
  assert.equal(agentOf(agg, file('d0')).metaTries, 3)
  await scan(agg)
  assert.equal(agentOf(agg, file('d0')).metaTries, 3, 'three tries, then no more')
  assert.equal(agentOf(agg, file('a0')).metaTries, 1, 'a record with its identity asks no more')
  // No sidecar ever became a transcript or a cursor.
  assert.equal([...agg.cursors.keys()].some((k) => k.endsWith('.meta.json')), false)

  assert.equal(await readAgentMeta(path.join(sub, 'nothing-here.jsonl')), null)
  assert.equal(await readAgentMeta(file('a0').replace(/\.jsonl$/, '.txt')), null)
  fs.mkdirSync(file('f0').replace(/\.jsonl$/, '.meta.json'))
  assert.equal(await readAgentMeta(file('f0')), null, 'a directory is no sidecar')
  // 64 KB exactly is still a sidecar; one byte more is not.
  const exact = (size: number): string => {
    const bare = metaJson({ agentType: 'Explore', toolUseId: null, extra: { padding: '' } })
    return metaJson({ agentType: 'Explore', toolUseId: null, extra: { padding: 'x'.repeat(size - bare.length) } })
  }
  writeSidecar(file('ed9e'), exact(AGENT_META_MAX_BYTES))
  assert.equal((await readAgentMeta(file('ed9e')))?.agentType, 'Explore')
  writeSidecar(file('ed9e'), exact(AGENT_META_MAX_BYTES + 1))
  assert.equal(await readAgentMeta(file('ed9e')), null)
})

test('replayAgents rebuilds the agent tables from what was counted, and nothing else', async () => {
  const w = writeWorld('REPLAY')
  const full = new Aggregator()
  await scan(full)
  const expected = agentTables(full)

  // What a version 6 build left behind: the same counting, no agent tables, no links.
  const snap = JSON.parse(JSON.stringify(full.toSnapshot())) as Snapshot
  snap.version = 6
  for (const p of Object.values(snap.pending)) { delete p.agent; delete p.main }
  const agg = Aggregator.fromSnapshot(snap)
  assert.equal(agg.agents().length, 0)
  assert.equal(agg.agentsRevision, 0)
  const before = counting(agg)

  // A line appended since the last scan belongs to the next scan, and a new file too.
  fs.appendFileSync(w.agent, `${claudeLine({ id: 'a4', ts: T0 + 70_000, agentId: 'abc123', usage: { input: 1000 } })}\n`)
  const fresh = path.join(path.dirname(w.agent), 'agent-f4e5.jsonl')
  writeLines(fresh, [claudeLine({ id: 'f1', ts: T0 + 80_000, agentId: 'f4e5', usage: { input: 1 } })])

  const files = agentReplayFiles(agg, Date.now())
  assert.ok(files.includes(w.journal), 'a journal is selected by its modification time')
  assert.ok((await replayAgents(agg, [...files, fresh, path.join(w.home, 'elsewhere.jsonl')])) > 0)
  assert.equal(counting(agg), before, 'no bucket, open message, session, tool or cursor moved')
  assert.deepEqual(agentTables(agg), expected)
  assert.equal(agg.agentsRevision, 0, 'the revision is the host\'s to set once the replay is saved')

  // A second replay rebuilds the same tables rather than doubling them.
  await replayAgents(agg, agentReplayFiles(agg, Date.now()))
  assert.deepEqual(agentTables(agg), expected)

  // The next scan brings the rest, once.
  await scan(agg)
  assert.equal(agentOf(agg, w.agent).input, agentOf(full, w.agent).input + 1000)
  assert.equal(agentOf(agg, fresh).input, 1)
})

test('agentReplayFiles picks the Claude files that changed within the retention', () => {
  const home = tmpDir('pick')
  configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })
  const root = path.join(home, 'projects', CLAUDE_SLUG)
  const now = T0
  const agg = new Aggregator()
  const at = (name: string, cur: { lastTs?: number; mtime?: number }): string => {
    const file = path.join(root, name)
    agg.cursors.set(file, { ...newCursor(), ...cur })
    return file
  }
  const recent = at('recent.jsonl', { lastTs: now - DAY, mtime: now - DAY })
  const journal = at(path.join(SESSION, 'subagents', 'workflows', WF, 'journal.jsonl'), { mtime: now - DAY })
  at('old.jsonl', { lastTs: now - (AGENT_RETENTION_DAYS + 1) * DAY, mtime: now - (AGENT_RETENTION_DAYS + 1) * DAY })
  at('never-read.jsonl', {})
  agg.cursors.set(path.join(home, 'codex', 'sessions', 'rollout-x.jsonl'), { ...newCursor(), lastTs: now, mtime: now })
  assert.deepEqual(agentReplayFiles(agg, now), [recent, journal].sort())
})

test('agentTranscriptsOf lists a session\'s agents and workflow runs, two levels and no links', async () => {
  const w = writeWorld('LIST')
  const stray = path.join(path.dirname(w.agent), 'deeper', 'agent-00.jsonl')
  writeLines(stray, ['{}'])
  assert.deepEqual(await agentTranscriptsOf(w.main), [w.nested, w.agent, w.sync, w.wfAgent, w.journal].sort())
  assert.deepEqual(await agentTranscriptsOf(path.join(w.home, 'none.jsonl')), [])
  assert.deepEqual(await agentTranscriptsOf(w.agent.replace(/\.jsonl$/, '.meta.json')), [])
})

// ---------------------------------------------------------------------------
// Retention and the snapshot
// ---------------------------------------------------------------------------

// 1.6 P2b: "waiting results" became runs — a journal's result no longer waits for its agent; the
// run holds it, and the run is kept for seven days after its journal last changed.
test('the roll-up keeps agents, launches, main sessions and runs for seven days', () => {
  const now = T0
  const old = now - (AGENT_RETENTION_DAYS + 1) * DAY
  const recent = now - DAY
  const agg = new Aggregator()
  const oldMain = path.join(SLUG_DIR, 'old-session.jsonl')
  const oldAgent = path.join(SLUG_DIR, 'old-session', 'subagents', 'agent-0001d.jsonl')
  const lateAgent = path.join(SLUG_DIR, SESSION, 'subagents', 'agent-1a7e.jsonl')
  const oldJournal = path.join(SLUG_DIR, 'old-session', 'subagents', 'workflows', 'wf_old', 'journal.jsonl')
  agg.addClaudeLine(agentToolUseLine({ id: 'o1', ts: old, toolUseId: 'toolu_old' }), ctxFor({ file: oldMain }))
  agg.addClaudeLine(claudeLine({ id: 'o2', ts: old + 1000, agentId: '0001d', usage: { input: 1 } }), ctxFor({ file: oldAgent, isSub: true }))
  agg.addClaudeLine(agentToolUseLine({ id: 'r1', ts: recent, toolUseId: 'toolu_new' }), MAIN_CTX)
  agg.addClaudeLine(claudeLine({ id: 'r2', ts: recent + 1000, agentId: 'abc123', usage: { input: 1 } }), AGENT_CTX)
  // Its last line is old, but the parent recorded its result lately: it stays.
  agg.addClaudeLine(claudeLine({ id: 'l1', ts: old, agentId: '1a7e', usage: { input: 1 } }), ctxFor({ file: lateAgent, isSub: true }))
  agg.addClaudeLine(agentResultLine({ ts: recent, toolUseId: 'toolu_late', agentId: '1a7e' }), MAIN_CTX)
  // A run whose journal changed a day ago, and one whose journal changed eight days ago.
  agg.addWorkflowJournalLine(journalLine({ type: 'started', agentId: 'wait1' }), JOURNAL_CTX)
  agg.noteJournalRead(JOURNAL, recent)
  agg.addWorkflowJournalLine(journalLine({ type: 'started', agentId: 'wait2' }), ctxFor({ file: oldJournal, isSub: true }))
  agg.noteJournalRead(oldJournal, old)
  assert.equal(agg.mains().length, 2)
  assert.equal(agg.runs().length, 2)
  const buckets = agg.all().length

  agg.rollup(now, 45, 400, utc)
  assert.deepEqual(agg.agentEntries().map(([f]) => f).sort(), [AGENT, lateAgent].sort())
  assert.deepEqual(agg.launches().map((l) => l.toolUseId).sort(), ['toolu_late', 'toolu_new'])
  assert.deepEqual(agg.mainEntries().map(([f]) => f), [MAIN], 'the old main session is gone')
  assert.deepEqual(agg.runs().map((r) => r.workflowId), [WF])
  assert.equal(agg.journalInMemory(oldJournal), false, 'the pruned run takes its step map along')
  assert.equal(agg.journalInMemory(JOURNAL), true)
  // The buckets keep their own, far longer retention.
  assert.equal(agg.all().length, buckets)
  // Running it again changes nothing.
  const once = JSON.stringify(agentTables(agg))
  agg.rollup(now, 45, 400, utc)
  assert.equal(JSON.stringify(agentTables(agg)), once)
})

function sampleAgg(): Aggregator {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0, usage: { input: 10, output: 5 }, final: true }), MAIN_CTX)
  agg.addClaudeLine(agentToolUseLine({ id: 'm2', ts: T0 + 1000, toolUseId: 'toolu_bg', background: true, subagentType: 'Explore' }), MAIN_CTX)
  agg.addClaudeLine(agentResultLine({ ts: T0 + 1100, toolUseId: 'toolu_bg', agentId: 'abc123', status: 'async_launched' }), MAIN_CTX)
  agg.addClaudeLine(claudeLine({ id: 'a1', ts: T0 + 2000, agentId: 'abc123', usage: { input: 50, output: 10 }, tools: [{ name: 'Read', id: 'toolu_r' }] }), AGENT_CTX)
  agg.setAgentMeta(AGENT, { agentType: 'Explore', model: 'haiku', spawnDepth: 1, toolUseId: 'toolu_bg', parentAgentId: null })
  agg.addClaudeLine(claudeLine({ id: 'w1', ts: T0 + 3000, agentId: 'def456', usage: { input: 3 } }), WF_CTX)
  agg.addWorkflowJournalLine(journalLine({ type: 'started', agentId: 'def456', step: 'one' }), JOURNAL_CTX)
  agg.addWorkflowJournalLine(journalLine({ type: 'result', agentId: 'c0ffee' }), JOURNAL_CTX)
  agg.noteJournalRead(JOURNAL, T0 + 4000)
  return agg
}

// 1.6 P2b: pinned version 7, `journalResults` and `agentsReplayed`; the snapshot is version 8 now,
// with the runs and the agent tables' revision in their place.
// 1.14 P4 (pinned and changed: version 8 → 9, the project key on a bucket — §3 A2; the agent tables unchanged).
test('the agent tables survive a snapshot round trip at version 9, lookups included', () => {
  const agg = sampleAgg()
  agg.agentsRevision = AGENT_TABLES_REVISION
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  assert.equal(snap.version, STATE_VERSION)
  assert.equal(STATE_VERSION, 9)
  assert.deepEqual(Object.keys(snap.agents ?? {}).sort(), [AGENT, WF_AGENT].sort())
  assert.deepEqual(Object.keys(snap.launches ?? {}), ['toolu_bg'])
  assert.deepEqual(Object.keys(snap.mains ?? {}), [MAIN])
  assert.deepEqual(Object.keys(snap.runs ?? {}), [`${SESSION}|${WF}`])
  assert.deepEqual(snap.runs?.[`${SESSION}|${WF}`]?.agents.map((a) => [a.agentId, a.step, a.attempt, a.outcome]),
    [['def456', 1, 1, null], ['c0ffee', 2, 1, 'completed']])
  assert.equal(snap.runs?.[`${SESSION}|${WF}`]?.lastTs, T0 + 4000)
  assert.equal(snap.agentsRevision, AGENT_TABLES_REVISION)
  assert.equal('journalResults' in snap, false, 'version 7\'s waiting results are no longer written')
  assert.equal('agentsReplayed' in snap, false)
  assert.equal(snap.pending.a1.agent, 'agent-abc123')

  const back = Aggregator.fromSnapshot(snap)
  assert.deepEqual(JSON.parse(JSON.stringify(back.toSnapshot())), snap)
  assert.equal(back.agentsRevision, AGENT_TABLES_REVISION)
  // The lookups are rebuilt with the tables: the notification finds its launch, the launch its agent…
  assert.equal(back.addClaudeLine(queueOperationLine({ ts: T0 + 9000, toolUseId: 'toolu_bg', status: 'completed' }), MAIN_CTX), true)
  assert.equal(agentOf(back, AGENT).outcome, 'completed')
  // …and a journal line its run's agent by id.
  back.addWorkflowJournalLine(journalLine({ type: 'result', agentId: 'def456', step: 'one' }), JOURNAL_CTX)
  assert.deepEqual(journalOf(back), [{ agentId: 'def456', outcome: 'completed' }, { agentId: 'c0ffee', outcome: 'completed' }])
  // The agent's open message goes on after the restore — onto its record, and once.
  back.addClaudeLine(claudeLine({ id: 'a1', ts: T0 + 2500, agentId: 'abc123', usage: { input: 50, output: 30 }, final: true }), AGENT_CTX)
  const rec = agentOf(back, AGENT)
  assert.equal(rec.output, 30)
  assert.equal(rec.requests, 1)
  assert.equal(rec.outputFinal, 1)
})

// 1.6 P2b: pinned `agentsReplayed` and version 7 as the written version; a version 6 or 5 now
// states revision 0 — the replay is due — and is written back as version 8.
test('a version 6 or 5 snapshot loads without agent tables and asks for the replay', () => {
  const agg = sampleAgg()
  agg.agentsRevision = AGENT_TABLES_REVISION
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  for (const version of [6, 5]) {
    // Even with the tables in it: a version 6 build could not have written them.
    const old = Aggregator.fromSnapshot({ ...snap, version })
    assert.equal(old.agents().length, 0, `v${version}`)
    assert.equal(old.launches().length, 0, `v${version}`)
    assert.equal(old.mains().length, 0, `v${version}`)
    assert.equal(old.runs().length, 0, `v${version}`)
    assert.equal(old.agentsRevision, 0, `v${version}`)
    // The counting loads as before, and is written back as version 9 (1.14 P4, pinned and changed: was 8).
    assert.deepEqual(old.all(), agg.all(), `v${version}`)
    assert.equal(old.toSnapshot().version, 9)
  }
  // 1.14 P4 (pinned and changed: 9 is read now — 10 is the first version this build refuses).
  assert.equal(Aggregator.fromSnapshot({ ...snap, version: 10 }).all().length, 0)
})

test('a hand-edited snapshot cannot put a field or a string into the agent tables', () => {
  const snap = JSON.parse(JSON.stringify(sampleAgg().toSnapshot())) as Snapshot
  const raw = snap as unknown as Record<string, Record<string, Record<string, unknown>>>
  raw.agents[AGENT].description = 'EDITED-SECRET'
  raw.agents[AGENT].models = ['claude-opus-4-6', 'EDITED SECRET', 'x'.repeat(65)]
  raw.agents[WF_AGENT].agentId = 'x'.repeat(65)
  raw.agents['/elsewhere/agent-1.jsonl'] = { source: 'codex', agentId: '1', sessionFile: '/x.jsonl', firstTs: 1, lastTs: 1 }
  raw.launches.toolu_bg.typeHint = '<script>alert(1)</script>'
  raw.launches.toolu_bg.prompt = 'EDITED-SECRET'
  raw.launches.junk = 5 as unknown as Record<string, unknown>
  raw.mains[MAIN].summary = 'EDITED-SECRET'
  const run = raw.runs[`${SESSION}|${WF}`] as unknown as Record<string, unknown> & { agents: Array<Record<string, unknown>> }
  run.label = 'EDITED-SECRET'
  run.agents[0].key = 'EDITED-SECRET'
  run.agents.push({ agentId: '<b>x</b>', step: 1, attempt: 1, outcome: 'completed', supersededBy: null })
  run.agents.push({ agentId: 'a0', step: -3, attempt: 0, outcome: 'stopped', supersededBy: null })
  raw.runs.junk = { source: 'claude', sessionId: 'EDITED SECRET', workflowId: '../x', agents: [] }
  const back = Aggregator.fromSnapshot(snap)
  const json = JSON.stringify(back.toSnapshot())
  assert.equal(json.includes('EDITED'), false)
  assert.equal(json.includes('<script>'), false)
  assert.deepEqual(back.agentEntries().map(([f]) => f), [AGENT])
  assert.deepEqual(agentOf(back, AGENT).models, ['claude-opus-4-6'])
  assert.equal(launchOf(back, 'toolu_bg').typeHint, null)
  assert.equal(back.launches().length, 1)
  // A run keeps the fields this build writes, each checked: a stop without the attempt that
  // replaced it is none, a step or an attempt out of range is the default.
  assert.deepEqual(back.runs().map((r) => r.workflowId), [WF])
  assert.deepEqual(back.runs()[0].agents, [
    { agentId: 'def456', step: 1, attempt: 1, outcome: null, supersededBy: null },
    { agentId: 'c0ffee', step: 2, attempt: 1, outcome: 'completed', supersededBy: null },
    { agentId: 'a0', step: 0, attempt: 1, outcome: null, supersededBy: null },
  ])
})

// ---------------------------------------------------------------------------
// 1.6 N3, §0a.2: a request the API rejected
// ---------------------------------------------------------------------------

/** An API error line in the test agent's transcript, `ms` after T0. */
function rejection(ms: number, o: Partial<Parameters<typeof apiErrorLine>[0]> = {}): string {
  return apiErrorLine({ id: `err_${ms}`, ts: T0 + ms, agentId: 'abc123', ...o })
}

test('an agent\'s rejected request is its record\'s last rejection — three values through their allow-lists, nothing counted', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'r1', ts: T0, agentId: 'abc123', usage: { input: 50, output: 10 }, final: true }), AGENT_CTX)
  const counted = counting(agg)
  const before = { ...agentOf(agg, AGENT) }
  assert.equal(agg.addClaudeLine(rejection(60_000), AGENT_CTX), true)
  assert.deepEqual(agentOf(agg, AGENT).rejected, { at: T0 + 60_000, status: 429, error: 'rate_limit', limit: 'five_hour' })
  // Not a request, not a token, not a reply: the record's counts and last reply, and every bucket,
  // stay as they were — the error line's usage is all zeros and would only add a request.
  assert.equal(counting(agg), counted)
  assert.deepEqual({ ...agentOf(agg, AGENT), rejected: null }, before)
  // The same line read again changes nothing; a later one takes its place, an earlier one does not.
  assert.equal(agg.addClaudeLine(rejection(60_000), AGENT_CTX), false)
  assert.equal(agg.addClaudeLine(rejection(90_000, { status: 529, error: 'server_error', quotaLimits: null }), AGENT_CTX), true)
  assert.deepEqual(agentOf(agg, AGENT).rejected, { at: T0 + 90_000, status: 529, error: 'server_error', limit: null })
  assert.equal(agg.addClaudeLine(rejection(70_000), AGENT_CTX), false)
  // Values outside the allow-lists are none: an unknown error, a status of 42, a limit nobody
  // writes, a quota block that is no plain object.
  agg.addClaudeLine(rejection(120_000, { status: 42, error: 'teapot', rateLimitType: 'monthly' }), AGENT_CTX)
  assert.deepEqual(agentOf(agg, AGENT).rejected, { at: T0 + 120_000, status: null, error: null, limit: null })
  agg.addClaudeLine(rejection(130_000, { status: null, error: null, quotaLimits: ['five_hour'] }), AGENT_CTX)
  assert.deepEqual(agentOf(agg, AGENT).rejected, { at: T0 + 130_000, status: null, error: null, limit: null })
  assert.equal(counting(agg), counted)
  // The reader on its own: every allow-listed value, and the edges of each list.
  for (const error of ['rate_limit', 'server_error', 'invalid_request', 'authentication_failed', 'max_output_tokens', 'overloaded']) {
    assert.equal(rejectedOf({ error }).error, error)
  }
  for (const limit of ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet']) {
    assert.equal(rejectedOf({ quotaLimits: { rateLimitType: limit } }).limit, limit)
  }
  for (const [status, want] of [[100, 100], [599, 599], [99, null], [600, null], [429.5, null], ['429', null], [NaN, null]] as const) {
    assert.equal(rejectedOf({ apiErrorStatus: status }).status, want, String(status))
  }
  assert.deepEqual(rejectedOf({ error: 'RATE_LIMIT', quotaLimits: 'five_hour' }), { status: null, error: null, limit: null })
  assert.deepEqual(rejectedOf({ quotaLimits: null }), { status: null, error: null, limit: null })
})

test('a later counted reply clears the rejection; a main session\'s error lines and a rejection before the last reply are not kept', () => {
  const agg = new Aggregator()
  // Before the transcript's first counted reply: 1.6 P5b (D4) makes the record from the rejection
  // — no request counted, the rejection kept (pinned "no record to keep it on" before, P5a).
  assert.equal(agg.addClaudeLine(rejection(0), AGENT_CTX), true)
  assert.deepEqual([agentOf(agg, AGENT).requests, agentOf(agg, AGENT).rejected?.at], [0, T0])
  agg.addClaudeLine(claudeLine({ id: 'r1', ts: T0 + 10_000, agentId: 'abc123', usage: { input: 5 }, final: true }), AGENT_CTX)
  assert.equal(agentOf(agg, AGENT).rejected, null, 'the earlier rejection was answered by this reply')
  assert.equal(agentOf(agg, AGENT).requests, 1)
  agg.addClaudeLine(rejection(20_000), AGENT_CTX)
  assert.notEqual(agentOf(agg, AGENT).rejected, null)
  // A retry that went through: the next counted reply clears it — its first line, or a later
  // line of a message already counted.
  agg.addClaudeLine(claudeLine({ id: 'r2', ts: T0 + 30_000, agentId: 'abc123', usage: { input: 7 } }), AGENT_CTX)
  assert.equal(agentOf(agg, AGENT).rejected, null)
  agg.addClaudeLine(rejection(40_000), AGENT_CTX)
  agg.addClaudeLine(claudeLine({ id: 'r2', ts: T0 + 45_000, agentId: 'abc123', usage: { input: 7, output: 9 }, final: true }), AGENT_CTX)
  assert.equal(agentOf(agg, AGENT).rejected, null)
  // A rejection dated before the transcript's last counted reply is not its last request.
  assert.equal(agg.addClaudeLine(rejection(44_000), AGENT_CTX), false)
  assert.equal(agentOf(agg, AGENT).rejected, null)
  // A main transcript's error lines stay skipped, as in 1.5; an error flag that is no `true` is no
  // rejection either — and neither is counted.
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0, usage: { input: 10 }, final: true }), MAIN_CTX)
  const before = JSON.stringify(agg.toSnapshot())
  assert.equal(agg.addClaudeLine(apiErrorLine({ id: 'e-main', ts: T0 + 50_000 }), MAIN_CTX), false)
  const odd = JSON.parse(rejection(50_000)) as Record<string, unknown>
  odd.isApiErrorMessage = 'true'
  assert.equal(agg.addClaudeLine(JSON.stringify(odd), AGENT_CTX), false)
  assert.equal(JSON.stringify(agg.toSnapshot()), before)
})

test('a rejection survives a snapshot round trip and the roll-up, and a hand-edited one keeps only what this build writes', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'r1', ts: T0, agentId: 'abc123', usage: { input: 5 }, final: true }), AGENT_CTX)
  agg.addClaudeLine(rejection(DAY, { status: 529, error: 'overloaded', quotaLimits: null }), AGENT_CTX)
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  assert.deepEqual(agentOf(Aggregator.fromSnapshot(snap), AGENT).rejected, { at: T0 + DAY, status: 529, error: 'overloaded', limit: null })
  const edit = (v: unknown): AgentRec['rejected'] => {
    const s = JSON.parse(JSON.stringify(snap)) as Snapshot
    ;(s.agents as unknown as Record<string, Record<string, unknown>>)[AGENT].rejected = v
    return agentOf(Aggregator.fromSnapshot(s), AGENT).rejected
  }
  assert.deepEqual(edit({ at: T0 + DAY, status: 42, error: 'teapot', limit: 'monthly', text: 'EDITED-SECRET' }),
    { at: T0 + DAY, status: null, error: null, limit: null })
  for (const bad of [{ at: 'yesterday', status: 429 }, { status: 429 }, 'rejected', [T0], null, { at: -5 }]) {
    assert.equal(edit(bad), null, JSON.stringify(bad))
  }
  // The roll-up keeps the agent seven days after its last line — a rejection is one.
  const now = T0 + (AGENT_RETENTION_DAYS + 0.5) * DAY
  agg.rollup(now, 45, 400, utc)
  assert.deepEqual(agg.agentEntries().map(([f]) => f), [AGENT], 'its rejection is within the seven days')
  agg.rollup(now + DAY, 45, 400, utc)
  assert.equal(agg.agents().length, 0)
})

test('the replay the revision asks for reads the rejections again', async () => {
  // 3: an agent's rejected request (1.6 N3) is a field only a replay can fill for what was already
  // read. (1.6 P5b pinned 3 here; 4 — the records of rejection-only transcripts — is pinned below.)
  assert.ok(AGENT_TABLES_REVISION >= 3)
  const home = tmpDir('rejected-replay')
  configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })
  const file = path.join(home, 'projects', CLAUDE_SLUG, SESSION, 'subagents', 'agent-abc123.jsonl')
  writeLines(path.join(home, 'projects', CLAUDE_SLUG, `${SESSION}.jsonl`), [claudeLine({ id: 'm1', ts: T0, usage: { input: 3 }, final: true })])
  writeLines(file, [
    claudeLine({ id: 'r1', ts: T0 + 1000, agentId: 'abc123', usage: { input: 5 }, final: true }),
    rejection(2000), rejection(3000, { rateLimitType: 'seven_day' }),
  ])
  const agg = new Aggregator()
  await scan(agg)
  const want = { at: T0 + 3000, status: 429, error: 'rate_limit', limit: 'seven_day' }
  assert.deepEqual(agentOf(agg, file).rejected, want)
  // A snapshot of the revision before knows no rejection, and asks for the replay…
  const before = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  delete (before.agents as Record<string, Partial<AgentRec>>)[file].rejected
  before.agentsRevision = 2
  const restored = Aggregator.fromSnapshot(before)
  assert.equal(agentOf(restored, file).rejected, null)
  assert.notEqual(restored.agentsRevision, AGENT_TABLES_REVISION, 'the host replays')
  // …which finds it in the transcript again, and counts nothing twice.
  const counted = counting(restored)
  await replayAgents(restored, agentReplayFiles(restored, T0 + 60_000))
  assert.deepEqual(agentOf(restored, file).rejected, want)
  assert.equal(counting(restored), counted)
})

// ---------------------------------------------------------------------------
// 1.6 D4: a transcript of nothing but rejected requests
// ---------------------------------------------------------------------------

test('a transcript of nothing but rejected requests gets its record from the first one — no request, no token, nothing counted', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0, usage: { input: 10 }, final: true }), MAIN_CTX)
  const counted = counting(agg)
  const WF_REJECTED = path.join(SLUG_DIR, SESSION, 'subagents', 'workflows', WF, 'agent-a0c1e2d3f4a5b6c7d.jsonl')
  const wfCtx = ctxFor({ file: WF_REJECTED, isSub: true })
  const first = apiErrorLine({ id: 'e1', ts: T0 + 60_000, agentId: 'a0c1e2d3f4a5b6c7d' })
  assert.equal(agg.addClaudeLine(first, wfCtx), true)
  const rec = agentOf(agg, WF_REJECTED)
  // Its identity and its place from the path, as any agent's; every counter zero; the rejection kept.
  assert.deepEqual([rec.agentId, rec.sessionId, rec.workflowId, rec.firstTs, rec.lastTs], ['a0c1e2d3f4a5b6c7d', SESSION, WF, T0 + 60_000, T0 + 60_000])
  assert.deepEqual([rec.input, rec.cacheWrite, rec.cacheWrite1h, rec.cacheRead, rec.output, rec.reasoning, rec.requests, rec.outputFinal, rec.toolCalls],
    [0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(rec.rejected, { at: T0 + 60_000, status: 429, error: 'rate_limit', limit: 'five_hour' })
  // The sidecar is due, as for any new record: it names the agent's type.
  assert.equal(agg.needsAgentMeta(WF_REJECTED), true)
  // A later rejection takes the place of the first; the record's times stay the first line's.
  assert.equal(agg.addClaudeLine(apiErrorLine({ id: 'e2', ts: T0 + 120_000, agentId: 'a0c1e2d3f4a5b6c7d', status: 529,
    error: 'server_error', quotaLimits: null }), wfCtx), true)
  assert.deepEqual([agentOf(agg, WF_REJECTED).rejected?.at, agentOf(agg, WF_REJECTED).requests, agentOf(agg, WF_REJECTED).lastTs],
    [T0 + 120_000, 0, T0 + 60_000])
  // Nothing of it reached the counting side: no bucket, no session, no request.
  assert.equal(counting(agg), counted)
  // A main transcript's error lines still make nothing.
  assert.equal(agg.addClaudeLine(apiErrorLine({ id: 'e-main', ts: T0 + 70_000 }), MAIN_CTX), false)
  assert.equal(agg.agents().length, 1)
  // Its first counted reply makes it an agent like any other and clears the rejection.
  agg.addClaudeLine(claudeLine({ id: 'r1', ts: T0 + 180_000, agentId: 'a0c1e2d3f4a5b6c7d', usage: { input: 5, output: 2 }, final: true }), wfCtx)
  assert.deepEqual([agentOf(agg, WF_REJECTED).requests, agentOf(agg, WF_REJECTED).rejected, agentOf(agg, WF_REJECTED).firstTs,
    agentOf(agg, WF_REJECTED).lastTs], [1, null, T0 + 60_000, T0 + 180_000])
})

test('a rejection-only record survives a snapshot round trip, and the replay the revision asks for makes it again', async () => {
  // 4: the records of rejection-only transcripts (1.6 D4) are what only a replay can fill for the
  // transcripts already read. (1.6 P6 raised it to 5 for the last tool call; its own test pins 5.)
  assert.ok(AGENT_TABLES_REVISION >= 4)
  const home = tmpDir('rejected-only')
  configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })
  const dir = path.join(home, 'projects', CLAUDE_SLUG)
  const file = path.join(dir, SESSION, 'subagents', 'workflows', WF, 'agent-abc123.jsonl')
  writeLines(path.join(dir, `${SESSION}.jsonl`), [claudeLine({ id: 'm1', ts: T0, usage: { input: 3 }, final: true })])
  writeLines(file, [rejection(1000), rejection(5000, { rateLimitType: 'seven_day' })])
  fs.writeFileSync(file.replace(/\.jsonl$/, '.meta.json'), metaJson({ agentType: 'workflow-subagent', model: 'opus', spawnDepth: 1 }))
  const agg = new Aggregator()
  await scan(agg)
  const want = { at: T0 + 5000, status: 429, error: 'rate_limit', limit: 'seven_day' }
  assert.deepEqual([agentOf(agg, file).requests, agentOf(agg, file).rejected, agentOf(agg, file).meta?.agentType], [0, want, 'workflow-subagent'])
  // The round trip keeps it as it is.
  const back = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot)
  assert.deepEqual(agentOf(back, file), agentOf(agg, file))
  // A snapshot of the revision before has no record of it and asks for the replay, which makes it
  // again — sidecar and all — and counts nothing twice.
  const before = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  delete (before.agents as Record<string, AgentRec>)[file]
  before.agentsRevision = 3
  const restored = Aggregator.fromSnapshot(before)
  assert.notEqual(restored.agentsRevision, AGENT_TABLES_REVISION, 'the host replays')
  const counted = counting(restored)
  await replayAgents(restored, agentReplayFiles(restored, T0 + 60_000))
  assert.deepEqual([agentOf(restored, file).requests, agentOf(restored, file).rejected], [0, want])
  assert.equal(counting(restored), counted)
})

test('the roll-up keeps a rejection-only record seven days after its last rejection, not after its first line', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(rejection(0), AGENT_CTX)
  agg.addClaudeLine(rejection(3 * DAY), AGENT_CTX)
  assert.deepEqual([agentOf(agg, AGENT).lastTs, agentOf(agg, AGENT).rejected?.at], [T0, T0 + 3 * DAY])
  // Eight days after its first line and five after its last rejection: kept.
  agg.rollup(T0 + (AGENT_RETENTION_DAYS + 1) * DAY, 45, 400, utc)
  assert.equal(agg.agents().length, 1)
  agg.rollup(T0 + (3 + AGENT_RETENTION_DAYS + 1) * DAY, 45, 400, utc)
  assert.equal(agg.agents().length, 0)
})

test('an API error line\'s text, its details and its quota block never leave the reader (1.6 §0a.2)', async () => {
  // The line Claude Code writes, with synthetic content under every key beside the three read:
  // the error's text in `message.content[0].text`, `errorDetails`, `apiError`, and the quota
  // block's upgrade offers and overage state.
  const secret = 'API-ERROR-CONTENT-5c1e'
  const home = tmpDir('rejected-leak')
  configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })
  const dir = path.join(home, 'projects', CLAUDE_SLUG)
  const main = path.join(dir, `${SESSION}.jsonl`)
  const file = path.join(dir, SESSION, 'subagents', 'agent-abc123.jsonl')
  const wfFile = path.join(dir, SESSION, 'subagents', 'workflows', WF, 'agent-def456.jsonl')
  const at = (min: number): number => VNOW - min * 60_000
  const error = (id: string, agentId: string, ts: number, o: Partial<Parameters<typeof apiErrorLine>[0]> = {}): string => apiErrorLine({
    id, ts, agentId, text: `${secret}-text-${id}`, errorDetails: `${secret}-details-${id}`, apiError: `${secret}-api-${id}`,
    upgradePaths: [`${secret}-upgrade-${id}`], ...o,
  })
  writeLines(main, [claudeLine({ id: 'm1', ts: at(30), sessionId: SESSION, usage: { input: 10 }, final: true })])
  writeLines(file, [
    claudeLine({ id: 'r1', ts: at(25), agentId: 'abc123', usage: { input: 5, output: 2 }, final: true }),
    error('e1', 'abc123', at(24)),
  ])
  writeLines(wfFile, [
    claudeLine({ id: 'w1', ts: at(20), agentId: 'def456', usage: { input: 5 }, final: true }),
    error('e2', 'def456', at(2), { status: 529, error: 'server_error', quotaLimits: null }),
  ])
  // A main session's error line carries the same content — and is not read at all.
  fs.appendFileSync(main, `${apiErrorLine({ id: 'e3', ts: at(1), text: `${secret}-main`, errorDetails: `${secret}-main-details` })}\n`)
  const agg0 = new Aggregator()
  await scan(agg0)
  // A restart — a snapshot round trip — and a replay over everything.
  const live = JSON.stringify(agg0.toSnapshot())
  const agg = Aggregator.fromSnapshot(JSON.parse(live) as Snapshot)
  await replayAgents(agg, agentReplayFiles(agg, VNOW))
  // Only a test of anything if the lines went through, and carry what they must not give away.
  // (The three values alone: whatever else a record might keep is the assertions' below to find.)
  const three = (x: AgentRec['rejected']): unknown => x && { at: x.at, status: x.status, error: x.error, limit: x.limit }
  assert.deepEqual(three(agentOf(agg, file).rejected), { at: at(24), status: 429, error: 'rate_limit', limit: 'five_hour' })
  assert.deepEqual(three(agentOf(agg, wfFile).rejected), { at: at(2), status: 529, error: 'server_error', limit: null })
  const raw = fs.readFileSync(file, 'utf8')
  for (const s of [`${secret}-text-e1`, `${secret}-details-e1`, `${secret}-api-e1`, `${secret}-upgrade-e1`,
    'synthetic overage reason', 'synthetic-overage-status', '"resetsAt"', '"perTurnEffort"', '"requestId"']) {
    assert.ok(raw.includes(s), `the fixture lost ${s}`)
  }

  const cfg = makeConfig()
  const outputs: Array<[string, string]> = [['live snapshot', live], ['snapshot', JSON.stringify(agg.toSnapshot())]]
  const vm = buildViewModel(makeInput({ agg, cfg }))
  const text = agentTreeFor(makeInput({ agg, cfg }), 'text')
  const keys = (nodes: typeof vm.agents.roots): string[] => nodes.flatMap((n) => [n.key, ...keys(n.children)])
  const nodeKeys = keys(text.roots)
  assert.ok(nodeKeys.includes('a:abc123') && nodeKeys.includes('a:def456'), nodeKeys.join(', '))
  let rows = 0
  for (const key of nodeKeys) {
    const input = makeInput({ agg, cfg, ui: { agentsExpanded: nodeKeys, agentSelected: key } })
    const open = buildViewModel(input)
    rows += (open.agents.selected?.rows ?? []).filter((r) => r.label === 'Last request' || r.label === 'Ended on a rejected request').length
    outputs.push([`view model ${key}`, JSON.stringify(open)], [`markdown ${key}`, markdownDocument(open, agentTreeFor(input, 'text'))])
  }
  // The rejections are on the page — two agents, their run and their session.
  assert.ok(rows >= 5, `only ${rows} rejection rows`)
  const range = { from: '2026-09-01', to: '2026-09-03' }
  // 1.6 O2: both agents are rows of the exports, at the view model's clock — never their rejections' words.
  assert.deepEqual(agentRows(agg, range, cfg, utc, VNOW).map((r) => r.agentId).sort(), ['abc123', 'def456'])
  outputs.push(['json export', toJson(agg, range, cfg, utc, VNOW)], ['csv export', toCsv(agg, range, cfg, utc)],
    ['tools export', toolsCsv(agg, range)], ['agents export', agentsCsv(agg, range, cfg, utc, VNOW)])
  for (const [what, out] of outputs) {
    assert.equal(out.includes(secret), false, `${what} holds an error line's text, details, API error or upgrade offer`)
    for (const s of ['synthetic overage reason', 'synthetic-overage-status', 'synthetic-slug']) {
      assert.equal(out.includes(s), false, `${what} holds ${s}`)
    }
  }
  // The stored state has no field of the line's other keys at all, and none of the three read
  // under its own name: the record keeps its values as `status`, `error` and `limit`.
  for (const snapshot of [outputs[0][1], outputs[1][1]]) {
    assert.equal(/"(errorDetails|apiError|upgradePaths|quotaLimits|apiErrorStatus|rateLimitType|resetsAt|overageStatus|overageDisabledReason|isUsingOverage|unifiedRateLimitFallbackAvailable|perTurnEffort|requestId|isApiErrorMessage)"/
      .test(snapshot), false, 'the snapshot holds a field of the error line')
  }
})

// ---------------------------------------------------------------------------
// 1.6 P6 · N5: the last tool call of an agent (§0a.5)
// ---------------------------------------------------------------------------

test('an agent keeps the name of its last tool call and the time of its line, through the tool names\' alphabet (1.6 N5)', () => {
  const agg = new Aggregator()
  const line = (id: string, ts: number, tools?: Array<{ name: string }>, content?: unknown[]): void => {
    agg.addClaudeLine(claudeLine({ id, ts, agentId: 'abc123', usage: { input: 5, output: 2 }, tools, content }), AGENT_CTX)
  }
  const last = (): [string | null, number | null] => [agentOf(agg, AGENT).lastTool, agentOf(agg, AGENT).lastToolTs]
  line('m1', T0, [{ name: 'Read' }])
  assert.deepEqual(last(), ['Read', T0])
  // A later line of the same message, with a second block: the last block of the line.
  line('m1', T0 + 400, [{ name: 'Grep' }, { name: 'Bash' }])
  assert.deepEqual(last(), ['Bash', T0 + 400])
  // A reply that calls no tool leaves the last call where it was — and moves the record's time.
  line('m2', T0 + 60_000)
  assert.deepEqual(last(), ['Bash', T0 + 400])
  assert.equal(agentOf(agg, AGENT).lastTs, T0 + 60_000)
  // An MCP tool's name fits the alphabet as it is.
  line('m3', T0 + 90_000, [{ name: 'mcp__claude_ai_Claude_Docs__batch' }])
  assert.deepEqual(last(), ['mcp__claude_ai_Claude_Docs__batch', T0 + 90_000])
  // A name outside it — a space, a character too many — is no name: the call is known, its name not.
  line('m4', T0 + 120_000, [{ name: 'run this now' }])
  assert.deepEqual(last(), [null, T0 + 120_000])
  line('m5', T0 + 150_000, [{ name: 'T'.repeat(TOOL_NAME_MAX_CHARS + 1) }])
  assert.deepEqual(last(), [null, T0 + 150_000])
  line('m6', T0 + 160_000, [{ name: 'T'.repeat(TOOL_NAME_MAX_CHARS) }])
  assert.deepEqual(last(), ['T'.repeat(TOOL_NAME_MAX_CHARS), T0 + 160_000])
  // A line read out of order — older than the last call kept — does not move it back.
  line('m7', T0 + 100_000, [{ name: 'Edit' }])
  assert.deepEqual(last(), ['T'.repeat(TOOL_NAME_MAX_CHARS), T0 + 160_000])
  // A server tool is no tool call of the table, and none of the record either.
  line('m8', T0 + 170_000, undefined, [{ type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} }])
  assert.deepEqual(last(), ['T'.repeat(TOOL_NAME_MAX_CHARS), T0 + 160_000])
  // The tools table still counts every call it counted before, the out-of-range name included.
  assert.equal(agentOf(agg, AGENT).toolCalls, 7)
  // A main session's record keeps no last call.
  agg.addClaudeLine(claudeLine({ id: 'x1', ts: T0, usage: { input: 3 }, tools: [{ name: 'Bash' }] }), MAIN_CTX)
  assert.equal('lastTool' in (agg.mains()[0] as object), false)
})

test('the last tool call survives a snapshot round trip, checked again; a snapshot of revision 4 asks for the replay that fills it', async () => {
  // 5: the last tool call (1.6 N5) is what only a replay can fill for the transcripts already read
  // (1.6 P9, pinned and changed: a later package raises it again — 6, the efforts and the context).
  assert.ok(AGENT_TABLES_REVISION >= 5)
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0, agentId: 'abc123', usage: { input: 5 }, tools: [{ name: 'Bash' }] }), AGENT_CTX)
  const back = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot)
  assert.deepEqual([agentOf(back, AGENT).lastTool, agentOf(back, AGENT).lastToolTs], ['Bash', T0])
  // A snapshot is a file anyone can edit: every value is checked as at ingest.
  const edited = (rec: Record<string, unknown>): [string | null, number | null] => {
    const s = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
    Object.assign((s.agents as Record<string, AgentRec>)[AGENT], rec)
    const r = agentOf(Aggregator.fromSnapshot(s), AGENT)
    return [r.lastTool, r.lastToolTs]
  }
  assert.deepEqual(edited({ lastTool: 'rm -rf /' }), [null, T0])
  assert.deepEqual(edited({ lastTool: 42 }), [null, T0])
  assert.deepEqual(edited({ lastToolTs: 'soon' }), [null, null])
  assert.deepEqual(edited({ lastToolTs: Number.NaN }), [null, null])
  assert.deepEqual(edited({ lastTool: undefined, lastToolTs: undefined }), [null, null])

  // The replay: a snapshot of the revision before has no last call, and the replay reads it back
  // from the lines — counting nothing twice.
  const home = tmpDir('last-tool')
  configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })
  const dir = path.join(home, 'projects', CLAUDE_SLUG)
  const file = path.join(dir, SESSION, 'subagents', 'agent-abc123.jsonl')
  writeLines(path.join(dir, `${SESSION}.jsonl`), [claudeLine({ id: 'x1', ts: T0, usage: { input: 3 }, final: true })])
  writeLines(file, [
    claudeLine({ id: 'r1', ts: T0 + 1000, agentId: 'abc123', usage: { input: 5 }, tools: [{ name: 'Read' }] }),
    claudeLine({ id: 'r2', ts: T0 + 5000, agentId: 'abc123', usage: { input: 5 }, tools: [{ name: 'Bash' }] }),
  ])
  const scanned = new Aggregator()
  await scan(scanned)
  assert.deepEqual([agentOf(scanned, file).lastTool, agentOf(scanned, file).lastToolTs], ['Bash', T0 + 5000])
  const before = JSON.parse(JSON.stringify(scanned.toSnapshot())) as Snapshot
  const old = (before.agents as unknown as Record<string, Record<string, unknown>>)[file]
  delete old.lastTool
  delete old.lastToolTs
  before.agentsRevision = 4
  const restored = Aggregator.fromSnapshot(before)
  assert.deepEqual([agentOf(restored, file).lastTool, agentOf(restored, file).lastToolTs], [null, null])
  assert.notEqual(restored.agentsRevision, AGENT_TABLES_REVISION, 'the host replays')
  const counted = counting(restored)
  await replayAgents(restored, agentReplayFiles(restored, T0 + 60_000))
  assert.deepEqual([agentOf(restored, file).lastTool, agentOf(restored, file).lastToolTs], ['Bash', T0 + 5000])
  assert.equal(counting(restored), counted)
})

test('a tool call\'s input never leaves the reader: only its name reaches the record, the tree and the sentence (1.6 §0a.5)', async () => {
  // The call Claude Code writes, with synthetic content under its input — the command, its
  // description — and the result that answers it.
  const secret = 'TOOL-INPUT-CONTENT-7a2f'
  const home = tmpDir('last-tool-leak')
  configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })
  const dir = path.join(home, 'projects', CLAUDE_SLUG)
  const main = path.join(dir, `${SESSION}.jsonl`)
  const file = path.join(dir, SESSION, 'subagents', 'agent-abc123.jsonl')
  const at = (min: number): number => VNOW - min * 60_000
  writeLines(main, [claudeLine({ id: 'm1', ts: at(40), sessionId: SESSION, usage: { input: 10 }, final: true })])
  writeLines(file, [
    claudeLine({ id: 'r1', ts: at(35), agentId: 'abc123', usage: { input: 5, output: 2 }, final: true }),
    claudeLine({
      id: 'r2', ts: at(30), agentId: 'abc123', usage: { input: 5, output: 2 }, final: true, stopReason: 'tool_use',
      content: [{ type: 'tool_use', id: 'toolu_leak_1', name: 'Bash',
        input: { command: `${secret}-command`, description: `${secret}-description`, timeout: 600000 } }],
    }),
  ])
  const agg0 = new Aggregator()
  await scan(agg0)
  const live = JSON.stringify(agg0.toSnapshot())
  const agg = Aggregator.fromSnapshot(JSON.parse(live) as Snapshot)
  await replayAgents(agg, agentReplayFiles(agg, VNOW))
  assert.deepEqual([agentOf(agg, file).lastTool, agentOf(agg, file).lastToolTs], ['Bash', at(30)])
  assert.ok(fs.readFileSync(file, 'utf8').includes(`${secret}-command`), 'the fixture lost its command')
  const cfg = makeConfig()
  // 1.7 F2: the session is quiet by now — an earlier one, in the group, which the reader opens too.
  const input = makeInput({ agg, cfg, ui: { agentsExpanded: [EARLIER_KEY, 's:' + SESSION], agentSelected: 'a:abc123' } })
  const vm = buildViewModel(input)
  // The name is what the sentence says, and all it says of the call.
  assert.match(vm.agents.selected?.stateText ?? '', /silent since \d\d:\d\d, after a Bash call; the agent may have been stopped\.$/)
  const range = { from: '2026-09-01', to: '2026-09-03' }
  // 1.6 O2: the agent is a row of the exports, at the view model's clock — its last tool call is not.
  assert.deepEqual(agentRows(agg, range, cfg, utc, VNOW).map((r) => r.agentId), ['abc123'])
  const outputs: Array<[string, string]> = [
    ['live snapshot', live], ['snapshot', JSON.stringify(agg.toSnapshot())], ['view model', JSON.stringify(vm)],
    ['markdown', markdownDocument(vm, agentTreeFor(input, 'text'))],
    ['json export', toJson(agg, range, cfg, utc, VNOW)], ['csv export', toCsv(agg, range, cfg, utc)], ['tools export', toolsCsv(agg, range)],
    ['agents export', agentsCsv(agg, range, cfg, utc, VNOW)],
  ]
  for (const [what, out] of outputs) assert.equal(out.includes(secret), false, `${what} holds a tool call's input`)
  // The tool table names the call, as it always did; the agent's row does not.
  assert.equal(agentsCsv(agg, range, cfg, utc, VNOW).includes('Bash'), false, 'the agents export names the last tool call')
  assert.equal(JSON.stringify(agentRows(agg, range, cfg, utc, VNOW)).includes('Bash'), false, 'agents[] names the last tool call')
  // No key of the call's input either (a record's own `input` is its token count, not this one).
  for (const snapshot of [outputs[0][1], outputs[1][1]]) {
    assert.equal(/"(command|description|timeout)"/.test(snapshot), false, 'the snapshot holds a field of the call\'s input')
  }
})

// ---------------------------------------------------------------------------
// 1.6 P9 · N8, L2: the effort of an agent's replies (§0a.4), the context of its newest request
// ---------------------------------------------------------------------------

test('an agent keeps the effort of its newest reply and every distinct one in the order first seen — top-level only (1.6 N8)', () => {
  const agg = new Aggregator()
  const line = (id: string, ts: number, effort: unknown, usage: Parameters<typeof claudeLine>[0]['usage'] = { input: 5 },
    content?: unknown[]): void => {
    agg.addClaudeLine(claudeLine({ id, ts, agentId: 'abc123', usage, effort, content }), AGENT_CTX)
  }
  const effort = (): [string | null, string[]] => [agentOf(agg, AGENT).effort, agentOf(agg, AGENT).efforts]
  line('m1', T0, 'high')
  assert.deepEqual(effort(), ['high', ['high']])
  // A later line of the same message says it again: nothing new.
  line('m1', T0 + 300, 'high')
  assert.deepEqual(effort(), ['high', ['high']])
  line('m2', T0 + 60_000, 'xhigh')
  assert.deepEqual(effort(), ['xhigh', ['high', 'xhigh']])
  // A reply back at an earlier level is the newest one's level; the list keeps its first sighting.
  line('m3', T0 + 120_000, 'high')
  assert.deepEqual(effort(), ['high', ['high', 'xhigh']])
  // A value outside the five levels, or none at all, is no effort: what was kept stays.
  line('m4', T0 + 180_000, 'turbo')
  line('m5', T0 + 240_000, 42)
  line('m6', T0 + 300_000, null)
  assert.deepEqual(effort(), ['high', ['high', 'xhigh']])
  // Only the top level: an `effort` inside a tool call's input — a proposal's size, say — is not
  // the reply's.
  line('m7', T0 + 360_000, null, { input: 5 },
    [{ type: 'tool_use', id: 'toolu_p1', name: 'Propose', input: { proposals: [{ effort: 'max', text: 'synthetic proposal' }] } }])
  assert.deepEqual(effort(), ['high', ['high', 'xhigh']])
  // A line read out of order — older than the newest — joins the list and does not move the newest.
  line('m8', T0 + 100_000, 'max')
  assert.deepEqual(effort(), ['high', ['high', 'xhigh', 'max']])
  // A request the API rejected carries a `perTurnEffort` of its own, which is never read.
  agg.addClaudeLine(apiErrorLine({ id: 'e1', ts: T0 + 400_000, agentId: 'abc123', perTurnEffort: 'low' }), AGENT_CTX)
  assert.deepEqual(effort(), ['high', ['high', 'xhigh', 'max']])
  line('m9', T0 + 420_000, 'medium')
  line('m10', T0 + 480_000, 'low')
  assert.deepEqual(effort(), ['low', ['high', 'xhigh', 'max', 'medium', 'low']])
  // A main session's record keeps none.
  agg.addClaudeLine(claudeLine({ id: 'x1', ts: T0, usage: { input: 3 }, effort: 'xhigh' }), MAIN_CTX)
  assert.equal('effort' in (agg.mains()[0] as object), false)
  assert.equal('efforts' in (agg.mains()[0] as object), false)
})

test('an agent keeps the context of its newest request — input, cache write and cache read, the running maximum of that reply (1.6 L2)', () => {
  const agg = new Aggregator()
  const line = (id: string, ts: number, usage: Parameters<typeof claudeLine>[0]['usage']): void => {
    agg.addClaudeLine(claudeLine({ id, ts, agentId: 'abc123', usage }), AGENT_CTX)
  }
  const context = (): number | null => agentOf(agg, AGENT).lastContext
  line('m1', T0, { input: 100, cacheWrite: 2000, cacheRead: 5000, output: 40 })
  assert.equal(context(), 7100)
  // A later line of the same reply grows it — the reply's running maximum, never a sum of lines.
  line('m1', T0 + 400, { input: 100, cacheWrite: 2400, cacheRead: 5000, output: 90 })
  assert.equal(context(), 7500)
  line('m1', T0 + 500, { input: 100, cacheWrite: 1000, cacheRead: 5000, output: 90 })
  assert.equal(context(), 7500)
  // The next reply is the newest: its own context, whatever the one before carried.
  line('m2', T0 + 60_000, { input: 3, cacheWrite: 800, cacheRead: 7500, output: 20 })
  assert.equal(context(), 8303)
  // A late line of an older reply changes nothing: it is not the newest request.
  line('m1', T0 + 700, { input: 100, cacheWrite: 9000, cacheRead: 5000, output: 90 })
  assert.equal(context(), 8303)
  // The output is the reply, not the context it was written from.
  line('m3', T0 + 120_000, { input: 1, output: 5000 })
  assert.equal(context(), 1)
  // A main session's record keeps none.
  agg.addClaudeLine(claudeLine({ id: 'x1', ts: T0, usage: { input: 3 } }), MAIN_CTX)
  assert.equal('lastContext' in (agg.mains()[0] as object), false)
})

test('the efforts and the context survive a snapshot round trip, checked again; a snapshot of revision 5 asks for the replay that fills them', async () => {
  // 6: the efforts (1.6 N8) and the newest request's context (L2) are what only a replay can fill
  // for the transcripts already read. 1.6 P13a (pinned and changed): 7, for the O3 metadata; 1.6
  // P13b (pinned and changed): 8, for the run records (L4) — a revision-5 snapshot still asks for
  // the replay, as every one below the current does. 1.8 P5 (pinned and changed): 9, for a main
  // session's newest cache-touching request (§0a.2). 1.9 P17 (pinned and changed): 10, for the time of a
  // main session's newest user line (§0a.1).
  assert.equal(AGENT_TABLES_REVISION, 10)
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0, agentId: 'abc123', usage: { input: 5, cacheRead: 100 }, effort: 'high' }), AGENT_CTX)
  agg.addClaudeLine(claudeLine({ id: 'm2', ts: T0 + 1000, agentId: 'abc123', usage: { input: 7, cacheWrite: 20 }, effort: 'max' }), AGENT_CTX)
  const back = agentOf(Aggregator.fromSnapshot(JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot), AGENT)
  assert.deepEqual([back.effort, back.efforts, back.lastContext], ['max', ['high', 'max'], 27])
  // A snapshot is a file anyone can edit: every value is checked as at ingest.
  const edited = (rec: Record<string, unknown>): [unknown, unknown, unknown] => {
    const s = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
    Object.assign((s.agents as Record<string, AgentRec>)[AGENT], rec)
    const r = agentOf(Aggregator.fromSnapshot(s), AGENT)
    return [r.effort, r.efforts, r.lastContext]
  }
  assert.deepEqual(edited({ effort: 'turbo' }), [null, ['high', 'max'], 27])
  assert.deepEqual(edited({ effort: 'M', efforts: 'high' }), [null, [], 27])
  assert.deepEqual(edited({ efforts: ['high', 'high', 'M', 3, 'low', 'medium', 'xhigh', 'max', null] }),
    ['max', ['high', 'low', 'medium', 'xhigh', 'max'], 27])
  assert.deepEqual(edited({ lastContext: -5 }), ['max', ['high', 'max'], null])
  assert.deepEqual(edited({ lastContext: Number.NaN }), ['max', ['high', 'max'], null])
  assert.deepEqual(edited({ lastContext: '27' }), ['max', ['high', 'max'], null])
  assert.deepEqual(edited({ effort: undefined, efforts: undefined, lastContext: undefined }), [null, [], null])

  // The replay: a snapshot of the revision before has neither, and the replay reads them back from
  // the lines — counting nothing twice.
  const home = tmpDir('effort')
  configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })
  const dir = path.join(home, 'projects', CLAUDE_SLUG)
  const file = path.join(dir, SESSION, 'subagents', 'agent-abc123.jsonl')
  writeLines(path.join(dir, `${SESSION}.jsonl`), [claudeLine({ id: 'x1', ts: T0, usage: { input: 3 }, final: true })])
  writeLines(file, [
    claudeLine({ id: 'r1', ts: T0 + 1000, agentId: 'abc123', usage: { input: 5, cacheRead: 40 }, effort: 'xhigh' }),
    claudeLine({ id: 'r2', ts: T0 + 5000, agentId: 'abc123', usage: { input: 9, cacheWrite: 30, cacheRead: 45 }, effort: 'high' }),
  ])
  const scanned = new Aggregator()
  await scan(scanned)
  const got = (a: Aggregator): [unknown, unknown, unknown] => [agentOf(a, file).effort, agentOf(a, file).efforts, agentOf(a, file).lastContext]
  assert.deepEqual(got(scanned), ['high', ['xhigh', 'high'], 84])
  const before = JSON.parse(JSON.stringify(scanned.toSnapshot())) as Snapshot
  const old = (before.agents as unknown as Record<string, Record<string, unknown>>)[file]
  delete old.effort
  delete old.efforts
  delete old.lastContext
  before.agentsRevision = 5
  const restored = Aggregator.fromSnapshot(before)
  assert.deepEqual(got(restored), [null, [], null])
  assert.notEqual(restored.agentsRevision, AGENT_TABLES_REVISION, 'the host replays')
  const counted = counting(restored)
  await replayAgents(restored, agentReplayFiles(restored, T0 + 60_000))
  assert.deepEqual(got(restored), ['high', ['xhigh', 'high'], 84])
  assert.equal(counting(restored), counted)
})

test('a nested effort, a proposal\'s text and an error line\'s effort never leave the reader: only the reply\'s own effort reaches the record, the tree and the counts (1.6 §0a.4)', async () => {
  // The line Claude Code writes, with a top-level `effort` and a tool call whose input carries an
  // `effort` of its own beside synthetic content — and a rejected request with its `perTurnEffort`.
  const secret = 'EFFORT-PROPOSAL-CONTENT-3c9e'
  const home = tmpDir('effort-leak')
  configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })
  const dir = path.join(home, 'projects', CLAUDE_SLUG)
  const main = path.join(dir, `${SESSION}.jsonl`)
  const file = path.join(dir, SESSION, 'subagents', 'agent-abc123.jsonl')
  const at = (min: number): number => VNOW - min * 60_000
  writeLines(main, [claudeLine({ id: 'm1', ts: at(40), sessionId: SESSION, usage: { input: 10 }, final: true, effort: 'low' })])
  writeLines(file, [
    claudeLine({ id: 'r1', ts: at(35), agentId: 'abc123', usage: { input: 5, output: 2 }, final: true, effort: 'xhigh' }),
    claudeLine({
      id: 'r2', ts: at(30), agentId: 'abc123', usage: { input: 5, output: 2 }, final: true, stopReason: 'tool_use', effort: 'xhigh',
      content: [{ type: 'tool_use', id: 'toolu_leak_2', name: 'Plan',
        input: { proposals: [{ effort: 'M', text: `${secret} proposal` }, { effort: 'max', text: `${secret} second` }] } }],
    }),
    apiErrorLine({ id: 'e1', ts: at(29), agentId: 'abc123', perTurnEffort: 'medium', text: `${secret} error text` }),
  ])
  const agg0 = new Aggregator()
  await scan(agg0)
  const live = JSON.stringify(agg0.toSnapshot())
  const agg = Aggregator.fromSnapshot(JSON.parse(live) as Snapshot)
  await replayAgents(agg, agentReplayFiles(agg, VNOW))
  // The reply's own, and nothing else: not the proposals' `M` or `max`, not the error line's
  // `medium`, not the main session's `low`.
  assert.deepEqual([agentOf(agg, file).effort, agentOf(agg, file).efforts], ['xhigh', ['xhigh']])
  assert.ok(fs.readFileSync(file, 'utf8').includes(`${secret} proposal`), 'the fixture lost its proposal')
  const cfg = makeConfig()
  // 1.7 F2: the session is quiet by now — an earlier one, in the group, which the reader opens too.
  const input = makeInput({ agg, cfg, ui: { agentsExpanded: [EARLIER_KEY, 's:' + SESSION], agentSelected: 'a:abc123' } })
  const vm = buildViewModel(input)
  assert.equal(vm.agents.selected?.rows.find((r) => r.label === 'Effort')?.value, 'xhigh')
  const session = buildViewModel({ ...input, ui: { ...input.ui, agentSelected: 's:' + SESSION } })
  assert.equal(session.agents.selected?.rows.find((r) => r.label === 'Agents by effort')?.value, 'xhigh 1')
  const range = { from: '2026-09-01', to: '2026-09-03' }
  const outputs: Array<[string, string]> = [
    ['live snapshot', live], ['snapshot', JSON.stringify(agg.toSnapshot())], ['view model', JSON.stringify(vm)],
    ['session view model', JSON.stringify(session)], ['markdown', markdownDocument(vm, agentTreeFor(input, 'text'))],
    ['json export', toJson(agg, range, cfg, utc, VNOW)], ['csv export', toCsv(agg, range, cfg, utc)], ['tools export', toolsCsv(agg, range)],
    ['agents export', agentsCsv(agg, range, cfg, utc, VNOW)],
  ]
  // 1.6 O2: the export carries the reply's own effort, and only that one.
  assert.deepEqual(agentRows(agg, range, cfg, utc, VNOW).map((r) => [r.agentId, r.effort]), [['abc123', 'xhigh']])
  for (const [what, out] of outputs) {
    assert.equal(out.includes(secret), false, `${what} holds a proposal's or an error's text`)
    assert.equal(/"effort":"(M|medium|low)"/.test(out), false, `${what} holds an effort that is no reply's own`)
    assert.equal(/perTurnEffort|proposals/.test(out), false, `${what} names a field the reader never reads`)
  }
})

// ---------------------------------------------------------------------------
// 1.6 L5: what a read changed — the buckets, the agent tables — reset on read
// ---------------------------------------------------------------------------

test('takeChanges says what the reads changed — the buckets or the agent tables — and starts afresh on every call (1.6 L5)', () => {
  const agg = new Aggregator()
  const none = { buckets: false, agents: false }
  assert.deepEqual(agg.takeChanges(), none)

  // A reply of a main session: its tokens, and the session's record the tree roots on.
  assert.equal(agg.addClaudeLine(claudeLine({ id: 'msg_m1', ts: T0, usage: { input: 10, output: 1 }, final: true }), MAIN_CTX), true)
  assert.deepEqual(agg.takeChanges(), { buckets: true, agents: true })
  assert.deepEqual(agg.takeChanges(), none, 'not reset on read')

  // An agent launch without tokens: a launch, no bucket.
  agg.addClaudeLine(agentToolUseLine({ id: 'msg_m2', ts: T0 + 1000, toolUseId: 'toolu_c1', subagentType: 'Explore' }), MAIN_CTX)
  const launch = agg.takeChanges()
  assert.equal(launch.agents, true)
  // The launch line carries the parent's usage too, which is counted: buckets as well.
  assert.equal(launch.buckets, true)

  // The parent's result, a notification, a journal line, a sidecar: the agent tables alone.
  assert.equal(agg.addClaudeLine(agentResultLine({ ts: T0 + 2000, toolUseId: 'toolu_c1', agentId: 'abc123', status: 'async_launched' }), MAIN_CTX), true)
  assert.deepEqual(agg.takeChanges(), { buckets: false, agents: true })
  assert.equal(agg.addClaudeLine(queueOperationLine({ ts: T0 + 3000, toolUseId: 'toolu_c1', status: 'completed' }), MAIN_CTX), true)
  assert.deepEqual(agg.takeChanges(), { buckets: false, agents: true })
  assert.equal(agg.addWorkflowJournalLine(journalLine({ type: 'started', agentId: 'def456' }), JOURNAL_CTX), true)
  assert.deepEqual(agg.takeChanges(), { buckets: false, agents: true })
  agg.noteJournalRead(JOURNAL, T0 + 4000)
  assert.deepEqual(agg.takeChanges(), { buckets: false, agents: true })
  agg.noteJournalRead(JOURNAL, T0 + 4000)
  assert.deepEqual(agg.takeChanges(), none, 'the same journal time again is no change')
  agg.addClaudeLine(claudeLine({ id: 'msg_a1', ts: T0 + 5000, agentId: 'abc123', usage: { input: 20, output: 2 } }), AGENT_CTX)
  agg.takeChanges()
  agg.setAgentMeta(AGENT, parseAgentMeta(metaJson({ agentType: 'Explore', toolUseId: 'toolu_c1' })))
  assert.deepEqual(agg.takeChanges(), { buckets: false, agents: true })
  // A rejected request of the agent: its record, no token.
  assert.equal(agg.addClaudeLine(apiErrorLine({ id: 'err_1', ts: T0 + 6000, agentId: 'abc123' }), AGENT_CTX), true)
  assert.deepEqual(agg.takeChanges(), { buckets: false, agents: true })

  // A Codex reply: its buckets alone — Codex writes no agent table.
  const cur = newCursor()
  agg.addCodexLine(codexTokenCount({ ts: T0 + 7000, total: { input: 100, cached: 0, output: 10, total: 110 } }), cur,
    ctxFor({ file: '/virtual/codex/sessions/rollout-1.jsonl' }))
  assert.deepEqual(agg.takeChanges(), { buckets: true, agents: false })

  // A line that changes nothing, and a query, change nothing.
  assert.equal(agg.addClaudeLine('{"type":"summary","summary":"synthetic"}', MAIN_CTX), false)
  agg.sumHours(T0 - 3_600_000, T0 + 3_600_000)
  agg.agents()
  agg.toSnapshot()
  assert.deepEqual(agg.takeChanges(), none)

  // A replay rebuilds the agent tables and nothing that counts.
  agg.beginAgentReplay([AGENT])
  agg.addClaudeLine(claudeLine({ id: 'msg_a1', ts: T0 + 5000, agentId: 'abc123', usage: { input: 20, output: 2 } }), { ...AGENT_CTX, agentsOnly: true })
  agg.endAgentReplay()
  assert.deepEqual(agg.takeChanges(), { buckets: false, agents: true })
})

test('2.1.1 audit A1b-4: a hand-edited snapshot cannot restore a negative or fractional counter or a negative sidecar try count into an agent\'s or a main session\'s record', () => {
  const snap = JSON.parse(JSON.stringify(sampleAgg().toSnapshot())) as Snapshot
  const raw = snap as unknown as Record<string, Record<string, Record<string, unknown>>>
  Object.assign(raw.agents[AGENT], { input: -1_000_000, cacheRead: Number.MAX_VALUE * -1, output: 12.5, requests: 2.5, outputFinal: -3, toolCalls: 0.25, metaTries: -1e9 })
  Object.assign(raw.mains[MAIN], { input: -5, requests: 1.5, outputFinal: -1, toolCalls: -7, reasoning: 'x' })
  const back = Aggregator.fromSnapshot(snap)
  const a = agentOf(back, AGENT)
  assert.deepEqual([a.input, a.cacheRead, a.output, a.requests, a.outputFinal, a.toolCalls, a.metaTries], [0, 0, 12.5, 0, 0, 0, 0])
  const m = back.mainEntries().find(([f]) => f === MAIN)![1]
  assert.deepEqual([m.input, m.requests, m.outputFinal, m.toolCalls, m.reasoning], [0, 0, 0, 0, 0])
  // An honest snapshot round-trips unchanged.
  const honest = sampleAgg().toSnapshot()
  assert.deepEqual(Aggregator.fromSnapshot(JSON.parse(JSON.stringify(honest))).toSnapshot().agents, JSON.parse(JSON.stringify(honest.agents)))
  assert.deepEqual(Aggregator.fromSnapshot(JSON.parse(JSON.stringify(honest))).toSnapshot().mains, JSON.parse(JSON.stringify(honest.mains)))
})

test('2.1.1 audit A4-9: a hand-edited session record is checked field by field — no record without an id, a known provider and two times a Date can hold; models and gaps kept as far as they are strings and figures, counters at least 0 — and the dashboard and the JSON export are built over what remains', () => {
  const agg = new Aggregator()
  const ctx = ctxFor({ file: MAIN, attribution: 'session', projectSalt: 'salt', hashProjects: true })
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0, usage: { input: 10, output: 5 }, final: true }), ctx)
  agg.addClaudeLine(claudeLine({ id: 'm2', ts: T0 + 60_000, usage: { input: 20, output: 5 }, final: true }), ctx)
  const honest = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  const sessions = honest.sessions as unknown as Record<string, Record<string, unknown>>
  assert.equal(Object.keys(sessions).length, 1)
  // An honest record round-trips unchanged.
  assert.deepEqual(Aggregator.fromSnapshot(JSON.parse(JSON.stringify(honest)), 'session').toSnapshot().sessions, honest.sessions)
  const base = sessions[MAIN]
  const edited = JSON.parse(JSON.stringify(honest)) as Snapshot
  const rows = edited.sessions as unknown as Record<string, Record<string, unknown>>
  rows[MAIN] = { ...base, models: undefined, turnGapsMs: [1000, 'x', -5, Infinity], input: -100, requests: 'many', lastCacheTtl: '2h', lastCacheWriteTs: 1e17 }
  rows['/x/far.jsonl'] = { ...base, firstTs: 1e17 }
  rows['/x/noid.jsonl'] = { ...base, sessionId: 7 }
  rows['/x/nosource.jsonl'] = { ...base, source: 'elsewhere' }
  const back = Aggregator.fromSnapshot(edited, 'session')
  const kept = back.sessions()
  assert.equal(kept.length, 1)
  assert.deepEqual([kept[0].models, kept[0].turnGapsMs, kept[0].input, kept[0].requests, kept[0].lastCacheTtl, kept[0].lastCacheWriteTs],
    [[], [1000], 0, 0, null, null])
  const cfg = makeConfig({ 'tokenPace.attribution': 'session' })
  assert.doesNotThrow(() => buildViewModel(makeInput({ agg: back, cfg })))
  assert.doesNotThrow(() => toJson(back, { from: '2026-09-01', to: '2026-09-30' }, cfg, utc, VNOW))
})

test('2.1.1 audit A3-8: a snapshot whose read position or open message is null, a number or a list restores under every attribution — the position is none, the file read from its start', () => {
  for (const attribution of ['none', 'project', 'session'] as const) {
    const snap = JSON.parse(JSON.stringify(sampleAgg().toSnapshot())) as Snapshot
    const cursors = snap.cursors as unknown as Record<string, unknown>
    cursors['/x/null.jsonl'] = null
    cursors['/x/five.jsonl'] = 5
    cursors['/x/list.jsonl'] = []
    ;(snap as unknown as { pending: Record<string, unknown> }).pending = { ...(snap.pending ?? {}), 'p-null': null, 'p-str': 'x' }
    let back: Aggregator | undefined
    assert.doesNotThrow(() => { back = Aggregator.fromSnapshot(snap, attribution) }, attribution)
    for (const k of ['/x/null.jsonl', '/x/five.jsonl', '/x/list.jsonl']) assert.equal(back!.cursors.has(k), false, `${attribution}: ${k}`)
  }
})

test('2.1.1 audit A1b-2: the roll-up keeps a workflow agent older than the seven days while its run\'s journal is within them, and drops it with the run', () => {
  const now = T0
  const agg = new Aggregator()
  // The agent's last line eight days ago, its run's journal changed a day ago.
  agg.addClaudeLine(claudeLine({ id: 'w1', ts: now - 8 * DAY, agentId: 'def456', usage: { input: 1 } }), WF_CTX)
  agg.addWorkflowJournalLine(journalLine({ type: 'started', agentId: 'def456' }), JOURNAL_CTX)
  agg.noteJournalRead(JOURNAL, now - DAY)
  agg.rollup(now, 45, 400, utc)
  assert.deepEqual(agg.agentEntries().map(([f]) => f), [WF_AGENT])
  // Six more days: the journal is past the retention as well — the run and its agent go together.
  agg.rollup(now + 7 * DAY, 45, 400, utc)
  assert.deepEqual(agg.runs(), [])
  assert.deepEqual(agg.agentEntries(), [])
})
