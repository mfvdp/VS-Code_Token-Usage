// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { strict as assert } from 'node:assert'
import { after, test } from 'node:test'
import * as path from 'path'
import {
  AGENT_TABLES_REVISION, Aggregator, IngestContext, USER_LINE_TIME_RE, billable, buildRekeyMap, localDay, needsNamesReread, needsProjectReread,
  userLineTimeOf,
} from '../src/agg'
import { configureRoots } from '../src/discover'
import { freshInput } from '../src/stats'
import { hourIndex, TimeConfig } from '../src/time'
import { Bucket, MainRec, Snapshot, Source, ToolStat, bucketKey, STATE_VERSION } from '../src/types'
import { buildViewModel } from '../src/viewModel'
import { OTHER_PROJECTS, UNATTRIBUTED, isProjectKey, projectKeyOf, setKeyCase } from '../src/project'
import {
  CLAUDE_MAIN, CLAUDE_SLUG, CLAUDE_SUB, agentResultLine, agentToolUseLine, claudeLine, compactSummaryLine, ctxFor, iso, promptLine, toolResultLine,
} from './fixtures/helpers'
import { makeInput } from './fixtures/viewFixtures'

const utc: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
const T0 = Date.UTC(2026, 2, 10, 9, 15, 0)
const HOUR_MS = 3_600_000
const CTX = ctxFor()
/** 2.1.3 F5 (review R1-4): the i-th of many transcripts beside `ctx`'s — each one's last reply stays in the open messages. */
const ownFiles = new Map<string, IngestContext>()
function ownFile(ctx: IngestContext, i: number): IngestContext {
  const file = ctx.file.replace(/\.jsonl$/, `-${i}.jsonl`)
  let c = ownFiles.get(file)
  if (!c) { c = { ...ctx, file }; ownFiles.set(file, c) }
  return c
}

test('streaming snapshots of one message.id count once, with the per-field maximum', () => {
  const agg = new Aggregator()
  const base = { input: 100, cacheWrite: 2000, cacheRead: 5000 }
  assert.equal(agg.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0, usage: { ...base, output: 5 } }), CTX), true)
  assert.equal(agg.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0 + 400, usage: { ...base, output: 20 } }), CTX), true)
  assert.equal(agg.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0 + 900, usage: { ...base, output: 40 }, final: true }), CTX), true)
  const all = agg.all()
  assert.equal(all.length, 1)
  const b = all[0]
  assert.equal(b.input, 100)
  assert.equal(b.cacheWrite, 2000)
  assert.equal(b.cacheRead, 5000)
  assert.equal(b.output, 40)
  assert.equal(b.requests, 1)
  assert.equal(b.outputFinal, 1)
  // A snapshot that shrinks (never seen in practice) must not subtract.
  agg.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0 + 950, usage: { ...base, output: 30 } }), CTX)
  assert.equal(agg.all()[0].output, 40)
})

test('a late line for an earlier message lands on that message, not on the latest', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0, usage: { input: 10, output: 5 } }), CTX)
  agg.addClaudeLine(claudeLine({ id: 'msg_b', ts: T0 + 60_000, model: 'claude-sonnet-4-6', usage: { input: 7, output: 3 } }), CTX)
  agg.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0 + 61_000, usage: { input: 10, output: 60 }, final: true }), CTX)
  const byModel = new Map(agg.all().map((b) => [b.model, b]))
  assert.equal(byModel.get('claude-opus-4-6')!.output, 60)
  assert.equal(byModel.get('claude-opus-4-6')!.requests, 1)
  assert.equal(byModel.get('claude-opus-4-6')!.outputFinal, 1)
  assert.equal(byModel.get('claude-sonnet-4-6')!.output, 3)
  assert.equal(agg.sum('2026-03-10', '2026-03-10', utc).requests, 2)
})

test('placeholder, error, non-assistant and malformed lines are not counted', () => {
  const agg = new Aggregator()
  assert.equal(agg.addClaudeLine(claudeLine({ id: 'msg_s', ts: T0, synthetic: true, usage: { output: 9 } }), CTX), false)
  assert.equal(agg.addClaudeLine(claudeLine({ id: 'msg_e', ts: T0, error: true, usage: { output: 9 } }), CTX), false)
  assert.equal(agg.addClaudeLine(claudeLine({ id: 'msg_u', ts: T0, type: 'user', usage: { output: 9 } }), CTX), false)
  assert.equal(agg.addClaudeLine('{"type":"assistant","message":{"id":"x"}}', CTX), false)
  assert.equal(agg.addClaudeLine('{"usage": not json', CTX), false)
  assert.equal(agg.addClaudeLine('', CTX), false)
  assert.equal(agg.all().length, 0)
  assert.equal(agg.firstIngest, null)
})

test('tier, server tools and thinking tokens are captured; thinking is not added to output', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({
    id: 'msg_f', ts: T0,
    usage: { input: 50, output: 100, thinking: 10, webSearch: 2, webFetch: 1, speed: 'fast', geo: 'us' },
  }), CTX)
  // Thinking grows with the stream like output; the maximum wins, never the sum.
  agg.addClaudeLine(claudeLine({
    id: 'msg_f', ts: T0 + 300,
    usage: { input: 50, output: 140, thinking: 30, webSearch: 2, webFetch: 1, speed: 'fast', geo: 'us' },
  }), CTX)
  const b = agg.all()[0]
  assert.equal(b.tier, 'fast-us')
  assert.equal(b.output, 140)
  assert.equal(b.reasoning, 30)
  assert.equal(b.webSearch, 2)
  assert.equal(b.webFetch, 1)
  assert.equal(billable(b), 50 + 140)

  const tiers = new Aggregator()
  tiers.addClaudeLine(claudeLine({ id: 'm1', ts: T0, usage: { input: 1, speed: 'fast', geo: 'not_available' } }), CTX)
  tiers.addClaudeLine(claudeLine({ id: 'm2', ts: T0, usage: { input: 1, speed: null, geo: 'us' } }), CTX)
  tiers.addClaudeLine(claudeLine({ id: 'm3', ts: T0, usage: { input: 1, speed: 'standard', geo: null } }), CTX)
  assert.deepEqual(tiers.all().map((b) => b.tier).sort(), ['fast', 'standard', 'us'])
})

test('buckets are keyed by UTC hour and carry the machine-zone day', () => {
  const agg = new Aggregator()
  const ts = Date.UTC(2026, 2, 10, 23, 30)
  agg.addClaudeLine(claudeLine({ id: 'msg_h', ts, usage: { input: 1 } }), CTX)
  const b = agg.all()[0]
  assert.equal(b.res, 'h')
  assert.equal(b.hour, hourIndex(ts))
  assert.equal(b.day, localDay(ts))
  assert.equal(bucketKey(b), `claude|h|${hourIndex(ts)}|claude-opus-4-6|0|standard`)
  // Two hours apart → two buckets; same hour, other model → separate bucket.
  agg.addClaudeLine(claudeLine({ id: 'msg_h2', ts: ts + 2 * 3_600_000, usage: { input: 1 } }), CTX)
  agg.addClaudeLine(claudeLine({ id: 'msg_h3', ts, model: 'claude-haiku-4-5', usage: { input: 1 } }), CTX)
  assert.equal(agg.all().length, 3)
})

test('attribution off: no session records, cursor keeps only lastTs', () => {
  const agg = new Aggregator()
  agg.cursors.set(CLAUDE_MAIN, { offset: 0, size: 0, ino: 1, dev: 1 })
  agg.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0, usage: { input: 1 } }), CTX)
  assert.equal(agg.sessions().length, 0)
  const cur = agg.cursors.get(CLAUDE_MAIN)!
  assert.equal(cur.lastTs, T0)
  assert.equal(cur.sessionId, undefined)
  assert.equal(cur.project, undefined)
  assert.equal(agg.toSnapshot().attribution, 'none')
})

// 1.14 P4 (pinned and changed: the record's project is the folder's key, no projectHash — §3 A1 rule 1, §0a.6): the key of
// the directory the transcript lies under, on the record, on every bucket and in the label table; the folder's name only
// under basename, of a main line whose cwd slugs to the directory; never the cwd itself.
test('attribution on: session id, the folder\'s key on the record and every bucket, the name only under basename, never the cwd itself', () => {
  const agg = new Aggregator()
  agg.cursors.set(CLAUDE_MAIN, { offset: 0, size: 0, ino: 1, dev: 1 })
  const ctx = ctxFor({ attribution: 'session', projectSalt: 'salt-1' })
  agg.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0, usage: { input: 10, cacheWrite: 100, cacheRead: 5, output: 3 } }), ctx)
  agg.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0 + 100, usage: { input: 10, cacheWrite: 100, cacheRead: 5, output: 9 }, final: true }), ctx)
  agg.addClaudeLine(claudeLine({ id: 'msg_b', ts: T0 + 90_000, model: 'claude-sonnet-4-6', usage: { input: 4, output: 2, thinking: 1 } }), ctx)
  const key = projectKeyOf('salt-1', CLAUDE_SLUG)
  assert.match(key, /^[0-9a-f]{12}$/)
  const s = agg.sessions()
  assert.equal(s.length, 1)
  const rec = s[0]
  assert.equal(rec.source, 'claude')
  assert.equal(rec.sessionId, 'sess-0001')
  assert.equal(rec.project, key)
  assert.equal('projectHash' in rec, false)
  assert.equal('hourUsage' in rec, false)
  assert.equal(rec.isSub, false)
  assert.equal(rec.parent, null)
  assert.equal(rec.firstTs, T0)
  assert.equal(rec.lastTs, T0 + 90_000)
  assert.deepEqual(rec.models, ['claude-opus-4-6', 'claude-sonnet-4-6'])
  assert.equal(rec.input, 14)
  assert.equal(rec.output, 11)
  assert.equal(rec.reasoning, 1)
  assert.equal(rec.requests, 2)
  assert.equal(rec.outputFinal, 1)
  // A turn gap runs from the last counted line of the previous message (T0+100) to the
  // first line of the next — the streaming continuation is part of the previous turn.
  assert.deepEqual(rec.turnGapsMs, [89_900])
  // Every bucket carries the key, the label table the name (basename is ctxFor's default here) and the newest line.
  for (const b of agg.all()) assert.equal(b.project, key)
  assert.equal(bucketKey(agg.all()[0]).endsWith(`|${key}`), true)
  assert.deepEqual(agg.projects(), { [key]: { lastTs: T0 + 90_000, name: 'proj-alpha' } })
  assert.equal(agg.projectLabelOf(key), 'proj-alpha')
  const cur = agg.cursors.get(CLAUDE_MAIN)!
  assert.equal(cur.sessionId, 'sess-0001')
  assert.equal(cur.project, key)
  const snap = agg.toSnapshot()
  assert.equal(snap.attribution, 'session')
  assert.deepEqual(snap.projects, agg.projects())
  assert.equal(JSON.stringify(snap).includes('/home/tester/proj-alpha'), false)

  // The key is a function of salt and folder: same salt → same key, other salt → other key.
  const again = new Aggregator()
  again.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0, usage: { input: 1 } }), ctxFor({ attribution: 'project', projectSalt: 'salt-1' }))
  assert.equal(again.sessions()[0].project, key)
  const other = new Aggregator()
  other.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0, usage: { input: 1 } }), ctxFor({ attribution: 'project', projectSalt: 'salt-2' }))
  assert.notEqual(other.sessions()[0].project, key)

  // hashProjects: the pseudonym; no name anywhere. (The record's key is the transcript path, and Claude's path embeds
  // the project slug — a fact of the file layout, present in cursor keys since the first release, §0a.1.)
  const hashed = new Aggregator()
  hashed.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0, usage: { input: 1 } }), ctxFor({ attribution: 'project', projectSalt: 'salt-1', hashProjects: true }))
  const h = hashed.sessions()[0]
  assert.equal(h.project, key)
  assert.deepEqual(hashed.projects(), { [key]: { lastTs: T0 } })
  assert.equal(hashed.projectLabelOf(key), `p:${key}`)
  assert.equal(JSON.stringify(hashed.toSnapshot().projects).includes('proj-alpha'), false)
  assert.equal(JSON.stringify(h).includes('proj-alpha'), false)
  assert.equal(hashed.cursors.size, 0)
})

// 1.14 P4 (pinned and changed: was "a line without cwd falls back to the project directory slug" — the label was the
// slug; §3 A1 rule 1): the key comes from where the file lies, never from a line.
test('the key is the directory\'s whatever a line says; a line without cwd or with another cwd names nothing', () => {
  const ctx = ctxFor({ attribution: 'session', projectSalt: 'salt-1' })
  const key = projectKeyOf('salt-1', CLAUDE_SLUG)
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'msg_a', ts: T0, cwd: null, sessionId: null, usage: { input: 1 } }), ctx)
  const rec = agg.sessions()[0]
  assert.equal(rec.project, key)
  assert.equal(rec.sessionId, 'sess-0001') // basename of the transcript
  assert.deepEqual(agg.projects(), { [key]: { lastTs: T0 } })
  // A session that moved to a subdirectory (its cwd slugs to another directory) keeps the folder's key and gives no name.
  agg.addClaudeLine(claudeLine({ id: 'msg_b', ts: T0 + 1000, cwd: '/home/tester/proj-alpha/packages/web', usage: { input: 1 } }), ctx)
  assert.deepEqual(agg.projects(), { [key]: { lastTs: T0 + 1000 } })
  for (const b of agg.all()) assert.equal(b.project, key)
  // The first line whose cwd is the folder itself names it; a later name changes nothing.
  agg.addClaudeLine(claudeLine({ id: 'msg_c', ts: T0 + 2000, usage: { input: 1 } }), ctx)
  assert.equal(agg.projects()[key].name, 'proj-alpha')
})

// 1.14 P4 (pinned and changed: the record's project is the session's folder key, §3 A1 rule 6).
test('subagent transcripts: isSub, parent from the session directory, own id from the file name, the session\'s key', () => {
  const agg = new Aggregator()
  const ctx = ctxFor({ attribution: 'session', projectSalt: 'salt-1', file: CLAUDE_SUB, isSub: true })
  agg.addClaudeLine(claudeLine({ id: 'msg_sub', ts: T0, sessionId: null, usage: { input: 3 } }), ctx)
  const rec = agg.sessions()[0]
  assert.equal(rec.isSub, true)
  assert.equal(rec.parent, 'sess-0001')
  assert.equal(rec.sessionId, 'agent-a1')
  assert.equal(rec.project, projectKeyOf('salt-1', CLAUDE_SLUG))
  // A subagent's line never names the folder, even when its cwd is the folder (its cwd may be a worktree).
  assert.equal(agg.projects()[rec.project].name, undefined)
  assert.equal(agg.all()[0].isSub, true)
  assert.equal(bucketKey(agg.all()[0]).split('|')[4], '1')
})

test('cache TTL class and time of the last cache write per session; turn gaps are capped', () => {
  const agg = new Aggregator()
  const ctx = ctxFor({ attribution: 'session' })
  agg.addClaudeLine(claudeLine({ id: 'w1', ts: T0, usage: { cacheWrite: 500, cacheWrite1h: 0 } }), ctx)
  let rec = agg.sessions()[0]
  assert.equal(rec.lastCacheTtl, '5m')
  assert.equal(rec.lastCacheWriteTs, T0)
  agg.addClaudeLine(claudeLine({ id: 'w2', ts: T0 + 1000, usage: { cacheWrite: 800, cacheWrite1h: 800 } }), ctx)
  rec = agg.sessions()[0]
  assert.equal(rec.lastCacheTtl, '1h')
  assert.equal(rec.lastCacheWriteTs, T0 + 1000)
  // A request without a cache write leaves the last write untouched.
  agg.addClaudeLine(claudeLine({ id: 'w3', ts: T0 + 2000, usage: { input: 5 } }), ctx)
  rec = agg.sessions()[0]
  assert.equal(rec.lastCacheTtl, '1h')
  assert.equal(rec.lastCacheWriteTs, T0 + 1000)

  for (let i = 0; i < 260; i++) {
    agg.addClaudeLine(claudeLine({ id: `g${i}`, ts: T0 + 10_000 + i * 1000, usage: { input: 1 } }), ctx)
  }
  rec = agg.sessions()[0]
  assert.equal(rec.turnGapsMs.length, 200)
  assert.equal(rec.turnGapsMs[rec.turnGapsMs.length - 1], 1000)
})

test('firstIngest is the oldest counted timestamp; stats reflect buckets and files', () => {
  const agg = new Aggregator()
  agg.cursors.set(CLAUDE_MAIN, { offset: 0, size: 0, ino: 1, dev: 1 })
  agg.addClaudeLine(claudeLine({ id: 'a', ts: T0, usage: { input: 1 } }), CTX)
  agg.addClaudeLine(claudeLine({ id: 'b', ts: T0 - 86_400_000 * 3, usage: { input: 1 } }), CTX)
  agg.addClaudeLine(claudeLine({ id: 'c', ts: T0 + 5000, synthetic: true }), CTX)
  assert.equal(agg.firstIngest, T0 - 86_400_000 * 3)
  const st = agg.stats()
  assert.equal(st.buckets, 2)
  assert.equal(st.hourBuckets, 2)
  assert.equal(st.dayBuckets, 0)
  assert.equal(st.monthBuckets, 0)
  assert.equal(st.files, 1)
  assert.equal(st.oldestDay, localDay(T0 - 86_400_000 * 3))
  assert.equal(st.newestDay, localDay(T0))
})

test('snapshot round trip keeps everything; attribution rules on restore', () => {
  const agg = new Aggregator()
  agg.cursors.set(CLAUDE_MAIN, { offset: 10, size: 10, ino: 1, dev: 1 })
  const ctx = ctxFor({ attribution: 'session' })
  agg.addClaudeLine(claudeLine({ id: 'a', ts: T0, usage: { input: 1, output: 2 } }), ctx)
  const snap = agg.toSnapshot()
  assert.equal(snap.version, STATE_VERSION)
  assert.equal(Object.keys(snap.sessions).length, 1)
  assert.equal(Object.keys(snap.pending).length, 1)
  assert.equal(snap.pending['a'].session, CLAUDE_MAIN)
  assert.equal(snap.firstIngest, T0)

  const same = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(snap)), 'session')
  assert.deepEqual(same.all(), agg.all())
  assert.equal(same.sessions().length, 1)
  assert.equal(same.firstIngest, T0)
  assert.equal(same.cursors.get(CLAUDE_MAIN)!.sessionId, 'sess-0001')
  // The late line still finds its session after a restore.
  same.addClaudeLine(claudeLine({ id: 'a', ts: T0 + 100, usage: { input: 1, output: 12 } }), ctx)
  assert.equal(same.sessions()[0].output, 12)
  assert.equal(same.all()[0].output, 12)

  // project ↔ session share the record shape.
  assert.equal(Aggregator.fromSnapshot(snap, 'project').sessions().length, 1)

  // Off: buckets stay, session data and identifiers go.
  const off = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(snap)), 'none')
  assert.equal(off.all().length, 1)
  assert.equal(off.sessions().length, 0)
  assert.equal(off.cursors.get(CLAUDE_MAIN)!.sessionId, undefined)
  assert.equal(off.toSnapshot().pending['a'].session, undefined)

  // Turning attribution on over a snapshot that never collected it → empty (cold scan).
  const plain = new Aggregator()
  plain.addClaudeLine(claudeLine({ id: 'a', ts: T0, usage: { input: 1 } }), CTX)
  const cold = Aggregator.fromSnapshot(plain.toSnapshot(), 'session')
  assert.equal(cold.all().length, 0)
  assert.equal(cold.attribution, 'session')

  // Version mismatch → empty. 5 is the one older version that still loads (no tool table).
  assert.equal(Aggregator.fromSnapshot({ ...snap, version: 4 }, 'session').all().length, 0)
  assert.equal(Aggregator.fromSnapshot({ ...snap, version: STATE_VERSION + 1 }, 'session').all().length, 0)
  assert.equal(Aggregator.fromSnapshot(undefined).all().length, 0)

  // clearSessions drops the table and the identifiers everywhere.
  agg.clearSessions()
  assert.equal(agg.sessions().length, 0)
  assert.equal(agg.attribution, 'none')
  assert.equal(agg.cursors.get(CLAUDE_MAIN)!.sessionId, undefined)
})

test('cost: priced, unpriced, fast-without-rate and family attribution', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'p', ts: T0, model: 'claude-opus-4-6', usage: { input: 1_000_000 } }), CTX)
  agg.addClaudeLine(claudeLine({ id: 'u', ts: T0, model: 'claude-zeta-9', usage: { input: 700, output: 300 } }), CTX)
  agg.addClaudeLine(claudeLine({ id: 'f', ts: T0, model: 'claude-sonnet-4-6', usage: { input: 400, output: 100, speed: 'fast' } }), CTX)
  const c = agg.cost('2026-03-10', '2026-03-10', utc, {})
  assert.ok(Math.abs(c.usd - 5) < 1e-9, `opus 4.6 input at $5/M: ${c.usd}`)
  assert.equal(c.listUsd, c.usd)
  assert.deepEqual(c.unpricedModels, ['claude-zeta-9'])
  assert.equal(c.unpricedTokens, 1000)
  assert.equal(c.fastUnpricedTokens, 500)
  assert.equal(c.custom, false)
  assert.deepEqual(c.familyPriced, [])

  const disc = agg.cost('2026-03-10', '2026-03-10', utc, { multiplier: 0.5 })
  assert.ok(Math.abs(disc.usd - 2.5) < 1e-9)
  assert.ok(Math.abs(disc.listUsd - 5) < 1e-9)
  assert.equal(disc.custom, true)

  const fam = agg.cost('2026-03-10', '2026-03-10', utc, { unknownModel: 'family' })
  assert.equal(fam.unpricedModels.includes('claude-zeta-9'), true, 'no family for an unknown line')
  const opusNew = new Aggregator()
  opusNew.addClaudeLine(claudeLine({ id: 'q', ts: T0, model: 'claude-opus-4-9', usage: { input: 1000 } }), CTX)
  const famOk = opusNew.cost('2026-03-10', '2026-03-10', utc, { unknownModel: 'family' })
  assert.deepEqual(famOk.familyPriced, ['claude-opus-4-9'])
  assert.ok(famOk.usd > 0)

  // Filters narrow every query the same way.
  assert.equal(agg.sum('2026-03-10', '2026-03-10', utc, { models: ['claude-zeta-9'] }).input, 700)
  assert.equal(agg.sum('2026-03-10', '2026-03-10', utc, { tier: 'fast' }).input, 400)
  assert.equal(agg.sum('2026-03-10', '2026-03-10', utc, { source: 'codex' }).input, 0)
  assert.equal(agg.sum('2026-03-10', '2026-03-10', utc, { isSub: true }).requests, 0)
})

test('a restored bucket from a provider this build does not know is dropped', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(
    claudeLine({ id: 'a', ts: T0, usage: { input: 100, cacheRead: 40, output: 5 }, tools: [{ name: 'Read' }] }),
    CTX,
  )
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  // A snapshot is a file: another build, or a hand edit, can put any string in `source`. 2.0 P5 (pinned and changed:
  // Gemini is a provider now — the stranger is another id).
  const alien: Bucket = { ...snap.buckets[0], source: 'copilot' as Source, model: 'copilot-9' }
  snap.buckets.push(alien)
  snap.buckets.push({ ...alien, source: '' as Source })
  const alienTool: ToolStat = { source: 'copilot' as Source, day: '2026-03-10', model: 'copilot-9', name: 'Grep', calls: 3 }
  snap.tools = [...(snap.tools ?? []), alienTool]

  const back = Aggregator.fromSnapshot(snap)
  // Every restored row has to name a provider the registry can answer for: everything
  // downstream looks the source up to decide how to read the row.
  assert.deepEqual(back.all().map((b) => b.source), ['claude'])
  assert.equal(back.all().length, 1)
  assert.deepEqual(back.tools().rows.map((t) => t.source), ['claude'])
  // And the rule that reads a bucket stays total regardless: the views sit behind a `try`,
  // so a throw here would blank the dashboard instead of stating an absence.
  assert.equal(freshInput(alien), alien.input)
  assert.equal(billable(alien), alien.input + alien.cacheWrite + alien.output)
})

// ---------------------------------------------------------------------------
// 1.7 W3 (§0a.1): the Claude Code version for the user agent, from the main sessions only
// ---------------------------------------------------------------------------

const MAIN_B = CLAUDE_MAIN.replace('sess-0001.jsonl', 'sess-0002.jsonl')
const MAIN_B_CTX = ctxFor({ file: MAIN_B })
const SUB_CTX = ctxFor({ file: CLAUDE_SUB, isSub: true })

function mainRecOf(agg: Aggregator, file: string): MainRec {
  const rec = new Map(agg.mainEntries()).get(file)
  assert.ok(rec, `no main record for ${file}`)
  return rec
}

test('latestClaudeVersion: the main session with the latest last line names it; agents are never asked (1.7 W3, §0a.1)', () => {
  const agg = new Aggregator()
  assert.equal(agg.latestClaudeVersion(), null, 'no session, no version')
  // The newer session is read first, so the answer is not simply the last one read.
  agg.addClaudeLine(claudeLine({ id: 'b1', ts: T0 + 3_600_000, usage: { input: 3 }, version: '2.1.281' }), MAIN_B_CTX)
  agg.addClaudeLine(claudeLine({ id: 'a1', ts: T0, usage: { input: 3 }, version: '2.1.280' }), CTX)
  assert.equal(agg.latestClaudeVersion(), '2.1.281')
  // An agent's transcript written later, by a newer build, is not a main session: not used.
  agg.addClaudeLine(claudeLine({ id: 's1', ts: T0 + 7_200_000, agentId: 'a1', usage: { input: 3 }, version: '2.1.300' }), SUB_CTX)
  assert.equal(agg.agents().length, 1)
  assert.equal(agg.agents()[0].ccVersion, '2.1.300')
  assert.equal(agg.latestClaudeVersion(), '2.1.281')
  // The older session goes on and becomes the newest: its version now.
  agg.addClaudeLine(claudeLine({ id: 'a2', ts: T0 + 5_400_000, usage: { input: 3 }, version: '2.1.279' }), CTX)
  assert.equal(agg.latestClaudeVersion(), '2.1.279')
})

test('latestClaudeVersion: a version without the shape is skipped for the next main session, or none (1.7 W3, §0a.1)', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'b1', ts: T0 + 3_600_000, usage: { input: 3 }, version: 'synthetic' }), MAIN_B_CTX)
  agg.addClaudeLine(claudeLine({ id: 'a1', ts: T0, usage: { input: 3 }, version: '2.1.280' }), CTX)
  // The newest session wrote no version the pattern takes: the next one answers.
  assert.equal(mainRecOf(agg, MAIN_B).ccVersion, null)
  assert.equal(agg.latestClaudeVersion(), '2.1.280')

  // A snapshot written by hand: whatever it carries, restore and the reader hold it to the shape.
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  const mains = snap.mains as unknown as Record<string, Record<string, unknown>>
  mains[MAIN_B].ccVersion = '2.1.281; rm'
  mains[CLAUDE_MAIN].ccVersion = 'synthetic'
  const back = Aggregator.fromSnapshot(snap)
  assert.equal(back.latestClaudeVersion(), null)

  // And a record that carries one anyway (another build's restore, a bug) is checked again here.
  const live = new Aggregator()
  live.addClaudeLine(claudeLine({ id: 'b1', ts: T0 + 3_600_000, usage: { input: 3 }, version: '2.1.281' }), MAIN_B_CTX)
  live.addClaudeLine(claudeLine({ id: 'a1', ts: T0, usage: { input: 3 }, version: '2.1.280' }), CTX)
  mainRecOf(live, MAIN_B).ccVersion = '2.1.281; rm'
  assert.equal(live.latestClaudeVersion(), '2.1.280')
  mainRecOf(live, CLAUDE_MAIN).ccVersion = '<b>2.1.280</b>'
  assert.equal(live.latestClaudeVersion(), null)
})

// ---------------------------------------------------------------------------
// 1.8 §0a.2 / A1 rule 2: a main session's newest request that read or wrote the prompt cache;
// §0a.5: its stop reason and whether the newest message line is the user's
// ---------------------------------------------------------------------------

function lastRequestOf(agg: Aggregator, file = CLAUDE_MAIN): MainRec['lastRequest'] {
  return mainRecOf(agg, file).lastRequest
}

test('lastRequest: a first line with a 1 h write makes it; a later line of the message grows its size and keeps its time (1.8 §0a.2)', () => {
  const agg = new Aggregator()
  const T1 = T0
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T1, usage: { input: 4, cacheWrite: 5000, cacheWrite1h: 5000, cacheRead: 20_000, output: 10 } }), CTX)
  assert.deepEqual(lastRequestOf(agg), { at: T1, ttl: '1h', context: 4 + 5000 + 20_000 + 10, model: 'claude-opus-4-6', stop: null, replyPending: false })
  // The reply streams on: the running maximum grows, the time stays the first line's — the request's.
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T1 + 4000, usage: { input: 4, cacheWrite: 5000, cacheWrite1h: 5000, cacheRead: 20_000, output: 900 }, final: true }), CTX)
  assert.deepEqual(lastRequestOf(agg), { at: T1, ttl: '1h', context: 4 + 5000 + 20_000 + 900, model: 'claude-opus-4-6', stop: 'end_turn', replyPending: false })
  // A read-only request after it: the newest, its own time, and the class of the write before it.
  const T2 = T1 + 60_000
  agg.addClaudeLine(claudeLine({ id: 'm2', ts: T2, model: 'claude-sonnet-4-6', usage: { input: 3, cacheRead: 25_900, output: 40 }, final: true, stopReason: 'tool_use' }), CTX)
  assert.deepEqual(lastRequestOf(agg), { at: T2, ttl: '1h', context: 3 + 25_900 + 40, model: 'claude-sonnet-4-6', stop: 'tool_use', replyPending: false })
  // A 5-minute write only: that class.
  agg.addClaudeLine(claudeLine({ id: 'm3', ts: T2 + 60_000, usage: { input: 2, cacheWrite: 300, cacheRead: 25_900, output: 5 }, final: true }), CTX)
  assert.equal(lastRequestOf(agg)?.ttl, '5m')
  assert.equal(lastRequestOf(agg)?.at, T2 + 60_000)
  const kept = lastRequestOf(agg)
  // A request that touched no cache is no newer request of the cache.
  agg.addClaudeLine(claudeLine({ id: 'm4', ts: T2 + 120_000, usage: { input: 50, output: 5 }, final: true }), CTX)
  assert.deepEqual(lastRequestOf(agg), kept)
  // A late line of an older message changes nothing — not its size, not its time.
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T2 + 130_000, usage: { input: 4, cacheWrite: 5000, cacheWrite1h: 5000, cacheRead: 20_000, output: 5000 } }), CTX)
  assert.deepEqual(lastRequestOf(agg), kept)
  // Nor does an error line or a placeholder reply, whatever usage they carry.
  agg.addClaudeLine(claudeLine({ id: 'e1', ts: T2 + 140_000, error: true, usage: { cacheWrite1h: 9000, cacheWrite: 9000, cacheRead: 1 } }), CTX)
  agg.addClaudeLine(claudeLine({ id: 's1', ts: T2 + 150_000, synthetic: true, usage: { cacheRead: 9 } }), CTX)
  assert.deepEqual(lastRequestOf(agg), kept)
  // A write of both kinds is the 1-hour class.
  agg.addClaudeLine(claudeLine({ id: 'm5', ts: T2 + 200_000, usage: { cacheWrite: 800, cacheWrite1h: 100, cacheRead: 26_000, output: 1 } }), CTX)
  assert.equal(lastRequestOf(agg)?.ttl, '1h')
})

test('lastRequest: a message whose cache tokens show on a later line becomes the request then, with its first line\'s time; none before a write has a class', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'r1', ts: T0, usage: { input: 5 } }), CTX)
  assert.equal(lastRequestOf(agg), null, 'no cache tokens yet')
  agg.addClaudeLine(claudeLine({ id: 'r1', ts: T0 + 900, usage: { input: 5, cacheRead: 700, output: 3 } }), CTX)
  // Only read: no write before it, so no class — a null TTL, which nothing watches.
  assert.deepEqual(lastRequestOf(agg), { at: T0, ttl: null, context: 708, model: 'claude-opus-4-6', stop: null, replyPending: false })
})

test('lastRequest: an agent\'s transcript gives no record one; the replay builds it as a fresh read does (1.8 §0a.2)', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'a1', ts: T0, agentId: 'a1', usage: { cacheWrite: 4000, cacheWrite1h: 4000, cacheRead: 100 } }), SUB_CTX)
  assert.equal(agg.mainEntries().length, 0)
  assert.equal(agg.agents().length, 1)
  assert.equal('lastRequest' in agg.agents()[0], false, 'an agent record keeps none')
  assert.equal(JSON.stringify(agg.toSnapshot().pending).includes('firstAt'), false, 'an agent\'s message keeps no first time')

  const lines = [
    claudeLine({ id: 'm1', ts: T0, usage: { input: 1, cacheWrite: 2000, cacheWrite1h: 2000, output: 1 } }),
    claudeLine({ id: 'm1', ts: T0 + 500, usage: { input: 1, cacheWrite: 2000, cacheWrite1h: 2000, output: 80 }, final: true }),
    claudeLine({ id: 'm2', ts: T0 + 60_000, usage: { input: 1, cacheRead: 2081, output: 9 }, final: true, stopReason: 'max_tokens' }),
  ]
  const live = new Aggregator()
  for (const l of lines) live.addClaudeLine(l, CTX)
  const replayed = new Aggregator()
  replayed.beginAgentReplay([CLAUDE_MAIN])
  for (const l of lines) replayed.addClaudeLine(l, { ...CTX, agentsOnly: true })
  replayed.endAgentReplay()
  assert.deepEqual(lastRequestOf(replayed), lastRequestOf(live))
  assert.deepEqual(lastRequestOf(live), { at: T0 + 60_000, ttl: '1h', context: 1 + 2081 + 9, model: 'claude-opus-4-6', stop: 'max_tokens', replyPending: false })
  assert.equal(replayed.all().length, 0, 'the replay counts nothing')
})

test('lastRequest.stop: the six documented stop reasons are kept, any other value is none (1.8 §0a.5)', () => {
  // Counted on synthetic lines only: one reply per value, each the newest when it is read.
  const values: unknown[] = ['end_turn', 'tool_use', 'max_tokens', 'stop_sequence', 'pause_turn', 'refusal', 'synthetic', 'END_TURN', 42, '']
  const kept = new Map<string, number>()
  const agg = new Aggregator()
  values.forEach((v, i) => {
    const raw = JSON.parse(claudeLine({ id: `st${i}`, ts: T0 + i * 1000, usage: { cacheRead: 100 + i }, final: true })) as { message: Record<string, unknown> }
    raw.message.stop_reason = v
    agg.addClaudeLine(JSON.stringify(raw), CTX)
    const stop = String(lastRequestOf(agg)?.stop)
    kept.set(stop, (kept.get(stop) ?? 0) + 1)
  })
  assert.deepEqual(Object.fromEntries(kept), {
    end_turn: 1, tool_use: 1, max_tokens: 1, stop_sequence: 1, pause_turn: 1, refusal: 1, null: 4,
  })
  // A later line that states none keeps the one an earlier line of the reply stated; one that states
  // another replaces it.
  agg.addClaudeLine(claudeLine({ id: 'sx', ts: T0 + 20_000, usage: { cacheRead: 5 }, final: true, stopReason: 'tool_use' }), CTX)
  agg.addClaudeLine(claudeLine({ id: 'sx', ts: T0 + 20_100, usage: { cacheRead: 5 } }), CTX)
  assert.equal(lastRequestOf(agg)?.stop, 'tool_use')
  agg.addClaudeLine(claudeLine({ id: 'sx', ts: T0 + 20_200, usage: { cacheRead: 5 }, final: true, stopReason: 'end_turn' }), CTX)
  assert.equal(lastRequestOf(agg)?.stop, 'end_turn')
})

/** Bookkeeping lines as Claude Code writes them after a reply (probe P-6: key names only) — synthetic values. */
function bookkeepingLines(ts: number): string[] {
  const at = iso(ts)
  return [
    JSON.stringify({ type: 'attachment', attachment: { type: 'hook_success', content: 'synthetic "type":"user" hook output' }, timestamp: at, sessionId: 'sess-0001' }),
    JSON.stringify({ type: 'system', subtype: 'turn_duration', durationMs: 1234, timestamp: at, sessionId: 'sess-0001' }),
    JSON.stringify({ type: 'file-history-snapshot', messageId: 'uuid-x', snapshot: { trackedFileBackups: {}, timestamp: at } }),
    JSON.stringify({ type: 'last-prompt', lastPrompt: 'synthetic prompt text', sessionId: 'sess-0001' }),
    JSON.stringify({ type: 'ai-title', aiTitle: 'synthetic title', sessionId: 'sess-0001' }),
    JSON.stringify({ type: 'mode', mode: 'normal', sessionId: 'sess-0001' }),
    JSON.stringify({ type: 'permission-mode', permissionMode: 'default', sessionId: 'sess-0001' }),
  ]
}

test('lastRequest.replyPending: the probe P-6 shape — an end_turn reply, then a prompt and nothing after it — is pending; a tool result newest too; a reply newest is not (1.8 §0a.5)', () => {
  const agg = new Aggregator()
  const feed = (lines: string[]): void => { for (const l of lines) agg.addClaudeLine(l, CTX) }
  feed([
    promptLine({ ts: T0 }),
    claudeLine({ id: 'm1', ts: T0 + 3000, usage: { input: 3, cacheWrite: 6000, cacheWrite1h: 6000, output: 50 }, final: true }),
  ])
  assert.equal(lastRequestOf(agg)?.replyPending, false, 'an end_turn reply is the newest message line')
  // What follows an end_turn reply is bookkeeping: none of it is a message line.
  feed(bookkeepingLines(T0 + 3500))
  assert.equal(lastRequestOf(agg)?.replyPending, false, 'a bookkeeping line counted as a message line')
  assert.equal(lastRequestOf(agg)?.stop, 'end_turn')
  // P-6: the user asks; the reply that calls AskUserQuestion is written only when the tool completes,
  // so while the question stands the newest message line is the prompt.
  feed([promptLine({ ts: T0 + 5 * 60_000, text: 'synthetic prompt "type":"assistant" quoted' })])
  assert.equal(lastRequestOf(agg)?.replyPending, true, 'the P-6 shape: the prompt is the newest message line')
  assert.equal(lastRequestOf(agg)?.stop, 'end_turn', 'the reply before it still says end_turn — which is why the flag is needed')
  feed(bookkeepingLines(T0 + 5 * 60_000 + 10))
  assert.equal(lastRequestOf(agg)?.replyPending, true, 'bookkeeping after the prompt changes nothing')
  // The reply comes, calling a tool: not pending; its tool result: pending again; the answer: not.
  feed([claudeLine({ id: 'm2', ts: T0 + 9 * 60_000, usage: { input: 2, cacheRead: 6050, output: 20 }, final: true, stopReason: 'tool_use', tools: [{ name: 'Bash', id: 'toolu_p6' }] })])
  assert.deepEqual([lastRequestOf(agg)?.replyPending, lastRequestOf(agg)?.stop], [false, 'tool_use'])
  feed([toolResultLine({ ts: T0 + 9 * 60_000 + 1, results: [{ toolUseId: 'toolu_p6', text: 'synthetic output "type":"assistant"' }] })])
  assert.equal(lastRequestOf(agg)?.replyPending, true, 'a tool result is the newest message line')
  feed([claudeLine({ id: 'm3', ts: T0 + 9 * 60_000 + 3000, usage: { input: 2, cacheRead: 6100, output: 30 }, final: true })])
  assert.deepEqual([lastRequestOf(agg)?.replyPending, lastRequestOf(agg)?.stop], [false, 'end_turn'])
  // A reply of any kind is a message line: an error line and a placeholder end what the user started,
  // and neither is a counted request.
  feed([promptLine({ ts: T0 + 20 * 60_000 })])
  feed([claudeLine({ id: 'e1', ts: T0 + 20 * 60_000 + 500, error: true })])
  assert.equal(lastRequestOf(agg)?.replyPending, false)
  assert.equal(lastRequestOf(agg)?.at, T0 + 9 * 60_000 + 3000, 'the error line is no request')
  // A compaction's summary line is a user line too — recognised on the raw line, never parsed.
  feed([compactSummaryLine({ ts: T0 + 30 * 60_000, summary: 'synthetic summary "type":"assistant"' })])
  assert.equal(lastRequestOf(agg)?.replyPending, true)
})

test('lastRequest.replyPending: in the order the file holds the lines; a session without a cache request has no flag; an agent\'s lines never set it (1.8 §0a.5)', () => {
  const agg = new Aggregator()
  // A prompt before the session's first counted reply: no record yet, nothing to set.
  agg.addClaudeLine(promptLine({ ts: T0 }), CTX)
  assert.equal(agg.mainEntries().length, 0)
  // A reply without cache tokens makes the record but no request of the cache: no flag either.
  agg.addClaudeLine(claudeLine({ id: 'n1', ts: T0 + 1000, usage: { input: 9 }, final: true }), CTX)
  agg.addClaudeLine(promptLine({ ts: T0 + 2000 }), CTX)
  assert.equal(lastRequestOf(agg), null)
  // The first cache request clears it by being the newest line.
  agg.addClaudeLine(claudeLine({ id: 'n2', ts: T0 + 3000, usage: { cacheRead: 9 }, final: true }), CTX)
  assert.equal(lastRequestOf(agg)?.replyPending, false)
  // An agent's prompt and tool results belong to the agent's transcript: the session's flag stays.
  agg.addClaudeLine(promptLine({ ts: T0 + 4000, agentId: 'a1' }), SUB_CTX)
  agg.addClaudeLine(toolResultLine({ ts: T0 + 4001, agentId: 'a1', results: [{ toolUseId: 'toolu_a1' }] }), SUB_CTX)
  assert.equal(lastRequestOf(agg)?.replyPending, false)
  // Another session's prompt is that session's.
  agg.addClaudeLine(promptLine({ ts: T0 + 5000 }), MAIN_B_CTX)
  assert.equal(lastRequestOf(agg)?.replyPending, false)
  // A line that says it changed something only when the flag moved — 1.9 P17 (§0a.1, pinned and
  // changed): or the time of the newest user line; a user line of that time again, or an older one, moves
  // neither.
  assert.equal(agg.addClaudeLine(promptLine({ ts: T0 + 6000, permissionMode: null }), CTX), true)
  assert.equal(agg.addClaudeLine(promptLine({ ts: T0 + 7000, permissionMode: null }), CTX), true)
  assert.equal(agg.addClaudeLine(promptLine({ ts: T0 + 7000, permissionMode: null }), CTX), false)
  assert.equal(agg.addClaudeLine(promptLine({ ts: T0 + 6500, permissionMode: null }), CTX), false)
  assert.equal(mainRecOf(agg, CLAUDE_MAIN).lastUserAt, T0 + 7000)
})

test('lastRequest survives a snapshot round trip and restores by shape; a 1.7 snapshot restores none, and its open message grows none (1.8 §0a.2)', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'm1', ts: T0, usage: { input: 4, cacheWrite: 5000, cacheWrite1h: 5000, output: 10 } }), CTX)
  agg.addClaudeLine(promptLine({ ts: T0 + 60_000 }), CTX)
  const want = lastRequestOf(agg)
  assert.deepEqual(want, { at: T0, ttl: '1h', context: 5014, model: 'claude-opus-4-6', stop: null, replyPending: true })
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  assert.equal(snap.pending.m1.firstAt, T0, 'the open message keeps its first line\'s time')
  const back = Aggregator.fromSnapshot(snap)
  assert.deepEqual(lastRequestOf(back), want, 'restoreMain keeps every field, the flag included')
  // The restored open message grows the restored request.
  back.addClaudeLine(claudeLine({ id: 'm1', ts: T0 + 70_000, usage: { input: 4, cacheWrite: 5000, cacheWrite1h: 5000, output: 400 }, final: true }), CTX)
  assert.deepEqual(lastRequestOf(back), { ...want!, context: 5404, stop: 'end_turn', replyPending: false })

  // A snapshot is a file anyone can edit: every value is checked as at ingest.
  const edited = (over: Record<string, unknown> | null, direct = false): MainRec['lastRequest'] => {
    // `direct` keeps what JSON cannot carry (NaN, Infinity) — a copy all the same: the snapshot holds the live records.
    const s = direct ? structuredClone(agg.toSnapshot()) : JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
    const m = (s.mains as unknown as Record<string, Record<string, unknown>>)[CLAUDE_MAIN]
    m.lastRequest = over === null ? null : { ...(m.lastRequest as Record<string, unknown>), ...over }
    return lastRequestOf(Aggregator.fromSnapshot(s))
  }
  assert.equal(edited({ ttl: 'x' }), null, 'a TTL class outside the list')
  assert.equal(edited({ ttl: undefined }), null, 'no TTL key')
  assert.equal(edited({ context: Number.NaN }, true), null, 'a size that is no number')
  assert.equal(edited({ context: -1 }), null, 'a negative size')
  assert.equal(edited({ context: '5014' }), null, 'a size as a string')
  assert.equal(edited({ at: 0 }), null, 'no time')
  assert.equal(edited({ at: Number.POSITIVE_INFINITY }, true), null, 'an endless time')
  assert.equal(edited({ replyPending: 'yes' }), null, 'a flag that is no boolean')
  assert.equal(edited({ replyPending: undefined }), null, 'no flag')
  assert.equal(edited({ model: 'x'.repeat(300) })?.model, null, 'a 300-character model is no model')
  assert.equal(edited({ model: 'claude opus' })?.model, null, 'a model with a space')
  assert.equal(edited({ stop: 'synthetic' })?.stop, null, 'a stop reason outside the list')
  assert.equal(edited({ stop: 'refusal' })?.stop, 'refusal')
  assert.equal(edited(null), null)
  assert.equal(edited({ ttl: '5m' })?.ttl, '5m')

  // What a 1.7 build leaves: no request on the record, no first time on the open message.
  const old = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  delete (old.mains as unknown as Record<string, Record<string, unknown>>)[CLAUDE_MAIN].lastRequest
  for (const p of Object.values(old.pending)) delete p.firstAt
  old.agentsRevision = 8
  const v17 = Aggregator.fromSnapshot(old)
  assert.equal(lastRequestOf(v17), null)
  assert.equal(v17.agentsRevision, 8)
  // Its open message's later line grows no request: its first line's time is not known.
  v17.addClaudeLine(claudeLine({ id: 'm1', ts: T0 + 70_000, usage: { input: 4, cacheWrite: 5000, cacheWrite1h: 5000, output: 400 } }), CTX)
  assert.equal(lastRequestOf(v17), null)
  // A new message does.
  v17.addClaudeLine(claudeLine({ id: 'm9', ts: T0 + 80_000, usage: { cacheRead: 5400, output: 3 } }), CTX)
  assert.equal(lastRequestOf(v17)?.at, T0 + 80_000)
  assert.equal(lastRequestOf(v17)?.ttl, null, 'the class of the write before it is not known either')
})

test('lastRequest keeps no content: synthetic text under content and a 300-character model reach no snapshot (1.8 §0a.2 leak test)', () => {
  const secret = 'LASTREQUEST-CONTENT-5e1d'
  const agg = new Aggregator()
  agg.addClaudeLine(promptLine({ ts: T0, text: `${secret}-prompt` }), CTX)
  agg.addClaudeLine(claudeLine({
    id: 'm1', ts: T0 + 1000, model: `claude-${'x'.repeat(293)}`, usage: { input: 3, cacheWrite: 900, cacheWrite1h: 900, output: 4 },
    content: [{ type: 'text', text: `${secret}-reply` }, { type: 'tool_use', id: 'toolu_leak', name: 'Bash', input: { command: `${secret}-input` } }],
    final: true, stopReason: 'tool_use',
  }), CTX)
  agg.addClaudeLine(toolResultLine({ ts: T0 + 2000, results: [{ toolUseId: 'toolu_leak', text: `${secret}-result` }] }), CTX)
  const rec = lastRequestOf(agg)
  assert.deepEqual(rec, { at: T0 + 1000, ttl: '1h', context: 907, model: null, stop: 'tool_use', replyPending: true })
  const snap = agg.toSnapshot()
  const saved = JSON.stringify(snap)
  assert.equal(saved.includes(secret), false, 'the snapshot holds a prompt, a reply, a tool input or a tool result')
  // The main session's record keeps no model that does not fit (the buckets name the line's model, as always).
  assert.equal(JSON.stringify(snap.mains).includes('x'.repeat(65)), false, 'the record holds the overlong model')
})

// ---------------------------------------------------------------------------
// 1.9 §0a.1 (P17): the time of a main transcript's newest user line, for the keep-warm G13 bound
// ---------------------------------------------------------------------------

/** §0a.1's leak fixture: its top-level time, and what else the line carries. */
const USER_AT = '2026-09-25T10:00:00.000Z'
const USER_SECRET = 'synthetic-secret-123'
const PROMPT_SECRET = 'synthetic-prompt-5c2e'
/**
 * A user line whose prompt spells out an escaped `"timestamp":"2099-…"`, whose nested `toolUseResult` has a
 * `timestamp` of its own that is older and comes first, and whose top-level `timestamp` comes last.
 */
function leakyUserLine(at = USER_AT): string {
  return JSON.stringify({
    parentUuid: 'uuid-parent-0000', isSidechain: false, promptId: 'prompt-0003', type: 'user',
    message: { role: 'user', content: `${PROMPT_SECRET} "timestamp":"2099-01-01T00:00:00Z" please` },
    toolUseResult: { timestamp: '2026-09-20T00:00:00Z', stdout: USER_SECRET },
    uuid: 'uuid-user-leak', timestamp: at, userType: 'external', cwd: '/home/tester/proj-alpha', sessionId: 'sess-0001',
  })
}

test('userLineTimeOf: the latest unescaped timestamp key of a line — never one spelled out in a string, never an offset form (1.9 §0a.1, §3 D test 7)', (t) => {
  // The §0a.1 fixture: the nested 09-20 key comes first, the escaped 2099 one never counts.
  const raw = leakyUserLine()
  assert.ok(raw.indexOf('"timestamp":"2026-09-20') < raw.indexOf(`"timestamp":"${USER_AT}"`), 'the nested key comes first')
  assert.ok(raw.includes('\\"timestamp\\":\\"2099-01-01T00:00:00Z\\"'), 'the prompt holds the key escaped')
  // Mutation check (§0a.1): taking the first match instead of the latest gives 09-20.
  assert.equal(userLineTimeOf(raw), Date.parse(USER_AT))
  // No match, a key in a string, an offset form, a time that is none.
  for (const none of ['', '{"type":"user"}', '{"type":"user","message":{"content":"\\"timestamp\\":\\"2026-09-25T10:00:00Z\\""}}',
    '{"type":"user","timestamp":"2026-09-25T12:00:00+02:00"}', '{"type":"user","timestamp":"2026-09-25 10:00:00Z"}',
    '{"type":"user","timestamp":1790330400000}', '{"type":"user","timestamp":"2026-13-01T00:00:00Z"}',
    '{"type":"user","timestamp":"1970-01-01T00:00:00Z"}', '{"type":"user","timestamp":"2026-09-25T10:00:00.1234567890Z"}']) {
    assert.equal(userLineTimeOf(none), null, none)
  }
  assert.equal(userLineTimeOf(42 as unknown as string), null)
  // Two nested keys, one newer than the line's own: the newer — the safe direction.
  const nested = JSON.stringify({ type: 'user', toolUseResult: { a: { timestamp: '2026-09-25T09:00:00Z' }, b: { timestamp: '2026-09-25T11:30:00.5Z' } }, timestamp: '2026-09-25T10:00:00Z' })
  assert.equal(userLineTimeOf(nested), Date.parse('2026-09-25T11:30:00.500Z'))
  // Fractions of one to nine digits; a whole second.
  assert.equal(userLineTimeOf('"timestamp":"2026-09-25T10:00:00Z"'), Date.parse('2026-09-25T10:00:00Z'))
  assert.equal(userLineTimeOf('"timestamp":"2026-09-25T10:00:00.123456789Z"'), Date.parse('2026-09-25T10:00:00.123Z'))
  // The exported pattern is anyone's to use: a `lastIndex` left on it changes nothing here.
  USER_LINE_TIME_RE.lastIndex = raw.length
  try {
    assert.equal(userLineTimeOf(raw), Date.parse(USER_AT))
  } finally {
    USER_LINE_TIME_RE.lastIndex = 0
  }
  // A 5 MB tool result (reported, not asserted: the spec's "under 50 ms on this machine").
  const big = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'x'.repeat(5 * 1024 * 1024) }] },
    toolUseResult: { stdout: 'y "timestamp" z '.repeat(1000) }, timestamp: USER_AT })
  const started = process.hrtime.bigint()
  assert.equal(userLineTimeOf(big), Date.parse(USER_AT))
  const ms = Number(process.hrtime.bigint() - started) / 1e6
  t.diagnostic(`userLineTimeOf over a ${(big.length / 1024 / 1024).toFixed(1)} MB line: ${ms.toFixed(2)} ms`)
})

test('lastUserAt on the record: a prompt before the first reply sets nothing, one after it does, an older one never lowers it; an agent\'s lines touch no main record (1.9 §0a.1, §3 D test 8)', () => {
  const agg = new Aggregator()
  // No record before the transcript's first counted reply: nothing to set.
  assert.equal(agg.addClaudeLine(promptLine({ ts: T0 }), CTX), false)
  assert.equal(agg.mainEntries().length, 0)
  agg.addClaudeLine(claudeLine({ id: 'u1', ts: T0 + 1000, usage: { input: 9 }, final: true }), CTX)
  assert.equal(mainRecOf(agg, CLAUDE_MAIN).lastUserAt, null, 'the prompt before the record is not remembered')
  // After it: set — on a record without a request of the cache too (no `lastRequest`, no flag).
  assert.equal(agg.addClaudeLine(promptLine({ ts: T0 + 2000 }), CTX), true)
  assert.deepEqual([mainRecOf(agg, CLAUDE_MAIN).lastUserAt, mainRecOf(agg, CLAUDE_MAIN).lastRequest], [T0 + 2000, null])
  // A tool result (never parsed), a parsed agent result and a compaction's summary are user lines too.
  agg.addClaudeLine(toolResultLine({ ts: T0 + 3000, results: [{ toolUseId: 'toolu_u1' }] }), CTX)
  assert.equal(mainRecOf(agg, CLAUDE_MAIN).lastUserAt, T0 + 3000)
  agg.addClaudeLine(agentToolUseLine({ id: 'u2', ts: T0 + 3500, toolUseId: 'toolu_ag' }), CTX)
  agg.addClaudeLine(agentResultLine({ ts: T0 + 4000, toolUseId: 'toolu_ag', agentId: 'a1' }), CTX)
  assert.equal(mainRecOf(agg, CLAUDE_MAIN).lastUserAt, T0 + 4000)
  agg.addClaudeLine(compactSummaryLine({ ts: T0 + 5000 }), CTX)
  assert.equal(mainRecOf(agg, CLAUDE_MAIN).lastUserAt, T0 + 5000)
  // An older user line after a newer one does not lower it; an assistant line does not touch it.
  assert.equal(agg.addClaudeLine(promptLine({ ts: T0 + 4500, permissionMode: null }), CTX), false)
  agg.addClaudeLine(claudeLine({ id: 'u3', ts: T0 + 9000, usage: { input: 9, cacheRead: 50 }, final: true }), CTX)
  assert.equal(mainRecOf(agg, CLAUDE_MAIN).lastUserAt, T0 + 5000)
  // An agent's prompt and tool results are the agent's transcript's: no main record moves, the agent's
  // record keeps no such field.
  agg.addClaudeLine(claudeLine({ id: 'ag1', ts: T0 + 6000, agentId: 'a1', usage: { input: 3 } }), SUB_CTX)
  agg.addClaudeLine(promptLine({ ts: T0 + 60_000, agentId: 'a1' }), SUB_CTX)
  agg.addClaudeLine(toolResultLine({ ts: T0 + 61_000, agentId: 'a1', results: [{ toolUseId: 'toolu_a1' }] }), SUB_CTX)
  assert.equal(mainRecOf(agg, CLAUDE_MAIN).lastUserAt, T0 + 5000)
  assert.equal('lastUserAt' in agg.agents()[0], false)
  // Another session's user line is that session's.
  agg.addClaudeLine(claudeLine({ id: 'b1', ts: T0, usage: { input: 1 } }), MAIN_B_CTX)
  agg.addClaudeLine(promptLine({ ts: T0 + 70_000 }), MAIN_B_CTX)
  assert.deepEqual([mainRecOf(agg, CLAUDE_MAIN).lastUserAt, mainRecOf(agg, MAIN_B).lastUserAt], [T0 + 5000, T0 + 70_000])
  // A user line without a time of the form keeps what the record has.
  const timeless = JSON.parse(promptLine({ ts: T0 + 80_000 })) as Record<string, unknown>
  timeless.timestamp = '2026-03-10T10:15:00+01:00'
  assert.equal(agg.addClaudeLine(JSON.stringify(timeless), MAIN_B_CTX), false)
  assert.equal(mainRecOf(agg, MAIN_B).lastUserAt, T0 + 70_000)
})

test('lastUserAt: the replay gives what a fresh read gives; a round trip keeps it; a snapshot restores it by shape, a 1.8 one as none (1.9 §0a.1, §3 D test 9)', () => {
  const lines = [
    promptLine({ ts: T0 - 1000 }),
    claudeLine({ id: 'r1', ts: T0, usage: { input: 3, cacheWrite: 900, cacheWrite1h: 900, output: 4 }, final: true }),
    promptLine({ ts: T0 + 60_000 }),
    claudeLine({ id: 'r2', ts: T0 + 65_000, usage: { input: 3, cacheRead: 900, output: 4 }, final: true, stopReason: 'tool_use', tools: [{ name: 'Bash', id: 'toolu_r2' }] }),
    toolResultLine({ ts: T0 + 70_000, results: [{ toolUseId: 'toolu_r2' }] }),
  ]
  const live = new Aggregator()
  for (const l of lines) live.addClaudeLine(l, CTX)
  assert.equal(mainRecOf(live, CLAUDE_MAIN).lastUserAt, T0 + 70_000)
  const replayed = new Aggregator()
  for (const l of lines.slice(0, 2)) replayed.addClaudeLine(l, CTX)
  replayed.beginAgentReplay([CLAUDE_MAIN])
  for (const l of lines) replayed.addClaudeLine(l, { ...CTX, agentsOnly: true })
  replayed.endAgentReplay()
  assert.deepEqual(mainRecOf(replayed, CLAUDE_MAIN), mainRecOf(live, CLAUDE_MAIN), 'the replayed record')

  const snap = JSON.parse(JSON.stringify(live.toSnapshot())) as Snapshot
  assert.equal(snap.version, STATE_VERSION)
  // 1.14 P4 (pinned and changed: 8 → 9 — the project key on a bucket moved it, §3 A2; lastUserAt stays additive).
  assert.equal(STATE_VERSION, 9, 'the field is additive: the schema version stays what the project key made it')
  assert.equal(mainRecOf(Aggregator.fromSnapshot(snap), CLAUDE_MAIN).lastUserAt, T0 + 70_000)
  const edited = (v: unknown, direct = false): number | null => {
    const s = direct ? structuredClone(live.toSnapshot()) : JSON.parse(JSON.stringify(live.toSnapshot())) as Snapshot
    const m = (s.mains as unknown as Record<string, Record<string, unknown>>)[CLAUDE_MAIN]
    if (v === undefined) delete m.lastUserAt
    else m.lastUserAt = v
    return mainRecOf(Aggregator.fromSnapshot(s), CLAUDE_MAIN).lastUserAt
  }
  for (const bad of ['x', -1, 0, null, true, '1790330400000', { at: T0 }]) assert.equal(edited(bad), null, JSON.stringify(bad))
  for (const bad of [Number.NaN, Infinity, -Infinity]) assert.equal(edited(bad, true), null, String(bad))
  assert.equal(edited(T0 + 1), T0 + 1)
  // What a 1.8 build leaves: no field, revision 9 — the host is asked to replay.
  const v18 = JSON.parse(JSON.stringify(live.toSnapshot())) as Snapshot
  delete (v18.mains as unknown as Record<string, Record<string, unknown>>)[CLAUDE_MAIN].lastUserAt
  v18.agentsRevision = 9
  const back = Aggregator.fromSnapshot(v18)
  assert.equal(mainRecOf(back, CLAUDE_MAIN).lastUserAt, null)
  assert.equal(AGENT_TABLES_REVISION, 10)
  assert.notEqual(back.agentsRevision, AGENT_TABLES_REVISION, 'the host replays')
  // The next user line sets it again.
  back.addClaudeLine(promptLine({ ts: T0 + 90_000 }), CTX)
  assert.equal(mainRecOf(back, CLAUDE_MAIN).lastUserAt, T0 + 90_000)
})

test('the time of a user line keeps nothing else of it: no prompt, no tool output, no escaped 2099 in the snapshot or the view model (1.9 §0a.1 leak test)', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'lk1', ts: Date.parse(USER_AT) - HOUR_MS, usage: { input: 3, cacheWrite: 900, cacheWrite1h: 900, output: 4 }, final: true }), CTX)
  const parsedBefore = JSON.parse
  const seen: string[] = []
  JSON.parse = function (text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown): unknown {
    seen.push(String(text))
    return parsedBefore.call(JSON, text, reviver)
  } as typeof JSON.parse
  try {
    assert.equal(agg.addClaudeLine(leakyUserLine(), CTX), true)
  } finally {
    JSON.parse = parsedBefore
  }
  assert.deepEqual(seen, [], 'the user line was parsed')
  // Mutation check (§0a.1): the first match instead of the latest gives the nested 09-20 time here.
  assert.equal(mainRecOf(agg, CLAUDE_MAIN).lastUserAt, Date.parse(USER_AT))
  assert.equal(mainRecOf(agg, CLAUDE_MAIN).lastRequest?.replyPending, true)
  const vm = buildViewModel({ ...makeInput({ agg }), now: Date.parse(USER_AT) + 60_000 })
  const outputs: Array<[string, string]> = [['snapshot', JSON.stringify(agg.toSnapshot())], ['view model', JSON.stringify(vm)]]
  for (const [what, text] of outputs) {
    for (const never of [USER_SECRET, PROMPT_SECRET, '2099-01-01', String(Date.UTC(2099, 0, 1)), '2026-09-20T00:00:00', String(Date.UTC(2026, 8, 20)),
      'uuid-user-leak', 'prompt-0003']) {
      assert.equal(text.includes(never), false, `the ${what} holds ${never}`)
    }
  }
})

// ---------------------------------------------------------------------------
// 1.14 P4 (§3 A2, §3 A7, §0a.6): the per-project store, STATE_VERSION 9 and its migration, the fold back to none.
// ---------------------------------------------------------------------------

const P_SALT = 'salt-1'
const pctx = (slug: string, over: Partial<IngestContext> = {}): IngestContext =>
  ctxFor({ attribution: 'project', projectSalt: P_SALT, file: `/virtual/claude/projects/${slug}/sess.jsonl`, ...over })
const noneCtx = (slug: string): IngestContext => ctxFor({ file: `/virtual/claude/projects/${slug}/sess.jsonl` })
const COUNTER_KEYS = ['input', 'cacheWrite', 'cacheWrite1h', 'cacheRead', 'output', 'reasoning', 'requests', 'outputFinal', 'webSearch', 'webFetch'] as const
const sums = (bs: Bucket[]): Record<string, number> =>
  Object.fromEntries(COUNTER_KEYS.map((k) => [k, bs.reduce((n, b) => n + b[k], 0)]))
/** The buckets without their project, folded by the 1.13 key — what the same lines give under none. */
const withoutProjects = (bs: Bucket[]): Map<string, Record<string, number>> => {
  const out = new Map<string, Record<string, number>>()
  for (const b of bs) {
    const k = bucketKey({ ...b, project: undefined })
    const have = out.get(k) ?? Object.fromEntries(COUNTER_KEYS.map((c) => [c, 0]))
    for (const c of COUNTER_KEYS) have[c] += b[c]
    out.set(k, have)
  }
  return out
}

/** The 1.13 bucket's fields, in order — a none bucket of 1.14 has exactly these (§3 A2 rule 5). */
const BUCKET_FIELDS_1_13 = ['source', 'model', 'isSub', 'tier', 'res', 'hour', 'day', 'input', 'cacheWrite', 'cacheWrite1h', 'cacheRead',
  'output', 'reasoning', 'requests', 'outputFinal', 'webSearch', 'webFetch']

function twoProjectLines(agg: Aggregator, ctxOf: (slug: string) => IngestContext): void {
  // Two projects active in one hour, each with its own model mix, and one of them in another hour too.
  agg.addClaudeLine(claudeLine({ id: 'a1', ts: T0, usage: { input: 10, output: 3 }, final: true }), ctxOf('-home-u-a'))
  agg.addClaudeLine(claudeLine({ id: 'b1', ts: T0 + 60_000, usage: { input: 20, output: 5 }, final: true }), ctxOf('-home-u-b'))
  agg.addClaudeLine(claudeLine({ id: 'b2', ts: T0 + 120_000, model: 'claude-sonnet-4-6', usage: { input: 4, output: 1 }, final: true }), ctxOf('-home-u-b'))
  agg.addClaudeLine(claudeLine({ id: 'a2', ts: T0 + 2 * HOUR_MS, usage: { input: 7, output: 2 }, final: true }), ctxOf('-home-u-a'))
}

test('1.14 §3 A2 rules 1, 5: two projects in one hour are two buckets whose sum is the none bucket; a none bucket is 1.13\'s', () => {
  const none = new Aggregator()
  twoProjectLines(none, noneCtx)
  const on = new Aggregator()
  twoProjectLines(on, (slug) => pctx(slug))
  const a = projectKeyOf(P_SALT, '-home-u-a')
  const b = projectKeyOf(P_SALT, '-home-u-b')
  const hour = hourIndex(T0)
  const opusHour = on.all().filter((x) => x.hour === hour && x.model === 'claude-opus-4-6')
  assert.deepEqual(opusHour.map((x) => x.project).sort(), [a, b].sort())
  assert.equal(on.all().length, none.all().length + 1)
  assert.deepEqual(withoutProjects(on.all()), withoutProjects(none.all()))
  assert.deepEqual(sums(on.all()), sums(none.all()))
  // The none bucket: exactly 1.13's fields and key; the none snapshot: no label table.
  for (const x of none.all()) {
    assert.deepEqual(Object.keys(x), BUCKET_FIELDS_1_13)
    assert.equal(bucketKey(x).split('|').length, 6)
  }
  const snap = none.toSnapshot()
  assert.equal('projects' in snap, false)
  assert.equal(JSON.stringify(snap).includes('"project"'), false)
  assert.equal(snap.version, 9)
  assert.equal(bucketKey(opusHour[0]).split('|').length, 7)
})

test('1.14 §3 A2 rule 1: a later line of a message grows the bucket its first line opened — its project and its hour', () => {
  const agg = new Aggregator()
  // The message starts in project a at 09:59 and a line of the same id comes from project b's file at 10:01.
  const start = Date.UTC(2026, 2, 10, 9, 59)
  agg.addClaudeLine(claudeLine({ id: 'm', ts: start, usage: { input: 10, output: 1 } }), pctx('-home-u-a'))
  agg.addClaudeLine(claudeLine({ id: 'm', ts: start + 2 * 60_000, usage: { input: 10, output: 40 }, final: true }), pctx('-home-u-b'))
  const a = projectKeyOf(P_SALT, '-home-u-a')
  assert.equal(agg.all().length, 1)
  assert.deepEqual([agg.all()[0].project, agg.all()[0].hour, agg.all()[0].output], [a, hourIndex(start), 40])
  // And after a round trip the open message still grows it.
  const back = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(agg.toSnapshot())), 'project', true)
  back.addClaudeLine(claudeLine({ id: 'm', ts: start + 3 * 60_000, usage: { input: 10, output: 50 }, final: true }), pctx('-home-u-b'))
  assert.equal(back.all().length, 1)
  assert.equal(back.all()[0].output, 50)
})

/**
 * A version 8 snapshot of 1.13's shape, as the measuring machine's (read 2026-09-29, counted by shape only): 150 hour
 * buckets over 72 active hours, two models, main and sub; under `session` also a session record with 1.13's
 * `projectHash` and `hourUsage`. Synthetic numbers — never the machine's own file.
 */
function v8Snapshot(attribution: 'none' | 'session'): Snapshot {
  const first = hourIndex(Date.UTC(2026, 8, 25, 17))
  const buckets: Bucket[] = []
  // 72 hours: the first 6 with three buckets (opus main, fable sub, opus sub), the other 66 with two — 150.
  const kinds = [['claude-opus-5-5', false], ['claude-fable-5-1', true], ['claude-opus-5-5', true]] as const
  for (let i = 0; i < 72; i++) {
    const hour = first + i
    for (const [model, isSub] of kinds.slice(0, i < 6 ? 3 : 2)) {
      buckets.push({
        source: 'claude', model, isSub, tier: 'standard', res: 'h', hour, day: localDay(hour * HOUR_MS),
        input: 10 + i, cacheWrite: 100, cacheWrite1h: 0, cacheRead: 1000 + i, output: 20, reasoning: 0, requests: 2, outputFinal: 2,
        webSearch: 0, webFetch: 0,
      })
    }
  }
  const sessions: Snapshot['sessions'] = attribution === 'none' ? {} : {
    '/virtual/claude/projects/-home-u-a/s.jsonl': {
      source: 'claude', sessionId: 's', project: 'a', projectHash: '0123456789ab', isSub: false, parent: null,
      firstTs: T0, lastTs: T0, models: ['claude-opus-5-5'], input: 1, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, output: 1,
      reasoning: 0, requests: 1, outputFinal: 1, lastCacheTtl: null, lastCacheWriteTs: null, turnGapsMs: [], hourUsage: { 1: 2 },
    } as unknown as Snapshot['sessions'][string],
  }
  return {
    version: 8, buckets, cursors: { '/virtual/claude/projects/-home-u-a/s.jsonl': { offset: 10, size: 10, ino: 1, dev: 1, project: 'a', sessionId: 's' } },
    pending: {}, sessions, attribution, rollup: { lastRun: 0, hourRetentionDays: 0, retentionDays: 0 }, firstIngest: first * HOUR_MS,
    tools: [], toolsTruncated: [], agents: {}, launches: {}, mains: {}, runs: {}, runLaunches: {}, agentsRevision: 10, codexLast: null,
  }
}

test('1.14 §3 A2 rule 4: a version 8 snapshot under none is read as it stands and saved as 9 — the buckets byte for byte, no re-read', () => {
  const v8 = v8Snapshot('none')
  assert.equal(v8.buckets.length, 150)
  assert.equal(new Set(v8.buckets.map((b) => b.hour)).size, 72)
  const text = JSON.stringify(v8.buckets)
  assert.equal(needsProjectReread(v8, 'none'), false)
  const agg = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(v8)), 'none')
  const saved = agg.toSnapshot()
  assert.equal(saved.version, 9)
  assert.equal(JSON.stringify(saved.buckets), text)
  assert.equal('projects' in saved, false)
})

test('1.14 §3 A2 rule 4: a version 5–8 snapshot under project or session is not read on — the host re-reads, and says why', () => {
  for (const version of [5, 6, 7, 8]) {
    for (const stored of ['none', 'session'] as const) {
      const snap = { ...v8Snapshot(stored), version }
      for (const attribution of ['project', 'session'] as const) {
        assert.equal(needsProjectReread(snap, attribution), true, `v${version} ${stored} → ${attribution}`)
        const agg = Aggregator.fromSnapshot(snap, attribution)
        assert.equal(agg.all().length, 0, `v${version} ${stored} → ${attribution}`)
        assert.equal(agg.sessions().length, 0)
        assert.equal(agg.cursors.size, 0)
      }
    }
  }
  assert.equal(needsProjectReread(undefined, 'session'), false)
  assert.equal(needsProjectReread({ ...v8Snapshot('none'), version: 9 }, 'session'), false)
})

test('1.14 §0a.6: a version 9 snapshot is checked on the way in — a malformed key goes to (no project), a name outside the alphabet goes, 1.13\'s fields go', () => {
  const agg = new Aggregator()
  twoProjectLines(agg, (slug) => pctx(slug, { file: `/virtual/claude/projects/${slug}/sess.jsonl` }))
  const a = projectKeyOf(P_SALT, '-home-u-a')
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  assert.deepEqual(Object.keys(snap.projects ?? {}).sort(), [a, projectKeyOf(P_SALT, '-home-u-b')].sort())
  snap.buckets[0].project = '/home/u/a'
  const rec = Object.values(snap.sessions)[0] as unknown as Record<string, unknown>
  rec.projectHash = 'ffffffffffff'
  rec.hourUsage = { 5: 1 }
  rec.project = 'not a key'
  snap.projects = { [a]: { lastTs: T0, name: 'bad name<b>' }, 'not-a-key': { lastTs: T0, name: 'x' }, [OTHER_PROJECTS]: { lastTs: 1, name: 'n', folded: 3 } }
  // 1.15 P4 (pinned and changed: the table with its names claims basename — the lines above bring none, so the snapshot
  // said hash, and hash read under basename is re-read, §3 A4; the check on the way in is this test's).
  snap.projectNames = 'basename'
  const back = Aggregator.fromSnapshot(snap, 'project', true)
  assert.equal(back.all().some((b) => b.project === ''), true)
  assert.equal(back.all().every((b) => isProjectKey(b.project)), true)
  assert.deepEqual(sums(back.all()), sums(agg.all()))
  const r = back.sessions()[0] as unknown as Record<string, unknown>
  assert.equal(r.project, '')
  assert.equal('projectHash' in r, false)
  assert.equal('hourUsage' in r, false)
  assert.deepEqual(back.projects(), { [a]: { lastTs: T0 }, [OTHER_PROJECTS]: { lastTs: 1, folded: 3 } })
})

test('1.14 §3 A7: basename → hash drops every name at once, a snapshot read under hash keeps none; a none restore folds the split back', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'n', ts: T0, cwd: '/home/u/a', usage: { input: 1 } }), pctx('-home-u-a', { hashProjects: false }))
  const a = projectKeyOf(P_SALT, '-home-u-a')
  assert.equal(agg.projects()[a].name, 'a')
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  // Read under hash (names false, the host's `showProjectNames === 'basename'`): no name.
  assert.deepEqual(Aggregator.fromSnapshot(snap, 'project', false).projects(), { [a]: { lastTs: T0 } })
  assert.equal(Aggregator.fromSnapshot(snap, 'project').projects()[a].name, undefined, 'the default keeps no name')
  assert.equal(Aggregator.fromSnapshot(snap, 'project', true).projects()[a].name, 'a')
  agg.dropProjectNames()
  assert.deepEqual(agg.projects(), { [a]: { lastTs: T0 } })
  assert.equal(JSON.stringify(agg.toSnapshot()).includes('"name"'), false)

  // A version 9 snapshot of project read under none: the split folded back, sums exact, no key left.
  const two = new Aggregator()
  twoProjectLines(two, (slug) => pctx(slug))
  const none = new Aggregator()
  twoProjectLines(none, noneCtx)
  const off = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(two.toSnapshot())), 'none')
  assert.deepEqual(withoutProjects(off.all()), withoutProjects(none.all()))
  assert.equal(off.all().length, none.all().length)
  const offSnap = off.toSnapshot()
  assert.equal('projects' in offSnap, false)
  assert.equal(JSON.stringify(offSnap).includes('"project"'), false)
})

test('1.14 §3 A7 (§7a Q19): attribution switched off folds the per-project buckets back without a re-read — sums exact, keys gone everywhere', () => {
  const agg = new Aggregator()
  agg.cursors.set('/virtual/claude/projects/-home-u-a/sess.jsonl', { offset: 0, size: 0, ino: 1, dev: 1 })
  twoProjectLines(agg, (slug) => pctx(slug))
  // An open message remembers its project; switched off, it forgets it.
  agg.addClaudeLine(claudeLine({ id: 'open', ts: T0 + 3 * HOUR_MS, usage: { input: 1 } }), pctx('-home-u-a'))
  const none = new Aggregator()
  twoProjectLines(none, noneCtx)
  none.addClaudeLine(claudeLine({ id: 'open', ts: T0 + 3 * HOUR_MS, usage: { input: 1 } }), noneCtx('-home-u-a'))
  agg.clearSessions()
  assert.equal(agg.attribution, 'none')
  assert.equal(agg.all().length, none.all().length)
  assert.deepEqual(withoutProjects(agg.all()), withoutProjects(none.all()))
  for (const b of agg.all()) assert.deepEqual(Object.keys(b), BUCKET_FIELDS_1_13)
  assert.deepEqual(agg.projects(), {})
  assert.equal(agg.sessions().length, 0)
  const snap = agg.toSnapshot()
  assert.equal(JSON.stringify(snap).includes('"project"'), false)
  assert.equal('projects' in snap, false)
  // The open message's later line grows the folded bucket, under none.
  agg.addClaudeLine(claudeLine({ id: 'open', ts: T0 + 3 * HOUR_MS + 1, usage: { input: 1, output: 9 }, final: true }), noneCtx('-home-u-a'))
  none.addClaudeLine(claudeLine({ id: 'open', ts: T0 + 3 * HOUR_MS + 1, usage: { input: 1, output: 9 }, final: true }), noneCtx('-home-u-a'))
  assert.deepEqual(withoutProjects(agg.all()), withoutProjects(none.all()))
})

// ---------------------------------------------------------------------------
// 1.15 §3 A4 (P4, §0a.1, R-P4-114-closed-switch): the label mode in the snapshot, a names switch made while closed
// ---------------------------------------------------------------------------

test('1.15 §3 A4: the snapshot says which names its label table was built under — project and session write projectNames beside projects, none writes neither; the mode follows fromSnapshot, a folder\'s name and dropProjectNames', () => {
  // Built under hash: no name read, the mode hash.
  const hashed = Aggregator.fromSnapshot(undefined, 'project', false)
  twoProjectLines(hashed, (slug) => pctx(slug, { hashProjects: true }))
  const hs = hashed.toSnapshot()
  assert.equal(hs.projectNames, 'hash')
  // Beside each other — 2.1.2 C1 (audit A1-4) writes the counted Claude ids after them, so no longer the last two keys.
  const keys = Object.keys(hs)
  assert.equal(keys.indexOf('projectNames'), keys.indexOf('projects') + 1)
  // Built under basename: the mode basename, also before any line (an empty aggregator's re-read).
  const named = Aggregator.fromSnapshot(undefined, 'session', true)
  assert.equal(named.toSnapshot().projectNames, 'basename')
  named.addClaudeLine(claudeLine({ id: 'n', ts: T0, cwd: '/home/u/a', usage: { input: 1 } }), pctx('-home-u-a', { hashProjects: false, attribution: 'session' }))
  assert.equal(named.projects()[projectKeyOf(P_SALT, '-home-u-a')].name, 'a')
  assert.equal(named.toSnapshot().projectNames, 'basename')
  // A new Aggregator() learns it from the first name a line brings.
  const fresh = new Aggregator()
  fresh.attribution = 'project'
  assert.equal(fresh.toSnapshot().projectNames, 'hash')
  fresh.addClaudeLine(claudeLine({ id: 'm', ts: T0, cwd: '/home/u/b', usage: { input: 1 } }), pctx('-home-u-b', { hashProjects: false }))
  assert.equal(fresh.toSnapshot().projectNames, 'basename')
  // dropProjectNames: the names go, and the mode with them (the mutation: the mode left basename).
  named.dropProjectNames()
  assert.equal(named.toSnapshot().projectNames, 'hash')
  // Under none: neither key — the snapshot as 1.14 wrote it (1.14 §3 A2 rule 5), whatever the names setting.
  for (const names of [false, true]) {
    const off = Aggregator.fromSnapshot(undefined, 'none', names)
    twoProjectLines(off, noneCtx)
    const snap = off.toSnapshot()
    assert.equal('projectNames' in snap, false)
    assert.equal('projects' in snap, false)
    assert.equal(JSON.stringify(snap).includes('projectNames'), false)
  }
})

test('1.15 §3 A4 rules 2, 4, 5: a table built under hash read under basename (attribution on) is not read on — the host re-reads; basename read under hash drops the names; a 1.14 snapshot without the field and any value but the two strings are read as absent — no re-read', () => {
  const agg = Aggregator.fromSnapshot(undefined, 'project', false)
  twoProjectLines(agg, (slug) => pctx(slug, { hashProjects: true }))
  const underHash = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  assert.equal(underHash.projectNames, 'hash')
  // (a) hash → basename while closed: the empty aggregator, the cold re-read's signal — under project and session.
  for (const attribution of ['project', 'session'] as const) {
    assert.equal(needsNamesReread(underHash, attribution, true), true, attribution)
    const back = Aggregator.fromSnapshot(underHash, attribution, true)
    assert.equal(back.all().length, 0)
    assert.equal(back.cursors.size, 0)
    assert.deepEqual(back.projects(), {})
    // The re-read that follows is built under basename: its snapshot says so, and the next start reads it on.
    assert.equal(back.toSnapshot().projectNames, 'basename')
    assert.equal(needsNamesReread(back.toSnapshot(), attribution, true), false)
  }
  // The same table read under hash, or under none, or with no snapshot: nothing to re-read.
  assert.equal(needsNamesReread(underHash, 'project', false), false)
  assert.equal(needsNamesReread(underHash, 'none', true), false)
  assert.equal(needsNamesReread(undefined, 'project', true), false)
  assert.deepEqual(sums(Aggregator.fromSnapshot(underHash, 'project', false).all()), sums(agg.all()))
  // (b) a 1.14 snapshot — no projectNames — under basename: read on, as 1.14 does (§7a Q3); the next snapshot says basename.
  const v114 = JSON.parse(JSON.stringify(underHash)) as Snapshot
  delete v114.projectNames
  assert.equal(needsNamesReread(v114, 'project', true), false)
  const read114 = Aggregator.fromSnapshot(v114, 'project', true)
  assert.deepEqual(sums(read114.all()), sums(agg.all()))
  assert.equal(read114.toSnapshot().projectNames, 'basename')
  // (e) any other value is read as absent — a name, an empty string, a number, an object — and never written back.
  for (const bad of ['Mein Projekt', 'x', '', 'BASENAME', 'Hash', 1, true, null, { v: 'hash' }, ['hash']]) {
    const snap = { ...underHash, projectNames: bad } as unknown as Snapshot
    assert.equal(needsNamesReread(snap, 'project', true), false, JSON.stringify(bad))
    const back = Aggregator.fromSnapshot(snap, 'project', true)
    assert.deepEqual(sums(back.all()), sums(agg.all()), JSON.stringify(bad))
    assert.equal(back.toSnapshot().projectNames, 'basename')
  }
  // (c) basename → hash while closed: the names dropped at load, no re-read, the next snapshot says hash.
  const withNames = Aggregator.fromSnapshot(undefined, 'project', true)
  withNames.addClaudeLine(claudeLine({ id: 'n', ts: T0, cwd: '/home/u/a', usage: { input: 1 } }), pctx('-home-u-a', { hashProjects: false }))
  const underBasename = JSON.parse(JSON.stringify(withNames.toSnapshot())) as Snapshot
  assert.equal(underBasename.projectNames, 'basename')
  assert.equal(needsNamesReread(underBasename, 'project', false), false)
  const dropped = Aggregator.fromSnapshot(underBasename, 'project', false)
  assert.equal(dropped.all().length, withNames.all().length)
  assert.equal(JSON.stringify(dropped.projects()).includes('"name"'), false)
  const next = dropped.toSnapshot()
  assert.equal(next.projectNames, 'hash')
  // basename → basename: read on, the names kept.
  assert.equal(Aggregator.fromSnapshot(underBasename, 'project', true).projects()[projectKeyOf(P_SALT, '-home-u-a')].name, 'a')
})

// ---------------------------------------------------------------------------
// 2.1 P4 (§0a.1, §3 A3 rules 4, 5, 7): the Windows project key — the snapshot's field and the re-key of the stored keys
// ---------------------------------------------------------------------------

/** 2.1 §3 A3: the fold and the roots are module state — restored for whatever runs after this file's tests. */
after(() => { setKeyCase(); configureRoots() })

/** Two Claude Code folders whose directories keep upper case, read with cursors under a configured root (no file read). */
function casedWorld(attribution: 'project' | 'session' = 'project'): Aggregator {
  // The cursors below the root as this platform resolves it (a drive letter and backslashes on Windows), as the walk names them.
  const { claude } = configureRoots({ claude: ['/virtual/claude'], codex: ['/virtual/codex'], gemini: ['/virtual/gemini'] })
  const agg = Aggregator.fromSnapshot(undefined, attribution, true)
  for (const slug of ['-home-U-a', '-home-U-b']) agg.cursors.set(path.join(claude[0], slug, 'sess.jsonl'), { offset: 0, size: 0, ino: 1, dev: 1 })
  twoProjectLines(agg, (slug) => pctx(slug.replace('-home-u-', '-home-U-'), { attribution, hashProjects: false }))
  return agg
}

test('2.1 §0a.1: Snapshot.projectKeyCase — written where the fold is the rule, under none too, never elsewhere; read as exactly "folded": absent, "FOLDED", 1, true are "not folded" and re-key again, losing no figure; present, nothing re-keyed; the re-key counted once per start that needs it', () => {
  try {
    setKeyCase('keep')
    const s200 = JSON.parse(JSON.stringify(casedWorld().toSnapshot())) as Snapshot
    assert.equal('projectKeyCase' in s200, false)
    const cased = [projectKeyOf(P_SALT, '-home-U-a'), projectKeyOf(P_SALT, '-home-U-b')].sort()
    const folded = [projectKeyOf(P_SALT, '-home-u-a'), projectKeyOf(P_SALT, '-home-u-b')].sort()
    const keys = (a: Aggregator): string[] => [...new Set(a.all().map((b) => b.project ?? '-'))].sort()
    assert.deepEqual(keys(Aggregator.fromSnapshot(s200, 'project', true)), cased)
    // On linux and darwin: never written, never a reason to act — a stored 'folded' too.
    for (const stored of [undefined, 'folded']) {
      const a = Aggregator.fromSnapshot({ ...s200, projectKeyCase: stored } as Snapshot, 'project', true)
      assert.equal(a.needsKeyFold(), false, String(stored))
      assert.equal('projectKeyCase' in a.toSnapshot(), false, String(stored))
    }
    assert.equal('projectKeyCase' in Aggregator.fromSnapshot(undefined, 'project', true).toSnapshot(), false)
    setKeyCase('fold')
    // Where the fold is the rule: an aggregator that holds no stored key writes it at once — a re-read, under none too.
    assert.equal(Aggregator.fromSnapshot(undefined, 'project', true).toSnapshot().projectKeyCase, 'folded')
    assert.equal(Aggregator.fromSnapshot(undefined, 'none', false).toSnapshot().projectKeyCase, 'folded')
    const off = Aggregator.fromSnapshot(s200, 'none', false)
    assert.equal(off.needsKeyFold(), false)
    assert.equal(off.toSnapshot().projectKeyCase, 'folded')
    let passes = 0
    const start = (snap: Snapshot): Aggregator => {
      const a = Aggregator.fromSnapshot(snap, 'project', true)
      if (a.needsKeyFold()) { passes++; a.rekeyProjects(buildRekeyMap(a.cursors, P_SALT)) }
      return a
    }
    // Absent: re-keyed once, the field written; the next start re-keys nothing.
    const once = start(s200)
    assert.equal(passes, 1)
    assert.deepEqual(keys(once), folded)
    assert.deepEqual(sums(once.all()), sums(Aggregator.fromSnapshot(s200, 'project', true).all()))
    const written = JSON.parse(JSON.stringify(once.toSnapshot())) as Snapshot
    assert.equal(written.projectKeyCase, 'folded')
    assert.deepEqual(keys(start(written)), folded)
    assert.equal(passes, 1)
    // Present on a snapshot whose keys are cased (a hand edit): believed — nothing re-keyed.
    assert.deepEqual(keys(start({ ...s200, projectKeyCase: 'folded' })), cased)
    assert.equal(passes, 1)
    // Anything but the string is "not folded": the pass runs again, idempotent, and every figure stays.
    for (const bad of ['FOLDED', 'Folded', 1, true, null, {}, ['folded']]) {
      const n: number = passes
      const a = start({ ...written, projectKeyCase: bad } as unknown as Snapshot)
      assert.equal(passes, n + 1, JSON.stringify(bad))
      assert.deepEqual(keys(a), folded, JSON.stringify(bad))
      assert.deepEqual(sums(a.all()), sums(once.all()), JSON.stringify(bad))
      assert.equal(a.toSnapshot().projectKeyCase, 'folded')
    }
    // Under session the same; under none there is no key to fold and no pass.
    assert.equal(Aggregator.fromSnapshot(s200, 'session', true).needsKeyFold(), true)
    assert.equal(Aggregator.fromSnapshot(s200, 'none', false).needsKeyFold(), false)
    // A switch to none folds the keys out: nothing is left unfolded.
    const cleared = Aggregator.fromSnapshot(s200, 'project', true)
    cleared.clearSessions()
    assert.equal(cleared.needsKeyFold(), false)
    assert.equal(cleared.toSnapshot().projectKeyCase, 'folded')
  } finally {
    setKeyCase()
    configureRoots()
  }
})

test('2.1 §3 A3 rule 5: rekeyProjects moves buckets, session records, open messages, cursors and labels onto the new key — sums exact per hour, two buckets of one coordinate added up, the newest lastTs, App over app; the unattributed key and other projects never move though the map names them; a key the map does not name is left; an identity map changes nothing', (t) => {
  // The stored keys are the ones from before the fold: made without it on Windows too, where it is the rule now.
  setKeyCase('keep')
  t.after(() => setKeyCase())
  const lowerKey = projectKeyOf(P_SALT, '-home-u-app')
  const casedKey = projectKeyOf(P_SALT, '-home-U-App')
  const otherKey = projectKeyOf(P_SALT, '-home-u-other')
  const agg = Aggregator.fromSnapshot(undefined, 'project', true)
  for (const slug of ['-home-u-app', '-home-U-App', '-home-u-other']) agg.cursors.set(`/virtual/claude/projects/${slug}/sess.jsonl`, { offset: 0, size: 0, ino: 1, dev: 1 })
  // One hour, one model: the lower-case folder's line and the cased folder's line are two buckets until the re-key.
  agg.addClaudeLine(claudeLine({ id: 'l1', ts: T0, cwd: '/home/u/app', usage: { input: 10, output: 1 }, final: true }), pctx('-home-u-app', { hashProjects: false }))
  agg.addClaudeLine(claudeLine({ id: 'c1', ts: T0 + 60_000, cwd: '/home/U/App', usage: { input: 20, output: 2 }, final: true }), pctx('-home-U-App', { hashProjects: false }))
  agg.addClaudeLine(claudeLine({ id: 'c2', ts: T0 + 2 * HOUR_MS, cwd: '/home/U/App', usage: { input: 5, output: 1 } }), pctx('-home-U-App', { hashProjects: false }))
  agg.addClaudeLine(claudeLine({ id: 'o1', ts: T0 + 3 * HOUR_MS, cwd: '/home/u/other', usage: { input: 3 } }), pctx('-home-u-other', { hashProjects: false }))
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  // Buckets of the unattributed key and of other projects, as a Codex rollout without cwd and the cap leave them.
  const extra = (project: string, input: number): Bucket => ({ ...snap.buckets[0], project, input, output: 0, requests: 1 })
  snap.buckets.push(extra(UNATTRIBUTED, 11), extra(OTHER_PROJECTS, 13))
  snap.projects = { ...snap.projects, [UNATTRIBUTED]: { lastTs: T0 }, [OTHER_PROJECTS]: { lastTs: T0, folded: 2 } }
  const restored = (): Aggregator => Aggregator.fromSnapshot(JSON.parse(JSON.stringify(snap)) as Snapshot, 'project', true)
  const byHour = (a: Aggregator): Map<string, Record<string, number>> => withoutProjects(a.all())
  const a = restored()
  const before = byHour(a)
  const r = a.rekeyProjects(new Map([[casedKey, lowerKey], [UNATTRIBUTED, lowerKey], [OTHER_PROJECTS, lowerKey], [lowerKey, lowerKey]]))
  assert.deepEqual(r, { merged: 1, into: 1, left: 1 })
  assert.deepEqual(byHour(a), before)
  assert.deepEqual(sums(a.all()), sums(restored().all()))
  // The two buckets of hour T0 are one now, their sum.
  const t0 = a.all().filter((b) => b.project === lowerKey && b.hour === Math.floor(T0 / HOUR_MS))
  assert.deepEqual(t0.map((b) => [b.input, b.output, b.requests]), [[30, 3, 2]])
  assert.deepEqual([...new Set(a.all().map((b) => b.project))].sort(), [UNATTRIBUTED, OTHER_PROJECTS, lowerKey, otherKey].sort())
  assert.equal(a.all().find((b) => b.project === UNATTRIBUTED)?.input, 11)
  assert.equal(a.all().find((b) => b.project === OTHER_PROJECTS)?.input, 13)
  const labels = a.projects()
  assert.deepEqual(Object.keys(labels).sort(), [UNATTRIBUTED, OTHER_PROJECTS, lowerKey, otherKey].sort())
  assert.deepEqual(labels[lowerKey], { lastTs: T0 + 2 * HOUR_MS, name: 'App' })
  assert.deepEqual(labels[OTHER_PROJECTS], { lastTs: T0, folded: 2 })
  for (const rec of a.sessions()) assert.notEqual(rec.project, casedKey)
  assert.equal(a.sessions().filter((rec) => rec.project === lowerKey).length, 2)
  const out = a.toSnapshot()
  for (const p of Object.values(out.pending)) assert.notEqual(p.project, casedKey)
  assert.equal(Object.values(out.pending).filter((p) => p.project === lowerKey).length, 3)
  assert.deepEqual(Object.entries(out.cursors).map(([f, c]) => [path.basename(path.dirname(f)), c.project]),
    [['-home-u-app', lowerKey], ['-home-U-App', lowerKey], ['-home-u-other', otherKey]])
  // The restored snapshot is not touched: its records were copied, not changed in place.
  assert.equal(Object.values(snap.cursors).filter((c) => c.project === casedKey).length, 1)
  // Idempotent: a map of every key to itself — the folded keys' own — changes nothing, byte for byte.
  const same = restored()
  const json = JSON.stringify(same.toSnapshot())
  assert.deepEqual(same.rekeyProjects(new Map([[lowerKey, lowerKey], [casedKey, casedKey], [otherKey, otherKey]])), { merged: 0, into: 0, left: 0 })
  assert.equal(JSON.stringify(same.toSnapshot()), json)
  // And the result re-keyed again by the same map: nothing more moves.
  const again = JSON.stringify(a.toSnapshot())
  assert.deepEqual(a.rekeyProjects(new Map([[casedKey, lowerKey]])), { merged: 0, into: 0, left: 1 })
  assert.equal(JSON.stringify(a.toSnapshot()), again)
})

// ---------------------------------------------------------------------------
// 2.1.2 C1 (audit A1-4): a Claude reply copied into another transcript after its id left the open messages.
// ---------------------------------------------------------------------------

test('2.1.2 C1 (audit A1-4): a transcript that repeats replies counted more than 4000 replies ago — a session forked or resumed into a new file — counts only what is new; live, in the cold scan\'s order, after a restore; a reply\'s streamed lines still max-merge', async () => {
  const { CLAUDE_SEEN_CAP, CLAUDE_SEEN_DAYS } = await import('../src/agg')
  const t0 = T0
  const line = (id: string, i: number, output = 10, final = true): string =>
    claudeLine({ id, ts: t0 + i * 1000, final, usage: { input: 100, output } })
  const parent = ctxFor({ file: CLAUDE_MAIN })
  const other = ctxFor({ file: CLAUDE_MAIN.replace(/[^/]+\.jsonl$/, 'bbbb-other.jsonl') })
  const copy = ctxFor({ file: CLAUDE_MAIN.replace(/[^/]+\.jsonl$/, 'cccc-fork.jsonl') })
  const requests = (agg: Aggregator): number => agg.all().reduce((n, b) => n + b.requests, 0)
  const input = (agg: Aggregator): number => agg.all().reduce((n, b) => n + b.input, 0)
  // 2.1.3 F5 (review R1-4, pinned and changed: the 4000 in one other transcript): each in a transcript of its own, so they
  // fill the table — the replies of a transcript that moved on to another reply are kept only to 256 since.
  const others = Array.from({ length: 4000 }, (_, i) => ctxFor({ file: other.file.replace(/\.jsonl$/, `-${i}.jsonl`) }))
  const run = (agg: Aggregator): void => {
    for (let i = 0; i < 10; i++) agg.addClaudeLine(line(`msg_c1_orig_${i}`, i), parent)
    for (let i = 0; i < 4000; i++) agg.addClaudeLine(line(`msg_c1_other_${i}`, 100 + i), others[i])
  }
  // Live (and the cold scan reads the files in this order too: the parent, 4000 others, then the copy).
  const agg = new Aggregator()
  run(agg)
  assert.equal(requests(agg), 4010)
  for (let i = 0; i < 10; i++) agg.addClaudeLine(line(`msg_c1_orig_${i}`, i), copy)
  agg.addClaudeLine(line('msg_c1_new', 9000), copy)
  assert.equal(requests(agg), 4011, 'the copied replies were counted again')
  assert.equal(input(agg), 4011 * 100)
  assert.equal(agg.claudeCopiesSkipped, 10)

  // After a restore (the snapshot carries the table; 2.1.1 would have counted the copy again).
  const restored = new Aggregator()
  run(restored)
  const snap = JSON.parse(JSON.stringify(restored.toSnapshot())) as Snapshot
  assert.ok(snap.claudeSeen && Object.keys(snap.claudeSeen).length >= 1)
  assert.equal(JSON.stringify(snap.claudeSeen).includes('msg_c1'), false, 'an id in the table')
  const back = Aggregator.fromSnapshot(snap)
  for (let i = 0; i < 10; i++) back.addClaudeLine(line(`msg_c1_orig_${i}`, i), copy)
  assert.equal(requests(back), 4010)
  assert.equal(back.claudeSeenCount(), 4010)
  // A snapshot without the table (2.1.1's) restores and counts as before.
  delete (snap as { claudeSeen?: unknown }).claudeSeen
  assert.equal(Aggregator.fromSnapshot(snap).claudeSeenCount(), 0)

  // The streamed lines of an open reply still max-merge: 5 → 40 output, one request.
  const stream = new Aggregator()
  stream.addClaudeLine(line('msg_c1_stream', 1, 5, false), parent)
  stream.addClaudeLine(line('msg_c1_stream', 1, 40, true), parent)
  assert.deepEqual([requests(stream), stream.all()[0].output, stream.all()[0].outputFinal], [1, 40, 1])

  // Bounded: days older than CLAUDE_SEEN_DAYS go at the roll-up; at most CLAUDE_SEEN_CAP ids, the oldest days first.
  agg.rollup(t0 + (CLAUDE_SEEN_DAYS - 1) * 86_400_000, 45, 400, utc)
  assert.equal(agg.claudeSeenCount(), 4011)
  agg.rollup(t0 + (CLAUDE_SEEN_DAYS + 1) * 86_400_000, 45, 400, utc)
  assert.equal(agg.claudeSeenCount(), 0)
  assert.equal(agg.toSnapshot().claudeSeen, undefined)
  const many = new Aggregator()
  const day0 = Date.UTC(2026, 5, 1)
  for (let i = 0; i < CLAUDE_SEEN_CAP + 30_000; i++) {
    many.addClaudeLine(claudeLine({ id: `msg_c1_cap_${i}`, ts: day0 + Math.floor(i / 50_000) * 86_400_000, final: true, usage: { input: 1 } }), parent)
  }
  assert.ok(many.claudeSeenCount() <= CLAUDE_SEEN_CAP * 1.1)
  many.rollup(day0 + 6 * 86_400_000, 45, 400, utc)
  assert.equal(many.claudeSeenCount(), CLAUDE_SEEN_CAP)
  // 230,000 ids, 50,000 a day: the 30,000 beyond the cap go from the oldest day; the newer days stay whole.
  const kept = Object.entries(many.toSnapshot().claudeSeen ?? {}).map(([day, packed]) => [day, Buffer.from(packed, 'base64').length / 6])
  assert.deepEqual(kept, [['2026-06-01', 20_000], ['2026-06-02', 50_000], ['2026-06-03', 50_000], ['2026-06-04', 50_000], ['2026-06-05', 30_000]])
})

test('2.1.2 C4 (audit F-3, found by the generated histories): a scan that reads a reply still being written (no final line yet, of the last seven days) before 4000 finished replies of other files keeps it open — its next line adds its growth, its tool call and its final mark instead of being passed over as a copy; an older unfinished reply (an answer interrupted for good) goes as before, and when only unfinished ones are left, the oldest read', () => {
  const now = Date.now()
  const parent = ctxFor({ file: CLAUDE_MAIN })
  const other = ctxFor({ file: CLAUDE_MAIN.replace(/[^/]+\.jsonl$/, 'bbbb-other.jsonl') })
  const output = (agg: Aggregator): number => agg.all().reduce((n, b) => n + b.output, 0)
  const bash = (agg: Aggregator): number => agg.tools().rows.filter((r) => r.name === 'Bash').reduce((n, r) => n + r.calls, 0)
  const run = (openAt: number): Aggregator => {
    const agg = new Aggregator()
    // The cold scan's order: the file of the streaming reply first (its first line so far), then 4000 replies of three
    // days ago in other files.
    agg.addClaudeLine(claudeLine({ id: 'msg_f3_X', ts: openAt, usage: { input: 100, output: 5 } }), parent)
    // 2.1.3 F5 (review R1-4, pinned and changed: the 4000 in one other transcript): each in a transcript of its own.
    for (let i = 0; i < 4000; i++) {
      agg.addClaudeLine(claudeLine({ id: `msg_f3_old_${i}`, ts: now - 3 * 86_400_000 + i * 1000, final: true, usage: { input: 1, output: 1 } }), ownFile(other, i))
    }
    agg.addClaudeLine(claudeLine({ id: 'msg_f3_X', ts: openAt + 20_000, final: true, usage: { input: 100, output: 400 }, tools: [{ name: 'Bash' }] }), parent)
    return agg
  }
  for (const openAt of [now - 60_000, now - 4 * 86_400_000]) {
    const agg = run(openAt)
    assert.equal(output(agg), 4000 + 400, 'the unfinished reply\'s growth was passed over as a copy')
    assert.equal(agg.claudeCopiesSkipped, 0)
    assert.equal(bash(agg), 1)
    assert.equal(agg.all().reduce((n, b) => n + b.outputFinal, 0), 4001)
  }
  // Eight days back: interrupted for good — it goes first, as before 2.1.2.
  const old = run(now - 8 * 86_400_000)
  assert.equal(output(old), 4000 + 5)
  assert.equal(old.claudeCopiesSkipped, 1)
  // Only unfinished replies, 4001 of them: the oldest read goes, the others keep growing. 2.1.2 (pinned and changed) by
  // C5 (audit T-2): no longer the 257th after 256 passed over — the unfinished ones are kept apart.
  const open = new Aggregator()
  for (let i = 0; i <= 4000; i++) open.addClaudeLine(claudeLine({ id: `msg_f3_open_${i}`, ts: now - 86_400_000 + i * 1000, usage: { input: 1, output: 1 } }), other)
  for (const i of [0, 255, 256]) open.addClaudeLine(claudeLine({ id: `msg_f3_open_${i}`, ts: now - 86_400_000 + i * 1000, final: true, usage: { input: 1, output: 9 } }), other)
  assert.equal(open.all().reduce((n, b) => n + b.requests, 0), 4001)
  assert.equal(output(open), 4001 + 8 + 8, 'a reply still open was let go, or the oldest kept')
  assert.equal(open.claudeCopiesSkipped, 1)
})

test('2.1.2 C5 (F-6, found by the generated histories after T-2): an unfinished reply read while recent and then left more than seven days without its last line goes in its turn behind the finished ones read before it, not ahead of them — a few new replies do not let it go (seed 1001895: its last line read nine days later, behind a burst of 4100)', () => {
  const realNow = Date.now
  const start = Date.UTC(2026, 2, 10, 12)
  let now = start
  Date.now = () => now
  try {
    const parent = ctxFor({ file: CLAUDE_MAIN })
    const other = ctxFor({ file: CLAUDE_MAIN.replace(/[^/]+\.jsonl$/, 'bbbb-other.jsonl') })
    const output = (agg: Aggregator): number => agg.all().reduce((n, b) => n + b.output, 0)
    const agg = new Aggregator()
    agg.addClaudeLine(claudeLine({ id: 'msg_f6_X', ts: start - 60_000, usage: { input: 100, output: 5 } }), parent)
    // A burst of 4000 finished replies of the days before, read after it: the table is full, X kept as still being written.
    // 2.1.3 F5 (review R1-4, pinned and changed: the burst in one other transcript): each in a transcript of its own.
    for (let i = 0; i < 4000; i++) agg.addClaudeLine(claudeLine({ id: `msg_f6_burst_${i}`, ts: start - 3 * 86_400_000 + i * 1000, final: true, usage: { input: 1, output: 1 } }), ownFile(other, i))
    // Nine days later: X's last line is still to come; a few new replies are read first.
    now = start + 9 * 86_400_000
    for (let i = 0; i < 5; i++) agg.addClaudeLine(claudeLine({ id: `msg_f6_new_${i}`, ts: now - 60_000 + i, final: true, usage: { input: 1, output: 1 } }), other)
    agg.addClaudeLine(claudeLine({ id: 'msg_f6_X', ts: start - 40_000, final: true, usage: { input: 100, output: 254 } }), parent)
    assert.equal(agg.claudeCopiesSkipped, 0, 'the unfinished reply was let go ahead of the finished ones')
    assert.equal(output(agg), 4005 + 254)
  } finally {
    Date.now = realNow
  }
})

test('2.1.2 C5 (L-6, found by the generated histories at seed 2000644, a documented limit): a reply copied into a fork while it was still being written, read again more than seven days later — the copy first, 4000 replies of other files, then the original — keeps the copy\'s figures; nothing is counted twice', () => {
  const realNow = Date.now
  const start = Date.UTC(2026, 2, 10, 12)
  Date.now = () => start + 8 * 86_400_000
  try {
    const original = ctxFor({ file: CLAUDE_MAIN })
    const copy = ctxFor({ file: CLAUDE_MAIN.replace(/[^/]+\.jsonl$/, 'ffff-fork.jsonl') })
    const other = ctxFor({ file: CLAUDE_MAIN.replace(/[^/]+\.jsonl$/, 'bbbb-other.jsonl') })
    const x = (output: number, final = false): string => claudeLine({ id: 'msg_l6_X', ts: start, final, usage: { input: 100, output } })
    const agg = new Aggregator()
    agg.addClaudeLine(x(5), copy)
    // 2.1.3 F5 (review R1-4, pinned and changed: the burst in one other transcript): each in a transcript of its own.
    for (let i = 0; i < 4000; i++) agg.addClaudeLine(claudeLine({ id: `msg_l6_burst_${i}`, ts: start + i * 1000, final: true, usage: { input: 1, output: 1 } }), ownFile(other, i))
    for (const l of [x(5), x(120), x(240, true)]) agg.addClaudeLine(l, original)
    const output = agg.all().reduce((n, b) => n + b.output, 0)
    // docs/counting.md: "keeps the copy's figures: what the original added to it after the fork is not counted".
    assert.equal(output, 4000 + 5)
    assert.equal(agg.all().reduce((n, b) => n + b.requests, 0), 4001, 'counted twice')
    assert.equal(agg.claudeCopiesSkipped, 3)
  } finally {
    Date.now = realNow
  }
})

test('2.1.2 C5 (audit T-2): a reply still being written is kept while finished replies are there to drop, however many unfinished replies of the last week were read before it (255, 256, 257, 513, 3000, 5000 — the verifier\'s case let the 257th go); its next line adds its growth; the table stays at 4000, also over a save and a restore, and the agent replay\'s table the same', () => {
  const now = Date.now()
  const parent = ctxFor({ file: CLAUDE_MAIN })
  const other = ctxFor({ file: CLAUDE_MAIN.replace(/[^/]+\.jsonl$/, 'bbbb-other.jsonl') })
  const third = ctxFor({ file: CLAUDE_MAIN.replace(/[^/]+\.jsonl$/, 'cccc-third.jsonl') })
  const output = (agg: Aggregator): number => agg.all().reduce((n, b) => n + b.output, 0)
  for (const U of [0, 255, 256, 257, 513, 3000, 5000]) {
    for (const restore of [false, true]) {
      let agg = new Aggregator()
      // U replies of two days ago that never got their last line (agents cut off), read first; then X, still being written.
      for (let i = 0; i < U; i++) agg.addClaudeLine(claudeLine({ id: `msg_t2_u_${i}`, ts: now - 2 * 86_400_000 + i * 1000, usage: { input: 1, output: 1 } }), third)
      agg.addClaudeLine(claudeLine({ id: 'msg_t2_X', ts: now - 60_000, usage: { input: 100, output: 5 } }), parent)
      if (restore) {
        const snap = JSON.parse(JSON.stringify(agg.toSnapshot()))
        assert.ok(Object.keys(snap.pending).length <= 4000)
        agg = Aggregator.fromSnapshot(snap)
      }
      // 4100 finished replies of three days ago in other files.
      // 2.1.3 F5 (review R1-4, pinned and changed: the 4100 in one other transcript): each in a transcript of its own.
      for (let i = 0; i < 4100; i++) agg.addClaudeLine(claudeLine({ id: `msg_t2_f_${i}`, ts: now - 3 * 86_400_000 + i * 1000, final: true, usage: { input: 1, output: 1 } }), ownFile(other, i))
      const kept = U + 4100
      assert.equal(output(agg), kept + 5, `U=${U}`)
      agg.addClaudeLine(claudeLine({ id: 'msg_t2_X', ts: now - 40_000, final: true, usage: { input: 100, output: 400 } }), parent)
      assert.equal(output(agg), kept + 400, `U=${U}${restore ? ', restored' : ''}: the reply still being written was let go`)
      assert.equal(agg.claudeCopiesSkipped, 0, `U=${U}`)
      assert.equal(Object.keys(agg.toSnapshot().pending ?? {}).length, 4000)
    }
  }
  // The agent replay's own open messages are kept the same way, at most 4000.
  const replay = new Aggregator()
  const sub = ctxFor({ file: CLAUDE_MAIN.replace(/\.jsonl$/, '/subagents/agent-a1.jsonl'), isSub: true, agentsOnly: true })
  for (let i = 0; i < 5000; i++) replay.addClaudeLine(claudeLine({ id: `msg_t2_r_${i}`, ts: now - 86_400_000 + i, final: i % 2 === 0, agentId: 'a1', usage: { input: 1, output: 1 } }), sub)
  assert.equal((replay as unknown as { replayPending: { size: number } }).replayPending.size, 4000)
})

test('2.1.3 F5 (review R1-3): an open message and a bucket are restored field by field — an hour, a day, a model or a figure that is none drops the entry and its next line is a copy, never counted twice; a flag, the tier, the tools and the file names are checked; a string counter of a bucket never concatenates; a well-formed entry round-trips as it was', () => {
  const ts = Date.UTC(2026, 11, 4, 12)
  const a = new Aggregator()
  a.addClaudeLine(claudeLine({ id: 'm1', ts, usage: { input: 100, output: 10 }, tools: [{ name: 'Read' }] }), CTX)
  const clean = JSON.parse(JSON.stringify(a.toSnapshot())) as Snapshot
  // A well-formed entry comes back as it was written.
  assert.deepEqual(Aggregator.fromSnapshot(JSON.parse(JSON.stringify(clean))).toSnapshot().pending, clean.pending)

  // The reviewer's case: input null, output '10', hour a string. Before: the reply's last line (input 100, output 50)
  // made the bucket's input 200. Now the entry is dropped, and that line is a copy of a counted reply.
  const s = JSON.parse(JSON.stringify(clean)) as Snapshot
  const p = s.pending['m1'] as unknown as Record<string, unknown>
  p.input = null
  p.output = '10'
  p.hour = String(p.hour)
  const b = Aggregator.fromSnapshot(s)
  assert.equal(Object.keys(b.toSnapshot().pending).length, 0)
  b.addClaudeLine(claudeLine({ id: 'm1', ts: ts + 2000, final: true, usage: { input: 100, output: 50 } }), CTX)
  assert.deepEqual(b.all().map((x) => [x.input, x.output, x.requests]), [[100, 10, 1]])
  assert.equal(b.claudeCopiesSkipped, 1)
  // Each bad figure alone drops the entry as well.
  for (const f of ['input', 'cacheWrite', 'cacheWrite1h', 'cacheRead', 'output', 'reasoning', 'webSearch', 'webFetch']) {
    for (const bad of [null, '10', -1, Infinity]) {
      const sx = JSON.parse(JSON.stringify(clean)) as Snapshot
      ;(sx.pending['m1'] as unknown as Record<string, unknown>)[f] = bad
      assert.equal(Object.keys(Aggregator.fromSnapshot(sx).toSnapshot().pending).length, 0, `${f} ${String(bad)}`)
    }
  }

  // With every figure a figure, the other fields are checked one by one and the entry stays.
  const s1 = JSON.parse(JSON.stringify(clean)) as Snapshot
  const p1 = s1.pending['m1'] as unknown as Record<string, unknown>
  p1.tier = 'turbo'
  p1.final = 'yes'
  p1.isSub = 1
  p1.tools = { Read: 1, Bash: 'x', Edit: -2, Grep: 1.5 }
  p1.toolIds = ['toolu_m1_0', 7, ...Array.from({ length: 80 }, (_, i) => `toolu_x_${i}`)]
  p1.firstAt = 'soon'
  p1.session = 5
  const c = Aggregator.fromSnapshot(s1)
  const back = c.toSnapshot().pending['m1']
  assert.equal(back.input, 100)
  assert.equal(back.tier, 'standard')
  assert.equal(back.final, false)
  assert.equal(back.isSub, false)
  assert.deepEqual(back.tools, { Read: 1 })
  assert.equal(back.toolIds!.length, 64)
  assert.equal(back.toolIds![0], 'toolu_m1_0')
  assert.ok(back.toolIds!.every((x) => typeof x === 'string'))
  assert.equal(back.firstAt, undefined)
  assert.equal(back.session, undefined)
  c.addClaudeLine(claudeLine({ id: 'm1', ts: ts + 2000, final: true, usage: { input: 100, output: 50 }, tools: [{ name: 'Read' }] }), CTX)
  assert.deepEqual(c.all().map((x) => [x.input, x.output, x.requests, x.outputFinal]), [[100, 50, 1, 1]])

  // An entry without a model, or with a day that is no day, is dropped.
  for (const edit of [{ model: 7 }, { model: '' }, { day: 20261204 }, { hour: 1.5 }, { hour: null }]) {
    const sx = JSON.parse(JSON.stringify(clean)) as Snapshot
    Object.assign(sx.pending['m1'], edit)
    assert.equal(Object.keys(Aggregator.fromSnapshot(sx).toSnapshot().pending).length, 0, JSON.stringify(edit))
  }

  // A 1.7 entry without thinking keeps it absent, and its next line still grows it.
  const s2 = JSON.parse(JSON.stringify(clean)) as Snapshot
  delete (s2.pending['m1'] as { reasoning?: number }).reasoning
  const e = Aggregator.fromSnapshot(s2)
  assert.equal('reasoning' in e.toSnapshot().pending['m1'], false)
  e.addClaudeLine(claudeLine({ id: 'm1', ts: ts + 2000, usage: { input: 100, output: 20, thinking: 5 } }), CTX)
  assert.deepEqual(e.all().map((x) => [x.output, x.reasoning]), [[20, 5]])

  // Buckets: a counter that is a string, null or negative is 0 — two rows of one key add up as numbers.
  const s3 = JSON.parse(JSON.stringify(clean)) as Snapshot
  const row = s3.buckets[0] as unknown as Record<string, unknown>
  row.input = '100'
  s3.buckets.push({ ...s3.buckets[0], input: 100, output: null as unknown as number, requests: -3 })
  const d = Aggregator.fromSnapshot(s3)
  assert.deepEqual(d.all().map((x) => x.input), [100])
  assert.deepEqual(d.all().map((x) => x.output), [10])
  assert.deepEqual(d.all().map((x) => x.requests), [1])
  const sum = d.sum('2026-12-01', '2026-12-31', utc)
  assert.equal(sum.input, 100)
  assert.equal(typeof sum.input, 'number')
  // A clean bucket is restored as written, the stored object never changed.
  const s4 = JSON.parse(JSON.stringify(clean)) as Snapshot
  const before = JSON.stringify(s4)
  assert.deepEqual(Aggregator.fromSnapshot(s4).all(), a.all())
  assert.equal(JSON.stringify(s4), before)
})

test('2.1.3 F5 (review R1-4): a finished reply leaves the open messages only once its transcript has moved on to another reply — a tool_use line written after the stop_reason line, read after 4100 replies of other transcripts, is still that reply\'s tool call; of the replies whose transcript moved on the newest 256 are kept, and a copy of an older one is passed over', () => {
  const now = Date.now()
  const a = ctxFor({ file: CLAUDE_MAIN })
  const others = [0, 1, 2, 3].map((k) => ctxFor({ file: CLAUDE_MAIN.replace(/[^/]+\.jsonl$/, `dddd-other-${k}.jsonl`) }))
  const reads = (agg: Aggregator): number => agg.tools().rows.filter((r) => r.name === 'Read').reduce((n, r) => n + r.calls, 0)
  const output = (agg: Aggregator): number => agg.all().reduce((n, b) => n + b.output, 0)
  const pendingSize = (agg: Aggregator): number => Object.keys(agg.toSnapshot().pending ?? {}).length
  for (const restore of [false, true]) {
    let agg = new Aggregator()
    // X: its text line carries stop_reason; Claude Code writes the tool_use block's line after it.
    agg.addClaudeLine(claudeLine({ id: 'msg_r14_X', ts: now - 60_000, final: true, stopReason: 'tool_use', usage: { input: 100, output: 40 } }), a)
    if (restore) agg = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(agg.toSnapshot())))
    // 4100 finished replies of four other transcripts, three lines each, read before X's next line.
    for (let i = 0; i < 4100; i++) {
      const ctx = others[i % 4]
      const id = `msg_r14_o_${i}`
      const ts = now - 3 * 86_400_000 + i * 1000
      agg.addClaudeLine(claudeLine({ id, ts, usage: { input: 1, output: 1 }, content: [{ type: 'thinking', thinking: 'x' }] }), ctx)
      agg.addClaudeLine(claudeLine({ id, ts, final: true, stopReason: 'tool_use', usage: { input: 1, output: 2 } }), ctx)
      agg.addClaudeLine(claudeLine({ id, ts, final: true, stopReason: 'tool_use', usage: { input: 1, output: 2 }, tools: [{ name: 'Read', id: `toolu_r14_${i}` }] }), ctx)
    }
    assert.ok(pendingSize(agg) <= 256 + 5, `${pendingSize(agg)} open messages`)
    agg.addClaudeLine(claudeLine({ id: 'msg_r14_X', ts: now - 59_000, final: true, stopReason: 'tool_use', usage: { input: 100, output: 40 }, tools: [{ name: 'Read', id: 'toolu_r14_X' }] }), a)
    assert.equal(reads(agg), 4101, `${restore ? 'restored: ' : ''}the tool_use line after the stop_reason line was passed over as a copy`)
    assert.equal(agg.claudeCopiesSkipped, 0)
    assert.equal(output(agg), 4100 * 2 + 40)
    assert.equal(agg.all().reduce((n, b) => n + b.requests, 0), 4101)
    // A late line of a reply whose transcript moved on more than 256 replies ago is a copy — nothing counted twice.
    agg.addClaudeLine(claudeLine({ id: 'msg_r14_o_0', ts: now - 3 * 86_400_000, final: true, usage: { input: 1, output: 9 } }), others[0])
    assert.equal(agg.claudeCopiesSkipped, 1)
    assert.equal(output(agg), 4100 * 2 + 40)
    // One of the newest 256 still takes its growth.
    agg.addClaudeLine(claudeLine({ id: 'msg_r14_o_4099', ts: now, final: true, usage: { input: 1, output: 9 } }), others[3])
    assert.equal(output(agg), 4100 * 2 + 40 + 7)
  }
  // A restore reads the entries in the snapshot's order: of one transcript's finished replies of the last seven days the
  // last stays, the others are settled — the next new reply trims them to the newest 256 —; one that names no transcript
  // (a version 6 entry) or is older is settled; an unfinished one stays. A 2.1.2 save: 1000 finished replies of four
  // transcripts.
  const base = new Aggregator()
  base.addClaudeLine(claudeLine({ id: 'msg_r14_open', ts: now - 1000, usage: { input: 1, output: 1 } }), a)
  const snap = JSON.parse(JSON.stringify(base.toSnapshot())) as Snapshot
  const template = { ...snap.pending['msg_r14_open'], final: true }
  delete template.main
  const owners = ['ffff-0', 'ffff-1', 'ffff-2', 'ffff-3']
  snap.pending = {
    msg_r14_v6: { ...template },
    // The last reply of a transcript, ten days old: settled — not every transcript's last reply stays for good.
    msg_r14_oldlast: { ...template, main: 'ffff-9', hour: template.hour - 240 },
    ...Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`msg_r14_r_${i}`, { ...template, main: owners[i % 4] }])),
    msg_r14_open: snap.pending['msg_r14_open'],
  }
  const back = Aggregator.fromSnapshot(snap)
  assert.equal(pendingSize(back), 1003)
  back.addClaudeLine(claudeLine({ id: 'msg_r14_new', ts: now, final: true, usage: { input: 1, output: 1 } }), a)
  const kept = Object.keys(back.toSnapshot().pending)
  assert.equal(kept.length, 256 + 4 + 2)
  for (const id of ['msg_r14_open', 'msg_r14_new', 'msg_r14_r_996', 'msg_r14_r_997', 'msg_r14_r_998', 'msg_r14_r_999', 'msg_r14_r_995']) {
    assert.ok(kept.includes(id), id)
  }
  assert.equal(kept.includes('msg_r14_v6'), false)
  assert.equal(kept.includes('msg_r14_oldlast'), false)
  assert.equal(kept.includes('msg_r14_r_0'), false)
})

test('2.1.3 F5 (review R1-4): the live path counts the same with the settled replies trimmed — 30 transcripts writing streamed replies (thinking, text with stop_reason, tool_use) side by side, 6000 replies: every request, output figure and tool call once, no copy skipped, at most 256 + 30 open messages', () => {
  const now = Date.now()
  const files = Array.from({ length: 30 }, (_, k) => ctxFor({ file: CLAUDE_MAIN.replace(/[^/]+\.jsonl$/, `eeee-live-${k}.jsonl`) }))
  const agg = new Aggregator()
  let maxOpen = 0
  for (let i = 0; i < 6000; i++) {
    const ctx = files[(i * 7) % 30]
    const id = `msg_r14_live_${i}`
    const ts = now - 2 * 86_400_000 + i * 1000
    agg.addClaudeLine(claudeLine({ id, ts, usage: { input: 10, output: 1 }, content: [{ type: 'thinking', thinking: 'x' }] }), ctx)
    agg.addClaudeLine(claudeLine({ id, ts, final: true, stopReason: 'tool_use', usage: { input: 10, output: 30 } }), ctx)
    agg.addClaudeLine(claudeLine({ id, ts, final: true, stopReason: 'tool_use', usage: { input: 10, output: 30 }, tools: [{ name: 'Bash', id: `toolu_r14_live_${i}` }] }), ctx)
    if (i % 500 === 0) maxOpen = Math.max(maxOpen, Object.keys(agg.toSnapshot().pending ?? {}).length)
  }
  const t = agg.all().reduce((n, b) => ({ requests: n.requests + b.requests, input: n.input + b.input, output: n.output + b.output, final: n.final + b.outputFinal }),
    { requests: 0, input: 0, output: 0, final: 0 })
  assert.deepEqual(t, { requests: 6000, input: 60_000, output: 180_000, final: 6000 })
  assert.equal(agg.tools().rows.filter((r) => r.name === 'Bash').reduce((n, r) => n + r.calls, 0), 6000)
  assert.equal(agg.claudeCopiesSkipped, 0)
  assert.ok(maxOpen <= 256 + 30, String(maxOpen))
  assert.equal(Object.keys(agg.toSnapshot().pending ?? {}).length, 256 + 30)
})
