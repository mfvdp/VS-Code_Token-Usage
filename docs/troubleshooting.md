<!--
SPDX-FileCopyrightText: 2026 Frederik Marx
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# If the bar says …

Part of the [Token Pace documentation](../README.md#documentation).

A problem state replaces the figure with a **named cause**. It is never a silent dash where a
number should be, and the click on the entry performs the repair for that cause instead of the
configured `clickAction`. The same action appears in the tooltip footer and on the dashboard's
problem card; `src/viewModel.ts` holds the mapping, and `test/docs.test.ts` compares it with
this table.

| The bar says | Kind | What happened | The click runs |
|---|---|---|---|
| `$(key) CC no token` | `noToken` | No credentials were found, so nothing could be fetched. On macOS also when a fetch in the background skipped the Keychain — it is read there only after a fetch by hand ([The macOS Keychain](#the-macos-keychain)) | **Show log** — it names the lookup that failed, never the token. Sign in to the CLI, or set `CLAUDE_CODE_OAUTH_TOKEN`; on macOS run *Fetch Quota Now* once |
| `$(warning) CC token expired` | `tokenExpired` | The stored credentials are past their expiry. Token Pace never refreshes a token | **Show log**. Sign in again in the CLI; the next poll picks the new token up |
| `$(shield) CC consent` | `consentPending` | Network access has not been granted yet, so no request was made | **Fetch quota now**, which asks first. One dialog, one answer, remembered |
| `$(circle-slash) CC quota off` | `modeCache` | `quotaSource: cache`: local files only, the network is never used | **Open settings**. Point `claudeQuotaFile` / `codexQuotaFile` at a cache file, or switch back to `auto` |
| `$(clock) CC retry 12m` | `retry` | The last attempt failed; the countdown is the scheduled next one. Once it has passed the bar says `$(clock) CC retry due`; in a window that has been in the background for more than ten minutes, `$(clock) CC retry waiting for focus` — the attempt runs when the window is focused again | **Fetch quota now** to retry immediately. The log holds the reason |
| `$(cloud-offline) CC offline` | `offline` | The request did not reach the provider — timeout, DNS or proxy | **Fetch quota now**. Check connectivity and `http.proxy`; *Copy Diagnostics* lists the proxy settings in effect |
| `$(lock) CC 403` | `forbidden` | The provider refused the usage endpoint. Often a Team or Enterprise account without one | **Show log**. Token counts keep working, and the menu still offers the official usage page |
| `$(key) CC sign in` | `unauthorized` | The provider rejected the credentials (HTTP 401) | **Show log**. Sign in again in the CLI |
| `$(circle-slash) CDX no codex` | `noBinary` | The Codex CLI was not found on `PATH`, so its app-server could not be asked | **Open settings**. Set `tokenPace.codexBinary`, or install the CLI |
| `$(circle-slash) CC quota off` | `quotaOff` | No quota source is enabled for this provider | **Open settings**. `claudeQuotaSources` / `codexQuotaSources` |
| `CC –` | `noFile` | The configured quota cache file does not exist | **Re-read history** is the click offered, but it reads the transcripts again and never a quota file: a file that appears is read within about five seconds by itself, nothing to click. Otherwise check `claudeQuotaFile` / `codexQuotaFile`, or enable another source |
| `CC –` | `empty` | The source answered, but carried no window this build can read | **Re-read history** is the click offered, but it never reads a quota file: the file is read again within about five seconds of a change, by itself. Unknown window kinds are reported in the log and the data-quality section, not dropped |
| `$(clock) CC paused` | `paused` | The **external** writer of the cache file is in backoff: its `blocked_until` is still in the future | **Fetch quota now**. Nothing here is broken; the figure returns when that writer resumes. In `quotaSource: cache` a fetch of our own is refused, and the link says so instead of pretending |
| `CC –` | `follower` | Another VS Code window holds the lease and does the polling; this one displays what that window wrote | **Open dashboard**. Nothing to do — `leaderElection: false` makes every window poll on its own |
| `CC –` | `unknown` | No reading, and no cause that can be named | **Show log**; it holds the raw reason |

Two states that look like problems and are not: `CC 5h ▁▁▁▁▁▁▁▁ reset due` means the reset has
passed and no reading newer than it has arrived — the gauge is never zeroed by us, a re-poll is
scheduled instead — and `CC 7d ∞` means the window has no limit, so there is no denominator to
divide by and no pace to compute. The full matrix is in
[status-bar-states.md](status-bar-states.md).

**Re-read history** (*Token Pace: Re-read Token History*) is safe for your history since 2.1.2: it reads every
transcript again and replaces the figures from the first day the transcripts on disk cover, per provider, and keeps
the stored figures before that day — the usage of transcripts Claude Code and Gemini CLI have deleted after 30 days.
Before 2.1.2 it kept only what the transcripts still held. Only *Clear Stored Data…* with the token snapshot starts
from the transcripts alone ([What a re-read keeps](counting.md#what-a-re-read-keeps)).

## An old figure and a failed fetch

With `quotaSource: poll`, a fetch of Token Pace's own can fail while an older reading is still on
screen — most often a `429`, after which the fetch backs off for about 10 minutes, doubling with
every further failure up to 2 hours (a longer `Retry-After` header wins, up to 6 hours; a shorter one does not shorten
the wait). The old figure stays, because a
slightly older value beats an empty display, and a transient failure of our own fetch — a `429` or a
server error, a network error, an unclassified one — is said beside it in one sentence:

> Last attempt at 14:20 failed: HTTP 429 — backing off before the next attempt · next attempt in 1h12m

It stands directly under the header of the dashboard's quota card, in the entry's tooltip after the
freshness line, under the provider's heading in the markdown view and in *Copy Usage Summary*, and
as the detail line under the provider's item in the Quick Pick. Once the reading is older than `staleAfterMinutes`, the
status-bar entry adds the next attempt after its age:
`CC 5h ██┃▁▁▁▁▁ 25% · resets 2h14m $(history) 2h · $(clock) retry 1h12m` — in the grey of a stale
reading, never as an alarm. `retry due` means the attempt is due now; `retry waiting for focus`
means this window has been in the background for more than ten minutes, and with
`tokenPace.pollOnlyWhenFocused` on the attempt waits until it is focused — said only of an attempt
that would be made: while a fresh reading from the status line or a cache file answers the fetch,
nothing is due and nothing waits. **Token Pace: Fetch Quota Now** tries again at once. The sentence
disappears with the next successful fetch, or when another source delivers a reading newer than the
failure. The reason is the fetch's own wording — a fixed phrase with at most an HTTP status —, never
the text of an exception, and it survives a restart during the backoff (see
[quota-sources.md](quota-sources.md#what-the-fetch-does)). A permanent cause — no or rejected
credentials, a `403`, no `codex` executable — is not said beside a reading: the figure stands as it
would without it, and the cause is the entry's own state (the table above) once no reading is left.
*Copy Diagnostics* names the kind and the time of the last failed attempt, whichever it was.

**When a provider reports no window at all**, the dashboard card, the Quick Pick and the
markdown document each carry one extra line, the same line word for word:

> Local estimate — 412k tokens in the last 5 h, first counted at 09:00. Not the provider’s
> window; no limit is known.

That is the number of tokens this machine ingested over the last five hours, and nothing more.
No percentage, no bar, no pace, no forecast and no alert: there is no limit to divide by, and a
share of an invented denominator would be our number wearing the provider’s clothes. It carries
`≈` when part of those five hours is older than the hour buckets still kept. A first hour that lay on
the day before names it (since 1.15): *first counted at 2026-09-03 23:00*. The moment a real
window arrives the line is gone, and the status bar is unchanged either way — a problem state
stays a problem state.

**Fetch Quota Now only asks a question.** Under `tokenPace.quotaSource: auto`, the default, Token
Pace makes no fetch of its own: it shows what Claude Code, its status line, a cache file or Codex
last wrote on this machine, and once that reading is older than `staleAfterMinutes` the quota card,
the tooltip, the Quick Pick and the markdown document say so — *Token Pace makes no fetch of its own
while tokenPace.quotaSource is “auto”. Source of this figure: claude.json.* (since 1.15). *Fetch
Quota Now* then asks, every time you run it, whether to fetch from the provider from now on: *Show
what is sent* opens the consent dialog, and its *Allow* sets `poll` in your user settings and
fetches — *Switch to poll* once network access is allowed —; *Not now* changes nothing and reads
the local sources again. After *Never* in the consent dialog it names *Reset Network Access
Decision* instead, and under `cache` it says how to fetch and asks nothing
([Quota sources](quota-sources.md)).

## The Codex app-server

*Copy Diagnostics* has one line on it, `codex connection — mode … · state …`
([The Codex app-server](quota-sources.md#the-codex-app-server)):

| The line says | What it means | What to do |
|---|---|---|
| `state budgetSpent` | The app-server restarted too often — five times within an hour; for the rest of the hour each fetch starts it once, as `oneShot` does | Nothing: the figures keep coming. The log says why it ended each time (`codex: app-server exited — restart in …`); a `codex` that exits at once is worth updating, or `tokenPace.codexBinary` pointed at another |
| `state restarting` | The child ended and a restart waits — 5 seconds, doubling up to 5 minutes | Nothing; the log says when |
| `state off` with `mode persistent` | No child runs: fetching is not allowed in this window (`quotaSource`, the consent) or no `codex` executable was found | The Codex entry's own state names which — the table at the top of this page |
| `state follower` | Another window holds the lease and keeps the one child for the editor | Nothing |

## The macOS Keychain

On macOS Claude Code keeps its access token in the Keychain item `Claude Code-credentials`, and Token
Pace reads it there before `~/.claude/.credentials.json` — only after you allowed it, and from the
background only after a fetch by hand ([Credentials](quota-sources.md#what-the-fetch-does)).
*Copy Diagnostics* says where it stands: `credentials — source … · keychain …`.

| What you see | Why | What to do |
|---|---|---|
| macOS asks every time whether `security` may use `Claude Code-credentials` | The item's access list lets `security` read it only for this once: *Allow* was chosen, not *Always Allow* | Choose *Always Allow* at the next question. Until then Token Pace reads the Keychain only when you fetch by hand, and the background fetches use the variable or the file |
| `CC no token` with *No token without the macOS Keychain, which is read in the background only after you fetched by hand* | A fetch in the background skipped the Keychain (`keychain gateClosed`): no fetch by hand has read it in this window yet, or the last read took longer than a second, failed or timed out | Run *Fetch Quota Now*. A read that brings the token within a second lets the background fetches read it again |
| *Fetch Quota Now* asks "Also read Claude Code's access token from the macOS Keychain?" | Fetching was allowed before 1.12, when the dialog did not name the Keychain (`keychain unasked`) | *Allow* to read it, *Never* to leave it out for good (the variable and the file still count). *Reset Network Access Decision* asks both questions again |
| `keychain off` or `keychain denied` in the diagnostics | `tokenPace.credentials.keychain` is off, or the question was answered *Never* | Switch the setting on, or run *Reset Network Access Decision* and allow both |
| A fetch by hand ended without the Keychain while macOS's question was still open | A fetch by hand waits 30 seconds for the Keychain's answer — a read in the background 5 | Answer macOS's question within thirty seconds; a later answer ends that fetch without the Keychain — fetch by hand again |

The Keychain path is untested on macOS by the author; the log's lines (`claude: token from the
Keychain`, `claude: the Keychain was not read (background, gate closed)`, `claude: Keychain read took
… ms — background reads wait for the next fetch by hand`) name each step, never a value.

## Notifications

*Send a Test Notification…* answers with what came of the test, and *Copy Diagnostics* has a line per channel with its
last result ([Notifications](notifications.md#the-diagnostics-and-the-log)). A failed send is never tried again and never
becomes an alert; the log names its kind.

| What you see | Why | What to do |
|---|---|---|
| `HTTP 401` or another status | The service answered, but did not take the message — a revoked or mistyped address or token, an ntfy server that wants an access token | Run *Set Up a Notification Channel…* again with the current address or token |
| `paused until … (429)` in the diagnostics | The service answered `429` with a `Retry-After`: the channel sends nothing until then, at most an hour | Nothing; it sends again after the pause |
| timeout | No answer within 15 seconds, for e-mail within 30 | Check the network; the HTTPS channels follow VS Code's proxy support, e-mail goes through no HTTP proxy |
| network error | The host could not be reached — its name, the network | Check the address or the server setting |
| TLS error | The encrypted connection failed — for e-mail the certificate is checked against Node's certificate store, so a server behind a private certificate authority fails | Use the server's public name and port, with a certificate a public authority issued |
| refused by the server (`refused 535` in the diagnostics) | The address refused the connection or answered with a redirect, or the SMTP server refused a step — its reply code in the diagnostics (`535`: the login was refused); a server that offers no `STARTTLS` gets no password and no address | For e-mail check `user` and use an app password where your provider asks for one; `security: tls` for port 465, `starttls` for 587 |
| incomplete setup | A setting the channel needs is missing or was not accepted — the chat id, the ntfy server, the SMTP `host`, `user`, `from` or `to` — or its secret is not stored | Fill in the channel's settings, then run *Set Up* again |
| its host changed since you allowed it (`consent no (host changed)`) | The ntfy server or the SMTP host or port in the settings is not the one you allowed | Run *Set Up* again and allow the new host |
| Nothing arrives, and the diagnostics show no `last` for the channel | The channel is not listed in `tokenPace.notifications.channels`, the event is not in `tokenPace.notifications.events`, this window was focused (the agent events), the reading was stale (the quota events), or the agent hook is not set up (`agentWaiting`) | List the channel and the event; *Send a Test Notification…* checks the channel alone |

## The agent hook

The [agent hook](agents.md#the-agent-hook) is optional, and nothing in the status bar depends on
it. When it does not do what you expect:

* **No `waiting for approval` ever appears.** The marker needs Claude Code to raise a permission
  dialog; in Claude Code's auto mode no permission dialog is shown, so no wait is reported, and
  neither in `bypassPermissions`. The hook also needs **Node.js on the PATH** Claude Code runs its
  hooks with: the command starts with `node`, and without it the hook fails on every event and
  `agent-hook.jsonl` is never written. A line older than 30 minutes no longer counts either.
* **The marker stays after you answered.** A wait is seen answered when the agent writes its next
  line or stops; a long tool call you approved keeps the marker until then.
* **Set Up the Agent Hook… shows a warning instead of the document.** The script could not be
  copied into the extension's storage, and no snippet is shown that would point at a missing file;
  the warning names the kind of error.
* **Claude Code reports a failing hook command after Token Pace was uninstalled.** Uninstalling
  removes the extension's storage and the script with it, but the entries you added to `hooks` in
  `~/.claude/settings.json` stay until you delete them — Token Pace never edits that file. Delete the
  four entries (`SubagentStart`, `SubagentStop`, `Notification`, `PermissionRequest`) and the error
  is gone.

## No keep-warm line was sent

The opt-in [keep-warm line](prompt-cache.md#keep-warm-in-a-terminal-opt-in) goes only when every one
of its checks holds, twice: when the countdown would start, and when it ends. The log names the
check that held it back — `keep-warm: not sent (notIdle)` when a countdown ended without its line,
and, with `tokenPace.debug` on, `keep-warm: session 9d0eb37a not armed (typedSince)` when none
started —, in these words:

* **`off`, `consent`, `restricted`** — `tokenPace.cacheKeepWarm` is off; its consent was refused or
  never given (a refusal is not asked about again until you switch the setting off and on); or the
  workspace is in Restricted Mode.
* **`reading`** (1.10) — Token Pace was reading the transcripts: the first scan after the window
  opened (the status bar says *Reading token history…*), a re-read, or the one-time replay for the
  Agents tables after an update. The records the other checks read are rebuilt then, so no countdown
  starts and none ends with its line until the reading is done; nothing to do but wait for it.
* **`noBridge`** — no status-line reading describes the session's newest request: the
  [bridge](quota-sources.md#claude-status-line-bridge-opt-in) is not connected, ran for another
  session last, or has not run since the session's newest reply. The transcript's estimate (`~`)
  never starts a countdown.
* **`notDue`, `tooLate`** — more than three minutes of warmth are left; or too little: the line has
  to start more than a minute before the expiry, so a window that slept past the moment sends
  nothing late, and a countdown that could not end in time does not start.
* **`notIdle`, `openTool`** — the session's newest reply is less than a minute old, was cut off or
  paused; or it called a tool, or the newest line is yours — Claude Code is still at the reply, or
  a permission dialog or a question may be open.
* **`agentRunning`** — an agent of the session is running.
* **`hookWait`** — the [agent hook](agents.md#the-agent-hook) reported a permission request after
  the session's newest reply.
* **`noTerminal`, `ambiguousTerminal`** — no terminal of this window runs `claude` in the session's
  folder as VS Code's shell integration reports it — the Claude card then says *Keep-warm cannot reach
  this session: it does not run in a VS Code terminal of this window.* —, or two do. A session in the
  Claude Code extension's own panel is never reached; neither is a terminal without shell
  integration, nor one where Claude Code was started before the window began to watch (start it again
  after switching the setting on). A terminal VS Code reports another program in than `claude` does
  not count either.
* **`typedSince`, `unknownFocus`** — the Claude terminal was the active terminal of the focused
  window since the session's newest reply: you may have typed a draft, which the line would send
  along. Or this window began watching after that reply and cannot tell. Either holds until the
  session's next reply; leave the window, or switch to another terminal, while Claude works.
* **`cap`** — three lines went in this idle phase; your next request starts a new one.
* **`quota`** — a Claude quota window stands at 90 % or more, or is reached.
* **`unanswered`** — the last line got no answer within two minutes; the Claude card says
  *Keep-warm stopped for this session: the last line got no answer within two minutes.* Your next
  request starts a new idle phase.
* **`cancelled`** — you cancelled a countdown in this idle phase.
* **`otherSession`** — a terminal is known by its folder, not by its session, and this one may run
  another session of the folder: the session began before the terminal's `claude` started (it was
  resumed there, with `claude --resume`), or another session of the folder began after it — either way
  the session gets no line —; or another session of the folder is not idle: its newest reply is less
  than a minute old, stopped for a tool or was cut off, a line of yours came after it (a question or a
  permission dialog may be open there), or an agent of it runs. The last holds until that session has
  finished its turn, or until it has been left behind: no agent of it running, and its newest line at
  least 2 hours old and older than the moment this terminal's `claude` started — a prompt that never
  got its reply, an interrupted reply, a window closed mid-turn. In 1.8 such a session held the line
  back for as long as its transcript was kept, seven days. A session this terminal's own `claude`
  wrote to — a turn you interrupted there before `/clear` or before starting another session in it —
  is never left behind: it holds the line back until it has finished its turn or that terminal's
  `claude` is started again.

## A prompt was not sent

A double-click in the dashboard's [Prompts](prompts.md) section types a prompt only after its checks
([When Token Pace does not send, or asks first](prompts.md#when-token-pace-does-not-send-or-asks-first)).
A check that never lets it go shows a message, *Token Pace: the prompt was not sent. …*, and the section
says *Not sent: …*; one that asks first shows *Send “…” anyway?* The log names the check —
`Prompts: not sent (hookWait)` —, in these words:

* **`restricted`** — the workspace is in Restricted Mode, where Token Pace types nothing into a terminal.
  Trust the workspace (*Manage Workspace Trust*); the list itself can be edited either way.
* **`reading`** — Token Pace is reading the transcripts: the first scan after the window opened (the
  status bar says *Reading token history…*), a re-read, or the one-time replay for the Agents tables
  after an update. Send again once it is done.
* **`noTerminal`** — no terminal of this window runs Claude Code or Codex as VS Code's shell integration
  reports it, or the terminal closed before the prompt went. Start `claude` (or `codex`) in a VS Code
  terminal with shell integration. Claude Code in the Claude Code extension's own panel cannot be
  reached, nor can a terminal of another window or one without shell integration.
* **`codex`** — asks first, every time: Token Pace reads nothing of a Codex session, so it cannot tell
  whether Codex waits for an approval. Look at the terminal; *Send anyway* when Codex is idle.
* **`unknownFolder`** — asks first: VS Code reports no folder for that terminal, so no session can be tied
  to it. *Send anyway* after a look at the terminal, or start Claude Code again in a terminal with shell
  integration.
* **`hookWait`** — the [agent hook](agents.md#the-agent-hook) reports a permission request open in a
  session of that folder: the text and Enter would answer it. Answer it in Claude Code, then send again.
* **`unknownStart`** — asks first: Token Pace did not see Claude Code start in that terminal — it was
  started before the window was reloaded, or before the Prompts section was added. Restart Claude Code in
  that terminal for the full check, or *Send anyway* after a look at it.
* **`noSession`** — Claude Code in that terminal has not written a line since it started: it may still
  show a dialog of its own — whether to trust the folder (Enter would pick the highlighted *No, exit*),
  signing in, the list of `--resume` —, and a prompt would answer it and be lost. Type the first message
  in the terminal yourself; once Claude Code has answered it, the section can send.
* **`openTool`, `notIdle`** — ask first: Claude Code is at work there, or waits for your answer in a
  permission dialog or a question — its transcript cannot tell which —, or its last reply was cut off or
  paused. Look at the terminal: answer a dialog first; while it works, *Send anyway* hands the prompt to
  Claude Code, which takes what is typed during a turn after it.
* **`agentRunning`** — asks first: an agent of that session is running, and its end can wake the
  conversation. *Send anyway*, or wait for the agent.
* **`otherSession`** — asks first: another session of the same folder is at work or waits for an answer —
  a terminal is known by its folder, not by its session, so the prompt could reach that one. It stops
  asking once that session has finished its turn, or has been left behind: no agent of it running, and
  its newest line at least 2 hours old and older than the moment this terminal's `claude` started.

When nothing happened at all: a send while another is under way — its terminal pick or its question open,
or less than a second after the last one — is dropped, and the log says `Prompts: a send was dropped
(another one is under way)`; a page drawn before `prompts` was taken out of `tokenPace.dashboard.sections`
changes nothing, and the log says `Prompts: an operation was dropped (the section is not listed)`. When
the text stayed in Claude Code's input line without being sent, press Enter there: Token Pace types the
Enter 200 milliseconds after the text, and not at all when the window closed in between. *Not sent: The
terminal did not take the text.* means VS Code refused the text — the terminal had gone; the log names the
error's kind.

## The language

The language of Token Pace's own texts is the setting `tokenPace.language`, which the flag at the top
of the dashboard sets (see [Languages](languages.md)). When it does not do what you expect:

* **The dashboard is in another language than VS Code.** The setting names a language — you chose one
  with the flag, or set it in the settings. Choose *Automatic* at the top of the flag's list, or set
  `tokenPace.language` back to `auto`, and the texts follow VS Code's display language again.
* **`auto` shows English, though another display language is set.** VS Code reports its display
  language only while that language's pack is installed; without the pack it reports English, and the
  flag's list then says *Automatic — as VS Code (English)*. And a language Token Pace has no
  translation for is English under `auto` too — the list's first line says so: *Automatic — VS Code's
  language (hu) has no translation here, so English*. Choosing a language in the list needs no
  language pack.
* **The settings and the command titles did not switch.** They cannot: VS Code reads them from the
  extension's `package.nls.<language>.json` when it starts, for its own display language, and gives
  an extension no way to have them read again. *Configure Display Language* — which restarts VS Code —
  changes them. The walkthrough's titles follow VS Code the same way; its three step pages are English
  in every language.
* **One text stayed in the old language.** A Quick Pick, a dialog, an alert or another message that was open at
  the switch keeps its language until it closes. The words of Token Pace's last failed quota fetch
  stay in the language they were written in until the next attempt. The debug log, the diagnostics
  report and the CSV and JSON exports are English in every language, on purpose.
* **A choice did nothing, and a warning said** *Token Pace: the language could not be written to your
  user settings.* VS Code could not write your user `settings.json` — a file that is read-only, say,
  or one with an error in it. The log names the kind of error; the page stays in the language it had.
* **The setting names a language, but the texts are not in it.** The value is not one of the ids of
  [the table](languages.md#the-twenty-nine-languages) — another case (`FR`), a path, a typo — and counts
  as `auto`; or the installed build carries no translation file for it, or the file could not be
  read, and the texts are English. The log says which.

## Claude Code keeps its files in another directory

Claude Code moves its directory — transcripts, `settings.json`, `.credentials.json` and `.claude.json` — to the path in
`CLAUDE_CONFIG_DIR`. Token Pace takes that directory from, in this order: `tokenPace.claudeDir`; `CLAUDE_CONFIG_DIR` in
VS Code's own environment (VS Code started from a shell that sets it); since 2.1.3 the `CLAUDE_CONFIG_DIR` entry of the
Claude Code extension's setting `claudeCode.environmentVariables`, when it is an absolute path — the extension ignores
a relative one and does not expand `~`, and so does Token Pace —; else `~/.claude`. The log's *Claude Code roots:* line
names the directory in use and, when it came from the Claude Code extension's setting, says so. A `CLAUDE_CONFIG_DIR`
set anywhere else (a shell profile VS Code was not started from, Claude Code's own `settings.json`) is not seen: name
the directory in `tokenPace.claudeDir`. Either change needs a **Reload Window**.

## Gemini CLI's usage does not appear

Gemini CLI writes its chat recordings itself, and Token Pace reads them where Gemini CLI keeps them
([Counting](counting.md#gemini-cli)). When the Gemini CLI view stays empty — dashes in its tables, its card
without a local estimate:

* **Its directory is elsewhere.** Token Pace looks in `~/.gemini/tmp/`, or in `.gemini/tmp/` of the home
  `GEMINI_CLI_HOME` names — only when that variable was set when **VS Code started**, not when it lives in a
  shell profile alone. Set `tokenPace.geminiDir` to the `.gemini` directory (several are allowed) and run
  **Reload Window**; the setting wins over the variable. *Copy Diagnostics* lists the roots it reads and the
  recordings it found per provider (`gemini 0` when it found none).
* **macOS sandbox.** Under Gemini CLI's macOS Seatbelt sandbox the recordings lie in `~/.cache/.gemini/tmp/`;
  Token Pace adds that directory by itself when it exists and `tokenPace.geminiDir` is empty — with the setting
  set, name it there too.
* **The recordings are of the old format.** Before April 2026 Gemini CLI wrote a session as one
  `session-*.json` document, rewritten whole; Token Pace does not read those. A session resumed with a newer
  Gemini CLI is copied into a `.jsonl` recording, which it does read.
* **They were deleted.** Gemini CLI deletes chat recordings after 30 days by default (its `sessionRetention`
  setting); usage Token Pace had not read before then is not counted, and a re-read cannot bring it back.
* **Gemini CLI runs on the other side of a remote** — see [Windows, WSL and remote
  development](windows-wsl-remote.md) —, or inside a sandbox container that may keep its recordings to itself.

The card never shows a percentage, a reset or a pace for Gemini CLI: it keeps no quota on the machine, and its
plans count requests, not tokens ([Quota sources](quota-sources.md)). On Windows a folder can be two projects, one
for Gemini CLI — see [Sessions and projects](sessions.md#how-a-project-is-found).

## Projects

The `projects` and `sessions` sections and the filter bar's Projects row need `tokenPace.attribution` set to
`project` or `session` (see [Sessions and projects](sessions.md)). When they do not show what you expect:

* **The section says** *Project attribution is off (tokenPace.attribution).* — attribution is `none`, the
  default; with it off nothing about projects is read or kept. Set it to `project`: the transcripts are read
  once more, and the table fills when that is done.
* **The projects are shown as `p:8f31c0a4e2b1`.** That is the pseudonym, the default of
  `tokenPace.showProjectNames` since 1.14. Set it to `basename` for the folders' names; the transcripts are read
  once more. A folder whose name has no Latin letter or digit keeps its pseudonym.
* **The names did not come back** after switching `showProjectNames` to `basename` while VS Code was closed. Since
  1.15 that switch is noticed at the next start and the transcripts are read again; a snapshot of 1.14 does not
  record the setting, so across the update to 1.15 *Token Pace: Re-read Token History* reads the names at once.
* **One repository is two projects.** A folder that was renamed or moved is a new project, and a session
  started inside a subfolder or a worktree folder itself — not an agent that merely worked there — is filed by
  Claude Code under that folder's own directory.
* **A project is missing, and `other projects` has grown.** At most 200 projects keep their own row, and a
  project unused for longer than `tokenPace.retentionDays` folds into `other projects`, its figures kept there.

## A question answered after the window closed

A dialog — the offer to fetch quota on the first start, the consent to write the shared quota
cache — stays open until you click, even when the window that asked is closed or reloaded in the
meantime. An answer given then is kept, but that window acts on nothing any more: after **Allow**
on the first-start offer, `tokenPace.quotaSource` stays on `auto`, so set it to `poll` yourself in
the settings to have the quota fetched.
