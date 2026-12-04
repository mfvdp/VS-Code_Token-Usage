// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from 'fs'
import * as path from 'path'
import { ADAPTERS, adapterFor, sourceHasAgentTree } from './adapters/read'
import { AGENT_RETENTION_DAYS, SESSION_ACTIVE_MS, recentWithin } from './agentTree'
import { Aggregator, IngestContext, cleanRunId, isWorkflowJournal, parseAgentMeta } from './agg'
import { agentTranscriptsOf, rootOf, rootsFor, walkTranscripts } from './discover'
import { readRunRecord, runRecordEnded } from './runRecord'
import { NO_FOLLOW, newCursor, readNewLines, sameFile } from './tail'
import { AgentMeta, Attribution, Cursor, RunRec, Source } from './types'

export interface ScanProgress { done: number; total: number; file: string }

/** The attribution settings a scan applies to every file it reads. */
export interface ScanContext {
  attribution: Attribution
  projectSalt: string
  hashProjects: boolean
}

export interface ScanOptions {
  onProgress?: (p: ScanProgress) => void
  /** Only these files (watcher events); otherwise every transcript below every root. */
  files?: string[]
  /** Absent means no session records — the safe default for a caller that did not ask. */
  ctx?: ScanContext
}

const NO_ATTRIBUTION: ScanContext = { attribution: 'none', projectSalt: '', hashProjects: true }

/**
 * Reads all new lines from every provider. Used for the cold start (in the worker)
 * as well as for incremental updates — so the logic exists only once, and a provider
 * contributes its roots, its file names and its line parser through its adapter.
 *
 * A workflow run's record (1.6 L4) is no transcript and has no cursor: a run record among `files` —
 * one the agent poll found changed (`agentPollFiles`) — is read by the key-picker for its run, and a
 * scan of every file (the cold start, the one-minute sweep) reads, after the transcripts, the record
 * of every run whose record has not stated an end yet — each only when its size or time changed.
 *
 * Returns how many lines changed the state — counted tokens or an agent's record — plus
 * the agent sidecars that gave a record its identity and the run records that changed.
 */
export async function scan(agg: Aggregator, opts: ScanOptions = {}): Promise<number> {
  const scanCtx = opts.ctx ?? NO_ATTRIBUTION
  const all: Array<{ file: string; source: Source }> = []
  const records: string[] = []
  /** 2.1.2 C1 (audit A1-3): the configured directories a sweep walked without a fault. */
  const complete = new Set<string>()
  if (opts.files) {
    for (const file of opts.files) {
      const r = rootOf(file)
      if (!r) continue
      // 2.1.1 audit A1-5: where the open cannot refuse a link (Windows), a link among the listed files is refused here.
      if (NO_FOLLOW === 0 && await isLink(file)) continue
      // A run record is read whole by its own reader, never tailed as a transcript (the agent tables').
      if (adapterFor(r.source).hasAgentTree && isRunRecordName(file)) records.push(file)
      // 2.0 §3 A3 rule 7: a file the walk would refuse is refused here too — the adapter's predicate on the path.
      else if (adapterFor(r.source).matches(path.basename(file), file)) all.push({ file, source: r.source })
    }
  } else {
    for (const a of ADAPTERS) {
      for (const root of rootsFor(a.id)) {
        const walked = await walkTranscripts(root, a.matches)
        for (const file of walked.files) all.push({ file, source: a.id })
        if (walked.complete) complete.add(root)
      }
    }
  }

  let counted = 0
  let done = 0
  let moved: MovedCursors | undefined

  for (const { file, source } of all) {
    const adapter = adapterFor(source)
    let known = agg.cursors.get(file)
    if (!known && !adapter.hasAgentTree) {
      // 2.1.1 audit A1-1: a file this scan has never seen may be one it has read under another path —
      // a Codex rollout archived into archived_sessions/ (or unarchived back) is renamed, not copied.
      moved ??= new MovedCursors(agg)
      known = await moved.adopt(file, source)
    }
    // 2.1.2 C1 (audit A1-3): a file whose read position was dropped after it was gone was counted — not read again.
    if (!known && agg.isGoneFile(source, file)) {
      opts.onProgress?.({ done: ++done, total: all.length, file })
      continue
    }
    const fresh = !known
    if (!known) { known = newCursor(); agg.cursors.set(file, known) }
    // A `const` so the callbacks below close over a cursor the compiler knows is present.
    const cur = known
    const ctx: IngestContext = { ...scanCtx, file, isSub: adapter.isSub(file) }
    // A workflow journal's step map lives in memory only (1.6 §0a.1): after a restart it is
    // rebuilt from the file up to the cursor before the file is read on, or a step started
    // again would read as a new one. Only when there is something to read on: a sweep meets
    // every journal of every run, and one that did not change needs no keys yet.
    const journal = adapter.hasAgentTree && isWorkflowJournal(file)
    if (journal && cur.offset > 0 && !agg.journalInMemory(file)
      && (await changedSinceCursor([file], agg.cursors)).length > 0) {
      await rebuildJournal(agg, file, cur, scanCtx)
    }

    const opened = await readNewLines(
      file, cur,
      (line) => { if (adapter.ingest(line, cur, ctx, agg)) counted++ },
      undefined,
      () => {
        adapter.resetCursor(cur)
        // A journal read from its first byte again derives its run's agents anew.
        if (journal) agg.resetJournal(file)
        // 2.1.3 F5 (review R10-2): and a transcript's raw-gated figures (tool errors, compactions) are counted anew.
        else if (adapter.hasAgentTree) agg.resetRawGateCounts(file)
      },
    )
    // 2.1.2 C1 (audit A1-3): a new file that could not be opened gets no read position — a fresh one is restarted by
    // every open that succeeds, so `false` means the open failed; the next pass tries again.
    if (fresh && !opened) {
      agg.cursors.delete(file)
      opts.onProgress?.({ done: ++done, total: all.length, file })
      continue
    }
    // The journal's lines carry no time: its mtime, which the tail sets after the lines, is the run's.
    if (journal) agg.noteJournalRead(file, cur.mtime)
    // After the lines: an agent's record is made by its first counted line, and only a
    // record asks for its sidecar.
    counted += await readSidecar(agg, file, ctx)
    opts.onProgress?.({ done: ++done, total: all.length, file })
  }
  // 2.1.2 C1 (audit A1-3): a sweep of every directory says which read positions' files are gone, after the moved ones were
  // taken over (their new paths are listed).
  if (!opts.files) agg.noteSweep(new Set(all.map((f) => f.file)), complete, Date.now())
  // After the journals: a run exists from its journal's first line on, and only a run has a record.
  counted += await readRunRecords(agg, opts.files ? runsOfRecordFiles(agg, records) : runsWithoutRecordedEnd(agg))
  return counted
}

/**
 * 2.1.1 audit A1-1: the cursors of files that were renamed since they were read. Codex archives a thread by
 * renaming its rollout from `sessions/YYYY/MM/DD/` into `archived_sessions/` (and an unarchive renames it back):
 * the same file and inode under a path no cursor knows, which the scan would otherwise read from byte 0 and
 * count a second time. A cursor is taken over only when it is of the same provider, its inode is the new
 * file's, it has not read past the new file's end (the tail's `sameFile` rule), its own path is gone — a
 * hard link or a copy is still a file of its own — and the new file is the same rollout (2.1.2, `sameRollout`): a
 * new rollout on the inode a deleted one freed is read from its first byte. The session record keyed by the old path moves with it.
 * The inode index is built once per scan, and only when a scan meets a path it does not know. Only for the
 * providers without the agent tables: those key their agent records by path as well, and a moved Claude
 * transcript is no known event.
 */
class MovedCursors {
  private index: Map<number, string[]> | undefined
  constructor(private readonly agg: Aggregator) {}

  async adopt(file: string, source: Source): Promise<Cursor | undefined> {
    let st: fs.Stats
    try { st = await fs.promises.lstat(file) } catch { return undefined }
    if (!st.isFile()) return undefined
    if (this.index === undefined) {
      this.index = new Map()
      for (const [p, cur] of this.agg.cursors) {
        if (cur.ino < 0) continue
        const list = this.index.get(cur.ino)
        if (list) list.push(p)
        else this.index.set(cur.ino, [p])
      }
    }
    for (const old of this.index.get(st.ino) ?? []) {
      const cur = this.agg.cursors.get(old)
      if (!cur || old === file || rootOf(old)?.source !== source || !sameFile(st, cur)) continue
      try {
        await fs.promises.lstat(old)
        continue
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') continue
      }
      if (!await this.sameRollout(old, file, cur)) continue
      this.agg.moveFile(old, file)
      this.index.set(st.ino, (this.index.get(st.ino) ?? []).filter((p) => p !== old).concat(file))
      return cur
    }
    return undefined
  }

  /**
   * 2.1.2 C1 (audit L-1): the inode alone is no identity — a rollout deleted and a new one created on the inode it freed
   * would take over its read position and lose its first lines. Codex names a rollout `rollout-<time>-<thread id>.jsonl`
   * and moves it into `archived_sessions/` and back under that name: the same file name is the same rollout. Under
   * another name the file's first record must carry the time the cursor kept of its own first record (`startTs`, kept
   * on every Codex cursor since 1.0, so a cursor written by 2.1.1 has it); one that cannot be read, or a different time,
   * is a file of its own and is read from its first byte. 2.1.2 C4 (audit F-1): a cursor without that time has nothing
   * to compare, and under another name is a file of its own too — a Gemini CLI recording's (Gemini CLI moves none, and its
   * read positions keep no first record's time) was taken over by a new recording on the inode a deleted one freed, and
   * the new one's first responses went uncounted.
   */
  private async sameRollout(old: string, file: string, cur: Cursor): Promise<boolean> {
    if (path.basename(old) === path.basename(file)) return true
    if (cur.startTs === undefined) return false
    return await firstRecordTime(file) === cur.startTs
  }
}

/** The most of a file's head `firstRecordTime` reads for its first line. */
const FIRST_RECORD_MAX_BYTES = 1024 * 1024

/**
 * 2.1.2 C1 (audit L-1): the `timestamp` of a file's first line, in ms — null when the head cannot be read, the first
 * line does not end within FIRST_RECORD_MAX_BYTES, is no JSON object or carries no time that parses. Only the time is
 * kept; never through a link.
 */
async function firstRecordTime(file: string): Promise<number | null> {
  let fh: fs.promises.FileHandle
  try { fh = await fs.promises.open(file, fs.constants.O_RDONLY | NO_FOLLOW) } catch { return null }
  try {
    const buf = Buffer.allocUnsafe(FIRST_RECORD_MAX_BYTES)
    const { bytesRead } = await fh.read(buf, 0, FIRST_RECORD_MAX_BYTES, 0)
    const nl = buf.subarray(0, bytesRead).indexOf(0x0a)
    if (nl < 0) return null
    const d = JSON.parse(buf.toString('utf8', 0, nl)) as { timestamp?: unknown } | null
    const t = d && typeof d === 'object' && typeof d.timestamp === 'string' ? Date.parse(d.timestamp) : NaN
    return Number.isFinite(t) ? t : null
  } catch {
    return null
  } finally {
    await fh.close()
  }
}

/** A sidecar larger than this is no agent's identity any more; it is read as absent. */
export const AGENT_META_MAX_BYTES = 64 * 1024

/** Whether `file` is a symbolic link; a path that cannot be asked about is none (the read finds it gone). */
async function isLink(file: string): Promise<boolean> {
  try { return (await fs.promises.lstat(file)).isSymbolicLink() } catch { return false }
}

/**
 * The identity sidecar of an agent transcript: `agent-<id>.meta.json` beside
 * `agent-<id>.jsonl`. At most 64 KB — a larger one is treated as absent — and never through a
 * link: the walk never follows one out of the transcript directory, and a sidecar may not
 * either. Five fields go through their sanitisers (`parseAgentMeta`) — since 1.6 O3 (§0a.11) the
 * spawning agent's `parentAgentId` beside the four of 1.5; nothing else of the file is kept — it
 * also holds the agent's description and prompt, its workflow phase and its worktree's path — and
 * no value is logged. Null when there is no such file or nothing usable in it.
 */
export async function readAgentMeta(file: string): Promise<AgentMeta | null> {
  if (!file.endsWith('.jsonl')) return null
  const sidecar = `${file.slice(0, -'.jsonl'.length)}.meta.json`
  let fh: fs.promises.FileHandle
  try {
    const entry = await fs.promises.lstat(sidecar)
    if (!entry.isFile() || entry.size > AGENT_META_MAX_BYTES) return null
    fh = await fs.promises.open(sidecar, fs.constants.O_RDONLY | NO_FOLLOW)
  } catch {
    return null
  }
  try {
    // Asked again of the handle that is read: the file can have changed since the check.
    const st = await fh.stat()
    if (!st.isFile() || st.size === 0 || st.size > AGENT_META_MAX_BYTES) return null
    const buf = Buffer.alloc(st.size)
    const { bytesRead } = await fh.read(buf, 0, st.size, 0)
    return parseAgentMeta(buf.toString('utf8', 0, bytesRead))
  } catch {
    return null
  } finally {
    await fh.close()
  }
}

/**
 * The rebuild pass of a workflow journal (1.6 D7): its lines from the first byte up to what the
 * cursor has consumed, through the journal reader again, after the run's journal agents and the
 * journal's step map were dropped (`resetJournal`) — so the keys are back in memory, and the run
 * is what it was. Idempotent. A file that is no longer the one the cursor measured is left to the
 * tail, which reads it from the start and resets the journal itself. Returns the lines read, a
 * count only.
 */
export async function rebuildJournal(
  agg: Aggregator, file: string, cur: Cursor, ctx: ScanContext = NO_ATTRIBUTION,
): Promise<number> {
  let st: fs.Stats
  try { st = await fs.promises.stat(file) } catch { return 0 }
  if (!sameFile(st, cur)) return 0
  agg.resetJournal(file)
  const own = newCursor()
  const journalCtx: IngestContext = { ...ctx, file, isSub: true }
  let lines = 0
  await readNewLines(file, own, (line) => {
    lines++
    agg.addWorkflowJournalLine(line, journalCtx)
  }, cur.offset)
  agg.noteJournalRead(file, own.mtime)
  return lines
}

/**
 * Reads the sidecar an agent's record still waits for; 1 when it gave the record an identity. A
 * replay (`agentsOnly`) also reads again the sidecar of a record whose identity names no
 * `parentAgentId` (1.6 O3, §0a.11) — read by a build before the fifth field —, and keeps the identity
 * it had when the file is gone.
 */
async function readSidecar(agg: Aggregator, file: string, ctx: IngestContext): Promise<number> {
  if (!ctx.isSub) return 0
  if (agg.needsAgentMeta(file)) {
    const meta = await readAgentMeta(file)
    agg.setAgentMeta(file, meta)
    return meta ? 1 : 0
  }
  if (ctx.agentsOnly !== true || !agg.needsAgentMetaRefresh(file)) return 0
  return agg.refreshAgentMeta(file, await readAgentMeta(file)) ? 1 : 0
}

/**
 * Rebuilds the agent tables — agents, launches, main sessions, and the workflow runs from their
 * journals — from transcripts whose tokens were counted before those tables existed (a version 6
 * snapshot), or before a table of this build did (`AGENT_TABLES_REVISION`).
 * Each file is read from the start with a throwaway cursor and `agentsOnly` set, so no
 * bucket, open message, session, tool row or cursor is touched: the counting stays exactly
 * what it was, and `agg.cursors` is only ever read.
 *
 * Only what the counting side has already read is replayed. A line behind a file's cursor was
 * counted; a line beyond it belongs to the next scan, which gives the agent tables their
 * share itself — reading it here as well would count it twice. So each file is read up to
 * its cursor's offset, and a file without a cursor, or no longer the file its cursor measured,
 * is left to the scan. What the files gave the agent tables before is taken out first
 * (`beginAgentReplay`), so a second replay rebuilds the same tables instead of doubling them.
 *
 * Must not overlap a scan that feeds lines — the host runs it between scans, as it runs the
 * roll-up. Returns how many lines and sidecars changed an agent table: a count, never a line.
 */
export async function replayAgents(
  agg: Aggregator, files: readonly string[], ctx: ScanContext = NO_ATTRIBUTION,
): Promise<number> {
  // In path order, as a cold scan meets them: a session's main transcript before its agents,
  // a workflow's agent transcripts before its journal — of the providers with the agent tables.
  const limits = new Map<string, { limit: number; source: Source }>()
  for (const file of [...new Set(files)].sort()) {
    const source = rootOf(file)?.source
    if (source === undefined || !adapterFor(source).hasAgentTree) continue
    const cur = agg.cursors.get(file)
    if (!cur || !(cur.offset > 0)) continue
    let st: fs.Stats
    try { st = await fs.promises.stat(file) } catch { continue }
    // The tail's identity rule, so the replay reads exactly the files the scan would continue.
    if (!sameFile(st, cur)) continue
    limits.set(file, { limit: cur.offset, source })
  }
  agg.beginAgentReplay(limits.keys())
  let changed = 0
  try {
    for (const [file, { limit, source }] of limits) {
      const adapter = adapterFor(source)
      const cur = newCursor()
      const replayCtx: IngestContext = { ...ctx, file, isSub: adapter.isSub(file), agentsOnly: true }
      await readNewLines(file, cur, (line) => { if (adapter.ingest(line, cur, replayCtx, agg)) changed++ }, limit)
      if (isWorkflowJournal(file)) agg.noteJournalRead(file, cur.mtime)
      changed += await readSidecar(agg, file, replayCtx)
    }
  } finally {
    agg.endAgentReplay()
  }
  // 1.6 L4: once in the replay, the record of every run the tables keep — the runs a snapshot of an
  // earlier revision brought have none yet. A record whose size and time are the ones read last is
  // not opened again.
  changed += await readRunRecords(agg, agg.runs())
  return changed
}

/**
 * The transcripts a replay has to read: every Claude file the cursors know that changed within
 * the agent retention. By modification time as well as by the last counted line, because a
 * workflow journal has no counted line — its cursor never records one.
 */
export function agentReplayFiles(agg: Aggregator, now: number): string[] {
  const horizon = now - AGENT_RETENTION_DAYS * 86_400_000
  const out: string[] = []
  for (const [file, cur] of agg.cursors) {
    if (!sourceHasAgentTree(rootOf(file)?.source)) continue
    if (Math.max(cur.lastTs ?? 0, cur.mtime ?? 0) >= horizon) out.push(file)
  }
  return out.sort()
}

// ---------------------------------------------------------------------------
// The hot-directory poll (the host runs a pass every few seconds while agents work)
// ---------------------------------------------------------------------------

/**
 * The main transcripts of the Claude sessions that are active now: a session whose own record,
 * or one of whose agents' records, has a line within SESSION_ACTIVE_MS. An agent's line is a
 * counted reply or a request the API rejected (1.6 P5b, §7c): a transcript of nothing but
 * rejections keeps its first one as its last reply time, and only its latest rejection says it
 * is still being written. The paths are the ones the aggregator keys its main records by and the
 * `sessionFile` its agent records name — never a node key of the tree, which carries no path —
 * and only those below a configured Claude root, like every other file this module reads.
 */
export function activeAgentSessions(agg: Aggregator, now: number): string[] {
  const out = new Set<string>()
  // 2.1.1 audit A1b-1: a time ahead of the clock is not "active" (`recentWithin`).
  for (const [file, main] of agg.mainEntries()) if (recentWithin(main.lastTs, now, SESSION_ACTIVE_MS)) out.add(file)
  for (const rec of agg.agents()) {
    const rejected = rec.rejected !== null && Number.isFinite(rec.rejected.at) ? rec.rejected.at : 0
    if (recentWithin(Math.max(rec.lastTs, rejected), now, SESSION_ACTIVE_MS)) out.add(rec.sessionFile)
  }
  return [...out].filter((file) => sourceHasAgentTree(rootOf(file)?.source)).sort()
}

/**
 * The files whose size or modification time differ from what their cursor recorded, and the
 * ones no cursor knows yet — new files. One stat each: size and mtime are the two figures
 * `readNewLines` recognises an unchanged file by. A file gone by the time it is asked about is
 * left out; one replaced by a file of the same size and time is the sweep's to find.
 */
export async function changedSinceCursor(
  files: readonly string[], cursors: ReadonlyMap<string, Cursor>,
): Promise<string[]> {
  const out: string[] = []
  for (const file of files) {
    const cur = cursors.get(file)
    if (!cur) {
      out.push(file)
      continue
    }
    try {
      const st = await fs.promises.stat(file)
      if (st.size !== cur.size || st.mtimeMs !== cur.mtime) out.push(file)
    } catch {
      // Gone since it was listed: there is nothing to read.
    }
  }
  return out
}

/** What one pass of the hot-directory poll found: counts for the log, the files for the ingest. */
export interface AgentPollResult {
  /** Active sessions whose directories were listed. */
  sessions: number
  /** Agent transcripts and workflow journals found in them. */
  listed: number
  /** The ones the cursors have not seen in their present state. */
  changed: string[]
  /**
   * 1.6 L4: the run records of the active sessions' runs whose size or modification time differ
   * from what their last read found — the ones that appeared, changed or went away.
   */
  records: string[]
}

/**
 * One pass of the hot-directory poll: every agent transcript and workflow journal of every
 * active session (`agentTranscriptsOf` — two known levels, no walk, no link) that is new or
 * changed since its cursor last saw it. A recursive watcher on Linux misses the files of a
 * directory made after it started — a session's first agent, every agent of a new workflow run
 * — and the sweep would only find them within the minute. Lists and compares, reads nothing.
 */
export async function agentPollFiles(agg: Aggregator, now: number): Promise<AgentPollResult> {
  const sessions = activeAgentSessions(agg, now)
  const listed: string[] = []
  for (const session of sessions) listed.push(...await agentTranscriptsOf(session))
  return {
    sessions: sessions.length,
    listed: listed.length,
    changed: await changedSinceCursor(listed, agg.cursors),
    records: await changedRunRecords(runsOfSessions(agg, sessions)),
  }
}

// ---------------------------------------------------------------------------
// Claude Code's run records (1.6 L4, §0a.12)
// ---------------------------------------------------------------------------

/** A run record's file name: the run's id — `wf_` and at most 61 of `[A-Za-z0-9_-]` — and `.json`. */
const RUN_RECORD_NAME_RE = /^wf_[A-Za-z0-9_-]{1,61}\.json$/

/** Whether a path names a run record: `…/workflows/wf_<id>.json`, directly below a `workflows` directory. */
function isRunRecordName(file: string): boolean {
  return RUN_RECORD_NAME_RE.test(path.basename(file)) && path.basename(path.dirname(file)) === 'workflows'
}

/**
 * Where Claude Code keeps a run's record: `<session>/workflows/<runId>.json`, beside the session's
 * `subagents/` directory in which the run's journal lies at `subagents/workflows/<runId>/journal.jsonl`.
 * Built from the run's directory name alone, which must be a run id (`wf_` and at most 61 of
 * `[A-Za-z0-9_-]` — no separator, no `..`), and from a journal path of exactly that shape; the file
 * must lie below a configured Claude root, like every file this module reads. Null otherwise.
 */
export function runRecordFile(run: RunRec): string | null {
  const wf = cleanRunId(run.workflowId)
  const journal = run.journalFile
  if (wf === null || typeof journal !== 'string' || path.normalize(journal) !== journal) return null
  const runDir = path.dirname(journal)
  const workflows = path.dirname(runDir)
  const subagents = path.dirname(workflows)
  if (path.basename(journal) !== 'journal.jsonl' || path.basename(runDir) !== wf
    || path.basename(workflows) !== 'workflows' || path.basename(subagents) !== 'subagents') return null
  const file = path.join(path.dirname(subagents), 'workflows', `${wf}.json`)
  return sourceHasAgentTree(rootOf(file)?.source) && sourceHasAgentTree(rootOf(journal)?.source) ? file : null
}

/** The runs whose record the sweep reads: every run the tables keep whose record has not stated an end. */
export function runsWithoutRecordedEnd(agg: Aggregator): RunRec[] {
  return agg.runs().filter((run) => !runRecordEnded(run.record))
}

/** The runs of the given sessions (main transcript paths, as `activeAgentSessions` names them). */
export function runsOfSessions(agg: Aggregator, sessions: readonly string[]): RunRec[] {
  const dirs = sessions.filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -'.jsonl'.length) + path.sep)
  return agg.runs().filter((run) => typeof run.journalFile === 'string' && dirs.some((d) => run.journalFile!.startsWith(d)))
}

/** The runs whose record is one of `files`. */
function runsOfRecordFiles(agg: Aggregator, files: readonly string[]): RunRec[] {
  if (files.length === 0) return []
  const wanted = new Set(files)
  return agg.runs().filter((run) => {
    const file = runRecordFile(run)
    return file !== null && wanted.has(file)
  })
}

/**
 * The record files of `runs` that a read would find changed: one `lstat` each, against the size and
 * time the last read kept — a record that appeared, grew, was rewritten, or went away. Reads nothing.
 */
export async function changedRunRecords(runs: readonly RunRec[]): Promise<string[]> {
  const out: string[] = []
  for (const run of runs) {
    const file = runRecordFile(run)
    if (file === null) continue
    const known = run.recordStat
    let st: fs.Stats
    try {
      st = await fs.promises.lstat(file)
    } catch {
      if (known !== null || run.record !== null) out.push(file)
      continue
    }
    if (!st.isFile()) {
      if (known !== null || run.record !== null) out.push(file)
    } else if (known === null || st.size !== known.size || st.mtimeMs !== known.mtimeMs) {
      out.push(file)
    }
  }
  return out
}

/**
 * Reads the run record of each of `runs` (`readRunRecord`) — opened only when its size or time
 * differ from what the last read kept — and hands what it found to the run (`setRunRecord`), a
 * record gone as none. Returns how many runs changed: a count, never a value.
 */
export async function readRunRecords(agg: Aggregator, runs: readonly RunRec[]): Promise<number> {
  let changed = 0
  for (const run of runs) {
    const file = runRecordFile(run)
    if (file === null) continue
    const got = await readRunRecord(file, run.recordStat)
    if (got === 'unchanged') continue
    if (agg.setRunRecord(run.sessionId, run.workflowId, got)) changed++
  }
  return changed
}
