// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Typed, validated reader for every `tokenPace.*` setting.
 *
 * Settings are hand-edited far more often than the settings UI suggests, and a single
 * `"10m"` where a number belongs used to be enough to poison a timer or a backoff for the
 * rest of the session. So nothing here trusts the value it gets: numbers must be finite and
 * are clamped to the range the manifest advertises, enums fall back to their default,
 * arrays keep only known members (in the user's order, which *is* the display order), and
 * objects are rebuilt field by field. An unusable value never becomes NaN downstream — it
 * becomes the default, which is a state we can reason about.
 *
 * The validating half (`sanitize`) is deliberately free of any top-level `vscode` import so
 * the test suite can exercise it without an extension host; only `readConfig` pulls the API
 * in, lazily.
 */

/**
 * The three imports this file makes.
 *
 * `budget.ts` owns the shape of a budget *and* the rules that make one usable, and those
 * rules are the sanitising rules — a second copy here is exactly the drift the CONFIG_KEYS
 * parity test exists to catch. It is a pure module (no vscode, no fs, no clock) and it does
 * not import this file, so nothing circular follows from it.
 *
 * `adapters` is the provider registry, and the per-provider settings (`planName`,
 * `planPrice`) are keyed by provider: spelling the pair out here would be a second registry
 * in the file whose whole job is to have one rule per setting. It reaches this module's
 * dependencies (fs, os, path via the quota readers) but not `vscode`, and it does not import
 * this file either, so `sanitize` stays runnable without an extension host.
 *
 * `i18n` is the localisation seam — no vscode, no fs, no clock, and it imports nothing at
 * all. The two words this file spells out for a reader (the plan fragment and the context
 * note) are shown by four views each; a copy of either one beside a view is a copy that
 * drifts.
 *
 * `languages` (1.9 A1) is the registry of shipped languages: `tokenPace.language` is held to its
 * ids here, and a second list of them would be the drift the manifest test exists to catch. It
 * imports only the seam.
 */
import { SOURCES } from './adapters'
import { BudgetSpec, sanitizeBudgets } from './budget'
import { t } from './i18n'
import { isLanguageId, LanguageSetting } from './languages'
import type { Source } from './types'

export type { BudgetSpec }

/** Every key this module reads, exactly as it appears in `contributes.configuration`. */
export const CONFIG_KEYS: string[] = [
  // General
  // 1.9 A1 (§0b.3): the language of Token Pace's own texts — first in General, scope `application`.
  'tokenPace.language',
  'tokenPace.statusBar.show',
  'tokenPace.windowSelect',
  'tokenPace.windows',
  'tokenPace.density',
  'tokenPace.clickAction',
  'tokenPace.usagePageLinks',
  'tokenPace.alignment',
  'tokenPace.staleAfterMinutes',
  'tokenPace.timezone',
  'tokenPace.dayBoundaryHour',
  'tokenPace.keybindings',
  'tokenPace.planName',
  // 1.8 B2 (§0b.3, §0c): the opt-in keep-warm line — scope `application`, so that no workspace can switch it on.
  'tokenPace.cacheKeepWarm',
  // Pace
  'tokenPace.pace.sensitivity',
  'tokenPace.pace.tolerancePoints',
  'tokenPace.pace.minElapsedPercent',
  'tokenPace.pace.levels',
  // Status bar
  'tokenPace.barWidth',
  'tokenPace.barStyle',
  'tokenPace.barGlyphs',
  'tokenPace.timeProgressStyle',
  'tokenPace.indicator',
  'tokenPace.colorMode',
  'tokenPace.percentMode',
  'tokenPace.overflowDisplay',
  'tokenPace.resetFormat',
  'tokenPace.resetHourCycle',
  'tokenPace.showAgeInItem',
  'tokenPace.labels',
  'tokenPace.labelMaxChars',
  'tokenPace.summary.period',
  'tokenPace.summary.scope',
  'tokenPace.tooltip',
  'tokenPace.tooltipExplanations',
  // Dashboard
  'tokenPace.dashboard.sections',
  'tokenPace.dashboard.defaultRange',
  'tokenPace.dashboard.modelRows',
  'tokenPace.dashboard.topN',
  'tokenPace.dashboard.mode',
  'tokenPace.chart.modelStyle',
  'tokenPace.startOfWeek',
  'tokenPace.planPriceUsd',
  'tokenPace.calibration.show',
  // Cost
  'tokenPace.showCost',
  'tokenPace.customPrices',
  'tokenPace.pricing.multiplier',
  'tokenPace.pricing.showListPrice',
  'tokenPace.unknownModelPricing',
  'tokenPace.budgets',
  // Quota sources
  'tokenPace.quotaSource',
  'tokenPace.pollIntervalMinutes',
  'tokenPace.claudeQuotaSources',
  'tokenPace.codexQuotaSources',
  'tokenPace.claudeQuotaFile',
  'tokenPace.codexQuotaFile',
  'tokenPace.writeQuotaCache',
  'tokenPace.codexAppServer.mode',
  'tokenPace.codexBinary',
  'tokenPace.userAgent',
  'tokenPace.credentials.keychain',
  'tokenPace.pollOnlyWhenFocused',
  'tokenPace.leaderElection',
  // Paths
  'tokenPace.claudeDir',
  'tokenPace.codexDir',
  'tokenPace.geminiDir',
  // Data & privacy
  'tokenPace.hourRetentionDays',
  'tokenPace.retentionDays',
  'tokenPace.quotaHistoryDays',
  'tokenPace.attribution',
  'tokenPace.showProjectNames',
  // Alerts
  'tokenPace.alerts.thresholds',
  'tokenPace.alerts.basis',
  'tokenPace.alerts.requireAhead',
  'tokenPace.alerts.minRemainingMinutes',
  'tokenPace.alerts.useItLoseIt',
  'tokenPace.alerts.forecastLeadMinutes',
  'tokenPace.alerts.onPaceFast',
  'tokenPace.alerts.windowCondition',
  'tokenPace.alerts.budgetPercent',
  // Notifications (1.12 C5, §0b.3): the eight keys of the category after Alerts, every one machine-scoped.
  'tokenPace.notifications.channels',
  'tokenPace.notifications.events',
  'tokenPace.notifications.thresholds',
  'tokenPace.notifications.cooldownMinutes',
  'tokenPace.notifications.webhook',
  'tokenPace.notifications.telegram',
  'tokenPace.notifications.ntfy',
  'tokenPace.notifications.email',
  // Diagnostics
  'tokenPace.debug',
  'tokenPace.debugLogFile',
  'tokenPace.diagnostics.includeNetworkSetup',
]

// ---------------------------------------------------------------------------
// Value domains — the single place where the allowed members of every enum and
// array live. `sanitize` filters against these, the manifest repeats them.
// ---------------------------------------------------------------------------

export type StatusBarEntry =
  | 'claudeQuota' | 'codexQuota' | 'extra' | 'context' | 'tokens' | 'cost' | 'forecast'
  | 'budget' | 'agents' | 'cache'
export type WindowSelect = 'all' | 'leading' | 'worstPace' | 'session' | 'weekly' | 'auto'
export type LegacyWindows = 'all' | 'leading'
export type Density = 'full' | 'compact' | 'minimal'
export type ClickAction = 'dashboard' | 'menu' | 'refresh' | 'openWebsite'
export type Alignment = 'left' | 'right'

export type Sensitivity = 'relaxed' | 'normal' | 'strict' | 'custom'
export type PaceLevels = 'binary' | 'graded'

export type BarStyle = 'line' | 'shade' | 'none'
export type BarGlyphs = 'blocks' | 'shapes' | 'dots' | 'pie'
export type TimeProgressStyle = 'marker' | 'bar' | 'none'
export type Indicator = 'color' | 'glyph' | 'both' | 'none'
export type ColorMode = 'theme' | 'monochrome'
export type PercentMode = 'used' | 'remaining'
export type OverflowDisplay = 'clamp' | 'actual'
export type ResetFormat = 'none' | 'relative' | 'absolute' | 'both'
export type HourCycle = 'auto' | 'h12' | 'h23'
export type ShowAgeInItem = 'never' | 'whenStale' | 'always'
export type SummaryPeriod = 'today' | '7d' | '30d'
/**
 * 2.0 §3 A3 rule 10: `both` — the stored value, kept — means every provider; else one provider. The
 * value domain (`SUMMARY_SCOPES`, the manifest's enum) decides what a setting may hold.
 */
export type SummaryScope = 'both' | Source
export type TooltipMode = 'full' | 'compact' | 'off'

export type DashboardSection =
  | 'summary' | 'quota' | 'agents' | 'context' | 'kpis' | 'tokens' | 'chart' | 'models' | 'heatmap'
  | 'hours' | 'records' | 'tools' | 'budget' | 'history' | 'projects'
  | 'sessions' | 'dataQuality' | 'prompts'
export type DefaultRange =
  | 'today' | '7d' | '30d' | '90d' | 'thisWeek' | 'thisMonth' | 'lastMonth' | 'year' | 'all'
export type DashboardMode = 'webview' | 'quickPick' | 'markdown'
export type ChartModelStyle = 'pattern' | 'shade' | 'both'
export type StartOfWeek =
  | 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday'

export type UnknownModelPricing = 'strict' | 'family'

export type QuotaSource = 'auto' | 'poll' | 'cache'
export type ClaudeSourceId = 'cacheFile' | 'statusline' | 'claudeJson' | 'poll'
export type CodexSourceId = 'cacheFile' | 'transcript' | 'poll'
export type AppServerMode = 'oneShot' | 'persistent'
export type UserAgentMode = 'claudeCode' | 'honest'

export type Attribution = 'none' | 'project' | 'session'
export type ProjectNameMode = 'basename' | 'hash'

export type AlertBasis = 'used' | 'remaining'
export type AlertWindowCondition = 'any' | 'sessionOnly' | 'weeklyOnly'

const STATUS_BAR_ENTRIES: readonly StatusBarEntry[] = [
  // 1.6 O1: `agents` is the one setting value 1.6 adds — offered, never in the default. 1.8 A5: `cache`
  // (a one-hour prompt cache in its last five minutes) is the one value 1.8 adds, the same way.
  'claudeQuota', 'codexQuota', 'extra', 'context', 'tokens', 'cost', 'forecast', 'budget', 'agents', 'cache',
]
const WINDOW_SELECTS: readonly WindowSelect[] = ['all', 'leading', 'worstPace', 'session', 'weekly', 'auto']
const LEGACY_WINDOWS: readonly LegacyWindows[] = ['all', 'leading']
const DENSITIES: readonly Density[] = ['full', 'compact', 'minimal']
const CLICK_ACTIONS: readonly ClickAction[] = ['dashboard', 'menu', 'refresh', 'openWebsite']
const ALIGNMENTS: readonly Alignment[] = ['left', 'right']
const SENSITIVITIES: readonly Sensitivity[] = ['relaxed', 'normal', 'strict', 'custom']
const PACE_LEVELS: readonly PaceLevels[] = ['binary', 'graded']
const BAR_STYLES: readonly BarStyle[] = ['line', 'shade', 'none']
const BAR_GLYPHS: readonly BarGlyphs[] = ['blocks', 'shapes', 'dots', 'pie']
const TIME_PROGRESS_STYLES: readonly TimeProgressStyle[] = ['marker', 'bar', 'none']
const INDICATORS: readonly Indicator[] = ['color', 'glyph', 'both', 'none']
const COLOR_MODES: readonly ColorMode[] = ['theme', 'monochrome']
const PERCENT_MODES: readonly PercentMode[] = ['used', 'remaining']
const OVERFLOW_DISPLAYS: readonly OverflowDisplay[] = ['clamp', 'actual']
const RESET_FORMATS: readonly ResetFormat[] = ['none', 'relative', 'absolute', 'both']
const HOUR_CYCLES: readonly HourCycle[] = ['auto', 'h12', 'h23']
const SHOW_AGE: readonly ShowAgeInItem[] = ['never', 'whenStale', 'always']
const SUMMARY_PERIODS: readonly SummaryPeriod[] = ['today', '7d', '30d']
// 2.0 §3 B7 rule 2: `both` (every provider) and each provider of the registry — the manifest's enum, which a test holds equal.
const SUMMARY_SCOPES: readonly SummaryScope[] = ['both', ...SOURCES]
const TOOLTIP_MODES: readonly TooltipMode[] = ['full', 'compact', 'off']
const DASHBOARD_SECTIONS: readonly DashboardSection[] = [
  'quota', 'agents', 'summary', 'context', 'kpis', 'tokens', 'chart', 'models', 'heatmap',
  'hours', 'records', 'tools', 'budget', 'history', 'projects', 'sessions',
  'dataQuality',
  // 1.10 A: the reader's prompts — the one section that acts (it types into a terminal), offered and never
  // in the default (§7a Q3), like `agents` in 1.6.
  'prompts',
]
const DEFAULT_RANGES: readonly DefaultRange[] = [
  'today', '7d', '30d', '90d', 'thisWeek', 'thisMonth', 'lastMonth', 'year', 'all',
]
const DASHBOARD_MODES: readonly DashboardMode[] = ['webview', 'quickPick', 'markdown']
const CHART_MODEL_STYLES: readonly ChartModelStyle[] = ['pattern', 'shade', 'both']
const START_OF_WEEK: readonly StartOfWeek[] = [
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
]
const UNKNOWN_MODEL_PRICING: readonly UnknownModelPricing[] = ['strict', 'family']
const QUOTA_SOURCES: readonly QuotaSource[] = ['auto', 'poll', 'cache']
const CLAUDE_SOURCE_IDS: readonly ClaudeSourceId[] = ['cacheFile', 'statusline', 'claudeJson', 'poll']
const CODEX_SOURCE_IDS: readonly CodexSourceId[] = ['cacheFile', 'transcript', 'poll']
const APP_SERVER_MODES: readonly AppServerMode[] = ['oneShot', 'persistent']
const USER_AGENT_MODES: readonly UserAgentMode[] = ['claudeCode', 'honest']
const ATTRIBUTIONS: readonly Attribution[] = ['none', 'project', 'session']
const PROJECT_NAME_MODES: readonly ProjectNameMode[] = ['basename', 'hash']
const ALERT_BASES: readonly AlertBasis[] = ['used', 'remaining']
const ALERT_WINDOW_CONDITIONS: readonly AlertWindowCondition[] = ['any', 'sessionOnly', 'weeklyOnly']

/**
 * 1.12 C2/C5 (§2.3): the notifications' value domains. They live here, beside every other enum a setting
 * holds, because `sanitize` filters against them; `notify.ts` re-exports them as the names §2.3 gives it.
 * The order of `NOTIFY_EVENTS` is the order the messages of one evaluation go out in.
 */
export const NOTIFY_EVENTS = ['agentWaiting', 'agentDone', 'quotaThreshold', 'quotaExhausted', 'quotaReset', 'paceWarning'] as const
export type NotifyEventKind = typeof NOTIFY_EVENTS[number]
export const NOTIFY_CHANNELS = ['webhook', 'telegram', 'ntfy', 'email'] as const
export type ChannelKind = typeof NOTIFY_CHANNELS[number]
/** Stage 1's generic JSON and stage 2's five presets: one channel, another body (C1 rule 2). */
export const WEBHOOK_FORMATS = ['generic', 'slack', 'discord', 'teams', 'mattermost', 'rocketChat'] as const
export type WebhookFormat = typeof WEBHOOK_FORMATS[number]
export const SMTP_SECURITIES = ['starttls', 'tls'] as const
export type SmtpSecurity = typeof SMTP_SECURITIES[number]
/** The collect file's "an" — every event but `quotaReset`, which is "aus" (§0b.3). */
const DEFAULT_NOTIFY_EVENTS: readonly NotifyEventKind[] = ['agentWaiting', 'agentDone', 'quotaThreshold', 'quotaExhausted', 'paceWarning']

const DEFAULT_STATUS_BAR: readonly StatusBarEntry[] = ['claudeQuota', 'codexQuota', 'tokens']
/** The quota cards first — the reading a glance is for — and the statistics beneath them. */
const DEFAULT_SECTIONS: readonly DashboardSection[] = [
  'quota', 'agents', 'tokens', 'summary', 'kpis', 'chart', 'models', 'heatmap', 'hours', 'dataQuality',
]
const DEFAULT_CLAUDE_SOURCES: readonly ClaudeSourceId[] = ['cacheFile', 'statusline', 'claudeJson', 'poll']
const DEFAULT_CODEX_SOURCES: readonly CodexSourceId[] = ['cacheFile', 'transcript', 'poll']
/** One threshold out of the box: 90 % is late enough to be rare and early enough to act on. */
const DEFAULT_THRESHOLDS: readonly number[] = [90]

/**
 * Per-model price override, in USD per 1M tokens. Every field is optional and merges
 * field-wise over the built-in table, so a user can correct a single rate without having to
 * restate a whole price row (and without accidentally zeroing the ones they omitted).
 */
export interface CustomPrice {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite5m?: number
  cacheWrite1h?: number
  /** Fast-mode rates (input/output); both required, because a half-stated pair is not a price. */
  fast?: { input: number; output: number }
}

const PRICE_FIELDS: readonly ('input' | 'output' | 'cacheRead' | 'cacheWrite5m' | 'cacheWrite1h')[] = [
  'input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h',
]

// ---------------------------------------------------------------------------
// The Config shape
// ---------------------------------------------------------------------------

export interface Config {
  /**
   * 1.9 A1: the language of Token Pace's own texts — `auto` (VS Code's display language) or an exact
   * registry id. Anything else a settings file holds (another case, a path, a number) is `auto`.
   * `"scope": "application"` in the manifest: the user's, never a workspace's.
   */
  language: LanguageSetting
  statusBar: { show: StatusBarEntry[] }
  windowSelect: WindowSelect
  /** Raw value of the deprecated `tokenPace.windows`; already folded into `windowSelect`. */
  windows: LegacyWindows
  density: Density
  clickAction: ClickAction
  usagePageLinks: boolean
  alignment: Alignment
  staleAfterMinutes: number
  /** Whether the manifest's one keybinding is active; read by VS Code, not by us. */
  keybindings: boolean
  /** Display-only plan names, per provider. Never a limit and never a denominator. */
  planName: Partial<Record<Source, string>>
  /**
   * 1.8 B2 (§0b.3, §0c): the opt-in keep-warm line — Token Pace types one fixed line into the VS Code
   * terminal that runs a Claude Code session, after a countdown, when every guard of keepWarm.ts holds.
   * Off by default; `"scope": "application"` in the manifest, so a workspace's settings cannot switch it
   * on; acts only with its own consent (`KeepWarmConsent`).
   */
  cacheKeepWarm: boolean

  pace: {
    sensitivity: Sensitivity
    tolerancePoints: number
    minElapsedPercent: number
    levels: PaceLevels
  }

  barWidth: number
  barStyle: BarStyle
  barGlyphs: BarGlyphs
  timeProgressStyle: TimeProgressStyle
  indicator: Indicator
  colorMode: ColorMode
  percentMode: PercentMode
  overflowDisplay: OverflowDisplay
  resetFormat: ResetFormat
  resetHourCycle: HourCycle
  showAgeInItem: ShowAgeInItem
  labels: Record<string, string>
  labelMaxChars: number
  summary: { period: SummaryPeriod; scope: SummaryScope }
  tooltip: TooltipMode
  tooltipExplanations: boolean

  dashboard: {
    sections: DashboardSection[]
    defaultRange: DefaultRange
    modelRows: number
    /** Rows per Records table. A cap on a top list, never on what is counted. */
    topN: number
    mode: DashboardMode
  }
  /** How the daily chart tells one provider's bands apart: strokes, lightness, or both. */
  chart: { modelStyle: ChartModelStyle }
  timezone: string
  dayBoundaryHour: number
  startOfWeek: StartOfWeek
  planPriceUsd: Partial<Record<Source, number>>
  calibration: { show: boolean }

  showCost: boolean
  customPrices: Record<string, CustomPrice>
  pricing: { multiplier: number; showListPrice: boolean }
  unknownModelPricing: UnknownModelPricing
  /** The user's own limits, already cleaned; an unusable entry was dropped whole. */
  budgets: BudgetSpec[]

  quotaSource: QuotaSource
  pollIntervalMinutes: number
  claudeQuotaSources: ClaudeSourceId[]
  codexQuotaSources: CodexSourceId[]
  claudeQuotaFile: string
  codexQuotaFile: string
  writeQuotaCache: boolean
  codexAppServer: { mode: AppServerMode }
  codexBinary: string
  userAgent: UserAgentMode
  credentials: { keychain: boolean }
  pollOnlyWhenFocused: boolean
  leaderElection: boolean

  /** Normalised to a list of trimmed, non-empty paths; empty means "use the defaults". */
  claudeDir: string[]
  codexDir: string[]
  /** 2.0 §3 B7 rule 1 (§0a.7, §7a Q19): Gemini CLI's `.gemini` directories — the recordings below each one's `tmp/`. */
  geminiDir: string[]

  hourRetentionDays: number
  retentionDays: number
  quotaHistoryDays: number
  attribution: Attribution
  showProjectNames: ProjectNameMode

  alerts: {
    thresholds: number[]
    basis: AlertBasis
    requireAhead: boolean
    minRemainingMinutes: number
    useItLoseIt: boolean
    forecastLeadMinutes: number
    onPaceFast: boolean
    windowCondition: AlertWindowCondition
    /** Percentage of a budget at which one alert is shown; `0` is off. */
    budgetPercent: number
  }

  /** 1.12 C5: the eight notification settings, sanitised by `readNotifyConfig`. */
  notifications: NotifyConfig

  debug: boolean
  debugLogFile: string
  diagnostics: { includeNetworkSetup: boolean }
}

// ---------------------------------------------------------------------------
// Structural configs handed to the pure modules. Declared here rather than
// imported so that config.ts stays independent of time.ts / pace.ts / alerts.ts;
// the shapes are those of spec §3.1, §3.2 and §3.16.
// ---------------------------------------------------------------------------

export interface TimeConfig {
  zone: string
  dayBoundaryHour: number
  startOfWeek: StartOfWeek
  hourCycle: HourCycle
}

export interface PaceConfig {
  sensitivity: Sensitivity
  tolerancePoints: number
  minElapsedPercent: number
  levels: PaceLevels
}

export interface AlertConfig {
  thresholds: number[]
  basis: AlertBasis
  requireAhead: boolean
  minRemainingMinutes: number
  useItLoseIt: boolean
  forecastLeadMinutes: number
  onPaceFast: boolean
  windowCondition: AlertWindowCondition
}

/**
 * 1.12 C5 (§2.3): the notification settings as the notifier reads them. **No field holds a secret** — no
 * webhook address (a Slack, Discord or Teams address is its credential), no bot token, no ntfy topic, no
 * password: those live in VS Code's secret storage (§0a.8). What is here is where a message goes and when.
 */
export interface NotifyConfig {
  /** The channels that may send; empty — the default — means nothing is ever sent (§0's amendment 1). */
  channels: ChannelKind[]
  /** The events the reader listed; an event not listed is never built (C2 rule 8). */
  events: NotifyEventKind[]
  /** `quotaThreshold`'s level per window kind, 0–100; `0` is off for that kind (§7a Q13). */
  thresholds: { session: number; weekly: number }
  /** The least time between two messages of one kind, 1–1440 minutes (C4 rule 2). */
  cooldownMinutes: number
  /** `secretHeader` is the header's name — not a secret; its value is (§0a.8). `''` when none is named. */
  webhook: { format: WebhookFormat; secretHeader: string }
  /** `''` unless it is a chat id Telegram accepts (`TELEGRAM_CHAT_ID_RE`). */
  telegram: { chatId: string }
  /** The ntfy server's `https:` address as typed, or `''` (no host by default, §7a Q21). */
  ntfy: { server: string }
  /** `host` a host name (or a bracketed IPv6 address) and nothing else; `from`/`to` an address or `''`. */
  email: { host: string; port: number; security: SmtpSecurity; user: string; from: string; to: string }
}

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Finite numbers only, clamped to the manifest range; `"10m"`, NaN and ∞ give the default. */
function num(raw: unknown, def: number, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return def
  return Math.min(max, Math.max(min, raw))
}

function bool(raw: unknown, def: boolean): boolean {
  return typeof raw === 'boolean' ? raw : def
}

function pick<T extends string>(raw: unknown, allowed: readonly T[], def: T): T {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : def
}

/** Keeps the user's order (it is the display order) and drops unknowns and duplicates. */
function list<T extends string>(raw: unknown, allowed: readonly T[], def: readonly T[]): T[] {
  if (!Array.isArray(raw)) return [...def]
  const out: T[] = []
  for (const v of raw) {
    if (typeof v !== 'string') continue
    if (!(allowed as readonly string[]).includes(v)) continue
    if (out.includes(v as T)) continue
    out.push(v as T)
  }
  return out
}

function text(raw: unknown, def = ''): string {
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : def
}

/** A path setting may be a single string or a list of them; the result is always a list. */
function pathList(raw: unknown): string[] {
  const src = Array.isArray(raw) ? raw : [raw]
  const out: string[] = []
  for (const v of src) {
    if (typeof v !== 'string') continue
    const t = v.trim()
    if (t === '' || out.includes(t)) continue
    out.push(t)
  }
  return out
}

function labelMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!isRecord(raw)) return out
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') continue
    const k = key.trim()
    if (k === '') continue
    out[k] = value.slice(0, 40)
  }
  return out
}

function priceMap(raw: unknown): Record<string, CustomPrice> {
  const out: Record<string, CustomPrice> = {}
  if (!isRecord(raw)) return out
  for (const [model, value] of Object.entries(raw)) {
    const name = model.trim()
    if (name === '' || !isRecord(value)) continue
    const price: CustomPrice = {}
    for (const field of PRICE_FIELDS) {
      const n = value[field]
      // A negative or non-finite rate is not a price; leaving it out keeps the built-in
      // value rather than turning the model into a free one.
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) price[field] = n
    }
    const fast = value.fast
    if (isRecord(fast)) {
      const fi = fast.input
      const fo = fast.output
      if (typeof fi === 'number' && Number.isFinite(fi) && fi >= 0 &&
          typeof fo === 'number' && Number.isFinite(fo) && fo >= 0) price.fast = { input: fi, output: fo }
    }
    if (Object.keys(price).length > 0) out[name] = price
  }
  return out
}

/**
 * One line of plain text out of whatever a settings file holds.
 *
 * The status-bar tooltip is markdown and prints the plan name inside a code span, so a
 * backtick in the value closes that span early and the rest of the tooltip is rendered as
 * the user's markup instead of ours. Control characters are the same defect one layer down:
 * a line break splits a one-line label in two, and the invisible C0/C1 characters make a
 * name look truncated for no reason a reader can see. So backticks are dropped, the
 * whitespace controls (tab, the line breaks, NEL and the two Unicode separators) become a
 * single space — `Max<newline>20x` stays two words rather than fusing into one — and the
 * remaining control characters are removed. Nothing is added: what is left is the user's own
 * text, only printable and on one line.
 */
export function oneLine(v: string): string {
  return v
    .replace(/`/g, '')
    .replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
}

/**
 * The plan names, cleaned, trimmed and cut at 40 characters like `labels` — the same rule,
 * because it is the same kind of value: a word the user chose that we print beside a
 * provider title. The cap is applied to the cleaned text, so stripped characters do not eat
 * into the 40 a user has to spend; a cut that lands on a space is trimmed again.
 */
function planNames(raw: unknown): Partial<Record<Source, string>> {
  const out: Partial<Record<Source, string>> = {}
  if (!isRecord(raw)) return out
  for (const key of SOURCES) {
    const v = raw[key]
    if (typeof v !== 'string') continue
    const t = oneLine(v).slice(0, 40).trim()
    if (t !== '') out[key] = t
  }
  return out
}

function planPrices(raw: unknown): Partial<Record<Source, number>> {
  const out: Partial<Record<Source, number>> = {}
  if (!isRecord(raw)) return out
  for (const key of SOURCES) {
    const n = raw[key]
    if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[key] = n
  }
  return out
}

/**
 * A non-array (an unset setting, a hand-edited string) yields the manifest default; an
 * explicit empty array stays empty, because "no notifications at all" is a choice.
 */
function alertThresholds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [...DEFAULT_THRESHOLDS]
  const out: number[] = []
  for (const v of raw) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    if (v <= 0 || v > 200) continue
    const rounded = Math.round(v * 10) / 10
    if (!out.includes(rounded)) out.push(rounded)
  }
  return out.sort((a, b) => a - b)
}

/**
 * 1.9 A1 rule 3: `'auto'` or an exact registry id — the case included, since the id is also a file
 * tag (`'FR'` is not `fr`). Everything else is `'auto'`: the value never reaches a path, and
 * activation says in the log that it was not used (without repeating it — it is text the user typed).
 */
export function languageSetting(raw: unknown): LanguageSetting {
  return raw === 'auto' || isLanguageId(raw) ? raw : 'auto'
}

// ---------------------------------------------------------------------------
// Notifications (1.12 C5 rule 3)
// ---------------------------------------------------------------------------

/** C1 rule 3: a numeric chat id (a group's is negative) or a public channel's `@name`. */
export const TELEGRAM_CHAT_ID_RE = /^-?\d{1,20}$|^@[A-Za-z0-9_]{5,64}$/
/** C1 rule 1: the name of the header that carries the webhook's secret — letters, digits and `-`. */
export const SECRET_HEADER_RE = /^[A-Za-z0-9-]{1,64}$/
/** C5 rule 3: one address, no display name, no second address, no space. */
export const EMAIL_ADDRESS_RE = /^[^\s@<>"]+@[^\s@<>"]+$/
/**
 * An SMTP host as a host name or an IPv4 or bracketed IPv6 address — never a URL, never `user:pass@host`
 * (a setting holds no credential, §0a.8), never a port (that is `email.port`).
 */
const SMTP_HOST_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$|^\[[0-9A-Fa-f:.]{2,45}\]$/

/**
 * 1.12 C1 rule 1, C5 rule 3: an `https:` address with a host and without credentials or a fragment in it,
 * parsed — or null. `http:`, `user:pass@host`, `#…` and anything that is no URL are refused: an address
 * with its credentials in it would put a secret where a setting or a log line could show it.
 * notifyChannels.ts (P7) sends only to what this accepts.
 */
export function httpsOnly(url: string): URL | null {
  if (typeof url !== 'string') return null
  const raw = url.trim()
  if (raw === '' || raw.includes('#') || /\s/.test(raw)) return null
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.hostname === '' || u.username !== '' || u.password !== '') return null
  return u
}

/** A string setting's value through a pattern: trimmed, or `''` when it does not match (a `config` failure at send time). */
function matching(raw: unknown, re: RegExp): string {
  if (typeof raw !== 'string') return ''
  const v = raw.trim()
  return re.test(v) ? v : ''
}

/** 1.12 C5 rule 3: `0` is off; a value that is not a finite number is the default. */
function thresholdOf(raw: unknown): number {
  return Math.round(num(raw, 80, 0, 100))
}

/**
 * 1.12 C5 rule 3: the eight notification settings, each value checked on its own — unknown `channels` and
 * `events` dropped and duplicates removed (the user's order kept), the thresholds clamped to 0–100, the
 * cooldown to 1–1440, the port to 1–65535, `security` one of two, the addresses to one plain address, the
 * ntfy server through `httpsOnly`, the header's name through its pattern, the chat id through Telegram's.
 * A value that fails is the default or `''`, never a half-usable one: an empty field is a `config` failure
 * the diagnostics can name, a mangled one would be a message to the wrong place.
 */
export function readNotifyConfig(get: (key: string) => unknown): NotifyConfig {
  const obj = (key: string): Record<string, unknown> => {
    const v = get(key)
    return isRecord(v) ? v : {}
  }
  const thresholds = obj('tokenPace.notifications.thresholds')
  const webhook = obj('tokenPace.notifications.webhook')
  const telegram = obj('tokenPace.notifications.telegram')
  const ntfy = obj('tokenPace.notifications.ntfy')
  const email = obj('tokenPace.notifications.email')
  const server = typeof ntfy.server === 'string' && httpsOnly(ntfy.server) !== null ? ntfy.server.trim() : ''
  const user = typeof email.user === 'string' ? oneLine(email.user).slice(0, 254) : ''
  return {
    channels: list(get('tokenPace.notifications.channels'), NOTIFY_CHANNELS, []),
    events: list(get('tokenPace.notifications.events'), NOTIFY_EVENTS, DEFAULT_NOTIFY_EVENTS),
    thresholds: { session: thresholdOf(thresholds.session), weekly: thresholdOf(thresholds.weekly) },
    cooldownMinutes: num(get('tokenPace.notifications.cooldownMinutes'), 10, 1, 1440),
    webhook: {
      format: pick(webhook.format, WEBHOOK_FORMATS, 'generic'),
      secretHeader: matching(webhook.secretHeader, SECRET_HEADER_RE),
    },
    telegram: { chatId: matching(telegram.chatId, TELEGRAM_CHAT_ID_RE) },
    ntfy: { server },
    email: {
      host: matching(email.host, SMTP_HOST_RE),
      port: Math.trunc(num(email.port, 587, 1, 65535)),
      security: pick(email.security, SMTP_SECURITIES, 'starttls'),
      user,
      from: matching(email.from, EMAIL_ADDRESS_RE),
      to: matching(email.to, EMAIL_ADDRESS_RE),
    },
  }
}

// ---------------------------------------------------------------------------
// sanitize / readConfig
// ---------------------------------------------------------------------------

/**
 * Turns a raw `{ 'tokenPace.<key>': value }` map into a `Config`. Pure: no vscode, no fs,
 * no clock — which is what makes the validation testable.
 */
export function sanitize(raw: Record<string, unknown>): Config {
  const get = (key: string): unknown => raw[key]

  // The deprecated `tokenPace.windows` only speaks while `windowSelect` is untouched, so an
  // existing "leading" configuration keeps working but never overrides a deliberate choice.
  // The test is presence, not value: since 1.1 the default is 'worstPace', which is also a
  // value people write out by hand, and comparing against it would silently discard theirs.
  const rawSelect = get('tokenPace.windowSelect')
  const selectIsSet = typeof rawSelect === 'string' && (WINDOW_SELECTS as readonly string[]).includes(rawSelect)
  const legacyWindows = pick(get('tokenPace.windows'), LEGACY_WINDOWS, 'all')
  let windowSelect = pick(rawSelect, WINDOW_SELECTS, 'worstPace')
  if (!selectIsSet && legacyWindows === 'leading') windowSelect = 'leading'

  return {
    language: languageSetting(get('tokenPace.language')),
    statusBar: { show: list(get('tokenPace.statusBar.show'), STATUS_BAR_ENTRIES, DEFAULT_STATUS_BAR) },
    windowSelect,
    windows: legacyWindows,
    density: pick(get('tokenPace.density'), DENSITIES, 'full'),
    clickAction: pick(get('tokenPace.clickAction'), CLICK_ACTIONS, 'dashboard'),
    usagePageLinks: bool(get('tokenPace.usagePageLinks'), true),
    alignment: pick(get('tokenPace.alignment'), ALIGNMENTS, 'left'),
    staleAfterMinutes: num(get('tokenPace.staleAfterMinutes'), 20, 1, 1440),
    keybindings: bool(get('tokenPace.keybindings'), true),
    planName: planNames(get('tokenPace.planName')),
    cacheKeepWarm: bool(get('tokenPace.cacheKeepWarm'), false),

    pace: {
      sensitivity: pick(get('tokenPace.pace.sensitivity'), SENSITIVITIES, 'normal'),
      tolerancePoints: num(get('tokenPace.pace.tolerancePoints'), 0, 0, 20),
      minElapsedPercent: num(get('tokenPace.pace.minElapsedPercent'), 3, 0, 20),
      levels: pick(get('tokenPace.pace.levels'), PACE_LEVELS, 'binary'),
    },

    barWidth: num(get('tokenPace.barWidth'), 8, 0, 20),
    barStyle: pick(get('tokenPace.barStyle'), BAR_STYLES, 'line'),
    barGlyphs: pick(get('tokenPace.barGlyphs'), BAR_GLYPHS, 'blocks'),
    timeProgressStyle: pick(get('tokenPace.timeProgressStyle'), TIME_PROGRESS_STYLES, 'marker'),
    indicator: pick(get('tokenPace.indicator'), INDICATORS, 'both'),
    colorMode: pick(get('tokenPace.colorMode'), COLOR_MODES, 'theme'),
    percentMode: pick(get('tokenPace.percentMode'), PERCENT_MODES, 'used'),
    overflowDisplay: pick(get('tokenPace.overflowDisplay'), OVERFLOW_DISPLAYS, 'actual'),
    resetFormat: pick(get('tokenPace.resetFormat'), RESET_FORMATS, 'relative'),
    resetHourCycle: pick(get('tokenPace.resetHourCycle'), HOUR_CYCLES, 'auto'),
    showAgeInItem: pick(get('tokenPace.showAgeInItem'), SHOW_AGE, 'whenStale'),
    labels: labelMap(get('tokenPace.labels')),
    labelMaxChars: num(get('tokenPace.labelMaxChars'), 0, 0, 40),
    summary: {
      period: pick(get('tokenPace.summary.period'), SUMMARY_PERIODS, 'today'),
      scope: pick(get('tokenPace.summary.scope'), SUMMARY_SCOPES, 'both'),
    },
    tooltip: pick(get('tokenPace.tooltip'), TOOLTIP_MODES, 'full'),
    tooltipExplanations: bool(get('tokenPace.tooltipExplanations'), false),

    dashboard: {
      sections: list(get('tokenPace.dashboard.sections'), DASHBOARD_SECTIONS, DEFAULT_SECTIONS),
      defaultRange: pick(get('tokenPace.dashboard.defaultRange'), DEFAULT_RANGES, '30d'),
      modelRows: num(get('tokenPace.dashboard.modelRows'), 12, 0, 500),
      topN: Math.trunc(num(get('tokenPace.dashboard.topN'), 5, 1, 20)),
      mode: pick(get('tokenPace.dashboard.mode'), DASHBOARD_MODES, 'webview'),
    },
    chart: { modelStyle: pick(get('tokenPace.chart.modelStyle'), CHART_MODEL_STYLES, 'pattern') },
    timezone: text(get('tokenPace.timezone'), 'system'),
    dayBoundaryHour: Math.trunc(num(get('tokenPace.dayBoundaryHour'), 0, 0, 23)),
    startOfWeek: pick(get('tokenPace.startOfWeek'), START_OF_WEEK, 'monday'),
    planPriceUsd: planPrices(get('tokenPace.planPriceUsd')),
    calibration: { show: bool(get('tokenPace.calibration.show'), false) },

    showCost: bool(get('tokenPace.showCost'), true),
    customPrices: priceMap(get('tokenPace.customPrices')),
    pricing: {
      multiplier: num(get('tokenPace.pricing.multiplier'), 1, 0.01, 10),
      showListPrice: bool(get('tokenPace.pricing.showListPrice'), false),
    },
    unknownModelPricing: pick(get('tokenPace.unknownModelPricing'), UNKNOWN_MODEL_PRICING, 'strict'),
    budgets: sanitizeBudgets(get('tokenPace.budgets')),

    quotaSource: pick(get('tokenPace.quotaSource'), QUOTA_SOURCES, 'auto'),
    pollIntervalMinutes: num(get('tokenPace.pollIntervalMinutes'), 30, 5, 1440),
    claudeQuotaSources: list(get('tokenPace.claudeQuotaSources'), CLAUDE_SOURCE_IDS, DEFAULT_CLAUDE_SOURCES),
    codexQuotaSources: list(get('tokenPace.codexQuotaSources'), CODEX_SOURCE_IDS, DEFAULT_CODEX_SOURCES),
    claudeQuotaFile: text(get('tokenPace.claudeQuotaFile')),
    codexQuotaFile: text(get('tokenPace.codexQuotaFile')),
    writeQuotaCache: bool(get('tokenPace.writeQuotaCache'), false),
    // 1.12 A1 rule 1: the standing connection is the default; `oneShot` is the opt-out.
    codexAppServer: { mode: pick(get('tokenPace.codexAppServer.mode'), APP_SERVER_MODES, 'persistent') },
    codexBinary: text(get('tokenPace.codexBinary')),
    userAgent: pick(get('tokenPace.userAgent'), USER_AGENT_MODES, 'claudeCode'),
    credentials: { keychain: bool(get('tokenPace.credentials.keychain'), true) },
    pollOnlyWhenFocused: bool(get('tokenPace.pollOnlyWhenFocused'), true),
    leaderElection: bool(get('tokenPace.leaderElection'), true),

    claudeDir: pathList(get('tokenPace.claudeDir')),
    codexDir: pathList(get('tokenPace.codexDir')),
    geminiDir: pathList(get('tokenPace.geminiDir')),

    hourRetentionDays: num(get('tokenPace.hourRetentionDays'), 45, 1, 3650),
    retentionDays: num(get('tokenPace.retentionDays'), 400, 60, 36500),
    quotaHistoryDays: num(get('tokenPace.quotaHistoryDays'), 30, 0, 90),
    attribution: pick(get('tokenPace.attribution'), ATTRIBUTIONS, 'none'),
    showProjectNames: pick(get('tokenPace.showProjectNames'), PROJECT_NAME_MODES, 'hash'),

    alerts: {
      thresholds: alertThresholds(get('tokenPace.alerts.thresholds')),
      basis: pick(get('tokenPace.alerts.basis'), ALERT_BASES, 'used'),
      requireAhead: bool(get('tokenPace.alerts.requireAhead'), true),
      minRemainingMinutes: num(get('tokenPace.alerts.minRemainingMinutes'), 60, 0, 10080),
      useItLoseIt: bool(get('tokenPace.alerts.useItLoseIt'), false),
      forecastLeadMinutes: num(get('tokenPace.alerts.forecastLeadMinutes'), 0, 0, 1440),
      onPaceFast: bool(get('tokenPace.alerts.onPaceFast'), false),
      windowCondition: pick(get('tokenPace.alerts.windowCondition'), ALERT_WINDOW_CONDITIONS, 'any'),
      budgetPercent: num(get('tokenPace.alerts.budgetPercent'), 0, 0, 200),
    },

    notifications: readNotifyConfig(get),

    debug: bool(get('tokenPace.debug'), false),
    debugLogFile: text(get('tokenPace.debugLogFile')),
    diagnostics: { includeNetworkSetup: bool(get('tokenPace.diagnostics.includeNetworkSetup'), true) },
  }
}

/** Reads and validates the current settings. The only function here that touches vscode. */
export function readConfig(): Config {
  // Required lazily so that the validating half of this module stays loadable outside the
  // extension host (tests, and any future non-vscode consumer).
  const vscode = require('vscode') as typeof import('vscode')
  const c = vscode.workspace.getConfiguration()
  const raw: Record<string, unknown> = {}
  for (const key of CONFIG_KEYS) raw[key] = c.get(key)
  return sanitize(raw)
}

/** Structural stand-in for `vscode.ConfigurationChangeEvent`, so this stays vscode-free. */
export interface ConfigurationChangeLike {
  affectsConfiguration(section: string): boolean
}

/**
 * True when the change touches any of `keys` (with or without the `tokenPace.` prefix).
 *
 * The bare namespace is a key too: `affects(e, ['tokenPace'])` asks whether *any* setting of
 * the extension changed. It must not be prefixed into `tokenPace.tokenPace`, a section that
 * does not exist — that misspelling silently switched the whole live-settings path off, so
 * every change waited for a reload.
 */
export function affects(e: ConfigurationChangeLike, keys: string[]): boolean {
  for (const key of keys) {
    const full = key === 'tokenPace' || key.startsWith('tokenPace.') ? key : `tokenPace.${key}`
    if (e.affectsConfiguration(full)) return true
  }
  return false
}

/** 1.12 C5: the notification settings — every key of CONFIG_KEYS under `tokenPace.notifications.`. */
export const NOTIFY_CONFIG_KEYS: readonly string[] = CONFIG_KEYS.filter((k) => k.startsWith('tokenPace.notifications.'))

/**
 * 1.12 C5 rule 3 (`affects()` routes them to the notifier only): true when a change touches a notification
 * setting and no other key this module reads — the settings handler then hands the new configuration to the
 * notifier and leaves everything else as it is (no frame, no quota options, no watcher). False for a change
 * that touches nothing of the notifications, and for one that touches them and anything else too.
 */
export function notifyOnly(e: ConfigurationChangeLike): boolean {
  if (!affects(e, [...NOTIFY_CONFIG_KEYS])) return false
  return !affects(e, CONFIG_KEYS.filter((k) => !NOTIFY_CONFIG_KEYS.includes(k)))
}

// ---------------------------------------------------------------------------
// Wording that more than one renderer needs
//
// The view model and the status bar render independently — the bar is deliberately free of
// the view model so it can be built without it — so a sentence both of them say has to live
// somewhere both of them already import. That is this module, and the alternative is two
// copies of one promise drifting apart.
// ---------------------------------------------------------------------------

/**
 * What the context window is, said wherever it is shown.
 *
 * It describes one Claude Code conversation as the status line reported it: not the account,
 * not comparable to a quota window, and not something Token Pace could count for itself.
 *
 * A function, not a constant: the translation bundle arrives at activation, so a sentence
 * built at module load would stay English for the rest of the session.
 */
export function contextNote(): string {
  return t('current session, via the status line')
}

/** Where a plan name came from. A configured one is always labelled as such where it prints. */
export type PlanSource = 'provider' | 'configured'

/**
 * The plan name to show for a provider, and who said it.
 *
 * The provider's own word always wins; `tokenPace.planName` is a fallback the user typed, and
 * it is marked as configured everywhere it appears — a name someone wrote into a settings file
 * is not a reading. Neither kind is ever turned into a limit: no plan name implies a quota
 * here, which is why this returns a label and nothing else.
 *
 * One rule in one place: the quota card, the three views, the export and the status-bar
 * tooltip all print the result of this function, so they cannot disagree about the suffix.
 */
export function planNameOf(
  cfg: Config,
  source: Source,
  provided: string | null,
): { name: string; from: PlanSource } | null {
  if (typeof provided === 'string' && provided.trim() !== '') {
    return { name: provided.trim(), from: 'provider' }
  }
  const configured = cfg.planName[source]
  return configured ? { name: configured, from: 'configured' } : null
}

/**
 * 2.0 §3 A3 rules 1, 5 and 6: the per-provider settings as the registry's records — the one place a pair
 * of settings becomes a table by provider (the settings stay spelled out in the manifest, where a reader
 * finds them). A provider without such a setting has no entry, and the registry's default applies.
 */
export function transcriptDirsOf(cfg: Pick<Config, 'claudeDir' | 'codexDir' | 'geminiDir'>): Partial<Record<Source, string[]>> {
  return { claude: cfg.claudeDir, codex: cfg.codexDir, gemini: cfg.geminiDir }
}

/** The quota cache file settings by provider (`tokenPace.claudeQuotaFile`, `tokenPace.codexQuotaFile`). */
export function quotaFilesOf(cfg: Pick<Config, 'claudeQuotaFile' | 'codexQuotaFile'>): Partial<Record<Source, string>> {
  return { claude: cfg.claudeQuotaFile, codex: cfg.codexQuotaFile }
}

/** The quota source orders by provider (`tokenPace.claudeQuotaSources`, `tokenPace.codexQuotaSources`). */
export function quotaOrdersOf(
  cfg: Pick<Config, 'claudeQuotaSources' | 'codexQuotaSources'>,
): Partial<Record<Source, Array<ClaudeSourceId | CodexSourceId>>> {
  return { claude: cfg.claudeQuotaSources, codex: cfg.codexQuotaSources }
}

/** 2.1.2 C2 (audit A2-2): the setting that holds a provider's quota source order — `tokenPace.claudeQuotaSources` for `claude`. */
export function quotaSourcesSettingOf(source: Source): string {
  return `tokenPace.${source}QuotaSources`
}

/**
 * `plan Max 20x` or `plan Max 20x (as configured)`; null when no name is known.
 *
 * Through the seam, and with the same two keys the status-bar tooltip uses: the card, the
 * Quick Pick, the markdown report and the clipboard export all print this fragment, and a
 * German page that says "plan max20" between two German words is the card speaking with two
 * voices. Called at render time, so the bundle is already in place.
 */
export function planText(plan: { name: string; from: PlanSource } | null): string | null {
  if (plan === null) return null
  return plan.from === 'configured'
    ? t('plan {0} (as configured)', plan.name)
    : t('plan {0}', plan.name)
}

export function readTimeConfig(cfg: Config): TimeConfig {
  return {
    zone: cfg.timezone,
    dayBoundaryHour: cfg.dayBoundaryHour,
    startOfWeek: cfg.startOfWeek,
    hourCycle: cfg.resetHourCycle,
  }
}

export function readPaceConfig(cfg: Config): PaceConfig {
  return {
    sensitivity: cfg.pace.sensitivity,
    tolerancePoints: cfg.pace.tolerancePoints,
    minElapsedPercent: cfg.pace.minElapsedPercent,
    levels: cfg.pace.levels,
  }
}

/**
 * The alert settings, plus the budget level.
 *
 * `budgetPercent` is not part of `AlertConfig`: that interface describes the quota alerts,
 * which every existing caller builds by hand. The intersection keeps the field required for
 * whoever reads a real configuration and optional for whoever builds one in a test.
 */
export function readAlertConfig(cfg: Config): AlertConfig & { budgetPercent: number } {
  return {
    thresholds: [...cfg.alerts.thresholds],
    basis: cfg.alerts.basis,
    requireAhead: cfg.alerts.requireAhead,
    minRemainingMinutes: cfg.alerts.minRemainingMinutes,
    useItLoseIt: cfg.alerts.useItLoseIt,
    forecastLeadMinutes: cfg.alerts.forecastLeadMinutes,
    onPaceFast: cfg.alerts.onPaceFast,
    windowCondition: cfg.alerts.windowCondition,
    budgetPercent: cfg.alerts.budgetPercent,
  }
}
