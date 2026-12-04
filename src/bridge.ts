// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Installer and uninstaller for the status-line bridge.
 *
 * This is the single riskiest thing the extension can do: it edits a file that
 * belongs to another program, and a botched edit costs the user their status
 * line. The rules are therefore narrow and all of them are testable pure
 * functions, with only the dialogs and the command registration in vscode glue:
 *
 *  • A settings.json that does not parse is never written to. Not repaired, not
 *    reformatted, not touched.
 *  • An existing status-line command is preserved by chaining, byte for byte —
 *    it is passed to the bridge script as one base64 argument (2.1.2 C2, audit
 *    A2-5: `-- --b64 <base64>`, characters no shell alters), so neither the shell
 *    that runs the command nor a second one re-tokenises it — and recorded
 *    verbatim so that "disconnect" restores exactly it.
 *  • A settings.json that is a symlink (dotfiles) is written through, never
 *    replaced; a link we cannot resolve is refused with an explanation.
 *  • The previous value is restored only while the installed command is still
 *    the one we wrote; if something else has taken the slot since, we refuse
 *    rather than overwrite a third party's configuration.
 *  • `settings.local.json` and managed settings can shadow the whole thing —
 *    that is reported as a state, not silently ignored.
 *  • 1.8 (§7a Q16): the installed command names the script's copy in the
 *    extension's storage, `<globalStorage>/statusline-bridge.js`, never the file
 *    inside the versioned extension folder an update removes. A command a 1.3–1.7
 *    install wrote is moved to the copy once, on activation — the same consented
 *    write, with the same backup, and only while the slot still holds it.
 *  • 1.8 (§7a Q11): the mirror keeps only the fields the reader takes; a wider one
 *    an older script wrote is narrowed on activation (`narrowMirrorFile`).
 */

import { execFile } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import { WriteConsent } from './consent'
import { showMessage, showPick } from './hostUi'
import { t } from './i18n'
import { BRIDGE_SCRIPT_NAME, MIRROR_SCHEMA_VERSION, narrowPayload, writeMirror } from './statuslineBridge'
import { isTempSiblingOf, MementoLike } from './storage'

export { BRIDGE_SCRIPT_NAME }

/** Memento key of the install record. Never deleted by "Clear Stored Data": it is the undo. */
export const BRIDGE_KEY = 'tokenPace.bridge'

/** Standalone: nothing was there. Preserve: chain the old command. Replace: drop it (backed up). */
export type BridgeMode = 'preserve' | 'replace' | 'standalone'

export type ShadowState = 'configuration-shadowed' | 'none'

export type SettingsRead =
  | { kind: 'ok'; settings: Record<string, unknown>; raw: string }
  | { kind: 'missing' }
  | { kind: 'unparsable'; error: string }

export interface BridgeRecord {
  /** The exact previous `statusLine` value, or undefined when there was none. */
  previous: unknown
  installedCommand: string
  at: number
}

export interface BridgePaths {
  /** Claude Code's settings file, usually ~/.claude/settings.json. */
  settingsFile: string
  /** Directory that file lives in — where settings.local.json would shadow it. */
  claudeDir: string
  /**
   * 1.8 §7a Q16: the script the installed command names — its copy in globalStorage,
   * `<globalStorage>/statusline-bridge.js`, which outlives an update of the extension.
   */
  script: string
  /**
   * 1.8 §7a Q16: the script as the extension ships it, `dist/statusline-bridge.js` inside the
   * versioned extension folder — the source of the copy, never named by a command.
   */
  bundle: string
  /** Absolute path of the mirror file inside globalStorage. */
  mirror: string
}

export interface PlanOptions {
  node: string
  script: string
  mirror: string
  mode: BridgeMode
  /** Which shell will run the installed command; injectable for tests. */
  platform?: string
}

export interface InstallPlan {
  newSettings: Record<string, unknown>
  previous: unknown
  command: string
  /** The slot already points at our script — nothing to do. */
  noop: boolean
}

/**
 * Reads Claude Code's settings.
 *
 * The raw text is kept because the backup must be a copy of the original bytes,
 * not of our re-serialisation: comments, key order and indentation are the
 * user's, and a backup that differs from the original is not a backup.
 */
export function readSettings(file: string): SettingsRead {
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return { kind: 'missing' }
  }
  if (raw.trim().length === 0) return { kind: 'ok', settings: {}, raw }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    return { kind: 'unparsable', error: (e as Error).message }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { kind: 'unparsable', error: t('settings.json does not contain a JSON object') }
  }
  return { kind: 'ok', settings: parsed as Record<string, unknown>, raw }
}

/**
 * Quotes one argument — since 2.1.2 one of the three paths — so that the shell which runs `statusLine.command` hands
 * it to the bridge script as a single, unaltered string.
 *
 * 2.1.2 C2 (audit A2-5): the previous status-line command no longer travels through this quoting (see
 * `bridgeCommand`), and on Windows no caret is written: inside double quotes cmd.exe, PowerShell and bash keep a caret
 * as a literal character, so the escape of 2.1.1 and before reached the script as part of the argument.
 */
export function shellQuote(value: string, platform: string = process.platform): string {
  if (platform === 'win32') {
    // Inside double quotes `& | < > ^` are literal to cmd.exe; a path holds no quote, a doubled one stays for safety.
    return `"${value.replace(/"/g, '""')}"`
  }
  // POSIX: single quotes protect everything but a single quote itself, which is
  // spliced in as '\'' — close, escaped quote, reopen.
  return `'${value.split("'").join("'\\''")}'`
}

/** 2.1.2 C2 (audit A2-5): the marker of the chained command's base64 form, `-- --b64 <base64>`. */
export const PREVIOUS_B64 = '--b64'

/**
 * The command string Claude Code will run on every status-line refresh.
 *
 * 2.1.2 C2 (audit A2-5): the three paths quoted by `shellQuote` (single quotes on macOS and Linux, so a `$` or a
 * backtick in a storage path is not expanded); the chained previous command as `-- --b64 <base64 of its UTF-8>` —
 * `[A-Za-z0-9+/=]` only, which cmd.exe, PowerShell and every POSIX shell pass on unchanged, where a quoted form had to
 * survive whichever shell Claude Code uses (2.1.1 and before: one shell-quoted argument, which on Windows reached the
 * script with a caret before every `& | < > ^`). The script decodes it and still reads the older form.
 */
export function bridgeCommand(
  node: string,
  script: string,
  mirror: string,
  previous?: string | null,
  platform: string = process.platform,
): string {
  const base = `${shellQuote(node, platform)} ${shellQuote(script, platform)} ${shellQuote(mirror, platform)}`
  return previous !== undefined && previous !== null && previous.length > 0
    ? `${base} -- ${PREVIOUS_B64} ${Buffer.from(previous, 'utf8').toString('base64')}`
    : base
}

/** The command of a `{ type: 'command', command: string }` entry, or null. */
export function statusLineCommandOf(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (v.type !== 'command') return null
  return typeof v.command === 'string' ? v.command : null
}

/** The four parts of a command `bridgeCommand` wrote; `rest` is `''` or ` -- <quoted previous>`, verbatim. */
export interface BridgeCommandParts {
  node: string
  script: string
  mirror: string
  rest: string
}

/**
 * 1.8 §7a Q16: a command in the shape `bridgeCommand` writes, taken apart — or null for any other
 * command. Only the three quoted paths are looked at; the chained previous command stays one
 * opaque string. 2.1.2 C2 (audit A2-5): the paths in double quotes (every command 2.1.1 and before wrote, and the
 * Windows form) or in POSIX single quotes (2.1.2's on macOS and Linux) — the three in one style.
 */
export function parseBridgeCommand(command: string): BridgeCommandParts | null {
  const double = /^"([^"]+)" "([^"]+)" "([^"]+)"((?: -- [\s\S]*)?)$/.exec(command)
  if (double !== null) return { node: double[1], script: double[2], mirror: double[3], rest: double[4] }
  const q = "'((?:[^']|'\\\\'')+)'"
  const single = new RegExp(`^${q} ${q} ${q}((?: -- [\\s\\S]*)?)$`).exec(command)
  if (single === null) return null
  const unquote = (s: string): string => s.split("'\\''").join("'")
  return { node: unquote(single[1]), script: unquote(single[2]), mirror: unquote(single[3]), rest: single[4] }
}

/** The file name of a path on either platform's separator. */
function baseName(p: string): string {
  return p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1)
}

/**
 * 1.8 §7a Q16: the command a 1.3–1.7 install wrote, moved to the script's copy — the same node,
 * the same mirror, the same chained previous command, byte for byte; only the script's path
 * changes. Null when `command` is not a bridge command, or already names `script`.
 */
export function migratedCommand(command: string, script: string): string | null {
  const parts = parseBridgeCommand(command)
  if (parts === null || parts.script === script || baseName(parts.script) !== BRIDGE_SCRIPT_NAME) return null
  // 2.1.2 C2 (audit A2-5): in the quoting the command was written with — double quotes as 1.3–2.1.1 wrote them.
  if (command.startsWith('"')) return `"${parts.node}" "${script}" "${parts.mirror}"${parts.rest}`
  return `${shellQuote(parts.node, 'linux')} ${shellQuote(script, 'linux')} ${shellQuote(parts.mirror, 'linux')}${parts.rest}`
}

/**
 * What the install would change. Pure, so the caller can show it before writing.
 *
 * Extra keys of an existing entry (`padding`, for instance) are carried over:
 * they are display preferences for the slot, not for the command we replace.
 */
export function planInstall(settings: Record<string, unknown>, opts: PlanOptions): InstallPlan {
  const previous = settings.statusLine
  const previousCommand = statusLineCommandOf(previous)

  if (previousCommand !== null && previousCommand.includes(opts.script)) {
    return { newSettings: settings, previous, command: previousCommand, noop: true }
  }

  // Only a plain command entry can be chained; anything else (a future entry
  // type, a bare string) is kept as the recorded previous value but not run.
  const chain = opts.mode === 'preserve' ? previousCommand : null
  const command = bridgeCommand(opts.node, opts.script, opts.mirror, chain, opts.platform ?? process.platform)

  const carried: Record<string, unknown> = {}
  if (typeof previous === 'object' && previous !== null && !Array.isArray(previous)) {
    for (const [k, v] of Object.entries(previous as Record<string, unknown>)) {
      if (k !== 'type' && k !== 'command') carried[k] = v
    }
  }

  return {
    newSettings: { ...settings, statusLine: { type: 'command', command, ...carried } },
    previous,
    command,
    noop: false,
  }
}

/** File name of the backup: `settings.json.token-pace-backup-<timestamp>`. */
export function backupNameFor(settingsFile: string, at: number): string {
  // Colons are illegal in Windows file names, so the ISO stamp is flattened.
  const stamp = new Date(at).toISOString().replace(/[:.]/g, '-')
  return `${settingsFile}.token-pace-backup-${stamp}`
}

/**
 * The path a write must actually land on.
 *
 * `~/.claude/settings.json` is often a symlink into a dotfiles repository
 * (stow, chezmoi). tmp + rename onto the link would silently replace the link
 * with a regular file: the user's dotfiles would keep their bytes but stop
 * reaching Claude Code, and disconnecting would not put the link back either.
 * So the real path is resolved first and both the backup and the new content go
 * there. A link whose target cannot be resolved is not written at all — where
 * it should point is a guess we are not entitled to make.
 */
export function resolveWriteTarget(file: string): { ok: true; file: string } | { ok: false; message: string } {
  try {
    fs.lstatSync(file)
  } catch {
    // Nothing there yet: the write creates the file exactly where we were told.
    return { ok: true, file }
  }
  try {
    return { ok: true, file: fs.realpathSync(file) }
  } catch (e) {
    return {
      ok: false,
      message: t(
        '{0} could not be resolved ({1}). It looks like a link whose target is missing, so it was left untouched — repair the link and try again.',
        file, (e as Error).message,
      ),
    }
  }
}

/**
 * tmp + rename, on the resolved path only: the caller passes what
 * `resolveWriteTarget` returned, so the temp file is a sibling of the real file
 * and the rename stays atomic on the same filesystem.
 */
function writeJsonAtomic(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  writeTextAtomic(file, `${JSON.stringify(value, null, 2)}\n`)
}

/**
 * 2.1.3 R4-3: the permission bits the rewritten file keeps — the target's own (a `settings.json` kept at 0600 because
 * its `env` block holds a key stays 0600), 0600 when there is none yet. The default mode, 0666 less the umask, made
 * such a file readable by every local user.
 */
function modeOf(file: string): number {
  try {
    return fs.statSync(file).mode & 0o777
  } catch {
    return 0o600
  }
}

/** A file written with `mode` whatever the umask says: created with it, then set to it (the umask only takes bits away). */
function writeWithMode(file: string, text: string, mode: number): void {
  fs.writeFileSync(file, text, { encoding: 'utf8', mode })
  fs.chmodSync(file, mode)
}

/** The prefix of every backup of `file` — `backupNameFor`'s name without its time. */
function backupPrefixOf(file: string): string {
  return `${path.basename(file)}.token-pace-backup-`
}

/**
 * 2.1.3 R4-3: a backup of the original bytes, readable by the user alone (0600: it is a whole copy of whatever
 * `settings.json` held, keys included), and the only one of this file — the older ones beside it go once this one is
 * written, so the copies do not pile up with every connect.
 */
function writeBackup(target: string, backup: string, raw: string): void {
  writeWithMode(backup, raw, 0o600)
  const dir = path.dirname(backup)
  const prefix = backupPrefixOf(target)
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) {
    if (!name.startsWith(prefix) || name === path.basename(backup)) continue
    try {
      // A real file only — never a folder or a link someone put there under that name.
      if (fs.lstatSync(path.join(dir, name)).isFile()) fs.unlinkSync(path.join(dir, name))
    } catch { /* an older copy that stays is no harm */ }
  }
}

/** Managed-settings locations that outrank the user's own file on each platform. */
export function managedSettingsPaths(
  platform: string = process.platform,
  env: Record<string, string | undefined> = process.env,
): string[] {
  if (platform === 'win32') {
    return [path.join(env.ProgramData ?? 'C:\\ProgramData', 'ClaudeCode', 'managed-settings.json')]
  }
  if (platform === 'darwin') return ['/Library/Application Support/ClaudeCode/managed-settings.json']
  return ['/etc/claude-code/managed-settings.json']
}

function hasStatusLine(file: string): boolean {
  const read = readSettings(file)
  return read.kind === 'ok' && read.settings.statusLine !== undefined
}

/**
 * Whether another settings file would win over the one we write.
 *
 * Claude Code merges `settings.local.json` and managed settings over the user
 * settings, so an install can be technically successful and have no effect at
 * all. Saying "installed" in that case would be a lie the user cannot check.
 */
export function detectShadowing(
  dir: string,
  managed: string[] = managedSettingsPaths(),
): ShadowState {
  const files = [path.join(dir, 'settings.local.json'), ...managed]
  for (const file of files) if (hasStatusLine(file)) return 'configuration-shadowed'
  return 'none'
}

/** Looks up `node` on PATH. execFile, never a shell: the result is run later. */
export function resolveNode(platform: string = process.platform): Promise<string | null> {
  return new Promise((resolve) => {
    const finder = platform === 'win32' ? 'where' : 'which'
    try {
      execFile(finder, ['node'], { timeout: 5_000, windowsHide: true }, (err, stdout) => {
        if (err) {
          resolve(null)
          return
        }
        const first = String(stdout).split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0)
        resolve(first ?? null)
      })
    } catch {
      resolve(null)
    }
  })
}

export type InstallResult =
  | {
    ok: true
    status: 'installed' | 'already'
    command: string
    backup: string | null
    shadowed: ShadowState
  }
  | {
    ok: false
    reason: 'restricted' | 'unparsable' | 'consent' | 'noNode' | 'writeFailed'
    message: string
  }

export interface InstallOptions {
  mode: BridgeMode
  /** Untrusted workspace: the whole feature is off, before anything is asked. */
  restricted: boolean
  memento: MementoLike
  now?: number
  /** Injectable for tests; production resolves `node` on PATH. */
  resolveNode?: () => Promise<string | null>
  log?: (msg: string) => void
}

function unparsableAnswer(file: string, error: string): InstallResult {
  return {
    ok: false,
    reason: 'unparsable',
    message: t('{0} is not valid JSON ({1}). It was left untouched — fix it and try again.', file, error),
  }
}

/**
 * Installs the bridge. The order is deliberate: refuse first, ask second, write
 * last, and never ask a question whose answer we would then have to decline.
 */
export async function install(
  paths: BridgePaths,
  opts: InstallOptions,
  consent: () => Promise<boolean>,
): Promise<InstallResult> {
  const log = opts.log ?? (() => {})
  const now = opts.now ?? Date.now()

  if (opts.restricted) {
    return {
      ok: false,
      reason: 'restricted',
      message: t('The status line bridge is disabled in Restricted Mode. Trust the workspace to use it.'),
    }
  }

  const first = readSettings(paths.settingsFile)
  if (first.kind === 'unparsable') return unparsableAnswer(paths.settingsFile, first.error)

  const target = resolveWriteTarget(paths.settingsFile)
  if (!target.ok) return { ok: false, reason: 'writeFailed', message: target.message }

  if (!(await consent())) {
    return { ok: false, reason: 'consent', message: t('The status line bridge needs your explicit consent.') }
  }

  const node = await (opts.resolveNode ?? (() => resolveNode()))()
  if (node === null || node.length === 0) {
    return {
      ok: false,
      reason: 'noNode',
      message: t('No "node" executable was found on PATH. Claude Code would have to run the bridge script itself, so install Node.js (or add it to PATH) and try again.'),
    }
  }

  // 2.1.3 R4-5: read again after the dialog and the lookup — Claude Code (/model, /config) or another editor may have
  // written the file while the dialog was open; the plan and the backup are made from what is there now.
  const read = readSettings(paths.settingsFile)
  if (read.kind === 'unparsable') return unparsableAnswer(paths.settingsFile, read.error)
  const settings = read.kind === 'ok' ? read.settings : {}

  // 1.8 §7a Q16: the slot still holds the command an older version of Token Pace wrote. It is
  // moved to the script's copy — never chained as somebody else's "previous" command, which would
  // run a second bridge from a folder an update removes.
  const record = opts.memento.get<BridgeRecord | undefined>(BRIDGE_KEY, undefined)
  const current = statusLineCommandOf(settings.statusLine)
  if (read.kind === 'ok' && record !== undefined && typeof record.installedCommand === 'string'
    && current !== null && current === record.installedCommand) {
    const next = migratedCommand(current, paths.script)
    if (next !== null) {
      const moved = await writeMigration(paths, opts.memento, read, record, next, now, log)
      if (moved.kind === 'failed') return { ok: false, reason: 'writeFailed', message: moved.message }
      return {
        ok: true, status: 'already', command: next,
        backup: moved.kind === 'migrated' ? moved.backup : null, shadowed: detectShadowing(paths.claudeDir),
      }
    }
  }

  // 1.8 §7a Q16: the copy the command names exists before the command does — Claude Code may run
  // it the moment settings.json changes.
  try {
    installBridgeScript(paths.bundle, paths.script)
  } catch (e) {
    return { ok: false, reason: 'writeFailed', message: t('Could not write {0}: {1}', paths.script, (e as Error).message) }
  }

  const plan = planInstall(settings, { node, script: paths.script, mirror: paths.mirror, mode: opts.mode })
  const shadowed = detectShadowing(paths.claudeDir)
  if (plan.noop) {
    log('Status line bridge: already installed, settings unchanged.')
    return { ok: true, status: 'already', command: plan.command, backup: null, shadowed }
  }

  let backup: string | null = null
  try {
    if (read.kind === 'ok') {
      backup = backupNameFor(target.file, now)
      writeBackup(target.file, backup, read.raw)
    }
    writeJsonAtomic(target.file, plan.newSettings)
  } catch (e) {
    return { ok: false, reason: 'writeFailed', message: t('Could not write {0}: {1}', paths.settingsFile, (e as Error).message) }
  }

  try {
    const record: BridgeRecord = { previous: plan.previous, installedCommand: plan.command, at: now }
    await opts.memento.update(BRIDGE_KEY, record)
  } catch (e) {
    // Without the record there is no exact undo, so the edit is rolled back
    // rather than left in place with no way home.
    try {
      if (backup !== null) fs.copyFileSync(backup, target.file)
    } catch { /* the backup itself is the fallback the message names */ }
    return {
      ok: false,
      reason: 'writeFailed',
      message: backup !== null
        ? t('The install could not be recorded ({0}); settings.json was restored from {1}.', (e as Error).message, backup)
        : t('The install could not be recorded ({0}); settings.json was restored.', (e as Error).message),
    }
  }

  log(`Status line bridge installed (${opts.mode}); backup: ${backup ?? 'none needed'}.`)
  return { ok: true, status: 'installed', command: plan.command, backup, shadowed }
}

export type RestoreResult =
  | { ok: true; restored: 'previous' | 'removed' }
  | { ok: false; reason: 'notInstalled' | 'unparsable' | 'changed' | 'writeFailed'; message: string }

/**
 * Puts back exactly what was there before, from the recorded value rather than
 * from the backup file: the backup is a whole file and may be older than other
 * edits the user made since.
 */
export async function restore(paths: BridgePaths, memento: MementoLike): Promise<RestoreResult> {
  const record = memento.get<BridgeRecord | undefined>(BRIDGE_KEY, undefined)
  if (!record || typeof record.installedCommand !== 'string') {
    return { ok: false, reason: 'notInstalled', message: t('Token Pace has not installed a status line.') }
  }

  const read = readSettings(paths.settingsFile)
  if (read.kind === 'unparsable') {
    return {
      ok: false,
      reason: 'unparsable',
      message: t('{0} is not valid JSON. It was left untouched.', paths.settingsFile),
    }
  }
  if (read.kind === 'missing') {
    await memento.update(BRIDGE_KEY, undefined)
    return { ok: true, restored: 'removed' }
  }

  const current = statusLineCommandOf(read.settings.statusLine)
  if (current !== record.installedCommand) {
    return {
      ok: false,
      reason: 'changed',
      message: t('The status line is no longer the one Token Pace installed, so nothing was changed. Edit settings.json yourself, or restore the backup written at install time.'),
    }
  }

  const next: Record<string, unknown> = { ...read.settings }
  if (record.previous === undefined) delete next.statusLine
  else next.statusLine = record.previous

  const target = resolveWriteTarget(paths.settingsFile)
  if (!target.ok) return { ok: false, reason: 'writeFailed', message: target.message }

  try {
    writeJsonAtomic(target.file, next)
  } catch (e) {
    return { ok: false, reason: 'writeFailed', message: t('Could not write {0}: {1}', paths.settingsFile, (e as Error).message) }
  }
  await memento.update(BRIDGE_KEY, undefined)
  return { ok: true, restored: record.previous === undefined ? 'removed' : 'previous' }
}

export interface BridgeState {
  installed: boolean
  shadowed: boolean
  /** Age of the mirror file, or null when there is none. */
  mirrorAgeMs: number | null
}

/**
 * 2.1.3 F3 (review R2-6): `state`'s last answer about the settings, with what it rests on — the paths and the record it
 * was asked with, and the stamp of every file it read or tested: settings.json, settings.local.json, the managed
 * settings, the script and the node the command names.
 */
let stateMemo: { key: string; files: string[]; stamps: string[]; installed: boolean; shadowed: boolean } | null = null

/** Forgets `state`'s memo — after the bridge's own install or restore. */
export function forgetState(): void {
  stateMemo = null
}

/** A file's inode, size and modification time; '' when it cannot be stat'ed. */
function stampOf(file: string): string {
  try {
    const st = fs.statSync(file)
    return `${st.ino}:${st.size}:${st.mtimeMs}`
  } catch {
    return ''
  }
}

/**
 * What the dashboard and the diagnostics report show about the bridge.
 *
 * 2.1.3 F3 (review R2-6): every view-model build asks — every five seconds while anything changes, in every window —, and
 * the settings files are read and parsed again only when one of the files the last answer rests on changed (its
 * stamp), or the record or the paths did. The stamps are taken before the reads: a write in between leaves an older
 * stamp, and the next call reads again. The mirror's age is the clock's, at every call.
 */
export function state(paths: BridgePaths, memento: MementoLike, now: number = Date.now()): BridgeState {
  const record = memento.get<BridgeRecord | undefined>(BRIDGE_KEY, undefined)
  const managed = managedSettingsPaths()
  const key = JSON.stringify([paths.settingsFile, paths.claudeDir, managed, record === undefined ? 0 : record.installedCommand ?? null])
  let installed: boolean
  let shadowed: boolean
  const memo = stateMemo
  if (memo !== null && memo.key === key && memo.files.every((file, i) => stampOf(file) === memo.stamps[i])) {
    installed = memo.installed
    shadowed = memo.shadowed
  } else {
    const files = [paths.settingsFile, path.join(paths.claudeDir, 'settings.local.json'), ...managed]
    const stamps = files.map(stampOf)
    const read = readSettings(paths.settingsFile)
    const current = read.kind === 'ok' ? statusLineCommandOf(read.settings.statusLine) : null
    // 1.8 §7a Q16: a command whose script is gone — the extension folder an update removed — runs
    // nothing; the command string alone is not the state. A command of another shape is judged by
    // the string, as before.
    const parts = current === null ? null : parseBridgeCommand(current)
    if (parts !== null) {
      for (const file of [parts.script, parts.node]) {
        files.push(file)
        stamps.push(stampOf(file))
      }
    }
    // 2.1.3 R4-8: nor does a command whose pinned node is gone — an nvm, fnm or volta switch removed it, and Claude Code
    // can start neither the bridge nor the status line it chains.
    installed = record !== undefined && typeof record.installedCommand === 'string'
      && current === record.installedCommand && (parts === null || (isFile(parts.script) && !nodeGone(parts.node)))
    shadowed = detectShadowing(paths.claudeDir, managed) === 'configuration-shadowed'
    stateMemo = { key, files, stamps, installed, shadowed }
  }

  let mirrorAgeMs: number | null = null
  try {
    mirrorAgeMs = Math.max(0, now - fs.statSync(paths.mirror).mtimeMs)
  } catch {
    mirrorAgeMs = null
  }

  return { installed, shadowed, mirrorAgeMs }
}

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

/**
 * 2.1.3 R4-8: whether the node a bridge command pins is an absolute path (as `which node` / `where node` gave it at
 * install) that names no file any more. A bare `node` is looked up by the shell and is never called gone.
 */
function nodeGone(node: string): boolean {
  return (path.posix.isAbsolute(node) || path.win32.isAbsolute(node)) && !isFile(node)
}

/** 2.1.3 R4-8: a bridge command with another node — the same script, mirror and chained command, in its own quoting. */
export function commandWithNode(command: string, node: string): string | null {
  const parts = parseBridgeCommand(command)
  if (parts === null) return null
  if (command.startsWith('"')) return `"${node}" "${parts.script}" "${parts.mirror}"${parts.rest}`
  return `${shellQuote(node, 'linux')} ${shellQuote(parts.script, 'linux')} ${shellQuote(parts.mirror, 'linux')}${parts.rest}`
}

// ---------------------------------------------------------------------------
// 1.8 §7a Q16: the script's copy in globalStorage, and the move of an older command to it
// ---------------------------------------------------------------------------

/** The file operations of the copy, injected so a test can see or break every one. */
export interface ScriptFs {
  statSync(file: string): { size: number; isFile(): boolean }
  readFileSync(file: string): Buffer
  copyFileSync(from: string, to: string): void
  renameSync(from: string, to: string): void
  unlinkSync(file: string): void
}

/**
 * Copies the shipped script to `script` — `<globalStorage>/statusline-bridge.js` — through a
 * temporary file beside it and a rename, so Claude Code never starts half a script (agentHook.ts's
 * `installHookScript`, for the bridge). The only write is inside the extension's storage. Throws when
 * the bundle is missing or the copy failed.
 */
export function installBridgeScript(bundle: string, script: string, io: ScriptFs = fs): void {
  if (!io.statSync(bundle).isFile()) throw new Error('the status line script is not a file')
  const tmp = `${script}.${process.pid}.tmp`
  try {
    io.copyFileSync(bundle, tmp)
    io.renameSync(tmp, script)
  } catch (err) {
    try { io.unlinkSync(tmp) } catch { /* never written */ }
    throw err
  }
}

/**
 * At activation: an existing copy is replaced by the shipped script when the two differ — in size
 * or in a byte —, so an update of the extension reaches the status line the user connected before
 * it. Nothing is written when there is no copy; the install and the move below make one. True when
 * it copied.
 */
export function refreshBridgeScript(bundle: string, script: string, io: ScriptFs = fs): boolean {
  let have: { size: number; isFile(): boolean }
  let ship: { size: number; isFile(): boolean }
  try {
    have = io.statSync(script)
    ship = io.statSync(bundle)
  } catch {
    return false
  }
  if (!have.isFile() || !ship.isFile()) return false
  if (have.size === ship.size && io.readFileSync(script).equals(io.readFileSync(bundle))) return false
  installBridgeScript(bundle, script, io)
  return true
}

export type MigrateResult =
  /** Nothing of ours to move: no record, no settings, or the slot holds somebody else's command. */
  | { kind: 'none' }
  /** The command names the copy already (a copy that had gone missing is put back). */
  | { kind: 'current'; copied: boolean }
  /** Another window moved the command; this window's record follows the file. */
  | { kind: 'recorded' }
  /** Moved: settings.json's `statusLine.command` names the copy now, the record says so too. */
  | { kind: 'migrated'; from: string; backup: string | null }
  /** Restricted Mode: the write waits for a trusted window (2.1.3 R4-8: `node` when it is the pinned node's repair). */
  | { kind: 'restricted'; node?: true }
  /** 2.1.3 R4-8: the pinned node is gone and `node` is not on the PATH either; the state reads not installed. */
  | { kind: 'nodeMissing' }
  | { kind: 'failed'; message: string; cause: string }

function causeOf(e: unknown): string {
  const code = (e as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' && /^[A-Z0-9_]{1,24}$/.test(code) ? code : 'error'
}

/**
 * settings.json with the one string replaced in its text: the JSON literal of `current` swapped for
 * the literal of `next`, every other byte — the user's indentation, key order and line breaks — as
 * it was. Null unless the literal stands exactly once and the result parses to `expected`; the
 * caller then writes the parsed value instead, as the install does.
 */
function replaceCommandText(raw: string, current: string, next: string, expected: unknown): string | null {
  const from = JSON.stringify(current)
  const at = raw.indexOf(from)
  if (at < 0 || raw.indexOf(from, at + from.length) >= 0) return null
  const text = `${raw.slice(0, at)}${JSON.stringify(next)}${raw.slice(at + from.length)}`
  try {
    return sameJson(JSON.parse(text), expected) ? text : null
  } catch {
    return null
  }
}

/** tmp + rename of a text, on the resolved path — `writeJsonAtomic` for bytes already made. */
function writeTextAtomic(file: string, text: string): void {
  const tmp = `${file}.token-pace.tmp`
  const mode = modeOf(file)
  try {
    // 2.1.3 R4-3: a leftover of an interrupted write keeps no mode of its own into this one.
    fs.rmSync(tmp, { force: true })
    writeWithMode(tmp, text, mode)
    fs.renameSync(tmp, file)
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* never written */ }
    throw e
  }
}

/**
 * The move itself, for the activation and for a reconnect: the copy first, then the backup of the
 * original bytes, then settings.json with only `statusLine.command` changed — in the file's own text
 * where the old command stands once, else re-serialised as the install writes it; either way every
 * other key of the file and of the entry as it was —, then the record; a record that cannot be
 * written puts the file back from the backup, as `install` does.
 */
async function writeMigration(
  paths: BridgePaths,
  memento: MementoLike,
  read: Extract<SettingsRead, { kind: 'ok' }>,
  record: BridgeRecord,
  next: string,
  now: number,
  log: (msg: string) => void,
  io: ScriptFs = fs,
  what?: (backup: string) => string,
): Promise<MigrateResult> {
  const from = parseBridgeCommand(record.installedCommand)?.script ?? ''
  const target = resolveWriteTarget(paths.settingsFile)
  if (!target.ok) return { kind: 'failed', message: target.message, cause: 'link' }
  try {
    installBridgeScript(paths.bundle, paths.script, io)
  } catch (e) {
    return { kind: 'failed', message: t('Could not write {0}: {1}', paths.script, (e as Error).message), cause: causeOf(e) }
  }
  const entry = read.settings.statusLine as Record<string, unknown>
  const expected = { ...read.settings, statusLine: { ...entry, command: next } }
  const backup = backupNameFor(target.file, now)
  try {
    writeBackup(target.file, backup, read.raw)
    const text = replaceCommandText(read.raw, record.installedCommand, next, expected)
    if (text !== null) writeTextAtomic(target.file, text)
    else writeJsonAtomic(target.file, expected)
  } catch (e) {
    return { kind: 'failed', message: t('Could not write {0}: {1}', paths.settingsFile, (e as Error).message), cause: causeOf(e) }
  }
  try {
    await memento.update(BRIDGE_KEY, { ...record, installedCommand: next })
  } catch (e) {
    try { fs.copyFileSync(backup, target.file) } catch { /* the backup itself is the fallback the message names */ }
    return {
      kind: 'failed',
      message: t('The install could not be recorded ({0}); settings.json was restored from {1}.', (e as Error).message, backup),
      cause: causeOf(e),
    }
  }
  log(what?.(backup) ?? `Status line bridge: the installed command now runs ${paths.script} instead of ${from}; backup: ${backup}.`)
  return { kind: 'migrated', from, backup }
}

/**
 * 1.8 §7a Q16, at activation: an install of 1.3–1.7 named `dist/statusline-bridge.js` inside the
 * versioned extension folder, which an update removes — the status line would then run a script that
 * is gone. When the slot still holds exactly the command Token Pace recorded, that command is moved
 * to the copy in globalStorage — the write the user consented to at install time, with the same backup
 * rule — once: afterwards the record names the copy. Nothing is written without a record, while the
 * slot holds anything else, into a settings.json that does not parse, or in Restricted Mode.
 */
export async function migrateBridge(
  paths: BridgePaths,
  memento: MementoLike,
  opts: {
    restricted: boolean; now?: number; log?: (msg: string) => void; io?: ScriptFs
    /** 2.1.3 R4-8: injectable for tests; production resolves `node` on PATH. */
    resolveNode?: () => Promise<string | null>
  },
): Promise<MigrateResult> {
  const log = opts.log ?? (() => {})
  const io = opts.io ?? fs
  const record = memento.get<BridgeRecord | undefined>(BRIDGE_KEY, undefined)
  if (!record || typeof record.installedCommand !== 'string') return { kind: 'none' }
  const read = readSettings(paths.settingsFile)
  if (read.kind !== 'ok') return { kind: 'none' }
  const current = statusLineCommandOf(read.settings.statusLine)
  if (current === null) return { kind: 'none' }
  if (current !== record.installedCommand) {
    // Another window of this machine moved it a moment ago: the file names the copy, the record of
    // this window still the old folder. Only the record changes.
    if (migratedCommand(record.installedCommand, paths.script) === current) {
      try {
        await memento.update(BRIDGE_KEY, { ...record, installedCommand: current })
      } catch {
        return { kind: 'none' }
      }
      log('Status line bridge: another window moved the installed command to the extension storage; the record follows it.')
      return { kind: 'recorded' }
    }
    return { kind: 'none' }
  }
  const parts = parseBridgeCommand(current)
  if (parts === null) return { kind: 'none' }
  if (parts.script === paths.script) {
    // Ours and current. A copy that went missing is put back: the command names it, and the copy is
    // the extension's own file.
    let copied = false
    if (!isFile(paths.script)) {
      try {
        installBridgeScript(paths.bundle, paths.script, io)
      } catch (e) {
        return { kind: 'failed', message: t('Could not write {0}: {1}', paths.script, (e as Error).message), cause: causeOf(e) }
      }
      log('Status line bridge: the script in the extension storage was missing and was copied again.')
      copied = true
    }
    // 2.1.3 R4-8: the node the command pins is gone (a version manager moved it): the slot gets the node on the PATH
    // now — the same consented write as the 1.8 move, with its backup, only `statusLine.command` changed.
    if (!nodeGone(parts.node)) return { kind: 'current', copied }
    if (opts.restricted) return { kind: 'restricted', node: true }
    const node = await (opts.resolveNode ?? (() => resolveNode()))()
    if (node === null || node.length === 0 || node === parts.node || nodeGone(node)) return { kind: 'nodeMissing' }
    const repinned = commandWithNode(current, node)
    if (repinned === null) return { kind: 'nodeMissing' }
    return writeMigration(paths, memento, read, record, repinned, opts.now ?? Date.now(), log, io,
      (backup) => `Status line bridge: the node the installed command ran is gone; it runs ${node} now; backup: ${backup}.`)
  }
  const next = migratedCommand(current, paths.script)
  if (next === null) return { kind: 'none' }
  if (opts.restricted) return { kind: 'restricted' }
  return writeMigration(paths, memento, read, record, next, opts.now ?? Date.now(), log, io)
}

// ---------------------------------------------------------------------------
// 1.8 §7a Q11: a mirror an older script wrote whole, narrowed
// ---------------------------------------------------------------------------

/** How long a temp sibling of the mirror may be a write in flight; an older one is a leftover. */
export const MIRROR_TEMP_STALE_MS = 60_000

export type NarrowResult = 'absent' | 'unchanged' | 'narrowed' | 'deleted'

function plainObject(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

/** Deep equality of two JSON values, key order aside. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  const x = plainObject(a)
  const y = plainObject(b)
  if (x === null || y === null) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameJson(v, b[i]))
  }
  const kx = Object.keys(x)
  if (kx.length !== Object.keys(y).length) return false
  return kx.every((k) => Object.prototype.hasOwnProperty.call(y, k) && sameJson(x[k], y[k]))
}

/**
 * 1.8 §7a Q11, at activation: 1.3–1.7 mirrored the status-line payload whole — the session's name,
 * its working directory, its transcript's path among it. A mirror that holds more than the reader
 * takes is written again with only that (`narrowPayload`), its `written_at` and its modification time
 * kept, so its age still says when Claude Code last reported; one that cannot be parsed, of another
 * schema or without a time is deleted — the bridge's next run writes a new one. Temp siblings older
 * than MIRROR_TEMP_STALE_MS, which an interrupted write left with a whole payload in them, go too.
 */
export function narrowMirrorFile(file: string, now: number = Date.now()): NarrowResult {
  const dir = path.dirname(file)
  const base = path.basename(file)
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch { /* no directory, no temp files */ }
  for (const name of names) {
    if (!isTempSiblingOf(name, base)) continue
    const temp = path.join(dir, name)
    try {
      if (now - fs.statSync(temp).mtimeMs > MIRROR_TEMP_STALE_MS) fs.unlinkSync(temp)
    } catch { /* gone already, or not ours to remove */ }
  }

  let raw: string
  let before: fs.Stats
  try {
    before = fs.statSync(file)
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return 'absent'
  }
  const drop = (): NarrowResult => {
    try { fs.unlinkSync(file) } catch { return 'unchanged' }
    return 'deleted'
  }
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return drop() }
  const doc = plainObject(parsed)
  const payload = doc === null ? null : plainObject(doc.payload)
  const writtenAt = doc === null ? null : doc.written_at
  if (doc === null || doc.schema_version !== MIRROR_SCHEMA_VERSION || payload === null
    || typeof writtenAt !== 'number' || !Number.isFinite(writtenAt)) return drop()
  const narrowed = narrowPayload(payload)
  if (sameJson(narrowed, payload) && Object.keys(doc).length === 3) return 'unchanged'
  try {
    // A write of the bridge since the read above is newer than anything written here.
    if (fs.statSync(file).mtimeMs !== before.mtimeMs) return 'unchanged'
    writeMirror(file, narrowed, writtenAt)
    fs.utimesSync(file, before.atime, before.mtime)
  } catch {
    return 'unchanged'
  }
  return 'narrowed'
}

// ---------------------------------------------------------------------------
// vscode glue
// ---------------------------------------------------------------------------

export interface BridgeDeps {
  memento: MementoLike
  paths: BridgePaths
  /** Read at call time: the workspace can become trusted while we run. */
  restricted: () => boolean
  log: (msg: string) => void
  /** Called after a successful install or restore so the views can refresh. */
  onChange?: () => void
}

export interface DisposableLike {
  dispose(): void
}

export interface ExtensionContextLike {
  subscriptions: DisposableLike[]
}

/**
 * Registers `tokenPace.connectStatusLine` and `tokenPace.disconnectStatusLine`.
 *
 * The mode question is only asked when there is something to preserve; with an
 * empty slot there is no decision to make and no dialog to show.
 */
export function registerBridgeCommands(context: ExtensionContextLike, deps: BridgeDeps): void {
  const vscode = require('vscode') as typeof import('vscode')
  const consent = new WriteConsent(deps.memento, 'statusLine', deps.log, {
    paths: { settingsFile: deps.paths.settingsFile, mirrorFile: deps.paths.mirror, scriptFile: deps.paths.script },
  })

  const connect = vscode.commands.registerCommand('tokenPace.connectStatusLine', async () => {
    if (deps.restricted()) {
      void showMessage('warning',
        t('Token Pace: the status line bridge is disabled in Restricted Mode.'), {},
      )
      return
    }
    const read = readSettings(deps.paths.settingsFile)
    if (read.kind === 'unparsable') {
      void showMessage('warning',
        t('Token Pace: {0} is not valid JSON, so it was left untouched.', deps.paths.settingsFile), {},
      )
      return
    }

    let mode: BridgeMode = 'standalone'
    const previous = read.kind === 'ok' ? statusLineCommandOf(read.settings.statusLine) : null
    if (previous !== null) {
      const keep = t('Keep it and chain Token Pace')
      const replace = t('Replace it (a backup is written)')
      // 1.13 A3 rule 8: the placeholder is the reader's own command, shown as typed (never isolated).
      const choice = await showPick([keep, replace], {
        title: t('A status line command is already configured'),
        placeHolder: previous.length > 80 ? `${previous.slice(0, 80)}…` : previous,
      }, ['placeHolder'])
      if (choice === undefined) return
      mode = choice === keep ? 'preserve' : 'replace'
    }

    const result = await install(deps.paths, {
      mode,
      restricted: deps.restricted(),
      memento: deps.memento,
      log: deps.log,
    }, () => consent.request())

    if (!result.ok) {
      if (result.reason !== 'consent') void showMessage('warning', t('Token Pace: {0}', result.message), {})
      return
    }
    forgetState()
    deps.onChange?.()
    const shadow = result.shadowed === 'configuration-shadowed'
      ? ` ${t('Another settings file also defines a status line and takes precedence (configuration-shadowed).')}`
      : ''
    void showMessage('info',
      result.status === 'already'
        ? `${t('Token Pace: the status line is already connected.')}${shadow}`
        : `${t('Token Pace: status line connected. Backup: {0}.', result.backup ?? t('none needed'))}${shadow}`,
      {},
    )
  })

  const disconnect = vscode.commands.registerCommand('tokenPace.disconnectStatusLine', async () => {
    const result = await restore(deps.paths, deps.memento)
    if (!result.ok) {
      void showMessage('warning', t('Token Pace: {0}', result.message), {})
      return
    }
    forgetState()
    deps.onChange?.()
    void showMessage('info',
      result.restored === 'previous'
        ? t('Token Pace: the previous status line was restored.')
        : t('Token Pace: the status line entry was removed.'),
      {},
    )
  })

  context.subscriptions.push(connect, disconnect)
}
