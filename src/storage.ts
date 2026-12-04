// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the extension has put on disk, and how to get rid of it.
 *
 * A tool whose whole argument is data thrift has to be able to say what it
 * stores and let the user delete it — otherwise the promise is unverifiable.
 * The module is deliberately dumb: it knows file names and memento keys, not
 * what is inside them, so a new persisted file is one line here and cannot be
 * forgotten by the delete command.
 *
 * `paths.leader` is accepted but never offered for deletion: the lease is live
 * coordination between open windows, not stored user data, and removing it
 * while another window holds it would give two windows the leader role at once.
 */

import * as fs from 'fs'
import * as path from 'path'
import { ADAPTERS } from './adapters'
import { t } from './i18n'
import { decimalText } from './render'

/**
 * The slice of `vscode.Memento` this code needs.
 *
 * Declaring it structurally keeps every module that persists small values
 * loadable in a plain Node test, which is the whole reason the logic is not in
 * the vscode glue.
 */
export interface MementoLike {
  get<T>(key: string, defaultValue: T): T
  update(key: string, value: unknown): PromiseLike<void>
}

export type StoredKey =
  'state' | 'quota' | 'history' | 'consent' | 'alerts' | 'notifications' | 'ui' | 'mirror' | 'hookMirror' | 'keepWarm' | 'prompts'
  | 'externalQuota'

/** Absolute paths of the extension's files in `globalStorage`. */
export interface StoredPaths {
  state: string
  quota: string
  history: string
  leader: string
  mirror: string
  /**
   * 1.6 O4: the agent hook's mirror, `agent-hook.jsonl` — written by the hook's script, not by the
   * extension, and written again on the script's next call, so deleting it is safe. The script
   * itself (`agent-hook.js`, beside it) is never offered: the hook in Claude Code's settings runs
   * it while it is installed, and it goes with the storage on uninstall.
   */
  hookMirror: string
  /**
   * 1.8 §0a.7: the keep-warm accounting, `keepwarm.json` — per day how many keep-warm lines were answered
   * and the tokens their answers used, written by the window that sent a line. Deleting it deletes the
   * accounting and nothing else: no line depends on it.
   */
  keepWarm: string
  /**
   * 1.10 §0a.1: the reader's prompt list, `prompts.json` — written only when the reader changes the list.
   * Deleting it returns the list to the three shipped prompts.
   */
  prompts: string
  /**
   * The shared quota cache files outside `globalStorage`, one per provider.
   *
   * Only set by the caller when the `writeQuotaCache` opt-in was granted at some
   * point: a file we were never allowed to write is not ours to offer for
   * deletion, however plausible its path looks.
   */
  externalQuota?: string[]
}

export interface StoredItem {
  key: StoredKey
  /** Human label for the pick list, e.g. "Token snapshot (state.json)". */
  label: string
  bytes: number
  /** One line of context supplied by the caller (oldest day, sample count …). */
  detail: string | null
  present: boolean
}

/** The items whose data is in the memento rather than in a file. */
export type MementoItem = 'consent' | 'alerts' | 'notifications' | 'ui'

/**
 * Memento keys per item. Everything the user can delete is listed here, once. 1.12 C9 rule 5 (§0a.11): the
 * notification channels are one item — the notifier's state and the channels' consents, and, deleted by the
 * caller after the same confirmation, the channels' secrets in VS Code's secret storage (notifyHost.ts
 * `forgetAll`; this module knows no secret key).
 */
export const STORED_MEMENTO_KEYS: Readonly<Record<MementoItem, readonly string[]>> = {
  // 1.8 §0b.3: the keep-warm consent is a decision like the other three, and goes with them. 1.12 B3 rule 4
  // (§0a.11): so is the Keychain consent.
  consent: ['networkConsent', 'networkConsentOffered', 'writeConsent.writeQuotaCache', 'writeConsent.statusLine', 'tokenPace.keepWarmConsent',
    'networkConsentKeychain'],
  alerts: ['tokenPace.alerts'],
  notifications: ['tokenPace.notify', 'tokenPace.notifyConsent'],
  ui: ['tokenPace.ui'],
}

/**
 * 2.1.2 C2 (audit A3-4 (b)): the items the reading window (the lease's holder) keeps in memory and writes again — the
 * token snapshot at its next save and at its exit, the quota state at its next persist, the quota history at its
 * merge-on-save. A follower's *Clear Stored Data…* deletes them only once it holds the lease itself.
 */
export const LEADER_WRITES_BACK: ReadonlySet<StoredKey> = new Set<StoredKey>(['state', 'quota', 'history'])

/**
 * 1.14 §0a.5 (§7a Q4): the memento key of the project keys' salt. It goes with the token snapshot — *Clear Stored
 * Data…*'s "Token snapshot (state.json)" deletes it after the file — so the pseudonyms of an earlier export cannot be
 * linked to the ones the re-read makes after it: the re-read, with attribution on, draws a new salt.
 */
export const PROJECT_SALT_KEY = 'tokenPace.projectSalt'

/**
 * The English name of an item, for the log.
 *
 * Deliberately not the translated one: a log line is pasted into an issue, and a maintainer
 * has to be able to read it whatever language the editor runs in. `labelOf` carries the same
 * twelve names for the pick list, translated at call time.
 */
const LOG_LABELS: Record<StoredKey, string> = {
  state: 'Token snapshot (state.json)',
  quota: 'Quota cache (quota.json)',
  history: 'Quota history (quotaHistory.json)',
  mirror: 'Status line mirror (statusline-mirror.json)',
  hookMirror: 'Agent hook mirror (agent-hook.jsonl)',
  keepWarm: 'Keep-warm requests (keepwarm.json)',
  prompts: 'Prompts (prompts.json)',
  externalQuota: 'Shared quota cache (outside the extension storage)',
  consent: 'Consent decisions',
  alerts: 'Alert state',
  notifications: 'Notification channels',
  ui: 'Dashboard view state',
}

/**
 * The name the pick list shows. A function, not a table: the translation bundle is installed
 * at activation, so a table built at module load would stay English for the whole session.
 */
export function labelOf(key: StoredKey): string {
  switch (key) {
    case 'state': return t('Token snapshot (state.json)')
    case 'quota': return t('Quota cache (quota.json)')
    case 'history': return t('Quota history (quotaHistory.json)')
    case 'mirror': return t('Status line mirror (statusline-mirror.json)')
    case 'hookMirror': return t('Agent hook mirror (agent-hook.jsonl)')
    case 'keepWarm': return t('Keep-warm requests (keepwarm.json)')
    case 'prompts': return t('Prompts (prompts.json)')
    case 'externalQuota': return t('Shared quota cache (outside the extension storage)')
    case 'consent': return t('Consent decisions')
    case 'alerts': return t('Alert state')
    case 'notifications': return t('Notification channels')
    default: return t('Dashboard view state')
  }
}

/**
 * The files behind a key, or null for the memento-backed items.
 *
 * A list rather than one path, because the shared quota cache is one file per
 * provider and both of them belong to the same decision.
 */
export function storedFiles(key: StoredKey, paths: StoredPaths): string[] | null {
  switch (key) {
    case 'state': return [paths.state]
    case 'quota': return [paths.quota]
    case 'history': return [paths.history]
    case 'mirror': return [paths.mirror]
    case 'hookMirror': return [paths.hookMirror]
    case 'keepWarm': return [paths.keepWarm]
    case 'prompts': return [paths.prompts]
    case 'externalQuota': {
      const files = (paths.externalQuota ?? []).filter((f) => typeof f === 'string' && f !== '')
      return files.length > 0 ? files : null
    }
    default: return null
  }
}

/** The single file behind a key — the shape the older callers and tests use. */
export function storedFile(key: StoredKey, paths: StoredPaths): string | null {
  const files = storedFiles(key, paths)
  return files !== null && files.length === 1 ? files[0] : null
}

function sizeOf(files: string[]): { bytes: number; present: boolean } {
  let bytes = 0
  let present = false
  for (const file of files) {
    try {
      const st = fs.statSync(file)
      if (!st.isFile()) continue
      bytes += st.size
      present = true
    } catch {
      // A file that is not there contributes nothing and is not an error.
    }
  }
  return { bytes, present }
}

/** Serialised size of the memento values, so the dialog can name a number too. */
function mementoSize(keys: readonly string[], memento: MementoLike): { bytes: number; present: boolean } {
  let bytes = 0
  let present = false
  for (const key of keys) {
    const value = memento.get<unknown>(key, undefined)
    if (value === undefined) continue
    present = true
    try {
      bytes += Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8')
    } catch {
      // A value that cannot be serialised still exists; its size is simply unknown.
    }
  }
  return { bytes, present }
}

/**
 * Everything the extension stores, in the order the delete dialog shows it.
 *
 * `details` comes from the caller because only it knows the oldest day of the
 * snapshot or how many quota samples are in the history file; this module must
 * not parse those files just to describe them.
 */
export function inventory(
  paths: StoredPaths,
  memento: MementoLike,
  details: Partial<Record<StoredKey, string>> = {},
): StoredItem[] {
  const order: StoredKey[] = [
    'state', 'quota', 'history', 'mirror', 'hookMirror', 'keepWarm', 'prompts', 'externalQuota', 'consent', 'alerts', 'notifications', 'ui',
  ]
  const out: StoredItem[] = []
  for (const key of order) {
    const files = storedFiles(key, paths)
    // The shared cache is the one item that can be absent from the list entirely:
    // without the opt-in there is no file of ours outside `globalStorage`.
    if (files === null && key === 'externalQuota') continue
    const size = files !== null
      ? sizeOf(files)
      : mementoSize(STORED_MEMENTO_KEYS[key as MementoItem], memento)
    out.push({ key, label: labelOf(key), bytes: size.bytes, detail: details[key] ?? null, present: size.present })
  }
  return out
}

function unlinkIfPresent(file: string): void {
  try {
    fs.unlinkSync(file)
  } catch (e) {
    // Already gone is the outcome we wanted; anything else is a real failure.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}

/**
 * Whether `name` is a temp file of `base` left over from an interrupted write.
 *
 * Every writer picks its own temp name — `state.json.tmp`,
 * `statusline-mirror.json.4821.tmp`, `quotaHistory.json.tmp-4821-9f0c` — so the
 * shapes are matched instead of a single literal. Only siblings of the file we
 * are deleting are touched, never an unrelated `.tmp` in the directory.
 */
export function isTempSiblingOf(name: string, base: string): boolean {
  if (!name.startsWith(`${base}.`)) return false
  const suffix = name.slice(base.length + 1)
  return suffix.endsWith('.tmp') || suffix === 'tmp' || suffix.startsWith('tmp-') || suffix.includes('.tmp-')
}

/**
 * Removes the file and every temp sibling of it. A temp file of the status line
 * mirror holds what the bridge mirrors of Claude Code's status payload — the whole
 * payload where a 1.3–1.7 bridge wrote it —, so leaving one behind after "Clear
 * Stored Data" would keep exactly the data the user asked us to drop.
 */
function unlinkWithTemps(file: string): void {
  unlinkIfPresent(file)
  const dir = path.dirname(file)
  const base = path.basename(file)
  let entries: string[]
  try {
    entries = fs.readdirSync(dir)
  } catch (e) {
    // No directory means no temp files either.
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
    throw e
  }
  for (const name of entries) if (isTempSiblingOf(name, base) || isKeptCopyOf(name, base)) unlinkIfPresent(path.join(dir, name))
}

/**
 * 2.1.1 audit A3-5: a copy the host kept of a snapshot it could not use, `<file>.unreadable-<ms>` — deleted with the file,
 * so a deletion still deletes everything of it. 2.1.3 R7-6: the quota history's `<file>.corrupt-<ms>` as well
 * (`QuotaHistory.keepCorrupt`).
 */
export function isKeptCopyOf(name: string, base: string): boolean {
  return ['.unreadable-', '.corrupt-'].some((tag) => name.startsWith(`${base}${tag}`) && /^\d+$/.test(name.slice(base.length + tag.length)))
}

/**
 * Deletes the selected items. Files lose their temp siblings too — an atomic
 * write that was interrupted leaves one behind, and a "deleted" file that comes
 * back from a stale temp file would be the worst kind of surprise.
 *
 * Returns the keys, not the paths: the caller reports in the same terms it
 * asked in. A missing file counts as deleted.
 */
export async function deleteItems(
  keys: StoredKey[],
  paths: StoredPaths,
  memento: MementoLike,
  log?: (msg: string) => void,
): Promise<{ deleted: StoredKey[]; failed: StoredKey[] }> {
  const deleted: StoredKey[] = []
  const failed: StoredKey[] = []
  for (const key of keys) {
    try {
      const files = storedFiles(key, paths)
      if (files !== null) {
        for (const file of files) unlinkWithTemps(file)
        // 1.14 §0a.5: the salt goes with the snapshot, after the file.
        if (key === 'state') await memento.update(PROJECT_SALT_KEY, undefined)
      } else {
        for (const k of STORED_MEMENTO_KEYS[key as MementoItem]) {
          await memento.update(k, undefined)
        }
      }
      deleted.push(key)
      log?.(`Stored data removed: ${LOG_LABELS[key]}`)
    } catch (e) {
      failed.push(key)
      log?.(`Stored data could not be removed: ${LOG_LABELS[key]} — ${(e as Error).message}`)
    }
  }
  return { deleted, failed }
}

/**
 * The words the confirmation dialog must show for the token snapshot, one sentence per line.
 *
 * "It is rebuilt from the transcripts" is only half true, and the other half is the part that
 * matters: a program that deletes its own files deletes the history with them. 2.1 §3 B1: after
 * the first sentence, one line for each provider that deletes its files by default — its adapter's
 * `clearDataNote`, in registry order (Claude Code's, Gemini CLI's; Codex keeps its rollouts and adds
 * none). Each sentence is a key of its own: no list of names joined by code, no agreement across one.
 */
export function deleteWarning(): string {
  const notes = ADAPTERS.map((a) => a.clearDataNote()).filter((s): s is string => typeof s === 'string' && s.length > 0)
  return [t('The token snapshot is rebuilt from the transcript files that are still on disk.'), ...notes].join('\n')
}

/**
 * The extra sentence for the shared cache: it is the one file outside our own
 * storage, and other tools read it — deleting it takes their figures away too.
 */
export function deleteWarningExternal(): string {
  return t('The shared quota cache lies outside the extension storage and other tools may read it. Deleting it removes their last known figures as well; it is written again on the next quota poll while the opt-in is on.')
}

/**
 * The line the delete list shows while Claude Code\'s status line is ours.
 *
 * Deleting the mirror file does not undo the settings.json entry, and a user who
 * believed otherwise would be left with a status line pointing at a script whose
 * data we just removed.
 */
export function bridgeBlocksDelete(): string {
  return t('Run "Token Pace: Disconnect Claude Status Line" first — clearing files here does not restore Claude Code\'s settings.json.')
}

/**
 * The note under the agent hook's mirror in the delete list (1.6 P16): why deleting it is safe, and
 * why its script is not in the list — so nobody deletes the file and believes the hook gone with it.
 */
export function hookMirrorNote(): string {
  return t('The hook writes it again on its next call. Its script, agent-hook.js, stays while the hook is installed and goes with the extension\'s storage when Token Pace is uninstalled.')
}

/**
 * "12.3 kB" / "482 B" — for the pick list, where an exact byte count helps nobody. 1.10 B4: the pick list is the
 * reader's, so is the decimal mark ("12,3 kB" in German); the diagnostics report keeps its own '.' (diagnostics.ts).
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '–'
  if (bytes < 1000) return `${Math.round(bytes)} B`
  if (bytes < 1000 * 1000) return `${decimalText(bytes / 1000, 1)} kB`
  return `${decimalText(bytes / 1000 / 1000, 1)} MB`
}
