// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The wiring test's fake host and its helpers (2.1.3 review round 3 R9-2): test/extension.test.ts and its parts
 * extension.part2–part4.test.ts import them from here. Each part is a test file of its own, so each runs in a process
 * of its own with a fake host of its own — the four run beside each other, and an activation of one part never meets
 * another part's. Each part calls `wiringEnvironment()` at its top.
 */

import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { after, before } from 'node:test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  agentResultLine, agentToolUseLine, claudeLine, codexMeta, codexTaskStarted, codexTokenCount, codexTurnContext, iso,
  journalLine, metaJson, snakeRateLimits, tmpDir,
} from '../fixtures/helpers'
import {
  createFakeContext, createFakeVscode, disposeAll, FakeExtensionContext, FakeVscodeState, installVscodeStub,
} from './fakeVscode'
// Shapes and constants only: agentTree.ts imports nothing, so loading it early reads no setting.
import { TreeNode } from '../../src/agentTree'
// Type-only, so the bundle still requires `../src/extension` lazily — see `activateHost`, and
// `lazy` for the modules below it.
import type { TokenPaceApi } from '../../src/extension'
import { Snapshot } from '../../src/types'

/** Never a real key: the string is asserted *absent* from every output this test reads. */
export const FAKE_TOKEN = 'sk-ant-oat01-SYNTHETIC-TEST-TOKEN-0000000000000000'

/** One instant for every synthetic record, so both scan paths produce identical buckets. */
export const T = Date.now()

export const CLAUDE_SESSION_ITEM = 'tokenPace.quota.claude.session.300'
export const CLAUDE_WEEK_ITEM = 'tokenPace.quota.claude.weekly_all.10080'
export const CODEX_ITEM = 'tokenPace.quota.codex.codex.300'
export const TOKENS_ITEM = 'tokenPace.tokens'
export const CONTEXT_ITEM = 'tokenPace.context'
export const BUDGET_ITEM = 'tokenPace.budget'

/**
 * Σ of the synthetic transcripts, by the same rule `billable()` applies:
 * Claude counts input + cache write + output, Codex counts the uncached input instead.
 */
export const EXPECTED_BILLABLE = (130 + 50 + 30) + (60 + 10 + 5) + ((200 - 50) + 40)

export interface Fixture {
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

export function findRepoRoot(start: string): string {
  let dir = start
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'build.mjs')) && fs.existsSync(path.join(dir, 'package.json'))) return dir
    const up = path.dirname(dir)
    if (up === dir) break
    dir = up
  }
  throw new Error(`no repository root above ${start}`)
}

export const REPO = findRepoRoot(__dirname)

/**
 * 2.1.3 review round 3 R9-1: moves every ISO stamp (`2026-09-30T12:00:05.000Z`) in the files of a copied Gemini fixture
 * by `shiftMs` (a whole number of hours, so no reply changes its hour), in place. The file names keep their dates: the
 * reader takes a reply's time from its stamp, not from the name.
 */
export function redateGeminiFixture(dir: string, shiftMs: number): void {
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

export function makeFixture(): Fixture {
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

export function settingsOf(fx: Fixture): Record<string, unknown> {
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

export interface Extension {
  activate(context: unknown): Promise<TokenPaceApi>
  deactivate(): void
}

export interface Host {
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
 * One fake host for the whole process — each part of the wiring test is a process of its own (2.1.3 R9-2).
 *
 * The bundle evaluates `require('vscode')` when `src/extension` is first loaded and keeps
 * the module object, so a later test cannot be handed a different one — every activation
 * shares this host and starts from `state.reset()`.
 */
export const HOST = createFakeVscode()
installVscodeStub(HOST.api)
export const state = HOST.state

/** Contexts whose subscriptions are still armed, newest last. */
export const LIVE: FakeExtensionContext[] = []

/**
 * Activates the extension against the fake host.
 *
 * `../src/extension` is required lazily and only after the stub is in place: a static
 * import at the top of this file would pull `vscode` in before any test could run.
 */
export interface ActivateOptions {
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

export async function activateHost(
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
  const ext = require('../../src/extension') as Extension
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
export function releaseAll(): void {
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
export const REAL_TIMERS = {
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  setInterval: globalThis.setInterval.bind(globalThis),
  clearInterval: globalThis.clearInterval.bind(globalThis),
}

export async function waitFor(what: string, ok: () => boolean, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms
  for (;;) {
    if (ok()) return
    // The end of the host's log says what happened instead — a CI runner's failure leaves nothing else to read.
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}; the log ends:\n${state.logText().split('\n').slice(-12).join('\n')}`)
    await new Promise((r) => REAL_TIMERS.setTimeout(r, 20))
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => REAL_TIMERS.setTimeout(r, ms))

/** How many "Cold start done" lines the shared log holds now. */
export function coldStartLines(s: FakeVscodeState): number {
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
export async function waitOwnColdStart(s: FakeVscodeState, what = 'the cold start'): Promise<void> {
  await waitFor(what, () => (s.textOf(TOKENS_ITEM) ?? '').startsWith('Σ'))
}

/**
 * 1.7 D-C: the same wait for an activation whose settings hide the tokens item — a "Cold start
 * done" line beyond the ones the log held when it began (`Host.coldLinesAtStart`). Sound because a
 * disposed activation writes none after `dispose` (the guard in `coldScan`, proven by the test
 * "a cold scan whose worker answers after the window has gone …" below).
 */
export async function waitColdStartLine(s: FakeVscodeState, since: number, what = 'the cold start'): Promise<void> {
  await waitFor(what, () => coldStartLines(s) > since)
}

/** One timer the probe saw armed. */
export interface ProbedTimer {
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
export function probeTimers(): { disposed(): void; timers(): ProbedTimer[]; restore(): void } {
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
export function lastMarkdown(): string {
  const doc = state.documents[state.documents.length - 1]
  assert.ok(doc, 'no usage document was opened')
  return doc.text
}

/**
 * The dashboard's own message channel: the provider the extension registered, resolved
 * against a fake webview view, so a test can send exactly what the page would send.
 */
export function dashboardPost(): (m: unknown) => void {
  return openDashboard().post
}

/** The same fake view, and everything the provider posted to it, oldest first. */
export function openDashboard(): { post: (m: unknown) => void; sent: unknown[] } {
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
export function bucketFingerprint(file: string): string[] {
  return fingerprintOf(JSON.parse(fs.readFileSync(file, 'utf8')) as Snapshot)
}

export function fingerprintOf(snap: Snapshot): string[] {
  return (snap.buckets as unknown as Array<Record<string, unknown>>)
    .map((b) => ['source', 'model', 'isSub', 'input', 'cacheWrite', 'cacheRead', 'output', 'requests']
      .map((k) => `${k}=${String(b[k])}`).join(' '))
    .sort()
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

export const SAVED_ENV: Record<string, string | undefined> = {}
export const ENV_KEYS = ['HOME', 'USERPROFILE', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'CLAUDE_SECURESTORAGE_CONFIG_DIR']

export let fixture: Fixture

/** The same fixture with both transcript roots removed: nothing to read anywhere. */
export function makeEmptyFixture(): Fixture {
  const fx = makeFixture()
  fs.rmSync(fx.claudeRoot, { recursive: true, force: true })
  fs.rmSync(fx.codexRoot, { recursive: true, force: true })
  return fx
}

/**
 * 1.9 A2: an extension folder of its own for the language tests — `l10n/` with the bundles a test
 * names (a synthetic French one, the repository's German one), `dist/` the repository's, so the
 * cold scan runs in its worker as it does from the repository.
 */
export function languageFolder(bundles: Record<string, string>): string {
  const dir = tmpDir('tp-ext-l10n')
  fs.mkdirSync(path.join(dir, 'l10n'), { recursive: true })
  for (const [id, text] of Object.entries(bundles)) fs.writeFileSync(path.join(dir, 'l10n', `bundle.l10n.${id}.json`), text)
  fs.symlinkSync(path.join(REPO, 'dist'), path.join(dir, 'dist'), 'dir')
  return dir
}

/** Counts the calls of one prototype method from `mark()` on; `restore()` puts the method back. */
export function spyMethod(proto: Record<string, unknown>, name: string): { count(): number; restore(): void } {
  const real = proto[name] as (...args: unknown[]) => unknown
  let calls = 0
  proto[name] = function (this: unknown, ...args: unknown[]): unknown {
    calls++
    return real.apply(this, args)
  }
  return { count: () => calls, restore: () => { proto[name] = real } }
}

/**
 * 1.13 A3 rule 9 (c): a text VS Code draws, as the door must have made it — its leading `$(icon)` tokens, RLI (never FSI),
 * …, PDI — or, without a word, as it was; the problems.
 */
export function drawnIsolated(s: unknown, what: string): string[] {
  const bidi = require('../../src/bidi') as typeof import('../../src/bidi')
  if (typeof s !== 'string' || s === '') return []
  return s.split('\n').flatMap((line, i) => {
    const icons = /^(?:\$\([\w~-]+\)[  ]*)*/u.exec(line)?.[0] ?? ''
    const rest = line.slice(icons.length)
    if (!/\p{L}/u.test(bidi.stripBidi(rest).replace(/\$\([\w~-]+\)/g, ''))) return []
    return rest.codePointAt(0) === 0x2067 && rest.endsWith(bidi.PDI) ? [] : [`${what} line ${i + 1}: ${JSON.stringify(line)}`]
  })
}

/**
 * 1.9 §0a.3: every `update` of `tokenPace.language` on the fake configuration — key, value and target —
 * and, while `fail` holds an error, the write VS Code would refuse. Every other write goes through as before.
 */
export function recordLanguageWrites(): { writes: Array<[string, unknown, unknown]>; fail(err: Error | null): void; restore(): void } {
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

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// ---------------------------------------------------------------------------
// The Agents section: the hot-directory poll, the one-time replay, a follower
// ---------------------------------------------------------------------------

/**
 * The modules below the extension, loaded the way the extension itself is: lazily, once
 * `before` has moved the home directory. Loading discover.ts configures the default roots from
 * `os.homedir()`, and this file never lets that be the developer's own.
 */
export function lazy(): {
  ext: typeof import('../../src/extension')
  scan: typeof import('../../src/scan')
  agg: typeof import('../../src/agg')
  discover: typeof import('../../src/discover')
} {
  return {
    ext: require('../../src/extension'),
    scan: require('../../src/scan'),
    agg: require('../../src/agg'),
    discover: require('../../src/discover'),
  }
}

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE

/** Session ids in the shape Claude Code writes them, and two workflow runs. */
export const ACTIVE = 'a0a0a0a0-1111-4111-8111-000000000001'
export const IDLE = 'b0b0b0b0-2222-4222-8222-000000000002'
export const RUN = 'wf_c0ffee00-3333-4333'
export const RUN2 = 'wf_d0d0d0d0-4444-4444'

export function writeLines(file: string, lines: string[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, lines.map((l) => `${l}\n`).join(''))
}

export function appendLine(file: string, line: string): void {
  fs.appendFileSync(file, `${line}\n`)
}

export function sidecarOf(file: string): string {
  return file.replace(/\.jsonl$/, '.meta.json')
}

export interface AgentWorld {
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
export function writeAgentWorld(fx: Fixture): AgentWorld {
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
export async function seedSnapshot(fx: Fixture, version: 6 | 8): Promise<Snapshot> {
  const { agg, scan, discover } = lazy()
  discover.configureRoots({ claude: [fx.claudeDir], codex: [fx.codexDir], gemini: [fx.geminiDir] })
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
export function readState(fx: Fixture): Snapshot | null {
  try {
    return JSON.parse(fs.readFileSync(fx.stateFile, 'utf8')) as Snapshot
  } catch {
    return null
  }
}

export function offsetsOf(snap: Snapshot): Record<string, number> {
  return Object.fromEntries(Object.entries(snap.cursors).map(([file, cur]) => [file, cur.offset]))
}

export function treeKeys(nodes: TreeNode[]): string[] {
  return nodes.flatMap((n) => [n.key, ...treeKeys(n.children)])
}

/**
 * Makes every recursive `fs.watch` throw, as on a platform without one: the extension falls
 * back to its periodic sweep — held by the test below — and has its agent poll, which is what
 * the test watches. Undone by the function it returns.
 */
export function blindRecursiveWatchers(): () => void {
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

/**
 * Replaces every recursive `fs.watch` by one that never reports by itself: `report` hands each of them whose directory
 * holds `file` a change of it, at the moment the test chooses. Undone by `restore`.
 */
export function heldRecursiveWatchers(): { report(file: string): number; restore(): void } {
  const nodeFs = require('fs') as { watch: unknown }
  const real = nodeFs.watch as (...args: unknown[]) => fs.FSWatcher
  const open = new Map<object, { root: string; onEvent: (event: string, name: string) => void }>()
  nodeFs.watch = (...args: unknown[]): fs.FSWatcher => {
    const options = args[1]
    if (typeof options !== 'object' || options === null || (options as { recursive?: unknown }).recursive !== true) return real.apply(nodeFs, args)
    const watcher = { on: () => watcher, close: () => { open.delete(watcher) } }
    open.set(watcher, { root: String(args[0]), onEvent: args[2] as (event: string, name: string) => void })
    return watcher as unknown as fs.FSWatcher
  }
  return {
    report: (file) => {
      const due = [...open.values()].filter((w) => file.startsWith(w.root + path.sep))
      for (const w of due) w.onEvent('rename', path.relative(w.root, file))
      return due.length
    },
    restore: () => { nodeFs.watch = real },
  }
}

export interface HeldInterval { fn: () => void; ms: number }

/**
 * Holds every `setInterval` made from here on instead of arming it, until `restore`: the test
 * fires the ones of one period itself and can count what is still armed. Timeouts stay real —
 * the ingest's debounce is one of them.
 */
export function holdIntervals(): { fire(ms: number): number; armed(): number; periods(): number[]; restore(): void } {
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
    // 2.1.3 F3 (R2-10): the periods of the intervals armed, sorted — what wakes the window how often.
    periods: () => [...held].map((h) => h.ms).sort((a, b) => a - b),
    restore: () => {
      g.setInterval = realSet
      g.clearInterval = realClear
    },
  }
}

// ---------------------------------------------------------------------------
// The live cost (1.6 L5)
// ---------------------------------------------------------------------------

/** A LiveCadence with spies for its two rebuilds. */
export function cadenceWithSpies(minMs?: number): {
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

/** Every file below a directory with its size and time — what "nothing was written there" is checked against. */
export function treeState(dir: string): string[] {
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

// ---------------------------------------------------------------------------
// After dispose (1.6 R3): a question answered late, a fetch, the cold scan's worker
// ---------------------------------------------------------------------------

/** A dialog answer the test hands out later — queued as an answer, it keeps the dialog open. */
export function deferred<T>(): { promise: Promise<T>; resolve(v: T): void } {
  let resolve: (v: T) => void = () => undefined
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

/**
 * Records what the extension asks of its quota manager once `mark` is called: the calls that set
 * something in motion — new options, a fetch, a tick, a role, a forgotten reading. The bundle and
 * this file share the module, so the class's prototype is the manager's.
 */
export function spyQuotaManager(): { mark(): void; calls(): string[]; restore(): void } {
  const { QuotaManager } = require('../../src/quotaManager') as typeof import('../../src/quotaManager')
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
export const settle = (): Promise<void> => sleep(100)

// ---------------------------------------------------------------------------
// 1.8 B2 (P10): the keep-warm line — the wiring, the consent, the command, the leak test
// ---------------------------------------------------------------------------

/** The keep-warm consent's question, as the fake host recorded it. */
export function keepWarmAsked(): typeof state.messages {
  return state.messages.filter((m) => m.kind === 'warning' && m.text === 'Let Token Pace type a keep-warm line into Claude Code\'s terminal?')
}

// ---------------------------------------------------------------------------
// 1.10 A (P3): the prompt list in the host
// ---------------------------------------------------------------------------

/** §0a.1's synthetic words: the reader's own, asserted absent from every output but the page. */
export const PROMPT_TITLE = 'synthetic-prompt-title-123'
export const PROMPT_TEXT = 'synthetic-prompt-text-456'

/** The Prompts section as the page last received it — a whole page's `prompts`, or the section's own fragment. */
export function lastPrompts(sent: unknown[]): { items: Array<{ id: string; title: string; text: string }>; flash: { text: string } | null; restorable: number } | null | undefined {
  for (let i = sent.length - 1; i >= 0; i--) {
    const m = sent[i] as { type?: string; key?: string; payload?: Record<string, unknown> }
    if (m.type === 'data' && m.payload && 'prompts' in m.payload) return m.payload.prompts as never
    if (m.type === 'section' && m.key === 'prompts' && m.payload) return m.payload.prompts as never
  }
  return undefined
}

export function writePrompts(fx: Fixture, file: unknown): string {
  fs.mkdirSync(fx.storage, { recursive: true })
  const p = path.join(fx.storage, 'prompts.json')
  fs.writeFileSync(p, typeof file === 'string' ? file : JSON.stringify(file))
  return p
}

// ---------------------------------------------------------------------------
// 1.12 B: the macOS Keychain in the host (§3 B2–B5, B7; §0a.2, §0a.3 host side)
// ---------------------------------------------------------------------------

/** Never a real token or account: each is asserted absent from every output below. */
export const KEYCHAIN_TOKEN = 'synthetic-token-XYZ-host-0000000000'
export const KEYCHAIN_REFRESH = 'synthetic-refresh-token-host'
export const KEYCHAIN_ACCOUNT = 'synthetic-account-123'

/**
 * A stand-in for macOS's `security` (and for `claude --version`, so the user agent's probe starts nothing real),
 * as shell scripts in a directory put first on the `PATH` for this test only. The stand-in records its
 * arguments, answers `-w` with a credentials document and the attribute probe with an attribute block whose
 * `mdat` comes from a file the test changes.
 */
export function fakeSecurityDir(): { dir: string; calls(): string[]; setMdat(hex: string): void } {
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

// ---------------------------------------------------------------------------
// 1.14 P4 (§0a.1–§0a.5, §0a.9, §3 A2 rule 4, §3 A7): the salt's moments, the switches, the migration's line, the leak test.
// ---------------------------------------------------------------------------

export const SYN_SLUG = '-home-u-synthetic-secret-dir-synthetic-project-123'
export const SYN_CWD = '/home/u/synthetic-secret-dir/synthetic-project-123'
/** What no output may hold under hash — and, but for the folder's name under basename, under basename. */
export const SYN_SECRETS = ['synthetic-secret-dir', 'synthetic-project-123', SYN_SLUG, 'synthetic-worktree-456', 'synthetic instruction text', 'synthetic-repo']
export const PROJECT_SECTIONS = { 'tokenPace.dashboard.sections': ['summary', 'tokens', 'agents', 'projects', 'sessions'] }

/**
 * §0a.1–§0a.3's fixture on top of the usual one: a Claude session in the synthetic folder, its subagent that worked in
 * a worktree, and a Codex rollout started in the same folder whose session_meta carries neighbouring keys that must
 * never survive — synthetic content only.
 */
export function addSyntheticProject(fx: Fixture): void {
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
export function stateValues(text: string): string {
  const s = JSON.parse(text) as Record<string, unknown>
  for (const k of ['cursors', 'agents', 'launches', 'mains', 'runs', 'runLaunches']) delete s[k]
  s.sessions = Object.values((s.sessions ?? {}) as Record<string, unknown>)
  for (const p of Object.values((s.pending ?? {}) as Record<string, Record<string, unknown>>)) delete p.session
  return JSON.stringify(s)
}

// 2.1 §3 A2 (R-R3-200-progress-after-cancel): the first start's progress item follows the scan that is reading. A
// scripted worker stands in for dist/scanWorker.js: it posts the messages the test hands it, one file per message, in
// order — so which scan reports what, and when, is the test's. The first start's worker's first terminate() is held
// back (its message posted before the cancel still arrives, as Node delivers it — 2.0 §3 C5's note). Every wait is
// bounded at 10 s; every worker is terminated in the finally.
export async function progressFollowsTheNewestScan(language: 'en' | 'ar'): Promise<void> {
  const i18n = require('../../src/i18n') as typeof import('../../src/i18n')
  const bidi = require('../../src/bidi') as typeof import('../../src/bidi')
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

// 2.1.2 C3 (audit R-3): the carry branches no test held — the timed save while a carry waits, a follower's dropped
// carry, and the worker-failure fallback's carry.
/** extension.ts's TICK_MS — the interval of the timed save (2.1.3 F3 R2-10, pinned and changed: SAVE_MS, 5000). */
export const TIMED_SAVE_MS = 1000

/**
 * The environment every part of the wiring test runs in — each part calls this once at its top: the fixture of the
 * first tests made, the home directory and the providers' variables moved off the machine's own before any activation,
 * the worker bundle built when a bare `node --test` finds none, every activation released and the variables put back
 * at the end. (2.1.3 review round 3 R9-2: the hooks of test/extension.test.ts, shared by its four parts.)
 */
export function wiringEnvironment(): void {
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
}
