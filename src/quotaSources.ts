// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The source cascade: which reading of a provider's quota wins.
 *
 * Every source answers the same question with a different age and a different
 * price. The rule is therefore the simplest honest one — the freshest complete
 * reading wins, ties go to the configured order — and fields are never merged
 * across sources: two readings can belong to two accounts, and a spliced state
 * would be a figure that never existed anywhere.
 */

import { adapterFor } from './adapters'
import { t } from './i18n'
import { StatuslineReading } from './quota'
import { CodexRateLimitsSnapshot, QUOTA_FUTURE_SLACK_MS, QuotaState, Source } from './types'

export type ClaudeSourceId = 'cacheFile' | 'statusline' | 'claudeJson' | 'poll'
export type CodexSourceId = 'cacheFile' | 'transcript' | 'poll'
export type SourceId = ClaudeSourceId | CodexSourceId
export type QuotaMode = 'auto' | 'poll' | 'cache'

export interface Candidate {
  id: string
  ok: boolean
  /** Age of the reading in seconds; null when the source never named a time. */
  ageSec: number | null
  problem?: string
}

export interface SourceInputs {
  /**
   * 2.0 §3 A3 rule 1: the configured source order of each provider (`tokenPace.claudeQuotaSources`,
   * `tokenPace.codexQuotaSources`) — a provider without an entry reads no source.
   */
  order: Partial<Record<Source, SourceId[]>>
  /** States this process fetched itself (origin poll or push). */
  polled: Partial<Record<Source, QuotaState>>
  transcript: () => CodexRateLimitsSnapshot[]
  mirrorFile: string
  claudeJsonFile: string
  /** Cache file overrides per provider; absent = the configured path (`quotaFileFor`). */
  cacheFiles?: Partial<Record<Source, string>>
  mode: QuotaMode
}

/**
 * The context window of ONE Claude Code session, as the status line reported it.
 *
 * Not an account figure and not comparable to a quota window: it describes the
 * conversation the bridge last wrote about, which is why it never enters a
 * `QuotaState` and carries its own timestamp — the mirror can be minutes older
 * than the reading that won the quota race.
 */
export interface ContextReading {
  used: number
  /** The model's window size, when the payload named one; null means no denominator. */
  size: number | null
  /** Null whenever `size` is null — with no denominator a view shows tokens only, no percent. */
  usedPct: number | null
  /** Epoch SECONDS of the status-line payload, as everywhere else in this module. */
  fetchedAt: number | null
}

/**
 * The prompt cache of ONE Claude Code session, as the status line reported it.
 *
 * The same rules as `ContextReading`: it is the bridge's reading and nothing else,
 * and it carries the payload's own time, because "expires in 3 m" is only a fact
 * relative to when the status line said so. Since 1.8 it also names whose cache it
 * is (`sessionId`), so the manager can keep one reading per session
 * (`QuotaManager.promptCacheReadings`) instead of only the latest mirror's.
 */
export interface PromptCacheReading {
  warm: boolean | null
  ttl: '5m' | '1h' | null
  /** Unix ms, as the payload stated it; null when it named none. */
  expiresAt: number | null
  /** A share of one (0.82), as reported; null when absent. */
  hitRatio: number | null
  /** Epoch SECONDS of the status-line payload, like `ContextReading.fetchedAt`. */
  readAt: number | null
  /** 1.8 A1: whose cache this is — the payload's `session_id`; null for a payload without one (before 2.1.x, or refused). */
  sessionId: string | null
  /** 1.8 A4: the tokens a cold next request re-caches, as Claude Code reports them; null when absent. */
  recacheIfCold: number | null
  /** 1.8 A4: the payload's `model.id` (read since 1.3 as `StatuslineReading.model.id`) — whose prices the cost line uses. */
  model: string | null
}

/**
 * What the status line knows beyond the quota windows.
 *
 * Only the `statusline` reading ever fills this in. It is deliberately kept
 * beside the state rather than inside it: merging it into a state that came from
 * another source would splice two readings — possibly two accounts — into one
 * figure that never existed anywhere.
 */
export interface SourceExtras {
  context: ContextReading | null
  cost: StatuslineReading['cost']
  promptCache: PromptCacheReading | null
  model: StatuslineReading['model']
}

export interface BestState {
  state: QuotaState
  candidates: Candidate[]
  /** Non-secret account marker of the winning source, when it carries one. */
  identityHint: string | null
  /** The status line's extras, whether or not it won; null when it was not read. */
  extras: SourceExtras | null
}

/** One source, read once. Produced by the provider adapter, ranked here. */
export interface Reading {
  id: SourceId
  state: QuotaState
  identityHint: string | null
  extras?: SourceExtras
}

function ageSec(state: QuotaState, now: number): number | null {
  const at = state.fetchedAt
  return typeof at === 'number' && Number.isFinite(at) ? now / 1000 - at : null
}

/**
 * Whether a source may be consulted at all.
 *
 * `cache` never asks our own poll — that is the whole point of the mode, and the
 * question is not even put. `auto` shows a poll result that already exists (a
 * forced fetch, a push) but never treats the poll as a standing source.
 */
function enabled(id: SourceId, mode: QuotaMode, polled: QuotaState | undefined): boolean {
  if (id !== 'poll') return true
  if (mode === 'cache') return false
  if (mode === 'auto') return polled !== undefined
  return true
}

/**
 * The best available state plus every candidate with its age.
 *
 * The candidate list is what the data-quality section shows ("cache file 3 min ·
 * claude.json 41 min · transcript 2 h"), so it also names the sources that
 * failed — an absent source is a stated absence, not a gap in the list.
 */
export function bestState(source: Source, inputs: SourceInputs, now: number): BestState {
  const adapter = adapterFor(source)
  // 2.0 §3 A3 rule 1: the provider's own order — never the other provider's by elimination.
  const order: readonly SourceId[] = inputs.order[source] ?? []
  const readings: Reading[] = []
  const candidates: Candidate[] = []
  for (const id of order) {
    if (!enabled(id, inputs.mode, inputs.polled[source])) continue
    const r = adapter.readQuota(id, inputs, now)
    readings.push(r)
    const c: Candidate = { id, ok: r.state.ok, ageSec: ageSec(r.state, now) }
    if (r.state.problem) c.problem = r.state.problem
    candidates.push(c)
  }

  let best: Reading | null = null
  let bestAt = Number.NEGATIVE_INFINITY
  for (const r of readings) {
    if (!r.state.ok) continue
    const at = typeof r.state.fetchedAt === 'number' && Number.isFinite(r.state.fetchedAt)
      ? r.state.fetchedAt
      : Number.NEGATIVE_INFINITY
    // 2.1.1 audit A2-4: a reading dated beyond the slack ahead of the clock is no candidate for the race — it would
    // win every one for as long as the skew lasts (a `fetched_at` in milliseconds: for good).
    if (at * 1000 > now + QUOTA_FUTURE_SLACK_MS) continue
    // Strictly greater: the configured order decides a tie, because the readings
    // are then equally current and the user said which they trust.
    if (best === null || at > bestAt) {
      best = r
      bestAt = at
    }
  }
  // The identity marker is not tied to the winner: only `~/.claude.json` carries
  // one, and the history fingerprint should use it whenever it is readable.
  const hint = (r: Reading[]) => r.map((x) => x.identityHint).find((h) => h !== null) ?? null
  // Same reasoning for the extras, and for the same reason they stay a field of
  // their own: they answer a different question (this session) than the state
  // (this account), so the winner of the quota race does not decide them.
  const extras = readings.map((r) => r.extras).find((e) => e !== undefined) ?? null
  if (best) return { state: best.state, candidates, identityHint: best.identityHint ?? hint(readings), extras }

  // Nothing worked: report the highest-ranked source's reason rather than the
  // last one tried, so the repair step matches what the user configured first.
  const first = readings[0]
  if (first) return { state: first.state, candidates, identityHint: hint(readings), extras }
  return {
    state: {
      source, ok: false, fetchedAt: null, planType: null, windows: [],
      problem: t('No quota source is enabled'), problemKind: 'quotaOff',
    },
    candidates,
    identityHint: null,
    extras: null,
  }
}
