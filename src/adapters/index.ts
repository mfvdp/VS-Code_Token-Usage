// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The provider registry — one place for everything that is per *provider*.
 *
 * Before this module the same two-entry table was written out nine times: the
 * titles in `stats.ts`, `statusText.ts`, `digest.ts`, `statusbar.ts` and the
 * webview script, the usage-page URLs twice, the `SOURCES` list twice, plus the
 * `source === 'claude'` branches in `discover.ts`, `scan.ts` and
 * `quotaSources.ts`. Nine tables are nine chances for a name, a URL or an order
 * to drift — and the drift is invisible until a user sees two names for one
 * provider.
 *
 * What belongs here: facts about a provider (its names, its usage page, where
 * its transcripts live, how a line of them is ingested, which quota sources it
 * has, and its cache rule — whether cache reads sit inside the input, whether
 * cache writes and server tools are billed). What deliberately does NOT: the
 * rates (they are per model, not per provider), the persisted quota history
 * (its keys are storage, not identity) and the settings enums (per-provider
 * settings stay spelled out in the manifest, where a user reads them).
 *
 * `Source` is a closed union on purpose — three members since 2.0 (Claude Code, Codex,
 * Gemini CLI): the exhaustiveness checks the compiler does on it are exactly what makes
 * a registry safe to refactor into. Adding a provider is a deliberate act — a new union
 * member, a new adapter, and the compiler then names every place that still has to
 * decide something.
 *
 * 2.0 §3 A3: no place outside this module asks which provider it holds. A pair
 * of the two ids is a record of the registry (`tableOf`, `Partial<Record<Source, …>>`),
 * and a feature only one provider has is asked by capability — `quota`, `poll`,
 * `pollVia`, `requestsAreEvents`, `hasPromptCache`, `hasAgentTree` — so a third
 * adapter drops in without a two-way branch anywhere (test/adapters.test.ts holds
 * what is left on its allow-list, each site with its reason).
 */

import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

import type { Aggregator, IngestContext } from '../agg'
import { t } from '../i18n'
import { pollClaude, pollCodex } from '../poller'
// Type only: the poller's types; its two functions above are the adapters' pollers (2.0 §3 A3 rule 2).
// The poller imports nothing of this module, so the value import above is no cycle.
import type { PollFn, PollOptions, PollResult } from '../poller'
import {
  codexStateFromTranscript, quotaFileFor, readClaudeJsonUtilization, readClaudeQuota, readCodexQuota,
  readStatuslineMirror,
} from '../quota'
// Type only, and deliberately so: `quotaSources` imports this module for real, so a value
// import back would be a runtime cycle. The types are erased, the cycle never exists.
import type {
  ClaudeSourceId, CodexSourceId, Reading, SourceExtras, SourceId, SourceInputs,
} from '../quotaSources'
import { Bucket, Cursor, QuotaState, Source } from '../types'

/** Everything the extension knows about one provider. */
export interface ProviderAdapter {
  id: Source
  /** The product as it is called on screen — "Claude Code", not "claude". */
  title: string
  /**
   * The provider in prose. Alerts say "Claude quota", not "Claude Code quota": the quota
   * belongs to the account, not to the editor integration that spends it.
   */
  name: string
  /** Terse status-bar prefix; `tokenPace.labels` overrides it. */
  shortLabel: string
  /**
   * The provider's own usage page — the only URLs this extension ever opens. 2.0 §3 B8: null when
   * there is none this extension may open (§0: no new host) — every view and the command skip it.
   */
  usagePageUrl: string | null
  /**
   * Directories to walk for transcripts, derived from the user's configured directories for
   * this provider (empty means: use the environment variable, else the default home).
   * Returned unnormalised — `discover.configureRoots` dedupes across the result.
   */
  roots(dirs: string[]): string[]
  /**
   * Whether a file below a root is one of this provider's transcripts — by its name, and (2.0 §3 A3
   * rule 7) by its path where the name alone does not say it. Asked by the walk, by the watchers'
   * events and by the scan of a file list alike, so no door lets in a file the walk would refuse.
   */
  matches(name: string, file: string): boolean
  /**
   * 2.1 §3 A1: whether a path is this provider's transcript by its layout alone, whatever roots are configured — the
   * snapshot's drop of a provider its build did not read (2.0 §0a.5, `Aggregator.fromSnapshot`) asks it of a read
   * position no configured root holds. Absent: the layout says nothing without a root (Claude Code's
   * `projects/<slug>/…`, Codex's `sessions/…/rollout-*.jsonl`) — such a read position is kept, as in 2.0.
   */
  layoutOwns?: (file: string) => boolean
  /** Whether a transcript path belongs to a subagent rather than the main session. */
  isSub(file: string): boolean
  /** Feeds one transcript line to the aggregator; true when it changed anything — tokens or an agent's record. */
  ingest(line: string, cur: Cursor, ctx: IngestContext, agg: Aggregator): boolean
  /**
   * Neutralises the derived cursor fields before a re-read from the start. Only providers
   * whose counters are cumulative have anything to undo here.
   */
  resetCursor(cur: Cursor): void
  /**
   * 2.0 §3 A1: the cache rule, once. true: the provider counts its cache reads inside `input`
   * (Codex); false: beside it (Claude). Fresh input and the cache hit ratio's denominator are
   * derived from this one fact — `freshInput` and `cacheHitParts` below — and every figure that
   * needs either (the aggregator's usage, the bar's composition line, the page's hit rate, the
   * price) asks them, never the provider's id.
   */
  cacheReadsInInput: boolean
  /** 2.0 §3 A1: whether the provider bills cache writes (Claude's 5 m and 1 h rates); false: no write is priced. */
  billsCacheWrite: boolean
  /** 2.0 §3 A1: whether server-tool counters (web search, per 1,000 calls) carry a price — Claude's alone today. */
  billsServerTools: boolean
  /** 2.0 §3 A1: the cache-economy card's counterfactual note — a sentence of the provider's own, in the reader's language. */
  cacheNote(): string
  /**
   * 2.0 §3 A3: whether the provider has a quota at all — sources to read, a card's windows, a bar
   * item, alerts, a history. Every loop that polls, reads, persists or alerts iterates `QUOTA_SOURCES`
   * (the providers with `quota`), never `SOURCES`.
   */
  quota: boolean
  /**
   * 2.0 §3 B6: the quota card's one sentence for a provider without a quota (`quota` false) — what it keeps and why no
   * limit, reset or pace is shown — in the reader's language; null for a provider with a quota.
   */
  noQuotaNote(): string | null
  /**
   * 2.0 §3 B4 rule 5: the provider's own deletion of its transcripts, as its quota card and the data quality say it — the
   * usage that rule keeps from Token Pace; null where no such sentence is stated.
   */
  retentionNote(): string | null
  /**
   * 2.1 §3 B1: Clear Stored Data's sentence about this provider deleting its own files by default — a key of its own, one
   * line of the warning (`storage.deleteWarning`, in registry order); null when the provider keeps them (Codex keeps its
   * rollouts). "By default": the provider's own setting may keep them longer, and Token Pace reads no such setting (§0a.3).
   */
  clearDataNote(): string | null
  /** The quota sources this provider can be read from, in the manifest's default order. */
  quotaSourceIds: readonly SourceId[]
  /** One reading of one source. Never merges sources — that rule lives in `quotaSources`. */
  readQuota(id: SourceId, inputs: SourceInputs, now: number): Reading
  /** 2.0 §3 A3 rule 2: our own fetch of the quota (`quotaSource: poll`, a forced fetch); absent = never polled. */
  poll?: (failCount: number, opts: PollOptions) => Promise<PollResult>
  /**
   * 2.0 §3 A3 rules 3 and 8: how our own fetch reaches the quota — what it needs first, and what the
   * problem view tells a reader to check. `endpoint`: the provider's usage endpoint with the CLI's stored
   * token (Claude: the request's user agent carries the CLI's version, asked once before the first
   * fetch; the reader signs in to the CLI). `appServer`: the provider's CLI asked through its app-server
   * (Codex: over the standing connection when there is one; `codex login` signs in; the binary must be
   * found). null: no fetch of our own.
   */
  pollVia: 'endpoint' | 'appServer' | null
  /**
   * 2.0 §3 A3 rule 3: the account marker the quota history is keyed by (`fingerprintFor`'s hint) —
   * never derived from a token. `last`: the reading `current()` picked last; `polled`: our own fetch's;
   * `identityHint`: the non-secret marker a source carried.
   */
  fingerprintHint(last: QuotaState | undefined, polled: QuotaState | undefined, identityHint: string | null): string | null
  /**
   * 2.0 §3 A3 rule 8: whether a request of this provider is one token event of its transcript rather than
   * one message (Codex: a turn can write several `token_count` events) — the tooltip's explanation says so.
   */
  requestsAreEvents: boolean
  /**
   * 2.0 §3 A3 rule 11: whether the provider has the status-line bridge's prompt cache — the quota card's
   * prompt-cache block, the cache watch, keep warm's quota guard (Claude).
   */
  hasPromptCache: boolean
  /**
   * 2.0 §3 A3 rule 11: whether the provider has the agent tables — subagents, workflow journals, run
   * records, the main sessions' records, the agent share of a window (Claude; §0: Claude Code only).
   */
  hasAgentTree: boolean
}

// ---------------------------------------------------------------------------
// Root discovery
// ---------------------------------------------------------------------------

/**
 * Both tools keep their data under the home directory — on Windows `~/.claude`
 * is `%USERPROFILE%\.claude`. Both also allow relocating that directory via an
 * environment variable; without honouring it a user would see zero tokens
 * forever, with no error to explain why.
 *
 * Caveat: the extension host only inherits variables that were set when VS Code
 * started — one set only in a shell profile does not reach here. Hence the
 * additional `tokenPace.claudeDir` / `tokenPace.codexDir` settings (since 2.0 also
 * `tokenPace.geminiDir`, below), which may name several directories: people move
 * between machines and keep old homes.
 */
function homesOf(envVar: string, fallback: string, overrides: string[]): string[] {
  const explicit = overrides.map((o) => o.trim()).filter((o) => o.length > 0)
  if (explicit.length) return explicit.map((o) => path.resolve(untilde(o)))
  const env = process.env[envVar]?.trim()
  return [env ? path.resolve(untilde(env)) : path.join(os.homedir(), fallback)]
}

/** Expand a leading "~" — people type it in settings. */
function untilde(p: string): string {
  return p === '~' || p.startsWith(`~${path.sep}`) || p.startsWith('~/')
    ? path.join(os.homedir(), p.slice(1))
    : p
}

function isDir(p: string): boolean {
  try { return fs.statSync(p).isDirectory() } catch { return false }
}

/**
 * 2.0 §3 B1 rule 1 (§0a.7, code fact 10): Gemini CLI's recording roots — `<D>/tmp` for each `.gemini` directory `D`.
 * `tokenPace.geminiDir` names `.gemini` directories (as `tokenPace.claudeDir` names `.claude` ones); without it, the
 * home Gemini CLI itself uses: `GEMINI_CLI_HOME` when set (a home — `.gemini` is appended, as the CLI's `homedir()`
 * does), else the user's home. With no setting, also the macOS Seatbelt runtime directory of that home,
 * `<home>/.cache/.gemini/tmp` (the CLI's `Storage.getGlobalRuntimeDir()` under `SANDBOX=sandbox-exec`), when it is
 * a directory. Returned resolved, never deduped here — `discover.configureRoots` dedupes.
 */
function geminiRootsOf(dirs: string[]): string[] {
  const explicit = dirs.map((d) => d.trim()).filter((d) => d.length > 0)
  if (explicit.length) return explicit.map((d) => path.join(path.resolve(untilde(d)), 'tmp'))
  const env = process.env.GEMINI_CLI_HOME?.trim()
  const home = env ? path.resolve(untilde(env)) : os.homedir()
  const out = [path.join(home, '.gemini', 'tmp')]
  const seatbelt = path.join(home, '.cache', '.gemini', 'tmp')
  if (isDir(seatbelt)) out.push(seatbelt)
  return out
}

/**
 * 2.0 §3 B1 rule 1 (code fact 11): whether a file is one of Gemini CLI's chat recordings — a name ending `.jsonl` whose
 * path below a root is `<id>/chats/<name>` (a main session's) or `<id>/chats/<dir>/<name>` (a subagent's, below its
 * parent session's id), and nothing else: not `logs.json`, `checkpoints/…`, `memory/…`, `<sessionId>/…`, not the
 * writer's own leftovers `*.jsonl.unreadable-<ms>` and `*.jsonl.tmp-<pid>` (their names do not end `.jsonl`), not a
 * legacy `session-*.json` (§3 B1 rule 5 — never read). Every Gemini root is a `tmp/` directory (`geminiRootsOf`), so
 * the path's own segments say where it lies below one — `tmp` four segments above a main session's name, five above a
 * subagent's; that it lies below a configured root is the walk's and `discover.transcriptSourceOf`'s part. The `<id>`
 * is never computed (a slug or a hash — both exist, fact 16).
 */
export function isGeminiChat(name: string, file: string): boolean {
  if (!name.endsWith('.jsonl') || path.basename(file) !== name) return false
  const parts = file.split(path.sep)
  const n = parts.length
  const at = (i: number): string => parts[n - i] ?? ''
  const main = at(2) === 'chats' && at(3) !== '' && at(4) === 'tmp'
  const sub = at(3) === 'chats' && at(2) !== '' && at(4) !== '' && at(5) === 'tmp'
  return main || sub
}

// ---------------------------------------------------------------------------
// Quota readings
// ---------------------------------------------------------------------------

function missing(source: Source): QuotaState {
  return {
    source, ok: false, fetchedAt: null, planType: null, windows: [],
    problem: 'No fetch of our own yet', problemKind: 'unknown',
  }
}

/** A provider's quota cache file: the caller's override (tests), else the configured path. */
function cacheFileOf(source: Source, inputs: SourceInputs): string {
  return inputs.cacheFiles?.[source] ?? quotaFileFor(source) ?? ''
}

function readClaude(id: ClaudeSourceId, inputs: SourceInputs, now: number): Reading {
  switch (id) {
    case 'cacheFile':
      return { id, state: readClaudeQuota(cacheFileOf('claude', inputs), now), identityHint: null }
    case 'statusline': {
      const r = readStatuslineMirror(inputs.mirrorFile)
      // The extras ride along even when the payload carried no rate limits at
      // all: a context window without a quota window is still a fact the bridge
      // observed, and dropping it would hide it behind an unrelated absence.
      const extras: SourceExtras = {
        context: r.context === null ? null : { ...r.context, fetchedAt: r.state.fetchedAt },
        cost: r.cost,
        // 1.8 A1: whose cache it is and whose prices a cold start would pay, beside the reading.
        promptCache: r.promptCache === null
          ? null
          : { ...r.promptCache, readAt: r.state.fetchedAt, sessionId: r.sessionId, model: r.model?.id ?? null },
        model: r.model,
      }
      return { id, state: r.state, identityHint: r.identityHint, extras }
    }
    case 'claudeJson': {
      const r = readClaudeJsonUtilization(inputs.claudeJsonFile, now)
      return { id, state: r.state, identityHint: r.identityHint }
    }
    case 'poll':
      return { id, state: inputs.polled.claude ?? missing('claude'), identityHint: null }
  }
}

function readCodex(id: CodexSourceId, inputs: SourceInputs, now: number): Reading {
  switch (id) {
    case 'cacheFile':
      return { id, state: readCodexQuota(cacheFileOf('codex', inputs), now), identityHint: null }
    case 'transcript':
      return { id, state: codexStateFromTranscript(inputs.transcript()), identityHint: null }
    case 'poll':
      return { id, state: inputs.polled.codex ?? missing('codex'), identityHint: null }
  }
}

// ---------------------------------------------------------------------------
// The adapters
// ---------------------------------------------------------------------------

const CLAUDE: ProviderAdapter = {
  id: 'claude',
  title: 'Claude Code',
  name: 'Claude',
  shortLabel: 'CC',
  usagePageUrl: 'https://claude.ai/settings/usage',
  roots(dirs) {
    const out: string[] = []
    for (const home of homesOf('CLAUDE_CONFIG_DIR', '.claude', dirs)) out.push(path.join(home, 'projects'))
    if (dirs.every((d) => !d.trim())) {
      // Some Claude Code builds keep their state under XDG config instead of ~/.claude.
      const xdg = path.join(os.homedir(), '.config', 'claude', 'projects')
      if (isDir(xdg)) out.push(xdg)
    }
    return out
  },
  matches: (n) => n.endsWith('.jsonl'),
  /** Subagent transcripts live under .../<sessionId>/subagents/... */
  isSub: (p) => p.includes(`${path.sep}subagents${path.sep}`),
  // A workflow run's journal sits beside its agents' transcripts and shares their suffix, but
  // its lines are the run's own record (an agent started, an agent's result) — not a transcript.
  ingest: (line, _cur, ctx, agg) => path.basename(ctx.file) === 'journal.jsonl'
    ? agg.addWorkflowJournalLine(line, ctx)
    : agg.addClaudeLine(line, ctx),
  // A re-read from the start needs no reset: message ids still in `pending` dedupe
  // themselves, the ones that left it are in the counted ids (`claudeSeen`, 2.1.2), and there
  // is no cumulative state to unwind.
  resetCursor: () => { /* nothing derived */ },
  // Claude reports cache reads beside the input, prices cache writes (5 m and 1 h) and web searches.
  cacheReadsInInput: false,
  billsCacheWrite: true,
  billsServerTools: true,
  cacheNote: () => t('counterfactual: cache reads at the input rate, minus what the writes cost'),
  quota: true,
  noQuotaNote: () => null,
  retentionNote: () => null,
  // 2.1 §3 B1: Claude Code's own `cleanupPeriodDays` (30 by default) deletes its transcripts — never read here (§0a.3).
  clearDataNote: () => t('Claude Code deletes its transcripts after 30 days by default, so usage history older than that is lost for good.'),
  quotaSourceIds: ['cacheFile', 'statusline', 'claudeJson', 'poll'],
  readQuota: (id, inputs, now) => readClaude(id as ClaudeSourceId, inputs, now),
  poll: (failCount, opts) => pollClaude(failCount, opts),
  pollVia: 'endpoint',
  // The hashed account uuid of `~/.claude.json` when a source carried it, else the plan type.
  fingerprintHint: (last, _polled, identityHint) => identityHint ?? last?.planType ?? null,
  requestsAreEvents: false,
  hasPromptCache: true,
  hasAgentTree: true,
}

const CODEX: ProviderAdapter = {
  id: 'codex',
  title: 'Codex',
  name: 'Codex',
  shortLabel: 'CDX',
  usagePageUrl: 'https://chatgpt.com/codex/settings/usage',
  roots(dirs) {
    const out: string[] = []
    for (const home of homesOf('CODEX_HOME', '.codex', dirs)) {
      out.push(path.join(home, 'sessions'))
      // Archived threads keep their rollouts; leaving them out would make usage vanish on archive.
      const archived = path.join(home, 'archived_sessions')
      if (isDir(archived)) out.push(archived)
    }
    return out
  },
  matches: (n) => n.startsWith('rollout-') && n.endsWith('.jsonl'),
  isSub: () => false,
  ingest: (line, cur, ctx, agg) => agg.addCodexLine(line, cur, ctx),
  /**
   * Before a re-read from the start the derived Codex fields must be neutral again — a stale
   * baseline would swallow every event of the rewritten file up to the old total.
   */
  resetCursor: (cur) => {
    cur.lastTotal = undefined
    cur.replayDone = false
    cur.startTs = undefined
    cur.forked = false
  },
  // Codex reports cached tokens inside `input_tokens` (Claude reports them apart), bills no cache
  // write and reports no server-tool counter.
  cacheReadsInInput: true,
  billsCacheWrite: false,
  billsServerTools: false,
  cacheNote: () => t('counterfactual: cache reads at the input rate (Codex bills no cache write)'),
  quota: true,
  noQuotaNote: () => null,
  retentionNote: () => null,
  // 2.1 §3 B1: Codex keeps its rollouts — no line of Clear Stored Data's warning names it.
  clearDataNote: () => null,
  quotaSourceIds: ['cacheFile', 'transcript', 'poll'],
  readQuota: (id, inputs, now) => readCodex(id as CodexSourceId, inputs, now),
  poll: (failCount, opts) => pollCodex(failCount, { binary: opts.codexBinary, connection: opts.codexConnection ?? null }),
  pollVia: 'appServer',
  // The plan type plus the set of limit ids — Codex carries no account marker.
  fingerprintHint: (last, polled) => {
    const st = last ?? polled
    const ids = [...new Set((st?.windows ?? []).map((w) => w.id.split(':')[0]))].sort()
    return `${st?.planType ?? 'unknown'}:${ids.join(',')}`
  },
  requestsAreEvents: true,
  hasPromptCache: false,
  hasAgentTree: false,
}

const GEMINI: ProviderAdapter = {
  id: 'gemini',
  title: 'Gemini CLI',
  name: 'Gemini',
  shortLabel: 'GEM',
  // 2.0 §3 B8: no usage page — §0 allows no new host.
  usagePageUrl: null,
  roots: (dirs) => geminiRootsOf(dirs),
  matches: (name, file) => isGeminiChat(name, file),
  // 2.1 §3 A1: a recording's own path says it is one (`tmp/<id>/chats/…`), below whichever `.gemini` directory it lies.
  layoutOwns: (file) => isGeminiChat(path.basename(file), file),
  /** A subagent's recording lies in `chats/<parentSessionId>/`, a main session's directly in `chats/` (code fact 10). */
  isSub: (file) => path.basename(path.dirname(file)) !== 'chats',
  ingest: (line, cur, ctx, agg) => agg.addGeminiLine(line, cur, ctx),
  // 2.0 §0a.6: nothing derived to undo — and `geminiSeen` is kept: a file the CLI rewrote (a new inode, read again from
  // its first byte) counts only the ids it never counted.
  resetCursor: () => { /* geminiSeen stays */ },
  // Gemini's `promptTokenCount` includes the cached content (Google's UsageMetadata reference), its implicit cache bills
  // no write, and no server-tool counter is priced per call.
  cacheReadsInInput: true,
  billsCacheWrite: false,
  billsServerTools: false,
  cacheNote: () => t('counterfactual: cache reads at the input rate (Gemini bills no cache write)'),
  // 2.0 §3 B6: Gemini CLI keeps no quota on disk and its plans count requests, not tokens — no source, no fetch.
  quota: false,
  noQuotaNote: () => t('Gemini CLI keeps no quota on this machine, and its plans count requests, not tokens — Token Pace shows no limit, no reset and no pace for it.'),
  // 2.0 §3 B4 rule 5: Gemini CLI's own `sessionRetention` setting (on, `maxAge` 30 days, by default) deletes its recordings.
  retentionNote: () => t('Gemini CLI deletes chat recordings after 30 days by default; usage Token Pace had not read before then is not counted.'),
  // 2.1 §3 B1: the same `sessionRetention`, said where stored data is cleared — what is lost, not what is counted.
  clearDataNote: () => t('Gemini CLI deletes its chat recordings after 30 days by default, so usage history older than that is lost for good.'),
  quotaSourceIds: [],
  readQuota: () => { throw new Error('Gemini CLI has no quota source') },
  pollVia: null,
  fingerprintHint: () => null,
  // A request is one recorded response (a message record with tokens), never an event of its own.
  requestsAreEvents: false,
  hasPromptCache: false,
  // §0: the Agents section is Claude Code's — a Gemini subagent's recording is a subagent's tokens, not a tree's agent.
  hasAgentTree: false,
}

/** Every provider, in the order the views list them. */
export const ADAPTERS: readonly ProviderAdapter[] = [CLAUDE, CODEX, GEMINI]

// 2.0 §3 A3: built from the list, so no object literal here names the ids either.
const BY_ID: Record<Source, ProviderAdapter> = tableOf((a) => a)

export function adapterFor(source: Source): ProviderAdapter {
  return BY_ID[source]
}

/**
 * The adapter for a source that is only *claimed* to be one — the id read back from a
 * snapshot on disk is plain text, and a hand-edited or foreign file can hold anything.
 * `adapterFor` is for ids the compiler has already vouched for; this one answers
 * `undefined` instead of handing out a dereference of nothing.
 */
export function maybeAdapterFor(source: string): ProviderAdapter | undefined {
  // Via the id list, not a plain lookup: `BY_ID` is a plain object, so `'toString'` would
  // otherwise come back as a function that is not an adapter at all.
  return isKnownSource(source) ? BY_ID[source] : undefined
}

// ---------------------------------------------------------------------------
// The cache rule (2.0 §3 A1)
// ---------------------------------------------------------------------------

/** The three facts of a provider's cache rule — what every figure of fresh input, hit rate and price reads. */
export type CacheRule = Pick<ProviderAdapter, 'cacheReadsInInput' | 'billsCacheWrite' | 'billsServerTools'>

/**
 * The rule for a source this build does not know — a bucket read back from a snapshot on disk can
 * carry any string as its source. The plain reading: the counters as recorded, cache reads beside
 * the input, every counter priced. Exactly what the figures gave such a bucket before 2.0 (each copy
 * of the rule tested for Codex and treated everything else as the plain case), so no figure moves.
 */
const PLAIN_CACHE_RULE: CacheRule = Object.freeze({ cacheReadsInInput: false, billsCacheWrite: true, billsServerTools: true })

/** The cache rule of a source — its adapter's, or the plain reading for an id this build does not know. */
export function cacheRuleOf(source: string): CacheRule {
  return maybeAdapterFor(source) ?? PLAIN_CACHE_RULE
}

/**
 * Fresh input: the input tokens that are not cache reads. The one definition — the aggregator's
 * usage figure, the bar, the page and the price all read it.
 *
 * Total on purpose. A bucket can come back from a snapshot on disk carrying any string as its
 * source, and every view sits behind a `try`: a throw here would blank the dashboard instead of
 * stating an absence. An unknown provider gets the plain reading (`cacheRuleOf`).
 */
export function freshInput(b: Bucket): number {
  return cacheRuleOf(b.source).cacheReadsInInput ? Math.max(0, b.input - b.cacheRead) : b.input
}

/**
 * Numerator and denominator of the cache hit rate, kept apart so several buckets can be
 * combined without averaging averages. A provider that counts cache reads inside its input has
 * the input as the denominator; one that counts them beside it, input plus cache reads — one
 * formula for both would be wrong for one of them.
 */
export function cacheHitParts(b: Bucket): { num: number; den: number } {
  return cacheRuleOf(b.source).cacheReadsInInput
    ? { num: b.cacheRead, den: b.input }
    : { num: b.cacheRead, den: b.input + b.cacheRead }
}

/** The provider ids, in registry order — read-only, because that order *is* the
 * display order and a caller that sorts in place would reorder every view at once. */
export const SOURCES: readonly Source[] = ADAPTERS.map((a) => a.id)

/** Whether a string names a provider this build knows. The guard for data read off disk. */
export function isKnownSource(v: unknown): v is Source {
  return typeof v === 'string' && SOURCES.includes(v as Source)
}

/**
 * 2.0 §3 A3: the providers with a quota, in registry order — what the quota manager polls, reads and
 * persists, what the alerts and the quota history know. `['claude', 'codex']`: Gemini CLI has none (§3 B6).
 */
export const QUOTA_SOURCES: readonly Source[] = SOURCES.filter((s) => adapterFor(s).quota)

/**
 * 2.0 §3 A3 rule 11: whether a source — a known id, or one read back off disk — has the agent tables.
 * A source this build does not know has none.
 */
export function sourceHasAgentTree(source: unknown): boolean {
  return typeof source === 'string' && maybeAdapterFor(source)?.hasAgentTree === true
}

/**
 * 2.1 §3 B2: whether a provider's quota can come from the Claude Code status line — its quota sources list `statusline`
 * (Claude Code's alone today). The quota card says it (`QuotaCard.statusLine`), so the page offers the status line only
 * where it can help, and asks no provider's id.
 */
export function hasStatusLineSource(source: Source): boolean {
  return adapterFor(source).quotaSourceIds.includes('statusline')
}

/** 2.0 §3 A3 rule 11: whether a source — a known id, or one read back off disk — has the status-line bridge's prompt cache. */
export function sourceHasPromptCache(source: unknown): boolean {
  return typeof source === 'string' && maybeAdapterFor(source)?.hasPromptCache === true
}

/**
 * 2.0 §3 A3 rule 2: our own fetch of one provider's quota — its adapter's poller. The quota manager
 * asks only the providers that have one; a provider without one is refused here as well.
 */
export const pollQuota: PollFn = (source, failCount, opts) => {
  const poll = adapterFor(source).poll
  return poll ? poll(failCount, opts) : Promise.reject(new Error('no poller'))
}

/** One field of every adapter as the `Record<Source, …>` table the views expect. */
export function tableOf<T>(pick: (a: ProviderAdapter) => T): Record<Source, T> {
  const out = {} as Record<Source, T>
  for (const a of ADAPTERS) out[a.id] = pick(a)
  return out
}

export const SOURCE_TITLE: Record<Source, string> = tableOf((a) => a.title)
export const PROVIDER_NAME: Record<Source, string> = tableOf((a) => a.name)
export const LABEL: Record<Source, string> = tableOf((a) => a.shortLabel)
/** 2.0 §3 B8: null for a provider without a usage page this extension may open. */
export const USAGE_PAGE: Record<Source, string | null> = tableOf((a) => a.usagePageUrl)
