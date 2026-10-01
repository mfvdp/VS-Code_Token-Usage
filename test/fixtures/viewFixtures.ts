// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A synthetic world for the view-model tests: an aggregator fed with invented transcript
 * lines, a quota history in a scratch directory, and two quota states.
 *
 * Everything is pinned to a fixed `NOW` and to the UTC zone so the assertions are the same
 * on every machine — a test that depends on the runner's time zone is a test that fails in
 * one continent.
 */

import * as path from 'path'
import { Aggregator, IngestContext } from '../../src/agg'
import { Config, sanitize } from '../../src/config'
import { DEFAULT_FORECAST_CONFIG } from '../../src/forecast'
import { QuotaHistory } from '../../src/quotaHistory'
import { DayRange, TimeConfig, rangeFor } from '../../src/time'
import { Cursor, QuotaState, QuotaWindow, Source } from '../../src/types'
import { Candidate, UiState, VmInput, defaultUiState } from '../../src/viewModel'
import { claudeLine, codexMeta, codexTokenCount, codexTurnContext, tmpDir } from './helpers'

/** 2026-09-03 12:00 UTC — a Thursday, so the week has three days in it. */
export const NOW = Date.UTC(2026, 8, 3, 12, 0, 0)
export const TODAY = '2026-09-03'
export const FINGERPRINT = 'ab12cd34'

export const CLAUDE_FILE = path.join('/virtual', 'claude', 'projects', '-home-t-alpha', 's1.jsonl')
export const CODEX_FILE = path.join('/virtual', 'codex', 'sessions', 'rollout-1.jsonl')

export function hoursAgo(n: number): number {
  return NOW - n * 3_600_000
}

export function daysAgo(n: number): number {
  return NOW - n * 86_400_000
}

export function makeConfig(over: Record<string, unknown> = {}): Config {
  // A fixed 24-hour clock: 'auto' follows the machine's locale, and the assertions that read
  // "09:00" must not turn into "09:00 AM" on a runner whose locale is en-US.
  return sanitize({
    'tokenPace.timezone': 'utc', 'tokenPace.startOfWeek': 'monday', 'tokenPace.resetHourCycle': 'h23', ...over,
  })
}

export function timeConfig(cfg: Config): TimeConfig {
  return {
    zone: cfg.timezone,
    dayBoundaryHour: cfg.dayBoundaryHour,
    startOfWeek: cfg.startOfWeek,
    hourCycle: cfg.resetHourCycle,
  }
}

function ctx(file: string, attribution: Config['attribution'] = 'none', isSub = false): IngestContext {
  return { isSub, file, attribution, projectSalt: 'salt', hashProjects: false }
}

/**
 * Three days of Claude usage, two of Codex, plus one bucket in the previous 30-day period
 * so period-over-period deltas have something to compare against, and one model the price
 * table does not know so the "lower bound" paths are exercised.
 */
export function buildAgg(attribution: Config['attribution'] = 'none'): Aggregator {
  const agg = new Aggregator()
  agg.attribution = attribution
  const cur: Cursor = { offset: 0, size: 0, ino: 1, dev: 1 }
  agg.cursors.set(CLAUDE_FILE, cur)
  const c = ctx(CLAUDE_FILE, attribution)

  let n = 0
  const claude = (ts: number, model: string, usage: Record<string, number>): void => {
    n++
    agg.addClaudeLine(claudeLine({
      id: `msg-${n}`, ts, model, final: true, cwd: '/home/t/alpha', sessionId: 'sess-alpha',
      usage: {
        input: usage.input ?? 0,
        cacheWrite: usage.cacheWrite ?? 0,
        cacheWrite1h: usage.cacheWrite1h ?? 0,
        cacheRead: usage.cacheRead ?? 0,
        output: usage.output ?? 0,
        thinking: usage.thinking ?? 0,
      },
    }), c)
  }

  // Today, three hours of work.
  claude(Date.UTC(2026, 8, 3, 9, 0), 'claude-opus-4-6', { input: 4000, cacheWrite: 2000, cacheWrite1h: 500, cacheRead: 90000, output: 3000, thinking: 900 })
  claude(Date.UTC(2026, 8, 3, 10, 30), 'claude-sonnet-4-6', { input: 1500, cacheWrite: 800, cacheRead: 40000, output: 1200 })
  claude(Date.UTC(2026, 8, 3, 11, 15), 'claude-experimental-x', { input: 700, cacheRead: 2000, output: 400 })
  // Yesterday and the day before.
  claude(Date.UTC(2026, 8, 2, 14, 0), 'claude-opus-4-6', { input: 2500, cacheWrite: 1000, cacheRead: 55000, output: 1800 })
  claude(Date.UTC(2026, 8, 1, 9, 30), 'claude-opus-4-6', { input: 1800, cacheWrite: 700, cacheRead: 30000, output: 1400 })
  claude(Date.UTC(2026, 7, 28, 16, 0), 'claude-sonnet-4-6', { input: 900, cacheRead: 12000, output: 700 })
  // Inside the previous 30-day period, so the deltas are not "new".
  claude(Date.UTC(2026, 6, 20, 10, 0), 'claude-opus-4-6', { input: 3000, cacheWrite: 900, cacheRead: 20000, output: 2100 })

  const codexCur: Cursor = { offset: 0, size: 0, ino: 2, dev: 1 }
  agg.cursors.set(CODEX_FILE, codexCur)
  const x = ctx(CODEX_FILE, attribution)
  agg.addCodexLine(codexMeta({ ts: Date.UTC(2026, 8, 2, 8, 0), id: 'thread-1', cwd: '/home/t/beta' }), codexCur, x)
  agg.addCodexLine(codexTurnContext(Date.UTC(2026, 8, 2, 8, 0), 'gpt-5.3-codex'), codexCur, x)
  agg.addCodexLine(codexTokenCount({
    ts: Date.UTC(2026, 8, 2, 8, 30),
    total: { total: 12000, input: 9000, cached: 6000, output: 3000, reasoning: 800 },
    last: { total: 12000, input: 9000, cached: 6000, output: 3000, reasoning: 800 },
  }), codexCur, x)
  agg.addCodexLine(codexTokenCount({
    ts: Date.UTC(2026, 8, 3, 10, 0),
    total: { total: 20000, input: 14000, cached: 10000, output: 6000, reasoning: 1500 },
    last: { total: 8000, input: 5000, cached: 4000, output: 3000, reasoning: 700 },
  }), codexCur, x)
  return agg
}

export function makeHistory(dir?: string): QuotaHistory {
  const file = path.join(dir ?? tmpDir('tp-vm'), 'quotaHistory.json')
  return new QuotaHistory(file, 30)
}

export function win(over: Partial<QuotaWindow> = {}): QuotaWindow {
  return {
    id: 'session:300',
    kind: 'session',
    label: '5 h',
    shortLabel: '5h',
    model: null,
    percent: 40,
    resetsAt: NOW + 2 * 3_600_000,
    windowMinutes: 300,
    limitReached: false,
    unlimited: false,
    ...over,
  }
}

export function state(source: Source, over: Partial<QuotaState> = {}): QuotaState {
  return {
    source,
    ok: true,
    origin: 'poll',
    fetchedAt: Math.round((NOW - 5 * 60_000) / 1000),
    planType: source === 'claude' ? 'max20' : 'pro',
    windows: [win(), win({ id: 'weekly_all:10080', kind: 'weekly', label: '7 d', shortLabel: '7d', percent: 62, resetsAt: NOW + 3 * 86_400_000, windowMinutes: 10080 })],
    ...over,
  }
}

/** A rising series of readings for one window, so the forecast has a slope to find. */
export function fillHistory(history: QuotaHistory, source: Source = 'claude', windowId = 'session:300'): void {
  for (let i = 8; i >= 0; i--) {
    const t = NOW - i * 15 * 60_000
    history.add(
      {
        source,
        ok: true,
        origin: 'poll',
        fetchedAt: Math.round(t / 1000),
        planType: null,
        windows: [win({ id: windowId, percent: 40 - i * 3 })],
      },
      FINGERPRINT,
      t,
    )
  }
}

export interface FixtureOptions {
  cfg?: Config
  agg?: Aggregator
  history?: QuotaHistory
  quotas?: QuotaState[]
  ui?: Partial<UiState>
  range?: DayRange
}

export function makeInput(o: FixtureOptions = {}): VmInput {
  const cfg = o.cfg ?? makeConfig()
  const agg = o.agg ?? buildAgg()
  const history = o.history ?? makeHistory()
  const ui: UiState = { ...defaultUiState(cfg), ...o.ui }
  const range = o.range ?? rangeFor('30d', NOW, timeConfig(cfg), agg.stats().oldestDay ?? TODAY)
  const candidates: Record<Source, Candidate[]> = {
    claude: [{ id: 'cacheFile', ok: true, ageSec: 180 }, { id: 'poll', ok: false, ageSec: null, problem: 'no token' }],
    codex: [{ id: 'transcript', ok: true, ageSec: 7200 }],
    // 2.0 P5: Gemini CLI has no quota source (§3 B6) — the quota manager's table holds an empty list for it.
    gemini: [],
  }
  return {
    quotas: o.quotas ?? [state('claude'), state('codex')],
    agg,
    history,
    cfg,
    now: NOW,
    range,
    ui,
    leader: true,
    candidates,
    drift: { claude: ['spend.used.amount_minor'], codex: [], gemini: [] },
    dataFiles: { roots: ['~/.claude', '~/.codex'], files: 2 },
    snapshotBytes: 40960,
    consent: 'granted',
    bridge: null,
    fingerprints: { claude: FINGERPRINT, codex: FINGERPRINT, gemini: '' },
    forecastCfg: DEFAULT_FORECAST_CONFIG,
  }
}

/** 1.6 N7: the two agents of `agentShareAgg`, by id. */
export const SHARE_AGENTS = { recent: 'a0000000000000001', long: 'a0000000000000002' } as const

/**
 * 1.6 N7: a small Claude world whose subagent shares are known by hand, over the two Claude
 * windows of `state('claude')` — 5 h from 09:00 to NOW, 7 d from four days back to NOW:
 *
 *   main   11:00         1 000 in +   500 out = 1 500
 *   agent  11:30 (recent) 3 000 in + 1 500 out = 4 500
 *   agent  10:30 (long)   1 000 in             = 1 000   — its first line eight days back: 2 000 in
 *   main   08:59         2 000 in             = 2 000   — hour 8, outside the 5 h window
 *   main   three days back 2 000 in           = 2 000
 *
 * so the 5 h window counts 7K with 5.5K of subagents (79 %) and the 7 d window 11K (50 %); the
 * agent records hold 7.5K (the long agent whole), the subagent hour buckets of the last seven
 * days 5.5K. `asMain` writes the two agents' lines as main-session lines instead: the same tokens
 * in the same hours, no subagent. Codex has one line in the 5 h window, so its card has tokens too.
 */
export function agentShareAgg(o: { asMain?: boolean } = {}): Aggregator {
  const agg = new Aggregator()
  const slug = path.join('/virtual', 'claude', 'projects', '-home-t-alpha')
  const main = path.join(slug, 's1.jsonl')
  const agentFile = (id: string): string => path.join(slug, 's1', 'subagents', `agent-${id}.jsonl`)
  let ino = 10
  const line = (file: string, isSub: boolean, id: string, ts: number, input: number, output: number, agentId?: string): void => {
    if (!agg.cursors.has(file)) agg.cursors.set(file, { offset: 0, size: 0, ino: ino++, dev: 1 })
    agg.addClaudeLine(claudeLine({
      id, ts, model: 'claude-opus-4-6', final: true, cwd: '/home/t/alpha', sessionId: 's1', agentId,
      usage: { input, output },
    }), ctx(file, 'none', isSub))
  }
  const agent = (agentId: string, id: string, ts: number, input: number, output: number): void => {
    if (o.asMain === true) line(main, false, id, ts, input, output)
    else line(agentFile(agentId), true, id, ts, input, output, agentId)
  }
  line(main, false, 'm-1', Date.UTC(2026, 8, 3, 11, 0), 1000, 500)
  agent(SHARE_AGENTS.recent, 'a-1', Date.UTC(2026, 8, 3, 11, 30), 3000, 1500)
  agent(SHARE_AGENTS.long, 'l-1', daysAgo(8), 2000, 0)
  agent(SHARE_AGENTS.long, 'l-2', Date.UTC(2026, 8, 3, 10, 30), 1000, 0)
  line(main, false, 'm-2', Date.UTC(2026, 8, 3, 8, 59), 2000, 0)
  line(main, false, 'm-3', daysAgo(3), 2000, 0)
  const codexCur: Cursor = { offset: 0, size: 0, ino: ino++, dev: 1 }
  agg.cursors.set(CODEX_FILE, codexCur)
  const x = ctx(CODEX_FILE)
  agg.addCodexLine(codexMeta({ ts: hoursAgo(2), id: 'thread-1', cwd: '/home/t/beta' }), codexCur, x)
  agg.addCodexLine(codexTurnContext(hoursAgo(2), 'gpt-5.3-codex'), codexCur, x)
  agg.addCodexLine(codexTokenCount({
    ts: hoursAgo(1),
    total: { total: 12000, input: 9000, cached: 6000, output: 3000, reasoning: 800 },
    last: { total: 12000, input: 9000, cached: 6000, output: 3000, reasoning: 800 },
  }), codexCur, x)
  return agg
}

/**
 * 1.8 A: one main Claude Code session of `sessionId` in `agg` — its first line `firstAt` (the start
 * the Agents tree names it by, an hour before `at` unless given) and its newest reply at `at`, which
 * wrote `write` tokens of the prompt cache's 1-hour kind (`ttl: '1h'`, the default) or of the 5-minute
 * kind (`ttl: '5m'`) and read `read` — so `MainRec.lastRequest` is { at, ttl, context: input + write +
 * read + output, model }. Invented figures; the session id names the transcript file, as Claude Code's do.
 */
export function addCacheSession(agg: Aggregator, o: {
  sessionId: string; at: number; model?: string; ttl?: '1h' | '5m'; write?: number; read?: number;
  input?: number; output?: number; firstAt?: number
}): void {
  const file = path.join('/virtual', 'claude', 'projects', '-home-t-alpha', `${o.sessionId}.jsonl`)
  if (!agg.cursors.has(file)) agg.cursors.set(file, { offset: 0, size: 0, ino: 100 + agg.cursors.size, dev: 1 })
  const model = o.model ?? 'claude-opus-5-5'
  const first = o.firstAt ?? o.at - 3_600_000
  const c = ctx(file)
  const reply = (id: string, ts: number, usage: Record<string, number>): void => {
    agg.addClaudeLine(claudeLine({ id, ts, model, final: true, cwd: '/home/t/alpha', sessionId: o.sessionId, usage }), c)
  }
  // The first reply only read the cache (no class of its own); the newest one decides the class.
  if (first < o.at) reply(`${o.sessionId}-first`, first, { input: 10, cacheRead: 1000, output: 10 })
  const write = o.write ?? 2000
  reply(`${o.sessionId}-last`, o.at, {
    input: o.input ?? 300, cacheWrite: write, cacheWrite1h: (o.ttl ?? '1h') === '1h' ? write : 0,
    cacheRead: o.read ?? 150_000, output: o.output ?? 0,
  })
}

/** 2.0 P7: the synthetic Gemini CLI recording the view tests count from — a path below no real root. */
export const GEMINI_FILE = path.join('/virtual', 'gemini-home', 'tmp', 'app', 'chats', 'session-2026-09-03T08-00-0a1b2c3d.jsonl')

/**
 * 2.0 P7: one Gemini CLI response at `at` into `agg` — a `gemini` message record with its tokens, read by the reader
 * itself (`addGeminiLine`), so the bucket is what a recording gives. `id` must be new to the file (the dedupe, §0a.6).
 */
export function addGeminiResponse(
  agg: Aggregator, at: number, id: string,
  tokens: { input: number; output: number; cached?: number; thoughts?: number; tool?: number; total?: number } = { input: 4000, output: 500, cached: 1000 },
  model = 'gemini-2.5-flash',
): void {
  if (!agg.cursors.has(GEMINI_FILE)) agg.cursors.set(GEMINI_FILE, { offset: 0, size: 0, ino: 77, dev: 1 } as Cursor)
  const t = { cached: 0, thoughts: 0, tool: 0, ...tokens }
  const total = tokens.total ?? t.input + t.output + t.thoughts + t.tool
  const line = JSON.stringify({ id, timestamp: new Date(at).toISOString(), type: 'gemini', model, tokens: { ...t, total } })
  const counted = agg.addGeminiLine(line, agg.cursors.get(GEMINI_FILE)!, ctx(GEMINI_FILE))
  if (!counted) throw new Error(`the Gemini response ${id} was not counted`)
}
