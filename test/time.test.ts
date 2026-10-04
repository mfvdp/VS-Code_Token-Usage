// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { setBundle, setLocale } from '../src/i18n'
import {
  addDays, ageText, attemptWhen, calendarDayOf, calendarWeekdayOf, clockStamp, dayCount, dayOf, dayOfHour, daysBetween, formatReset,
  formatTime, hourIndex, lastDays, lastFailureText, localHourOfDay, monthOf, nextAttemptWords, PARTS_MEMO_FROM_MS, PARTS_MEMO_MAX,
  previousRange, rangeFor, refreshWords, relativeShort, relativeTime, resetClock, resetTimeMemos, resolveZone, retryWords, TimeConfig,
  weekdayOf, weekdayWords, formatDay,
} from '../src/time'
import { intlTag, LanguageId, LANGUAGES, resolveLanguage } from '../src/languages'
import { compact, decimalText, full, percentOf } from '../src/render'
import { QuotaState } from '../src/types'
import { ROOT } from './helpers/nls'

const utc: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
const berlin: TimeConfig = { ...utc, zone: 'Europe/Berlin' }
const ny: TimeConfig = { ...utc, zone: 'America/New_York' }
const system: TimeConfig = { ...utc, zone: 'system' }

/** 2026-09-03 is a Thursday — every range assertion below is anchored to it. */
const NOW = Date.UTC(2026, 8, 3, 12, 0)

test('resolveZone: aliases, IANA names and the silent fallback', () => {
  assert.equal(resolveZone('system'), undefined)
  assert.equal(resolveZone(''), undefined)
  assert.equal(resolveZone('utc'), 'UTC')
  assert.equal(resolveZone('UTC'), 'UTC')
  assert.equal(resolveZone('Europe/Berlin'), 'Europe/Berlin')
  assert.equal(resolveZone('Mars/Olympus'), undefined)
  assert.equal(resolveZone('Europe/Berlin; DROP'), undefined)
})

test('dayOf maps one instant to different days per zone', () => {
  const ms = Date.UTC(2026, 0, 1, 23, 30)
  assert.equal(dayOf(ms, utc), '2026-01-01')
  assert.equal(dayOf(ms, berlin), '2026-01-02')
  assert.equal(dayOf(ms, ny), '2026-01-01')
})

test('an invalid zone behaves exactly like the system zone', () => {
  const ms = Date.UTC(2026, 5, 15, 4, 5)
  assert.equal(dayOf(ms, { ...utc, zone: 'Mars/Olympus' }), dayOf(ms, system))
  assert.equal(localHourOfDay(hourIndex(ms), { ...utc, zone: 'Nope' }), localHourOfDay(hourIndex(ms), system))
})

test('dayBoundaryHour moves the small hours to the previous day', () => {
  const ms = Date.UTC(2026, 2, 10, 3, 0)
  assert.equal(dayOf(ms, utc), '2026-03-10')
  assert.equal(dayOf(ms, { ...utc, dayBoundaryHour: 6 }), '2026-03-09')
  assert.equal(dayOf(Date.UTC(2026, 2, 10, 6, 0), { ...utc, dayBoundaryHour: 6 }), '2026-03-10')
  // Out-of-range settings are clamped, never applied as-is.
  assert.equal(dayOf(ms, { ...utc, dayBoundaryHour: 99 }), dayOf(ms, { ...utc, dayBoundaryHour: 23 }))
  assert.equal(dayOf(ms, { ...utc, dayBoundaryHour: NaN }), '2026-03-10')
})

test('hour helpers: index, day of an hour bucket, local hour, month', () => {
  const ms = Date.UTC(2026, 0, 1, 23, 30)
  const h = hourIndex(ms)
  assert.equal(h, Math.floor(ms / 3_600_000))
  assert.equal(dayOfHour(h, utc), '2026-01-01')
  assert.equal(dayOfHour(h, berlin), '2026-01-02')
  assert.equal(localHourOfDay(h, utc), 23)
  assert.equal(localHourOfDay(h, berlin), 0)
  assert.equal(monthOf('2026-01-01'), '2026-01')
})

test('weekdayOf is relative to the configured start of week', () => {
  assert.equal(weekdayOf('2026-09-03', utc), 3)
  assert.equal(weekdayOf('2026-09-03', { ...utc, startOfWeek: 'sunday' }), 4)
  assert.equal(weekdayOf('2026-08-31', utc), 0)
})

test('addDays / daysBetween / dayCount are calendar arithmetic, DST included', () => {
  assert.equal(addDays('2026-02-28', 1), '2026-03-01')
  assert.equal(addDays('2026-03-29', -1), '2026-03-28')
  assert.equal(addDays('2026-01-01', -1), '2025-12-31')
  assert.deepEqual(daysBetween('2026-01-30', '2026-02-02'),
    ['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02'])
  assert.deepEqual(daysBetween('2026-02-02', '2026-01-30'), [])
  assert.deepEqual(daysBetween('nope', '2026-01-30'), [])
  assert.equal(dayCount('2026-01-01', '2026-01-01'), 1)
  assert.equal(dayCount('2026-01-01', '2026-01-07'), 7)
})

test('lastDays ends on the zone-local today', () => {
  assert.deepEqual(lastDays(3, NOW, utc), ['2026-09-01', '2026-09-02', '2026-09-03'])
  assert.deepEqual(lastDays(1, Date.UTC(2026, 8, 3, 23, 30), berlin), ['2026-09-04'])
  assert.deepEqual(lastDays(0, NOW, utc), [])
})

test('rangeFor covers every preset', () => {
  const r = (p: Parameters<typeof rangeFor>[0], cfg = utc, first?: string) => {
    const x = rangeFor(p, NOW, cfg, first)
    return `${x.from}..${x.to}`
  }
  assert.equal(r('today'), '2026-09-03..2026-09-03')
  assert.equal(r('yesterday'), '2026-09-02..2026-09-02')
  assert.equal(r('7d'), '2026-08-28..2026-09-03')
  assert.equal(r('30d'), '2026-08-05..2026-09-03')
  assert.equal(r('90d'), '2026-06-06..2026-09-03')
  assert.equal(r('thisWeek'), '2026-08-31..2026-09-03')
  assert.equal(r('thisWeek', { ...utc, startOfWeek: 'sunday' }), '2026-08-30..2026-09-03')
  assert.equal(r('thisMonth'), '2026-09-01..2026-09-03')
  assert.equal(r('lastMonth'), '2026-08-01..2026-08-31')
  assert.equal(r('year'), '2026-01-01..2026-09-03')
  assert.equal(r('all', utc, '2025-11-20'), '2025-11-20..2026-09-03')
  // No first day known: claiming coverage back to the epoch would be a lie.
  assert.equal(r('all'), '2026-09-03..2026-09-03')
  assert.equal(rangeFor('7d', NOW, utc).label, 'Last 7 days')
  assert.equal(rangeFor('all', NOW, utc).preset, 'all')
})

test('1.13 lead fix after Review 2 (pinned and changed: Review 1 F1 gave a hand-picked range\'s label the words\' arrow, ← right to left; Review 2 F2 — the label is data every outlet shares and keeps → under rtl and ltr alike, the days as they are; a Quick Pick adds its own arrow)', () => {
  const i18n = require('../src/i18n') as typeof import('../src/i18n')
  try {
    i18n.setDir('rtl')
    const r = rangeFor({ from: '2026-01-01', to: '2026-01-31' }, NOW, utc)
    assert.equal(r.label, '2026-01-01 → 2026-01-31')
    assert.equal(r.label.includes('←'), false)
    assert.deepEqual([r.from, r.to, r.preset], ['2026-01-01', '2026-01-31', 'custom'])
    // The same label the page's range grammar takes as one unit: two ISO days with → and plain spaces between.
    assert.match(r.label, /^\d{4}-\d{2}-\d{2} → \d{4}-\d{2}-\d{2}$/)
  } finally {
    i18n.setDir(undefined)
  }
  assert.equal(rangeFor({ from: '2026-01-01', to: '2026-01-31' }, NOW, utc).label, '2026-01-01 → 2026-01-31')
})

test('custom ranges are validated, ordered and clamped to five years', () => {
  const ok = rangeFor({ from: '2026-01-01', to: '2026-01-31' }, NOW, utc)
  assert.equal(ok.preset, 'custom')
  assert.equal(ok.label, '2026-01-01 → 2026-01-31')
  const flipped = rangeFor({ from: '2026-01-31', to: '2026-01-01' }, NOW, utc)
  assert.equal(flipped.from, '2026-01-01')
  assert.equal(flipped.to, '2026-01-31')
  const huge = rangeFor({ from: '2000-01-01', to: '2026-09-03' }, NOW, utc)
  assert.equal(dayCount(huge.from, huge.to), 1826)
  assert.equal(huge.to, '2026-09-03')
  const junk = rangeFor({ from: 'x', to: 'y' }, NOW, utc)
  assert.equal(junk.from, '2026-09-03')
})

test('previousRange is the equally long span right before — except for all', () => {
  const prev7 = previousRange(rangeFor('7d', NOW, utc))
  assert.deepEqual([prev7?.from, prev7?.to], ['2026-08-21', '2026-08-27'])
  assert.equal(prev7?.label, 'Previous 7 days')
  const prevToday = previousRange(rangeFor('today', NOW, utc))
  assert.deepEqual([prevToday?.from, prevToday?.to], ['2026-09-02', '2026-09-02'])
  assert.equal(prevToday?.label, 'Previous day')
  const prevMonth = previousRange(rangeFor('lastMonth', NOW, utc))
  assert.deepEqual([prevMonth?.from, prevMonth?.to], ['2026-07-01', '2026-07-31'])
  assert.equal(previousRange(rangeFor('all', NOW, utc)), null)
})

test('relativeShort: compact countdown, never negative', () => {
  const now = 0
  assert.equal(relativeShort(now + (2 * 3600 + 14 * 60) * 1000, now), '2h14m')
  assert.equal(relativeShort(now + 45 * 60_000, now), '45m')
  assert.equal(relativeShort(now + (3 * 24 + 5) * 3_600_000, now), '3d 5h')
  assert.equal(relativeShort(now + 3 * 24 * 3_600_000, now), '3d')
  assert.equal(relativeShort(now + 2 * 3_600_000, now), '2h')
  assert.equal(relativeShort(now + 30_000, now), '<1m')
  assert.equal(relativeShort(now - 1, now), 'reset due')
  assert.equal(relativeShort(now, now), 'reset due')
})

test('formatReset: every format, and nothing at all without a reset time', () => {
  const now = Date.UTC(2026, 8, 3, 3, 46)
  const soon = Date.UTC(2026, 8, 3, 6, 0)          // 2 h 14 min ahead
  const monday = Date.UTC(2026, 8, 7, 6, 0)         // more than a day ahead
  assert.equal(formatReset(null, now, 'both', utc), '')
  assert.equal(formatReset(soon, now, 'none', utc), '')
  assert.equal(formatReset(soon, now, 'relative', utc), '2h14m')
  assert.equal(formatReset(soon, now, 'absolute', utc), '06:00')
  assert.equal(formatReset(soon, now, 'both', utc), '06:00 (in 2h14m)')
  assert.equal(formatReset(soon, now, 'absolute', { ...utc, hourCycle: 'h12' }), '06:00 AM')
  // Weekday prefix once the day is no longer obvious.
  assert.equal(formatReset(monday, now, 'absolute', utc), 'Mo 06:00')
  assert.equal(formatReset(monday, now, 'both', utc), 'Mo 06:00 (in 4d 2h)')
  // Past reset: a countdown would go negative, so it says what is actually true.
  assert.equal(formatReset(now - 60_000, now, 'relative', utc), 'reset due')
  assert.equal(formatReset(now - 60_000, now, 'both', utc), '03:45 (reset due)')
  // Zone-aware: the same instant, a different wall clock.
  assert.equal(formatReset(soon, now, 'absolute', berlin), '08:00')
})

test('formatReset says "reset due" only once the reset is actually due', () => {
  const now = Date.UTC(2026, 8, 3, 3, 46)
  for (const ahead of [1, 1000, 60_000, 3_600_000]) {
    assert.notEqual(formatReset(now + ahead, now, 'relative', utc), 'reset due')
    assert.doesNotMatch(formatReset(now + ahead, now, 'both', utc), /reset due/)
  }
  assert.equal(formatReset(now, now, 'relative', utc), 'reset due')
  assert.equal(formatReset(now - 1, now, 'relative', utc), 'reset due')
})

test('a reset string never carries the verb the views put in front of it', () => {
  // The dashboard prints " · resets " before the countdown; a "resets" in here would come
  // out as "resets reset due".
  const now = Date.UTC(2026, 8, 3, 3, 46)
  for (const at of [now - 60_000, now, now + 60_000, now + 5 * 86_400_000]) {
    for (const fmt of ['relative', 'absolute', 'both'] as const) {
      assert.doesNotMatch(formatReset(at, now, fmt, utc), /resets/)
    }
  }
})

/**
 * 1.11 D12: the moment of the settings' examples (T15's fixture) — a reset at 06:00, 2 h 14 min ahead —, one more than a
 * day ahead (the weekday in front) and one a minute past, each in every format.
 */
const D12_NOW = Date.UTC(2026, 8, 28, 3, 46)
const D12_AT = { soon: Date.UTC(2026, 8, 28, 6, 0), far: Date.UTC(2026, 9, 2, 6, 0), past: D12_NOW - 60_000 } as const
function d12Resets(cfg: TimeConfig): string[] {
  return (['soon', 'far', 'past'] as const).flatMap((at) =>
    (['relative', 'absolute', 'both'] as const).map((fmt) => formatReset(D12_AT[at], D12_NOW, fmt, cfg)))
}

test('formatReset\'s both form is one whole message — English and German byte-identical to 1.10 (b89ff43) in every format, due and not, both hour cycles; a language writes its own brackets (1.11 D12)', () => {
  const h12: TimeConfig = { ...utc, hourCycle: 'h12' }
  // What b89ff43 printed, with `${abs} (${t('in {0}', rel)})` and `${abs} (${t('reset due')})` in the code: soon, far,
  // past — each relative, absolute, both.
  const english = {
    h23: ['2h14m', '06:00', '06:00 (in 2h14m)', '4d 2h', 'Fr 06:00', 'Fr 06:00 (in 4d 2h)', 'reset due', '03:45', '03:45 (reset due)'],
    h12: ['2h14m', '06:00 AM', '06:00 AM (in 2h14m)', '4d 2h', 'Fr 06:00 AM', 'Fr 06:00 AM (in 4d 2h)', 'reset due', '03:45 AM', '03:45 AM (reset due)'],
  }
  const german = ['2h14m', '06:00', '06:00 (in 2h14m)', '4d 2h', 'Fr 06:00', 'Fr 06:00 (in 4d 2h)', 'Reset fällig', '03:45', '03:45 (Reset fällig)']
  const de = JSON.parse(readFileSync(join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  assert.deepEqual([de['{0} (in {1})'], de['{0} (reset due)']], ['{0} (in {1})', '{0} (Reset fällig)'])
  try {
    assert.deepEqual(d12Resets(utc), english.h23)
    assert.deepEqual(d12Resets(h12), english.h12)
    setBundle(de)
    setLocale('de')
    assert.deepEqual(d12Resets(utc), german)
    // The clock time on its own is what the absolute form prints — the part the bar's both message takes.
    for (const at of Object.values(D12_AT)) assert.equal(resetClock(at, D12_NOW, utc), formatReset(at, D12_NOW, 'absolute', utc))
    // A language places its own brackets and order: a synthetic Traditional Chinese pair of the two whole keys. The
    // 1.10 code put ASCII brackets around the translated `in {0}` — "06:00 (2h14m 後)" at best, and the English here.
    setBundle({ '{0} (in {1})': '{0}（{1} 後）', '{0} (reset due)': '{0}（應已重設）' })
    setLocale('zh-TW')
    assert.equal(formatReset(D12_AT.soon, D12_NOW, 'both', utc), '06:00（2h14m 後）')
    assert.equal(formatReset(D12_AT.past, D12_NOW, 'both', utc), '03:45（應已重設）')
  } finally {
    setBundle(undefined)
    setLocale(undefined)
  }
  // No bracket of the both form is left in the code: time.ts and statusText.ts hand both figures to one message.
  for (const file of ['src/time.ts', 'src/statusText.ts']) {
    const code = readFileSync(join(ROOT, file), 'utf8')
    assert.equal(/\(\$\{t\(/.test(code), false, `${file} writes a bracket around a translated piece again`)
  }
  assert.ok(readFileSync(join(ROOT, 'src/time.ts'), 'utf8').includes("t('{0} (in {1})', abs, rel)"))
})

test("hourCycle 'auto' follows the machine, and stays one of the two forms", () => {
  const t = Date.UTC(2026, 8, 3, 6, 0)
  const auto = formatTime(t, { ...utc, hourCycle: 'auto' })
  assert.ok(auto === '06:00' || auto === '06:00 AM', `unexpected auto form ${auto}`)
})

test('the clock is spelled with ordinary spaces, whatever ICU does this year', () => {
  // CLDR 42 (ICU 72) put U+202F before AM/PM in en-US and CLDR 48 (ICU 78) took it back
  // out; both ship inside Node 22, so an unnormalised string differs from runner to runner
  // — and `package.nls.json` documents exactly one of the two ("06:00 AM"). The character
  // is invisible, which is precisely why it has to be asserted.
  const t = Date.UTC(2026, 8, 3, 6, 0)
  for (const cfg of [
    { ...utc, hourCycle: 'h12' as const },
    { ...utc, hourCycle: 'h23' as const },
    { ...utc, hourCycle: 'auto' as const },
    { ...berlin, hourCycle: 'h12' as const },
  ]) {
    for (const withWeekday of [false, true]) {
      const out = formatTime(t, cfg, withWeekday)
      assert.doesNotMatch(out, /[\u00a0\u202f\u2007\u2009]/, `${JSON.stringify(out)} carries an exotic space`)
    }
  }
  assert.equal(formatTime(t, { ...utc, hourCycle: 'h12' }), '06:00 AM')
})

// ---------------------------------------------------------------------------
// 1.9 A5: the two format fixes the new locales need — expectations from Intl itself
// ---------------------------------------------------------------------------

/** The seven days of the week of 2026-09-21 (a Monday), at 14:20 UTC. */
const WEEK = [0, 1, 2, 3, 4, 5, 6].map((d) => Date.UTC(2026, 8, 21 + d, 14, 20))

/** Whether this locale's month part (day, month short) is digits only — decided by Intl, never by a list. */
function digitMonth(locale: string): boolean {
  const parts = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .formatToParts(WEEK[5])
  return !/\p{L}/u.test(parts.find((p) => p.type === 'month')?.value ?? '')
}

test('the weekday in front of a clock time is the language\'s own short name, seven apart in every shipped locale; English and German keep their two letters (1.9 A5 fix 1, P19 §7c item 9)', () => {
  try {
    // 1.13 P2 (pinned and changed: setLocale(locale)): each language under the tag the host sets for it — its locale
    // through intlTag, which pins the digits and the calendar of Arabic, Hebrew and Persian (§0a.2) and leaves every
    // other locale as it is; `fa`'s own default would write ۱۴:۲۰.
    for (const { id, locale: base } of LANGUAGES) {
      const locale = intlTag(base, id)
      setLocale(locale)
      // 1.11 P2 (pinned and changed: ' 14:20' in every locale): the clock as the language writes it — Danish, Finnish
      // and Indonesian write 14.20 (ICU's pattern for da, fi and id), every other language writes 14:20 (Review 1 F2:
      // the full stop is allowed for those three only, so a wrong clock in any other language fails here, not only in T15).
      const clock = ` ${formatTime(WEEK[0], utc, false)}`
      assert.equal(clock, ['da', 'fi', 'id'].includes(id) ? ' 14.20' : ' 14:20', `${locale}: ${clock}`)
      const labels = WEEK.map((ms) => {
        const out = formatTime(ms, utc, true)
        assert.ok(out.endsWith(clock), `${locale}: ${out}`)
        return out.slice(0, -clock.length)
      })
      assert.equal(new Set(labels).size, 7, `${locale}: ${labels.join(' ')}`)
      // What the label must be, decided from this machine's Intl — never from a list of names.
      const names = WEEK.map((ms) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short' }).format(ms))
      const twoLetters = id === 'en' || id === 'de'
      const want = !twoLetters && new Set(names).size === 7
        ? names
        : new Set(names.map((n) => n.slice(0, 2))).size === 7 ? names.map((n) => n.slice(0, 2)) : names.map((n) => n.replace(/\.$/, ''))
      assert.deepEqual(labels, want, `${locale}: ${labels.join(' ')}`)
      for (const l of labels) assert.ok(l.length > 0 && l === l.trim(), `${locale}: "${l}"`)
    }
    // Polish: the usual forms, not the two letters that made "po" ("after") of Monday (Review of round 2, §7c item 9).
    setLocale('pl')
    assert.deepEqual(WEEK.map((ms) => formatTime(ms, utc, true).slice(0, -' 14:20'.length)), ['pon.', 'wt.', 'śr.', 'czw.', 'pt.', 'sob.', 'niedz.'])
    // Turkish writes Monday "Pzt", not "Pz"; Japanese and Chinese keep their one- and two-character names.
    setLocale('tr')
    assert.equal(formatTime(WEEK[0], utc, true), `${new Intl.DateTimeFormat('tr', { timeZone: 'UTC', weekday: 'short' }).format(WEEK[0])} 14:20`)
    // English and German keep 1.8's two letters — the manifests quote “· Mo 06:00” — and so does a regional tag of them.
    for (const tag of ['en', 'de', 'en-GB', 'de-CH']) {
      setLocale(tag)
      assert.equal(formatTime(WEEK[5], utc, true), 'Sa 14:20', tag)
      assert.equal(formatTime(WEEK[0], utc, true), 'Mo 14:20', tag)
    }
    // A language whose short names would collide falls back to the prefix rule of 1.9 A5 (pt-BR's two letters
    // collide — seg./sex., qua./qui. — so where its short names collided too, the names without their dot).
    setLocale('pt-BR')
    const pt = WEEK.map((ms) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'short' }).format(ms))
    if (new Set(pt).size === 7) assert.equal(formatTime(WEEK[4], utc, true), `${pt[4]} 14:20`)
  } finally {
    setLocale(undefined)
  }
})

test('the day label carries its digits in every shipped locale, and a locale whose month is digits gets the formatter\'s own date (1.9 A5 fix 2)', () => {
  try {
    let digitLocales = 0
    // 1.13 P2 (pinned and changed: setLocale(locale)): under the tag the host sets (intlTag) — `fa`'s own default counts
    // the Solar Hijri calendar, whose day is not the Gregorian one this test reads from the instant.
    for (const { id, locale: base } of LANGUAGES) {
      const locale = intlTag(base, id)
      setLocale(locale)
      for (const ms of WEEK) {
        const day = formatDay(ms, utc)
        const dd = String(new Date(ms).getUTCDate())
        assert.ok(day.includes(dd), `${locale}: ${day} has not the day ${dd}`)
        const f = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
        if (digitMonth(locale)) {
          // `土 26 9` is no date: the literals 月 and 日 (or the dots) are what make it one.
          assert.equal(day, f.format(ms).replace(/[\u00a0\u202f]/g, ' '), `${locale}: ${day}`)
        } else {
          const parts = f.formatToParts(ms)
          const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? ''
          assert.equal(day, `${part('weekday')} ${part('day')} ${part('month')}`, `${locale}: ${day}`)
        }
      }
      if (digitMonth(locale)) digitLocales++
    }
    // On this ICU ja, zh-CN, zh-TW and cs; the count is reported, not pinned — another ICU may differ.
    assert.ok(digitLocales >= 1, 'no locale with a digit month — the fix is not exercised')
    // English and German keep 1.8's strings.
    setLocale('en')
    assert.equal(formatDay(Date.UTC(2026, 8, 5, 14, 20), utc), 'Sat 5 Sep')
    setLocale('de')
    assert.ok(formatDay(Date.UTC(2026, 8, 5, 14, 20), utc).startsWith('Sa. 5 '))
    // The Japanese label is a date a Japanese reader reads as one — where this ICU gives the digit month.
    setLocale('ja')
    if (digitMonth('ja')) assert.equal(formatDay(WEEK[5], utc), new Intl.DateTimeFormat('ja', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(WEEK[5]))
  } finally {
    setLocale(undefined)
  }
})

test('ageText names absence instead of showing a zero age', () => {
  const now = Date.UTC(2026, 8, 3, 12, 0)
  assert.equal(ageText(null, now), null)
  assert.equal(ageText(0, now), null)
  assert.equal(ageText(now / 1000 - 30, now), 'just now')
  assert.equal(ageText(now / 1000 - 12 * 60, now), '12 min ago')
  assert.equal(ageText(now / 1000 - 3 * 3600, now), '3 h ago')
  assert.equal(ageText(now / 1000 - 3 * 86400, now), '3 d ago')
  // 2.1.1 audit A4-11: rounded before the unit is picked — 59.6 min is "1 h ago", never "60 min ago"; 47.6 h "2 d ago".
  assert.equal(ageText(now / 1000 - 59.4 * 60, now), '59 min ago')
  assert.equal(ageText(now / 1000 - 59.6 * 60, now), '1 h ago')
  assert.equal(ageText(now / 1000 - 47.4 * 3600, now), '47 h ago')
  assert.equal(ageText(now / 1000 - 47.6 * 3600, now), '2 d ago')
})

test('relativeTime keeps its long form (tooltips, tables)', () => {
  const now = 0
  assert.equal(relativeTime((2 * 3600 + 14 * 60) * 1000, now), 'in 2 h 14 min')
  assert.equal(relativeTime(-180_000, now), '3 min ago')
  assert.equal(relativeTime(60 * 3_600_000, now), 'in 2 d 12 h')
})

test('the calendar day and weekday of an instant follow the zone and leave the day boundary aside (1.6 N6)', () => {
  // 23:30 UTC on Wednesday 2026-09-02 is Thursday 01:30 in Berlin and still Wednesday in New York.
  const ms = Date.UTC(2026, 8, 2, 23, 30)
  assert.equal(calendarDayOf(ms, utc), '2026-09-02')
  assert.equal(calendarDayOf(ms, berlin), '2026-09-03')
  assert.equal(calendarWeekdayOf(ms, utc), 3)
  assert.equal(calendarWeekdayOf(ms, berlin), 4)
  assert.equal(calendarWeekdayOf(ms, ny), 3)
  // A day boundary at 06:00 counts 01:30 into the day before; the calendar does not.
  const late = { ...berlin, dayBoundaryHour: 6 }
  assert.equal(dayOf(ms, late), '2026-09-02')
  assert.equal(calendarDayOf(ms, late), '2026-09-03')
  assert.equal(calendarWeekdayOf(ms, late), 4)
  assert.deepEqual(weekdayWords(), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
})

// ---------------------------------------------------------------------------
// 1.7 W1, W2: the next attempt and the failed one
// ---------------------------------------------------------------------------

/** The bundle the extension ships, installed for the length of `run`. */
function german<T>(run: () => T): T {
  const bundle = JSON.parse(readFileSync(join(ROOT, 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  try {
    setBundle(bundle)
    setLocale('de')
    return run()
  } finally {
    setBundle(undefined)
    setLocale(undefined)
  }
}

test('attemptWhen: a countdown ahead, due once passed, waiting for focus while held — never a reset (1.7 W2)', () => {
  assert.deepEqual(attemptWhen(NOW + 72 * 60_000, null, NOW), { kind: 'in', text: '1h12m' })
  assert.deepEqual(attemptWhen(NOW - 1, null, NOW), { kind: 'due' })
  assert.deepEqual(attemptWhen(NOW, undefined, NOW), { kind: 'due' })
  assert.deepEqual(attemptWhen(NOW - 1, 'focus', NOW), { kind: 'focus' })
  // A hold says nothing about a time still ahead: the countdown stands.
  assert.deepEqual(attemptWhen(NOW + 60_000, 'focus', NOW), { kind: 'in', text: '1m' })
  assert.equal(attemptWhen(null, null, NOW), null)
  assert.equal(attemptWhen(undefined, 'focus', NOW), null)
  assert.equal(attemptWhen(NaN, null, NOW), null)
  assert.equal(attemptWhen(Infinity, null, NOW), null)
  assert.equal(attemptWhen(NOW + 60_000, null, NaN), null)
  // Every time ahead is a duration, whatever relativeShort says of a time that has passed.
  for (let ms = 1; ms <= 3 * 3_600_000; ms += 59_999) {
    const w = attemptWhen(NOW + ms, null, NOW)
    assert.equal(w?.kind, 'in')
    assert.notEqual((w as { text: string }).text, 'reset due')
  }
})

test('the attempt words in English and German — one set for the status bar, the sentence and the freshness column (1.7 W2)', () => {
  const ahead = attemptWhen(NOW + 72 * 60_000, null, NOW)
  const due = attemptWhen(NOW - 1, null, NOW)
  const held = attemptWhen(NOW - 1, 'focus', NOW)
  const en = [ahead, due, held].map((w) => [retryWords(w), nextAttemptWords(w!), refreshWords(w!)])
  assert.deepEqual(en, [
    ['retry 1h12m', 'next attempt in 1h12m', '1h12m'],
    ['retry due', 'next attempt due', 'due'],
    ['retry waiting for focus', 'next attempt waiting for focus', 'waiting for focus'],
  ])
  assert.equal(retryWords(null), 'retry')
  const de = german(() => [ahead, due, held].map((w) => [retryWords(w), nextAttemptWords(w!), refreshWords(w!)]))
  assert.deepEqual(de, [
    ['neuer Versuch in 1h12m', 'nächster Versuch in 1h12m', '1h12m'],
    ['neuer Versuch fällig', 'nächster Versuch fällig', 'fällig'],
    ['neuer Versuch wartet auf Fokus', 'nächster Versuch wartet auf Fokus', 'wartet auf Fokus'],
  ])
  assert.equal(german(() => retryWords(null)), 'neuer Versuch')
  // None of them is ever a reset's word.
  for (const words of [...en.flat(), ...de.flat()]) assert.doesNotMatch(words, /reset due|Reset fällig/)
})

test('clockStamp: the clock time today, the day in front on any other day — the day boundary as dayOf has it (1.7 W1)', () => {
  assert.equal(clockStamp(NOW - 20 * 60_000, NOW, utc), '11:40')
  assert.equal(clockStamp(Date.UTC(2026, 8, 2, 14, 20), NOW, utc), '2026-09-02 14:20')
  assert.equal(clockStamp(Date.UTC(2026, 8, 3, 14, 20), NOW, berlin), '16:20')
  // 02:30 with a boundary at 06:00 belongs to the day before, as the agent tree has always said it.
  const late = { ...utc, dayBoundaryHour: 6 }
  const small = Date.UTC(2026, 8, 3, 2, 30)
  assert.equal(clockStamp(small, NOW, late), '2026-09-02 02:30')
  assert.equal(clockStamp(small, Date.UTC(2026, 8, 3, 5, 0), late), '02:30')
  for (const ms of [small, NOW - 1, NOW - 26 * 3_600_000, NOW + 90 * 60_000]) {
    for (const cfg of [utc, berlin, ny, late]) {
      const time = formatTime(ms, cfg)
      assert.equal(clockStamp(ms, NOW, cfg), dayOf(ms, cfg) === dayOf(NOW, cfg) ? time : `${dayOf(ms, cfg)} ${time}`)
    }
  }
})

function failedState(over: Partial<QuotaState> = {}): QuotaState {
  return {
    source: 'claude', ok: true, origin: 'poll', fetchedAt: Math.floor((NOW - 2 * 3_600_000) / 1000), planType: null,
    windows: [], nextAttemptAt: NOW + 72 * 60_000, attemptHeld: null,
    lastFailure: { at: NOW - 20 * 60_000, problem: 'HTTP 429 — backing off before the next attempt', kind: 'retry' },
    ...over,
  }
}

test('lastFailureText: when, the poller\'s words verbatim, then the next attempt — EN and DE (1.7 W1)', () => {
  // 1.14 P2 (pinned and changed: the German „um {n}" before a clock stamp → a label or brackets — „Letzter Versuch (11:40) fehlgeschlagen" — §3 B2 rule 3).
  assert.equal(lastFailureText(failedState(), NOW, utc),
    'Last attempt at 11:40 failed: HTTP 429 — backing off before the next attempt · next attempt in 1h12m')
  assert.equal(lastFailureText(failedState({ nextAttemptAt: NOW - 1 }), NOW, utc),
    'Last attempt at 11:40 failed: HTTP 429 — backing off before the next attempt · next attempt due')
  assert.equal(lastFailureText(failedState({ nextAttemptAt: NOW - 1, attemptHeld: 'focus' }), NOW, utc),
    'Last attempt at 11:40 failed: HTTP 429 — backing off before the next attempt · next attempt waiting for focus')
  // No known next attempt: the sentence ends with the failure, no invented time.
  assert.equal(lastFailureText(failedState({ nextAttemptAt: null }), NOW, utc),
    'Last attempt at 11:40 failed: HTTP 429 — backing off before the next attempt')
  // Another day: the day in front.
  assert.equal(lastFailureText(failedState({
    lastFailure: { at: Date.UTC(2026, 8, 2, 14, 20), problem: 'timeout while fetching', kind: 'offline' },
  }), NOW, utc), 'Last attempt at 2026-09-02 14:20 failed: timeout while fetching · next attempt in 1h12m')
  // The markup variant wraps the reason and nothing else.
  assert.equal(lastFailureText(failedState(), NOW, utc, (p) => `\`${p}\``),
    'Last attempt at 11:40 failed: `HTTP 429 — backing off before the next attempt` · next attempt in 1h12m')
  // Nothing without a failure, or with one that is no failure.
  assert.equal(lastFailureText(failedState({ lastFailure: null }), NOW, utc), null)
  assert.equal(lastFailureText(failedState({ lastFailure: undefined }), NOW, utc), null)
  assert.equal(lastFailureText(failedState({ lastFailure: { at: NaN, problem: 'x', kind: 'retry' } }), NOW, utc), null)
  assert.equal(lastFailureText(failedState({ lastFailure: { at: NOW, problem: '', kind: 'retry' } }), NOW, utc), null)
  // German: the sentence of the bundle, the poller's (German) words verbatim.
  const de = german(() => lastFailureText(failedState({
    lastFailure: { at: NOW - 20 * 60_000, problem: 'HTTP 429 — Wartezeit vor dem nächsten Versuch', kind: 'retry' },
  }), NOW, utc))
  assert.equal(de, 'Letzter Versuch (11:40) fehlgeschlagen: HTTP 429 — Wartezeit vor dem nächsten Versuch · nächster Versuch in 1h12m')
  assert.equal(german(() => lastFailureText(failedState({ nextAttemptAt: NOW - 1, attemptHeld: 'focus' }), NOW, utc)),
    'Letzter Versuch (11:40) fehlgeschlagen: HTTP 429 — backing off before the next attempt · nächster Versuch wartet auf Fokus')
  // 1.14 B2: another day in the brackets — the form reads with a date, where „um 2026-09-02 14:20" did not.
  assert.equal(german(() => lastFailureText(failedState({
    lastFailure: { at: Date.UTC(2026, 8, 2, 14, 20), problem: 'timeout while fetching', kind: 'offline' },
  }), NOW, utc)), 'Letzter Versuch (2026-09-02 14:20) fehlgeschlagen: timeout while fetching · nächster Versuch in 1h12m')
})

// ---------------------------------------------------------------------------
// 1.8 L-2: the calendar parts of an instant, memoised per zone and minute
// ---------------------------------------------------------------------------

/** The ten zones of §3 L-2: the system zone (UTC in the runner), and offsets of every kind — ±30 and ±45 minutes, a half-hour DST. */
const MEMO_ZONES = [
  'system', 'UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Kathmandu', 'Australia/Lord_Howe', 'America/St_Johns',
  'Pacific/Chatham', 'Asia/Kolkata', 'America/Sao_Paulo',
] as const

/** The test's own path to the parts, without the module's memo: a formatter of its own, seconds included. */
const refFormatters = new Map<string, Intl.DateTimeFormat>()
function refParts(ms: number, zone: string): { day: string; hour: number; offsetMs: number } {
  let f = refFormatters.get(zone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone === 'system' ? undefined : zone,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    })
    refFormatters.set(zone, f)
  }
  const p: Record<string, number> = {}
  for (const part of f.formatToParts(ms)) if (part.type !== 'literal') p[part.type] = Number(part.value)
  const second = Math.floor(ms / 1000) * 1000
  const offsetMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - second
  const pad = (n: number, w = 2): string => String(n).padStart(w, '0')
  return { day: `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`, hour: p.hour, offsetMs }
}

/** A small seeded generator (mulberry32), so every run draws the same instants. */
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let x = Math.imul(a ^ (a >>> 15), 1 | a)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** The instants of 2026 at which `zone`'s offset changes — found hourly, then narrowed to the millisecond. */
function transitions2026(zone: string): number[] {
  const off = (ms: number): number => refParts(ms, zone).offsetMs
  const out: number[] = []
  const end = Date.UTC(2027, 0, 1)
  let before = off(Date.UTC(2026, 0, 1))
  for (let t = Date.UTC(2026, 0, 1); t < end; t += 3_600_000) {
    const after = off(t + 3_600_000)
    const same = after === before
    before = after
    if (same) continue
    let lo = t
    let hi = t + 3_600_000
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2)
      if (off(mid) === off(lo)) lo = mid
      else hi = mid
    }
    out.push(hi)
  }
  return out
}

/** Every answer the memo gives for `ms` in `zone`, held against the test's own path — the day boundary 0 and 6. */
function checkInstant(ms: number, zone: string, what: string): void {
  const cfg: TimeConfig = { ...utc, zone }
  const late: TimeConfig = { ...cfg, dayBoundaryHour: 6 }
  const ref = refParts(ms, zone)
  // The memo's premise: the parts of one minute are one — the offset at the instant is a whole number of minutes.
  assert.ok(ref.offsetMs % 60_000 === 0, `${what}: ${zone} has an offset of ${ref.offsetMs} ms`)
  assert.equal(calendarDayOf(ms, cfg), ref.day, `${what}: calendarDayOf in ${zone}`)
  assert.equal(dayOf(ms, cfg), ref.day, `${what}: dayOf in ${zone}`)
  // 2.1.1 audit A1-2 (pinned and changed): the boundary is the wall-clock hour 6 — an instant before it belongs to the
  // calendar day before — no longer the instant moved back by six hours, which differs on the days the offset changes.
  assert.equal(dayOf(ms, late), ref.hour < 6 ? addDays(ref.day, -1) : ref.day, `${what}: dayOf with the boundary at 6 in ${zone}`)
  const h = hourIndex(ms)
  const atHour = refParts(h * 3_600_000, zone)
  assert.equal(localHourOfDay(h, cfg), atHour.hour, `${what}: localHourOfDay in ${zone}`)
  assert.equal(dayOfHour(h, cfg), atHour.day, `${what}: dayOfHour in ${zone}`)
}

test('the memoised calendar parts equal the unmemoised ones: 5000 instants of 2000–2099 in ten zones, and every 2026 transition ± 1 minute (1.8 L-2)', () => {
  resetTimeMemos()
  const draw = seeded(0x1802)
  const from = Date.UTC(2000, 0, 1)
  const span = Date.UTC(2100, 0, 1) - from
  for (let i = 0; i < 5000; i++) {
    const ms = from + Math.floor(draw() * span)
    // Every zone at the same instant, one after the other: Berlin right before New York, so a memo that
    // forgot the zone would answer New York with Berlin's parts.
    for (const zone of MEMO_ZONES) checkInstant(ms, zone, `instant ${i} (${new Date(ms).toISOString()})`)
  }
  // Each zone's own changes of 2026 — the instant, a minute, a second and a millisecond either side — found
  // by the test, and counted, so a zone whose rules the runner lacks cannot pass by having none.
  const expected: Record<string, number> = {
    UTC: 0, 'Europe/Berlin': 2, 'America/New_York': 2, 'Asia/Kathmandu': 0, 'Australia/Lord_Howe': 2, 'America/St_Johns': 2,
    'Pacific/Chatham': 2, 'Asia/Kolkata': 0, 'America/Sao_Paulo': 0,
  }
  for (const zone of MEMO_ZONES) {
    const found = transitions2026(zone)
    if (zone !== 'system') assert.equal(found.length, expected[zone], `${zone}: ${found.length} transitions in 2026`)
    for (const at of found) {
      for (const d of [-60_000, -1000, -1, 0, 1, 1000, 60_000]) {
        for (const other of MEMO_ZONES) checkInstant(at + d, other, `${zone}'s transition ${new Date(at).toISOString()} ${d >= 0 ? '+' : ''}${d} ms`)
      }
    }
  }
  // The same answers once more from a warm memo, and from the module's own path without it.
  try {
    for (const memoise of [true, false]) {
      resetTimeMemos(memoise)
      const again = seeded(0x1802)
      for (let i = 0; i < 500; i++) {
        const ms = from + Math.floor(again() * span)
        for (const zone of MEMO_ZONES) checkInstant(ms, zone, `${memoise ? 'warm' : 'unmemoised'} instant ${i}`)
      }
    }
  } finally {
    resetTimeMemos()
  }
})

test('one instant in two zones: the memo keeps Berlin and New York apart (1.8 L-2)', () => {
  resetTimeMemos()
  const ms = Date.UTC(2026, 9, 25, 3, 30)
  assert.equal(calendarDayOf(ms, berlin), '2026-10-25')
  assert.equal(calendarDayOf(ms, ny), '2026-10-24')
  assert.equal(localHourOfDay(hourIndex(ms), berlin), 4)
  assert.equal(localHourOfDay(hourIndex(ms), ny), 23)
  assert.equal(dayOf(ms, berlin), '2026-10-25')
  assert.equal(dayOf(ms, ny), '2026-10-24')
  resetTimeMemos()
})

test('the calendar-parts memo holds one answer per zone and minute, at most PARTS_MEMO_MAX, and is cleared whole when full (1.8 L-2)', () => {
  resetTimeMemos()
  const base = Date.UTC(2026, 8, 3, 12, 0)
  // Two instants of one minute share an answer; the next minute and another zone have their own.
  calendarDayOf(base, utc)
  calendarDayOf(base + 59_999, utc)
  assert.equal(resetTimeMemos(), 1)
  calendarDayOf(base, utc)
  calendarDayOf(base + 60_000, utc)
  calendarDayOf(base, berlin)
  assert.equal(resetTimeMemos(), 3)
  for (let i = 0; i < PARTS_MEMO_MAX; i++) calendarDayOf(base + i * 60_000, utc)
  assert.equal(resetTimeMemos(), PARTS_MEMO_MAX, 'a full memo holds exactly PARTS_MEMO_MAX answers')
  for (let i = 0; i <= PARTS_MEMO_MAX; i++) calendarDayOf(base + i * 60_000, utc)
  assert.equal(resetTimeMemos(), 1, 'one answer past the cap clears the memo and keeps the new one')
  // Off, nothing is kept; the answers are the same.
  try {
    resetTimeMemos(false)
    assert.equal(calendarDayOf(base, berlin), '2026-09-03')
    assert.equal(resetTimeMemos(), 0)
  } finally {
    resetTimeMemos()
  }
})

test('before 1973 the parts are formatted every time: Liberia\'s −0:44:30 puts two instants of one minute on two days (1.8 L-2)', () => {
  resetTimeMemos()
  const monrovia: TimeConfig = { ...utc, zone: 'Africa/Monrovia' }
  // 00:44:15 and 00:44:45 UTC on 1 January 1971: 23:59:45 on New Year's Eve and 00:00:15 on New Year's Day there.
  const a = Date.UTC(1971, 0, 1, 0, 44, 15)
  const b = Date.UTC(1971, 0, 1, 0, 44, 45)
  assert.equal(refParts(a, 'Africa/Monrovia').offsetMs, -(44 * 60 + 30) * 1000, 'the runner lacks the zone\'s history')
  assert.ok(b < PARTS_MEMO_FROM_MS)
  assert.equal(calendarDayOf(a, monrovia), '1970-12-31')
  assert.equal(calendarDayOf(b, monrovia), '1971-01-01')
  assert.equal(resetTimeMemos(), 0, 'an instant before PARTS_MEMO_FROM_MS is kept')
  // From 1973 on every zone's offset is whole minutes; the zone lost its seconds on 1972-01-07.
  assert.ok(refParts(PARTS_MEMO_FROM_MS, 'Africa/Monrovia').offsetMs % 60_000 === 0)
})

// ---------------------------------------------------------------------------
// 1.13 A1 rule 4 (§0a.2): the digits 0–9 and the Gregorian calendar in Arabic, Hebrew and Persian
// ---------------------------------------------------------------------------

/** 2026-09-26, a Saturday, 14:20 UTC — 4 Mehr 1405 in the Solar Hijri calendar. */
const SEP_26 = Date.UTC(2026, 8, 26, 14, 20)
/** A digit of any script but 0–9 (Arabic-Indic, Extended Arabic-Indic, Devanagari …). */
const FOREIGN_DIGIT = /(?![0-9])\p{Nd}/u

test('the formatters under the three languages write the digits 0–9 and the Gregorian day — the clock, the day label, a percentage, a token count, a decimal —, Persian 26 سپتامبر and not ۴ مهر, Egypt\'s Arabic under auto 0–9 (1.13 A1 rule 4, §0a.2)', () => {
  const all = ['ar', 'he', 'fa'] as LanguageId[]
  // What the host sets: resolveLanguage's intl for an explicit choice and under auto with VS Code's regional tags.
  const tags: Array<[string, string]> = [
    ...all.map((id): [string, string] => [id, resolveLanguage(id, 'en', ['en', ...all]).intl]),
    ['ar under auto, VS Code ar-eg', resolveLanguage('auto', 'ar-eg', ['en', 'ar']).intl],
    ['ar under auto, VS Code ar-sa', resolveLanguage('auto', 'ar-sa', ['en', 'ar']).intl],
    ['fa under auto, VS Code fa-ir', resolveLanguage('auto', 'fa-ir', ['en', 'fa']).intl],
  ]
  try {
    for (const [name, tag] of tags) {
      setLocale(tag)
      const texts = [
        formatTime(SEP_26, utc), formatTime(SEP_26, utc, true), formatTime(SEP_26, { ...utc, hourCycle: 'h12' }, true),
        formatDay(SEP_26, utc), percentOf(1, 4), compact(1234567), compact(987), full(1234567), decimalText(0.75, 2),
      ]
      for (const x of texts) assert.doesNotMatch(x, FOREIGN_DIGIT, `${name}: ${x}`)
      assert.ok(formatTime(SEP_26, utc).includes('14:20'), `${name}: ${formatTime(SEP_26, utc)}`)
      // The Gregorian day of the month: 26, never Mehr's 4.
      assert.match(formatDay(SEP_26, utc), /(?<![0-9])26(?![0-9])/, `${name}: ${formatDay(SEP_26, utc)}`)
      assert.ok(percentOf(1, 4).startsWith('25'), `${name}: ${percentOf(1, 4)}`)
    }
    // The tags themselves (checked after the figures, so that a pin dropped names the figure it changes).
    assert.deepEqual(tags.map(([, t]) => t), ['ar-u-ca-gregory-nu-latn', 'he-u-ca-gregory-nu-latn', 'fa-u-ca-gregory-nu-latn',
      'ar-EG-u-ca-gregory-nu-latn', 'ar-SA-u-ca-gregory-nu-latn', 'fa-IR-u-ca-gregory-nu-latn'])
    // Persian by name: the Gregorian month September (سپتامبر), not the Solar Hijri Mehr (مهر).
    setLocale(resolveLanguage('fa', 'en', ['en', 'fa']).intl)
    assert.ok(formatDay(SEP_26, utc).includes('26 سپتامبر'), formatDay(SEP_26, utc))
    assert.equal(formatDay(SEP_26, utc).includes('مهر'), false)
    // Without the pin — what Intl's defaults would print: the reason the pin exists (and the mutation it catches:
    // dropping -nu-latn gives Egypt's Arabic-Indic digits, dropping -ca-gregory gives Persian the Solar Hijri day).
    setLocale('ar-EG-u-ca-gregory')
    assert.match(formatTime(SEP_26, utc), FOREIGN_DIGIT)
    setLocale('fa-u-nu-latn')
    assert.equal(formatDay(SEP_26, utc).includes('26'), false, formatDay(SEP_26, utc))
    setLocale('fa')
    assert.match(formatDay(SEP_26, utc), FOREIGN_DIGIT)
  } finally {
    setLocale(undefined)
  }
})

test('2.1.1 audit A1-2: the day boundary follows the wall clock on the two days a year whose offset changes — Berlin with the boundary at 4; a 30-minute zone is unchanged', () => {
  const late: TimeConfig = { ...berlin, dayBoundaryHour: 4 }
  // Autumn: 03:30 CET (after the clocks went back) is before the boundary — the day before.
  assert.equal(dayOf(Date.UTC(2026, 9, 25, 2, 30), late), '2026-10-24')
  // Both 02:xx hours of the autumn night belong to the day before, the CEST one and the CET one.
  assert.equal(dayOf(Date.UTC(2026, 9, 25, 0, 30), late), '2026-10-24')
  assert.equal(dayOf(Date.UTC(2026, 9, 25, 1, 30), late), '2026-10-24')
  // 04:00 CET is the boundary itself.
  assert.equal(dayOf(Date.UTC(2026, 9, 25, 3, 0), late), '2026-10-25')
  // Spring: 04:30 CEST is after the boundary — that day; 03:30 CEST before it — the day before.
  assert.equal(dayOf(Date.UTC(2026, 2, 29, 2, 30), late), '2026-03-29')
  assert.equal(dayOf(Date.UTC(2026, 2, 29, 1, 30), late), '2026-03-28')
  // A boundary inside the skipped hour (02:00 in Berlin) still splits the spring night.
  const two: TimeConfig = { ...berlin, dayBoundaryHour: 2 }
  assert.equal(dayOf(Date.UTC(2026, 2, 29, 0, 30), two), '2026-03-28')
  assert.equal(dayOf(Date.UTC(2026, 2, 29, 1, 0), two), '2026-03-29')
  // Ordinary days, and the hour buckets of a 30-minute zone, give the day they gave before.
  assert.equal(dayOf(Date.UTC(2026, 6, 1, 1, 30), late), '2026-06-30')
  assert.equal(dayOf(Date.UTC(2026, 6, 1, 2, 30), late), '2026-07-01')
  const kolkata: TimeConfig = { ...utc, zone: 'Asia/Kolkata', dayBoundaryHour: 4 }
  for (let h = 0; h < 48; h++) {
    const ms = Date.UTC(2026, 6, 1) + h * 3_600_000
    assert.equal(dayOfHour(hourIndex(ms), kolkata), refParts(ms - 4 * 3_600_000, 'Asia/Kolkata').day, `hour ${h}`)
  }
  // A boundary of 0 is the calendar day.
  assert.equal(dayOf(Date.UTC(2026, 9, 25, 2, 30), berlin), '2026-10-25')
})
