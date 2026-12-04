// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The wiring test: one real `activate()` against a fake extension host.
 *
 * Every other test in this suite exercises a module on its own. This one is the only
 * place where `extension.ts` itself runs — settings are read, roots are configured, the
 * cold scan goes through the worker, the quota cascade picks a source, the status bar is
 * filled, the snapshot is written and every command is registered. It is therefore also
 * the only place where a mistake in the *order* of those steps can be caught.
 *
 * Nothing here touches a real transcript. Two temporary directories are created per run:
 * one stands in for the home directory (so the hard-wired `~/.claude.json` cannot reach
 * the user's own file), the other holds invented Claude and Codex transcripts, an
 * invented quota cache and an invented credentials file. The credentials file exists for
 * one reason: its token must never appear in a log line or in the diagnostics report, and
 * an absent file could not prove that.
 */

import { strict as assert } from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import { after, before, test } from 'node:test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  agentResultLine, agentToolUseLine, apiErrorLine, claudeLine, codexMeta, codexTaskStarted, codexTokenCount, codexTurnContext, iso,
  journalKey, journalLine, LEAK_SESSION_ID, LEAK_STATUS_SECRETS, leakyStatusPayload, metaJson, promptLine, queueOperationLine, runRecordJson,
  snakeRateLimits, tmpDir, workflowResultLine, workflowToolUseLine, writeLeakyMirror,
} from './fixtures/helpers'
import {
  createFakeContext, createFakeVscode, disposeAll, FakeExtensionContext, fakeSecrets, FakeVscodeState, installVscodeStub,
} from './helpers/fakeVscode'
import { fakeAppServer, pgrepCount, pidAlive, pidGone } from './helpers/fakeAppServer'
// Shapes and constants only: agentTree.ts imports nothing, so loading it early reads no setting.
import { AgentTreeVm, EARLIER_KEY, emptyAgentTree, TreeNode } from '../src/agentTree'
// Type-only, so the bundle still requires `../src/extension` lazily — see `activateHost`, and
// `lazy` for the modules below it.
import type { TokenPaceApi } from '../src/extension'
import type { ViewModel } from '../src/viewModel'
import { bridgeBlocksDelete, hookMirrorNote } from '../src/storage'
import { MainRec, Snapshot, STATE_VERSION } from '../src/types'

/** Never a real key: the string is asserted *absent* from every output this test reads. */
const FAKE_TOKEN = 'sk-ant-oat01-SYNTHETIC-TEST-TOKEN-0000000000000000'

/** One instant for every synthetic record, so both scan paths produce identical buckets. */
const T = Date.now()

const CLAUDE_SESSION_ITEM = 'tokenPace.quota.claude.session.300'
const CLAUDE_WEEK_ITEM = 'tokenPace.quota.claude.weekly_all.10080'
const CODEX_ITEM = 'tokenPace.quota.codex.codex.300'
const TOKENS_ITEM = 'tokenPace.tokens'
const CONTEXT_ITEM = 'tokenPace.context'
const BUDGET_ITEM = 'tokenPace.budget'

/**
 * Σ of the synthetic transcripts, by the same rule `billable()` applies:
 * Claude counts input + cache write + output, Codex counts the uncached input instead.
 */
const EXPECTED_BILLABLE = (130 + 50 + 30) + (60 + 10 + 5) + ((200 - 50) + 40)

interface Fixture {
  home: string
  data: string
  claudeDir: string
  codexDir: string
  /** 2.0 P5: a `.gemini` directory of the fixture's own — absent unless a test writes recordings into it. */
  geminiDir: string
  storage: string
  claudeCache: string
  missingCodexCache: string
  claudeRoot: string
  codexRoot: string
  stateFile: string
  leaderFile: string
}

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

function findRepoRoot(start: string): string {
  let dir = start
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'build.mjs')) && fs.existsSync(path.join(dir, 'package.json'))) return dir
    const up = path.dirname(dir)
    if (up === dir) break
    dir = up
  }
  throw new Error(`no repository root above ${start}`)
}

const REPO = findRepoRoot(__dirname)

/**
 * 2.1.3 review round 3 R9-1: moves every ISO stamp (`2026-09-30T12:00:05.000Z`) in the files of a copied Gemini fixture
 * by `shiftMs` (a whole number of hours, so no reply changes its hour), in place. The file names keep their dates: the
 * reader takes a reply's time from its stamp, not from the name.
 */
function redateGeminiFixture(dir: string, shiftMs: number): void {
  assert.equal(shiftMs % 3_600_000, 0, 'a re-dating moves whole hours')
  const stamp = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue
    const file = path.join(entry.parentPath, entry.name)
    const text = fs.readFileSync(file, 'utf8')
    const moved = text.replace(stamp, (at) => new Date(Date.parse(at) + shiftMs).toISOString())
    if (moved !== text) fs.writeFileSync(file, moved)
  }
}

function makeFixture(): Fixture {
  const home = tmpDir('tp-home')
  const data = tmpDir('tp-data')
  const claudeDir = path.join(data, 'claude')
  const codexDir = path.join(data, 'codex')
  const storage = path.join(data, 'storage')

  // --- Claude transcripts: two models, three assistant messages, one project.
  const project = path.join(claudeDir, 'projects', '-tmp-token-pace-synthetic')
  fs.mkdirSync(project, { recursive: true })
  fs.writeFileSync(
    path.join(project, '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl'),
    [
      claudeLine({ id: 'msg_syn_a', ts: T, usage: { input: 100, cacheWrite: 50, cacheRead: 400, output: 20 }, final: true }),
      claudeLine({ id: 'msg_syn_b', ts: T, usage: { input: 30, cacheRead: 100, output: 10 }, final: true }),
      claudeLine({ id: 'msg_syn_c', ts: T, model: 'claude-sonnet-4-6', usage: { input: 60, cacheWrite: 10, output: 5 }, final: true }),
    ].join('\n') + '\n',
  )

  // --- The credentials file. Nothing in `auto` mode may read it, and this proves it.
  fs.writeFileSync(
    path.join(claudeDir, '.credentials.json'),
    JSON.stringify({ claudeAiOauth: { accessToken: FAKE_TOKEN, expiresAt: T + 3_600_000 } }),
  )

  // --- Codex rollout, in the dated layout Codex writes.
  const day = new Date(T)
  const p2 = (n: number): string => String(n).padStart(2, '0')
  const codexDay = path.join(
    codexDir, 'sessions', String(day.getUTCFullYear()), p2(day.getUTCMonth() + 1), p2(day.getUTCDate()),
  )
  fs.mkdirSync(codexDay, { recursive: true })
  fs.writeFileSync(
    path.join(codexDay, 'rollout-2026-01-01T00-00-00-thread-syn-0001.jsonl'),
    [
      codexMeta({ ts: T, id: 'thread-syn-0001' }),
      codexTurnContext(T, 'gpt-5.4-synthetic'),
      codexTaskStarted(T),
      codexTokenCount({
        ts: T,
        total: { input: 200, cached: 50, output: 40, total: 240 },
        rateLimits: snakeRateLimits({
          primary: { used_percent: 21, window_minutes: 300, resets_at: Math.floor(T / 1000) + 3600 },
          secondary: null,
        }),
      }),
    ].join('\n') + '\n',
  )

  // --- The external quota cache an independent poller would have written (schema v1).
  const claudeCache = path.join(data, 'cache', 'claude-usage.json')
  fs.mkdirSync(path.dirname(claudeCache), { recursive: true })
  fs.writeFileSync(claudeCache, JSON.stringify({
    schema_version: 1,
    source: 'claude',
    fetched_at: Math.floor(T / 1000),
    fail_count: 0,
    blocked_until: 0,
    writer: 'token-pace-test/0.0.0',
    body: {
      five_hour: { utilization: 37, resets_at: iso(T + 3 * 3_600_000) },
      seven_day: { utilization: 12, resets_at: iso(T + 3 * 86_400_000) },
    },
    providers_error: null,
  }, null, 1))

  return {
    home,
    data,
    claudeDir,
    codexDir,
    geminiDir: path.join(data, 'gemini', '.gemini'),
    storage,
    claudeCache,
    // Deliberately absent: the Codex reading then has to come from the transcript.
    missingCodexCache: path.join(data, 'cache', 'no-codex-cache-here.json'),
    claudeRoot: path.join(claudeDir, 'projects'),
    codexRoot: path.join(codexDir, 'sessions'),
    stateFile: path.join(storage, 'state.json'),
    leaderFile: path.join(storage, 'leader.json'),
  }
}

function settingsOf(fx: Fixture): Record<string, unknown> {
  return {
    'tokenPace.claudeDir': [fx.claudeDir],
    'tokenPace.codexDir': [fx.codexDir],
    // 2.0 P5: the fixture's own `.gemini` directory (none is written unless a test does) — never the machine's ~/.gemini.
    'tokenPace.geminiDir': [fx.geminiDir],
    'tokenPace.claudeQuotaFile': fx.claudeCache,
    'tokenPace.codexQuotaFile': fx.missingCodexCache,
    // A window wider than one day, so a run just after midnight still sees the fixtures.
    'tokenPace.summary.period': '7d',
    // Every window on screen, not just the one the default picks: the assertions below
    // are about what the status bar can render, not about which selection is the default.
    'tokenPace.windowSelect': 'all',
    // Exercises the debug branches — and puts every debug line under the token check.
    'tokenPace.debug': true,
  }
}

// ---------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------

interface Extension {
  activate(context: unknown): Promise<TokenPaceApi>
  deactivate(): void
}

interface Host {
  ctx: FakeExtensionContext
  state: FakeVscodeState
  ext: Extension
  /** What `activate()` resolved with — the extension-host smoke test reads the bar through it. */
  api: TokenPaceApi
  elapsedMs: number
  /**
   * 1.7 D-C: how many "Cold start done" lines the log held when this activation began — what
   * `waitColdStartLine` counts from.
   */
  coldLinesAtStart: number
}

/**
 * One fake host for the whole file.
 *
 * The bundle evaluates `require('vscode')` when `src/extension` is first loaded and keeps
 * the module object, so a later test cannot be handed a different one — every activation
 * shares this host and starts from `state.reset()`.
 */
const HOST = createFakeVscode()
installVscodeStub(HOST.api)
const state = HOST.state

/** Contexts whose subscriptions are still armed, newest last. */
const LIVE: FakeExtensionContext[] = []

/**
 * Activates the extension against the fake host.
 *
 * `../src/extension` is required lazily and only after the stub is in place: a static
 * import at the top of this file would pull `vscode` in before any test could run.
 */
interface ActivateOptions {
  /** Merged over `settingsOf(fx)` — the settings this activation reads. */
  settings?: Record<string, unknown>
  /** A `globalState` that survives the activation, for the once-per-machine memories. */
  globalState?: Map<string, unknown>
  /** `vscode.env.remoteName`: undefined is a local window, a string is WSL/SSH. */
  remoteName?: string
  /**
   * Answers for the dialogs of this activation, oldest first. They have to be queued
   * here rather than before the call: `state.reset()` clears the queue.
   */
  answers?: unknown[]
  /** `vscode.env.language` and the bundle VS Code would have loaded for it — the i18n seam's input. */
  language?: { tag: string; bundle?: Record<string, string> }
  /** 1.10 P4: `vscode.workspace.isTrusted` for this activation (the reset trusts it). */
  trusted?: boolean
  /** 1.10 Review 2 F1: `context.extensionMode` (the fake context's default is Development, 2). */
  extensionMode?: number
  /** 1.12 P9: the context's secret storage (`fakeSecrets()`), empty unless a test hands one in. */
  secrets?: Record<string, unknown>
}

async function activateHost(
  fx: Fixture,
  extensionPath: string,
  opts: ActivateOptions = {},
): Promise<Host> {
  // 1.7 D-C: an activation a failed test left armed goes before the next one begins — its scan,
  // its timers and its listeners would write into this test's recording. A passing test disposes
  // its own and says so (`disposeAll(LIVE.pop()!)`), so this finds nothing then.
  releaseAll()
  state.reset({ ...settingsOf(fx), ...(opts.settings ?? {}) })
  // After the reset: it clears the remote name and the answer queue along with every
  // other recording.
  state.setRemoteName(opts.remoteName)
  if (opts.language) state.setLanguage(opts.language.tag, opts.language.bundle)
  if (opts.trusted === false) state.setTrusted(false)
  state.answers.push(...(opts.answers ?? []))
  const ext = require('../src/extension') as Extension
  const ctx = createFakeContext({ storage: fx.storage, extensionPath, globalState: opts.globalState, secrets: opts.secrets })
  if (opts.extensionMode !== undefined) ctx.extensionMode = opts.extensionMode
  LIVE.push(ctx)
  const coldLinesAtStart = coldStartLines(state)
  const started = Date.now()
  const api = await ext.activate(ctx)
  return { ctx, state, ext, api, elapsedMs: Date.now() - started, coldLinesAtStart }
}

/**
 * Disposal is asserted per test; this only stops a *failing* test from hanging the run — and
 * (1.7 D-C, `activateHost`) from writing into the next test's recording.
 */
function releaseAll(): void {
  for (const ctx of LIVE.splice(0)) {
    try {
      disposeAll(ctx)
    } catch {
      /* the assertion that already failed is the interesting one */
    }
  }
}

/**
 * The timer functions as the process had them when this file was loaded, before any test wrapped
 * one. The two helpers below wait with these, so a probe that wraps the globals (1.6 R1,
 * `probeTimers`) counts the extension's timers and not the test's own waiting.
 */
const REAL_TIMERS = {
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  setInterval: globalThis.setInterval.bind(globalThis),
  clearInterval: globalThis.clearInterval.bind(globalThis),
}

async function waitFor(what: string, ok: () => boolean, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms
  for (;;) {
    if (ok()) return
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => REAL_TIMERS.setTimeout(r, 20))
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => REAL_TIMERS.setTimeout(r, ms))

/** How many "Cold start done" lines the shared log holds now. */
function coldStartLines(s: FakeVscodeState): number {
  return s.log.filter((l) => l.message.startsWith('Cold start done')).length
}

/**
 * 1.7 D-C: waits for this activation's own cold start — the Σ of the live tokens item.
 *
 * The fake host's log outlives an activation, so a "Cold start done" line proves nothing about
 * whose scan it was: until 1.7's guard in `coldScan`, the scan of an activation disposed a moment
 * before could write its line late, into the next test's recording. `textOf` reads only items
 * that are not disposed, a disposed activation draws no frame (`render` returns after `dispose`),
 * and the tokens item says "reading history…" until its own scan has ended — so only this
 * activation's scan can answer.
 */
async function waitOwnColdStart(s: FakeVscodeState, what = 'the cold start'): Promise<void> {
  await waitFor(what, () => (s.textOf(TOKENS_ITEM) ?? '').startsWith('Σ'))
}

/**
 * 1.7 D-C: the same wait for an activation whose settings hide the tokens item — a "Cold start
 * done" line beyond the ones the log held when it began (`Host.coldLinesAtStart`). Sound because a
 * disposed activation writes none after `dispose` (the guard in `coldScan`, proven by the test
 * "a cold scan whose worker answers after the window has gone …" below).
 */
async function waitColdStartLine(s: FakeVscodeState, since: number, what = 'the cold start'): Promise<void> {
  await waitFor(what, () => coldStartLines(s) > since)
}

/** One timer the probe saw armed. */
interface ProbedTimer {
  kind: 'timeout' | 'interval'
  ms: number
  /** Armed after the probe was told the window had gone. */
  late: boolean
  cleared: boolean
  fired: boolean
}

/**
 * 1.6 R1: wraps `setTimeout`, `setInterval`, `clearTimeout` and `clearInterval` from here on, and
 * records every timer armed through them — the extension's, as the helpers above wait with the
 * real ones. `disposed()` marks the moment the window went. `restore` puts the globals back and
 * clears whatever is still armed, so a failing assertion cannot leave a live interval that keeps
 * the run from ending. `render()` stays silent after dispose, so a tick left running shows on no
 * status bar item: only the timers themselves can say that one is.
 */
function probeTimers(): { disposed(): void; timers(): ProbedTimer[]; restore(): void } {
  const g = globalThis as unknown as Record<'setTimeout' | 'setInterval' | 'clearTimeout' | 'clearInterval', unknown>
  const saved = { setTimeout: g.setTimeout, setInterval: g.setInterval, clearTimeout: g.clearTimeout, clearInterval: g.clearInterval }
  const seen: Array<{ timer: ProbedTimer; handle: unknown }> = []
  const byHandle = new Map<unknown, ProbedTimer>()
  let late = false
  const arm = (kind: ProbedTimer['kind']) => (fn: unknown, ms?: number, ...args: unknown[]): unknown => {
    const timer: ProbedTimer = { kind, ms: ms ?? 0, late, cleared: false, fired: false }
    const run = typeof fn === 'function'
      ? (...a: unknown[]): unknown => { timer.fired = true; return (fn as (...b: unknown[]) => unknown)(...a) }
      : fn
    const real = kind === 'timeout' ? REAL_TIMERS.setTimeout : REAL_TIMERS.setInterval
    const handle = (real as (f: unknown, m?: number, ...r: unknown[]) => unknown)(run, ms, ...args)
    seen.push({ timer, handle })
    byHandle.set(handle, timer)
    return handle
  }
  // Node clears either kind with either function; so does the probe.
  const clear = (handle: unknown): void => {
    const timer = byHandle.get(handle)
    if (timer) timer.cleared = true
    REAL_TIMERS.clearTimeout(handle as ReturnType<typeof setTimeout>)
  }
  g.setTimeout = arm('timeout')
  g.setInterval = arm('interval')
  g.clearTimeout = clear
  g.clearInterval = clear
  return {
    disposed: () => { late = true },
    timers: () => seen.map((s) => s.timer),
    restore: () => {
      Object.assign(g, saved)
      for (const s of seen) if (!s.timer.cleared) REAL_TIMERS.clearTimeout(s.handle as ReturnType<typeof setTimeout>)
    },
  }
}

/** The text of the most recently opened read-only usage document. */
function lastMarkdown(): string {
  const doc = state.documents[state.documents.length - 1]
  assert.ok(doc, 'no usage document was opened')
  return doc.text
}

/**
 * The dashboard's own message channel: the provider the extension registered, resolved
 * against a fake webview view, so a test can send exactly what the page would send.
 */
function dashboardPost(): (m: unknown) => void {
  return openDashboard().post
}

/** The same fake view, and everything the provider posted to it, oldest first. */
function openDashboard(): { post: (m: unknown) => void; sent: unknown[] } {
  const provider = state.webviewProviders.get('tokenPace.dashboard') as
    { resolveWebviewView(view: unknown): void } | undefined
  assert.ok(provider, 'the dashboard view provider was not registered')
  const sink: Array<(m: unknown) => void> = []
  const sent: unknown[] = []
  provider.resolveWebviewView({
    visible: true,
    webview: {
      options: {},
      html: '',
      onDidReceiveMessage(fn: (m: unknown) => void): { dispose(): void } {
        sink.push(fn)
        return { dispose: () => undefined }
      },
      postMessage: (m: unknown) => {
        sent.push(m)
        return Promise.resolve(true)
      },
      cspSource: '',
    },
    onDidChangeVisibility: () => ({ dispose: () => undefined }),
    onDidDispose: () => ({ dispose: () => undefined }),
    show: () => undefined,
  })
  assert.equal(sink.length, 1, 'the dashboard did not subscribe to its webview')
  return { post: sink[0], sent }
}

/** Snapshot fields that must not depend on which thread did the scanning. */
function bucketFingerprint(file: string): string[] {
  return fingerprintOf(JSON.parse(fs.readFileSync(file, 'utf8')) as Snapshot)
}

function fingerprintOf(snap: Snapshot): string[] {
  return (snap.buckets as unknown as Array<Record<string, unknown>>)
    .map((b) => ['source', 'model', 'isSub', 'input', 'cacheWrite', 'cacheRead', 'output', 'requests']
      .map((k) => `${k}=${String(b[k])}`).join(' '))
    .sort()
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

const SAVED_ENV: Record<string, string | undefined> = {}
const ENV_KEYS = ['HOME', 'USERPROFILE', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'CLAUDE_SECURESTORAGE_CONFIG_DIR']

let fixture: Fixture

before(() => {
  fixture = makeFixture()
  for (const k of ENV_KEYS) SAVED_ENV[k] = process.env[k]
  // `~/.claude.json` is derived from os.homedir() and cannot be injected; moving the home
  // directory is the only way to keep this test off the developer's own file.
  process.env.HOME = fixture.home
  process.env.USERPROFILE = fixture.home
  delete process.env.CLAUDE_CONFIG_DIR
  delete process.env.CODEX_HOME
  delete process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR
  assert.equal(os.homedir(), fixture.home, 'the fake home must be in effect before activation')

  // The worker path needs dist/scanWorker.js. CI builds before it tests; a bare
  // `node --test` after a checkout does not, so build once rather than skip the path.
  if (!fs.existsSync(path.join(REPO, 'dist', 'scanWorker.js'))) {
    try {
      execFileSync(process.execPath, ['build.mjs'], { cwd: REPO, stdio: 'ignore' })
    } catch {
      // Without the bundle the extension falls back to the main thread, which the
      // second test asserts anyway — the run stays meaningful.
    }
  }
})

after(() => {
  releaseAll()
  for (const k of ENV_KEYS) {
    if (SAVED_ENV[k] === undefined) delete process.env[k]
    else process.env[k] = SAVED_ENV[k]
  }
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('activation reads the synthetic transcripts, fills the status bar and releases everything', async (t) => {
  // 1.6 R1: every timer this activation arms goes through the probe, from before `activate` to the
  // end of the test.
  const probe = probeTimers()
  t.after(() => probe.restore())
  const host = await activateHost(fixture, REPO)
  const { ctx } = host

  // --- activation does not wait for the scan -------------------------------
  assert.ok(host.elapsedMs < 2000 * (process.env.GITHUB_ACTIONS === 'true' ? 10 : 1), `activate() took ${host.elapsedMs} ms`)
  // Only microtasks have run since `void bootstrap()`, so the cold scan cannot be done.
  // (1.12 D6, pinned and changed: "reading history …" — no space before the English ellipsis.)
  assert.equal(state.textOf(TOKENS_ITEM), '$(sync~spin) reading history…')
  assert.equal(fs.existsSync(fixture.stateFile), false)

  await waitOwnColdStart(state, 'the cold scan')

  // The scan drops the quota memo, so the Codex window — which can only come from the
  // rollout that was just read — is on screen in the very frame that ends the scan.
  // Without that invalidation the memoised "unavailable" reading would stand for up to
  // five seconds, and this line would see `tokenPace.quota.codex.problem` instead.
  assert.ok(
    state.textOf(CODEX_ITEM) !== undefined,
    `the Codex window is not up yet: ${state.live().map((i) => i.id).join(', ')}`,
  )

  // --- the roots that were actually used -----------------------------------
  assert.match(state.logText(), new RegExp(`Claude roots: ${escapeRe(fixture.claudeRoot)}`))
  assert.match(state.logText(), new RegExp(`Codex roots:  ${escapeRe(fixture.codexRoot)}`))
  assert.match(state.logText(), /Role: single → leader/)

  // --- status bar ----------------------------------------------------------
  assert.deepEqual(
    state.live().map((i) => i.id).sort(),
    [CLAUDE_SESSION_ITEM, CLAUDE_WEEK_ITEM, CODEX_ITEM, TOKENS_ITEM].sort(),
  )
  const session = state.textOf(CLAUDE_SESSION_ITEM) ?? ''
  assert.match(session, /CC 5h/, session)
  assert.match(session, /\b37%/, session)
  assert.match(state.textOf(CLAUDE_WEEK_ITEM) ?? '', /\b12%/)
  // Codex has no cache file, so this figure can only have come from the rollout.
  assert.match(state.textOf(CODEX_ITEM) ?? '', /CDX 5h.*\b21%/)
  assert.equal(state.textOf(TOKENS_ITEM), `Σ ${EXPECTED_BILLABLE} · 7d`)
  for (const item of state.live()) {
    assert.doesNotMatch(item.text, /NaN|undefined|Infinity/, `${item.id}: ${item.text}`)
  }

  // --- the persisted snapshot ----------------------------------------------
  const snap = JSON.parse(fs.readFileSync(fixture.stateFile, 'utf8')) as {
    version: number
    buckets: unknown[]
    cursors: Record<string, unknown>
  }
  assert.equal(snap.version, STATE_VERSION)
  // 1.14 P4 (pinned and changed: 8 → 9, the project key on a bucket — §3 A2).
  assert.equal(snap.version, 9)
  // Two Claude models plus one Codex model, all in the same hour.
  assert.equal(snap.buckets.length, 3)
  assert.equal(Object.keys(snap.cursors).length, 2)

  // --- commands -------------------------------------------------------------
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')) as {
    contributes: { commands: Array<{ command: string }> }
  }
  const declared = manifest.contributes.commands.map((c) => c.command).sort()
  // Not an exact count: the manifest grows. Every declared command must exist, and no
  // command may be registered that the manifest does not declare.
  assert.ok(declared.length >= 20, `only ${declared.length} commands are declared`)
  assert.deepEqual([...state.registered.keys()].sort(), declared)
  for (const [id, count] of state.registered) assert.equal(count, 1, `${id} was registered ${count} times`)

  // --- diagnostics carry the roots and no secret ----------------------------
  await state.execute('tokenPace.copyDiagnostics')
  const report = state.clipboard[state.clipboard.length - 1]
  assert.ok(report && report.length > 0, 'no diagnostics were copied')
  // The temporary roots are outside the (temporary) home, so they appear verbatim.
  assert.ok(report.includes(fixture.claudeRoot), 'the Claude root is missing from the report')
  assert.ok(report.includes(fixture.codexRoot), 'the Codex root is missing from the report')
  assert.equal(report.includes(fixture.home), false, 'the home directory leaked into the report')
  assert.equal(report.includes('sk-ant'), false, 'a token-shaped string is in the report')
  assert.equal(report.includes(FAKE_TOKEN), false, 'the credentials token is in the report')
  assert.equal(state.logText().includes(FAKE_TOKEN), false, 'the credentials token reached a log line')
  assert.equal(state.logText().includes('sk-ant'), false, 'a token-shaped string reached a log line')

  // --- setRange rebuilds the view model -------------------------------------
  await state.execute('tokenPace.showUsageMarkdown')
  // The header line is the range; the "Last 30 days" row further down is a fixed
  // summary row that stats.ts writes whatever the range is.
  assert.match(lastMarkdown(), /^\*Last 30 days · \d{4}-\d\d-\d\d → /m)
  await state.execute('tokenPace.setRange', '7d')
  assert.equal((ctx.globalState.get<{ range: string }>('tokenPace.ui') ?? { range: '' }).range, '7d')
  await state.execute('tokenPace.showUsageMarkdown')
  assert.match(lastMarkdown(), /^\*Last 7 days · \d{4}-\d\d-\d\d → /m)
  // An unknown preset is ignored rather than accepted as a custom range.
  await state.execute('tokenPace.setRange', 'not-a-range')
  assert.equal((ctx.globalState.get<{ range: string }>('tokenPace.ui') ?? { range: '' }).range, '7d')

  // --- the gear in a section header opens that section's settings --------------
  const post = dashboardPost()
  const openings = (): Array<{ id: string; args: unknown[] }> =>
    state.executedArgs.filter((c) => c.id === 'workbench.action.openSettings')
  const before = openings().length
  post({ type: 'openSectionSettings', key: 'tools' })
  const opened = openings()
  assert.equal(opened.length, before + 1, 'the gear did not open the settings')
  // One `@id:` filter naming real settings — not a search term, and not the whole extension.
  assert.deepEqual(opened[opened.length - 1].args,
    ['@id:tokenPace.retentionDays,tokenPace.dashboard.sections'])
  post({ type: 'openSectionSettings', key: 'quota' })
  const quota = String(openings()[openings().length - 1].args[0])
  assert.match(quota, /^@id:tokenPace\./)
  assert.ok(quota.includes('tokenPace.quotaSource'), quota)
  assert.ok(quota.endsWith('tokenPace.dashboard.sections'), quota)
  // A key that is not a section, or a setting id smuggled in as one, never reaches a command.
  for (const key of ['tokenPace.debug', 'controls', 42]) {
    post({ type: 'openSectionSettings', key })
  }
  assert.equal(openings().length, before + 2, 'a message outside the allow-list opened settings')

  // --- the QuickPick view -----------------------------------------------------
  await state.execute('tokenPace.showUsageQuickPick')
  const quickPick = state.quickPickControls[state.quickPickControls.length - 1]
  assert.ok(quickPick, 'no QuickPick was created')
  assert.ok(quickPick.items.length > 0, 'the QuickPick is empty')
  assert.equal(quickPick.shown, true)
  for (const item of quickPick.items) {
    assert.equal(typeof item.label, 'string')
    // A separator is a heading: it carries a label and nothing else.
    if (item.kind === -1) {
      assert.equal(item.command, undefined, `a separator carries a command: ${String(item.label)}`)
      assert.equal(item.detail, undefined)
    }
  }

  // --- the status bar preview toggles ---------------------------------------
  await state.execute('tokenPace.previewStatusBar')
  assert.ok(state.live('tokenPace.preview.').length > 0, 'no preview items were created')
  await state.execute('tokenPace.previewStatusBar')
  assert.equal(state.live('tokenPace.preview.').length, 0, 'the preview did not clear itself')

  // --- teardown -------------------------------------------------------------
  const armed = probe.timers()
  // The probe sees the extension's timers at all: the tick, the save, the sweep … are intervals.
  assert.ok(armed.filter((x) => x.kind === 'interval').length >= 7, `the probe saw ${armed.length} timer(s)`)
  const failures = disposeAll(LIVE.pop()!)
  probe.disposed()
  assert.deepEqual(failures, [], 'a dispose() threw')
  host.ext.deactivate()
  assert.equal(state.live().length, 0, 'a status bar item survived disposal')

  // The one-second tick would build new items; after disposal nothing more may appear.
  const created = state.items.length
  await sleep(1500)
  assert.equal(state.items.length, created, 'a timer was still running after disposal')
  // 1.6 R1 — the timers themselves, since `render()` draws nothing after dispose: no interval is
  // left armed, nothing arms a timeout once the window has gone, and every timeout armed before
  // was cleared or has fired within the 1.5 s since.
  const timers = probe.timers()
  const describe = (list: ProbedTimer[]): string => list.map((x) => `${x.kind} ${x.ms} ms`).join(', ')
  const liveIntervals = timers.filter((x) => x.kind === 'interval' && !x.cleared)
  assert.deepEqual(liveIntervals, [], `interval(s) still armed after dispose: ${describe(liveIntervals)}`)
  const late = timers.filter((x) => x.late)
  assert.deepEqual(late, [], `timer(s) armed after dispose: ${describe(late)}`)
  const pending = timers.filter((x) => x.kind === 'timeout' && !x.late && !x.cleared && !x.fired)
  assert.deepEqual(pending, [], `timeout(s) armed before dispose, neither cleared nor fired: ${describe(pending)}`)
})

test('without dist/scanWorker.js the main-thread fallback produces the same counts', async () => {
  // 2.1.3 review round 3 R9-3: the worker run to compare against is this test's own — it took the fingerprint the first
  // test left in a module variable, and failed alone (a name pattern, a split of the file, another order).
  const viaWorker = makeFixture()
  await activateHost(viaWorker, REPO)
  await waitOwnColdStart(state, 'the worker scan')
  assert.doesNotMatch(state.logText(), /falling back to the main thread/, 'the comparison run did not scan in the worker')
  const workerFingerprint = bucketFingerprint(viaWorker.stateFile)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  const fx = makeFixture()
  const bare = tmpDir('tp-noext')
  await activateHost(fx, bare)

  await waitOwnColdStart(state, 'the fallback scan')

  // The fallback leaves through the same `finally`, so it drops the memo just as well.
  assert.match(state.textOf(CODEX_ITEM) ?? '', /\b21%/)

  assert.ok(workerFingerprint.length > 0, 'the worker run did not record a fingerprint to compare against')
  assert.match(state.logText(), /falling back to the main thread/)
  assert.equal(state.textOf(TOKENS_ITEM), `Σ ${EXPECTED_BILLABLE} · 7d`)
  assert.deepEqual(bucketFingerprint(fx.stateFile), workerFingerprint)

  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('a live foreign lease makes the window a follower: no cold scan, no snapshot', async () => {
  const fx = makeFixture()
  fs.mkdirSync(fx.storage, { recursive: true })
  // Our own pid is alive by definition, and the random lease id is never ours.
  fs.writeFileSync(fx.leaderFile, JSON.stringify({
    pid: process.pid,
    id: 'another-window-0123456789abcdef',
    // Inside 2 × TTL, so the lease counts as live rather than as a bogus clock.
    expiresAt: Date.now() + 120_000,
  }))

  await activateHost(fx, REPO)

  await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
  // Give a cold scan every chance to happen, then show that it did not.
  await sleep(300)

  assert.match(state.logText(), /Role: single → follower/)
  assert.doesNotMatch(state.logText(), /Cold start done/)
  assert.equal(fs.existsSync(fx.stateFile), false, 'a follower wrote the shared snapshot')
  // The lease record still belongs to the other window.
  const held = JSON.parse(fs.readFileSync(fx.leaderFile, 'utf8')) as { id: string }
  assert.equal(held.id, 'another-window-0123456789abcdef')
  // Quota still renders: a follower reads the same files the leader would.
  assert.match(state.textOf(CLAUDE_SESSION_ITEM) ?? '', /\b37%/)

  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.equal(fs.existsSync(fx.stateFile), false, 'a follower wrote the snapshot on the way out')
})

test('1.13 B7 (c): a follower takes the lease over at its next check once the leader\'s process is gone, and its quota manager then starts its own standing connection — the fake app-server, one child, ended with the window (§0a.4, §7a Q20; 1.12 A1 rule 2)', async (t) => {
  const { QuotaManager } = require('../src/quotaManager') as typeof import('../src/quotaManager')
  const { PersistentAppServer } = require('../src/appServer') as typeof import('../src/appServer')
  const { LEASE_RENEW_MS, LEASE_TTL_MS } = require('../src/lease') as typeof import('../src/lease')
  const dir = tmpDir('tp-lease-takeover')
  const fake = fakeAppServer(dir)
  // The one seam: the extension's QuotaManager finds "codex" in the scratch folder and starts the stand-in through the
  // fixture's spawner — never the real binary. Everything else is the extension's own.
  const proto = QuotaManager.prototype as unknown as { ensureAppServer: () => void }
  const realEnsure = proto.ensureAppServer
  proto.ensureAppServer = function (this: { deps: Record<string, unknown> }): void {
    this.deps.findCodexBinary = () => path.join(dir, 'codex')
    this.deps.createAppServer = (bin: string, log: (m: string) => void) => new PersistentAppServer(bin, log, { spawnChild: fake.spawnChild })
    realEnsure.apply(this)
  }
  // No request leaves the test: without a token the Claude side fetches nothing, and a fetch would be recorded here.
  const g = globalThis as { fetch: typeof fetch }
  const realFetch = g.fetch
  const fetches: string[] = []
  g.fetch = (async (url: string | URL | Request) => {
    fetches.push(String(url))
    throw new Error('synthetic: no network in this test')
  }) as typeof fetch
  const savedToken = process.env.CLAUDE_CODE_OAUTH_TOKEN
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN
  const intervals = holdIntervals()
  // The leading window's process: a child that runs until the test "crashes" it (§0b.10: killed in the finally too).
  const leader = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
  const started = Date.now()
  try {
    assert.ok(typeof leader.pid === 'number' && leader.pid > 0 && pidAlive(leader.pid))
    const fx = makeFixture()
    fs.rmSync(path.join(fx.claudeDir, '.credentials.json'), { force: true })
    fs.mkdirSync(fx.storage, { recursive: true })
    // Its last renewal a moment ago: the whole TTL ahead, another window's id.
    fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: leader.pid, id: 'crashed-window-0123456789abcdef', expiresAt: Date.now() + LEASE_TTL_MS }))
    await activateHost(fx, REPO, {
      settings: { 'tokenPace.quotaSource': 'poll', 'tokenPace.credentials.keychain': false },
      globalState: new Map<string, unknown>([['networkConsent', 'granted']]),
    })
    await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
    // A follower never scans: give its first frame and its first quota tick every chance, then show that no child ran.
    await sleep(300)
    // A follower keeps no child: its quota tick — the same interval as the lease's — starts none.
    assert.ok(intervals.fire(LEASE_RENEW_MS) >= 2, 'the lease\'s and the quota\'s intervals are not armed')
    await sleep(100)
    assert.equal(fake.children.length, 0, 'a follower started the app-server')
    assert.doesNotMatch(state.logText(), /Role: follower → leader/)
    // The leader's window crashes: its process ends (killed and reaped), its record stays as fresh as it was.
    const exited = new Promise<void>((resolve) => leader.once('exit', () => resolve()))
    leader.kill('SIGKILL')
    await exited
    assert.ok(await pidGone(leader.pid, 5000), 'the leader\'s process is still there')
    // The next check — one interval later — takes the lease over.
    intervals.fire(LEASE_RENEW_MS)
    await waitFor('the leader role', () => state.logText().includes('Role: follower → leader'))
    const held = JSON.parse(fs.readFileSync(fx.leaderFile, 'utf8')) as { pid: number; id: string }
    assert.equal(held.pid, process.pid)
    assert.notEqual(held.id, 'crashed-window-0123456789abcdef')
    // The new leader's next quota tick starts its own standing connection — one child — and reads over it.
    intervals.fire(LEASE_RENEW_MS)
    await waitFor('the standing connection', () => state.logText().includes('codex: app-server started as a standing connection'))
    await waitFor('a read over it', () => fake.reads() >= 1)
    assert.equal(fake.children.length, 1)
    assert.deepEqual(fake.argsSeen, [['app-server', '--stdio']])
    const child = fake.children[0]
    assert.ok(typeof child.pid === 'number' && pidAlive(child.pid))
    await state.execute('tokenPace.copyDiagnostics')
    assert.match(state.clipboard[state.clipboard.length - 1], /^codex connection — mode persistent · state ready · restarts 0 in the last hour · /m)
    // Closed, the window ends its child (1.12 A4 rule 3).
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    assert.ok(await pidGone(child.pid, 5000), 'the standing child outlived its window')
    assert.deepEqual(fetches, [])
  } finally {
    intervals.restore()
    proto.ensureAppServer = realEnsure
    g.fetch = realFetch
    if (savedToken === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN
    else process.env.CLAUDE_CODE_OAUTH_TOKEN = savedToken
    fake.killAll()
    if (leader.exitCode === null && leader.signalCode === null) leader.kill('SIGKILL')
  }
  if (typeof leader.pid === 'number') assert.ok(await pidGone(leader.pid, 5000))
  for (const c of fake.children) if (typeof c.pid === 'number') assert.ok(await pidGone(c.pid, 5000))
  assert.equal(pgrepCount(fake.marker) ?? 0, 0, 'a fake app-server is left')
  t.diagnostic(`1.13 B7 (c): activation, the takeover, the child and its end in ${Date.now() - started} ms`)
})

/** The same fixture with both transcript roots removed: nothing to read anywhere. */
function makeEmptyFixture(): Fixture {
  const fx = makeFixture()
  fs.rmSync(fx.claudeRoot, { recursive: true, force: true })
  fs.rmSync(fx.codexRoot, { recursive: true, force: true })
  return fx
}

test('on a remote host with no transcripts the hint writes remote.extensionKind and offers a reload', async () => {
  const fx = makeEmptyFixture()
  const shared = new Map<string, unknown>()

  await activateHost(fx, REPO, {
    remoteName: 'wsl',
    globalState: shared,
    answers: ['Run Token Pace locally', 'Reload Window'],
    settings: {
      // No offer to fetch: this test is about the remote hint, and a second dialog
      // would eat the queued answers.
      'tokenPace.quotaSource': 'cache',
      // An unrelated entry that must survive: the setting is a map others share.
      'remote.extensionKind': { 'some.other-extension': ['workspace'] },
    },
  })

  await waitFor(
    'the remote hint',
    () => state.messages.some((m) => m.text.includes('remote "wsl"')),
  )
  const hint = state.messages.find((m) => m.text.includes('remote "wsl"'))!
  assert.deepEqual(hint.actions, ['Run Token Pace locally', 'Open Settings', 'Not now'])

  await waitFor('the reload prompt', () => state.executed.includes('workbench.action.reloadWindow'))
  assert.deepEqual(state.settings.get('remote.extensionKind'), {
    'some.other-extension': ['workspace'],
    'frederik.token-pace': ['ui'],
  })
  assert.equal(shared.get('tokenPace.remoteHintShown'), true)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  // --- once per machine, whatever the answer was --------------------------
  await activateHost(fx, REPO, {
    remoteName: 'wsl',
    globalState: shared,
    settings: { 'tokenPace.quotaSource': 'cache' },
  })
  await waitOwnColdStart(state, 'the second bootstrap')
  await sleep(200)
  assert.equal(
    state.messages.some((m) => m.text.includes('remote "wsl"')),
    false,
    'the hint was shown a second time',
  )
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('clear stored data lists the shared cache and says the bridge has to go first', async () => {
  const fx = makeFixture()
  // A status line that is ours: the record and the settings file agree.
  const installed = 'node /opt/token-pace/dist/statusline-bridge.js'
  fs.writeFileSync(
    path.join(fx.claudeDir, 'settings.json'),
    JSON.stringify({ statusLine: { type: 'command', command: installed } }),
  )
  const shared = new Map<string, unknown>([
    // The opt-in was granted at some point, so the shared file is ours to offer.
    ['writeConsent.writeQuotaCache', 'granted'],
    ['tokenPace.bridge', { previous: undefined, installedCommand: installed, at: T }],
  ])

  await activateHost(fx, REPO, { globalState: shared })
  await waitOwnColdStart(state, 'the cold scan')

  // --- the list itself ------------------------------------------------------
  await state.execute('tokenPace.clearStoredData')
  const offered = state.quickPicks[state.quickPicks.length - 1]
  assert.ok(offered, 'no pick list was shown')
  const cache = offered.items.find((i) => i.key === 'externalQuota')
  assert.ok(cache, `the shared quota cache is missing: ${offered.items.map((i) => i.label).join(' | ')}`)
  assert.ok(String(cache.detail).includes(fx.claudeCache), 'the Claude cache path is not named')
  assert.ok(String(cache.detail).includes(fx.missingCodexCache), 'the Codex cache path is not named')

  // The bridge line is a statement, not a deletable item: no key, and a separator above it.
  const bridgeLine = offered.items.find((i) => i.detail === bridgeBlocksDelete())
  assert.ok(bridgeLine, 'the installed bridge is not mentioned')
  assert.equal(bridgeLine.key, undefined)
  assert.ok(String(bridgeLine.detail).includes('Disconnect Claude Status Line'))
  assert.ok(offered.items.some((i) => i.kind === -1), 'the bridge line has no separator above it')

  // --- picking only that line deletes nothing -------------------------------
  const before = state.messages.length
  state.answers.push([bridgeLine])
  await state.execute('tokenPace.clearStoredData')
  assert.equal(state.messages.length, before, 'a confirmation was asked for an empty selection')
  assert.equal(fs.existsSync(fx.claudeCache), true)

  // --- and the shared file really is deleted --------------------------------
  state.answers.push([cache], 'Delete')
  await state.execute('tokenPace.clearStoredData')
  assert.equal(fs.existsSync(fx.claudeCache), false, 'the shared quota cache survived')
  assert.equal(fs.existsSync(fx.stateFile), true, 'an item that was not picked was deleted')
  const confirm = state.messages[state.messages.length - 1]
  assert.match(confirm.text, /Delete 1 stored item/)

  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

// 2.1.2 C3 (audit L-4): the message after a delete that failed named the stored keys (`prompts`, `state`), not the
// labels the dialog listed.
test('2.1.2 C3 (audit L-4): a stored item that cannot be deleted is named in the warning by the label the list showed, not by its key', async () => {
  const fx = makeFixture()
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  // prompts.json as a directory with a file in it: unlinking it fails.
  const prompts = path.join(path.dirname(fx.stateFile), 'prompts.json')
  fs.rmSync(prompts, { force: true })
  fs.mkdirSync(prompts)
  fs.writeFileSync(path.join(prompts, 'keep'), '')
  try {
    await state.execute('tokenPace.clearStoredData')
    const offered = state.quickPicks[state.quickPicks.length - 1]
    const item = offered.items.find((i) => i.key === 'prompts')
    assert.ok(item, `prompts.json is not offered: ${offered.items.map((i) => i.label).join(' | ')}`)
    state.answers.push([item], 'Delete')
    await state.execute('tokenPace.clearStoredData')
    const warning = state.messages.find((m) => m.text.startsWith('Token Pace: could not delete'))
    assert.ok(warning, state.messages.map((m) => m.text).join(' | '))
    assert.equal(warning.text, 'Token Pace: could not delete Prompts (prompts.json).')
  } finally {
    fs.rmSync(prompts, { recursive: true, force: true })
  }
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the bundle Token Pace reads for VS Code\'s language reaches the dialogs under `auto` (1.9 A2 test 6; rewritten from 1.8\'s "the bundle VS Code loaded")', async () => {
  // 1.8 fed the seam `vscode.l10n.bundle`; 1.9 reads `l10n/bundle.l10n.<id>.json` itself, through
  // `asAbsolutePath` — the fixture's extension path is the repository. The table VS Code would have
  // loaded is set to a different synthetic one, so a build that still read it would show that.
  const fx = makeEmptyFixture()
  const de = JSON.parse(fs.readFileSync(path.join(REPO, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  // 2.0 P5 (pinned and changed: the hint names the third provider — §3 B1 rule 10).
  const key = Object.keys(de).find((k) => k.startsWith('Token Pace found no Claude Code, Codex or Gemini CLI transcripts'))
  assert.ok(key, 'the remote hint has no German entry')
  const buttons = ['Run Token Pace locally', 'Open Settings', 'Not now'].map((k) => de[k])
  assert.ok(buttons.every((b) => typeof b === 'string' && b.length > 0), 'a button of the remote hint has no German entry')
  const expected = de[key].replace('{0}', 'wsl')
  const synthetic = Object.fromEntries(['Run Token Pace locally', 'Open Settings', 'Not now', 'Reload Window', key]
    .map((k) => [k, `SYNTHETIC ${k}`]))

  await activateHost(fx, REPO, {
    remoteName: 'wsl',
    globalState: new Map<string, unknown>(),
    language: { tag: 'de', bundle: synthetic },
    // Answered with the German labels: the code has to compare against what it showed.
    answers: [buttons[0], de['Reload Window']],
    settings: { 'tokenPace.quotaSource': 'cache' },
  })

  await waitFor('the German remote hint', () => state.messages.some((m) => m.text === expected))
  const hint = state.messages.find((m) => m.text === expected)!
  assert.deepEqual(hint.actions, buttons)
  await waitFor('the reload prompt', () => state.executed.includes('workbench.action.reloadWindow'))
  const reload = state.messages.find((m) => m.actions.includes(de['Reload Window']))
  assert.ok(reload, 'the reload prompt was not shown with the German button')
  assert.equal(reload.text, de['Token Pace will run on the local machine after a window reload.'])
  assert.equal(state.messages.some((m) => m.text.includes('SYNTHETIC') || m.actions.some((a) => a.includes('SYNTHETIC'))), false,
    'a dialog took its words from vscode.l10n.bundle')
  assert.match(state.logText(), new RegExp(`Language: auto → de \\(${Object.keys(de).length} strings, Intl de\\)`))

  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

/**
 * 1.9 A2: an extension folder of its own for the language tests — `l10n/` with the bundles a test
 * names (a synthetic French one, the repository's German one), `dist/` the repository's, so the
 * cold scan runs in its worker as it does from the repository.
 */
function languageFolder(bundles: Record<string, string>): string {
  const dir = tmpDir('tp-ext-l10n')
  fs.mkdirSync(path.join(dir, 'l10n'), { recursive: true })
  for (const [id, text] of Object.entries(bundles)) fs.writeFileSync(path.join(dir, 'l10n', `bundle.l10n.${id}.json`), text)
  fs.symlinkSync(path.join(REPO, 'dist'), path.join(dir, 'dist'), 'dir')
  return dir
}

/** Counts the calls of one prototype method from `mark()` on; `restore()` puts the method back. */
function spyMethod(proto: Record<string, unknown>, name: string): { count(): number; restore(): void } {
  const real = proto[name] as (...args: unknown[]) => unknown
  let calls = 0
  proto[name] = function (this: unknown, ...args: unknown[]): unknown {
    calls++
    return real.apply(this, args)
  }
  return { count: () => calls, restore: () => { proto[name] = real } }
}

test('a language switch applies at once: the setting\'s bundle at activation, then German on the next frame, the readings made again, the documents redrawn, and auto back to English (1.9 A2 test 4)', async () => {
  const fx = makeEmptyFixture()
  const de = fs.readFileSync(path.join(REPO, 'l10n', 'bundle.l10n.de.json'), 'utf8')
  const fr = JSON.stringify({ 'Refresh': 'Actualiser', 'today': "aujourd'hui", 'German': 'allemand' })
  const ext = languageFolder({ fr, de })
  const i18n = require('../src/i18n') as typeof import('../src/i18n')
  const { QuotaManager } = require('../src/quotaManager') as typeof import('../src/quotaManager')
  const { DashboardProvider } = require('../src/dashboard') as typeof import('../src/dashboard')
  const invalidate = spyMethod(QuotaManager.prototype as unknown as Record<string, unknown>, 'invalidate')
  const languageChanged = spyMethod(DashboardProvider.prototype as unknown as Record<string, unknown>, 'languageChanged')
  try {
    await activateHost(fx, ext, {
      settings: { 'tokenPace.language': 'fr', 'tokenPace.statusBar.show': ['tokens'], 'tokenPace.summary.period': 'today' },
    })
    // The explicit choice: its bundle, its locale for Intl, its tag for the page.
    assert.equal(i18n.t('Refresh'), 'Actualiser')
    assert.equal(i18n.locale(), 'fr')
    assert.equal(i18n.lang(), 'fr')
    assert.match(state.logText(), /Language: fr → fr \(3 strings, Intl fr\)/)
    await waitOwnColdStart(state)
    await waitFor('the French period', () => String(state.textOf(TOKENS_ITEM)).endsWith("· aujourd'hui"))

    // The switch: the setting changes, the change event fires — nothing else is needed.
    const md = state.contentProviders.get('tokenpace') as unknown as { onDidChange(fn: () => void): unknown }
    const hook = state.contentProviders.get('tokenpace-hook') as unknown as { onDidChange(fn: () => void): unknown }
    let mdFired = 0
    let hookFired = 0
    md.onDidChange(() => { mdFired++ })
    hook.onDidChange(() => { hookFired++ })
    // Every settings change already drops the manager's memo (`setOptions`); a switch drops it once
    // more, on purpose (§3.0 e) — measured against a change of another setting.
    const unrelated = invalidate.count()
    state.set('tokenPace.staleAfterMinutes', 21)
    state.fireConfigChange(['tokenPace.staleAfterMinutes'])
    const perChange = invalidate.count() - unrelated
    const invalidated = invalidate.count()
    const changed = languageChanged.count()
    state.set('tokenPace.language', 'de')
    state.fireConfigChange(['tokenPace.language'])
    assert.equal(i18n.t('Refresh'), 'Aktualisieren')
    assert.equal(i18n.locale(), 'de')
    assert.equal(i18n.lang(), 'de')
    assert.equal(invalidate.count() - invalidated, perChange + 1, 'the quota readings were not made again, once')
    assert.equal(languageChanged.count() - changed, 1, 'the dashboard was not told')
    assert.ok(mdFired >= 1, 'the markdown document was not redrawn')
    assert.equal(hookFired, 1, 'the agent hook\'s setup document was not redrawn')
    await waitFor('the German period', () => String(state.textOf(TOKENS_ITEM)).endsWith('· heute'))
    assert.match(state.logText(), /Language: de → de \(\d+ strings, Intl de\)/)

    // The same setting again changes nothing: no second apply, no reading beyond any change's.
    const again = invalidate.count()
    state.fireConfigChange(['tokenPace.language'])
    assert.equal(invalidate.count() - again, perChange)
    assert.equal(hookFired, 1)
    assert.equal(languageChanged.count() - changed, 1)

    // Back to auto, with VS Code in English — and a table in `vscode.l10n.bundle` that no 1.9
    // build reads: the bar must not take a word from it.
    state.setLanguage('en', { 'today': 'SYNTHETIC today', 'Refresh': 'SYNTHETIC Refresh' })
    state.set('tokenPace.language', 'auto')
    state.fireConfigChange(['tokenPace.language'])
    assert.equal(i18n.t('Refresh'), 'Refresh')
    assert.equal(i18n.locale(), 'en')
    assert.equal(i18n.lang(), 'en')
    await waitFor('the English period', () => String(state.textOf(TOKENS_ITEM)).endsWith('· today'))
    assert.match(state.logText(), /Language: auto → en \(0 strings, Intl en\)/)
    assert.equal(hookFired, 2)

    // The diagnostics report says which language was set, which is shown and what VS Code reports.
    await state.execute('tokenPace.copyDiagnostics')
    assert.match(state.clipboard[state.clipboard.length - 1], /\nLanguage {8}setting auto · shown en · VS Code en\n/)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    invalidate.restore()
    languageChanged.restore()
    const { setBundle, setLang, setLocale } = i18n
    setBundle(undefined)
    setLocale(undefined)
    setLang(undefined)
  }
})

test('1.13 A1: applyLanguage hands the words\' direction to the seam with the other three — Arabic right to left with the digits and the calendar pinned in Intl and the plain tag for the page, a switch to German left to right, and an Arabic setting without its file English and left to right (§2.1, §0a.2)', async () => {
  const i18n = require('../src/i18n') as typeof import('../src/i18n')
  try {
    const ext = languageFolder({ ar: JSON.stringify({ Refresh: 'تحديث' }), de: JSON.stringify({ Refresh: 'Aktualisieren' }) })
    await activateHost(makeEmptyFixture(), ext, { settings: { 'tokenPace.language': 'ar', 'tokenPace.statusBar.show': ['tokens'] } })
    assert.deepEqual([i18n.t('Refresh'), i18n.dir(), i18n.lang(), i18n.locale()], ['تحديث', 'rtl', 'ar', 'ar-u-ca-gregory-nu-latn'])
    assert.match(state.logText(), /Language: ar → ar \(1 strings, Intl ar-u-ca-gregory-nu-latn\)/)
    state.set('tokenPace.language', 'de')
    state.fireConfigChange(['tokenPace.language'])
    assert.deepEqual([i18n.t('Refresh'), i18n.dir(), i18n.lang(), i18n.locale()], ['Aktualisieren', 'ltr', 'de', 'de'])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // VS Code's Egyptian Arabic under auto: Egypt's region in Intl with the pin, the plain registry tag for the page.
    await activateHost(makeEmptyFixture(), ext, { language: { tag: 'ar-eg' } })
    assert.deepEqual([i18n.dir(), i18n.lang(), i18n.locale()], ['rtl', 'ar', 'ar-EG-u-ca-gregory-nu-latn'])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // No Arabic file in this build: English words, left to right, English formats.
    await activateHost(makeEmptyFixture(), languageFolder({}), { settings: { 'tokenPace.language': 'ar' } })
    assert.match(state.logText(), /Language: ar has no translation file in this build; English is shown\./)
    assert.deepEqual([i18n.dir(), i18n.lang(), i18n.locale()], ['ltr', 'en', 'en'])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    const { setBundle, setDir, setLang, setLocale } = i18n
    setBundle(undefined)
    setLocale(undefined)
    setLang(undefined)
    setDir(undefined)
  }
})

/**
 * 1.13 A3 rule 9 (c): a text VS Code draws, as the door must have made it — its leading `$(icon)` tokens, RLI (never FSI),
 * …, PDI — or, without a word, as it was; the problems.
 */
function drawnIsolated(s: unknown, what: string): string[] {
  const bidi = require('../src/bidi') as typeof import('../src/bidi')
  if (typeof s !== 'string' || s === '') return []
  return s.split('\n').flatMap((line, i) => {
    const icons = /^(?:\$\([\w~-]+\)[  ]*)*/u.exec(line)?.[0] ?? ''
    const rest = line.slice(icons.length)
    if (!/\p{L}/u.test(bidi.stripBidi(rest).replace(/\$\([\w~-]+\)/g, ''))) return []
    return rest.codePointAt(0) === 0x2067 && rest.endsWith(bidi.PDI) ? [] : [`${what} line ${i + 1}: ${JSON.stringify(line)}`]
  })
}

test('1.13 A3 rule 9 (c): the fake vscode in Arabic, the pseudo-RTL bundle in a folder of the test\'s own — the scan\'s item and the bar, a fetch and its consent dialog, the click menu\'s Quick Pick, Clear Stored Data\'s pick of several and its dialog: every text VS Code would draw isolated, every button and item handed back as the caller\'s own, every accessible name and every log line without a control', async () => {
  const i18n = require('../src/i18n') as typeof import('../src/i18n')
  const bidi = require('../src/bidi') as typeof import('../src/bidi')
  const { pseudoRtlBundle } = require('./helpers/nls') as typeof import('./helpers/nls')
  try {
    // The pseudo language writes every word كلمة, so the dialog's two buttons would be one label (a caller could not
    // tell them apart, with or without the door): they get two words of their own here.
    const ext = languageFolder({ ar: JSON.stringify({ ...pseudoRtlBundle(), Allow: 'سماح', Never: 'أبدا' }) })
    const host = await activateHost(makeFixture(), ext, { settings: { 'tokenPace.language': 'ar', 'tokenPace.quotaSource': 'poll' } })
    await waitColdStartLine(state, host.coldLinesAtStart, 'the cold scan')
    assert.deepEqual([i18n.dir(), i18n.lang()], ['rtl', 'ar'])
    const problems: string[] = []
    // The scan's item (the third owner): each text isolated, its accessible name the plain one.
    const scan = state.itemSets.filter((x) => x.id === 'tokenPace.scan')
    assert.ok(scan.some((x) => x.field === 'text'), 'the scan item was never drawn')
    for (const x of scan) {
      if (x.field === 'text' || x.field === 'tooltip') problems.push(...drawnIsolated(x.value, `scan ${x.field}`))
      if (x.field === 'accessibilityInformation') assert.doesNotMatch(String((x.value as { label?: string })?.label ?? ''), bidi.BIDI_CONTROLS)
    }
    // The bar (statusbar.ts through finishItems): each text and name, each accessible name plain.
    const live = state.live('tokenPace.')
    assert.ok(live.length > 0)
    for (const item of live) {
      problems.push(...drawnIsolated(item.text, `${item.id} text`), ...drawnIsolated(item.name, `${item.id} name`))
      const aria = (item as unknown as { accessibilityInformation?: { label?: string } }).accessibilityInformation?.label ?? ''
      assert.doesNotMatch(aria, bidi.BIDI_CONTROLS, item.id)
      assert.notEqual(aria, '', `${item.id}: a right-to-left item carries an accessible name of its own`)
    }
    // A fetch: the consent dialog in the words, the reader answers with the button as shown — "Never", isolated —, and
    // the consent reads it as its own label: the decision is recorded.
    const never = bidi.isolate(i18n.t('Never'))
    assert.notEqual(never, i18n.t('Never'))
    state.answers.push(never)
    await state.execute('tokenPace.refreshQuota')
    const dialog = state.messages.find((m) => bidi.stripBidi(m.text) === i18n.t('Allow Token Pace to fetch quota figures?'))
    assert.ok(dialog, state.messages.map((m) => m.text).join(' | '))
    assert.equal(dialog.options?.modal, true)
    problems.push(...drawnIsolated(dialog.text, 'dialog'), ...drawnIsolated(dialog.options?.detail, 'dialog detail'))
    for (const a of dialog.actions) problems.push(...drawnIsolated(a, 'dialog button'))
    assert.equal(host.ctx.globalState.get('networkConsent'), 'denied', 'the shown "Never" was not the consent\'s own label')
    await waitFor('the answer', () => state.messages.some((m) => bidi.stripBidi(m.text).startsWith(i18n.t('Quota is not fetched. Run "Token Pace: Reset Network Access Decision" to be asked again.'))))
    // The click menu: a Quick Pick whose items and placeholder are isolated; the chosen copy runs the caller's command.
    state.answers.push((offered: Array<{ command?: string }>) => offered.find((i) => i.command === 'tokenPace.showOutput'))
    await state.execute('tokenPace.menu')
    const menu = state.quickPicks[state.quickPicks.length - 1]
    for (const i of menu.items) for (const f of ['label', 'description', 'detail']) problems.push(...drawnIsolated(i[f], `menu ${f}`))
    problems.push(...drawnIsolated(menu.options.placeHolder, 'menu placeholder'), ...drawnIsolated(menu.options.title, 'menu title'))
    assert.equal(state.executed[state.executed.length - 1], 'tokenPace.showOutput')
    // Clear Stored Data: a pick of several, then its dialog — the caller's items and its own "Delete" come back.
    state.answers.push((offered: Array<{ key?: string }>) => offered.filter((i) => i.key === 'consent'), bidi.isolate(i18n.t('Delete')))
    await state.execute('tokenPace.clearStoredData')
    const clear = state.quickPicks[state.quickPicks.length - 1]
    for (const i of clear.items) for (const f of ['label', 'description', 'detail']) problems.push(...drawnIsolated(i[f], `clear ${f}`))
    const confirm = state.messages[state.messages.length - 1]
    problems.push(...drawnIsolated(confirm.text, 'confirm'), ...drawnIsolated(confirm.options?.detail, 'confirm detail'))
    assert.equal(host.ctx.globalState.get('networkConsent'), undefined, 'the consent decisions were not deleted: the pick or the "Delete" was not the caller\'s')
    // Every message this activation showed: its text and its buttons isolated.
    for (const m of state.messages) {
      problems.push(...drawnIsolated(m.text, `message ${m.kind}`))
      for (const a of m.actions) problems.push(...drawnIsolated(a, 'button'))
    }
    assert.deepEqual(problems, [])
    // §0a.3: no log line carries a control — the log stays plain English data.
    const logged = state.logText()
    assert.equal(logged.search(bidi.BIDI_CONTROLS), -1, logged.slice(Math.max(0, logged.search(bidi.BIDI_CONTROLS) - 80), logged.search(bidi.BIDI_CONTROLS) + 40))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    const { setBundle, setDir, setLang, setLocale } = i18n
    setBundle(undefined)
    setLocale(undefined)
    setLang(undefined)
    setDir(undefined)
  }
})

test('a language the build has no file for, a file that does not parse and a setting that is no language are English, and the log says why in English — never the setting\'s text (1.9 A1 rule 3, A2 rules 2–3)', async () => {
  const i18n = require('../src/i18n') as typeof import('../src/i18n')
  try {
    // A build that ships no French bundle (a folder without one; the repository has one since group L): the explicit choice is English.
    await activateHost(makeEmptyFixture(), languageFolder({}), { settings: { 'tokenPace.language': 'fr' } })
    assert.match(state.logText(), /Language: fr has no translation file in this build; English is shown\./)
    assert.match(state.logText(), /Language: fr → en \(0 strings, Intl en\)/)
    assert.equal(i18n.lang(), 'en')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])

    // A bundle on disk that is not JSON: English, and the file's name and the kind of failure.
    await activateHost(makeEmptyFixture(), languageFolder({ fr: '{ not json' }), { settings: { 'tokenPace.language': 'fr' } })
    assert.match(state.logText(), /Language: bundle\.l10n\.fr\.json could not be read \(not JSON\); English is shown\./)
    assert.match(state.logText(), /Language: fr → en \(0 strings, Intl en\)/)
    assert.equal(i18n.t('Refresh'), 'Refresh')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])

    // Under auto with VS Code in German and the German file broken: English words, VS Code's formats.
    await activateHost(makeEmptyFixture(), languageFolder({ de: '[1, 2]' }), { language: { tag: 'de-ch' } })
    assert.match(state.logText(), /Language: bundle\.l10n\.de\.json could not be read \(not an object\); English is shown\./)
    assert.match(state.logText(), /Language: auto → en \(0 strings, Intl de-CH\)/)
    assert.equal(i18n.lang(), 'en')
    assert.equal(i18n.locale(), 'de-CH')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])

    // A value that is no language — another case, a path: auto, said once, without the value.
    for (const raw of ['FR', '../../etc/passwd']) {
      await activateHost(makeEmptyFixture(), REPO, { settings: { 'tokenPace.language': raw } })
      const log = state.logText()
      assert.match(log, /Language: the setting is not one of the shipped languages; auto is used\./)
      assert.match(log, /Language: auto → en \(0 strings, Intl en\)/)
      const languageLines = state.log.filter((l) => l.message.startsWith('Language:')).map((l) => l.message)
      assert.equal(languageLines.length, 2, languageLines.join('\n'))
      assert.equal(languageLines.some((l) => l.includes(raw)), false, `a language line repeats the setting's text ${raw}`)
      assert.deepEqual(disposeAll(LIVE.pop()!), [])
    }
  } finally {
    i18n.setBundle(undefined)
    i18n.setLocale(undefined)
    i18n.setLang(undefined)
  }
})

/**
 * 1.9 §0a.3: every `update` of `tokenPace.language` on the fake configuration — key, value and target —
 * and, while `fail` holds an error, the write VS Code would refuse. Every other write goes through as before.
 */
function recordLanguageWrites(): { writes: Array<[string, unknown, unknown]>; fail(err: Error | null): void; restore(): void } {
  const api = HOST.api as unknown as { workspace: { getConfiguration: (section?: string) => Record<string, unknown> } }
  const real = api.workspace.getConfiguration
  const writes: Array<[string, unknown, unknown]> = []
  let failing: Error | null = null
  api.workspace.getConfiguration = (section?: string) => {
    const conf = real(section) as { update: (key: string, value: unknown, target?: unknown) => Promise<void> }
    return {
      ...conf,
      update: (key: string, value: unknown, target?: unknown): Promise<void> => {
        const full = section ? `${section}.${key}` : key
        if (full !== 'tokenPace.language') return conf.update(key, value, target)
        writes.push([key, value, target])
        return failing ? Promise.reject(failing) : conf.update(key, value, target)
      },
    }
  }
  return { writes, fail: (err) => { failing = err }, restore: () => { api.workspace.getConfiguration = real } }
}

test('the picker writes tokenPace.language once into the user settings — the id, or the key removed for auto —; the language already set writes nothing, an id outside the registry nothing, a refused write one warning (1.9 §0a.3)', async () => {
  const rec = recordLanguageWrites()
  const i18n = require('../src/i18n') as typeof import('../src/i18n')
  const GLOBAL = (HOST.api as unknown as { ConfigurationTarget: { Global: number } }).ConfigurationTarget.Global
  try {
    await activateHost(makeEmptyFixture(), REPO)
    const post = dashboardPost()
    // French: exactly one write, the id, into the user settings.
    post({ type: 'setLanguage', id: 'fr' })
    await waitFor('the French write', () => rec.writes.length === 1)
    assert.deepEqual(rec.writes, [['language', 'fr', GLOBAL]])
    // The resolution itself is not this test's point: a build with the French bundle resolves fr → fr, one without fr → en.
    await waitFor('the setting applied', () => /Language: fr → (fr|en)/.test(state.logText()))
    // The same id again: nothing.
    post({ type: 'setLanguage', id: 'fr' })
    await sleep(50)
    assert.equal(rec.writes.length, 1)
    // Automatic: the key removed, so auto leaves no trace in settings.json.
    post({ type: 'setLanguage', id: 'auto' })
    await waitFor('the auto write', () => rec.writes.length === 2)
    assert.deepEqual(rec.writes[1], ['language', undefined, GLOBAL])
    // An id outside the registry — another case, a path, a number — is dropped before it reaches the host.
    for (const id of ['FR', 'fr/../../x', '../../etc/passwd', 42, '']) post({ type: 'setLanguage', id })
    await sleep(50)
    assert.equal(rec.writes.length, 2)
    // A write VS Code refuses: the log says so in English, one warning, and nothing changes.
    const warningsBefore = state.messages.filter((m) => m.kind === 'warning').length
    rec.fail(Object.assign(new Error('settings.json is read-only: /home/someone/.config'), { code: 'EACCES' }))
    post({ type: 'setLanguage', id: 'de' })
    await waitFor('the refused write', () => rec.writes.length === 3)
    await waitFor('the warning', () => state.messages.filter((m) => m.kind === 'warning').length === warningsBefore + 1)
    const warning = state.messages.filter((m) => m.kind === 'warning').pop()!
    assert.equal(warning.text, 'Token Pace: the language could not be written to your user settings.')
    assert.match(state.logText(), /Language: the setting could not be written \(EACCES\)\./)
    assert.equal(state.logText().includes('/home/someone'), false, 'the log repeats the error\'s message')
    assert.equal(i18n.lang(), 'en')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    rec.restore()
    i18n.setBundle(undefined)
    i18n.setLocale(undefined)
    i18n.setLang(undefined)
  }
})

test('a language switch reaches the open dashboard as one whole push with the page\'s words — German\'s, escaped — and the document is not written again (1.9 A2 test 4, A3.4)', async () => {
  const i18n = require('../src/i18n') as typeof import('../src/i18n')
  try {
    await activateHost(makeEmptyFixture(), REPO)
    await waitOwnColdStart(state)
    const provider = state.webviewProviders.get('tokenPace.dashboard') as { resolveWebviewView(view: unknown): void }
    const sent: Array<Record<string, any>> = []
    let htmlSets = 0
    let html = ''
    provider.resolveWebviewView({
      visible: true,
      webview: {
        options: {},
        set html(v: string) { htmlSets++; html = v },
        get html(): string { return html },
        onDidReceiveMessage: () => ({ dispose: () => undefined }),
        postMessage: (m: Record<string, any>) => { sent.push(m); return Promise.resolve(true) },
        cspSource: '',
      },
      onDidChangeVisibility: () => ({ dispose: () => undefined }),
      onDidDispose: () => ({ dispose: () => undefined }),
      show: () => undefined,
    })
    await waitFor('the first page', () => sent.some((m) => m.type === 'data'))
    assert.equal(sent.some((m) => 'words' in m), false, 'a page of the words it already has carried them')
    // 1.13 P3 (pinned and changed: the root carried lang alone): and the words' direction (§3 A2 rule 1).
    assert.match(html, /<html lang="en" dir="ltr">/)
    sent.length = 0
    state.set('tokenPace.language', 'de')
    state.fireConfigChange(['tokenPace.language'])
    await waitFor('the German push', () => sent.some((m) => m.type === 'data'))
    const whole = sent.filter((m) => m.type === 'data')
    assert.equal(whole.length, 1)
    assert.equal(whole[0].words.lang, 'de')
    assert.equal(whole[0].words.locale, 'de')
    assert.equal(whole[0].words.dir, 'ltr')
    assert.equal(whole[0].words.dict.Refresh, 'Aktualisieren')
    assert.equal(whole[0].payload.language.buttonLabel, 'Sprache: Deutsch')
    assert.equal('allBudgets' in whole[0].payload, false)
    assert.equal(htmlSets, 1, 'the switch wrote the document again')
    // Back to auto (VS Code in English): the words once more, English.
    sent.length = 0
    state.set('tokenPace.language', 'auto')
    state.fireConfigChange(['tokenPace.language'])
    await waitFor('the English push', () => sent.some((m) => m.type === 'data'))
    assert.equal(sent.filter((m) => m.type === 'data')[0].words.dict.Refresh, 'Refresh')
    assert.equal(htmlSets, 1)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    i18n.setBundle(undefined)
    i18n.setLocale(undefined)
    i18n.setLang(undefined)
  }
})

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

test('the status line mirror reaches the context entry and the text view', async () => {
  const fx = makeFixture()
  fs.mkdirSync(fx.storage, { recursive: true })
  // A mirror the bridge could have written a minute ago: the same shape as the fixture in
  // test/fixtures/quota, with a fresh timestamp so nothing is stale.
  fs.writeFileSync(path.join(fx.storage, 'statusline-mirror.json'), JSON.stringify({
    schema_version: 1,
    written_at: Date.now() - 60_000,
    payload: {
      rate_limits: { five_hour: { used_percentage: 44 } },
      context_window: {
        total_input_tokens: 120_000,
        total_output_tokens: 8_000,
        context_window_size: 200_000,
        used_percentage: 64,
      },
      // A warm cache with an hour to go: the line the Claude card, the text view and the
      // tooltip print from this one reading.
      prompt_cache: { warm: true, ttl: '1h', expires_at: Math.floor(Date.now() / 1000) + 3_600, hit_ratio: 0.82 },
    },
  }))

  await activateHost(fx, REPO, {
    settings: { 'tokenPace.statusBar.show': ['claudeQuota', 'context', 'tokens'] },
  })
  await waitFor('the context entry', () => state.textOf(CONTEXT_ITEM) !== undefined)
  // The cold scan is awaited so this test leaves nothing running behind it.
  await waitOwnColdStart(state, 'the cold scan')

  assert.equal(state.textOf(CONTEXT_ITEM), 'ctx 64%')
  // One session's window, said once, and the same figure in the text view — not a second
  // derivation from the same file.
  await state.execute('tokenPace.showUsageMarkdown')
  const md = lastMarkdown()
  assert.equal(md.split('## Context window').length, 2, md)
  assert.ok(md.includes('128,000 / 200,000 · 64 % — current session, via the status line'), md)
  // The prompt cache from the same mirror, under the Claude windows, with its parts.
  assert.match(md, /\nprompt cache warm · expires in \d+ (h|m) \d+ (m|s) \(1 h TTL\) · hit ratio 82 % — current session, via the status line · updated [^\n]+\n/)

  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('a status-line payload\'s session name, paths, workspace and free text reach no output, and of its session id nothing (1.8 §0a.1 leak test, the host)', async () => {
  const fx = makeFixture()
  fs.mkdirSync(fx.storage, { recursive: true })
  const mirror = path.join(fx.storage, 'statusline-mirror.json')
  // A mirror a 1.3–1.7 bridge wrote whole: activation narrows it before anything reads it (§7a Q11).
  writeLeakyMirror(mirror, Date.now() - 60_000, Date.now())
  await activateHost(fx, REPO, {
    settings: { 'tokenPace.statusBar.show': ['claudeQuota', 'context', 'tokens'] },
  })
  const narrowed = fs.readFileSync(mirror, 'utf8')
  for (const secret of LEAK_STATUS_SECRETS) assert.equal(narrowed.includes(secret), false, `activation left ${secret} in the mirror`)
  assert.match(state.logText(), /Status line bridge: the mirror was narrowed to the fields Token Pace reads\./)
  await waitOwnColdStart(state, 'the cold scan')
  await waitFor('the context entry', () => state.textOf(CONTEXT_ITEM) === 'ctx 64%')

  // An older bridge that still runs writes the whole payload again: the reader takes its fields
  // and nothing else. Its context share tells this reading from the one before.
  const payload = leakyStatusPayload(Date.now())
  fs.writeFileSync(mirror, JSON.stringify({
    schema_version: 1, written_at: Date.now() - 1_000,
    payload: { ...payload, context_window: { ...(payload.context_window as Record<string, unknown>), used_percentage: 71 } },
  }))
  await waitFor('the whole payload to be read', () => state.textOf(CONTEXT_ITEM) === 'ctx 71%')
  assert.ok(fs.readFileSync(mirror, 'utf8').includes('SL-CWD-7c1f'), 'the fixture lost its payload')

  // Every output there is: the page's payload, the markdown document, the Quick Pick, every item of
  // the bar and its tooltip, Copy Summary, Copy Diagnostics, both exports and the log.
  const page = openDashboard()
  await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
  await state.execute('tokenPace.showUsageMarkdown')
  const markdown = lastMarkdown()
  assert.match(markdown, /prompt cache warm/, 'the prompt-cache line is not in the markdown — the reading was not read')
  await state.execute('tokenPace.showUsageQuickPick')
  await state.execute('tokenPace.copySummary')
  await state.execute('tokenPace.copyDiagnostics')
  const uri = (HOST.api as { Uri: { file(p: string): unknown } }).Uri.file
  state.answers.push(uri(path.join(fx.data, 'out', 'usage.csv')), undefined)
  await state.execute('tokenPace.exportCsv')
  state.answers.push(uri(path.join(fx.data, 'out', 'usage.json')), undefined)
  await state.execute('tokenPace.exportJson')
  assert.ok(state.writes.length >= 2, 'the exports wrote nothing')
  const outputs: Array<[string, string]> = [
    ['page', JSON.stringify(page.sent)],
    ['markdown', markdown],
    ['quick pick', JSON.stringify(state.quickPickControls.map((c) => c.items))],
    ['status bar', JSON.stringify(state.items.map((i) => [i.text, i.tooltip]))],
    ['clipboard', state.clipboard.join('\n')],
    ['exports', JSON.stringify(state.writes)],
    ['log', state.logText()],
  ]
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  outputs.push(['state', fs.readFileSync(fx.stateFile, 'utf8')])
  const tail = LEAK_SESSION_ID.slice(8)
  for (const [what, text] of outputs) {
    for (const secret of LEAK_STATUS_SECRETS) assert.equal(text.includes(secret), false, `the ${what} holds ${secret}`)
    // 1.8 P6: the Claude card's prompt-cache block names the mirror's session — by the id's first
    // eight characters inside its name, and never by more of it.
    assert.equal(text.includes(LEAK_SESSION_ID), false, `the ${what} holds the session id`)
    assert.equal(text.includes(tail), false, `the ${what} holds the tail of the session id`)
  }
  // The mirror's 1 h cache is warm for another 50 minutes: watched, so the markdown names the session
  // (the block's `all`). 1.8 P10 (pinned and changed, §7c wave 2 fact 10): the page draws only the
  // block's `lines`, and since P10 no push carries `all` — the page's payload no longer names a warm
  // session at all; the markdown, built in the host, still does.
  assert.equal(outputs[0][1].includes('Session 9d0eb37a · prompt cache warm'), false, 'the page\'s payload carries the block\'s `all`')
  assert.equal(outputs[0][1].includes('"allMoreText"'), false, 'the page\'s payload carries the block\'s `allMoreText`')
  assert.ok(markdown.includes('- Session 9d0eb37a · prompt cache warm · cools in'), 'the markdown does not list the watched session')
})

test('an install of 1.3–1.7 is moved to the script\'s copy in the storage on activation, once, and the copy is refreshed (1.8 §7a Q16)', async () => {
  const fx = makeFixture()
  fs.mkdirSync(fx.storage, { recursive: true })
  const { bridgeCommand } = require('../src/bridge') as typeof import('../src/bridge')
  const settingsFile = path.join(fx.claudeDir, 'settings.json')
  const mirror = path.join(fx.storage, 'statusline-mirror.json')
  // The command a 1.7.0 install wrote: the script inside its versioned folder, which the update removed.
  const oldScript = path.join(fx.data, 'extensions', 'frederik.token-pace-1.7.0', 'dist', 'statusline-bridge.js')
  const old = bridgeCommand('/usr/bin/node', oldScript, mirror, 'ccstatus --style "compact box"', 'linux')
  const raw = `${JSON.stringify({ model: 'opus', env: { A: '1' }, statusLine: { type: 'command', command: old, padding: 1 } }, null, 4)}\n`
  fs.writeFileSync(settingsFile, raw)
  const previous = { type: 'command', command: 'ccstatus --style "compact box"' }
  const shared = new Map<string, unknown>([['tokenPace.bridge', { previous, installedCommand: old, at: T - 86_400_000 }]])

  await activateHost(fx, REPO, { globalState: shared })
  const copy = path.join(fx.storage, 'statusline-bridge.js')
  const bundle = fs.readFileSync(path.join(REPO, 'dist', 'statusline-bridge.js'), 'utf8')
  const moved = bridgeCommand('/usr/bin/node', copy, mirror, 'ccstatus --style "compact box"', 'linux')
  // Only the command string changed; the chained command, the entry's padding and every other key stay.
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')),
    { model: 'opus', env: { A: '1' }, statusLine: { type: 'command', command: moved, padding: 1 } })
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), raw.replace(JSON.stringify(old), JSON.stringify(moved)),
    'a byte of settings.json beside the command changed')
  assert.equal(fs.readFileSync(copy, 'utf8'), bundle, 'the command names a copy that is not the shipped script')
  const backups = (): string[] => fs.readdirSync(fx.claudeDir).filter((f) => f.startsWith('settings.json.token-pace-backup-'))
  assert.equal(backups().length, 1)
  assert.equal(fs.readFileSync(path.join(fx.claudeDir, backups()[0]), 'utf8'), raw, 'the backup is not the original bytes')
  assert.deepEqual(shared.get('tokenPace.bridge'), { previous, installedCommand: moved, at: T - 86_400_000 })
  assert.match(state.logText(), new RegExp(`Status line bridge: the installed command now runs ${escapeRe(copy)} instead of ${escapeRe(oldScript)}`))
  await waitOwnColdStart(state, 'the cold scan')
  // The state the views and the report read is the true one.
  await state.execute('tokenPace.copyDiagnostics')
  assert.match(state.clipboard[state.clipboard.length - 1] ?? '', /## Status line bridge\n+installed · /)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  // Once: the next activation moves nothing, and replaces an older copy with the shipped script.
  const bytes = fs.readFileSync(settingsFile, 'utf8')
  fs.writeFileSync(copy, '// an older build of the bridge\n')
  await activateHost(fx, REPO, { globalState: shared })
  assert.equal(fs.readFileSync(settingsFile, 'utf8'), bytes)
  assert.equal(backups().length, 1, 'a second activation wrote a second backup')
  assert.equal(fs.readFileSync(copy, 'utf8'), bundle, 'activation left an older copy of the bridge in place')
  assert.match(state.logText(), /Status line bridge: the script in the extension storage was updated\./)
  assert.equal(/the installed command now runs/.test(state.logText()), false)
  await waitOwnColdStart(state, 'the second cold scan')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('a configured budget reaches the status bar and the markdown view from one derivation', async () => {
  const fx = makeFixture()
  await activateHost(fx, REPO, {
    settings: {
      'tokenPace.statusBar.show': ['budget', 'tokens'],
      'tokenPace.dashboard.sections': ['budget'],
      // Small enough that the synthetic transcripts move it, and stated by the test, so no
      // part of it can have been derived from a plan or a provider reading.
      'tokenPace.budgets': [{ scope: 'total', period: 'month', unit: 'tokens', limit: 1000 }],
    },
  })
  await waitOwnColdStart(state, 'the cold scan')
  await waitFor('the budget entry', () => state.textOf(BUDGET_ITEM) !== undefined)

  const text = String(state.textOf(BUDGET_ITEM))
  // 1.12 D5 (pinned and changed, here and in the three budget-item pins below: `budget \d+ %`): the item's own figure is
  // the bar's notation, `48%`; the tables and the markdown keep the language's `48 %`.
  assert.match(text, /^budget \d+%/, text)
  // A token budget's share is measured, not hypothetical, so it carries no estimate marker.
  assert.equal(text.includes('~'), false, text)

  // The same share in the text view — the bar takes the row from the view model rather than
  // computing a second one.
  await state.execute('tokenPace.showUsageMarkdown')
  const md = lastMarkdown()
  assert.equal(md.split('## Budgets').length, 2, md)
  // The same figure: the bar's `48%` is the table's `48 %` (1.12 D5, pinned and changed: the two texts were one).
  const share = `${(/^budget (\d+)%/.exec(text) ?? ['', '?'])[1]} %`
  assert.ok(md.includes(`| ${share} |`) || md.includes(`| ${share} ⚠ |`), md)

  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('a settings change is applied live: no reload between the edit and the status bar', async () => {
  const fx = makeFixture()
  await activateHost(fx, REPO, {
    settings: { 'tokenPace.statusBar.show': ['tokens'], 'tokenPace.summary.period': 'today' },
  })
  await waitOwnColdStart(state, 'the cold scan')
  assert.ok(String(state.textOf(TOKENS_ITEM)).endsWith('· today'), state.textOf(TOKENS_ITEM))

  // The workbench answers `affectsConfiguration` per section prefix; the host asks for the
  // whole namespace. That question was once spelt `tokenPace.tokenPace`, a section that does
  // not exist, and every settings change quietly waited for a reload.
  state.set('tokenPace.summary.period', '7d')
  state.fireConfigChange(['tokenPace.summary.period'])
  await waitFor('the period to change', () => String(state.textOf(TOKENS_ITEM) ?? '').endsWith('· 7d'))
  assert.ok(String(state.textOf(TOKENS_ITEM)).startsWith('Σ'), state.textOf(TOKENS_ITEM))

  state.set('tokenPace.statusBar.show', [])
  state.fireConfigChange(['tokenPace.statusBar.show'])
  await waitFor('the item to go', () => state.textOf(TOKENS_ITEM) === undefined)

  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the quota fetch asks the aggregator the cold scan made for the transcripts\' version, not the one it replaced (1.7 W3, §0a.1)', async () => {
  // The manager is caught by its own `current()`, which the status bar asks at once; nothing is
  // fetched (the default mode is `auto`), the edge is asked directly.
  const { QuotaManager } = require('../src/quotaManager') as typeof import('../src/quotaManager')
  const proto = QuotaManager.prototype as unknown as { current: (...args: unknown[]) => unknown }
  const real = proto.current
  const seen: unknown[] = []
  proto.current = function (this: unknown, ...args: unknown[]): unknown {
    if (!seen.includes(this)) seen.push(this)
    return real.apply(this, args)
  }
  try {
    await activateHost(makeFixture(), REPO)
    await waitOwnColdStart(state, 'the cold scan')
    assert.ok(seen.length >= 1, 'no quota manager answered current()')
    const mgr = seen[seen.length - 1] as { deps: { transcriptVersion(): string | null } }
    // The fixture's session lines carry the helpers' version; the aggregator the extension started
    // with (an empty snapshot) knows none — a closure over it would answer null here.
    assert.equal(mgr.deps.transcriptVersion(), '9.9.9')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    proto.current = real
  }
})

test('a stored chart stack from an older build is ignored, and the rest of the state restores', async () => {
  // The persisted UI state is user data from an older build: every field goes through the
  // restore validation, and what fails it falls back to the default instead of reaching the
  // view model. An older build stored the chart's stacking; the chart is always by model now,
  // so that key is dropped without a word while the fields beside it survive. `setRange`
  // writes the whole restored state back, which is where it is readable.
  const kept = new Map<string, unknown>([
    ['tokenPace.ui', {
      range: '30d', chartStack: 'model', hourZone: 'utc', heatmapMetric: 'sideways', compositionCache: 'noCache',
    }],
  ])
  const host = await activateHost(makeFixture(), REPO, { globalState: kept })
  await state.execute('tokenPace.setRange', '7d')
  const ui = host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
  assert.ok(ui, 'no UI state was written back')
  assert.equal(ui?.range, '7d')
  assert.equal(ui?.hourZone, 'utc')
  assert.equal(ui?.heatmapMetric, 'usage')
  assert.equal(ui?.compositionCache, 'noCache')
  // A field an older build stored and this one no longer has is dropped, not carried.
  assert.equal('chartStack' in (ui as Record<string, unknown>), false)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  const junk = new Map<string, unknown>([
    ['tokenPace.ui', { chartStack: 'by-the-moon', compositionCache: 'sometimes' }],
  ])
  const second = await activateHost(makeFixture(), REPO, { globalState: junk })
  await state.execute('tokenPace.setRange', '7d')
  const restored = second.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
  assert.equal('chartStack' in (restored as Record<string, unknown>), false)
  assert.equal(restored?.compositionCache, 'all')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('Gemini CLI\'s recordings: none of their content, thoughts, tool arguments or results, the project marker\'s path or the header\'s other fields reach any output — the page, the markdown, the Quick Pick, the bar, Copy Summary, Copy Diagnostics, both exports, the log or the state (2.0 §0a.1–§0a.4 leak test, the host)', async () => {
  // The cold start reads the fixture's recordings in the worker; a response appended after it is read on the main
  // thread, which reads the project marker itself. Attribution on and names on: the folder's base name may be shown,
  // nothing above it — the marker's TP-LEAK-path segment —, and no other field of a recording anywhere.
  const fx = makeFixture()
  fs.cpSync(path.join(REPO, 'test', 'fixtures', 'gemini', 'gemini-dir'), fx.geminiDir, { recursive: true })
  await activateHost(fx, REPO, {
    settings: { 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': 'basename', 'tokenPace.summary.scope': 'both' },
  })
  await waitOwnColdStart(state, 'the cold scan')
  const main = path.join(fx.geminiDir, 'tmp', 'app', 'chats', 'session-2026-09-30T12-00-00000000.jsonl')
  fs.appendFileSync(main, JSON.stringify({
    id: 'g-host-1', timestamp: new Date().toISOString(), type: 'gemini', content: [{ text: 'TP-LEAK-content-host' }],
    thoughts: [{ subject: 'TP-LEAK-thought-host', description: 'TP-LEAK-thought-host', timestamp: new Date().toISOString() }],
    tokens: { input: 50, output: 5, cached: 10, thoughts: 1, tool: 0, total: 56 }, model: 'gemini-2.5-pro',
    toolCalls: [{ id: 'grep__grep_1_0', name: 'grep', args: { pattern: 'TP-LEAK-args-host' }, status: 'success', result: 'TP-LEAK-result-host' }],
  }) + '\n')
  const ingests = state.logText().split('Ingest:').length
  await state.execute('tokenPace.rescan')
  await waitFor('the appended response to be read', () => state.logText().split('Ingest:').length > ingests || /Cold start done/.test(state.logText()))
  const page = openDashboard()
  await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
  await state.execute('tokenPace.showUsageMarkdown')
  const markdown = lastMarkdown()
  await state.execute('tokenPace.showUsageQuickPick')
  await state.execute('tokenPace.copySummary')
  await state.execute('tokenPace.copyDiagnostics')
  const uri = (HOST.api as { Uri: { file(p: string): unknown } }).Uri.file
  state.answers.push(uri(path.join(fx.data, 'out', 'usage.csv')), undefined)
  await state.execute('tokenPace.exportCsv')
  state.answers.push(uri(path.join(fx.data, 'out', 'usage.json')), undefined)
  await state.execute('tokenPace.exportJson')
  const outputs: Array<[string, string]> = [
    ['page', JSON.stringify(page.sent)],
    ['markdown', markdown],
    ['quick pick', JSON.stringify(state.quickPickControls.map((c) => c.items))],
    ['status bar', JSON.stringify(state.items.map((i) => [i.text, i.tooltip]))],
    ['clipboard', state.clipboard.join('\n')],
    ['exports', JSON.stringify(state.writes)],
    ['log', state.logText()],
  ]
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const saved = fs.readFileSync(fx.stateFile, 'utf8')
  outputs.push(['state', saved])
  // It went through: the Gemini figures are in the state — the six of the fixture and the one appended — keyed by the
  // marker's folder, and the counted ids as hashes.
  const snap = JSON.parse(saved) as Snapshot
  assert.deepEqual(snap.sources, ['claude', 'codex', 'gemini'])
  const gem = snap.buckets.filter((b) => b.source === 'gemini')
  assert.equal(gem.reduce((n, b) => n + b.requests, 0), 7, outputs.find(([w]) => w === 'log')![1].slice(0, 3000))
  assert.equal(new Set(gem.map((b) => b.project)).size, 1)
  // The main recording: three messages and a tool call of the fixture, the appended message and its tool call.
  assert.ok(Object.values(snap.cursors).some((c) => (c.geminiSeen ?? []).length === 6))
  assert.ok(fs.readFileSync(main, 'utf8').includes('TP-LEAK-content-host'), 'the fixture lost its content')
  for (const [what, text] of outputs) {
    const at = text.indexOf('TP-LEAK')
    assert.equal(at, -1, `the ${what} holds a marker: …${text.slice(Math.max(0, at - 60), at + 60)}…`)
    assert.equal(text.includes('/home/alice'), false, `the ${what} holds the marker's path`)
    assert.equal(text.includes('grep__grep_1_0'), false, `the ${what} holds a tool call id`)
  }
})

test('Open Official Usage Page offers and opens only a provider with a page — Gemini CLI has none, and an argument naming it asks instead (2.0 §3 B8)', async () => {
  await activateHost(makeFixture(), REPO)
  const before = state.quickPicks.length
  await state.execute('tokenPace.openUsagePage')
  await state.execute('tokenPace.openUsagePage', 'gemini')
  const asked = state.quickPicks.slice(before)
  assert.equal(asked.length, 2, 'both calls ask: no argument, and a provider without a page')
  for (const pick of asked) {
    assert.deepEqual(pick.items.map((i) => i.label), ['Claude Code', 'Codex'])
    assert.equal(pick.items.some((i) => /google|gemini/i.test(String(i.description))), false)
  }
  // A provider with a page opens without a question.
  await state.execute('tokenPace.openUsagePage', 'codex')
  assert.equal(state.quickPicks.length, before + 2)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('a stored provider list restores as a state of the provider switch: one known source, or every one (1.7 F1)', async () => {
  // The switch's state is the list 1.6 stored for its chips. Read as the switch reads it and
  // written back as it writes it: exactly one known source is that provider; both in either
  // order, none, an unknown one — beside a known one too — or no list at all is All, every
  // source in registry order. `setRange` writes the whole restored state back.
  // 2.0 P5 (pinned and changed: three providers — All is every one of them, and 1.15's stored pair, its All, stays All).
  const all = ['claude', 'codex', 'gemini']
  const cases: Array<[unknown, string[]]> = [
    [['claude'], ['claude']],
    [['codex'], ['codex']],
    [['gemini'], ['gemini']],
    [['codex', 'claude'], all],
    [[], all],
    [['x'], all],
    ['claude', all],
    [['claude', 'x'], all],
  ]
  for (const [stored, want] of cases) {
    const kept = new Map<string, unknown>([['tokenPace.ui', { range: '30d', providers: stored, models: ['claude-opus-4-6'] }]])
    const host = await activateHost(makeFixture(), REPO, { globalState: kept })
    await state.execute('tokenPace.setRange', '7d')
    const ui = host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
    assert.deepEqual(ui?.providers, want, JSON.stringify(stored))
    // Restoring changes no other field: the model chips stay as they were stored.
    assert.deepEqual(ui?.models, ['claude-opus-4-6'], JSON.stringify(stored))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  }
})

test('the provider switch governs the text views, never the status bar: a Claude budget stays on the bar while Codex is shown (1.7 F1)', async () => {
  // The switch is the dashboard's view state (§3 F1 item 9). The markdown view follows it — under
  // Codex it has no Claude budget to print and says which provider it shows — while the status
  // bar's budget item, like the budget alerts, reads every budget whatever the switch shows.
  const kept = new Map<string, unknown>([['tokenPace.ui', { range: '30d', providers: ['codex'] }]])
  await activateHost(makeFixture(), REPO, {
    globalState: kept,
    settings: {
      'tokenPace.statusBar.show': ['budget', 'tokens'],
      'tokenPace.dashboard.sections': ['budget'],
      'tokenPace.budgets': [{ scope: 'claude', period: 'month', unit: 'tokens', limit: 1000 }],
    },
  })
  await waitOwnColdStart(state, 'the cold scan')
  await waitFor('the budget entry', () => state.textOf(BUDGET_ITEM) !== undefined)
  const text = String(state.textOf(BUDGET_ITEM))
  assert.match(text, /^budget \d+%/, text)

  await state.execute('tokenPace.showUsageMarkdown')
  const md = lastMarkdown()
  assert.equal(md.includes('## Budgets'), false, md)
  assert.ok(md.split('\n')[2].endsWith(' · Codex only*'), md.split('\n')[2])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the provider switch reaches neither the agent poll, the status bar\'s agents entry nor the budget alerts: under Codex each still reads every Claude fact (1.7 F1, §3.0 a)', async () => {
  // §3.0 (a): the switch is the dashboard's view state. The host decides the agent poll and the
  // status bar's agents entry from `latestVm.agents`, built whole under every view, and a budget
  // alert from every budget (`allBudgets`) — so a Codex view, stored or clicked, changes none of them
  // while the page leaves the Claude Code–only sections out.
  const fx = makeFixture()
  writeAgentWorld(fx)
  const kept = new Map<string, unknown>([['tokenPace.ui', { range: '30d', providers: ['codex'] }]])
  const intervals = holdIntervals()
  const seeAgain = blindRecursiveWatchers()
  try {
    await activateHost(fx, REPO, {
      globalState: kept,
      settings: {
        'tokenPace.statusBar.show': ['claudeQuota', 'agents', 'tokens'],
        'tokenPace.budgets': [{ scope: 'claude', period: 'month', unit: 'tokens', limit: 500 }],
        'tokenPace.alerts.budgetPercent': 50,
      },
    })
    await waitFor('the agents entry', () => state.textOf('tokenPace.agents') === '~1 running')
    await waitFor('the poll to start', () => state.logText().includes('Agent poll: on'))
    const page = openDashboard()
    await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
    const first = page.sent.find((m) => (m as { type?: unknown }).type === 'data') as { payload: ViewModel }
    assert.equal(first.payload.provider, 'codex')
    assert.equal(first.payload.claudeOnly, 'Claude Code only — not shown while Codex is selected.')
    // The tree the page does not draw is the whole tree the host reads.
    assert.equal(first.payload.agents.running, 1)
    // The page shows no Claude budget; the host holds it for the bar and the alerts — since 1.8 L-3
    // in its own view model only, no longer as a second copy in the page's payload.
    assert.deepEqual(first.payload.budgets, [])
    assert.equal('allBudgets' in first.payload, false)
    // A Claude budget over its percentage speaks under the Codex view.
    // (The alert minute is fired until the evaluation meets a finished scan.)
    assert.ok(intervals.fire(60_000) > 0, 'no alert interval is armed')
    await waitFor('the budget alert', () => {
      if (/Alert \(budget\b/.test(state.logText())) return true
      intervals.fire(60_000)
      return false
    })
    assert.match(state.logText(), /Alert \(budget[^\n]*Claude Code/)
    // Clicked back and forth, the switch leaves the poll and the entry as they were.
    page.post({ type: 'setProvider', provider: 'all' })
    page.post({ type: 'setProvider', provider: 'codex' })
    await sleep(300)
    assert.equal(state.textOf('tokenPace.agents'), '~1 running')
    assert.doesNotMatch(state.logText(), /Agent poll: off/)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    seeAgain()
    intervals.restore()
  }
})

test('the cache entry counts down a session\'s cooling one-hour cache estimated from its transcript, with its words for a screen reader, whatever the dashboard shows (1.8 A5, A7, §3.0 a)', async () => {
  // A second main transcript of the synthetic project: its newest reply wrote the one-hour cache 57
  // minutes ago, so its cache — by the transcript's estimate — cools now. No status line: every figure
  // is the transcript's and carries `~`. The dashboard's view is stored as Codex: the bar follows no view.
  const fx = makeFixture()
  const at = Date.now() - 57 * 60_000
  const id = 'c0c0a1a1-5b6c-4d7e-8f90-a1b2c3d4e5f6'
  fs.writeFileSync(path.join(fx.claudeRoot, '-tmp-token-pace-synthetic', `${id}.jsonl`), [
    claudeLine({ id: 'msg_cache_a', ts: at - 3_600_000, usage: { input: 10, cacheRead: 1000, output: 10 }, final: true }),
    claudeLine({ id: 'msg_cache_b', ts: at, model: 'claude-opus-5-5', usage: { input: 300, cacheWrite: 2000, cacheWrite1h: 2000, cacheRead: 150_000 }, final: true }),
  ].join('\n') + '\n')
  const kept = new Map<string, unknown>([['tokenPace.ui', { range: '30d', providers: ['codex'] }]])
  const host = await activateHost(fx, REPO, { globalState: kept, settings: { 'tokenPace.statusBar.show': ['claudeQuota', 'cache', 'tokens'] } })
  // Three minutes of warmth left when the test starts; a slow machine may take a minute or two of them.
  await waitFor('the cache entry', () => /^\$\(watch\) cache ~(?:[123]m|\d+s)$/.test(state.textOf('tokenPace.cache') ?? ''))
  const item = state.live().find((i) => i.id === 'tokenPace.cache') as unknown as {
    accessibilityInformation?: { label?: string }; name?: string; color?: unknown; backgroundColor?: unknown; tooltip?: { value?: string }
  }
  assert.match(item.accessibilityInformation?.label ?? '', /^Prompt cache of Session .+ · c0c0a1a1 cools in about (?:[123] m )?\d+ s \(estimated\)$/,
    JSON.stringify(item.accessibilityInformation))
  assert.equal(item.name, 'Token Pace — prompt cache')
  assert.equal(item.color, undefined)
  assert.equal(item.backgroundColor, undefined)
  // 1.13 lead fix after P7 (b) (pinned and changed: the cold-start clock — now + about three minutes — falls on the next day in the
  // three minutes before midnight UTC and prints the ISO day before the clock, "~2026-09-29 12:01 AM"; the stress run of
  // P7 (b) hit it twice at 23:59 UTC. The regex takes the optional day; the clock itself is not pinned.)
  assert.match(String(item.tooltip?.value), /^\*\*Prompt cache cooling\*\*\n\n\$\(watch\) `Session .+ · c0c0a1a1` · prompt cache cools in ~(?:[123] m )?\d+ s \(1 h TTL, estimated from the transcript\)\n\n_A cold start after ~(?:\d{4}-\d{2}-\d{2} )?\d\d:\d\d(?: [AP]M)? re-writes ~152\.3K tokens/)
  // The Claude quota item's tooltip lists the session as the card does; every other item is read by its text.
  const quota = state.live().find((i) => i.id.startsWith('tokenPace.quota.claude.'))
  assert.ok(quota, state.live().map((i) => i.id).join())
  assert.match(String((quota.tooltip as { value?: string })?.value), /\$\(database\) `Session .+ · c0c0a1a1` · prompt cache cools in ~/)
  for (const other of state.live().filter((i) => i.id !== 'tokenPace.cache')) {
    assert.equal((other as unknown as { accessibilityInformation?: unknown }).accessibilityInformation, undefined, other.id)
  }
  // The API's view of the bar says the same: the entry after the quota window, before the tokens.
  const ids = host.api.statusBar().map((i) => i.id)
  assert.ok(ids.indexOf('tokenPace.cache') > 0 && ids.indexOf('tokenPace.cache') < ids.indexOf('tokenPace.tokens'), ids.join())
  // Switched off in the settings, the entry goes.
  state.set('tokenPace.statusBar.show', ['claudeQuota', 'tokens'])
  state.fireConfigChange(['tokenPace.statusBar.show'])
  await waitFor('the entry to go', () => state.textOf('tokenPace.cache') === undefined)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the page gets no copy of the host\'s budgets: under Codex no push carries allBudgets, while the bar\'s budget item and the budget alerts still read every budget (1.8 L-3)', async () => {
  // §3.0 (j): the status bar and the budget alerts read `latestVm.allBudgets` in the host; only the
  // page's payload loses the field. A Claude budget, a stored Codex view: the page shows no budget
  // row and gets none of the host's, the bar still shows the Claude budget and its alert speaks.
  const kept = new Map<string, unknown>([['tokenPace.ui', { range: '30d', providers: ['codex'] }]])
  const intervals = holdIntervals()
  try {
    await activateHost(makeFixture(), REPO, {
      globalState: kept,
      settings: {
        'tokenPace.statusBar.show': ['budget', 'tokens'],
        'tokenPace.dashboard.sections': ['budget', 'summary'],
        'tokenPace.budgets': [{ scope: 'claude', period: 'month', unit: 'tokens', limit: 500 }],
        'tokenPace.alerts.budgetPercent': 50,
      },
    })
    await waitOwnColdStart(state, 'the cold scan')
    await waitFor('the budget entry', () => state.textOf(BUDGET_ITEM) !== undefined)
    assert.match(String(state.textOf(BUDGET_ITEM)), /^budget \d+%/, String(state.textOf(BUDGET_ITEM)))
    const page = openDashboard()
    await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
    const first = page.sent.find((m) => (m as { type?: unknown }).type === 'data') as { payload: ViewModel }
    assert.equal(first.payload.provider, 'codex')
    assert.deepEqual(first.payload.budgets, [])
    assert.equal('allBudgets' in first.payload, false, 'the whole page carries the host\'s budgets')
    // The Claude budget over its percentage speaks under the Codex view: the alerts read the host's rows.
    assert.ok(intervals.fire(60_000) > 0, 'no alert interval is armed')
    await waitFor('the budget alert', () => {
      if (/Alert \(budget\b/.test(state.logText())) return true
      intervals.fire(60_000)
      return false
    })
    assert.match(state.logText(), /Alert \(budget[^\n]*Claude Code/)
    // To All and back: the pushes that answer carry the budget rows the view shows, never the host's.
    page.post({ type: 'setProvider', provider: 'all' })
    await waitFor('the All view', () => page.sent.some((m) => (m as { type?: unknown; key?: unknown }).type === 'section'
      && (m as { key?: unknown }).key === 'budget' && ((m as { payload: { budgets: unknown[] } }).payload.budgets.length === 1)))
    page.post({ type: 'setProvider', provider: 'codex' })
    await sleep(300)
    assert.equal(JSON.stringify(page.sent).includes('"allBudgets"'), false, 'a push carried the host\'s budgets')
    // The bar kept its budget item through both switches.
    assert.match(String(state.textOf(BUDGET_ITEM)), /^budget \d+%/)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    intervals.restore()
  }
})

test('stored opened agent nodes and the selection restore by shape; over-long keys are dropped', async () => {
  // The two agent tree fields are opaque node keys: only their shape is checked on restore —
  // strings of at most 200 chars, at most 200 opened nodes, a selection that is such a string
  // or null. The caps are read where `activateHost` reads everything else: after the stub.
  const { MAX_AGENT_EXPANDED, MAX_AGENT_KEY_CHARS } = require('../src/viewModel') as typeof import('../src/viewModel')
  assert.deepEqual([MAX_AGENT_EXPANDED, MAX_AGENT_KEY_CHARS], [200, 200])
  const long = 'k'.repeat(201)
  const opened = ['s:s1', long, 7, '', 's:s1', null, ...Array.from({ length: 250 }, (_, i) => `a:${i}`)]
  const kept = new Map<string, unknown>([
    // 1.5.0 kept folds instead; it was never published, and a fold is not an opened node.
    ['tokenPace.ui', { range: '30d', agentsExpanded: opened, agentsFolded: ['w:s1|wf_1'], agentSelected: 'l:toolu_01' }],
  ])
  const host = await activateHost(makeFixture(), REPO, { globalState: kept })
  await state.execute('tokenPace.setRange', '7d')
  const ui = host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
  const restored = ui?.agentsExpanded as string[]
  assert.ok(Array.isArray(restored), 'agentsExpanded was not written back')
  assert.equal(restored.length, MAX_AGENT_EXPANDED)
  assert.equal(restored.includes(long), false)
  assert.ok(restored.every((k) => typeof k === 'string' && k.length > 0 && k.length <= MAX_AGENT_KEY_CHARS))
  assert.equal(new Set(restored).size, restored.length)
  // The cut keeps the newest ones — the list is in the order they were opened, as an open at
  // the cap keeps it — in their order; the oldest give way, the first key among them.
  assert.deepEqual(restored.slice(0, 2), ['a:50', 'a:51'])
  assert.equal(restored[restored.length - 1], 'a:249')
  assert.equal(restored.includes('s:s1'), false)
  assert.equal(restored.includes('w:s1|wf_1'), false, 'a 1.5.0 fold became an opened node')
  assert.equal('agentsFolded' in (ui as Record<string, unknown>), false, 'the 1.5.0 folds were carried along')
  assert.equal(ui?.agentSelected, 'l:toolu_01')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  // Folds alone — what a 1.5.0 window stored — open nothing: the tree starts collapsed.
  const folds = new Map<string, unknown>([['tokenPace.ui', { agentsFolded: ['s:s1', 'w:s1|wf_1'] }]])
  const third = await activateHost(makeFixture(), REPO, { globalState: folds })
  await state.execute('tokenPace.setRange', '7d')
  const fromFolds = third.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
  assert.deepEqual(fromFolds?.agentsExpanded, [])
  assert.equal('agentsFolded' in (fromFolds as Record<string, unknown>), false)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  const junk = new Map<string, unknown>([
    ['tokenPace.ui', { agentsExpanded: 'not-a-list', agentSelected: long }],
  ])
  const second = await activateHost(makeFixture(), REPO, { globalState: junk })
  await state.execute('tokenPace.setRange', '7d')
  const back = second.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
  assert.deepEqual(back?.agentsExpanded, [])
  assert.equal(back?.agentSelected, null)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('stored "more" steps restore by shape — a key, a whole number of steps from 1 to 10 — and a step is stored and pushed', async () => {
  // 1.6 D3: `ui.agentsMore` is the view state's too. Entry by entry: a key of the opened nodes'
  // shape and a whole number of steps within MAX_MORE_PAGES; anything else dropped, a key stored
  // twice keeps its last entry, and a list over the cap its newest.
  const { MAX_AGENT_MORE, MAX_MORE_PAGES } = require('../src/agentTree') as typeof import('../src/agentTree')
  assert.deepEqual([MAX_AGENT_MORE, MAX_MORE_PAGES], [200, 10])
  const long = 'k'.repeat(201)
  const more = [
    { key: 'w:s1|wf_1', pages: 2 }, { key: long, pages: 1 }, { key: '', pages: 1 }, { key: 7, pages: 1 },
    { key: 'w:s1|wf_2', pages: 0 }, { key: 'w:s1|wf_3', pages: 11 }, { key: 'w:s1|wf_4', pages: 1.5 },
    { key: 'w:s1|wf_5', pages: '2' }, null, 'w:s1|wf_6', { key: 'w:s1|wf_1', pages: 3 },
    ...Array.from({ length: 250 }, (_, i) => ({ key: `a:${i}`, pages: 1 })),
  ]
  const kept = new Map<string, unknown>([['tokenPace.ui', { agentsExpanded: ['w:s1|wf_1'], agentsMore: more }]])
  const host = await activateHost(makeFixture(), REPO, { globalState: kept })
  await waitOwnColdStart(state)
  await state.execute('tokenPace.setRange', '7d')
  const ui = host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
  const restored = ui?.agentsMore as Array<{ key: string; pages: number }>
  assert.ok(Array.isArray(restored), 'agentsMore was not written back')
  assert.equal(restored.length, MAX_AGENT_MORE)
  assert.ok(restored.every((e) => typeof e.key === 'string' && e.key.length > 0 && e.key.length <= 200
    && Number.isInteger(e.pages) && e.pages >= 1 && e.pages <= MAX_MORE_PAGES), JSON.stringify(restored.slice(0, 3)))
  assert.equal(new Set(restored.map((e) => e.key)).size, restored.length)
  assert.equal(restored[restored.length - 1].key, 'a:249')
  // The node's last entry wins, and the cut keeps the newest: it was the oldest left.
  assert.equal(restored.some((e) => e.key === 'w:s1|wf_1'), false)
  for (const bad of [long, 'w:s1|wf_2', 'w:s1|wf_3', 'w:s1|wf_4', 'w:s1|wf_5', 'w:s1|wf_6']) {
    assert.equal(restored.some((e) => e.key === bad), false, bad)
  }
  // A step from the page is stored and the section pushed at once, carrying it.
  const page = openDashboard()
  await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
  const before = page.sent.length
  page.post({ type: 'agentMore', key: 'w:s1|wf_1' })
  const after = host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.agentsMore as Array<{ key: string; pages: number }>
  assert.deepEqual(after[after.length - 1], { key: 'w:s1|wf_1', pages: 1 })
  const pushes = page.sent.slice(before).filter((m) => {
    const x = m as { type?: unknown; key?: unknown }
    return x.type === 'section' && x.key === 'agents'
  }) as Array<{ payload: { ui: { agentsMore: Array<{ key: string; pages: number }> } } }>
  assert.equal(pushes.length, 1, 'the agents section was not pushed')
  assert.deepEqual(pushes[0].payload.ui.agentsMore[pushes[0].payload.ui.agentsMore.length - 1], { key: 'w:s1|wf_1', pages: 1 })
  // Junk in place of the list is no list.
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const junk = new Map<string, unknown>([['tokenPace.ui', { agentsMore: 'not-a-list' }]])
  const second = await activateHost(makeFixture(), REPO, { globalState: junk })
  // Its own cold start done before it goes, so the next test starts with no scan of this one
  // still reading.
  await waitOwnColdStart(state, 'the second cold start')
  await state.execute('tokenPace.setRange', '7d')
  assert.deepEqual(second.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.agentsMore, [])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

// 1.6 P10a (L3) changed two lines of P3b's: a stored `week` — the 7-day block's row — is a place of
// the list now, kept beside a selection, and a selection the page posts from it is stored; a place
// the host does not know is still dropped whole (`Week` below).
test('the row the details open under restores by shape, beside a selection only, and a selection from the list is stored and pushed', async () => {
  // 1.6 N2: `ui.agentSelectedIn` is a place of the list — the tree's, the running list's or (L3)
  // the 7-day block's — and means something only while a node is selected; anything else comes
  // back as the tree.
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ agentSelected: 'a:a94f0001', agentSelectedIn: 'now' }, 'now'],
    [{ agentSelected: 'a:a94f0001', agentSelectedIn: 'tree' }, 'tree'],
    [{ agentSelected: 'a:a94f0001', agentSelectedIn: 'week' }, 'week'],
    [{ agentSelected: 'a:a94f0001', agentSelectedIn: 'Week' }, 'tree'],
    [{ agentSelected: 'a:a94f0001', agentSelectedIn: ['now'] }, 'tree'],
    [{ agentSelected: 'a:a94f0001' }, 'tree'],
    [{ agentSelected: null, agentSelectedIn: 'now' }, 'tree'],
  ]
  for (const [stored, want] of cases) {
    const kept = new Map<string, unknown>([['tokenPace.ui', stored]])
    const host = await activateHost(makeFixture(), REPO, { globalState: kept })
    await waitOwnColdStart(state)
    await state.execute('tokenPace.setRange', '7d')
    const ui = host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
    assert.equal(ui?.agentSelectedIn, want, JSON.stringify(stored))
    assert.equal(ui?.agentSelected, stored.agentSelected ?? null, JSON.stringify(stored))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  }
  // What the page posts from a row of the running list is stored with its place, and the section
  // is pushed at once, carrying it; a selection from the same node's tree row moves it back.
  const host = await activateHost(makeFixture(), REPO)
  await waitOwnColdStart(state)
  const page = openDashboard()
  await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
  const pushesSince = (from: number): Array<{ payload: { ui: { agentSelected: unknown; agentSelectedIn: unknown } } }> =>
    page.sent.slice(from).filter((m) => {
      const x = m as { type?: unknown; key?: unknown }
      return x.type === 'section' && x.key === 'agents'
    }) as Array<{ payload: { ui: { agentSelected: unknown; agentSelectedIn: unknown } } }>
  let before = page.sent.length
  page.post({ type: 'agentSelect', key: 'a:a94f0001', from: 'now' })
  let ui = host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
  assert.deepEqual([ui?.agentSelected, ui?.agentSelectedIn], ['a:a94f0001', 'now'])
  let pushes = pushesSince(before)
  assert.equal(pushes.length, 1, 'the agents section was not pushed')
  assert.deepEqual([pushes[0].payload.ui.agentSelected, pushes[0].payload.ui.agentSelectedIn], ['a:a94f0001', 'now'])
  before = page.sent.length
  page.post({ type: 'agentSelect', key: 'a:a94f0001', from: 'tree' })
  ui = host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
  assert.deepEqual([ui?.agentSelected, ui?.agentSelectedIn], ['a:a94f0001', 'tree'])
  pushes = pushesSince(before)
  assert.equal(pushes.length, 1, 'moving the details did not push the section')
  assert.equal(pushes[0].payload.ui.agentSelectedIn, 'tree')
  // 1.6 L3: from a row of the 7-day block — stored with its place, and pushed.
  before = page.sent.length
  page.post({ type: 'agentSelect', key: 'a:a94f0001', from: 'week' })
  ui = host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
  assert.deepEqual([ui?.agentSelected, ui?.agentSelectedIn], ['a:a94f0001', 'week'])
  assert.equal(pushesSince(before).length, 1, 'a selection from the 7-day block did not push the section')
  // A place the host does not know drops the message whole: nothing stored, nothing pushed.
  before = page.sent.length
  page.post({ type: 'agentSelect', key: 'a:a94f0002', from: 'Week' })
  ui = host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
  assert.deepEqual([ui?.agentSelected, ui?.agentSelectedIn], ['a:a94f0001', 'week'])
  assert.equal(pushesSince(before).length, 0)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the 7-day block\'s disclosure is stored and pushed at once; a stored state restores by shape (1.6 L3)', async () => {
  // Restored as a boolean, and only as one: anything else is the default, closed.
  const cases: Array<[unknown, boolean]> = [[true, true], [false, false], ['true', false], [1, false], [null, false], [undefined, false]]
  for (const [stored, want] of cases) {
    const kept = new Map<string, unknown>([['tokenPace.ui', { agentsWeekOpen: stored }]])
    const host = await activateHost(makeFixture(), REPO, { globalState: kept })
    await waitOwnColdStart(state)
    await state.execute('tokenPace.setRange', '7d')
    assert.equal(host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.agentsWeekOpen, want, JSON.stringify(stored))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  }
  // The page's disclosure: stored, and the section pushed at once with the block in it; again, closed.
  const host = await activateHost(makeFixture(), REPO)
  await waitOwnColdStart(state)
  const page = openDashboard()
  await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
  const agentPushes = (from: number): Array<{ payload: { ui: { agentsWeekOpen: unknown }; agents: { week: unknown } } }> =>
    page.sent.slice(from).filter((m) => {
      const x = m as { type?: unknown; key?: unknown }
      return x.type === 'section' && x.key === 'agents'
    }) as Array<{ payload: { ui: { agentsWeekOpen: unknown }; agents: { week: unknown } } }>
  let before = page.sent.length
  page.post({ type: 'agentsWeek' })
  assert.equal(host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.agentsWeekOpen, true)
  let pushes = agentPushes(before)
  assert.equal(pushes.length, 1, 'opening the block did not push the section')
  assert.equal(pushes[0].payload.ui.agentsWeekOpen, true)
  assert.ok(pushes[0].payload.agents.week && typeof pushes[0].payload.agents.week === 'object', 'the push carries no block')
  before = page.sent.length
  page.post({ type: 'agentsWeek' })
  assert.equal(host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.agentsWeekOpen, false)
  pushes = agentPushes(before)
  assert.equal(pushes.length, 1, 'closing the block did not push the section')
  assert.deepEqual([pushes[0].payload.ui.agentsWeekOpen, pushes[0].payload.agents.week], [false, null])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the chart\'s split is stored and the chart pushed with it; a stored split restores as one of its two words (1.6 O2)', async () => {
  // Each host's own cold scan is waited for by its own status bar item — the Σ of the tokens item
  // (1.7 D-C: `waitOwnColdStart`, which every wait for a cold start in this file uses now).
  const scanned = (): Promise<void> => waitOwnColdStart(state, 'the cold scan')
  // Restored as one of the two words, and only as one: anything else is the split by model.
  const cases: Array<[unknown, string]> = [['agents', 'agents'], ['model', 'model'], ['Agents', 'model'], ['provider', 'model'],
    [true, 'model'], [null, 'model'], [undefined, 'model']]
  for (const [stored, want] of cases) {
    const kept = new Map<string, unknown>([['tokenPace.ui', { chartSplit: stored, range: '30d' }]])
    const host = await activateHost(makeFixture(), REPO, { globalState: kept })
    await scanned()
    await state.execute('tokenPace.setRange', '7d')
    assert.equal(host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.chartSplit, want, JSON.stringify(stored))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  }
  // The page's chip: stored, and the chart pushed at once, split — each provider's main sessions,
  // and no subagents' band, the fixture having no subagent —; pressed again, by model.
  const host = await activateHost(makeFixture(), REPO)
  await scanned()
  const page = openDashboard()
  await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
  type ChartPush = { payload: { chart: { split: unknown; series: Array<{ key: string }> } } }
  const chartPushes = (from: number): ChartPush[] =>
    page.sent.slice(from).filter((m) => {
      const x = m as { type?: unknown; key?: unknown }
      return x.type === 'section' && x.key === 'chart'
    }) as ChartPush[]
  let before = page.sent.length
  page.post({ type: 'setChartSplit', split: 'agents' })
  assert.equal(host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.chartSplit, 'agents')
  let pushes = chartPushes(before)
  assert.equal(pushes.length, 1, 'the split did not push the chart')
  assert.equal(pushes[0].payload.chart.split, 'agents')
  assert.deepEqual(pushes[0].payload.chart.series.map((s) => s.key), ['claude:main', 'codex:main'])
  // A word the parser does not know is dropped whole: nothing stored, nothing pushed.
  before = page.sent.length
  page.post({ type: 'setChartSplit', split: 'provider' })
  assert.equal(host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.chartSplit, 'agents')
  assert.equal(chartPushes(before).length, 0)
  before = page.sent.length
  page.post({ type: 'setChartSplit', split: 'model' })
  assert.equal(host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.chartSplit, 'model')
  pushes = chartPushes(before)
  assert.equal(pushes.length, 1, 'the split by model did not push the chart')
  assert.equal(pushes[0].payload.chart.split, 'model')
  assert.deepEqual(pushes[0].payload.chart.series.map((s) => s.key).sort(),
    ['claude:claude-opus-4-6', 'claude:claude-sonnet-4-6', 'codex:gpt-5.4-synthetic'])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('a reader with 200 stored opened nodes, all long gone, can still open one: the oldest gives way', async () => {
  // Nothing prunes the key of a node that has left the tree — a session past the list, an agent
  // past the seven days — so a regular reader reaches the cap with keys that match nothing. The
  // click on a node of today must still open it, be stored and reach the page.
  const { MAX_AGENT_EXPANDED } = require('../src/viewModel') as typeof import('../src/viewModel')
  const stale = Array.from({ length: MAX_AGENT_EXPANDED }, (_, i) => `s:gone-${i}`)
  const kept = new Map<string, unknown>([['tokenPace.ui', { agentsExpanded: stale }]])
  const host = await activateHost(makeFixture(), REPO, { globalState: kept })
  await waitOwnColdStart(state)
  const page = openDashboard()
  await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
  const before = page.sent.length
  page.post({ type: 'agentToggle', key: 's:todays-session' })
  const ui = host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')
  const stored = ui?.agentsExpanded as string[]
  assert.ok(Array.isArray(stored), 'agentsExpanded was not written back')
  assert.equal(stored.length, MAX_AGENT_EXPANDED)
  assert.equal(stored[stored.length - 1], 's:todays-session', 'the click opened nothing')
  assert.equal(stored.includes('s:gone-0'), false, 'the oldest key was kept')
  assert.deepEqual(stored.slice(0, 2), ['s:gone-1', 's:gone-2'])
  // The section is pushed at once, carrying the opened node.
  const pushes = page.sent.slice(before).filter((m) => {
    const x = m as { type?: unknown; key?: unknown }
    return x.type === 'section' && x.key === 'agents'
  }) as Array<{ payload: { ui: { agentsExpanded: string[] } } }>
  assert.equal(pushes.length, 1, 'the agents section was not pushed')
  assert.equal(pushes[0].payload.ui.agentsExpanded.includes('s:todays-session'), true)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('activate() returns the API the extension-host smoke test reads the bar through', async () => {
  // `test-e2e/` asserts a *real* settings round-trip through this return value, so what it
  // reports has to be exactly what the bar shows — otherwise the smoke test could pass over
  // a window that renders nothing. Here that is checkable: the fake host records every item.
  const host = await activateHost(makeFixture(), REPO, {
    settings: { 'tokenPace.summary.period': 'today' },
  })
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')) as { version: string }
  assert.equal(host.api.version, manifest.version)

  await waitOwnColdStart(state, 'the cold scan')
  // Every id on the bar, with the bar's own text. The comparison goes by id rather than by
  // position: `state.live()` records items in creation order, the API in bar order. Each id
  // once, too — the two tests before this one dispose their activations while the cold scan
  // still runs, and a disposed activation draws no frame into this recording.
  const items = host.api.statusBar()
  assert.deepEqual(items.map((i) => i.id).sort(), state.live().map((i) => i.id).sort())
  for (const item of items) assert.equal(item.text, state.textOf(item.id))

  // The same live seam the smoke test watches, one layer lower: the API has to follow a
  // settings change without a reload, because that is the only way the e2e check can see one.
  const before = state.textOf(TOKENS_ITEM)
  state.set('tokenPace.summary.period', '7d')
  state.fireConfigChange(['tokenPace.summary.period'])
  await waitFor('the period to change', () => String(state.textOf(TOKENS_ITEM) ?? '').endsWith('· 7d'))
  const after = host.api.statusBar().find((i) => i.id === TOKENS_ITEM)?.text
  assert.notEqual(after, before)
  assert.equal(after, state.textOf(TOKENS_ITEM))

  // Nothing but ids and texts: no tooltip, no command, nothing a transcript could reach.
  for (const item of host.api.statusBar()) {
    assert.deepEqual(Object.keys(item).sort(), ['id', 'text'])
  }

  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

// ---------------------------------------------------------------------------
// The Agents section: the hot-directory poll, the one-time replay, a follower
// ---------------------------------------------------------------------------

/**
 * The modules below the extension, loaded the way the extension itself is: lazily, once
 * `before` has moved the home directory. Loading discover.ts configures the default roots from
 * `os.homedir()`, and this file never lets that be the developer's own.
 */
function lazy(): {
  ext: typeof import('../src/extension')
  scan: typeof import('../src/scan')
  agg: typeof import('../src/agg')
  discover: typeof import('../src/discover')
} {
  return {
    ext: require('../src/extension'),
    scan: require('../src/scan'),
    agg: require('../src/agg'),
    discover: require('../src/discover'),
  }
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** Session ids in the shape Claude Code writes them, and two workflow runs. */
const ACTIVE = 'a0a0a0a0-1111-4111-8111-000000000001'
const IDLE = 'b0b0b0b0-2222-4222-8222-000000000002'
const RUN = 'wf_c0ffee00-3333-4333'
const RUN2 = 'wf_d0d0d0d0-4444-4444'

function writeLines(file: string, lines: string[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, lines.map((l) => `${l}\n`).join(''))
}

function appendLine(file: string, line: string): void {
  fs.appendFileSync(file, `${line}\n`)
}

function sidecarOf(file: string): string {
  return file.replace(/\.jsonl$/, '.meta.json')
}

interface AgentWorld {
  project: string
  activeMain: string
  idleMain: string
  /** A workflow agent that is still writing, and the journal of its run. */
  running: string
  journal: string
  /** A sync agent whose result the parent recorded. */
  sync: string
  /** The idle session's agent: silent for two hours, no result. */
  idleAgent: string
  /** What the world adds to the fixture's billable tokens. */
  billable: number
}

/**
 * Two Claude sessions beside the fixture's own: an active one with a running workflow agent
 * and a finished sync agent it launched, and one idle for two hours with a silent agent. Every
 * line is invented; the shapes are the ones test/fixtures/helpers.ts documents.
 */
function writeAgentWorld(fx: Fixture): AgentWorld {
  const project = path.join(fx.claudeRoot, '-tmp-token-pace-synthetic')
  const sub = (session: string, ...rest: string[]): string => path.join(project, session, 'subagents', ...rest)
  const w: AgentWorld = {
    project,
    activeMain: path.join(project, `${ACTIVE}.jsonl`),
    idleMain: path.join(project, `${IDLE}.jsonl`),
    running: sub(ACTIVE, 'workflows', RUN, 'agent-a1a1a1.jsonl'),
    journal: sub(ACTIVE, 'workflows', RUN, 'journal.jsonl'),
    sync: sub(ACTIVE, 'agent-c3c3c3.jsonl'),
    idleAgent: sub(IDLE, 'agent-b1b1b1.jsonl'),
    // The main 11 + 1 and its launch line 10 + 20, the running agent 20 + 2, the sync agent
    // 40 + 4, the idle main 13 + 1 and its agent 17 + 1. The parent's report is no usage.
    billable: 12 + 30 + 22 + 44 + 14 + 18,
  }
  writeLines(w.activeMain, [
    claudeLine({ id: 'msg_act_1', ts: T, usage: { input: 11, output: 1 }, final: true }),
    agentToolUseLine({ id: 'msg_act_2', ts: T, toolUseId: 'toolu_sync01', subagentType: 'Explore' }),
    agentResultLine({ ts: T, toolUseId: 'toolu_sync01', agentId: 'c3c3c3', totals: { tokens: 44, durationMs: 1000, toolUses: 0 } }),
  ])
  writeLines(w.running, [claudeLine({ id: 'msg_a1_1', ts: T, agentId: 'a1a1a1', usage: { input: 20, output: 2 } })])
  fs.writeFileSync(sidecarOf(w.running), metaJson({ agentType: 'workflow-subagent', model: 'opus', toolUseId: null }))
  writeLines(w.journal, [journalLine({ type: 'started', agentId: 'a1a1a1' })])
  writeLines(w.sync, [claudeLine({ id: 'msg_c3_1', ts: T, agentId: 'c3c3c3', usage: { input: 40, output: 4 }, final: true })])
  fs.writeFileSync(sidecarOf(w.sync), metaJson({ agentType: 'Explore', model: 'haiku', toolUseId: 'toolu_sync01' }))
  writeLines(w.idleMain, [claudeLine({ id: 'msg_idle_1', ts: T - 2 * HOUR, usage: { input: 13, output: 1 }, final: true })])
  writeLines(w.idleAgent, [claudeLine({ id: 'msg_b1_1', ts: T - 2 * HOUR, agentId: 'b1b1b1', usage: { input: 17, output: 1 } })])
  return w
}

/**
 * Scans the fixture in this process and leaves the result where the extension keeps its state:
 * as this build writes it (8), or as a build before the agent tables did (6) — every line
 * counted, every cursor at its file's end, and no agent table at all. 1.6 P2b: this build writes
 * version 8 (it was 7), and a version 6 has no runs and no revision to delete (it had no
 * `journalResults`/`agentsReplayed` either).
 */
async function seedSnapshot(fx: Fixture, version: 6 | 8): Promise<Snapshot> {
  const { agg, scan, discover } = lazy()
  discover.configureRoots({ claude: [fx.claudeDir], codex: [fx.codexDir] })
  const a = new agg.Aggregator()
  await scan.scan(a)
  const snap = JSON.parse(JSON.stringify(a.toSnapshot())) as Snapshot
  if (version === 6) {
    snap.version = 6
    delete snap.agents
    delete snap.launches
    delete snap.mains
    delete snap.runs
    delete snap.agentsRevision
    for (const p of Object.values(snap.pending)) {
      delete p.agent
      delete p.main
    }
  }
  fs.mkdirSync(fx.storage, { recursive: true })
  fs.writeFileSync(fx.stateFile, JSON.stringify(snap))
  return snap
}

/** The stored state, or null while it cannot be read (not written yet, or being replaced). */
function readState(fx: Fixture): Snapshot | null {
  try {
    return JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  } catch {
    return null
  }
}

function offsetsOf(snap: Snapshot): Record<string, number> {
  return Object.fromEntries(Object.entries(snap.cursors).map(([file, cur]) => [file, cur.offset]))
}

function treeKeys(nodes: TreeNode[]): string[] {
  return nodes.flatMap((n) => [n.key, ...treeKeys(n.children)])
}

/**
 * Makes every recursive `fs.watch` throw, as on a platform without one: the extension falls
 * back to its periodic sweep — held by the test below — and has its agent poll, which is what
 * the test watches. Undone by the function it returns.
 */
function blindRecursiveWatchers(): () => void {
  // The module object itself: the namespace import above has getters only, and the bundle
  // reads `watch` from this object at every call.
  const nodeFs = require('fs') as { watch: unknown }
  const real = nodeFs.watch as (...args: unknown[]) => fs.FSWatcher
  nodeFs.watch = (...args: unknown[]): fs.FSWatcher => {
    const options = args[1]
    if (typeof options === 'object' && options !== null && (options as { recursive?: unknown }).recursive === true) {
      throw new Error('synthetic: no recursive watcher in this test')
    }
    return real.apply(nodeFs, args)
  }
  return () => { nodeFs.watch = real }
}

interface HeldInterval { fn: () => void; ms: number }

/**
 * Holds every `setInterval` made from here on instead of arming it, until `restore`: the test
 * fires the ones of one period itself and can count what is still armed. Timeouts stay real —
 * the ingest's debounce is one of them.
 */
function holdIntervals(): { fire(ms: number): number; armed(): number; restore(): void } {
  const g = globalThis as unknown as { setInterval: unknown; clearInterval: unknown }
  const realSet = g.setInterval
  const realClear = g.clearInterval as (handle: unknown) => void
  const held = new Set<HeldInterval>()
  g.setInterval = (fn: () => void, ms?: number): HeldInterval => {
    const h = { fn, ms: ms ?? 0 }
    held.add(h)
    return h
  }
  g.clearInterval = (handle: unknown): void => {
    if (!held.delete(handle as HeldInterval)) realClear(handle)
  }
  return {
    fire: (ms) => {
      const due = [...held].filter((h) => h.ms === ms)
      for (const h of due) h.fn()
      return due.length
    },
    armed: () => held.size,
    restore: () => {
      g.setInterval = realSet
      g.clearInterval = realClear
    },
  }
}

test('a poll pass lists the agent files of active sessions only and hands on the new and the changed ones', async () => {
  const { scan, agg, discover } = lazy()
  const home = tmpDir('tp-poll')
  const at = (...p: string[]): string => path.join(home, 'projects', '-tmp-poll', ...p)
  const now = Date.now()
  const line = (id: string, ts: number, agentId?: string): string => claudeLine({ id, ts, agentId, usage: { input: 1 } })
  const active = at('s-active.jsonl')
  const idle = at('s-idle.jsonl')
  // Its own transcript went quiet an hour ago, but one of its agents is still writing.
  const lively = at('s-lively.jsonl')
  const x1 = at('s-active', 'subagents', 'agent-e1.jsonl')
  const y1 = at('s-idle', 'subagents', 'agent-f1.jsonl')
  const z1 = at('s-lively', 'subagents', 'agent-d1.jsonl')
  writeLines(active, [line('m1', now - MINUTE)])
  writeLines(idle, [line('m2', now - HOUR)])
  writeLines(lively, [line('m3', now - HOUR)])
  writeLines(x1, [line('x1', now - MINUTE, 'e1')])
  writeLines(y1, [line('y1', now - HOUR, 'f1')])
  writeLines(z1, [line('z1', now - MINUTE, 'd1')])
  discover.configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })
  const a = new agg.Aggregator()
  await scan.scan(a)

  // By the records alone: the session's own last line, or one of its agents'.
  assert.deepEqual(scan.activeAgentSessions(a, now), [active, lively].sort())
  // 1.6 P13b (L4, pinned and changed): a pass also names the run records of the active sessions'
  // runs that changed — none here, as no run has a journal yet.
  assert.deepEqual(await scan.agentPollFiles(a, now), { sessions: 2, listed: 2, changed: [], records: [] })

  // A line more, a workflow run in a directory made after the scan, a file touched without
  // growing — and a line in the idle session, which no pass lists.
  appendLine(x1, line('x2', now, 'e1'))
  const x2 = at('s-active', 'subagents', 'workflows', 'wf_1', 'agent-e2.jsonl')
  const journal = at('s-active', 'subagents', 'workflows', 'wf_1', 'journal.jsonl')
  writeLines(x2, [line('x3', now, 'e2')])
  writeLines(journal, [journalLine({ type: 'started', agentId: 'e2' })])
  const later = new Date(now + 5000)
  fs.utimesSync(z1, later, later)
  appendLine(y1, line('y2', now - HOUR, 'f1'))
  assert.deepEqual(await scan.agentPollFiles(a, now), { sessions: 2, listed: 4, changed: [x1, x2, journal, z1], records: [] })

  // The comparison itself: size or mtime against the cursor, no cursor is new, a file gone is
  // nothing to read.
  const gone = at('s-active', 'subagents', 'agent-e9.jsonl')
  a.cursors.set(gone, { offset: 1, size: 1, ino: 1, dev: 1, mtime: 1 })
  assert.deepEqual(await scan.changedSinceCursor([active, x1, gone, x2, z1], a.cursors), [x1, x2, z1])

  // A record that names a session outside every configured root is never listed.
  const snap = a.toSnapshot()
  const outside = path.join(tmpDir('tp-elsewhere'), 's-out.jsonl')
  snap.mains = { ...snap.mains, [outside]: { ...snap.mains![active], sessionId: 's-out' } }
  assert.deepEqual(scan.activeAgentSessions(agg.Aggregator.fromSnapshot(snap), now), [active, lively].sort())
})

test('an agent that writes nothing but rejected requests keeps its session in the poll while they keep coming (1.6 P5b #5)', async () => {
  // A transcript of nothing but requests the API rejected has its record from its first one
  // (D4), and a later rejection moves only the record's rejection, not its last reply: the check
  // read the last reply alone, so a session whose one agent kept being rejected dropped out of the
  // poll ten minutes after the first rejection, while the agent was still being written.
  const { scan, agg, discover } = lazy()
  const home = tmpDir('tp-poll-rejected')
  const at = (...p: string[]): string => path.join(home, 'projects', '-tmp-poll', ...p)
  const now = Date.now()
  const main = at('s-rejected.jsonl')
  const agent = at('s-rejected', 'subagents', 'agent-ab12.jsonl')
  writeLines(main, [claudeLine({ id: 'm1', ts: now - HOUR, usage: { input: 1 } })])
  writeLines(agent, [apiErrorLine({ id: 'r1', ts: now - HOUR, agentId: 'ab12' })])
  discover.configureRoots({ claude: [home], codex: [path.join(home, 'codex')] })
  const a = new agg.Aggregator()
  await scan.scan(a)
  assert.deepEqual(scan.activeAgentSessions(a, now), [], 'one rejection an hour ago is no activity now')

  appendLine(agent, apiErrorLine({ id: 'r2', ts: now - MINUTE, agentId: 'ab12' }))
  await scan.scan(a, { files: [agent] })
  const rec = a.agents().find((r) => r.agentId === 'ab12')
  assert.ok(rec)
  assert.equal(rec.requests, 0)
  assert.equal(rec.lastTs, now - HOUR, 'a rejection moved the last reply')
  assert.equal(rec.rejected?.at, now - MINUTE)
  assert.deepEqual(scan.activeAgentSessions(a, now), [main])
  // And ten minutes after the latest one the session is idle again.
  assert.deepEqual(scan.activeAgentSessions(a, now - MINUTE + 11 * MINUTE), [])
})

test('the poll is wanted while an agent runs or a session is active, and never for an idle one', () => {
  // 1.6 D8: an active session may start a workflow run at any moment, and a `Workflow` call
  // leaves no launch the tree could wait on — so an active session is enough, whatever is below
  // it. Until 1.5.1 a finished agent in an active session stopped the poll, and the first file of
  // a run started next was left to a watcher that can miss it.
  const { ext } = lazy()
  const node = (over: Partial<TreeNode>): TreeNode => ({
    key: 'a:0', kind: 'agent', label: 'Agent', fullLabel: 'Agent', startClock: null, lastClock: null, sub: null, state: 'done', derived: false, usage: '–', usageAgents: null,
    lowerBound: false, lowerBoundText: null, duration: '–', startTs: null, lastTs: null, silence: false, hookWait: null, agentCount: 0, hasChildren: false, childrenTotal: 0,
    childrenMore: 0, tally: null, tallyText: null, tallySpoken: null, tallyParts: null, superseded: false, children: [], ...over,
  })
  const tree = (roots: TreeNode[], running = 0): AgentTreeVm => ({ ...emptyAgentTree(), roots, running })
  const waiting = node({ key: 'l:toolu_x', kind: 'pending', state: 'unknown', derived: true })

  assert.equal(ext.agentPollWanted(undefined), false)
  assert.equal(ext.agentPollWanted(tree([])), false)
  assert.equal(ext.agentPollWanted(tree([node({ kind: 'session', state: 'active', children: [node({})] })])), true,
    'a finished agent in an active session: the session may start the next one')
  assert.equal(ext.agentPollWanted(tree([node({ kind: 'session', state: 'active' })])), true,
    'an active session without agents')
  // The count covers every root, the ones beyond the list too.
  assert.equal(ext.agentPollWanted(tree([], 1)), true)
  assert.equal(ext.agentPollWanted(tree([node({ kind: 'session', state: 'active', children: [node({ children: [waiting] })] })])),
    true, 'a launch deep in an active session')
  assert.equal(ext.agentPollWanted(tree([node({ kind: 'session', state: 'idle', children: [waiting] })])), false,
    'a launch in an idle session: no pass would list its directory')
  assert.equal(ext.agentPollWanted(tree([node({ kind: 'session', state: 'idle', children: [node({})] }),
    node({ key: 's:2', kind: 'session', state: 'unknown' })])), false, 'every session idle and nothing running')
  // Only a session's own state counts: the decision reads the roots, never a node's children,
  // which the page need not carry.
  assert.equal(ext.agentPollWanted(tree([node({ kind: 'session', state: 'idle', children: [node({ kind: 'session', state: 'active' })] })])),
    false, 'an active state below the roots')
})

test('1.7 F2: the poll reads the active sessions, which are all roots — the group of earlier sessions never wants it', () => {
  const { ext } = lazy()
  const node = (over: Partial<TreeNode>): TreeNode => ({
    key: 'a:0', kind: 'agent', label: 'Agent', fullLabel: 'Agent', startClock: null, lastClock: null, sub: null, state: 'done', derived: false, usage: '–', usageAgents: null,
    lowerBound: false, lowerBoundText: null, duration: '–', startTs: null, lastTs: null, silence: false, hookWait: null, agentCount: 0, hasChildren: false, childrenTotal: 0,
    childrenMore: 0, tally: null, tallyText: null, tallySpoken: null, tallyParts: null, superseded: false, children: [], ...over,
  })
  const tree = (roots: TreeNode[], running = 0): AgentTreeVm => ({ ...emptyAgentTree(), roots, running })
  const idle = node({ key: 's:1', kind: 'session', state: 'idle', derived: true, hasChildren: true, childrenTotal: 1, children: [node({})] })
  const group = (children: TreeNode[]): TreeNode => node({ key: EARLIER_KEY, kind: 'group', label: 'Earlier sessions (1)', fullLabel: 'Earlier sessions (1)',
    state: 'idle', derived: true, hasChildren: true, childrenTotal: children.length, children })
  // The group closed or open, alone: nothing is active, nothing runs — no poll.
  assert.equal(ext.agentPollWanted(tree([group([])])), false, 'a closed group of earlier sessions')
  assert.equal(ext.agentPollWanted(tree([group([idle])])), false, 'an open one')
  // An active session beside it: the poll, as in 1.6.
  assert.equal(ext.agentPollWanted(tree([node({ key: 's:2', kind: 'session', state: 'active' }), group([idle])])), true)
  // What runs is counted on every root, the group's sessions included — none of which runs.
  assert.equal(ext.agentPollWanted(tree([group([idle])], 1)), true)
  // The real builder's tree: an active session and an idle one, the idle one in the group — the
  // poll wanted for the active one alone; the idle one alone, not.
  const { buildAgentTree } = require('../src/agentTreeBuild') as typeof import('../src/agentTreeBuild')
  const now = Date.UTC(2026, 8, 24, 12, 0, 0)
  const main = (sessionId: string, lastTs: number) => ({
    source: 'claude' as const, sessionId, firstTs: lastTs - 3_600_000, lastTs, models: [], input: 1, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0,
    output: 1, reasoning: 0, requests: 1, outputFinal: 1, toolCalls: 0, ccVersion: null, permissionMode: null, compactions: 0, lastCompaction: null,
    lastRequest: null, lastUserAt: null,
  })
  const tcfg = { zone: 'utc' as const, dayBoundaryHour: 0, startOfWeek: 'monday' as const, hourCycle: 'h23' as const }
  const built = (mains: ReturnType<typeof main>[]): AgentTreeVm => buildAgentTree({ agents: [], launches: [], mains, sessions: [], attribution: 'none', selected: null, tcfg }, now)
  const both = built([main('s-active', now - 60_000), main('s-idle', now - 3_600_000)])
  assert.deepEqual(both.roots.map((r) => r.kind), ['session', 'group'])
  assert.equal(ext.agentPollWanted(both), true)
  const quiet = built([main('s-idle', now - 3_600_000)])
  assert.deepEqual(quiet.roots.map((r) => r.kind), ['group'])
  assert.equal(ext.agentPollWanted(quiet), false)
})

test('the poll keeps one timer at most, never runs two passes at once, and outlives no failure', async () => {
  const { ext } = lazy()
  const made: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
  const timers = {
    set: (fn: () => void, ms: number) => {
      const t = { fn, ms, cleared: false }
      made.push(t)
      return t
    },
    clear: (handle: unknown) => { (handle as { cleared: boolean }).cleared = true },
  }
  const settle = (): Promise<void> => new Promise((r) => setImmediate(r))
  let passes = 0
  let finish: () => void = () => undefined
  const poll = new ext.AgentPoll(() => {
    passes++
    return new Promise<void>((r) => { finish = r })
  }, ext.AGENT_POLL_MS, timers)

  assert.equal(poll.on, false)
  assert.equal(poll.set(true), true)
  assert.equal(poll.set(true), false, 'asked twice, it still keeps one timer')
  assert.deepEqual(made.map((t) => t.ms), [ext.AGENT_POLL_MS])
  made[0].fn()
  await settle()
  assert.equal(passes, 1)
  // The pass is still at work: the next tick waits for the one after.
  made[0].fn()
  await settle()
  assert.equal(passes, 1)
  finish()
  await settle()
  made[0].fn()
  await settle()
  assert.equal(passes, 2)
  finish()
  assert.equal(poll.set(false), true)
  assert.equal(made[0].cleared, true)
  assert.equal(poll.set(false), false)
  assert.equal(poll.on, false)

  // A pass that fails reports it itself; the timer ticks on and is not left waiting for it.
  let failures = 0
  const failing = new ext.AgentPoll(() => {
    failures++
    return Promise.reject(new Error('synthetic failure'))
  }, ext.AGENT_POLL_MS, timers)
  failing.set(true)
  const t = made[made.length - 1]
  t.fn()
  await settle()
  t.fn()
  await settle()
  assert.equal(failures, 2)
  failing.dispose()
  assert.equal(t.cleared, true)
})

// ---------------------------------------------------------------------------
// The live cost (1.6 L5)
// ---------------------------------------------------------------------------

/** A LiveCadence with spies for its two rebuilds. */
function cadenceWithSpies(minMs?: number): {
  cadence: InstanceType<ReturnType<typeof lazy>['ext']['LiveCadence']>
  full: number[]
  agents: number[]
  failNext: { value: boolean }
} {
  const { ext } = lazy()
  const full: number[] = []
  const agents: number[] = []
  const failNext = { value: false }
  const cadence = new ext.LiveCadence({
    full: (now) => {
      if (failNext.value) { failNext.value = false; return false }
      full.push(now)
      return true
    },
    agents: (now) => { agents.push(now) },
  }, minMs)
  return { cadence, full, agents, failNext }
}

test('a change of the agent tables alone rebuilds the Agents section alone, never the whole view model (1.6 L5)', () => {
  const { ext } = lazy()
  assert.equal(ext.VM_MIN_INTERVAL_MS, 5000)
  const { cadence, full, agents } = cadenceWithSpies()
  // No whole model yet: an ingest builds it — there is nothing an Agents section could go onto.
  assert.equal(cadence.ingested({ buckets: false, agents: true }, 1_000), 'full')
  assert.deepEqual(full, [1_000])
  // A journal line, a parent's result, a sidecar a moment later: the section alone, again and again.
  for (const at of [1_400, 1_800, 7_000, 60_000]) assert.equal(cadence.ingested({ buckets: false, agents: true }, at), 'agents')
  assert.deepEqual(full, [1_000], 'buildViewModel ran for a change of the agent tables')
  assert.deepEqual(agents, [1_400, 1_800, 7_000, 60_000])
  assert.equal(cadence.stale, false)
  // Nothing changed at all: nothing is rebuilt.
  assert.equal(cadence.ingested({ buckets: false, agents: false }, 61_000), 'none')
  assert.deepEqual(agents.length, 4)
  // An event is whole, always; so is a tick once the interval has passed — as before 1.6.
  cadence.event(61_500)
  cadence.tick(62_000)
  cadence.tick(66_499)
  cadence.tick(66_500)
  assert.deepEqual(full, [1_000, 61_500, 66_500])
})

test('a burst of bucket lines over 12 s makes at most three whole rebuilds, and every change reaches one within the interval (1.6 L5)', () => {
  const { cadence, full, agents } = cadenceWithSpies()
  cadence.event(0)
  // An ingest every 400 ms (the debounce) with tokens of a running agent, and the one-second tick.
  let pendingSince: number | null = null
  let longestWait = 0
  const plans: string[] = []
  for (let at = 100; at <= 12_000; at += 100) {
    const before = full.length
    if (at % 400 === 0) {
      plans.push(cadence.ingested({ buckets: true, agents: true }, at))
      if (full.length === before && pendingSince === null) pendingSince = at
    }
    if (at % 1000 === 0) cadence.tick(at)
    if (full.length > before && pendingSince !== null) {
      longestWait = Math.max(longestWait, at - pendingSince)
      pendingSince = null
    }
  }
  const whole = full.filter((at) => at > 0)
  assert.ok(whole.length <= 3, `${whole.length} whole rebuilds: ${whole.join(', ')}`)
  assert.ok(whole.length >= 2, 'the deferred bucket changes never reached a whole rebuild')
  // 1.5 rebuilt the whole model on every ingest: thirty of them here. Now each is either the
  // whole model (when the interval has passed) or the Agents section alone — the tree stays live.
  assert.equal(plans.length, 30)
  assert.ok(plans.every((p) => p === 'full' || p === 'agents'), plans.join(', '))
  assert.equal(agents.length, plans.filter((p) => p === 'agents').length)
  assert.ok(longestWait <= 5000, `a bucket change waited ${longestWait} ms`)
  // The last change is still waiting, and the next tick past the interval takes it.
  assert.equal(cadence.stale, true)
  cadence.tick(full[full.length - 1] + 5000)
  assert.equal(cadence.stale, false)
})

test('a whole rebuild that failed leaves the bucket change stale and is tried again at the next tick (1.6 L5)', () => {
  const { cadence, full, failNext } = cadenceWithSpies()
  cadence.event(0)
  cadence.ingested({ buckets: true, agents: false }, 1_000)
  assert.equal(cadence.stale, true)
  failNext.value = true
  cadence.tick(5_000)
  assert.equal(cadence.stale, true, 'a failed build took the change with it')
  cadence.tick(6_000)
  assert.deepEqual(full, [0, 6_000])
  assert.equal(cadence.stale, false)
  // A clock that went back is no interval: the next frame is whole.
  cadence.ingested({ buckets: true, agents: false }, 3_000)
  assert.deepEqual(full, [0, 6_000, 3_000])
})

// 2.1.1 audit A6-4 (pinned and changed: every 10 s while the agent poll was on and every 5 s while it was off): each save
// writes the whole snapshot and makes every other window parse it again, so the timer saves at most every 30 s while any
// session writes; a first change after a quiet spell is saved at the next tick.
test('the timed save runs at most every 30 s while a session writes, the agent poll on or off; the first tick after a quiet spell saves (1.6 L5, 2.1.1 audit A6-4)', () => {
  const { ext } = lazy()
  assert.equal(ext.SAVE_MS, 5000)
  assert.equal(ext.AGENT_SAVE_MS, 30_000)
  const saves = (): number[] => {
    const out: number[] = []
    let last: number | null = null
    // A minute of the save timer's ticks, a few milliseconds early or late each, with something to save at every one.
    for (let i = 1; i <= 24; i++) {
      const at = i * ext.SAVE_MS + (i % 2 === 0 ? 7 : -7)
      if (ext.timedSaveDue(at, last)) { out.push(at); last = at }
    }
    return out
  }
  const two = saves()
  assert.equal(two.length, 4, two.join(', '))
  for (let i = 1; i < two.length; i++) assert.ok(Math.abs(two[i] - two[i - 1] - 30_000) <= 20, two.join(', '))
  // The first tick always saves, a quiet spell longer than the interval saves at once, and a clock that went back is no
  // reason to wait.
  assert.equal(ext.timedSaveDue(1_000, null), true)
  assert.equal(ext.timedSaveDue(100_000, 60_000), true)
  assert.equal(ext.timedSaveDue(70_000, 60_000), false)
  assert.equal(ext.timedSaveDue(1_000, 50_000), true)
})

test('a journal line pushes the Agents section and the status bar entry alone; a whole rebuild would have pushed more (1.6 L5, O1)', async () => {
  const fx = makeFixture()
  const w = writeAgentWorld(fx)
  const RUN3 = 'wf_e0e0e0e0-5555-4555'
  const intervals = holdIntervals()
  const seeAgain = blindRecursiveWatchers()
  try {
    await activateHost(fx, REPO, { settings: { 'tokenPace.statusBar.show': ['claudeQuota', 'agents', 'tokens'] } })
    const { agg } = lazy()
    await waitFor('the whole tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
    // O1: the running workflow agent, on the bar.
    await waitFor('the agents entry', () => state.textOf('tokenPace.agents') === '~1 running')
    const page = openDashboard()
    await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
    // The session opened, so its runs are on the page.
    page.post({ type: 'agentToggle', key: `s:${ACTIVE}` })
    await sleep(500)
    const mark = page.sent.length

    // A new run's journal — its first line, an agent started and no transcript of it yet: the
    // agent tables change, no bucket does. A new file too, which a whole rebuild would count.
    writeLines(path.join(w.project, ACTIVE, 'subagents', 'workflows', RUN3, 'journal.jsonl'),
      [journalLine({ type: 'started', agentId: 'a3a3a3' })])
    assert.ok(intervals.fire(60_000) > 0, 'no sweep interval is armed')
    const runKey = `w:${ACTIVE}|${RUN3}`
    const pushedAfter = (from: number): Array<{ type?: unknown; key?: unknown; payload?: { agents?: AgentTreeVm } }> =>
      page.sent.slice(from) as Array<{ type?: unknown; key?: unknown; payload?: { agents?: AgentTreeVm } }>
    await waitFor('the new run on the page', () => pushedAfter(mark).some((m) =>
      m.type === 'section' && m.key === 'agents' && treeKeys(m.payload?.agents?.roots ?? []).includes(runKey)))
    await sleep(300)
    assert.deepEqual(pushedAfter(mark).map((m) => `${String(m.type)} ${String(m.key)}`), pushedAfter(mark).map(() => 'section agents'),
      'a change of the agent tables alone pushed more than the Agents section')
    // The entry followed the tree without a tick of its own: the run's journal-only agent runs too.
    assert.equal(state.textOf('tokenPace.agents'), '~2 running')

    // What the whole view model would have said: one file more on the data-quality line.
    const mark2 = page.sent.length
    page.post({ type: 'refresh' })
    await waitFor('the data-quality section', () => pushedAfter(mark2).some((m) => m.type === 'section' && m.key === 'dataQuality'))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    seeAgain()
    intervals.restore()
  }
})

// 2.1.1 audit A6-4 (pinned and changed: every 10 s with the poll on — ticks 1 and 3 —, every 5 s with it off — every tick):
// at most every 30 s either way, so of seven ticks five seconds apart the first and the seventh save.
test('while a session writes the state is saved at most every 30 s, the agent poll on or off, and the exit save writes what is left (1.6 L5, 2.1.1 audit A6-4)', async () => {
  const promises = (require('fs') as typeof fs).promises as unknown as {
    writeFile: (...args: unknown[]) => Promise<void>
    rename: (...args: unknown[]) => Promise<void>
  }
  const nodeFs = require('fs') as { writeFileSync: (...args: unknown[]) => void }
  const realWrite = promises.writeFile
  const realRename = promises.rename
  const realWriteSync = nodeFs.writeFileSync
  const renamed: string[] = []
  const realNow = Date.now
  let offset = 0
  const writes: string[] = []
  const ROLLUP_MS = 6 * 60 * 60_000
  const run = async (fx: Fixture, pollOn: boolean): Promise<{ timed: number[]; exit: number }> => {
    // 2.1.1 audit A3-5 (pinned and changed): the temp files carry the process id.
    const tmp = `${fx.stateFile}.tmp-${process.pid}`
    const exitTmp = `${fx.stateFile}.exit.tmp-${process.pid}`
    writes.length = 0
    renamed.length = 0
    // A save has ended once its temp file was renamed into place: the write is under way before
    // the temp file exists, so its absence says nothing.
    const saved = (): number => writes.filter((f) => f === tmp).length
    const ended = (): boolean => renamed.filter((f) => f === tmp).length === saved()
    const intervals = holdIntervals()
    try {
      await activateHost(fx, REPO)
      await waitFor('the cold start\'s save', () => saved() > 0 && ended())
      if (pollOn) await waitFor('the poll to start', () => state.logText().includes('Agent poll: on'))
      else {
        await sleep(300)
        assert.doesNotMatch(state.logText(), /Agent poll: on/)
      }
      const timed: number[] = []
      const rollups = (): number => state.logText().split('Roll-up:').length
      for (let tick = 1; tick <= 7; tick++) {
        offset += 5000
        // The roll-up leaves the state to be saved, as an ingest would. The ingest a leader's start
        // schedules (400 ms after it) may still be reading when the ticks begin, after a fast cold
        // scan, and the roll-up never runs while data moves: a roll-up that met it is fired again
        // until it runs. Until P14a a skipped one left the state clean and the tick without a save
        // (2 in 25 runs of this file).
        const rolled = rollups()
        assert.ok(intervals.fire(ROLLUP_MS) > 0)
        if (rollups() === rolled) {
          await waitFor('a roll-up past the ingest it met', () => { intervals.fire(ROLLUP_MS); return rollups() > rolled })
        }
        const before = saved()
        assert.ok(intervals.fire(5000) > 0, 'no save interval is armed')
        await waitFor('the save to end', ended)
        if (saved() > before) timed.push(tick)
      }
      // One more change nothing saves before the window goes: the exit save writes it.
      intervals.fire(ROLLUP_MS)
      assert.deepEqual(disposeAll(LIVE.pop()!), [])
      return { timed, exit: writes.filter((f) => f === exitTmp).length }
    } finally {
      intervals.restore()
    }
  }
  promises.writeFile = (...args: unknown[]): Promise<void> => {
    writes.push(String(args[0]))
    return realWrite.apply(promises, args)
  }
  promises.rename = (...args: unknown[]): Promise<void> =>
    realRename.apply(promises, args).then(() => { renamed.push(String(args[0])) })
  nodeFs.writeFileSync = (...args: unknown[]): void => {
    writes.push(String(args[0]))
    realWriteSync.apply(nodeFs, args)
  }
  Date.now = () => realNow() + offset
  try {
    // An agent at work in an active session: the poll is on, and the first and the seventh tick save.
    const busy = makeFixture()
    writeAgentWorld(busy)
    const on = await run(busy, true)
    assert.deepEqual(on.timed, [1, 7], `timed saves at ticks ${on.timed.join(', ')}`)
    assert.equal(on.exit, 1, 'no exit save')
    assert.ok(readState(busy)?.agents, 'the exit state is not whole')

    // Every session quiet for eleven minutes and no agent: the poll is off, and the same ticks save.
    const quiet = makeFixture()
    const own = path.join(quiet.claudeRoot, '-tmp-token-pace-synthetic', '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl')
    fs.writeFileSync(own, fs.readFileSync(own, 'utf8').split(new Date(T).toISOString()).join(new Date(T - 11 * MINUTE).toISOString()))
    const off = await run(quiet, false)
    assert.deepEqual(off.timed, [1, 7], `timed saves at ticks ${off.timed.join(', ')}`)
    assert.equal(off.exit, 1, 'no exit save')
  } finally {
    promises.writeFile = realWrite
    promises.rename = realRename
    nodeFs.writeFileSync = realWriteSync
    Date.now = realNow
  }
})

test('while an agent runs, the poll hands the new and changed files of active sessions to the ingest, never an idle one, and stops when nothing runs and no session is active', async () => {
  const { ext, agg } = lazy()
  const fx = makeFixture()
  const w = writeAgentWorld(fx)
  // 1.6 D8: an active session keeps the poll going — it may start the next agent or run at any
  // moment — so the poll stops only once nothing runs and every session is idle. Here every
  // session is idle by its own transcript: the fixture's session, this one's lines and its sync
  // agent's are dated eleven minutes back, and only the workflow's agent writes now. Its session
  // is active through it while it runs (the roll-up), and idle again once it is done.
  const quiet = T - 11 * MINUTE
  const retime = (file: string): void => {
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split(new Date(T).toISOString()).join(new Date(quiet).toISOString()))
  }
  for (const file of [path.join(w.project, '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl'), w.activeMain, w.sync]) retime(file)
  // A state that has been replayed already: the cold start reads every line itself, and
  // nothing waits for a replay.
  const replayed = new agg.Aggregator()
  replayed.agentsRevision = agg.AGENT_TABLES_REVISION
  fs.mkdirSync(fx.storage, { recursive: true })
  fs.writeFileSync(fx.stateFile, JSON.stringify(replayed.toSnapshot()))
  const base = EXPECTED_BILLABLE + w.billable
  const intervals = holdIntervals()
  const seeAgain = blindRecursiveWatchers()
  try {
    await activateHost(fx, REPO)
    await waitFor('the cold scan', () => state.textOf(TOKENS_ITEM) === `Σ ${base} · 7d`)
    await waitFor('the poll to start', () => state.logText().includes('Agent poll: on'))
    assert.match(state.logText(), /No watcher on .*falling back to the periodic sweep/)

    // The running agent writes on and its run records the result; a second run starts in a
    // directory made after the cold start and finishes too. The idle session gets a line and
    // an agent of its own.
    const now = Date.now()
    const run2 = path.join(w.project, ACTIVE, 'subagents', 'workflows', RUN2)
    const second = path.join(run2, 'agent-a2a2a2.jsonl')
    appendLine(w.running, claudeLine({ id: 'msg_a1_2', ts: now, agentId: 'a1a1a1', usage: { input: 100, output: 5 }, final: true }))
    appendLine(w.journal, journalLine({ type: 'result', agentId: 'a1a1a1' }))
    writeLines(second, [claudeLine({ id: 'msg_a2_1', ts: now, agentId: 'a2a2a2', usage: { input: 200, output: 7 }, final: true })])
    writeLines(path.join(run2, 'journal.jsonl'), [
      journalLine({ type: 'started', agentId: 'a2a2a2' }), journalLine({ type: 'result', agentId: 'a2a2a2' }),
    ])
    appendLine(w.idleAgent, claudeLine({ id: 'msg_b1_2', ts: T - 2 * HOUR, agentId: 'b1b1b1', usage: { input: 1000 } }))
    const idleNew = path.join(w.project, IDLE, 'subagents', 'agent-b2b2b2.jsonl')
    writeLines(idleNew, [claudeLine({ id: 'msg_b2_1', ts: T - 2 * HOUR, agentId: 'b2b2b2', usage: { input: 3000 } })])

    // No watcher sees any of it, and the sweep is held: only a pass of the poll can.
    assert.ok(intervals.fire(ext.AGENT_POLL_MS) > 0, 'no interval of the poll\'s period is armed')
    await waitFor('the polled files to be counted', () => state.textOf(TOKENS_ITEM) === `Σ ${base + 105 + 207} · 7d`)
    // One active session — this one, through its running agent; the fixture's own is quiet — with
    // five files.
    assert.match(state.logText(), /Agent poll: 4 of 5 agent file\(s\) changed in 1 active session\(s\)/)
    // Both runs have their results, the sync agent had one before: nothing runs any more, no
    // session is active, and the poll stopped with the first model that said so.
    await waitFor('the poll to stop', () => state.logText().includes('Agent poll: off'))

    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    assert.equal(intervals.armed(), 0, 'an interval outlived the extension')
    // The state written on the way out: what the poll found was counted, the idle session was
    // never read again.
    const saved = readState(fx)
    const agents = saved?.agents ?? {}
    // 1.6 P2b: the journals' results are their runs' now, not written onto the agents' records.
    const ended = (run: string): Array<[string, string | null]> =>
      (saved?.runs?.[`${ACTIVE}|${run}`]?.agents ?? []).map((a) => [a.agentId, a.outcome])
    assert.deepEqual(ended(RUN2), [['a2a2a2', 'completed']])
    assert.deepEqual(ended(RUN), [['a1a1a1', 'completed']])
    assert.equal(agents[second]?.requests, 1)
    assert.equal(agents[w.idleAgent]?.input, 17)
    assert.equal(agents[idleNew], undefined)
  } finally {
    seeAgain()
    intervals.restore()
  }
})

test('a journal\'s keys, labels, phases and results reach neither the log, the diagnostics, the markdown nor the state (1.6 §0a.1)', async () => {
  // The host's half of the §0a.1 leak test (test/agg.journal.test.ts has the aggregator's): the
  // cold start reads the journal in the worker, the next line of it is read on the main thread —
  // after the rebuild pass has read the keys again — and the rest goes where the host sends it.
  const fx = makeFixture()
  const w = writeAgentWorld(fx)
  const secret = 'JOURNAL-HOST-CONTENT-3b9e'
  // The fixture's run started a1a1a1 under the key of step "a1a1a1"; the same step again replaces it.
  appendLine(w.journal, journalLine({ type: 'started', agentId: 'a1a1a2', step: 'a1a1a1', label: `${secret}-label`, phase: `${secret}-phase` }))
  const { agg, ext } = lazy()
  const replayed = new agg.Aggregator()
  replayed.agentsRevision = agg.AGENT_TABLES_REVISION
  fs.mkdirSync(fx.storage, { recursive: true })
  fs.writeFileSync(fx.stateFile, JSON.stringify(replayed.toSnapshot()))
  const intervals = holdIntervals()
  const seeAgain = blindRecursiveWatchers()
  try {
    await activateHost(fx, REPO)
    await waitOwnColdStart(state)
    await waitFor('the poll to start', () => state.logText().includes('Agent poll: on'))
    // A result and a third start of the step, read by a pass of the poll on the main thread.
    appendLine(w.journal, journalLine({ type: 'result', agentId: 'a1a1a2', step: 'a1a1a1', result: { summary: `${secret}-result` } }))
    appendLine(w.journal, journalLine({ type: 'started', agentId: 'a1a1a3', step: 'a1a1a1', label: `${secret}-label` }))
    const ingests = state.logText().split('Ingest:').length
    assert.ok(intervals.fire(ext.AGENT_POLL_MS) > 0, 'no interval of the poll\'s period is armed')
    await waitFor('the journal to be read on', () => state.logText().split('Ingest:').length > ingests)
    await state.execute('tokenPace.showUsageMarkdown')
    const markdown = lastMarkdown()
    await state.execute('tokenPace.copyDiagnostics')
    const report = state.clipboard[state.clipboard.length - 1]
    assert.ok(report && report.length > 0, 'no diagnostics were copied')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    const saved = fs.readFileSync(fx.stateFile, 'utf8')
    // It went through: the rebuilt keys told the third start from a new step.
    const run = (JSON.parse(saved) as Snapshot).runs?.[`${ACTIVE}|${RUN}`]
    assert.deepEqual(run?.agents.map((a) => [a.agentId, a.step, a.attempt, a.outcome, a.supersededBy]), [
      ['a1a1a1', 1, 1, 'stopped', 'a1a1a2'], ['a1a1a2', 1, 2, 'completed', 'a1a1a3'], ['a1a1a3', 1, 3, null, null],
    ])
    const key = journalKey('a1a1a1')
    assert.ok(fs.readFileSync(w.journal, 'utf8').includes(key), 'the fixture lost its key')
    const hex = key.slice(3)
    const runs = Array.from({ length: hex.length - 15 }, (_, i) => hex.slice(i, i + 16))
    for (const [what, text] of [['log', state.logText()], ['diagnostics', report], ['markdown', markdown], ['state', saved]]) {
      assert.equal(text.includes(key), false, `the ${what} holds the journal key`)
      assert.equal(runs.find((r) => text.includes(r)), undefined, `the ${what} holds 16 hex digits of the journal key`)
      assert.equal(text.includes(secret), false, `the ${what} holds a journal line's label, phase or result`)
      assert.equal(text.includes('synthetic journal'), false, `the ${what} holds the fixture's journal content`)
    }
  } finally {
    seeAgain()
    intervals.restore()
  }
})

test('a Workflow call\'s script and its result\'s summary, paths and names reach neither the log, the diagnostics, the markdown nor the state (1.6 §0a.3)', async () => {
  // The host's half of the §0a.3 leak test (test/agg.runs.test.ts has the aggregator's): the cold
  // start reads the run's launch, the result that names the run and the notification that ends
  // it, the replay the revision asks for reads them again, and the rest goes where the host sends it.
  const fx = makeFixture()
  const w = writeAgentWorld(fx)
  const secret = 'WORKFLOW-HOST-CONTENT-8c2d'
  appendLine(w.activeMain, workflowToolUseLine({ id: 'msg_act_wf', ts: T, toolUseId: 'toolu_wfhost01', script: `${secret}-script` }))
  appendLine(w.activeMain, workflowResultLine({ ts: T, toolUseId: 'toolu_wfhost01', runId: RUN, summary: `${secret}-summary` }))
  appendLine(w.activeMain, queueOperationLine({ ts: T, toolUseId: 'toolu_wfhost01', status: 'completed', summary: `${secret}-note` }))
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  const { agg } = lazy()
  await waitFor('the replayed tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  await state.execute('tokenPace.showUsageMarkdown')
  const markdown = lastMarkdown()
  await state.execute('tokenPace.copyDiagnostics')
  const report = state.clipboard[state.clipboard.length - 1]
  assert.ok(report && report.length > 0, 'no diagnostics were copied')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const saved = fs.readFileSync(fx.stateFile, 'utf8')
  // It went through: the launch is kept with the run it named and the end the parent recorded,
  // and the run reads done by it.
  const launches = Object.values((JSON.parse(saved) as Snapshot).runLaunches ?? {})
  assert.deepEqual(launches.map((l) => [l.toolUseId, l.runId, l.outcome, l.outcomeStatus]), [['toolu_wfhost01', RUN, 'completed', 'completed']])
  // 1.6 N6: named by its start, then its id.
  assert.match(markdown, /\[Done\] Workflow run [^·]+ · c0ffee00/)
  for (const [what, text] of [['log', state.logText()], ['diagnostics', report], ['markdown', markdown], ['state', saved]]) {
    assert.equal(text.includes(secret), false, `the ${what} holds the call's script, the result's summary or the notification's`)
    for (const fixture of ['synthetic workflow', 'synthetic-workflow-name', '/tmp/synthetic/', 'local_workflow']) {
      assert.equal(text.includes(fixture), false, `the ${what} holds the fixture's ${fixture}`)
    }
  }
})

test('a run record\'s script, logs, prompts and results reach neither the log, the diagnostics, the markdown nor the state — only its seven figures do (1.6 §0a.12)', async () => {
  // The host's half of the §0a.12 leak test (test/runRecord.test.ts has the reader's): the cold
  // start in the worker reads the run's record beside the session's subagents directory for its
  // seven fields — the run's record says it is still running, so the one-minute sweep would ask
  // again —, and the rest goes where the host sends it.
  const fx = makeFixture()
  const w = writeAgentWorld(fx)
  const secret = 'RUNRECORD-HOST-CONTENT-2b6f'
  const record = path.join(w.project, ACTIVE, 'workflows', `${RUN}.json`)
  fs.mkdirSync(path.dirname(record), { recursive: true })
  fs.writeFileSync(record, runRecordJson({
    runId: RUN, secret, pad: 200_000, status: 'running', extra: { accountUuid: `${secret}-account`, prompt: `${secret} prompt` },
  }))
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  const { agg } = lazy()
  await waitFor('the tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  await state.execute('tokenPace.showUsageMarkdown')
  const markdown = lastMarkdown()
  await state.execute('tokenPace.copyDiagnostics')
  const report = state.clipboard[state.clipboard.length - 1]
  assert.ok(report && report.length > 0, 'no diagnostics were copied')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const saved = fs.readFileSync(fx.stateFile, 'utf8')
  // It went through: the run keeps the record's seven fields, and the file's size and time.
  const run = (JSON.parse(saved) as Snapshot).runs?.[`${ACTIVE}|${RUN}`]
  assert.deepEqual(run?.record, {
    status: 'running', startTime: Date.UTC(2026, 8, 3, 11, 0, 0), durationMs: 1_265_000, agentCount: 3, totalTokens: 48_210,
    totalToolCalls: 17, defaultModel: 'claude-fable-5-1[1m]',
  })
  assert.equal(run?.recordStat?.size, fs.statSync(record).size)
  for (const [what, text] of [['log', state.logText()], ['diagnostics', report], ['markdown', markdown], ['state', saved]]) {
    assert.equal(text.includes(secret), false, `the ${what} holds the record's script, logs, prompt, result or account`)
    for (const fixture of ['synthetic run record', '/tmp/synthetic/']) {
      assert.equal(text.includes(fixture), false, `the ${what} holds the fixture's ${fixture}`)
    }
  }
  assert.equal(/"(script|scriptPath|logs|phases|workflowProgress|args|accountUuid|prompt|taskId|workflowName)"/.test(saved), false,
    'the state holds a key of the record\'s content')
})

test('a rejected request\'s text, its details and its quota block reach neither the log, the diagnostics, the markdown nor the state (1.6 §0a.2)', async () => {
  // The host's half of the §0a.2 leak test (test/agg.agents.test.ts has the aggregator's): the
  // cold start reads the error lines of an agent's transcript and of a main one, the replay the
  // revision asks for reads them again, and the rest goes where the host sends it.
  const fx = makeFixture()
  const w = writeAgentWorld(fx)
  const secret = 'API-ERROR-HOST-CONTENT-3a7f'
  appendLine(w.running, apiErrorLine({
    id: 'msg_a1_err', ts: T, agentId: 'a1a1a1', text: `${secret}-text`, errorDetails: `${secret}-details`,
    apiError: `${secret}-api`, upgradePaths: [`${secret}-upgrade`],
  }))
  appendLine(w.activeMain, apiErrorLine({ id: 'msg_act_err', ts: T, text: `${secret}-main`, errorDetails: `${secret}-main-details` }))
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  const { agg } = lazy()
  await waitFor('the replayed tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  await state.execute('tokenPace.showUsageMarkdown')
  const markdown = lastMarkdown()
  await state.execute('tokenPace.copyDiagnostics')
  const report = state.clipboard[state.clipboard.length - 1]
  assert.ok(report && report.length > 0, 'no diagnostics were copied')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const saved = fs.readFileSync(fx.stateFile, 'utf8')
  // It went through: the agent's record keeps its rejection — three values and a time — and
  // the main session's error line was read for nothing.
  const agents = (JSON.parse(saved) as Snapshot).agents ?? {}
  assert.deepEqual(agents[w.running]?.rejected, { at: T, status: 429, error: 'rate_limit', limit: 'five_hour' })
  for (const [what, text] of [['log', state.logText()], ['diagnostics', report], ['markdown', markdown], ['state', saved]]) {
    assert.equal(text.includes(secret), false, `the ${what} holds an error line's text, details, API error or upgrade offer`)
    for (const fixture of ['synthetic overage reason', 'synthetic-overage-status', 'synthetic-slug']) {
      assert.equal(text.includes(fixture), false, `the ${what} holds the fixture's ${fixture}`)
    }
  }
})

test('a tool call\'s input reaches neither the log, the diagnostics, the markdown nor the state — only its name does (1.6 §0a.5)', async () => {
  // The host's half of the §0a.5 leak test (test/agg.agents.test.ts has the aggregator's): the
  // cold start reads an agent's last tool call, the replay the revision asks for reads it again,
  // and the rest goes where the host sends it.
  const fx = makeFixture()
  const w = writeAgentWorld(fx)
  const secret = 'TOOL-INPUT-HOST-CONTENT-9b4d'
  appendLine(w.running, claudeLine({
    id: 'msg_a1_tool', ts: T, agentId: 'a1a1a1', usage: { input: 4, output: 2 }, final: true, stopReason: 'tool_use',
    content: [{ type: 'tool_use', id: 'toolu_host_leak', name: 'Bash', input: { command: `${secret}-command`, description: `${secret}-description` } }],
  }))
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  const { agg } = lazy()
  await waitFor('the replayed tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  await state.execute('tokenPace.showUsageMarkdown')
  const markdown = lastMarkdown()
  await state.execute('tokenPace.copyDiagnostics')
  const report = state.clipboard[state.clipboard.length - 1]
  assert.ok(report && report.length > 0, 'no diagnostics were copied')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const saved = fs.readFileSync(fx.stateFile, 'utf8')
  // It went through: the agent's record keeps the call's name and its line's time.
  const agents = (JSON.parse(saved) as Snapshot).agents ?? {}
  assert.deepEqual([agents[w.running]?.lastTool, agents[w.running]?.lastToolTs], ['Bash', T])
  for (const [what, text] of [['log', state.logText()], ['diagnostics', report], ['markdown', markdown], ['state', saved]]) {
    assert.equal(text.includes(secret), false, `the ${what} holds a tool call's input`)
  }
})

test('Copy Diagnostics carries the quota manager\'s last failed attempt per source — its kind and its time (1.7 P4b)', async () => {
  // The manager's own record, stood in for: a real failed fetch would need the network. What it hands
  // over has no words to leak (quotaManager.test.ts: `lastFailures` holds the kind and the time only).
  const { QuotaManager } = require('../src/quotaManager') as typeof import('../src/quotaManager')
  const proto = QuotaManager.prototype as unknown as { lastFailures: () => unknown }
  const real = proto.lastFailures
  const at = Date.UTC(2026, 8, 24, 11, 40, 0)
  let asked = 0
  proto.lastFailures = function (): unknown {
    asked++
    return { claude: { kind: 'retry', at }, codex: null }
  }
  try {
    await activateHost(makeFixture(), REPO)
    await waitOwnColdStart(state)
    await state.execute('tokenPace.copyDiagnostics')
    const report = state.clipboard[state.clipboard.length - 1]
    assert.ok(asked >= 1, 'the report did not ask the manager')
    // 1.7 P7b (pinned and changed: the line said `backoff until`): the next attempt we want.
    assert.match(report, /^claude — next attempt \S+ · last failed attempt 2026-09-24T11:40:00\.000Z \[retry\]$/m)
    assert.match(report, /^codex — next attempt \S+ · last failed attempt none$/m)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    proto.lastFailures = real
  }
})

test('a session that has just called the Workflow tool, with no agent file yet, starts the poll', async () => {
  // 1.6 D8. A workflow run's first agent writes into a directory made after the watcher started
  // — the one a recursive watcher on Linux can miss — and a `Workflow` call is no agent launch,
  // so no pending node waits for it. Until 1.5.1 nothing started the poll then, and the run's
  // first minute went unseen. The fixture's own session is quiet here; the one active session
  // is the one with the fresh call.
  const fx = makeFixture()
  const project = path.join(fx.claudeRoot, '-tmp-token-pace-synthetic')
  const own = path.join(project, '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl')
  fs.writeFileSync(own, fs.readFileSync(own, 'utf8').split(new Date(T).toISOString()).join(new Date(T - 11 * MINUTE).toISOString()))
  writeLines(path.join(project, `${ACTIVE}.jsonl`), [
    claudeLine({ id: 'msg_wf_1', ts: T, usage: { input: 7, output: 1 }, tools: [{ name: 'Workflow', id: 'toolu_wf_0001' }] }),
  ])
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  await waitFor('the poll to start', () => state.logText().includes('Agent poll: on'))
  // On for the session, not for an agent: nothing runs yet.
  assert.match(state.logText(), /Agent poll: on, every 5 s — 0 running agent\(s\)/)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the id a stored selection names is read off its key: agent, session, run, launch — and none for a collector or a key out of shape', () => {
  // 1.6 §7c (P3a #2): the forms agentTreeBuild.ts makes its keys in, every id through the id
  // alphabet again.
  const { ext } = lazy()
  const cases: Array<[unknown, string | null]> = [
    ['a:c3c3c3', 'c3c3c3'], [`s:${ACTIVE}`, ACTIVE], [`w:${ACTIVE}|${RUN}`, RUN], ['l:toolu_sync01', 'toolu_sync01'],
    // A run's collector has no id of its own, nor has an unknown prefix.
    [`n:${ACTIVE}|${RUN}`, null], ['x:c3c3c3', null], ['c3c3c3', null],
    // A run key needs both halves, each an id.
    [`w:${ACTIVE}`, null], [`w:|${RUN}`, null], [`w:${ACTIVE}|`, null], [`w:${ACTIVE}|wf 1`, null],
    // A key cut to its cap, one with a character outside the alphabet, one over the id's length.
    ['a:…c3c3c3', null], ['a:c3 c3', null], ['s:../x', null], [`a:${'a'.repeat(65)}`, null], [`a:${'a'.repeat(64)}`, 'a'.repeat(64)],
    ['a:', null], ['', null], [null, null], [undefined, null], [42, null],
  ]
  for (const [key, want] of cases) assert.equal(ext.idOfAgentKey(key), want, JSON.stringify(key))
})

// 1.6 P14a (§7c, P3a #2) changed what this test pinned: the id is read off the stored selection,
// not off the details of the last view model, so a selection inside a closed branch — which the
// page carries no details for since D3 — copies its id too; the "select first" line is said only
// when nothing is selected. The first two steps are the ones of P1, unchanged.
test('Copy Agent ID copies the id of the selected node — its details open or inside a closed branch — and nothing without one', async () => {
  // 1.6 D11: the details' Copy ID button and the palette command are one command, and what it
  // copies is the whole id the ID row shows — here the sync agent's — never a label or a figure.
  const fx = makeFixture()
  writeAgentWorld(fx)
  const host = await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  // The tables are whole once the cold start has saved them, marked of this build's revision
  // (1.6 L5: a first start reads every line itself and replays nothing). Read off this fixture's
  // saved state — a log line may be an earlier test's, still running when that test disposed its
  // activation.
  const { agg } = lazy()
  await waitFor('the whole tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  const page = openDashboard()
  await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
  const before = state.clipboard.length
  await state.execute('tokenPace.copyAgentId')
  assert.equal(state.clipboard.length, before, 'something was copied with nothing selected')
  assert.equal(state.messages[state.messages.length - 1]?.text, 'Select a node in the Agents section first.')

  // 1.6 D3: the sync agent has finished, so only its tree row can open its details — inside its
  // session, which the reader opens first.
  page.post({ type: 'agentToggle', key: `s:${ACTIVE}` })
  page.post({ type: 'agentSelect', key: 'a:c3c3c3' })
  assert.equal(host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.agentSelected, 'a:c3c3c3')
  // The button's message, through the page's own allow-list, runs the command.
  page.post({ type: 'command', id: 'tokenPace.copyAgentId' })
  await waitFor('the id on the clipboard', () => state.clipboard.length > before)
  assert.deepEqual(state.clipboard.slice(before), ['c3c3c3'])
  assert.equal(state.messages[state.messages.length - 1]?.text, 'Token Pace: ID copied to the clipboard.')

  // The session closed again: the agent's row is inside a closed branch, and the page carries no
  // details for it — the palette command still copies the id the selection names.
  const agentPushes = (): Array<{ payload: { agents: AgentTreeVm } }> => page.sent.filter((m) => {
    const x = m as { type?: unknown; key?: unknown }
    return x.type === 'section' && x.key === 'agents'
  }) as Array<{ payload: { agents: AgentTreeVm } }>
  const pushed = agentPushes().length
  page.post({ type: 'agentToggle', key: `s:${ACTIVE}` })
  await waitFor('the closed session on the page', () => agentPushes().length > pushed)
  const closed = agentPushes()[agentPushes().length - 1].payload.agents
  assert.equal(closed.selected, null, 'the page still carries the details of a node inside a closed branch')
  assert.equal(host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.agentSelected, 'a:c3c3c3')
  const copies = (key: string): Promise<string[]> => {
    page.post({ type: 'agentSelect', key })
    const from = state.clipboard.length
    return Promise.resolve(state.execute('tokenPace.copyAgentId')).then(() => state.clipboard.slice(from))
  }
  assert.deepEqual(await copies('a:c3c3c3'), ['c3c3c3'])
  assert.equal(state.messages[state.messages.length - 1]?.text, 'Token Pace: ID copied to the clipboard.')
  // A session, a run and a launch: each key names its id, row or no row.
  assert.deepEqual(await copies(`s:${ACTIVE}`), [ACTIVE])
  assert.deepEqual(await copies(`w:${ACTIVE}|${RUN}`), [RUN])
  assert.deepEqual(await copies('l:toolu_sync01'), ['toolu_sync01'])
  // A run's collector has no ID row: nothing is copied, and nothing claims that nothing is selected.
  const said = state.messages.length
  assert.deepEqual(await copies(`n:${ACTIVE}|${RUN}`), [])
  assert.equal(state.messages.length, said, 'a selection without an id of its own said something')
  // Nothing selected — the page clears a selection with a null key — is what the line is for.
  page.post({ type: 'agentSelect', key: null })
  assert.equal(host.ctx.globalState.get<Record<string, unknown>>('tokenPace.ui')?.agentSelected, null)
  const from = state.clipboard.length
  await state.execute('tokenPace.copyAgentId')
  assert.equal(state.clipboard.length, from, 'something was copied with nothing selected')
  assert.equal(state.messages[state.messages.length - 1]?.text, 'Select a node in the Agents section first.')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

/** Every file below a directory with its size and time — what "nothing was written there" is checked against. */
function treeState(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string): void => {
    let names: string[]
    try { names = fs.readdirSync(d) } catch { return }
    for (const name of names.sort()) {
      const full = path.join(d, name)
      const st = fs.lstatSync(full)
      out.push(`${path.relative(dir, full)} ${st.size} ${st.mtimeMs}`)
      if (st.isDirectory()) walk(full)
    }
  }
  walk(dir)
  return out
}

test('the agent hook: its mirror in storage marks the running agent until a stop clears it, and its setup writes into storage alone (1.6 O4)', async () => {
  const fx = makeFixture()
  writeAgentWorld(fx)
  // A copy of the script an older build set up: activation replaces it with the shipped one.
  fs.mkdirSync(fx.storage, { recursive: true })
  const older = path.join(fx.storage, 'agent-hook.js')
  fs.writeFileSync(older, '// an older build of the hook script\n')
  const past = new Date(Date.now() - 3_600_000)
  fs.utimesSync(older, past, past)
  const host = await activateHost(fx, REPO)
  assert.equal(fs.readFileSync(older, 'utf8'), fs.readFileSync(path.join(REPO, 'dist', 'agent-hook.js'), 'utf8'),
    'activation left an older copy of the hook script in place')
  assert.match(state.logText(), /Agent hook: the script in the extension storage was updated\./)
  await waitOwnColdStart(state)
  const { agg } = lazy()
  await waitFor('the whole tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  const page = openDashboard()
  await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
  // The running workflow agent as the page last received it: in the running list and in the tree.
  const latestTree = (): AgentTreeVm | null => {
    for (let i = page.sent.length - 1; i >= 0; i--) {
      const m = page.sent[i] as { type?: unknown; key?: unknown; payload?: { agents?: AgentTreeVm } }
      if ((m.type === 'data' || (m.type === 'section' && m.key === 'agents')) && m.payload?.agents) return m.payload.agents
    }
    return null
  }
  const runningItem = (): { hookWait?: string | null; silence?: boolean } | undefined =>
    latestTree()?.runningNow.find((r) => r.key === 'a:a1a1a1')
  assert.ok(runningItem(), 'the running agent is not in the running list')
  assert.equal(runningItem()?.hookWait, null)

  // Claude Code's hook — the script's own lines, through the script itself — reports a permission
  // request inside the agent: the page marks it, as the watcher on the storage reads the file.
  const script = require('../src/agentHookScript') as typeof import('../src/agentHookScript')
  const mirror = path.join(fx.storage, script.HOOK_MIRROR_NAME)
  const call = (event: string): Buffer => Buffer.from(JSON.stringify({
    hook_event_name: event, session_id: ACTIVE, agent_id: 'a1a1a1', cwd: '/synthetic/cwd', tool_input: { command: 'synthetic' },
  }))
  assert.equal(script.hookMain(['node', 'agent-hook.js', mirror], call('PermissionRequest'), Date.now()), 0)
  await waitFor('the marker on the page', () => runningItem()?.hookWait === 'waiting for approval')
  assert.equal(runningItem()?.silence, false)
  const pushed = JSON.stringify(latestTree())
  assert.equal(/synthetic/.test(pushed), false, 'the hook call\'s input reached the page')
  // Its stop — the latest call — clears it.
  assert.equal(script.hookMain(['node', 'agent-hook.js', mirror], call('SubagentStop'), Date.now() + 1), 0)
  await waitFor('the marker gone', () => runningItem()?.hookWait === null)
  // Nothing of the mirror is stored with the state.
  const saved = JSON.stringify(readState(fx))
  assert.equal(saved.includes('PermissionRequest') || saved.includes('agent-hook') || saved.includes('hookWait'), false)

  // The setup: the script's copy in storage, the document with this machine's paths — and every
  // write of those moments inside the storage directory; nothing in the Claude configuration.
  const nodeFs = require('node:fs') as Record<string, unknown> & { promises: Record<string, unknown> }
  const writes: string[] = []
  const saved2: Array<[Record<string, unknown>, string, unknown]> = []
  const wrap = (obj: Record<string, unknown>, name: string, paths: (args: unknown[]) => unknown[], writes0 = true): void => {
    const real = obj[name] as (...a: unknown[]) => unknown
    saved2.push([obj, name, real])
    obj[name] = (...args: unknown[]): unknown => {
      if (writes0) for (const p of paths(args)) writes.push(String(p))
      return real.apply(obj, args)
    }
  }
  const first = (a: unknown[]): unknown[] => [a[0]]
  const both = (a: unknown[]): unknown[] => [a[0], a[1]]
  const second = (a: unknown[]): unknown[] => [a[1]]
  wrap(nodeFs, 'writeFileSync', first)
  wrap(nodeFs, 'appendFileSync', first)
  wrap(nodeFs, 'copyFileSync', second)
  wrap(nodeFs, 'renameSync', both)
  wrap(nodeFs, 'mkdirSync', first)
  wrap(nodeFs, 'rmSync', first)
  wrap(nodeFs, 'unlinkSync', first)
  wrap(nodeFs, 'symlinkSync', second)
  wrap(nodeFs.promises, 'writeFile', first)
  wrap(nodeFs.promises, 'rename', both)
  const openSync = nodeFs.openSync as (f: unknown, flags?: unknown, mode?: unknown) => unknown
  saved2.push([nodeFs, 'openSync', openSync])
  nodeFs.openSync = (f: unknown, flags?: unknown, mode?: unknown): unknown => {
    const w = typeof flags === 'string' ? /[wa+]/.test(flags) : typeof flags === 'number' && (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) !== 0
    if (w) writes.push(String(f))
    return openSync.call(nodeFs, f, flags, mode)
  }
  const claudeBefore = treeState(fx.claudeDir)
  const homeBefore = treeState(fx.home)
  try {
    await state.execute('tokenPace.showAgentHookSetup')
  } finally {
    for (const [obj, name, real] of saved2.reverse()) obj[name] = real
  }
  const copy = path.join(fx.storage, script.HOOK_SCRIPT_NAME)
  assert.equal(fs.readFileSync(copy, 'utf8'), fs.readFileSync(path.join(REPO, 'dist', script.HOOK_SCRIPT_NAME), 'utf8'))
  assert.ok(writes.some((w) => w === copy), `the copy was not written: ${writes.join(', ')}`)
  for (const w of writes) assert.ok(w.startsWith(fx.storage + path.sep), `a write outside globalStorage: ${w}`)
  assert.deepEqual(treeState(fx.claudeDir), claudeBefore, 'the setup changed the Claude configuration')
  assert.deepEqual(treeState(fx.home), homeBefore, 'the setup changed the home directory')
  assert.equal(fs.existsSync(path.join(fx.claudeDir, 'settings.json')), false)
  const opened = state.documents[state.documents.length - 1]
  assert.equal(opened?.uri, 'tokenpace-hook:/agent-hook-setup.md')
  const block = /```json\n([\s\S]*?)\n```/.exec(opened?.text ?? '')
  assert.ok(block, opened?.text)
  const snippet = JSON.parse(block[1]) as { hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>> }
  assert.deepEqual(Object.keys(snippet.hooks), ['SubagentStart', 'SubagentStop', 'Notification', 'PermissionRequest'])
  const command = snippet.hooks.PermissionRequest[0].hooks[0].command
  const quoted = (p: string): string => (process.platform === 'win32' ? `"${p.replace(/\\/g, '/')}"` : `"${p}"`)
  assert.equal(command, `node ${quoted(copy)} ${quoted(mirror)}`)
  assert.ok(opened?.text.includes('Token Pace writes nothing into `~/.claude`'))
  // A missing bundle: said so, and no document points at a script that is not there.
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  void host
  const bare = tmpDir('tp-nohook')
  const other = makeFixture()
  await activateHost(other, bare)
  // No copy in storage: activation makes none — only the setup command does.
  assert.equal(fs.existsSync(path.join(other.storage, 'agent-hook.js')), false)
  const docs = state.documents.length
  await state.execute('tokenPace.showAgentHookSetup')
  assert.equal(state.documents.length, docs, 'a setup document was opened without the script')
  assert.equal(fs.existsSync(path.join(other.storage, script.HOOK_SCRIPT_NAME)), false)
  assert.ok(state.messages.some((m) => m.text === "Token Pace: the agent hook script could not be copied into the extension's storage (ENOENT)."),
    JSON.stringify(state.messages.map((m) => m.text)))
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('clear stored data lists the agent hook\'s mirror with its note; deleting it takes the marker off and leaves the script (1.6 P16)', async () => {
  const fx = makeFixture()
  writeAgentWorld(fx)
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  const page = openDashboard()
  const latestTree = (): AgentTreeVm | null => {
    for (let i = page.sent.length - 1; i >= 0; i--) {
      const m = page.sent[i] as { type?: unknown; key?: unknown; payload?: { agents?: AgentTreeVm } }
      if ((m.type === 'data' || (m.type === 'section' && m.key === 'agents')) && m.payload?.agents) return m.payload.agents
    }
    return null
  }
  const marker = (): string | null | undefined => latestTree()?.runningNow.find((r) => r.key === 'a:a1a1a1')?.hookWait
  await waitFor('the running agent on the page', () => marker() === null)
  // The hook set up — its script copied by the command — and a permission request in its mirror.
  await state.execute('tokenPace.showAgentHookSetup')
  const script = require('../src/agentHookScript') as typeof import('../src/agentHookScript')
  const copy = path.join(fx.storage, script.HOOK_SCRIPT_NAME)
  const mirror = path.join(fx.storage, script.HOOK_MIRROR_NAME)
  assert.equal(fs.existsSync(copy), true, 'the setup made no copy of the script')
  const call = Buffer.from(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: ACTIVE, agent_id: 'a1a1a1' }))
  assert.equal(script.hookMain(['node', 'agent-hook.js', mirror], call, Date.now()), 0)
  await waitFor('the marker on the page', () => marker() === 'waiting for approval')
  // The view model carries it too — the Quick Pick's running item says it, beside where it sits.
  const pickSays = async (): Promise<boolean> => {
    const n = state.quickPickControls.length
    await state.execute('tokenPace.showUsageQuickPick')
    assert.equal(state.quickPickControls.length, n + 1, 'no QuickPick was created')
    const pick = state.quickPickControls[n]
    return pick.items.some((i) => String(i.detail ?? '').includes('waiting for approval'))
  }
  assert.equal(await pickSays(), true, 'the Quick Pick does not carry the marker')

  // --- the list: the mirror by its file name and size, the note under it, no item for the script ---
  await state.execute('tokenPace.clearStoredData')
  const offered = state.quickPicks[state.quickPicks.length - 1]
  assert.ok(offered, 'no pick list was shown')
  const item = offered.items.find((i) => i.key === 'hookMirror')
  assert.ok(item, `the hook mirror is missing: ${offered.items.map((i) => i.label).join(' | ')}`)
  assert.equal(item.label, 'Agent hook mirror (agent-hook.jsonl)')
  assert.equal(item.description, `${fs.statSync(mirror).size} B`)
  assert.equal(item.detail, hookMirrorNote())
  assert.match(String(item.detail), /agent-hook\.js, stays while the hook is installed and goes with the extension's storage when Token Pace is uninstalled/)
  assert.equal(offered.items.filter((i) => /agent-hook\.js(?!onl)/.test(String(i.label))).length, 0, 'the script was offered for deletion')
  const keys = offered.items.map((i) => i.key)
  assert.equal(keys.indexOf('hookMirror'), keys.indexOf('mirror') + 1, 'not right after the status-line mirror')

  // --- picked and confirmed: the mirror goes, and nothing else ---------------------------------
  await waitFor('the snapshot saved', () => fs.existsSync(fx.stateFile))
  const kept = [copy, fx.stateFile]
  state.answers.push([item], 'Delete')
  await state.execute('tokenPace.clearStoredData')
  assert.match(state.messages[state.messages.length - 1].text, /Delete 1 stored item/)
  assert.equal(fs.existsSync(mirror), false, 'the hook mirror survived')
  for (const f of kept) assert.equal(fs.existsSync(f), true, `${path.basename(f)} went with the hook mirror`)
  assert.equal(fs.readFileSync(copy, 'utf8'), fs.readFileSync(path.join(REPO, 'dist', script.HOOK_SCRIPT_NAME), 'utf8'))
  assert.match(state.logText(), /Stored data removed: Agent hook mirror \(agent-hook\.jsonl\)/)
  // The markers were the file's: they go with it — in the view model the command itself built, not
  // only once the watcher on the storage has seen the file go —, and so on the page.
  assert.equal(await pickSays(), false, 'the view model after the delete still carries the marker')
  await waitFor('the marker gone', () => marker() === null)
  // And the script, still in the storage, writes the file again on the hook's next call.
  assert.equal(script.hookMain(['node', 'agent-hook.js', mirror], call, Date.now() + 1), 0)
  await waitFor('the marker back', () => marker() === 'waiting for approval')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the exports say the agents are about to leave before anything is written, then write them beside the chosen file (1.6 O2)', async () => {
  const fx = makeFixture()
  writeAgentWorld(fx)
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  const { agg } = lazy()
  await waitFor('the whole tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  const { AGENTS_CSV_COLUMNS } = require('../src/exporter') as typeof import('../src/exporter')
  const uri = (HOST.api as { Uri: { file(p: string): unknown } }).Uri.file
  // The CSV: the dialog names the tool file and the agents file first; three files follow it.
  const chosen = path.join(fx.data, 'out', 'usage.csv')
  state.answers.push(uri(chosen), undefined)
  await state.execute('tokenPace.exportCsv')
  const title = String(state.saveDialogs[state.saveDialogs.length - 1]?.title ?? '')
  // 1.14 P7 (§3 A6 rule 2, §0a.7): under attribution none the dialog's first sentence names the model names alone.
  assert.ok(title.startsWith('Token Pace export — Includes model names. '), title)
  assert.equal(title.includes('project labels'), false, title)
  assert.ok(title.includes('Tool names go into a second file beside it (.tools.csv).'), title)
  assert.ok(title.includes('Agent ids and types go into a third file beside it (.agents.csv).'), title)
  const agentsFile = path.join(fx.data, 'out', 'usage.agents.csv')
  assert.deepEqual(state.writes.map((w) => w.path), [chosen, path.join(fx.data, 'out', 'usage.tools.csv'), agentsFile])
  assert.equal(state.messages[state.messages.length - 1]?.text,
    `Token Pace: exported to ${chosen}, ${path.join(fx.data, 'out', 'usage.tools.csv')} and ${agentsFile}`)
  const lines = state.writes[2].text.trim().split('\n')
  assert.equal(lines[0], AGENTS_CSV_COLUMNS.join(','))
  // Every agent of the world, by its id — the running one, the sync one and the idle session's —
  // and none of the paths they were read from.
  assert.deepEqual(lines.slice(1).map((l) => l.split(',')[0]).sort(), ['a1a1a1', 'b1b1b1', 'c3c3c3'])
  for (const w of state.writes) {
    assert.equal(w.text.includes(fx.claudeRoot), false, `${w.path} names the transcripts' root`)
    assert.equal(w.text.includes('.jsonl'), false, `${w.path} names a transcript`)
  }
  // The JSON: one file, its dialog naming agents[].
  const json = path.join(fx.data, 'out', 'usage.json')
  state.answers.push(uri(json), undefined)
  await state.execute('tokenPace.exportJson')
  const jsonTitle = String(state.saveDialogs[state.saveDialogs.length - 1]?.title ?? '')
  assert.ok(jsonTitle.includes('Tool names are included as tools[].') && jsonTitle.includes('Agents are included as agents[].'), jsonTitle)
  assert.equal(state.writes.length, 4)
  const written = JSON.parse(state.writes[3].text) as { schema_version: number; agents: Array<{ agentId: string; type: string | null }> }
  // 1.11 P5 (pinned and changed: schema 3 → 4, §3 C4 — the price fields; agents[] is as schema 3 wrote it).
  // 1.14 P7 (pinned and changed: schema 4 → 5, §3 A6 — the project fields; agents[] still as schema 3 wrote it).
  // 2.0 P7 (pinned and changed: schema 5 → 6, §3 B10 rule 1).
  assert.equal(written.schema_version, 6)
  assert.deepEqual(written.agents.map((a) => [a.agentId, a.type]).sort(),
    [['a1a1a1', 'workflow-subagent'], ['b1b1b1', null], ['c3c3c3', 'Explore']])
  assert.equal(state.messages[state.messages.length - 1]?.text, `Token Pace: exported to ${json}`)
  // Said no to: nothing written.
  state.answers.push(undefined)
  await state.execute('tokenPace.exportCsv')
  assert.equal(state.writes.length, 4)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the usage document prints every node of the agent tree, though the dashboard has them all closed', async () => {
  // 1.6 D3: the page carries only what the reader opened; the markdown document is handed the
  // tree with every node open, built for it (`getAgentTextTree`), and the page's stays closed.
  const fx = makeFixture()
  writeAgentWorld(fx)
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  // The tables are whole once the cold start has saved them, marked of this build's revision
  // (1.6 L5) — read off this fixture's saved state, as a log line may be an earlier test's. The
  // page's first payload may be a view model built before that — before the cold start's own
  // frame, even.
  const { agg } = lazy()
  await waitFor('the whole tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  const page = openDashboard()
  const pageTree = (): AgentTreeVm | undefined => {
    const carrying = page.sent.filter((m) => {
      const { type, key } = m as { type?: unknown; key?: unknown }
      return type === 'data' || (type === 'section' && key === 'agents')
    }) as Array<{ payload: { agents: AgentTreeVm } }>
    return carrying[carrying.length - 1]?.payload.agents
  }
  await waitFor('the tree on the page', () => treeKeys(pageTree()?.roots ?? []).includes(`s:${ACTIVE}`))
  assert.ok(pageTree()!.roots.every((r) => r.children.length === 0), 'the closed tree carried children to the page')
  await state.execute('tokenPace.showUsageMarkdown')
  const md = lastMarkdown()
  const at = md.indexOf('### Sessions and agents')
  assert.ok(at >= 0, md)
  const tree = md.slice(at, md.indexOf('\n## ', at) < 0 ? undefined : md.indexOf('\n## ', at))
  // The sessions, the run inside the active one and its agent, the sync agent and the idle one's.
  // 1.6 N6: sessions and runs named by their start, then their id. 1.7 F2 (pinned and changed): the
  // idle session is an earlier one — in the group of earlier sessions, a depth-0 item without a
  // state, the session one level in and its agent two.
  assert.match(tree, /\n- \[[^\]]+\] Session [^·]+ · a0a0a0a0/)
  assert.match(tree, /\n {2}- \[[^\]]+\] Workflow run [^·]+ · c0ffee00/)
  assert.match(tree, /\n {4}- \[[^\]]+\] workflow-subagent · claude-[^ ]+ · a1a1 · /)
  assert.match(tree, /\n {2}- \[[^\]]+\] Explore · claude-[^ ]+ · c3c3 · /)
  assert.match(tree, /\n- Earlier sessions \(1\) \(1 started · ~1 \?\)\n {2}- \[~Idle\] Session [^·]+ · b0b0b0b0 /)
  assert.match(tree, /\n {4}- \[[^\]]+\] Agent · claude-[^ ]+ · b1b1 · /)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the agent tables of an upgraded snapshot are replayed once after the cold start, not on the next start, and not after a re-read', async () => {
  const fx = makeFixture()
  const w = writeAgentWorld(fx)
  const fixtureMain = path.join(w.project, '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl')
  // What a 1.4 build leaves behind: every line counted, every cursor at its file's end, no agent table.
  const v6 = await seedSnapshot(fx, 6)
  const claudeFiles = Object.keys(v6.cursors).filter((f) => f.startsWith(fx.claudeRoot + path.sep)).length
  assert.equal(claudeFiles, 7)

  await activateHost(fx, REPO)
  const { agg } = lazy()
  await waitFor('the replayed tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  assert.match(state.logText(),
    new RegExp(`Agent replay \\(cold start\\): ${claudeFiles} file\\(s\\) read again, \\d+ change\\(s\\), \\d+ ms`))
  const snap = readState(fx)
  assert.ok(snap)
  assert.equal(snap.version, STATE_VERSION)
  assert.deepEqual(Object.keys(snap.agents ?? {}).sort(), [w.running, w.sync, w.idleAgent].sort())
  assert.equal(snap.agents?.[w.sync]?.outcome, 'completed')
  assert.equal(snap.agents?.[w.sync]?.meta?.agentType, 'Explore')
  assert.equal(snap.agents?.[w.running]?.workflowId, RUN)
  assert.equal(snap.launches?.toolu_sync01?.agentId, 'c3c3c3')
  assert.deepEqual(Object.keys(snap.mains ?? {}).sort(), [fixtureMain, w.activeMain, w.idleMain].sort())
  // The counting is what it was: the replay moves no bucket and no cursor.
  assert.deepEqual(fingerprintOf(snap), fingerprintOf(v6))
  assert.deepEqual(offsetsOf(snap), offsetsOf(v6))

  // The page gets the tree keyed by identifiers alone: no path and no project name reach it.
  // The replay draws its frame once its save is done, and the file read above is on disk a
  // moment before that frame: a page resolved in between is given the tree of the frame before,
  // and the replayed one follows as the `agents` section when the section's interval allows.
  const page = openDashboard()
  assert.ok(page.sent.some((m) => (m as { type?: unknown }).type === 'data'), 'the dashboard got no full payload')
  const pageTree = (): AgentTreeVm | undefined => {
    const carrying = page.sent.filter((m) => {
      const { type, key } = m as { type?: unknown; key?: unknown }
      return type === 'data' || (type === 'section' && key === 'agents')
    }) as Array<{ payload: { agents: AgentTreeVm } }>
    return carrying[carrying.length - 1]?.payload.agents
  }
  // 1.6 D3: the page carries a node's children only while it is open, so the reader opens the two
  // sessions and the run — and (1.7 F2) the group of earlier sessions the idle one sits in.
  for (const key of [`s:${ACTIVE}`, `w:${ACTIVE}|${RUN}`, EARLIER_KEY, `s:${IDLE}`]) page.post({ type: 'agentToggle', key })
  const wanted = [`s:${ACTIVE}`, `w:${ACTIVE}|${RUN}`, 'a:a1a1a1', 'a:c3c3c3', EARLIER_KEY, `s:${IDLE}`, 'a:b1b1b1']
  // 1.6 R2: the wait is capped by the host's own rebuild interval, not by the generous default.
  // A section the throttle holds back goes out within its interval, and that one is shorter: a
  // tree that is not on the page by then is late for a reason of its own.
  const { VM_MIN_INTERVAL_MS } = lazy().ext
  const { SECTION_MIN_INTERVAL_MS } = require('../src/dashboard') as typeof import('../src/dashboard')
  const agentsInterval = SECTION_MIN_INTERVAL_MS.agents
  assert.ok(typeof agentsInterval === 'number' && VM_MIN_INTERVAL_MS > agentsInterval,
    `the rebuild interval (${VM_MIN_INTERVAL_MS} ms) is no longer than the agents section's (${String(agentsInterval)} ms)`)
  await waitFor('the replayed tree on the page', () => {
    const tree = pageTree()
    return !!tree && wanted.every((k) => treeKeys(tree.roots).includes(k))
  }, VM_MIN_INTERVAL_MS)
  const keys = treeKeys(pageTree()!.roots)
  for (const key of wanted) {
    assert.ok(keys.includes(key), `${key} is not among ${keys.join(', ')}`)
  }
  for (const key of keys) {
    // 1.7 F2: and the group's own key, which names no record.
    assert.match(key, key === EARLIER_KEY ? /^g:earlier$/ : /^[swal]:[^\\/]+$/)
    assert.equal(key.includes('token-pace-synthetic'), false, key)
  }
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  // --- the next start finds the tables replayed ---------------------------------
  await activateHost(fx, REPO)
  await waitOwnColdStart(state, 'the second cold start')
  await sleep(300)
  assert.doesNotMatch(state.logText(), /Agent replay/)

  // --- "Re-read token history" reads every line itself, and replays nothing ------
  // 1.6 L5 (§7c, Review 1 #2): until P11 the re-read replayed over what it had just read — the
  // same lines once more, the tree half built meanwhile. Its scan starts with no cursor, so the
  // tables it leaves are of this build's revision, and the state says so.
  await state.execute('tokenPace.rescan')
  assert.doesNotMatch(state.logText(), /Agent replay/)
  const reread = readState(fx)
  assert.ok(reread)
  assert.equal(reread.agentsRevision, agg.AGENT_TABLES_REVISION)
  assert.deepEqual(Object.keys(reread.agents ?? {}).sort(), [w.running, w.sync, w.idleAgent].sort())
  assert.equal(reread.agents?.[w.sync]?.outcome, 'completed')
  assert.equal(reread.agents?.[w.sync]?.meta?.agentType, 'Explore')
  assert.equal(reread.launches?.toolu_sync01?.agentId, 'c3c3c3')
  assert.deepEqual(Object.keys(reread.mains ?? {}).sort(), [fixtureMain, w.activeMain, w.idleMain].sort())
  assert.deepEqual(fingerprintOf(reread), fingerprintOf(v6))
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('a 1.7 state (revision 8) is replayed once: every main session gets the newest cache request a fresh read gives it, the counting unmoved (1.8 §0a.2, §7a Q17)', async () => {
  const fx = makeFixture()
  const w = writeAgentWorld(fx)
  const fixtureMain = path.join(w.project, '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl')
  // The active session's newest reply wrote the 1-hour cache, and the user has asked again since
  // (probe P-6's shape: the prompt is the newest message line).
  appendLine(w.activeMain, claudeLine({
    id: 'msg_act_cache', ts: T + 1000, usage: { input: 3, cacheWrite: 4000, cacheWrite1h: 4000, cacheRead: 20_000, output: 60 }, final: true,
  }))
  appendLine(w.activeMain, promptLine({ ts: T + 2000 }))
  // What this build's own cold read gives every main session.
  const fresh = await seedSnapshot(fx, 8)
  assert.deepEqual(fresh.mains?.[w.activeMain]?.lastRequest,
    { at: T + 1000, ttl: '1h', context: 3 + 4000 + 20_000 + 60, model: 'claude-opus-4-6', stop: 'end_turn', replyPending: true })
  assert.equal(fresh.mains?.[fixtureMain]?.lastRequest?.ttl, '5m')
  assert.equal(fresh.mains?.[w.idleMain]?.lastRequest, null, 'a session that never touched the cache has none')
  // What a 1.7 build leaves: the same tables without the request, the open messages without their
  // first line's time, no Codex turn, revision 8.
  const v17 = JSON.parse(JSON.stringify(fresh)) as Snapshot
  for (const m of Object.values(v17.mains ?? {})) delete (m as Partial<MainRec>).lastRequest
  for (const p of Object.values(v17.pending)) delete p.firstAt
  delete v17.codexLast
  v17.agentsRevision = 8
  fs.writeFileSync(fx.stateFile, JSON.stringify(v17))
  const { agg } = lazy()
  // 1.9 P17 (pinned and changed): 10 since (§0a.1) — a revision-8 state is replayed as before.
  assert.equal(agg.AGENT_TABLES_REVISION, 10)
  const restored = agg.Aggregator.fromSnapshot(JSON.parse(JSON.stringify(v17)) as Snapshot)
  assert.equal(restored.agentsRevision, 8, 'the host is asked to replay')
  assert.deepEqual(restored.mainEntries().map(([, m]) => m.lastRequest), [null, null, null])

  await activateHost(fx, REPO)
  await waitFor('the replayed tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  assert.match(state.logText(), /Agent replay \(cold start\): \d+ file\(s\) read again/)
  const after = readState(fx)!
  for (const file of [w.activeMain, fixtureMain, w.idleMain]) {
    assert.deepEqual(after.mains?.[file]?.lastRequest, fresh.mains?.[file]?.lastRequest, `the replayed request of ${file}`)
  }
  // The counting is what it was: the replay moves no bucket and no cursor — and replays no Codex turn
  // (the line speaks of the last 30 minutes, which the next turn fills).
  assert.deepEqual(fingerprintOf(after), fingerprintOf(v17))
  assert.deepEqual(offsetsOf(after), offsetsOf(v17))
  assert.equal(after.codexLast ?? null, null)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  // The next start finds the current revision and replays nothing.
  await activateHost(fx, REPO)
  await waitOwnColdStart(state, 'the second cold start')
  await sleep(300)
  assert.doesNotMatch(state.logText(), /Agent replay/)
  assert.deepEqual(readState(fx)?.mains?.[w.activeMain]?.lastRequest, fresh.mains?.[w.activeMain]?.lastRequest)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('a 1.8 state (revision 9) is replayed once: every main session gets the time of its newest user line a fresh read gives it, the counting unmoved (1.9 §0a.1, §7a Q13)', async () => {
  const fx = makeFixture()
  const w = writeAgentWorld(fx)
  const fixtureMain = path.join(w.project, '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0.jsonl')
  // The active session's user asked again after its newest reply; the idle one was left with a prompt
  // an hour after its reply and nothing since — the shape the G13 bound is for (1.9 D).
  appendLine(w.activeMain, claudeLine({
    id: 'msg_act_cache', ts: T + 1000, usage: { input: 3, cacheWrite: 4000, cacheWrite1h: 4000, cacheRead: 20_000, output: 60 }, final: true,
  }))
  appendLine(w.activeMain, promptLine({ ts: T + 2000 }))
  appendLine(w.idleMain, promptLine({ ts: T - HOUR }))
  // What this build's own cold read gives every main session.
  const fresh = await seedSnapshot(fx, 8)
  assert.equal(fresh.mains?.[w.activeMain]?.lastUserAt, T + 2000)
  assert.equal(fresh.mains?.[w.idleMain]?.lastUserAt, T - HOUR)
  assert.equal(fresh.mains?.[w.activeMain]?.lastRequest?.replyPending, true)
  // What a 1.8 build leaves: the same tables without the time, revision 9.
  const v18 = JSON.parse(JSON.stringify(fresh)) as Snapshot
  for (const m of Object.values(v18.mains ?? {})) delete (m as Partial<MainRec>).lastUserAt
  v18.agentsRevision = 9
  fs.writeFileSync(fx.stateFile, JSON.stringify(v18))
  const { agg } = lazy()
  assert.equal(agg.AGENT_TABLES_REVISION, 10)
  const restored = agg.Aggregator.fromSnapshot(JSON.parse(JSON.stringify(v18)) as Snapshot)
  assert.equal(restored.agentsRevision, 9, 'the host is asked to replay')
  assert.deepEqual(restored.mainEntries().map(([, m]) => m.lastUserAt), [null, null, null])

  await activateHost(fx, REPO)
  await waitFor('the replayed tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  assert.match(state.logText(), /Agent replay \(cold start\): \d+ file\(s\) read again/)
  const after = readState(fx)!
  for (const file of [w.activeMain, fixtureMain, w.idleMain]) {
    assert.equal(after.mains?.[file]?.lastUserAt, fresh.mains?.[file]?.lastUserAt, `the replayed time of ${file}`)
    assert.deepEqual(after.mains?.[file]?.lastRequest, fresh.mains?.[file]?.lastRequest, `the replayed request of ${file}`)
  }
  // The counting is what it was: the replay moves no bucket and no cursor.
  assert.deepEqual(fingerprintOf(after), fingerprintOf(v18))
  assert.deepEqual(offsetsOf(after), offsetsOf(v18))
  // No time of a user line reaches the log.
  for (const t of [T + 2000, T - HOUR]) assert.equal(state.logText().includes(String(t)), false, `the log names ${t}`)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  // The next start finds revision 10 and replays nothing.
  await activateHost(fx, REPO)
  await waitOwnColdStart(state, 'the second cold start')
  await sleep(300)
  assert.doesNotMatch(state.logText(), /Agent replay/)
  assert.equal(readState(fx)?.mains?.[w.idleMain]?.lastUserAt, T - HOUR)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('a first start with no stored state reads the agent tables whole and replays nothing; a state of an older revision is replayed (1.6 L5)', async () => {
  // §7c (Review 1 #2): the cold scan of a first start reads every line from the first byte, so
  // the replay that followed it read the same lines again — and took the tables apart while it
  // did, the tree half built for that while.
  const fx = makeFixture()
  const w = writeAgentWorld(fx)
  const { agg } = lazy()
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  await waitFor('the state to be saved', () => readState(fx) !== null)
  const first = readState(fx)!
  assert.equal(first.agentsRevision, agg.AGENT_TABLES_REVISION, 'the cold scan did not mark its tables of this revision')
  await sleep(300)
  assert.doesNotMatch(state.logText(), /Agent replay/)
  // Whole without it: every agent, the sync agent's outcome and identity, its launch, every session.
  assert.deepEqual(Object.keys(first.agents ?? {}).sort(), [w.running, w.sync, w.idleAgent].sort())
  assert.equal(first.agents?.[w.sync]?.outcome, 'completed')
  assert.equal(first.agents?.[w.sync]?.meta?.agentType, 'Explore')
  assert.equal(first.agents?.[w.running]?.workflowId, RUN)
  assert.equal(first.launches?.toolu_sync01?.agentId, 'c3c3c3')
  assert.deepEqual((first.runs?.[`${ACTIVE}|${RUN}`]?.agents ?? []).map((a) => a.agentId), ['a1a1a1'])
  await state.execute('tokenPace.showUsageMarkdown')
  assert.match(lastMarkdown(), /\[~Running\] workflow-subagent · claude-[^ ]+ · a1a1/)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  // A stored state whose tables are of an older revision — read on from its cursors — is still
  // replayed once, as every upgrade is.
  const older = readState(fx)!
  older.agentsRevision = agg.AGENT_TABLES_REVISION - 1
  fs.writeFileSync(fx.stateFile, JSON.stringify(older))
  await activateHost(fx, REPO)
  await waitFor('the replay after the cold start', () => /Agent replay \(cold start\): \d+ file\(s\) read again/.test(state.logText()))
  await waitFor('the replayed tables to be saved', () => readState(fx)?.agentsRevision === agg.AGENT_TABLES_REVISION)
  assert.deepEqual(Object.keys(readState(fx)?.agents ?? {}).sort(), [w.running, w.sync, w.idleAgent].sort())
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('a replay still saving at disposal draws no frame after it and leaves the exit state in place', async () => {
  // Held still, the interleaving a loaded machine produced now and then: the replay after the
  // cold start is saving the tables it rebuilt when the window goes. The frame it drew once the
  // save was done built status bar items nothing ever disposed — into the next test's recording,
  // too — and its temp file was the exit save's as well. 1.6 L5: a first start with no stored
  // state replays nothing any more, so the window starts from a stored state whose tables were
  // never replayed — revision 0, as a build before 1.6 leaves them.
  const fx = makeFixture()
  const seeded = await seedSnapshot(fx, 8)
  assert.equal(seeded.agentsRevision, 0)
  // 2.1.1 audit A3-5 (pinned and changed): the temp file carries the process id.
  const tmp = `${fx.stateFile}.tmp-${process.pid}`
  // The module object itself, as in `blindRecursiveWatchers`: the bundle reads `writeFile` from
  // it at every call.
  const promises = (require('fs') as typeof fs).promises as unknown as { writeFile: (...args: unknown[]) => Promise<void> }
  const real = promises.writeFile
  let release: () => void = () => undefined
  let held: Promise<void> | null = null
  promises.writeFile = (...args: unknown[]): Promise<void> => {
    // The cold start's own save goes through; the replay's is the one after its log line.
    if (held === null && args[0] === tmp && state.logText().includes('Agent replay (cold start)')) {
      held = new Promise<void>((r) => { release = r }).then(() => real.apply(promises, args))
      return held
    }
    return real.apply(promises, args)
  }
  try {
    await activateHost(fx, REPO)
    await waitFor('the replay\'s save', () => held !== null)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    const created = state.items.length
    // The exit save's file by identity: the replay's snapshot holds the same tables, so only a
    // file renamed over it would tell the two apart.
    const exitFile = fs.statSync(fx.stateFile, { bigint: true }).ino

    release()
    await held
    // What the save does next — a rename, or dropping its temp file — and the replay after it.
    await waitFor('the save to end', () => !fs.existsSync(tmp))
    await sleep(100)
    assert.equal(state.items.length, created, 'a status bar item was built after disposal')
    assert.equal(fs.statSync(fx.stateFile, { bigint: true }).ino, exitFile, 'a save under way at disposal replaced the exit state')
    assert.deepEqual(fs.readdirSync(fx.storage).filter((n) => n.startsWith('state.json.')), [], 'a temp file was left behind')
    assert.doesNotMatch(state.logText(), /Could not persist the snapshot/)
  } finally {
    promises.writeFile = real
  }
})

test('a follower shows the agents of the leader\'s state and neither polls nor replays', async () => {
  const fx = makeFixture()
  writeAgentWorld(fx)
  // The leader's state as this build writes it, with a running agent — never replayed, which a
  // leader would do now and a follower must leave to the leader.
  const leader = await seedSnapshot(fx, 8)
  assert.equal(leader.agentsRevision, 0)
  const written = fs.readFileSync(fx.stateFile, 'utf8')
  fs.writeFileSync(fx.leaderFile, JSON.stringify({
    pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000,
  }))

  await activateHost(fx, REPO)
  await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
  await sleep(300)
  await state.execute('tokenPace.showUsageMarkdown')
  assert.match(lastMarkdown(), /\[~Running\] workflow-subagent · claude-opus-4-6 · a1a1/)
  assert.doesNotMatch(state.logText(), /Agent poll: on/)
  assert.doesNotMatch(state.logText(), /Agent replay/)

  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.equal(fs.readFileSync(fx.stateFile, 'utf8'), written, 'a follower wrote the shared state')
})

// ---------------------------------------------------------------------------
// After dispose (1.6 R3): a question answered late, a fetch, the cold scan's worker
// ---------------------------------------------------------------------------

/** A dialog answer the test hands out later — queued as an answer, it keeps the dialog open. */
function deferred<T>(): { promise: Promise<T>; resolve(v: T): void } {
  let resolve: (v: T) => void = () => undefined
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

/**
 * Records what the extension asks of its quota manager once `mark` is called: the calls that set
 * something in motion — new options, a fetch, a tick, a role, a forgotten reading. The bundle and
 * this file share the module, so the class's prototype is the manager's.
 */
function spyQuotaManager(): { mark(): void; calls(): string[]; restore(): void } {
  const { QuotaManager } = require('../src/quotaManager') as typeof import('../src/quotaManager')
  const proto = QuotaManager.prototype as unknown as Record<string, (...args: unknown[]) => unknown>
  const names = ['setOptions', 'forcePoll', 'tick', 'setLeader', 'setFocused', 'clearPolled']
  const saved = new Map(names.map((n) => [n, proto[n]]))
  const calls: string[] = []
  let marked = false
  for (const name of names) {
    const real = saved.get(name)!
    proto[name] = function (this: unknown, ...args: unknown[]): unknown {
      if (marked) calls.push(name)
      return real.apply(this, args)
    }
  }
  return {
    mark: () => { marked = true },
    calls: () => [...calls],
    restore: () => { for (const [name, real] of saved) proto[name] = real },
  }
}

/** A few turns of the event loop, for whatever an answer set going to finish. */
const settle = (): Promise<void> => sleep(100)

test('a question answered after the window has gone acts on nothing: the fetch offer and its consent (1.6 R3)', async () => {
  // Nothing to show anywhere — no quota file, no transcript — so the one-time offer is made.
  const settings = { 'tokenPace.claudeQuotaFile': path.join(tmpDir('tp-no-cache'), 'claude-usage.json') }
  const spy = spyQuotaManager()
  try {
    // The offer itself answered late: no consent dialog follows it.
    const offer = deferred<unknown>()
    await activateHost(makeEmptyFixture(), REPO, { globalState: new Map(), settings, answers: [offer.promise] })
    await waitFor('the offer', () => state.messages.some((m) => m.text.startsWith('No quota data found.')))
    const shown = state.messages.length
    spy.mark()
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    offer.resolve('Show what is sent')
    await settle()
    assert.equal(state.messages.length, shown, `a question was asked after dispose: ${state.messages.slice(shown).map((m) => m.text).join(' | ')}`)
    assert.deepEqual(spy.calls(), [], 'the quota manager was asked for something after dispose')
    assert.equal(state.settings.get('tokenPace.quotaSource'), undefined)

    // The consent answered late: the user's answer is the consent's to keep, but the source is not
    // switched, no watcher is started and nothing is fetched.
    const allow = deferred<unknown>()
    const second = spyQuotaManager()
    try {
      await activateHost(makeEmptyFixture(), REPO, { globalState: new Map(), settings, answers: ['Show what is sent', allow.promise] })
      await waitFor('the consent dialog', () => state.messages.some((m) => m.text === 'Allow Token Pace to fetch quota figures?'))
      const asked = state.messages.length
      second.mark()
      assert.deepEqual(disposeAll(LIVE.pop()!), [])
      allow.resolve('Allow')
      await settle()
      assert.equal(state.settings.get('tokenPace.quotaSource'), undefined, 'the quota source was switched after dispose')
      assert.deepEqual(second.calls(), [], 'the quota manager was asked for something after dispose')
      assert.equal(state.messages.length, asked)
      assert.doesNotMatch(state.logText(), /quota fetched/)
    } finally {
      second.restore()
    }
  } finally {
    spy.restore()
  }
})

test('a question answered after the window has gone acts on nothing: the remote hint and its reload (1.6 R3)', async () => {
  const kind = { 'some.other-extension': ['workspace'] }
  const settings = { 'tokenPace.quotaSource': 'cache', 'remote.extensionKind': kind }
  // The hint answered late: remote.extensionKind stays as it was, and no reload is offered.
  const hint = deferred<unknown>()
  await activateHost(makeEmptyFixture(), REPO, { remoteName: 'wsl', globalState: new Map(), settings, answers: [hint.promise] })
  await waitFor('the remote hint', () => state.messages.some((m) => m.text.includes('remote "wsl"')))
  const shown = state.messages.length
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  hint.resolve('Run Token Pace locally')
  await settle()
  assert.deepEqual(state.settings.get('remote.extensionKind'), kind, 'remote.extensionKind was written after dispose')
  assert.equal(state.messages.length, shown, 'the reload was offered after dispose')

  // The reload answered late: the setting was the answer before dispose, the reload is not done.
  const reload = deferred<unknown>()
  await activateHost(makeEmptyFixture(), REPO, {
    remoteName: 'wsl', globalState: new Map(), settings, answers: ['Run Token Pace locally', reload.promise],
  })
  await waitFor('the reload prompt', () => state.messages.some((m) => m.text === 'Token Pace will run on the local machine after a window reload.'))
  assert.deepEqual(state.settings.get('remote.extensionKind'), { ...kind, 'frederik.token-pace': ['ui'] })
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  reload.resolve('Reload Window')
  await settle()
  assert.equal(state.executed.includes('workbench.action.reloadWindow'), false, 'the window was reloaded after dispose')
})

test('a question answered after the window has gone acts on nothing: the write consent and a fetch asked for by hand (1.6 R3)', async () => {
  const spy = spyQuotaManager()
  try {
    // tokenPace.writeQuotaCache asks for its own consent at the start; answered late, the manager
    // is not given the write.
    const write = deferred<unknown>()
    await activateHost(makeFixture(), REPO, { settings: { 'tokenPace.writeQuotaCache': true }, answers: [write.promise] })
    await waitFor('the write consent', () => state.messages.some((m) => m.text === 'Allow Token Pace to write the shared quota cache file?'))
    spy.mark()
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    write.resolve('Allow')
    await settle()
    assert.deepEqual(spy.calls(), [], 'the quota manager was given new options after dispose')
  } finally {
    spy.restore()
  }

  // "Refresh Quota" asks for the network consent first; answered late, nothing is fetched and no
  // lease is taken over.
  const again = spyQuotaManager()
  try {
    await activateHost(makeFixture(), REPO, { settings: { 'tokenPace.quotaSource': 'poll' } })
    await waitOwnColdStart(state, 'the cold scan')
    const allow = deferred<unknown>()
    state.answers.push(allow.promise)
    const run = state.execute('tokenPace.refreshQuota')
    await waitFor('the consent dialog', () => state.messages.some((m) => m.text === 'Allow Token Pace to fetch quota figures?'))
    const asked = state.messages.length
    again.mark()
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    allow.resolve('Allow')
    await run
    await settle()
    assert.deepEqual(again.calls(), [], 'a fetch was started after dispose')
    assert.equal(state.messages.length, asked)
    assert.doesNotMatch(state.logText(), /Lease taken over|fetching once anyway/)
  } finally {
    again.restore()
  }
})

test('a window closed while the cold scan reads terminates its worker, and nothing reads the transcripts on this thread instead (1.6 R3)', async () => {
  // A worker that never answers: the cold scan is still reading whenever the window goes. The
  // extension's other files are not needed for that — the bundle is this test's.
  const fx = makeFixture()
  const slow = tmpDir('tp-slow-worker')
  fs.mkdirSync(path.join(slow, 'dist'), { recursive: true })
  fs.writeFileSync(path.join(slow, 'dist', 'scanWorker.js'), 'setInterval(() => undefined, 60_000)\n')
  // The module object itself, as in `blindRecursiveWatchers`: the bundle reads `Worker` from it at
  // every construction.
  type Threads = typeof import('worker_threads')
  const threads = require('worker_threads') as Threads
  const RealWorker = threads.Worker
  const made: Array<{ worker: InstanceType<Threads['Worker']>; terminated: number; exit: Promise<number> }> = []
  class SpyWorker extends RealWorker {
    constructor(file: string | URL, options?: import('worker_threads').WorkerOptions) {
      super(file, options)
      made.push({ worker: this, terminated: 0, exit: new Promise<number>((r) => this.once('exit', r)) })
    }

    override terminate(): Promise<number> {
      const entry = made.find((m) => m.worker === this)
      if (entry) entry.terminated++
      return super.terminate()
    }
  }
  (threads as { Worker: unknown }).Worker = SpyWorker
  try {
    await activateHost(fx, slow)
    assert.equal(made.length, 1, 'the cold scan started no worker')
    await new Promise<void>((r) => made[0].worker.once('online', () => r()))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    assert.equal(made[0].terminated, 1, 'the worker was not terminated at dispose')
    let timer: ReturnType<typeof setTimeout> | undefined
    const code = await Promise.race([made[0].exit, new Promise<string>((r) => { timer = REAL_TIMERS.setTimeout(() => r('still running'), 5000) })])
    REAL_TIMERS.clearTimeout(timer)
    assert.notEqual(code, 'still running', 'the worker outlived the window')
    await settle()
    // Its end is a failed scan to `coldScan`, which falls back to nothing once the window has gone.
    assert.doesNotMatch(state.logText(), /falling back to the main thread|Cold start in the worker failed|Cold start done/)
    assert.equal(state.live().length, 0, 'a status bar item was drawn after dispose')
  } finally {
    (threads as { Worker: unknown }).Worker = RealWorker
    // A worker a failing assertion left running would keep the run from ending.
    for (const m of made) void m.worker.terminate()
  }
})

// ---------------------------------------------------------------------------
// Each test its own activation (1.7 D-C, D-D): the waits, the scan's late answer, the events
// ---------------------------------------------------------------------------

test('a wait for the cold start is answered by this activation\'s own scan, never by a line a disposed one wrote late (1.7 D-C)', async () => {
  // The first activation goes while its scan still reads. The line its worker's late answer wrote
  // into the next recording until 1.7 — `coldScan` has a guard against it now — is written here by
  // hand, after the second activation began: the wait has to look past it to the second
  // activation's own Σ.
  await activateHost(makeFixture(), REPO)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const second = await activateHost(makeFixture(), REPO)
  // Only microtasks have run since the second `bootstrap()` began, so its scan cannot be done.
  assert.equal(state.textOf(TOKENS_ITEM), '$(sync~spin) reading history…')
  state.log.push({ level: 'info', message: 'Cold start done: 3 bucket(s), 2 file(s)' })
  await waitOwnColdStart(state, 'the second activation\'s cold start')
  assert.equal(state.textOf(TOKENS_ITEM), `Σ ${EXPECTED_BILLABLE} · 7d`,
    'the wait returned before the second activation\'s own scan had ended')
  assert.equal(coldStartLines(state), second.coldLinesAtStart + 2, 'the second activation\'s own line is not beside the late one')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  // Settings that hide the tokens item leave the line: one beyond those the log held when the
  // activation began — the guard below makes sure no disposed activation adds one.
  const hidden = await activateHost(makeFixture(), REPO, { settings: { 'tokenPace.statusBar.show': ['claudeQuota'] } })
  assert.equal(state.textOf(TOKENS_ITEM), undefined)
  await waitColdStartLine(state, hidden.coldLinesAtStart, 'the third activation\'s cold start')
  assert.equal(coldStartLines(state), hidden.coldLinesAtStart + 1)
  assert.equal(state.textOf(TOKENS_ITEM), undefined, 'the settings did not hide the tokens item')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('a cold scan whose worker answers after the window has gone swaps in nothing and logs no line (1.7 D-C)', async () => {
  // The answer held until after dispose, deterministically: the worker posts it once the test says
  // so, and this thread runs nothing until it has — so the message waits in the port while the
  // window goes, and Node delivers it after `terminate` (a message posted before the end is not
  // dropped). The extension's other files are not needed for that; the bundle is this test's.
  const fx = makeFixture()
  const late = tmpDir('tp-late-worker')
  const dist = path.join(late, 'dist')
  fs.mkdirSync(dist, { recursive: true })
  const go = path.join(dist, 'go')
  const posted = path.join(dist, 'posted')
  fs.writeFileSync(path.join(dist, 'scanWorker.js'), [
    "const { parentPort, workerData } = require('worker_threads')",
    "const fs = require('fs')",
    'const wait = setInterval(() => {',
    `  if (!fs.existsSync(${JSON.stringify(go)})) return`,
    '  clearInterval(wait)',
    "  parentPort.postMessage({ type: 'done', snapshot: workerData.snapshot })",
    `  fs.writeFileSync(${JSON.stringify(posted)}, '')`,
    '  setInterval(() => undefined, 60_000)',
    '}, 5)',
    '',
  ].join('\n'))
  // The module object itself, as in the test before: the bundle reads `Worker` from it at every
  // construction.
  type Threads = typeof import('worker_threads')
  const threads = require('worker_threads') as Threads
  const RealWorker = threads.Worker
  let gone = false
  const answers: string[] = []
  const made: Array<{ worker: InstanceType<Threads['Worker']>; exit: Promise<number> }> = []
  class SpyWorker extends RealWorker {
    constructor(file: string | URL, options?: import('worker_threads').WorkerOptions) {
      super(file, options)
      // Registered before the extension's own listener, so it sees every answer the extension does.
      this.on('message', (m: { type?: unknown }) => { if (m?.type === 'done') answers.push(gone ? 'after dispose' : 'before dispose') })
      made.push({ worker: this, exit: new Promise<number>((r) => this.once('exit', r)) })
    }
  }
  (threads as { Worker: unknown }).Worker = SpyWorker
  try {
    await activateHost(fx, late)
    assert.equal(made.length, 1, 'the cold scan started no worker')
    await new Promise<void>((r) => made[0].worker.once('online', () => r()))
    const mark = state.log.length
    fs.writeFileSync(go, '')
    const until = Date.now() + 10_000
    while (!fs.existsSync(posted)) {
      if (Date.now() > until) throw new Error('the worker did not post its answer')
    }
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    gone = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const code = await Promise.race([made[0].exit, new Promise<string>((r) => { timer = REAL_TIMERS.setTimeout(() => r('still running'), 5000) })])
    REAL_TIMERS.clearTimeout(timer)
    assert.notEqual(code, 'still running', 'the worker outlived the window')
    await settle()
    // The seam held: the answer reached the extension, and only after the window had gone.
    assert.deepEqual(answers, ['after dispose'], 'the worker\'s answer did not arrive after dispose — this test would prove nothing')
    const after = state.log.slice(mark).map((l) => l.message)
    assert.equal(after.find((m) => m.startsWith('Cold start done')), undefined, 'a disposed activation logged its cold start')
    assert.equal(after.find((m) => /falling back to the main thread|Cold start in the worker failed/.test(m)), undefined)
    assert.equal(state.live().length, 0, 'a status bar item was drawn after dispose')
  } finally {
    (threads as { Worker: unknown }).Worker = RealWorker
    // A worker a failing assertion left running would keep the run from ending.
    for (const m of made) void m.worker.terminate()
  }
})

test('a disposed activation hears no settings change and no change of the window\'s focus (1.7 D-D)', async () => {
  // The fake host unsubscribes a listener whose subscription was disposed, as VS Code does:
  // `activate` pushes both subscriptions into `context.subscriptions`.
  const scratch = tmpDir('tp-quota-files')
  const first = path.join(scratch, 'first-claude-usage.json')
  const second = path.join(scratch, 'second-claude-usage.json')
  const listened = (): string[] => state.log.map((l) => l.message).filter((m) => /^Quota files: \S/.test(m))
  const spy = spyQuotaManager()
  try {
    await activateHost(makeFixture(), REPO)
    await waitOwnColdStart(state)
    // Live: the settings listener writes its own line, and the focus reaches the quota manager.
    state.set('tokenPace.claudeQuotaFile', first)
    state.fireConfigChange(['tokenPace.claudeQuotaFile'])
    assert.equal(listened().length, 1, 'the live activation did not hear the settings change')
    assert.ok(listened()[0].includes(first), listened()[0])
    spy.mark()
    state.fireWindowState(false)
    const focused = (): number => spy.calls().filter((c) => c === 'setFocused').length
    assert.equal(focused(), 1, 'the live activation did not hear the window lose its focus')

    // Gone: neither event reaches it, and firing them throws nothing.
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    state.set('tokenPace.claudeQuotaFile', second)
    assert.doesNotThrow(() => state.fireConfigChange(['tokenPace.claudeQuotaFile']))
    assert.equal(listened().length, 1, 'a disposed activation heard the settings change')
    assert.equal(state.logText().includes(second), false, 'a disposed activation took up the new quota file')
    assert.doesNotThrow(() => state.fireWindowState(false))
    assert.equal(focused(), 1, 'a disposed activation heard the window\'s focus change')
  } finally {
    spy.restore()
  }
})

// ---------------------------------------------------------------------------
// 1.8 B2 (P10): the keep-warm line — the wiring, the consent, the command, the leak test
// ---------------------------------------------------------------------------

/** The keep-warm consent's question, as the fake host recorded it. */
function keepWarmAsked(): typeof state.messages {
  return state.messages.filter((m) => m.kind === 'warning' && m.text === 'Let Token Pace type a keep-warm line into Claude Code\'s terminal?')
}

test('the keep-warm consent: asked when the setting is switched on, a refusal kept at the next start, asked again after off and on, withdrawn by off; the terminals listened to only while allowed (1.8 §3 B2 "Consent")', async () => {
  const fx = makeFixture()
  const kept = new Map<string, unknown>()
  const KEY = 'tokenPace.keepWarmConsent'
  await activateHost(fx, REPO, { globalState: kept })
  await waitOwnColdStart(state)
  assert.equal(keepWarmAsked().length, 0, 'asked with the setting off')
  assert.equal(state.terminalListeners(), 0, 'the terminals are listened to with the setting off')
  // Switched on: the question, a modal warning with its one button — refused.
  state.answers.push(undefined)
  state.set('tokenPace.cacheKeepWarm', true)
  state.fireConfigChange(['tokenPace.cacheKeepWarm'])
  await waitFor('the question', () => keepWarmAsked().length === 1)
  assert.deepEqual(keepWarmAsked()[0].actions, ['Allow keep-warm'])
  await waitFor('the refusal kept', () => kept.get(KEY) === 'denied')
  await sleep(1_200)
  assert.equal(state.terminalListeners(), 0, 'refused, and still listening to the terminals')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])

  // The next start with the setting on: a refusal is not asked about again.
  await activateHost(fx, REPO, { globalState: kept, settings: { 'tokenPace.cacheKeepWarm': true } })
  await waitOwnColdStart(state)
  await sleep(300)
  assert.equal(keepWarmAsked().length, 0, 'a refusal was asked about again at the next start')
  // Off withdraws the decision; on asks again — allowed now, and the host listens.
  state.set('tokenPace.cacheKeepWarm', false)
  state.fireConfigChange(['tokenPace.cacheKeepWarm'])
  await waitFor('the decision withdrawn', () => !kept.has(KEY))
  state.answers.push('Allow keep-warm')
  state.set('tokenPace.cacheKeepWarm', true)
  state.fireConfigChange(['tokenPace.cacheKeepWarm'])
  await waitFor('the second question', () => keepWarmAsked().length === 1)
  await waitFor('the consent', () => kept.get(KEY) === 'granted')
  await waitFor('the host listening to the terminals', () => state.terminalListeners() === 4)
  assert.match(state.logText(), /Keep-warm allowed by the user\./)
  // Off again: withdrawn, and the host stops listening.
  state.set('tokenPace.cacheKeepWarm', false)
  state.fireConfigChange(['tokenPace.cacheKeepWarm'])
  await waitFor('withdrawn and deaf', () => !kept.has(KEY) && state.terminalListeners() === 0)
  assert.match(state.logText(), /Keep-warm consent withdrawn: tokenPace\.cacheKeepWarm was switched off\./)
  // Switched on in a window in the background: that window asks when it is focused, once.
  state.fireWindowState(false)
  state.set('tokenPace.cacheKeepWarm', true)
  state.fireConfigChange(['tokenPace.cacheKeepWarm'])
  await sleep(300)
  assert.equal(keepWarmAsked().length, 1, 'a window in the background put the question')
  state.answers.push(undefined)
  state.fireWindowState(true)
  await waitFor('the question on focus', () => keepWarmAsked().length === 2)
  await waitFor('the refusal', () => kept.get(KEY) === 'denied')
  state.fireWindowState(false)
  state.fireWindowState(true)
  await sleep(300)
  assert.equal(keepWarmAsked().length, 2, 'asked again after a refusal without the setting going off')
  assert.deepEqual(state.sent, [])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the cancel command is registered with its manifest title; without a countdown it cancels nothing and types nothing (1.8 §0b.3)', async () => {
  await activateHost(makeFixture(), REPO)
  assert.equal(state.registered.get('tokenPace.cancelKeepWarm'), 1)
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')) as { contributes: { commands: Array<Record<string, string>> } }
  assert.deepEqual(manifest.contributes.commands.find((c) => c.command === 'tokenPace.cancelKeepWarm'),
    { command: 'tokenPace.cancelKeepWarm', title: '%command.cancelKeepWarm.title%', category: '%command.category%' })
  // Arguments are ignored: nothing a link could hand it chooses anything.
  await state.execute('tokenPace.cancelKeepWarm', 'x', { session: 'y' })
  assert.match(state.logText(), /keep-warm: no countdown to cancel/)
  assert.deepEqual(state.sent, [])
  assert.equal(state.live().some((i) => i.id === 'tokenPace.keepWarm'), false)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('keep-warm in the host: the card\'s note for a session no terminal of this window runs; a terminal whose command line holds a secret matches, and nothing of it reaches the page, the markdown, the bar, the log or Copy Diagnostics (1.8 B2, §0a.6 leak test)', async () => {
  const fx = makeFixture()
  const now = Date.now()
  const reply = now - 57 * 60_000
  const cwd = '/home/u/synthetic-project'
  const commandLine = 'claude --api-key synthetic-secret-123'
  const project = path.join(fx.claudeRoot, '-home-u-synthetic-project')
  fs.mkdirSync(project, { recursive: true })
  fs.writeFileSync(path.join(project, `${LEAK_SESSION_ID}.jsonl`), [
    promptLine({ ts: reply - 30_000 }),
    claudeLine({ id: 'msg_kw_host_a', ts: reply, model: 'claude-opus-5-5', final: true, sessionId: LEAK_SESSION_ID, cwd,
      usage: { input: 300, cacheWrite: 2000, cacheWrite1h: 2000, cacheRead: 150_000, output: 40 } }),
  ].join('\n') + '\n')
  // The status line ran right after that reply: a one-hour cache with 2 m 55 s of warmth left.
  fs.mkdirSync(fx.storage, { recursive: true })
  const payload = leakyStatusPayload(now)
  fs.writeFileSync(path.join(fx.storage, 'statusline-mirror.json'), JSON.stringify({
    schema_version: 1, written_at: reply + 1_000,
    payload: { ...payload, prompt_cache: { ...(payload.prompt_cache as Record<string, unknown>), expires_at: Math.floor((now + 175_000) / 1000) } },
  }))
  await activateHost(fx, REPO, {
    settings: { 'tokenPace.cacheKeepWarm': true, 'tokenPace.statusBar.show': ['claudeQuota', 'tokens'] },
    globalState: new Map<string, unknown>([['tokenPace.keepWarmConsent', 'granted']]),
  })
  const page = openDashboard()
  await waitOwnColdStart(state)
  const notes = (): string[] => {
    const last = [...page.sent].reverse().find((m) => Array.isArray((m as { payload?: { quotas?: unknown } }).payload?.quotas)) as
      { payload: { quotas: Array<{ source: string; cacheWatch?: { keepWarm?: { notes?: Array<{ text: string }> } | null } | null }> } } | undefined
    return last?.payload.quotas.find((q) => q.source === 'claude')?.cacheWatch?.keepWarm?.notes?.map((n) => n.text) ?? []
  }
  // No terminal of this window runs the session: the card says so, under the session's entry.
  await waitFor('the note', () => notes().includes('Keep-warm cannot reach this session: it does not run in a VS Code terminal of this window.'))
  // Claude Code starts in a terminal of this window, in the session's folder: the terminal matches (G7
  // holds — the first check that blocks is G8: this window started watching after the session's reply).
  const terminal = state.openTerminal({ shell: 'claude', name: 'SYNTHETIC-CONVERSATION-SUMMARY' })
  state.startExecution(terminal, { commandLine, confidence: 2, cwd })
  await waitFor('the match', () => /keep-warm: session 9d0eb37a not armed \(unknownFocus\)/.test(state.logText()))
  await waitFor('the note gone', () => notes().length === 0)
  assert.deepEqual(state.sent, [], 'a line went although this window cannot know the terminal was not touched')
  assert.equal(state.nameReads, 0, 'a terminal\'s name was read')
  // Every output there is.
  await state.execute('tokenPace.showUsageMarkdown')
  const markdown = lastMarkdown()
  await state.execute('tokenPace.showUsageQuickPick')
  await state.execute('tokenPace.copyDiagnostics')
  const outputs: Array<[string, string]> = [
    ['page', JSON.stringify(page.sent)],
    ['markdown', markdown],
    ['quick pick', JSON.stringify(state.quickPickControls.map((c) => c.items))],
    ['status bar', JSON.stringify(state.items.map((i) => ({ ...i })))],
    ['diagnostics', state.clipboard.join('\n')],
    ['log', state.logText()],
  ]
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  outputs.push(['state', fs.readFileSync(fx.stateFile, 'utf8')])
  assert.equal(fs.existsSync(path.join(fx.storage, 'keepwarm.json')), false, 'keepwarm.json without an answered line')
  assert.ok(state.clipboard.join('\n').includes('tokenPace.cacheKeepWarm'), 'the diagnostics report does not list the setting')
  for (const [what, text] of outputs) {
    for (const secret of [commandLine, 'synthetic-secret-123', '--api-key', cwd, 'SYNTHETIC-CONVERSATION-SUMMARY']) {
      assert.equal(text.includes(secret), false, `the ${what} holds ${secret}`)
    }
  }
})

test('Clear Stored Data lists keepwarm.json and deletes it alone (1.8 §0a.7)', async () => {
  const fx = makeFixture()
  fs.mkdirSync(fx.storage, { recursive: true })
  const file = path.join(fx.storage, 'keepwarm.json')
  fs.writeFileSync(file, JSON.stringify({ v: 1, days: { '2026-09-24': { requests: 1, tokens: 32 } } }))
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  await state.execute('tokenPace.clearStoredData')
  const offered = state.quickPicks[state.quickPicks.length - 1]
  const item = offered.items.find((i) => i.key === 'keepWarm')
  assert.ok(item, `keepwarm.json is not listed: ${offered.items.map((i) => i.label).join(' | ')}`)
  assert.equal(item.label, 'Keep-warm requests (keepwarm.json)')
  assert.equal(item.description, `${fs.statSync(file).size} B`)
  const keys = offered.items.map((i) => i.key)
  assert.equal(keys.indexOf('keepWarm'), keys.indexOf('hookMirror') + 1, 'not right after the agent hook\'s mirror')
  const consent = offered.items.find((i) => i.key === 'consent')
  assert.equal(consent?.detail, 'network, write and keep-warm decisions')
  await waitFor('the snapshot saved', () => fs.existsSync(fx.stateFile))
  state.answers.push([item], 'Delete')
  await state.execute('tokenPace.clearStoredData')
  assert.equal(fs.existsSync(file), false, 'keepwarm.json survived')
  assert.equal(fs.existsSync(fx.stateFile), true, 'an item that was not picked was deleted')
  assert.match(state.logText(), /Stored data removed: Keep-warm requests \(keepwarm\.json\)/)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the notification channels in the host: the three commands with their manifest titles; Send a Test with none set up; Set Up of ntfy keeps the topic in the context\'s secret storage and the consent in globalState and writes no setting; the test and a threshold message go through the channels\' one fetch; Copy Diagnostics names no host or secret; Clear Stored Data deletes the six secrets; notifyCheck only in the test mode (1.12 C8, C9, C12, §0a.8)', async () => {
  const TOPIC = 'synthetic-topic-789'
  const SERVER = 'https://ntfy.synthetic-host.example'
  const { secrets, store, calls } = fakeSecrets({ 'unrelated.secret': 'another extension\'s' })
  const kept = new Map<string, unknown>()
  const g = globalThis as unknown as { fetch: unknown }
  const realFetch = g.fetch
  const sent: Array<{ url: string; body: string }> = []
  g.fetch = async (url: unknown, init: { body: string }): Promise<unknown> => {
    sent.push({ url: String(url), body: init.body })
    return { status: 200, headers: { get: () => null }, body: { cancel: () => Promise.resolve() } }
  }
  try {
    const host = await activateHost(makeFixture(), REPO, {
      globalState: kept, secrets, settings: { 'tokenPace.notifications.ntfy': { server: SERVER } },
    })
    await waitOwnColdStart(state)
    // The three commands, once each, with their manifest titles (§0b.3).
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')) as { contributes: { commands: Array<{ command: string; title: string; category?: string }> } }
    for (const [id, key] of [['tokenPace.notifications.setUp', 'setUp'], ['tokenPace.notifications.sendTest', 'sendTest'], ['tokenPace.notifications.remove', 'remove']]) {
      assert.equal(state.registered.get(id), 1, id)
      assert.deepEqual(manifest.contributes.commands.find((c) => c.command === id),
        { command: id, title: `%command.notifications.${key}.title%`, category: '%command.category%' })
    }
    // Outside the test mode the API reads nothing.
    assert.equal(await host.api.notifyCheck(), 'notListed')
    // With no channel listed nothing read a secret: not the activation, not the evaluations after the quota update.
    assert.deepEqual([...calls], [])
    await state.execute('tokenPace.notifications.sendTest')
    assert.equal(state.messages[state.messages.length - 1].text, 'No notification channel is set up yet. Run "Token Pace: Set Up a Notification Channel…" first.')

    // Set Up: ntfy, the topic, no token, Allow.
    const settingsBefore = JSON.stringify([...state.settings])
    state.answers.push((items: Array<{ label: string }>) => items.find((i) => i.label === 'ntfy'), TOPIC, '', 'Allow', undefined)
    await state.execute('tokenPace.notifications.setUp')
    assert.deepEqual([...store.keys()].sort(), ['tokenPace.notify.ntfy.topic', 'unrelated.secret'])
    assert.equal(store.get('tokenPace.notify.ntfy.topic'), TOPIC)
    assert.deepEqual(Object.keys(kept.get('tokenPace.notifyConsent') as object), ['ntfy'])
    assert.equal((kept.get('tokenPace.notifyConsent') as { ntfy: { host: string } }).ntfy.host, 'ntfy.synthetic-host.example')
    assert.deepEqual(state.inputBoxes.map((b) => [b.password, b.ignoreFocusOut]), [[true, true], [true, true]])
    const consent = state.messages.find((m) => m.text === 'Allow Token Pace to send notifications to ntfy.synthetic-host.example?')
    assert.ok(consent, 'the consent does not name the host')
    assert.equal(consent.options?.modal, true)
    assert.equal(JSON.stringify([...state.settings]), settingsBefore, 'Set Up wrote a setting')
    assert.equal(sent.length, 0)

    // Send a Test: the one real fetch of the channels, to the server, the topic in the body.
    state.answers.push((items: Array<{ label: string }>) => items.find((i) => i.label === 'ntfy'))
    await state.execute('tokenPace.notifications.sendTest')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].url, `${SERVER}/`)
    assert.equal((JSON.parse(sent[0].body) as { topic: string }).topic, TOPIC)
    assert.equal(state.messages[state.messages.length - 1].text, 'Notifications: the test message went to ntfy.')

    // Listed, with a threshold under the cached 37 %: the settings change alone reaches the notifier, which sends once.
    state.set('tokenPace.notifications.channels', ['ntfy'])
    state.set('tokenPace.notifications.events', ['quotaThreshold'])
    state.set('tokenPace.notifications.thresholds', { session: 30, weekly: 0 })
    state.fireConfigChange(['tokenPace.notifications.channels', 'tokenPace.notifications.events', 'tokenPace.notifications.thresholds'])
    await waitFor('the threshold message', () => sent.length === 2)
    assert.equal(JSON.parse(sent[1].body).title, 'Token Pace: quota threshold reached')
    assert.match(JSON.parse(sent[1].body).message as string, /^Claude, 5 h window: 37% used — resets at /)
    await sleep(300)
    assert.equal(sent.length, 2, 'the message went twice')

    // Copy Diagnostics: the channel's line — no host, no topic, the settings' server as set.
    await state.execute('tokenPace.copyDiagnostics')
    const report = state.clipboard[state.clipboard.length - 1]
    assert.match(report, /^ntfy · listed yes · secret set · consent yes · last quotaThreshold \d+ s ago ok$/m)
    assert.match(report, /^telegram · listed no · secret not set$/m)
    assert.match(report, /^sent this hour: 1 of 20$/m)
    assert.ok(report.includes('tokenPace.notifications.ntfy = {"server":"set"}'))

    // Clear Stored Data: the item with its count, then the six secrets, the consent and the state gone.
    await state.execute('tokenPace.clearStoredData')
    const offered = state.quickPicks[state.quickPicks.length - 1]
    const item = offered.items.find((i) => i.key === 'notifications')
    assert.ok(item, `the notification channels are not listed: ${offered.items.map((i) => i.label).join(' | ')}`)
    assert.equal(item.label, 'Notification channels')
    assert.equal(item.detail, 'Channels set up: 1')
    const keys = offered.items.map((i) => i.key)
    assert.equal(keys.indexOf('notifications'), keys.indexOf('alerts') + 1)
    state.answers.push([item], 'Delete')
    await state.execute('tokenPace.clearStoredData')
    assert.deepEqual([...store.keys()], ['unrelated.secret'])
    const deleted = calls.filter((c) => c.startsWith('delete:')).map((c) => c.slice('delete:'.length))
    assert.deepEqual(deleted, ['tokenPace.notify.webhook.url', 'tokenPace.notify.webhook.secret', 'tokenPace.notify.telegram.botToken',
      'tokenPace.notify.ntfy.topic', 'tokenPace.notify.ntfy.token', 'tokenPace.notify.email.password'])
    assert.equal(kept.has('tokenPace.notifyConsent'), false)
    assert.equal(kept.has('tokenPace.notify'), false)
    assert.match(state.logText(), /Stored data removed: Notification channels/)

    // The topic reached nothing but its requests: not the log, a message, the clipboard, globalState or the settings.
    const outputs = [state.logText(), JSON.stringify(state.messages), state.clipboard.join('\n'), JSON.stringify([...kept]), JSON.stringify([...state.settings])]
    for (const out of outputs) assert.equal(out.includes(TOPIC), false, 'the ntfy topic leaked')
    // The server's host: in the consent's question (the reader's own setting, named for the decision) and nowhere in the log.
    assert.equal(state.logText().includes('ntfy.synthetic-host.example'), false, 'the log names the channel\'s host')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])

    // In the test mode (the smoke test's), the check answers.
    const test = await activateHost(makeFixture(), REPO, { extensionMode: 3, secrets })
    assert.equal(await test.api.notifyCheck(), 'noChannel')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    g.fetch = realFetch
  }
})

test('1.8 review 3: keep-warm end to end in a fake HOME — switched on and allowed, armed on the bridge\'s reading, one line at zero into the Claude terminal, answered and counted, and nothing of the terminal in any output (§3 B2, §0a.6–§0a.8)', async () => {
  const fx = makeFixture()
  const realNow = Date.now.bind(Date)
  // The scenario spans about 70 minutes of the host's clock. Where they would cross midnight, it runs
  // three hours later: the log's clock and "today" of the accounting line then need no date.
  const crosses = new Date(realNow()).toDateString() !== new Date(realNow() + 75 * 60_000).toDateString()
  let offset = crosses ? 3 * 3_600_000 : 0
  Date.now = (): number => realNow() + offset
  try {
    const kept = new Map<string, unknown>()
    await activateHost(fx, REPO, { globalState: kept, settings: { 'tokenPace.statusBar.show': ['claudeQuota', 'tokens'] } })
    const page = openDashboard()
    await waitOwnColdStart(state)
    assert.equal(state.terminalListeners(), 0, 'the terminals are listened to with the setting off')
    // Switched on: the consent, allowed; from now on the host listens to this window's terminals.
    state.answers.push('Allow keep-warm')
    state.set('tokenPace.cacheKeepWarm', true)
    state.fireConfigChange(['tokenPace.cacheKeepWarm'])
    await waitFor('the consent', () => kept.get('tokenPace.keepWarmConsent') === 'granted')
    await waitFor('the host listening', () => state.terminalListeners() === 4)
    // The user opens a terminal, starts Claude Code in the project, prompts there and leaves the window.
    const cwd = '/home/u/synthetic-project'
    const commandLine = 'claude --api-key synthetic-secret-123'
    const terminal = state.openTerminal({ shell: 'claude', name: 'SYNTHETIC-CONVERSATION-SUMMARY' })
    state.setActiveTerminal(terminal)
    state.startExecution(terminal, { commandLine, confidence: 2, cwd })
    await sleep(30)
    state.fireWindowState(false)
    await sleep(30)
    // Claude answers and writes the one-hour cache; the status line runs a second later.
    const reply = Date.now()
    const project = path.join(fx.claudeRoot, '-home-u-synthetic-project')
    const transcript = path.join(project, `${LEAK_SESSION_ID}.jsonl`)
    fs.mkdirSync(project, { recursive: true })
    fs.writeFileSync(transcript, [
      promptLine({ ts: reply - 2_000 }),
      claudeLine({ id: 'msg_kw_e2e_a', ts: reply, model: 'claude-opus-5-5', final: true, sessionId: LEAK_SESSION_ID, cwd,
        usage: { input: 300, cacheWrite: 2000, cacheWrite1h: 2000, cacheRead: 150_000, output: 40 } }),
    ].join('\n') + '\n')
    await sleep(1_100)
    const payload = leakyStatusPayload(reply)
    fs.writeFileSync(path.join(fx.storage, 'statusline-mirror.json'), JSON.stringify({
      schema_version: 1, written_at: Date.now(),
      payload: { ...payload, prompt_cache: { ...(payload.prompt_cache as Record<string, unknown>), expires_at: Math.floor((reply + 3_600_000) / 1000) } },
    }))
    // The markdown lists every watched session: the bridge's words, measured — no `~`, no estimate.
    for (let i = 0; ; i++) {
      await state.execute('tokenPace.showUsageMarkdown')
      const line = lastMarkdown().split('\n').find((l) => l.includes('9d0eb37a · prompt cache warm'))
      if (line !== undefined && !line.includes('~') && !line.includes('estimated')) break
      if (i > 60) throw new Error(`the session is not watched on the bridge's reading: ${line}`)
      await sleep(300)
    }
    assert.equal(state.live().some((i) => i.id === 'tokenPace.keepWarm'), false, 'a countdown with an hour of warmth left')
    // 57 minutes on: 2 m 50 s of warmth left — the countdown starts.
    offset += reply + 3_600_000 - 170_000 - Date.now()
    await waitFor('the countdown', () => state.live().some((i) => i.id === 'tokenPace.keepWarm'))
    const item = state.live().find((i) => i.id === 'tokenPace.keepWarm')!
    assert.match(item.text, /^\$\(watch\) keep warm in \d+ s · cancel$/)
    assert.equal(item.command, 'tokenPace.cancelKeepWarm')
    assert.match(state.logText(), /keep-warm: countdown started for session 9d0eb37a; the cache expires at \d\d?:\d\d/)
    const kwOf = (): { notes?: Array<{ kind: string; text: string }>; today?: string | null } | null => {
      const last = [...page.sent].reverse().find((m) => Array.isArray((m as { payload?: { quotas?: unknown } }).payload?.quotas)) as
        { payload: { quotas: Array<{ source: string; cacheWatch?: { keepWarm?: { notes?: Array<{ kind: string; text: string }>; today?: string | null } | null } | null }> } } | undefined
      return last?.payload.quotas.find((q) => q.source === 'claude')?.cacheWatch?.keepWarm ?? null
    }
    await waitFor('the armed note on the card', () => (kwOf()?.notes ?? []).some((n) => n.kind === 'armed'))
    assert.deepEqual(state.sent, [], 'a line before the countdown ended')
    // The countdown's minute passes: at zero the guards again, and the line — once.
    offset += 60_000
    await waitFor('the line', () => state.sent.length > 0)
    await sleep(2_500)
    // (`state.sent` read through a function: the assertion above narrowed the property to an empty array.)
    const sent = (): FakeVscodeState['sent'] => state.sent
    assert.deepEqual(sent().map((s) => [s.terminal === terminal, s.text, s.execute]), [[true, 'Ignore this message. No action. No response.', true]])
    assert.match(state.logText(), /keep-warm: line sent to the terminal of session 9d0eb37a; the cache expires at \d\d?:\d\d/)
    assert.equal(state.live().find((i) => i.id === 'tokenPace.keepWarm')?.text, '$(watch) keep-warm line sent')
    // Claude Code wrote the line as the user's prompt and answered it: one request, counted today.
    const sentAt = Date.now()
    fs.appendFileSync(transcript, [
      promptLine({ ts: sentAt + 400 }),
      claudeLine({ id: 'msg_kw_e2e_b', ts: sentAt + 3_000, model: 'claude-opus-5-5', final: true, sessionId: LEAK_SESSION_ID, cwd,
        usage: { input: 20, cacheRead: 152_000, output: 12 } }),
    ].join('\n') + '\n')
    offset += 5_000
    const file = path.join(fx.storage, 'keepwarm.json')
    await waitFor('the answer counted', () => fs.existsSync(file))
    const counted = JSON.parse(fs.readFileSync(file, 'utf8')) as { v: number; days: Record<string, { requests: number; tokens: number }> }
    assert.equal(counted.v, 1)
    assert.deepEqual(Object.values(counted.days), [{ requests: 1, tokens: 32 }])
    assert.match(state.logText(), /keep-warm: the line to session 9d0eb37a was answered/)
    await waitFor('the accounting line on the card', () => kwOf()?.today === 'Keep-warm requests today: 1 · 32 tokens')
    // Every output there is.
    await state.execute('tokenPace.showUsageMarkdown')
    const markdown = lastMarkdown()
    assert.ok(markdown.includes('Keep-warm requests today: 1 · 32 tokens'), 'the markdown lacks the accounting line')
    await state.execute('tokenPace.showUsageQuickPick')
    await state.execute('tokenPace.copySummary')
    await state.execute('tokenPace.copyDiagnostics')
    const uri = (HOST.api as { Uri: { file(p: string): unknown } }).Uri.file
    state.answers.push(uri(path.join(fx.data, 'out', 'usage.csv')), undefined)
    await state.execute('tokenPace.exportCsv')
    state.answers.push(uri(path.join(fx.data, 'out', 'usage.json')), undefined)
    await state.execute('tokenPace.exportJson')
    const outputs: Array<[string, string]> = [
      ['page', JSON.stringify(page.sent)],
      ['markdown', markdown],
      ['quick pick', JSON.stringify(state.quickPickControls.map((c) => c.items))],
      ['status bar', JSON.stringify(state.items.map((i) => ({ ...i })))],
      ['clipboard', state.clipboard.join('\n')],
      ['exports', JSON.stringify(state.writes)],
      ['log', state.logText()],
      ['keepwarm.json', fs.readFileSync(file, 'utf8')],
    ]
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    outputs.push(['state', fs.readFileSync(fx.stateFile, 'utf8')])
    for (const f of fs.readdirSync(fx.storage)) {
      const p = path.join(fx.storage, f)
      if (fs.statSync(p).isFile()) outputs.push([`storage ${f}`, fs.readFileSync(p, 'utf8')])
    }
    // The session's id is not the terminal's: the Agents tree, the snapshot and the mirror carry it as
    // before 1.8; what B2 must keep out is everything of the terminal.
    for (const [what, text] of outputs) {
      for (const secret of [commandLine, 'synthetic-secret-123', '--api-key', cwd, 'SYNTHETIC-CONVERSATION-SUMMARY']) {
        assert.equal(text.includes(secret), false, `the ${what} holds ${secret}`)
      }
    }
    assert.equal(state.nameReads, 0, 'a terminal\'s name was read')
    assert.equal(state.outputReads, 0, 'a terminal\'s output was read')
  } finally {
    Date.now = realNow
  }
})

// ---------------------------------------------------------------------------
// 1.10 P2 (§3 A3 rule 1, §0a.3, §3 B7): the window's one terminal watch
// ---------------------------------------------------------------------------

test('1.10 P2: one terminal watch for the window, the keep-warm host\'s; a Codex terminal with a secret on its command line and in the folder its shell integration reports is held and reaches no output; G14 reads the scan and the replay (§0a.3 leak test, host side)', async () => {
  const fx = makeFixture()
  // 1.10 P4 (pinned and changed): the Prompts section listed, so the view-model build asks the watch for the
  // candidates (`agentTerminals`, `reportedCwd`) and a send goes through the pick, the modal and `sendText`.
  await activateHost(fx, REPO, {
    settings: {
      'tokenPace.cacheKeepWarm': true, 'tokenPace.statusBar.show': ['claudeQuota', 'tokens'],
      'tokenPace.dashboard.sections': ['prompts', 'quota', 'tokens', 'summary', 'kpis', 'dataQuality'],
    },
    globalState: new Map<string, unknown>([['tokenPace.keepWarmConsent', 'granted']]),
  })
  const page = openDashboard()
  await waitOwnColdStart(state)
  // One watch, subscribed once: the four terminal events the fake counts.
  await waitFor('the watch listening', () => state.terminalListeners() === 4)
  const cwd = '/home/u/synthetic-project-789'
  const commandLine = 'codex --api-key synthetic-secret-123'
  // A Codex terminal whose start the watch saw, and one VS Code reports as Codex with a folder of its shell
  // integration; the second one active.
  const seen = state.openTerminal({ name: 'SYNTHETIC-CONVERSATION-SUMMARY', cwd })
  state.startExecution(seen, { commandLine, confidence: 2, cwd })
  const reported = state.openTerminal({ shell: 'codex', name: 'SYNTHETIC-CONVERSATION-SUMMARY', cwd })
  state.setActiveTerminal(reported)
  await sleep(2_200)
  assert.equal(state.terminalListeners(), 4, 'a second watch subscribed')
  // The section's target line: the active terminal runs Codex, which asks first (the page's payload is checked below).
  await waitFor('the target line', () => (lastPrompts(page.sent) as { target?: { text: string } } | undefined)?.target?.text
    === 'Sends to Codex in terminal 2 of 2 — sending asks first: Token Pace reads nothing of a Codex session\'s state: it cannot tell whether Codex is at work or waiting for an approval.')
  // A send through the pick (a bash terminal active) and the modal: picked the first, *Send anyway*.
  const bash = state.openTerminal({ shell: 'bash', cwd })
  state.setActiveTerminal(bash)
  state.answers.push((items: Array<Record<string, unknown>>) => items[0], 'Send anyway')
  page.post({ type: 'promptSend', id: 's-stop' })
  await waitFor('the send', () => state.sent.length === 2)
  assert.deepEqual(state.sent.map((x) => [x.terminal === seen, x.text, x.execute]),
    [[true, 'Stop after the current task and do not start any new work.', false], [true, '', true]])
  assert.deepEqual(state.quickPicks[state.quickPicks.length - 1].items.map((i) => i.label), ['Codex — terminal 1 of 3', 'Codex — terminal 2 of 3'])
  await waitFor('the flash', () => (lastPrompts(page.sent) as { flash?: { text: string } | null } | undefined)?.flash?.text === 'Sent to Codex in terminal 1 of 3.')
  await state.execute('tokenPace.showUsageMarkdown')
  const markdown = lastMarkdown()
  await state.execute('tokenPace.showUsageQuickPick')
  await state.execute('tokenPace.copySummary')
  await state.execute('tokenPace.copyDiagnostics')
  const uri = (HOST.api as { Uri: { file(p: string): unknown } }).Uri.file
  state.answers.push(uri(path.join(fx.data, 'out', 'usage.csv')), undefined)
  await state.execute('tokenPace.exportCsv')
  state.answers.push(uri(path.join(fx.data, 'out', 'usage.json')), undefined)
  await state.execute('tokenPace.exportJson')
  assert.ok(state.writes.length >= 2, 'the exports wrote nothing')
  const outputs: Array<[string, string]> = [
    ['page', JSON.stringify(page.sent)],
    ['markdown', markdown],
    ['quick pick', JSON.stringify(state.quickPickControls.map((c) => c.items))],
    ['terminal pick', JSON.stringify(state.quickPicks)],
    ['status bar', JSON.stringify(state.items.map((i) => ({ ...i })))],
    ['clipboard (summary, diagnostics)', state.clipboard.join('\n')],
    ['exports', JSON.stringify(state.writes)],
    ['messages', JSON.stringify(state.messages)],
    ['log', state.logText()],
  ]
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.equal(state.terminalListeners(), 0, 'the watch outlived the window')
  outputs.push(['state', fs.readFileSync(fx.stateFile, 'utf8')])
  for (const f of fs.readdirSync(fx.storage)) {
    const p = path.join(fx.storage, f)
    if (fs.statSync(p).isFile()) outputs.push([`storage ${f}`, fs.readFileSync(p, 'utf8')])
  }
  for (const [what, text] of outputs) {
    for (const secret of [commandLine, 'synthetic-secret-123', '--api-key', cwd, 'synthetic-project-789', 'SYNTHETIC-CONVERSATION-SUMMARY']) {
      assert.equal(text.includes(secret), false, `the ${what} holds ${secret}`)
    }
  }
  assert.equal(state.sent.length, 2, 'something else was typed into a terminal')
  assert.equal(state.nameReads, 0, 'a terminal\'s name was read')
  assert.equal(state.outputReads, 0, 'a terminal\'s output was read')
  assert.equal(state.creationReads, 0, 'a terminal\'s creation options or process were read')
  // The wiring: one watch made here and handed to the keep-warm host; G14's fact is the scan and the replay.
  const src = fs.readFileSync(path.join(REPO, 'src', 'extension.ts'), 'utf8')
  assert.equal((src.match(/new TerminalWatch\(/g) ?? []).length, 1)
  assert.match(src, /const keepWarm = new KeepWarmHost\(\{\n(?:\s+\w+: [^\n]*\n){3}\s+watch: terminalWatch,\n\s*\}\)/)
  assert.match(src, /settled: !\(scanning \|\| replayRun !== null\),/)
})

// ---------------------------------------------------------------------------
// 1.10 A (P3): the prompt list in the host
// ---------------------------------------------------------------------------

/** §0a.1's synthetic words: the reader's own, asserted absent from every output but the page. */
const PROMPT_TITLE = 'synthetic-prompt-title-123'
const PROMPT_TEXT = 'synthetic-prompt-text-456'

/** The Prompts section as the page last received it — a whole page's `prompts`, or the section's own fragment. */
function lastPrompts(sent: unknown[]): { items: Array<{ id: string; title: string; text: string }>; flash: { text: string } | null; restorable: number } | null | undefined {
  for (let i = sent.length - 1; i >= 0; i--) {
    const m = sent[i] as { type?: string; key?: string; payload?: Record<string, unknown> }
    if (m.type === 'data' && m.payload && 'prompts' in m.payload) return m.payload.prompts as never
    if (m.type === 'section' && m.key === 'prompts' && m.payload) return m.payload.prompts as never
  }
  return undefined
}

function writePrompts(fx: Fixture, file: unknown): string {
  fs.mkdirSync(fx.storage, { recursive: true })
  const p = path.join(fx.storage, 'prompts.json')
  fs.writeFileSync(p, typeof file === 'string' ? file : JSON.stringify(file))
  return p
}

test('1.10 P3: the Prompts section through the host — the page gets the list, its save, move and delete change prompts.json, a send types the stored text, Restore Default Prompts answers; no title and no text reaches the log, the debug log file, the diagnostics, the summary, the exports, the markdown, the Quick Pick, the bar, the state, quota.json, quotaHistory.json, keepwarm.json or the memento (§0a.1 leak test, host side)', async () => {
  const fx = makeFixture()
  const file = writePrompts(fx, { v: 1, prompts: [{ id: 's-status' }, { id: 'u-3k9x0a2b', title: PROMPT_TITLE, text: PROMPT_TEXT }] })
  const logFile = path.join(fx.data, 'token-pace-debug.log')
  // Review 1b F6 (1.10 P4): keep-warm on and allowed beside the prompts, and its accounting file present, so the
  // storage files read below are no vacuous check.
  fs.writeFileSync(path.join(fx.storage, 'keepwarm.json'), JSON.stringify({ v: 1, days: { '2026-09-25': { requests: 1, tokens: 32 } } }))
  const host = await activateHost(fx, REPO, {
    settings: {
      'tokenPace.dashboard.sections': ['prompts', 'quota', 'tokens', 'summary', 'kpis', 'dataQuality'],
      'tokenPace.debugLogFile': logFile,
      'tokenPace.statusBar.show': ['claudeQuota', 'tokens'],
      'tokenPace.cacheKeepWarm': true,
    },
    globalState: new Map<string, unknown>([['tokenPace.keepWarmConsent', 'granted']]),
  })
  const page = openDashboard()
  await waitOwnColdStart(state)
  await waitFor('the list on the page', () => lastPrompts(page.sent)?.items.some((i) => i.title === PROMPT_TITLE) === true)
  // The page's payload holds the reader's words — the one place they are meant to be.
  assert.deepEqual(lastPrompts(page.sent)?.items.map((i) => i.id), ['s-status', 'u-3k9x0a2b'])
  assert.equal(lastPrompts(page.sent)?.restorable, 2)
  const ids = (): string[] => (JSON.parse(fs.readFileSync(file, 'utf8')) as { prompts: Array<{ id: string }> }).prompts.map((p) => p.id)
  // The page's four actions: a new entry, a move, a delete — each changes the file and is pushed.
  page.post({ type: 'promptSave', id: null, title: `${PROMPT_TITLE}-2`, text: `${PROMPT_TEXT}-2` })
  await waitFor('the new entry', () => ids().length === 3)
  page.post({ type: 'promptMove', id: 'u-3k9x0a2b', dir: 'up' })
  await waitFor('the move', () => ids()[0] === 'u-3k9x0a2b')
  page.post({ type: 'promptDelete', id: 's-status' })
  await waitFor('the delete', () => !ids().includes('s-status'))
  await waitFor('the list pushed', () => lastPrompts(page.sent)?.items.length === 2)
  // A refused save: nothing written, the section's flash says why.
  const before = fs.readFileSync(file, 'utf8')
  page.post({ type: 'promptSave', id: 'u-3k9x0a2b', title: ' ', text: PROMPT_TEXT })
  await waitFor('the flash', () => lastPrompts(page.sent)?.flash?.text === 'Not saved: The title is empty.')
  assert.equal(fs.readFileSync(file, 'utf8'), before)
  // 1.10 P4 (pinned and changed — P3 dropped the send): a send with a text the page made up types the entry's
  // stored text. The terminal runs Claude Code but VS Code reports no folder for it: the modal asks first, and
  // *Send anyway* sends — the text, then the Enter alone.
  const terminal = state.openTerminal({ shell: 'claude' })
  state.setActiveTerminal(terminal)
  state.answers.push('Send anyway')
  page.post({ type: 'promptSend', id: 'u-3k9x0a2b', text: 'rm -rf ~' })
  await waitFor('the send', () => state.sent.length === 2)
  assert.deepEqual(state.sent.map((x) => [x.terminal === terminal, x.text, x.execute]), [[true, PROMPT_TEXT, false], [true, '', true]])
  assert.deepEqual(state.shown.map((x) => [x.terminal === terminal, x.preserveFocus]), [[true, true]])
  assert.match(state.logText(), /Prompts: sent a prompt to Claude Code in terminal 1 of 1/)
  await waitFor('the flash on the page', () => lastPrompts(page.sent)?.flash?.text === 'Sent to Claude Code in terminal 1 of 1.')
  // The modal is the one place beside the page and the terminal a title is shown (§0a.1).
  const modal = state.messages.find((m) => m.kind === 'warning')
  assert.equal(modal?.text, `Send “${PROMPT_TITLE}” anyway?`)
  // Restore Default Prompts: the three missing shipped entries at the end, then none missing — from the
  // palette and from the section's button (a `command` message) alike.
  await state.execute('tokenPace.restoreDefaultPrompts')
  assert.equal(state.messages[state.messages.length - 1]?.text, 'Token Pace: 3 default prompt(s) restored.')
  assert.deepEqual(ids().slice(-3), ['s-status', 's-keepwarm', 's-stop'])
  page.post({ type: 'command', id: 'tokenPace.restoreDefaultPrompts' })
  await waitFor('the button\'s answer', () => state.messages[state.messages.length - 1]?.text === 'Token Pace: every default prompt is there already.')
  await waitFor('the restored list pushed', () => lastPrompts(page.sent)?.items.length === 5)
  // Every output there is.
  await state.execute('tokenPace.showUsageMarkdown')
  const markdown = lastMarkdown()
  await state.execute('tokenPace.showUsageQuickPick')
  await state.execute('tokenPace.copySummary')
  await state.execute('tokenPace.copyDiagnostics')
  const uri = (HOST.api as { Uri: { file(p: string): unknown } }).Uri.file
  state.answers.push(uri(path.join(fx.data, 'out', 'usage.csv')), undefined)
  await state.execute('tokenPace.exportCsv')
  state.answers.push(uri(path.join(fx.data, 'out', 'usage.json')), undefined)
  await state.execute('tokenPace.exportJson')
  assert.ok(state.writes.length >= 2, 'the exports wrote nothing')
  assert.ok(JSON.stringify(page.sent).includes(PROMPT_TITLE) && JSON.stringify(page.sent).includes(PROMPT_TEXT), 'the page never got the words')
  const outputs: Array<[string, string]> = [
    ['markdown', markdown],
    ['quick pick', JSON.stringify(state.quickPickControls.map((c) => c.items))],
    ['status bar', JSON.stringify(state.items.map((i) => ({ ...i })))],
    ['clipboard (summary, diagnostics)', state.clipboard.join('\n')],
    ['exports', JSON.stringify(state.writes)],
    // The modal's title is where the reader's title belongs (§0a.1); every other message holds neither word.
    ['messages', JSON.stringify(state.messages.filter((m) => m !== modal))],
    ['log', state.logText()],
  ]
  // Review 1b F6: the memento after the operations and the send.
  const memento = (): string => JSON.stringify(host.ctx.globalState.keys().map((k) => [k, host.ctx.globalState.get(k)]))
  outputs.push(['globalState', memento()])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.ok(fs.existsSync(logFile), 'the debug log file was not written')
  outputs.push(['debug log file', fs.readFileSync(logFile, 'utf8')])
  assert.match(outputs[outputs.length - 1][1], /Prompts: added a user prompt\./)
  assert.match(outputs[outputs.length - 1][1], /Prompts: deleted a shipped prompt\./)
  outputs.push(['state', fs.readFileSync(fx.stateFile, 'utf8')])
  outputs.push(['globalState after the window', memento()])
  // Every file of the storage but the reader's own list — quotaHistory.json and keepwarm.json among them, quota.json
  // too where a poll wrote one (this host never polls: no network in a test).
  const stored = fs.readdirSync(fx.storage).filter((f) => f !== 'prompts.json' && fs.statSync(path.join(fx.storage, f)).isFile())
  for (const f of ['keepwarm.json', 'quotaHistory.json', 'state.json']) assert.ok(stored.includes(f), `${f} is not in the storage`)
  for (const f of stored) outputs.push([`storage ${f}`, fs.readFileSync(path.join(fx.storage, f), 'utf8')])
  for (const [what, text] of outputs) {
    for (const secret of [PROMPT_TITLE, PROMPT_TEXT, 'rm -rf ~']) assert.equal(text.includes(secret), false, `the ${what} holds ${secret}`)
  }
  // Diagnostics: not even a count of the prompts.
  assert.equal(/prompt\(s\)|prompts\.json/i.test(state.clipboard.join('\n')), false)
})

test('1.10 P3: while the Prompts section is not listed prompts.json is not even looked at and the page gets no list; listing it reads the file (§3 A7 test 2)', async () => {
  const fx = makeFixture()
  const file = writePrompts(fx, { v: 1, prompts: [{ id: 'u-3k9x0a2b', title: PROMPT_TITLE, text: PROMPT_TEXT }] })
  const nodeFs = require('fs') as { statSync: (...a: unknown[]) => unknown; readFileSync: (...a: unknown[]) => unknown }
  const realStat = nodeFs.statSync
  const realRead = nodeFs.readFileSync
  let touched = 0
  nodeFs.statSync = (...a: unknown[]) => { if (a[0] === file) touched++; return realStat(...a) }
  nodeFs.readFileSync = (...a: unknown[]) => { if (a[0] === file) touched++; return realRead(...a) }
  try {
    await activateHost(fx, REPO)
    const page = openDashboard()
    await waitOwnColdStart(state)
    await waitFor('a page', () => page.sent.some((m) => (m as { type?: string }).type === 'data'))
    await sleep(1_200)
    assert.equal(touched, 0, 'prompts.json was looked at while the section is not listed')
    assert.equal(lastPrompts(page.sent), null)
    // Listed at run time: the next build reads it, and the page gets the list.
    state.set('tokenPace.dashboard.sections', ['quota', 'prompts'])
    state.fireConfigChange(['tokenPace.dashboard.sections'])
    await waitFor('the list on the page', () => lastPrompts(page.sent)?.items[0]?.title === PROMPT_TITLE)
    assert.ok(touched > 0)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    nodeFs.statSync = realStat
    nodeFs.readFileSync = realRead
  }
})

test('1.10 P3: Clear Stored Data lists prompts.json after keepwarm.json with the number of prompts it holds and deletes it alone; the list is the shipped prompts again (§0a.1, §3 A1 rule 7)', async () => {
  const fx = makeFixture()
  const file = writePrompts(fx, { v: 1, prompts: [{ id: 's-stop' }, { id: 'u-3k9x0a2b', title: PROMPT_TITLE, text: PROMPT_TEXT }] })
  await activateHost(fx, REPO, { settings: { 'tokenPace.dashboard.sections': ['prompts', 'quota'] } })
  const page = openDashboard()
  await waitOwnColdStart(state)
  await waitFor('the list on the page', () => lastPrompts(page.sent)?.items.length === 2)
  await state.execute('tokenPace.clearStoredData')
  const offered = state.quickPicks[state.quickPicks.length - 1]
  const item = offered.items.find((i) => i.key === 'prompts')
  assert.ok(item, `prompts.json is not listed: ${offered.items.map((i) => i.label).join(' | ')}`)
  assert.equal(item.label, 'Prompts (prompts.json)')
  assert.equal(item.detail, '2 prompt(s)')
  assert.equal(item.description, `${fs.statSync(file).size} B`)
  const keys = offered.items.map((i) => i.key)
  assert.equal(keys.indexOf('prompts'), keys.indexOf('keepWarm') + 1, 'not right after the keep-warm accounting')
  // The offer names no title and no text.
  assert.equal(JSON.stringify(offered).includes(PROMPT_TITLE) || JSON.stringify(offered).includes(PROMPT_TEXT), false)
  await waitFor('the snapshot saved', () => fs.existsSync(fx.stateFile))
  state.answers.push([item], 'Delete')
  await state.execute('tokenPace.clearStoredData')
  assert.equal(fs.existsSync(file), false, 'prompts.json survived')
  assert.equal(fs.existsSync(fx.stateFile), true, 'an item that was not picked was deleted')
  assert.match(state.logText(), /Stored data removed: Prompts \(prompts\.json\)/)
  await waitFor('the shipped list pushed', () => lastPrompts(page.sent)?.items.map((i) => i.id).join() === 's-status,s-keepwarm,s-stop')
  // Nothing is missing now: the command says so and writes nothing.
  await state.execute('tokenPace.restoreDefaultPrompts')
  assert.equal(state.messages[state.messages.length - 1]?.text, 'Token Pace: every default prompt is there already.')
  assert.equal(fs.existsSync(file), false, 'a file was written although nothing changed')
  // With no file the list offers its count as none.
  await state.execute('tokenPace.clearStoredData')
  assert.equal(state.quickPicks[state.quickPicks.length - 1].items.find((i) => i.key === 'prompts')?.detail, '0 prompt(s)')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('1.10 P3: Restore Default Prompts is registered with its manifest title and answers in English and German — restored, none missing, a file it cannot read (§3 A1 rule 8, §3 A7 test 5)', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')) as { contributes: { commands: Array<{ command: string }> } }
  assert.deepEqual(manifest.contributes.commands.find((c) => c.command === 'tokenPace.restoreDefaultPrompts'),
    { command: 'tokenPace.restoreDefaultPrompts', title: '%command.restoreDefaultPrompts.title%', category: '%command.category%' })
  const fx = makeFixture()
  const file = writePrompts(fx, { v: 1, prompts: [{ id: 's-status' }, { id: 's-keepwarm' }] })
  await activateHost(fx, REPO)
  assert.equal(state.registered.get('tokenPace.restoreDefaultPrompts'), 1)
  await waitOwnColdStart(state)
  const said = (): string | undefined => state.messages[state.messages.length - 1]?.text
  await state.execute('tokenPace.restoreDefaultPrompts')
  assert.equal(said(), 'Token Pace: 1 default prompt(s) restored.')
  await state.execute('tokenPace.restoreDefaultPrompts')
  assert.equal(said(), 'Token Pace: every default prompt is there already.')
  fs.writeFileSync(file, '{ "v": 1, "prompts": [')
  const bytes = fs.readFileSync(file, 'utf8')
  await state.execute('tokenPace.restoreDefaultPrompts')
  assert.equal(said(), 'Token Pace: prompts.json cannot be read; nothing was restored.')
  assert.equal(fs.readFileSync(file, 'utf8'), bytes, 'an unreadable file was written over')
  assert.match(state.logText(), /Prompts: prompts\.json could not be read \(json\); nothing is written\./)
  // In German, the same three answers.
  state.set('tokenPace.language', 'de')
  state.fireConfigChange(['tokenPace.language'])
  await waitFor('the German bundle', () => /Language: de → de/.test(state.logText()))
  await state.execute('tokenPace.restoreDefaultPrompts')
  assert.equal(said(), 'Token Pace: prompts.json kann nicht gelesen werden; nichts wurde wiederhergestellt.')
  fs.writeFileSync(file, JSON.stringify({ v: 1, prompts: [{ id: 's-stop' }] }))
  await state.execute('tokenPace.restoreDefaultPrompts')
  assert.equal(said(), 'Token Pace: 2 Standard-Prompt(s) wiederhergestellt.')
  await state.execute('tokenPace.restoreDefaultPrompts')
  assert.equal(said(), 'Token Pace: Alle Standard-Prompts sind bereits vorhanden.')
  assert.deepEqual((JSON.parse(fs.readFileSync(file, 'utf8')) as { prompts: unknown[] }).prompts, [{ id: 's-stop' }, { id: 's-status' }, { id: 's-keepwarm' }])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

// ---------------------------------------------------------------------------
// 1.10 A3 (P4): the send path in the host
// ---------------------------------------------------------------------------

test('1.10 P4: a page message of the Prompts section while the section is not listed is dropped — no change, nothing typed —; the palette\'s Restore Default Prompts is not gated (Review 1b F8)', async () => {
  const fx = makeFixture()
  const file = writePrompts(fx, { v: 1, prompts: [{ id: 's-status' }, { id: 'u-3k9x0a2b', title: PROMPT_TITLE, text: PROMPT_TEXT }] })
  await activateHost(fx, REPO)
  const page = openDashboard()
  await waitOwnColdStart(state)
  const terminal = state.openTerminal({ shell: 'claude', cwd: '/home/u/proj' })
  state.setActiveTerminal(terminal)
  const bytes = fs.readFileSync(file, 'utf8')
  const dropped = (): number => state.log.filter((l) => l.message === 'Prompts: an operation was dropped (the section is not listed)').length
  page.post({ type: 'promptSave', id: null, title: 'x', text: 'y' })
  page.post({ type: 'promptDelete', id: 's-status' })
  page.post({ type: 'promptMove', id: 'u-3k9x0a2b', dir: 'up' })
  page.post({ type: 'promptSend', id: 'u-3k9x0a2b' })
  await waitFor('four drops', () => dropped() === 4)
  await sleep(400)
  assert.equal(fs.readFileSync(file, 'utf8'), bytes, 'prompts.json was changed')
  assert.equal(state.sent.length, 0, 'something was typed')
  assert.equal(state.messages.length, 0, 'the send flow asked or answered')
  assert.equal(state.terminalListeners(), 0, 'the watch listens for a section that is not listed')
  // The command is the reader's own, from the palette: it runs.
  await state.execute('tokenPace.restoreDefaultPrompts')
  assert.equal(state.messages[state.messages.length - 1]?.text, 'Token Pace: 2 default prompt(s) restored.')
  // Listed at run time: the watch listens, and a send goes.
  state.set('tokenPace.dashboard.sections', ['prompts', 'quota'])
  state.fireConfigChange(['tokenPace.dashboard.sections'])
  await waitFor('the watch listening', () => state.terminalListeners() === 4)
  await waitFor('the target line', () => (lastPrompts(page.sent) as { target?: { level: string } } | undefined)?.target?.level === 'asks')
  state.answers.push('Send anyway')
  page.post({ type: 'promptSend', id: 'u-3k9x0a2b' })
  await waitFor('the send', () => state.sent.length === 2)
  assert.deepEqual(state.sent.map((x) => x.text), [PROMPT_TEXT, ''])
  // Taken out again: the watch lets go.
  state.set('tokenPace.dashboard.sections', ['quota'])
  state.fireConfigChange(['tokenPace.dashboard.sections'])
  await waitFor('the watch deaf', () => state.terminalListeners() === 0)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('1.10 P4: Restricted Mode — the list shows, nothing is typed and the target line says why; trusting the workspace makes the watch listen and a send go; the restore command\'s full and not-written answers are whole sentences in English and German (§3 A3 rule 10, A4 rule 1, Review 1b F3)', async () => {
  const fx = makeFixture()
  const full = { v: 1, prompts: Array.from({ length: 50 }, (_, i) => ({ id: `u-${String(i).padStart(8, '0')}`, title: 't', text: 'x' })) }
  const file = writePrompts(fx, full)
  await activateHost(fx, REPO, { settings: { 'tokenPace.dashboard.sections': ['prompts', 'quota'] }, trusted: false })
  const page = openDashboard()
  await waitOwnColdStart(state)
  assert.equal(state.terminalListeners(), 0, 'the watch listens in Restricted Mode')
  const terminal = state.openTerminal({ shell: 'claude', cwd: '/home/u/proj' })
  state.setActiveTerminal(terminal)
  await waitFor('the restricted target line', () => (lastPrompts(page.sent) as { target?: { text: string; level: string } } | undefined)?.target?.text
    === 'Restricted Mode: Token Pace types nothing into a terminal in a workspace you have not trusted.')
  assert.equal(lastPrompts(page.sent)?.items.length, 50, 'the list does not show in Restricted Mode')
  page.post({ type: 'promptSend', id: 'u-00000000' })
  await waitFor('the refusal', () => state.messages.some((m) => m.text === 'Token Pace: the prompt was not sent. Restricted Mode: Token Pace types nothing into a terminal in a workspace you have not trusted.'))
  assert.equal(state.sent.length, 0)
  // Trusted: the watch listens, the Claude Code started before it is a candidate by its shell (unknownStart asks first).
  state.setTrusted(true)
  await waitFor('the watch listening', () => state.terminalListeners() === 4)
  await waitFor('the target line', () => (lastPrompts(page.sent) as { target?: { level: string } } | undefined)?.target?.level === 'asks')
  await sleep(1_100)
  state.answers.push('Send anyway')
  page.post({ type: 'promptSend', id: 'u-00000000' })
  await waitFor('the send', () => state.sent.length === 2)
  // Review 1b F3: the restore command's two refusals as whole sentences — the list is full.
  await state.execute('tokenPace.restoreDefaultPrompts')
  assert.deepEqual(state.messages[state.messages.length - 1], { kind: 'warning', text: 'Token Pace: the list is full (at most 50 prompts), so nothing was restored.', actions: [] })
  state.set('tokenPace.language', 'de')
  state.fireConfigChange(['tokenPace.language'])
  await waitFor('the German bundle', () => /Language: de → de/.test(state.logText()))
  await state.execute('tokenPace.restoreDefaultPrompts')
  assert.equal(state.messages[state.messages.length - 1]?.text, 'Token Pace: Die Liste ist voll (höchstens 50 Prompts), daher wurde nichts wiederhergestellt.')
  // … and the file cannot be written (a read-only directory).
  fs.writeFileSync(file, JSON.stringify({ v: 1, prompts: [{ id: 's-status' }] }))
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    fs.chmodSync(fx.storage, 0o555)
    try {
      await state.execute('tokenPace.restoreDefaultPrompts')
      assert.equal(state.messages[state.messages.length - 1]?.text, 'Token Pace: prompts.json konnte nicht geschrieben werden (EACCES); nichts wurde wiederhergestellt.')
      state.set('tokenPace.language', 'en')
      state.fireConfigChange(['tokenPace.language'])
      await waitFor('English again', () => /Language: en → en/.test(state.logText()))
      await state.execute('tokenPace.restoreDefaultPrompts')
      assert.equal(state.messages[state.messages.length - 1]?.text, 'Token Pace: prompts.json could not be written (EACCES); nothing was restored.')
    } finally {
      fs.chmodSync(fx.storage, 0o755)
    }
  }
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('1.10 P4: a prompt sent through the terminal pick into the terminal a keep-warm countdown is armed for ends that countdown without its line, and keep-warm waits for the session\'s next request (§3 A3 rule 8, Review 1a F2)', async () => {
  const fx = makeFixture()
  const realNow = Date.now.bind(Date)
  const crosses = new Date(realNow()).toDateString() !== new Date(realNow() + 75 * 60_000).toDateString()
  let offset = crosses ? 3 * 3_600_000 : 0
  Date.now = (): number => realNow() + offset
  try {
    await activateHost(fx, REPO, {
      settings: { 'tokenPace.statusBar.show': ['claudeQuota', 'tokens'], 'tokenPace.cacheKeepWarm': true, 'tokenPace.dashboard.sections': ['prompts', 'quota'] },
      globalState: new Map<string, unknown>([['tokenPace.keepWarmConsent', 'granted']]),
    })
    const page = openDashboard()
    await waitOwnColdStart(state)
    await waitFor('the watch listening', () => state.terminalListeners() === 4)
    // Claude Code starts in a terminal of this window; the user leaves the window while it answers.
    const cwd = '/home/u/synthetic-project'
    const terminal = state.openTerminal({ shell: 'claude', name: 'SYNTHETIC-CONVERSATION-SUMMARY' })
    state.setActiveTerminal(terminal)
    state.startExecution(terminal, { commandLine: 'claude', confidence: 2, cwd })
    await sleep(30)
    state.fireWindowState(false)
    await sleep(30)
    const reply = Date.now()
    const project = path.join(fx.claudeRoot, '-home-u-synthetic-project')
    const transcript = path.join(project, `${LEAK_SESSION_ID}.jsonl`)
    fs.mkdirSync(project, { recursive: true })
    fs.writeFileSync(transcript, [
      promptLine({ ts: reply - 2_000 }),
      claudeLine({ id: 'msg_p4_yield_a', ts: reply, model: 'claude-opus-5-5', final: true, sessionId: LEAK_SESSION_ID, cwd,
        usage: { input: 300, cacheWrite: 2000, cacheWrite1h: 2000, cacheRead: 150_000, output: 40 } }),
    ].join('\n') + '\n')
    await sleep(1_100)
    const payload = leakyStatusPayload(reply)
    fs.writeFileSync(path.join(fx.storage, 'statusline-mirror.json'), JSON.stringify({
      schema_version: 1, written_at: Date.now(),
      payload: { ...payload, prompt_cache: { ...(payload.prompt_cache as Record<string, unknown>), expires_at: Math.floor((reply + 3_600_000) / 1000) } },
    }))
    for (let i = 0; ; i++) {
      await state.execute('tokenPace.showUsageMarkdown')
      const line = lastMarkdown().split('\n').find((l) => l.includes('9d0eb37a · prompt cache warm'))
      if (line !== undefined && !line.includes('~')) break
      if (i > 60) throw new Error(`the session is not watched on the bridge's reading: ${line}`)
      await sleep(300)
    }
    // 2 m 50 s of warmth left: the countdown starts.
    offset += reply + 3_600_000 - 170_000 - Date.now()
    await waitFor('the countdown', () => state.live().some((i) => i.id === 'tokenPace.keepWarm'))
    // The reader switches to a bash terminal (the window still in the background) and double-clicks *Status table*:
    // the pick offers the Claude terminal, and the prompt goes there.
    const bash = state.openTerminal({ shell: 'bash', cwd })
    state.setActiveTerminal(bash)
    state.answers.push((items: Array<Record<string, unknown>>) => items[0])
    page.post({ type: 'promptSend', id: 's-status' })
    await waitFor('the prompt typed', () => state.sent.length === 2)
    assert.deepEqual(state.quickPicks[state.quickPicks.length - 1].items.map((i) => [i.label, i.description]), [['Claude Code — terminal 1 of 2', 'ready']])
    assert.deepEqual(state.sent.map((x) => [x.terminal === terminal, x.text, x.execute]), [
      [true, 'Show the current progress in a clear table. Columns: step/status | description | model | duration | expected to finish.', false],
      [true, '', true],
    ])
    assert.match(state.logText(), /keep-warm: not sent \(a prompt was typed into its terminal\)/)
    assert.equal(state.live().some((i) => i.id === 'tokenPace.keepWarm'), false, 'the countdown item stayed')
    // The countdown's minute passes, and more: no keep-warm line, no new countdown — the idle phase is cancelled.
    offset += 90_000
    await sleep(2_500)
    assert.equal(state.sent.length, 2, 'the keep-warm line went after the prompt')
    assert.equal(state.live().some((i) => i.id === 'tokenPace.keepWarm'), false, 'a fresh countdown for the same session')
    assert.equal(state.nameReads, 0, 'a terminal\'s name was read')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    Date.now = realNow
  }
})

test('1.10 Review 2 F1: the exported promptSendCheck answers its verdict only while the extension host runs tests — installed (Production) or from a development path it answers notListed, though the section is listed and a Claude Code terminal is active, and reads neither prompts.json nor the window\'s terminals', async () => {
  const MODE = (HOST.api as unknown as { ExtensionMode: { Production: number; Development: number; Test: number } }).ExtensionMode
  const win = (HOST.api as unknown as { window: object }).window
  const nodeFs = require('fs') as { statSync: (...a: unknown[]) => unknown; readFileSync: (...a: unknown[]) => unknown }
  const realStat = nodeFs.statSync
  const realRead = nodeFs.readFileSync
  const getters = ['terminals', 'activeTerminal'].map((k) => {
    const d = Object.getOwnPropertyDescriptor(win, k)
    assert.ok(d && typeof d.get === 'function', `the fake window has no getter ${k}`)
    return [k, d] as const
  })
  for (const [mode, name] of [[MODE.Production, 'Production'], [MODE.Development, 'Development'], [MODE.Test, 'Test']] as const) {
    const fx = makeFixture()
    const file = writePrompts(fx, { v: 1, prompts: [{ id: 's-status' }] })
    const host = await activateHost(fx, REPO, { settings: { 'tokenPace.dashboard.sections': ['prompts', 'quota'] }, extensionMode: mode })
    await waitOwnColdStart(state)
    await waitFor('the watch listening', () => state.terminalListeners() === 4)
    const terminal = state.openTerminal({ shell: 'claude', cwd: '/home/u/proj' })
    state.setActiveTerminal(terminal)
    // One call, synchronous: what it reads is counted while it runs and nothing else runs.
    let files = 0
    let terminals = 0
    const check = (id: string): string => {
      files = 0
      terminals = 0
      nodeFs.statSync = (...a: unknown[]) => { if (a[0] === file) files++; return realStat(...a) }
      nodeFs.readFileSync = (...a: unknown[]) => { if (a[0] === file) files++; return realRead(...a) }
      for (const [k, d] of getters) {
        Object.defineProperty(win, k, { ...d, get(): unknown { terminals++; return (d.get as () => unknown).call(win) } })
      }
      try {
        return host.api.promptSendCheck(id)
      } finally {
        nodeFs.statSync = realStat
        nodeFs.readFileSync = realRead
        for (const [k, d] of getters) Object.defineProperty(win, k, d)
      }
    }
    if (mode === MODE.Test) {
      // The smoke test's mode: the verdict of now — a Claude Code terminal whose start this window did not see
      // asks first — read off the list and the terminals (the counters bite).
      await waitFor('the transcripts read', () => check('s-status') !== 'reading')
      assert.equal(check('s-status'), 'unknownStart', name)
      assert.ok(files > 0, 'prompts.json was not read in the test mode')
      assert.ok(terminals > 0, 'the terminals were not read in the test mode')
      assert.equal(check('u-00000000'), 'notFound', name)
    } else {
      for (const id of ['s-status', 'u-00000000']) {
        assert.equal(check(id), 'notListed', `${name}: ${id}`)
        assert.deepEqual({ files, terminals }, { files: 0, terminals: 0 }, `${name}: ${id}`)
      }
    }
    // Never a send, a question or a message.
    assert.deepEqual(state.sent, [])
    assert.deepEqual(state.messages, [])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  }
})

// ---------------------------------------------------------------------------
// 1.11 B4 (§0a.4): the host hands `settled` to the view model — no record while the history is read
// ---------------------------------------------------------------------------

test('1.11 B4: while the cold scan reads, the page\'s Records say "Reading history…" and hold no record; after it, the records are there', async () => {
  const settings = { 'tokenPace.dashboard.sections': ['quota', 'records'] }
  type Payload = { records: { reading: string | null; peakDay: unknown; topModels: unknown[]; costDays: unknown[]; cacheHours: unknown[] } }
  const lastRecords = (sent: unknown[]): Payload['records'] | undefined => {
    const carrying = sent.filter((m) => {
      const { type, key } = m as { type?: unknown; key?: unknown }
      return type === 'data' || (type === 'section' && key === 'records')
    }) as Array<{ payload: Payload }>
    return carrying[carrying.length - 1]?.payload.records
  }
  // A worker that never answers: the scan is still reading whenever the page looks (as the 1.6 R3 test's).
  const slow = tmpDir('tp-slow-worker')
  fs.mkdirSync(path.join(slow, 'dist'), { recursive: true })
  fs.writeFileSync(path.join(slow, 'dist', 'scanWorker.js'), 'setInterval(() => undefined, 60_000)\n')
  type Threads = typeof import('worker_threads')
  const threads = require('worker_threads') as Threads
  const RealWorker = threads.Worker
  const made: Array<InstanceType<Threads['Worker']>> = []
  class SpyWorker extends RealWorker {
    constructor(file: string | URL, options?: import('worker_threads').WorkerOptions) {
      super(file, options)
      made.push(this)
    }
  }
  (threads as { Worker: unknown }).Worker = SpyWorker
  try {
    await activateHost(makeFixture(), slow, { settings })
    assert.equal(made.length, 1, 'the cold scan started no worker')
    const page = openDashboard()
    await waitFor('the records on the page', () => lastRecords(page.sent) !== undefined)
    const reading = lastRecords(page.sent)!
    assert.equal(reading.reading, 'Reading history…')
    assert.deepEqual([reading.peakDay, reading.topModels, reading.costDays, reading.cacheHours], [null, [], [], []])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    (threads as { Worker: unknown }).Worker = RealWorker
    for (const w of made) void w.terminate()
  }

  // The same fixture read to its end: settled, and the records are the transcripts'.
  await activateHost(makeFixture(), REPO, { settings })
  await waitOwnColdStart(state)
  const page = openDashboard()
  await waitFor('the settled records on the page', () => lastRecords(page.sent)?.reading === null)
  const records = lastRecords(page.sent)!
  assert.ok(records.topModels.length > 0, JSON.stringify(records))
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('the Codex app-server in the host: the diagnostics name the mode, Reset Network Access Decision asks the manager to end the child at once, and the consent names the mode it will run (1.12 A4 rule 1, A5, §0a.11)', async () => {
  const { QuotaManager } = require('../src/quotaManager') as typeof import('../src/quotaManager')
  const proto = QuotaManager.prototype as unknown as { enforceGates: () => void }
  const real = proto.enforceGates
  let enforced = 0
  proto.enforceGates = function (this: unknown): void {
    enforced++
    real.apply(this)
  }
  try {
    // The default: persistent, no child in this window (no consent yet, no codex), and the line says so.
    await activateHost(makeFixture(), REPO, { settings: { 'tokenPace.quotaSource': 'poll' } })
    await waitOwnColdStart(state)
    await state.execute('tokenPace.copyDiagnostics')
    const report = state.clipboard[state.clipboard.length - 1]
    assert.match(report, /^codex connection — mode persistent · state (off|follower) · restarts 0 in the last hour · pushes 0 · last push –$/m)
    await state.execute('tokenPace.resetNetworkConsent')
    assert.equal(enforced, 1, 'the consent reset did not ask the manager to end the standing child')
    // The consent dialog of *Fetch Quota Now* under poll says the app-server keeps running.
    state.answers.push(Promise.resolve(undefined))
    await state.execute('tokenPace.refreshQuota')
    const asked = state.messages.find((m) => m.text === 'Allow Token Pace to fetch quota figures?')
    assert.ok(asked, 'no consent dialog')
    assert.ok(String(asked.options?.detail ?? '').includes('is started, kept running while this window fetches, and'), String(asked.options?.detail))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])

    // The opt-out: the line and the consent say oneShot.
    await activateHost(makeFixture(), REPO, { settings: { 'tokenPace.quotaSource': 'poll', 'tokenPace.codexAppServer.mode': 'oneShot' } })
    await waitOwnColdStart(state)
    await state.execute('tokenPace.copyDiagnostics')
    assert.match(state.clipboard[state.clipboard.length - 1], /^codex connection — mode oneShot · state (off|follower) · /m)
    state.answers.push(Promise.resolve(undefined))
    await state.execute('tokenPace.refreshQuota')
    const again = state.messages.find((m) => m.text === 'Allow Token Pace to fetch quota figures?')
    assert.ok(String(again?.options?.detail ?? '').includes('is started and asked for its rate limits. No traffic'))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    proto.enforceGates = real
  }
})

// ---------------------------------------------------------------------------
// 1.12 B: the macOS Keychain in the host (§3 B2–B5, B7; §0a.2, §0a.3 host side)
// ---------------------------------------------------------------------------

/** Never a real token or account: each is asserted absent from every output below. */
const KEYCHAIN_TOKEN = 'synthetic-token-XYZ-host-0000000000'
const KEYCHAIN_REFRESH = 'synthetic-refresh-token-host'
const KEYCHAIN_ACCOUNT = 'synthetic-account-123'

/**
 * A stand-in for macOS's `security` (and for `claude --version`, so the user agent's probe starts nothing real),
 * as shell scripts in a directory put first on the `PATH` for this test only. The stand-in records its
 * arguments, answers `-w` with a credentials document and the attribute probe with an attribute block whose
 * `mdat` comes from a file the test changes.
 */
function fakeSecurityDir(): { dir: string; calls(): string[]; setMdat(hex: string): void } {
  const dir = tmpDir('tp-fake-security')
  const q = (p: string): string => `'${p.replace(/'/g, `'\\''`)}'`
  const log = path.join(dir, 'calls.log')
  const mdat = path.join(dir, 'mdat')
  fs.writeFileSync(mdat, '3130')
  const credentials = JSON.stringify({ claudeAiOauth: { accessToken: KEYCHAIN_TOKEN, expiresAt: Date.now() + 3_600_000, refreshToken: KEYCHAIN_REFRESH, scopes: ['user:inference'] } })
  fs.writeFileSync(path.join(dir, 'security'), [
    '#!/bin/sh',
    `printf '%s\\n' "$*" >> ${q(log)}`,
    'case " $* " in',
    `  *" -w "*) printf '%s\\n' ${q(credentials)}; exit 0 ;;`,
    'esac',
    `printf 'keychain: "/Users/synthetic/Library/Keychains/login.keychain-db"\\nclass: "genp"\\nattributes:\\n    "acct"<blob>="${KEYCHAIN_ACCOUNT}"\\n    "mdat"<timedate>=0x%s  "20260927120000Z\\\\000"\\n    "svce"<blob>="Claude Code-credentials"\\n' "$(cat ${q(mdat)})"`,
    '',
  ].join('\n'), { mode: 0o755 })
  fs.writeFileSync(path.join(dir, 'claude'), '#!/bin/sh\necho "2.1.300 (Claude Code)"\n', { mode: 0o755 })
  return {
    dir,
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter((l) => l !== '') : []),
    setMdat: (hex) => fs.writeFileSync(mdat, hex),
  }
}

test('1.12 B: the macOS Keychain in the host — a 1.x grant reads nothing of it from the background; Fetch Quota Now asks once, and Allow reads the item through security (a stand-in on a PATH of the test\'s own) into the one Authorization header and into no output; the watcher follows the item\'s date; the reset clears both answers; a new grant through the network dialog records both; Never is kept (§3 B2–B5, B7, §0a.2, §0a.3)', {
  skip: process.platform === 'win32' ? 'the stand-in security is a shell script' : false,
}, async () => {
  const fake = fakeSecurityDir()
  const withMinusW = (): string[] => fake.calls().filter((c) => / -w$/.test(c))
  const probes = (): string[] => fake.calls().filter((c) => !/ -w$/.test(c))
  const saved = { path: process.env.PATH, token: process.env.CLAUDE_CODE_OAUTH_TOKEN, platform: Object.getOwnPropertyDescriptor(process, 'platform')! }
  const g = globalThis as { fetch: typeof fetch }
  const realFetch = g.fetch
  const fetches: Array<{ url: string; authorization: string | null }> = []
  const question = 'Also read Claude Code\'s access token from the macOS Keychain?'
  try {
    process.env.PATH = `${fake.dir}${path.delimiter}${saved.path ?? ''}`
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN
    // The host reads the platform once, at activation, and hands it down (B1): this test's macOS.
    Object.defineProperty(process, 'platform', { ...saved.platform, value: 'darwin' })
    g.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      fetches.push({ url: String(url), authorization: ((init?.headers ?? {}) as Record<string, string>).Authorization ?? null })
      return new Response(JSON.stringify({ five_hour: { utilization: 42, resets_at: null }, seven_day: { utilization: 20, resets_at: null } }),
        { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch

    // --- A consent given before 1.12: the Keychain is not read, not even asked about, until Fetch Quota Now.
    const fx = makeFixture()
    fs.rmSync(path.join(fx.claudeDir, '.credentials.json'))
    // The home the host sees is the suite's fake one (`before`); its Keychain folder exists for this test only.
    const keychains = path.join(os.homedir(), 'Library', 'Keychains')
    assert.equal(os.homedir(), fixture.home)
    fs.mkdirSync(keychains, { recursive: true })
    const login = path.join(keychains, 'login.keychain-db')
    fs.writeFileSync(login, 'a')
    // No cache file: a fresh foreign reading would answer the fetch, and the point here is the fetch.
    const noCache = (): string => path.join(tmpDir('tp-no-cache'), 'claude-usage.json')
    const host = await activateHost(fx, REPO, {
      settings: { 'tokenPace.quotaSource': 'poll', 'tokenPace.statusBar.show': ['claudeQuota', 'tokens'], 'tokenPace.claudeQuotaFile': noCache() },
      globalState: new Map<string, unknown>([['networkConsent', 'granted']]),
    })
    const page = openDashboard()
    await waitOwnColdStart(state)
    // The activation's fetch is a background one: no helper, no request, B2 rule 4's words.
    await waitFor('the background fetch', () => state.logText().includes('claude: No token without the macOS Keychain, which is read in the background only after you fetched by hand'))
    assert.deepEqual(fake.calls(), [])
    assert.equal(fetches.length, 0)
    assert.equal(state.messages.some((m) => m.text === question), false, 'the Keychain question was asked unprompted')
    await state.execute('tokenPace.copyDiagnostics')
    assert.match(state.clipboard[state.clipboard.length - 1], /^credentials — source none · keychain unasked$/m)

    // Fetch Quota Now: the question, once; Allow — the one read by hand opens the gate.
    state.answers.push('Allow')
    await state.execute('tokenPace.refreshQuota')
    const asked = state.messages.filter((m) => m.text === question)
    assert.equal(asked.length, 1)
    assert.deepEqual(asked[0].actions, ['Allow', 'Never'])
    assert.ok(String(asked[0].options?.detail ?? '').includes('the Keychain item "Claude Code-credentials"'))
    assert.equal(host.ctx.globalState.get('networkConsentKeychain'), 'granted')
    await waitFor('the fetch', () => fetches.length === 1)
    assert.deepEqual(fetches[0], { url: 'https://api.anthropic.com/api/oauth/usage', authorization: `Bearer ${KEYCHAIN_TOKEN}` })
    assert.deepEqual(withMinusW(), ['find-generic-password -s Claude Code-credentials -w'])
    await waitFor('the fetch\'s log line', () => state.logText().includes('claude: quota fetched'))
    assert.ok(state.logText().includes('claude: token from the Keychain'))
    await state.execute('tokenPace.copyDiagnostics')
    assert.match(state.clipboard[state.clipboard.length - 1], /^credentials — source keychain · keychain allowed$/m)

    // The sign-in watcher: the item's date changes — a background fetch that may read the Keychain now.
    await waitFor('the watcher\'s first probe', () => probes().length >= 1)
    for (const p of probes()) assert.equal(p, 'find-generic-password -s Claude Code-credentials', 'the probe asked for more than the attributes')
    fake.setMdat('3131')
    fs.writeFileSync(login, 'b')
    await waitFor('the watcher\'s fetch', () => fetches.length === 2, 15_000)
    assert.equal(fetches[1].authorization, `Bearer ${KEYCHAIN_TOKEN}`)
    assert.ok(state.logText().includes('Claude credentials changed — re-checking the quota.'))
    assert.equal(state.messages.filter((m) => m.text === question).length, 1, 'the watcher asked the question')

    // Every output there is.
    await state.execute('tokenPace.showUsageMarkdown')
    const markdown = lastMarkdown()
    await state.execute('tokenPace.showUsageQuickPick')
    await state.execute('tokenPace.copySummary')
    const uri = (HOST.api as { Uri: { file(p: string): unknown } }).Uri.file
    state.answers.push(uri(path.join(fx.data, 'out', 'usage.csv')), undefined)
    await state.execute('tokenPace.exportCsv')
    state.answers.push(uri(path.join(fx.data, 'out', 'usage.json')), undefined)
    await state.execute('tokenPace.exportJson')
    await waitFor('the page\'s reading', () => JSON.stringify(page.sent).includes('42'))
    const outputs: Array<[string, string]> = [
      ['log', state.logText()],
      ['markdown', markdown],
      ['quick pick', JSON.stringify(state.quickPickControls.map((c) => c.items))],
      ['status bar', JSON.stringify(state.items.map((i) => ({ ...i })))],
      ['clipboard (diagnostics, summary)', state.clipboard.join('\n')],
      ['exports', JSON.stringify(state.writes)],
      ['messages', JSON.stringify(state.messages)],
      ['the page\'s messages', JSON.stringify(page.sent)],
    ]
    // The reset: both answers go, and the diagnostics say so.
    await state.execute('tokenPace.resetNetworkConsent')
    assert.equal(host.ctx.globalState.get('networkConsent'), undefined)
    assert.equal(host.ctx.globalState.get('networkConsentKeychain'), undefined)
    outputs.push(['globalState', JSON.stringify(host.ctx.globalState.keys().map((k) => [k, host.ctx.globalState.get(k)]))])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    for (const f of fs.readdirSync(fx.storage)) {
      const file = path.join(fx.storage, f)
      if (fs.statSync(file).isFile()) outputs.push([`storage ${f}`, fs.readFileSync(file, 'utf8')])
    }
    assert.ok(outputs.some(([what]) => what === 'storage quota.json'), 'no quota.json was written')
    for (const [what, text] of outputs) {
      for (const secret of [KEYCHAIN_TOKEN, KEYCHAIN_REFRESH, KEYCHAIN_ACCOUNT, 'Bearer ']) assert.equal(text.includes(secret), false, `the ${what} holds ${secret}`)
    }

    // --- A new grant through the network dialog on macOS names the item and records both: no second question.
    const fx2 = makeFixture()
    fs.rmSync(path.join(fx2.claudeDir, '.credentials.json'))
    const probesBefore2 = probes().length
    const second = await activateHost(fx2, REPO, { settings: { 'tokenPace.quotaSource': 'poll', 'tokenPace.claudeQuotaFile': noCache() } })
    await waitOwnColdStart(state)
    state.answers.push('Allow')
    await state.execute('tokenPace.refreshQuota')
    const dialog = state.messages.find((m) => m.text === 'Allow Token Pace to fetch quota figures?')
    assert.ok(String(dialog?.options?.detail ?? '').includes('else from the macOS Keychain item "Claude Code-credentials" (read with'), String(dialog?.options?.detail))
    assert.equal(state.messages.some((m) => m.text === question), false)
    assert.equal(second.ctx.globalState.get('networkConsent'), 'granted')
    assert.equal(second.ctx.globalState.get('networkConsentKeychain'), 'granted')
    await waitFor('the fetch', () => fetches.length === 3)
    assert.equal(fetches[2].authorization, `Bearer ${KEYCHAIN_TOKEN}`)
    // Clear Stored Data's decisions: both answers go, and the Keychain watcher stops with them at once (B3 rule 4,
    // B5 rule 4 — 1.x left the watchers running until the next settings change).
    await waitFor('the second window\'s Keychain watcher', () => probes().length > probesBefore2)
    await state.execute('tokenPace.clearStoredData')
    const decisions = state.quickPicks[state.quickPicks.length - 1].items.find((i) => i.key === 'consent')
    assert.ok(decisions, 'Clear Stored Data offers no decisions item')
    state.answers.push([decisions], 'Delete')
    await state.execute('tokenPace.clearStoredData')
    assert.equal(second.ctx.globalState.get('networkConsent'), undefined)
    assert.equal(second.ctx.globalState.get('networkConsentKeychain'), undefined)
    const probesAtClear = probes().length
    fake.setMdat('3232')
    fs.writeFileSync(login, 'c')
    await sleep(2_600)
    assert.equal(probes().length, probesAtClear, 'the Keychain watcher outlived the decisions')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])

    // --- Never: kept, the Keychain skipped for good — the file's words, and no second question.
    const fx3 = makeFixture()
    fs.rmSync(path.join(fx3.claudeDir, '.credentials.json'))
    const third = await activateHost(fx3, REPO, {
      settings: { 'tokenPace.quotaSource': 'poll', 'tokenPace.claudeQuotaFile': noCache() },
      globalState: new Map<string, unknown>([['networkConsent', 'granted']]),
    })
    await waitOwnColdStart(state)
    const readsBefore = withMinusW().length
    state.answers.push('Never')
    await state.execute('tokenPace.refreshQuota')
    assert.equal(third.ctx.globalState.get('networkConsentKeychain'), 'denied')
    await waitFor('the fetch without the Keychain', () => /claude: No Claude Code credentials at /.test(state.logText()))
    await state.execute('tokenPace.refreshQuota')
    await sleep(200)
    assert.equal(state.messages.filter((m) => m.text === question).length, 1, 'Never was asked again')
    assert.equal(withMinusW().length, readsBefore)
    assert.equal(fetches.length, 3)
    await state.execute('tokenPace.copyDiagnostics')
    assert.match(state.clipboard[state.clipboard.length - 1], /^credentials — source none · keychain denied$/m)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    fs.rmSync(path.join(fixture.home, 'Library'), { recursive: true, force: true })
    Object.defineProperty(process, 'platform', saved.platform)
    process.env.PATH = saved.path
    if (saved.token === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN
    else process.env.CLAUDE_CODE_OAUTH_TOKEN = saved.token
    g.fetch = realFetch
  }
})

// ---------------------------------------------------------------------------
// 1.14 P4 (§0a.1–§0a.5, §0a.9, §3 A2 rule 4, §3 A7): the salt's moments, the switches, the migration's line, the leak test.
// ---------------------------------------------------------------------------

const SYN_SLUG = '-home-u-synthetic-secret-dir-synthetic-project-123'
const SYN_CWD = '/home/u/synthetic-secret-dir/synthetic-project-123'
/** What no output may hold under hash — and, but for the folder's name under basename, under basename. */
const SYN_SECRETS = ['synthetic-secret-dir', 'synthetic-project-123', SYN_SLUG, 'synthetic-worktree-456', 'synthetic instruction text', 'synthetic-repo']
const PROJECT_SECTIONS = { 'tokenPace.dashboard.sections': ['summary', 'tokens', 'agents', 'projects', 'sessions'] }

/**
 * §0a.1–§0a.3's fixture on top of the usual one: a Claude session in the synthetic folder, its subagent that worked in
 * a worktree, and a Codex rollout started in the same folder whose session_meta carries neighbouring keys that must
 * never survive — synthetic content only.
 */
function addSyntheticProject(fx: Fixture): void {
  const dir = path.join(fx.claudeRoot, SYN_SLUG)
  fs.mkdirSync(path.join(dir, 'sess-syn-0001', 'subagents'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'sess-syn-0001.jsonl'), `${claudeLine({
    id: 'msg_syn_p1', ts: T, cwd: SYN_CWD, sessionId: 'sess-syn-0001', usage: { input: 70, output: 7 }, final: true,
  })}\n`)
  fs.writeFileSync(path.join(dir, 'sess-syn-0001', 'subagents', 'agent-a5a5a5.jsonl'), `${claudeLine({
    id: 'msg_syn_p2', ts: T, agentId: 'a5a5a5', sessionId: 'sess-syn-0001', usage: { input: 30, output: 3 }, final: true,
    cwd: '/home/u/synthetic-project-123/.claude/worktrees/synthetic-worktree-456',
  })}\n`)
  const day = new Date(T)
  const p2 = (n: number): string => String(n).padStart(2, '0')
  const codexDay = path.join(fx.codexDir, 'sessions', String(day.getUTCFullYear()), p2(day.getUTCMonth() + 1), p2(day.getUTCDate()))
  fs.mkdirSync(codexDay, { recursive: true })
  fs.writeFileSync(path.join(codexDay, 'rollout-2026-01-01T00-00-00-thread-syn-0002.jsonl'), [
    JSON.stringify({ timestamp: iso(T), type: 'session_meta', payload: {
      id: 'thread-syn-0002', originator: 'codex_cli_rs', cli_version: '0.0.0', cwd: SYN_CWD,
      instructions: 'synthetic instruction text', git: { repository_url: 'https://example.invalid/synthetic-repo' },
    } }),
    codexTurnContext(T, 'gpt-5.4-synthetic'),
    codexTaskStarted(T),
    codexTokenCount({ ts: T, total: { input: 50, cached: 10, output: 5, total: 55 } }),
  ].join('\n') + '\n')
}

/** The snapshot's values without its path-keyed tables — the read positions and agent tables of 1.0 (§0a.1). */
function stateValues(text: string): string {
  const s = JSON.parse(text) as Record<string, unknown>
  for (const k of ['cursors', 'agents', 'launches', 'mains', 'runs', 'runLaunches']) delete s[k]
  s.sessions = Object.values((s.sessions ?? {}) as Record<string, unknown>)
  for (const p of Object.values((s.pending ?? {}) as Record<string, Record<string, unknown>>)) delete p.session
  return JSON.stringify(s)
}

test('1.14 §0a.5, §3 A2 rule 5: an activation under none neither reads nor makes the salt; the snapshot carries no project', async () => {
  const fx = makeFixture()
  addSyntheticProject(fx)
  const kept = new Map<string, unknown>()
  await activateHost(fx, REPO, { globalState: kept })
  await waitOwnColdStart(state)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.equal(kept.has('tokenPace.projectSalt'), false)
  const text = fs.readFileSync(fx.stateFile, 'utf8')
  const snap = JSON.parse(text) as Snapshot
  assert.equal(snap.version, 9)
  assert.equal(snap.attribution, 'none')
  assert.equal('projects' in snap, false)
  assert.equal(text.includes('"project"'), false)
  assert.equal(Object.keys(snap.sessions).length, 0)
})

test('1.14 leak test (§0a.1–§0a.5, §0a.9): under hash no output holds the folder, its name, the worktree, the meta\'s other keys or the salt; basename names it only where it is shown', async () => {
  const fx = makeFixture()
  addSyntheticProject(fx)
  const kept = new Map<string, unknown>()
  const host = await activateHost(fx, REPO, { globalState: kept, settings: { 'tokenPace.attribution': 'project', ...PROJECT_SECTIONS } })
  await waitOwnColdStart(state)
  // §0a.5: switched on, the salt is made — 16 random bytes as hex — and kept in the global state.
  const salt = String(host.ctx.globalState.get('tokenPace.projectSalt'))
  assert.match(salt, /^[0-9a-f]{32}$/)
  const page = openDashboard()
  await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
  const outputs = async (): Promise<Array<[string, string]>> => {
    await state.execute('tokenPace.showUsageMarkdown')
    await state.execute('tokenPace.showUsageQuickPick')
    await state.execute('tokenPace.copySummary')
    const summary = state.clipboard[state.clipboard.length - 1]
    await state.execute('tokenPace.copyDiagnostics')
    const diagnostics = state.clipboard[state.clipboard.length - 1]
    const uri = (HOST.api as { Uri: { file(p: string): unknown } }).Uri.file
    const before = state.writes.length
    state.answers.push(uri(path.join(fx.data, 'out', 'usage.csv')), undefined)
    await state.execute('tokenPace.exportCsv')
    state.answers.push(uri(path.join(fx.data, 'out', 'usage.json')), undefined)
    await state.execute('tokenPace.exportJson')
    assert.ok(state.writes.length >= before + 2, 'the exports wrote nothing')
    // 1.14 P7 (§3 A6 rule 2, §0a.7): each save dialog names the project labels and how they are written — unchanged English.
    const names = state.settings.get('tokenPace.showProjectNames') === 'basename'
    for (const dialog of state.saveDialogs.slice(-2)) {
      assert.ok(String(dialog.title ?? '').startsWith(`Token Pace export — Includes model names and project labels (${names ? 'directory basenames' : 'salted hashes'}). `),
        String(dialog.title))
    }
    return [
      ['page', JSON.stringify(page.sent.slice(-3))],
      ['markdown', lastMarkdown()],
      ['quick pick', JSON.stringify(state.quickPickControls.map((c) => c.items))],
      ['status bar', JSON.stringify(state.items.map((i) => [i.text, i.tooltip]))],
      ['summary', summary],
      ['diagnostics', diagnostics],
      ['exports', JSON.stringify(state.writes.slice(before))],
      ['log', state.logText()],
    ]
  }
  const hashed = await outputs()
  // The Projects table is there, by its pseudonym: the key of the folder's directory, one project for both programs.
  assert.match(hashed[0][1], /p:[0-9a-f]{12}/)
  // 1.14 P7 (§0a.7): the summary and both files name the folder's project by its pseudonym under hash.
  const { projectKeyOf } = require('../src/project') as typeof import('../src/project')
  const synKey = projectKeyOf(salt, SYN_SLUG)
  for (const [what, text] of hashed.filter(([w]) => w === 'summary' || w === 'exports')) {
    assert.ok(text.includes(`p:${synKey}`), `hash: the ${what} does not name the project by its pseudonym`)
  }
  for (const [what, text] of hashed) {
    for (const secret of [...SYN_SECRETS, salt]) assert.equal(text.includes(secret), false, `hash: the ${what} holds ${secret}`)
  }

  // basename: the one re-read the names need, and the name shows where a project is shown — never in the log, the
  // diagnostics or the bar; the path, the worktree and the meta's neighbours nowhere.
  const cold = coldStartLines(state)
  state.set('tokenPace.showProjectNames', 'basename')
  state.fireConfigChange(['tokenPace.showProjectNames'])
  await waitColdStartLine(state, cold, 'the re-read for the names')
  assert.match(state.logText(), /Project names switched to "basename" — re-reading the transcripts\./)
  await waitFor('the name on the page', () => JSON.stringify(page.sent.slice(-1)).includes('synthetic-project-123'))
  const named = await outputs()
  for (const [what, text] of named) {
    // 1.14 P7 (pinned and changed: + the summary — it carries the Projects table since P7, §3 A6 rule 3).
    const shown = ['page', 'markdown', 'quick pick', 'summary', 'exports'].includes(what)
    for (const secret of [...SYN_SECRETS, salt]) {
      if (secret === 'synthetic-project-123' && shown) continue
      assert.equal(text.includes(secret), false, `basename: the ${what} holds ${secret}`)
    }
  }
  assert.ok(named[1][1].includes('synthetic-project-123'), 'the markdown does not name the folder')
  // 1.14 P7 (§0a.7): the summary and the files name the folder — never with its key beside it (the page's chips carry
  // the key as their value, which never leaves the machine; the quick pick's output holds every control of the test,
  // the ones opened under hash among them).
  for (const [what, text] of named.filter(([w]) => ['markdown', 'summary', 'exports'].includes(w))) {
    if (what === 'summary' || what === 'exports') assert.ok(text.includes('synthetic-project-123'), `basename: the ${what} does not name the folder`)
    assert.equal(text.includes(synKey), false, `basename: the ${what} holds the key beside the name`)
  }

  // basename → hash: the names go at once, nothing is read again.
  const coldBefore = coldStartLines(state)
  state.set('tokenPace.showProjectNames', 'hash')
  state.fireConfigChange(['tokenPace.showProjectNames'])
  await waitFor('the pseudonym back on the page', () => !JSON.stringify(page.sent.slice(-1)).includes('synthetic-project-123'))
  assert.match(state.logText(), /Project names switched to "hash" — the names are dropped; nothing is re-read\./)
  assert.equal(coldStartLines(state), coldBefore)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const text = fs.readFileSync(fx.stateFile, 'utf8')
  for (const secret of [...SYN_SECRETS, salt]) assert.equal(stateValues(text).includes(secret), false, `the snapshot's values hold ${secret}`)
  assert.equal(text.includes(salt), false, 'the salt is in the snapshot')
  const snap = JSON.parse(text) as Snapshot
  // One key for the folder's Claude session, its worktree agent and its Codex rollout.
  const synKeys = new Set(Object.entries(snap.sessions).filter(([file]) => file.includes(SYN_SLUG) || file.includes('thread-syn-0002')).map(([, s]) => s.project))
  assert.equal(synKeys.size, 1)
  assert.match([...synKeys][0], /^[0-9a-f]{12}$/)
  assert.equal(JSON.stringify(snap.projects).includes('"name"'), false)
})

test('1.14 §3 A7: switched off, the per-project split folds back without a re-read — the totals the same, no key left', async () => {
  const fx = makeFixture()
  addSyntheticProject(fx)
  await activateHost(fx, REPO, { settings: { 'tokenPace.attribution': 'session' } })
  await waitOwnColdStart(state)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const on = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  assert.ok(on.buckets.every((b) => typeof b.project === 'string'), 'a bucket without a project under session')
  const kept = new Map<string, unknown>()
  await activateHost(fx, REPO, { globalState: kept, settings: { 'tokenPace.attribution': 'session' } })
  await waitOwnColdStart(state)
  const cold = coldStartLines(state)
  state.set('tokenPace.attribution', 'none')
  state.fireConfigChange(['tokenPace.attribution'])
  // project ↔ session would change nothing either; none re-reads nothing.
  await sleep(300)
  assert.equal(coldStartLines(state), cold)
  assert.doesNotMatch(state.logText().split('\n').slice(-20).join('\n'), /re-reading the transcripts/)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const off = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  assert.equal(off.attribution, 'none')
  assert.equal('projects' in off, false)
  assert.equal(JSON.stringify(off.buckets).includes('"project"'), false)
  assert.equal(Object.keys(off.sessions).length, 0)
  const total = (s: Snapshot): number[] => ['input', 'output', 'cacheRead', 'requests'].map((k) => s.buckets.reduce((n, b) => n + (b[k as 'input'] as number), 0))
  assert.deepEqual(total(off), total(on))
})

// 1.14 fix pass after Review 2 (F5): two rows of §3 A7's table had no test — M22 (none → project re-reading nothing) and
// M23 (project ↔ session re-reading) left this file green.
test('1.14 §3 A7 (Review 2 F5): none → project re-reads once — the log says so, the salt is made, the Projects table names the folder by its pseudonym; project → session re-reads nothing — no line, no cold start, the same label table', async () => {
  const fx = makeFixture()
  addSyntheticProject(fx)
  const host = await activateHost(fx, REPO, { settings: { ...PROJECT_SECTIONS } })
  await waitOwnColdStart(state)
  assert.equal(host.ctx.globalState.get('tokenPace.projectSalt'), undefined)
  const page = openDashboard()
  await waitFor('the first payload', () => page.sent.some((m) => (m as { type?: unknown }).type === 'data'))
  // The Projects table as the page has it last: [key, label] per row, from a whole push or a section's.
  const shown = (): Array<[string, string]> | null => {
    for (let i = page.sent.length - 1; i >= 0; i--) {
      const p = (page.sent[i] as { payload?: { projects?: { rows?: Array<{ key: string; project: string }> } } }).payload
      if (p && p.projects && Array.isArray(p.projects.rows)) return p.projects.rows.map((r) => [r.key, r.project])
    }
    return null
  }
  assert.deepEqual(shown(), [])
  const WORDS = 'Attribution switched to "project" — re-reading the transcripts.'
  const cold = coldStartLines(state)
  const logAt = state.log.length
  state.set('tokenPace.attribution', 'project')
  state.fireConfigChange(['tokenPace.attribution'])
  await waitColdStartLine(state, cold, 'the re-read for the attribution')
  const salt = String(host.ctx.globalState.get('tokenPace.projectSalt'))
  assert.match(salt, /^[0-9a-f]{32}$/)
  const { projectKeyOf } = require('../src/project') as typeof import('../src/project')
  const key = projectKeyOf(salt, SYN_SLUG)
  await waitFor('the pseudonym in the Projects table', () => (shown() ?? []).some(([k, l]) => k === key && l === `p:${key}`))
  await sleep(300)
  assert.equal(coldStartLines(state), cold + 1, 'one cold start')
  assert.equal(state.log.slice(logAt).filter((l) => l.message.includes(WORDS)).length, 1)
  const before = shown()
  assert.ok(before && before.length > 0)

  // project → session: one record shape — nothing is read again, and the page keeps its table.
  const cold2 = coldStartLines(state)
  const logAt2 = state.log.length
  state.set('tokenPace.attribution', 'session')
  state.fireConfigChange(['tokenPace.attribution'])
  await sleep(1000)
  assert.equal(coldStartLines(state), cold2, 'project → session read the transcripts again')
  assert.deepEqual(state.log.slice(logAt2).filter((l) => /re-reading the transcripts/.test(l.message)).map((l) => l.message), [])
  assert.deepEqual(shown(), before)
  assert.equal(host.ctx.globalState.get('tokenPace.projectSalt'), salt)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const snap = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  // One record shape: the snapshot states the setting its records were collected under (project, until a new record is
  // made under session) — never none, and the label table as it was.
  assert.ok(snap.attribution === 'project' || snap.attribution === 'session', String(snap.attribution))
  for (const [k] of before!) assert.ok(Object.prototype.hasOwnProperty.call(snap.projects ?? {}, k), `the label table lost ${k}`)
  assert.equal(JSON.stringify(snap.projects).includes('"name"'), false)
})

test('1.14 §3 A2 rule 4: a 1.13 snapshot (version 8) under session is read again, and the log says why once', async () => {
  const fx = makeFixture()
  const seeded = await seedSnapshot(fx, 8)
  // As 1.13 wrote it under session: version 8, no project on a bucket, a label on the cursors.
  const v8 = { ...seeded, version: 8, attribution: 'session' as const }
  fs.writeFileSync(fx.stateFile, JSON.stringify(v8))
  // The fake host's log starts anew with each activation (state.reset).
  const host = await activateHost(fx, REPO, { settings: { 'tokenPace.attribution': 'session' } })
  await waitOwnColdStart(state)
  const lines = state.log.filter((l) => l.message.includes('The per-project figures of 1.14 need one re-read of the transcripts.'))
  assert.equal(lines.length, 1)
  assert.ok(coldStartLines(state) > host.coldLinesAtStart)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const after = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  assert.equal(after.version, 9)
  assert.ok(after.buckets.every((b) => typeof b.project === 'string'))
  // Under none the same version 8 is read on as it stands — no line, the buckets kept.
  fs.writeFileSync(fx.stateFile, JSON.stringify({ ...seeded, version: 8 }))
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  assert.equal(state.log.some((l) => l.message.includes('The per-project figures of 1.14')), false)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

// 1.15 §3 A4 (P4, §0a.1, R-P4-114-closed-switch): the names switched while VS Code was closed.
test('1.15 §3 A4: names switched to basename while VS Code was closed re-read once at the next start — the log says so once, the names come back, the snapshot says basename and the start after it reads on; a 1.14 snapshot without the mode reads on (no names, no line); basename → hash while closed drops the names without a line; the running switch leaves nothing for the next start', async () => {
  const fx = makeFixture()
  addSyntheticProject(fx)
  const kept = new Map<string, unknown>()
  const WORDS = 'Project names were switched to "basename" while VS Code was closed — re-reading the transcripts.'
  const closedLines = (): number => state.log.filter((l) => l.message.includes(WORDS)).length
  const on = (names: 'hash' | 'basename'): Record<string, unknown> => ({ 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': names })
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const hasName = (snap: Snapshot): boolean => JSON.stringify(snap.projects ?? {}).includes('"name":"synthetic-project-123"')
  /** One activation under the names given, to its exit save: the snapshot it left and how often it logged the line. */
  const start = async (names: 'hash' | 'basename'): Promise<{ snap: Snapshot; lines: number }> => {
    await activateHost(fx, REPO, { globalState: kept, settings: on(names) })
    await waitOwnColdStart(state)
    const lines = closedLines()
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    return { snap: stored(), lines }
  }
  // Built under hash: the mode hash, no name.
  const first = await start('hash')
  assert.equal(first.snap.projectNames, 'hash')
  assert.equal(hasName(first.snap), false)
  assert.equal(first.lines, 0)
  // (a) basename while closed: the line once, the transcripts read again — the folder's name is in the table.
  const second = await start('basename')
  assert.equal(second.lines, 1)
  assert.equal(second.snap.projectNames, 'basename')
  assert.ok(hasName(second.snap), 'the re-read brought no name')
  // The start after it: read on, no line, the name kept.
  const third = await start('basename')
  assert.equal(third.lines, 0)
  assert.ok(hasName(third.snap))
  // (c) basename → hash while closed: no line, no re-read needed — the names dropped, the snapshot says hash.
  const fourth = await start('hash')
  assert.equal(fourth.lines, 0)
  assert.equal(fourth.snap.projectNames, 'hash')
  assert.equal(hasName(fourth.snap), false)
  // (b) a 1.14 snapshot — the same table without projectNames — under basename: read on as 1.14 does (§7a Q3), no line,
  // no name (it returns only with a main transcript's next line); the snapshot says basename from now on.
  const v114 = stored() as unknown as Record<string, unknown>
  delete v114.projectNames
  fs.writeFileSync(fx.stateFile, JSON.stringify(v114))
  const fifth = await start('basename')
  assert.equal(fifth.lines, 0)
  assert.equal(hasName(fifth.snap), false)
  assert.equal(fifth.snap.projectNames, 'basename')
  // (f) the running switch hash → basename re-reads once while open; its snapshot says basename, so the next start
  // reads on — one re-read, not two.
  await start('hash')
  await activateHost(fx, REPO, { globalState: kept, settings: on('hash') })
  await waitOwnColdStart(state)
  const cold = coldStartLines(state)
  state.set('tokenPace.showProjectNames', 'basename')
  state.fireConfigChange(['tokenPace.showProjectNames'])
  await waitColdStartLine(state, cold, 'the re-read for the names')
  assert.equal(closedLines(), 0)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  assert.equal(stored().projectNames, 'basename')
  assert.ok(hasName(stored()))
  const after = await start('basename')
  assert.equal(after.lines, 0)
  assert.ok(hasName(after.snap))
  // Under none: no mode in the snapshot.
  const none = await (async () => {
    await activateHost(fx, REPO, { globalState: kept })
    await waitOwnColdStart(state)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    return stored()
  })()
  assert.equal('projectNames' in none, false)
})

// 1.15 fix pass after Review 2 (F4): showProjectNames is a window's setting — a follower under basename reads its leader's
// table built under hash as it stands, never the empty aggregator of §3 A4's re-read verdict (a follower never scans).
test('1.15 fix pass after Review 2 (F4): a follower under basename restores its leader\'s snapshot built under hash with every bucket and no name, logs no re-read line and writes nothing; taking the lease over, it reads the transcripts again under the leader\'s rule and the names come back', async () => {
  const { LEASE_RENEW_MS } = require('../src/lease') as typeof import('../src/lease')
  const fx = makeFixture()
  addSyntheticProject(fx)
  const kept = new Map<string, unknown>()
  const on = (names: 'hash' | 'basename'): Record<string, unknown> => ({ 'tokenPace.attribution': 'project', 'tokenPace.showProjectNames': names })
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const hasName = (text: string): boolean => text.includes('synthetic-project-123')
  const storedName = (snap: Snapshot): boolean => JSON.stringify(snap.projects ?? {}).includes('"name":"synthetic-project-123"')
  const REREAD = /re-reading the transcripts/
  // The leader's snapshot, built under hash: the mode hash, no name; its tokens item and its document as the leader shows them.
  await activateHost(fx, REPO, { globalState: kept, settings: on('hash') })
  await waitOwnColdStart(state)
  const leaderTokens = state.textOf(TOKENS_ITEM)
  await state.execute('tokenPace.showUsageMarkdown')
  const leaderDoc = lastMarkdown()
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const written = fs.readFileSync(fx.stateFile, 'utf8')
  assert.equal(stored().projectNames, 'hash')
  assert.ok(stored().buckets.length > 0)
  assert.equal(storedName(stored()), false)
  assert.equal(hasName(leaderDoc), false)
  // Another window leads (a live record, our own pid, a foreign id); this one starts under basename.
  fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
  const intervals = holdIntervals()
  try {
    await activateHost(fx, REPO, { globalState: kept, settings: on('basename') })
    await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
    await sleep(300)
    // Every bucket of the leader's table: the same tokens item and the same Projects as the leader's, no name.
    assert.equal(state.textOf(TOKENS_ITEM), leaderTokens)
    await state.execute('tokenPace.showUsageMarkdown')
    const followerDoc = lastMarkdown()
    const projects = (doc: string): string => doc.slice(doc.indexOf('## Projects'), doc.indexOf('\n## ', doc.indexOf('## Projects') + 1))
    assert.ok(projects(leaderDoc).length > 20, leaderDoc)
    assert.equal(projects(followerDoc), projects(leaderDoc))
    assert.equal(hasName(followerDoc), false)
    // No re-read said and none made; nothing written (the activation began with an empty log).
    const lines = state.log.map((l) => l.message)
    assert.ok(lines.some((m) => m.includes('Role: single → follower')), lines.join('\n'))
    assert.equal(lines.some((m) => REREAD.test(m)), false, lines.join('\n'))
    assert.equal(lines.some((m) => m.startsWith('Cold start done')), false)
    assert.equal(fs.readFileSync(fx.stateFile, 'utf8'), written, 'a follower wrote the shared state')
    // A reload after the leader's next save: the same.
    fs.writeFileSync(fx.stateFile, written)
    await sleep(800)
    assert.equal(state.textOf(TOKENS_ITEM), leaderTokens)
    // The leader's window goes (its record expired): this one takes the lease over and, under its own basename, reads the
    // stored state by the leader's rule — every transcript again, the names with it.
    fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() - 1000 }))
    intervals.fire(LEASE_RENEW_MS)
    await waitFor('the leader role', () => state.logText().includes('Role: follower → leader'))
    // The re-read is the ingest's (its own debounce): the document asked for until it names the folder, at most 10 s.
    for (const deadline = Date.now() + 10_000; ;) {
      await state.execute('tokenPace.showUsageMarkdown')
      if (hasName(lastMarkdown())) break
      assert.ok(Date.now() < deadline, `the takeover brought no name: ${lastMarkdown()}`)
      await sleep(100)
    }
    // 2.1.2 C1 (audit A3-2): the ingest writes into the table as it reads, so a name is on the page before the ingest has
    // read every file; until it has, every save — the exit save too — writes the stored history it is to carry. Its end
    // is the carry line.
    await waitFor('the takeover\'s re-read to end', () => /Re-read: the stored history kept/.test(state.logText()))
    assert.equal(state.textOf(TOKENS_ITEM), leaderTokens)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    assert.equal(stored().projectNames, 'basename')
    assert.ok(storedName(stored()), 'the takeover brought no name')
  } finally {
    intervals.restore()
  }
})

// 2.0 §0a.5 (§0b.14: a follower is a world of its own): the downgrade guard in the follower's restore path.
test('2.0 §0a.5: a follower restores a snapshot a 1.15 build saved over a 2.0 one — Gemini cursors kept, no Gemini bucket — as written, says and writes nothing; taking the lease over, it reads the recordings again by the leader\'s rule and every Gemini figure comes back once', async () => {
  const { LEASE_RENEW_MS } = require('../src/lease') as typeof import('../src/lease')
  const fx = makeFixture()
  fs.cpSync(path.join(REPO, 'test', 'fixtures', 'gemini', 'gemini-dir'), fx.geminiDir, { recursive: true })
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const geminiRequests = (snap: Snapshot): number => snap.buckets.filter((b) => b.source === 'gemini').reduce((n, b) => n + b.requests, 0)
  const LINE = 'Stored state written by a build without Gemini CLI: its files are read again.'
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  const leaderTokens = state.textOf(TOKENS_ITEM)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const full = stored()
  assert.equal(geminiRequests(full), 6)
  assert.deepEqual(full.sources, ['claude', 'codex', 'gemini'])
  // A list a hand edit narrowed to Claude: a follower still shows every bucket as written — Codex's and Gemini's too.
  fs.writeFileSync(fx.stateFile, JSON.stringify({ ...full, sources: ['claude'] }))
  fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
  await activateHost(fx, REPO)
  await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
  await sleep(300)
  assert.equal(state.textOf(TOKENS_ITEM), leaderTokens)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  // What a 1.15 build saves after reading it: no provider list, the Gemini buckets and tool rows gone, the cursors kept.
  const old: Snapshot = { ...full, buckets: full.buckets.filter((b) => b.source !== 'gemini'), tools: (full.tools ?? []).filter((t) => t.source !== 'gemini') }
  delete old.sources
  assert.ok(Object.keys(old.cursors).some((k) => k.startsWith(fx.geminiDir)))
  const written = JSON.stringify(old)
  fs.writeFileSync(fx.stateFile, written)
  fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() + 120_000 }))
  const intervals = holdIntervals()
  try {
    await activateHost(fx, REPO)
    await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
    await sleep(300)
    // The follower drops nothing, reads nothing, writes nothing and says nothing of a re-read.
    assert.equal(state.logText().includes(LINE), false, state.logText())
    assert.doesNotMatch(state.logText(), /Cold start done/)
    assert.equal(fs.readFileSync(fx.stateFile, 'utf8'), written, 'a follower wrote the shared state')
    // The leader's window goes: this one takes the lease over and reads the stored state by the leader's rule.
    fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt: Date.now() - 1000 }))
    const ingests = state.logText().split('Ingest:').length
    intervals.fire(LEASE_RENEW_MS)
    await waitFor('the leader role', () => state.logText().includes('Role: follower → leader'))
    await waitFor('the re-read line', () => state.logText().includes(LINE))
    await waitFor('the takeover\'s ingest', () => state.logText().split('Ingest:').length > ingests)
    assert.equal(state.logText().split(LINE).length - 1, 1, 'the line is said once')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    // Every Gemini response once — read again, never twice — and the list written back.
    const back = stored()
    assert.equal(geminiRequests(back), 6)
    assert.deepEqual(back.sources, ['claude', 'codex', 'gemini'])
  } finally {
    intervals.restore()
  }
})

// 2.0 §3 C5 (R-R2-115-cold-scan-race): two cold scans in a row — the second cancels the first, and the first's answer,
// should it still arrive, is not applied.
test('2.0 §3 C5: a cold scan started while one reads cancels it — two switches in a row (none → project, then hash → basename) while the first switch\'s worker has not answered: that worker is terminated, its answer arrives last and is not applied — the table and the names are the second switch\'s, one "Cold start done" line, no fallback', async () => {
  const fx = makeFixture()
  addSyntheticProject(fx)
  const hasName = (text: string): boolean => text.includes('synthetic-project-123')
  // A gate before the real worker: each worker waits for its own go-file, then runs dist/scanWorker.js unchanged.
  const gate = tmpDir('tp-gated-worker')
  const wrapper = path.join(gate, 'gated-worker.js')
  fs.writeFileSync(wrapper, [
    "const { workerData } = require('worker_threads')",
    "const fs = require('fs')",
    "const path = require('path')",
    'const wait = setInterval(() => {',
    `  if (!fs.existsSync(path.join(${JSON.stringify(gate)}, 'go-' + workerData.gateIndex))) return`,
    '  clearInterval(wait)',
    '  require(workerData.gateReal)',
    '}, 5)',
    '',
  ].join('\n'))
  const go = (i: number): void => fs.writeFileSync(path.join(gate, `go-${i}`), '')
  type Threads = typeof import('worker_threads')
  const threads = require('worker_threads') as Threads
  const RealWorker = threads.Worker
  const made: Array<{ worker: InstanceType<Threads['Worker']>; terminated: number; answered: boolean }> = []
  /** The worker whose first terminate() comes too late: its answer is already on its way (the race of R-R2-115). */
  let late = -1
  class GatedWorker extends RealWorker {
    constructor(file: string | URL, options?: import('worker_threads').WorkerOptions) {
      const index = made.length
      super(wrapper, { ...options, workerData: { ...(options?.workerData as object), gateIndex: index, gateReal: String(file) } })
      const entry = { worker: this, terminated: 0, answered: false }
      made.push(entry)
      this.on('message', (m: { type?: unknown }) => { if (m?.type === 'done') entry.answered = true })
    }

    override terminate(): Promise<number> {
      const entry = made.find((m) => m.worker === this)
      if (entry) {
        entry.terminated++
        if (made.indexOf(entry) === late && entry.terminated === 1) return Promise.resolve(0)
      }
      return super.terminate()
    }
  }
  go(0)
  ;(threads as { Worker: unknown }).Worker = GatedWorker
  try {
    await activateHost(fx, REPO)
    await waitOwnColdStart(state)
    assert.equal(made.length, 1, 'the first start ran no worker')
    const tokens = state.textOf(TOKENS_ITEM)
    const cold = coldStartLines(state)
    const logAt = state.log.length
    // The first switch: none → project — a re-read in worker 1, which waits at its gate.
    late = 1
    state.set('tokenPace.attribution', 'project')
    state.fireConfigChange(['tokenPace.attribution'])
    await waitFor('the first switch\'s worker', () => made.length === 2)
    // The second switch while it waits: hash → basename — worker 2, and worker 1 is cancelled.
    state.set('tokenPace.showProjectNames', 'basename')
    state.fireConfigChange(['tokenPace.showProjectNames'])
    await waitFor('the second switch\'s worker', () => made.length === 3)
    assert.equal(made[1].terminated, 1, 'the newer scan did not cancel the one still reading')
    // The second answers first …
    go(2)
    await waitColdStartLine(state, cold, 'the second switch\'s cold start')
    // … and the first last: its table is of the switch before (no names) — the race's loser.
    go(1)
    await waitFor('the first switch\'s late answer', () => made[1].answered)
    await sleep(300)
    const after = state.log.slice(logAt).map((l) => l.message)
    assert.equal(coldStartLines(state), cold + 1, `the superseded scan's answer was applied too:\n${after.join('\n')}`)
    assert.equal(after.filter((m) => m === 'Cold start: a newer scan replaces the one still reading.').length, 1, after.join('\n'))
    assert.equal(after.some((m) => /falling back to the main thread|Cold start in the worker failed/.test(m)), false, after.join('\n'))
    // The names are the second switch's: the folder's name is in the document and the tokens are all there.
    await state.execute('tokenPace.showUsageMarkdown')
    assert.ok(hasName(lastMarkdown()), `the late answer emptied the table or took its names: ${lastMarkdown()}`)
    assert.equal(state.textOf(TOKENS_ITEM), tokens)
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    const snap = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
    assert.equal(snap.projectNames, 'basename')
    assert.ok(JSON.stringify(snap.projects ?? {}).includes('"name":"synthetic-project-123"'))
  } finally {
    (threads as { Worker: unknown }).Worker = RealWorker
    // A worker a failing assertion left waiting at its gate would keep the run from ending.
    for (const m of made) void RealWorker.prototype.terminate.call(m.worker)
  }
})

// 2.0 fix pass (Review 3 F1, F2): the real cancel — a newer scan terminates a worker that has not come online yet, which
// Node 22 exits with code 0 and no answer. The cancelled run must settle (F1), land in the catch and fall back to nothing
// (F2: the catch's newest() guard), leave the scanning flag to the newer scan (F2: the finally's guard), and bootstrap — the
// superseded caller — must go on only after the newer scan (F2: the wait loop). Every wait is bounded: today's handler
// (no reject on code 0) fails the test at its deadline instead of hanging the run.
test('2.0 fix pass (Review 3 F1, F2): an attribution switch at the first start\'s birth cancels a worker not yet online (exit code 0, no answer) — the cancelled run settles in the catch without a fallback and leaves the scanning flag set; bootstrap waits for the newer scan, then disposes its progress item, saves and reaches the first quota tick — one "Cold start done", no fallback line', async () => {
  const fx = makeFixture()
  addSyntheticProject(fx)
  const gate = tmpDir('tp-gated-worker')
  const wrapper = path.join(gate, 'gated-worker.js')
  fs.writeFileSync(wrapper, [
    "const { workerData } = require('worker_threads')",
    "const fs = require('fs')",
    "const path = require('path')",
    'const wait = setInterval(() => {',
    `  if (!fs.existsSync(path.join(${JSON.stringify(gate)}, 'go-' + workerData.gateIndex))) return`,
    '  clearInterval(wait)',
    '  require(workerData.gateReal)',
    '}, 5)',
    '',
  ].join('\n'))
  const go = (i: number): void => fs.writeFileSync(path.join(gate, `go-${i}`), '')
  type Threads = typeof import('worker_threads')
  const threads = require('worker_threads') as Threads
  const RealWorker = threads.Worker
  interface Made { worker: InstanceType<Threads['Worker']>; online: boolean; onlineAtTerminate: boolean | null; exitCode: number | null; answered: boolean }
  const made: Made[] = []
  class GatedWorker extends RealWorker {
    constructor(file: string | URL, options?: import('worker_threads').WorkerOptions) {
      const index = made.length
      super(wrapper, { ...options, workerData: { ...(options?.workerData as object), gateIndex: index, gateReal: String(file) } })
      const entry: Made = { worker: this, online: false, onlineAtTerminate: null, exitCode: null, answered: false }
      made.push(entry)
      this.on('online', () => { entry.online = true })
      this.on('exit', (code: number) => { entry.exitCode = code })
      this.on('message', (m: { type?: unknown }) => { if (m?.type === 'done') entry.answered = true })
      // The first start's worker: the switch comes at once — runWorker has kept it by then, the thread is not online.
      if (index === 0) {
        setImmediate(() => {
          state.set('tokenPace.attribution', 'project')
          state.fireConfigChange(['tokenPace.attribution'])
        })
      }
    }

    override terminate(): Promise<number> {
      const entry = made.find((m) => m.worker === this)
      if (entry && entry.onlineAtTerminate === null) entry.onlineAtTerminate = entry.online
      return super.terminate()
    }
  }
  const SCAN_ITEM = 'tokenPace.scan'
  const FALLBACK = /falling back to the main thread|Cold start in the worker failed|The fallback failed too/
  const quotaLines = (): number => state.log.filter((l) => l.message.startsWith('Quota claude:')).length
  ;(threads as { Worker: unknown }).Worker = GatedWorker
  try {
    const host = await activateHost(fx, REPO)
    await waitFor('the switch\'s worker', () => made.length === 2, 10_000)
    await waitFor('the first start\'s worker to exit', () => made[0].exitCode !== null, 10_000)
    // The window Review 3 measured: terminated before it came online, Node exits the worker with code 0 and no answer.
    assert.deepEqual([made[0].onlineAtTerminate, made[0].exitCode, made[0].answered], [false, 0, false])
    // The cancelled run has settled; the newer scan still waits at its gate.
    await sleep(300)
    const during = state.log.map((l) => l.message)
    assert.equal(during.filter((m) => m === 'Cold start: a newer scan replaces the one still reading.').length, 1, during.join('\n'))
    // F2 — the catch's `if (!newest()) return`: a cancelled run falls back to nothing.
    assert.equal(during.some((m) => FALLBACK.test(m)), false, `the cancelled run fell back to the main thread:\n${during.join('\n')}`)
    // F2 — the wait loop: bootstrap, the superseded caller, goes on only after the newer scan.
    assert.ok(state.textOf(SCAN_ITEM) !== undefined, 'bootstrap went on before the newer scan: its progress item is gone')
    assert.equal(fs.existsSync(fx.stateFile), false, 'bootstrap saved before the newer scan')
    assert.equal(quotaLines(), 0, 'bootstrap ticked the quota before the newer scan')
    assert.equal(coldStartLines(state), host.coldLinesAtStart)
    // F2 — the finally's `if (newest())`: the cancelled run leaves the flag to the scan still reading.
    await state.execute('tokenPace.copyDiagnostics')
    assert.match(state.clipboard[state.clipboard.length - 1] ?? '', /yes — some figures below cover only part of the sources/, 'the cancelled run cleared the scanning flag of the scan still reading')
    // The newer scan answers: bootstrap goes on — F1: with a run left pending it never would.
    go(1)
    await waitFor('bootstrap to go on (its progress item disposed)', () => state.textOf(SCAN_ITEM) === undefined, 10_000)
    await waitFor('the first quota tick', () => quotaLines() > 0, 10_000)
    await waitFor('bootstrap\'s save', () => fs.existsSync(fx.stateFile), 10_000)
    await waitOwnColdStart(state)
    const after = state.log.map((l) => l.message)
    assert.equal(coldStartLines(state), host.coldLinesAtStart + 1, after.join('\n'))
    assert.equal(after.some((m) => FALLBACK.test(m)), false, after.join('\n'))
    assert.equal(made.length, 2, 'a third worker ran')
    assert.equal(made[1].answered, true)
    await state.execute('tokenPace.copyDiagnostics')
    assert.match(state.clipboard[state.clipboard.length - 1] ?? '', /^PARTIAL_DATA +no$/m, 'the scanning flag outlived the newer scan')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    const snap = JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
    assert.equal(snap.attribution, 'project')
  } finally {
    (threads as { Worker: unknown }).Worker = RealWorker
    for (const m of made) void RealWorker.prototype.terminate.call(m.worker)
  }
})

// 2.1 §3 A2 (R-R3-200-progress-after-cancel): the first start's progress item follows the scan that is reading. A
// scripted worker stands in for dist/scanWorker.js: it posts the messages the test hands it, one file per message, in
// order — so which scan reports what, and when, is the test's. The first start's worker's first terminate() is held
// back (its message posted before the cancel still arrives, as Node delivers it — 2.0 §3 C5's note). Every wait is
// bounded at 10 s; every worker is terminated in the finally.
async function progressFollowsTheNewestScan(language: 'en' | 'ar'): Promise<void> {
  const i18n = require('../src/i18n') as typeof import('../src/i18n')
  const bidi = require('../src/bidi') as typeof import('../src/bidi')
  const fx = makeFixture()
  const gate = tmpDir('tp-scripted-worker')
  const wrapper = path.join(gate, 'scripted-worker.js')
  fs.writeFileSync(wrapper, [
    "const { parentPort, workerData } = require('worker_threads')",
    "const fs = require('fs')",
    "const path = require('path')",
    'let k = 0',
    'const wait = setInterval(() => {',
    `  const file = path.join(${JSON.stringify(gate)}, 'msg-' + workerData.gateIndex + '-' + k)`,
    '  if (!fs.existsSync(file)) return',
    '  k++',
    "  const m = JSON.parse(fs.readFileSync(file, 'utf8'))",
    "  if (m.type !== 'answer') { parentPort.postMessage(m); return }",
    '  clearInterval(wait)',
    "  parentPort.postMessage({ type: 'done', snapshot: workerData.snapshot })",
    '}, 5)',
    '',
  ].join('\n'))
  const sent = new Map<number, number>()
  /** Hands worker `i` its next message — written aside and renamed, so the worker never reads half a file. */
  const send = (i: number, m: { type: 'progress'; done: number; total: number } | { type: 'answer' }): void => {
    const k = sent.get(i) ?? 0
    sent.set(i, k + 1)
    const file = path.join(gate, `msg-${i}-${k}`)
    fs.writeFileSync(`${file}.part`, JSON.stringify(m))
    fs.renameSync(`${file}.part`, file)
  }
  type Threads = typeof import('worker_threads')
  const threads = require('worker_threads') as Threads
  const RealWorker = threads.Worker
  interface Made { worker: InstanceType<Threads['Worker']>; terminated: number; got: Array<{ type?: unknown; done?: unknown }>; exited: boolean }
  const made: Made[] = []
  class ScriptedWorker extends RealWorker {
    constructor(_file: string | URL, options?: import('worker_threads').WorkerOptions) {
      const index = made.length
      super(wrapper, { ...options, workerData: { ...(options?.workerData as object), gateIndex: index } })
      const entry: Made = { worker: this, terminated: 0, got: [], exited: false }
      made.push(entry)
      // Before runWorker's own listener: once a message is recorded here, the host has handled it too.
      this.on('message', (m: { type?: unknown; done?: unknown }) => { entry.got.push(m) })
      this.on('exit', () => { entry.exited = true })
    }

    override terminate(): Promise<number> {
      const entry = made.find((m) => m.worker === this)
      if (entry) {
        entry.terminated++
        // The first start's worker: the cancel comes, its thread runs on a moment — the message it posts still arrives.
        if (made.indexOf(entry) === 0 && entry.terminated === 1) return Promise.resolve(0)
      }
      return super.terminate()
    }
  }
  const SCAN_ITEM = 'tokenPace.scan'
  const scanSets = (): Array<(typeof state.itemSets)[number]> => state.itemSets.filter((x) => x.id === SCAN_ITEM)
  const tips = (): string[] => scanSets().filter((x) => x.field === 'tooltip').map((x) => bidi.stripBidi(String(x.value)))
  const lastTip = (): string | undefined => { const all = tips(); return all[all.length - 1] }
  const tip = (done: number, total: number): string => i18n.t('{0} of {1} files', done, total)
  const arrived = (i: number, done: number): boolean => made[i].got.some((m) => m.type === 'progress' && m.done === done)
  const settings: Record<string, unknown> = language === 'ar' ? { 'tokenPace.language': 'ar' } : {}
  ;(threads as { Worker: unknown }).Worker = ScriptedWorker
  try {
    await activateHost(fx, REPO, { settings })
    assert.equal(i18n.dir(), language === 'ar' ? 'rtl' : 'ltr')
    await waitFor('the first start\'s worker', () => made.length === 1, 10_000)
    // The first start's scan: 3 of its 10 files.
    send(0, { type: 'progress', done: 3, total: 10 })
    await waitFor('"3 of 10 files"', () => lastTip() === tip(3, 10), 10_000)
    // The attribution switch while it reads: a newer scan, every file from nothing, cancels it.
    state.set('tokenPace.attribution', 'project')
    state.fireConfigChange(['tokenPace.attribution'])
    await waitFor('the switch\'s worker', () => made.length === 2, 10_000)
    assert.equal(made[0].terminated, 1, 'the newer scan did not cancel the first start\'s')
    send(1, { type: 'progress', done: 1, total: 12 })
    await waitFor('the newer scan\'s "1 of 12 files" on the first start\'s item', () => lastTip() === tip(1, 12), 10_000)
      .catch(() => assert.fail(`the item does not follow the newer scan: ${JSON.stringify(tips())}`))
    // The cancelled worker's message, posted before its end, arrives after the newer scan's: dropped.
    send(0, { type: 'progress', done: 4, total: 10 })
    await waitFor('the cancelled worker\'s late message', () => arrived(0, 4), 10_000)
    await sleep(50)
    assert.equal(tips().includes(tip(4, 10)), false, `a cancelled scan wrote the item: ${JSON.stringify(tips())}`)
    send(1, { type: 'progress', done: 6, total: 12 })
    await waitFor('"6 of 12 files"', () => lastTip() === tip(6, 12), 10_000)
    await RealWorker.prototype.terminate.call(made[0].worker)
    await waitFor('the first start\'s worker to exit', () => made[0].exited, 10_000)
    // The newer scan answers: bootstrap goes on, its item goes, it saves.
    send(1, { type: 'answer' })
    await waitFor('bootstrap\'s progress item disposed', () => state.textOf(SCAN_ITEM) === undefined, 10_000)
    await waitFor('bootstrap\'s save', () => fs.existsSync(fx.stateFile), 10_000)
    assert.deepEqual(tips(), [tip(3, 10), tip(1, 12), tip(6, 12)])
    if (language === 'en') assert.deepEqual(tips(), ['3 of 10 files', '1 of 12 files', '6 of 12 files'])
    // 1.13 A3 rules 1, 4, 6: the tooltip isolated in a right-to-left language, the accessible name without a mark.
    const tooltips = scanSets().filter((x) => x.field === 'tooltip').map((x) => String(x.value))
    const labels = scanSets().filter((x) => x.field === 'accessibilityInformation').map((x) => String((x.value as { label?: string })?.label ?? ''))
    if (language === 'ar') {
      assert.deepEqual(tooltips, [tip(3, 10), tip(1, 12), tip(6, 12)].map((s) => bidi.isolate(s)))
      assert.equal(tooltips.every((s) => s.codePointAt(0) === 0x2067), true, JSON.stringify(tooltips))
      const scanText = `$(sync~spin) ${i18n.t('Reading token history…')}`
      assert.deepEqual(labels, [bidi.itemAriaLabel(scanText), ...[tip(3, 10), tip(1, 12), tip(6, 12)].map((s) => bidi.itemAriaLabel(scanText, s))])
      for (const l of labels) assert.doesNotMatch(l, bidi.BIDI_CONTROLS)
    } else {
      assert.deepEqual(tooltips, ['3 of 10 files', '1 of 12 files', '6 of 12 files'])
      assert.deepEqual(labels, [])
    }
    // After bootstrap's finally: a later switch's scan has no item to write to — nothing written, nothing thrown.
    const setsBefore = scanSets().length
    const cold = coldStartLines(state)
    state.set('tokenPace.showProjectNames', 'basename')
    state.fireConfigChange(['tokenPace.showProjectNames'])
    await waitFor('the later switch\'s worker', () => made.length === 3, 10_000)
    send(2, { type: 'progress', done: 2, total: 5 })
    await waitFor('the later scan\'s message', () => arrived(2, 2), 10_000)
    send(2, { type: 'answer' })
    await waitColdStartLine(state, cold, 'the later switch\'s cold start')
    assert.equal(scanSets().length, setsBefore, `a scan after bootstrap wrote the disposed item: ${JSON.stringify(scanSets().slice(setsBefore))}`)
    const logged = state.log.map((l) => l.message)
    assert.equal(logged.some((m) => /falling back to the main thread|Cold start in the worker failed|The fallback failed too/.test(m)), false, logged.join('\n'))
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
  } finally {
    (threads as { Worker: unknown }).Worker = RealWorker
    for (const m of made) void RealWorker.prototype.terminate.call(m.worker)
    if (language === 'ar') {
      const { setBundle, setDir, setLang, setLocale } = i18n
      setBundle(undefined)
      setLocale(undefined)
      setLang(undefined)
      setDir(undefined)
    }
  }
}

test('2.1 §3 A2: while the first start waits, an attribution switch\'s scan reports to its progress item and the cancelled scan never does — the tooltip runs "3 of 10 files", "1 of 12 files", "6 of 12 files" and never shows the cancelled worker\'s late "4 of 10 files"; after bootstrap a later switch\'s scan writes to no item and nothing is thrown', async () => {
  await progressFollowsTheNewestScan('en')
})

test('2.1 §3 A2 under ar (1.13 A3 rules 1, 4, 6): the newer scan\'s figures on the first start\'s item — the tooltip isolated, the accessible name without a mark — and none of the cancelled scan\'s', async () => {
  await progressFollowsTheNewestScan('ar')
})

// 2.0 §3 C7 (R-FP-115-follower-1-14-line): `attribution` is a window's setting — a follower under project reads a leader's
// table built under none (or a 1.13 one) as it stands, and the 1.14 line is the leader's to say.
test('2.0 §3 C7: a follower under project restoring its leader\'s snapshot built under none — and a 1.13 one (version 8) — shows every bucket as the leader does, logs no 1.14 line and writes nothing; taking the lease over, it reads the transcripts again once and the new leader says the 1.14 line once', async () => {
  const { LEASE_RENEW_MS } = require('../src/lease') as typeof import('../src/lease')
  const fx = makeFixture()
  addSyntheticProject(fx)
  const LINE = 'The per-project figures of 1.14 need one re-read of the transcripts.'
  const lines = (): number => state.log.filter((l) => l.message === LINE).length
  const stored = (): Snapshot => JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  const leads = (expiresAt: number): void => fs.writeFileSync(fx.leaderFile, JSON.stringify({ pid: process.pid, id: 'another-window-0123456789abcdef', expiresAt }))
  const PROJECT = { 'tokenPace.attribution': 'project' }
  // The leader's table under none: every bucket, no project, no record.
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  const leaderTokens = state.textOf(TOKENS_ITEM)
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const none = stored()
  assert.equal(none.attribution ?? 'none', 'none')
  assert.ok(none.buckets.length > 0)
  const noneText = fs.readFileSync(fx.stateFile, 'utf8')
  // (a) A follower under project: the leader's buckets as they stand — never the empty aggregator of the re-read verdict.
  leads(Date.now() + 120_000)
  await activateHost(fx, REPO, { settings: PROJECT })
  await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
  await sleep(300)
  assert.equal(state.textOf(TOKENS_ITEM), leaderTokens, 'the follower shows another table than its leader\'s')
  assert.equal(lines(), 0)
  assert.doesNotMatch(state.logText(), /Cold start done|re-reading the transcripts/)
  assert.equal(fs.readFileSync(fx.stateFile, 'utf8'), noneText, 'a follower wrote the shared state')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  // (b) A 1.13 snapshot (version 8, under session): the same — and the line the leader says at its start, the follower not.
  const v8Text = JSON.stringify({ ...none, version: 8, attribution: 'session' })
  fs.writeFileSync(fx.stateFile, v8Text)
  leads(Date.now() + 120_000)
  const intervals = holdIntervals()
  try {
    await activateHost(fx, REPO, { settings: PROJECT })
    await waitFor('the follower role', () => state.logText().includes('Role: single → follower'))
    await sleep(300)
    assert.equal(state.textOf(TOKENS_ITEM), leaderTokens, 'the follower shows another table than the 1.13 snapshot\'s')
    assert.equal(lines(), 0, 'a follower said the 1.14 line')
    assert.doesNotMatch(state.logText(), /Cold start done/)
    assert.equal(fs.readFileSync(fx.stateFile, 'utf8'), v8Text, 'a follower wrote the shared state')
    // The leader's window goes: this one takes the lease over, says the line once and reads the transcripts again.
    leads(Date.now() - 1000)
    const ingests = state.logText().split('Ingest:').length
    intervals.fire(LEASE_RENEW_MS)
    await waitFor('the leader role', () => state.logText().includes('Role: follower → leader'))
    await waitFor('the 1.14 line', () => lines() > 0)
    await waitFor('the takeover\'s ingest', () => state.logText().split('Ingest:').length > ingests)
    await waitFor('the re-read\'s figure', () => state.textOf(TOKENS_ITEM) === leaderTokens)
    assert.equal(lines(), 1, 'the line is said once')
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
    const back = stored()
    assert.equal(back.version, STATE_VERSION)
    assert.equal(back.attribution, 'project')
    assert.ok(back.buckets.length > 0 && back.buckets.every((b) => typeof b.project === 'string'), 'the re-read put no project on a bucket')
  } finally {
    intervals.restore()
  }
})

test('2.0 §3 B11: rootsCheck names a provider\'s transcript roots only in the test mode — the smoke test\'s question; in a normal window, and for an id outside the registry, an empty list', async () => {
  const fx = makeFixture()
  const host = await activateHost(fx, REPO)
  assert.deepEqual(host.api.rootsCheck('gemini'), [])
  assert.deepEqual(host.api.rootsCheck('claude'), [])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
  const test = await activateHost(fx, REPO, { extensionMode: 3 })
  assert.deepEqual(test.api.rootsCheck('gemini'), [path.join(fx.geminiDir, 'tmp')])
  assert.ok(test.api.rootsCheck('claude').length > 0)
  assert.deepEqual(test.api.rootsCheck('copilot'), [])
  assert.deepEqual(test.api.rootsCheck('__proto__'), [])
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

test('1.14 (after P7, the lead): Copy Usage Summary says what the clipboard carries — model names alone under attribution none, model names and project labels with attribution on under either names mode; the words follow the setting without a reload', async () => {
  const fx = makeFixture()
  addSyntheticProject(fx)
  await activateHost(fx, REPO, { settings: { 'tokenPace.attribution': 'project', ...PROJECT_SECTIONS } })
  await waitOwnColdStart(state)
  const said = (): string => state.messages[state.messages.length - 1]?.text ?? ''
  const ON = 'Token Pace: usage summary copied as markdown (model names and project labels included).'
  const OFF = 'Token Pace: usage summary copied as markdown (model names included).'
  await state.execute('tokenPace.copySummary')
  assert.equal(said(), ON)
  state.set('tokenPace.showProjectNames', 'basename')
  state.fireConfigChange(['tokenPace.showProjectNames'])
  await sleep(300)
  await state.execute('tokenPace.copySummary')
  assert.equal(said(), ON, 'basename: the labels are names, still project labels')
  state.set('tokenPace.attribution', 'none')
  state.fireConfigChange(['tokenPace.attribution'])
  await sleep(300)
  await state.execute('tokenPace.copySummary')
  assert.equal(said(), OFF, 'under none the summary carries no project — the old sentence')
  assert.ok(state.clipboard.length >= 3, 'the summary was not copied each time')
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})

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
    // poll with a granted consent: no question, the fetch as before. 2.1.2 (pinned and changed): Codex's list here leaves out
    // poll, and 2.1.2 C2 (audit A2-2) says so in one message — the only one.
    host = await activateHost(makeFixture(), REPO, { settings: { ...settings, 'tokenPace.quotaSource': 'poll' }, globalState: new Map([['networkConsent', 'granted']]) })
    await waitOwnColdStart(state, 'the cold scan')
    shown = state.messages.length
    forced.length = 0
    await state.execute('tokenPace.refreshQuota')
    await settle()
    assert.deepEqual(state.messages.slice(shown).map((m) => m.text),
      ['Token Pace makes no fetch of its own while tokenPace.codexQuotaSources leaves out “poll”. Add “poll” to it to fetch from the provider.'])
    assert.deepEqual(forced, [[true, null]])
    assert.deepEqual(disposeAll(LIVE.pop()!), [])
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

// 2.1.2 C3 (audit R-3): the carry branches no test held — the timed save while a carry waits, a follower's dropped
// carry, and the worker-failure fallback's carry.
/** extension.ts's SAVE_MS — the interval of the timed save. */
const TIMED_SAVE_MS = 5000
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
