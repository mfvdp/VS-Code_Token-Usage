// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The prose is part of the product: a settings description, a README sentence or a row in
 * docs/status-bar-states.md is what a user takes for the contract. These tests keep the words
 * pinned to the code that has to honour them — every example string here is either rendered by
 * the real function or asserted absent, so a description cannot drift back to a promise the
 * build does not keep. Synthetic data only; no file outside the repository is touched.
 */

import { strict as assert } from 'node:assert'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'
import { test } from 'node:test'
import { HOOK_LINE_MAX_BYTES, HOOK_TAIL_BYTES, hookSetupDocument } from '../src/agentHook'
import { HOOK_EVENTS, HOOK_KEEP_LINES, HOOK_ROTATE_BYTES, HOOK_STDIN_MAX_BYTES, NOTIFICATION_WAITS } from '../src/agentHookScript'
import {
  AGENT_RETENTION_DAYS, HOOK_MAX_AGE_MS, MAX_AGENT_MORE, MAX_GROUP_CHILDREN, MAX_MORE_PAGES, MAX_PAGE_NODES, MAX_ROOTS, MAX_RUN_AGENTS,
  MAX_RUNNING_LIST, MAX_TREE_DEPTH, MIN_SHORT_ID, RESUMED_AFTER_MS, ROOT_WINDOW_MS, RUNNING_WINDOW_MS, SESSION_ACTIVE_MS,
  PER_MINUTE_FROM_MS, SILENT_AFTER_MS, SPAN_IN_DAYS_FROM_MS, TOP_AGENTS, WEEK_ROWS, WEEKDAY_NAMES_WITHIN_MS,
} from '../src/agentTree'
import {
  AGENT_ID_MAX_CHARS, AGENT_MODEL_MAX_CHARS, AGENT_NAME_MAX_CHARS, AGENT_TABLES_REVISION, Aggregator, JOURNAL_PARSE_MAX, outcomeOfStatus, PENDING_MODE_MAX,
  STOP_REASONS, USER_LINE_LITERAL,
} from '../src/agg'
import { usedThresholds } from '../src/alerts'
import { readPaceConfig, sanitize } from '../src/config'
import { disclosure } from '../src/consent'
import { AGENTS_CSV_COLUMNS, CSV_COLUMNS, EXPORT_SCHEMA_VERSION, PROJECT_NOTE, SESSIONS_NOTE, toJson } from '../src/exporter'
import { PaceConfig, paceVerdict } from '../src/pace'
import { GEMINI_25_PRO_ROUTED, GEMINI_4_ARGON_ROUTED, GEMINI_CHECKED, GEMINI_PROMO_UNTIL, LEGACY_CHECKED, OPUS_5_5_CHECKED, PRICES, PRICES_AS_OF, PRICES_CHECKED_LATER, PRICES_FIRST_READ, PRICES_RECHECKED, PRICE_SOURCE_PAGES, priceOf } from '../src/prices'
import { BarGlyphs, BarStyle, renderBar } from '../src/render'
import { RUN_RECORD_CHUNK_BYTES, RUN_RECORD_MAX_BYTES, RUN_RECORD_SCALAR_MAX } from '../src/runRecord'
import { AGENT_META_MAX_BYTES } from '../src/scan'
import { durationText } from '../src/stats'
import { buildItems, selectWindows, viewOf, windowValue } from '../src/statusText'
import { labelOf, StoredKey } from '../src/storage'
import { CLDR_HOLDS, CLDR_SKIP } from './helpers/cldr'
import { formatReset, lastFailureText, nextAttemptWords, refreshWords, retryWords, TimeConfig } from '../src/time'
import { FAILURE_TRANSIENT, QuotaState, QuotaWindow } from '../src/types'
import { SOURCES, SOURCE_TITLE } from '../src/adapters'
import { MAX_AGENT_EXPANDED } from '../src/viewModel'
import { readManifest } from './helpers/nls'
import { createHash } from 'node:crypto'
import { setBundle, setLocale } from '../src/i18n'
import { autoLanguage, LANGUAGE_IDS, LANGUAGES, languageName, resolveLanguage } from '../src/languages'
import { countdownText } from '../src/promptCache'
import { compact, full, usd } from '../src/render'
import { addDays, dayOf, relativeShort, relativeTime } from '../src/time'

const ROOT = join(__dirname, '..')
/**
 * Line endings are normalised on the way in. A Windows checkout with `core.autocrlf` — the
 * Git for Windows default, and the CI runner's — hands out CRLF, and a rule like "the
 * declaration ends at the first blank line" (`indexOf('\n\n')`) then matches nothing at all:
 * the assertion below silently reads the whole rest of the file instead of the declaration.
 * The words these tests pin are the same on every platform; the separators are not part of
 * them, so they are levelled here rather than at each of the twenty reading sites.
 */
const readDoc = (name: string): string => readFileSync(join(ROOT, name), 'utf8').replace(/\r\n/g, '\n')

interface Property {
  type?: string
  default?: unknown
  minimum?: number
  maximum?: number
  multipleOf?: number
  enum?: string[]
  enumDescriptions?: string[]
  markdownDescription?: string
  items?: { minimum?: number; maximum?: number; enum?: string[] }
}

/**
 * The manifest holds `%key%` placeholders since 1.2.0; the prose these tests pin lives in
 * `package.nls.json`, so every read goes through the resolver.
 */
const pkg = readManifest<{
  contributes: { configuration: Array<{ properties: Record<string, Property> }> }
}>()
const properties: Record<string, Property> = {}
for (const section of pkg.contributes.configuration) {
  for (const [key, value] of Object.entries(section.properties)) properties[key] = value
}

/** The whole manifest, for the contribution points these tests pin. */
const manifest = readManifest<{
  version: string
  engines: { vscode: string }
  devDependencies: Record<string, string>
  keywords: string[]
  contributes: {
    commands: Array<{ command: string; title: string }>
    keybindings: Array<{ command: string; key: string; mac?: string; when?: string }>
    viewsContainers: Record<string, unknown>
    walkthroughs: Array<{
      id: string
      title: string
      steps: Array<{
        id: string
        title: string
        description: string
        media: { markdown: string }
        completionEvents?: string[]
      }>
    }>
  }
}>()

const README = readDoc('README.md')
const STATES = readDoc('docs/status-bar-states.md')

/**
 * Since 1.3 the README is the store overview only — three pictures, six bullets, install,
 * privacy in five lines and the index — and every chapter it used to carry lives in its own
 * page under `docs/`. The prose assertions below therefore name the page they belong to: a
 * sentence that has to exist is checked where a reader would look it up, not in whichever
 * file happens to contain the words. `DOCS` is every page at once, for the few checks that
 * only ask that a claim exists somewhere in the documentation.
 */
const doc = {
  numbers: readDoc('docs/numbers.md'),
  statusBar: readDoc('docs/status-bar.md'),
  dashboard: readDoc('docs/dashboard.md'),
  agents: readDoc('docs/agents.md'),
  quotaSources: readDoc('docs/quota-sources.md'),
  cost: readDoc('docs/cost.md'),
  counting: readDoc('docs/counting.md'),
  history: readDoc('docs/history.md'),
  budgetsAlerts: readDoc('docs/budgets-alerts.md'),
  sessions: readDoc('docs/sessions.md'),
  export: readDoc('docs/export.md'),
  troubleshooting: readDoc('docs/troubleshooting.md'),
  privacy: readDoc('docs/privacy.md'),
  windows: readDoc('docs/windows-wsl-remote.md'),
  settings: readDoc('docs/settings.md'),
  commands: readDoc('docs/commands.md'),
  development: readDoc('docs/development.md'),
  release: readDoc('docs/release.md'),
  // 1.8 §0a.1 (P4): the prompt cache's page, created with its "What is read" section.
  promptCache: readDoc('docs/prompt-cache.md'),
  // 1.9 P3 (§3 A7): the languages page — the picker, `auto`, what switches, the table, the notation, the statement.
  languages: readDoc('docs/languages.md'),
  // 1.10 P3 (§3 A7): the prompts page — adding the section, the list, where the prompts are kept; P4 and P5 add
  // sending and editing.
  prompts: readDoc('docs/prompts.md'),
  // 1.12 P9 (§3 C15): the notifications page — the channels, the consent per host, the events, the payload, no storm,
  // the secrets; P11 completes it.
  notifications: readDoc('docs/notifications.md'),
} as const
const DOCS = [README, STATES, ...Object.values(doc)].join('\n')

/**
 * The examples in the settings UI are quoted with curly quotes; this pulls them out, one entry
 * per enum value (null where a description carries no example, such as "Follow the locale").
 */
function examples(key: string): Array<string | null> {
  return (properties[key].enumDescriptions ?? []).map((d) => {
    const m = d.match(/“([^”]*)”/)
    return m ? m[1] : null
  })
}

/** Trailing blanks are invisible in the settings UI, so an example may drop them. */
const trimmed = (s: string): string => s.replace(/\s+$/, '')

/** Every bar the renderer can draw for one glyph set, over the whole percentage range. */
function drawable(glyphs: BarGlyphs, style: BarStyle): Set<string> {
  const out = new Set<string>()
  for (let p = 0; p <= 1000; p++) {
    out.add(trimmed(renderBar(p / 10, { width: 8, style, glyphs, marker: null, markerStyle: 'none', remaining: false })))
  }
  return out
}

// ---------------------------------------------------------------------------
// Bar examples: the settings UI may only show glyphs the renderer emits
// ---------------------------------------------------------------------------


/**
 * 2.1.3 (published 2026-12-04): a CHANGELOG heading's date — `<date set at publish>` while a version waits for its
 * publish, the publish date once it shipped, with "(first published with x.y.z)" for the versions that shipped together.
 */
const HEADING_DATE = String.raw`(?:<date set at publish>|\d{4}-\d{2}-\d{2}(?: \(first published with [0-9.]+\))?)`
function headingOf(version: string, atStart = false): RegExp {
  return new RegExp(`${atStart ? '^' : ''}\\n## ${version.replace(/\./g, '\\.')} — ${HEADING_DATE}\\n`)
}
/** The entry without its heading line — the body's words, where no date, path or build name may appear. */
const bodyOf = (entry: string): string => entry.replace(/^\n## [^\n]*\n/, '')

test('every barGlyphs example is a bar the renderer can actually draw', () => {
  const sets: BarGlyphs[] = ['blocks', 'shapes', 'dots', 'pie']
  const shown = examples('tokenPace.barGlyphs')
  assert.equal(shown.length, sets.length)
  sets.forEach((glyphs, i) => {
    const example = shown[i]
    assert.ok(example, `barGlyphs ${glyphs} has no example`)
    assert.ok(drawable(glyphs, 'line').has(example as string), `barGlyphs ${glyphs}: “${example}” is never rendered`)
  })
  // The regression: U+2584 (lower half block) is from another row of the block and cannot appear.
  assert.equal((shown[0] as string).includes('▄'), false, 'the blocks example uses a glyph renderBar never emits')
})

test('every barStyle example is a bar the renderer can draw with the default glyph set', () => {
  const styles: BarStyle[] = ['line', 'shade', 'none']
  const shown = examples('tokenPace.barStyle')
  assert.equal(shown.length, styles.length)
  styles.forEach((style, i) => {
    const example = shown[i]
    assert.ok(example, `barStyle ${style} has no example`)
    assert.ok(drawable('blocks', style).has(example as string), `barStyle ${style}: “${example}” is never rendered`)
  })
})

test('barStyle says where line and shade actually differ, because for shapes and dots they do not', () => {
  const bar = (glyphs: BarGlyphs, style: BarStyle): string =>
    renderBar(25, { width: 8, style, glyphs, marker: null, markerStyle: 'none', remaining: false })
  // The fact the description has to state: only `blocks` reacts to line vs shade.
  assert.notEqual(bar('blocks', 'line'), bar('blocks', 'shade'))
  assert.equal(bar('shapes', 'line'), bar('shapes', 'shade'))
  assert.equal(bar('dots', 'line'), bar('dots', 'shade'))
  assert.equal(bar('pie', 'line'), bar('pie', 'shade'))

  const md = properties['tokenPace.barStyle'].markdownDescription ?? ''
  assert.match(md, /line.+shade.+differ only/i)
  assert.match(md, /blocks/)
  assert.match(doc.statusBar, /`line` and `shade` differ only for `blocks`/)
  assert.match(STATES, /differ only for `barGlyphs: blocks`/)
})

// ---------------------------------------------------------------------------
// Reset clock and reading age
// ---------------------------------------------------------------------------

test('the resetHourCycle examples are what formatReset prints', () => {
  const utc: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'auto' }
  const now = Date.UTC(2026, 8, 3, 3, 46)
  const at6 = Date.UTC(2026, 8, 3, 6, 0)
  const shown = examples('tokenPace.resetHourCycle')
  // enum order: auto, h12, h23 — `auto` follows the locale, so only the two fixed ones are pinned.
  assert.equal(formatReset(at6, now, 'absolute', { ...utc, hourCycle: 'h12' }), shown[1])
  assert.equal(formatReset(at6, now, 'absolute', { ...utc, hourCycle: 'h23' }), shown[2])
  assert.equal(shown[1], '06:00 AM')
})

test('the showAgeInItem examples use the age format the item really carries', () => {
  const shown = examples('tokenPace.showAgeInItem').filter((s): s is string => !!s && s.includes('$(history)'))
  assert.equal(shown.length, 2)
  for (const s of shown) {
    const age = s.slice(s.indexOf('$(history)') + '$(history)'.length).trim()
    // ageShort: "<1m", "24m", "3h", "2d" — and never a trailing word the renderer does not emit.
    assert.match(age, /^(<1m|\d+[mhd])$/, `“${s}” shows an age the status bar never writes`)
  }
})

// ---------------------------------------------------------------------------
// windowSelect: worstPace
// ---------------------------------------------------------------------------

const NOW = Date.UTC(2026, 8, 3, 12, 0, 0)
const HOUR = 3_600_000

function win(p: Partial<QuotaWindow>): QuotaWindow {
  return {
    id: 'session:300', kind: 'session', label: '5 h', shortLabel: '5h', model: null,
    percent: 25, resetsAt: NOW + HOUR, windowMinutes: 300, limitReached: false, unlimited: false, ...p,
  }
}

test('worstPace is documented as level first, utilisation second — which is what it does', () => {
  // Both windows are ahead of their clock, so both land in the same pace level; the 7 d window
  // is 30 points ahead, the 5 h window only 6 — and the more-utilised one still wins.
  const q: QuotaState = {
    source: 'claude', ok: true, origin: 'poll', fetchedAt: Math.floor(NOW / 1000), planType: null,
    windows: [
      // 85 % of five hours have run, 91 % is used: 6 points ahead.
      win({ id: 'session:300', percent: 91, windowMinutes: 300, resetsAt: NOW + 0.75 * HOUR }),
      // 10 % of seven days have run, 40 % is used: 30 points ahead.
      win({
        id: 'weekly_all:10080', kind: 'weekly', label: '7 d', shortLabel: '7d', percent: 40,
        windowMinutes: 10080, resetsAt: NOW + 151.2 * HOUR,
      }),
    ],
  }
  const cfg = sanitize({ 'tokenPace.timezone': 'utc', 'tokenPace.windowSelect': 'worstPace' })
  assert.deepEqual(selectWindows(q, cfg, NOW).map((w) => w.id), ['session:300'])

  // So neither the settings UI nor the status-bar page may promise "furthest ahead of the clock".
  const shown = properties['tokenPace.windowSelect'].enumDescriptions ?? []
  const worst = shown[(properties['tokenPace.windowSelect'].enum ?? []).indexOf('worstPace')]
  assert.equal(/furthest ahead/.test(worst), false, worst)
  assert.match(worst, /most-utilised/)
  assert.equal(/`worstPace` \(the one furthest ahead of the clock\)/.test(DOCS), false)
  assert.match(doc.statusBar, /`worstPace` \(the worst pace verdict/)
})

// ---------------------------------------------------------------------------
// Family fallback
// ---------------------------------------------------------------------------

test('docs/cost.md names the donor the family fallback really picks', () => {
  // The rule is "newest priced model of the family", so the donor is whatever prices.ts holds
  // today — the documented example has to be derived from it, never guessed.
  for (const unknown of ['claude-opus-4-9', 'gpt-5.7-mini']) {
    const priced = priceOf(unknown, '2026-09-03', { unknownModel: 'family' })
    assert.equal(priced?.confidence, 'family', `${unknown} has no family fallback`)
    const claim = `\`${unknown}\` → \`${priced?.family}\``
    assert.ok(doc.cost.includes(claim), `docs/cost.md does not say ${claim}`)
  }
})

// ---------------------------------------------------------------------------
// Alert thresholds: the manifest range is what can fire
// ---------------------------------------------------------------------------

test('the alert-threshold range in the manifest is exactly what an alert can fire on', () => {
  const items = properties['tokenPace.alerts.thresholds'].items ?? {}
  assert.equal(items.minimum, 1)
  assert.equal(items.maximum, 100)
  const at = (n: number): number[] =>
    usedThresholds(sanitize({ 'tokenPace.alerts.thresholds': [n] }).alerts)
  assert.deepEqual(at(items.maximum as number), [100], 'the advertised maximum never fires')
  assert.deepEqual(at(items.minimum as number), [1], 'the advertised minimum never fires')
  // Above the advertised maximum nothing can fire, which is why the manifest must not offer it.
  assert.deepEqual(at(110), [])
})

// ---------------------------------------------------------------------------
// Privacy: the list of files read
// ---------------------------------------------------------------------------

test('the Privacy list names every file the extension opens', () => {
  const privacy = doc.privacy
  assert.ok(privacy.length > 0)
  for (const needed of [
    '~/.claude/projects/',            // transcript scan
    '.config/claude/projects/',       // the XDG location src/discover.ts also walks
    '~/.codex/sessions/',
    'archived_sessions/',
    'cachedUsageUtilization',         // the one object read from ~/.claude.json
    'mirror',                         // the status-line bridge's mirror in globalStorage
    'settings.json',                  // bridge install state
    'settings.local.json',            // shadow detection
    'managed-settings',               // shadow detection
    '.credentials.json',              // poll mode, after consent
    'meta.json',                      // an agent transcript's identity sidecar
    'journal.jsonl',                  // a workflow run's journal of started agents and results
    'workflows/wf_',                  // 1.6 L4 (§0a.12): Claude Code's run record, <session>/workflows/wf_<id>.json
    'subagents/',                     // the agent directories the running tree is polled from
    'agent-hook.jsonl',               // 1.6 O4 (§0a.13): the agent hook's mirror in globalStorage, read whenever it exists
    '`agent-hook.js`',                // 1.6 O4: the hook script's copy in globalStorage, which the setup command writes
    'workflows/wf_<id>.json',         // 1.6 L4: the run record's whole name, as the pages give it
    'statusline-mirror.json',         // 1.8 §0a.1: the status-line mirror by its name, the file its contract rows read
    '`statusline-bridge.js`',         // 1.8 §7a Q16: the bridge script's copy in globalStorage, which the command names
  ]) {
    assert.ok(privacy.includes(needed), `the Privacy section does not mention ${needed}`)
  }
  // The claims that must stay: what is never touched.
  for (const never of ['ide/*.lock', 'sessions/*.key', 'oauthAccount']) {
    assert.ok(privacy.includes(never), `the Privacy section dropped the "never read" claim for ${never}`)
  }
})

test('the promise about transcript contents matches what the tool table stores', () => {
  const privacy = doc.privacy
  // The tool side table stores a name, a day, a model and a count — so the sentence may not
  // claim tool calls are never stored, and it has to say what is stored instead.
  assert.equal(/tool calls — are never stored/.test(privacy), false,
    'the Privacy section still promises that tool calls are never stored')
  assert.match(privacy, /tool arguments and tool results — are never stored/)
  assert.match(privacy, /\*\*name\*\* of a tool/)
  // The attribution setting makes the same distinction, in the settings UI.
  const attribution = String(properties['tokenPace.attribution'].markdownDescription)
  assert.equal(/no tool call\./.test(attribution), false, attribution)
  assert.match(attribution, /no tool argument and no tool result/)
})

/** One row of the read contract (scripts/check-privacy.mjs): a reader and the fields it may name. */
interface ReadContractRow {
  what: string
  /** The file the reader takes its fields from, as docs/privacy.md names it. */
  source: string
  file: string
  kind: 'fields' | 'regex' | 'tags' | 'picks'
  fields: string[]
  recognised?: string[]
  /** 1.8 §0a.1: the pages (keys of `doc`) that must name the fields; absent means privacy and agents. */
  pages?: Array<keyof typeof doc>
}

// The contract is a plain .mjs so `npm run check:privacy` needs no build step; required here
// rather than imported, as test/privacy.test.ts does, so the TypeScript build needs no .mjs
// declaration file.
const { READ_CONTRACT, checkReadContract } = require('../scripts/check-privacy.mjs') as {
  READ_CONTRACT: ReadContractRow[]
  checkReadContract: (read?: (file: string) => string) => Array<{
    what: string; file: string; unlisted: string[]; unread: string[]; error: string | null
  }>
}

/**
 * What the agent tables take out of the files they read, as the aggregator's own parsers read
 * it. The read contract of scripts/check-privacy.mjs is the documented list, one row per reader:
 * a parser that starts to read one more field fails here — and in `node scripts/check-privacy.mjs`
 * — until the contract lists it, and then until the privacy page and the agents page name it too.
 */
test('the privacy and agents pages name every field the agent tables read, and the ones they never do', () => {
  assert.deepEqual(checkReadContract((file) => readDoc(file)), [],
    'src/agg.ts reads other fields than the read contract lists — update READ_CONTRACT in scripts/check-privacy.mjs, docs/privacy.md and docs/agents.md')
  // The readers 1.5 documented stay in the contract: a row cannot leave it unnoticed.
  const readers = READ_CONTRACT.map((row) => row.what)
  for (const what of ['the identity sidecar', 'the workflow journal', 'the workflow journal (fallback)', 'an agent launch',
    'the tool result', 'the reported totals', 'the task notification',
    // 1.6 §0a.3 (P4): the launch blocks of a reply, and the result that answers a `Workflow` call.
    'the launch blocks', 'the workflow result',
    // 1.6 §0a.2 (P5a): an agent's rejected request, and the limit that refused it.
    'a rejected request', 'a rejected request\'s limit',
    // 1.6 §0a.5 (P6): the tool calls of a reply; §0a.4 (P9): the effort of a response.
    'the tool calls of a reply', 'the effort of a response',
    // 1.6 §0a.6–0a.10 (P13a): the tool errors and the permission mode on the raw line, a cache miss
    // level by level, the writer's version, a compaction and its metadata.
    'tool errors', 'a cache miss', 'a cache miss\'s diagnostics', 'a cache miss\'s reason', 'the writer\'s version',
    'the permission mode', 'a compaction', 'a compaction\'s metadata',
    // 1.6 §0a.12 (P13b): Claude Code's run record — the key-picker's seven keys, and each value's check.
    'the run record', 'the run record\'s values',
    // 1.6 §0a.13 (P14b): the agent hook — its script's four keys of a call, its reader's six fields of a line.
    'the agent hook\'s input', 'the agent hook\'s mirror']) {
    assert.ok(readers.includes(what), `the read contract no longer has a row for ${what}`)
  }
  for (const row of READ_CONTRACT) {
    assert.ok(row.fields.length > 0, `the read contract's row for ${row.what} lists no field`)
    // 1.6 P15: every row names the file it reads, and the privacy page names that file too.
    assert.ok(typeof row.source === 'string' && row.source.length > 0, `the read contract's row for ${row.what} names no file`)
    assert.ok(doc.privacy.includes(row.source), `docs/privacy.md does not name ${row.source}, the file ${row.what} is read from`)
    // 1.8 §0a.1 (pinned and changed): a row names the pages it is held to; the default is 1.6's pair.
    const pages = row.pages ?? ['privacy', 'agents']
    assert.ok(pages.includes('privacy'), `the read contract's row for ${row.what} is not held to docs/privacy.md`)
    // 2.0 Review 2 F5 (pinned and changed: a row's recognised keys — Gemini CLI's `$set` and `$rewindTo` — are named on its
    // pages as its fields are).
    for (const field of [...row.fields, ...(row.recognised ?? [])]) {
      const span = row.kind === 'tags' ? `\`<${field}>\`` : `\`${field}\``
      for (const page of pages) {
        assert.ok(page in doc, `the read contract's row for ${row.what} names a page the docs tests do not read: ${page}`)
        assert.ok(doc[page].includes(span), `the ${page} page does not name ${span} of ${row.what}`)
      }
    }
  }
  // And what stays out, in the words both pages promise it in. 1.6 §0a.1 (P2b): a journal line's
  // `label` and `phase`; §0a.3 (P4): a `Workflow` call's `script` and its result's `scriptPath`
  // and `transcriptDir`; §0a.2 (P5a): an API error line's `errorDetails`.
  for (const never of ['description', 'prompt', 'summary', 'output-file', 'content', 'result', 'label', 'phase',
    'script', 'scriptPath', 'transcriptDir', 'errorDetails',
    // 1.6 §0a.4 (P9): an error line's effort of its own, which the effort's reader never names.
    'perTurnEffort',
    // 1.6 §0a.10, §0a.11 (P13a): the line holding a compaction's summary and what the compaction
    // preserved; a sidecar's workflow phase and its worktree's path.
    'isCompactSummary', 'preservedSegment', 'workflowPhase', 'worktreePath',
    // 1.6 §0a.12 (P13b): the parts of a run record the key-picker never decodes, beside its script and result.
    'logs', 'phases', 'workflowProgress',
    // 1.6 §0a.13 (P14b): the keys of a hook call the agent hook's script never reads.
    'tool_input', 'tool_response', 'transcript_path', 'cwd', 'last_assistant_message']) {
    assert.ok(doc.privacy.includes(`\`${never}\``), `docs/privacy.md no longer says ${never} is never read`)
    assert.ok(doc.agents.includes(`\`${never}\``), `docs/agents.md no longer says ${never} is never read`)
  }
})

/**
 * 1.8 §0a.1, §7a Q11 (P4): the status-line mirror's reader is a row set of the contract, held to the
 * privacy page and the prompt-cache page; both say what is never read of the payload, that 1.3 to
 * 1.7 kept it whole and 1.8 stops it, and the bridge's own pages say where its script lives now.
 */
test('the privacy and prompt-cache pages name the mirror\'s fields, what is never read of the payload, and that 1.8 narrows the mirror', () => {
  const mirrorRows = READ_CONTRACT.filter((row) => row.source === 'statusline-mirror.json')
  assert.ok(mirrorRows.length >= 10, 'the status-line mirror has lost its contract rows')
  for (const row of mirrorRows) assert.deepEqual(row.pages, ['privacy', 'promptCache'], row.what)
  // 1.8's two new fields, on both pages, and in the quota-sources section that points at them.
  for (const field of ['session_id', 'recache_tokens_if_cold']) {
    assert.ok(mirrorRows.some((row) => row.fields.includes(field)), `no contract row reads ${field}`)
    assert.ok(doc.quotaSources.includes(`\`${field}\``), `docs/quota-sources.md does not name ${field}`)
  }
  assert.ok(doc.quotaSources.includes('[Prompt cache](prompt-cache.md#what-is-read)'), 'docs/quota-sources.md does not point at the page')
  // 2.1.3 F1 (review R5-6): the Claude Code extension's CLAUDE_CONFIG_DIR, in the settings table and in troubleshooting.
  assert.ok(doc.settings.includes('else (2.1.3) the `CLAUDE_CONFIG_DIR` entry of the Claude Code extension\'s `claudeCode.environmentVariables` when it is an absolute path'), 'docs/settings.md does not name claudeCode.environmentVariables')
  assert.ok(doc.troubleshooting.replace(/\s+/g, ' ').includes('since 2.1.3 the `CLAUDE_CONFIG_DIR` entry of the Claude Code extension\'s setting `claudeCode.environmentVariables`, when it is an absolute path'), 'docs/troubleshooting.md does not name claudeCode.environmentVariables')
  // 2.1.3 F1 (review R5-5): where .claude.json is read.
  assert.ok(doc.quotaSources.replace(/\s+/g, ' ').includes('`~/.claude.json` in the home directory while Claude Code\'s directory is the default `~/.claude`, and `.claude.json` inside that directory once `CLAUDE_CONFIG_DIR` or `tokenPace.claudeDir` (its first entry) names another one'), 'docs/quota-sources.md does not say where .claude.json is read')
  // 2.1.3 F1 (review R5-4): which figure the context share is, and that the payload's own percentage is not read.
  assert.ok(doc.quotaSources.replace(/\s+/g, ' ').includes('show the session\'s input tokens — `total_input_tokens` — as a share of the window, `context_window_size`'), 'docs/quota-sources.md does not say which figure the context share is')
  assert.ok(doc.quotaSources.replace(/\s+/g, ' ').includes('`used_percentage` is no longer read (and no longer kept in the mirror): since Claude Code 2.1.336 it is the share of the auto-compact window'), 'docs/quota-sources.md does not say why used_percentage is not read')
  assert.equal(mirrorRows.some((row) => row.what.includes('context') && row.fields.includes('used_percentage')), false, 'the context row still reads used_percentage')
  for (const never of ['session_name', 'prompt_id', 'transcript_path', 'cwd', 'workspace', 'pr', 'worktree', 'agent', 'version',
    'output_style', 'vim', 'effort', 'thinking', 'fast_mode', 'exceeds_200k_tokens', 'caching_observed', 'requests', 'misses',
    'expected_rebuilds', 'cache_write_tokens', 'miss_recache_tokens', 'last_miss_at', 'last_miss_cause', 'miss_causes']) {
    assert.ok(doc.privacy.includes(`\`${never}\``), `docs/privacy.md does not say ${never} is never read`)
    assert.ok(doc.promptCache.includes(`\`${never}\``), `docs/prompt-cache.md does not say ${never} is never read`)
  }
  const flat = (text: string): string => text.replace(/\s+/g, ' ')
  for (const claim of ['Never read, and since 1.8 never in the mirror:', 'the rest of `cost`']) {
    assert.ok(flat(doc.privacy).includes(claim), `docs/privacy.md does not say: ${claim}`)
    assert.ok(flat(doc.promptCache).includes(claim), `docs/prompt-cache.md does not say: ${claim}`)
  }
  // §7a Q11: what 1.3 to 1.7 kept, and that 1.8 stops it.
  for (const claim of ['**1.3 to 1.7 stored the payload as Claude Code piped it**', '1.8 stops that: on its first activation it rewrites such a mirror',
    'the script\'s next write replaces the file anyway']) {
    assert.ok(flat(doc.privacy).includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  // The allow-lists as the reader has them, and the per-session memory as the manager keeps it.
  const { RECACHE_MAX, STATUSLINE_SESSION_RE } = require('../src/quota') as typeof import('../src/quota')
  const { CACHE_READINGS_MAX, CACHE_READING_KEEP_MS } = require('../src/quotaManager') as typeof import('../src/quotaManager')
  assert.equal(STATUSLINE_SESSION_RE.source, '^[A-Za-z0-9_-]{1,64}$')
  assert.ok(flat(doc.promptCache).includes('Only an id of letters, digits, `_` and `-`, at most 64 characters, is taken'))
  assert.ok(flat(doc.promptCache).includes(`a whole count from 0 to ${RECACHE_MAX.toLocaleString('en-US').replace(/,/g, ' ')}`))
  assert.ok(flat(doc.promptCache).includes(`at most ${CACHE_READINGS_MAX} sessions`))
  assert.equal(CACHE_READING_KEEP_MS, 2 * 3_600_000)
  assert.ok(flat(doc.promptCache).includes('none whose reading is older than two hours'))
  assert.ok(flat(doc.privacy).includes('one per session for at most two hours'))
  // §7a Q16: where the script lives, on the two pages a reader looks it up in, and the check of its bundle.
  for (const [name, text] of [['quota-sources', doc.quotaSources], ['windows-wsl-remote', doc.windows]] as const) {
    assert.ok(text.includes('`<globalStorage>/statusline-bridge.js`'), `docs/${name}.md does not say where the bridge's script lives`)
  }
  assert.ok(flat(doc.quotaSources).includes('only the `statusLine.command` string changes'), 'docs/quota-sources.md does not say what the move changes')
  assert.ok(flat(doc.privacy).includes('The status-line bridge\'s bundle, `dist/statusline-bridge.js`'), 'docs/privacy.md does not name the bridge bundle\'s rule')
})

/**
 * The details panel prints the sentence a state was derived with, and the agents page quotes
 * them — with an example where the sentence has a time or an age. Every state sentence the tree
 * builder can write is either quoted or the same sentence with or without its time.
 */
test('docs/agents.md quotes the state sentences the tree builder writes, word for word', () => {
  const src = readDoc('src/agentTreeBuild.ts')
  const quoted = [
    'Completed — the parent recorded the result at {0}.',
    'Failed — the parent recorded the failure at {0}.',
    'Running — inferred: the transcript changed {0} and no result was recorded yet.',
    'Running — inferred: a child agent of this agent is still running.',
    'Unknown — inferred: no result was recorded and the transcript has been silent since {0}; the agent may have been stopped.',
    'Completed — the workflow journal recorded the result.',
    'Active — inferred: the session transcript changed {0}.',
    'Active — inferred: an agent of this session is running.',
    'Idle — inferred: the session transcript has been silent since {0}.',
    "Unknown — inferred: the session's own transcript has not been read; only its agents were.",
    'Running — inferred: at least one agent of this run is running.',
    // 1.6 D2 (P2b): a run is decided by its members' outcomes — its old "Failed — at least one agent
    // of this run has a recorded failure." and "Done — every agent of this run has a recorded
    // result." are gone from the builder and the page.
    'Done — every agent of this run has a recorded outcome, and at least one completed.',
    'Failed — every agent of this run has a recorded outcome, and none completed.',
    // 1.6 §7c (P4): "outcome", as the run's other sentences say — its "… a recorded result, …" is gone.
    'Unknown — inferred: not every agent of this run has a recorded outcome, and none is running.',
    "Running — inferred: the parent recorded the launch {0} and no result yet; the agent's transcript has not been seen yet.",
    "Unknown — inferred: the parent recorded the launch at {0} but no result, and the agent's transcript was never seen; the agent may have been stopped.",
    // 1.6 D6: an agent that wrote on after its outcome.
    'Running — inferred: the transcript changed {0}, after an outcome was recorded at {1}.',
    'Unknown — inferred: the transcript went on after an outcome was recorded at {0}, and has been silent since {1}.',
    // 1.6 D7 (P2a): a stop the parent recorded, in its own word; a run whose every agent was stopped.
    'Stopped — the parent recorded ‘{0}’ at {1}.',
    'Stopped — every agent of this run has a recorded outcome, and none completed: the last attempt of each step was stopped.',
    // 1.6 D2, D7 (P2b): what the workflow journal recorded — a failure, a retry, a replacement.
    'Failed — the workflow journal recorded the failure.',
    'Failed, retried — the workflow journal recorded the failure and started the same step again (agent {0}).',
    'Stopped, replaced — the workflow journal started the same step again (agent {0}) before this agent recorded a result.',
    // 1.6 N4 (P4): a run's own end, as its parent recorded it for its latest launch; a run an agent
    // of which wrote on after it; a run nothing but its launch shows yet.
    'Completed — the parent recorded the end of this run at {0}.',
    'Failed — the parent recorded the failure of this run at {0}.',
    'Stopped — the parent recorded ‘{0}’ for this run at {1}.',
    'Running — inferred: an agent of this run wrote on after the parent recorded its end at {0}.',
    'Running — inferred: the parent launched this run {0} and no agent has written yet.',
    'Unknown — inferred: the parent launched this run at {0}, but no agent of it was ever seen.',
    // 1.6 N3 (P5a): an agent whose last request the API rejected — with the reason the line gave,
    // and without one when it gave none.
    'Unknown — inferred: no result was recorded; the last request, at {0}, was rejected — {1}.',
    'Unknown — inferred: no result was recorded; the last request, at {0}, was rejected.',
    'Running — inferred: the transcript changed {0}; its last request was rejected — {1}.',
    'Running — inferred: the transcript changed {0}; its last request was rejected.',
    // 1.6 D4 (P5b): a run's collector — its agents without a counted reply — by its members' states.
    'Running — inferred: at least one of these agents is running.',
    'Unknown — inferred: not every one of these agents has a recorded outcome, and none is running.',
    'Done — every one of these agents has a recorded outcome, and at least one completed.',
    'Failed — every one of these agents has a recorded outcome, and none completed.',
    'Failed — the workflow journal recorded a failure for each of them.',
    'Stopped — every one of these agents has a recorded outcome, and none completed: the last attempt of each step was stopped.',
    // 1.6 N5 (P6): an agent that went quiet on a tool call names the call.
    'Unknown — inferred: no result was recorded and the transcript has been silent since {0}, after a {1} call; the agent may have been stopped.',
    // 1.6 L4 (P13b): a run's end as Claude Code's own run record states it, its word quoted.
    "Completed — Claude Code's run record says ‘{0}’.",
    "Failed — Claude Code's run record says ‘{0}’.",
    "Stopped — Claude Code's run record says ‘{0}’.",
  ]
  // The run sentences 1.6 replaced are written nowhere any more.
  for (const gone of ['Failed — at least one agent of this run has a recorded failure.',
    'Done — every agent of this run has a recorded result.',
    'Unknown — inferred: not every agent of this run has a recorded result, and none is running.']) {
    assert.equal(src.includes(gone), false, `src/agentTreeBuild.ts still writes: ${gone}`)
    assert.equal(doc.agents.replace(/\s+/g, ' ').includes(gone), false, `docs/agents.md still quotes: ${gone}`)
  }
  const flat = doc.agents.replace(/\s+/g, ' ')
  for (const sentence of quoted) {
    assert.ok(src.includes(`'${sentence}'`) || src.includes(`"${sentence}"`),
      `src/agentTreeBuild.ts no longer writes: ${sentence}`)
    // Every placeholder, {0} and {1} alike, stands for the example the page gives there.
    const pattern = sentence.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\d\\\}/g, '[^|]+?')
    assert.match(flat, new RegExp(pattern), `docs/agents.md does not quote: ${sentence}`)
  }
  // 1.6 D7: the finder knows the stopped states and the ", retried" / ", replaced" twins P2b adds.
  const written = [...src.matchAll(
    /\bt\((['"])((?:Completed|Failed|Running|Unknown|Active|Idle|Done|Stopped)(?:, (?:retried|replaced))? — .*?)\1/g)]
    .map((m) => m[2])
  assert.ok(written.length >= quoted.length, `only ${written.length} state sentences found in src/agentTreeBuild.ts`)
  // A sentence is covered when the page quotes it or its twin: the same sentence without the
  // time at its end, written where the time is unknown — "… recorded ‘{0}’." beside "… recorded
  // ‘{0}’ at {1}." — whichever of the two the page quotes.
  const timeless = (x: string): string | null => {
    const at = / at \{\d\}\.$/.exec(x)
    return at === null ? null : x.slice(0, at.index) + '.'
  }
  const covered = (s: string): boolean => quoted.includes(s)
    || quoted.some((q) => timeless(q) === s) || (timeless(s) !== null && quoted.includes(timeless(s) as string))
  assert.deepEqual(written.filter((s) => !covered(s)), [], 'a state sentence the agents page does not quote')
})

test('docs/agents.md names the O3 rows of the details as the tree builder writes them, and the words for what it never reads', () => {
  // 1.6 O3 (P13a): tool errors, cache misses, compactions, the version and the permission mode — the
  // messages the builder writes and the examples the page quotes of them.
  const src = readDoc('src/agentTreeBuild.ts')
  const flat = doc.agents.replace(/\s+/g, ' ')
  // 1.7 V-A: the Compactions row is one of three whole sentences, one per trigger.
  for (const written of ['Tool errors', '{0} of {1} tool calls', 'Cache misses', '{0} tokens not read from the cache', 'model changed',
    'cache unavailable', 'Compactions', '{0} · last at {1} (manual, {2} → {3})', '{0} · last at {1} (auto, {2} → {3})',
    '{0} · last at {1} (–, {2} → {3})', 'Claude Code version', 'Permission mode']) {
    assert.ok(src.includes(`t('${written}'`), `src/agentTreeBuild.ts no longer writes: ${written}`)
  }
  // 1.6 P15: the examples are the harness's (research/webview-check, the rejected workflow agent's
  // details) — the join of several reasons is the builder's own unit example.
  for (const example of ['`1 of 2 tool calls`', '`tools changed 1`', '`model changed 2 · cache unavailable 1`', '`10.4K tokens not read from the cache`',
    '`1 · last at 11:48 (auto, 13.5K → 3.1K)`', '**Claude Code version**', '**permission mode**', '`bypassPermissions`',
    'no `Tool errors` row rather than a zero nobody counted', 'only the stated ones are summed']) {
    assert.ok(flat.includes(example), `docs/agents.md does not say: ${example}`)
  }
  // The raw-line gates, as both pages promise them.
  for (const page of [doc.agents, doc.privacy]) {
    const text = page.replace(/\s+/g, ' ')
    assert.ok(text.includes('counted on the raw line'), 'a page no longer says the tool errors are counted on the raw line')
    assert.ok(/`permissionMode`[^.]*matched on the raw line/.test(text), 'a page no longer says the permission mode is matched on the raw line')
  }
})

test('docs/agents.md names a run\'s collector as the tree builder writes it: both labels, the sentence of its details, its running count', () => {
  // 1.6 D4 (P5b): the agents of a run without a counted reply are one node — the page says how it
  // is labelled, why it has no figures, and how the running list and its heading count it.
  const src = readDoc('src/agentTreeBuild.ts')
  const flat = doc.agents.replace(/\s+/g, ' ')
  for (const [written, example] of [
    ['{0} agent(s) without a counted reply', '263 agent(s) without a counted reply'],
    ['{0} agent(s) failed before their first reply', '3 agent(s) failed before their first reply'],
    ['These agents were started, but none of them wrote a reply that could be counted — their transcripts hold no response, or only rejected requests.',
      'These agents were started, but none of them wrote a reply that could be counted — their transcripts hold no response, or only rejected requests.'],
  ]) {
    assert.ok(src.includes(`'${written}'`), `src/agentTreeBuild.ts no longer writes: ${written}`)
    assert.ok(flat.includes(example), `docs/agents.md does not quote: ${example}`)
  }
  assert.ok(readDoc('src/webview/main.ts').includes("tr('~{0} of them running'"), 'the page no longer says how many of a collector run')
  for (const claim of ['`~10 of them running`', '`Running now (11)`', '`(~10 of them running)`', '### Agents without a counted reply']) {
    assert.ok(doc.agents.includes(claim), `docs/agents.md does not say: ${claim}`)
  }
})

test('docs/agents.md states the limits the tree, the push and the sanitisers work to', () => {
  const agg = readDoc('src/agg.ts')
  // 2.1.3 (pinned and changed, F3 R2-7): `\{\s*agents:\s*(\d+)\s*\}` — the heatmap has an interval of its own beside it
  // (stated in docs/dashboard.md, the test below this one's claims).
  const throttle = /SECTION_MIN_INTERVAL_MS[^=]*=\s*\{\s*agents:\s*(\d+),\s*heatmap:\s*([\d_]+)\s*\}/.exec(readDoc('src/dashboard.ts'))
  assert.ok(throttle, 'src/dashboard.ts no longer states the push interval of the agents section')
  const heatEvery = Number(throttle[2].replace(/_/g, '')) / 60_000
  assert.ok(flatText(doc.dashboard).includes(`is pushed at most once ${heatEvery === 1 ? 'a minute' : `every ${heatEvery} minutes`} while its figures move`),
    'docs/dashboard.md does not state the heatmap\'s push interval')
  const name = /const NAME_ALPHABET = \/\^(\[[^\]]+\])\+\$\//.exec(agg)
  const id = /const ID_ALPHABET = \/\^(\[[^\]]+\])\+\$\//.exec(agg)
  const depth = /const MAX_SPAWN_DEPTH = (\d+)/.exec(agg)
  assert.ok(name && id && depth, 'src/agg.ts no longer states its agent alphabets and depth cap')
  const host = readDoc('src/extension.ts').replace(/_/g, '')
  const wholeEvery = /export const VMMININTERVALMS = (\d+)/.exec(host)
  // 2.1.3 (pinned and changed, F3 R2-10): `SAVEMS` — the timed save rides the tick (TICK_MS) since.
  const saveEvery = /export const TICKMS = (\d+)/.exec(host)
  const agentSave = /export const AGENTSAVEMS = (\d+)/.exec(host)
  assert.ok(wholeEvery && saveEvery && agentSave, 'src/extension.ts no longer states its rebuild and save intervals')
  const claims: Array<[string, string]> = [
    [`the last **${AGENT_RETENTION_DAYS} days**`, 'what the tree covers'],
    [`**${AGENT_RETENTION_DAYS} days** after its last line`, 'when a record is dropped'],
    // 1.7 F2 (pinned and changed): the cap on the active sessions, and the same cap inside the group
    // of earlier sessions.
    [`At most **${MAX_ROOTS}** sessions are listed as roots, and at most **${MAX_ROOTS}** inside the group of earlier sessions`, 'the session caps'],
    // 1.6 D3 (§7a Q15): the node cap became a window per node and a stated cap on the payload.
    [`at most **${MAX_GROUP_CHILDREN}** of its children at a time`, 'the window of an opened node'],
    [`at most **${MAX_MORE_PAGES}** times`, 'the most "more" steps of one node'],
    [`the "more" steps of at most ${MAX_AGENT_MORE} nodes`, 'the cap on remembered "more" steps'],
    [`at most **${MAX_PAGE_NODES}** nodes`, 'the page payload cap'],
    [`more than **${MAX_TREE_DEPTH}** levels`, 'the depth cap'],
    [`within the last **${RUNNING_WINDOW_MS / 60_000} minutes**`, 'the running window'],
    [`a response within the last ${SESSION_ACTIVE_MS / 60_000} minutes`, 'the active window'],
    [`a response within the last ${ROOT_WINDOW_MS / 3_600_000} hours`, 'which sessions are roots'],
    [`once every **${Number(throttle[1]) / 1000} seconds**`, 'the push interval'],
    [`at most ${MAX_AGENT_EXPANDED} opened nodes`, 'the cap on opened nodes'],
    [`at most **${MAX_RUNNING_LIST}** running agents`, 'the running list cap'],
    [`more than **${RESUMED_AFTER_MS / 1000} seconds** after`, 'how late a line may follow a recorded outcome'],
    [`at least **${MIN_SHORT_ID}** characters`, 'the shortest short id'],
    [`at most **${MAX_RUN_AGENTS}** agents of its journal`, 'the journal agents a run keeps'],
    [`a line of at most ${JOURNAL_PARSE_MAX / 1024} KB without that head`, 'the journal fallback cap'],
    [`from **${SPAN_IN_DAYS_FROM_MS / 3_600_000} hours** on`, 'when a span is written in days'],
    // 1.6 N5 (P6): when a running agent's row says how long it has been silent.
    [`has not changed for **${SILENT_AFTER_MS / 60_000} minutes**`, 'when a running agent\'s silence is stated'],
    // 1.6 N6 (P7): how far back a session's or a run's start is named by its weekday.
    [`within the last **${WEEKDAY_NAMES_WITHIN_MS / 86_400_000} days**`, 'when a start is named by its weekday'],
    // 1.6 L2 (P9): from how long an agent ran on its details say what it used per minute.
    [`From **${PER_MINUTE_FROM_MS / 60_000} minute** on, what it used **per minute**`, 'when an agent\'s pace is stated'],
    // 1.6 L3 (P10a): the 7-day block's rows and its largest agents.
    [`The largest usage first, at most **${WEEK_ROWS}** rows`, 'the rows of the 7-day block'],
    // 1.6 L5 (P11): how often the other sections follow while agents write, and the save cadence.
    [`at most once every **${Number(wholeEvery[1]) / 1000} seconds**, the tree and the status bar at every read`, 'the whole rebuild\'s interval'],
    // 2.1.1 audit (pinned and changed: "… seconds** instead of every 5" while agents ran): A6-4 — the cadence whenever a
    // session writes, and what it was.
    // 2.1.3 (pinned and changed, F3 R2-10): "until then every ${SAVE_MS / 1000} seconds" — the cadence before 2.1.1, a fact
    // of the past now that SAVE_MS is gone; and the tick the save looks at.
    [`the state is saved at most once every **${Number(agentSave[1]) / 1000} seconds** while lines arrive — agents running or not; until then every 5 seconds`, 'the save cadence while a session writes'],
    [`the timed save looks at every tick of the status bar, once every **${Number(saveEvery[1]) / 1000} second**`, 'the tick the timed save rides'],
    [`**The ${TOP_AGENTS} largest agents** by usage`, 'the largest agents the 7-day block names'],
    [`at most ${AGENT_META_MAX_BYTES / 1024} KB`, 'the sidecar size cap'],
    [`at most ${AGENT_NAME_MAX_CHARS} characters of \`${name[1]}\``, 'the type and alias cap'],
    [`a model id from a response at most ${AGENT_MODEL_MAX_CHARS}`, 'the model id cap'],
    [`id at most ${AGENT_ID_MAX_CHARS} characters of \`${id[1]}\``, 'the id cap'],
    [`a whole number from 1 to ${depth[1]}`, 'the spawn depth range'],
    // 1.6 O3 (P13a, §0a.9): the permission modes waiting for a record.
    [`for at most **${PENDING_MODE_MAX}** transcripts, the oldest dropped first`, 'the permission modes kept before a record'],
    // 1.6 L4 (P13b, §0a.12): how much of a run record is read, in what steps, and how much of it is decoded.
    [`only from a regular file of at most ${RUN_RECORD_MAX_BYTES / (1024 * 1024)} MB, never through a link`, 'the run record cap'],
    [`walks the file's bytes in ${RUN_RECORD_CHUNK_BYTES / 1024} KB chunks`, 'the run record\'s chunk'],
    [`decodes a top-level key of at most ${RUN_RECORD_SCALAR_MAX} bytes and, of the seven, a value of at most ${RUN_RECORD_SCALAR_MAX} bytes`, 'what the key-picker decodes'],
    // 1.6 O4 (P14b, §0a.13): the agent hook — how long a call counts, what the reader takes, what the
    // script reads and how far the file grows.
    [`while it is younger than **${HOOK_MAX_AGE_MS / 60_000} minutes**`, 'how long an agent hook call counts'],
    [`at most its last **${HOOK_TAIL_BYTES / 1024} KB**, lines of at most **${HOOK_LINE_MAX_BYTES / 1024} KB**`, 'what the hook reader takes'],
    [`reads at most **${HOOK_STDIN_MAX_BYTES / (1024 * 1024)} MB** of input`, 'the hook script\'s input cap'],
    [`Over **${HOOK_ROTATE_BYTES / 1024} KB** the file is cut to its newest **${HOOK_KEEP_LINES}** lines`, 'the hook mirror\'s cut'],
  ]
  const flat = doc.agents.replace(/\s+/g, ' ')
  for (const [claim, what] of claims) {
    assert.ok(flat.includes(claim), `docs/agents.md does not state ${what}: ${claim}`)
  }
})

test('docs/agents.md says what the group of earlier sessions is, as the tree builds it (1.7 F2)', () => {
  const flat = doc.agents.replace(/\s+/g, ' ')
  for (const claim of [
    '**Active sessions** are the roots, the most recent first; every other session is in one closed row after them',
    'Every session that is not active — idle, or one whose own transcript was never read — sits in one row after the active ones, always the last root: `Earlier sessions (12)`',
    'It is a container, not a thing with a state: it has no glyph',
    'no details and no figures of its own; its second line is what the agents of the sessions it holds came to, their tallies added',
    'or `–` when none of them started an agent',
    '`Active — inferred: an agent of this session is running.`',
    'so a running agent is never inside the group, and the running list above the tree is the same with the group as without it',
    '`- Earlier sessions (12) (40 started · 31 ✓ · 3 ✕ · 6 ↻)`',
    'The group of earlier sessions has no details: a click on its row opens or closes it.',
    'inside the closed group of earlier sessions too',
    '`14 started · … · the 23 most recent sessions of the last 7 days`',
  ]) assert.ok(flat.includes(claim), `docs/agents.md does not say: ${claim}`)
  // The sentences the tree's own words say, word for word.
  const tree = readDoc('src/agentTreeBuild.ts')
  assert.ok(tree.includes("t('Earlier sessions ({0})'"), 'the group is no longer named so')
  assert.ok(tree.includes("t('Active — inferred: an agent of this session is running.')"))
  assert.equal(flat.includes('Only the sessions show until you open one'), false, 'docs/agents.md still says only the sessions show')
  assert.ok(doc.dashboard.replace(/\s+/g, ' ').includes('only the active sessions show, every other session in one closed row after them'),
    'docs/dashboard.md\'s agents row does not name the group')
})

test('the pages say what a colour means in the Agents section — an outcome, not a pace — and that it is never the only carrier (1.7 F4)', () => {
  const flat = (text: string): string => text.replace(/\s+/g, ' ')
  const sentence = 'In the Agents section a colour means an outcome — green done, yellow unknown, red failed, blue running —, not a pace: on the quota cards yellow and red say how fast a window fills.'
  assert.ok(flat(doc.agents).includes(sentence), 'docs/agents.md does not say what a colour means there')
  assert.ok(flat(doc.numbers).includes(sentence), 'docs/numbers.md does not say what a colour means in the Agents section')
  for (const claim of [
    'mixed 60 : 40 with the text colour',
    'at least 4.5:1 against the sidebar and against a row\'s hover background on Dark Modern, Light Modern, 2026 Dark and 2026 Light',
    'a stop\'s name (`■`, dim) and a superseded attempt\'s (faded) stay in the text colour',
    'The row that is open — its details under it — is in the text colour too',
    'the colour is the third carrier, never the only one',
    'the state colours give way to it',
    '`started`, `↻` and `■` stay in the figures\' dim tone',
    'the unknown `?` in the yellow an unknown agent\'s name wears',
  ]) assert.ok(flat(doc.agents).includes(claim), `docs/agents.md does not say: ${claim}`)
  const dashboard = flat(doc.dashboard)
  assert.ok(dashboard.includes('the third carrier beside the glyph and the words, never the only one'), 'docs/dashboard.md does not name the colours')
  assert.ok(dashboard.includes('the names and the tallies in its text colour, the state colours giving way'), 'docs/dashboard.md does not say forced colours win')
  // The mix the pages quote is the stylesheet's.
  const css = readDoc('src/dashboard.ts')
  for (const state of ['done', 'unknown', 'failed', 'running']) assert.ok(new RegExp(`--ag-c-${state}: color-mix\\(in srgb, [^;]+ 60%, var\\(--vscode-foreground\\)\\);`).test(css), state)
})

test('the pages say what the tree\'s guide lines are — the explorer\'s indent-guide colour, decoration, behind the rows, stopping at an open panel (1.8 L-4), the text colour in forced colours (1.7 F6)', () => {
  const flat = (text: string): string => text.replace(/\s+/g, ' ')
  const agents = flat(doc.agents)
  for (const claim of [
    '**Guide lines.** Lines connect every child to its parent',
    'the last child\'s line ends at its stub (`└`)',
    'The roots — the sessions and the group of earlier sessions — have none, and neither have the running list and the 7-day block',
    'in the colour the theme gives the explorer\'s indent guides (`tree.indentGuidesStroke`',
    '2.50:1 against the sidebar on Dark Modern, 2.21:1 on Light Modern',
    // 1.8 L-4 (pinned and changed: "… and pass behind an open details panel"): the lines stop at the panel,
    // which paints no colour of its own.
    'they never cross a word, a glyph, a toggle or the open row\'s edge, and change no row\'s height or width',
    'At an open details panel they stop: a line that runs past the panel ends a pixel above its border and goes on a pixel below it',
    'the panel paints no colour of its own — it shows the page\'s own background wherever the view stands, in the side bar or dragged into the panel area',
    'They are decoration only — nothing to read, nothing to copy',
    'In a forced-colours theme they are in the text colour.',
    'the guide lines the text colour',
  ]) assert.ok(agents.includes(claim), `docs/agents.md does not say: ${claim}`)
  const dashboard = flat(doc.dashboard)
  assert.ok(dashboard.includes('the tree\'s guide lines, which connect every child to its parent in the theme\'s indent-guide colour, are decoration only'),
    'docs/dashboard.md does not name the guide lines')
  assert.ok(dashboard.includes('the open row and the guide lines in the system\'s colours'), 'docs/dashboard.md does not say how forced colours draw them')
  // The token the pages name is the stylesheet's, and so is the forced colour.
  const css = readDoc('src/dashboard.ts')
  assert.ok(css.includes('--ag-guide: var(--vscode-tree-indentGuidesStroke, var(--rule));'), 'the lines no longer take the indent-guide token')
  assert.ok(css.includes('.agtree ul[role="group"] > li::before, .agtree ul[role="group"] > li::after { border-color: CanvasText; }'))
  // 1.8 L-4: the gap is the stylesheet's, and the panel has no background of its own.
  assert.ok(css.includes('.agtree ul[role="group"] > li.ag-gap::before { clip-path: polygon('), 'the lines no longer stop at the panel: say it in the docs')
  assert.equal(agents.includes('pass behind an open details panel'), false, 'docs/agents.md still says the lines pass behind the panel')
})

test('the agent hook is documented as it works: installed by you, removed by you, Node.js required, the tree\'s words (1.6 O4)', () => {
  const flat = (text: string): string => text.replace(/\s+/g, ' ')
  const agents = flat(doc.agents)
  const privacy = flat(doc.privacy)
  // The command, as the palette shows it, on the commands page and on the agents page.
  const command = manifest.contributes.commands.find((c) => c.command === 'tokenPace.showAgentHookSetup')
  assert.ok(command, 'the manifest has no tokenPace.showAgentHookSetup')
  assert.equal(command.title, 'Set Up the Agent Hook…')
  assert.ok(doc.commands.includes('| `Token Pace: Set Up the Agent Hook…` |'), 'docs/commands.md has no row for the command')
  assert.ok(agents.includes('*Token Pace: Set Up the Agent Hook…*'), 'docs/agents.md does not name the command')
  // Installed by you, removed by you; nothing written into ~/.claude; Node.js on the PATH.
  for (const [page, text] of [['agents', agents], ['privacy', privacy]] as const) {
    assert.ok(/\*\*installed by you, removed by you\*\*/i.test(text), `docs/${page}.md does not say it is installed and removed by you`)
    assert.ok(text.includes('never writes into `~/.claude`'), `docs/${page}.md does not say nothing is written into ~/.claude`)
  }
  for (const claim of ['**Node.js on the PATH** Claude Code runs its hooks with', 'there is no fallback without it',
    '`node "<globalStorage>/agent-hook.js" "<globalStorage>/agent-hook.jsonl"`',
    'In Claude Code\'s auto mode no permission dialog is shown, so no wait is reported.',
    'The marker is shown when Claude Code reports it', '`waiting for approval`', '`waiting for input`',
    '`The agent hook reported at 14:21: waiting for approval.`', 'the row `Agent hook` — `waiting for approval at 14:21`',
    'a marker, never a state', '`fetch(`']) {
    assert.ok(agents.toLowerCase().includes(claim.toLowerCase()), `docs/agents.md does not say: ${claim}`)
  }
  // The four events the snippet installs are the ones the page names, and PostToolUse is not among them.
  for (const event of HOOK_EVENTS) assert.ok(agents.includes(`\`${event}\``), `docs/agents.md does not name ${event}`)
  assert.equal(/PostToolUse/.test(doc.agents + doc.privacy), false, 'a page names PostToolUse, which the hook does not install')
  // The sentences and the row quoted on the page are the ones the tree builder writes.
  const src = readDoc('src/agentTreeBuild.ts')
  for (const key of ["t('The agent hook reported at {0}: waiting for approval.'", "t('waiting for approval')", "t('waiting for input')",
    "t('Agent hook')"]) {
    assert.ok(src.includes(key), `src/agentTreeBuild.ts no longer writes ${key}`)
  }
  // The setup document says what the page says it says.
  const setup = flat(hookSetupDocument('/x/globalStorage/frederik.token-pace', 'linux'))
  for (const claim of ['Token Pace writes nothing into `~/.claude`', 'Node.js on the PATH', 'no fallback', 'Delete the four entries',
    '`agent-hook.jsonl` then stops growing, and its lines stop counting after 30 minutes.']) {
    assert.ok(setup.includes(claim), `the setup document does not say: ${claim}`)
  }
})

test('the pages list what Clear Stored Data offers — the agent hook\'s mirror among it — and say its script stays (1.6 P16)', () => {
  const flat = (text: string): string => text.replace(/\s+/g, ' ')
  const exp = flat(doc.export)
  const para = exp.slice(exp.indexOf('**Clear Stored Data…**'), exp.indexOf('**Uninstalling**'))
  assert.ok(para.length > 100, 'docs/export.md has no Clear Stored Data paragraph')
  // Every file the list names by its file name is named on the page, in backticks.
  // 1.8 P10 (§0a.7, pinned and changed): the keep-warm accounting joins the list. 1.10 P3 (§0a.1, pinned and
  // changed): and the prompt list.
  const keys: StoredKey[] = ['state', 'quota', 'history', 'mirror', 'hookMirror', 'keepWarm', 'prompts']
  for (const key of keys) {
    const file = /\(([^)]+)\)$/.exec(labelOf(key))?.[1]
    assert.ok(file, `the list's label of ${key} names no file`)
    assert.ok(para.includes(`\`${file}\``), `docs/export.md does not list ${file}`)
  }
  for (const claim of ['the [agent hook](agents.md#the-agent-hook)\'s mirror (`agent-hook.jsonl`)',
    'Deleting the agent hook\'s mirror is safe — its script writes the file again on the next hook call',
    'The script itself, `agent-hook.js`, is not in the list, and the note under the mirror says so: it stays while the hook is installed',
    'and goes with the extension\'s storage when Token Pace is uninstalled', '`tokenPace.writeQuotaCache`']) {
    assert.ok(para.includes(claim), `docs/export.md does not say: ${claim}`)
  }
  const row = doc.commands.split('\n').find((l) => l.startsWith('| `Token Pace: Clear Stored Data…` |')) ?? ''
  assert.ok(row.includes('the agent hook\'s mirror `agent-hook.jsonl`') && row.includes('`agent-hook.js` stays while the hook is installed and goes with the storage on uninstall'), row)
  const agents = flat(doc.agents)
  for (const claim of ['*Clear Stored Data…* lists `agent-hook.jsonl` among what it can delete', '`agent-hook.js` stays while the hook is installed and goes with the storage on uninstall',
    '`agent-hook.jsonl` then stops growing, and its lines stop counting after 30 minutes']) {
    assert.ok(agents.includes(claim), `docs/agents.md does not say: ${claim}`)
  }
})

test('the pages quote the Quick Pick\'s agent summary as the view writes it — "Last 7 days: " first (1.6 P16)', () => {
  const flat = (text: string): string => text.replace(/\s+/g, ' ')
  assert.ok(readDoc('src/textViews.ts').includes("t('Last 7 days: {0}', tallyText(tally))"), 'the view no longer writes the label: say it in the docs')
  assert.ok(flat(doc.agents).includes('`Last 7 days: 14 started · 5 ✓ · 2 ✕ · …`'), 'docs/agents.md does not quote the summary')
  assert.ok(flat(doc.dashboard).includes('*Last 7 days: 14 started · 5 ✓ · 2 ✕ · …*'), 'docs/dashboard.md does not quote the summary')
  for (const [page, text] of [['agents', doc.agents], ['dashboard', doc.dashboard]] as const) {
    assert.equal(/· … · last 7 days[`*]/.test(flat(text)), false, `docs/${page}.md still quotes the ' · last 7 days' tail`)
  }
})

test('docs/dashboard.md says a forced-colours theme paints the pressed chips in the highlight colours, as the page\'s rule does (1.6 P16)', () => {
  assert.ok(readDoc('src/dashboard.ts').includes('  button[aria-pressed="true"]:not(.ag-row) { forced-color-adjust: none; background: Highlight; color: HighlightText; border-color: Highlight; outline-color: CanvasText; }'),
    'the rule moved: say it in the docs')
  // 1.7 F1 (pinned and changed: "a range, a provider, a model, …"): the providers are no chips of the
  // filter bar any more; the provider switch's buttons are chips like the others.
  assert.ok(doc.dashboard.replace(/\s+/g, ' ').includes('every pressed chip of the page (a button of the provider switch, a range, a model, the custom dates, the cache switch, the chart\'s `subagents` and cost line, the heatmap\'s metric, the hours\' zone) in the highlight colours'),
    'docs/dashboard.md does not say how a pressed chip looks in a forced-colours theme')
  // 1.7 D-B (pinned and changed: "A pressed chip is the one element the page takes out of the theme's
  // adjustment, …"): the chart's bands by model are taken out too. 1.8 L-5 (pinned and changed: "… are
  // the two things …"): and a thin subagents' band of the split.
  assert.ok(readDoc('src/dashboard.ts').includes('  .band:not(.sp-main, .sp-sub) { forced-color-adjust: none;'),
    'the bands by model are no longer taken out of the adjustment: say it in the docs')
  assert.ok(readDoc('src/dashboard.ts').includes('  .band.sp-sub.band-thin { forced-color-adjust: none; outline: none; background: repeating-linear-gradient(90deg, CanvasText 0 1px, Canvas 1px 3px); }'),
    'a thin subagents\' band is no longer striped: say it in the docs')
  assert.ok(doc.dashboard.replace(/\s+/g, ' ').includes('A pressed chip, a band of the chart by model and a thin subagents\' band of the split are the three things the page takes out of the theme\'s adjustment, and they wear nothing but the theme\'s own system colours'),
    'docs/dashboard.md does not say what the page takes out of the theme\'s adjustment')
  assert.ok(doc.dashboard.replace(/\s+/g, ' ').includes('a subagents\' band drawn under 4 px tall, which its ring would fill whole, as vertical stripes instead, one pixel of the text colour in three'),
    'docs/dashboard.md does not say how a thin subagents\' band is drawn in a forced-colours theme')
  assert.equal(doc.dashboard.replace(/\s+/g, ' ').includes('are the two things the page takes out'), false,
    'docs/dashboard.md still names two things taken out of the adjustment')
  assert.equal(doc.dashboard.replace(/\s+/g, ' ').includes('one element the page takes out of the theme\'s adjustment'), false,
    'docs/dashboard.md still says the pressed chip is the one element taken out')
})

test('docs/dashboard.md says a forced-colours theme draws the chart\'s bands by model as patterns in its two colours, as the page\'s rules do (1.7 D-B)', () => {
  const style = readDoc('src/dashboard.ts')
  for (const rule of ['.band.r0:not(.sp-main, .sp-sub) { background: CanvasText; }',
    '.band.r1:not(.sp-main, .sp-sub) { background: repeating-linear-gradient(45deg, CanvasText 0 2px, Canvas 2px 4px); }',
    '.band.r2:not(.sp-main, .sp-sub) { background: repeating-linear-gradient(135deg, CanvasText 0 2px, Canvas 2px 4px); }',
    '.band.r4:not(.sp-main, .sp-sub) { background: repeating-linear-gradient(0deg, CanvasText 0 2px, Canvas 2px 4px); }',
    '.band.rother:not(.sp-main, .sp-sub) { background: radial-gradient(CanvasText 1px, Canvas 1.2px);',
    'outline: 1px solid Canvas; outline-offset: -1px;',
    // 1.7 P7b: the ring is kept off a band drawn under 4 px tall, which the script marks `band-thin`.
    '.band:not(.sp-main, .sp-sub, .band-thin) { outline: 1px solid Canvas; outline-offset: -1px; }',
    '.band.band-thin.rother:not(.sp-main, .sp-sub) { background-position: 0 50%; }']) {
    assert.ok(style.includes(rule), 'the forced-colours rule of the bands moved: say it in the docs — ' + rule)
  }
  assert.ok(readDoc('src/webview/main.ts').includes('const BAND_THIN_PX = 4;'), 'the height of a thin band moved: say it in the docs')
  const dash = doc.dashboard.replace(/\s+/g, ' ')
  for (const claim of ['the bands are drawn as patterns in the theme\'s two colours, the text colour and the page colour, whatever the style',
    'the largest model of a provider solid in the text colour, then 45° stripes, 135° stripes, cross-hatch, horizontal lines, and dots for `other`',
    'each band ringed by the page colour so two bands side by side stay two',
    'all but a band drawn under 4 px tall, which the ring would cover whole: it keeps its pattern or its solid fill alone, the dots of `other` in its middle',
    'the provider is told by the legend\'s headings, the band\'s tooltip and the order of the bands in a column']) {
    assert.ok(dash.includes(claim), 'docs/dashboard.md does not say: ' + claim)
  }
})

test('the status bar pages, the settings page and the setting itself name the agents entry as the status bar writes it (1.6 O1)', () => {
  const on = sanitize({ 'tokenPace.statusBar.show': ['agents'] })
  const item = (n: number) => buildItems({
    quotas: [], agg: { sum: () => { throw new Error('unused') }, cost: () => { throw new Error('unused') } },
    cfg: on, now: 0, forecasts: new Map(), role: 'single', scanning: false, consent: 'granted',
    agents: { running: n, now: [], more: 0 },
  })[0]
  const three = item(3).text
  const one = item(1).text
  const many = item(22).text
  assert.deepEqual([three, one, many], ['~3 running', '~1 running', '~22 running'])
  // The entry is listed wherever the entries are, and its two texts are the ones the code writes.
  // (1.8 A5, pinned and changed: the lists end with `cache` now, after `agents`.)
  assert.match(doc.statusBar, /`forecast`, `budget`, `agents`, `cache`\. The array order/)
  assert.ok(doc.statusBar.includes(`\`${three}\`, \`${one}\``), 'docs/status-bar.md does not quote the entry')
  assert.ok(doc.statusBar.split('\n').some((l) => l.startsWith(`| \`${three}\` / \`${one}\` |`)), 'docs/status-bar.md has no row for the entry')
  for (const text of [three, one]) {
    assert.ok(STATES.split('\n').some((l) => l.startsWith(`| \`${text}\` |`)), `docs/status-bar-states.md has no row for ${text}`)
  }
  assert.match(doc.settings, /`forecast`, `budget`, `agents`, `cache`\. Empty hides the bar/)
  assert.match(doc.agents, /`agents` in `tokenPace\.statusBar\.show` — off by default/)
  // Off by default, and the example in its description is the entry's own text, in both languages.
  const setting = properties['tokenPace.statusBar.show'] as { default?: string[]; items?: { enum?: string[]; enumDescriptions?: string[] } }
  assert.equal(setting.default?.includes('agents'), false)
  const at = setting.items?.enum?.indexOf('agents') ?? -1
  assert.ok(at >= 0)
  assert.ok(setting.items?.enumDescriptions?.[at]?.includes(`“${many}”`), setting.items?.enumDescriptions?.[at])
  const bundle = JSON.parse(readDoc('l10n/bundle.l10n.de.json')) as Record<string, string>
  const de = JSON.parse(readDoc('package.nls.de.json')) as Record<string, string>
  assert.ok(de['config.statusBar.show.enum.agents'].includes(`“${bundle['~{0} running'].replace('{0}', '22')}”`),
    de['config.statusBar.show.enum.agents'])
})

test('docs/status-bar.md quotes the settings\' own examples of the bar, word for word — the reset word, the weekday, the period (1.10 B3)', () => {
  // 1.10 B3: the manifest's examples are what the bar prints (T15 holds them in every language); the page quotes the
  // English ones, so a reader who compares the two finds the same text.
  const english = JSON.parse(readDoc('package.nls.json')) as Record<string, string>
  const flat = doc.statusBar.replace(/\s+/g, ' ')
  for (const key of ['config.resetFormat.enum.relative', 'config.resetFormat.enum.absolute', 'config.resetFormat.enum.both',
    'config.density.enum.full', 'config.density.enum.compact', 'config.summary.period.enum.today']) {
    const examples = [...english[key].matchAll(/“([^”]+)”/g)].map((m) => m[1])
    assert.ok(examples.length > 0, key)
    for (const ex of examples) assert.ok(flat.includes(`\`${ex}\``), `docs/status-bar.md does not quote ${key}'s ${ex}`)
  }
  // 1.13 P6 (pinned and changed: `· Reset um 06:00` → the label form `· Reset: 06:00`, and the weekday's form — §3 B5).
  assert.ok(flat.includes('a German bar says `· Reset in 2h14m`, `· Reset: 06:00`, and `· Reset: Mo 06:00` a day or more ahead'))
  const deNls = JSON.parse(readDoc('package.nls.de.json')) as Record<string, string>
  assert.ok(deNls['config.resetFormat.enum.absolute'].includes('“CC 5h 25% · Reset: 06:00”, “· Reset: Mo 06:00”'), 'the German settings quote another reset form than the page')
})

test('docs/dashboard.md and docs/numbers.md name the subagent share of a window and the agent entries against the buckets, as the views write them', () => {
  // 1.6 N7 (P10b): the words the view model, the markdown and the page write, taken from the sources that write them.
  // 1.10 B2 D6 (pinned and changed: "Agent records, last 7 days", "a record keeps a whole agent"): an agent entry.
  const model = readDoc('src/viewModel.ts')
  const text = readDoc('src/textViews.ts')
  const page = readDoc('src/webview/main.ts')
  for (const [src, written] of [
    [model, 'Subagents {0} of {1} counted here ({2})'],
    [model, 'The two differ by construction: an agent entry keeps a whole agent, a bucket the hour of each reply.'],
    [text, '{0}: subagents {1} of {2} counted here ({3})'],
    [page, 'Agent entries, last 7 days'], [page, 'Subagent tokens in the hour buckets, last 7 days'],
  ] as Array<[string, string]>) assert.ok(src.includes(`'${written}'`), `a source no longer writes: ${written}`)
  const dash = readDoc('docs/dashboard.md').replace(/\s+/g, ' ')
  for (const claim of ['`Subagents 4.7M of 5.5M counted here (86 %)`', '`5 h: subagents 4.7M of 5.5M counted here (86 %)`',
    'a share of **tokens**, never of the quota', 'never moves the window\'s percentage', 'both figures carry `≈`',
    'every Codex window have no such line', '`Current 5 h window` and `Current 7 d window`', '`<1 %` or `>99 %`',
    '`Agent entries, last 7 days`', '`Subagent tokens in the hour buckets, last 7 days`',
    '*the two differ by construction: an agent entry keeps a whole agent, a bucket the hour of each reply*']) {
    assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  }
  const numbers = doc.numbers.replace(/\s+/g, ' ')
  for (const claim of ['| Subagent share of a Claude window (`Subagents 4.7M of 5.5M counted here (86 %)`) |',
    'A share of tokens, **never of the quota**', '`≈` on both figures', 'Claude only',
    '| Agent entries against subagent hour buckets (data quality) |', 'an agent entry keeps a whole agent, a bucket the hour of each reply',
    // Review 3: the buckets' figure is marked as the view model marks it (dataQuality.agents.buckets).
    'the buckets\' figure `≈` once those seven days reach below the hour buckets\' roll-up']) {
    assert.ok(numbers.includes(claim), `docs/numbers.md does not say: ${claim}`)
  }
})

test('docs/dashboard.md and docs/numbers.md say a model window\'s share counts that window\'s models, and when no card has the line', () => {
  // 1.6 P10c (the lead's calls on P10b Q1/Q2, Review 3 #1): both figures of a model window by its
  // family; no line anywhere without an agent in the seven days, a measured zero with one.
  const model = readDoc('src/viewModel.ts')
  assert.ok(/function claudeFamily\(/.test(model) && /function windowFamily\(/.test(model), 'the family match moved: say it in the docs')
  const dash = readDoc('docs/dashboard.md').replace(/\s+/g, ' ')
  for (const claim of ['For a model window — `7 d Opus` — both figures count only that window\'s models',
    'the Claude models of its family, whatever their version (`claude-opus-4-6`, `claude-opus-5`, `claude-3-opus` for Opus)',
    'a model window whose family nothing was counted for in its hours has no line',
    'as long as an agent ran anywhere in the last seven days',
    'with no agent record and no subagent hour bucket in those seven days no card has the line at all']) {
    assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  }
  const numbers = doc.numbers.replace(/\s+/g, ' ')
  for (const claim of ['for a model window (`7 d Opus`) both figures of that window\'s models only — the Claude models of its family',
    'on no card while the last seven days hold no agent record and no subagent hour bucket']) {
    assert.ok(numbers.includes(claim), `docs/numbers.md does not say: ${claim}`)
  }
})

test('docs/agents.md gives a collector\'s figures in a run\'s order, and a part taken off the line as a screen reader hears it', () => {
  // 1.6 P10c (the lead's calls on Wave C): the collector's second line is usage · tally · duration;
  // a figure the fit took off is read as if it stood on the line (Review 3 #2).
  const flat = doc.agents.replace(/\s+/g, ' ')
  for (const claim of ['`– · 263 started · 250 ✓ · 3 ✕ · ~10 ● · –`', 'a session\'s, a run\'s or a collector\'s span or duration',
    'its usage, its [tally](#the-tally), then its duration, the trailing `–` the first part to give way',
    'read as if they stood on it: `own 32K, agents 166K, 49 min 00 s`']) {
    assert.ok(flat.includes(claim), `docs/agents.md does not say: ${claim}`)
  }
  for (const gone of ['Its second line ends on its [tally]']) {
    assert.equal(flat.includes(gone), false, `docs/agents.md still says: ${gone}`)
  }
})

test('docs/agents.md and docs/dashboard.md name the 7-day block as the page writes it, and say what it does not add up', () => {
  // 1.6 L3 (P10a): the words the page and the markdown write, taken from the sources that write them.
  const page = readDoc('src/webview/main.ts')
  const text = readDoc('src/textViews.ts')
  const build = readDoc('src/agentTreeBuild.ts')
  for (const [src, written] of [
    [page, 'Last 7 days'], [page, 'Last 7 days · where the agent tokens went'], [page, 'Type · model'], [page, 'Median per agent'],
    [page, '~Cost'], [page, 'All agents'], [page, 'No agent of the last 7 days has a counted request.'],
    [page, 'not every agent has a price: the sum is a lower bound'], [text, 'The {0} largest agents'], [build, '{0} other combinations'],
  ] as Array<[string, string]>) assert.ok(src.includes(`'${written}'`), `a source no longer writes: ${written}`)
  const flat = doc.agents.replace(/\s+/g, ' ')
  for (const claim of ['## Last 7 days', '`Last 7 days` ▸', '**Last 7 days · where the agent tokens went**', '*Type · model*', '*Agents*',
    '*Usage*', '*Share*', '*Median per agent*', '*~Cost*', '`tokenPace.showCost`', '(`3 other combinations`)', '*All agents*',
    '*not every agent has a price: the sum is a lower bound*', '`No agent of the last 7 days has a counted request.`',
    '### Last 7 days · where the agent tokens went', '#### The 5 largest agents', 'at its **whole usage**',
    'are not added to each other', 'the rates of its model on the day of its last counted reply',
    'written with more than one model', 'they count against its cap of nodes']) {
    assert.ok(flat.includes(claim), `docs/agents.md does not say: ${claim}`)
  }
  const dash = readDoc('docs/dashboard.md').replace(/\s+/g, ' ')
  for (const claim of ['a `Last 7 days` button', '(agents.md#last-7-days)', 'the 7-day block\'s largest agents', 'the 7-day block\'s disclosure']) {
    assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  }
})

test('docs/agents.md names sessions and runs by their start, rows as two lines in time order, and what a screen reader gets', () => {
  // 1.6 N6 (P7, the lead's notes): the names by start time, the short model, the newest first, the
  // two-line row; N9: the words for a screen reader, the 24 px targets, the forced-colours theme.
  const src = readDoc('src/agentTreeBuild.ts')
  for (const written of ['Session {0} · {1}', 'Workflow run {0} · {1}', 'Workflow run {0}']) {
    assert.ok(src.includes(`'${written}'`), `src/agentTreeBuild.ts no longer writes: ${written}`)
  }
  const flat = doc.agents.replace(/\s+/g, ' ')
  for (const claim of ['`Session Tue 14:20 · 9d0eb37a`', '`Session 2026-09-01 14:20 · 9d0eb37a`', '`Session 9d0eb37a`',
    '`Workflow run Tue 00:19 · cfe7718d`', '`Session 9d0eb37a · Workflow run cfe7718d`', 'plain time order, the newest start first',
    '`Explore · opus-5 · 94f3`', '`Explore · claude-opus-5 · 94f3`', '**Each row is two lines.**', 'no figure is ever cut in two',
    '`running, derived`', '`since 14:20`', '24 × 24 px', 'forced-colours theme', 'it runs no clock',
    '`~10 of them running` in the clock\'s place', '`tokenPace.timezone`']) {
    assert.ok(flat.includes(claim), `docs/agents.md does not say: ${claim}`)
  }
  for (const gone of ['Siblings are ordered by when they started', 'A row carries no lower-bound mark', 'The tree\'s rows carry no mark',
    '`Workflow cfe7718d`']) {
    assert.equal(flat.includes(gone), false, `docs/agents.md still says: ${gone}`)
  }
})

// 1.6 P7b (the lead's call on the P7 pictures): what gives way on a row's name and in which order,
// the order of a session's and a run's figures, and a superseded row's glyph at full strength.
test('docs/agents.md says what gives way on a name — the model, the project, the id, never the type or the time — and the order of a run\'s figures', () => {
  const flat = doc.agents.replace(/\s+/g, ' ')
  for (const claim of ['`workflow-subagent · opus-… · f6a7`', '`workflow-subagent · f6a7`', 'so a run never loses the time it is named by',
    '`Wo… 2026-09-03 11:57 · 0…`', 'and still never the time', '`88.2K · 6 started · 2 ✓ · 1 ✕ · 19 min 50 s`',
    'after the usage and before the span or the duration', 'the glyph keeps its full strength', 'its name faded to 65 %']) {
    assert.ok(flat.includes(claim), `docs/agents.md does not say: ${claim}`)
  }
  for (const gone of ['its glyph and its name faded to 65 %', 'then the name\'s first part', 'never the model or the short id',
    'A session\'s and a run\'s tally end the second line']) {
    assert.equal(flat.includes(gone), false, `docs/agents.md still says: ${gone}`)
  }
  // The page's rules the page says them by: the model's least room, the order of the parts.
  const page = readDoc('src/webview/main.ts')
  assert.ok(/const AGENT_MODEL_ROOM_EM = 1\.9;/.test(page), 'the model\'s least room changed: say it in docs/agents.md')
})

// 1.6 L1 (P8): the keyboard of the tree — one stop of the Tab key, the tree pattern's keys — in a
// table the page's own key handling is held to, key by key.
test('docs/agents.md lists the keys of the agent tree, and the page handles exactly those', () => {
  const page = readDoc('src/webview/main.ts')
  const at = page.indexOf('function agentKeyMove(')
  assert.ok(at >= 0, 'the page no longer has agentKeyMove')
  const body = page.slice(at, page.indexOf('\n}\n', at))
  assert.deepEqual([...body.matchAll(/case '([^']+)':/g)].map((m) => m[1]),
    ['ArrowDown', 'ArrowUp', 'Home', 'End', 'ArrowRight', 'ArrowLeft', 'Enter', ' '], 'the tree\'s keys changed: say it in docs/agents.md')
  const flat = doc.agents.replace(/\s+/g, ' ')
  for (const claim of ['### The keyboard', 'one stop of the `Tab` key', '| `↓` / `↑` | the next / the previous item shown |',
    '| `Home` / `End` | the first / the last item shown |', '| `→` | on a closed node, opens it; on an open one, moves to its first child |',
    '| `←` | on an open node, closes it; elsewhere, moves to the node above |', '| `Enter` / `Space` |', '**Moving selects nothing**',
    '*Copy ID* button', 'else on the nearest item above it that is still shown', '`3 of 165`']) {
    assert.ok(flat.includes(claim), `docs/agents.md does not say: ${claim}`)
  }
  for (const gone of ['since the toggle and the row are buttons of their own', 'on the running list\'s row or on the tree\'s, whichever it was on']) {
    assert.equal(flat.includes(gone), false, `docs/agents.md still says: ${gone}`)
  }
  const dash = readDoc('docs/dashboard.md').replace(/\s+/g, ' ')
  assert.ok(dash.includes('one stop of the `Tab` key'), 'docs/dashboard.md does not say the tree is one stop of the Tab key')
  assert.equal(dash.includes('its toggle and its row are buttons of their own'), false, 'docs/dashboard.md still calls the toggle and the row buttons')
})

test('docs/agents.md says why an output is a lower bound as measured, in the words the details use, and no row line points to it', () => {
  // 1.6 D10 (P6): the lower bound's cause, counted on the measuring machine — replacing 1.5's
  // "almost every finished agent", which the count contradicts — and the details' note as the
  // builder writes it. The line under the tree that pointed to the details is gone.
  const src = readDoc('src/agentTreeBuild.ts')
  assert.ok(src.includes("t('⚠ lower bound — {0} of {1} replies unfinished'"), 'the builder no longer writes the reason')
  const flat = doc.agents.replace(/\s+/g, ' ')
  for (const claim of ['`⚠ lower bound — 2 of 41 replies unfinished`', '**293 of 925 agents (32 %)**', '**201 of them exactly one**',
    '**455 of the 477**', 'only **22** were the file\'s last reply', '`silent for 4 min`', '`1 h 05 min`']) {
    assert.ok(flat.includes(claim), `docs/agents.md does not say: ${claim}`)
  }
  for (const gone of ['almost every finished', 'Output figures in the details marked ⚠ are lower bounds.', 'nearly always mid-reply']) {
    assert.equal(flat.includes(gone), false, `docs/agents.md still says: ${gone}`)
  }
  assert.equal(readDoc('docs/counting.md').replace(/\s+/g, ' ').includes('Almost every finished subagent'), false,
    'docs/counting.md still calls almost every finished subagent a lower bound')
})

test('both export dialogs say that tool names are about to leave the machine', () => {
  // The documented rule for the save dialog: it names what is about to be written, because that
  // is the last moment to say no. The tool table is the newest thing in both files — names as
  // the transcript spells them, MCP names included — so neither dialog may stay quiet about it.
  const src = readDoc('src/nativeViews.ts')
  for (const command of ['tokenPace.exportCsv', 'tokenPace.exportJson']) {
    const at = src.indexOf(`registerCommand('${command}'`)
    assert.ok(at >= 0, `src/nativeViews.ts no longer registers ${command}`)
    const block = src.slice(at, src.indexOf('}),', at))
    assert.match(block, /[Tt]ool names/, `the ${command} save dialog does not mention tool names`)
  }
})

test('both export dialogs say that the agents\' ids and types are about to leave the machine (1.6 O2)', () => {
  // The same rule as for the tool names: the agents file and `agents[]` are named before
  // anything is written, the file with its suffix, the array with its name.
  const src = readDoc('src/nativeViews.ts')
  const block = (command: string): string => {
    const at = src.indexOf(`registerCommand('${command}'`)
    assert.ok(at >= 0, `src/nativeViews.ts no longer registers ${command}`)
    return src.slice(at, src.indexOf('}),', at))
  }
  assert.ok(block('tokenPace.exportCsv').includes("t('Agent ids and types go into a third file beside it (.agents.csv).')"),
    'the CSV save dialog does not name the agents file')
  assert.ok(block('tokenPace.exportCsv').includes('AGENTS_FILE_SUFFIX'), 'the CSV export writes no agents file')
  assert.ok(block('tokenPace.exportJson').includes("t('Agents are included as agents[].')"),
    'the JSON save dialog does not name agents[]')
  // docs/export.md quotes both sentences as the dialogs say them.
  const flat = (x: string): string => x.replace(/\s+/g, ' ')
  for (const sentence of ['Agent ids and types go into a third file beside it (.agents.csv).', 'Agents are included as agents[].']) {
    assert.ok(flat(doc.export).includes(sentence), `docs/export.md does not quote "${sentence}"`)
  }
})

test('docs/export.md lists every column of the agents file, the schema version and the note on agents[] (1.6 O2)', () => {
  const flat = (x: string): string => x.replace(/\s+/g, ' ')
  const block = /```\n(agentId,[\s\S]*?)```/.exec(doc.export)
  assert.ok(block, 'docs/export.md has no column block for the agents file')
  assert.deepEqual((block as RegExpExecArray)[1].split(/[\s,]+/).filter(Boolean), [...AGENTS_CSV_COLUMNS])
  assert.ok(doc.export.includes(`\`schema_version\` is \`${EXPORT_SCHEMA_VERSION}\``),
    `docs/export.md does not state schema version ${EXPORT_SCHEMA_VERSION}`)
  assert.ok(flat(doc.export).includes('agents[] holds the agent records whose activity overlaps the exported range\'s days, within '
    + `the agent tables' ${AGENT_RETENTION_DAYS}-day retention; ids, names and counts only — never a path, a description or a prompt`),
  'docs/export.md does not quote the note on agents[]')
  // The pages that used to say the agent tables never reach an export say what does.
  for (const [page, text] of [['agents.md', doc.agents], ['privacy.md', doc.privacy]] as const) {
    assert.equal(/None of it is part of the CSV or JSON export|never in an export/.test(flat(text)), false,
      `docs/${page} still says no agent reaches an export`)
  }
  assert.equal(flat(doc.dashboard).includes('the one part the Quick Pick leaves out'), false,
    'docs/dashboard.md still says the Quick Pick leaves the agents out')
})

test('docs/dashboard.md names the chart\'s split by main session and subagent as the page and the model write it (1.6 O2)', () => {
  // The words, taken from the sources that write them: the chip the page draws, the band labels
  // the chart builds, the tooltip of a split band, the rule a forced-colours theme paints by.
  const page = readDoc('src/webview/main.ts')
  const stats = readDoc('src/stats.ts')
  const style = readDoc('src/dashboard.ts')
  for (const [src, written] of [
    [page, 'subagents'], [page, '{0} · {1} · {2} % of the day · {3} total {4}'],
    [stats, '{0} · main sessions'], [stats, '{0} · subagents'],
  ] as Array<[string, string]>) assert.ok(src.includes(`'${written}'`), `a source no longer writes: ${written}`)
  assert.ok(page.includes('data-act="chartSplit"') && page.includes("type: 'setChartSplit'"), 'the chip moved: say it in the docs')
  assert.ok(style.includes('.band.sp-main { background: CanvasText; }') && style.includes('.band.sp-sub { background: Canvas; outline: 1px solid CanvasText;'),
    'the forced-colours rule of the split moved: say it in the docs')
  const dash = readDoc('docs/dashboard.md').replace(/\s+/g, ' ')
  for (const claim of ['**Main sessions and subagents.**', 'The `subagents` chip beside the metric selector',
    '`Claude Code · main sessions`', '`Claude Code · subagents`', 'whose subagents are its forked threads',
    'sum exactly to its column split by model, day by day and in every metric', 'A part that counted nothing in the range has no band',
    'The legend has no provider headings then', '`Claude Code · subagents · 12,345 · 58.8 % of the day · Claude Code total 21,000`',
    'The choice is kept with the rest of the view state', 'the main sessions are drawn as a solid band in the text colour',
    'the subagents as a band of the page colour ringed by the text colour', 'the chart\'s split (`model` or `agents`)',
    'stacked **by model** unless its `subagents` chip is pressed']) {
    assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  }
  assert.equal(dash.includes('always stacked **by model**'), false, 'docs/dashboard.md still says the chart is always by model')
})

test('the tool-table retention the docs promise is the horizon the aggregator applies', () => {
  const days = /TOOL_KEEP_DAYS = (\d+)/.exec(readDoc('src/agg.ts'))
  assert.ok(days, 'src/agg.ts no longer states a TOOL_KEEP_DAYS')
  const cap = (days as RegExpExecArray)[1]
  const flat = (t: string): string => t.replace(/\s+/g, ' ')
  assert.ok(flat(doc.counting).includes(`kept for at most ${cap} days`),
    `docs/counting.md does not state the ${cap}-day tool horizon`)
  // The day buckets outlive the tool rows on the shipped default, so it is user-visible.
  assert.ok(flat(readDoc('CHANGELOG.md')).includes(`at most **${cap} days**`),
    `the CHANGELOG does not state the ${cap}-day tool horizon`)
})

test('docs/counting.md states the snapshot version the code writes and the one it reads forward', () => {
  const src = readDoc('src/types.ts')
  const version = /STATE_VERSION = (\d+)/.exec(src)
  assert.ok(version, 'src/types.ts no longer states a STATE_VERSION')
  assert.ok(doc.counting.includes(`snapshot is schema version ${(version as RegExpExecArray)[1]}`),
    `docs/counting.md does not name schema version ${(version as RegExpExecArray)[1]}`)
  const readable = /READABLE_STATE_VERSIONS[^=]*= \[([^\]]*)\]/.exec(src)
  assert.ok(readable, 'src/types.ts no longer lists the readable versions')
  for (const v of (readable as RegExpExecArray)[1].split(',').map((x) => x.trim()).filter(Boolean)) {
    assert.match(doc.counting, new RegExp(`[Vv]ersion ${v}\\b`), `docs/counting.md does not say version ${v} is still read`)
  }
})

// ---------------------------------------------------------------------------
// The paused state
// ---------------------------------------------------------------------------

test('the documented cause of "CC paused" is the one that can actually produce it', () => {
  const row = STATES.split('\n').find((l) => l.includes('CC paused'))
  assert.ok(row, 'docs/status-bar-states.md no longer documents the paused state')
  // Only src/quota.ts produces this state, from a cache file whose blocked_until is in the future.
  assert.match(row as string, /blocked_until/)
  assert.equal(/pollOnlyWhenFocused/.test(row as string), false, 'the focus gate never produces this state')
  // And docs/quota-sources.md says the same about the cache file.
  assert.match(doc.quotaSources, /`blocked_until` in the future is reported as a paused state/)
})

// ---------------------------------------------------------------------------
// Problem states: one repair action per cause, in the code and in both documents
// ---------------------------------------------------------------------------

/** The `ProblemKind` union, read out of src/types.ts so a new kind cannot be forgotten. */
function problemKinds(): string[] {
  const src = readDoc('src/types.ts')
  const at = src.indexOf('export type ProblemKind =')
  assert.ok(at >= 0, 'src/types.ts no longer declares ProblemKind')
  const decl = src.slice(at, src.indexOf('\n\n', at))
  const kinds = [...decl.matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1])
  assert.ok(kinds.length >= 15, `only ${kinds.length} problem kinds parsed`)
  return kinds
}

/**
 * The repair table is read from the source text rather than called, so the documented
 * mapping is checked against what a reader of `viewModel.ts` sees. The labels go through
 * `t()` since the German build, so the English message is read out of the call.
 */
function problemActionTable(): Record<string, { label: string; command: string }> {
  const src = readDoc('src/viewModel.ts')
  const at = src.indexOf('export function problemActions')
  assert.ok(at >= 0, 'src/viewModel.ts no longer defines problemActions')
  const body = src.slice(at, src.indexOf('\n}', at))
  const out: Record<string, { label: string; command: string }> = {}
  for (const m of body.matchAll(/(\w+):\s*\{\s*label:\s*t\('([^']*)'\)\s*,\s*command:\s*'([^']*)'\s*\}/g)) {
    out[m[1]] = { label: m[2], command: m[3] }
  }
  return out
}

/** The contract of round 1.1: exactly one repair per cause, and this is the mapping. */
const PROBLEM_TABLE: Array<[string, string, string]> = [
  ['noToken', 'Show log', 'tokenPace.showOutput'],
  ['tokenExpired', 'Show log', 'tokenPace.showOutput'],
  ['consentPending', 'Fetch quota now', 'tokenPace.refreshQuota'],
  ['modeCache', 'Open settings', 'tokenPace.openSettings'],
  ['retry', 'Fetch quota now', 'tokenPace.refreshQuota'],
  ['offline', 'Fetch quota now', 'tokenPace.refreshQuota'],
  ['forbidden', 'Show log', 'tokenPace.showOutput'],
  ['unauthorized', 'Show log', 'tokenPace.showOutput'],
  ['noBinary', 'Open settings', 'tokenPace.openSettings'],
  ['quotaOff', 'Open settings', 'tokenPace.openSettings'],
  ['noFile', 'Re-read history', 'tokenPace.rescan'],
  ['empty', 'Re-read history', 'tokenPace.rescan'],
  ['paused', 'Fetch quota now', 'tokenPace.refreshQuota'],
  ['follower', 'Open dashboard', 'tokenPace.showDashboard'],
  ['unknown', 'Show log', 'tokenPace.showOutput'],
]

/**
 * The rows of one markdown table, keyed by the `kind` cell they carry. `to` may be absent —
 * a page whose chapter runs to the end of the file has no following heading to stop at.
 */
function rowsByKind(text: string, from: string, to?: string): Map<string, string> {
  const start = text.indexOf(from)
  assert.ok(start >= 0, `${from} is missing`)
  const end = to === undefined ? -1 : text.indexOf(to, start + from.length)
  const section = end < 0 ? text.slice(start) : text.slice(start, end)
  assert.ok(section.length > 0, `${from} is missing`)
  const out = new Map<string, string>()
  for (const line of section.split('\n')) {
    const m = line.match(/^\|[^|]*\|\s*`([A-Za-z]+)`\s*\|/)
    if (m) out.set(m[1], line)
  }
  return out
}

test('every ProblemKind has exactly one repair action, and the code holds that table', () => {
  const kinds = problemKinds()
  assert.deepEqual(PROBLEM_TABLE.map((r) => r[0]).sort(), [...kinds].sort(),
    'PROBLEM_TABLE and the ProblemKind union have drifted apart')

  const actual = problemActionTable()
  const expected: Record<string, { label: string; command: string }> = {}
  for (const [kind, label, command] of PROBLEM_TABLE) expected[kind] = { label, command }
  assert.deepEqual(actual, expected, 'problemActions() in src/viewModel.ts no longer matches the documented table')
})

test('docs/status-bar-states.md lists the same problem table', () => {
  const rows = rowsByKind(STATES, '## Problem states', '\n## ')
  for (const [kind, label] of PROBLEM_TABLE) {
    const row = rows.get(kind)
    assert.ok(row, `docs/status-bar-states.md has no row for the problem kind ${kind}`)
    assert.ok((row as string).includes(label), `${kind}: the row does not name “${label}”`)
  }
})

test('docs/troubleshooting.md explains every problem state with its bar text and its click', () => {
  const rows = rowsByKind(doc.troubleshooting, '# If the bar says')
  for (const [kind, label] of PROBLEM_TABLE) {
    const row = rows.get(kind)
    assert.ok(row, `docs/troubleshooting.md does not cover the problem kind ${kind}`)
    assert.ok((row as string).includes(label), `${kind}: the row does not name “${label}”`)
  }
})

// ---------------------------------------------------------------------------
// The settings tables against the manifest
// ---------------------------------------------------------------------------

const SETTINGS = doc.settings

test('every contributed setting has a row in the settings tables', () => {
  assert.ok(SETTINGS.length > 0, 'docs/settings.md is empty')
  for (const key of Object.keys(properties)) {
    const short = key.replace(/^tokenPace\./, '')
    assert.ok(SETTINGS.includes(`| \`${short}\` |`), `docs/settings.md has no row for ${key}`)
  }
})

test('the documented section table lists exactly the sections the panel contributes', () => {
  // A section removed from the manifest but left in the table is a promise the build does not
  // keep — and one added without a row is a section nobody can find out about.
  const page = doc.dashboard
  const table = page.slice(page.indexOf('| Section | Contents |'), page.indexOf('\nDefaults omit'))
  assert.ok(table.length > 0, 'docs/dashboard.md has no section table any more')
  const listed = [...table.matchAll(/^\| `([a-zA-Z]+)` \| /gm)].map((m) => m[1])
  const contributed = properties['tokenPace.dashboard.sections'].items?.enum ?? []
  assert.deepEqual([...listed].sort(), [...contributed].sort())
  // And the sentence under it names every section the default leaves out, and only those.
  const omitted = [...page.slice(page.indexOf('\nDefaults omit'), page.indexOf('\nDefaults omit') + 240)
    .matchAll(/`([a-zA-Z]+)`/g)].map((m) => m[1])
  const shipped = properties['tokenPace.dashboard.sections'].default as string[]
  assert.deepEqual([...new Set(omitted)].sort(), contributed.filter((k) => !shipped.includes(k)).sort())
})

test('the settings table shows the section order the manifest ships', () => {
  // A section added to the default is the one change a reader of this row cannot see coming:
  // 1.5 put `agents` after `quota`, and the row went on listing the 1.4 order.
  const shipped = (properties['tokenPace.dashboard.sections'].default as string[]).join(', ')
  assert.ok(SETTINGS.includes(`| \`dashboard.sections\` | \`${shipped}\` |`),
    `docs/settings.md does not show dashboard.sections defaulting to ${shipped}`)
})

test('the dashboard page names every section the filter bar stays below', () => {
  // The chips do not filter these, so the bar sits below them while they lead the list. The
  // sentence lost track once already: `agents` joined the list and the page still named three.
  const m = /const RANGE_FREE = \[([^\]]*)\]/.exec(readDoc('src/webview/main.ts'))
  assert.ok(m, 'src/webview/main.ts no longer lists the sections the filter bar skips')
  const free = [...m[1].matchAll(/'([a-zA-Z]+)'/g)].map((x) => x[1])
  assert.ok(free.length >= 4, `only ${free.length} filter-free sections parsed`)
  const page = doc.dashboard.replace(/\s+/g, ' ')
  const at = page.indexOf('the filter bar sits below every ')
  assert.ok(at >= 0, 'docs/dashboard.md no longer says where the filter bar sits')
  const clause = page.slice(at, page.indexOf(' section that leads the list', at))
  assert.deepEqual([...clause.matchAll(/`([a-zA-Z]+)`/g)].map((x) => x[1]).sort(), [...free].sort())
})

test('the settings tables state the defaults the manifest actually ships', () => {
  const shown: Array<[string, string]> = [
    ['tokenPace.windowSelect', 'worstPace'],
    ['tokenPace.clickAction', 'dashboard'],
    ['tokenPace.tooltipExplanations', 'false'],
    ['tokenPace.density', 'full'],
    ['tokenPace.alerts.thresholds', '[90]'],
    ['tokenPace.chart.modelStyle', 'pattern'],
  ]
  for (const [key, text] of shown) {
    const short = key.replace(/^tokenPace\./, '')
    assert.equal(JSON.stringify(properties[key].default).replace(/"/g, ''), text,
      `${key} does not default to ${text} in package.json`)
    assert.ok(SETTINGS.includes(`| \`${short}\` | \`${text}\` |`),
      `docs/settings.md does not show ${short} defaulting to ${text}`)
  }
})

test('the tolerance band is offered in whole points, which is all the verdict reads', () => {
  const p = properties['tokenPace.pace.tolerancePoints']
  assert.equal(p.type, 'number')
  assert.equal(p.default, 0)
  assert.equal(p.minimum, 0)
  assert.equal(p.maximum, 20)
  // The step the spinner offers, and why the manifest states one: `paceVerdict` rounds the
  // band to whole points before it compares, so that a card printing "3 % ahead of pace"
  // cannot wear two colours. A band typed as 2.5 is therefore not half a point of extra
  // grace — it is exactly 3 — and a spinner that steps in halves would be offering a
  // precision the verdict does not have.
  assert.equal(p.multipleOf, 1)
  const band = (points: number): PaceConfig =>
    readPaceConfig(sanitize({ 'tokenPace.pace.tolerancePoints': points }))
  for (const percent of [33.4, 35.6, 36.4, 36.6, 40, 48, 60]) {
    assert.equal(paceVerdict(percent, 33, band(2.5)).level, paceVerdict(percent, 33, band(3)).level,
      `${percent} %: a band of 2.5 is judged differently from a band of 3`)
  }
  // Not "somewhere between 2 and 3": at 2.6 points ahead — "3 % ahead of pace" on the card —
  // the rounded band of 3 keeps the window green where a band of 2 has already coloured it.
  assert.equal(paceVerdict(35.6, 33, band(2.5)).level, 'ok')
  assert.equal(paceVerdict(35.6, 33, band(2)).level, 'warn')
  // And the row a reader looks the setting up in says so, rather than leaving the decimal open.
  const rows = SETTINGS.split('\n').filter((l) => l.startsWith('| `pace.tolerancePoints` |'))
  assert.equal(rows.length, 1, 'docs/settings.md has no single row for pace.tolerancePoints')
  assert.match(rows[0], /whole/)
  assert.ok(rows[0].includes('0–20'), rows[0])
})

// ---------------------------------------------------------------------------
// The engine floor the secondary sidebar needs
// ---------------------------------------------------------------------------

test('the engine floor and the version the README promises are the same', () => {
  // contributes.viewsContainers.secondarySidebar was proposed API in 1.104 and only became a
  // stable contribution point in 1.106, so anything lower would register no container at all.
  assert.equal(manifest.engines.vscode, '^1.106.0')
  assert.equal(manifest.devDependencies['@types/vscode'], '^1.106.0')
  assert.ok(manifest.contributes.viewsContainers.secondarySidebar, 'the panel no longer lives in the secondary sidebar')
  assert.match(README, /Requires VS Code 1\.106 or newer/)
  // And the store keywords may not promise editors that cannot run it.
  for (const fork of ['cursor', 'windsurf']) {
    assert.equal(manifest.keywords.includes(fork), false, `keywords still advertise ${fork}`)
  }
})

// ---------------------------------------------------------------------------
// The state words, the pictures, and what actually ships
// ---------------------------------------------------------------------------

/**
 * Whether a repository path survives `.vscodeignore` into the `.vsix`.
 *
 * The file excludes `**` and then negates one path at a time, which is exactly the shape a
 * new asset gets forgotten in: it is in git, the docs point at it, and the packaged
 * extension has nothing there. `vsce` keeps a file when the last matching pattern is a
 * negation, so the patterns are walked in order and the last match wins.
 */
function shipped(path: string): boolean {
  const toRegExp = (pattern: string): RegExp => {
    // `**` crosses directories, a single `*` does not; everything else is a literal.
    const out = pattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\\?\*\\?\*/g, '\u0000')
      .replace(/\*/g, '[^/]*')
      .replace(/\u0000/g, '.*')
    return new RegExp(`^${out}$`)
  }
  let keep = true
  for (const raw of readDoc('.vscodeignore').split('\n')) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    const negated = line.startsWith('!')
    if (toRegExp(negated ? line.slice(1) : line).test(path)) keep = negated
  }
  return keep
}

test('the two states that survive every switched-off channel are quoted with their words', () => {
  const cfg = sanitize({ 'tokenPace.timezone': 'utc' })
  const q: QuotaState = {
    source: 'claude', ok: true, origin: 'poll', fetchedAt: Math.floor(NOW / 1000), planType: null,
    windows: [
      win({ percent: 100, resetsAt: NOW + 47 * 60_000 }),
      win({ id: 'weekly_all:10080', percent: 100, limitReached: true }),
    ],
  }
  const exhausted = windowValue(viewOf(q, q.windows[0], cfg, NOW), cfg)
  const stopped = windowValue(viewOf(q, q.windows[1], cfg, NOW), cfg)
  assert.equal(exhausted, '100% exhausted')
  assert.equal(stopped, '100% limit reached')
  // Both tables show the bar text; a row that still carries the bare figure is stale.
  for (const [name, page] of [['docs/status-bar.md', doc.statusBar], ['docs/status-bar-states.md', STATES]] as const) {
    for (const [needle, marker] of [[exhausted, 'exhausted (≥ 99.5 %)'], [stopped, 'reports the limit as reached']] as const) {
      const row = page.split('\n').find((l) => l.startsWith('|') && l.includes(marker))
      assert.ok(row, `${name} has no row for “${marker}”`)
      assert.ok((row as string).includes(needle), `${name}: “${marker}” no longer prints “${needle}”`)
    }
  }
})

test('every picture the README embeds exists and is packaged', () => {
  const links = [...README.matchAll(/!\[[^\]]*\]\((media\/[^)\s]+)\)/g)].map((m) => m[1])
  assert.ok(links.length >= 2, 'the README embeds no screenshots any more')
  for (const link of links) {
    // vsce rewrites a relative image to the repository's raw URL, so a missing file is a
    // permanent 404 on the Marketplace page — and nothing in the packaging warns about it.
    assert.ok(existsSync(join(ROOT, link)), `README.md embeds ${link}, which is not in the repository`)
    assert.ok(shipped(link), `${link} is excluded by .vscodeignore`)
  }
})

test('.vscodeignore still keeps the things that must not ship', () => {
  for (const path of ['src/extension.ts', 'test/docs.test.ts', 'dist/extension.js.map', 'media/logo.svg', 'dist/agent-hook.js.map']) {
    assert.equal(shipped(path), false, `${path} would be packaged`)
  }
  // 1.6 O4: the agent hook's script ships, for the setup command to copy.
  for (const path of ['package.json', 'package.nls.json', 'package.nls.de.json', 'README.md',
    'dist/extension.js', 'dist/agent-hook.js', 'media/logo.png', 'docs/status-bar-states.md']) {
    assert.equal(shipped(path), true, `${path} would not be packaged`)
  }
})

test('every page under docs/ is packaged, because the README links all of them', () => {
  // The store overview is the README, and since 1.3 it is almost only links into docs/. A
  // page missing from the .vsix is a dead link in the Extensions view's readme pane, where
  // nothing rewrites a relative path to the repository.
  for (const file of readdirSync(join(ROOT, 'docs')).filter((f) => f.endsWith('.md'))) {
    assert.equal(shipped(`docs/${file}`), true, `docs/${file} would not be packaged`)
  }
})

// ---------------------------------------------------------------------------
// Keybindings and the walkthrough
// ---------------------------------------------------------------------------

test('exactly one keybinding, and the setting that switches it off exists', () => {
  assert.equal(manifest.contributes.keybindings.length, 1)
  const [binding] = manifest.contributes.keybindings
  assert.equal(binding.command, 'tokenPace.showDashboard')
  assert.equal(binding.when, 'config.tokenPace.keybindings')
  assert.equal(properties['tokenPace.keybindings'].type, 'boolean')
  assert.equal(properties['tokenPace.keybindings'].default, true)
  assert.match(doc.commands, /`ctrl\+alt\+shift\+t`/)
  // The removed chord may still be named in prose (it explains why it went); what it may not
  // do any more is stand in a table cell as if it still bound something.
  assert.equal(/\|\s*`ctrl\+alt\+shift\+q`[^|]*\|/.test(DOCS), false,
    'the documentation still lists the removed chord as a binding')
})

test('the walkthrough only names commands that exist and media files that are there', () => {
  const commands = new Set(manifest.contributes.commands.map((c) => c.command))
  const walkthroughs = manifest.contributes.walkthroughs
  assert.equal(walkthroughs.length, 1)
  assert.equal(walkthroughs[0].steps.length, 3)
  for (const step of walkthroughs[0].steps) {
    assert.ok(step.title.length > 0 && step.description.length > 0, `${step.id} is incomplete`)
    const media = join(ROOT, step.media.markdown)
    assert.ok(existsSync(media), `${step.id} points at a missing media file: ${step.media.markdown}`)
    // On disk is not enough: .vscodeignore excludes everything and negates one path at a
    // time, so a step whose media is not negated ships as "Error reading markdown document".
    assert.ok(shipped(step.media.markdown), `${step.media.markdown} is not negated in .vscodeignore`)
    const links = [...step.description.matchAll(/\(command:([\w.]+)\)/g)].map((m) => m[1])
    assert.ok(links.length > 0, `${step.id} has no button`)
    for (const command of links) assert.ok(commands.has(command), `${step.id} links the unknown command ${command}`)
    for (const event of step.completionEvents ?? []) {
      const command = event.startsWith('onCommand:') ? event.slice('onCommand:'.length) : null
      if (command) assert.ok(commands.has(command), `${step.id}: completionEvent names the unknown command ${command}`)
    }
  }
})

test('the quota step quotes the consent dialog, not a paraphrase of it', () => {
  // The walkthrough invites the reader to read the terms before the dialog appears, so it
  // has to be the terms — including the sentence about identifying as the Claude Code
  // client, which src/consent.ts calls the part a user is least able to discover alone.
  const step = readDoc('media/walkthrough/quota.md')
  // 1.12 P5 (pinned and changed): the Claude line depends on the platform (§3 B4) — the step quotes the one
  // Windows shows, word for word, and names what macOS and Linux add.
  for (const line of disclosure(30, 'persistent', 'win32').split('\n')) {
    if (line.trim() === '') continue
    assert.ok(step.includes(line), `media/walkthrough/quota.md no longer says: ${line}`)
  }
  const flatStep = step.replace(/\s+/g, ' ')
  for (const claim of ['on macOS the Keychain item `Claude Code-credentials`, read before the file', 'on Linux the Secret Service through `secret-tool`, after the file']) {
    assert.ok(flatStep.includes(claim), `media/walkthrough/quota.md does not say: ${claim}`)
  }
  // 30 minutes is the default the manifest declares; a different one would misquote it.
  assert.equal(properties['tokenPace.pollIntervalMinutes'].default, 30)
})

test('the menu command is named after what it opens', () => {
  const menu = manifest.contributes.commands.find((c) => c.command === 'tokenPace.menu')
  assert.equal(menu?.title, 'Show Actions Menu')
  assert.equal(/`Token Pace: Menu`/.test(DOCS), false, 'the documentation still uses the old command title')
})

// ---------------------------------------------------------------------------
// Budgets: the sentence that keeps a money budget from reading as a bill
// ---------------------------------------------------------------------------

test('every place a money budget is described says it is not a bill', () => {
  const setting = String(properties['tokenPace.budgets'].markdownDescription)
  assert.match(setting, /hypothetical API equivalent, not a bill/)
  // And the same promise where a reader looks it up rather than hovers it.
  const page = doc.budgetsAlerts
  const section = page.slice(page.indexOf('\n## Budgets'), page.indexOf('\n## ', page.indexOf('\n## Budgets') + 5))
  assert.ok(section.length > 0, 'docs/budgets-alerts.md has no Budgets section')
  assert.match(section, /hypothetical API equivalent, not a bill/)
  // A budget must never be presented as something a provider stated.
  assert.match(section, /limits \*\*you\*\* state/)
  assert.match(section, /lower bound/)
  assert.match(section, /shows a dash/)
})

test('the budget alert is off by default and says what it is judged on', () => {
  assert.equal(properties['tokenPace.alerts.budgetPercent'].default, 0)
  const d = String(properties['tokenPace.alerts.budgetPercent'].markdownDescription)
  assert.match(d, /`0` disables it/)
  assert.match(d, /once per period/)
  // The freshness gate is a different one from the quota alerts', and the description says so.
  assert.match(d, /locally counted usage/)
})

// ---------------------------------------------------------------------------
// The store overview and the pages behind it
// ---------------------------------------------------------------------------

/** Every markdown file whose links have to resolve: the overview, the pages, the walkthrough. */
function linkedFiles(): string[] {
  const out = ['README.md']
  for (const f of readdirSync(join(ROOT, 'docs')).filter((n) => n.endsWith('.md')).sort()) out.push(`docs/${f}`)
  for (const f of readdirSync(join(ROOT, 'media/walkthrough')).filter((n) => n.endsWith('.md')).sort()) {
    out.push(`media/walkthrough/${f}`)
  }
  return out
}

/**
 * GitHub's heading slug, which is what an anchor in a relative link is matched against:
 * lower-cased, code spans and emphasis dropped, everything but letters, digits, spaces,
 * hyphens and underscores removed, spaces turned into hyphens. `## If the bar says …`
 * therefore ends in a hyphen, because dropping the ellipsis leaves its space behind.
 */
function slugs(markdown: string): Set<string> {
  const out = new Set<string>()
  let inFence = false
  for (const line of markdown.split('\n')) {
    if (/^```/.test(line)) { inFence = !inFence; continue }
    if (inFence) continue
    const m = /^#{1,6} (.+)$/.exec(line)
    if (!m) continue
    out.add(m[1]
      .replace(/`/g, '')
      .replace(/\*\*?/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, '')
      .replace(/ /g, '-'))
  }
  return out
}

test('every relative link in the README, docs/ and the walkthrough resolves', () => {
  // vsce rewrites a relative link against the repository URL, so a path that is wrong here is
  // a 404 on both store pages — and nothing in the packaging says a word about it.
  const broken: string[] = []
  for (const file of linkedFiles()) {
    const text = readDoc(file)
    for (const m of text.matchAll(/\[[^\]\n]*\]\(([^)\s]+)\)/g)) {
      const target = m[1]
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue
      const [path, anchor] = target.split('#') as [string, string | undefined]
      const resolved = path === '' ? file : normalize(join(dirname(file), path))
      if (relative(ROOT, join(ROOT, resolved)).startsWith('..')) {
        broken.push(`${file}: ${target} leaves the repository`)
        continue
      }
      if (!existsSync(join(ROOT, resolved))) {
        broken.push(`${file}: ${target} → ${resolved} does not exist`)
        continue
      }
      if (anchor !== undefined && anchor !== '' && resolved.endsWith('.md')
        && !slugs(readDoc(resolved)).has(anchor)) {
        broken.push(`${file}: ${target} — ${resolved} has no heading with that anchor`)
      }
    }
  }
  assert.deepEqual(broken, [], `\n${broken.join('\n')}`)
})

test('the README index links every page under docs/, and links nothing that is not one', () => {
  const listed = new Set([...README.matchAll(/\]\((docs\/[^)#\s]+)\)/g)].map((m) => m[1].slice('docs/'.length)))
  const present = new Set(readdirSync(join(ROOT, 'docs')).filter((f) => f.endsWith('.md')))
  assert.deepEqual([...listed].sort(), [...present].sort(),
    'the README documentation index and the contents of docs/ have drifted apart')
})

test('the README stays the store overview and does not grow a manual back', () => {
  // 1.3 split a 1337-line README into docs/. The cap is what keeps it from creeping back: a
  // chapter belongs on its own page, where the index can point at it and a reader can find it.
  const lines = README.split('\n').length
  assert.ok(lines <= 200, `README.md is ${lines} lines; the store overview is meant to stay short`)
  for (const needed of ['## What you see', '## Install', '## Privacy', '## Documentation', '## Licence']) {
    assert.ok(README.includes(needed), `README.md no longer has a ${needed} section`)
  }
  // And what it must not carry again: the settings tables live on their own page.
  assert.equal(/\| `windowSelect` \|/.test(README), false, 'the settings table is back in the README')
})

test('every page under docs/ says where it belongs and carries the licence header', () => {
  for (const file of readdirSync(join(ROOT, 'docs')).filter((f) => f.endsWith('.md'))) {
    const text = readDoc(`docs/${file}`)
    assert.match(text, /SPDX-License-Identifier: AGPL-3\.0-or-later/, `docs/${file} has no SPDX header`)
    assert.match(text, /^<!--[\s\S]*?-->\n\n# .+\n/, `docs/${file} does not open with one H1`)
  }
})

test('the release page names the two secrets, keeps the token expiry out of the repository, and says how to verify the publisher', () => {
  for (const needed of ['VSCE_PAT', 'OVSX_PAT', 'deliberately **not** written here', 'pdvfm.de', 'TXT record']) {
    assert.ok(doc.release.includes(needed), `docs/release.md does not mention ${needed}`)
  }
  // The workflow is what the page describes, so the secret names have to be the ones it reads.
  const workflow = readDoc('.github/workflows/release.yml')
  assert.ok(workflow.includes('secrets.OVSX_PAT'), 'release.yml does not read secrets.OVSX_PAT')
  // 2.1.3: the Marketplace step uses Trusted Publishing — the retired token secret must not come back.
  assert.equal(workflow.includes('VSCE_PAT'), false, 'release.yml still reads the retired Marketplace token')
  assert.ok(workflow.includes('id-token: write') && workflow.includes('npx --yes @vscode/vsce publish --oidc --packagePath'), 'release.yml does not publish to the Marketplace with Trusted Publishing')
})

test('2.1.4: a release waits for the whole CI on Linux, macOS and Windows', () => {
  const ci = readDoc('.github/workflows/ci.yml')
  const release = readDoc('.github/workflows/release.yml')
  assert.match(ci, /^  workflow_call:$/m, 'release.yml cannot call ci.yml')
  assert.ok(ci.includes('os: [ubuntu-latest, macos-latest, windows-latest]'), 'the matrix lost a platform')
  assert.match(release, /^  ci:\n    uses: \.\/\.github\/workflows\/ci\.yml$/m, 'release.yml does not run ci.yml')
  assert.match(release, /^  release:\n    needs: ci$/m, 'the release job does not wait for CI')
  assert.ok(flatText(doc.release).includes('it first runs the whole CI on Ubuntu, macOS and Windows'), 'docs/release.md does not say so')
})

test('2.1.3 F4 (R4-11): the release workflow runs the locked publishing tools — ovsx is a devDependency of an exact version, the npx call names that version, and the lock holds it', () => {
  const workflow = readDoc('.github/workflows/release.yml')
  const pkg = JSON.parse(readDoc('package.json')) as { devDependencies: Record<string, string> }
  const lock = JSON.parse(readDoc('package-lock.json')) as { packages: Record<string, { version?: string }> }
  const pinned = pkg.devDependencies.ovsx
  assert.match(pinned ?? '', /^\d+\.\d+\.\d+$/, 'ovsx is no devDependency of an exact version')
  assert.equal(lock.packages['node_modules/ovsx']?.version, pinned, 'package-lock.json does not hold that ovsx')
  const calls = [...workflow.matchAll(/npx --yes ovsx@(\S+) /g)].map((m) => m[1])
  assert.deepEqual(calls, [pinned], 'release.yml\'s npx call does not name the locked ovsx — it would resolve its tree unlocked')
  // vsce is called without a version, which npx answers from the local install the lock holds.
  for (const m of workflow.matchAll(/npx --yes @vscode\/vsce(@\S+)? /g)) assert.equal(m[1], undefined, m[0])
  assert.ok(pkg.devDependencies['@vscode/vsce'], '@vscode/vsce is no devDependency')
  assert.ok(flatText(doc.release).includes(`\`ovsx\` and \`@vscode/vsce\` are devDependencies, locked in \`package-lock.json\``),
    'docs/release.md does not say the publishing tools are locked')
})

test('the tooltip chapter states the prompt-cache row, and only for a connected bridge', () => {
  // The row exists because the status line delivered a reading; without the bridge there is
  // nothing to show of it. 1.8 A5 (pinned and changed: "Without the bridge the row is absent rather
  // than estimated" is gone, spec fact 3): the sessions' rows before it are estimated from the
  // transcript where the bridge does not describe a session, and say so; the 1.3 row stays the bridge's.
  const flat = doc.statusBar.replace(/\s+/g, ' ')
  assert.match(flat, /status-line bridge is connected, one further row states the prompt cache that status line last reported/)
  assert.equal(flat.includes('absent rather than estimated'), false)
  assert.ok(flat.includes('where it does not, they are estimated from the session\'s transcript, carry `~`'))
})

test('the settings page says that a plan name is cleaned before it is printed', () => {
  const row = doc.settings.split('\n').find((l) => l.startsWith('| `planName` |'))
  assert.ok(row, 'docs/settings.md has no planName row')
  assert.match(row as string, /Backticks, control characters and line breaks are stripped/)
  assert.match(row as string, /40-character cut/)
  // What the row promises is what config.sanitize does.
  assert.equal(sanitize({ 'tokenPace.planName': { claude: 'Max`20x\nteam' } }).planName.claude, 'Max20x team')
  assert.equal((sanitize({ 'tokenPace.planName': { claude: 'x'.repeat(80) } }).planName.claude ?? '').length, 40)
})

test('the developer page keeps the command that runs the smoke test in a real window', () => {
  assert.match(doc.development, /npm run test:e2e/)
  assert.match(readDoc('package.json'), /"test:e2e":/)
})

// ---------------------------------------------------------------------------
// 1.6 P15: the documentation of 1.6.0, complete — every limit, sentence and command it relies on
// ---------------------------------------------------------------------------

test('docs/agents.md states the node cap for the markdown report too, what does not count against it, and the measured payload', () => {
  const flat = doc.agents.replace(/\s+/g, ' ')
  for (const claim of [
    // Review 1 #3: MAX_PAGE_NODES applies in text mode as well — the report prints the line for a node that no longer fits.
    `at most **${MAX_PAGE_NODES}** nodes in the whole report, filled in the same order`,
    `at most 50 children each and at most ${MAX_PAGE_NODES} nodes in all`,
    // 1.7 F2 (pinned and changed): the report prints the group of earlier sessions open.
    'every node of the sessions the tree lists — the active ones and, open, the group of earlier ones —',
    // §7c Wave C: the running list's items do not count against the cap, the 7-day block's rows do.
    `The running list's rows are not among the ${MAX_PAGE_NODES} — the list is sent whole, at most ${MAX_RUNNING_LIST} rows.`,
    'its rows — the table\'s and its largest agents\' — are rows of the push too',
    // The harness's 427-agent world, re-measured for 1.6.0 (research/webview-check, agentsbig.host.json).
    'synthetic session of one workflow run of **427** agents', '**1.8 KB** with the tree closed', '**33.8 KB** with the session and the run open',
    '**101.2 KB** with every one of the 164 agents shown',
  ]) assert.ok(flat.includes(claim), `docs/agents.md does not say: ${claim}`)
  for (const gone of ['77.8 KB', 'well under 1 KB', '1.5 called them turns', 'A snapshot written before 1.5']) {
    assert.equal(flat.includes(gone), false, `docs/agents.md still says: ${gone}`)
  }
  assert.ok(readDoc('src/agentTreeBuild.ts').includes('const cap = MAX_PAGE_NODES - (week !== null ? week.rows.length + week.top.length : 0)'),
    'the payload cap is computed otherwise now: say it in docs/agents.md')
})

test('the agent hook\'s pages name the twelve notification types and the wait each one reports', () => {
  const types = Object.keys(NOTIFICATION_WAITS)
  assert.equal(types.length, 12, 'the hook knows another number of notification types: say it on the pages')
  const agents = doc.agents.replace(/\s+/g, ' ')
  for (const type of types) assert.ok(agents.includes(`\`${type}\``), `docs/agents.md does not name the notification type ${type}`)
  assert.ok(agents.includes('twelve types in all'), 'docs/agents.md does not count the notification types')
  const listed = (kind: string): string[] => types.filter((x) => NOTIFICATION_WAITS[x] === kind)
  assert.deepEqual(listed('permission'), ['permission_prompt'])
  assert.ok(agents.includes(`\`input\` for an ${listed('input').map((x) => `\`${x}\``).join(', ').replace(/, ([^,]+)$/, ' or $1')} notification`),
    'docs/agents.md lists other notification types as a wait for input than the script does')
  assert.ok(doc.privacy.replace(/\s+/g, ' ').includes('one of the twelve types Claude Code\'s hooks reference lists; any other drops the call'),
    'docs/privacy.md does not say which notification types the script takes')
})

test('the pages say the hook was verified, the auto mode reports no wait, and how long a mirror line counts', () => {
  const verified = 'with Claude Code 2.1.281 (four probe sessions, key names only)'
  const auto = 'In Claude Code\'s auto mode no permission dialog is shown, so no wait is reported.'
  for (const [page, text] of [['agents', doc.agents], ['privacy', doc.privacy]] as const) {
    const flat = text.replace(/\s+/g, ' ')
    assert.ok(flat.includes(verified), `docs/${page}.md does not say the hook was verified ${verified}`)
    assert.ok(flat.includes(auto), `docs/${page}.md does not say the auto mode reports no wait`)
  }
  const privacy = doc.privacy.replace(/\s+/g, ' ')
  assert.ok(privacy.includes(`a line older than ${HOOK_MAX_AGE_MS / 60_000} minutes no longer counts`), 'docs/privacy.md does not say how long a mirror line counts')
  // Review 4: the mirror is read whenever it exists, not only while the hook is installed; the copy of the script is a write.
  assert.ok(privacy.includes('`agent-hook.jsonl` beside it — whenever that file exists'), 'docs/privacy.md does not say when the mirror is read')
  assert.equal(privacy.includes('only while you have installed the agent hook'), false, 'docs/privacy.md still ties the read to an installed hook')
  assert.ok(privacy.includes('the copy of the agent hook\'s script, `agent-hook.js`, that *Set Up the Agent Hook…* puts there'),
    'docs/privacy.md does not name the copy of the hook script among the writes')
})

test('both pages word the raw-line gates as they work: wherever the key appears, only the closed enum\'s value', () => {
  // Review 4 on §0a.6/§0a.9, the lead's words: the gates match the key wherever it stands unescaped.
  for (const [page, text] of [['agents', doc.agents], ['privacy', doc.privacy]] as const) {
    const flat = text.replace(/\s+/g, ' ')
    assert.ok(/`permissionMode`, matched on the raw line wherever the key appears in a Claude line; only the value of the closed enum is taken/.test(flat),
      `docs/${page}.md does not word the permission mode's gate as it works`)
    assert.ok(/`"is_error":true`[^.]*wherever the key appears in a Claude line/.test(flat), `docs/${page}.md does not word the tool errors' gate as it works`)
    assert.equal(flat.includes('the `permissionMode` a prompt line names'), false, `docs/${page}.md still ties the permission mode to a prompt line`)
  }
  const agg = readDoc('src/agg.ts')
  assert.ok(agg.includes('const mode = permissionModeOf(raw)') && agg.includes('const errors = toolErrorsOf(raw)'), 'the gates moved: say it on the pages')
})

test('the status and journal words both pages list are the ones the aggregator knows', () => {
  const words = ['completed', 'failed', 'error', 'timeout', 'killed', 'cancelled', 'stopped']
  for (const w of words) assert.notEqual(outcomeOfStatus(w), null, `${w} is no end any more`)
  assert.equal(outcomeOfStatus('async_launched'), null)
  const listed = `${words.slice(0, -1).map((w) => `\`${w}\``).join(', ')}, \`stopped\` and \`async_launched\``
  for (const [page, text] of [['agents', doc.agents], ['privacy', doc.privacy]] as const) {
    assert.ok(text.replace(/\s+/g, ' ').includes(listed), `docs/${page}.md does not list the status words: ${listed}`)
  }
  assert.ok(readDoc('src/agg.ts').includes('"type":"(started|result|failed|launched)"'), 'the journal head knows other types now')
  assert.ok(doc.agents.includes('`type` (one of `started`, `result`, `failed` and `launched`; a `launched` line is ignored)'), 'docs/agents.md does not list the journal types')
  assert.ok(doc.privacy.replace(/\s+/g, ' ').includes('the `type` (`started`, `result`, `failed` or `launched`)'), 'docs/privacy.md does not list the journal types')
})

test('docs/privacy.md quotes the scope of the leak tests, and the hook bundle\'s rule', () => {
  const flat = doc.privacy.replace(/\s+/g, ' ')
  for (const claim of ['**Leak tests.**',
    'a synthetic world with prompts, descriptions, results, summaries, scripts, error texts and account ids under every neighbouring key reaches none of the outputs',
    'the snapshot, the view model, the markdown report, the CSV and JSON exports, the log, the diagnostics report, the hook\'s mirror line',
    'fails the build']) {
    assert.ok(flat.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  const { HOOK_FORBIDDEN_MODULES } = require('../scripts/check-privacy.mjs') as { HOOK_FORBIDDEN_MODULES: string[] }
  for (const mod of HOOK_FORBIDDEN_MODULES) assert.ok(flat.includes(`\`${mod}\``), `docs/privacy.md does not name the forbidden module ${mod}`)
})

test('every command the Command Palette offers has a row on the commands page', () => {
  const raw = JSON.parse(readDoc('package.json')) as { contributes: { menus?: { commandPalette?: Array<{ command: string; when?: string }> } } }
  const hidden = new Set((raw.contributes.menus?.commandPalette ?? []).filter((m) => m.when === 'false').map((m) => m.command))
  for (const c of manifest.contributes.commands) {
    if (hidden.has(c.command)) continue
    assert.ok(doc.commands.includes(`| \`Token Pace: ${c.title}\` |`), `docs/commands.md has no row for ${c.command} (${c.title})`)
  }
  // The rendered interface follows the display language (since 1.3); the page no longer says it is English everywhere.
  assert.equal(doc.commands.includes('is English everywhere'), false, 'docs/commands.md still says the interface is English everywhere')
})

test('docs/development.md names every bundle the build ships, and what check:privacy checks', () => {
  const outs = [...readDoc('build.mjs').matchAll(/\{ in: '[^']+', out: '(dist\/[^']+)' \}/g)].map((m) => m[1])
  assert.equal(outs.length, 4, `build.mjs ships ${outs.length} bundles`)
  const line = doc.development.split('\n').find((l) => l.startsWith('npm run build ')) ?? ''
  for (const out of outs) assert.ok(line.includes(out), `docs/development.md's build line does not name ${out}`)
  const privacy = doc.development.split('\n').find((l) => l.startsWith('npm run check:privacy')) ?? ''
  assert.ok(privacy.includes('the read contract') && privacy.includes('fs/path-only rule'), privacy)
})

test('docs/agents.md quotes durations as durationText writes them, rounded to the unit before the split', () => {
  const examples: Array<[number, string]> = [[999.4, '999 ms'], [59_949, '59.9 s'], [59_950, '1 min 00 s'], [3_599_499, '59 min 59 s'], [3_599_500, '1 h 00 min']]
  for (const [ms, text] of examples) assert.equal(durationText(ms), text)
  assert.notEqual(durationText(1_199_600), '19 min 60 s')
  const flat = doc.agents.replace(/\s+/g, ' ')
  assert.ok(flat.includes(`— ${examples.map(([, x]) => `\`${x}\``).join(', ')} —, so it never reads \`19 min 60 s\``),
    'docs/agents.md does not quote the durations as durationText writes them')
})

/**
 * 1.11 P5 (§3 C4 rule 4): the export's schema version 1.6.0 … 1.10.0 shipped, where 1.11 moved on to 4 — the release
 * notes of those versions say `3`, which is history now, pinned as a released constant (the pattern of RELEASED_1_7);
 * defined before its first use.
 */
const RELEASED_1_10 = { EXPORT_SCHEMA_VERSION: 3 } as const

/**
 * 1.14 P4 (§3 A2, pinned and changed): the snapshot version 1.6.0 … 1.13.0 wrote, where 1.14 moved on to 9 — the release
 * notes of those versions say `8`, history now, pinned as a released constant (RELEASED_1_10's pattern). Every release
 * notes test below read the live STATE_VERSION until 1.13. 1.14 P7 (§3 A6, pinned and changed): the export's schema
 * version 1.11.0 … 1.13.0 wrote, where 1.14 moved on to 5 — the notes of 1.11.0, 1.12.0 and 1.13.0 say `4`, which the
 * three tests below read live until 1.13.
 */
const RELEASED_1_13 = { STATE_VERSION: 8, EXPORT_SCHEMA_VERSION: 4 } as const

/**
 * 1.11 P5 (§3 C5 rule 3): a day of the price table as docs/cost.md writes it — `2026-09-06` → "6 September 2026" —, the
 * one formatter the docs tests hold the page's dates to, so that the page is held to the constants, never to a literal.
 */
const longDay = (iso: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))

test('the snapshot version and the agent tables\' revision are stated on the pages and in the release notes', () => {
  assert.ok(doc.agents.replace(/\s+/g, ' ').includes(`which revision of the agent tables it holds — revision **${AGENT_TABLES_REVISION}** in`),
    'docs/agents.md does not state the agent tables\' revision')
  assert.ok(doc.counting.replace(/\s+/g, ' ').includes(`the revision of the agent tables it holds — ${AGENT_TABLES_REVISION} in`),
    'docs/counting.md does not state the agent tables\' revision')
  const log = readDoc('CHANGELOG.md')
  // 1.7 P11 (pinned and changed: "the newest CHANGELOG entry is 1.6.0"): 1.7.0 stands above it now,
  // so the 1.6.0 entry is found by its heading; the 1.7.0 entry has a test of its own below.
  const first = log.indexOf('\n## 1.6.0 ')
  assert.ok(first >= 0, 'the CHANGELOG has no 1.6.0 entry')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  assert.match(entry, /^\n## 1\.6\.0 — \d{4}-\d{2}-\d{2}\n/, 'the 1.6.0 heading lost its date')
  const flat = entry.replace(/\s+/g, ' ')
  // 1.8 P5 (pinned and changed): the 1.6.0 entry names the revision 1.6.0 wrote — 8 —, which is history
  // now that the code's is 9. 1.11 P5 (pinned and changed, §3 C4 rule 4): the schema version 1.6.0 wrote — 3 —
  // likewise, now that the code's is 4.
  for (const claim of ['1.5.0 and 1.5.1 were committed but never published; their changes ship here.',
    `(\`STATE_VERSION\` ${RELEASED_1_13.STATE_VERSION})`, '(`AGENT_TABLES_REVISION` 8)',
    'the first start after the upgrade replays the agent tables once', `\`agents[]\` (\`schema_version\` ${RELEASED_1_10.EXPORT_SCHEMA_VERSION})`,
    '### Added', '### Changed', '### Fixed', '### Privacy']) {
    assert.ok(flat.includes(claim), `the 1.6.0 entry does not say: ${claim}`)
  }
  for (const heading of ['## 1.5.0', '## 1.5.1']) assert.equal(log.includes(`\n${heading} `), false, `the CHANGELOG still has the heading ${heading}`)
  // A store page: no path of the machine it was built on, no internal file, no secret.
  for (const never of [/\/home\//, /plan-1\.\d/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 1.6.0 entry mentions ${never}`)
  }
})

test('the README names the agents\' features, and what check:privacy holds a build to', () => {
  const flat = README.replace(/\s+/g, ' ')
  for (const claim of ['**Your Claude Code agents as a tree**', '**Where the agent tokens went**', '`agents` in `statusBar.show` shows `~3 running`',
    '**agent hook**', 'split every day by main session and subagent', 'The tree is a tree to the keyboard and a screen reader too',
    'the agents included in all of them', 'read contract', 'Node\'s `fs` and `path`', '(docs/agents.md#the-agent-hook)']) {
    assert.ok(flat.includes(claim), `README.md does not say: ${claim}`)
  }
  assert.equal(flat.includes('reads an agent\'s type, model, ids and outcome — never'), false, 'README.md still lists 1.5\'s fields only')
  // The picture of the dashboard shows the Agents section, and its caption says so.
  assert.match(README, /!\[The Token Pace dashboard in the secondary sidebar:[^\]]*the Agents section[^\]]*\]\(media\/screenshot-dashboard\.png\)/)
})

test('the walkthrough\'s pages name the Agents section, the chart split and the tolerance the manifest ships', () => {
  const panel = readDoc('media/walkthrough/dashboard.md')
  assert.ok(panel.split('\n').some((l) => l.startsWith('| agents |')), 'media/walkthrough/dashboard.md has no agents row')
  assert.ok(panel.includes('with the `subagents` chip, by main session and subagent'), 'media/walkthrough/dashboard.md does not name the chart split')
  const bar = readDoc('media/walkthrough/status-bar.md')
  assert.ok(bar.includes(`(\`pace.tolerancePoints\`, ${String(properties['tokenPace.pace.tolerancePoints'].default)} by default)`),
    'media/walkthrough/status-bar.md states another tolerance default than the manifest ships')
  assert.ok(bar.includes('`~3 running`'), 'media/walkthrough/status-bar.md does not name the agents entry')
})

test('the German manifest says Token and Tool-Aufrufe, as the interface does', () => {
  const de = JSON.parse(readDoc('package.nls.de.json')) as Record<string, string>
  for (const [key, value] of Object.entries(de)) {
    assert.equal(/\bTokens\b/.test(value), false, `package.nls.de.json:${key} says „Tokens"; the interface says „Token"`)
    assert.equal(/Werkzeugaufruf|Werkzeugargument|Werkzeugergebnis/.test(value), false, `package.nls.de.json:${key} still says „Werkzeug…" for a tool call`)
  }
  assert.ok(de['config.dashboard.sections.enum.tools'].startsWith('Tool-Aufrufe'), de['config.dashboard.sections.enum.tools'])
  assert.ok(de['config.dashboard.sections.enum.agents'].includes('Detailbereich') && de['config.dashboard.sections.enum.chart'].includes('Subagenten'),
    'the German section descriptions lost the words the interface uses')
})

test('the troubleshooting, sessions, counting and numbers pages carry what 1.6 changed', () => {
  const trouble = doc.troubleshooting.replace(/\s+/g, ' ')
  assert.ok(trouble.includes('## The agent hook') && trouble.includes('**Node.js on the PATH**'), 'docs/troubleshooting.md has no agent hook section')
  for (const event of HOOK_EVENTS) assert.ok(trouble.includes(`\`${event}\``), `docs/troubleshooting.md does not name ${event}`)
  assert.ok(trouble.includes('`tokenPace.quotaSource` stays on `auto`'), 'docs/troubleshooting.md does not say what a late Allow leaves')
  const sessions = doc.sessions.replace(/\s+/g, ' ')
  for (const claim of ['the effort of its replies', 'its last rejected request', 'the seven fields of Claude Code\'s run record', '`Session Tue 14:20 · 9d0eb37a`']) {
    assert.ok(sessions.includes(claim), `docs/sessions.md does not say: ${claim}`)
  }
  const counting = doc.counting.replace(/\s+/g, ' ')
  assert.ok(counting.includes('`<session>/workflows/wf_<id>.json`, is no transcript either: it is never counted'), 'docs/counting.md does not name the run record')
  assert.ok(counting.includes('a journal line or a run record only ever sets a state'), 'docs/counting.md does not say the run record only sets a state')
  const numbers = doc.numbers.replace(/\s+/g, ' ')
  assert.equal(numbers.includes('the tree rows carry no mark'), false, 'docs/numbers.md still says the rows carry no ⚠')
  for (const row of ['| A workflow run\'s end |', '| Claude Code\'s run record of a workflow run', '| Why an agent ended on a rejected request']) {
    assert.ok(numbers.includes(row), `docs/numbers.md has no row: ${row}`)
  }
})

test('the user agent\'s version: its three sources, the Windows lookup and the log line, where a reader looks (1.7 W3, §0a.1, §0a.2)', () => {
  const { CLAUDE_VERSION_FALLBACK } = require('../src/poller') as typeof import('../src/poller')
  // §0a.1: the privacy page's sentence, as the spec words it.
  const privacy = doc.privacy.replace(/\s+/g, ' ')
  for (const claim of [
    'The version in the `User-Agent` header is the one `claude --version` prints; where that gives none — on Windows with only the npm `claude.cmd` on the PATH — it is the version the newest Claude Code session on this machine wrote into its transcript (`version`, three numbers), and where neither is known a fixed version.',
    'never from an agent\'s, and nothing else of any transcript reaches a request',
    'with `tokenPace.userAgent: honest` no Claude Code version is sent at all',
    // §0a.2: existence only, no shell, no script.
    'only from a `claude.exe` found in a directory of the `PATH`', 'nothing is read from it', 'without a shell',
    'the npm shim `claude.cmd`, a `.bat` and a `.ps1` are never started',
  ]) {
    assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  // The quota sources page: the order, the Windows rule and the three log forms.
  const quota = doc.quotaSources.replace(/\s+/g, ' ')
  for (const claim of [
    'The version comes from three sources, in this order', 'what `claude --version` prints, asked once per session',
    'the version the newest Claude Code session on this machine wrote into its transcript', 'an agent\'s transcript is not asked',
    'asked again at every fetch', 'where neither is known, a fixed version',
    'each absolute directory among its first 64 entries is checked for that one file\'s existence — nothing is read from it — and the file is started by its full path, without a shell',
    'The npm shim `claude.cmd`, a `.bat` and a `.ps1` are never started',
    '`claude: user agent version 2.1.281 (from claude --version)`', '`(from the newest transcript)`', '`(fallback)`',
    '`honest` sends `token-pace/<version>` instead, and none of the above',
  ]) {
    assert.ok(quota.includes(claim), `docs/quota-sources.md does not say: ${claim}`)
  }
  assert.equal(quota.includes('(a constant if that fails)'), false, 'docs/quota-sources.md still names the CLI as the only source')
  assert.match(CLAUDE_VERSION_FALLBACK, /^\d{1,3}\.\d{1,3}\.\d{1,4}$/)
  // The Windows page: one paragraph, the shim never started, the log line.
  const windows = doc.windows.replace(/\s+/g, ' ')
  for (const claim of ['**The Claude Code version on Windows.**', 'only from a `claude.exe` it finds in a directory of the `PATH`',
    'that shim is never started', 'the version then comes from the newest Claude Code session\'s transcript',
    '`claude: user agent version 2.1.281 (from the newest transcript)`']) {
    assert.ok(windows.includes(claim), `docs/windows-wsl-remote.md does not say: ${claim}`)
  }
})

// ---------------------------------------------------------------------------
// 1.7 P11: what 1.7.0 shipped, where a reader looks for it
// ---------------------------------------------------------------------------

/** The German runtime bundle, for the words the German page and the German manifest share. */
const GERMAN = JSON.parse(readDoc('l10n/bundle.l10n.de.json')) as Record<string, string>
const flatText = (text: string): string => text.replace(/\s+/g, ' ')
const nlsEn = JSON.parse(readDoc('package.nls.json')) as Record<string, string>
const nlsDe = JSON.parse(readDoc('package.nls.de.json')) as Record<string, string>

test('the provider switch is named where a reader looks: its three buttons, „Alle", and what it does not reach (1.7 F1)', () => {
  // The buttons are the registry's titles in its order, then All — the page's words, not the docs'.
  const titles = SOURCES.map((s) => SOURCE_TITLE[s])
  // 2.0 P5 (pinned and changed: Gemini CLI's button — dashboard.md, the README's line, the walkthrough and its manifest step name it).
  assert.deepEqual(titles, ['Claude Code', 'Codex', 'Gemini CLI'], 'the registry changed: name the new buttons on the pages')
  assert.ok(readDoc('src/dashboard.ts').includes("'All': t('All'),"), 'the page no longer carries the All button\'s word')
  assert.equal(GERMAN['All'], 'Alle')
  assert.equal(GERMAN['Providers'], 'Anbieter')
  const dash = flatText(doc.dashboard)
  assert.ok(dash.includes(`${titles.map((t) => `\`${t}\``).join(', ')}, \`All\` (German \`${GERMAN['All']}\`)`),
    'docs/dashboard.md does not name the switch\'s buttons as the page writes them')
  assert.ok(flatText(README).includes(`\`${titles.join(' · ')} · All\``), 'README.md does not name the switch')
  assert.ok(readDoc('media/walkthrough/dashboard.md').includes(`${titles.map((t) => `\`${t}\``).join(', ')}, \`All\``),
    'the walkthrough does not name the switch')
  assert.ok(nlsEn['walkthrough.getStarted.openDashboard.description'].includes(`${titles.join(' · ')} · All`), 'the walkthrough step does not name the switch')
  assert.ok(nlsDe['walkthrough.getStarted.openDashboard.description'].includes(`${titles.join(' · ')} · ${GERMAN['All']}`)
    && nlsDe['walkthrough.getStarted.openDashboard.description'].includes('Anbieterschalter'), 'the German walkthrough step does not name the switch (§6: Anbieterschalter)')
  // Under Codex the two Claude-only sections are left out — the manifest says so of both. 2.0 P7 (pinned and changed:
  // §3 B7 rule 5 — and under Gemini CLI, which the two values now name beside Codex).
  assert.ok(nlsEn['config.dashboard.sections.enum.agents'].includes('left out while the provider switch shows Codex or Gemini CLI'))
  assert.ok(nlsEn['config.dashboard.sections.enum.context'].includes('left out while the provider switch shows Codex or Gemini CLI'))
  for (const key of ['config.dashboard.sections.enum.agents', 'config.dashboard.sections.enum.context']) {
    assert.ok(nlsDe[key].includes('ausgeblendet, solange der Anbieterschalter Codex oder Gemini CLI zeigt'), `${key} does not say it in German`)
  }
  // The text views follow it — and say which provider they show, in the words the code writes.
  assert.ok(readDoc('src/textViews.ts').includes("t('{0} only', shown)"), 'the markdown range line no longer names the provider')
  const commands = flatText(doc.commands)
  for (const row of ['Show Usage (Quick Pick)', 'Show Usage as Text', 'Copy Usage Summary']) {
    const line = doc.commands.split('\n').find((l) => l.startsWith(`| \`Token Pace: ${row}\``))
    assert.ok(line && line.includes('following the dashboard\'s provider switch'), `docs/commands.md: ${row} does not say it follows the switch`)
  }
  assert.ok(commands.includes('every provider, whatever the switch shows'), 'docs/commands.md does not say the exports follow no switch')
  // 2.1.3 (pinned and changed, F6 R10-4: "While the switch shows Codex, …" → Codex or Gemini CLI, as the view model's
  // `claudeOnly` leaves the section out under both since 2.0).
  assert.ok(flatText(doc.agents).includes('While the switch shows Codex or Gemini CLI, neither of the two prints an Agents part'), 'docs/agents.md does not say the text views leave the Agents part out')
  assert.ok(flatText(doc.export).includes('The CSV and JSON exports and *Copy Diagnostics* follow neither the switch nor the chips'))
  // What it does not reach: the bar, the budget item, the agents entry, the alerts — where a reader looks.
  const bar = flatText(doc.statusBar)
  assert.ok(bar.includes('**The dashboard\'s provider switch does not reach the bar.**')
    // 1.8 A5 (pinned and changed: the `cache` entry joined the list).
    && bar.includes('the entries, their tooltips, the `budget` entry (every budget), the `agents` entry, the `cache` entry and the alerts stay as the settings above make them'),
    'docs/status-bar.md does not say the switch governs nothing on the bar')
  assert.ok(flatText(doc.budgetsAlerts).includes('the switch hides a row, it never moves a figure')
    && flatText(doc.budgetsAlerts).includes('the status bar\'s `budget` entry and the budget alerts keep every budget, whatever the switch shows'),
    'docs/budgets-alerts.md does not say what the switch does to the budgets')
  assert.ok(flatText(readDoc('media/walkthrough/status-bar.md')).includes('The dashboard\'s provider switch changes nothing on the bar.'), 'the status-bar walkthrough does not say it')
  // The host reads every budget for the bar and the alerts, which is what the pages promise.
  assert.equal((readDoc('src/extension.ts').match(/latestVm\?\.allBudgets \?\? \[\]/g) ?? []).length, 2, 'the bar or the alerts read another budget list')
})

test('the group of earlier sessions is named where a reader looks, with its words, its cap and its keys (1.7 F2)', () => {
  assert.ok(readDoc('src/agentTreeBuild.ts').includes("t('Earlier sessions ({0})'"), 'the group is no longer named so')
  assert.equal(GERMAN['Earlier sessions ({0})'], 'Frühere Sitzungen ({0})')
  assert.ok(flatText(README).includes('one closed row, `Earlier sessions (12)`'), 'README.md does not name the group')
  assert.ok(readDoc('media/walkthrough/dashboard.md').includes('in one closed row, `Earlier sessions (12)`'), 'the walkthrough does not name the group')
  assert.ok(nlsEn['walkthrough.getStarted.openDashboard.description'].includes('“Earlier sessions (12)”'), 'the walkthrough step does not name the group')
  assert.ok(nlsDe['walkthrough.getStarted.openDashboard.description'].includes('„Frühere Sitzungen (12)“'), 'the German walkthrough step does not name the group (§6)')
  const agents = flatText(doc.agents)
  for (const claim of [
    // The keyboard: Enter and Space toggle the group, and Tab's and a push's fallback is the first item.
    '| `Enter` / `Space` | opens the node\'s details under its row, or closes them again; on a `50 more` line, shows the next fifty; on the group of earlier sessions, which has no details, opens or closes the group |',
    'else the first item: the first active session, or the group of earlier sessions when no session is active — and the',
    '—, else on the first item: the first active session, or the group of earlier sessions when no session is active.',
    'The one row without details is the group of earlier sessions: the same click or key opens or closes the group.',
    'the group of earlier sessions, which cannot be selected, says nothing of that',
    // The Quick Pick counts what the tree lists: the active roots and the group's — both capped.
    `at most ${MAX_ROOTS} active ones and ${MAX_ROOTS} earlier ones`,
  ]) assert.ok(agents.includes(claim), `docs/agents.md does not say: ${claim}`)
  const dash = flatText(doc.dashboard)
  for (const claim of [
    'all but the row of earlier sessions, a container with no state and no figures of its own',
    'a click on the row of earlier sessions opens or closes that row instead, since it has no details',
    'the group of earlier sessions, which has no state, no figures and no details, is named by its words and its tally alone and carries no `aria-selected`',
    'the earlier sessions\' too, whose group is closed on the page',
    '`… · the 23 most recent sessions of the last 7 days`',
    'the group of earlier sessions a list item without a state or a figure and its sessions one level in',
  ]) assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  // The page's keys do what the pages say: the group's row toggles, and Enter/Space act on the row.
  const page = readDoc('src/webview/main.ts')
  assert.ok(page.includes("data-act=\"' + (group ? 'agentToggle' : 'agentSelect')"), 'the group\'s row no longer toggles it')
  assert.ok(page.includes("(group ? '' : ' aria-selected=\"' + on + '\"')"), 'the group carries aria-selected again')
})

test('the state colours are named where a reader looks, as the stylesheet\'s four tokens mix them (1.7 F4)', () => {
  const css = readDoc('src/dashboard.ts')
  // The four hues the pages name are the four the stylesheet mixes, each from the token of its state.
  const sources: Record<string, string> = {
    done: 'var(--ok)',
    unknown: 'var(--vscode-list-warningForeground, var(--warn))',
    failed: 'var(--vscode-list-errorForeground, var(--error))',
    // 2.0 P4 (pinned and changed: var(--claude) → var(--accent) — §3 A4: the running state wears the page's accent, the
    // same blue, so the pages' "blue running" stays true).
    running: 'var(--accent)',
  }
  for (const [state, from] of Object.entries(sources)) {
    assert.ok(css.includes(`--ag-c-${state}: color-mix(in srgb, ${from} 60%, var(--vscode-foreground));`), `--ag-c-${state} is no longer mixed from ${from}`)
  }
  for (const [token, hue] of [['--ok', 'green'], ['--warn', 'yellow'], ['--error', 'red'], ['--claude', 'blue'], ['--accent', 'blue']]) {
    assert.ok(css.includes(`${token}: var(--vscode-charts-${hue});`), `${token} is no longer the theme's ${hue}`)
  }
  const words = 'green done, yellow unknown, red failed, blue running'
  for (const [name, text] of [['README.md', README], ['docs/agents.md', doc.agents], ['docs/dashboard.md', doc.dashboard],
    ['docs/numbers.md', doc.numbers], ['media/walkthrough/dashboard.md', readDoc('media/walkthrough/dashboard.md')]] as const) {
    assert.ok(flatText(text).includes(words), `${name} does not name the four state colours`)
  }
  assert.ok(flatText(README).includes('never as the only sign, and guide lines connect every child to its parent'), 'README.md does not say the colour is never alone, nor name the guide lines')
  // Review 3 #2 (accepted): the hues are the theme's own and may lie close on a theme.
  assert.ok(flatText(doc.agents).includes('The four hues are the theme\'s own, so on some themes two of them lie close together'),
    'docs/agents.md does not say the hues may lie close together')
})

test('a band of the chart under BAND_THIN_PX keeps its pattern without the ring, where the pages say it (1.7 P7b)', () => {
  const m = /const BAND_THIN_PX = (\d+);/.exec(readDoc('src/webview/main.ts'))
  assert.ok(m, 'src/webview/main.ts no longer states the height of a thin band')
  const px = Number(m[1])
  assert.ok(flatText(doc.dashboard).includes(`all but a band drawn under ${px} px tall, which the ring would cover whole`), 'docs/dashboard.md states another height')
  assert.ok(flatText(readDoc('CHANGELOG.md')).includes(`a band drawn under ${px} px tall keeps its pattern without the ring`), 'the 1.7.0 notes state another height')
})

test('a transient failure of our own fetch: the sentence the views print, the kinds the pages call transient, the attempt words (1.7 W1, W2, P4b)', () => {
  // The kinds FAILURE_TRANSIENT calls transient are the ones the pages list — any change is a docs change.
  const transient = Object.entries(FAILURE_TRANSIENT).filter(([, v]) => v).map(([k]) => k).sort()
  assert.deepEqual(transient, ['offline', 'retry', 'unknown'], 'the transient kinds changed: say which on docs/quota-sources.md')
  const quota = flatText(doc.quotaSources)
  assert.ok(quota.includes('Transient means the cause passes by itself and another attempt is scheduled after a backoff: a `429` or a server error, a network error (timeout, DNS, TLS, proxy), an unclassified status or error.'),
    'docs/quota-sources.md does not say which failures are transient')
  assert.ok(quota.includes('A permanent cause — missing, expired or rejected credentials, a refused endpoint (`403`), no `codex` executable, an answer without windows — is not said beside a reading'))
  // The sentence as lastFailureText writes it, word for word on every page that quotes it.
  const tcfg: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
  const now = Date.UTC(2026, 8, 24, 14, 40)
  assert.ok(readDoc('src/poller.ts').includes("'HTTP {0} — backing off before the next attempt'"), 'the poller words a 429 otherwise')
  const q: QuotaState = {
    source: 'claude', ok: true, origin: 'poll', fetchedAt: Math.floor((now - 2 * HOUR) / 1000), planType: null, windows: [],
    lastFailure: { at: Date.UTC(2026, 8, 24, 14, 20), problem: 'HTTP 429 — backing off before the next attempt', kind: 'retry' },
    nextAttemptAt: now + 72 * 60_000, attemptHeld: null,
  }
  const sentence = lastFailureText(q, now, tcfg)
  assert.equal(sentence, 'Last attempt at 14:20 failed: HTTP 429 — backing off before the next attempt · next attempt in 1h12m')
  for (const [name, text] of [['docs/quota-sources.md', doc.quotaSources], ['docs/status-bar.md', doc.statusBar], ['docs/status-bar-states.md', STATES],
    ['docs/troubleshooting.md', doc.troubleshooting], ['docs/dashboard.md', doc.dashboard], ['docs/export.md', doc.export],
    ['CHANGELOG.md', readDoc('CHANGELOG.md')]] as const) {
    assert.ok(flatText(text).includes(sentence as string), `${name} does not quote the sentence as the views print it`)
  }
  assert.equal(lastFailureText({ ...q, lastFailure: { ...q.lastFailure!, kind: 'noToken' } }, now, tcfg), null, 'a permanent cause is said beside a reading')
  // The attempt's words: the countdown, due, held for focus — never a reset's "reset due".
  assert.equal(retryWords({ kind: 'in', text: '1h12m' }), 'retry 1h12m')
  assert.equal(retryWords({ kind: 'due' }), 'retry due')
  assert.equal(retryWords({ kind: 'focus' }), 'retry waiting for focus')
  assert.equal(nextAttemptWords({ kind: 'focus' }), 'next attempt waiting for focus')
  assert.equal(refreshWords({ kind: 'focus' }), 'waiting for focus')
  assert.ok(flatText(doc.dashboard).includes('`next attempt due` once that time has passed, `next attempt waiting for focus` while a background window holds it back; a permanent cause adds no line'),
    'docs/dashboard.md\'s quota row does not name the card\'s failure line')
  assert.ok(flatText(doc.troubleshooting).includes('as the detail line under the provider\'s item in the Quick Pick'), 'docs/troubleshooting.md does not say where the Quick Pick puts it')
  assert.ok(flatText(doc.quotaSources).includes('backs off for up to two hours and no new figure arrives'), 'docs/quota-sources.md still says nothing new is shown')
  assert.equal(flatText(doc.quotaSources).includes('shows nothing new'), false, 'docs/quota-sources.md still says nothing new is shown')
  assert.ok(readDoc('media/walkthrough/status-bar.md').includes('`CC 5h ██┃▁▁▁▁▁ 25% · resets 2h14m $(history) 2h · $(clock) retry 1h12m`'), 'the status-bar walkthrough does not show the suffix')
  // The manifest in both languages, in the words each build shows.
  const focus = refreshWords({ kind: 'focus' })
  assert.ok(nlsEn['config.pollOnlyWhenFocused.description'].includes(`“${focus}”`), 'pollOnlyWhenFocused does not quote the attempt\'s words')
  assert.ok(nlsDe['config.pollOnlyWhenFocused.description'].includes(`„${GERMAN[focus]}“`), 'the German pollOnlyWhenFocused does not quote the German words')
  assert.ok(nlsEn['config.staleAfterMinutes.description'].includes(`(“${retryWords({ kind: 'in', text: '1h12m' })}”)`), 'staleAfterMinutes does not name the suffix')
  assert.ok(nlsDe['config.staleAfterMinutes.description'].includes(`(„${GERMAN['retry {0}'].replace('{0}', '1h12m')}“)`), 'the German staleAfterMinutes does not name the suffix')
})

test('the user agent\'s manifest words, the privacy page\'s conditions and quota.json\'s last failed attempt (1.7 §0a.1–0a.3)', () => {
  const en = nlsEn['config.userAgent.description']
  const de = nlsDe['config.userAgent.description']
  for (const claim of ['what `claude --version` prints', 'on Windows only from a `claude.exe` on the PATH, never the npm shim `claude.cmd`',
    'else the version the newest Claude Code session wrote into its transcript, else a fixed version', 'no new figure arrives']) {
    assert.ok(en.includes(claim), `config.userAgent.description does not say: ${claim}`)
  }
  for (const claim of ['was `claude --version` ausgibt', 'nie über das npm-Startskript `claude.cmd`', 'die neueste Claude-Code-Sitzung in ihr Transkript geschrieben hat', 'es kommt keine neue Zahl']) {
    assert.ok(de.includes(claim), `config.userAgent.description (German) does not say: ${claim}`)
  }
  for (const stale of ['a constant if it cannot be detected', 'shows nothing new', 'eine Konstante', 'zeigt nichts Neues']) {
    assert.equal(en.includes(stale) || de.includes(stale), false, `config.userAgent.description still says: ${stale}`)
  }
  assert.ok(nlsEn['config.userAgent.enum.claudeCode'].startsWith('claude-code/<the Claude Code version: from the CLI, else the newest transcript, else fixed>'))
  assert.ok(nlsDe['config.userAgent.enum.claudeCode'].startsWith('claude-code/<die Claude-Code-Version: von der CLI, sonst aus dem neuesten Transkript, sonst fest>'))
  // §0a.1: the privacy page names the conditions, and claims no new field.
  const privacy = flatText(doc.privacy)
  for (const claim of ['The header goes only with the one consent-gated fetch — in `quotaSource: poll`, after you allowed it, to `https://api.anthropic.com/api/oauth/usage` — and only under `tokenPace.userAgent: claudeCode`.',
    'No field is read for it that was not read before', 'and the read contract is unchanged',
    // §0a.3: what quota.json keeps of a failed attempt, what never, and when it goes.
    'and `quota.json`, which holds the readings of the quota fetch and, per provider, its last failed attempt: when it was, its kind and the fetch\'s own words',
    'never a token, a header or an exception\'s text; the entry goes with the next successful fetch, with *Clear Stored Data…* and with the file']) {
    assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  // The file holds what the pages say: the time, the kind and the words, nothing else.
  const manager = readDoc('src/quotaManager.ts')
  assert.ok(manager.includes('if (f) failed[src] = { at: f.at, kind: f.kind, text: f.text }'), 'quota.json keeps more of a failed attempt than the pages say')
  assert.ok(/clearPolled\(\): void \{[\s\S]*?this\.problem = \{\}/.test(manager), 'Clear Stored Data no longer forgets the failed attempts')
  assert.ok(flatText(doc.export).includes('the quota cache (`quota.json` — the readings of Token Pace\'s own fetch, the time of its next attempt and, per provider, its last failed attempt)'),
    'docs/export.md does not say what quota.json holds')
  assert.ok(flatText(doc.windows).includes('The Token Pace log says which, once, and again only when the version or its source changes'), 'docs/windows-wsl-remote.md says the log names it only once')
  assert.ok(flatText(README).includes('`quota.json` keeps the last failed attempt: its time, its kind and the fetch\'s own words, never a token, a header or an exception\'s text'),
    'README.md\'s privacy paragraph does not name quota.json\'s failed attempt')
})

test('the smaller 1.7 changes are on the pages: the compaction without a trigger, the revisions, one bucket copy, the injected probe (1.7 V-A, P-A, D-C)', () => {
  assert.ok(readDoc('src/agentTreeBuild.ts').includes("t('{0} · last at {1} (–, {2} → {3})'"), 'a compaction without a trigger is written otherwise')
  assert.ok(flatText(doc.agents).includes('whether it was asked for (`manual`) or Claude Code\'s own (`auto`) — `–` where the line recorded no trigger —'),
    'docs/agents.md does not say what a compaction without a trigger reads')
  // 1.8 P5 (pinned and changed): 1.6.0 and 1.7.0 kept revision 8 — history beside 1.8.0's 9.
  assert.ok(flatText(doc.agents).includes('revision **8** in 1.6.0 and 1.7.0'), 'docs/agents.md does not say 1.7.0 kept the revision')
  assert.ok(flatText(doc.counting).includes('8 in 1.6.0 and 1.7.0 —'), 'docs/counting.md does not say 1.7.0 kept the revision')
  const dev = flatText(doc.development)
  assert.ok(dev.includes('one copy instead of 25; the figures are the same'), 'docs/development.md does not name the one bucket copy')
  assert.ok(dev.includes('`test/poller.test.ts`') && dev.includes('no test starts a process or reads the real `PATH`'), 'docs/development.md does not name the injected probe')
  assert.ok(existsSync(join(ROOT, 'test/poller.test.ts')), 'the page names a test file that is not there')
  assert.ok(readDoc('src/viewModel.ts').includes('shareBuckets'), 'the unshared path the page compares with is gone')
})

/** 1.8 P5: what 1.7.0 shipped where 1.8 moved on — the agent tables' revision (1.8.0 raises it to 9). */
const RELEASED_1_7 = { AGENT_TABLES_REVISION: 8 } as const
/** 1.9 P17: the agent tables' revision 1.8.0 shipped, where 1.9 moved on to 10 (§0a.1) — RELEASED_1_8's, defined before its first use. */
const RELEASED_1_8_REVISION = 9

test('the 1.7.0 release notes: in the order a store page reads, the versions unchanged, no speed claim, no path or secret', () => {
  const log = readDoc('CHANGELOG.md')
  // 1.8 P11 (pinned and changed: "the newest CHANGELOG entry is 1.7.0"): 1.8.0 stands above it now,
  // so the 1.7.0 entry is found by its heading; the 1.8.0 entry has a test of its own below.
  const first = log.indexOf('\n## 1.7.0 ')
  assert.ok(first >= 0, 'the CHANGELOG has no 1.7.0 entry')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  assert.match(entry, /^\n## 1\.7\.0 — \d{4}-\d{2}-\d{2}\n\n\*\*/, 'the 1.7.0 entry lost its date, or does not open with its summary')
  const flat = flatText(entry)
  const order = ['### Added', '### Changed', '### Fixed', '### Privacy'].map((h) => flat.indexOf(h))
  assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'the 1.7.0 entry\'s sections are missing or out of order')
  for (const claim of [
    '**The provider switch.**', '**Earlier sessions in one closed row.**', '**State colours on the rows.**', '**Guide lines in the tree.**',
    '**The failed attempt beside a stale reading.**', `(German „${GERMAN['All']}")`, '`Earlier sessions (12)`',
    `At most ${MAX_ROOTS} active and ${MAX_ROOTS} earlier sessions are listed`,
    'green done, yellow unknown, red failed, blue running', '**Copy Diagnostics** says `next attempt` where it said `backoff until`',
    '**The Agents and Context sections are left out while the switch shows Codex**',
    'The status bar, its tooltips, the `budget` and `agents` entries, the alerts, the CSV and JSON exports and *Copy Diagnostics* follow no view',
    '**`retry reset due`.**', 'it now reads `retry due`', '`12.3K lower bound, since 11:59`', 'one copy instead of 25, the same figures',
    `\`STATE_VERSION\` ${RELEASED_1_13.STATE_VERSION}, \`AGENT_TABLES_REVISION\` ${RELEASED_1_7.AGENT_TABLES_REVISION} and the export's \`schema_version\` ${RELEASED_1_10.EXPORT_SCHEMA_VERSION} (\`EXPORT_SCHEMA_VERSION\` ${RELEASED_1_10.EXPORT_SCHEMA_VERSION}) are the values 1.6.0 wrote, unchanged`,
    'the update replays nothing and re-reads nothing',
    'Nothing new is read from any Claude Code or Codex file, and the read contract is unchanged.',
    'never a credential, a header or an exception\'s text',
  ]) assert.ok(flat.includes(claim), `the 1.7.0 entry does not say: ${claim}`)
  // Every version the entry names is the one 1.7.0 shipped: no bump is claimed. 1.8 P5 (pinned and
  // changed): the code's revision is 9 since, so the entry is held to 1.7.0's values, the two
  // unchanged ones still read from the code. 1.11 P5 (pinned and changed, §3 C4 rule 4): the export's is 4 since, so
  // the entry is held to 1.7.0's 3 as well.
  for (const m of flat.matchAll(/`(STATE_VERSION|AGENT_TABLES_REVISION|EXPORT_SCHEMA_VERSION)` (\d+)/g)) {
    const actual = { STATE_VERSION: RELEASED_1_13.STATE_VERSION, AGENT_TABLES_REVISION: RELEASED_1_7.AGENT_TABLES_REVISION, EXPORT_SCHEMA_VERSION: RELEASED_1_10.EXPORT_SCHEMA_VERSION }[m[1] as 'STATE_VERSION']
    assert.equal(Number(m[2]), actual, `the 1.7.0 entry says ${m[1]} ${m[2]}`)
  }
  // P-A is one copy, not a speed-up (the lead's rule: nothing measured one).
  assert.equal(/faster|speed-?up|speeds? up|quicker|performance/i.test(entry), false, 'the 1.7.0 entry claims a speed-up')
  assert.equal(entry.includes('package.json'), false, 'the 1.7.0 entry talks about the manifest\'s version')
  // A store page: no path of the machine it was built on, no internal file, no secret.
  for (const never of [/\/home\//, /plan-1\.\d/, /p11-input/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//, /[A-Za-z]:\\/, /\/tmp\//]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 1.7.0 entry mentions ${never}`)
  }
})

test('docs/dashboard.md says the chart\'s labels are thinned to the width a column has, also when a folded section is opened, as the page\'s one toggle listener does (1.8 L-6)', () => {
  const dash = doc.dashboard.replace(/\s+/g, ' ')
  for (const claim of ['The value labels over the columns and the dates under them are thinned to the width a column actually has',
    'each column\'s total still in its tooltip', 'fitted again when the sidebar is resized and when a folded chart section is opened',
    // 1.8 Review 1: the step is the column width's (fitChart: 30 px a value, 34 px a date) — over the default
    // 30 days the harness measures every 3rd value and 4th date at 420 px, every 7th and 8th at 260 px.
    'only every n-th one where they would crowd (over 30 days every third value and every fourth date in a 420 px sidebar, every seventh and every eighth at 260 px)']) {
    assert.ok(dash.includes(claim), 'docs/dashboard.md does not say: ' + claim)
  }
  assert.equal(dash.includes('every second, third or sixth one'), false, 'docs/dashboard.md names steps the fit does not take')
  const src = readDoc('src/webview/main.ts')
  // 2.1.2 (pinned and changed), audit A5-6: a toggle that opened or closed a section since the last fit runs them.
  assert.ok(src.includes("document.addEventListener('toggle', (ev) => { if (vm && toggleChangedFit(ev)) applyFits(); }, true);"), 'opening a section no longer runs every fit: say it in the docs')
  assert.ok(src.includes("window.addEventListener('resize', () => { if (vm) applyFits(); });"), 'a resize no longer runs every fit: say it in the docs')
})

test('the pages say what 1.8 P5 keeps: the newest cache request of a main session, the Codex turn, revision 9, the Opus 5.5 row (§0a.2, §0a.3, §0a.5)', () => {
  const flat = (text: string): string => text.replace(/\s+/g, ' ')
  // docs/counting.md and docs/agents.md: the revision 1.8.0 raised, and why. 1.9 P17 (pinned and changed):
  // the code's revision is 10 since (§0a.1), so 1.8.0's 9 is history beside it, as 1.7.0's 8 is.
  const counting = flat(doc.counting)
  assert.ok(counting.includes(`, ${RELEASED_1_8_REVISION} in 1.8.0, 8 in 1.6.0 and 1.7.0 —`), 'docs/counting.md does not state 1.8.0\'s revision')
  assert.ok(counting.includes('1.8.0 raised it to 9 for the [prompt-cache estimate](prompt-cache.md#how-the-estimate-is-made)'),
    'docs/counting.md does not say why the revision rose')
  assert.ok(flat(doc.agents).includes(`revision **${RELEASED_1_8_REVISION}** in 1.8.0`), 'docs/agents.md does not state 1.8.0\'s revision')
  // docs/prompt-cache.md: the section, the fields it keeps, the six stop reasons, the literal, why it errs.
  const pc = flat(doc.promptCache)
  assert.ok(doc.promptCache.includes('\n## How the estimate is made\n'), 'docs/prompt-cache.md has no "How the estimate is made"')
  for (const field of ['timestamp', 'ephemeral_1h_input_tokens', 'usage.cache_creation', 'input_tokens', 'cache_creation_input_tokens',
    'cache_read_input_tokens', 'output_tokens', 'message.model', 'stop_reason', 'type', 'token_count', 'turn_context', 'model']) {
    assert.ok(doc.promptCache.includes(`\`${field}\``), `docs/prompt-cache.md does not name \`${field}\``)
  }
  assert.ok(pc.includes(STOP_REASONS.map((v) => `\`${v}\``).slice(0, -1).join(', ') + ` and \`${STOP_REASONS[STOP_REASONS.length - 1]}\``),
    'docs/prompt-cache.md does not list the stop reasons as the code keeps them')
  for (const claim of ['never an agent\'s transcript', 'every figure of that estimate carries `~`', 'which is why it carries `~`',
    'runs late by the time the model took to start its reply', 'would make it early', 'the time and the model of the newest counted turn of a rollout that is not a fork',
    'not rebuilt after the update']) {
    assert.ok(pc.includes(claim), `docs/prompt-cache.md does not say: ${claim}`)
  }
  // docs/privacy.md: the same fields, the literal the raw line is matched on, the Codex value, the leak test.
  const privacy = flat(doc.privacy)
  assert.ok(privacy.includes(`the unescaped literal \`${USER_LINE_LITERAL}\` on the raw line`), 'docs/privacy.md does not name the user-line literal')
  assert.ok(privacy.includes(STOP_REASONS.map((v) => `\`${v}\``).slice(0, -1).join(', ') + ` and \`${STOP_REASONS[STOP_REASONS.length - 1]}\``),
    'docs/privacy.md does not list the stop reasons as the code keeps them')
  for (const claim of ['of a main session\'s newest reply that used the prompt cache its time, the kind of cache it wrote (5 minutes or 1 hour), its size in tokens and its model',
    '`usage.cache_creation.ephemeral_1h_input_tokens`', 'the time and model of the newest turn', 'So does the prompt-cache request (1.8)']) {
    assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  // docs/cost.md: the Opus 5.5 row as the table holds it, its own check day, and what it changes.
  const row = PRICES['claude-opus-5-5'][0]
  assert.equal(row.from, OPUS_5_5_CHECKED)
  const cost = flat(doc.cost)
  const usd = (n: number): string => `$${Number.isInteger(n) ? n : n.toFixed(2)}`
  // 1.11 P5 (pinned and changed, §3 C5 rule 3): the two days written from the constants by longDay, no longer two
  // literals beside a check that the constants equal them — a re-check of the table changes prices.ts and cost.md only.
  for (const claim of [`${usd(row.input)} per million input tokens, ${usd(row.cacheWrite5m)} for a 5-minute cache write, ${usd(row.cacheWrite1h)} for a 1-hour cache write, ${usd(row.cacheRead)} for a cache hit and ${usd(row.output)} for output; fast mode ${usd(row.fast!.input)} in and ${usd(row.fast!.output)} out`,
    `the **Claude Opus 5.5** row from a check of Anthropic's pricing page on **${longDay(OPUS_5_5_CHECKED)}**`, 'priced from this row, and the exports mark it (`priceApproximate`)', // 2.1.2 (pinned and changed), audit A4-13
    'Opus 5.5 reads it at $0.20/MTok (0.05×)', `**Prices as of ${longDay(PRICES_AS_OF)}**`]) {
    assert.ok(cost.includes(claim), `docs/cost.md does not say: ${claim}`)
  }
  assert.ok(Math.abs(row.cacheRead / row.input - 0.05) < 1e-12, 'the page\'s 0.05× is the row\'s multiple')
  // 2.1.2 C2 (audit A4-13): the page said every figure of a day no rule covers is marked approximate; only the exports
  // carry that flag, and no view reads it.
  assert.ok(cost.includes('and the exports mark such a figure (`priceApproximate`). The dashboard marks no single figure'), 'docs/cost.md does not say who marks an approximate price')
  assert.equal(cost.includes('nearest known rule and marked `approximate`'), false, 'docs/cost.md still says the figure is marked')
  for (const f of ['src/stats.ts', 'src/viewModel.ts', 'src/statusText.ts', 'src/webview/main.ts']) {
    assert.equal(/\bapproximate\b/.test(readDoc(f)), false, `${f} reads the approximate flag: say where it is shown in docs/cost.md`)
  }
  // The stale claims the row made wrong are gone.
  assert.equal(cost.includes('Opus 4.6** alone'), false, 'docs/cost.md still gives fast mode to Opus 4.6 alone')
  assert.equal(cost.includes('2 September 2026'), false, 'docs/cost.md still dates the table 2 September')
})

/**
 * 1.8 P6 (§3 A8 test 17): the prompt-cache page states the watch as the code has it — its constants,
 * the six state lines, the cost comparison with the table's own factors, the Codex line —, the
 * dashboard page and the numbers page point at it, and none of the places 1.3 promised "never an
 * estimate" in still says so (status-bar.md's tooltip sentence is P7's, with the tooltip rows).
 */
test('the prompt-cache page states the watch as the code has it, and 1.3\'s "never an estimate" is gone from the places it stood (1.8 P6)', () => {
  const cw = require('../src/cacheWatch') as typeof import('../src/cacheWatch')
  const flat = (text: string): string => text.replace(/\s+/g, ' ')
  const pc = flat(doc.promptCache)
  const minutes = (ms: number): string => `${ms / 60_000} minutes`
  for (const [name, value] of [
    ['CACHE_COOLING_LEAD_MS', minutes(cw.CACHE_COOLING_LEAD_MS)], ['CACHE_COLD_SHOWN_MS', minutes(cw.CACHE_COLD_SHOWN_MS)],
    ['CACHE_WATCH_MAX', String(cw.CACHE_WATCH_MAX)], ['CACHE_TEXT_MAX', String(cw.CACHE_TEXT_MAX)],
    ['BRIDGE_SKEW_MS', `${cw.BRIDGE_SKEW_MS / 1000} seconds`], ['CODEX_RETENTION_MS', minutes(cw.CODEX_RETENTION_MS)],
  ] as const) {
    assert.ok(doc.promptCache.includes(`| \`${name}\` | ${value} |`), `docs/prompt-cache.md does not state ${name} = ${value}`)
  }
  // The six state lines, as the table has them.
  for (const line of ['{0} · prompt cache warm · cools in {1} (1 h TTL)', '{0} · prompt cache cools in {1} (1 h TTL)',
    '{0} · prompt cache cold since {1} (1 h TTL)', '{0} · prompt cache warm · cools in ~{1} (1 h TTL, estimated from the transcript)',
    '{0} · prompt cache cools in ~{1} (1 h TTL, estimated from the transcript)', '{0} · prompt cache cold since ~{1} (1 h TTL, estimated from the transcript)']) {
    assert.ok(doc.promptCache.includes(`\`${line}\``), `docs/prompt-cache.md does not show ${line}`)
  }
  // The examples, as the real functions render them: Opus 5.5 on the page's day, 4 m 10 s before 14:52.
  const tz: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
  const expiry = Date.UTC(2026, 8, 24, 14, 52)
  const e = {
    sessionId: '9d0eb37a-0000', name: 'Session Tue 14:20 · 9d0eb37a', source: 'bridge' as const, ttl: '1h' as const,
    expiresAt: expiry, phase: 'cooling' as const, recache: 152_300, model: 'claude-opus-5-5',
  }
  const now = expiry - 250_000
  const examples = [
    cw.cacheLineText(e, now, tz), cw.cacheCostText(e, now, tz, {}, true),
    cw.cacheLineText({ ...e, phase: 'cold' }, expiry + 60_000, tz), cw.cacheCostText({ ...e, phase: 'cold' }, expiry + 60_000, tz, {}, true),
    cw.cacheCostText({ ...e, model: 'claude-experimental-x' }, now, tz, {}, true), cw.cacheMoreText(2),
    cw.codexCacheText({ at: expiry - cw.CODEX_RETENTION_MS, model: 'gpt-5.6-sol' }, expiry - 20 * 60_000, tz),
  ]
  for (const x of examples) assert.ok(x !== null && pc.includes(x), `docs/prompt-cache.md does not show: ${x}`)
  // The factors the table gives today, in the page's words.
  const factor = (m: string, k: 'cacheWrite1h' | 'cacheRead'): string => cw.factorText(PRICES[m][0][k] / PRICES[m][0].input)
  // Every Claude row of the table by its two factors, so that "every other Claude model" is true of the rest.
  const by = (write: string, read: string): string[] => Object.keys(PRICES).filter((m) => m.startsWith('claude-')
    && factor(m, 'cacheWrite1h') === write && factor(m, 'cacheRead') === read).sort()
  assert.deepEqual(by('2', '0.05'), ['claude-opus-5-5', 'claude-opus-5-6', 'claude-sonnet-5-5', 'claude-sonnet-5-6'])
  assert.deepEqual(by('2', '0.025'), ['claude-fable-5-1', 'claude-fable-5-2', 'claude-mythos-5-1', 'claude-mythos-5-2'])
  assert.equal(by('2', '0.1').length + 8, Object.keys(PRICES).filter((m) => m.startsWith('claude-')).length)
  assert.ok(pc.includes('2× and 0.05× for Claude Opus 5.6 and 5.5 and Sonnet 5.6 and 5.5, 2× and 0.025× for Claude Fable 5.2 and 5.1 and Mythos 5.2 and 5.1'))
  assert.ok(pc.includes(`${factor('claude-sonnet-5', 'cacheWrite1h')}× and ${factor('claude-sonnet-5', 'cacheRead')}× for every other Claude model`))
  for (const claim of ['every figure of that estimate carries `~`', 'estimated from the transcript', 'no factor is written into the code',
    'at a weight Anthropic does not publish', '`tokenPace.unknownModelPricing: family`', 'the status line\'s `fast_mode` is not read',
    'a closed session\'s cache cools as well', '`promptCacheTtl`', '`subagentPromptCacheTtl`', '`CLAUDE_CODE_PROMPT_CACHE_TTL`',
    '`ENABLE_PROMPT_CACHING_1H=1`', '`FORCE_PROMPT_CACHING_5M=1`', '`claude -p "hello" --output-format json`',
    'the transcript does not overrule it', 'a cooling cache is a moment, not a record', 'It is measured, never estimated.',
    'It is a minimum, not an expiry']) {
    assert.ok(pc.includes(claim), `docs/prompt-cache.md does not say: ${claim}`)
  }
  // The dashboard's quota row and the numbers table point at the page and name the estimate.
  const quotaRow = doc.dashboard.split('\n').find((l) => l.startsWith('| `quota` |')) ?? ''
  for (const claim of ['[Prompt cache](prompt-cache.md)', 'estimated from its transcript where it does not', 'carries `~` on every figure',
    'the bridge\'s words, measured', examples[0], examples[1]]) {
    assert.ok(quotaRow.includes(claim as string), `docs/dashboard.md's quota row does not say: ${claim}`)
  }
  assert.ok(doc.numbers.split('\n').some((l) => l.startsWith('| Prompt cache of a Claude Code session') && l.includes('**estimate** from the transcript')),
    'docs/numbers.md has no row for the prompt-cache estimate')
  // 1.3's promise, gone from the places it stood (spec fact 3).
  assert.equal(quotaRow.includes('never an estimate of any of it'), false, 'docs/dashboard.md still promises no estimate')
  // A doc comment read as its sentences: the leading `*` of each line taken off.
  const prose = (file: string): string => flat(readDoc(file).replace(/\n\s*\*(?!\/)\s?/g, ' '))
  const promptCacheSrc = prose('src/promptCache.ts')
  assert.equal(promptCacheSrc.includes('no view ever estimates any of it'), false, 'src/promptCache.ts still promises no estimate')
  assert.ok(promptCacheSrc.includes('1.8 reversed 1.3\'s promise that the cache is never estimated'))
  const vmSrc = prose('src/viewModel.ts')
  assert.equal(vmSrc.includes('nothing here is ever estimated from the transcripts'), false, 'QuotaCard.promptCache still promises no estimate')
  assert.equal(vmSrc.includes('like the context window, this figure has no second source'), false, 'VmInput.promptCache still promises no estimate')
})

/**
 * 1.8 P9 (§3 B2 "Docs", §7a Q19): the prompt-cache page's keep-warm section — a draft P10 grows and
 * P11 finishes — names every guard in reader words with Q19's numbers, states the constants as
 * src/keepWarm.ts has them, the line word for word, what no check can see, and nothing of the spec's
 * superseded four minutes; the privacy page points the two §0a.5 facts at it.
 */
test('the prompt-cache page\'s keep-warm section states the checks and the constants as src/keepWarm.ts has them (1.8 P9)', () => {
  const kw = require('../src/keepWarm') as typeof import('../src/keepWarm')
  const coolingMinutes = (require('../src/cacheWatch') as typeof import('../src/cacheWatch')).CACHE_COOLING_LEAD_MS / 60_000
  const flat = (text: string): string => text.replace(/\s+/g, ' ')
  const page = doc.promptCache
  const head = '\n## Keep-warm in a terminal (opt-in)\n'
  assert.ok(page.includes(head), 'docs/prompt-cache.md has no keep-warm section')
  const from = page.indexOf(head)
  const section = page.slice(from, page.indexOf('\n## ', from + head.length))
  const text = flat(section)
  const minutes = (ms: number): string => `${ms / 60_000} minutes`
  const seconds = (ms: number): string => `${ms / 1000} seconds`
  for (const [name, value] of [
    ['KEEPWARM_LEAD_MS', minutes(kw.KEEPWARM_LEAD_MS)], ['KEEPWARM_COUNTDOWN_MS', seconds(kw.KEEPWARM_COUNTDOWN_MS)],
    ['KEEPWARM_SEND_MARGIN_MS', seconds(kw.KEEPWARM_SEND_MARGIN_MS)], ['KEEPWARM_IDLE_MIN_MS', seconds(kw.KEEPWARM_IDLE_MIN_MS)],
    ['KEEPWARM_VERIFY_MS', minutes(kw.KEEPWARM_VERIFY_MS)], ['KEEPWARM_MAX_PER_IDLE', String(kw.KEEPWARM_MAX_PER_IDLE)],
    ['KEEPWARM_QUOTA_STOP_PERCENT', `${kw.KEEPWARM_QUOTA_STOP_PERCENT} %`],
  ] as const) {
    assert.ok(section.includes(`| \`${name}\` | ${value} |`), `the keep-warm section does not state ${name} = ${value}`)
  }
  // One numbered check per guard of the decision.
  const guards = new Set(Object.values(kw.KEEPWARM_GUARD_OF))
  assert.equal([...section.matchAll(/^\d+\. \*\*/gm)].length, guards.size, 'the section does not list one check per guard')
  // Q19's numbers in words, derived from the constants.
  const lead = kw.KEEPWARM_LEAD_MS / 60_000
  for (const claim of [
    `once the cache has ${lead} minutes or less of warmth left`,
    `so the line goes at about ${(kw.KEEPWARM_LEAD_MS - kw.KEEPWARM_COUNTDOWN_MS) / 60_000} minutes left`,
    'never within the last minute before the expiry', 'a window that was asleep at that moment sends nothing late',
    `The cooling warning on the card still starts at ${coolingMinutes} minutes`,
    `At most ${kw.KEEPWARM_MAX_PER_IDLE} lines in a row`, `at ${kw.KEEPWARM_QUOTA_STOP_PERCENT} % or more, or reached`,
    `within ${kw.KEEPWARM_VERIFY_MS / 60_000} minutes`, 'at least a minute old and ended its turn (`end_turn`)',
    'Claude Code writes a reply that calls a tool only once the tool has finished',
    'such a session gets the warning, never a line', 'The terminal\'s name, its output and its environment are never read.',
    'text you typed there and did not send is sent together with the line',
    'type nothing into the Claude terminal while the countdown runs', 'Without a quota reading this check does not block.',
    `\`${kw.KEEP_WARM_LINE}\``, '`tokenPace.cacheKeepWarm`', 'never in Restricted Mode',
  ]) {
    assert.ok(text.includes(claim), `the keep-warm section does not say: ${claim}`)
  }
  // The spec's older numbers are superseded by Q19.
  for (const stale of ['4 minutes', 'four minutes', '55 minutes']) assert.equal(text.includes(stale), false, `the keep-warm section still says ${stale}`)
  // The privacy page's §0a.5 facts point at the section; the estimate section links it.
  // 1.10 P4 (pinned and changed — "serve only" the keep-warm line's checks): since 1.10 the Prompts section's too (§0a.5).
  assert.ok(flat(doc.privacy).includes('Those two facts serve the checks of the opt-in [keep-warm line](prompt-cache.md#keep-warm-in-a-terminal-opt-in) (1.8), which types nothing unless that reply ended its turn (`end_turn`) and the newest message line is not the user\'s, and — since 1.10 — the dashboard\'s [Prompts](prompts.md#when-token-pace-does-not-send-or-asks-first) section'))
  assert.equal(flat(doc.privacy).includes('Those two facts serve only'), false)
  assert.ok(flat(page).includes('for the checks of the opt-in [keep-warm line](#keep-warm-in-a-terminal-opt-in)'))
})

/**
 * 1.8 P7 (§3 A5, A8): the status-bar pages, the settings page and the setting itself name the `cache`
 * entry as the status bar writes it — every text taken from `buildItems`, not written out here —, the
 * ids table has its id, and status-bar.md's tooltip paragraph no longer promises that the prompt cache
 * is never estimated (spec fact 3's last place; P6 took the other four).
 */
test('the status bar pages, the settings page and the setting name the cache entry as the status bar writes it; the tooltip paragraph no longer promises "no estimate" (1.8 P7)', () => {
  const cw = require('../src/cacheWatch') as typeof import('../src/cacheWatch')
  const NOW = Date.UTC(2026, 8, 24, 14, 47, 50)
  const entry = (left: number, source: 'bridge' | 'transcript', id = '9d0eb37a-0000'): import('../src/cacheWatch').CacheWatchEntry => ({
    sessionId: id, name: `Session Tue 14:20 · ${id.slice(0, 8)}`, source, ttl: '1h', expiresAt: NOW + left,
    phase: cw.cachePhase(NOW + left, NOW)!, recache: 152_300, model: 'claude-opus-5-5',
  })
  const item = (entries: import('../src/cacheWatch').CacheWatchEntry[]) => buildItems({
    quotas: [], agg: { sum: () => { throw new Error('unused') }, cost: () => { throw new Error('unused') } },
    cfg: sanitize({ 'tokenPace.statusBar.show': ['cache'], 'tokenPace.timezone': 'utc' }), now: NOW, forecasts: new Map(),
    role: 'single', scanning: false, consent: 'granted', cacheWatch: entries,
  })[0]
  const measured = item([entry(250_000, 'bridge')])
  const estimated = item([entry(250_000, 'transcript')])
  const seconds = item([entry(45_000, 'bridge')])
  const secondsEstimated = item([entry(45_000, 'transcript')])
  const two = item([entry(250_000, 'bridge'), entry(270_000, 'transcript', '5f1c2d3e-0000')])
  assert.deepEqual([measured.text, estimated.text, seconds.text, secondsEstimated.text, two.text],
    ['$(watch) cache 4m', '$(watch) cache ~4m', '$(watch) cache 45s', '$(watch) cache ~45s', '$(watch) cache 4m +1'])
  // Listed wherever the entries are; its texts, its id and its spoken words are the code's.
  assert.match(doc.statusBar, /`budget`, `agents`, `cache`\. The array order/)
  for (const text of [measured.text, estimated.text, seconds.text, two.text]) {
    assert.ok(doc.statusBar.includes(`\`${text}\``), `docs/status-bar.md does not quote ${text}`)
  }
  assert.ok(doc.statusBar.split('\n').some((l) => l.startsWith(`| \`${measured.text}\` / \`${estimated.text}\` |`)), 'docs/status-bar.md has no row for the entry')
  for (const row of [`| \`${measured.text}\` |`, `| \`${estimated.text}\` |`, `| \`${seconds.text}\` / \`${secondsEstimated.text}\` |`, `| \`${two.text}\` |`]) {
    assert.ok(STATES.split('\n').some((l) => l.startsWith(row)), `docs/status-bar-states.md has no row ${row}`)
  }
  assert.ok(STATES.includes(`| Prompt cache | \`${measured.id}\` |`), 'docs/status-bar-states.md does not list the id')
  const flat = (x: string): string => x.replace(/\s+/g, ' ')
  for (const [name, page] of [['docs/status-bar.md', doc.statusBar], ['docs/status-bar-states.md', STATES], ['docs/prompt-cache.md', doc.promptCache]] as const) {
    assert.ok(flat(page).includes(measured.ariaLabel as string), `${name} does not say what a screen reader hears: ${measured.ariaLabel}`)
  }
  assert.equal(measured.ariaLabel, 'Prompt cache of Session Tue 14:20 · 9d0eb37a cools in 4 m 10 s')
  assert.ok(flat(doc.statusBar).includes('`… cools in about 4 m 10 s (estimated)`') && estimated.ariaLabel?.endsWith('cools in about 4 m 10 s (estimated)'))
  assert.match(doc.settings, /`agents` shows only while a Claude Code agent runs, `cache` only in the last five minutes of a Claude Code session's one-hour \[prompt cache\]\(prompt-cache\.md\)/)
  assert.ok(flat(doc.promptCache).includes('The opt-in entry `cache` in `tokenPace.statusBar.show` (not in the default) shows only while a watched cache is cooling'))
  // Off by default, and the example in its description is the entry's own text without its icon, in both languages.
  const setting = properties['tokenPace.statusBar.show'] as { default?: string[]; items?: { enum?: string[]; enumDescriptions?: string[] } }
  assert.equal(setting.default?.includes('cache'), false)
  const at = setting.items?.enum?.indexOf('cache') ?? -1
  assert.ok(at >= 0)
  const bare = (text: string): string => text.replace('$(watch) ', '')
  assert.ok(setting.items?.enumDescriptions?.[at]?.includes(`“${bare(measured.text)}”`) && setting.items?.enumDescriptions?.[at]?.includes(`“${bare(estimated.text)}”`),
    setting.items?.enumDescriptions?.[at])
  const bundle = JSON.parse(readDoc('l10n/bundle.l10n.de.json')) as Record<string, string>
  const de = JSON.parse(readDoc('package.nls.de.json')) as Record<string, string>
  assert.ok(de['config.statusBar.show.enum.cache'].includes(`“${bundle['cache {0}'].replace('{0}', '4m')}”`), de['config.statusBar.show.enum.cache'])
  // Spec fact 3, the last of its five places: the tooltip paragraph says the estimate, not its absence.
  assert.equal(flat(doc.statusBar).includes('absent rather than estimated'), false, 'docs/status-bar.md still promises no estimate')
  assert.ok(flat(doc.statusBar).includes('estimated from the session\'s transcript, carry `~` and say *estimated from the transcript*'))
  assert.ok(flat(doc.statusBar).includes('unless its session is one of the rows above: one row per session'))
})

/**
 * 1.8 P10 (§3 B2 "Docs", §0a.6–§0a.8, §7a Q19, §7c): the keep-warm line on the pages a reader looks it up
 * on — the prompt-cache page's section grown with the countdown, the notes, the accounting, the switch
 * and the terms passage word for word with its link; the troubleshooting section naming every reason
 * a line was held back; the status-bar states and the settings and commands rows in the host's words;
 * the privacy page's readers.
 */
test('the pages describe the keep-warm line as the host builds it: the countdown, the notes, the accounting, the consent, the terms, every block (1.8 P10)', () => {
  const kw = require('../src/keepWarm') as typeof import('../src/keepWarm')
  const host = require('../src/keepWarmHost') as typeof import('../src/keepWarmHost')
  const { KEEP_WARM_TERMS_PASSAGE } = require('../src/consent') as typeof import('../src/consent')
  const flat = (text: string): string => text.replace(/\s+/g, ' ')
  const page = doc.promptCache
  const from = page.indexOf('\n## Keep-warm in a terminal (opt-in)\n')
  const section = flat(page.slice(from, page.indexOf('\n## ', from + 10)))
  const hostSrc = readDoc('src/keepWarmHost.ts')
  // The item's words, as keepWarmHost.ts writes them (its t() keys), with the page's example figures.
  assert.ok(hostSrc.includes("t('keep warm in {0} s · cancel', secs)") && hostSrc.includes("t('keep-warm line sent')"))
  const item = '`$(watch) keep warm in 42 s · cancel`'
  for (const claim of [
    item, '`$(watch) keep-warm line sent` for 10 seconds', 'whatever `tokenPace.statusBar.show` lists',
    '**A click cancels** the line and keep-warm for the rest of the session\'s idle phase', '*Token Pace: Cancel the Keep-Warm Line*',
    'At zero every check runs again', 'a window starts one only for the session its own Claude terminal began (checks 7 and 13)',
    'one whose `claude` started after the session\'s first reply never does',
    'a terminal is known by its folder, not by the session in it', 'one resumed there with `claude --resume` — never gets a line',
    'That session gets the line only while it is idle by check 13\'s measure',
    'what time cannot tell apart is a terminal whose `claude` started before the session\'s first reply',
    'Keep-warm line for this session in 42 s — cancel it in the status bar.',
    'Keep-warm cannot reach this session: it does not run in a VS Code terminal of this window.',
    'Keep-warm stopped for this session: the last line got no answer within two minutes.',
    'Keep-warm requests today: 2 · 64 tokens', '`keepwarm.json`', '31 days at most',
    'A session in the Claude Code extension\'s own panel gets the cooling warning and never a line.',
    'a half-typed draft and the line went out as one message', 'type nothing into the Claude terminal while the countdown runs',
    'a setting of the application scope', 'only *Allow keep-warm* allows it', 'the question comes again only when you switch the setting off and on',
    'Switching it off withdraws the consent', `“${KEEP_WARM_TERMS_PASSAGE}”`,
    '[Consumer Terms](https://www.anthropic.com/legal/consumer-terms)', 'This page gives no legal advice',
    '`sendText`', '`onDidStartTerminalShellExecution`', '`onDidEndTerminalShellExecution`',
  ]) assert.ok(section.includes(claim), `the keep-warm section does not say: ${claim}`)
  for (const [name, value] of [['KEEPWARM_SENT_SHOWN_MS', `${host.KEEPWARM_SENT_SHOWN_MS / 1000} seconds`],
    ['KEEPWARM_VERIFY_GRACE_MS', `${host.KEEPWARM_VERIFY_GRACE_MS / 1000} seconds`], ['KEEPWARM_DAYS_KEPT', String(host.KEEPWARM_DAYS_KEPT)]]) {
    assert.ok(section.includes(`| \`${name}\` | ${value} |`), `the keep-warm section does not state ${name} = ${value}`)
  }
  assert.equal(host.KEEPWARM_SENT_SHOWN_MS, 10_000)
  assert.equal(host.KEEPWARM_DAYS_KEPT, 31)
  assert.equal(kw.KEEPWARM_VERIFY_MS, 2 * 60_000, '"within two minutes" on the card and the pages')
  // Troubleshooting names every block the decision can give, in backticks, under its own heading.
  const trouble = doc.troubleshooting
  const at = trouble.indexOf('\n## No keep-warm line was sent\n')
  assert.ok(at >= 0, 'docs/troubleshooting.md has no keep-warm section')
  const why = trouble.slice(at, trouble.indexOf('\n## ', at + 10))
  for (const block of Object.keys(kw.KEEPWARM_GUARD_OF)) assert.ok(why.includes(`\`${block}\``), `troubleshooting.md does not explain ${block}`)
  assert.ok(flat(why).includes('`keep-warm: session 9d0eb37a not armed (typedSince)`') && flat(why).includes('`keep-warm: not sent (notIdle)`'))
  // The status-bar states and the id; the settings row; the commands row.
  for (const text of [item, '`$(watch) keep-warm line sent`', '`tokenPace.keepWarm`']) assert.ok(STATES.includes(text), `status-bar-states.md does not name ${text}`)
  // 1.10 D8 (pinned and changed): "press to cancel", and the old verb nowhere.
  assert.ok(flat(STATES).includes('Keep-warm line for Session Tue 14:20 · 9d0eb37a in 42 seconds, press to cancel'))
  assert.ok(section.includes('Keep-warm line for Session Tue 14:20 · 9d0eb37a in 42 seconds, press to cancel'))
  for (const text of [STATES, page, doc.privacy, doc.troubleshooting]) assert.equal(flat(text).includes('activate to cancel'), false)
  const row = SETTINGS.split('\n').find((l) => l.startsWith('| `cacheKeepWarm` | `false` |')) ?? ''
  for (const claim of ['three minutes or less left', 'about two minutes before the cache expires', 'withdraws it', 'Application scope',
    'text you typed but did not send is sent with it', 'not explicitly permit', 'own panel are out of reach']) {
    assert.ok(row.includes(claim), `the settings row does not say: ${claim}`)
  }
  assert.ok(doc.commands.includes('| `Token Pace: Cancel the Keep-Warm Line` | |'))
  // Q19's numbers everywhere the pages speak of the nudge; the spec's older ones nowhere.
  for (const text of [section, flat(why), row]) {
    for (const stale of ['four minutes before', '4 minutes before', 'about 55 minutes', 'quiet for 55']) assert.equal(text.includes(stale), false, stale)
  }
  // Privacy: the readers by their names, the one line typed, the file, the leak test.
  const privacy = flat(doc.privacy)
  for (const claim of ['VS Code\'s shell integration', '`sendText`', 'Nothing is ever read back from the terminal',
    'Never a terminal\'s name — Claude Code sets it to a summary of the conversation —', '`tokenPace.keepWarmConsent`',
    'never a session id, a path, a time of day, a terminal or a command line', '`claude --api-key synthetic-secret-123` in `/home/u/synthetic-project`']) {
    assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
})

/** 1.8 P11: what 1.8.0 ships where later releases may move on — pinned here, read from the code today. */
const RELEASED_1_8 = { AGENT_TABLES_REVISION: RELEASED_1_8_REVISION } as const

/**
 * 1.8 P11 (§4 P11 (5), §7c, the P11 input's claims to make and to avoid): the 1.8.0 entry is the newest,
 * in the order a store page reads, states every version as the code has it, names what was built — the
 * cooling warning, the `cache` entry, the Codex line, the keep-warm line with Q19's numbers from the
 * constants, the narrowed mirror, the bridge's copy, the Opus 5.5 row, L-4 and L-5 as fixes, L-6 as a
 * robustness change — and nothing that was struck, superseded or not measured.
 */
test('the 1.8.0 release notes: the newest entry, every section in order, the versions and numbers the code has, nothing struck or unmeasured', () => {
  const kw = require('../src/keepWarm') as typeof import('../src/keepWarm')
  const cw = require('../src/cacheWatch') as typeof import('../src/cacheWatch')
  const { KEEP_WARM_TERMS_PASSAGE } = require('../src/consent') as typeof import('../src/consent')
  const log = readDoc('CHANGELOG.md')
  // 1.9 P20 (pinned and changed: "the newest CHANGELOG entry is 1.8.0"): 1.9.0 stands above it now, so the
  // 1.8.0 entry is found by its heading; the 1.9.0 entry has a test of its own (1.9 P20, below).
  const first = log.indexOf('\n## 1.8.0 ')
  assert.ok(first >= 0, 'the CHANGELOG has no 1.8.0 entry')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  assert.match(entry, /^\n## 1\.8\.0 — 2026-09-25\n\n\*\*/, 'the 1.8.0 entry is not of 2026-09-25, or does not open with its summary')
  const flat = flatText(entry)
  const order = ['### Added', '### Changed', '### Fixed', '### Privacy', '### Internal'].map((h) => flat.indexOf(h))
  assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'the 1.8.0 entry\'s sections are missing or out of order')
  const cooling = cw.CACHE_COOLING_LEAD_MS / 60_000
  assert.equal(cooling, 5)
  for (const claim of [
    // Added: the cooling warning, the entry, the Codex line, the keep-warm line.
    '**The cooling warning on the Claude card.**', 'Only a one-hour prompt cache is watched',
    '`Session Tue 14:20 · 9d0eb37a · prompt cache cools in 4 m 10 s (1 h TTL)`',
    'A cold start after 14:52 re-writes 152.3K tokens at the 1 h write rate (2× input, ~$1.22) instead of reading them from the cache (0.05× input, ~$0.03).',
    'At most three sessions, the most urgent first', '2× and 0.05× for Claude Opus 5.5', 'a cooling cache is a moment, not a record',
    '**The `cache` status-bar entry**', '`$(watch) cache 4m`', '`$(watch) cache ~4m`', 'Hidden while none is cooling, a cold cache included; no colour and no alarm',
    '**The Codex line.**', 'no countdown, no cooling, no cost, no status-bar entry',
    '**The keep-warm line — opt-in, off by default.**', '`tokenPace.cacheKeepWarm`', `\`${kw.KEEP_WARM_LINE}\``,
    'three minutes or less left', 'counts down 60 seconds', 'at about two minutes left', 'at most three lines per idle phase',
    `no Claude quota window at ${kw.KEEPWARM_QUOTA_STOP_PERCENT} % or more, or reached`, 'never the transcript\'s estimate', 'the workspace trusted',
    'so the line goes only when you left the Claude terminal before its newest reply ended',
    'cancels the line and keep-warm for the rest of that session\'s idle phase; the setting stays as it is',
    'whether the cache entry then lives on is Anthropic\'s rule, which Token Pace does not measure',
    'a draft left in Claude Code\'s input line is sent with the line', 'the Claude Code extension\'s own panel is out of reach',
    'section 3 of Anthropic\'s Consumer Terms', 'is out of reach until it is started again', '`keepwarm.json`', 'application scope',
    // Changed: 1.3.0's promise, one line per session, Opus 5.5, the dialog.
    '1.3.0 said: "Without the bridge there is no line — nothing is estimated."', '*estimated from the transcript* in words',
    '**One line per session.**', '**Claude Opus 5.5 is priced.**', 'marked `approximate`',
    '`Prices as of 2026-09-06; checked later: claude-opus-5-5 (2026-09-24).`', 'at Opus 5.5\'s rates, the newest priced Opus',
    '**The status-line bridge\'s consent dialog**',
    // Fixed: the bridge's copy, L-4, L-5.
    '**The status-line bridge after an update.**', '`statusline-bridge.js`', 'a backup of the original `settings.json` first',
    'the guide lines stop a pixel above it and go on a pixel below it', '**Thin subagents\' bands in a forced-colours theme**',
    // Privacy: the narrowed mirror, the two fields, nothing new from a transcript, the terminals, three opt-ins.
    '1.3 to 1.7 stored it so in `statusline-mirror.json`', '`session_id`', '`prompt_cache.recache_tokens_if_cold`',
    '**Nothing new is read from a transcript.**', 'never a terminal\'s name, its output or its environment', '**Three opt-ins now**',
    // Internal: the versions, the pushes, the measured build, L-6, the read contract.
    // 1.11 P5 (pinned and changed, §3 C4 rule 4): the schema version 1.8.0 shipped, 3 — the code's is 4 since.
    `\`STATE_VERSION\` ${RELEASED_1_13.STATE_VERSION} and the export's \`schema_version\` ${RELEASED_1_10.EXPORT_SCHEMA_VERSION} (\`EXPORT_SCHEMA_VERSION\` ${RELEASED_1_10.EXPORT_SCHEMA_VERSION}) are unchanged`,
    `\`AGENT_TABLES_REVISION\` 8 → ${RELEASED_1_8.AGENT_TABLES_REVISION}`, 'rebuilds the agent tables once',
    'a median 36 ms instead of 53 in UTC and 55 instead of 73 in Europe/Berlin — a measurement, not a promise',
    'Opening a folded section of the dashboard runs every fit again', '(13 rows, the narrowing at activation among them)',
  ]) assert.ok(flat.includes(claim), `the 1.8.0 entry does not say: ${claim}`)
  // 1.9 P17 (pinned and changed): the code's revision is 10 since (§0a.1, one replay after the update), so
  // the entry is held to 1.8.0's value and the code to the one after it.
  assert.equal(AGENT_TABLES_REVISION, RELEASED_1_8.AGENT_TABLES_REVISION + 1, 'the code\'s revision is not the one after 1.8.0\'s')
  assert.equal(kw.KEEPWARM_LEAD_MS, 3 * 60_000, '"three minutes or less"')
  assert.equal(kw.KEEPWARM_COUNTDOWN_MS, 60_000, '"counts down 60 seconds"')
  assert.equal(kw.KEEPWARM_MAX_PER_IDLE, 3, '"at most three lines"')
  assert.equal(cw.CACHE_WATCH_MAX, 3, '"At most three sessions"')
  // The build figures are development.md's, measured there.
  assert.ok(flatText(doc.development).includes('a build took a median 36 ms instead of 53 in UTC (55 instead of 73 in Europe/Berlin)'))
  // The Consumer Terms' passage is the dialog's; the entry names it and does not re-word it.
  assert.equal(flat.includes(KEEP_WARM_TERMS_PASSAGE), false, 'the entry quotes the terms passage — the page and the dialog do')
  // Every version the entry names is the one 1.8.0 ships (1.11 P5, pinned and changed: the export's as released).
  for (const m of flat.matchAll(/`(STATE_VERSION|EXPORT_SCHEMA_VERSION)` (\d+)/g)) {
    assert.equal(Number(m[2]), m[1] === 'STATE_VERSION' ? RELEASED_1_13.STATE_VERSION : RELEASED_1_10.EXPORT_SCHEMA_VERSION, `the 1.8.0 entry says ${m[1]} ${m[2]}`)
  }
  // Claims to avoid (the P11 input): B1 was struck; L-6 is no visible fix; no cooling, countdown or cost
  // for Codex; no "safe"; nothing it cannot see is claimed seen; Q19 superseded the spec's four and 55 minutes.
  for (const never of [/\/loop/, /copyKeepWarm/i, /keep-warm prompt/i, /Copy keep-warm/i, /\bsafe(ly)?\b/i, /detects? (a )?draft/i,
    /four minutes|4 minutes|55 minutes/, /never an estimate/i, /chart labels?/i, /keeps? (the )?focus/i, /unanswered lines? (are|is) counted/i]) {
    assert.equal(never.test(entry), false, `the 1.8.0 entry says ${never}`)
  }
  // A store page: no path of the machine it was built on, no internal file, no secret, no package version talk.
  for (const never of [/\/home\//, /plan-1\.\d/, /p11-input/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//, /[A-Za-z]:\\/, /\/tmp\//, /package\.json/]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 1.8.0 entry mentions ${never}`)
  }
})

/**
 * 1.8 P11 (§4 P11 (1), (4), (6); §7c wave 3 decisions; the P11 input's wave 3 list): the sentences the
 * package added where a reader would look — the G8 sentence and the slash-command rule of the keep-warm
 * checks, the three opt-ins wherever Restricted Mode is named, the countdown item on the status-bar
 * page, the keep-warm notes in the dashboard's quota row, the bridge's copy beside the hook's in the
 * stored-data list and on uninstall, the Opus 5.5 check day in the numbers table, the README's features
 * and its fourth picture, and the walkthrough's `cache` entry.
 */
test('the pages say what 1.8 P11 checked against the code: the keep-warm focus rule, three opt-ins, the bridge\'s copy, the price check day, the README features (1.8 P11)', () => {
  const pc = flatText(doc.promptCache)
  for (const claim of [
    'So the line goes only when you left the Claude terminal — another terminal active, or the window unfocused — before its newest reply ended',
    'A local command such as `/usage` or `/cost` leaves a line of yours newest as well, so after one no line goes until the session\'s next real reply.',
    'and it costs that session one request', '[prompt caching](https://code.claude.com/docs/en/prompt-caching)',
    'In Restricted Mode no terminal is listened to and no line goes', 'a record of the day, so also after the setting was switched off',
  ]) assert.ok(pc.includes(claim), `docs/prompt-cache.md does not say: ${claim}`)
  assert.equal(doc.promptCache.includes('<!-- 1.8 P9') || doc.promptCache.includes('P11 reviews the section'), false, 'a build note is left in the page')
  // Three opt-ins wherever Restricted Mode is named for them.
  assert.ok(flatText(doc.windows).includes('In Restricted Mode the three opt-ins that act outside the extension\'s storage are disabled'))
  assert.equal(flatText(doc.windows).includes('the two opt-in writes are disabled'), false)
  assert.ok(flatText(README).includes('three opt-ins, each behind its own consent dialog, all three off by default and off in Restricted Mode'))
  assert.equal(flatText(README).includes('except the two opt-ins, each behind'), false)
  // 1.10 P3 (§3 A6, pinned and changed): the manifest's statement names the two things Token Pace types —
  // the keep-warm line and a prompt you send (Review 2 F4: by a double-click, its send button or Ctrl+Enter) —
  // and that Restricted Mode disables all of them.
  assert.ok(nlsEn['capabilities.untrustedWorkspaces'].includes('It types into a terminal in two cases only: the opt-in keep-warm line into Claude Code\'s terminal, and a prompt of the dashboard\'s Prompts section when you send it yourself — a double-click, its send button or Ctrl+Enter. All of these are disabled in Restricted Mode.'))
  assert.ok(nlsDe['capabilities.untrustedWorkspaces'].includes('In ein Terminal tippt es nur in zwei Fällen: die optionale Warmhalte-Zeile in das Terminal von Claude Code und einen Prompt aus dem Abschnitt Prompts des Dashboards, wenn Sie ihn selbst senden — per Doppelklick, mit seiner Sende-Schaltfläche oder mit Strg+Eingabe. All das ist im eingeschränkten Modus abgeschaltet.'))
  assert.equal(nlsEn['capabilities.untrustedWorkspaces'].includes('the one thing it ever types'), false)
  assert.equal(nlsDe['capabilities.untrustedWorkspaces'].includes('das Einzige, was es je tippt'), false)
  assert.ok(flatText(doc.privacy).includes('Those are the three opt-ins, each behind a consent dialog of its own.'))
  assert.ok(flatText(doc.quotaSources).includes('and so is the third opt-in, the [keep-warm line](prompt-cache.md#keep-warm-in-a-terminal-opt-in)'))
  // The countdown item on the status-bar page, the notes in the dashboard's quota row.
  assert.ok(flatText(doc.statusBar).includes('its own item `tokenPace.keepWarm` stands before every other Token Pace item (priority 1001)'))
  const { KEEPWARM_ITEM_PRIORITY, KEEPWARM_ITEM_ID } = require('../src/keepWarmHost') as typeof import('../src/keepWarmHost')
  assert.equal(KEEPWARM_ITEM_PRIORITY, 1001)
  assert.equal(KEEPWARM_ITEM_ID, 'tokenPace.keepWarm')
  const quotaRow = doc.dashboard.split('\n').find((l) => l.startsWith('| `quota` |')) ?? ''
  for (const claim of ['`Keep-warm line for this session in 42 s — cancel it in the status bar.`',
    '`Keep-warm cannot reach this session: it does not run in a VS Code terminal of this window.`',
    '`Keep-warm stopped for this session: the last line got no answer within two minutes.`', '`Keep-warm requests today: 2 · 64 tokens`']) {
    assert.ok(quotaRow.includes(claim), `docs/dashboard.md's quota row does not say: ${claim}`)
  }
  // The bridge's copy stays beside the hook's in the stored-data list, and goes on uninstall.
  assert.ok(flatText(doc.export).includes('The status-line bridge\'s script, `statusline-bridge.js` — the copy Claude Code\'s `statusLine.command` runs since 1.8 — is not in the list either'))
  assert.ok(flatText(doc.export).includes('run *Token Pace: Disconnect Claude Status Line* first'))
  assert.ok(doc.commands.includes('and so does the status-line bridge\'s script `statusline-bridge.js` while the status line is connected'))
  assert.ok(flatText(doc.quotaSources).includes('What 1.8 does not move is a Token Pace command it has no record of'))
  // The Opus 5.5 row's own check day, where the numbers table dates the price table.
  // 1.11 P9 (pinned and changed — P5's spec error 1: the row carried both ISO days, so a re-check of the table touched
  // this page too): the row names no day and points to cost.md, where the days are held to the constants (C5 rule 3).
  const costRow = doc.numbers.split('\n').find((l) => l.startsWith('| API cost |')) ?? ''
  assert.ok(costRow.includes('[The “API cost” column](cost.md)') && costRow.includes('`Prices as of <day>; checked later: <model> (<day>).`'), costRow)
  assert.equal(/\d{4}-\d{2}-\d{2}/.test(costRow), false, 'docs/numbers.md\'s API-cost row carries a date')
  // The README: the features 1.8 added, the index row, the fourth picture; the walkthrough's entry.
  const readme = flatText(README)
  for (const claim of ['**A prompt cache that says when it cools.**', '**Keep-warm, opt-in and off by default.**', '`$(watch) cache 4m`',
    '`~until 14:52, perhaps longer`', 'A draft left in Claude Code\'s input line is sent along', '(docs/prompt-cache.md#keep-warm-in-a-terminal-opt-in)',
    'the opt-in keep-warm line with every check it makes and what it cannot see']) {
    assert.ok(readme.includes(claim), `the README does not say: ${claim}`)
  }
  assert.match(README, /!\[The Claude quota card with its prompt-cache block[^\]]*\]\(media\/screenshot-prompt-cache\.png\)/)
  assert.ok(existsSync(join(ROOT, 'media/screenshot-prompt-cache.png')), 'the README embeds a picture that is not there')
  const bar = flatText(readDoc('media/walkthrough/status-bar.md'))
  assert.ok(bar.includes('`cache` — off by default as well — adds `$(watch) cache 4m`') && bar.includes('`$(watch) keep warm in 42 s · cancel`'))
  assert.ok(flatText(readDoc('media/walkthrough/quota.md')).includes('which keeps only the fields Token Pace reads'))
})

// ---------------------------------------------------------------------------
// 1.9 P3 (§3 A7, B4): docs/languages.md and the Translating section of docs/development.md
// ---------------------------------------------------------------------------

/** The country each flag of the registry is — the table's fourth column names it beside the flag's id. */
const FLAG_COUNTRY: Record<string, string> = {
  us: 'United States', de: 'Germany', fr: 'France', es: 'Spain', br: 'Brazil', it: 'Italy', jp: 'Japan', kr: 'South Korea',
  cn: 'China', tw: 'Taiwan', ru: 'Russia', tr: 'Türkiye', pl: 'Poland', cz: 'Czechia',
  // 1.11 P9 (Review 1 F1): the twelve of tier 2.
  nl: 'Netherlands', ua: 'Ukraine', se: 'Sweden', no: 'Norway', dk: 'Denmark', fi: 'Finland', in: 'India', id: 'Indonesia',
  vn: 'Vietnam', gr: 'Greece', hu: 'Hungary', ro: 'Romania',
  // 1.13 P2 (§7a Q13): the three of 1.13 — the rows are P8's to write.
  eg: 'Egypt', il: 'Israel', ir: 'Iran',
}

/**
 * 1.13 P2: the registry as 1.12 shipped it — English, German and the twenty-four, up to Română. The pins of the 1.11 and
 * 1.12 release notes and documentation packages read it; Arabic, Hebrew and Persian are in the registry before a file of
 * theirs exists (group N writes each whole), and the pages name them once P8 writes their sentences.
 */
const LANGUAGES_1_12 = LANGUAGES.slice(0, 26)

/**
 * 1.13 P2: whether a language ships in this build — English always, every other one by its bundle (languageLoad.ts
 * `availableLanguages`, the picker's rule): a page names only a language the picker offers.
 */
function ships(id: string): boolean {
  return id === 'en' || existsSync(join(ROOT, 'l10n', `bundle.l10n.${id}.json`))
}

/**
 * 1.13 P2: how many languages of the registry, from its start, a page's list names — the largest count, at least the
 * twenty-six of 1.12, whose rendering `render` finds in the text; each of them one the build ships. A page lists the
 * registry from its start (P8 adds the three of 1.13 once they ship); a language package cannot touch the pages.
 * 1.13 P8 (pinned and changed: "at least the twenty-six of 1.12"): every language of the registry ships since the join,
 * and a page's list names all twenty-nine, strictly.
 */
function listedFromStart(text: string, render: (ids: readonly string[]) => string): number {
  let n = 0
  for (let k = LANGUAGES_1_12.length; k <= LANGUAGES.length; k++) if (text.includes(render(LANGUAGE_IDS.slice(0, k)))) n = k
  assert.ok(n >= LANGUAGES_1_12.length, `the list does not name the twenty-six of 1.12 from the registry's start: ${render(LANGUAGE_IDS.slice(0, LANGUAGES_1_12.length))}`)
  assert.equal(n, LANGUAGES.length, `the list does not name every language of the registry: ${render(LANGUAGE_IDS)}`)
  const unshipped = LANGUAGE_IDS.slice(0, n).filter((id) => !ships(id))
  assert.deepEqual(unshipped, [], `the list names a language the picker does not offer: ${unshipped.join(', ')}`)
  return n
}

/** The seam is module state: a test that installs a locale or a bundle puts it back. */
function underLocale<T>(tag: string | undefined, run: () => T): T {
  try {
    setBundle(undefined)
    setLocale(tag)
    return run()
  } finally {
    setBundle(undefined)
    setLocale(undefined)
  }
}

test('docs/languages.md: one row per registry entry — its id, its native name, its name in English, its flag — in the registry\'s order (1.9 A7)', () => {
  const rows = doc.languages.split('\n').filter((l) => /^\| `[a-z-]+` \|/.test(l))
  // 1.11 P9 (pinned and changed — Review 1 F1: the test tolerated 14–26 rows with every bundle present): the table lists
  // the whole registry, one row per entry, strictly, and a fifth column says since when — English from the first release,
  // German since 1.3.0 (every text; the settings since 1.2.0), the twelve of 1.9 and, marked as new, the twelve of 1.11
  // (§3 A6). Every language listed ships its bundle: the picker offers no other.
  // 1.13 P2 (pinned and changed: the whole registry): the registry from its start — the twenty-six of 1.12 at least, one
  // row per entry, strictly, and only languages that ship; the three of 1.13 are in the registry before their files, and
  // their rows (marked as new in 1.13.0) are P8's.
  const since = (i: number): string => (i === 0 ? '1.0.0' : i === 1 ? '1.3.0' : i < 14 ? '1.9.0' : i < 26 ? '**new in 1.11.0**' : '**new in 1.13.0**')
  const want = underLocale(undefined, () => LANGUAGES.map((e, i) => `| \`${e.id}\` | ${e.native} | ${languageName(e.id)} | ${FLAG_COUNTRY[e.flag]} (\`${e.flag}\`) | ${since(i)} |`))
  assert.ok(rows.length >= LANGUAGES_1_12.length && rows.length <= LANGUAGES.length, `${rows.length} rows for ${LANGUAGES.length} languages`)
  // 1.13 P8 (pinned and changed: "the twenty-six of 1.12 at least"): every language ships since the join — one row per
  // entry of the registry, twenty-nine, the three of 1.13 marked as new.
  assert.equal(rows.length, LANGUAGES.length)
  assert.equal(LANGUAGES.length, 29)
  assert.equal(rows.filter((r) => r.endsWith('| **new in 1.13.0** |')).length, 3)
  assert.deepEqual(rows, want.slice(0, rows.length))
  assert.deepEqual(LANGUAGES.slice(0, rows.length).filter((e) => !ships(e.id)).map((e) => e.id), [], 'the table names a language the picker does not offer')
  assert.equal(rows.filter((r) => r.endsWith('| **new in 1.11.0** |')).length, 12)
  assert.ok(doc.languages.includes('| Id | Language | In English | Flag | Since |'))
  // The flags the page explains are the registry's.
  const flag = (id: string): string => LANGUAGES.find((e) => e.id === id)?.flag ?? '?'
  assert.deepEqual(['en', 'es', 'pt-br', 'zh-cn', 'zh-tw'].map(flag), ['us', 'es', 'br', 'cn', 'tw'])
  const page = flatText(doc.languages)
  for (const claim of ['**A flag is not a language.**', 'English carries the US flag because the author chose it',
    'so the list calls it *English*, not *English (US)*', 'Spanish carries Spain\'s, Brazilian Portuguese Brazil\'s, and the two Chinese entries carry China\'s and Taiwan\'s',
    'Windows\' emoji font draws no flags', 'in a High Contrast theme they keep their colours and get an outline',
    'The picker offers the languages whose translation file the installed build carries.']) {
    assert.ok(page.includes(claim), `docs/languages.md does not say: ${claim}`)
  }
})

test('docs/languages.md: the picker, the setting and `auto` as the code has them — the rule stated by its own examples (1.9 A1–A3)', () => {
  const page = flatText(doc.languages)
  for (const claim of [
    'at its end, a button with the flag of the language the texts are in now: the US flag for English',
    '*Automatic* first, then every language this build ships a translation for, in the order of the table below',
    'where the two differ — its name in the language you read now (*Deutsch* · German)',
    '*Automatic — as VS Code (English)*', '*Automatic — VS Code\'s language (bg) has no translation here, so English*',
    'In the list ↓ and ↑ move (from the last line to the first and back), Home and End go to the first and the last, Enter or Space chooses, Escape closes it and puts the focus back on the flag, Tab closes it without a choice. Nothing is chosen by moving.',
    'a menu button named "Language: English (automatic)" — "Language: English" once you chose English —',
    'A choice writes `tokenPace.language` into your user settings', 'the setting has application scope',
    '*Automatic* removes the key again; the line that is already chosen writes nothing',
    'any other value (another case, a path) counts as `auto`, and the log says so',
    '`de-ch` becomes `de`', '`pt-pt` therefore gets English: Token Pace has Brazilian Portuguese, `pt-br`, but no `pt`',
    // 1.9 P20 (pinned and changed: "a Swiss German window keeps Swiss number formats …"): VS Code 1.138 hands a
    // regional display language over as its pack's language (§7a probe: --locale=de-ch → env.language de), so no
    // Swiss German window reaches the formatters as de-ch; the page says what VS Code reports instead.
    'Under `auto` the numbers and dates follow the tag VS Code reports, as they did before 1.9: a display language Token Pace has no translation for keeps its own number and date formats, with English words.',
  ]) assert.ok(page.includes(claim), `docs/languages.md does not say: ${claim}`)
  // The examples are the rule's own answers. 1.11 lead fix after P2 (pinned and changed: the `hu` example): Hungarian is
  // a language of the registry since 1.11, so the page's example of a display language without a translation is `bg`
  // (Bulgarian — a VS Code language pack Token Pace has no translation for and does not plan one).
  assert.equal(autoLanguage('de-ch', LANGUAGE_IDS), 'de')
  assert.equal(autoLanguage('pt-pt', LANGUAGE_IDS), 'en')
  const bg = resolveLanguage('auto', 'bg', LANGUAGE_IDS)
  assert.deepEqual([bg.id, bg.intl, bg.auto?.shipped], ['en', 'bg', false])
  assert.equal(resolveLanguage('auto', 'de-ch', LANGUAGE_IDS).intl, 'de-ch')
  // The words the page quotes are the view model's keys.
  const vm = readDoc('src/viewModel.ts')
  for (const key of ["'Automatic — as VS Code ({0})'", "\"Automatic — VS Code's language ({0}) has no translation here, so English\"",
    "'Language: {0} (automatic)'", "'Language: {0}'"]) {
    assert.ok(vm.includes(`t(${key}`), `src/viewModel.ts no longer writes ${key}`)
  }
  // The setting the page names, as the manifest declares it.
  assert.equal(properties['tokenPace.language'].default, 'auto')
  assert.deepEqual(properties['tokenPace.language'].enum, ['auto', ...LANGUAGE_IDS])
})

test('docs/languages.md: what switches at once and what cannot — the manifest sentence, what is open, the failed attempt\'s words, what stays English (1.9 A2 rule 5, A4, §3.0 d–f)', () => {
  const page = flatText(doc.languages)
  for (const claim of [
    '**At once, without a reload**: the dashboard — every section, the provider switch, the picker, the page\'s own words, its numbers and dates — keeping its scroll position',
    'the status bar\'s texts, tooltips and accessible names, the keep-warm countdown among them',
    'the markdown document and the agent hook\'s setup document while they are open',
    // 1.12 P11 (pinned and changed — R2-D1): VS Code's own popups are alerts and messages since 1.12 (C0), and the
    // notifications Token Pace sends follow the language too.
    'and from then on every Quick Pick, alert, message, dialog and consent text, and every notification Token Pace sends to a channel',
    'The settings UI, the command titles in the Command Palette, the view\'s and its container\'s names, the walkthrough\'s titles and the Extensions view\'s name and description follow VS Code\'s display language',
    'VS Code reads them from `package.nls.<language>.json` when it starts and offers an extension no way to have them read again',
    'So with VS Code in German and the picker on Français, the settings are German and everything Token Pace draws is French.',
    '*Configure Display Language* — which restarts VS Code — changes them',
    'The walkthrough\'s three step pages are English in every language.',
    // 1.12 P11 (pinned and changed — R2-D1): an open popup is an alert or another message, not a notification.
    'A Quick Pick, a modal dialog, an alert or another message keeps the language it was opened in until it closes',
    'it stays in that language until the next attempt', 'Every reading that can be made again is made again at the switch.',
    'the debug log, the diagnostics report and the CSV and JSON exports',
    'the keep-warm line and the terms passage the keep-warm consent quotes',
  ]) assert.ok(page.includes(claim), `docs/languages.md does not say: ${claim}`)
  // Three step pages, and no translated copy of one.
  const steps = readdirSync(join(ROOT, 'media/walkthrough')).filter((f) => f.endsWith('.md'))
  assert.equal(steps.length, 3)
  assert.equal(steps.some((f) => /\.[a-z]{2}(-[a-z]+)?\.md$/.test(f)), false)
})

test('docs/languages.md: the notation that stays the same in every language is what the functions print, and German, Japanese and French format as the page says (1.9 A5)', () => {
  const T0 = Date.UTC(2026, 8, 1, 12, 0, 0)
  const MIN = 60_000
  const page = flatText(doc.languages)
  const forms = underLocale(undefined, () => ({
    m45: relativeShort(T0 + 45 * MIN, T0), h2m14: relativeShort(T0 + 134 * MIN, T0), d3h5: relativeShort(T0 + 77 * 60 * MIN, T0),
    lt1: relativeShort(T0 + 30_000, T0), cd: countdownText(250_000),
    in214: relativeTime(T0 + 134 * MIN, T0), in3d5h: relativeTime(T0 + 77 * 60 * MIN, T0), ago3: relativeTime(T0 - 3 * MIN, T0), in12: relativeTime(T0 + 12 * MIN, T0),
    cent: usd(0.004), dollars: usd(12.5), k: compact(12_500), m: compact(2_800_000), g: compact(3_200_000_000),
    day: dayOf(T0, { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }),
  }))
  assert.deepEqual([forms.m45, forms.h2m14, forms.d3h5, forms.lt1, forms.cd], ['45m', '2h14m', '3d 5h', '<1m', '4 m 10 s'])
  assert.deepEqual([forms.in214, forms.in3d5h, forms.ago3, forms.in12], ['in 2 h 14 min', 'in 3 d 5 h', '3 min ago', 'in 12 min'])
  assert.deepEqual([forms.cent, forms.dollars.startsWith('$'), forms.k, forms.m, forms.g], ['<$0.01', true, '12.5K', '2.8M', '3.2G'])
  assert.equal(forms.day, '2026-09-01')
  assert.ok(page.includes('the countdowns `45m`, `2h14m`, `3d 5h`, `<1m` and `4 m 10 s`; the units inside `2 h 14 min`, `3 d 5 h` and `12 min` (the words around them are translated: *3 min ago*, *in 2 h 14 min*); the suffixes `K`, `M` and `G`; the `$` in front of an amount and `<$0.01`; the `%` in the bar; the bar\'s glyphs (`█┃▁`, `▲`, `Σ`) and the codicons; the ISO day `2026-09-01`; `1 h TTL`; and the marks `~` (an estimate), `⚠` and `≈` (a lower bound) and `–` (nothing known)'),
    'docs/languages.md does not list the fixed notation as the code has it')
  // `1 h TTL` is kept by the German too, where the watch writes it.
  assert.ok(GERMAN['{0} · prompt cache cools in {1} (1 h TTL)'].includes('1 h TTL'))
  // The formats the page names.
  assert.deepEqual(underLocale('de', () => [compact(2_800_000), full(1_234_567)]), ['2,8M', '1.234.567'])
  for (const tag of ['ja', 'zh-CN', 'zh-TW']) assert.deepEqual(underLocale(tag, () => [compact(2_800_000), full(1_234_567)]), ['2.8M', '1,234,567'], tag)
  const fr = underLocale('fr', () => [compact(2_800_000), full(1_234_567)])
  assert.equal(fr[0], '2,8M')
  assert.match(fr[1], /^1[   ]234[   ]567$/, 'French groups thousands with a space')
  assert.ok(page.includes('German writes `2,8M` and `1.234.567`, French groups thousands with a narrow space and writes a decimal comma, Japanese and Chinese write `2.8M` and `1,234,567` as English does'))
})

test('docs/languages.md: the translation statement says who translated, from what, what was checked and that no native speaker reviewed it — and claims nothing more (1.9 B4)', () => {
  const page = flatText(doc.languages)
  for (const claim of [
    // 1.11 P9 (pinned and changed: "The twelve languages beyond English and German"): the twelve of 1.9, named.
    'The twelve languages of 1.9.0 — Français, Español, Português (Brasil), Italiano, 日本語, 한국어, 简体中文, 繁體中文, Русский, Türkçe, Polski and Čeština — were translated by AI agents (Claude Opus 5.5) from the English text, with the German as a second reference',
    'checked by tests for completeness, placeholders and the marks `~`, `⚠`, `≈` and `–` — they were **not reviewed by native speakers**',
    'they cannot tell a good word from a clumsy one',
    'A wrong or clumsy word is a bug — please report it on the [issue tracker](https://github.com/mfvdp/VS-Code_Token-Usage/issues), with the language, the text you saw and where you saw it',
  ]) assert.ok(page.includes(claim), `docs/languages.md does not say: ${claim}`)
  // The address is the manifest's own.
  assert.equal((JSON.parse(readDoc('package.json')) as { bugs: { url: string } }).bugs.url, 'https://github.com/mfvdp/VS-Code_Token-Usage/issues')
  // No claim beyond the tests: not professional, not reviewed, not native, and nothing new about German.
  const rest = page.replace(/not reviewed by native speakers/g, '')
  for (const never of [/review/i, /professional/i, /native[- ]quality/i, /proofread/i, /certified/i, /fluent/i, /lektor/i]) {
    assert.equal(never.test(rest), false, `docs/languages.md says ${never}`)
  }
  // The setting's description says the same, in both languages (P1's words).
  assert.ok(nlsEn['config.language.description'].includes('not by native speakers'))
  assert.ok(nlsDe['config.language.description'].includes('Muttersprachler haben sie nicht geprüft'))
})

test('docs/development.md says how a language is made and checked: the registry, the parts, the two scripts, the record, the seventeen rules, the freeze (1.9 P3; 1.10 P21: fifteen; 1.13 P1: sixteen; 1.14 P1: seventeen)', () => {
  const dev = flatText(doc.development)
  for (const claim of [
    '## Translating', '`src/languages.ts` (`LANGUAGES`: the id, the `Intl` locale, the native name and the flag, in the picker\'s order)',
    '`l10n/parts/<part>.<id>.json` — the runtime translations in four parts, `dashboard`, `host`, `model` and `text`, each with exactly the keys of the German part of the same name',
    '`l10n/bundle.l10n.<id>.json` — what the extension reads, generated from the parts by `node scripts/merge-l10n.mjs`',
    '`package.nls.<id>.json` — the manifest\'s words: every key of `package.nls.json`, in its order',
    '`l10n/nls-sources/<id>.json` — the freshness record: for every manifest key, the first 16 hex digits of the SHA-256 of the English it was translated from, written by `node scripts/nls-sources.mjs <id>`',
    '`node scripts/nls-sources.mjs --check` names every language and key whose English changed since',
    // 1.10 P21 (pinned and changed: "thirteen rules, T1–T13"): T14 (the pending lists) and T15 (the bar's examples) joined in 1.10.
    // 1.13 P1 (pinned and changed: "fifteen rules, T1–T15"): T16 (the direction) joined in 1.13.
    // 1.14 P1 (pinned and changed: "sixteen rules, T1–T16"): T17 (the wraps) joined in 1.14.
    '`test/l10n.languages.test.ts` holds every language on disk to the same seventeen rules, T1–T17',
    'the list `SAME_IN_EVERY_LANGUAGE` in the test, each word with its reason',
    'the German under another id, and the English with every word turned into 語',
    'The brief a translation works from is `l10n/TRANSLATING.md`',
    '`.vscodeignore` keeps `l10n/parts/`, `l10n/nls-sources/` and the brief out of the package',
    'While translations are being made, the English is frozen',
    'the dashboard harness (a `main-<id>` page in both themes at 260 and 420 px)',
  ]) assert.ok(dev.includes(claim), `docs/development.md does not say: ${claim}`)
  // The record is what the page says it is: the first 16 hex digits of the English's SHA-256.
  const record = JSON.parse(readDoc('l10n/nls-sources/de.json')) as Record<string, string>
  assert.equal(record.displayName, createHash('sha256').update(nlsEn.displayName, 'utf8').digest('hex').slice(0, 16))
  // What ships and what does not.
  for (const path of ['l10n/TRANSLATING.md', 'l10n/nls-sources/de.json', 'l10n/parts/host.de.json']) assert.equal(shipped(path), false, `${path} would be packaged`)
  for (const path of ['l10n/bundle.l10n.de.json', 'package.nls.de.json', 'docs/languages.md']) assert.equal(shipped(path), true, `${path} would not be packaged`)
  // The README's index row, in the order the pages are read.
  // 1.11 P9 (pinned and changed: "the fourteen languages"): twenty-six.
  // 1.13 P8 (pinned and changed: "the twenty-six languages and their flags,"): twenty-nine, and right to left.
  assert.ok(README.includes('| [Languages](docs/languages.md) | The language picker and `tokenPace.language`, what switches at once and what follows VS Code, the twenty-nine languages and their flags, right to left, the notation that stays the same, and how the translations were made |'))
  assert.ok(doc.languages.includes('see [Building and testing](development.md#translating)'))
})

// ---------------------------------------------------------------------------
// 1.9 P16 (§3 C1, C2): the Performance bullet of the day memo and of the one empty options object
// ---------------------------------------------------------------------------

test('docs/development.md says how the day of an hour bucket is kept since 1.9, with the measured figures, and names what the code has (1.9 P16)', () => {
  const dev = flatText(doc.development)
  const perf = dev.slice(dev.indexOf('## Performance'))
  for (const claim of [
    '**The day an hour bucket falls on** per time zone and day boundary (`dayOfHourMemo` in `src/agg.ts`, `dayOfBucket` in `src/stats.ts`)',
    'Since 1.9 each memo keeps the zone and the boundary hour as two fields and compares them',
    '44 % of a build\'s CPU time in Europe/Berlin, 8 % in UTC; now 6 % in either',
    'over 5000 hours in ten zones at the boundary hours 0, 4 and 23',
    'a build now takes a median 26 ms instead of 49 in Europe/Berlin and 26 instead of 31 in UTC',
    'priced through one frozen empty options object (`NO_PRICING`), not a new one per bucket',
  ]) assert.ok(perf.includes(claim), `docs/development.md's Performance section does not say: ${claim}`)
  // What the bullet names is in the code, and the key string it says is gone is gone from both memos.
  const agg = readDoc('src/agg.ts')
  const stats = readDoc('src/stats.ts')
  assert.ok(agg.includes('private dayOfHourMemo(') && stats.includes('export function dayOfBucket('))
  assert.ok(agg.includes('const NO_PRICING: PricingOptions = Object.freeze({})') && agg.includes('pricing ?? NO_PRICING'))
  assert.equal(/\$\{t?cfg\.zone\}\|\$\{t?cfg\.dayBoundaryHour\}/.test(agg + stats), false, 'a key string of the zone and the boundary is built again')
  // 1.8's figures stay as 1.8 measured them.
  assert.ok(dev.includes('a build took a median 36 ms instead of 53 in UTC (55 instead of 73 in Europe/Berlin)'))
})

/**
 * 1.9 P17 (§3 D rule 4–5, §0a.1 "Docs"): the G13 bound in reader words where a reader looks for it — the
 * prompt-cache page's check 13 and its constants table (the number from src/keepWarm.ts), the
 * troubleshooting entry of `otherSession`, the privacy page's sentence on the one new kept fact and the
 * estimate section's paragraph on it, and the revision 10 replay on the counting and agents pages.
 */
test('the pages state the keep-warm G13 bound as src/keepWarm.ts has it, the time of a user line as the aggregator keeps it, and revision 10 (1.9 P17)', () => {
  const kw = require('../src/keepWarm') as typeof import('../src/keepWarm')
  const { USER_LINE_TIME_RE } = require('../src/agg') as typeof import('../src/agg')
  const page = doc.promptCache
  const head = '\n## Keep-warm in a terminal (opt-in)\n'
  const from = page.indexOf(head)
  assert.ok(from >= 0, 'docs/prompt-cache.md has no keep-warm section')
  const section = page.slice(from, page.indexOf('\n## ', from + head.length))
  const hours = kw.KEEPWARM_SIBLING_LEFT_MS / 3_600_000
  assert.equal(kw.KEEPWARM_SIBLING_LEFT_MS, 2 * 3_600_000, '"the two hours" in words on the page')
  assert.ok(section.includes(`| \`KEEPWARM_SIBLING_LEFT_MS\` | ${hours} hours |`), 'the keep-warm section does not state KEEPWARM_SIBLING_LEFT_MS')
  const text = flatText(section)
  for (const claim of [
    `no agent of it running, and its newest line at least ${hours} hours old and older than the moment the terminal's \`claude\` started`,
    'a prompt that never got its reply, an interrupted reply, a window closed mid-turn',
    'In 1.8 such a session held the folder back for as long as its transcript was kept, seven days.',
    'That is an inference, not a rule Claude Code documents, and the two hours stand behind it',
    'a session that wrote a line in the last two hours is never passed over',
    'Its newest line is the later of its newest reply and its newest `user` line; when the user\'s line is the newest and its time is not known, the session is not passed over.',
    'is idle by check 13\'s measure or left behind by it',
  ]) assert.ok(text.includes(claim), `the keep-warm section does not say: ${claim}`)
  // The estimate section: the one new fact, how it is matched, the latest of a line, never shown.
  const pc = flatText(page)
  for (const claim of [
    'Since 1.9 one more fact is kept, for the keep-warm line\'s check of the other sessions of a folder (check 13) and nothing else',
    'its top-level `timestamp`, matched on the raw line, which is never parsed for it',
    'of several on one line (a tool\'s result nests some) the latest counts, so a nested one can only make the session look newer, never older',
    'and the time is never shown, logged or exported', 'Apart from that one `timestamp`, no field is read for any of it',
  ]) assert.ok(pc.includes(claim), `docs/prompt-cache.md does not say: ${claim}`)
  // The key the pages quote is the one the aggregator matches.
  assert.ok(USER_LINE_TIME_RE.source.startsWith('"timestamp":"') && USER_LINE_TIME_RE.source.endsWith('Z)"'), USER_LINE_TIME_RE.source)
  for (const [name, text2] of [['docs/prompt-cache.md', pc], ['docs/privacy.md', flatText(doc.privacy)]] as const) {
    assert.ok(text2.includes('`"timestamp":"…Z"`'), `${name} does not quote the key the raw line is matched on`)
  }
  assert.ok(flatText(doc.privacy).includes('Since 1.9 the record also keeps the time of the newest line of the transcript that is yours or a tool\'s (a `user` line) — its `timestamp`, matched on the raw line'),
    'docs/privacy.md does not name the time of a user line')
  // 1.10 P4 (pinned and changed): the two facts and the time of a user line serve the Prompts section's question too (§0a.5).
  for (const claim of ['nothing else of that line is read —, for the keep-warm line\'s check of other sessions of the same folder',
    'Those two facts serve the checks of the opt-in [keep-warm line](prompt-cache.md#keep-warm-in-a-terminal-opt-in)',
    'where one that has been left behind no longer holds the line back — and, since 1.10, for the same question of the Prompts section']) {
    assert.ok(flatText(doc.privacy).includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  // Troubleshooting: the otherSession entry says when a session stops holding the line back.
  const why = flatText(doc.troubleshooting)
  for (const claim of [
    `or until it has been left behind: no agent of it running, and its newest line at least ${hours} hours old and older than the moment this terminal's \`claude\` started`,
    'In 1.8 such a session held the line back for as long as its transcript was kept, seven days.',
  ]) assert.ok(why.includes(claim), `docs/troubleshooting.md does not say: ${claim}`)
  // The revision 10 replay, and why.
  assert.equal(AGENT_TABLES_REVISION, 10)
  assert.ok(flatText(doc.counting).includes(`— ${AGENT_TABLES_REVISION} in 1.9.0, 9 in 1.8.0, 8 in 1.6.0 and 1.7.0 —`), 'docs/counting.md does not state 1.9.0\'s revision')
  assert.ok(flatText(doc.counting).includes(`1.9.0 raised it to ${AGENT_TABLES_REVISION} for the [keep-warm line](prompt-cache.md#keep-warm-in-a-terminal-opt-in)'s check of the other sessions of a folder`),
    'docs/counting.md does not say why 1.9.0 raised the revision')
  assert.ok(flatText(doc.counting).includes('so that a session left behind before the update stops holding the line back at once'))
  assert.ok(flatText(doc.agents).includes(`revision **${AGENT_TABLES_REVISION}** in 1.9.0, revision **9** in 1.8.0`), 'docs/agents.md does not state 1.9.0\'s revision')
  assert.ok(flatText(doc.agents).includes('1.9.0 did, for the time of each main session\'s newest `user` line'))
})

// ---------------------------------------------------------------------------
// 1.9 P20 (§4 P20, §3 A7, B4, D; Review 2's docs sentences): the documentation of 1.9.0, complete —
// every item of §1 where a reader looks for it, the release notes, the quality statement in its four
// places, the old claims gone, and the German counterpart of every interface text the pages quote.
// ---------------------------------------------------------------------------

/** 2026-09-28 is a Monday; `day` days on, 06:00 UTC. */
const MONDAY_0600 = (day = 0): number => Date.UTC(2026, 8, 28 + day, 6, 0)
const UTC_TIME: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }

/** 1.8's day label — weekday, day and month out of formatToParts, the literals dropped — for the release notes' "before". */
function dayLabel18(tag: string, ms: number): string {
  const parts = new Intl.DateTimeFormat(tag, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(ms)
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('weekday')} ${part('day')} ${part('month')}`
}

test('the 1.9.0 release notes: its date set at publish, every section in order, the plain statement, the versions and figures the code has, nothing unverified (1.9 P20)', () => {
  const kw = require('../src/keepWarm') as typeof import('../src/keepWarm')
  const { formatDay, formatTime } = require('../src/time') as typeof import('../src/time')
  const log = readDoc('CHANGELOG.md')
  // 1.10 P21 (pinned and changed: "the newest CHANGELOG entry is 1.9.0"): 1.10.0 stands above it now, so the
  // entry is found by its heading; its date is still the publish's.
  const first = log.indexOf('\n## 1.9.0 ')
  assert.ok(first >= 0, 'the CHANGELOG has no 1.9.0 entry')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  // The release cadence: the date is set on the release branch at publish, never before.
  assert.match(entry, /^\n## 1\.9\.0 — (?:<date set at publish>|\d{4}-\d{2}-\d{2}(?: \(first published with [0-9.]+\))?)\n\n\*\*/, 'the 1.9.0 CHANGELOG entry does not keep its date for the publish, or does not open with its summary')
  const flat = flatText(entry)
  const heads = ['### Added', '### Changed', '### Fixed', '### Privacy', '### Internal']
  const order = heads.map((h) => flat.indexOf(h))
  assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'the 1.9.0 entry\'s sections are missing or out of order')
  const section = (h: string): string => { const at = heads.indexOf(h); return flat.slice(order[at], at + 1 < heads.length ? order[at + 1] : undefined) }
  // The twelve languages, named in their own names in the registry's order — in the summary and in Added. 1.11 P2
  // (pinned and changed: every language of the registry but English and German): the twelve of 1.9 are the registry's
  // first fourteen but English and German; 1.11's twelve follow them.
  const twelve = LANGUAGES.slice(0, 14).filter((e) => e.id !== 'en' && e.id !== 'de').map((e) => e.native)
  assert.equal(twelve.length, 12)
  const named = `${twelve.slice(0, -1).join(', ')} and ${twelve[twelve.length - 1]}`
  assert.equal(flat.split(named).length - 1, 2, `the 1.9.0 entry does not name the twelve languages twice as the registry has them: ${named}`)
  const hours = kw.KEEPWARM_SIBLING_LEFT_MS / 3_600_000
  for (const claim of [
    // Added: the picker, the twelve languages with the plain statement, the setting.
    '**The language picker.**', 'beside `Claude Code · Codex · All`', 'the US flag for English', '`Automatic — as VS Code (English)` first',
    '(`Deutsch · German`); the chosen line carries a ✓', 'nothing is chosen by moving', '`Language: English (automatic)`',
    'the page keeps its scroll position and the focus goes back to the flag',
    '`Token Pace\'s own texts switch at once. The settings, the command titles and the walkthrough follow VS Code\'s display language (Configure Display Language).`',
    'in a High Contrast theme they keep their colours and get an outline',
    '**They were translated by AI agents from the English text, with the German as a second reference, and checked by tests for completeness, placeholders and the marks `~`, `⚠`, `≈` and `–` — they were not reviewed by native speakers.**',
    'A wrong or clumsy word is a bug — please report it on the [issue tracker](https://github.com/mfvdp/VS-Code_Token-Usage/issues)',
    `or one of ${LANGUAGE_IDS.slice(0, 14).map((id) => `\`${id}\``).join(', ')}, which the settings UI offers by each language's own name`,
    'It has the application scope: always your user settings, never a workspace\'s',
    'VS Code reports its display language only while that language\'s pack is installed',
    // Changed: the weekday, the diagnostics line.
    '(`lun.`, `pon.`, `Pzt`, `seg.`, `月`, `周一`)', 'which turned Polish `pon.` into the word `po`', 'English and German keep their two letters, `Mo 06:00`',
    '`setting auto · shown de · VS Code de`',
    // Fixed: the day label, the Brazilian weekdays, the page's lang, the calibration, Review 2's (c) word for word.
    '`土 26 9`, `周六 26 9` or `so 26 9`', '`9月26日(土)`, `9月26日周六`, `so 26. 9.`',
    'read `se` for both Monday and Friday and `qu` for both Wednesday and Thursday', '(`lang="fr"`)', '(`pt-BR`, `zh-CN`, `zh-TW`)',
    `The keep-warm line is no longer held back by another session of the same folder that was left behind — its newest line at least ${hours} hours old and older than the moment the terminal's \`claude\` started (a prompt that never got its reply, an interrupted reply, a window closed mid-turn). In 1.8 such a session held the line back for as long as its transcript was kept, up to seven days.`,
    // Privacy: Review 2's (d) word for word, the setting write, the bundle read.
    'One more field of a Claude Code transcript is read**: the `timestamp` of a `user` line of a main transcript, matched on the raw line as the unescaped key `"timestamp":"…Z"` — the latest on the line; the line is never parsed for it. Kept: the newest such time, one number per main session, in the token snapshot for seven days, used only by the keep-warm line\'s check of the other sessions of a folder; never shown, logged or exported.',
    '**One setting is written for you**: `tokenPace.language`', '`l10n/bundle.l10n.<language>.json`',
    // Internal: the versions, Review 2's (e), L-7 with development.md's figures, L-8, the reset line, the frame, H-1, C-1, the contract.
    // 1.11 P5 (pinned and changed, §3 C4 rule 4): the schema version 1.9.0 shipped, 3 — the code's is 4 since.
    `\`STATE_VERSION\` ${RELEASED_1_13.STATE_VERSION} and the export's \`schema_version\` ${RELEASED_1_10.EXPORT_SCHEMA_VERSION} (\`EXPORT_SCHEMA_VERSION\` ${RELEASED_1_10.EXPORT_SCHEMA_VERSION}) are unchanged; \`AGENT_TABLES_REVISION\` ${RELEASED_1_8_REVISION} → ${AGENT_TABLES_REVISION}`,
    `The first start of 1.9.0 rebuilds the agent tables once (revision ${AGENT_TABLES_REVISION}), so sessions already read have that time at once; nothing is counted again and the snapshot schema stays ${RELEASED_1_13.STATE_VERSION}.`,
    'a view-model build took a median 26 ms instead of 49 in Europe/Berlin and 26 instead of 31 in UTC, measured on the developer\'s machine — a measurement, not a promise',
    'A cost series asked for without pricing is priced through one shared empty options object.',
    'so nothing on screen changes', 'the first 16 hex digits of the SHA-256 of the English it was translated from',
    'feeds each page what the extension pushes', 'the built extension is the same', '(`USER_LINE_TIME_RE`)',
  ]) assert.ok(flat.includes(claim), `the 1.9.0 entry does not say: ${claim}`)
  // The figure is development.md's, measured there — not §7c's profiler run.
  assert.ok(flatText(doc.development).includes('a build now takes a median 26 ms instead of 49 in Europe/Berlin and 26 instead of 31 in UTC'))
  assert.equal(/46 ms|22 ms|46 → 22/.test(flat), false, 'the 1.9.0 entry quotes the profiler\'s figure, not development.md\'s')
  // The versions it names are the code's; the snapshot schema and the export stay. 1.11 P5 (pinned and changed, §3 C4
  // rule 4): the export's as 1.9.0 shipped it, 3 — the code's is the one after it.
  assert.deepEqual([RELEASED_1_13.STATE_VERSION, RELEASED_1_10.EXPORT_SCHEMA_VERSION, AGENT_TABLES_REVISION], [8, 3, 10])
  for (const m of flat.matchAll(/`(STATE_VERSION|EXPORT_SCHEMA_VERSION)` (\d+)/g)) {
    assert.equal(Number(m[2]), m[1] === 'STATE_VERSION' ? RELEASED_1_13.STATE_VERSION : RELEASED_1_10.EXPORT_SCHEMA_VERSION, `the 1.9.0 entry says ${m[1]} ${m[2]}`)
  }
  // The examples are what the code prints: the weekday of each language, the day label 1.9 writes and the one 1.8 wrote.
  const weekday = (tag: string, day = 0): string => underLocale(tag, () => formatTime(MONDAY_0600(day), UTC_TIME, true).split(' ')[0])
  assert.deepEqual([['pl', 0], ['tr', 0], ['fr', 0], ['pt-BR', 0], ['ja', 0], ['zh-CN', 0], ['en', 0], ['de', 0]].map(([tag, d]) => weekday(tag as string, d as number)),
    ['pon.', 'Pzt', 'lun.', 'seg.', '月', '周一', 'Mo', 'Mo'])
  const sat = Date.UTC(2026, 8, 26, 12)
  assert.deepEqual(['ja', 'zh-CN', 'cs'].map((tag) => underLocale(tag, () => formatDay(sat, UTC_TIME))), ['9月26日(土)', '9月26日周六', 'so 26. 9.'])
  assert.deepEqual(['ja', 'zh-CN', 'cs'].map((tag) => dayLabel18(tag, sat)), ['土 26 9', '周六 26 9', 'so 26 9'])
  const two = (day: number): string => new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'short' }).format(MONDAY_0600(day)).slice(0, 2)
  assert.deepEqual([two(0), two(4), two(2), two(3)], ['se', 'se', 'qu', 'qu'], '1.8\'s two letters of Brazilian Portuguese')
  assert.deepEqual([weekday('pt-BR', 0), weekday('pt-BR', 4), weekday('pt-BR', 2), weekday('pt-BR', 3)], ['seg.', 'sex.', 'qua.', 'qui.'])
  assert.equal(new Intl.DateTimeFormat('pl', { timeZone: 'UTC', weekday: 'short' }).format(MONDAY_0600()).slice(0, 2), 'po')
  // The diagnostics line is the report's own.
  assert.ok(readDoc('src/diagnostics.ts').includes("row('Language', `setting ${tagOf(language.setting)} · shown ${tagOf(language.shown)} · VS Code ${tagOf(language.vscode)}`)"))
  // Claims the package could not verify, or that the notes forbid, are not made: no visible "resets at" fix
  // (no clock time reaches that line today), no Swiss German change (VS Code 1.138 already reports `de` for
  // it), never the unqualified "an abandoned session no longer blocks the line".
  assert.equal(section('### Fixed').includes('resets at'), false, 'the 1.9.0 entry claims a visible "resets at" fix')
  for (const never of [/Swiss/i, /de-ch/i, /abandoned session no longer blocks/i, /professional/i, /native[- ]quality/i, /proofread/i, /certified/i, /fluent/i]) {
    assert.equal(never.test(entry), false, `the 1.9.0 entry says ${never}`)
  }
  assert.equal(/review/i.test(flat.replace(/not reviewed by native speakers/g, '')), false, 'the 1.9.0 entry claims a review')
  // A store page: no path of the machine it was built on, no internal file, no secret, no package version talk.
  for (const never of [/\/home\//, /plan-1\.\d/, /p1\d-input/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//, /[A-Za-z]:\\/, /\/tmp\//, /package\.json/]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 1.9.0 entry mentions ${never}`)
  }
})

test('the quality statement stands in its four places and in the picker, says who translated from what, what the tests check, that no native speaker reviewed it — and claims nothing more (1.9 B4, P20)', () => {
  const statement = 'translated by AI agents'
  const places: Array<[string, string]> = [
    ['docs/languages.md', flatText(doc.languages)], ['README.md', flatText(README)],
    ['CHANGELOG.md 1.9.0', flatText(readDoc('CHANGELOG.md').split('\n## 1.8.0 ')[0])],
    ['package.nls.json config.language.description', nlsEn['config.language.description']],
  ]
  for (const [name, text] of places) {
    assert.ok(text.includes(statement) && /not (reviewed )?by native speakers/.test(text), `${name} does not carry the quality statement`)
    for (const never of [/professional/i, /native[- ]quality/i, /proofread/i, /certified/i, /fluent/i]) assert.equal(never.test(text), false, `${name} says ${never}`)
  }
  // 1.11 P9 (pinned and changed: "The twelve beyond"): twenty-four. 1.13 P8 (pinned and changed: "The twenty-four
  // beyond"): twenty-seven.
  assert.ok(flatText(README).includes('The twenty-seven beyond English and German were translated by AI agents and checked by tests, not by native speakers.'))
  // The picker's line is the view model's, and the German says the same, as §3 A4 has it.
  const quality = 'The languages beyond English and German were translated by AI agents and checked by tests, not by native speakers.'
  assert.ok(readDoc('src/viewModel.ts').includes(`t('${quality}')`))
  assert.equal(GERMAN[quality], 'Die Sprachen über Englisch und Deutsch hinaus haben KI-Agenten übersetzt und Tests geprüft, keine Muttersprachler.')
  for (const [name, text] of [['docs/languages.md', doc.languages], ['docs/dashboard.md', doc.dashboard], ['CHANGELOG.md', readDoc('CHANGELOG.md')]] as const) {
    assert.ok(flatText(text).includes(quality) || name === 'CHANGELOG.md', `${name} does not quote the picker's line`)
  }
})

test('the pages say what 1.9 shipped where a reader looks: the picker, the setting and its one write, `auto` and the language packs, the manifest that cannot follow — and the old claims are gone (1.9 P20, §3 A7)', () => {
  // The old claims, gone from every page.
  for (const [name, text] of [['README.md', README], ...Object.entries(doc).map(([k, v]) => [`docs/${k}`, v])] as Array<[string, string]>) {
    const f = flatText(text)
    assert.equal(f.includes('every other display language gets English'), false, `${name} still says "every other display language gets English"`)
    assert.equal(f.includes('German or English'), false, `${name} still says "German or English"`)
  }
  assert.equal(/^\* \*\*English and German\.\*\*/m.test(README), false, 'README.md still heads its languages bullet "English and German."')
  // 1.11 P9 (pinned and changed: "Fourteen languages"): twenty-six. 1.13 P8 (pinned and changed: "Twenty-six"): twenty-nine.
  assert.ok(README.includes('* **Twenty-nine languages.**') && flatText(README).includes('→ [Languages](docs/languages.md)'))
  assert.ok(README.includes('| [Dashboard](docs/dashboard.md) | The provider switch and the language picker,'))
  assert.ok(README.includes('| [Commands and keybindings](docs/commands.md) | The commands, the one chord, the interface language — a setting and a picker, not a command —, the walkthrough |'))
  // The README's privacy paragraph names the one write outside the storage 1.9 adds.
  assert.ok(flatText(README).includes('a language you pick in the dashboard goes into your user settings'))
  // dashboard.md: the picker in the top row, its menu and keys, the note and the quality line, the allow-list.
  const dash = flatText(doc.dashboard)
  for (const claim of [
    '**Language.** The flag at the end of the top row is the language picker — the US flag while the texts are English.',
    'In the menu `↓` and `↑` move, `Home` and `End` go to the first and the last line, `Enter` or `Space` chooses, `Escape` closes it and puts the focus back on the flag, and `Tab` leaves it without a choice.',
    'the page keeps its scroll position, the focus goes back to the flag, and the choice is written to `tokenPace.language` in your user settings',
    'The same row ends with the language picker\'s flag', 'and on the language picker\'s flag after a choice',
    // 1.13 P8 (pinned and changed: "one of the twenty-six ids"): twenty-nine.
    'a language for the picker (`auto` or one of the twenty-nine ids — the one setting the page can have written, `tokenPace.language`, in your user settings)',
    'never a path and never another setting',
  ]) assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  // commands.md: no command; the setting and the picker; the manifest part kept.
  const cmds = flatText(doc.commands)
  for (const claim of ['**Interface language.** There is no command for it.', 'the flag at the top of the dashboard sets it for you',
    'follows VS Code\'s display language (*Configure Display Language*) instead, and does not switch with the picker',
    'falling back to English for any key a translation lacks']) {
    assert.ok(cmds.includes(claim), `docs/commands.md does not say: ${claim}`)
  }
  assert.equal(manifest.contributes.commands.some((c) => /language/i.test(c.command)), false, 'a language command exists after all')
  // settings.md: the row — application scope, the fifteen values, the one write and its warning.
  const row = doc.settings.split('\n').find((l) => l.startsWith('| `language` |')) ?? ''
  const warning = 'Token Pace: the language could not be written to your user settings.'
  // 1.11 P2 (pinned and changed: "the fifteen values", fifteen in the enum): the enum has auto and the twenty-six ids of
  // the registry now; the row's count is P9's to write (§3 A6).
  // 1.13 P8 (pinned and changed: "the twenty-seven values", "The twenty-four languages beyond"): the settings UI lists
  // every value of the enum — auto and the twenty-nine ids —, and twenty-seven languages are translated.
  for (const claim of ['which VS Code reports only while its language pack is installed', 'The settings UI offers the thirty values as a list, each language by its own name',
    'The twenty-seven languages beyond English and German were translated by AI agents and checked by tests, not by native speakers.',
    'that is the one write Token Pace makes to your user settings for it: only on a choice, only this key, *Automatic* removing the key again, the language already chosen writing nothing',
    `the warning *${warning}* says so and nothing changes`, 'Application scope: always your user settings, never a workspace\'s']) {
    assert.ok(row.includes(claim), `docs/settings.md's language row does not say: ${claim}`)
  }
  // 1.13 P2 (pinned and changed: every id of the registry): the registry's ids from its start, the twenty-six of 1.12 at
  // least, each one the build ships (listedFromStart) — P8 names the three of 1.13.
  listedFromStart(row, (ids) => ids.map((id) => `\`${id}\``).join(', '))
  assert.equal(properties['tokenPace.language'].enum?.length, LANGUAGES.length + 1)
  assert.deepEqual(properties['tokenPace.language'].enumDescriptions?.slice(1), LANGUAGES.map((e) => e.native))
  const ext = readDoc('src/extension.ts')
  assert.ok(ext.includes(`t('${warning}')`) && ext.includes(".update('language', id === 'auto' ? undefined : id, vscode.ConfigurationTarget.Global)"))
  assert.equal(GERMAN[warning], 'Token Pace: Die Sprache konnte nicht in Ihre Benutzereinstellungen geschrieben werden.')
  const scope = (readManifest<{ contributes: { configuration: Array<{ properties: Record<string, { scope?: string }> }> } }>()
    .contributes.configuration.find((c) => c.properties['tokenPace.language'])?.properties['tokenPace.language'].scope)
  assert.equal(scope, 'application')
  // privacy.md: the bundle read, the setting write and its warning, what is kept of the user line's time.
  const priv = flatText(doc.privacy)
  for (const claim of ['its own translation file for the language you chose (`l10n/bundle.l10n.<language>.json` inside the extension\'s folder',
    'And one setting of Token Pace\'s own is written for you (1.9): your user settings, when you choose a language in the dashboard (`tokenPace.language`)',
    'If VS Code cannot write your settings, one warning says so, the log names the kind of error, and nothing changes.',
    'What is kept of it is one number per main session, the newest such time — not the line\'s text, its id, or the object a nested time came from —, and it is never shown.']) {
    assert.ok(priv.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  // languages.md: what VS Code reports, the focus, the twelve named as new, the formats.
  const lang = flatText(doc.languages)
  for (const claim of [
    'English and German, and since 1.9.0 twelve more',
    '**VS Code reports a display language only while its language pack is installed**',
    'a window started with `--locale=pt-br` and no Portuguese language pack reports `en`',
    'the picker needs no language pack', 'a window started with `--locale=de-ch` and the German pack reports `de` —, so a Swiss German window shows German',
    'keeping its scroll position and the keyboard focus',
    'After a choice the focus is back on the flag, which is then named in the new language; a switch made elsewhere — in the settings UI, or in another window — puts the focus back where it was on the page.',
    'A setting that names a language the installed build carries no translation file for shows English, and the list then checks no line.',
    `the other twelve — ${LANGUAGES.slice(0, 14).filter((e) => e.id !== 'en' && e.id !== 'de').map((e) => e.native).slice(0, -1).join(', ')} and Čeština — are new in 1.9.0`,
    'English and German keep their two letters (`Mo 06:00`, `Sa 14:20`)', '(`9月26日(土)`, `9月26日周六`, `so 26. 9.`)',
    'The calibration\'s figures take the language\'s decimal mark (`1,2` in German and French).',
    '*Token Pace\'s own texts switch at once. The settings, the command titles and the walkthrough follow VS Code\'s display language (Configure Display Language).*',
  ]) assert.ok(lang.includes(claim), `docs/languages.md does not say: ${claim}`)
  // The probe the page rests on is §7a's (VS Code without a pack reports `en`; `de-ch` arrives as `de`), and the
  // rule the code applies to what arrives: `de` is German, words and formats alike.
  const de = resolveLanguage('auto', 'de', LANGUAGE_IDS)
  assert.deepEqual([de.id, de.intl], ['de', 'de'])
  assert.deepEqual(underLocale('de', () => (1.2).toLocaleString('de', { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false })), '1,2')
  assert.ok(readDoc('src/viewModel.ts').includes('n.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false })'))
  // troubleshooting.md: the language section.
  const trouble = flatText(doc.troubleshooting)
  for (const claim of ['## The language', '**The dashboard is in another language than VS Code.**',
    '**`auto` shows English, though another display language is set.**', '**The settings and the command titles did not switch.**',
    '**One text stayed in the old language.**', `a warning said** *${warning}*`, '**The setting names a language, but the texts are not in it.**']) {
    assert.ok(trouble.includes(claim), `docs/troubleshooting.md does not say: ${claim}`)
  }
  // The log lines the entry points to are the host's.
  for (const line of ['Language: the setting is not one of the shipped languages; auto is used.', 'has no translation file in this build; English is shown.',
    'could not be read (${failure}); English is shown.', 'Language: the setting could not be written (${errorKind(err)}).']) {
    assert.ok(ext.includes(line), `src/extension.ts no longer logs: ${line}`)
  }
  // 1.10 B4, B5, B8 (P7): the decimals, the narrow width and the Turkish percent — a documented limit (§7a 14).
  for (const claim of [
    'Since 1.10 so does every other decimal the dashboard, the tooltips and the text views print — a key figure\'s change (`▼ -0,7%`), the plan factor (`×0,4`), a span under ten hours (`2,5 h`); the exports and the diagnostics report keep the `.`.',
    '**The percent follows the number in every language** — `25 %` in a sentence, `25%` in the status bar —, Turkish included, although Turkish typography and the Turkish number format put the sign first (`%25`): the Turkish translation keeps the English order in every string, for one style across the page, the bar and the texts. A known limit, not an oversight.',
    // 1.10 P21 (pinned and changed): the models' turn line joined the glued figures at the join. 1.11 P9 (pinned and
    // changed — Review 1 F4): glue() binds each figure to its unit, not the whole turn line, and the page says so.
    // 1.12 P11 (pinned and changed — §3 D2 rule 4, P2-O1, P2-O2): a duration's parts stay together since 1.12 P2
    // (DURATION_GLUE_RE), the countdown's `m` is not glued to its seconds — `4 m 10 s` never was one run, only `4 m` and
    // `10 s` each —, and the turn line may also wrap between `P90` and its figure.
    // 1.15 P7 (pinned and changed: "and between `P90` and its figure" — Review 1 forDocs 1): since 1.15 P3
    // FIGURE_LABEL_KEYS glues 'Avg turn time {0} · P90 {1}''s `P90` to its figure, so the line wraps only between the two.
    '**At a narrow width** (1.10) a line never ends between a figure and its unit — `2 min`, `54 %`, `4 m` stay together in every language —, and since 1.12 a duration\'s parts stay together too: `~18 h 46 min`, `3 d 4 h` and `49 min 00 s` are one run each, so each figure of a model\'s turn line stays whole (`~12 h 05 min`, `P90 ~18 h 46 min` — the line may wrap between the two; since 1.15 `P90` stays with its figure).',
    'An ISO day never breaks at its hyphen, and a window\'s percentage never stands alone on a line: it wraps together with the verdict beside it.',
  ]) assert.ok(lang.includes(claim), `docs/languages.md does not say: ${claim}`)
  assert.ok(flatText(doc.numbers).includes('**Decimals** follow the language too (1.10), wherever the dashboard, the tooltips and the text views print one: a key figure\'s change against the period before (`▼ -0,7%` in German — the sign and the `%` are the badge\'s own and stay attached to the figure)'))
  assert.ok(flatText(doc.numbers).includes('The CSV and JSON exports and the diagnostics report keep the `.` in every language: they are read by programs, not by you.'))
  // Review 2 (forDocs 1): the sizes Clear Stored Data… lists are among them (storage.ts formatBytes, P7).
  assert.ok(flatText(doc.numbers).includes('a span under ten hours (`2,5 h`) and the file sizes *Clear Stored Data…* lists (`12,3 kB`).'))
  // The Turkish percent really is Intl's `%25`, and the Turkish bundle writes the number first: the limit the page states.
  assert.equal(new Intl.NumberFormat('tr', { style: 'percent' }).format(0.25), '%25')
  const tr = JSON.parse(readDoc('l10n/bundle.l10n.tr.json')) as Record<string, string>
  const percentKeys = Object.keys(tr).filter((k) => /\{\d\} %/.test(k))
  assert.ok(percentKeys.length >= 20, String(percentKeys.length))
  assert.deepEqual(percentKeys.filter((k) => /%\s?\{\d\}/.test(tr[k])), [], 'a Turkish string writes the percent first')
  // numbers.md, development.md, export.md.
  assert.ok(flatText(doc.numbers).includes('**In your language** (1.9). A figure is written the way the language you chose'))
  assert.ok(flatText(doc.numbers).includes('[Languages](languages.md#numbers-dates-and-times)'))
  const dev = flatText(doc.development)
  for (const claim of ['seven files per language, and a translation touches no other', 'node scripts/merge-l10n.mjs --check # every bundle equals its parts',
    'node scripts/nls-sources.mjs --check # every manifest translation matches today\'s English',
    'that a change of `tokenPace.language` does too — the status bar turns German and back to English (1.9) —']) {
    assert.ok(dev.includes(claim), `docs/development.md does not say: ${claim}`)
  }
  // The gates the page lists are the brief's — in the memory scope of §0b.10 (1.12 lead fix after Review 1 F2: the block ran node --test
  // unscoped; pinned and changed).
  assert.ok(flatText(readDoc('l10n/TRANSLATING.md')).includes('node build.mjs --tests && systemd-run --user --scope -q -p MemoryMax=8G -p MemorySwapMax=0 env CI=true TZ=UTC \\ LANG=en_US.UTF-8 HOME=$(mktemp -d) NODE_OPTIONS=--max-old-space-size=6144 node --test \\ out-test/l10n.languages.test.js'))
  assert.ok(!/node build\.mjs --tests && CI=true/.test(readDoc('l10n/TRANSLATING.md')), 'an unscoped test command is back in TRANSLATING.md')
  assert.ok(readDoc('test-e2e/suite/index.ts').includes("check('a language change reaches the status bar without a reload'"))
  assert.ok(flatText(doc.export).includes('the language line (1.9), `setting auto · shown de · VS Code de`'))
  // The walkthrough's dashboard page names the flag at the other end of the switch's row.
  // 1.13 P8 (pinned and changed: "twenty-six of them"): twenty-nine.
  assert.ok(flatText(readDoc('media/walkthrough/dashboard.md')).includes('At the other end of that row a flag picks the language of Token Pace\'s own texts — twenty-nine of them, or *Automatic* for VS Code\'s display language (`tokenPace.language`)'))
})

test('Review 2\'s sentences stand where a reader looks: the terminal\'s own session is never left behind, and what no check can see (1.9 P20, Review 2 (a), (b))', () => {
  const own = 'A session this terminal\'s own `claude` wrote to — a turn you interrupted there before `/clear` or before starting another session in it — is never left behind: it holds the line back until it has finished its turn or that terminal\'s `claude` is started again.'
  assert.ok(flatText(doc.troubleshooting).includes(own), 'docs/troubleshooting.md\'s otherSession entry does not say Review 2 (a)')
  const pc = flatText(doc.promptCache)
  const check13 = pc.slice(pc.indexOf('13. **The terminal\'s own session**'), pc.indexOf('**What no check can see.**'))
  assert.ok(check13.includes(own), 'docs/prompt-cache.md\'s check 13 does not say Review 2 (a)')
  assert.ok(pc.includes('and it costs that session one request; a menu or picker open in that terminal is not seen by any check, and a session left behind there may get the line after a prompt it never answered.'),
    'docs/prompt-cache.md\'s "What no check can see" does not say Review 2 (b)')
  // (b) says nothing about the old prompt being sent again.
  assert.equal(/prompt (is|gets) sent again|re-?sends? the (old )?prompt/i.test(pc), false)
  // The rule the sentence describes: a sibling whose newest line is newer than the terminal's `claude` is never left behind.
  const kw = require('../src/keepWarm') as typeof import('../src/keepWarm')
  assert.ok(readDoc('src/keepWarm.ts').includes('return newest !== null && newest < started && newest <= now - KEEPWARM_SIBLING_LEFT_MS'))
  assert.equal(kw.KEEPWARM_SIBLING_LEFT_MS, 2 * 3_600_000)
})

test('the picture of the open picker is in the repository, embedded in the README and packaged (1.9 P20, §7 Q17)', () => {
  const file = 'media/screenshot-languages.png'
  assert.match(README, /!\[The language picker open at the top of the dashboard: Automatic — as VS Code \(English\) first[^\]]*\]\(media\/screenshot-languages\.png\)/)
  const png = readFileSync(join(ROOT, file))
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${file} is not a PNG`)
  // 420 px at twice the size: the page's width in the harness, as the other store pictures are.
  assert.equal(png.readUInt32BE(16), 840, `${file} is not 840 px wide`)
  assert.equal(shipped(file), true, `${file} would not be packaged`)
})

test('the German counterpart of every interface text the pages quote for the language switch says the same, in the glossary\'s words (1.9 P20, §6)', () => {
  const pairs: Array<[string, string]> = [
    ['Language: {0} (automatic)', 'Sprache: {0} (automatisch)'],
    ['Language: {0}', 'Sprache: {0}'],
    ['Automatic — as VS Code ({0})', 'Automatisch — wie VS Code ({0})'],
    ["Automatic — VS Code's language ({0}) has no translation here, so English", 'Automatisch — für die Sprache von VS Code ({0}) gibt es hier keine Übersetzung, daher Englisch'],
    ["Token Pace's own texts switch at once. The settings, the command titles and the walkthrough follow VS Code's display language (Configure Display Language).",
      'Die eigenen Texte von Token Pace wechseln sofort. Die Einstellungen, die Befehlstitel und die Einführung folgen der Anzeigesprache von VS Code (Anzeigesprache konfigurieren).'],
    ['The languages beyond English and German were translated by AI agents and checked by tests, not by native speakers.',
      'Die Sprachen über Englisch und Deutsch hinaus haben KI-Agenten übersetzt und Tests geprüft, keine Muttersprachler.'],
    ['Token Pace: the language could not be written to your user settings.', 'Token Pace: Die Sprache konnte nicht in Ihre Benutzereinstellungen geschrieben werden.'],
  ]
  for (const [en, de] of pairs) assert.equal(GERMAN[en], de, `the German bundle's words for: ${en}`)
  // The German words the languages page quotes are the bundle's, filled as the view model fills them.
  const lang = flatText(doc.languages)
  assert.ok(lang.includes(`„${GERMAN['Language: {0} (automatic)'].replace('{0}', 'Deutsch')}"`), 'docs/languages.md does not quote the German button name')
  assert.ok(lang.includes(`*${GERMAN['Automatic — as VS Code ({0})'].replace('{0}', 'Deutsch')}*`), 'docs/languages.md does not quote the German Automatic line')
  // The German manifest keeps the statement and names the display language as the glossary does.
  assert.ok(nlsDe['config.language.description'].includes('Anzeigesprache konfigurieren') && nlsDe['config.language.enum.auto'].startsWith('Der Anzeigesprache von VS Code folgen'))
})

/**
 * 1.10 P3 (§3 A1, A7, §0a.1): the prompts page says what the code does — the three shipped prompts word for word
 * as the code ships them (and their German titles as the German bundle has them), the limits, the ids, the
 * file's shape and where it is never written to —, and the pages around it name the section, the command and
 * the file.
 */
test('the prompts page quotes the shipped prompts, the limits and the file as the code has them, and says where a prompt never goes (1.10 P3)', () => {
  const { PROMPT_TEXT_MAX_CHARS, PROMPT_TITLE_MAX_CHARS, PROMPTS_FILE_MAX_BYTES, PROMPTS_MAX, SHIPPED_PROMPTS, SHIPPED_PROMPT_KEY, shippedPromptText, shippedPromptTitle } =
    require('../src/prompts') as typeof import('../src/prompts')
  const page = doc.prompts
  const flat = flatText(page)
  assert.ok(page.startsWith('<!--') && page.includes('\n# Prompts\n'), 'docs/prompts.md does not open with its title')
  assert.ok(flat.includes('The Prompts section of the dashboard is your own list of prompts for Claude Code and Codex. A double-click on a prompt types its text into the VS Code terminal that runs Claude Code or Codex and presses Enter — always on your click, never on its own.'))
  for (const heading of ['## Adding the section', '## The list', '## Where the prompts are kept']) assert.ok(page.includes(`\n${heading}\n`), `docs/prompts.md has no ${heading}`)
  // The three shipped prompts, in their order, word for word — the table escapes the status text's pipes.
  const rows = page.split('\n').filter((l) => /^\| (Status table|Keep the cache warm|Stop after this task) \|/.test(l))
  assert.deepEqual(rows, SHIPPED_PROMPTS.map((id) => `| ${shippedPromptTitle(id)} | \`${shippedPromptText(id).replace(/\|/g, '\\|')}\` |`))
  // Their German titles, as the German bundle says them; the keep-warm text stays English.
  for (const id of ['status', 'keepWarm', 'stop'] as const) assert.ok(flat.includes(`*${GERMAN[shippedPromptTitle(id)]}*`), `docs/prompts.md does not quote the German title of ${id}`)
  // The limits, the ids and the file's size bound as the code has them.
  assert.deepEqual([PROMPTS_MAX, PROMPT_TITLE_MAX_CHARS, PROMPT_TEXT_MAX_CHARS, PROMPTS_FILE_MAX_BYTES], [50, 80, 2000, 512 * 1024])
  assert.ok(flat.includes('a title of 1 to 80 characters and a text of 1 to 2000 characters, and the list holds at most 50 prompts'))
  assert.ok(flat.includes('larger than 512 KiB'))
  for (const id of SHIPPED_PROMPTS) assert.ok(page.includes(`\`${SHIPPED_PROMPT_KEY[id]}\``), `docs/prompts.md does not name ${SHIPPED_PROMPT_KEY[id]}`)
  // The words the section and the command say, as the code says them.
  assert.ok(flat.includes(`*${'prompts.json could not be read ({0}). The shipped prompts are shown, and nothing is saved until the file is fixed or deleted (Token Pace: Clear Stored Data…).'.replace('{0}', 'json')}*`))
  assert.ok(flat.includes('*A prompt that starts with an exclamation mark would run a shell command in Claude Code.*'))
  for (const said of ['*Not saved: The title is empty.*', '*Not saved: the list is full (at most 50 prompts)*', '*Not saved: prompts.json could not be written (EACCES)*',
    '*every default prompt is there already*', '*Prompts (prompts.json)*', '`Prompts: saved a user prompt.`']) {
    assert.ok(flat.includes(said), `docs/prompts.md does not say: ${said}`)
  }
  // Where a prompt never goes, and what the file never holds.
  for (const claim of ['never in the log, the diagnostics report (not even a count), the CSV or JSON export, *Copy Usage Summary*, the usage document, the usage Quick Pick or the status bar',
    'no time, no session, no terminal, no path, no count of sends', '`prompts.json` is not part of VS Code\'s Settings Sync, and the list has no export and no import',
    'It is written only when you change the list', 'until your first change there is no file', 'a temporary file, then a rename',
    'When two windows save the same prompt, the later save wins', 'While `prompts` is not listed, the dashboard does not look at that file; only *Clear Stored Data…* (to count its prompts) and *Token Pace: Restore Default Prompts* read it then']) {
    assert.ok(flat.includes(claim), `docs/prompts.md does not say: ${claim}`)
  }
  // The pages around it: the section's row and the default's omissions, the settings row, the command, the privacy page's writes.
  const row = doc.dashboard.split('\n').find((l) => l.startsWith('| `prompts` |')) ?? ''
  assert.ok(row.includes('[Prompts](prompts.md)') && row.includes('Off by default'), row)
  assert.ok(SETTINGS.includes('`prompts` (new in 1.10) is your own list of prompts for Claude Code\'s and Codex\'s terminals'))
  const command = doc.commands.split('\n').find((l) => l.startsWith('| `Token Pace: Restore Default Prompts` |')) ?? ''
  assert.ok(command.includes('a shipped prompt you edited is not missing and stays as you wrote it'), command)
  assert.ok(doc.commands.includes('your prompt list `prompts.json` (deleting it brings back the three shipped prompts)'))
  assert.ok(flatText(doc.privacy).includes('`prompts.json` when you change the dashboard\'s prompt list — your own titles and texts, nothing else'))
  assert.ok(flatText(doc.export).includes('the titles and texts you wrote are in no export, no report and no log'))
})

/**
 * 1.10 P4 (§3 A3, A4, A7, §0a.4, §0a.5; §7a's probe): the prompts page says how a prompt is sent — the reader's
 * action, the gap, the two writes with the delay the code has, the draft that goes with it —, into which terminal,
 * and every check of the decision in the words the code says it, with never or asks first as the code has it; the
 * troubleshooting page names every check; the privacy and prompt-cache pages say what the send types and reads.
 */
test('the prompts page says how a prompt is sent, into which terminal, and every check in the words the code has (1.10 P4)', () => {
  const { PROMPT_SOFT_BLOCKS, promptBlockText } = require('../src/promptSend') as typeof import('../src/promptSend')
  const { PROMPT_ENTER_DELAY_MS, PROMPT_SEND_MIN_GAP_MS } = require('../src/promptsHost') as typeof import('../src/promptsHost')
  const { promptTargetVm, promptSentText } = require('../src/viewModel') as typeof import('../src/viewModel')
  const page = doc.prompts
  const flat = flatText(page)
  for (const heading of ['## Sending', '## Which terminal', '## When Token Pace does not send, or asks first']) {
    assert.ok(page.includes(`\n${heading}\n`), `docs/prompts.md has no ${heading}`)
  }
  // The constants as the code has them.
  assert.deepEqual([PROMPT_SEND_MIN_GAP_MS, PROMPT_ENTER_DELAY_MS], [1000, 200])
  assert.ok(flat.includes(`(\`PROMPT_SEND_MIN_GAP_MS\`, ${PROMPT_SEND_MIN_GAP_MS} ms)`))
  assert.ok(flat.includes(`then, ${PROMPT_ENTER_DELAY_MS} milliseconds later (\`PROMPT_ENTER_DELAY_MS\`), the Enter alone`))
  // Every check, in its row, with the code's hard or soft and its sentence word for word.
  const blocks = ['restricted', 'reading', 'noTerminal', 'codex', 'unknownFolder', 'hookWait', 'unknownStart', 'noSession', 'openTool', 'notIdle', 'agentRunning', 'otherSession'] as const
  const rows = page.split('\n').filter((l) => /^\| `\w+` \| (never|asks first) \|/.test(l))
  assert.deepEqual(rows, blocks.map((b) => `| \`${b}\` | ${PROMPT_SOFT_BLOCKS.has(b) ? 'asks first' : 'never'} | *${promptBlockText(b)}* |`))
  // The words the section, the pick, the question and the log say, as the code builds them.
  const where = promptTargetVm({ state: 'active', kind: 'claude', index: 2, count: 3, verdict: { send: true } }).text
  for (const said of [`*${where}*`, `*${promptTargetVm({ state: 'pick', candidates: 2 }).text}*`, `*${promptTargetVm({ state: 'none' }).text}*`,
    `*${promptSentText({ ok: true, kind: 'claude', index: 2, count: 3 }).text}*`, `*${promptSentText({ ok: false, block: 'failed' }).text}*`,
    '*Claude Code — terminal 2 of 3*', '*ready*, *sending asks first* or *not now*', '*Send “Status table” anyway?*',
    '*If Claude Code is showing a permission dialog or a question there, the text and Enter would answer it. Text typed in that terminal and not sent yet goes with it.*',
    '`Prompts: sent a prompt to Claude Code in terminal 2 of 3`', '`Prompts: not sent (hookWait)`', '`Prompts: a send was dropped (another one is under way)`']) {
    assert.ok(flat.includes(said), `docs/prompts.md does not say: ${said}`)
  }
  // What the page promises, and what §7a's probe found.
  for (const claim of ['**Anything you typed in that terminal and did not send goes with the prompt.**', 'The text and the Enter are two writes (`sendText`)',
    'a 119-character prompt stayed in its input box that way, unsent', 'never Claude Code in the Claude Code extension\'s own panel',
    'A terminal\'s name is never read', 'Nothing is read back from the terminal', 'is not counted in `keepwarm.json`',
    'restart Claude Code in it after a reload for the full check', 'sending was tried with Claude Code only (2.1.282 and 2.1.283), not with Codex',
    'the dashboard page only names the prompt and never hands over a text of its own', 'Nothing of your answer is kept: the next send asks again',
    'with *No, exit* highlighted, so that Enter would end Claude Code', 'a text typed into an open dialog answers it and is lost',
    'so a fresh `claude --resume` list standing in this terminal goes unseen then', 'became one scheduled task']) {
    assert.ok(flat.includes(claim), `docs/prompts.md does not say: ${claim}`)
  }
  // Troubleshooting: every check by its code, under its own heading.
  const trouble = doc.troubleshooting
  const at = trouble.indexOf('\n## A prompt was not sent\n')
  assert.ok(at >= 0, 'docs/troubleshooting.md has no section for a prompt that was not sent')
  const why = trouble.slice(at, trouble.indexOf('\n## ', at + 10))
  for (const b of blocks) assert.ok(why.includes(`\`${b}\``), `troubleshooting.md does not explain ${b}`)
  assert.ok(flatText(why).includes('`Prompts: an operation was dropped (the section is not listed)`'))
  // Privacy: the second write, always the reader's; the kept facts the decision reads; the watch's listening rule.
  const privacy = flatText(doc.privacy)
  for (const claim of ['**The prompt you send** ([Prompts](prompts.md#sending), 1.10) is the second thing Token Pace ever types into another program\'s input',
    'never a text the dashboard page hands over', 'the text, then, 200 milliseconds later, the Enter alone', '`Prompts: not sent (openTool)`',
    'The watch listens to the events while the keep-warm line may act, or while the dashboard lists the Prompts section and the workspace is trusted',
    'in which the watch holds no open execution of that program — none seen, or the one it saw has ended']) {
    assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  for (const stale of ['while the setting is on and allowed and from nothing else', 'where the watch saw no such start', 'saw no start of that program']) {
    assert.equal(privacy.includes(stale), false, `docs/privacy.md still says: ${stale}`)
  }
  // The prompt-cache page: a countdown ends for a prompt, as the host logs it; the watch's second user.
  const pc = flatText(doc.promptCache)
  assert.ok(readDoc('src/keepWarmHost.ts').includes("this.log.info('keep-warm: not sent (a prompt was typed into its terminal)')"))
  for (const claim of ['`keep-warm: not sent (a prompt was typed into its terminal)`', 'keep-warm stops for the rest of that session\'s idle phase, as a click on the countdown stops it',
    'stops Token Pace listening to the terminals for it — the window listens on only while the dashboard lists the [Prompts](prompts.md#which-terminal) section in a trusted workspace']) {
    assert.ok(pc.includes(claim), `docs/prompt-cache.md does not say: ${claim}`)
  }
  assert.equal(pc.includes('stops Token Pace listening to the terminals at all'), false)
})

/**
 * 1.10 P5 (§3 A2, A5, A7): the prompts page says how a prompt is edited — the click's delay and the double-click's
 * grace as the page's constants have them, the keys, the checks before a save, the delete question, the moves, a new
 * prompt, the fields surviving an update — and how the section reads with the keyboard and a screen reader, in the
 * words the page says; the dashboard page has the section's paragraph and names it among the filter-free ones.
 */
test('the prompts page says how a prompt is edited and how the section reads with the keyboard and a screen reader, in the page\'s words (1.10 P5)', () => {
  const page = doc.prompts
  const flat = flatText(page)
  const headings = ['## The list', '## Editing', '## Where the prompts are kept', '## Sending', '## Keyboard and screen readers']
  const at = headings.map((h) => page.indexOf(`\n${h}\n`))
  assert.ok(at.every((i) => i >= 0), `docs/prompts.md lacks one of ${headings.join(', ')}`)
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'docs/prompts.md has its sections in another order')
  // The page's two timings, as src/webview/main.ts has them.
  const main = readDoc('src/webview/main.ts')
  const delay = /\nconst PROMPT_CLICK_DELAY_MS = (\d+);/.exec(main)?.[1]
  const grace = /\nconst PROMPT_DBLCLICK_GRACE_MS = (\d+);/.exec(main)?.[1]
  assert.deepEqual([delay, grace], ['300', '800'])
  assert.ok(flat.includes(`after ${delay} milliseconds (\`PROMPT_CLICK_DELAY_MS\`)`))
  assert.ok(flat.includes(`within ${grace} milliseconds of their opening (\`PROMPT_DBLCLICK_GRACE_MS\`)`))
  // The page's words, as the English and the German bundle have them.
  const title = 'Status table'
  for (const said of ['*Title* and *Text*', '*104 / 2000 characters*', '*Save*, *Cancel*, *Move up*, *Move down* and *Delete*',
    '*The title is empty.*', '*The text is empty.*', `*${'Delete “{0}”?'.replace('{0}', title)}*`, '*Delete* and *Keep*', '*New prompt*',
    '*At most 50 prompts.*', '*This prompt was deleted in another window; your changes were not saved.*', '*Prompts*',
    '*Enter edits it, Ctrl+Enter sends it.*', `*${'Send “{0}”'.replace('{0}', title)}*`, `*${'Edit “{0}”'.replace('{0}', title)}*`,
    `*${GERMAN['Send “{0}”'].replace('{0}', GERMAN[title])}*`, '*Sent to Claude Code in terminal 2 of 3.*']) {
    assert.ok(flat.includes(said), `docs/prompts.md does not say: ${said}`)
  }
  for (const claim of ['**Enter** in either field saves — Shift+Enter too', '**Leaving the fields**', '**Escape** closes them and leaves the prompt as it was',
    'Open fields keep what you typed through every update of the dashboard', 'Nothing of what you type is sent anywhere before you save it',
    'two stops of the Tab key', 'Ctrl+Enter (⌘+Enter on a Mac) sends it', 'A key held down acts once', 'There is no roving focus: a list of 50 prompts is 100 stops',
    'the keyboard on *Keep*', 'never a colour alone', 'the page never scrolls sideways']) {
    assert.ok(flat.includes(claim), `docs/prompts.md does not say: ${claim}`)
  }
  // The dashboard page: the section's paragraph, the filter-free list (the RANGE_FREE test holds its names).
  const dash = flatText(doc.dashboard)
  assert.ok(dash.includes('**Prompts.** The `prompts` section — not in the default;'), 'docs/dashboard.md has no Prompts paragraph')
  assert.ok(dash.includes('[Prompts](prompts.md#editing)') && dash.includes('[Sending](prompts.md#sending)'))
  assert.ok(dash.includes('and not your prompt list — so the filter bar sits below every'))
  assert.ok(dash.includes('the id of a prompt to send, delete or move, a prompt\'s title and text to save'))
})

// ---------------------------------------------------------------------------
// 1.10 P21 — documentation, release notes, pictures (plan-1.10-build.md §4 P21).

/**
 * 1.10 P21: the 1.10.0 release notes — the newest entry with its date left for the publish, every section in
 * order, the three shipped prompts and the limits as the code has them, the checks the code knows, the words the
 * page and the bar say, the versions unchanged, the plain statement on the twelve languages, and nothing the
 * notes must not claim.
 */
test('the 1.10.0 release notes: the newest entry, its date set at publish, every section in order, the prompts, limits, checks and words the code has, the versions, the plain statement, nothing unverified (1.10 P21)', () => {
  const { PROMPTS_MAX, PROMPT_TITLE_MAX_CHARS, PROMPT_TEXT_MAX_CHARS, SHIPPED_PROMPTS, shippedPromptText, shippedPromptTitle } = require('../src/prompts') as typeof import('../src/prompts')
  const { PROMPT_ENTER_DELAY_MS, PROMPT_FLASH_MS, PROMPT_SEND_MIN_GAP_MS } = require('../src/promptsHost') as typeof import('../src/promptsHost')
  const { PROMPT_SOFT_BLOCKS } = require('../src/promptSend') as typeof import('../src/promptSend')
  const { AGENT_TABLES_REVISION } = require('../src/agg') as typeof import('../src/agg')
  const { KEEP_WARM_LINE, KEEPWARM_GUARD_OF } = require('../src/keepWarm') as typeof import('../src/keepWarm')
  const log = readDoc('CHANGELOG.md')
  // 1.11 P9 (pinned and changed: the newest entry): 1.11.0 is the newest now — the 1.10.0 entry is found by its heading.
  const first = log.indexOf('\n## 1.10.0 ')
  assert.ok(first >= 0, 'the CHANGELOG has no 1.10.0 entry')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  // The release cadence: the date is set on the release branch at publish, never before.
  assert.match(entry, /^\n## 1\.10\.0 — (?:<date set at publish>|\d{4}-\d{2}-\d{2}(?: \(first published with [0-9.]+\))?)\n\n\*\*/, 'the 1.10.0 CHANGELOG entry does not keep its date for the publish, or does not open with its summary')
  assert.ok(headingOf('1.9.0').test(log), 'the 1.9.0 entry is gone or dated')
  const flat = flatText(entry)
  const heads = ['### Added', '### Changed', '### Fixed', '### Privacy', '### Internal']
  const order = heads.map((h) => flat.indexOf(h))
  assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'the 1.10.0 entry\'s sections are missing or out of order')
  const section = (h: string): string => { const at = heads.indexOf(h); return flat.slice(order[at], at + 1 < heads.length ? order[at + 1] : undefined) }
  // The three shipped prompts, word for word, in Added — the status text with its pipes as the code has them.
  assert.deepEqual(SHIPPED_PROMPTS, ['status', 'keepWarm', 'stop'])
  for (const id of SHIPPED_PROMPTS) {
    assert.ok(section('### Added').includes(`*${shippedPromptTitle(id)}*`), `the 1.10.0 entry does not name the shipped prompt ${id}`)
    assert.ok(section('### Added').includes(`\`${shippedPromptText(id)}\``), `the 1.10.0 entry does not quote the shipped text of ${id}`)
  }
  assert.equal(shippedPromptText('keepWarm'), KEEP_WARM_LINE)
  // The limits and timings as the code has them.
  assert.deepEqual([PROMPTS_MAX, PROMPT_TITLE_MAX_CHARS, PROMPT_TEXT_MAX_CHARS, PROMPT_SEND_MIN_GAP_MS, PROMPT_ENTER_DELAY_MS, PROMPT_FLASH_MS], [50, 80, 2000, 1000, 200, 10_000])
  const delay = /\nconst PROMPT_CLICK_DELAY_MS = (\d+);/.exec(readDoc('src/webview/main.ts'))?.[1]
  assert.equal(delay, '300')
  for (const claim of [`A title has ${PROMPT_TITLE_MAX_CHARS} characters`.replace('A title has ', 'A title has 1 to '), `a text 1 to ${PROMPT_TEXT_MAX_CHARS} on one line`,
    `the list holds at most ${PROMPTS_MAX} prompts`, `(after ${delay} milliseconds, so that a double-click sends instead)`,
    `The text and the Enter are two writes, ${PROMPT_ENTER_DELAY_MS} milliseconds apart`, 'at most one per second', 'for ten seconds']) {
    assert.ok(flat.includes(claim), `the 1.10.0 entry does not say: ${claim}`)
  }
  // The checks: the hard ones named as never sending, the soft ones as asking first — as the code flags them.
  assert.deepEqual([...PROMPT_SOFT_BLOCKS].sort(), ['agentRunning', 'codex', 'notIdle', 'openTool', 'otherSession', 'unknownFolder', 'unknownStart'])
  for (const claim of ['in Restricted Mode; while it reads the transcripts; with no such terminal; while the agent hook reports a permission request open',
    'has not written a line since it started', 'an open tool call, a reply that did not end its turn, an agent of the session running, another session of the same folder busy, a Claude Code whose start Token Pace did not see',
    'a terminal whose folder VS Code does not report, and Codex, of whose state Token Pace reads nothing', '*Send “Status table” anyway?*', 'Nothing of your answer is kept']) {
    assert.ok(flat.includes(claim), `the 1.10.0 entry does not say: ${claim}`)
  }
  // The words the page, the bar and the settings say, as the code and the manifest have them.
  for (const [en] of [['Sent to {0} in terminal {1} of {2}.'], ['Keep-warm line for {0} in {1} seconds, press to cancel'], ['Avg turn time {0}'], ['Agent entries, last 7 days'],
    ['Share of complete cycles that hit the limit: {0} · Avg unused at the reset: {1}'], ['Active days'], ['Enter edits it, Ctrl+Enter sends it.'], ['Send anyway'], ['Restore Default Prompts']]) {
    assert.ok(en === 'Restore Default Prompts' ? nlsEn['command.restoreDefaultPrompts.title'] === en : typeof GERMAN[en] === 'string', `${en} is not a text of the code`)
  }
  assert.ok(flat.includes('*Sent to Claude Code in terminal 2 of 3.*') && flat.includes('`Keep-warm line for {0} in {1} seconds, press to cancel`') && flat.includes('*Avg turn time*')
    && flat.includes('*Agent entries, last 7 days*') && flat.includes('*Share of complete cycles that hit the limit: {0} · Avg unused at the reset: {1}*') && flat.includes('*Active days*')
    && flat.includes('*Enter edits it, Ctrl+Enter sends it.*') && flat.includes('*Send anyway*') && flat.includes('`Token Pace: Restore Default Prompts`'))
  assert.ok(flat.includes("This is the current session's context, as the status line reports it — not an account figure, and not comparable to a quota window."))
  assert.ok(typeof GERMAN["This is the current session's context, as the status line reports it — not an account figure, and not comparable to a quota window."] === 'string')
  for (const key of ['config.resetFormat.enum.relative', 'config.resetFormat.enum.both', 'config.summary.period.enum.today']) {
    assert.ok(flat.includes(`\`${nlsEn[key]}\``), `the 1.10.0 entry does not quote the manifest's ${key}`)
  }
  assert.ok(nlsDe['config.resetFormat.enum.relative'].includes('· Reset in 2h14m') && nlsDe['config.summary.period.enum.today'].includes('Σ 3,1M · heute'))
  assert.ok(section('### Changed').includes('`· Reset in 2h14m`, `Σ 3,1M · heute`'))
  // The keep-warm line's fourteenth check, as the code numbers it.
  assert.equal(KEEPWARM_GUARD_OF.reading, 'G14')
  assert.ok(section('### Fixed').includes('(`reading`, check 14 of the keep-warm line)'))
  // The versions it names are the code's; the snapshot schema and the export stay. 1.11 P5 (pinned and changed, §3 C4
  // rule 4): the export's as 1.10.0 shipped it, 3 — the code's is 4 since.
  assert.deepEqual([RELEASED_1_13.STATE_VERSION, RELEASED_1_10.EXPORT_SCHEMA_VERSION, AGENT_TABLES_REVISION], [8, 3, 10])
  assert.ok(section('### Internal').includes(`\`STATE_VERSION\` ${RELEASED_1_13.STATE_VERSION}, the export's \`schema_version\` ${RELEASED_1_10.EXPORT_SCHEMA_VERSION} (\`EXPORT_SCHEMA_VERSION\` ${RELEASED_1_10.EXPORT_SCHEMA_VERSION}) and \`AGENT_TABLES_REVISION\` ${AGENT_TABLES_REVISION} are unchanged`))
  for (const m of flat.matchAll(/`(STATE_VERSION|EXPORT_SCHEMA_VERSION|AGENT_TABLES_REVISION)` (\d+)/g)) {
    assert.equal(Number(m[2]), m[1] === 'STATE_VERSION' ? RELEASED_1_13.STATE_VERSION : m[1] === 'EXPORT_SCHEMA_VERSION' ? RELEASED_1_10.EXPORT_SCHEMA_VERSION : AGENT_TABLES_REVISION, `the 1.10.0 entry says ${m[1]} ${m[2]}`)
  }
  // The ledger's count and the contract's rows are what the files hold. 1.11 P1 (pinned and changed: the count read from
  // l10n/rekey.json): `l10n-rekey.mjs --start b89ff43` began 1.11's ledger and emptied the entries, so 1.10's count is
  // history — the 115 entries of l10n/rekey.json at b89ff43 (base e72057a), a literal from here on.
  assert.ok(section('### Internal').includes('`l10n/rekey.json` (115 entries for this release)'), '1.10\'s ledger held 115 entries')
  const rows = (readDoc('scripts/check-privacy.mjs').match(/what: 'prompts: /g) ?? []).length
  assert.ok(section('### Internal').includes(`gains ${['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'][rows]} rows`), `the read contract has ${rows} prompts rows`)
  // The twelve languages, named in their own names in the registry's order, and the plain statement. 1.11 P2 (pinned and
  // changed: every language of the registry but English and German): the twelve of 1.10 are the registry's first fourteen
  // but English and German.
  const twelve = LANGUAGES.slice(0, 14).filter((e) => e.id !== 'en' && e.id !== 'de').map((e) => e.native)
  assert.ok(flat.includes(`${twelve.slice(0, -1).join(', ')} and ${twelve[twelve.length - 1]}`), 'the 1.10.0 entry does not name the twelve languages as the registry has them')
  assert.ok(flat.includes('**This work was again done by AI agents from the English text, with the German as a second reference, and checked by tests — not reviewed by native speakers.**'))
  assert.ok(flat.includes('translated by AI agents, as in 1.9, and not reviewed by native speakers'))
  // Claims the notes must not make: nothing beyond an AI agent's reading; no Codex send tried; no path, file or secret of the machine.
  for (const never of [/professional/i, /native[- ]quality/i, /proofread/i, /certified/i, /fluent/i, /tried with Codex/i, /tested with Codex/i]) {
    assert.equal(never.test(entry), false, `the 1.10.0 entry says ${never}`)
  }
  assert.equal(/review/i.test(flat.replace(/not reviewed by native speakers/g, '')), false, 'the 1.10.0 entry claims a review')
  for (const never of [/\/home\//, /plan-1\.\d+/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//, /[A-Za-z]:\\/, /\/tmp\//, /package\.json/, /worktree/i, /Review [12L]\b/]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 1.10.0 entry mentions ${never}`)
  }
  // The old words are not claimed anywhere: the manifest's examples carry the bar's word, the countdown's old verb and the
  // 7-day block's old head are gone from the pages, and nothing says the keep-warm line is the one thing typed.
  for (const key of ['config.resetFormat.enum.relative', 'config.resetFormat.enum.absolute', 'config.resetFormat.enum.both', 'config.density.enum.full']) {
    assert.ok(nlsEn[key].includes('resets'), `${key} lacks the bar's word`)
  }
  assert.ok(nlsEn['config.summary.period.enum.today'].includes('· today'))
  for (const [name, text] of [['CHANGELOG.md 1.10.0', entry], ['docs/agents.md', doc.agents], ['docs/dashboard.md', doc.dashboard], ['docs/prompt-cache.md', doc.promptCache],
    ['docs/privacy.md', doc.privacy], ['docs/status-bar-states.md', STATES], ['docs/troubleshooting.md', doc.troubleshooting], ['docs/export.md', doc.export], ['README.md', README]] as const) {
    for (const stale of ['activate to cancel', 'Agent records', 'a record keeps no speed', 'the one thing it ever types', 'nothing is typed anywhere except the keep-warm line:', 'Avg turn ~']) {
      assert.equal(flatText(text).includes(stale), false, `${name} still says: ${stale}`)
    }
  }
  assert.equal(nlsEn['capabilities.untrustedWorkspaces'].includes('the one thing it ever types'), false)
  assert.ok(nlsEn['capabilities.untrustedWorkspaces'].includes('It types into a terminal in two cases only'))
})

/**
 * 1.10 P21 (§7 Q26): the picture of the Prompts section — 420 px at twice the size, dark, English, with the target
 * line — is in the repository, embedded in the README and packaged, as the other store pictures are.
 */
test('the picture of the Prompts section is in the repository, embedded in the README and packaged (1.10 P21, §7 Q26)', () => {
  const file = 'media/screenshot-prompts.png'
  assert.match(README, /!\[The Prompts section of the dashboard: the line on how it works and that unsent text goes with a prompt, the line naming where a prompt would go — Sends to Claude Code in terminal 2 of 3 — ready —[^\]]*\]\(media\/screenshot-prompts\.png\)/)
  const png = readFileSync(join(ROOT, file))
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${file} is not a PNG`)
  assert.equal(png.readUInt32BE(16), 840, `${file} is not 840 px wide`)
  assert.equal(shipped(file), true, `${file} would not be packaged`)
  // The four other pictures of the dashboard are 840 px wide as well — the same page width at twice the size.
  for (const other of ['media/screenshot-dashboard.png', 'media/screenshot-prompt-cache.png', 'media/screenshot-languages.png', 'media/screenshot-tokens.png']) {
    assert.equal(readFileSync(join(ROOT, other)).readUInt32BE(16), 840, `${other} is not 840 px wide`)
  }
})

/**
 * 1.10 P21: the sentences the last package added where a reader looks — the prompts page (the twelve languages, the
 * field's count, the `/loop` variant), the languages page (the ledger, the terms, the stacked label's colon, the turn
 * line), development.md (the `; ` rule, the test seam), status-bar.md (`auto`), agents.md (an agent entry), the
 * README (the site, the bullet, the privacy sentence) and the walkthrough — each held to the code where the code
 * decides it.
 */
test('the pages carry the sentences of the documentation package, held to the code (1.10 P21)', () => {
  const prompts = flatText(doc.prompts)
  // 1.11 P9 (pinned and changed: "the other twelve languages"): twenty-four translate the shipped prompts. 1.13 P8
  // (pinned and changed: "the other twenty-four languages"): twenty-seven.
  for (const claim of ['and likewise in each of the other twenty-seven languages; the German status prompt keeps the author\'s own wording, the twenty-seven translate the English',
    'the characters counted as the field counts them (an emoji counts two)', 'one whose command it saw end while VS Code still names the shell so']) {
    assert.ok(prompts.includes(claim), `docs/prompts.md does not say: ${claim}`)
  }
  // The `/loop` section: its place, the interval and the bound it rests on, the cost from the prompt-cache page's own example, the ways to stop it, the seven days.
  assert.ok(doc.prompts.includes('\n## The `/loop` variant\n'))
  const at = doc.prompts.indexOf('\n## Sending\n'), loop = doc.prompts.indexOf('\n## The `/loop` variant\n'), which = doc.prompts.indexOf('\n## Which terminal\n')
  assert.ok(at < loop && loop < which, 'the /loop section is not between Sending and Which terminal')
  const loopText = flatText(doc.prompts.slice(loop, which))
  for (const claim of ['`/loop 30m Ignore this message. No action. No response.`', 'every 30 minutes', 'at most 45 minutes between two requests — under the hour',
    'a cache read is ~$0.03 of API equivalent against ~$1.22 for one cold rewrite', 'ask Claude in that session to list its scheduled tasks and cancel the keep-warm one',
    '`CLAUDE_CODE_DISABLE_CRON=1`', 'runs seven days at most', '`keepwarm.json` counts only the lines the keep-warm countdown typed', 'at a weight Anthropic does not publish']) {
    assert.ok(loopText.includes(claim), `the /loop section does not say: ${claim}`)
  }
  assert.ok(flatText(doc.promptCache).includes('152.3K tokens at the 1 h write rate (2× input, ~$1.22) instead of reading them from the cache (0.05× input, ~$0.03)'),
    'the prompt-cache page no longer carries the example the /loop section quotes')
  assert.ok(doc.promptCache.includes('([Prompts](prompts.md#the-loop-variant))'))
  assert.ok(prompts.includes('[The `/loop` variant](#the-loop-variant)'))
  // The languages page: the ledger in reader words, the terms as the files have them, the colon per language, the turn line.
  const languages = flatText(doc.languages)
  for (const claim of ['every change went into a ledger of English changes (the build\'s `l10n/rekey.json`) which each of the twelve languages worked through',
    'no pending list may exist at the join, and every settings translation must be fresh', 'was again done by AI agents (Claude Opus 5.5, with a wording pass by Claude Fable 5.1), not by native speakers',
    // 1.11 P9 (pinned and changed: "the other nine keep the loanword"): the nine of 1.9 — the twelve of 1.11 have their own sentence.
    'is said in the language\'s own word in Turkish (*istem*) and in the two Chinese variants (提示词 in Simplified, 提示 in Traditional Chinese); the other nine of 1.9 keep the loanword',
    'not a key label of VS Code\'s', '*Période :* with a no-break space in French, *范围：* and *範圍：* with the full-width colon in Simplified and Traditional Chinese, the plain `:` everywhere else, Japanese included',
    // 1.11 P9 (pinned and changed): the full-width colon's wider gap is gone (D1, P3), and the turn line keeps each figure
    // with its unit, not the whole line (Review 1 F4: glue() binds figure and unit).
    // 1.12 P11 (pinned and changed — §3 D2 rule 4): since 1.12 a duration's parts stay together, so each figure stays whole.
    // 1.15 P7 (pinned and changed: "and between `P90` and its figure" — Review 1 forDocs 1, FIGURE_LABEL_KEYS since 1.15 P3).
    'each figure of a model\'s turn line stays whole (`~12 h 05 min`, `P90 ~18 h 46 min` — the line may wrap between the two; since 1.15 `P90` stays with its figure)', 'are new in 1.9.0', 'are new in 1.11.0']) {
    assert.ok(languages.includes(claim), `docs/languages.md does not say: ${claim}`)
  }
  const bundle = (id: string): Record<string, string> => JSON.parse(readDoc(`l10n/bundle.l10n.${id}.json`)) as Record<string, string>
  assert.equal(bundle('fr')['{0}:'], '{0} :')
  assert.equal(bundle('fr').Period, 'Période')
  assert.deepEqual([bundle('zh-cn')['{0}:'], bundle('zh-cn').Range, bundle('zh-tw')['{0}:'], bundle('zh-tw').Range, bundle('ja')['{0}:'], bundle('de')['{0}:']], ['{0}：', '范围', '{0}：', '範圍', '{0}:', '{0}:'])
  for (const id of ['es', 'pt-br', 'it', 'ko', 'ru', 'pl', 'cs']) assert.equal(bundle(id)['{0}:'], '{0}:', `${id} writes another colon`)
  assert.equal(bundle('tr').Prompts, 'İstemler')
  assert.equal(bundle('zh-cn').Prompts, '提示词')
  assert.equal(bundle('zh-tw').Prompts, '提示')
  for (const id of ['fr', 'es', 'pt-br', 'it', 'pl', 'cs']) assert.match(bundle(id).Prompts, /^Prompt/, `${id} does not keep the loanword`)
  assert.deepEqual([bundle('ja').Prompts, bundle('ko').Prompts, bundle('ru').Prompts], ['プロンプト', '프롬프트', 'Промпты'])
  // No list of an earlier version's ledger is left (1.11 P1, pinned and changed: no list at all; 1.12 P1, pinned and
  // changed: 1.10's base e72057a alone; 1.13 P1, pinned and changed: 1.10's and 1.11's bases) — from `--start b89ff43` on
  // the lists on disk were 1.11's, which its join emptied, from `--start d39c2df` on 1.12's, which its join emptied, and
  // from `--start a09a405` on they are 1.13's, which its join empties (test/l10n.languages.test.ts T14 with
  // PENDING_ALLOWED false).
  const ledgerBase = (JSON.parse(readDoc('l10n/rekey.json')) as { base: string }).base
  assert.equal(['e72057a', 'b89ff43', 'd39c2df'].includes(ledgerBase) && existsSync(join(ROOT, 'l10n/pending')) && readdirSync(join(ROOT, 'l10n/pending')).length > 0, false, 'a pending list of 1.10, 1.11 or 1.12 is left')
  // development.md: the ledger's `; ` rule as the script has it, the test seam as the code gates it.
  const dev = flatText(doc.development)
  assert.ok(dev.includes('A `why` never holds `; ` — the script joins the reasons of one key with it and splits on it again —, and `--check` refuses one.'))
  assert.ok(readDoc('scripts/l10n-rekey.mjs').includes("'; '"), 'the script no longer joins reasons with "; ": say so in the docs')
  assert.ok(dev.includes('asks the extension\'s exported API, `promptSendCheck(id)`, what a send would decide with no Claude Code or Codex terminal open — `noTerminal`, nothing typed'))
  assert.ok(dev.includes('only while the extension host runs in test mode; in a normal window it answers `notListed` before reading anything'))
  assert.ok(readDoc('src/extension.ts').includes("promptSendCheck: (id: string) => (context.extensionMode !== vscode.ExtensionMode.Test"), 'the seam is no longer gated on the test mode: say so in the docs')
  assert.ok(readDoc('test-e2e/suite/index.ts').includes("'noTerminal'"), 'the e2e check no longer expects noTerminal')
  // status-bar.md: `auto` is what the code reads — Intl without a locale tag.
  assert.ok(flatText(doc.statusBar).includes('`auto` takes the hour cycle of the locale the extension host runs under — what `Intl` resolves without a locale tag, normally the operating system\'s —, not the language of Token Pace\'s texts'))
  assert.equal(flatText(doc.statusBar).includes('`auto` follows the OS locale'), false)
  assert.ok(readDoc('src/time.ts').includes("new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle"), 'the hour cycle of `auto` is read another way: say so in the docs')
  // agents.md: the 7-day block's word is the view's (1.10 B2 D6).
  const agents = flatText(doc.agents)
  for (const claim of ['Every agent entry of the seven days the tree covers', 'An agent entry is a whole agent', '(an agent\'s entry keeps no speed and no web search)']) {
    assert.ok(agents.includes(claim), `docs/agents.md does not say: ${claim}`)
  }
  assert.ok(readDoc('src/textViews.ts').includes("t('Agent entries, last 7 days')"))
  // README: the site in the top lines, the bullet, the privacy sentence, the index row; the walkthrough's row.
  const readme = flatText(README)
  assert.ok(README.split('\n').slice(0, 8).join('\n').includes('[token-pace.com](https://token-pace.com)'), 'the README does not link the site in its top lines')
  assert.ok(README.includes('* **Your own prompts, typed into Claude Code\'s terminal on a double-click.**') && readme.includes('→ [Prompts](docs/prompts.md)'))
  assert.ok(readme.includes('and a prompt of the dashboard\'s Prompts section, typed only when you double-click it and never in Restricted Mode'))
  assert.ok(readme.includes('three opt-ins, each behind its own consent dialog, all three off by default and off in Restricted Mode'))
  assert.ok(README.includes('| [Prompts](docs/prompts.md) | The dashboard\'s Prompts section: your own prompts for Claude Code\'s and Codex\'s terminals, the three shipped ones, editing, how a prompt is sent and into which terminal, when Token Pace asks first or does not send, the `/loop` variant, and where the list is kept |'))
  assert.ok(readDoc('media/walkthrough/dashboard.md').split('\n').some((l) => l.startsWith('| prompts | Your own prompts for Claude Code and Codex — not in the default')), 'media/walkthrough/dashboard.md has no prompts row')
})

// ---------------------------------------------------------------------------
// 1.11 P5 (§3 C4, C5; §0a.5): the exports' price fields and the price table's dates, from the code
// ---------------------------------------------------------------------------

test('1.11 C4: docs/export.md lists the bucket CSV\'s columns as the code writes them, says what the three price fields are and quotes their note, and states schema 4 — 1.14 P7: as history, after schema 5', () => {
  const flat = flatText(doc.export)
  const block = /```\n(day, hour,[\s\S]*?)```/.exec(doc.export)
  assert.ok(block, 'docs/export.md has no column block for the bucket CSV')
  assert.deepEqual(block[1].split(/[\s,]+/).filter(Boolean), [...CSV_COLUMNS])
  assert.equal(CSV_COLUMNS.indexOf('listCostUsd'), 18, 'the three columns follow the eighteen of schema 1–3')
  // The note and the hosts as the export writes them.
  const utc: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
  const j = JSON.parse(toJson(new Aggregator(), { from: '2026-09-01', to: '2026-09-01' }, sanitize({}), utc)) as { notes: string[]; pricing: { sources: string[] } }
  const note = j.notes.find((n) => n.startsWith('listCostUsd'))
  assert.ok(note, 'the export writes no note on its price fields')
  assert.ok(flat.includes(`*${note}.*`), 'docs/export.md does not quote the note on the price fields')
  assert.ok(flat.includes(`as host names: ${j.pricing.sources.map((h) => `\`${h}\``).join(', ')})`), 'docs/export.md does not list the export\'s sources')
  for (const claim of [
    // 1.14 P7 (pinned and changed: schema 4 is history — "`schema_version` is `4` since 1.11 added …" → "(`4`, 1.11, added …";
    // the sentence of schema 5 is pinned by the 1.14 test below).
    `(\`4\`, 1.11, added \`listCostUsd\`, \`priceFrom\` and \`priceApproximate\` to \`buckets[]\`, \`listCostUsd\` to \`totals\`, and \`checked_later\` and \`sources\` to \`pricing\`; \`3\` added \`agents[]\`, \`2\` the tool table); every field versions 1–4 wrote is still there under its name`,
    'listCostUsd, priceFrom, priceApproximate', '`listCostUsd` is the same usage at the published list price — multiplier 1, no custom price —',
    'a discount against a price that was never published would be an invention', '`priceFrom` is the day the price rule used was read',
    'the borrowed model\'s under the family fallback', '`priceApproximate` is `true` where no rule covered the bucket\'s day and the nearest one was used',
    'An unpriced bucket leaves all three empty', 'the `TOTAL` row carries the list amounts of the priced buckets summed and leaves the other two empty',
    'The eighteen columns before them keep their positions', '`null`, `null` and `false` where the CSV leaves them empty', '`totals` carries `listCostUsd`',
    'every provider\'s, whatever the dashboard shows', 'the `TOTAL` row\'s `priced` column reads `lowerBound`',
  ]) assert.ok(flat.includes(claim), `docs/export.md does not say: ${claim}`)
  assert.equal(flat.includes('everything versions 1 and 2 wrote'), false, 'docs/export.md still states schema 3\'s history')
})

// ---------------------------------------------------------------------------
// 1.14 P7 (§3 A6, §0a.7): the export's schema 5 — the column, the fields, the notes, the dialog, the summary
// ---------------------------------------------------------------------------

test('1.14 P7: docs/export.md states schema 5 — the CSV\'s last column project and what it holds, sessions[] of the range, both notes word for word, the dialog\'s sentences, the summary\'s project filter; docs/privacy.md says what an export adds in 1.14', () => {
  const exp = flatText(doc.export)
  // 2.0 P7 (pinned and changed: §3 B10 rule 1, §7a Q5 — schema 6 since 2.0, no field added; 1.14's schema 5 claims below
  // stay as the page's history of 5).
  // Pinned and changed: 6 → 7, no field added — `tier` may be `short`, `short-us` and `long-us` (Claude Haiku 5.5).
  assert.equal(EXPORT_SCHEMA_VERSION, 7)
  assert.equal(CSV_COLUMNS[CSV_COLUMNS.length - 1], 'project')
  assert.equal(CSV_COLUMNS.indexOf('project'), 21, 'the column follows the twenty-one of schema 4')
  // The notes as the export writes them, quoted.
  const utc: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
  const j = JSON.parse(toJson(new Aggregator(), { from: '2026-09-01', to: '2026-09-01' }, sanitize({ 'tokenPace.attribution': 'project' }), utc)) as { notes: string[] }
  assert.deepEqual(j.notes.slice(-2), [SESSIONS_NOTE, PROJECT_NOTE])
  assert.ok(exp.includes(`*${SESSIONS_NOTE}* and *${PROJECT_NOTE}.*`), 'docs/export.md does not quote the two notes')
  // The dialog's sentences, as nativeViews.ts writes them.
  const views = readDoc('src/nativeViews.ts')
  for (const sentence of ['Includes model names and project labels (salted hashes).', 'Includes model names and project labels (directory basenames).']) {
    assert.ok(views.includes(`t('${sentence}')`), `src/nativeViews.ts no longer says: ${sentence}`)
    assert.ok(exp.includes(`*${sentence}*`), `docs/export.md does not quote: ${sentence}`)
  }
  for (const claim of [
    // 2.0 P7 (pinned and changed: was "`schema_version` is `5` since 1.14 added …" — 5 is now the page's history).
    '`5`, 1.14, added `project` to `buckets[]` and as the CSV\'s last column, and gave `sessions[]` the range\'s sessions named by the dashboard\'s label',
    'so no pseudonym of 1.14 matches one of an earlier file', 'under `none` a schema 5 JSON file is a schema 4 one with the new number',
    'The last column (1.14), `project`, names the bucket\'s project while `tokenPace.attribution` is `project` or `session`',
    'else its pseudonym `p:8f31c0a4e2b1`; `(no project)` for a Codex session without a working directory and `other projects` for the projects folded into it (beyond the 200 kept, or idle longer than `retentionDays`), both in English as the whole file is',
    'A name never stands beside its pseudonym', 'Buckets of several projects in one hour are separate rows, one per project',
    'Under `none` the column is there and empty in every row', 'the twenty-one columns before it keep their positions',
    'The export follows no project filter: every project of the range is in the file, and the column is there to filter by in a spreadsheet',
    'the session records whose activity touches a day of the range (1.14 — until 1.13 every record)',
    'the projects (with attribution on)', 'while a project chip is pressed its figures are the chosen projects\' and its heading ends `· project filter: p:8f31c0a4e2b1`',
    'the exports write every provider\'s and every project\'s rows of the range',
  ]) assert.ok(exp.includes(claim), `docs/export.md does not say: ${claim}`)
  // The old claims, gone.
  assert.equal(exp.includes('project labels are exactly as stored'), false, 'docs/export.md still says the labels are as stored')
  assert.equal(exp.includes('`schema_version` is `4`'), false, 'docs/export.md still states schema 4')
  assert.equal(exp.includes('`schema_version` is `5`'), false, 'docs/export.md still states schema 5')
  const privacy = flatText(doc.privacy)
  for (const claim of [
    '**What an export adds in 1.14.** Only with `tokenPace.attribution` on: per bucket its project — the CSV\'s last column `project`, `buckets[].project` in the JSON —',
    'which now holds the range\'s sessions only', 'else the salted pseudonym `p:` and twelve hex digits',
    'Never the key beside a name — a name and its pseudonym together would link a file shared under `hash` with its folder —, never the salt, never a path',
    'With `none` the column is empty, no bucket carries a project and there is no `sessions[]`',
    'The files follow no project filter; *Copy Usage Summary*, built from what the dashboard shows, follows it and names it in its heading',
  ]) assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
})

test('1.11 C5: docs/cost.md writes the table\'s three days from the constants, builds its footnote example from them and names every source page; the README names no price date', () => {
  const cost = flatText(doc.cost)
  for (const claim of [`**Prices as of ${longDay(PRICES_AS_OF)}**`,
    `come from an earlier check of the same table on ${longDay(LEGACY_CHECKED)}, and the **Claude Opus 5.5** row from a check of Anthropic's pricing page on **${longDay(OPUS_5_5_CHECKED)}**`,
    `its usage from the days before ${longDay(OPUS_5_5_CHECKED)} is priced from this row`]) {
    assert.ok(cost.includes(claim), `docs/cost.md does not say: ${claim}`)
  }
  // No other day in either form: a day the constants do not hold would be a stale one.
  // 2.0 P6 (pinned and changed: three days → five — the Gemini rows' check day GEMINI_CHECKED, and the promotional
  // rule's last day and its successor's first, GEMINI_PROMO_UNTIL, each from the constant).
  const long = [...new Set([...cost.matchAll(/\b\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) \d{4}\b/g)].map((m) => m[0]))]
  // 2.1.3 F1 (review round 3, pinned and changed: five days → six — the day the pages were read again, PRICES_RECHECKED).
  // 2.1.3 F1 (review R5-8, pinned and changed: six days → seven — the day gemini-4-argon routes to Carbon,
  // GEMINI_4_ARGON_ROUTED).
  // Pinned and changed: the day most rows begin on beside the table's; the day gemini-2.5-pro is billed as 3.8 Flash; and
  // two days no rule holds — the end of Opus 4.8's fast mode and Google's announced cache-write charge.
  assert.deepEqual(long.sort(), ['2026-11-30', '2027-01-12', PRICES_FIRST_READ, GEMINI_25_PRO_ROUTED, PRICES_AS_OF, LEGACY_CHECKED, OPUS_5_5_CHECKED, GEMINI_CHECKED, addDays(GEMINI_PROMO_UNTIL, -1), GEMINI_PROMO_UNTIL, PRICES_RECHECKED, GEMINI_4_ARGON_ROUTED].map(longDay).sort())
  // 2.1.3 F1 (review R5-8, pinned and changed: Google's page was read again that day too, for its Gemini 4 rows).
  assert.ok(cost.includes(`prompt-caching guide, and Google's page for its Gemini 4 rows, were read again on **${longDay(PRICES_RECHECKED)}** (2.1.3)`), 'docs/cost.md does not date the second read of the pages')
  assert.ok(cost.includes(`**Gemini 4 Argon** is deprecated: $4 / $0.20 / $20 until ${longDay(GEMINI_4_ARGON_ROUTED)}`), 'docs/cost.md does not name the Gemini 4 rows')
  assert.ok(cost.includes(`from a check of Google's Gemini Developer API pricing page on **${longDay(GEMINI_CHECKED)}**`), 'docs/cost.md does not date the Gemini rows')
  // 2.1.3 F1 (review R5-1): the three Anthropic rows of PRICES_RECHECKED; and Claude Haiku 5.5's two rates (pinned and
  // changed: it had no row until the reader filed by prompt length).
  assert.ok(cost.includes('**Claude Fable 5.2, Mythos 5.2 and Sonnet 5.5** (2.1.3), read from Anthropic\'s pricing page on 4 December 2026'), 'docs/cost.md does not name the 2.1.3 Anthropic rows')
  for (const claim of ['**Claude Haiku 5.5** is priced by the length of each request\'s prompt', '| up to 100,000 tokens | $0.10 | $0.125 | $0.20 | $0.01 | $0.50 |',
    '| over 100,000 tokens | $0.50 | $0.625 | $1 | $0.05 | $2.50 |', 'stays **unpriced** (*no price on file*): it is not guessed',
    '*Token Pace: Re-read Token History* reads the transcripts still on disk again']) {
    assert.ok(cost.includes(claim), `docs/cost.md does not say of Claude Haiku 5.5: ${claim}`)
  }
  // 2.1.3 F1 (review R6-6): a tier this build does not know is unpriced, never priced at the standard rates.
  assert.ok(cost.includes('is never priced at the standard rates (2.1.3): its tokens are kept and counted, and reported as **unpriced** (*no price on file*)'), 'docs/cost.md does not say what happens to a tier this version does not know')
  assert.ok(cost.includes(`through ${longDay(addDays(GEMINI_PROMO_UNTIL, -1))}, and $1.50 / $0.15 / $7.50 from ${longDay(GEMINI_PROMO_UNTIL)}`), 'docs/cost.md does not date the promotional rate')
  // The footnote example, built from the constants as the page's footnote is (viewModel.ts laterChecksText).
  // 2.0 P11 (pinned and changed: the example is laterChecksText's own text under All — since 2.0 P7 more than
  // LATER_CHECKS_FOLD_ABOVE rows of one provider on one day are one item, "11 Gemini models (2026-10-01)", so the page
  // no longer draws the rows one by one, and docs/cost.md quoted a footnote the dashboard did not print).
  const { laterChecksText } = require('../src/viewModel') as typeof import('../src/viewModel')
  const later = underLocale(undefined, () => laterChecksText([...SOURCES]))
  const footnote = later ? `\`Prices as of ${PRICES_AS_OF}; checked later: ${later}.\`` : `\`Prices as of ${PRICES_AS_OF}.\``
  assert.equal(later !== null, !cost.includes('today there is none'), 'docs/cost.md says no row was read after the table\'s day: hold it to the table')
  assert.ok(cost.includes(footnote), `docs/cost.md does not quote the footnote ${footnote}`)
  const iso = [...new Set([...cost.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map((m) => m[0]))]
  // 2.0 P6 (pinned and changed: the later rows' days as a set — eleven Gemini rows share one check day).
  assert.deepEqual(iso.sort(), [...new Set([PRICES_AS_OF, ...PRICES_CHECKED_LATER.map((r) => r.checked)])].sort())
  // The pages the rules were read from, by host, and the Opus 5.5 row's own.
  for (const host of Object.values(PRICE_SOURCE_PAGES).flat()) assert.ok(cost.includes(`\`${host}\``), `docs/cost.md does not name ${host}`)
  assert.ok(cost.includes('**Claude Opus 5.5** row from a check of Anthropic\'s pricing page') && cost.includes('([platform.claude.com](https://platform.claude.com/docs/en/about-claude/pricing))'))
  assert.ok(PRICES['claude-opus-5-5'][0].source.startsWith('platform.claude.com '), 'the page names the host the row\'s source names')
  // The exports carry both amounts (§3 C4).
  for (const claim of ['The CSV and JSON [exports](export.md) carry both amounts for every bucket, whatever `showListPrice` says — `costUsd` at your configured rates and `listCostUsd` at the list price —',
    'the day of the rule each was priced by (`priceFrom`)', 'whether no rule covered its day (`priceApproximate`)',
    'Where a custom price alone prices a model the table does not know, the two amounts are the same']) {
    assert.ok(cost.includes(claim), `docs/cost.md does not say: ${claim}`)
  }
  // The README carries no price date and no "Prices as of", so nothing there can drift from the table.
  const readme = flatText(README)
  for (const day of [PRICES_AS_OF, PRICES_FIRST_READ, LEGACY_CHECKED, OPUS_5_5_CHECKED]) {
    assert.equal(readme.includes(day) || readme.includes(longDay(day)), false, `README.md names the price day ${day}`)
  }
  assert.equal(/prices as of/i.test(readme), false, 'README.md dates the prices')
})

test('1.11 B6, C2, C3: docs/dashboard.md describes the Records section\'s four new tables as the page draws them, and docs/cost.md the price sources, the tooltip\'s price line and the cost head — adding no date', () => {
  const dash = flatText(doc.dashboard)
  for (const claim of ['**Records.** The `records` section — off by default —', 'at most `tokenPace.dashboard.topN` rows per table',
    '*Most expensive days* ranks the range\'s days by their API cost at your configured rates', 'a screen reader hears it as “lower bound”',
    '*Longest sessions* and *Largest sessions* rank the Claude Code sessions of the Agents section\'s last seven days that are no longer active',
    'a session still active is counted in a note and not ranked', '*Hours with the most cache written* ranks hours, not requests',
    'is headed *API cost (your rates)* while your own rates apply', 'says *Reading history…* and shows no record at all',
    // 2.1.3 (pinned and changed, F6 R8-3: "a rescan that reads fewer transcripts shows fewer records, never an old one" —
    // since 2.1.2 a re-read keeps the older days and the gone sessions' records, which the section is built from).
    'the section is worked out from the stored buckets and session records at each build, so after a re-read it shows what the snapshot keeps — since 2.1.2 the older days among them',
    'The Quick Pick and the markdown view carry the same rows']) {
    assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  }
  assert.equal(dash.includes('never an old one'), false, 'docs/dashboard.md still says a re-read shows no older record')
  const cost = flatText(doc.cost)
  const { PRICE_SOURCE_PAGES } = require('../src/prices') as typeof import('../src/prices')
  const { SOURCES } = require('../src/adapters') as typeof import('../src/adapters')
  // The footnote as the view model writes it under All (viewModel.ts priceSourcesText): the registry's hosts in order.
  const sources = SOURCES.flatMap((s) => PRICE_SOURCE_PAGES[s]).join(', ')
  for (const claim of [`*Price sources: ${sources}.*`, 'by host name and as text, never as a link',
    'A status-bar tooltip that prints an *API cost* column says the same under its tables, whether or not `tokenPace.tooltipExplanations` is on',
    'a Codex quota tooltip names no Claude row', 'the dashboard\'s *API cost* columns are headed *API cost (your rates)*']) {
    assert.ok(cost.includes(claim), `docs/cost.md does not say: ${claim}`)
  }
})

// ---------------------------------------------------------------------------
// 1.11 P9 — documentation, release notes, pictures (plan-1.11-build.md §4 P9).
// ---------------------------------------------------------------------------

/**
 * 1.11 P9: the 1.11.0 release notes — the newest entry with its date left for the publish, every section in order,
 * the twelve languages named as the registry has them, the pack fact and the plain statement, the four tables' titles
 * and the words the page, the bar and the settings say, the export's columns, the versions, the ledger's count read
 * from the file, and nothing the notes must not claim.
 */
test('the 1.11.0 release notes: the newest entry, its date set at publish, every section in order, the languages, the tables, the price words, the export, the versions, the ledger, nothing unverified (1.11 P9)', () => {
  const { AGENT_TABLES_REVISION } = require('../src/agg') as typeof import('../src/agg')
  const { AGENT_RETENTION_DAYS, SESSION_ACTIVE_MS } = require('../src/agentTree') as typeof import('../src/agentTree')
  const log = readDoc('CHANGELOG.md')
  // 1.12 P11 (pinned and changed: "the newest entry"): 1.12.0's entry stands above it since, so 1.11.0's is found by its
  // heading, as 1.10 P21 found 1.9.0's — its text as 1.11 P9 wrote it.
  const first = log.indexOf('\n## 1.11.0 — ')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  // The release cadence: the date is set on the release branch at publish, never before.
  assert.match(entry, /^\n## 1\.11\.0 — (?:<date set at publish>|\d{4}-\d{2}-\d{2}(?: \(first published with [0-9.]+\))?)\n\n\*\*/, 'the 1.11.0 entry is not there with its date left for the publish, or does not open with its summary')
  assert.ok(headingOf('1.10.0').test(log), 'the 1.10.0 entry is gone or dated')
  const flat = flatText(entry)
  const heads = ['### Added', '### Changed', '### Fixed', '### Privacy', '### Internal']
  const order = heads.map((h) => flat.indexOf(h))
  assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'the 1.11.0 entry\'s sections are missing or out of order')
  const section = (h: string): string => { const at = heads.indexOf(h); return flat.slice(order[at], at + 1 < heads.length ? order[at + 1] : undefined) }
  // The twelve languages of 1.11, named in their own names in the registry's order — in the summary and in Added.
  // 1.13 P2 (pinned and changed: the live registry's 26): the registry of 1.11 and 1.12, a figure of an earlier release note.
  assert.equal(LANGUAGES_1_12.length, 26)
  const twelve = LANGUAGES_1_12.slice(14).map((e) => e.native)
  assert.equal(twelve.length, 12)
  const named = `${twelve.slice(0, -1).join(', ')} and ${twelve[twelve.length - 1]}`
  assert.equal(flat.split(named).length - 1, 2, `the 1.11.0 entry does not name the twelve languages twice as the registry has them: ${named}`)
  for (const claim of ['twenty-six languages, twenty-seven lines in the list with *Automatic*', 'VS Code has a language pack for Hungarian only (last updated for VS Code 1.48, 2020)',
    'Norwegian is Bokmål (`nb`)', 'Token Pace ships none',
    '**These translations were made by AI agents (Claude Opus 5.5) from the English text, with the German as a second reference, and checked by tests for completeness, placeholders, marks, the settings\' status-bar examples and freshness — not by native speakers**',
    'not verified against a style guide', 'a wrong or clumsy word is a bug to report']) {
    assert.ok(section('### Added').includes(claim), `the 1.11.0 entry does not say: ${claim}`)
  }
  // The four tables' titles and the words of the page, as the code has them (a German for each: a key of the bundle).
  for (const en of ['Most expensive days', 'Longest sessions', 'Largest sessions', 'Hours with the most cache written', 'API cost (your rates)', 'Price sources: {0}.',
    'Reading history…', 'What the same tokens would have cost through the API at your configured rates', 'lower bound']) {
    assert.equal(typeof GERMAN[en], 'string', `${en} is not a text of the code`)
  }
  const added = section('### Added')
  assert.ok(added.includes('*Most expensive days*') && added.includes('*Longest sessions* and *Largest sessions*') && added.includes('*Hours with the most cache written*'))
  assert.ok(added.includes(`the Claude Code sessions of the last ${AGENT_RETENTION_DAYS} days that are no longer active — no counted line for ${SESSION_ACTIVE_MS / 60_000} minutes`))
  assert.ok(added.includes('`Tue 14:20 · 9d0eb37a`') && added.includes('`tokenPace.dashboard.topN` rows each'))
  const changed = section('### Changed')
  assert.ok(changed.includes('*API cost (your rates)*') && changed.includes('*what the same tokens would have cost through the API at your configured rates*') && changed.includes('*Reading history…*'))
  // The price sources as the view model joined them in 1.11: the hosts of the registry, in order — and the Claude hosts alone in a Claude tooltip.
  // 2.0 P6 (pinned and changed: the live PRICE_SOURCE_PAGES → 1.11's three hosts as a literal — 2.0 §3 B3 adds Google's
  // ai.google.dev, which the 1.11.0 note never named; a figure of an earlier release note stays a literal).
  const sources = 'docs.claude.com, platform.claude.com, developers.openai.com'
  assert.ok(SOURCES.flatMap((s) => PRICE_SOURCE_PAGES[s]).join(', ').startsWith(`${sources}, `), 'the registry no longer begins with 1.11\'s three hosts')
  assert.ok(changed.includes(`*Price sources: ${sources}.*`) && changed.includes(`*Price sources: ${PRICE_SOURCE_PAGES.claude.join(', ')}.*`))
  // The export's columns, as the code writes them, and the manifest's `auto` sentence.
  // 1.14 P7 (pinned and changed: slice(-3) → slice(18, 21) — schema 5 appended `project` after the three).
  assert.deepEqual(CSV_COLUMNS.slice(18, 21), ['listCostUsd', 'priceFrom', 'priceApproximate'])
  for (const field of ['the CSV gains `listCostUsd`', '`priceFrom`', '`priceApproximate`', '`checked_later`', '`sources`', '`listCostUsd` in `totals`']) assert.ok(changed.includes(field), `the 1.11.0 entry does not name ${field}`)
  assert.ok(changed.includes(`*${nlsEn['config.resetHourCycle.enum.auto']}*`), 'the 1.11.0 entry does not quote the manifest\'s auto sentence')
  // The CJK "both" examples are what each language's manifest quotes of its bar.
  const fixed = section('### Fixed')
  for (const [id, example] of [['ja', '06:00 にリセット（2h14m 後）'], ['ko', '06:00 초기화(2h14m 후)'], ['zh-cn', '06:00 重置（2h14m 后）'], ['zh-tw', '06:00 重設（2h14m 後）']] as const) {
    assert.ok((JSON.parse(readDoc(`package.nls.${id}.json`)) as Record<string, string>)['config.resetFormat.enum.both'].includes(example), `${id}'s manifest does not quote ${example}`)
    assert.ok(fixed.includes(`\`${example}\``), `the 1.11.0 entry does not quote ${example}`)
  }
  assert.ok(fixed.includes('one space after a plain colon and none after a full-width one') && fixed.includes('"before it resets (reset due)"'))
  assert.ok(readDoc('src/alerts.ts').includes('c.window.resetsAt <= now'), 'the reset-due guard is gone from alerts.ts')
  // Privacy: the file count from the registry, the session name, the export's fields.
  const privacy = section('### Privacy')
  // 1.13 P2 (pinned and changed: the live registry): 1.11's twenty-five translation files, a figure of its release note.
  assert.equal(LANGUAGES_1_12.length - 1, 25)
  assert.ok(privacy.includes('twenty-five translation files in all'))
  assert.ok(privacy.includes('a weekday, a time and the first eight characters of the session id; never a project or a path'))
  assert.ok(privacy.includes('never a path, a URL with a path, or a session or project name the export did not already carry'))
  // The versions it names are the code's.
  const internal = section('### Internal')
  // 1.14 P7 (pinned and changed: the live EXPORT_SCHEMA_VERSION → RELEASED_1_13's 4, a figure of this release note).
  assert.deepEqual([RELEASED_1_13.STATE_VERSION, RELEASED_1_13.EXPORT_SCHEMA_VERSION, AGENT_TABLES_REVISION], [8, 4, 10])
  assert.ok(internal.includes(`\`STATE_VERSION\` ${RELEASED_1_13.STATE_VERSION} and \`AGENT_TABLES_REVISION\` ${AGENT_TABLES_REVISION} are unchanged`))
  assert.ok(internal.includes(`\`EXPORT_SCHEMA_VERSION\` ${RELEASED_1_10.EXPORT_SCHEMA_VERSION} → ${RELEASED_1_13.EXPORT_SCHEMA_VERSION}`))
  for (const m of flat.matchAll(/`(STATE_VERSION|AGENT_TABLES_REVISION)` (\d+)/g)) {
    assert.equal(Number(m[2]), m[1] === 'STATE_VERSION' ? RELEASED_1_13.STATE_VERSION : AGENT_TABLES_REVISION, `the 1.11.0 entry says ${m[1]} ${m[2]}`)
  }
  // The ledger's count, and its base the 1.10.0 release. 1.12 P1 (pinned and changed: the count read from l10n/rekey.json,
  // its base b89ff43): `l10n-rekey.mjs --start d39c2df` began 1.12's ledger and emptied the entries, so 1.11's count is
  // history — the 67 entries of l10n/rekey.json at d39c2df (base b89ff43), a literal from here on.
  assert.ok(internal.includes('1.11\'s holds 67 entries since the 1.10.0 release'), '1.11\'s ledger held 67 entries')
  assert.ok(internal.includes('197 values in 23 of the 24 languages'))
  // Claims the notes must not make: nothing beyond an AI agent's reading; no Codex send tried; no path, file, secret or date of the machine.
  for (const never of [/professional/i, /native[- ]quality/i, /proofread/i, /certified/i, /fluent/i, /review/i, /tried with Codex/i, /tested with Codex/i]) {
    assert.equal(never.test(entry), false, `the 1.11.0 entry says ${never}`)
  }
  for (const never of [/\/home\//, /plan-1\.\d+/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//, /[A-Za-z]:\\/, /\/tmp\//, /package\.json/, /worktree/i, /Review [12L]\b/, /\d{4}-\d{2}-\d{2}/]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 1.11.0 entry mentions ${never}`)
  }
  // The old counts and the old claims stand nowhere a reader looks (§4 P9 item 4).
  for (const [name, text] of [['CHANGELOG.md 1.11.0', entry], ['docs/languages.md', doc.languages], ['docs/dashboard.md', doc.dashboard], ['docs/settings.md', doc.settings],
    ['docs/commands.md', doc.commands], ['docs/troubleshooting.md', doc.troubleshooting], ['docs/privacy.md', doc.privacy], ['docs/prompts.md', doc.prompts], ['docs/status-bar.md', doc.statusBar],
    ['docs/numbers.md', doc.numbers], ['docs/development.md', doc.development], ['README.md', README], ['media/walkthrough/dashboard.md', readDoc('media/walkthrough/dashboard.md')]] as const) {
    for (const stale of ['fourteen languages', 'twelve languages beyond', 'a known limit of 1.10', 'Follow the display locale', 'the fifteen values', 'fourteen of them', 'the fourteen ids', 'one of fourteen languages', 'the-fourteen-languages']) {
      assert.equal(flatText(text).includes(stale), false, `${name} still says: ${stale}`)
    }
  }
  assert.equal(nlsEn['config.resetHourCycle.enum.auto'].includes('display locale'), false)
})

/**
 * 1.11 P9: the sentences the documentation package added where a reader looks — the languages page (the twenty-six,
 * the pack fact, the register, the three native "prompt" words, the key names, the fonts, the stacked label's one gap,
 * the type-ahead), privacy.md (§0a.1, §0a.2, §0a.5), counting.md (§0a.3), prompt-cache.md (B10), status-bar.md (C2),
 * development.md (C5 rule 4), cost.md (Review 2 F2, F3), the README, commands.md, troubleshooting.md, the walkthrough
 * and the brief's pattern-key note — each held to the code where the code decides it — and the store picture of the
 * picker at its release length.
 */
test('the pages carry the sentences of the 1.11 documentation package, held to the code (1.11 P9)', () => {
  const languages = flatText(doc.languages)
  const bundle = (id: string): Record<string, string> => JSON.parse(readDoc(`l10n/bundle.l10n.${id}.json`)) as Record<string, string>
  for (const claim of [
    // The twenty-six, the picker's length, the type-ahead as the page's own rule. 1.13 P8 (pinned and changed: "come in
    // twenty-six languages", "and since 1.11.0 twelve more again — … Română", "twenty-seven lines", the type-ahead's two
    // stops): twenty-nine, the twelve of 1.11 followed by the three of 1.13, thirty lines, and `h` reaching Hebrew third.
    'come in twenty-nine languages: English and German, and since 1.9.0 twelve more', 'since 1.11.0 twelve more again — Nederlands, Українська, Svenska, Norsk, Dansk, Suomi, हिन्दी, Bahasa Indonesia, Tiếng Việt, Ελληνικά, Magyar and Română —, and since 1.13.0 three written from right to left — Arabic (العربية), Hebrew (עברית) and Persian (فارسی)',
    'in the order of the table below — thirty lines', 'A list taller than the window scrolls inside its box, the two lines under it staying in view',
    'Typing a letter — without Ctrl, Alt or ⌘ — moves the focus to the next line after the focused one whose own name or name in your language begins with it, round the list',
    'on an English page `h` reaches *हिन्दी* (Hindi), then *Magyar* (Hungarian), then *עברית* (Hebrew); a letter no name begins with moves nothing, and typing chooses nothing either — Enter or Space does',
    // The pack fact (§3 A6, §7a Q20; Review L F2 and R3: hu HAS a pack, of 2020) and Bokmål (§7a Q12).
    'VS Code has a language pack for Hungarian; for the other eleven — Dutch, Ukrainian, Swedish, Norwegian, Danish, Finnish, Hindi, Indonesian, Vietnamese, Greek and Romanian — it has none, so `auto` shows English there and the settings stay in VS Code\'s language',
    'VS Code\'s Hungarian language pack was last updated for VS Code 1.48 (2020)', 'Norwegian is Bokmål — the id is `nb`, the list says *Norsk* —', 'Token Pace maps neither `no` nor `nn` onto it',
    // The table's paragraph, the flags of the new languages, the fonts (§7a Q20).
    // 1.13 P8 (pinned and changed: "are new in 1.11.0. Norwegian …", "… and Norwegian Norway's"): the three of 1.13 after them.
    'are new in 1.11.0, and the three written from right to left — Arabic (العربية), Hebrew (עברית) and Persian (فارسی) — are new in 1.13.0. Norwegian (`nb`) is Bokmål.',
    'Hindi carries India\'s, Greek Greece\'s, Ukrainian Ukraine\'s and Norwegian Norway\'s; Arabic, a language of many countries, carries Egypt\'s, Hebrew Israel\'s and Persian, spoken beyond Iran too, Iran\'s',
    '**Fonts.** Token Pace ships no font', 'A system without a font for one of these scripts shows boxes in their place; the words are right, the font is missing. The flag switches back at once, or set `tokenPace.language`',
    // Numbers: the clocks and the grouping the locales print (checked below).
    'Hindi groups by lakh (`12,34,567`) and keeps the decimal point', 'Danish, Finnish and Indonesian write `06.00` with a full stop, Hungarian puts the 12-hour mark in front (`de. 06:00`)',
    'None of the twelve languages of 1.11 puts the sign first',
    // The stacked label's one gap (D1) — the old limit is gone.
    'Since 1.11 the page puts one space after a plain colon and none after a full-width one, whose glyph carries its own blank, so the gap before the value is one gap in every language',
    // How the translations were made: the twelve of 1.11, the twelve of 1.9 through the ledger, the reading pass, the open questions (D13), the register (§7a Q16), the terms, the key names (D5).
    'were each translated whole by an AI agent (Claude Opus 5.5) from the English text as it stood when 1.11\'s English was frozen, with the German as a second reference, and checked by the same tests',
    'every settings sentence — **not by native speakers**', 'The twelve languages of 1.9 worked through 1.11\'s ledger of English changes the same way (Claude Opus 5.5 and Claude Fable 5.1)',
    'A reading pass by further AI agents followed, one per language, none of them a native speaker either; what it found was applied where the reader named a fact of the language — a gender, a case, what a pronoun refers to — and left as it was otherwise',
    'The open questions the 1.10 readers left for native speakers are not answered in 1.11 either',
    '**Register.** Each language addresses you as its software does: Ukrainian *ви*, Hindi *आप*, Indonesian *Anda*, Greek the plural of politeness, Romanian the *dumneavoastră* forms, Hungarian the *Ön* forms or an impersonal one, Finnish passive and impersonal forms, Vietnamese no pronoun where a sentence can do without one, and Dutch *je*, Swedish, Norwegian and Danish *du*',
    'The register was chosen by the agents that translated, from common usage, not verified against a style guide',
    'Of the twelve of 1.11 three say it in their own word — Finnish *kehote*, Greek *προτροπή*, Vietnamese *lời nhắc* —; the other nine keep the loanword',
    'the twelve languages of 1.11 write the label as VS Code shows it in every language — `Enter`, `Ctrl+Enter`, `⌘+Enter` —, with the language\'s word for "key" around it where a sentence needs one',
  ]) assert.ok(languages.includes(claim), `docs/languages.md does not say: ${claim}`)
  // 1.13 P8 (pinned and changed: "## The twenty-six languages"): twenty-nine.
  assert.ok(doc.languages.includes('\n## The twenty-nine languages\n'))
  // The facts behind them: the registry, the page's type-ahead rule, the locales, the bundles' words.
  // 1.13 P2 (pinned and changed: every entry after the fourteen): the twelve of 1.11, the three of 1.13 after them.
  assert.deepEqual(LANGUAGES_1_12.slice(14).map((e) => e.id), ['nl', 'uk', 'sv', 'nb', 'da', 'fi', 'hi', 'id', 'vi', 'el', 'hu', 'ro'])
  assert.deepEqual(['hi', 'el', 'uk', 'nb'].map((id) => LANGUAGES.find((e) => e.id === id)?.flag), ['in', 'gr', 'ua', 'no'])
  assert.deepEqual([autoLanguage('no', LANGUAGE_IDS), autoLanguage('nn', LANGUAGE_IDS), autoLanguage('nb-no', LANGUAGE_IDS)], ['en', 'en', 'nb'])
  const main = readDoc('src/webview/main.ts')
  assert.ok(main.includes('function langKeyMove(') && main.includes('whose own name or name in the reader\'s language starts with it'), 'the type-ahead rule of main.ts changed: say so in the docs')
  assert.ok(main.includes('const FULL_WIDTH_END = '), 'dh() no longer tells a full-width colon from a plain one: say so in the docs')
  const clock = (tag: string, cycle: 'h12' | 'h23'): string => new Intl.DateTimeFormat(tag, { hour: '2-digit', minute: '2-digit', hourCycle: cycle, timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 8, 1, 6, 0)))
  assert.deepEqual(['da', 'fi', 'id'].map((tag) => clock(tag, 'h23')), ['06.00', '06.00', '06.00'])
  assert.equal(clock('hu', 'h12'), 'de. 06:00')
  assert.equal(underLocale('hi', () => full(1_234_567)), '12,34,567')
  for (const id of LANGUAGES_1_12.slice(14).map((e) => e.id)) {
    const b = bundle(id)
    assert.deepEqual(Object.keys(b).filter((k) => /\{\d\} %/.test(k) && /%\s?\{\d\}/.test(b[k])), [], `${id} writes the percent first`)
  }
  assert.deepEqual([bundle('fi').Prompts, bundle('el').Prompts, bundle('vi').Prompts], ['Kehotteet', 'Προτροπές', 'Lời nhắc'])
  for (const id of ['nl', 'sv', 'nb', 'da', 'id', 'hu', 'ro']) assert.match(bundle(id).Prompts, /^Prompt/, `${id} does not keep the loanword`)
  assert.match(bundle('hi').Prompts, /^प्रॉम्प्ट/)
  assert.match(bundle('uk').Prompts, /^Промпт/)
  assert.equal(bundle('ja')['{0}:'], '{0}:')
  // privacy.md: §0a.1 (the file count from the registry), §0a.2 (Review 2's sentence), §0a.5 (the export's fields).
  const privacy = flatText(doc.privacy)
  // 1.13 P2 (pinned and changed: the live registry): the twenty-five files of 1.11's and 1.12's pages; P8 counts 1.13's.
  // 1.13 P8 (pinned and changed: "one of the twenty-five translation files"): every language but English ships a file —
  // twenty-eight since the join.
  assert.equal(LANGUAGES_1_12.length - 1, 25)
  assert.equal(LANGUAGES.filter((e) => e.id !== 'en' && ships(e.id)).length, 28)
  for (const claim of ['one of the twenty-eight translation files it ships, with the translations of its own texts and nothing of yours',
    'the Records\' longest and largest sessions are named by a weekday, a time and the first eight characters of the session id — never a project or a path; a test puts a project name into the index\'s key and an agent\'s file and finds it in no record, no Quick Pick item, no markdown document and no export',
    '**What an export adds in 1.11.** Per bucket the list amount, the day of the price rule it was priced by and whether no rule covered its day (`listCostUsd`, `priceFrom`, `priceApproximate`), the list total, and in the JSON the price rows checked after the table\'s day and the pages the table was read from (`pricing.checked_later`, `pricing.sources`)',
    'never a path, a URL with a path, or a session or project name the export did not already carry']) {
    assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  assert.ok(readDoc('test/records.test.ts').includes('synthetic-project-123'), 'the §0a.2 leak test is gone')
  // counting.md (§0a.3), prompt-cache.md (B10), status-bar.md (C2), cost.md (Review 2 F2, F3).
  assert.ok(flatText(doc.counting).includes('The Records section\'s *Hours with the most cache written* (1.11) ranks these UTC hour buckets — shown in the configured zone — by the tokens written to the prompt cache, hours rather than requests: the buckets keep no single request, an hour can hold several writes, and a large cache write is usually a cold start, a new conversation or a compaction'))
  assert.ok(flatText(doc.promptCache).includes('The dashboard\'s Records section ranks the hours with the most cache written — the hour buckets by the tokens written to that cache, hours rather than requests; a large write is usually a cold start, a new conversation or a compaction ([Dashboard](dashboard.md))'))
  assert.equal(typeof GERMAN['A large cache write is usually a cold start — a conversation\'s prefix written to the cache again after it expired —, a new conversation or a compaction; one hour can hold several.'], 'string')
  const bar = flatText(doc.statusBar)
  assert.ok(bar.includes('Neither is the price line (1.11): under every token table with an *API cost* column — the quota entries\', the tokens and cost entries\', the budget entry\'s — one italic line names the day the price table was checked, the rows checked later, *your configured rates* while a multiplier or custom prices apply, and the pages the tooltip\'s own providers\' prices were read from, by host name'))
  assert.ok(bar.includes(`*Prices as of …; checked later: … Price sources: ${PRICE_SOURCE_PAGES.claude.join(', ')}.*`))
  const statusText = readDoc('src/statusText.ts')
  assert.equal((statusText.match(/priceLine\(ctx, /g) ?? []).length, 4, 'the tooltips print the price line in another number of places: say so in the docs')
  assert.ok(statusText.includes("if (rows.some((b) => b.unit === 'usd')) out.push(...priceLine(ctx, scopeSources(cfg)))"), 'the budget tooltip no longer prints the price line for a money budget')
  const cost = flatText(doc.cost)
  assert.ok(cost.includes('the key figures\' *API equivalent* card explains itself as *what the same tokens would have cost through the API at your configured rates*, every status-bar tooltip with a cost — the budget entry\'s included — says *your configured rates* in its price line'))
  assert.ok(readDoc('src/stats.ts').includes("t('What the same tokens would have cost through the API at your configured rates')"))
  // development.md: the price table's ledger is the CHANGELOG (C5 rule 4), the constants named as exported.
  const dev = flatText(doc.development)
  assert.ok(doc.development.includes('\n## The price table\n'))
  for (const claim of ['**A re-check of the table, or a new row, is a CHANGELOG line**: the CHANGELOG is the table\'s ledger',
    '`PRICES_AS_OF` is the day the table was checked whole, `PRICES_FIRST_READ` the day most rows begin on, `LEGACY_CHECKED` the earlier check of the Claude 4.x and 3.x rows, `OPUS_5_5_CHECKED` the day of the Claude Opus 5.5 row',
    'a rule closed without a successor only when `CLOSED_ON_PURPOSE` names it with a comment']) {
    assert.ok(dev.includes(claim), `docs/development.md does not say: ${claim}`)
  }
  const prices = readDoc('src/prices.ts')
  for (const name of ['export const PRICES_AS_OF', 'export const PRICES_FIRST_READ', 'export const LEGACY_CHECKED', 'export const OPUS_5_5_CHECKED', 'export const PRICES_CHECKED_LATER', 'export const PRICE_SOURCE_PAGES']) assert.ok(prices.includes(name), `${name} is gone from prices.ts`)
  assert.ok(readDoc('test/prices.test.ts').includes('const CLOSED_ON_PURPOSE'))
  // The README: the bullet with every native name in the registry's order, the Records bullet, the index rows, the picture's alt text.
  const readme = flatText(README)
  // 1.13 P2 (pinned and changed: every native name of the registry): the registry's from its start, the twenty-six of
  // 1.12 at least, each a language the build ships (listedFromStart) — P8 names the three of 1.13.
  // 1.13 P8 (pinned and changed: each native name alone): a name written right to left carries its English name in
  // brackets — two right-to-left names with only ", " between them would be drawn in swapped order in a left-to-right
  // paragraph (the comma between two right-to-left words takes their direction), and the English word between them
  // keeps each in its place.
  const nativeOf = (id: string): string => {
    const e = LANGUAGES.find((l) => l.id === id)
    return e === undefined ? id : e.dir === 'rtl' ? `${e.native} (${underLocale(undefined, () => languageName(e.id))})` : e.native
  }
  listedFromStart(readme, (ids) => `— to ${ids.slice(0, -1).map(nativeOf).join(', ')} or ${nativeOf(ids[ids.length - 1])}, or to VS Code's display language`)
  // 1.13 P8 (pinned and changed: "Twenty-six languages", "The twenty-four beyond", the index row's "twenty-six", the
  // picture's "down to Română · Romanian — twenty-seven lines"): twenty-nine, twenty-seven, thirty lines.
  for (const claim of ['* **Twenty-nine languages.**', 'The twenty-seven beyond English and German were translated by AI agents and checked by tests, not by native speakers',
    'the fixed-period token totals and, off by default, the Records — since 1.11 the most expensive days, the longest and largest Claude Code sessions and the hours with the most cache written. → [Dashboard](docs/dashboard.md)',
    'the twenty-nine languages and their flags, right to left, the notation that stays the same, and how the translations were made |',
    'The dated price table and the pages it was read from, your own rates and the list price beside them, the family fallback, and what the figure is not |',
    'down to Română · Romanian, then Arabic, Hebrew and Persian, each by its own name written from right to left — thirty lines, each with its flag']) {
    assert.ok(readme.includes(claim), `README.md does not say: ${claim}`)
  }
  // The store picture of the picker shows the whole list (§4 P9): 840 px wide, tall enough for twenty-seven lines.
  // 1.13 P8 (pinned and changed: "≥ 1500 px, twenty-seven lines"): thirty lines, three of 48 px more — 1704 px.
  const png = readFileSync(join(ROOT, 'media/screenshot-languages.png'))
  assert.equal(png.readUInt32BE(16), 840)
  assert.ok(png.readUInt32BE(20) >= 1700, `media/screenshot-languages.png is ${png.readUInt32BE(20)} px tall — the list of thirty lines needs more`)
  // commands.md, troubleshooting.md, the walkthrough, prompts.md — and every language translates the shipped prompt's title.
  // 1.13 P8 (pinned and changed: "twenty-six languages", "the twelve of 1.11 (…)", the table's anchor, the walkthrough's
  // "twenty-six of them"): twenty-nine, the three of 1.13, #the-twenty-nine-languages.
  assert.ok(flatText(doc.commands).includes('`auto`, the default, or one of twenty-nine languages') && flatText(doc.commands).includes('German, the twelve languages of 1.9, the twelve of 1.11 and the three of 1.13 ([Languages](languages.md))'))
  assert.ok(doc.troubleshooting.includes('[the table](languages.md#the-twenty-nine-languages)'))
  assert.ok(flatText(readDoc('media/walkthrough/dashboard.md')).includes('twenty-nine of them, or *Automatic*'))
  // 1.13 P8 (pinned and changed: "twenty-four"): twenty-seven.
  assert.ok(flatText(doc.prompts).includes('and likewise in each of the other twenty-seven languages; the German status prompt keeps the author\'s own wording, the twenty-seven translate the English'))
  // 1.13 P2 (pinned and changed: every language of the registry): every language the build ships — the three of 1.13
  // have no bundle until group N writes each whole.
  for (const id of LANGUAGES.slice(1).map((e) => e.id).filter(ships)) assert.equal(typeof bundle(id)['Status table'], 'string', `${id} does not translate the shipped prompt's title`)
  // The brief's pattern-key note says what the Japanese files do (L6: ja keeps the ASCII colon).
  const brief = flatText(readDoc('l10n/TRANSLATING.md'))
  assert.ok(brief.includes('`{0}：` in Chinese (Japanese writes the ASCII colon `{0}:`, as its sentences do), `（）` around a figure in Chinese and Japanese'))
  assert.equal(brief.includes('`{0}：` in Chinese and Japanese'), false)
  // dashboard.md and settings.md: the count words and the type-ahead.
  // 1.13 P8 (pinned and changed: "the twenty-six languages", "the twenty-seven values", "The twenty-four languages"):
  // twenty-nine, thirty, twenty-seven.
  assert.ok(flatText(doc.dashboard).includes('then the twenty-nine languages, each with its flag') && flatText(doc.dashboard).includes('A letter moves the focus to the next language whose own name or name in your language begins with it, round the list, and chooses nothing'))
  assert.ok(doc.settings.includes('The settings UI offers the thirty values as a list') && doc.settings.includes('The twenty-seven languages beyond English and German were translated by AI agents'))
  // 1.13 P2 (pinned and changed: the literal 27): the enum is auto and the registry's ids — thirty since 1.13 P2, which
  // added Arabic, Hebrew and Persian; settings.md's "twenty-seven values" above is 1.12's count until P8 rewrites it
  // (named in P2's report — the settings UI lists every value of the enum, whether its bundle ships or not).
  assert.equal(properties['tokenPace.language'].enum?.length, LANGUAGES.length + 1)
  assert.equal(LANGUAGES.length + 1, 30)
})

test('the Codex app-server section says what the standing connection does — the default, the lease, the three methods, the reads, the pushes, the restarts and their hour, the ends, the diagnostics line — and the other pages point at it (1.12 A7)', () => {
  const quota = flatText(doc.quotaSources)
  const at = quota.indexOf('## The Codex app-server')
  assert.ok(at >= 0, 'docs/quota-sources.md has no "The Codex app-server" section')
  assert.equal(quota.includes('**Persistent app-server.**'), false, 'the 1.x opt-in paragraph is still there')
  const section = quota.slice(at, quota.indexOf('## Writing the cache file', at))
  for (const claim of [
    '`tokenPace.codexAppServer.mode: persistent` — the default since 1.12',
    'in the window that holds the lease', 'with `tokenPace.leaderElection: false` every window fetches and keeps its own',
    'Three methods are sent and nothing else: `initialize`, `initialized` and `account/rateLimits/read`',
    'Nothing of the answer to `initialize` is kept', 'no line of its output reaches the log',
    'A fetch due while the child is starting waits for it; one due while it is restarting starts one child of its own, once',
    'moves the next scheduled fetch a whole interval on', 'Pushes, where Codex sends them',
    'started again after 5 seconds, the wait doubling up to 5 minutes', 'After five restarts within an hour',
    'until the oldest of the five is an hour old', 'ended with `SIGKILL`', 'when another window takes over fetching',
    '*Reset Network Access Decision*', 'the mode or `tokenPace.codexBinary` changes',
    '`codex connection — mode persistent · state ready · restarts 0 in the last hour · pushes 3 · last push 42 s ago`',
    '`codex: app-server ready`', '`codex: app-server exited — restart in 10 s`', '`codex: quota fetched over the connection`',
    'A consent given before 1.12 stays valid',
    'The standing connection was tested against a stand-in app-server, not against a signed-in Codex, by the author.',
  ]) assert.ok(section.includes(claim), `docs/quota-sources.md's Codex app-server section does not say: ${claim}`)
  // The states it names are the connection's, and a follower's.
  const src = readDoc('src/appServer.ts')
  const m = /export type AppServerState = ([^\n]+)/.exec(src)
  assert.ok(m, 'src/appServer.ts no longer declares AppServerState')
  const states = [...m[1].matchAll(/'([a-zA-Z]+)'/g)].map((x) => x[1])
  assert.deepEqual(states, ['off', 'starting', 'ready', 'restarting', 'budgetSpent'])
  for (const s of [...states, 'follower']) assert.ok(section.includes(`\`${s}\``), `the section does not name the state ${s}`)
  // The pages beside it.
  assert.ok(doc.settings.includes('| `codexAppServer.mode` | `persistent` |'), 'docs/settings.md does not show the new default')
  assert.equal(properties['tokenPace.codexAppServer.mode'].default, 'persistent')
  assert.ok(flatText(doc.privacy).includes('kept running while this window leads and fetches, and asked over that one connection'), 'docs/privacy.md has no Codex sentence')
  const trouble = flatText(doc.troubleshooting)
  assert.ok(trouble.includes('## The Codex app-server') && trouble.includes('| `state budgetSpent` | The app-server restarted too often — five times within an hour; for the rest of the hour each fetch starts it once'), 'docs/troubleshooting.md has no budgetSpent row')
  assert.ok(flatText(doc.statusBar).includes('the Codex entry\'s figure may change between two fetches, when Codex pushes an update — nothing else of the entry changes'), 'docs/status-bar.md does not say a push may change the figure')
})

test('alerts and notifications are two words for two things on the pages: the Alerts section says so, the settings page has the Notifications table, the privacy page names the payload\'s allow-list (1.12 C0, C5, §0a.10)', () => {
  const alerts = flatText(doc.budgetsAlerts.slice(doc.budgetsAlerts.indexOf('\n## Alerts')))
  assert.ok(alerts.includes('An **alert** is the popup inside VS Code that the `tokenPace.alerts.*` settings control. A **notification** (1.12) is something else: a message Token Pace sends outside VS Code'),
    'docs/budgets-alerts.md does not tell an alert from a notification')
  assert.ok(alerts.includes('the same threshold crossing may raise both — each once'), 'docs/budgets-alerts.md does not say both may speak')
  // The Alerts section's own sentences say alert: the only notifications there are the ones it tells apart.
  const words = alerts.replace(/tokenPace\.notifications\.\*|settings\.md#notifications-phone-chat-e-mail/g, '')
  assert.equal((words.match(/notification/gi) ?? []).length, 1, 'docs/budgets-alerts.md still calls an alert a notification')
  // The settings page: its own section after Alerts, every key machine-scoped and none a secret.
  const settings = doc.settings
  const at = settings.indexOf('\n## Notifications (phone, chat, e-mail)')
  assert.ok(at > settings.indexOf('\n## Alerts') && at < settings.indexOf('\n## Diagnostics'), 'docs/settings.md has no Notifications section between Alerts and Diagnostics')
  const section = flatText(settings.slice(at, settings.indexOf('\n## Diagnostics')))
  assert.ok(section.includes('All eight settings are machine-scoped') && section.includes('None of them holds a secret'))
  assert.ok(section.includes('| `notifications.channels` | `[]` |') && section.includes('**Empty means nothing is ever sent.**'))
  assert.ok(section.includes('| `notifications.events` | `[agentWaiting, agentDone, quotaThreshold, quotaExhausted, paceWarning]` |'))
  // The privacy page: the source, the twelve fields the builder reads, and what never goes into a message.
  const privacy = flatText(doc.privacy)
  assert.ok(privacy.includes('**Notifications, since 1.12.**') && privacy.includes('the notification payload\'s allow-list'))
  assert.ok(privacy.includes('Never a prompt, a title of the Prompts section, a line of a transcript, a path, a folder or project name, a session\'s id or name, an agent\'s id or type, a plan name, an account, a token count or a cost'),
    'docs/privacy.md does not say what a notification never holds')
  assert.ok(privacy.includes('A session\'s id is kept in memory only, as the key of the notifier\'s own table'))
})

// ---------------------------------------------------------------------------
// 1.12 P9 (§3 C15): the notifications page, the privacy page's secrets and hosts, the three commands' rows
// ---------------------------------------------------------------------------

test('docs/notifications.md says what the package does and never does, how each channel is set up, the consent per host, the six events with what each can know, what a message holds, no storm, where the secrets are kept, and the connections (1.12 C15, §0a.8–§0a.10, R2-D2, R2fix-D1, P7-D1, P8-D1)', () => {
  const page = flatText(doc.notifications)
  for (const head of ['## Setting up a channel', '## The consent — per channel, naming its host', '## The events', '## What a message holds',
    '## No storm', '## Where the secrets are kept', '## Connections', '## The diagnostics and the log']) {
    assert.ok(doc.notifications.includes(`\n${head}\n`), `docs/notifications.md has no section ${head}`)
  }
  for (const claim of [
    // Nothing by default; alert ≠ notification (C0).
    '**Nothing is sent by default.** While `tokenPace.notifications.channels` is empty — its default — Token Pace sends nothing, reads no secret and keeps no state for notifications.',
    'It is not an **alert**: the alerts of `tokenPace.alerts.*` are VS Code\'s own popups inside the editor',
    // The setup writes no setting (§0b.5); the nine entries; the untried channels (§5 step 4(i)).
    'It writes no setting',
    'built from the service\'s documentation, not tried by the author',
    // The consent per host, and a changed host (C6).
    '`Notify: ntfy skipped — its host changed since you allowed it; run Set Up again`',
    '*Copy Diagnostics* says `consent no (host changed)`',
    // R2-D2 and R2fix-D1: the agent events' limits.
    'A wait for your answer counts only while the turn is open',
    'counted from the newest prompt this window saw the turn answer',
    'An interruption during a tool call, or an API error line after a tool call, cannot be told from a tool still running, so "at least" can include a pause after such a turn.',
    'an `agentDone` or a `quotaReset` dropped by the cooldown or the cap is not sent later',
    '**Without leader election** (`tokenPace.leaderElection: false`) every window evaluates: the state they share stops most repeats, but two windows may both send one.',
    'Needs the agent hook (*Token Pace: Set Up the Agent Hook…*)',
    'A reset seen later — VS Code was closed — is stale news and is not sent',
    'The run-out time is an estimate and carries `~`',
    // No storm (C4).
    'At most 20 messages an hour, all events and channels together.',
    'A failed send is not tried again',
    // The secrets (§0a.8) and uninstalling.
    '**Remove your channels before you uninstall Token Pace**',
    'never in `settings.json` and never synced with Settings Sync',
    // The connections (P8-D1, C1 rule 6).
    'SMTP does not go through an HTTP proxy.',
    'against Node\'s certificate store, not the operating system\'s, whatever `NODE_TLS_REJECT_UNAUTHORIZED` says',
    '`EHLO` names `[127.0.0.1]`, never your machine\'s name',
    '`@token-pace.invalid`',
    'addresses must be ASCII',
    'A refusal shows the server\'s reply code (`refused 535`), never its words',
    'a redirect is never followed',
    // The diagnostics (C12, Review 2 F1).
    'It says which notification settings are set, never the host, the addresses, the chat id or the ntfy server',
    // The fix pass after Review 3 (its forDocs): ntfy's server is the server's root, never a topic's address; a second
    // test inside ten seconds is answered, not sent (F8).
    'ntfy\'s `server` is the server\'s own address with `https://` — `https://ntfy.sh` for the public one — never a topic\'s address: ntfy takes the JSON publish only at its root, and a topic\'s address would post the JSON as the message text.',
    'One test per channel every ten seconds — a second one inside them is answered with a message and not sent.',
  ]) assert.ok(page.includes(claim), `docs/notifications.md does not say: ${claim}`)
  // The same sentence, shortened, in the settings table's ntfy row.
  assert.ok(flatText(doc.settings).includes('| `notifications.ntfy` | `{ server: "" }` | The `https://` address of your ntfy server itself — `https://ntfy.sh` for the public one, or your own — never a topic\'s address (ntfy takes the JSON publish only at its root); there is no default |'),
    'docs/settings.md\'s ntfy row does not say that the server is its root address, never a topic\'s')
  // The sample JSON is the generic format's keys, in its order.
  const sample = doc.notifications.slice(doc.notifications.indexOf('```json\n') + 8, doc.notifications.indexOf('\n```', doc.notifications.indexOf('```json\n')))
  assert.deepEqual(Object.keys(JSON.parse(sample) as Record<string, unknown>), ['v', 'source', 'event', 'title', 'text', 'provider', 'program', 'window',
    'windowKind', 'percent', 'resetsAt', 'eta', 'since', 'atLeastMinutes', 'wait', 'at'])
  // The six events, each with its default.
  for (const [event, on] of [['agentWaiting', 'on'], ['agentDone', 'on'], ['quotaThreshold', 'on'], ['quotaExhausted', 'on'], ['quotaReset', 'off'], ['paceWarning', 'on']]) {
    assert.ok(doc.notifications.includes(`| \`${event}\` | ${on} |`), `docs/notifications.md has no row for ${event}`)
  }
  // The three commands, as the palette titles them.
  for (const title of ['Set Up a Notification Channel…', 'Send a Test Notification…', 'Remove a Notification Channel…']) {
    assert.ok(page.includes(title), `docs/notifications.md does not name ${title}`)
    assert.ok(doc.commands.includes(`| \`Token Pace: ${title}\` |`), `docs/commands.md has no row for ${title}`)
  }
  // No address of a real service is written as a link a reader could mistake for Token Pace's own — the fix pass after
  // Review 3 (pinned and changed): the page names ntfy's public server as `https://ntfy.sh`, a code span, which is no link.
  assert.equal(/https:\/\/(?:hooks\.slack\.com|discord(?:app)?\.com|api\.telegram\.org|ntfy\.sh)/.test(doc.notifications.replace(/`[^`\n]*`/g, '')), false)
})

test('docs/privacy.md names the channels\' secrets under their six keys, the hosts and the consent that names them, the last result, and the scan\'s table of network sites (1.12 §0a.8, §0a.9, §0a.11, P7-D1)', () => {
  const privacy = flatText(doc.privacy)
  const { NOTIFY_SECRET_KEY_LIST } = require('../src/notifyHost') as typeof import('../src/notifyHost')
  for (const key of NOTIFY_SECRET_KEY_LIST) assert.ok(privacy.includes(`\`${key}\``), `docs/privacy.md does not name the secret key ${key}`)
  for (const claim of [
    'kept only in VS Code\'s secret storage on this machine, under six fixed keys',
    'the Telegram token in the path of Telegram\'s address, the webhook\'s secret and the ntfy token in a header, the SMTP password in the `AUTH` exchange after TLS stands',
    'kept per channel in `tokenPace.notifyConsent` (`host` and `at`)',
    'a channel whose host changed since you allowed it sends nothing until you run *Set Up* again',
    '`last`: its time, the event, whether it was accepted and else the kind of failure with its status, and a 429\'s pause',
    '*Copy Diagnostics* says which notification settings are set, never the host, the addresses, the chat id or the ntfy server',
    'since 1.12 `api.telegram.org`, Telegram\'s Bot API',
    '`NETWORK_SITES`',
    'A `fetch(`, a socket or a network module anywhere else fails the build.',
  ]) assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  // The CLI's table is what the page names: each row's file.
  const { NETWORK_SITES } = require('../scripts/check-privacy.mjs') as { NETWORK_SITES: Array<{ file: string }> }
  for (const row of NETWORK_SITES) assert.ok(privacy.includes(`\`${row.file}\``), `docs/privacy.md does not name ${row.file}`)
  assert.ok(README.includes('| [Notifications](docs/notifications.md) |'), 'the README index has no row for the notifications page')
})

// ---------------------------------------------------------------------------
// 1.12 P11 (§4 P11): the release notes of 1.12.0 and the documentation package's sentences, held to the code
// ---------------------------------------------------------------------------

/**
 * The Alerts category's title in each manifest at the 1.11.0 release (`d39c2df`) — a literal of history: 1.12 C0 made
 * "notification" the word for what leaves VS Code, and a language whose Alerts category carried that word renamed it
 * (group O). The test below holds the rename to these, and the languages page and the settings page to the ten.
 */
const ALERTS_TITLE_1_11: Readonly<Record<string, string>> = {
  de: 'Benachrichtigungen', fr: 'Alertes', es: 'Alertas', 'pt-br': 'Alertas', it: 'Avvisi', ja: '通知', ko: '알림', 'zh-cn': '提醒',
  'zh-tw': '警示', ru: 'Оповещения', tr: 'Uyarılar', pl: 'Powiadomienia', cs: 'Upozornění', nl: 'Meldingen', uk: 'Сповіщення',
  sv: 'Aviseringar', nb: 'Varsler', da: 'Advarsler', fi: 'Ilmoitukset', hi: 'अलर्ट', id: 'Peringatan', vi: 'Cảnh báo', el: 'Ειδοποιήσεις',
  hu: 'Értesítések', ro: 'Alerte',
}
/** The ten of the twenty-four that renamed their Alerts category in 1.12 (group O's reports; the lead's §7c). */
const RENAMED_ALERTS_1_12 = ['pl', 'ja', 'ko', 'nl', 'sv', 'nb', 'fi', 'hu', 'uk', 'el'] as const

/** A constant of a source file that is not exported: `const NAME = <number literal>` read from the text. */
function sourceConstant(file: string, name: string): number {
  const m = new RegExp(`const ${name} = ([0-9_]+)\\b`).exec(readDoc(file))
  assert.ok(m, `${file} no longer declares ${name}`)
  return Number(m[1].replace(/_/g, ''))
}

test('the 1.12.0 release notes: the newest entry, its date set at publish, every section in order, the channels, events, limits and defaults the code has, the Codex connection and the Keychain as built, the versions, the ledger, nothing unverified (1.12 P11)', () => {
  const notify = require('../src/notify') as typeof import('../src/notify')
  const { KEYCHAIN_QUIET_MS, HELPER_TIMEOUT_USER_MS } = require('../src/credentials') as typeof import('../src/credentials')
  const { RESET_JITTER_MS } = require('../src/resetRule') as typeof import('../src/resetRule')
  const { CODEX_BINARY_MISS_MS } = require('../src/quotaManager') as typeof import('../src/quotaManager')
  const { NOTIFY_SECRET_KEY_LIST } = require('../src/notifyHost') as typeof import('../src/notifyHost')
  const { AGENT_TABLES_REVISION } = require('../src/agg') as typeof import('../src/agg')
  const { NETWORK_SITES, DEFAULT_ALLOW } = require('../scripts/check-privacy.mjs') as { NETWORK_SITES: Array<{ file: string }>; DEFAULT_ALLOW: string[] }
  const log = readDoc('CHANGELOG.md')
  // 1.13 P8 (pinned and changed: the newest entry): 1.13.0 stands above it since 1.13 — the 1.12.0 entry is read by its
  // heading, and the entry above it is 1.13.0's.
  const first = log.indexOf('\n## 1.12.0 ')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  assert.ok(headingOf('1.13.0').test(log.slice(0, first)), 'the 1.13.0 entry does not stand above the 1.12.0 entry, undated')
  // The release cadence: the date is set on the release branch at publish, never before; 1.11.0 and 1.10.0 untouched.
  assert.match(entry, /^\n## 1\.12\.0 — (?:<date set at publish>|\d{4}-\d{2}-\d{2}(?: \(first published with [0-9.]+\))?)\n\n\*\*/, 'the CHANGELOG\'s 1.12.0 entry is not there with its date left for the publish, or does not open with its summary')
  assert.ok(headingOf('1.11.0', true).test(log.slice(second)), 'the 1.11.0 entry does not follow, undated')
  assert.ok(headingOf('1.10.0').test(log), 'the 1.10.0 entry is gone or dated')
  const flat = flatText(entry)
  const heads = ['### Added', '### Changed', '### Fixed', '### Privacy', '### Internal']
  const order = heads.map((h) => flat.indexOf(h))
  assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'the 1.12.0 entry\'s sections are missing or out of order')
  const section = (h: string): string => { const at = heads.indexOf(h); return flat.slice(order[at], at + 1 < heads.length ? order[at + 1] : undefined) }

  // Added: the channels, the three commands as the manifest titles them, the six events with their defaults and limits.
  const added = section('### Added')
  for (const key of ['command.notifications.setUp.title', 'command.notifications.sendTest.title', 'command.notifications.remove.title']) {
    assert.ok(added.includes(nlsEn[key]), `the 1.12.0 entry does not name ${nlsEn[key]}`)
  }
  assert.deepEqual([...notify.NOTIFY_EVENTS], ['agentWaiting', 'agentDone', 'quotaThreshold', 'quotaExhausted', 'quotaReset', 'paceWarning'])
  for (const event of notify.NOTIFY_EVENTS) assert.ok(added.includes(`\`${event}\``), `the 1.12.0 entry does not name ${event}`)
  assert.deepEqual([...notify.WEBHOOK_FORMATS], ['generic', 'slack', 'discord', 'teams', 'mattermost', 'rocketChat'])
  assert.ok(added.includes('Slack, Discord, Microsoft Teams (a Workflows webhook), Mattermost or Rocket.Chat; a Telegram bot; an ntfy topic; or e-mail through your SMTP server, with STARTTLS or TLS'))
  assert.equal(notify.AGENT_WAIT_AFTER_MS, 60_000)
  assert.equal(notify.AGENT_DONE_MIN_MS, 2 * 60_000)
  assert.equal(notify.QUOTA_RESET_RECENT_MS, 30 * 60_000)
  assert.equal(notify.NOTIFY_HOURLY_CAP, 20)
  assert.deepEqual(properties['tokenPace.notifications.thresholds'].default, { session: 80, weekly: 80 })
  assert.equal(properties['tokenPace.notifications.cooldownMinutes'].default, 10)
  assert.deepEqual(properties['tokenPace.notifications.events'].default, ['agentWaiting', 'agentDone', 'quotaThreshold', 'quotaExhausted', 'paceWarning'])
  assert.deepEqual(properties['tokenPace.notifications.channels'].default, [])
  for (const claim of [
    '`agentWaiting` (Claude Code has waited a minute for your permission or answer — needs the agent hook)',
    '`agentDone` (a turn of at least two minutes finished — "after at least", a lower bound)',
    '`quotaThreshold` (a 5-hour or weekly window past `tokenPace.notifications.thresholds`, 80 and 80)',
    '`quotaReset` (off by default, and only for a reset no more than 30 minutes ago)',
    '`paceWarning` (the forecast runs out before the reset, marked `~`)',
    'one message of a kind per `tokenPace.notifications.cooldownMinutes` (10), at most 20 an hour in all, a failed send not tried again',
    'keeps the secret in VS Code\'s secret storage, never in your settings; it writes no setting',
    '**The channels were built from each service\'s documentation and tested against local servers — none of them was tried against the real service by the author yet.**',
    'the Keychain item is watched by its modification date — its attributes, never its secret —',
    '`codex connection — mode … · state …`', '`credentials — source … · keychain …`',
  ]) assert.ok(added.includes(claim), `the 1.12.0 entry does not say: ${claim}`)

  // Changed: the default the manifest ships, the restart budget, the Keychain's gate and wait, the words of the page.
  const changed = section('### Changed')
  assert.equal(properties['tokenPace.codexAppServer.mode'].default, 'persistent')
  assert.equal(sourceConstant('src/appServer.ts', 'RESTART_BUDGET'), 5)
  assert.equal(KEYCHAIN_QUIET_MS, 1_000)
  assert.equal(HELPER_TIMEOUT_USER_MS, 30_000)
  for (const claim of [
    '`tokenPace.codexAppServer.mode` defaults to `persistent`', 'after five restarts within an hour each fetch starts one of its own until the hour has passed',
    '`oneShot` keeps the old way — a child per fetch', 'The setting is machine-scoped now',
    'The standing connection was tested against a stand-in app-server, not against a signed-in Codex, by the author.',
    'The order is `CLAUDE_CODE_OAUTH_TOKEN`, the Keychain item `Claude Code-credentials`, then `~/.claude/.credentials.json`',
    'fetches in the background read it only after such a read brought the token within a second; a fetch by hand waits up to 30 seconds for macOS\'s question',
    '**The Keychain path is untested on macOS by the author.**',
    'the German Alerts category reads „Warnhinweise“, and ten of the other languages renamed theirs too',
    '*week to date*, *month to date* and *last month*, and the chart\'s metric menu *cache read*', '`budget 63%`',
    '*Loading…*, *Reading token history…*', '*based on 1 week — a single observation, not a habit*', '*based on 2 weeks — observations, not yet a habit*',
    '*Uzantı Konağı* for the extension host, 延伸模組, 延伸主機 and 受限模式',
    'where a custom price alone priced a model, it equals `costUsd`',
  ]) assert.ok(changed.includes(claim), `the 1.12.0 entry does not say: ${claim}`)
  assert.equal(readManifest<{ contributes: { configuration: Array<{ properties: Record<string, { scope?: string }> }> } }>().contributes.configuration
    .flatMap((s) => Object.entries(s.properties)).find(([k]) => k === 'tokenPace.codexAppServer.mode')?.[1].scope, 'machine')
  assert.equal(nlsDe['configuration.alerts.title'], 'Warnhinweise')
  for (const en of ['week to date', 'month to date', 'last month', 'cache read', 'Loading…', 'Reading token history…',
    'based on {0} week — a single observation, not a habit', 'based on {0} weeks — observations, not yet a habit']) {
    assert.equal(typeof GERMAN[en], 'string', `${en} is not a text of the code`)
  }
  assert.ok(nlsEn['config.statusBar.show.enum.budget'].includes('budget 63%'))

  // Fixed: the jitter the alerts hold, the miss the binary search keeps, the glue of a duration.
  const fixed = section('### Fixed')
  assert.equal(RESET_JITTER_MS, 30_000)
  assert.equal(CODEX_BINARY_MISS_MS, 5 * 60_000)
  for (const claim of ['a reset time within 30 seconds of the one an alert already named is the same cycle now', 'a miss is kept for five minutes, or until `tokenPace.codexBinary` changes',
    '`~18 h 46 min`, `3 d 4 h` and `49 min 00 s` are one run each now', 'in nine languages', '`thisWeek`, `thisMonth`, `lastMonth` and `cacheRead`',
    'kept running after fetching was switched off', 'every fetch started a second, one-shot child']) {
    assert.ok(fixed.includes(claim), `the 1.12.0 entry does not say: ${claim}`)
  }
  assert.ok(readDoc('src/alerts.ts').includes('export function heldIdentityOf('), 'the alerts no longer hold a jittering reset to its cycle')
  assert.ok(readDoc('src/webview/main.ts').includes('const DURATION_GLUE_RE = '), 'the page no longer glues a duration\'s parts')

  // Privacy: the contract rows, the payload's twelve fields, the six keys, the scan's table and its one new literal.
  const privacy = section('### Privacy')
  const credentialRows = READ_CONTRACT.filter((r) => r.file === 'src/credentials.ts').flatMap((r) => r.fields ?? [])
  assert.deepEqual(credentialRows, ['claudeAiOauth', 'accessToken', 'expiresAt'])
  const payloadRow = READ_CONTRACT.find((r) => r.file === 'src/notify.ts')
  assert.equal(payloadRow?.fields?.length, 12)
  assert.equal(NOTIFY_SECRET_KEY_LIST.length, 6)
  assert.deepEqual(NETWORK_SITES.map((r) => r.file), ['src/poller.ts', 'src/notifyChannels.ts', 'src/notifySmtp.ts'])
  assert.ok(DEFAULT_ALLOW.includes('api.telegram.org'))
  for (const claim of ['Since 1.0.0 the macOS Keychain was read after a consent whose text named only the credentials file',
    'only `claudeAiOauth`, its `accessToken` and its `expiresAt` are read', 'an allow-list of twelve fields', 'under six fixed keys',
    'Telegram\'s `api.telegram.org`, on the privacy check\'s allow-list', 'the quota fetch, the notification channels\' one fetch, the SMTP connection']) {
    assert.ok(privacy.includes(claim), `the 1.12.0 entry does not say: ${claim}`)
  }

  // Internal: the versions unchanged, the ledger's count (a literal of history since 1.13 P1, below).
  const internal = section('### Internal')
  // 1.14 P7 (pinned and changed: the live EXPORT_SCHEMA_VERSION → RELEASED_1_13's 4, a figure of this release note).
  assert.deepEqual([RELEASED_1_13.STATE_VERSION, AGENT_TABLES_REVISION, RELEASED_1_13.EXPORT_SCHEMA_VERSION], [8, 10, 4])
  assert.ok(internal.includes(`\`STATE_VERSION\` ${RELEASED_1_13.STATE_VERSION}, \`AGENT_TABLES_REVISION\` ${AGENT_TABLES_REVISION} and \`EXPORT_SCHEMA_VERSION\` ${RELEASED_1_13.EXPORT_SCHEMA_VERSION} are unchanged`))
  for (const m of flat.matchAll(/`(STATE_VERSION|AGENT_TABLES_REVISION|EXPORT_SCHEMA_VERSION)` (\d+)/g)) {
    const want = m[1] === 'STATE_VERSION' ? RELEASED_1_13.STATE_VERSION : m[1] === 'AGENT_TABLES_REVISION' ? AGENT_TABLES_REVISION : RELEASED_1_13.EXPORT_SCHEMA_VERSION
    assert.equal(Number(m[2]), want, `the 1.12.0 entry says ${m[1]} ${m[2]}`)
  }
  // 1.13 P1 (pinned and changed: the base read from l10n/rekey.json as d39c2df, the count from its entries, and no pending
  // list on disk): `l10n-rekey.mjs --start a09a405` began 1.13's ledger, emptied the entries and wrote a list at cursor 0
  // for each of the twenty-four, so 1.12's figures are history — the 121 entries of l10n/rekey.json at a09a405 (base
  // d39c2df), a literal from here on, as the 1.12.0 notes shipped it; and no list on disk is one of 1.12's ledger.
  assert.ok(internal.includes('1.12\'s holds 121 entries since the 1.11.0 release'), '1.12\'s ledger held 121 entries')
  const ledgerBase = (JSON.parse(readDoc('l10n/rekey.json')) as { base: string }).base
  assert.equal(ledgerBase === 'd39c2df' && existsSync(join(ROOT, 'l10n/pending')) && readdirSync(join(ROOT, 'l10n/pending')).length > 0, false, 'a pending list of 1.12 is on disk: the join is not done')

  // Claims the notes must not make: nothing beyond an AI agent's reading, no live test of a channel or of Codex, no
  // path, file, secret, review or date of the build.
  for (const never of [/professional/i, /native[- ]quality/i, /proofread/i, /certified/i, /fluent/i, /review/i, /tried with Codex/i, /tested with (a signed-in )?Codex/i,
    /tried (live )?(with|on|against) (Slack|Discord|Telegram|ntfy|Mattermost|Rocket\.Chat|Microsoft Teams)/i, /(?<!un)tested on macOS/i, /on a Mac by the author/i]) {
    assert.equal(never.test(entry), false, `the 1.12.0 entry says ${never}`)
  }
  for (const never of [/\/home\//, /plan-1\.\d+/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//, /[A-Za-z]:\\/, /\/tmp\//, /package\.json/, /worktree/i, /Review [123L]\b/, /\d{4}-\d{2}-\d{2}/]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 1.12.0 entry mentions ${never}`)
  }
})

/**
 * 1.12 P11: the sentences the documentation package added or corrected where a reader looks — notifications.md read
 * against the code (the samples rendered by `payloadOf`, the bodies by the channels' own builders, the secrets bound to
 * their host, the channels not tried live), quota-sources.md (the Keychain's waits, the gate's leftover-file case, the
 * standing child's overlap, the push write-back, a follower), privacy.md, settings.md (the renamed Alerts categories),
 * commands.md, troubleshooting.md, budgets-alerts.md, languages.md (the 1.12 paragraph, D2, D8, D9, D14), export.md,
 * numbers.md, agents.md, development.md and the README — each held to the code where the code decides it.
 */
test('the pages carry the sentences of the 1.12 documentation package, held to the code (1.12 P11)', (t) => {
  const notify = require('../src/notify') as typeof import('../src/notify')
  const channels = require('../src/notifyChannels') as typeof import('../src/notifyChannels')
  const { HELPER_TIMEOUT_MS, HELPER_TIMEOUT_USER_MS, KEYCHAIN_QUIET_MS } = require('../src/credentials') as typeof import('../src/credentials')
  const { RESET_JITTER_MS } = require('../src/resetRule') as typeof import('../src/resetRule')
  const { STORED_MEMENTO_KEYS } = require('../src/storage') as typeof import('../src/storage')

  // notifications.md: the samples are what payloadOf builds — the English texts, the JSON key for key.
  const page = flatText(doc.notifications)
  const tcfg: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
  const now = Date.UTC(2026, 8, 27, 11, 59)
  const base: import('../src/notify').NotificationEvent = {
    event: 'quotaThreshold', identity: 'quotaThreshold:claude:session:x', provider: 'claude', program: null, windowLabel: '5 h', windowKind: 'session',
    percent: 82, resetsAt: Date.UTC(2026, 8, 27, 14, 0), etaAt: null, since: null, atLeastMs: null, wait: null, at: now,
  }
  const agent = { provider: null, program: 'claudeCode' as const, windowLabel: null, windowKind: null, percent: null, resetsAt: null }
  const [threshold, waiting, done, pace] = underLocale(undefined, () => [
    notify.payloadOf([base], { tcfg, now }),
    notify.payloadOf([{ ...base, ...agent, event: 'agentWaiting', wait: 'permission', since: Date.UTC(2026, 8, 27, 11, 58) }], { tcfg, now }),
    notify.payloadOf([{ ...base, ...agent, event: 'agentDone', atLeastMs: 14 * 60_000 + 20_000 }], { tcfg, now }),
    notify.payloadOf([{ ...base, event: 'paceWarning', percent: 64, etaAt: Date.UTC(2026, 8, 27, 13, 30) }], { tcfg, now }),
  ])
  for (const quote of [`> **${threshold.title}**\n> ${threshold.text}`, `> **${waiting.title}**\n> ${waiting.text}`, `> ${done.text}`, `> ${pace.text}`]) {
    assert.ok(doc.notifications.includes(quote), `docs/notifications.md does not quote the message as payloadOf builds it: ${quote}`)
  }
  const at = doc.notifications.indexOf('```json\n')
  assert.deepEqual(JSON.parse(doc.notifications.slice(at + 8, doc.notifications.indexOf('\n```', at))), threshold.json, 'the sample JSON is not what payloadOf builds')
  // The bodies the page names, as the channels build them.
  const teams = JSON.parse(channels.webhookBody('teams', threshold)) as { attachments: Array<{ contentUrl: unknown; content: { version: string; body: unknown[] } }> }
  assert.deepEqual([teams.attachments[0].contentUrl, teams.attachments[0].content.version, teams.attachments[0].content.body.length], [null, '1.2', 2])
  const telegram = JSON.parse(channels.telegramBody('-100123', threshold)) as Record<string, unknown>
  assert.deepEqual([telegram.link_preview_options, 'parse_mode' in telegram], [{ is_disabled: true }, false])
  assert.deepEqual([channels.ntfyPriority(waiting), channels.ntfyPriority(threshold)], [4, 3])
  assert.ok(readDoc('src/notifySmtp.ts').includes("minVersion: 'TLSv1.2'"), 'the SMTP connection no longer asks for TLS 1.2: say so in the docs')
  const services = ['Slack', 'Discord', 'Microsoft Teams', 'Mattermost', 'Rocket.Chat']
  assert.deepEqual(services.map((s) => readDoc('src/notifyHost.ts').includes(`'${s}'`)), services.map(() => true), 'the setup no longer names the five presets')
  for (const claim of [
    // The channels not tried live, named (§5 step 4(i)) — the page's older sentence stays beside it.
    `Not yet tried live by the author: the generic webhook, ${services.join(', ')}, Telegram, ntfy and e-mail over SMTP.`,
    'built from the service\'s documentation, not tried by the author',
    // The services' UI paths as their pages gave them, and which one was not checked (P9-D1).
    // 1.13 P8 (pinned and changed: "could not be read that day, so": L7 (c), the page re-tried — 403 again).
    'Discord\'s help page could not be read that day, nor on 2026-09-29, so its path is not checked — none of them was followed in the services\' apps by the author',
    '*Activate Incoming Webhooks*, then *Add New Webhook to Workspace*', '*When a Teams webhook request is received*',
    '*Product menu → Integrations → Incoming Webhook*, *Add Incoming Webhook*', '*Manage → Workspace → Integrations*, *New*, the *Incoming* tab',
    '`@name` for a public Telegram channel',
    // A stored secret is bound to its host (Review 3 F1, F2).
    'Where a secret is stored already for the host this setup allows, its box says *Leave empty to keep the stored one.* A stored secret belongs to the host you allowed it for',
    'a secret the channel cannot do without has to be typed again, one it can do without (the webhook\'s secret header, the ntfy token) is deleted on *Allow* when you leave its box empty, and a preset never keeps the generic webhook\'s header value',
    // Review L's common part: what stays as it is in every language.
    'the services\' names (Slack, Discord, Microsoft Teams, Mattermost, Rocket.Chat, Telegram, ntfy), the event ids and the setting fields stay as they are in every language',
    // The channels' facts of P7 and P8.
    'Microsoft Teams an Adaptive Card of version 1.2 with `contentUrl` null', 'Telegram plain text without a link preview (`link_preview_options`, no `parse_mode`)',
    '(priority 4 for `quotaExhausted` and `agentWaiting`, 3 otherwise)', 'a `429` without a number of seconds there pauses nothing',
    'The connection is TLS 1.2 or newer, and its certificates are always verified',
    '[Settings Sync documentation](https://code.visualstudio.com/docs/configure/settings-sync) covers it under *Troubleshoot credential-store issues*',
  ]) assert.ok(page.includes(claim), `docs/notifications.md does not say: ${claim}`)
  // The settings table's Telegram row says the same.
  assert.ok(doc.settings.includes('| `notifications.telegram` | `{ chatId: "" }` | The chat your bot sends to — a number, or `@name` for a public Telegram channel |'))

  // quota-sources.md: the Keychain's waits, the gate's leftover file (Review 2 F11), untried as gateClosed (P5-O3), the
  // overlap (R2-F15), the push written back (R2-F8), a follower keeps no child — true since 1.0.0, and said again.
  // The macOS box is a block quote: its markers are taken out before the words are compared.
  const quota = flatText(doc.quotaSources.replace(/\n> ?/g, '\n'))
  assert.deepEqual([HELPER_TIMEOUT_USER_MS, HELPER_TIMEOUT_MS, KEYCHAIN_QUIET_MS], [30_000, 5_000, 1_000])
  assert.equal(sourceConstant('src/appServer.ts', 'APP_SERVER_TIMEOUT_MS'), 20_000)
  for (const claim of [
    'A fetch by hand waits up to 30 seconds for the Keychain\'s answer — time to answer macOS\'s question —; a read in the background, and Linux\'s `secret-tool`, 5 seconds.',
    '`gateClosed` (only a fetch by hand reads it now — also before the first one in this window)',
    'a fetch in the background skips the Keychain and takes the token of `~/.claude/.credentials.json` if that file holds a current one, which on a Mac may be another setup\'s leftover of another account: a fetch by hand may then show one account\'s quota and a fetch in the background another.',
    'so for at most the 20 seconds such a question may take, that child can run beside the restarted standing one: never two children for one read',
    'In the default `persistent` mode each rate-limit update the app-server pushes is written the same way — the provider\'s answer verbatim, as for a fetch.',
    // 2.1.3 F1 (review R5-7): Codex's own push, one limit's windows, merged and not written back.
    'A push of one limit\'s windows alone, the shape Codex sends (2.1.3), is not a whole answer and is not written; the next fetch writes the file.',
    'since 2.1.3 the pushed windows replace the ones they update, and every other window of the last reading (another limit\'s, a slot the push left out), its credits and its plan stay.',
    'A window that follows keeps no child',
    '**The macOS Keychain path is untested on macOS by the author.**',
  ]) assert.ok(quota.includes(claim), `docs/quota-sources.md does not say: ${claim}`)
  const qm = readDoc('src/quotaManager.ts')
  assert.ok(qm.includes("if (!this.leader) return 'follower'") && qm.includes('this.writeBack(\'codex\', params, state)'), 'a follower keeps a child, or a push is not written back: say so in the docs')
  assert.equal(readDoc('src/credentials.ts').includes("const limit = occasion === 'userAction' ? HELPER_TIMEOUT_USER_MS : HELPER_TIMEOUT_MS"), true)

  // privacy.md: the secret storage among the writes, the read contract's 1.12 rows, a prompt never sent from a message.
  const privacy = flatText(doc.privacy)
  for (const claim of [
    'Beside the files, since 1.12, a notification channel\'s secrets are written into VS Code\'s secret storage on this machine — only by *Set Up a Notification Channel…*',
    'Since 1.12 two more readers are in it: the credentials document\'s parser, held to `claudeAiOauth`, its `accessToken` and its `expiresAt`, and the notification payload\'s builder, held to the twelve fields of an event',
    'never by a timer, a command, a link or a message\'s button',
  ]) assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  assert.equal(READ_CONTRACT.find((r) => r.file === 'src/notify.ts')?.fields.length, 12)

  // settings.md and languages.md: the ten renamed Alerts categories, against the manifests and 1.11's titles. 1.13 P2
  // (pinned and changed: every language of the registry): the languages of 1.12 — the three of 1.13 name their categories
  // once they are written, and 1.12's sentence is about the twenty-four.
  for (const l of LANGUAGES_1_12.filter((e) => e.id !== 'en')) {
    const nls = JSON.parse(readDoc(`package.nls.${l.id}.json`)) as Record<string, string>
    const [alerts, notifications] = [nls['configuration.alerts.title'], nls['configuration.notifications.title']]
    assert.notEqual(alerts, notifications, `${l.id}: one name for the alerts and the notifications`)
    const renamed = alerts !== ALERTS_TITLE_1_11[l.id]
    assert.equal(renamed, l.id === 'de' || (RENAMED_ALERTS_1_12 as readonly string[]).includes(l.id), `${l.id}: the Alerts category ${renamed ? 'was' : 'was not'} renamed`)
    if (renamed) assert.ok(notifications.startsWith(ALERTS_TITLE_1_11[l.id]), `${l.id}: the old Alerts name is not the notifications' word`)
  }
  assert.ok(flatText(doc.settings).includes('In German („Warnhinweise“, before „Benachrichtigungen“) and in ten of the twenty-four other languages the Alerts category has a new name since 1.12, because its old name is now the notifications\' word'))
  assert.ok(flatText(doc.settings).includes('The rows\' titles, such as *Notifications: Channels*, are made by VS Code from the keys and stay English in every language.'))
  const tenNames = RENAMED_ALERTS_1_12.map((id) => LANGUAGES.find((e) => e.id === id)?.native)
  const languages = flatText(doc.languages)
  // 1.13 P1 (pinned and changed: the count read from l10n/rekey.json's entries — here, in development.md's "It holds …
  // entries" below and in the count's own check): `--start a09a405` emptied the ledger, so 1.12's count is history — the
  // 121 entries of l10n/rekey.json at a09a405 (base d39c2df), a literal from here on.
  const LEDGER_1_12 = 121
  for (const claim of [
    `**In 1.12** the twenty-four languages beyond English and German worked through 1.12's ledger of English changes (${LEDGER_1_12} entries) in four packages of six, each by an AI agent (Claude Opus 5.5); a reading pass by further AI agents followed, one per package, none of them a native speaker`,
    `and ten of them (${tenNames.join(', ')}) renamed their Alerts category for it, because its old name is now the notifications' word: a reader who knew the old name finds the new one in the settings UI's list of categories`,
    'The macOS Keychain\'s name and its buttons ("Always Allow", "Allow") are written as each agent believed macOS shows them in the language, not checked on a Mac; Magyar keeps the English labels in quotation marks.',
    // D14: the open questions — 1.10's and 1.11's named, the one closed, 1.12's per family, none decided.
    '**Open questions.** Neither the questions the 1.10 readers left for native speakers nor those of 1.11 are answered in 1.12 — one is closed by a fact: VS Code itself writes 受限模式 for Restricted Mode in Traditional Chinese —',
    'In French, Spanish, Brazilian Portuguese, Italian and Romanian:', 'In Polish, Czech, Russian and Ukrainian:', 'In Dutch, Danish, Swedish and Norwegian:',
    'In Finnish and Hungarian:', 'In Japanese, Korean and the two Chinese variants:', 'And in Turkish, Greek, Hindi, Indonesian and Vietnamese, each of a family of its own here:',
    'None of them is decided by an agent.',
    // D2 (with the countdown's `m` excepted — P2-O1), D8, D9.
    // 1.13 P6 (pinned and changed: "The prompt cache's countdown (`4 m 10 s`), which writes `m`, is not one of them: it may
    // still break between its parts." → the sentence of 1.13 B6 — the exception dropped, the countdown one run).
    '`2 min`, `54 %`, `4 m` stay together in every language —, and since 1.12 a duration\'s parts stay together too: `~18 h 46 min`, `3 d 4 h` and `49 min 00 s` are one run each',
    'Since 1.13 so does the prompt cache\'s countdown: `4 m 10 s` and `1 h 2 m` are one run each.',
    'The heat map\'s weekday words are the translation\'s own, four characters at most; the weekday in front of a clock time is, English and German aside, the short form of the language\'s date format. In Danish, Vietnamese and Polish the two differ (`ti.` and `tirs.`, `T3` and `Thứ 3`, `Nd` and `niedz.`), because those forms do not fit the heat map\'s column — `tirs.` and `Thứ 3` are five characters, `niedz.` six; in the other languages they differ at most in case or a full stop.',
    'Turkish writes *Uzantı Konağı* for the extension host and *Kısıtlı Mod* for Restricted Mode, Traditional Chinese 延伸模組 for an extension, 延伸主機 for the extension host and 受限模式 for Restricted Mode',
    // What switches at once: the popups are alerts and messages, the notifications follow the language too.
    'and from then on every Quick Pick, alert, message, dialog and consent text, and every notification Token Pace sends to a channel (1.12)',
  ]) assert.ok(languages.includes(claim), `docs/languages.md does not say: ${claim}`)
  // The facts under D2, D8 and D9: the glue rule and the countdown's `m`, the weekday forms per language, the terms.
  const main = readDoc('src/webview/main.ts')
  // 1.13 P6 (pinned and changed: `(?:d|h|min)` → `(?:d|h|min|m)` in both groups — §3 B6): the countdown's parts glued.
  assert.ok(main.includes(String.raw`const DURATION_GLUE_RE = /(\d\u00a0(?:d|h|min|m)) (?=\d+\u00a0(?:h|min|m|s)(?!\p{L}))/gu;`), 'DURATION_GLUE_RE no longer glues d, h, min and m to a following part: say so in the docs')
  assert.equal(languages.includes('it may still break between its parts'), false, 'languages.md still excepts the countdown')
  assert.equal(countdownText(250_000), '4 m 10 s')
  assert.equal(countdownText(3_720_000), '1 h 2 m')
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const graphemes = (s: string): number => [...new Intl.Segmenter().segment(s)].length
  const norm = (s: string): string => s.toLowerCase().replace(/\.$/, '')
  const differ: string[] = []
  // 1.13 P2 (pinned and changed: every language of the registry): the twenty-four of 1.12, whose sentence this is.
  // 2.1.2 C2 (audit A6-3): the weekday forms are Intl's — CLDR 48's words (CLDR 47 writes Vietnamese `Th 2`, which would
  // fit the column): compared under CLDR 48 or later only.
  if (!CLDR_HOLDS) t.diagnostic(`the weekday forms of da, pl and vi not compared with Intl: ${CLDR_SKIP}`)
  else for (const l of LANGUAGES_1_12.filter((e) => e.id !== 'en' && e.id !== 'de')) {
    const b = JSON.parse(readDoc(`l10n/bundle.l10n.${l.id}.json`)) as Record<string, string>
    const f = new Intl.DateTimeFormat(l.locale, { timeZone: 'UTC', weekday: 'short' })
    const intl = days.map((_, d) => f.format(Date.UTC(2026, 8, 6 + d, 12)))
    if (days.some((k, d) => norm(b[k]) !== norm(intl[d]))) {
      differ.push(l.id)
      assert.ok(intl.some((w) => graphemes(w) > 4), `${l.id}'s weekday forms differ though they would fit the heat map's column`)
    }
  }
  if (CLDR_HOLDS) assert.deepEqual(differ.sort(), ['da', 'pl', 'vi'])
  const count = (id: string, word: string): number => [`l10n/bundle.l10n.${id}.json`, `package.nls.${id}.json`].map((f) => readDoc(f).split(word).length - 1).reduce((a, b) => a + b, 0)
  assert.ok(count('tr', 'Uzantı Konağı') >= 1 && count('tr', 'Kısıtlı Mod') >= 1 && count('tr', 'uzantı ana bilgisayarı') === 0)
  assert.ok(count('zh-tw', '延伸模組') >= 1 && count('zh-tw', '延伸主機') >= 1 && count('zh-tw', '受限模式') >= 1 && count('zh-tw', '擴充功能') === 0 && count('zh-tw', '限制模式') === 0)

  // commands.md, troubleshooting.md, budgets-alerts.md, export.md, numbers.md, agents.md.
  const commands = flatText(doc.commands)
  assert.ok(commands.includes('the markdown report, the alerts, notifications and dialogs and the agent hook\'s setup document — follows that setting at once'))
  assert.ok(commands.includes('the decisions (since 1.12 the macOS Keychain\'s among them), the notification channels'))
  assert.ok(STORED_MEMENTO_KEYS.consent.includes('networkConsentKeychain') && STORED_MEMENTO_KEYS.notifications.includes('tokenPace.notifyConsent'))
  const trouble = flatText(doc.troubleshooting)
  assert.ok(doc.troubleshooting.includes('\n## Notifications\n'))
  for (const claim of ['Answer macOS\'s question within thirty seconds; a later answer ends that fetch without the Keychain — fetch by hand again',
    '| `paused until … (429)` in the diagnostics |', '| timeout | No answer within 15 seconds, for e-mail within 30 |', '| TLS error |', '| network error |',
    '| refused by the server (`refused 535` in the diagnostics) |', '| incomplete setup |', '| its host changed since you allowed it (`consent no (host changed)`) |',
    'A Quick Pick, a dialog, an alert or another message that was open at the switch keeps its language until it closes']) {
    assert.ok(trouble.includes(claim), `docs/troubleshooting.md does not say: ${claim}`)
  }
  for (const en of ['timeout', 'TLS error', 'network error', 'refused by the server', 'incomplete setup', 'its host changed since you allowed it']) {
    assert.equal(typeof GERMAN[en], 'string', `${en} is not a failure word of the code`)
  }
  assert.deepEqual([notify.NOTIFY_TIMEOUT_MS, sourceConstant('src/notifySmtp.ts', 'SMTP_SEND_TIMEOUT_MS')], [15_000, 30_000])
  assert.equal(RESET_JITTER_MS, 30_000)
  assert.ok(flatText(doc.budgetsAlerts).includes('Since 1.12 a reset time that moved by no more than 30 seconds between two readings — Claude Code\'s usage cache writes it with sub-second jitter — is held to the cycle it already names, so the readings of one cycle raise one alert, not one each.'))
  const exp = flatText(doc.export)
  for (const claim of ['since 1.12 the Codex app-server\'s line, `codex connection — mode persistent · state ready · restarts 0 in the last hour · pushes 3 · last push 42 s ago`',
    'the credentials\' line, `credentials — source keychain · keychain allowed` — where the token came from, by a name, never the token',
    'a section `## Notifications` with one line per channel', '(no setting holds a key or a secret to begin with)',
    'The notification settings\' fields that name a host or an address — `host`, `user`, `from`, `to`, `chatId` and `server` — read `set` or `not set` (1.12).',
    'the consent decisions (the keep-warm consent and, since 1.12, the macOS Keychain\'s among them)', 'the notification channels (1.12, with the number of channels set up',
    // 1.13 P8 (pinned and changed: "whether VS Code deletes an extension's secrets when it is uninstalled is not traced"):
    // L7 (b), read in VS Code 1.139.1's own code — no step of an uninstall deletes a secret.
    'which VS Code does not clear when an extension is uninstalled (a secret goes only when the extension deletes it — VS Code 1.139.1\'s code, read on 2026-09-29): remove your channels first']) {
    assert.ok(exp.includes(claim), `docs/export.md does not say: ${claim}`)
  }
  assert.ok(readDoc('src/diagnostics.ts').includes("const NOTIFY_ADDRESS_FIELDS: readonly string[] = ['host', 'user', 'from', 'to', 'chatId', 'server']"))
  assert.equal(exp.includes('there is no key or endpoint setting'), false)
  assert.ok(flatText(doc.numbers).includes('poll interval, or each update the app-server pushes (1.12, the default `persistent` mode) — consent required'))
  assert.ok(flatText(doc.agents).includes('The hook\'s waits also feed the notification `agentWaiting` when you list it in `tokenPace.notifications.events` (1.12) — a permission wait of a session itself, or its wait for your answer while its turn is open, standing a minute while the window is not focused; an agent\'s wait is not sent'))
  assert.equal(notify.AGENT_WAIT_AFTER_MS, 60_000)
  assert.ok(readDoc('src/notify.ts').includes("if (!h || h.agentId !== null || (h.wait !== 'permission' && h.wait !== 'input')) continue"), 'an agent\'s wait is sent: say so in the docs')

  // development.md: the frame's 1.12 names, the ledger's count, the scan's table, the e2e's notification check.
  const dev = flatText(doc.development)
  const frame = readDoc('test/l10n.languages.test.ts')
  for (const name of ['NAMES_OF_1_12', 'FIELD_IDS_OF_A_KEY', 'SESSION_NAME_PAGE_FIELDS', 'SESSION_NAME_KEYS']) {
    assert.ok(frame.includes(`export const ${name}`), `the frame no longer has ${name}`)
    assert.ok(dev.includes(`\`${name}\``), `docs/development.md does not name ${name}`)
  }
  for (const claim of ['In 1.12 the frame learned three things before a single 1.12 text was written, and three more while the languages were made.',
    '`FIELD_IDS_OF_A_KEY` — a key that names a setting\'s fields by their ids keeps them in English', 'beside `SAME_IN_EVERY_LANGUAGE` and `ADDED_AT_THE_JOIN`',
    'the kept-names guard — every name of `NAMES_OF_1_12` and the word `security` (macOS\'s tool) stand in a value at least as often as in its key',
    'the seventeen notification texts carry no `*`, `_`, `~` or backtick their English lacks',
    `It holds ${LEDGER_1_12} entries`, 'at the join `PENDING_ALLOWED` went back to false and `node scripts/nls-sources.mjs --check --strict` became the gate again',
    'src/\'s network call sites against NETWORK_SITES', 'asks `notifyCheck()` — `noChannel` with no channel set up, no request made —',
    'No test reaches the network: the fetch and the sockets are injected, and a static test holds `test/` free of a real service\'s host.']) {
    assert.ok(dev.includes(claim), `docs/development.md does not say: ${claim}`)
  }
  // 1.13 P1 (pinned and changed: the join flag false): 1.12's join set it false, and `--start a09a405` turned it true again
  // for 1.13's lists until 1.13's join (P7) — history in development.md; test/languages.test.ts's join test holds the
  // flag to the lists on disk.
  assert.ok(/^export const PENDING_ALLOWED: boolean = (true|false)$/m.test(frame), 'the frame no longer declares the join flag on one line')
  assert.ok(readDoc('test-e2e/suite/index.ts').includes("assert.equal(await extensionApi().notifyCheck(), 'noChannel')"))

  // The README: the bullet, the privacy line of §0a.9, the credentials' places (Review 3 D1), the index rows.
  const readme = flatText(README)
  for (const claim of ['* **Notifications to your phone, a chat or your mail, off by default**', '→ [Notifications](docs/notifications.md)',
    'and, only if you set one up, the notification channel you chose',
    'the access token is read only then — from `CLAUDE_CODE_OAUTH_TOKEN`, on macOS the Keychain item Claude Code keeps it in (after a question of its own), `~/.claude/.credentials.json`, on Linux the Secret Service —',
    'and a notification channel\'s secrets into VS Code\'s secret storage', 'on a network call site outside its table',
    '| [Privacy](docs/privacy.md) | Every file read, everything never touched, the quota fetch and the notification channels you set up |']) {
    assert.ok(readme.includes(claim), `README.md does not say: ${claim}`)
  }

  // dashboard.md (collect R1-F4, the lead's decision: the chip names the choice, the caption and the rows the span),
  // status-bar-states.md (the noToken row's Keychain case), quota-cache-format.md (the push written back, R2-F8).
  assert.ok(flatText(doc.dashboard).includes('the chip names the choice, and the span keeps its own name where it is shown — the Tokens section\'s rows *This week* and *This month*, and the range line of the Quick Pick and the markdown document (`This week · 2026-09-21 → 2026-09-27`)'))
  assert.ok(readDoc('src/textViews.ts').includes('${vm.range.label} · ${vm.range.from} → ${vm.range.to}') && readDoc('src/stats.ts').includes("periodRow(ctx, t('This week'), weekFrom, today)"))
  assert.ok(flatText(STATES).includes('on macOS also when a fetch in the background skipped the Keychain, which it reads only after a fetch by hand (1.12)'))
  assert.ok(flatText(readDoc('docs/quota-cache-format.md')).includes('after each rate-limit update the Codex app-server pushes, its `body` then that push\'s parameters as the app-server sent them'))

  // The old claims stand nowhere a reader looks (§4 P11 item 4) — and "a follower keeps no child" stays true (above).
  const log = readDoc('CHANGELOG.md')
  const entry = log.slice(log.indexOf('\n## 1.12.0'), log.indexOf('\n## 1.11.0'))
  const pages: Array<[string, string]> = [['CHANGELOG.md 1.12.0', entry], ['README.md', README], ['docs/status-bar-states.md', STATES],
    ...Object.entries(doc).map(([k, v]): [string, string] => [`docs/${k}`, v]),
    ...readdirSync(join(ROOT, 'media/walkthrough')).map((f): [string, string] => [`media/walkthrough/${f}`, readDoc(`media/walkthrough/${f}`)])]
  for (const [name, text] of pages) {
    for (const stale of ['The default `oneShot`', 'using the accessToken from ~/.claude/.credentials.json', 'a record, not a habit', 'only from `~/.claude/.credentials.json`',
      'the one outbound call', '**Persistent app-server.**', 'there is no key or endpoint setting', 'a link or a notification', 'every notification and dialog',
      'every Quick Pick, notification, dialog', 'or a notification keeps the language', 'Followers keep no child. The default']) {
      assert.equal(flatText(text).includes(stale), false, `${name} still says: ${stale}`)
    }
  }
})

test('the German pass: every interface text the 1.12 pages quote has the German counterpart the glossary names (1.12 P11, §6)', () => {
  // The words the pages quote of the interface — the settings' categories, the commands, the failure words, the setup's
  // box, the chips — and the German the build carries for each, in §6's words.
  for (const [key, de] of [['configuration.alerts.title', 'Warnhinweise'], ['configuration.notifications.title', 'Benachrichtigungen (Telefon, Chat, E-Mail)'],
    ['command.notifications.setUp.title', 'Benachrichtigungskanal einrichten…'], ['command.notifications.sendTest.title', 'Testbenachrichtigung senden…'],
    ['command.notifications.remove.title', 'Benachrichtigungskanal entfernen…'], ['command.refreshQuota.title', 'Kontingent jetzt abrufen']] as const) {
    assert.equal(nlsDe[key], de, `package.nls.de.json's ${key}`)
  }
  for (const [en, de] of [['timeout', 'Zeitüberschreitung'], ['TLS error', 'TLS-Fehler'], ['network error', 'Netzwerkfehler'], ['refused by the server', 'vom Server abgelehnt'],
    ['incomplete setup', 'unvollständige Einrichtung'], ['its host changed since you allowed it', 'sein Host hat sich geändert, seit Sie ihn erlaubt haben'],
    ['Notification channels', 'Benachrichtigungskanäle'], ['Leave empty to keep the stored one.', 'Leer lassen, um den gespeicherten Wert zu behalten.'],
    ['Token Pace: quota threshold reached', 'Token Pace: Kontingent-Schwelle erreicht'], ['Token Pace: {0} is waiting for you', 'Token Pace: {0} wartet auf Sie'],
    ['{0} is waiting for your permission (since {1}).', '{0} wartet auf Ihre Erlaubnis (seit {1}).'],
    ['{0} finished a turn at {1}, after at least {2}.', '{0} hat um {1} einen Turn beendet, nach mindestens {2}.'],
    ['Allow Token Pace to send notifications to {0}?', 'Token Pace erlauben, Benachrichtigungen an {0} zu senden?'],
    ['week to date', 'diese Woche'], ['month to date', 'dieser Monat'], ['last month', 'letzter Monat'], ['cache read', 'Cache-Lesen'], ['Loading…', 'Wird geladen …']] as const) {
    assert.equal(GERMAN[en], de, `the German of ${en}`)
  }
})

test('the five store pictures are the pages as 1.13 draws them — the picker re-shot with its thirty lines, the other four compared with fresh shots and kept, each at its size (1.12 P11; 1.13 P8)', () => {
  // P11 shot the harness's pages of the fix pass after Review L again (zoomshot, 420 px, 2×) and compared them pixel by
  // pixel with these: 0 differing pixels in all five, so none was replaced. The sizes are the crops the README embeds.
  // 1.13 P8 (pinned and changed: the picker 840 × 1560): re-shot from the join's page with the list uncapped — thirty
  // lines, 840 × 1704, its first 1300 rows identical to 1.12's picture; the tokens, prompt-cache and prompts pictures
  // 0 differing pixels against fresh shots, the dashboard's 556 (sub-pixel antialiasing at the tree's model names,
  // whose identifier has its own span since 1.13 — nothing a reader sees), so all four stay.
  // 2.0 P11 (pinned and changed: the tokens picture 840 × 1660): every one of the five shows the provider switch, which
  // has a third button since 2.0, so all five were shot again from the harness's pages of the fix pass after Review L
  // (`git archive 719f6d2`) and replaced — compared first with the old ones: every one differs in the top row, the
  // dashboard's and the picker's background also by Gemini CLI's quota card. The tokens picture is the Gemini world's
  // All view (`dash-geminiall-dark.html` with its sections narrowed to `tokens`), so that the third table has figures
  // and the cache economy names three providers, cropped 840 × 1972 to its end.
  // 2.1.3 (pinned and changed, F6 R8b-11: the prompt-cache picture 840 × 912 → 840 × 871): its last line was cut by the
  // picture's edge; cropped losslessly below the second session's heading, its pixels above unchanged.
  for (const [file, w, h] of [['screenshot-dashboard.png', 840, 3200], ['screenshot-tokens.png', 840, 1972], ['screenshot-prompt-cache.png', 840, 871],
    ['screenshot-prompts.png', 840, 800], ['screenshot-languages.png', 840, 1704]] as const) {
    const png = readFileSync(join(ROOT, 'media', file))
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [w, h], `media/${file}`)
    assert.ok(README.includes(`](media/${file})`), `the README does not embed media/${file}`)
  }
})

test('the lease\'s heartbeat as quota-sources.md explains it — thirty seconds, ninety ahead, a crashed window at once, a hung one ninety seconds after its last renewal, each taken at the next check —, from lease.ts\'s own constants; the Keychain\'s first read in a VS Code window (1.13 B7 rule 4, §0a.4; B1)', () => {
  const { LEASE_RENEW_MS, LEASE_TTL_MS } = require('../src/lease') as typeof import('../src/lease')
  assert.deepEqual([LEASE_RENEW_MS, LEASE_TTL_MS], [30_000, 90_000], 'the lease\'s interval or TTL moved: say so in quota-sources.md')
  const q = flatText(doc.quotaSources)
  for (const claim of [
    'The lease is an advisory file in `globalStorage` holding a pid, a random id and an expiry. The expiry is its heartbeat: the leading window renews the lease every thirty seconds for ninety seconds ahead, and every other window checks it every thirty seconds and takes it over once its expiry has passed or its window\'s process is gone.',
    // §0a.4's sentence. 1.13 P8 (pinned and changed: "…; one that hangs, within ninety seconds." — Review 2 F7): the
    // takeover as the constants make it — freed at once or LEASE_TTL_MS after the last renewal, taken at the next check,
    // within one LEASE_RENEW_MS.
    'A window that crashed gives the lease up at once — another window takes it at its next check, within thirty seconds —; one that hangs holds it until ninety seconds after its last renewal, and another window takes it at its next check after that, within thirty seconds more.',
    // 1.12's sentence on the orphan app-server stays (§7a Q20: Token Pace kills no process by a pid it read).
    'Only an extension host killed outright runs no exit handler: the child\'s input then closes, which a stdio server answers by ending — whether `codex app-server` does was not tested.',
    // B1 (L1) in the docs: the Keychain's first read is per VS Code window.
    'the first Keychain read in a VS Code window happens only at a fetch you started',
  ]) assert.ok(q.includes(claim), `docs/quota-sources.md does not say: ${claim}`)
  assert.ok(flatText(doc.settings).includes('and in a VS Code window first only when you fetch by hand'), 'docs/settings.md\'s Keychain row does not say "a VS Code window"')
})

// ---------------------------------------------------------------------------
// 1.13 P8 (§4 P8, §3 A7, B6, B8, B9): the release notes, the pages' right-to-left sentences, the German pass
// ---------------------------------------------------------------------------

/** 1.13 P8: the three languages of 1.13 — read from the registry, never a list of this file's own. */
const RTL_1_13 = LANGUAGES.filter((e) => e.dir === 'rtl')

test('the 1.13.0 release notes: the newest entry, its date set at publish, Added, Changed, Fixed and Internal in order, the three languages and the direction as the code has them, the leftovers, the versions, the ledger read from the file, nothing unverified (1.13 P8)', () => {
  const { languageDir, intlTag } = require('../src/languages') as typeof import('../src/languages')
  const { LEASE_RENEW_MS, LEASE_TTL_MS } = require('../src/lease') as typeof import('../src/lease')
  const log = readDoc('CHANGELOG.md')
  // 1.14 P9 (pinned and changed: the newest entry): 1.14.0 stands above it since 1.14 — the 1.13.0 entry is read by its
  // heading, and the entry above it is 1.14.0's.
  const first = log.indexOf('\n## 1.13.0 ')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  assert.ok(headingOf('1.14.0').test(log.slice(0, first)), 'the 1.14.0 entry does not stand above the 1.13.0 entry, undated')
  // The release cadence: the date is set at publish; 1.12.0 and 1.11.0 below it, undated.
  assert.match(entry, /^\n## 1\.13\.0 — (?:<date set at publish>|\d{4}-\d{2}-\d{2}(?: \(first published with [0-9.]+\))?)\n\n\*\*/, 'the 1.13.0 CHANGELOG entry is not there with its date left for the publish, or does not open with its summary')
  assert.ok(headingOf('1.12.0', true).test(log.slice(second)), 'the 1.12.0 entry does not follow, undated')
  assert.ok(headingOf('1.11.0').test(log), 'the 1.11.0 entry is gone or dated')
  const flat = flatText(entry)
  const heads = ['### Added', '### Changed', '### Fixed', '### Internal']
  const order = heads.map((h) => flat.indexOf(h))
  assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'the 1.13.0 entry\'s sections are missing or out of order')
  assert.equal(flat.includes('### Privacy'), false, 'the 1.13.0 entry has a Privacy section: 1.13 reads and writes nothing new (§0a)')
  const section = (h: string): string => { const at = heads.indexOf(h); return flat.slice(order[at], at + 1 < heads.length ? order[at + 1] : undefined) }

  // Added: the three from the registry — their native names by code point, their English names, their flags, their
  // direction —, the count, the picker's length, the translators, the digits and the calendar as intlTag pins them.
  assert.deepEqual(RTL_1_13.map((e) => [e.id, [...e.native].map((c) => c.codePointAt(0)?.toString(16)), e.flag]), [
    ['ar', ['627', '644', '639', '631', '628', '64a', '629'], 'eg'],
    ['he', ['5e2', '5d1', '5e8', '5d9', '5ea'], 'il'],
    ['fa', ['641', '627', '631', '633', '6cc'], 'ir'],
  ])
  assert.deepEqual(LANGUAGES.filter((e) => languageDir(e.id) === 'rtl').map((e) => e.id), ['ar', 'he', 'fa'])
  assert.deepEqual([LANGUAGES.length, properties['tokenPace.language'].enum?.length], [29, 30])
  const added = section('### Added')
  const named = underLocale(undefined, () => RTL_1_13.map((e) => `${languageName(e.id)} (${e.native})`))
  assert.ok(added.includes(`**Three languages written from right to left.** ${named[0]}, ${named[1]} and ${named[2]} — twenty-nine languages, thirty lines in the list with *Automatic*`))
  assert.deepEqual(RTL_1_13.map((e) => FLAG_COUNTRY[e.flag]), ['Egypt', 'Israel', 'Iran'])
  for (const claim of [
    'The flags are Egypt\'s for Arabic, Israel\'s for Hebrew and Iran\'s for Persian, simplified drawings, never mirrored',
    'Microsoft has no language pack for any of the three — a community pack for Arabic exists, not tried by the author —',
    '**These translations were made by AI agents (Claude Fable 5.1 for Arabic, Claude Opus 5.5 for Hebrew and Persian) from the English text, with the German as a second reference',
    'no direction mark and no digit of another script in a translation', 'not by native speakers**',
    '**The dashboard mirrored.**', '`←` opening a node and `→` closing it', 'the quota bars, which fill from the right',
    'The charts are not mirrored, as design guidance for right-to-left layouts has it, so time runs from left to right in them: the daily bars, the sparklines, the year strip, the hour strip and the weekday grid',
    'one left-to-right unit with its marks where they belong — `~25%`, `⚠ 3.2M` —, and a range the page writes reads from the right, with `←`',
    '**The digits 0–9 and the Gregorian calendar** in all three languages, chosen or under `auto`',
  ]) assert.ok(added.includes(claim), `the 1.13.0 entry does not say: ${claim}`)
  assert.deepEqual(RTL_1_13.map((e) => intlTag(e.locale, e.id)), ['ar-u-ca-gregory-nu-latn', 'he-u-ca-gregory-nu-latn', 'fa-u-ca-gregory-nu-latn'])
  assert.equal(intlTag('ar-EG', 'ar'), 'ar-EG-u-ca-gregory-nu-latn')
  assert.equal(new Intl.DateTimeFormat('fa').resolvedOptions().calendar, 'persian', 'Persian\'s own calendar is no longer the Solar Hijri one: say so in the notes')
  assert.ok(/[۰-۹]/.test(new Intl.NumberFormat('fa').format(1234567.25)), 'Persian\'s own digits are no longer Persian: say so in the notes')
  assert.equal(new Intl.NumberFormat(intlTag('fa', 'fa')).format(1234567.25), '1,234,567.25')

  // Changed: the marks on VS Code's surfaces, the notification's mark, and L1–L5 as the manifest and the bundles have them.
  const changed = section('### Changed')
  const bidi = readDoc('src/bidi.ts')
  for (const c of ["export const LRI = '\\u2066'", "export const RLI = '\\u2067'", "export const PDI = '\\u2069'", "export const RLM = '\\u200F'",
    'export const BIDI_CONTROLS = /[\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]/u']) {
    assert.ok(bidi.includes(c), `src/bidi.ts no longer declares ${c}: say so in the notes`)
  }
  for (const claim of [
    '**Token Pace\'s texts on VS Code\'s surfaces carry invisible direction marks in a right-to-left language.**',
    'the status bar, its tooltips, the Quick Pick, messages, dialogs, the InputBox and progress notifications',
    'A text copied from there may carry those invisible marks.',
    'a Quick Pick\'s line, a message and a dialog\'s button have no accessible name of their own, and VS Code gives a screen reader the text they show, marks included',
    '**A notification\'s title and text begin with a right-to-left mark** in Arabic, Hebrew and Persian',
    '**The Keychain setting** says that the first read in *a VS Code window* happens only when you fetch by hand',
    '**The Telegram setting** begins *Sending through a Telegram bot* and speaks of "the @name of a public Telegram channel"',
    '*Set `host`, `user`, `from` and `to` in tokenPace.notifications.email first.*',
    '**The app-server setting** says that *the app-server* ends when VS Code closes',
    '**The German reset times** read „Reset: Do 14:20" instead of „Reset um Do 14:20"', '(„· Reset: Mo 06:00")',
  ]) assert.ok(changed.includes(claim), `the 1.13.0 entry does not say: ${claim}`)
  assert.ok(nlsEn['config.credentials.keychain.description'].includes('The first read in a VS Code window happens only when you fetch by hand'))
  assert.ok(nlsEn['config.notifications.telegram.description'].startsWith('Sending through a Telegram bot.') && nlsEn['config.notifications.telegram.description'].includes('the @name of a public Telegram channel'))
  assert.equal(typeof GERMAN['Set `host`, `user`, `from` and `to` in tokenPace.notifications.email first.'], 'string', 'the e-mail hint is not a text of the code')
  assert.ok(nlsEn['config.codexAppServer.mode.description'].includes('; the app-server ends when VS Code closes'))
  // The German clock as the code prints it: a Thursday two days ahead is "Do 14:20" — two letters, no full stop.
  const { resetClock } = require('../src/time') as typeof import('../src/time')
  const tcfg: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
  const clock = underLocale('de', () => resetClock(Date.UTC(2026, 9, 1, 14, 20), Date.UTC(2026, 8, 29, 9, 0), tcfg))
  assert.equal(clock, 'Do 14:20')
  assert.equal(GERMAN['resets at {0}'].replace('{0}', clock), 'Reset: Do 14:20')
  assert.ok(Object.values(nlsDe).some((v) => v.includes('· Reset: Mo 06:00')), 'the German settings no longer quote „· Reset: Mo 06:00"')

  // Fixed: the countdown glued, as the page's rule has it.
  const fixed = section('### Fixed')
  assert.ok(fixed.includes('**The prompt cache\'s countdown** — `4 m 10 s`, `1 h 2 m` — could break between its parts in a narrow sidebar; it is one run now'))
  assert.deepEqual([countdownText(250_000), countdownText(3_720_000)], ['4 m 10 s', '1 h 2 m'])
  assert.ok(readDoc('src/webview/main.ts').includes(String.raw`const DURATION_GLUE_RE = /(\d\u00a0(?:d|h|min|m)) (?=\d+\u00a0(?:h|min|m|s)(?!\p{L}))/gu;`))

  // Internal: the versions, the files, the ledger's count read from l10n/rekey.json, the frame, the lease, the door.
  const internal = section('### Internal')
  // 1.14 P7 (pinned and changed: the live EXPORT_SCHEMA_VERSION → RELEASED_1_13's 4, a figure of this release note).
  assert.deepEqual([RELEASED_1_13.STATE_VERSION, AGENT_TABLES_REVISION, RELEASED_1_13.EXPORT_SCHEMA_VERSION], [8, 10, 4])
  assert.ok(internal.includes(`\`STATE_VERSION\` ${RELEASED_1_13.STATE_VERSION}, \`AGENT_TABLES_REVISION\` ${AGENT_TABLES_REVISION} and \`EXPORT_SCHEMA_VERSION\` ${RELEASED_1_13.EXPORT_SCHEMA_VERSION} are unchanged`))
  const bundles = readdirSync(join(ROOT, 'l10n')).filter((f) => /^bundle\.l10n\.[a-z-]+\.json$/.test(f))
  assert.equal(bundles.length, 28)
  assert.ok(internal.includes('The three languages are three more of Token Pace\'s own translation files, twenty-eight in all'))
  // 1.14 P1 (pinned and changed: the base read from l10n/rekey.json as a09a405, the count from its entries, and no pending
  // list on disk): `l10n-rekey.mjs --start c036c7c` began 1.14's ledger, emptied the entries and wrote a list at cursor 0
  // for each of the twenty-seven, so 1.13's figures are history — the 11 entries of l10n/rekey.json at c036c7c (base
  // a09a405), a literal from here on, as the 1.13.0 notes shipped it; and no list on disk is one of 1.13's ledger.
  assert.ok(internal.includes('1.13\'s holds 11 entries since the 1.12.0 release (`l10n/rekey.json`, its count read by a test)'), '1.13\'s ledger held 11 entries')
  const ledgerBase = (JSON.parse(readDoc('l10n/rekey.json')) as { base: string }).base
  assert.equal(ledgerBase === 'a09a405' && existsSync(join(ROOT, 'l10n/pending')) && readdirSync(join(ROOT, 'l10n/pending')).length > 0, false, 'a pending list of 1.13 is on disk: the join is not done')
  const frame = readDoc('test/l10n.languages.test.ts')
  assert.ok(frame.includes('export const FIELD_IDS_OF_A_KEY: ReadonlyArray<readonly [string, ReadonlyArray<string>, string]> = []'), 'FIELD_IDS_OF_A_KEY is not empty: the notes say it is retired')
  assert.ok(frame.includes('export const RESET_CLOCK_KEYS'))
  assert.deepEqual([LEASE_RENEW_MS, LEASE_TTL_MS, LEASE_TTL_MS / LEASE_RENEW_MS], [30_000, 90_000, 3])
  for (const claim of ['T16 refuses a direction mark, a digit of another script, an Arabic presentation form and a turned placeholder in any translation',
    'the arrow rule lets a right-to-left language turn `→` into `←`', '`RESET_CLOCK_KEYS` lists the texts whose placeholder may hold a clock with its weekday',
    '`FIELD_IDS_OF_A_KEY` is retired', '`LEASE_RENEW_MS` (30 seconds) and `LEASE_TTL_MS` (three renewals, 90 seconds)',
    '**One door to VS Code\'s messages.**', 'the smoke test in a real window checks the Arabic status bar\'s marks']) {
    assert.ok(internal.includes(claim), `the 1.13.0 entry does not say: ${claim}`)
  }
  assert.ok(readDoc('test-e2e/suite/index.ts').includes("await settings().update('language', 'ar', vscode.ConfigurationTarget.Global)"))

  // Claims the notes must not make: nothing beyond an AI agent's reading, no live test, no path, file, review or date.
  for (const never of [/professional/i, /native[- ]quality/i, /proofread/i, /certified/i, /fluent/i, /review/i, /tried with Codex/i, /(?<!un)tested on macOS/i,
    /tried (live )?(with|on|against) (Slack|Discord|Telegram|ntfy|Mattermost|Rocket\.Chat|Microsoft Teams)/i]) {
    assert.equal(never.test(entry), false, `the 1.13.0 entry says ${never}`)
  }
  for (const never of [/\/home\//, /plan-1\.\d+/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//, /[A-Za-z]:\\/, /\/tmp\//, /package\.json/, /worktree/i, /Review [123L]\b/, /\d{4}-\d{2}-\d{2}/]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 1.13.0 entry mentions ${never}`)
  }
})

test('the pages carry the sentences of the 1.13 documentation package, held to the code — right to left on the page and on VS Code\'s surfaces, the digits and the calendar, the settings, the counts, L7 — and the old claims are gone (1.13 P8)', () => {
  const { languageDir } = require('../src/languages') as typeof import('../src/languages')
  const bundle = (id: string): Record<string, string> => JSON.parse(readDoc(`l10n/bundle.l10n.${id}.json`)) as Record<string, string>
  const nls = (id: string): Record<string, string> => JSON.parse(readDoc(`package.nls.${id}.json`)) as Record<string, string>
  const main = readDoc('src/webview/main.ts')
  const languages = flatText(doc.languages)
  const rtl = languages.slice(languages.indexOf('## Right to left'), languages.indexOf('## How the translations were made'))
  assert.ok(rtl.length > 0, 'docs/languages.md has no "Right to left" section before "How the translations were made"')

  // The page mirrored, by the code that mirrors it: the root's dir, the tree's keys, the page's arrow, the kept boxes.
  assert.deepEqual(LANGUAGES.filter((e) => languageDir(e.id) === 'rtl').map((e) => e.id), ['ar', 'he', 'fa'])
  assert.ok(main.includes("const k = DIR !== 'rtl' ? key : key === 'ArrowLeft' ? 'ArrowRight' : key === 'ArrowRight' ? 'ArrowLeft' : key;"), 'the tree\'s arrows no longer follow the layout: say so in the docs')
  assert.ok(main.includes("return DIR === 'rtl' ? ' ← ' : ' → ';"))
  for (const box of ['<div class="plot" dir="ltr">', '<div class="heat" dir="ltr">', '<div class="hours" dir="ltr">', '<div class="hgrid" dir="ltr">', '<div class="sparkbox" dir="ltr">']) {
    assert.ok(main.includes(box), `the page no longer keeps ${box} left to right: say so in the docs`)
  }
  assert.equal(sourceConstant('src/webview/main.ts', 'FIGURE_WHOLE_MAX'), 24)
  for (const claim of [
    '**The dashboard is mirrored.** Chosen, the page is laid out from the right — `dir="rtl"` on the page, set again at a switch without a reload',
    'a table\'s first column stands at the right and its figure columns at the left edge',
    'the flag stands at the row\'s left end with its list under it, each language\'s own name in its own direction',
    '`←` opens a closed node or moves to its first child while `→` closes it or moves up',
    'the quota bars fill from the right, the elapsed-time mark placed from the right too',
    'What a screen reader reads is unchanged: the mirror is the stylesheet\'s',
    '**What stays left to right, and why.** The charts are not mirrored — Material Design\'s guidance for right-to-left layouts lists charts and graphs among the things not mirrored —, so time runs from left to right in them, as in English',
    'the daily bars with the cost line and their axis, the sparklines, the year strip, which opens at its newest weeks at the right as in English, the hour strip and the weekday × block grid',
    'is one left-to-right unit on its line, its mark at its left as in English, and does not break inside at a narrow width (a unit longer than 24 characters, such as an agent\'s id or a long path, may)',
    'the name keeps its start and loses its end, as in English',
    'the range in words at the end of the filter bar, a budget\'s period — reads from the right: `2026-08-05 ← 2026-09-03`',
    // VS Code's surfaces (P5's draft, completed): the one unit, the copied marks, the accessible names (Review 2 F5).
    'so that `~18 h 46 min`, `claude-haiku-3-5` and `12.50 US$` read left to right, each as one unit',
    '**A text copied from the status bar or a message may carry invisible direction marks** — one pair around the text, one around each figure or name in it.',
    'A Quick Pick\'s line, a message and a dialog\'s button have no accessible name of their own: VS Code gives a screen reader the text they show, marks included',
    // The markdown document (Review 2 F8), the hand-picked range's name (Review 2 F2).
    '**The markdown document is plain.**', 'in all three languages a range written with `→` after right-to-left words shows its arrow pointing back at its first day, and in Arabic and Persian an ISO day after Arabic-script words displays as `05-08-2026` for `2026-08-05`; Hebrew keeps the day as written',
    'so does a hand-picked range\'s own name — `2026-08-05 → 2026-09-03`, the range\'s data in every language',
    // The settings (Review L R1–R3): the lone bar, the Latin-labelled example, the tooltip's columns, the English page.
    'a lone bar such as “██▁┃▁▁▁▁” draws from the right like the bar itself, while a longer one that begins with a Latin label, “CC 5h ██▁▁▁▁▁▁ 25% · …”, stays left to right',
    'In an English VS Code with Token Pace in Arabic, Hebrew or Persian the settings are English and say left and right, while the status bar\'s bar draws from the right.',
    // The digits and the calendar (§7a Q6), the week (§7a Q34).
    '**The digits 0–9 and the Gregorian calendar.**', 'the tag it formats with carries `-u-ca-gregory-nu-latn`, chosen or under `auto`',
    'The first day of the week stays `tokenPace.startOfWeek`\'s, Monday by default, in every language: where your week starts on Saturday or Sunday, set `saturday` or `sunday`.',
  ]) assert.ok(rtl.includes(claim), `docs/languages.md's "Right to left" does not say: ${claim}`)
  assert.ok(main.includes('<div class="compbar">'))
  // The examples the settings section names are the manifests' own.
  assert.ok(nlsEn['config.timeProgressStyle.enum.marker'].includes('“██▁┃▁▁▁▁”') && nlsEn['config.density.enum.full'].includes('“CC 5h ██▁▁▁▁▁▁ 25% · '))
  assert.ok(nls('ar')['config.tooltip.enum.compact'].includes('«النافذة | المستخدم | ') && rtl.includes('Arabic `النافذة | المستخدم | …`'))
  assert.deepEqual(properties['tokenPace.startOfWeek'].enum?.slice(5), ['saturday', 'sunday'])
  // The digits and the calendar, as Intl has them and as the pin makes them.
  assert.ok(rtl.includes('Left to itself, `Intl` writes Persian with Persian digits (`۱٬۲۳۴٬۵۶۷٫۲۵`) and dates in the Solar Hijri calendar — 26 September 2026 is `۴ مهر` —'))
  assert.equal(new Intl.DateTimeFormat('fa').resolvedOptions().calendar, 'persian')
  assert.ok(rtl.includes('all three write `1,234,567.25`, and Persian writes 26 September 2026 `شنبه 26 سپتامبر`'))
  const { intlTag } = require('../src/languages') as typeof import('../src/languages')
  for (const e of RTL_1_13) assert.equal(new Intl.NumberFormat(intlTag(e.locale, e.id)).format(1234567.25), '1,234,567.25', `${e.id}'s pinned figure`)
  assert.equal(new Intl.DateTimeFormat(intlTag('fa', 'fa'), { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(Date.UTC(2026, 8, 26, 12)), 'شنبه 26 سپتامبر')

  // Numbers, dates and times: the 12-hour clocks the manifests quote, the two weekday forms from the bundles and Intl.
  for (const [id, h12] of [['ar', '«06:00 ص»'], ['he', '„06:00 AM”'], ['fa', '«06:00 ق.ظ.»']] as const) {
    assert.ok(nls(id)['config.resetHourCycle.enum.h12'].endsWith(h12), `package.nls.${id}.json's 12-hour example is not ${h12}`)
  }
  assert.ok(languages.includes('Arabic and Persian write it after the time in their own script (Arabic `06:00 ص`, Persian `06:00 ق.ظ.`) and Hebrew the Latin `06:00 AM`'))
  const name = RTL_1_13.map((e) => `${underLocale(undefined, () => languageName(e.id))} \`${bundle(e.id)['Session {0}'].replace('{0}', `${bundle(e.id)['Tue']} 14:20`)}\``)
  // The reset clock as the code prints it under each language's pinned tag: a Monday two days ahead.
  const { resetClock } = require('../src/time') as typeof import('../src/time')
  const tcfg: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
  const monday = RTL_1_13.map((e) => `${underLocale(undefined, () => languageName(e.id))} \`${underLocale(intlTag(e.locale, e.id), () => resetClock(Date.UTC(2026, 8, 28, 6, 0), Date.UTC(2026, 8, 26, 12, 0), tcfg))}\``)
  assert.ok(languages.includes(`(on a Tuesday ${name[0]}, ${name[1]}, ${name[2]})`), `docs/languages.md does not name the sessions as the bundles do: ${name.join(', ')}`)
  assert.ok(languages.includes(`(on a Monday ${monday[0]}, ${monday[1]}, ${monday[2]})`), `docs/languages.md does not name the reset clock as Intl does: ${monday.join(', ')}`)
  // The flags, the fonts, the percent, `auto` and the community pack, the table's paragraph.
  for (const claim of ['A flag is a picture of a real thing and is never mirrored, not even on a right-to-left page.',
    'the eagle on Egypt\'s flag and the emblem on Iran\'s are one silhouette each',
    'and Arabic, Hebrew and Persian — the Arabic and the Hebrew script — with the fonts of your system',
    'nor do Arabic, Hebrew and Persian, which write `%`, never `٪`',
    'For the three of 1.13.0 Microsoft has no pack at all. For Arabic a community pack exists on the Marketplace, `Arabic-language.vscode-ar` — not Microsoft\'s, and not tried with Token Pace by the author —',
    'For Hebrew and Persian no pack exists, so `auto` shows English there and the settings stay in VS Code\'s language: choose the language with the flag, or set `tokenPace.language` to `he` or `fa`.',
    'the flag moves onto a line of its own under the switch, at its end (the right end left to right, the left end in Arabic, Hebrew and Persian)',
  ]) assert.ok(languages.includes(claim), `docs/languages.md does not say: ${claim}`)
  for (const id of ['ar', 'fa', 'he']) {
    assert.equal(Object.values(bundle(id)).some((v) => v.includes('٪')) || Object.values(nls(id)).some((v) => v.includes('٪')), false, `${id} writes ٪`)
  }
  // How the translations were made (A7, B9): the 1.13 paragraph, the quotation marks from the bundles, the open questions.
  // 1.14 P1 (pinned and changed: the count read from l10n/rekey.json's entries — here and in development.md's "It holds …
  // entries" below): `--start c036c7c` emptied the ledger, so 1.13's count is history — the 11 entries of l10n/rekey.json
  // at c036c7c (base a09a405), a literal from here on.
  const LEDGER_1_13 = 11
  for (const claim of [
    '**In 1.13** Arabic, Hebrew and Persian were each translated whole by an AI agent — Claude Fable 5.1 for Arabic, Claude Opus 5.5 for Hebrew and for Persian — from the English text as it stood when 1.13\'s English was frozen',
    'A reading pass by three further AI agents (Claude Opus 5.5) followed, one per language, none of them a native speaker',
    'Arabic and Persian quote with «…», Hebrew with „…”',
    `worked through 1.13's ledger of English changes (${LEDGER_1_13} entries)`,
    '1.13 answers none of them and leaves its own, again for native speakers', 'In Arabic:', 'In Hebrew:', 'In Persian:', 'In all three:', 'And in the twenty-four:',
    'Arabic writes Modern Standard Arabic', 'Persian the polite *شما* with plural verbs',
    'Of the three of 1.13 Arabic says it in its own word (*الموجّه*), Hebrew and Persian keep the loanword.',
  ]) assert.ok(languages.includes(claim), `docs/languages.md does not say: ${claim}`)
  assert.deepEqual([bundle('ar')['Prompts'].includes('الموجّه'), bundle('he')['Prompts'].startsWith('פרומפט'), bundle('fa')['Prompts'].startsWith('پرامپت')], [true, true, true])
  assert.ok(Object.values(bundle('ar')).some((v) => v.includes('«')) && Object.values(bundle('fa')).some((v) => v.includes('«')) && Object.values(bundle('he')).some((v) => v.includes('„')))

  // status-bar.md: the bar by reaching the marker (Review L R1–R3), the glyphs' direction, the settings' examples.
  const bar = flatText(doc.statusBar)
  for (const claim of ['fill that has not reached the marker is reserve, fill beyond it is ahead of pace — left of the marker and right of it, since the bar fills from the left',
    'In Arabic, Hebrew and Persian the bar draws from the right, fill first, beside the entry\'s label',
    // 1.14 P2 (pinned and changed: "an English settings page next to a bar in Arabic, Hebrew or Persian says left and right,
    // which there read the other way round" → the settings by the marker in every language — §3 B7 rule 4).
    'The settings say it by the marker too, so their words hold for a bar drawn either way.',
    'The bar\'s glyphs, which are neither letters nor figures, take the entry\'s direction: they draw from the right, fill first',
    'a description can carry no direction mark to make the two agree']) {
    assert.ok(bar.includes(claim), `docs/status-bar.md does not say: ${claim}`)
  }
  assert.equal(bar.includes('fill left of the marker is reserve, fill right of it is ahead of pace'), false, 'status-bar.md still reads the bar by left and right alone')
  assert.equal(bar.includes('says left and right, which there read the other way round'), false, 'status-bar.md still names the settings\' left and right')
  // agents.md, dashboard.md, notifications.md, settings.md, development.md.
  assert.ok(flatText(doc.agents).includes('In Arabic, Hebrew and Persian the tree is mirrored — it indents toward the left — and the two arrows follow the layout: `←` opens a closed node or moves to its first child, `→` closes an open one or moves to the node above'))
  const dash = flatText(doc.dashboard)
  for (const claim of ['the refresh button sits at its end as an icon — the right end, the left end in Arabic, Hebrew and Persian',
    'In Arabic, Hebrew and Persian the page is mirrored at once: it reads from the right', 'the notation that stays the same in every language, right to left —']) {
    assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  }
  const note = flatText(doc.notifications)
  const smtp = 'Set `host`, `user`, `from` and `to` in tokenPace.notifications.email first.'
  assert.ok(readDoc('src/notifyHost.ts').includes(`t('${smtp}')`))
  for (const claim of [`for e-mail *${smtp}*, the field names written as code (1.13)`,
    'In Arabic, Hebrew and Persian the title and each line of the text begin with an invisible right-to-left mark (U+200F)',
    // L7 (a) and (b), read in VS Code 1.139.1's workbench bundle (§3 B8): the in-memory fallback, the message, the weaker
    // encryption and its argv.json key; no deletion on uninstall.
    'Without one, VS Code keeps the secrets in that window\'s memory only, not on disk',
    '*An OS keyring couldn\'t be identified for storing the encryption related data in your current desktop environment.*',
    'that message comes as a dialog with *Use weaker encryption*, which writes `"password-store": "basic"` into VS Code\'s `argv.json`',
    'VS Code does not delete an extension\'s secrets when the extension is uninstalled — in VS Code 1.139.1\'s code, read on 2026-09-29, a secret is deleted only when the extension that stored it deletes it —']) {
    assert.ok(note.includes(claim), `docs/notifications.md does not say: ${claim}`)
  }
  const { RLM } = require('../src/bidi') as typeof import('../src/bidi')
  assert.equal(RLM, '‏')
  const row = doc.settings.split('\n').find((l) => l.startsWith('| `language` |')) ?? ''
  assert.ok(row.includes(`one of ${LANGUAGE_IDS.map((id) => `\`${id}\``).join(', ')}. The settings UI offers the thirty values as a list`))
  assert.equal(properties['tokenPace.language'].enum?.length, 30)
  const dev = flatText(doc.development)
  for (const claim of ['Since 1.13 an entry may carry three more fields, and exactly Arabic, Hebrew and Persian do — a test holds it:',
    'Since 1.13 a ninth check sets `tokenPace.language` to `ar`',
    `It holds ${LEDGER_1_13} entries — the three new language names and native names`,
    // 1.14 P1 (pinned and changed: "Four tests read the live ledger's figures until then" — 1.13's sentence): the page
    // says 1.14's ledger and the tests that read the live one until 1.14's --start, and each holds a literal of history.
    // 1.14 P9 (pinned and changed: "… is true again until 1.14's join. Two tests read the live ledger's figures until then"
    // — Review L F8): the join is done (PENDING_ALLOWED false since P8), so the page says it in the past.
    '(`node scripts/l10n-rekey.mjs --start c036c7c`: 1306 `t()` keys, 334 manifest keys)',
    'Two tests had read the live ledger\'s figures until then — the 1.13.0 notes\' base and count, the languages page\'s count and this page\'s own —',
    '`FIELD_IDS_OF_A_KEY` is empty since 1.13',
    'Since 1.13 `src/bidi.ts` is the only module that writes a direction mark (RLI, LRI, PDI, RLM), always as an escape']) {
    assert.ok(dev.includes(claim), `docs/development.md does not say: ${claim}`)
  }
  assert.equal(readDoc('src/languages.ts').split("dir: 'rtl', digits: 'latn', calendar: 'gregory' }").length - 1, 3)
  // 1.14 P1 (pinned and changed: "the hard-wrap rule is no test (Review L's common part, finding 2 — 1.14): no page says a
  // test holds it"): T17 holds it since 1.14 P1 (§3 B3), and the page says so.
  assert.ok(dev.includes('**T17** holds the hard wraps the brief has asked for since 1.12'), 'docs/development.md does not say that T17 holds the hard wraps')
  // The README: the bullet, the three with their English names, the index row, the picture.
  const readme = flatText(README)
  for (const claim of ['Magyar, Română, العربية (Arabic), עברית (Hebrew) or فارسی (Persian), or to VS Code\'s display language; in the three written from right to left the dashboard is mirrored.',
    '— thirty lines, each with its flag, its own name and its name in English;']) {
    assert.ok(readme.includes(claim), `README.md does not say: ${claim}`)
  }
  assert.ok(README.split('\n').length <= 200, 'README.md is longer than 200 lines')

  // The old claims stand nowhere a reader looks.
  const log = readDoc('CHANGELOG.md')
  const entry = log.slice(log.indexOf('\n## 1.13.0'), log.indexOf('\n## 1.12.0'))
  const pages: Array<[string, string]> = [['CHANGELOG.md 1.13.0', entry], ['README.md', README], ['docs/status-bar-states.md', STATES],
    ...Object.entries(doc).map(([k, v]): [string, string] => [`docs/${k}`, v]),
    ...readdirSync(join(ROOT, 'media/walkthrough')).map((f): [string, string] => [`media/walkthrough/${f}`, readDoc(`media/walkthrough/${f}`)])]
  for (const [pageName, text] of pages) {
    for (const stale of ['twenty-six languages', 'The twenty-six languages', 'twenty-six ids', 'twenty-seven lines', 'twenty-seven values', 'at its right end',
      'read as they do in English', 'Reset um', 'it may still break between its parts', 'twenty-five translation files it ships', 'takes the arrow the line reads in',
      'which fallback VS Code applies without one is not traced', 'whether VS Code deletes an extension\'s secrets when it is uninstalled is not traced',
      'Three tests read the live ledger', 'one that hangs, within ninety seconds', 'the-twenty-six-languages', 'fill left of the marker is reserve']) {
      // The notes quote the old German reset time as what it was („Reset um Do 14:20"); no page does.
      if (stale === 'Reset um' && pageName === 'CHANGELOG.md 1.13.0') continue
      assert.equal(flatText(text).includes(stale), false, `${pageName} still says: ${stale}`)
    }
  }
})

test('the German pass: every interface text the 1.13 pages and notes quote has the German counterpart the glossary names (1.13 P8, §6)', () => {
  // The three language names (Duden), the count in the settings' description, L1, L2, L3 and the label form of L5.
  assert.deepEqual(['Arabic', 'Hebrew', 'Persian'].map((en) => GERMAN[en]), ['Arabisch', 'Hebräisch', 'Persisch'])
  assert.ok(nlsDe['config.language.description'].includes('siebenundzwanzig'))
  assert.ok(nlsDe['config.credentials.keychain.description'].includes('Das erste Lesen in einem VS-Code-Fenster geschieht erst, wenn Sie von Hand abrufen'))
  assert.ok(nlsDe['config.notifications.telegram.description'].startsWith('Senden über einen Telegram-Bot.') && nlsDe['config.notifications.telegram.description'].includes('der @Name eines öffentlichen Telegram-Kanals'))
  assert.equal(GERMAN['Set `host`, `user`, `from` and `to` in tokenPace.notifications.email first.'], 'Legen Sie zuerst `host`, `user`, `from` und `to` in tokenPace.notifications.email fest.')
  assert.deepEqual([GERMAN['resets at {0}'], GERMAN['resets at {0} (in {1})'], GERMAN['reset at {0}']], ['Reset: {0}', 'Reset: {0} (in {1})', 'Reset: {0}'])
})

// ---------------------------------------------------------------------------
// 1.14 P9 (§4 P9, §3 A11, §1, §7c's notes for P9): the release notes, the pages' project sentences, the German pass
// ---------------------------------------------------------------------------

/**
 * 1.15 P1 (§3 C1, pinned and changed: `ledger114()`, the 1.14 ledger read from l10n/rekey.json — its base the 1.13.0
 * release, its count from its entries — and the live STATE_VERSION, EXPORT_SCHEMA_VERSION and AGENT_TABLES_REVISION):
 * `l10n-rekey.mjs --start 1339323` (the 1.14.0 release) began 1.15's ledger and emptied the entries, so what the 1.14.0
 * notes and the 1.14 pages state is history — the snapshot version, the export's schema and the agent tables' revision
 * 1.14.0 wrote, and the 67 entries of l10n/rekey.json at 1339323 (base c036c7c): literals from here on, defined before
 * their first use. The 1.15.0 notes' own test reads the live constants and the live ledger until the next --start.
 */
const RELEASED_1_14 = { STATE_VERSION: 9, EXPORT_SCHEMA_VERSION: 5, AGENT_TABLES_REVISION: 10, LEDGER: 67 } as const

test('the 1.14.0 release notes: the newest entry, its date set at publish, Added, Changed, Fixed, Privacy and Internal in order, the projects, the filter, the key, the caps and the leftovers as the code has them, the versions and the ledger as 1.14.0 shipped them, nothing unverified (1.14 P9; 1.15 P1: the literals of RELEASED_1_14)', () => {
  const project = require('../src/project') as typeof import('../src/project')
  const { SESSION_CAP } = require('../src/agg') as typeof import('../src/agg')
  const { READABLE_STATE_VERSIONS } = require('../src/types') as typeof import('../src/types')
  const { PROJECT_FILTER_IGNORED } = require('../src/viewModel') as typeof import('../src/viewModel')
  const { resetClock } = require('../src/time') as typeof import('../src/time')
  const log = readDoc('CHANGELOG.md')
  // 1.15 P7 (pinned and changed: "the newest CHANGELOG entry is 1.14.0"): 1.15.0 stands above it now, so the 1.14.0
  // entry is found by its heading (1.14 P9's pattern for the 1.13.0 notes).
  const first = log.indexOf('\n## 1.14.0 ')
  assert.ok(first > 0 && log.indexOf('\n## 1.15.0 ') >= 0 && log.indexOf('\n## 1.15.0 ') < first, 'the 1.15.0 entry does not stand above the 1.14.0 entry')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  // The release cadence: the date is set at publish; 1.13.0, 1.12.0 and 1.11.0 below it, undated.
  assert.match(entry, /^\n## 1\.14\.0 — (?:<date set at publish>|\d{4}-\d{2}-\d{2}(?: \(first published with [0-9.]+\))?)\n\n\*\*What did this project cost\?\*\*/, 'the 1.14.0 CHANGELOG entry is not undated, or does not open with its summary')
  assert.ok(headingOf('1.13.0', true).test(log.slice(second)), 'the 1.13.0 entry does not follow, undated')
  for (const v of ['1.12.0', '1.11.0']) assert.ok(headingOf(v).test(log), `the ${v} entry is gone or dated`)
  const flat = flatText(entry)
  const heads = ['### Added', '### Changed', '### Fixed', '### Privacy', '### Internal']
  const order = heads.map((h) => flat.indexOf(h))
  assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'the 1.14.0 entry\'s sections are missing or out of order')
  const section = (h: string): string => { const at = heads.indexOf(h); return flat.slice(order[at], at + 1 < heads.length ? order[at + 1] : undefined) }

  // Added: the table, the filter, the key, the caps — the numbers from src/project.ts, src/agg.ts and the page.
  assert.deepEqual([project.PROJECT_CAP, SESSION_CAP, project.PROJECT_NAME_MAX_CHARS], [200, 2000, 64])
  assert.ok(readDoc('src/webview/main.ts').includes('const PROJECT_CHIPS = 4;'), 'the Projects row no longer folds beyond four chips')
  assert.deepEqual([...PROJECT_FILTER_IGNORED], ['quota', 'agents', 'context', 'tools', 'budget', 'history', 'dataQuality', 'prompts'])
  assert.deepEqual([project.cleanProjectName('Büro-App'), project.cleanProjectName('日本語')], ['B_ro-App', null])
  const added = section('### Added')
  for (const claim of [
    '**The Projects table for the range.** The `projects` section — off in the default list, needing `tokenPace.attribution` `project` or `session` —',
    '*Project*, *Usage*, *Cost* (with `tokenPace.showCost`', '*Requests*, *Cache hit*, *Share* of the range\'s usage, *Sessions*', 'and *Last activity*',
    'The Records section\'s top projects come from the same figures, with their cost',
    '**The project filter.** With attribution on, the filter bar has a third row, *Projects*', 'beyond four behind one `projects (N) ▾` button',
    'The quota cards, the agents, the context, the tools, the budgets, the history, the data quality and the prompts are about the account or the machine and say under their heading that the filter does not apply',
    'up to 60 minutes before the window\'s start, at most one hour in 168 for the seven-day window',
    'a screen reader reads a pseudonym character by character, so `basename` is the setting for names read aloud',
    '**One project per folder, for Claude Code and Codex alike.**', 'every other character a `_`, at most 64 characters; a name with no Latin letter or digit left keeps the pseudonym',
    `**At most ${project.PROJECT_CAP} projects.**`, `at most ${SESSION_CAP} of them, the newest; until 1.13 they grew without end`,
  ]) assert.ok(added.includes(claim), `the 1.14.0 entry does not say: ${claim}`)
  assert.deepEqual([properties['tokenPace.retentionDays'].default, properties['tokenPace.hourRetentionDays'].default], [400, 45])
  const agg = readDoc('src/agg.ts')
  assert.ok(agg.includes('    const fromHour = hourIndex(fromMs)\n    const toHour = Math.ceil(toMs / MS_HOUR)'), 'the window sums no longer take whole hours: say so in the notes')

  // Changed: the default, the worktrees, the switches, the Codex rollout, schema 5, the summary, the leftovers.
  assert.equal(properties['tokenPace.showProjectNames'].default, 'hash')
  assert.deepEqual(properties['tokenPace.showProjectNames'].enum, ['basename', 'hash'])
  assert.ok(nlsEn['config.showProjectNames.enum.hash'].includes('p:8f31c0a4e2b1'))
  assert.equal(project.projectLabel('8f31c0a4e2b1', {}, false), 'p:8f31c0a4e2b1')
  // 1.15 P1 (pinned and changed: `assert.equal(EXPORT_SCHEMA_VERSION, 5)`, the live constant quoted below): the schema
  // 1.14.0 wrote is RELEASED_1_14's literal — the live constant is the 1.15.0 notes' to read.
  assert.equal(CSV_COLUMNS[CSV_COLUMNS.length - 1], 'project')
  const views = readDoc('src/nativeViews.ts')
  assert.ok(views.includes("t('Token Pace: usage summary copied as markdown (model names and project labels included).')"))
  assert.ok(readDoc('src/stats.ts').includes("t('sessions count each session’s whole lifetime, which can reach outside this range')"))
  const tcfg: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
  // A Thursday three days ahead, in English: the two letters the code writes.
  assert.equal(underLocale(undefined, () => resetClock(Date.UTC(2026, 9, 1, 6, 0), Date.UTC(2026, 8, 28, 9, 0), tcfg)), 'Th 06:00')
  assert.equal(GERMAN['{0} % used — exhausted until the reset at {1}.'], '{0} % verbraucht — erschöpft bis zum Reset ({1}).')
  assert.deepEqual([GERMAN['rejected at {0}'], GERMAN['The agent hook reported at {0}: waiting for approval.']], ['abgelehnt ({0})', 'Der Agent-Hook meldete ({0}): wartet auf Freigabe.'])
  const sep = (id: string): string => (JSON.parse(readDoc(`l10n/bundle.l10n.${id}.json`)) as Record<string, string>)['{0}, {1}']
  assert.deepEqual(['de', 'ar', 'fa', 'ja', 'zh-cn', 'zh-tw', 'fr'].map(sep), ['{0}, {1}', '{0}، {1}', '{0}، {1}', '{0}、{1}', '{0}、{1}', '{0}、{1}', '{0}, {1}'])
  assert.ok(nlsEn['config.timeProgressStyle.description'].includes('fill that has not reached the marker means reserve, fill beyond it means ahead of pace'))
  const changed = section('### Changed')
  for (const claim of [
    '**`tokenPace.showProjectNames` defaults to `hash`**: a project is shown as `p:8f31c0a4e2b1` — the form the setting\'s example has quoted since 1.0, where the views printed the bare twelve digits —',
    '**A worktree\'s agents count to their project.**', '**Switching names or attribution off reads nothing again.**',
    '**A Codex session without a working directory is *(no project)*,**',
    `**The export's schema ${RELEASED_1_14.EXPORT_SCHEMA_VERSION}.** The CSV has a last column \`project\`, always in the header and empty while attribution is off`,
    'never the key beside a name', '`sessions[]` holds the sessions active in the range, where it held every record', 'The files stay English in every language and follow no filter',
    '**Copy Usage Summary follows the project filter**', '*usage summary copied as markdown (model names and project labels included).*',
    '*sessions count each session’s whole lifetime, which can reach outside this range*',
    '**A full window\'s explanation names the day of its reset**, a day or more ahead: *exhausted until the reset at Th 06:00*',
    '**The German clock stamps take a label or brackets.**', '„abgelehnt (14:20)"', '„erschöpft bis zum Reset (Do 06:00)"',
    '**Lists take the language\'s separator.**', 'by `، ` in Arabic and Persian and by `、` in Japanese and Chinese, never by a direction mark',
    '**The bar\'s settings read the fill by the marker**', 'not by native speakers',
  ]) assert.ok(changed.includes(claim), `the 1.14.0 entry does not say: ${claim}`)

  // Fixed: the range, the chips' words, the glue — as the code has them.
  const stats = readDoc('src/stats.ts')
  assert.ok(stats.includes('export function projectRows(ctx: StatsCtx, range: DayRange): ProjectRow[]') && stats.includes('export function sessionRows(ctx: StatsCtx, range: DayRange, limit = 50): SessionRow[]'))
  assert.ok(readDoc('src/dashboard.ts').includes('.row > .wrap > button { white-space: nowrap; }'))
  const main = readDoc('src/webview/main.ts')
  assert.ok(main.includes('const LABEL_GLUE_RE = ') && main.includes('const BRACKET_GLUE_RE = '))
  const fixed = section('### Fixed')
  for (const claim of ['**The Projects and Sessions sections follow the range**, as their page has said since 1.7.',
    'Until 1.13 the Projects table summed every session\'s whole lifetime, whatever the range and the model chips, with no cost',
    '**The Activity section\'s chips broke inside their words**', '**A label and its figure could part**', 'a reading\'s age (`2 min ago`) is one run']) {
    assert.ok(fixed.includes(claim), `the 1.14.0 entry does not say: ${claim}`)
  }

  // Privacy: the key, the salt, the four contract rows, what leaves the machine.
  assert.equal(project.PROJECT_KEY_TAG, 'tp-project-1')
  const privacyCheck = readDoc('scripts/check-privacy.mjs')
  for (const [body, fields] of [['function claudeProjectOf(', "['slug']"], ['function claudeProjectName(', "['cwd']"], ['function claudeSessionOf(', "['sessionId']"],
    ['function codexSessionMeta(', "['forked_from_id', 'thread_source', 'id', 'cwd']"]] as const) {
    const at = privacyCheck.indexOf(`body: '${body}'`)
    assert.ok(at > 0 && privacyCheck.slice(at, at + 200).includes(`fields: ${fields}`), `the read contract has no row for ${body} with ${fields}`)
  }
  assert.ok(readDoc('src/storage.ts').includes("if (key === 'state') await memento.update(PROJECT_SALT_KEY, undefined)"), 'Clear Stored Data no longer deletes the salt with the snapshot')
  const privacy = section('### Privacy')
  for (const claim of ['**A project is a salted key, not a path.**', 'The snapshot has kept each transcript\'s path as the key of its read position since 1.0',
    '**With attribution off nothing of it is read or written.** Until 1.13 the salt was made at every start',
    '*Clear Stored Data…* deletes it with the token snapshot', '**The four readers under the read contract.**',
    'of a Codex rollout\'s `session_meta` its `cwd` and `id` beside the `forked_from_id` and `thread_source` read since 1.2',
    'The status bar, the notifications and the diagnostics report name no project.']) {
    assert.ok(privacy.includes(claim), `the 1.14.0 entry does not say: ${claim}`)
  }

  // Internal: the versions, the ledger's count and the frame's lists as 1.14.0 shipped them, the bounds, the harness.
  // 1.15 P1 (pinned and changed: the live STATE_VERSION, EXPORT_SCHEMA_VERSION and AGENT_TABLES_REVISION): RELEASED_1_14's
  // literals; a 1.15 build still reads a snapshot of 1.14.0's version.
  const internal = section('### Internal')
  assert.ok(READABLE_STATE_VERSIONS.includes(8) && READABLE_STATE_VERSIONS.includes(RELEASED_1_14.STATE_VERSION))
  assert.ok(internal.includes(`\`STATE_VERSION\` ${RELEASED_1_14.STATE_VERSION} and \`EXPORT_SCHEMA_VERSION\` ${RELEASED_1_14.EXPORT_SCHEMA_VERSION}; \`AGENT_TABLES_REVISION\` ${RELEASED_1_14.AGENT_TABLES_REVISION} is unchanged`))
  // 2.0 P9 (pinned and changed: §3 C7 — the line is a constant, said by the window that reads the transcripts: at its start
  // or when it takes the lease over, never by a follower).
  assert.ok(readDoc('src/extension.ts').includes("const PROJECT_REREAD_LINE = 'The per-project figures of 1.14 need one re-read of the transcripts.'"))
  assert.ok(readDoc('src/extension.ts').includes('if (projectRereadAtLoad) log.info(PROJECT_REREAD_LINE)'))
  assert.ok(internal.includes('the log says *The per-project figures of 1.14 need one re-read of the transcripts.*'))
  // 1.15 P1 (pinned and changed: the base read from l10n/rekey.json and asserted c036c7c, the count from its entries, no
  // pending list on disk, and the live frame's `PENDING_ALLOWED: boolean = false`, `HARD_WRAP_MAX = 100`, CLOCK_STAMP_KEYS'
  // [38, 36, 0] and PROJECT_LABEL_KEYS' three entries): `l10n-rekey.mjs --start 1339323` began 1.15's ledger, emptied the
  // entries and wrote a list at cursor 0 for each of the twenty-seven, P1 set PENDING_ALLOWED true again, and 1.15's
  // clocks add slots to CLOCK_STAMP_KEYS — so 1.14's figures are history: the 67 entries of l10n/rekey.json at 1339323
  // (base c036c7c), PENDING_ALLOWED false at 1.14's join, 100 characters, 38 slots in 36 keys and three label keys — the
  // literals of the claims below, as the 1.14.0 notes shipped them —, and no list on disk is one of 1.14's ledger. The
  // frame's live line is test/languages.test.ts's join test's, not the notes'.
  assert.ok(internal.includes(`1.14's holds ${RELEASED_1_14.LEDGER} entries since the 1.13.0 release (\`l10n/rekey.json\`, its count read by a test)`), `1.14's ledger held ${RELEASED_1_14.LEDGER} entries`)
  const ledgerBase = (JSON.parse(readDoc('l10n/rekey.json')) as { base: string }).base
  assert.equal(ledgerBase === 'c036c7c' && existsSync(join(ROOT, 'l10n/pending')) && readdirSync(join(ROOT, 'l10n/pending')).length > 0, false, 'a pending list of 1.14 is on disk: the join is not done')
  assert.ok(readDoc('test/i18n.test.ts').includes("const LIST_JOIN_ALLOWED: ReadonlyArray<readonly [string, string]> = [\n  ['src/diagnostics.ts',"))
  const rollup = readDoc('test/rollup.test.ts')
  assert.ok(rollup.includes('(PROJECT_CAP + 50, one line each)') && rollup.includes('2100 records (SESSION_CAP + 100)'))
  for (const claim of ['**T17 holds the hard wraps.**', 'each at most 100 characters',
    '**`CLOCK_STAMP_KEYS`** lists the 36 texts whose placeholder may hold a date as well as a time', '**`PROJECT_LABEL_KEYS`** the three whose placeholder holds a project\'s label',
    '**Tests that name their bound**: 250 synthetic projects fold to 200 with the totals exact, and 2100 session records prune to the 2000 newest',
    '660 probe files']) {
    assert.ok(internal.includes(claim), `the 1.14.0 entry does not say: ${claim}`)
  }

  // Claims the notes must not make: nothing beyond an AI agent's reading, no path, file, package, review or date.
  for (const never of [/professional/i, /native[- ]quality/i, /proofread/i, /certified/i, /fluent/i, /\breview/i, /tried with Codex/i, /(?<!un)tested on macOS/i,
    /default `basename`/, /last path segment/i, /the salted hash that keeps/]) {
    assert.equal(never.test(entry), false, `the 1.14.0 entry says ${never}`)
  }
  for (const never of [/\/home\//, /plan-1\.\d+/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//, /[A-Za-z]:\\/, /\/tmp\//, /package\.json/, /Review [123L]\b/, /\bP[1-9]\b/, /\bO1\b/, /\d{4}-\d{2}-\d{2}/, /8f31c0a4e2b1(?![`)])/]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 1.14.0 entry mentions ${never}`)
  }
})

test('the pages carry the sentences of the 1.14 documentation package, held to the code — sessions.md end to end, the filter, the table, the numbers, the store, the languages, the frame — and the old claims are gone (1.14 P9)', () => {
  const project = require('../src/project') as typeof import('../src/project')
  const { SESSION_CAP } = require('../src/agg') as typeof import('../src/agg')
  const { PROJECT_FILTER_IGNORED } = require('../src/viewModel') as typeof import('../src/viewModel')
  const bundle = (id: string): Record<string, string> => JSON.parse(readDoc(`l10n/bundle.l10n.${id}.json`)) as Record<string, string>
  const host = readDoc('src/extension.ts')
  const stats = readDoc('src/stats.ts')

  // sessions.md, rewritten: its six parts in order, each held to the code.
  const sessions = flatText(doc.sessions)
  const parts = ['## How a project is found', '## Names or pseudonyms', '## What is stored', '## On the dashboard', '## Switching', '## Limits']
  const at = parts.map((h) => sessions.indexOf(h))
  assert.ok(at.every((i) => i > 0) && at.every((i, k) => k === 0 || i > at[k - 1]), 'docs/sessions.md\'s parts are missing or out of order')
  assert.deepEqual([project.slugOf('/home/u/token-pace'), project.projectLabel('8f31c0a4e2b1', {}, false), project.cleanProjectName('Mein Projekt'), project.cleanProjectName('Büro-App'), project.cleanProjectName('日本語')],
    ['-home-u-token-pace', 'p:8f31c0a4e2b1', 'Mein_Projekt', 'B_ro-App', null])
  assert.equal(project.claudeProjectSegment('/r', '/r/x.jsonl'), '')
  assert.equal(project.claudeProjectSegment('/r', '/r/-home-u-p/a/b/x.jsonl'), '-home-u-p')
  // The Sessions table: the range and the project chips, never the model chips; fifty rows.
  const sessionRowsBody = stats.slice(stats.indexOf('export function sessionRows('), stats.indexOf('\n}\n', stats.indexOf('export function sessionRows(')))
  assert.equal(sessionRowsBody.includes('ctx.models'), false, 'the Sessions table follows the model chips now: say so on the pages')
  assert.equal(PROJECT_FILTER_IGNORED.length, 8)
  for (const [line, code] of [
    ['*Attribution switched to "project" — re-reading the transcripts.*', 'Attribution switched to "${cfg.attribution}" — re-reading the transcripts.'],
    ['*Project names switched to "hash" — the names are dropped; nothing is re-read.*', 'Project names switched to "hash" — the names are dropped; nothing is re-read.'],
    ['*The per-project figures of 1.14 need one re-read of the transcripts.*', 'The per-project figures of 1.14 need one re-read of the transcripts.'],
    // 1.15 P4 (§3 A4 rule 3): the names switched while VS Code was closed.
    ['*Project names were switched to "basename" while VS Code was closed — re-reading the transcripts.*', 'Project names were switched to "basename" while VS Code was closed — re-reading the transcripts.'],
  ] as const) {
    assert.ok(host.includes(code), `src/extension.ts no longer logs: ${code}`)
    assert.ok(sessions.includes(line), `docs/sessions.md does not quote: ${line}`)
  }
  for (const claim of [
    'The two values store and show the same', 'With `none` nothing of this is read or written: no key, no name, no record, and no salt.',
    'the one `slug` segment directly below `~/.claude/projects/`', 'always the first directory below the projects root, never an inner one or the file\'s name',
    'a file directly in the projects root, in no directory, is **(no project)**',
    'So an agent that ran in a worktree counts to the project of the session that started it',
    'so a Codex session and a Claude Code session started in the same folder share one key and count to one project',
    'A rollout without a `session_meta` line or without its `cwd` is **(no project)** — until 1.13 it was filed under its day directory',
    'By default (`tokenPace.showProjectNames: hash`) a project is shown by its pseudonym, `p:` and the twelve digits — `p:8f31c0a4e2b1` —, safe in a screen share.',
    'A screen reader reads it character by character; set `showProjectNames` to `basename` to have the folder\'s name read instead.',
    '(`Büro-App` shows as `B_ro-App`, `Mein Projekt` as `Mein_Projekt`); a name left without a Latin letter or digit — a folder named in another script only — names nothing, and the project keeps its pseudonym',
    'in Arabic, Hebrew and Persian it stands as one left-to-right unit',
    'Never the folder\'s path, a file name, or a word of a transcript in these records.',
    'made the first time Token Pace reads with attribution on and never under `none`, and deleted with the token snapshot by *Clear Stored Data…*',
    'the snapshot has kept each transcript\'s path as the key of its read position since 1.0, and a path holds the project\'s directory',
    'Since 1.14 both follow the selected range.', 'under the provider switch, the model chips and the project chips',
    'the newest first, at most 50 — under the provider switch and the project chips; a model chip does not narrow it',
    'the quota cards, the agents, the tools, the budgets, the history, the data quality, the context and the prompts are not filtered by it',
    // 1.15 P4 (pinned and changed: 1.14's known limit is gone — §3 A4, the snapshot records the names setting; the
    // case left is a switch made while closed across the update from 1.14, §7a Q3).
    'so a switch from `hash` to `basename` made while VS Code is closed is noticed at the next start',
    'A snapshot written by 1.14 does not record the setting', '*Token Pace: Re-read Token History* reads them all at once',
    `At most **${project.PROJECT_CAP} projects** keep their own key`, `at most **${SESSION_CAP}** of them, the newest`,
    '`tokenPace.retentionDays` (400 days by default)', '`tokenPace.hourRetentionDays` (45 days by default)',
    // 2.0 P11 (pinned and changed: "for both programs" — a third program writes recordings since 2.0).
    'a folder that is **renamed or moved** is a new project for every program', 'path (it may shorten it) is not traced',
    'up to 60 minutes before the window\'s start are counted in, never more',
  ]) assert.ok(sessions.includes(claim), `docs/sessions.md does not say: ${claim}`)
  assert.ok(readDoc('src/webview/main.ts').includes("return '<p class=\"empty\">' + tr('Session attribution is off (tokenPace.attribution).') + '</p>';"))
  // Code fact 3's sentence and 1.0's claims are gone from the page.
  for (const stale of ['follow the range, the model chips and the provider switch at the top of the page', 'the last path segment of the working directory',
    '**project basenames**', 'Changing `attribution` triggers a full re-scan', 'carries the project label of the table above — the salted hash',
    // 1.15 P4: 1.14's known limit.
    '**A known limit:** a switch from `hash` to `basename` made while VS Code is closed is not noticed']) {
    assert.equal(sessions.includes(stale), false, `docs/sessions.md still says: ${stale}`)
  }

  // dashboard.md: the Tokens section under a project chip (P5), the rows, the filter's text views (P7), the records.
  const dash = flatText(doc.dashboard)
  for (const claim of [
    'a change of provider clears the model chips and keeps the project chips',
    'a project chip does narrow the `tokens` section to the chosen projects, and its first line says so while one is pressed',
    'and `–` there for a project none of whose main-session records is kept',
    'while no project chip is pressed: under one the table lists the chosen projects only, and the line counts the store\'s folded projects, not the table\'s rows',
    'needs `tokenPace.attribution` (`project` or `session`: both keep the session records)', 'a model chip does not narrow it',
    'The markdown view, the Quick Pick and *Copy Usage Summary* state the filter (*project filter: p:8f31c0a4e2b1*',
    'since 1.14 the top projects from the range\'s buckets, as the models are, with their API cost',
    'up to 60 minutes before the window\'s start are counted in, never more (the seven-day window: at most one hour in 168)',
  ]) assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  assert.equal(dash.includes('needs `tokenPace.attribution: session`'), false, 'docs/dashboard.md still says the sessions section needs attribution session')
  assert.equal(dash.includes('The markdown view and the Quick Pick state the filter in one line'), false, 'docs/dashboard.md leaves Copy Usage Summary out of the filter\'s text views')

  // numbers.md: the marker by reaching it (Review 1), the sessions' dash (Review 2 F4), the Sessions table's row.
  const numbers = flatText(doc.numbers)
  for (const claim of ['Fill that has not reached it is spare, fill beyond it is ahead of pace.',
    '`–` there for a project with no main-session record kept, since *at least 0* says nothing',
    '| A session\'s usage, requests, duration and cache state (the `sessions` section) |',
    'up to 60 minutes before the window\'s start are counted in, never more (the seven-day window: at most one hour in 168)']) {
    assert.ok(numbers.includes(claim), `docs/numbers.md does not say: ${claim}`)
  }
  assert.equal(numbers.includes('Fill left of it is spare'), false, 'docs/numbers.md still reads the marker by left and right')

  // counting.md, settings.md, agents.md.
  const counting = flatText(doc.counting)
  for (const claim of ['**Projects** (with `tokenPace.attribution` on, 1.14).', 'two projects active in one hour are two buckets of that hour, whose sum is the one bucket `none` keeps',
    // 1.15 P1 (pinned and changed: the live STATE_VERSION): the version 1.14.0 wrote, RELEASED_1_14's literal.
    'a project\'s hours fold into its days, its days into its months', `snapshot is schema version ${RELEASED_1_14.STATE_VERSION} since 1.14.0`,
    'so no upgrade forces a cold re-read under `none` — with attribution on, 1.14\'s is the one that does']) {
    assert.ok(counting.includes(claim), `docs/counting.md does not say: ${claim}`)
  }
  const settingsRow = (name: string): string => doc.settings.split('\n').find((l) => l.startsWith(`| \`${name}\` |`)) ?? ''
  assert.ok(settingsRow('attribution').includes('`project` and `session` store and show the same') && settingsRow('attribution').includes('back to `none` folds the per-project split back and deletes the session records, the totals exact, reading nothing again'))
  assert.ok(settingsRow('showProjectNames').startsWith('| `showProjectNames` | `hash` |') && settingsRow('showProjectNames').includes('the default since 1.14')
    && settingsRow('showProjectNames').includes('Switching to `hash` drops the names at once; switching to `basename` reads the transcripts again'))
  const agents = flatText(doc.agents)
  assert.ok(agents.includes('the pseudonym `p:8f31c0a4e2b1` under `showProjectNames: hash`, the default since 1.14, and with `basename` the folder\'s name') && agents.includes('whatever worktree its agents ran in'))
  assert.equal(agents.includes('hashed too under `showProjectNames: hash`'), false, 'docs/agents.md still names the old hash')

  // languages.md: the glue, the separator read from the bundles, the clock stamps from the German, the 1.14 paragraphs.
  const languages = flatText(doc.languages)
  assert.deepEqual([bundle('de')['{0}, {1}'], bundle('ar')['{0}, {1}'], bundle('fa')['{0}, {1}'], bundle('ja')['{0}, {1}'], bundle('zh-cn')['{0}, {1}'], bundle('zh-tw')['{0}, {1}']],
    ['{0}, {1}', '{0}، {1}', '{0}، {1}', '{0}、{1}', '{0}、{1}', '{0}、{1}'])
  const others = LANGUAGE_IDS.filter((id) => !['en', 'ar', 'fa', 'ja', 'zh-cn', 'zh-tw'].includes(id))
  assert.deepEqual(others.filter((id) => bundle(id)['{0}, {1}'] !== '{0}, {1}'), [], 'a language writes another separator: name it on the page')
  assert.ok(readDoc('src/i18n.ts').includes('export function listOf('))
  // 1.15 P1 (pinned and changed: the count read from l10n/rekey.json's entries — here and in development.md's "The ledger
  // closed at … entries" below): `--start 1339323` emptied the ledger, so 1.14's count is history — RELEASED_1_14.LEDGER,
  // the 67 entries of l10n/rekey.json at 1339323 (base c036c7c).
  for (const claim of [
    'Since 1.14 a label stays with its figure in every language — `Files: 4`, `الملفات: 4`, `share (83 %)`',
    'A reading\'s age (`2 min ago`, `vor 2 min`) is one run.', 'keep their words whole and stack at the row\'s end instead of breaking inside a word',
    // 1.15 P7 (pinned and changed: "A figure after a plain word, without a colon (`CV 0.36`, a count before its noun), may
    // still start the next line." — false since 1.15 P3: FIGURE_NOUN_GLUE_RE and FIGURE_LABEL_KEYS; Review 1 forDocs 6).
    'A figure after an ordinary word of a sentence (`used 45 %`, `in 3 h`) may still start the next line',
    '**Lists** (1.14).', '`, ` in English and German and in most languages, `، ` in Arabic and Persian, `、` without a space in Japanese and in Simplified and Traditional Chinese',
    '`Intl.ListFormat` is not used', 'The diagnostics report, English data pasted into issues, keeps the English `, `.',
    '**Clock stamps** (1.14).', 'German writes „abgelehnt (14:20)", „Der Agent-Hook meldete (14:20): wartet auf Freigabe.", and the quota explanation\'s reset of a full window „erschöpft bis zum Reset (Do 06:00)"',
    // 1.15 P7 (pinned and changed: "… still write a preposition before it — the two need not look alike." — §7a Q1, O1:
    // the six languages write one form since 1.15; Review L forDocs 1).
    'Since 1.15 two more clocks may lie on another day',
    'and since 1.14 a project\'s folder name or pseudonym, `p:8f31c0a4e2b1` — is one left-to-right unit on its line',
    `**In 1.14** the twenty-seven languages beyond English and German — Arabic, Hebrew and Persian among them for the first time — worked through 1.14's ledger of English changes (${RELEASED_1_14.LEDGER} entries) in one package by an AI agent (Claude Opus 5.5)`,
    'none of them a native speaker; it found nothing to change', '1.14 answers none of them either and leaves a few of its own',
  ]) assert.ok(languages.includes(claim), `docs/languages.md does not say: ${claim}`)
  assert.equal(GERMAN['{0} % used — over the limit until the reset at {1}.'], '{0} % verbraucht — über dem Limit bis zum Reset ({1}).')

  // development.md: the ledger in the past (Review L F8), the tests of 1.14, the frame's lists. 1.15 P1 (pinned and changed:
  // the ledger's live count and the live STATE_VERSION, EXPORT_SCHEMA_VERSION and AGENT_TABLES_REVISION): RELEASED_1_14's
  // literals — the page's 1.14 paragraphs state what 1.14.0 shipped.
  const dev = flatText(doc.development)
  for (const claim of ['and `PENDING_ALLOWED` was true again until 1.14\'s join.',
    `The ledger closed at ${RELEASED_1_14.LEDGER} entries when the English was frozen`, '1.13\'s 11 entries stay in the history at `c036c7c`.',
    'Since 1.14 the project dimension has tests of its own.', `The snapshot's schema is \`STATE_VERSION\` ${RELEASED_1_14.STATE_VERSION}`, `the export's \`EXPORT_SCHEMA_VERSION\` ${RELEASED_1_14.EXPORT_SCHEMA_VERSION}`,
    `and \`AGENT_TABLES_REVISION\` stays ${RELEASED_1_14.AGENT_TABLES_REVISION}`, `250 synthetic projects, \`PROJECT_CAP\` + 50, fold to ${project.PROJECT_CAP}`, `\`SESSION_CAP\`, ${SESSION_CAP}`,
    'By 1.14\'s join `CLOCK_STAMP_KEYS` held 38 slots in 36 keys', '`PROJECT_LABEL_KEYS` lists the keys whose placeholder receives a project\'s label — `Project {0}: {1}`, `Top project {0}: {1}` and `project filter: {0}` —',
    'a static test finds `.join(\', \')` in `src/` only where `LIST_JOIN_ALLOWED` names the file and why']) {
    assert.ok(dev.includes(claim), `docs/development.md does not say: ${claim}`)
  }
  assert.equal(dev.includes('is true again until 1.14\'s join'), false, 'docs/development.md still says PENDING_ALLOWED is true until the join')

  // commands.md, export.md, privacy.md: the summary's filter and message (P7, the lead's 739c249), the salt, the leak test.
  const summaryRow = doc.commands.split('\n').find((l) => l.startsWith('| `Token Pace: Copy Usage Summary`')) ?? ''
  assert.ok(summaryRow.includes('its project filter too') && summaryRow.includes('*Token Pace: usage summary copied as markdown (model names and project labels included).*')
    && summaryRow.includes('*Token Pace: usage summary copied as markdown (model names included).*'))
  assert.ok(readDoc('src/nativeViews.ts').includes("t('Token Pace: usage summary copied as markdown (model names included).')"))
  assert.ok((doc.commands.split('\n').find((l) => l.startsWith('| `Token Pace: Clear Stored Data…`')) ?? '').includes('the project salt'))
  const exp = flatText(doc.export)
  for (const claim of ['the lower-bound line under the table and the folded line while no project chip is pressed',
    '*Token Pace: usage summary copied as markdown (model names and project labels included).*', 'since 1.14 with the project salt `tokenPace.projectSalt`']) {
    assert.ok(exp.includes(claim), `docs/export.md does not say: ${claim}`)
  }
  const privacy = flatText(doc.privacy)
  for (const claim of ['So do the project readers (1.14):', 'the worktree\'s name nowhere',
    'The pseudonym protects what Token Pace shows and exports, not its own storage', 'made the first time Token Pace reads with attribution on and never under `none`']) {
    assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }

  // The README: the feature, the index row, the cap.
  const readme = flatText(README)
  assert.ok(readme.includes('* **What did this project cost?** Opt-in: a Projects table for the range') && readme.includes('→ [Sessions and projects](docs/sessions.md)'))
  // 2.0 P11 (pinned and changed: "for Claude Code and Codex alike" — Gemini CLI's recordings share the folder's key since 2.0).
  assert.ok(readme.includes('| [Sessions and projects](docs/sessions.md) | What a project is — one folder, for Claude Code, Codex and Gemini CLI alike —, what `attribution` stores and never stores, the pseudonym shown by default, the switches and the limits |'))
  assert.equal(readme.includes('the salted hash that keeps a screen share safe'), false, 'the README index still names the old row')
  assert.ok(README.split('\n').length <= 200, 'README.md is longer than 200 lines')

  // The old claims stand nowhere a reader looks.
  const log = readDoc('CHANGELOG.md')
  const entry = log.slice(log.indexOf('\n## 1.14.0'), log.indexOf('\n## 1.13.0'))
  const pages: Array<[string, string]> = [['CHANGELOG.md 1.14.0', entry], ['README.md', README],
    ...Object.entries(doc).map(([k, v]): [string, string] => [`docs/${k}`, v]),
    ...readdirSync(join(ROOT, 'media/walkthrough')).map((f): [string, string] => [`media/walkthrough/${f}`, readDoc(`media/walkthrough/${f}`)])]
  for (const [pageName, text] of pages) {
    for (const stale of ['default `basename`', 'the last path segment of the working directory', 'follow the range, the model chips and the provider switch',
      'is true again until 1.14\'s join', 'Fill left of it is spare', 'needs `tokenPace.attribution: session`']) {
      assert.equal(flatText(text).includes(stale), false, `${pageName} still says: ${stale}`)
    }
  }
})

test('the German pass: every interface text the 1.14 pages and notes quote has the German counterpart the glossary names (1.14 P9, §6)', () => {
  // §6 of 1.14: the project filter, the Projects row, the fold, (no project), other projects, the folded line, the note,
  // at least, session records; the leftovers' label form; the bar by reaching the marker.
  assert.deepEqual([GERMAN['Projects'], GERMAN['projects ({0}) ▾'], GERMAN['(no project)'], GERMAN['other projects'], GERMAN['project filter: {0}'], GERMAN['Last activity: {0}']],
    ['Projekte', 'Projekte ({0}) ▾', '(kein Projekt)', 'weitere Projekte', 'Projektfilter: {0}', 'Letzte Aktivität: {0}'])
  assert.equal(GERMAN['{0} projects folded into other projects (at most {1} are kept)'], '{0} Projekte unter „weitere Projekte“ zusammengefasst (höchstens {1} werden behalten)')
  assert.equal(GERMAN['All projects — the project filter does not apply to this section.'], 'Alle Projekte — der Projektfilter gilt für diesen Abschnitt nicht.')
  // 2.0 fix pass (pinned and changed: F5 — the Projects note says "session data", "records" is the Records section's word). The German was the data word already.
  assert.equal(GERMAN['at least — session data older than {0} days are not kept'], 'mindestens — Sitzungsdatensätze älter als {0} Tage werden nicht behalten')
  assert.equal(GERMAN['Token Pace: usage summary copied as markdown (model names and project labels included).'], 'Token Pace: Verbrauchsübersicht als Markdown kopiert (Modellnamen und Projektbezeichnungen enthalten).')
  assert.equal(GERMAN['sessions count each session’s whole lifetime, which can reach outside this range'], 'Sitzungen zählen die gesamte Lebensdauer jeder Sitzung, die über diesen Zeitraum hinausreichen kann')
  assert.deepEqual([GERMAN['rejected at {0}'], GERMAN['{0} % used — exhausted until the reset at {1}.'], GERMAN['{0}, {1}']], ['abgelehnt ({0})', '{0} % verbraucht — erschöpft bis zum Reset ({1}).', '{0}, {1}'])
  assert.ok(nlsDe['config.timeProgressStyle.description'].includes('Füllung, die die Marke noch nicht erreicht hat, ist Reserve; Füllung jenseits davon ist dem Tempo voraus'))
  assert.ok(nlsDe['config.showProjectNames.description'].includes('standardmäßig ein gesalzenes, stabiles Pseudonym'))
  // The clock stamps the pages quote in German take the label form (§6: never „um {0}" — the frame's germanClockProblems
  // holds every CLOCK_STAMP_KEYS value to it; these are the ones a reader of the pages meets).
  assert.deepEqual([GERMAN['The agent hook reported at {0}: waiting for approval.'], GERMAN['Last attempt at {0} failed: {1}']],
    ['Der Agent-Hook meldete ({0}): wartet auf Freigabe.', 'Letzter Versuch ({0}) fehlgeschlagen: {1}'])
})

// ---------------------------------------------------------------------------
// 1.15 P7 (§4 P7, §3 F3, §1, §7c's notes for P7): the release notes, the pages' 1.15 sentences, the German pass
// ---------------------------------------------------------------------------

/**
 * 1.15 P7 (the lead's note for P7): what the 1.15.0 notes state of the versions and the ledger are literals of 1.15.0 —
 * the snapshot version, the export's schema and the agent tables' revision it ships, and the 25 entries of
 * l10n/rekey.json on base 1339323 (the 1.14.0 release) —, so that 2.0's `--start` and a later version bump leave this
 * test as it is; the notes test reads no live constant and no live ledger. The pages test below compared the counts the
 * pages state with the repository while the ledger was 1.15's (its base 1339323); 2.0 P1 pinned those reads as literals.
 */
const RELEASED_1_15 = { STATE_VERSION: 9, EXPORT_SCHEMA_VERSION: 5, AGENT_TABLES_REVISION: 10, LEDGER: 25 } as const
const UTC_1_15: TimeConfig = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }
const QUOTA_AUTO_LINE = 'Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”. Source of this figure: {0}.'
const QUOTA_CACHE_LINE = 'Token Pace makes no fetch of its own while tokenPace.quotaSource is “cache”. Source of this figure: {0}.'
const QUOTA_QUESTION = 'Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”: the figures are what Claude Code and Codex last wrote on this machine. Fetch them from the provider from now on? That uses your Claude Code access token.'
const QUOTA_CACHE_MESSAGE = 'Token Pace makes no fetch of its own while tokenPace.quotaSource is “cache”. Set it to “poll” to fetch from the provider.'
const NAMES_CLOSED_LINE = 'Project names were switched to "basename" while VS Code was closed — re-reading the transcripts.'
/** 1.15 §3 A7, §7a Q1, O1: the six languages' reset clock in the bar — one label, the slot opening its value (French with
 *  its no-break space before the colon; the pages write a plain one, as they write *Période :*). */
const RESET_LABEL_1_15: Readonly<Record<string, string>> = {
  fr: 'réinit.\u00a0: {0}', 'pt-br': 'renovação: {0}', it: 'reset: {0}', pl: 'reset: {0}', nl: 'reset: {0}', vi: 'đặt lại: {0}',
}

test('the 1.15.0 release notes: the newest entry, its date set at publish, Added, Changed, Fixed, Privacy and Internal in order, the quota card\'s line and the question, the clocks, the glue, the projects, the six reset forms as the code has them, the versions and the ledger as 1.15.0 ships them, nothing unverified (1.15 P7)', () => {
  const project = require('../src/project') as typeof import('../src/project')
  const { resetClock, clockStamp } = require('../src/time') as typeof import('../src/time')
  const { needsNamesReread } = require('../src/agg') as typeof import('../src/agg')
  const { READABLE_STATE_VERSIONS } = require('../src/types') as typeof import('../src/types')
  const log = readDoc('CHANGELOG.md')
  // 2.0 P11 (pinned and changed: "the newest entry"): 2.0.0 stands above it since 2.0 — the 1.15.0 entry is read by its
  // heading, and 2.0.0's undated entry has to stand above it.
  const first = log.indexOf('\n## 1.15.0 ')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  assert.ok(first > 0 && headingOf('2.0.0').test(log.slice(0, first)), 'the 2.0.0 entry does not stand above the 1.15.0 entry, undated')
  // The release cadence: the date is set at publish; 1.14.0 below it, undated, as 1.13.0, 1.12.0 and 1.11.0.
  assert.match(entry, /^\n## 1\.15\.0 — (?:<date set at publish>|\d{4}-\d{2}-\d{2}(?: \(first published with [0-9.]+\))?)\n\n\*\*The quota card says when Token Pace is not fetching\.\*\*/, 'the CHANGELOG\'s 1.15.0 entry is not there with its date left for the publish, or does not open with its summary')
  assert.ok(headingOf('1.14.0', true).test(log.slice(second)), 'the 1.14.0 entry does not follow, undated')
  for (const v of ['1.13.0', '1.12.0', '1.11.0']) assert.ok(headingOf(v).test(log), `the ${v} entry is gone or dated`)
  const flat = flatText(entry)
  const heads = ['### Added', '### Changed', '### Fixed', '### Privacy', '### Internal']
  const order = heads.map((h) => flat.indexOf(h))
  assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'the 1.15.0 entry\'s sections are missing or out of order')
  const section = (h: string): string => { const at = heads.indexOf(h); return flat.slice(order[at], at + 1 < heads.length ? order[at + 1] : undefined) }
  const vm = readDoc('src/viewModel.ts')
  const host = readDoc('src/extension.ts')
  const main = readDoc('src/webview/main.ts')

  // Added: the quota card's line (its two sentences, the stale rule, the origins left out), the question, the folded line.
  assert.ok(vm.includes(`t('${QUOTA_AUTO_LINE}', holder)`) && vm.includes(`t('${QUOTA_CACHE_LINE}', holder)`), 'the quota card\'s line is not the view model\'s')
  assert.ok(vm.includes("if (mode !== 'auto' && mode !== 'cache') return null") && vm.includes("q.origin === 'poll' || q.origin === 'push') return null")
    && vm.includes('if (age === null || !(age > cfg.staleAfterMinutes)) return null'), 'the line is drawn under another rule now: say so in the notes')
  assert.ok(vm.includes("action: { label: t('Fetch quota now'), command: 'tokenPace.refreshQuota' },"))
  assert.deepEqual([properties['tokenPace.quotaSource'].default, properties['tokenPace.staleAfterMinutes'].default], ['auto', 20])
  for (const key of [QUOTA_QUESTION, 'Switch to poll', 'Show what is sent', 'Not now', QUOTA_CACHE_MESSAGE]) {
    assert.ok(host.includes(`t('${key}')`), `src/extension.ts no longer asks with: ${key}`)
  }
  assert.ok(host.includes("if (await askToPoll()) return") && host.includes("if (consent.state() === 'denied') {"), 'Fetch Quota Now under auto no longer asks first')
  assert.ok(main.includes("if (typeof d.projectsFolded === 'string' && d.projectsFolded) li.push(esc(d.projectsFolded));"), 'the page\'s Data quality no longer draws the folded line')
  assert.equal(project.PROJECT_CAP, 200)
  const added = section('### Added')
  for (const claim of [
    '**The quota card says that Token Pace made no fetch of its own.** Under `tokenPace.quotaSource` `auto` or `cache`, once a reading is older than `tokenPace.staleAfterMinutes` (20 minutes by default) and marked ⚠ stale',
    `*${QUOTA_AUTO_LINE.replace('{0}', 'claude.json')}*`, 'and the tooltip, the Quick Pick and the markdown document carry the same sentence',
    'Under `poll`, for a fresh reading and for a reading Token Pace fetched itself earlier there is none.',
    '**Fetch Quota Now under `auto` asks.**', '*That uses your Claude Code access token.*', '*Show what is sent* opens the consent dialog, and only its *Allow* sets `tokenPace.quotaSource` to `poll` in your user settings and fetches',
    'once network access is allowed the button reads *Switch to poll*', '*Not now* changes nothing, and the local sources are read again',
    'Under `cache` the command says how to fetch and asks nothing.', 'The question comes only after the command.',
    '**The dashboard\'s Data quality section says how many projects folded** into *other projects* — *3 projects folded into other projects (at most 200 are kept)* —', 'under a project filter too',
  ]) assert.ok(added.includes(claim), `the 1.15.0 entry does not say: ${claim}`)

  // Changed: the six reset forms (the bundles and their manifest examples), the attribution sentences, the Quick Pick rows.
  const bundle = (id: string): Record<string, string> => JSON.parse(readDoc(`l10n/bundle.l10n.${id}.json`)) as Record<string, string>
  const nlsOf = (id: string): Record<string, string> => JSON.parse(readDoc(`package.nls.${id}.json`)) as Record<string, string>
  for (const [id, label] of Object.entries(RESET_LABEL_1_15)) {
    assert.equal(bundle(id)['resets at {0}'], label, `${id} writes the bar's reset otherwise`)
    assert.ok(nlsOf(id)['config.resetFormat.enum.absolute'].includes(label.replace('{0}', '06:00')), `${id}'s resetFormat example does not follow the bar`)
  }
  assert.equal(bundle('fr')['{0}, {1} window: {2} used, runs out at {3} — before it resets at {4}.'].replace(/\u00a0/g, ' '), '{0}, fenêtre {1} : {2} utilisés, épuisement prévu : {3} — avant la réinitialisation ({4}).')
  // 2.0 P9 (pinned and changed: §3 C6, R-O1-115-records-word — the manifest's project value says "per-session data" since
  // 2.0; the 1.15.0 notes' *per-session records* is that release's history and stays as written, a literal below).
  assert.deepEqual([nlsEn['config.attribution.enum.project'], nlsEn['config.attribution.enum.session'], nlsEn['config.dashboard.sections.enum.sessions']],
    ['Per-project figures and per-session data', 'The same as “project” — kept so that a value written earlier stays valid', 'Per-session breakdown (needs tokenPace.attribution)'])
  assert.deepEqual(properties['tokenPace.attribution'].enum, ['none', 'project', 'session'])
  const views = readDoc('src/textViews.ts')
  for (const call of ["p.key === UNATTRIBUTED ? t('No project: {0}', p.usage)", ": p.key === OTHER_PROJECTS ? t('Other projects: {0}', p.usage)",
    "key === UNATTRIBUTED ? t('Top project — no project: {0}', usage)", ": key === OTHER_PROJECTS ? t('Top project — other projects: {0}', usage)"]) {
    assert.ok(views.includes(call), `src/textViews.ts no longer writes: ${call}`)
  }
  assert.equal(project.cleanProjectName('other projects'), 'other_projects')
  const changed = section('### Changed')
  for (const claim of [
    '**French, Brazilian Portuguese, Italian, Polish, Dutch and Vietnamese write the reset clock one way**: a label in the status bar, the Quick Pick and the notifications — `réinit. : lun. 06:00`, `renovação: 06:00`, `reset: 06:00`, `đặt lại: 06:00` —, brackets inside a sentence',
    'their examples of `tokenPace.resetFormat` follow the bar',
    // 2.0 P9 (pinned and changed: §3 C6 — 1.15.0's value as a literal of history; the manifest says "per-session data" now).
    '`project` reads *Per-project figures and per-session records*', `\`session\` *${nlsEn['config.attribution.enum.session']}*`, '`sessions` section *needs tokenPace.attribution*',
    'The two values have always stored and shown the same; a `session` in your settings stays valid, and nothing is migrated.',
    '**The Quick Pick\'s two special project rows** read *No project: 12.4K* and *Other projects: 3.1K*', '*Top project — no project: …* and *Top project — other projects: …*',
    'where they read *Project other projects: …*', 'not by native speakers',
  ]) assert.ok(changed.includes(claim), `the 1.15.0 entry does not say: ${claim}`)

  // Fixed: the clocks (the code's forms, from the fixtures' own clock), the glue, the closed switch.
  assert.ok(readDoc('src/paceExplain.ts').includes('? i.resetClock(i.resetsAt - span + (span * i.pace.minElapsedPercent) / 100)'), 'the measuring line no longer writes resetClock\'s form')
  assert.equal(underLocale(undefined, () => resetClock(Date.UTC(2026, 8, 29, 14, 0), Date.UTC(2026, 8, 28, 9, 0), UTC_1_15)), 'Tu 14:00')
  assert.equal(properties['tokenPace.pace.minElapsedPercent'].maximum, 20)
  assert.ok((24 / 168) * 100 < 14.3 && (24 / 168) * 100 > 14.2, 'a day of a seven-day window is not 14.3 %')
  assert.equal(underLocale(undefined, () => clockStamp(Date.UTC(2026, 8, 28, 22, 10), Date.UTC(2026, 8, 29, 9, 0), UTC_1_15)), '2026-09-28 22:10')
  assert.ok(readDoc('src/stats.ts').includes('const firstAt = first === null ? null : clockStamp(first * MS_HOUR, now, ctx.tcfg)'))
  assert.deepEqual([GERMAN['prompt cache · expired at {0} (last reading)'], GERMAN['Local estimate — {0} tokens in the last {1} h, first counted at {2}. Not the provider’s window; no limit is known.']],
    ['Prompt-Cache · abgelaufen: {0} (letzter Messwert)', 'Lokale Schätzung — {0} Token in den letzten {1} h, erstmals gezählt: {2}. Nicht das Fenster des Anbieters; es ist kein Limit bekannt.'])
  assert.ok(main.includes('const FIGURE_NOUN_GLUE_RE = ') && main.includes('const FIGURE_LABEL_KEYS: ReadonlyArray<readonly [string, string]> = ['))
  assert.ok(main.includes("['Avg turn time {0} · P90 {1}', '{1}'],") && main.includes("['CV {0} · {1} spiky day(s)', '{0}'],"))
  assert.ok(host.includes(`log.info('${NAMES_CLOSED_LINE}')`), 'src/extension.ts no longer logs the closed switch')
  // 2.0 P5 (pinned and changed: the takeover re-reads for a second reason too — a provider the leader's build did not
  // read, §0a.5 — so the condition names both; the 1.15.0 claim stands). 2.0 P9 (pinned and changed: §3 C7 — and a third,
  // a leader's table built under none or by 1.13 read by a follower under project or session).
  assert.ok(host.includes('function restoreFollowerAgg(') && host.includes('if (followerKeptHash || followerKeptUnread || followerKeptBuckets) {'), 'a follower no longer keeps its leader\'s table, or no longer re-reads at a takeover')
  assert.equal(needsNamesReread({ version: 9, projectNames: 'hash' } as unknown as Parameters<typeof needsNamesReread>[0], 'project', true), true)
  assert.equal(needsNamesReread({ version: 9 } as unknown as Parameters<typeof needsNamesReread>[0], 'project', true), false, 'a 1.14 snapshot is re-read now: say so in the notes')
  const fixed = section('### Fixed')
  for (const claim of [
    '**Every clock that may lie on another day names it.**', '*Measuring until 20 % of the window has passed (Tu 14:00)*',
    'with `tokenPace.pace.minElapsedPercent` above 14.3', '(*expired at 2026-09-28 22:10*)', 'German writes „abgelaufen: …" and „erstmals gezählt: …".',
    '**A figure stays with its label and its word in a narrow sidebar.** `CV 0.36`, `P90 12 min`, `21 days`', 'a figure after an ordinary word of a sentence may still start the next line',
    '**A names switch made while VS Code was closed is noticed.**', `*${NAMES_CLOSED_LINE}*`,
    'A switch made across the update from 1.14 is not noticed — *Re-read Token History* brings the names back.',
  ]) assert.ok(fixed.includes(claim), `the 1.15.0 entry does not say: ${claim}`)

  // Privacy: the read contract, the snapshot field only with attribution on, the question and the consent.
  assert.ok(readDoc('src/types.ts').includes("projectNames?: 'basename' | 'hash'"))
  assert.ok(readDoc('src/agg.ts').includes("if (this.attribution !== 'none') snap.projectNames = this.projectNamesValue"), 'the names setting is written under none now')
  for (const file of ['src/exporter.ts', 'src/diagnostics.ts', 'src/notify.ts']) {
    if (existsSync(join(ROOT, file))) assert.equal(readDoc(file).includes('projectNames'), false, `${file} carries the names setting`)
  }
  assert.ok(host.includes('const allowed = await consent.request()\n      // As in offerFetchOnce'), 'the question no longer leads into the consent dialog')
  const privacy = section('### Privacy')
  for (const claim of ['**Nothing new is read.**', 'no field of a transcript, a Codex rollout, `~/.claude.json` or a credentials document is read that 1.14 did not read',
    '**The snapshot records the names setting**', '`basename` or `hash`, a setting\'s value, never a name', 'under `none` the snapshot is what 1.14 wrote',
    '**The question leads into the existing consent.**', 'the access token is read only after the consent dialog\'s *Allow*, with `poll` set, as before']) {
    assert.ok(privacy.includes(claim), `the 1.15.0 entry does not say: ${claim}`)
  }

  // Internal: the versions and the ledger as 1.15.0 ships them (RELEASED_1_15's literals), the frame's counts, the list.
  assert.ok(READABLE_STATE_VERSIONS.includes(RELEASED_1_15.STATE_VERSION))
  const internal = section('### Internal')
  for (const claim of [
    `\`STATE_VERSION\` ${RELEASED_1_15.STATE_VERSION}, \`EXPORT_SCHEMA_VERSION\` ${RELEASED_1_15.EXPORT_SCHEMA_VERSION} and \`AGENT_TABLES_REVISION\` ${RELEASED_1_15.AGENT_TABLES_REVISION}`,
    `1.15's holds ${RELEASED_1_15.LEDGER} entries since the 1.14.0 release (\`l10n/rekey.json\`)`,
    '`RESET_CLOCK_KEYS` holds 13 slots in 12 keys', '`CLOCK_STAMP_KEYS` 41 slots in 39 keys', 'one test holds the six languages\' one reset form',
    '**`FIGURE_LABEL_KEYS`** lists the 14 page texts whose figure follows its name without a colon, 18 places in all', '677 probe files',
  ]) assert.ok(internal.includes(claim), `the 1.15.0 entry does not say: ${claim}`)

  // Claims the notes must not make: nothing beyond an AI agent's reading, no path, file, package, review or date of publish.
  for (const never of [/professional/i, /native[- ]quality/i, /proofread/i, /certified/i, /fluent/i, /\breview/i, /(?<!un)tested on macOS/i,
    /set to session/, /Group usage by/, /this is the figure/, /last held/]) {
    assert.equal(never.test(entry), false, `the 1.15.0 entry says ${never}`)
  }
  for (const never of [/\/home\//, /plan-1\.\d+/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//, /[A-Za-z]:\\/, /\/tmp\//, /package\.json/, /Review [123L]\b/, /\bP[1-9]\b/, /\bO1\b/, /\b1339323\b/]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 1.15.0 entry mentions ${never}`)
  }
  // The one date in the entry's body is the prompt cache's example; the entry's own date stands in its heading.
  assert.deepEqual(bodyOf(entry).match(/\d{4}-\d{2}-\d{2}/g), ['2026-09-28'])
})

test('the pages carry the sentences of the 1.15 documentation package, held to the code — the quota card\'s line and the question, the clocks, the glue, the folded line, the Quick Pick\'s rows, the closed switch and the follower, the six reset forms, the ledger and the frame — and the old claims are gone (1.15 P7)', () => {
  const project = require('../src/project') as typeof import('../src/project')
  const { clockStamp } = require('../src/time') as typeof import('../src/time')
  const main = readDoc('src/webview/main.ts')
  const auto = QUOTA_AUTO_LINE.replace('{0}', 'claude.json')

  // quota-sources.md, troubleshooting.md, commands.md, dashboard.md, status-bar.md, settings.md, privacy.md, the
  // walkthrough: the line, the question with its answers, the re-read after it, cache and its greyed command.
  assert.equal(properties['tokenPace.staleAfterMinutes'].default, 20)
  assert.ok(readDoc('package.json').includes('"enablement": "config.tokenPace.quotaSource != \'cache\'"'), 'Fetch Quota Now is no longer greyed out under cache: say so on the pages')
  assert.ok(readDoc('src/textViews.ts').includes("{ label: t('Fetch quota now'), command: 'tokenPace.refreshQuota' },"), 'the Quick Pick no longer offers Fetch quota now')
  assert.ok(readDoc('src/statusText.ts').includes("return note === null ? [] : ['', `$(info) ${note.text}`]"), 'the tooltip no longer prints the line as a paragraph after the freshness line')
  assert.ok(readDoc('src/quotaManager.ts').includes('No fetch of our own: quotaSource is "${this.opts.mode}". Set it to "poll" to fetch here.')
    && readDoc('src/extension.ts').includes('quotaMgr.invalidate()\n    render(true)'), 'Fetch Quota Now without a switch no longer reads the local sources again')
  const quota = flatText(doc.quotaSources)
  for (const claim of ['**A stale reading under `auto` or `cache`.**', `"${auto}"`, '(the tooltip in a paragraph after the freshness line, `$(info) …`)',
    '*Show what is sent* opens the consent dialog below, and only its *Allow* sets `tokenPace.quotaSource` to `poll` in your user settings and fetches',
    '*Not now* or Escape changes nothing, and the command then reads the local sources again.', 'The question follows every *Fetch Quota Now* under `auto` — nothing is remembered —',
    'Under `cache` the command is greyed out in the Command Palette; reached from the Quick Pick\'s *Fetch quota now*, it says how to fetch and asks nothing (*Open Settings*).',
    'A reading of our own from a time the setting was `poll` gets no sentence']) {
    assert.ok(quota.includes(claim), `docs/quota-sources.md does not say: ${claim}`)
  }
  const trouble = flatText(doc.troubleshooting)
  for (const claim of ['**Fetch Quota Now only asks a question.** Under `tokenPace.quotaSource: auto`, the default, Token Pace makes no fetch of its own', `*${auto}* (since 1.15)`,
    '*Fetch Quota Now* then asks, every time you run it, whether to fetch from the provider from now on', '*Not now* changes nothing and reads the local sources again',
    'under `cache` it says how to fetch and asks nothing', 'A first hour that lay on the day before names it (since 1.15): *first counted at 2026-09-03 23:00*.']) {
    assert.ok(trouble.includes(claim), `docs/troubleshooting.md does not say: ${claim}`)
  }
  assert.equal(underLocale(undefined, () => clockStamp(Date.UTC(2026, 8, 3, 23, 0), Date.UTC(2026, 8, 4, 1, 30), UTC_1_15)), '2026-09-03 23:00')
  const fetchRow = doc.commands.split('\n').find((l) => l.startsWith('| `Token Pace: Fetch Quota Now`')) ?? ''
  for (const claim of ['Under `quotaSource: auto`, the default, which makes no fetch of its own, it asks every time whether to fetch from the provider from now on',
    '*Show what is sent* (or *Switch to poll* once network access is allowed) and *Not now*', 'reads the local sources again after the answer when nothing was switched',
    'under `poll` it fetches', 'Greyed out in the Command Palette under `quotaSource: cache`; reached from the Quick Pick there, it says how to fetch and asks nothing']) {
    assert.ok(fetchRow.includes(claim), `docs/commands.md's Fetch Quota Now row does not say: ${claim}`)
  }
  const dash = flatText(doc.dashboard)
  for (const claim of [`(\`${auto}\`), under \`auto\` with a *Fetch quota now* button, which asks whether to fetch from the provider from now on`,
    'the measuring phase with the time it ends (with its weekday a day or more ahead, 1.15)',
    'and, with attribution on, how many projects folded into *other projects* (*3 projects folded into other projects (at most 200 are kept)*, since 1.15 as the Quick Pick and the markdown document print it — under a project filter too, since it speaks of the store)']) {
    assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  }
  assert.ok(main.includes('\'<div class="meta srcnote">\''), 'the card draws the line otherwise now')
  assert.ok(flatText(doc.statusBar).includes(`paragraph after the freshness line (1.15): \`$(info) ${auto}\``))
  const settingsRow = (name: string): string => doc.settings.split('\n').find((l) => l.startsWith(`| \`${name}\` |`)) ?? ''
  assert.ok(settingsRow('quotaSource').includes('since 1.15 a stale reading says on the card that Token Pace makes no fetch of its own, and *Fetch Quota Now* asks whether to switch to `poll`'))
  assert.ok(settingsRow('staleAfterMinutes').includes('under `quotaSource` `auto` or `cache` the quota card, the tooltip and the text views say beside it that Token Pace makes no fetch of its own (1.15)'))
  assert.ok(settingsRow('attribution').includes('`project` and `session` store and show the same'), 'docs/settings.md no longer says what A8\'s sentences say')
  const privacy = flatText(doc.privacy)
  assert.ok(privacy.includes('Since 1.15 *Fetch Quota Now* under `auto` asks whether to fetch from now on; its *Show what is sent* opens the same consent dialog, and only that dialog\'s *Allow* writes `poll` into your user settings — the question reads nothing and fetches nothing by itself.'))
  assert.ok(privacy.includes('and since 1.15 beside it `projectNames`, the `showProjectNames` value the table was built under — `basename` or `hash`, a setting\'s value, never a name)'))
  // Review 2 F10: the attribution bullet P4 lengthened is wrapped again — every line of it at most 120 characters.
  const lines = doc.privacy.split('\n')
  const from = lines.findIndex((l) => l.startsWith('* with `tokenPace.attribution` on'))
  const to = lines.findIndex((l, i) => i >= from && l.endsWith('and the snapshot carries no key.'))
  assert.ok(from > 0 && to > from && lines.slice(from, to + 1).every((l) => l.length <= 120), 'docs/privacy.md\'s attribution bullet has a line longer than 120 characters')
  assert.ok(flatText(readDoc('media/walkthrough/quota.md')).includes('the dashboard\'s quota card then says that Token Pace made no fetch of its own and where the figure comes from'))

  // The clocks: numbers.md (the measuring end), prompt-cache.md (the expiry), history.md (the write guard's quiet hour).
  assert.ok(flatText(doc.numbers).includes('`Measuring until 20 % of the window has passed (Tu 14:00)` — with the weekday in front once that end is a day or more ahead, as the reset is written: at the setting\'s maximum of 20 % a seven-day window measures for 33.6 hours.'))
  assert.equal(Math.round(0.2 * 168 * 10) / 10, 33.6)
  assert.ok(flatText(doc.promptCache).includes('`prompt cache · expired at 21:40 (last reading)`, with the day in front — `expired at 2026-09-28 22:10` — when that expiry lay on an earlier day.'))
  assert.ok(flatText(doc.history).includes('A fetch whose windows all repeat the previous reading therefore leaves no sample, so a quiet hour shows one reading, not four'))
  // 2.1.1 audit (pinned and changed: the sentence ended at "closes"): A6-6 — a save that changes nothing writes nothing.
  assert.ok(flatText(doc.history).includes('A sample that is kept is on disk right after the fetch that brought it — the file is saved at once, and again every five minutes and when the window closes; since 2.1.1 a save that would write what the file already holds leaves it alone, so the other windows do not reload for nothing.'))
  assert.ok(readDoc('src/quotaManager.ts').includes('if (this.history.add('), 'the history is no longer saved at the fetch: say so in docs/history.md')

  // sessions.md: the Quick Pick's rows (told apart by their key), the closed switch, the follower, the folded line's places.
  const sessions = flatText(doc.sessions)
  for (const claim of ['In the Quick Pick the two keys that are no folder read as themselves since 1.15 — *No project: 12.4K* and *Other projects: 3.1K*',
    'where 1.14 wrote *Project other projects: …*; they are told apart by their key, so a folder that is really named `other projects` keeps *Project other_projects: …*',
    'so a switch from `hash` to `basename` made while VS Code is closed is noticed at the next start',
    'with `basename` in its own settings and `hash` in the snapshot it shows the pseudonyms, logs nothing and reads nothing again; when it takes the lease over, it reads the transcripts again under its own setting and the names come back',
    'and the Data quality section of the dashboard (since 1.15), the Quick Pick and the markdown document always do — under a project filter too.']) {
    assert.ok(sessions.includes(claim), `docs/sessions.md does not say: ${claim}`)
  }
  assert.equal(project.cleanProjectName('other projects'), 'other_projects')
  assert.ok(readDoc('src/extension.ts').includes("if (namesRereadAtLoad) log.info('" + NAMES_CLOSED_LINE + "')"), 'the closed switch\'s line is logged otherwise now')

  // languages.md: the glue, the clocks, the six reset forms, In 1.15, the open questions.
  const languages = flatText(doc.languages)
  for (const claim of ['Since 1.15 a figure stays with the word after it as well — `21 days`, `از 21 روز` —',
    'one space only (`3 of 5 requests` keeps the space between *of* and `5`), and a figure is a run without a letter, so an identifier that ends in a digit — a session id, a model id, a pseudonym — keeps its space before the next word',
    'a list of the page\'s texts, not a rule about every word', 'and so may the Records\' *Peak day* and its date',
    'seventeen languages write a label before them, and Japanese, Korean, Simplified and Traditional Chinese, Hindi, Indonesian, Romanian, Arabic, Hebrew and Persian keep the particle or preposition that reads with a date',
    '**The reset clock** (1.15) takes one form in each language', '`réinit. : lun. 06:00` (a no-break space before the colon), `renovação: 06:00`, `reset: 06:00`, `đặt lại: 06:00`',
    'their examples of `tokenPace.resetFormat` in the settings follow the bar', 'The other twenty-one languages keep their forms — Russian *в* and Czech *v* take a weekday as well.',
    `**In 1.15** the twenty-seven languages worked through 1.15's ledger of English changes (${RELEASED_1_15.LEDGER} entries) in one package by an AI agent (Claude Opus 5.5): per language 23 texts — 9 new`,
    '11 read again', 'and 3 settings sentences translated anew', '621 values in all',
    'The Quick Pick\'s *No project: …* and *Other projects: …* rows reuse each language\'s 1.14 words',
    '(Korean turns the colon after “auto” in the question into a sentence break, the words unchanged)',
    'No German text changed after 1.15\'s English was frozen.',
    '1.15 answers that last one by default — the label or the brackets, as German writes them —, and a native speaker may overrule it.',
    '1.15 answers none of the others and leaves its own', 'None of them is decided by an agent.']) {
    assert.ok(languages.includes(claim), `docs/languages.md does not say: ${claim}`)
  }
  assert.equal(languages.includes('Korean and Arabic'), false, 'Arabic keeps the colon after “auto” (Review L reader R1): name Korean alone')
  // The six languages' words for *at* that the page names are the frame's list, and the bar's label each of them chose.
  const frame = readDoc('test/l10n.languages.test.ts')
  assert.ok(frame.includes("export const RESET_FORM_LANGUAGES_1_15: ReadonlyArray<string> = ['fr', 'pt-br', 'it', 'pl', 'nl', 'vi']"))
  const bundle = (id: string): Record<string, string> => JSON.parse(readDoc(`l10n/bundle.l10n.${id}.json`)) as Record<string, string>
  for (const [id, label] of Object.entries(RESET_LABEL_1_15)) assert.equal(bundle(id)['resets at {0}'], label, `${id} writes the bar's reset otherwise`)
  assert.deepEqual(['ru', 'cs'].map((id) => bundle(id)['resets at {0}']).map((v) => /(^|\s)(в|v) \{0\}/.test(v)), [true, true], 'Russian or Czech writes its reset otherwise now')
  // 23 texts a language, 27 languages: the 621 values the page counts.
  assert.equal(23 * 27, 621)

  // development.md: the ledger in the past, the frame's lists, the glue; the counts as literals of 1.15.0 (2.0 P1, below).
  const dev = flatText(doc.development)
  for (const claim of ['and `PENDING_ALLOWED` was true again until 1.15\'s join.', 'Two tests had read the live ledger\'s figures and the live version constants until that `--start 1339323`',
    `The ledger closed at ${RELEASED_1_15.LEDGER} entries when the English was frozen`, `at the join \`PENDING_ALLOWED\` went back to false, ${RELEASED_1_15.LEDGER} entries since \`1339323\` and no list left`,
    '(`RELEASED_1_15`: 25 entries, `STATE_VERSION` 9, `EXPORT_SCHEMA_VERSION` 5, `AGENT_TABLES_REVISION` 10)',
    '`RESET_CLOCK_KEYS` holds 13 slots in 12 keys, one excepted', '`CLOCK_STAMP_KEYS` 41 slots in 39 keys', '`RESET_FORM_PREPOSITIONS_1_15`', '`QUOTA_SOURCE_LITERALS_1_15`',
    '`FIGURE_NOUN_GLUE_RE`', '`FIGURE_LABEL_KEYS` lists the page\'s texts whose figure follows its name without a colon — 18 `[key, placeholder]` rows over 14 texts', 'on 677 probe files since 1.15\'s join']) {
    assert.ok(dev.includes(claim), `docs/development.md does not say: ${claim}`)
  }
  // 2.0 P1 (pinned and changed: the block `if (ledger.base === '1339323') { … }`, which compared the pages' 1.15 figures
  // with the repository while the ledger was 1.15's — l10n/rekey.json's 25 entries, no list under l10n/pending/, the
  // frame's `PENDING_ALLOWED = false` line, the clock lists' `[13, 12, 1]` and `[41, 39, 0]` read from the frame,
  // FIGURE_LABEL_KEYS' `[18, 14]` read from src/webview/main.ts and the live EXPORT_SCHEMA_VERSION): `l10n-rekey.mjs
  // --start 45475e5` (the 1.15.0 release) began 2.0's ledger, with a list for each of the twenty-seven and
  // PENDING_ALLOWED true again, and 2.0 moves the export's schema to 6 — so the block went silent and its figures are
  // history. They are literals of 1.15.0 as it shipped (45475e5) from here on, and the page's sentences are held to them;
  // the guard is gone.
  const FRAME_1_15 = { RESET_CLOCK: [13, 12, 1], CLOCK_STAMP: [41, 39, 0], FIGURE_LABEL_KEYS: [18, 14] } as const
  assert.deepEqual([RELEASED_1_15.LEDGER, RELEASED_1_15.EXPORT_SCHEMA_VERSION], [25, 5])
  assert.ok(dev.includes(`at the join \`PENDING_ALLOWED\` went back to false, ${RELEASED_1_15.LEDGER} entries since \`1339323\` and no list left`), 'development.md: 1.15\'s join')
  assert.ok(dev.includes(`\`RESET_CLOCK_KEYS\` holds ${FRAME_1_15.RESET_CLOCK[0]} slots in ${FRAME_1_15.RESET_CLOCK[1]} keys, one excepted`) && FRAME_1_15.RESET_CLOCK[2] === 1, 'development.md: 1.15\'s RESET_CLOCK_KEYS')
  assert.ok(dev.includes(`\`CLOCK_STAMP_KEYS\` ${FRAME_1_15.CLOCK_STAMP[0]} slots in ${FRAME_1_15.CLOCK_STAMP[1]} keys`) && FRAME_1_15.CLOCK_STAMP[2] === 0, 'development.md: 1.15\'s CLOCK_STAMP_KEYS')
  assert.ok(dev.includes(`${FRAME_1_15.FIGURE_LABEL_KEYS[0]} \`[key, placeholder]\` rows over ${FRAME_1_15.FIGURE_LABEL_KEYS[1]} texts`), 'development.md: 1.15\'s FIGURE_LABEL_KEYS')
  assert.ok(dev.includes(`\`EXPORT_SCHEMA_VERSION\` ${RELEASED_1_15.EXPORT_SCHEMA_VERSION}, \`AGENT_TABLES_REVISION\` ${RELEASED_1_15.AGENT_TABLES_REVISION})`), 'development.md: the versions 1.15.0 shipped')

  // README: the quota bullet, the index row, the cap.
  const readme = flatText(README)
  assert.ok(readme.includes('read from local sources somebody else wrote, and an old reading says so. Fetching them ourselves is a separate decision, asked once; under `auto` *Fetch Quota Now* offers it.'))
  assert.ok(readme.includes('| [Quota sources](docs/quota-sources.md) | The cache file, what `auto` and `cache` say beside an old reading and what *Fetch Quota Now* asks, consent, our own fetch'))
  assert.ok(README.split('\n').length <= 200, 'README.md is longer than 200 lines')

  // The old claims stand nowhere a reader looks.
  const log = readDoc('CHANGELOG.md')
  const entry = log.slice(log.indexOf('\n## 1.15.0'), log.indexOf('\n## 1.14.0'))
  const pages: Array<[string, string]> = [['CHANGELOG.md 1.15.0', entry], ['README.md', README],
    ...Object.entries(doc).map(([k, v]): [string, string] => [`docs/${k}`, v]),
    ...readdirSync(join(ROOT, 'media/walkthrough')).map((f): [string, string] => [`media/walkthrough/${f}`, readDoc(`media/walkthrough/${f}`)])]
  for (const [pageName, text] of pages) {
    for (const stale of ['**A known limit:** a switch from `hash` to `basename`', 'the two need not look alike', 'and between `P90` and its figure',
      'A figure after a plain word, without a colon (`CV 0.36`, a count before its noun), may still start the next line', 'is true again until 1.15\'s join',
      'set to session', 'Group usage by', 'this is the figure', 'Disabled in `quotaSource: cache`']) {
      assert.equal(flatText(text).includes(stale), false, `${pageName} still says: ${stale}`)
    }
  }
  for (const id of ['', ...LANGUAGE_IDS.filter((i) => i !== 'en')]) {
    const file = id ? `package.nls.${id}.json` : 'package.nls.json'
    if (!existsSync(join(ROOT, file))) continue
    const nls = readDoc(file)
    if (id === '' || id === 'de') for (const stale of ['set to session', 'Group usage by']) assert.equal(nls.includes(stale), false, `${file} still says: ${stale}`)
  }
})

test('the German pass: every interface text the 1.15 pages and notes quote has the German counterpart the glossary names (1.15 P7, §6)', () => {
  // §6 of 1.15 and the fix pass after Review 2 (F1, F3): the quota source's words, the existing ones they reuse.
  assert.deepEqual([GERMAN[QUOTA_AUTO_LINE], GERMAN[QUOTA_CACHE_LINE]],
    ['Kein eigener Abruf, solange tokenPace.quotaSource „auto“ ist. Quelle dieses Werts: {0}.', 'Kein eigener Abruf, solange tokenPace.quotaSource „cache“ ist. Quelle dieses Werts: {0}.'])
  assert.equal(GERMAN[QUOTA_QUESTION], 'Kein eigener Abruf, solange tokenPace.quotaSource „auto“ ist: Die Werte sind, was Claude Code und Codex zuletzt auf diesem Rechner geschrieben haben. Künftig beim Anbieter abrufen? Dafür wird Ihr Claude-Code-Zugriffstoken verwendet.')
  assert.equal(GERMAN[QUOTA_CACHE_MESSAGE], 'Kein eigener Abruf, solange tokenPace.quotaSource „cache“ ist. Stellen Sie es auf „poll“, um beim Anbieter abzurufen.')
  assert.deepEqual([GERMAN['Switch to poll'], GERMAN['Show what is sent'], GERMAN['Not now'], GERMAN['Fetch quota now'], GERMAN['Open Settings']],
    ['Auf poll umstellen', 'Zeigen, was gesendet wird', 'Jetzt nicht', 'Kontingent jetzt abrufen', 'Einstellungen öffnen'])
  // The Quick Pick's rows (§6: „Kein Projekt", „Weitere Projekte", „Top-Projekt — …"), the folded line the page now draws.
  assert.deepEqual([GERMAN['No project: {0}'], GERMAN['Other projects: {0}'], GERMAN['Top project — no project: {0}'], GERMAN['Top project — other projects: {0}']],
    ['Kein Projekt: {0}', 'Weitere Projekte: {0}', 'Top-Projekt — kein Projekt: {0}', 'Top-Projekt — weitere Projekte: {0}'])
  assert.equal(GERMAN['{0} projects folded into other projects (at most {1} are kept)'], '{0} Projekte unter „weitere Projekte“ zusammengefasst (höchstens {1} werden behalten)')
  // The clocks (§6: the label form before a slot that may hold a date, never „um {0}"; the measuring line's brackets).
  assert.deepEqual([GERMAN['prompt cache · expired at {0} (last reading)'], GERMAN['prompt cache · expired at {0} (last reading) · hit ratio {1}']],
    ['Prompt-Cache · abgelaufen: {0} (letzter Messwert)', 'Prompt-Cache · abgelaufen: {0} (letzter Messwert) · Trefferquote {1}'])
  assert.ok(GERMAN['Local estimate — {0} tokens in the last {1} h, first counted at {2}. Not the provider’s window; no limit is known.'].includes('erstmals gezählt: {2}.'))
  assert.equal(GERMAN['Measuring until {0} % of the window has passed ({1}); no verdict before that.'], 'Messung läuft, bis {0} % des Fensters vergangen sind ({1}); vorher kein Urteil.')
  // The attribution sentences (§6, the German marks of the fix pass's F3).
  assert.deepEqual([nlsDe['config.attribution.enum.project'], nlsDe['config.attribution.enum.session'], nlsDe['config.dashboard.sections.enum.sessions']],
    ['Zahlen je Projekt und Datensätze je Sitzung', 'Dasselbe wie „project“ — bleibt, damit ein früher geschriebener Wert gültig bleibt', 'Aufschlüsselung je Sitzung (braucht tokenPace.attribution)'])
  // The reset clock the German bar has written since 1.14 — the form the six languages took in 1.15.
  assert.deepEqual([GERMAN['resets at {0}'], GERMAN['{0}, {1} window: {2} used, runs out at {3} — before it resets at {4}.']],
    ['Reset: {0}', '{0}, Fenster {1}: {2} verbraucht, leer: {3} — vor dem Reset ({4}).'])
})

/**
 * 2.0 P6 (§3 B3): docs/cost.md states the Gemini rows as the table holds them — the long-context rates and their
 * threshold, the promotional rate and its successor, the other rows —, the tooltip's long-context sentence as the code
 * writes it, the reason the Models table names, and the models the page does not list.
 */
test('2.0 P6: docs/cost.md states Gemini\'s rows, the long-context tier and the promotional rate as the price table holds them', () => {
  const cost = flatText(doc.cost)
  // As the page writes a rate: whole dollars bare, else at least two decimals ($0.30, $0.125).
  const money = (n: number): string => `$${Number.isInteger(n) ? n : (String(n).split('.')[1] ?? '').length >= 2 ? String(n) : n.toFixed(2)}`
  // The oldest rule: gemini-2.5-pro's own rates ended when Google routed it to 3.8 Flash (GEMINI_25_PRO_ROUTED).
  const rule = (model: string): import('../src/prices').PriceRule => PRICES[model].at(-1)!
  for (const [model, title] of [['gemini-2.5-pro', 'Gemini 2.5 Pro'], ['gemini-3.1-pro-preview', 'Gemini 3.1 Pro Preview']] as const) {
    const r = rule(model)
    assert.ok(r.long, `${model} has no long-context rates`)
    const claim = `**${title}**${r.until ? `, until ${longDay(r.until)} (below),` : ''} ${money(r.input)} / ${money(r.cacheRead)}${model === 'gemini-2.5-pro' ? ' cached' : ''} / ${money(r.output)} `
      + `${model === 'gemini-2.5-pro' ? 'below it ' : ''}and ${money(r.long.input)} / ${money(r.long.cacheRead)} / ${money(r.long.output)}`
    assert.ok(cost.includes(claim), `docs/cost.md does not say: ${claim}`)
    assert.equal(r.long.above, 200_000)
  }
  assert.ok(cost.includes('a request whose prompt is longer than **200,000 tokens** at a higher rate'))
  // The promotional rule and its successor, from the three rows' two rules.
  for (const model of ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash']) {
    const [full, promo] = PRICES[model]
    assert.deepEqual([promo.input, promo.cacheRead, promo.output, full.input, full.cacheRead, full.output], [0.75, 0.075, 3.75, 1.5, 0.15, 7.5], model)
  }
  assert.ok(cost.includes('**Gemini 3.8 Flash**, **3.7 Flash** and **3.6 Flash** cost $0.75 per million input tokens, $0.075 cached and $3.75 output through'))
  // The other rows, each as the table has it.
  for (const [model, words] of [['gemini-3.5-flash', '3.5 Flash'], ['gemini-3.5-flash-lite', '3.5 Flash-Lite'], ['gemini-3.1-flash-lite', '3.1 Flash-Lite'],
    ['gemini-3-flash-preview', '3 Flash Preview'], ['gemini-2.5-flash', '2.5 Flash'], ['gemini-2.5-flash-lite', '2.5 Flash-Lite']] as const) {
    const r = rule(model)
    const claim = `${words} ${money(r.input)} / ${money(r.cacheRead)} / ${money(r.output)}`
    assert.ok(cost.includes(claim), `docs/cost.md does not say: ${claim}`)
  }
  // The sentences of the code, quoted as the reader sees them.
  const { readFileSync: read } = require('node:fs') as typeof import('node:fs')
  const status = read(join(__dirname, '..', 'src', 'statusText.ts'), 'utf8')
  assert.ok(status.includes("t('{0} long-context tokens have no published long-context rate and are left out.'"))
  assert.ok(cost.includes('*N long-context tokens have no published long-context rate and are left out.*'))
  assert.ok(cost.includes('with the reason *long-context rate unknown*'))
  // What is not priced: the models the page does not list, no family of Gemini's own.
  for (const model of ['gemini-3-pro-preview', 'gemini-3-flash']) {
    assert.equal(priceOf(model, GEMINI_CHECKED, { unknownModel: 'family' }), null, model)
    assert.ok(cost.includes(`\`${model}\``), `docs/cost.md does not name ${model}`)
  }
  assert.ok(cost.includes('`gemini-3-pro-preview` stays unpriced under either value'))
  assert.equal(priceOf('gemini-2.5-pro-002', GEMINI_CHECKED, { unknownModel: 'family' })?.family, 'gemini-2.5-pro')
  assert.ok(cost.includes('(`gemini-2.5-pro-002` → `gemini-2.5-pro`)'))
})

/**
 * 2.0 P11 (§4 P11, §0b.4): the figures 2.0.0 ships, as literals — the notes test reads no live constant and no live
 * ledger, so the next version's `--start` and a later bump of a version leave this test as it is (RELEASED_1_15's rule).
 * At this commit each literal equals the code: `STATE_VERSION` 9 (`src/types.ts`), `EXPORT_SCHEMA_VERSION` 6
 * (`src/exporter.ts`), `AGENT_TABLES_REVISION` 10 (`src/agg.ts`), and the ledger's 43 entries on base 45475e5 (the 1.15.0
 * release) with no pending list — the gates' `l10n-rekey --check` said so when this test was written.
 */
const RELEASED_2_0 = { STATE_VERSION: 9, EXPORT_SCHEMA_VERSION: 6, AGENT_TABLES_REVISION: 10, LEDGER: 43 } as const
const GEMINI_NO_QUOTA = 'Gemini CLI keeps no quota on this machine, and its plans count requests, not tokens — Token Pace shows no limit, no reset and no pace for it.'
const GEMINI_RETENTION = 'Gemini CLI deletes chat recordings after 30 days by default; usage Token Pace had not read before then is not counted.'
const GEMINI_TOTALS_SHORT = 'Since this VS Code window opened: {0} Gemini CLI responses with a recorded total below input + output, counted as recorded.'
const LONG_UNPRICED = '{0} long-context tokens have no published long-context rate and are left out.'
const PROJECTS_NOTE_2_0 = 'at least — session data older than {0} days are not kept'

test('the 2.0.0 release notes: the newest entry, its date set at publish, Added, Changed, Fixed, Privacy and Internal in order, Gemini CLI as the third provider — its recordings, card, prices, settings and lines —, the accent, the switch, the words, schema 6, the start-up races, what is read and never read, the versions and the ledger as 2.0.0 ships them, nothing unverified (2.0 P11; 2.1 P7: found by its heading, the 2.1.0 entry above it)', () => {
  const adapters = require('../src/adapters') as typeof import('../src/adapters')
  const { GEMINI_SEEN_CAP } = require('../src/agg') as typeof import('../src/agg')
  const { READABLE_STATE_VERSIONS } = require('../src/types') as typeof import('../src/types')
  const log = readDoc('CHANGELOG.md')
  // 2.1 P7 (pinned and changed: the entry was the newest — `log.indexOf('\n## ')` — and is found by its heading now, the
  // 2.1.0 entry above it; the rest of the test unchanged).
  const first = log.indexOf('\n## 2.0.0 ')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  assert.ok(first > 0 && headingOf('2.1.0').test(log.slice(0, first)), 'the 2.1.0 entry does not stand above the 2.0.0 entry, undated')
  // The release cadence: the date is set at publish; 1.15.0 below it, undated, as every entry since 1.11.0.
  assert.match(entry, /^\n## 2\.0\.0 — (?:<date set at publish>|\d{4}-\d{2}-\d{2}(?: \(first published with [0-9.]+\))?)\n\n\*\*Gemini CLI is the third provider\.\*\*/, 'the 2.0.0 CHANGELOG entry is not dated at publish, or does not open with its summary')
  assert.ok(headingOf('1.15.0', true).test(log.slice(second)), 'the 1.15.0 entry does not follow, undated')
  for (const v of ['1.14.0', '1.13.0', '1.12.0', '1.11.0']) assert.ok(headingOf(v).test(log), `the ${v} entry is gone or dated`)
  const flat = flatText(entry)
  const heads = ['### Added', '### Changed', '### Fixed', '### Privacy', '### Internal']
  const order = heads.map((h) => flat.indexOf(h))
  assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'the 2.0.0 entry\'s sections are missing or out of order')
  const section = (h: string): string => { const at = heads.indexOf(h); return flat.slice(order[at], at + 1 < heads.length ? order[at + 1] : undefined) }
  const gemini = adapters.adapterFor('gemini')

  // Added: the provider, its button and hue, its card's two sentences, its prices, its settings, its lines, the digest.
  assert.deepEqual([...adapters.SOURCES], ['claude', 'codex', 'gemini'])
  assert.deepEqual([gemini.title, gemini.quota, gemini.usagePageUrl, gemini.cacheReadsInInput, gemini.billsCacheWrite], ['Gemini CLI', false, null, true, false])
  assert.deepEqual(underLocale(undefined, () => [gemini.noQuotaNote(), gemini.retentionNote()]), [GEMINI_NO_QUOTA, GEMINI_RETENTION])
  assert.deepEqual([adapters.isGeminiChat('s.jsonl', join('h', '.gemini', 'tmp', 'p', 'chats', 's.jsonl')), adapters.isGeminiChat('a.jsonl', join('h', '.gemini', 'tmp', 'p', 'chats', 'parent', 'a.jsonl')),
    adapters.isGeminiChat('logs.json', join('h', '.gemini', 'tmp', 'p', 'logs.json')), adapters.isGeminiChat('s.json', join('h', '.gemini', 'tmp', 'p', 'chats', 's.json'))], [true, true, false, false])
  assert.ok(readDoc('src/dashboard.ts').includes('--gemini: var(--vscode-terminal-ansiCyan'), 'Gemini CLI\'s hue is no longer the terminal cyan: say so in the notes')
  assert.equal(GEMINI_CHECKED, '2026-10-01')
  assert.equal(GEMINI_PROMO_UNTIL, '2027-01-01')
  assert.equal(PRICES['gemini-2.5-pro'].at(-1)?.long?.above, 200_000)
  assert.equal(priceOf('gemini-3-pro-preview', GEMINI_CHECKED), null)
  assert.ok(readDoc('src/statusText.ts').includes(`t('${LONG_UNPRICED}'`))
  const pkg = JSON.parse(readDoc('package.json')) as { contributes: { configuration: Array<{ properties: Record<string, any> }> | { properties: Record<string, any> } } }
  const confs = Array.isArray(pkg.contributes.configuration) ? pkg.contributes.configuration : [pkg.contributes.configuration]
  const props = Object.assign({}, ...confs.map((c) => c.properties)) as Record<string, any>
  assert.deepEqual([props['tokenPace.geminiDir'].default, props['tokenPace.geminiDir'].scope], ['', 'machine'])
  assert.deepEqual(props['tokenPace.summary.scope'].enum, ['both', 'claude', 'codex', 'gemini'])
  assert.ok(props['tokenPace.budgets'].items.properties.scope.enum.includes('gemini'))
  assert.ok(props['tokenPace.planName'].properties.gemini && props['tokenPace.planPriceUsd'].properties.gemini, 'the plan settings take no gemini key')
  assert.equal(GEMINI_SEEN_CAP, 20_000)
  assert.ok(readDoc('src/viewModel.ts').includes(`t('${GEMINI_TOTALS_SHORT}', full(q.totalsShort))`))
  assert.ok(readDoc('src/digest.ts').includes("t('Cache hit rate — {0} {1} ({2}), {3} {4} ({5}), {6} {7} ({8}).'"), 'the digest no longer names three providers')
  const added = section('### Added')
  for (const claim of [
    '**Gemini CLI beside Claude Code and Codex.**', 'Token Pace reads the recordings below `~/.gemini/tmp/` — a main session\'s in `<id>/chats/`, a subagent\'s in `<id>/chats/<parent>/` —',
    'and counts every model response once, however often Gemini CLI writes it again', 'one response is one request',
    'The input includes the tool-use prompt and the cached part, which is counted as the cache read inside it',
    '**The provider switch has a third button**, `Claude Code · Codex · Gemini CLI · All`', 'Gemini CLI\'s models are cyan',
    `*${GEMINI_NO_QUOTA}*`, `*${GEMINI_RETENTION}*`, 'No bar, percentage, reset, pace verdict, forecast or sparkline, no status-bar entry, no alert and no notification.',
    'read from Google\'s Gemini Developer API pricing page on 1 October 2026', 'at their promotional rate through 31 December 2026 and the full rate from 1 January 2027',
    'longer than 200,000 tokens is priced at its model\'s long-context rate', `*${LONG_UNPRICED.replace('{0}', 'N')}*`,
    'such as `gemini-3-pro-preview`, stays unpriced (`–`), never `$0.00`',
    '`tokenPace.geminiDir` for recordings outside `~/.gemini`', '`GEMINI_CLI_HOME` is honoured', '`~/.cache/.gemini`',
    '`gemini` as a value of `tokenPace.summary.scope` and of a budget\'s `scope`', '`gemini` in `tokenPace.planName` and `tokenPace.planPriceUsd`',
    'for a recording at its 20,000 counted ids', '*Copy Diagnostics* counts the transcripts per provider and has a *Gemini reader* row',
    '**The digest\'s cache sentence names all three providers**',
  ]) assert.ok(added.includes(claim), `the 2.0.0 entry does not say: ${claim}`)
  assert.equal(full(GEMINI_SEEN_CAP), '20,000')

  // Changed: the store name, the accent, the switch's rows, the words, the explanations, the footnote, the export.
  assert.deepEqual([nlsEn.displayName, nlsDe.displayName], ['Token Pace — Claude Code, Codex & Gemini CLI', 'Token Pace — Claude Code, Codex & Gemini CLI'])
  assert.deepEqual([nlsEn['config.summary.scope.enum.both'], nlsEn['config.attribution.enum.project']], ['All providers together', 'Per-project figures and per-session data'])
  assert.ok(readDoc('src/dashboard.ts').includes(':root[data-provider='), 'the accent no longer follows the shown provider')
  assert.ok(readDoc('src/viewModel.ts').includes(`t('${PROJECTS_NOTE_2_0}'`))
  // Pinned and changed: the footnote as 2.0.0 shipped it, a literal — the table was checked whole since.
  const footnote = 'claude-opus-5-5 (2026-09-24), 11 Gemini models (2026-10-01)'
  const changed = section('### Changed')
  for (const claim of [
    '**The store name** is *Token Pace — Claude Code, Codex & Gemini CLI*',
    '**The page\'s accent follows the provider the switch shows**: under *Codex* the heatmap, the hours', 'under *Gemini CLI* cyan; under *All* and *Claude Code* they stay blue',
    '**The provider switch may take two rows** at the narrowest sidebar, 260 px, in Spanish, Finnish, Hungarian, Indonesian, Japanese, Polish, Brazilian Portuguese, Romanian, Turkish and Vietnamese',
    '**"Both providers" became "all providers"**', '`tokenPace.summary.scope`\'s `both` reads *All providers together* — the value keeps its name, so a stored `both` stays valid and sums all three',
    `\`project\` reads *${nlsEn['config.attribution.enum.project']}*`, `*${PROJECTS_NOTE_2_0.replace('{0}', '45')}*`,
    'a request is *one per recorded response*', 'the cache hit rate is *cache reads ÷ all input*',
    `*Prices as of 2026-09-06; checked later: ${footnote}.*`,
    '**The Data quality section lists quota sources only for the providers that have one**',
    `**The JSON export's \`schema_version\` is ${RELEASED_2_0.EXPORT_SCHEMA_VERSION}**: no field is added and no column moves, but \`source\` can be \`gemini\` and \`tier\` \`long\`, and \`pricing.sources\` names \`ai.google.dev\``,
    'not by native speakers', '*Gemini CLI* is written as it is in every language',
  ]) assert.ok(changed.includes(claim), `the 2.0.0 entry does not say: ${claim}`)
  assert.equal(props['tokenPace.summary.scope'].default, 'both')
  assert.ok(Object.values(PRICE_SOURCE_PAGES).flat().includes('ai.google.dev'))

  // Fixed: the source age's glue, the second reading, the follower, the dashes.
  const main = readDoc('src/webview/main.ts')
  const host = readDoc('src/extension.ts')
  assert.ok(main.includes("return '\\u00a0' + glue(minutes + ' min');"), 'the source age is no longer glued to its source and its unit: say so in the notes')
  assert.ok(host.includes("log.info('Cold start: a newer scan replaces the one still reading.')"), 'a second reading no longer replaces the first')
  assert.ok(host.includes('followerKeptBuckets'), 'the follower no longer keeps a leader\'s table built under none')
  const fixed = section('### Fixed')
  for (const claim of ['**A quota source\'s age stays with its unit**', '*poll 2 min* no longer breaks between the source, the figure and *min*',
    '**A second reading at start-up replaces the first.**', 'until 2.0 the earlier reading\'s answer could arrive last and win',
    '**A window that only displays another window\'s figures shows them all**', '**A table with nothing counted is a table of dashes**']) {
    assert.ok(fixed.includes(claim), `the 2.0.0 entry does not say: ${claim}`)
  }

  // Privacy: what of Gemini CLI is opened and read, no host, the two snapshot fields.
  assert.ok(readDoc('src/agg.ts').includes('sources: [...SOURCES],'), 'the snapshot no longer names its providers')
  const allow = readDoc('scripts/check-privacy.mjs')
  const allowList = allow.slice(allow.indexOf('export const DEFAULT_ALLOW = ['), allow.indexOf(']', allow.indexOf('export const DEFAULT_ALLOW = [')))
  assert.equal(/google/i.test(allowList), false, 'a Google host is on the network allow-list: the notes say none is contacted')
  const privacy = section('### Privacy')
  for (const claim of ['**Of Gemini CLI only the chat recordings are opened**', 'Never `oauth_creds.json` or any other file of `~/.gemini`, never `logs.json` (your prompts)',
    'never a message, a thought, a tool\'s arguments or its result', 'the project marker `.project_root` gives the project its key; its path is never stored',
    '**No network, no new host.**', 'no Google host is ever contacted, there is no usage page for Gemini CLI, and the network allow-list is unchanged',
    '**Two new fields in the token snapshot, and nowhere else**: `sources`', '`geminiSeen`, twelve hex digits of a hash for each counted id — never an id, at most 20,000 per file']) {
    assert.ok(privacy.includes(claim), `the 2.0.0 entry does not say: ${claim}`)
  }

  // Internal: the versions and the ledger as 2.0.0 ships them (RELEASED_2_0's literals), the registry, the e2e, the harness.
  assert.ok(READABLE_STATE_VERSIONS.includes(RELEASED_2_0.STATE_VERSION))
  const internal = section('### Internal')
  for (const claim of [
    `\`STATE_VERSION\` ${RELEASED_2_0.STATE_VERSION} and \`AGENT_TABLES_REVISION\` ${RELEASED_2_0.AGENT_TABLES_REVISION}; \`EXPORT_SCHEMA_VERSION\` ${RELEASED_2_0.EXPORT_SCHEMA_VERSION}`,
    'so a downgrade to 1.15.0 and back loses nothing that is still on disk', '**The provider registry asks capabilities, not names.**',
    'a test counts every comparison of a provider id outside the registry, file by file — seven, each with its reason',
    `2.0's holds ${RELEASED_2_0.LEDGER} entries since the 1.15.0 release (\`l10n/rekey.json\`)`, '1080 values', 'the 23 texts and settings sentences that name them',
    '**The smoke test in a real window has a tenth check**', '693 probe files',
  ]) assert.ok(internal.includes(claim), `the 2.0.0 entry does not say: ${claim}`)
  // The figures of 1080 values and the 23 keys: 27 languages × 40 keys, and the frame's list.
  assert.equal(27 * 40, 1080)
  const frame = readDoc('test/l10n.languages.test.ts')
  const names = frame.slice(frame.indexOf('export const PRODUCT_NAMES_2_0'), frame.indexOf('\n]', frame.indexOf('export const PRODUCT_NAMES_2_0')))
  assert.equal((names.match(/^\s+\['(bundle|nls)', /gm) ?? []).length, 23, 'PRODUCT_NAMES_2_0 does not list 23 keys')
  assert.ok(readDoc('test-e2e/suite/index.ts').includes("rootsCheck('gemini')") && readDoc('test-e2e/run.mjs').includes('GEMINI_CLI_HOME: undefined'), 'the tenth check or the unset variable is gone')
  const single = readDoc('test/adapters.test.ts')
  const listed = single.slice(single.indexOf('const SINGLE_ID_ALLOWED'), single.indexOf('\n]', single.indexOf('const SINGLE_ID_ALLOWED')))
  assert.equal([...listed.matchAll(/^\s+\['src\/[^']+', (\d+), /gm)].reduce((n, m) => n + Number(m[1]), 0), 7, 'SINGLE_ID_ALLOWED no longer holds seven comparisons')

  // Claims the notes must not make: nothing beyond an AI agent's reading, no path, file, package, review or date of publish.
  for (const never of [/professional/i, /native[- ]quality/i, /proofread/i, /certified/i, /fluent/i, /\breview/i, /(?<!un)tested on macOS/i,
    /both providers(?!"| became)/i, /per-session records/, /Claude blue, Codex purple(?!, Gemini)/]) {
    assert.equal(never.test(entry), false, `the 2.0.0 entry says ${never}`)
  }
  // A `/tmp/` is a scratch path unless it is Gemini CLI's own `~/.gemini/tmp/`, which the entry names.
  for (const never of [/\/home\//, /plan-\d\.\d+/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//, /[A-Za-z]:\\/, /(?<!\.gemini)\/tmp\//, /package\.json/, /Review [123L]\b/, /\bP[1-9]\d?\b/, /\bO1\b/, /\b45475e5\b/, /\b[0-9a-f]{7}\b/]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 2.0.0 entry mentions ${never}`)
  }
  // The only ISO days in the entry's body are the footnote's; the entry's own date stands in its heading.
  assert.deepEqual([...new Set(bodyOf(entry).match(/\d{4}-\d{2}-\d{2}/g))].sort(), ['2026-09-06', '2026-09-24', '2026-10-01'])
})

// 2.1 P3 (§3 A1 rule 5, A2 rule 4): the first drafts of the two sentences, held to the code; P7 completes the pages.
test('2.1 P3: counting.md says a Gemini CLI read position is recognised by its own path and names the hand-edited provider list as the case that remains; development.md says the newest cold scan alone reports to the first start\'s item — each held to the code', () => {
  const adapters = require('../src/adapters') as typeof import('../src/adapters')
  const path = require('path') as typeof import('path')
  // §3 A1: the capability is Gemini CLI's alone (§7 Q6), by the path's own segments.
  assert.deepEqual(adapters.ADAPTERS.filter((a) => typeof a.layoutOwns === 'function').map((a) => a.id), ['gemini'])
  assert.equal(adapters.adapterFor('gemini').layoutOwns?.(path.join('/elsewhere', '.gemini', 'tmp', 'p1', 'chats', 'session-x.jsonl')), true)
  assert.ok(readDoc('src/agg.ts').includes('return ADAPTERS.some((ad) => unread.has(ad.id) && ad.layoutOwns?.(file) === true)'), 'the drop no longer asks the layout')
  const counting = flatText(doc.counting)
  for (const claim of ['Since 2.1 this holds when the `.gemini` directory changed in between too',
    'its read position is dropped with its figures and, once that directory is configured again, its history is read again in full',
    'A provider list in `state.json` edited by hand remains the one case a Claude Code or Codex read position can outlive its figures',
    'a transcript\'s or a rollout\'s path does not say whose it is without its root']) {
    assert.ok(counting.includes(claim), `docs/counting.md does not say: ${claim}`)
  }
  // §3 A2: the writer bootstrap keeps while it waits, the newest() filter on every message.
  const ext = readDoc('src/extension.ts')
  assert.ok(ext.includes('const write = onProgress ?? scanProgress'), 'a scan without a writer no longer reports to bootstrap\'s item')
  assert.ok(/const report = \(done: number, total: number\): void => \{\n\s+if \(!newest\(\)\) return/.test(ext), 'a superseded scan reports again')
  const dev = flatText(doc.development)
  for (const claim of ['It drops the answer of a cold scan a newer one replaced as well, and since 2.1 its progress',
    'the scan an attribution or names switch started reports to the first start\'s *Reading token history…* item (*{0} of {1} files*, its own total)',
    'a message the cancelled worker posted before its end is never shown',
    // 2.1 fix pass after Review 2 (F1): the comparison count walks the registry's folder; the other two skip it.
    'Since 2.1 the comparison count walks the registry\'s own folder, `src/adapters/`, too, and allows none there',
    'The two other tests skip that folder, where the names and the URLs are written once.']) {
    assert.ok(dev.includes(claim), `docs/development.md does not say: ${claim}`)
  }
  assert.ok(readDoc('test/adapters.test.ts').includes("for (const file of srcFiles(join(ROOT, 'src'), true)) {"), 'the comparison count no longer walks src/adapters/')
})

test('the pages carry the sentences of the 2.0 documentation package, held to the code — Gemini CLI on every page a reader looks in (counting, quota sources, privacy, settings, dashboard, export, cost, sessions, numbers, history, notifications, troubleshooting, Windows, languages, development, the walkthrough, the README) — and the old claims are gone (2.0 P11)', () => {
  const adapters = require('../src/adapters') as typeof import('../src/adapters')
  const { GEMINI_SEEN_CAP, storedSources } = require('../src/agg') as typeof import('../src/agg')
  const { slugOf } = require('../src/project') as typeof import('../src/project')
  const { cacheHitParts, freshInput } = adapters
  const vm = readDoc('src/viewModel.ts')

  // counting.md: the long tier, the short total and where it is said, the unknown model, the cap's line, the downgrade.
  const counting = flatText(doc.counting)
  assert.ok(readDoc('src/agg.ts').includes("const tier: Tier = above !== null && tok.input > above ? 'long' : 'standard'"), 'the long tier is chosen otherwise now')
  assert.ok(readDoc('src/agg.ts').includes("const model = cleanAgentName(d.model, AGENT_MODEL_MAX_CHARS) ?? 'unknown'"))
  assert.equal(priceOf('unknown', GEMINI_CHECKED), null)
  assert.deepEqual(storedSources({}), ['claude', 'codex'], 'a snapshot without sources no longer counts as Claude Code\'s and Codex\'s')
  assert.deepEqual(storedSources({ sources: ['claude', 'codex', 'gemini'] }), ['claude', 'codex', 'gemini'])
  for (const claim of ['Since 2.0 a fifth, `long`: a Gemini CLI response whose prompt (`tokens.input`, the cached part included, the tool-use prompt not) is longer than its model\'s long-context threshold',
    'is counted as recorded, never repaired, and counted once more where Token Pace says what it set aside — in the log, in the dashboard\'s Data quality section, the Quick Pick and the markdown document',
    `(*${GEMINI_TOTALS_SHORT.replace('{0}', '3')}*, a line only while the count is above 0) and in the *Gemini reader* row of *Copy Diagnostics*`,
    'A response that names no model — Gemini CLI writes an empty answer without one — is counted under `unknown`, which no price row knows',
    `A recording that holds more than ${full(GEMINI_SEEN_CAP).replace(',', ' ')} counted ids keeps the newest ${full(GEMINI_SEEN_CAP).replace(',', ' ')}`,
    '**a downgrade to 1.15.0 and back loses nothing that is still on disk**', 'which a 1.15.0 export then lists with `"source": "gemini"`',
    // 2.1 P3 (pinned and changed: 2.0's "One case is not covered" sentence is gone — since 2.1 §3 A1 a Gemini CLI
    // recording is recognised by its own path; the hand-edited provider list is the case that remains).
    'a Gemini CLI recording is recognised by its own path (`tmp/<id>/chats/…`) wherever it lies',
    'A provider list in `state.json` edited by hand remains the one case a Claude Code or Codex read position can outlive its figures',
    'A window that only displays another window\'s figures never drops or re-reads',
    'and Gemini CLI its chat recordings after 30 days by default']) {
    assert.ok(counting.includes(claim), `docs/counting.md does not say: ${claim}`)
  }
  assert.ok(vm.includes("t('1 Gemini CLI recording holds {0} counted ids, the most kept per recording — a rewrite of it may count a forgotten id again.', full(GEMINI_SEEN_CAP))"))
  assert.ok(counting.includes(`*1 Gemini CLI recording holds ${full(GEMINI_SEEN_CAP)} counted ids, the most kept per recording — a rewrite of it may count a forgotten id again.*`))

  // quota-sources.md and dashboard.md: no "no source answered" line for a provider without a quota source.
  assert.deepEqual([...adapters.QUOTA_SOURCES], ['claude', 'codex'])
  assert.ok(vm.includes('quota: QUOTA_SOURCES.filter((source) => sources.includes(source)).map((source) => ({'), 'Data quality lists the quota sources otherwise now')
  assert.ok(flatText(doc.quotaSources).includes('Gemini CLI has none to ask, so no line names it — no *Sources gemini: no source answered* on the page, no *Quota sources gemini: …* in the Quick Pick and the markdown document —'))
  const dash = flatText(doc.dashboard)
  for (const claim of ['(only for the providers that have quota sources: Gemini CLI has none, so no *Sources gemini: no source answered* line stands there',
    `*${PROJECTS_NOTE_2_0.replace('{0}', '45')}*`,
    'Spanish, Finnish, Hungarian, Indonesian, Japanese, Polish — whose word for *All* is *Wszystkie* —, Brazilian Portuguese, Romanian, Turkish and Vietnamese take a second; from 300 px on it is one row',
    'purple under `Codex` (until 2.0 the Codex view drew them blue), cyan under `Gemini CLI`',
    'measured against the page\'s background 6.35:1 in Dark Modern and 3.18:1 in Light Modern',
    'a recording in `chats/<parent>/` for Gemini CLI', 'under the Codex or the Gemini CLI view the line *Claude Code only* stands in for both',
    // 2.1.3 (pinned and changed, F6 sweep: "(Codex bills no cache write, and neither does Gemini)" stood before the sentence
    // that says Codex bills them since 2.1.3).
    '(Gemini bills no cache write; until 2.1.3 Token Pace counted none for Codex either). Since 2.1.3 Codex bills them', // 2.1.3 (pinned and changed), review R5-2
    'so a Codex row with cache writes subtracts what they cost, as Claude Code\'s does, and says so; a Codex row without a write keeps its own sentence',
    'a row that counted nothing stays a row of dashes without it',
    'While the switch shows Codex or Gemini CLI, neither view has an agents part or a context line']) {
    assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  }
  assert.equal(underLocale(undefined, () => adapters.adapterFor('codex').cacheNote()).includes('Codex bills no cache write'), true)
  // 2.1.3 F1 (review R5-2): a Codex row with writes says what Claude's says — the writes' cost is subtracted.
  assert.equal(underLocale(undefined, () => adapters.adapterFor('codex').cacheNote(true)), 'counterfactual: cache reads at the input rate, minus what the writes cost')
  assert.equal(underLocale(undefined, () => adapters.adapterFor('gemini').cacheNote()).includes('Gemini bills no cache write'), true)
  assert.ok(readDoc('src/stats.ts').includes("t('Claude Code only — not shown while {0} is selected.'"))

  // privacy.md: the two fields, no host, the leak test, what an export adds in 2.0.
  const privacy = flatText(doc.privacy)
  for (const claim of ['These two fields, `sources` and `geminiSeen`, are the only ones 2.0 adds to `state.json`',
    '`ai.google.dev` and `aistudio.google.com` stand in the price table as the names of the page its rows were read from, host names in a string that is never opened, and the network allow-list of `npm run check:privacy` is unchanged',
    'So do Gemini CLI\'s recordings (2.0): a recording whose message text, reasoning summaries, tool arguments and tool results each carry a synthetic marker',
    '**What an export adds in 2.0.** No field.']) {
    assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  assert.equal(adapters.adapterFor('gemini').usagePageUrl, null)

  // export.md: F3 of Review 2 — checked_later carries the Gemini rows; the diagnostics' rows.
  const exp = flatText(doc.export)
  assert.deepEqual(PRICES_CHECKED_LATER, [], 'docs/export.md says checked_later is empty')
  for (const claim of ['differs from a 1.15 one in its number, that list and the days of the price table (`as_of`, `checked_later`)',
    'empty since the whole table was checked on one day',
    // 2.1.3 (F6 R6-7): what the raw `input` column and `totals.input` hold per program, and the comparable total.
    'The CSV\'s `TOTAL` row and the JSON\'s `totals.input` add the `input` figures up as they stand', '`totals.usage` is the total to compare across programs.',
    'the CSV of such a machine is a 1.15 one', 'a *Gemini reader* row with what its reader set aside, counts only',
    // 2.1 P5 (pinned and changed: "and so does Gemini CLI by default, which the message does not name" → the confirmation
    // names both programs since 2.1, §3 B1 rule 5).
    `0 file(s) at the cap of ${GEMINI_SEEN_CAP} ids`, 'and Claude Code and Gemini CLI delete theirs after 30 days by default, so older history is gone for good — one line each since 2.1']) {
    assert.ok(exp.includes(claim), `docs/export.md does not say: ${claim}`)
  }
  assert.equal(exp.includes('which the message does not name'), false, 'docs/export.md still says the confirmation does not name Gemini CLI')
  assert.equal(exp.includes('in its number and that list only'), false, 'docs/export.md still says the export differs in its number and that list only')
  assert.ok(readDoc('src/diagnostics.ts').includes("lines.push(row('Gemini reader', `${countOf(gemini.totalsShort)} total(s) short of input + output · `"))

  // sessions.md and windows-wsl-remote.md: Review 2 F1 — the Windows key; the name; every program.
  assert.notEqual(slugOf('C:\\Users\\u\\token-pace'), slugOf('c:\\users\\u\\token-pace'), 'the slug folds the case now: docs/sessions.md\'s Windows sentence is wrong')
  const sessions = flatText(doc.sessions)
  // 2.1 P4 (pinned and changed: "— **except on Windows**, …" and "there a Gemini CLI session counts to a project of its
  // own …" → 2.1 §3 A3 rule 9's sentence — the fold on Windows for all three programs, the one-time move, the folder with
  // no transcript left, the downgrade; the reason not to fold is gone).
  // 2.1 fix pass (Review 1 F2) (pinned and changed: "from the transcripts still on disk" and "A folder none of whose
  // transcripts is left keeps its old key" → the map from the read positions — Token Pace never deletes one, so a
  // Claude Code folder with every transcript deleted is still joined; a key is left as stored only when no read
  // position under a configured directory names it).
  for (const claim of ['— **on Windows too, since 2.1**. There Gemini CLI writes the marker\'s path in lower case',
    'Token Pace compares a project\'s folder path without regard to case on Windows, as Windows does',
    'from what Token Pace already knows — Claude Code\'s directory names, taken from the paths of its own read positions (no file is opened)',
    // 2.1 P7 (pinned and changed: "— a Codex rollout deleted or moved, or `tokenPace.claudeDir` or `tokenPace.codexDir`
    // changed since — keeps its old key" → the verify pass's gap 3: every case the move leaves as stored, the lost salt).
    'A project whose joined key no read position under a configured directory gives any more keeps its old key — `tokenPace.claudeDir` or `tokenPace.codexDir` changed since, or a Codex rollout deleted or moved, one that is a link, or one whose first line is longer than 1 MiB or is no `session_meta` line —',
    'a downgrade to 2.0.0 and back loses nothing',
    'and a Gemini CLI recording by the last part of its project marker\'s path', 'is a new project for every program']) {
    assert.ok(sessions.includes(claim), `docs/sessions.md does not say: ${claim}`)
  }
  assert.equal(sessions.includes('would give every existing Windows project a new key'), false, 'docs/sessions.md still gives the reason not to fold')
  for (const gone of ['from the transcripts still on disk', 'A folder none of whose transcripts is left']) {
    assert.equal(sessions.includes(gone), false, `docs/sessions.md still says the map comes from the files on disk: ${gone}`)
  }
  const windows = flatText(doc.windows)
  for (const claim of ['and Gemini CLI\'s `~/.gemini` (2.0) to `%USERPROFILE%\\.gemini`', '`tokenPace.geminiDir` (2.0, the `.gemini` directory)',
    '`GEMINI_CLI_HOME` (a home: its `.gemini` is read)', 'On Windows Gemini CLI writes a project\'s folder in lower case',
    // 2.1 P4: the fold's one line.
    'a folder used with Gemini CLI and with Claude Code or Codex is one project']) {
    assert.ok(windows.includes(claim), `docs/windows-wsl-remote.md does not say: ${claim}`)
  }
  assert.ok(readDoc('src/extension.ts').includes('point tokenPace.claudeDir / tokenPace.codexDir / tokenPace.geminiDir at them.'))

  // numbers.md: the hit rate's denominator per provider, held to the registry's rule on two buckets.
  const b = { input: 1000, cacheRead: 600 } as unknown as Parameters<typeof freshInput>[0]
  assert.deepEqual([freshInput({ ...b, source: 'claude' }), cacheHitParts({ ...b, source: 'claude' })], [1000, { num: 600, den: 1600 }])
  assert.deepEqual([freshInput({ ...b, source: 'gemini' }), cacheHitParts({ ...b, source: 'gemini' })], [400, { num: 600, den: 1000 }])
  const numbers = flatText(doc.numbers)
  for (const claim of ['Claude Code counts cache reads beside fresh input, so its rate is cache read ÷ (input + cache read); Codex and Gemini CLI report them inside their input, so theirs is cache read ÷ input',
    '| Gemini CLI quota | none: Gemini CLI keeps no quota on the machine', 'Codex\'s 5-hour and 7-day limits — Gemini CLI has none.']) {
    assert.ok(numbers.includes(claim), `docs/numbers.md does not say: ${claim}`)
  }

  // history.md, notifications.md, settings.md, cost.md, troubleshooting.md: no sample, no event, the rows, the fold, the item.
  assert.ok(flatText(doc.history).includes('Gemini CLI (2.0) keeps no quota, so it never leaves a sample'))
  assert.ok(flatText(doc.notifications).includes('Gemini CLI (2.0) has no quota window, so no event names it, and no message\'s `provider` is ever `gemini`.'))
  const settingsRow = (name: string): string => doc.settings.split('\n').find((l) => l.startsWith(`| \`${name}\` |`)) ?? ''
  assert.ok(settingsRow('usagePageLinks').includes('Gemini CLI has no such page here (2.0)'))
  assert.ok(settingsRow('chart.modelStyle').includes('Claude blue, Codex purple, Gemini CLI cyan'))
  assert.ok(settingsRow('retentionDays').includes('Claude Code and Gemini CLI delete their own transcripts after about 30 days by default'))
  assert.ok(flatText(doc.cost).includes('more than three rows of one provider and day as one item with their count'))
  const trouble = flatText(doc.troubleshooting)
  for (const claim of ['## Gemini CLI\'s usage does not appear', '`GEMINI_CLI_HOME` names — only when that variable was set when **VS Code started**',
    'Set `tokenPace.geminiDir` to the `.gemini` directory (several are allowed) and run **Reload Window**; the setting wins over the variable',
    'Under Gemini CLI\'s macOS Seatbelt sandbox the recordings lie in `~/.cache/.gemini/tmp/`', 'Token Pace adds that directory by itself when it exists and `tokenPace.geminiDir` is empty',
    'Before April 2026 Gemini CLI wrote a session as one `session-*.json` document', 'Gemini CLI deletes chat recordings after 30 days by default (its `sessionRetention` setting)']) {
    assert.ok(trouble.includes(claim), `docs/troubleshooting.md does not say: ${claim}`)
  }

  // languages.md: In 2.0 — the ledger, the counts, the names, the corrections, the open questions; development.md.
  const languages = flatText(doc.languages)
  for (const claim of [`**In 2.0** the twenty-seven languages worked through 2.0's ledger of English changes (${RELEASED_2_0.LEDGER} entries) in one package by an AI agent (Claude Opus 5.5): per language 40 keys — 23 texts (15 new`,
    '8 reworded and translated anew', 'and 17 settings sentences (4 new', '1080 values in all',
    '*Gemini CLI* and *Gemini* are product names, never translated or inflected', 'to write the name at least as often as the English',
    'four Hebrew values were corrected after it', 'No German text changed after 2.0\'s English was frozen.',
    '2.0 answers none of them and leaves its own', 'None of them is decided by an agent.']) {
    assert.ok(languages.includes(claim), `docs/languages.md does not say: ${claim}`)
  }
  assert.deepEqual([15 + 8, 4 + 12 + 1, 27 * (23 + 17)], [23, 17, 1080])
  const dev = flatText(doc.development)
  for (const claim of ['## The provider registry (2.0)', '`cacheReadsInInput`', '`billsCacheWrite`', '`billsServerTools`', '`QUOTA_SOURCES`', '`hasPromptCache`', '`hasAgentTree`',
    '`SINGLE_ID_ALLOWED`: seven comparisons in four files', '`NOT_A_SOURCE`', '`test/cacheRule.test.ts`',
    `The ledger closed at ${RELEASED_2_0.LEDGER} entries when the English was frozen`, `at the join \`PENDING_ALLOWED\` went back to false, ${RELEASED_2_0.LEDGER} entries since \`45475e5\` and no list left`,
    `(\`RELEASED_2_0\`: ${RELEASED_2_0.LEDGER} entries, \`STATE_VERSION\` ${RELEASED_2_0.STATE_VERSION}, \`EXPORT_SCHEMA_VERSION\` ${RELEASED_2_0.EXPORT_SCHEMA_VERSION}, \`AGENT_TABLES_REVISION\` ${RELEASED_2_0.AGENT_TABLES_REVISION})`,
    '`PRODUCT_NAMES_2_0` lists the 23 keys', 'it is this test, not T10, that holds *Gemini CLI* in the other values', '693 since 2.0\'s',
    'a recording of 20 100 responses, built in memory and written once into the test\'s own temporary directory, keeps 20 000 hashes and counts each response once',
    'Since 2.0 a tenth check finds Gemini CLI\'s root under the throwaway `HOME`']) {
    assert.ok(dev.includes(claim), `docs/development.md does not say: ${claim}`)
  }
  assert.ok(flatText(doc.release).includes('ten checks, ending in *10/10 checks passed*'))

  // The walkthrough and the README.
  assert.ok(flatText(readDoc('media/walkthrough/quota.md')).includes('Gemini CLI has no quota source: it keeps no quota on the machine, and its plans count requests, not tokens.'))
  assert.ok(flatText(readDoc('media/walkthrough/dashboard.md')).includes('Gemini CLI\'s card (2.0) has no bar'))
  const readme = flatText(README)
  assert.ok(README.startsWith(`# ${nlsEn.displayName}\n`), 'the README\'s first line does not follow the store name')
  for (const claim of ['Quota, tokens and API cost for **Claude Code** and **Codex**, and tokens and API cost for **Gemini CLI**',
    '* **Gemini CLI beside Claude Code and Codex (2.0).**', '→ [Counting](docs/counting.md#gemini-cli)',
    'Not affiliated with, endorsed by, or sponsored by Anthropic, OpenAI or Google. “Claude”, “Codex” and “Gemini” are the trademarks',
    'If Claude Code, Codex or Gemini CLI runs on the other side of a remote', 'Gemini CLI writes no quota, and no Google host is ever contacted.',
    'the provider switch Claude Code · Codex · Gemini CLI · All']) {
    assert.ok(readme.includes(claim), `README.md does not say: ${claim}`)
  }
  assert.ok(README.split('\n').length <= 200, 'README.md is longer than 200 lines')

  // The old claims stand nowhere a reader looks: the pages, the README, the walkthrough, the 2.0.0 notes, both manifests.
  const log = readDoc('CHANGELOG.md')
  const entry = log.slice(log.indexOf('\n## 2.0.0'), log.indexOf('\n## 1.15.0'))
  const pages: Array<[string, string]> = [['CHANGELOG.md 2.0.0', entry], ['README.md', README], ['package.nls.json', readDoc('package.nls.json')],
    ...Object.entries(doc).map(([k, v]): [string, string] => [`docs/${k}`, v]),
    ...readdirSync(join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f): [string, string] => [`docs/${f}`, readDoc(`docs/${f}`)]),
    ...readdirSync(join(ROOT, 'media/walkthrough')).map((f): [string, string] => [`media/walkthrough/${f}`, readDoc(`media/walkthrough/${f}`)])]
  for (const [pageName, text] of pages) {
    const t = flatText(text)
    for (const stale of ['Claude Code & Codex', 'per-session records', 'session records older than', 'is true again until 2.0\'s join',
      'a new project for both programs', 'in its number and that list only', 'Honoured for both providers', 'gemini-3.8-flash (2026-10-01), gemini-3.7-flash']) {
      assert.equal(t.includes(stale), false, `${pageName} still says: ${stale}`)
    }
    assert.equal(/both providers(?!"| became)/i.test(t), false, `${pageName} still says "both providers"`)
    assert.equal(/Claude blue, Codex purple(?!, Gemini)/.test(t), false, `${pageName} names the chart's hues without Gemini CLI's`)
  }
  for (const stale of ['Claude Code & Codex', 'per-session records']) assert.equal(readDoc('package.nls.de.json').includes(stale), false, `package.nls.de.json still says: ${stale}`)
})

test('the German pass: every interface text the 2.0 pages and notes quote has the German counterpart the glossary names (2.0 P11, §6)', () => {
  // §6 of 2.0: the Gemini CLI card's two sentences, the cache note, the long-context lines, the words of the registry.
  assert.deepEqual([GERMAN[GEMINI_NO_QUOTA], GERMAN[GEMINI_RETENTION]],
    ['Gemini CLI speichert auf diesem Rechner kein Kontingent, und seine Tarife zählen Anfragen, keine Token — Token Pace zeigt dafür kein Limit, keinen Reset und kein Tempo.',
      'Gemini CLI löscht Chat-Aufzeichnungen standardmäßig nach 30 Tagen; Nutzung, die Token Pace bis dahin nicht gelesen hatte, wird nicht gezählt.'])
  assert.equal(GERMAN['counterfactual: cache reads at the input rate (Gemini bills no cache write)'], 'kontrafaktisch: Cache-Lesen zum Eingabesatz (Gemini berechnet kein Cache-Schreiben)')
  assert.deepEqual([GERMAN[LONG_UNPRICED], GERMAN['long-context rate unknown — no rate on file for this tier']],
    ['{0} Langkontext-Token haben keinen veröffentlichten Langkontext-Satz und bleiben unberücksichtigt.', 'Langkontext-Satz unbekannt — für diese Stufe ist kein Satz hinterlegt'])
  assert.deepEqual([GERMAN['all providers'], nlsDe['config.summary.scope.enum.both'], nlsDe['config.summary.scope.enum.gemini']], ['alle Anbieter', 'Alle Anbieter zusammen', 'Nur Gemini CLI'])
  assert.equal(GERMAN['Cache hit rate — {0} {1} ({2}), {3} {4} ({5}), {6} {7} ({8}).'], 'Cache-Trefferquote — {0} {1} ({2}), {3} {4} ({5}), {6} {7} ({8}).')
  // The Data quality lines, the folded footnote, the explanations, the Projects note and the attribution value (C6: unchanged).
  assert.equal(GERMAN[GEMINI_TOTALS_SHORT], 'Seit dem Öffnen dieses VS-Code-Fensters: {0} Antworten von Gemini CLI mit einer aufgezeichneten Summe unter Eingabe + Ausgabe, gezählt wie aufgezeichnet.')
  assert.equal(GERMAN['{0} {1} models ({2})'], '{0} {1}-Modelle ({2})')
  assert.deepEqual([GERMAN['one per recorded response'], GERMAN['cache reads ÷ all input — {0}'], GERMAN['counted beside fresh input ({0})'], GERMAN['reported inside the input ({0})']],
    ['eine je aufgezeichnete Antwort', 'Cache-Lesen ÷ gesamte Eingabe — {0}', 'neben der frischen Eingabe gezählt ({0})', 'innerhalb der Eingabe gemeldet ({0})'])
  assert.deepEqual([GERMAN[PROJECTS_NOTE_2_0], nlsDe['config.attribution.enum.project']],
    ['mindestens — Sitzungsdatensätze älter als {0} Tage werden nicht behalten', 'Zahlen je Projekt und Datensätze je Sitzung'])
  assert.equal(GERMAN['Claude Code only — not shown while {0} is selected.'], 'Nur Claude Code — ausgeblendet, solange {0} ausgewählt ist.')
  // The settings: the store name kept, the plan properties in the Claude value's form, the directory in the claudeDir value's.
  assert.equal(nlsDe.displayName, nlsEn.displayName)
  assert.deepEqual([nlsDe['config.planName.gemini.description'], nlsDe['config.planPriceUsd.gemini.description']],
    ['Tarifname, der neben dem Titel von Gemini CLI steht, z. B. "AI Pro".', 'Monatspreis Ihres Google-AI-Tarifs in USD.'])
  assert.ok(nlsDe['config.geminiDir.description'].startsWith('Das Verzeichnis von Gemini CLI'), 'the German geminiDir description no longer follows the claudeDir value\'s form')
})

test('2.1 P5 (§3 B1 rule 5, B2 rule 7): the pages say what the two changed messages say — export.md the confirmation\'s line per program, dashboard.md\'s quota row and quota-sources.md the invitation\'s two forms, the one-way sentence quoted as the page draws it', () => {
  const oneWay = 'No quota reading yet. You can fetch it from the provider, which asks for network access first.'
  const page = readDoc('src/webview/main.ts')
  assert.ok(page.includes(`tr('${oneWay}')`), 'the page no longer draws the one-way invitation')
  for (const [name, text] of [['dashboard.md', flatText(doc.dashboard)], ['quota-sources.md', flatText(doc.quotaSources)]] as const) {
    assert.ok(text.includes(`*${oneWay}*`), `docs/${name} does not quote the one-way invitation`)
    assert.ok(text.includes('under the Codex view'), `docs/${name} does not say which view offers the fetch alone`)
    assert.ok(text.includes('*Connect the status line*'), `docs/${name} does not name the second way`)
  }
  const storage = readDoc('src/storage.ts')
  assert.ok(storage.includes('ADAPTERS.map((a) => a.clearDataNote())'), 'the warning\'s provider lines no longer come from the registry')
  assert.ok(flatText(doc.export).includes('(Codex keeps its rollouts and has no line)'), 'docs/export.md does not say why no line names Codex')
})

/**
 * 2.1 P7 (§4 P7, §0b.4): the figures 2.1.0 ships, as literals — the notes test reads no live constant and no live
 * ledger, so the next version's `--start` and a later bump of a version leave this test as it is (RELEASED_2_0's rule).
 * At this commit each literal equals the code: `STATE_VERSION` 9 (`src/types.ts`), `EXPORT_SCHEMA_VERSION` 6
 * (`src/exporter.ts`), `AGENT_TABLES_REVISION` 10 (`src/agg.ts`), and the ledger's 4 entries on base 386c50c (the 2.0.0
 * release) with no pending list — the gates' `l10n-rekey --check` said so when this test was written.
 */
const RELEASED_2_1 = { STATE_VERSION: 9, EXPORT_SCHEMA_VERSION: 6, AGENT_TABLES_REVISION: 10, LEDGER: 4 } as const
const SNAPSHOT_LINE_2_1 = 'The token snapshot is rebuilt from the transcript files that are still on disk.'
const CLAUDE_CLEAR_2_1 = 'Claude Code deletes its transcripts after 30 days by default, so usage history older than that is lost for good.'
const GEMINI_CLEAR_2_1 = 'Gemini CLI deletes its chat recordings after 30 days by default, so usage history older than that is lost for good.'
const ONE_WAY_2_1 = 'No quota reading yet. You can fetch it from the provider, which asks for network access first.'
const TWO_WAY_2_0 = 'No quota reading yet. There are two ways to get one: fetch it from the provider, which asks for network access first, or connect the Claude Code status line, which mirrors the figures Claude Code already has on this machine.'

test('the 2.1.0 release notes: the newest entry, its date set at publish, Changed, Fixed, Languages and Internal in order, the confirmation\'s line per program and the Codex view\'s box as the code draws them, the Windows projects, the Gemini CLI read position, the progress tooltip, the four sentences and three corrections, the versions and the ledger as 2.1.0 ships them, nothing unverified (2.1 P7)', () => {
  const adapters = require('../src/adapters') as typeof import('../src/adapters')
  const { deleteWarning } = require('../src/storage') as typeof import('../src/storage')
  const { keySlug, setKeyCase } = require('../src/project') as typeof import('../src/project')
  const { READABLE_STATE_VERSIONS } = require('../src/types') as typeof import('../src/types')
  const path = require('path') as typeof import('path')
  const log = readDoc('CHANGELOG.md')
  // 2.1.1 audit (pinned and changed: the entry was the newest — `log.indexOf('\n## ')` — and is found by its heading now,
  // the 2.1.1 entry above it; the rest of the test unchanged).
  const first = log.indexOf('\n## 2.1.0 ')
  const second = log.indexOf('\n## ', first + 4)
  const entry = log.slice(first, second)
  assert.ok(first > 0 && headingOf('2.1.1').test(log.slice(0, first)), 'the 2.1.1 entry does not stand above the 2.1.0 entry, undated')
  // The release cadence: the date is set at publish; 2.0.0 below it, undated.
  assert.match(entry, /^\n## 2\.1\.0 — (?:<date set at publish>|\d{4}-\d{2}-\d{2}(?: \(first published with [0-9.]+\))?)\n\n\*\*Projects on Windows join up, and two messages say only what applies\.\*\*/, 'the newest CHANGELOG entry is not 2.1.0 with its date left for the publish, or does not open with its summary')
  assert.ok(headingOf('2.0.0', true).test(log.slice(second)), 'the 2.0.0 entry does not follow, undated')
  const flat = flatText(entry)
  const heads = ['### Changed', '### Fixed', '### Languages', '### Internal']
  const order = heads.map((h) => flat.indexOf(h))
  assert.ok(order.every((i) => i > 0) && order.every((i, k) => k === 0 || i > order[k - 1]), 'the 2.1.0 entry\'s sections are missing or out of order')
  assert.deepEqual((entry.match(/^### .+$/gm) ?? []), heads, 'the 2.1.0 entry has a section beyond Changed, Fixed, Languages and Internal')
  const section = (h: string): string => { const at = heads.indexOf(h); return flat.slice(order[at], at + 1 < heads.length ? order[at + 1] : undefined) }

  // Changed: the confirmation's lines — the snapshot sentence, then each program's line from the registry, Codex none —,
  // and the quota box under the Codex view — the one-way sentence, the fetch alone — by the registry's status-line rule.
  const lines = underLocale(undefined, () => deleteWarning()).split('\n')
  assert.deepEqual(lines, [SNAPSHOT_LINE_2_1, CLAUDE_CLEAR_2_1, GEMINI_CLEAR_2_1])
  assert.deepEqual(adapters.ADAPTERS.map((a) => a.id), ['claude', 'codex', 'gemini'])
  assert.equal(adapters.adapterFor('codex').clearDataNote(), null)
  assert.deepEqual(adapters.SOURCES.map((s) => adapters.hasStatusLineSource(s)), [true, false, false])
  const main = readDoc('src/webview/main.ts')
  assert.ok(main.includes(`tr('${ONE_WAY_2_1}')`) && main.includes(`tr('${TWO_WAY_2_0}')`), 'the page no longer draws the invitation\'s two forms')
  assert.ok(/statusLine\s*\n?\s*\? ' <button data-act="cmd" data-id="tokenPace\.connectStatusLine">'/.test(main), 'the status line\'s button is no longer drawn only beside a waiting card with a status line')
  const changed = section('### Changed')
  for (const claim of ['**Clear Stored Data names each program that deletes its own files.**',
    `*${SNAPSHOT_LINE_2_1.replace(/^T/, 't').replace(/\.$/, '')}*`, `*${CLAUDE_CLEAR_2_1}*`, `*${GEMINI_CLEAR_2_1}*`, 'Codex keeps its rollouts and has no line.',
    '**The quota box under the Codex view offers only the fetch.**', `*${ONE_WAY_2_1}*`, '*Fetch quota now* button alone',
    'it no longer offers the Claude Code status line', 'Under the Claude Code view, and under *All* while Claude Code\'s card waits, both ways stand as before.']) {
    assert.ok(changed.includes(claim), `the 2.1.0 entry does not say: ${claim}`)
  }

  // Fixed: the Windows projects (the fold, the one-time move), the Gemini CLI read position by its layout, the progress.
  try {
    setKeyCase('fold')
    assert.equal(keySlug('C--Users-U-App'), 'c--users-u-app')
    setKeyCase('keep')
    assert.equal(keySlug('C--Users-U-App'), 'C--Users-U-App')
  } finally {
    setKeyCase()
  }
  const agg = readDoc('src/agg.ts')
  assert.ok(agg.includes("if (keyCaseFolds() && this.keysFoldedValue) snap.projectKeyCase = 'folded'"), 'the snapshot no longer says its keys are folded, on Windows alone')
  assert.ok(readDoc('src/extension.ts').includes('log.info(`Project keys folded for Windows: ${r.merged} key(s) merged into ${r.into}; ${r.left} left as stored (no read position names them).`)'))
  assert.deepEqual(adapters.ADAPTERS.filter((a) => typeof a.layoutOwns === 'function').map((a) => a.id), ['gemini'])
  assert.equal(adapters.adapterFor('gemini').layoutOwns?.(path.join('/moved', '.gemini', 'tmp', 'p1', 'chats', 'session-x.jsonl')), true)
  assert.ok(readDoc('src/extension.ts').includes('const write = onProgress ?? scanProgress'), 'the newer scan no longer reports to the first start\'s item')
  const fixed = section('### Fixed')
  for (const claim of ['**On Windows, a folder used with Gemini CLI and with Claude Code or Codex is one project.**',
    'Token Pace now compares a folder\'s path without regard to case on Windows, as Windows does',
    'moves the figures already stored onto the joined project once', 'read once more from its rollout\'s first line and not kept',
    'no history is read again and nothing is lost', 'keeps its old key. On Linux and macOS nothing changes.',
    '**Gemini CLI\'s history is read again in full after a change of its directory.**', 'Back from a downgrade to 1.15.0',
    'a Gemini CLI recording is now known by its own path wherever it lies', '`tokenPace.geminiDir` or `GEMINI_CLI_HOME`',
    '**The progress tooltip follows the scan that is reading.**', '*Reading token history…*', '(*6 of 12 files*)',
    'until 2.1 the item stood at the stopped reading\'s count']) {
    assert.ok(fixed.includes(claim), `the 2.1.0 entry does not say: ${claim}`)
  }
  assert.ok(readDoc('src/extension.ts').includes("t('{0} of {1} files'"), 'the progress item\'s words changed: say so in the notes')

  // Languages: the four keys in the twenty-seven, the names whole; the three corrections as the files hold them.
  const ar = JSON.parse(readDoc('l10n/bundle.l10n.ar.json')) as Record<string, string>
  const he = JSON.parse(readDoc('l10n/bundle.l10n.he.json')) as Record<string, string>
  assert.ok(ar['Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”: the figures are what Claude Code and Codex last wrote on this machine. Fetch them from the provider from now on? That uses your Claude Code access token.'].includes('Claude Code وCodex'))
  assert.ok(he['one per recorded response'].startsWith('אחת '))
  for (const bundle of [ar, he]) {
    for (const key of ['Since this VS Code window opened: {0} Gemini CLI responses with a recorded total below input + output, counted as recorded.',
      'Since this VS Code window opened: {0} Gemini CLI tool calls without a usable name or id, not counted.']) {
      assert.ok(bundle[key].endsWith(' ({0}).') && (bundle[key].match(/:/g) ?? []).length === 1, `the settled bracket form is gone: ${bundle[key]}`)
    }
  }
  const languages = section('### Languages')
  for (const claim of ['**The four new sentences in all twenty-nine languages.**', 'translated by an AI agent and read again by further AI agents, not by native speakers',
    '*Claude Code* and *Gemini CLI* are written whole in every language', '**Three corrections in Arabic and Hebrew.**', 'Arabic joins *و* to *Codex*',
    'Hebrew counts a request as feminine (*אחת*)', 'in brackets after the sentence\'s own colon instead of a second colon',
    'The questions only a native speaker can answer stay open']) {
    assert.ok(languages.includes(claim), `the 2.1.0 entry does not say: ${claim}`)
  }
  assert.equal(LANGUAGE_IDS.length, 29)

  // Internal: the versions and the ledger as 2.1.0 ships them (RELEASED_2_1's literals), the field, the guard, the harness.
  assert.ok(READABLE_STATE_VERSIONS.includes(RELEASED_2_1.STATE_VERSION))
  assert.ok(readDoc('src/types.ts').includes("projectKeyCase?: 'folded'"))
  assert.ok(existsSync(join(ROOT, 'test/sectionFields.test.ts')), 'the section-fields guard is gone')
  assert.ok(readDoc('test/dashboard.test.ts').includes('bound: 8 scenarios × 22 sections, strings'), 'the replay of eight changes is gone')
  const internal = section('### Internal')
  for (const claim of [
    `\`STATE_VERSION\` ${RELEASED_2_1.STATE_VERSION}, \`AGENT_TABLES_REVISION\` ${RELEASED_2_1.AGENT_TABLES_REVISION} and \`EXPORT_SCHEMA_VERSION\` ${RELEASED_2_1.EXPORT_SCHEMA_VERSION}`,
    'one optional field, `projectKeyCase` — the word `folded`, written on Windows alone —', 'a 2.0.0 build ignores it',
    'On Windows the project pseudonyms of an export change their value once; the schema does not.',
    '**A test holds every dashboard section to the fields it is sent with.**', 'a replay of eight changes',
    `2.1's holds ${RELEASED_2_1.LEDGER} entries since the 2.0.0 release (\`l10n/rekey.json\`)`, '108 values',
    '702 probe files', 'the smoke test in a real window keeps its ten checks']) {
    assert.ok(internal.includes(claim), `the 2.1.0 entry does not say: ${claim}`)
  }
  // 108 values: the twenty-seven × the ledger's four keys; the e2e's ten checks unchanged since 2.0.
  assert.equal(27 * RELEASED_2_1.LEDGER, 108)
  assert.ok(flatText(doc.release).includes('ten checks, ending in *10/10 checks passed*'))

  // Claims the notes must not make: nothing beyond an AI agent's reading, no path, file, package, review, sha or date.
  for (const never of [/professional/i, /native[- ]quality/i, /proofread/i, /certified/i, /fluent/i, /\breview/i, /tested on (macOS|Windows)/i,
    /both providers/i, /which the message does not name/]) {
    assert.equal(never.test(entry), false, `the 2.1.0 entry says ${never}`)
  }
  for (const never of [/\/home\//, /plan-\d\.\d+/, /\.claude\/projects/, /VSCE_PAT|OVSX_PAT/, /research\//, /[A-Za-z]:\\/, /\/tmp\//, /package\.json/,
    /Review [123L]\b/, /\bP[1-9]\d?\b/, /\bO1\b/, /\b386c50c\b/, /\b[0-9a-f]{7}\b/, /\d{4}-\d{2}-\d{2}/, /sectionFields/, /SECTION_FIELDS/]) {
    assert.equal(never.test(bodyOf(entry)), false, `the 2.1.0 entry mentions ${never}`)
  }
})

test('the pages carry the sentences of the 2.1 documentation package, held to the code — the warning per program, the invitation per view, the Windows key and its one-time move, the Gemini CLI read position, the guard, the ledger and the languages — and the old claims are gone (2.1 P7)', () => {
  const adapters = require('../src/adapters') as typeof import('../src/adapters')
  const { PROJECT_FILTER_IGNORED } = require('../src/viewModel') as typeof import('../src/viewModel')

  // export.md: the confirmation's line per program; the pseudonyms on Windows (§3 B1 rule 5, A3 rule 9).
  const exp = flatText(doc.export)
  for (const claim of ['and Claude Code and Gemini CLI delete theirs after 30 days by default, so older history is gone for good — one line each since 2.1',
    '(Codex keeps its rollouts and has no line)', 'On Windows the pseudonyms change their value once with 2.1, which folds the case of a project\'s folder there',
    'The schema does not change; on Linux and macOS nothing changes.']) {
    assert.ok(exp.includes(claim), `docs/export.md does not say: ${claim}`)
  }
  assert.deepEqual(adapters.ADAPTERS.filter((a) => underLocale(undefined, () => a.clearDataNote()) !== null).map((a) => a.title), ['Claude Code', 'Gemini CLI'])

  // dashboard.md and quota-sources.md: the invitation's two forms, by the registry's status-line rule (§3 B2 rule 7).
  assert.deepEqual(adapters.SOURCES.filter((s) => adapters.hasStatusLineSource(s)), ['claude'])
  const dash = flatText(doc.dashboard)
  for (const claim of ['under the Claude Code view, and under `All` while Claude Code\'s card waits, it names two ways',
    `under the Codex view, which has no status line, since 2.1 only the first (*${ONE_WAY_2_1}* and the one button)`,
    'the card says whether its provider can be read from the status line, so the box never offers one to a provider without it']) {
    assert.ok(dash.includes(claim), `docs/dashboard.md does not say: ${claim}`)
  }
  assert.ok(flatText(doc.quotaSources).includes(`The status line is a quota source of Claude Code alone, so under the Codex view the box offers the fetch alone (2.1): *${ONE_WAY_2_1}*, with the one button.`))

  // sessions.md, windows-wsl-remote.md, privacy.md: the fold, the one-time move, what is left as stored, the field, the use.
  const sessions = flatText(doc.sessions)
  for (const claim of ['Token Pace compares a project\'s folder path without regard to case on Windows, as Windows does: the directory name is lower-cased before it is hashed, for all three programs alike',
    'On its first start on Windows 2.1 moves the figures already stored onto the joined key once',
    'one that is a link, or one whose first line is longer than 1 MiB or is no `session_meta` line',
    'A salt gone from VS Code\'s global state is a case of its own, on every platform: a new salt gives every project a new key.',
    'The token snapshot records that its keys are folded (`projectKeyCase`), so the move runs once', 'On Linux and macOS, where a path\'s case is part of its name, nothing changes.']) {
    assert.ok(sessions.includes(claim), `docs/sessions.md does not say: ${claim}`)
  }
  // The read position the move can follow, as the code has it: no salt → no entry; the Codex first line's bound.
  const { buildRekeyMap, CODEX_META_LINE_MAX_BYTES } = require('../src/agg') as typeof import('../src/agg')
  assert.equal(buildRekeyMap(new Map(), '').size, 0)
  assert.equal(CODEX_META_LINE_MAX_BYTES, 1024 * 1024)
  assert.ok(flatText(doc.windows).includes('since 2.1 Token Pace compares a project\'s folder there without regard to case, so with attribution on a folder used with Gemini CLI and with Claude Code or Codex is one project, and the first 2.1 start moves the projects already stored onto the joined key once'))
  const privacy = flatText(doc.privacy)
  for (const claim of ['On Windows only, since 2.1, the `session_meta` line\'s `cwd` is read **once more** for the one-time re-key of the stored projects',
    'at most 1 MiB, never through a link', '`projectKeyCase`, the word `folded` and nothing else',
    'So does the one-time re-key of 2.1 on Windows: a rollout whose `session_meta` carries a synthetic marker in its `cwd`, in a folder above it and in its `instructions` leaves none',
    '**What an export adds in 2.1.** No field. On Windows the pseudonym of a project whose folder\'s path holds an upper-case letter changes its value once']) {
    assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  assert.ok(readDoc('test/privacy.test.ts').includes("const CWD = '/Users/TP-LEAK-cwd-above/TP-LEAK-cwd-App'") && readDoc('test/privacy.test.ts').includes("instructions: 'TP-LEAK-instructions-do-not-keep'"), 'the 2.1 leak test\'s markers changed: say so in docs/privacy.md')

  // development.md: the registry's 2.1 capabilities, the guard's rules, the ledger closed, the product names, the harness.
  const dev = flatText(doc.development)
  for (const claim of ['Since 2.1 also `clearDataNote()`', '`layoutOwns?(file)` (Gemini CLI\'s alone', '`hasStatusLineSource(source)`, derived from `quotaSourceIds`',
    'The scan reads `src/webview/main.ts` as text', 'follows each of the 23 renderers through every function it calls or passes as a value unless a name of its own shadows it',
    'every section that may carry the project filter\'s note lists `projectFilterIgnoredBy`',
    'The forms of reading the model the scan cannot follow are forbidden by name', 'a function stored in an object and a name a block-level declaration hides, are left to the replay',
    '8 scenarios × 22 sections, compared as strings',
    'The ledger closed at 4 entries when the English was frozen', '4 keys and 108 values',
    `(\`RELEASED_2_1\`: ${RELEASED_2_1.LEDGER} entries, \`STATE_VERSION\` ${RELEASED_2_1.STATE_VERSION}, \`EXPORT_SCHEMA_VERSION\` ${RELEASED_2_1.EXPORT_SCHEMA_VERSION}, \`AGENT_TABLES_REVISION\` ${RELEASED_2_1.AGENT_TABLES_REVISION})`,
    '**The product names of 2.1.** `PRODUCT_NAMES_2_1` is 2.0\'s 23 keys and 2.1\'s two lines', '13 `t()` keys and 12 manifest keys',
    '`LABEL_GLUE_RE` and `BRACKET_GLUE_RE`', 'so a return to the old second colon fails the frame although the glue would take it',
    'The frame file holds 554 tests at the join.', '693 since 2.0\'s, 702 since 2.1\'s.']) {
    assert.ok(dev.includes(claim), `docs/development.md does not say: ${claim}`)
  }
  assert.ok(Object.keys(PROJECT_FILTER_IGNORED).length > 0)
  const frame = readDoc('test/l10n.languages.test.ts')
  // 2.1.2 (pinned and changed): 2.1.2 continues 2.1's ledger (n=5 …) and sets the switch true until its own join — the
  // 2.1 join's sentences are history then; the switch is true only while the live ledger holds more than 2.1's 4 entries.
  const liveLedger = (JSON.parse(readDoc('l10n/rekey.json')) as { entries: unknown[] }).entries.length
  assert.ok(/export const PENDING_ALLOWED: boolean = false\b/.test(frame) || liveLedger > RELEASED_2_1.LEDGER,
    'the frame\'s switch is not false and the ledger holds no entry beyond 2.1\'s: the join\'s sentences are wrong')
  const names21 = frame.slice(frame.indexOf('export const PRODUCT_NAMES_2_1'), frame.indexOf('\n]', frame.indexOf('export const PRODUCT_NAMES_2_1')))
  assert.ok(names21.includes('...PRODUCT_NAMES_2_0') && (names21.match(/^\s+\['bundle', /gm) ?? []).length === 2, 'PRODUCT_NAMES_2_1 is no longer 2.0\'s list and two 2.1 rows')
  const page = readDoc('src/webview/main.ts')
  assert.ok(/const LABEL_GLUE_RE = /.test(page) && /const BRACKET_GLUE_RE = /.test(page), 'the page\'s two glue rules are gone')
  const sf = readDoc('test/sectionFields.test.ts')
  for (const name of ['ALLOWED_UNLISTED', 'VM_ARGUMENT_STOPS', 'unseenForms', "key: 'tools', field: 'pricing'", "key: 'sessions', field: 'pricing'"]) {
    assert.ok(sf.includes(name), `test/sectionFields.test.ts no longer has ${name}`)
  }

  // counting.md: the Gemini CLI read position by its own path (P3's sentence stands).
  const counting = flatText(doc.counting)
  assert.ok(counting.includes('a Gemini CLI recording is recognised by its own path (`tmp/<id>/chats/…`) wherever it lies'))

  // languages.md: In 2.1 — the four keys, 108 values, S1–S3 with old and new, the glue, K1–K6 closed, the open ones open.
  const languages = flatText(doc.languages)
  for (const claim of ['**In 2.1** the twenty-seven languages worked through 2.1\'s ledger of English changes (4 entries) in one package by an AI agent (Claude Opus 5.5): per language 4 texts, 108 values in all',
    `(*${SNAPSHOT_LINE_2_1}*)`, `(*${ONE_WAY_2_1}*)`, '*Claude Code* and *Gemini CLI* stand whole in every value',
    '*Claude Code و Codex* became *Claude Code وCodex*', '*אחד לכל תשובה שנרשמה* became *אחת לכל תשובה שנרשמה*',
    '*… محسوبة كما سُجلت: {0}.* became *… محسوبة كما سُجلت ({0}).*', 'The page\'s glue rules take either form',
    'the test of the languages holds the settled values from the join on, so the old second colon fails it now',
    'No German text changed after 2.1\'s English was frozen.',
    '2.1 settles three of the questions of 1.15 and 2.0 (above) and closes six by a fact or a rule.', '*Gemini CLI* stays free of case endings in Finnish, Turkish and Hungarian',
    '(16 of 20 in Arabic and in Hebrew, 20 of 20 in Persian)', 'a native speaker may change it for the whole language, not text by text',
    'Open, for native speakers — 2.1\'s own and those of 1.15 and 2.0 it neither settles nor closes:',
    'in Turkish and Hungarian the case endings that texts of earlier versions attach to *Claude Code*, *Codex* and *Token Pace*', 'None of them is decided by an agent.']) {
    assert.ok(languages.includes(claim), `docs/languages.md does not say: ${claim}`)
  }
  // The settled values stand in the files as the page quotes them.
  const ar = JSON.parse(readDoc('l10n/bundle.l10n.ar.json')) as Record<string, string>
  assert.ok(ar['Since this VS Code window opened: {0} Gemini CLI responses with a recorded total below input + output, counted as recorded.'].endsWith('محسوبة كما سُجلت ({0}).'))
  for (const id of LANGUAGE_IDS.filter((l) => l !== 'en')) {
    const bundle = JSON.parse(readDoc(`l10n/bundle.l10n.${id}.json`)) as Record<string, string>
    assert.ok(bundle[CLAUDE_CLEAR_2_1]?.includes('Claude Code') && bundle[GEMINI_CLEAR_2_1]?.includes('Gemini CLI') && typeof bundle[SNAPSHOT_LINE_2_1] === 'string' && typeof bundle[ONE_WAY_2_1] === 'string', `${id} lacks one of 2.1's four values`)
  }

  // The old claims stand nowhere a reader looks: the pages, the README, the walkthrough, the 2.1.0 notes.
  const log = readDoc('CHANGELOG.md')
  const entry = log.slice(log.indexOf('\n## 2.1.0'), log.indexOf('\n## 2.0.0'))
  const pages: Array<[string, string]> = [['CHANGELOG.md 2.1.0', entry], ['README.md', README],
    ...readdirSync(join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f): [string, string] => [`docs/${f}`, readDoc(`docs/${f}`)]),
    ...readdirSync(join(ROOT, 'media/walkthrough')).map((f): [string, string] => [`media/walkthrough/${f}`, readDoc(`media/walkthrough/${f}`)])]
  for (const [pageName, text] of pages) {
    const t = flatText(text)
    for (const stale of ['which the message does not name', 'Token Pace does not fold the case', 'the one case not covered', 'One case is not covered',
      'is true again until 2.1\'s join', 'would give every existing Windows project a new key', 'except on Windows**',
      'no file on disk names them', 'Claude Code deletes those after 30 days']) {
      assert.equal(t.includes(stale), false, `${pageName} still says: ${stale}`)
    }
  }
  // §4 P7: export.md says nothing the confirmation does not name any more (2.0's clause, 2.1 P5's draft removed it).
  assert.equal(exp.includes('does not name'), false, 'docs/export.md still says the confirmation does not name a program')
  assert.ok(README.split('\n').length <= 200, 'README.md is longer than 200 lines')
})

test('the German pass: every interface text the 2.1 pages and notes quote has the German counterpart the glossary names (2.1 P7, §6)', () => {
  assert.deepEqual([GERMAN[SNAPSHOT_LINE_2_1], GERMAN[CLAUDE_CLEAR_2_1], GERMAN[GEMINI_CLEAR_2_1], GERMAN[ONE_WAY_2_1]], [
    'Der Token-Snapshot wird aus den Transkriptdateien neu aufgebaut, die noch auf der Platte liegen.',
    'Claude Code löscht seine Transkripte standardmäßig nach 30 Tagen, sodass jeder ältere Verbrauchsverlauf endgültig verloren ist.',
    'Gemini CLI löscht seine Chat-Aufzeichnungen standardmäßig nach 30 Tagen, sodass jeder ältere Verbrauchsverlauf endgültig verloren ist.',
    'Noch kein Kontingent-Messwert. Sie können ihn beim Anbieter abrufen, wobei zuerst nach dem Netzwerkzugriff gefragt wird.'])
  // The words the notes quote beside them, unchanged since 2.0: the button, the item's figure, the two-way sentence's start.
  assert.equal(GERMAN['Fetch quota now'], 'Kontingent jetzt abrufen')
  assert.ok(GERMAN[TWO_WAY_2_0].startsWith('Noch kein Kontingent-Messwert.'))
  assert.equal(typeof GERMAN['{0} of {1} files'], 'string')
})

test('2.1.1 audit A2-9: quota-sources.md says what the connect message and Copy Diagnostics report for a shadowed status line — the state, not the files — and which files are checked; the unused shadowingSources() is gone', () => {
  const doc = readDoc('docs/quota-sources.md').replace(/\s+/g, ' ')
  assert.equal(doc.includes('with the shadowing files named'), false, 'the page still promises the files named')
  assert.ok(doc.includes('that is reported as `configuration-shadowed` — in the connect message and in *Copy Diagnostics* — rather than silently ignored.'))
  assert.ok(doc.includes('The files checked are the `settings.local.json` beside the user settings and the managed settings; a project\'s own `.claude/settings.json` is not.'))
  const bridge = require('../src/bridge') as Record<string, unknown>
  assert.equal('shadowingSources' in bridge, false)
  assert.equal(typeof bridge.detectShadowing, 'function')
})

test('2.1.3 review round 3 R9-4: `npm test` builds the four bundles before the tests — the wiring, hook and bridge tests run dist/ as built from src/, never a bundle left over — and development.md says so', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
  assert.equal(manifest.scripts.test, 'node build.mjs && node build.mjs --tests && node --test "out-test/*.test.js"')
  assert.ok(readDoc('docs/development.md').includes('npm test               # builds the four bundles and the tests, then node --test "out-test/*.test.js"'),
    'docs/development.md does not say that npm test builds the bundles')
})

test('2.1.3 review round 3 R9-2: the wiring test is four files that each set up their own environment first, the two files of generated histories cover seeds 1–100 between them, and development.md names the split', () => {
  const parts = ['extension.test.ts', 'extension.part2.test.ts', 'extension.part3.test.ts', 'extension.part4.test.ts']
  for (const part of parts) {
    const code = readFileSync(join(ROOT, 'test', part), 'utf8')
    assert.match(code, /\n\} from '\.\/helpers\/extHost'\n\nwiringEnvironment\(\)\n/, `${part} does not call wiringEnvironment() before its tests`)
    assert.equal(/^(let|var) /m.test(code), false, `${part} keeps a module variable a test could leave behind for another`)
  }
  assert.deepEqual(readdirSync(join(ROOT, 'test')).filter((f) => /^extension.*\.test\.ts$/.test(f)).sort(), [...parts].sort())
  const first = readFileSync(join(ROOT, 'test', 'carryScenario.test.ts'), 'utf8')
  const second = readFileSync(join(ROOT, 'test', 'carryScenario.part2.test.ts'), 'utf8')
  assert.ok(first.includes(": [1, 53]\n"), 'carryScenario.test.ts does not run seeds 1–53')
  assert.ok(second.includes('const SECOND: [number, number] = [54, 47]'), 'carryScenario.part2.test.ts does not run seeds 54–100')
  const dev = flatText(readDoc('docs/development.md'))
  for (const claim of ['its parts `extension.part2.test.ts` to `part4`, which share the fake host and the helpers of `test/helpers/extHost.ts`',
    'so the suite takes about as long as its slowest file', 'into seeds 1–53 and, in `carryScenario.part2.test.ts`, seeds 54–100 with the longer batch and the pinned seeds']) {
    assert.ok(dev.includes(claim), `docs/development.md does not say: ${claim}`)
  }
})

test('2.1.3 review round 3 R9-7: CI runs the privacy check also when the tests failed', () => {
  const ci = readDoc('.github/workflows/ci.yml')
  const at = ci.indexOf('      - name: Privacy check (http literals against the allow-list)\n')
  assert.ok(at > 0, 'ci.yml has no privacy step')
  assert.ok(ci.slice(at).startsWith('      - name: Privacy check (http literals against the allow-list)\n        if: ${{ !cancelled() }}\n        run: npm run check:privacy\n'),
    'the privacy step runs only after a green suite')
})

test('2.1.3 review round 3 R9-5: CI and the release run the pinned Node patch line, never the newest Node 22, and development.md and release.md say the line is moved on purpose', () => {
  for (const wf of ['.github/workflows/ci.yml', '.github/workflows/release.yml']) {
    const text = readDoc(wf)
    assert.ok(text.includes("          node-version: '22.23.x'\n          cache: npm\n          check-latest: false\n"), `${wf} does not pin Node 22.23.x`)
    assert.equal(/check-latest: true|node-version: '22'\n/.test(text), false, `${wf} still takes the newest Node 22`)
  }
  assert.ok(flatText(readDoc('docs/development.md')).includes('Since 2.1.3 they run a pinned patch line, 22.23.x (`check-latest: false` in `.github/workflows/ci.yml` and `release.yml`)'))
  assert.ok(flatText(readDoc('docs/development.md')).includes('The line is moved on purpose, after the suite ran green on the new one.'))
  assert.ok(flatText(readDoc('docs/release.md')).includes('a new line goes into `ci.yml` and `release.yml` together, after the suite ran green on it'))
})

test('2.1.3 review round 3 (F6, R1-7, R10-4): counting.md names the interim days after a raised hourRetentionDays; agents.md the section under Codex or Gemini CLI and what the tree reads', () => {
  // R1-7: counting.md's re-read section names the interim form after a raised `tokenPace.hourRetentionDays`.
  assert.ok(flatText(doc.counting).includes('After `tokenPace.hourRetentionDays` was raised, the days the snapshot had formed between the old and the new horizon come back from the reading as hours and stay hours until the roll-up reaches them again'),
    'docs/counting.md does not say a re-read brings formed days back as hours after a raised hourRetentionDays')
  // R10-4: agents.md — the section is left out under Codex or Gemini CLI; the tree reads Claude Code's tables only.
  const agents = flatText(doc.agents)
  assert.ok(agents.includes('while it shows Codex or Gemini CLI the section is left out'))
  assert.ok(agents.includes('The tree reads only Claude Code\'s agent transcripts and records: Codex\'s subagent threads (which name their parent thread) and Gemini CLI\'s subagent recordings are counted in the totals'))
  assert.equal(agents.includes('Codex records no agent identity'), false)
  assert.equal(agents.includes('Codex writes no agent identity'), false)
})

test('2.1.3 review round 3 (F6, R4-10, R8b-10, R8b-1): privacy.md\'s read and write lists, the cache file\'s `source`, and the quota file a re-read never reads', () => {
  // R4-10: privacy.md — the debug log file (machine-scoped, rotated at 5 MB to `<file>.1`), the codex lookup's listings,
  // the credentials parser's top-level and bare-token fallback, and the endpoint sentence scoped to the quota fetch.
  const privacy = flatText(doc.privacy)
  const ext = readDoc('src/extension.ts')
  assert.ok(ext.includes('const LOG_ROTATE_BYTES = 5 * 1024 * 1024') && ext.includes('fs.renameSync(file, `${file}.1`)'), 'the debug log file no longer rotates at 5 MB to <file>.1')
  assert.ok(/"tokenPace\.debugLogFile": \{[^}]*"scope": "machine"/.test(readDoc('package.json')), 'tokenPace.debugLogFile is no longer machine-scoped')
  const app = readDoc('src/appServer.ts')
  assert.ok(app.includes("path.join(os.homedir(), '.vscode', 'extensions')") && app.includes("path.join(os.homedir(), '.vscode-server', 'extensions')") && app.includes("n.startsWith('openai.chatgpt')"))
  const cred = readDoc('src/credentials.ts')
  assert.ok(cred.includes('const oauth = d?.claudeAiOauth ?? d') && cred.includes('/^[\\w.\\-]{20,}$/.test(text)'), 'the credentials parser changed its fallback: say so in privacy.md')
  for (const claim of ['**The debug log file** is a write outside the extension\'s storage that you set up yourself, without a dialog',
    'a machine setting, so no workspace can set it', 'at 5 MB the file is renamed to `<file>.1`', 'Token Pace never deletes it, *Clear Stored Data…* included',
    'To find the `codex` executable for the Codex fetch you allowed, the names in `~/.vscode/extensions/` and `~/.vscode-server/extensions/` are listed',
    'A document without `claudeAiOauth` is read for the same two fields at its top level', 'is taken as the token itself, without an expiry',
    'the quota fetch has no endpoint setting to point it somewhere else — the only hosts you type are a notification channel\'s']) {
    assert.ok(privacy.includes(claim), `docs/privacy.md does not say: ${claim}`)
  }
  assert.equal(privacy.includes('and there is no endpoint setting to point somewhere else'), false, 'docs/privacy.md still says there is no endpoint setting at all')
  // R8b-10: quota-cache-format.md — Token Pace does not check `source`; the reader is chosen by the setting.
  const quotaSrc = readDoc('src/quota.ts')
  assert.equal(/outer\??\.source\b/.test(quotaSrc), false, 'the cache reader checks `source` now: say so in quota-cache-format.md')
  assert.ok(flatText(readDoc('docs/quota-cache-format.md')).includes('Token Pace does not check it: it takes the provider from the setting that names the file'))
  // R8b-1 (docs only, the lead's decision): the noFile and empty rows say a re-read never reads a quota file and that the
  // file is read again within about five seconds (the one-second tick, the manager's MEMO_MS of five seconds).
  assert.ok(readDoc('src/quotaManager.ts').includes('const MEMO_MS = 5_000'), 'the quota manager replays a reading longer: say so in the noFile/empty rows')
  const trouble = rowsByKind(doc.troubleshooting, '# If the bar says')
  const states = rowsByKind(STATES, '## Problem states', '\n## ')
  for (const kind of ['noFile', 'empty']) {
    assert.ok(trouble.get(kind)?.includes('never reads a quota file') || trouble.get(kind)?.includes('never a quota file'), `docs/troubleshooting.md's ${kind} row`)
    assert.ok(states.get(kind)?.includes('The re-read never reads a quota file'), `docs/status-bar-states.md's ${kind} row`)
    assert.ok(/within about five seconds/.test(trouble.get(kind) ?? '') && /within about five seconds/.test(states.get(kind) ?? ''))
  }
  assert.equal(/appeared since/.test(doc.troubleshooting + STATES), false, 'a page still says the re-read picks up a quota file')
})

test('2.1.3 review round 3 (F6, R8-4, R8b-2, R8b-9, R8b-8): the status-bar picture\'s alt text, release.md\'s gate and recovery, the 2.1.x language work', () => {
  // R8-4: the status-bar picture's alt text says it shows the preview states.
  assert.ok(README.includes('![Token Pace in the VS Code status bar, from Preview Status Bar States: an entry on pace and two ahead of pace'), 'the README\'s status-bar alt text does not name the preview')
  // R8b-2 and R8b-9: release.md — no expiry into the repository; the gate as release.yml writes it.
  const release = flatText(doc.release)
  const yml = readDoc('.github/workflows/release.yml')
  assert.ok(yml.includes("HAS_OVSX_PAT: ${{ secrets.OVSX_PAT != '' }}") && yml.includes("env.HAS_OVSX_PAT == 'true' }}"), 'release.yml gates its Open VSX step another way now')
  // 2.1.3 release: the two store steps run independently of each other and skip a version the store already has;
  // the Marketplace step authenticates with Trusted Publishing and needs no secret.
  assert.ok(yml.includes("if: ${{ !cancelled() && steps.package.outcome == 'success' }}"), 'release.yml\'s Marketplace step is not independent of the other store\'s step')
  assert.ok(yml.includes("if: ${{ !cancelled() && steps.package.outcome == 'success' && env.HAS_OVSX_PAT == 'true' }}"), 'release.yml\'s Open VSX step is not independent of the other store\'s step')
  assert.ok(yml.includes('id: package'), 'release.yml\'s Package step carries no id the publish steps can test')
  assert.ok(yml.includes('https://open-vsx.org/api/frederik/token-pace/$version') && yml.includes('"filterType":7,"value":"frederik.token-pace"'), 'release.yml does not ask the stores whether they already have the version')
  assert.ok(release.includes('The two store steps run independently of each other') && release.includes('re-run the failed job'), 'docs/release.md does not describe the independent store steps and the re-run')
  assert.ok(release.includes("The Open VSX step runs only `if: env.HAS_OVSX_PAT == 'true'` — a flag the job sets from whether the secret is configured; the token itself reaches that one step only —"))
  assert.ok(release.includes('**Trusted Publishing**') && release.includes('`vsce publish --oidc`') && release.includes('id-token: write'), 'docs/release.md does not describe Trusted Publishing')
  assert.equal(release.includes('`if: env.<TOKEN> != \'\'`'), false, 'docs/release.md still names the old gate expression')
  assert.ok(release.includes('nothing about a token belongs in it'))
  assert.equal(release.includes('fill in the expiry line'), false, 'docs/release.md still asks for the token\'s expiry in the repository')
  // R8b-8: languages.md records 2.1.1, 2.1.2 (n=5, n=6, 54 values) and 2.1.3.
  const languages = flatText(doc.languages)
  for (const claim of ['**In 2.1.1** no text was added or changed in any language.', '**In 2.1.2** two sentences were added', '54 values in all',
    '(the 2.1 ledger\'s n=5)', '(n=6)', '**In 2.1.3** no text was added or changed in any language']) {
    assert.ok(languages.includes(claim), `docs/languages.md does not say: ${claim}`)
  }
})

test('2.1.3 review round 3 (F6, the sweep): Codex\'s fresh input without its writes, the `.claude.json` inside Claude Code\'s directory and the read of `claudeCode.environmentVariables`, the debug log file in the README', () => {
  assert.ok(readDoc('src/adapters/read.ts').includes('const writes = rule.cacheWritesInInput ? b.cacheWrite : 0'), 'freshInput no longer leaves the writes out')
  assert.ok(flatText(doc.numbers).includes('their fresh input is input less cache read — Codex\'s, since 2.1.3, less its cache writes as well'))
  assert.ok(readDoc('src/discover.ts').includes("if (e.name === 'CLAUDE_CONFIG_DIR') value = e.value"))
  const privacy = flatText(doc.privacy)
  assert.ok(privacy.includes('the Claude Code extension\'s `claudeCode.environmentVariables` — only the value of its `CLAUDE_CONFIG_DIR` entry, since 2.1.3 —'))
  assert.ok(privacy.includes('since 2.1.3 in the `.claude.json` inside Claude Code\'s directory when `CLAUDE_CONFIG_DIR` or `tokenPace.claudeDir` names another'))
  assert.ok(flatText(README).includes('with `tokenPace.debugLogFile` set, the log also goes into the file you name'))
})
