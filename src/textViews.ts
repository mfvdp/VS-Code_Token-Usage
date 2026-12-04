// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The two views that need no webview: a QuickPick list and a markdown document.
 *
 * Both read the same `ViewModel` the webview renders, which is the point — in a remote
 * session, a locked-down host or a screen reader, the numbers must be the same numbers, and
 * "same" only survives if it is one derivation and a test that counts the rows.
 *
 * Pure: no vscode. `nativeViews.ts` turns these lists and strings into commands.
 */

import type { AgentTally, AgentTreeVm, AgentWeek, NodeState, RunningItem, TreeNode } from './agentTree'
import { tallySpoken, tallyText } from './agentTreeBuild'
import { rangeArrow } from './bidi'
import { listOf, t } from './i18n'
import { OTHER_PROJECTS, UNATTRIBUTED } from './project'
import { DEFAULT_BAR, estimate, full, renderBar } from './render'
import type { Forecast, Source } from './types'
import { SOURCE_TITLE } from './viewModel'
import type { ViewModel } from './viewModel'

export interface PickItem {
  label: string
  description?: string
  detail?: string
  /** A command the item runs when picked; only our own argument-less commands appear here. */
  command?: string
  args?: unknown[]
  /**
   * A group heading rather than a row: `nativeViews.ts` turns it into a
   * `QuickPickItemKind.Separator`, which carries no command and cannot be selected. A flat
   * list of a hundred rows is a haystack; the headings are what make it a document.
   */
  separator?: boolean
}

/** Wide enough to read a quarter from a half, narrow enough for a QuickPick line. */
const BAR_WIDTH = 10

function bar(percent: number, elapsed: number | null): string {
  return renderBar(percent, {
    ...DEFAULT_BAR, width: BAR_WIDTH, marker: elapsed, markerStyle: elapsed === null ? 'none' : 'marker',
  })
}

/** "1 day" / "5 days" — two whole phrases, because a count governs the noun. */
function dayCount(days: number): string {
  return days === 1 ? t('{0} day', days) : t('{0} days', days)
}

/** A table cell: pipes would split the column, newlines would end the row. */
function cell(s: string | null | undefined): string {
  if (s === null || s === undefined || s === '') return '–'
  // The backslash first: it is the escape character, so a value that already carries
  // one (`a\|b`) would otherwise come out as `a\\|b` — a literal backslash and a live pipe.
  return s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

/**
 * 1.14 Review 2 F9: a cell that holds a project's label — a folder's name as cleanProjectName keeps it may start and end
 * with '_' (`_Caf_` from `éCafé`), which a markdown renderer would read as emphasis: every '_' escaped as well. Only a
 * project's cells; a model id or a figure keeps `cell`'s form.
 */
function projectCell(s: string | null | undefined): string {
  return cell(s).replace(/_/g, '\\_')
}

/**
 * 1.7 P4b: a borrowed string made safe for a Quick Pick line, whose label, description and detail
 * render `$(name)` as a codicon. Codex's app-server error reaches the provider item's detail verbatim
 * (as its `problem`, or inside the failed attempt's sentence), and its plan name the item's
 * description (1.7 P7b), and a `$(alert)` in either must print, not draw an icon: every icon
 * reference gets VS Code's own escape, a backslash in front, which the list renders as the literal
 * text. The pattern is the renderer's (`$(` + a name + an optional `~modifier`
 * + `)`), so a `$(` that would not become an icon keeps its text exactly.
 */
export function noIcons(s: string): string {
  return s.replace(/\$\([A-Za-z0-9-]+(?:~[A-Za-z]+)?\)/g, (m) => `\\${m}`)
}

/**
 * "5 h" alone is ambiguous the moment both providers report a window of that length, and a
 * flat list has no card around a row to say which account it belongs to. The dashboard
 * prefixes the provider for exactly this reason; the fallback views do the same.
 */
function withSource(source: Source, label: string): string {
  const title = SOURCE_TITLE[source]
  if (!title) return label
  return label ? `${title} · ${label}` : title
}

/**
 * 1.7 F1: the provider the dashboard's switch shows, by its title — "Codex" — or null under All
 * (and for a view model from a build without the switch). The text views follow the switch as the
 * page does: the view model is already narrowed, and they name the narrowing once.
 */
export function viewTitle(vm: ViewModel): string | null {
  const view: string | undefined = vm.provider
  if (view === undefined || view === 'all') return null
  return Object.prototype.hasOwnProperty.call(SOURCE_TITLE, view) ? SOURCE_TITLE[view as Source] : null
}

/**
 * 1.7 F1 (§7a Q7): the Claude Code–only parts — Agents and Context window — are left out while the
 * switch shows another provider; `claudeOnly` is the view model's reason, and no view prints a
 * placeholder for them.
 */
function claudeOnlyHidden(vm: ViewModel): boolean {
  return typeof vm.claudeOnly === 'string' && vm.claudeOnly !== ''
}

/**
 * The forecast states in words. No fallback on purpose: an unknown state prints nothing
 * rather than leaking an identifier like "resetsFirst" into a sentence.
 *
 * A function rather than a table: the translation bundle is installed at activation, so a
 * table built at module load would stay English for the whole session.
 */
function forecastWord(state: Forecast['state']): string {
  switch (state) {
    case 'measuring': return t('measuring')
    case 'idle': return t('idle')
    case 'resetsFirst': return t('resets first')
    case 'eta': return t('projected')
    case 'stale': return t('stale')
    case 'full': return t('full')
    default: return ''
  }
}

/** The forecast sentence, or the bare state in words; '' when there is nothing to say. */
function forecastText(f: Forecast): string {
  return f.text || forecastWord(f.state)
}

type WindowVmOf = ViewModel['quotas'][number]['windows'][number]

/**
 * A forecast built on a reading older than the reset is not about the window on screen: a
 * `resetDue` window is "full" only in the cycle that has already ended. The dashboard drops
 * that line for the same reason, and the three views may not disagree about one window.
 */
function trustedForecast(w: WindowVmOf): Forecast | null {
  const f = w.forecast
  if (!f) return null
  return w.display === 'resetDue' && f.state === 'full' ? null : f
}

/**
 * Why a figure carries `≈`. The same sentence the dashboard prints under its totals table —
 * one caveat, worded once, so the two views cannot explain the mark differently. It says
 * "lower bound" rather than "approximate": what is missing from such a row is whole hours
 * of usage, which can only make the figure too small, never too large.
 */
export function approxNote(): string {
  return t('≈ marks a lower bound: the oldest hours of the span are already rolled up into day totals')
}

/** True when the text is one of the segments already printed, compared whole and case-blind. */
function repeats(text: string, said: (string | null | undefined)[]): boolean {
  const want = text.trim().toLowerCase()
  return said.some((s) => typeof s === 'string' && s.trim().toLowerCase() === want)
}

/**
 * The verdict as the views print it: '' while the window is still measuring. A pace that
 * cannot be judged yet is not a fact about the window, and "measuring · window just reset"
 * beside a bar that has barely started said so at length in every view.
 */
function verdictText(w: WindowVmOf): string {
  return w.verdict.measuring ? '' : w.verdict.text
}

/** The forecast sentence the views print: '' while the forecast itself is still measuring. */
function forecastSentence(f: Forecast | null): string {
  return f && f.state !== 'measuring' ? f.text : ''
}

/**
 * The first `n` lines of a window's explanation, or all of them. A payload from a build
 * that predates the field yields nothing rather than a sentence of this view's own.
 */
function explainLines(w: WindowVmOf, n = Infinity): string[] {
  const e = w.explain
  if (!e || !Array.isArray(e.lines)) return []
  return e.lines.filter((l) => typeof l === 'string' && l !== '').slice(0, n)
}

function windowLine(w: WindowVmOf): string {
  const parts = [verdictText(w)].filter(Boolean)
  // `stateText` and `resetLine` arrive already de-duplicated against each other and against
  // the verdict, so appending them cannot repeat a word the line already carries.
  if (w.stateText) parts.push(w.stateText)
  if (w.resetLine) parts.push(w.resetLine)
  const ft = forecastSentence(trustedForecast(w))
  // A forecast that only repeats a segment already on the line ("reset due" beside "reset
  // due") is not a second fact — compared segment for segment, never as a substring, so a
  // real sentence that merely contains one of the words is kept.
  if (ft && !repeats(ft, parts)) parts.push(ft)
  return parts.join(' · ')
}

// ---------------------------------------------------------------------------
// QuickPick
// ---------------------------------------------------------------------------

/**
 * The whole view model as a flat list. Every quota window, every totals row and every KPI
 * gets exactly one item — the parity test counts them against the markdown renderer.
 */
export function quickPickItems(vm: ViewModel): PickItem[] {
  const items: PickItem[] = []
  // A heading is only worth a line when something follows it, so it is held back until the
  // next row actually arrives; a group that turns out to be empty leaves no stray divider.
  let pending: string | null = null
  const add = (i: PickItem): void => {
    if (pending !== null) {
      items.push({ label: pending, separator: true })
      pending = null
    }
    items.push(i)
  }
  const group = (label: string): void => {
    pending = label
  }

  // 1.7 F1 (§7a Q4): while the switch shows one provider the first line names it, so a reader who
  // opened the list from a status-bar item of the other provider sees why its figures are missing.
  const shown = viewTitle(vm)
  add({
    label: t('Open dashboard'),
    // 1.13 (Review 1 F1): a Quick Pick's range the way the words read (bidi.ts rangeArrow); the markdown keeps →.
    description: `${shown !== null ? `${shown} · ` : ''}${vm.range.label} · ${vm.range.from}${rangeArrow()}${vm.range.to}`,
    detail: t('generated {0}', vm.generatedAt),
    command: 'tokenPace.showDashboard',
  })
  // 1.14 §3 A4 rule 10: while a project chip is pressed, the line that says which projects the figures below are of.
  if (vm.projectFilterText) add({ label: vm.projectFilterText })

  group(t('Quota'))
  for (const q of vm.quotas) {
    const meta = [
      // `planText` is the whole fragment, "(as configured)" included: a name from a settings
      // file and a name from the provider must not read the same.
      q.planText,
      q.origin ? t('via {0}', q.origin) : null,
      q.ageText ? t('updated {0}', q.ageText) : null,
      q.stale ? t('stale') : null,
    ].filter(Boolean).join(' · ')
    add({
      label: q.title,
      // 1.7 P7b: the plan name is the provider's own word (for Codex a string of its app-server's),
      // so its icon syntax prints as text, as the detail's does.
      description: noIcons(meta),
      // 1.7 W1: a card with a reading whose last fetch of ours failed says so, in the card's words.
      // 1.7 P4b: either may carry Codex's own error string — its icon syntax prints as text.
      // 1.15 §3 A5 rule 6 (§7a Q15): else, under `auto`/`cache` beside a stale reading, the card's note — and under `auto` its
      // command, the card's button: *Fetch Quota Now*, which asks whether to switch to `poll`.
      // 2.0 §3 B6: a provider without a quota — the card's one sentence.
      detail: q.problem ? noIcons(`⚠ ${q.problem}`)
        : (q.lastFailure ? noIcons(q.lastFailure) : (q.sourceNote ? noIcons(q.sourceNote) : (q.noQuota ?? undefined))),
      command: q.problemAction?.command ?? q.sourceAction?.command,
    })
    for (const w of q.windows) {
      add({
        label: `${w.label} ${bar(w.percent, w.elapsed)} ${w.percentText}`,
        description: windowLine(w),
        // The reset as a clock time, once — a window whose reset has passed says "reset due"
        // in the description already and gets no time here — then why the bar has its colour:
        // the first two lines of the explanation the dashboard shows on hover, because a list
        // without a card has no other place to put them.
        detail: [
          w.resetAbsolute && w.display !== 'resetDue' ? t('reset at {0}', w.resetAbsolute) : null,
          ...explainLines(w, 2),
        ].filter(Boolean).join(' · ') || undefined,
      })
    }
    // 1.8 A5: the Claude card's prompt-cache block, line for line as the card prints it — per cooling
    // or cold session its state (the label) and its cost (the description), then how many more there
    // are. Session names carry only an id's prefix and a time, and the words are ours; the icon escape
    // is there all the same, as for every line of a card.
    if (q.cacheWatch) {
      for (const l of q.cacheWatch.lines) add({ label: noIcons(l.text), description: l.cost ? noIcons(l.cost) : undefined })
      if (q.cacheWatch.moreText) add({ label: noIcons(q.cacheWatch.moreText) })
    }
    // The bridge's prompt-cache line, word for word as the card prints it. Only ever present
    // on the Claude card, only while the status line delivered one, and not for a session the
    // block above lists (1.8 §3.0 b).
    if (q.promptCache) {
      add({
        label: q.promptCache.text,
        description: [q.promptCache.note,
          q.promptCache.ageText ? t('updated {0}', q.promptCache.ageText) : null,
          q.promptCache.fresh ? null : t('stale')].filter(Boolean).join(' · '),
      })
    }
    // 1.8 A6: the Codex card's one line, after its windows.
    if (q.codexCache) add({ label: noIcons(q.codexCache) })
    if (q.extra) {
      add({
        label: t('Extra usage: {0}', q.extra.text),
        description: q.extra.billed ? t('billed') : q.extra.enabled ? t('enabled') : t('off'),
      })
    }
    // The provider reported no window; this is what was counted locally instead. The sentence
    // is the view model's own, word for word in all three views — a second phrasing of "this
    // is not the provider's window" is a second promise.
    if (q.localBlock) add({ label: q.localBlock.text, description: q.title })
    // 2.0 §3 B4 rule 5: the provider's retention sentence, the card's last line.
    if (q.retention) add({ label: q.retention, description: q.title })
  }

  // 1.6 O2: the agents, after the quota as the dashboard has them — the running ones and what
  // the sessions' agents came to. 1.7 F1: not while the switch shows another provider (§7a Q7).
  const claudeParts = !claudeOnlyHidden(vm)
  group(t('Agents'))
  if (claudeParts) for (const row of agentPickLines(vm)) add(row)

  group(t('Summary'))
  for (const s of vm.digest) add({ label: s })

  group(t('Context window'))
  if (claudeParts && vm.context) {
    add({
      label: t('Context window: {0}', vm.context.text),
      description: vm.context.note,
      detail: [
        vm.context.ageText ? t('updated {0}', vm.context.ageText) : null,
        vm.context.fresh ? null : t('stale'),
      ].filter(Boolean).join(' · ') || undefined,
    })
  }

  group(t('Key figures'))
  for (const k of vm.kpis) {
    add({
      label: `${k.label}: ${k.value}`,
      description: k.delta ? [k.delta.glyph, k.delta.text].filter(Boolean).join(' ') : undefined,
      // What the figure is and what it stands on — the same sentence the dashboard shows on
      // hover, because a list without a card has no other place to put it.
      detail: [k.explain.what, k.explain.provenance].filter(Boolean).join(' · '),
    })
  }

  group(t('Tokens'))
  for (const table of vm.totals) {
    for (const r of table.rows) {
      add({
        label: `${table.title} · ${r.label}: ${r.usage}`,
        description: `${t('{0} req', r.requests)} · ${r.cost}${r.costPartial ? ' ⚠' : ''}`,
        detail: t('fresh {0} · write5m {1} · write1h {2} · read {3} · output {4} · reasoning {5} · hit {6} · {7}/req',
          r.freshInput, r.cacheWrite5m, r.cacheWrite1h, r.cacheRead, r.output, r.reasoning,
          r.cacheHit, r.perRequest)
          + (r.incomplete ? ` · ${t('output is a lower bound')}` : ''),
      })
    }
  }

  group(t('Cache'))
  for (const c of vm.cacheEconomy) {
    add({
      label: t('Cache economy {0}: {1}', withSource(c.source, ''), c.hitRate),
      description: t('saved {0} · blended {1}', c.savedUsd, c.blendedPerM),
      detail: c.note + (c.partial ? ` · ${t('some models unpriced')}` : ''),
    })
  }

  group(t('Reset history'))
  for (const r of retroWorthShowing(vm)) {
    add({ label: t('Reset history {0}', withSource(r.source, r.label)), description: r.text })
  }

  group(t('Models'))
  for (const m of vm.models.rows) {
    add({
      label: `${m.model}${m.isSub ? ` ${t('(sub)')}` : ''}: ${m.usageText}`,
      description: t('{0} · {1} of usage · hit {2}', m.costText, m.share, m.cacheHit),
      detail: `${m.price}${m.turnAvg ? ` · ${t('Avg turn time {0}', m.turnAvg)}` : ''}`
        + `${m.turnP90 ? ` · ${t('P90 {0}', m.turnP90)}` : ''}`,
    })
  }
  if (vm.models.hidden > 0) {
    add({
      label: t('{0} more model rows', vm.models.hidden),
      description: t('raise tokenPace.dashboard.modelRows to see them'),
      command: 'tokenPace.openSettings',
    })
  }

  group(t('Records'))
  for (const row of recordLines(vm)) add(row)

  group(t('Tools'))
  for (const row of toolLines(vm)) add(row)

  group(t('Budgets'))
  for (const row of budgetLines(vm)) add(row)

  // 1.14 §3 A4 rule 10 (1.3's parity rule): the page's columns — usage, the cost with its mark, requests, share, the
  // sessions and cache hit, the last activity —, then the sessions' lower-bound words and the folded line.
  group(t('Projects'))
  for (const p of vm.projects.rows) {
    add({
      // 1.15 §3 A3 (R-RLR1-114-quickpick-label): the unattributed key and the folded projects by a whole key of their
      // own ("Project other projects: …" read as a folder of that name) — told apart by the key, never by the label: a
      // folder may be named "other projects" (cleaned `other_projects`).
      label: p.key === UNATTRIBUTED ? t('No project: {0}', p.usage)
        : p.key === OTHER_PROJECTS ? t('Other projects: {0}', p.usage)
          : t('Project {0}: {1}', p.project, p.usage),
      description: [
        p.cost === '–' ? null : `${p.cost}${p.costLowerBound || p.costFamily ? ' ⚠' : ''}`,
        t('{0} req', p.requests),
        t('{0} of usage', p.share),
        t('{0} session(s) · hit {1}', p.sessions, p.cacheHit),
      ].filter(Boolean).join(' · '),
      detail: t('Last activity: {0}', p.lastActive),
    })
  }
  if (vm.projects.rows.length > 0 && vm.projects.note) add({ label: `⚠ ${vm.projects.note}` })
  // 1.14 Review 2 F8 (the text views, the lead): the folded line only while no project chip is pressed — it counts the
  // store's folded projects, not the filtered table's rows; the page does the same.
  if (vm.projects.rows.length > 0 && vm.projects.folded && !vm.projectFilterText) add({ label: vm.projects.folded.text })
  group(t('Sessions'))
  for (const s of vm.sessions.rows) {
    add({
      label: t('Session {0}: {1}', s.session, s.usage),
      description: `${s.project} · ${s.duration} · ${t('{0} req', s.requests)}`,
      detail: [s.models, s.cacheState].filter(Boolean).join(' · '),
    })
  }

  group(t('Data quality'))
  for (const line of dataQualityLines(vm)) add({ label: line })

  group(t('Actions'))
  for (const a of [
    { label: t('Fetch quota now'), command: 'tokenPace.refreshQuota' },
    { label: t('Re-read token history'), command: 'tokenPace.rescan' },
    { label: t('Show log'), command: 'tokenPace.showOutput' },
    { label: t('Open settings'), command: 'tokenPace.openSettings' },
    { label: t('Export CSV…'), command: 'tokenPace.exportCsv' },
    { label: t('Export JSON…'), command: 'tokenPace.exportJson' },
    { label: t('Copy usage summary'), command: 'tokenPace.copySummary' },
  ]) add(a)

  group(t('Notes'))
  for (const f of vm.footnotes) add({ label: f })
  return items
}

/** The running list's entries the Quick Pick names (1.6 O2); the rest are counted in one row under them. */
export const PICK_RUNNING_ITEMS = 5

const TALLY_FIELDS = ['started', 'done', 'failed', 'retried', 'stopped', 'running', 'unknown'] as const

/**
 * What the listed sessions' agents came to together — each session's tally, counted on its whole
 * tree, summed field by field; null when no session has an agent, as a session without one has no
 * tally (never "0 started"). A field that is not a count counts nothing. 1.7 F2: the group of
 * earlier sessions counts with its own tally — the sum of its sessions' — since a closed group
 * ships none of them.
 */
function combinedTally(roots: readonly TreeNode[]): AgentTally | null {
  const sum: AgentTally = { started: 0, done: 0, failed: 0, retried: 0, stopped: 0, running: 0, unknown: 0 }
  for (const r of roots) {
    const x = r.kind === 'session' || r.kind === 'group' ? r.tally : null
    if (!x || typeof x !== 'object') continue
    for (const k of TALLY_FIELDS) {
      const n = x[k]
      if (typeof n === 'number' && Number.isInteger(n) && n > 0) sum[k] += n
    }
  }
  return sum.started > 0 ? sum : null
}

/**
 * 1.7 F2: how many sessions the tree lists — its session roots, and the sessions the group of
 * earlier sessions holds (its `childrenTotal`, which a closed group ships none of).
 */
function listedSessions(roots: readonly TreeNode[]): number {
  let n = 0
  for (const r of roots) {
    if (r.kind === 'session') n++
    else if (r.kind === 'group' && typeof r.childrenTotal === 'number' && Number.isInteger(r.childrenTotal) && r.childrenTotal > 0) n += r.childrenTotal
  }
  return n
}

/**
 * The Agents group of the Quick Pick (1.6 O2), from the same tree and running list the dashboard
 * draws: the first PICK_RUNNING_ITEMS entries of the running list, longest-running first — the
 * name marked `~`, running being inferred; where it sits and why it waits or is a lower bound
 * under it — and one row for the rest; then what the sessions' agents came to, the tally the
 * session rows carry, summed, in glyphs and in words. A run's collector (D4) is one entry for its
 * members and says how many of them run: a `~` in front of its label would mark its count of
 * agents as an estimate, and that count is exact. Without a session the tree's note is the group.
 * No share of a quota window here (lead note on P10b): the agents are their own list. Every row
 * opens the dashboard; none runs anything else.
 */
function agentPickLines(vm: ViewModel): PickItem[] {
  const a = vm.agents
  if (!a || !Array.isArray(a.roots)) return []
  if (a.roots.length === 0) return a.note ? [{ label: a.note }] : []
  const out: PickItem[] = []
  const now = Array.isArray(a.runningNow) ? a.runningNow : []
  const shown = now.slice(0, PICK_RUNNING_ITEMS)
  for (const r of shown) {
    const members = typeof r.running === 'number' && Number.isInteger(r.running) && r.running >= 1 ? r.running : 0
    const label = r.kind === 'noreply'
      ? `${fullName(r)}${members > 0 ? ` (${members === 1 ? t('~1 of them running') : t('~{0} of them running', full(members))})` : ''}`
      : estimate(fullName(r))
    out.push({
      label,
      description: `${r.usage}${r.lowerBound === true ? ' ⚠' : ''}`,
      // 1.6 O4: the agent hook's marker, as the dashboard's row carries it.
      detail: [r.context, r.waiting ? t('waits for a child agent') : null, hookOf(r), r.lowerBoundText].filter(Boolean).join(' · ') || undefined,
      command: 'tokenPace.showDashboard',
    })
  }
  const more = typeof a.runningMore === 'number' && a.runningMore > 0 ? a.runningMore : 0
  const rest = now.length - shown.length + more
  if (rest > 0) out.push({ label: t('and {0} more', full(rest)), command: 'tokenPace.showDashboard' })
  const tally = combinedTally(a.roots)
  if (tally) {
    // Every session the tree has, or — past MAX_ROOTS — the ones it lists, and the row says so:
    // the older sessions' agents are in no tally the view model carries. The span leads the row
    // (1.6 P16, §7c Wave D): as a ' · last 7 days' tail it read as one more part of the tally,
    // whose parts the same separator joins. 1.7 F2: the sessions listed are the active roots and
    // the ones the group of earlier sessions holds.
    const omitted = typeof a.omittedRoots === 'number' && a.omittedRoots > 0 ? a.omittedRoots : 0
    out.push({
      label: omitted === 0
        ? t('Last 7 days: {0}', tallyText(tally))
        : t('{0} · the {1} most recent sessions of the last 7 days', tallyText(tally), full(listedSessions(a.roots))),
      description: omitted > 0 ? t('{0} older session(s) not counted.', full(omitted)) : undefined,
      detail: tallySpoken(tally),
      command: 'tokenPace.showDashboard',
    })
  }
  return out
}

/**
 * The Records section as flat rows.
 *
 * The two day records are always stated, with a dash where there is none: "no peak day" is a
 * fact about the range, and leaving the row out would look like a rendering that forgot it.
 * The three tables are as long as `dashboard.topN` allows and no longer.
 *
 * 1.11 B6: then the four tables of 1.11 — one item per row, a whole key naming the table, the row and
 * its main figure, the other figures in the description (`⚠ lower bound` where one is a floor) — and
 * every note as an item of its own. While the history is being read (B4) the one sentence is all.
 */
function recordLines(vm: ViewModel): PickItem[] {
  const r = vm.records
  const out: PickItem[] = []
  if (r.reading) return [{ label: r.reading }]
  out.push({
    label: t('Record peak day: {0}', r.peakDay ? `${r.peakDay.day} — ${r.peakDay.usage}` : '–'),
    description: r.peakDay && r.peakDay.cost !== '–'
      ? `${r.peakDay.cost}${r.peakDay.costPartial ? ' ⚠' : ''}`
      : undefined,
  })
  out.push({
    label: t('Record streak: {0}', r.streak ? dayCount(r.streak.days) : '–'),
    description: r.streak ? `${r.streak.from}${rangeArrow()}${r.streak.to}` : undefined,
  })
  // The heading is passed in whole, never assembled from "Top" plus a noun: a language that
  // inflects the noun after "Top" cannot be served by a phrase glued together here.
  const table = (label: (row: string, usage: string, projectKey: string | undefined) => string,
    rows: ViewModel['records']['topModels']): void => {
    for (const e of rows) {
      out.push({
        label: label(e.label, e.usage, e.projectKey),
        description: [t('{0} of usage', e.share), e.cost === '–' ? null : e.cost].filter(Boolean).join(' · '),
        detail: e.detail ?? undefined,
      })
    }
  }
  table((row, usage) => t('Top model {0}: {1}', row, usage), r.topModels)
  // 1.15 §3 A3 rule 2: the two special top projects by `RecordEntry.projectKey`, as the Projects rows above.
  table((row, usage, key) => (key === UNATTRIBUTED ? t('Top project — no project: {0}', usage)
    : key === OTHER_PROJECTS ? t('Top project — other projects: {0}', usage)
      : t('Top project {0}: {1}', row, usage)), r.topProjects)
  table((row, usage) => t('Top session {0}: {1}', row, usage), r.topSessions)
  if (!r.attributionOn) {
    out.push({ label: t('Top projects and sessions need tokenPace.attribution'), command: 'tokenPace.openSettings' })
  }
  // The other figures of a row — a dash is no figure, and a line of dashes says nothing —, then the mark
  // of a floor in words: a flat list has no legend beside it.
  const rest = (figures: Array<string | null>, floor: boolean): string =>
    [...figures.filter((f) => f !== '–'), floor ? `⚠ ${t('lower bound')}` : null].filter(Boolean).join(' · ')
  for (const d of r.costDays) {
    out.push({ label: t('Most expensive day {0}: {1}', d.day, d.cost), description: rest([d.usage], d.floor) })
  }
  for (const s of r.longestSessions) {
    out.push({ label: t('Longest session {0}: {1}', s.name, s.time), description: rest([s.usage, s.start], false) })
  }
  for (const s of r.largestSessions) {
    out.push({ label: t('Largest session {0}: {1}', s.name, s.usage), description: rest([s.time, s.start], false) })
  }
  for (const h of r.cacheHours) {
    out.push({
      label: t('Most cache written {0}: {1}', h.hour, h.written),
      // The 1-hour part says what it is: a bare second token figure beside the first would read as a total.
      description: rest([h.written1h === '–' ? null : t('of it 1 h: {0}', h.written1h), h.cost, h.models], h.floor),
    })
  }
  for (const n of [r.note, r.sessionNote, ...r.recordNotes]) if (n) out.push({ label: n })
  return out
}

/**
 * The tool table as flat rows.
 *
 * The notes travel with the rows rather than only with the table: in a flat list the sentence
 * that says since when tool calls are counted is the only thing between an empty table and
 * the impression that no tool was ever used.
 */
function toolLines(vm: ViewModel): PickItem[] {
  const tools = vm.tools
  const out: PickItem[] = []
  for (const r of tools.rows) {
    out.push({
      label: t('Tool {0}: {1}', r.name, r.callsText),
      description: t('{0} of calls · {1}', r.share, r.models),
      detail: r.sources || undefined,
    })
  }
  if (tools.hidden > 0) {
    out.push({
      label: t('{0} more tool row(s)', tools.hidden),
      description: t('raise tokenPace.dashboard.topN to see them'),
      command: 'tokenPace.openSettings',
    })
  }
  for (const n of tools.notes) out.push({ label: n })
  return out
}

/**
 * The budgets as flat rows.
 *
 * The label is `row.text` and nothing else — the same sentence the dashboard card and the
 * markdown table are built from, so a budget cannot read one way here and another there. The
 * period bounds sit in the description because a share without its period is a number
 * without a question.
 */
function budgetLines(vm: ViewModel): PickItem[] {
  return vm.budgets.map((b) => ({
    label: b.text,
    description: [
      `${b.from}${rangeArrow()}${b.last}`,
      // A lower bound, said the way every other lower bound in this extension is said.
      b.partial ? `⚠ ${t('lower bound')}` : null,
      b.over ? t('over budget') : null,
    ].filter(Boolean).join(' · '),
    detail: b.projectionBasis ?? undefined,
  }))
}

/**
 * The reset history, unless every window is still waiting for its first complete cycle.
 *
 * One "not enough data yet" row is a fact worth stating; four of them in a row are a wall
 * that pushes the figures below it out of view, and they say nothing the first one did not.
 * The markdown document keeps them all — it is read by scrolling, not by filtering.
 */
function retroWorthShowing(vm: ViewModel): ViewModel['retro'] {
  // Asked of the retrospective itself, not of the sentence it produced: `text` is translated,
  // and a search for the English words would keep every row in every other language.
  const known = vm.retro.some((r) => r.retro.enough)
  return known ? vm.retro : []
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

function dataQualityLines(vm: ViewModel): string[] {
  const d = vm.dataQuality
  const out: string[] = [
    t('Roots: {0} · {1} file(s)', d.roots.length > 0 ? listOf(d.roots) : t('none'), d.files),
    t('Coverage: {0} → {1} · {2} hour / {3} day / {4} month buckets · snapshot {5} KB',
      d.oldestDay ?? '–', d.newestDay ?? '–', d.buckets.hour, d.buckets.day, d.buckets.month,
      Math.round(d.snapshotBytes / 1024)),
    t('Lower bound share: {0}', d.lowerBoundShare)
    + (d.unpricedModels.length > 0 ? ` · ${t('unpriced: {0}', listOf(d.unpricedModels))}` : '')
    + (d.familyPriced.length > 0 ? ` · ${t('family-priced: {0}', listOf(d.familyPriced))}` : ''),
    t('Retention: {0} d hourly · {1} d daily · {2} d quota history',
      d.retention.hourDays, d.retention.days, d.retention.historyDays),
    t('Quota history: {0} samples · {1} KB · oldest {2}',
      d.history.samples, Math.round(d.history.bytes / 1024), d.history.oldest ?? '–'),
    t('Consent: {0} · {1} · attribution {2} · v{3}', d.consent, d.leader, d.attribution, d.version),
  ]
  // 1.14 §3 A3 rule 1: the projects folded into other projects, said where the machine's figures are.
  if (d.projectsFolded) out.push(d.projectsFolded)
  // 2.0 §3 B4 rule 5, B10: the providers' retention sentences and what the Gemini CLI reader set aside.
  out.push(...d.notes)
  // 1.6 N7: the subagent tokens of the last seven days counted two ways — after the lower-bound
  // line, where the dashboard's list has them — and the note on why the two differ, a line of its own.
  if (d.agents) {
    out.splice(3, 0,
      `${t('Agent entries, last 7 days')}: ${d.agents.records} · ${t('Subagent tokens in the hour buckets, last 7 days')}: ${d.agents.buckets}`,
      d.agents.note)
  }
  for (const q of d.quota) {
    const cands = q.candidates.length > 0
      ? q.candidates.map((c) => `${c.id} ${c.ok ? `${c.ageSec === null ? t('ok') : t('{0} min', Math.round(c.ageSec / 60))}` : (c.problem ?? t('unavailable'))}`).join(' · ')
      : t('no source answered')
    out.push(t('Quota sources {0}: {1}', q.source, cands))
    if (q.drift.length > 0) out.push(t('Unrendered fields {0}: {1}', q.source, listOf(q.drift)))
  }
  for (const c of d.calibration) out.push(t('Calibration {0} {1}: {2}', c.source, c.windowId, c.text))
  if (d.bridge) out.push(t('Status line: {0}', d.bridge))
  return out
}

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------

/**
 * A tree node's state in words, capitalised as the list prints it. A function, like the
 * other word tables here: the bundle is installed at activation.
 */
function agentStateWord(state: NodeState): string {
  switch (state) {
    case 'running': return t('Running')
    case 'done': return t('Done')
    case 'failed': return t('Failed')
    case 'stopped': return t('Stopped')
    case 'unknown': return t('Unknown')
    case 'active': return t('Active')
    case 'idle': return t('Idle')
    default: return ''
  }
}

/**
 * 1.6 O4: the agent hook's marker of a node or a running item — "waiting for approval" — or null:
 * the view model's words, printed where the dashboard's row carries them.
 */
function hookOf(n: { hookWait?: string | null }): string | null {
  return typeof n.hookWait === 'string' && n.hookWait !== '' ? n.hookWait : null
}

/**
 * The name a markdown line gives a node (1.6 N6): its `fullLabel`, the whole model id — the page's
 * row shortens it ("opus-5"), a document keeps it — or its label, from a view model without one.
 */
function fullName(n: { label: string; fullLabel?: string }): string {
  return typeof n.fullLabel === 'string' && n.fullLabel !== '' ? n.fullLabel : n.label
}

/**
 * "[~Running] Explore · claude-opus-5 · 94f3 · 12.3K · 4 min 05 s". An inferred state carries
 * the estimate mark, a recorded one does not — the same distinction the dashboard draws — and
 * a usage whose output is a lower bound carries ⚠. A session names its two figures, as its
 * dashboard row does — "own 12.0M · agents 137.4M · 22 d 11 h": what its own transcript used
 * and what its agents of the last seven days used, never added, then its span; a session
 * without agents has no agents figure. An attempt the workflow journal superseded (1.6 D7) —
 * a row the dashboard dims — says so at the end: "(superseded by a later attempt)". A node
 * with agents below it — a session, a run, an agent that launched others — carries their tally
 * after its name, in brackets so its counts do not run into the figures (1.6 N1):
 * "[~Running] Workflow run Tue 11:50 · cfe7718d (6 started · 2 ✓ · 1 ✕ · 2 ↻ · ~1 ●) · 1.2M · 4 min 10 s".
 * The names are the tree's (N6), the id plain where the page dims it. The agent hook's marker
 * (1.6 O4) follows the usage where the view model sends one: "… · 12.3K · waiting for approval ·
 * 4 min 05 s".
 * The document prints every node, so an agent's tally stands beside its children's lines, as
 * a session's and a run's do.
 */
function agentNodeLine(n: TreeNode): string {
  const tally = typeof n.tallyText === 'string' && n.tallyText !== '' ? ` (${cell(n.tallyText)})` : ''
  // 1.7 F2: the group of earlier sessions is a container, not a thing with a state: its words and
  // what its sessions' agents came to — "Earlier sessions (12) (40 started · 31 ✓ · 3 ✕ · 6 ↻)" —
  // without a [state] and without figures; its sessions follow one level in.
  if (n.kind === 'group') return `${cell(fullName(n))}${tally}`
  const word = agentStateWord(n.state)
  const state = n.derived ? estimate(word) : word
  const name = (n.sub ? `${cell(fullName(n))} — ${cell(n.sub)}` : cell(fullName(n))) + tally
  const mark = n.lowerBound ? ' ⚠' : ''
  // 1.6 O4: the agent hook's marker after the usage, where the dashboard's row has it.
  const hook = hookOf(n)
  const wait = hook !== null ? ` · ${cell(hook)}` : ''
  if (n.kind === 'session') {
    const agents = typeof n.usageAgents === 'string' && n.usageAgents !== ''
      ? ` · ${t('agents {0}', cell(n.usageAgents))}` : ''
    return `[${state}] ${name} · ${t('own {0}', cell(n.usage))}${mark}${agents}${wait} · ${cell(n.duration)}`
  }
  const superseded = n.superseded === true ? ` (${t('superseded by a later attempt')})` : ''
  return `[${state}] ${name} · ${cell(n.usage)}${mark}${wait} · ${cell(n.duration)}${superseded}`
}

/**
 * "[~Running] Explore · claude-opus-5 · a94f · Session 9d0eb37a · Workflow run cfe7718d · 12.3K ⚠"
 * — a running agent, where it sits and what it used. Running is inferred, and the line says so
 * as the tree's lines do; a usage that is a lower bound carries ⚠ as there; "(waiting)" when
 * it runs only because an agent below it does. For an agent of a session the tree does not
 * list, this line is all the document says of it. A run's collector (1.6 D4) is one line for
 * all of its agents without a counted reply, and says how many of them run:
 * "[~Running] 263 agent(s) without a counted reply · Session 0133faf9 · Workflow run 7e21c0de · – (~10 of them running)".
 * The agent hook's marker (1.6 O4) closes the line of an agent it says waits: "… · 12.3K · waiting for approval".
 */
function runningLine(r: RunningItem): string {
  const members = r.kind === 'noreply' && typeof r.running === 'number' && Number.isInteger(r.running) && r.running >= 1
    ? ` (${r.running === 1 ? t('~1 of them running') : t('~{0} of them running', full(r.running))})` : ''
  const hook = hookOf(r)
  return `- [${estimate(t('Running'))}] ${cell(fullName(r))} · ${cell(r.context)} · ${cell(r.usage)}`
    + `${r.lowerBound === true ? ' ⚠' : ''}${r.waiting ? ` ${t('(waiting)')}` : ''}${hook !== null ? ` · ${cell(hook)}` : ''}${members}`
}

/**
 * The running list, before the tree as on the dashboard: every running agent and launch the
 * view model listed, and how many it left out — or the one line that says nothing runs. A view
 * model without the list (an older build's) prints no list and makes no claim either way.
 */
function runningLines(a: ViewModel['agents']): string[] {
  if (!Array.isArray(a.runningNow)) return []
  const more = typeof a.runningMore === 'number' && a.runningMore > 0 ? a.runningMore : 0
  if (a.runningNow.length === 0 && more === 0) return [`_${t('No agent is running.')}_`, '']
  const L: string[] = [`### ${t('Running now')}`, '']
  for (const r of a.runningNow) L.push(runningLine(r))
  if (a.runningNow.length > 0) L.push('')
  if (more > 0) L.push(`_${t('and {0} more', more)}_`, '')
  return L
}

/**
 * 1.6 L3: where the agent tokens of the last seven days went, while the dashboard has the block
 * open — after the running list, before the tree, as the page has it: the table by type and model
 * (the model's whole id, as every line of the document writes it), a row of all agents, the line
 * for the combinations it leaves out, then the largest agents, one line each — `[Done] Explore ·
 * claude-opus-5 · 94f3 · Session 9d0eb37a · 1.2M · 34 %`, a cost behind them while costs are shown.
 * The cost column only then, too: without `tokenPace.showCost` the block names no amount. A view
 * model without the block prints nothing of it.
 */
function weekLines(w: AgentWeek | null | undefined): string[] {
  if (!w || !Array.isArray(w.rows)) return []
  const L: string[] = [`### ${t('Last 7 days · where the agent tokens went')}`, '']
  if (w.rows.length === 0) return [...L, `_${t('No agent of the last 7 days has a counted request.')}_`, '']
  const cost = typeof w.totalCost === 'string'
  L.push(cost ? t('| Type · model | Agents | Usage | Share | Median per agent | ~Cost |') : t('| Type · model | Agents | Usage | Share | Median per agent |'))
  L.push(cost ? '|---|---|---|---|---|---|' : '|---|---|---|---|---|')
  const costCell = (v: string | null): string => (cost ? ` ${cell(v)} |` : '')
  for (const r of w.rows) {
    L.push(`| ${cell(`${r.type} · ${r.model}`)} | ${full(r.agents)} | ${cell(r.usage)} | ${cell(r.share)} | ${cell(r.median)} |${costCell(r.cost)}`)
  }
  // Every agent of the block together; a share of the whole and a median of one agent's are no
  // figures of the whole, and their cells stay empty.
  L.push(`| ${cell(t('All agents'))} | ${full(w.agents)} | ${cell(w.total)} |  |  |${costCell(w.totalCost)}`)
  L.push('')
  if (w.other) L.push(`_${cell(w.other)}_`, '')
  if (Array.isArray(w.top) && w.top.length > 0) {
    L.push(`#### ${w.top.length === 1 ? t('The largest agent') : t('The {0} largest agents', w.top.length)}`, '')
    for (const x of w.top) {
      const word = agentStateWord(x.state)
      const state = x.derived ? estimate(word) : word
      L.push(`- [${state}] ${cell(fullName(x))} · ${cell(x.context)} · ${cell(x.usage)} · ${cell(x.share)}`
        + (typeof x.cost === 'string' ? ` · ${cell(x.cost)}` : ''))
    }
    L.push('')
  }
  return L
}

/**
 * The Agents section: the running list, then the same tree as the dashboard, as an indented
 * list — every node, whatever the dashboard has open: the tree built for the document (1.6 D3,
 * `text` mode), which opens every node and gives each at most fifty children, the rest said in
 * one line under them — `… 377 more` — and the open node's details as a table. Without that tree
 * the page's is printed, which carries only what the dashboard has open. The tree has a heading
 * of its own after the running list: two lists one after the other are one list to a markdown
 * renderer. A view model without a built tree prints nothing — no tree is not the same
 * statement as an empty one, and only the builder's note may say "none".
 */
function agentLines(vm: ViewModel, textTree?: AgentTreeVm | null): string[] {
  const a = textTree ?? vm.agents
  if (!a || !Array.isArray(a.roots)) return []
  if (a.roots.length === 0 && !a.note) return []
  const L: string[] = [`## ${t('Agents')}`, '']
  if (a.roots.length === 0) {
    L.push(`_${a.note}_`, '')
    return L
  }
  const running = runningLines(a)
  // 1.6 L3: the 7-day block, while the dashboard has it open, between the running list and the tree.
  const week = weekLines(a.week)
  if (running.length > 0 || week.length > 0) L.push(...running, ...week, `### ${t('Sessions and agents')}`, '')
  // The ⚠ is explained wherever a line carries it: a running line too, which may be the only
  // line an agent has — its session not listed, or its node past its group's fifty.
  let lower = Array.isArray(a.runningNow) && a.runningNow.some((r) => r.lowerBound === true)
  const walk = (n: TreeNode, depth: number): void => {
    lower = lower || n.lowerBound
    L.push(`${'  '.repeat(depth)}- ${agentNodeLine(n)}`)
    for (const c of Array.isArray(n.children) ? n.children : []) walk(c, depth + 1)
    // The children the tree left out, where it left some: one line at their depth, as many as
    // it did not print.
    const more = typeof n.childrenMore === 'number' && n.childrenMore > 0 ? n.childrenMore : 0
    if (more > 0) L.push(`${'  '.repeat(depth + 1)}- ${t('… {0} more', full(more))}`)
  }
  for (const r of a.roots) walk(r, 0)
  L.push('')
  const notes: string[] = []
  if (a.omittedRoots > 0) notes.push(t('{0} older session(s) not listed.', a.omittedRoots))
  // 1.6 D10: once, at the end, in the words the details' Output note and the row's mark use.
  if (lower) notes.push(t('⚠ marks a lower bound: some replies were never marked finished, and only the output written up to then is counted.'))
  if (a.note) notes.push(a.note)
  for (const n of notes) L.push(`_${n}_`, '')
  const d = a.selected
  if (d) {
    L.push(`### ${cell(d.title)}`, '')
    L.push(t('| Detail | Value |'))
    L.push('|---|---|')
    // The state first, with the sentence that says what it rests on; then the node's one-line
    // overview (1.6 L2) where it has one. A bar row — the token mix — is its words here.
    L.push(`| ${cell(t('State'))} | ${cell(d.stateText)} |`)
    if (typeof d.overview === 'string' && d.overview !== '') L.push(`| ${cell(t('Summary'))} | ${cell(d.overview)} |`)
    for (const r of d.rows) {
      L.push(`| ${cell(r.label)} | ${cell(r.value)}${r.note ? ` · ${cell(r.note)}` : ''} |`)
    }
    L.push('')
  }
  return L
}

/**
 * The Records section of the markdown document: the two day records, the three top tables, then (1.11 B6)
 * the four tables of 1.11 — each under one whole header key, a figure that is a floor marked ⚠ as the peak
 * day's is — and every note in italics. A table without a row is left out; its line is among the notes.
 */
function markdownRecords(L: string[], rec: ViewModel['records']): void {
  L.push(t('Peak day: {0}', rec.peakDay ? `${rec.peakDay.day} — ${rec.peakDay.usage}` : '–')
    + (rec.peakDay && rec.peakDay.cost !== '–'
      ? ` · ${rec.peakDay.cost}${rec.peakDay.costPartial ? ' ⚠' : ''}` : ''))
  L.push('')
  L.push(t('Longest streak: {0}',
    rec.streak ? `${dayCount(rec.streak.days)} · ${rec.streak.from} → ${rec.streak.to}` : '–'))
  L.push('')
  // One key per header row: "Top model" and "Top project" are not the same word with a noun
  // swapped in every language, and a row assembled from parts could not be reordered.
  for (const [header, rows] of [
    [t('| Top model | Detail | Usage | Share | API cost |'), rec.topModels],
    [t('| Top project | Detail | Usage | Share | API cost |'), rec.topProjects],
    [t('| Top session | Detail | Usage | Share | API cost |'), rec.topSessions],
  ] as const) {
    if (rows.length === 0) continue
    L.push(header)
    L.push('|---|---|---|---|---|')
    for (const e of rows) {
      // 1.14 Review 2 F9: a top project's label and a top session's project (its detail) are project cells.
      const label = e.projectKey !== undefined ? projectCell(e.label) : cell(e.label)
      const detail = e.detailProjectKey !== undefined ? projectCell(e.detail) : cell(e.detail)
      L.push(`| ${label} | ${detail} | ${cell(e.usage)} | ${cell(e.share)} | ${cell(e.cost)} |`)
    }
    L.push('')
  }
  if (!rec.attributionOn) L.push(`_${t('Top projects and sessions need `tokenPace.attribution`.')}_`, '')
  const marked = (figure: string, floor: boolean): string => (floor ? `${figure} ⚠` : figure)
  const table = (header: string, separator: string, rows: string[][]): void => {
    if (rows.length === 0) return
    L.push(header, separator)
    for (const r of rows) L.push(`| ${r.map(cell).join(' | ')} |`)
    L.push('')
  }
  table(t('| Most expensive day | API cost | Usage |'), '|---|---|---|',
    rec.costDays.map((d) => [d.day, marked(d.cost, d.floor), d.usage]))
  table(t('| Longest session | Time | Usage | Started |'), '|---|---|---|---|',
    rec.longestSessions.map((s) => [s.name, s.time, s.usage, s.start]))
  table(t('| Largest session | Usage | Time | Started |'), '|---|---|---|---|',
    rec.largestSessions.map((s) => [s.name, s.usage, s.time, s.start]))
  table(t('| Hour | Cache written | Of it 1 h | API cost | Models |'), '|---|---|---|---|---|',
    rec.cacheHours.map((h) => [h.hour, h.written, h.written1h, marked(h.cost, h.floor), h.models]))
  for (const n of [rec.note, rec.sessionNote, ...rec.recordNotes]) if (n) L.push(`_${n}_`, '')
}

/**
 * 1.14 §3 A4 rule 10: the Projects table of the markdown document — the page's columns, the cost always (a dash with
 * costs off, as every table of the document), the sessions' lower-bound line and the folded line under it; nothing while
 * attribution is off or the range holds no project. §3 A6 rule 3 (1.14 P7): *Copy Usage Summary* prints the same lines
 * (exporter.ts `toMarkdownSummary`), so the clipboard and the document cannot tell a project's figures differently.
 */
export function projectsTableLines(vm: ViewModel): string[] {
  if (!vm.projects.enabled || vm.projects.rows.length === 0) return []
  const L: string[] = []
  L.push(`## ${t('Projects')}`, '')
  L.push(t('| Project | Usage | API cost | Requests | Cache hit | Share | Sessions | Last activity |'))
  L.push('|---|---|---|---|---|---|---|---|')
  for (const p of vm.projects.rows) {
    L.push(`| ${projectCell(p.project)} | ${cell(p.usage)} | ${cell(p.cost)}${p.costLowerBound || p.costFamily ? ' ⚠' : ''} | `
      + `${cell(p.requests)} | ${cell(p.cacheHit)} | ${cell(p.share)} | ${cell(p.sessions)} | ${cell(p.lastActive)} |`)
  }
  L.push('')
  if (vm.projects.note) L.push(`_⚠ ${vm.projects.note}_`, '')
  // 1.14 Review 2 F8 (the lead): no folded line while a project filter is on — the page does the same.
  if (vm.projects.folded && !vm.projectFilterText) L.push(`_${vm.projects.folded.text}_`, '')
  return L
}

/**
 * The read-only `tokenpace:/usage.md` document — the same figures as tables. `textTree` is the
 * agent tree with every node open (1.6 D3), built for the document; without it the Agents
 * section prints the view model's, which holds what the dashboard has open.
 */
export function markdownDocument(vm: ViewModel, textTree?: AgentTreeVm | null): string {
  const L: string[] = []
  L.push(`# ${t('Token Pace — usage')}`)
  L.push('')
  // 1.7 F1: the range line ends with the provider the switch shows, while it shows one.
  const shown = viewTitle(vm)
  L.push(`*${vm.range.label} · ${vm.range.from} → ${vm.range.to} · ${t('generated {0}', vm.generatedAt)}`
    + `${shown !== null ? ` · ${t('{0} only', shown)}` : ''}*`)
  // 1.14 §3 A4 rule 10: the project filter, one line under the range's.
  if (vm.projectFilterText) L.push('', `*${vm.projectFilterText}*`)
  if (vm.preview) L.push('', `> **${t('Preview data — not a reading.')}**`)
  L.push('')

  if (vm.firstRun) {
    L.push(`## ${t('First run')}`, '', vm.firstRun.text, '')
  }

  L.push(`## ${t('Quota')}`, '')
  // 2.0 §3 B6: a card without a quota is no reading — the line stands while no provider with a quota has a card.
  // 2.0 fix pass (rw): and under the page's rule (noReadingYet): with no card at all, or under All — never above the
  // card of the one provider the view shows when that provider keeps no quota (the Gemini CLI view).
  if (!vm.quotas.some((q) => q.noQuota === null) && (!vm.quotas.length || !vm.provider || vm.provider === 'all')) {
    L.push(`_${t('No quota reading.')}_`, '')
  }
  for (const q of vm.quotas) {
    const meta = [
      q.planText,
      q.origin ? t('via {0}', q.origin) : null,
      q.ageText ? t('updated {0}', q.ageText) : null,
      q.stale ? `⚠ ${t('stale')}` : null,
    ].filter(Boolean).join(' · ')
    L.push(`### ${q.title}${meta ? ` — ${meta}` : ''}`)
    L.push('')
    // 1.7 W1: under the heading, as the card has it under its header — the sentence, in italics.
    if (q.lastFailure) L.push(`_${cell(q.lastFailure)}_`, '')
    // 1.15 §3 A5 rule 6: the card's note beside a stale reading under `auto`/`cache`, in the same place and tone.
    if (q.sourceNote) L.push(`_${cell(q.sourceNote)}_`, '')
    // 2.0 §3 B6: a provider without a quota — the card's one sentence, where a reading's lines would start.
    if (q.noQuota) L.push(`_${cell(q.noQuota)}_`, '')
    if (q.problem) {
      L.push(`> ⚠ ${q.problem}${q.problemAction ? ` — ${q.problemAction.label}` : ''}`)
      L.push('')
    }
    if (q.windows.length > 0) {
      L.push(t('| Window | Used | Elapsed | Pace | Resets | Forecast |'))
      L.push('|---|---|---|---|---|---|')
      for (const w of q.windows) {
        const f = trustedForecast(w)
        // Same rule as the QuickPick line: the Forecast column stays empty when it would only
        // repeat the Resets or Pace column of the same row, and a forecast still measuring
        // has no sentence to print at all.
        const ft = f && f.state !== 'measuring' ? forecastText(f) : ''
        const verdict = verdictText(w)
        const forecastCell = repeats(ft, [w.reset, w.stateText, verdict]) ? '' : ft
        L.push(`| ${cell(w.label)} | \`${bar(w.percent, w.elapsed)}\` ${cell(w.percentText)} | `
          + `${w.elapsed === null ? '–' : `${Math.round(w.elapsed)} %`} | `
          + `${cell([verdict, w.stateText].filter(Boolean).join(' · '))} | `
          + `${cell(w.reset)} | ${cell(forecastCell)} |`)
      }
      L.push('')
      // 1.6 N7: under the table, the subagent share of what this machine counted over each
      // window — the card's dim line, named by its window, in the table's order. Tokens, never
      // quota points: the figures are the view model's, `≈` included.
      const shares = q.windows.filter((w) => w.agentShareParts)
      for (const w of shares) {
        const p = w.agentShareParts as NonNullable<typeof w.agentShareParts>
        L.push(`- ${cell(t('{0}: subagents {1} of {2} counted here ({3})', w.label, p.sub, p.total, p.share))}`)
      }
      if (shares.length > 0) L.push('')
      // Why each bar has its colour, one line per window in the table's order: the dashboard
      // shows this on hover, and a document read without one needs it in the text.
      for (const w of q.windows) {
        const lines = explainLines(w)
        if (lines.length === 0) continue
        L.push(`- **${cell(w.label)}** — ${cell(w.explain.title)}: ${lines.map(cell).join(' ')}`)
      }
      if (q.windows.some((w) => explainLines(w).length > 0)) L.push('')
    }
    // 1.8 A5: every watched session of the Claude card — warm ones too, the document has the room —
    // one list item each: the state line, and its cost line under it; then how many cooling or cold
    // ones the list leaves out. 1.8 B2: today's keep-warm accounting under the list, as on the card;
    // the card's keep-warm notes stay the card's — a moment of this window, not a line of a document.
    if (q.cacheWatch && q.cacheWatch.all.length > 0) {
      for (const l of q.cacheWatch.all) {
        L.push(`- ${cell(l.text)}`)
        if (l.cost) L.push(`  ${cell(l.cost)}`)
      }
      if (q.cacheWatch.allMoreText) L.push(`- ${cell(q.cacheWatch.allMoreText)}`)
      L.push('')
    }
    if (q.cacheWatch && q.cacheWatch.keepWarm && q.cacheWatch.keepWarm.today) L.push(cell(q.cacheWatch.keepWarm.today), '')
    // 1.8 A6: the Codex card's one line, where the Claude card has its prompt-cache lines.
    if (q.codexCache) L.push(cell(q.codexCache), '')
    // The bridge's prompt-cache line, under the windows it was read beside — the same words
    // as the card, qualified once as the session's rather than the account's. Not for a session
    // the list above already holds (1.8 §3.0 b): one line per session.
    if (q.promptCache && q.promptCache.watched !== true) {
      const seen = [q.promptCache.ageText ? t('updated {0}', q.promptCache.ageText) : null,
        q.promptCache.fresh ? null : `⚠ ${t('stale')}`].filter(Boolean).join(' · ')
      L.push(`${cell(q.promptCache.text)} — ${q.promptCache.note}${seen ? ` · ${cell(seen)}` : ''}`, '')
    }
    if (q.extra) {
      L.push(t('Extra usage: {0} ({1})', cell(q.extra.text),
        q.extra.billed ? t('billed') : q.extra.enabled ? t('enabled') : t('off')), '')
    }
    if (q.localBlock) L.push(q.localBlock.text, '')
    // 2.0 §3 B4 rule 5: the provider's retention sentence, after the local estimate as on the card.
    if (q.retention) L.push(cell(q.retention), '')
    // 2.0 §3 B6: a card without a quota has no reading whose freshness a line could state.
    const f = q.freshness
    if (!q.noQuota) {
      L.push(t('Freshness — last check {0} · last data {1} · last local event {2} · next refresh {3} · snapshot {4}',
        cell(f.lastCheck), cell(f.lastData), cell(f.lastEvent), cell(f.nextRefresh), cell(f.snapshotAge)))
    }
    // The one reader of `usagePageUrl` since the card stopped printing it — the same URL the
    // tooltip links from the provider name, null when `tokenPace.usagePageLinks` is off.
    if (q.usagePageUrl) L.push(t('Official page: {0}', q.usagePageUrl))
    L.push('')
  }

  // Where the dashboard has it: directly after the quota cards. 1.7 F1: not while the switch shows
  // another provider — the section is left out, as the page leaves it out (§7a Q7).
  const claudeParts = !claudeOnlyHidden(vm)
  if (claudeParts) L.push(...agentLines(vm, textTree))

  if (vm.digest.length > 0) {
    L.push(`## ${t('Summary')}`, '')
    for (const s of vm.digest) L.push(`- ${s}`)
    L.push('')
  }

  if (claudeParts && vm.context) {
    L.push(`## ${t('Context window')}`, '')
    L.push(`${vm.context.text} — ${vm.context.note}`
      + (vm.context.ageText ? ` · ${t('updated {0}', vm.context.ageText)}` : '')
      + (vm.context.fresh ? '' : ` · ⚠ ${t('stale')}`))
    L.push('')
  }

  L.push(`## ${t('Key figures')}`, '')
  L.push(t('| Figure | Value | Change | Basis |'))
  L.push('|---|---|---|---|')
  for (const k of vm.kpis) {
    L.push(`| ${cell(k.label)} | ${cell(k.value)} | ${k.delta ? cell([k.delta.glyph, k.delta.text].filter(Boolean).join(' ')) : '–'} | `
      + `${cell([k.note, k.provenance].filter(Boolean).join(' · '))} |`)
  }
  L.push('')

  // The dashboard shows this on hover; a document that is read without one needs it in the
  // text, or the table is seven numbers whose denominators the reader has to guess.
  L.push(`### ${t('Key figures explained')}`, '')
  for (const k of vm.kpis) {
    L.push(`- **${cell(k.label)}** — ${cell(k.explain.what)}. ${cell(k.explain.how)}. `
      + `${cell(k.explain.period)}.`)
  }
  L.push('')

  for (const table of vm.totals) {
    L.push(`## ${t('Tokens — {0}', table.title)}`, '')
    L.push(t('| Period | Usage | Fresh input | Write 5m | Write 1h | Cache read | Output | Reasoning | Req. | Cache hit | Per req. | API cost |'))
    L.push('|---|---|---|---|---|---|---|---|---|---|---|---|')
    for (const r of table.rows) {
      L.push(`| ${cell(r.label)} | ${cell(r.usage)} | ${cell(r.freshInput)} | ${cell(r.cacheWrite5m)} | `
        + `${cell(r.cacheWrite1h)} | ${cell(r.cacheRead)} | ${cell(r.output)}${r.incomplete ? ' ⚠' : ''} | `
        + `${cell(r.reasoning)} | ${cell(r.requests)} | ${cell(r.cacheHit)} | ${cell(r.perRequest)} | `
        + `${cell(r.cost)}${r.costPartial ? ' ⚠' : ''} |`)
    }
    L.push('')
    // Once per table, never once per row: the mark is the same caveat wherever it appears.
    if (table.rows.some((r) => r.approx)) L.push(`_${approxNote()}_`, '')
  }

  if (vm.composition.length > 0) {
    L.push(`## ${t('Composition — last 30 days')}`, '')
    L.push(t('| Provider | Part | Tokens |'))
    L.push('|---|---|---|')
    for (const c of vm.composition) {
      // The report's own formatter, like every other table in it: one document must not
      // state the same quantity as "248,922" here and "248,9K" three sections above.
      for (const p of c.parts) L.push(`| ${cell(withSource(c.source, ''))} | ${cell(p.text)} | ${p.tokens > 0 ? full(p.tokens) : '–'} |`)
    }
    L.push('')
  }

  L.push(`## ${t('Cache economy — last 30 days')}`, '')
  L.push(t('| Provider | Hit rate | Realised saving | Blended $/1M | Basis |'))
  L.push('|---|---|---|---|---|')
  for (const c of vm.cacheEconomy) {
    L.push(`| ${cell(withSource(c.source, ''))} | ${cell(c.hitRate)} | ${cell(c.savedUsd)}${c.partial ? ' ⚠' : ''} | `
      + `${cell(c.blendedPerM)} | ${cell(c.note)} |`)
  }
  L.push('')

  L.push(`## ${t('Calendar')}`, '')
  L.push(t('| Period | Usage | API cost | Requests | Active days | Avg per active day |'))
  L.push('|---|---|---|---|---|---|')
  for (const p of [vm.calendar.thisWeek, vm.calendar.thisMonth, vm.calendar.lastMonth, vm.calendar.year]) {
    // 2.1.3 R6-4: the totals rows' lower-bound mark on a period with usage that has no price on file.
    L.push(`| ${cell(p.label)} | ${cell(p.usage)} | ${cell(p.cost)}${p.costPartial ? ' ⚠' : ''} | ${cell(p.requests)} | `
      + `${p.activeDays} | ${cell(p.avgPerDay)} |`)
  }
  if (vm.calendar.thisMonth.projection) {
    L.push('')
    // The basis is typed nullable; interpolated the way the line always did it, so a payload
    // without one renders exactly as before rather than losing the column.
    L.push(t('Month projection: {0} — {1}',
      vm.calendar.thisMonth.projection + (vm.calendar.thisMonth.costPartial ? ' ⚠' : ''), `${vm.calendar.thisMonth.projectionBasis}`))
  }
  for (const p of vm.planFactor) {
    L.push('', t('Plan comparison ({0}): {1}', withSource(p.source, ''), p.text)
      + (p.partial ? ` ⚠ ${t('lower bound')}` : ''))
  }
  L.push('')

  if (vm.models.rows.length > 0) {
    L.push(`## ${t('Models')}`, '')
    // The columns of the totals table above, in its order and with its words, so the two can
    // be read against each other. No Price column: the rates are a provenance, not a figure,
    // and they are named in the footnotes and in the QuickPick line for the same row.
    L.push(t('| Model | Provider | Usage | Fresh input | Write 5m | Write 1h | Cache read | Output | Reasoning | Req. | Cache hit | Per req. | API cost | Share | Cost share |'))
    L.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
    for (const m of vm.models.rows) {
      L.push(`| ${cell(m.model)}${m.isSub ? ` ${t('(sub)')}` : ''}${m.tier === 'standard' ? '' : ` [${m.tier}]`} | `
        + `${cell(withSource(m.source, ''))} | ${cell(m.usageText)} | ${cell(m.freshInput)} | `
        + `${cell(m.cacheWrite5m)} | ${cell(m.cacheWrite1h)} | ${cell(m.cacheRead)} | ${cell(m.output)} | `
        + `${cell(m.reasoning)} | ${cell(m.requests)} | ${cell(m.cacheHit)} | ${cell(m.perRequest)} | `
        + `${cell(m.costText)}${m.priced === 'family' ? ' ⚠' : ''} | ${cell(m.share)} | `
        + `${cell(m.costShare)} |`)
    }
    if (vm.models.hidden > 0) {
      L.push('')
      L.push(`_${t('{0} more — set `tokenPace.dashboard.modelRows`.', vm.models.hidden)}_`)
    }
    L.push('')
  }

  if (vm.retro.length > 0) {
    L.push(`## ${t('Reset history')}`, '')
    for (const r of vm.retro) L.push(`- **${withSource(r.source, r.label)}**: ${r.text}`)
    L.push('')
  }

  L.push(`## ${t('Activity')}`, '')
  L.push(t('Streak {0} day(s) · longest {1} · active {2} · peak {3}',
    vm.heatmap.streak, vm.heatmap.longestStreak, vm.heatmap.activeDays,
    vm.heatmap.peakDay ? `${vm.heatmap.peakDay.day} (${vm.heatmap.peakDay.text})` : '–')
    + (vm.heatmap.variability
      ? ` · ${t('CV {0} · {1} spiky day(s)', vm.heatmap.variability.cv, vm.heatmap.variability.spikyDays)}`
      : ''))
  L.push('')
  const peak = vm.hours.peakHour
  // The same sentence the dashboard prints under the weekday grid: this document has no grid
  // to draw, but the hours it does print stand on exactly those days.
  L.push(t('Hours ({0}, {1} day(s)): peak {2} · {3}',
    vm.hours.zone, vm.hours.days,
    peak === null ? '–' : `${String(peak).padStart(2, '0')}:00`, vm.hours.basis.text)
    + (vm.hours.note ? ` · ${vm.hours.note}` : ''))
  L.push('')
  L.push(t('| Hour | Usage |'))
  L.push('|---|---|')
  for (const h of vm.hours.profile) {
    L.push(`| ${String(h.hour).padStart(2, '0')}:00 | ${cell(h.text)} |`)
  }
  L.push('')

  L.push(`## ${t('Records')}`, '')
  const rec = vm.records
  // 1.11 B4: while the history is being read, the one sentence and no record.
  if (rec.reading) L.push(rec.reading, '')
  else markdownRecords(L, rec)

  L.push(`## ${t('Tools')}`, '')
  const tools = vm.tools
  if (tools.rows.length > 0) {
    L.push(t('| Tool | Provider | Calls | Share | Models |'))
    L.push('|---|---|---|---|---|')
    for (const r of tools.rows) {
      L.push(`| ${cell(r.name)} | ${cell(r.sources)} | ${cell(r.callsText)} | ${cell(r.share)} | `
        + `${cell(r.models)} |`)
    }
    L.push('')
    L.push(t('{0} call(s) · {1} distinct tool(s)', tools.totalText, tools.distinct)
      + (tools.hidden > 0 ? ` · ${t('{0} more not listed', tools.hidden)}` : ''))
    L.push('')
  }
  for (const n of tools.notes) L.push(`_${n}_`, '')

  if (vm.budgets.length > 0) {
    L.push(`## ${t('Budgets')}`, '')
    L.push(t('| Budget | Period | Used | Limit | Share | Projected |'))
    L.push('|---|---|---|---|---|---|')
    for (const b of vm.budgets) {
      L.push(`| ${cell(b.label)}${b.partial ? ' ⚠' : ''} | ${b.from} → ${b.last} | `
        + `${cell(b.usedText)} | ${cell(b.limitText)} | ${cell(b.shareText)}${b.over ? ' ⚠' : ''} | `
        + `${cell(b.projectedText ? t('{0} by {1}', b.projectedText, b.last) : null)} |`)
    }
    L.push('')
    // A row of dashes is a configured budget nothing is counting, not an idle period, so the
    // switch that is in the way is named under the table rather than left to be guessed.
    const unmeasured = vm.budgets.filter((b) => b.unmeasurable !== null)
    if (unmeasured.length > 0) {
      L.push(`_${unmeasured.map((b) => `${b.label} — ${b.unmeasurable}`).join('; ')}._`, '')
    }
    // The one sentence that keeps a budget from being read as a plan limit.
    L.push(`_${t('A budget is your own number; `usd` is the hypothetical API equivalent, not a bill.')}_`, '')
  }

  L.push(...projectsTableLines(vm))
  if (vm.sessions.enabled && vm.sessions.rows.length > 0) {
    L.push(`## ${t('Sessions')}`, '')
    L.push(t('| Session | Project | Started | Duration | Usage | Req. | Models | Cache |'))
    L.push('|---|---|---|---|---|---|---|---|')
    for (const s of vm.sessions.rows) {
      L.push(`| ${cell(s.session)}${s.isSub ? ` ${t('(sub)')}` : ''} | ${projectCell(s.project)} | ${cell(s.started)} | `
        + `${cell(s.duration)} | ${cell(s.usage)} | ${cell(s.requests)} | ${cell(s.models)} | `
        + `${cell(s.cacheState)} |`)
    }
    L.push('')
  }

  if (vm.drill) {
    L.push(`## ${t('Drill-down {0}', vm.drill.day)}`, '')
    L.push(t('| Model | Usage | API cost | Req. |'))
    L.push('|---|---|---|---|')
    for (const m of vm.drill.models) {
      L.push(`| ${cell(m.model)} | ${cell(m.usageText)} | ${cell(m.costText)} | ${cell(m.requests)} |`)
    }
    L.push('')
  }

  L.push(`## ${t('Data quality')}`, '')
  for (const line of dataQualityLines(vm)) L.push(`- ${line}`)
  L.push('')

  L.push('---', '')
  for (const f of vm.footnotes) L.push(`- ${f}`)
  L.push('')
  return L.join('\n')
}
