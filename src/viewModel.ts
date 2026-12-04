// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The one typed snapshot every view renders.
 *
 * The webview, the QuickPick, the markdown document, the status-bar tooltips and the
 * markdown export all read this object and nothing else. That is the only way three
 * renderings of the same numbers stay the same numbers; a second derivation is a second
 * opinion waiting to happen.
 *
 * Pure by contract: no vscode, no fs, no clock of its own — `now` comes in as a parameter,
 * so the whole model is reproducible in a test. (2.1.3 R4-4: the one thing it asks the environment is the home
 * directory, to print it as `~` in a quota card's reason.)
 */

import * as os from 'os'

import { QUOTA_SOURCES, SOURCES, USAGE_PAGE, adapterFor, hasStatusLineSource } from './adapters'
import { AGENT_RETENTION_DAYS, AgentTreeVm, HookEntry, MAX_AGENT_MORE, MAX_MORE_PAGES } from './agentTree'
import { buildAgentTree, sessionShortName, spanText } from './agentTreeBuild'
import { Aggregator, GEMINI_SEEN_CAP, GeminiQuality, HourQuery, Metric, billable } from './agg'
import { BudgetRow, budgetRows } from './budget'
import {
  CACHE_TEXT_MAX, CACHE_WATCH_MAX, CacheSource, CacheWatchEntry, CachePhase, cacheCostText, cacheLineText, cacheMoreText,
  codexCacheText, watchCaches,
} from './cacheWatch'
import {
  Config, contextNote, DashboardSection, PlanSource, planNameOf, planText, readPaceConfig,
  readTimeConfig,
} from './config'
import { scrubHome } from './diagnostics'
import { digest } from './digest'
import { listOf, locale, t } from './i18n'
import {
  FlagId, LANGUAGES, LanguageId, LanguageSetting, ResolvedLanguage, TextDirection, isLanguageId, languageDir, languageEntry,
  languageName, resolveLanguage,
} from './languages'
import {
  Calibration, ForecastConfig, calibration, forecast, retrospective, Retro,
} from './forecast'
import {
  PaceConfig, effectivePace, paceVerdict, severityOf, windowDisplay, WindowDisplay, windowElapsed,
} from './pace'
import { explainWindow, WindowExplain } from './paceExplain'
import { PRICE_SOURCE_PAGES, PRICES_AS_OF, PRICES_CHECKED_LATER, PricingOptions, isCustomPricing, normalizeModel } from './prices'
import {
  PROMPT_TEXT_MAX_CHARS, PROMPT_TITLE_MAX_CHARS, PROMPTS_MAX, PromptOpFailure, PromptsRead, isPromptId, promptEntries,
} from './prompts'
import { promptCacheText } from './promptCache'
import { PromptSendBlock, PromptVerdict, promptBlockText } from './promptSend'
import { MAX_PROJECT_FILTER, OTHER_PROJECTS, PROJECT_CAP, isProjectKey, projectLabel } from './project'
import { ageMinutes, compact, estimate, extraUsageText, full, originName, percentOf, percentText } from './render'
import { QuotaHistory } from './quotaHistory'
import { turnedOver } from './resetRule'
// Type only: the view model must not pull the file readers of `quotaSources` into its bundle.
import type { ContextReading, PromptCacheReading } from './quotaSources'
import type { AgentKind } from './terminalWatch'
import {
  CHART_SPLITS, CacheEconomyRow, CacheHourRecord, CalendarRows, ChartData, ChartSeries, ChartSplit,
  CompositionEntry, CostDayRecord, DrillData, HeatmapData, HourSums, HoursData, Kpi, KpiExplain, LocalBlockRow, ModelRow,
  ModelSort, ModelSortKey, ModelTotal, MODEL_SORT_KEYS, PeriodRow, PlanFactorRow, ProjectRow, RecordEntry, RecordsData,
  SOURCE_TITLE, SessionRecord, SessionRow, StatsCtx, TotalRow, TotalsWindow,
  cacheEconomy, cacheStates, calendar, chart, composition,
  drill as drillStats, filterFor, heatmap, hours, kpis, localBlock, modelTable, planFactors,
  projectRows, projectUsage, records as recordsOf, sessionRows, totalsFor, totalsWindowSpans,
} from './stats'
import {
  DayRange, RangePreset, TimeConfig, addDays, ageText, attemptWhen, clockStamp, dayCount, dayOf, formatDay, formatReset,
  formatTime, lastFailureText, rangeFor, isDay, previousRange, refreshWords, resetClock,
} from './time'
import {
  AgentRec, Attribution, Bucket, Forecast, PaceLevel, PaceVerdict, ProblemKind, ProjectLabel, QuotaSample,
  QuotaState, QuotaWindow, Source, TOOL_NAME_CAP, emptyBucket,
} from './types'

export type {
  CacheEconomyRow, CacheHourRecord, CalendarRows, ChartData, ChartSeries, ChartSplit, CompositionEntry, CostDayRecord,
  DrillData, HeatmapData, HoursData, Kpi, KpiExplain, LocalBlockRow, ModelRow, ModelSort, ModelSortKey, ModelTotal, PeriodRow,
  PlanFactorRow, ProjectRow, RecordEntry, RecordsData, SessionRecord, SessionRow, TotalRow,
}

/** Re-exported so a view names a budget row from the model that produced it. */
export type { BudgetRow }

/**
 * The provider titles, re-exported so the text views name a window's provider from the same
 * table the cards do: "5 h" alone is ambiguous the moment both providers report one.
 */
export { SOURCE_TITLE }

// ---------------------------------------------------------------------------
// UI state and the webview message protocol
// ---------------------------------------------------------------------------

/** Whether the composition bar shows the cache parts or the rest of the mix without them. */
export type CompositionCache = 'all' | 'noCache'

/**
 * 1.7 F1: what the provider switch at the top of the dashboard shows — one provider, or every one
 * (`all`, the page as 1.6 drew it). View state, stored as the list `UiState.providers` it has
 * always been: one source, or all of them.
 */
export type ProviderView = 'all' | Source

/** 1.7 F1: a value the switch can show — `all` or a known source; the one check the parser and the reducer make. */
export function isProviderView(v: unknown): v is ProviderView {
  return v === 'all' || (typeof v === 'string' && (SOURCES as readonly string[]).includes(v))
}

/**
 * 1.7 F1: the view a stored provider list stands for. Exactly one known source is that source;
 * anything else — every source in either order, none, a source twice, an unknown one, a subset a
 * third provider would allow — is `all`. So every list a 1.6 build could store maps onto a state
 * of the switch, and none needs a migration.
 */
export function providerViewOf(providers: readonly Source[]): ProviderView {
  if (!Array.isArray(providers) || providers.length !== 1) return 'all'
  const only: unknown = providers[0]
  return typeof only === 'string' && (SOURCES as readonly string[]).includes(only) ? (only as Source) : 'all'
}

/** 1.7 F1: the sources a view shows — every one in registry order for `all`, else the one. */
export function viewSources(view: ProviderView): Source[] {
  return view !== 'all' && isProviderView(view) ? [view] : [...SOURCES]
}

export interface UiState {
  range: RangePreset | { from: string; to: string }
  sort: { key: string; dir: 'asc' | 'desc' }
  providers: Source[]
  models: string[]
  /**
   * 1.14 §0a.8: the project filter — the keys of the filtered-on projects (project.ts `PROJECT_KEY_RE` or
   * `OTHER_PROJECTS`), at most MAX_PROJECT_FILTER; keys, never names. Kept across a change of provider (a project spans
   * both programs, §3 A4 rule 11); a key the label table no longer holds filters nothing (buildViewModel) and is dropped
   * at the next restore, every key while attribution is none (extension.ts restoreUi).
   */
  projects: string[]
  metric: Metric
  /**
   * Whether the composition bar draws the three cache parts. Cache reads dwarf everything
   * else on most days, so 'noCache' is how the remaining parts become readable at all; the
   * bar states what it left out rather than quietly rescaling.
   */
  compositionCache: CompositionCache
  heatmapMetric: 'usage' | 'cost'
  hourZone: 'local' | 'utc'
  drillDay: string | null
  /**
   * Section keys the reader has folded away. Collapsed rather than hidden: the section stays
   * in the list and in `dashboard.sections`, so nothing is lost and a fold is undone by the
   * same click that made it.
   */
  collapsed: string[]
  /**
   * Agent tree node keys the reader has opened (children shown), oldest first. The tree starts
   * collapsed — only the sessions show — and a node stays open across pushes and reloads until
   * the reader closes it again, or until MAX_AGENT_EXPANDED later opens have pushed it out.
   */
  agentsExpanded: string[]
  /** The agent tree node whose details are open, or null. */
  agentSelected: string | null
  /**
   * 1.6 N2: which row of the selected node its details open under, when the page has more than
   * one — its row in the tree, or its row in the running list. The row the reader clicked; the
   * other one, when only one of them is on the page. 'tree' while nothing is selected.
   */
  agentSelectedIn: AgentSelectedIn
  /**
   * 1.6 D3: the opened nodes whose "more" row the reader pressed, and how often — each step
   * shows MAX_GROUP_CHILDREN children more, at most MAX_MORE_PAGES steps. The most recently
   * raised last, at most MAX_AGENT_MORE entries: one more forgets the one raised longest ago.
   * Closing a node removes its entry, so it opens with its first fifty again.
   */
  agentsMore: Array<{ key: string; pages: number }>
  /**
   * 1.6 L3: whether the 7-day block "where the agent tokens went" is open — below the running
   * list, before the tree. Closed by default; the view model builds the block only while it is open.
   */
  agentsWeekOpen: boolean
  /**
   * 1.6 O2: what the chart's columns are split into — the models of each provider (the default,
   * every build before 1.6), or each provider's main sessions and subagents (the chart's
   * "subagents" chip).
   */
  chartSplit: ChartSplit
}

/**
 * 1.6 N2: the places a selected node's details can open under — the row of the tree, the row of
 * the running list, and (1.6 L3) the row of the 7-day block's largest agents. The one list the
 * parser, the reducer and the restore filter check a place against.
 */
export const AGENT_SELECTED_IN = ['tree', 'now', 'week'] as const
export type AgentSelectedIn = (typeof AGENT_SELECTED_IN)[number]

/** The commands the webview may ask for. Nothing outside this list is ever executed. */
export const WEBVIEW_COMMANDS = [
  'tokenPace.refreshQuota',
  'tokenPace.rescan',
  'tokenPace.showOutput',
  'tokenPace.openSettings',
  'tokenPace.exportCsv',
  'tokenPace.exportJson',
  'tokenPace.copySummary',
  'tokenPace.copyDiagnostics',
  'tokenPace.clearStoredData',
  // The dashboard's own empty state offers the two ways to get a quota reading, and a card
  // that follows another window offers the dashboard. Both commands ask before they act —
  // connecting the status line goes through its own write consent and its own backup — so
  // the webview can name them without being able to do anything by naming them.
  'tokenPace.connectStatusLine',
  'tokenPace.showDashboard',
  // The details panel's Copy ID button: it copies the id of the node whose details are open —
  // an identifier the panel already shows — and takes no argument the page could choose.
  'tokenPace.copyAgentId',
  // 1.10 A1 rule 8 (§0a.2): the Prompts section's restore button — the palette's command, which brings back
  // the shipped prompts missing from the list and takes no argument.
  'tokenPace.restoreDefaultPrompts',
] as const
export type WebviewCommandId = (typeof WEBVIEW_COMMANDS)[number]

export type WebviewMessage =
  | { type: 'setRange'; preset: RangePreset }
  | { type: 'setRange'; from: string; to: string }
  | { type: 'setSort'; key: ModelSortKey; dir: 'asc' | 'desc' }
  | { type: 'setFilter'; providers: Source[]; models: string[]; projects: string[] }
  /** 1.7 F1: the provider switch — one provider, or every one. */
  | { type: 'setProvider'; provider: ProviderView }
  | { type: 'setMetric'; metric: Metric }
  | { type: 'setCompositionCache'; mode: CompositionCache }
  | { type: 'setHeatmapMetric'; metric: 'usage' | 'cost' }
  | { type: 'setHourZone'; zone: 'local' | 'utc' }
  | { type: 'drill'; day: string | null }
  | { type: 'toggleSection'; key: DashboardSectionKey }
  | { type: 'agentToggle'; key: string }
  | { type: 'agentSelect'; key: string | null; from?: AgentSelectedIn }
  | { type: 'agentMore'; key: string }
  | { type: 'agentsWeek' }
  | { type: 'setChartSplit'; split: ChartSplit }
  | { type: 'openSectionSettings'; key: DashboardSectionKey }
  | { type: 'refresh' }
  /**
   * The page's acknowledgement of a whole render: how many sections `vm.sections` lists, and (1.10 P5, Review 1b
   * F7) the keys of the sections it drew — a listed key it has no renderer for, or leaves out, is not among them.
   */
  | { type: 'rendered'; sections: number; drawn: DashboardSectionKey[] }
  /**
   * 2.1.1 audit A5-4: the page's script has run and its listeners stand. The host answers a ready it did not write the
   * document for (a reload of the webview without a new resolve) with the whole page.
   */
  | { type: 'ready' }
  | { type: 'command'; id: WebviewCommandId }
  /**
   * 1.9 A3 (§0a.3): the language picker's choice — `auto` or a registry id, never anything else. The host
   * writes it into the user settings (`tokenPace.language`); it is no view state and changes no `UiState`.
   */
  | { type: 'setLanguage'; id: LanguageSetting }
  /**
   * 1.10 §0a.2: the Prompts section's four actions. Each names an entry by its id (PROMPT_ID_RE; a save's
   * `null` is a new entry). A send never carries a text: the host types the text it reads from prompts.json
   * (or the shipped words) for that id, so no page can make Token Pace type anything but an entry of the
   * reader's own list. A save's title and text are cleaned again by the host before they are stored.
   */
  | { type: 'promptSend'; id: string }
  | { type: 'promptSave'; id: string | null; title: string; text: string }
  | { type: 'promptDelete'; id: string }
  | { type: 'promptMove'; id: string; dir: 'up' | 'down' }

/**
 * The sections that can be folded. Exactly the keys `dashboard.sections` knows: a fold is a
 * piece of view state, and a key from anywhere else would grow the stored state without ever
 * matching a section on screen.
 */
export const DASHBOARD_SECTION_KEYS = [
  'quota', 'agents', 'summary', 'context', 'kpis', 'tokens', 'chart', 'models', 'heatmap', 'hours',
  'records', 'tools', 'budget', 'history', 'projects', 'sessions', 'dataQuality',
  // 1.10 A: the reader's prompts — offered, never in the default.
  'prompts',
  // `satisfies`, so a key that is not a section of the config is a compile error here; the
  // other direction — a new section that nobody may fold — is asserted in the test.
] as const satisfies readonly DashboardSection[]
export type DashboardSectionKey = (typeof DASHBOARD_SECTION_KEYS)[number]

export const RANGE_PRESETS: RangePreset[] = [
  'today', 'yesterday', '7d', '30d', '90d', 'thisWeek', 'thisMonth', 'lastMonth', 'year', 'all',
]
const METRICS: Metric[] = ['usage', 'output', 'cacheRead', 'requests', 'reasoning', 'cost']
/** Five years of days is already an absurd table; beyond it a custom range is a fuzz attempt. */
const MAX_CUSTOM_DAYS = 1826
const MAX_MODEL_FILTER = 50
const MAX_MODEL_CHARS = 80
/**
 * Longest agent tree node key a message or the stored state may carry, and most opened nodes
 * kept — the newest ones: an open at the cap forgets the one opened longest ago.
 */
export const MAX_AGENT_KEY_CHARS = 200
export const MAX_AGENT_EXPANDED = 200

function isAgentKey(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_AGENT_KEY_CHARS
}

export function isAgentSelectedIn(v: unknown): v is AgentSelectedIn {
  return typeof v === 'string' && (AGENT_SELECTED_IN as readonly string[]).includes(v)
}

/** 1.6 O2: one of the chart's two splits — the one list the parser, the reducer and the restore filter check. */
export function isChartSplit(v: unknown): v is ChartSplit {
  return typeof v === 'string' && (CHART_SPLITS as readonly string[]).includes(v)
}

/**
 * A real calendar day, not just something shaped like one: `2026-13-01` parses fine and
 * silently becomes January 2027, which would move a range without saying so. The round trip
 * through the calendar is the cheapest way to reject it.
 */
function isCalendarDay(v: unknown): v is string {
  return typeof v === 'string' && isDay(v) && addDays(v, 0) === v
}

/**
 * 1.14 §0a.8: a message's project keys — at most MAX_PROJECT_FILTER, each `PROJECT_KEY_RE` or `OTHER_PROJECTS` (project.ts
 * `isProjectKey`), so a name, a path or a key of another length is refused; '' is a key (the unattributed usage's —
 * `(no project)`), which `strings` would refuse. Null for anything else: the message is dropped whole. Left out (a page
 * that sends no project filter) it reads [].
 */
function projectKeys(v: unknown): string[] | null {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > MAX_PROJECT_FILTER) return null
  const out: string[] = []
  for (const item of v) {
    if (!isProjectKey(item)) return null
    if (!out.includes(item)) out.push(item)
  }
  return out
}

/**
 * 1.14 §0a.8 (§3 A4 rule 11): the project filter of a stored view state (extension.ts restoreUi) — the keys the label
 * table still holds, each once, at most MAX_PROJECT_FILTER; every key dropped while attribution is none (the label table
 * is gone then, §3 A7), anything that is no key dropped entry by entry, as the stored model chips are.
 */
export function restoreProjectFilter(
  raw: unknown, attribution: Attribution, labels: Readonly<Record<string, ProjectLabel>>,
): string[] {
  if (attribution === 'none' || !Array.isArray(raw)) return []
  const out: string[] = []
  for (const k of raw) {
    if (!isProjectKey(k) || !Object.prototype.hasOwnProperty.call(labels, k) || out.includes(k)) continue
    out.push(k)
  }
  return out.slice(0, MAX_PROJECT_FILTER)
}

function strings(v: unknown, max: number, maxChars: number): string[] | null {
  if (!Array.isArray(v) || v.length > max) return null
  const out: string[] = []
  for (const item of v) {
    if (typeof item !== 'string' || item.length === 0 || item.length > maxChars) return null
    out.push(item)
  }
  return out
}

/**
 * The webview is the only untrusted input this extension has. Every message is checked
 * against an allow-list of shapes and value ranges; anything that does not match is dropped
 * whole rather than repaired, because a half-understood message is a guess about intent.
 */
export function parseWebviewMessage(raw: unknown): WebviewMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const m = raw as Record<string, unknown>
  switch (m.type) {
    case 'setRange': {
      if (typeof m.preset === 'string') {
        return (RANGE_PRESETS as string[]).includes(m.preset)
          ? { type: 'setRange', preset: m.preset as RangePreset }
          : null
      }
      const from = m.from
      const to = m.to
      if (!isCalendarDay(from) || !isCalendarDay(to)) return null
      const len = dayCount(from, to)
      if (len <= 0 || len > MAX_CUSTOM_DAYS) return null
      return { type: 'setRange', from, to }
    }
    case 'ready':
      return { type: 'ready' }
    case 'rendered': {
      if (typeof m.sections !== 'number' || !Number.isFinite(m.sections) || m.sections < 0) return null
      // 1.10 P5: the drawn sections — known keys only, each once; anything else drops the message whole.
      const drawn = m.drawn
      if (!Array.isArray(drawn) || drawn.length > DASHBOARD_SECTION_KEYS.length) return null
      const keys: DashboardSectionKey[] = []
      for (const k of drawn) {
        if (typeof k !== 'string' || !(DASHBOARD_SECTION_KEYS as readonly string[]).includes(k) || (keys as string[]).includes(k)) return null
        keys.push(k as DashboardSectionKey)
      }
      return { type: 'rendered', sections: Math.floor(m.sections), drawn: keys }
    }
    case 'setSort': {
      if (typeof m.key !== 'string' || !(MODEL_SORT_KEYS as readonly string[]).includes(m.key)) return null
      if (m.dir !== 'asc' && m.dir !== 'desc') return null
      return { type: 'setSort', key: m.key as ModelSortKey, dir: m.dir }
    }
    case 'setFilter': {
      const providers = strings(m.providers, SOURCES.length, 16)
      const models = strings(m.models, MAX_MODEL_FILTER, MAX_MODEL_CHARS)
      const projects = projectKeys(m.projects)
      if (!providers || !models || !projects) return null
      if (providers.some((p) => !(SOURCES as string[]).includes(p))) return null
      const seen = new Set(providers)
      return { type: 'setFilter', providers: [...seen] as Source[], models: [...new Set(models)], projects }
    }
    // 1.7 F1: the provider switch names one of its states — `all` or a known source, exactly as
    // written; a list, a case variant or a provider this build does not know drops the message.
    case 'setProvider':
      return isProviderView(m.provider) ? { type: 'setProvider', provider: m.provider } : null
    case 'setMetric':
      return typeof m.metric === 'string' && (METRICS as string[]).includes(m.metric)
        ? { type: 'setMetric', metric: m.metric as Metric }
        : null
    case 'setCompositionCache':
      return m.mode === 'all' || m.mode === 'noCache'
        ? { type: 'setCompositionCache', mode: m.mode }
        : null
    case 'setHeatmapMetric':
      return m.metric === 'usage' || m.metric === 'cost'
        ? { type: 'setHeatmapMetric', metric: m.metric }
        : null
    case 'setHourZone':
      return m.zone === 'local' || m.zone === 'utc' ? { type: 'setHourZone', zone: m.zone } : null
    case 'drill':
      if (m.day === null) return { type: 'drill', day: null }
      return isCalendarDay(m.day) ? { type: 'drill', day: m.day } : null
    case 'toggleSection':
      return typeof m.key === 'string' && (DASHBOARD_SECTION_KEYS as readonly string[]).includes(m.key)
        ? { type: 'toggleSection', key: m.key as DashboardSectionKey }
        : null
    // The gear in a section header. It names a section, never a setting: which settings that
    // section is worth filtering the editor to is decided here, not in the webview.
    case 'openSectionSettings':
      return typeof m.key === 'string' && (DASHBOARD_SECTION_KEYS as readonly string[]).includes(m.key)
        ? { type: 'openSectionSettings', key: m.key as DashboardSectionKey }
        : null
    // A node key of the agent tree. Opaque to the host: it only ever opens, closes or selects a
    // node the tree builder made, and a key that matches none selects nothing.
    case 'agentToggle':
      return isAgentKey(m.key) ? { type: 'agentToggle', key: m.key } : null
    // 1.6 N2: `from` says which row of the node was clicked — the tree's or the running list's —
    // so the details open under that one. Absent it is the tree; a place outside the list drops
    // the message whole, as every other value out of range does.
    case 'agentSelect': {
      if (m.from !== undefined && !isAgentSelectedIn(m.from)) return null
      const from = m.from === undefined ? {} : { from: m.from as AgentSelectedIn }
      if (m.key === null) return { type: 'agentSelect', key: null, ...from }
      return isAgentKey(m.key) ? { type: 'agentSelect', key: m.key, ...from } : null
    }
    // The "more" row under an open node: shows the next fifty of its children.
    case 'agentMore':
      return isAgentKey(m.key) ? { type: 'agentMore', key: m.key } : null
    // 1.6 L3: the disclosure of the 7-day block. It carries nothing: it opens a closed block and
    // closes an open one.
    case 'agentsWeek':
      return { type: 'agentsWeek' }
    // 1.6 O2: the chart's "subagents" chip — the split it asks for, one of two words.
    case 'setChartSplit':
      return isChartSplit(m.split) ? { type: 'setChartSplit', split: m.split } : null
    case 'refresh':
      return { type: 'refresh' }
    case 'command':
      return typeof m.id === 'string' && (WEBVIEW_COMMANDS as readonly string[]).includes(m.id)
        ? { type: 'command', id: m.id as WebviewCommandId }
        : null
    // 1.9 A3 (§0a.3): the picker names `auto` or a registry id, exactly as the registry spells it — another
    // case (`FR`), a path, a number or a missing id drops the message. It is the page's one message that
    // leads to a settings write, so it carries nothing but the id.
    case 'setLanguage':
      return m.id === 'auto' || isLanguageId(m.id) ? { type: 'setLanguage', id: m.id } : null
    // 1.10 §0a.2: the four prompt messages, each built from its own fields only — never the raw message
    // spread: a `text` on a send is dropped with everything else the shape does not name. A title or a text
    // longer than the page's `maxlength` (in UTF-16 code units, as the page counts) drops the message whole.
    case 'promptSend':
      return isPromptId(m.id) ? { type: 'promptSend', id: m.id } : null
    case 'promptSave': {
      if (m.id !== null && !isPromptId(m.id)) return null
      if (typeof m.title !== 'string' || m.title.length > PROMPT_TITLE_MAX_CHARS) return null
      if (typeof m.text !== 'string' || m.text.length > PROMPT_TEXT_MAX_CHARS) return null
      return { type: 'promptSave', id: m.id, title: m.title, text: m.text }
    }
    case 'promptDelete':
      return isPromptId(m.id) ? { type: 'promptDelete', id: m.id } : null
    case 'promptMove':
      return isPromptId(m.id) && (m.dir === 'up' || m.dir === 'down') ? { type: 'promptMove', id: m.id, dir: m.dir } : null
    default:
      return null
  }
}

export function defaultUiState(cfg: Config): UiState {
  return {
    range: cfg.dashboard.defaultRange as RangePreset,
    sort: { key: 'usage', dir: 'desc' },
    providers: [...SOURCES],
    models: [],
    projects: [],
    metric: 'usage',
    compositionCache: 'all',
    heatmapMetric: 'usage',
    hourZone: 'local',
    drillDay: null,
    collapsed: [],
    agentsExpanded: [],
    agentSelected: null,
    agentSelectedIn: 'tree',
    agentsMore: [],
    agentsWeekOpen: false,
    chartSplit: 'model',
  }
}

/**
 * Folds one message into the UI state. Messages that do not change the view (a refresh, a
 * command) return the very same object, so the caller can tell "nothing to persist" from
 * "state changed" by identity.
 *
 * 1.14 §0a.8 (Review 2 F13): `attribution` is the setting of now — under `none` a filter message's project keys are not
 * stored (the page sends none then; a crafted one leaves no key in `tokenPace.ui`). Left out, it is `none`: a caller that
 * does not say attribution is on keeps no project chip.
 */
export function applyMessage(ui: UiState, m: WebviewMessage, attribution: Attribution = 'none'): UiState {
  switch (m.type) {
    case 'setRange':
      // A drilled day from the old range would keep a table open that the range no longer
      // covers, so the drill closes with the range.
      return 'preset' in m
        ? { ...ui, range: m.preset, drillDay: null }
        : { ...ui, range: { from: m.from, to: m.to }, drillDay: null }
    case 'setSort':
      return { ...ui, sort: { key: m.key, dir: m.dir } }
    case 'setFilter':
      // Switching every provider off would leave a dashboard of dashes that looks broken;
      // the last one stays on. 1.7 F1: the list is stored as a state of the provider switch —
      // one source, or every one in registry order — so no message can store a subset the
      // switch cannot show (an empty list is every provider, as it was).
      return {
        ...ui,
        providers: viewSources(providerViewOf(m.providers)),
        models: m.models,
        // 1.14 §0a.8: the page sends the project chips with every filter message — kept only while attribution is on.
        projects: attribution === 'none' ? [] : m.projects,
      }
    case 'setProvider': {
      // 1.7 F1: the view already shown changes nothing — the same object, nothing to persist.
      // Another one shows its sources and clears the model chips: a chip belongs to its
      // provider's models, and one kept across the change would empty every filtered section
      // (§7a Q3: a change to All included, one rule). 1.14 §3 A4 rule 11: the project chips stay — a project is a
      // folder, and a Claude Code and a Codex session started in it share its key.
      if (!isProviderView(m.provider) || providerViewOf(ui.providers) === m.provider) return ui
      return { ...ui, providers: viewSources(m.provider), models: [] }
    }
    case 'setMetric':
      return { ...ui, metric: m.metric }
    case 'setCompositionCache':
      return { ...ui, compositionCache: m.mode }
    case 'setHeatmapMetric':
      return { ...ui, heatmapMetric: m.metric }
    case 'setHourZone':
      return { ...ui, hourZone: m.zone }
    case 'drill':
      return { ...ui, drillDay: m.day }
    case 'toggleSection': {
      const on = ui.collapsed.includes(m.key)
      return {
        ...ui,
        collapsed: on ? ui.collapsed.filter((k) => k !== m.key) : [...ui.collapsed, m.key],
      }
    }
    case 'agentToggle': {
      // Opens a closed node, closes an open one. The list is kept in the order the nodes were
      // opened and bounded: at the cap an open forgets the node opened longest ago rather than
      // being refused. Nothing prunes the key of a node that has left the tree — a session past
      // the list, an agent past the retention — and the reader cannot close a node whose row is
      // on no page, so after a while a full list is mostly such keys, and a refusal would leave
      // every toggle dead. Closing always works.
      if (!isAgentKey(m.key)) return ui
      if (ui.agentsExpanded.includes(m.key)) {
        // A node closed is shown with its first fifty children when it is opened again.
        return {
          ...ui,
          agentsExpanded: ui.agentsExpanded.filter((k) => k !== m.key),
          agentsMore: ui.agentsMore.filter((e) => e.key !== m.key),
        }
      }
      const keep = ui.agentsExpanded.slice(Math.max(0, ui.agentsExpanded.length - MAX_AGENT_EXPANDED + 1))
      return { ...ui, agentsExpanded: [...keep, m.key] }
    }
    case 'agentSelect': {
      // A selection opens the details and nothing else: which nodes are open stays what the
      // reader made it, whether the selected one is on screen or not. 1.6 N2: the details open
      // under the row the reader clicked — `from`, the tree's when the message does not say — so
      // the same node selected from its other row moves them there; closing them forgets the place.
      if (m.key !== null && !isAgentKey(m.key)) return ui
      const from: AgentSelectedIn = m.key === null ? 'tree' : m.from !== undefined && isAgentSelectedIn(m.from) ? m.from : 'tree'
      return ui.agentSelected === m.key && ui.agentSelectedIn === from ? ui : { ...ui, agentSelected: m.key, agentSelectedIn: from }
    }
    case 'agentMore': {
      // One step more of an open node's children. A "more" row only stands under an open node,
      // so a key that is not open changes nothing — it would only grow the list with an entry
      // nothing shows. At MAX_MORE_PAGES the node shows as many as it ever will, and a new
      // entry at the cap forgets the one raised longest ago, as an open at its cap does; the
      // entry raised is moved to the end, the newest.
      if (!isAgentKey(m.key) || !ui.agentsExpanded.includes(m.key)) return ui
      const had = ui.agentsMore.find((e) => e.key === m.key)
      const pages = had ? had.pages : 0
      if (pages >= MAX_MORE_PAGES) return ui
      const rest = ui.agentsMore.filter((e) => e.key !== m.key)
      const keep = rest.slice(Math.max(0, rest.length - MAX_AGENT_MORE + 1))
      return { ...ui, agentsMore: [...keep, { key: m.key, pages: pages + 1 }] }
    }
    case 'agentsWeek':
      // 1.6 L3: opens the 7-day block or closes it. A selection made from one of its rows stays
      // what it is: closed, the details open under the node's other row where the page has one,
      // and under the block's row again once it is opened.
      return { ...ui, agentsWeekOpen: ui.agentsWeekOpen !== true }
    case 'setChartSplit':
      // 1.6 O2: the split the chip asked for; the one already drawn changes nothing.
      return ui.chartSplit === m.split ? ui : { ...ui, chartSplit: m.split }
    default:
      return ui
  }
}

// ---------------------------------------------------------------------------
// View-model shapes
// ---------------------------------------------------------------------------

/** One source that could have answered, and what it had to say — the data-quality list. */
export interface Candidate {
  id: string
  ok: boolean
  ageSec: number | null
  problem?: string
}

export interface WindowVm {
  id: string
  label: string
  percent: number
  percentText: string
  display: WindowDisplay
  level: PaceLevel
  verdict: PaceVerdict
  elapsed: number | null
  reset: string
  resetAbsolute: string
  /**
   * The reset in words: 'reset due', 'resets <countdown>', or '' when the provider stated no
   * reset. The only place in the whole extension that writes the verb — a view that prefixed
   * its own would sooner or later print "resets reset due".
   */
  resetLine: string
  /**
   * `display` as a sentence fragment, already de-duplicated against the verdict and against
   * `resetLine`, or '' when neither adds anything. Views print this instead of the enum.
   */
  stateText: string
  /**
   * The forecast for the bar's marks and, when it has one, its sentence. A forecast still
   * `measuring` arrives with an empty `text`: the views print nothing for it, and neither do
   * they print the verdict of a window that is still measuring — see `printableForecast`.
   */
  forecast: Forecast | null
  spark: SparkVm
  /**
   * Stretches without a quota reading in the last 24 h. The exporter's footnote counts them
   * so a pasted summary says how much of the sparkline beside it is a hole rather than a
   * measurement; nothing on the page prints the number on its own.
   */
  gaps: number
  aria: { now: number; max: number; text: string }
  /**
   * Why the bar wears its colour, from the very verdict that coloured it: the used and the
   * elapsed share with the gap between them, the rule that turns the bar yellow, the
   * measuring phase while it applies, an exhaustion, a missing clock, a stale reading. The
   * dashboard shows it on hover and focus, the markdown prints it under the table, the Quick
   * Pick carries its first two lines — every view the same words, none of them its own.
   */
  explain: WindowExplain
  /**
   * N7 (1.6): how much of what this machine counted over the window's own bounds came from Claude
   * Code's subagents — "Subagents 4.7M of 5.5M counted here (86 %)". A share of **tokens**, never of
   * the quota: the provider's percentage covers every client of the account, the local count only
   * the transcripts on this machine, so the two are never multiplied into each other and nothing
   * here moves `percent`. `≈` in front of both figures once the window reaches below the hour
   * buckets' roll-up. Null for Codex, for a window without a reset or a length, and for a window
   * nothing was counted in — see `agentShareOf`.
   */
  agentShare: string | null
  /**
   * N7: the three figures of `agentShare` — the subagents' tokens, all Claude tokens, the share —
   * for the view that words the line its own way (the markdown report: "5 h: subagents …").
   */
  agentShareParts: AgentShareParts | null
}

/** N7 (1.6): the figures of one window's subagent share, as the line prints them (`≈` included). */
export interface AgentShareParts {
  sub: string
  total: string
  share: string
}

export interface QuotaCard {
  source: Source
  title: string
  /** The provider's plan name, or the configured fallback; null when neither is known. */
  planType: string | null
  /** Who named the plan. `configured` is what makes the "(as configured)" suffix honest. */
  planSource: PlanSource | null
  /** `planType` as the views print it, suffix included; null when there is no name. */
  planText: string | null
  problem: string | null
  problemKind: ProblemKind | null
  problemAction: { label: string; command: string } | null
  /**
   * 1.7 W1: our own last fetch failed after the reading this card shows — the sentence of
   * `lastFailureText` ("Last attempt at 14:20 failed: HTTP 429 — backing off before the next attempt ·
   * next attempt in 1h12m"), or null. Only on a card with a reading: a card without one says the
   * failure as its `problem`. 1.7 P4b: only a transient failure (`FAILURE_TRANSIENT`: a backoff, no
   * connection, an unclassified error); a permanent cause beside a reading is not said, as in 1.6.
   */
  lastFailure: string | null
  ageText: string | null
  stale: boolean
  /** Where the reading came from, in words ("cache file", "polled") — never the raw id. */
  origin: string | null
  /**
   * 1.15 §3 A5 (R-QUOTA-114-auto-mirror): while `tokenPace.quotaSource` is `auto` or `cache` and the reading is stale, the one
   * sentence that says Token Pace fetched nothing itself and whose figure this is (`quotaSourceNote`); null otherwise.
   */
  sourceNote: string | null
  /** 1.15 §3 A5: under `auto` beside `sourceNote` — the card's fetch button (the question follows it); null under `cache`. */
  sourceAction: { label: string; command: string } | null
  freshness: {
    lastCheck: string | null
    lastData: string | null
    lastEvent: string | null
    nextRefresh: string | null
    snapshotAge: string | null
  }
  windows: WindowVm[]
  extra: { text: string; utilization: number | null; enabled: boolean; billed: boolean } | null
  /**
   * The provider's own usage page, or null when `tokenPace.usagePageLinks` is off. Printed by
   * the markdown view as a line of its own; the tooltip links the same `USAGE_PAGE` entry from
   * the provider name, and the dashboard card no longer prints it.
   */
  usagePageUrl: string | null
  /**
   * Locally counted tokens of the last five hours, and only while this provider reports no
   * window at all. It is not a window: it has no limit, no share and no forecast, and the one
   * sentence it carries says so — see `stats.localBlock`. As soon as a real window arrives
   * this is null again, because two five-hour figures side by side would invite the reader to
   * treat ours as the provider's.
   */
  localBlock: LocalBlockRow | null
  /**
   * The 1.3 prompt-cache line: the reading of the Claude Code session the status line last wrote
   * about, any TTL, with its hit ratio — the bridge's words, measured, never estimated. Null for the
   * Codex card, for the Claude card whenever the bridge delivered no reading, and (1.8 §3.0 b)
   * whenever that session is one of `cacheWatch.lines`: never two lines about one session. The
   * transcript's estimate of a session's cache is not this line — it is `cacheWatch`, marked `~`.
   */
  promptCache: PromptCacheCard | null
  /**
   * 1.8 A5: the Claude card's prompt-cache block — the sessions whose 1 h cache cools or went cold,
   * from the bridge (measured) or from the transcript (estimated, `~`); null on the Codex card and
   * while no session's 1 h cache is watched at all.
   */
  cacheWatch: CacheWatchCard | null
  /** 1.8 A6: the Codex card's one line ("… ~until 14:52, perhaps longer."); null on the Claude card and otherwise. */
  codexCache: string | null
  /**
   * 2.0 §3 B6: the provider has no quota at all (`ProviderAdapter.quota` false — Gemini CLI) — the one sentence that says
   * so (`noQuotaNote`); null on the card of a provider with a quota. A card with it is built from the capability, never
   * from a `QuotaState`: no window, no problem, no repair action, no freshness and no sparkline — only its title, a
   * configured plan name, this sentence, the local estimate and `retention`.
   */
  noQuota: string | null
  /** 2.0 §3 B4 rule 5: the provider's own deletion of its transcripts (`retentionNote`), said on its card; null where none. */
  retention: string | null
  /**
   * 2.1 §3 B2: the provider's quota can come from the Claude Code status line (`hasStatusLineSource` — its quota sources list
   * `statusline`; Claude Code's card alone today). The page's invitation offers the status line only while a waiting card
   * says so: the page cannot ask the registry, and asks no provider's id.
   */
  statusLine: boolean
}

/** 1.8 A5: one watched session as the views print it — its state line and its cost line. */
export interface CacheLineVm {
  /**
   * The session id's first eight characters — the part its name prints ("Session Tue 14:20 · 9d0eb37a")
   * and no more (§0a.1: of a status-line session id only that part reaches a view). For the harness
   * and the one-line-per-session invariant.
   */
  shortId: string
  phase: CachePhase
  source: CacheSource
  /** The state line of §3 A3 ("Session Tue 14:20 · 9d0eb37a · prompt cache cools in 4 m 10 s (1 h TTL)"). */
  text: string
  /** The cost line of §3 A4, or null when the size a cold start re-writes is unknown. */
  cost: string | null
}

/** 1.8 A5: the Claude card's prompt-cache block. */
export interface CacheWatchCard {
  /** Cooling and cold entries, most urgent first, at most CACHE_WATCH_MAX — what the card, the Quick Pick and a tooltip print. */
  lines: CacheLineVm[]
  /** Cooling and cold entries beyond the cap. */
  more: number
  /** `more` in words ("2 more sessions with a cooling or cold prompt cache"), or null when it is 0. */
  moreText: string | null
  /** Every watched entry (warm too), at most CACHE_TEXT_MAX — for the markdown document. */
  all: CacheLineVm[]
  /**
   * Cooling and cold entries beyond the ones `all` holds — what the markdown document says after its
   * list, in the words of `moreText`; null when `all` holds every one.
   */
  allMoreText: string | null
  /**
   * 1.8 B2 (P10, §3 B2 "Card notes", "Accounting"): the keep-warm part of the block — the notes under the
   * entries they concern (a countdown under way, a session no terminal of this window runs, a line that
   * got no answer) and today's accounting line under the block; null while there is neither (the setting
   * off and no line answered today). B1's copy hint is struck (§7a Q1).
   */
  keepWarm: KeepWarmCardVm | null
}

/** 1.8 B2: one keep-warm note — under the entry of `lines` at index `line`. */
export interface KeepWarmNoteVm {
  /** The index in `CacheWatchCard.lines` of the entry the note is under. */
  line: number
  /** That entry's `shortId` — for the harness; never more of the id. */
  shortId: string
  kind: 'armed' | 'noTerminal' | 'unanswered'
  /** "Keep-warm line for this session in 42 s — cancel it in the status bar." */
  text: string
}

/** 1.8 B2: the keep-warm part of the Claude card's prompt-cache block. */
export interface KeepWarmCardVm {
  /** At most one note per listed entry, in the order of `lines`. */
  notes: KeepWarmNoteVm[]
  /** "Keep-warm requests today: 2 · 1.9K tokens", or null when today has none. */
  today: string | null
}

/**
 * 1.8 B2: what the host's keep-warm part knows (keepWarmHost.ts `view`) — ids and counts, never a text of
 * a session, a path or a command line.
 */
export interface KeepWarmVmInput {
  /** The one countdown of this window: its session, and when it ends. */
  armed: { sessionId: string; endsAt: number } | null
  /** Sessions with a cooling bridge entry no terminal of this window runs (G7) — the setting on. */
  noTerminal: readonly string[]
  /** Sessions whose last line of this idle phase got no answer (G11). */
  unanswered: readonly string[]
  /** Today's answered lines and their tokens (`keepwarm.json`), or null when today has none. */
  today: { requests: number; tokens: number } | null
}

export interface PromptCacheCard {
  warm: boolean | null
  ttl: '5m' | '1h' | null
  /** Unix ms, as the payload stated it. */
  expiresAt: number | null
  /** A share of one, as reported. */
  hitRatio: number | null
  /** Epoch seconds of the status-line payload the line was read from. */
  readAt: number | null
  /** That time as the views print it, or null when the payload named none. */
  ageText: string | null
  /** False only when the reading is older than `staleAfterMinutes`; an unknown age claims nothing. */
  fresh: boolean
  /** The stated expiry has passed: the line reports the last reading, not a live state. */
  expired: boolean
  /**
   * 1.8 §3.0 (b): its session is one of `cacheWatch.all` — a warm 1 h cache the markdown document
   * lists with the other watched sessions; the markdown prints that entry, the other views this line.
   */
  watched: boolean
  /**
   * The one line every view prints: "prompt cache warm · expires in 3 m 40 s (1 h TTL) · hit
   * ratio 87 %", "prompt cache cold", or "prompt cache · expired at 14:20 (last reading)" —
   * with a dash for every part the payload did not carry. The countdown is as of `now`, so
   * it moves with every rebuild of the model and with nothing else.
   */
  text: string
  /** The one sentence that keeps this from being read as an account figure. */
  note: string
}

/**
 * The context window of the Claude Code session the status line last wrote about.
 *
 * Built from the bridge's reading and from nothing else: there is no way to derive a context
 * window from token buckets — they count what was sent, not what is still in the conversation —
 * so an absent bridge is an absent card, never an estimate. It is also not an account figure,
 * which is what `note` says wherever the card is drawn.
 */
export interface ContextCard {
  used: number
  /** The model's window size when the payload named one; null means no denominator. */
  size: number | null
  /** `–` whenever there is no size: a percentage of nothing cannot be checked. */
  percentText: string
  /** The whole figure as the views print it: "128,000 / 200,000 · 64 %". */
  text: string
  ageText: string | null
  /** False only when the reading is older than `staleAfterMinutes`; an unknown age claims nothing. */
  fresh: boolean
  /** The one sentence that keeps this from being read as an account limit. */
  note: string
}

export interface DataQuality {
  roots: string[]
  files: number
  oldestDay: string | null
  newestDay: string | null
  buckets: { hour: number; day: number; month: number }
  snapshotBytes: number
  lowerBoundShare: string
  unpricedModels: string[]
  familyPriced: string[]
  quota: { source: Source; candidates: Candidate[]; drift: string[] }[]
  consent: string
  leader: 'leader' | 'follower' | 'single'
  retention: { hourDays: number; days: number; historyDays: number }
  history: { samples: number; bytes: number; oldest: string | null }
  calibration: { source: Source; windowId: string; text: string }[]
  bridge: string | null
  attribution: Attribution
  version: string
  /**
   * N7 (1.6): the subagent tokens of the last seven days counted two ways, side by side — the agent
   * records' usage (each agent whole, the records the tree and its 7-day block are built from)
   * and the subagent tokens of the hour buckets (the hour of each reply, `≈` when those seven days
   * reach below the hour buckets' roll-up) — with the note that says why the two need not agree.
   * Claude Code only. Null when neither holds a token, and (1.7 F1) while the provider switch
   * shows another provider.
   */
  agents: { records: string; buckets: string; note: string } | null
  /**
   * 1.14 §3 A3 rule 1: "{0} projects folded into other projects (at most {1} are kept)" once a project has folded — the
   * Projects table's last line, here too; null while none has (and while attribution is none).
   */
  projectsFolded: string | null
  /**
   * 2.0 §3 B4 rule 5, B10: the provider sentences of the data — the retention sentence of each provider the view shows that
   * states one (`retentionNote`), then what the Gemini CLI reader set aside (`geminiQualityNotes`: counts only, each line
   * only while its count is above 0), in that order; empty when none applies.
   */
  notes: string[]
}

/**
 * 1.14 §3 A4 rule 8 (§7a Q23): the sections a project filter does not reach, each for its reason — `quota`: the provider's
 * window covers every client of the account; `agents`: the tree's own seven-day tables, keyed by transcript (§3.0 c);
 * `context`: the latest request's context window, a reading; `tools`: the tool table is day × model × name with no project,
 * and a project split would multiply its cap; `budget`: a budget is about the account's spend, as neither the provider
 * switch nor a model chip moves it; `history`: the server's readings; `dataQuality`: the machine's roots, files and buckets;
 * `prompts`: the reader's own list. Every other section is built from the buckets (or the session records) and follows the
 * filter — the invariant (§3 A2 rule 6) holds it.
 */
export const PROJECT_FILTER_IGNORED: readonly DashboardSectionKey[] = [
  'quota', 'agents', 'context', 'tools', 'budget', 'history', 'dataQuality', 'prompts',
]

export interface VmInput {
  quotas: QuotaState[]
  agg: Aggregator
  history: QuotaHistory
  cfg: Config
  now: number
  range: DayRange
  ui: UiState
  leader: boolean
  candidates: Record<Source, Candidate[]>
  drift: Record<Source, string[]>
  dataFiles: { roots: string[]; files: number }
  snapshotBytes: number
  consent: 'granted' | 'denied' | 'unasked'
  bridge: { installed: boolean; shadowed: boolean; mirrorAge: number | null } | null
  fingerprints: Record<Source, string>
  preview?: boolean
  /** Forecast tuning; the status bar and the dashboard must not disagree about a projection. */
  forecastCfg: ForecastConfig
  /** A cold scan is still running — the first-run card says "reading history" instead of "empty". */
  scanning?: boolean
  /**
   * 1.11 B4 (§0a.4): no cold scan and no replay of the agent tables is under way — extension.ts's
   * `!(scanning || replayRun !== null)`, the fact the keep-warm frame and a prompt's send decision read
   * (1.10 B7). While it is false the Records section says "Reading history…" and shows no record: the
   * day sums and the session index are still being filled. Absent means true.
   */
  settled?: boolean
  /**
   * The status line's context reading, straight from `quotaManager.contextReading()`. Absent
   * or null renders no card at all — this figure has no second source.
   */
  context?: ContextReading | null
  /**
   * The status line's latest prompt-cache reading, straight from `quotaManager.promptCacheReading()`:
   * the 1.3 line, the bridge's words. Absent or null renders no such line. Since 1.8 it is not the
   * only description of a session's cache: `QuotaCard.cacheWatch` takes the bridge's reading of every
   * session from `promptCaches` below and, where none describes a session, estimates its cache from the
   * aggregator's main records — marked `~`.
   */
  promptCache?: PromptCacheReading | null
  /**
   * 1.8 A1: `quotaMgr.promptCacheReadings(now)` — the newest bridge reading of every session the
   * mirror named, by session id. Absent → no bridge entry is watched (the transcript's still are).
   */
  promptCaches?: readonly PromptCacheReading[]
  /**
   * 1.8 B2 (P10): the keep-warm host's state — `KeepWarmHost.view(now)`. Absent → no note and no
   * accounting line (the block is as 1.8 P6 builds it).
   */
  keepWarm?: KeepWarmVmInput | null
  /**
   * 1.6 O4: the agent hook's mirror as the host last read it (src/agentHook.ts) — the latest hook
   * call per (session, agent). Absent or empty while the hook is not installed: no node of the
   * Agents section carries a marker then. Read from the file, never from the snapshot.
   */
  hook?: ReadonlyMap<string, HookEntry>
  /**
   * 1.9 A: the resolved language and the ids the picker may offer (`availableLanguages`, read once at
   * activation). Absent → English, `auto`, only English offered. `vscode` is VS Code's display language as
   * reported (`vscode.env.language`) — what the picker's *Automatic* line names while the setting is an
   * explicit language, whose `resolved.auto` is null; absent → the resolved `auto`'s, else English.
   */
  language?: { resolved: ResolvedLanguage; available: readonly LanguageId[]; vscode?: string }
  /**
   * 1.10 A (P3, P4): what the Prompts section is built from — `PromptsHost.vmInput(now, facts)`. Given only
   * while the section is listed in `tokenPace.dashboard.sections` (extension.ts): absent, nothing of
   * prompts.json is read, no terminal is looked at for it, and `ViewModel.prompts` is null.
   */
  prompts?: PromptsVmInput
}

/**
 * 1.10 A (P3, P4): the store as read at this build, where a prompt would go now, and the last operation's
 * refusal or the last send's outcome while it is shown — at most one of the two.
 */
export interface PromptsVmInput {
  read: PromptsRead
  /** Why the last operation was not saved, while PROMPT_FLASH_MS has not passed; `error` the write's error code. */
  flash: { failure: PromptOpFailure; error: string | null } | null
  /** 1.10 P4 (§3 A3 rule 9): the last send's outcome, while PROMPT_FLASH_MS has not passed. */
  sent: PromptSentFlash | null
  /** 1.10 P4 (§3 A3 rule 6): the target line's facts. */
  target: PromptTargetInput
}

/**
 * 1.10 P4 (§3 A3 rule 9): a send's outcome — typed into the terminal at `index` of `count` of the window,
 * or not sent: a hard block, or `failed` (the terminal did not take the text).
 */
export type PromptSentFlash =
  | { ok: true; kind: AgentKind; index: number; count: number }
  | { ok: false; block: PromptSendBlock | 'failed' }

/**
 * 1.10 P4 (§3 A3 rule 6): where a prompt would go now — nowhere in Restricted Mode, no terminal of the
 * window runs Claude Code or Codex, the active terminal (its place, its program and the decision's verdict
 * for it), or the terminal the reader picks among `candidates`.
 */
export type PromptTargetInput =
  | { state: 'restricted' }
  | { state: 'none' }
  | { state: 'pick'; candidates: number }
  | { state: 'active'; kind: AgentKind; index: number; count: number; verdict: PromptVerdict }

/** 1.10 A2: one entry of the Prompts section. */
export interface PromptItemVm {
  id: string
  title: string
  text: string
  shipped: boolean
  /** A shipped entry whose words are the reader's own. */
  edited: boolean
  /** The text starts with `/` — a slash command, set in the editor font. */
  command: boolean
}

/**
 * 1.10 A (P3, P4): the Prompts section — the intro, the target line, the list, the last outcome's flash, the
 * read-only box and the limits the page's fields keep.
 */
export interface PromptsVm {
  items: PromptItemVm[]
  /** §3 A2 rule 1: how it works, and that text typed in the terminal and not sent yet goes with a prompt. */
  intro: string
  /** §3 A3 rule 6: where a prompt goes and whether it goes, asks first or does not — `level` never alone, the words say it. */
  target: { text: string; level: 'ready' | 'asks' | 'no' }
  /** §3 A3 rule 9: the last send's or operation's outcome — "Sent to …", "Not sent: …", "Not saved: …" —, or null. */
  flash: { text: string; ok: boolean } | null
  /** A new entry may be added: the list can be changed and has fewer than PROMPTS_MAX entries. */
  canAdd: boolean
  /** Shipped entries missing from the list — the restore button shows when > 0. */
  restorable: number
  /** The unreadable or newer file's box, or null. */
  readOnly: string | null
  limits: { title: number; text: number; max: number }
}

/** 1.9 A3.3: one entry of the language picker's list. */
export interface LanguageOptionVm {
  /** What the option posts: 'auto' or a registry id. */
  id: LanguageSetting
  /** The language's own name; for 'auto' the whole line ("Automatic — as VS Code (Deutsch)"). */
  native: string
  /** Its name in the reader's language where that differs from `native` ("German"), else null. */
  name: string | null
  /** The `lang` of `native` (the entry's `locale`); null for 'auto', which is in the reader's language. */
  lang: string | null
  /**
   * 1.13 A2 rule 5 (§0a.1): the direction `native` is written in (`languageDir`) — العربية right to left inside an English
   * list, Deutsch left to right inside an Arabic one; null for 'auto', which is in the reader's language and direction.
   */
  dir: TextDirection | null
  flag: FlagId | 'auto'
  checked: boolean
}

/** 1.9 A3: the language picker at the top of the dashboard — its state and every text it shows. */
export interface LanguageVm {
  setting: LanguageSetting
  /** The language the texts are in now. */
  shown: LanguageId
  /** The button's flag — the shown language's. */
  flag: FlagId
  /** The button's accessible name: "Language: Deutsch" / "Language: Deutsch (automatic)". */
  buttonLabel: string
  /** The list's accessible name: "Language". */
  menuLabel: string
  /** The button's tooltip and the first line under the open list (§3 A4): what follows the picker and what does not. */
  note: string
  /** The line under the open list (§3 A4 — who translated the twelve languages); always shown, in the reader's language. */
  quality: string
  /** 'auto' first, then every available language in registry order; exactly one checked. */
  options: LanguageOptionVm[]
}

export interface ViewModel {
  generatedAt: string
  now: number
  sections: string[]
  showCost: boolean
  /**
   * `asOf` the table's check day (PRICES_AS_OF); 1.8: `later` the rows read after it, each with its own
   * check day — `claude-opus-5-5 (2026-09-24)` —, or null when no row was. 1.11 C2: `sources` the pages the
   * shown providers' prices were read from, as host names (PRICE_SOURCE_PAGES) joined by ", " — never a URL,
   * never translated; '' when the view shows no provider with a page.
   */
  pricing: { asOf: string; later: string | null; custom: boolean; showList: boolean; sources: string }
  range: DayRange & { previous: DayRange | null; presets: RangePreset[] }
  ui: UiState
  /**
   * 1.7 F1: what the provider switch shows — the view `ui.providers` stands for. Every section
   * below the switch follows it (the per-section rules are `buildViewModel`'s); `all` is the page
   * as 1.6 built it.
   */
  provider: ProviderView
  /**
   * 1.7 F1: why the Claude Code–only sections — Agents and Context window — are not shown while
   * the view excludes Claude: "Claude Code only — not shown while Codex is selected."; null while
   * it includes Claude. The renderers leave those sections out (§7a Q7) and this is the reason, in
   * words. `agents` and `context` are still built whole: the host's agent poll and the status
   * bar's agents entry read `agents` (extension.ts), and neither follows the switch.
   */
  claudeOnly: string | null
  /** The cards of the providers the view shows, in the order the quota states came. */
  quotas: QuotaCard[]
  /** The Agents section: the agents running now, and the session → workflow → agent tree with derived states. */
  agents: AgentTreeVm
  /** One Claude Code session's context window, or null when the status line said nothing. */
  context: ContextCard | null
  digest: string[]
  kpis: Kpi[]
  composition: CompositionEntry[]
  totals: { source: Source; title: string; rows: TotalRow[] }[]
  cacheEconomy: CacheEconomyRow[]
  calendar: CalendarRows
  planFactor: PlanFactorRow[]
  chart: ChartData
  /**
   * The Models table — its rows split by main session and subagent and by tier, sorted and capped by the reader — and, since
   * 2.1.3 (R6-2), `byModel`: each model's figures over all its rows, uncapped, which the Summary's model sentence names.
   */
  models: { rows: ModelRow[]; total: number; hidden: number; sort: ModelSort; byModel: ModelTotal[] }
  /**
   * 2.1.1 audit A5-1: the filter bar's model chips — the Models table's model names in its order, each once (a main and a
   * sub-agent row share one), at most twelve. The bar is built from these alone (SECTION_FIELDS.controls), so a row's
   * figures moving with a running session no longer rewrite it.
   */
  modelChips: string[]
  heatmap: HeatmapData
  hours: HoursData
  /** Peak day, longest streak and the top tables of the selected range. */
  records: RecordsData
  /** The tools called in the selected range, busiest first. */
  tools: ToolsData
  /**
   * The user's own budgets, in the order they were configured.
   *
   * Deliberately not measured through the panel's provider switch and model chips: a budget is
   * a standing limit, and a number that shrank because a chip was clicked would be a different
   * question wearing the same label. 1.7 F1: the switch only picks the rows — scope `total` and
   * the shown provider's own; the other provider's budget is not shown under one provider — and
   * every figure on a row is the one All shows.
   */
  budgets: BudgetRow[]
  /**
   * 1.7 F1: every budget row, whatever the switch shows — `budgets` under All, the same rows. What
   * the status bar's budget item and the budget alerts read (extension.ts): the switch is the
   * dashboard's view state and governs neither (§3 F1 item 9). No view prints it.
   */
  allBudgets: BudgetRow[]
  retro: { source: Source; windowId: string; label: string; retro: Retro; text: string }[]
  /**
   * 1.14 §3 A4 rule 2: the Projects table of the range (`projectRows`) — `note` the sessions' lower-bound words while a
   * row's count is one (the ⚠'s title and the table's footnote, §3 A9), `folded` the line that says the list is short
   * (§3 A3 rule 1): how many projects folded into other projects and the cap, in words — null while none did.
   */
  projects: {
    rows: ProjectRow[]
    enabled: boolean
    note: string | null
    folded: { count: number; cap: number; text: string } | null
  }
  /**
   * 1.14 §3 A4 rule 5: the Projects row of the filter bar — the projects with usage in the range under the provider switch
   * and the model chips, by usage, then every pressed key without usage (its chip stays, as a model chip does); each
   * chip's `key` is what the page sends back (`setFilter.projects`), `label` its words. Null while attribution is none.
   */
  projectFilter: { chips: Array<{ key: string; label: string; pressed: boolean }> } | null
  /**
   * 1.14 §3 A4 rule 8 (§7a Q23): while a project chip is pressed, the sections the project filter does not reach —
   * exactly PROJECT_FILTER_IGNORED; each draws a note under its head. Empty while no chip is.
   */
  projectFilterIgnoredBy: DashboardSectionKey[]
  /**
   * 1.14 §3 A4 rule 10: "project filter: p:8f31c0a4e2b1, B_ro-App" while a chip is pressed — the line the Quick Pick,
   * the markdown document and the markdown summary state the filter by; null while none is.
   */
  projectFilterText: string | null
  sessions: { rows: SessionRow[]; enabled: boolean; cacheStates: { session: string; text: string }[] }
  dataQuality: DataQuality
  unpricedModels: string[]
  familyPriced: string[]
  lowerBound: boolean
  drill: DrillData | null
  /** Nothing ingested and no quota — the empty state carries its own explanation. */
  firstRun: { scanning: boolean; text: string } | null
  footnotes: string[]
  preview: boolean
  /** 1.9 A3: the language picker beside the provider switch. */
  language: LanguageVm
  /** 1.10 A: the Prompts section — null while the section is not listed (nothing of prompts.json is read then). */
  prompts: PromptsVm | null
}

// ---------------------------------------------------------------------------
// Sparklines
// ---------------------------------------------------------------------------

export const SPARK_SLOT_MS = 15 * 60_000
export const SPARK_DAYS = 7
/** 672 quarter hours: the sparkline's whole x axis, one slot per column. */
export const SPARK_SLOTS = SPARK_DAYS * 24 * 4

/**
 * One reading on the sparkline: `i` is the slot index 0..SPARK_SLOTS-1, `p` the percent (0..100+).
 *
 * `t` is the reading's own time and `r` the reset it announced (null when the provider
 * stated none): the renderer places the reading by `t` on the time axis and, when the window
 * turned over before it, drops the line at `r` of the reading before — the moment the old
 * window ended — when that lies between the two readings. `label` is what a hover over the
 * reading says, worded here so the webview computes no time of its own.
 *
 * `reset` marks a reading the window turned over before AND whose value fell: since the
 * previous drawn reading the provider's reset time moved, the value fell by five points
 * without one, or the announced reset passed and the value fell after it — `turnedOver`, the
 * rule the reset history splits cycles by (the very first point never carries it). The
 * renderer draws the stroke INTO such a point as a vertical drop without a pace colour: that
 * stroke is the window turning over, not a pace anybody kept. A turn-over the value ROSE
 * across — a new window already in use when it was first read — is an ordinary stroke: there
 * is no fall to draw, and a neutral stroke upward would read as a reset that added usage.
 */
export interface SparkPoint {
  i: number
  p: number
  level: PaceLevel | null
  /** Unix ms of the reading. */
  t: number
  /** The reset the reading announced, unix ms; null when the provider stated none. */
  r: number | null
  /** "Sat 6 Sep · 14:20 · 37 %", plus " · reset" when `reset` is set. */
  label: string
  reset?: true
}

/**
 * Seven days of one window on a time-proportional grid: x = slot index, so a missing slot is
 * a hole exactly as wide as the time nobody measured. The grid is aligned to the quarter hours
 * of the epoch — the same grid the history is thinned to — so a stored sample maps to exactly
 * one slot and the drawing shifts by whole slots, never by a fraction.
 */
export interface SparkVm {
  /** = SPARK_SLOTS */
  slots: number
  /** Unix ms: start of slot 0. */
  from: number
  /** Unix ms: end of the last slot; the slot containing `now` is the last slot (index slots-1). */
  to: number
  /**
   * Ascending unique `i`; one point per slot that has a reading — the LAST reading inside the
   * slot. Consecutive points are joined by one straight stroke whatever lies between them: a
   * stretch without readings is exactly as wide as the time it covers, and the line runs
   * across it. `WindowVm.gaps` counts those stretches for the last day.
   */
  points: SparkPoint[]
  /**
   * The line in words, for the screen reader that cannot see it: "quota sparkline, 7 days,
   * 41 readings, peak 62 %". Counted and worded here, not in the webview.
   */
  aria: string
}

/** Longer than this without a reading is a hole in the coverage, not a flat line. */
/** 2.1.3 R4-4: the home directory in a card's reason, as `~` — the rule of the diagnostics report (`scrubHome`). */
function homeScrubbed(text: string): string {
  return scrubHome(text, os.homedir())
}

function nullableScrubbed(text: string | null): string | null {
  return text === null ? null : homeScrubbed(text)
}

const GAP_MIN_MS = 90 * 60_000
/** The forecast list counts gaps over the last day — the text beside it says so. */
const GAP_COUNT_MS = 24 * 60 * 60_000
const SPARK_SPAN_MS = SPARK_DAYS * 24 * 60 * 60_000

/**
 * The pace level the bar would have shown at the time of the sample: elapsed share from the
 * sample's own `resetsAt` and the window length, judged by the same rule as the bar. Null
 * without a clock — except an exhausted reading, which the bar colours 'error' with or without
 * one, and an untouched one: nothing used is on pace by any clock, and a stroke along the
 * floor in the neutral colour would read as a reset that never happened.
 */
function sparkLevel(s: QuotaSample, windowMinutes: number | null, paceCfg: PaceConfig): PaceLevel | null {
  const elapsed = windowElapsed(s.r, windowMinutes, s.t)
  const verdict = paceVerdict(s.p, elapsed, paceCfg)
  const level = severityOf(verdict)
  if (level === 'error') return level
  if (s.p <= 0) return 'ok'
  return elapsed === null ? null : level
}

/**
 * What a hover over a reading says: "Sat 6 Sep · 14:20 · 37 %". The day and the clock come
 * from `time.ts` — the one place that knows the configured zone, the hour cycle and the
 * reader's language — and the percentage is rounded to the whole percent every other view
 * prints. The "· reset" is part of the message rather than glued behind it, so a translator
 * sees the whole label.
 */
function sparkLabel(s: QuotaSample, tcfg: TimeConfig, reset: boolean): string {
  const day = formatDay(s.t, tcfg)
  const time = formatTime(s.t, tcfg)
  const pct = Math.round(s.p)
  // Day, clock and percentage carry no word of their own — the three formatters already
  // speak the reader's language. Only the reset marker is a word, and it is translated as
  // part of the whole label rather than glued on behind it.
  return reset
    ? t('{0} · {1} · {2} % · reset', day, time, pct)
    : `${day} · ${time} · ${pct} %`
}

/** The line in words: how many readings it has and how high it got. */
function sparkAria(points: SparkPoint[]): string {
  const n = points.length
  if (n === 0) return t('quota sparkline, {0} days, no readings', SPARK_DAYS)
  const peak = Math.round(Math.max(...points.map((p) => p.p)))
  return n === 1
    ? t('quota sparkline, {0} days, {1} reading, peak {2} %', SPARK_DAYS, n, peak)
    : t('quota sparkline, {0} days, {1} readings, peak {2} %', SPARK_DAYS, n, peak)
}

/**
 * The last seven days of one window on the sparkline grid.
 *
 * Only samples inside the grid are drawn; older ones are dropped rather than stretched. Two
 * readings in one slot leave the later one — the newest value is the one the user saw last.
 */
export function sparkOf(
  samples: QuotaSample[],
  now: number,
  windowMinutes: number | null,
  paceCfg: PaceConfig,
  tcfg: TimeConfig,
): SparkVm {
  const to = (Math.floor(now / SPARK_SLOT_MS) + 1) * SPARK_SLOT_MS
  const from = to - SPARK_SLOTS * SPARK_SLOT_MS
  const last = new Map<number, QuotaSample>()
  const sorted = [...samples].sort((a, b) => a.t - b.t)
  for (const s of sorted) {
    if (!Number.isFinite(s.t) || !Number.isFinite(s.p)) continue
    const i = Math.floor((s.t - from) / SPARK_SLOT_MS)
    if (i < 0 || i >= SPARK_SLOTS) continue
    last.set(i, s)
  }
  const slots = [...last.keys()].sort((a, b) => a - b)
  const points: SparkPoint[] = []
  let prev: QuotaSample | null = null
  for (const i of slots) {
    const s = last.get(i) as QuotaSample
    const r = s.r !== null && Number.isFinite(s.r) ? s.r : null
    const point: SparkPoint = { i, p: s.p, level: sparkLevel(s, windowMinutes, paceCfg), t: s.t, r, label: '' }
    // The window turned over and the value fell: the stroke leading here is the reset, not a
    // pace. A turn-over the value rose across has no fall to draw and stays an ordinary stroke.
    if (prev && turnedOver(prev, s) && s.p < prev.p) point.reset = true
    point.label = sparkLabel(s, tcfg, point.reset === true)
    points.push(point)
    prev = s
  }
  return { slots: SPARK_SLOTS, from, to, points, aria: sparkAria(points) }
}

// ---------------------------------------------------------------------------
// Forecasts
// ---------------------------------------------------------------------------

function elapsedOf(w: QuotaWindow, now: number): number | null {
  if (w.resetsAt === null || w.windowMinutes === null) return null
  if (!Number.isFinite(w.resetsAt) || !Number.isFinite(w.windowMinutes)) return null
  const span = w.windowMinutes * 60_000
  return Math.max(0, Math.min(100, ((now - (w.resetsAt - span)) / span) * 100))
}

/**
 * One forecast per window, keyed `${source}:${windowId}`.
 *
 * Exported separately so the extension computes them once and hands the same objects to the
 * status bar and to the dashboard: two independent least-squares fits over the same samples
 * would differ in the second the clock ticks between them, and users would see two answers.
 */
export function forecastsFor(
  quotas: QuotaState[],
  history: QuotaHistory,
  fingerprints: Record<Source, string>,
  forecastCfg: ForecastConfig,
  now: number,
  paceCfg: PaceConfig,
  tcfg?: TimeConfig,
): Map<string, Forecast> {
  const out = new Map<string, Forecast>()
  // The user's pace sensitivity also decides how long a window counts as "just reset";
  // a forecast and a verdict that disagree about that would contradict each other.
  const cfg: ForecastConfig = { ...forecastCfg, minElapsedPercent: effectivePace(paceCfg).minElapsedPercent }
  const fmt = tcfg ? (ms: number): string => formatTime(ms, tcfg) : undefined
  for (const q of quotas) {
    if (!q.ok) continue
    const fp = fingerprints[q.source] ?? ''
    for (const w of q.windows) {
      const samples = history.samples(q.source, w.id, fp)
      const f = fmt
        ? forecast(samples, w, now, cfg, elapsedOf(w, now), fmt)
        : forecast(samples, w, now, cfg, elapsedOf(w, now))
      out.set(`${q.source}:${w.id}`, f)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Quota cards
// ---------------------------------------------------------------------------

/**
 * 1.15 §3 A5 rule 2 (R-QUOTA-114-auto-mirror, §7a Q5/Q8): the sentence beside a stale reading while `tokenPace.quotaSource`
 * makes no fetch of its own — `auto` (with the card's fetch button: *Fetch Quota Now* then asks whether to switch to `poll`)
 * or `cache` (no button: `cache` never fetches and never asks). One wording for every view: the card (`QuotaCard.sourceNote`),
 * the tooltip's line after the freshness line, the Quick Pick's card row and the markdown document read it from here.
 *
 * Null under `poll` (a stale polled reading has its own failure line, 1.7 W1), for a card without a reading, for a fresh
 * reading (the staleness rule is `staleAfterMinutes`, the card's `stale` — no rule of its own, §7a Q5), and for a reading
 * whose origin names no file or program that held the figure: none at all, `poll` (our own earlier fetch, kept from a time
 * the setting was `poll`) and `push` — "Source of this figure: {0}" names a holder (claude.json, the status line, the cache
 * file, a transcript). The label form (1.15 fix pass after Review 2, F1): the holder is the card's origin word, a bare noun
 * ("transcript", „Statuszeile") — no article fits every origin, so the sentence names it after a colon.
 */
export function quotaSourceNote(
  q: QuotaState, cfg: Config, now: number,
): { text: string; action: { label: string; command: string } | null } | null {
  const mode = cfg.quotaSource
  if (mode !== 'auto' && mode !== 'cache') return null
  if (!q.ok || !q.origin || q.origin === 'poll' || q.origin === 'push') return null
  const age = ageMinutes(q.fetchedAt, now)
  if (age === null || !(age > cfg.staleAfterMinutes)) return null
  const holder = originName(q.origin)
  return mode === 'auto'
    ? {
      text: t('Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”. Source of this figure: {0}.', holder),
      // The card's own fetch word and command (problemActions' `retry`, `paused`): the command asks the question.
      action: { label: t('Fetch quota now'), command: 'tokenPace.refreshQuota' },
    }
    : {
      text: t('Token Pace makes no fetch of its own while tokenPace.quotaSource is “cache”. Source of this figure: {0}.', holder),
      action: null,
    }
}

/**
 * One repair step per cause — a named problem with no way out is only half a diagnosis.
 *
 * A full record, not a partial one: every kind the extension can report has an entry, so a
 * new kind is a compile error here rather than a card with a dead end on it.
 *
 * A function rather than a constant since the labels are translated: a table built at module
 * load would be filled before the language bundle is installed and would stay English for the
 * rest of the session.
 */
export function problemActions(): Record<ProblemKind, { label: string; command: string }> {
  return {
    noToken: { label: t('Show log'), command: 'tokenPace.showOutput' },
    tokenExpired: { label: t('Show log'), command: 'tokenPace.showOutput' },
    consentPending: { label: t('Fetch quota now'), command: 'tokenPace.refreshQuota' },
    modeCache: { label: t('Open settings'), command: 'tokenPace.openSettings' },
    retry: { label: t('Fetch quota now'), command: 'tokenPace.refreshQuota' },
    offline: { label: t('Fetch quota now'), command: 'tokenPace.refreshQuota' },
    forbidden: { label: t('Show log'), command: 'tokenPace.showOutput' },
    unauthorized: { label: t('Show log'), command: 'tokenPace.showOutput' },
    noBinary: { label: t('Open settings'), command: 'tokenPace.openSettings' },
    quotaOff: { label: t('Open settings'), command: 'tokenPace.openSettings' },
    noFile: { label: t('Re-read history'), command: 'tokenPace.rescan' },
    empty: { label: t('Re-read history'), command: 'tokenPace.rescan' },
    paused: { label: t('Fetch quota now'), command: 'tokenPace.refreshQuota' },
    // A follower window renders what the leader wrote; the numbers are there, the fetch is
    // not this window's to make. The dashboard is where the reading it does have is shown.
    follower: { label: t('Open dashboard'), command: 'tokenPace.showDashboard' },
    unknown: { label: t('Show log'), command: 'tokenPace.showOutput' },
  }
}

/**
 * Every window state in words. `normal` has nothing to add, and `resetDue` is left empty
 * because `resetLine` already says "reset due" — printing both would say it twice in one row.
 *
 * A function, like the table above: the words are translated, and a lookup built at module
 * load would be filled before the bundle is installed.
 */
function displayWord(display: WindowDisplay): string {
  switch (display) {
    case 'exhausted': return t('exhausted')
    case 'overflow': return t('over the limit')
    case 'unlimited': return t('unlimited')
    case 'limitReached': return t('limit reached')
    default: return ''
  }
}

/**
 * The state, unless the verdict standing next to it already contains the word — "exhausted ·
 * exhausted" is not two facts. Both sides come out of the same bundle, so the comparison
 * holds in every language.
 */
function stateTextOf(display: WindowDisplay, verdictText: string): string {
  const w = displayWord(display)
  if (!w) return ''
  return verdictText.toLowerCase().includes(w.toLowerCase()) ? '' : w
}

/** A clock reading in a reset text — the page's fallback tests the same (webview/main.ts `fbResetLine`). */
const CLOCK_READING = /\d:\d\d/

/**
 * The reset with its verb attached, once, here.
 *
 * `formatReset` deliberately never says "resets"; it answers a countdown, or "reset due" once
 * the stated time has passed. That second answer is already a whole sentence, so it keeps the
 * verb away from it — both for a `resetDue` window and for the minutes after a fresh reading
 * has caught up with a reset that just happened.
 *
 * A countdown and a time of day take different prepositions in most languages ("in 3h44m"
 * against "um 15:30"), and the seam keys a translation by its English message, so one message
 * can only ever carry one of the two: a countdown is "resets <duration>", a clock time "resets
 * at <time>" — the two messages the status bar picks from by `tokenPace.resetFormat`, and the
 * rule the page's own fallback (webview/main.ts `fbResetLine`) applies to a payload without
 * this line: a text with a clock reading in it (`06:00`, `06:00 AM`, `Mo 06:00`) is a time of
 * day. 1.9 P19 (§7c item 2): until then this line took "resets {0}" for either. The card, the
 * Quick Pick and the markdown report hand in the relative countdown today and carry the clock
 * time in a column of their own; the rule holds whatever they hand in.
 */
export function resetLineOf(display: WindowDisplay, reset: string): string {
  const due = t('reset due')
  if (display === 'resetDue') return due
  if (!reset) return ''
  // `formatReset` writes that same message when the stated time has passed; comparing
  // against it rather than against the English words keeps the rule in every language.
  if (reset.includes(due)) return reset
  return CLOCK_READING.test(reset) ? t('resets at {0}', reset) : t('resets {0}', reset)
}

/**
 * A window with no limit has no denominator, so every figure derived from its percentage is
 * arithmetic on a number that means nothing: "99 points in reserve" beside "∞" is the same
 * sentence contradicting itself. It is answered here, before the pace maths runs.
 */
function unlimitedVerdict(w: QuotaWindow): PaceVerdict | null {
  if (!w.unlimited) return null
  return { level: 'ok', points: null, ratio: null, measuring: false, text: t('unlimited') }
}

/**
 * The forecast as every view prints it. A forecast that is still measuring has nothing to say
 * about the window yet — "measuring · 1 reading over 0 min" is a report about the forecast,
 * not about the quota — so the quota card and the Forecast row alike keep the forecast (its
 * marks, state and basis) but not the sentence. Applied once, here, so the dashboard, the
 * Quick Pick and the markdown cannot disagree about the same row: each of them prints the
 * bare state word "measuring" where the sentence used to be, or nothing at all.
 */
function printableForecast(f: Forecast | null): Forecast | null {
  if (!f) return null
  return f.state === 'measuring' ? { ...f, text: '' } : f
}

/**
 * A share as the subagent line writes it: a whole percent; "<1 %" for a share that is something
 * but rounds to nothing, ">99 %" for one that is not everything but rounds to all of it — "0 %"
 * beside a figure that is not zero, or "100 %" beside a total the subagents did not make alone,
 * would be the line contradicting its own two figures.
 */
function agentShareWord(part: number, whole: number): string {
  if (!(part > 0)) return `${full(0)} %`
  if (part >= whole) return `${full(100)} %`
  const share = part / whole
  if (share < 0.005) return `<${full(1)} %`
  if (share >= 0.995) return `>${full(99)} %`
  return `${full(Math.round(share * 100))} %`
}

/**
 * The family word of a Claude model id, the way the price table's family fallback reads it — the
 * first part after "claude" that is no version: "claude-opus-4-6", "claude-opus-5[1m]" and the older
 * "claude-3-opus" are all "opus". Null for anything that is not a Claude model id ("<synthetic>").
 */
function claudeFamily(model: string): string | null {
  const parts = normalizeModel(model).split('-')
  if (parts[0] !== 'claude') return null
  return parts.slice(1).find((p) => p !== '' && !/^\d/.test(p)) ?? null
}

/**
 * The family a model-scoped window names — "Opus", "opus", "Claude Opus 4.6" are all "opus" — by
 * the same reading: its first word that is neither "claude" nor a version. Null for a name that has
 * none.
 */
function windowFamily(name: string): string | null {
  return name.toLowerCase().split(/[^a-z0-9]+/).find((p) => p !== '' && p !== 'claude' && !/^\d/.test(p)) ?? null
}

/**
 * P10c (1.6): the models a model-scoped window counts — every Claude model id the aggregator's
 * buckets carry whose family is the window's; `sumHours` then takes their hour buckets alone. Empty
 * when nothing of that family was ever counted. The model ids come from the build's hour sums
 * (`HourSums.modelsOf`), one pass however many windows ask.
 */
function familyModels(hours: HourSums, family: string): string[] {
  return hours.modelsOf('claude').filter((model) => claudeFamily(model) === family)
}

/**
 * N7: where a window's share is summed — the totals row's bounds and, for a model-scoped window,
 * its family's models — or null for a window that has no share to sum (no bounds, a start still
 * ahead, a family nothing was counted for). The part of `agentShareOf` that needs no sum, so a
 * build can ask for every window's sums together (`agentShareQueries`).
 */
function agentShareSpan(
  hours: HourSums, w: Pick<QuotaWindow, 'resetsAt' | 'windowMinutes'> & Partial<Pick<QuotaWindow, 'model'>>, now: number,
): { from: number; to: number; models: string[] | undefined } | null {
  if (w.resetsAt === null || w.windowMinutes === null) return null
  if (!Number.isFinite(w.resetsAt) || !Number.isFinite(w.windowMinutes) || w.windowMinutes <= 0) return null
  const from = w.resetsAt - w.windowMinutes * 60_000
  const to = Math.min(now, w.resetsAt)
  if (!(to > from)) return null
  let models: string[] | undefined
  if (typeof w.model === 'string' && w.model.trim() !== '') {
    const family = windowFamily(w.model)
    if (family === null) return null
    models = familyModels(hours, family)
    if (models.length === 0) return null
  }
  return { from, to, models }
}

/** The two hour sums a window's share takes — all Claude tokens of the span and the subagents' — as `HourSums.prefetch` asks for them. */
function agentShareQueries(hours: HourSums, w: QuotaWindow, now: number): HourQuery[] {
  const span = agentShareSpan(hours, w, now)
  if (span === null) return []
  return [
    { fromMs: span.from, toMs: span.to, filter: { source: 'claude', models: span.models } },
    { fromMs: span.from, toMs: span.to, filter: { source: 'claude', isSub: true, models: span.models } },
  ]
}

/** The data-quality line's span of subagent hour buckets: the last seven days (`agentTokensOf`). */
function agentTokensQuery(now: number): HourQuery {
  return { fromMs: now - AGENT_RETENTION_DAYS * 86_400_000, toMs: now, filter: { source: 'claude', isSub: true } }
}

/**
 * N7 (1.6): the subagent share of one Claude window.
 *
 * Over the bounds the totals row sums the same window over — from `resetsAt − windowMinutes` to
 * `min(now, resetsAt)` — the Claude tokens of the hour buckets that came from subagent
 * transcripts, against all Claude tokens of them: usage as every table counts it (`billable`),
 * whatever the page's chips say, since the quota card above follows no chip either. Only hour
 * buckets can answer a span that does not start at a day boundary; once the oldest hours of it
 * have been rolled up, both figures are lower bounds and carry `≈` (the share of two lower bounds
 * is left unmarked — it is not a bound of anything, and the line says where it came from).
 *
 * A model-scoped window (P10c: `w.model`, the provider's "7 d Opus") counts only its own models —
 * both figures, the subagents' and the whole: the hour buckets of the Claude models of the window's
 * family (`claudeFamily`), the rest of the tokens being no part of that window. A window whose
 * family cannot be read, or whose family nothing was counted for, has no line.
 *
 * Null for a window without a reset or a length (no bounds to sum over), for one whose start is
 * still ahead, and for one nothing was counted in: "0 of 0" is not a share. Null, too, where the
 * subagents counted nothing in the window and nothing anywhere else either (P10c): with no agent
 * record and no subagent hour bucket in the last seven days (`agentsSeen`, the data-quality line's
 * `agents` — computed here when the caller does not pass it), a "0 %" on every card would be a line
 * about agents to a reader who has none. Where agents ran elsewhere, a window's "0 %" stays: a
 * measured zero. The window's percent is not an input — this is a share of tokens counted here,
 * never of the provider's quota.
 *
 * `hours` are the view-model build's shared hour sums (1.6 L5): the whole of the window is the very
 * sum its totals row takes. Left out, the two sums are made here.
 */
export function agentShareOf(
  agg: Aggregator, w: Pick<QuotaWindow, 'resetsAt' | 'windowMinutes'> & Partial<Pick<QuotaWindow, 'model'>>, now: number,
  agentsSeen?: boolean, hours: HourSums = new HourSums(agg),
): { text: string; parts: AgentShareParts } | null {
  const span = agentShareSpan(hours, w, now)
  if (span === null) return null
  const { from, to, models } = span
  const all = hours.get(from, to, { source: 'claude', models })
  const total = billable(all.bucket)
  if (!(total > 0)) return null
  const sub = billable(hours.get(from, to, { source: 'claude', isSub: true, models }).bucket)
  if (!Number.isFinite(sub)) return null
  if (!(sub > 0) && !(agentsSeen ?? agentTokensOf(agg, now, hours) !== null)) return null
  const mark = (s: string): string => (all.complete ? s : `≈${s}`)
  const parts: AgentShareParts = { sub: mark(compact(sub)), total: mark(compact(total)), share: agentShareWord(sub, total) }
  return { text: t('Subagents {0} of {1} counted here ({2})', parts.sub, parts.total, parts.share), parts }
}

/**
 * N7 (1.6): the data-quality line that holds the two counts of the subagent tokens of the last
 * seven days against each other.
 *
 * The records are the ones the agent tree and its 7-day block are built from, taken by the same
 * rule: in the retention while the transcript is — its last counted reply, or a request the API
 * rejected after it —, one record per agent id (two would be one transcript read under two paths:
 * the newer), and only with a counted request; each at its whole usage. The buckets are the
 * subagent hour buckets of Claude over the same seven days. The two differ by construction — an
 * agent that started eight days ago is whole in its record and only partly in the buckets — which
 * is what the note says; neither is corrected by the other.
 */
function agentTokensOf(agg: Aggregator, now: number, hourSums: HourSums = new HourSums(agg)): DataQuality['agents'] {
  const since = now - AGENT_RETENTION_DAYS * 86_400_000
  const byId = new Map<string, AgentRec>()
  for (const r of agg.agents()) {
    if (!r || typeof r.agentId !== 'string' || r.agentId === '' || !(Number.isFinite(r.lastTs) && r.lastTs > 0)) continue
    const rejected = r.rejected && typeof r.rejected.at === 'number' && Number.isFinite(r.rejected.at) && r.rejected.at >= r.lastTs
      ? r.rejected.at : r.lastTs
    if (Math.max(r.lastTs, rejected) < since) continue
    const prev = byId.get(r.agentId)
    if (!prev || r.lastTs > prev.lastTs) byId.set(r.agentId, r)
  }
  let records = 0
  for (const r of byId.values()) {
    if (!(r.requests > 0)) continue
    const use = billable({
      ...emptyBucket('claude', '*', true, 'standard', 'd', null, ''),
      input: r.input, cacheWrite: r.cacheWrite, output: r.output,
    })
    if (Number.isFinite(use) && use > 0) records += use
  }
  const q = agentTokensQuery(now)
  const hours = hourSums.get(q.fromMs, q.toMs, q.filter)
  const buckets = billable(hours.bucket)
  if (!(records > 0) && !(buckets > 0)) return null
  return {
    records: compact(records),
    buckets: hours.complete ? compact(buckets) : `≈${compact(buckets)}`,
    note: t('The two differ by construction: an agent entry keeps a whole agent, a bucket the hour of each reply.'),
  }
}

function quotaCard(
  q: QuotaState,
  input: VmInput,
  ctx: StatsCtx,
  tcfg: TimeConfig,
  paceCfg: PaceConfig,
  forecasts: Map<string, Forecast>,
  lastEvent: number | null,
  newestDay: string | null,
  agentsSeen: boolean,
  watched: readonly CacheWatchEntry[],
): QuotaCard {
  const { now, cfg, history } = input
  const fetchedMs = q.fetchedAt !== null && Number.isFinite(q.fetchedAt) ? q.fetchedAt * 1000 : null
  const age = ageMinutes(q.fetchedAt, now)
  const fp = input.fingerprints[q.source] ?? ''
  const windows: WindowVm[] = q.windows.map((w) => {
    const samples = history.samples(q.source, w.id, fp, now - SPARK_SPAN_MS)
    const elapsed = elapsedOf(w, now)
    const verdict = unlimitedVerdict(w) ?? paceVerdict(w.percent, elapsed, paceCfg)
    const display = windowDisplay(w, fetchedMs, now)
    // The same rounding rule as the status bar, from the same function — two views that
    // disagree about whether 99.6 % is "100%" or "99%" would look like two readings.
    const pct = percentText(w.percent, cfg.percentMode, cfg.overflowDisplay)
    // 2.1.3 R6-5: the accessible text says the used share whatever `percentMode` shows — it reads "{0} used", and the
    // bar's aria-valuenow is the used percent; under 'remaining' it named the remaining share as used.
    const text = w.unlimited ? t('unlimited') : display === 'resetDue' ? t('reset due')
      : t('{0} used', percentText(w.percent, 'used', cfg.overflowDisplay))
    const reset = formatReset(w.resetsAt, now, 'relative', tcfg)
    // Why the bar wears its colour, from the very verdict that coloured it and the pace
    // configuration as it applies after the presets. The views print these lines; none of
    // them writes its own.
    const explain = explainWindow({
      percent: w.percent,
      elapsed,
      verdict,
      display,
      pace: effectivePace(paceCfg),
      resetsAt: w.resetsAt,
      windowMinutes: w.windowMinutes,
      now,
      ageMinutes: age,
      staleAfterMinutes: cfg.staleAfterMinutes,
      // 1.14 B1: the reset a full window waits for with its weekday a day or more ahead, as the bar writes it; a passed
      // reset with its day when it passed on an earlier day (§7a Q8). 1.15 A1: the measuring phase's end by the reset's form.
      resetClock: (ms) => resetClock(ms, now, tcfg),
      stamp: (ms) => clockStamp(ms, now, tcfg),
    })
    // N7 (1.6): Claude Code's subagents are Claude's alone — Codex records no agent the section
    // could name, and its forks are not what the Agents section counts. P10c: a model window counts
    // its own models only, and a reader with no agent at all gets no line.
    // 2.0 §3 A3 rule 11: the provider with the agent tables.
    const share = adapterFor(q.source).hasAgentTree ? agentShareOf(input.agg, w, now, agentsSeen, ctx.hours) : null
    return {
      id: w.id,
      label: w.label,
      percent: w.percent,
      percentText: w.unlimited ? '∞' : pct,
      display,
      level: verdict.level,
      verdict,
      elapsed,
      reset,
      resetAbsolute: formatReset(w.resetsAt, now, 'absolute', tcfg),
      resetLine: resetLineOf(display, reset),
      stateText: stateTextOf(display, verdict.text),
      forecast: printableForecast(forecasts.get(`${q.source}:${w.id}`) ?? null),
      spark: sparkOf(samples, now, w.windowMinutes, paceCfg, tcfg),
      gaps: history.gaps(samples.filter((s) => s.t >= now - GAP_COUNT_MS), GAP_MIN_MS).length,
      aria: {
        now: Number.isFinite(w.percent) ? Math.round(w.percent) : 0,
        max: 100,
        // "unlimited, unlimited" is the screen reader saying the same word twice: the
        // unlimited verdict IS the state, so it is not repeated after it. A verdict still
        // measuring is not read out either — no view prints it, and the screen reader is
        // not told what the sighted reader is spared.
        // Punctuation around two already-translated parts: nothing to put into a bundle.
        text: verdict.text === text || verdict.measuring
          ? `${w.label}: ${text}`
          : `${w.label}: ${text}, ${verdict.text}`,
      },
      explain,
      agentShare: share?.text ?? null,
      agentShareParts: share?.parts ?? null,
    }
  })

  const extraText = extraUsageText(q.extra)
  // The provider's word first, the configured name second, and the card remembers which it
  // got: "Max 20x" read from a payload and "Max 20x" typed into a settings file are not the
  // same claim, and only one of them is a reading.
  const plan = planNameOf(cfg, q.source, q.planType)
  return {
    source: q.source,
    title: SOURCE_TITLE[q.source],
    planType: plan?.name ?? null,
    planSource: plan?.from ?? null,
    planText: planText(plan),
    // 2.1.3 R4-4: a reason may name a path in the home directory ('No quota file at /home/<account>/…') or carry the
    // Codex app-server's free text; every view, the clipboard summary and the markdown document print it as `~/…`.
    problem: q.ok ? null : homeScrubbed(q.problem ?? t('unavailable')),
    problemKind: q.ok ? null : (q.problemKind ?? 'unknown'),
    problemAction: q.ok ? null : (problemActions()[q.problemKind ?? 'unknown'] ?? null),
    lastFailure: q.ok ? nullableScrubbed(lastFailureText(q, now, tcfg)) : null,
    ageText: ageText(q.fetchedAt, now),
    stale: age !== null && age > cfg.staleAfterMinutes,
    // The word for it, not the id: 'statusline' between two German fragments is the card
    // speaking English mid-sentence, and nothing machine-reads this field.
    origin: q.origin ? originName(q.origin) : null,
    ...sourceNoteParts(q, cfg, now),
    freshness: {
      lastCheck: ageText(q.fetchedAt, now),
      lastData: newestSampleText(history, q.source, q.windows.map((w) => w.id), fp, now),
      lastEvent: lastEvent === null ? null : ageText(Math.round(lastEvent / 1000), now),
      // 1.7 W2: the next attempt in W2's words — "1h12m", "due", "waiting for focus" — never
      // `relativeShort`'s "reset due", which is a reset's word; null without a known time.
      nextRefresh: nextRefreshOf(q, now),
      snapshotAge: newestDay,
    },
    windows,
    extra: extraText === null
      ? null
      : {
        text: extraText,
        utilization: q.extra?.utilization ?? null,
        enabled: q.extra?.enabled === true,
        // Extra usage is money that was actually billed — never an estimate of ours.
        billed: (q.extra?.used ?? null) !== null || (q.extra?.balance ?? null) !== null,
      },
    usagePageUrl: cfg.usagePageLinks ? USAGE_PAGE[q.source] : null,
    // Only where the provider says nothing at all. A local count printed beside a real
    // window would be read as a second opinion about that window — and it is not one: it
    // counts what this machine ingested, the window counts what the account spent.
    localBlock: !q.ok || q.windows.length === 0 ? localBlock(ctx, q.source, now) : null,
    ...cacheParts(q, input, ctx, tcfg, watched),
    noQuota: null,
    retention: adapterFor(q.source).retentionNote(),
    statusLine: hasStatusLineSource(q.source),
  }
}

/**
 * 2.0 §3 B6 (§7a Q3): the card of a provider without a quota — from the capability, never from a `QuotaState`, so no
 * `quotaOff` problem and no repair action can reach it (the quota manager builds no state for it — `QUOTA_SOURCES`). Its
 * title, the plan name the reader configured (nothing on disk names one), the one sentence, the local estimate of the
 * last five hours while anything was counted in them (`localBlock`'s own rule: nothing counted is nothing to say) and the
 * retention sentence — no window, bar, percent, reset, pace, forecast, sparkline, freshness or problem.
 */
function noQuotaCard(source: Source, input: VmInput, ctx: StatsCtx): QuotaCard {
  const { cfg, now } = input
  const adapter = adapterFor(source)
  const plan = planNameOf(cfg, source, null)
  return {
    source,
    title: SOURCE_TITLE[source],
    planType: plan?.name ?? null,
    planSource: plan?.from ?? null,
    planText: planText(plan),
    problem: null,
    problemKind: null,
    problemAction: null,
    lastFailure: null,
    ageText: null,
    stale: false,
    origin: null,
    sourceNote: null,
    sourceAction: null,
    freshness: { lastCheck: null, lastData: null, lastEvent: null, nextRefresh: null, snapshotAge: null },
    windows: [],
    extra: null,
    usagePageUrl: cfg.usagePageLinks ? USAGE_PAGE[source] : null,
    localBlock: localBlock(ctx, source, now),
    promptCache: null,
    cacheWatch: null,
    codexCache: null,
    noQuota: adapter.noQuotaNote(),
    retention: adapter.retentionNote(),
    statusLine: hasStatusLineSource(source),
  }
}

/** 1.15 §3 A5: the card's note and its button, from `quotaSourceNote` — both null where it has none. */
function sourceNoteParts(q: QuotaState, cfg: Config, now: number): Pick<QuotaCard, 'sourceNote' | 'sourceAction'> {
  const note = quotaSourceNote(q, cfg, now)
  return { sourceNote: note?.text ?? null, sourceAction: note?.action ?? null }
}

/**
 * 1.8 A5, A6: the Claude card's prompt-cache block and its 1.3 line, or the Codex card's one line.
 *
 * The 1.3 line is only ever the bridge's (Codex has no status line, and no reading of it is invented
 * for either provider); it gives way to the block for a session the block lists (§3.0 b). The block is
 * built from `watched` — `watchCaches` over every session, once per build — and cut to its caps here.
 */
function cacheParts(
  q: QuotaState, input: VmInput, ctx: StatsCtx, tcfg: TimeConfig, watched: readonly CacheWatchEntry[],
): Pick<QuotaCard, 'promptCache' | 'cacheWatch' | 'codexCache'> {
  const { now } = input
  if (q.source === 'codex') {
    return { promptCache: null, cacheWatch: null, codexCache: codexCacheText(input.agg.codexLastTurn(), now, tcfg) }
  }
  // 2.0 §3 A3 rule 11: the block is the status-line bridge's prompt cache — its provider's alone.
  if (!adapterFor(q.source).hasPromptCache) return { promptCache: null, cacheWatch: null, codexCache: null }
  const lineOf = (e: CacheWatchEntry): CacheLineVm => ({
    shortId: e.sessionId.slice(0, 8),
    phase: e.phase,
    source: e.source,
    text: cacheLineText(e, now, tcfg),
    cost: cacheCostText(e, now, tcfg, ctx.pricing, input.cfg.showCost),
  })
  const urgent = watched.filter((e) => e.phase !== 'warm')
  const listed = urgent.slice(0, CACHE_WATCH_MAX)
  const all = watched.slice(0, CACHE_TEXT_MAX)
  const allUrgent = all.filter((e) => e.phase !== 'warm').length
  const latest = input.promptCache ?? null
  const latestId = latest?.sessionId ?? null
  const inLines = latestId !== null && listed.some((e) => e.sessionId === latestId)
  const inAll = latestId !== null && all.some((e) => e.sessionId === latestId)
  const keepWarm = keepWarmCard(input.keepWarm ?? null, listed, now)
  return {
    promptCache: inLines ? null : promptCacheCard(latest, now, tcfg, input.cfg, inAll),
    // 1.8 B2: a day with an answered keep-warm line keeps its accounting line on the card, watched
    // session or not.
    cacheWatch: all.length === 0 && keepWarm === null
      ? null
      : {
        lines: listed.map(lineOf),
        more: urgent.length - listed.length,
        moreText: cacheMoreText(urgent.length - listed.length),
        all: all.map(lineOf),
        allMoreText: cacheMoreText(urgent.length - allUrgent),
        keepWarm,
      },
    codexCache: null,
  }
}

/**
 * 1.8 B2 (§3 B2 "Card notes", "Accounting"): the keep-warm notes under the listed entries they concern —
 * one per entry: the countdown under way, else a line of this idle phase that got no answer, else (a
 * cooling entry the status line measures) no terminal of this window runs the session; every other
 * block is a line of the log only — and today's accounting line. The host names sessions by id; the
 * card by the entry's place and its short id.
 */
function keepWarmCard(kw: KeepWarmVmInput | null, listed: readonly CacheWatchEntry[], now: number): KeepWarmCardVm | null {
  if (kw === null || typeof kw !== 'object') return null
  const ids = (v: unknown): readonly string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  const noTerminal = ids(kw.noTerminal)
  const unanswered = ids(kw.unanswered)
  const armed = kw.armed && typeof kw.armed.sessionId === 'string' && Number.isFinite(kw.armed.endsAt) ? kw.armed : null
  const notes: KeepWarmNoteVm[] = []
  listed.forEach((e, line) => {
    const cooling = e.phase === 'cooling'
    const kind: KeepWarmNoteVm['kind'] | null = armed !== null && armed.sessionId === e.sessionId && cooling ? 'armed'
      : unanswered.includes(e.sessionId) ? 'unanswered'
        : noTerminal.includes(e.sessionId) && cooling && e.source === 'bridge' ? 'noTerminal'
          : null
    if (kind === null) return
    const text = kind === 'armed'
      ? t('Keep-warm line for this session in {0} s — cancel it in the status bar.', Math.max(0, Math.ceil(((armed as { endsAt: number }).endsAt - now) / 1000)))
      : kind === 'unanswered'
        ? t('Keep-warm stopped for this session: the last line got no answer within two minutes.')
        : t('Keep-warm cannot reach this session: it does not run in a VS Code terminal of this window.')
    notes.push({ line, shortId: e.sessionId.slice(0, 8), kind, text })
  })
  const day = kw.today
  const today = day && Number.isSafeInteger(day.requests) && day.requests > 0 && Number.isFinite(day.tokens) && day.tokens >= 0
    ? t('Keep-warm requests today: {0} · {1} tokens', day.requests, compact(day.tokens))
    : null
  return notes.length > 0 || today !== null ? { notes, today } : null
}

/** 1.7 W2: the freshness column's next attempt — "1h12m" · "due" · "waiting for focus" — or null. */
function nextRefreshOf(q: QuotaState, now: number): string | null {
  const when = attemptWhen(q.nextAttemptAt, q.attemptHeld, now)
  return when === null ? null : refreshWords(when)
}

/**
 * The bridge's prompt-cache reading as the card's last line, or null.
 *
 * The countdown is computed here, against the model's `now`, and nowhere else: the model is
 * rebuilt on the extension's own refresh tick, so the line moves with every rebuild and no
 * view needs a timer of its own to keep it honest.
 */
function promptCacheCard(
  reading: PromptCacheReading | null | undefined,
  now: number,
  tcfg: TimeConfig,
  cfg: Config,
  watched = false,
): PromptCacheCard | null {
  if (!reading) return null
  // 1.15 A2 (R-R1-114-cache-expiry): the expiry of a reading of an earlier day names its day.
  const line = promptCacheText(reading, now, (ms) => clockStamp(ms, now, tcfg), cfg.staleAfterMinutes)
  return {
    warm: reading.warm,
    ttl: reading.ttl,
    expiresAt: reading.expiresAt,
    hitRatio: reading.hitRatio,
    readAt: reading.readAt,
    ageText: line.ageText,
    fresh: line.fresh,
    expired: line.expired,
    watched,
    text: line.text,
    note: contextNote(),
  }
}

/**
 * Age of the newest persisted reading of this account.
 *
 * "Last check" is when we last asked; this is when the series last actually moved — the two
 * differ whenever a poll answered with a value we already had.
 */
function newestSampleText(
  history: QuotaHistory,
  source: Source,
  windowIds: string[],
  fp: string,
  now: number,
): string | null {
  let newest: number | null = null
  for (const id of windowIds) {
    for (const s of history.samples(source, id, fp)) {
      if (newest === null || s.t > newest) newest = s.t
    }
  }
  return newest === null ? null : ageText(Math.round(newest / 1000), now)
}

// ---------------------------------------------------------------------------
// Context window
// ---------------------------------------------------------------------------

/**
 * The bridge's context reading as a card, or null.
 *
 * Two absences are kept apart. No reading at all is no card. A reading without a window size
 * is a card with tokens and no percentage: `used / size` is the only honest way to a share
 * here, and without the denominator the share does not exist — a "42 %" of an unknown window
 * would be a number with nothing behind it.
 */
export function contextCard(
  reading: ContextReading | null | undefined,
  cfg: Config,
  now: number,
): ContextCard | null {
  if (!reading || !Number.isFinite(reading.used)) return null
  const size = reading.size !== null && Number.isFinite(reading.size) && reading.size > 0
    ? reading.size
    : null
  const pct = size !== null && reading.usedPct !== null && Number.isFinite(reading.usedPct)
    ? reading.usedPct
    : null
  const percentText = pct === null ? '–' : `${Math.round(pct)} %`
  const age = ageMinutes(reading.fetchedAt, now)
  return {
    used: reading.used,
    size,
    percentText,
    text: size === null
      ? t('{0} tokens', full(reading.used))
      : `${full(reading.used)} / ${full(size)}${pct === null ? '' : ` · ${percentText}`}`,
    ageText: ageText(reading.fetchedAt, now),
    // An unknown age is not a stale age: the mirror simply named no time, and marking that
    // as stale would put a warning on a reading nobody has shown to be old.
    fresh: !(age !== null && age > cfg.staleAfterMinutes),
    note: contextNote(),
  }
}

// ---------------------------------------------------------------------------
// Tool usage
// ---------------------------------------------------------------------------

/** How many model names a tool row prints before the rest becomes "+n more". */
const TOOL_MODELS_SHOWN = 3

export interface ToolRow {
  name: string
  calls: number
  /** `calls` as the views print it. */
  callsText: string
  /** Share of every tool call counted in this range, not of the listed rows. */
  share: string
  /** The models that called it, at most `TOOL_MODELS_SHOWN` of them plus a count. */
  models: string
  /** The providers that called it, as their titles — "Bash" and "shell" are different tools. */
  sources: string
}

export interface ToolsData {
  /** The busiest tools first, capped by `dashboard.topN`. */
  rows: ToolRow[]
  /** Every counted call in the range, listed or not — the denominator of every share. */
  total: number
  totalText: string
  /** How many distinct names were counted, and how many of them the cap left out. */
  distinct: number
  hidden: number
  /** The first day that has a tool row at all, or null when none was ever counted. */
  since: string | null
  /** A (source, day) hit the per-day name cap: the rarest names of that day are missing. */
  truncated: boolean
  /** The sentences that qualify the table; views print them verbatim. */
  notes: string[]
}

/**
 * The tool table of a range, aggregated by name.
 *
 * Counted from the side table the ingest fills, which starts at state version 6: everything
 * before the upgrade has tokens but no tool rows, so the table states the day it starts from
 * instead of letting a short history look like a quiet week. Nothing here is compared against
 * a limit — a tool call has none — and the shares are shares of the calls counted in this
 * range, never of the rows the cap left on screen.
 */
export function toolRows(ctx: StatsCtx, range: DayRange, limit: number): ToolsData {
  const groups = new Map<string, { name: string; calls: number; models: Set<string>; sources: Set<Source> }>()
  let total = 0
  let truncated = false
  let since: string | null = null
  const filter = ctx.models.length > 0 ? { models: ctx.models } : {}
  for (const source of ctx.sources) {
    const q = ctx.agg.tools(range.from, range.to, { source, ...filter })
    truncated = truncated || q.truncated
    for (const t of q.rows) {
      let g = groups.get(t.name)
      if (!g) {
        g = { name: t.name, calls: 0, models: new Set(), sources: new Set() }
        groups.set(t.name, g)
      }
      g.calls += t.calls
      g.models.add(t.model)
      g.sources.add(t.source)
      total += t.calls
    }
    // The coverage day is a fact about the whole table, not about the range on screen: a
    // range that starts before the first tool row must still be able to say why it is empty.
    const all = ctx.agg.tools(undefined, undefined, { source, ...filter })
    if (all.firstDay !== null && (since === null || all.firstDay < since)) since = all.firstDay
  }

  const sorted = [...groups.values()].sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name))
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : sorted.length
  const rows: ToolRow[] = sorted.slice(0, cap).map((g) => {
    const models = [...g.models].sort()
    const shown = models.slice(0, TOOL_MODELS_SHOWN)
    const rest = models.length - shown.length
    return {
      name: g.name,
      calls: g.calls,
      callsText: full(g.calls),
      share: percentOf(g.calls, total),
      models: models.length === 0 ? '–' : listOf(shown) + (rest > 0 ? ` ${t('+{0} more', rest)}` : ''),
      sources: listOf([...g.sources].sort().map((s) => SOURCE_TITLE[s])),
    }
  })

  const notes: string[] = []
  if (since !== null) notes.push(t('Tool calls counted since {0}.', since))
  else notes.push(t('No tool call has been counted yet — counting starts with the next transcript read.'))
  if (truncated) {
    notes.push(t('More than {0} distinct tools were used on at least one day; the rarest names of that day are not counted.',
      TOOL_NAME_CAP))
  }
  return {
    rows,
    total,
    totalText: total > 0 ? full(total) : '–',
    distinct: sorted.length,
    hidden: Math.max(0, sorted.length - rows.length),
    since,
    truncated,
    notes,
  }
}

// ---------------------------------------------------------------------------
// buildViewModel
// ---------------------------------------------------------------------------

/**
 * The Agents section's tree, from the aggregator's tables and the view state: `page` for the
 * dashboard — only what the reader opened (1.6 D3) — and `text` for the markdown document, which
 * prints every node. Range-free like the quota cards, and deliberately blind to the provider switch
 * and the model chips: the tree is the Claude Code sessions of the last days, whatever the tables
 * filter — the host's agent poll and the status bar read it too (1.7 F1: under another provider
 * the views leave the section out, `ViewModel.claudeOnly`, and the tree is still built whole).
 *
 * 1.8 L-2: `pricing` is the build's own `pricingOf(cfg)` — one options object per build, so the
 * tree's costs share the price lookups the tables made (`priceOf` keeps them per object); without
 * it the tree takes its own.
 */
export function agentTreeFor(
  input: Pick<VmInput, 'agg' | 'cfg' | 'ui' | 'now' | 'hook'>, mode: 'page' | 'text', pricing?: PricingOptions,
): AgentTreeVm {
  const { agg, cfg, ui } = input
  // 1.6 L3: the 7-day block — while it is open — with its costs only while costs are shown at all.
  return buildAgentTree({
    agents: agg.agents(),
    launches: agg.launches(),
    mains: agg.mains(),
    runs: agg.runs(),
    runLaunches: agg.runLaunches(),
    sessions: agg.sessions(),
    attribution: cfg.attribution,
    // 1.14 §3 A4 rule 12: a session root names its project by projectLabel — the label table and the label mode.
    projectLabels: cfg.attribution !== 'none' ? agg.projects() : {},
    projectNames: cfg.showProjectNames === 'basename',
    selected: ui.agentSelected ?? null,
    expanded: ui.agentsExpanded ?? [],
    more: ui.agentsMore ?? [],
    mode,
    weekOpen: ui.agentsWeekOpen === true,
    pricing: cfg.showCost ? pricing ?? pricingOf(cfg) : null,
    // 1.6 O4: the agent hook's latest calls, when the host has read any.
    hook: input.hook,
    tcfg: readTimeConfig(cfg),
  }, input.now)
}

/** The rates every cost of the model is taken at: the configured prices, the multiplier and the rule for unknown models. */
export function pricingOf(cfg: Config): PricingOptions {
  return {
    overrides: cfg.customPrices,
    multiplier: cfg.pricing.multiplier,
    unknownModel: cfg.unknownModelPricing,
  }
}

/** 2.1.1 audit A5-1: the filter bar's model chips (`ViewModel.modelChips`) — the table's names in its order, each once, at most twelve. */
export function modelChipsOf(rows: readonly { model: string }[]): string[] {
  const names: string[] = []
  for (const r of rows) {
    if (!names.includes(r.model)) names.push(r.model)
    if (names.length >= 12) break
  }
  return names
}

/**
 * The dashboard's whole view model, from the aggregator, the quota states and the view state.
 *
 * 1.7 P-A: the buckets are copied once per build (`agg.all()`) and the one copy is shared by every
 * table of it. `shareBuckets: false` leaves the copy out of the context — each table takes its own,
 * the path of 1.6 — and exists for the test that holds both builds equal; no caller of the
 * extension passes it.
 */
export function buildViewModel(input: VmInput, opts: { shareBuckets?: boolean } = {}): ViewModel {
  const { agg, cfg, history, now, quotas, ui } = input
  const tcfg = readTimeConfig(cfg)
  const paceCfg = readPaceConfig(cfg)
  // 1.8 L-2: one options object for the whole build — the tables, the cards and the Agents tree —
  // so each model's price is looked up once per day of it (`priceOf` keeps the lookups per object).
  const pricing: PricingOptions = pricingOf(cfg)
  // 1.7 F1: the provider switch. One view, and the sources it shows in registry order — whatever
  // order the stored list has — for every section that follows it: the statistics as before, and
  // now the quota cards, the Tokens section, the budgets' rows, the history and the data quality's
  // per-provider parts too (the rules are at each of them below).
  const view = providerViewOf(ui.providers)
  const sources: Source[] = viewSources(view)
  // 2.0 §3 A3 rule 11: whether the view shows the provider with the agent tables (Claude Code).
  const claudeShown = sources.some((s) => adapterFor(s).hasAgentTree)
  const shownQuotas = quotas.filter((q) => sources.includes(q.source))
  // 1.7 P-A: the buckets copied once for the whole build — every table walks this one array
  // (`StatsCtx.buckets`; the Tokens and budget contexts are spreads of `ctx` and carry it, the drill
  // takes `ctx` itself), and so do the hour sums' model lists. Read only.
  const buckets: readonly Bucket[] | undefined = opts.shareBuckets === false ? undefined : agg.all()
  // 1.6 L5 (Review 3): every hour span of this build summed once, and shared by the tables that
  // sum the same one — see `HourSums` and the prefetch below.
  const hourSums = new HourSums(agg, buckets)
  const attributionOn = cfg.attribution !== 'none'
  // 1.14 §0a.8: the project filter the view applies — the stored keys the label table still holds (a project folded into
  // other projects or pruned drops its chip, §3 A3 rule 1), none while attribution is none.
  const labels: Readonly<Record<string, ProjectLabel>> = attributionOn ? agg.projects() : {}
  const projectNames = cfg.showProjectNames === 'basename'
  const projects = attributionOn
    ? (ui.projects ?? []).filter((k) => Object.prototype.hasOwnProperty.call(labels, k))
    : []
  const ctx: StatsCtx = {
    agg, tcfg, pricing, now, sources, models: ui.models, showCost: cfg.showCost,
    // 1.14 §3 A4 rule 1: a bucket predicate beside the models — every section built from the buckets follows it.
    projects, projectNames, hourRetentionDays: cfg.hourRetentionDays,
    // Stated rather than inferred: with attribution off the session table is empty, and the
    // records must say "switched off" instead of "nothing worth showing".
    attribution: cfg.attribution,
    hours: hourSums,
    buckets,
  }
  // 1.14 §3 A4 rule 8: the context of the sections a project filter does not reach (PROJECT_FILTER_IGNORED) — the
  // quota cards, the tools, the budgets and the data quality are the account's and the machine's, whatever the chips.
  const account: StatsCtx = projects.length > 0 ? { ...ctx, projects: [] } : ctx
  const range = input.range
  const previous = previousRange(range)
  const stats = agg.stats()
  const firstDay = agg.firstIngest !== null ? dayOf(agg.firstIngest, tcfg) : stats.oldestDay

  let lastEvent: number | null = null
  for (const cur of agg.cursors.values()) {
    if (typeof cur.lastTs === 'number' && Number.isFinite(cur.lastTs)) {
      if (lastEvent === null || cur.lastTs > lastEvent) lastEvent = cur.lastTs
    }
  }

  const forecasts = forecastsFor(quotas, history, input.fingerprints, input.forecastCfg, now, paceCfg, tcfg)

  // The provider's own windows, so the totals table can hold the running 5 h and 7 d spans
  // against exactly the bounds the quota card above it draws.
  const windowsOf = (source: Source): TotalsWindow[] =>
    quotas.find((q) => q.source === source)?.windows ?? []
  // The Tokens section follows no model chip. It sits above the filter bar with the quota cards, and
  // a table up there that quietly narrowed to the range or model picked below would be read as
  // the whole — so its rows are fixed periods (the running windows, today, the last 7 and 30
  // days, this week, this month, all time) of every model, and the composition bars and the
  // cache economy take the last 30 days and say so. 1.7 F1: of the providers the switch shows —
  // the switch stands above everything, the section included — in registry order. 1.14 §3 A4
  // rule 7: the project chips do reach it — a project chip shows that project's local usage in
  // the running 5 h and 7 d windows (the ticket's window attribution, no table of its own).
  const whole: StatsCtx = { ...ctx, sources: viewSources(view), models: [] }

  // 1.6 L5 (Review 3): the hour spans this build sums, in one pass over the buckets — the totals
  // table's window rows of every provider, each Claude window's subagent share over the very same
  // bounds (its whole is the totals row's sum, shared), and the data-quality line's seven days.
  hourSums.prefetch([
    ...whole.sources.flatMap((source) => totalsWindowSpans(now, windowsOf(source))
      .map((span): HourQuery => ({ fromMs: span.fromMs, toMs: span.toMs, filter: filterFor(whole, source) }))),
    ...shownQuotas.filter((q) => adapterFor(q.source).hasAgentTree).flatMap((q) => q.windows.flatMap((w) => agentShareQueries(hourSums, w, now))),
    ...(claudeShown ? [agentTokensQuery(now)] : []),
  ])

  // N7 (1.6): the subagent tokens of the last seven days, counted once — the data-quality line
  // prints them, and a quota card's share line is not drawn where they are none (P10c). Claude
  // Code's alone: while the view excludes Claude neither the line nor a Claude card is shown.
  const agentTokens = claudeShown ? agentTokensOf(agg, now, hourSums) : null
  // 1.8 A1, A2: every session whose 1 h prompt cache is watched, once for the build and uncapped — the
  // Claude card cuts it to its caps and counts the rest. Only while the view shows the Claude card.
  const watched = shownQuotas.some((q) => adapterFor(q.source).hasPromptCache)
    ? watchCaches({ readings: input.promptCaches ?? [], mains: agg.mainEntries(), tcfg }, now, Infinity)
    : []
  // 1.7 F1: the cards of the providers the view shows; a Claude card keeps its prompt-cache line
  // and its subagent shares. 2.0 §3 B6: then a card for each shown provider without a quota, from its capability.
  const cards = [
    ...shownQuotas.map((q) => quotaCard(q, input, account, tcfg, paceCfg, forecasts, lastEvent, stats.newestDay, agentTokens !== null, watched)),
    ...sources.filter((s) => !adapterFor(s).quota).map((s) => noQuotaCard(s, input, account)),
  ]
  const month = rangeFor('30d', now, tcfg)
  const totals = whole.sources.map((source) => ({
    source,
    title: SOURCE_TITLE[source],
    rows: totalsFor(whole, source, null, null, firstDay, cfg.pricing.showListPrice, windowsOf(source)),
  }))

  const costSummary = combinedCost(ctx, range)
  const models = modelTable(
    ctx, range, sortOf(ui.sort), cfg.dashboard.modelRows, cfg.pricing.showListPrice,
  )
  const kpiRow = kpis(ctx, range, previous)
  const cache = cacheEconomy(whole, month)

  // 1.7 F1: the reset history of the providers the view shows.
  const retroRows = retroList(shownQuotas, history, input.fingerprints)
  // Every budget as it stands (see `ViewModel.budgets`), and the rows the view shows of them:
  // scope `total` and the shown provider's own. Under All the very same list.
  const allBudgets = budgetRows({ ...ctx, sources: [...SOURCES], models: [], projects: [] }, cfg.budgets, now)
  const budgets = view === 'all' ? allBudgets : allBudgets.filter((b) => b.scope === 'total' || sources.includes(b.scope))

  // The data quality is the machine's (PROJECT_FILTER_IGNORED): its lower-bound share over the view's range unfiltered.
  const dq = dataQuality(input, account, tcfg, account === ctx ? costSummary : combinedCost(account, range), stats, agentTokens, sources)
  const empty = stats.buckets === 0
  // The first-run box is about the machine, not about the view: "no quota" is every provider's,
  // whichever one the switch shows — the same answer a card-by-card test gave in 1.6.
  const noQuota = quotas.every((q) => !q.ok || q.windows.length === 0)

  const vm: ViewModel = {
    generatedAt: formatTime(now, tcfg),
    now,
    sections: [...cfg.dashboard.sections],
    showCost: cfg.showCost,
    pricing: {
      asOf: PRICES_AS_OF, later: laterChecksText(sources), custom: isCustomPricing(pricing), showList: cfg.pricing.showListPrice,
      sources: priceSourcesText(sources),
    },
    range: { ...range, previous, presets: RANGE_PRESETS },
    ui,
    provider: view,
    claudeOnly: claudeShown || view === 'all' ? null : claudeOnlyText(view),
    quotas: cards,
    // Only what the reader opened goes to the page (1.6 D3); see agentTreeFor.
    agents: agentTreeFor(input, 'page', pricing),
    context: contextCard(input.context, cfg, now),
    digest: [],
    kpis: kpiRow,
    composition: composition(whole, month),
    totals,
    cacheEconomy: cache,
    calendar: calendar(whole),
    planFactor: planFactors(whole, cfg.planPriceUsd),
    chart: chart(ctx, range, ui.metric, cfg.chart.modelStyle, ui.chartSplit),
    models,
    modelChips: modelChipsOf(models.rows),
    heatmap: heatmap(ctx, ui.heatmapMetric, firstDay),
    hours: hours(ctx, range, ui.hourZone),
    // The same coverage day the heatmap gets: a day before the first ingest is unwatched in
    // both, and a streak that disagreed with the calendar beside it would be a second answer.
    // 1.11 B: the Agents tree's own words for a session (agentTreeBuild.ts, see `RecordsWords`), and no
    // record at all while the history is still being read (B4).
    records: recordsOf(ctx, range, cfg.dashboard.topN, firstDay, input.settled !== false,
      { sessionName: sessionShortName, spanText, hourRetentionDays: cfg.hourRetentionDays }),
    // The same cap the records tables use: two "top n" tables on one page that disagree
    // about n would look like two different measurements. 1.14: no project on a tool row (PROJECT_FILTER_IGNORED).
    tools: toolRows(account, range, cfg.dashboard.topN),
    // Every provider, no model filter: see `ViewModel.budgets`. The period bounds come from
    // `now`, never from the selected range — a month budget is about the month.
    budgets,
    allBudgets,
    retro: retroRows,
    projects: attributionOn
      ? projectsVm(ctx, range, labels)
      : { rows: [], enabled: false, note: null, folded: null },
    projectFilter: attributionOn ? { chips: projectChips(ctx, range, labels, projectNames, projects) } : null,
    projectFilterIgnoredBy: projects.length > 0 ? [...PROJECT_FILTER_IGNORED] : [],
    projectFilterText: projects.length > 0
      ? t('project filter: {0}', listOf(projects.map((key) => projectLabel(key, labels, projectNames))))
      : null,
    sessions: {
      rows: attributionOn ? sessionRows(ctx, range) : [],
      enabled: attributionOn,
      cacheStates: attributionOn ? cacheStates(ctx) : [],
    },
    dataQuality: dq,
    unpricedModels: costSummary.unpricedModels,
    familyPriced: costSummary.familyPriced,
    lowerBound: costSummary.unpricedTokens > 0 || costSummary.fastUnpricedTokens > 0 || costSummary.longUnpricedTokens > 0
      || totals.some((t) => t.rows.some((r) => r.incomplete)),
    drill: ui.drillDay ? drillStats(ctx, ui.drillDay, sortOf(ui.sort), cfg.dashboard.modelRows) : null,
    firstRun: empty && noQuota
      ? {
        scanning: input.scanning === true,
        text: input.scanning === true
          ? t('Reading history…')
          : t('No transcripts found yet. Check that Claude Code, Codex or Gemini CLI has run on this machine, and that tokenPace.claudeDir / tokenPace.codexDir / tokenPace.geminiDir point at their directories.'),
      }
      : null,
    footnotes: [],
    preview: input.preview === true,
    language: languageVm(input.language),
    prompts: input.prompts !== undefined && cfg.dashboard.sections.includes('prompts') ? promptsVm(input.prompts) : null,
  }

  // 2.1.3 R6-11: with the overflow display the card's percentage follows.
  vm.digest = digest({ ...vm, overflowDisplay: cfg.overflowDisplay })
  vm.footnotes = footnotesFor(vm, cfg)
  return vm
}

/**
 * 1.14 §3 A4 rules 2, 3: the Projects table of the range, the sessions' lower-bound words while a row's count is one, and
 * the folded line.
 */
function projectsVm(ctx: StatsCtx, range: DayRange, labels: Readonly<Record<string, ProjectLabel>>): ViewModel['projects'] {
  const rows = projectRows(ctx, range)
  return {
    rows,
    enabled: true,
    note: rows.some((r) => r.sessionsLowerBound)
      ? t('at least — session data older than {0} days are not kept', ctx.hourRetentionDays ?? '–')
      : null,
    folded: foldedOf(labels),
  }
}

/**
 * 1.14 §3 A3 rule 1: how many projects folded into other projects (the count other projects' label keeps), and the cap —
 * the line that says the list is short, never silent (1.3's rule). Null while none has.
 */
function foldedOf(labels: Readonly<Record<string, ProjectLabel>>): { count: number; cap: number; text: string } | null {
  const other = Object.prototype.hasOwnProperty.call(labels, OTHER_PROJECTS) ? labels[OTHER_PROJECTS] : undefined
  const count = other && typeof other.folded === 'number' && Number.isFinite(other.folded) ? Math.floor(other.folded) : 0
  if (count <= 0) return null
  return {
    count,
    cap: PROJECT_CAP,
    text: count === 1
      ? t('1 project folded into other projects (at most {0} are kept)', PROJECT_CAP)
      : t('{0} projects folded into other projects (at most {1} are kept)', count, PROJECT_CAP),
  }
}

/**
 * 1.14 §3 A4 rule 5: the filter row's chips — the projects with usage in the range under the provider switch and the model
 * chips (not the project chips: an unpressed chip stays to be pressed), by usage, then every pressed key without usage in
 * the range, in the order it was pressed (its chip stays — code fact 12's rule for the model chips).
 */
function projectChips(
  ctx: StatsCtx, range: DayRange, labels: Readonly<Record<string, ProjectLabel>>, names: boolean, pressed: readonly string[],
): Array<{ key: string; label: string; pressed: boolean }> {
  const used = projectUsage({ ...ctx, projects: [] }, range)
  const keys = [...used.map((u) => u.key), ...pressed.filter((k) => !used.some((u) => u.key === k))]
  return keys.map((key) => ({ key, label: projectLabel(key, labels, names), pressed: pressed.includes(key) }))
}

function sortOf(sort: UiState['sort']): ModelSort {
  const key = (MODEL_SORT_KEYS as readonly string[]).includes(sort.key)
    ? (sort.key as ModelSortKey)
    : 'usage'
  return { key, dir: sort.dir === 'asc' ? 'asc' : 'desc' }
}

function combinedCost(ctx: StatsCtx, range: DayRange) {
  const out = {
    usd: 0, listUsd: 0, unpricedTokens: 0, unpricedModels: [] as string[],
    fastUnpricedTokens: 0, longUnpricedTokens: 0, familyPriced: [] as string[], custom: false,
  }
  const unpriced = new Set<string>()
  const family = new Set<string>()
  for (const source of ctx.sources) {
    // 1.14 §3 A4 rule 1: the context's filter — the models and the projects (`filterFor`).
    const c = ctx.agg.cost(range.from, range.to, ctx.tcfg, ctx.pricing, filterFor(ctx, source))
    out.usd += c.usd
    out.listUsd += c.listUsd
    out.unpricedTokens += c.unpricedTokens
    out.fastUnpricedTokens += c.fastUnpricedTokens
    out.longUnpricedTokens += c.longUnpricedTokens
    out.custom = out.custom || c.custom
    for (const m of c.unpricedModels) unpriced.add(m)
    for (const m of c.familyPriced) family.add(m)
  }
  out.unpricedModels = [...unpriced].sort()
  out.familyPriced = [...family].sort()
  return out
}

function retroList(
  quotas: QuotaState[],
  history: QuotaHistory,
  fingerprints: Record<Source, string>,
): ViewModel['retro'] {
  const out: ViewModel['retro'] = []
  for (const q of quotas) {
    const fp = fingerprints[q.source] ?? ''
    for (const w of q.windows) {
      const retro = retrospective(history.cycles(q.source, w.id, fp), w.id)
      out.push({
        source: q.source,
        windowId: w.id,
        label: w.label,
        retro,
        text: retroText(retro),
      })
    }
  }
  return out
}

/** The reset history's line of one window — exported for its test (1.10 B2 D7: a figure it does not have is `–`). */
export function retroText(r: Retro): string {
  if (!r.enough) {
    const n = r.cycles.filter((c) => c.complete).length
    return n === 1
      ? t('not enough data yet · {0} complete cycle on file', n)
      : t('not enough data yet · {0} complete cycles on file', n)
  }
  const capped = r.cappedShare === null ? '–' : `${Math.round(r.cappedShare * 100)} %`
  const unused = r.avgUnused === null ? '–' : `${Math.round(r.avgUnused)} %`
  // 1.10 B2 D7: each figure after its own label — the old sentence put a percent in its subject's
  // slot ("50 % of the complete cycles hit the limit"), which a translation had to bend around.
  return t('Share of complete cycles that hit the limit: {0} · Avg unused at the reset: {1}', capped, unused)
}

function dataQuality(
  input: VmInput,
  ctx: StatsCtx,
  tcfg: TimeConfig,
  cost: ReturnType<typeof combinedCost>,
  stats: ReturnType<Aggregator['stats']>,
  agents: DataQuality['agents'],
  sources: readonly Source[],
): DataQuality {
  const { cfg, agg, history, now } = input
  const totalTokens = ctx.sources.reduce(
    (sum, s) => sum + billable(agg.sum(input.range.from, input.range.to, tcfg, filterFor(ctx, s))),
    0,
  )
  const size = history.size()
  const calib: DataQuality['calibration'] = []
  if (cfg.calibration.show) {
    // 1.7 F1: the calibration of the providers the view shows.
    for (const q of input.quotas.filter((x) => sources.includes(x.source))) {
      const fp = input.fingerprints[q.source] ?? ''
      for (const w of q.windows) {
        const c = calibration(
          history.samples(q.source, w.id, fp),
          (fromMs, toMs) => {
            const r = agg.sumHours(fromMs, toMs, { source: q.source })
            return r.complete ? billable(r.bucket) : null
          },
          w,
        )
        calib.push({ source: q.source, windowId: w.id, text: calibrationText(c) })
      }
    }
  }
  return {
    roots: input.dataFiles.roots,
    files: input.dataFiles.files,
    oldestDay: stats.oldestDay,
    newestDay: stats.newestDay,
    buckets: { hour: stats.hourBuckets, day: stats.dayBuckets, month: stats.monthBuckets },
    snapshotBytes: input.snapshotBytes,
    lowerBoundShare: percentOf(cost.unpricedTokens + cost.fastUnpricedTokens + cost.longUnpricedTokens, totalTokens),
    unpricedModels: cost.unpricedModels,
    familyPriced: cost.familyPriced,
    // 1.7 F1: the per-provider parts follow the view — the sources that could answer and the
    // drift of the providers it shows (§7a Q6); every line about the machine stays whole.
    // 2.0 fix pass (Review L): only the providers with a quota (the registry's capability, §3 B6) — Gemini CLI has no
    // source to answer, and "no source answered" is a failure's words; its card says it keeps no quota.
    quota: QUOTA_SOURCES.filter((source) => sources.includes(source)).map((source) => ({
      source,
      candidates: input.candidates[source] ?? [],
      drift: input.drift[source] ?? [],
    })),
    consent: input.consent === 'granted'
      ? t('network access granted')
      : input.consent === 'denied'
        ? t('network access denied — local sources only')
        : t('not asked yet — local sources only'),
    leader: cfg.leaderElection === false ? 'single' : input.leader ? 'leader' : 'follower',
    retention: {
      hourDays: cfg.hourRetentionDays,
      days: cfg.retentionDays,
      historyDays: cfg.quotaHistoryDays,
    },
    history: {
      samples: size.samples,
      bytes: size.bytes,
      oldest: size.oldest === null ? null : dayOf(size.oldest, tcfg),
    },
    calibration: calib,
    bridge: input.bridge === null
      ? null
      : input.bridge.shadowed
        ? t('status line connected but shadowed by another settings file')
        : input.bridge.installed
          ? (input.bridge.mirrorAge === null
            ? t('status line connected')
            : t('status line connected · mirror {0}',
              ageText(Math.round((now - input.bridge.mirrorAge) / 1000), now) ?? t('unknown age')))
          : t('status line not connected'),
    attribution: cfg.attribution,
    version: typeof __EXT_VERSION__ === 'string' ? __EXT_VERSION__ : '0.0.0',
    agents,
    projectsFolded: cfg.attribution !== 'none' ? foldedOf(agg.projects())?.text ?? null : null,
    notes: [
      ...SOURCES.filter((s) => sources.includes(s)).flatMap((s) => adapterFor(s).retentionNote() ?? []),
      ...geminiQualityNotes(agg.geminiQuality()),
    ],
  }
}

/**
 * 2.0 §3 B10 (§0a.6, B1 rule 8, B2 rule 3, B5 rule 1): what the Gemini CLI reader set aside, as the data quality says it —
 * the machine's files, so under every provider view. The two in-memory counts cover the lines this window read (its cold
 * scan included); the files at the cap are counted from the cursors, so they survive a restart. A line only while its
 * count is above 0, never a "0 …" line.
 */
export function geminiQualityNotes(q: GeminiQuality): string[] {
  const out: string[] = []
  // 2.0 Review 2 F7: "this VS Code window" — on the page a "window" is the quota window; and one of each is singular, as
  // the page's other counts are (a whole key for 1, `~1 running`'s pattern).
  if (q.totalsShort === 1) {
    out.push(t('Since this VS Code window opened: 1 Gemini CLI response with a recorded total below input + output, counted as recorded.'))
  } else if (q.totalsShort > 1) {
    out.push(t('Since this VS Code window opened: {0} Gemini CLI responses with a recorded total below input + output, counted as recorded.', full(q.totalsShort)))
  }
  if (q.toolsDropped === 1) {
    out.push(t('Since this VS Code window opened: 1 Gemini CLI tool call without a usable name or id, not counted.'))
  } else if (q.toolsDropped > 1) {
    out.push(t('Since this VS Code window opened: {0} Gemini CLI tool calls without a usable name or id, not counted.', full(q.toolsDropped)))
  }
  if (q.filesAtCap === 1) {
    out.push(t('1 Gemini CLI recording holds {0} counted ids, the most kept per recording — a rewrite of it may count a forgotten id again.', full(GEMINI_SEEN_CAP)))
  } else if (q.filesAtCap > 1) {
    out.push(t('{0} Gemini CLI recordings hold {1} counted ids, the most kept per recording — a rewrite of one may count a forgotten id again.', full(q.filesAtCap), full(GEMINI_SEEN_CAP)))
  }
  return out
}

/**
 * 1.9 P19 (§7c item 8): the calibration factor, its band and its basis in the page's own digits — the locale's decimal
 * mark ("1,2" in German, French and Polish), one decimal and no grouping as before (cacheWatch.ts `factorText` groups
 * none either); it printed `toFixed(1)`, a '.' in every language.
 */
function calibrationText(c: Calibration | null): string {
  if (!c) return t('not enough data')
  const one = (n: number): string => n.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false })
  return estimate(t('server counts {0} % of the window per 1M local tokens (band {1}–{2}, {3} h of basis)',
    one(c.factor), one(c.low), one(c.high), one(c.basisHours)))
}

/**
 * 1.10 A (P3, P4): the Prompts section as the page draws it. An unedited shipped entry's words are built now, in
 * the language of now (`promptEntries`); an edited one is the reader's; the keep-warm entry's text is
 * KEEP_WARM_LINE in every language. Read-only (a file that cannot be read or a newer build's): the three
 * shipped entries, no edit, the box that says why. The intro and the target line in words (§3 A2 rule 1, §3 A3
 * rule 6); the flash says the last send's outcome or the last refused operation's reason.
 */
function promptsVm(input: PromptsVmInput): PromptsVm {
  const { entries, writable, restorable } = promptEntries(input.read)
  const read = input.read
  const readOnly = read.state === 'unreadable' ? readOnlyText(read.kind) : read.state === 'newer' ? readOnlyText('newer') : null
  const f = input.flash
  const sent = input.sent ?? null
  return {
    items: entries.map((e) => ({
      id: e.id, title: e.title, text: e.text, shipped: e.shipped !== null, edited: e.edited, command: e.text.startsWith('/'),
    })),
    intro: t('Double-click a prompt, or press its send button, to type it into the terminal that runs Claude Code or Codex and press Enter. Click a prompt to edit it. Text typed in that terminal and not sent yet goes with it.'),
    target: promptTargetVm(input.target),
    flash: sent !== null ? promptSentText(sent)
      : f === null ? null : { text: t('Not saved: {0}', promptFailureText(f.failure, f.error)), ok: false },
    canAdd: writable && entries.length < PROMPTS_MAX,
    restorable,
    readOnly,
    limits: { title: PROMPT_TITLE_MAX_CHARS, text: PROMPT_TEXT_MAX_CHARS, max: PROMPTS_MAX },
  }
}

/**
 * 1.10 P4 (§3 A3 rule 6): the target line in words — whole keys for its three states, never a state word
 * slotted into a sentence; the product name and the terminal's place in `{0}`…`{2}`, the reason of §3 A4 in
 * `{1}`. `level` is a class for the page and never says anything the words do not.
 */
export function promptTargetVm(target: PromptTargetInput): { text: string; level: 'ready' | 'asks' | 'no' } {
  switch (target.state) {
    case 'restricted': return { text: promptBlockText('restricted'), level: 'no' }
    case 'none': return { text: t('No terminal of this window runs Claude Code or Codex.'), level: 'no' }
    case 'pick': return {
      text: target.candidates === 1
        ? t('Sends to the terminal you pick: one terminal runs Claude Code or Codex.')
        : t('Sends to the terminal you pick: {0} terminals run Claude Code or Codex.', target.candidates),
      level: 'ready',
    }
    default: {
      const where = t('Sends to {0} in terminal {1} of {2}', SOURCE_TITLE[target.kind], target.index, target.count)
      const v = target.verdict
      if (v.send) return { text: t('{0} — ready', where), level: 'ready' }
      return v.soft
        ? { text: t('{0} — sending asks first: {1}', where, promptBlockText(v.block)), level: 'asks' }
        : { text: t('{0} — not now: {1}', where, promptBlockText(v.block)), level: 'no' }
    }
  }
}

/** 1.10 P4 (§3 A3 rule 9): a send's outcome in words — where it went, or why it did not go. */
export function promptSentText(sent: PromptSentFlash): { text: string; ok: boolean } {
  if (sent.ok) return { text: t('Sent to {0} in terminal {1} of {2}.', SOURCE_TITLE[sent.kind], sent.index, sent.count), ok: true }
  const why = sent.block === 'failed' ? t('The terminal did not take the text.') : promptBlockText(sent.block)
  return { text: t('Not sent: {0}', why), ok: false }
}

/** §3 A1 rule 5: the read-only box — a file of a newer build, or one that cannot be read (`kind` the reason's code). */
function readOnlyText(kind: string): string {
  return kind === 'newer'
    ? t('prompts.json was written by a newer version of Token Pace; the shipped prompts are shown and the file is not changed.')
    : t('prompts.json could not be read ({0}). The shipped prompts are shown, and nothing is saved until the file is fixed or deleted (Token Pace: Clear Stored Data…).', kind)
}

/**
 * §3 A3 rule 9: why an operation was not saved, in words — the cleaning's, the full list's, the write's (with
 * its error code), the read-only box's (with the file's state when the operation came).
 */
export function promptFailureText(failure: PromptOpFailure, error: string | null): string {
  switch (failure) {
    case 'titleEmpty': return t('The title is empty.')
    case 'textEmpty': return t('The text is empty.')
    case 'textBang': return t('A prompt that starts with an exclamation mark would run a shell command in Claude Code.')
    case 'full': return t('the list is full (at most {0} prompts)', PROMPTS_MAX)
    case 'notWritten': return t('prompts.json could not be written ({0})', error ?? 'error')
    default: return readOnlyText(error ?? 'io')
  }
}

/**
 * 1.9 A3, A4: the language picker — built here like every other text of the page (dashboard.ts: "no number is
 * computed here"), in the reader's language. The options are *Automatic* first, then every available language
 * in the registry's order, each by its own name in its own `lang` and — where it differs, case aside — by its
 * name in the reader's language (§7a Q9). Exactly one is checked: the setting's, or — for an explicit language
 * this build has no file for, which is shown in English — English's, the language the reader sees. The
 * *Automatic* line says what `auto` would show: VS Code's language by its own name, or that Token Pace has no
 * translation for it (its tag, held to `[a-z0-9-]{1,20}`), so English.
 */
function languageVm(input: VmInput['language']): LanguageVm {
  const resolved: ResolvedLanguage = input?.resolved ?? resolveLanguage('auto', 'en', ['en'])
  const listed = input?.available ?? ['en']
  const available: LanguageId[] = LANGUAGES.map((e) => e.id).filter((id) => id === 'en' || listed.includes(id))
  // What `auto` shows: the resolved language itself under `auto` (a bundle that failed to load is English
  // there too), else the rule applied to VS Code's language as reported.
  const viaAuto = resolved.setting === 'auto' ? resolved : resolveLanguage('auto', input?.vscode ?? '', available)
  const auto = viaAuto.auto ?? { vscode: '', shipped: true }
  const autoLine = auto.shipped
    ? t('Automatic — as VS Code ({0})', languageEntry(viaAuto.id).native)
    : t("Automatic — VS Code's language ({0}) has no translation here, so English", auto.vscode)
  const offered = new Set<LanguageSetting>(['auto', ...available])
  // 1.9 P19 (§7c decision c): a setting that names a language this build ships no file for checks nothing — the list
  // offers no such item, and English, which is shown instead, is not what the setting says.
  const checked: LanguageSetting | null = offered.has(resolved.setting) ? resolved.setting : null
  const shown = languageEntry(resolved.id)
  const options: LanguageOptionVm[] = [
    { id: 'auto', native: autoLine, name: null, lang: null, dir: null, flag: 'auto', checked: checked === 'auto' },
    ...available.map((id): LanguageOptionVm => {
      const e = languageEntry(id)
      // The same word in another case is no second name — "Français" beside "français" in a French list.
      const name = languageName(id)
      const same = name.toLowerCase() === e.native.toLowerCase()
      return { id, native: e.native, name: same ? null : name, lang: e.locale, dir: languageDir(id), flag: e.flag, checked: checked === id }
    }),
  ]
  return {
    setting: resolved.setting,
    shown: resolved.id,
    flag: shown.flag,
    buttonLabel: resolved.setting === 'auto'
      ? t('Language: {0} (automatic)', shown.native)
      : t('Language: {0}', shown.native),
    menuLabel: t('Language'),
    note: t("Token Pace's own texts switch at once. The settings, the command titles and the walkthrough follow VS Code's display language (Configure Display Language)."),
    quality: t('The languages beyond English and German were translated by AI agents and checked by tests, not by native speakers.'),
    options,
  }
}

/**
 * 1.7 F1: the line the Claude Code–only sections stand for while the view shows another provider,
 * named by the registry's title — "Claude Code only — not shown while Codex is selected.".
 */
function claudeOnlyText(view: Exclude<ProviderView, 'all'>): string {
  return t('Claude Code only — not shown while {0} is selected.', SOURCE_TITLE[view] ?? view)
}

/** 2.0 P7: more than this many rows of one provider checked on one day are named by their count, not one by one. */
export const LATER_CHECKS_FOLD_ABOVE = 3

/**
 * 1.8 (§7c wave 2 fact 13): the price rows read after PRICES_AS_OF, each with its own check day —
 * `claude-opus-5-5 (2026-09-24)` —, of the providers the view shows (1.7 F1: under Codex no Claude
 * model is named), or null when none is. 2.0 P7 (the lead's decision after P6): more than
 * LATER_CHECKS_FOLD_ABOVE rows of one provider sharing one check day are one item — the count, the provider's name and
 * the day, "11 Gemini models (2026-10-01)" — where the first of them stood; three or fewer stay named one by one.
 */
export function laterChecksText(
  sources: readonly Source[],
  checked: ReadonlyArray<{ readonly model: string; readonly checked: string; readonly source: Source }> = PRICES_CHECKED_LATER,
): string | null {
  const rows = checked.filter((r) => sources.includes(r.source))
  if (rows.length === 0) return null
  const groups = new Map<string, number>()
  for (const r of rows) groups.set(`${r.source}\0${r.checked}`, (groups.get(`${r.source}\0${r.checked}`) ?? 0) + 1)
  const items: string[] = []
  const folded = new Set<string>()
  for (const r of rows) {
    const key = `${r.source}\0${r.checked}`
    const n = groups.get(key) ?? 0
    if (n <= LATER_CHECKS_FOLD_ABOVE) {
      items.push(`${r.model} (${r.checked})`)
    } else if (!folded.has(key)) {
      folded.add(key)
      items.push(t('{0} {1} models ({2})', n, adapterFor(r.source).name, r.checked))
    }
  }
  return listOf(items)
}

/**
 * 1.11 C2: the pages the prices of the providers the view shows were read from — PRICE_SOURCE_PAGES' host names in
 * the registry's order, joined by the words' list separator (1.14 B6 listOf — ", " in English; host names are no words:
 * never translated, never part of a key). Under All `docs.claude.com, platform.claude.com, developers.openai.com`; under
 * a provider view its own.
 */
export function priceSourcesText(sources: readonly Source[]): string {
  return listOf(SOURCES.filter((s) => sources.includes(s)).flatMap((s) => PRICE_SOURCE_PAGES[s] ?? []))
}

function footnotesFor(vm: ViewModel, cfg: Config): string[] {
  const out: string[] = []
  // 1.7 F1: first, while the view is one provider — it qualifies every figure on the page, as the
  // switch at the top of the dashboard stands above all of them.
  if (vm.provider !== 'all') {
    out.push(t('Showing {0} only — the provider switch at the top of the dashboard; ‘All’ shows every provider.',
      SOURCE_TITLE[vm.provider] ?? vm.provider))
  }
  out.push(t('“Usage” = fresh input + cache write + output; cache reads are listed apart because they outnumber the rest by orders of magnitude.'))
  if (vm.showCost) {
    // The only place the price date is stated. Every view prints these footnotes verbatim, so
    // a second "Prices as of" line anywhere else comes out as the same sentence twice. 1.8: a row
    // read after the table (Claude Opus 5.5) is named with its own check day beside the table's.
    out.push(vm.pricing.later
      ? t('API cost is hypothetical: what this usage would have cost through the provider API. On a subscription you do not pay it. Prices as of {0}; checked later: {1}.',
        vm.pricing.asOf, vm.pricing.later)
      : t('API cost is hypothetical: what this usage would have cost through the provider API. On a subscription you do not pay it. Prices as of {0}.',
        vm.pricing.asOf))
    // 1.11 C2: where those prices were read, beside the days they were checked — host names, printed as text.
    if (vm.pricing.sources !== '') out.push(t('Price sources: {0}.', vm.pricing.sources))
    if (vm.pricing.custom) out.push(t('Costs use your configured rates, not the published list prices.'))
    if (vm.unpricedModels.length > 0) {
      out.push(t('No price on file for: {0} — every cost total is a lower bound.', listOf(vm.unpricedModels)))
    }
    if (vm.familyPriced.length > 0) {
      out.push(t('Priced from a related model (family fallback): {0}.', listOf(vm.familyPriced)))
    }
  }
  // The glyph legend every view prints. `≈` is only explained where it can appear: the
  // QuickPick has no room for the sentence under the table, so the mark it prints beside a
  // window row would otherwise reach that reader with nothing anywhere saying what it means.
  // 1.6 N7: a window's subagent share and the data-quality line's buckets carry the same mark, over
  // spans no totals row need share — a model window of its own reset, the last seven days.
  const approx = vm.totals.some((row) => row.rows.some((r) => r.approx))
    || vm.quotas.some((q) => q.windows.some((w) => w.agentShareParts !== null && w.agentShareParts.total.startsWith('≈')))
    || (vm.dataQuality.agents !== null && vm.dataQuality.agents.buckets.startsWith('≈'))
  out.push(approx
    ? t('~ = estimate · ≈ = lower bound · measured = read from the provider · derived = computed from measured values.')
    : t('~ = estimate · measured = read from the provider · derived = computed from measured values.'))
  out.push(t('Quota percentages come from the provider and cover every client of the account; they cannot be derived from the local token counts.'))
  if (cfg.attribution === 'none') {
    out.push(t('Project and session figures are off (tokenPace.attribution).'))
  }
  return out
}
