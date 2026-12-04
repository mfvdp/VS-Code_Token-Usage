// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Parsers for every quota shape this build can read.
 *
 * All of them are transport independent: the same body arrives from an external
 * poller's cache file, from our own HTTP poll, from the Codex app-server, from
 * `~/.claude.json` or from the status-line bridge. Nothing here touches the
 * network, and nothing here invents a figure — a field we do not understand is
 * reported in `drift`, never silently dropped, and an implausible value is
 * discarded rather than clamped into something that looks trustworthy.
 */

import * as crypto from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { locale, t } from './i18n'
import {
  CodexRateLimitsSnapshot, ExtraUsage, ProblemKind, QuotaOrigin, QuotaState, QuotaWindow, Source,
  WindowKind,
} from './types'

/**
 * Quota figures do NOT come from the transcripts but from the cache of an
 * external poller (during development: two XFCE panel plugins). On a system
 * without such a poller — Windows, say — these files do not exist and the
 * extension shows `CC –`. The paths are therefore configurable.
 */
/**
 * 2.0 §3 A3 rule 2: the default cache file of every provider that has one, as a table by provider —
 * a provider without an entry has no cache file (and `quotaFileFor` answers null for it). A table
 * here, not the registry's `tableOf`: the registry imports this module's readers, so asking it back
 * at load time would be a cycle.
 */
const DEFAULT_QUOTA_FILES: Readonly<Partial<Record<Source, string>>> = Object.freeze({
  claude: path.join(os.homedir(), '.cache', 'claude-usage', 'state.json'),
  codex: path.join(os.homedir(), '.cache', 'codex-usage', 'state.json'),
})

/** The configured cache files — `configureQuotaFiles` sets them, `quotaFileFor` reads them. */
let QUOTA_FILES: Partial<Record<Source, string>> = { ...DEFAULT_QUOTA_FILES }

const DAY_MS = 86_400_000
/** A reset further away than this is not a window, it is a parsing accident. */
const FAR_RESET_MS = 400 * DAY_MS
/** Percent may overflow (credits keep a window running past 100), but not by orders of magnitude. */
const MAX_PLAUSIBLE_PERCENT = 200
/** The drift list is a hint for the maintainer, not a dump — keep it readable. */
const MAX_DRIFT = 40
/** A plan name longer than this is not a plan name; it is refused, never cut. */
const MAX_PLAN_NAME = 40
/** Guards the walker against pathological input; real bodies are far below both. */
const WALK_MAX_DEPTH = 8
const WALK_MAX_LEAVES = 400
/** `cachedUsageUtilization` older than this says nothing about the current window. */
export const CLAUDE_JSON_MAX_AGE_MS = 24 * 60 * 60 * 1000
/** Version of the external cache file this build writes (docs/quota-cache-format.md). */
export const CACHE_SCHEMA_VERSION = 1

function untilde(p: string): string {
  return p === '~' || p.startsWith(`~${path.sep}`) || p.startsWith('~/')
    ? path.join(os.homedir(), p.slice(1))
    : p
}

/**
 * The cache file of each provider that has one: the setting when it names a path (trimmed, `~`
 * expanded), else the default. A provider the table has no default for gets no file.
 */
export function configureQuotaFiles(files: Partial<Record<Source, string | undefined>> = {}): void {
  const next: Partial<Record<Source, string>> = {}
  for (const [source, fallback] of Object.entries(DEFAULT_QUOTA_FILES) as Array<[Source, string]>) {
    const set = files[source]
    next[source] = set?.trim() ? path.resolve(untilde(set)) : fallback
  }
  QUOTA_FILES = next
}

/** The configured cache file of a provider; null for one without a cache file. */
export function quotaFileFor(source: Source): string | null {
  return Object.prototype.hasOwnProperty.call(QUOTA_FILES, source) ? QUOTA_FILES[source] ?? null : null
}

// ------------------------------------------------------------------ helpers

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null
}

/** First defined value among several spellings — providers mix camelCase and snake_case. */
function pick(o: any, ...keys: string[]): unknown {
  if (!o || typeof o !== 'object') return undefined
  for (const k of keys) {
    if (o[k] !== undefined && o[k] !== null) return o[k]
  }
  return undefined
}

/**
 * A plan name exactly as the provider spelled it — display only.
 *
 * No limit, no denominator and no forecast is ever derived from it: the name of
 * a plan says nothing this build could verify, and a plan table would be an
 * invented denominator. Some providers nest the name in an object, so that shape
 * is accepted too; an implausibly long value is refused rather than truncated,
 * because a cut-off plan name would be a figure we made up.
 */
function planLabel(v: unknown): string | null {
  let s: string | null = null
  if (typeof v === 'string') s = v.trim()
  else if (v && typeof v === 'object') {
    const inner = pick(v as any, 'name', 'display_name', 'displayName', 'type')
    if (typeof inner === 'string') s = inner.trim()
  }
  if (s === null || s === '') return null
  return s.length <= MAX_PLAN_NAME ? s : null
}

/**
 * Reset times arrive as epoch seconds (Codex, status line) or already in
 * milliseconds. 1e11 is the only threshold that separates them for any date
 * this software can meaningfully see (1e11 s is the year 5138).
 */
function resetMs(v: unknown): number | null {
  const n = num(v)
  if (n === null || n <= 0) return null
  return n < 1e11 ? Math.round(n * 1000) : Math.round(n)
}

function isoMs(v: unknown): number | null {
  const s = str(v)
  if (!s) return null
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : null
}

function plausiblePercent(p: number): boolean {
  return Number.isFinite(p) && p >= 0 && p <= MAX_PLAUSIBLE_PERCENT
}

/** "Claude Opus 4.6" -> "claude-opus-4-6": the stable third segment of a scoped window key. */
function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/** "GPT-5.3-Codex-Spark" -> "Spark". For the status bar, where space is tight. */
function shortModel(name: string): string {
  const parts = name.split(/[-_\s]+/).filter(Boolean)
  return parts[parts.length - 1] || name
}

function windowLabel(minutes: number | null): string {
  if (!minutes) return '?'
  if (minutes % 1440 === 0) return `${minutes / 1440} d`
  if (minutes % 60 === 0) return `${minutes / 60} h`
  return `${minutes} min`
}

function human(kind: string): string {
  return kind.replace(/_/g, ' ').trim() || 'unknown'
}

function labelFor(id: string): string {
  switch (id) {
    case 'five_hour': return '5 h'
    case 'seven_day': return '7 d'
    case 'seven_day_opus': return '7 d Opus'
    case 'seven_day_sonnet': return '7 d Sonnet'
    case 'seven_day_cowork': return '7 d Cowork'
    case 'seven_day_oauth_apps': return '7 d Apps'
    default: return human(id)
  }
}

/** Title case of a top-level suffix ("oauth_apps" -> "Oauth apps") — the only name we have there. */
function titleOf(suffix: string): string {
  const s = human(suffix)
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function sha8(v: string): string {
  return crypto.createHash('sha256').update(v).digest('hex').slice(0, 8)
}

function problemState(
  source: Source, kind: ProblemKind, problem: string, fetchedAt: number | null = null,
): QuotaState {
  return { source, ok: false, fetchedAt, planType: null, windows: [], problem, problemKind: kind }
}

// -------------------------------------------------------------- drift scan

/**
 * Every numeric leaf of the response, by path.
 *
 * The drift list is the promise that unknown fields are reported instead of
 * silently filtered: whatever the provider adds shows up in the data-quality
 * section by name, so a schema change is visible before it becomes a wrong
 * number.
 */
function numericLeaves(v: unknown, prefix: string, out: string[], depth = 0): void {
  if (out.length >= WALK_MAX_LEAVES || depth > WALK_MAX_DEPTH) return
  if (typeof v === 'number') {
    if (prefix) out.push(prefix)
    return
  }
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length && out.length < WALK_MAX_LEAVES; i++) {
      numericLeaves(v[i], `${prefix}[${i}]`, out, depth + 1)
    }
    return
  }
  if (v && typeof v === 'object') {
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (out.length >= WALK_MAX_LEAVES) return
      numericLeaves(val, prefix ? `${prefix}.${k}` : k, out, depth + 1)
    }
  }
}

/**
 * Notes first: they name a value we rejected, which matters more than a field we
 * merely do not render yet. Both groups are sorted, the whole list is capped.
 */
function driftOf(body: unknown, consumed: Set<string>, notes: string[]): string[] {
  const leaves: string[] = []
  numericLeaves(body, '', leaves)
  const rest = leaves.filter((p) => !consumed.has(p)).sort()
  return [...[...notes].sort(), ...rest].slice(0, MAX_DRIFT)
}

// ------------------------------------------------------------------ Claude

/**
 * Anthropic reports the spent amount in minor units, with `decimal_places`
 * saying how many to shift. Treating it as a plain number would inflate the
 * figure by a factor of 100.
 */
function claudeExtra(e: any, consumed: Set<string>, at = 'extra_usage'): ExtraUsage | undefined {
  if (!e || typeof e !== 'object') return undefined
  for (const k of ['decimal_places', 'utilization', 'used_credits', 'monthly_limit']) consumed.add(`${at}.${k}`)
  const dp = num(e.decimal_places) ?? 0
  const scale = (v: number | null) => (v === null ? null : v / 10 ** dp)
  return {
    enabled: e.is_enabled === true,
    utilization: num(e.utilization),
    used: scale(num(e.used_credits)),
    limit: scale(num(e.monthly_limit)),
    currency: str(e.currency),
    balance: null,
    unlimited: false,
    spendLimitReached: e.spend_limit_reached === true,
    reason:
      str(e.disabled_reason)
      ?? (e.user_disabled === true
        ? 'switched off'
        : e.credits_ever_enabled === false
          ? 'never enabled'
          : null),
  }
}

function claudeKind(kindRaw: string, group: string | null): WindowKind {
  if (kindRaw === 'session' || group === 'session') return 'session'
  if (group === 'weekly' || kindRaw.startsWith('weekly')) return 'weekly'
  return 'other'
}

/**
 * `limits[]` is the complete list: it also carries the model-scoped windows
 * (kind "weekly_scoped" with scope.model.display_name) that do not appear in the
 * top-level fields at all. Those fields serve only as a fallback.
 */
function fromLimits(
  body: any, consumed: Set<string>, notes: string[], ref: number,
): QuotaWindow[] | null {
  if (!Array.isArray(body?.limits) || body.limits.length === 0) return null
  const out: QuotaWindow[] = []
  for (let i = 0; i < body.limits.length; i++) {
    const l = body.limits[i]
    const at = `limits[${i}]`
    if (!l || typeof l !== 'object') continue
    consumed.add(`${at}.percent`)
    // A missing percent is a limit the provider did not report; a present but
    // impossible one is a value we refuse — and say so.
    if (typeof l.percent !== 'number') continue
    const percent: number = l.percent
    if (!plausiblePercent(percent)) {
      notes.push(`${at}.percent: implausible percent`)
      continue
    }
    const kindRaw = str(l.kind) ?? 'unknown'
    const group = str(l.group)
    // Only the two documented lengths are known; anything else gets no denominator,
    // and therefore no pace and no forecast.
    const minutes = kindRaw === 'session' ? 300 : group === 'weekly' ? 10080 : null
    const model = str(l.scope?.model?.display_name)
    const resetsAt = isoMs(l.resets_at)
    if (resetsAt !== null && Math.abs(resetsAt - ref) > FAR_RESET_MS) {
      notes.push(`${at}.resets_at: implausible reset time (over 400 days out)`)
    }
    const wl = minutes === null ? human(kindRaw) : windowLabel(minutes)
    const short = minutes === null ? human(kindRaw) : wl.replace(' ', '')
    out.push({
      id: `${kindRaw}:${minutes ?? 'na'}${model ? `:${slug(model)}` : ''}`,
      kind: claudeKind(kindRaw, group),
      label: model ? `${wl} · ${model}` : wl,
      shortLabel: model ? `${shortModel(model)} ${short}` : short,
      model,
      percent,
      resetsAt,
      windowMinutes: minutes,
      // "critical" alone is a warning level; only together with a full window is it
      // the provider saying the limit is actually reached.
      limitReached: str(l.severity) === 'critical' && percent >= 100,
      unlimited: false,
    })
  }
  return out.length ? out : null
}

/** Fallback for bodies without `limits[]`: the named top-level buckets. */
function fromTopLevel(body: any, notes: string[], ref: number): QuotaWindow[] {
  const out: QuotaWindow[] = []
  for (const [id, v] of Object.entries<any>(body ?? {})) {
    if (!v || typeof v !== 'object' || typeof v.utilization !== 'number') continue
    // Internal code names (nimbus_quill, cinder_cove, juniper_tide …) sit at 0
    // throughout and would only lengthen the list.
    if (id !== 'five_hour' && !id.startsWith('seven_day')) continue
    const percent = v.utilization as number
    if (!plausiblePercent(percent)) {
      notes.push(`${id}.utilization: implausible percent`)
      continue
    }
    const minutes = id === 'five_hour' ? 300 : 10080
    const suffix = id === 'five_hour' || id === 'seven_day' ? null : id.slice('seven_day_'.length)
    const model = suffix ? titleOf(suffix) : null
    const resetsAt = isoMs(v.resets_at)
    if (resetsAt !== null && Math.abs(resetsAt - ref) > FAR_RESET_MS) {
      notes.push(`${id}.resets_at: implausible reset time (over 400 days out)`)
    }
    const kindRaw = id === 'five_hour' ? 'session' : suffix ? 'weekly_scoped' : 'weekly_all'
    // The status bar shows only `shortLabel`, so a scoped week has to carry its model here
    // as well — otherwise seven_day, seven_day_opus and seven_day_sonnet all read "7d".
    const short = windowLabel(minutes).replace(' ', '')
    out.push({
      id: `${kindRaw}:${minutes}${suffix ? `:${slug(suffix)}` : ''}`,
      kind: kindRaw === 'session' ? 'session' : 'weekly',
      label: labelFor(id),
      shortLabel: model ? `${shortModel(model)} ${short}` : short,
      model,
      percent,
      resetsAt,
      windowMinutes: minutes,
      limitReached: false,
      unlimited: false,
    })
  }
  return out
}

/**
 * The utilization of every top-level bucket counts as read, including the
 * internal code names we deliberately do not show: their zero is not news, and
 * listing them as drift every single time would bury the fields that matter.
 */
function markBuckets(body: any, consumed: Set<string>): void {
  if (!body || typeof body !== 'object') return
  for (const [id, v] of Object.entries<any>(body)) {
    if (v && typeof v === 'object' && typeof v.utilization === 'number') consumed.add(`${id}.utilization`)
  }
}

function sortClaude(windows: QuotaWindow[]): QuotaWindow[] {
  return windows.sort(
    (a, b) =>
      (a.windowMinutes ?? 1e9) - (b.windowMinutes ?? 1e9)
      || Number(a.model !== null) - Number(b.model !== null)
      || a.label.localeCompare(b.label, 'en'),
  )
}

/**
 * Builds the state from an already-parsed API response — shared by the cache
 * file, our own poll, `~/.claude.json` and the status-line bridge.
 */
export function claudeStateFromBody(
  body: any, fetchedAt: number | null, origin?: QuotaOrigin,
): QuotaState {
  const consumed = new Set<string>()
  const notes: string[] = []
  const ref = fetchedAt !== null && Number.isFinite(fetchedAt) ? fetchedAt * 1000 : Date.now()
  const windows = sortClaude(fromLimits(body, consumed, notes, ref) ?? fromTopLevel(body, notes, ref))
  markBuckets(body, consumed)
  const extra = claudeExtra(body?.extra_usage, consumed)
  const drift = driftOf(body, consumed, notes)
  const state: QuotaState = {
    source: 'claude',
    ok: windows.length > 0,
    fetchedAt,
    // No Claude response seen so far names the plan; the field is read anyway so
    // that one which does is shown instead of dropped. Deliberately NOT marked
    // as consumed: a plan arriving as a number is drift, not a name.
    planType: planLabel(pick(body, 'plan_type', 'subscription_type', 'planType')),
    windows,
    extra,
  }
  if (origin) state.origin = origin
  if (drift.length) state.drift = drift
  if (!state.ok) {
    state.problem = t('Response contained no quota windows')
    state.problemKind = 'empty'
  }
  return state
}

// ------------------------------------------------------------------- Codex

/** OpenAI reports a prepaid balance rather than a monthly allowance. */
function codexExtra(c: any, resetCredits: any, consumed: Set<string>): ExtraUsage | undefined {
  if (!c || typeof c !== 'object') return undefined
  for (const k of ['balance']) {
    consumed.add(`rateLimits.credits.${k}`)
    consumed.add(`rate_limits.credits.${k}`)
  }
  consumed.add('rateLimitResetCredits.availableCount')
  consumed.add('rate_limit_reset_credits.available_count')
  const available = num(pick(resetCredits, 'availableCount', 'available_count'))
  const balance = pick(c, 'balance')
  return {
    enabled: pick(c, 'hasCredits', 'has_credits') === true || c.unlimited === true,
    utilization: null,
    used: null,
    limit: null,
    currency: null,
    balance: typeof balance === 'string' ? balance : balance != null ? String(balance) : null,
    unlimited: c.unlimited === true,
    spendLimitReached: false,
    reason: available !== null && available > 0 ? `${available} reset credit(s) available` : null,
  }
}

/**
 * Whether the provider itself says a limit is hit.
 *
 * `rate_limit_reached_type` sometimes names the limit or the slot it refers to;
 * only then is the flag narrowed, because marking every window as blocked on a
 * value we do not understand would be an invented state.
 */
function reachedMarker(o: any): string | null {
  const t = pick(o, 'rateLimitReachedType', 'rate_limit_reached_type')
  if (typeof t === 'string' && t && t !== 'none') return t
  if (t === true) return '*'
  if (pick(o, 'spendControlReached', 'spend_control_reached') === true) return '*'
  if (pick(o, 'limitReached', 'limit_reached') === true) return '*'
  return null
}

function codexWindowKind(minutes: number | null): WindowKind {
  if (minutes === null) return 'other'
  if (minutes <= 1440) return 'session'
  if (minutes <= 10080) return 'weekly'
  return 'other'
}

function codexWindow(
  limitId: string, name: string | null, slot: 'primary' | 'secondary', w: any,
  reached: string | null, notes: string[], at: string,
): QuotaWindow | null {
  const raw = pick(w, 'usedPercent', 'used_percent')
  if (typeof raw !== 'number') return null
  const percent: number = raw
  if (!plausiblePercent(percent)) {
    notes.push(`${at}.usedPercent: implausible percent`)
    return null
  }
  const minutes = num(pick(w, 'windowDurationMins', 'window_duration_mins', 'windowMinutes', 'window_minutes'))
  const label = windowLabel(minutes)
  const short = label.replace(' ', '')
  const display = name ?? limitId
  const hit = reached !== null
    && (reached === '*' || reached === limitId || reached === slot || reached === display)
  return {
    id: `${limitId}:${minutes ?? slot}`,
    kind: codexWindowKind(minutes),
    label: limitId === 'codex' ? label : `${display} ${label}`,
    shortLabel: limitId === 'codex' ? short : `${shortModel(display)} ${short}`,
    // Codex names the limit, not a model; a scoped window would need a model field
    // the provider does not send.
    model: null,
    percent,
    resetsAt: resetMs(pick(w, 'resetsAt', 'resets_at')),
    windowMinutes: minutes,
    limitReached: hit,
    // Codex windows always have a limit; only the credits can be unlimited.
    unlimited: false,
  }
}

/** Main quota first, model-specific buckets after; each by window length. */
function codexWindowOrder(a: QuotaWindow, b: QuotaWindow): number {
  const am = a.id.startsWith('codex:') ? 0 : 1
  const bm = b.id.startsWith('codex:') ? 0 : 1
  return am - bm || (a.windowMinutes ?? 1e9) - (b.windowMinutes ?? 1e9)
}

/**
 * 2.1.3 F1 (review R5-7): the body of an app-server push in the read's shape. Codex's `account/rateLimits/updated` is
 * "Sparse rolling rate-limit update" — `{ rateLimits: { limitId, primary, secondary, credits, planType, … } }`, one
 * limit's snapshot and no `rateLimitsByLimitId` (codex-rs app-server protocol, AccountRateLimitsUpdatedNotification).
 * Such a push is wrapped as `{ rateLimitsByLimitId: { [limitId ?? 'codex']: … } }`, its credits and plan type left
 * where a read has them; `sparse` says it was. A push that already has the read's shape, or no rate limits, is
 * returned as it is.
 */
export function codexPushBody(params: unknown): { body: unknown; sparse: boolean } {
  if (params === null || typeof params !== 'object' || Array.isArray(params)) return { body: params, sparse: false }
  const p = params as Record<string, unknown>
  if (pick(p, 'rateLimitsByLimitId', 'rate_limits_by_limit_id') !== undefined) return { body: params, sparse: false }
  const rl = pick(p, 'rateLimits', 'rate_limits')
  if (rl === null || typeof rl !== 'object' || Array.isArray(rl)) return { body: params, sparse: false }
  const { credits, planType, plan_type: planTypeSnake, ...limit } = rl as Record<string, unknown>
  const limitId = str(pick(limit, 'limitId', 'limit_id')) ?? 'codex'
  const { rateLimits: _camel, rate_limits: _snake, ...rest } = p
  return {
    body: { ...rest, rateLimits: { credits, planType, plan_type: planTypeSnake }, rateLimitsByLimitId: { [limitId]: limit } },
    sparse: true,
  }
}

/**
 * 2.1.3 F1 (review R5-7): a sparse push merged into the reading before it, as the protocol asks ("Clients should merge
 * available values into the most recent `account/rateLimits/read` response or refetch that snapshot"): the pushed
 * windows replace the ones of the same id, every other window of the last reading — another limit id's, a slot the
 * push left out — stays; the credits and the plan type stay where the push has none. Without a usable last Codex
 * reading the push stands alone.
 */
export function mergeCodexPush(pushed: QuotaState, last: QuotaState | null | undefined): QuotaState {
  // `last` is the Codex reading before it (the manager's own, by provider), never another provider's.
  if (!last || !last.ok) return pushed
  const ids = new Set(pushed.windows.map((w) => w.id))
  const windows = [...pushed.windows, ...last.windows.filter((w) => !ids.has(w.id))].sort(codexWindowOrder)
  const merged: QuotaState = { ...pushed, windows, planType: pushed.planType ?? last.planType ?? null }
  const extra = pushed.extra ?? last.extra
  if (extra !== undefined) merged.extra = extra
  return merged
}

export function codexStateFromBody(
  body: any, fetchedAt: number | null, origin?: QuotaOrigin,
): QuotaState {
  const consumed = new Set<string>()
  const notes: string[] = []
  const windows: QuotaWindow[] = []
  const byIdKey = body?.rateLimitsByLimitId ? 'rateLimitsByLimitId' : 'rate_limits_by_limit_id'
  const byId = pick(body, 'rateLimitsByLimitId', 'rate_limits_by_limit_id')
  const rateLimits = pick(body, 'rateLimits', 'rate_limits') as any
  const globalReached = reachedMarker(rateLimits) ?? reachedMarker(body)
  if (byId && typeof byId === 'object') {
    for (const [key, v] of Object.entries<any>(byId as Record<string, any>)) {
      const limitId = str(pick(v, 'limitId', 'limit_id')) ?? key
      const name = str(pick(v, 'limitName', 'limit_name'))
      const reached = reachedMarker(v) ?? globalReached
      // Key on window length, not primary/secondary — which slot is used varies
      // with the plan, and secondary is often null.
      for (const slot of ['primary', 'secondary'] as const) {
        const w = v?.[slot]
        if (!w || typeof w !== 'object') continue
        const at = `${byIdKey}.${key}.${slot}`
        for (const k of ['usedPercent', 'used_percent', 'windowDurationMins', 'window_duration_mins',
          'windowMinutes', 'window_minutes', 'resetsAt', 'resets_at']) {
          consumed.add(`${at}.${k}`)
        }
        const win = codexWindow(limitId, name, slot, w, reached, notes, at)
        if (win) windows.push(win)
      }
    }
  }
  // Main quota first, model-specific buckets after.
  windows.sort(codexWindowOrder)
  const extra = codexExtra(pick(rateLimits, 'credits'), pick(body, 'rateLimitResetCredits', 'rate_limit_reset_credits'), consumed)
  const drift = driftOf(body, consumed, notes)
  const state: QuotaState = {
    source: 'codex',
    ok: windows.length > 0,
    fetchedAt,
    planType: str(pick(rateLimits, 'planType', 'plan_type')),
    windows,
    extra,
  }
  if (origin) state.origin = origin
  if (drift.length) state.drift = drift
  if (!state.ok) {
    state.problem = t('Response contained no quota windows')
    state.problemKind = 'empty'
  }
  return state
}

/**
 * The network-free Codex source: the `rate_limits` block Codex writes into its
 * own transcripts. The newest snapshot per limit id wins — older lines describe
 * a window that has moved on.
 */
export function codexStateFromTranscript(snaps: CodexRateLimitsSnapshot[]): QuotaState {
  const newest = new Map<string, CodexRateLimitsSnapshot>()
  for (const s of snaps ?? []) {
    if (!s || typeof s.limitId !== 'string' || !s.limitId) continue
    if (typeof s.t !== 'number' || !Number.isFinite(s.t)) continue
    const prev = newest.get(s.limitId)
    if (!prev || s.t > prev.t) newest.set(s.limitId, s)
  }
  const windows: QuotaWindow[] = []
  let at = 0
  let planType: string | null = null
  let credits: CodexRateLimitsSnapshot['credits'] = null
  for (const s of newest.values()) {
    at = Math.max(at, s.t)
    if (s.planType) planType = s.planType
    if (s.credits) credits = s.credits
    for (const slot of ['primary', 'secondary'] as const) {
      const w = s[slot]
      if (!w) continue
      const percent = num(w.usedPercent)
      if (percent === null || !plausiblePercent(percent)) continue
      const minutes = num(w.windowMinutes)
      const label = windowLabel(minutes)
      const short = label.replace(' ', '')
      const display = s.limitName ?? s.limitId
      windows.push({
        id: `${s.limitId}:${minutes ?? slot}`,
        kind: codexWindowKind(minutes),
        label: s.limitId === 'codex' ? label : `${display} ${label}`,
        shortLabel: s.limitId === 'codex' ? short : `${shortModel(display)} ${short}`,
        model: null,
        percent,
        resetsAt: resetMs(w.resetsAt),
        windowMinutes: minutes,
        limitReached: s.limitReached === true,
        unlimited: false,
      })
    }
  }
  windows.sort((a, b) => {
    const am = a.id.startsWith('codex:') ? 0 : 1
    const bm = b.id.startsWith('codex:') ? 0 : 1
    return am - bm || (a.windowMinutes ?? 1e9) - (b.windowMinutes ?? 1e9)
  })
  if (windows.length === 0) {
    return problemState('codex', 'empty', t('No rate limits in the transcripts yet'))
  }
  return {
    source: 'codex',
    ok: true,
    origin: 'transcript',
    fetchedAt: Math.round(at / 1000),
    planType,
    windows,
    extra: credits
      ? {
        enabled: credits.hasCredits === true || credits.unlimited === true,
        utilization: null, used: null, limit: null, currency: null,
        balance: credits.balance, unlimited: credits.unlimited === true,
        spendLimitReached: false, reason: null,
      }
      : undefined,
  }
}

// -------------------------------------------------------------- cache files

interface CacheFile {
  outer: any
  body: any
}

/** The cache holds the response either as an object or as an embedded JSON string. */
function readCacheFile(file: string): CacheFile | null {
  let txt: string
  try { txt = fs.readFileSync(file, 'utf8') } catch { return null }
  let outer: any
  try { outer = JSON.parse(txt) } catch { return null }
  let body: any = null
  if (typeof outer?.body === 'string') {
    try { body = JSON.parse(outer.body) } catch { body = null }
  } else if (outer?.body && typeof outer.body === 'object') {
    body = outer.body
  }
  return { outer, body }
}

/**
 * The shared envelope check of both cache files.
 *
 * `blocked_until` is the external poller saying it is pausing after failures —
 * its `fetched_at` stands still while it does, so without this check the display
 * would age silently instead of naming the pause.
 */
function cacheEnvelope(source: Source, file: string, now: number): QuotaState | CacheFile {
  const r = readCacheFile(file)
  if (!r) return problemState(source, 'noFile', t('No quota file at {0}', file))
  const fetchedAt = num(r.outer?.fetched_at)
  const version = num(r.outer?.schema_version) ?? 0
  if (version > CACHE_SCHEMA_VERSION) {
    return problemState(source, 'unknown',
      t('Cache file schema_version {0} is newer than this build reads', version), fetchedAt)
  }
  const blockedUntil = num(r.outer?.blocked_until) ?? 0
  if (blockedUntil > now / 1000) {
    return problemState(source, 'paused',
      t('Poller paused until {0}', new Date(blockedUntil * 1000).toLocaleTimeString(locale())), fetchedAt)
  }
  if (!r.body) {
    return problemState(source, 'empty',
      t('Empty response (fail_count {0})', String(r.outer?.fail_count ?? '?')), fetchedAt)
  }
  return r
}

function isState(v: QuotaState | CacheFile): v is QuotaState {
  return (v as QuotaState).source !== undefined
}

export function readClaudeQuota(file: string = quotaFileFor('claude') ?? '', now = Date.now()): QuotaState {
  const r = cacheEnvelope('claude', file, now)
  if (isState(r)) return r
  const state = claudeStateFromBody(r.body, num(r.outer?.fetched_at), 'cache')
  // A provider that answered with an error block delivered half the picture; that
  // is a marked partial reading, not a complete one.
  if (r.outer?.providers_error) state.partial = true
  return state
}

export function readCodexQuota(file: string = quotaFileFor('codex') ?? '', now = Date.now()): QuotaState {
  const r = cacheEnvelope('codex', file, now)
  if (isState(r)) return r
  const state = codexStateFromBody(r.body, num(r.outer?.fetched_at), 'cache')
  if (r.outer?.providers_error) state.partial = true
  return state
}

/**
 * Writes the external cache file in the documented format (docs/quota-cache-format.md).
 *
 * Never overwrites a file that is newer than our own reading: other writers —
 * the XFCE poller, a second editor — must win over a stale value of ours, or the
 * two would ping-pong. Returns whether the file was written.
 */
export function writeQuotaCacheFile(
  file: string, source: Source, body: unknown, fetchedAtSec: number, writer: string,
): boolean {
  const existing = readCacheFile(file)
  const theirs = num(existing?.outer?.fetched_at)
  if (theirs !== null && theirs >= fetchedAtSec) return false
  const payload = {
    schema_version: CACHE_SCHEMA_VERSION,
    source,
    fetched_at: fetchedAtSec,
    fail_count: 0,
    blocked_until: 0,
    writer,
    body,
    providers_error: null,
  }
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(payload))
    fs.renameSync(tmp, file)
    return true
  } catch {
    try { fs.unlinkSync(tmp) } catch { /* nothing to clean up */ }
    return false
  }
}

// ------------------------------------------------------------ ~/.claude.json

export interface ClaudeJsonReading {
  state: QuotaState
  /**
   * Non-secret account marker for the history fingerprint: the hashed account
   * uuid, never the token and never the uuid itself.
   */
  identityHint: string | null
}

/**
 * Reads ONLY `cachedUsageUtilization` from `~/.claude.json`.
 *
 * Everything else in that file (`oauthAccount`, project history, …) is none of
 * this extension's business and is never touched. The block is Claude Code's own
 * cache of the same usage response, so the existing body parser applies.
 *
 * That includes the plan name: `oauthAccount.subscriptionType` would name it,
 * and reading it would break a published promise, so the plan stays absent until
 * a usage response carries one — or the user names it in the settings.
 */
/** 2.1.1 audit A6-5: the last read of `~/.claude.json` — the file, its stamp, and the one block taken from it. */
let claudeJsonMemo: { file: string; stamp: string; valid: boolean; cached: unknown } | null = null

/**
 * 2.1.3 (the release run on ext4): a file modified this recently is read again whatever its stamp says — git's
 * "racily clean" rule. The kernel stamps files from a coarse clock (a few milliseconds), ext4 hands the inode a delete
 * just freed to the next file created, and a rewrite at the same size inside that tick leaves ino, size and mtime as
 * they were: a second account's marker in a rewritten claude.json went unnoticed until the next change. Two seconds
 * cover every file system's granularity; the cost is one more parse after a write, never a parse per call.
 */
export const CLAUDE_JSON_RACY_MS = 2_000

export function readClaudeJsonUtilization(file: string, now = Date.now()): ClaudeJsonReading {
  // 2.1.1 audit A6-5: the file grows with Claude Code's project history to many MB, and the quota manager asks every few
  // seconds in every window: it is read and parsed again only when its inode, size or modification time moved —
  // or when it was modified within CLAUDE_JSON_RACY_MS of the wall clock (not `now`, which a test may hold still). What
  // depends on `now` — the 24 h staleness — is decided on every call.
  let stamp: string
  let racy: boolean
  try {
    const st = fs.statSync(file)
    stamp = `${st.ino}:${st.size}:${st.mtimeMs}`
    racy = Date.now() - st.mtimeMs < CLAUDE_JSON_RACY_MS
  } catch {
    return { state: problemState('claude', 'noFile', t('No {0}', file)), identityHint: null }
  }
  let memo = !racy && claudeJsonMemo !== null && claudeJsonMemo.file === file && claudeJsonMemo.stamp === stamp ? claudeJsonMemo : null
  if (memo === null) {
    let txt: string
    try { txt = fs.readFileSync(file, 'utf8') } catch {
      return { state: problemState('claude', 'noFile', t('No {0}', file)), identityHint: null }
    }
    let parsed: any
    let valid = true
    try { parsed = JSON.parse(txt) } catch { valid = false }
    memo = { file, stamp, valid, cached: valid ? parsed?.cachedUsageUtilization : undefined }
    claudeJsonMemo = memo
  }
  if (!memo.valid) {
    return { state: problemState('claude', 'empty', t('claude.json is not valid JSON')), identityHint: null }
  }
  const cached: any = memo.cached
  if (!cached || typeof cached !== 'object') {
    return { state: problemState('claude', 'empty', t('No cachedUsageUtilization in claude.json')), identityHint: null }
  }
  const uuid = str(cached.accountUuid)
  const identityHint = uuid ? sha8(uuid) : null
  const fetchedAtMs = num(cached.fetchedAtMs)
  if (fetchedAtMs === null) {
    return { state: problemState('claude', 'empty', t('cachedUsageUtilization without a timestamp')), identityHint }
  }
  if (now - fetchedAtMs > CLAUDE_JSON_MAX_AGE_MS) {
    // Older than a day says nothing about the running window — discarded, and the
    // reason is kept for the data-quality list rather than shown as a figure.
    return {
      state: problemState('claude', 'unknown', t('stale: cachedUsageUtilization is older than 24 h'),
        Math.round(fetchedAtMs / 1000)),
      identityHint,
    }
  }
  const state = claudeStateFromBody(cached.utilization, Math.round(fetchedAtMs / 1000), 'claudeJson')
  return { state, identityHint }
}

// ---------------------------------------------------------- status line JSON

/** 1.8 §0a.1: a status-line session id — the agent tables' `cleanAgentId` alphabet and cap. */
export const STATUSLINE_SESSION_RE = /^[A-Za-z0-9_-]{1,64}$/
/** 1.8 §0a.1: the largest `recache_tokens_if_cold` taken; above it the value is not a context size. */
export const RECACHE_MAX = 10_000_000

export interface StatuslineReading {
  state: QuotaState
  identityHint: string | null
  /** `size` null means no denominator was named — then `usedPct` is null too. */
  context: { used: number; size: number | null; usedPct: number | null } | null
  cost: { totalUsd: number } | null
  promptCache: {
    warm: boolean | null; ttl: '5m' | '1h' | null; expiresAt: number | null; hitRatio: number | null
    /** 1.8 §0a.1: `recache_tokens_if_cold` — an integer 0…RECACHE_MAX, else null. */
    recacheIfCold: number | null
  } | null
  model: { id: string | null; displayName: string | null } | null
  /** 1.8 §0a.1: the payload's top-level `session_id` through STATUSLINE_SESSION_RE, else null. */
  sessionId: string | null
}

/**
 * 1.8 §0a.1: whose status line this is. Claude Code names the session by the id its transcript
 * file carries; a value outside the id alphabet or its cap — a path, a sentence — is no id and is
 * not kept, not trimmed.
 */
function sessionIdOf(v: unknown): string | null {
  return typeof v === 'string' && STATUSLINE_SESSION_RE.test(v) ? v : null
}

/** 1.8 §0a.1: the tokens a cold next request re-caches — a whole count, never a fraction or a string. */
function recacheOf(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= RECACHE_MAX ? v : null
}

function statuslineWindow(v: any, kindRaw: string, minutes: number, label: string): QuotaWindow | null {
  const percent = num(pick(v, 'used_percentage', 'usedPercentage', 'utilization'))
  if (percent === null || !plausiblePercent(percent)) return null
  return {
    id: `${kindRaw}:${minutes}`,
    kind: kindRaw === 'session' ? 'session' : 'weekly',
    label,
    shortLabel: label.replace(' ', ''),
    model: null,
    percent,
    resetsAt: resetMs(pick(v, 'resets_at', 'resetsAt')),
    windowMinutes: minutes,
    limitReached: false,
    unlimited: false,
  }
}

function promptCacheOf(v: any): StatuslineReading['promptCache'] {
  if (!v || typeof v !== 'object') return null
  const ttlRaw = pick(v, 'ttl')
  const ttl = ttlRaw === '5m' || ttlRaw === '1h' ? ttlRaw : null
  return {
    warm: typeof v.warm === 'boolean' ? v.warm : null,
    ttl,
    expiresAt: resetMs(pick(v, 'expires_at', 'expiresAt')),
    hitRatio: num(pick(v, 'hit_ratio', 'hitRatio')),
    recacheIfCold: recacheOf(pick(v, 'recache_tokens_if_cold', 'recacheTokensIfCold')),
  }
}

/**
 * The status-line payload Claude Code pipes into its `statusLine.command`.
 *
 * The only official network-free quota source. Windows appear only while the API
 * reports them, so an absent block is an absent window — never a zero.
 */
export function claudeStateFromStatusline(payload: any, fetchedAt: number | null): StatuslineReading {
  const rl = pick(payload, 'rate_limits', 'rateLimits') as any
  const windows: QuotaWindow[] = []
  const five = statuslineWindow(pick(rl, 'five_hour', 'fiveHour'), 'session', 300, '5 h')
  if (five) windows.push(five)
  const seven = statuslineWindow(pick(rl, 'seven_day', 'sevenDay'), 'weekly_all', 10080, '7 d')
  if (seven) windows.push(seven)
  const spend = pick(rl, 'spend_limit', 'spendLimit') as any
  const spendPct = num(pick(spend, 'used_percentage', 'usedPercentage'))
  const state: QuotaState = {
    source: 'claude',
    ok: windows.length > 0,
    origin: 'statusline',
    fetchedAt,
    // Absent from every status-line payload seen so far — read defensively, so a
    // future field appears rather than being silently dropped.
    planType: planLabel(pick(payload, 'plan', 'subscription')),
    windows: sortClaude(windows),
    extra: spendPct !== null && plausiblePercent(spendPct)
      ? {
        enabled: true, utilization: spendPct, used: null, limit: null, currency: null,
        balance: null, unlimited: false, spendLimitReached: false, reason: null,
      }
      : undefined,
  }
  if (!state.ok) {
    state.problem = t('Status line carried no rate limits')
    state.problemKind = 'empty'
  }
  const cw = pick(payload, 'context_window', 'contextWindow') as any
  const inTok = num(pick(cw, 'total_input_tokens', 'totalInputTokens'))
  const outTok = num(pick(cw, 'total_output_tokens', 'totalOutputTokens'))
  // A size of 0 (or below) is not a denominator, so it is treated as an absence rather
  // than divided by or printed as "40,000 / 0".
  const sizeRaw = num(pick(cw, 'context_window_size', 'contextWindowSize'))
  const size = sizeRaw !== null && sizeRaw > 0 ? sizeRaw : null
  const used = inTok === null && outTok === null ? null : (inTok ?? 0) + (outTok ?? 0)
  // A variable of its own, so the read contract sees which keys of `cost` are taken (1.8 §0a.1).
  const cost = pick(payload, 'cost') as any
  const totalUsd = num(pick(cost, 'total_cost_usd', 'totalCostUsd'))
  const model = pick(payload, 'model') as any
  return {
    state,
    // The status line carries no account identity of its own.
    identityHint: null,
    context: used === null
      ? null
      // No denominator, no percentage: a share with nothing to be a share of cannot be
      // checked and would print without a "of what". 2.1.3 F1 (review R5-4): the share is the input's —
      // `total_input_tokens * 100 / context_window_size`, as Claude Code's documentation says to track the full
      // window —, never the payload's `used_percentage`: since Claude Code 2.1.336 that is the share of the
      // auto-compact window (400K by default on a 1M model), and printed beside `used / size` it said 75 % of a
      // window 30 % full. No input figure, no share.
      : {
        used,
        size,
        usedPct: size === null || inTok === null ? null : (inTok / size) * 100,
      },
    cost: totalUsd === null ? null : { totalUsd },
    promptCache: promptCacheOf(pick(payload, 'prompt_cache', 'promptCache')),
    model: model && typeof model === 'object'
      ? { id: str(model.id), displayName: str(pick(model, 'display_name', 'displayName')) }
      : null,
    sessionId: sessionIdOf(pick(payload, 'session_id', 'sessionId')),
  }
}

/** Schema of the bridge's mirror file — ours, so an unknown version is refused. */
export const MIRROR_SCHEMA_VERSION = 1

/** Reads the mirror file the status-line bridge writes into globalStorage. */
export function readStatuslineMirror(file: string): StatuslineReading {
  const empty = (s: QuotaState): StatuslineReading =>
    ({ state: s, identityHint: null, context: null, cost: null, promptCache: null, model: null, sessionId: null })
  let txt: string
  try { txt = fs.readFileSync(file, 'utf8') } catch {
    return empty(problemState('claude', 'noFile', t('No status line mirror at {0}', file)))
  }
  let parsed: any
  try { parsed = JSON.parse(txt) } catch {
    return empty(problemState('claude', 'empty', t('Status line mirror is not valid JSON')))
  }
  const version = num(parsed?.schema_version) ?? 0
  if (version !== MIRROR_SCHEMA_VERSION) {
    return empty(problemState('claude', 'unknown', t('Status line mirror schema_version {0} is not readable', version)))
  }
  const writtenAt = num(parsed?.written_at)
  if (!parsed?.payload || typeof parsed.payload !== 'object') {
    return empty(problemState('claude', 'empty', t('Status line mirror without a payload'),
      writtenAt === null ? null : Math.round(writtenAt / 1000)))
  }
  return claudeStateFromStatusline(parsed.payload, writtenAt === null ? null : Math.round(writtenAt / 1000))
}
