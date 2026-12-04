// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from 'fs'
import * as path from 'path'
import { ADAPTERS, SOURCES, adapterFor, tableOf } from './adapters/read'
import { Source } from './types'

/**
 * Two settings naming the same directory through a symlink or a trailing slash
 * would count every transcript twice — the realpath is the identity, when it
 * resolves; a directory that does not exist yet keeps its literal spelling so
 * diagnostics can still show it.
 */
function dedupe(roots: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const r of roots) {
    let key = path.resolve(r)
    try { key = fs.realpathSync(key) } catch { /* missing: literal path is the identity */ }
    if (seen.has(key)) continue
    seen.add(key)
    out.push(path.resolve(r))
  }
  return out
}

/**
 * Set on activation; changes require a window reload. Where a provider's transcripts live is
 * the adapter's answer (`src/adapters`); this module only resolves, dedupes and remembers it.
 */
const ROOTS: Record<Source, string[]> = tableOf(() => [] as string[])
/**
 * Derived exports for the callers that need one provider's directory by name — extension.ts's
 * `claudeDir` (credentials and settings.json follow Claude's root). 2.0 §3 A3 rule 5: no new caller
 * may use them; every other caller iterates the registry (`rootsFor`, `allRoots`) — test/adapters.test.ts
 * lists who may.
 */
export let CLAUDE_ROOTS: string[] = []
export let CODEX_ROOTS: string[] = []
/** First root of each tool — for callers that still expect a single directory. */
export let CLAUDE_ROOT = ''
export let CODEX_ROOT = ''

/**
 * 2.1.3 F1 (review R5-5): where Claude Code keeps its `.claude.json` for the Claude Code directory `claudeDir` — in the
 * home directory (`~/.claude.json`) while that directory is the default `~/.claude`, inside it once CLAUDE_CONFIG_DIR
 * (or `tokenPace.claudeDir`) moves it: Claude Code's documentation of the `.claude` directory, "If you set
 * CLAUDE_CONFIG_DIR, every ~/.claude path on this page lives under that directory instead. The same applies to
 * .claude.json, which otherwise sits at ~/.claude.json." Pure: the two directories are given.
 */
export function claudeJsonPathOf(claudeDir: string, home: string): string {
  return path.resolve(claudeDir) === path.resolve(home, '.claude')
    ? path.join(home, '.claude.json')
    : path.join(path.resolve(claudeDir), '.claude.json')
}

/**
 * 2.1.3 F1 (review R5-6): the `CLAUDE_CONFIG_DIR` entry of the Claude Code extension's VS Code setting
 * `claudeCode.environmentVariables` — the environment that extension starts Claude Code with. The setting is a list
 * (its documented default is `[]`) of `{ name, value }` entries; an object of names to values is taken as well. Of
 * several entries of that name the last counts. Only an absolute path counts, as the Claude Code extension applies it:
 * "A CLAUDE_CONFIG_DIR entry applies only when its value is an absolute path; the extension doesn't expand ~ and
 * ignores a relative value." Null for anything else; never throws.
 */
export function claudeConfigDirOfEnvSetting(setting: unknown): string | null {
  const dir = claudeConfigDirValueOfEnvSetting(setting)
  return dir === null ? null : path.resolve(dir)
}

/**
 * 2.1.3 FP (review R-3): that entry as Claude Code is started with it — trimmed, not resolved (a trailing separator or a
 * `..` segment kept) — for the Keychain item's name, which Claude Code derives from the variable's own string, as
 * `keychainService` hashes VS Code's own `CLAUDE_CONFIG_DIR`. Null exactly where `claudeConfigDirOfEnvSetting` is.
 */
export function claudeConfigDirValueOfEnvSetting(setting: unknown): string | null {
  let value: unknown
  try {
    if (Array.isArray(setting)) {
      for (const entry of setting) {
        if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
        const e = entry as { name?: unknown; value?: unknown }
        if (e.name === 'CLAUDE_CONFIG_DIR') value = e.value
      }
    } else if (setting !== null && typeof setting === 'object' && Object.prototype.hasOwnProperty.call(setting, 'CLAUDE_CONFIG_DIR')) {
      const o = setting as Record<string, unknown>
      value = o.CLAUDE_CONFIG_DIR
    }
  } catch {
    return null
  }
  if (typeof value !== 'string') return null
  const dir = value.trim()
  if (dir === '' || dir.includes('\0') || !path.isAbsolute(dir)) return null
  return dir
}

/**
 * 2.1.3 F1 (review R5-6): Claude Code's directories and where they come from — `tokenPace.claudeDir` when it names one;
 * else VS Code's own `CLAUDE_CONFIG_DIR` (no directory given: the registry reads the variable, `homesOf`); else the
 * `CLAUDE_CONFIG_DIR` entry of `claudeCode.environmentVariables` (`claudeConfigDirOfEnvSetting`), passed as the
 * variable would be; else none, and the registry's default `~/.claude` applies. Pure: the three inputs are given.
 */
export function claudeDirsOf(
  setting: readonly string[], env: string | undefined, claudeCodeEnv: unknown,
): { dirs: string[]; from: 'setting' | 'env' | 'claudeCode.environmentVariables' | 'default' } {
  if (setting.some((d) => d.trim() !== '')) return { dirs: [...setting], from: 'setting' }
  if (env !== undefined && env.trim() !== '') return { dirs: [], from: 'env' }
  const dir = claudeConfigDirOfEnvSetting(claudeCodeEnv)
  return dir === null ? { dirs: [], from: 'default' } : { dirs: [dir], from: 'claudeCode.environmentVariables' }
}

/** The configured roots of one provider, for callers that iterate the registry. */
export function rootsFor(source: Source): string[] {
  return ROOTS[source]
}

/** 2.0 §3 A3 rule 7: every provider's roots, in registry order — the watchers', the view's and the diagnostics' list. */
export function allRoots(): string[] {
  return SOURCES.flatMap(rootsFor)
}

/**
 * 2.0 §3 A3 rule 5: each provider's configured directories (`tokenPace.claudeDir`, `tokenPace.codexDir`, …;
 * absent or empty = the environment variable, else the default home) → its roots, deduped. Returns a copy.
 */
export function configureRoots(dirs: Partial<Record<Source, readonly string[]>> = {}): Record<Source, string[]> {
  for (const a of ADAPTERS) ROOTS[a.id] = dedupe(a.roots([...(dirs[a.id] ?? [])]))
  CLAUDE_ROOTS = ROOTS.claude
  CODEX_ROOTS = ROOTS.codex
  CLAUDE_ROOT = CLAUDE_ROOTS[0] ?? ''
  CODEX_ROOT = CODEX_ROOTS[0] ?? ''
  return tableOf((a) => [...ROOTS[a.id]])
}

configureRoots()

function under(file: string, root: string): boolean {
  const r = root.endsWith(path.sep) ? root : root + path.sep
  return file.startsWith(r)
}

/** Which tool a transcript path belongs to, by the configured roots; null when it is outside all of them. */
export function rootOf(file: string): { source: Source; root: string } | null {
  for (const a of ADAPTERS) {
    for (const root of ROOTS[a.id]) if (under(file, root)) return { source: a.id, root }
  }
  return null
}

/**
 * 2.0 §3 A3 rule 7: the provider whose transcript a path is — below one of its roots AND accepted by its
 * adapter's `matches(name, file)`; null otherwise. The one predicate of the watchers' events and the scan
 * of a file list, so neither lets in a file the walk would refuse.
 */
export function transcriptSourceOf(file: string): Source | null {
  const r = rootOf(file)
  return r !== null && adapterFor(r.source).matches(path.basename(file), file) ? r.source : null
}

/**
 * Collects transcript files below a root directory.
 *
 * Deliberately narrow: only `projects/` and `sessions/` are walked. That means
 * `~/.claude/ide/*.lock` (which holds an authToken in clear text) and
 * `~/.claude/sessions/*.key` (session keys) are never touched — not even
 * accidentally through a symlink.
 *
 * 2.0 §0a.8: Gemini CLI's root is `~/.gemini/tmp/` — never `~/.gemini` itself, where its credentials
 * (`oauth_creds.json`, `google_accounts.json`, the MCP and A2A tokens), `.env` and settings lie. Below
 * `tmp/` the walk lists directory names (it must, to find each project's `chats/`) and opens only what
 * the adapter's `matches(name, file)` takes — the chat recordings —, never `logs.json` (the prompts),
 * `shell_history`, `checkpoints/`, `memory/` or a session's own directory.
 */
export async function findTranscripts(root: string, match: (name: string, file: string) => boolean): Promise<string[]> {
  return (await walkTranscripts(root, match)).files
}

/**
 * 2.1.2 C1 (audit A1-3): `findTranscripts` with whether the walk was complete — every directory below the root, the root
 * included, listed without a fault. Only a complete walk may say that a file is gone.
 */
export async function walkTranscripts(
  root: string, match: (name: string, file: string) => boolean,
): Promise<{ files: string[]; complete: boolean }> {
  const out: string[] = []
  const stack = [root]
  let complete = true
  while (stack.length) {
    const dir = stack.pop()!
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      complete = false
      continue
    }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      // Do not follow symlinks: one could point out of projects/.
      if (e.isSymbolicLink()) continue
      if (e.isDirectory()) stack.push(p)
      else if (e.isFile() && match(e.name, p)) out.push(p)
    }
  }
  return { files: out.sort(), complete }
}

/**
 * The agent transcripts of one Claude session, workflow journals included: every transcript
 * directly in `<session>/subagents/` and in each `<session>/subagents/workflows/<wf>/`. For
 * polling a running session — a recursive watcher on Linux misses the files of a directory
 * made after it started — so two known levels are listed instead of a walk, and no link is
 * followed, as in the walk above.
 */
export async function agentTranscriptsOf(sessionFile: string): Promise<string[]> {
  if (!sessionFile.endsWith('.jsonl')) return []
  const isTranscript = adapterFor('claude').matches
  const out: string[] = []
  const list = async (dir: string, each: (e: fs.Dirent, p: string) => void): Promise<void> => {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) if (!e.isSymbolicLink()) each(e, path.join(dir, e.name))
  }
  const workflows: string[] = []
  await list(path.join(sessionFile.slice(0, -'.jsonl'.length), 'subagents'), (e, p) => {
    if (e.isFile() && isTranscript(e.name, p)) out.push(p)
    else if (e.isDirectory() && e.name === 'workflows') workflows.push(p)
  })
  for (const dir of workflows) {
    const runs: string[] = []
    await list(dir, (e, p) => { if (e.isDirectory()) runs.push(p) })
    for (const run of runs) await list(run, (e, p) => { if (e.isFile() && isTranscript(e.name, p)) out.push(p) })
  }
  return out.sort()
}

// The three predicates the registry answers, named per provider for the callers that ask
// about exactly one of them (diagnostics, tests). New code should ask the adapter.
// Claude's and Codex's predicates read the name alone, so the name stands for the path here.
export const isClaudeTranscript = (n: string) => adapterFor('claude').matches(n, n)
export const isCodexRollout = (n: string) => adapterFor('codex').matches(n, n)
/** Subagent transcripts live under .../<sessionId>/subagents/... */
export const isClaudeSubagent = (p: string) => adapterFor('claude').isSub(p)

/**
 * 2.1.2 C4 (audit F-2): whether a transcript the re-read did not read may still be there — the check *Re-read Token
 * History* asks of every stored read position it hands over (`Aggregator.carryHistory`, rule `before`). A file whose stat
 * succeeds is there; one whose stat is refused (a directory without the right to walk it, a file system that answers
 * EACCES or EPERM) may be — `fs.existsSync` said no for it, and the provider lost its stored usage from the re-read's
 * first day on while the read position, once the directory was readable again, resumed after it. "No such file" in a
 * configured directory that is there is gone; under a configured directory that is away itself (a disk, a share) it may
 * be there. A path under no configured directory is not asked about. Never reads a file.
 */
export function transcriptMayBeThere(file: string): boolean {
  try {
    fs.statSync(file)
    return true
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') return true
  }
  const r = rootOf(file)
  if (r === null) return false
  try {
    return !fs.statSync(r.root).isDirectory()
  } catch {
    return true
  }
}
