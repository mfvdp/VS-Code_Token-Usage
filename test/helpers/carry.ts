// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The generated histories of the history carry — the generator, its truth and its invariants, which
 * test/carryScenario.test.ts describes (2.1.2 C4, audit L-5; C5, audit T-1). Moved here in 2.1.3 (review round 3
 * R9-2) so that the 100 seeds run as two test files beside each other: test/carryScenario.test.ts and
 * carryScenario.part2.test.ts.
 */

import * as fs from 'fs'
import * as path from 'path'
import { Aggregator, CarryRule } from '../../src/agg'
import { configureRoots, transcriptMayBeThere } from '../../src/discover'
import { scan, ScanContext } from '../../src/scan'
import { Source } from '../../src/types'
import { OTHER_PROJECTS } from '../../src/project'
import { dayOfHour, hourIndex, TimeConfig } from '../../src/time'
import { claudeLine, codexMeta, codexTaskStarted, codexTokenCount, codexTurnContext, iso, tmpDir } from '../fixtures/helpers'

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
export function prng(seed: number): () => number {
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
interface Line { text: string; delta: Figures; seen: boolean; at?: number; cont?: boolean; hour?: number }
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
  /** 2.1.3 (review round 3 R1-8): a Claude Code subagent's transcript — the project directory above its session's. */
  upDir?: string
}

export class CarryFailure extends Error {}

export /**
 * `faults`: files and directories made unreadable. `more` (2.1.3, review round 3 R1-8): the steps added in 2.1.3 — a Codex
 * rollout forked from another and a Claude Code subagent's transcript; every batch runs with them (`runSeeds`). Left out
 * for the seeds pinned from 2.1.2's batches, which keep the histories they were pinned with; a seed pinned from a 2.1.3
 * batch runs with them (carryScenario.part2.test.ts, 2.1.3 FP2 verify V-7).
 * `byLength`: every Claude reply is Claude Haiku 5.5's, priced by prompt length, its prompts on both sides of the 100,000
 * tokens and some crossing it while they stream; a save can leave the snapshot as 2.1.3 wrote it, every bucket and open
 * message without its prompt length. Where a carry read everything, no reply is left without one and the long ones hold
 * exactly the long replies' input.
 */
interface ScenarioOpts { faults: boolean; more?: boolean; byLength?: boolean }

/** A snapshot as 2.1.3 wrote it: the tiers of a model priced by prompt length without the length. */
function withoutLength(s: { buckets: Array<{ tier: string }>; pending: Record<string, { tier: string }> }): void {
  for (const x of [...s.buckets, ...Object.values(s.pending)]) if (x.tier === 'short' || x.tier === 'long') x.tier = 'standard'
}

export async function runScenario(seed: number, opts: ScenarioOpts, steps: number): Promise<void> {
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
    checkDays(where)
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
        const m = utcMonthOf(b)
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

  const readable = (f: FileState): boolean =>
    !f.deleted && !f.locked && !lockedDirs.has(f.dir) && !(f.upDir !== undefined && lockedDirs.has(f.upDir))
  const withWritable = (f: FileState, write: () => void): void => {
    // A subagent's transcript lies below its project directory: that one first, then its own.
    const upLocked = f.upDir !== undefined && lockedDirs.has(f.upDir)
    if (upLocked) fs.chmodSync(f.upDir!, 0o755)
    const dirLocked = lockedDirs.has(f.dir)
    if (dirLocked) fs.chmodSync(f.dir, 0o755)
    if (f.locked) fs.chmodSync(f.path, 0o644)
    try { write() } finally {
      if (f.locked) fs.chmodSync(f.path, 0o000)
      if (dirLocked) fs.chmodSync(f.dir, 0o000)
      if (upLocked) fs.chmodSync(f.upDir!, 0o000)
    }
  }
  /** 2.1.3 (review round 3 R1-8): the hour a line's usage is booked to — a Claude reply's first line's hour, else the line's own time. */
  const hourOfText = (text: string): number => {
    const j = JSON.parse(text)
    const id = j.message?.id
    const ts = (id !== undefined ? msgFirst.get(id) : undefined) ?? Date.parse(j.timestamp)
    return Number.isFinite(ts) ? hourIndex(ts) : NaN
  }
  const hourOf = (l: Line): number => { if (l.hour === undefined) l.hour = hourOfText(l.text); return l.hour }
  /** 2.1.3 (R1-8): the roll-ups so far — the first whose horizon passed an hour formed it (or files a late line of it) under its config. */
  const rollups: Array<{ horizon: number; cfg: TimeConfig }> = []
  const trackRollup = (atNow: number, hourRetention: number, cfg: TimeConfig): void => {
    rollups.push({ horizon: hourIndex(atNow) - Math.max(0, Math.floor(hourRetention)) * 24, cfg: { ...cfg } })
  }
  /** An hour the table still holds as an hour shows under the configuration of now (a re-read with a raised retention
   *  brings a formed day back as hours — review round 3 R1-7); a folded one keeps the day of the first roll-up to pass it. */
  let hourBuckets = new Set<string>()
  /**
   * 2.1.3 FP (review B-2, seed 9458 at 80 steps; seed 7000010 at 120): a 2.1.1 window's save, or a carry over a 2.1.1
   * snapshot, drops the record of day labels; the next roll-up starts it again only up to the oldest hour it holds as an
   * hour, so an hour between that and the furthest fold before the save — a day there was formed, then read back as hours
   * by a carry with a raised hourRetentionDays, or a late line for it read since — is folded under the zone and boundary
   * of the fold that reaches it, which a later change moves (docs/counting.md). Nothing tells that hour was a day.
   * Excluded as the zone changes of (b') and (c') are: the days a reply of such an hour can lie on are compared as one.
   */
  const unlabelled: Array<[number, number]> = []
  /** The furthest fold before a 2.1.1 save that the next roll-up has not met yet; null while the record stands. */
  let labelsDroppedBelow: number | null = null
  const noteLabelsDropped = (): void => {
    const formedBelow = rollups.reduce((m, r) => Math.max(m, r.horizon), -Infinity)
    labelsDroppedBelow = Math.max(labelsDroppedBelow ?? -Infinity, formedBelow)
  }
  /** After a roll-up: where the record started again, and the hours above it formed before the save. */
  const noteLabelsRestarted = (): void => {
    if (labelsDroppedBelow === null) return
    const first = (agg.toSnapshot().dayLabels ?? [])[0]
    if (first !== undefined && first.before < labelsDroppedBelow) unlabelled.push([first.before, labelsDroppedBelow])
    labelsDroppedBelow = null
  }
  /**
   * 2.1.3 (review round 3, the lead's check under the machine zone): the UTC month a bucket of the result lies in, for the
   * month checks (b') and (c'), which hold under UTC and boundary 0 only. An hour bucket's `day` is the machine day of its
   * ingest (`localDay`), which no figure of the product reads — its key is the hour, and the dashboard, the export, the
   * roll-up and the carry's compare take `dayOfHour` in the configured zone; grouped by that `day`, the check compared a
   * UTC truth against machine-zone months and failed on 3 of 100 seeds under Europe/Berlin and on 2 of 47 under
   * America/New_York (the hour buckets at a month boundary within the hour retention), while the gates run under TZ=UTC.
   */
  const utcMonthOf = (b: { res: string; hour: number | null; day: string }): string =>
    b.res === 'm' ? b.day : b.res === 'h' && b.hour !== null ? new Date(b.hour * HOUR).toISOString().slice(0, 7) : b.day.slice(0, 7)
  /** `dayOfHour` goes through Intl; the check asks it for every line after every scan — memoised per hour and config. */
  const dayMemo = new Map<string, string>()
  const dayAt = (h: number, cfg: TimeConfig): string => {
    const k = `${h}|${cfg.zone}|${cfg.dayBoundaryHour}`
    let d = dayMemo.get(k)
    if (d === undefined) { d = dayOfHour(h, cfg); dayMemo.set(k, d) }
    return d
  }
  const truthDay = (p: Source, h: number): string => {
    if (hourBuckets.has(`${p}|${h}`)) return dayAt(h, tcfg)
    return foldedDay(h)
  }
  const foldedDay = (h: number): string => {
    for (const r of rollups) if (h < r.horizon) return dayAt(h, r.cfg)
    return dayAt(h, tcfg)
  }
  /**
   * 2.1.3 (review round 3 R1-8) (h): where nothing was lost, each day holds the truth of the replies formed into it —
   * months left aside. Totals and months alone let a day formed under the wrong configuration pass, where three of the
   * 2.1.2 fixes live (R-2, B-1, F-5). An hour the table still holds as an hour shows under the configuration of now — a
   * re-read with a raised hour retention brings a formed day back as hours (review round 3 R1-7); a folded hour keeps
   * the day of the first roll-up whose horizon passed it.
   */
  const checkDays = (where: string): void => {
    hourBuckets = new Set(agg.all().filter((b) => b.res === 'h').map((b) => `${b.source}|${b.hour}`))
    for (const p of PROVIDERS) {
      if (!eq(lag[p], zero())) continue
      const months = new Set<string>()
      const got = new Map<string, Figures>()
      for (const b of agg.all()) {
        if (b.source !== p) continue
        if (b.res === 'm') { months.add(b.day); continue }
        const day = b.res === 'h' ? dayAt(b.hour!, tcfg) : b.day
        if (!got.has(day)) got.set(day, zero())
        addTo(got.get(day)!, { input: b.input, output: b.output, requests: b.requests })
      }
      const want = new Map<string, Figures>()
      // An hour held as an hour beside the day a roll-up folded it into: a re-read brought the readable files' replies
      // of that hour back as an hour while a file it could not read kept its share in the stored day (review round 3,
      // seed 3100014 at 120 steps; R1-7's behaviour). Which of the two days a reply of such an hour lies on is not known
      // per reply, so the two days are compared as one.
      const group = new Map<string, string>()
      const rootOf = (d: string): string => { let r = d; while (group.has(r) && group.get(r) !== r) r = group.get(r)!; return r }
      const join = (a: string, b: string): void => { const ra = rootOf(a), rb = rootOf(b); if (ra !== rb) group.set(ra < rb ? rb : ra, ra < rb ? ra : rb) }
      for (const f of files) {
        if (f.provider !== p) continue
        for (const l of f.lines) {
          if (!l.seen || eq(l.delta, zero())) continue
          const h = hourOf(l)
          const day = truthDay(p, h)
          if (hourBuckets.has(`${p}|${h}`) && foldedDay(h) !== day) join(day, foldedDay(h))
          if (unlabelled.some(([from, to]) => h >= from && h < to)) {
            for (const r of rollups) join(day, dayAt(h, r.cfg))
            join(day, dayAt(h, tcfg))
          }
          if (!want.has(day)) want.set(day, zero())
          addTo(want.get(day)!, l.delta)
        }
      }
      const byGroup = (m: Map<string, Figures>): Map<string, Figures> => {
        const out = new Map<string, Figures>()
        for (const [d, v] of m) { const r = rootOf(d); if (!out.has(r)) out.set(r, zero()); addTo(out.get(r)!, v) }
        return out
      }
      const wantG = byGroup(want), gotG = byGroup(got)
      const membersOf = new Map<string, string[]>()
      for (const x of new Set([...want.keys(), ...got.keys()])) {
        const r = rootOf(x)
        if (!membersOf.has(r)) membersOf.set(r, [])
        membersOf.get(r)!.push(x)
      }
      for (const [d, members] of membersOf) {
        if (members.some((x) => months.has(x.slice(0, 7)))) continue
        const a = wantG.get(d) ?? zero(), b = gotG.get(d) ?? zero()
        if (!eq(a, b)) {
          const dump: string[] = []
          dump.push(`rollups: ${rollups.map((r) => `${new Date(r.horizon * HOUR).toISOString().slice(0, 13)}@${r.cfg.zone}+${r.cfg.dayBoundaryHour}`).join(' ')}`)
          const snap = agg.toSnapshot()
          dump.push(`dayLabels: ${JSON.stringify((snap.dayLabels ?? []).map((l) => ({ ...l, before: new Date(l.before * HOUR).toISOString().slice(0, 13) })))} rollup ${JSON.stringify(snap.rollup)}`)
          for (const b of agg.all()) {
            if (b.source !== p || b.res === 'm') continue
            const day = b.res === 'h' ? dayAt(b.hour!, tcfg) : b.day
            if (Math.abs(Date.parse(day) - Date.parse(d)) <= 2 * DAY) dump.push(`  bucket ${b.res} ${b.res === 'h' ? new Date(b.hour! * HOUR).toISOString().slice(0, 13) : b.day} → ${day} ${b.model} ${b.input}/${b.output}/${b.requests}`)
          }
          for (const f of files) {
            if (f.provider !== p) continue
            for (const l of f.lines) {
              if (!l.seen || eq(l.delta, zero())) continue
              const h = hourOf(l); const day = truthDay(p, h)
              if (Math.abs(Date.parse(day) - Date.parse(d)) <= 2 * DAY) dump.push(`  line ${path.basename(f.path)}${f.deleted ? ' (deleted)' : ''}${f.locked ? ' (locked)' : ''} hour ${new Date(h * HOUR).toISOString().slice(0, 13)} → ${day} ${show(l.delta)}${l.cont ? ' cont' : ''}`)
            }
          }
          fail(`${where}: ${p} day ${members.join(' + ')}: result ${show(b)} ≠ truth ${show(a)} (zone ${tcfg.zone}+${tcfg.dayBoundaryHour})\n${dump.join('\n')}`)
        }
      }
    }
  }
  const writeLine = (f: FileState, text: string, delta: Figures, cont = false): void => {
    withWritable(f, () => fs.appendFileSync(f.path, `${text}\n`))
    f.lines.push({ text, delta, seen: false, at: now, cont, hour: hourOfText(text) })
    addTo(truth[f.provider], delta)
  }

  // ------------------------------------------------------------- the providers' lines
  const claudeReply = (f: FileState, ts: number, final: boolean, id = `msg_${seed}_${++n}`): void => {
    const input = int(1, 50) * (opts.byLength ? 4000 : 10)
    const output = int(1, 20)
    const prev = claudeMsgs.get(id)
    const delta: Figures = prev
      ? { input: Math.max(0, input - prev.input), output: Math.max(0, output - prev.output), requests: 0 }
      : { input, output, requests: 1 }
    claudeMsgs.set(id, { input: Math.max(prev?.input ?? 0, input), output: Math.max(prev?.output ?? 0, output) })
    if (!prev) msgFirst.set(id, ts)
    // A reply streams over seconds: only one written now stays open (a late or old one is written whole).
    const open = !final && ts >= now - HOUR
    writeLine(f, claudeLine({ id, ts, final: !open, cwd: null, sessionId: null, model: opts.byLength ? 'claude-haiku-5-5' : pick(['claude-opus-4-6', 'claude-sonnet-4-5']), usage: { input, output } }), delta)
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
    const input = prev.input + (opts.byLength && rnd() < 0.3 ? 60_000 : 0)
    const delta: Figures = { input: input - prev.input, output: output - prev.output, requests: 0 }
    claudeMsgs.set(id, { input, output })
    writeLine(f, claudeLine({ id, ts, final, cwd: null, sessionId: null, ...(opts.byLength ? { model: 'claude-haiku-5-5' } : {}), usage: { input, output } }), delta, true)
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
  /** 2.1.3 (R1-8): `forkedFrom`, a Codex rollout's parent thread; `under`, the session a Claude subagent's transcript is of. */
  const newFile = (provider: Source, ts: number, extra: { forkedFrom?: string; under?: FileState } = {}): FileState => {
    const k = ++n
    let p: string
    let d: string
    let archivedPath = ''
    if (provider === 'claude' && extra.under !== undefined) {
      d = path.join(extra.under.path.slice(0, -'.jsonl'.length), 'subagents')
      p = path.join(d, `agent-${seed}-${k}.jsonl`)
    } else if (provider === 'claude') {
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
    if (extra.under !== undefined) f.upDir = extra.under.dir
    files.push(f)
    if (provider === 'codex') {
      const forkedFrom = extra.forkedFrom !== undefined ? { forkedFrom: extra.forkedFrom } : {}
      writeLine(f, codexMeta({ ts, id: `thread-${seed}-${k}`, cwd: `/home/u/c${k % 2}`, ...forkedFrom }), zero())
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

  /**
   * 2.1.3 (review round 3 R1-8): a Codex rollout forked from another — its session_meta names the parent
   * (`forked_from_id`), the parent's turns are copied in at the fork's own time and never counted, half the time ended by
   * the `task_started` marker newer builds write and otherwise told by the 2-second rule; then a turn of its own.
   */
  const codexFork = (): void => {
    const parents = live('codex').filter((x) => x.lines.some((l) => !eq(l.delta, zero())))
    if (parents.length === 0) return
    const f = pick(parents)
    const at = now - 2 * MIN
    const parentId = (JSON.parse(f.lines[0].text) as { payload: { id: string } }).payload.id
    const g = newFile('codex', at, { forkedFrom: parentId })
    for (const l of f.lines) {
      if (eq(l.delta, zero())) continue
      const copied = JSON.parse(l.text) as { timestamp: string }
      copied.timestamp = iso(at)
      writeLine(g, JSON.stringify(copied), zero())
    }
    const marker = rnd() < 0.5
    if (marker) writeLine(g, codexTaskStarted(at), zero())
    g.codexTotal = f.codexTotal
    codexTurn(g, at + MIN)
    log.push(`codex fork ${path.basename(f.path)} → ${path.basename(g.path)}${marker ? '' : ' (no marker)'}`)
  }
  /** 2.1.3 (R1-8): a Claude Code subagent's transcript, `<session>/subagents/agent-….jsonl` beside a main transcript. */
  const claudeSubagent = (): void => {
    const mains = live('claude').filter((x) => x.upDir === undefined && !lockedDirs.has(x.dir))
    if (mains.length === 0) return
    const parent = pick(mains)
    const g = newFile('claude', now, { under: parent })
    for (let i = int(1, 3); i > 0; i--) claudeReply(g, now - int(0, 50) * MIN, true)
    log.push(`subagent ${path.relative(dir, g.path)}`)
  }

  // ------------------------------------------------------------------- the carry
  const carry = async (rule: CarryRule, legacy: boolean, between: number, twice: boolean): Promise<void> => {
    const stored = totalsOf(agg)
    // A provider with a stored file the re-read cannot read: its usage there is held by the stored cells alone.
    const unread: Record<Source, boolean> = { claude: false, codex: false, gemini: false }
    for (const f of files) if (!f.deleted && !readable(f) && f.lines.some((l) => l.seen)) unread[f.provider] = true
    for (const p of PROVIDERS) if (unread[p]) unattributedRisk[p] = true
    const snap = JSON.parse(JSON.stringify(agg.toSnapshot()))
    if (legacy) { delete snap.goneFiles; delete snap.claudeSeen; delete snap.dayLabels; noteLabelsDropped() }
    if (opts.byLength && rnd() < 0.5) { withoutLength(snap); log.push('  (the stored snapshot without prompt lengths)') }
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
        const k = utcMonthOf(b)
        if (!m.has(k)) m.set(k, zero())
        addTo(m.get(k)!, { input: b.input, output: b.output, requests: b.requests })
      }
      return m
    }
    const firstMonth = new Map<Source, string>()
    for (const b of re.all()) {
      const k = utcMonthOf(b)
      const have = firstMonth.get(b.source)
      if (have === undefined || k < have) firstMonth.set(b.source, k)
    }
    const storedMonths = Object.fromEntries(PROVIDERS.map((p) => [p, monthsOf(agg, p)])) as Record<Source, Map<string, Figures>>
    re.carryHistory(Aggregator.carryFrom(snap), now, rule, transcriptMayBeThere)
    const result = totalsOf(re)
    if (opts.byLength && !deletedEver.claude && !unread.claude) {
      const prompts = new Map<string, number>()
      for (const f of files) {
        for (const l of f.lines) {
          const m = f.provider === 'claude' && l.seen ? JSON.parse(l.text).message : undefined
          if (m?.model === 'claude-haiku-5-5') prompts.set(m.id, Math.max(prompts.get(m.id) ?? 0, m.usage.input_tokens))
        }
      }
      const want = [0, 0]
      for (const v of prompts.values()) want[v > 100_000 ? 1 : 0] += v
      const got = [0, 0]
      for (const b of re.all()) {
        if (b.model !== 'claude-haiku-5-5') continue
        if (b.tier !== 'short' && b.tier !== 'long') fail(`carry ${rule}: a bucket without a prompt length is left (${b.tier}, ${b.res} ${b.day}, input ${b.input}) although every transcript was read`)
        got[b.tier === 'long' ? 1 : 0] += b.input
      }
      if (got[0] !== want[0] || got[1] !== want[1]) fail(`carry ${rule}: input filed short/long ${got.join('/')} ≠ the replies' ${want.join('/')}`)
    }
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
    trackRollup(now, hourRet, tcfg)
    agg.rollup(now, hourRet, ret, tcfg)
    noteLabelsRestarted()
    unchanged(before, `the roll-up after the carry (${rule})`)
    checkDays(`the roll-up after the carry (${rule})`)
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
      if (opts.more === true && rnd() < 0.06) {
        if (rnd() < 0.5) codexFork()
        else claudeSubagent()
        checkNoDouble(`after step ${step}`)
        continue
      }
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
        trackRollup(now, hourRet, tcfg)
        agg.rollup(now, hourRet, ret, tcfg)
        noteLabelsRestarted()
        legacyNoZoneUntilRollup = false
        unchanged(before, 'a roll-up')
        checkDays('a roll-up')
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
        const f = live('claude').find((x) => readable(x) && x.upDir === undefined && x.lines.every((l) => l.seen) && now - x.oldest < 40 * DAY)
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
          // A subagent's directory below a project directory that is locked cannot be reached (2.1.3, R1-8).
          if (files.some((f) => f.dir === d && f.upDir !== undefined && lockedDirs.has(f.upDir))) continue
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
          noteLabelsDropped()
        }
        if (opts.byLength && rnd() < 0.4) { withoutLength(s); log.push('  (the snapshot without prompt lengths)') }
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
    for (const d of [...lockedDirs].reverse()) fs.chmodSync(d, 0o755)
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
    for (const d of [...lockedDirs].reverse()) { try { fs.chmodSync(d, 0o755) } catch { /* gone */ } }
    for (const f of files) if (f.locked && !f.deleted) { try { fs.chmodSync(f.path, 0o644) } catch { /* gone */ } }
  }
}

/** Whether this process can be refused a file — not when it may read any file (root). */
export function faultsPossible(): boolean {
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

/**
 * Runs the seeds `first` … `first + count − 1` at `steps` steps each and returns the failures' reports (seed, step list),
 * at most `stopAfter` of them.
 */
export async function runSeeds(first: number, count: number, steps: number, faults: boolean, stopAfter = Infinity, byLength = false): Promise<string[]> {
  const failures: string[] = []
  for (let seed = first; seed < first + count; seed++) {
    try {
      await runScenario(seed, { faults, more: true, byLength }, steps)
    } catch (e) {
      if (!(e instanceof CarryFailure)) throw e
      failures.push(e.message)
      if (failures.length >= stopAfter) break
    }
  }
  return failures
}
