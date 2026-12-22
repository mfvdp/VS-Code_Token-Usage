// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Wiring. Every decision this file makes is about *when* something runs and *who* runs it;
 * every decision about what a number means lives in the modules it calls.
 *
 * Three rules shape the layout:
 *
 *  • One window leads. With several editors open only the lease holder reads transcripts,
 *    polls and writes the shared files; the others watch those files and render them. A
 *    follower that wrongly believes it follows would show stale figures forever, so anything
 *    unreadable counts as "lead yourself" (see lease.ts).
 *  • The status bar ticks every second, the view model at most every five. Rebuilding the
 *    dashboard model is the expensive half, and a countdown does not need it.
 *  • Nothing is written outside `globalStorage` from here. The two opt-in exceptions have
 *    their own consent objects and live in quotaManager.ts and bridge.ts. The agent hook (1.6 O4)
 *    is none: its setup command copies the script into `globalStorage` and shows the snippet the
 *    user pastes into Claude Code's settings himself; the extension never writes those.
 *  • 1.8 B2 (§0c): the one auto-action — the opt-in keep-warm line typed into Claude Code's terminal —
 *    lives in keepWarmHost.ts behind its own setting and consent (`KeepWarmConsent`); this file only
 *    hands it each frame's facts and asks the question. 1.10: the window's terminals are watched by one
 *    TerminalWatch (terminalWatch.ts) made here, which the keep-warm host and the prompt tool share.
 *  • 1.10 A (P3): the reader's prompt list lives in `prompts.json` in `globalStorage` (promptsHost.ts); this
 *    file reads it while the Prompts section is listed, for an operation and for the two commands that need it, applies the page's save / delete / move and the
 *    *Restore Default Prompts* command, and lists the file in *Clear Stored Data…*. A title or a text is
 *    never logged, exported or reported — the page shows it, and a send types it.
 *  • 1.10 A3 (P4): the page's `promptSend` starts the send flow of promptsHost.ts — the reader's own click on
 *    that entry, never anything else. The terminal watch listens for the prompt tool while the section is
 *    listed and the workspace is trusted (at activation, on a settings change, when trust is granted), and a
 *    change of the window's terminals rebuilds the page for the section's target line. A page message of
 *    the section while it is not listed is dropped.
 */

import * as crypto from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { Worker } from 'worker_threads'
import * as vscode from 'vscode'
import { ADAPTERS, QUOTA_SOURCES, SOURCES, SOURCE_TITLE, isKnownSource } from './adapters'
import {
  HOOK_MIRROR_NAME, HOOK_SCRIPT_NAME, HookMirror, hookSetupDocument, installHookScript, refreshHookScript,
} from './agentHook'
import { AgentTreeVm, hookKey, MAX_AGENT_MORE, MAX_MORE_PAGES } from './agentTree'
import {
  AGENT_TABLES_REVISION, Aggregator, buildRekeyMap, CarryRule, carryLogLine, cleanAgentId, GEMINI_SEEN_CAP, GeminiQuality, IngestChanges,
  needsNamesReread, needsProjectReread, rereadsStoredHistory, sourcesToReread,
} from './agg'
import { Alerts } from './alerts'
import { isolate, itemAriaLabel } from './bidi'
import {
  BRIDGE_SCRIPT_NAME, BridgePaths, migrateBridge, narrowMirrorFile, refreshBridgeScript, registerBridgeCommands,
  state as bridgeState,
} from './bridge'
import { CacheWatchEntry, watchCaches } from './cacheWatch'
import {
  affects, Config, CONFIG_KEYS, languageSetting, notifyOnly, quotaFilesOf, quotaOrdersOf, quotaSourcesSettingOf, readAlertConfig,
  readConfig, readPaceConfig, readTimeConfig, transcriptDirsOf,
} from './config'
import { KeepWarmConsent, NetworkConsent, WriteConsent } from './consent'
import { configureKeychainConfigDir, KeychainGate, watchCredentials, watchKeychain } from './credentials'
import { DashboardProvider } from './dashboard'
import {
  buildDiagnostics, codexConnectionDiag, collectHttpSettings, collectProxyEnv, collectSettings, credentialsDiag, DiagnosticsInput,
  HttpSetting, QuotaDiag, tildify,
} from './diagnostics'
import { CLAUDE_ROOTS, allRoots, claudeConfigDirValueOfEnvSetting, claudeDirsOf, claudeJsonPathOf, configureRoots, rootOf, rootsFor, transcriptMayBeThere, transcriptSourceOf } from './discover'
import { DEFAULT_FORECAST_CONFIG, ForecastConfig } from './forecast'
import { hostUi, showMessage, showPick, showPickMany, showProgress } from './hostUi'
import { dir, listOf, locale, setBundle, setDir, setLang, setLocale, t } from './i18n'
import { hookPermissionOpen, KEEP_WARM_LINE } from './keepWarm'
import { folderSessions, KEEPWARM_CANCEL_COMMAND, KEEPWARM_FILE_NAME, KeepWarmHost } from './keepWarmHost'
import { availableLanguages, bundleFileName, readBundle } from './languageLoad'
import { LanguageId, LanguageSetting, ResolvedLanguage, resolveLanguage, vscodeLanguageTag } from './languages'
import { Lease, LEASE_RENEW_MS } from './lease'
import { NativeViews, registerNativeViews } from './nativeViews'
import { NotifyInput } from './notify'
import { httpsFetch } from './notifyChannels'
import { notifyHostFor } from './notifyHost'
import { smtpTransport } from './notifySmtp'
import { effectivePace, paceVerdict, windowElapsed } from './pace'
import { rekeyed } from './project'
import { PROMPTS_MAX, PromptOp } from './prompts'
import { PromptHostFacts, PROMPTS_FILE_NAME, PromptsHost, PromptStore } from './promptsHost'
import { configureQuotaFiles, quotaFileFor } from './quota'
import { QuotaHistory } from './quotaHistory'
import { QuotaManager, QuotaOptions } from './quotaManager'
import { agentPollFiles, agentReplayFiles, replayAgents, scan, ScanContext } from './scan'
import { sectionSettingsQuery } from './sectionSettings'
import { Role, showMenu, StatusBar, StatusInput } from './statusbar'
import { buildItems } from './statusText'
import { TerminalWatch } from './terminalWatch'
import {
  bridgeBlocksDelete, deleteItems, deleteWarning, deleteWarningExternal, formatBytes, hookMirrorNote, inventory, labelOf,
  LEADER_WRITES_BACK, PROJECT_SALT_KEY, StoredKey, StoredPaths,
} from './storage'
import { DayRange, dayOf, RangePreset, rangeFor } from './time'
import { Forecast, PaceVerdict, ProjectLabel, QuotaState, READABLE_STATE_VERSIONS, Snapshot, Source } from './types'
import {
  agentTreeFor, applyMessage, buildViewModel, DASHBOARD_SECTION_KEYS, defaultUiState, forecastsFor, isAgentSelectedIn, isChartSplit,
  restoreProjectFilter,
  MAX_AGENT_EXPANDED, MAX_AGENT_KEY_CHARS, providerViewOf, RANGE_PRESETS, UiState, viewSources, ViewModel,
  WebviewMessage,
} from './viewModel'

/** Status bar cadence: countdowns and ages have to move, so this cannot be slower. */
/**
 * The status bar's tick — and, since 2.1.3 (F3, review R2-10), the timed save's: the tick looks whether there is something to
 * save, where a five-second timer of its own (`SAVE_MS`) woke every window twelve times a minute to find nothing.
 */
export const TICK_MS = 1000
/**
 * The dashboard model is rebuilt on events and otherwise at most this often — and, since 1.6 (L5),
 * after an ingest that changed the buckets at most this often too: the agent tree follows every
 * ingest at once, the rest of the page the next whole rebuild.
 */
export const VM_MIN_INTERVAL_MS = 5000
/**
 * 1.6 L5: while the agent poll is on — agents at work, their lines arriving every few seconds —
 * the timed save runs at most this often. The replay's save, the exit save and a lost lease are
 * not affected: the snapshot's cursors and counts are always saved together, so the next leader
 * reads on from whatever the last save held. 2.1.1 audit A6-4 (pinned and changed: 10 s while agents ran, every 5 s
 * otherwise): at most every 30 s whenever a session writes, agents or not — each save stringifies and writes the whole
 * snapshot (7.2 MB on a heavy synthetic profile, about 60 ms of the leader's main thread) and makes every other window
 * read and parse it again (about 70 ms each). A first change after a quiet spell is still saved at the next tick. What a
 * longer interval costs is only time: a window that crashes loses at most the last 30 s of progress, which the next
 * leader reads again from the saved cursors — nothing is lost and nothing counted twice —, and the other windows show
 * the counts up to about 31 s late.
 */
export const AGENT_SAVE_MS = 30_000
/** A burst of watcher events is one ingest. Exported for the wiring test (2.1.3 FP2, verify V-6). */
export const INGEST_DEBOUNCE_MS = 400
const SWEEP_MS = 60_000
const QUOTA_TICK_MS = 30_000
const ALERT_MS = 60_000
const HISTORY_SAVE_MS = 5 * 60_000
const ROLLUP_MS = 6 * 60 * 60_000
/** A file event storm (a save, a rename, a truncation) is one reload. */
const FOLLOWER_DEBOUNCE_MS = 1000
const QUOTA_FILE_DEBOUNCE_MS = 300
/** 1.6 O4: a burst of hook calls — a stop fires several times — is one read of the mirror. */
const HOOK_FILE_DEBOUNCE_MS = 300
/** 1.6 O4: the read-only setup document of the agent hook, on a scheme of its own. */
export const HOOK_SETUP_SCHEME = 'tokenpace-hook'
export const HOOK_SETUP_URI = `${HOOK_SETUP_SCHEME}:/agent-hook-setup.md`
/**
 * While an agent runs, the agent directories of its session are listed this often: the file
 * watcher reports a change within about a second, but not the files of a directory it has
 * never seen (see `agentPollFiles`), and the sweep comes only once a minute.
 */
export const AGENT_POLL_MS = 5000

/** The debug log file is rotated at this size; exactly one older generation is kept. */
const LOG_ROTATE_BYTES = 5 * 1024 * 1024

/** 1.14 §0a.5: the salt's memento key — storage.ts's, which deletes it with the token snapshot. */
const SALT_KEY = PROJECT_SALT_KEY
const UI_KEY = 'tokenPace.ui'
const REMOTE_HINT_KEY = 'tokenPace.remoteHintShown'
const EXTENSION_ID = 'frederik.token-pace'

const WINDOW_SELECT_CYCLE = ['all', 'leading', 'worstPace', 'session', 'weekly', 'auto'] as const
/** Chart metrics, for validating a persisted UI state from an older build. */
const METRICS: ReadonlyArray<UiState['metric']> = ['usage', 'output', 'cacheRead', 'requests', 'reasoning', 'cost']

let log: Logger

/**
 * What `activate` resolves with, and therefore what
 * `vscode.extensions.getExtension('frederik.token-pace')?.exports` is.
 *
 * It exists for one reader: the extension-host smoke test in `test-e2e/`, which has to watch
 * a settings change arrive in a *real* window — the bug that lived from 1.0 to 1.2 was
 * invisible to every unit test because the fake host answered `affectsConfiguration` the way
 * the code asked, not the way the workbench does. So it stays deliberately small and stable:
 * a version string and what the status bar last rendered. Nothing here exposes a transcript,
 * a token, a path or an account — the item text is the same string the user can read off the
 * bar. Preview items (`tokenPace.preview.*`) live in their own id space and are not reported.
 * 1.10 P5: nor a prompt's title or text — `promptSendCheck` answers a code, and nothing here can
 * make Token Pace type into a terminal (any extension can call these). Review 2 F1: nor the session facts
 * a refusal reads (§0a.5) — `promptSendCheck` answers its verdict only in the extension host's test mode.
 */
export interface TokenPaceApi {
  /** The version of the manifest this bundle was built from. */
  version: string
  /** Id and text of the live status-bar items as of the last render, in bar order. */
  statusBar(): Array<{ id: string; text: string }>
  /**
   * Size of the page the dashboard webview last rendered; 0 until the view resolves. The
   * smoke test polls it: the workbench swallows whatever `resolveWebviewView` throws, so a
   * command that resolves proves nothing about the page.
   */
  dashboardHtmlLength(): number
  /**
   * How many payloads the dashboard webview acknowledged as rendered. The smoke test waits
   * for it after the html length: it proves the postMessage channel and the page's origin
   * rule, which the length alone cannot.
   */
  dashboardRendered(): number
  /**
   * 1.10 P5 (Review 1b F7): the sections the page drew in its last acknowledged whole render — a section is on it
   * only when the page has a renderer for it and drew something into its body, whatever `dashboard.sections` lists.
   */
  dashboardDrawn(): readonly string[]
  /**
   * 1.10 P5 (§3 A7): what a send of the prompt `id` would do now — a code of §3 A4 (`noTerminal`, `restricted`, …),
   * `pick`, `send`, `notFound`, or `notListed` while the Prompts section is not in `tokenPace.dashboard.sections` —
   * computed as the page's send computes it before its first question (`PromptsHost.check`). It types nothing, asks
   * nothing, shows nothing and returns no word of a prompt: sending stays the reader's click on the page.
   * Review 2 F1: only for the smoke test — the verdict is read off the §0a.5 facts (a permission dialog open, Claude
   * Code at work, an agent running), which no other extension is to learn from Token Pace. So it answers only while
   * the extension host runs tests (`vscode.ExtensionMode.Test`, as `npm run test:e2e` starts it); in every other
   * mode it answers `notListed` and reads nothing — neither prompts.json nor a terminal nor a session.
   */
  promptSendCheck(id: string): string
  /**
   * 1.12 C9 rule 7: whether a notification channel is set up — `noChannel`, or the set-up channels' ids joined by a
   * comma. Only for the smoke test, as `promptSendCheck`: in every mode but `vscode.ExtensionMode.Test` it answers
   * `notListed` and reads nothing. It sends nothing and returns no host, address or secret — a channel's id only.
   */
  notifyCheck(): Promise<string>
  /**
   * 2.0 §3 B11: the transcript roots a provider's reader uses in this window (`source` a registry id; an id outside it
   * has none). Only for the smoke test, as `promptSendCheck`: in every mode but `vscode.ExtensionMode.Test` it answers an
   * empty list and reads nothing — a root is a path of this machine, which no other extension is to learn from Token
   * Pace. The e2e proves with it that the real `os.homedir()` of its throw-away HOME reaches Gemini CLI's root.
   */
  rootsCheck(source: string): readonly string[]
}

export async function activate(context: vscode.ExtensionContext): Promise<TokenPaceApi> {
  log = new Logger(vscode.window.createOutputChannel('Token Pace', { log: true }))
  context.subscriptions.push(log)
  const say = (m: string): void => log.info(m)

  // --------------------------------------------------------------- settings and paths
  let cfg = readConfig()
  log.configure(cfg.debug, cfg.debugLogFile)

  // 1.9 A2: the seam next — everything below may put a string on screen. Token Pace reads its own
  // bundle for the language `tokenPace.language` names (i18n.ts, languageLoad.ts); `vscode.l10n.bundle`,
  // the bundle for VS Code's language, is no longer read. The picker offers what is on disk.
  const l10nDir = context.asAbsolutePath('l10n')
  const shippedLanguages: LanguageId[] = availableLanguages(l10nDir)
  noteLanguageSetting()
  let language: ResolvedLanguage = applyLanguage(cfg.language)

  /**
   * 1.9 A2 rule 3: installs the language the setting names — its bundle (English reads none), its
   * `Intl` tag, the tag its words are in and (1.13 A1) their direction — and says so in one English
   * log line. An explicit language without a file, or a file that cannot be read, is English, and the
   * log says why.
   * Nothing else is read: no transcript, no file of Claude Code or Codex, nothing over the network.
   */
  function applyLanguage(setting: LanguageSetting): ResolvedLanguage {
    let pool: readonly LanguageId[] = shippedLanguages
    let resolved = resolveLanguage(setting, vscode.env.language, pool)
    if (setting !== 'auto' && resolved.id !== setting) {
      log.info(`Language: ${setting} has no translation file in this build; English is shown.`)
    }
    let bundle: Record<string, string> | null = null
    // Ends: English reads no file, and every failed id leaves the pool.
    for (;;) {
      let failure = 'unreadable'
      bundle = readBundle(l10nDir, resolved.id, undefined, (kind) => { failure = kind })
      if (bundle !== null) break
      log.warn(`Language: ${bundleFileName(resolved.id)} could not be read (${failure}); English is shown.`)
      const failed = resolved.id
      pool = pool.filter((id) => id !== failed)
      resolved = resolveLanguage(setting, vscode.env.language, pool)
    }
    setBundle(bundle)
    setLocale(resolved.intl)
    setLang(resolved.htmlLang)
    setDir(resolved.dir)
    const strings = Object.values(bundle).filter((v) => typeof v === 'string' && v.length > 0).length
    log.info(`Language: ${setting} → ${resolved.id} (${strings} strings, Intl ${locale()})`)
    return resolved
  }

  /** 1.9 A1 rule 3: a value `sanitize` turned into `auto` is said so — never repeated: it is text the user typed. */
  function noteLanguageSetting(): void {
    const raw = vscode.workspace.getConfiguration('tokenPace').get<unknown>('language')
    if (raw !== undefined && raw !== null && languageSetting(raw) !== raw) {
      log.info('Language: the setting is not one of the shipped languages; auto is used.')
    }
  }

  // 2.1.3 F1 (review R5-6): with tokenPace.claudeDir empty and no CLAUDE_CONFIG_DIR in VS Code's own environment, the
  // CLAUDE_CONFIG_DIR the Claude Code extension starts Claude Code with (`claudeCode.environmentVariables`, an absolute
  // path) names Claude's directory, as the variable would. Read once, as tokenPace.claudeDir is (a change needs a
  // reload); every field of the foreign setting is checked (`claudeConfigDirOfEnvSetting`).
  let claudeCodeEnvSetting: unknown
  try {
    claudeCodeEnvSetting = vscode.workspace.getConfiguration('claudeCode').get<unknown>('environmentVariables')
  } catch {
    claudeCodeEnvSetting = undefined
  }
  const claudeCodeConfigDir = (() => {
    const r = claudeDirsOf([], process.env.CLAUDE_CONFIG_DIR, claudeCodeEnvSetting)
    return r.from === 'claudeCode.environmentVariables' ? r.dirs[0] : null
  })()
  // 2.1.3 F4 (R5-6's leftover): the Keychain item's name hashes that directory as well, as Claude Code started with it does.
  // 2.1.3 FP (review R-3): the entry's own string, trimmed — as the variable is hashed —, not the resolved directory.
  configureKeychainConfigDir(claudeCodeConfigDir === null ? null : claudeConfigDirValueOfEnvSetting(claudeCodeEnvSetting))
  /** The transcript directories of `c` — Claude's from the Claude Code extension's setting where `c` names none. */
  const transcriptDirs = (c: Config): ReturnType<typeof transcriptDirsOf> => {
    const dirs = transcriptDirsOf(c)
    const claude = claudeDirsOf(c.claudeDir, process.env.CLAUDE_CONFIG_DIR, claudeCodeEnvSetting)
    return claude.from === 'claudeCode.environmentVariables' ? { ...dirs, claude: claude.dirs } : dirs
  }
  /** Claude's first configured directory, for the credentials (`tokenPace.claudeDir`, else the setting's entry). */
  const claudeDirSetting = (c: Config): string | undefined => c.claudeDir[0] || claudeCodeConfigDir || undefined
  configureRoots(transcriptDirs(cfg))
  configureQuotaFiles(quotaFilesOf(cfg))

  const storage = context.globalStorageUri.fsPath
  try {
    fs.mkdirSync(storage, { recursive: true })
  } catch (err) {
    log.error(`Could not create the storage directory ${storage}: ${err}`)
  }

  const paths: StoredPaths = {
    state: path.join(storage, 'state.json'),
    quota: path.join(storage, 'quota.json'),
    history: path.join(storage, 'quotaHistory.json'),
    leader: path.join(storage, 'leader.json'),
    mirror: path.join(storage, 'statusline-mirror.json'),
    hookMirror: path.join(storage, HOOK_MIRROR_NAME),
    // 1.8 §0a.7: the keep-warm accounting, written by the window that sent a line.
    keepWarm: path.join(storage, KEEPWARM_FILE_NAME),
    // 1.10 §0a.1: the reader's prompt list, written only when the reader changes it.
    prompts: path.join(storage, PROMPTS_FILE_NAME),
  }
  // 1.6 O4: the agent hook's script as the extension ships it, and the mirror file the copy in
  // globalStorage writes when Claude Code runs it — read whenever it changes, never stored.
  const hookBundle = context.asAbsolutePath(path.join('dist', HOOK_SCRIPT_NAME))
  const hookMirror = new HookMirror(paths.hookMirror)
  try {
    // An update reaches a hook the user installed before it; nothing is copied without one.
    if (refreshHookScript(hookBundle, storage)) log.info('Agent hook: the script in the extension storage was updated.')
  } catch (err) {
    log.warn(`Agent hook: the script in the extension storage could not be updated (${errorKind(err)}).`)
  }
  hookMirror.refresh(Date.now())
  // 1.8 §7a Q11: a status-line mirror an older bridge wrote whole keeps only what the reader
  // takes from now on — before the first read of it.
  try {
    const narrowed = narrowMirrorFile(paths.mirror)
    if (narrowed === 'narrowed') log.info('Status line bridge: the mirror was narrowed to the fields Token Pace reads.')
    if (narrowed === 'deleted') log.info('Status line bridge: a mirror that could not be read was deleted; the next status-line run writes a new one.')
  } catch (err) {
    log.warn(`Status line bridge: the mirror could not be narrowed (${errorKind(err)}).`)
  }
  // Same derivation discover.ts uses, so credentials and settings.json follow the roots:
  // CLAUDE_ROOTS[0] is `<claudeDir>/projects`.
  const claudeDir = CLAUDE_ROOTS[0] ? path.dirname(CLAUDE_ROOTS[0]) : path.join(os.homedir(), '.claude')
  // 2.1.3 F1 (review R5-5): `.claude.json` follows the config directory — `~/.claude.json` beside the default
  // `~/.claude`, `<CLAUDE_CONFIG_DIR>/.claude.json` once CLAUDE_CONFIG_DIR (or tokenPace.claudeDir) moves it, as Claude
  // Code's documentation says. The quota reader and its watcher read this one file.
  const claudeJsonFile = claudeJsonPathOf(claudeDir, os.homedir())

  // 2.0 §3 A3 rule 7: one line per provider, from the registry — English data, the labels aligned.
  const rootsLabel = (name: string): string => `${name} roots:`
  const labelWidth = Math.max(...ADAPTERS.map((a) => rootsLabel(a.name).length)) + 1
  // 2.1.3 F1 (review R5-6): a Claude directory taken from the Claude Code extension's setting says so.
  const rootsFrom: Partial<Record<Source, string>> =
    claudeDirsOf(cfg.claudeDir, process.env.CLAUDE_CONFIG_DIR, claudeCodeEnvSetting).from === 'claudeCode.environmentVariables'
      ? { claude: ' (CLAUDE_CONFIG_DIR from claudeCode.environmentVariables)' }
      : {}
  for (const a of ADAPTERS) log.info(`${rootsLabel(a.name).padEnd(labelWidth)}${rootsFor(a.id).join(' · ') || 'none'}${rootsFrom[a.id] ?? ''}`)
  log.info(`Quota files:  ${quotaFilesLine()}`)

  /**
   * 1.14 §0a.5: the per-machine random salt of the project keys — they stay stable across sessions but say nothing
   * about a folder to anyone who has not got this machine's globalState. Read, or created, only while attribution
   * is on: an activation under none neither reads nor writes it. Read from the memento at every scan rather than
   * kept here, so *Clear Stored Data…*, which deletes it with the token snapshot, leaves no old salt behind: the
   * re-read after it makes a new one, and an earlier export's pseudonyms no longer match the new ones.
   */
  function projectSalt(): string {
    if (cfg.attribution === 'none') return ''
    const stored = context.globalState.get<unknown>(SALT_KEY)
    if (typeof stored === 'string' && stored.length >= 16) return stored
    const fresh = crypto.randomBytes(16).toString('hex')
    // The memento holds the value at once; the write to disk follows.
    context.globalState.update(SALT_KEY, fresh).then(undefined, (err: unknown) => log.warn(`The project salt could not be stored (${errorKind(err)}).`))
    return fresh
  }

  /**
   * A stored snapshot into an aggregator under the settings of now — the names kept only under
   * `showProjectNames: basename` (§3 A7: a snapshot written under basename and read under hash drops them at once).
   */
  function restoreAgg(snapshot: Snapshot | undefined, names = cfg.showProjectNames === 'basename', dropUnread = true): Aggregator {
    const restored = Aggregator.fromSnapshot(snapshot, cfg.attribution, names, { dropUnread })
    restored.timeConfig = readTimeConfig(cfg)
    return restored
  }

  /**
   * 1.15 fix pass after Review 2 (F4): a follower reads the leader's snapshot as the leader wrote it. `showProjectNames`
   * is a window's setting, so a follower under `basename` can read a table its leader keeps under `hash`; §3 A4's
   * re-read verdict would hand it an empty aggregator on every reload — and a follower never scans, so it would show
   * no usage for as long as the leader stays on `hash`. The stored mode wins: a table built under `hash` is read with
   * its buckets and without names (it holds none); a table built under `basename` read under `hash` still drops them
   * (§3 A7). `followerKeptHash` remembers that the verdict was passed by, so a takeover of the lease reads the stored
   * state again under the leader's own rule (the re-read P4 built) — exactly what the follower's restore gave before.
   */
  let followerKeptHash = false
  /**
   * 2.0 §0a.5 (§0b.14: a follower is a world of its own): a follower drops nothing of a snapshot written by a build that
   * did not read a provider (a 1.15 leader's, say) — it shows the leader's snapshot as written, and the leader does the
   * work. `followerKeptUnread` remembers it, so a takeover of the lease reads the stored state again under the leader's
   * rule: that provider's cursors, buckets, tool rows and session records dropped together, and its files read again.
   */
  let followerKeptUnread = false
  /**
   * 2.0 §3 C7 (R-FP-115-follower-1-14-line): `attribution` is a window's setting too. A follower under project or
   * session restoring a leader's snapshot built under none — or a 1.13 one (version 8) — would get the empty aggregator
   * the re-read verdict gives (`fromSnapshot`: no record was ever collected, no bucket has a project), and a follower
   * never scans. It reads the leader's table as it stands instead — every bucket, no project, no session record — and
   * `followerKeptBuckets` remembers it, so a takeover reads the stored state again under the leader's rule (the
   * transcripts once, the 1.14 line said once by the new leader). The 1.15 `followerKeptHash` pattern, a second flag.
   */
  let followerKeptBuckets = false
  function restoreFollowerAgg(snapshot: Snapshot | undefined): Aggregator {
    const verdict = needsNamesReread(snapshot, cfg.attribution, cfg.showProjectNames === 'basename')
    const noRecords = cfg.attribution !== 'none' && snapshot !== undefined && snapshot !== null
      && ((snapshot.attribution ?? 'none') === 'none' || needsProjectReread(snapshot, cfg.attribution))
    followerKeptHash = verdict
    followerKeptBuckets = noRecords
    followerKeptUnread = sourcesToReread(snapshot).length > 0
    if (noRecords) {
      // The table as the leader keeps it: read under none — buckets folded to no project, no record, no label.
      const restored = Aggregator.fromSnapshot(snapshot, 'none', false, { dropUnread: false })
      restored.timeConfig = readTimeConfig(cfg)
      return restored
    }
    return restoreAgg(snapshot, cfg.showProjectNames === 'basename' && !verdict, false)
  }

  // --------------------------------------------------------------- core objects
  // 2.1.3 F3 (review R2-4): the snapshot's stamp before it is read — a change after this stamp is a reload's business.
  const storedStamp = fileStamp(paths.state)
  const stored = loadSnapshot(paths.state)
  // 2.1.1 audit A3-5: a snapshot that is there but cannot be used — cut short, or of a version this build does not read
  // (a later build's, after a downgrade) — is rebuilt from the transcripts and saved over; the history older than them
  // would go without a trace. A copy is kept beside it first, and the log says so.
  keepUnreadableSnapshot(paths.state, stored, (m) => log.warn(m))
  // 1.14 §3 A2 rule 4: a 1.13 snapshot under project or session is not read on — the host re-reads, and says why.
  // Logged by `bootstrap` once the role is known (2.0 §3 C7, the 1.15 F4 pattern): a follower reads the leader's table as
  // it stands, re-reads nothing and says nothing; a takeover says it then (`becomeLeader`).
  const PROJECT_REREAD_LINE = 'The per-project figures of 1.14 need one re-read of the transcripts.'
  const projectRereadAtLoad = needsProjectReread(stored, cfg.attribution)
  // 1.15 §3 A4: a names switch made while VS Code was closed — the stored table was built under hash, so no name was read.
  // Logged by `bootstrap` once the role is known (1.15 fix pass after Review 2, F4): a follower reads the leader's table
  // as it stands and re-reads nothing.
  const namesRereadAtLoad = !projectRereadAtLoad
    && needsNamesReread(stored, cfg.attribution, cfg.showProjectNames === 'basename')
  // 2.0 §0a.5: a provider the stored state's build did not read (a 1.15 build's file, which kept its cursors and dropped
  // its buckets) is read again from its files — said once by `bootstrap` (a leader) or at a takeover, English data; a
  // follower reads the leader's snapshot as written and says nothing.
  const unreadAtLoad = sourcesToReread(stored)
  const unreadLine = (sources: readonly Source[]): string =>
    `Stored state written by a build without ${sources.map((s) => SOURCE_TITLE[s]).join(' · ')}: its files are read again.`
  if (cfg.attribution !== 'none') projectSalt()
  /**
   * 2.1.3 R7-2: a snapshot this build reads by its version but cannot restore — a hand edit, a foreign writer — is kept
   * aside like an unreadable one, and the window goes on with an empty aggregator (a leader reads the transcripts again)
   * instead of an activation that rejects, or a follower's reload that throws out of its timer.
   */
  function restoredOrKept(snapshot: Snapshot | undefined, restore: (s: Snapshot | undefined) => Aggregator): Aggregator {
    try {
      return restore(snapshot)
    } catch (err) {
      keepUnreadableSnapshot(paths.state, snapshot, (m) => log.warn(m), Date.now(), errorKind(err))
      return restore(undefined)
    }
  }
  /**
   * 2.1.3 F3 (review R2-4): a window that will follow — another window's live lease stands — restores the stored state
   * as a follower does, and the follower's first reload takes that restore when `state.json` is still the file it was
   * read from (`restoredAtLoad`): a follower's activation parsed and restored a 5 MB snapshot twice. The role is decided
   * later (`updateRole`); a window that leads after all goes on as after a takeover — `becomeLeader` restores the stored
   * state again under the leader's rule wherever the follower's restore kept something the leader's would not.
   */
  const followerAtLoad = cfg.leaderElection && new Lease(paths.leader).heldByAnother()
  let restoredAtLoad: string | null = followerAtLoad ? storedStamp : null
  let agg = restoredOrKept(stored, followerAtLoad ? restoreFollowerAgg : (s) => restoreAgg(s))
  /**
   * 2.1.2 C1 (audit A3-2): the stored history a re-read of every transcript has to keep — the snapshot before an
   * attribution switch (none → project or session), a names switch (hash → basename) or the same change found at a
   * start or at a takeover of the lease. Held until the re-read has read every transcript, then carried over it
   * (`applyCarry`, `Aggregator.carryHistory`); until then every save writes it, not the half-read table, so a window
   * closed or a process ended during the re-read leaves the old history for the next start, which re-reads again. A
   * follower holds none (it reads the leader's snapshot); *Clear Stored Data…* drops it. 2.1.2 C2 (audit L-2):
   * *Re-read Token History* holds one too, under `carryRule` `before` — per provider the stored cells before the re-read's
   * first day are kept, from that day on the re-read alone counts; a switch's carry is laid over under `max`.
   */
  let carry: Snapshot | null = rereadsStoredHistory(stored, cfg.attribution, cfg.showProjectNames === 'basename') ? stored ?? null : null
  let carryRule: CarryRule = 'max'
  let snapshotBytes = fileSize(paths.state)

  const history = new QuotaHistory(paths.history, cfg.quotaHistoryDays)
  /**
   * 2.1.3 F3 (review R2-4): the stamp of the quota history as this window last loaded it — a follower's reload reads it
   * again only when it moved; undefined while this window's own samples may differ from the file (it led).
   */
  let historyStamp: string | null | undefined = fileStamp(paths.history)
  history.load()

  // 1.12 B1: the platform the credentials cascade, the consent's Claude paragraph, the Keychain question and
  // the Keychain watcher run for — read once here and handed down, never asked again at a call site.
  const platform: NodeJS.Platform = process.platform
  const consent = new NetworkConsent(context.globalState, say, {
    intervalMinutes: () => readConfig().pollIntervalMinutes,
    // 1.12 A5: the Codex paragraph says whether the app-server keeps running (the configured mode).
    appServerMode: () => readConfig().codexAppServer.mode,
    // 1.12 B4: the Claude paragraph names every source of the token on this platform.
    platform,
    keychain: () => readConfig().credentials.keychain,
  })
  // 1.12 B2: this window's Keychain gate — no Keychain read from the background before a quiet one by hand.
  const keychainGate = new KeychainGate(say)
  // A function, not a value: both paths follow `tokenPace.claudeQuotaFile` /
  // `tokenPace.codexQuotaFile`, so the dialog must read them when it is shown and
  // not keep whatever they were at activation.
  const writeConsent = new WriteConsent(context.globalState, 'writeQuotaCache', say, {
    paths: () => ({ quotaCacheFiles: externalQuotaFiles() }),
  })
  // 1.8 B2 (§0c): the keep-warm line's own consent — asked when tokenPace.cacheKeepWarm is switched on,
  // withdrawn when it is switched off.
  const keepWarmConsent = new KeepWarmConsent(context.globalState, say, { line: KEEP_WARM_LINE })

  const quotaMgr = new QuotaManager(
    quotaOptions(cfg),
    { stateFile: paths.quota, historyFile: paths.history, mirrorFile: paths.mirror, claudeJsonFile },
    say,
    () => consent.granted(),
    () => agg.codexRateLimits(),
    history,
    {
      extVersion: __EXT_VERSION__,
      // 1.7 W3 (§0a.1): a closure over the variable, not over today's aggregator — the cold scan
      // and *Clear Stored Data* put a new one in its place.
      transcriptVersion: () => agg.latestClaudeVersion(),
    },
  )

  const statusBar = new StatusBar()
  context.subscriptions.push(statusBar)

  // 1.10 A3 rule 1 (§0a.3): the window's one terminal watch — it listens only while a user wants it (the
  // keep-warm line while it may act; the prompt tool while its section is listed and the workspace is
  // trusted), and holds nothing otherwise.
  const terminalWatch = new TerminalWatch(vscode.window)
  context.subscriptions.push({ dispose: () => terminalWatch.dispose() })
  // 1.8 B2 (§0a.6–§0a.8, §0c): the opt-in keep-warm line — inert while the setting is off, without its
  // consent and in Restricted Mode; its countdown item is its own, shown whatever statusBar.show lists.
  const keepWarm = new KeepWarmHost({
    window: vscode.window,
    file: paths.keepWarm,
    log: { info: (m) => log.info(m), debug: (m) => log.debug(m), warn: (m) => log.warn(m) },
    watch: terminalWatch,
  })
  context.subscriptions.push({ dispose: () => keepWarm.dispose() })
  /** A keep-warm consent the activation could not ask for yet: this window was not focused. */
  let keepWarmAskPending = false
  // 1.10 A (§0a.1): the reader's prompt list — read while the Prompts section is listed and before every
  // operation, written only by one; nothing of it is read at activation. 1.10 A3 (§0a.4): the send types
  // into a terminal of this window that the watch finds running Claude Code or Codex, on the reader's click.
  const promptLog = { info: (m: string) => log.info(m), debug: (m: string) => log.debug(m), warn: (m: string) => log.warn(m) }
  const promptStore = new PromptStore(paths.prompts, promptLog)
  const prompts = new PromptsHost({ store: promptStore, window: vscode.window, ui: hostUi(), watch: terminalWatch, keepWarm, log: promptLog })
  context.subscriptions.push({ dispose: () => prompts.dispose() })
  /**
   * 1.10 A3 rule 10 (§0a.3 "Listening"): the watch listens for the prompt tool while the Prompts section is
   * listed and the workspace is trusted — asked at activation, on every settings change and when trust is
   * granted; keep-warm asks for itself.
   */
  const wantPromptTerminals = (now: number): void => {
    terminalWatch.want('prompts', cfg.dashboard.sections.includes('prompts') && vscode.workspace.isTrusted, now)
  }
  wantPromptTerminals(Date.now())

  const alerts = new Alerts(context.globalState, readAlertConfig(cfg), say, undefined, {
    staleAfterMs: cfg.staleAfterMinutes * 60_000,
  })

  // 1.12 C9 rule 1: the notifications' host — the context's secret storage and global state (notifyHost.ts is the
  // one module that reads the former), the channels' one real fetch, the real SMTP transport, the log, the clock.
  // Inert while tokenPace.notifications.channels is empty (rule 3): no timer, no read.
  const notifier = notifyHostFor(context, {
    fetch: httpsFetch,
    smtp: smtpTransport(),
    log: { info: (m) => log.info(m), debug: (m) => log.debug(m) },
    clock: () => Date.now(),
    config: () => cfg.notifications,
    timeConfig: () => readTimeConfig(cfg),
    input: () => notifyInput(),
    version: __EXT_VERSION__,
  })
  context.subscriptions.push({ dispose: () => notifier.dispose() })

  let ui = restoreUi(context.globalState.get<unknown>(UI_KEY), cfg, agg.projects())

  // --------------------------------------------------------------- mutable state
  let quotas: QuotaState[] = []
  let forecasts = new Map<string, Forecast>()
  let latestVm: ViewModel | undefined
  /** When the timed save last wrote the state (1.6 L5: at most every AGENT_SAVE_MS while agents run). */
  let lastTimedSave: number | null = null
  /** The input of the last status-bar render; the extension API reads the bar through it. */
  let lastStatusInput: StatusInput | null = null
  let role: Role = 'single'
  let roleWired = false
  let scanning = false
  /** 2.1.3 F3 (review R2-4): true until the activation's first frame — a follower's first reload draws none of its own. */
  let activating = true
  let ingesting = false
  /** The one-time agent replay while it runs; no ingest, roll-up or timed save meanwhile. */
  let replayRun: Promise<void> | null = null
  /** A replay that failed is tried again on the next activation, not after every ingest. */
  let replayFailed = false
  let dirty = false
  let saving = false
  /** Set on the way out: work still in flight then must not start anything new. */
  let disposed = false
  let writeConsentAsked = false
  const pendingFiles = new Set<string>()
  /**
   * An ingest of every known file was asked for (a takeover's, the sweep's) and has not started yet. Kept apart from
   * `pendingFiles`: a watcher event during the debounce made the pending read of every file one of the named files only.
   */
  let pendingAll = false
  /**
   * The cold scan's worker while it reads (1.6 R3): `dispose` terminates it, so a window closed
   * during its first minute leaves no thread behind that goes on reading every transcript.
   */
  let scanWorker: Worker | null = null

  // --------------------------------------------------------------- config helpers
  /**
   * Both external quota cache files, deduplicated and in the order the consent
   * dialog and the delete list name them. Read on every call: the two settings
   * behind them can change while the window is open.
   */
  function externalQuotaFiles(): string[] {
    const all = configuredQuotaFiles().filter((f) => f !== '')
    return all.filter((f, i) => all.indexOf(f) === i)
  }

  function quotaOptions(c: Config): QuotaOptions {
    return {
      mode: c.quotaSource,
      intervalMinutes: c.pollIntervalMinutes,
      claudeDir: claudeDirSetting(c),
      codexBinary: c.codexBinary || undefined,
      order: quotaOrdersOf(c),
      keychain: c.credentials.keychain,
      userAgent: c.userAgent,
      // Two gates: the setting asks for it and the user has agreed to that specific write. 2.1.3 R8-1: and a third, as
      // the manifest says — never in Restricted Mode; a workspace trusted later gives it back (onDidGrantWorkspaceTrust).
      writeQuotaCache: c.writeQuotaCache && writeConsent.granted() && vscode.workspace.isTrusted,
      appServerMode: c.codexAppServer.mode,
      pollOnlyWhenFocused: c.pollOnlyWhenFocused,
      // 1.12 B1–B3: the cascade's platform, the window's gate and the Keychain consent, read at every poll.
      platform,
      keychainGate,
      keychainConsent: () => consent.keychainState(),
    }
  }

  function forecastConfig(): ForecastConfig {
    return {
      ...DEFAULT_FORECAST_CONFIG,
      // A reading older than two poll intervals cannot carry a projection.
      staleAfterMs: 2 * cfg.pollIntervalMinutes * 60_000,
      // The value after the sensitivity preset has been applied, which is the one the pace
      // rule itself uses: the raw setting is 'custom' only, and a forecast measuring against
      // a different threshold than the verdict beside it is two rules for one window.
      minElapsedPercent: effectivePace(readPaceConfig(cfg)).minElapsedPercent,
    }
  }

  function scanContext(): ScanContext {
    return {
      attribution: cfg.attribution,
      projectSalt: projectSalt(),
      hashProjects: cfg.showProjectNames === 'hash',
    }
  }

  function currentRange(now: number): DayRange {
    return rangeFor(ui.range, now, readTimeConfig(cfg), agg.stats().oldestDay ?? undefined)
  }

  // --------------------------------------------------------------- rendering
  function buildVm(now: number): ViewModel {
    return buildViewModel({
      quotas,
      agg,
      history,
      cfg,
      now,
      range: currentRange(now),
      ui,
      leader: role !== 'follower',
      candidates: quotaMgr.candidates(),
      drift: quotaMgr.driftReport(),
      dataFiles: { roots: allRoots(), files: agg.stats().files },
      snapshotBytes,
      consent: consent.state(),
      bridge: bridgeInfo(),
      fingerprints: quotaMgr.fingerprints(),
      forecastCfg: forecastConfig(),
      scanning,
      // 1.11 B4 (§0a.4): the Records show none while a cold scan or the agent tables' replay is under way.
      settled: !(scanning || replayRun !== null),
      // The accessor, not a second read: `current()` above (and in `render`) is what filled
      // it, so the card and the status-bar item describe the same mirror.
      context: quotaMgr.contextReading(),
      promptCache: quotaMgr.promptCacheReading(),
      // 1.8 A1: the newest bridge reading of every session the mirror named, filled by the same
      // `current()` — the Claude card's prompt-cache block watches each by its session id.
      promptCaches: quotaMgr.promptCacheReadings(now),
      preview: statusBar.previewActive(),
      hook: hookMirror.entries(),
      // 1.8 B2: the countdown, the two card notes and today's keep-warm accounting.
      keepWarm: keepWarm.view(now, readTimeConfig(cfg)),
      // 1.9 A3: the dashboard's language picker — what is set and shown, what it may offer (the files on
      // disk, read once at activation) and VS Code's language for its Automatic line.
      language: { resolved: language, available: shippedLanguages, vscode: vscode.env.language },
      // 1.10 A: the Prompts section — prompts.json is not even looked at while the section is not listed, nor
      // is a terminal for it (P4: the target line).
      prompts: cfg.dashboard.sections.includes('prompts') ? prompts.vmInput(now, promptFacts()) : undefined,
    })
  }

  /** The whole view model, and everything that follows it; true when the model was built. */
  function rebuildVm(now: number): boolean {
    let built = false
    try {
      // Whatever the reads changed up to here is in this model (1.6 L5); the next ingest reports
      // only what comes after it.
      agg.takeChanges()
      latestVm = buildVm(now)
      built = true
      // The poll follows the newest tree there is, before a view could fail on it.
      updateAgentPoll()
      // 1.12 C9 rule 2: the whole model holds the main sessions' turns too — the notifier looks at them.
      notifier.request()
      dashboard.update(latestVm)
      views.refreshMarkdown()
    } catch (err) {
      // A broken view must never take the status bar down with it.
      log.error(`Building the view model failed: ${err}`)
    }
    return built
  }

  /**
   * 1.6 L5: the Agents section alone, on the last whole view model — what a change of the agent
   * tables alone needs, and what a bucket change gets at once while the rest of the page waits for
   * the next whole rebuild. The tree is built exactly as the whole model builds it; every other
   * field is the last model's, so the page's other sections compare equal and are not pushed.
   */
  function rebuildAgents(now: number): void {
    const vm = latestVm
    if (vm === undefined) return
    try {
      latestVm = { ...vm, agents: agentTreeFor({ agg, cfg, ui, now, hook: hookMirror.entries() }, 'page') }
      updateAgentPoll()
      // 1.12 C9 rule 2: the main sessions or the hook's waits changed — the notifier looks at them.
      notifier.request()
      dashboard.update(latestVm)
      views.refreshMarkdown()
    } catch (err) {
      log.error(`Building the agent tree failed: ${err}`)
    }
  }

  const cadence = new LiveCadence({ full: rebuildVm, agents: rebuildAgents })
  // 1.10 A3 rule 6: a terminal opened, closed or became active, or started or ended a program — the Prompts
  // section's target line may say something else now. Only while the section is listed.
  context.subscriptions.push(terminalWatch.onDidChange(() => {
    if (!disposed && cfg.dashboard.sections.includes('prompts')) cadence.event(Date.now())
  }))

  /**
   * 1.10 §0a.5: the facts a prompt's send decision reads besides the terminal, fresh at every call — the
   * workspace's trust, whether the transcripts are being read (G14, as keep-warm's frame has it), and every
   * main session of a folder with the agent hook's permission wait (G6). Times, a stop reason and flags;
   * never a text of a session, and none of it logged.
   */
  function promptFacts(): PromptHostFacts {
    const mains = agg.mainEntries()
    const tree = latestVm?.agents ?? null
    const hook = hookMirror.entries()
    return {
      trusted: vscode.workspace.isTrusted,
      settled: !(scanning || replayRun !== null),
      sessions: (projectDir) => folderSessions(projectDir, mains, tree)
        .map((s) => ({ ...s, hookWait: hookPermissionOpen(hook.get(hookKey(s.sessionId, null)) ?? null, s.lastTs) })),
    }
  }

  /** The quota readings and their forecasts for this frame; false when they could not be read. */
  function readQuotas(now: number): boolean {
    try {
      quotas = quotaMgr.current(now)
      forecasts = forecastsFor(
        quotas, history, quotaMgr.fingerprints(), forecastConfig(), now, readPaceConfig(cfg), readTimeConfig(cfg),
      )
      return true
    } catch (err) {
      log.error(`Reading the current quota failed: ${err}`)
      return false
    }
  }

  /**
   * 1.8 A5: the watched prompt caches for the status bar — the same `watchCaches` the Claude card's
   * block is cut from, over the same readings (`current()` filled them this frame) and the same main
   * records, uncapped so the entry can count every cooling session. A failure costs the bar these
   * rows, never the rest of it.
   */
  function cacheWatchFor(now: number): CacheWatchEntry[] {
    try {
      return watchCaches({ readings: quotaMgr.promptCacheReadings(now), mains: agg.mainEntries(), tcfg: readTimeConfig(cfg) }, now, Infinity)
    } catch (err) {
      log.error(`Watching the prompt caches failed: ${err}`)
      return []
    }
  }

  function drawStatusBar(now: number, watched: CacheWatchEntry[] = cacheWatchFor(now)): void {
    try {
      const tree = latestVm?.agents
      const input: StatusInput = {
        quotas, agg, cfg, now, forecasts, role, scanning, consent: consent.state(),
        context: quotaMgr.contextReading(),
        promptCache: quotaMgr.promptCacheReading(),
        // 1.7 F1: every budget, whatever the dashboard's provider switch shows — the bar follows no view.
        budgets: latestVm?.allBudgets ?? [],
        // 1.6 O1: the running agents of the newest tree there is — the same count the running
        // list's heading and the poll read. No tree, no entry.
        agents: tree ? { running: tree.running, now: tree.runningNow, more: tree.runningMore } : null,
        // 1.8 A5: every session's one-hour prompt cache, this frame — the `cache` entry counts down
        // each second, and the Claude quota tooltip lists what cools. Like the rest of the bar it
        // follows no view of the dashboard (§3.0 a).
        cacheWatch: watched,
      }
      statusBar.update(input)
      // Kept for the extension API (see `TokenPaceApi`): `buildItems` is pure, so re-running
      // it over this exact input reproduces what is on the bar without rendering twice per
      // second. Holding the input, not the result, is what makes a missing render visible —
      // the object still carries the `cfg` of the frame that was actually drawn.
      lastStatusInput = input
    } catch (err) {
      log.error(`Rendering the status bar failed: ${err}`)
    }
  }

  /** `force` marks an event (quota update, message, config change, a scan's end), not a tick. */
  function render(force = false): void {
    // After `dispose` a frame has nowhere to go. The status bar has disposed its items and
    // forgotten them, so this one would build new items that nothing ever disposes: entries
    // left on the bar by an extension that is gone. Work still under way at `dispose` ends
    // here without one — the agent replay's save, the cold scan, an ingest, a fetch.
    if (disposed) return
    const now = Date.now()
    const readingsOk = readQuotas(now)
    // The view model is built first so the status bar can take the budget rows from it
    // rather than deriving them a second time; `rebuildVm` swallows its own errors, so a
    // broken view still cannot take the bar down with it.
    if (force) cadence.event(now)
    else cadence.tick(now)
    if (!readingsOk) return
    const watched = cacheWatchFor(now)
    drawStatusBar(now, watched)
    // 1.8 B2: the keep-warm frame — its countdown ticks here, every second; a countdown that starts or
    // ends, a line that goes or is answered, rebuilds the page at once, for the card's note.
    if (keepWarmTick(now, watched)) cadence.event(now)
  }

  /**
   * 1.8 B2 (§3 B2): one frame of the keep-warm host, on the facts of this second — the watched sessions
   * the bar has just drawn, every session's bridge reading, the main records, the newest Agents tree,
   * the agent hook's entries and the quota readings. A failure costs keep-warm this frame, never the bar.
   * With the setting off and nothing left to finish — no terminal listened to, no item on screen, no line
   * waiting for its answer (`atRest`) — no frame is gathered at all (1.8 Review 3, P12). 1.10 B7 (G14):
   * `settled` — no cold scan and no replay of the agent tables under way; while either runs the records
   * the guards read are being rebuilt, and no countdown starts or ends with a line.
   */
  function keepWarmTick(now: number, watched: CacheWatchEntry[]): boolean {
    if (!cfg.cacheKeepWarm && keepWarm.atRest()) return false
    try {
      return keepWarm.tick({
        now,
        enabled: cfg.cacheKeepWarm,
        consent: keepWarmConsent.state(),
        trusted: vscode.workspace.isTrusted,
        settled: !(scanning || replayRun !== null),
        entries: watched,
        readings: quotaMgr.promptCacheReadings(now),
        mains: agg.mainEntries(),
        tree: latestVm?.agents ?? null,
        hook: hookMirror.entries(),
        quotas,
        tcfg: readTimeConfig(cfg),
        alignment: cfg.alignment === 'right' ? vscode.StatusBarAlignment.Right : vscode.StatusBarAlignment.Left,
      })
    } catch (err) {
      log.error(`Keep-warm failed: ${err}`)
      return false
    }
  }

  /**
   * 1.6 L5: the frame after an ingest, sized by what the ingest changed (`Aggregator.takeChanges`):
   * the agent tables alone rebuild the Agents section and nothing else; the buckets rebuild the
   * whole view model when the last whole one is VM_MIN_INTERVAL_MS old, else the Agents section
   * now and the rest with the next whole rebuild — the tick's, within the interval. The status bar
   * is drawn either way: its figures come from the aggregator itself.
   */
  function renderIngest(changes: IngestChanges): void {
    if (disposed) return
    const now = Date.now()
    const readingsOk = readQuotas(now)
    cadence.ingested(changes, now)
    if (readingsOk) drawStatusBar(now)
  }

  /**
   * Debug only: which source answered, and how old every candidate was.
   *
   * Ids, ages and the parsers' own problem texts — the same material the
   * data-quality section shows, and nothing that a source ever put in a number.
   */
  function logQuotaSources(): void {
    if (!log.debugEnabled) return
    const cands = quotaMgr.candidates()
    // The manager's memo makes this exactly the reading the candidate list belongs
    // to — asking for it again here does not read a file a second time.
    for (const q of quotaMgr.current()) {
      const list = (cands[q.source] ?? []).map((c) => {
        const age = c.ageSec === null ? 'no timestamp' : `${Math.round(c.ageSec)} s`
        return `${c.id} ${age}${c.ok ? '' : ` (${c.problem ?? 'no reading'})`}`
      })
      const chosen = q.ok
        ? `origin ${q.origin ?? 'unknown'}`
        : `no figure (${q.problemKind ?? 'unknown'})`
      log.debug(`Quota ${q.source}: ${chosen} — ${list.join(' · ') || 'no candidate source'}`)
    }
  }

  function bridgeInfo(): { installed: boolean; shadowed: boolean; mirrorAge: number | null } | null {
    try {
      const s = bridgeState(bridgePaths, context.globalState)
      return { installed: s.installed, shadowed: s.shadowed, mirrorAge: s.mirrorAgeMs }
    } catch {
      // The bridge state is a nicety; an unreadable settings.json is not an outage.
      return null
    }
  }

  // --------------------------------------------------------------- views
  function onMessage(m: WebviewMessage): void {
    if (m.type === 'refresh') {
      render(true)
      return
    }
    // 1.9 A3 (§0a.3): the picker's choice is a setting, not view state — written once into the user
    // settings; the change event applies it (A2 rule 4) and the dashboard's next push brings the words.
    if (m.type === 'setLanguage') {
      void writeLanguage(m.id)
      return
    }
    if (m.type === 'command') {
      void vscode.commands.executeCommand(m.id)
      return
    }
    // 1.10 §0a.2: the Prompts section's four messages — only while the section is listed (Review 1b F8: a page
    // drawn before the section was taken out cannot change the list or type anything); the palette's
    // *Restore Default Prompts* is a command and not gated.
    if (m.type === 'promptSave' || m.type === 'promptDelete' || m.type === 'promptMove' || m.type === 'promptSend') {
      if (!cfg.dashboard.sections.includes('prompts')) {
        log.info('Prompts: an operation was dropped (the section is not listed)')
        return
      }
      // 1.10 A3: the send flow — the reader's click on that entry; the text is the entry's as read at the send,
      // never the page's. Its outcome is the section's flash, pushed when the flow ends.
      if (m.type === 'promptSend') {
        void prompts.send(m.id, promptFacts).then(() => { if (!disposed) render(true) },
          (err) => log.error(`Sending a prompt failed: ${errorKind(err)}`))
        return
      }
      // Save, delete, move — applied to prompts.json, answered by the next push (the list as it is now, or the
      // flash that says why nothing was saved). No view state changes.
      const op: PromptOp = m.type === 'promptSave' ? { op: 'save', id: m.id, title: m.title, text: m.text }
        : m.type === 'promptDelete' ? { op: 'delete', id: m.id }
          : { op: 'move', id: m.id, dir: m.dir }
      prompts.apply(op)
      render(true)
      return
    }
    // The gear of a section header: the settings editor, filtered to the settings that
    // decide what that section shows. Nothing about the view changes, so nothing is stored.
    if (m.type === 'openSectionSettings') {
      void vscode.commands.executeCommand('workbench.action.openSettings', sectionSettingsQuery(m.key))
      return
    }
    const next = applyMessage(ui, m, cfg.attribution)
    // `applyMessage` returns the same object when nothing changed — identity is the signal.
    if (next !== ui) {
      ui = next
      void context.globalState.update(UI_KEY, ui)
    }
    render(true)
  }

  const dashboard = new DashboardProvider(onMessage, say)
  context.subscriptions.push(
    // The provider too, not only its registration: a section it holds back waits on a timer.
    dashboard,
    vscode.window.registerWebviewViewProvider(DashboardProvider.viewType, dashboard, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  )

  const views: NativeViews = registerNativeViews(context, {
    getVm: () => latestVm ?? buildVm(Date.now()),
    // The markdown document prints every node of the tree (1.6 D3), which the dashboard's
    // payload no longer carries: it is built on demand, for the moment the view model is of.
    getAgentTextTree: () => agentTreeFor({ agg, cfg, ui, now: latestVm?.now ?? Date.now(), hook: hookMirror.entries() }, 'text'),
    run: (command, ...args) => vscode.commands.executeCommand(command, ...args),
    getExportInput: () => ({ agg, range: currentRange(Date.now()), cfg }),
  })

  // 1.6 O4: the agent hook's setup document — read-only, built from this machine's storage path
  // whenever it is opened (see `showAgentHookSetup`).
  const hookDocChanged = new vscode.EventEmitter<vscode.Uri>()
  const hookDocs = { refresh: (): void => hookDocChanged.fire(vscode.Uri.parse(HOOK_SETUP_URI)) }
  context.subscriptions.push(
    hookDocChanged,
    vscode.workspace.registerTextDocumentContentProvider(HOOK_SETUP_SCHEME, {
      onDidChange: hookDocChanged.event,
      provideTextDocumentContent: () => hookSetupDocument(storage),
    }),
  )

  const bridgePaths: BridgePaths = {
    settingsFile: path.join(claudeDir, 'settings.json'),
    claudeDir,
    // 1.8 §7a Q16: the command names the copy in globalStorage, which an update of the extension
    // leaves in place; the bundle in the versioned extension folder is only what it is copied from.
    script: path.join(storage, BRIDGE_SCRIPT_NAME),
    bundle: context.asAbsolutePath(path.join('dist', BRIDGE_SCRIPT_NAME)),
    mirror: paths.mirror,
  }
  try {
    // An update reaches a status line connected before it; nothing is copied without a copy there.
    if (refreshBridgeScript(bridgePaths.bundle, bridgePaths.script)) {
      log.info('Status line bridge: the script in the extension storage was updated.')
    }
  } catch (err) {
    log.warn(`Status line bridge: the script in the extension storage could not be updated (${errorKind(err)}).`)
  }
  try {
    // 1.8 §7a Q16: a command an install of 1.3–1.7 wrote names the versioned extension folder; it is
    // moved to the copy once — the consented write of the install, with its backup, never in
    // Restricted Mode — and the state below reports what the status line really runs.
    const moved = await migrateBridge(bridgePaths, context.globalState, {
      restricted: !vscode.workspace.isTrusted,
      log: say,
    })
    if (moved.kind === 'restricted' && moved.node === true) {
      log.info('Status line bridge: the node the installed command runs is gone; it is pointed at the node on the PATH in a trusted window.')
    } else if (moved.kind === 'restricted') {
      log.info('Status line bridge: the installed command names the extension folder of an older version; it is moved to the extension storage in a trusted window.')
    }
    // 2.1.3 R4-8: the state below reads not installed, which the dashboard and the diagnostics show.
    if (moved.kind === 'nodeMissing') log.warn('Status line bridge: the node the installed command runs is gone, and no node is on the PATH.')
    if (moved.kind === 'failed') log.warn(`Status line bridge: the installed command could not be moved to the extension storage (${moved.cause}).`)
  } catch (err) {
    log.warn(`Status line bridge: the installed command could not be checked (${errorKind(err)}).`)
  }
  registerBridgeCommands(context, {
    memento: context.globalState,
    paths: bridgePaths,
    // Read at call time: a workspace can become trusted while the window is open.
    restricted: () => !vscode.workspace.isTrusted,
    log: say,
    // Installing or removing the bridge changes the status-line mirror, one of the
    // sources the manager reads.
    onChange: () => { quotaMgr.invalidate(); render(true) },
  })

  // --------------------------------------------------------------- scanning
  /** What a scan worker answers: its snapshot and (2.0 §3 B10) the counts its Gemini reader set aside. */
  interface WorkerAnswer { snapshot: Snapshot; gemini: GeminiQuality | null }

  function runWorker(snapshot: Snapshot, onProgress: (done: number, total: number) => void): Promise<WorkerAnswer> {
    const workerFile = path.join(context.extensionPath, 'dist', 'scanWorker.js')
    return new Promise((resolve, reject) => {
      const worker = new Worker(workerFile, {
        workerData: {
          snapshot,
          ctx: scanContext(),
          timeConfig: readTimeConfig(cfg),
          dirs: transcriptDirs(cfg),
        },
      })
      // Kept until it is done, whichever way that happens: `dispose` terminates what is still here, and so does a
      // newer cold scan (2.0 §3 C5).
      scanWorker = worker
      const release = (): void => { if (scanWorker === worker) scanWorker = null }
      worker.on('message', (msg: {
        type?: string; done?: number; total?: number; snapshot?: Snapshot; message?: string; gemini?: GeminiQuality
      }) => {
        if (msg?.type === 'progress') onProgress(msg.done ?? 0, msg.total ?? 0)
        else if (msg?.type === 'done') {
          release()
          // 2.0 §3 B10: the counts travel with the snapshot — a superseded scan's are dropped with it (§3 C5).
          resolve({ snapshot: msg.snapshot as Snapshot, gemini: msg.gemini ?? null })
          void worker.terminate()
        }
        else if (msg?.type === 'error') { release(); reject(new Error(msg.message ?? 'worker error')); void worker.terminate() }
      })
      worker.on('error', (err) => { release(); reject(err) })
      // 2.0 fix pass (Review 3 F1): every exit without an answer settles the promise — a worker terminated before it
      // came online exits with code 0 (Node 22), and a run left pending would hold its caller (bootstrap's progress item,
      // the first quota tick, every question after it) for good. After the answer the reject is a no-op.
      worker.on('exit', (code) => { release(); reject(new Error(`Worker exited (code ${code}) before answering`)) })
    })
  }

  /**
   * 2.0 §3 C5 (R-R2-115-cold-scan-race): the newest cold scan's number. A cold scan started while another reads — an
   * attribution or names switch during the first start's scan, two switches in a row — terminates the running worker
   * and takes the next number; a scan's answer is applied only while its number is still the newest, so a worker
   * whose answer was already on its way when it was cancelled can never land last and empty the aggregator (or put
   * back the table of the setting before the switch).
   */
  let scanGeneration = 0
  /** The newest cold scan, so a superseded caller goes on only once the scan that replaced it is done. */
  let newestScan: Promise<void> | null = null
  /**
   * 2.1 §3 A2 (R-R3-200-progress-after-cancel): bootstrap's progress writer — its item's "{0} of {1} files" — while
   * bootstrap waits for the first start's scan, null before and after. A scan started meanwhile without a writer of its
   * own (an attribution or names switch) reports to it, so the item follows the scan that is reading.
   */
  let scanProgress: ((done: number, total: number) => void) | null = null

  /**
   * 2.1.2 C1 (audit A3-2): once a re-read has read every transcript, the stored history it is to keep goes over it
   * (`Aggregator.carryHistory`) — counts in the log, never a key or a path. True when there was one to carry.
   */
  function applyCarry(): boolean {
    if (carry === null) return false
    const old = Aggregator.carryFrom(carry)
    carry = null
    // 2.1.2 C3 (audit R-1): under `before` the files the re-read did not read are asked for — one still there keeps its
    // provider's stored cells by the `max` rule (`carryHistory`).
    // 2.1.2 C4 (audit F-2): a file whose stat is refused, or whose configured directory is away, may be there too.
    const r = agg.carryHistory(old, Date.now(), carryRule, transcriptMayBeThere)
    // 2.1.2 C4 (audit V-5): and the providers a file not read kept on the larger-of-two rule.
    log.info(carryLogLine(carryRule, r))
    dirty = true
    return true
  }

  /** `onProgress`: the caller's writer; without one the scan reports to `scanProgress` while there is one, else to none. */
  async function coldScan(onProgress?: (done: number, total: number) => void): Promise<void> {
    const run = coldScanRun(onProgress ?? null)
    newestScan = run
    let waited: Promise<void> = run
    await waited
    // Superseded: the caller's roll-up, save and frame belong after the scan that replaced this one.
    while (newestScan !== null && newestScan !== waited) {
      waited = newestScan
      await waited
    }
  }

  async function coldScanRun(onProgress: ((done: number, total: number) => void) | null): Promise<void> {
    const generation = ++scanGeneration
    const newest = (): boolean => generation === scanGeneration
    // 2.1 §3 A2: only the newest scan reports — a cancelled worker's message posted before its terminate() still
    // arrives (Node delivers it) and is dropped. The writer is looked up per message: bootstrap's ends with its item.
    const report = (done: number, total: number): void => {
      if (!newest()) return
      const write = onProgress ?? scanProgress
      if (write) write(done, total)
    }
    // 2.0 §3 C5: the cancel — the older scan's worker goes now; its answer, should one still arrive, is not applied.
    if (scanWorker) {
      const older = scanWorker
      scanWorker = null
      log.info('Cold start: a newer scan replaces the one still reading.')
      void older.terminate().catch(() => undefined)
    }
    scanning = true
    // 1.6 L5 (§7c, Review 1 #2): a scan that starts with no cursor at all — the first start, a
    // re-read, a switch of the attribution — reads every line from the first byte through this
    // build's readers, so the agent tables it leaves are of this build's revision already, and the
    // replay after it would only read the same lines again, the tree half built meanwhile. It is
    // marked so, and the replay runs only after a stored state that was read on from its cursors.
    const fromNothing = agg.cursors.size === 0
    try {
      const { snapshot, gemini } = await runWorker(agg.toSnapshot(), report)
      // 1.7 D-C: the worker's answer can arrive after `dispose` — Node still delivers a message
      // posted just before `terminate`. The exit save has stored what there was; an aggregator
      // swapped in now serves no window, and its "Cold start done" line would land in whatever
      // log comes next.
      if (disposed) return
      // 2.0 §3 C5: the same for a scan a newer one replaced — its table is of the settings before the switch.
      if (!newest()) return
      // 2.0 §3 B1/B5: what the worker's Gemini reader set aside — counts, said once.
      if (gemini) logGeminiQuality({ totalsShort: 0, toolsDropped: 0, idsForgotten: 0, filesAtCap: 0 }, gemini)
      agg = restoreAgg(snapshot)
      // 2.0 §3 B10: and kept for the aggregator the snapshot becomes — the data quality states them.
      if (gemini) agg.addGeminiQuality(gemini)
      if (fromNothing) agg.agentsRevision = AGENT_TABLES_REVISION
      log.info(`Cold start done: ${snapshot.buckets.length} bucket(s), ${Object.keys(snapshot.cursors).length} file(s)`)
      applyCarry()
      // 2.0 §0a.6: a Gemini file at the cap of its counted ids is said.
      const atCap = agg.geminiQuality().filesAtCap
      if (atCap > 0) log.info(`Gemini CLI recordings: ${atCap} file(s) at ${GEMINI_SEEN_CAP} counted ids — older ids are forgotten, a rewrite of such a file may count them again.`)
    } catch (err) {
      // 1.6 R3: disposed while the worker read — `dispose` terminated it. The exit save has
      // stored what there was, and a scan of every transcript on this thread now would read them
      // all for a window that is gone.
      if (disposed) return
      // 2.0 §3 C5: cancelled by a newer scan — that one reads; this one falls back to nothing.
      if (!newest()) return
      log.error(`Cold start in the worker failed, falling back to the main thread: ${err}`)
      const target = agg
      const done = await scan(target, { ctx: scanContext() }).then(() => true, (e) => {
        log.error(`The fallback failed too: ${e}`)
        return false
      })
      // Only a scan that read everything leaves whole tables; one that failed half-way is replayed.
      if (fromNothing && done && target === agg) target.agentsRevision = AGENT_TABLES_REVISION
      // A scan that failed half-way leaves the carry to the next read of every file (the sweep's ingest).
      if (done && target === agg) applyCarry()
    } finally {
      // 2.0 §3 C5: a superseded scan leaves the flag to the scan still reading.
      if (newest()) {
        scanning = false
        dirty = true
        // The scan may have read newer Codex rate limits out of the transcripts; a memoised
        // reading taken before it would show "unavailable" for up to five seconds.
        quotaMgr.invalidate()
        // 2.1.3 R7-9: a line written while the cold scan read (the first seconds to minutes of a window) waited for the
        // sweep — up to a minute — when no later event came.
        rearmParked()
      }
    }
  }

  let ingestTimer: ReturnType<typeof setTimeout> | undefined

  /** 2.1.3 R7-9: what was parked while a scan, an ingest or a replay ran, read once that work has ended. */
  function rearmParked(): void {
    if (!disposed && (pendingAll || pendingFiles.size > 0) && replayRun === null) armIngest()
  }

  /** Reads `file` after the debounce; without one, every known file. */
  function scheduleIngest(file?: string): void {
    // A follower leaves the transcripts to the leader, and after `dispose` no timer is armed.
    if (!readsTranscripts()) return
    if (file) pendingFiles.add(file)
    else pendingAll = true
    armIngest()
  }

  function armIngest(): void {
    if (!readsTranscripts() || ingestTimer) return
    ingestTimer = setTimeout(() => {
      ingestTimer = undefined
      // What waits here stays parked: the scan, the ingest or the replay in its way hands it back when it ends.
      if (scanning || ingesting || replayRun !== null || role === 'follower') return
      // A read of every file covers the named ones; an event that came during the debounce never narrows it to them. On
      // macOS one always can: a new watcher is told of changes made just before it started, so a takeover's own watchers
      // turned its read of every file into one of the files last written, and the carry waited for the next sweep.
      const files = pendingAll || pendingFiles.size === 0 ? undefined : [...pendingFiles]
      pendingAll = false
      pendingFiles.clear()
      ingesting = true
      const target = agg
      const skippedBefore = target.journalSkipped
      const geminiBefore = target.geminiQuality()
      void scan(target, { files, ctx: scanContext() })
        .then((n) => {
          // Counts only — a line is never logged, in no mode and to no sink. A journal line too
          // long to be read without its head is skipped (1.6 §0a.1), and only counted here.
          const skipped = target.journalSkipped - skippedBefore
          log.debug(`Ingest: ${files ? `${files.length} changed file(s)` : 'every known file'}`
            + ` → ${n} counted line(s)${skipped > 0 ? `, ${skipped} journal line(s) skipped` : ''}`)
          logGeminiQuality(geminiBefore, target.geminiQuality())
          // 2.1.2 C1 (audit A3-2): a takeover's re-read is this ingest of every file — the stored history goes over it.
          const carried = files === undefined && target === agg && readsTranscripts() && applyCarry()
          // A counted Codex line can carry a fresh rate-limit block — same memo rule as the cold scan.
          // What the lines changed decides how much of the page is rebuilt (1.6 L5).
          if (n > 0 || carried) { dirty = true; quotaMgr.invalidate(); renderIngest(target.takeChanges()) }
        })
        .catch((err) => log.error(`Ingest failed: ${err}`))
        .finally(() => {
          ingesting = false
          // A replay that found this ingest in its way runs now.
          void replayAgentTables('deferred')
          // 2.1.3 R7-9: what the watcher or the agent poll reported while this ingest read was parked by the debounce
          // (it returns while an ingest runs); it is read now, not at the next event or the sweep's minute. A replay that
          // started above hands them back when it ends.
          rearmParked()
        })
    }, INGEST_DEBOUNCE_MS)
  }

  function rollup(now: number): void {
    // Never while data is moving: a roll-up folds hour buckets a running ingest still writes to,
    // and prunes the agent tables a replay is rebuilding.
    if (scanning || ingesting || replayRun !== null || role === 'follower') return
    try {
      const r = agg.rollup(now, cfg.hourRetentionDays, cfg.retentionDays, readTimeConfig(cfg))
      if (r.hoursMerged > 0 || r.daysMerged > 0) {
        log.info(`Roll-up: ${r.hoursMerged} hour bucket(s) and ${r.daysMerged} day bucket(s) merged`)
      } else {
        log.debug('Roll-up: 0 hour bucket(s) and 0 day bucket(s) merged')
      }
      dirty = true
    } catch (err) {
      log.error(`Roll-up failed: ${err}`)
    }
  }

  // --------------------------------------------------------------- agents
  /**
   * The hot-directory poll: while the tree shows an agent at work, the agent directories of
   * every active session are listed every AGENT_POLL_MS and each new or changed file goes to
   * the ingest like a watcher event — and so does the run record (1.6 L4) of each of those
   * sessions' runs whose size or time changed; the one-minute sweep's scan of every file reads the
   * records of the other runs that have not stated an end, and the replay every run's once. It
   * follows the view model (`updateAgentPoll` after every rebuild), so it stops by itself once
   * nothing runs; a follower never polls.
   */
  const agentPoll = new AgentPoll(pollAgentFiles)

  /** Asked again after every wait: the lease can change hands while a pass or a replay runs. */
  function readsTranscripts(): boolean {
    return role !== 'follower' && !disposed
  }

  function updateAgentPoll(): void {
    const wanted = readsTranscripts() && agentPollWanted(latestVm?.agents)
    if (!agentPoll.set(wanted)) return
    // Counts only, like every line about transcripts.
    log.debug(wanted
      ? `Agent poll: on, every ${AGENT_POLL_MS / 1000} s — ${latestVm?.agents.running ?? 0} running agent(s)`
      : 'Agent poll: off')
  }

  async function pollAgentFiles(): Promise<void> {
    // 1.6 O4: the agent hook's mirror, in case its watcher missed a change — one `lstat` when it did not.
    refreshHook()
    // Not while a scan or the replay moves the records the pass reads its sessions from.
    if (scanning || replayRun !== null || !readsTranscripts()) return
    try {
      const found = await agentPollFiles(agg, Date.now())
      if (!readsTranscripts() || (found.changed.length === 0 && found.records.length === 0)) return
      // 1.6 L4: a run record of an active session that changed goes to the ingest too, which reads it
      // with the key-picker for its run — never tailed as a transcript (scan.ts).
      for (const file of [...found.changed, ...found.records]) scheduleIngest(file)
      log.debug(`Agent poll: ${found.changed.length} of ${found.listed} agent file(s) changed`
        + ` in ${found.sessions} active session(s)`
        + (found.records.length > 0 ? `, ${found.records.length} run record(s)` : ''))
    } catch (err) {
      // Best effort by design — the sweep finds within the minute whatever a pass missed.
      log.debug(`Agent poll: a pass failed (${errorKind(err)})`)
    }
  }

  /**
   * The one-time replay of the agent tables. A snapshot written by a build without them
   * (version 6), or without a table this build fills from lines already read — the workflow
   * runs of version 8 —, holds cursors past every line its transcripts had, so the ingest alone
   * would give the tree only what is written from now on; `replayAgents` reads the Claude
   * transcripts and journals of the agent retention once more, up to what was counted, for the
   * agent tables and nothing else. Due whenever this aggregator's tables are not of the current
   * revision (AGENT_TABLES_REVISION) — after a cold start that read on from a stored state of an
   * older revision, after an update that raised it; not after a scan that started with no cursor
   * at all, which read every line itself (1.6 L5, `coldScan`) — and never while a scan or an ingest
   * moves the data, nor in a follower,
   * which renders the leader's tables. A replay that had to wait is retried when the next ingest
   * ends (the sweep brings one every minute). Counts and a duration are logged; never a path or
   * a line.
   */
  function replayAgentTables(why: 'cold start' | 're-read' | 'deferred'): Promise<void> {
    if (replayRun) return replayRun
    if (!readsTranscripts() || replayFailed || scanning || ingesting || agg.agentsRevision === AGENT_TABLES_REVISION) {
      return Promise.resolve()
    }
    const target = agg
    const started = Date.now()
    replayRun = (async () => {
      try {
        const files = agentReplayFiles(target, started)
        const skippedBefore = target.journalSkipped
        const changed = await replayAgents(target, files, scanContext())
        target.agentsRevision = AGENT_TABLES_REVISION
        const skipped = target.journalSkipped - skippedBefore
        log.info(`Agent replay (${why}): ${files.length} file(s) read again, ${changed} change(s),`
          + ` ${Date.now() - started} ms${skipped > 0 ? `, ${skipped} journal line(s) skipped` : ''}`)
        // A re-read or a lost lease can have put another aggregator in place meanwhile; this
        // one is gone then, and there is nothing of it to save or show.
        if (target !== agg || !readsTranscripts()) return
        dirty = true
        // A save already under way wrote the state before the replay ended: the timed save
        // takes this one, as `dirty` stays set.
        if (!saving) {
          dirty = false
          await saveState()
        }
        render(true)
      } catch (err) {
        replayFailed = true
        log.error(`Agent replay failed (${errorKind(err)}); it is tried again on the next start.`)
      }
    })().finally(() => {
      replayRun = null
      // What the watcher, the poll and the sweep reported meanwhile waited for the replay.
      rearmParked()
    })
    return replayRun
  }

  // --------------------------------------------------------------- persistence
  async function saveState(): Promise<void> {
    // After `dispose` the exit save has written the state and the lease is given up: a save
    // started now could only race that one, or overwrite the file of the window that leads next.
    if (role === 'follower' || saving || disposed) return
    saving = true
    // 2.1.1 audit A3-5: a temp file of this process — with leaderElection off, or a lease handed over while the old
    // leader's save was under way, two windows wrote the same `state.json.tmp`.
    const tmp = `${paths.state}.tmp-${process.pid}`
    try {
      // 2.1.2 C1 (audit A3-2): while a re-read waits to carry the stored history, the stored history is what is written.
      await fs.promises.writeFile(tmp, JSON.stringify(carry ?? agg.toSnapshot()))
      // `dispose` came while the file was written: the exit save has put a newer state in
      // place, and this older one must not replace it.
      if (disposed) {
        await fs.promises.rm(tmp, { force: true }).catch(() => undefined)
        return
      }
      await fs.promises.rename(tmp, paths.state)
      snapshotBytes = fileSize(paths.state)
    } catch (err) {
      log.warn(`Could not persist the snapshot: ${err}`)
      // 2.1.3 R7-8: a write cut short (a full disk) or a refused rename (Windows, a reader holding state.json) leaves no
      // full-size copy under this process's id behind.
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined)
    } finally {
      saving = false
    }
  }

  function saveStateSync(): void {
    if (role === 'follower') return
    // A temp file of its own: a save still under way writes `state.json.tmp-<pid>`, and two writers
    // on one file can leave the start of one snapshot in front of the end of the other.
    const tmp = `${paths.state}.exit.tmp-${process.pid}`
    try {
      fs.writeFileSync(tmp, JSON.stringify(carry ?? agg.toSnapshot()))
      fs.renameSync(tmp, paths.state)
    } catch {
      // On the way out there is nothing left to report to. 2.1.3 R7-8: nor a temp file to leave behind.
      try { fs.rmSync(tmp, { force: true }) } catch { /* gone or not ours to remove */ }
    }
  }

  // --------------------------------------------------------------- watchers
  const transcriptWatchers: fs.FSWatcher[] = []
  const followerWatchers: fs.FSWatcher[] = []
  let quotaWatchers: fs.FSWatcher[] = []
  let hookWatchers: fs.FSWatcher[] = []
  let hookFileTimer: ReturnType<typeof setTimeout> | undefined
  let credentialsWatcher: { dispose(): void } | null = null
  /** 1.12 B5 rule 2: the Keychain item's watcher (macOS, under the Keychain consent and the setting). */
  let keychainWatcher: { dispose(): void } | null = null
  let sweepTimer: ReturnType<typeof setInterval> | undefined
  let followerTimer: ReturnType<typeof setTimeout> | undefined
  let quotaFileTimer: ReturnType<typeof setTimeout> | undefined

  function closeAll(list: fs.FSWatcher[]): void {
    for (const w of list) {
      try { w.close() } catch { /* already closed */ }
    }
    list.length = 0
  }

  /**
   * 2.0 §3 B1/B5, §0a.6: what the Gemini reader set aside during a read — counts, never a line or an id: responses whose
   * recorded total is short of input + output (counted as recorded), tool calls without a usable name or id, and counted
   * ids forgotten past GEMINI_SEEN_CAP (a rewrite of that file may count them again). Never silent, never a dialog.
   */
  function logGeminiQuality(before: GeminiQuality, now: GeminiQuality): void {
    const parts: string[] = []
    if (now.totalsShort > before.totalsShort) parts.push(`${now.totalsShort - before.totalsShort} response(s) whose total is short of input + output (counted as recorded)`)
    if (now.toolsDropped > before.toolsDropped) parts.push(`${now.toolsDropped - before.toolsDropped} tool call(s) without a usable name or id not counted`)
    if (now.idsForgotten > before.idsForgotten) {
      parts.push(`${now.idsForgotten - before.idsForgotten} counted id(s) beyond ${GEMINI_SEEN_CAP} per file forgotten — a rewrite of such a file may count them again`)
    }
    if (parts.length > 0) log.info(`Gemini CLI recordings: ${parts.join('; ')}.`)
  }

  function watchTranscripts(): void {
    if (transcriptWatchers.length > 0) return
    // 2.0 §3 A3 rule 7: every provider's roots, and an event counts only for a file its provider's
    // adapter takes (`matches(name, file)`) — the walk's own predicate, not a suffix of its own.
    for (const root of allRoots()) {
      // 2.1.3 F5 (review R1-2): a root that is not there (Codex's archived_sessions/ before the first archive, a provider
      // never installed) gets no watcher and no warning — the sweep walks it once it exists.
      if (!isDirectory(root)) continue
      try {
        const w = fs.watch(root, { recursive: true }, (_event, name) => {
          if (!name) return
          const file = path.join(root, String(name))
          if (transcriptSourceOf(file) === null) return
          scheduleIngest(file)
        })
        w.on('error', (e) => log.warn(`Watcher on ${root} disturbed: ${e}`))
        transcriptWatchers.push(w)
      } catch (err) {
        log.warn(`No watcher on ${root} (${err}) — falling back to the periodic sweep.`)
      }
    }
    // Safety net: on Linux fs.watch loses events for new subdirectories and for atomic
    // replacement. Silent undercounting is the worst failure mode for a counting tool.
    if (!sweepTimer) sweepTimer = setInterval(() => scheduleIngest(), SWEEP_MS)
  }

  function stopTranscriptWatchers(): void {
    closeAll(transcriptWatchers)
    if (sweepTimer) { clearInterval(sweepTimer); sweepTimer = undefined }
  }

  /** Watches the directory rather than the file: an atomic replace breaks a file watch. */
  function watchFiles(files: string[], onChange: () => void): fs.FSWatcher[] {
    const byDir = new Map<string, Set<string>>()
    for (const file of files) {
      if (!file) continue
      const dir = path.dirname(file)
      const set = byDir.get(dir) ?? new Set<string>()
      set.add(path.basename(file))
      byDir.set(dir, set)
    }
    const out: fs.FSWatcher[] = []
    for (const [dir, names] of byDir) {
      try {
        const w = fs.watch(dir, (_event, name) => {
          if (!name || !names.has(path.basename(String(name)))) return
          onChange()
        })
        w.on('error', () => { /* a vanished directory is covered by the periodic tick */ })
        out.push(w)
      } catch {
        // The directory does not exist yet — the tick keeps re-reading anyway.
      }
    }
    return out
  }

  function watchQuotaFiles(): void {
    closeAll(quotaWatchers)
    quotaWatchers = watchFiles(
      [...configuredQuotaFiles(), paths.mirror, claudeJsonFile],
      () => {
        if (quotaFileTimer) return
        quotaFileTimer = setTimeout(() => {
          quotaFileTimer = undefined
          // The manager may replay a reading for a few seconds; one of the files it
          // read has just changed, so that answer is now the older one.
          quotaMgr.invalidate()
          // 2.1.3 F3 (review R7-1): the tick's frame — the bar with the fresh reading at once, the whole view model at most
          // every VM_MIN_INTERVAL_MS. The bridge rewrites the mirror at every status-line run (every ~300 ms while a session
          // streams), and an event's frame rebuilt the whole model for each write, in every window. A finished fetch, a
          // message and a setting still rebuild it at once.
          render()
          logQuotaSources()
        }, QUOTA_FILE_DEBOUNCE_MS)
      },
    )
  }

  /**
   * 1.6 O4: the agent hook's mirror file, read again when it changed — its entries are the tree's
   * markers, so a change rebuilds the Agents section alone. In every role: the file is in this
   * window's own storage, not a transcript, and a follower draws its markers too.
   */
  function refreshHook(): void {
    if (disposed) return
    let changed = false
    try {
      changed = hookMirror.refresh(Date.now())
    } catch (err) {
      log.debug(`Agent hook: the mirror could not be read (${errorKind(err)})`)
    }
    if (changed) {
      rebuildAgents(Date.now())
      // 1.12 C9 rule 2: a wait began or ended — also before the first whole model, which `rebuildAgents` needs.
      notifier.request()
    }
  }

  function watchHookFile(): void {
    closeAll(hookWatchers)
    hookWatchers = watchFiles([hookMirror.file], () => {
      if (hookFileTimer || disposed) return
      hookFileTimer = setTimeout(() => {
        hookFileTimer = undefined
        refreshHook()
      }, HOOK_FILE_DEBOUNCE_MS)
    })
  }

  /**
   * The sign-in watchers (1.12 B5): the credentials file by its size and mtime (since 1.0.0) and — on macOS,
   * under the Keychain consent and `tokenPace.credentials.keychain` — the Keychain item by its modification
   * date. On the leader only, in `poll` mode after consent; both stop when that ends. A change of either is a
   * background fetch (`forcePoll` without a user action): the gate decides whether it may read the Keychain.
   */
  function ensureCredentialsWatcher(): void {
    // Only ever touched in `poll` mode after consent — the file holds the access token.
    const wanted = role !== 'follower' && cfg.quotaSource === 'poll' && consent.granted()
    const recheck = (): void => {
      log.info('Claude credentials changed — re-checking the quota.')
      quotaMgr.forcePoll(onQuotaUpdate)
    }
    if (wanted && !credentialsWatcher) {
      credentialsWatcher = watchCredentials(claudeDirSetting(cfg), recheck)
    } else if (!wanted && credentialsWatcher) {
      credentialsWatcher.dispose()
      credentialsWatcher = null
    }
    const keychainWanted = wanted && platform === 'darwin' && cfg.credentials.keychain && consent.keychainState() === 'granted'
    if (keychainWanted && !keychainWatcher) {
      keychainWatcher = watchKeychain(recheck, { platform })
    } else if (!keychainWanted && keychainWatcher) {
      keychainWatcher.dispose()
      keychainWatcher = null
    }
  }

  /**
   * 2.1.1 audit A6-4: the leader's state.json as a follower last read it — its inode, size and modification time. A
   * reload the watcher started for quota.json or quotaHistory.json (the quota poll, the five-minute history save) reads
   * the token snapshot again only when it changed: the parse and the restore of a large snapshot take tens of
   * milliseconds of the window's main thread, every time.
   */
  let followerStateStamp: string | null = null

  /**
   * `onlyChanged`: the watcher's call — the token snapshot is read again only when its stamp moved (see above). 2.1.3 F3
   * (review R2-4): the first reload after the activation takes the activation's restore while `state.json` is the file it
   * read (`restoredAtLoad`); the quota history is read again only when its stamp moved; and during the activation no
   * frame is drawn here — the activation's own first frame follows.
   */
  function followerReload(onlyChanged = false): void {
    const stamp = fileStamp(paths.state)
    const atLoad = restoredAtLoad !== null && stamp === restoredAtLoad
    restoredAtLoad = null
    if (atLoad) {
      followerStateStamp = stamp
    } else if (!onlyChanged || stamp === null || stamp !== followerStateStamp) {
      agg = restoredOrKept(loadSnapshot(paths.state), restoreFollowerAgg)
      snapshotBytes = fileSize(paths.state)
      followerStateStamp = stamp
    }
    const hs = fileStamp(paths.history)
    if (historyStamp === undefined || hs !== historyStamp) {
      historyStamp = hs
      history.load()
    }
    // The leader has just written; whatever the manager last read is one step behind — quota.json's poll readings
    // included (2.1.1 audit A2-1: they were read once, at activation).
    quotaMgr.reloadShared()
    quotaMgr.invalidate()
    if (!activating) render(true)
  }

  function watchSharedFiles(): void {
    if (followerWatchers.length > 0) return
    followerWatchers.push(...watchFiles([paths.state, paths.quota, paths.history], () => {
      if (followerTimer) clearTimeout(followerTimer)
      followerTimer = setTimeout(() => { followerTimer = undefined; followerReload(true) }, FOLLOWER_DEBOUNCE_MS)
    }))
  }

  function stopSharedFileWatchers(): void {
    closeAll(followerWatchers)
    if (followerTimer) { clearTimeout(followerTimer); followerTimer = undefined }
  }

  // --------------------------------------------------------------- roles
  /**
   * 2.1 §3 A3 rule 4 (§0a.1, §0a.2): the one-time re-key of the stored projects on win32 — a leader's, after the
   * restore and before the first scan's catch-up (every line read after it is filed under the folded key), only while
   * attribution is on and the stored snapshot did not say its keys were folded (`needsKeyFold`). The map comes from the
   * read positions (`buildRekeyMap`: Claude Code's directory names from their paths, each Codex rollout's first line
   * once more — the `cwd` never kept), the figures move with it (`rekeyProjects`, sums exact), the pressed project
   * chips follow (rule 6: mapped, duplicates removed, the memento written once), the log says it once, and the state is
   * saved with `projectKeyCase`. A follower never gets here: it shows the leader's snapshot as written; a takeover runs
   * it then.
   */
  function foldProjectKeysOnce(): void {
    if (!agg.needsKeyFold()) return
    const map = buildRekeyMap(agg.cursors, projectSalt())
    const r = agg.rekeyProjects(map)
    const chips = [...new Set(ui.projects.map((k) => rekeyed(map, k)))]
    if (chips.length !== ui.projects.length || chips.some((k, i) => k !== ui.projects[i])) {
      ui = { ...ui, projects: chips }
      void context.globalState.update(UI_KEY, ui)
    }
    // §0b.6: English data, no key — counts only, never a key or a path. 2.1 fix pass (Review 1 F2): "left as stored"
    // are the keys no read position under a configured directory names ("no file on disk" was wrong for Claude Code).
    log.info(`Project keys folded for Windows: ${r.merged} key(s) merged into ${r.into}; ${r.left} left as stored (no read position names them).`)
    dirty = true
    void saveState()
  }

  function becomeLeader(): void {
    stopSharedFileWatchers()
    // 2.1.3 F3 (review R2-4): a later turn to follower reads the snapshot and the history again — a leader writes both.
    restoredAtLoad = null
    historyStamp = undefined
    // 1.15 fix pass after Review 2 (F4): the follower read a hash table under basename as it stood — the leader's rule
    // (§3 A4) reads the stored state again now: an empty aggregator, so the ingest below reads every transcript with names.
    if (followerKeptHash || followerKeptUnread || followerKeptBuckets) {
      followerKeptHash = false
      followerKeptUnread = false
      followerKeptBuckets = false
      const snapshot = loadSnapshot(paths.state)
      // 2.0 §3 C7: the line the follower did not say, said once by the new leader. 2.1.3 F3 (review R2-4): during the
      // activation — restored as a follower, then given the lease after all — `bootstrap` says it, as for any leader.
      if (!activating) {
        if (needsProjectReread(snapshot, cfg.attribution)) log.info(PROJECT_REREAD_LINE)
        const unread = sourcesToReread(snapshot)
        if (unread.length > 0) log.info(unreadLine(unread))
      }
      // 2.1.2 C1 (audit A3-2): the ingest below reads every transcript into an empty table — the stored history goes over it.
      if (rereadsStoredHistory(snapshot, cfg.attribution, cfg.showProjectNames === 'basename')) { carry = snapshot ?? null; carryRule = 'max' }
      agg = restoredOrKept(snapshot, (s) => restoreAgg(s))
    }
    foldProjectKeysOnce()
    watchTranscripts()
    ensureCredentialsWatcher()
    // Whatever arrived while another window led is read now, from the stored cursors. 2.1.3 FP2 (verify V-6): not during
    // the activation — `bootstrap`'s cold scan reads every file right after; an ingest the debounce armed here read them
    // a second time beside it when that scan ended within the debounce, and beside an agent poll's pass.
    if (!activating) scheduleIngest()
  }

  function becomeFollower(): void {
    // 2.1.2 C1 (audit A3-2): the leader's snapshot is read from now on; a re-read this window began is the new leader's.
    carry = null
    stopTranscriptWatchers()
    // The role is already set: this stops the poll, and the view model built below keeps it off.
    updateAgentPoll()
    ensureCredentialsWatcher()
    watchSharedFiles()
    followerReload()
  }

  function setRole(next: Role): void {
    if (roleWired && next === role) return
    const before = role
    role = next
    roleWired = true
    quotaMgr.setLeader(role !== 'follower')
    if (role === 'follower') becomeFollower()
    else becomeLeader()
    if (before !== next) {
      log.info(`Role: ${before} → ${next}`)
      log.debug(`Role change ${before} → ${next}: this window ${next === 'follower'
        ? 'renders the shared files and neither reads transcripts nor fetches'
        : 'reads the transcripts, fetches and writes the shared files'}`)
    }
  }

  let lease: Lease | null = cfg.leaderElection ? new Lease(paths.leader, undefined, say) : null

  function updateRole(): void {
    if (!lease) {
      setRole('single')
      return
    }
    // `tryAcquire` renews when the record is already ours, so this is both paths at once.
    const mine = lease.tryAcquire()
    if (log.debugEnabled) {
      const h = lease.holder()
      const left = h ? `, expires in ${Math.round((h.expiresAt - Date.now()) / 1000)} s` : ''
      log.debug(`Lease: ${mine ? 'held by this window' : `held by pid ${h?.pid ?? 'unknown'}`}${left}`)
    }
    setRole(mine ? 'leader' : 'follower')
  }

  // --------------------------------------------------------------- quota
  function onQuotaUpdate(): void {
    // A fetch under way at `dispose` still reports back: no frame, and no alert either.
    if (disposed) return
    // A finished fetch, a changed credential file, a push: the memoised reading in
    // the manager describes the state before all of that.
    quotaMgr.invalidate()
    render(true)
    logQuotaSources()
    runAlerts(Date.now())
  }

  function runAlerts(now: number): void {
    if (role === 'follower') return
    const paceCfg = readPaceConfig(cfg)
    const verdicts = new Map<string, PaceVerdict>()
    for (const q of quotas) {
      for (const w of q.windows) {
        verdicts.set(
          `${q.source}:${w.id}`,
          paceVerdict(w.percent, windowElapsed(w.resetsAt, w.windowMinutes, now), paceCfg),
        )
      }
    }
    // A budget is measured on the local buckets, so a half-read history would announce a
    // share that is only going to rise. The rows are the view model's own — one derivation.
    // 1.7 F1: every budget — an alert follows no view of the dashboard.
    const budgets = scanning ? [] : latestVm?.allBudgets ?? []
    void alerts.evaluate(quotas, verdicts, forecasts, now, budgets)
      .then((decisions) => {
        for (const d of decisions) {
          log.info(`Alert (${d.kind}, ${d.source}): ${d.message}`)
          if (d.command) void vscode.commands.executeCommand(d.command)
        }
      })
      .catch((err) => log.warn(`Alert evaluation failed: ${err}`))
    // 1.12 C9 rule 2: after the alerts, with the same readings and forecasts and the same leader check — after every
    // quota update and on the ALERT_MS tick.
    notifier.request()
  }

  /**
   * 1.12 C9 rules 2 and 4 (§0a.5–§0a.7): what one notification evaluation reads, at the moment it runs — the readings
   * and forecasts the alerts read, the main sessions and the agent hook's waits the Agents section reads, this
   * window's focus, whether the transcripts are being read, the role, and the status bar's staleness rule.
   */
  function notifyInput(): NotifyInput {
    return {
      states: quotas,
      forecasts,
      mains: agg.mains(),
      hooks: [...hookMirror.entries().values()],
      focused: vscode.window.state?.focused === true,
      settled: !(scanning || replayRun !== null),
      role,
      staleAfterMs: cfg.staleAfterMinutes * 60_000,
    }
  }

  /**
   * Every question below may be answered after the window has gone: a dialog stays open until the
   * reader clicks, `dispose` does not close it, and nothing awaited is cancelled by it. So each of
   * them checks `disposed` after every wait and then acts on nothing (1.6 R3): no setting written,
   * no watcher or fetch started, no further question, no reload.
   */
  async function ensureWriteConsent(): Promise<void> {
    if (disposed || !cfg.writeQuotaCache || writeConsent.granted() || writeConsentAsked) return
    writeConsentAsked = true
    const allowed = await writeConsent.request()
    if (disposed) return
    if (allowed) quotaMgr.setOptions(quotaOptions(cfg))
  }

  /**
   * 1.8 B2 (§3 B2 "Consent"): the keep-warm dialog — when the setting is switched on (`setting`), and at
   * activation while it is on and the question was never answered (`activation`); a refusal is not asked
   * about again until the setting goes off (which withdraws the consent) and on. Asked by a focused
   * window only: a switch in the settings reaches every open window, and one dialog is enough — a window
   * in the background asks when it is focused, if the question is still open then.
   */
  async function askKeepWarm(why: 'setting' | 'activation'): Promise<void> {
    if (disposed || !cfg.cacheKeepWarm || keepWarmConsent.granted()) return
    if (why === 'activation' && keepWarmConsent.state() !== 'unasked') return
    if (vscode.window.state?.focused !== true) {
      keepWarmAskPending = true
      return
    }
    keepWarmAskPending = false
    await keepWarmConsent.request()
    if (disposed) return
    render(true)
  }

  /**
   * Offered at most once per machine, and only when there is genuinely nothing to show:
   * no quota anywhere, mode `auto`, question never put. Anyone who already gets numbers
   * from an external poller is never asked at all.
   */
  async function offerFetchOnce(): Promise<void> {
    if (disposed || cfg.quotaSource !== 'auto') return
    if (consent.state() !== 'unasked' || consent.offered()) return
    if (quotas.some((q) => q.ok)) return
    await consent.markOffered()
    if (disposed) return
    const showWhatIsSent = t('Show what is sent')
    const pick = await showMessage('info',
      t('No quota data found. Token Pace can fetch it from the provider — that needs your Claude Code access token.'),
      {},
      showWhatIsSent,
      t('Not now'),
    )
    if (disposed || pick !== showWhatIsSent) return
    const allowed = await consent.request()
    // The answer is the consent's to keep; switching the source and fetching is this window's,
    // and it is gone.
    if (disposed || !allowed) return
    await switchToPoll()
  }

  /**
   * The one path from a reader's yes to our own fetch (1.15 §3 A5 rule 3: `offerFetchOnce`'s tail made one helper, shared
   * with `askToPoll`): `tokenPace.quotaSource` → `poll` in the user settings, the configuration read again, the manager's
   * options, the sign-in watchers, and the fetch. Only ever called after the reader's click and a granted consent.
   */
  async function switchToPoll(): Promise<void> {
    await vscode.workspace.getConfiguration('tokenPace')
      .update('quotaSource', 'poll', vscode.ConfigurationTarget.Global)
    if (disposed) return
    cfg = readConfig()
    quotaMgr.setOptions(quotaOptions(cfg))
    ensureCredentialsWatcher()
    // 1.12 B2 rule 2: the consent's *Allow* is a user action — the fetch it starts may open the Keychain.
    quotaMgr.forcePoll(onQuotaUpdate, { userAction: true })
  }

  /**
   * 1.15 §3 A5 rule 3 (R-QUOTA-114-auto-mirror, §7a Q6): *Fetch Quota Now* under `auto` — the command a reader runs by hand,
   * never unprompted — asks whether to fetch from the provider from now on, every time (nothing is remembered: no memento
   * key). Network access not yet allowed: *Show what is sent* leads into the consent dialog, and only its *Allow* switches;
   * allowed already: *Switch to poll* switches at once; refused before: the existing sentence, no question. *Not now* or
   * Escape: nothing. True when the source was switched (the fetch is under way), false when nothing changed.
   */
  async function askToPoll(): Promise<boolean> {
    if (consent.state() === 'denied') {
      void showMessage('info',
        t('Quota is not fetched. Run "Token Pace: Reset Network Access Decision" to be asked again.'), {},
      )
      return false
    }
    const granted = consent.granted()
    const go = granted ? t('Switch to poll') : t('Show what is sent')
    const pick = await showMessage('info',
      t('Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”: the figures are what Claude Code and Codex last wrote on this machine. Fetch them from the provider from now on? That uses your Claude Code access token.'),
      {},
      go,
      t('Not now'),
    )
    if (disposed || pick !== go) return false
    if (!granted) {
      const allowed = await consent.request()
      // As in offerFetchOnce: the answer is the consent's to keep; the switch is this window's, and a window gone makes none.
      if (disposed || !allowed) return false
    }
    await switchToPoll()
    return true
  }

  async function fetchNow(): Promise<void> {
    cfg = readConfig()
    quotaMgr.setOptions(quotaOptions(cfg))
    // 1.15 §3 A5 rules 3–4: `auto` and `cache` make no fetch of their own — the reader who asked is told so, never left with
    // nothing to see. `auto` asks whether to switch (a yes switches and fetches: nothing is left to do here); `cache` says
    // how to fetch and asks nothing. Either way, without a switch, the path below runs as before: the manager logs why it
    // did not fetch and the local sources are read again.
    if (cfg.quotaSource === 'auto') {
      if (await askToPoll()) return
      if (disposed) return
    } else if (cfg.quotaSource === 'cache') {
      const openSettings = t('Open Settings')
      void showMessage('info',
        t('Token Pace makes no fetch of its own while tokenPace.quotaSource is “cache”. Set it to “poll” to fetch from the provider.'),
        {},
        openSettings,
      ).then((pick) => {
        if (!disposed && pick === openSettings) void vscode.commands.executeCommand('tokenPace.openSettings')
      })
    }
    // Asking here rather than in the manager keeps the fetch path free of UI: the command is
    // the one place where the user is present and waiting.
    if (quotaMgr.blocked() === 'consent') {
      const allowed = await consent.request()
      // Answered after the window went (1.6 R3, as every other question): no lease is taken over,
      // no watcher started, no fetch and no further line.
      if (disposed) return
      if (!allowed) {
        void showMessage('info',
          t('Quota is not fetched. Run "Token Pace: Reset Network Access Decision" to be asked again.'), {},
        )
        return
      }
    }
    // 1.12 B3 rule 2: a reader who allowed fetching before 1.12 is asked once more — here, inside the one
    // command the reader runs by hand, never unprompted — whether the Keychain may be read too. Escape asks
    // again next time; *Never* is kept, and the variable and the file still count.
    if (platform === 'darwin' && cfg.credentials.keychain && quotaMgr.blocked() !== 'mode' && consent.granted()
      && consent.keychainState() === 'unasked') {
      await consent.requestKeychain()
      if (disposed) return
    }
    // A consent just given starts the sign-in watchers (the leader's; a follower's lease is taken below).
    ensureCredentialsWatcher()
    if (lease && role === 'follower') {
      if (lease.tryAcquire()) {
        log.info('Lease taken over for a manual fetch.')
        setRole('leader')
      } else {
        // "In doubt, poll yourself": the user asked, and one extra request beats a stale figure.
        log.info('Another window holds the lease — fetching once anyway on explicit request.')
      }
    }
    // 2.1.2 C2 (audit A2-2): a provider whose source list leaves out `poll` is not fetched (2.1.1) — the reader who asked
    // is told why, with the setting named, as under `cache`. Only where the mode and the consent allow a fetch at all:
    // under `auto` and `cache` the reader has just been told the reason that stands before this one.
    const gate = quotaMgr.blocked()
    if (gate !== 'mode' && gate !== 'consent') {
      for (const src of quotaMgr.unlistedPollers()) {
        const openSettings = t('Open Settings')
        void showMessage('info',
          t('Token Pace makes no fetch of its own while {0} leaves out “poll”. Add “poll” to it to fetch from the provider.',
            quotaSourcesSettingOf(src)),
          {},
          openSettings,
        ).then((pick) => {
          if (!disposed && pick === openSettings) void vscode.commands.executeCommand('tokenPace.openSettings')
        })
      }
    }
    // 1.12 B2 rule 2: *Fetch Quota Now* is a user action — its Claude read may open the Keychain.
    quotaMgr.forcePoll(onQuotaUpdate, { userAction: true })
  }

  // --------------------------------------------------------------- first run / remote
  /**
   * Remote, WSL or SSH: the extension runs on one side of the connection and the
   * transcripts are on the other, so there is nothing to read and nothing wrong.
   *
   * Asked at most once per machine, and only when there is genuinely nothing: a
   * hint that repeats itself would be worse than the empty view it explains. The
   * offer is the actual fix rather than a pointer at the documentation —
   * `remote.extensionKind` is the one setting that decides the side, and it takes
   * effect only after a reload, which is why the reload comes with it.
   */
  async function remoteHint(): Promise<void> {
    if (disposed || agg.stats().files !== 0) return
    const remote = vscode.env.remoteName
    if (!remote) return
    if (context.globalState.get<boolean>(REMOTE_HINT_KEY, false)) return
    // Remembered before the dialog is shown: a question closed unanswered was still asked,
    // and "Not now" must be as final as any other answer.
    await context.globalState.update(REMOTE_HINT_KEY, true)
    if (disposed) return
    // The one-click fix, and the buttons it is compared with — the same values, once.
    const moveHere = t('Run Token Pace locally')
    const openSettings = t('Open Settings')
    const pick = await showMessage('info',
      t(
        'Token Pace found no Claude Code, Codex or Gemini CLI transcripts on this host (remote "{0}"). The extension runs on one side of the connection only. If your transcripts are on the local machine, Token Pace can be moved there (one click writes "remote.extensionKind" into your user settings and offers a reload); if they are on this host, point tokenPace.claudeDir / tokenPace.codexDir / tokenPace.geminiDir at them.',
        remote,
      ),
      {},
      moveHere,
      openSettings,
      t('Not now'),
    )
    if (disposed) return
    if (pick === openSettings) {
      void vscode.commands.executeCommand('tokenPace.openSettings')
      return
    }
    if (pick === moveHere) await runLocally()
  }

  /**
   * Writes `remote.extensionKind` for this extension into the user settings.
   *
   * Merged into whatever is already there: the setting is a map that other
   * extensions share, and replacing it wholesale would move them too.
   */
  async function runLocally(): Promise<void> {
    const config = vscode.workspace.getConfiguration()
    // The user's own value, not the merged one: merging would copy VS Code's defaults and any
    // workspace entry into the user settings file, which is not what the click asked for.
    const own = config.inspect<Record<string, unknown>>('remote.extensionKind')?.globalValue
    const merged = { ...(own !== null && typeof own === 'object' ? own : {}), [EXTENSION_ID]: ['ui'] }
    try {
      await config.update('remote.extensionKind', merged, vscode.ConfigurationTarget.Global)
    } catch (err) {
      log.warn(`remote.extensionKind could not be written: ${err}`)
      void showMessage('warning',
        t('Token Pace: "remote.extensionKind" could not be written. Set it by hand in your user settings.'), {},
      )
      return
    }
    log.info(`remote.extensionKind set: "${EXTENSION_ID}": ["ui"].`)
    // The setting was the answer to the question before; the reload is a question of its own,
    // and a window that has gone neither asks it nor reloads on its answer (1.6 R3).
    if (disposed) return
    const reloadWindow = t('Reload Window')
    const reload = await showMessage('info',
      t('Token Pace will run on the local machine after a window reload.'),
      {},
      reloadWindow,
      t('Later'),
    )
    if (disposed) return
    if (reload === reloadWindow) void vscode.commands.executeCommand('workbench.action.reloadWindow')
  }

  // --------------------------------------------------------------- commands
  async function showDashboard(): Promise<void> {
    if (cfg.dashboard.mode === 'quickPick') {
      await vscode.commands.executeCommand('tokenPace.showUsageQuickPick')
      return
    }
    if (cfg.dashboard.mode === 'markdown') {
      await vscode.commands.executeCommand('tokenPace.showUsageMarkdown')
      return
    }
    await vscode.commands.executeCommand('tokenPace.dashboard.focus')
  }

  /**
   * *Re-read Token History* (2.1.2 C2, audit L-2): the transcripts read again from the first byte, the stored history
   * kept where they no longer hold it — per provider the cells before the first day the re-read produces — and replaced
   * from that day on. `fresh` (*Clear Stored Data…* after the snapshot was deleted): nothing carried.
   */
  async function rescan(opts: { fresh?: boolean } = {}): Promise<void> {
    // 2.1.1 audit A3-4 (a): a follower never scans — it reads the leader's table as it stands. A full read of every
    // transcript here was the read the role exists to rule out, and its result was never saved.
    if (role === 'follower') {
      log.info('Re-read in a follower window: the leading window\'s snapshot is read instead of the transcripts.')
      followerReload()
      return
    }
    await showProgress(
      { location: vscode.ProgressLocation.Notification, title: t('Token Pace: re-reading token history…') },
      async () => {
        // A replay still at work belongs to the aggregator about to be dropped: it ends first,
        // so that the replay below is this re-read's own.
        if (replayRun) await replayRun
        // 2.1.2 C2 (audit L-2): the history before the re-read is held — every save meanwhile writes it, so a window
        // closed during the re-read loses nothing — and laid under it by the `before` rule when the re-read is done. A
        // switch's carry still waiting is the whole stored history (the table is half-read): it is the one kept. After
        // *Clear Stored Data…* nothing is carried.
        if (opts.fresh === true) carry = null
        else carry ??= structuredClone(agg.toSnapshot())
        carryRule = 'before'
        agg = restoreAgg(undefined)
        await coldScan()
        rollup(Date.now())
        // The re-read fed the agent tables from its own lines, every one from the first byte, and
        // marked them of this build's revision (1.6 L5): the replay below has nothing to do then.
        // It stays for a re-read whose scan failed half-way, whose tables are not whole.
        await replayAgentTables('re-read')
        await saveState()
        render(true)
      },
    )
  }

  async function copyDiagnostics(): Promise<void> {
    const home = os.homedir()
    const stats = agg.stats()
    const hist = history.size()
    const tcfg = readTimeConfig(cfg)
    const candidates = quotaMgr.candidates()
    const drift = quotaMgr.driftReport()
    // 1.7 P4b: the kind and time of our own last failed attempt per source — never its words.
    const failures = quotaMgr.lastFailures()
    const net = cfg.diagnostics.includeNetworkSetup
    const quota: QuotaDiag[] = SOURCES.map((source) => ({
      source,
      candidates: (candidates[source] ?? []).map((c) => ({
        id: c.id, ok: c.ok, ageSec: c.ageSec, problem: c.problem ?? null,
      })),
      backoffEndsAt: quotas.find((q) => q.source === source)?.nextAttemptAt ?? null,
      lastFailure: failures[source] ?? null,
      drift: [...(drift[source] ?? [])],
    }))

    const input: DiagnosticsInput = {
      extVersion: __EXT_VERSION__,
      vscodeVersion: vscode.version,
      platform: process.platform,
      arch: process.arch,
      node: process.versions.node,
      remoteName: vscode.env.remoteName ?? null,
      extensionKind: extensionKindName(),
      // Never a transcript path, and never an unshortened home directory.
      // 2.1.3 F5 (review R1-2): a root that is not there says so — Codex's archived_sessions/ is listed before it exists.
      roots: allRoots().map((r) => `${tildify(r, home)}${isDirectory(r) ? '' : ' (not present)'}`),
      fileCount: stats.files,
      // 2.0 §3 B10 rule 3: the files per provider (the cursors' roots) and what the Gemini reader set aside — counts.
      filesBySource: filesBySourceOf(agg),
      gemini: { ...agg.geminiQuality(), cap: GEMINI_SEEN_CAP },
      snapshot: {
        buckets: { h: stats.hourBuckets, d: stats.dayBuckets, m: stats.monthBuckets },
        bytes: snapshotBytes,
        oldestDay: stats.oldestDay,
        newestDay: stats.newestDay,
        firstIngest: agg.firstIngest !== null ? dayOf(agg.firstIngest, tcfg) : null,
      },
      retention: { hourDays: cfg.hourRetentionDays, days: cfg.retentionDays, historyDays: cfg.quotaHistoryDays },
      historySize: { samples: hist.samples, bytes: hist.bytes, oldest: hist.oldest === null ? null : dayOf(hist.oldest, tcfg) },
      quota,
      // 1.12 A (§0a.11): which Codex mode is live, and where the standing connection is.
      codexConnection: codexConnectionDiag(quotaMgr.appServerStatus(), Date.now()),
      // 1.12 B7 (§0a.11): where the token came from and where the Keychain stands — names, never the token.
      credentials: credentialsDiag({
        source: quotaMgr.lastCredentialsFrom(),
        platform,
        setting: cfg.credentials.keychain,
        consent: consent.keychainState(),
        gate: keychainGate.state(),
      }),
      // 1.12 C12 (§0a.11): the channels — listed, secret set or not, consent, the last result; never a host or a secret.
      notifications: await notifier.diagnostics(cfg.notifications, Date.now()),
      consent: consent.state(),
      role,
      bridge: bridgeDiag(),
      http: net ? collectHttpSettings(vscode) : NO_HTTP,
      proxyEnv: net ? collectProxyEnv() : [],
      settings: collectSettings(vscode, CONFIG_KEYS),
      partialData: scanning || quotas.some((q) => q.partial === true),
      attribution: cfg.attribution,
      // 1.9 A: the language line — setting, shown language, VS Code's tag.
      language: { setting: language.setting, shown: language.id, vscode: vscodeLanguageTag(vscode.env.language) },
      home,
    }
    await vscode.env.clipboard.writeText(buildDiagnostics(input))
    void showMessage('info',
      t('Token Pace: diagnostics copied. They contain no token, no transcript content and no full paths.'), {},
    )
  }

  /**
   * D11: the whole id of the selected node — an agent id, a launch's tool_use id, a run's id or a
   * session's id, as the ID row shows it — onto the clipboard, and nothing else. 1.6 (§7c, P3a #2):
   * read off the stored selection's key itself (`idOfAgentKey`), not off the details of the last
   * view model, which the page no longer carries for a node inside a closed branch — so the
   * command works whether or not the node has a row on the page. Nothing selected: one line that
   * says where to select, and the clipboard is left as it was. A selection whose key names no id —
   * a run's collector of agents without a first reply, which has no ID row — copies nothing.
   */
  async function copyAgentId(): Promise<void> {
    const key = ui.agentSelected
    if (key === null) {
      void showMessage('info', t('Select a node in the Agents section first.'), {})
      return
    }
    const id = idOfAgentKey(key)
    if (id === null) {
      log.debug('Copy Agent ID: the selected node has no id of its own — nothing copied')
      return
    }
    await vscode.env.clipboard.writeText(id)
    void showMessage('info', t('Token Pace: ID copied to the clipboard.'), {})
  }

  /**
   * 1.6 O4 (§3 O4 step 3): copies the agent hook's script into globalStorage and opens the read-only
   * document with the snippet for Claude Code's settings — the paths of this machine, what the hook
   * reads and writes, what it needs, how to take it out. Nothing is written anywhere else: the user
   * adds the snippet himself. A script that cannot be copied is said so, and no snippet is shown
   * that would point at a file that is not there.
   */
  async function showAgentHookSetup(): Promise<void> {
    try {
      installHookScript(hookBundle, storage)
    } catch (err) {
      log.warn(`Agent hook: the script could not be copied into the extension storage (${errorKind(err)}).`)
      void showMessage('warning',
        t('Token Pace: the agent hook script could not be copied into the extension\'s storage ({0}).', errorKind(err)), {},
      )
      return
    }
    log.info('Agent hook: the script is in the extension storage; the setup document is open.')
    hookDocs.refresh()
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(HOOK_SETUP_URI))
    await vscode.languages.setTextDocumentLanguage(doc, 'markdown')
    await vscode.window.showTextDocument(doc, { preview: false })
  }

  function bridgeDiag(): DiagnosticsInput['bridge'] {
    const b = bridgeInfo()
    return b === null ? null : { installed: b.installed, shadowed: b.shadowed, mirrorAgeMs: b.mirrorAge }
  }

  async function clearStoredData(): Promise<void> {
    const stats = agg.stats()
    const hist = history.size()
    const home = os.homedir()
    // Only a file we were actually allowed to write is ours to offer for deletion:
    // without the opt-in the path may well hold another tool's cache.
    const external = writeConsent.state() === 'granted' ? externalQuotaFiles() : []
    const items = inventory({ ...paths, externalQuota: external }, context.globalState, {
      state: t('{0} file(s) · {1} … {2}', stats.files, stats.oldestDay ?? '–', stats.newestDay ?? '–'),
      history: t('{0} quota sample(s)', hist.samples),
      externalQuota: external.map((f) => tildify(f, home)).join(' · '),
      ui: t('range, sort and filters of the dashboard'),
      // 1.8 B2: the keep-warm consent is one of them (STORED_MEMENTO_KEYS).
      consent: t('network, write and keep-warm decisions'),
      // 1.6 P16: deleting the hook's mirror is safe, and its script is not in the list.
      hookMirror: hookMirrorNote(),
      // 1.10 §0a.1: how many prompts the file holds — only a count, and only of a file this build can read.
      ...promptsDetail(),
      // 1.12 C9 rule 5: how many notification channels are set up — a count, never a channel's host or secret.
      notifications: t('Channels set up: {0}', await notifier.setUpCount()),
    })
    const picks: Array<vscode.QuickPickItem & { key?: StoredKey }> = items.map((i) => ({
      label: i.label,
      description: formatBytes(i.bytes),
      detail: i.detail ?? undefined,
      key: i.key,
    }))
    // Not an item to delete but the sentence that stops a wrong conclusion: the
    // mirror file is deletable, the settings.json entry that feeds it is not.
    const bridge = bridgeInfo()
    if (bridge?.installed === true) {
      picks.push(
        { label: t('Status line bridge'), kind: vscode.QuickPickItemKind.Separator },
        { label: `$(warning) ${t('The Claude status line is still connected')}`, detail: bridgeBlocksDelete() },
      )
    }
    const chosen = await showPickMany(picks, {
      canPickMany: true,
      title: t('Token Pace — clear stored data'),
      placeHolder: t('Pick what to delete'),
    })
    if (!chosen || chosen.length === 0) return
    let keys = chosen.map((c) => c.key).filter((k): k is StoredKey => k !== undefined)
    // The bridge line is pickable in some hosts; picking only it deletes nothing.
    if (keys.length === 0) return
    const detail = keys.includes('externalQuota')
      ? `${deleteWarning()}\n\n${deleteWarningExternal()}`
      : deleteWarning()
    const deleteLabel = t('Delete')
    const confirm = await showMessage('warning',
      t('Delete {0} stored item(s)? This cannot be undone.', keys.length),
      { modal: true, detail },
      deleteLabel,
    )
    if (confirm !== deleteLabel || disposed) return
    // 2.1.2 C2 (audit A3-4 (b)): the reading window keeps the token snapshot, the quota state and the quota history in
    // memory and writes them again — a follower's deletion of them did not hold. It takes the lease the way *Fetch Quota
    // Now* does and deletes them as the reading window; while another window holds the lease they stay, and the reader
    // is told where the command belongs. The other items are this window's to delete either way.
    if (lease && role === 'follower' && keys.some((k) => LEADER_WRITES_BACK.has(k))) {
      if (lease.tryAcquire()) {
        log.info('Lease taken over for Clear Stored Data.')
        setRole('leader')
      } else {
        const held = keys.filter((k) => LEADER_WRITES_BACK.has(k))
        keys = keys.filter((k) => !LEADER_WRITES_BACK.has(k))
        log.info(`Stored data kept: another window holds the lease and writes it (${held.length} item(s)).`)
        void showMessage('warning',
          t('Not deleted, because another VS Code window reads and writes this data: {0}. Run "Token Pace: Clear Stored Data…" in that window.',
            listOf(held.map(labelOf))),
          {},
        )
        if (keys.length === 0) return
      }
    }

    const result = await deleteItems(keys, { ...paths, externalQuota: external }, context.globalState, say)
    // The markers of a deleted hook mirror go with it; the render below draws the tree without them.
    if (result.deleted.includes('hookMirror')) hookMirror.refresh(Date.now())
    if (result.deleted.includes('history')) history.clear()
    if (result.deleted.includes('quota')) quotaMgr.clearPolled()
    // 1.8 A1: the per-session prompt-cache readings were read from the mirror; they go with it.
    if (result.deleted.includes('mirror')) quotaMgr.clearCacheReadings()
    // 1.8 §0a.7: the keep-warm accounting goes with its file.
    if (result.deleted.includes('keepWarm')) keepWarm.forgetFile()
    // 1.10 §0a.1: the list is the three shipped prompts again.
    if (result.deleted.includes('prompts')) prompts.forget()
    if (result.deleted.includes('ui')) ui = defaultUiState(cfg)
    // 1.12 B3 rule 4, B5 rule 4: the decisions gone, the gates close now, as after *Reset Network Access
    // Decision* — the standing child ends, the Keychain gate is untried again and both sign-in watchers stop.
    if (result.deleted.includes('consent')) {
      quotaMgr.enforceGates()
      ensureCredentialsWatcher()
    }
    // 1.12 C9 rule 5 (§0a.11): the notification channels' secrets go with their consents and state, after the same
    // confirmation.
    if (result.deleted.includes('notifications')) {
      try {
        await notifier.forgetAll()
      } catch (err) {
        log.warn(`Stored data could not be removed: the notification channels' secrets (${errorKind(err)})`)
      }
    }
    if (result.failed.length > 0) {
      // 2.1.2 C3 (audit L-4): by the labels the list showed, not the stored keys.
      void showMessage('warning', t('Token Pace: could not delete {0}.', listOf(result.failed.map(labelOf))), {})
    }
    if (result.deleted.includes('state')) {
      dirty = false
      await rescan({ fresh: true })
    } else {
      render(true)
    }
  }

  /** 1.10 §0a.1: *Clear Stored Data…*'s line under `prompts.json` — `{0} prompt(s)`, or nothing for a file it cannot read. */
  function promptsDetail(): { prompts?: string } {
    const read = promptStore.read()
    if (read.state === 'ok') return { prompts: t('{0} prompt(s)', read.file.prompts.length) }
    return read.state === 'absent' ? { prompts: t('{0} prompt(s)', 0) } : {}
  }

  /**
   * 1.10 A1 rule 8: *Restore Default Prompts* — the palette's and the Prompts section's button — appends the
   * shipped prompts missing from the list; an edited one is not missing and stays as the reader wrote it. The
   * answer is an information message, the reply to the reader's command.
   */
  function restoreDefaultPrompts(): void {
    const r = prompts.apply({ op: 'restore' })
    if (r.result === 'restored') {
      void showMessage('info', t('Token Pace: {0} default prompt(s) restored.', r.restored), {})
    } else if (r.result === 'unchanged') {
      void showMessage('info', t('Token Pace: every default prompt is there already.'), {})
    } else if (r.result === 'readOnly') {
      void showMessage('info', t('Token Pace: prompts.json cannot be read; nothing was restored.'), {})
    } else if (r.result === 'full') {
      void showMessage('warning', t('Token Pace: the list is full (at most {0} prompts), so nothing was restored.', PROMPTS_MAX), {})
    } else {
      void showMessage('warning', t('Token Pace: prompts.json could not be written ({0}); nothing was restored.', r.error ?? 'error'), {})
    }
    render(true)
  }

  async function openUsagePage(arg?: unknown): Promise<void> {
    // 2.0 §3 B8: only a provider with a usage page is offered or opened; any other argument asks.
    const withPage = ADAPTERS.filter((a) => a.usagePageUrl !== null)
    let url = withPage.find((a) => a.id === arg)?.usagePageUrl ?? null
    if (url === null) {
      const pick = await showPick(
        withPage.map((a) => ({ label: a.title, description: a.usagePageUrl ?? undefined, value: a.usagePageUrl })),
        { title: t('Open the official usage page'), placeHolder: t('Pick a provider') },
      )
      if (!pick) return
      url = pick.value
    }
    if (url === null) return
    await vscode.env.openExternal(vscode.Uri.parse(url))
  }

  /**
   * 1.9 §0a.3: the one write the language picker makes — `tokenPace.language` in the user settings
   * (`ConfigurationTarget.Global`; the setting's scope, `application`, allows no other), `auto` as the key
   * removed, so it leaves no trace in settings.json. Only a registry id or `auto` reaches it (the page's
   * message is parsed first); the language already set writes nothing. A write VS Code refuses is said in
   * the log (English) and in one warning, and nothing changes: the page shows what it showed.
   */
  async function writeLanguage(id: LanguageSetting): Promise<void> {
    if (id === cfg.language) return
    try {
      await vscode.workspace.getConfiguration('tokenPace')
        .update('language', id === 'auto' ? undefined : id, vscode.ConfigurationTarget.Global)
    } catch (err) {
      log.warn(`Language: the setting could not be written (${errorKind(err)}).`)
      void showMessage('warning', t('Token Pace: the language could not be written to your user settings.'), {})
    }
  }

  async function cycleWindowSelect(): Promise<void> {
    const at = WINDOW_SELECT_CYCLE.indexOf(cfg.windowSelect)
    const next = WINDOW_SELECT_CYCLE[(at + 1) % WINDOW_SELECT_CYCLE.length]
    await vscode.workspace.getConfiguration('tokenPace')
      .update('windowSelect', next, vscode.ConfigurationTarget.Global)
    void showMessage('info', t('Token Pace: status bar windows — {0}.', next), {})
  }

  function setRange(arg?: unknown): void {
    let message: WebviewMessage | null = null
    if (typeof arg === 'string' && (RANGE_PRESETS as string[]).includes(arg)) {
      message = { type: 'setRange', preset: arg as RangePreset }
    } else if (isRecord(arg) && typeof arg.from === 'string' && typeof arg.to === 'string') {
      message = { type: 'setRange', from: arg.from, to: arg.to }
    }
    if (!message) return
    onMessage(message)
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('tokenPace.showDashboard', showDashboard),
    vscode.commands.registerCommand('tokenPace.menu', () =>
      showMenu(
        { role, consent: consent.state(), cfg, quotas },
        (command, ...args) => vscode.commands.executeCommand(command, ...args),
      ),
    ),
    // A command's arguments (a menu may pass one) never reach the options: the palette's re-read keeps the history.
    vscode.commands.registerCommand('tokenPace.rescan', () => rescan()),
    vscode.commands.registerCommand('tokenPace.showOutput', () => log.show()),
    vscode.commands.registerCommand('tokenPace.refreshQuota', fetchNow),
    vscode.commands.registerCommand('tokenPace.resetNetworkConsent', async () => {
      await consent.reset()
      // 1.12 A4 rule 1: the consent gone, a standing app-server child ends now, not at the next tick; 1.12 B2:
      // the Keychain gate goes back to untried.
      quotaMgr.enforceGates()
      ensureCredentialsWatcher()
      void showMessage('info',
        t('Token Pace: network access decision reset. The next quota fetch will ask again.'), {},
      )
      render(true)
    }),
    vscode.commands.registerCommand('tokenPace.openSettings', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${EXTENSION_ID}`),
    ),
    vscode.commands.registerCommand('tokenPace.openUsagePage', openUsagePage),
    vscode.commands.registerCommand('tokenPace.cycleWindowSelect', cycleWindowSelect),
    vscode.commands.registerCommand('tokenPace.copyDiagnostics', copyDiagnostics),
    vscode.commands.registerCommand('tokenPace.copyAgentId', copyAgentId),
    vscode.commands.registerCommand('tokenPace.showAgentHookSetup', showAgentHookSetup),
    vscode.commands.registerCommand('tokenPace.clearStoredData', clearStoredData),
    // 1.12 C8 (§0b.3): the notification channels — set up, test, remove. They read nothing of the workspace, so they
    // run in Restricted Mode too (C8 rule 5); each reads the settings as they are now.
    vscode.commands.registerCommand('tokenPace.notifications.setUp', () => { cfg = readConfig(); return notifier.setUp() }),
    vscode.commands.registerCommand('tokenPace.notifications.sendTest', () => { cfg = readConfig(); return notifier.sendTest() }),
    vscode.commands.registerCommand('tokenPace.notifications.remove', () => { cfg = readConfig(); return notifier.remove() }),
    vscode.commands.registerCommand('tokenPace.previewStatusBar', () => {
      statusBar.preview(readConfig())
      render(true)
    }),
    vscode.commands.registerCommand('tokenPace.setRange', setRange),
    // 1.10 A1 rule 8 (§0b.3): the palette's and the Prompts section's restore. Arguments are ignored.
    vscode.commands.registerCommand('tokenPace.restoreDefaultPrompts', restoreDefaultPrompts),
    // 1.8 B2 (§0b.3): the countdown's one-click cancel — and the palette's. Arguments are ignored.
    vscode.commands.registerCommand(KEEPWARM_CANCEL_COMMAND, () => {
      if (keepWarm.cancel()) render(true)
    }),
  )

  // --------------------------------------------------------------- events
  context.subscriptions.push(
    vscode.window.onDidChangeWindowState((state) => {
      quotaMgr.setFocused(state.focused, onQuotaUpdate)
      // 1.8 B2: the keep-warm question this window held back while it was in the background.
      if (state.focused && keepWarmAskPending) void askKeepWarm('activation')
    }),

    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!affects(e, ['tokenPace'])) return
      // 1.12 C5 rule 3: a change of the notification settings alone is the notifier's — no frame, no quota options,
      // no watcher; the next evaluation reads them.
      if (notifyOnly(e)) {
        cfg = readConfig()
        notifier.request()
        return
      }
      const before = cfg
      cfg = readConfig()

      log.configure(cfg.debug, cfg.debugLogFile)
      agg.timeConfig = readTimeConfig(cfg)
      quotaMgr.setOptions(quotaOptions(cfg))
      alerts.setConfig(readAlertConfig(cfg))
      alerts.setStaleAfterMs(cfg.staleAfterMinutes * 60_000)
      history.setRetentionDays(cfg.quotaHistoryDays)
      ensureCredentialsWatcher()

      const filesNow = quotaFilesOf(cfg)
      const filesBefore = quotaFilesOf(before)
      if (QUOTA_SOURCES.some((s) => filesNow[s] !== filesBefore[s])) {
        configureQuotaFiles(filesNow)
        watchQuotaFiles()
        log.info(`Quota files: ${quotaFilesLine()}`)
      }

      // The roots carry every cursor and every watcher; rebinding them live would silently
      // mix two histories, so this one asks rather than guesses.
      const dirsNow = transcriptDirsOf(cfg)
      const dirsBefore = transcriptDirsOf(before)
      if (SOURCES.some((s) => !sameList(dirsNow[s] ?? [], dirsBefore[s] ?? []))) {
        const reloadWindow = t('Reload Window')
        void showMessage('info',
          t('Token Pace: the transcript directories changed. Reload the window to read them.'),
          {},
          reloadWindow,
        ).then((pick) => {
          if (pick === reloadWindow) void vscode.commands.executeCommand('workbench.action.reloadWindow')
        })
      }

      if (cfg.leaderElection !== before.leaderElection) {
        if (cfg.leaderElection) {
          lease = new Lease(paths.leader, undefined, say)
        } else {
          lease?.release()
          lease = null
        }
        updateRole()
      }

      // 1.14 §3 A7: a re-read only where data is missing. Session records and project keys can only come from a
      // re-read (none → project or session, the salt made if missing); a folder's name is read only under basename,
      // so hash → basename re-reads too. Switching off folds the per-project buckets back (sums exact) and drops the
      // label table and the records; basename → hash drops the names; project ↔ session changes nothing.
      const attributionOn = before.attribution === 'none' && cfg.attribution !== 'none'
      const namesOn = cfg.attribution !== 'none' && before.showProjectNames === 'hash' && cfg.showProjectNames === 'basename'
      const namesOff = cfg.attribution !== 'none' && before.showProjectNames === 'basename' && cfg.showProjectNames === 'hash'
      if ((attributionOn || namesOn) && role === 'follower') {
        // 2.1.1 audit A3-4 (a): a settings change reaches every window; only the leading one reads the transcripts
        // again, and a follower reads what it writes.
        log.info(attributionOn
          ? `Attribution switched to "${cfg.attribution}" — the leading window re-reads; this one reads its snapshot.`
          : `Project names switched to "${cfg.showProjectNames}" — the leading window re-reads; this one reads its snapshot.`)
        followerReload()
      } else if (attributionOn || namesOn) {
        log.info(attributionOn
          ? `Attribution switched to "${cfg.attribution}" — re-reading the transcripts.`
          : `Project names switched to "${cfg.showProjectNames}" — re-reading the transcripts.`)
        // 2.1.2 C1 (audit A3-2): the history before the switch, carried over the re-read — a copy, as an ingest still under
        // way goes on writing into the table it began with. A re-read already waiting keeps the history it holds.
        // 2.1.2 C2 (audit L-2): a Re-read's carry already waiting keeps its rule — the cells before the first re-read day
        // are the stored ones either way, and from that day on the re-read under the new setting is right.
        if (carry === null) { carry = structuredClone(agg.toSnapshot()); carryRule = 'max' }
        agg = restoreAgg(undefined)
        void coldScan().then(() => { rollup(Date.now()); render(true); void replayAgentTables('re-read') })
      } else if (before.attribution !== 'none' && cfg.attribution === 'none') {
        agg.clearSessions()
        dirty = true
        // 1.14 §0a.8: the project chips go with the label table — a later switch back on starts without a filter.
        if (ui.projects.length > 0) {
          ui = { ...ui, projects: [] }
          void context.globalState.update(UI_KEY, ui)
        }
      } else if (namesOff) {
        log.info('Project names switched to "hash" — the names are dropped; nothing is re-read.')
        agg.dropProjectNames()
        dirty = true
      }

      if (cfg.writeQuotaCache && !before.writeQuotaCache) void ensureWriteConsent()
      // 1.8 B2 (§0c): switched on, the keep-warm consent is asked; switched off, it is withdrawn — and the
      // frame below ends a countdown under way without its line.
      if (cfg.cacheKeepWarm && !before.cacheKeepWarm) void askKeepWarm('setting')
      if (!cfg.cacheKeepWarm && before.cacheKeepWarm) {
        keepWarmAskPending = false
        void keepWarmConsent.reset()
      }
      // 1.9 A2 rule 4: a language switch — the words, the formats and the page's `lang` at once; every
      // reading the manager can make again is made again, in the new language (§3.0 e); the page's
      // words travel with its next whole push (1.9 P2); the hook's setup document is redrawn; the
      // render below rebuilds the view model (the markdown document with it) and draws the bar.
      // Compared with the language last applied, not with `before`: whichever read of the settings
      // came first, a switch is applied exactly once.
      if (affects(e, ['language'])) noteLanguageSetting()
      if (cfg.language !== language.setting) {
        language = applyLanguage(cfg.language)
        quotaMgr.invalidate()
        dashboard.languageChanged()
        hookDocs.refresh()
      }
      // 1.10 A3 rule 10: the Prompts section listed or taken out — the watch listens for it, or no longer does.
      wantPromptTerminals(Date.now())
      render(true)
    }),

    // 1.10 A3 rule 10: a workspace trusted while the window is open — the prompt tool may now type, so the
    // watch listens for it (keep-warm's frame asks for itself); the page's target line follows.
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      if (disposed) return
      // 2.1.3 R8-1: the quota cache file may be written again.
      quotaMgr.setOptions(quotaOptions(cfg))
      wantPromptTerminals(Date.now())
      render(true)
    }),
  )

  // --------------------------------------------------------------- timers
  const timers: Array<ReturnType<typeof setInterval>> = []
  const every = (ms: number, fn: () => void): void => {
    const t = setInterval(() => {
      try { fn() } catch (err) { log.error(`Scheduled task failed: ${err}`) }
    }, ms)
    timers.push(t)
  }

  every(TICK_MS, () => {
    try {
      render()
    } finally {
      timedSave()
    }
  })
  every(QUOTA_TICK_MS, () => {
    cfg = readConfig()
    quotaMgr.setOptions(quotaOptions(cfg))
    quotaMgr.tick(onQuotaUpdate)
    // Most windows never fetch anything themselves, so this is the one place where
    // a debug log sees which source answered while nothing at all was going on.
    logQuotaSources()
  })
  every(LEASE_RENEW_MS, updateRole)
  every(ALERT_MS, () => runAlerts(Date.now()))
  /** The timed save, at every tick (2.1.3 F3, review R2-10: it had a five-second timer of its own). */
  function timedSave(): void {
    // A replay saves when it is done; half of one is not worth a write. A save still under way
    // keeps the state dirty for the next tick: it would refuse this one and lose the change.
    if (!dirty || scanning || ingesting || replayRun !== null || saving) return
    // 1.6 L5: while agents run, every few seconds brings a line, and the state file is rewritten
    // at most every AGENT_SAVE_MS instead of at every tick — 2.1.1 audit A6-4: while any session writes.
    const now = Date.now()
    if (!timedSaveDue(now, lastTimedSave)) return
    lastTimedSave = now
    dirty = false
    void saveState()
  }
  every(HISTORY_SAVE_MS, () => {
    if (role === 'follower') return
    history.prune(Date.now())
    history.save()
  })
  every(ROLLUP_MS, () => rollup(Date.now()))

  // --------------------------------------------------------------- teardown
  context.subscriptions.push({
    dispose: () => {
      disposed = true
      for (const t of timers) clearInterval(t)
      agentPoll.dispose()
      if (ingestTimer) clearTimeout(ingestTimer)
      if (quotaFileTimer) clearTimeout(quotaFileTimer)
      if (hookFileTimer) { clearTimeout(hookFileTimer); hookFileTimer = undefined }
      closeAll(hookWatchers)
      stopTranscriptWatchers()
      stopSharedFileWatchers()
      closeAll(quotaWatchers)
      credentialsWatcher?.dispose()
      credentialsWatcher = null
      keychainWatcher?.dispose()
      keychainWatcher = null
      try { lease?.release() } catch { /* the record expires on its own */ }
      quotaMgr.dispose()
      // 1.6 R3: a cold scan still reading stops here; `coldScan` sees `disposed` and falls back
      // to nothing.
      if (scanWorker) {
        const worker = scanWorker
        scanWorker = null
        void worker.terminate().catch(() => undefined)
      }
      // 2.1.3 R7-7: only a writer saves the quota history on the way out, as the five-minute save — a follower adds no
      // sample, so its save could only write back what the leader deleted a moment before (Clear Stored Data) or cut
      // the shared file to this window's retention.
      if (role !== 'follower') {
        try {
          history.prune(Date.now())
          history.save()
        } catch { /* a lost sample is survivable */ }
      }
      saveStateSync()
    },
  })

  // --------------------------------------------------------------- start
  watchQuotaFiles()
  watchHookFile()
  updateRole()
  // Set before the first frame so the first-run card says "reading history" rather than "empty". 2.1.3 F3 (review R2-4):
  // a follower, which never scans, draws its first frame in `bootstrap` (synchronously, before its first wait) — this
  // one built a second whole view model that said "reading history" for a moment.
  if ((role as Role) !== 'follower') {
    scanning = true
    render(true)
  }
  activating = false

  // The cold scan is deliberately not awaited: activation must not wait for a gigabyte of
  // transcripts, and every view above already renders the "reading history" state.
  void bootstrap()

  // --------------------------------------------------------------- the extension API
  // Everything it can report has already been rendered onto the bar; see `TokenPaceApi`.
  return {
    version: __EXT_VERSION__,
    statusBar: () => (lastStatusInput === null
      ? []
      : buildItems(lastStatusInput).map((m) => ({ id: m.id, text: m.text }))),
    dashboardHtmlLength: () => dashboard.renderedHtmlLength(),
    dashboardRendered: () => dashboard.renderedCount(),
    dashboardDrawn: () => dashboard.renderedSections(),
    // Review 2 F1: the verdict for the smoke test alone — outside the test mode nothing is read.
    promptSendCheck: (id: string) => (context.extensionMode !== vscode.ExtensionMode.Test
      || !cfg.dashboard.sections.includes('prompts') ? 'notListed'
      : typeof id === 'string' ? prompts.check(id, promptFacts()) : 'notFound'),
    // 1.12 C9 rule 7: the smoke test's question alone — outside the test mode nothing is read.
    notifyCheck: () => (context.extensionMode !== vscode.ExtensionMode.Test ? Promise.resolve('notListed') : notifier.check()),
    // 2.0 §3 B11: the smoke test's question alone — outside the test mode no root is named.
    rootsCheck: (source: string) => (context.extensionMode !== vscode.ExtensionMode.Test || !isKnownSource(source) ? [] : [...rootsFor(source)]),
  }

  async function bootstrap(): Promise<void> {
    if (role !== 'follower') {
      if (projectRereadAtLoad) log.info(PROJECT_REREAD_LINE)
      if (namesRereadAtLoad) log.info('Project names were switched to "basename" while VS Code was closed — re-reading the transcripts.')
      if (unreadAtLoad.length > 0) log.info(unreadLine(unreadAtLoad))
      const progress = vscode.window.createStatusBarItem(
        'tokenPace.scan', vscode.StatusBarAlignment.Left, 999,
      )
      context.subscriptions.push(progress)
      // 1.13 A3 rules 1, 4, 6: the text and the tooltip isolated in a right-to-left language (the icon outside), the
      // accessible name without a mark — the one VS Code derives, from the text before it was isolated.
      const scanText = `$(sync~spin) ${t('Reading token history…')}`
      progress.text = isolate(scanText)
      if (dir() === 'rtl') progress.accessibilityInformation = { label: itemAriaLabel(scanText) }
      progress.show()
      const write = (done: number, total: number): void => {
        const tip = t('{0} of {1} files', done, total)
        progress.tooltip = isolate(tip)
        if (dir() === 'rtl') progress.accessibilityInformation = { label: itemAriaLabel(scanText, tip) }
      }
      // 2.1 §3 A2: kept for a scan that replaces this one while bootstrap waits (an attribution switch) — its total is
      // its own, every file from nothing —, and gone with the item.
      scanProgress = write
      try {
        await coldScan(write)
      } finally {
        if (scanProgress === write) scanProgress = null
        progress.dispose()
      }
      // Disposed while the scan ran: the exit save has stored what there was, and the rest —
      // a roll-up, a save, a frame, a fetch, a question — has no window to go to any more.
      if (disposed) return
      rollup(Date.now())
      await saveState()
      dirty = false
    } else {
      scanning = false
    }
    if (disposed) return
    render(true)
    // After the first frame, so the figures are on screen while the agent tables are rebuilt;
    // a follower renders the leader's and replays nothing.
    void replayAgentTables('cold start')
    // Fetch once right away so that without an external cache the first interval is not a wait.
    quotaMgr.tick(onQuotaUpdate)
    logQuotaSources()
    void ensureWriteConsent()
    void askKeepWarm('activation')
    await offerFetchOnce()
    if (disposed) return
    await remoteHint()
  }
}

export function deactivate(): void {
  // Everything is released through context.subscriptions.
}

// ---------------------------------------------------------------------------
// The hot-directory poll's two decisions — whether to run, and one timer at most — kept out
// of `activate` so a test can hold them without a window
// ---------------------------------------------------------------------------

/**
 * Whether the hot-directory poll has anything to look for: an agent or a launch the tree shows
 * as running, or a session that is active. An active session may start an agent or a workflow
 * run at any moment, and the first file of a new directory is exactly the one a recursive
 * watcher on Linux can miss — a `Workflow` call leaves no launch the tree could wait on, so
 * waiting for one would miss the run's start. A pass costs a few milliseconds. The decision reads
 * the running count and the roots' states only, never a node's children, which the page need not
 * carry. An idle session keeps nothing going: the poll lists active sessions only.
 */
/** 2.0 §3 B10 rule 3: the transcripts read per provider — each cursor counted under the provider whose root holds it. */
export function filesBySourceOf(agg: Aggregator): Array<{ source: Source; files: number }> {
  const counts = new Map<Source, number>(SOURCES.map((s) => [s, 0]))
  for (const file of agg.cursors.keys()) {
    const r = rootOf(file)
    if (r !== null) counts.set(r.source, (counts.get(r.source) ?? 0) + 1)
  }
  return SOURCES.map((source) => ({ source, files: counts.get(source) ?? 0 }))
}

export function agentPollWanted(tree: AgentTreeVm | undefined): boolean {
  if (!tree) return false
  return tree.running > 0 || tree.roots.some((r) => r.kind === 'session' && r.state === 'active')
}

/**
 * The id a stored agent-tree selection names (1.6 §7c, P3a #2), read off the key itself — the
 * forms `agentTreeBuild.ts` makes them in: `a:<agentId>` → the agent's id, `s:<sessionId>` → the
 * session's, `w:<sessionId>|<runId>` → the run's, `l:<toolUseId>` → the launch's tool_use id.
 * Every id goes through the id alphabet again (`cleanAgentId`), so a key cut to fit its cap, or
 * one from another build, names nothing rather than a wrong id. A run's collector (`n:`) names no
 * id of its own, nor does anything else: null.
 */
export function idOfAgentKey(key: unknown): string | null {
  if (typeof key !== 'string') return null
  const body = key.slice(2)
  switch (key.slice(0, 2)) {
    case 'a:':
    case 's:':
    case 'l:':
      return cleanAgentId(body)
    case 'w:': {
      const bar = body.indexOf('|')
      if (bar < 0 || cleanAgentId(body.slice(0, bar)) === null) return null
      return cleanAgentId(body.slice(bar + 1))
    }
    default:
      return null
  }
}

/** The two timer calls the poll makes: the real ones, unless a test hands in its own. */
export interface PollTimers {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}

const REAL_TIMERS: PollTimers = {
  set: (fn, ms) => setInterval(fn, ms),
  clear: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
}

/**
 * One interval while the poll is wanted and none otherwise, however often it is asked. A pass
 * that outlasts the interval is not started a second time beside itself: the tick that meets it
 * is skipped. A pass reports its own failures; none of them reaches the timer.
 */
export class AgentPoll {
  private timer: unknown = null
  private busy = false

  constructor(
    private readonly pass: () => Promise<void>,
    private readonly everyMs = AGENT_POLL_MS,
    private readonly timers: PollTimers = REAL_TIMERS,
  ) {}

  get on(): boolean {
    return this.timer !== null
  }

  /** Starts or stops the interval to match `wanted`; true when that changed anything. */
  set(wanted: boolean): boolean {
    if (wanted === this.on) return false
    if (wanted) {
      this.timer = this.timers.set(() => this.tick(), this.everyMs)
    } else {
      this.timers.clear(this.timer)
      this.timer = null
    }
    return true
  }

  dispose(): void {
    this.set(false)
  }

  private tick(): void {
    if (this.busy) return
    this.busy = true
    void Promise.resolve()
      .then(() => this.pass())
      .catch(() => undefined)
      .finally(() => { this.busy = false })
  }
}

// ---------------------------------------------------------------------------
// The live cost (1.6 L5): which rebuild an ingest is worth, and how often the state is saved —
// kept out of `activate`, like the poll, so a test can hold them with a clock of its own
// ---------------------------------------------------------------------------

/** The two rebuilds the host can make. */
export interface RebuildSteps {
  /** The whole view model — `buildViewModel` — and everything after it; true when the model was built. */
  full(now: number): boolean
  /** The Agents section alone, on the last whole view model (`agentTreeFor`), and everything after it. */
  agents(now: number): void
}

/**
 * When the whole view model is rebuilt, and when the Agents section alone is.
 *
 * The whole model is the expensive half — every table, the chart, the heatmap — and a running
 * agent writes a line into its transcript every few seconds. Its record changes the agent tables,
 * and its reply's tokens the buckets. So: an event (a quota update, a message, a setting, a scan's
 * end) rebuilds the whole model at once, as before 1.6; the one-second tick rebuilds it once
 * VM_MIN_INTERVAL_MS have passed since the last whole rebuild, as before 1.6 — the quota
 * countdowns and every "… ago" depend on that. An ingest that changed the agent tables alone
 * rebuilds the Agents section alone. An ingest that changed the buckets rebuilds the whole model
 * when the last one is at least the interval old; otherwise the Agents section now, and the bucket
 * change is marked stale (`stale`, the host's `vmStale`) until the next whole rebuild takes it —
 * the tick's at the latest, or the next ingest's once the interval has passed.
 */
export class LiveCadence {
  private lastFull: number | null = null
  private staleFlag = false

  constructor(private readonly steps: RebuildSteps, private readonly minMs = VM_MIN_INTERVAL_MS) {}

  /** A bucket change the last whole view model does not hold yet. */
  get stale(): boolean {
    return this.staleFlag
  }

  /** An event: the whole view model, now. */
  event(now: number): void {
    this.runFull(now)
  }

  /** The one-second tick: the whole view model once the interval has passed since the last one. */
  tick(now: number): void {
    if (this.due(now)) this.runFull(now)
  }

  /** After an ingest, by what it changed; says which rebuild ran. */
  ingested(changes: IngestChanges, now: number): 'full' | 'agents' | 'none' {
    if (changes.buckets) this.staleFlag = true
    // No whole model yet: there is nothing an Agents section alone could be put onto.
    if ((this.staleFlag || this.lastFull === null) && this.due(now)) {
      this.runFull(now)
      return 'full'
    }
    if (!changes.buckets && !changes.agents) return 'none'
    this.steps.agents(now)
    return 'agents'
  }

  /** Never built, the interval passed — or the clock went back, which no interval can be measured on. */
  private due(now: number): boolean {
    return this.lastFull === null || now < this.lastFull || now - this.lastFull >= this.minMs
  }

  private runFull(now: number): void {
    // Cleared before the build: whatever the build reads is in it. A build that failed leaves the
    // change stale and the interval unmeasured, so the next tick tries again.
    const stale = this.staleFlag
    this.staleFlag = false
    if (this.steps.full(now)) this.lastFull = now
    else this.staleFlag = stale
  }
}

/**
 * Whether a tick of the timed save may write the state: once AGENT_SAVE_MS have passed since the last timed save (2.1.1
 * audit A6-4: whether the agent poll is on or not — the poll's flag no longer decides it). The save rides the tick, every
 * TICK_MS (2.1.3 R2-10; every SAVE_MS, 5 s, before), and a tick comes a little early or late: half a period of slack keeps
 * the cadence at every thirtieth tick rather than every thirty-first.
 */
export function timedSaveDue(now: number, lastSave: number | null): boolean {
  if (lastSave === null || now < lastSave) return true
  return now - lastSave >= AGENT_SAVE_MS - TICK_MS / 2
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type LogLevel = 'info' | 'warn' | 'error' | 'debug'

/**
 * The output channel, and optionally the same lines in a file.
 *
 * The file is a mirror and nothing else: it is fed from the very same call with
 * the very same string, so there is no second formatting path that could put a
 * token or transcript content into a file when it may not go into the Output
 * view. `tokenPace.debug` only decides whether the extra debug lines are written
 * at all — the caller asks `debugEnabled` before building an expensive one.
 *
 * Writing is best effort: a sink that fails is reported once and then switched
 * off. A log file must never be the reason an extension stops working.
 */
class Logger {
  private file: string | null = null
  private bytes = 0
  private debugOn = false
  private failed = false

  constructor(private readonly channel: vscode.LogOutputChannel) {}

  get debugEnabled(): boolean {
    return this.debugOn
  }

  /** `logFile` is validated as a string by config.ts; empty means "channel only". */
  configure(debug: boolean, logFile: string): void {
    this.debugOn = debug
    const wanted = logFile.trim()
    const next = wanted ? expandHome(wanted) : null
    if (next === this.file) return
    this.file = next
    // A changed path is a fresh attempt: the old one may have been unwritable.
    this.failed = false
    this.bytes = next === null ? 0 : fileSize(next)
    if (next !== null) this.info(`Debug log file: ${next}`)
  }

  info(m: string): void {
    this.channel.info(m)
    this.write('info', m)
  }

  warn(m: string): void {
    this.channel.warn(m)
    this.write('warn', m)
  }

  error(m: string): void {
    this.channel.error(m)
    this.write('error', m)
  }

  debug(m: string): void {
    if (!this.debugOn) return
    this.channel.debug(m)
    this.write('debug', m)
  }

  show(): void {
    this.channel.show()
  }

  dispose(): void {
    this.channel.dispose()
  }

  private write(level: LogLevel, message: string): void {
    const file = this.file
    if (file === null || this.failed) return
    const line = `${new Date().toISOString()} [${level}] ${message}\n`
    try {
      if (this.bytes >= LOG_ROTATE_BYTES) {
        // One generation: a bounded footprint is worth more than old lines.
        fs.renameSync(file, `${file}.1`)
        this.bytes = 0
      }
      fs.appendFileSync(file, line)
      this.bytes += Buffer.byteLength(line)
    } catch (err) {
      this.failed = true
      this.file = null
      // Reported to the channel only — the sink is what just failed.
      this.channel.error(`Debug log file switched off, writing to it failed: ${err}`)
    }
  }
}

/** A leading `~` in a user-supplied path, the one shell convention Node does not do. */
function expandHome(p: string): string {
  if (p !== '~' && !p.startsWith('~/') && !p.startsWith(`~${path.sep}`)) return p
  return path.join(os.homedir(), p.slice(1))
}

/** Diagnostics with the network section switched off — the shape still has to be complete. */
const NO_HTTP: { proxy: HttpSetting; proxySupport: HttpSetting; proxyStrictSSL: HttpSetting } = {
  proxy: { value: undefined, origin: 'default' },
  proxySupport: { value: undefined, origin: 'default' },
  proxyStrictSSL: { value: undefined, origin: 'default' },
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * What kind of failure an error is — its system code or its class — for the log lines about
 * transcripts, which name counts and nothing else: a file system error's message carries the
 * path it failed on.
 */
function errorKind(err: unknown): string {
  const code = isRecord(err) ? err.code : undefined
  if (typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code)) return code
  return err instanceof Error ? err.name : 'unknown error'
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/** 2.0 §3 A3: the configured quota cache file of every provider with one, in registry order. */
function configuredQuotaFiles(): string[] {
  return QUOTA_SOURCES.map(quotaFileFor).filter((f): f is string => typeof f === 'string')
}

/** The log's line of the quota cache files — `a | b`, as since 1.0. */
function quotaFilesLine(): string {
  return configuredQuotaFiles().join(' | ')
}

/** 2.1.3 F5 (review R1-2): whether a configured root is a directory that is there — never throws. */
function isDirectory(p: string): boolean {
  try { return fs.statSync(p).isDirectory() } catch { return false }
}

/** A file's identity and version — inode, size and modification time —, or null when it cannot be stat'ed. */
function fileStamp(file: string): string | null {
  try {
    const st = fs.statSync(file)
    return `${st.ino}:${st.size}:${st.mtimeMs}`
  } catch {
    return null
  }
}

function fileSize(file: string): number {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

/**
 * 2.1.1 audit A3-5: copies a snapshot file that exists but cannot be used (`stored` undefined after a parse failure, or a
 * version outside READABLE_STATE_VERSIONS) to `<file>.unreadable-<ms>` and logs one English line — the rebuild that follows
 * replaces the only copy of the history older than the transcripts. *Clear Stored Data…*'s snapshot item deletes the
 * copies with the file (`storage.ts`). A missing file, or one that reads, is left alone.
 */
export function keepUnreadableSnapshot(
  file: string, stored: Snapshot | undefined, warn: (m: string) => void, now = Date.now(), restoreFailed: string | null = null,
): string | null {
  const version = (stored as { version?: unknown } | null | undefined)?.version
  // 2.1.3 R7-2: a snapshot of a version this build reads that could not be restored is kept aside as well.
  if (restoreFailed === null && stored !== undefined && stored !== null && typeof version === 'number'
    && READABLE_STATE_VERSIONS.includes(version)) return null
  let size: number
  try {
    const st = fs.lstatSync(file)
    if (!st.isFile()) return null
    size = st.size
  } catch {
    return null
  }
  if (size === 0) return null
  const kept = `${file}.unreadable-${now}`
  const why = restoreFailed !== null ? `it could not be restored (${restoreFailed})`
    : stored === undefined || stored === null ? 'it does not parse' : `its version ${typeof version === 'number' ? version : '?'} is not one this build reads`
  try {
    fs.copyFileSync(file, kept, fs.constants.COPYFILE_EXCL)
    warn(`The stored token snapshot cannot be used (${why}): the transcripts are read again, and the file is kept as ${path.basename(kept)}.`)
    return kept
  } catch (e) {
    warn(`The stored token snapshot cannot be used (${why}) and could not be kept aside (${(e as NodeJS.ErrnoException).code ?? 'error'}): the transcripts are read again.`)
    return null
  }
}

function loadSnapshot(file: string): Snapshot | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Snapshot
  } catch {
    // Missing is the normal first start; unreadable triggers a cold scan, which is the repair.
    return undefined
  }
}

/**
 * A persisted UI state is user data from an older build — every field is checked before it
 * reaches the view model, because a single wrong type there is an empty dashboard.
 */
function restoreUi(raw: unknown, cfg: Config, labels: Readonly<Record<string, ProjectLabel>>): UiState {
  const base = defaultUiState(cfg)
  if (!isRecord(raw)) return base
  const out: UiState = { ...base }
  const range = raw.range
  if (typeof range === 'string' && (RANGE_PRESETS as string[]).includes(range)) {
    out.range = range as RangePreset
  } else if (isRecord(range) && typeof range.from === 'string' && typeof range.to === 'string') {
    out.range = { from: range.from, to: range.to }
  }
  const sort = raw.sort
  if (isRecord(sort) && typeof sort.key === 'string' && (sort.dir === 'asc' || sort.dir === 'desc')) {
    out.sort = { key: sort.key, dir: sort.dir }
  }
  // 1.7 F1: the stored list is the provider switch's state — one source, or every one. Read as the
  // switch reads it (`providerViewOf`, which checks every entry itself) and written back as it
  // writes it (`viewSources`): exactly one known source is that provider, anything else — both in
  // either order, none, an unknown one beside a known one, not a list at all — is All, every
  // source in registry order.
  if (Array.isArray(raw.providers)) {
    out.providers = viewSources(providerViewOf(raw.providers as Source[]))
  }
  if (Array.isArray(raw.models)) {
    out.models = raw.models.filter((m): m is string => typeof m === 'string').slice(0, 50)
  }
  // 1.14 §0a.8: the project chips — keys the label table holds; none while attribution is none.
  out.projects = restoreProjectFilter(raw.projects, cfg.attribution, labels)
  if (typeof raw.metric === 'string' && (METRICS as string[]).includes(raw.metric)) {
    out.metric = raw.metric as UiState['metric']
  }
  // A field an older build stored and this one no longer has — the chart's stacking by provider
  // or model (`chartStack`), which 1.2.2 took out; 1.6's split is a field of its own, below — is
  // simply not copied: the state is rebuilt from the defaults field by field, so a key this build
  // does not know is dropped without a special case.
  if (raw.compositionCache === 'all' || raw.compositionCache === 'noCache') {
    out.compositionCache = raw.compositionCache
  }
  if (raw.heatmapMetric === 'usage' || raw.heatmapMetric === 'cost') out.heatmapMetric = raw.heatmapMetric
  if (raw.hourZone === 'local' || raw.hourZone === 'utc') out.hourZone = raw.hourZone
  if (typeof raw.drillDay === 'string') out.drillDay = raw.drillDay
  // Folded sections come back too; unknown keys (a section removed by an update) are dropped.
  if (Array.isArray(raw.collapsed)) {
    out.collapsed = raw.collapsed.filter((k): k is string =>
      typeof k === 'string' && (DASHBOARD_SECTION_KEYS as readonly string[]).includes(k))
  }
  // The agent tree nodes the reader opened and the node whose details are open: opaque keys, so
  // only their shape is checked — a key whose node is gone simply matches nothing. The opened
  // keys are stored oldest first, and a list over the cap keeps its newest, as an open at the
  // cap does (see applyMessage). The folds 1.5.0 kept (`agentsFolded`) are not read: that build
  // was never published, and a fold is the opposite of what is kept now.
  if (Array.isArray(raw.agentsExpanded)) {
    out.agentsExpanded = [...new Set(raw.agentsExpanded.filter((k): k is string =>
      typeof k === 'string' && k.length > 0 && k.length <= MAX_AGENT_KEY_CHARS))].slice(-MAX_AGENT_EXPANDED)
  }
  if (raw.agentSelected === null
    || (typeof raw.agentSelected === 'string' && raw.agentSelected.length > 0
      && raw.agentSelected.length <= MAX_AGENT_KEY_CHARS)) {
    out.agentSelected = raw.agentSelected
  }
  // 1.6 N2: which row of the selected node its details open under — a place of the list (the
  // tree's, the running list's, or — 1.6 L3 — the 7-day block's), and only beside a selection:
  // with nothing selected the details have no place, and it is the tree.
  if (out.agentSelected !== null && isAgentSelectedIn(raw.agentSelectedIn)) out.agentSelectedIn = raw.agentSelectedIn
  // 1.6 D3: the "more" steps of opened nodes — a key of the same shape and a whole number of
  // steps from 1 to MAX_MORE_PAGES, anything else dropped entry by entry. A key stored twice
  // keeps its last entry, and a list over the cap its newest, as a step at the cap does.
  if (Array.isArray(raw.agentsMore)) {
    const byKey = new Map<string, number>()
    for (const e of raw.agentsMore) {
      if (!isRecord(e) || typeof e.key !== 'string' || e.key.length === 0 || e.key.length > MAX_AGENT_KEY_CHARS) continue
      if (typeof e.pages !== 'number' || !Number.isInteger(e.pages) || e.pages < 1 || e.pages > MAX_MORE_PAGES) continue
      byKey.delete(e.key)
      byKey.set(e.key, e.pages)
    }
    out.agentsMore = [...byKey].map(([key, pages]) => ({ key, pages })).slice(-MAX_AGENT_MORE)
  }
  // 1.6 L3: whether the 7-day block is open — a boolean, and nothing else.
  if (typeof raw.agentsWeekOpen === 'boolean') out.agentsWeekOpen = raw.agentsWeekOpen
  // 1.6 O2: the chart's split — one of its two words; anything else is the split by model.
  if (isChartSplit(raw.chartSplit)) out.chartSplit = raw.chartSplit
  return out
}

/** Which side of a remote split this window runs on — an allow-listed diagnostics field. */
function extensionKindName(): string {
  try {
    const ext = vscode.extensions.getExtension(EXTENSION_ID)
    if (!ext) return 'unknown'
    return ext.extensionKind === vscode.ExtensionKind.Workspace ? 'workspace' : 'ui'
  } catch {
    return 'unknown'
  }
}
