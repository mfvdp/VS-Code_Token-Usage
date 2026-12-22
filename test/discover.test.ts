// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { strict as assert } from 'node:assert'
import { after, test } from 'node:test'
import * as fs from 'fs'
import * as path from 'path'
import { Aggregator, carryLogLine } from '../src/agg'
import * as discover from '../src/discover'
import {
  allRoots, configureRoots, findTranscripts, isClaudeSubagent, isClaudeTranscript, isCodexRollout, rootOf, rootsFor, transcriptMayBeThere,
  transcriptSourceOf,
} from '../src/discover'
import { SOURCES, adapterFor } from '../src/adapters'
import { projectKeyOf } from '../src/project'
import { scan } from '../src/scan'
import { claudeLine, codexMeta, codexTokenCount, codexTurnContext, iso, tmpDir } from './fixtures/helpers'

/** Roots are module state; whatever a test sets, the next process step must not inherit. */
after(() => { configureRoots() })

/**
 * A symlink where the platform hands one out. Windows needs a privilege for a real symlink
 * and answers EPERM without it, so a directory link falls back to a junction — the same
 * thing as far as `realpath` and the walker are concerned. `false` means this machine cannot
 * make the link at all, and the test has to say so rather than fail on a missing privilege.
 */
function trySymlink(target: string, link: string, kind: 'dir' | 'file'): boolean {
  for (const type of kind === 'dir' ? (['dir', 'junction'] as const) : (['file'] as const)) {
    try {
      fs.symlinkSync(target, link, type)
      return true
    } catch { /* the next kind, or none */ }
  }
  return false
}

test('explicit directories: multiple roots, deduped by spelling and trailing separators', () => {
  const dir = tmpDir('disc')
  const a = path.join(dir, 'a')
  const b = path.join(dir, 'b')
  const r = configureRoots({ claude: [a, `${a}${path.sep}`, ` ${a} `, b, ''], codex: [b] })
  assert.deepEqual(r.claude, [path.join(a, 'projects'), path.join(b, 'projects')])
  // 2.1.3 F5 (review R1-2, pinned and changed: archived_sessions/ only when it exists).
  assert.deepEqual(r.codex, [path.join(b, 'sessions'), path.join(b, 'archived_sessions')])
  assert.deepEqual(discover.CLAUDE_ROOTS, r.claude)
  assert.deepEqual(discover.CODEX_ROOTS, r.codex)
  assert.equal(discover.CLAUDE_ROOT, r.claude[0])
  assert.equal(discover.CODEX_ROOT, r.codex[0])
})

test('a symlinked duplicate of a root counts once (realpath identity)', (t) => {
  const dir = tmpDir('disc')
  const real = path.join(dir, 'real')
  fs.mkdirSync(path.join(real, 'projects'), { recursive: true })
  const link = path.join(dir, 'link')
  if (!trySymlink(real, link, 'dir')) {
    t.skip('this file system does not do symlinks')
    return
  }
  const r = configureRoots({ claude: [real, link], codex: [] })
  assert.equal(r.claude.length, 1)
})

// 2.1.3 F5 (review R1-2, pinned and changed: "archived Codex sessions join the roots when the directory exists"): the
// directory is a root whether it exists or not — Codex creates it with the first archive, and a rollout archived later
// lay under no root until the window was reloaded.
test('archived Codex sessions are a root whether the directory exists or not', () => {
  const home = tmpDir('disc')
  fs.mkdirSync(path.join(home, 'sessions'))
  let r = configureRoots({ claude: [], codex: [home] })
  assert.deepEqual(r.codex, [path.join(home, 'sessions'), path.join(home, 'archived_sessions')])
  fs.mkdirSync(path.join(home, 'archived_sessions'))
  r = configureRoots({ claude: [], codex: [home] })
  assert.deepEqual(r.codex, [path.join(home, 'sessions'), path.join(home, 'archived_sessions')])
})

test('2.1.3 F5 (review R1-2): a thread archived for the first time after the start — archived_sessions/ created then — is taken over by the next sweep, not read again from its first byte after the gone mark\'s 45 days and a reload', async () => {
  const dir = tmpDir('scan')
  const codexHome = path.join(dir, 'codex-home')
  const day = path.join(codexHome, 'sessions', '2026', '03', '10')
  fs.mkdirSync(day, { recursive: true })
  const T0 = Date.UTC(2026, 2, 10, 9, 0)
  const name = 'rollout-2026-03-10T09-00-00-thread-0021.jsonl'
  const live = path.join(day, name)
  fs.writeFileSync(live, [
    codexMeta({ ts: T0, id: 'thread-0021', cwd: '/home/tester/proj' }),
    codexTurnContext(T0, 'gpt-5.4'),
    codexTokenCount({ ts: T0 + 5000, total: { input: 1800, output: 400, total: 2200 }, last: { input: 1800, output: 400, total: 2200 } }),
  ].map((l) => `${l}\n`).join(''))
  const dirs = { claude: [path.join(dir, 'claude-home')], codex: [codexHome], gemini: [path.join(dir, 'gemini-home')] }
  // The window starts before Codex ever archived a thread.
  const roots = configureRoots(dirs)
  const archive = path.join(codexHome, 'archived_sessions')
  assert.ok(roots.codex.includes(archive))
  const agg = new Aggregator()
  const tokens = (): number => agg.all().reduce((n, b) => n + b.input + b.output, 0)
  // A sweep over a root that is not there yet walks nothing and marks nothing.
  await scan(agg)
  assert.equal(tokens(), 2200)
  assert.equal(agg.cursors.get(live)?.goneSince, undefined)
  // The first archive: Codex creates the directory and renames the rollout into it.
  fs.mkdirSync(archive)
  const archived = path.join(archive, name)
  fs.renameSync(live, archived)
  assert.deepEqual(rootOf(archived), { source: 'codex', root: archive })
  await scan(agg)
  assert.deepEqual([...agg.cursors.keys()], [archived], 'the cursor follows the rollout')
  assert.equal(agg.cursors.get(archived)?.goneSince, undefined)
  // 46 days later and a reload: nothing to prune, and the archived rollout is not read again.
  agg.rollup(Date.now() + 46 * 86_400_000, 45, 400, { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' })
  configureRoots(dirs)
  await scan(agg)
  assert.equal(tokens(), 2200, 'the archived rollout counted a second time')
})

test('environment overrides and tilde expansion drive the default roots', () => {
  const dir = tmpDir('disc')
  const saved = { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME }
  try {
    process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'cc')
    process.env.CODEX_HOME = path.join(dir, 'cx')
    const r = configureRoots()
    assert.equal(r.claude[0], path.join(dir, 'cc', 'projects'))
    assert.equal(r.codex[0], path.join(dir, 'cx', 'sessions'))
    // An explicit setting wins over the environment.
    assert.equal(configureRoots({ claude: [path.join(dir, 'set')] }).claude[0], path.join(dir, 'set', 'projects'))
    assert.equal(configureRoots({ claude: ['~/x'] }).claude[0], path.join(require('os').homedir(), 'x', 'projects'))
  } finally {
    if (saved.claude === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = saved.claude
    if (saved.codex === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = saved.codex
  }
})

test('2.1.3 F1 (review R5-5): .claude.json lives beside the default ~/.claude in the home directory, and inside the Claude Code directory once CLAUDE_CONFIG_DIR or tokenPace.claudeDir moves it', () => {
  // Resolved, as the answers are: on Windows a path from the root alone gets the current drive's letter.
  const home = path.resolve(path.sep, 'h', 'u')
  // The default directory, however it is spelled: the home directory's file.
  for (const dir of [path.join(home, '.claude'), path.join(home, '.claude') + path.sep, path.join(home, 'x', '..', '.claude')]) {
    assert.equal(discover.claudeJsonPathOf(dir, home), path.join(home, '.claude.json'), dir)
  }
  // A moved directory carries its own.
  assert.equal(discover.claudeJsonPathOf(path.join(path.sep, 'srv', 'cc-work'), home), path.resolve(path.sep, 'srv', 'cc-work', '.claude.json'))
  assert.equal(discover.claudeJsonPathOf(path.join(home, '.claude-work'), home), path.join(home, '.claude-work', '.claude.json'))
  // The extension's derivation: the first Claude root's directory, from CLAUDE_CONFIG_DIR when no setting names one.
  const dir = tmpDir('disc')
  const saved = process.env.CLAUDE_CONFIG_DIR
  try {
    process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'cc')
    const claudeDir = path.dirname(configureRoots().claude[0])
    assert.equal(discover.claudeJsonPathOf(claudeDir, require('os').homedir()), path.join(dir, 'cc', '.claude.json'))
    delete process.env.CLAUDE_CONFIG_DIR
    const plain = path.dirname(configureRoots().claude[0])
    assert.equal(discover.claudeJsonPathOf(plain, require('os').homedir()), path.join(require('os').homedir(), '.claude.json'))
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = saved
    configureRoots()
  }
})

test('2.1.3 F1 (review R5-6): the CLAUDE_CONFIG_DIR of the Claude Code extension\'s claudeCode.environmentVariables names Claude\'s directory when tokenPace.claudeDir and VS Code\'s own environment name none — an absolute path only, every field checked', () => {
  // Resolved, as the answer is: on Windows a path from the root alone gets the current drive's letter.
  const abs = path.resolve(path.sep, 'srv', 'cc-work')
  const entry = (name: unknown, value: unknown): unknown => ({ name, value })
  // The setting's two shapes: a list of { name, value } (its documented default is []), an object of names to values.
  assert.equal(discover.claudeConfigDirOfEnvSetting([entry('FOO', 'x'), entry('CLAUDE_CONFIG_DIR', abs)]), abs)
  assert.equal(discover.claudeConfigDirOfEnvSetting({ CLAUDE_CONFIG_DIR: abs, FOO: 'x' }), abs)
  assert.equal(discover.claudeConfigDirOfEnvSetting([entry('CLAUDE_CONFIG_DIR', `  ${abs}${path.sep}  `)]), abs, 'trimmed and resolved')
  // 2.1.3 FP (review R-3): the entry's own string, trimmed and not resolved, for the Keychain item's name.
  assert.equal(discover.claudeConfigDirValueOfEnvSetting([entry('CLAUDE_CONFIG_DIR', `  ${abs}${path.sep}  `)]), `${abs}${path.sep}`)
  assert.equal(discover.claudeConfigDirValueOfEnvSetting({ CLAUDE_CONFIG_DIR: abs }), abs)
  // Of several, the last.
  const other = path.resolve(path.sep, 'srv', 'cc-home')
  assert.equal(discover.claudeConfigDirOfEnvSetting([entry('CLAUDE_CONFIG_DIR', abs), entry('CLAUDE_CONFIG_DIR', other)]), other)
  // Nothing else counts: no setting, the default [], a relative path or ~ (the Claude Code extension ignores them),
  // a wrong type anywhere, another name's case, a prototype key.
  for (const bad of [undefined, null, [], {}, 'CLAUDE_CONFIG_DIR', 42, [null], [[abs]], [entry('claude_config_dir', abs)],
    [entry('CLAUDE_CONFIG_DIR', 'relative/dir')], [entry('CLAUDE_CONFIG_DIR', '~/.claude-work')], [entry('CLAUDE_CONFIG_DIR', '')],
    [entry('CLAUDE_CONFIG_DIR', 42)], [entry('CLAUDE_CONFIG_DIR', [abs])], [entry('CLAUDE_CONFIG_DIR', { path: abs })],
    [{ name: 'CLAUDE_CONFIG_DIR' }], [entry('CLAUDE_CONFIG_DIR', `${abs}\0x`)], { CLAUDE_CONFIG_DIR: 'rel' }, { CLAUDE_CONFIG_DIR: null },
    Object.create({ CLAUDE_CONFIG_DIR: abs }),
    [entry('CLAUDE_CONFIG_DIR', abs), entry('CLAUDE_CONFIG_DIR', 'relative')]]) {
    assert.equal(discover.claudeConfigDirOfEnvSetting(bad), null, JSON.stringify(bad))
    assert.equal(discover.claudeConfigDirValueOfEnvSetting(bad), null, JSON.stringify(bad))
  }
  // A getter that throws is no entry, not an exception.
  const hostile = [Object.defineProperty({}, 'name', { get() { throw new Error('boom') } })]
  assert.equal(discover.claudeConfigDirOfEnvSetting(hostile), null)

  // The order: tokenPace.claudeDir, VS Code's own CLAUDE_CONFIG_DIR (the registry reads it), the setting's entry, none.
  const fake = [entry('CLAUDE_CONFIG_DIR', abs)]
  assert.deepEqual(discover.claudeDirsOf(['/set'], abs, fake), { dirs: ['/set'], from: 'setting' })
  assert.deepEqual(discover.claudeDirsOf([], other, fake), { dirs: [], from: 'env' })
  assert.deepEqual(discover.claudeDirsOf(['  '], '  ', fake), { dirs: [abs], from: 'claudeCode.environmentVariables' })
  assert.deepEqual(discover.claudeDirsOf([], undefined, fake), { dirs: [abs], from: 'claudeCode.environmentVariables' })
  assert.deepEqual(discover.claudeDirsOf([], undefined, []), { dirs: [], from: 'default' })
  // Passed as the variable would be: the roots, and .claude.json with them (R5-5).
  const saved = process.env.CLAUDE_CONFIG_DIR
  try {
    delete process.env.CLAUDE_CONFIG_DIR
    const r = discover.claudeDirsOf([], process.env.CLAUDE_CONFIG_DIR, fake)
    const roots = configureRoots({ claude: r.dirs })
    assert.equal(roots.claude[0], path.join(abs, 'projects'))
    assert.equal(discover.claudeJsonPathOf(path.dirname(roots.claude[0]), require('os').homedir()), path.join(abs, '.claude.json'))
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = saved
    configureRoots()
  }
})

test('findTranscripts walks recursively, matches by name, and never follows symlinks', async (t) => {
  const dir = tmpDir('disc')
  const root = path.join(dir, 'projects')
  fs.mkdirSync(path.join(root, 'p', 'sub'), { recursive: true })
  fs.writeFileSync(path.join(root, 'p', 'a.jsonl'), '')
  fs.writeFileSync(path.join(root, 'p', 'sub', 'b.jsonl'), '')
  fs.writeFileSync(path.join(root, 'p', 'c.txt'), '')
  const outside = path.join(dir, 'outside')
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside, 'z.jsonl'), '')
  const dirLink = trySymlink(outside, path.join(root, 'p', 'link'), 'dir')
  const fileLink = trySymlink(path.join(outside, 'z.jsonl'), path.join(root, 'p', 'l.jsonl'), 'file')
  const found = await findTranscripts(root, isClaudeTranscript)
  assert.deepEqual(found, [path.join(root, 'p', 'a.jsonl'), path.join(root, 'p', 'sub', 'b.jsonl')])
  // The walk is asserted everywhere; only the two links need a privilege this machine may
  // not have, and a run that could not lay them proves less rather than nothing.
  if (!dirLink || !fileLink) t.diagnostic('no symlinks here: the walk was checked without them')
  assert.deepEqual(await findTranscripts(path.join(dir, 'missing'), isClaudeTranscript), [])
})

test('name matchers and subagent detection', () => {
  assert.equal(isClaudeTranscript('x.jsonl'), true)
  assert.equal(isClaudeTranscript('x.json'), false)
  // A file Claude Code saved from a connector is the user's, whatever its name ends in; a project of that name is not.
  const claude = adapterFor('claude')
  assert.equal(claude.matches('data.jsonl', path.join('r', 'p.1a2b', 'connector-downloads', 'data.jsonl')), false)
  assert.equal(claude.matches('data.jsonl', path.join('r', 'p.1a2b', 'connector-downloads', 'sub', 'data.jsonl')), false)
  assert.equal(claude.matches('s.jsonl', path.join('r', '-home-u-connector-downloads', 's.jsonl')), true)
  assert.equal(isCodexRollout('rollout-2026-03-10T09-00-00-abc.jsonl'), true)
  assert.equal(isCodexRollout('notes.jsonl'), false)
  assert.equal(isClaudeSubagent(path.join('r', 's', 'sess', 'subagents', 'a.jsonl')), true)
  assert.equal(isClaudeSubagent(path.join('r', 's', 'sess.jsonl')), false)
})

test('scan walks every root, passes the context through, and is incremental', async () => {
  const dir = tmpDir('scan')
  const claudeHome = path.join(dir, 'claude-home')
  const codexHome = path.join(dir, 'codex-home')
  const T0 = Date.UTC(2026, 2, 10, 9, 0)
  const slugDir = path.join(claudeHome, 'projects', '-home-tester-proj-alpha')
  const main = path.join(slugDir, 'sess-0001.jsonl')
  const sub = path.join(slugDir, 'sess-0001', 'subagents', 'agent-a1.jsonl')
  fs.mkdirSync(path.dirname(sub), { recursive: true })
  fs.writeFileSync(main, [
    claudeLine({ id: 'm1', ts: T0, usage: { input: 10, output: 5 }, final: true }),
    claudeLine({ id: 'm2', ts: T0 + 60_000, usage: { input: 20, output: 5 }, final: true }),
  ].map((l) => `${l}\n`).join(''))
  fs.writeFileSync(sub, `${claudeLine({ id: 's1', ts: T0 + 1000, sessionId: null, usage: { input: 7 }, final: true })}\n`)
  const archived = path.join(codexHome, 'archived_sessions', '2026', '03', '10')
  fs.mkdirSync(path.join(codexHome, 'sessions'), { recursive: true })
  fs.mkdirSync(archived, { recursive: true })
  const rollout = path.join(archived, 'rollout-2026-03-10T09-00-00-thread-0001.jsonl')
  fs.writeFileSync(rollout, [
    codexMeta({ ts: T0, id: 'thread-0001' }),
    codexTurnContext(T0, 'gpt-5.4'),
    codexTokenCount({ ts: T0 + 5000, total: { input: 80, output: 20, total: 100 } }),
  ].map((l) => `${l}\n`).join(''))
  // Decoys: a stray file outside every root, and a non-transcript inside one.
  fs.writeFileSync(path.join(dir, 'stray.jsonl'), `${claudeLine({ id: 'x', ts: T0, usage: { input: 999 } })}\n`)
  fs.writeFileSync(path.join(slugDir, 'notes.txt'), 'not a transcript')

  configureRoots({ claude: [claudeHome], codex: [codexHome] })
  const agg = new Aggregator()
  const progress: number[] = []
  const counted = await scan(agg, {
    ctx: { attribution: 'session', projectSalt: 'salt', hashProjects: false },
    onProgress: (p) => progress.push(p.done),
  })
  assert.equal(counted, 4)
  assert.deepEqual(progress, [1, 2, 3])
  assert.deepEqual([...agg.cursors.keys()].sort(), [main, sub, rollout].sort())
  for (const cur of agg.cursors.values()) {
    assert.equal(typeof cur.mtime, 'number')
    assert.equal(cur.offset, cur.size)
  }
  const bySource = new Map(agg.all().map((b) => [`${b.source}:${b.isSub}`, b]))
  assert.equal(bySource.get('claude:false')!.input, 30)
  assert.equal(bySource.get('claude:true')!.input, 7)
  assert.equal(bySource.get('codex:false')!.input, 80)
  const sessions = new Map(agg.sessions().map((s) => [s.sessionId, s]))
  assert.equal(sessions.get('agent-a1')!.parent, 'sess-0001')
  assert.equal(sessions.get('agent-a1')!.isSub, true)
  // 1.14 P4 (pinned and changed: the records hold the folder's key, the label table its name — §3 A1, §0a.6). The
  // Claude session, its subagent and the Codex rollout of another folder: two keys; the names only in the label table.
  const alpha = projectKeyOf('salt', '-home-tester-proj-alpha')
  const beta = projectKeyOf('salt', '-home-tester-proj-beta')
  assert.equal(sessions.get('sess-0001')!.project, alpha)
  assert.equal(sessions.get('agent-a1')!.project, alpha)
  assert.equal(sessions.get('thread-0001')!.project, beta)
  assert.equal(agg.projectLabelOf(alpha), 'proj-alpha')
  assert.equal(agg.projectLabelOf(beta), 'proj-beta')
  assert.equal(agg.attribution, 'session')

  // Nothing changed: nothing counted, and the pre-filter leaves the cursors as they were.
  const before = JSON.stringify([...agg.cursors.values()])
  assert.equal(await scan(agg, { ctx: { attribution: 'session', projectSalt: 'salt', hashProjects: false } }), 0)
  assert.equal(JSON.stringify([...agg.cursors.values()]), before)

  // Appended lines are picked up; `files` narrows the sweep and ignores paths outside the roots.
  fs.appendFileSync(main, `${claudeLine({ id: 'm3', ts: T0 + 120_000, usage: { input: 1 }, final: true })}\n`)
  fs.appendFileSync(rollout, `${codexTokenCount({ ts: T0 + 9000, total: { input: 100, output: 30, total: 130 }, last: { input: 20, output: 10, total: 30 } })}\n`)
  const n = await scan(agg, { files: [main, rollout, path.join(dir, 'stray.jsonl')], ctx: { attribution: 'session', projectSalt: 'salt', hashProjects: false } })
  assert.equal(n, 2)
  assert.equal(agg.sum('2026-03-01', '2026-03-31', { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' }).requests, 6)
  assert.equal(agg.cursors.get(rollout)!.lastTotal, 130)

  // A rewritten rollout (new inode, shorter) is read from the start with neutral fork state.
  const tmp = path.join(archived, 'rewrite.tmp')
  fs.writeFileSync(tmp, [
    codexMeta({ ts: T0, id: 'thread-0001' }),
    codexTurnContext(T0, 'gpt-5.4'),
    codexTokenCount({ ts: T0 + 5000, total: { input: 8, output: 2, total: 10 } }),
  ].map((l) => `${l}\n`).join(''))
  fs.renameSync(tmp, rollout)
  await scan(agg, { files: [rollout] })
  assert.equal(agg.cursors.get(rollout)!.lastTotal, 10)
  assert.equal(agg.cursors.get(rollout)!.replayDone, true)

  // Without a context the scan records no sessions for a file it meets for the first time.
  const plain = new Aggregator()
  await scan(plain)
  assert.equal(plain.sessions().length, 0)
  assert.equal(plain.attribution, 'none')
})

test('rootOf classifies a path by the configured roots', () => {
  const dir = tmpDir('disc')
  const c = path.join(dir, 'c')
  const x = path.join(dir, 'x')
  configureRoots({ claude: [c], codex: [x] })
  assert.deepEqual(rootOf(path.join(c, 'projects', 'p', 'a.jsonl')), { source: 'claude', root: path.join(c, 'projects') })
  assert.deepEqual(rootOf(path.join(x, 'sessions', '2026', 'r.jsonl')), { source: 'codex', root: path.join(x, 'sessions') })
  assert.equal(rootOf(path.join(c, 'projectsX', 'a.jsonl')), null)
  assert.equal(rootOf(path.join(dir, 'elsewhere.jsonl')), null)
})

test('the roots and the transcript predicate are the registry\'s: every provider\'s roots in its order, and a file below a root counts only when its adapter takes it (2.0 §3 A3 rules 5 and 7)', () => {
  const dir = tmpDir('disc')
  const c = path.join(dir, 'c')
  const x = path.join(dir, 'x')
  // 2.0 P5 (pinned and changed: a third provider — Gemini CLI's `.gemini` directory, its root the `tmp/` below it).
  const g = path.join(dir, 'g', '.gemini')
  const r = configureRoots({ claude: [c], codex: [x], gemini: [g] })
  // The record has an entry for every provider; allRoots() is their concatenation in registry order —
  // the watchers', the dashboard's and the diagnostics' list.
  assert.deepEqual(Object.keys(r).sort(), [...SOURCES].sort())
  assert.deepEqual(allRoots(), SOURCES.flatMap(rootsFor))
  // 2.1.3 F5 (review R1-2, pinned and changed: archived_sessions/ only when it exists).
  assert.deepEqual(allRoots(), [path.join(c, 'projects'), path.join(x, 'sessions'), path.join(x, 'archived_sessions'), path.join(g, 'tmp')])
  // A provider the record leaves out gets its default (the environment, else the home) — never another's.
  const partial = configureRoots({ codex: [x] })
  assert.deepEqual(partial.codex, [path.join(x, 'sessions'), path.join(x, 'archived_sessions')])
  assert.notDeepEqual(partial.claude, partial.codex)
  assert.notDeepEqual(partial.gemini, partial.codex)
  configureRoots({ claude: [c], codex: [x], gemini: [g] })
  // The predicate: the root's provider, and its adapter's matches(name, file).
  assert.equal(transcriptSourceOf(path.join(c, 'projects', 'p', 'a.jsonl')), 'claude')
  assert.equal(transcriptSourceOf(path.join(x, 'sessions', '2026', 'rollout-2026-03-10T09-00-00-a.jsonl')), 'codex')
  assert.equal(transcriptSourceOf(path.join(x, 'sessions', '2026', 'notes.jsonl')), null, 'Codex takes rollouts only')
  assert.equal(transcriptSourceOf(path.join(c, 'projects', 'p', 'a.json')), null)
  assert.equal(transcriptSourceOf(path.join(dir, 'elsewhere.jsonl')), null)
  // Gemini CLI: a chat recording of a main session or of a subagent — and none of the other `.jsonl` below its tmp/
  // (2.0 Review 1 F2: the watchers' events go through this predicate).
  assert.equal(transcriptSourceOf(path.join(g, 'tmp', 'app', 'chats', 'session-2026-09-30T12-00-0a1b2c3d.jsonl')), 'gemini')
  assert.equal(transcriptSourceOf(path.join(g, 'tmp', 'app', 'chats', 'parent', 'child.jsonl')), 'gemini')
  assert.equal(transcriptSourceOf(path.join(g, 'tmp', 'app', 'checkpoints', 'x.jsonl')), null)
  assert.equal(transcriptSourceOf(path.join(g, 'tmp', 'app', 'chats', 'session-x.jsonl.tmp-77')), null)
  assert.equal(transcriptSourceOf(path.join(g, 'tmp', 'app', 'logs.json')), null)
  // A recording-shaped path outside the configured root is no one's.
  assert.equal(transcriptSourceOf(path.join(dir, 'other', '.gemini', 'tmp', 'app', 'chats', 'session-x.jsonl')), null)
})

test('the scan of a file list applies the adapter\'s predicate as the walk does: a .jsonl its provider refuses is not read (2.0 §3 A3 rule 7)', async () => {
  const dir = tmpDir('scan')
  const codexHome = path.join(dir, 'codex-home')
  const day = path.join(codexHome, 'sessions', '2026', '03', '10')
  fs.mkdirSync(day, { recursive: true })
  const T0 = Date.UTC(2026, 2, 10, 9, 0)
  const lines = [
    codexMeta({ ts: T0, id: 'thread-0007', cwd: '/home/tester/proj' }),
    codexTurnContext(T0, 'gpt-5.4'),
    codexTokenCount({ ts: T0 + 5000, total: { input: 80, output: 20, total: 100 } }),
  ].map((l) => `${l}\n`).join('')
  const rollout = path.join(day, 'rollout-2026-03-10T09-00-00-thread-0007.jsonl')
  const notes = path.join(day, 'notes.jsonl')
  fs.writeFileSync(rollout, lines)
  fs.writeFileSync(notes, lines)
  configureRoots({ claude: [path.join(dir, 'claude-home')], codex: [codexHome] })
  // The walk finds the rollout alone …
  const walked = new Aggregator()
  assert.equal(await scan(walked), 1)
  assert.deepEqual([...walked.cursors.keys()], [rollout])
  // … and a list naming both (a watcher's events) reads the same file and nothing else.
  const listed = new Aggregator()
  assert.equal(await scan(listed, { files: [notes, rollout] }), 1)
  assert.deepEqual([...listed.cursors.keys()], [rollout])
  assert.equal(listed.all().reduce((n, b) => n + b.input, 0), walked.all().reduce((n, b) => n + b.input, 0))
})

test('2.1.1 audit A1-1: a Codex rollout archived (renamed into archived_sessions/) and unarchived again is counted once — the cursor and the session record follow the file; a hard link (the old path still there) is read as a new file', async () => {
  const dir = tmpDir('scan')
  const codexHome = path.join(dir, 'codex-home')
  const day = path.join(codexHome, 'sessions', '2026', '03', '10')
  const archive = path.join(codexHome, 'archived_sessions')
  fs.mkdirSync(day, { recursive: true })
  fs.mkdirSync(archive, { recursive: true })
  const T0 = Date.UTC(2026, 2, 10, 9, 0)
  const name = 'rollout-2026-03-10T09-00-00-thread-0011.jsonl'
  const live = path.join(day, name)
  const archived = path.join(archive, name)
  fs.writeFileSync(live, [
    codexMeta({ ts: T0, id: 'thread-0011', cwd: '/home/tester/proj' }),
    codexTurnContext(T0, 'gpt-5.4'),
    codexTokenCount({ ts: T0 + 5000, total: { input: 800, output: 200, total: 1000 }, last: { input: 800, output: 200, total: 1000 } }),
    codexTokenCount({ ts: T0 + 9000, total: { input: 1600, output: 400, total: 2000 }, last: { input: 800, output: 200, total: 1000 } }),
  ].map((l) => `${l}\n`).join(''))
  configureRoots({ claude: [path.join(dir, 'claude-home')], codex: [codexHome], gemini: [path.join(dir, 'gemini-home')] })
  const ctx = { attribution: 'session' as const, projectSalt: 'salt', hashProjects: false }
  const agg = new Aggregator()
  const totals = (): { input: number; output: number; requests: number } => agg.all().reduce(
    (n, b) => ({ input: n.input + b.input, output: n.output + b.output, requests: n.requests + b.requests }),
    { input: 0, output: 0, requests: 0 })
  await scan(agg, { ctx })
  const first = totals()
  assert.deepEqual(first, { input: 1600, output: 400, requests: 2 })

  // Codex archives a thread by renaming its rollout: the same file, the same inode, another path.
  fs.renameSync(live, archived)
  await scan(agg, { ctx })
  assert.deepEqual(totals(), first, 'the archived rollout is not counted a second time')
  assert.deepEqual([...agg.cursors.keys()], [archived], 'one cursor, under the new path')
  assert.equal(agg.sessions().length, 1, 'one session record')
  // What the file gains after the move is read on from where the cursor stood.
  fs.appendFileSync(archived, `${codexTokenCount({ ts: T0 + 20_000, total: { input: 1700, output: 420, total: 2120 }, last: { input: 100, output: 20, total: 120 } })}\n`)
  await scan(agg, { files: [archived], ctx })
  assert.deepEqual(totals(), { input: 1700, output: 420, requests: 3 })

  // An unarchive renames it back: still counted once.
  fs.renameSync(archived, live)
  await scan(agg, { ctx })
  assert.deepEqual(totals(), { input: 1700, output: 420, requests: 3 })
  assert.deepEqual([...agg.cursors.keys()], [live])
  assert.equal(agg.sessions().length, 1)

  // A hard link leaves the old path in place: the new path is another file to the scan (its inode
  // is shared, but the cursor's own path still exists), so it is read from the start as before.
  const linked = new Aggregator()
  await scan(linked, { files: [live] })
  fs.linkSync(live, archived)
  await scan(linked, { files: [archived] })
  assert.deepEqual([...linked.cursors.keys()].sort(), [archived, live].sort())
})

test('2.1.3 F5 (review R1-5): a cursor taken over by a moved rollout leaves its gone mark behind — a watcher event\'s scan runs no sweep, and a roll-up before the next one pruned the cursor just moved', async () => {
  const dir = tmpDir('scan')
  const codexHome = path.join(dir, 'codex-home')
  const day = path.join(codexHome, 'sessions', '2026', '03', '10')
  const archive = path.join(codexHome, 'archived_sessions')
  fs.mkdirSync(day, { recursive: true })
  fs.mkdirSync(archive, { recursive: true })
  const T0 = Date.UTC(2026, 2, 10, 9, 0)
  const name = 'rollout-2026-03-10T09-00-00-thread-0015.jsonl'
  const live = path.join(day, name)
  const archived = path.join(archive, name)
  fs.writeFileSync(live, [
    codexMeta({ ts: T0, id: 'thread-0015', cwd: '/home/tester/proj' }),
    codexTurnContext(T0, 'gpt-5.4'),
    codexTokenCount({ ts: T0 + 5000, total: { input: 800, output: 200, total: 1000 }, last: { input: 800, output: 200, total: 1000 } }),
  ].map((l) => `${l}\n`).join(''))
  configureRoots({ claude: [path.join(dir, 'claude-home')], codex: [codexHome], gemini: [path.join(dir, 'gemini-home')] })
  const agg = new Aggregator()
  await scan(agg)
  // A sweep found the old path gone 46 days ago (the rollout lay where no root reached it), and now it is listed again.
  const now = Date.now()
  agg.cursors.get(live)!.goneSince = now - 46 * 86_400_000
  fs.renameSync(live, archived)
  await scan(agg, { files: [archived] })
  assert.deepEqual([...agg.cursors.keys()], [archived])
  assert.equal(agg.cursors.get(archived)!.goneSince, undefined, 'the moved cursor kept its old path\'s gone mark')
  agg.rollup(now, 45, 400, { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' })
  assert.ok(agg.cursors.has(archived), 'the roll-up pruned the cursor of a file that is there')
  fs.appendFileSync(archived, `${codexTokenCount({ ts: T0 + 9000, total: { input: 1600, output: 400, total: 2000 }, last: { input: 800, output: 200, total: 1000 } })}\n`)
  await scan(agg, { files: [archived] })
  assert.equal(agg.all().reduce((n, b) => n + b.input, 0), 1600, 'read on from where the cursor stood, not again')
})

test('2.1.1 audit A1-5: a watcher event naming a symlinked .jsonl is not read through the link — the walk skips links, and the scan of a file list agrees (privacy.md: symlinks are not followed while scanning)', async (t) => {
  const dir = tmpDir('scan')
  const claudeHome = path.join(dir, 'claude-home')
  const slugDir = path.join(claudeHome, 'projects', '-home-tester-proj')
  fs.mkdirSync(slugDir, { recursive: true })
  const outside = path.join(dir, 'outside.jsonl')
  fs.writeFileSync(outside, `${claudeLine({ id: 'o1', ts: Date.UTC(2026, 2, 10, 9), usage: { input: 999 }, final: true })}\n`)
  const link = path.join(slugDir, 'x.jsonl')
  if (!trySymlink(outside, link, 'file')) {
    t.skip('this file system does not do symlinks')
    return
  }
  configureRoots({ claude: [claudeHome], codex: [path.join(dir, 'codex-home')], gemini: [path.join(dir, 'gemini-home')] })
  assert.equal(transcriptSourceOf(link), 'claude', 'the watcher callback forwards the event')
  const walked = new Aggregator()
  assert.equal(await scan(walked), 0)
  const listed = new Aggregator()
  assert.equal(await scan(listed, { files: [link] }), 0)
  assert.equal(listed.all().reduce((n, b) => n + b.input, 0), 0, 'nothing is read through the link')
})

// 2.1.2 (pinned and changed), C4 (audit F-1): a cursor without the first record's time is taken over under its own name only.
test('2.1.2 C1 (audit L-1): a new rollout on the inode of a deleted one is read from its first byte — the take-over needs the same rollout: the same file name, or under another name the first record\'s time the cursor kept; a cursor without that time only under its own name', async () => {
  const dir = tmpDir('scan')
  const codexHome = path.join(dir, 'codex-home')
  const day = path.join(codexHome, 'sessions', '2026', '03', '11')
  fs.mkdirSync(day, { recursive: true })
  configureRoots({ claude: [path.join(dir, 'claude-home')], codex: [codexHome], gemini: [path.join(dir, 'gemini-home')] })
  const T0 = Date.UTC(2026, 2, 11, 9, 0)
  const rollout = (id: string, t0: number, turns: number): string => [
    codexMeta({ ts: t0, id }),
    codexTurnContext(t0, 'gpt-5.4'),
    ...Array.from({ length: turns }, (_, i) => codexTokenCount({
      ts: t0 + 1000 * (i + 1), total: { input: 100 * (i + 1), output: 10 * (i + 1), total: 110 * (i + 1) }, last: { input: 100, output: 10, total: 110 },
    })),
  ].map((l) => `${l}\n`).join('')
  const input = (agg: Aggregator): number => agg.all().reduce((n, b) => n + b.input, 0)
  /**
   * Rollout `a` read, then deleted, and `b` written — and `b` given `a`'s inode in the cursor (a file system that hands
   * the freed inode to the next file does exactly that; asked for here, so the test does not wait for the kernel).
   */
  const reuse = async (nameB: string, idB: string, t0B: number, stale?: (cur: Record<string, unknown>) => void): Promise<number> => {
    const a = path.join(day, 'rollout-2026-03-11T09-00-00-thread-0101.jsonl')
    const b = path.join(day, nameB)
    fs.writeFileSync(a, rollout('thread-0101', T0, 2))
    const agg = new Aggregator()
    await scan(agg)
    assert.equal(input(agg), 200)
    fs.rmSync(a)
    fs.writeFileSync(b, rollout(idB, t0B, 5))
    const cur = agg.cursors.get(a)!
    const st = fs.statSync(b)
    cur.ino = st.ino
    cur.dev = st.dev
    stale?.(cur as unknown as Record<string, unknown>)
    await scan(agg)
    const counted = input(agg) - 200
    fs.rmSync(b)
    return counted
  }
  // A new rollout (another thread, another name, another first record): all five turns of it — before, the first two
  // lines' worth of offset were skipped and its first turns went uncounted.
  assert.equal(await reuse('rollout-2026-03-11T10-00-00-thread-0202.jsonl', 'thread-0202', T0 + 3_600_000), 500)
  // The same rollout under another name (its first record the one the cursor kept): taken over, read on.
  assert.equal(await reuse('rollout-2026-03-11T09-00-00-thread-0101-moved.jsonl', 'thread-0101', T0), 300)
  // A cursor written without the first record's time has nothing to compare: under another name it is another file, read
  // from its first byte (2.1.1, and 2.1.2 before C4, took it over and skipped the first two turns: 300).
  assert.equal(await reuse('rollout-2026-03-11T10-00-00-thread-0303.jsonl', 'thread-0303', T0 + 3_600_000, (c) => { delete c.startTs }), 500)
})

test('2.1.2 C4 (audit F-1, found by the generated histories): a Gemini CLI recording deleted and a new one written on the inode it freed is read from its first byte — a Gemini read position has no first record\'s time, and was taken over by the new file, its first responses uncounted', async () => {
  const dir = tmpDir('scan')
  const geminiHome = path.join(dir, 'gemini-home')
  const chats = path.join(geminiHome, 'tmp', 'proj0', 'chats')
  fs.mkdirSync(chats, { recursive: true })
  configureRoots({ claude: [path.join(dir, 'claude-home')], codex: [path.join(dir, 'codex-home')], gemini: [geminiHome] })
  const T0 = Date.UTC(2026, 2, 11, 9, 0)
  const recording = (session: string, ids: string[]): string => [
    JSON.stringify({ sessionId: session, projectHash: 'synthetic', startTime: new Date(T0).toISOString(), lastUpdated: new Date(T0).toISOString(), kind: 'main' }),
    ...ids.map((id, i) => JSON.stringify({ id, timestamp: new Date(T0 + 60_000 * (i + 1)).toISOString(), type: 'gemini', content: [{ text: 'synthetic' }], tokens: { input: 100, output: 10, cached: 0, thoughts: 0, tool: 0, total: 110 }, model: 'gemini-2.5-pro' })),
  ].map((l) => `${l}\n`).join('')
  const input = (agg: Aggregator): number => agg.all().reduce((n, b) => n + b.input, 0)
  const a = path.join(chats, 'session-2026-03-11T09-00-0000000a.jsonl')
  const b = path.join(chats, 'session-2026-03-11T10-00-0000000b.jsonl')
  fs.writeFileSync(a, recording('00000000-0000-4000-8000-00000000000a', ['g-a1', 'g-a2']))
  const agg = new Aggregator()
  await scan(agg)
  assert.equal(input(agg), 200)
  // `a` deleted and `b` written on its inode — what a file system that hands the freed inode to the next file does; a
  // rename and a rewrite make it so here, without waiting for the kernel.
  const ino = fs.statSync(a).ino
  fs.renameSync(a, b)
  fs.writeFileSync(b, recording('00000000-0000-4000-8000-00000000000b', ['g-b1', 'g-b2', 'g-b3', 'g-b4', 'g-b5']))
  assert.equal(fs.statSync(b).ino, ino)
  await scan(agg)
  assert.equal(input(agg), 200 + 500, 'the new recording was read on from the deleted one\'s position')
})

test('2.1.2 C1 (audit A1-3): read positions are bounded — no position for a file that cannot be opened; a full sweep of a directory walked without a fault marks a gone file, finding it again clears the mark; 45 days gone, the roll-up replaces the position by a 48-bit fingerprint kept 13 months, so the file restored is not counted again; a missing or partly unreadable directory, and one no longer configured, mark nothing; an archived rollout is not gone', async (t) => {
  const { GONE_KEEP_MONTHS, GONE_PRUNE_DAYS } = await import('../src/agg')
  const DAY = 86_400_000
  const dir = tmpDir('scan')
  const claudeHome = path.join(dir, 'claude-home')
  const slugDir = path.join(claudeHome, 'projects', '-home-tester-proj')
  const codexHome = path.join(dir, 'codex-home')
  const codexDay = path.join(codexHome, 'sessions', '2026', '03', '12')
  fs.mkdirSync(slugDir, { recursive: true })
  fs.mkdirSync(codexDay, { recursive: true })
  fs.mkdirSync(path.join(codexHome, 'archived_sessions'), { recursive: true })
  const roots = { claude: [claudeHome], codex: [codexHome], gemini: [path.join(dir, 'gemini-home')] }
  configureRoots(roots)
  const T0 = Date.UTC(2026, 2, 12, 9, 0)
  const a = path.join(slugDir, 'aaaa-1.jsonl')
  const b = path.join(slugDir, 'bbbb-2.jsonl')
  const content = (id: string, input: number): string => `${claudeLine({ id, ts: T0, usage: { input, output: 1 }, final: true })}\n`
  fs.writeFileSync(a, content('msg_gone_a', 100))
  fs.writeFileSync(b, content('msg_gone_b', 10))
  const rollout = path.join(codexDay, 'rollout-2026-03-12T09-00-00-thread-0404.jsonl')
  fs.writeFileSync(rollout, [codexMeta({ ts: T0, id: 'thread-0404' }), codexTurnContext(T0, 'gpt-5.4'),
    codexTokenCount({ ts: T0 + 1000, total: { input: 7, output: 1, total: 8 }, last: { input: 7, output: 1, total: 8 } })].map((l) => `${l}\n`).join(''))
  const agg = new Aggregator()
  const input = (): number => agg.all().reduce((n, x) => n + x.input, 0)
  await scan(agg)
  assert.equal(input(), 117)

  // (a) A file that cannot be opened (no read permission) gets no read position; the next pass tries again.
  const locked = path.join(slugDir, 'cccc-3.jsonl')
  fs.writeFileSync(locked, content('msg_locked', 1000))
  fs.chmodSync(locked, 0o000)
  let canOpen = true
  try { fs.closeSync(fs.openSync(locked, 'r')) } catch { canOpen = false }
  if (!canOpen) {
    await scan(agg)
    assert.equal(agg.cursors.has(locked), false, 'a read position for a file that could not be opened')
  } else {
    t.diagnostic('running with the right to open any file: the no-position check is skipped')
  }
  fs.rmSync(locked)

  // Gone from a directory walked without a fault: marked once, with the sweep's time; the others are not.
  fs.rmSync(a)
  const before = Date.now()
  await scan(agg)
  const mark = agg.cursors.get(a)?.goneSince
  assert.ok(typeof mark === 'number' && mark >= before, String(mark))
  assert.equal(agg.cursors.get(b)?.goneSince, undefined)
  await scan(agg)
  assert.equal(agg.cursors.get(a)?.goneSince, mark, 'the mark keeps the first sweep that missed the file')

  // The archived rollout: renamed, taken over, listed — not gone.
  const archived = path.join(codexHome, 'archived_sessions', path.basename(rollout))
  fs.renameSync(rollout, archived)
  await scan(agg)
  assert.equal(agg.cursors.has(rollout), false)
  assert.equal(agg.cursors.get(archived)?.goneSince, undefined)
  assert.equal(input(), 117)

  // Found again (a share that was away): the mark goes.
  fs.writeFileSync(a, content('msg_gone_a', 100))
  await scan(agg)
  assert.equal(agg.cursors.get(a)?.goneSince, undefined)
  assert.equal(input(), 117, 'the same file read on, not again')
  fs.rmSync(a)
  await scan(agg)
  const since = agg.cursors.get(a)!.goneSince!

  // A directory with an unreadable directory below it is no complete walk: it marks nothing.
  const blocked = path.join(claudeHome, 'projects', '-home-tester-blocked')
  fs.mkdirSync(blocked)
  fs.chmodSync(blocked, 0o000)
  let blockedReadable = true
  try { fs.readdirSync(blocked) } catch { blockedReadable = false }
  fs.rmSync(b)
  await scan(agg)
  if (!blockedReadable) assert.equal(agg.cursors.get(b)?.goneSince, undefined, 'a partial walk marked a file gone')
  fs.chmodSync(blocked, 0o755)
  fs.rmdirSync(blocked)
  fs.writeFileSync(b, content('msg_gone_b', 10))
  await scan(agg)

  // A read position under a directory no longer configured, and one whose directory is missing: never marked.
  const elsewhere = path.join(dir, 'elsewhere', 'projects', '-home-x', 'dddd-4.jsonl')
  agg.cursors.set(elsewhere, { offset: 5, size: 5, ino: 1, dev: 1 })
  configureRoots({ ...roots, codex: [path.join(dir, 'codex-missing')] })
  await scan(agg)
  assert.equal(agg.cursors.get(elsewhere)?.goneSince, undefined)
  assert.equal(agg.cursors.get(archived)?.goneSince, undefined, 'a directory that is missing marked its files gone')
  configureRoots(roots)

  // 44 days gone: kept. 45 days: replaced by its fingerprint — the read position and what it carries go.
  const utc = { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' } as const
  agg.rollup(since + (GONE_PRUNE_DAYS - 1) * DAY, 45, 400, utc)
  assert.ok(agg.cursors.has(a))
  agg.rollup(since + GONE_PRUNE_DAYS * DAY, 45, 400, utc)
  assert.equal(agg.cursors.has(a), false)
  assert.ok(agg.cursors.has(b) && agg.cursors.has(elsewhere), 'a read position that is not gone was dropped')
  const snap = JSON.parse(JSON.stringify(agg.toSnapshot()))
  const months = Object.keys(snap.goneFiles ?? {})
  assert.deepEqual(months, [new Date(since + GONE_PRUNE_DAYS * DAY).toISOString().slice(0, 7)])
  // Packed: 6 bytes a file, base64 — never the path.
  assert.equal(Buffer.from(snap.goneFiles[months[0]], 'base64').length, 6)
  assert.equal(Object.keys(snap.cursors).includes(a), false, 'the snapshot keeps the dropped read position')
  assert.equal(JSON.stringify(snap.goneFiles).includes('aaaa'), false)

  // Restored from a backup into the same place: known by its fingerprint, not read, no new read position.
  const back = Aggregator.fromSnapshot(snap)
  fs.writeFileSync(a, content('msg_gone_a', 100))
  await scan(back)
  assert.equal(back.all().reduce((n, x) => n + x.input, 0), 117)
  assert.equal(back.cursors.has(a), false)
  await scan(back, { files: [a] })
  assert.equal(back.all().reduce((n, x) => n + x.input, 0), 117, 'a watcher event read the fingerprinted file')

  // After GONE_KEEP_MONTHS the fingerprint goes too: a file restored then is read again (docs/counting.md says so).
  back.rollup(since + GONE_PRUNE_DAYS * DAY + (GONE_KEEP_MONTHS + 1) * 31 * DAY, 45, 400, utc)
  assert.equal(back.toSnapshot().goneFiles, undefined)
  // A malformed table is read as none of it.
  const bad = Aggregator.fromSnapshot({ ...snap, goneFiles: { '2026-13': snap.goneFiles[months[0]], [months[0]]: 'AAAA', x: 5 } })
  assert.equal(bad.toSnapshot().goneFiles, undefined)
})

// 2.1.2 C3 (audit R-1): C1 turned every stored read position the re-read had none for into a fingerprint — a file the
// re-read could not open, or whose directory it could not walk, was then never read again, and every line appended to
// it (the session in use) was lost. The read positions are handed over as they were.
test('2.1.2 C1 (audit A1-3 with A3-2), 2.1.2 C3 (audit R-1, pinned and changed): a re-read hands over the read position of every file it did not meet as it was — the stored fingerprints carried, a position under a directory no longer configured kept; a file that is away is marked by the next complete sweep, and back it is read on from where it was, a line appended counted; a copy restored from a backup is not counted beside the history carried for it', async () => {
  const dir = tmpDir('scan')
  const claudeHome = path.join(dir, 'claude-home')
  const slugDir = path.join(claudeHome, 'projects', '-home-tester-proj')
  const away = path.join(dir, 'away')
  fs.mkdirSync(slugDir, { recursive: true })
  fs.mkdirSync(away)
  configureRoots({ claude: [claudeHome], codex: [path.join(dir, 'codex-home')], gemini: [path.join(dir, 'gemini-home')] })
  const ctx = { attribution: 'project', projectSalt: 'salt', hashProjects: true } as const
  const input = (a: Aggregator): number => a.all().reduce((n, b) => n + b.input, 0)
  const T0 = Date.UTC(2026, 2, 13, 9, 0)
  const gone = path.join(slugDir, 'eeee-5.jsonl')
  const copied = path.join(slugDir, 'eeee-7.jsonl')
  fs.writeFileSync(gone, `${claudeLine({ id: 'msg_carry_gone', ts: T0, usage: { input: 40, output: 1 }, final: true })}\n`)
  fs.writeFileSync(copied, `${claudeLine({ id: 'msg_carry_copy', ts: T0 + 60_000, usage: { input: 5, output: 1 }, final: true })}\n`)
  const stored = new Aggregator()
  await scan(stored)
  assert.equal(input(stored), 45)
  // A fingerprint the stored snapshot holds (a file gone 46 days, dropped by the roll-up's prune).
  const fingerprinted = path.join(slugDir, 'dddd-9.jsonl')
  stored.cursors.set(fingerprinted, { offset: 3, size: 3, ino: 3, dev: 1, goneSince: Date.now() - 46 * 86_400_000 })
  assert.equal(stored.pruneGoneFiles(Date.now()), 1)
  const elsewhere = path.join(dir, 'elsewhere', 'projects', '-home-x', 'ffff-6.jsonl')
  stored.cursors.set(elsewhere, { offset: 9, size: 9, ino: 2, dev: 1 })
  const goneCursor = { ...stored.cursors.get(gone)! }
  // Both files are away while the re-read reads (moved out of the configured directory).
  fs.renameSync(gone, path.join(away, 'eeee-5.jsonl'))
  fs.renameSync(copied, path.join(away, 'eeee-7.jsonl'))
  const reread = Aggregator.fromSnapshot(undefined, 'project')
  await scan(reread, { ctx })
  assert.equal(input(reread), 0)
  reread.carryHistory(Aggregator.carryFrom(JSON.parse(JSON.stringify(stored.toSnapshot()))))
  assert.equal(input(reread), 45)
  assert.deepEqual(reread.cursors.get(gone), goneCursor, 'the read position was not handed over as it was')
  assert.equal(reread.isGoneFile('claude', gone), false, 'a file the re-read did not meet was fingerprinted')
  assert.equal(reread.isGoneFile('claude', fingerprinted), true, 'the stored fingerprints were not carried')
  assert.deepEqual(reread.cursors.get(elsewhere), { offset: 9, size: 9, ino: 2, dev: 1 })
  // Still away: the next sweep of the directory, walked without a fault, marks it — the roll-up's prune follows after 45 days.
  await scan(reread, { ctx })
  assert.equal(typeof reread.cursors.get(gone)?.goneSince, 'number')
  assert.equal(input(reread), 45)
  // Back (the same file): read on from where it was, not again; the mark goes; a line appended to it is counted.
  fs.renameSync(path.join(away, 'eeee-5.jsonl'), gone)
  await scan(reread, { ctx })
  assert.equal(reread.cursors.get(gone)?.goneSince, undefined)
  assert.equal(input(reread), 45, 'the file that came back was counted again')
  fs.appendFileSync(gone, `${claudeLine({ id: 'msg_carry_next', ts: T0 + 120_000, usage: { input: 7, output: 1 }, final: true })}\n`)
  await scan(reread, { ctx, files: [gone] })
  assert.equal(input(reread), 52, 'a line appended after the carry was not counted')
  // A copy restored from a backup (another file under the old path): read from its first line, and its reply — one the
  // carried history holds — known by its id, so it is not counted beside it.
  fs.copyFileSync(path.join(away, 'eeee-7.jsonl'), copied)
  assert.notEqual(fs.statSync(copied).ino, reread.cursors.get(copied)?.ino)
  await scan(reread, { ctx })
  assert.equal(input(reread), 52, 'a restored copy was counted beside the carried history')
  // The fingerprints go on through a second re-read.
  const again = Aggregator.fromSnapshot(undefined, 'project')
  again.carryHistory(Aggregator.carryFrom(JSON.parse(JSON.stringify(reread.toSnapshot()))))
  assert.equal(again.isGoneFile('claude', fingerprinted), true)
})

// 2.1.2 C3 (audit R-1): the reviewer's two faults — a directory that cannot be walked and a file that cannot be opened
// while the re-read reads, both passing. Under `max` (a switch) and under `before` (Re-read Token History, with the
// host's check of a path): the stored usage of the file stays, nothing is counted twice, and a reply appended later counts.
for (const mode of ['directory', 'file'] as const) {
  for (const rule of ['max', 'before'] as const) {
    test(`2.1.2 C3 (audit R-1): a ${mode} that cannot be read during a re-read (rule ${rule}) — the live transcript's read position is handed over, its stored usage kept, and a reply appended after the carry is counted`, async (t) => {
      const dir = tmpDir('scan')
      const readable = path.join(dir, 'claude-a')
      const faulty = path.join(dir, 'claude-b')
      const slugA = path.join(readable, 'projects', '-home-t-a')
      const slugB = path.join(faulty, 'projects', '-home-t-b')
      fs.mkdirSync(slugA, { recursive: true })
      fs.mkdirSync(slugB, { recursive: true })
      configureRoots({ claude: [readable, faulty], codex: [path.join(dir, 'cx')], gemini: [path.join(dir, 'gm')] })
      const ctx = { attribution: 'project', projectSalt: 'salt', hashProjects: true } as const
      const input = (a: Aggregator): number => a.all().reduce((n, b) => n + b.input, 0)
      const T0 = Date.now() - 3_600_000
      const other = path.join(slugA, 'other-1.jsonl')
      const live = path.join(slugB, 'live-1.jsonl')
      fs.writeFileSync(other, `${claudeLine({ id: 'm_other', ts: T0, usage: { input: 10, output: 1 }, final: true })}\n`)
      fs.writeFileSync(live, `${claudeLine({ id: 'm_live_1', ts: T0, usage: { input: 100, output: 1 }, final: true })}\n`)
      const stored = new Aggregator()
      await scan(stored)
      assert.equal(input(stored), 110)
      const snap = JSON.parse(JSON.stringify(stored.toSnapshot()))
      const blocked = mode === 'directory' ? path.join(faulty, 'projects') : live
      fs.chmodSync(blocked, 0o000)
      let faulted = false
      try {
        if (mode === 'directory') fs.readdirSync(blocked)
        else fs.closeSync(fs.openSync(blocked, 'r'))
      } catch { faulted = true }
      const reread = Aggregator.fromSnapshot(undefined, 'project')
      try {
        await scan(reread, { ctx })
      } finally {
        fs.chmodSync(blocked, mode === 'directory' ? 0o755 : 0o644)
      }
      if (!faulted) {
        t.skip('running with the right to read any file: the fault cannot be made')
        return
      }
      assert.equal(reread.cursors.has(live), false)
      reread.carryHistory(Aggregator.carryFrom(snap), Date.now(), rule, (f) => fs.existsSync(f))
      assert.equal(input(reread), 110, 'the stored usage of the file the re-read could not read was not kept')
      assert.equal(reread.isGoneFile('claude', live), false)
      assert.ok(reread.cursors.has(live))
      await scan(reread, { ctx })
      assert.equal(input(reread), 110, 'the file was counted again')
      fs.appendFileSync(live, `${claudeLine({ id: 'm_live_2', ts: T0 + 60_000, usage: { input: 7, output: 1 }, final: true })}\n`)
      await scan(reread, { ctx })
      await scan(reread, { ctx, files: [live] })
      assert.equal(input(reread), 117, 'the new reply in the live transcript was lost')
    })
  }
}

for (const rule of ['max', 'before'] as const) {
  test(`2.1.2 C4 (audit V-2): a Codex rollout archived between the stored save and the re-read (rule ${rule}), unarchived later — the stale read position of its old path is not handed over, so the unarchived file is read on from the re-read's position, not again from the stored one`, async () => {
    const dir = tmpDir('scan')
    const codexHome = path.join(dir, 'codex-home')
    const day = path.join(codexHome, 'sessions', '2026', '10', '01')
    const archive = path.join(codexHome, 'archived_sessions')
    fs.mkdirSync(day, { recursive: true })
    fs.mkdirSync(archive, { recursive: true })
    configureRoots({ claude: [path.join(dir, 'claude-home')], codex: [codexHome], gemini: [path.join(dir, 'gemini-home')] })
    const T0 = Date.now() - 3 * 3_600_000
    const name = 'rollout-2026-10-01T09-00-00-thread-v2.jsonl'
    const live = path.join(day, name)
    const archived = path.join(archive, name)
    const tc = (k: number): string => codexTokenCount({ ts: T0 + k * 60_000, total: { input: 1000 * k, output: 100 * k, total: 1100 * k }, last: { input: 1000, output: 100, total: 1100 } })
    fs.writeFileSync(live, [codexMeta({ ts: T0, id: 'thread-v2', cwd: '/home/t/p' }), codexTurnContext(T0, 'gpt-5.4'), tc(1), tc(2)].map((l) => `${l}\n`).join(''))
    const ctx = { attribution: 'project' as const, projectSalt: 'salt', hashProjects: true }
    const tot = (a: Aggregator) => a.all().reduce((n, b) => ({ input: n.input + b.input, requests: n.requests + b.requests }), { input: 0, requests: 0 })
    const stored = new Aggregator()
    await scan(stored)
    const snap = JSON.parse(JSON.stringify(stored.toSnapshot()))
    // Codex goes on, and archives the thread before the re-read reaches it.
    fs.appendFileSync(live, `${tc(3)}\n${tc(4)}\n`)
    fs.renameSync(live, archived)
    const reread = Aggregator.fromSnapshot(undefined, 'project')
    await scan(reread, { ctx })
    reread.carryHistory(Aggregator.carryFrom(snap), Date.now(), rule, (f) => fs.existsSync(f))
    assert.deepEqual([...reread.cursors.keys()], [archived], 'the stale read position of the old path was handed over')
    await scan(reread, { ctx })
    assert.deepEqual(tot(reread), { input: 4000, requests: 4 })
    // The user unarchives it.
    fs.renameSync(archived, live)
    await scan(reread, { ctx })
    assert.deepEqual(tot(reread), { input: 4000, requests: 4 }, 'the unarchived rollout was read again from the stored offset')
    fs.appendFileSync(live, `${tc(5)}\n`)
    await scan(reread, { ctx })
    assert.deepEqual(tot(reread), { input: 5000, requests: 5 })
  })
}

// 2.1.2 C5 (audit T-7): V-2's check matched by inode alone and did not ask whether the stored path was gone.
for (const rule of ['max', 'before'] as const) {
  test(`2.1.2 C5 (audit T-7): a second Codex directory on another device (a share), away during the re-read, whose stored rollout has the inode of a local one (rule ${rule}) — its read position is handed over, not taken for the local file; a rollout archived in between still is, also when a boot renumbered the disk's device`, async () => {
    const dir = tmpDir('scan')
    const local = path.join(dir, 'codex-local')
    const share = path.join(dir, 'codex-share')
    const localDay = path.join(local, 'sessions', '2026', '10', '01')
    const shareDay = path.join(share, 'sessions', '2026', '10', '01')
    fs.mkdirSync(localDay, { recursive: true })
    fs.mkdirSync(shareDay, { recursive: true })
    fs.mkdirSync(path.join(local, 'archived_sessions'), { recursive: true })
    configureRoots({ claude: [path.join(dir, 'claude-home')], codex: [local, share], gemini: [path.join(dir, 'gemini-home')] })
    const T0 = Date.now() - 3 * 3_600_000
    const tc = (k: number): string => codexTokenCount({ ts: T0 + k * 60_000, total: { input: 1000 * k, output: 100 * k, total: 1100 * k }, last: { input: 1000, output: 100, total: 1100 } })
    const rollout = (id: string, turns: number): string =>
      [codexMeta({ ts: T0, id, cwd: '/home/t/p' }), codexTurnContext(T0, 'gpt-5.4'), ...Array.from({ length: turns }, (_, i) => tc(i + 1))].map((l) => `${l}\n`).join('')
    const mine = path.join(localDay, 'rollout-2026-10-01T09-00-00-thread-t7a.jsonl')
    const theirs = path.join(shareDay, 'rollout-2026-10-01T09-00-00-thread-t7b.jsonl')
    fs.writeFileSync(mine, rollout('thread-t7a', 1))
    fs.writeFileSync(theirs, rollout('thread-t7b', 2))
    const ctx = { attribution: 'project' as const, projectSalt: 'salt', hashProjects: true }
    const stored = new Aggregator()
    await scan(stored)
    const snap = JSON.parse(JSON.stringify(stored.toSnapshot()))
    // Another file system numbers its files on its own: the share's rollout has the local one's inode, another device.
    const own = snap.cursors[mine]
    snap.cursors[theirs] = { ...snap.cursors[theirs], ino: own.ino, dev: own.dev + 1 }
    // The share is away during the re-read.
    const away = `${share}-away`
    fs.renameSync(share, away)
    const reread = Aggregator.fromSnapshot(undefined, 'project')
    let kept: unknown
    try {
      await scan(reread, { ctx })
      kept = reread.carryHistory(Aggregator.carryFrom(snap), Date.now(), rule, transcriptMayBeThere).keptByMax
    } finally {
      fs.renameSync(away, share)
    }
    assert.deepEqual([...reread.cursors.keys()].sort(), [mine, theirs].sort(), 'the share\'s read position was taken for the local file')
    assert.deepEqual(reread.cursors.get(theirs)?.offset, snap.cursors[theirs].offset)
    // Under before the share's rollout may be there: Codex keeps the larger of the two, its usage is not dropped.
    if (rule === 'before') assert.deepEqual(kept, [{ source: 'codex', files: 1 }])
    assert.equal(reread.all().reduce((n, b) => n + b.input, 0), 3000)

    // V-2's case under a renumbered device: the rollout archived between the save and the re-read, the stored read
    // position's device from the boot before — the stale position of the old path is still not handed over.
    const archived = path.join(local, 'archived_sessions', path.basename(mine))
    const snap2 = JSON.parse(JSON.stringify(stored.toSnapshot()))
    snap2.cursors[mine] = { ...snap2.cursors[mine], dev: snap2.cursors[mine].dev + 7 }
    fs.renameSync(mine, archived)
    const again = Aggregator.fromSnapshot(undefined, 'project')
    await scan(again, { ctx })
    again.carryHistory(Aggregator.carryFrom(snap2), Date.now(), rule, transcriptMayBeThere)
    assert.deepEqual([...again.cursors.keys()].sort(), [archived, theirs].sort(), 'the stale read position of the old path was handed over')
  })
}

for (const rule of ['max', 'before'] as const) {
  test(`2.1.2 C4 (audit V-3): a reply still streaming at the stored save, its transcript unreadable during the re-read (rule ${rule}) — the stored open message is carried, so its later lines add their growth, its tool call and its final mark as without a re-read`, async (t) => {
    const dir = tmpDir('scan')
    const home = path.join(dir, 'claude-home')
    const slug = path.join(home, 'projects', '-home-t-p')
    fs.mkdirSync(slug, { recursive: true })
    configureRoots({ claude: [home], codex: [path.join(dir, 'cx')], gemini: [path.join(dir, 'gm')] })
    const ctx = { attribution: 'project', projectSalt: 'salt', hashProjects: true } as const
    const T0 = Date.now() - 600_000
    const live = path.join(slug, 'live-1.jsonl')
    const other = path.join(slug, 'other-1.jsonl')
    fs.writeFileSync(other, `${claudeLine({ id: 'm_v3_other', ts: T0 - 3 * 86_400_000, usage: { input: 1, output: 1 }, final: true })}\n`)
    // The first content block of reply X: output so far 5, not final.
    fs.writeFileSync(live, `${claudeLine({ id: 'm_v3_X', ts: T0, usage: { input: 100, output: 5 } })}\n`)
    const stored = new Aggregator()
    await scan(stored)
    const snap = JSON.parse(JSON.stringify(stored.toSnapshot()))
    fs.chmodSync(live, 0o000)
    let faulted = false
    try { fs.closeSync(fs.openSync(live, 'r')) } catch { faulted = true }
    const reread = Aggregator.fromSnapshot(undefined, 'project')
    try {
      await scan(reread, { ctx })
    } finally {
      fs.chmodSync(live, 0o644)
    }
    if (!faulted) {
      t.skip('running with the right to read any file: the fault cannot be made')
      return
    }
    reread.carryHistory(Aggregator.carryFrom(snap), Date.now(), rule, (f) => fs.existsSync(f))
    // The rest of reply X: a tool_use block and the final usage.
    fs.appendFileSync(live, `${claudeLine({ id: 'm_v3_X', ts: T0 + 20_000, usage: { input: 100, output: 400 }, final: true, tools: [{ name: 'Bash' }] })}\n`)
    await scan(reread, { ctx, files: [live] })
    // The same files with no re-read at all.
    const plain = new Aggregator()
    await scan(plain)
    const tot = (a: Aggregator) => a.all().reduce((n, b) => ({ input: n.input + b.input, output: n.output + b.output, requests: n.requests + b.requests, final: n.final + b.outputFinal }), { input: 0, output: 0, requests: 0, final: 0 })
    assert.deepEqual(tot(reread), tot(plain))
    assert.deepEqual(tot(reread), { input: 101, output: 401, requests: 2, final: 2 })
    assert.equal(reread.claudeCopiesSkipped, 0, 'the later line was passed over as a copy')
    assert.equal(reread.tools().rows.filter((r) => r.name === 'Bash').reduce((n, r) => n + r.calls, 0), 1)
  })
}

// 2.1.2 C5 (audit B-2, found by the generated histories at 120 steps, seed 600098): a reply still being written whose first
// lines a fork copied, the original's directory unreadable during the re-read — the re-read holds the reply open at the
// copy's older figures while the carry keeps the stored, larger ones in the buckets.
for (const [rule, newInCell] of [['max', false], ['before', false], ['max', true]] as const) {
  test(`2.1.2 C5 (audit B-2): a reply both sides hold open, the re-read at a fork's older figures (rule ${rule}${newInCell ? ', a new reply of the re-read in the same hour' : ''}) — the open message takes the stored figures where the carry kept them in the buckets, so the original's next line adds only its growth`, async (t) => {
    const dir = tmpDir('scan')
    const home = path.join(dir, 'claude-home')
    const p0 = path.join(home, 'projects', '-home-t-p0')
    const p1 = path.join(home, 'projects', '-home-t-p1')
    fs.mkdirSync(p0, { recursive: true })
    fs.mkdirSync(p1, { recursive: true })
    configureRoots({ claude: [home], codex: [path.join(dir, 'cx')], gemini: [path.join(dir, 'gm')] })
    const attribution = rule === 'max' ? 'project' : 'none'
    const ctx = { attribution, projectSalt: 'salt', hashProjects: true } as const
    // Ten minutes into an hour two hours back: X and Y share one hour.
    const T0 = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 2 * 3_600_000 + 600_000
    const x = (output: number, final = false): string => `${claudeLine({ id: 'm_b2_X', ts: T0, final, cwd: null, sessionId: null, usage: { input: 100, output } })}\n`
    const original = path.join(p0, 'sess-a.jsonl')
    const fork = path.join(p1, 'sess-b.jsonl')
    fs.writeFileSync(original, x(14) + x(228))
    const stored = new Aggregator()
    await scan(stored)
    // claude --resume --fork-session: the conversation so far copied into a new transcript; the original goes on.
    fs.copyFileSync(original, fork)
    fs.appendFileSync(original, x(442))
    await scan(stored)
    const snap = JSON.parse(JSON.stringify(stored.toSnapshot()))
    // Written in the fork after the save, in the same hour: the re-read's figure of that cell is the larger one.
    if (newInCell) fs.appendFileSync(fork, `${claudeLine({ id: 'm_b2_Y', ts: T0 + 1000, final: true, cwd: null, sessionId: null, usage: { input: 10, output: 1000 } })}\n`)
    fs.chmodSync(p0, 0o000)
    const reread = Aggregator.fromSnapshot(undefined, attribution)
    try {
      if (fs.existsSync(original)) { t.skip('running with the right to read any file: the fault cannot be made'); return }
      await scan(reread, { ctx })
      // The host's order: the carry right after the re-read, the directory still unreadable.
      reread.carryHistory(Aggregator.carryFrom(snap), Date.now(), rule, transcriptMayBeThere)
    } finally {
      fs.chmodSync(p0, 0o755)
    }
    const output = (a: Aggregator): number => a.all().reduce((n, b) => n + b.output, 0)
    assert.equal(output(reread), newInCell ? 228 + 1000 : 442, 'the carry: per cell the larger of the two')
    fs.appendFileSync(original, x(478, true))
    await scan(reread, { ctx })
    // The truth: X at its final 478 (and Y's 1000).
    assert.equal(output(reread), newInCell ? 478 + 1000 : 478, newInCell ? 'X\'s growth lost: the open message took figures the buckets do not hold' : 'X\'s growth counted from the fork\'s older figure')
    assert.equal(reread.all().reduce((n, b) => n + b.outputFinal, 0), newInCell ? 2 : 1)
  })
}

test('2.1.2 C4 (audit F-2, found by the generated histories): Re-read Token History (before) while a directory of transcripts cannot be walked — the host\'s check finds its files possibly there (the stat refused, not "no such file"), so the provider keeps the larger-of-two rule; its stored usage stays, and once the directory is readable the file is read on and a new reply counted once', async (t) => {
  const dir = tmpDir('scan')
  const readable = path.join(dir, 'claude-a')
  const faulty = path.join(dir, 'claude-b')
  const slugA = path.join(readable, 'projects', '-home-t-a')
  const slugB = path.join(faulty, 'projects', '-home-t-b')
  fs.mkdirSync(slugA, { recursive: true })
  fs.mkdirSync(slugB, { recursive: true })
  configureRoots({ claude: [readable, faulty], codex: [path.join(dir, 'cx')], gemini: [path.join(dir, 'gm')] })
  const ctx = { attribution: 'project', projectSalt: 'salt', hashProjects: true } as const
  const input = (a: Aggregator): number => a.all().reduce((n, b) => n + b.input, 0)
  const T0 = Date.now() - 3_600_000
  const other = path.join(slugA, 'other-1.jsonl')
  const live = path.join(slugB, 'live-1.jsonl')
  fs.writeFileSync(other, `${claudeLine({ id: 'm_f2_other', ts: T0, usage: { input: 10, output: 1 }, final: true })}\n`)
  fs.writeFileSync(live, `${claudeLine({ id: 'm_f2_live_1', ts: T0, usage: { input: 100, output: 1 }, final: true })}\n`)
  const stored = new Aggregator()
  await scan(stored)
  const snap = JSON.parse(JSON.stringify(stored.toSnapshot()))
  const blocked = path.join(faulty, 'projects')
  fs.chmodSync(blocked, 0o000)
  const reread = Aggregator.fromSnapshot(undefined, 'project')
  let existed: boolean
  let kept: unknown
  try {
    try { fs.readdirSync(blocked) } catch { /* the fault */ }
    if (fs.existsSync(path.join(blocked, '-home-t-b'))) {
      t.skip('running with the right to read any file: the fault cannot be made')
      return
    }
    await scan(reread, { ctx })
    // The host's order: the carry right after the re-read, the directory still unreadable.
    existed = fs.existsSync(live)
    kept = reread.carryHistory(Aggregator.carryFrom(snap), Date.now(), 'before', transcriptMayBeThere).keptByMax
  } finally {
    fs.chmodSync(blocked, 0o755)
  }
  assert.equal(existed, false, 'fs.existsSync says no file where the stat was refused')
  // 2.1.2 C4 (audit V-5): and the carry says which provider it kept on the larger of the two, and for how many files.
  assert.deepEqual(kept, [{ source: 'claude', files: 1 }])
  assert.equal(input(reread), 110, 'the stored usage of the file in the unreadable directory was dropped')
  await scan(reread, { ctx })
  assert.equal(input(reread), 110)
  fs.appendFileSync(live, `${claudeLine({ id: 'm_f2_live_2', ts: T0 + 60_000, usage: { input: 7, output: 1 }, final: true })}\n`)
  await scan(reread, { ctx })
  assert.equal(input(reread), 117)
})

test('2.1.2 C4 (audit F-2): transcriptMayBeThere — a file there, and one whose stat is refused, may be there; one gone from a directory that is there is not; one whose configured directory is away (a disk, a share) may be', (t) => {
  const dir = tmpDir('scan')
  const root = path.join(dir, 'claude-a')
  const away = path.join(dir, 'claude-away')
  const slug = path.join(root, 'projects', '-home-t-a')
  fs.mkdirSync(slug, { recursive: true })
  configureRoots({ claude: [root, away], codex: [path.join(dir, 'cx')], gemini: [path.join(dir, 'gm')] })
  const there = path.join(slug, 'there.jsonl')
  fs.writeFileSync(there, '\n')
  assert.equal(transcriptMayBeThere(there), true)
  assert.equal(transcriptMayBeThere(path.join(slug, 'gone.jsonl')), false)
  assert.equal(transcriptMayBeThere(path.join(root, 'projects', '-home-t-gone', 'gone.jsonl')), false)
  assert.equal(transcriptMayBeThere(path.join(away, 'projects', '-home-t-b', 'x.jsonl')), true)
  assert.equal(transcriptMayBeThere(path.join(dir, 'not-configured', 'x.jsonl')), false)
  fs.chmodSync(path.join(root, 'projects'), 0o000)
  try {
    if (fs.existsSync(slug)) { t.skip('running with the right to read any file'); return }
    assert.equal(transcriptMayBeThere(there), true)
  } finally {
    fs.chmodSync(path.join(root, 'projects'), 0o755)
  }
})

test('2.1.2 C4 (audit F-4, found by the generated histories): Re-read Token History (before) after a Codex rollout was archived and before its new path could be read — the stored read position of its old path, which no sweep found gone, keeps Codex on the larger-of-two rule; once readable, the rollout is taken over and read on, a new turn counted once', async (t) => {
  const dir = tmpDir('scan')
  const codexHome = path.join(dir, 'codex-home')
  const day = path.join(codexHome, 'sessions', '2026', '10', '01')
  const archive = path.join(codexHome, 'archived_sessions')
  fs.mkdirSync(day, { recursive: true })
  fs.mkdirSync(archive, { recursive: true })
  configureRoots({ claude: [path.join(dir, 'claude-home')], codex: [codexHome], gemini: [path.join(dir, 'gemini-home')] })
  const T0 = Date.now() - 3 * 3_600_000
  const tc = (k: number): string => codexTokenCount({ ts: T0 + k * 60_000, total: { input: 1000 * k, output: 100 * k, total: 1100 * k }, last: { input: 1000, output: 100, total: 1100 } })
  const rollout = (id: string, turns: number): string =>
    [codexMeta({ ts: T0, id, cwd: '/home/t/p' }), codexTurnContext(T0, 'gpt-5.4'), ...Array.from({ length: turns }, (_, i) => tc(i + 1))].map((l) => `${l}\n`).join('')
  const name = 'rollout-2026-10-01T09-00-00-thread-f4a.jsonl'
  const live = path.join(day, name)
  const archived = path.join(archive, name)
  fs.writeFileSync(live, rollout('thread-f4a', 2))
  fs.writeFileSync(path.join(day, 'rollout-2026-10-01T09-00-00-thread-f4b.jsonl'), rollout('thread-f4b', 1))
  const ctx = { attribution: 'project' as const, projectSalt: 'salt', hashProjects: true }
  const input = (a: Aggregator): number => a.all().reduce((n, b) => n + b.input, 0)
  const stored = new Aggregator()
  await scan(stored)
  assert.equal(input(stored), 3000)
  const snap = JSON.parse(JSON.stringify(stored.toSnapshot()))
  // Codex archives the thread; its new path cannot be read when the re-read comes.
  fs.renameSync(live, archived)
  fs.chmodSync(archived, 0o000)
  const reread = Aggregator.fromSnapshot(undefined, 'project')
  try {
    try { fs.closeSync(fs.openSync(archived, 'r')); t.skip('running with the right to read any file: the fault cannot be made'); return } catch { /* the fault */ }
    await scan(reread, { ctx })
    assert.equal(input(reread), 1000)
    // 2.1.2 C5 (audit T-4): counted as a file that may have moved, not as one that is there.
    assert.deepEqual(reread.carryHistory(Aggregator.carryFrom(snap), Date.now(), 'before', transcriptMayBeThere).keptByMax, [{ source: 'codex', files: 0, moved: 1 }])
  } finally {
    fs.chmodSync(archived, 0o644)
  }
  assert.equal(input(reread), 3000, 'the stored usage of the archived rollout was dropped')
  await scan(reread, { ctx })
  assert.equal(input(reread), 3000)
  fs.appendFileSync(archived, `${tc(3)}\n`)
  await scan(reread, { ctx })
  assert.equal(input(reread), 4000)
})

test('2.1.2 C5 (audit T-4): Re-read Token History (before) while one Gemini CLI project directory cannot be walked for good — a recording deleted elsewhere, which no sweep can mark gone, no longer keeps Gemini CLI on the larger of the two (it moves no recording): an older build\'s double count on the transcripts\' days is replaced; Codex still is kept, and the log says its files may have moved', async (t) => {
  const dir = tmpDir('scan')
  const gm = path.join(dir, 'gemini-home')
  const p0 = path.join(gm, 'tmp', 'proj0', 'chats')
  const p1 = path.join(gm, 'tmp', 'proj1', 'chats')
  fs.mkdirSync(p0, { recursive: true })
  fs.mkdirSync(p1, { recursive: true })
  configureRoots({ claude: [path.join(dir, 'claude-home')], codex: [path.join(dir, 'codex-home')], gemini: [gm] })
  const DAY = 86_400_000
  const realNow = Date.now
  let now = Date.UTC(2026, 5, 1, 12)
  Date.now = () => now
  const rec = (file: string, ts: number, k: number, n: number): void => {
    let body = `${JSON.stringify({ sessionId: `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`, projectHash: 'x', startTime: iso(ts), lastUpdated: iso(ts), kind: 'main' })}\n`
    for (let i = 0; i < n; i++) body += `${JSON.stringify({ id: `g-t4-${k}-${i}`, timestamp: iso(ts + i * 1000), type: 'gemini', content: [{ text: 's' }], tokens: { input: 100, output: 10, cached: 0, thoughts: 0, tool: 0, total: 110 }, model: 'gemini-2.5-pro' })}\n`
    fs.writeFileSync(file, body)
  }
  const old = path.join(p0, 'session-old.jsonl')
  const kept = path.join(p0, 'session-new.jsonl')
  rec(old, now - 40 * DAY, 1, 5)
  rec(kept, now - 2 * DAY, 2, 3)
  rec(path.join(p1, 'session-other.jsonl'), now - 3 * DAY, 3, 2)
  const blocked = path.join(gm, 'tmp', 'proj1')
  fs.chmodSync(blocked, 0o000)
  try {
    if (fs.existsSync(p1)) { t.skip('running with the right to read any file: the fault cannot be made'); return }
    const input = (a: Aggregator): number => a.all().filter((b) => b.source === 'gemini').reduce((n, b) => n + b.input, 0)
    const agg = Aggregator.fromSnapshot(undefined, 'none')
    await scan(agg)
    assert.equal(input(agg), 800)
    // An older build's double count on the day of the recording still on disk.
    agg.all().find((b) => b.source === 'gemini' && b.hour !== null && b.hour >= Math.floor((now - 3 * DAY) / 3_600_000))!.input += 1000
    // Gemini CLI's cleanup deletes the old recording; 60 days of sweeps and roll-ups cannot mark it gone (proj1 is not walked).
    fs.rmSync(old)
    for (let d = 0; d < 60; d++) {
      now += DAY
      await scan(agg)
      agg.rollup(now, 45, 400, { zone: 'utc', dayBoundaryHour: 0, startOfWeek: 'monday', hourCycle: 'h23' })
    }
    const snap = JSON.parse(JSON.stringify(agg.toSnapshot()))
    assert.equal(snap.cursors[old].goneSince, undefined, 'a sweep marked it gone after all')
    assert.equal(input(agg), 1800)
    const re = Aggregator.fromSnapshot(undefined, 'none')
    await scan(re)
    assert.equal(input(re), 300)
    const r = re.carryHistory(Aggregator.carryFrom(snap), now, 'before', transcriptMayBeThere)
    // 300 read again, the deleted recording's 500 kept before the first day; the 1000 replaced (C4 F-4 kept 1800).
    assert.equal(input(re), 800)
    assert.deepEqual(r.keptByMax, [])
  } finally {
    Date.now = realNow
    fs.chmodSync(blocked, 0o755)
  }
  // The log line: Codex's files that may have moved are named as such, beside files that are there.
  assert.equal(carryLogLine('before', { buckets: 1, tools: 0, sessions: 0, keptByMax: [{ source: 'claude', files: 1 }, { source: 'codex', files: 0, moved: 2 }] }),
    'Re-read: the stored history kept where the transcripts no longer hold it (before the first day they hold) — 1 bucket(s), 0 tool row(s), 0 session record(s). Kept by the larger of the two, as the files are there but were not read: claude (1 file(s)); as the files may have moved: codex (2 file(s)).')
})
