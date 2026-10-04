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
 *
 * 2.1.2 C2 (audit A6-13): two modules, one registry. `./read` holds what the scan needs and the facts the views ask;
 * this module adds the host's side to the same objects — the usage page, the quota readers and the fetch — and is the
 * registry the extension imports. The scan worker imports `./read` alone, so its bundle carries no quota reader,
 * poller, credentials, app-server or URL.
 */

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
import { QuotaState, Source } from '../types'
import { CLAUDE_READ, CODEX_READ, GEMINI_READ, isKnownSource, ReadAdapter } from './read'

// The read side, as it is: every name below that this module does not declare again.
export * from './read'

/** 2.1.2 C2 (audit A6-13): the host's side of a provider — its usage page, its quota readers and its fetch. */
export interface HostSide {
  /**
   * The provider's own usage page — the only URLs this extension ever opens. 2.0 §3 B8: null when
   * there is none this extension may open (§0: no new host) — every view and the command skip it.
   */
  usagePageUrl: string | null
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
}

/** Everything the extension knows about one provider: the read side (`./read`) and the host's. */
export type ProviderAdapter = ReadAdapter & HostSide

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
// The adapters: the read side's objects, the host's side added to the same objects
// ---------------------------------------------------------------------------

const CLAUDE: ProviderAdapter = Object.assign(CLAUDE_READ, {
  usagePageUrl: 'https://claude.ai/settings/usage',
  readQuota: (id: SourceId, inputs: SourceInputs, now: number) => readClaude(id as ClaudeSourceId, inputs, now),
  poll: (failCount: number, opts: PollOptions) => pollClaude(failCount, opts),
  pollVia: 'endpoint' as const,
  // The hashed account uuid of `~/.claude.json` when a source carried it, else the plan type.
  fingerprintHint: (last: QuotaState | undefined, _polled: QuotaState | undefined, identityHint: string | null) => identityHint ?? last?.planType ?? null,
})

const CODEX: ProviderAdapter = Object.assign(CODEX_READ, {
  usagePageUrl: 'https://chatgpt.com/codex/settings/usage',
  readQuota: (id: SourceId, inputs: SourceInputs, now: number) => readCodex(id as CodexSourceId, inputs, now),
  poll: (failCount: number, opts: PollOptions) => pollCodex(failCount, { binary: opts.codexBinary, connection: opts.codexConnection ?? null }),
  pollVia: 'appServer' as const,
  // The plan type plus the set of limit ids — Codex carries no account marker.
  fingerprintHint: (last: QuotaState | undefined, polled: QuotaState | undefined) => {
    const st = last ?? polled
    const ids = [...new Set((st?.windows ?? []).map((w) => w.id.split(':')[0]))].sort()
    return `${st?.planType ?? 'unknown'}:${ids.join(',')}`
  },
})

const GEMINI: ProviderAdapter = Object.assign(GEMINI_READ, {
  // 2.0 §3 B8: no usage page — §0 allows no new host.
  usagePageUrl: null,
  readQuota: (): Reading => { throw new Error('Gemini CLI has no quota source') },
  pollVia: null,
  fingerprintHint: () => null,
})

/** Every provider, in the order the views list them — the read side's objects, the same order. */
export const ADAPTERS: readonly ProviderAdapter[] = [CLAUDE, CODEX, GEMINI]

const BY_ID: Record<Source, ProviderAdapter> = tableOf((a) => a)

export function adapterFor(source: Source): ProviderAdapter {
  return BY_ID[source]
}

/** As `./read`'s, with the host's side: the adapter for a source that is only claimed to be one, or `undefined`. */
export function maybeAdapterFor(source: string): ProviderAdapter | undefined {
  return isKnownSource(source) ? BY_ID[source] : undefined
}

/** One field of every adapter as the `Record<Source, …>` table the views expect. */
export function tableOf<T>(pick: (a: ProviderAdapter) => T): Record<Source, T> {
  const out = {} as Record<Source, T>
  for (const a of ADAPTERS) out[a.id] = pick(a)
  return out
}

/**
 * 2.0 §3 A3 rule 2: our own fetch of one provider's quota — its adapter's poller. The quota manager
 * asks only the providers that have one; a provider without one is refused here as well.
 */
export const pollQuota: PollFn = (source, failCount, opts) => {
  const poll = adapterFor(source).poll
  return poll ? poll(failCount, opts) : Promise.reject(new Error('no poller'))
}

/** 2.0 §3 B8: null for a provider without a usage page this extension may open. */
export const USAGE_PAGE: Record<Source, string | null> = tableOf((a) => a.usagePageUrl)
