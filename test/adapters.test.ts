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
  ADAPTERS, CacheRule, LABEL, PROVIDER_NAME, QUOTA_SOURCES, SOURCES, SOURCE_TITLE, USAGE_PAGE, adapterFor, cacheHitParts,
  cacheRuleOf, freshInput as registryFreshInput, isKnownSource, maybeAdapterFor, pollQuota, sourceHasAgentTree,
  sourceHasPromptCache, tableOf,
} from '../src/adapters'
import { billable } from '../src/agg'
import { costOfBucket } from '../src/prices'
import { cacheHitParts as statsCacheHitParts, freshInput, SOURCE_TITLE as STATS_TITLE } from '../src/stats'
import { compositionLine, problemView, USAGE_PAGE as STATUS_USAGE_PAGE } from '../src/statusText'
import { makeConfig } from './fixtures/viewFixtures'
import { emptyBucket } from '../src/types'
import type { Source } from '../src/types'

const ROOT = join(__dirname, '..')

// 2.0 P5 (pinned and changed: Gemini CLI is the third provider — §3 B1).
test('SOURCES is the registry, in registry order', () => {
  assert.deepEqual(SOURCES, ADAPTERS.map((a) => a.id))
  assert.deepEqual(SOURCES, ['claude', 'codex', 'gemini'])
  for (const s of SOURCES) assert.equal(adapterFor(s).id, s)
  // No duplicate ids: two adapters answering to one source would make `adapterFor` a coin toss.
  assert.equal(new Set(SOURCES).size, SOURCES.length)
})

// 2.0 P3 (pinned and changed: the usage page may be null — §3 B8's type; a quota source list only where the provider has a quota).
test('every adapter names itself completely', () => {
  for (const a of ADAPTERS) {
    for (const [field, value] of [
      ['title', a.title], ['name', a.name], ['shortLabel', a.shortLabel],
    ] as Array<[string, string]>) {
      assert.equal(typeof value, 'string', `${a.id}.${field}`)
      assert.ok(value.trim().length > 0, `${a.id}.${field} is empty`)
    }
    // A usage page is a https URL, or null where there is none this extension may open (§0: no new host).
    assert.ok(a.usagePageUrl === null || a.usagePageUrl.startsWith('https://'), `${a.id}: ${a.usagePageUrl}`)
    assert.equal(a.quotaSourceIds.length > 0, a.quota, `${a.id}: quota sources exactly when it has a quota`)
    assert.equal(new Set(a.quotaSourceIds).size, a.quotaSourceIds.length, `${a.id} repeats a quota source`)
  }
  // Two providers must not share a title or a prefix — the status bar would be unreadable.
  assert.equal(new Set(ADAPTERS.map((a) => a.title)).size, ADAPTERS.length)
  assert.equal(new Set(ADAPTERS.map((a) => a.shortLabel)).size, ADAPTERS.length)
  const pages = ADAPTERS.map((a) => a.usagePageUrl).filter((u) => u !== null)
  assert.equal(new Set(pages).size, pages.length)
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

// 2.0 P5 (pinned and changed: Gemini CLI's title, its name in prose and its bar prefix — §2.2).
test('the titles and labels the views print are the ones users know', () => {
  assert.deepEqual(SOURCE_TITLE, { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI' })
  assert.deepEqual(PROVIDER_NAME, { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' })
  assert.deepEqual(LABEL, { claude: 'CC', codex: 'CDX', gemini: 'GEM' })
  // 2.0 §3 B8: no usage page for Gemini CLI — §0 allows no new host.
  assert.equal(USAGE_PAGE.gemini, null)
})

// 2.0 P3 (pinned and changed: matches takes the path beside the name — §3 A3 rule 7; Claude and Codex read the name alone).
test('the file predicates belong to the adapter that reads them', () => {
  const claude = adapterFor('claude')
  const codex = adapterFor('codex')
  const at = (name: string): string => join('/virtual', 'root', 'x', name)
  assert.equal(claude.matches('sess-0001.jsonl', at('sess-0001.jsonl')), true)
  assert.equal(claude.matches('sess-0001.json', at('sess-0001.json')), false)
  assert.equal(codex.matches('rollout-2026-03-10T09-00-00-abc.jsonl', at('rollout-2026-03-10T09-00-00-abc.jsonl')), true)
  assert.equal(codex.matches('notes.jsonl', at('notes.jsonl')), false)
  assert.equal(claude.isSub(join('r', 'sess', 'subagents', 'a.jsonl')), true)
  assert.equal(claude.isSub(join('r', 'sess.jsonl')), false)
  // Codex has no subagent transcripts at all — the answer is "no", never "unknown".
  assert.equal(codex.isSub(join('r', 'sess', 'subagents', 'a.jsonl')), false)
})

test('Gemini CLI\'s predicate takes its chat recordings and nothing else below tmp/ (2.0 §3 B1 rules 1, 4 and 5, code fact 11)', () => {
  const gemini = adapterFor('gemini')
  const root = join('/virtual', 'home', '.gemini', 'tmp')
  const take = (...rel: string[]): boolean => { const f = join(root, ...rel); return gemini.matches(rel[rel.length - 1], f) }
  // A main session's recording, a collision-indexed one (the writer at main), a subagent's below its parent's id.
  assert.equal(take('my-app', 'chats', 'session-2026-09-30T12-00-0a1b2c3d.jsonl'), true)
  assert.equal(take('my-app', 'chats', 'session-2026-09-30T12-00-1-0a1b2c3d.jsonl'), true)
  assert.equal(take('9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', 'chats', 'session-x.jsonl'), true)
  assert.equal(take('my-app', 'chats', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002.jsonl'), true)
  // Everything else that lies below tmp/<id>/ — and the writer's own leftovers, the legacy format, a deeper file.
  for (const rel of [
    ['my-app', 'logs.json'], ['my-app', 'shell_history'], ['my-app', '.project_root'],
    ['my-app', 'checkpoints', 'x.jsonl'], ['my-app', 'logs', 'x.jsonl'], ['my-app', 'memory', 'x.jsonl'],
    ['my-app', '00000000-0000-4000-8000-000000000001', 'plans', 'x.jsonl'],
    ['my-app', 'chats', 'session-x.jsonl.unreadable-1759312345678'], ['my-app', 'chats', 'session-x.jsonl.tmp-4242'],
    ['my-app', 'chats', 'session-2026-01-30T12-00-0a1b2c3d.json'],
    ['my-app', 'chats', 'a', 'b', 'x.jsonl'], ['chats', 'x.jsonl'], ['x.jsonl'],
  ]) assert.equal(take(...rel), false, rel.join('/'))
  // Main or subagent by the path (§3 B1 rule 4) — the header's `kind` is not asked.
  assert.equal(gemini.isSub(join(root, 'my-app', 'chats', 'session-x.jsonl')), false)
  assert.equal(gemini.isSub(join(root, 'my-app', 'chats', 'parent-id', 'child.jsonl')), true)
})

// 2.0 P5 (pinned and changed: Gemini's root is the `tmp/` below the named `.gemini` directory — §0a.7, §7a Q19).
test('roots come from the adapter and honour an explicit directory', () => {
  const dirs = [join('/virtual', 'home')]
  // The adapter resolves the directory, and `resolve` is what puts the drive letter in front
  // of a root-relative path on Windows (`D:\\virtual\\home`); `join` alone does not, which is
  // why this expectation is resolved the same way rather than joined.
  assert.deepEqual(adapterFor('claude').roots(dirs), [resolve(join('/virtual', 'home', 'projects'))])
  // 2.1.3 F5 (review R1-2, pinned and changed: archived_sessions/ only when it exists).
  assert.deepEqual(adapterFor('codex').roots(dirs), [resolve(join('/virtual', 'home', 'sessions')), resolve(join('/virtual', 'home', 'archived_sessions'))])
  assert.deepEqual(adapterFor('gemini').roots(dirs), [join(resolve(join('/virtual', 'home')), 'tmp')])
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
  // 2.1.3 F1 (review R5-2, pinned and changed: five fields — Codex's rule counts its writes inside the input too, and
  // bills them).
  const saved = {
    cacheReadsInInput: a.cacheReadsInInput, cacheWritesInInput: a.cacheWritesInInput, billsCacheWrite: a.billsCacheWrite,
    billsServerTools: a.billsServerTools, cacheNote: a.cacheNote,
  }
  const third: typeof saved = {
    cacheReadsInInput: true, cacheWritesInInput: true, billsCacheWrite: true, billsServerTools: false,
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
  // 2.1.3 F1 (review R5-2, pinned and changed: Codex counts its cache writes inside the input and bills them).
  const pickRule = (r: CacheRule): CacheRule => ({
    cacheReadsInInput: r.cacheReadsInInput, cacheWritesInInput: r.cacheWritesInInput, billsCacheWrite: r.billsCacheWrite,
    billsServerTools: r.billsServerTools,
  })
  assert.deepEqual(pickRule(cacheRuleOf('claude')), { cacheReadsInInput: false, cacheWritesInInput: false, billsCacheWrite: true, billsServerTools: true })
  assert.deepEqual(pickRule(cacheRuleOf('codex')), { cacheReadsInInput: true, cacheWritesInInput: true, billsCacheWrite: true, billsServerTools: false })
  assert.deepEqual(pickRule(cacheRuleOf('gemini')), { cacheReadsInInput: true, cacheWritesInInput: false, billsCacheWrite: false, billsServerTools: false })
  for (const a of ADAPTERS) assert.equal(cacheRuleOf(a.id), a)

  // A Codex-shaped bucket — cache reads and (2.1.3) cache writes inside the input, a stray web-search counter the
  // provider does not bill — and the same bucket under a provider whose rule is Codex's and whose id is not: all four
  // call sites give it Codex's figures.
  const shape = {
    input: 9000, cacheRead: 6000, cacheWrite: 1200, cacheWrite1h: 200, output: 3000, reasoning: 800, webSearch: 7, requests: 2,
  }
  const asCodex = { ...emptyBucket('codex', 'gpt-5.3-codex', false, 'standard', 'd', null, '2026-09-02'), ...shape }
  const expected = {
    fresh: freshInput(asCodex), billable: billable(asCodex), hit: cacheHitParts(asCodex),
    line: compositionLine(asCodex, 'codex'), cost: costOfBucket(asCodex),
  }
  // Codex's own figures first, so the comparison below is against known numbers.
  // 2.1.3 F1 (review R5-2, pinned and changed: the 1200 written tokens are a part of the input, counted once, as writes).
  assert.equal(expected.fresh, 9000 - 6000 - 1200)
  assert.equal(expected.billable, 1800 + 1200 + 3000)
  assert.deepEqual(expected.hit, { num: 6000, den: 9000 })
  assert.ok(expected.line.includes('fresh 1.8K ') && expected.line.includes('cache hit 67 %'), expected.line)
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
  for (const s of ['copilot', '', 'Claude', 'claude ', 'Gemini']) {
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
  // 2.0 P5 (pinned and changed: Gemini is known now — the stranger is another id).
  const alien = { ...emptyBucket('copilot' as Source, 'copilot-9', false, 'standard', 'h', 0, '2026-03-10'), input: 100, cacheRead: 40 }
  assert.equal(freshInput(alien), 100)
})

test('readQuota reaches the real reader and states an absence rather than inventing one', () => {
  const inputs = {
    order: { claude: [], codex: [] }, polled: {}, transcript: () => [],
    mirrorFile: join('/virtual', 'missing-mirror.json'),
    claudeJsonFile: join('/virtual', 'missing.json'),
    cacheFiles: { claude: join('/virtual', 'missing-claude.json'), codex: join('/virtual', 'missing-codex.json') },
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
  // 2.0 P5 (pinned and changed: a provider without a quota has no setting here — Gemini's row is absent, its list empty).
  const keys: Partial<Record<Source, string>> = {
    claude: 'tokenPace.claudeQuotaSources',
    codex: 'tokenPace.codexQuotaSources',
  }
  for (const a of ADAPTERS) {
    const key = keys[a.id]
    if (key === undefined) {
      assert.deepEqual([...a.quotaSourceIds], [], `${a.id}: no quota source setting, no quota source`)
      assert.equal(a.quota, false, a.id)
      continue
    }
    assert.deepEqual([...a.quotaSourceIds], enumOf(key), a.id)
  }
  assert.equal(Object.keys(props).some((k) => /gemini.*QuotaSources/i.test(k)), false)
})

/**
 * Every `.ts` file the extension ships, so the scan below cannot miss a new module. The registry's folder is skipped
 * unless `withRegistry` asks for it: the name-spelling and URL tests must skip it (the names and URLs live there), the
 * comparison count walks it (2.1 fix pass after Review 2 (F1)).
 */
function srcFiles(dir: string, withRegistry = false): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    // The registry is the one place a provider may be spelled out.
    if (e.isDirectory()) { if (withRegistry || e.name !== 'adapters') out.push(...srcFiles(p, withRegistry)) } else if (e.name.endsWith('.ts')) out.push(p)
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
const QUOTE = String.raw`['"` + '`' + String.raw`]`
const IDS = `(?:${COMPARED_IDS.join('|')})`
/**
 * 2.0 §3 A2's comparison, either side — and since 2.0 P5 (Review 1 F3) the three other forms that ask for one provider by
 * its id: a `case '<id>':` label (a switch over the id), `.includes('<id>')` (a provider list asked for one member) and
 * `adapterFor('<id>')` (one provider's adapter by name). Groups 1 and 4 are the comparison's operand; the other forms
 * stand for themselves (group 5).
 */
const SINGLE_ID_RE = new RegExp(
  String.raw`(${OPERAND})\s*[=!]==\s*(${QUOTE})${IDS}\2`
  + String.raw`|(${QUOTE})${IDS}\3\s*[=!]==\s*(${OPERAND})`
  + String.raw`|(\bcase(?=\s*${QUOTE}${IDS}${QUOTE}\s*:)|\.includes(?=\(\s*${QUOTE}${IDS}${QUOTE}\s*\))|(?<![\w$])adapterFor(?=\(\s*${QUOTE}${IDS}${QUOTE}\s*\)))`,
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
  // 2.0 P5: Gemini CLI writes `type: 'gemini'` on a model response — a record's kind, not a provider.
  ['type', 'Gemini CLI\'s message record kind (agg.ts geminiMessage): the CLI writes `gemini` for a model response, beside `user`, `info`, `error`, `warning`'],
])

/**
 * 2.0 §3 A2: every comparison of a provider id outside the registry, by file — the count exact, and
 * the reason naming the feature the comparison answers for. **This list was P3's work list** (§3 A3):
 * 2.0 P2 left 37 comparisons on 35 lines in 12 files; P3 moved 35 of them into the registry — a record
 * of the registry (the quota orders, the cache files, the per-provider tables of the quota manager), the
 * adapter's poller and its facts (`poll`, `pollVia`, `fingerprintHint`, `requestsAreEvents`), the scope as
 * `'both' | Source`, and the Claude-only features asked by capability (`hasPromptCache`, `hasAgentTree`).
 * What is left is a reader's own function, not a choice among providers — each with its reason. At
 * 2.0 P3's commit (2.0 P3 (pinned and changed: the list and its sum, 37 → 2)).
 */
const SINGLE_ID_ALLOWED: ReadonlyArray<readonly [file: string, count: number, reason: string]> = [
  // 2.0 P5 (Review 1 F3): the forms the rule sees since — `case '<id>':`, `.includes('<id>')`, `adapterFor('<id>')`.
  ['src/discover.ts', 4, 'the named predicates of one provider\'s files (:132 agentTranscriptsOf — the agent transcripts of a Claude session, called only through activeAgentSessions, which asks hasAgentTree; :159–162 isClaudeTranscript, isCodexRollout, isClaudeSubagent — the diagnostics\' and the tests\' names for one adapter\'s matches and isSub): each asks the adapter of the provider it is named after, never chooses among providers'],
  ['src/promptSend.ts', 1, 'the Prompts library\'s refusal reason (:177 promptBlockText — a switch over PromptSendBlock, whose `codex` member is the terminal\'s kind, a terminal running Codex, not a provider whose usage is counted)'],
  ['src/agg.ts', 1, 'Claude\'s own reader\'s placement of a transcript (:490 claudePlacement, called by the Claude reader alone — its lines, its agents\' sidecars, its workflow journals): the project directory is the segment below a Claude Code root — Claude\'s layout, not a choice among providers'],
  ['src/viewModel.ts', 1, 'the Codex card\'s last-turn cache line (:1917 cacheParts — codexCacheText of the Codex reader\'s own codexLastTurn record; the prompt-cache block beside it asks hasPromptCache)'],
]

function isCommentLine(line: string): boolean {
  const t = line.trimStart()
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')
}

/** The operands of the single-id comparisons on one line of code; none on a comment line. */
function comparedOperands(line: string): string[] {
  if (isCommentLine(line)) return []
  const out: string[] = []
  for (const m of line.matchAll(SINGLE_ID_RE)) out.push((m[1] ?? m[4] ?? m[5]).replace(/^[(!.]+/, ''))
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

test('every single-id provider comparison outside the registry is on the allow-list, counted exactly per file (2.0 §3 A2) — 2.1 fix pass after Review 2 (F1): the registry\'s own folder walked by the comparison count — none there', () => {
  const found = new Map<string, string[]>()
  const notSource = new Set<string>()
  // 2.1 fix pass after Review 2 (F1): the registry's own folder walked by the comparison count — none there. A free
  // function of the registry (hasStatusLineSource, sourceHasPromptCache, …) asks a field of its adapter, never the id;
  // src/adapters/index.ts has no row, so its allow-list is 0 and one comparison there fails with its line.
  for (const file of srcFiles(join(ROOT, 'src'), true)) {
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
  // 2.0 P2's measure was 37 comparisons on 35 lines (the spec's 42 less the seven copies of the cache rule A1
  // moved); 2.0 P3 moved 35 more into the registry — 2 are left, each a reader's own (2.0 P3 (pinned and changed: 37 → 2)).
  // 2.0 P5 (pinned and changed: 2 → 7 — Review 1 F3's three forms find discover.ts's four named predicates and
  // promptSend.ts's refusal reason, each listed with its reason; no Source comparison is new).
  assert.equal(SINGLE_ID_ALLOWED.reduce((n, [, c]) => n + c, 0), 7)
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
  // Not caught: the terminal kind, a shell, a rate-limit id, a model name's parts, a Gemini record's kind — and a comment line.
  assert.equal(sourceComparisons("    if (d.type !== 'gemini') return false"), 0)
  assert.equal(sourceComparisons("  if (target.kind === 'codex') return refuse('codex')"), 0)
  assert.equal(sourceComparisons("  } else if (shell === 'claude' || shell === 'codex') {"), 0)
  assert.equal(sourceComparisons("    label: s.limitId === 'codex' ? label : `${display} ${label}`,"), 0)
  assert.equal(sourceComparisons("  if (parts[0] !== 'claude') return null"), 0)
  assert.equal(sourceComparisons("  .find((p) => p !== '' && p !== 'claude' && !/^\\d/.test(p))"), 0)
  assert.equal(sourceComparisons("  // if (src === 'codex') was the old way"), 0)
  assert.equal(sourceComparisons("   * `source === 'claude'` branches in a doc comment"), 0)
  // 2.0 P5 (pinned and changed: a case label of an id is caught — Review 1 F3 — and so are `.includes('<id>')` and
  // `adapterFor('<id>')`; a value, another case label and an array of ids (the pair test's business) are not).
  assert.equal(sourceComparisons("    case 'codex': return t('x')"), 1)
  assert.equal(sourceComparisons("    case \"gemini\" : {"), 1)
  assert.equal(sourceComparisons("  if (shown.includes('claude')) return"), 1)
  assert.equal(sourceComparisons("  const ok = SOURCES.includes(`gemini`)"), 1)
  assert.equal(sourceComparisons("  const a = adapterFor('claude').matches"), 1)
  assert.equal(sourceComparisons("  const s: Source = 'claude'"), 0)
  assert.equal(sourceComparisons("    case 'restricted': return t('x')"), 0)
  assert.equal(sourceComparisons("  if (name.includes('claude-')) return"), 0)
  assert.equal(sourceComparisons("  const a = maybeAdapterFor(source)"), 0)
  assert.equal(sourceComparisons("  providers: ['claude', 'codex'],"), 0)
})

test('the usage page URLs live only in the registry', () => {
  const offenders: string[] = []
  for (const file of srcFiles(join(ROOT, 'src'))) {
    const code = readFileSync(file, 'utf8')
    for (const a of ADAPTERS) if (a.usagePageUrl !== null && code.includes(a.usagePageUrl)) offenders.push(`${file.slice(ROOT.length + 1)}: ${a.id}`)
  }
  assert.deepEqual(offenders, [])
})

// ---------------------------------------------------------------------------
// 2.0 §3 A3: the pairs de-paired — capabilities, the quota providers, the derived roots
// ---------------------------------------------------------------------------

test('every adapter states its capabilities, and the Claude-only features are Claude\'s by capability (2.0 §3 A3 rules 2, 3, 8, 11)', () => {
  for (const a of ADAPTERS) {
    for (const field of ['quota', 'requestsAreEvents', 'hasPromptCache', 'hasAgentTree'] as const) {
      assert.equal(typeof a[field], 'boolean', `${a.id}.${field}`)
    }
    assert.ok(a.pollVia === null || a.pollVia === 'endpoint' || a.pollVia === 'appServer', `${a.id}.pollVia`)
    // A poller exactly where our own fetch has a way to the quota, and only for a provider with a quota.
    assert.equal(typeof a.poll === 'function', a.pollVia !== null, `${a.id}: a poller exactly with a pollVia`)
    if (!a.quota) assert.equal(a.poll, undefined, `${a.id}: no quota, no poll`)
    assert.equal(typeof a.fingerprintHint, 'function', `${a.id}.fingerprintHint`)
  }
  // 2.0 P5 (pinned and changed: Gemini CLI — no quota, no fetch, a request per response, neither Claude-only feature).
  assert.deepEqual(
    ADAPTERS.map((a) => [a.id, a.quota, a.pollVia, a.requestsAreEvents, a.hasPromptCache, a.hasAgentTree]),
    [
      ['claude', true, 'endpoint', false, true, true], ['codex', true, 'appServer', true, false, false],
      ['gemini', false, null, false, false, false],
    ],
  )
  // The guards for an id read off disk: a known id answers by its adapter, anything else has neither feature.
  for (const s of SOURCES) {
    assert.equal(sourceHasAgentTree(s), adapterFor(s).hasAgentTree, s)
    assert.equal(sourceHasPromptCache(s), adapterFor(s).hasPromptCache, s)
  }
  for (const v of ['toString', 'copilot', '', 1, null, undefined]) {
    assert.equal(sourceHasAgentTree(v), false, String(v))
    assert.equal(sourceHasPromptCache(v), false, String(v))
  }
})

test('the quota providers are the registry\'s providers with a quota, in its order — the loops that poll, read, persist or alert iterate them, never SOURCES (2.0 §3 A3 rules 3 and 12)', () => {
  assert.deepEqual(QUOTA_SOURCES, SOURCES.filter((s) => adapterFor(s).quota))
  assert.deepEqual(QUOTA_SOURCES, ['claude', 'codex'])
  // The source scan that holds the rule until a provider without a quota exists (P7 holds it with Gemini):
  // no plain SOURCES in the quota modules, and the quota manager's loops are exactly these functions'.
  for (const file of ['src/quotaManager.ts', 'src/quotaSources.ts', 'src/alerts.ts']) {
    const code = withoutCommentLines(readFileSync(join(ROOT, file), 'utf8'))
    assert.deepEqual(code.match(/(?<![\w$])SOURCES(?![\w$])/g) ?? [], [], `${file} names SOURCES — a quota loop iterates QUOTA_SOURCES`)
  }
  const manager = readFileSync(join(ROOT, 'src', 'quotaManager.ts'), 'utf8').split('\n')
  const loops: string[] = []
  manager.forEach((line, i) => {
    if (!/for \(const src of QUOTA_SOURCES\)/.test(line)) return
    // The enclosing method: the nearest line above at two spaces of indentation that opens one.
    for (let j = i; j >= 0; j--) {
      const m = /^ {2}(?:private |async |static )*(\w+)\(.*\{\s*$/.exec(manager[j])
      if (m) { loops.push(m[1]); break }
    }
  })
  // 2.1.1 audit A2-1 (pinned and changed): reloadShared, a follower's read of quota.json, iterates the same providers.
  // 2.1.3 (pinned and changed, R7-4): setOptions moves each provider's next fetch to a changed interval.
  assert.deepEqual(loops, ['setOptions', 'current', 'forcePoll', 'logHeld', 'runPolls', 'persist', 'restore', 'reloadShared'])
  // The poll dispatch asks the adapter: no poller, no fetch.
  assert.equal(typeof pollQuota, 'function')
})

test('a provider without a poller of its own is never polled, whatever its id (2.0 §3 A3 rule 2)', async () => {
  const codex = adapterFor('codex')
  const saved = codex.poll
  try {
    codex.poll = undefined
    await assert.rejects(pollQuota('codex', 0, {} as never), /no poller/)
  } finally {
    codex.poll = saved
  }
  assert.equal(adapterFor('codex').poll, saved)
})

test('the problem view\'s advice follows how the fetch reaches the quota, not the provider\'s id (2.0 §3 A3 rule 8)', () => {
  const state = (source: Source, kind: 'noToken' | 'noBinary') => ({
    source, ok: false, fetchedAt: null, planType: null, windows: [], problem: 'x', problemKind: kind,
  })
  const cfg = makeConfig({})
  // 2.0 P5 (pinned and changed: the providers with a quota — Gemini CLI has no fetch and no problem view of its own).
  const before = QUOTA_SOURCES.map((s) => [problemView(state(s, 'noToken'), cfg, 0).check, problemView(state(s, 'noBinary'), cfg, 0).message])
  assert.match(String(before[0][0]), /sign in to Claude Code/)
  assert.match(String(before[1][0]), /codex login/)
  assert.deepEqual(before.map((b) => b[1]), ['no binary', 'no codex'])
  // Claude's adapter, for one call, reached its quota through a CLI's app-server: the advice is the CLI's.
  const claude = adapterFor('claude')
  const saved = claude.pollVia
  try {
    claude.pollVia = 'appServer'
    assert.equal(problemView(state('claude', 'noToken'), cfg, 0).check, before[1][0])
    assert.equal(problemView(state('claude', 'noBinary'), cfg, 0).message, 'no codex')
  } finally {
    claude.pollVia = saved
  }
})

test('the per-provider roots and quota files are derived for their named callers alone — every other caller iterates the registry (2.0 §3 A3 rules 5 and 7)', () => {
  // CLAUDE_ROOTS and its three siblings: discover.ts defines them, extension.ts's claudeDir reads Claude's
  // (credentials and settings.json follow the root). A watcher, a view or a log over the pair is the old
  // two-way list — the registry's allRoots() and rootsFor() are the doors.
  const DERIVED = /(?<![\w$])(?:CLAUDE_ROOTS|CODEX_ROOTS|CLAUDE_ROOT|CODEX_ROOT|CLAUDE_QUOTA_FILE|CODEX_QUOTA_FILE)(?![\w$])/g
  const found: string[] = []
  for (const file of srcFiles(join(ROOT, 'src'))) {
    const rel = file.slice(ROOT.length + 1).split(sep).join('/')
    if (rel === 'src/discover.ts') continue
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (isCommentLine(line)) continue
      for (const m of line.matchAll(DERIVED)) found.push(`${rel}:${m[0]}`)
    }
  }
  assert.deepEqual(found.sort(), ['src/extension.ts:CLAUDE_ROOTS', 'src/extension.ts:CLAUDE_ROOTS', 'src/extension.ts:CLAUDE_ROOTS'])
})

test('the transcript watchers watch every provider\'s roots and let an event through only for a file its adapter takes (2.0 P5, Review 1 F2 — §3 A3 rule 7)', () => {
  // Pinned on the source, as the watcher is a closure of the activation: its root list is allRoots() — every provider's
  // in registry order, Gemini's `tmp/` among them — and each event asks discover's transcriptSourceOf (below a root AND
  // the adapter's matches(name, file)) before it is scheduled; a suffix test of its own would let in every `.jsonl`
  // below `~/.gemini/tmp` (checkpoints, memory, a subagent's plans) that the walk refuses.
  const code = readFileSync(join(ROOT, 'src', 'extension.ts'), 'utf8')
  const start = code.indexOf('function watchTranscripts(): void {')
  assert.ok(start > 0, 'watchTranscripts is where the watchers are made')
  const body = code.slice(start, code.indexOf('\n  }\n', start))
  assert.match(body, /for \(const root of allRoots\(\)\) \{/)
  const filter = body.indexOf('if (transcriptSourceOf(file) === null) return')
  const schedule = body.indexOf('scheduleIngest(file)')
  assert.ok(filter > 0 && schedule > filter, 'the event is filtered by transcriptSourceOf before it is scheduled')
  assert.equal(/endsWith\(\s*['"`]\.jsonl/.test(body), false, 'no suffix test of its own')
  assert.equal((body.match(/fs\.watch\(/g) ?? []).length, 1)
})
