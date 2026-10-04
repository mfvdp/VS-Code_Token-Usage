// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 2.1.2 C4 (audit L-5): the history carry (`Aggregator.carryHistory` under `max` and `before`, with the read positions,
 * the fingerprints, the counted Claude ids, the open messages and the day labels) held by generated histories, not by
 * hand-picked cases alone. Each scenario is a seeded list of steps over real transcripts in a temporary directory — the
 * three providers' roots all set there — replayed against the real Aggregator and scan: replies appended (a Claude reply
 * streamed over several lines of one id), transcripts deleted, a Codex rollout archived and unarchived, a Gemini CLI
 * recording deleted and a new one written on its inode, a file or a directory made unreadable and readable again, a save
 * and a restore (also as a 2.1.1 window leaves it), roll-ups with the retention settings raised and lowered, the zone and
 * the day boundary changed, a late line for a folded hour, a Claude transcript copied into a new file (a fork), and at
 * random points a switch (the `max` rule) or *Re-read Token History* (the `before` rule), also twice in a row and over a
 * 2.1.1-shaped snapshot.
 *
 * The generator knows the truth: every reply counted once, at its final figures. Per provider it keeps what the
 * transcripts hold that no scan could read yet (`out`: lines of a file that is unreadable, or written since the last
 * scan) and what a carry was allowed to lose (`lag`, below). The invariants, per provider:
 *  (a) nothing is counted twice: result ≤ truth, after every step;
 *  (b) nothing the stored table held is lost under `max` (result ≥ stored), and the re-read's own figures are never
 *      undercut under either rule (result ≥ re-read);
 *  (c) exact: after every full scan, result = truth − out − lag, where lag is 0 while no transcript of that provider was
 *      ever deleted, stays as it was over a `max` carry that met nothing new, and grows over a carry by at most what the
 *      documented limits allow (`max`: new usage sharing a cell with deleted usage; `before`: deleted usage on or after
 *      the re-read's first day);
 *  (d) a second identical carry over the result changes no total;
 *  (e) lines appended after a carry are each counted once — (c) after the following scans;
 * and a roll-up, a save and a restore change no total. 2.1.2 C5 (audit T-1) adds where the usage lies, not only how much:
 *  (b') per provider, the months wholly before the re-read's first month hold after a carry exactly what the stored table
 *       held there, under both rules (the verifier's block; a `before` that dropped them passed (a)–(e));
 *  (c') after every full scan, per provider whose lag is 0, each month holds the truth of the replies of that month;
 *  (f)  with attribution on, per provider whose lag is 0, that never lost a transcript and whose files a carry always
 *       read, each project holds exactly the truth of its transcripts, and no figure lies under no project;
 *  (g)  a session record never holds more than its transcript gave.
 *
 * Excluded by design, each with the sentence of docs/counting.md that says so:
 *  - a 2.1.1-shaped snapshot after a change of zone or day boundary, and a zone change before the first roll-up after it
 *    ("days formed before, or while a 2.1.1 window saved the snapshot, are compared under the zone and boundary of the
 *    first roll-up after it, and usage near midnight of such a day can be counted twice when the zone or boundary had
 *    changed before");
 *  - a fork of a transcript with a reply older than 40 days, or a copy read after its replies passed 43 days ("A copy of
 *    a reply older than 45 days … is counted again");
 *  - under `max` (and `before` where a file cannot be read), usage the reading cannot give and usage it reads that the
 *    snapshot did not hold yet sharing one cell ("the figure is the larger of the two, not their sum"): the lag may grow
 *    by at most the new usage;
 *  - under `before`, a deleted transcript's usage on or after the re-read's first day ("a transcript deleted although its
 *    usage lies after that day loses that usage"): no bound beyond (a) and (b);
 *  - a reply's last lines read more than seven days after they were written, behind 4000 replies of other files ("a
 *    reply of the last seven days whose last line has not come yet is let go after the finished ones");
 *  - a 2.1.1 window's save followed by a fork, or before a fork's copy is read, once 4000 newer replies pushed the copied
 *    ones out of the open messages ("A 2.1.1 window passes over the table and counts a copy as before");
 *  - (2.1.2 C5, L-6) a fork of a reply still being written in a history with the 4100-reply burst ("A reply copied into a
 *    fork while it was still being written, read again more than seven days later in a re-read behind 4,000 replies of
 *    other files, keeps the copy's figures");
 *  - the tool table ("the tool calls of the hours near midnight in the last 90 days can be counted twice in the tool
 *    table — the token figures are not affected"): only the token figures are compared;
 *  - (b') and (c') after any change of zone or day boundary: the months are compared under UTC with the day from 00:00
 *    (the months a roll-up formed under another zone hold its days — "The roll-up folds hours into local days under the
 *    time zone and `tokenPace.dayBoundaryHour` of that moment, and a day it has formed keeps its date");
 *  - (f) and (g) for Claude Code after a fork: a reply's later lines grow the project and the session record of the file
 *    its first line was read in, the copy's or the original's ("A reply whose lines span two hours stays with its
 *    project"); (f) for a provider with a project folded ("the figures fold into *other projects* with their sums exact").
 *
 * A failing scenario prints its seed and its steps. TP_CARRY_SEEDS=<first>:<count> runs other seeds (a fresh batch).
 */

import { strict as assert } from 'node:assert'
import { after, test } from 'node:test'
import * as fs from 'fs'
import * as path from 'path'
import { Aggregator, CarryRule } from '../src/agg'
import { configureRoots, transcriptMayBeThere } from '../src/discover'
import { scan, ScanContext } from '../src/scan'
import { Source } from '../src/types'
import { OTHER_PROJECTS } from '../src/project'
import { TimeConfig } from '../src/time'
import { claudeLine, codexMeta, codexTokenCount, codexTurnContext, iso, tmpDir } from './fixtures/helpers'

after(() => { configureRoots() })

const MIN = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000
const T_BASE = Date.UTC(2026, 2, 1, 10, 0)
const PROVIDERS: Source[] = ['claude', 'codex', 'gemini']
const ZONES = ['utc', 'Asia/Tokyo', 'America/New_York', 'Europe/Berlin']
const BOUNDARIES = [0, 4, 6]
const HOUR_RETENTION = [1, 2, 7, 45, 90]
const RETENTION = [60, 120, 400]

/** mulberry32: a small seeded generator — never Math.random. */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Figures = { input: number; output: number; requests: number }
const zero = (): Figures => ({ input: 0, output: 0, requests: 0 })
const addTo = (a: Figures, b: Figures, sign = 1): void => { a.input += sign * b.input; a.output += sign * b.output; a.requests += sign * b.requests }

/** `at`: when it was written (the clock of the scenario); `cont`: a later line of a Claude reply. */
interface Line { text: string; delta: Figures; seen: boolean; at?: number; cont?: boolean }
interface FileState {
  provider: Source
  path: string
  dir: string
  lines: Line[]
  deleted: boolean
  locked: boolean
  /** Codex: the cumulative total of the rollout. */
  codexTotal: number
  /** Claude: the ids of replies opened in this file and not final yet, with the time of their first line. */
  open: string[]
  openAt: Map<string, number>
  /** The time of the newest reply. */
  newest: number
  /** The time of the oldest reply. */
  oldest: number
  archived: boolean
  livePath: string
  archivedPath: string
  /** A Claude transcript a fork copied another one into. */
  forkCopy?: boolean
}

class CarryFailure extends Error {}

interface ScenarioOpts { faults: boolean }

async function runScenario(seed: number, opts: ScenarioOpts, steps: number): Promise<void> {
  const rnd = prng(seed)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1))
  const log: string[] = []
  const dir = tmpDir('carry')
  const claudeHome = path.join(dir, 'claude-home')
  const codexHome = path.join(dir, 'codex-home')
  const geminiHome = path.join(dir, 'gemini-home')
  for (const d of [path.join(claudeHome, 'projects'), path.join(codexHome, 'sessions'), path.join(codexHome, 'archived_sessions'), path.join(geminiHome, 'tmp')]) {
    fs.mkdirSync(d, { recursive: true })
  }
  configureRoots({ claude: [claudeHome], codex: [codexHome], gemini: [geminiHome] })

  let now = T_BASE
  const realNow = Date.now
  Date.now = () => now
  const files: FileState[] = []
  const lockedDirs = new Set<string>()
  const truth: Record<Source, Figures> = { claude: zero(), codex: zero(), gemini: zero() }
  const lag: Record<Source, Figures> = { claude: zero(), codex: zero(), gemini: zero() }
  const deletedEver: Record<Source, boolean> = { claude: false, codex: false, gemini: false }
  const claudeMsgs = new Map<string, { input: number; output: number }>()
  const msgFirst = new Map<string, number>()
  let n = 0
  let tcfg: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
  let hourRet = 45
  let ret = 400
  let attribution: 'none' | 'project' | 'session' = 'none'
  let names = false
  let zoneChanged = false
  let legacyNoZoneUntilRollup = false
  let fillerUsed = false
  let legacySaved = false
  /** 2.1.2 C5 (audit T-1): a Claude transcript was ever forked. */
  let forked = false
  /** 2.1.2 C5 (L-6, seed 2000644): a fork copied a reply still being written. */
  let forkOfOpen = false
  /** 2.1.2 C5 (audit T-1): a carry with attribution on met a stored file of the provider it could not read. */
  const unattributedRisk: Record<Source, boolean> = { claude: false, codex: false, gemini: false }
  const ctx = (): ScanContext => ({ attribution, projectSalt: 'salt', hashProjects: !names })
  const restore = (s: unknown): Aggregator => {
    const a = Aggregator.fromSnapshot(s === undefined ? undefined : JSON.parse(JSON.stringify(s)), attribution, names)
    a.timeConfig = tcfg
    return a
  }
  let agg = restore(undefined)

  const fail = (what: string): never => {
    throw new CarryFailure(`seed ${seed} (faults ${opts.faults}): ${what}\nsteps:\n  ${log.join('\n  ')}`)
  }
  const totalsOf = (a: Aggregator): Record<Source, Figures> => {
    const t: Record<Source, Figures> = { claude: zero(), codex: zero(), gemini: zero() }
    for (const b of a.all()) addTo(t[b.source], { input: b.input, output: b.output, requests: b.requests })
    return t
  }
  const outOf = (): Record<Source, Figures> => {
    const o: Record<Source, Figures> = { claude: zero(), codex: zero(), gemini: zero() }
    for (const f of files) if (!f.deleted) for (const l of f.lines) if (!l.seen) addTo(o[f.provider], l.delta)
    return o
  }
  const eq = (a: Figures, b: Figures): boolean => a.input === b.input && a.output === b.output && a.requests === b.requests
  const le = (a: Figures, b: Figures): boolean => a.input <= b.input && a.output <= b.output && a.requests <= b.requests
  const sub = (a: Figures, b: Figures): Figures => ({ input: a.input - b.input, output: a.output - b.output, requests: a.requests - b.requests })
  const show = (f: Figures): string => `${f.input}/${f.output}/${f.requests}`

  /** (a) after every step. */
  const checkNoDouble = (where: string): void => {
    const r = totalsOf(agg)
    for (const p of PROVIDERS) if (!le(r[p], truth[p])) fail(`${where}: ${p} counted twice — result ${show(r[p])} > truth ${show(truth[p])}`)
  }
  /** (c) after a full scan. */
  const checkExact = (where: string): void => {
    const r = totalsOf(agg)
    const out = outOf()
    for (const p of PROVIDERS) {
      const want = sub(sub(truth[p], out[p]), lag[p])
      if (!eq(r[p], want)) fail(`${where}: ${p} result ${show(r[p])} ≠ truth ${show(truth[p])} − out ${show(out[p])} − lag ${show(lag[p])} = ${show(want)}`)
    }
    // 2.1.2 C5 (audit T-1): with attribution on, where nothing of the provider was lost, deleted or carried from a file
    // the reading could not read, every figure lies under the project of the transcript it came from — none under no
    // project. Excluded: Claude Code after a fork (a reply's later lines grow the project of the file its first line was
    // read in, the copy's or the original's — "a later line of the message grows that bucket, whichever file it is in"),
    // and a provider with a project folded into other projects.
    if (attribution !== 'none') {
      const internals = agg as unknown as { cursors: Map<string, { project?: string }>; sessionMap: Map<string, { project: string }> }
      for (const p of PROVIDERS) {
        if (!eq(lag[p], zero()) || deletedEver[p] || unattributedRisk[p] || (p === 'claude' && forked)) continue
        const want = new Map<string, Figures>()
        let mapped = true
        for (const f of files) {
          if (f.provider !== p || f.deleted) continue
          const seen = zero()
          for (const l of f.lines) if (l.seen) addTo(seen, l.delta)
          if (eq(seen, zero())) continue
          const key = internals.cursors.get(f.path)?.project ?? internals.sessionMap.get(f.path)?.project
          if (key === undefined) { mapped = false; break }
          if (!want.has(key)) want.set(key, zero())
          addTo(want.get(key)!, seen)
        }
        const got = new Map<string, Figures>()
        for (const b of agg.all()) {
          if (b.source !== p) continue
          const key = b.project ?? '(none)'
          if (key === OTHER_PROJECTS) mapped = false
          if (!got.has(key)) got.set(key, zero())
          addTo(got.get(key)!, { input: b.input, output: b.output, requests: b.requests })
        }
        if (!mapped) continue
        for (const k of new Set([...want.keys(), ...got.keys()])) {
          const a = want.get(k) ?? zero(), b = got.get(k) ?? zero()
          if (!eq(a, b)) fail(`${where}: ${p} project ${JSON.stringify(k)}: result ${show(b)} ≠ truth ${show(a)}`)
        }
      }
    }
    // 2.1.2 C5 (audit T-1): a session record never holds more than its transcript gave (not Claude Code after a fork, above).
    {
      const sessions = (agg as unknown as { sessionMap: Map<string, { source: Source; input: number; output: number; requests: number }> }).sessionMap
      for (const f of files) {
        if (f.deleted || (f.provider === 'claude' && forked)) continue
        const rec = sessions.get(f.path)
        if (rec === undefined) continue
        const seen = zero()
        for (const l of f.lines) if (l.seen) addTo(seen, l.delta)
        const has = { input: rec.input, output: rec.output, requests: rec.requests }
        if (!le(has, seen)) fail(`${where}: the session record of ${path.basename(f.path)} holds ${show(has)} > its transcript's ${show(seen)}`)
      }
    }
    // 2.1.2 C5 (audit T-1, the verifier's (c')): where nothing was lost, the usage lies in the month it was used in (UTC,
    // boundary 0 throughout).
    if (zoneChanged) return
    for (const p of PROVIDERS) {
      if (!eq(lag[p], zero())) continue
      const tm = new Map<string, Figures>()
      for (const f of files) {
        if (f.provider !== p) continue
        for (const l of f.lines) {
          if (!l.seen || eq(l.delta, zero())) continue
          const j = JSON.parse(l.text)
          const id = j.message?.id
          const ts = (id !== undefined ? msgFirst.get(id) : undefined) ?? Date.parse(j.timestamp)
          const m = new Date(ts).toISOString().slice(0, 7)
          if (!tm.has(m)) tm.set(m, zero())
          addTo(tm.get(m)!, l.delta)
        }
      }
      const rm = new Map<string, Figures>()
      for (const b of agg.all()) {
        if (b.source !== p) continue
        const m = b.res === 'm' ? b.day : b.day.slice(0, 7)
        if (!rm.has(m)) rm.set(m, zero())
        addTo(rm.get(m)!, { input: b.input, output: b.output, requests: b.requests })
      }
      for (const m of new Set([...tm.keys(), ...rm.keys()])) {
        const a = tm.get(m) ?? zero(), b = rm.get(m) ?? zero()
        if (!eq(a, b)) fail(`${where}: ${p} month ${m}: result ${show(b)} ≠ truth ${show(a)}`)
      }
    }
  }
  const unchanged = (before: Record<Source, Figures>, where: string): void => {
    const r = totalsOf(agg)
    for (const p of PROVIDERS) if (!eq(r[p], before[p])) fail(`${where}: ${p} ${show(before[p])} → ${show(r[p])}`)
  }

  const readable = (f: FileState): boolean => !f.deleted && !f.locked && !lockedDirs.has(f.dir)
  const withWritable = (f: FileState, write: () => void): void => {
    const dirLocked = lockedDirs.has(f.dir)
    if (dirLocked) fs.chmodSync(f.dir, 0o755)
    if (f.locked) fs.chmodSync(f.path, 0o644)
    try { write() } finally {
      if (f.locked) fs.chmodSync(f.path, 0o000)
      if (dirLocked) fs.chmodSync(f.dir, 0o000)
    }
  }
  const writeLine = (f: FileState, text: string, delta: Figures, cont = false): void => {
    withWritable(f, () => fs.appendFileSync(f.path, `${text}\n`))
    f.lines.push({ text, delta, seen: false, at: now, cont })
    addTo(truth[f.provider], delta)
  }

  // ------------------------------------------------------------- the providers' lines
  const claudeReply = (f: FileState, ts: number, final: boolean, id = `msg_${seed}_${++n}`): void => {
    const input = int(1, 50) * 10
    const output = int(1, 20)
    const prev = claudeMsgs.get(id)
    const delta: Figures = prev
      ? { input: Math.max(0, input - prev.input), output: Math.max(0, output - prev.output), requests: 0 }
      : { input, output, requests: 1 }
    claudeMsgs.set(id, { input: Math.max(prev?.input ?? 0, input), output: Math.max(prev?.output ?? 0, output) })
    if (!prev) msgFirst.set(id, ts)
    // A reply streams over seconds: only one written now stays open (a late or old one is written whole).
    const open = !final && ts >= now - HOUR
    writeLine(f, claudeLine({ id, ts, final: !open, cwd: null, sessionId: null, model: pick(['claude-opus-4-6', 'claude-sonnet-4-5']), usage: { input, output } }), delta)
    if (open && !f.open.includes(id)) { f.open.push(id); f.openAt.set(id, ts) }
    f.newest = Math.max(f.newest, ts)
    f.oldest = Math.min(f.oldest, ts)
  }
  /** A later line of an open reply: its figures grow (never shrink), maybe its last. */
  const claudeContinue = (f: FileState, force = false): void => {
    const id = f.open[Math.floor(rnd() * f.open.length)]
    const prev = claudeMsgs.get(id)!
    const output = prev.output + int(0, 300)
    const final = force || rnd() < 0.6
    const ts = f.openAt.get(id)! + int(1, 30) * 1000
    const delta: Figures = { input: 0, output: output - prev.output, requests: 0 }
    claudeMsgs.set(id, { input: prev.input, output })
    writeLine(f, claudeLine({ id, ts, final, cwd: null, sessionId: null, usage: { input: prev.input, output } }), delta, true)
    if (final) { f.open = f.open.filter((x) => x !== id); f.openAt.delete(id) }
    f.newest = Math.max(f.newest, ts)
  }
  /** Every reply still streaming ends before time moves on: a reply streams for seconds, not for hours. */
  const closeAll = (): void => {
    for (const f of live('claude')) while (f.open.length > 0) claudeContinue(f, true)
  }
  const codexTurn = (f: FileState, ts: number): void => {
    const input = int(1, 40) * 100
    const output = int(1, 30) * 10
    const last = { input, output, total: input + output }
    f.codexTotal += last.total
    writeLine(f, codexTokenCount({ ts, total: { input: f.codexTotal, output: 0, total: f.codexTotal }, last }), { input, output, requests: 1 })
    f.newest = Math.max(f.newest, ts)
    f.oldest = Math.min(f.oldest, ts)
  }
  const geminiResponse = (f: FileState, ts: number): void => {
    const input = int(1, 40) * 50
    const output = int(1, 30) * 5
    const id = `g-${seed}-${++n}`
    writeLine(f, JSON.stringify({ id, timestamp: iso(ts), type: 'gemini', content: [{ text: 'synthetic' }], tokens: { input, output, cached: 0, thoughts: 0, tool: 0, total: input + output }, model: 'gemini-2.5-pro' }), { input, output, requests: 1 })
    f.newest = Math.max(f.newest, ts)
    f.oldest = Math.min(f.oldest, ts)
  }
  const newFile = (provider: Source, ts: number): FileState => {
    const k = ++n
    let p: string
    let d: string
    let archivedPath = ''
    if (provider === 'claude') {
      d = path.join(claudeHome, 'projects', `-home-u-p${k % 3}`)
      p = path.join(d, `sess-${seed}-${k}.jsonl`)
    } else if (provider === 'codex') {
      const day = new Date(ts).toISOString().slice(0, 10).split('-')
      d = path.join(codexHome, 'sessions', ...day)
      const name = `rollout-${new Date(ts).toISOString().slice(0, 19).replace(/:/g, '-')}-thread-${seed}-${k}.jsonl`
      p = path.join(d, name)
      archivedPath = path.join(codexHome, 'archived_sessions', name)
    } else {
      d = path.join(geminiHome, 'tmp', `proj${k % 2}`, 'chats')
      p = path.join(d, `session-${seed}-${k}.jsonl`)
    }
    fs.mkdirSync(d, { recursive: true })
    if (lockedDirs.has(d)) fs.chmodSync(d, 0o755)
    fs.writeFileSync(p, '')
    if (lockedDirs.has(d)) fs.chmodSync(d, 0o000)
    const f: FileState = { provider, path: p, dir: d, lines: [], deleted: false, locked: false, codexTotal: 0, open: [], openAt: new Map(), newest: ts, oldest: ts, archived: false, livePath: p, archivedPath }
    files.push(f)
    if (provider === 'codex') {
      writeLine(f, codexMeta({ ts, id: `thread-${seed}-${k}`, cwd: `/home/u/c${k % 2}` }), zero())
      writeLine(f, codexTurnContext(ts, 'gpt-5.4'), zero())
    } else if (provider === 'gemini') {
      writeLine(f, JSON.stringify({ sessionId: `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`, projectHash: 'synthetic', startTime: iso(ts), lastUpdated: iso(ts), kind: 'main' }), zero())
    }
    return f
  }
  const reply = (f: FileState, ts: number): void => {
    if (f.provider === 'claude') {
      if (f.open.length > 0 && rnd() < 0.5) claudeContinue(f)
      else claudeReply(f, ts, rnd() < 0.7)
    } else if (f.provider === 'codex') codexTurn(f, ts)
    else geminiResponse(f, ts)
  }
  const live = (provider?: Source): FileState[] => files.filter((f) => !f.deleted && (provider === undefined || f.provider === provider))
  const markSeen = (only?: Set<string>): void => {
    for (const f of files) {
      if (!readable(f) || (only && !only.has(f.path))) continue
      for (const l of f.lines) l.seen = true
    }
  }
  const deleteFile = (f: FileState): void => {
    withWritable({ ...f, locked: false }, () => fs.rmSync(f.path))
    f.locked = false
    f.deleted = true
    deletedEver[f.provider] = true
    // What no scan read before the file went never reached Token Pace: it leaves the truth.
    for (const l of f.lines) if (!l.seen) addTo(truth[f.provider], l.delta, -1)
    // A reply open in it never goes on.
    f.open = []
    f.openAt.clear()
  }
  const appendSome = (count: number): void => {
    for (let i = 0; i < count; i++) {
      const provider = pick(PROVIDERS)
      const candidates = live(provider)
      const f = candidates.length === 0 || rnd() < 0.15 ? newFile(provider, now - int(0, 50) * MIN) : pick(candidates)
      reply(f, now - int(0, 50) * MIN)
    }
  }

  // ------------------------------------------------------------------- the carry
  const carry = async (rule: CarryRule, legacy: boolean, between: number, twice: boolean): Promise<void> => {
    const stored = totalsOf(agg)
    // A provider with a stored file the re-read cannot read: its usage there is held by the stored cells alone.
    const unread: Record<Source, boolean> = { claude: false, codex: false, gemini: false }
    for (const f of files) if (!f.deleted && !readable(f) && f.lines.some((l) => l.seen)) unread[f.provider] = true
    for (const p of PROVIDERS) if (unread[p]) unattributedRisk[p] = true
    const snap = JSON.parse(JSON.stringify(agg.toSnapshot()))
    if (legacy) { delete snap.goneFiles; delete snap.claudeSeen; delete snap.dayLabels }
    appendSome(between)
    const outBefore = outOf()
    if (rule === 'max') {
      attribution = rnd() < 0.8 ? 'project' : 'session'
      names = rnd() < 0.5
    }
    const reread = async (): Promise<Aggregator> => {
      const a = Aggregator.fromSnapshot(undefined, attribution, names)
      a.timeConfig = tcfg
      await scan(a, { ctx: ctx() })
      // The worker's answer, read back as the host does.
      return restore(a.toSnapshot())
    }
    const re = await reread()
    markSeen()
    const outAfter = outOf()
    const own = totalsOf(re)
    // 2.1.2 C5 (audit T-1, the verifier's (b')): the months wholly before the re-read's first month hold exactly what the
    // stored table held there —
    // under both rules (the re-read has nothing there). UTC, boundary 0 throughout only.
    const monthsOf = (a: Aggregator, p: Source): Map<string, Figures> => {
      const m = new Map<string, Figures>()
      for (const b of a.all()) {
        if (b.source !== p) continue
        const k = b.res === 'm' ? b.day : b.day.slice(0, 7)
        if (!m.has(k)) m.set(k, zero())
        addTo(m.get(k)!, { input: b.input, output: b.output, requests: b.requests })
      }
      return m
    }
    const firstMonth = new Map<Source, string>()
    for (const b of re.all()) {
      const k = b.res === 'm' ? b.day : b.day.slice(0, 7)
      const have = firstMonth.get(b.source)
      if (have === undefined || k < have) firstMonth.set(b.source, k)
    }
    const storedMonths = Object.fromEntries(PROVIDERS.map((p) => [p, monthsOf(agg, p)])) as Record<Source, Map<string, Figures>>
    re.carryHistory(Aggregator.carryFrom(snap), now, rule, transcriptMayBeThere)
    const result = totalsOf(re)
    if (!zoneChanged) {
      for (const p of PROVIDERS) {
        const fm = firstMonth.get(p)
        const rm = monthsOf(re, p)
        for (const [m, s] of storedMonths[p]) {
          if (fm !== undefined && m >= fm) continue
          const r = rm.get(m) ?? zero()
          if (!eq(r, s)) fail(`carry ${rule}: ${p} month ${m} before the re-read's first month ${fm}: stored ${show(s)} → result ${show(r)}`)
        }
      }
    }
    for (const p of PROVIDERS) {
      if (!le(result[p], truth[p])) fail(`carry ${rule}: ${p} counted twice — ${show(result[p])} > truth ${show(truth[p])}`)
      if (!le(own[p], result[p])) fail(`carry ${rule}: ${p} the re-read's own ${show(own[p])} undercut — ${show(result[p])}`)
      if (rule === 'max' && !le(stored[p], result[p])) fail(`carry max: ${p} stored ${show(stored[p])} lost — ${show(result[p])}`)
      const newLag = sub(sub(truth[p], outAfter[p]), result[p])
      const met = sub(outBefore[p], outAfter[p])
      if (!deletedEver[p] && !unread[p]) {
        if (!eq(newLag, zero())) fail(`carry ${rule}: ${p} nothing deleted or unreadable, yet result ${show(result[p])} ≠ truth − out ${show(sub(truth[p], outAfter[p]))}`)
      } else if (rule === 'max' || unread[p]) {
        // Documented: usage the reading cannot give (deleted, or in a file it cannot read — under `before` the provider
        // then keeps the larger-of-two rule) and usage it reads that the snapshot did not hold yet, sharing one cell, keep
        // the larger of the two.
        if (!le(newLag, { input: lag[p].input + met.input, output: lag[p].output + met.output, requests: lag[p].requests + met.requests })) {
          fail(`carry ${rule}: ${p} lost ${show(newLag)} beyond the earlier ${show(lag[p])} and the new usage ${show(met)}`)
        }
        // Met nothing new: nothing more is lost (a file readable again may give back what an earlier carry could not).
        if (eq(met, zero()) && !le(newLag, lag[p])) fail(`carry ${rule}: ${p} met nothing new, yet the lag grew ${show(lag[p])} → ${show(newLag)}`)
      }
      lag[p] = newLag
    }
    if (twice) {
      // (d) a second identical carry over the result changes nothing.
      const again = await reread()
      again.carryHistory(Aggregator.carryFrom(JSON.parse(JSON.stringify(re.toSnapshot()))), now, rule, transcriptMayBeThere)
      const t2 = totalsOf(again)
      for (const p of PROVIDERS) if (!eq(t2[p], result[p])) fail(`a second carry (${rule}): ${p} ${show(result[p])} → ${show(t2[p])}`)
    }
    agg = re
    const before = totalsOf(agg)
    agg.rollup(now, hourRet, ret, tcfg)
    unchanged(before, `the roll-up after the carry (${rule})`)
  }

  // ------------------------------------------------------------------- the history
  try {
    // A history the first start finds: transcripts written over the last 150 days.
    for (let i = 0; i < int(3, 8); i++) {
      const provider = pick(PROVIDERS)
      const start = now - int(1, 150) * DAY
      const f = newFile(provider, start)
      for (let k = 0; k < int(1, 6); k++) reply(f, Math.min(now - MIN, start + k * int(1, 30) * HOUR))
    }
    log.push('history')
    await scan(agg, { ctx: ctx() })
    markSeen()
    checkExact('the first scan')

    for (let step = 0; step < steps; step++) {
      const r = rnd()
      const before = totalsOf(agg)
      if (r < 0.2) {
        const k = int(1, 4)
        log.push(`append ${k}`)
        appendSome(k)
        unchanged(before, 'append without a scan')
      } else if (r < 0.32) {
        log.push('scan')
        await scan(agg, { ctx: ctx() })
        markSeen()
        checkExact('a full scan')
      } else if (r < 0.37) {
        const picked = live().filter(() => rnd() < 0.5).map((f) => f.path)
        log.push(`scan files ${picked.length}`)
        await scan(agg, { ctx: ctx(), files: picked })
        markSeen(new Set(picked))
        checkNoDouble('a scan of changed files')
      } else if (r < 0.45) {
        let d = rnd() < 0.5 ? int(1, 23) * HOUR : int(1, 12) * DAY
        closeAll()
        // Excluded: a reply's last lines read more than a week after they were written, behind 4000 replies of other
        // files ("a reply of the last seven days whose last line has not come yet is let go after the finished ones") —
        // read before the clock moves that far, and while a file that cannot be read holds such lines, the clock moves
        // less.
        const unread = files.filter((f) => f.provider === 'claude' && !f.deleted).flatMap((f) => f.lines.filter((l) => l.cont && !l.seen).map((l) => ({ f, l })))
        if (d > 6 * DAY && unread.some((x) => readable(x.f))) {
          await scan(agg, { ctx: ctx() })
          markSeen()
          checkExact('the scan before a long pause')
        }
        for (const x of unread) if (!readable(x.f)) d = Math.min(d, (x.l.at ?? now) + 6 * DAY - now)
        // Excluded with the forks above: a copy read only after its replies are older than the 45 days of counted ids
        // ("A copy of a reply older than 45 days … is counted again") — the clock stops short while a copy is unread.
        for (const g of files) {
          if (g.forkCopy === true && !g.deleted && g.lines.some((l) => !l.seen)) d = Math.min(d, g.oldest + 43 * DAY - now)
        }
        if (d <= 0) continue
        now += d
        log.push(`advance ${Math.round(d / HOUR)}h`)
      } else if (r < 0.52) {
        log.push(`rollup ${hourRet}/${ret} ${tcfg.zone}+${tcfg.dayBoundaryHour}`)
        agg.rollup(now, hourRet, ret, tcfg)
        legacyNoZoneUntilRollup = false
        unchanged(before, 'a roll-up')
      } else if (r < 0.56) {
        if (rnd() < 0.5) hourRet = pick(HOUR_RETENTION)
        else ret = pick(RETENTION)
        log.push(`settings hourRetentionDays ${hourRet} retentionDays ${ret}`)
      } else if (r < 0.59) {
        if (legacyNoZoneUntilRollup) continue
        tcfg = { ...tcfg, ...(rnd() < 0.6 ? { zone: pick(ZONES) } : { dayBoundaryHour: pick(BOUNDARIES) }) }
        agg.timeConfig = tcfg
        zoneChanged = true
        log.push(`zone ${tcfg.zone}+${tcfg.dayBoundaryHour}`)
      } else if (r < 0.63) {
        // Claude Code and Gemini CLI delete a transcript after 30 days; now and then a user deletes one sooner.
        const old = live().filter((f) => f.provider !== 'codex' && (now - f.newest > 30 * DAY || rnd() < 0.15))
        if (old.length === 0) continue
        const f = pick(old)
        log.push(`delete ${path.basename(f.path)}`)
        deleteFile(f)
      } else if (r < 0.66) {
        const rollouts = live('codex')
        if (rollouts.length === 0) continue
        const f = pick(rollouts)
        const to = f.archived ? f.livePath : f.archivedPath
        fs.mkdirSync(path.dirname(to), { recursive: true })
        fs.renameSync(f.path, to)
        f.archived = !f.archived
        f.path = to
        f.dir = path.dirname(to)
        log.push(`${f.archived ? 'archive' : 'unarchive'} ${path.basename(to)}`)
      } else if (r < 0.69) {
        // A late line: a reply for an hour long folded, appended to a Claude transcript.
        const f = live('claude').find(() => rnd() < 0.5)
        if (!f) continue
        const back = int(2, 200) * DAY
        log.push(`late ${Math.round(back / DAY)}d`)
        claudeReply(f, now - back, true)
      } else if (r < 0.72) {
        // A fork: a Claude transcript copied whole into a new file (claude --resume --fork-session), then written on.
        // Excluded: a 2.1.1 window drops the counted ids, and once 4000 newer replies pushed a reply out of the open ones
        // its copy counts again ("A 2.1.1 window passes over the table and counts a copy as before").
        // Excluded too (2.1.2 C5, found at seed 2000644): a fork of a reply still being written, in a history with the
        // 4100-reply burst — a re-read more than seven days later may read the copy, then the burst, then the original,
        // whose later lines are then passed over ("A reply copied into a fork while it was still being written …").
        const f = live('claude').find((x) => readable(x) && x.lines.every((l) => l.seen) && now - x.oldest < 40 * DAY)
        if (!f || (legacySaved && fillerUsed) || (fillerUsed && f.open.length > 0)) continue
        if (f.open.length > 0) forkOfOpen = true
        const g = newFile('claude', now)
        g.forkCopy = true
        forked = true
        withWritable(g, () => fs.appendFileSync(g.path, f.lines.map((l) => `${l.text}\n`).join('')))
        for (const l of f.lines) g.lines.push({ text: l.text, delta: zero(), seen: false })
        g.oldest = f.oldest
        log.push(`fork ${path.basename(f.path)} → ${path.basename(g.path)}`)
        claudeReply(g, now - MIN, true)
      } else if (r < 0.74) {
        // A Gemini CLI recording deleted, and a new one written on the inode it freed (the file system's reuse).
        const f = live('gemini').find((x) => readable(x) && x.lines.every((l) => l.seen))
        if (!f) continue
        const k = ++n
        const to = path.join(f.dir, `session-${seed}-${k}.jsonl`)
        fs.renameSync(f.path, to)
        fs.writeFileSync(to, '')
        f.deleted = true
        deletedEver.gemini = true
        const g: FileState = { ...f, path: to, lines: [], deleted: false, locked: false, open: [], openAt: new Map(), newest: now, oldest: now, livePath: to }
        files.push(g)
        writeLine(g, JSON.stringify({ sessionId: `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`, projectHash: 'synthetic', startTime: iso(now), lastUpdated: iso(now), kind: 'main' }), zero())
        for (let i = 0; i < f.lines.length + 2; i++) geminiResponse(g, now - int(0, 50) * MIN)
        log.push(`gemini reuse ${path.basename(f.path)} → ${path.basename(to)}`)
      } else if (r < 0.79 && opts.faults) {
        if (rnd() < 0.5) {
          const f = pick(files)
          if (f.deleted) continue
          f.locked = !f.locked
          withWritable({ ...f, locked: false }, () => fs.chmodSync(f.path, f.locked ? 0o000 : 0o644))
          log.push(`${f.locked ? 'lock' : 'unlock'} file ${path.basename(f.path)}`)
        } else {
          const dirs = [...new Set(files.filter((f) => f.provider !== 'codex').map((f) => f.dir))]
          if (dirs.length === 0) continue
          const d = pick(dirs)
          if (lockedDirs.has(d)) { fs.chmodSync(d, 0o755); lockedDirs.delete(d) } else { fs.chmodSync(d, 0o000); lockedDirs.add(d) }
          log.push(`${lockedDirs.has(d) ? 'lock' : 'unlock'} dir ${path.relative(dir, d)}`)
        }
      } else if (r < 0.84) {
        // Excluded with the forks above: a 2.1.1 window's save while a fork's copy is unread, once 4000 newer replies
        // pushed the copied ones out of the open messages.
        const forkUnread = files.some((f) => f.forkCopy === true && !f.deleted && f.lines.some((l) => !l.seen))
        const legacy = rnd() < 0.3 && !zoneChanged && !(fillerUsed && forkUnread)
        log.push(`save and restore${legacy ? ' (a 2.1.1 window)' : ''}`)
        const s = JSON.parse(JSON.stringify(agg.toSnapshot()))
        if (legacy) {
          delete s.goneFiles; delete s.claudeSeen; delete s.dayLabels
          legacyNoZoneUntilRollup = true
          legacySaved = true
        }
        agg = restore(s)
        unchanged(before, 'a save and a restore')
      } else if (r < 0.86 && !fillerUsed && !forkOfOpen && !(legacySaved && files.some((f) => f.forkCopy === true && !f.deleted && f.lines.some((l) => !l.seen)))) {
        // 4100 replies of two to five days ago in one new transcript (a history restored, a burst of agents): more than
        // the open messages hold, so a reply read before them is let go — one still streaming is kept (F-3).
        fillerUsed = true
        const g = newFile('claude', now)
        const text: string[] = []
        for (let i = 0; i < 4100; i++) {
          const id = `fill_${seed}_${i}`
          claudeMsgs.set(id, { input: 1, output: 1 })
          text.push(claudeLine({ id, ts: now - 2 * DAY - i * MIN, final: true, cwd: null, sessionId: null, usage: { input: 1, output: 1 } }))
        }
        withWritable(g, () => fs.appendFileSync(g.path, text.map((l) => `${l}\n`).join('')))
        for (const l of text) g.lines.push({ text: l, delta: { input: 1, output: 1, requests: 1 }, seen: false })
        truth.claude.input += 4100
        truth.claude.output += 4100
        truth.claude.requests += 4100
        log.push('filler 4100')
      } else {
        const rule: CarryRule = rnd() < 0.5 ? 'max' : 'before'
        const forkUnread = files.some((f) => f.forkCopy === true && !f.deleted && f.lines.some((l) => !l.seen))
        const legacy = rnd() < 0.2 && !zoneChanged && !(fillerUsed && forkUnread)
        // A carry over a 2.1.1 snapshot drops the counted ids as a 2.1.1 window's save does (the forks above).
        if (legacy) legacySaved = true
        const between = rnd() < 0.3 ? int(1, 3) : 0
        const twice = rnd() < 0.4
        log.push(`carry ${rule}${legacy ? ' (2.1.1 snapshot)' : ''}${between ? ` +${between} between` : ''}${twice ? ' twice' : ''}`)
        await carry(rule, legacy, between, twice)
      }
      checkNoDouble(`after step ${step}`)
    }
    // The end: every fault lifted, every file read — every invariant once more.
    for (const d of lockedDirs) fs.chmodSync(d, 0o755)
    lockedDirs.clear()
    for (const f of files) if (f.locked && !f.deleted) { fs.chmodSync(f.path, 0o644); f.locked = false }
    log.push('unlock all, scan')
    await scan(agg, { ctx: ctx() })
    markSeen()
    checkExact('the end')
    appendSome(3)
    log.push('append 3, scan')
    await scan(agg, { ctx: ctx() })
    markSeen()
    checkExact('the end, lines after it')
  } finally {
    Date.now = realNow
    for (const d of lockedDirs) { try { fs.chmodSync(d, 0o755) } catch { /* gone */ } }
    for (const f of files) if (f.locked && !f.deleted) { try { fs.chmodSync(f.path, 0o644) } catch { /* gone */ } }
  }
}

/** Whether this process can be refused a file — not when it may read any file (root). */
function faultsPossible(): boolean {
  const d = tmpDir('carry-probe')
  const f = path.join(d, 'x')
  fs.writeFileSync(f, 'x')
  fs.chmodSync(f, 0o000)
  try {
    fs.closeSync(fs.openSync(f, 'r'))
    return false
  } catch {
    return true
  } finally {
    fs.chmodSync(f, 0o644)
  }
}

const range = process.env.TP_CARRY_SEEDS
const [FIRST, COUNT] = range && /^\d+:\d+$/.test(range) ? range.split(':').map(Number) : [1, 100]
const STEPS = Number(process.env.TP_CARRY_STEPS ?? 40)

test(`2.1.2 C4 (audit L-5): ${COUNT} generated histories (seeds ${FIRST}–${FIRST + COUNT - 1}, ${STEPS} steps each) over the three providers — the carry's invariants hold after every step`, async (t) => {
  const faults = faultsPossible()
  if (!faults) t.diagnostic('running with the right to read any file: the scenarios run without unreadable files and directories')
  const failures: string[] = []
  for (let seed = FIRST; seed < FIRST + COUNT; seed++) {
    try {
      await runScenario(seed, { faults }, STEPS)
    } catch (e) {
      if (!(e instanceof CarryFailure)) throw e
      failures.push(e.message)
      if (failures.length >= 3) break
    }
  }
  assert.deepEqual(failures, [], failures.join('\n\n'))
})

/**
 * 2.1.2 C5: longer histories — the seeds that failed at 120 steps, pinned (each named with the finding it found). Skipped
 * while TP_CARRY_SEEDS runs another batch.
 */
const PINNED_LONG: Array<[number, number, string]> = [
  [600019, 120, 'audit B-1: days folded before the record of day labels, a raised hourRetentionDays, then a change of zone'],
  [600098, 120, 'audit B-2: a reply both sides hold open, the re-read at a fork\'s older figures'],
  [1001895, 40, 'F-6: an unfinished reply aged out of the seven days, its last line behind a burst'],
  [2000644, 40, 'L-6: a fork of a reply still being written and the burst — excluded, the documented limit'],
]

/** 2.1.2 C5 (audit T-1): a short batch of longer histories in the suite — fresh seeds, 120 steps each (about 9 s). */
const LONG_BATCH: [number, number, number] = [610001, 6, 120]

test(`2.1.2 C5 (audit T-1): ${LONG_BATCH[1]} longer generated histories (seeds ${LONG_BATCH[0]}–${LONG_BATCH[0] + LONG_BATCH[1] - 1}, ${LONG_BATCH[2]} steps each) — the carry's invariants hold after every step`, { skip: range !== undefined }, async () => {
  const faults = faultsPossible()
  const failures: string[] = []
  for (let seed = LONG_BATCH[0]; seed < LONG_BATCH[0] + LONG_BATCH[1]; seed++) {
    try {
      await runScenario(seed, { faults }, LONG_BATCH[2])
    } catch (e) {
      if (!(e instanceof CarryFailure)) throw e
      failures.push(e.message)
    }
  }
  assert.deepEqual(failures, [], failures.join('\n\n'))
})

for (const [seed, steps, what] of PINNED_LONG) {
  test(`2.1.2 C5: the generated history of seed ${seed} at ${steps} steps (${what}) — the carry's invariants hold after every step`, { skip: range !== undefined }, async () => {
    await runScenario(seed, { faults: faultsPossible() }, steps)
  })
}
