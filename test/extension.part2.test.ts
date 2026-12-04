// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The wiring test, part 2 of 4 (2.1.3 review round 3 R9-2; test/extension.test.ts says what the wiring test is): the
 * window after dispose (1.6 R3), each test its own activation (1.7 D-C, D-D), the keep-warm line (1.8 B2), the window's
 * one terminal watch (1.10 P2) and the prompt list in the host (1.10 P3). The fake host and the helpers are
 * test/helpers/extHost.ts; this file is a process of its own with a host of its own.
 */

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import * as fs from 'fs'
import * as path from 'path'
import { claudeLine, LEAK_SESSION_ID, leakyStatusPayload, promptLine, tmpDir } from './fixtures/helpers'
import { disposeAll, fakeSecrets, FakeVscodeState } from './helpers/fakeVscode'
import {
  activateHost, coldStartLines, deferred, EXPECTED_BILLABLE, HOST, keepWarmAsked, lastMarkdown, lastPrompts, LIVE,
  makeEmptyFixture, makeFixture, openDashboard, PROMPT_TEXT, PROMPT_TITLE, REAL_TIMERS, REPO, settle, sleep,
  spyQuotaManager, state, TOKENS_ITEM, waitColdStartLine, waitFor, waitOwnColdStart, wiringEnvironment, writePrompts,
} from './helpers/extHost'

wiringEnvironment()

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
