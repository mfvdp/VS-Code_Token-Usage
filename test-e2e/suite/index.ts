// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The extension-host smoke test: the few questions that only a real VS Code window can answer.
 *
 * The unit suite runs `activate()` against a fake workbench, which answers exactly what the
 * code asks it. That is why `affectsConfiguration('tokenPace.tokenPace')` — a section that
 * does not exist — could go unnoticed from 1.0 to 1.2: every settings change quietly waited
 * for a reload, and ~800 tests were happy. So this file asserts only things the fake cannot
 * fake: the manifest and the code agreeing on ids, a real command dispatch, a real settings
 * write through the workbench, a real editor tab.
 *
 * No mocha. `run()` is what `--extensionTestsPath` calls; the runner below is twenty lines,
 * runs every check even after one fails, and rejects with all of the messages at once, which
 * is what makes the CI log readable without opening an artifact.
 *
 * Launched by `test-e2e/run.mjs` (`npm run test:e2e`) in an isolated user-data-dir with a
 * fresh HOME — this window never sees a real transcript, credential or quota cache.
 */

import { strict as assert } from 'node:assert'
import * as os from 'node:os'
import * as path from 'node:path'
import * as vscode from 'vscode'
// Type-only, so nothing of the extension is bundled into the suite: it exists to keep the
// API this test relies on in step with the one `activate()` actually returns.
import type { TokenPaceApi } from '../../src/extension'

const EXTENSION_ID = 'frederik.token-pace'
/** The one status-bar item that exists without any usage data at all. */
const TOKENS_ITEM = 'tokenPace.tokens'
/** The item `tokenPace.density: minimal` folds the per-window items into. */
const SUMMARY_ITEM = 'tokenPace.summary'
/** The scheme of the markdown usage document (`src/nativeViews.ts`). */
const MARKDOWN_SCHEME = 'tokenpace'

/**
 * 1.13 A3 (§0a.3): the bidi format characters src/bidi.ts writes around a right-to-left language's texts on VS Code's
 * left-to-right surfaces — RIGHT-TO-LEFT ISOLATE, POP DIRECTIONAL ISOLATE — and every control a text may carry
 * (`BIDI_CONTROLS`). Written here as escapes, as bidi.ts writes them, and copied rather than imported: nothing of the
 * extension is bundled into this suite (the note at `TokenPaceApi`'s import).
 */
const RLI = '\u2067'
const PDI = '\u2069'
const BIDI_CONTROLS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u
/** An item's leading `$(icon)` tokens — outside the isolate, at the item's left (§7a Q29; bidi.ts `LEADING_CODICONS`). */
const LEADING_CODICONS = /^(?:\$\([\w~-]+\)[ \u00A0]*)+/u
/** A letter of the Arabic script — the proof that the words are Arabic, not only the marks. */
const ARABIC_LETTER = /\p{Script=Arabic}/u

/** How long a settings change may take to reach the bar before it counts as broken. */
const SETTLE_MS = 5000
/**
 * The first frame after the cold scan may wait for a worker thread on a busy runner, and that
 * is not the seam under test — only the steps after it are held to `SETTLE_MS`.
 */
const READY_MS = 20_000
const POLL_MS = 50
/** A hung window must fail the run, not hold the CI job until its own timeout. */
const RUN_BUDGET_MS = 120_000

// ---------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------

interface Check {
  name: string
  run: () => Promise<void>
}

const checks: Check[] = []

function check(name: string, run: () => Promise<void>): void {
  checks.push({ name, run })
}

function messageOf(err: unknown): string {
  if (err instanceof Error) return err.stack ?? err.message
  return String(err)
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

/**
 * Polls `probe` until it returns something truthy, or fails saying what it waited for.
 * Every asynchronous step in this file goes through it, so no check can pass by accident of
 * timing and none can hang.
 */
async function waitFor<T>(
  what: string,
  probe: () => T | Promise<T>,
  ms = SETTLE_MS,
): Promise<NonNullable<T>> {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await probe()
    // Truthy is the signal, so the caller can return the value it was waiting for and use it.
    if (value) return value as NonNullable<T>
    if (Date.now() >= deadline) throw new Error(`timed out after ${ms} ms waiting for ${what}`)
    await sleep(POLL_MS)
  }
}

// ---------------------------------------------------------------------------
// Shared state and small helpers
// ---------------------------------------------------------------------------

let api: TokenPaceApi | null = null
/** The name of the check that is running, for the watchdog's message. */
let current = '(none)'

function extension(): vscode.Extension<unknown> {
  const ext = vscode.extensions.getExtension(EXTENSION_ID)
  assert.ok(ext, `${EXTENSION_ID} is not present in this window`)
  return ext
}

function extensionApi(): TokenPaceApi {
  assert.ok(api, 'the extension API is missing — the activation check has to pass first')
  return api
}

function settings(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration('tokenPace')
}

/** The text of one status-bar item, or undefined when the bar does not carry it. */
function textOf(items: ReadonlyArray<{ id: string; text: string }>, id: string): string | undefined {
  return items.find((i) => i.id === id)?.text
}

/** For a failure message: the whole bar, ids and texts, in bar order. */
function describe(items: ReadonlyArray<{ id: string; text: string }>): string {
  return items.length === 0 ? '(no items)' : items.map((i) => `${i.id}="${i.text}"`).join(' | ')
}

/** The command ids the manifest contributes, read defensively — `packageJSON` is untyped. */
function contributedCommands(manifest: unknown): string[] {
  const contributes = (manifest as { contributes?: unknown } | undefined)?.contributes
  const commands = (contributes as { commands?: unknown } | undefined)?.commands
  if (!Array.isArray(commands)) return []
  return commands
    .map((c) => (c as { command?: unknown }).command)
    .filter((c): c is string => typeof c === 'string')
}

/** Every open editor tab, across all groups. */
function tabs(): readonly vscode.Tab[] {
  return vscode.window.tabGroups.all.flatMap((g) => g.tabs)
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

check('the extension is present and activates', async () => {
  const ext = extension()
  const exported = await ext.activate() as TokenPaceApi | undefined
  assert.ok(ext.isActive, 'activate() resolved but the extension is not active')
  assert.ok(exported, 'activate() resolved without the extension API')
  assert.equal(typeof exported.statusBar, 'function', 'the API has no statusBar()')
  const version = (ext.packageJSON as { version?: unknown }).version
  assert.equal(exported.version, version, 'the API reports a different version than the manifest')
  api = exported

  // An activation that renders nothing would make every later check vacuous.
  const items = exported.statusBar()
  assert.ok(items.length > 0, 'the status bar is empty after activation')
  assert.ok(textOf(items, TOKENS_ITEM) !== undefined, `no ${TOKENS_ITEM} item: ${describe(items)}`)
  console.log(`     status bar: ${describe(items)}`)
})

check('every contributed command is registered', async () => {
  const declared = contributedCommands(extension().packageJSON)
  assert.ok(declared.length > 0, 'the manifest contributes no commands — nothing was checked')
  const registered = new Set(await vscode.commands.getCommands(true))
  const missing = declared.filter((id) => !registered.has(id))
  assert.deepEqual(missing, [], `contributed but not registered: ${missing.join(', ')}`)
})

check('the status-bar preview runs and ends', async () => {
  // Executing it is the whole check: the preview builds every synthetic state through the
  // same text layer as the live bar, so a throw here is a broken renderer, not a broken test.
  await vscode.commands.executeCommand('tokenPace.previewStatusBar')
  // The command toggles a 60 s preview. Ending it right away keeps the synthetic items from
  // outliving this check — they never touch the live ids, but the dashboard says "preview"
  // while one is on screen, and no other check should have to know that.
  await vscode.commands.executeCommand('tokenPace.previewStatusBar')
})

check('a settings change reaches the status bar without a reload', async () => {
  const tp = extensionApi()

  // The starting point is written rather than assumed, so the check does not depend on what
  // the manifest currently defaults `summary.period` to. This wait also covers the cold scan:
  // until it ends, the item says "reading history…" instead of a period.
  await settings().update('summary.period', 'today', vscode.ConfigurationTarget.Global)
  const before = await waitFor(
    `${TOKENS_ITEM} to show the "today" period`,
    () => {
      const text = textOf(tp.statusBar(), TOKENS_ITEM)
      return text !== undefined && text.endsWith('· today') ? text : undefined
    },
    READY_MS,
  )

  // This is the regression that lived from 1.0 to 1.2: the workbench answers
  // `affectsConfiguration` per section prefix, the host asked for a section that did not
  // exist, and every settings change waited for a window reload without saying so.
  await settings().update('summary.period', '7d', vscode.ConfigurationTarget.Global)
  const after = await waitFor(
    `${TOKENS_ITEM} to follow tokenPace.summary.period`,
    () => {
      const text = textOf(tp.statusBar(), TOKENS_ITEM)
      return text !== undefined && text !== before ? text : undefined
    },
  )
  assert.ok(after.endsWith('· 7d'), `the item still reads "${after}" after the period changed`)

  // And back, so the seam is proven in both directions and the profile is left as it was.
  await settings().update('summary.period', undefined, vscode.ConfigurationTarget.Global)
  await waitFor(
    `${TOKENS_ITEM} to return to the default period`,
    () => textOf(tp.statusBar(), TOKENS_ITEM) === before,
  )

  // The same seam from the other side: `density: minimal` changes which items exist rather
  // than what one of them says, and that half of the wiring has its own code path.
  assert.equal(
    tp.statusBar().some((i) => i.id === SUMMARY_ITEM), false,
    `${SUMMARY_ITEM} is on the bar before the density changed: ${describe(tp.statusBar())}`,
  )
  await settings().update('density', 'minimal', vscode.ConfigurationTarget.Global)
  await waitFor(
    `${SUMMARY_ITEM} to appear at minimal density`,
    () => tp.statusBar().some((i) => i.id === SUMMARY_ITEM),
  )
  await settings().update('density', undefined, vscode.ConfigurationTarget.Global)
  await waitFor(
    `${SUMMARY_ITEM} to go again`,
    () => !tp.statusBar().some((i) => i.id === SUMMARY_ITEM),
  )
})

check('a language change reaches the status bar without a reload', async () => {
  const tp = extensionApi()
  // 1.9 A: `tokenPace.language` is read by the host itself (it loads the bundle the setting names),
  // so the real workbench's change event has to reach it — the fake host cannot prove that. The text
  // is the tokens item's period, the one word of the bar that shows without any usage data: "today",
  // German „heute". This fresh profile runs VS Code in English, so `auto` is English.
  await settings().update('summary.period', 'today', vscode.ConfigurationTarget.Global)
  try {
    const english = await waitFor(
      `${TOKENS_ITEM} to show the "today" period in English`,
      () => {
        const text = textOf(tp.statusBar(), TOKENS_ITEM)
        return text !== undefined && text.endsWith('· today') ? text : undefined
      },
      READY_MS,
    )
    await settings().update('language', 'de', vscode.ConfigurationTarget.Global)
    const german = await waitFor(
      `${TOKENS_ITEM} to turn German when tokenPace.language is de`,
      () => {
        const text = textOf(tp.statusBar(), TOKENS_ITEM)
        return text !== undefined && text.endsWith('· heute') ? text : undefined
      },
    )
    console.log(`     language: "${english}" → "${german}"`)
    // And back: `auto` follows VS Code's display language again, English in this profile.
    await settings().update('language', undefined, vscode.ConfigurationTarget.Global)
    await waitFor(
      `${TOKENS_ITEM} to return to English under auto`,
      () => textOf(tp.statusBar(), TOKENS_ITEM) === english,
    )
  } finally {
    await settings().update('language', undefined, vscode.ConfigurationTarget.Global)
    await settings().update('summary.period', undefined, vscode.ConfigurationTarget.Global)
  }
})

// 1.13 P7 (§3 E3; A3 rules 1–2): VS Code's status bar has no right-to-left layout, so in Arabic, Hebrew and Persian the
// host hands it each item's text as its icons, then RLI … PDI around the words (src/statusText.ts `finishItems`; the
// icons outside, at the item's left — §7a Q29). The unit suite proves the helpers over every key; only a real window
// proves the seam — the workbench's change event reaching the host, the Arabic bundle loaded from the installed
// extension, the direction set with it (i18n.ts `setDir`) and the bar rebuilt through `finishItems` — and that English
// carries no mark again once the setting is back. An empty `claudeQuotaSources` gives the first item its icon in this
// empty profile (`$(circle-slash)`, "quota off": no source is read at all — nothing is fetched, nothing asked); without it
// the Claude item reads "CC –", which has none.
check('in Arabic the bar\'s texts are isolated right to left — the first item\'s text holds an RLI after its codicon — and back in English no item carries a mark', async () => {
  const tp = extensionApi()
  const marked = (items: ReadonlyArray<{ id: string; text: string }>): string[] =>
    items.filter((i) => BIDI_CONTROLS.test(i.text)).map((i) => i.id)
  await settings().update('summary.period', 'today', vscode.ConfigurationTarget.Global)
  await settings().update('claudeQuotaSources', [], vscode.ConfigurationTarget.Global)
  try {
    const english = await waitFor(
      `${TOKENS_ITEM} to show the "today" period in English, and the first item its icon`,
      () => {
        const items = tp.statusBar()
        const text = textOf(items, TOKENS_ITEM)
        return text !== undefined && text.endsWith('· today') && items.length > 0 && LEADING_CODICONS.test(items[0].text)
          ? items : undefined
      },
      READY_MS,
    )
    // Left to right every helper returns its input byte for byte (1.13 A3): not one control on the bar.
    assert.deepEqual(marked(english), [], `an English item carries a bidi control: ${describe(english)}`)

    await settings().update('language', 'ar', vscode.ConfigurationTarget.Global)
    const arabic = await waitFor(
      'the bar to turn Arabic, its texts isolated, when tokenPace.language is ar',
      () => {
        const items = tp.statusBar()
        const text = textOf(items, TOKENS_ITEM)
        return text !== undefined && text.includes(RLI) && ARABIC_LETTER.test(text) && items[0].id === english[0].id ? items : undefined
      },
    )
    // The first item: its icon first and bare, then RLI … PDI around everything after it.
    const first = arabic[0]
    const icons = LEADING_CODICONS.exec(first.text)?.[0] ?? ''
    assert.notEqual(icons, '', `${first.id} lost its icon in Arabic: ${JSON.stringify(first.text)}`)
    assert.equal(BIDI_CONTROLS.test(icons), false, `a mark inside the icons of ${first.id}: ${JSON.stringify(first.text)}`)
    assert.equal(first.text.slice(icons.length, icons.length + 1), RLI, `${first.id} does not open an RLI after its codicon: ${JSON.stringify(first.text)}`)
    assert.ok(first.text.endsWith(PDI), `${first.id} does not close its isolate: ${JSON.stringify(first.text)}`)
    assert.ok(ARABIC_LETTER.test(first.text), `${first.id} has no Arabic word: ${JSON.stringify(first.text)}`)
    // Every item that carries a word the same way, each isolate closed (a PDI for every LRI, RLI and FSI opened).
    for (const item of arabic) {
      const lead = LEADING_CODICONS.exec(item.text)?.[0] ?? ''
      const rest = item.text.slice(lead.length)
      if (!/\p{L}/u.test(rest)) continue
      assert.equal(rest.startsWith(RLI) && rest.endsWith(PDI), true, `${item.id} is not isolated: ${JSON.stringify(item.text)}`)
      const opened = (rest.match(/[\u2066-\u2068]/gu) ?? []).length
      const closed = (rest.match(/\u2069/gu) ?? []).length
      assert.equal(opened, closed, `${item.id}: ${opened} isolate(s) opened, ${closed} closed`)
    }
    console.log(`     arabic: ${first.id} = ${icons.trim()} + RLI … PDI (${arabic.length} item(s)); "${english[0].text}" → ${JSON.stringify(first.text)}`)

    // And back: auto follows VS Code's display language again, English in this profile — the very English texts, no mark.
    await settings().update('language', undefined, vscode.ConfigurationTarget.Global)
    await waitFor(
      'the bar to return to English under auto, without a mark',
      () => {
        const items = tp.statusBar()
        return textOf(items, TOKENS_ITEM) === textOf(english, TOKENS_ITEM) && items[0]?.text === english[0].text && marked(items).length === 0
      },
    )
  } finally {
    await settings().update('language', undefined, vscode.ConfigurationTarget.Global)
    await settings().update('claudeQuotaSources', undefined, vscode.ConfigurationTarget.Global)
    await settings().update('summary.period', undefined, vscode.ConfigurationTarget.Global)
  }
})

check('the dashboard command opens the dashboard', async () => {
  const tp = extensionApi()

  // Default mode: the webview *view* in the secondary side bar. It is not an editor tab, so
  // `window.tabGroups` cannot see it; the dispatch itself is one half of the check — that is
  // what breaks when the contributed view id and the `<viewType>.focus` command drift apart,
  // the command then rejects with "command not found".
  await vscode.commands.executeCommand('tokenPace.showDashboard')
  // The other half: the page. Revealing a view is not resolving it — the command resolves a
  // few milliseconds before the workbench asks the provider for the html, and whatever
  // `resolveWebviewView` throws is caught and logged there, never seen here. So the check
  // waits for the length the provider records once the page is built.
  await waitFor('the dashboard webview to resolve and render', () => tp.dashboardHtmlLength() > 0)
  // And the page itself must say so: the payload crossed the frame boundary, passed the
  // page's origin rule and was drawn. A wrong rule leaves this at 0 — a dead dashboard that
  // no host-side figure would reveal.
  await waitFor('the webview to acknowledge a rendered page', () => tp.dashboardRendered() > 0)

  // The tab assertion goes through the mode that does open an editor: the same command, the
  // live `dashboard.mode` setting, the markdown usage document. It proves the routing, the
  // content provider and the settings seam in one go.
  await settings().update('dashboard.mode', 'markdown', vscode.ConfigurationTarget.Global)
  try {
    const tab = await waitFor('the usage document to open as a tab', async () => {
      // Re-issued each poll: the command reads the mode from the host's own copy of the
      // settings, which the configuration event fills in — the first attempt may still be
      // the webview one.
      await vscode.commands.executeCommand('tokenPace.showDashboard')
      return tabs().find((t) => t.input instanceof vscode.TabInputText
        && t.input.uri.scheme === MARKDOWN_SCHEME)
    })
    assert.ok(tab.label.length > 0, 'the usage tab has no label')
  } finally {
    await settings().update('dashboard.mode', undefined, vscode.ConfigurationTarget.Global)
    await vscode.commands.executeCommand('workbench.action.closeAllEditors')
  }
})

// 1.10 P5 (§3 A7, Review 1b F7). The seam: two members of the exported API. `dashboardDrawn()` names the sections
// the page drew in its last acknowledged whole render — a section whose body the page filled, which only its
// renderer does; a key the page merely lists is not among them (the `rendered` count alone was not enough).
// `promptSendCheck(id)` answers, as a code, what a send of that entry would do now — the steps the page's send
// takes before its first question to the reader. It types nothing, asks nothing and shows nothing: no seam can
// make Token Pace type into a terminal, which only the reader's own click on the page does.
check('the Prompts section is drawn, and without a Claude Code or Codex terminal a send is refused', async () => {
  const tp = extensionApi()
  const listed = settings().inspect<string[]>('dashboard.sections')?.defaultValue ?? []
  assert.equal(listed.includes('prompts'), false, 'prompts is in the default sections')
  assert.equal(tp.promptSendCheck('s-status'), 'notListed')
  // A plain shell beside: a terminal that runs neither program is never a candidate.
  const shell = vscode.window.createTerminal({ name: 'token-pace-e2e plain shell' })
  const terminals = vscode.window.terminals.length
  await settings().update('dashboard.sections', ['prompts', ...listed], vscode.ConfigurationTarget.Global)
  try {
    await vscode.commands.executeCommand('tokenPace.showDashboard')
    const drawn = await waitFor('the page to draw the Prompts section', () => (tp.dashboardDrawn().includes('prompts') ? tp.dashboardDrawn() : null))
    // First, where dashboard.sections puts it.
    assert.equal(drawn[0], 'prompts', `the section is not where dashboard.sections puts it: ${drawn.join(', ')}`)
    // Listed, trusted (an empty window), no transcript to read: the check a send makes first.
    const code = await waitFor('the send check to see the section listed and the transcripts read', () => {
      const c = tp.promptSendCheck('s-status')
      return c === 'notListed' || c === 'reading' ? null : c
    })
    assert.equal(code, 'noTerminal')
    assert.equal(tp.promptSendCheck('u-00000000'), 'notFound')
    console.log(`     prompts: drawn first of ${drawn.length} section(s); a send → ${code}`)
    // Nothing was opened for it: the window holds the terminals it held.
    assert.equal(vscode.window.terminals.length, terminals)
  } finally {
    await settings().update('dashboard.sections', undefined, vscode.ConfigurationTarget.Global)
    shell.dispose()
  }
  await waitFor('the section to leave the page', () => !tp.dashboardDrawn().includes('prompts'))
  assert.equal(tp.promptSendCheck('s-status'), 'notListed')
})

// 1.12 P9 (§3 C9 rule 7): the notification channels. The three commands are the workbench's (a real registry, not the
// fake's), and `notifyCheck()` — the smoke test's alone, as `promptSendCheck`: only in the test mode — says whether a
// channel is set up. A fresh profile has none: `noChannel`. Nothing is set up, stored or sent here, and no network is
// touched.
check('the notification commands are registered, and with no channel set up the check says so', async () => {
  const registered = new Set(await vscode.commands.getCommands(true))
  const ids = ['tokenPace.notifications.setUp', 'tokenPace.notifications.sendTest', 'tokenPace.notifications.remove']
  const missing = ids.filter((id) => !registered.has(id))
  assert.deepEqual(missing, [], `not registered: ${missing.join(', ')}`)
  assert.equal(await extensionApi().notifyCheck(), 'noChannel')
  console.log(`     notifications: ${ids.length} commands registered, no channel set up`)
})

// 2.0 §3 B11 (§7a Q14): Gemini CLI, the third provider, in a real window. `test-e2e/run.mjs` wrote one synthetic recording
// into the throw-away HOME (`~/.gemini/tmp/e2e/chats/`, a header and one response of `E2E_GEMINI_TOKENS` tokens) and
// unset GEMINI_CLI_HOME, so the reader's root is the real `os.homedir()`'s — `rootsCheck('gemini')`, the smoke test's
// alone, says so — and the real watcher and cold scan read the file: under `summary.scope: gemini` the tokens item
// leaves the no-data form it has under `claude` (this profile holds no Claude transcript) and counts the response.
/** The synthetic response's tokens (run.mjs: input 1200 + output 300, nothing cached) — `1.5K` on the bar. */
const E2E_GEMINI_TOKENS = 'Σ 1.5K'
check('a Gemini CLI recording in the throw-away HOME reaches the tokens item, read from the home\'s own Gemini root', async () => {
  const tp = extensionApi()
  const home = os.homedir()
  const sep = path.sep
  const roots = tp.rootsCheck('gemini')
  assert.deepEqual(roots, [`${home}${sep}.gemini${sep}tmp`], `the Gemini root is not the throw-away HOME's: ${JSON.stringify(roots)} (HOME ${home})`)
  assert.equal(home.includes('token-pace-e2e-'), true, `os.homedir() is not the throw-away HOME: ${home}`)
  assert.deepEqual(tp.rootsCheck('copilot'), [], 'a provider outside the registry has a root')
  await settings().update('summary.scope', 'claude', vscode.ConfigurationTarget.Global)
  try {
    const empty = await waitFor(
      `${TOKENS_ITEM} to show Claude Code's figure — none in this profile`,
      () => {
        const text = textOf(tp.statusBar(), TOKENS_ITEM)
        return text !== undefined && text.startsWith('Σ') ? text : undefined
      },
      READY_MS,
    )
    assert.equal(empty.includes(E2E_GEMINI_TOKENS), false, `Claude Code's figure already counts the Gemini response: "${empty}"`)
    await settings().update('summary.scope', 'gemini', vscode.ConfigurationTarget.Global)
    const gemini = await waitFor(
      `${TOKENS_ITEM} to count the Gemini CLI response under summary.scope gemini`,
      () => {
        const text = textOf(tp.statusBar(), TOKENS_ITEM)
        return text !== undefined && text !== empty && text.includes(E2E_GEMINI_TOKENS) ? text : undefined
      },
    )
    console.log(`     gemini: root ${roots[0]}; "${empty}" → "${gemini}"`)
  } finally {
    await settings().update('summary.scope', undefined, vscode.ConfigurationTarget.Global)
  }
})

// ---------------------------------------------------------------------------
// run()
// ---------------------------------------------------------------------------

/** What `--extensionTestsPath` calls. Rejecting is what fails the run. */
export async function run(): Promise<void> {
  const failures: string[] = []
  const watchdog = sleep(RUN_BUDGET_MS).then(() => {
    throw new Error(`the smoke test did not finish within ${RUN_BUDGET_MS} ms (in: ${current})`)
  })

  const all = (async (): Promise<void> => {
    console.log(`Token Pace extension-host smoke test — ${checks.length} checks`)
    for (const c of checks) {
      current = c.name
      const started = Date.now()
      try {
        await c.run()
        console.log(`ok   ${c.name} (${Date.now() - started} ms)`)
      } catch (err) {
        failures.push(`${c.name}: ${messageOf(err)}`)
        console.error(`FAIL ${c.name} (${Date.now() - started} ms)\n${messageOf(err)}`)
      }
    }
    current = '(done)'
    console.log(`${checks.length - failures.length}/${checks.length} checks passed`)
    if (failures.length > 0) {
      throw new Error(`${failures.length} of ${checks.length} checks failed:\n  - ${failures.join('\n  - ')}`)
    }
  })()

  await Promise.race([all, watchdog])
}
