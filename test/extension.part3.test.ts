// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The wiring test, part 3 of 4 (2.1.3 review round 3 R9-2; test/extension.test.ts says what the wiring test is): the
 * send path in the host (1.10 P4), `settled` handed to the view model (1.11 B4), the macOS Keychain in the host
 * (1.12 B) and the project dimension's moments, switches, migration and leak test (1.14 P4). The fake host and the
 * helpers are test/helpers/extHost.ts; this file is a process of its own with a host of its own.
 */

import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { claudeLine, LEAK_SESSION_ID, leakyStatusPayload, promptLine, tmpDir } from './fixtures/helpers'
import { disposeAll } from './helpers/fakeVscode'
import { Snapshot, STATE_VERSION } from '../src/types'
import {
  activateHost, addSyntheticProject, coldStartLines, fakeSecurityDir, fixture, holdIntervals, HOST, KEYCHAIN_ACCOUNT,
  KEYCHAIN_REFRESH, KEYCHAIN_TOKEN, lastMarkdown, lastPrompts, LIVE, makeFixture, openDashboard,
  progressFollowsTheNewestScan, PROJECT_SECTIONS, PROMPT_TEXT, PROMPT_TITLE, REPO, seedSnapshot, sleep, state,
  stateValues, SYN_SECRETS, SYN_SLUG, TOKENS_ITEM, waitColdStartLine, waitFor, waitOwnColdStart, wiringEnvironment,
  writePrompts,
} from './helpers/extHost'

wiringEnvironment()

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

test('2.1.3 F5 (review R1-2): Codex\'s archived_sessions/ is a root before Codex created it — the diagnostics list it as not present, and the window watches no missing root and warns about none; once the directory is there the diagnostics list it plainly', async () => {
  const fx = makeFixture()
  const archive = path.join(fx.codexDir, 'archived_sessions')
  assert.equal(fs.existsSync(archive), false)
  const rootsLine = (): string => state.clipboard[state.clipboard.length - 1].split('\n').find((l) => l.startsWith('Roots')) ?? ''
  await activateHost(fx, REPO)
  await waitOwnColdStart(state)
  await state.execute('tokenPace.copyDiagnostics')
  assert.match(rootsLine(), /[\\/]codex[\\/]archived_sessions \(not present\)/, rootsLine())
  assert.doesNotMatch(rootsLine(), /[\\/]codex[\\/]sessions \(not present\)/, rootsLine())
  assert.doesNotMatch(state.logText(), /No watcher on .*archived_sessions/)
  fs.mkdirSync(archive)
  await state.execute('tokenPace.copyDiagnostics')
  assert.match(rootsLine(), /[\\/]codex[\\/]archived_sessions(,|$)/, rootsLine())
  assert.deepEqual(disposeAll(LIVE.pop()!), [])
})
