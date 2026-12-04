// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { strict as assert } from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { test } from 'node:test'
import { bestState, SourceInputs } from '../src/quotaSources'
import { CodexRateLimitsSnapshot, QuotaState } from '../src/types'
import { scratchDir } from './fixtures/helpers'

const BASE = 1_700_000_000_000
const MIN = 60_000

const claudeBody = (percent: number) => ({
  limits: [
    {
      kind: 'session', group: 'session', percent, severity: 'normal',
      resets_at: '2023-11-15T00:00:00.000Z', scope: null,
    },
  ],
})

function writeCache(dir: string, name: string, fetchedAtSec: number, percent: number): string {
  const file = path.join(dir, name)
  fs.writeFileSync(file, JSON.stringify({
    schema_version: 1, fetched_at: fetchedAtSec, fail_count: 0, blocked_until: 0,
    body: claudeBody(percent),
  }))
  return file
}

function writeMirror(dir: string, writtenAtMs: number, percent: number, over: any = {}): string {
  const file = path.join(dir, 'mirror.json')
  fs.writeFileSync(file, JSON.stringify({
    schema_version: 1, written_at: writtenAtMs,
    payload: {
      rate_limits: { five_hour: { used_percentage: percent, resets_at: 1_700_006_400 } },
      ...over,
    },
  }))
  return file
}

const CONTEXT = { total_input_tokens: 120_000, total_output_tokens: 8_000, context_window_size: 200_000 }

function writeClaudeJson(dir: string, fetchedAtMs: number, percent: number): string {
  const file = path.join(dir, 'claude.json')
  fs.writeFileSync(file, JSON.stringify({
    oauthAccount: { accountUuid: 'decoy' },
    cachedUsageUtilization: {
      fetchedAtMs, accountUuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', utilization: claudeBody(percent),
    },
  }))
  return file
}

function inputs(dir: string, over: Partial<SourceInputs> = {}): SourceInputs {
  return {
    order: { claude: ['cacheFile', 'statusline', 'claudeJson', 'poll'], codex: ['cacheFile', 'transcript', 'poll'] },
    polled: {},
    transcript: () => [],
    mirrorFile: path.join(dir, 'mirror.json'),
    claudeJsonFile: path.join(dir, 'claude.json'),
    cacheFiles: { claude: path.join(dir, 'claude-cache.json'), codex: path.join(dir, 'codex-cache.json') },
    mode: 'auto',
    ...over,
  }
}

test('the freshest reading wins, whatever the configured order says', () => {
  const dir = scratchDir('qsrc')
  writeCache(dir, 'claude-cache.json', (BASE - 40 * MIN) / 1000, 20)
  writeMirror(dir, BASE - 2 * MIN, 55)
  writeClaudeJson(dir, BASE - 20 * MIN, 33)
  const r = bestState('claude', inputs(dir), BASE)
  assert.equal(r.state.ok, true)
  assert.equal(r.state.origin, 'statusline')
  assert.equal(r.state.windows[0].percent, 55)
  // The windows come from one source only — nothing is spliced together.
  assert.equal(r.state.windows.length, 1)
})

test('equally fresh readings are decided by the configured order', () => {
  const dir = scratchDir('qsrc')
  writeCache(dir, 'claude-cache.json', (BASE - 5 * MIN) / 1000, 20)
  writeMirror(dir, BASE - 5 * MIN, 55)
  const cacheFirst = bestState('claude', inputs(dir, { order: { claude: ['cacheFile', 'statusline'] } }), BASE)
  assert.equal(cacheFirst.state.origin, 'cache')
  const mirrorFirst = bestState('claude', inputs(dir, { order: { claude: ['statusline', 'cacheFile'] } }), BASE)
  assert.equal(mirrorFirst.state.origin, 'statusline')
})

test('a source that is not in the order is not consulted at all', () => {
  const dir = scratchDir('qsrc')
  writeCache(dir, 'claude-cache.json', (BASE - 5 * MIN) / 1000, 20)
  writeMirror(dir, BASE - MIN, 55)
  const r = bestState('claude', inputs(dir, { order: { claude: ['cacheFile'] } }), BASE)
  assert.equal(r.state.origin, 'cache')
  assert.deepEqual(r.candidates.map((c) => c.id), ['cacheFile'])
})

test('mode cache never asks our own poll, mode auto only shows one that exists', () => {
  const dir = scratchDir('qsrc')
  const polledState: QuotaState = {
    source: 'claude', ok: true, origin: 'poll', fetchedAt: BASE / 1000, planType: 'max',
    windows: [{
      id: 'session:300', kind: 'session', label: '5 h', shortLabel: '5h', model: null,
      percent: 77, resetsAt: null, windowMinutes: 300, limitReached: false, unlimited: false,
    }],
  }
  writeCache(dir, 'claude-cache.json', (BASE - 5 * MIN) / 1000, 20)

  const cacheMode = bestState('claude', inputs(dir, { mode: 'cache', polled: { claude: polledState } }), BASE)
  assert.equal(cacheMode.state.origin, 'cache')
  assert.ok(!cacheMode.candidates.some((c) => c.id === 'poll'))

  const autoEmpty = bestState('claude', inputs(dir, { mode: 'auto' }), BASE)
  assert.ok(!autoEmpty.candidates.some((c) => c.id === 'poll'))

  const autoWithPoll = bestState('claude', inputs(dir, { mode: 'auto', polled: { claude: polledState } }), BASE)
  assert.equal(autoWithPoll.state.origin, 'poll')
  assert.ok(autoWithPoll.candidates.some((c) => c.id === 'poll'))

  // In poll mode a fresher foreign file still beats an older own poll.
  const older: QuotaState = { ...polledState, fetchedAt: (BASE - 30 * MIN) / 1000 }
  const pollMode = bestState('claude', inputs(dir, { mode: 'poll', polled: { claude: older } }), BASE)
  assert.equal(pollMode.state.origin, 'cache')
})

test('every enabled source appears among the candidates with its age and problem', () => {
  const dir = scratchDir('qsrc')
  writeCache(dir, 'claude-cache.json', (BASE - 3 * MIN) / 1000, 20)
  const r = bestState('claude', inputs(dir), BASE)
  assert.deepEqual(r.candidates.map((c) => c.id), ['cacheFile', 'statusline', 'claudeJson'])
  assert.equal(r.candidates[0].ok, true)
  assert.equal(Math.round(r.candidates[0].ageSec ?? -1), 180)
  assert.equal(r.candidates[1].ok, false)
  assert.ok(r.candidates[1].problem)
  assert.equal(r.candidates[1].ageSec, null)
})

test('the account hint is taken from claude.json even when another source wins', () => {
  const dir = scratchDir('qsrc')
  writeMirror(dir, BASE - MIN, 55)
  writeClaudeJson(dir, BASE - 20 * MIN, 33)
  const r = bestState('claude', inputs(dir), BASE)
  assert.equal(r.state.origin, 'statusline')
  assert.equal(typeof r.identityHint, 'string')
  assert.equal(r.identityHint?.length, 8)
})

test('with nothing readable the highest-ranked source explains why', () => {
  const dir = scratchDir('qsrc')
  const r = bestState('claude', inputs(dir), BASE)
  assert.equal(r.state.ok, false)
  assert.equal(r.state.problemKind, 'noFile')
  assert.equal(r.candidates.length, 3)
})

test('an empty order is reported as "no source enabled", not as a missing file', () => {
  const dir = scratchDir('qsrc')
  const r = bestState('claude', inputs(dir, { order: { claude: [] } }), BASE)
  assert.equal(r.state.problemKind, 'quotaOff')
  assert.deepEqual(r.candidates, [])
})

test('each provider reads its own order and no other: a provider the record has no entry for reads no source (2.0 §3 A3 rule 1)', () => {
  const dir = scratchDir('qsrc')
  // The record holds Codex's order alone: Claude reads none of it — never "the other one" by elimination.
  const claude = bestState('claude', inputs(dir, { order: { codex: ['cacheFile'] } }), BASE)
  assert.equal(claude.state.problemKind, 'quotaOff')
  assert.deepEqual(claude.candidates, [])
  // And the other way round: Claude's order alone, Codex reads none.
  const codex = bestState('codex', inputs(dir, { order: { claude: ['cacheFile', 'statusline'] } }), BASE)
  assert.equal(codex.state.problemKind, 'quotaOff')
  assert.deepEqual(codex.candidates, [])
  // Each with its own entry reads exactly that list, in that order.
  const both = inputs(dir, { order: { claude: ['statusline', 'claudeJson'], codex: ['transcript'] } })
  assert.deepEqual(bestState('claude', both, BASE).candidates.map((c) => c.id), ['statusline', 'claudeJson'])
  assert.deepEqual(bestState('codex', both, BASE).candidates.map((c) => c.id), ['transcript'])
})

test('codex: the transcript snapshot competes with the cache file on age', () => {
  const dir = scratchDir('qsrc')
  fs.writeFileSync(path.join(dir, 'codex-cache.json'), JSON.stringify({
    fetched_at: (BASE - 90 * MIN) / 1000, fail_count: 0,
    body: {
      rateLimits: { planType: 'plus' },
      rateLimitsByLimitId: {
        codex: { limitId: 'codex', primary: { usedPercent: 11, windowDurationMins: 300, resetsAt: null } },
      },
    },
  }))
  const snaps: CodexRateLimitsSnapshot[] = [{
    t: BASE - 4 * MIN, limitId: 'codex', limitName: null, planType: 'plus',
    primary: { usedPercent: 42, windowMinutes: 300, resetsAt: null }, secondary: null,
    credits: null, limitReached: false,
  }]
  const r = bestState('codex', inputs(dir, { transcript: () => snaps }), BASE)
  assert.equal(r.state.origin, 'transcript')
  assert.equal(r.state.windows[0].percent, 42)
  assert.deepEqual(r.candidates.map((c) => c.id), ['cacheFile', 'transcript'])
})

// ---------------------------------------------------------------------------
// The status line's extras: one session, carried beside the state, never in it.

test('the context reading comes from the status line even when another source wins', () => {
  const dir = scratchDir('qsrc')
  writeCache(dir, 'claude-cache.json', (BASE - MIN) / 1000, 20)
  writeMirror(dir, BASE - 12 * MIN, 55, { context_window: CONTEXT, cost: { total_cost_usd: 1.5 } })
  const r = bestState('claude', inputs(dir), BASE)
  // The cache file is fresher, so it decides the quota — and only the quota.
  assert.equal(r.state.origin, 'cache')
  assert.equal(r.state.windows[0].percent, 20)
  // 2.1.3 F1 (review R5-4, pinned and changed: 64 → 60 — the input's share, 120,000 of 200,000; the payload's
  // used_percentage is not read).
  assert.deepEqual(r.extras?.context,
    { used: 128_000, size: 200_000, usedPct: 60, fetchedAt: (BASE - 12 * MIN) / 1000 })
  assert.deepEqual(r.extras?.cost, { totalUsd: 1.5 })
  // The extras keep their own age: the mirror is eleven minutes older than the winner.
  assert.notEqual(r.extras?.context?.fetchedAt, r.state.fetchedAt)
  // And nothing of them is spliced into the state.
  assert.ok(!Object.keys(r.state).includes('context'))
  assert.equal(JSON.stringify(r.state).includes('128000'), false)
})

test('a status line without rate limits still yields its context reading', () => {
  const dir = scratchDir('qsrc')
  fs.writeFileSync(path.join(dir, 'mirror.json'), JSON.stringify({
    schema_version: 1, written_at: BASE - MIN, payload: { context_window: CONTEXT },
  }))
  const r = bestState('claude', inputs(dir), BASE)
  assert.equal(r.state.ok, false)
  assert.equal(r.extras?.context?.used, 128_000)
})

test('no status line means no context reading — never one derived from another source', () => {
  const dir = scratchDir('qsrc')
  writeCache(dir, 'claude-cache.json', (BASE - MIN) / 1000, 20)
  // Mirror not in the order at all.
  assert.equal(bestState('claude', inputs(dir, { order: { claude: ['cacheFile'] } }), BASE).extras, null)
  // Mirror in the order but absent from disk: read, and empty.
  const missing = bestState('claude', inputs(dir), BASE)
  assert.deepEqual(missing.extras, { context: null, cost: null, promptCache: null, model: null })
  // A mirror without a context block is an absence too, not a zero.
  writeMirror(dir, BASE - MIN, 55)
  assert.equal(bestState('claude', inputs(dir), BASE).extras?.context, null)
  // Codex has no status line, and no extras are invented for it.
  assert.equal(bestState('codex', inputs(dir), BASE).extras, null)
})

test('a context window without a size carries no percentage of its own', () => {
  const dir = scratchDir('qsrc')
  writeMirror(dir, BASE - MIN, 55, { context_window: { total_input_tokens: 40_000 } })
  const ctx = bestState('claude', inputs(dir), BASE).extras?.context
  assert.equal(ctx?.used, 40_000)
  assert.equal(ctx?.size, null)
  assert.equal(ctx?.usedPct, null)

  // Not even when the payload states one: the contract the views are written against is
  // "no size, no percent", so a bare number cannot slip past it.
  writeMirror(dir, BASE - MIN, 55, { context_window: { total_input_tokens: 40_000, used_percentage: 55 } })
  assert.equal(bestState('claude', inputs(dir), BASE).extras?.context?.usedPct, null)
})

test('the prompt cache rides along with the extras, stamped with the mirror\'s own time', () => {
  const dir = scratchDir('qsrc')
  writeCache(dir, 'claude-cache.json', (BASE - MIN) / 1000, 20)
  writeMirror(dir, BASE - 12 * MIN, 55, {
    prompt_cache: { warm: true, ttl: '1h', expires_at: (BASE + 30 * MIN) / 1000, hit_ratio: 0.9 },
  })
  const r = bestState('claude', inputs(dir), BASE)
  // The cache file is fresher and decides the quota; the prompt cache is the mirror's, with
  // the mirror's time — eleven minutes older than the winner's.
  assert.equal(r.state.origin, 'cache')
  // 1.8 A1 (pinned and changed): the reading also says whose cache it is and whose prices a cold
  // start pays — null here, where the payload names neither a session nor a model.
  assert.deepEqual(r.extras?.promptCache, {
    warm: true, ttl: '1h', expiresAt: BASE + 30 * MIN, hitRatio: 0.9, readAt: (BASE - 12 * MIN) / 1000,
    recacheIfCold: null, sessionId: null, model: null,
  })
  assert.notEqual(r.extras?.promptCache?.readAt, r.state.fetchedAt)
  // Nothing of it is spliced into the state, and a mirror without the block is an absence.
  assert.equal(JSON.stringify(r.state).includes('prompt'), false)
  writeMirror(dir, BASE - MIN, 55)
  assert.equal(bestState('claude', inputs(dir), BASE).extras?.promptCache, null)
})

test('the prompt cache names its session, its re-cache size and its model (1.8 A1, A4)', () => {
  const dir = scratchDir('qsrc')
  writeMirror(dir, BASE - 2 * MIN, 55, {
    session_id: '9d0eb37a-0000-4000-8000-000000000001',
    model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' },
    prompt_cache: { warm: true, ttl: '1h', expires_at: (BASE + 40 * MIN) / 1000, recache_tokens_if_cold: 152_300 },
  })
  assert.deepEqual(bestState('claude', inputs(dir), BASE).extras?.promptCache, {
    warm: true, ttl: '1h', expiresAt: BASE + 40 * MIN, hitRatio: null, readAt: (BASE - 2 * MIN) / 1000,
    recacheIfCold: 152_300, sessionId: '9d0eb37a-0000-4000-8000-000000000001', model: 'claude-opus-5-5',
  })
  // A session id out of its alphabet is no id, and a model without an id names no model.
  writeMirror(dir, BASE - 2 * MIN, 55, {
    session_id: '../../etc', model: { display_name: 'Opus' }, prompt_cache: { warm: true, ttl: '1h' },
  })
  const pc = bestState('claude', inputs(dir), BASE).extras?.promptCache
  assert.equal(pc?.sessionId, null)
  assert.equal(pc?.model, null)
})

test('2.1.1 audit A2-4: a reading dated more than five minutes ahead of the clock wins no race — one a minute ahead still does; the dated-ahead one stays in the candidate list', () => {
  const dir = scratchDir('qsrc')
  writeClaudeJson(dir, BASE - 20 * MIN, 33)
  // A minute ahead (clocks differ by seconds to minutes): still the freshest.
  writeCache(dir, 'claude-cache.json', (BASE + MIN) / 1000, 20)
  assert.equal(bestState('claude', inputs(dir), BASE).state.origin, 'cache')
  // A day ahead: no candidate for the race; claude.json wins.
  writeCache(dir, 'claude-cache.json', (BASE + 24 * 60 * MIN) / 1000, 12)
  const day = bestState('claude', inputs(dir), BASE)
  assert.equal(day.state.origin, 'claudeJson')
  assert.equal(day.state.windows[0].percent, 33)
  assert.equal(day.candidates.find((c) => c.id === 'cacheFile')?.ok, true, 'still listed with its age')
  // fetched_at in milliseconds (a writer that broke the format): the year ~55,800 — no candidate either.
  writeCache(dir, 'claude-cache.json', BASE, 12)
  assert.equal(bestState('claude', inputs(dir), BASE).state.origin, 'claudeJson')
})
