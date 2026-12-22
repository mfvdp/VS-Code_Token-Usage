// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
// Value import, and safe: `adapters` imports this module for types only, so the cycle is erased.
import { ADAPTERS, SOURCES, adapterFor, freshInput, isKnownSource, sourceHasAgentTree } from './adapters/read'
import { AGENT_RETENTION_DAYS, MAX_RUN_AGENTS } from './agentTree'
// Value import, and safe: `discover` imports `adapters`, which imports this module for types only.
import { rootOf, rootsFor, transcriptMayBeThere } from './discover'
import { PricingOptions, claudeTier, costOfBucket, isCustomPricing, isKnownTier, lengthTiersOf, longContextAbove } from './prices'
import {
  OTHER_PROJECTS, PROJECT_CAP, UNATTRIBUTED, claudeProjectSegment, cleanProjectName, foldedKeyPair, isProjectKey, keyCaseFolds, keySlug,
  preferCasedName, projectKeyOf, projectLabel, rekeyed, slugOf,
} from './project'
import { cleanRunRecord, cleanRunRecordStat } from './runRecord'
import { SYSTEM_TIME_CONFIG, TimeConfig, Zone, addDays, boundaryHour, dayOf, dayOfHour, hourIndex, monthOf, resolveZone, zoneName } from './time'
import {
  AgentLaunch, AgentMeta, AgentRec, ApiErrorKind, Attribution, Bucket, CacheMissKind, MainRec, CodexRateLimitsSnapshot, CodexTurn, CompactionRec,
  Cursor, DayLabel, Effort, JournalAgent, LastRequest, LaunchStatus, PendingMessage, PermissionMode, ProjectLabel, RateLimitKind, RecordedOutcome, RejectedRequest,
  Resolution, RunLaunch, RunRec, RunRecordStat, SessionRec, Snapshot, Source, StopReason, Tier, ToolStat, bucketKey, emptyBucket, READABLE_STATE_VERSIONS,
  SNAPSHOT_SOURCES_BEFORE_2_0, STATE_VERSION, TOOL_IDS_PER_MESSAGE, TOOL_NAME_CAP, TOOL_NAME_MAX_CHARS, toolDayKey, toolKey,
} from './types'

/** Per-file context the scanner hands to every ingest call. */
export interface IngestContext {
  isSub: boolean
  file: string
  attribution: Attribution
  projectSalt: string
  hashProjects: boolean
  /** Replay: touch only agents/launches/mains/runs, never buckets, pending, sessions, tools or cursors. */
  agentsOnly?: boolean
}

export interface BucketFilter {
  source?: Source
  models?: string[]
  isSub?: boolean
  tier?: Tier
  /**
   * 1.14 §3 A4 rule 1 (§0a.8): the project filter — project keys (project.ts `PROJECT_KEY_RE` or `OTHER_PROJECTS`).
   * Empty or left out passes every bucket, a none bucket too; a non-empty filter passes the buckets whose `project` is
   * in it, so a bucket without one (attribution none) passes an empty filter only.
   */
  projects?: string[]
}

/** One sum of hour buckets over `[fromMs, toMs)`, as `Aggregator.sumHours` takes it — a query of `sumHoursMany`. */
export interface HourQuery {
  fromMs: number
  toMs: number
  filter?: BucketFilter
}

/**
 * 1.6 L5: what the reads since the host last asked have changed (`Aggregator.takeChanges`). `buckets`
 * is every table a counted line writes besides the agent tables — the buckets, and the session and
 * tool tables written with them —, `agents` the agent tables: agents, launches, main sessions, runs
 * and their launches. Either can be set without the other: a journal line or a parent's result
 * writes only the agent tables, a Codex line only the buckets.
 */
export interface IngestChanges {
  buckets: boolean
  agents: boolean
}

/**
 * What the tool side table can be asked. It is keyed by source, day, model and name only:
 * subagent and tier are bucket dimensions the table does not carry, and answering them
 * would mean inventing a split, so they are not offered here.
 */
export interface ToolFilter {
  source?: Source
  models?: string[]
}

export interface ToolQuery {
  /** Copies, sorted by day, source, name, model — the caller may not mutate the table. */
  rows: ToolStat[]
  /** A day inside the answer hit `TOOL_NAME_CAP`: its list of names is incomplete. */
  truncated: boolean
  /** Earliest day with a row in the answer — the "counted since" a view has to state. */
  firstDay: string | null
}

export type Metric = 'usage' | 'output' | 'cacheRead' | 'requests' | 'reasoning' | 'cost'

export interface CostSummary {
  usd: number
  listUsd: number
  /** Billable tokens of models with no price at all. */
  unpricedTokens: number
  unpricedModels: string[]
  /** Billable tokens of fast-mode requests whose model has no published fast rate. */
  fastUnpricedTokens: number
  /** 2.0 §3 B3: billable tokens of long-context requests whose model has no published long-context rate. */
  longUnpricedTokens: number
  familyPriced: string[]
  custom: boolean
}

/** Local day (not UTC!) as YYYY-MM-DD in the machine zone. Codex rollouts are UTC; on late
 *  evenings in UTC+2 that would put up to 495M tokens on the wrong day. Used at ingest so the
 *  `day` of hour buckets stays monotone with their `hour`. */
export function localDay(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** The figure that actually means "usage": fresh input plus output. Cache reads
 *  otherwise dominate by a factor of ~1000 and make any total unreadable. Fresh input is the
 *  registry's (2.0 §3 A1: the provider's cache rule, never its id). */
export function billable(b: Bucket): number {
  return freshInput(b) + b.cacheWrite + b.output
}

const MS_HOUR = 3_600_000

/**
 * 1.14 §3 A3 rule 3 (§7a Q12): at most this many session records — the newest kept. One record per transcript file,
 * every subagent and workflow agent included, each with up to TURN_GAP_CAP gap numbers: 255 of them in four days on
 * the measuring machine (≈ 64 a day), so 2000 is about 45 days of that pace with room; beside the cap, a record whose
 * last line is older than `hourRetentionDays` goes at the roll-up.
 */
export const SESSION_CAP = 2000

/**
 * How far back the tool side table is kept, whatever `retentionDays` says.
 *
 * A day bucket past the horizon is folded into a month bucket — a handful of rows survive
 * a year. A tool row cannot be: it is keyed day × model × name, so keeping it for the
 * default 400 days would leave tens of thousands of rows in a snapshot that is
 * JSON.stringify'd on every save and synchronously on shutdown (400 days × 3 models ×
 * 40 names is already megabytes). Ninety days answers every range the views offer without
 * that weight, and `ToolQuery.firstDay` makes the shorter horizon self-describing:
 * the section states "tool calls counted since <firstDay>".
 */
const TOOL_KEEP_DAYS = 90

/** Turn gaps per session are a bounded sample, not a log — 200 is enough for a P90. */
const TURN_GAP_CAP = 200

/** Recent Codex tool call ids kept for dedup; a few thousand span far more than one scan. */
const TOOL_CALL_MEMORY = 4000

/** 2.1.3 R7-2: a stored list as it is, anything else (an object, a number, a flag, none) as no list. */
function listOf<T>(v: T[] | undefined | null): T[] {
  return Array.isArray(v) ? v : []
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null
}

/** Fast mode and US-only inference are independent surcharges, hence four tiers. */
function tierOf(speed: unknown, geo: unknown): Tier {
  const fast = speed === 'fast'
  const us = geo === 'us'
  if (fast && us) return 'fast-us'
  if (fast) return 'fast'
  if (us) return 'us'
  return 'standard'
}

/** The length of a reply's prompt: all its input tokens, cache reads and cache writes included, as Anthropic counts it. */
function promptOf(v: { input: number; cacheWrite: number; cacheRead: number }): number {
  return v.input + v.cacheWrite + v.cacheRead
}

/**
 * 1.9 L-8: the options a cost series without pricing is priced with — the empty options, one object
 * for the process, so `priceOf` keeps one memo for them (it keeps one per options object) rather than
 * a new one, a miss and garbage for every bucket. Frozen: every such series shares it, none may write.
 */
const NO_PRICING: PricingOptions = Object.freeze({})

/** First and last calendar day of a YYYY-MM month, so a month bucket can be range-checked. */
function monthBounds(month: string): { first: string; last: string } {
  const first = `${month}-01`
  const y = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  const days = Number.isFinite(y) && Number.isFinite(m) ? new Date(Date.UTC(y, m, 0)).getUTCDate() : 31
  return { first, last: `${month}-${String(days).padStart(2, '0')}` }
}

// ------------------------------------------------------------- Attribution (1.14 §0a.1–§0a.4)

/**
 * §0a.1: a Claude transcript's project key — of where the file lies, never of a line: the directory directly below
 * the projects root, which `claudePlacement` returns as its `slug` for a main transcript, a subagent and a workflow
 * agent alike (the session's directory) — and, Review 2 F2, for a file at any depth below that directory: the first
 * segment below the root, never an inner directory. So the key is known before the first line is parsed, the same
 * for every line of the file and for every file of a session — a worktree's agent counts to the folder its session
 * was started in. The segment goes into the hash and nowhere else. '' without a salt or a slug. 2.1 §3 A3 rule 1: through
 * `keySlug` — case-folded on win32.
 */
function claudeProjectOf(place: ClaudePlacement, ctx: IngestContext): string {
  return projectKeyOf(ctx.projectSalt, keySlug(place.slug))
}

/**
 * §0a.2: a folder's name, of a main transcript's counted line — only under `showProjectNames: basename`, and only
 * when the line's `cwd` slugs to the transcript's directory: the working directory is the project folder itself, not
 * a worktree or a subdirectory a session moved to. Under hash, off, or for a subagent it returns before the line is
 * looked at. The `cwd` does not outlive the call. 2.1 §3 A3: the two slugs compared as the key compares them — without
 * regard to case on win32, as Windows compares paths; the name keeps the case it was read with (rule 2).
 */
function claudeProjectName(d: any, slug: string, ctx: IngestContext): string | null {
  if (ctx.attribution === 'none' || ctx.hashProjects || ctx.isSub) return null
  const cwd = str(d.cwd)
  if (cwd === null || keySlug(slugOf(cwd)) !== keySlug(slug)) return null
  return cleanProjectName(path.basename(cwd))
}

/** §0a.4: a Claude line's session id — `[A-Za-z0-9_-]`, at most 64 characters, else the file's name. */
function claudeSessionOf(d: any, file: string): string {
  return cleanAgentId(d.sessionId) ?? path.basename(file, '.jsonl')
}

/** What a Codex rollout's `session_meta` line gives (§0a.3, §0a.4). */
interface CodexMetaFacts {
  /** The rollout is a fork or a subagent's thread: its copied history is skipped (read since 1.2). */
  forked: boolean
  forkedFrom: string | null
  /** With attribution on: the session id, the project key ('' without a `cwd`), with names on the folder's name. */
  attributed: { sessionId: string; key: string; name: string | null } | null
}

/**
 * §0a.3: a rollout's `session_meta` payload — of it `forked_from_id` and `thread_source` for the counting (since
 * 1.2), and with attribution on `id` and `cwd`: the key is `projectKeyOf(salt, slugOf(cwd))`, so a Codex session
 * started in a folder and a Claude Code session started there share one key; under basename the folder's name too.
 * A payload without `cwd` is unattributed (key '') — never its day directory (§7a Q15). The `cwd` does not outlive
 * the call. 2.1 §3 A3 rule 1: the slug through `keySlug` (case-folded on win32); 2.1 §0a.2: the re-key's one more read of
 * a rollout's first line comes through here too (`rekeyedCodexKey`).
 */
function codexSessionMeta(p: any, file: string, ctx: IngestContext): CodexMetaFacts {
  const forkedFrom = str(p.forked_from_id)
  const forked = forkedFrom !== null || p.thread_source === 'subagent'
  if (ctx.attribution === 'none') return { forked, forkedFrom, attributed: null }
  const sessionId = cleanAgentId(p.id) ?? path.basename(file, '.jsonl')
  const cwd = str(p.cwd)
  if (cwd === null) return { forked, forkedFrom, attributed: { sessionId, key: UNATTRIBUTED, name: null } }
  return {
    forked, forkedFrom,
    attributed: {
      sessionId,
      key: projectKeyOf(ctx.projectSalt, keySlug(slugOf(cwd))),
      name: ctx.hashProjects ? null : cleanProjectName(path.basename(cwd)),
    },
  }
}

/**
 * 1.14 §3 A2 rule 4: whether a stored snapshot is one this build does not read under the given attribution because
 * it predates the project key — a version 5–8 snapshot under project or session. The host re-reads the transcripts
 * then, and its log says why once. Under none a version 5–8 snapshot is read as it stands and saved as 9.
 */
export function needsProjectReread(s: Snapshot | undefined, attribution: Attribution): boolean {
  return s !== undefined && s !== null && attribution !== 'none'
    && READABLE_STATE_VERSIONS.includes(s.version) && s.version < STATE_VERSION
}

/**
 * 1.15 §3 A4 (§0a.1, R-P4-114-closed-switch): whether a stored snapshot's label table was built under
 * `showProjectNames: hash` and is read under `basename` with attribution on — a names switch made while VS Code was
 * closed. Its table holds no folder's name (none was read), so the host re-reads the transcripts, as the running switch
 * does. `projectNames` absent (a 1.14 snapshot, §7a Q3) or any value but the two strings claims nothing: no re-read.
 */
export function needsNamesReread(s: Snapshot | undefined, attribution: Attribution, names: boolean): boolean {
  return s !== undefined && s !== null && attribution !== 'none' && names && storedNamesMode(s.projectNames) === 'hash'
}

/**
 * 2.1.2 C1 (audit A3-2): whether a readable stored snapshot is one `fromSnapshot` hands back empty under these settings,
 * so that the host reads every transcript again — attribution on over a snapshot written under none, a version 5–8
 * snapshot under project or session (`needsProjectReread`), a names switch made while VS Code was closed
 * (`needsNamesReread`). The history such a snapshot holds is carried over the re-read (`Aggregator.carryHistory`): the
 * transcripts Claude Code and Gemini CLI deleted after 30 days cannot give it back.
 */
export function rereadsStoredHistory(s: Snapshot | undefined, attribution: Attribution, names: boolean): boolean {
  if (s === undefined || s === null || !READABLE_STATE_VERSIONS.includes(s.version)) return false
  if (attribution !== 'none' && (s.attribution ?? 'none') === 'none') return true
  return needsProjectReread(s, attribution) || needsNamesReread(s, attribution, names)
}

/**
 * 2.1.2 C2 (audit L-2): how `Aggregator.carryHistory` lays the stored history over a re-read. `max` (C1, a switch of
 * attribution or names): every cell holds the larger of the two. `before` (*Re-read Token History*): per provider, the
 * cells before the first local day the re-read produced are the stored ones, and from that day on the re-read alone
 * counts — so a wrong count where transcripts exist is replaced, and what they no longer hold stays.
 */
export type CarryRule = 'max' | 'before'

/** 2.1.2 C1 (audit A3-2): what `Aggregator.carryHistory` kept of a stored snapshot — counts for the log line. */
export interface CarryResult {
  /** Buckets that received a remainder (a new bucket or one of the re-read's). */
  buckets: number
  /** Tool rows added or raised. */
  tools: number
  /** Session records of transcripts the re-read did not meet. */
  sessions: number
  /**
   * 2.1.2 C4 (audit V-5): under `before`, the providers kept on the larger-of-two rule from the re-read's first day on, with
   * how many of their stored files the re-read did not read although they are, or may be, there — ids and counts only.
   * 2.1.2 C5 (audit T-4): `moved`, of a provider whose files move (Codex), the stored files gone from their path that no
   * sweep has found gone — they may have moved where the re-read could not read them.
   */
  keptByMax: Array<{ source: Source; files: number; moved?: number }>
}

/** 2.1.2 C4 (audit V-5): the log line of a carry — counts and provider ids, never a key or a path. */
export function carryLogLine(rule: CarryRule, r: CarryResult): string {
  // 2.1.2 C5 (audit T-4): the files that are there, and those that may have moved, each named as what they are.
  const there = r.keptByMax.filter((k) => k.files > 0).map((k) => `${k.source} (${k.files} file(s))`)
  const moved = r.keptByMax.filter((k) => (k.moved ?? 0) > 0).map((k) => `${k.source} (${k.moved} file(s))`)
  const why = [
    ...(there.length > 0 ? [`as the files are there but were not read: ${there.join('; ')}`] : []),
    ...(moved.length > 0 ? [`as the files may have moved: ${moved.join('; ')}`] : []),
  ]
  const kept = why.length === 0 ? '' : ` Kept by the larger of the two, ${why.join('; ')}.`
  return `Re-read: the stored history kept where the transcripts no longer hold it${rule === 'before' ? ' (before the first day they hold)' : ''} — ${r.buckets} bucket(s), ${r.tools} tool row(s), ${r.sessions} session record(s).${kept}`
}

/** The counters of a bucket — every field `mergeInto` adds. */
const BUCKET_COUNTERS = [
  'input', 'cacheWrite', 'cacheWrite1h', 'cacheRead', 'output', 'reasoning', 'requests', 'outputFinal', 'webSearch', 'webFetch',
] as const

/** 2.1.2 C5 (audit B-2): the figures of an open message (`PendingMessage`) — the bucket's, less the counts of replies. */
const PENDING_COUNTERS = ['input', 'cacheWrite', 'cacheWrite1h', 'cacheRead', 'output', 'reasoning', 'webSearch', 'webFetch'] as const

/**
 * 2.1.2 C1 (audit A1-3): how long a read position is kept after a full sweep last found its file gone — beyond Claude
 * Code's and Gemini CLI's 30-day deletion, with two weeks of slack for a directory that was away (a disk, a share) —
 * before the roll-up replaces it by the file's fingerprint (`Snapshot.goneFiles`).
 */
export const GONE_PRUNE_DAYS = 45
/** 2.1.2 C1 (audit A1-3): the months a fingerprint is kept; after them a file restored from a backup is read again. */
export const GONE_KEEP_MONTHS = 13
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
/** 2.1.2 C4 (audit F-3): an unfinished Claude reply of these last days may still get its next lines. */
const PENDING_OPEN_DAYS = 7
/** The open messages kept at most (`Snapshot.pending`): the newest replies, so their streamed lines take their maximum. */
const PENDING_CAP = 4000

/**
 * 2.1.3 F5 (review R1-4): the finished replies kept at most among those whose transcript has moved on to another reply
 * (`PendingTable.settled`) — enough for the lines of a few replies written into one file beside each other.
 */
const SETTLED_KEEP = 256

/**
 * 2.1.2 C5 (audit T-2, T-3): the open messages (`Snapshot.pending`) as two insertion-ordered maps — the replies still
 * being written of the last `PENDING_OPEN_DAYS` days of the clock (`final` false), and the rest (finished, or
 * unfinished from before: an answer interrupted for good). A trim drops the oldest of the rest first and an unfinished
 * one only when nothing else is left, each in O(1): before, one list was searched past at most 256 unfinished replies
 * per trim (2.1.2 C4, F-3), which cost 2.7 times the reading time once they filled it and let the 257th go ahead of
 * finished ones. Both together hold at most `PENDING_CAP`; nothing is added to the snapshot: it keeps one list (the
 * rest first, then the unfinished), and a restore sorts it again by `final` and the hour.
 *
 * 2.1.3 F5 (review R1-4): a third map, `settled` — the finished replies whose transcript has since gone on to a line of
 * another reply, and those a restore or a carry brings that name no transcript or are older than the last
 * `PENDING_OPEN_DAYS` days. Claude Code
 * writes a reply's lines one after another, the lines after the one with `stop_reason` too (the `tool_use` block), so
 * only a reply whose transcript has moved on is done with its lines; its id is in the counted ids (`claudeSeen`), and a
 * copy of it (a fork, a transcript read again) is passed over as before. At most `SETTLED_KEEP` of them are kept, the
 * newest; the others go at every trim. The last reply of each transcript read stays with the rest, finished or not, as
 * before. A transcript is named as the message names its record (`ownerKey`: the file's name, `main` and `agent` of
 * an entry), in memory only, for the replies the table holds; nothing is added to the snapshot. A restore (and a carry)
 * reads the entries in the snapshot's order — the settled first, then the rest — so of one transcript's finished
 * replies of the last `PENDING_OPEN_DAYS` days the last stays with the rest; every other finished one is settled.
 */
class PendingTable {
  /** 2.1.3 F5 (review R1-4): finished, and its transcript has moved on (or is not known in this process). */
  private settled = new Map<string, PendingMessage>()
  /** Finished, or unfinished from before the last `PENDING_OPEN_DAYS` days when it was read. */
  private done = new Map<string, PendingMessage>()
  /** Unfinished of the last `PENDING_OPEN_DAYS` days when it was read. */
  private open = new Map<string, PendingMessage>()
  /** 2.1.3 F5 (review R1-4): per transcript (`ownerKey`) the id of its last line read, and back — only for ids held. */
  private lastOf = new Map<string, string>()
  private fileOf = new Map<string, string>()

  get size(): number { return this.settled.size + this.done.size + this.open.size }
  has(id: string): boolean { return this.open.has(id) || this.done.has(id) || this.settled.has(id) }
  get(id: string): PendingMessage | undefined { return this.open.get(id) ?? this.done.get(id) ?? this.settled.get(id) }
  /** A known id keeps its place (a finished one moves out of the unfinished); a new one goes by `final` and its hour. */
  set(id: string, p: PendingMessage): this {
    if (this.settled.has(id)) this.settled.set(id, p)
    else if (this.open.has(id)) {
      if (p.final) { this.open.delete(id); this.done.set(id, p) } else this.open.set(id, p)
    } else if (this.done.has(id) || p.final || p.hour < PendingTable.recentHour()) this.done.set(id, p)
    else this.open.set(id, p)
    return this
  }
  /**
   * 2.1.3 F5 (review R1-4): an entry of a snapshot or of a carry, in the snapshot's order — placed as `set` places it and
   * taken as the last line of the transcript its record names, so the finished one before it of that transcript is
   * settled. A finished one is settled at once when it names no transcript (a version 6 entry) or is older than the last
   * `PENDING_OPEN_DAYS` days — the window a reply still being written is kept for —, so the last reply of every
   * transcript ever read does not stay for good.
   */
  restore(id: string, p: PendingMessage): this {
    if (this.has(id)) return this.set(id, p)
    const owner = p.main ?? p.agent
    if (p.final && (owner === undefined || p.hour < PendingTable.recentHour())) { this.settled.set(id, p); return this }
    this.set(id, p)
    if (owner !== undefined) this.noteLine(id, owner)
    return this
  }
  /** Its last line came: the message joins the finished ones (as the newest of them). */
  markFinal(id: string): void {
    const p = this.open.get(id)
    if (p === undefined) return
    this.open.delete(id)
    this.done.set(id, p)
  }
  /**
   * 2.1.3 F5 (review R1-4): a line of the reply `id` was read from the transcript `file` (its `ownerKey`). The reply the
   * transcript wrote before it, when finished, is settled; `id` itself, settled before, may write on and joins the rest
   * again.
   */
  noteLine(id: string, file: string): void {
    const prev = this.lastOf.get(file)
    if (prev === id) return
    const elsewhere = this.fileOf.get(id)
    if (elsewhere !== undefined) this.lastOf.delete(elsewhere)
    this.lastOf.set(file, id)
    this.fileOf.set(id, file)
    const back = this.settled.get(id)
    if (back !== undefined) { this.settled.delete(id); this.done.set(id, back) }
    if (prev === undefined) return
    this.fileOf.delete(prev)
    const p = this.done.get(prev)
    if (p !== undefined && p.final) { this.done.delete(prev); this.settled.set(prev, p) }
  }
  delete(id: string): boolean {
    this.forget(id)
    return this.open.delete(id) || this.done.delete(id) || this.settled.delete(id)
  }
  clear(): void { this.settled.clear(); this.done.clear(); this.open.clear(); this.lastOf.clear(); this.fileOf.clear() }
  values(): IterableIterator<PendingMessage> { return this.entriesOf(1) }
  keys(): IterableIterator<string> { return this.entriesOf(0) }
  [Symbol.iterator](): IterableIterator<[string, PendingMessage]> { return this.entriesOf(2) }
  private *entriesOf<K extends 0 | 1 | 2>(k: K): Generator<K extends 0 ? string : K extends 1 ? PendingMessage : [string, PendingMessage]> {
    for (const m of [this.settled, this.done, this.open]) for (const e of m) yield (k === 0 ? e[0] : k === 1 ? e[1] : e) as never
  }
  /** 2.1.3 F5 (review R1-4): the transcript of an id that leaves the table forgets it. */
  private forget(id: string): void {
    const file = this.fileOf.get(id)
    if (file === undefined) return
    this.fileOf.delete(id)
    if (this.lastOf.get(file) === id) this.lastOf.delete(file)
  }
  private dropOldest(m: Map<string, PendingMessage>): boolean {
    const oldest = m.keys().next()
    if (oldest.done) return false
    m.delete(oldest.value)
    this.forget(oldest.value)
    return true
  }

  /**
   * Down to `limit`: the oldest of the rest first, and only then the oldest unfinished. An unfinished one at the head of
   * its map that has aged out of the window (or finished meanwhile) joins the rest first, as its newest — it goes in its
   * turn behind the ones there, not ahead of them (2.1.2 C5, F-6: dropped at once, a reply whose last line came after
   * eight days was let go by the first new reply). Each message moves at most once: O(1) per message dropped.
   * 2.1.3 F5 (review R1-4): the settled ones first — beyond `SETTLED_KEEP` at every trim, and at the limit before the rest.
   */
  trim(limit = PENDING_CAP): void {
    while (this.settled.size > SETTLED_KEEP) this.dropOldest(this.settled)
    if (this.size <= limit) return
    const recent = PendingTable.recentHour()
    while (this.size > limit) {
      if (this.dropOldest(this.settled)) continue
      const head = this.open.entries().next()
      if (!head.done && (head.value[1].final || head.value[1].hour < recent)) {
        this.open.delete(head.value[0])
        this.done.set(head.value[0], head.value[1])
        continue
      }
      if (this.dropOldest(this.done)) continue
      if (!head.done) { this.open.delete(head.value[0]); this.forget(head.value[0]) }
    }
  }

  private static recentHour(): number { return hourIndex(Date.now()) - PENDING_OPEN_DAYS * 24 }
}
/**
 * 2.1.2 C3 (audit R-2): the segments of `Snapshot.dayLabels` kept at most — one per change of the time configuration.
 * 2.1.2 C4 (audit V-4): 512 (was 64; a traveller with the default `system` zone adds two per trip) — about 28 KB at the
 * cap. Beyond it the oldest go, and the hours they labelled are compared under the oldest segment kept.
 */
export const DAY_LABELS_CAP = 512
/** Bytes of one fingerprint in `Snapshot.goneFiles`: 48 bits. */
const GONE_FINGERPRINT_BYTES = 6

/** 2.1.2 C3 (audit R-2): the time configuration of a `dayLabels` segment — only its zone and day boundary count. */
function labelConfig(l: DayLabel): TimeConfig {
  return { ...SYSTEM_TIME_CONFIG, zone: l.zone, dayBoundaryHour: l.dayBoundaryHour }
}

/**
 * 2.1.2 C3 (audit R-2): `Snapshot.dayLabels` as stored — a list of at most `DAY_LABELS_CAP` (the newest kept) whose every
 * segment has a whole hour index, a zone `Intl` knows by name and a boundary hour 0..23, in order (only the last may
 * repeat the `before` of the one before it); anything else is none of it, and the hours are compared as before 2.1.2.
 */
function restoreDayLabels(v: unknown): DayLabel[] {
  if (!Array.isArray(v)) return []
  const out: DayLabel[] = []
  for (const [i, l] of v.entries()) {
    if (!l || typeof l !== 'object') return []
    const { before, zone, dayBoundaryHour } = l as Record<string, unknown>
    if (!Number.isSafeInteger(before) || typeof zone !== 'string' || resolveZone(zone) === undefined) return []
    if (!Number.isInteger(dayBoundaryHour) || (dayBoundaryHour as number) < 0 || (dayBoundaryHour as number) > 23) return []
    const prev = out[out.length - 1]
    if (prev !== undefined && ((before as number) < prev.before || ((before as number) === prev.before && i !== v.length - 1))) return []
    out.push({ before: before as number, zone: resolveZone(zone)!, dayBoundaryHour: dayBoundaryHour as number })
  }
  return out.length > DAY_LABELS_CAP ? out.slice(out.length - DAY_LABELS_CAP) : out
}

/** 2.1.2 C1 (audit A1-3): the fingerprint of a file whose read position was dropped — 12 hex digits, never the path. */
export function goneFingerprint(source: Source, file: string): string {
  return createHash('sha256').update(`tp-gone-1\0${source}\0${file}`).digest('hex').slice(0, GONE_FINGERPRINT_BYTES * 2)
}

/**
 * 2.1.2 C1 (audit A1-4): how many days of counted Claude message ids are kept — a transcript older than Claude Code's
 * 30-day deletion cannot be copied any more — and how many ids at most, the oldest days going first.
 */
export const CLAUDE_SEEN_DAYS = 45
export const CLAUDE_SEEN_CAP = 200_000
const DAY_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

/** 2.1.2 C1 (audit A1-4): a counted Claude message id as 48 bits — a number, exact in a double; never the id. */
export function claudeIdHash(id: string): number {
  return parseInt(createHash('sha256').update(`tp-claude-1\0${id}`).digest('hex').slice(0, 12), 16)
}

/** 6-byte records, base64 — the packed form of `claudeSeen` (and its hex twin `goneFiles`). */
function packNumbers(values: Iterable<number>): string {
  const list = [...values].sort((x, y) => x - y)
  const buf = Buffer.alloc(list.length * 6)
  list.forEach((v, i) => buf.writeUIntBE(v, i * 6, 6))
  return buf.toString('base64')
}

function unpackNumbers(packed: unknown): number[] | null {
  if (typeof packed !== 'string') return null
  const buf = Buffer.from(packed, 'base64')
  if (buf.length === 0 || buf.length % 6 !== 0) return null
  const out: number[] = []
  for (let i = 0; i < buf.length; i += 6) out.push(buf.readUIntBE(i, 6))
  return out
}

/** The UTC month (`YYYY-MM`) of a time — a fingerprint's group, the same in every zone. */
function utcMonth(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7)
}

/** The month `n` months before `month` (`YYYY-MM`). */
function monthsBefore(month: string, n: number): string {
  const t = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 - n
  return `${String(Math.floor(t / 12)).padStart(4, '0')}-${String((t % 12) + 1).padStart(2, '0')}`
}

/** 1.15 §0a.1's allow-list: exactly `'basename'` or `'hash'`; anything else — the key absent too — is read as absent. */
function storedNamesMode(v: unknown): 'basename' | 'hash' | null {
  return v === 'basename' || v === 'hash' ? v : null
}

/**
 * A stored session record (version 9, attribution on): its project key checked (§0a.6 — anything else is the
 * unattributed key), and 1.0–1.13's `projectHash` and `hourUsage` left behind (§3 A3 rule 4). Null for no record.
 *
 * 2.1.1 audit A4-9: every other field checked as well, as the agent tables' records are — a record without a string id,
 * a known provider and two times a Date can hold is no record; the models and the gaps are kept as far as they are
 * strings and finite figures, a counter that is not a finite figure of at least 0 is 0, a TTL outside its two values
 * none. A record without `models` broke the dashboard's model table, a time past Date's range the JSON export.
 */
function restoreSession(v: unknown): SessionRec | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const rec = { ...(v as SessionRec & { projectHash?: unknown; hourUsage?: unknown }) }
  delete rec.projectHash
  delete rec.hourUsage
  if (typeof rec.sessionId !== 'string' || !isKnownSource(rec.source)) return null
  if (!dateTime(rec.firstTs) || !dateTime(rec.lastTs)) return null
  rec.project = storedProjectKey(rec.project) ?? UNATTRIBUTED
  rec.isSub = rec.isSub === true
  rec.parent = typeof rec.parent === 'string' ? rec.parent : null
  rec.models = Array.isArray(rec.models) ? rec.models.filter((m): m is string => typeof m === 'string') : []
  rec.turnGapsMs = Array.isArray(rec.turnGapsMs)
    ? rec.turnGapsMs.filter((g): g is number => typeof g === 'number' && Number.isFinite(g) && g >= 0)
    : []
  for (const k of ['input', 'cacheWrite', 'cacheWrite1h', 'cacheRead', 'output', 'reasoning', 'requests', 'outputFinal'] as const) {
    rec[k] = tokenFigure(rec[k]) ?? 0
  }
  rec.lastCacheTtl = rec.lastCacheTtl === '5m' || rec.lastCacheTtl === '1h' ? rec.lastCacheTtl : null
  rec.lastCacheWriteTs = dateTime(rec.lastCacheWriteTs) ? rec.lastCacheWriteTs : null
  return rec
}

/** 2.1.1 audit A4-9: a finite time a `Date` can hold (±8.64e15 ms) — what `toISOString` needs. */
function dateTime(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 8.64e15
}

/** A project key as stored, or null for anything this build does not accept (§0a.6's allow-list). */
function storedProjectKey(v: unknown): string | null {
  return isProjectKey(v) ? v : null
}

/**
 * §0a.6: a label as stored — `lastTs` a finite number, `name` exactly what `cleanProjectName` gives (else dropped),
 * and only with `names` on.
 */
function restoreProjectLabel(key: string, v: unknown, names: boolean): ProjectLabel | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const label: ProjectLabel = { lastTs: typeof o.lastTs === 'number' && Number.isFinite(o.lastTs) && o.lastTs > 0 ? o.lastTs : 0 }
  if (names && key !== UNATTRIBUTED && key !== OTHER_PROJECTS && typeof o.name === 'string' && cleanProjectName(o.name) === o.name) label.name = o.name
  if (key === OTHER_PROJECTS && typeof o.folded === 'number' && Number.isInteger(o.folded) && o.folded > 0) label.folded = o.folded
  return label
}

/**
 * Reads the rate-limit block Codex writes into token_count events. Both the snake_case
 * schema of the rollouts and the camelCase one of the app-server are accepted, because
 * the block moved between the two across versions. Anything not a finite number is
 * dropped rather than clamped: a window with an unusable percentage is no window.
 */
export function parseCodexRateLimits(rl: unknown, t: number): CodexRateLimitsSnapshot | null {
  if (!rl || typeof rl !== 'object') return null
  const r = rl as Record<string, unknown>
  const pick = (a: string, b: string): unknown => (r[a] !== undefined ? r[a] : r[b])
  const window = (w: unknown): CodexRateLimitsSnapshot['primary'] => {
    if (!w || typeof w !== 'object') return null
    const o = w as Record<string, unknown>
    const used = o.used_percent !== undefined ? o.used_percent : o.usedPercent
    if (typeof used !== 'number' || !Number.isFinite(used) || used < 0) return null
    const mins = o.window_minutes !== undefined ? o.window_minutes : o.windowMinutes
    const reset = o.resets_at !== undefined ? o.resets_at : o.resetsAt
    let resetsAt: number | null = null
    if (typeof reset === 'number' && Number.isFinite(reset) && reset > 0) {
      // Rollouts write epoch seconds; anything that already looks like milliseconds is kept.
      resetsAt = reset < 1e12 ? Math.round(reset * 1000) : Math.round(reset)
    }
    return {
      usedPercent: used,
      windowMinutes: typeof mins === 'number' && Number.isFinite(mins) && mins > 0 ? mins : null,
      resetsAt,
    }
  }
  const creditsRaw = r.credits
  let credits: CodexRateLimitsSnapshot['credits'] = null
  if (creditsRaw && typeof creditsRaw === 'object') {
    const c = creditsRaw as Record<string, unknown>
    const bal = c.balance
    credits = {
      hasCredits: (c.has_credits !== undefined ? c.has_credits : c.hasCredits) === true,
      unlimited: c.unlimited === true,
      balance: typeof bal === 'string' ? bal : typeof bal === 'number' && Number.isFinite(bal) ? String(bal) : null,
    }
  }
  const reached = pick('rate_limit_reached_type', 'rateLimitReachedType')
  return {
    t,
    // The account-wide limit carries no id in older rollouts; "codex" is what the
    // app-server names it, so both schemas end up under one key.
    limitId: str(pick('limit_id', 'limitId')) ?? 'codex',
    limitName: str(pick('limit_name', 'limitName')),
    planType: str(pick('plan_type', 'planType')),
    primary: window(r.primary),
    secondary: window(r.secondary),
    credits,
    limitReached: reached !== null && reached !== undefined,
  }
}

// ---------------------------------------------------------------------------
// Agents: what the tables take from a transcript, and how
// ---------------------------------------------------------------------------

/**
 * Caps for the free strings the agent tables take from a transcript or a sidecar. Every one
 * of them is an identifier — a type, a model, a tool_use id — and is held to a small
 * alphabet on the way in. A value that does not fit is dropped whole rather than trimmed into
 * a string nobody wrote; the tree shows the absence as "–".
 */
export const AGENT_NAME_MAX_CHARS = 40
export const AGENT_ID_MAX_CHARS = 64
/** Real model ids (`message.model`) run longer than the aliases a launch or a sidecar names. */
export const AGENT_MODEL_MAX_CHARS = 64
/** Distinct model ids kept per agent or main session record. */
export const AGENT_MODELS_MAX = 8
/** No build spawns agents this deep; a larger "depth" is not one and is dropped. */
const MAX_SPAWN_DEPTH = 99
const MS_DAY = 86_400_000

const NAME_ALPHABET = /^[A-Za-z0-9_.:@/-]+$/
const ID_ALPHABET = /^[A-Za-z0-9_-]+$/

/** An agent type or a model: `[A-Za-z0-9_.:@/-]`, 1 to `max` characters; anything else is null. */
export function cleanAgentName(v: unknown, max = AGENT_NAME_MAX_CHARS): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= max && NAME_ALPHABET.test(v) ? v : null
}

/** A tool_use id, an agent id, a workflow id: `[A-Za-z0-9_-]`, 1 to 64 characters; else null. */
export function cleanAgentId(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= AGENT_ID_MAX_CHARS && ID_ALPHABET.test(v) ? v : null
}

/**
 * A workflow run's id as a `Workflow` tool result names it (1.6 §0a.3): `wf_` and 1 to 61
 * characters of `[A-Za-z0-9_-]`, 64 at most — the name of the run's directory. Observed: 212 of
 * 212 results, all `wf_` + 8 hex + `-` + 3 hex.
 */
const RUN_ID_RE = /^wf_[A-Za-z0-9_-]{1,61}$/

/** A run id through its allow-list, or null. */
export function cleanRunId(v: unknown): string | null {
  return typeof v === 'string' && RUN_ID_RE.test(v) ? v : null
}

function cleanDepth(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_SPAWN_DEPTH ? v : null
}

/**
 * A name a record cannot do without: the session id above `subagents`, or a main transcript's
 * file name. A Claude Code session id is a UUID and passes unchanged; anything else is cut down
 * to the id alphabet and cap instead of dropped. The path it comes from is the record's key
 * anyway, so the clipped name reveals nothing the key does not.
 */
function clipId(v: string): string {
  return v.replace(/[^A-Za-z0-9_-]/g, '').slice(0, AGENT_ID_MAX_CHARS)
}

/**
 * The five identity fields, each through its sanitiser; null when none of them is usable. 1.6 O3
 * (§0a.11): the fifth, `parentAgentId`, is the spawning agent's id, through the id alphabet.
 */
function cleanMeta(v: unknown): AgentMeta | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const meta: AgentMeta = {
    agentType: cleanAgentName(o.agentType),
    model: cleanAgentName(o.model),
    spawnDepth: cleanDepth(o.spawnDepth),
    toolUseId: cleanAgentId(o.toolUseId),
    parentAgentId: cleanAgentId(o.parentAgentId),
  }
  return meta.agentType === null && meta.model === null && meta.spawnDepth === null && meta.toolUseId === null
    && meta.parentAgentId === null
    ? null
    : meta
}

/** Whether two run record stats say the same size and time. */
function sameStat(a: RunRecordStat | null, b: RunRecordStat | null): boolean {
  if (a === null || b === null) return a === b
  return a.size === b.size && a.mtimeMs === b.mtimeMs
}

/** Whether two identities say the same, field by field. */
function sameMeta(a: AgentMeta | null, b: AgentMeta | null): boolean {
  if (a === null || b === null) return a === b
  return a.agentType === b.agentType && a.model === b.model && a.spawnDepth === b.spawnDepth
    && a.toolUseId === b.toolUseId && a.parentAgentId === b.parentAgentId
}

/**
 * The identity an `agent-<id>.meta.json` gives its transcript: `agentType`, `model`,
 * `spawnDepth`, `toolUseId` and — since 1.6 O3 (§0a.11) — `parentAgentId`, each through its
 * sanitiser, and nothing else. The sidecar also holds the agent's description and its whole
 * prompt, and beside them how it was asked (`requestShape`), its workflow phase and its worktree's
 * path and branch; those are content or paths, and the parsed object that holds them does not
 * outlive this call. Null when the text is no JSON object or none of the five fields is usable.
 */
export function parseAgentMeta(text: string): AgentMeta | null {
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return null }
  return cleanMeta(parsed)
}

/** Where a Claude transcript sits, and what that says about it. */
export interface ClaudePlacement {
  /**
   * 1.14 §0a.1: the project directory's name — the one segment directly below the transcripts root that holds the file
   * (project.ts `claudeProjectSegment`), whatever depth the file lies at; '' for a file directly in the root. A path
   * outside every configured root (a test's virtual one) keeps the layout's reading: the directory above the session.
   */
  slug: string
  /** For a subagent: the id of the session it belongs to; null for a main transcript. */
  parent: string | null
  /** For a transcript below a `subagents` directory: its session's main transcript. */
  sessionFile: string | null
  /** The workflow run, when the file lies under `subagents/workflows/<wf>/`. */
  workflowId: string | null
}

/**
 * Where a Claude transcript sits tells what it is: `<projects>/<slug>/<sessionId>.jsonl` for a
 * main session, `<projects>/<slug>/<sessionId>/subagents/agent-<id>.jsonl` for a subagent, and
 * `…/subagents/workflows/<wf>/agent-<id>.jsonl` for an agent of a workflow run. The nearest
 * directory named `subagents` above the file anchors it: counting a fixed number of levels up
 * took `workflows` for the session and `subagents` for the project at the second depth. A
 * subagent path without such a directory keeps the reading it always had; a main transcript's
 * never changed. The `slug` is the first segment below the configured root the file lies under
 * (1.14 §0a.1), at any depth.
 */
export function claudePlacement(file: string, isSub: boolean): ClaudePlacement {
  // 2.1.1 audit A6-7: constant per file, and asked for every counted line of it with attribution on — the last answer is
  // kept, for the roots it was found under (configureRoots makes every provider's list anew).
  const m = placementMemo
  const roots = rootsFor('claude')
  if (m !== null && m.file === file && m.isSub === isSub && m.roots === roots) return { ...m.place }
  const layout = placementByLayout(file, isSub)
  // 1.14 §0a.1 (Review 2 F2): the key's segment is the first below the root — a `.jsonl` deeper in a project
  // directory than Claude Code writes one (a fixture, a copied transcript) belongs to that directory, never to its own.
  const r = rootOf(file)
  const place = r !== null && r.source === 'claude' ? { ...layout, slug: claudeProjectSegment(r.root, file) } : layout
  placementMemo = { file, isSub, roots, place }
  return { ...place }
}

/** 2.1.1 audit A6-7: claudePlacement's last answer and what it was asked. */
let placementMemo: { file: string; isSub: boolean; roots: readonly string[]; place: ClaudePlacement } | null = null

/** claudePlacement's reading of the path's own layout: the session, the workflow run and the directory above them. */
function placementByLayout(file: string, isSub: boolean): ClaudePlacement {
  const dir = path.dirname(file)
  if (!isSub) return { slug: path.basename(dir), parent: null, sessionFile: null, workflowId: null }
  // The directory names between `subagents` and the file, outermost first.
  const below: string[] = []
  let at = dir
  for (;;) {
    const name = path.basename(at)
    if (name === 'subagents') {
      const sessionDir = path.dirname(at)
      const sessionId = path.basename(sessionDir)
      const slugDir = path.dirname(sessionDir)
      return {
        slug: path.basename(slugDir),
        parent: sessionId,
        sessionFile: path.join(slugDir, `${sessionId}.jsonl`),
        workflowId: below.length >= 2 && below[0] === 'workflows' ? below[1] : null,
      }
    }
    const up = path.dirname(at)
    if (up === at) break
    below.unshift(name)
    at = up
  }
  const sessionDir = path.dirname(dir)
  return {
    slug: path.basename(path.dirname(sessionDir)), parent: path.basename(sessionDir),
    sessionFile: null, workflowId: null,
  }
}

/** An agent transcript's file name, and the agent id it carries. */
const AGENT_FILE_RE = /^agent-([0-9a-f]{1,64})\.jsonl$/

/** The two tags a task notification is read for. Its summary and output path never are. */
const NOTE_TOOL_USE_ID_RE = /<tool-use-id>([A-Za-z0-9_-]{1,64})<\/tool-use-id>/
const NOTE_STATUS_RE = /<status>([a-z_]{1,20})<\/status>/

/**
 * The head of a workflow journal line (1.6 §0a.1): its `type`, its `key` and its `agentId`, in the
 * order Claude Code writes them — `{"type":…,"key":…,"agentId":…` on every line of the measuring
 * machine — matched at the start of the raw line. The rest of the line — an agent's `result`, a
 * step's `label` and `phase` — is never parsed. A key outside its allow-list makes the key group
 * fail and the agentId group with it; such a line has no head (see `journalHead`).
 */
export const JOURNAL_HEAD_RE = /^\{"type":"(started|result|failed|launched)"(?:,"key":"(v[0-9]{1,2}:[0-9a-f]{64})")?(?:,"agentId":"([A-Za-z0-9_-]{1,64})")?(?=[,}])/
/** A journal key: Claude Code writes `v2:` and 64 hex digits; `v1:` is accepted too, and nothing else. */
const JOURNAL_KEY_RE = /^v[0-9]{1,2}:[0-9a-f]{64}$/
/**
 * A journal line without the head is parsed only up to this size (`journalFallback`); a longer
 * one is skipped and counted, never read. Observed: no line needs the fallback at all.
 */
export const JOURNAL_PARSE_MAX = 16 * 1024

/**
 * The revision of the agent tables. The host replays the retained transcripts and journals once
 * whenever the snapshot's `agentsRevision` differs (see `Aggregator.agentsRevision`): a build
 * that adds a field only a replay can fill for the transcripts already read raises it by one.
 * 1 = 1.6's runs from the workflow journals; 2 = the `Workflow` launches and their ends (N4); 3 = the
 * rejected requests of the agents (N3); 4 = the records of the agents whose transcript holds
 * nothing but rejected requests (D4); 5 = the last tool call of an agent and its time (N5); 6 = the
 * effort of an agent's replies (N8) and the context of its newest request (L2); 7 = the metadata of O3 —
 * an agent's tool errors and cache misses, the Claude Code version, the permission mode and the
 * compactions of an agent's and a main session's transcript — and the sidecar's `parentAgentId`,
 * which the replay reads the sidecar of an agent again for; 8 = Claude Code's run record of each
 * workflow run (L4), which the replay reads once for every run it keeps; 9 = the newest request of a
 * main session that read or wrote the prompt cache (1.8 A1, §0a.2) — its first line's time, the TTL
 * class of its cache write, its size and its model, with the reply's stop reason and whether the
 * transcript's newest message line is the user's (§0a.5) —, which the replay fills for the transcripts
 * already read: without it a session idle at the update would get its estimate only with its next
 * reply, and that is exactly the session the estimate is for; 10 = the time of a main session's newest
 * user line (1.9 §0a.1, `MainRec.lastUserAt`), which the replay fills for the transcripts already read:
 * without it a session left behind before the update would keep its folder's keep-warm line back until
 * its transcript leaves the retention — the case the bound of G13 (1.9 D) is for.
 */
export const AGENT_TABLES_REVISION = 10

/** Whether a Claude file is a workflow run's journal rather than a transcript. */
export function isWorkflowJournal(file: string): boolean {
  return path.basename(file) === 'journal.jsonl'
}

/** What a journal line says: its type, its key (null without one, or outside the allow-list) and its agent. */
interface JournalHead {
  type: 'started' | 'result' | 'failed' | 'launched'
  key: string | null
  agentId: string | null
}

/**
 * The fallback for a journal line the head does not match, at most JOURNAL_PARSE_MAX: parsed, the
 * same three fields picked through the same allow-lists — a key that fails its pattern is none,
 * which puts the agent at step 0 — and nothing of the parsed object kept.
 */
function journalFallback(raw: string): JournalHead | null {
  let d: any
  try { d = JSON.parse(raw) } catch { return null }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null
  const type: unknown = d.type
  if (type !== 'started' && type !== 'result' && type !== 'failed' && type !== 'launched') return null
  const key: unknown = d.key
  return { type, key: typeof key === 'string' && JOURNAL_KEY_RE.test(key) ? key : null, agentId: cleanAgentId(d.agentId) }
}

/**
 * The head of a journal line, by the anchored pattern; the fallback for a short line without one;
 * 'skip' for a longer one. A `started`, `result` or `failed` whose head names no agent — its key
 * was outside the allow-list, or it had none of the two — counts as no head.
 */
function journalHead(raw: string): JournalHead | null | 'skip' {
  const m = JOURNAL_HEAD_RE.exec(raw)
  if (m && (m[1] === 'launched' || m[3] !== undefined)) {
    return { type: m[1] as JournalHead['type'], key: m[2] ?? null, agentId: m[3] ?? null }
  }
  if (raw.length > JOURNAL_PARSE_MAX || Buffer.byteLength(raw, 'utf8') > JOURNAL_PARSE_MAX) return 'skip'
  return journalFallback(raw)
}

/**
 * Whether a raw Claude line is worth parsing. Parsing is most of what a scan costs, so a line
 * is looked at first: a response carries "usage" — an API error line an all-zero one (981 of 981
 * on the measuring machine), which is how a rejected request (1.6 N3) is read; an agent's result is a `toolUseResult` with
 * an `agentId` *key* after it, a workflow run's (1.6 N4) one with a `runId` key — a key, because
 * inside a JSON string the quotes around the word would be escaped, so a tool's output that
 * merely mentions it does not pass; a background agent's or run's end is a task notification,
 * and a tool result never is one. Everything else — a tool's output, a prompt, an attachment —
 * is passed over unparsed.
 */
function worthParsing(raw: string): boolean {
  if (raw.indexOf('"usage"') >= 0) return true
  const at = raw.indexOf('"toolUseResult"')
  if (at >= 0) return raw.indexOf('"agentId"', at) >= 0 || raw.indexOf('"runId"', at) >= 0
  return raw.indexOf('task-notification') >= 0
}

/**
 * What a recorded status word means (§0a.0 of the 1.6 spec): `completed`; a failure for
 * `failed`, `error` and `timeout`; a stop — not a failure — for `killed`, `cancelled` and
 * `stopped`. The same map for a tool result and a task notification. Null for any other value,
 * which is no word this build knows.
 */
export function outcomeOfStatus(status: unknown): RecordedOutcome | null {
  switch (status) {
    case 'completed': return 'completed'
    case 'failed':
    case 'error':
    case 'timeout':
      return 'failed'
    case 'killed':
    case 'cancelled':
    case 'stopped':
      return 'stopped'
    default:
      return null
  }
}

/** A launch's recorded end and the parent's own word for it, or "launched" (no word). */
interface LaunchNews {
  outcome: 'launched' | RecordedOutcome
  status: LaunchStatus | null
}

/**
 * What a reported status means for a launch: `async_launched` is a background start, the seven
 * words of `outcomeOfStatus` an end, each kept with its word. A status this build does not know
 * is no result and leaves the launch as it was (undefined).
 */
function launchOutcome(status: unknown): LaunchNews | undefined {
  if (status === 'async_launched') return { outcome: 'launched', status: null }
  const outcome = outcomeOfStatus(status)
  return outcome === null ? undefined : { outcome, status: status as LaunchStatus }
}

/** Where a launch keeps its end — an agent's launch and a run's alike. */
interface LaunchEnd {
  outcome: 'launched' | RecordedOutcome | null
  outcomeTs: number | null
  outcomeStatus: LaunchStatus | null
}

/**
 * An outcome onto a launch, an agent's or a workflow run's. "Launched" never takes back a result
 * — a re-read line or a late copy must not revive a finished agent — and a result already
 * recorded keeps the time and the word it was first recorded with: a notification that repeats a
 * stop in another word ("killed" after "stopped") is the same stop. A word arriving for an
 * outcome that had none (a snapshot written before 1.6) is taken. True when anything changed.
 */
function applyEnd(launch: LaunchEnd, news: LaunchNews, at: number | null): boolean {
  const outcome = news.outcome
  if (outcome === 'launched') {
    if (launch.outcome !== null) return false
    launch.outcome = 'launched'
    return true
  }
  if (launch.outcome !== outcome) {
    launch.outcome = outcome
    launch.outcomeTs = at
    launch.outcomeStatus = news.status
    return true
  }
  let changed = false
  if (launch.outcomeTs === null && at !== null) {
    launch.outcomeTs = at
    changed = true
  }
  if (launch.outcomeStatus === null && news.status !== null) {
    launch.outcomeStatus = news.status
    changed = true
  }
  return changed
}

/**
 * A recorded word as a snapshot carries it, kept only while it is one of the seven and says the
 * outcome it is stored beside — anything else is no word (null).
 */
function restoreStatus(v: unknown, outcome: unknown): LaunchStatus | null {
  const mapped = outcomeOfStatus(v)
  return mapped !== null && mapped === outcome ? v as LaunchStatus : null
}

/** The parent's own report of a finished sync agent — only when all three numbers are there. */
function reportedTotals(r: Record<string, unknown>): AgentLaunch['totals'] {
  const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
  const tokens = r.totalTokens
  const durationMs = r.totalDurationMs
  const toolUses = r.totalToolUseCount
  return ok(tokens) && ok(durationMs) && ok(toolUses) ? { tokens, durationMs, toolUses } : null
}

/** The `error` values an API error line may give (1.6 §0a.2) — every one Claude Code writes there. */
const API_ERROR_KINDS: readonly ApiErrorKind[] = [
  'rate_limit', 'server_error', 'invalid_request', 'authentication_failed', 'max_output_tokens', 'overloaded',
]
/** The limits a rejected request may name in its `quotaLimits.rateLimitType`. */
const RATE_LIMIT_KINDS: readonly RateLimitKind[] = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet']

/** An HTTP status: a whole number from 100 to 599, or null. */
function httpStatus(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 100 && v <= 599 ? v : null
}

function apiErrorKind(v: unknown): ApiErrorKind | null {
  return typeof v === 'string' && (API_ERROR_KINDS as readonly string[]).includes(v) ? v as ApiErrorKind : null
}

function rateLimitKind(v: unknown): RateLimitKind | null {
  return typeof v === 'string' && (RATE_LIMIT_KINDS as readonly string[]).includes(v) ? v as RateLimitKind : null
}

/**
 * What an API error line says of the request it rejected (1.6 N3, §0a.2): three values, each
 * through its allow-list — the HTTP status `apiErrorStatus`, the `error` kind, and of the
 * `quotaLimits` block, when it is a plain object, the limit that refused it (`rateLimitType`).
 * Nothing else of the line is read: its message holds the error's text, and the block beside the
 * limit an account's reset times and upgrade offers.
 */
export function rejectedOf(d: any): Omit<RejectedRequest, 'at'> {
  const q = d.quotaLimits
  const plain = q !== null && typeof q === 'object' && !Array.isArray(q)
  return {
    status: httpStatus(d.apiErrorStatus),
    error: apiErrorKind(d.error),
    limit: plain ? rateLimitKind(q.rateLimitType) : null,
  }
}

/** A rejected request as a snapshot carries it, every value checked as at ingest; null when its time is not one. */
function restoreRejected(v: unknown): RejectedRequest | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const r = v as Record<string, unknown>
  const at = finiteOrNull(r.at)
  if (at === null || at <= 0) return null
  return { at, status: httpStatus(r.status), error: apiErrorKind(r.error), limit: rateLimitKind(r.limit) }
}

/**
 * The levels an assistant line's top-level `effort` may give (1.6 N8, §0a.4) — every one Claude
 * Code writes there. Observed on this machine's agent transcripts: xhigh, max, high and medium;
 * `low` is Claude Code's fifth.
 */
const EFFORT_LEVELS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
/** The distinct efforts an agent's record lists: at most as many as there are. */
export const AGENT_EFFORTS_MAX = EFFORT_LEVELS.length

function effortLevel(v: unknown): Effort | null {
  return typeof v === 'string' && (EFFORT_LEVELS as readonly string[]).includes(v) ? v as Effort : null
}

/**
 * The effort an assistant line of an agent's transcript was written at (1.6 N8, §0a.4): its
 * top-level `effort`, through its allow-list — one of the five levels, else null. Nothing nested is
 * looked at: a tool's input may carry an `effort` of its own (a proposal's size, say), and an API
 * error line's `perTurnEffort` is another field of another line.
 */
export function effortOf(d: any): Effort | null {
  return effortLevel(d.effort)
}

/** The distinct efforts a snapshot lists, each checked as at ingest, in their order, at most AGENT_EFFORTS_MAX. */
function restoreEfforts(v: unknown): Effort[] {
  if (!Array.isArray(v)) return []
  const out: Effort[] = []
  for (const e of v) {
    const level = effortLevel(e)
    if (level !== null && !out.includes(level) && out.length < AGENT_EFFORTS_MAX) out.push(level)
  }
  return out
}

// ---------------------------------------------------------------------------
// 1.6 O3: further metadata without content (§0a.6–0a.10)
// ---------------------------------------------------------------------------

/** A plain JSON object — not null, not an array. */
function plainObject(v: unknown): v is Record<string, any> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/** A token figure a line states: a finite number of at least 0, else none. */
function tokenFigure(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null
}

/**
 * 1.6 O3 (§0a.6): the mark of a tool result whose tool failed — Claude Code's own key of a
 * `tool_result` block, `is_error`, set true — counted on the raw line. Inside a JSON string (a
 * tool's output that mentions it, a prompt that quotes it) its quotes are escaped
 * (`\"is_error\":true`), so the unescaped literal can only be the key itself: the line is not
 * parsed for it, and the tool's output is never looked at.
 */
export const TOOL_ERROR_LITERAL = '"is_error":true'

/** How many tool results a raw line marks `is_error` (§0a.6): the count of the literal, nothing parsed. */
export function toolErrorsOf(raw: string): number {
  let n = 0
  for (let at = raw.indexOf(TOOL_ERROR_LITERAL); at >= 0; at = raw.indexOf(TOOL_ERROR_LITERAL, at + TOOL_ERROR_LITERAL.length)) n++
  return n
}

/**
 * 1.6 O3 (§0a.9): the permission mode a user line names at its top level — the key and one of the
 * five modes Claude Code writes, unescaped, matched on the raw line. The line holds the user's
 * prompt or a tool's output and is never parsed for it; a prompt that spells the key out has its
 * quotes escaped and does not match.
 */
export const PERMISSION_MODE_RE = /"permissionMode":"(default|acceptEdits|bypassPermissions|plan|auto)"/

/** The permission mode a raw line names (§0a.9), or null. */
export function permissionModeOf(raw: string): PermissionMode | null {
  const m = PERMISSION_MODE_RE.exec(raw)
  return m === null ? null : m[1] as PermissionMode
}

const PERMISSION_MODES: readonly PermissionMode[] = ['default', 'acceptEdits', 'bypassPermissions', 'plan', 'auto']

function permissionModeValue(v: unknown): PermissionMode | null {
  return typeof v === 'string' && (PERMISSION_MODES as readonly string[]).includes(v) ? v as PermissionMode : null
}

/**
 * The permission modes remembered for transcripts that have no record yet (§0a.9): the prompt
 * line that names one comes before the transcript's first counted reply, which makes the record.
 * Oldest dropped first; not persisted.
 */
export const PENDING_MODE_MAX = 4000

/**
 * 1.6 O3 (§0a.10): the line Claude Code writes where it compacted a transcript — a `system` line
 * of the subtype `compact_boundary` —, recognised on the raw line by the key and its value,
 * unescaped, before it is parsed. A tool's input or output that merely names the word does not
 * pass: inside a string the quotes around it are escaped.
 */
const COMPACT_BOUNDARY_LITERAL = '"subtype":"compact_boundary"'
/**
 * The user line a compaction leaves its summary on (`isCompactSummary`): the summary is content,
 * and the line is never parsed — whatever it happens to mention (§0a.10).
 */
const COMPACT_SUMMARY_LITERAL = '"isCompactSummary":true'

/**
 * 1.8 §0a.5 (probe P-6): a `user` line of a Claude transcript — a prompt or a tool result —, recognised
 * on the raw line by its top-level `type`, unescaped. The line holds the user's prompt or a tool's
 * output and is never parsed for it (only the lines the aggregator parses for other reasons are, and
 * for them the parsed `type` decides). Inside a string the quotes are escaped, so a prompt that
 * spells the literal out does not match; an object nested in another kind of line that carried the
 * literal (none is known) would count it as a user line — the direction that keeps the keep-warm
 * guard shut, never one that opens it.
 */
export const USER_LINE_LITERAL = '"type":"user"'

/**
 * 1.9 §0a.1: a `timestamp` key of a Claude line, unescaped, in the `Z` form Claude Code writes — only
 * ever a key of an object of the line (the line's own, or one Claude Code nests in it, a
 * `toolUseResult`), never text inside a string: there every quote is escaped, so a prompt or a tool's
 * output that spells the key out does not match. Matched on the raw line of a `user` line, which is
 * never parsed for it; an offset form (`+02:00`) is not matched. `g`: every match of a line counts.
 */
export const USER_LINE_TIME_RE = /"timestamp":"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z)"/g
/**
 * The copy `userLineTimeOf` walks: `matchAll` starts at its pattern's `lastIndex`, and the exported one
 * is anyone's to call `exec` or `test` on — this one no other code sees, so every walk starts at 0.
 */
const USER_LINE_TIME_SCAN = new RegExp(USER_LINE_TIME_RE.source, 'g')

/**
 * 1.9 §0a.1: the time (ms) a user line gives `MainRec.lastUserAt` — the **latest** of every
 * USER_LINE_TIME_RE match on the raw line whose `Date.parse` is finite and above 0, or null for none.
 * The latest, because a nested key older than the line's own must never make a session look older
 * than it is (the direction that would let the keep-warm line go, 1.9 D); a newer nested key can only
 * make it look newer, which keeps the line back. Nothing of the line but the matched times is looked
 * at, and nothing of it outlives the call.
 */
export function userLineTimeOf(raw: string): number | null {
  if (typeof raw !== 'string') return null
  let best: number | null = null
  for (const m of raw.matchAll(USER_LINE_TIME_SCAN)) {
    const t = Date.parse(m[1])
    if (Number.isFinite(t) && t > 0 && (best === null || t > best)) best = t
  }
  return best
}

/** 1.8 §0a.5: the values of a reply's `stop_reason` kept on `LastRequest.stop` — the Messages API's documented ones. */
export const STOP_REASONS: readonly StopReason[] = ['end_turn', 'tool_use', 'max_tokens', 'stop_sequence', 'pause_turn', 'refusal']

/** A `stop_reason` through its allow-list (§0a.5); any other value, `null` included, is null. */
export function stopReasonOf(v: unknown): StopReason | null {
  return typeof v === 'string' && (STOP_REASONS as readonly string[]).includes(v) ? v as StopReason : null
}

/**
 * The kind of a Claude line for `LastRequest.replyPending` (§0a.5): `user` or `assistant` — a line of
 * a message —, or null for every other line (`attachment`, `system`, `file-history-snapshot`,
 * `last-prompt`, `ai-title`, `mode`, `permission-mode`, `progress`, `queue-operation`, …). A parsed
 * line says it by its `type`; a line the aggregator does not parse is a user line only by the raw
 * literal, and is never an assistant line — a reply is always parsed (it carries `usage`).
 */
function messageKindOf(raw: string, d: unknown): 'user' | 'assistant' | null {
  if (d !== undefined) {
    const type = d && typeof d === 'object' ? (d as { type?: unknown }).type : undefined
    return type === 'user' || type === 'assistant' ? type : null
  }
  return raw.indexOf(USER_LINE_LITERAL) >= 0 ? 'user' : null
}

function compactTrigger(v: unknown): CompactionRec['trigger'] {
  return v === 'manual' || v === 'auto' ? v : null
}

/**
 * A compaction (1.6 O3, §0a.10): of a `system` line of the `subtype` `compact_boundary`, its
 * `compactMetadata` block's `trigger` — `manual` or `auto` — and the context before and after it,
 * `preTokens` and `postTokens`, each through its allow-list, null when absent; with the line's
 * time. Never the segment it preserved, the messages it kept, the tools it had found, the tokens it
 * dropped or how long it took. Null for any other line.
 */
export function compactionOf(d: any, at: number): CompactionRec | null {
  if (d.type !== 'system' || d.subtype !== 'compact_boundary') return null
  const c = d.compactMetadata
  const plain = plainObject(c)
  return {
    at,
    trigger: plain ? compactTrigger(c.trigger) : null,
    preTokens: plain ? tokenFigure(c.preTokens) : null,
    postTokens: plain ? tokenFigure(c.postTokens) : null,
  }
}

/** A compaction as a snapshot carries it, every value checked as at ingest; null when its time is not one. */
function restoreCompaction(v: unknown): CompactionRec | null {
  if (!plainObject(v)) return null
  const at = finiteOrNull(v.at)
  if (at === null || at <= 0) return null
  return { at, trigger: compactTrigger(v.trigger), preTokens: tokenFigure(v.preTokens), postTokens: tokenFigure(v.postTokens) }
}

/** A Claude Code version as its lines write it: three dot-separated numbers of 1–3, 1–3 and 1–4 digits. */
const VERSION_RE = /^\d{1,3}\.\d{1,3}\.\d{1,4}$/

function versionValue(v: unknown): string | null {
  return typeof v === 'string' && VERSION_RE.test(v) ? v : null
}

/**
 * 1.6 O3 (§0a.8): the Claude Code version that wrote a transcript line — its top-level `version`,
 * `1.2.3`-shaped, else none. Nothing else of the line is read for it.
 */
export function versionOf(d: any): string | null {
  return versionValue(d.version)
}

/** The reasons a response's diagnostics may give for a cache miss (1.6 §0a.7) — every one Claude Code writes. */
const CACHE_MISS_KINDS: readonly CacheMissKind[] = [
  'previous_message_not_found', 'unavailable', 'messages_changed', 'model_changed', 'tools_changed', 'system_changed',
]

function cacheMissKind(v: unknown): CacheMissKind | null {
  return typeof v === 'string' && (CACHE_MISS_KINDS as readonly string[]).includes(v) ? v as CacheMissKind : null
}

/** Why a request's cache missed, and the input tokens the response says were not read from it. */
export interface CacheMiss {
  kind: CacheMissKind
  tokens: number | null
}

/**
 * 1.6 O3 (§0a.7): why the cache missed on a response of an agent's transcript — of the message's
 * `diagnostics`, its `cache_miss_reason`: the reason's `type`, one of six, and the
 * `cache_missed_input_tokens` it states (Claude Code gives the figure for a changed message, model,
 * tool set or system prompt). Nothing else of the diagnostics is read. Null for a response without
 * one, or with a reason outside the six.
 */
export function cacheMissOf(m: any): CacheMiss | null {
  const g = m.diagnostics
  if (!plainObject(g)) return null
  const x = g.cache_miss_reason
  if (!plainObject(x)) return null
  const kind = cacheMissKind(x.type)
  return kind === null ? null : { kind, tokens: tokenFigure(x.cache_missed_input_tokens) }
}

/** An agent's cache misses by reason as a snapshot carries them: known reasons with a whole count of at least 1. */
function restoreCacheMisses(v: unknown): Partial<Record<CacheMissKind, number>> {
  const out: Partial<Record<CacheMissKind, number>> = {}
  if (!plainObject(v)) return out
  for (const kind of CACHE_MISS_KINDS) {
    const n = v[kind]
    if (typeof n === 'number' && Number.isInteger(n) && n >= 1) out[kind] = n
  }
  return out
}

/**
 * What a line says beside its token figures, for the record that holds it: the effort it was
 * written at (N8, agents only), the Claude Code version that wrote it (O3), — on a message's
 * first line, in an agent's transcript — why the cache missed (O3), and the line's `stop_reason`
 * as it stands (1.8 §0a.5; a main session's `lastRequest` takes it through its allow-list).
 */
interface LineNotes {
  effort: Effort | null
  version: string | null
  miss: CacheMiss | null
  stop?: unknown
}

/**
 * 1.8 §0a.2 (A1 rule 2): a line of a main message onto its record's `lastRequest`. `firstAt` is the
 * message's first line's time (`PendingMessage.firstAt`), `v` its figures so far — each the running
 * maximum over its lines. A message is the record's newest request once any of its lines shows cache
 * tokens (`cacheWrite > 0 || cacheRead > 0`) and its first line is no older than the request kept: its
 * `at` is that first line's time, its TTL class `1h` when it wrote the 1-hour kind, `5m` when it wrote
 * the 5-minute kind only, and otherwise — a message that only read — the class of the write before it
 * (a read refreshes the entry it read); its size input + cache write + cache read + output, its model
 * through `cleanAgentName`, its stop reason the newest one a line of it states (§0a.5). A late line of
 * an older message changes nothing, and so does a message whose first line's time is not known — one
 * a 1.7 snapshot left open. The line is an assistant line: nothing of the reply is pending any more.
 */
function noteLastRequest(rec: MainRec, firstAt: unknown, v: TokenFigures, model: unknown, stop: unknown): void {
  if (!(v.cacheWrite > 0 || v.cacheRead > 0)) return
  if (typeof firstAt !== 'number' || !Number.isFinite(firstAt) || firstAt <= 0) return
  const prev = rec.lastRequest
  if (prev !== null && firstAt < prev.at) return
  const same = prev !== null && prev.at === firstAt
  const context = v.input + v.cacheWrite + v.cacheRead + v.output
  rec.lastRequest = {
    at: firstAt,
    ttl: v.cacheWrite1h > 0 ? '1h' : v.cacheWrite > 0 ? '5m' : prev?.ttl ?? null,
    context: same ? Math.max(prev.context, context) : context,
    model: cleanAgentName(model, AGENT_MODEL_MAX_CHARS) ?? (same ? prev.model : null),
    // A line that states no stop reason yet (a streamed block) keeps the one an earlier line of the
    // same message stated.
    stop: stop == null && same ? prev.stop : stopReasonOf(stop),
    replyPending: false,
  }
}

/**
 * 1.6 O3 (§0a.8): the version that wrote a record's newest line — the line is no older than the
 * record's last one; a late line of an older reply changes nothing, and a line without a version
 * keeps the one before.
 */
function noteVersion(rec: AgentRec | MainRec, at: number, version: string | null): void {
  if (version !== null && at >= rec.lastTs) rec.ccVersion = version
}

/** 1.6 O3 (§0a.7): a message's cache miss onto an agent's record — counted by reason, its stated tokens summed. */
function noteCacheMiss(rec: AgentRec | MainRec, miss: CacheMiss | null): void {
  if (miss === null || !('cacheMisses' in rec)) return
  rec.cacheMisses[miss.kind] = (rec.cacheMisses[miss.kind] ?? 0) + 1
  if (miss.tokens !== null) rec.cacheMissedTokens += miss.tokens
}

/** The tool call a tool result answers: the `tool_use_id` of its first `tool_result` block. */
function toolResultId(message: unknown): string | null {
  const content = message && typeof message === 'object' ? (message as { content?: unknown }).content : undefined
  if (!Array.isArray(content)) return null
  for (const c of content) {
    if (c && typeof c === 'object' && (c as { type?: unknown }).type === 'tool_result') {
      return cleanAgentId((c as { tool_use_id?: unknown }).tool_use_id)
    }
  }
  return null
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** A line's own time: an ISO `timestamp` as transcripts write it, or a numeric `ts` in ms. */
function lineTime(d: { timestamp?: unknown; ts?: unknown }): number | null {
  if (typeof d.timestamp === 'string') {
    const t = Date.parse(d.timestamp)
    if (Number.isFinite(t)) return t
  }
  return typeof d.ts === 'number' && Number.isFinite(d.ts) && d.ts > 0 ? d.ts : null
}

/** How an open message names the record that holds it (see `PendingMessage.agent`). */
function ownerKey(file: string): string {
  return path.basename(file, '.jsonl')
}

/** The token figures of a message, or of the growth of one. */
interface TokenFigures {
  input: number
  cacheWrite: number
  cacheWrite1h: number
  cacheRead: number
  output: number
  reasoning: number
}

/**
 * What `countClaudeTools` found on one line: the calls it added to the message, and the name of
 * the line's last `tool_use` block (1.6 N5) — null for a name outside the tool names' alphabet,
 * `undefined` for a line without a tool call.
 */
interface ToolCalls {
  added: number
  last: string | null | undefined
}

/**
 * 1.6 N5 (§0a.5): a line's last tool call onto an agent record — the name and the line's time —
 * unless the record already holds a later one: the transcript's last call is what the tree names
 * when the agent went quiet after it. A main session's record keeps none.
 */
function noteLastTool(rec: AgentRec | MainRec, last: string | null | undefined, at: number): void {
  if (last === undefined || !('lastTool' in rec)) return
  if (rec.lastToolTs !== null && rec.lastToolTs > at) return
  rec.lastTool = last
  rec.lastToolTs = at
}

/**
 * What the newest line of an agent's transcript says of its reply, onto the agent's record — before
 * the line's time moves the record's (`touchRecord`): the reply's context — its input, cache write
 * and cache read so far, the running maximum over its lines (1.6 L2) — and the effort it was
 * written at (N8), while the line is no older than the record's last one; a late line of an older
 * reply changes neither. Every effort a reply carried joins the record's list in the order first
 * seen. A main session's record keeps neither.
 */
function noteNewest(rec: AgentRec | MainRec, at: number, context: number, effort: Effort | null): void {
  if (!('lastContext' in rec)) return
  const newest = at >= rec.lastTs
  if (newest) rec.lastContext = context
  if (effort === null) return
  if (newest) rec.effort = effort
  if (!rec.efforts.includes(effort) && rec.efforts.length < AGENT_EFFORTS_MAX) rec.efforts.push(effort)
}

function creditTokens(rec: AgentRec | MainRec, v: TokenFigures): void {
  rec.input += v.input
  rec.cacheWrite += v.cacheWrite
  rec.cacheWrite1h += v.cacheWrite1h
  rec.cacheRead += v.cacheRead
  rec.output += v.output
  rec.reasoning += v.reasoning
}

/** A counted line's time and model onto its record. Only a real model id is listed. */
function touchRecord(rec: AgentRec | MainRec, at: number, model: unknown): void {
  if (at < rec.firstTs) rec.firstTs = at
  if (at > rec.lastTs) rec.lastTs = at
  const id = cleanAgentName(model, AGENT_MODEL_MAX_CHARS)
  if (id && rec.models.length < AGENT_MODELS_MAX && !rec.models.includes(id)) rec.models.push(id)
}

/**
 * A counted reply at `at` answers the agent's last request: a rejection recorded at that time or
 * before it is no longer the transcript's last word (1.6 N3). A main session's record has none.
 */
function clearRejected(rec: AgentRec | MainRec, at: number): void {
  if ('rejected' in rec && rec.rejected !== null && at >= rec.rejected.at) rec.rejected = null
}

/** Whether a launch's outcome is an end — completed, failed or stopped — and not "launched". */
function isEnd(outcome: AgentLaunch['outcome']): outcome is RecordedOutcome {
  return outcome === 'completed' || outcome === 'failed' || outcome === 'stopped'
}

/** A launch's recorded result onto an agent record that has none yet, with the parent's word. */
function adoptOutcome(rec: AgentRec, launch: AgentLaunch): boolean {
  if (rec.outcome !== null || !isEnd(launch.outcome)) return false
  rec.outcome = launch.outcome
  rec.outcomeTs = launch.outcomeTs
  rec.outcomeStatus = launch.outcomeStatus
  return true
}

// Restoring: a snapshot is a file a user can edit and another build can have written, so every
// record is rebuilt from the fields this build knows, each checked as it was at ingest. A field
// nobody wrote here — a description, say — does not survive the round trip.

function restoreModels(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const m of v) {
    const id = cleanAgentName(m, AGENT_MODEL_MAX_CHARS)
    if (id && out.length < AGENT_MODELS_MAX && !out.includes(id)) out.push(id)
  }
  return out
}

function restoreAgent(v: unknown): AgentRec | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const agentId = cleanAgentId(r.agentId)
  const firstTs = finiteOrNull(r.firstTs)
  const lastTs = finiteOrNull(r.lastTs)
  // 2.0 §3 A3 rule 11: a record of the agent tables — of the provider that has them.
  if (!sourceHasAgentTree(r.source) || agentId === null || firstTs === null || lastTs === null) return null
  if (typeof r.sessionFile !== 'string' || !r.sessionFile) return null
  // 1.6 (D7): a stop is recorded with the parent's word — the sentence quotes it — so a stop
  // without one is no outcome a snapshot can be trusted with; a completion or a failure written
  // before 1.6 has no word and keeps its outcome.
  const known = r.outcome === 'completed' || r.outcome === 'failed' || r.outcome === 'stopped' ? r.outcome : null
  const outcomeStatus = restoreStatus(r.outcomeStatus, known)
  const outcome = known === 'stopped' && outcomeStatus === null ? null : known
  return {
    source: 'claude',
    agentId,
    sessionId: typeof r.sessionId === 'string' ? clipId(r.sessionId) : '',
    sessionFile: r.sessionFile,
    workflowId: cleanAgentId(r.workflowId),
    meta: cleanMeta(r.meta),
    // 2.1.1 audit A1b-4: whole counts of at least 0, as at ingest — a negative try count kept the sidecar asked for
    // after every read of the file.
    metaTries: count(r.metaTries),
    spawnerFile: typeof r.spawnerFile === 'string' && r.spawnerFile ? r.spawnerFile : null,
    firstTs,
    lastTs,
    models: restoreModels(r.models),
    // 2.1.1 audit A1b-4: the token counters finite and at least 0, the request and call counts whole — a snapshot edited
    // by hand restored -1,000,000 tokens or 2.5 requests, and later lines were added onto them.
    input: tokenCounter(r.input), cacheWrite: tokenCounter(r.cacheWrite), cacheWrite1h: tokenCounter(r.cacheWrite1h),
    cacheRead: tokenCounter(r.cacheRead), output: tokenCounter(r.output), reasoning: tokenCounter(r.reasoning),
    requests: count(r.requests), outputFinal: count(r.outputFinal), toolCalls: count(r.toolCalls),
    outcome,
    // A stop dropped for want of its word takes its time along.
    outcomeTs: known !== outcome ? null : finiteOrNull(r.outcomeTs),
    outcomeStatus,
    rejected: restoreRejected(r.rejected),
    // 1.6 N5: the last tool call's name through the same alphabet as at ingest, and its time —
    // a name without its time names no moment the tree could compare, and is dropped with it.
    lastTool: finiteOrNull(r.lastToolTs) === null ? null : cleanAgentName(r.lastTool, TOOL_NAME_MAX_CHARS),
    lastToolTs: finiteOrNull(r.lastToolTs),
    // 1.6 N8, L2: the effort through its five levels, the list through the same, and the context
    // of the newest request a count — anything else is none.
    effort: effortLevel(r.effort),
    efforts: restoreEfforts(r.efforts),
    lastContext: typeof r.lastContext === 'number' && Number.isFinite(r.lastContext) && r.lastContext >= 0 ? r.lastContext : null,
    // 1.6 O3: counts as counts, the reasons of a cache miss through their six, the version and the
    // mode through their patterns, the last compaction as at ingest — anything else is none. A
    // snapshot from before 1.6 O3 has none of them, and the replay fills them in.
    toolErrors: typeof r.toolErrors === 'number' && Number.isInteger(r.toolErrors) && r.toolErrors >= 0 ? r.toolErrors : null,
    cacheMisses: restoreCacheMisses(r.cacheMisses),
    cacheMissedTokens: tokenFigure(r.cacheMissedTokens) ?? 0,
    ...restoreWriterFields(r),
  }
}

/** The O3 fields an agent's and a main session's record share, as a snapshot carries them. */
function restoreWriterFields(r: Record<string, unknown>): Pick<MainRec, 'ccVersion' | 'permissionMode' | 'compactions' | 'lastCompaction'> {
  return {
    ccVersion: versionValue(r.ccVersion),
    permissionMode: permissionModeValue(r.permissionMode),
    compactions: count(r.compactions),
    lastCompaction: restoreCompaction(r.lastCompaction),
  }
}

function restoreLaunch(v: unknown): AgentLaunch | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const toolUseId = cleanAgentId(r.toolUseId)
  const ts = finiteOrNull(r.ts)
  if (toolUseId === null || ts === null || typeof r.file !== 'string' || !r.file) return null
  const known = r.outcome === 'launched' || r.outcome === 'completed' || r.outcome === 'failed' || r.outcome === 'stopped'
    ? r.outcome : null
  // As for an agent record: a stop keeps its outcome only with the parent's word beside it.
  const outcomeStatus = restoreStatus(r.outcomeStatus, known)
  const outcome = known === 'stopped' && outcomeStatus === null ? null : known
  const totals = r.totals && typeof r.totals === 'object' ? r.totals as Record<string, unknown> : null
  return {
    toolUseId,
    file: r.file,
    ts,
    agentId: cleanAgentId(r.agentId),
    typeHint: cleanAgentName(r.typeHint),
    modelHint: cleanAgentName(r.modelHint),
    background: r.background === true,
    outcome,
    outcomeTs: known !== outcome ? null : finiteOrNull(r.outcomeTs),
    outcomeStatus,
    totals: totals
      ? reportedTotals({ totalTokens: totals.tokens, totalDurationMs: totals.durationMs, totalToolUseCount: totals.toolUses })
      : null,
  }
}

/** A run launch as a snapshot carries it (1.6 N4): the same checks as at ingest. */
function restoreRunLaunch(v: unknown): RunLaunch | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const toolUseId = cleanAgentId(r.toolUseId)
  const ts = finiteOrNull(r.ts)
  if (toolUseId === null || ts === null || typeof r.file !== 'string' || !r.file) return null
  const known = r.outcome === 'launched' || r.outcome === 'completed' || r.outcome === 'failed' || r.outcome === 'stopped'
    ? r.outcome : null
  // As for an agent's launch: a stop keeps its outcome only with the parent's word beside it.
  const outcomeStatus = restoreStatus(r.outcomeStatus, known)
  const outcome = known === 'stopped' && outcomeStatus === null ? null : known
  return {
    toolUseId,
    file: r.file,
    ts,
    runId: cleanRunId(r.runId),
    outcome,
    outcomeStatus,
    outcomeTs: known !== outcome ? null : finiteOrNull(r.outcomeTs),
  }
}

function restoreMain(v: unknown): MainRec | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const firstTs = finiteOrNull(r.firstTs)
  const lastTs = finiteOrNull(r.lastTs)
  if (!sourceHasAgentTree(r.source) || typeof r.sessionId !== 'string' || firstTs === null || lastTs === null) return null
  return {
    source: 'claude',
    sessionId: clipId(r.sessionId),
    firstTs,
    lastTs,
    models: restoreModels(r.models),
    // 2.1.1 audit A1b-4: the token counters finite and at least 0, the request and call counts whole — a snapshot edited
    // by hand restored -1,000,000 tokens or 2.5 requests, and later lines were added onto them.
    input: tokenCounter(r.input), cacheWrite: tokenCounter(r.cacheWrite), cacheWrite1h: tokenCounter(r.cacheWrite1h),
    cacheRead: tokenCounter(r.cacheRead), output: tokenCounter(r.output), reasoning: tokenCounter(r.reasoning),
    requests: count(r.requests), outputFinal: count(r.outputFinal), toolCalls: count(r.toolCalls),
    ...restoreWriterFields(r),
    lastRequest: restoreLastRequest(r.lastRequest),
    // 1.9 §0a.1: a time finite and above 0, else none — a 1.8 snapshot has none, and the revision 10
    // replay fills it for the transcripts already read.
    lastUserAt: typeof r.lastUserAt === 'number' && Number.isFinite(r.lastUserAt) && r.lastUserAt > 0 ? r.lastUserAt : null,
  }
}

/**
 * 1.8 §0a.2: a main session's newest cache-touching request, restored by shape — `at` finite and above
 * 0, `ttl` one of '5m', '1h' or null, `context` a finite count of at least 0, `replyPending` a boolean;
 * anything else restores no request at all (a 1.7 snapshot has none either). The model and the stop
 * reason go through the rules they are taken by at ingest: a model outside `cleanAgentName` and a
 * `stop_reason` outside its allow-list are null.
 */
function restoreLastRequest(v: unknown): LastRequest | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const at = r.at
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return null
  const ttl = r.ttl
  if (ttl !== '5m' && ttl !== '1h' && ttl !== null) return null
  const context = r.context
  if (typeof context !== 'number' || !Number.isFinite(context) || context < 0) return null
  if (typeof r.replyPending !== 'boolean') return null
  return {
    at,
    ttl,
    context,
    model: cleanAgentName(r.model, AGENT_MODEL_MAX_CHARS),
    stop: stopReasonOf(r.stop),
    replyPending: r.replyPending,
  }
}

/** 1.8 §0a.3: the newest Codex turn, restored by shape — `at` finite and above 0, a model of the §0 alphabet — or none. */
function restoreCodexTurn(v: unknown): CodexTurn | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const at = r.at
  const model = cleanAgentName(r.model, AGENT_MODEL_MAX_CHARS)
  return typeof at === 'number' && Number.isFinite(at) && at > 0 && model !== null ? { at, model } : null
}

function count(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0
}

/** 2.1.1 audit A1b-4: a stored token counter — a finite figure of at least 0 (`tokenFigure`), else 0. */
function tokenCounter(v: unknown): number {
  return tokenFigure(v) ?? 0
}

/**
 * 2.1.3 F5 (review R1-3): an open message (`Snapshot.pending`) restored field by field, as the other tables are. The
 * hour a whole hour index, the day a day key, the model a name and every figure a finite figure of at least 0 (thinking
 * may be absent, as in a 1.7 snapshot) — else no entry: a figure taken as 0 would let the message's next line add its
 * whole figure again (a `null` input doubled the bucket's), and a string concatenated. Without the entry that line is
 * a copy (`claudeSeen`) — at worst the growth of one reply is not counted, never a figure twice. The flags booleans,
 * the tier one this build prices (`isKnownTier`), the tool counts whole, the tool ids strings and at most
 * `TOOL_IDS_PER_MESSAGE`, the file names strings; a field a version 5–8 entry lacks stays absent. The caller checks the
 * project key.
 */
function restorePending(v: unknown): PendingMessage | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const r = v as Record<string, unknown>
  if (!Number.isSafeInteger(r.hour) || typeof r.day !== 'string' || !DAY_KEY_RE.test(r.day)) return null
  if (typeof r.model !== 'string' || r.model.length === 0) return null
  for (const f of PENDING_COUNTERS) {
    if (f === 'reasoning' && r[f] === undefined) continue
    if (tokenFigure(r[f]) === null) return null
  }
  const p: PendingMessage = {
    hour: r.hour as number,
    day: r.day,
    model: r.model,
    isSub: r.isSub === true,
    tier: isKnownTier(r.tier) ? r.tier : 'standard',
    input: tokenCounter(r.input), cacheWrite: tokenCounter(r.cacheWrite), cacheWrite1h: tokenCounter(r.cacheWrite1h),
    cacheRead: tokenCounter(r.cacheRead), output: tokenCounter(r.output),
    webSearch: tokenCounter(r.webSearch), webFetch: tokenCounter(r.webFetch),
    final: r.final === true,
  }
  if (r.reasoning !== undefined) p.reasoning = tokenCounter(r.reasoning)
  for (const k of ['session', 'project', 'agent', 'main'] as const) if (typeof r[k] === 'string') p[k] = r[k] as string
  if (r.tools && typeof r.tools === 'object' && !Array.isArray(r.tools)) {
    const tools: Record<string, number> = {}
    for (const [name, n] of Object.entries(r.tools)) if (name && Number.isSafeInteger(n) && (n as number) >= 0) tools[name] = n as number
    p.tools = tools
  }
  if (Array.isArray(r.toolIds)) p.toolIds = r.toolIds.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, TOOL_IDS_PER_MESSAGE)
  if (typeof r.firstAt === 'number' && Number.isFinite(r.firstAt) && r.firstAt > 0) p.firstAt = r.firstAt
  return p
}

function restoreJournalAgent(v: unknown): JournalAgent | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const agentId = cleanAgentId(r.agentId)
  if (agentId === null) return null
  const supersededBy = cleanAgentId(r.supersededBy)
  const known = r.outcome === 'completed' || r.outcome === 'failed' || r.outcome === 'stopped' ? r.outcome : null
  return {
    agentId,
    step: count(r.step),
    attempt: typeof r.attempt === 'number' && Number.isInteger(r.attempt) && r.attempt >= 1 ? r.attempt : 1,
    // The journal's stop is a replacement: without the attempt that replaced it, it is none.
    outcome: known === 'stopped' && supersededBy === null ? null : known,
    supersededBy,
  }
}

function restoreRun(v: unknown): RunRec | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const workflowId = cleanAgentId(r.workflowId)
  const sessionId = typeof r.sessionId === 'string' ? clipId(r.sessionId) : ''
  if (!sourceHasAgentTree(r.source) || workflowId === null || sessionId === '') return null
  const agents: JournalAgent[] = []
  const seen = new Set<string>()
  for (const x of Array.isArray(r.agents) ? r.agents : []) {
    if (agents.length >= MAX_RUN_AGENTS) break
    const a = restoreJournalAgent(x)
    if (a && !seen.has(a.agentId)) {
      seen.add(a.agentId)
      agents.push(a)
    }
  }
  const lastTs = finiteOrNull(r.lastTs)
  return {
    source: 'claude',
    sessionId,
    workflowId,
    journalFile: typeof r.journalFile === 'string' && r.journalFile ? r.journalFile : null,
    agents,
    agentsDropped: count(r.agentsDropped),
    steps: count(r.steps),
    lastTs: lastTs !== null && lastTs > 0 ? lastTs : 0,
    // 1.6 L4: the run record's seven fields and the file's size and time, each checked as at the read.
    record: cleanRunRecord(r.record),
    recordStat: cleanRunRecordStat(r.recordStat),
  }
}

/**
 * Collects token counts from both tools.
 *
 * Claude: one API response is written as N lines (one per content block). Dedup
 * runs on message.id and takes the maximum per field, because output_tokens is a
 * streaming snapshot. The bucket is corrected by delta so that lines of the same
 * id arriving later are not counted twice.
 *
 * Codex: total_token_usage is cumulative and is inherited as a baseline on forks.
 * Only the positive increase over the previous event is counted.
 *
 * Buckets are keyed per UTC hour while young, and folded into local days and
 * months by `rollup()`. Ingest and roll-up never overlap: the aggregator is
 * single-threaded, and the extension runs the roll-up between scans, so a line
 * can only ever see a consistent set of buckets.
 *
 * Beside the counting, Claude lines feed five agent tables for the Agents section: one
 * record per agent transcript and per main session (the same dedupe as the buckets), the
 * launches of agents and of workflow runs a parent recorded, and the workflow runs as their
 * journals record them, with the seven fields of Claude Code's own record of each (1.6 L4). They
 * hold identifiers, times and counts — never a description, a prompt, a script, a result, a
 * journal's key or an API error's text.
 */
// ------------------------------------------------------------- Gemini CLI (2.0 §3 B1, §0a.1–§0a.6)

/**
 * 2.0 §0a.6 (§7a Q16): at most this many counted-id hashes per Gemini file, the oldest forgotten first. A recording of
 * 20 000 counted responses is far beyond a session the CLI's 30-day retention keeps; past it an id forgotten could be
 * counted again by a rewrite of that file, which the aggregator counts (`geminiQuality`) and the host logs.
 */
export const GEMINI_SEEN_CAP = 20_000
/** A stored hash as `Cursor.geminiSeen` holds it — anything else is dropped at load. */
const GEMINI_SEEN_RE = /^[0-9a-f]{12}$/
/** §0a.2: a message id is a hash input of at most this many characters; a longer one is not counted. */
export const GEMINI_ID_MAX_CHARS = 128
/**
 * A tool call id, a hash input of at most this many characters. Not `cleanAgentId`'s alphabet and 64: the CLI builds
 * the id from the tool's name, `__`, and either the API's own id or a prompt id with `#` and a time (turn.ts) — the
 * id is only hashed, never kept, so its characters do not matter, only that it names one call.
 */
export const GEMINI_TOOL_ID_MAX_CHARS = 256
/** §0a.4: the project marker is read up to this many bytes; its first line is the folder's path. */
export const GEMINI_MARKER_MAX_BYTES = 4096
/** The markers' keys kept in memory, by project directory — far more than the folders one machine works in. */
const GEMINI_MARKER_MEMO = 1024
/** Opening without following a link, where the platform can refuse one (not on Windows) — the sidecar's rule. */
const NO_FOLLOW = fs.constants.O_NOFOLLOW ?? 0

/** 2.0 §0a.6: the hash a counted id is remembered by — `m` a message, `t` a tool call; the id itself is never kept. */
export function geminiIdHash(kind: 'm' | 't', id: string): string {
  return createHash('sha256').update(`tp-gemini-1\0${kind}\0${id}`).digest('hex').slice(0, 12)
}

/** 2.0 §0a.2: a message's token figures as Gemini CLI's `TokensSummary` records them (code fact 12). */
interface GeminiTokens { input: number; output: number; cached: number; thoughts: number; tool: number; total: number }
const GEMINI_TOKEN_FIELDS = ['input', 'output', 'cached', 'thoughts', 'tool', 'total'] as const

/**
 * 2.0 §0a.2: the `tokens` object through its allow-list — each field a finite number of at least 0, an absent one 0;
 * a non-number, a negative or a non-finite value makes the whole object absent (no count, never a repaired one), as
 * does `null`, a missing object or anything but a plain object.
 */
function geminiTokens(v: unknown): GeminiTokens | null {
  if (!plainObject(v)) return null
  const out: GeminiTokens = { input: 0, output: 0, cached: 0, thoughts: 0, tool: 0, total: 0 }
  for (const k of GEMINI_TOKEN_FIELDS) {
    const x = v[k]
    if (x === undefined) continue
    if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) return null
    out[k] = x
  }
  return out
}

/**
 * 2.0 §0a.4: a recording's project directory `tmp/<id>/` — the parent of its `chats/` (a main session's file lies in
 * `chats/`, a subagent's one directory below it); null for a path in neither place.
 */
function geminiProjectDir(file: string): string | null {
  let dir = path.dirname(file)
  if (path.basename(dir) !== 'chats') dir = path.dirname(dir)
  return path.basename(dir) === 'chats' ? path.dirname(dir) : null
}

/**
 * 2.0 §0a.4: the folder's absolute path from `<dir>/.project_root` — at most GEMINI_MARKER_MAX_BYTES, the first line,
 * trimmed, never through a link; null when there is no such file or its line is not an absolute path. The caller turns
 * it into a key (and a name under basename) at once: the path never outlives the call.
 */
export function readGeminiMarker(dir: string): string | null {
  let fd: number
  try {
    fd = fs.openSync(path.join(dir, '.project_root'), fs.constants.O_RDONLY | NO_FOLLOW)
  } catch {
    return null
  }
  try {
    const st = fs.fstatSync(fd)
    if (!st.isFile() || st.size === 0) return null
    const buf = Buffer.alloc(Math.min(st.size, GEMINI_MARKER_MAX_BYTES))
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    const line = buf.subarray(0, n).toString('utf8').split(/\r?\n/)[0].trim()
    return line.length > 0 && path.isAbsolute(line) ? line : null
  } catch {
    return null
  } finally {
    try { fs.closeSync(fd) } catch { /* closed */ }
  }
}

/**
 * 2.1 §0a.2: a Codex rollout's first line is read for the re-key up to this many bytes — a `session_meta` line carries
 * the model's instructions and can be long (the fixture world's longest is 181 bytes); a first line longer than this
 * leaves the rollout's key as stored.
 */
export const CODEX_META_LINE_MAX_BYTES = 1024 * 1024
/** The first line is looked for in pieces of this size, so a short line costs one small read. */
const CODEX_META_READ_CHUNK = 64 * 1024

/**
 * 2.1 §0a.2: a file's first line — at most CODEX_META_LINE_MAX_BYTES, never through a link (`O_NOFOLLOW` where the
 * platform has it), a regular file only; null when there is none or it does not end within the bound. A file shorter
 * than the bound without a newline is its own first line.
 */
function readFirstLine(file: string): string | null {
  let fd: number
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | NO_FOLLOW)
  } catch {
    return null
  }
  try {
    const st = fs.fstatSync(fd)
    if (!st.isFile() || st.size === 0) return null
    const limit = Math.min(st.size, CODEX_META_LINE_MAX_BYTES)
    // 2.1 fix pass (Review 1 F3): the line grows piece by piece, and only while no newline is found — a short line
    // costs one piece of at most 64 KiB, never a zero-filled buffer of the whole bound. Only the bytes a read returned
    // are used.
    const pieces: Buffer[] = []
    let have = 0
    while (have < limit) {
      const piece = Buffer.allocUnsafe(Math.min(CODEX_META_READ_CHUNK, limit - have))
      const n = fs.readSync(fd, piece, 0, piece.length, have)
      if (n <= 0) break
      const nl = piece.subarray(0, n).indexOf(0x0a)
      if (nl >= 0) {
        pieces.push(piece.subarray(0, nl))
        return Buffer.concat(pieces, have + nl).toString('utf8')
      }
      pieces.push(piece.subarray(0, n))
      have += n
    }
    // No newline within the bound: the whole file only when it ends there; a longer line is not read past the bound.
    return have === st.size ? Buffer.concat(pieces, have).toString('utf8') : null
  } catch {
    return null
  } finally {
    try { fs.closeSync(fd) } catch { /* closed */ }
  }
}

/**
 * 2.1 §0a.2: a rollout's project key as this build makes it — its first line through the reader's own `session_meta`
 * parse (`codexSessionMeta`, the fold applied there), so the `cwd` is read as it always is and does not outlive the
 * call: only the key comes back. Null for a first line that is not a `session_meta` with a string `cwd`.
 */
function rekeyedCodexKey(file: string, salt: string): string | null {
  const line = readFirstLine(file)
  if (line === null) return null
  let d: any
  try { d = JSON.parse(line) } catch { return null }
  if (d?.type !== 'session_meta' || !d.payload || typeof d.payload !== 'object') return null
  const meta = codexSessionMeta(d.payload, file, { isSub: false, file, attribution: 'project', projectSalt: salt, hashProjects: true })
  const key = meta.attributed?.key ?? UNATTRIBUTED
  return key === UNATTRIBUTED ? null : key
}

/**
 * 2.1 §3 A3 rule 4: how each provider's stored key is found again from its read position — a registry table, so a
 * provider is never chosen by its id. `old` the key the 2.0.0 build stored, `folded` the key this build makes; null:
 * the read position names no key (2.1 fix pass, Review 1 F2: a Claude Code read position names its folder by its path
 * alone, whether or not the transcript is still on disk). Claude Code: the cursor's directory segment below its root, a
 * path the walk already lists (no read). Codex: the cursor's stored key, and the rollout's first line read once more
 * (§0a.2). Gemini CLI: its marker is lower-cased on Windows, so its stored key is folded already — it maps to itself
 * (named, so the log does not count it as left).
 */
const REKEY_OF: Record<Source, (file: string, root: string, cur: Cursor, salt: string) => { old: string; folded: string } | null> = {
  claude: (file, root, _cur, salt) => {
    const seg = claudeProjectSegment(root, file)
    return seg === '' ? null : foldedKeyPair(salt, seg)
  },
  codex: (file, _root, cur, salt) => {
    if (cur.project === undefined || !isProjectKey(cur.project) || cur.project === UNATTRIBUTED || cur.project === OTHER_PROJECTS) return null
    const folded = rekeyedCodexKey(file, salt)
    return folded === null ? null : { old: cur.project, folded }
  },
  gemini: (_file, _root, cur) => (
    cur.project === undefined || !isProjectKey(cur.project) || cur.project === UNATTRIBUTED || cur.project === OTHER_PROJECTS
      ? null : { old: cur.project, folded: cur.project }),
}

/**
 * 2.1 §3 A3 rule 4: the re-key's map `old → folded`, made from the read positions, never from a guess — one entry per
 * stored key a cursor under a configured root names (the first one met wins); '' and OTHER_PROJECTS never. A key no
 * cursor under a configured root names (a Codex rollout deleted or moved, a directory setting changed since — a read
 * position under a directory no longer configured is kept, one gone for `GONE_PRUNE_DAYS` is dropped) is in no entry and
 * stays as stored. Run once per snapshot, by a leader, on win32.
 */
export function buildRekeyMap(cursors: ReadonlyMap<string, Cursor>, salt: string): Map<string, string> {
  const map = new Map<string, string>()
  if (salt === '') return map
  for (const [file, cur] of cursors) {
    const r = rootOf(file)
    if (r === null || !cur || typeof cur !== 'object') continue
    const pair = REKEY_OF[r.source](file, r.root, cur, salt)
    if (pair === null || pair.old === UNATTRIBUTED || pair.folded === UNATTRIBUTED) continue
    if (!map.has(pair.old)) map.set(pair.old, pair.folded)
  }
  return map
}

/**
 * 2.0 §0a.5: the providers a snapshot says its build read — the stored list through its allow-list (strings this build
 * knows), and `['claude', 'codex']` when it is absent or names no provider this build knows (every 1.15 and older
 * snapshot; a hand-edited list can never make Claude's or Codex's history read again).
 */
export function storedSources(s: Pick<Snapshot, 'sources'> | undefined): Source[] {
  const raw = s?.sources
  const known = Array.isArray(raw) ? SOURCES.filter((src) => raw.includes(src)) : []
  return known.length > 0 ? known : [...SNAPSHOT_SOURCES_BEFORE_2_0]
}

/**
 * 2.0 §0a.5: the known providers a stored snapshot did not read — each is read again from its files, its cursors,
 * buckets, tool rows and session records dropped together at load. Empty for a snapshot of this build.
 */
export function sourcesToReread(s: Snapshot | undefined): Source[] {
  if (s === undefined || s === null || typeof s !== 'object') return []
  const stored = storedSources(s)
  return SOURCES.filter((src) => !stored.includes(src))
}

/** 2.0 §3 B1/B5: what the Gemini reader set aside since the aggregator was made — counts, never a line or an id. */
export interface GeminiQuality {
  /** Responses whose recorded `total` is smaller than `input + output` — counted as recorded (§3 B2 rule 3). */
  totalsShort: number
  /** Tool calls not counted: a name outside §0's alphabet, or no usable id (§3 B5 rule 1). */
  toolsDropped: number
  /** Hashes forgotten past GEMINI_SEEN_CAP (§0a.6). */
  idsForgotten: number
  /** Files whose counted-id set is at GEMINI_SEEN_CAP — a rewrite of one may count a forgotten id again. */
  filesAtCap: number
}

export class Aggregator {
  private buckets = new Map<string, Bucket>()
  private pending = new PendingTable()
  private sessionMap = new Map<string, SessionRec>()
  /**
   * 1.14 §0a.6: the label table — per project key the newest line and, under `showProjectNames: basename`, the
   * folder's name (`Snapshot.projects`). Filled only while attribution is on; '' and OTHER_PROJECTS have entries
   * too, never a name.
   */
  private projectMap = new Map<string, ProjectLabel>()
  /** Agent transcripts, keyed by path. */
  private agentMap = new Map<string, AgentRec>()
  /** Agent launches, keyed by tool_use id. */
  private launchMap = new Map<string, AgentLaunch>()
  /** `Workflow` tool calls — the launches of workflow runs (1.6 N4) — keyed by tool_use id. */
  private runLaunchMap = new Map<string, RunLaunch>()
  /** Main Claude sessions, keyed by path: the tree's roots, kept whatever `attribution` says. */
  private mainMap = new Map<string, MainRec>()
  /** Workflow runs as their journals record them, keyed `${sessionId}|${workflowId}`. */
  private runMap = new Map<string, RunRec>()
  /** A run's journal agents by id, derived from `runMap` (rebuilt on restore). */
  private runAgentIndex = new Map<string, Map<string, JournalAgent>>()
  /**
   * The journal keys, per journal file: key → the step's ordinal and the agent of its latest
   * attempt. The only place a key lives (§0a.1): it is compared with the keys of the same
   * journal to tell a step started again from a new one, and never reaches a record, the
   * snapshot, a view, an export or the log. Not persisted: a journal's map is rebuilt from the
   * file up to its cursor before the file is read on (`rebuildJournal` in scan.ts). An entry —
   * possibly empty — means "in memory".
   */
  private journalSteps = new Map<string, Map<string, { step: number; lastAgent: string }>>()
  /** Journal lines skipped as too long to parse without a head — a count, never a line. */
  journalSkipped = 0
  /**
   * 1.6 O3 (§0a.9): the permission mode a transcript's prompt line named before the transcript had
   * a record — its first counted reply makes one and takes the mode from here (`agentFor`,
   * `mainFor`). By path, at most PENDING_MODE_MAX, oldest dropped; not persisted: a restart between
   * the prompt line and the first reply reads on past the line, and the record goes without the mode
   * until the transcript's next prompt names one — or a replay reads the line again.
   */
  private pendingMode = new Map<string, PermissionMode>()
  /**
   * Lookups between the agent tables, derived from them and rebuilt on restore: an agent's
   * file by its id and by the tool_use id its sidecar names; a launch by the agent the
   * parent's result named.
   */
  private agentFileById = new Map<string, string>()
  private agentFileByToolUse = new Map<string, string>()
  private launchByAgent = new Map<string, string>()
  /** A replay's own open messages. `pending` belongs to the counting and a replay never touches it. */
  private replayPending = new PendingTable()
  /** What a replay keeps of the records it rebuilds (identity, spawner, outcome), keyed by path. */
  private replayKept = new Map<string, AgentRec>()
  /** Tool side table, keyed `source|day|model|name`. */
  private toolStats = new Map<string, ToolStat>()
  /** Distinct names per `source|day`, for the cap; rebuilt from the rows on restore. */
  private toolNames = new Map<string, Set<string>>()
  /** `source|day` pairs whose name list is incomplete. */
  private toolsTruncated = new Set<string>()
  /**
   * Codex tool call ids already counted. Bounded and not persisted: the cursors keep a
   * region from being read twice within a run, so this only has to survive one scan.
   */
  private seenToolCalls = new Set<string>()
  /**
   * 2.0 §0a.6: each Gemini cursor's `geminiSeen` as a set, for the lookup — built from the cursor's list the first time
   * a file is read, and kept in step with it (the list is what the snapshot stores). Not persisted.
   */
  private geminiSeenSets = new WeakMap<Cursor, Set<string>>()
  /**
   * 2.0 §0a.4: the project markers' keys by project directory (and by salt and names mode) — a marker is read once per
   * directory, never per line; a key and, under basename, a cleaned name, never the path. Not persisted.
   */
  private geminiMarkers = new Map<string, { key: string; name: string | null }>()
  /** 2.0 §0a.4: how many markers were read — a count for the tests and the report, nothing else. */
  geminiMarkerReads = 0
  private geminiCounts = { totalsShort: 0, toolsDropped: 0, idsForgotten: 0 }
  cursors = new Map<string, Cursor>()
  /**
   * 2.1.2 C1 (audit A1-3): the fingerprints of the files whose read positions were dropped, per UTC month of the drop
   * (`Snapshot.goneFiles`); a file among them was counted and is not read again.
   */
  private goneFiles = new Map<string, Set<string>>()
  /**
   * 2.1.2 C1 (audit A1-4): the Claude message ids counted (`claudeIdHash`), per UTC day of the reply
   * (`Snapshot.claudeSeen`); asked when `pending` does not know an id. Never by a replay.
   */
  private claudeSeen = new Map<string, Set<number>>()
  private claudeSeenSize = 0
  /** The day `noteClaudeCounted` asked last, and its set while it is in the table — not persisted. */
  private seenHour = NaN
  private seenDay = ''
  private seenSet: Set<number> | undefined
  /** 2.1.2 C1 (audit A1-4): replies passed over as copies of counted ones — a count for the tests, not persisted. */
  claudeCopiesSkipped = 0
  attribution: Attribution = 'none'
  firstIngest: number | null = null
  /** Zone used to address late lines into rolled-up buckets and to map hours to days. */
  timeConfig: TimeConfig = SYSTEM_TIME_CONFIG
  /**
   * 2.1.2 C3 (audit R-2): under which configuration the roll-ups labelled the day buckets (`Snapshot.dayLabels`) — a late
   * line for a folded hour, and a re-read compared with the stored days, take the day that roll-up gave the hour.
   */
  private dayLabels: DayLabel[] = []
  private rollupState = { lastRun: 0, hourRetentionDays: 0, retentionDays: 0 }
  /** Which revision of the agent tables the replay last built (AGENT_TABLES_REVISION); persisted. */
  private agentsRevisionValue = 0
  /** 1.8 §0a.3: the newest counted turn of a non-forked Codex rollout; persisted (`Snapshot.codexLast`). */
  private codexLastValue: CodexTurn | null = null
  /**
   * 1.15 §0a.1: the `showProjectNames` the label table is built under — set by `fromSnapshot` (an empty aggregator too),
   * `basename` when a line brings a folder's name (`noteProject`), `hash` after `dropProjectNames`; persisted as
   * `Snapshot.projectNames` only while attribution is on.
   */
  private projectNamesValue: 'basename' | 'hash' = 'hash'
  /**
   * 2.1 §0a.1: whether every project key of this aggregator was made from a case-folded slug — true for one that holds
   * no stored key (a new aggregator, a re-read, attribution none), read from `Snapshot.projectKeyCase` at a restore, and
   * true again after `rekeyProjects`; persisted as `projectKeyCase: 'folded'` only where the fold is the rule (win32).
   */
  private keysFoldedValue = true
  /** 1.6 L5: what was written since `takeChanges` was last asked. Not persisted. */
  private changes: IngestChanges = { buckets: false, agents: false }
  /**
   * dayOfHour goes through Intl and is hit for every bucket on every query — memoised. The answer
   * depends on the hour and on the two fields of the time config that decide where a day begins, so
   * the memo holds the answers of one zone and one boundary hour, and the two are kept as they are
   * and compared field by field (1.9 L-7: with a key string built for every bucket asked about, this
   * function took 28 % of a view-model build's time in Europe/Berlin; 3 % without).
   */
  private dayMemoZone: Zone | null = null
  private dayMemoBoundary: number | null = null
  private dayMemo = new Map<number, string>()

  // ---------------------------------------------------------------- Buckets

  private dayOfHourMemo(hour: number, cfg: TimeConfig): string {
    if (cfg.zone !== this.dayMemoZone || cfg.dayBoundaryHour !== this.dayMemoBoundary) {
      this.dayMemoZone = cfg.zone
      this.dayMemoBoundary = cfg.dayBoundaryHour
      this.dayMemo.clear()
    }
    let d = this.dayMemo.get(hour)
    if (d === undefined) {
      d = dayOfHour(hour, cfg)
      this.dayMemo.set(hour, d)
    }
    return d
  }

  private get(
    source: Source, res: Resolution, hour: number | null, day: string, model: string, isSub: boolean, tier: Tier, project?: string,
  ): Bucket {
    const k = bucketKey({ source, res, hour, day, model, isSub, tier, project })
    let b = this.buckets.get(k)
    if (!b) {
      b = emptyBucket(source, model, isSub, tier, res, hour, day, project)
      this.buckets.set(k, b)
    }
    return b
  }

  /** Hour index below which hour buckets have been folded into days; null before any roll-up. */
  private hourHorizon(): number | null {
    const r = this.rollupState
    if (r.lastRun <= 0) return null
    return hourIndex(r.lastRun) - r.hourRetentionDays * 24
  }

  /**
   * 2.1.2 C4 (audit V-1): the hour below which this table holds its hours as days — the horizon of the last roll-up's
   * setting, or the furthest any roll-up folded (the last `dayLabels` segment's `before`) when that is later: a raised
   * `tokenPace.hourRetentionDays` moves the horizon back, but the hours already folded stay days. Null before any roll-up.
   */
  private foldedHourBoundary(): number | null {
    const hh = this.hourHorizon()
    const last = this.dayLabels[this.dayLabels.length - 1]
    if (last === undefined) return hh
    return hh === null ? last.before : Math.max(hh, last.before)
  }

  /**
   * 2.1.2 C5 (audit B-1): the first hour (under `cfg`) after the newest day this table holds as a bucket — how far the
   * roll-ups folded, read from the data, over every provider (one roll-up folds them all at one horizon, so the latest
   * is the closest witness; a provider quiet near the horizon has its newest day earlier). Null without any.
   * 2.1.3 F5 (review R1-1): a month is the witness only when the table holds no day — its last day lies up to 30 days
   * after the hours its days were folded from (with `tokenPace.retentionDays` near `tokenPace.hourRetentionDays`) —, and
   * the answer never lies after an hour this roll-up keeps as an hour (`keptFrom` on): the record claimed those hours as
   * formed, and after a change of zone they folded under the old one.
   * 2.1.3 FP (review A, R-1): only an hour a fold can have left beside the witness clamps — one from 36 hours before the
   * witness's first day on (the newest day, or the newest month's first day), where the fold that formed it stopped
   * under any zone and boundary hour. A 2.1.1 snapshot can hold a stray hour deeper below, inside a day already formed
   * (2.1.1's `bucketFor` opened one for a late line after a raised `tokenPace.hourRetentionDays`, R1-6); a record ending
   * at it left the formed days above it outside, and after a change of zone a carry counted them twice. Such a stray
   * stays inside the claim, as in 2.1.2.
   */
  private formedDaysEnd(cfg: TimeConfig, keptFrom: number): number | null {
    let newestDay: string | null = null
    let newestMonth: string | null = null
    for (const b of this.buckets.values()) {
      if (b.res === 'd') {
        if (newestDay === null || b.day > newestDay) newestDay = b.day
      } else if (b.res === 'm' && (newestMonth === null || b.day > newestMonth)) newestMonth = b.day
    }
    const newest = newestDay ?? (newestMonth === null ? null : monthBounds(newestMonth).last)
    if (newest === null) return null
    // Local midnight with any zone and boundary hour lies after this hour; the local day never goes back as hours pass.
    let h = hourIndex(Date.parse(`${newest}T00:00:00Z`)) - 36
    while (dayOfHour(h, cfg) <= newest) h++
    const witnessFirst = newestDay ?? monthBounds(newestMonth!).first
    const from = Math.max(keptFrom, hourIndex(Date.parse(`${witnessFirst}T00:00:00Z`)) - 36)
    let oldestKept: number | null = null
    for (const b of this.buckets.values()) {
      if (b.res === 'h' && b.hour !== null && b.hour >= from && (oldestKept === null || b.hour < oldestKept)) oldestKept = b.hour
    }
    return oldestKept === null ? h : Math.min(h, oldestKept)
  }

  /**
   * Day below which day buckets have been folded into months; null before any roll-up.
   * 2.1.3 FP (review B-1): public for the heatmap — the month that holds this day is folded only up to it.
   */
  dayHorizon(): string | null {
    const r = this.rollupState
    if (r.lastRun <= 0) return null
    // 2.1.2 C3 (audit R-2): the day of the last roll-up under its own configuration — the last segment's.
    const last = this.dayLabels[this.dayLabels.length - 1]
    return addDays(dayOf(r.lastRun, last ? labelConfig(last) : this.timeConfig), -r.retentionDays)
  }

  /**
   * 2.1.2 C3 (audit R-2): the local day the roll-ups gave a folded hour — under the configuration of the segment that
   * holds it (the first one for an hour below every segment), else under `fallback` (an hour no roll-up of this
   * aggregator folded, or a snapshot that predates the record).
   */
  private labelledDayOf(hour: number, fallback: TimeConfig): string {
    const last = this.dayLabels[this.dayLabels.length - 1]
    if (last === undefined || hour >= last.before) return this.dayOfHourMemo(hour, fallback)
    for (const l of this.dayLabels) if (hour < l.before) return dayOfHour(hour, labelConfig(l))
    return this.dayOfHourMemo(hour, fallback)
  }

  /**
   * 2.1.2 C3 (audit R-2), at the roll-up: the hours below `before` are folded under `tcfg` from now on. The last segment
   * grows while the configuration stays; a changed one gets a segment of its own — one that labels no hour yet (a
   * roll-up within the hour of the one before) is replaced, so the last segment is always the last roll-up's.
   */
  private noteDayLabels(before: number, tcfg: TimeConfig): void {
    const zone = zoneName(tcfg.zone)
    const dayBoundaryHour = boundaryHour(tcfg)
    const list = this.dayLabels
    if (list.length >= 2 && list[list.length - 1].before <= list[list.length - 2].before) list.pop()
    const last = list[list.length - 1]
    if (last === undefined) { list.push({ before, zone, dayBoundaryHour }); return }
    const at = Math.max(before, last.before)
    if (last.zone === zone && last.dayBoundaryHour === dayBoundaryHour) { last.before = at; return }
    list.push({ before: at, zone, dayBoundaryHour })
    if (list.length > DAY_LABELS_CAP) list.splice(0, list.length - DAY_LABELS_CAP)
  }

  /**
   * The bucket a line belongs to. Normally the hour bucket; but a late line for an hour
   * that the roll-up has already folded away must land in the day (or month) bucket that
   * now holds that hour — otherwise the roll-up would silently resurrect hour buckets and
   * the next roll-up would fold them again, double-shifting nothing but confusing sums.
   * 2.1.3 F5 (review R1-6): "folded" is `foldedHourBoundary` — after a raised `tokenPace.hourRetentionDays` the setting's
   * horizon lies before hours already folded, and a late line for one of them opened an hour bucket beside its day.
   */
  bucketFor(source: Source, hour: number, day: string, model: string, isSub: boolean, tier: Tier, project?: string): Bucket {
    // Asked for by the counting alone — every ingest that adds to a bucket gets it here (1.6 L5).
    this.changes.buckets = true
    const hh = this.foldedHourBoundary()
    if (hh === null || hour >= hh) return this.get(source, 'h', hour, day, model, isSub, tier, project)
    // 2.1.2 C3 (audit R-2): the day the roll-up that folded the hour gave it, whatever the configuration is now.
    const rolledDay = this.labelledDayOf(hour, this.timeConfig)
    const dh = this.dayHorizon()
    // 1.14 §3 A2 rule 3: a late line takes its project into the day or month that holds its hour.
    if (dh === null || rolledDay >= dh) return this.get(source, 'd', null, rolledDay, model, isSub, tier, project)
    return this.get(source, 'm', null, monthOf(rolledDay), model, isSub, tier, project)
  }

  private noteIngest(ts: number): void {
    if (this.firstIngest === null || ts < this.firstIngest) this.firstIngest = ts
  }

  // --------------------------------------------------------------- Sessions

  /**
   * 2.1.1 audit A1-1: a transcript renamed since it was read (a Codex rollout archived or unarchived) — its
   * cursor and its session record are keyed by the new path from now on, so the file is read on, not again.
   */
  moveFile(from: string, to: string): void {
    const cur = this.cursors.get(from)
    if (cur) {
      // 2.1.3 F5 (review R1-5): the file is there under its new path — the mark a sweep set on the old one goes, or a
      // roll-up before the next sweep (a watcher event's scan runs none) would prune the cursor just moved.
      delete cur.goneSince
      this.cursors.delete(from)
      this.cursors.set(to, cur)
    }
    const s = this.sessionMap.get(from)
    if (s && !this.sessionMap.has(to)) {
      this.sessionMap.delete(from)
      this.sessionMap.set(to, s)
    }
  }

  private sessionFor(file: string, ctx: IngestContext, make: () => SessionRec): SessionRec {
    let s = this.sessionMap.get(file)
    if (!s) {
      s = make()
      this.sessionMap.set(file, s)
    }
    // The snapshot records the setting its session table was collected under.
    this.attribution = ctx.attribution
    return s
  }

  private newSession(
    source: Source, sessionId: string, project: string, isSub: boolean, parent: string | null, ts: number,
  ): SessionRec {
    return {
      source, sessionId, project,
      isSub, parent,
      firstTs: ts, lastTs: ts,
      models: [],
      input: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, reasoning: 0,
      requests: 0, outputFinal: 0,
      lastCacheTtl: null, lastCacheWriteTs: null,
      turnGapsMs: [],
    }
  }

  // --------------------------------------------------------------- Projects

  /**
   * 1.14 §3 A2 rule 2: a line of project `key` — `lastTs` the newest, a name only when the table has none yet (the
   * first name it gets is kept); '' and OTHER_PROJECTS never take a name. 2.1 §3 A3 rule 2: but a name with an
   * upper-case letter takes the place of the same name in lower case (`preferCasedName` — on win32 Gemini CLI's marker
   * is lower-cased, Claude Code's directory and Codex's `cwd` are not); elsewhere two names of one key never differ so.
   */
  private noteProject(key: string, ts: number | null, name: string | null): void {
    let label = this.projectMap.get(key)
    if (!label) {
      label = { lastTs: 0 }
      this.projectMap.set(key, label)
    }
    if (ts !== null && Number.isFinite(ts) && ts > label.lastTs) label.lastTs = ts
    if (name !== null && key !== UNATTRIBUTED && key !== OTHER_PROJECTS) label.name = preferCasedName(label.name ?? null, name) ?? undefined
    // 1.15 §0a.1: a name is read only under basename (`IngestContext.hashProjects` false) — the table is built so. The
    // host's aggregator already says so (fromSnapshot); one made with `new Aggregator()` learns it here.
    if (name !== null) this.projectNamesValue = 'basename'
  }

  /**
   * §0a.1: the key of a Claude transcript, hashed once per file — kept on its cursor (never the segment, which is
   * dropped after the call); a line without a cursor (a test's) is hashed each time.
   */
  private claudeKeyFor(place: ClaudePlacement, ctx: IngestContext, cur: Cursor | undefined): string {
    if (cur && cur.project !== undefined) return cur.project
    const key = claudeProjectOf(place, ctx)
    if (cur) cur.project = key
    return key
  }

  /**
   * 2.1 §3 A3 rule 4 (§0a.1): whether the one-time re-key is due — the fold is the rule here (win32), attribution is on,
   * and the stored snapshot did not say its keys were folded (every 2.0.0 and older one, and one a 2.0.0 build saved
   * over a folded one). The host asks it as a leader only.
   */
  needsKeyFold(): boolean {
    return keyCaseFolds() && this.attribution !== 'none' && !this.keysFoldedValue
  }

  /**
   * 2.1 §3 A3 rule 5 (§2.4): every stored project key through the re-key's map — buckets re-made under the new key (two
   * of one coordinate added up, so every sum stays exact), session records', open messages' and cursors' `project`, and
   * the label table (the newest `lastTs`, the name by `preferCasedName`). '' and OTHER_PROJECTS never move (`rekeyed`);
   * an old key the map does not name is left as stored. Idempotent: a key mapped to itself changes nothing. Returns
   * the log line's figures: how many keys moved, into how many, and how many keys no entry of the map names (a key no
   * read position under a configured directory names any more — the map names every key it read, a folded one too).
   * After it the keys count as folded.
   */
  rekeyProjects(map: ReadonlyMap<string, string>): { merged: number; into: number; left: number } {
    const stored = new Set<string>()
    for (const b of this.buckets.values()) if (b.project !== undefined) stored.add(b.project)
    for (const r of this.sessionMap.values()) stored.add(r.project)
    for (const k of this.projectMap.keys()) stored.add(k)
    for (const c of this.cursors.values()) if (c.project !== undefined) stored.add(c.project)
    for (const p of this.pending.values()) if (p.project !== undefined) stored.add(p.project)
    stored.delete(UNATTRIBUTED)
    stored.delete(OTHER_PROJECTS)
    const moved = [...stored].filter((k) => rekeyed(map, k) !== k)
    const named = new Set<string>([...map.keys(), ...map.values()])
    const left = [...stored].filter((k) => !named.has(k)).length
    if (moved.length > 0) {
      const buckets = new Map<string, Bucket>()
      for (const b of this.buckets.values()) {
        const to = b.project === undefined ? undefined : rekeyed(map, b.project)
        // A bucket that moves is copied first: the stored one can be a live bucket of another aggregator.
        const row = to === b.project ? b : { ...b, project: to }
        const k = bucketKey(row)
        const have = buckets.get(k)
        if (!have) { buckets.set(k, row); continue }
        const sum = { ...have }
        mergeInto(sum, row)
        buckets.set(k, sum)
      }
      this.buckets = buckets
      // A record, a cursor or an open message that changes is copied too — a restored one can be another aggregator's.
      for (const [k, r] of this.sessionMap) {
        const to = rekeyed(map, r.project)
        if (to !== r.project) this.sessionMap.set(k, { ...r, project: to })
      }
      for (const [k, c] of this.cursors) {
        const to = c.project === undefined ? undefined : rekeyed(map, c.project)
        if (to !== c.project) this.cursors.set(k, { ...c, project: to })
      }
      for (const [k, p] of this.pending) {
        const to = p.project === undefined ? undefined : rekeyed(map, p.project)
        if (to !== p.project) this.pending.set(k, { ...p, project: to })
      }
      const labels = new Map<string, ProjectLabel>()
      for (const [k, label] of this.projectMap) {
        const to = rekeyed(map, k)
        const have = labels.get(to)
        if (!have) { labels.set(to, { ...label }); continue }
        if (label.lastTs > have.lastTs) have.lastTs = label.lastTs
        const name = preferCasedName(have.name ?? null, label.name ?? null)
        if (name !== null) have.name = name
      }
      this.projectMap = labels
      this.changes.buckets = true
    }
    this.keysFoldedValue = true
    return { merged: moved.length, into: new Set(moved.map((k) => rekeyed(map, k))).size, left }
  }

  /** 1.14 §0a.6: the label table, a copy — per project key the newest line and, with names on, the folder's name. */
  projects(): Record<string, ProjectLabel> {
    const out: Record<string, ProjectLabel> = {}
    for (const [k, v] of this.projectMap) out[k] = { ...v }
    return out
  }

  /**
   * What a view prints for a project key (project.ts `projectLabel`): the folder's name when the table holds one —
   * it holds names only under `showProjectNames: basename` —, else `p:` + the key; `(no project)`, `other projects`.
   */
  projectLabelOf(key: string): string {
    const label = this.projectMap.get(key)
    return projectLabel(key, label ? { [key]: label } : {}, true)
  }

  /** §3 A7: `showProjectNames` switched to hash — every name leaves the label table at once, no re-read. */
  dropProjectNames(): void {
    for (const label of this.projectMap.values()) delete label.name
    // 1.15 §0a.1: the table now holds what a hash build holds — the next snapshot says so.
    this.projectNamesValue = 'hash'
  }

  /** A new request in a session: its distance to the previous one approximates a turn. */
  private noteTurn(s: SessionRec, ts: number, model: string): void {
    if (ts > s.lastTs) {
      s.turnGapsMs.push(ts - s.lastTs)
      if (s.turnGapsMs.length > TURN_GAP_CAP) s.turnGapsMs.splice(0, s.turnGapsMs.length - TURN_GAP_CAP)
      s.lastTs = ts
    }
    if (ts < s.firstTs) s.firstTs = ts
    if (!s.models.includes(model)) s.models.push(model)
  }

  private noteCacheWrite(s: SessionRec, cacheWrite: number, cacheWrite1h: number, ts: number): void {
    if (cacheWrite <= 0) return
    s.lastCacheTtl = cacheWrite1h > 0 ? '1h' : '5m'
    s.lastCacheWriteTs = ts
  }

  // ------------------------------------------------------------------ Tools

  /**
   * Credits `n` calls of one tool to a day.
   *
   * The cap counts distinct names per (source, day) across models: names come from the
   * transcript and a generator that invents one per call would otherwise grow the state
   * file without bound. Names beyond the cap are dropped and the day is flagged, because
   * a short list that does not say it is short is a wrong list.
   */
  private addTool(source: Source, day: string, model: string, name: string, n: number): void {
    if (!(n > 0) || !name || !day) return
    // The tool table is one of the tables the whole view model reads, as the buckets are (1.6 L5).
    this.changes.buckets = true
    const clean = name.length > TOOL_NAME_MAX_CHARS ? name.slice(0, TOOL_NAME_MAX_CHARS) : name
    const k = toolKey({ source, day, model, name: clean })
    const have = this.toolStats.get(k)
    if (have) {
      have.calls += n
      return
    }
    const dayKey = toolDayKey(source, day)
    let names = this.toolNames.get(dayKey)
    if (!names) {
      names = new Set<string>()
      this.toolNames.set(dayKey, names)
    }
    if (!names.has(clean) && names.size >= TOOL_NAME_CAP) {
      this.toolsTruncated.add(dayKey)
      return
    }
    names.add(clean)
    this.toolStats.set(k, { source, day, model, name: clean, calls: n })
  }

  /** True the first time a tool call id is seen; keeps the memory bounded (oldest first). */
  private firstSightOfCall(id: string): boolean {
    if (this.seenToolCalls.has(id)) return false
    this.seenToolCalls.add(id)
    if (this.seenToolCalls.size > TOOL_CALL_MEMORY) {
      const drop = this.seenToolCalls.size - TOOL_CALL_MEMORY
      let i = 0
      for (const k of this.seenToolCalls) {
        this.seenToolCalls.delete(k)
        if (++i >= drop) break
      }
    }
    return true
  }

  /**
   * Counts the `tool_use` blocks of one Claude line onto its message, and returns how many
   * calls that added — the figure an agent's or a session's record takes as its tool calls.
   *
   * Claude writes one content block per line under a repeated `message.id`, so a message
   * with two parallel `Read` calls arrives as two lines. Counting by block id makes those
   * two calls, while a line read twice stays one; a block without an id falls back to the
   * max-per-name rule, which never double counts but folds parallel calls of one tool into
   * a single call. `p.day`/`p.model` place the count on the message, not on the late line.
   * With `toTable` false (a replay) the side table is left alone; only the message's own
   * memory of what it counted moves, and that memory belongs to the replay.
   *
   * 1.6 N5 (§0a.5): it also says which tool the line called last — the name of its last
   * `tool_use` block, through the tool names' alphabet (`cleanAgentName`, at most
   * TOOL_NAME_MAX_CHARS), null for a name that does not fit it, and `undefined` for a line that
   * calls none — for the agent record, which keeps the transcript's last call and its time. Of a
   * block only its `type`, `name` and `id` are named; its `input` is never looked at.
   */
  private countClaudeTools(p: PendingMessage, content: unknown, toTable = true): ToolCalls {
    if (!Array.isArray(content)) return { added: 0, last: undefined }
    let added = 0
    let last: string | null | undefined
    const counts = new Map<string, number>()
    for (const c of content) {
      if (!c || typeof c !== 'object') continue
      const b = c as { type?: unknown; name?: unknown; id?: unknown }
      // Only real tool calls: a `server_tool_use` block is already counted as webSearch /
      // webFetch on the bucket, and listing it here would report the same call twice.
      if (b.type !== 'tool_use') continue
      last = cleanAgentName(b.name, TOOL_NAME_MAX_CHARS)
      const name = str(b.name)
      if (!name) continue
      const id = str(b.id)
      if (id) {
        const ids = p.toolIds ?? (p.toolIds = [])
        if (ids.includes(id)) continue
        if (ids.length < TOOL_IDS_PER_MESSAGE) ids.push(id)
        const tools = p.tools ?? (p.tools = {})
        tools[name] = (tools[name] ?? 0) + 1
        if (toTable) this.addTool('claude', p.day, p.model, name, 1)
        added += 1
        continue
      }
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    if (counts.size === 0) return { added, last }
    const tools = p.tools ?? (p.tools = {})
    for (const [name, cand] of counts) {
      const prev = tools[name] ?? 0
      if (cand <= prev) continue
      tools[name] = cand
      if (toTable) this.addTool('claude', p.day, p.model, name, cand - prev)
      added += cand - prev
    }
    return { added, last }
  }

  // ---------------------------------------------------------------- Claude

  /**
   * Processes one line of a Claude transcript. Returns true when anything changed: a counted
   * response, or an agent's record — a launch, a result, a notification.
   */
  addClaudeLine(raw: string, ctx: IngestContext): boolean {
    // 1.6 O3: what is counted on the raw line, before — and for most lines instead of — a parse: the
    // tool results marked as errors (§0a.6) and a prompt line's permission mode (§0a.9).
    let changed = this.rawGates(raw, ctx)
    // A compaction's line is recognised on the raw line too, and then parsed (§0a.10); the line
    // holding a compaction's summary never is, whatever it mentions.
    const compaction = raw.indexOf(COMPACT_BOUNDARY_LITERAL) >= 0
    // `undefined` while the line is not parsed; null for one that does not parse.
    let d: any
    if (raw.indexOf(COMPACT_SUMMARY_LITERAL) < 0 && (compaction || worthParsing(raw))) {
      try { d = JSON.parse(raw) } catch { d = null }
      if (d && typeof d === 'object') {
        const noted = d.type === 'assistant' ? this.claudeResponse(d, ctx)
          : d.type === 'user' ? this.agentResult(d, ctx)
            : d.type === 'queue-operation' ? this.agentNotification(d)
              : d.type === 'system' && compaction ? this.noteCompaction(d, ctx)
                : false
        changed = noted || changed
      }
    }
    // 1.8 §0a.5: whether the main transcript's newest message line is the user's.
    // 1.9 §0a.1: a user line's time, too — matched on the raw line, never parsed for it.
    if (!ctx.isSub) changed = this.noteMessageKind(ctx.file, messageKindOf(raw, d), raw) || changed
    // 1.6 L5: a Claude line that changed anything reached an agent table — the record of the
    // transcript it is in (an agent's, or the main session's the tree roots on), a launch, a run's
    // launch or an outcome. Its buckets, where it has any, mark themselves (`bucketFor`).
    if (changed) this.changes.agents = true
    return changed
  }

  /**
   * 1.8 §0a.5 (probe P-6): the kind of a main transcript's newest message line onto its record's
   * `lastRequest` — a user line (a prompt or a tool result) sets `replyPending`, an assistant line (any
   * reply, an error line and a placeholder included) clears it; every other line leaves it. Lines are
   * taken in the order the file holds them, so the flag is the newest line's. A record without a
   * request that touched the cache has no flag to set. 1.9 §0a.1: a user line also raises the record's
   * `lastUserAt` to the line's time (`userLineTimeOf` on the raw line) — whether or not the record has a
   * request of the cache; an older time never lowers it, and a line without one leaves it. A user line
   * before the transcript's first counted reply finds no record and sets nothing. True when the flag or
   * the time changed.
   */
  private noteMessageKind(file: string, kind: 'user' | 'assistant' | null, raw: string): boolean {
    if (kind === null) return false
    const rec = this.mainMap.get(file)
    if (!rec) return false
    let changed = false
    if (kind === 'user') {
      const at = userLineTimeOf(raw)
      if (at !== null && (rec.lastUserAt === null || !(at <= rec.lastUserAt))) {
        rec.lastUserAt = at
        changed = true
      }
    }
    const last = rec.lastRequest
    if (!last) return changed
    const pending = kind === 'user'
    if (last.replyPending === pending) return changed
    last.replyPending = pending
    return true
  }

  /**
   * 1.6 O3: the two raw-line gates. In an agent's transcript, every `"is_error":true` is a tool
   * result marked as an error (§0a.6), added to the agent's record — a tool result answers a call of
   * a reply that came before it, so the record is there; one before the transcript's first counted
   * reply is not counted. In any Claude transcript, a permission mode (§0a.9) goes to the record, or
   * waits for it in `pendingMode`. Neither line is parsed for it. True when a record changed.
   */
  private rawGates(raw: string, ctx: IngestContext): boolean {
    let changed = false
    if (ctx.isSub) {
      const errors = toolErrorsOf(raw)
      const rec = errors > 0 ? this.agentMap.get(ctx.file) : undefined
      // A record that does not count them (restored from before O3) is left as it is.
      if (rec && rec.toolErrors !== null) {
        rec.toolErrors += errors
        changed = true
      }
    }
    const mode = permissionModeOf(raw)
    if (mode !== null) changed = this.notePermissionMode(ctx, mode) || changed
    return changed
  }

  /**
   * A permission mode onto the transcript's record — a later one overwrites — or, before the record
   * exists, into `pendingMode` for it: the prompt line that names the mode comes before the first
   * counted reply. Below `subagents` only an agent transcript is remembered.
   */
  private notePermissionMode(ctx: IngestContext, mode: PermissionMode): boolean {
    const rec = ctx.isSub ? this.agentMap.get(ctx.file) : this.mainMap.get(ctx.file)
    if (rec) {
      if (rec.permissionMode === mode) return false
      rec.permissionMode = mode
      return true
    }
    if (ctx.isSub && !AGENT_FILE_RE.test(path.basename(ctx.file))) return false
    this.pendingMode.delete(ctx.file)
    this.pendingMode.set(ctx.file, mode)
    if (this.pendingMode.size > PENDING_MODE_MAX) {
      const oldest = this.pendingMode.keys().next()
      if (!oldest.done) this.pendingMode.delete(oldest.value)
    }
    return false
  }

  /** The permission mode waiting for a record that is being made now, taken out of `pendingMode`. */
  private takePendingMode(file: string): PermissionMode | null {
    const mode = this.pendingMode.get(file)
    if (mode === undefined) return null
    this.pendingMode.delete(file)
    return mode
  }

  /**
   * A compaction line (§0a.10) onto its transcript's record: counted, and kept when it is the latest.
   * A transcript compacts after replies it counted, so the record is there; a compaction before the
   * first counted reply (not observed) is not counted.
   */
  private noteCompaction(d: any, ctx: IngestContext): boolean {
    const at = lineTime(d)
    const c = at === null ? null : compactionOf(d, at)
    if (c === null) return false
    const rec = ctx.isSub ? this.agentMap.get(ctx.file) : this.mainMap.get(ctx.file)
    if (!rec) return false
    rec.compactions += 1
    if (rec.lastCompaction === null || c.at >= rec.lastCompaction.at) rec.lastCompaction = c
    return true
  }

  /** One assistant line: its tokens onto buckets, session and agent tables, and its launches. */
  private claudeResponse(d: any, ctx: IngestContext): boolean {
    const m = d.message
    if (!m || typeof m !== 'object') return false
    const parsed = Date.parse(d.timestamp ?? '')
    // The agent tables take a line's own time or nothing: a record dated "now" would show an
    // agent that finished last week as running. The buckets keep the fallback they always had.
    const at = Number.isFinite(parsed) ? parsed : null
    // Placeholder and error lines carry all-zero usage and would only inflate the request count.
    // In an agent's transcript an error line is a request the API rejected (1.6 N3, §0a.2): the
    // agent's record keeps what `rejectedOf` reads of it, and nothing is counted. A main
    // transcript's error lines stay skipped.
    if (d.isApiErrorMessage) {
      return d.isApiErrorMessage === true && ctx.isSub && at !== null
        ? this.noteRejected(ctx.file, at, rejectedOf(d), versionOf(d)) : false
    }
    if (m.model === '<synthetic>') return false
    const launched = at !== null && this.noteLaunches(m.content, at, ctx)
    const u = m.usage
    if (!u || typeof u !== 'object') return launched
    const id = m.id
    if (typeof id !== 'string' || !id) return launched
    // 2.1.2 C1 (audit A1-4): an id counted before that has left the open messages is a copy — a session forked or resumed
    // into a new file, a transcript read again from its first byte —, and nothing of it is counted again. Not in a
    // replay, which keeps its own open messages and counts nothing.
    // The hash once per new reply: asked here, kept below when the reply is counted.
    const idHash = ctx.agentsOnly !== true && !this.pending.has(id) ? claudeIdHash(id) : null
    if (idHash !== null && this.claudeCounted(idHash)) {
      this.claudeCopiesSkipped++
      return launched
    }

    const ts = at ?? Date.now()
    const hour = hourIndex(ts)
    const day = localDay(ts)
    const model = typeof m.model === 'string' ? m.model : 'unknown'
    const final = m.stop_reason != null
    const isSub = ctx.isSub
    // 1.6 N8 (§0a.4): an agent's transcript only — no main session's record carries an effort.
    // 1.6 O3 (§0a.8): the Claude Code version that wrote the line, for either kind of record.
    const notes: LineNotes = { effort: isSub ? effortOf(d) : null, version: versionOf(d), miss: null }
    // A replay rebuilds the agent tables and nothing else. It keeps open messages of its own,
    // so the counting side's are neither read nor written, and nothing that counts is touched.
    const replay = ctx.agentsOnly === true
    const pending = replay ? this.replayPending : this.pending

    const cand = {
      input: num(u.input_tokens),
      cacheWrite: num(u.cache_creation_input_tokens),
      // The 1h variant costs 2x input instead of 1.25x and must be tracked separately.
      cacheWrite1h: num(u.cache_creation?.ephemeral_1h_input_tokens),
      cacheRead: num(u.cache_read_input_tokens),
      // iterations[] is already the total and must not be added on top.
      output: num(u.output_tokens),
      // Thinking tokens are a subset of output: reported alongside, never added to it.
      reasoning: num(u.output_tokens_details?.thinking_tokens),
      webSearch: num(u.server_tool_use?.web_search_requests),
      webFetch: num(u.server_tool_use?.web_fetch_requests),
    }

    const cur = replay ? undefined : this.cursors.get(ctx.file)
    if (cur) cur.lastTs = ts
    if (!replay) this.noteIngest(ts)

    // 1.14 §0a.1: with attribution on, the key of the folder the transcript lies under — on every bucket its
    // lines open, in the label table and on the session record; a main line may name the folder (§0a.2).
    const attributed = !replay && ctx.attribution !== 'none'
    const place = attributed ? claudePlacement(ctx.file, isSub) : null
    const project = place ? this.claudeKeyFor(place, ctx, cur) : undefined
    if (place && project !== undefined) this.noteProject(project, ts, claudeProjectName(d, place.slug, ctx))

    const prev = pending.get(id)
    if (!prev) {
      // A model priced by prompt length (Claude Haiku 5.5): the reply goes to its short or its long bucket.
      const tier = claudeTier(tierOf(u.speed, u.inference_geo), model, day, promptOf(cand))
      const p: PendingMessage = { hour, day, model, isSub, tier, ...cand, final }
      if (project !== undefined) p.project = project
      const tools = this.countClaudeTools(p, m.content, !replay)
      if (!replay) {
        const b = this.bucketFor('claude', hour, day, model, isSub, tier, project)
        b.input += cand.input
        b.cacheWrite += cand.cacheWrite
        b.cacheWrite1h += cand.cacheWrite1h
        b.cacheRead += cand.cacheRead
        b.output += cand.output
        b.reasoning += cand.reasoning
        b.webSearch += cand.webSearch
        b.webFetch += cand.webFetch
        b.requests += 1
        if (final) b.outputFinal += 1
      }

      if (place && project !== undefined) {
        const s = this.sessionFor(ctx.file, ctx, () => this.newSession(
          'claude', claudeSessionOf(d, ctx.file), project, isSub, place.parent, ts,
        ))
        // A record folded into other projects (§3 A3) takes its folder's key back with its next line.
        s.project = project
        if (cur) cur.sessionId = s.sessionId
        this.noteTurn(s, ts, model)
        s.input += cand.input
        s.cacheWrite += cand.cacheWrite
        s.cacheWrite1h += cand.cacheWrite1h
        s.cacheRead += cand.cacheRead
        s.output += cand.output
        s.reasoning += cand.reasoning
        s.requests += 1
        if (final) s.outputFinal += 1
        this.noteCacheWrite(s, cand.cacheWrite, cand.cacheWrite1h, ts)
        p.session = ctx.file
      }

      // 1.6 O3 (§0a.7): why the cache missed, on a message's first line only — its later lines repeat it.
      if (isSub) notes.miss = cacheMissOf(m)
      // 1.8 §0a.2: a main message remembers when its first line came — the request's time.
      else if (at !== null) p.firstAt = at
      notes.stop = m.stop_reason
      if (at !== null) this.creditMessage(p, cand, final, tools, at, m.model, notes, ctx)
      pending.set(id, p)
      // 2.1.3 F5 (review R1-4): which transcript wrote which reply last — the counting side's alone.
      if (!replay) this.pending.noteLine(id, ownerKey(ctx.file))
      this.trimPending(pending)
      if (idHash !== null) this.noteClaudeCounted(idHash, hour)
      return true
    }

    // Known id: only add the difference to the running maximum. Claude puts each content
    // block on its own line, so the tool calls of a message arrive on the *later* lines of
    // its id: counting them only in the branch above would miss them.
    const tools = this.countClaudeTools(prev, m.content, !replay)
    const prevReasoning = prev.reasoning ?? 0
    const next = {
      input: Math.max(prev.input, cand.input),
      cacheWrite: Math.max(prev.cacheWrite, cand.cacheWrite),
      cacheWrite1h: Math.max(prev.cacheWrite1h, cand.cacheWrite1h),
      cacheRead: Math.max(prev.cacheRead, cand.cacheRead),
      output: Math.max(prev.output, cand.output),
      reasoning: Math.max(prevReasoning, cand.reasoning),
      webSearch: Math.max(prev.webSearch, cand.webSearch),
      webFetch: Math.max(prev.webFetch, cand.webFetch),
    }
    const delta = {
      input: next.input - prev.input,
      cacheWrite: next.cacheWrite - prev.cacheWrite,
      cacheWrite1h: next.cacheWrite1h - prev.cacheWrite1h,
      cacheRead: next.cacheRead - prev.cacheRead,
      output: next.output - prev.output,
      reasoning: next.reasoning - prevReasoning,
      webSearch: next.webSearch - prev.webSearch,
      webFetch: next.webFetch - prev.webFetch,
    }
    const newlyFinal = final && !prev.final
    // Filed by prompt length, and a later line (the closing one states cumulative figures) took the prompt over the
    // threshold: the whole reply is long, so what its lines counted so far moves with it. A reply stored before the reader
    // filed by length keeps its tier: its bucket stays unpriced.
    if (prev.tier === 'short' || prev.tier === 'short-us') {
      const tier = claudeTier(prev.tier, prev.model, prev.day, promptOf(next))
      if (replay) prev.tier = tier
      else this.refile(prev, tier, attributed ? prev.project ?? UNATTRIBUTED : undefined)
    }
    if (!replay) {
      // Looked up by the message's own hour, so a late line follows its message into a
      // rolled-up bucket — and, with attribution on, by the project its first line opened (1.14 §3 A2 rule 1). A
      // message restored without one (a snapshot edited by hand) grows the unattributed bucket.
      const b = this.bucketFor('claude', prev.hour, prev.day, prev.model, prev.isSub, prev.tier,
        attributed ? prev.project ?? UNATTRIBUTED : undefined)
      b.input += delta.input
      b.cacheWrite += delta.cacheWrite
      b.cacheWrite1h += delta.cacheWrite1h
      b.cacheRead += delta.cacheRead
      b.output += delta.output
      b.reasoning += delta.reasoning
      b.webSearch += delta.webSearch
      b.webFetch += delta.webFetch
      if (newlyFinal) b.outputFinal += 1
    }

    const s = !replay && prev.session ? this.sessionMap.get(prev.session) : undefined
    if (s) {
      s.input += delta.input
      s.cacheWrite += delta.cacheWrite
      s.cacheWrite1h += delta.cacheWrite1h
      s.cacheRead += delta.cacheRead
      s.output += delta.output
      s.reasoning += delta.reasoning
      if (newlyFinal) s.outputFinal += 1
      if (ts > s.lastTs) s.lastTs = ts
      this.noteCacheWrite(s, delta.cacheWrite, delta.cacheWrite1h, ts)
    }

    notes.stop = m.stop_reason
    this.creditGrowth(prev, delta, next, newlyFinal, tools, at, m.model, notes, ctx)

    prev.input = next.input
    prev.cacheWrite = next.cacheWrite
    prev.cacheWrite1h = next.cacheWrite1h
    prev.cacheRead = next.cacheRead
    prev.output = next.output
    prev.reasoning = next.reasoning
    prev.webSearch = next.webSearch
    prev.webFetch = next.webFetch
    prev.final = prev.final || final
    if (newlyFinal) pending.markFinal(id)
    if (!replay) this.pending.noteLine(id, ownerKey(ctx.file))
    return true
  }

  /**
   * Moves what an open Claude message has counted so far into the bucket of another tier: every figure it holds, its
   * request and its final mark, each at most as far as the bucket it leaves still holds it (one folded into other projects
   * since holds none), so no total changes. A bucket left with nothing goes. The bucket left is replaced, not written to:
   * it can be the stored snapshot's own (`restoreBucket`).
   */
  private refile(p: PendingMessage, tier: Tier, project: string | undefined): void {
    if (p.tier === tier) return
    const at = (t: Tier): Bucket => this.bucketFor('claude', p.hour, p.day, p.model, p.isSub, t, project)
    const from = { ...at(p.tier) }
    const to = { ...at(tier) }
    const mine: Record<(typeof BUCKET_COUNTERS)[number], number> = {
      input: p.input, cacheWrite: p.cacheWrite, cacheWrite1h: p.cacheWrite1h, cacheRead: p.cacheRead, output: p.output,
      reasoning: p.reasoning ?? 0, webSearch: p.webSearch, webFetch: p.webFetch, requests: 1, outputFinal: p.final ? 1 : 0,
    }
    for (const f of BUCKET_COUNTERS) {
      const n = Math.min(mine[f], from[f])
      from[f] -= n
      to[f] += n
    }
    for (const b of [from, to]) {
      if (BUCKET_COUNTERS.some((f) => b[f] > 0)) this.buckets.set(bucketKey(b), b)
      else this.buckets.delete(bucketKey(b))
    }
    p.tier = tier
  }

  /** 2.1.2 C1 (audit A1-4): whether a Claude message id was counted (`claudeSeen`). */
  private claudeCounted(h: number): boolean {
    if (this.claudeSeenSize === 0) return false
    for (const set of this.claudeSeen.values()) if (set.has(h)) return true
    return false
  }

  /**
   * 2.1.2 C1 (audit A1-4): a Claude message id counted now, under the UTC day of its reply. Past CLAUDE_SEEN_CAP (with a
   * tenth of slack, so the trim is rare) the oldest days go until the cap holds — within the oldest day its first ids.
   */
  private noteClaudeCounted(h: number, hour: number): void {
    // The UTC day of the hour — the last one asked kept, as a scan meets the replies of one hour in a row.
    if (hour !== this.seenHour) {
      this.seenHour = hour
      this.seenDay = new Date(hour * 3_600_000).toISOString().slice(0, 10)
      this.seenSet = undefined
    }
    let set = this.seenSet ?? this.claudeSeen.get(this.seenDay)
    if (!set) { set = new Set(); this.claudeSeen.set(this.seenDay, set) }
    this.seenSet = set
    if (set.has(h)) return
    set.add(h)
    this.claudeSeenSize++
    if (this.claudeSeenSize > CLAUDE_SEEN_CAP * 1.1) this.capClaudeSeen()
  }

  private capClaudeSeen(): void {
    for (const day of [...this.claudeSeen.keys()].sort()) {
      if (this.claudeSeenSize <= CLAUDE_SEEN_CAP) return
      const set = this.claudeSeen.get(day)!
      if (this.claudeSeenSize - set.size >= CLAUDE_SEEN_CAP) {
        if (set === this.seenSet) this.seenSet = undefined
        this.claudeSeen.delete(day)
        this.claudeSeenSize -= set.size
        continue
      }
      for (const h of set) {
        if (this.claudeSeenSize <= CLAUDE_SEEN_CAP) return
        set.delete(h)
        this.claudeSeenSize--
      }
    }
  }

  /** 2.1.2 C1 (audit A1-4), at the roll-up: the days older than CLAUDE_SEEN_DAYS go, then the cap. */
  pruneClaudeSeen(now: number): void {
    const oldest = new Date(now - CLAUDE_SEEN_DAYS * MS_DAY).toISOString().slice(0, 10)
    for (const [day, set] of [...this.claudeSeen]) {
      if (day >= oldest) continue
      if (set === this.seenSet) this.seenSet = undefined
      this.claudeSeen.delete(day)
      this.claudeSeenSize -= set.size
    }
    this.capClaudeSeen()
  }

  /** 2.1.2 C1 (audit A1-4): how many counted Claude message ids are kept — for the tests and the measurement. */
  claudeSeenCount(): number {
    return this.claudeSeenSize
  }

  /**
   * Keeps a map of open messages small; Map preserves insertion order, so the oldest goes first. 2.1.2 C4 (audit F-3):
   * a message of the last `PENDING_OPEN_DAYS` days of the clock whose last line has not come yet (`final` false) goes
   * after the finished ones — a scan reads the files in the walk's order, not the replies' time, and a reply still being
   * written (or written while VS Code was closed) whose file came before 4000 replies of other files was let go, its next
   * lines then passed over as a copy (`claudeSeen`; before 2.1.2 counted as a new reply). An older unfinished one is an
   * answer interrupted for good. 2.1.2 C5 (audit T-2, T-3): the unfinished ones of the last days are kept apart
   * (`PendingTable`), so every finished one goes before any of them, in O(1).
   */
  private trimPending(map: PendingTable = this.pending, limit = PENDING_CAP): void {
    map.trim(limit)
  }

  // ---------------------------------------------------------------- Agents

  /**
   * A message's first line in an agent or a main transcript: its figures onto that file's
   * record, which the first counted line makes. `p` remembers which record holds the
   * message — as `session` does for the session table — so its later lines add their growth
   * there and nowhere else.
   */
  private creditMessage(
    p: PendingMessage, v: TokenFigures, final: boolean, tools: ToolCalls, at: number, model: unknown,
    notes: LineNotes, ctx: IngestContext,
  ): void {
    const rec = ctx.isSub ? this.agentFor(ctx.file, at) : this.mainFor(ctx.file, at)
    if (!rec) return
    noteNewest(rec, at, v.input + v.cacheWrite + v.cacheRead, notes.effort)
    noteVersion(rec, at, notes.version)
    noteCacheMiss(rec, notes.miss)
    creditTokens(rec, v)
    rec.requests += 1
    if (final) rec.outputFinal += 1
    rec.toolCalls += tools.added
    touchRecord(rec, at, model)
    clearRejected(rec, at)
    noteLastTool(rec, tools.last, at)
    if (ctx.isSub) p.agent = ownerKey(ctx.file)
    else {
      p.main = ownerKey(ctx.file)
      noteLastRequest(rec as MainRec, p.firstAt, v, model, notes.stop)
    }
  }

  /**
   * A later line of a known message: its growth onto the record that holds the message. An
   * open message from before the agent tables (a version 6 snapshot) names no record; its next
   * line links it to this file and credits the growth from there on — the part before is the
   * replay's to rebuild, and crediting it here as well would count it twice. `totals` are the
   * message's figures with this line, each the running maximum over its lines: its input, cache
   * write and cache read are the context an agent's record keeps (1.6 L2), and all of them with its
   * output the size a main session's `lastRequest` keeps (1.8 §0a.2).
   */
  private creditGrowth(
    p: PendingMessage, v: TokenFigures, totals: TokenFigures, newlyFinal: boolean, tools: ToolCalls, at: number | null,
    model: unknown, notes: LineNotes, ctx: IngestContext,
  ): void {
    const key = ownerKey(ctx.file)
    const owner = ctx.isSub ? p.agent : p.main
    const other = ctx.isSub ? p.main : p.agent
    // Held by another transcript, or by the other kind of record: counted there, not here.
    if (owner !== undefined && owner !== key) return
    if (owner === undefined && other !== undefined) return
    let rec: AgentRec | MainRec | null | undefined = ctx.isSub ? this.agentMap.get(ctx.file) : this.mainMap.get(ctx.file)
    if (!rec) {
      if (at === null) return
      rec = ctx.isSub ? this.agentFor(ctx.file, at) : this.mainFor(ctx.file, at)
      if (!rec) return
    }
    if (owner === undefined) {
      if (ctx.isSub) p.agent = key
      else p.main = key
    }
    if (at !== null) {
      noteNewest(rec, at, totals.input + totals.cacheWrite + totals.cacheRead, notes.effort)
      noteVersion(rec, at, notes.version)
    }
    creditTokens(rec, v)
    if (newlyFinal) rec.outputFinal += 1
    rec.toolCalls += tools.added
    if (at !== null) {
      touchRecord(rec, at, model)
      clearRejected(rec, at)
      noteLastTool(rec, tools.last, at)
    }
    if (!ctx.isSub) noteLastRequest(rec as MainRec, p.firstAt, totals, model, notes.stop)
  }

  /**
   * A request the API rejected, in an agent's transcript (1.6 N3, §0a.2): the agent's last
   * rejection, with the error line's time — the latest one, and only while no counted reply of
   * the transcript is later (a counted reply clears it, `clearRejected`). A transcript of nothing
   * but rejections gets its record from its first one (1.6 D4): with no request, no token and no
   * reply counted, its first and last time that line's — the agent was started, and the tree
   * counts it among its run's agents without a counted reply. True when the record changed.
   */
  private noteRejected(file: string, at: number, r: Omit<RejectedRequest, 'at'>, version: string | null): boolean {
    const rec = this.agentFor(file, at)
    if (!rec || at < rec.lastTs) return false
    const prev = rec.rejected
    if (prev !== null) {
      if (prev.at > at) return false
      if (prev.at === at && prev.status === r.status && prev.error === r.error && prev.limit === r.limit) return false
    }
    rec.rejected = { at, status: r.status, error: r.error, limit: r.limit }
    // 1.6 O3 (§0a.8): the error line is the transcript's newest, and Claude Code wrote it too.
    if (version !== null) rec.ccVersion = version
    return true
  }

  /**
   * The record of an agent transcript, made by its first counted line — or by its first rejected
   * request, when that comes first (1.6 D4): its identity from the
   * file name, its session and workflow run from where it sits (`claudePlacement`). Null for a
   * file below `subagents` that is no agent transcript. What the parent recorded before the
   * transcript came in joins it here; the workflow journal's view stays with the run (`runMap`)
   * and is joined by the tree at view time.
   */
  private agentFor(file: string, at: number): AgentRec | null {
    const have = this.agentMap.get(file)
    if (have) return have
    const name = AGENT_FILE_RE.exec(path.basename(file))
    if (!name) return null
    const place = claudePlacement(file, true)
    if (place.sessionFile === null || place.parent === null) return null
    // A replay carries over what the lines cannot rebuild: the sidecar, the spawner, a result.
    const kept = this.replayKept.get(file)
    if (kept) this.replayKept.delete(file)
    const rec: AgentRec = {
      source: 'claude',
      agentId: name[1],
      sessionId: clipId(place.parent),
      sessionFile: place.sessionFile,
      workflowId: cleanAgentId(place.workflowId),
      meta: kept?.meta ?? null,
      metaTries: kept?.metaTries ?? 0,
      spawnerFile: kept?.spawnerFile ?? null,
      firstTs: at,
      lastTs: at,
      models: [],
      input: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0,
      output: 0, reasoning: 0, requests: 0, outputFinal: 0, toolCalls: 0,
      outcome: kept?.outcome ?? null,
      outcomeTs: kept?.outcomeTs ?? null,
      outcomeStatus: kept?.outcomeStatus ?? null,
      // The transcript's own lines say it again: a replay reads its rejections anew, its tool calls,
      // its efforts and its newest request's context.
      rejected: null,
      lastTool: null,
      lastToolTs: null,
      effort: null,
      efforts: [],
      lastContext: null,
      // 1.6 O3: counted from the transcript's own lines, as a replay reads them again; the permission
      // mode its prompt line named before this first counted reply, when there was one.
      toolErrors: 0,
      cacheMisses: {},
      cacheMissedTokens: 0,
      ccVersion: null,
      permissionMode: this.takePendingMode(file),
      compactions: 0,
      lastCompaction: null,
    }
    this.agentMap.set(file, rec)
    this.agentFileById.set(rec.agentId, file)
    this.linkAgent(file, rec)
    return rec
  }

  /** Joins a new agent record to what was recorded about it before its transcript was read. */
  private linkAgent(file: string, rec: AgentRec): void {
    // The parent's result named this agent: its launch is the spawner.
    const toolUseId = this.launchByAgent.get(rec.agentId)
    const launch = toolUseId !== undefined ? this.launchMap.get(toolUseId) : undefined
    if (launch) {
      if (rec.spawnerFile === null) rec.spawnerFile = launch.file
      adoptOutcome(rec, launch)
    }
    // A record a replay rebuilds keeps its sidecar, and with it the link that names.
    this.linkMeta(file, rec)
  }

  /** The link a sidecar's tool_use id makes: the launch it names is the agent's spawner. */
  private linkMeta(file: string, rec: AgentRec): void {
    const toolUseId = rec.meta?.toolUseId
    if (!toolUseId) return
    this.agentFileByToolUse.set(toolUseId, file)
    const launch = this.launchMap.get(toolUseId)
    if (!launch) return
    rec.spawnerFile = launch.file
    if (launch.agentId === null) {
      launch.agentId = rec.agentId
      this.launchByAgent.set(rec.agentId, toolUseId)
    }
    adoptOutcome(rec, launch)
  }

  /** The record of a main transcript, made by its first counted line. */
  private mainFor(file: string, at: number): MainRec {
    let rec = this.mainMap.get(file)
    if (!rec) {
      rec = {
        source: 'claude',
        sessionId: clipId(path.basename(file, '.jsonl')),
        firstTs: at,
        lastTs: at,
        models: [],
        input: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0,
        output: 0, reasoning: 0, requests: 0, outputFinal: 0, toolCalls: 0,
        // 1.6 O3: the permission mode the session's prompt line named before its first counted reply.
        ccVersion: null,
        permissionMode: this.takePendingMode(file),
        compactions: 0,
        lastCompaction: null,
        // 1.8 §0a.2: set by the first line that touches the cache — this one or a later one.
        lastRequest: null,
        // 1.9 §0a.1: set by the first user line after this one; a prompt before it found no record.
        lastUserAt: null,
      }
      this.mainMap.set(file, rec)
    }
    return rec
  }

  /**
   * The agent launches on one assistant line: `tool_use` blocks named `Agent` (or `Task`, as
   * older builds call it). A streamed message repeats its block on later lines, so a launch is
   * made once, by the first. Three fields of the input are read and no more — its description
   * and prompt are content. A block named `Workflow` launches a workflow run (1.6 N4, §0a.3): of
   * it only the `id` is read — its input, which holds the workflow's script, is never touched.
   */
  private noteLaunches(content: unknown, at: number, ctx: IngestContext): boolean {
    if (!Array.isArray(content)) return false
    let changed = false
    for (const c of content) {
      if (!c || typeof c !== 'object') continue
      const block = c as { type?: unknown; name?: unknown; id?: unknown; input?: unknown }
      if (block.type !== 'tool_use') continue
      if (block.name === 'Workflow') {
        if (this.noteRunLaunch(cleanAgentId(block.id), at, ctx)) changed = true
        continue
      }
      if (block.name !== 'Agent' && block.name !== 'Task') continue
      const toolUseId = cleanAgentId(block.id)
      if (toolUseId === null || this.launchMap.has(toolUseId)) continue
      const input = block.input && typeof block.input === 'object'
        ? block.input as { subagent_type?: unknown; model?: unknown; run_in_background?: unknown }
        : undefined
      const launch: AgentLaunch = {
        toolUseId,
        file: ctx.file,
        ts: at,
        agentId: null,
        typeHint: cleanAgentName(input?.subagent_type),
        modelHint: cleanAgentName(input?.model),
        background: input?.run_in_background === true,
        outcome: null,
        outcomeTs: null,
        outcomeStatus: null,
        totals: null,
      }
      this.launchMap.set(toolUseId, launch)
      // An agent whose sidecar was read first already names this launch.
      const file = this.agentFileByToolUse.get(toolUseId)
      const rec = file !== undefined ? this.agentMap.get(file) : undefined
      if (file !== undefined && rec) this.linkMeta(file, rec)
      changed = true
    }
    return changed
  }

  /**
   * A `Workflow` tool call: a run launch, made once by the first line that carries the block —
   * its id, the transcript and the line's time, nothing else. Which run it launched the tool
   * result says (`runResult`).
   */
  private noteRunLaunch(toolUseId: string | null, at: number, ctx: IngestContext): boolean {
    if (toolUseId === null || this.runLaunchMap.has(toolUseId)) return false
    this.runLaunchMap.set(toolUseId, {
      toolUseId, file: ctx.file, ts: at, runId: null, outcome: null, outcomeStatus: null, outcomeTs: null,
    })
    return true
  }

  /**
   * A tool result that names an agent: the parent's record of what became of its launch. Five
   * fields of the result are read — `agentId`, `status` and the three totals — because it also
   * carries the agent's prompt and its answer. The tool_use id comes from the message's own
   * `tool_result` block.
   */
  private agentResult(d: any, ctx: IngestContext): boolean {
    const r = d.toolUseResult
    if (!r || typeof r !== 'object' || Array.isArray(r)) return false
    const agentId = cleanAgentId(r.agentId)
    // A result that names no agent may answer a `Workflow` call (1.6 N4).
    if (agentId === null) return this.runResult(d, r, ctx)
    const toolUseId = toolResultId(d.message)
    if (toolUseId === null) return false
    const at = lineTime(d)
    const status: unknown = r.status
    let changed = false
    let launch = this.launchMap.get(toolUseId)
    if (!launch) {
      // The launch's own line was not read (it lies before what this build has seen): the
      // result stands in for it, with its own time as the latest the launch can have been.
      if (at === null) return false
      launch = {
        toolUseId, file: ctx.file, ts: at, agentId: null, typeHint: null, modelHint: null,
        background: status === 'async_launched', outcome: null, outcomeTs: null, outcomeStatus: null, totals: null,
      }
      this.launchMap.set(toolUseId, launch)
      changed = true
    }
    if (launch.agentId !== agentId) {
      if (launch.agentId !== null && this.launchByAgent.get(launch.agentId) === toolUseId) {
        this.launchByAgent.delete(launch.agentId)
      }
      launch.agentId = agentId
      changed = true
    }
    this.launchByAgent.set(agentId, toolUseId)
    const news = launchOutcome(status)
    if (news) changed = this.applyOutcome(launch, news, at, news.outcome === 'completed' ? reportedTotals(r) : null) || changed
    return this.propagateOutcome(launch) || changed
  }

  /**
   * The tool result that answers a `Workflow` call (1.6 N4, §0a.3): the run it launched and how it
   * went. Two fields of the result are read — `runId`, through its allow-list, and `status`, by
   * the same map as an agent's — and never its `summary`, `scriptPath`, `transcriptDir` (a path),
   * `workflowName`, `taskId` or `taskType`. The tool_use id comes from the message's own
   * `tool_result` block; a result whose call was not read stands in for it, as for an agent.
   */
  private runResult(d: any, r: any, ctx: IngestContext): boolean {
    const runId = cleanRunId(r.runId)
    if (runId === null) return false
    const toolUseId = toolResultId(d.message)
    if (toolUseId === null) return false
    const at = lineTime(d)
    let changed = false
    let launch = this.runLaunchMap.get(toolUseId)
    if (!launch) {
      if (at === null) return false
      launch = { toolUseId, file: ctx.file, ts: at, runId: null, outcome: null, outcomeStatus: null, outcomeTs: null }
      this.runLaunchMap.set(toolUseId, launch)
      changed = true
    }
    if (launch.runId !== runId) {
      launch.runId = runId
      changed = true
    }
    const news = launchOutcome(r.status)
    return (news !== undefined && applyEnd(launch, news, at)) || changed
  }

  /**
   * A queued task notification: how a background agent's end reaches the parent. Two tags are
   * read — `<tool-use-id>` and `<status>` — and never the summary or the output path. A
   * notification for a tool call that is no known launch (a background shell task reports
   * the same way) changes nothing.
   */
  private agentNotification(d: any): boolean {
    if (d.operation !== 'enqueue' || typeof d.content !== 'string') return false
    const text: string = d.content
    if (text.indexOf('task-notification') < 0) return false
    const id = NOTE_TOOL_USE_ID_RE.exec(text)
    const launch = id ? this.launchMap.get(id[1]) : undefined
    // A workflow run's end arrives the same way, for its `Workflow` call (1.6 N4).
    const runLaunch = id && !launch ? this.runLaunchMap.get(id[1]) : undefined
    if (!launch && !runLaunch) return false
    const status = NOTE_STATUS_RE.exec(text)
    const news = status ? launchOutcome(status[1]) : undefined
    if (!news) return false
    if (runLaunch) return applyEnd(runLaunch, news, lineTime(d))
    if (!launch) return false
    const changed = this.applyOutcome(launch, news, lineTime(d), null)
    return this.propagateOutcome(launch) || changed
  }

  /**
   * An outcome onto an agent's launch, by the rules of `applyEnd`, and the parent's report of a
   * finished sync agent with it.
   */
  private applyOutcome(launch: AgentLaunch, news: LaunchNews, at: number | null, totals: AgentLaunch['totals']): boolean {
    let changed = applyEnd(launch, news, at)
    if (news.outcome === 'launched') return changed
    const t = launch.totals
    if (totals && (!t || t.tokens !== totals.tokens || t.durationMs !== totals.durationMs || t.toolUses !== totals.toolUses)) {
      launch.totals = totals
      changed = true
    }
    return changed
  }

  /** A launch's result onto the agent it named, and the spawner an agent without one lacks. */
  private propagateOutcome(launch: AgentLaunch): boolean {
    if (launch.agentId === null) return false
    const file = this.agentFileById.get(launch.agentId)
    const rec = file !== undefined ? this.agentMap.get(file) : undefined
    if (!rec) return false
    let changed = false
    if (isEnd(launch.outcome)
      && (rec.outcome !== launch.outcome || rec.outcomeTs !== launch.outcomeTs || rec.outcomeStatus !== launch.outcomeStatus)) {
      rec.outcome = launch.outcome
      rec.outcomeTs = launch.outcomeTs
      rec.outcomeStatus = launch.outcomeStatus
      changed = true
    }
    if (rec.spawnerFile === null) {
      rec.spawnerFile = launch.file
      changed = true
    }
    return changed
  }

  /**
   * One line of a workflow's `journal.jsonl` (1.6 §0a.1, D2, D7). Three fields are read — `type`,
   * `key` and `agentId`, through the anchored head (`JOURNAL_HEAD_RE`) — and never the agent's
   * `result`, the step's `label` or its `phase`. A `started` line makes the agent a member of its
   * run: a step's first start is attempt 1, and a start of a step already seen supersedes the
   * attempt before — a previous attempt without an outcome of its own was replaced (`stopped`).
   * `result` records the agent as completed, `failed` as failed; the later line wins. `launched`
   * carries only its type and changes nothing. Journal lines carry no time: the run keeps the
   * journal's mtime instead (`noteJournalRead`). The key is compared within this journal and kept
   * nowhere but `journalSteps`.
   */
  addWorkflowJournalLine(raw: string, ctx: IngestContext): boolean {
    const place = claudePlacement(ctx.file, true)
    const workflowId = cleanAgentId(place.workflowId)
    const sessionId = place.parent === null ? '' : clipId(place.parent)
    if (workflowId === null || sessionId === '') return false
    // The journal's step map is in memory from its first line on, whatever the line says — so a
    // journal whose lines carry no key is not read again for its keys on every tail.
    let steps = this.journalSteps.get(ctx.file)
    if (!steps) {
      steps = new Map()
      this.journalSteps.set(ctx.file, steps)
    }
    const head = journalHead(raw)
    if (head === 'skip') {
      this.journalSkipped++
      return false
    }
    if (head === null || head.type === 'launched' || head.agentId === null) return false
    const runKey = `${sessionId}|${workflowId}`
    let run = this.runMap.get(runKey)
    if (!run) {
      run = {
        source: 'claude', sessionId, workflowId, journalFile: ctx.file, agents: [], agentsDropped: 0, steps: 0, lastTs: 0,
        record: null, recordStat: null,
      }
      this.runMap.set(runKey, run)
      this.changes.agents = true
    }
    run.journalFile = ctx.file
    const index = this.runIndex(runKey, run)
    if (head.type === 'started') {
      const started = this.journalStarted(run, index, steps, head.key, head.agentId)
      if (started) this.changes.agents = true
      return started
    }
    let agent = index.get(head.agentId)
    if (!agent) {
      // Never observed: an end for an agent the journal did not start. Taken as its start — unless
      // the run is full, where it may be one of the agents counted and not listed.
      if (run.agents.length >= MAX_RUN_AGENTS) return false
      if (this.journalStarted(run, index, steps, head.key, head.agentId)) this.changes.agents = true
      agent = index.get(head.agentId)
      if (!agent) return false
    }
    const outcome = head.type === 'result' ? 'completed' : 'failed'
    if (agent.outcome === outcome) return false
    agent.outcome = outcome
    this.changes.agents = true
    return true
  }

  /**
   * A `started` line: the agent joins its run as the next attempt of its step. The attempt before
   * it — the step's latest — is superseded by it, and one that recorded nothing was replaced
   * (D7). A line without a key is step 0, which has no attempts to compare. An agent the run
   * already lists is a line read again and changes nothing; beyond MAX_RUN_AGENTS a start is
   * counted, not listed — it still supersedes the attempt before it.
   */
  private journalStarted(
    run: RunRec, index: Map<string, JournalAgent>, steps: Map<string, { step: number; lastAgent: string }>,
    key: string | null, agentId: string,
  ): boolean {
    if (index.has(agentId)) return false
    let step = 0
    let attempt = 1
    if (key !== null) {
      const seen = steps.get(key)
      if (seen) {
        step = seen.step
        const prev = index.get(seen.lastAgent)
        if (prev) {
          attempt = prev.attempt + 1
          if (prev.outcome === null) prev.outcome = 'stopped'
          prev.supersededBy = agentId
        }
        seen.lastAgent = agentId
      } else {
        // The run's own count, not the map's size: a map that was not rebuilt (a caller that
        // skipped `rebuildJournal`) must not hand out an ordinal the run already uses.
        step = ++run.steps
        steps.set(key, { step, lastAgent: agentId })
      }
    }
    if (run.agents.length >= MAX_RUN_AGENTS) {
      run.agentsDropped++
      return true
    }
    const agent: JournalAgent = { agentId, step, attempt, outcome: null, supersededBy: null }
    run.agents.push(agent)
    index.set(agentId, agent)
    return true
  }

  /** A run's journal agents by id, made on first use. */
  private runIndex(runKey: string, run: RunRec): Map<string, JournalAgent> {
    let index = this.runAgentIndex.get(runKey)
    if (!index) {
      index = new Map(run.agents.map((a) => [a.agentId, a]))
      this.runAgentIndex.set(runKey, index)
    }
    return index
  }

  /** The run a journal file belongs to, by where it sits; its key and record, or null. */
  private runOfJournal(file: string): { key: string; run: RunRec | undefined } | null {
    const place = claudePlacement(file, true)
    const workflowId = cleanAgentId(place.workflowId)
    if (workflowId === null || place.parent === null) return null
    const key = `${clipId(place.parent)}|${workflowId}`
    return { key, run: this.runMap.get(key) }
  }

  /**
   * After a read of a journal: its modification time is the run's last activity, as the
   * journal's lines carry no time of their own. `readNewLines` sets the cursor's mtime only after
   * the lines, so the reader hands it over here (scan.ts, the replay and the rebuild pass alike).
   */
  noteJournalRead(file: string, mtime: number | undefined): void {
    if (typeof mtime !== 'number' || !Number.isFinite(mtime) || mtime <= 0) return
    const run = this.runOfJournal(file)?.run
    if (run && run.lastTs !== mtime) {
      run.lastTs = mtime
      this.changes.agents = true
    }
  }

  /** Whether a journal's step map is in memory — made by its first line, a rebuild or a reset. */
  journalInMemory(file: string): boolean {
    return this.journalSteps.has(file)
  }

  /**
   * 1.6 L4 (§0a.12): what Claude Code's run record gave a run the tables keep — its seven fields,
   * checked again here, so a caller cannot put into the table what the reader would not have, and the
   * file's size and modification time, by which the next pass decides whether to read it again —, or
   * `null` for no record file. A run the tables do not keep (no journal line made it, or the roll-up
   * dropped it) takes nothing. True when the run changed; the tree is told only when the fields did.
   */
  setRunRecord(sessionId: string, workflowId: string, read: { fields: unknown; stat: unknown } | null): boolean {
    const run = this.runMap.get(`${clipId(sessionId)}|${workflowId}`)
    if (!run) return false
    const record = read === null ? null : cleanRunRecord(read.fields)
    const stat = read === null ? null : cleanRunRecordStat(read.stat)
    const fieldsChanged = JSON.stringify(run.record) !== JSON.stringify(record)
    if (!fieldsChanged && sameStat(run.recordStat, stat)) return false
    run.record = record
    run.recordStat = stat
    if (fieldsChanged) this.changes.agents = true
    return true
  }

  /**
   * 2.1.3 F5 (review R10-2): before a Claude transcript is read from its first byte again (a new inode — a backup restored
   * over it, a sync tool's atomic replace —, or a file shorter than its read position), the figures its raw lines add to
   * without an id to tell a line seen from a new one start from nothing: an agent's tool errors (a record that does not
   * count them stays so) and the compactions of its agent or main record, with the last one. The read counts them anew;
   * everything else is kept by its ids. A replay drops and rebuilds the records itself.
   */
  resetRawGateCounts(file: string): void {
    const a = this.agentMap.get(file)
    if (a !== undefined) {
      if (a.toolErrors !== null) a.toolErrors = 0
      a.compactions = 0
      a.lastCompaction = null
      this.changes.agents = true
    }
    const m = this.mainMap.get(file)
    if (m !== undefined) {
      m.compactions = 0
      m.lastCompaction = null
      this.changes.agents = true
    }
  }

  /**
   * Before a journal is read from its first byte again — the rebuild pass after a restart, a
   * cursor reset on rotation or truncation, the replay: the run's journal agents and the
   * journal's step map are dropped, so the read derives them anew instead of adding to them.
   * The run itself, and the time of its last read, stay.
   */
  resetJournal(file: string): void {
    const at = this.runOfJournal(file)
    if (at?.run) {
      at.run.agents = []
      at.run.agentsDropped = 0
      at.run.steps = 0
      this.runAgentIndex.delete(at.key)
      this.changes.agents = true
    }
    this.journalSteps.set(file, new Map())
  }

  /** Whether the agent file has a record whose sidecar is still unread (fewer than 3 tries). */
  needsAgentMeta(file: string): boolean {
    const rec = this.agentMap.get(file)
    return rec !== undefined && rec.meta === null && rec.metaTries < 3
  }

  /**
   * The sidecar's five fields, or null for "tried, nothing usable". Every call is a try; a
   * sidecar that names a tool_use id links the agent to its launch. The fields are sanitised
   * again here, so a caller cannot put anything into the table the reader would not have.
   */
  setAgentMeta(file: string, meta: AgentMeta | null): void {
    const rec = this.agentMap.get(file)
    if (!rec) return
    rec.metaTries += 1
    const clean = cleanMeta(meta)
    if (!clean) return
    rec.meta = clean
    this.linkMeta(file, rec)
    this.changes.agents = true
  }

  /**
   * 1.6 O3 (§0a.11): whether a replay reads the agent's sidecar again — its identity was read, but
   * names no `parentAgentId`: by a build before the fifth field, or from a sidecar that has none.
   */
  needsAgentMetaRefresh(file: string): boolean {
    const rec = this.agentMap.get(file)
    return rec !== undefined && rec.meta !== null && rec.meta.parentAgentId === null
  }

  /**
   * A sidecar read again by a replay (§0a.11): its five fields, sanitised as at the first read,
   * replace the identity the record kept — a sidecar gone, or with nothing usable, keeps it. No try
   * is counted. True when the identity changed.
   */
  refreshAgentMeta(file: string, meta: AgentMeta | null): boolean {
    const rec = this.agentMap.get(file)
    const clean = cleanMeta(meta)
    if (!rec || !clean || sameMeta(rec.meta, clean)) return false
    const was = rec.meta?.toolUseId
    if (was && was !== clean.toolUseId && this.agentFileByToolUse.get(was) === file) this.agentFileByToolUse.delete(was)
    rec.meta = clean
    this.linkMeta(file, rec)
    this.changes.agents = true
    return true
  }

  /** Subagent transcripts, in the order they were first counted. */
  agents(): AgentRec[] { return [...this.agentMap.values()] }
  /** Agent launches the parent transcripts recorded. */
  launches(): AgentLaunch[] { return [...this.launchMap.values()] }
  /** Main Claude sessions, the tree's roots. */
  mains(): MainRec[] { return [...this.mainMap.values()] }
  /** The `Workflow` tool calls the transcripts recorded (1.6 N4): the parent's view of each run. */
  runLaunches(): RunLaunch[] { return [...this.runLaunchMap.values()] }
  /** Workflow runs as their journals record them. */
  runs(): RunRec[] { return [...this.runMap.values()] }

  /**
   * The agent records with the path each is keyed by. The tree needs it: a node's key is the
   * agent's file, and `spawnerFile` names a file, not a record.
   */
  agentEntries(): Array<[file: string, rec: AgentRec]> { return [...this.agentMap] }
  /** The main session records with their path — the key every agent's `sessionFile` names. */
  mainEntries(): Array<[file: string, rec: MainRec]> { return [...this.mainMap] }

  /**
   * 1.7 W3 (§0a.1): the Claude Code version this machine runs, as its transcripts say it — the
   * `ccVersion` of the main session with the latest `lastTs` whose version has the shape
   * (`VERSION_RE`), or null for none. Only main sessions are asked, never an agent's record. The
   * shape is checked again here: a snapshot another build wrote may carry anything, and the answer
   * goes into a request header (the user agent of the quota fetch, and nowhere else).
   */
  latestClaudeVersion(): string | null {
    let best: MainRec | null = null
    for (const rec of this.mainMap.values()) {
      if (versionValue(rec.ccVersion) === null) continue
      if (best === null || rec.lastTs > best.lastTs) best = rec
    }
    return best === null ? null : best.ccVersion
  }

  /**
   * Which revision of the agent tables the one-time replay last built: 0 for a snapshot this
   * build never replayed (every version before 8, and a version 8 written before its replay).
   * The host replays while it differs from AGENT_TABLES_REVISION and sets it once the replay ran.
   */
  get agentsRevision(): number { return this.agentsRevisionValue }
  set agentsRevision(v: number) { this.agentsRevisionValue = count(v) }

  /**
   * 1.6 L5: what the reads since the last call changed, and a fresh start for the next — reset on
   * read. The host asks after every ingest: a change of the agent tables alone rebuilds the Agents
   * section and nothing else, and a bucket change the whole view model at most every few seconds.
   * Set by the writes themselves — a bucket or tool row the counting adds to, a record, launch, run
   * or sidecar of the agent tables —, never by a query.
   */
  takeChanges(): IngestChanges {
    const out = this.changes
    this.changes = { buckets: false, agents: false }
    return out
  }

  /**
   * Starts a replay over `files` (`replayAgents` in scan.ts): what these transcripts and
   * journals gave the agent tables is taken out, so reading them again from the start rebuilds
   * it instead of adding to it. What the lines cannot give back — an agent's sidecar, its
   * spawner, the parent's recorded result — is kept aside and carried into the rebuilt record.
   */
  beginAgentReplay(files: Iterable<string>): void {
    this.replayPending.clear()
    this.replayKept.clear()
    this.changes.agents = true
    const set = new Set(files)
    for (const file of set) {
      // A mode waiting for a record: the replay reads the prompt line that named it again.
      this.pendingMode.delete(file)
      if (isWorkflowJournal(file)) {
        this.resetJournal(file)
        continue
      }
      const rec = this.agentMap.get(file)
      if (rec) {
        this.replayKept.set(file, rec)
        this.dropAgent(file, rec)
      }
      this.mainMap.delete(file)
    }
    for (const [id, launch] of this.launchMap) if (set.has(launch.file)) this.dropLaunch(id, launch)
    // A run launch is its transcript's lines alone — the call, its result, its notification — so
    // reading them again rebuilds it whole.
    for (const [id, launch] of this.runLaunchMap) if (set.has(launch.file)) this.runLaunchMap.delete(id)
  }

  /** Ends a replay: its open messages are forgotten, and a kept record nothing rebuilt is gone. */
  endAgentReplay(): void {
    this.replayPending.clear()
    this.replayKept.clear()
  }

  private dropAgent(file: string, rec: AgentRec): void {
    this.agentMap.delete(file)
    if (this.agentFileById.get(rec.agentId) === file) this.agentFileById.delete(rec.agentId)
    const toolUseId = rec.meta?.toolUseId
    if (toolUseId && this.agentFileByToolUse.get(toolUseId) === file) this.agentFileByToolUse.delete(toolUseId)
  }

  private dropLaunch(id: string, launch: AgentLaunch): void {
    this.launchMap.delete(id)
    if (launch.agentId !== null && this.launchByAgent.get(launch.agentId) === id) this.launchByAgent.delete(launch.agentId)
  }

  /**
   * Drops what the agent tables hold beyond their retention: an agent or a main session whose
   * last line, a launch whose last news, and a run whose journal last changed before `horizon` —
   * the run with its step map.
   *
   * 2.1.1 audit A1b-2: a workflow agent stays as long as its run does — the run is kept by its journal's last change,
   * and an early agent of a long run dropped before it read in the tree as one "without a counted reply", its tokens
   * gone from the run's usage.
   */
  private pruneAgents(horizon: number): void {
    for (const [file, rec] of this.agentMap) {
      if (Math.max(rec.lastTs, rec.outcomeTs ?? 0, rec.rejected?.at ?? 0) >= horizon) continue
      const run = rec.workflowId === null ? undefined : this.runMap.get(`${rec.sessionId}|${rec.workflowId}`)
      if (run !== undefined && run.lastTs >= horizon) continue
      this.dropAgent(file, rec)
    }
    for (const [id, launch] of this.launchMap) {
      if (Math.max(launch.ts, launch.outcomeTs ?? 0) < horizon) this.dropLaunch(id, launch)
    }
    for (const [id, launch] of this.runLaunchMap) {
      if (Math.max(launch.ts, launch.outcomeTs ?? 0) < horizon) this.runLaunchMap.delete(id)
    }
    for (const [file, rec] of this.mainMap) if (rec.lastTs < horizon) this.mainMap.delete(file)
    for (const [key, run] of this.runMap) {
      if (run.lastTs >= horizon) continue
      this.runMap.delete(key)
      this.runAgentIndex.delete(key)
      if (run.journalFile !== null) this.journalSteps.delete(run.journalFile)
    }
  }

  /** The lookups between the agent tables, from the tables themselves (after a restore). */
  private reindexAgents(): void {
    this.agentFileById.clear()
    this.agentFileByToolUse.clear()
    this.launchByAgent.clear()
    for (const [file, rec] of this.agentMap) {
      this.agentFileById.set(rec.agentId, file)
      if (rec.meta?.toolUseId) this.agentFileByToolUse.set(rec.meta.toolUseId, file)
    }
    for (const [id, launch] of this.launchMap) if (launch.agentId !== null) this.launchByAgent.set(launch.agentId, id)
    this.runAgentIndex.clear()
  }

  // ----------------------------------------------------------------- Codex

  /**
   * Processes one line of a Codex rollout, advancing `cur` as it goes: startTs/forked
   * drive replay-prefix detection, lastTotal drives delta computation.
   *
   * Replay prefix of a forked file: the parent's history is copied in, complete with its
   * token_count events. Preferred signal is the first `task_started` event — everything
   * before it is replay and only sets the baseline. Rollouts written by versions that do
   * not persist that marker fall back to the timestamp heuristic: replayed events sit
   * within 2 s of the file's first record. Without look-ahead the two cannot be told
   * apart on a single line, so a token_count that is neither at the fork point nor
   * preceded by a marker is treated as real; the known cost is that a marker-less fork
   * whose first real turn lands inside those 2 s loses that one turn to the baseline.
   */
  addCodexLine(raw: string, cur: Cursor, ctx: IngestContext): boolean {
    let d: any
    try { d = JSON.parse(raw) } catch { return false }
    const parsed = Date.parse(d?.timestamp ?? '')
    const ts = Number.isFinite(parsed) ? parsed : NaN
    if (cur.startTs === undefined && Number.isFinite(ts)) cur.startTs = ts

    const type = d?.type
    const p = d?.payload

    if (type === 'session_meta') {
      if (!p || typeof p !== 'object') return false
      const meta = codexSessionMeta(p, ctx.file, ctx)
      // A forked thread carries the parent thread's complete history with it.
      if (meta.forked) cur.forked = true
      const own = meta.attributed
      if (own !== null && !ctx.agentsOnly) {
        const at = Number.isFinite(ts) ? ts : Date.now()
        // 1.14 §0a.3: the key goes onto the cursor — the meta line is read once, and a tail that resumes after a
        // restart still files the later lines under it. A fork takes its own session_meta's `cwd`.
        cur.project = own.key
        this.noteProject(own.key, at, own.name)
        const s = this.sessionFor(ctx.file, ctx, () => this.newSession(
          'codex', own.sessionId, own.key, !!cur.forked, meta.forkedFrom, at,
        ))
        s.project = own.key
        cur.sessionId = s.sessionId
      }
      return false
    }
    if (type === 'turn_context') {
      if (p && typeof p.model === 'string') cur.model = p.model
      return false
    }
    if (type === 'response_item') {
      // How the current builds record a tool call. `name` is a tool identifier
      // ("exec", "send_message", an MCP tool); `arguments` is content and is not read.
      if (p && typeof p === 'object' && (p.type === 'function_call' || p.type === 'custom_tool_call')) {
        this.noteCodexTool(cur, ts, str(p.name), str(p.call_id) ?? str(p.id))
      }
      // A line that only names a tool is not a counted line: nothing about tokens changed.
      return false
    }
    if (type !== 'event_msg' || !p || typeof p !== 'object') return false

    if (p.type === 'task_started') {
      // The first turn of this file begins here; whatever came before was copied history.
      cur.replayDone = true
      return false
    }
    // The begin events of older builds. `item_completed` is deliberately not read: it
    // repeats the call the response item above already carried, and would double it.
    if (p.type === 'exec_command_begin') {
      // The command line is the user's content and is never read; every shell call is
      // "exec", which is also the name the current builds put on the response item.
      this.noteCodexTool(cur, ts, 'exec', str(p.call_id))
      return false
    }
    if (p.type === 'mcp_tool_call_begin') {
      const inv = p.invocation
      const server = inv && typeof inv === 'object' ? str(inv.server) : null
      const tool = inv && typeof inv === 'object' ? str(inv.tool) : null
      this.noteCodexTool(cur, ts, server && tool ? `${server}.${tool}` : tool ?? server, str(p.call_id))
      return false
    }
    if (p.type !== 'token_count') return false

    // The rate-limit block is a reading in its own right, worth keeping even when the
    // token figures of the line are a duplicate or replay.
    const rl = parseCodexRateLimits(p.rate_limits ?? p.rateLimits, Number.isFinite(ts) ? ts : Date.now())
    if (rl && (!cur.lastRateLimits || rl.t >= cur.lastRateLimits.t)) cur.lastRateLimits = rl

    const info = p.info
    if (!info || typeof info !== 'object') return false
    const total = info.total_token_usage
    const last = info.last_token_usage
    if (!total || typeof total !== 'object') return false

    const totalTokens = num(total.total_tokens)

    if (!cur.replayDone) {
      // Replay prefix without a marker: leading events whose timestamp sits at the fork point.
      const atStart =
        cur.startTs !== undefined && Number.isFinite(ts) && Math.abs(ts - cur.startTs) <= 2000
      if (cur.forked && atStart) {
        cur.lastTotal = totalTokens // remember as baseline, do not count
        return false
      }
      cur.replayDone = true
    }
    if (cur.lastTotal === undefined) {
      // First real event: the difference total-last is the inherited baseline.
      const lastTotalTokens = last && typeof last === 'object' ? num(last.total_tokens) : 0
      cur.lastTotal = Math.max(0, totalTokens - lastTotalTokens)
    }

    const prevTotal = cur.lastTotal
    if (totalTokens <= prevTotal) return false // duplicate or post-compaction marker
    cur.lastTotal = totalTokens

    // When total rises, the delta is field-wise identical to last_token_usage.
    const src = last && typeof last === 'object' ? last : total
    const at = Number.isFinite(ts) ? ts : Date.now()
    const model = cur.model || 'unknown'
    const isSub = !!cur.forked
    // 1.14 §3 A1 rule 2: the rollout's key from its cursor; a rollout without a session_meta line (or without its
    // `cwd`) is unattributed — '' —, never its day directory (§7a Q15).
    const project = ctx.attribution !== 'none' ? (isProjectKey(cur.project) ? cur.project : UNATTRIBUTED) : undefined
    const b = this.bucketFor('codex', hourIndex(at), localDay(at), model, isSub, 'standard', project)
    const add = {
      input: num(src.input_tokens),
      cacheRead: num(src.cached_input_tokens),
      cacheWrite: num(src.cache_write_input_tokens),
      output: num(src.output_tokens),
      reasoning: num(src.reasoning_output_tokens),
    }
    b.input += add.input
    b.cacheRead += add.cacheRead
    b.cacheWrite += add.cacheWrite
    b.output += add.output
    b.reasoning += add.reasoning
    b.requests += 1
    b.outputFinal += 1 // Codex reports final values, not a streaming snapshot
    cur.lastTs = at
    this.noteIngest(at)
    // 1.8 §0a.3: a turn of the rollout's own — never one of a fork or a subagent's thread.
    if (!isSub) this.noteCodexTurn(ts, cur.model)

    if (project !== undefined) {
      this.noteProject(project, at, null)
      const s = this.sessionFor(ctx.file, ctx, () => this.newSession(
        'codex', path.basename(ctx.file, '.jsonl'), project, isSub, null, at,
      ))
      s.project = project
      if (cur.sessionId === undefined) cur.sessionId = s.sessionId
      this.noteTurn(s, at, model)
      s.input += add.input
      s.cacheRead += add.cacheRead
      s.cacheWrite += add.cacheWrite
      s.output += add.output
      s.reasoning += add.reasoning
      s.requests += 1
      s.outputFinal += 1
      this.noteCacheWrite(s, add.cacheWrite, 0, at)
    }
    return true
  }

  /**
   * Counts one Codex tool call. Two rules keep it honest: the replay prefix of a forked
   * rollout carries the parent's calls and is skipped exactly as its token_count events
   * are, and a call id is counted once, so a build that writes both a begin event and a
   * response item for the same call still reports one call.
   */
  private noteCodexTool(cur: Cursor, ts: number, name: string | null, callId: string | null): void {
    if (!name) return
    if (cur.forked && !cur.replayDone) return
    if (callId && !this.firstSightOfCall(`codex|${callId}`)) return
    const at = Number.isFinite(ts) ? ts : Date.now()
    this.addTool('codex', localDay(at), cur.model || 'unknown', name, 1)
  }

  /**
   * 1.8 §0a.3: a counted turn of a non-forked rollout onto `codexLast` — the event's own time (a
   * line without one is not the newest of anything) and the model `turn_context` named, held to the §0
   * alphabet, at most 64 characters: a turn without a model that fits keeps nothing. The newest turn
   * wins, whichever rollout is read first.
   */
  private noteCodexTurn(at: number, model: unknown): void {
    if (!Number.isFinite(at) || at <= 0) return
    const id = cleanAgentName(model, AGENT_MODEL_MAX_CHARS)
    if (id === null) return
    if (this.codexLastValue !== null && at < this.codexLastValue.at) return
    this.codexLastValue = { at, model: id }
  }

  /** 1.8 A6 (§0a.3): the newest counted Codex turn of a non-forked rollout — its time and model — or null. */
  codexLastTurn(): CodexTurn | null {
    return this.codexLastValue === null ? null : { ...this.codexLastValue }
  }

  /** Newest rate-limit reading per limit id across every rollout — the network-free Codex quota. */
  codexRateLimits(): CodexRateLimitsSnapshot[] {
    const best = new Map<string, CodexRateLimitsSnapshot>()
    for (const cur of this.cursors.values()) {
      const s = cur.lastRateLimits
      if (!s) continue
      const have = best.get(s.limitId)
      if (!have || s.t > have.t) best.set(s.limitId, s)
    }
    return [...best.values()].sort((a, b) => a.limitId.localeCompare(b.limitId))
  }

  // ------------------------------------------------------------ Gemini CLI

  /**
   * 2.0 §3 B1: one line of a Gemini CLI chat recording (`tmp/<id>/chats/…jsonl`). The file is append-only JSONL with four
   * kinds of line, told apart in the CLI's own order (its loader, chatRecordingService.ts): a `$rewindTo` line, a message
   * record (a string `id`), a `$set` line, the header (string `sessionId` and `projectHash`). The two mutation lines are
   * recognised by their key and skipped — not a field of either is read (§0a.3: `$set.messages` re-lists messages each of
   * which reached the file as its own line first; a rewind takes nothing back, §7a Q8: spent is spent). Of the header only
   * `sessionId` is kept, with attribution on (§0a.1); `projectHash`, `directories`, `summary` and the rest never. A `gemini`
   * message is §0a.2's. A line that is not JSON is skipped, as the CLI skips it. True when tokens were counted.
   *
   * None of the Codex reader's derived state is copied (§3 B1 rule 9): a response's figures are its own, not a running
   * total, and the model is on each record.
   */
  addGeminiLine(raw: string, cur: Cursor, ctx: IngestContext): boolean {
    // §0: no agent tables for Gemini CLI — a replay of the agent tables reads nothing of a recording.
    if (ctx.agentsOnly) return false
    let d: unknown
    try { d = JSON.parse(raw) } catch { return false }
    if (!plainObject(d)) return false
    if (typeof d.$rewindTo === 'string') return false
    if (typeof d.id === 'string') return this.geminiMessage(d, cur, ctx)
    if (d.$set !== null && typeof d.$set === 'object') return false
    if (typeof d.sessionId === 'string' && typeof d.projectHash === 'string') {
      // §0a.1: `projectHash` is tested for its type above and never kept. The session id goes onto the cursor, so the
      // file's session record — made by its first counted response — carries it after a restart too.
      if (ctx.attribution !== 'none') cur.sessionId = cleanAgentId(d.sessionId) ?? path.basename(ctx.file, '.jsonl')
      return false
    }
    return false
  }

  /**
   * 2.0 §0a.2, §3 B1 rules 2, 6, 7 and §3 B2: a message record. Only a `gemini` message is looked at — every other type is
   * skipped before a further field is read. A response is one request, counted once per file: the first record of its id
   * whose `tokens` pass the allow-list (§7a Q18); a later record of the same id — the token push, the tool-call update, a
   * rewrite of the file (code fact 13) — counts nothing again. Its hour is its own `timestamp` (UTC ISO); a record without
   * one that parses is not counted — no invented hour. Of `toolCalls[]` only `id` and `name` (§3 B5).
   */
  private geminiMessage(d: Record<string, any>, cur: Cursor, ctx: IngestContext): boolean {
    if (d.type !== 'gemini') return false
    const id: string = d.id
    if (id.length === 0 || id.length > GEMINI_ID_MAX_CHARS) return false
    const ts = typeof d.timestamp === 'string' ? Date.parse(d.timestamp) : NaN
    if (!Number.isFinite(ts)) return false
    const model = cleanAgentName(d.model, AGENT_MODEL_MAX_CHARS) ?? 'unknown'
    const day = localDay(ts)
    this.noteGeminiTools(cur, d.toolCalls, day, model)
    const tok = geminiTokens(d.tokens)
    if (tok === null) return false
    const seen = this.geminiSeenOf(cur)
    const h = geminiIdHash('m', id)
    if (seen.has(h)) return false
    this.noteGeminiSeen(cur, h)
    // §3 B2 rule 3: a check, never a source of figures — the response is counted as recorded either way.
    if (tok.total < tok.input + tok.output) this.geminiCounts.totalsShort++
    // §3 B2 rule 1 (§7a Q6): the tool-use prompt is prompt the model read (`totalTokenCount` sums it beside
    // `promptTokenCount`), the cached part lies inside the prompt, thinking is billed as output and is its subset.
    const add = {
      input: tok.input + tok.tool,
      cacheRead: tok.cached,
      output: tok.output + tok.thoughts,
      reasoning: tok.thoughts,
    }
    const project = ctx.attribution !== 'none' ? this.geminiProjectOf(cur, ctx) : undefined
    // §3 B3 rule 3: a prompt above the model's long-context threshold (its list rule of the response's day) is priced at
    // the long-context rates — its own tier, so the two prices never meet in one bucket. A model the table does not know,
    // or one priced the same at every length, has no threshold: 'standard'.
    const above = longContextAbove(model, day)
    const tier: Tier = above !== null && tok.input > above ? 'long' : 'standard'
    const b = this.bucketFor('gemini', hourIndex(ts), day, model, ctx.isSub, tier, project?.key)
    b.input += add.input
    b.cacheRead += add.cacheRead
    b.output += add.output
    b.reasoning += add.reasoning
    b.requests += 1
    // A recorded response is final: its usage is written once the attempt succeeded (code fact 14).
    b.outputFinal += 1
    cur.lastTs = ts
    this.noteIngest(ts)
    if (project !== undefined) {
      this.noteProject(project.key, ts, project.name)
      // §3 B4 rule 1: keyed by the file, as Codex's; a subagent's parent is its directory's name — not a tree's agent.
      const s = this.sessionFor(ctx.file, ctx, () => this.newSession(
        'gemini', cur.sessionId ?? path.basename(ctx.file, '.jsonl'), project.key, ctx.isSub,
        ctx.isSub ? cleanAgentId(path.basename(path.dirname(ctx.file))) : null, ts,
      ))
      s.project = project.key
      if (cur.sessionId === undefined) cur.sessionId = s.sessionId
      this.noteTurn(s, ts, model)
      s.input += add.input
      s.cacheRead += add.cacheRead
      s.output += add.output
      s.reasoning += add.reasoning
      s.requests += 1
      s.outputFinal += 1
    }
    return true
  }

  /**
   * 2.0 §3 B5: the tool calls of a `gemini` record — each counted once per file by its id (a `t` hash beside the
   * messages' `m` hashes), so a message re-pushed with the same calls adds none; at most TOOL_IDS_PER_MESSAGE of one
   * record. A name outside §0's alphabet is not counted under a made-up one: the call is dropped and the drop counted
   * (once — its id is remembered). A call without a usable id cannot be counted once, so it is not counted. Of a call
   * only `id` and `name` are read — never `args`, `result`, `resultDisplay`, `description`, `displayName` or `status`.
   */
  private noteGeminiTools(cur: Cursor, calls: unknown, day: string, model: string): void {
    if (!Array.isArray(calls)) return
    const seen = this.geminiSeenOf(cur)
    for (const c of calls.slice(0, TOOL_IDS_PER_MESSAGE)) {
      if (!plainObject(c)) continue
      const id = typeof c.id === 'string' && c.id.length > 0 && c.id.length <= GEMINI_TOOL_ID_MAX_CHARS ? c.id : null
      if (id === null) { this.geminiCounts.toolsDropped++; continue }
      const h = geminiIdHash('t', id)
      if (seen.has(h)) continue
      this.noteGeminiSeen(cur, h)
      const name = cleanAgentName(c.name, TOOL_NAME_MAX_CHARS)
      if (name === null) { this.geminiCounts.toolsDropped++; continue }
      this.addTool('gemini', day, model, name, 1)
    }
  }

  /** 2.0 §0a.6: a cursor's counted-id set — the stored list as a set, built once per cursor. */
  private geminiSeenOf(cur: Cursor): Set<string> {
    let set = this.geminiSeenSets.get(cur)
    if (!set) {
      if (!Array.isArray(cur.geminiSeen)) cur.geminiSeen = []
      set = new Set(cur.geminiSeen)
      this.geminiSeenSets.set(cur, set)
    }
    return set
  }

  /** 2.0 §0a.6: one more counted id — the oldest hash forgotten past GEMINI_SEEN_CAP, and counted. */
  private noteGeminiSeen(cur: Cursor, h: string): void {
    const set = this.geminiSeenOf(cur)
    const list = cur.geminiSeen ?? (cur.geminiSeen = [])
    set.add(h)
    list.push(h)
    if (list.length > GEMINI_SEEN_CAP) {
      const gone = list.splice(0, list.length - GEMINI_SEEN_CAP)
      for (const g of gone) set.delete(g)
      this.geminiCounts.idsForgotten += gone.length
    }
  }

  /**
   * 2.0 §0a.4, §3 B4 rules 2–3: a recording's project — the key `tmp/<id>/.project_root` gives (the same folder gives
   * Claude Code's and Codex's key), and under `showProjectNames: basename` the folder's cleaned name. On the cursor once
   * known (`cur.project`), so a tail that resumes after a restart files later lines under it without the marker; the
   * marker read once per directory (memoised by directory, salt and names mode). Without a marker — an old hash
   * directory, a deleted file — or with a line that is no absolute path, the recording is unattributed (''). The path
   * itself does not outlive this call.
   */
  private geminiProjectOf(cur: Cursor, ctx: IngestContext): { key: string; name: string | null } {
    if (cur.project !== undefined && isProjectKey(cur.project)) return { key: cur.project, name: null }
    const dir = geminiProjectDir(ctx.file)
    let found: { key: string; name: string | null } = { key: UNATTRIBUTED, name: null }
    if (dir !== null) {
      const memoKey = `${ctx.hashProjects ? 'h' : 'b'}\0${ctx.projectSalt}\0${dir}`
      const memo = this.geminiMarkers.get(memoKey)
      if (memo) {
        found = memo
      } else {
        this.geminiMarkerReads++
        const folder = readGeminiMarker(dir)
        if (folder !== null) {
          found = {
            key: projectKeyOf(ctx.projectSalt, keySlug(slugOf(folder))),
            name: ctx.hashProjects ? null : cleanProjectName(path.basename(folder)),
          }
        }
        if (this.geminiMarkers.size >= GEMINI_MARKER_MEMO) this.geminiMarkers.clear()
        this.geminiMarkers.set(memoKey, found)
      }
    }
    cur.project = found.key
    return found
  }

  /** 2.0 §3 B1/B5, §0a.6: what the Gemini reader set aside — counts only. */
  geminiQuality(): GeminiQuality {
    let filesAtCap = 0
    for (const c of this.cursors.values()) if (Array.isArray(c.geminiSeen) && c.geminiSeen.length >= GEMINI_SEEN_CAP) filesAtCap++
    return { ...this.geminiCounts, filesAtCap }
  }

  /**
   * 2.0 §3 B10: the counts a scan worker's Gemini reader set aside (the cold scan), added to this aggregator's, so the
   * data quality states every line this window read — a count that is not a whole number ≥ 0 adds nothing.
   */
  addGeminiQuality(q: Partial<GeminiQuality>): void {
    const add = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0)
    this.geminiCounts.totalsShort += add(q.totalsShort)
    this.geminiCounts.toolsDropped += add(q.toolsDropped)
    this.geminiCounts.idsForgotten += add(q.idsForgotten)
  }

  // ----------------------------------------------------------- Persistence

  toSnapshot(): Snapshot {
    const snap: Snapshot = {
      version: STATE_VERSION,
      buckets: [...this.buckets.values()],
      cursors: Object.fromEntries(this.cursors),
      pending: Object.fromEntries(this.pending),
      sessions: Object.fromEntries(this.sessionMap),
      attribution: this.attribution,
      rollup: { ...this.rollupState },
      firstIngest: this.firstIngest,
      tools: [...this.toolStats.values()],
      toolsTruncated: [...this.toolsTruncated],
      agents: Object.fromEntries(this.agentMap),
      launches: Object.fromEntries(this.launchMap),
      mains: Object.fromEntries(this.mainMap),
      runs: Object.fromEntries(this.runMap),
      runLaunches: Object.fromEntries(this.runLaunchMap),
      agentsRevision: this.agentsRevisionValue,
      codexLast: this.codexLastValue,
      // 2.0 §0a.5: written always, under none too — the providers this build reads.
      sources: [...SOURCES],
    }
    // 1.14 §3 A2 rule 5: the label table only with attribution on — a none snapshot carries no key of it.
    if (this.attribution !== 'none') snap.projects = this.projects()
    // 1.15 §0a.1: the label mode beside the table, by the same rule — a none snapshot stays byte for byte 1.14's.
    if (this.attribution !== 'none') snap.projectNames = this.projectNamesValue
    // 2.1 §0a.1: written only where the fold is the rule (win32) — under none too —, and only once the keys are folded;
    // on linux and darwin never, so a snapshot there stays byte for byte 2.0's.
    if (keyCaseFolds() && this.keysFoldedValue) snap.projectKeyCase = 'folded'
    // 2.1.2 C1 (audit A1-3): packed — 6 bytes a file, base64 per month —, and only when there is one.
    if (this.goneFiles.size > 0) {
      const packed: Record<string, string> = {}
      for (const [month, set] of [...this.goneFiles].sort((x, y) => x[0].localeCompare(y[0]))) {
        if (set.size > 0) packed[month] = Buffer.from([...set].sort().join(''), 'hex').toString('base64')
      }
      snap.goneFiles = packed
    }
    // 2.1.2 C1 (audit A1-4): packed — 6 bytes an id, base64 per day —, and only when there is one.
    if (this.claudeSeenSize > 0) {
      const packed: Record<string, string> = {}
      for (const [day, set] of [...this.claudeSeen].sort((x, y) => x[0].localeCompare(y[0]))) {
        if (set.size > 0) packed[day] = packNumbers(set)
      }
      snap.claudeSeen = packed
    }
    // 2.1.2 C3 (audit R-2): only when a roll-up has run.
    if (this.dayLabels.length > 0) snap.dayLabels = this.dayLabels.map((l) => ({ ...l }))
    return snap
  }

  /**
   * Restores a snapshot for the given attribution setting. A schema mismatch yields an
   * empty aggregator, which is the signal for a cold scan. The same happens when the
   * setting now asks for session records the snapshot was never collecting (none →
   * project/session): those can only come from a re-read. The other direction just
   * drops the table; project and session share one record shape and switch freely.
   *
   * Versions 5, 6 and 7 are read as well: each lacks a table that simply starts empty — the
   * tool side table (5), the agent tables (6), the workflow runs (7) — and a cold re-read of
   * every transcript would be a steep price for tables that have no history yet either way.
   * None of them states the agent tables' revision, so the host replays them once. A version 7
   * agent record may carry a completion the workflow journal wrote onto it (1.5 did); that one is
   * taken back, as the run rebuilt by the replay holds the journal's view since 1.6.
   */
  static fromSnapshot(
    s: Snapshot | undefined, attribution: Attribution = 'none', names = false, opts: { dropUnread?: boolean } = {},
  ): Aggregator {
    const a = new Aggregator()
    a.attribution = attribution
    // 1.15 §0a.1: the table below is built under the names of now — an empty aggregator's re-read too.
    a.projectNamesValue = names ? 'basename' : 'hash'
    if (!s || !READABLE_STATE_VERSIONS.includes(s.version)) return a
    // Attribution on over a none snapshot; 1.14 §3 A2 rule 4: a version 5–8 snapshot has no project on a bucket — under
    // project or session only a re-read can split its hours by folder (a 1.13 session record has lifetime counters
    // only); 1.15 §3 A4: a table built under hash, read under basename — no name in it was ever read; only a re-read
    // reads them. 2.1.2 C1 (audit A3-2): the host carries the stored history over that re-read (`carryHistory`).
    if (rereadsStoredHistory(s, attribution, names)) return a
    const on = attribution !== 'none'
    // 2.1 §0a.1's allow-list: exactly 'folded' — anything else, the key absent too, is "not folded". Under none no key is
    // restored, so there is nothing to fold.
    a.keysFoldedValue = !on || s.projectKeyCase === 'folded'
    // 2.0 §0a.5: a known provider the snapshot's build did not read is read again from its files — its cursors, buckets,
    // tool rows and session records go together, never the cursors alone (that would count every file twice). A build
    // that kept them and dropped the buckets (1.15 over a 2.0 file) loses nothing still on disk. The Claude reader's own
    // open messages and agent tables go with its provider (a hand-edited list only). A follower drops nothing: it shows
    // the leader's snapshot as written, and the leader does the work (`dropUnread: false`).
    const unread = new Set<Source>(opts.dropUnread === false ? [] : sourcesToReread(s))
    const dropsTree = [...unread].some((src) => adapterFor(src).hasAgentTree)
    const unreadFile = (file: string): boolean => {
      if (unread.size === 0) return false
      const r = rootOf(file)
      if (r !== null) return unread.has(r.source)
      // 2.1 §3 A1 (R-R2-200-cursor-drop-by-layout): a read position no configured root holds — its directory changed
      // since the snapshot was written — is an unread provider's when that provider's layout alone says so (Gemini
      // CLI's `tmp/<id>/chats/…`); it goes with that provider's figures. Without such a rule it is kept, as in 2.0.
      return ADAPTERS.some((ad) => unread.has(ad.id) && ad.layoutOwns?.(file) === true)
    }
    // 2.1.3 R7-2: a list, or none — a hand-edited `{}` or a number was iterated and threw, and the window did not start.
    for (const b of listOf(s.buckets)) {
      // The source has to be a provider this build knows, not merely a non-empty string: the
      // snapshot is a file a user can edit and another build can have written, and everything
      // downstream looks the source up in the registry to decide how to read the bucket.
      if (!b || typeof b !== 'object' || !isKnownSource(b.source) || !b.res) continue
      if (unread.has(b.source)) continue
      a.restoreBucket(b, on)
    }
    for (const [k, v] of Object.entries(s.cursors ?? {})) {
      if (unreadFile(k)) continue
      // 2.1.1 audit A3-8: a read position that is no object (a hand edit, a foreign writer) is none — the file is read
      // from its start, as a scan does with a position it cannot use; under `none` it threw in `dropSessionFields`,
      // and the window did not start until the file was deleted.
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue
      // §0a.6's allow-list: a cursor's project key as stored, or none at all — a Codex rollout's later lines then
      // go to the unattributed key, a Claude transcript's key is hashed again from its path.
      if (on && v && typeof v === 'object' && v.project !== undefined && storedProjectKey(v.project) === null) delete v.project
      // 2.0 §0a.6's allow-list: the counted-id hashes as stored — twelve hex digits each, the newest GEMINI_SEEN_CAP —,
      // anything else dropped; an absent list stays absent (empty).
      // 2.1.2 C1 (audit A1-3): the gone mark a finite time, else none.
      if (v.goneSince !== undefined && !(typeof v.goneSince === 'number' && Number.isFinite(v.goneSince))) delete v.goneSince
      if (v && typeof v === 'object' && v.geminiSeen !== undefined) {
        const kept = Array.isArray(v.geminiSeen)
          ? v.geminiSeen.filter((h: unknown): h is string => typeof h === 'string' && GEMINI_SEEN_RE.test(h))
          : []
        v.geminiSeen = kept.length > GEMINI_SEEN_CAP ? kept.slice(kept.length - GEMINI_SEEN_CAP) : kept
      }
      a.cursors.set(k, v)
    }
    // 2.1.2 C1 (audit A1-3): the fingerprints — a month `YYYY-MM` and whole 6-byte records, else nothing of that month.
    // Not when a provider is read again (a hand-edited list): a fingerprint says no provider, and a file of it would
    // not be read again while its figures are dropped.
    const gone = s.goneFiles
    if (unread.size === 0 && gone && typeof gone === 'object' && !Array.isArray(gone)) {
      for (const [month, packed] of Object.entries(gone)) {
        if (!MONTH_RE.test(month) || typeof packed !== 'string') continue
        const buf = Buffer.from(packed, 'base64')
        if (buf.length === 0 || buf.length % GONE_FINGERPRINT_BYTES !== 0) continue
        const set = new Set<string>()
        for (let i = 0; i < buf.length; i += GONE_FINGERPRINT_BYTES) set.add(buf.subarray(i, i + GONE_FINGERPRINT_BYTES).toString('hex'))
        a.goneFiles.set(month, set)
      }
    }
    // 2.1.2 C1 (audit A1-4): the counted Claude ids — a day `YYYY-MM-DD` and whole 6-byte records, else nothing of that day;
    // none when Claude Code is read again (they go with its open messages), and at most CLAUDE_SEEN_CAP.
    const seen = s.claudeSeen
    if (!dropsTree && seen && typeof seen === 'object' && !Array.isArray(seen)) {
      for (const [day, packed] of Object.entries(seen)) {
        const ids = DAY_KEY_RE.test(day) ? unpackNumbers(packed) : null
        if (ids === null) continue
        const set = new Set(ids)
        a.claudeSeen.set(day, set)
        a.claudeSeenSize += set.size
      }
      a.capClaudeSeen()
    }
    for (const [k, v] of Object.entries(dropsTree ? {} : s.pending ?? {})) {
      // 2.1.1 audit A3-8: the same for an open message that is no object. 2.1.3 F5 (review R1-3): field by field.
      const p = restorePending(v)
      if (p === null) continue
      if (on && p.project !== undefined && storedProjectKey(p.project) === null) p.project = UNATTRIBUTED
      // 2.1.3 F5 (review R1-4): in the snapshot's order, so of one transcript's finished replies the last is not settled.
      a.pending.restore(k, p)
    }
    for (const t of listOf(s.tools)) {
      if (!t || typeof t !== 'object' || !isKnownSource(t.source)) continue
      if (unread.has(t.source)) continue
      if (typeof t.day !== 'string' || typeof t.name !== 'string') continue
      const row: ToolStat = {
        source: t.source,
        day: t.day,
        model: typeof t.model === 'string' && t.model ? t.model : 'unknown',
        name: t.name,
        calls: num(t.calls),
      }
      const k = toolKey(row)
      const have = a.toolStats.get(k)
      // A file edited by hand can hold the same key twice; folding beats letting one win.
      if (have) { have.calls += row.calls; continue }
      a.toolStats.set(k, row)
      const dayKey = toolDayKey(row.source, row.day)
      let names = a.toolNames.get(dayKey)
      if (!names) { names = new Set<string>(); a.toolNames.set(dayKey, names) }
      names.add(row.name)
    }
    for (const k of listOf(s.toolsTruncated)) {
      if (typeof k === 'string' && k && !unread.has(k.slice(0, k.indexOf('|')) as Source)) a.toolsTruncated.add(k)
    }
    if (on) {
      for (const [k, v] of Object.entries(s.sessions ?? {})) {
        const rec = restoreSession(v)
        if (k && rec && !unread.has(rec.source)) a.sessionMap.set(k, rec)
      }
      for (const [k, v] of Object.entries(s.projects ?? {})) {
        const label = storedProjectKey(k) === null ? null : restoreProjectLabel(k, v, names)
        if (label) a.projectMap.set(k, label)
      }
    } else {
      a.dropSessionFields()
    }
    if (s.rollup && typeof s.rollup === 'object') {
      a.rollupState = {
        lastRun: num(s.rollup.lastRun),
        hourRetentionDays: num(s.rollup.hourRetentionDays),
        retentionDays: num(s.rollup.retentionDays),
      }
    }
    a.firstIngest = typeof s.firstIngest === 'number' && Number.isFinite(s.firstIngest) ? s.firstIngest : null
    // 2.1.2 C3 (audit R-2): the whole list by shape, or none of it.
    a.dayLabels = restoreDayLabels(s.dayLabels)
    // 1.8 §0a.3: absent before 1.8, and restored by shape.
    a.codexLastValue = restoreCodexTurn(s.codexLast)
    // The agent tables came with version 7, the runs with 8. They do not depend on
    // `attribution`: the tree's roots are kept whatever the session table is set to. 2.0 §0a.5: read again with
    // their provider's transcripts when that provider is (`dropsTree`).
    if (s.version >= 7 && !dropsTree) {
      for (const [file, v] of Object.entries(s.agents ?? {})) {
        const rec = restoreAgent(v)
        if (file && rec) a.agentMap.set(file, rec)
      }
      for (const v of Object.values(s.launches ?? {})) {
        const launch = restoreLaunch(v)
        if (launch) a.launchMap.set(launch.toolUseId, launch)
      }
      for (const [file, v] of Object.entries(s.mains ?? {})) {
        const rec = restoreMain(v)
        if (file && rec) a.mainMap.set(file, rec)
      }
      if (s.version === 7) a.forwardFromV7()
      if (s.version >= 8) {
        for (const v of Object.values(s.runs ?? {})) {
          const run = restoreRun(v)
          if (run) a.runMap.set(`${run.sessionId}|${run.workflowId}`, run)
        }
        for (const v of Object.values(s.runLaunches ?? {})) {
          const launch = restoreRunLaunch(v)
          if (launch) a.runLaunchMap.set(launch.toolUseId, launch)
        }
        a.agentsRevisionValue = count(s.agentsRevision)
      }
      a.reindexAgents()
    }
    return a
  }

  /**
   * Version 7 → 8: 1.5 wrote the workflow journal's result onto the agent's record; since 1.6 a
   * record's outcome is the parent's alone, and the journal's view lives in the run the replay
   * rebuilds. A workflow agent's completion that no launch of it carries is the journal's, and is
   * taken back. `journalResults` is not read at all: the replay finds those results in the
   * journals again.
   */
  private forwardFromV7(): void {
    const completed = new Set<string>()
    for (const launch of this.launchMap.values()) {
      if (launch.outcome !== 'completed') continue
      if (launch.agentId !== null) completed.add(launch.agentId)
      completed.add(`toolu:${launch.toolUseId}`)
    }
    for (const rec of this.agentMap.values()) {
      if (rec.workflowId === null || rec.outcome !== 'completed') continue
      if (completed.has(rec.agentId) || (rec.meta?.toolUseId && completed.has(`toolu:${rec.meta.toolUseId}`))) continue
      rec.outcome = null
      rec.outcomeTs = null
      rec.outcomeStatus = null
    }
  }

  /**
   * A stored bucket into the table (1.14 §0a.6): under attribution on its project checked — a malformed or missing
   * one goes to the unattributed key —, under none its project folded out. Two stored buckets of one key are added
   * up, never one dropped (a file edited by hand, or the fold). A bucket that changes is copied first: the stored
   * one can be a live bucket of another aggregator (`fromSnapshot(agg.toSnapshot())`).
   */
  private restoreBucket(b: Bucket, on: boolean): void {
    let row = b
    // 2.1.3 F5 (review R1-3): every counter a finite figure of at least 0, else 0 — a string concatenated in `mergeInto`
    // and in every sum after it. The row is copied only when a counter changes.
    if (BUCKET_COUNTERS.some((f) => tokenCounter(b[f]) !== b[f])) {
      row = { ...b }
      for (const f of BUCKET_COUNTERS) row[f] = tokenCounter(b[f])
    }
    if (on) {
      if (storedProjectKey(b.project) === null) row = { ...row, project: UNATTRIBUTED }
    } else if (b.project !== undefined) {
      row = { ...row }
      delete row.project
    }
    const k = bucketKey(row)
    const have = this.buckets.get(k)
    if (!have) { this.buckets.set(k, row); return }
    const sum = { ...have }
    mergeInto(sum, row)
    this.buckets.set(k, sum)
  }

  /**
   * 1.14 §3 A7 (§7a Q19): attribution switched off — no re-read. Every bucket's project is folded out (the buckets of
   * one coordinate added up, so every sum stays exact), and the label table, the session records and the keys on
   * the cursors and the open messages go.
   */
  clearSessions(): void {
    this.sessionMap.clear()
    this.projectMap.clear()
    // 2.1 §0a.1: no project key is left, so none is unfolded.
    this.keysFoldedValue = true
    this.attribution = 'none'
    this.dropSessionFields()
    const folded = new Map<string, Bucket>()
    for (const b of this.buckets.values()) {
      const row = { ...b }
      delete row.project
      const k = bucketKey(row)
      const have = folded.get(k)
      if (have) mergeInto(have, row)
      else folded.set(k, row)
    }
    this.buckets = folded
    this.changes.buckets = true
  }

  /**
   * 2.1.2 C1 (audit A1-3): whether `file` is one whose read position was dropped after it was gone — it was counted, and
   * the scan does not read it again (a transcript restored from a backup) while its fingerprint is kept.
   */
  isGoneFile(source: Source, file: string): boolean {
    if (this.goneFiles.size === 0) return false
    const h = goneFingerprint(source, file)
    for (const set of this.goneFiles.values()) if (set.has(h)) return true
    return false
  }

  /**
   * 2.1.2 C1 (audit A1-3): what a full sweep found — `listed` every transcript it listed, `complete` the configured
   * directories whose walk met no fault (a missing or unreadable directory, or one with an unreadable directory below
   * it, is not complete). A read position whose file was listed loses its gone mark; one whose file a complete directory
   * no longer holds gets the time of this sweep, once. A read position under a directory no longer configured is
   * marked by nothing (counting.md: it is kept, and the file resumes when the directory comes back).
   */
  noteSweep(listed: ReadonlySet<string>, complete: ReadonlySet<string>, now: number): void {
    for (const [file, cur] of this.cursors) {
      if (listed.has(file)) {
        if (cur.goneSince !== undefined) delete cur.goneSince
        continue
      }
      if (cur.goneSince !== undefined) continue
      const r = rootOf(file)
      if (r !== null && complete.has(r.root)) cur.goneSince = now
    }
  }

  private addGoneFile(source: Source, file: string, now: number): void {
    const month = utcMonth(now)
    let set = this.goneFiles.get(month)
    if (!set) { set = new Set(); this.goneFiles.set(month, set) }
    set.add(goneFingerprint(source, file))
  }

  /**
   * 2.1.2 C1 (audit A1-3), at the roll-up: every read position gone `GONE_PRUNE_DAYS` or longer under a directory still
   * configured is dropped with all it carries (a Gemini CLI recording's counted ids too) and its file's fingerprint kept
   * instead; fingerprints older than `GONE_KEEP_MONTHS` go. Returns how many read positions were dropped.
   */
  pruneGoneFiles(now: number): number {
    let dropped = 0
    const horizon = now - GONE_PRUNE_DAYS * MS_DAY
    for (const [file, cur] of [...this.cursors]) {
      if (typeof cur.goneSince !== 'number' || cur.goneSince > horizon) continue
      const r = rootOf(file)
      if (r === null) continue
      this.cursors.delete(file)
      this.addGoneFile(r.source, file, now)
      dropped++
    }
    const oldest = monthsBefore(utcMonth(now), GONE_KEEP_MONTHS)
    for (const month of [...this.goneFiles.keys()]) if (month < oldest) this.goneFiles.delete(month)
    return dropped
  }

  /**
   * 2.1.2 C1 (audit A3-2): a stored snapshot read as the build that wrote it kept it — under none when it was written
   * under none or predates the project key (version 5–8), else under its own attribution, without names — for
   * `carryHistory`. Every allow-list of `fromSnapshot` applies; a provider its build did not read has no figures in it.
   */
  static carryFrom(s: Snapshot): Aggregator {
    const stored: Attribution = s.attribution === 'project' || s.attribution === 'session' ? s.attribution : 'none'
    const readAs: Attribution = stored === 'none' || needsProjectReread(s, stored) ? 'none' : stored
    return Aggregator.fromSnapshot(s, readAs, false)
  }

  /**
   * 2.1.2 C1 (audit A3-2): the stored history carried over a re-read of every transcript — an attribution switch
   * (none → project or session), a names switch (hash → basename), or the same change found at a start. The re-read
   * (this aggregator) holds what the transcripts still on disk hold; `old` is the snapshot before it (`carryFrom`).
   *
   * Both are brought to one form first: per provider, model, kind (main or subagent) and tier, a cell is an hour while
   * either side keeps that hour as an hour, else the local day (2.1.2 C3, audit R-2: the day the roll-up that folded the
   * hour gave it, `dayLabels`), else the month — the later horizon of the two roll-ups
   * decides, so a day or a month of one side is never compared with a part of it. 2.1.2 C4 (audit V-1): an hour's horizon
   * is the furthest the roll-ups folded (`foldedHourBoundary`), and a day or a month either side holds as a bucket of
   * that provider is compared whole whatever the horizons say — a raised retention setting moves them back over days and
   * months the stored roll-ups folded already (2.1.3 FP2, verify V-1: a day so only for a stored snapshot without the
   * record of its folds, `dayLabels`; with it, an hour from the furthest fold on stays an hour). Per cell and per counter the
   * remainder is what the stored side holds beyond the re-read's sum over all projects: max(0, stored − re-read). It is
   * added as a bucket of that cell, under the project the stored bucket had (a names switch keeps the stored keys —
   * the same salt makes the same key) or, from a snapshot without projects, under the unattributed key; it is shared
   * out over the stored projects in key order, each at most its own excess over the re-read's figure of that project.
   * So every cell's total is max(stored, re-read): nothing the snapshot held is lost (a transcript deleted after Claude
   * Code's or Gemini CLI's 30 days), nothing is counted twice (a transcript still on disk is the re-read's), and a
   * second switch over the result changes nothing. Under none the remainders carry no project.
   *
   * Beside the buckets: the first ingest is the earlier of the two; a tool row keeps the larger of its two counts
   * (a new name within `TOOL_NAME_CAP`, else the day is marked short); with attribution on, the session record of a
   * transcript the re-read did not meet is kept, and the label of every project a remainder names. The read positions
   * are the re-read's and the stored ones it has none for (2.1.2 C3, below); the open messages are the re-read's and the
   * stored ones it neither holds nor counted (2.1.2 C4, audit V-3), the newest Codex turn the newer of the two, and the
   * agent tables the re-read's.
   *
   * 2.1.2 C2 (audit L-2), `rule` `before` (*Re-read Token History*): per provider, the first local day the re-read
   * produced (`firstDays`) splits the history. A stored cell that begins on or after that day is dropped — the re-read
   * alone counts there, so a wrong stored count is replaced, not max-merged —; one before it goes through the rule
   * above, where the re-read has nothing, so it is carried unchanged under its project; a month a stored roll-up holds
   * that reaches into that day keeps the larger of the two. A provider the re-read found nothing for keeps everything.
   * Tool rows and the session records of transcripts the re-read did not meet are kept only before that day (a
   * session by its last reply). The counted Claude message ids of the days before the re-read's first counted day are
   * carried too, so a later copy of a carried reply is not counted beside it. The fingerprints and read positions are
   * handled as under `max`.
   *
   * A Claude model priced by prompt length: a bucket stored before the reader filed by length (`standard`, `us`) comes back
   * from the re-read as `short` and `long` ones (`-us`). It is compared with what the re-read holds in those beyond the
   * stored ones, so a reply is not kept unfiled beside its filed self; what no transcript gives any more stays as it was,
   * unpriced. A reply both sides hold open is brought to one tier first.
   *
   * 2.1.2 C3 (audit R-1): every read position of the stored snapshot the re-read has none for is handed over as it was
   * (with its gone mark) — a file the re-read could not open or whose directory it could not walk is read on from where
   * it was; only a sweep that walked its directory without a fault marks it gone, and the roll-up makes its fingerprint
   * after `GONE_PRUNE_DAYS`. Under `max` the counted Claude message ids of the stored snapshot are kept beside the
   * re-read's, so a copy of a carried reply (a transcript restored from a backup) is not counted beside it. Under `before`,
   * `exists` (the host's check of a path, `transcriptMayBeThere` since 2.1.2 C4) names the files the re-read did not read
   * although they are, or may be, there: a provider
   * with one keeps its stored cells from the first day on by the `max` rule, so that file's usage is not dropped while its
   * read position resumes after it.
   */
  carryHistory(old: Aggregator, now = Date.now(), rule: CarryRule = 'max', exists?: (file: string) => boolean): CarryResult {
    const result: CarryResult = { buckets: 0, tools: 0, sessions: 0, keptByMax: [] }
    const tcfg = this.timeConfig
    old.timeConfig = tcfg
    const later = <T extends number | string>(a: T | null, b: T | null): T | null => (a === null ? b : b === null ? a : a > b ? a : b)
    // 2.1.2 C4 (audit V-1): the hours each side really folded — not the horizon its setting of now implies.
    const oldHH = old.foldedHourBoundary()
    const thisHH = this.foldedHourBoundary()
    const hh = later(thisHH, oldHH)
    const dh = later(this.dayHorizon(), old.dayHorizon())
    // 2.1.2 C3 (audit R-2): the day an hour is compared at — the one the roll-up that folded it gave it on the side that
    // holds it as a day (the stored snapshot's `dayLabels`, else the re-read's own), not the day under the configuration
    // of now: after a change of zone or day boundary the two differ for the hours near midnight, and the max per cell
    // kept both. An hour no side has folded takes the configuration of now.
    // The second branch serves a re-read rolled up before its carry, which the host never makes (it rolls up after the
    // carry) and a test does; kept so that such a re-read's own folded hours are compared as the days it gave them.
    const dayOfH = (hour: number): string => {
      if (oldHH !== null && hour < oldHH) return old.labelledDayOf(hour, tcfg)
      if (thisHH !== null && hour < thisHH) return this.labelledDayOf(hour, tcfg)
      return this.dayOfHourMemo(hour, tcfg)
    }
    // 2.1.2 C4 (audit V-1): the form a cell is compared in follows what the two sides hold, not only the horizons: a day
    // either side holds as a day bucket of a provider is compared as that day for every hour of it, and a month either
    // side holds as a month bucket as that month for every day and hour of it — after a raised `hourRetentionDays` or
    // `retentionDays` the horizons of now say hours or days where the stored roll-ups folded them already, and a snapshot
    // of 2.1.1 has no `dayLabels` to say how far they folded. A coarser cell is compared whole on both sides.
    const heldDays = new Set<string>()
    const heldMonths = new Set<string>()
    for (const side of [this.buckets.values(), old.buckets.values()]) {
      for (const b of side) {
        if (b.res === 'd') heldDays.add(`${b.source}|${b.day}`)
        else if (b.res === 'm') heldMonths.add(`${b.source}|${b.day}`)
      }
    }
    // 2.1.3 FP2 (verify V-1): a day held as a bucket takes the hours at or after `hh` into its cell only for a stored
    // snapshot without the record of its folds (`dayLabels`, a 2.1.1 one). With the record, `hh` is how far the roll-ups
    // folded, and such an hour is an hour on both sides: a held day of the local day of now — another day after a change
    // of zone — turned the stored share of a transcript the re-read could not read into a day bucket no record covered,
    // and after the next change of zone a carry that read the transcript again counted the reply twice.
    const noRecord = old.dayLabels.length === 0
    const on = this.attribution !== 'none'
    type Cell = { source: Source; res: Resolution; hour: number | null; day: string; model: string; isSub: boolean; tier: Tier }
    const cellOf = (b: Bucket): Cell => {
      const base = { source: b.source, model: b.model, isSub: b.isSub, tier: b.tier }
      if (b.res === 'm') return { ...base, res: 'm', hour: null, day: b.day }
      let day = b.day
      const inMonth = (d: string): boolean => heldMonths.has(`${b.source}|${monthOf(d)}`)
      if (b.res === 'h' && b.hour !== null) {
        day = dayOfH(b.hour)
        if ((hh === null || b.hour >= hh) && (!noRecord || !heldDays.has(`${b.source}|${day}`)) && !inMonth(day)) {
          return { ...base, res: 'h', hour: b.hour, day: b.day }
        }
      }
      return (dh === null || day >= dh) && !inMonth(day)
        ? { ...base, res: 'd', hour: null, day }
        : { ...base, res: 'm', hour: null, day: monthOf(day) }
    }
    type Side = { cell: Cell; total: Record<string, number>; byProject: Map<string, Record<string, number>> }
    const zero = (): Record<string, number> => Object.fromEntries(BUCKET_COUNTERS.map((f) => [f, 0]))
    const collect = (buckets: Iterable<Bucket>): Map<string, Side> => {
      const out = new Map<string, Side>()
      for (const b of buckets) {
        const cell = cellOf(b)
        const k = bucketKey(cell)
        let side = out.get(k)
        if (!side) { side = { cell, total: zero(), byProject: new Map() }; out.set(k, side) }
        const p = on ? b.project ?? UNATTRIBUTED : ''
        let mine = side.byProject.get(p)
        if (!mine) { mine = zero(); side.byProject.set(p, mine) }
        for (const f of BUCKET_COUNTERS) {
          const v = Number.isFinite(b[f]) ? b[f] : 0
          side.total[f] += v
          mine[f] += v
        }
      }
      return out
    }
    // A reply both sides hold open and file under different tiers — stored without its prompt length, or read up to a line
    // before its prompt crossed the threshold — goes to the tier of the larger prompt on both, or its two cells were kept.
    for (const [id, q] of this.pending) {
      const p = old.pending.get(id)
      if (p === undefined || p.tier === q.tier || p.model !== q.model) continue
      // The same speed and region: the tier of an empty prompt.
      if (claudeTier(p.tier, p.model, p.day, 0) !== claudeTier(q.tier, q.model, q.day, 0)) continue
      const tier = claudeTier(q.tier, q.model, q.day, promptOf({
        input: Math.max(p.input, q.input), cacheWrite: Math.max(p.cacheWrite, q.cacheWrite), cacheRead: Math.max(p.cacheRead, q.cacheRead),
      }))
      old.refile(p, tier, old.attribution !== 'none' ? p.project ?? UNATTRIBUTED : undefined)
      this.refile(q, tier, on ? q.project ?? UNATTRIBUTED : undefined)
    }
    const reread = collect(this.buckets.values())
    const stored = collect(old.buckets.values())
    // Of a stored cell without a prompt length, the cells of the same coordinate the re-read filed by length, each beside the
    // stored one of its tier; what the re-read holds beyond that one is the part that came back under its proper tier.
    // Empty for every other cell.
    const filedOf = (c: Cell): Array<{ now: Side; before: Side | undefined }> => lengthTiersOf(c.tier, c.model, c.day).flatMap((tier) => {
      const k = bucketKey({ ...c, tier })
      const now = reread.get(k)
      return now === undefined ? [] : [{ now, before: stored.get(k) }]
    })
    // 2.1.2 C2 (audit L-2): under `before`, the first local day of the re-read per provider; a cell from there on is the
    // re-read's alone.
    const firstDays = rule === 'before' ? this.firstDays(dayOfH) : new Map<Source, string>()
    // 2.1.2 C3 (audit R-1): a provider with a stored file the re-read did not read although it is there — a file it could
    // not open, a directory it could not walk — keeps the `max` rule: the re-read lacks that file's usage after the first day.
    // 2.1.2 C4 (audit V-2): the stored read positions of files the re-read read under another path (a Codex rollout
    // archived or unarchived in between) — by inode, for the providers whose moves the scan follows (`MovedCursors` in
    // src/scan.ts: those without the agent tables).
    const movedTo = new Map<string, string>()
    for (const [file, cur] of this.cursors) {
      const r = rootOf(file)
      if (r === null || cur.ino < 0 || sourceHasAgentTree(r.source)) continue
      movedTo.set(`${r.source}|${cur.ino}`, file)
    }
    // 2.1.2 C5 (audit T-7): and, as `MovedCursors.adopt` asks, only a stored path that is gone — not one under a configured
    // directory that is away (a second Codex directory on a share: another file system numbers its files on its own, and
    // its rollout's inode can be a local one's) nor one whose stat is refused (`transcriptMayBeThere`). The device number
    // is not asked: a boot that enumerates the disk anew gives every file another one (src/tail.ts).
    const readElsewhere = (file: string, cur: Cursor): boolean => {
      const r = rootOf(file)
      const moved = r !== null && cur.ino >= 0 ? movedTo.get(`${r.source}|${cur.ino}`) : undefined
      return moved !== undefined && moved !== file && !transcriptMayBeThere(file)
    }
    if (rule === 'before' && exists !== undefined) {
      // 2.1.2 C4 (audit V-5): counted per provider for the log line.
      const kept = new Map<Source, { files: number; moved: number }>()
      for (const [file, cur] of old.cursors) {
        if (this.cursors.has(file) || readElsewhere(file, cur)) continue
        const r = rootOf(file)
        if (r === null || !firstDays.has(r.source)) continue
        // 2.1.2 C4 (audit F-4): for a provider whose files move, one no sweep found gone may have moved where the re-read
        // could not read it (a Codex rollout archived, its new path unreadable): it keeps the `max` rule too. 2.1.2 C5
        // (audit T-4): only Codex's (`filesMove`) — Gemini CLI moves no recording, and one directory it cannot walk kept
        // every deleted recording unmarked and Gemini CLI on the larger of the two at every Re-read Token History.
        const there = exists(file)
        if (!there && !(adapterFor(r.source).filesMove && cur.goneSince === undefined)) continue
        const k = kept.get(r.source) ?? { files: 0, moved: 0 }
        if (there) k.files++
        else k.moved++
        kept.set(r.source, k)
      }
      for (const source of SOURCES) {
        const k = kept.get(source)
        if (k === undefined) continue
        firstDays.delete(source)
        result.keptByMax.push(k.moved > 0 ? { source, files: k.files, moved: k.moved } : { source, files: k.files })
      }
    }
    const cellFirstDay = (c: Cell): string => (c.res === 'h' && c.hour !== null ? dayOfH(c.hour) : c.res === 'm' ? monthBounds(c.day).first : c.day)
    const rereadAlone = (source: Source, day: string): boolean => {
      const first = firstDays.get(source)
      return first !== undefined && day >= first
    }
    const touched = new Set<Bucket>()
    // 2.1.2 C5 (audit B-2): per cell, what the stored side added beyond the re-read — the open messages below take from it.
    const added = new Map<string, Record<string, number>>()
    for (const [k, s] of stored) {
      if (rereadAlone(s.cell.source, cellFirstDay(s.cell))) continue
      const r = reread.get(k)
      const projects = [...s.byProject.keys()].sort()
      const filed = filedOf(s.cell)
      for (const f of BUCKET_COUNTERS) {
        let left = s.total[f] - (r?.total[f] ?? 0)
        for (const x of filed) left -= Math.max(0, x.now.total[f] - (x.before?.total[f] ?? 0))
        const own = (p: string): number => s.byProject.get(p)![f] - (r?.byProject.get(p)?.[f] ?? 0)
        const wants = projects.map((p) => {
          let n = own(p)
          for (const x of filed) n -= Math.max(0, (x.now.byProject.get(p)?.[f] ?? 0) - (x.before?.byProject.get(p)?.[f] ?? 0))
          return { p, n: Math.max(0, n) }
        })
        // Where usage came back filed by length under another project than it was stored under, the projects' excesses fall
        // short of the remainder: the rest goes to them in the same order, each at most what it held.
        if (filed.length > 0) wants.push(...wants.map(({ p, n }) => ({ p, n: own(p) - n })))
        for (const { p, n: excess } of wants) {
          if (!(left > 0)) break
          if (!(excess > 0)) continue
          const give = Math.min(excess, left)
          left -= give
          let mine = added.get(k)
          if (!mine) { mine = zero(); added.set(k, mine) }
          mine[f] += give
          const c = s.cell
          const b = this.get(c.source, c.res, c.hour, c.day, c.model, c.isSub, c.tier, on ? p : undefined)
          b[f] += give
          touched.add(b)
          if (on) {
            const label = old.projectMap.get(p)
            this.noteProject(p, label ? label.lastTs : null, null)
          }
        }
      }
    }
    for (const b of touched) {
      // A remainder never makes a subset larger than its whole within one bucket (a cell where new usage of the re-read
      // and deleted usage of the snapshot meet): the cache write of one hour within the cache write, the final replies
      // within the replies, the thinking within the output.
      if (b.cacheWrite1h > b.cacheWrite) b.cacheWrite1h = b.cacheWrite
      if (b.outputFinal > b.requests) b.outputFinal = b.requests
      if (b.reasoning > b.output) b.reasoning = b.output
    }
    result.buckets = touched.size
    // 2.1.2 C4 (audit F-5): the stored days and months kept here were formed under the stored snapshot's configurations —
    // the result takes its record of them (`dayLabels`), so that the next roll-up folds the re-read's hours below it into
    // those days and a later carry compares an hour with them; without it, the first roll-up after the carry labelled
    // every older hour with the configuration of now, and a reply near midnight read again later was counted twice.
    if (this.dayLabels.length === 0 && old.dayLabels.length > 0) this.dayLabels = old.dayLabels.map((l) => ({ ...l }))
    if (touched.size > 0) this.changes.buckets = true
    if (old.firstIngest !== null && (this.firstIngest === null || old.firstIngest < this.firstIngest)) this.firstIngest = old.firstIngest
    for (const row of old.toolStats.values()) {
      if (rereadAlone(row.source, row.day)) continue
      const k = toolKey(row)
      const have = this.toolStats.get(k)
      if (have) {
        if (row.calls > have.calls) { have.calls = row.calls; result.tools++ }
        continue
      }
      const dayKey = toolDayKey(row.source, row.day)
      let names = this.toolNames.get(dayKey)
      if (!names) { names = new Set<string>(); this.toolNames.set(dayKey, names) }
      if (!names.has(row.name) && names.size >= TOOL_NAME_CAP) {
        this.toolsTruncated.add(dayKey)
        continue
      }
      names.add(row.name)
      this.toolStats.set(k, { ...row })
      result.tools++
    }
    for (const k of old.toolsTruncated) this.toolsTruncated.add(k)
    if (result.tools > 0) this.changes.buckets = true
    if (on) {
      for (const [file, rec] of old.sessionMap) {
        if (this.sessionMap.has(file)) continue
        if (rereadAlone(rec.source, dayOfH(hourIndex(rec.lastTs)))) continue
        this.sessionMap.set(file, { ...rec, models: [...rec.models], turnGapsMs: [...rec.turnGapsMs] })
        const label = old.projectMap.get(rec.project)
        this.noteProject(rec.project, label ? label.lastTs : rec.lastTs, null)
        result.sessions++
      }
    }
    // 2.1.2 C4 (audit V-3): the stored open messages the re-read neither holds nor counted — a reply still streaming at
    // the save whose transcript the re-read missed (it could not be opened, its directory could not be walked) — so its
    // later lines add their growth, their tool calls and the final mark as without a re-read, not passed over as a copy
    // (its id is among the stored counted ones carried below). One the re-read counted and has let go (more than 4000
    // replies read after it) is not taken: its stored figures are older than the ones the re-read counted, and its growth
    // would be counted twice. Under project or session one from a snapshot without projects grows the unattributed key.
    // Asked before the stored counted ids join the re-read's.
    // 2.1.2 C5 (audit B-2): one both sides hold open — the re-read read a fork's copy of its first lines while the original,
    // with later ones, could not be read — takes, counter by counter, the stored figure where it is larger, as far as the
    // carry added the stored excess of its cell to the buckets (under `before` a cell from the first day on adds none, and
    // where the re-read's figure of the cell was the larger one neither); final when the re-read's is, or the stored one
    // is and the carry added a final reply to its cell. Its tool calls take the larger count per name, as the tool rows.
    // Before, the re-read's older figures stood beside the stored larger ones in the buckets, and the original's next line
    // added its growth from the older figure: counted twice.
    for (const [id, q] of [...this.pending]) {
      const p = old.pending.get(id)
      if (p === undefined) continue
      const left = added.get(bucketKey(cellOf(emptyBucket('claude', q.model, q.isSub, q.tier, 'h', q.hour, q.day))))
      if (left !== undefined) {
        for (const f of PENDING_COUNTERS) {
          const excess = (p[f] ?? 0) - (q[f] ?? 0)
          if (!(excess > 0) || !(left[f] > 0)) continue
          const take = Math.min(excess, left[f])
          left[f] -= take
          q[f] = (q[f] ?? 0) + take
        }
        if (p.final && !q.final && left.outputFinal > 0) { q.final = true; left.outputFinal--; this.pending.markFinal(id) }
      }
      if (p.tools !== undefined) {
        const tools = q.tools ?? (q.tools = {})
        for (const [name, n] of Object.entries(p.tools)) if (n > (tools[name] ?? 0)) tools[name] = n
      }
      if (p.toolIds !== undefined) {
        const ids = q.toolIds ?? (q.toolIds = [])
        for (const t of p.toolIds) if (!ids.includes(t) && ids.length < TOOL_IDS_PER_MESSAGE) ids.push(t)
      }
    }
    {
      let carried = 0
      for (const [id, p] of old.pending) {
        if (this.pending.has(id) || this.claudeCounted(claudeIdHash(id))) continue
        const q = structuredClone(p)
        if (on && q.project === undefined) q.project = UNATTRIBUTED
        this.pending.restore(id, q)
        carried++
      }
      if (carried > 0) this.trimPending()
    }
    // The newest Codex turn (the Codex card's last-turn line) is the newer of the two: a rollout the re-read missed keeps
    // it. A Codex rollout's and a Gemini CLI recording's own counting state rides on its read position (above).
    if (old.codexLastValue !== null && (this.codexLastValue === null || old.codexLastValue.at > this.codexLastValue.at)) {
      this.codexLastValue = { ...old.codexLastValue }
    }
    // 2.1.2 C2 (audit L-2): the counted Claude message ids of the days before the re-read's own first one — the replies
    // the carried history holds, so a copy of one in a resumed session is not counted beside it. 2.1.2 C3 (audit R-1):
    // under `max` (and under `before` when Claude Code keeps the `max` rule) all of them — every stored reply is held by
    // the result, and a file the re-read did not meet is no longer fingerprinted.
    {
      let firstSeen: string | null = null
      if (rule === 'before' && firstDays.has('claude')) for (const day of this.claudeSeen.keys()) if (firstSeen === null || day < firstSeen) firstSeen = day
      for (const [day, set] of old.claudeSeen) {
        if (firstSeen !== null && day >= firstSeen) continue
        let mine = this.claudeSeen.get(day)
        if (!mine) { mine = new Set(); this.claudeSeen.set(day, mine) }
        for (const h of set) {
          if (mine.has(h)) continue
          mine.add(h)
          this.claudeSeenSize++
        }
      }
      if (this.claudeSeenSize > CLAUDE_SEEN_CAP) this.capClaudeSeen()
    }
    for (const [month, set] of old.goneFiles) {
      const mine = this.goneFiles.get(month)
      if (mine) for (const h of set) mine.add(h)
      else this.goneFiles.set(month, new Set(set))
    }
    // 2.1.2 C1 (audit A1-3): what the stored snapshot knew of files — its fingerprints. 2.1.2 C3 (audit R-1): and every
    // read position the re-read has none for, as it was — a file the re-read missed for a passing reason (it could not
    // be opened, its directory could not be walked) is read on from where it was, and one that is gone is marked by the
    // next sweep that walks its directory without a fault and fingerprinted by the roll-up after GONE_PRUNE_DAYS.
    // 2.1.2 C4 (audit V-2): not the read position of a file the re-read read under another path (`readElsewhere`, above) —
    // a Codex rollout archived or unarchived between the stored save and the re-read holds its inode under its new path,
    // and the stale position of its old one would read it again from there once it is moved back.
    for (const [file, cur] of old.cursors) {
      if (this.cursors.has(file) || readElsewhere(file, cur)) continue
      this.cursors.set(file, { ...cur })
    }
    return result
  }

  /**
   * 2.1.2 C2 (audit L-2): per provider, the first local day any bucket of this table covers (a month: its first day);
   * an hour's day by `dayOfH` (2.1.2 C3, audit R-2: the day the stored side gave it).
   */
  private firstDays(dayOfH: (hour: number) => string): Map<Source, string> {
    const out = new Map<Source, string>()
    for (const b of this.buckets.values()) {
      const day = b.res === 'h' && b.hour !== null ? dayOfH(b.hour) : b.res === 'm' ? monthBounds(b.day).first : b.day
      const have = out.get(b.source)
      if (have === undefined || day < have) out.set(b.source, day)
    }
    return out
  }

  /** Session identifiers and project keys also live on cursors and open messages; off means gone everywhere. */
  private dropSessionFields(): void {
    for (const c of this.cursors.values()) { delete c.sessionId; delete c.project }
    for (const p of this.pending.values()) { delete p.session; delete p.project }
  }

  all(): Bucket[] { return [...this.buckets.values()] }

  sessions(): SessionRec[] { return [...this.sessionMap.values()] }

  /**
   * The tool side table over an inclusive local-day range; both bounds are optional and
   * an omitted one is open. The days are the ones stored at ingest, so no zone mapping
   * happens here — unlike hour buckets, a tool row has no hour left to re-address.
   */
  tools(from?: string, to?: string, filter?: ToolFilter): ToolQuery {
    const rows: ToolStat[] = []
    let firstDay: string | null = null
    let truncated = false
    for (const t of this.toolStats.values()) {
      if (from && t.day < from) continue
      if (to && t.day > to) continue
      if (filter?.source && t.source !== filter.source) continue
      if (filter?.models && filter.models.length && !filter.models.includes(t.model)) continue
      rows.push({ ...t })
      if (firstDay === null || t.day < firstDay) firstDay = t.day
    }
    // The flag is per (source, day); a model filter cannot narrow it, so a filtered answer
    // may call itself incomplete when the dropped names belonged to another model. Saying
    // "incomplete" once too often is the harmless direction.
    for (const k of this.toolsTruncated) {
      const cut = k.indexOf('|')
      const source = k.slice(0, cut)
      const day = k.slice(cut + 1)
      if (from && day < from) continue
      if (to && day > to) continue
      if (filter?.source && source !== filter.source) continue
      truncated = true
      break
    }
    rows.sort((a, b) =>
      a.day.localeCompare(b.day) || a.source.localeCompare(b.source) ||
      a.name.localeCompare(b.name) || a.model.localeCompare(b.model))
    return { rows, truncated, firstDay }
  }

  stats(): {
    buckets: number; files: number; oldestDay: string | null; newestDay: string | null
    hourBuckets: number; dayBuckets: number; monthBuckets: number
  } {
    let oldest: string | null = null
    let newest: string | null = null
    let h = 0, d = 0, m = 0
    for (const b of this.buckets.values()) {
      if (b.res === 'h') h++
      else if (b.res === 'd') d++
      else m++
      const day = b.res === 'm' ? monthBounds(b.day) : { first: b.day, last: b.day }
      if (oldest === null || day.first < oldest) oldest = day.first
      if (newest === null || day.last > newest) newest = day.last
    }
    return {
      buckets: this.buckets.size, files: this.cursors.size, oldestDay: oldest, newestDay: newest,
      hourBuckets: h, dayBuckets: d, monthBuckets: m,
    }
  }

  // ---------------------------------------------------------------- Roll-up

  /**
   * Folds hour buckets older than `hourRetentionDays` into local-day buckets and day
   * buckets older than `retentionDays` into month buckets. Sums are preserved exactly;
   * running it twice changes nothing. The zone given here becomes the aggregator's
   * `timeConfig`, so late lines are addressed with the same calendar the fold used.
   *
   * Must not run while a scan is feeding lines — the extension schedules it between
   * scans; the worker never calls it.
   */
  rollup(
    now: number, hourRetentionDays: number, retentionDays: number, tcfg: TimeConfig,
  ): { hoursMerged: number; daysMerged: number } {
    this.timeConfig = tcfg
    const hourHorizon = hourIndex(now) - Math.max(0, Math.floor(hourRetentionDays)) * 24
    const dayHorizon = addDays(dayOf(now, tcfg), -Math.max(0, Math.floor(retentionDays)))
    let hoursMerged = 0
    let daysMerged = 0
    // 2.1.2 C5 (audit B-1): days this table holds that no record says how they were formed — folded by a build before
    // 2.1.2, or while a 2.1.1 window saved the snapshot — are taken as formed under this roll-up's configuration, the
    // first after them: the record starts at the end of the newest of them, not at the horizon of now, which a raised
    // `tokenPace.hourRetentionDays` moves back before them (a later change of zone then labelled them with the new one).
    const formedBefore = this.dayLabels.length === 0 ? this.formedDaysEnd(tcfg, hourHorizon) : null

    for (const [k, b] of [...this.buckets]) {
      if (b.res !== 'h' || b.hour === null || b.hour >= hourHorizon) continue
      // 2.1.2 C4 (audit F-5): an hour a record of `dayLabels` covers — one a carry kept the stored days of, or a late line
      // below a raised horizon — folds into the day those days were formed with; any other under `tcfg`, as before.
      const day = this.labelledDayOf(b.hour, tcfg)
      this.buckets.delete(k)
      // 1.14 §3 A2 rule 3: an hour of project p folds into p's day, p's day into p's month.
      mergeInto(this.get(b.source, 'd', null, day, b.model, b.isSub, b.tier, b.project), b)
      hoursMerged++
    }
    // 2.1.2 C3 (audit R-2): which configuration labelled the hours this roll-up folded.
    this.noteDayLabels(formedBefore === null ? hourHorizon : Math.max(hourHorizon, formedBefore), tcfg)
    for (const [k, b] of [...this.buckets]) {
      if (b.res !== 'd' || b.day >= dayHorizon) continue
      this.buckets.delete(k)
      mergeInto(this.get(b.source, 'm', null, monthOf(b.day), b.model, b.isSub, b.tier, b.project), b)
      daysMerged++
    }
    // The tool table has day resolution and no month step: folding tool names into months
    // would keep a list of names for years, and no view asks for one. It also gets its own,
    // shorter horizon (see TOOL_KEEP_DAYS): day × model × name cannot be carried as far as a
    // rolled-up month bucket without turning the snapshot into megabytes of names. A
    // retention shorter than the cap still wins — the table is never kept longer than buckets.
    const toolHorizon = addDays(
      dayOf(now, tcfg),
      -Math.min(Math.max(0, Math.floor(retentionDays)), TOOL_KEEP_DAYS),
    )
    for (const [k, t] of [...this.toolStats]) {
      if (t.day >= toolHorizon) continue
      this.toolStats.delete(k)
      this.toolNames.delete(toolDayKey(t.source, t.day))
      this.toolsTruncated.delete(toolDayKey(t.source, t.day))
    }
    for (const k of [...this.toolsTruncated]) {
      // `source|day` — a flag whose day is gone has nothing left to qualify.
      if (k.slice(k.indexOf('|') + 1) < toolHorizon) this.toolsTruncated.delete(k)
    }

    // 1.14 §3 A3: the projects beyond the cap or idle past the day horizon fold into other projects, and the session
    // records are pruned at the hour horizon and capped.
    this.foldProjects(now, retentionDays)
    this.pruneSessions(now, hourRetentionDays)
    // 2.1.2 C1 (audit A1-3): the read positions of files gone `GONE_PRUNE_DAYS`, replaced by their fingerprints.
    this.pruneGoneFiles(now)
    // 2.1.2 C1 (audit A1-4): the counted Claude message ids of the last CLAUDE_SEEN_DAYS, at most CLAUDE_SEEN_CAP.
    this.pruneClaudeSeen(now)

    // The agent tables serve a tree of what ran lately, not the history: they keep
    // AGENT_RETENTION_DAYS, whatever the bucket retention says. No setting — the tree has
    // nothing to show for older agents, and the snapshot would carry them on every save.
    this.pruneAgents(now - AGENT_RETENTION_DAYS * MS_DAY)

    this.rollupState = {
      lastRun: now,
      hourRetentionDays: Math.max(0, Math.floor(hourRetentionDays)),
      retentionDays: Math.max(0, Math.floor(retentionDays)),
    }
    return { hoursMerged, daysMerged }
  }

  /**
   * 1.14 §3 A3 rules 1–2 (§7a Q12): a project whose newest line is older than `retentionDays` (the day horizon —
   * past it only its months are left, and a folder's name kept for a project unused for over a year is a personal
   * datum kept for nothing), and beyond `PROJECT_CAP` the least recently active, fold into OTHER_PROJECTS: their
   * buckets merge into the other projects' bucket of the same coordinates (sums exact), their labels go, their
   * session records take the key OTHER_PROJECTS (a session that goes on takes its folder's key back with its next
   * line). The count of folded projects is kept on the other projects' label, for the sentence that says the list is
   * short. Returns how many projects folded now.
   */
  foldProjects(now: number, retentionDays: number): number {
    if (this.projectMap.size === 0) return 0
    const idleBefore = now - Math.max(0, Math.floor(retentionDays)) * MS_DAY
    const fold = new Set<string>()
    const kept: Array<[string, ProjectLabel]> = []
    for (const entry of this.projectMap) {
      if (entry[0] === UNATTRIBUTED || entry[0] === OTHER_PROJECTS) continue
      if (entry[1].lastTs < idleBefore) fold.add(entry[0])
      else kept.push(entry)
    }
    if (kept.length > PROJECT_CAP) {
      // Newest first; a tie by key, so the choice does not depend on the order the lines were read in.
      kept.sort((a, b) => b[1].lastTs - a[1].lastTs || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      for (const [k] of kept.slice(PROJECT_CAP)) fold.add(k)
    }
    if (fold.size === 0) return 0
    const other = this.projectMap.get(OTHER_PROJECTS) ?? { lastTs: 0 }
    for (const k of fold) {
      other.lastTs = Math.max(other.lastTs, this.projectMap.get(k)?.lastTs ?? 0)
      this.projectMap.delete(k)
    }
    other.folded = (other.folded ?? 0) + fold.size
    this.projectMap.set(OTHER_PROJECTS, other)
    for (const [k, b] of [...this.buckets]) {
      if (b.project === undefined || !fold.has(b.project)) continue
      this.buckets.delete(k)
      mergeInto(this.get(b.source, b.res, b.hour, b.day, b.model, b.isSub, b.tier, OTHER_PROJECTS), b)
    }
    for (const rec of this.sessionMap.values()) if (fold.has(rec.project)) rec.project = OTHER_PROJECTS
    for (const p of this.pending.values()) if (p.project !== undefined && fold.has(p.project)) p.project = OTHER_PROJECTS
    this.changes.buckets = true
    return fold.size
  }

  /**
   * 1.14 §3 A3 rule 3 (§7a Q12): the session records whose newest line is older than `hourRetentionDays` go, and of
   * the rest at most SESSION_CAP are kept, the newest. Returns how many went.
   */
  pruneSessions(now: number, hourRetentionDays: number): number {
    const before = now - Math.max(0, Math.floor(hourRetentionDays)) * MS_DAY
    let gone = 0
    for (const [k, rec] of this.sessionMap) {
      if (rec.lastTs < before) { this.sessionMap.delete(k); gone++ }
    }
    if (this.sessionMap.size > SESSION_CAP) {
      const oldest = [...this.sessionMap.entries()]
        .sort((a, b) => b[1].lastTs - a[1].lastTs || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .slice(SESSION_CAP)
      for (const [k] of oldest) { this.sessionMap.delete(k); gone++ }
    }
    return gone
  }

  // ---------------------------------------------------------------- Queries

  private matches(b: Bucket, f?: BucketFilter): boolean {
    if (!f) return true
    if (f.source && b.source !== f.source) return false
    if (f.isSub !== undefined && b.isSub !== f.isSub) return false
    if (f.tier && b.tier !== f.tier) return false
    if (f.models && f.models.length && !f.models.includes(b.model)) return false
    if (f.projects && f.projects.length && (b.project === undefined || !f.projects.includes(b.project))) return false
    return true
  }

  /**
   * Whether a bucket lies inside an inclusive local-day range. Hour buckets are placed
   * by the configured zone; day buckets are final; a month bucket counts only when the
   * whole month is inside — its days cannot be told apart any more, so a partial month
   * would be a guess. Month buckets are at least `retentionDays` old, so the usual
   * 7/30/90-day ranges never meet one.
   */
  private inRange(b: Bucket, from: string, to: string, tcfg: TimeConfig): boolean {
    if (b.res === 'h') {
      const day = this.dayOfHourMemo(b.hour ?? 0, tcfg)
      return day >= from && day <= to
    }
    if (b.res === 'd') return b.day >= from && b.day <= to
    const m = monthBounds(b.day)
    return m.first >= from && m.last <= to
  }

  /** Sums over an inclusive local-day range; uses the time config to map hour buckets to days. */
  sum(from: string, to: string, tcfg: TimeConfig, filter?: BucketFilter): Bucket {
    const out = emptyBucket(filter?.source ?? 'claude', '*', false, 'standard', 'd', null, from)
    for (const b of this.buckets.values()) {
      if (!this.matches(b, filter) || !this.inRange(b, from, to, tcfg)) continue
      mergeInto(out, b)
    }
    return out
  }

  /**
   * Hypothetical API cost for a period. Computed per bucket, because rates differ by
   * model, day and tier. Tokens that could not be priced are reported, never folded
   * into the total — a silently low figure is worse than a marked gap.
   */
  cost(from: string, to: string, tcfg: TimeConfig, pricing: PricingOptions, filter?: BucketFilter): CostSummary {
    const out: CostSummary = {
      usd: 0, listUsd: 0, unpricedTokens: 0, unpricedModels: [], fastUnpricedTokens: 0, longUnpricedTokens: 0,
      familyPriced: [], custom: isCustomPricing(pricing),
    }
    const unpriced = new Set<string>()
    const family = new Set<string>()
    for (const b of this.buckets.values()) {
      if (!this.matches(b, filter) || !this.inRange(b, from, to, tcfg)) continue
      const c = this.costOfBucket(b, tcfg, pricing)
      if (c === null) {
        unpriced.add(b.model)
        out.unpricedTokens += billable(b)
        continue
      }
      if (c.unpriced) {
        if (c.reason === 'long-context rate unknown') out.longUnpricedTokens += billable(b)
        else if (c.reason === 'fast rate unknown') out.fastUnpricedTokens += billable(b)
        else {
          // 2.1.3 F1 (review R6-6): a bucket of a tier this build does not know — no price, as an unknown model.
          unpriced.add(b.model)
          out.unpricedTokens += billable(b)
        }
        continue
      }
      out.usd += c.usd
      out.listUsd += c.listUsd
      if (c.confidence === 'family') family.add(b.model)
      if (c.confidence === 'custom') out.custom = true
    }
    out.unpricedModels = [...unpriced].sort()
    out.familyPriced = [...family].sort()
    return out
  }

  /** The dated price rule is chosen by the bucket's day in the configured zone. */
  private costOfBucket(b: Bucket, tcfg: TimeConfig, pricing: PricingOptions) {
    const day = b.res === 'h' ? this.dayOfHourMemo(b.hour ?? 0, tcfg) : b.res === 'm' ? `${b.day}-01` : b.day
    return costOfBucket(day === b.day ? b : { ...b, day }, pricing)
  }

  /**
   * One value per day, ascending, for charts. `days` is a contiguous ascending list.
   * A month bucket whose month lies inside the list is shown on the month's first day:
   * its daily distribution no longer exists and spreading it evenly would invent one.
   */
  series(days: string[], tcfg: TimeConfig, filter?: BucketFilter, metric: Metric = 'usage', pricing?: PricingOptions): number[] {
    const out = new Array<number>(days.length).fill(0)
    if (days.length === 0) return out
    const idx = new Map(days.map((d, i) => [d, i]))
    const from = days[0]
    const to = days[days.length - 1]
    for (const b of this.buckets.values()) {
      if (!this.matches(b, filter)) continue
      let day: string
      if (b.res === 'h') day = this.dayOfHourMemo(b.hour ?? 0, tcfg)
      else if (b.res === 'd') day = b.day
      else {
        const m = monthBounds(b.day)
        if (m.first < from || m.last > to) continue
        day = m.first
      }
      const i = idx.get(day)
      if (i === undefined) continue
      out[i] += this.metricOf(b, metric, tcfg, pricing)
    }
    return out
  }

  private metricOf(b: Bucket, metric: Metric, tcfg: TimeConfig, pricing?: PricingOptions): number {
    switch (metric) {
      case 'output': return b.output
      case 'cacheRead': return b.cacheRead
      case 'requests': return b.requests
      case 'reasoning': return b.reasoning
      case 'cost': {
        const c = this.costOfBucket(b, tcfg, pricing ?? NO_PRICING)
        return c && !c.unpriced ? c.usd : 0
      }
      default: return billable(b)
    }
  }

  /**
   * Hour-resolution sums for [fromMs, toMs), hour-rounded outward. Only hour buckets
   * take part; when the interval reaches below the roll-up horizon the answer is
   * flagged incomplete instead of being padded with day-bucket guesses.
   */
  sumHours(fromMs: number, toMs: number, filter?: BucketFilter): { bucket: Bucket; complete: boolean } {
    const out = emptyBucket(filter?.source ?? 'claude', '*', false, 'standard', 'h', null, localDay(fromMs))
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return { bucket: out, complete: true }
    const fromHour = hourIndex(fromMs)
    const toHour = Math.ceil(toMs / MS_HOUR)
    for (const b of this.buckets.values()) {
      if (b.res !== 'h' || b.hour === null) continue
      if (b.hour < fromHour || b.hour >= toHour) continue
      if (!this.matches(b, filter)) continue
      mergeInto(out, b)
    }
    // 2.1.3 FP (review R-2): complete from the furthest fold on — after a raised `tokenPace.hourRetentionDays` the
    // setting's horizon lies before hours already folded into days, which this sum does not read (R1-6's boundary).
    const hh = this.foldedHourBoundary()
    return { bucket: out, complete: hh === null || fromHour >= hh }
  }

  /**
   * Several `sumHours` in one pass over the buckets (1.6 L5, Review 3): the answer to each query is
   * the one `sumHours` gives it alone — the same hour rounding, the same filter, the same
   * completeness — in the order of the queries. A view-model build asks for a handful of spans
   * (the quota windows' own, for the totals rows and for the subagent share, and the last seven
   * days), and each pass of its own walked every bucket again.
   */
  sumHoursMany(queries: readonly HourQuery[]): Array<{ bucket: Bucket; complete: boolean }> {
    const hh = this.foldedHourBoundary()
    const asked = queries.map((q) => {
      const out = emptyBucket(q.filter?.source ?? 'claude', '*', false, 'standard', 'h', null, localDay(q.fromMs))
      const valid = Number.isFinite(q.fromMs) && Number.isFinite(q.toMs) && q.toMs > q.fromMs
      const fromHour = valid ? hourIndex(q.fromMs) : 0
      const toHour = valid ? Math.ceil(q.toMs / MS_HOUR) : 0
      return { out, valid, fromHour, toHour, filter: q.filter, complete: !valid || hh === null || fromHour >= hh }
    })
    const open = asked.filter((a) => a.valid)
    if (open.length > 0) {
      for (const b of this.buckets.values()) {
        if (b.res !== 'h' || b.hour === null) continue
        for (const a of open) {
          if (b.hour < a.fromHour || b.hour >= a.toHour) continue
          if (!this.matches(b, a.filter)) continue
          mergeInto(a.out, b)
        }
      }
    }
    return asked.map((a) => ({ bucket: a.out, complete: a.complete }))
  }
}

/** Adds every counter of `src` onto `dst`; the identity fields of `dst` stay untouched. */
function mergeInto(dst: Bucket, src: Bucket): void {
  dst.input += src.input
  dst.cacheWrite += src.cacheWrite
  dst.cacheWrite1h += src.cacheWrite1h
  dst.cacheRead += src.cacheRead
  dst.output += src.output
  dst.reasoning += src.reasoning
  dst.requests += src.requests
  dst.outputFinal += src.outputFinal
  dst.webSearch += src.webSearch
  dst.webFetch += src.webFetch
}
