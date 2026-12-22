// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { strict as assert } from 'node:assert'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { test } from 'node:test'
import {
  claudeStateFromBody, claudeStateFromStatusline, codexStateFromBody, codexStateFromTranscript,
  CLAUDE_JSON_RACY_MS, readClaudeJsonUtilization, readClaudeQuota, readCodexQuota, readStatuslineMirror, RECACHE_MAX,
  STATUSLINE_SESSION_RE, writeQuotaCacheFile,
} from '../src/quota'
import { configureKeychainConfigDir, credentialsPath, isCredentialsError, keychainService, loadCredentials } from '../src/credentials'
import { claudeConfigDirValueOfEnvSetting, claudeDirsOf } from '../src/discover'
import { CodexRateLimitsSnapshot } from '../src/types'
import { LEAK_SESSION_ID, LEAK_STATUS_SECRETS, leakyStatusPayload, scratchDir, writeLeakyMirror } from './fixtures/helpers'

const BASE = 1_700_000_000_000
const DAY = 86_400_000

/** The bundled tests lose __dirname, so the fixtures are found from the working directory. */
function fixtures(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i++) {
    const c = path.join(dir, 'test', 'fixtures', 'quota')
    if (fs.existsSync(c)) return c
    dir = path.dirname(dir)
  }
  throw new Error('test/fixtures/quota not found — run the tests from the repository root')
}

const FIX = fixtures()

function fixture(name: string): string {
  return path.join(FIX, name)
}

/** A source file of this repository, read as text — for the promises only the code can keep. */
function readSource(rel: string): string {
  return fs.readFileSync(path.resolve(FIX, '..', '..', '..', rel), 'utf8')
}

/** Environment variables are process-wide state; every test puts them back. */
function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
  const before = new Map(Object.keys(vars).map((k) => [k, process.env[k]]))
  try {
    apply(vars)
    fn()
  } finally {
    apply(Object.fromEntries(before))
  }
}

async function withEnvAsync(
  vars: Record<string, string | undefined>, fn: () => Promise<void>,
): Promise<void> {
  const before = new Map(Object.keys(vars).map((k) => [k, process.env[k]]))
  try {
    apply(vars)
    await fn()
  } finally {
    apply(Object.fromEntries(before))
  }
}

function apply(vars: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
}

function limitsBody(limits: unknown[]): unknown {
  return { limits, five_hour: { utilization: 99, resets_at: '2023-11-15T00:00:00.000Z' } }
}

test('limits[] wins over the top-level buckets and carries the scoped window', () => {
  const q = readClaudeQuota(fixture('claude-cache-v0.json'), BASE)
  assert.equal(q.ok, true)
  assert.equal(q.origin, 'cache')
  assert.equal(q.fetchedAt, 1_699_999_400)
  assert.deepEqual(q.windows.map((w) => w.id),
    ['session:300', 'weekly_all:10080', 'weekly_scoped:10080:fable'])
  assert.deepEqual(q.windows.map((w) => w.kind), ['session', 'weekly', 'weekly'])
  assert.deepEqual(q.windows.map((w) => w.windowMinutes), [300, 10080, 10080])
  assert.deepEqual(q.windows.map((w) => w.model), [null, null, 'Fable'])
  assert.equal(q.windows[0].percent, 41.5)
  assert.equal(q.windows[0].resetsAt, Date.parse('2023-11-15T00:00:00.000Z'))
  assert.equal(q.windows[2].label, '7 d · Fable')
  assert.equal(q.windows[2].shortLabel, 'Fable 7d')
  // extra_usage is in minor units with decimal_places — 1250 credits are $12.50.
  assert.equal(q.extra?.enabled, true)
  assert.equal(q.extra?.used, 12.5)
  assert.equal(q.extra?.limit, 50)
})

test('a model display name becomes a slug, not a label, in the window key', () => {
  const q = claudeStateFromBody(limitsBody([
    {
      kind: 'weekly_scoped', group: 'weekly', percent: 5, severity: 'normal',
      resets_at: '2023-11-20T00:00:00.000Z',
      scope: { model: { id: 'x', display_name: 'Claude Opus 4.6' }, surface: 'code' },
    },
  ]), BASE / 1000)
  assert.deepEqual(q.windows.map((w) => w.id), ['weekly_scoped:10080:claude-opus-4-6'])
})

test('an unknown kind is kept as a window without a length', () => {
  const q = claudeStateFromBody(limitsBody([
    { kind: 'monthly_all', group: 'monthly', percent: 20, severity: 'normal', resets_at: null, scope: null },
  ]), BASE / 1000)
  assert.equal(q.windows.length, 1)
  const w = q.windows[0]
  assert.equal(w.id, 'monthly_all:na')
  assert.equal(w.windowMinutes, null)
  assert.equal(w.kind, 'other')
  assert.equal(w.label, 'monthly all')
  assert.equal(w.resetsAt, null)
})

test('drift lists the numeric fields the parser did not read, and only those', () => {
  const q = readClaudeQuota(fixture('claude-cache-v0.json'), BASE)
  const drift = q.drift ?? []
  for (const p of ['spend.used.amount_minor', 'spend.percent', 'five_hour.used_dollars',
    'five_hour.limit_dollars', 'extra_usage.daily.limit']) {
    assert.ok(drift.includes(p), `${p} missing from drift: ${drift.join(', ')}`)
  }
  // Read values never appear, and the internal zero buckets stay out of the way.
  for (const p of ['five_hour.utilization', 'nimbus_quill.utilization', 'seven_day_opus.utilization',
    'extra_usage.utilization', 'extra_usage.used_credits', 'limits[0].percent']) {
    assert.ok(!drift.includes(p), `${p} should count as consumed`)
  }
  assert.deepEqual(drift, [...drift].sort())
})

test('an implausible percent is discarded with a note, not clamped', () => {
  const q = claudeStateFromBody(limitsBody([
    { kind: 'session', group: 'session', percent: 5000, severity: 'normal', resets_at: null, scope: null },
    { kind: 'weekly_all', group: 'weekly', percent: 10, severity: 'normal', resets_at: null, scope: null },
    { kind: 'weekly_scoped', group: 'weekly', percent: Number.NaN, severity: 'normal', resets_at: null,
      scope: { model: { display_name: 'Fable' } } },
  ]), BASE / 1000)
  assert.deepEqual(q.windows.map((w) => w.id), ['weekly_all:10080'])
  assert.ok(q.drift?.includes('limits[0].percent: implausible percent'))
  assert.ok(q.drift?.includes('limits[2].percent: implausible percent'))
})

test('a reset over 400 days out keeps the window but is reported', () => {
  const at = BASE / 1000
  const q = claudeStateFromBody(limitsBody([
    {
      kind: 'session', group: 'session', percent: 10, severity: 'normal',
      resets_at: new Date(BASE + 500 * DAY).toISOString(), scope: null,
    },
  ]), at)
  assert.equal(q.windows.length, 1)
  assert.ok(q.drift?.some((d) => d.startsWith('limits[0].resets_at: implausible reset time')))
})

test('severity critical at a full window is the provider saying the limit is reached', () => {
  const q = claudeStateFromBody(limitsBody([
    { kind: 'session', group: 'session', percent: 100, severity: 'critical', resets_at: null, scope: null },
    { kind: 'weekly_all', group: 'weekly', percent: 100, severity: 'normal', resets_at: null, scope: null },
    { kind: 'weekly_scoped', group: 'weekly', percent: 80, severity: 'critical', resets_at: null,
      scope: { model: { display_name: 'Fable' } } },
  ]), BASE / 1000)
  assert.deepEqual(q.windows.map((w) => w.limitReached), [true, false, false])
})

test('the top-level fallback keys map onto the same window ids', () => {
  const q = claudeStateFromBody({
    five_hour: { utilization: 10, resets_at: '2023-11-15T00:00:00.000Z' },
    seven_day: { utilization: 20, resets_at: '2023-11-20T00:00:00.000Z' },
    seven_day_opus: { utilization: 30, resets_at: '2023-11-20T00:00:00.000Z' },
  }, BASE / 1000)
  assert.deepEqual(q.windows.map((w) => w.id),
    ['session:300', 'weekly_all:10080', 'weekly_scoped:10080:opus'])
  assert.equal(q.windows[2].model, 'Opus')
})

test('scoped weeks of the top-level fallback stay distinguishable in the status bar', () => {
  const q = claudeStateFromBody({
    five_hour: { utilization: 12, resets_at: null },
    seven_day: { utilization: 40, resets_at: null },
    seven_day_opus: { utilization: 88, resets_at: null },
    seven_day_sonnet: { utilization: 3, resets_at: null },
  }, BASE / 1000)
  // The status bar renders shortLabel alone; three plain "7d" items would be unreadable.
  assert.deepEqual(q.windows.map((w) => w.shortLabel), ['5h', '7d', 'Opus 7d', 'Sonnet 7d'])
  assert.deepEqual(q.windows.map((w) => w.label), ['5 h', '7 d', '7 d Opus', '7 d Sonnet'])
})

test('body as an object with schema_version 1 reads like the poller format', () => {
  const q = readClaudeQuota(fixture('claude-cache-v1.json'), BASE)
  assert.equal(q.ok, true)
  assert.equal(q.fetchedAt, 1_699_999_880)
  assert.deepEqual(q.windows.map((w) => w.id),
    ['session:300', 'weekly_all:10080', 'weekly_scoped:10080:fable'])
})

test('a paused poller is named, for both providers', () => {
  const c = readClaudeQuota(fixture('claude-cache-blocked.json'), BASE)
  assert.equal(c.ok, false)
  assert.equal(c.problemKind, 'paused')
  assert.equal(c.fetchedAt, 1_699_994_600)
  const x = readCodexQuota(fixture('codex-cache-blocked.json'), BASE)
  assert.equal(x.ok, false)
  assert.equal(x.problemKind, 'paused')
})

test('a missing file and an empty body are different problems', () => {
  const dir = scratchDir('quota-missing')
  const gone = readClaudeQuota(path.join(dir, 'nope.json'), BASE)
  assert.equal(gone.problemKind, 'noFile')
  const file = path.join(dir, 'empty.json')
  fs.writeFileSync(file, JSON.stringify({ fetched_at: 1, fail_count: 3, body: null }))
  const empty = readClaudeQuota(file, BASE)
  assert.equal(empty.problemKind, 'empty')
})

test('a cache file from a newer schema is refused rather than guessed at', () => {
  const dir = scratchDir('quota-newer')
  const file = path.join(dir, 'state.json')
  fs.writeFileSync(file, JSON.stringify({ schema_version: 99, fetched_at: 1, body: {} }))
  const q = readClaudeQuota(file, BASE)
  assert.equal(q.ok, false)
  assert.equal(q.problemKind, 'unknown')
})

test('the written cache file carries the contract fields and never overwrites a newer one', () => {
  const dir = scratchDir('quota-write')
  const file = path.join(dir, 'state.json')
  const body = JSON.parse(fs.readFileSync(fixture('claude-cache-v1.json'), 'utf8')).body
  assert.equal(writeQuotaCacheFile(file, 'claude', body, 1_700_000_000, 'token-pace/1.0.0'), true)
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(raw.schema_version, 1)
  assert.equal(raw.source, 'claude')
  assert.equal(raw.writer, 'token-pace/1.0.0')
  assert.equal(raw.fetched_at, 1_700_000_000)
  assert.equal(raw.providers_error, null)
  // Our own older reading must not replace a newer foreign one.
  assert.equal(writeQuotaCacheFile(file, 'claude', body, 1_699_999_000, 'token-pace/1.0.0'), false)
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).fetched_at, 1_700_000_000)
  // And the result reads back through the normal reader.
  const back = readClaudeQuota(file, BASE)
  assert.equal(back.ok, true)
  assert.equal(back.fetchedAt, 1_700_000_000)
})

test('providers_error marks the reading as partial', () => {
  const dir = scratchDir('quota-partial')
  const file = path.join(dir, 'state.json')
  const body = JSON.parse(fs.readFileSync(fixture('claude-cache-v1.json'), 'utf8')).body
  fs.writeFileSync(file, JSON.stringify({
    schema_version: 1, fetched_at: 1_700_000_000, body, providers_error: 'extra usage unavailable',
  }))
  assert.equal(readClaudeQuota(file, BASE).partial, true)
})

test('codex windows key on the limit id and its window length', () => {
  const q = readCodexQuota(fixture('codex-cache.json'), BASE)
  assert.equal(q.ok, true)
  assert.equal(q.planType, 'plus')
  assert.deepEqual(q.windows.map((w) => w.id), ['codex:300', 'codex:10080', 'codex_bengalfox:300'])
  assert.deepEqual(q.windows.map((w) => w.kind), ['session', 'weekly', 'session'])
  assert.equal(q.windows[0].resetsAt, (1_700_000_000 + 6400) * 1000)
  assert.equal(q.windows[2].shortLabel, 'Spark 5h')
  assert.equal(q.extra?.balance, '12.50')
  assert.equal(q.extra?.unlimited, false)
  assert.deepEqual(q.drift, ['usageCreditsRemaining'])
  // Codex windows always have a limit; only credits can be unlimited.
  assert.deepEqual(q.windows.map((w) => w.unlimited), [false, false, false])
})

test('codex parsing tolerates the snake_case spelling', () => {
  const q = codexStateFromBody({
    rate_limits: { plan_type: 'pro', credits: { has_credits: true, unlimited: true, balance: null } },
    rate_limits_by_limit_id: {
      codex: {
        limit_id: 'codex', limit_name: null,
        primary: { used_percent: 12.5, window_duration_mins: 300, resets_at: 1_700_006_400 },
        secondary: null,
      },
    },
  }, 1_700_000_000)
  assert.equal(q.planType, 'pro')
  assert.deepEqual(q.windows.map((w) => w.id), ['codex:300'])
  assert.equal(q.windows[0].percent, 12.5)
  assert.equal(q.extra?.unlimited, true)
})

test('a reached limit is an explicit state, taken from the provider', () => {
  const q = codexStateFromBody({
    rateLimits: { planType: 'plus', rateLimitReachedType: 'codex_bengalfox' },
    rateLimitsByLimitId: {
      codex: { limitId: 'codex', primary: { usedPercent: 50, windowDurationMins: 300, resetsAt: null } },
      codex_bengalfox: {
        limitId: 'codex_bengalfox', limitName: 'Spark',
        primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: null },
      },
    },
  }, 1_700_000_000)
  const byId = new Map(q.windows.map((w) => [w.id, w]))
  assert.equal(byId.get('codex:300')?.limitReached, false)
  assert.equal(byId.get('codex_bengalfox:300')?.limitReached, true)
})

test('the transcript source keeps the newest snapshot per limit id', () => {
  const snap = (t: number, limitId: string, percent: number): CodexRateLimitsSnapshot => ({
    t, limitId, limitName: limitId === 'codex' ? null : 'Spark', planType: 'plus',
    primary: { usedPercent: percent, windowMinutes: 300, resetsAt: 1_700_006_400 },
    secondary: null, credits: { hasCredits: false, unlimited: false, balance: null },
    limitReached: false,
  })
  const q = codexStateFromTranscript([
    snap(BASE - 3 * 3_600_000, 'codex', 10),
    snap(BASE - 600_000, 'codex', 44),
    snap(BASE - 7_200_000, 'codex_bengalfox', 3),
  ])
  assert.equal(q.ok, true)
  assert.equal(q.origin, 'transcript')
  assert.equal(q.fetchedAt, Math.round((BASE - 600_000) / 1000))
  const byId = new Map(q.windows.map((w) => [w.id, w.percent]))
  assert.equal(byId.get('codex:300'), 44)
  assert.equal(byId.get('codex_bengalfox:300'), 3)
})

test('no snapshots is an absence, not a zero', () => {
  const q = codexStateFromTranscript([])
  assert.equal(q.ok, false)
  assert.equal(q.windows.length, 0)
  assert.equal(q.problemKind, 'empty')
})

test('claude.json yields the windows and a hashed account hint, never the uuid', () => {
  const r = readClaudeJsonUtilization(fixture('claude-json.json'), BASE)
  assert.equal(r.state.ok, true)
  assert.equal(r.state.origin, 'claudeJson')
  assert.equal(r.state.fetchedAt, (BASE - 1_800_000) / 1000)
  assert.deepEqual(r.state.windows.map((w) => w.id),
    ['session:300', 'weekly_all:10080', 'weekly_scoped:10080:fable'])
  const expected = crypto.createHash('sha256')
    .update('11111111-2222-3333-4444-555555555555').digest('hex').slice(0, 8)
  assert.equal(r.identityHint, expected)
  // The decoy account in oauthAccount is never touched.
  const decoy = crypto.createHash('sha256')
    .update('00000000-dead-beef-0000-000000000000').digest('hex').slice(0, 8)
  assert.notEqual(r.identityHint, decoy)
})

test('claude.json older than 24 h is discarded, with the hint kept', () => {
  const r = readClaudeJsonUtilization(fixture('claude-json.json'), BASE + 25 * 3_600_000)
  assert.equal(r.state.ok, false)
  assert.ok(r.state.problem?.startsWith('stale'))
  assert.equal(r.state.windows.length, 0)
  assert.ok(r.identityHint)
})

test('the status line mirror yields windows, context, cost and prompt cache', () => {
  const r = readStatuslineMirror(fixture('statusline-mirror.json'))
  assert.equal(r.state.ok, true)
  assert.equal(r.state.origin, 'statusline')
  assert.equal(r.state.fetchedAt, (BASE - 300_000) / 1000)
  assert.deepEqual(r.state.windows.map((w) => w.id), ['session:300', 'weekly_all:10080'])
  assert.equal(r.state.windows[0].percent, 44)
  assert.equal(r.state.windows[0].resetsAt, (1_700_000_000 + 6400) * 1000)
  assert.equal(r.state.extra?.utilization, 10)
  // 2.1.3 F1 (review R5-4, pinned and changed: 64 → 60 — the input's share, 120,000 of 200,000, not the payload's
  // used_percentage 64; the figure beside it stays input and output).
  assert.deepEqual(r.context, { used: 128_000, size: 200_000, usedPct: 60 })
  assert.deepEqual(r.cost, { totalUsd: 1.2345 })
  assert.equal(r.promptCache?.warm, true)
  assert.equal(r.promptCache?.ttl, '5m')
  assert.equal(r.model?.displayName, 'Fable')
  // 1.8 §0a.1: a payload of a Claude Code build without the two fields names no session and no size.
  assert.equal(r.sessionId, null)
  assert.equal(r.promptCache?.recacheIfCold, null)
})

test('a status line without rate limits reports no windows instead of zeroes', () => {
  const r = claudeStateFromStatusline({ model: { id: 'x' }, cost: { total_cost_usd: 0.5 } }, 1_700_000_000)
  assert.equal(r.state.ok, false)
  assert.equal(r.state.windows.length, 0)
  assert.equal(r.promptCache, null)
  assert.deepEqual(r.cost, { totalUsd: 0.5 })
})

test('the context window is a percentage only when it has a denominator to be one of', () => {
  const at = 1_700_000_000
  // A reported percentage with no window size behind it has nothing to be a share of.
  const noSize = claudeStateFromStatusline(
    { context_window: { total_input_tokens: 40_000, used_percentage: 55 } }, at,
  )
  assert.deepEqual(noSize.context, { used: 40_000, size: null, usedPct: null })

  // A size of zero is an absence, not a denominator: no "40,000 / 0" can be rendered.
  const zero = claudeStateFromStatusline(
    { context_window: { total_input_tokens: 40_000, context_window_size: 0, used_percentage: 12 } }, at,
  )
  assert.deepEqual(zero.context, { used: 40_000, size: null, usedPct: null })

  // An implausible percentage is refused exactly as a rate-limit window's is, and the
  // quotient the payload does support takes its place.
  const wild = claudeStateFromStatusline(
    { context_window: { total_input_tokens: 40_000, context_window_size: 200_000, used_percentage: 4_000_000 } }, at,
  )
  assert.deepEqual(wild.context, { used: 40_000, size: 200_000, usedPct: 20 })

  // 2.1.3 F1 (review R5-4, pinned and changed: "a plausible reported percentage still wins over the quotient" → it is
  // not read at all). Since Claude Code 2.1.336 `used_percentage` is the share of the auto-compact window; the share
  // of the window the card names is the input's, `total_input_tokens * 100 / context_window_size`.
  const reported = claudeStateFromStatusline(
    { context_window: { total_input_tokens: 40_000, context_window_size: 200_000, used_percentage: 33 } }, at,
  )
  assert.deepEqual(reported.context, { used: 40_000, size: 200_000, usedPct: 20 })
})

test('2.1.3 F1 (review R5-4): the context share is the input\'s share of the whole window — never the auto-compact share Claude Code 2.1.336 reports', () => {
  const at = 1_700_000_000
  // The review's case: 300,000 input tokens of a 1M window, auto-compact at 400K — the payload says 75.
  const big = claudeStateFromStatusline({ context_window: {
    total_input_tokens: 300_000, total_output_tokens: 5_000, context_window_size: 1_000_000, used_percentage: 75, remaining_percentage: 25,
  } }, at)
  assert.deepEqual(big.context, { used: 305_000, size: 1_000_000, usedPct: 30 })
  // camelCase the same.
  const camel = claudeStateFromStatusline({ contextWindow: { totalInputTokens: 300_000, contextWindowSize: 1_000_000, usedPercentage: 75 } }, at)
  assert.deepEqual(camel.context, { used: 300_000, size: 1_000_000, usedPct: 30 })
  // Output alone is no input figure: tokens, no share.
  const outOnly = claudeStateFromStatusline({ context_window: { total_output_tokens: 8_000, context_window_size: 200_000, used_percentage: 4 } }, at)
  assert.deepEqual(outOnly.context, { used: 8_000, size: 200_000, usedPct: null })
})

test('a mirror file of an unknown schema is refused', () => {
  const dir = scratchDir('quota-mirror')
  const file = path.join(dir, 'mirror.json')
  fs.writeFileSync(file, JSON.stringify({ schema_version: 7, written_at: BASE, payload: {} }))
  assert.equal(readStatuslineMirror(file).state.problemKind, 'unknown')
  // 1.8 §0a.1: a refused mirror names no session either.
  assert.equal(readStatuslineMirror(file).sessionId, null)
})

// ---------------------------------------------------------------------------
// 1.8 §0a.1: the session id and the re-cache size, each through its allow-list
// ---------------------------------------------------------------------------

test('the status line\'s session id is kept only in the id alphabet and cap (1.8 §0a.1)', () => {
  const at = 1_700_000_000
  const of = (v: unknown): string | null => claudeStateFromStatusline({ session_id: v }, at).sessionId
  assert.equal(of(LEAK_SESSION_ID), LEAK_SESSION_ID)
  assert.equal(of('a'.repeat(64)), 'a'.repeat(64))
  assert.equal(of('Session_2-ok'), 'Session_2-ok')
  // A path, a 65-character value, a sentence, a number, an empty string, an object: no id.
  for (const bad of ['../../etc', 'a'.repeat(65), 'two words', 'x/y', 'a.b', '', 42, { id: 'x' }, null, undefined]) {
    assert.equal(of(bad), null, JSON.stringify(bad))
  }
  // camelCase, as every field of the payload is read.
  assert.equal(claudeStateFromStatusline({ sessionId: 'abc-123' }, at).sessionId, 'abc-123')
  assert.equal(claudeStateFromStatusline({}, at).sessionId, null)
  assert.equal(STATUSLINE_SESSION_RE.source, '^[A-Za-z0-9_-]{1,64}$')
})

test('recache_tokens_if_cold is a whole count from 0 to RECACHE_MAX, or nothing (1.8 §0a.1)', () => {
  const at = 1_700_000_000
  const of = (v: unknown, key = 'recache_tokens_if_cold'): number | null =>
    claudeStateFromStatusline({ prompt_cache: { warm: true, ttl: '1h', [key]: v } }, at).promptCache?.recacheIfCold ?? null
  assert.equal(of(152_300), 152_300)
  assert.equal(of(0), 0)
  assert.equal(of(RECACHE_MAX), RECACHE_MAX)
  assert.equal(of(152_300, 'recacheTokensIfCold'), 152_300)
  // Claude Code writes null after a compaction; a negative, a fraction, a size past any context
  // window, a string of digits and NaN are no count.
  for (const bad of [null, -1, 1.5, 1e8, RECACHE_MAX + 1, '152300', Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(of(bad), null, String(bad))
  }
  assert.equal(RECACHE_MAX, 10_000_000)
  // The 1.3 fields are read as before, and a payload without the block has no prompt cache.
  const r = claudeStateFromStatusline({ prompt_cache: { warm: true, ttl: '1h', expires_at: at + 60, hit_ratio: 0.5 } }, at)
  assert.deepEqual(r.promptCache, { warm: true, ttl: '1h', expiresAt: (at + 60) * 1000, hitRatio: 0.5, recacheIfCold: null })
})

test('a mirror with text under every key beside the read ones yields none of it (1.8 §0a.1 leak test, the reader)', () => {
  const dir = scratchDir('quota-mirror')
  const file = path.join(dir, 'statusline-mirror.json')
  // A mirror as 1.3–1.7 wrote it: the whole payload, the session's name and paths among it.
  writeLeakyMirror(file, BASE - 60_000, BASE)
  const r = readStatuslineMirror(file)
  assert.equal(r.state.ok, true)
  assert.equal(r.sessionId, LEAK_SESSION_ID)
  assert.equal(r.promptCache?.recacheIfCold, 152_300)
  assert.equal(r.model?.id, 'claude-opus-5-5')
  const text = JSON.stringify(r)
  for (const secret of LEAK_STATUS_SECRETS) assert.equal(text.includes(secret), false, `the reading holds ${secret}`)
  // What the reader takes is the same whether or not the neighbouring keys are there.
  const payload = leakyStatusPayload(BASE)
  const bare = {
    session_id: payload.session_id, model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' },
    rate_limits: payload.rate_limits, context_window: payload.context_window, cost: { total_cost_usd: 1.25 },
    prompt_cache: payload.prompt_cache,
  }
  assert.deepEqual(claudeStateFromStatusline(bare, r.state.fetchedAt), r)
})

// ---------------------------------------------------------------------------
// The plan name: read where a provider states it, never derived and never taken
// from the account block of ~/.claude.json.

test('a plan name is read from a usage body when one is there, and stays absent otherwise', () => {
  const body = {
    plan_type: 'Max 20x',
    limits: [{ kind: 'session', group: 'session', percent: 10, resets_at: null, scope: null }],
  }
  assert.equal(claudeStateFromBody(body, 1_700_000_000).planType, 'Max 20x')
  assert.equal(claudeStateFromBody({ ...body, plan_type: undefined, subscription_type: 'Pro' },
    1_700_000_000).planType, 'Pro')
  // Today's real bodies name no plan — the field is an absence, not an empty string.
  assert.equal(claudeStateFromBody({ ...body, plan_type: undefined }, 1_700_000_000).planType, null)
  // A plan that is not a name is not a plan: no number, no object without a name,
  // and no essay that would be cut off into something that was never written.
  assert.equal(claudeStateFromBody({ ...body, plan_type: 5 }, 1_700_000_000).planType, null)
  assert.equal(claudeStateFromBody({ ...body, plan_type: { tier: 3 } }, 1_700_000_000).planType, null)
  assert.equal(claudeStateFromBody({ ...body, plan_type: 'x'.repeat(41) }, 1_700_000_000).planType, null)
})

test('the status line may name a plan, nested or plain, and does not today', () => {
  const rl = { rate_limits: { five_hour: { used_percentage: 20, resets_at: null } } }
  assert.equal(claudeStateFromStatusline(rl, 1_700_000_000).state.planType, null)
  assert.equal(claudeStateFromStatusline({ ...rl, plan: 'Pro' }, 1_700_000_000).state.planType, 'Pro')
  assert.equal(claudeStateFromStatusline({ ...rl, subscription: { display_name: 'Team' } },
    1_700_000_000).state.planType, 'Team')
  assert.equal(readStatuslineMirror(fixture('statusline-mirror.json')).state.planType, null)
})

test('claude.json is read for cachedUsageUtilization and for nothing else', () => {
  // The fixture carries an e-mail address, an account uuid and a project history
  // beside the cache block; none of it may reach the reading.
  const raw = fs.readFileSync(fixture('claude-json.json'), 'utf8')
  assert.ok(raw.includes('never-read@example.invalid'))
  const r = readClaudeJsonUtilization(fixture('claude-json.json'), BASE)
  const rendered = JSON.stringify(r)
  for (const secret of ['never-read@example.invalid', '00000000-dead-beef', '/home/example/project', 'lastCost']) {
    assert.ok(!rendered.includes(secret), `the reading leaked ${secret}`)
  }

  // A subscription named in oauthAccount is the obvious source for a plan name —
  // and the one this build has promised never to open. It stays unread.
  const dir = scratchDir('claude-json-plan')
  const file = path.join(dir, 'claude.json')
  fs.writeFileSync(file, JSON.stringify({
    oauthAccount: { subscriptionType: 'max_20x', emailAddress: 'never-read@example.invalid' },
    cachedUsageUtilization: {
      fetchedAtMs: BASE - 60_000,
      utilization: { limits: [{ kind: 'session', group: 'session', percent: 7, resets_at: null, scope: null }] },
    },
  }))
  const plan = readClaudeJsonUtilization(file, BASE)
  assert.equal(plan.state.ok, true)
  assert.equal(plan.state.planType, null)

  // And the reader itself touches no other key: the parsed file is only ever
  // asked for cachedUsageUtilization.
  const src = readSource('src/quota.ts')
  const body = src.slice(src.indexOf('export function readClaudeJsonUtilization'))
    .split('\n// ---')[0]
  const touched = [...body.matchAll(/parsed\s*\??\.\s*([A-Za-z_$][\w$]*)/g)].map((m) => m[1])
  assert.deepEqual([...new Set(touched)], ['cachedUsageUtilization'])
})

// ---------------------------------------------------------------------------
// The credentials cascade lives here too: it is the security-critical half of
// the same subsystem, and its failures must stay describable without the token.

test('credentialsPath honours the secure-storage directory before everything else', () => {
  const dir = scratchDir('cred-path')
  const secure = path.join(dir, 'secure')
  const config = path.join(dir, 'config')
  withEnv({ CLAUDE_SECURESTORAGE_CONFIG_DIR: secure, CLAUDE_CONFIG_DIR: config }, () => {
    assert.equal(credentialsPath(path.join(dir, 'setting')), path.join(secure, '.credentials.json'))
  })
  withEnv({ CLAUDE_SECURESTORAGE_CONFIG_DIR: undefined, CLAUDE_CONFIG_DIR: config }, () => {
    assert.equal(credentialsPath(path.join(dir, 'setting')), path.join(dir, 'setting', '.credentials.json'))
    assert.equal(credentialsPath(), path.join(config, '.credentials.json'))
  })
})

test('the keychain item name carries the config-dir hash only when that is set', () => {
  withEnv({ CLAUDE_CONFIG_DIR: undefined }, () => {
    assert.equal(keychainService(), 'Claude Code-credentials')
  })
  withEnv({ CLAUDE_CONFIG_DIR: '/home/example/.claude-work' }, () => {
    const suffix = crypto.createHash('sha256').update('/home/example/.claude-work').digest('hex').slice(0, 8)
    assert.equal(keychainService(), `Claude Code-credentials-${suffix}`)
  })
})

// 2.1.3 FP (review R-3): Claude Code hashes the variable's own string; the Claude Code extension starts it with the
// setting's value — so the setting's entry is hashed as the variable is, trimmed and not resolved.
test('2.1.3 FP (review R-3): a claudeCode.environmentVariables entry with a trailing separator or a .. segment names the same Keychain item as CLAUDE_CONFIG_DIR set to that string', () => {
  try {
    for (const raw of ['/home/example/.claude-work/', '/home/example/x/../.claude-work', '/home/example//.claude-work']) {
      const entry = [{ name: 'CLAUDE_CONFIG_DIR', value: `  ${raw} ` }]
      let fromEnv = ''
      withEnv({ CLAUDE_CONFIG_DIR: raw }, () => { configureKeychainConfigDir(null); fromEnv = keychainService() })
      assert.notEqual(fromEnv, 'Claude Code-credentials')
      withEnv({ CLAUDE_CONFIG_DIR: undefined }, () => {
        // What the activation does: claudeDirsOf takes the directory from the setting, the item name its entry's string.
        assert.equal(claudeDirsOf([], undefined, entry).from, 'claudeCode.environmentVariables')
        configureKeychainConfigDir(claudeConfigDirValueOfEnvSetting(entry))
        assert.equal(keychainService(), fromEnv, raw)
      })
    }
    assert.equal(claudeConfigDirValueOfEnvSetting([{ name: 'CLAUDE_CONFIG_DIR', value: 'relative/dir' }]), null)
  } finally {
    configureKeychainConfigDir(null)
  }
})

test('2.1.3 F4 (R5-6\'s leftover): the keychain item name hashes the CLAUDE_CONFIG_DIR claudeDirsOf resolved — VS Code\'s own variable, else the claudeCode.environmentVariables entry; the variable wins', () => {
  const hashed = (dir: string): string => `Claude Code-credentials-${crypto.createHash('sha256').update(dir).digest('hex').slice(0, 8)}`
  const fromSetting = '/home/example/.claude-setting'
  const entry = [{ name: 'CLAUDE_CONFIG_DIR', value: fromSetting }]
  /**
   * What the activation does: the setting's own string (2.1.3 FP, review R-3) when claudeDirsOf took Claude's directory from
   * it, else none. Not the resolved `dirs[0]`, which on Windows carries a drive letter the variable does not.
   */
  const configure = (env: string | undefined): void => {
    const r = claudeDirsOf([], env, entry)
    configureKeychainConfigDir(r.from === 'claudeCode.environmentVariables' ? claudeConfigDirValueOfEnvSetting(entry) : null)
  }
  try {
    // Source 1: only the Claude Code extension's setting names one.
    withEnv({ CLAUDE_CONFIG_DIR: undefined }, () => {
      configure(undefined)
      assert.equal(keychainService(), hashed(fromSetting))
    })
    // Source 2: VS Code's own variable — it wins over the setting, as claudeDirsOf has it.
    withEnv({ CLAUDE_CONFIG_DIR: '/home/example/.claude-env' }, () => {
      configure(process.env.CLAUDE_CONFIG_DIR)
      assert.equal(keychainService(), hashed('/home/example/.claude-env'))
    })
    // Neither: the plain name.
    withEnv({ CLAUDE_CONFIG_DIR: undefined }, () => {
      configureKeychainConfigDir(null)
      assert.equal(keychainService(), 'Claude Code-credentials')
    })
  } finally {
    configureKeychainConfigDir(null)
  }
})

test('the environment token wins, and the file supplies the expiry', async () => {
  const dir = scratchDir('cred')
  fs.writeFileSync(path.join(dir, '.credentials.json'), JSON.stringify({
    claudeAiOauth: { accessToken: 'file-token', expiresAt: BASE + 3_600_000 },
  }))
  await withEnvAsync({ CLAUDE_CODE_OAUTH_TOKEN: 'env-token', CLAUDE_SECURESTORAGE_CONFIG_DIR: undefined },
    async () => {
      const c = await loadCredentials({ claudeDir: dir, keychain: false }, BASE)
      assert.equal(isCredentialsError(c), false)
      assert.equal((c as { from: string }).from, 'env')
    })
  await withEnvAsync({ CLAUDE_CODE_OAUTH_TOKEN: undefined, CLAUDE_SECURESTORAGE_CONFIG_DIR: undefined },
    async () => {
      const c = await loadCredentials({ claudeDir: dir, keychain: false }, BASE)
      assert.equal(isCredentialsError(c), false)
      assert.equal((c as { from: string }).from, 'file')
      assert.equal((c as { expiresAtMs: number }).expiresAtMs, BASE + 3_600_000)
    })
})

test('an expired token is reported as such, a missing one as missing — never with the value', async () => {
  const dir = scratchDir('cred-exp')
  const file = path.join(dir, '.credentials.json')
  fs.writeFileSync(file, JSON.stringify({
    claudeAiOauth: { accessToken: 'secret-value-not-to-be-logged', expiresAt: BASE - 1 },
  }))
  await withEnvAsync({ CLAUDE_CODE_OAUTH_TOKEN: undefined, CLAUDE_SECURESTORAGE_CONFIG_DIR: undefined },
    async () => {
      const expired = await loadCredentials({ claudeDir: dir, keychain: false }, BASE)
      assert.equal(isCredentialsError(expired), true)
      assert.equal((expired as { kind: string }).kind, 'tokenExpired')
      assert.ok(!JSON.stringify(expired).includes('secret-value-not-to-be-logged'))

      fs.unlinkSync(file)
      const none = await loadCredentials({ claudeDir: dir, keychain: false }, BASE)
      assert.equal((none as { kind: string }).kind, 'noToken')
      assert.ok((none as { error: string }).error.includes(file))
    })
})

// 2.1.1 audit A6-5: ~/.claude.json grows with Claude Code's project history to many MB, and every window read and parsed it
// whole every few seconds, unchanged or not.
test('2.1.1 audit A6-5: claude.json is read again only when its stamp moved — the staleness still follows the clock; a rewrite of another size or time is read', () => {
  const file = path.join(scratchDir('tp-claudejson'), '.claude.json')
  const body = (percent: number): string => JSON.stringify({ cachedUsageUtilization: {
    fetchedAtMs: BASE - 60_000,
    utilization: { limits: [{ kind: 'session', group: 'session', percent, resets_at: null, scope: null }] },
  } })
  fs.writeFileSync(file, body(7))
  // 2.1.3: a file modified within CLAUDE_JSON_RACY_MS of the wall clock is read again whatever its stamp says, so the
  // memo's own proof needs a file older than that — Claude Code's file is, between its writes.
  const settled = new Date(Date.now() - 2 * CLAUDE_JSON_RACY_MS)
  fs.utimesSync(file, settled, settled)
  const nodeFs = require('fs') as { readFileSync: typeof fs.readFileSync }
  const real = nodeFs.readFileSync
  let reads = 0
  nodeFs.readFileSync = function (this: unknown, ...args: unknown[]) {
    if (args[0] === file) reads++
    return (real as (...a: unknown[]) => unknown).apply(this, args)
  } as typeof fs.readFileSync
  try {
    const percentOf = (r: ReturnType<typeof readClaudeJsonUtilization>): number | undefined => r.state.windows[0]?.percent
    assert.equal(percentOf(readClaudeJsonUtilization(file, BASE)), 7)
    assert.equal(percentOf(readClaudeJsonUtilization(file, BASE + 5_000)), 7)
    assert.equal(reads, 1, 'an unchanged file was read again')
    // A day later the same reading is stale — decided by the clock, without a read.
    const later = readClaudeJsonUtilization(file, BASE + 25 * 3_600_000)
    assert.ok(later.state.problem?.startsWith('stale'), later.state.problem ?? '')
    assert.equal(reads, 1)
    // Claude Code rewrites it: another size, and the same size at another time — each is read.
    fs.writeFileSync(file, body(42))
    assert.equal(percentOf(readClaudeJsonUtilization(file, BASE)), 42)
    assert.equal(reads, 2)
    fs.writeFileSync(file, body(43))
    const t = new Date(BASE + 3_600_000)
    fs.utimesSync(file, t, t)
    assert.equal(percentOf(readClaudeJsonUtilization(file, BASE)), 43)
    assert.equal(reads, 3)
    // Gone: no file, whatever was read before.
    fs.unlinkSync(file)
    assert.equal(readClaudeJsonUtilization(file, BASE).state.problemKind, 'noFile')
  } finally {
    nodeFs.readFileSync = real
  }
})


// 2.1.3 (the release run on ext4): the kernel stamps files from a coarse clock and ext4 reuses a freed inode at once, so
// a claude.json deleted and written again at the same size inside one tick keeps ino, size and mtime — and the memo
// answered with the account it held before. git's "racily clean" rule: a file modified within CLAUDE_JSON_RACY_MS is read
// again whatever its stamp says; one aged past the window with the very same stamp is the memo's to answer.
test('2.1.3: a claude.json rewritten at the same size with the same inode and time inside the racy window is read again, and its new account marker adopted; aged past the window, the same stamp is answered from the memo', () => {
  const file = path.join(scratchDir('tp-claudejson-racy'), '.claude.json')
  const body = (uuid: string): string => JSON.stringify({ cachedUsageUtilization: {
    fetchedAtMs: BASE - 60_000, accountUuid: uuid,
    utilization: { limits: [{ kind: 'session', group: 'session', percent: 7, resets_at: null, scope: null }] },
  } })
  const A = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', B = '11111111-2222-3333-4444-555555555555'
  assert.equal(body(A).length, body(B).length, 'the two bodies must have one size')
  // One instant for both files, at the millisecond (utimes keeps no finer part), half a second ago: inside the window.
  const tick = new Date(Date.now() - 500)
  fs.writeFileSync(file, body(A))
  fs.utimesSync(file, tick, tick)
  const first = fs.statSync(file)
  const hintA = readClaudeJsonUtilization(file, BASE).identityHint
  assert.ok(hintA, 'no marker read from the first file')
  // Written over in place (the same inode on every file system), the same size, and the same mtime —
  // the stamp as it was, inside the racy window.
  fs.writeFileSync(file, body(B))
  fs.utimesSync(file, tick, tick)
  const again = fs.statSync(file)
  assert.equal(again.ino, first.ino)
  assert.equal(again.size, first.size)
  assert.equal(again.mtimeMs, first.mtimeMs)
  const hintB = readClaudeJsonUtilization(file, BASE + 1_000).identityHint
  assert.ok(hintB && hintB !== hintA, 'the second account was answered from the memo')
  // Aged past the window: the same stamp is the memo's — no read.
  const settled = new Date(Date.now() - 2 * CLAUDE_JSON_RACY_MS)
  fs.utimesSync(file, settled, settled)
  readClaudeJsonUtilization(file, BASE + 2_000)
  const nodeFs = require('fs') as { readFileSync: typeof fs.readFileSync }
  const real = nodeFs.readFileSync
  let reads = 0
  nodeFs.readFileSync = function (this: unknown, ...args: unknown[]) {
    if (args[0] === file) reads++
    return (real as (...a: unknown[]) => unknown).apply(this, args)
  } as typeof fs.readFileSync
  try {
    assert.equal(readClaudeJsonUtilization(file, BASE + 3_000).identityHint, hintB)
    assert.equal(reads, 0, 'a settled file with an unchanged stamp was read again')
  } finally {
    nodeFs.readFileSync = real
  }
})
