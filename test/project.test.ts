// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 1.14 P4 (§3 A1, §0a.1–§0a.3): what a project is — the key per folder, the same in Claude Code and Codex, the
 * folder's name only under basename and held to §0's alphabet, and what every view prints for a key.
 */

import { strict as assert } from 'node:assert'
import { after, test } from 'node:test'
import * as fs from 'fs'
import * as path from 'path'
import { Aggregator, IngestContext, buildRekeyMap, claudePlacement } from '../src/agg'
import { configureRoots } from '../src/discover'
import {
  OTHER_PROJECTS, PROJECT_CAP, PROJECT_KEY_RE, PROJECT_NAME_MAX_CHARS, UNATTRIBUTED, claudeProjectSegment, cleanProjectName, foldedKeyPair,
  isProjectKey, keyCaseFolds, keySlug, preferCasedName, projectKeyOf, projectLabel, rekeyed, setKeyCase, slugOf,
} from '../src/project'
import { scan } from '../src/scan'
import { Cursor, Snapshot } from '../src/types'
import { CLAUDE_ROOT, claudeLine, codexMeta, codexTaskStarted, codexTokenCount, codexTurnContext, ctxFor, tmpDir } from './fixtures/helpers'

/** 2.1 §3 A3: the fold is module state, like the roots — whatever a test sets, the next test must not inherit. */
after(() => { setKeyCase(); configureRoots() })

const T0 = Date.UTC(2026, 8, 29, 9, 15, 0)
const SALT = 'salt-1'

test('slugOf is Claude Code\'s directory rule: every character outside [A-Za-z0-9] becomes -', () => {
  const table: Array<[string, string]> = [
    ['/home/alice/work/app', '-home-alice-work-app'],
    // A folder below a dot directory whose path holds a slug of its own: the dot a dash too, so '/.' and '/-' each become
    // a double dash. 1.15 P1 (§3 C4, pinned and changed: the two rows named a real machine's folders — a user's home
    // below /home and a folder below its ~/.claude, read 2026-09-29): the same two cases on a neutral path.
    ['/home/alice/.config/tool/projects/-home-alice-work-app/notes/vsc-ws',
      '-home-alice--config-tool-projects--home-alice-work-app-notes-vsc-ws'],
    ['C:\\Users\\u\\proj', 'C--Users-u-proj'],
    ['/home/u/Büro', '-home-u-B-ro'],
    ['/home/u/token-pace', '-home-u-token-pace'],
  ]
  for (const [dir, slug] of table) assert.equal(slugOf(dir), slug, dir)
})

test('projectKeyOf: twelve hex digits of the tagged hash of salt and folder — pinned, and each part changes it', () => {
  const key = projectKeyOf(SALT, '-home-tester-proj-alpha')
  // sha256("tp-project-1\0salt-1\0-home-tester-proj-alpha"): the domain tag and the order of the parts are held.
  assert.equal(key, '11ab00fe63c3')
  assert.match(key, PROJECT_KEY_RE)
  assert.notEqual(key, 'e1bb15975e68', 'the key without its domain tag (1.0–1.13\'s salt + path)')
  assert.notEqual(projectKeyOf('salt-2', '-home-tester-proj-alpha'), key, 'another salt, another key')
  assert.notEqual(projectKeyOf(SALT, '-home-tester-proj-beta'), key, 'another folder, another key')
  assert.equal(projectKeyOf('', '-home-tester-proj-alpha'), UNATTRIBUTED)
  assert.equal(projectKeyOf(SALT, ''), UNATTRIBUTED)
  for (let i = 0; i < 50; i++) assert.match(projectKeyOf(`s${i}`, `-f${i}`), /^[0-9a-f]{12}$/)
  assert.equal(isProjectKey(key), true)
  assert.equal(isProjectKey(''), true)
  assert.equal(isProjectKey(OTHER_PROJECTS), true)
  for (const bad of ['0123456789abc', 'ABCDEF012345', 'proj-alpha', 'p:0123456789ab', ' 0123456789ab', null, 12]) {
    assert.equal(isProjectKey(bad), false, String(bad))
  }
  assert.equal(PROJECT_CAP, 200)
})

test('cleanProjectName holds a folder\'s name to §0\'s alphabet: _ per character, runs folded, 64 at most', () => {
  const table: Array<[unknown, string | null]> = [
    ['token-pace', 'token-pace'],
    ['Büro-App', 'B_ro-App'],
    ['Mein Projekt', 'Mein_Projekt'],
    ['a…b', 'a_b'],
    ['x\u202ey', 'x_y'],
    ['<b>bold</b>', '_b_bold_b_'],
    ['v1.2@host:9', 'v1.2@host:9'],
    ['a  __  b', 'a_b'],
    // A character outside the BMP is one character, one '_'.
    ['app😀x', 'app_x'],
    // NFC first: a decomposed ü is one character too.
    ['Bu\u0308ro', 'B_ro'],
    ['', null],
    ['日本語', null],
    ['___', null],
    [42, null],
    [null, null],
  ]
  for (const [input, want] of table) assert.equal(cleanProjectName(input), want, JSON.stringify(input))
  const long = 'x'.repeat(90)
  assert.equal(cleanProjectName(long), 'x'.repeat(PROJECT_NAME_MAX_CHARS))
  assert.equal(PROJECT_NAME_MAX_CHARS, 64)
})

test('projectLabel: the name under basename when the table has one, else p: and the key; the two words of their own', () => {
  const key = projectKeyOf(SALT, '-home-u-token-pace')
  const labels = { [key]: { lastTs: T0, name: 'token-pace' }, '0123456789ab': { lastTs: T0 } }
  assert.equal(projectLabel(key, labels, true), 'token-pace')
  assert.equal(projectLabel(key, labels, false), `p:${key}`)
  assert.equal(projectLabel('0123456789ab', labels, true), 'p:0123456789ab')
  assert.equal(projectLabel('fedcba987654', labels, true), 'p:fedcba987654')
  assert.equal(projectLabel(UNATTRIBUTED, labels, true), '(no project)')
  assert.equal(projectLabel(OTHER_PROJECTS, labels, true), 'other projects')
  // An inherited property is no label.
  assert.equal(projectLabel('toString', {}, true), 'p:toString')
})

const claudeFile = (slug: string, name = 'sess-0001.jsonl'): string => path.join(CLAUDE_ROOT, slug, name)
const on = (over: Partial<IngestContext> = {}): IngestContext => ctxFor({ attribution: 'project', projectSalt: SALT, ...over })
const cursor = (): Cursor => ({ offset: 0, size: 0, ino: 1, dev: 1 })

test('§3 A1 rule 3: a Codex session and a Claude Code session started in one folder share one key', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'c1', ts: T0, cwd: '/home/u/proj', usage: { input: 10 } }),
    on({ file: claudeFile('-home-u-proj') }))
  const cur = cursor()
  const codexCtx = on({ file: '/virtual/codex/sessions/2026/09/29/rollout-a.jsonl' })
  agg.addCodexLine(codexMeta({ ts: T0, id: 'thread-a', cwd: '/home/u/proj' }), cur, codexCtx)
  agg.addCodexLine(codexTurnContext(T0, 'gpt-5.4'), cur, codexCtx)
  agg.addCodexLine(codexTokenCount({ ts: T0 + 1000, total: { input: 20, total: 20 } }), cur, codexCtx)
  const key = projectKeyOf(SALT, '-home-u-proj')
  assert.deepEqual([...new Set(agg.all().map((b) => b.project))], [key])
  assert.deepEqual(agg.sessions().map((s) => [s.source, s.project]), [['claude', key], ['codex', key]])
  assert.deepEqual(Object.keys(agg.projects()), [key])
})

test('§3 A1 rule 3: a folder renamed is a new project — the old one keeps its buckets and its last activity', () => {
  const agg = new Aggregator()
  agg.addClaudeLine(claudeLine({ id: 'old', ts: T0, cwd: '/home/u/proj', usage: { input: 10 } }), on({ file: claudeFile('-home-u-proj') }))
  const before = agg.all().map((b) => ({ ...b }))
  agg.addClaudeLine(claudeLine({ id: 'new', ts: T0 + 3_600_000, cwd: '/home/u/proj-renamed', usage: { input: 7 } }),
    on({ file: claudeFile('-home-u-proj-renamed', 'sess-0002.jsonl') }))
  const oldKey = projectKeyOf(SALT, '-home-u-proj')
  const newKey = projectKeyOf(SALT, '-home-u-proj-renamed')
  assert.notEqual(oldKey, newKey)
  assert.deepEqual(agg.all().filter((b) => b.project === oldKey), before)
  assert.equal(agg.projects()[oldKey].lastTs, T0)
  assert.equal(agg.projects()[newKey].lastTs, T0 + 3_600_000)
})

test('§3 A1 rule 6: a subagent that worked in a worktree counts to its session\'s folder, and names nothing', () => {
  const agg = new Aggregator()
  const sub = path.join(CLAUDE_ROOT, '-home-u-proj', 'sess-0001', 'subagents', 'agent-a1.jsonl')
  agg.addClaudeLine(claudeLine({ id: 's1', ts: T0, cwd: '/home/u/proj/.claude/worktrees/x', usage: { input: 3 } }),
    on({ file: sub, isSub: true, hashProjects: false }))
  const key = projectKeyOf(SALT, '-home-u-proj')
  assert.equal(agg.all()[0].project, key)
  assert.equal(agg.sessions()[0].project, key)
  assert.deepEqual(agg.projects(), { [key]: { lastTs: T0 } })
  assert.equal(JSON.stringify(agg.toSnapshot()).includes('"x"'), false)
})

test('§3 A1 rule 4: names — a main line whose cwd is the folder names it once; a mismatch, a subagent and hash never', () => {
  const key = projectKeyOf(SALT, '-home-u-proj')
  const main = claudeFile('-home-u-proj')
  const names = on({ file: main, hashProjects: false })
  const agg = new Aggregator()
  // A main line whose cwd slugs elsewhere (a subdirectory the session moved to): no name.
  agg.addClaudeLine(claudeLine({ id: 'a', ts: T0, cwd: '/home/u/proj/sub', usage: { input: 1 } }), names)
  assert.equal(agg.projects()[key].name, undefined)
  agg.addClaudeLine(claudeLine({ id: 'b', ts: T0 + 1, cwd: '/home/u/proj', usage: { input: 1 } }), names)
  assert.equal(agg.projects()[key].name, 'proj')
  // The first name is kept: a later line naming the folder otherwise (a symlink's path slugging the same) changes nothing.
  agg.addClaudeLine(claudeLine({ id: 'c', ts: T0 + 2, cwd: '/home/u.proj', usage: { input: 1 } }), names)
  assert.equal(agg.projects()[key].name, 'proj')
  // hashProjects: no name read at all.
  const hashed = new Aggregator()
  hashed.addClaudeLine(claudeLine({ id: 'b', ts: T0, cwd: '/home/u/proj', usage: { input: 1 } }), on({ file: main, hashProjects: true }))
  assert.equal(hashed.projects()[key].name, undefined)
  // Codex under basename names the folder by its cwd; under hash it does not.
  // The key is of the slug as it is, on Windows of the lower-cased one (2.1 §3 A3) — both rules on every platform; the name
  // keeps its case.
  try {
    for (const [mode, slug] of [['keep', '-home-u-B-ro-App'], ['fold', '-home-u-b-ro-app']] as const) {
      setKeyCase(mode)
      for (const hashProjects of [false, true]) {
        const x = new Aggregator()
        x.addCodexLine(codexMeta({ ts: T0, cwd: '/home/u/Büro-App' }), cursor(), on({ file: '/virtual/codex/r.jsonl', hashProjects }))
        assert.equal(x.projects()[projectKeyOf(SALT, slug)].name, hashProjects ? undefined : 'B_ro-App', `${mode} ${hashProjects}`)
      }
    }
  } finally {
    setKeyCase()
  }
})

test('§0a.2 rule 4: under hash the Claude reader does not look at the line\'s cwd — a cwd that throws is ingested without error', () => {
  const line = JSON.parse(claudeLine({ id: 'g', ts: T0, usage: { input: 5 } })) as Record<string, unknown>
  delete line.cwd
  Object.defineProperty(line, 'cwd', { enumerable: true, get() { throw new Error('the cwd was read') } })
  const respond = (agg: Aggregator, ctx: IngestContext): boolean =>
    (agg as unknown as { claudeResponse(d: unknown, c: IngestContext): boolean }).claudeResponse(line, ctx)
  const hashed = new Aggregator()
  assert.equal(respond(hashed, on({ hashProjects: true })), true)
  assert.equal(hashed.all()[0].input, 5)
  // With names on the reader reads it — the getter is the one the line has.
  assert.throws(() => respond(new Aggregator(), on({ hashProjects: false })), /the cwd was read/)
  // And with attribution off nothing of it is read either.
  assert.equal(respond(new Aggregator(), ctxFor({ attribution: 'none', projectSalt: SALT })), true)
})

test('§0a.4: a session id outside [A-Za-z0-9_-] or longer than 64 characters falls back to the file name', () => {
  for (const sessionId of ['has space', 'x'.repeat(70), '../escape', 'good-id_0']) {
    const agg = new Aggregator()
    agg.addClaudeLine(claudeLine({ id: 'm', ts: T0, sessionId, usage: { input: 1 } }), on({ file: claudeFile('-home-u-proj', 'file-id.jsonl') }))
    assert.equal(agg.sessions()[0].sessionId, sessionId === 'good-id_0' ? sessionId : 'file-id', sessionId)
  }
  const x = new Aggregator()
  x.addCodexLine(codexMeta({ ts: T0, id: 'bad id' }), cursor(), on({ file: '/virtual/codex/rollout-z.jsonl' }))
  assert.equal(x.sessions()[0].sessionId, 'rollout-z')
})

// 1.14 fix pass after Review 2 (F2): the key segment is the first below the transcripts root, at any depth — the real-window
// fixture lay three levels down in this repository's own directory and was keyed, and under basename named, by its own.
test('§0a.1 (Review 2 F2): a .jsonl three levels down in a project directory keys to the segment directly below the root — never its own directory, and it names the project only by a cwd that slugs to that segment', () => {
  const { claude } = configureRoots({ claude: [path.join(path.sep, 'virtual', 'f2-home')] })
  try {
    const root = claude[0]
    const top = '-home-u-proj'
    // Claude Code's layout: the main transcript, a subagent, a workflow agent — the segment is the session's directory.
    assert.equal(claudeProjectSegment(root, path.join(root, top, 'sess-1.jsonl')), top)
    assert.equal(claudeProjectSegment(root, path.join(root, top, 'sess-1', 'subagents', 'agent-a1.jsonl')), top)
    assert.equal(claudeProjectSegment(root, path.join(root, top, 'sess-1', 'subagents', 'workflows', 'wf_1', 'agent-a2.jsonl')), top)
    // No directory names a file directly in the root or outside it.
    assert.equal(claudeProjectSegment(root, path.join(root, 'loose.jsonl')), '')
    assert.equal(claudeProjectSegment(root, path.join(path.dirname(root), 'elsewhere', top, 'sess-1.jsonl')), '')
    // Three levels down, in a directory named as another folder's slug (the fixture's -home-t-token-pace), with a cwd that slugs to it.
    const inner = '-home-t-token-pace'
    const nested = path.join(root, top, 'research', 'fixture', inner, 'sess-2.jsonl')
    assert.equal(claudePlacement(nested, false).slug, top)
    const agg = new Aggregator()
    const names = on({ file: nested, hashProjects: false })
    agg.addClaudeLine(claudeLine({ id: 'n1', ts: T0, cwd: '/home/t/token-pace', usage: { input: 4 } }), names)
    const key = projectKeyOf(SALT, top)
    assert.deepEqual(agg.all().map((b) => b.project), [key])
    assert.equal(agg.sessions()[0].project, key)
    assert.deepEqual(Object.keys(agg.projects()), [key], 'the inner directory is a project of its own')
    assert.equal(agg.projects()[key].name, undefined, 'the inner directory named the project')
    // A subagent below the nested directory keys to the same segment.
    const sub = path.join(root, top, 'research', 'fixture', inner, 'sess-2', 'subagents', 'agent-a3.jsonl')
    agg.addClaudeLine(claudeLine({ id: 'n2', ts: T0 + 1, cwd: '/home/t/token-pace', usage: { input: 2 } }), on({ file: sub, isSub: true, hashProjects: false }))
    assert.deepEqual([...new Set(agg.all().map((b) => b.project))], [key])
    // The name rule is unchanged: a main line whose cwd slugs to the segment names it.
    agg.addClaudeLine(claudeLine({ id: 'n3', ts: T0 + 2, cwd: '/home/u/proj', usage: { input: 1 } }), names)
    assert.equal(agg.projects()[key].name, 'proj')
  } finally {
    configureRoots()
  }
})

// ---------------------------------------------------------------------------
// 2.1 P4 (§3 A3 rules 1, 2, 5, 7; §0a.1): the Windows project key, folded once
// ---------------------------------------------------------------------------

test('2.1 §3 A3 rule 1: keySlug folds the case only where the fold is the rule — win32, or a test\'s setKeyCase(\'fold\'); the default is the platform\'s', () => {
  try {
    setKeyCase()
    assert.equal(keyCaseFolds(), process.platform === 'win32')
    setKeyCase('keep')
    assert.equal(keySlug('-Users-U-App'), '-Users-U-App')
    assert.equal(keyCaseFolds(), false)
    setKeyCase('fold')
    assert.equal(keySlug('-Users-U-App'), '-users-u-app')
    assert.equal(keySlug('C--Users-U-App'), 'c--users-u-app')
    // A slug is ASCII by construction: the fold leaves every character of slugOf's alphabet as lower case does, no locale.
    assert.equal(keySlug(slugOf('/Users/İlker/Büro')), '-users--lker-b-ro')
    assert.equal(keyCaseFolds(), true)
    // The pair the re-key makes of a Claude Code directory: the 2.0.0 key and the folded one — equal for a lower-case one.
    assert.deepEqual(foldedKeyPair(SALT, '-Users-U-App'), { old: projectKeyOf(SALT, '-Users-U-App'), folded: projectKeyOf(SALT, '-users-u-app') })
    assert.deepEqual(foldedKeyPair(SALT, '-home-u-app'), { old: projectKeyOf(SALT, '-home-u-app'), folded: projectKeyOf(SALT, '-home-u-app') })
    setKeyCase('keep')
    assert.deepEqual(foldedKeyPair(SALT, '-Users-U-App'), { old: projectKeyOf(SALT, '-Users-U-App'), folded: projectKeyOf(SALT, '-Users-U-App') })
  } finally {
    setKeyCase()
  }
})

test('2.1 §3 A3 rule 2: preferCasedName keeps the name with an upper-case letter over the same name in lower case — App over app, either order; else the first; a missing name gives way', () => {
  assert.equal(preferCasedName('app', 'App'), 'App')
  assert.equal(preferCasedName('App', 'app'), 'App')
  assert.equal(preferCasedName('APP', 'App'), 'APP')
  assert.equal(preferCasedName('app', 'app'), 'app')
  assert.equal(preferCasedName('alpha', 'Beta'), 'alpha')
  assert.equal(preferCasedName('B_ro-App', 'b_ro-app'), 'B_ro-App')
  assert.equal(preferCasedName(null, 'app'), 'app')
  assert.equal(preferCasedName('app', null), 'app')
  assert.equal(preferCasedName(null, null), null)
})

test('2.1 §3 A3 rule 5: rekeyed moves a key the map names to a project key — never the unattributed key or other projects, never to anything else', () => {
  const a = projectKeyOf(SALT, '-Users-U-App')
  const b = projectKeyOf(SALT, '-users-u-app')
  const map = new Map<string, string>([[a, b], [UNATTRIBUTED, b], [OTHER_PROJECTS, b], [b, b], ['0123456789ab', OTHER_PROJECTS], ['ba9876543210', 'not-a-key']])
  assert.equal(rekeyed(map, a), b)
  assert.equal(rekeyed(map, b), b)
  assert.equal(rekeyed(map, UNATTRIBUTED), UNATTRIBUTED)
  assert.equal(rekeyed(map, OTHER_PROJECTS), OTHER_PROJECTS)
  assert.equal(rekeyed(map, '0123456789ab'), '0123456789ab')
  assert.equal(rekeyed(map, 'ba9876543210'), 'ba9876543210')
  assert.equal(rekeyed(map, 'fedcba987654'), 'fedcba987654')
})

/** The `projectKeyOf(` calls of one source text outside comment lines, each with its argument list as written. */
function projectKeyCalls(src: string): Array<{ line: number; args: string[] }> {
  const out: Array<{ line: number; args: string[] }> = []
  const lines = src.split('\n')
  for (const m of src.matchAll(/\bprojectKeyOf\(/g)) {
    const line = src.slice(0, m.index).split('\n').length
    const text = lines[line - 1].trimStart()
    if (text.startsWith('//') || text.startsWith('*') || text.startsWith('/*')) continue
    // The arguments up to the call's own closing parenthesis, split at the commas of its top level.
    const args: string[] = []
    let depth = 0
    let cur = ''
    for (let i = (m.index ?? 0) + m[0].length; i < src.length; i++) {
      const c = src[i]
      if (c === ')' && depth === 0) break
      if (c === ',' && depth === 0) { args.push(cur.trim()); cur = ''; continue }
      if (c === '(' || c === '[' || c === '{') depth++
      if (c === ')' || c === ']' || c === '}') depth--
      cur += c
    }
    args.push(cur.trim())
    out.push({ line, args })
  }
  return out
}

/** Every `projectKeyOf(` call whose second argument is not `keySlug(…)` — a reader that would make an unfolded key on win32. */
function unfoldedKeyCalls(files: Array<[string, string]>): string[] {
  const out: string[] = []
  for (const [file, src] of files) {
    for (const c of projectKeyCalls(src)) if (!/^keySlug\(/.test(c.args[1] ?? '')) out.push(`${file}:${c.line}: projectKeyOf(${c.args.join(', ')})`)
  }
  return out
}

function srcFilesOf(dir: string): string[] {
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...srcFilesOf(p))
    else if (e.name.endsWith('.ts')) out.push(p)
  }
  return out.sort()
}

test('2.1 §3 A3 rule 1: every projectKeyOf( call in src/ outside src/project.ts makes its key of keySlug(…) — Claude\'s directory, Codex\'s cwd, Gemini CLI\'s marker; a fourth reader cannot forget it', () => {
  const root = path.join(__dirname, '..')
  const files = srcFilesOf(path.join(root, 'src'))
    .map((f) => [path.relative(root, f).split(path.sep).join('/'), fs.readFileSync(f, 'utf8')] as [string, string])
    .filter(([rel]) => rel !== 'src/project.ts')
  assert.deepEqual(unfoldedKeyCalls(files), [], 'a project key made of an unfolded slug')
  // The three readers, measured: Claude's directory segment, Codex's cwd and Gemini CLI's marker, all in src/agg.ts.
  const sites = files.flatMap(([rel, src]) => projectKeyCalls(src).map((c) => `${rel} ${c.args[1]}`))
  assert.deepEqual(sites, ['src/agg.ts keySlug(place.slug)', 'src/agg.ts keySlug(slugOf(cwd))', 'src/agg.ts keySlug(slugOf(folder))'])
  // The scan itself: a call without the fold is caught, whatever its first argument; a comment line is no call.
  assert.deepEqual(unfoldedKeyCalls([['x.ts', 'const k = projectKeyOf(ctx.projectSalt, slugOf(cwd))\n']]), ['x.ts:1: projectKeyOf(ctx.projectSalt, slugOf(cwd))'])
  assert.deepEqual(unfoldedKeyCalls([['x.ts', 'const k = projectKeyOf(f(a, b), keySlug(g(c, d)))\n']]), [])
  assert.deepEqual(unfoldedKeyCalls([['x.ts', 'const k = projectKeyOf(salt, seg)\n']]).length, 1)
  assert.deepEqual(unfoldedKeyCalls([['x.ts', ' * `projectKeyOf(salt, slugOf(cwd))` in a comment\n// projectKeyOf(a, b)\n']]), [])
})

test('2.1 §3 A3 rules 1, 2: under the fold a Claude Code directory and a Codex cwd with upper case give the folded key, and the name keeps the folder\'s case', () => {
  try {
    setKeyCase('fold')
    const folded = projectKeyOf(SALT, '-users-u-app')
    const agg = new Aggregator()
    const main = claudeFile('-Users-U-App')
    agg.addClaudeLine(claudeLine({ id: 'w1', ts: T0, cwd: '/Users/U/App', usage: { input: 10 } }), on({ file: main, hashProjects: false }))
    const cur = cursor()
    const codexCtx = on({ file: '/virtual/codex/sessions/2026/09/29/rollout-w.jsonl', hashProjects: false })
    agg.addCodexLine(codexMeta({ ts: T0, id: 'thread-w', cwd: '/Users/U/App' }), cur, codexCtx)
    agg.addCodexLine(codexTurnContext(T0, 'gpt-5.4'), cur, codexCtx)
    agg.addCodexLine(codexTokenCount({ ts: T0 + 1000, total: { input: 20, total: 20 } }), cur, codexCtx)
    assert.deepEqual([...new Set(agg.all().map((b) => b.project))], [folded])
    assert.equal(cur.project, folded)
    assert.deepEqual(agg.projects(), { [folded]: { lastTs: T0 + 1000, name: 'App' } })
    // On win32 a session's cwd may name the folder in another case than Claude Code's directory: it still names the project.
    const other = new Aggregator()
    other.addClaudeLine(claudeLine({ id: 'w2', ts: T0, cwd: '/users/u/App', usage: { input: 1 } }), on({ file: main, hashProjects: false }))
    assert.equal(other.projects()[folded].name, 'App')
    // A later read of the same name in lower case (Gemini CLI's marker on Windows) does not take App's place; App takes app's.
    const lower = new Aggregator()
    lower.addCodexLine(codexMeta({ ts: T0, id: 'thread-l', cwd: '/users/u/app' }), cursor(), codexCtx)
    assert.equal(lower.projects()[folded].name, 'app')
    lower.addCodexLine(codexMeta({ ts: T0 + 1, id: 'thread-u', cwd: '/Users/U/App' }), cursor(), on({ file: '/virtual/codex/r2.jsonl', hashProjects: false }))
    assert.equal(lower.projects()[folded].name, 'App')
    setKeyCase('keep')
    // Elsewhere nothing moves: the 2.0 key of the slug as written, and the first name kept.
    const kept = new Aggregator()
    kept.addClaudeLine(claudeLine({ id: 'w3', ts: T0, cwd: '/Users/U/App', usage: { input: 1 } }), on({ file: main, hashProjects: false }))
    assert.deepEqual(Object.keys(kept.projects()), [projectKeyOf(SALT, '-Users-U-App')])
  } finally {
    setKeyCase()
  }
})

/** Writes a file's lines, its directory made. */
function writeFile(file: string, lines: string[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, lines.join('\n') + '\n')
}

test('2.1 §3 A3 rule 7 (win32 only — skipped elsewhere): real C:\\Users\\U\\App paths through the platform\'s own path — a Claude Code directory, a Codex cwd and Gemini CLI\'s lower-cased marker are one key, and a 2.0.0 snapshot of them is re-keyed into it once', { skip: process.platform !== 'win32' }, async () => {
  const dir = tmpDir('tp-win32-fold')
  try {
    // The platform's own rule, no switch: win32 folds.
    setKeyCase()
    assert.equal(path.sep, '\\')
    assert.equal(keyCaseFolds(), true)
    const claudeHome = path.join(dir, 'claude-home')
    const codexHome = path.join(dir, 'codex-home')
    const geminiHome = path.join(dir, 'gemini-home')
    configureRoots({ claude: [claudeHome], codex: [codexHome], gemini: [geminiHome] })
    const T = Date.UTC(2026, 8, 30, 9)
    const cwd = 'C:\\Users\\U\\App'
    // Claude Code's directory for the folder (its rule: every character outside [A-Za-z0-9] → '-'), case kept.
    writeFile(path.join(claudeHome, 'projects', slugOf(cwd), 'sess-w.jsonl'),
      [claudeLine({ id: 'cw1', ts: T, cwd, sessionId: 'sess-w', usage: { input: 100, output: 10 }, final: true })])
    writeFile(path.join(codexHome, 'sessions', '2026', '09', '30', 'rollout-2026-09-30T09-00-00-thread-w.jsonl'),
      [codexMeta({ ts: T, id: 'thread-w', cwd }), codexTurnContext(T, 'gpt-5.4'), codexTaskStarted(T),
        codexTokenCount({ ts: T + 1000, total: { input: 200, cached: 0, output: 20, total: 220 } })])
    // Gemini CLI writes its marker lower-cased on Windows.
    const geminiProject = path.join(geminiHome, 'tmp', 'app')
    writeFile(path.join(geminiProject, '.project_root'), [cwd.toLowerCase()])
    writeFile(path.join(geminiProject, 'chats', 'session-2026-09-30T09-00-0000000w.jsonl'), [
      JSON.stringify({ sessionId: '00000000-0000-4000-8000-00000000000w', projectHash: 'x', startTime: new Date(T).toISOString(), lastUpdated: new Date(T).toISOString(), kind: 'main' }),
      JSON.stringify({ id: 'g-w1', timestamp: new Date(T + 2000).toISOString(), type: 'gemini', model: 'gemini-2.5-pro',
        tokens: { input: 300, output: 30, cached: 0, thoughts: 0, tool: 0, total: 330 } }),
    ])
    const ctx = { attribution: 'project' as const, projectSalt: SALT, hashProjects: false }
    const folded = projectKeyOf(SALT, 'c--users-u-app')
    const fresh = new Aggregator()
    await scan(fresh, { ctx })
    assert.deepEqual([...new Set(fresh.all().map((b) => b.project))], [folded])
    assert.deepEqual(new Set(fresh.all().map((b) => b.source)), new Set(['claude', 'codex', 'gemini']))
    assert.equal(fresh.projects()[folded].name, 'App')
    assert.equal(fresh.toSnapshot().projectKeyCase, 'folded')
    // A 2.0.0 snapshot of the same world: the case kept (keep is 2.0.0's rule), no field.
    setKeyCase('keep')
    const old = new Aggregator()
    await scan(old, { ctx })
    const stored = JSON.parse(JSON.stringify(old.toSnapshot())) as Snapshot
    assert.equal(stored.projectKeyCase, undefined)
    assert.equal(new Set(stored.buckets.map((b) => b.project)).size, 2)
    setKeyCase()
    const agg = Aggregator.fromSnapshot(stored, 'project', true)
    assert.equal(agg.needsKeyFold(), true)
    assert.deepEqual(agg.rekeyProjects(buildRekeyMap(agg.cursors, SALT)), { merged: 1, into: 1, left: 0 })
    assert.deepEqual([...new Set(agg.all().map((b) => b.project))], [folded])
    const sum = (a: Aggregator): number => a.all().reduce((n, b) => n + b.input + b.output + b.cacheRead, 0)
    assert.equal(sum(agg), sum(fresh))
    assert.equal(agg.projects()[folded].name, 'App')
    assert.equal(Aggregator.fromSnapshot(agg.toSnapshot(), 'project', true).needsKeyFold(), false)
  } finally {
    setKeyCase()
    configureRoots()
  }
})

// 2.1.1 audit A6-7: claudePlacement is constant per file and was computed again for every counted line (path walk, roots,
// path.relative) — about a tenth of a cold scan with attribution on. Its last answer is kept, for the roots it was found under.
test('2.1.1 audit A6-7: claudePlacement answers a file it just placed from its last answer — the same placement, a copy the caller may change —, and places it again under other roots', () => {
  const v = (name: string): string => path.join(path.sep, 'virtual', name)
  const { claude } = configureRoots({ claude: [v('a6-7-a')], codex: [v('a6-7-codex')], gemini: [v('a6-7-gemini')] })
  try {
    const file = path.join(claude[0], '-home-u-proj', 'sub', 'sess-1.jsonl')
    const first = claudePlacement(file, false)
    assert.equal(first.slug, '-home-u-proj')
    first.slug = 'changed by the caller'
    assert.equal(claudePlacement(file, false).slug, '-home-u-proj')
    assert.deepEqual(claudePlacement(file, false), { ...first, slug: '-home-u-proj' })
    // The same file as a subagent's is another question.
    assert.notDeepEqual(claudePlacement(file, true), claudePlacement(file, false))
    // Under a root one level further down, the segment below it is another one.
    configureRoots({ claude: [path.join(claude[0], '-home-u-proj')], codex: [v('a6-7-codex')], gemini: [v('a6-7-gemini')] })
    assert.equal(claudePlacement(file, false).slug, 'sub')
  } finally {
    configureRoots()
  }
})
