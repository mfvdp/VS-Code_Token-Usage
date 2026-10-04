// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/** Pure presentation helpers, with no dependency on vscode. */

import { stripBidi } from './bidi'
import { locale, t } from './i18n'
import {
  lastDays as lastDaysIn, SYSTEM_TIME_CONFIG,
} from './time'
import { DEFAULT_PACE, paceVerdict } from './pace'
import type { QuotaOrigin } from './types'

/** Left-aligned eighth blocks U+258F..U+2589 for the partial fill of the last cell. */
const EIGHTHS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉']
const FULL = '█'

/**
 * Glyph for the empty part. `line` (U+2581, a thin baseline) is the quiet option:
 * it shows the bar's extent without competing with the filled part. `shade`
 * (U+2591) has more contrast but looks grainy at small font sizes.
 */
export type BarStyle = 'line' | 'shade' | 'none'
const EMPTY: Record<BarStyle, string> = { line: '▁', shade: '░', none: ' ' }

/**
 * Which characters the bar is drawn with. `blocks` is the default because it is
 * the only set that can show a partial cell; the others exist because block
 * elements are not reliably shipped in the default status bar font on every
 * platform (Windows in particular), and a bar that falls back to tofu is worse
 * than a coarser one that renders.
 */
export type BarGlyphs = 'blocks' | 'shapes' | 'dots' | 'pie'

/** How the elapsed share of the window is drawn next to the usage bar. */
export type TimeProgressStyle = 'marker' | 'bar' | 'none'

export interface BarOptions {
  width: number
  style: BarStyle
  glyphs: BarGlyphs
  /** Elapsed share of the window, 0..100, or null when the window has no clock. */
  marker: number | null
  markerStyle: TimeProgressStyle
  /** Battery metaphor: draw what is left instead of what is used. */
  remaining: boolean
}

export const DEFAULT_BAR: BarOptions = {
  width: 8, style: 'line', glyphs: 'blocks', marker: null, markerStyle: 'none', remaining: false,
}

/** Pie glyphs by quintile — the one set that survives a width of zero. */
const PIE = ['○', '◔', '◑', '◕', '●']
/** One glyph per cell: filled, empty. */
const PAIRS: Record<'shapes' | 'dots', [string, string]> = {
  shapes: ['■', '□'],
  dots: ['●', '○'],
}
/** Vertical bar marking the position of the window clock inside the usage bar. */
const MARKER = '┃'
const TIME_FILLED = '▔'
const TIME_EMPTY = '▁'

function share(percent: number): number {
  if (!Number.isFinite(percent)) return 0
  return Math.max(0, Math.min(100, percent)) / 100
}

/**
 * A bar made from the Unicode "Block Elements" range (U+2580..U+259F).
 * Deliberately a single Unicode block: glyphs from different blocks can come
 * from different fallback fonts and then render at different widths, which
 * makes the bar jitter on every update. The alternative glyph sets each stay
 * inside one block for the same reason (Geometric Shapes, U+25A0..U+25FF).
 */
function blocksBar(percent: number, width: number, style: BarStyle): string {
  const exact = share(percent) * width
  let used = Math.min(Math.floor(exact), width)
  let bar = FULL.repeat(used)
  const idx = Math.round((exact - Math.floor(exact)) * 8)
  if (used < width && idx > 0) {
    bar += idx === 8 ? FULL : EIGHTHS[idx]
    used += 1
  }
  // Deliberately without brackets: the partial block ▏ would be indistinguishable from one.
  return bar + EMPTY[style].repeat(Math.max(0, width - used))
}

function pairBar(percent: number, width: number, style: BarStyle, glyphs: 'shapes' | 'dots'): string {
  const [on, off] = PAIRS[glyphs]
  const used = Math.min(width, Math.max(0, Math.round(share(percent) * width)))
  // With one glyph per cell the style can only decide whether the empty part is
  // drawn at all; 'line' and 'shade' would mix two Unicode blocks in one bar.
  const rest = style === 'none' ? ' ' : off
  return on.repeat(used) + rest.repeat(width - used)
}

function pieGlyph(percent: number): string {
  const q = Math.min(4, Math.floor(share(percent) * 5))
  return PIE[q]
}

function mirror(s: string): string {
  return Array.from(s).reverse().join('')
}

function timeBar(marker: number, width: number): string {
  const used = Math.min(width, Math.max(0, Math.round(share(marker) * width)))
  return TIME_FILLED.repeat(used) + TIME_EMPTY.repeat(width - used)
}

export function renderBar(percent: number, opts: BarOptions): string
/** @deprecated compatibility shim, removed in wave 3 */
export function renderBar(percent: number, width: number, style?: BarStyle): string
export function renderBar(
  percent: number,
  optsOrWidth: BarOptions | number,
  style: BarStyle = 'line',
): string {
  const opts: BarOptions = typeof optsOrWidth === 'number'
    ? { ...DEFAULT_BAR, width: optsOrWidth, style }
    : optsOrWidth
  const width = Number.isFinite(opts.width) ? Math.floor(opts.width) : 0
  const hasMarker = opts.marker !== null && Number.isFinite(opts.marker)

  if (opts.glyphs === 'pie') {
    // One glyph, so there is no cell to put a marker in; the elapsed share can
    // only be shown as a second pie next to it.
    const pie = pieGlyph(percent)
    return hasMarker && opts.markerStyle === 'bar'
      ? `${pie} ${pieGlyph(opts.marker as number)}`
      : pie
  }
  if (width <= 0) return ''

  let bar = opts.glyphs === 'shapes' || opts.glyphs === 'dots'
    ? pairBar(percent, width, opts.style, opts.glyphs)
    : blocksBar(percent, width, opts.style)

  // Mirroring keeps the bar in one Unicode block: right-aligned partial blocks
  // live in a different range, so the last cell still fills from its own left.
  if (opts.remaining) bar = mirror(bar)

  if (hasMarker && opts.markerStyle === 'marker' && width >= 6) {
    // The marker overwrites whatever is at that cell — filled or empty — so the
    // clock position stays visible on both sides of the fill. Time always runs
    // left to right, also in `remaining` mode.
    const cells = Array.from(bar)
    const at = Math.round(share(opts.marker as number) * (width - 1))
    cells[Math.min(cells.length - 1, Math.max(0, at))] = MARKER
    bar = cells.join('')
  }
  if (hasMarker && opts.markerStyle === 'bar') {
    bar += ' ' + timeBar(opts.marker as number, width)
  }
  return bar
}

/**
 * The percentage as text.
 *
 * `remaining` is floored and `used` is rounded so that neither mode ever claims
 * a headroom that is not there: 99.6 % used reads "100%" but still "0%" left.
 * Overflow is shown as measured by default — a plan that bills beyond 100 % is
 * a fact the user paid for, and clamping it to "100%" would hide it.
 */
export function percentText(
  percent: number,
  mode: 'used' | 'remaining',
  overflow: 'clamp' | 'actual',
): string {
  if (!Number.isFinite(percent) || percent < 0) return '–'
  if (mode === 'remaining') return `${Math.max(0, Math.floor(100 - percent))}%`
  const p = overflow === 'clamp' ? Math.min(100, percent) : percent
  return `${Math.round(p)}%`
}

/** Marks a figure as an estimate. Idempotent — two tildes would read as a range. */
export function estimate(s: string): string {
  return s.startsWith('~') ? s : `~${s}`
}

/** Where a number comes from: read from the provider, computed by us, or inferred. */
export type Provenance = 'measured' | 'estimated' | 'derived'

export function provenanceBadge(p: Provenance): string {
  // A switch rather than a table: `t()` needs a literal message, and a lookup built at module
  // load would be filled before the bundle is set and stay English for good.
  switch (p) {
    case 'estimated': return t('estimated')
    case 'derived': return t('derived')
    default: return t('measured')
  }
}

/** A quotient, or '–' when there is no denominator to divide by (never 0.0). */
export function ratioText(num: number, den: number, digits = 1): string {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return '–'
  const v = num / den
  if (!Number.isFinite(v)) return '–'
  // 1.10 B4: the language's decimal mark, as every other decimal of the views.
  return decimalText(v, digits)
}

/** "91 %" — or '–', because a missing denominator is not "0 %". */
export function percentOf(num: number, den: number): string {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return '–'
  return `${Math.round((num / den) * 100)} %`
}

/**
 * Change against the previous period.
 *
 * Growth from nothing is reported as "new" rather than as an infinite rise, and
 * a change below half a percentage point gets a neutral dot: a bar chart that
 * flips its arrow on rounding noise trains people to ignore it.
 */
export function deltaBadge(
  cur: number,
  prev: number | null,
): { glyph: '▲' | '▼' | '•' | ''; text: string } {
  if (!Number.isFinite(cur) || (prev !== null && !Number.isFinite(prev))) {
    return { glyph: '•', text: '–' }
  }
  // No glyph: "new" is the whole message, and a glyph that repeats it reads "new new".
  if (prev === null || (prev === 0 && cur > 0)) return { glyph: '', text: t('new') }
  if (prev === 0) return { glyph: '•', text: '±0%' }
  const pct = ((cur - prev) / Math.abs(prev)) * 100
  const abs = Math.abs(pct)
  const digits = abs < 10 ? 1 : 0
  // 1.10 B4: the figure in the language's decimal mark ("-0,7%" in German); the sign and the '%' are the badge's own
  // notation and stay attached, in every language.
  const text = `${pct >= 0 ? '+' : '-'}${decimalText(abs, digits)}%`
  if (abs < 0.5) return { glyph: '•', text }
  return { glyph: pct > 0 ? '▲' : '▼', text }
}

/**
 * The two number formatters, per locale.
 *
 * Built on demand rather than at module load: the language is only known once the host has
 * called `setLocale`, and a formatter made before that would print en-US digits for the rest
 * of the session. They are kept per tag because building one costs more than formatting a
 * hundred numbers, and every token figure on the dashboard goes through them.
 */
const numberFormats = new Map<string, { one: Intl.NumberFormat; whole: Intl.NumberFormat }>()
function formats(): { one: Intl.NumberFormat; whole: Intl.NumberFormat } {
  const lang = locale()
  let f = numberFormats.get(lang)
  if (!f) {
    f = {
      one: new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }),
      whole: new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }),
    }
    numberFormats.set(lang, f)
  }
  return f
}

/**
 * 1.10 B4: the decimals formatters, per locale and number of digits — built on demand for the reason
 * `formats()` gives, and kept per key for the same one.
 */
const decimalFormats = new Map<string, Intl.NumberFormat>()

/**
 * A decimal in the reader's language — "0.7" in English, "0,7" in German, French or Polish — with at
 * least `minDigits` and at most `maxDigits` after the mark, and never grouped: every caller wrote
 * `toFixed(maxDigits)` (or a number rounded to tenths) before 1.10, and a figure that used to read
 * "1234.5" must not become "1,234.5". A value that is not a finite number is a dash, never "NaN".
 *
 * The rounding is `toFixed`'s, the writing Intl's: Intl rounds the decimal a number prints as (36.55 →
 * "36.6") where `toFixed` rounds the binary value under it (36.549999… → "36.5"), so the value is rounded
 * first and Intl then only writes it — the English page keeps every digit it printed before 1.10.
 *
 * View text only: a figure a machine reads — a CSS geometry value, an export's column — keeps its '.'.
 */
export function decimalText(n: number, maxDigits: number, minDigits: number = maxDigits): string {
  if (!Number.isFinite(n)) return '–'
  const lang = locale()
  const key = `${lang}|${minDigits}|${maxDigits}`
  let f = decimalFormats.get(key)
  if (!f) {
    f = new Intl.NumberFormat(lang, {
      minimumFractionDigits: minDigits, maximumFractionDigits: maxDigits, useGrouping: false,
    })
    decimalFormats.set(key, f)
  }
  // Rounded as toFixed rounds; its text read back is exact at these digits, so Intl rounds nothing again.
  // (-0 comes back as "0", as toFixed wrote it; a negative that rounds to zero keeps its "-", as toFixed's did.)
  return f.format(Number(n.toFixed(maxDigits)))
}

/** Compact token count: 987 · 12.3K · 1.2M · 3.4G */
export function compact(n: number): string {
  const { one, whole } = formats()
  const a = Math.abs(n)
  // 2.1.1 audit A4-10: the unit after rounding — 999,950 is "1M", never "1,000K" (999.6 is "1K", 999,950,000 "1G").
  if (Math.round(a) < 1000) return whole.format(n)
  if (Math.round(a / 100) < 10_000) return one.format(n / 1e3) + 'K'
  if (Math.round(a / 1e5) < 10_000) return one.format(n / 1e6) + 'M'
  return one.format(n / 1e9) + 'G'
}

export function full(n: number): string {
  return formats().whole.format(n)
}

export function ageMinutes(fetchedAtSeconds: number | null, now = Date.now()): number | null {
  if (!fetchedAtSeconds) return null
  return (now - fetchedAtSeconds * 1000) / 60000
}

/**
 * Where a reading came from, in words. Shown so a figure is always traceable.
 *
 * Here rather than beside one of the views: the quota card, the Quick Pick, the markdown
 * report, the clipboard export and the status-bar tooltip all name the same origin, and a
 * second table would be a second vocabulary. A function rather than a table, because the
 * translation bundle arrives at activation and words computed at module load would stay
 * English for the rest of the session.
 */
export function originName(origin: QuotaOrigin): string {
  switch (origin) {
    case 'cache': return t('cache file')
    case 'poll': return t('polled')
    case 'push': return t('pushed')
    case 'transcript': return t('transcript')
    case 'statusline': return t('status line')
    default: return t('claude.json')
  }
}

/**
 * Number of decimals for a money amount: cents below $100, whole units at or
 * above it. At three or more digits the cents carry no information anyone acts
 * on, and dropping them keeps the figure short in a status bar or a table cell.
 *
 * The test runs on the already-rounded value, so 99.999 is treated as the 100
 * it will be displayed as rather than falling on the cents side of the line.
 */
function digitsFor(n: number): 0 | 2 {
  return Math.abs(Math.round(n * 100) / 100) >= 100 ? 0 : 2
}

/**
 * Dollar amount: to the cent below $100 so a column of small figures lines up,
 * rounded to whole dollars from $100 up.
 *
 * Exactly zero stays a dash: no usage is a different statement from "$0.00".
 * A non-zero amount below a cent is shown as a bound rather than rounded to
 * "$0.00", which would read as nothing at all.
 */
export function usd(n: number): string {
  if (n === 0) return '–'
  if (n < 0.01) return '<$0.01'
  const d = digitsFor(n)
  return '$' + n.toLocaleString(locale(), { minimumFractionDigits: d, maximumFractionDigits: d })
}

/**
 * Money in the provider's currency, or a plain number when none is stated.
 * Same cents-below-100 rule as {@link usd} so the two never disagree in one view.
 *
 * 1.13 A3 rule 3 (§0a.3): without the direction marks ICU writes around a currency in Arabic, Hebrew and Persian
 * (RLM, LRM — "RLM 12.50 US$"; no other language of the registry writes one, test/render.test.ts holds it): the figure is
 * one left-to-right unit on every surface that lays it out right to left — an LRI … PDI on VS Code's (src/bidi.ts),
 * an element with `dir="ltr"` on the page (P4's isolateFigures) —, which does what the marks did, and the text stays
 * plain for the view model, the markdown document and every accessible name (the leak test of §0a.3).
 */
export function money(n: number, currency: string | null): string {
  const f = digitsFor(n)
  const d = { minimumFractionDigits: f, maximumFractionDigits: f }
  const lang = locale()
  if (!currency) return n.toLocaleString(lang, d)
  try {
    return stripBidi(n.toLocaleString(lang, { style: 'currency', currency, ...d }))
  } catch {
    // Unknown ISO code — better a readable fallback than a thrown RangeError.
    return `${n.toLocaleString(lang, d)} ${currency}`
  }
}

/**
 * One line describing extra/purchased usage, or null when the provider reports
 * nothing at all. A disabled allowance is stated as such rather than drawn as
 * "0 % used", which would read like headroom that is not there.
 */
export function extraUsageText(e: {
  enabled: boolean
  utilization: number | null
  used: number | null
  limit: number | null
  currency: string | null
  balance: string | null
  unlimited: boolean
  spendLimitReached: boolean
  reason: string | null
} | undefined): string | null {
  if (!e) return null
  if (e.unlimited) return t('unlimited')
  if (!e.enabled) return e.reason ? t('off ({0})', reasonWord(e.reason)) : t('off')
  const parts: string[] = []
  if (e.used !== null) {
    parts.push(e.limit !== null
      ? t('{0} of {1}', money(e.used, e.currency), money(e.limit, e.currency))
      : money(e.used, e.currency))
  } else if (e.balance !== null) {
    parts.push(t('{0} credits left', e.balance))
  }
  if (e.utilization !== null) parts.push(`${e.utilization.toFixed(0)} %`)
  if (e.spendLimitReached) parts.push(t('spend limit reached'))
  return parts.length ? parts.join(' · ') : t('on')
}

// ---------------------------------------------------------------------------
// Compatibility shims for the callers that are rewritten in wave 3.
// ---------------------------------------------------------------------------

/** @deprecated compatibility shim, removed in wave 3 — import from './time'. */
export { relativeTime } from './time'

/** @deprecated compatibility shim, removed in wave 3 — import from './pace'. */
export { windowElapsed } from './pace'

/** @deprecated compatibility shim, removed in wave 3 — use time.lastDays with a TimeConfig. */
export function lastDays(n: number, now = Date.now()): string[] {
  return lastDaysIn(n, now, SYSTEM_TIME_CONFIG)
}

/** @deprecated compatibility shim, removed in wave 3 — use PaceLevel from './pace'. */
export type Severity = 'ok' | 'warn' | 'error'

/** @deprecated compatibility shim, removed in wave 3 — use paceVerdict from './pace'. */
export function severity(percent: number, elapsed: number | null): Severity {
  // The shipped default, never a band of its own: a second pace rule in a second place is a
  // rule nobody can see, and this shim exists only so an old caller keeps compiling.
  const v = paceVerdict(percent, elapsed, DEFAULT_PACE)
  return v.level === 'warn2' ? 'warn' : v.level
}

/**
 * The reason an extra-usage allowance is off, in the reader's language.
 *
 * Only the three words we choose ourselves are translated. A `disabled_reason` the provider
 * sent is their sentence, not ours: passing it through a table it is not in would either
 * drop it or invent a translation for a string we have never seen.
 */
function reasonWord(reason: string): string {
  switch (reason) {
    case 'switched off': return t('switched off')
    case 'never enabled': return t('never enabled')
    case 'not enabled': return t('not enabled')
    default: return reason
  }
}
