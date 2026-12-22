// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 2.0 §3 B1, B2, B4, B5 (§0a.1–§0a.8): Gemini CLI's chat recordings — the reader, its figures, the per-file dedupe,
 * the rewrite, the walk and what it never opens, the roots, the project marker, the tools, the two snapshot fields and
 * the cap of the counted-id set.
 *
 * The recordings are synthetic, in the shapes Gemini CLI's writer has at `main`
 * (`packages/core/src/services/chatRecordingService.ts` and `chatRecordingTypes.ts` at
 * c6bccb7ecbf6d8368d995455dd725ed34466faad, 2026-09-30): `test/fixtures/gemini/gemini-dir/` is a `.gemini` directory —
 * a copy of it is read from each test's own temporary directory, removed when the process ends. Every field the
 * reader never reads holds a `TP-LEAK-` marker (the leak tests in test/privacy.test.ts and test/extension*.test.ts
 * look for them). The size test builds its lines in memory; its bound is in its title.
 */

import { strict as assert } from 'node:assert'
import { after, test } from 'node:test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { adapterFor, cacheHitParts, freshInput, isGeminiChat } from '../src/adapters'
import {
  Aggregator, GEMINI_SEEN_CAP, IngestContext, billable, buildRekeyMap, geminiIdHash, localDay, sourcesToReread, storedSources,
} from '../src/agg'
import { allRoots, configureRoots, findTranscripts, rootsFor } from '../src/discover'
import { projectKeyOf, setKeyCase, slugOf, UNATTRIBUTED } from '../src/project'
import { ScanContext, scan } from '../src/scan'
import { compositionLine } from '../src/statusText'
import { dayOfHour, SYSTEM_TIME_CONFIG } from '../src/time'
import { Bucket, Cursor, Snapshot, emptyBucket } from '../src/types'
import { newCursor } from '../src/tail'
import { claudeLine, codexMeta, codexTaskStarted, codexTokenCount, codexTurnContext, tmpDir } from './fixtures/helpers'

/** Roots are module state; whatever a test sets, the next process step must not inherit. */
after(() => { configureRoots(); setKeyCase() })

const FIXTURE = path.join(__dirname, '..', 'test', 'fixtures', 'gemini', 'gemini-dir')
const MAIN = path.join('tmp', 'app', 'chats', 'session-2026-09-30T12-00-00000000.jsonl')
const SUB = path.join('tmp', 'app', 'chats', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002.jsonl')
const BAD = path.join('tmp', 'app', 'chats', 'session-2026-09-30T13-00-0000000d.jsonl')
const KINDS = path.join('tmp', 'app', 'chats', 'session-2026-09-30T14-00-0000000e.jsonl')
const BROKEN = path.join('tmp', 'app', 'chats', 'session-2026-09-30T15-00-0000000f.jsonl')
const SALT = '0123456789abcdef0123456789abcdef'
const NONE: ScanContext = { attribution: 'none', projectSalt: '', hashProjects: true }

/** A copy of the fixture's `.gemini` directory in a temporary directory, the three providers' roots set to it. */
function world(): { gemini: string; claude: string; codex: string } {
  const dir = tmpDir('gemini')
  const gemini = path.join(dir, 'gemini-home')
  fs.cpSync(FIXTURE, gemini, { recursive: true })
  const claude = path.join(dir, 'claude-home')
  const codex = path.join(dir, 'codex-home')
  configureRoots({ claude: [claude], codex: [codex], gemini: [gemini] })
  return { gemini, claude, codex }
}

/** The sum of one provider's buckets, field by field. */
function totals(agg: Aggregator, source: Bucket['source'] = 'gemini'): Pick<Bucket, 'input' | 'cacheRead' | 'cacheWrite' | 'output' | 'reasoning' | 'requests' | 'outputFinal'> {
  const t = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0, requests: 0, outputFinal: 0 }
  for (const b of agg.all()) {
    if (b.source !== source) continue
    for (const k of Object.keys(t) as Array<keyof typeof t>) t[k] += b[k]
  }
  return t
}

/** The fixture's main recording, counted: three responses (T1 + T2 + T3). */
const MAIN_TOTALS = {
  input: (1000 + 30) + 2000 + 3000, cacheRead: 600 + 0 + 1500, cacheWrite: 0, output: (200 + 50) + 100 + (300 + 100),
  reasoning: 50 + 0 + 100, requests: 3, outputFinal: 3,
}
/** The subagent's recording (one response) and the not-JSON case's two responses. */
const SUB_TOTALS = { input: 400, cacheRead: 100, output: 50, reasoning: 10, requests: 1 }
const BROKEN_TOTALS = { input: 30, cacheRead: 0, output: 3, reasoning: 0, requests: 2 }

/** One line of a recording, as the CLI writes it (`JSON.stringify` of the record). */
function response(o: {
  id: string; ts: number | string; tokens?: unknown; model?: string; calls?: Array<{ id?: unknown; name?: unknown }>
}): string {
  const rec: Record<string, unknown> = {
    id: o.id, timestamp: typeof o.ts === 'number' ? new Date(o.ts).toISOString() : o.ts, type: 'gemini',
    content: [{ text: 'TP-LEAK-content-memory' }], model: o.model ?? 'gemini-2.5-pro',
  }
  if (o.tokens !== undefined) rec.tokens = o.tokens
  if (o.calls) rec.toolCalls = o.calls.map((c) => ({ ...c, args: { q: 'TP-LEAK-args-memory' }, status: 'success', result: 'TP-LEAK-result' }))
  return JSON.stringify(rec)
}

function ctxOf(file: string, over: Partial<IngestContext> = {}): IngestContext {
  return { isSub: adapterFor('gemini').isSub(file), file, attribution: 'none', projectSalt: '', hashProjects: true, ...over }
}

const VIRTUAL = path.join('/virtual', 'gemini-home', 'tmp', 'app', 'chats', 'session-2026-09-30T12-00-0a1b2c3d.jsonl')

// ---------------------------------------------------------------------------
// B1 rule 11 (a)–(f): the line kinds, the dedupe, the rewrite, a subagent, what is not a figure
// ---------------------------------------------------------------------------

test('(a) a recording with re-pushed responses, a tool-call update, a $set re-listing every message and a rewind counts three requests, each once (2.0 §3 B1 rules 2, 3, 6)', async () => {
  const w = world()
  const agg = new Aggregator()
  await scan(agg, { ctx: NONE })
  const main = path.join(w.gemini, MAIN)
  // Three model responses, each written two or three times, the $set re-listing all of them, the rewind to the
  // second: three requests, their figures summed once — and the rewind takes nothing back (§7a Q8).
  const one = new Aggregator()
  one.cursors.set(main, newCursor())
  const counted = fs.readFileSync(main, 'utf8').split('\n').filter((l) => l.length > 0)
    .filter((l) => one.addGeminiLine(l, one.cursors.get(main)!, ctxOf(main))).length
  assert.equal(counted, 3)
  assert.deepEqual(totals(one), MAIN_TOTALS)
  // The scan of the whole fixture: the main recording, the subagent's and the not-JSON case's — nothing else.
  const all = totals(agg)
  assert.equal(all.requests, MAIN_TOTALS.requests + SUB_TOTALS.requests + BROKEN_TOTALS.requests)
  assert.equal(all.input, MAIN_TOTALS.input + SUB_TOTALS.input + BROKEN_TOTALS.input)
  assert.equal(all.output, MAIN_TOTALS.output + SUB_TOTALS.output + BROKEN_TOTALS.output)
  assert.equal(all.cacheWrite, 0)
  // The counted ids of the main recording: three messages and one tool call, as twelve-hex hashes, first-counted order.
  assert.deepEqual(agg.cursors.get(main)?.geminiSeen, [
    geminiIdHash('m', 'g-0001'), geminiIdHash('t', 'read_file__read_file_1759233660000_0'), geminiIdHash('m', 'g-0002'),
    geminiIdHash('m', 'g-0003'),
  ])
  for (const h of agg.cursors.get(main)!.geminiSeen!) assert.match(h, /^[0-9a-f]{12}$/)
  // The two models of the recording are the buckets' models, and the CLI's figures are the response's own — every
  // bucket's input holds its cache read (Gemini counts cached content inside the prompt).
  assert.deepEqual([...new Set(agg.all().map((b) => b.model))].sort(), ['gemini-2.5-pro', 'gemini-3.8-flash'])
  for (const b of agg.all()) assert.ok(b.cacheRead <= b.input, `${b.model}: cache read beyond the input`)
  // The `total` check: every response of the fixture adds up, so nothing is set aside (§3 B2 rule 3).
  assert.equal(agg.geminiQuality().totalsShort, 0)
})

test('a $set line and a $rewindTo line are skipped whole: a member of $set.messages is never counted, not even one of an id no line of its own carried, and a rewind takes nothing back (2.0 §0a.3, §7a Q8)', () => {
  const agg = new Aggregator()
  const cur = newCursor()
  const at = Date.UTC(2026, 8, 30, 12)
  const listed = JSON.parse(response({ id: 's-only', ts: at, tokens: { input: 70, output: 7, total: 77 } }))
  assert.equal(agg.addGeminiLine(JSON.stringify({ $set: { messages: [listed], lastUpdated: new Date(at).toISOString(), summary: 'TP-LEAK-summary' } }), cur, ctxOf(VIRTUAL)), false)
  assert.deepEqual(agg.all(), [])
  assert.equal(agg.addGeminiLine(response({ id: 's-1', ts: at, tokens: { input: 10, output: 1, total: 11 } }), cur, ctxOf(VIRTUAL)), true)
  assert.equal(agg.addGeminiLine(JSON.stringify({ $rewindTo: 's-1' }), cur, ctxOf(VIRTUAL)), false)
  assert.equal(agg.addGeminiLine(JSON.stringify({ $rewindTo: 's-1', id: 'not-a-message' }), cur, ctxOf(VIRTUAL)), false)
  assert.deepEqual([totals(agg).requests, totals(agg).input], [1, 10])
  // The line kinds in the CLI's order: a line with both a string `$rewindTo` and an `id` is a rewind; a header with an
  // `id` is a message record (and not a `gemini` one, so nothing).
  assert.equal(agg.addGeminiLine(JSON.stringify({ sessionId: 'x', projectHash: 'y', id: 'h', type: 'gemini', timestamp: new Date(at).toISOString(), tokens: { input: 5 } }), cur, ctxOf(VIRTUAL)), true)
  assert.equal(totals(agg).requests, 2)
})

test('(b) a recording the CLI rewrote — a new file under the same name, the same messages — counts no id twice (2.0 §3 B1 rule 6, §0a.6)', async () => {
  const w = world()
  const agg = new Aggregator()
  await scan(agg, { ctx: NONE })
  const before = totals(agg)
  const main = path.join(w.gemini, MAIN)
  const ino = agg.cursors.get(main)!.ino
  // rewriteConversationFile: the metadata, every message once, written to a temporary file and renamed over the old.
  const lines = fs.readFileSync(main, 'utf8').split('\n').filter((l) => l.length > 0)
  const header = lines[0]
  const last = new Map<string, string>()
  for (const l of lines) { const d = JSON.parse(l); if (typeof d.id === 'string') last.set(d.id, l) }
  const tmp = `${main}.tmp-4242`
  fs.writeFileSync(tmp, [header, ...last.values()].join('\n') + '\n')
  fs.renameSync(tmp, main)
  assert.notEqual(fs.statSync(main).ino, ino, 'the rewrite must be a new file')
  assert.equal(await scan(agg, { ctx: NONE }), 0)
  assert.deepEqual(totals(agg), before)
  // The cursor read the new file from its first byte and kept every hash.
  assert.equal(agg.cursors.get(main)!.ino, fs.statSync(main).ino)
  assert.equal(agg.cursors.get(main)!.geminiSeen!.length, 4)
  // A response the rewritten file carries for the first time is counted — once.
  fs.appendFileSync(main, response({ id: 'g-0004', ts: '2026-09-30T12:03:00.000Z', tokens: { input: 5, output: 1, cached: 0, total: 6 } }) + '\n')
  assert.equal(await scan(agg, { ctx: NONE }), 1)
  assert.equal(totals(agg).requests, before.requests + 1)
})

test('(c) a recording in chats/<parent>/ is a subagent\'s, whatever its header\'s kind says (2.0 §3 B1 rule 4)', async () => {
  const w = world()
  const agg = new Aggregator()
  await scan(agg, { ctx: NONE })
  const sub = path.join(w.gemini, SUB)
  assert.equal(adapterFor('gemini').isSub(sub), true)
  // Its header says `kind: 'main'` — the path decides, the header is not asked.
  assert.equal(JSON.parse(fs.readFileSync(sub, 'utf8').split('\n')[0]).kind, 'main')
  const subs = agg.all().filter((b) => b.isSub)
  assert.equal(subs.length, 1)
  assert.deepEqual([subs[0].model, subs[0].input, subs[0].cacheRead, subs[0].output, subs[0].requests],
    ['gemini-3.8-flash', SUB_TOTALS.input, SUB_TOTALS.cacheRead, SUB_TOTALS.output, 1])
  // The main session's responses are no subagent's.
  assert.equal(agg.all().filter((b) => !b.isSub).reduce((n, b) => n + b.requests, 0), MAIN_TOTALS.requests + BROKEN_TOTALS.requests)
})

test('(d) tokens null, a negative or a string figure, a list, a record without a time: no request, no bucket (2.0 §0a.2, §3 B1 rule 7)', () => {
  const file = path.join(FIXTURE, BAD)
  const agg = new Aggregator()
  const cur = newCursor()
  const n = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.length > 0)
    .filter((l) => agg.addGeminiLine(l, cur, ctxOf(file))).length
  assert.equal(n, 0)
  assert.deepEqual(agg.all(), [])
  assert.deepEqual(cur.geminiSeen ?? [], [])
  // In memory, one by one: absent, null, NaN-free but not a plain object, a non-finite figure (a huge exponent parses
  // to Infinity), a negative one — none counts; an absent field inside the object is 0, and the response counts.
  const at = Date.UTC(2026, 8, 30, 13, 0)
  for (const tokens of [undefined, null, [1, 2], 'x', { input: 1e400 }, { input: 10, output: -1 }, { input: true }]) {
    // JSON has no Infinity: the text holds the exponent the parser turns into one.
    const raw = response({ id: `n-${JSON.stringify(tokens)}`, ts: at, tokens }).replace('"input":null', '"input":1e400')
    assert.equal(agg.addGeminiLine(raw, cur, ctxOf(file)), false, JSON.stringify(tokens))
  }
  assert.deepEqual(agg.all(), [])
  assert.equal(agg.addGeminiLine(response({ id: 'n-partial', ts: at, tokens: { input: 10 } }), cur, ctxOf(file)), true)
  assert.deepEqual([agg.all()[0].input, agg.all()[0].output, agg.all()[0].cacheRead], [10, 0, 0])
})

test('(e) a user, info, error or warning record with a tokens object is never counted (2.0 §0a.2)', () => {
  const file = path.join(FIXTURE, KINDS)
  const agg = new Aggregator()
  const cur = newCursor()
  for (const l of fs.readFileSync(file, 'utf8').split('\n').filter((x) => x.length > 0)) assert.equal(agg.addGeminiLine(l, cur, ctxOf(file)), false)
  assert.deepEqual(agg.all(), [])
  assert.deepEqual(agg.tools().rows, [])
})

test('(f) a line that is not JSON in the middle of a recording is skipped, the rest counted (2.0 §3 B1 rule 2)', () => {
  const file = path.join(FIXTURE, BROKEN)
  const agg = new Aggregator()
  const cur = newCursor()
  const n = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.length > 0).filter((l) => agg.addGeminiLine(l, cur, ctxOf(file))).length
  assert.equal(n, 2)
  const t = totals(agg)
  assert.deepEqual([t.input, t.output, t.requests], [BROKEN_TOTALS.input, BROKEN_TOTALS.output, 2])
})

// ---------------------------------------------------------------------------
// §0a.8 and B1 rule 11 (g): the walk opens the chat recordings and nothing else
// ---------------------------------------------------------------------------

test('(g) the walk below tmp/ returns exactly the chat recordings, and nothing else of a .gemini directory is ever opened — the never-read files beside them each hold a marker (2.0 §0a.8)', async () => {
  const w = world()
  // The rest of a .gemini directory, each file holding a marker — its credentials, its settings, its history.
  const NEVER = ['oauth_creds.json', 'google_accounts.json', 'mcp-oauth-tokens.json', 'a2a-oauth-tokens.json', '.env', 'installation_id',
    'settings.json', 'projects.json', 'trustedFolders.json', path.join('history', 'app', 'x.jsonl'), path.join('tmp', 'bin', 'rg')]
  for (const rel of NEVER) {
    fs.mkdirSync(path.dirname(path.join(w.gemini, rel)), { recursive: true })
    fs.writeFileSync(path.join(w.gemini, rel), `TP-LEAK-never-${rel}\n`)
  }
  fs.writeFileSync(path.join(w.gemini, 'tmp', 'app', '.env'), 'TP-LEAK-never-project-env\n')
  const root = path.join(w.gemini, 'tmp')
  assert.deepEqual(rootsFor('gemini'), [root])
  const found = await findTranscripts(root, adapterFor('gemini').matches)
  const rel = (f: string): string => path.relative(w.gemini, f)
  assert.deepEqual(found.map(rel).sort(), [MAIN, SUB, BAD, KINDS, BROKEN].sort())
  // A spy on every open: the scan, with attribution on (so the project marker is read too), opens the five recordings
  // and the one marker — no other path, below tmp/ or above it.
  // The module object itself (an `import * as` binding cannot be assigned): the readers' `fs` reads its properties.
  const real = require('fs') as { openSync: typeof fs.openSync; readFileSync: typeof fs.readFileSync; promises: typeof fs.promises }
  const opened: string[] = []
  const saved = { open: real.promises.open, readFile: real.promises.readFile, openSync: real.openSync, readFileSync: real.readFileSync }
  const spy = <F extends (...a: never[]) => unknown>(f: F): F => ((p: unknown, ...rest: unknown[]) => {
    opened.push(String(p))
    return (f as unknown as (...a: unknown[]) => unknown)(p, ...rest)
  }) as unknown as F
  real.promises.open = spy(saved.open)
  real.promises.readFile = spy(saved.readFile)
  real.openSync = spy(saved.openSync)
  real.readFileSync = spy(saved.readFileSync)
  try {
    const agg = new Aggregator()
    await scan(agg, { ctx: { attribution: 'project', projectSalt: SALT, hashProjects: false } })
  } finally {
    real.promises.open = saved.open
    real.promises.readFile = saved.readFile
    real.openSync = saved.openSync
    real.readFileSync = saved.readFileSync
  }
  assert.ok(opened.length >= 6, 'the spy saw the reads')
  const inGemini = [...new Set(opened.filter((p) => p.startsWith(w.gemini)))].map(rel).sort()
  assert.deepEqual(inGemini, [MAIN, SUB, BAD, KINDS, BROKEN, path.join('tmp', 'app', '.project_root')].sort())
})

// ---------------------------------------------------------------------------
// B1 rule 7 and 11 (h): the hour of a response
// ---------------------------------------------------------------------------

test('(h) a response at 23:59:30 UTC and one at 00:00:30 UTC are two days in UTC and one in Berlin — the record\'s own time, never the clock (2.0 §3 B1 rule 7)', () => {
  const agg = new Aggregator()
  const cur = newCursor()
  const late = Date.UTC(2026, 8, 30, 23, 59, 30)
  const early = Date.UTC(2026, 9, 1, 0, 0, 30)
  for (const [id, ts] of [['h-1', late], ['h-2', early]] as const) {
    assert.equal(agg.addGeminiLine(response({ id, ts, tokens: { input: 100, output: 10, total: 110 } }), cur, ctxOf(VIRTUAL)), true)
  }
  const hours = agg.all().map((b) => b.hour!).sort((a, b) => a - b)
  assert.deepEqual(hours, [Math.floor(late / 3_600_000), Math.floor(early / 3_600_000)])
  const utc = { ...SYSTEM_TIME_CONFIG, zone: 'utc' }
  const berlin = { ...SYSTEM_TIME_CONFIG, zone: 'Europe/Berlin' }
  assert.deepEqual(hours.map((h) => dayOfHour(h, utc)), ['2026-09-30', '2026-10-01'])
  assert.deepEqual(hours.map((h) => dayOfHour(h, berlin)), ['2026-10-01', '2026-10-01'])
  // The bucket's day is the machine's day of the response, as the Codex reader files it.
  assert.deepEqual(agg.all().map((b) => b.day).sort(), [localDay(late), localDay(early)].sort())
  // A record without a time that parses is not counted: no invented hour (unlike the Codex reader's Date.now()).
  for (const ts of ['', 'yesterday', '2026-13-45T99:00:00Z']) {
    assert.equal(agg.addGeminiLine(response({ id: `h-${ts}`, ts, tokens: { input: 1, total: 1 } }), cur, ctxOf(VIRTUAL)), false, ts)
  }
  assert.equal(agg.all().length, 2)
})

// ---------------------------------------------------------------------------
// B1 rule 1 and 11 (i): the roots
// ---------------------------------------------------------------------------

test('(i) the roots: tokenPace.geminiDir names .gemini directories and wins; else GEMINI_CLI_HOME is a home; else the home — each with tmp/, and the macOS sandbox\'s .cache/.gemini/tmp of that home when it exists (2.0 §0a.7, §7a Q19)', () => {
  const home = tmpDir('gemini-home')
  const cli = tmpDir('gemini-cli-home')
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, GEMINI_CLI_HOME: process.env.GEMINI_CLI_HOME }
  const restore = (k: keyof typeof saved): void => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
  try {
    process.env.HOME = home
    process.env.USERPROFILE = home
    delete process.env.GEMINI_CLI_HOME
    assert.equal(os.homedir(), home)
    const gem = adapterFor('gemini')
    // Neither: the home's .gemini/tmp — and not yet the sandbox's, which does not exist.
    assert.deepEqual(gem.roots([]), [path.join(home, '.gemini', 'tmp')])
    fs.mkdirSync(path.join(home, '.cache', '.gemini', 'tmp'), { recursive: true })
    assert.deepEqual(gem.roots(['', '  ']), [path.join(home, '.gemini', 'tmp'), path.join(home, '.cache', '.gemini', 'tmp')])
    // GEMINI_CLI_HOME: a home, `.gemini` appended (the CLI's homedir()); its own sandbox directory only when it exists.
    process.env.GEMINI_CLI_HOME = ` ${cli} `
    assert.deepEqual(gem.roots([]), [path.join(cli, '.gemini', 'tmp')])
    fs.mkdirSync(path.join(cli, '.cache', '.gemini', 'tmp'), { recursive: true })
    assert.deepEqual(gem.roots([]), [path.join(cli, '.gemini', 'tmp'), path.join(cli, '.cache', '.gemini', 'tmp')])
    // The setting names .gemini directories — several allowed, `~` expanded — and wins over both.
    const named = path.join(home, 'elsewhere', '.gemini')
    assert.deepEqual(gem.roots([named, '~/second']), [path.join(named, 'tmp'), path.join(home, 'second', 'tmp')])
    // Through the registry: the record's Gemini roots, deduped, and the watchers' and the view's list.
    const r = configureRoots({ claude: [path.join(home, 'c')], codex: [path.join(home, 'x')], gemini: [named, `${named}${path.sep}`] })
    assert.deepEqual(r.gemini, [path.join(named, 'tmp')])
    assert.deepEqual(allRoots().slice(-1), [path.join(named, 'tmp')])
  } finally {
    restore('HOME')
    restore('USERPROFILE')
    restore('GEMINI_CLI_HOME')
  }
})

// ---------------------------------------------------------------------------
// §0a.6, B1 rules 8 and 11 (j): the cap of the counted-id set
// ---------------------------------------------------------------------------

test(`(j) a recording of ${GEMINI_SEEN_CAP + 100} responses keeps ${GEMINI_SEEN_CAP} hashes, counts each response once and says that ids were forgotten (2.0 §0a.6 — bound: ${GEMINI_SEEN_CAP + 100} lines built in memory, no file)`, () => {
  const agg = new Aggregator()
  const cur = newCursor()
  agg.cursors.set(VIRTUAL, cur)
  const n = GEMINI_SEEN_CAP + 100
  const at = Date.UTC(2026, 8, 30, 12)
  const lines: string[] = []
  for (let i = 0; i < n; i++) lines.push(response({ id: `cap-${i}`, ts: at + i * 1000, tokens: { input: 2, output: 1, total: 3 } }))
  let counted = 0
  for (const l of lines) if (agg.addGeminiLine(l, cur, ctxOf(VIRTUAL))) counted++
  assert.equal(counted, n)
  assert.equal(totals(agg).requests, n)
  assert.equal(cur.geminiSeen!.length, GEMINI_SEEN_CAP)
  // The oldest went first: the newest cap's hashes are kept, in their order.
  assert.equal(cur.geminiSeen![0], geminiIdHash('m', 'cap-100'))
  assert.equal(cur.geminiSeen![GEMINI_SEEN_CAP - 1], geminiIdHash('m', `cap-${n - 1}`))
  assert.deepEqual(agg.geminiQuality(), { totalsShort: 0, toolsDropped: 0, idsForgotten: 100, filesAtCap: 1 })
  // Every id still held counts nothing again — the last cap's lines read a second time add no request.
  let again = 0
  for (const l of lines.slice(100)) if (agg.addGeminiLine(l, cur, ctxOf(VIRTUAL))) again++
  assert.equal(again, 0)
  // The size it costs: 15 bytes a response in state.json (twelve hex digits, quotes, a comma).
  assert.equal(JSON.stringify(cur.geminiSeen).length, GEMINI_SEEN_CAP * 15 + 1)
})

// ---------------------------------------------------------------------------
// B2: the figures
// ---------------------------------------------------------------------------

test('a response\'s figures: input with the tool-use prompt, cached inside it, thinking inside the output and its own reasoning — fresh input and the hit rate by Gemini\'s rule (2.0 §3 B2, §7a Q6)', () => {
  const agg = new Aggregator()
  const cur = newCursor()
  const at = Date.UTC(2026, 8, 30, 12)
  assert.equal(agg.addGeminiLine(response({ id: 'b2-1', ts: at,
    tokens: { input: 1000, cached: 600, output: 200, thoughts: 50, tool: 30, total: 1280 } }), cur, ctxOf(VIRTUAL)), true)
  const [b] = agg.all()
  assert.deepEqual([b.source, b.input, b.cacheRead, b.output, b.reasoning, b.cacheWrite, b.cacheWrite1h, b.requests, b.outputFinal, b.webSearch, b.tier],
    ['gemini', 1030, 600, 250, 50, 0, 0, 1, 1, 0, 'standard'])
  assert.equal(freshInput(b), 430)
  assert.deepEqual(cacheHitParts(b), { num: 600, den: 1030 })
  assert.equal(billable(b), 430 + 250)
  // The bar's composition line reads the same figures.
  const line = compositionLine(b, 'gemini')
  assert.ok(line.includes('fresh 430 ') && line.includes('cache read 600 ') && line.includes('output 250 ')
    && line.includes('reasoning 50 ') && line.includes('cache hit 58 %'), line)
  // The check of `total`: a response whose total is short of input + output is counted as recorded, and set aside once.
  assert.equal(agg.addGeminiLine(response({ id: 'b2-2', ts: at + 1000, tokens: { input: 100, output: 50, total: 120 } }), cur, ctxOf(VIRTUAL)), true)
  assert.equal(agg.addGeminiLine(response({ id: 'b2-2', ts: at + 1000, tokens: { input: 100, output: 50, total: 120 } }), cur, ctxOf(VIRTUAL)), false)
  assert.equal(totals(agg).input, 1030 + 100)
  assert.equal(agg.geminiQuality().totalsShort, 1)
  // The model is held to §0's alphabet (the agent tables' model rule): anything else is `unknown`, never the raw string.
  assert.equal(agg.addGeminiLine(response({ id: 'b2-3', ts: at + 2000, model: 'gemini <b>x</b>', tokens: { input: 1, total: 1 } }), cur, ctxOf(VIRTUAL)), true)
  assert.equal(agg.addGeminiLine(response({ id: 'b2-4', ts: at + 3000, model: 'x'.repeat(65), tokens: { input: 1, total: 1 } }), cur, ctxOf(VIRTUAL)), true)
  assert.deepEqual([...new Set(agg.all().map((x) => x.model))].sort(), ['gemini-2.5-pro', 'unknown'])
})

// ---------------------------------------------------------------------------
// B5: the tools
// ---------------------------------------------------------------------------

test('the tools table: a message re-pushed three times with the same two calls is two calls; a name outside §0\'s alphabet is dropped and counted; a call without an id is not counted (2.0 §3 B5)', () => {
  const agg = new Aggregator()
  const cur = newCursor()
  const at = Date.UTC(2026, 8, 30, 12)
  const calls = [{ id: 'read_file__read_file_1759233600000_0', name: 'read_file' }, { id: 'synth_00000000-0000-4000-8000-000000000001########3_1759233600001_1', name: 'run_shell_command' }]
  for (const tokens of [null, { input: 10, output: 1, total: 11 }, { input: 10, output: 1, total: 11 }]) {
    agg.addGeminiLine(response({ id: 't-1', ts: at, tokens, calls }), cur, ctxOf(VIRTUAL))
  }
  const rows = (): Array<[string, number]> => agg.tools().rows.map((r) => [r.name, r.calls])
  assert.deepEqual(rows().sort(), [['read_file', 1], ['run_shell_command', 1]])
  assert.deepEqual(agg.tools().rows.map((r) => [r.source, r.model, r.day]), [
    ['gemini', 'gemini-2.5-pro', localDay(at)], ['gemini', 'gemini-2.5-pro', localDay(at)],
  ])
  // A name with a space, or none — not counted under a made-up name; the drop counted once, its id remembered.
  for (let i = 0; i < 2; i++) agg.addGeminiLine(response({ id: 't-2', ts: at + 1000, calls: [{ id: 'c-bad', name: 'read file' }] }), cur, ctxOf(VIRTUAL))
  agg.addGeminiLine(response({ id: 't-3', ts: at + 2000, calls: [{ id: 'c-none' }, { name: 'glob' }, { id: 7, name: 'glob' }] }), cur, ctxOf(VIRTUAL))
  assert.deepEqual(rows().sort(), [['read_file', 1], ['run_shell_command', 1]])
  assert.equal(agg.geminiQuality().toolsDropped, 1 + 1 + 2)
  // No argument, result or status of a call is anywhere in the aggregator.
  const snap = JSON.stringify(agg.toSnapshot())
  assert.equal(snap.includes('TP-LEAK'), false)
  assert.equal(snap.includes('read_file__read_file'), false, 'a tool call id is kept only as its hash')
})

// ---------------------------------------------------------------------------
// B4: sessions and projects
// ---------------------------------------------------------------------------

test('one folder, three programs, one project key: a Claude transcript, a Codex rollout with its cwd and a Gemini recording whose marker names the folder (2.0 §3 B4, §0a.4)', async () => {
  const w = world()
  const folder = '/home/alice/work/app'
  fs.writeFileSync(path.join(w.gemini, 'tmp', 'app', '.project_root'), folder)
  const T = Date.UTC(2026, 8, 30, 11)
  const claudeFile = path.join(w.claude, 'projects', slugOf(folder), 'sess-0001.jsonl')
  fs.mkdirSync(path.dirname(claudeFile), { recursive: true })
  fs.writeFileSync(claudeFile, claudeLine({ id: 'msg_c1', ts: T, cwd: folder, sessionId: 'sess-0001', usage: { input: 10, output: 1 }, final: true }) + '\n')
  const rollout = path.join(w.codex, 'sessions', '2026', '09', '30', 'rollout-2026-09-30T11-00-00-thread-0001.jsonl')
  fs.mkdirSync(path.dirname(rollout), { recursive: true })
  fs.writeFileSync(rollout, [codexMeta({ ts: T, id: 'thread-0001', cwd: folder }), codexTurnContext(T, 'gpt-5.4'), codexTaskStarted(T),
    codexTokenCount({ ts: T + 1000, total: { input: 20, output: 2, total: 22 } })].join('\n') + '\n')
  const KEY = projectKeyOf(SALT, slugOf(folder))
  for (const hashProjects of [false, true]) {
    const agg = new Aggregator()
    await scan(agg, { ctx: { attribution: 'project', projectSalt: SALT, hashProjects } })
    const keys = new Map<string, Set<string>>()
    for (const s of agg.sessions()) (keys.get(s.source) ?? keys.set(s.source, new Set()).get(s.source)!).add(s.project)
    assert.deepEqual([...keys.keys()].sort(), ['claude', 'codex', 'gemini'])
    for (const [source, set] of keys) assert.deepEqual([...set], [KEY], source)
    for (const b of agg.all()) assert.equal(b.project, KEY, `${b.source} ${b.model}`)
    // The name only under basename; under hash none was read.
    assert.equal(agg.projects()[KEY]?.name, hashProjects ? undefined : 'app')
    // The marker is read once for the directory, whatever number of recordings lie in it, and not for the next read.
    assert.equal(agg.geminiMarkerReads, 1)
    fs.appendFileSync(path.join(w.gemini, MAIN), response({ id: `b4-${hashProjects}`, ts: T + 5000, tokens: { input: 1, total: 1 } }) + '\n')
    await scan(agg, { ctx: { attribution: 'project', projectSalt: SALT, hashProjects } })
    assert.equal(agg.geminiMarkerReads, 1)
    // The session records: the header's session id names the main recording; the subagent's is a subagent's, its parent
    // its directory's name — never an agent of the tree.
    const gem = agg.sessions().filter((s) => s.source === 'gemini')
    assert.deepEqual(gem.filter((s) => !s.isSub).map((s) => s.sessionId).sort(), [
      '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000f'])
    assert.deepEqual(gem.filter((s) => s.isSub).map((s) => [s.sessionId, s.parent]), [
      ['00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001']])
    assert.equal(agg.agents().length, 0)
    // The folder's path is in no record of the aggregator (the cursors' keys are the recordings' own paths).
    const snap = agg.toSnapshot()
    assert.equal(JSON.stringify({ ...snap, cursors: Object.values(snap.cursors) }).includes(folder), false)
  }
  // Without a marker — an old hash directory, a deleted file —, or with a line that is no absolute path: unattributed.
  for (const marker of [null, 'work/app', '']) {
    const p = path.join(w.gemini, 'tmp', 'app', '.project_root')
    if (marker === null) fs.rmSync(p, { force: true }); else fs.writeFileSync(p, marker)
    const agg = new Aggregator()
    await scan(agg, { ctx: { attribution: 'project', projectSalt: SALT, hashProjects: false } })
    const gem = agg.all().filter((b) => b.source === 'gemini')
    assert.ok(gem.length > 0)
    for (const b of gem) assert.equal(b.project, UNATTRIBUTED, String(marker))
  }
  // Nor through a link (privacy.md) — on Windows too, where the open cannot refuse one itself.
  const marker = path.join(w.gemini, 'tmp', 'app', '.project_root')
  const elsewhere = path.join(tmpDir('tp-marker-link'), 'marker')
  fs.writeFileSync(elsewhere, path.resolve(path.sep, 'work', 'app'))
  fs.rmSync(marker, { force: true })
  let linked = false
  try { fs.symlinkSync(elsewhere, marker); linked = true } catch { /* no links here (Windows without the right) */ }
  if (linked) {
    const agg = new Aggregator()
    await scan(agg, { ctx: { attribution: 'project', projectSalt: SALT, hashProjects: false } })
    for (const b of agg.all().filter((x) => x.source === 'gemini')) assert.equal(b.project, UNATTRIBUTED, 'a linked marker was read')
  }
  // Under none the marker is not read at all, and no bucket carries a project.
  const off = new Aggregator()
  await scan(off, { ctx: NONE })
  assert.equal(off.geminiMarkerReads, 0)
  for (const b of off.all()) assert.equal(b.project, undefined)
})

// ---------------------------------------------------------------------------
// §0a.5 and §0a.6: the snapshot's provider list and the counted ids
// ---------------------------------------------------------------------------

/** A Codex rollout of its own beside the fixture, so a re-read of Codex can be summed. */
function addCodex(w: { codex: string }): void {
  const T = Date.UTC(2026, 8, 30, 10)
  const rollout = path.join(w.codex, 'sessions', '2026', '09', '30', 'rollout-2026-09-30T10-00-00-thread-0002.jsonl')
  fs.mkdirSync(path.dirname(rollout), { recursive: true })
  fs.writeFileSync(rollout, [codexMeta({ ts: T, id: 'thread-0002' }), codexTurnContext(T, 'gpt-5.4'), codexTaskStarted(T),
    codexTokenCount({ ts: T + 1000, total: { input: 700, cached: 100, output: 70, total: 770 } })].join('\n') + '\n')
}

test('the snapshot names its providers, always; a provider it does not name is read again — cursors, buckets, tools and sessions together — and a hand-edited list can never re-read Claude\'s or Codex\'s history (2.0 §0a.5)', async () => {
  const w = world()
  addCodex(w)
  const on: ScanContext = { attribution: 'project', projectSalt: SALT, hashProjects: true }
  const first = new Aggregator()
  await scan(first, { ctx: on })
  const gem = totals(first)
  const codex = totals(first, 'codex')
  assert.equal(gem.requests, 6)
  assert.equal(codex.requests, 1)
  const written = JSON.parse(JSON.stringify(first.toSnapshot())) as Snapshot
  // Written always — under none too — in registry order.
  assert.deepEqual(written.sources, ['claude', 'codex', 'gemini'])
  assert.deepEqual(new Aggregator().toSnapshot().sources, ['claude', 'codex', 'gemini'])
  assert.deepEqual(storedSources(written), ['claude', 'codex', 'gemini'])
  assert.deepEqual(sourcesToReread(written), [])

  // A 1.15 build read the 2.0 file: it dropped the Gemini buckets, tool rows and sessions, kept the cursors, wrote no list.
  const downgraded = JSON.parse(JSON.stringify(written)) as Snapshot
  delete downgraded.sources
  downgraded.buckets = downgraded.buckets.filter((b) => b.source !== 'gemini')
  downgraded.tools = (downgraded.tools ?? []).filter((t) => t.source !== 'gemini')
  assert.ok(Object.keys(downgraded.cursors).some((k) => k.startsWith(w.gemini)), 'the 1.15 file keeps the Gemini cursors')
  assert.deepEqual(storedSources(downgraded), ['claude', 'codex'])
  assert.deepEqual(sourcesToReread(downgraded), ['gemini'])
  const back = Aggregator.fromSnapshot(downgraded, 'project')
  assert.equal([...back.cursors.keys()].some((k) => k.startsWith(w.gemini)), false, 'the Gemini cursors are dropped with the buckets')
  assert.equal(back.sessions().some((s) => s.source === 'gemini'), false)
  await scan(back, { ctx: on })
  assert.deepEqual(totals(back), gem, 'the recordings are read again — once')
  assert.deepEqual(totals(back, 'codex'), codex)
  // A follower drops nothing: it shows the leader's snapshot as written (the leader does the work).
  const follower = Aggregator.fromSnapshot(downgraded, 'project', false, { dropUnread: false })
  assert.ok([...follower.cursors.keys()].some((k) => k.startsWith(w.gemini)))

  // A 2.0 snapshot read by 2.0: the cursors kept, nothing counted twice.
  const kept = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(written)) as Snapshot, 'project')
  assert.equal(await scan(kept, { ctx: on }), 0)
  assert.deepEqual(totals(kept), gem)

  // A list naming no provider this build knows is read as absent: only Gemini is read again — never Claude, never Codex.
  for (const sources of [['x', 1], [], 'gemini', null]) {
    const odd = JSON.parse(JSON.stringify(written)) as Snapshot
    ;(odd as { sources?: unknown }).sources = sources
    assert.deepEqual(sourcesToReread(odd), ['gemini'], JSON.stringify(sources))
    const a = Aggregator.fromSnapshot(odd, 'project')
    assert.deepEqual(totals(a, 'codex'), codex)
    assert.ok([...a.cursors.keys()].some((k) => k.startsWith(w.codex)))
    await scan(a, { ctx: on })
    assert.deepEqual(totals(a, 'codex'), codex, `${JSON.stringify(sources)}: Codex counted again`)
    assert.deepEqual(totals(a), gem)
  }
  // A list of Claude alone: Codex's and Gemini's cursors, buckets, tools and sessions go together and their files are
  // read again once — the Codex sum before and after the same.
  const claudeOnly = JSON.parse(JSON.stringify(written)) as Snapshot
  claudeOnly.sources = ['claude']
  assert.deepEqual(sourcesToReread(claudeOnly), ['codex', 'gemini'])
  const reread = Aggregator.fromSnapshot(claudeOnly, 'project')
  assert.deepEqual(totals(reread, 'codex').requests, 0)
  assert.equal(reread.sessions().length, 0)
  assert.equal(reread.tools().rows.length, 0)
  await scan(reread, { ctx: on })
  assert.deepEqual(totals(reread, 'codex'), codex)
  assert.deepEqual(totals(reread), gem)
})

// 2.1 §3 A1 (R-R2-200-cursor-drop-by-layout): §0a.5's drop finds a Gemini CLI read position by its recording's own path
// when no configured root holds it — `tokenPace.geminiDir` (or `GEMINI_CLI_HOME`) changed between the 1.15 build that
// wrote the snapshot and the start that reads it. Five cases, each summed (§3 A1 rule 4).
test('2.1 §3 A1: a read position no configured root holds goes with an unread provider\'s figures when that provider\'s layout alone says it is one of its transcripts — Gemini CLI\'s recordings (a main session\'s and a subagent\'s) dropped and later read whole, once; a 2.0 snapshot keeps them; a path of no recording layout is kept, and so is a Codex read position under a hand-edited list (no Codex layout rule, §7 Q6)', async () => {
  const w = world()
  addCodex(w)
  const elsewhere = tmpDir('gemini-b')
  const roots = (gemini: string, codex = w.codex): void => { configureRoots({ claude: [w.claude], codex: [codex], gemini: [gemini] }) }
  const main = path.join(w.gemini, MAIN)
  const sub = path.join(w.gemini, SUB)
  // The capability itself: Gemini CLI's by the path's own segments, wherever it lies; Claude Code and Codex have none.
  const gem = adapterFor('gemini')
  assert.equal(gem.layoutOwns?.(main), true)
  assert.equal(gem.layoutOwns?.(sub), true)
  assert.equal(gem.layoutOwns?.(path.join(elsewhere, 'nowhere', 'tmp', 'p1', 'chats', 'session-x.jsonl')), true)
  assert.equal(adapterFor('claude').layoutOwns, undefined)
  assert.equal(adapterFor('codex').layoutOwns, undefined)

  const first = new Aggregator()
  await scan(first, { ctx: NONE })
  const before = totals(first)
  assert.equal(before.requests, 6, 'the fixture world counts six Gemini CLI requests')
  const codexBefore = totals(first, 'codex')
  assert.equal(codexBefore.requests, 1)
  const written = JSON.parse(JSON.stringify(first.toSnapshot())) as Snapshot
  assert.ok(written.cursors[main] && written.cursors[main].offset === fs.statSync(main).size, 'the main recording\'s read position is at its end')
  assert.ok(written.cursors[sub])

  // (a) and (c): a 1.15 file (no `sources`; the Gemini figures and tool rows dropped by 1.15, the read positions kept),
  // read while `geminiDir` names another directory: no configured root holds the recordings, their layout says whose
  // they are — the main session's and the subagent's read positions go with Gemini CLI's figures.
  const downgraded = JSON.parse(JSON.stringify(written)) as Snapshot
  delete downgraded.sources
  downgraded.buckets = downgraded.buckets.filter((b) => b.source !== 'gemini')
  downgraded.tools = (downgraded.tools ?? []).filter((t) => t.source !== 'gemini')
  // (d): two paths of no recording layout beside them — `logs.json` below `tmp/<id>/`, and `chats/<name>.jsonl` with
  // no `tmp` above it.
  const logs = path.join(w.gemini, 'tmp', 'app', 'logs.json')
  const noTmp = path.join(w.gemini, 'x', 'chats', 'a.jsonl')
  for (const k of [logs, noTmp]) {
    assert.equal(gem.layoutOwns?.(k), false, k)
    downgraded.cursors[k] = JSON.parse(JSON.stringify(newCursor())) as Cursor
  }
  roots(elsewhere)
  assert.deepEqual(sourcesToReread(downgraded), ['gemini'])
  const dropped = Aggregator.fromSnapshot(downgraded, 'none')
  assert.equal(dropped.cursors.has(main), false, '(a) the main recording\'s read position outlived its figures')
  assert.equal(dropped.cursors.has(sub), false, '(c) the subagent\'s read position outlived its figures')
  assert.equal([...dropped.cursors.keys()].some((k) => isGeminiChat(path.basename(k), k)), false)
  assert.equal(totals(dropped).requests, 0)
  assert.ok(dropped.cursors.has(logs) && dropped.cursors.has(noTmp), '(d) a path of no recording layout was dropped')
  assert.deepEqual(totals(dropped, 'codex'), codexBefore, 'Codex, read by the build, keeps its figures')

  // The recording grows meanwhile; the directory comes back: every recording is read whole, once — the sum equals a
  // fresh read of the world as it now stands (the main session's earlier responses included).
  const T = Date.UTC(2026, 8, 30, 16)
  fs.appendFileSync(main, response({ id: 'a1-later', ts: T, tokens: { input: 900, output: 90, total: 990 } }) + '\n')
  const saved = JSON.parse(JSON.stringify(dropped.toSnapshot())) as Snapshot
  assert.deepEqual(saved.sources, ['claude', 'codex', 'gemini'])
  roots(w.gemini)
  const fresh = new Aggregator()
  await scan(fresh, { ctx: NONE })
  const whole = totals(fresh)
  assert.equal(whole.requests, 7)
  assert.equal(whole.input, before.input + 900)
  const back = Aggregator.fromSnapshot(saved, 'none')
  assert.deepEqual(sourcesToReread(saved), [])
  await scan(back, { ctx: NONE })
  assert.deepEqual(totals(back), whole, '(a)/(c) the recordings were not read whole: only past the old read position')
  assert.equal(await scan(back, { ctx: NONE }), 0, 'read twice')
  assert.deepEqual(totals(back), whole)
  assert.deepEqual(totals(back, 'codex'), codexBefore)

  // (b): a 2.0 snapshot (`sources` names Gemini CLI) under the other directory: nothing is unread, so nothing is
  // dropped — the read positions and the figures kept; back home nothing is counted again.
  roots(elsewhere)
  const kept = Aggregator.fromSnapshot(JSON.parse(JSON.stringify(written)) as Snapshot, 'none')
  assert.ok(kept.cursors.has(main) && kept.cursors.has(sub), '(b) a 2.0 snapshot lost its read positions')
  assert.deepEqual(totals(kept), before)
  roots(w.gemini)
  await scan(kept, { ctx: NONE })
  assert.deepEqual(totals(kept), whole, '(b) counted again or short')

  // (e): a hand-edited `sources: ['claude']` with Codex's root moved: Codex is unread, its figures go, but its read
  // position lies under no configured root and Codex's layout says nothing without one — kept, as in 2.0. The one
  // case a Claude Code or Codex read position can outlive its figures (docs/counting.md "Upgrading" says so).
  const edited = JSON.parse(JSON.stringify(written)) as Snapshot
  edited.sources = ['claude']
  const rollout = Object.keys(edited.cursors).find((k) => k.startsWith(w.codex))
  assert.ok(rollout)
  roots(w.gemini, elsewhere)
  assert.deepEqual(sourcesToReread(edited), ['codex', 'gemini'])
  const handEdited = Aggregator.fromSnapshot(edited, 'none')
  assert.ok(handEdited.cursors.has(rollout), '(e) the Codex read position under no configured root was dropped')
  assert.equal(totals(handEdited, 'codex').requests, 0, 'the Codex figures go with the unread provider')
  roots(w.gemini)
  await scan(handEdited, { ctx: NONE })
  assert.equal(totals(handEdited, 'codex').requests, 0, '(e) the kept read position resumes at its end — the documented case')
  assert.deepEqual(totals(handEdited), whole, 'Gemini CLI, under its configured root, is read whole')
  configureRoots()
})

test('the counted ids come back with their cursor through their allow-list: twelve hex digits each, the newest GEMINI_SEEN_CAP, anything else dropped (2.0 §0a.6)', () => {
  const agg = new Aggregator()
  const good = geminiIdHash('m', 'g-1')
  const cur: Cursor = { ...newCursor(), ino: 3, geminiSeen: ['ABCDEF012345', good, 'g-1', 12 as unknown as string, '0123456789abc', null as unknown as string] }
  agg.cursors.set(VIRTUAL, cur)
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot())) as Snapshot
  const back = Aggregator.fromSnapshot(snap)
  assert.deepEqual(back.cursors.get(VIRTUAL)?.geminiSeen, [good])
  // Not a list: an empty one.
  ;(snap.cursors[VIRTUAL] as { geminiSeen?: unknown }).geminiSeen = 'x'
  assert.deepEqual(Aggregator.fromSnapshot(snap).cursors.get(VIRTUAL)?.geminiSeen, [])
  // Longer than the cap: the newest are kept.
  const many = Array.from({ length: GEMINI_SEEN_CAP + 5 }, (_, i) => geminiIdHash('m', `m-${i}`))
  ;(snap.cursors[VIRTUAL] as { geminiSeen?: unknown }).geminiSeen = many
  const capped = Aggregator.fromSnapshot(snap).cursors.get(VIRTUAL)!
  assert.equal(capped.geminiSeen!.length, GEMINI_SEEN_CAP)
  assert.equal(capped.geminiSeen![0], many[5])
  // A restored id counts nothing again; a Codex or Claude cursor carries no such field.
  const r = Aggregator.fromSnapshot(snap)
  assert.equal(r.addGeminiLine(response({ id: 'm-7', ts: Date.UTC(2026, 8, 30), tokens: { input: 1, total: 1 } }), r.cursors.get(VIRTUAL)!, ctxOf(VIRTUAL)), false)
  assert.equal(r.addGeminiLine(response({ id: 'm-new', ts: Date.UTC(2026, 8, 30), tokens: { input: 1, total: 1 } }), r.cursors.get(VIRTUAL)!, ctxOf(VIRTUAL)), true)
})

test('the predicate and the adapter: Gemini CLI reads its recordings, has no quota, no fetch, no usage page and no agent tree, and its cache rule is Codex\'s (2.0 §2.2, §3 B8)', () => {
  const gem = adapterFor('gemini')
  assert.deepEqual([gem.title, gem.name, gem.shortLabel, gem.usagePageUrl], ['Gemini CLI', 'Gemini', 'GEM', null])
  assert.deepEqual([gem.quota, gem.quotaSourceIds, gem.poll, gem.pollVia, gem.requestsAreEvents, gem.hasPromptCache, gem.hasAgentTree],
    [false, [], undefined, null, false, false, false])
  assert.deepEqual([gem.cacheReadsInInput, gem.billsCacheWrite, gem.billsServerTools], [true, false, false])
  assert.equal(gem.cacheNote(), 'counterfactual: cache reads at the input rate (Gemini bills no cache write)')
  assert.throws(() => gem.readQuota('cacheFile', {} as never, 0), /no quota source/)
  assert.equal(gem.fingerprintHint(undefined, undefined, 'x'), null)
  // The predicate reads the path: a recording's place below `tmp/`, never its name alone.
  const at = (rel: string): string => path.join('/virtual', '.gemini', 'tmp', ...rel.split('/'))
  assert.equal(isGeminiChat('a.jsonl', at('p/chats/a.jsonl')), true)
  assert.equal(isGeminiChat('a.jsonl', at('p/chats/s/a.jsonl')), true)
  assert.equal(isGeminiChat('a.jsonl', at('p/checkpoints/a.jsonl')), false)
  assert.equal(isGeminiChat('a.jsonl', at('p/chats/s/t/a.jsonl')), false)
  assert.equal(isGeminiChat('b.jsonl', at('p/chats/a.jsonl')), false, 'the name is the path\'s')
  // A replay of the agent tables reads nothing of a recording.
  const agg = new Aggregator()
  assert.equal(agg.addGeminiLine(response({ id: 'r-1', ts: Date.UTC(2026, 8, 30), tokens: { input: 1, total: 1 } }), newCursor(), ctxOf(VIRTUAL, { agentsOnly: true })), false)
  assert.deepEqual(agg.all(), [])
  // A bucket of the provider, by the registry's rule.
  const b = { ...emptyBucket('gemini', 'gemini-2.5-pro', false, 'standard', 'h', 0, '2026-09-30'), input: 100, cacheRead: 40 }
  assert.equal(freshInput(b), 60)
})

// ---------------------------------------------------------------------------
// 2.0 §3 B3 rule 3 (P6): the long-context tier, chosen at ingest from the model's price row
// ---------------------------------------------------------------------------

test('2.0 §3 B3 rule 3: a response whose prompt exceeds its model\'s long-context threshold is filed under the tier long and priced at the long-context rates; one of a model without a threshold stays standard; a long bucket without a rate is a lower bound with its reason', () => {
  const { costOfBucket, GEMINI_CHECKED, PRICES_AS_OF } = require('../src/prices') as typeof import('../src/prices')
  const { modelTable } = require('../src/stats') as typeof import('../src/stats')
  const { rangeFor } = require('../src/time') as typeof import('../src/time')
  const utc = { ...SYSTEM_TIME_CONFIG, zone: 'utc' as const }
  const at = Date.parse(`${GEMINI_CHECKED}T10:00:00Z`)
  const agg = new Aggregator()
  const cur = newCursor()
  const lines = [
    // Above the Pro row's 200k: long. Exactly 200k, and a prompt of 199k with a tool prompt that takes the sum past
    // 200k, are not above it — the page's threshold is the prompt (`promptTokenCount`, the recording's `input`).
    response({ id: 'l1', ts: at, model: 'gemini-2.5-pro', tokens: { input: 260_000, cached: 60_000, output: 1_000, thoughts: 500, tool: 0, total: 261_500 } }),
    response({ id: 's1', ts: at + 1000, model: 'gemini-2.5-pro', tokens: { input: 200_000, cached: 0, output: 100, total: 200_100 } }),
    response({ id: 's2', ts: at + 2000, model: 'gemini-2.5-pro', tokens: { input: 199_000, cached: 0, output: 100, tool: 5_000, total: 204_100 } }),
    // A model the table prices the same at every length, and one the table does not know: never long.
    response({ id: 'f1', ts: at + 3000, model: 'gemini-2.5-flash', tokens: { input: 900_000, cached: 0, output: 100, total: 900_100 } }),
    response({ id: 'u1', ts: at + 4000, model: 'gemini-3-pro-preview', tokens: { input: 300_000, cached: 0, output: 100, total: 300_100 } }),
  ]
  for (const l of lines) assert.equal(agg.addGeminiLine(l, cur, ctxOf(VIRTUAL)), true)
  const tiers = agg.all().filter((b) => b.source === 'gemini').map((b) => `${b.model}|${b.tier}|${b.input}|${b.requests}`).sort()
  assert.deepEqual(tiers, [
    'gemini-2.5-flash|standard|900000|1',
    'gemini-2.5-pro|long|260000|1',
    'gemini-2.5-pro|standard|404000|2',
    'gemini-3-pro-preview|standard|300000|1',
  ])
  // The long bucket at the long-context rates: (260k − 60k) × $2.50 + 60k × $0.25 + 1.5k × $15 per 1M.
  const long = agg.all().find((b) => b.tier === 'long')!
  const c = costOfBucket(long)
  assert.ok(c && !c.unpriced)
  assert.ok(Math.abs(c.usd - (200_000 * 2.5 + 60_000 * 0.25 + 1_500 * 15) / 1e6) < 1e-12, String(c.usd))
  // The day's cost: the three priced groups summed, the unknown model's tokens named — never $0.00 for it.
  const day = agg.cost(GEMINI_CHECKED, GEMINI_CHECKED, utc, {}, { source: 'gemini' })
  assert.deepEqual([day.unpricedModels, day.unpricedTokens, day.fastUnpricedTokens, day.longUnpricedTokens], [['gemini-3-pro-preview'], 300_100, 0, 0])
  // A long bucket of a model without long-context rates (not one the reader makes — a hand-made one): its tokens are
  // left out and counted apart, beside the fast-mode ones.
  const odd = agg.bucketFor('gemini', long.hour!, long.day, 'gemini-2.5-flash', false, 'long')
  odd.input = 250_000
  odd.output = 10
  odd.requests = 1
  const with2 = agg.cost(GEMINI_CHECKED, GEMINI_CHECKED, utc, {}, { source: 'gemini' })
  assert.deepEqual([with2.longUnpricedTokens, with2.fastUnpricedTokens], [250_010, 0])
  assert.ok(Math.abs(with2.usd - day.usd) < 1e-12)
  // The Models table: the long row names the long-context rates it was priced at, the hand-made one its reason.
  const now = at + 3_600_000
  const rows = modelTable({ agg, tcfg: utc, pricing: {}, now, sources: ['gemini'], models: [], showCost: true },
    rangeFor('today', now, utc, '2026-07-01'), { key: 'usage', dir: 'desc' }, 0).rows
  const row = (model: string, tier: string) => rows.find((r) => r.model === model && r.tier === tier)
  assert.equal(row('gemini-2.5-pro', 'long')?.price, `$2.50 / $15.00 per 1M, list as of ${PRICES_AS_OF}`)
  assert.equal(row('gemini-2.5-pro', 'standard')?.price, `$1.25 / $10.00 per 1M, list as of ${PRICES_AS_OF}`)
  assert.deepEqual([row('gemini-2.5-flash', 'long')?.priced, row('gemini-2.5-flash', 'long')?.price], ['none', 'long-context rate unknown — no rate on file for this tier'])
  assert.equal(row('gemini-3-pro-preview', 'standard')?.price, 'no price on file')
})

// ---------------------------------------------------------------------------
// 2.1 P4 (§3 A3 rules 4, 5, 7; §0a.1): the Windows project key — the three providers of one folder, re-keyed once
// ---------------------------------------------------------------------------

/**
 * The fixture's world with one folder used by all three programs, as on Windows: a Claude Code directory and a Codex
 * `cwd` that keep the folder's case (`/Users/U/App`), and Gemini CLI's marker lower-cased (`/users/u/app`), as Gemini
 * CLI writes it there — POSIX paths with upper case, the fold switched on by `setKeyCase('fold')`.
 */
function foldWorld(): { gemini: string; claude: string; codex: string; claudeDir: string } {
  const w = world()
  fs.writeFileSync(path.join(w.gemini, 'tmp', 'app', '.project_root'), '/users/u/app\n')
  const T = Date.UTC(2026, 8, 30, 9)
  const claudeDir = path.join(w.claude, 'projects', '-Users-U-App')
  fs.mkdirSync(claudeDir, { recursive: true })
  fs.writeFileSync(path.join(claudeDir, 'sess-fold-1.jsonl'), [
    claudeLine({ id: 'cf1', ts: T, cwd: '/Users/U/App', sessionId: 'sess-fold-1', usage: { input: 100, cacheRead: 40, output: 10 }, final: true }),
    claudeLine({ id: 'cf2', ts: T + 3_600_000, cwd: '/Users/U/App', sessionId: 'sess-fold-1', usage: { input: 50, output: 5 }, final: true }),
  ].join('\n') + '\n')
  const rollout = path.join(w.codex, 'sessions', '2026', '09', '30', 'rollout-2026-09-30T09-00-00-thread-fold.jsonl')
  fs.mkdirSync(path.dirname(rollout), { recursive: true })
  fs.writeFileSync(rollout, [codexMeta({ ts: T, id: 'thread-fold', cwd: '/Users/U/App' }), codexTurnContext(T, 'gpt-5.4'), codexTaskStarted(T),
    codexTokenCount({ ts: T + 1000, total: { input: 700, cached: 100, output: 70, total: 770 } })].join('\n') + '\n')
  return { ...w, claudeDir }
}

/** Per provider, the project keys its buckets are kept under. */
function keysBySource(s: Snapshot): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const b of s.buckets) (out[b.source] ??= []).includes(b.project ?? '-') || out[b.source].push(b.project ?? '-')
  for (const k of Object.keys(out)) out[k].sort()
  return out
}

/** §3 A3 rule 5's invariant: per hour (or day, or month) and provider, the sum over every project. */
function sumsByHour(s: Snapshot): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  for (const b of s.buckets) {
    const k = `${b.source}|${b.res}|${b.res === 'h' ? b.hour : b.day}`
    const row = out[k] ?? (out[k] = [0, 0, 0, 0, 0, 0])
    const add = [b.input, b.cacheRead, b.cacheWrite, b.output, b.reasoning, b.requests]
    add.forEach((v, i) => { row[i] += v })
  }
  return out
}

const roundTrip = (a: Aggregator): Snapshot => JSON.parse(JSON.stringify(a.toSnapshot())) as Snapshot

test('2.1 §3 A3 rule 7: a 2.0.0 snapshot with a Claude Code, a Codex and a Gemini CLI bucket for one folder is re-keyed once into one key holding the three providers\' sum, named App; a second start passes no more; a 2.0.0 save over it is mapped in at the next start — the sums per hour and provider equal at every step (the fold by setKeyCase, POSIX paths with upper case)', async () => {
  const w = foldWorld()
  const on: ScanContext = { attribution: 'project', projectSalt: SALT, hashProjects: false }
  const cased = projectKeyOf(SALT, '-Users-U-App')
  const folded = projectKeyOf(SALT, '-users-u-app')
  let passes = 0
  const results: Array<{ merged: number; into: number; left: number }> = []
  /** What the host does at a leader's start: the restore, and the re-key when it is due. */
  const start = (snap: Snapshot): Aggregator => {
    const a = Aggregator.fromSnapshot(snap, 'project', true)
    if (a.needsKeyFold()) {
      passes++
      results.push(a.rekeyProjects(buildRekeyMap(a.cursors, SALT)))
    }
    return a
  }
  try {
    // 2.0.0's world: its rule is `keep` — the case kept, no field. Two rows for one folder: Claude Code and Codex share
    // the cased key, Gemini CLI's lower-cased marker gives another.
    setKeyCase('keep')
    const v200 = new Aggregator()
    await scan(v200, { ctx: on })
    const s200 = roundTrip(v200)
    assert.equal('projectKeyCase' in s200, false)
    assert.deepEqual(keysBySource(s200), { claude: [cased], codex: [cased], gemini: [folded] })
    assert.deepEqual([s200.projects?.[cased]?.name, s200.projects?.[folded]?.name], ['App', 'app'])
    const before = sumsByHour(s200)
    const geminiBefore = totals(v200)
    // A 2.1 start on Windows: the stored snapshot has no field — the re-key runs once.
    setKeyCase('fold')
    const a = start(s200)
    assert.equal(passes, 1)
    assert.deepEqual(results[0], { merged: 1, into: 1, left: 0 })
    const s1 = roundTrip(a)
    // A second start: the field says it — no pass, the figures equal (the mutation that drops the field: 2 passes).
    const b = start(s1)
    assert.equal(passes, 1, 'the second start re-keyed again')
    assert.deepEqual(sumsByHour(roundTrip(b)), before)
    assert.equal(s1.projectKeyCase, 'folded')
    assert.deepEqual(keysBySource(s1), { claude: [folded], codex: [folded], gemini: [folded] })
    assert.deepEqual(Object.keys(s1.projects ?? {}), [folded])
    assert.equal(s1.projects?.[folded]?.name, 'App')
    assert.deepEqual(sumsByHour(s1), before)
    // Gemini CLI's key is folded already: before and after the pass the same key, the same figures.
    assert.deepEqual(totals(a), geminiBefore)
    for (const r of Object.values(s1.sessions)) assert.equal(r.project, folded, r.source)
    for (const [file, c] of Object.entries(s1.cursors)) if (c.project !== undefined) assert.equal(c.project, folded, file)
    // What a fresh read under the fold gives — the re-key is that, without reading a transcript again.
    const fresh = new Aggregator()
    await scan(fresh, { ctx: on })
    assert.deepEqual(keysBySource(roundTrip(fresh)), keysBySource(s1))
    assert.deepEqual(sumsByHour(roundTrip(fresh)), before)
    // A downgrade: a 2.0.0 build saves over the folded snapshot (the field it does not know is dropped) and files a new
    // Claude Code session of the folder under the cased key; its open read positions go on under the folded one.
    setKeyCase('keep')
    const c = Aggregator.fromSnapshot(s1, 'project', true)
    const added = path.join(w.claudeDir, 'sess-fold-2.jsonl')
    fs.writeFileSync(added, claudeLine({ id: 'cf3', ts: Date.UTC(2026, 8, 30, 11), cwd: '/Users/U/App', sessionId: 'sess-fold-2',
      usage: { input: 7, output: 1 }, final: true }) + '\n')
    await scan(c, { ctx: on, files: [added] })
    const s2 = roundTrip(c)
    assert.equal('projectKeyCase' in s2, false)
    assert.deepEqual(keysBySource(s2).claude, [cased, folded].sort())
    const downgraded = sumsByHour(s2)
    assert.notDeepEqual(downgraded, before)
    // Back on 2.1: the pass runs again, maps the new key in and leaves the folded ones as they are.
    setKeyCase('fold')
    const d = start(s2)
    assert.equal(passes, 2)
    assert.deepEqual(results[1], { merged: 1, into: 1, left: 0 })
    const s3 = roundTrip(d)
    assert.deepEqual(keysBySource(s3), { claude: [folded], codex: [folded], gemini: [folded] })
    assert.deepEqual(sumsByHour(s3), downgraded)
    assert.equal(s3.projects?.[folded]?.name, 'App')
    assert.equal(s3.projectKeyCase, 'folded')
    start(s3)
    assert.equal(passes, 2)
  } finally {
    setKeyCase()
  }
})
