// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The provider registry is only worth having if it is the *only* place a provider is
 * described. These tests pin both halves of that: the derived tables must agree with the
 * registry, and no shipped module may spell a provider's name out again — the failure mode
 * this replaces was a second table drifting from the first, which a user only ever sees as
 * one provider wearing two names.
 *
 * Synthetic data only; the source tree is read, nothing outside the repository is touched.
 */

import { strict as assert } from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { test } from 'node:test'
import {
  ADAPTERS, CacheRule, LABEL, PROVIDER_NAME, SOURCES, SOURCE_TITLE, USAGE_PAGE, adapterFor, cacheHitParts, cacheRuleOf,
  freshInput as registryFreshInput, isKnownSource, maybeAdapterFor, tableOf,
} from '../src/adapters'
import { billable } from '../src/agg'
import { costOfBucket } from '../src/prices'
import { cacheHitParts as statsCacheHitParts, freshInput, SOURCE_TITLE as STATS_TITLE } from '../src/stats'
import { compositionLine, USAGE_PAGE as STATUS_USAGE_PAGE } from '../src/statusText'
import { emptyBucket } from '../src/types'
import type { Source } from '../src/types'

const ROOT = join(__dirname, '..')

test('SOURCES is the registry, in registry order', () => {
  assert.deepEqual(SOURCES, ADAPTERS.map((a) => a.id))
  assert.deepEqual(SOURCES, ['claude', 'codex'])
  for (const s of SOURCES) assert.equal(adapterFor(s).id, s)
  // No duplicate ids: two adapters answering to one source would make `adapterFor` a coin toss.
  assert.equal(new Set(SOURCES).size, SOURCES.length)
})

test('every adapter names itself completely', () => {
  for (const a of ADAPTERS) {
    for (const [field, value] of [
      ['title', a.title], ['name', a.name], ['shortLabel', a.shortLabel], ['usagePageUrl', a.usagePageUrl],
    ] as Array<[string, string]>) {
      assert.equal(typeof value, 'string', `${a.id}.${field}`)
      assert.ok(value.trim().length > 0, `${a.id}.${field} is empty`)
    }
    assert.ok(a.usagePageUrl.startsWith('https://'), a.usagePageUrl)
    assert.ok(a.quotaSourceIds.length > 0, `${a.id} has no quota source`)
    assert.equal(new Set(a.quotaSourceIds).size, a.quotaSourceIds.length, `${a.id} repeats a quota source`)
  }
  // Two providers must not share a title or a prefix — the status bar would be unreadable.
  assert.equal(new Set(ADAPTERS.map((a) => a.title)).size, ADAPTERS.length)
  assert.equal(new Set(ADAPTERS.map((a) => a.shortLabel)).size, ADAPTERS.length)
  assert.equal(new Set(ADAPTERS.map((a) => a.usagePageUrl)).size, ADAPTERS.length)
})

test('the derived tables are the registry and cover every source', () => {
  assert.deepEqual(SOURCE_TITLE, tableOf((a) => a.title))
  assert.deepEqual(PROVIDER_NAME, tableOf((a) => a.name))
  assert.deepEqual(LABEL, tableOf((a) => a.shortLabel))
  assert.deepEqual(USAGE_PAGE, tableOf((a) => a.usagePageUrl))
  for (const t of [SOURCE_TITLE, PROVIDER_NAME, LABEL, USAGE_PAGE]) {
    assert.deepEqual(Object.keys(t).sort(), [...SOURCES].sort())
  }
  // The two modules that re-export a table must hand on the registry's, not a copy of it.
  assert.equal(STATS_TITLE, SOURCE_TITLE)
  assert.equal(STATUS_USAGE_PAGE, USAGE_PAGE)
})

test('the titles and labels the views print are the ones users know', () => {
  assert.deepEqual(SOURCE_TITLE, { claude: 'Claude Code', codex: 'Codex' })
  assert.deepEqual(PROVIDER_NAME, { claude: 'Claude', codex: 'Codex' })
  assert.deepEqual(LABEL, { claude: 'CC', codex: 'CDX' })
})

test('the file predicates belong to the adapter that reads them', () => {
  const claude = adapterFor('claude')
  const codex = adapterFor('codex')
  assert.equal(claude.matches('sess-0001.jsonl'), true)
  assert.equal(claude.matches('sess-0001.json'), false)
  assert.equal(codex.matches('rollout-2026-03-10T09-00-00-abc.jsonl'), true)
  assert.equal(codex.matches('notes.jsonl'), false)
  assert.equal(claude.isSub(join('r', 'sess', 'subagents', 'a.jsonl')), true)
  assert.equal(claude.isSub(join('r', 'sess.jsonl')), false)
  // Codex has no subagent transcripts at all — the answer is "no", never "unknown".
  assert.equal(codex.isSub(join('r', 'sess', 'subagents', 'a.jsonl')), false)
})

test('roots come from the adapter and honour an explicit directory', () => {
  const dirs = [join('/virtual', 'home')]
  // The adapter resolves the directory, and `resolve` is what puts the drive letter in front
  // of a root-relative path on Windows (`D:\\virtual\\home`); `join` alone does not, which is
  // why this expectation is resolved the same way rather than joined.
  assert.deepEqual(adapterFor('claude').roots(dirs), [resolve(join('/virtual', 'home', 'projects'))])
  assert.deepEqual(adapterFor('codex').roots(dirs), [resolve(join('/virtual', 'home', 'sessions'))])
})

/**
 * 2.0 §3 A1 rule 4: a provider that is not Codex but counts as Codex does — cache reads inside its
 * input, no cache write billed, no server tool priced. The registry has no door for a third adapter
 * (P5 adds Gemini's), so the synthetic adapter's rule is put under an id that is not 'codex' for the
 * length of `run`: Claude's adapter object, its four cache fields swapped for the synthetic ones and
 * restored in a `finally`. A copy of the rule that still asks `source === 'codex'` gives this id
 * Claude's figures, and the case fails.
 */
function asThirdProvider<T>(run: (id: Source) => T): T {
  const a = adapterFor('claude')
  const saved = {
    cacheReadsInInput: a.cacheReadsInInput, billsCacheWrite: a.billsCacheWrite,
    billsServerTools: a.billsServerTools, cacheNote: a.cacheNote,
  }
  const third: typeof saved = {
    cacheReadsInInput: true, billsCacheWrite: false, billsServerTools: false,
    cacheNote: adapterFor('codex').cacheNote,
  }
  Object.assign(a, third)
  try {
    return run(a.id)
  } finally {
    Object.assign(a, saved)
  }
}

test('the cache rule is the adapter\'s, so stats, pricing, the bar and the aggregator cannot disagree (2.0 P2 (pinned and changed: the adapters\' own freshInput is gone — derived from cacheReadsInInput))', () => {
  const claude = { ...emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'h', 0, '2026-03-10'), input: 100, cacheRead: 40 }
  const codex = { ...emptyBucket('codex', 'gpt-5.4-codex', false, 'standard', 'h', 0, '2026-03-10'), input: 100, cacheRead: 40 }
  // Claude reports cache reads beside the input, Codex reports them inside it.
  assert.equal(freshInput(claude), 100)
  assert.equal(freshInput(codex), 60)
  assert.equal(adapterFor('claude').cacheReadsInInput, false)
  assert.equal(adapterFor('codex').cacheReadsInInput, true)
  // The registry's definition is the one stats hands on, not a second copy of it.
  assert.equal(freshInput, registryFreshInput)
  assert.equal(statsCacheHitParts, cacheHitParts)
  // The billing facts of the two: Claude prices cache writes and web searches, Codex neither.
  const pickRule = (r: CacheRule): CacheRule => ({
    cacheReadsInInput: r.cacheReadsInInput, billsCacheWrite: r.billsCacheWrite, billsServerTools: r.billsServerTools,
  })
  assert.deepEqual(pickRule(cacheRuleOf('claude')), { cacheReadsInInput: false, billsCacheWrite: true, billsServerTools: true })
  assert.deepEqual(pickRule(cacheRuleOf('codex')), { cacheReadsInInput: true, billsCacheWrite: false, billsServerTools: false })
  for (const a of ADAPTERS) assert.equal(cacheRuleOf(a.id), a)

  // A Codex-shaped bucket — cache reads inside the input, a stray cache write and web-search counter
  // the provider does not bill — and the same bucket under a provider whose rule is Codex's and whose
  // id is not: all four call sites give it Codex's figures.
  const shape = {
    input: 9000, cacheRead: 6000, cacheWrite: 1200, cacheWrite1h: 200, output: 3000, reasoning: 800, webSearch: 7, requests: 2,
  }
  const asCodex = { ...emptyBucket('codex', 'gpt-5.3-codex', false, 'standard', 'd', null, '2026-09-02'), ...shape }
  const expected = {
    fresh: freshInput(asCodex), billable: billable(asCodex), hit: cacheHitParts(asCodex),
    line: compositionLine(asCodex, 'codex'), cost: costOfBucket(asCodex),
  }
  // Codex's own figures first, so the comparison below is against known numbers.
  assert.equal(expected.fresh, 3000)
  assert.equal(expected.billable, 3000 + 1200 + 3000)
  assert.deepEqual(expected.hit, { num: 6000, den: 9000 })
  assert.ok(expected.line.includes('fresh 3K ') && expected.line.includes('cache hit 67 %'), expected.line)
  assert.ok(expected.cost !== null && expected.cost.usd > 0)
  asThirdProvider((id) => {
    const third = { ...asCodex, source: id }
    assert.equal(freshInput(third), expected.fresh)
    assert.equal(billable(third), expected.billable)
    assert.deepEqual(cacheHitParts(third), expected.hit)
    assert.equal(compositionLine(third, id), expected.line)
    // The bar sums a provider's buckets into one whose own source may say anything: the line follows
    // the provider it is drawn for.
    assert.equal(compositionLine({ ...asCodex, source: 'codex' }, id), expected.line)
    assert.deepEqual(costOfBucket(third), expected.cost)
  })
  // Restored: Claude's rule again, Claude's figures for the same counters.
  const asClaude = { ...asCodex, source: 'claude' as Source }
  assert.equal(freshInput(asClaude), 9000)
  assert.deepEqual(cacheHitParts(asClaude), { num: 6000, den: 15000 })
})

test('a source that is only claimed to be one is answered, not dereferenced', () => {
  // Snapshots are files: `source` arrives as plain text and may name a provider this build
  // has never heard of. The lookup says so; it does not hand out `undefined.freshInput`.
  for (const s of SOURCES) assert.equal(maybeAdapterFor(s), adapterFor(s))
  for (const s of ['gemini', '', 'Claude', 'claude ']) {
    assert.equal(maybeAdapterFor(s), undefined, s)
    assert.equal(isKnownSource(s), false, s)
  }
  assert.equal(isKnownSource(undefined), false)
  assert.equal(isKnownSource(null), false)
  for (const s of SOURCES) assert.equal(isKnownSource(s), true)
  // Nothing inherited from Object.prototype passes for an adapter either.
  assert.equal(maybeAdapterFor('toString'), undefined)
  assert.equal(isKnownSource('constructor'), false)

  // `freshInput` therefore stays total: an unknown provider gets the plain reading.
  const alien = { ...emptyBucket('gemini' as Source, 'gemini-9', false, 'standard', 'h', 0, '2026-03-10'), input: 100, cacheRead: 40 }
  assert.equal(freshInput(alien), 100)
})

test('readQuota reaches the real reader and states an absence rather than inventing one', () => {
  const inputs = {
    claudeOrder: [], codexOrder: [], polled: {}, transcript: () => [],
    mirrorFile: join('/virtual', 'missing-mirror.json'),
    claudeJsonFile: join('/virtual', 'missing.json'),
    claudeCacheFile: join('/virtual', 'missing-claude.json'),
    codexCacheFile: join('/virtual', 'missing-codex.json'),
    mode: 'cache' as const,
  }
  for (const a of ADAPTERS) {
    for (const id of a.quotaSourceIds) {
      const r = a.readQuota(id, inputs, 1_772_000_000_000)
      assert.equal(r.id, id, `${a.id}/${id}`)
      assert.equal(r.state.source, a.id, `${a.id}/${id}`)
      // Nothing exists to read, so every reading must fail — and say so.
      assert.equal(r.state.ok, false, `${a.id}/${id}`)
      assert.ok((r.state.problem ?? '').length > 0, `${a.id}/${id} failed without a reason`)
      assert.deepEqual(r.state.windows, [], `${a.id}/${id} invented a window`)
    }
  }
})

test('the quota source ids match the manifest enums', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const sections = manifest.contributes.configuration as Array<{ properties: Record<string, { items?: { enum?: string[] } }> }>
  const props: Record<string, { items?: { enum?: string[] } }> = {}
  for (const s of sections) Object.assign(props, s.properties)
  const enumOf = (key: string): string[] => props[key]?.items?.enum ?? []
  const keys: Record<Source, string> = {
    claude: 'tokenPace.claudeQuotaSources',
    codex: 'tokenPace.codexQuotaSources',
  }
  for (const a of ADAPTERS) {
    assert.deepEqual([...a.quotaSourceIds], enumOf(keys[a.id]), a.id)
  }
})

/** Every `.ts` file the extension ships, so the scan below cannot miss a new module. */
function srcFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    // The registry is the one place a provider may be spelled out.
    if (e.isDirectory()) { if (e.name !== 'adapters') out.push(...srcFiles(p)) } else if (e.name.endsWith('.ts')) out.push(p)
  }
  return out.sort()
}

/** Comment lines are prose about the code, not a second table; they may name a provider. */
function withoutCommentLines(text: string): string {
  return text
    .split('\n')
    .filter((l) => {
      const t = l.trimStart()
      return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'))
    })
    .join('\n')
}

test('no module outside the registry spells a provider name out again', () => {
  const names = [...ADAPTERS.map((a) => a.title), ...ADAPTERS.map((a) => a.name), ...ADAPTERS.map((a) => a.shortLabel)]
  const offenders: string[] = []
  for (const file of srcFiles(join(ROOT, 'src'))) {
    const code = withoutCommentLines(readFileSync(file, 'utf8'))
    for (const name of new Set(names)) {
      // A whole string literal equal to the name: prose that merely mentions it is fine,
      // a second lookup table is not. Names are plain words, so nothing needs escaping.
      const re = new RegExp(`(['"\`])${name}\\1`)
      if (re.test(code)) offenders.push(`${file.slice(ROOT.length + 1)}: ${name}`)
    }
  }
  assert.deepEqual(offenders, [], `provider names outside src/adapters:\n${offenders.join('\n')}`)
})

test('the provider pair is the registry list, never an array literal', () => {
  // Eight sites used to write the pair out by hand: the default provider filter, the two
  // per-provider settings maps, two diagnostics tables, the summary scope and the webview's
  // provider switch (its provider chips before 1.7). Each was a chance for the order to drift from
  // the registry's — and each would have to be found again by hand the day a third provider is
  // added. `SOURCES` is the list; the ids may only be spelled out where the registry itself
  // defines them.
  const ids = ADAPTERS.map((a) => a.id)
  const quoted = '[\'"`](?:' + ids.join('|') + ')[\'"`]'
  // An array literal of two or more provider ids, in any order, whatever the quotes.
  const re = new RegExp('\\[\\s*(?:' + quoted + '\\s*,\\s*)+' + quoted + '\\s*\\]')
  const offenders: string[] = []
  for (const file of srcFiles(join(ROOT, 'src'))) {
    // `types.ts` declares the union the ids come from; the registry is skipped by `srcFiles`.
    if (file.endsWith(`${sep}types.ts`)) continue
    const lines = withoutCommentLines(readFileSync(file, 'utf8')).split('\n')
    lines.forEach((line, i) => {
      if (re.test(line)) offenders.push(`${file.slice(ROOT.length + 1)}:${i + 1}: ${line.trim()}`)
    })
  }
  assert.deepEqual(offenders, [], `write SOURCES instead:\n${offenders.join('\n')}`)
  // The rule is only worth anything if the regex would still catch a relapse.
  assert.equal(re.test("  providers: ['claude', 'codex'],"), true)
  assert.equal(re.test('const s = ["codex","claude"] as Source[]'), true)
  // A single id — a scope that really is one provider — is not a second table.
  assert.equal(re.test("if (scope === 'claude') return ['claude']"), false)
})

// ---------------------------------------------------------------------------
// 2.0 §3 A2: the single-id comparisons
// ---------------------------------------------------------------------------

/**
 * The ids a single-id comparison is looked for: the registry's, and Gemini — 2.0's third provider —
 * before P5 adds its adapter, so the rule already stands when the id arrives.
 */
const COMPARED_IDS: readonly string[] = [...new Set<string>([...ADAPTERS.map((a) => a.id), 'gemini'])]

/** An operand as code writes one: a name, a property path, a call, an optional chain, an index. */
const OPERAND = String.raw`[\w$.?()[\]]+`
const SINGLE_ID_RE = new RegExp(
  String.raw`(${OPERAND})\s*[=!]==\s*(['"` + '`' + String.raw`])(?:${COMPARED_IDS.join('|')})\2`
  + String.raw`|(['"` + '`' + String.raw`])(?:${COMPARED_IDS.join('|')})\3\s*[=!]==\s*(${OPERAND})`,
  'g',
)

/**
 * Operands that hold the same words but are not a `Source` — compared by the operand's last part
 * (`target.kind` is `kind`). Each with the feature whose value it is; every one is still met in src/
 * (the test says so), so the list cannot outlive its reason.
 */
const NOT_A_SOURCE: ReadonlyMap<string, string> = new Map([
  ['kind', 'the Prompts library\'s terminal kind (promptSend.ts, promptsHost.ts): which tool a terminal runs, not whose usage is counted'],
  ['shell', 'the Prompts library\'s terminal watch (terminalWatch.ts): the shell name a terminal reports'],
  ['limitId', 'the app server\'s rate-limit id (quota.ts): the account-wide window is named after the product, a model window after its model'],
  ['parts[0]', 'a model name\'s first part (prices.ts familyOf, viewModel.ts): the model family, not the provider'],
  ['p', 'a model name\'s parts (viewModel.ts): the word after the family'],
])

/**
 * 2.0 §3 A2: every comparison of a provider id outside the registry, by file — the count exact, and
 * the reason naming the feature the comparison answers for. **This list is P3's work list** (§3 A3):
 * each site becomes the adapter's capability (`hasPromptCache`, `hasAgentTree`, `quota`, a table of
 * the registry) and leaves the list; the target is an empty list, and what P3 cannot move stays here
 * with its reason. The lines are those at 2.0 P2's commit.
 */
const SINGLE_ID_ALLOWED: ReadonlyArray<readonly [file: string, count: number, reason: string]> = [
  ['src/agentTreeBuild.ts', 1, 'the agent tree\'s project of a main session (:1824, the session records of the provider with agent tables — hasAgentTree)'],
  ['src/agg.ts', 4, 'the project slug of a transcript path below a project root (:490 claudePlacement — the provider whose root is per project) and the agent tables\' restore from a snapshot (:1227 an agent record, :1341 a main session record, :1421 a workflow run record — hasAgentTree)'],
  ['src/keepWarmHost.ts', 1, 'keep warm\'s quota guard (:246 claudeQuotaMax — the provider with the prompt cache keep warm keeps — hasPromptCache)'],
  ['src/poller.ts', 1, 'the poll\'s reader per provider (:447 poll — the poller on the adapter, A3 rule 2)'],
  ['src/quota.ts', 1, 'the quota cache file per provider (:66 quotaFileFor — a table of the registry, A3 rule 2)'],
  ['src/quotaHistory.ts', 2, 'the quota history\'s known-source guard (:105 — isKnownSource, A3 rule 4)'],
  ['src/quotaManager.ts', 7, 'the quota manager\'s per-provider steps: the status-line bridge\'s prompt-cache reading (:412 — hasPromptCache), the poll\'s version probe and the app-server connection (:823, :835, :837 — the poll preamble, A3 rule 3), the poll\'s credentials origin (:852), the account fingerprint (:920 fingerprintOf) and the cache file\'s write-back (:940 writeBack)'],
  ['src/quotaSources.ts', 1, 'the quota source order per provider (:150 bestState — a record of the orders, A3 rule 1)'],
  ['src/scan.ts', 7, 'the agent tree\'s files: run records read whole (:55), workflow journals (:80), the agent replay (:217, :255), the active sessions\' transcripts (:281) and a workflow\'s run record beside its journal (:373, two) — hasAgentTree'],
  ['src/stats.ts', 1, 'the project of a session through its main record (:2501 — the session records of the provider with agent tables — hasAgentTree)'],
  ['src/statusText.ts', 6, 'the problem view\'s and the tooltip\'s explanations per provider (:546 problemView, :1089 explanations — the provider\'s facts, A3 rule 8), the bar\'s summary scope (:838, :839 scopeSources — A3 rule 8) and the prompt cache\'s rows in the quota tooltip (:1010, :1030 — hasPromptCache)'],
  ['src/viewModel.ts', 5, 'the agent share of a quota window (:1815, :2335 — hasAgentTree), the quota card\'s cache parts (:1916 the app server\'s last turn, :1919 the prompt cache — hasPromptCache) and the cache watch (:2345 — hasPromptCache)'],
]

function isCommentLine(line: string): boolean {
  const t = line.trimStart()
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')
}

/** The operands of the single-id comparisons on one line of code; none on a comment line. */
function comparedOperands(line: string): string[] {
  if (isCommentLine(line)) return []
  const out: string[] = []
  for (const m of line.matchAll(SINGLE_ID_RE)) out.push((m[1] ?? m[4]).replace(/^[(!]+/, ''))
  return out
}

/** The operand's last part: `rootOf(file)?.source` is `source`, `target.kind` is `kind`, `parts[0]` itself. */
function lastPart(operand: string): string {
  return operand.split(/\?\.|\./).pop() ?? operand
}

/** Whether one line compares a `Source` with a provider id — the comparisons the allow-list counts. */
function sourceComparisons(line: string): number {
  return comparedOperands(line).filter((op) => !NOT_A_SOURCE.has(lastPart(op))).length
}

test('every single-id provider comparison outside the registry is on the allow-list, counted exactly per file (2.0 §3 A2)', () => {
  const found = new Map<string, string[]>()
  const notSource = new Set<string>()
  for (const file of srcFiles(join(ROOT, 'src'))) {
    const rel = file.slice(ROOT.length + 1).split(sep).join('/')
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      for (const op of comparedOperands(line)) {
        if (NOT_A_SOURCE.has(lastPart(op))) { notSource.add(lastPart(op)); continue }
        const list = found.get(rel) ?? []
        list.push(`${rel}:${i + 1}: ${line.trim()}`)
        found.set(rel, list)
      }
    })
  }
  const allowed = new Map(SINGLE_ID_ALLOWED.map(([file, count]) => [file, count]))
  const problems: string[] = []
  for (const [file, sites] of found) {
    const may = allowed.get(file) ?? 0
    if (sites.length !== may) problems.push(`${file}: ${sites.length} comparison(s), the allow-list says ${may}:\n  ${sites.join('\n  ')}`)
  }
  for (const [file, count] of allowed) {
    if (!found.has(file)) problems.push(`${file}: on the allow-list with ${count}, but no comparison is left — remove the entry`)
  }
  assert.deepEqual(problems, [], `ask the adapter (a capability or a registry table), never the provider's id:\n${problems.join('\n')}`)
  // The list's own hygiene: one entry per file, a count above zero, a reason that names a feature.
  assert.equal(new Set(SINGLE_ID_ALLOWED.map(([f]) => f)).size, SINGLE_ID_ALLOWED.length)
  for (const [file, count, reason] of SINGLE_ID_ALLOWED) {
    assert.ok(Number.isInteger(count) && count > 0, file)
    assert.ok(reason.trim().length > 20, `${file}: the reason is the feature`)
  }
  // 2.0 P2's measure: 37 comparisons on 35 lines — the 42 lines of the spec's count less the seven
  // copies of the cache rule A1 moved into the registry (agg.ts, statusText.ts ×2, stats.ts ×2, prices.ts ×2).
  assert.equal(SINGLE_ID_ALLOWED.reduce((n, [, c]) => n + c, 0), 37)
  // Every operand the rule lets pass is still met, so no exception outlives its reason.
  assert.deepEqual([...notSource].sort(), [...NOT_A_SOURCE.keys()].sort())
})

test('the single-id rule would still catch a relapse, and only a provider comparison (2.0 §3 A2 rule 3)', () => {
  // Caught: any operand, either operator, any quotes, either side — and Gemini's id before its adapter exists.
  assert.equal(sourceComparisons("  if (src === 'codex') return"), 1)
  assert.equal(sourceComparisons('  return s !== "claude"'), 1)
  assert.equal(sourceComparisons('  const g = x === `gemini`'), 1)
  assert.equal(sourceComparisons("  if ('claude' === q.source) {"), 1)
  assert.equal(sourceComparisons("  return rootOf(file)?.source === 'claude' && rootOf(journal)?.source === 'claude' ? file : null"), 2)
  assert.equal(sourceComparisons("  .filter((q) => q.source === 'claude')"), 1)
  assert.equal(sourceComparisons("  if (q.source === 'codex') {"), 1)
  // Not caught: the terminal kind, a shell, a rate-limit id, a model name's parts — and a comment line.
  assert.equal(sourceComparisons("  if (target.kind === 'codex') return refuse('codex')"), 0)
  assert.equal(sourceComparisons("  } else if (shell === 'claude' || shell === 'codex') {"), 0)
  assert.equal(sourceComparisons("    label: s.limitId === 'codex' ? label : `${display} ${label}`,"), 0)
  assert.equal(sourceComparisons("  if (parts[0] !== 'claude') return null"), 0)
  assert.equal(sourceComparisons("  .find((p) => p !== '' && p !== 'claude' && !/^\\d/.test(p))"), 0)
  assert.equal(sourceComparisons("  // if (src === 'codex') was the old way"), 0)
  assert.equal(sourceComparisons("   * `source === 'claude'` branches in a doc comment"), 0)
  // Not a comparison at all: a value, a case label, an array of ids (the pair test's business).
  assert.equal(sourceComparisons("  const s: Source = 'claude'"), 0)
  assert.equal(sourceComparisons("    case 'codex': return t('x')"), 0)
  assert.equal(sourceComparisons("  providers: ['claude', 'codex'],"), 0)
})

test('the usage page URLs live only in the registry', () => {
  const offenders: string[] = []
  for (const file of srcFiles(join(ROOT, 'src'))) {
    const code = readFileSync(file, 'utf8')
    for (const a of ADAPTERS) if (code.includes(a.usagePageUrl)) offenders.push(`${file.slice(ROOT.length + 1)}: ${a.id}`)
  }
  assert.deepEqual(offenders, [])
})
