// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The wiring test, part 4 of 4 (2.1.3 review round 3 R9-2; test/extension.test.ts says what the wiring test is): Fetch
 * Quota Now under the three quota modes (1.15), the Windows project key's one-time re-key (2.1 P4) and the tests of
 * 2.1.1 and 2.1.2 that run an activation. The fake host and the helpers are test/helpers/extHost.ts; this file is a
 * process of its own with a host of its own.
 */

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import * as crypto from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  claudeLine, codexMeta, codexTaskStarted, codexTokenCount, codexTurnContext, iso, tmpDir,
} from './fixtures/helpers'
import { disposeAll } from './helpers/fakeVscode'
import { Snapshot } from '../src/types'
import {
  activateHost, addSyntheticProject, coldStartLines, EXPECTED_BILLABLE, heldRecursiveWatchers, holdIntervals, HOUR, lazy, LIVE, makeFixture,
  redateGeminiFixture, REPO, seedSnapshot, settle, sleep, spyMethod, state, T, TIMED_SAVE_MS, TOKENS_ITEM, waitColdStartLine,
  waitFor, waitOwnColdStart, wiringEnvironment, writeLines,
} from './helpers/extHost'

wiringEnvironment()

// ---------------------------------------------------------------------------
// 1.15 §3 A5 rules 3–4 (R-QUOTA-114-auto-mirror, §7a Q6): Fetch Quota Now under auto asks, under cache says, under poll as before
// ---------------------------------------------------------------------------

test('1.15 A5: Fetch Quota Now under auto asks every time — Not now writes and fetches nothing; Show what is sent + Allow writes poll once and fetches once as a user action; Show what is sent + Cancel writes nothing; Switch to poll with a granted consent switches without the dialog; a refused consent gets the existing sentence and no question; under cache a message with Open Settings and no write; under poll no question (switchToPoll shared with offerFetchOnce)', async () => {
  const QUESTION = 'Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”: the figures are what Claude Code and Codex last wrote on this machine. Fetch them from the provider from now on? That uses your Claude Code access token.'
  const CACHE = 'Token Pace makes no fetch of its own while tokenPace.quotaSource is “cache”. Set it to “poll” to fetch from the provider.'
  const DIALOG = 'Allow Token Pace to fetch quota figures?'
  const REFUSED = 'Quota is not fetched. Run "Token Pace: Reset Network Access Decision" to be asked again.'
  // No request leaves the test: the provider's answer is a stand-in, and Codex is never polled (its sources lack poll).
  const g = globalThis as unknown as { fetch: typeof fetch }
  const savedFetch = g.fetch
  const fetches: string[] = []
  g.fetch = (async (url: string | URL | Request) => {
    fetches.push(String(url))
    return new Response(JSON.stringify({ five_hour: { utilization: 42, resets_at: null }, seven_day: { utilization: 20, resets_at: null } }),
      { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  // Every forcePoll, with its user-action flag and the gate it met: 'mode' is today's path (the manager logs why and fetches nothing).
  const { QuotaManager } = require('../src/quotaManager') as typeof import('../src/quotaManager')
  const proto = QuotaManager.prototype as unknown as { forcePoll(this: { blocked(): unknown }, u: () => void, o?: { userAction?: boolean }): void }
  const realForce = proto.forcePoll
  const forced: Array<[boolean, unknown]> = []
  proto.forcePoll = function (u, o = {}) {
    forced.push([o.userAction === true, this.blocked()])
    return realForce.call(this, u, o)
  }
  const settings = { 'tokenPace.codexQuotaSources': ['cacheFile', 'transcript'] }
  /** One activation (the fixture has a quota file, so the one-time offer is never made), the command run once with `answers`. */
  const run = async (answers: unknown[], over: Record<string, unknown> = {}, consent?: string) => {
    const globalState = new Map<string, unknown>(consent ? [['networkConsent', consent]] : [])
    await activateHost(makeFixture(), REPO, { settings: { ...settings, ...over }, globalState })
    await waitOwnColdStart(state, 'the cold scan')
    const shown = state.messages.length
    forced.length = 0
    fetches.length = 0
    state.answers.push(...answers)
    await state.execute('tokenPace.refreshQuota')
    await settle()
    return state.messages.slice(shown)
  }
  try {
    // Not now: the question, its two buttons; no write, no fetch — today's path logs why.
    let asked = await run(['Not now'])
    assert.deepEqual(asked.map((m) => [m.kind, m.text, m.actions]), [['info', QUESTION, ['Show what is sent', 'Not now']]])
    assert.equal(asked[0].options?.modal, undefined, 'the question is no modal dialog')
    assert.equal(state.settings.get('tokenPace.quotaSource'), undefined)
    assert.deepEqual(forced, [[true, 'mode']])
    assert.match(state.logText(), /No fetch of our own: quotaSource is "auto"/)
    assert.deepEqual(fetches, [])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // Escape (no answer): the same.
    asked = await run([undefined])
    assert.deepEqual(asked.map((m) => m.text), [QUESTION])
    assert.equal(state.settings.get('tokenPace.quotaSource'), undefined)
    assert.deepEqual(forced, [[true, 'mode']])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // Show what is sent → the consent dialog → Cancel: nothing written, nothing fetched, the consent still unasked.
    asked = await run(['Show what is sent', undefined])
    assert.deepEqual(asked.map((m) => m.text), [QUESTION, DIALOG])
    assert.equal(asked[1].options?.modal, true)
    assert.equal(state.settings.get('tokenPace.quotaSource'), undefined, 'the source was switched before the consent')
    assert.deepEqual(forced, [[true, 'mode']])
    assert.deepEqual(fetches, [])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // Show what is sent → Allow: poll written once (the user settings), one fetch as a user action through the open gate.
    let host = await activateHost(makeFixture(), REPO, { settings, globalState: new Map() })
    await waitOwnColdStart(state, 'the cold scan')
    let shown = state.messages.length
    forced.length = 0
    fetches.length = 0
    state.answers.push('Show what is sent', 'Allow')
    await state.execute('tokenPace.refreshQuota')
    await waitFor('the fetch', () => fetches.length > 0)
    assert.deepEqual(state.messages.slice(shown).map((m) => m.text), [QUESTION, DIALOG])
    assert.equal(state.settings.get('tokenPace.quotaSource'), 'poll')
    assert.equal(host.ctx.globalState.get('networkConsent'), 'granted')
    assert.deepEqual(forced, [[true, null]], 'not exactly one fetch of our own, as a user action')
    assert.ok(fetches.every((u) => u === 'https://api.anthropic.com/api/oauth/usage'), fetches.join(' '))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // Network access allowed already: Switch to poll, no dialog.
    host = await activateHost(makeFixture(), REPO, { settings, globalState: new Map([['networkConsent', 'granted']]) })
    await waitOwnColdStart(state, 'the cold scan')
    shown = state.messages.length
    forced.length = 0
    fetches.length = 0
    state.answers.push('Switch to poll')
    await state.execute('tokenPace.refreshQuota')
    await waitFor('the fetch', () => fetches.length > 0)
    asked = state.messages.slice(shown)
    assert.deepEqual(asked.map((m) => [m.text, m.actions]), [[QUESTION, ['Switch to poll', 'Not now']]])
    assert.equal(state.settings.get('tokenPace.quotaSource'), 'poll')
    assert.deepEqual(forced, [[true, null]])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // Refused before: the existing sentence, no question, no write.
    asked = await run([], {}, 'denied')
    assert.deepEqual(asked.map((m) => m.text), [REFUSED])
    assert.equal(state.settings.get('tokenPace.quotaSource'), undefined)
    assert.deepEqual(forced, [[true, 'mode']])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // cache: the message with Open Settings — no question, no write; the button opens the settings.
    asked = await run(['Open Settings'], { 'tokenPace.quotaSource': 'cache' })
    assert.deepEqual(asked.map((m) => [m.kind, m.text, m.actions]), [['info', CACHE, ['Open Settings']]])
    assert.equal(state.settings.get('tokenPace.quotaSource'), 'cache')
    assert.ok(state.executed.includes('tokenPace.openSettings'), state.executed.join(' '))
    assert.deepEqual(forced, [[true, 'mode']])
    assert.deepEqual(fetches, [])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // poll with a granted consent: no question about the source, the fetch as before. 2.1.2 (pinned and changed): Codex's list
    // here leaves out poll, and 2.1.2 C2 (audit A2-2) says so in one message — the only one. On macOS the Keychain question
    // comes before it (1.12 B3 rule 2: a grant from before 1.12 holds no answer to it), here closed with Escape. Both
    // platforms' forms are run everywhere: the host reads the platform once, at activation.
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    for (const os of ['linux', 'darwin']) {
      Object.defineProperty(process, 'platform', { ...platform, value: os })
      try {
        host = await activateHost(makeFixture(), REPO, { settings: { ...settings, 'tokenPace.quotaSource': 'poll' }, globalState: new Map([['networkConsent', 'granted']]) })
      } finally {
        Object.defineProperty(process, 'platform', platform)
      }
      await waitOwnColdStart(state, 'the cold scan')
      shown = state.messages.length
      forced.length = 0
      state.answers.push(...(os === 'darwin' ? [undefined] : []))
      await state.execute('tokenPace.refreshQuota')
      await settle()
      assert.deepEqual(state.messages.slice(shown).map((m) => m.text), [
        ...(os === 'darwin' ? ['Also read Claude Code\'s access token from the macOS Keychain?'] : []),
        'Token Pace makes no fetch of its own while tokenPace.codexQuotaSources leaves out “poll”. Add “poll” to it to fetch from the provider.',
      ], os)
      assert.equal(host.ctx.globalState.get('networkConsentKeychain'), undefined, 'Escape recorded an answer')
      assert.deepEqual(forced, [[true, null]], os)
      assert.deepEqual(disposeAll(LIVE.pop()!), [])
    }
  } finally {
    proto.forcePoll = realForce
    g.fetch = savedFetch
  }
})

// 1.15 fix pass after Review 2 (F2): "asked every time, nothing remembered" (§7a Q6) within one window — the A5 test above
// starts a fresh activation for every case, so a flag kept for the window's life would pass it.
test('1.15 fix pass after Review 2 (F2): Fetch Quota Now under auto three times in one window — Not now, Escape, Not now — asks three times; no memento key changes and tokenPace.quotaSource is never written', async () => {
  const QUESTION = 'Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”: the figures are what Claude Code and Codex last wrote on this machine. Fetch them from the provider from now on? That uses your Claude Code access token.'
  const g = globalThis as unknown as { fetch: typeof fetch }
  const savedFetch = g.fetch
  const fetches: string[] = []
  g.fetch = (async (url: string | URL | Request) => {
    fetches.push(String(url))
    throw new Error('synthetic: no network in this test')
  }) as typeof fetch
  try {
    const kept = new Map<string, unknown>()
    await activateHost(makeFixture(), REPO, { settings: { 'tokenPace.codexQuotaSources': ['cacheFile', 'transcript'] }, globalState: kept })
    await waitOwnColdStart(state, 'the cold scan')
    await settle()
    const memento = JSON.stringify([...kept.entries()].sort(([a], [b]) => a.localeCompare(b)))
    const shown = state.messages.length
    for (const answer of ['Not now', undefined, 'Not now']) {
      state.answers.push(answer)
      await state.execute('tokenPace.refreshQuota')
      await settle()
    }
    const asked = state.messages.slice(shown)
    assert.deepEqual(asked.map((m) => [m.kind, m.text, m.actions]), [1, 2, 3].map(() => ['info', QUESTION, ['Show what is sent', 'Not now']]),
      `asked ${asked.filter((m) => m.text === QUESTION).length} of 3`)
    assert.equal(JSON.stringify([...kept.entries()].sort(([a], [b]) => a.localeCompare(b))), memento, 'a memento key changed')
    assert.equal(state.settings.get('tokenPace.quotaSource'), undefined, 'tokenPace.quotaSource was written')
    assert.deepEqual(fetches, [])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    g.fetch = savedFetch
  }
})

// ---------------------------------------------------------------------------
// 2.1 P4 (§3 A3 rules 4, 6, 7; §0a.1, §0a.2): the Windows project key — the host's one-time re-key
// ---------------------------------------------------------------------------

test('2.1 §3 A3 rules 4, 6, 7 (§0a.1, §0a.2): with the fold on (as on win32) a leader re-keys a 2.0.0 state once after the restore — the three providers of one folder on one key named App, the pressed chips mapped and stored once, one log line —; the next start does not; a 2.0.0 save over it is mapped in at the next start; a follower never re-keys — taking the lease over it re-keys once (2.1 fix pass, Review 1 F1) —; attribution none and keep never re-key; no cwd, instruction or other session_meta field reaches the log, the diagnostics, the state or the memento (2.0.0 states made by the readers under keep; the main-thread scan)', async () => {
  const { Aggregator } = require('../src/agg') as typeof import('../src/agg')
  const { configureRoots } = require('../src/discover') as typeof import('../src/discover')
  const { projectKeyOf, setKeyCase } = require('../src/project') as typeof import('../src/project')
  const { scan } = require('../src/scan') as typeof import('../src/scan')
  const { LEASE_RENEW_MS } = require('../src/lease') as typeof import('../src/lease')
  const fx = makeFixture()
  // Without dist/scanWorker.js: the scan runs in this thread, under the fold this test switched on.
  const bare = tmpDir('tp-fold-noworker')
  const SALT = '0f1e2d3c4b5a69788796a5b4c3d2e1f0'
  const W = T - 2 * 3_600_000
  const write = (file: string, lines: string[]): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, lines.join('\n') + '\n')
  }
  // One folder in all three programs: Claude Code's directory and Codex's cwd keep the case, Gemini CLI's marker is
  // lower-cased (as on Windows). A second Codex folder carries the leak markers; a third folder's transcript is gone.
  const claudeProject = path.join(fx.claudeDir, 'projects', '-Users-U-App')
  write(path.join(claudeProject, 'sess-fold-1.jsonl'), [
    claudeLine({ id: 'hf1', ts: W, cwd: '/Users/U/App', sessionId: 'sess-fold-1', usage: { input: 100, cacheRead: 40, output: 10 }, final: true }),
  ])
  const p2 = (n: number): string => String(n).padStart(2, '0')
  const d = new Date(W)
  const codexDay = path.join(fx.codexDir, 'sessions', String(d.getUTCFullYear()), p2(d.getUTCMonth() + 1), p2(d.getUTCDate()))
  write(path.join(codexDay, 'rollout-2026-01-01T01-00-00-thread-fold.jsonl'), [
    codexMeta({ ts: W, id: 'thread-fold', cwd: '/Users/U/App' }), codexTurnContext(W, 'gpt-5.4'), codexTaskStarted(W),
    codexTokenCount({ ts: W + 1000, total: { input: 700, cached: 100, output: 70, total: 770 } }),
  ])
  write(path.join(codexDay, 'rollout-2026-01-01T02-00-00-thread-leak.jsonl'), [
    JSON.stringify({ timestamp: iso(W), type: 'session_meta', payload: {
      id: 'thread-leak', originator: 'TP-LEAK-originator-host', cli_version: 'TP-LEAK-cli-host', cwd: '/Users/TP-LEAK-cwd-host/Leak',
      instructions: 'TP-LEAK-instructions-host', git: { repository_url: 'https://example.invalid/TP-LEAK-git-host' },
    } }),
    codexTurnContext(W, 'gpt-5.4'), codexTaskStarted(W), codexTokenCount({ ts: W + 2000, total: { input: 300, cached: 0, output: 30, total: 330 } }),
  ])
  const gone = path.join(fx.claudeDir, 'projects', '-Users-U-Gone', 'sess-gone.jsonl')
  write(gone, [claudeLine({ id: 'hg1', ts: W, cwd: '/Users/U/Gone', sessionId: 'sess-gone', usage: { input: 9, output: 1 }, final: true })])
  fs.cpSync(path.join(REPO, 'test', 'fixtures', 'gemini', 'gemini-dir'), fx.geminiDir, { recursive: true })
  // 2.1.3 review round 3 R9-1: the copied recordings are dated 2026-09-30; the activations below roll up against the
  // real clock under the default hour retention (45 days), so from 2026-11-14 on their hours folded into a day and the
  // sums below differed with no token lost. Re-dated by whole hours relative to this test's clock — the newest stamp in
  // the fixture (16:00) lands in W's hour —, the default retention path stays under test on every date.
  redateGeminiFixture(fx.geminiDir, Math.floor(W / 3_600_000) * 3_600_000 - Date.UTC(2026, 8, 30, 16))
  fs.writeFileSync(path.join(fx.geminiDir, 'tmp', 'app', '.project_root'), '/users/u/app\n')
  const ctx = { attribution: 'project' as const, projectSalt: SALT, hashProjects: false }
  const cased = projectKeyOf(SALT, '-Users-U-App')
  const folded = projectKeyOf(SALT, '-users-u-app')
  const goneKey = projectKeyOf(SALT, '-Users-U-Gone')
  /** A 2.0.0 state: the readers under keep (2.0.0's rule), with the window's salt; `more` read on top of `from`. */
  const v200 = async (from?: Snapshot, more?: string[]): Promise<Snapshot> => {
    setKeyCase('keep')
    configureRoots({ claude: [fx.claudeDir], codex: [fx.codexDir], gemini: [fx.geminiDir] })
    try {
      const agg = Aggregator.fromSnapshot(from, 'project', true)
      await scan(agg, { ctx, files: more })
      return JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
    } finally {
      configureRoots()
      setKeyCase('fold')
    }
  }
  const first200 = await v200()
  // The third folder's transcripts are gone, and its read position with it: no read position names its key (in the field
  // Token Pace never deletes one — this is a Claude directory moved or a setting changed since; 2.1 fix pass, Review 1 F2).
  fs.rmSync(path.dirname(gone), { recursive: true, force: true })
  delete first200.cursors[gone]
  assert.equal('projectKeyCase' in first200, false)
  const keysOf = (s: Snapshot, source: string): string[] => [...new Set(s.buckets.filter((b) => b.source === source).map((b) => b.project ?? '-'))].sort()
  assert.ok(keysOf(first200, 'claude').includes(cased) && keysOf(first200, 'codex').includes(cased))
  assert.deepEqual(keysOf(first200, 'gemini'), [folded])
  const sumsOf = (s: Snapshot): Record<string, number> => {
    const out: Record<string, number> = {}
    for (const b of s.buckets) out[`${b.source}|${b.res}|${b.hour ?? b.day}`] = (out[`${b.source}|${b.res}|${b.hour ?? b.day}`] ?? 0) + b.input + b.output + b.cacheRead + b.requests
    return out
  }
  const before = sumsOf(first200)
  /** The window's memento: the salt, and the pressed chips of both rows of the folder; writes of the UI state counted. */
  class CountingMemento extends Map<string, unknown> {
    uiWrites = 0
    set(k: string, v: unknown): this { if (k === 'tokenPace.ui') this.uiWrites++; return super.set(k, v) }
  }
  const gs = new CountingMemento([['tokenPace.projectSalt', SALT], ['tokenPace.ui', { projects: [cased, folded, goneKey] }]])
  gs.uiWrites = 0
  const settings = { 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': 'basename' }
  const WORDS = 'Project keys folded for Windows:'
  const said = (): string[] => state.log.filter((l) => l.message.startsWith(WORDS)).map((l) => l.message)
  const saved = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  fs.mkdirSync(fx.storage, { recursive: true })
  try {
    setKeyCase('fold')
    // (1) The first 2.1 start: re-keyed once, before the scan's catch-up.
    fs.writeFileSync(fx.stateFile, JSON.stringify(first200))
    await activateHost(fx, bare, { settings, globalState: gs })
    await waitOwnColdStart(state)
    // 2.1 fix pass (Review 1 F2) (pinned and changed: "(no file on disk names them)" → "(no read position names them)").
    assert.deepEqual(said(), ['Project keys folded for Windows: 2 key(s) merged into 2; 1 left as stored (no read position names them).'])
    await state.execute('tokenPace.copyDiagnostics')
    const outputs: Array<[string, string]> = [['log', state.logText()], ['diagnostics', state.clipboard.join('\n')]]
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    const s1 = saved()
    outputs.push(['state', JSON.stringify(s1)], ['memento', JSON.stringify([...gs])])
    for (const source of ['claude', 'codex', 'gemini']) assert.ok(keysOf(s1, source).includes(folded), source)
    for (const source of ['claude', 'codex']) assert.equal(keysOf(s1, source).includes(cased), false, source)
    // The gone folder's key is left as stored (its figures kept); the rest of the world read on from its cursors: equal.
    assert.ok(keysOf(s1, 'claude').includes(goneKey))
    assert.deepEqual(sumsOf(s1), before)
    assert.equal(s1.projects?.[folded]?.name, 'App')
    assert.equal(cased in (s1.projects ?? {}), false)
    // The pressed chips: mapped, the duplicate gone, the unnamed key kept — written once.
    assert.deepEqual((gs.get('tokenPace.ui') as { projects: string[] }).projects, [folded, goneKey])
    assert.equal(gs.uiWrites, 1)
    for (const [what, text] of outputs) {
      const at = text.indexOf('TP-LEAK')
      assert.equal(at, -1, `the ${what} holds a marker: …${text.slice(Math.max(0, at - 60), at + 60)}…`)
      assert.equal(text.includes('/Users/U/'), false, `the ${what} holds a working directory`)
    }
    // (2) The next start: the field says it — no pass, the figures equal, the memento not written.
    await activateHost(fx, bare, { settings, globalState: gs })
    await waitOwnColdStart(state)
    assert.deepEqual(said(), [])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    assert.deepEqual(sumsOf(saved()), before)
    assert.equal(gs.uiWrites, 1)
    assert.equal(s1.projectKeyCase, 'folded')
    // (3) A downgrade: 2.0.0 saves over it — the field dropped, a new session of the folder filed under the cased key.
    const added = path.join(claudeProject, 'sess-fold-2.jsonl')
    write(added, [claudeLine({ id: 'hf2', ts: W + 60_000, cwd: '/Users/U/App', sessionId: 'sess-fold-2', usage: { input: 7, output: 1 }, final: true })])
    const second200 = await v200(saved(), [added])
    assert.equal('projectKeyCase' in second200, false)
    assert.ok(keysOf(second200, 'claude').includes(cased))
    fs.writeFileSync(fx.stateFile, JSON.stringify(second200))
    await activateHost(fx, bare, { settings, globalState: gs })
    await waitOwnColdStart(state)
    // 2.1 fix pass (Review 1 F2) (pinned and changed: the log line's last clause, as in (1)).
    assert.deepEqual(said(), ['Project keys folded for Windows: 1 key(s) merged into 1; 1 left as stored (no read position names them).'])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    const s3 = saved()
    assert.equal(keysOf(s3, 'claude').includes(cased), false)
    assert.deepEqual(sumsOf(s3), sumsOf(second200))
    assert.equal(s3.projectKeyCase, 'folded')
    // (4) A follower with the 2.0.0 state: no pass, nothing written — the state's bytes and the memento as they were.
    // 2.1 fix pass (Review 1 F1): then the leader's window goes (its record expired) and this one takes the lease over —
    // the re-key runs at the takeover (`becomeLeader`), once, as at a first start. The session (3) added is gone again,
    // so what is on disk is first200's world and every sum is `before`.
    fs.rmSync(added, { force: true })
    const bytes = JSON.stringify(first200)
    fs.writeFileSync(fx.stateFile, bytes)
    fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
    const writes = gs.uiWrites
    const intervals = holdIntervals()
    try {
      await activateHost(fx, bare, { settings, globalState: gs })
      await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
      await sleep(300)
      assert.deepEqual(said(), [])
      assert.equal(fs.readFileSync(fx.stateFile, 'utf8'), bytes)
      assert.equal(gs.uiWrites, writes)
      fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() - 1000 }))
      const ingests = state.logText().split('Ingest:').length
      intervals.fire(LEASE_RENEW_MS)
      await waitFor('the leader role', () => state.logText().includes('Role: follower → leader'))
      await waitFor('the takeover\'s ingest', () => state.logText().split('Ingest:').length > ingests)
      assert.deepEqual(said(), ['Project keys folded for Windows: 2 key(s) merged into 2; 1 left as stored (no read position names them).'],
        'the window that took the lease over did not re-key the 2.0.0 state once')
      assert.deepEqual(disposeAll(LIVE.pop()!), [])
    } finally {
      intervals.restore()
    }
    const s4 = saved()
    assert.equal(s4.projectKeyCase, 'folded')
    for (const source of ['claude', 'codex', 'gemini']) assert.ok(keysOf(s4, source).includes(folded), source)
    for (const source of ['claude', 'codex']) assert.equal(keysOf(s4, source).includes(cased), false, source)
    assert.equal(cased in (s4.projects ?? {}), false)
    assert.ok(keysOf(s4, 'claude').includes(goneKey))
    assert.deepEqual(sumsOf(s4), before)
    // The pressed chips were folded at (1): nothing to map, nothing written.
    assert.equal(gs.uiWrites, writes)
    fs.rmSync(fx.leaderFile, { force: true })
    // (5) Attribution none: no key, no pass — and the field written.
    fs.writeFileSync(fx.stateFile, bytes)
    await activateHost(fx, bare, { settings: { 'tokenPace.attribution': 'none' }, globalState: gs })
    await waitOwnColdStart(state)
    assert.deepEqual(said(), [])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    assert.equal(saved().projectKeyCase, 'folded')
    // (6) keep (linux and darwin): no pass, no field, the keys as 2.0.0 made them.
    setKeyCase('keep')
    fs.writeFileSync(fx.stateFile, bytes)
    await activateHost(fx, bare, { settings, globalState: gs })
    await waitOwnColdStart(state)
    assert.deepEqual(said(), [])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    const kept = saved()
    assert.equal('projectKeyCase' in kept, false)
    assert.ok(keysOf(kept, 'claude').includes(cased))
  } finally {
    setKeyCase()
    configureRoots()
  }
})

test('2.1.1 audit A3-4 (a): a follower never reads the transcripts — Rescan, Clear Stored Data\'s token snapshot and an attribution or names switch read the leading window\'s snapshot instead of a cold scan', async () => {
  const fx = makeFixture()
  fs.mkdirSync(fx.storage, { recursive: true })
  fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
  const intervals = holdIntervals()
  try {
    await activateHost(fx, REPO, { settings: { 'tokenPace.attribution': 'none', 'tokenPace.showProjectNames': 'hash' } })
    await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
    await sleep(200)
    await state.execute('tokenPace.rescan')
    assert.match(state.logText(), /Re-read in a follower window: the leading window's snapshot is read instead of the transcripts\./)
    // Clear Stored Data with the token snapshot: the deletion, then the leader's table (none yet) — no read of ours.
    await state.execute('tokenPace.clearStoredData')
    const offered = state.quickPicks[state.quickPicks.length - 1]
    const snapshot = offered.items.find((i) => i.key === 'state')
    assert.ok(snapshot, offered.items.map((i) => String(i.label)).join(' | '))
    state.answers.push([snapshot], 'Delete')
    await state.execute('tokenPace.clearStoredData')
    // A switch of attribution, then of the names: the leading window re-reads, this one reads its snapshot.
    state.set('tokenPace.attribution', 'project')
    state.fireConfigChange(['tokenPace.attribution'])
    state.set('tokenPace.showProjectNames', 'basename')
    state.fireConfigChange(['tokenPace.showProjectNames'])
    await sleep(300)
    assert.match(state.logText(), /Attribution switched to "project" — the leading window re-reads; this one reads its snapshot\./)
    assert.match(state.logText(), /Project names switched to "basename" — the leading window re-reads; this one reads its snapshot\./)
    assert.doesNotMatch(state.logText(), /Cold start done/)
    assert.doesNotMatch(state.logText(), /re-reading the transcripts/)
    assert.equal(fs.existsSync(fx.stateFile), false, 'a follower wrote the shared snapshot')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    intervals.restore()
  }
})

// 2.1.1 audit A6-4: a follower watches state.json, quota.json and quotaHistory.json and reloaded all three on a change of
// any — the leader's five-minute history save and every quota write made each follower parse the whole token snapshot again.
test('2.1.1 audit A6-4: a follower reads the token snapshot again only when state.json changed — a write of quota.json or of the quota history reloads those alone; a new state.json is read', async () => {
  const fx = makeFixture()
  await seedSnapshot(fx, 8)
  fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
  // The module object itself (the bundle's namespace of it reads its properties at each call).
  const nodeFs = require('fs') as { readFileSync: typeof fs.readFileSync }
  const realRead = nodeFs.readFileSync
  let stateReads = 0
  const counting = function (this: unknown, ...args: unknown[]): unknown {
    if (typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(fx.stateFile)) stateReads++
    return (realRead as (...a: unknown[]) => unknown).apply(this, args)
  }
  nodeFs.readFileSync = counting as typeof fs.readFileSync
  try {
    await activateHost(fx, REPO)
    await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
    await sleep(1_500)
    stateReads = 0
    // The leader's history save and a quota write: the watcher fires, the follower reloads after its debounce.
    fs.writeFileSync(path.join(fx.storage, 'quotaHistory.json'), JSON.stringify({ version: 1, samples: [] }))
    fs.writeFileSync(path.join(fx.storage, 'quota.json'), JSON.stringify({}))
    await sleep(1_600)
    assert.equal(stateReads, 0, 'a quota or history write made the follower parse the token snapshot again')
    // The leader saves: the snapshot is read.
    const text = String(realRead(fx.stateFile, 'utf8'))
    fs.writeFileSync(fx.stateFile, text + ' ')
    await waitFor('the follower read the new snapshot', () => stateReads > 0)
  } finally {
    nodeFs.readFileSync = realRead
  }
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('2.1.3 F3 (R2-4): a follower\'s activation reads and restores the token snapshot once and builds the view model once; a write of quota.json alone reads neither the snapshot nor the quota history again, a write of the history reads it', async () => {
  const { DashboardProvider } = require('../src/dashboard') as typeof import('../src/dashboard')
  const fx = makeFixture()
  await seedSnapshot(fx, 8)
  const historyFile = path.join(fx.storage, 'quotaHistory.json')
  fs.writeFileSync(historyFile, JSON.stringify({ version: 1, samples: [] }))
  fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
  const nodeFs = require('fs') as { readFileSync: typeof fs.readFileSync }
  const realRead = nodeFs.readFileSync
  const reads = { state: 0, history: 0 }
  nodeFs.readFileSync = function (this: unknown, ...args: unknown[]): unknown {
    if (typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(fx.stateFile)) reads.state++
    if (typeof args[0] === 'string' && path.resolve(args[0]) === path.resolve(historyFile)) reads.history++
    return (realRead as (...a: unknown[]) => unknown).apply(this, args)
  } as typeof fs.readFileSync
  const builds = spyMethod(DashboardProvider.prototype as unknown as Record<string, unknown>, 'update')
  try {
    await activateHost(fx, REPO)
    // The activation as a whole — the restore before the role was known, the role, the first frame —, synchronous.
    assert.match(state.logText(), /Role: single → follower/)
    assert.deepEqual({ ...reads, builds: builds.count() }, { state: 1, history: 1, builds: 1 })
    // The follower shows the leader's snapshot: its usage is on the bar.
    await waitFor('the follower\'s figures', () => String(state.textOf(TOKENS_ITEM) ?? '').startsWith('Σ'))
    await sleep(1_500)
    reads.state = 0
    reads.history = 0
    // A quota poll of the leader: quota.json alone.
    fs.writeFileSync(path.join(fx.storage, 'quota.json'), JSON.stringify({}))
    await sleep(1_600)
    assert.deepEqual(reads, { state: 0, history: 0 }, 'a write of quota.json made the follower read the snapshot or the history again')
    // The leader's history save: the history is read, the snapshot is not.
    fs.writeFileSync(historyFile, JSON.stringify({ version: 1, samples: [] }) + ' ')
    await waitFor('the follower read the new history', () => reads.history > 0)
    assert.equal(reads.state, 0)
  } finally {
    nodeFs.readFileSync = realRead
    builds.restore()
  }
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('2.1.3 F3 (R2-4): a window that finds another window\'s lease at its start but gets the lease after all restores the snapshot again under the leader\'s rule — a 1.13 snapshot under session is read again, the log says why once, the figures are the transcripts\'', async () => {
  const { Lease } = require('../src/lease') as typeof import('../src/lease')
  const proto = Lease.prototype as unknown as { tryAcquire: (now?: number) => boolean }
  const realAcquire = proto.tryAcquire
  const fx = makeFixture()
  const seeded = await seedSnapshot(fx, 8)
  fs.writeFileSync(fx.stateFile, JSON.stringify({ ...seeded, version: 8, attribution: 'session' as const }))
  // The other window's lease stands when the activation looks; by the role's own check it is gone (its process ended).
  fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
  let first = true
  proto.tryAcquire = function (this: unknown, ...a: unknown[]): boolean {
    if (first) { first = false; return true }
    return (realAcquire as (...x: unknown[]) => boolean).apply(this, a)
  }
  try {
    const host = await activateHost(fx, REPO, { settings: { 'tokenPace.attribution': 'session' } })
    assert.match(state.logText(), /Role: single → leader/)
    await waitOwnColdStart(state)
    assert.equal(state.log.filter((l) => l.message.includes('The per-project figures of 1.14 need one re-read of the transcripts.')).length, 1)
    assert.ok(coldStartLines(state) > host.coldLinesAtStart)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    const after = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
    assert.equal(after.version, 9)
    assert.ok(after.buckets.length > 0 && after.buckets.every((b) => typeof b.project === 'string'))
  } finally {
    proto.tryAcquire = realAcquire
  }
})

test('2.1.1 audit A3-5: a token snapshot that is cut short, or of a version this build does not read, is kept as state.json.unreadable-<ms> before the transcripts are read again, and the log says so; a readable one is left alone', async () => {
  for (const [content, why] of [
    ['{"version":9,"buckets":[{"hour":1', 'it does not parse'],
    [JSON.stringify({ version: 10, buckets: [], cursors: {} }), 'its version 10 is not one this build reads'],
  ] as const) {
    const fx = makeFixture()
    fs.mkdirSync(fx.storage, { recursive: true })
    fs.writeFileSync(fx.stateFile, content)
    await activateHost(fx, REPO)
    await waitOwnColdStart(state)
    const kept = fs.readdirSync(fx.storage).filter((n) => n.startsWith('state.json.unreadable-'))
    assert.equal(kept.length, 1, fs.readdirSync(fx.storage).join(' | '))
    assert.equal(fs.readFileSync(path.join(fx.storage, kept[0]), 'utf8'), content)
    assert.ok(state.logText().includes(`The stored token snapshot cannot be used (${why}): the transcripts are read again, and the file is kept as ${kept[0]}.`), state.logText())
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // The next start reads the rebuilt snapshot and keeps nothing more.
    await activateHost(fx, REPO)
    await sleep(200)
    assert.equal(fs.readdirSync(fx.storage).filter((n) => n.startsWith('state.json.unreadable-')).length, 1)
    assert.doesNotMatch(state.logText(), /cannot be used/)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  }
})

test('2.1.3 R7-2: a version-9 snapshot whose lists are no lists starts the window and reads the transcripts; one the restore still throws on is kept as state.json.unreadable-<ms> — at activation and in a follower\'s reload — and the window goes on', async () => {
  // (a) Lists that are no lists: dropped, the transcripts read; activate() used to reject ('object is not iterable').
  const fx = makeFixture()
  fs.mkdirSync(fx.storage, { recursive: true })
  fs.writeFileSync(fx.stateFile, JSON.stringify({ version: 9, buckets: {}, cursors: {}, attribution: 'none', tools: 5, toolsTruncated: { a: 5 } }))
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.ok(state.registered.has('tokenPace.copyDiagnostics'), 'the window did not register its commands')
  assert.ok((state.textOf(TOKENS_ITEM) ?? '').includes('Σ'), state.textOf(TOKENS_ITEM) ?? '')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  // 2.1.3 FP (review B-4): beside valid buckets, a `tools` that is no list and a `toolsTruncated` that is an object — the
  // buckets are restored and kept, nothing is set aside: the wrong lists are read as none, not thrown on.
  const { emptyBucket } = require('../src/types') as typeof import('../src/types')
  const fxb = makeFixture()
  fs.mkdirSync(fxb.storage, { recursive: true })
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
  const kept = { ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, day), input: 77_777, requests: 1, outputFinal: 1 }
  fs.writeFileSync(fxb.stateFile, JSON.stringify({ version: 9, buckets: [kept], cursors: {}, attribution: 'none', tools: 5, toolsTruncated: {} }))
  await activateHost(fxb, REPO)
  await waitOwnColdStart(state)
  assert.deepEqual(fs.readdirSync(fxb.storage).filter((n) => n.startsWith('state.json.unreadable-')), [], 'the snapshot was set aside')
  assert.doesNotMatch(state.logText(), /cannot be used/)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const saved = JSON.parse(fs.readFileSync(fxb.stateFile, 'utf8')) as Snapshot
  assert.ok(saved.buckets.some((b) => b.res === 'd' && b.day === day && b.input === 77_777), 'the stored bucket was lost')

  // (b) A restore that throws all the same: the copy, the log line, an empty table and a cold scan.
  const { Aggregator } = require('../src/agg') as typeof import('../src/agg')
  const real = Aggregator.fromSnapshot
  const marked = (snap: unknown): boolean => typeof snap === 'object' && snap !== null && (snap as { marker?: unknown }).marker === 'r7-2'
  ;(Aggregator as unknown as { fromSnapshot: unknown }).fromSnapshot = function (snap: Snapshot | undefined, ...rest: unknown[]) {
    if (marked(snap)) throw new TypeError('synthetic restore failure')
    return (real as (...a: unknown[]) => unknown).call(this, snap, ...rest)
  }
  try {
    const content = JSON.stringify({ version: 9, buckets: [], cursors: {}, attribution: 'none', marker: 'r7-2' })
    const fx2 = makeFixture()
    fs.mkdirSync(fx2.storage, { recursive: true })
    fs.writeFileSync(fx2.stateFile, content)
    await activateHost(fx2, REPO)
    await waitOwnColdStart(state)
    const kept = fs.readdirSync(fx2.storage).filter((n) => n.startsWith('state.json.unreadable-'))
    assert.equal(kept.length, 1, fs.readdirSync(fx2.storage).join(' | '))
    assert.equal(fs.readFileSync(path.join(fx2.storage, kept[0]), 'utf8'), content)
    assert.ok(state.logText().includes(`The stored token snapshot cannot be used (it could not be restored (TypeError)): the transcripts are read again, and the file is kept as ${kept[0]}.`), state.logText())
    assert.equal(state.logText().includes('synthetic restore failure'), false, 'the log quotes the exception')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])

    // (c) A follower: its reload at activation keeps a copy too, and the window starts.
    const fx3 = makeFixture()
    fs.mkdirSync(fx3.storage, { recursive: true })
    fs.writeFileSync(fx3.stateFile, content)
    fs.writeFileSync(fx3.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
    await activateHost(fx3, REPO)
    await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
    assert.ok(state.registered.has('tokenPace.copyDiagnostics'), 'the follower did not register its commands')
    assert.ok(fs.readdirSync(fx3.storage).some((n) => n.startsWith('state.json.unreadable-')), fs.readdirSync(fx3.storage).join(' | '))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    (Aggregator as unknown as { fromSnapshot: unknown }).fromSnapshot = real
  }
})

test('2.1.1 audit A1b-1: a session whose lines are dated ahead of the clock is not active — the hot poll does not list it for as long as the skew lasts; within a minute ahead it is', async () => {
  const { scan, agg, discover } = lazy()
  const home = tmpDir('tp-poll-future')
  const at = (...p: string[]): string => path.join(home, 'projects', '-tmp-poll', ...p)
  const now = Date.now()
  const line = (id: string, ts: number, agentId?: string): string => claudeLine({ id, ts, agentId, usage: { input: 1 } })
  const ahead = at('s-ahead.jsonl')
  const agentAhead = at('s-quiet', 'subagents', 'agent-a1.jsonl')
  const quiet = at('s-quiet.jsonl')
  const near = at('s-near.jsonl')
  writeLines(ahead, [line('m1', now + 2 * HOUR)])
  writeLines(quiet, [line('m2', now - 5 * HOUR)])
  writeLines(agentAhead, [line('a1', now + 2 * HOUR, 'a1')])
  writeLines(near, [line('m3', now + 30_000)])
  discover.configureRoots({ claude: [home], codex: [path.join(home, 'codex')], gemini: [path.join(home, 'gemini')] })
  const a = new agg.Aggregator()
  await scan.scan(a)
  assert.deepEqual(scan.activeAgentSessions(a, now), [near])
})

// 2.1.2 C1 (audit A3-2): an attribution switch, a names switch and the same change found at a start re-read every
// transcript — the stored history the transcripts no longer hold is carried over that re-read, and an exit during it
// leaves the stored history on disk.
test('2.1.2 C1 (audit A3-2): attribution switched on — at a start and live — keeps the usage of a transcript Claude Code deleted: the totals of the snapshot stay, the deleted part under no project, the rest under its project; a window closed during the re-read leaves the stored history for the next start; switching off and on again changes nothing', async () => {
  const fx = makeFixture()
  addSyntheticProject(fx)
  const deleted = path.join(fx.claudeRoot, '-tmp-token-pace-synthetic', '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl')
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite', 'requests'] as const
  const total = (s: Snapshot): number[] => FIELDS.map((k) => s.buckets.reduce((n, b) => n + b[k], 0))
  const CARRY = /^Re-read: the stored history kept where the transcripts no longer hold it/
  const kept = new Map<string, unknown>()
  const start = async (attribution: string): Promise<void> => {
    await activateHost(fx, REPO, { globalState: kept, settings: { 'tokenPace.attribution': attribution } })
    await waitOwnColdStart(state)
  }
  // Under none: everything counted and saved.
  await start('none')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const full = total(stored())
  assert.ok(full[0] > 0)
  // Claude Code's 30-day cleanup deletes one transcript (190 input, 60 cache write, 500 cache read, 35 output, 3 replies).
  fs.rmSync(deleted)

  // (a) At a start under project: the re-read of what is on disk, the stored rest carried — the totals as stored.
  await start('project')
  // The carry follows the scan's answer in the same turn — before the frame the wait above saw.
  const carried = state.log.some((l) => CARRY.test(l.message))
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const a = stored()
  assert.equal(a.attribution, 'project')
  assert.deepEqual(total(a), full)
  assert.ok(carried, 'no carry line')
  const unattributed = a.buckets.filter((b) => b.project === '')
  assert.deepEqual([unattributed.reduce((n, b) => n + b.input, 0), unattributed.reduce((n, b) => n + b.cacheRead, 0)], [190, 500])
  assert.ok(a.buckets.some((b) => typeof b.project === 'string' && b.project !== ''), 'no bucket kept its project')
  // The next start reads on from its cursors: no re-read, no carry, the same totals.
  await start('project')
  await sleep(300)
  assert.equal(state.log.some((l) => CARRY.test(l.message)), false)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.deepEqual(total(stored()), full)

  // Off (folded, no re-read) and live on again: the same totals once more — nothing accumulates, nothing shrinks.
  await start('project')
  state.set('tokenPace.attribution', 'none')
  state.fireConfigChange(['tokenPace.attribution'])
  await sleep(200)
  const cold = coldStartLines(state)
  state.set('tokenPace.attribution', 'project')
  state.fireConfigChange(['tokenPace.attribution'])
  await waitColdStartLine(state, cold, 'the re-read for the attribution')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.deepEqual(total(stored()), full)
  assert.equal(stored().attribution, 'project')

  // (b) Under none again, then switched on live and the window closed before the re-read has answered: the exit save
  // writes the stored history, not the half-read table — and the next start under project re-reads and keeps it.
  await start('none')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.deepEqual(total(stored()), full)
  await start('none')
  state.set('tokenPace.attribution', 'project')
  state.fireConfigChange(['tokenPace.attribution'])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.equal(stored().attribution, 'none')
  assert.deepEqual(total(stored()), full)
  await start('project')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.deepEqual(total(stored()), full)
})

test('2.1.2 C1 (audit A3-2): a follower under project over its leader\'s none snapshot takes the lease over — the takeover\'s ingest re-reads what is on disk and carries the stored rest: the totals as stored, the deleted transcript\'s usage under no project', async () => {
  const { LEASE_RENEW_MS } = require('../src/lease') as typeof import('../src/lease')
  const fx = makeFixture()
  const deleted = path.join(fx.claudeRoot, '-tmp-token-pace-synthetic', '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl')
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const total = (s: Snapshot): number[] => (['input', 'output', 'cacheRead', 'cacheWrite', 'requests'] as const).map((k) => s.buckets.reduce((n, b) => n + b[k], 0))
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const full = total(stored())
  fs.rmSync(deleted)
  fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
  const intervals = holdIntervals()
  try {
    await activateHost(fx, REPO, { settings: { 'tokenPace.attribution': 'project' } })
    await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
    fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() - 1000 }))
    intervals.fire(LEASE_RENEW_MS)
    await waitFor('the leader role', () => state.logText().includes('Role: follower → leader'))
    await waitFor('the carry line', () => /Re-read: the stored history kept/.test(state.logText()))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    const after = stored()
    assert.equal(after.attribution, 'project')
    assert.deepEqual(total(after), full)
    assert.equal(after.buckets.filter((b) => b.project === '').reduce((n, b) => n + b.input, 0), 190)
  } finally {
    intervals.restore()
  }
})

// A watcher event during the debounce made a pending read of every known file one of the named file only. On macOS a new
// watcher is told of changes made just before it started (nodejs/node#54450), so a takeover's own watchers did it: the
// CI's macOS job waited in vain for the carry and for the "every known file" line of the tests around this one.
test('a read of every known file that waits for its debounce stays one when a watcher reports a file meanwhile — a takeover\'s, which carries the stored history, and the one-minute sweep\'s; a report alone reads the reported file only', async () => {
  const { LEASE_RENEW_MS } = require('../src/lease') as typeof import('../src/lease')
  const fx = makeFixture()
  const deleted = path.join(fx.claudeRoot, '-tmp-token-pace-synthetic', '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl')
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  fs.rmSync(deleted)
  const [reported] = (fs.readdirSync(fx.codexRoot, { recursive: true }) as string[]).filter((n) => n.endsWith('.jsonl')).map((n) => path.join(fx.codexRoot, n))
  fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
  const intervals = holdIntervals()
  const watchers = heldRecursiveWatchers()
  const ingests = (): string[] => state.log.filter((l) => l.message.startsWith('Ingest: ')).map((l) => l.message.split(' → ')[0])
  try {
    await activateHost(fx, REPO, { settings: { 'tokenPace.attribution': 'project' } })
    await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
    fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() - 1000 }))
    // The takeover: its watchers start and its ingest is armed in the same turn; the report comes before the ingest runs.
    intervals.fire(LEASE_RENEW_MS)
    assert.ok(state.logText().includes('Role: follower → leader'))
    assert.equal(watchers.report(reported), 1)
    await waitFor('the takeover\'s ingest', () => ingests().length === 1)
    assert.deepEqual(ingests(), ['Ingest: every known file'])
    assert.match(state.logText(), /Re-read: the stored history kept/)
    // The sweep, with a report before and one after its tick.
    watchers.report(reported)
    assert.equal(intervals.fire(60_000) > 0, true)
    watchers.report(reported)
    await waitFor('the sweep\'s ingest', () => ingests().length === 2)
    assert.equal(ingests()[1], 'Ingest: every known file')
    // A report alone: the one file.
    watchers.report(reported)
    await waitFor('the reported file\'s ingest', () => ingests().length === 3)
    assert.equal(ingests()[2], 'Ingest: 1 changed file(s)')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    watchers.restore()
    intervals.restore()
  }
})

test('2.1.2 C3 (audit R-3 (a)): the timed save while a takeover\'s re-read waits writes the stored history, not the half-read table; once the re-read is done it writes the carried result', async () => {
  const { LEASE_RENEW_MS } = require('../src/lease') as typeof import('../src/lease')
  const ROLLUP_MS = 6 * 60 * 60_000
  const fx = makeFixture()
  const deleted = path.join(fx.claudeRoot, '-tmp-token-pace-synthetic', '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl')
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const total = (s: Snapshot): number[] => (['input', 'output', 'cacheRead', 'cacheWrite', 'requests'] as const).map((k) => s.buckets.reduce((n, b) => n + b[k], 0))
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const full = total(stored())
  fs.rmSync(deleted)
  fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
  const intervals = holdIntervals()
  try {
    await activateHost(fx, REPO, { settings: { 'tokenPace.attribution': 'project' } })
    await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
    fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() - 1000 }))
    // The takeover sets the carry and arms its ingest (a debounce); before that ingest a roll-up marks the table changed
    // and the timed save comes.
    intervals.fire(LEASE_RENEW_MS)
    assert.ok(state.logText().includes('Role: follower → leader'))
    assert.ok(intervals.fire(ROLLUP_MS) > 0)
    assert.ok(intervals.fire(TIMED_SAVE_MS) > 0)
    await sleep(150)
    assert.equal(/Re-read: the stored history kept/.test(state.logText()), false, 'the ingest ran before the timed save — this test would prove nothing')
    const during = stored()
    assert.equal(during.attribution, 'none', 'the timed save wrote the half-read table')
    assert.deepEqual(total(during), full)
    await waitFor('the carry line', () => /Re-read: the stored history kept/.test(state.logText()))
    await waitFor('the ingest', () => intervals.fire(TIMED_SAVE_MS) > 0 && stored().attribution === 'project')
    assert.deepEqual(total(stored()), full)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    intervals.restore()
  }
})

test('2.1.2 C3 (audit R-3 (b)): a window that loses the lease while its switch\'s re-read reads drops the carry — the worker\'s answer applies none and the follower writes nothing; given the lease back, the takeover re-reads and carries the stored history', async () => {
  const { LEASE_RENEW_MS } = require('../src/lease') as typeof import('../src/lease')
  const fx = makeFixture()
  const deleted = path.join(fx.claudeRoot, '-tmp-token-pace-synthetic', '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl')
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const total = (s: Snapshot): number[] => (['input', 'output', 'cacheRead', 'cacheWrite', 'requests'] as const).map((k) => s.buckets.reduce((n, b) => n + b[k], 0))
  const CARRY = /^Re-read: the stored history kept/
  const carries = (): number => state.log.filter((l) => CARRY.test(l.message)).length
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const full = total(stored())
  fs.rmSync(deleted)
  // A gate before the real worker: the switch's worker waits for the go-file, then runs dist/scanWorker.js unchanged.
  const gate = tmpDir('tp-gated-c3')
  const wrapper = path.join(gate, 'gated-worker.js')
  const goFile = path.join(gate, 'go')
  fs.writeFileSync(wrapper, [
    "const { workerData } = require('worker_threads')",
    "const fs = require('fs')",
    'const wait = setInterval(() => {',
    `  if (!fs.existsSync(${JSON.stringify(goFile)})) return`,
    '  clearInterval(wait)',
    '  require(workerData.gateReal)',
    '}, 5)',
    '',
  ].join('\n'))
  type Threads = typeof import('worker_threads')
  const threads = require('worker_threads') as Threads
  const RealWorker = threads.Worker
  const made: Array<InstanceType<Threads['Worker']>> = []
  let gated = false
  class GatedWorker extends RealWorker {
    constructor(file: string | URL, options?: import('worker_threads').WorkerOptions) {
      if (gated) super(wrapper, { ...options, workerData: { ...(options?.workerData as object), gateReal: String(file) } })
      else super(file, options)
      made.push(this)
    }
  }
  (threads as { Worker: unknown }).Worker = GatedWorker
  const intervals = holdIntervals()
  try {
    await activateHost(fx, REPO)
    await waitOwnColdStart(state)
    const cold = coldStartLines(state)
    gated = true
    state.set('tokenPace.attribution', 'project')
    state.fireConfigChange(['tokenPace.attribution'])
    await waitFor('the switch\'s worker', () => made.length === 2)
    // Another window takes the lease while the re-read reads.
    fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
    intervals.fire(LEASE_RENEW_MS)
    await waitFor('the follower role', () => state.logText().includes('Role: leader → follower'))
    fs.writeFileSync(goFile, '')
    await waitColdStartLine(state, cold, 'the worker\'s answer')
    await sleep(100)
    assert.equal(carries(), 0, 'a follower applied the carry of a re-read it no longer leads')
    intervals.fire(TIMED_SAVE_MS)
    await sleep(100)
    assert.equal(stored().attribution, 'none', 'the follower wrote the snapshot')
    assert.deepEqual(total(stored()), full)
    // Given back: the takeover reads every transcript under project and carries the stored rest.
    fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() - 1000 }))
    intervals.fire(LEASE_RENEW_MS)
    await waitFor('the leader role', () => state.logText().includes('Role: follower → leader'))
    await waitFor('the takeover\'s carry', () => carries() === 1)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    assert.equal(stored().attribution, 'project')
    assert.deepEqual(total(stored()), full)
    assert.equal(carries(), 1)
  } finally {
    intervals.restore()
    ;(threads as { Worker: unknown }).Worker = RealWorker
    for (const w of made) void w.terminate()
  }
})

test('2.1.2 C3 (audit R-3 (c)): without the scan worker the main-thread fallback re-reads at a start under project and carries the stored history at once — the carry line, the snapshot under project with the stored totals, the deleted transcript\'s usage under no project', async () => {
  const fx = makeFixture()
  const deleted = path.join(fx.claudeRoot, '-tmp-token-pace-synthetic', '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl')
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const total = (s: Snapshot): number[] => (['input', 'output', 'cacheRead', 'cacheWrite', 'requests'] as const).map((k) => s.buckets.reduce((n, b) => n + b[k], 0))
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const full = total(stored())
  fs.rmSync(deleted)
  const bare = tmpDir('tp-noext-c3')
  // The sweep would carry what the fallback left: it is held, so the fallback alone counts.
  const intervals = holdIntervals()
  try {
    await activateHost(fx, bare, { settings: { 'tokenPace.attribution': 'project' } })
    await waitOwnColdStart(state, 'the fallback scan')
    assert.match(state.logText(), /falling back to the main thread/)
    assert.match(state.logText(), /Re-read: the stored history kept where the transcripts no longer hold it/)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    const after = stored()
    assert.equal(after.attribution, 'project')
    assert.deepEqual(total(after), full)
    assert.equal(after.buckets.filter((b) => b.project === '').reduce((n, b) => n + b.input, 0), 190)
  } finally {
    intervals.restore()
  }
})

// 2.1.2 C2 (audit A3-4 (b)): a follower's deletion of the token snapshot, the quota state or the quota history did not
// hold — the reading window keeps them in memory and writes them again. The follower takes the lease first; while another
// window holds it, those items stay, one message names them and where the command belongs, and the rest is deleted.
test('2.1.2 C2 (audit A3-4 (b)): Clear Stored Data in a follower — while another window holds the lease the token snapshot, the quota cache and the quota history stay and one warning names them; the view state goes; with the lease free the window takes it, deletes them and re-reads as the leader', async () => {
  const NOT_DELETED = 'Not deleted, because another VS Code window reads and writes this data: Token snapshot (state.json), Quota cache (quota.json), Quota history (quotaHistory.json). Run "Token Pace: Clear Stored Data…" in that window.'
  const fx = makeFixture()
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const quotaFile = path.join(fx.storage, 'quota.json')
  const historyFile = path.join(fx.storage, 'quotaHistory.json')
  fs.writeFileSync(quotaFile, JSON.stringify({ v: 1 }))
  fs.writeFileSync(historyFile, JSON.stringify({ v: 1, samples: [] }))
  const snapshotBefore = fs.readFileSync(fx.stateFile, 'utf8')
  fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
  const intervals = holdIntervals()
  try {
    await activateHost(fx, REPO, { globalState: new Map<string, unknown>([['tokenPace.ui', { range: 'week' }]]) })
    await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
    await sleep(200)
    const pick = async (keys: string[]): Promise<void> => {
      await state.execute('tokenPace.clearStoredData')
      const offered = state.quickPicks[state.quickPicks.length - 1]
      const chosen = keys.map((k) => offered.items.find((i) => i.key === k))
      assert.ok(chosen.every((c) => c !== undefined), offered.items.map((i) => String(i.key)).join(' | '))
      state.answers.push(chosen, 'Delete')
      await state.execute('tokenPace.clearStoredData')
      await settle()
    }
    // Held: the three the leader writes back stay; the view state, this window's, is deleted.
    const shown = state.messages.length
    await pick(['state', 'quota', 'history', 'ui'])
    const said = state.messages.slice(shown).filter((m) => m.kind === 'warning' && m.options?.modal !== true)
    assert.deepEqual(said.map((m) => m.text), [NOT_DELETED])
    assert.equal(fs.readFileSync(fx.stateFile, 'utf8'), snapshotBefore, 'the follower deleted the shared snapshot')
    assert.ok(fs.existsSync(quotaFile) && fs.existsSync(historyFile), 'the follower deleted the quota files')
    assert.equal(LIVE[LIVE.length - 1].globalState.get('tokenPace.ui', undefined), undefined, 'the view state was not deleted')
    assert.match(state.logText(), /Stored data kept: another window holds the lease and writes it \(3 item\(s\)\)\./)
    assert.doesNotMatch(state.logText(), /Cold start done/, 'a follower read the transcripts')
    // Only held items picked: nothing deleted, the same one warning, no dialog after it.
    const shown2 = state.messages.length
    await pick(['history'])
    assert.deepEqual(state.messages.slice(shown2).filter((m) => m.kind === 'warning' && m.options?.modal !== true).map((m) => m.text),
      ['Not deleted, because another VS Code window reads and writes this data: Quota history (quotaHistory.json). Run "Token Pace: Clear Stored Data…" in that window.'])
    assert.ok(fs.existsSync(historyFile))
    // The lease free (its holder gone): the window takes it, deletes the three and re-reads the transcripts as the leader.
    fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() - 1000 }))
    const shown3 = state.messages.length
    await pick(['state', 'quota', 'history'])
    assert.match(state.logText(), /Lease taken over for Clear Stored Data\./)
    assert.match(state.logText(), /Role: follower → leader/)
    assert.deepEqual(state.messages.slice(shown3).filter((m) => m.text.startsWith('Not deleted')), [])
    // Deleted as the reading window: the three removal lines (the new leader samples the current readings into a new
    // history file at once, as any leader after this deletion does).
    for (const item of ['Token snapshot (state.json)', 'Quota cache (quota.json)', 'Quota history (quotaHistory.json)']) {
      assert.ok(state.logText().includes(`Stored data removed: ${item}`), item)
    }
    await waitFor('the re-read of the new leader', () => /Cold start done/.test(state.logText()))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    intervals.restore()
  }
})

// 2.1.2 C2 (audit A2-2): a provider whose source list leaves out `poll` is not fetched (2.1.1) — Fetch Quota Now says so.
test('2.1.2 C2 (audit A2-2): Fetch Quota Now under poll with Codex\'s list without "poll" names tokenPace.codexQuotaSources in one message with Open Settings and fetches Claude only; both lists with "poll": no such message; under cache the cache sentence alone', async () => {
  const MSG = (setting: string): string => `Token Pace makes no fetch of its own while ${setting} leaves out “poll”. Add “poll” to it to fetch from the provider.`
  const g = globalThis as unknown as { fetch: typeof fetch }
  const savedFetch = g.fetch
  const fetches: string[] = []
  g.fetch = (async (url: string | URL | Request) => {
    fetches.push(String(url))
    return new Response(JSON.stringify({ five_hour: { utilization: 42, resets_at: null }, seven_day: { utilization: 20, resets_at: null } }),
      { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const run = async (over: Record<string, unknown>): Promise<Array<{ kind: string; text: string; actions: string[] }>> => {
    const globalState = new Map<string, unknown>([['networkConsent', 'granted']])
    await activateHost(makeFixture(), REPO, { settings: { 'tokenPace.quotaSource': 'poll', ...over }, globalState })
    await waitOwnColdStart(state, 'the cold scan')
    const shown = state.messages.length
    fetches.length = 0
    await state.execute('tokenPace.refreshQuota')
    await settle()
    const out = state.messages.slice(shown).map((m) => ({ kind: m.kind, text: m.text, actions: m.actions }))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    return out
  }
  try {
    const codexOut = await run({ 'tokenPace.codexQuotaSources': ['cacheFile', 'transcript'] })
    assert.deepEqual(codexOut.filter((m) => m.text.includes('leaves out')), [{ kind: 'info', text: MSG('tokenPace.codexQuotaSources'), actions: ['Open Settings'] }])
    const claudeOut = await run({ 'tokenPace.claudeQuotaSources': ['cacheFile', 'statusline', 'claudeJson'] })
    assert.deepEqual(claudeOut.filter((m) => m.text.includes('leaves out')).map((m) => m.text), [MSG('tokenPace.claudeQuotaSources')])
    assert.deepEqual(fetches, [], 'Claude was fetched although its list leaves out poll')
    // Both lists with poll: no such message — Codex's binary a path that is not there, so no child starts.
    const both = await run({ 'tokenPace.codexBinary': path.join(os.tmpdir(), 'no-codex-binary-here-c2') })
    assert.deepEqual(both.filter((m) => m.text.includes('leaves out')), [])
    const cache = await run({ 'tokenPace.quotaSource': 'cache', 'tokenPace.codexQuotaSources': ['cacheFile', 'transcript'] })
    assert.deepEqual(cache.filter((m) => m.text.includes('leaves out')), [])
  } finally {
    g.fetch = savedFetch
  }
})

// 2.1.2 C2 (audit L-2): Re-read Token History rebuilt from the transcripts on disk alone, so every bucket a deleted
// transcript held was gone — and the troubleshooting page recommends the command.
test('2.1.2 C2 (audit L-2): Re-read Token History keeps the usage of a deleted transcript before the first day the transcripts hold and replaces a wrong count after it; Clear Stored Data is still a fresh start', async () => {
  const fx = makeFixture()
  const dir = path.join(fx.claudeRoot, '-tmp-token-pace-synthetic')
  const old = path.join(dir, '1a2b3c4d-0000-4000-8000-00000000c2c2.jsonl')
  fs.writeFileSync(old, claudeLine({ id: 'msg_syn_c2_old', ts: T - 40 * 86_400_000, usage: { input: 500, output: 7 }, final: true }) + '\n')
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const claudeInput = (s: Snapshot): number => s.buckets.filter((b) => b.source === 'claude').reduce((n, b) => n + b.input, 0)
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.equal(claudeInput(stored()), 500 + 100 + 30 + 60)
  // Claude Code deleted the old transcript; and the snapshot holds a wrong count today (an older build's double count).
  fs.rmSync(old)
  const s = stored()
  const today = s.buckets.find((b) => b.source === 'claude' && b.input === 100 + 30)
  assert.ok(today, JSON.stringify(s.buckets.map((b) => [b.source, b.res, b.input])))
  today.input += 1000
  fs.writeFileSync(fx.stateFile, JSON.stringify(s))
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.equal(claudeInput(stored()), 500 + 1000 + 190)
  await state.execute('tokenPace.rescan')
  assert.match(state.logText(), /Re-read: the stored history kept where the transcripts no longer hold it \(before the first day they hold\) — 1 bucket\(s\)/)
  assert.equal(claudeInput(stored()), 500 + 190, 'the deleted transcript kept, the wrong count replaced')
  // A second Re-read changes nothing.
  await state.execute('tokenPace.rescan')
  assert.equal(claudeInput(stored()), 500 + 190)
  // Clear Stored Data with the token snapshot: what the transcripts hold, nothing carried.
  await state.execute('tokenPace.clearStoredData')
  const offered = state.quickPicks[state.quickPicks.length - 1]
  state.answers.push([offered.items.find((i) => i.key === 'state')], 'Delete')
  await state.execute('tokenPace.clearStoredData')
  assert.equal(claudeInput(stored()), 190)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

// 2.1.2 C3 (audit R-1): a transcript the re-read could not open although it is there (a lock, a permission) — under the
// `before` rule its provider's stored cells from the first day on were dropped while its read position resumed after
// them. The host names the files that are there: that provider keeps the `max` rule.
test('2.1.2 C3 (audit R-1): Re-read Token History while a transcript cannot be opened keeps its stored usage (its provider by the max rule); readable again, the next Re-read counts it from the transcripts alone with what was added', async (t) => {
  const fx = makeFixture()
  const locked = path.join(fx.claudeRoot, '-tmp-token-pace-synthetic', '1a2b3c4d-0000-4000-8000-00000000c3c3.jsonl')
  fs.writeFileSync(locked, claudeLine({ id: 'msg_syn_c3_locked', ts: T, usage: { input: 70, output: 3 }, final: true }) + '\n')
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const claudeInput = (s: Snapshot): number => s.buckets.filter((b) => b.source === 'claude').reduce((n, b) => n + b.input, 0)
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.equal(claudeInput(stored()), 190 + 70)
  fs.chmodSync(locked, 0o000)
  let canOpen = true
  try { fs.closeSync(fs.openSync(locked, 'r')) } catch { canOpen = false }
  try {
    if (canOpen) {
      t.skip('running with the right to open any file: the fault cannot be made')
      disposeAll(LIVE.pop()!)
      return
    }
    await state.execute('tokenPace.rescan')
    assert.match(state.logText(), /Re-read: the stored history kept where the transcripts no longer hold it \(before the first day they hold\)/)
    assert.equal(claudeInput(stored()), 190 + 70, 'the usage of the transcript that could not be opened was dropped')
  } finally {
    fs.chmodSync(locked, 0o644)
  }
  fs.appendFileSync(locked, claudeLine({ id: 'msg_syn_c3_next', ts: T + 1000, usage: { input: 5, output: 1 }, final: true }) + '\n')
  await state.execute('tokenPace.rescan')
  assert.equal(claudeInput(stored()), 190 + 70 + 5)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

// 2.1.2 C5 (audit T-6): the host's check of a stored file at Re-read Token History is `transcriptMayBeThere` (2.1.2 C4,
// F-2) — handing `fs.existsSync` instead, which says no for a file in a directory without the right to search it,
// passed every extension test.
test('2.1.2 C5 (audit T-6): Re-read Token History while a directory of transcripts cannot be searched keeps the stored usage of its file (its provider by the max rule, the log names it) — the host asks whether the file may be there, not fs.existsSync', async (t) => {
  const fx = makeFixture()
  const dir = path.join(fx.claudeRoot, '-tmp-token-pace-synthetic-t6')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, '1a2b3c4d-0000-4000-8000-00000000c5c6.jsonl')
  fs.writeFileSync(file, claudeLine({ id: 'msg_syn_c5_t6', ts: T, usage: { input: 70, output: 3 }, final: true }) + '\n')
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const claudeInput = (s: Snapshot): number => s.buckets.filter((b) => b.source === 'claude').reduce((n, b) => n + b.input, 0)
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.equal(claudeInput(stored()), 190 + 70)
  fs.chmodSync(dir, 0o000)
  try {
    if (fs.existsSync(file)) {
      t.skip('running with the right to search any directory: the fault cannot be made')
      disposeAll(LIVE.pop()!)
      return
    }
    await state.execute('tokenPace.rescan')
    assert.match(state.logText(), /Kept by the larger of the two, as the files are there but were not read: claude \(1 file\(s\)\)/)
    assert.equal(claudeInput(stored()), 190 + 70, 'the usage of the file in the directory that cannot be searched was dropped')
  } finally {
    fs.chmodSync(dir, 0o755)
  }
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

// ---------------------------------------------------------------------------
// 2.1.3 review round 3 R9-8: two commands and one failure branch the suite never ran
// ---------------------------------------------------------------------------

test('2.1.3 review round 3 R9-8: Cycle Status Bar Windows writes the next tokenPace.windowSelect of the cycle, says it, and the next run goes on from the value written — all → leading → worstPace, and auto back to all', async () => {
  const said = (): string[] => state.messages.filter((m) => m.text.startsWith('Token Pace: status bar windows')).map((m) => `${m.kind} ${m.text}`)
  await activateHost(makeFixture(), REPO)
  await waitOwnColdStart(state)
  assert.equal(state.settings.get('tokenPace.windowSelect'), 'all')
  await state.execute('tokenPace.cycleWindowSelect')
  await waitFor('the first message', () => said().length === 1)
  assert.equal(state.settings.get('tokenPace.windowSelect'), 'leading')
  await state.execute('tokenPace.cycleWindowSelect')
  await waitFor('the second message', () => said().length === 2)
  assert.equal(state.settings.get('tokenPace.windowSelect'), 'worstPace')
  assert.deepEqual(said(), ['info Token Pace: status bar windows — leading.', 'info Token Pace: status bar windows — worstPace.'])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  await activateHost(makeFixture(), REPO, { settings: { 'tokenPace.windowSelect': 'auto' } })
  await waitOwnColdStart(state)
  await state.execute('tokenPace.cycleWindowSelect')
  await waitFor('the message', () => said().length === 1)
  assert.equal(state.settings.get('tokenPace.windowSelect'), 'all')
  assert.deepEqual(said(), ['info Token Pace: status bar windows — all.'])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('2.1.3 review round 3 R9-8: Show Dashboard opens what tokenPace.dashboard.mode names — the Quick Pick, the markdown document, or the dashboard view — and nothing else', async () => {
  for (const mode of ['quickPick', 'markdown', 'webview'] as const) {
    await activateHost(makeFixture(), REPO, { settings: { 'tokenPace.dashboard.mode': mode } })
    await waitOwnColdStart(state)
    const count = (): [number, number, number] => [state.quickPickControls.length, state.documents.length,
      state.executedArgs.filter((c) => c.id === 'tokenPace.dashboard.focus').length]
    const before = count()
    await state.execute('tokenPace.showDashboard')
    const after = count()
    const opened = after.map((n, i) => n - before[i])
    assert.deepEqual(opened, mode === 'quickPick' ? [1, 0, 0] : mode === 'markdown' ? [0, 1, 0] : [0, 0, 1], mode)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  }
})

test('2.1.3 review round 3 R9-8: when the main-thread fallback scan fails too, the log says so and the window stays usable — its bar drawn, a command answered, and Re-read Token History reads every figure', async () => {
  const { Aggregator } = require('../src/agg') as typeof import('../src/agg')
  const proto = Aggregator.prototype as unknown as { isGoneFile: (...a: unknown[]) => boolean }
  const real = proto.isGoneFile
  let failures = 0
  proto.isGoneFile = function (this: unknown, ...a: unknown[]): boolean {
    if (failures === 0) { failures++; throw new Error('synthetic scan failure') }
    return real.apply(this, a)
  }
  try {
    // Without dist/scanWorker.js: the worker cannot start, the scan falls back to this thread, and that scan throws.
    await activateHost(makeFixture(), tmpDir('tp-fallback-fails'))
    await waitFor('the fallback failure', () => state.logText().includes('The fallback failed too: Error: synthetic scan failure'))
    assert.match(state.logText(), /falling back to the main thread/)
    await waitFor('the bar after the failed scan', () => !(state.textOf(TOKENS_ITEM) ?? '').includes('reading history'))
    for (const item of state.live()) assert.doesNotMatch(item.text, /NaN|undefined|Infinity/, `${item.id}: ${item.text}`)
    await state.execute('tokenPace.showUsageMarkdown')
    assert.ok(state.documents.length > 0, 'no usage document opened after the failed scan')
    await state.execute('tokenPace.rescan')
    await waitFor('the re-read', () => state.textOf(TOKENS_ITEM) === `Σ ${EXPECTED_BILLABLE} · 7d`)
    assert.equal(failures, 1)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    proto.isGoneFile = real
  }
})

test('2.1.3 R8-1: in Restricted Mode a poll writes no external quota cache file, although the setting asks for it and the write was allowed; once the workspace is trusted, the next poll writes it', async () => {
  // No request leaves the test: the provider's answer is a stand-in.
  const g = globalThis as unknown as { fetch: typeof fetch }
  const savedFetch = g.fetch
  let fetches = 0
  g.fetch = (async () => {
    fetches++
    return new Response(JSON.stringify({ five_hour: { utilization: 42, resets_at: null }, seven_day: { utilization: 20, resets_at: null } }),
      { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  try {
    const cache = path.join(tmpDir('tp-r81-cache'), 'claude-usage.json')
    await activateHost(makeFixture(), REPO, {
      settings: {
        'tokenPace.quotaSource': 'poll', 'tokenPace.writeQuotaCache': true, 'tokenPace.claudeQuotaFile': cache,
        'tokenPace.codexQuotaSources': ['cacheFile', 'transcript'],
      },
      globalState: new Map<string, unknown>([['networkConsent', 'granted'], ['writeConsent.writeQuotaCache', 'granted']]),
      trusted: false,
    })
    await waitOwnColdStart(state, 'the cold scan')
    await waitFor('the activation\'s fetch', () => fetches >= 1 && state.logText().includes('claude: quota fetched'))
    await settle()
    assert.equal(fs.existsSync(cache), false, 'the cache file was written in Restricted Mode')

    // The reader trusts the workspace: the write is the setting's and the consent's again.
    state.setTrusted(true)
    const before = fetches
    await state.execute('tokenPace.refreshQuota')
    await waitFor('the fetch after the trust', () => fetches > before)
    await waitFor('the cache file', () => fs.existsSync(cache))
    assert.equal(JSON.parse(fs.readFileSync(cache, 'utf8')).body?.five_hour?.utilization, 42)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    g.fetch = savedFetch
  }
})

test('2.1.3 F4 (R5-6\'s leftover): with no CLAUDE_CONFIG_DIR of VS Code\'s own, the activation names the Keychain item by the hash of the claudeCode.environmentVariables entry, as Claude Code started with it does', async () => {
  const credentials = require('../src/credentials') as typeof import('../src/credentials')
  assert.equal(process.env.CLAUDE_CONFIG_DIR, undefined)
  const fx = makeFixture()
  const dir = path.join(tmpDir('tp-f4-claude-code-env'), '.claude-work')
  try {
    // 2.1.3 FP (review R-3, pinned and changed): the entry's own string with its trailing separator — Claude Code hashes
    // the variable as it is started with it, not the resolved directory.
    await activateHost(fx, REPO, { settings: { 'claudeCode.environmentVariables': [{ name: 'CLAUDE_CONFIG_DIR', value: dir + path.sep }] } })
    await waitOwnColdStart(state, 'the cold scan')
    const suffix = crypto.createHash('sha256').update(dir + path.sep).digest('hex').slice(0, 8)
    assert.equal(credentials.keychainService(), `Claude Code-credentials-${suffix}`)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // A window without that entry names the plain item again.
    await activateHost(makeFixture(), REPO)
    await waitOwnColdStart(state, 'the cold scan')
    assert.equal(credentials.keychainService(), 'Claude Code-credentials')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    credentials.configureKeychainConfigDir(null)
  }
})

// ---------------------------------------------------------------------------
// 2.1.3 review round 3, F3 (performance)
// ---------------------------------------------------------------------------

test('2.1.3 F3 (R7-1): a write of the status-line mirror draws the bar at once and rebuilds the view model at the tick\'s cadence — five writes in two seconds make at most one whole build, not five', async () => {
  const { DashboardProvider } = require('../src/dashboard') as typeof import('../src/dashboard')
  const fx = makeFixture()
  fs.mkdirSync(fx.storage, { recursive: true })
  const mirror = path.join(fx.storage, 'statusline-mirror.json')
  const write = (input: number): void => {
    const tmp = `${mirror}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({
      schema_version: 1,
      written_at: Date.now(),
      payload: {
        rate_limits: { five_hour: { used_percentage: 44 } },
        context_window: { total_input_tokens: input, total_output_tokens: 1_000, context_window_size: 200_000 },
      },
    }))
    fs.renameSync(tmp, mirror)
  }
  write(100_000)
  const builds = spyMethod(DashboardProvider.prototype as unknown as Record<string, unknown>, 'update')
  try {
    await activateHost(fx, REPO, { settings: { 'tokenPace.statusBar.show': ['claudeQuota', 'context', 'tokens'] } })
    await waitOwnColdStart(state, 'the cold scan')
    await waitFor('the context entry', () => state.textOf('tokenPace.context') === 'ctx 50%')
    await sleep(600)
    const before = builds.count()
    const started = Date.now()
    // The bridge rewrites the mirror at every status-line run — here every 400 ms, past the watcher's 300 ms debounce.
    for (let i = 1; i <= 5; i++) {
      write(100_000 + i * 10_000)
      await sleep(400)
    }
    // The bar follows the newest reading at once — the watcher's frame draws it, not the next whole build.
    await waitFor('the context entry after the last write', () => state.textOf('tokenPace.context') === 'ctx 75%', 2_000)
    const span = Date.now() - started
    const whole = builds.count() - before
    // The one-second tick builds the whole model at most every VM_MIN_INTERVAL_MS (5 s): within this span at most one.
    assert.ok(span < 5_000, `the writes took ${span} ms`)
    assert.ok(whole <= 1, `${whole} whole view-model builds for five mirror writes in ${span} ms`)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    builds.restore()
  }
})

// 2.1.3 F3 (R2-10): the timed save had a five-second timer of its own that woke every window twelve times a minute to find
// nothing to save; the one-second tick looks instead.
test('2.1.3 F3 (R2-10): the timed save rides the one-second tick — no five-second timer of its own beside the agent poll\'s; the tick after a change saves it', async () => {
  const ROLLUP_MS = 6 * 60 * 60_000
  const fx = makeFixture()
  const intervals = holdIntervals()
  try {
    await activateHost(fx, REPO)
    await waitOwnColdStart(state)
    // One five-second timer is left: the agent poll's — the fixture's transcripts were just written, so its agents run.
    assert.match(state.logText(), /Agent poll: on, every 5 s/)
    assert.equal(intervals.periods().filter((ms) => ms === 5000).length, 1, `the window's timers: ${intervals.periods().join(', ')} ms`)
    const ino = (): number => fs.statSync(fx.stateFile).ino
    const first = ino()
    // A roll-up marks the table changed; the next tick saves it.
    assert.ok(intervals.fire(ROLLUP_MS) > 0)
    assert.ok(intervals.fire(1000) > 0)
    await waitFor('the timed save', () => ino() !== first)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    intervals.restore()
  }
})
