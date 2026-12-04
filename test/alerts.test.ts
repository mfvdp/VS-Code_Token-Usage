// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The alert hygiene rules, one test each. They are the reason the feature is
 * defensible at all: a warning that repeats itself is worse than none.
 */

import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  ACTION_DASHBOARD, ACTION_SNOOZE, AlertCfg, Alerts, DASHBOARD_COMMAND, nextLocalMidnight,
  usedThresholds,
} from '../src/alerts'
import { BudgetRow, BudgetSpec, identityOfBudget } from '../src/budget'
import { setBundle } from '../src/i18n'
import { MementoLike } from '../src/storage'
import { Forecast, PaceLevel, PaceVerdict, QuotaState, QuotaWindow } from '../src/types'
import { ROOT } from './helpers/nls'

const NOW = 1_700_000_000_000
const HOUR = 3_600_000

/** Records every update in order, so "persist before notify" is observable. */
class FakeMemento implements MementoLike {
  store = new Map<string, unknown>()
  calls: string[] = []

  get<T>(key: string, defaultValue: T): T {
    return this.store.has(key) ? (this.store.get(key) as T) : defaultValue
  }

  update(key: string, value: unknown): PromiseLike<void> {
    this.calls.push(`update:${key}`)
    if (value === undefined) this.store.delete(key)
    else this.store.set(key, value)
    return Promise.resolve()
  }
}

function cfg(over: Partial<AlertCfg> = {}): AlertCfg {
  return {
    thresholds: [],
    basis: 'used',
    requireAhead: false,
    minRemainingMinutes: 0,
    useItLoseIt: false,
    forecastLeadMinutes: 0,
    onPaceFast: false,
    windowCondition: 'any',
    ...over,
  }
}

function win(over: Partial<QuotaWindow> = {}): QuotaWindow {
  return {
    id: 'session:300',
    kind: 'session',
    label: '5 h',
    shortLabel: '5h',
    model: null,
    percent: 50,
    resetsAt: NOW + 3 * HOUR,
    windowMinutes: 300,
    limitReached: false,
    unlimited: false,
    ...over,
  }
}

/** A reading taken at `at` — alerts refuse to speak from a stale one. */
function quotaAt(at: number, windows: QuotaWindow[], over: Partial<QuotaState> = {}): QuotaState {
  return quota(windows, { fetchedAt: Math.floor(at / 1000), ...over })
}

function quota(windows: QuotaWindow[], over: Partial<QuotaState> = {}): QuotaState {
  return {
    source: 'claude',
    ok: true,
    fetchedAt: Math.floor(NOW / 1000),
    planType: 'max',
    windows,
    ...over,
  }
}

function verdict(level: PaceLevel): PaceVerdict {
  return { level, points: 12, ratio: 1.3, measuring: false, text: '12 points ahead of the clock' }
}

function forecast(over: Partial<Forecast> = {}): Forecast {
  return {
    state: 'eta',
    ratePerHour: 20,
    etaMs: NOW + 30 * 60_000,
    endPercent: 120,
    sustainablePerHour: 5,
    confidence: 'medium',
    basis: { samples: 8, spanMs: 2 * HOUR },
    text: '~empty in 30 min',
    ...over,
  }
}

interface Harness {
  alerts: Alerts
  memento: FakeMemento
  order: string[]
  messages: string[]
}

function harness(c: AlertCfg, answer: string | undefined = undefined, clock: () => number = () => NOW): Harness {
  const memento = new FakeMemento()
  const order: string[] = []
  const messages: string[] = []
  const alerts = new Alerts(memento, c, () => {}, (msg) => {
    order.push('notify')
    messages.push(msg)
    return Promise.resolve(answer)
  }, { staleAfterMs: 20 * 60_000, clock })
  const originalUpdate = memento.update.bind(memento)
  memento.update = (key: string, value: unknown) => {
    order.push('update')
    return originalUpdate(key, value)
  }
  return { alerts, memento, order, messages }
}

const noVerdicts = new Map<string, PaceVerdict>()
const noForecasts = new Map<string, Forecast>()

test('every trigger switched off means the module says nothing', async () => {
  const h = harness(cfg())
  const out = await h.alerts.evaluate([quota([win({ percent: 99 })])], noVerdicts, noForecasts, NOW)
  assert.equal(out.length, 0)
  assert.equal(h.messages.length, 0)
})

test('a threshold speaks once, and again only when a higher one breaks', async () => {
  const h = harness(cfg({ thresholds: [80, 90] }))
  const first = await h.alerts.evaluate([quota([win({ percent: 82 })])], noVerdicts, noForecasts, NOW)
  assert.equal(first.length, 1)
  assert.equal(first[0].kind, 'threshold')
  assert.match(first[0].message, /threshold 80 %/)

  const again = await h.alerts.evaluate([quota([win({ percent: 85 })])], noVerdicts, noForecasts, NOW + 60_000)
  assert.equal(again.length, 0, 'the same threshold must not speak twice')

  const higher = await h.alerts.evaluate([quota([win({ percent: 91 })])], noVerdicts, noForecasts, NOW + 120_000)
  assert.equal(higher.length, 1)
  assert.match(higher[0].message, /threshold 90 %/)
  assert.equal(h.messages.length, 2)
})

test('a new reset time is a new subject', async () => {
  const h = harness(cfg({ thresholds: [80] }))
  await h.alerts.evaluate([quota([win({ percent: 82 })])], noVerdicts, noForecasts, NOW)
  const nextCycle = await h.alerts.evaluate(
    [quotaAt(NOW + HOUR, [win({ percent: 82, resetsAt: NOW + 8 * HOUR })])], noVerdicts, noForecasts, NOW + HOUR,
  )
  assert.equal(nextCycle.length, 1)
})

test('a reset time that only jitters is the same cycle: four readings at 92 % one popup, a new cycle speaks again (1.12, Review 2 F3)', async () => {
  const h = harness(cfg({ thresholds: [90] }))
  const reset = NOW + 3 * HOUR
  // Claude Code's usage cache writes the reset with sub-second jitter, and two origins round it differently.
  const decisions: number[] = []
  for (const [i, jitter] of [0, 412, -230, 870].entries()) {
    const at = NOW + i * 60_000
    const out = await h.alerts.evaluate([quotaAt(at, [win({ percent: 92, resetsAt: reset + jitter })])], noVerdicts, noForecasts, at)
    decisions.push(out.length)
  }
  assert.deepEqual(decisions, [1, 0, 0, 0], 'one decision in one cycle')
  assert.equal(h.messages.length, 1, 'one popup')
  // The cycle keeps the name its first reading gave it.
  const entries = (h.memento.store.get('tokenPace.alerts') as { entries: Record<string, unknown> }).entries
  assert.deepEqual(Object.keys(entries), [`claude:session:300:${reset}`])
  // A reset further away than the jitter is a new cycle and speaks again.
  const next = NOW + 8 * HOUR
  const later = await h.alerts.evaluate([quotaAt(NOW + 4 * HOUR, [win({ percent: 92, resetsAt: next })])], noVerdicts, noForecasts, NOW + 4 * HOUR)
  assert.equal(later.length, 1)
  assert.equal(h.messages.length, 2)
})

test('several breached thresholds become one message per provider', async () => {
  const h = harness(cfg({ thresholds: [80, 90] }))
  const out = await h.alerts.evaluate([
    quota([
      win({ id: 'session:300', label: '5 h', percent: 82 }),
      win({ id: 'weekly_all:10080', kind: 'weekly', label: '7 d', percent: 95, resetsAt: NOW + 40 * HOUR }),
    ]),
  ], noVerdicts, noForecasts, NOW)

  assert.equal(out.length, 1)
  assert.equal(out[0].windowIds.length, 2)
  assert.equal(h.messages.length, 1)
  assert.match(h.messages[0], /5 h at 82 %/)
  assert.match(h.messages[0], /7 d at 95 %/)
})

test('a stale reading never triggers anything', async () => {
  const h = harness(cfg({ thresholds: [80] }))
  const old = quota([win({ percent: 99 })], { fetchedAt: Math.floor((NOW - 60 * 60_000) / 1000) })
  const out = await h.alerts.evaluate([old], noVerdicts, noForecasts, NOW)
  assert.equal(out.length, 0)

  const unknownAge = quota([win({ percent: 99 })], { fetchedAt: null })
  assert.equal((await h.alerts.evaluate([unknownAge], noVerdicts, noForecasts, NOW)).length, 0)

  const failed = quota([win({ percent: 99 })], { ok: false, problem: 'no token' })
  assert.equal((await h.alerts.evaluate([failed], noVerdicts, noForecasts, NOW)).length, 0)
})

test('a remaining threshold is the same statement as a used one', () => {
  assert.deepEqual(usedThresholds(cfg({ thresholds: [20, 10], basis: 'remaining' })), [80, 90])
  assert.deepEqual(usedThresholds(cfg({ thresholds: [90, 80, 80] })), [80, 90])
  assert.deepEqual(usedThresholds(cfg({ thresholds: [Number.NaN, 140, -3] })), [])
})

test('basis remaining reports what is left, and only past the line', async () => {
  const h = harness(cfg({ thresholds: [20], basis: 'remaining' }))
  assert.equal((await h.alerts.evaluate([quota([win({ percent: 75 })])], noVerdicts, noForecasts, NOW)).length, 0)
  const out = await h.alerts.evaluate([quota([win({ percent: 82 })])], noVerdicts, noForecasts, NOW + 60_000)
  assert.equal(out.length, 1)
  assert.match(out[0].message, /has 18 % left \(threshold 20 %\)/)
})

test('requireAhead waits for the pace verdict, and does not consume the threshold', async () => {
  const h = harness(cfg({ thresholds: [80], requireAhead: true }))
  const key = 'claude:session:300'

  const calm = new Map([[key, verdict('ok')]])
  assert.equal((await h.alerts.evaluate([quota([win({ percent: 82 })])], calm, noForecasts, NOW)).length, 0)

  const ahead = new Map([[key, verdict('warn')]])
  const out = await h.alerts.evaluate([quota([win({ percent: 82 })])], ahead, noForecasts, NOW + 60_000)
  assert.equal(out.length, 1)
})

test('a window that resets within minRemainingMinutes stays quiet', async () => {
  const h = harness(cfg({ thresholds: [80], minRemainingMinutes: 60 }))
  const soon = win({ percent: 95, resetsAt: NOW + 20 * 60_000 })
  assert.equal((await h.alerts.evaluate([quota([soon])], noVerdicts, noForecasts, NOW)).length, 0)

  // Same cycle, but now far enough from the reset: the threshold may still speak.
  const later = win({ percent: 95, resetsAt: NOW + 20 * 60_000 })
  const out = await h.alerts.evaluate([quota([later])], noVerdicts, noForecasts, NOW - 2 * HOUR)
  assert.equal(out.length, 1)
})

test('use it or lose it fires once for a barely used weekly window', async () => {
  const h = harness(cfg({ useItLoseIt: true }))
  const weekly = win({ id: 'weekly_all:10080', kind: 'weekly', label: '7 d', percent: 42, resetsAt: NOW + 30 * HOUR })
  const out = await h.alerts.evaluate([quota([weekly])], noVerdicts, noForecasts, NOW)
  assert.equal(out.length, 1)
  assert.equal(out[0].kind, 'useItLoseIt')
  assert.equal(out[0].level, 'info')
  assert.equal((await h.alerts.evaluate([quota([weekly])], noVerdicts, noForecasts, NOW + 60_000)).length, 0)

  const busy = win({ id: 'weekly_all:10080', kind: 'weekly', percent: 80, resetsAt: NOW + 30 * HOUR })
  assert.equal((await h.alerts.evaluate([quota([busy])], noVerdicts, noForecasts, NOW)).length, 0)
})

test('the forecast lead warns once, and never past a reset that comes first', async () => {
  const h = harness(cfg({ forecastLeadMinutes: 60 }))
  const key = 'claude:session:300'
  const w = win({ percent: 70 })

  const late = new Map([[key, forecast({ etaMs: NOW + 4 * HOUR })]])
  assert.equal((await h.alerts.evaluate([quota([w])], noVerdicts, late, NOW)).length, 0)

  const afterReset = new Map([[key, forecast({ etaMs: NOW + 3 * HOUR + 60_000 })]])
  assert.equal((await h.alerts.evaluate([quota([w])], noVerdicts, afterReset, NOW)).length, 0)

  const soon = new Map([[key, forecast()]])
  const out = await h.alerts.evaluate([quota([w])], noVerdicts, soon, NOW)
  assert.equal(out.length, 1)
  assert.equal(out[0].kind, 'forecast')
  assert.equal((await h.alerts.evaluate([quota([w])], noVerdicts, soon, NOW + 60_000)).length, 0)
})

test('onPaceFast speaks on the flip and then holds its peace', async () => {
  const h = harness(cfg({ onPaceFast: true }))
  const key = 'claude:session:300'
  const w = win({ percent: 60 })

  assert.equal(
    (await h.alerts.evaluate([quota([w])], new Map([[key, verdict('ok')]]), noForecasts, NOW)).length, 0,
  )
  const out = await h.alerts.evaluate([quota([w])], new Map([[key, verdict('warn')]]), noForecasts, NOW + 60_000)
  assert.equal(out.length, 1)
  assert.equal(out[0].kind, 'pace')
  assert.equal(
    (await h.alerts.evaluate([quota([w])], new Map([[key, verdict('warn2')]]), noForecasts, NOW + 120_000)).length,
    0,
  )
})

test('windowCondition decides which kinds may speak', async () => {
  const weekly = win({ id: 'weekly_all:10080', kind: 'weekly', label: '7 d', percent: 95, resetsAt: NOW + 40 * HOUR })
  const session = win({ percent: 95 })

  const only = harness(cfg({ thresholds: [90], windowCondition: 'weeklyOnly' }))
  const out = await only.alerts.evaluate([quota([session, weekly])], noVerdicts, noForecasts, NOW)
  assert.equal(out.length, 1)
  assert.deepEqual(out[0].windowIds, ['weekly_all:10080'])
})

test('the state is written before the notification is shown', async () => {
  const h = harness(cfg({ thresholds: [80] }))
  await h.alerts.evaluate([quota([win({ percent: 82 })])], noVerdicts, noForecasts, NOW)
  assert.deepEqual(h.order, ['update', 'notify'])
})

test('"Open Dashboard" is handed back as a command, not executed here', async () => {
  const h = harness(cfg({ thresholds: [80] }), ACTION_DASHBOARD)
  const out = await h.alerts.evaluate([quota([win({ percent: 82 })])], noVerdicts, noForecasts, NOW)
  assert.equal(out[0].command, DASHBOARD_COMMAND)
})

test('"Not today" snoozes until the next local midnight', async () => {
  const h = harness(cfg({ thresholds: [80, 90] }), ACTION_SNOOZE)
  const out = await h.alerts.evaluate([quota([win({ percent: 82 })])], noVerdicts, noForecasts, NOW)
  const until = out[0].snoozedUntil
  assert.ok(until !== undefined)
  assert.equal(until, nextLocalMidnight(NOW))
  assert.ok(until > NOW && until - NOW <= 24 * HOUR)
  const midnight = new Date(until)
  assert.equal(midnight.getHours(), 0)
  assert.equal(midnight.getMinutes(), 0)

  // Any moment inside the snooze — how far away midnight is depends on the
  // machine's zone, so the point is derived rather than assumed.
  const midway = NOW + Math.floor((until - NOW) / 2)
  const during = await h.alerts.evaluate(
    [quotaAt(midway, [win({ percent: 95 })])], noVerdicts, noForecasts, midway,
  )
  assert.equal(during.length, 0, 'a snooze silences everything, not just the threshold that caused it')

  const after = await h.alerts.evaluate(
    [quotaAt(until + 1, [win({ percent: 95, resetsAt: until + 3 * HOUR })])], noVerdicts, noForecasts, until + 1,
  )
  assert.equal(after.length, 1)
})

test('the buttons offered are always the same two', async () => {
  const memento = new FakeMemento()
  const seen: string[][] = []
  const alerts = new Alerts(memento, cfg({ thresholds: [80] }), () => {}, (_m, actions) => {
    seen.push(actions)
    return Promise.resolve(undefined)
  })
  await alerts.evaluate([quota([win({ percent: 82 })])], noVerdicts, noForecasts, NOW)
  assert.deepEqual(seen, [[ACTION_DASHBOARD, ACTION_SNOOZE]])
})

// ---------------------------------------------------------------------------
// Grouping: one message per provider and kind
// ---------------------------------------------------------------------------

test('several windows on a fast pace become one message per provider', async () => {
  const h = harness(cfg({ onPaceFast: true }))
  const session = win({ percent: 60 })
  const weekly = win({ id: 'weekly_all:10080', kind: 'weekly', label: '7 d', percent: 70, resetsAt: NOW + 40 * HOUR })
  const fast = new Map([
    ['claude:session:300', verdict('warn')],
    ['claude:weekly_all:10080', verdict('warn2')],
  ])

  const out = await h.alerts.evaluate([quota([session, weekly])], fast, noForecasts, NOW)

  assert.equal(out.length, 1, 'one window per popup would be a chain of dialogs')
  assert.equal(out[0].kind, 'pace')
  assert.deepEqual(out[0].windowIds, ['session:300', 'weekly_all:10080'])
  assert.equal(out[0].identities.length, 2)
  assert.equal(h.messages.length, 1)
  assert.match(h.messages[0], /^Claude pace: /)
  assert.match(h.messages[0], /5 h — /)
  assert.match(h.messages[0], /7 d — /)
})

test('several forecasts become one message per provider', async () => {
  const h = harness(cfg({ forecastLeadMinutes: 60 }))
  const session = win({ percent: 70 })
  const weekly = win({ id: 'weekly_all:10080', kind: 'weekly', label: '7 d', percent: 80, resetsAt: NOW + 40 * HOUR })
  const soon = new Map([
    ['claude:session:300', forecast()],
    ['claude:weekly_all:10080', forecast({ etaMs: NOW + 45 * 60_000 })],
  ])

  const out = await h.alerts.evaluate([quota([session, weekly])], noVerdicts, soon, NOW)

  assert.equal(out.length, 1)
  assert.equal(out[0].kind, 'forecast')
  assert.deepEqual(out[0].windowIds, ['session:300', 'weekly_all:10080'])
  assert.equal(h.messages.length, 1)
  assert.match(h.messages[0], /^Claude — on this pace: /)
  assert.match(h.messages[0], /5 h runs out/)
  assert.match(h.messages[0], /7 d runs out/)
})

test('a forecast is one whole sentence of four — in ~time or imminently, with the reset or without — in English and in German (1.10 B2 D3)', async () => {
  // 1.10 B2 D3: "in ~{0}" and "imminently" slotted into "{0} runs out {1}" took the English word order into every
  // language; each case is a sentence of its own now.
  const cases: Array<[Partial<QuotaWindow>, Partial<Forecast>, string, string]> = [
    [{}, {}, '5 h runs out in ~30m, before it resets (3h)', '5 h ist in ~30m erschöpft, noch vor dem Reset (3h)'],
    [{}, { etaMs: NOW - 60_000 }, '5 h runs out imminently, before it resets (3h)', '5 h ist in Kürze erschöpft, noch vor dem Reset (3h)'],
    [{ resetsAt: null }, {}, '5 h runs out in ~30m', '5 h ist in ~30m erschöpft'],
    [{ resetsAt: null }, { etaMs: NOW - 60_000 }, '5 h runs out imminently', '5 h ist in Kürze erschöpft'],
  ]
  const bundle = JSON.parse(readFileSync(join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  for (const k of ['in ~{0}', 'imminently', '{0} runs out {1}', '{0} runs out {1}, before it resets ({2})']) {
    assert.equal(bundle[k], undefined, `the German still has ${k}`)
  }
  for (const [w, f, english, german] of cases) {
    const say = async (): Promise<string> => {
      const h = harness(cfg({ forecastLeadMinutes: 60 }))
      await h.alerts.evaluate([quota([win({ percent: 70, ...w })])], noVerdicts, new Map([['claude:session:300', forecast(f)]]), NOW)
      assert.equal(h.messages.length, 1)
      return h.messages[0]
    }
    assert.equal(await say(), `Claude — on this pace: ${english}`)
    try {
      setBundle(bundle)
      const de = await say()
      assert.ok(de.endsWith(`: ${german}`), de)
      assert.equal(/runs out|imminently|before it resets/.test(de), false, de)
    } finally {
      setBundle(undefined)
    }
  }
})

test('no forecast warning for a window whose reset is already due — never "before it resets (reset due)" (1.11 D4)', async () => {
  // The reading describes a window whose reset has come: it is stale until the next reading brings the new window.
  // Its forecast ran out before that reset (etaMs < resetsAt), so the reset-first rule let it through, and
  // `relativeShort` of a past reset is "reset due".
  const key = 'claude:session:300'
  for (const resetsAt of [NOW - 30_000, NOW]) {
    const h = harness(cfg({ forecastLeadMinutes: 60 }))
    const out = await h.alerts.evaluate([quota([win({ percent: 70, resetsAt })])], noVerdicts,
      new Map([[key, forecast({ etaMs: NOW - 60_000 })]]), NOW)
    assert.deepEqual(out, [], String(resetsAt - NOW))
    assert.deepEqual(h.messages, [])
    assert.deepEqual(h.order, [], 'nothing was recorded as warned')
  }
  // A reset still ahead: the sentence as it was.
  const h = harness(cfg({ forecastLeadMinutes: 60 }))
  const out = await h.alerts.evaluate([quota([win({ percent: 70, resetsAt: NOW + 2 * HOUR })])], noVerdicts,
    new Map([[key, forecast({ etaMs: NOW + 10 * 60_000 })]]), NOW)
  assert.equal(out.length, 1)
  assert.equal(out[0].kind, 'forecast')
  assert.deepEqual(h.messages, ['Claude — on this pace: 5 h runs out in ~10m, before it resets (2h)'])
})

test('two barely used weekly windows become one friendly notice', async () => {
  const h = harness(cfg({ useItLoseIt: true }))
  const a = win({ id: 'weekly_all:10080', kind: 'weekly', label: '7 d', percent: 30, resetsAt: NOW + 30 * HOUR })
  const b = win({ id: 'weekly_opus:10080', kind: 'weekly', label: '7 d Opus', percent: 5, resetsAt: NOW + 30 * HOUR })

  const out = await h.alerts.evaluate([quota([a, b])], noVerdicts, noForecasts, NOW)

  assert.equal(out.length, 1)
  assert.equal(out[0].kind, 'useItLoseIt')
  assert.equal(out[0].level, 'info')
  assert.deepEqual(out[0].windowIds, ['weekly_all:10080', 'weekly_opus:10080'])
  assert.equal(h.messages.length, 1)
  assert.match(h.messages[0], /unused allowance does not carry over/)
  // Said once for the group, not once per window.
  assert.equal(h.messages[0].split('unused allowance').length, 2)
})

test('the first reading after a reset says at most one thing per provider and kind', async () => {
  const h = harness(cfg({ thresholds: [80], onPaceFast: true, forecastLeadMinutes: 60, useItLoseIt: true }))
  const hot = win({ percent: 92 })
  const alsoHot = win({ id: 'session_opus:300', label: '5 h Opus', percent: 88 })
  const codexHot = win({ id: 'codex:300', label: '5 h', percent: 95 })
  const codexWeek = win({ id: 'codex_weekly:10080', kind: 'weekly', label: '7 d', percent: 91, resetsAt: NOW + 40 * HOUR })

  const out = await h.alerts.evaluate(
    [quota([hot, alsoHot]), quota([codexHot, codexWeek], { source: 'codex' })],
    noVerdicts,
    noForecasts,
    NOW,
  )

  // One per provider — four windows, two popups, no chain.
  assert.equal(out.length, 2)
  assert.deepEqual(out.map((d) => d.source), ['claude', 'codex'])
  assert.equal(h.messages.length, 2)
  assert.match(h.messages[0], /^Claude quota: /)
  assert.match(h.messages[1], /^Codex quota: /)
})

test('a window that already spoke in one kind does not speak again in another', async () => {
  const h = harness(cfg({ thresholds: [80], onPaceFast: true }))
  const w = win({ percent: 95 })
  const fast = new Map([['claude:session:300', verdict('error')]])

  const out = await h.alerts.evaluate([quota([w])], fast, noForecasts, NOW)

  assert.equal(out.length, 1)
  assert.equal(out[0].kind, 'threshold')
  assert.equal(h.messages.length, 1)
})

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

const MONTH_START = '2026-09-01'

/**
 * A budget row as the model half hands it over. Written by hand rather than computed, so
 * the alert rules are tested against the shape and not against the analytics.
 */
function budget(over: Partial<BudgetRow> = {}): BudgetRow {
  const spec: BudgetSpec = {
    scope: over.scope ?? 'total',
    period: over.period ?? 'month',
    unit: over.unit ?? 'usd',
    limit: over.limit ?? 100,
  }
  const from = over.from ?? MONTH_START
  return {
    key: `${spec.scope}:${spec.period}:${spec.unit}`,
    identity: identityOfBudget(spec, from),
    label: 'All providers · this month',
    scope: spec.scope,
    period: spec.period,
    unit: spec.unit,
    from,
    to: '2026-09-20',
    last: '2026-09-30',
    limit: spec.limit,
    limitText: '$100',
    used: 85,
    usedText: '~$85',
    share: 85,
    shareText: '85 %',
    over: false,
    partial: false,
    covered: true,
    projected: null,
    projectedText: null,
    projectionBasis: null,
    projectedOver: false,
    unmeasurable: null,
    text: 'All providers · this month: ~$85 of $100 · 85 %',
    ...over,
  }
}

test('a budget percentage alone switches the module on', async () => {
  const h = harness(cfg({ budgetPercent: 80 }))
  const out = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget()])
  assert.equal(out.length, 1)
  assert.equal(out[0].kind, 'budget')
  assert.equal(out[0].source, 'total')
  assert.deepEqual(out[0].budgetKeys, ['total:month:usd'])
  assert.match(out[0].message, /Budget this month — past 80 %/)
  assert.match(out[0].message, /~\$85 of \$100 \(85 %\)/)
})

test('with no budget setting a budget row says nothing', async () => {
  const h = harness(cfg())
  assert.equal((await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget()])).length, 0)
  const zero = harness(cfg({ budgetPercent: 0 }))
  assert.equal((await zero.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget()])).length, 0)
})

test('a budget below the configured percentage stays quiet', async () => {
  const h = harness(cfg({ budgetPercent: 90 }))
  assert.equal((await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget()])).length, 0)
})

test('a budget speaks once per period, however often it is evaluated', async () => {
  const h = harness(cfg({ budgetPercent: 80 }))
  assert.equal((await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget()])).length, 1)
  const again = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW + HOUR, [budget({ share: 99, shareText: '99 %' })])
  assert.equal(again.length, 0, 'the same period must not speak twice')
  assert.equal(h.messages.length, 1)
})

test('a month budget stays silent for the whole period, even when other alerts save in between', async () => {
  // The "once per period" lives entirely in the state entry, so an entry that ages out
  // mid-period would let a 31-day period announce itself twice. Eighteen days in, a quota
  // threshold fires and rewrites the state; the month budget must survive that save.
  const DAY = 24 * HOUR
  const h = harness(cfg({ budgetPercent: 80, thresholds: [80] }))
  const first = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget()])
  assert.deepEqual(first.map((d) => d.kind), ['budget'])

  const later = NOW + 18 * DAY
  const threshold = await h.alerts.evaluate(
    [quotaAt(later, [win({ percent: 82 })])], noVerdicts, noForecasts, later, [budget()],
  )
  assert.deepEqual(threshold.map((d) => d.kind), ['threshold'], 'the budget has already spoken')

  const after = NOW + 19 * DAY
  const again = await h.alerts.evaluate([], noVerdicts, noForecasts, after, [budget({ share: 90, shareText: '90 %' })])
  assert.equal(again.length, 0, 'the same month must not speak twice')
  assert.equal(h.messages.length, 2)
})

test('a daily budget saving every day does not age out the month budget beside it', async () => {
  const DAY = 24 * HOUR
  const h = harness(cfg({ budgetPercent: 80 }))
  let months = 0
  for (let i = 0; i < 25; i++) {
    const at = NOW + i * DAY
    // A new day is a new identity, so the day budget speaks — and saves — every single day.
    const day = budget({ period: 'day', from: `2026-09-${String(2 + i).padStart(2, '0')}`, label: 'All providers · today' })
    const out = await h.alerts.evaluate([], noVerdicts, noForecasts, at, [day, budget()])
    months += out.filter((d) => /this month/.test(d.message)).length
  }
  assert.equal(months, 1, 'the month period announces itself exactly once')
  // The entry that keeps it quiet is kept current while the period runs, so no pruning
  // rule can reach it: its timestamp follows the last evaluation, not the announcement.
  const state = h.memento.store.get('tokenPace.alerts') as { entries: Record<string, { at: number }> }
  assert.equal(state.entries[budget().identity].at, NOW + 24 * DAY)
})

test('a new period is a new subject', async () => {
  const h = harness(cfg({ budgetPercent: 80 }))
  await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget()])
  const next = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW + 24 * HOUR, [budget({ from: '2026-10-01' })])
  assert.equal(next.length, 1, 'a new period start is a new identity')
})

test('raising the budget percentage mid-period can speak again, lowering it cannot', async () => {
  const h = harness(cfg({ budgetPercent: 80 }))
  await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget()])
  h.alerts.setConfig(cfg({ budgetPercent: 50 }))
  const lower = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW + HOUR, [budget()])
  assert.equal(lower.length, 0, 'only an escalation speaks')
  h.alerts.setConfig(cfg({ budgetPercent: 84 }))
  const higher = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW + 2 * HOUR, [budget()])
  assert.equal(higher.length, 1)
  assert.match(higher[0].message, /past 84 %/)
})

test('a period with no local data never speaks, however high the number looks', async () => {
  const h = harness(cfg({ budgetPercent: 80 }))
  // The gate is the *local* buckets, not a provider reading: there is nothing to be stale.
  const uncovered = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [
    budget({ covered: false, share: 300, shareText: '300 %' }),
    budget({ scope: 'claude', share: null, shareText: '–' }),
  ])
  assert.equal(uncovered.length, 0)
})

test('every budget of one period becomes one message', async () => {
  const h = harness(cfg({ budgetPercent: 80 }))
  const out = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [
    budget({ scope: 'claude', label: 'Claude Code · this month' }),
    budget({ scope: 'codex', unit: 'tokens', label: 'Codex · this month', limitText: '5M', usedText: '4.6M', share: 92, shareText: '92 %' }),
  ])
  assert.equal(out.length, 1)
  assert.equal(out[0].identities.length, 2)
  assert.equal(out[0].source, 'total', 'a message that mixes scopes belongs to no one provider')
  assert.match(out[0].message, /Claude Code · this month/)
  assert.match(out[0].message, /Codex · this month/)
  assert.equal(h.messages.length, 1)
})

test('two periods are two subjects and two messages', async () => {
  const h = harness(cfg({ budgetPercent: 80 }))
  const out = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [
    budget({ period: 'month' }),
    budget({ period: 'week', from: '2026-09-14', scope: 'claude' }),
  ])
  assert.equal(out.length, 2)
  assert.deepEqual(out.map((d) => d.source), ['total', 'claude'])
  assert.match(out[0].message, /Budget this month/)
  assert.match(out[1].message, /Budget this week/)
})

test('a money budget with unpriced models is announced as a lower bound', async () => {
  const h = harness(cfg({ budgetPercent: 80 }))
  const out = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget({ partial: true })])
  assert.match(out[0].message, /85 %, lower bound/)
})

test('a budget alert is persisted before it is shown', async () => {
  const h = harness(cfg({ budgetPercent: 80 }))
  await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget()])
  assert.deepEqual(h.order, ['update', 'notify'])
})

test('a snooze silences budgets too', async () => {
  const h = harness(cfg({ budgetPercent: 80 }), ACTION_SNOOZE)
  const first = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget()])
  assert.equal(first[0].snoozedUntil, nextLocalMidnight(NOW))
  // A minute later, still the same local day: a new period does not lift a snooze.
  const later = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW + 60_000, [budget({ from: '2026-10-01' })])
  assert.equal(later.length, 0)
})

test('the dashboard button works for a budget like for a quota', async () => {
  const h = harness(cfg({ budgetPercent: 80 }), ACTION_DASHBOARD)
  const out = await h.alerts.evaluate([], noVerdicts, noForecasts, NOW, [budget()])
  assert.equal(out[0].command, DASHBOARD_COMMAND)
})

test('the quota-only caller keeps working unchanged', async () => {
  const h = harness(cfg({ thresholds: [80], budgetPercent: 80 }))
  // Four arguments, exactly as `extension.ts` calls it today.
  const out = await h.alerts.evaluate([quota([win({ percent: 82 })])], noVerdicts, noForecasts, NOW)
  assert.equal(out.length, 1)
  assert.equal(out[0].kind, 'threshold')
})

test('a quota threshold and a budget in one evaluation stay two messages', async () => {
  const h = harness(cfg({ thresholds: [80], budgetPercent: 80 }))
  const out = await h.alerts.evaluate([quota([win({ percent: 82 })])], noVerdicts, noForecasts, NOW, [budget()])
  assert.deepEqual(out.map((d) => d.kind), ['threshold', 'budget'])
})

test('2.1.1 audit A3-7: "Not today" ends at the next local midnight on the two days the clocks change, too (Europe/Berlin)', () => {
  const saved = process.env.TZ
  process.env.TZ = 'Europe/Berlin'
  try {
    // The autumn day has 25 hours: 10:00 CET → midnight is 15 hours on (was 23:00 the same day).
    assert.equal(new Date(nextLocalMidnight(Date.parse('2026-10-25T10:00:00+01:00'))).toISOString(), '2026-10-25T23:00:00.000Z')
    // The spring day has 23 hours: 10:00 CEST → midnight is 14 hours on (was 01:00 the day after).
    assert.equal(new Date(nextLocalMidnight(Date.parse('2026-03-29T10:00:00+02:00'))).toISOString(), '2026-03-29T22:00:00.000Z')
    // An ordinary day, and a moment just before midnight.
    assert.equal(new Date(nextLocalMidnight(Date.parse('2026-07-01T10:00:00+02:00'))).toISOString(), '2026-07-01T22:00:00.000Z')
    assert.equal(new Date(nextLocalMidnight(Date.parse('2026-10-25T23:59:00+01:00'))).toISOString(), '2026-10-25T23:00:00.000Z')
  } finally {
    if (saved === undefined) delete process.env.TZ
    else process.env.TZ = saved
  }
})

test('2.1.3 R7-5: "Not today" answered the next morning snoozes until the midnight after the answer, not after the toast', async () => {
  // A toast raised at 23:50 local time, answered at 08:00 the next day.
  const raised = new Date(2026, 11, 4, 23, 50).getTime()
  const answered = new Date(2026, 11, 5, 8, 0).getTime()
  const h = harness(cfg({ thresholds: [50, 80] }), ACTION_SNOOZE, () => answered)
  const out = await h.alerts.evaluate([quotaAt(raised, [win({ percent: 55, resetsAt: raised + 40 * HOUR })])], noVerdicts, noForecasts, raised)
  assert.equal(out[0].snoozedUntil, new Date(2026, 11, 6, 0, 0).getTime())
  // Five minutes after the answer the next threshold says nothing that day.
  const later = answered + 5 * 60_000
  const during = await h.alerts.evaluate([quotaAt(later, [win({ percent: 85, resetsAt: raised + 40 * HOUR })])], noVerdicts, noForecasts, later)
  assert.equal(during.length, 0)
})
