<!--
SPDX-FileCopyrightText: 2026 Frederik Marx
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Quota sources

Part of the [Token Pace documentation](../README.md#documentation).

`tokenPace.quotaSource` decides whether a fetch of our own may happen at all. It behaves the
same on every platform:

| Value | Behaviour |
|---|---|
| `auto` (default) | Local sources only, **no network access of its own**. If none of them has data, it offers **once** to switch to `poll` |
| `poll` | Fetches directly — but only after you have agreed in the dialog below |
| `cache` | Local sources only, never fetches and never asks |

**A stale reading under `auto` or `cache`.** Neither value fetches, so a reading moves only when Claude Code, its
status line, the cache file or a Codex transcript writes a new one. Once it is older than
`tokenPace.staleAfterMinutes` (default 20) the quota card marks it ⚠ stale and says why beside it — "Token Pace makes
no fetch of its own while tokenPace.quotaSource is “auto”. Source of this figure: claude.json." —, and so do the
tooltip, the Quick Pick and the markdown document (the tooltip in a paragraph after the freshness line, `$(info) …`).
Under `auto` the card has a *Fetch quota now* button, and *Token Pace: Fetch Quota Now* asks whether to fetch from the
provider from now on: *Show what is sent* opens the consent dialog below, and only its *Allow* sets
`tokenPace.quotaSource` to `poll` in your user settings and fetches; once network access is allowed the button reads
*Switch to poll*; *Not now* or Escape changes nothing, and the command then reads the local sources again. The
question follows every *Fetch Quota Now* under `auto` — nothing is remembered —, and after a *Never* in the consent
dialog the command says how to be asked again instead. Under `cache` the command is greyed out in the Command Palette;
reached from the Quick Pick's *Fetch quota now*, it says how to fetch and asks nothing (*Open Settings*). A reading of
our own from a time the setting was `poll` gets no sentence: it names no file or program that holds a figure.

**No reading yet.** While no card of a provider with a quota has a reading — network access not granted yet, the setting
on `cache` without a cache file, quota reading switched off — the dashboard's quota section is one box that says how to
get one. Under the Claude Code view, and under `All` while Claude Code's card waits, it names two ways: fetch the reading
from the provider, which asks for network access first (*Fetch quota now*), or connect the Claude Code status line, which
mirrors the figures Claude Code already has (*Connect the status line*). The status line is a quota source of Claude Code
alone, so under the Codex view the box offers the fetch alone (2.1): *No quota reading yet. You can fetch it from the
provider, which asks for network access first.*, with the one button.

Within that, `tokenPace.claudeQuotaSources` and `tokenPace.codexQuotaSources` list which
sources may be consulted:

| Provider | Sources, in the default order |
|---|---|
| Claude | `cacheFile` → `statusline` → `claudeJson` → `poll` |
| Codex | `cacheFile` → `transcript` → `poll` |

A list without `poll` also means no fetch of Token Pace's own for that provider (2.1.1): even under
`tokenPace.quotaSource: "poll"` nothing is requested for it — not on the interval, not after a reset, not by
*Fetch Quota Now* — and for Codex no standing app-server is started. The Output channel says so once. Since 2.1.2
*Fetch Quota Now* also tells you, in a message with *Open Settings*: *Token Pace makes no fetch of its own while
tokenPace.codexQuotaSources leaves out “poll”. Add “poll” to it to fetch from the provider.* — one message per provider
whose list leaves `poll` out, the setting named.

**Gemini CLI has no quota source.** It writes no quota to disk, and its plans meter requests per day, not
tokens — a figure that is no denominator of a token count. So Token Pace reads none, fetches none and asks
for nothing: Gemini CLI's quota card shows its title, one sentence — *Gemini CLI keeps no quota on this
machine, and its plans count requests, not tokens — Token Pace shows no limit, no reset and no pace for
it.* —, the local estimate of the last five hours while anything was counted in them (*Local estimate —
… Not the provider's window; no limit is known.*) and *Gemini CLI deletes chat recordings after 30 days by
default; usage Token Pace had not read before then is not counted.* No bar, percentage, reset, pace,
forecast or sparkline, no problem and no repair — and no status-bar entry, alert, notification or quota
history sample. The tooltip of the bar's summary entry says the same sentence under Gemini CLI's name when
`summary.scope` sums Gemini CLI, and so do the Quick Pick, the markdown document and the copied summary.

**The freshest source that has data wins.** The configured order only breaks a tie, so a stale
preferred source never hides a current one. Fields are **never merged** across sources: two
readings can belong to two accounts, and a spliced state would be a figure that never existed
anywhere. The data-quality section lists every candidate with its age or its reason for failing
— an absent source is a stated absence, not a gap. It lists them for the providers that have quota sources:
Gemini CLI has none to ask, so no line names it — no *Sources gemini: no source answered* on the page, no *Quota
sources gemini: …* in the Quick Pick and the markdown document —; its card says why it shows no quota.

**Claude Code's `.claude.json`** — of which only `cachedUsageUtilization` is read — is looked for where Claude Code
keeps it (2.1.3): `~/.claude.json` in the home directory while Claude Code's directory is the default `~/.claude`, and
`.claude.json` inside that directory once `CLAUDE_CONFIG_DIR` or `tokenPace.claudeDir` (its first entry) names another
one, as Claude Code's documentation of the `.claude` directory says. Before 2.1.3 Token Pace always read the one in the
home directory, which with a moved directory is not Claude Code's (or not there).

## The cache file

The reading travels, not the credential: whoever holds the access token makes the request, and
everyone else reads the answer from disk. One process asks the provider, any number of widgets
display it, and no secret leaves the process that owns it. During development the writers were
a pair of XFCE panel plugins; a cron job or a shell script does just as well.

The format is a small JSON envelope with the provider's verbatim response inside it, and it is
documented as a contract in [quota-cache-format.md](quota-cache-format.md) —
`schema_version`, `fetched_at` in Unix seconds, `fail_count`, `blocked_until`, `writer`, `body`,
`providers_error`. An absent or unparsable file is *absence*, not zero: Token Pace shows `–`
with the fail count, never `0 %`. A `blocked_until` in the future is reported as a paused state
(`$(clock) CC paused`, with the writer's own *poller paused until …* on the tooltip's *Reported*
line) rather than dressing the old number up as current.

## Consent for our own fetch

Fetching uses Claude Code's access token, so it never starts unasked. The first time it would
happen, a modal dialog names, in concrete terms:

* the interval you have actually configured (not a hard-coded “every 30 minutes”),
* `GET https://api.anthropic.com/api/oauth/usage` and every place Claude Code's access token is read
  from on your platform (1.12) — `CLAUDE_CODE_OAUTH_TOKEN`, on macOS the Keychain item
  `Claude Code-credentials`, `~/.claude/.credentials.json`, on Linux the Secret Service through
  `secret-tool` — in the order they are asked ([Credentials](#what-the-fetch-does), below),
* that the request identifies itself as the Claude Code client, and why,
* that for Codex the local `codex app-server` is started — in the default mode kept running while this
  window fetches ([The Codex app-server](#the-codex-app-server)) — and nothing of ours leaves the machine,
* that the endpoint is undocumented, carries no stability promise, and may change or disappear
  — after which Token Pace shows no quota figures rather than guessing any,
* that the token is only read, never refreshed, never logged, never in an error message or in
  the diagnostics, and never sent anywhere else.

Only **Allow** enables it; **Never** is remembered; closing the dialog leaves the question open.
The answer is stored per machine and is never synced. **Token Pace: Reset Network Access
Decision** puts the question back.

## What the fetch does

* **Claude** — `GET https://api.anthropic.com/api/oauth/usage`, header
  `anthropic-beta: oauth-2025-04-20`, 20-second timeout. The URL is hard-coded and not
  configurable.
* **Codex** — `codex app-server --stdio` is started and asked for `account/rateLimits/read` over
  JSON-RPC. The executable is looked up via `tokenPace.codexBinary`, then `CODEX_CLI_PATH`, then
  `PATH` — since 2.1.3 its absolute directories only, as for `claude.exe`: a relative entry such as `.` let the
  folder VS Code was started in choose the `codex` that runs —, and finally inside the binary bundled with the
  official IDE extension. By default it is
  started once and kept running, and every fetch asks it over that one connection
  ([The Codex app-server](#the-codex-app-server)).

**User agent.** `tokenPace.userAgent: claudeCode` (default) sends the same string Claude Code
itself sends, `claude-code/<version>`. The version comes from three sources, in this order:

1. what `claude --version` prints, asked once per session;
2. where that gives none — on Windows with only the npm `claude.cmd` on the `PATH` — the version
   the newest Claude Code session on this machine wrote into its transcript (`version`, three
   numbers, of the main session with the latest reply; an agent's transcript is not asked). It is
   asked again at every fetch, because the first fetch can come before the transcripts are read;
3. where neither is known, a fixed version.

On Windows, `claude --version` is started only from a `claude.exe` found in a directory of the
`PATH`: each absolute directory among its first 64 entries is checked for that one file's
existence — nothing is read from it — and the file is started by its full path, without a shell.
The npm shim `claude.cmd`, a `.bat` and a `.ps1` are never started, and neither the current
directory nor a relative `PATH` entry is searched. The log names the source once, and again only
when it changes: `claude: user agent version 2.1.281 (from claude --version)`,
`(from the newest transcript)` or `(fallback)`. Nothing else of any transcript reaches the
request.

`honest` sends `token-pace/<version>` instead, and none of the above. **Warning:** the honest
agent lands in an aggressively rate-limited bucket and can expect `429 Too Many Requests` within a
few fetches, after which Token Pace backs off for up to two hours and no new figure arrives: the
older reading stays, and beside it the card, the tooltip and — once it is stale — the entry say that
the last attempt failed and when the next one is (below). The endpoint is undocumented; this is an
observation from the field, not a documented rule.

**Credentials.** The token is looked for in an order that depends on the platform (1.12):

| Platform | Order |
|---|---|
| macOS | `CLAUDE_CODE_OAUTH_TOKEN` → the Keychain item `Claude Code-credentials` → `~/.claude/.credentials.json` |
| Linux | `CLAUDE_CODE_OAUTH_TOKEN` → `~/.claude/.credentials.json` → the Secret Service through `secret-tool lookup` |
| Windows | `CLAUDE_CODE_OAUTH_TOKEN` → `~/.claude/.credentials.json` |

On macOS Claude Code keeps its credentials in the Keychain, so a `.credentials.json` there is a
leftover of another setup and may hold another account's token that has not expired yet — reading it
first would fetch the wrong account's quota. The file's folder follows
`CLAUDE_SECURESTORAGE_CONFIG_DIR` and `CLAUDE_CONFIG_DIR`; the Keychain item's name gets `-` and eight
hex digits of a hash of `CLAUDE_CONFIG_DIR` appended when that variable is set. The Keychain and the
Secret Service are asked only with `tokenPace.credentials.keychain` on, which it is by default. An
expired token found early does not end the search; only when every source is exhausted is the expiry
reported. Of the credentials document —
~/.claude/.credentials.json or the Keychain item Claude Code-credentials, the same JSON in both —
only `claudeAiOauth`, its `accessToken` and its `expiresAt` are read ([Privacy](privacy.md)). The token is read, used once and dropped. It is **never refreshed**:
rotating it from here would invalidate Claude Code's own session, so when it has expired the
extension says so and waits for Claude Code to renew it during normal use.

**The Keychain on macOS** is read only after you allowed it. The network dialog names the item, and
its *Allow* covers both; if you allowed fetching before 1.12, *Fetch Quota Now* asks once more —
*Allow*, *Never* (the Keychain is skipped for good; the variable and the file still count) or Escape
(asked again at the next *Fetch Quota Now*). macOS itself may then ask whether `security` may use
the item: choose *Always Allow* — with *Allow* alone it asks at every read, and Token Pace then
reads the Keychain only when you fetch by hand. Because that question may appear, the first Keychain
read in a VS Code window happens only at a fetch you started (*Fetch Quota Now*, or the *Allow* of a
consent dialog). Fetches in the background — the interval, a reset's re-poll, the sign-in watchers,
a window taking over the lease — read the Keychain only after such a read brought the token within a
second, so no dialog stood in the way; a read that took longer, failed or timed out holds them back
until the next fetch by hand. A fetch by hand waits up to 30 seconds for the Keychain's answer —
time to answer macOS's question —; a read in the background, and Linux's `secret-tool`, 5 seconds. A
background fetch that skipped the Keychain and found no token in the variable or the file says so in
the tooltip and on the card: *No token without the macOS Keychain, which is read in the background
only after you fetched by hand — run "Token Pace: Fetch Quota Now"*. The log names each step without
a value: `claude: token from the Keychain`, `claude: the Keychain was not read (background, gate
closed)`, `claude: Keychain read took 1840 ms — background reads wait for the next fetch by hand`.
*Copy Diagnostics* carries the line `credentials — source keychain · keychain allowed`: the source
is `env`, `keychain`, `file`, `secretTool`, `none` (no token found) or `–` (no fetch yet), the
Keychain `off` (the setting), `notDarwin`, `unasked`, `denied`, `gateClosed` (only a fetch by hand
reads it now — also before the first one in this window) or `allowed`.

**Sign-in and sign-out** are noticed within seconds, without reloading the window. The credentials
file's folder is watched and the file compared by size and mtime, because the content is a secret
and is not even hashed. On macOS, with the Keychain allowed, the folder `~/Library/Keychains` is
watched too: on a change of a `login.keychain` file, `security find-generic-password -s <item>` —
without `-w` and without `-g` — prints the item's attributes, not its secret, and of them only the
modification date `mdat` is kept and compared. A change of either starts a background fetch (above),
so a sign-in brings the new figures where the Keychain may be read, and a sign-out ends in *no token*
at once. The Secret Service on Linux has no such cheap probe: there the next fetch notices. Both
watchers run in the window that fetches, in `quotaSource: poll` after consent, and stop when that
ends.

> **The macOS Keychain path is untested on macOS by the author.** It was built on Linux and tested
> against a stand-in `security`: the item name (`Claude Code-credentials`, with the hash of
> `CLAUDE_CONFIG_DIR` appended when that variable is set — since 2.1.3 also when only the Claude Code
> extension's `claudeCode.environmentVariables` sets it), the exit code of a missing item, that
> reading an item's attributes raises no dialog, and how long a quiet read takes against one a
> dialog was answered for are Apple's and Claude Code's facts, not verified here. One consequence of the
> gate, as built: until a fetch by hand has read the Keychain in a window — and again after a slow read, as
> after *Allow* instead of *Always Allow* — a fetch in the background skips the Keychain and takes the token of
> `~/.claude/.credentials.json` if that file holds a current one, which on a Mac may be another setup's leftover
> of another account: a fetch by hand may then show one account's quota and a fetch in the background another.
> The Linux `secret-tool` lookup has not been independently verified against every Claude Code build either.
> A missing helper is not treated as an error.

**Errors** never quote the exception. They are classified into named states — `timeout`,
`TLS error — possibly a proxy intercepting TLS`, `network error`, `proxy requires
authentication (HTTP 407)`, `401` (sign in again), `403` (may mean a Team or Enterprise account
without a usage endpoint; token counts keep working), `429`/`5xx` (back off) — and each state
names its own repair step in the status bar and the tooltip. Backoff grows with jitter: from
10 min up to 2 h on rate limits and server errors (a longer `Retry-After` header wins, up to 6 h since 2.1.1; since 2.1.3
a shorter one does not shorten the backoff), from 1 min up
to 30 min on network errors. A permanent cause — missing credentials, no `codex` executable — is
not retried every minute. **Token Pace: Fetch Quota Now** forces an immediate attempt; pressed again while that
attempt is under way, it is answered by it (since 2.1.3 — the second press sent one more request 30 seconds later, past
the interval and past a `Retry-After`). Pressed while a scheduled fetch is under way, it still makes its own attempt
next, which may open the macOS Keychain the scheduled one passed by.

A failed attempt does not wipe the reading in hand: the older figure stays, and a transient failure
of our own fetch is said beside it — `Last attempt at 14:20 failed: HTTP 429 — backing off before the
next attempt · next attempt in 1h12m` under the dashboard card's header, in the tooltip, the markdown
view, the Quick Pick and *Copy Usage Summary*, and as ` · $(clock) retry 1h12m` after the age of a
stale status-bar entry. Transient means the cause passes by itself and another attempt is scheduled
after a backoff: a `429` or a server error, a network error (timeout, DNS, TLS, proxy), an unclassified
status or error. A permanent cause — missing, expired or rejected credentials, a refused endpoint
(`403`), no `codex` executable, an answer without windows — is not said beside a reading: nothing
changes until you act, the reading stands, and the cause shows where no reading exists (the status
bar's `$(key) CC no token`, `$(circle-slash) CDX no codex` and the rest of
[status-bar-states.md](status-bar-states.md)). The sentence is said only while Token Pace may fetch
itself (`quotaSource: poll`, consent given, this window holding the lease), and only while the failure
is newer than the reading shown — a newer reading from another source answers the question the failure
left open. A next attempt whose time has passed reads `due`, never `reset due`. The time and the reason
of the last failed attempt are kept in the extension's own `quota.json`, so a restart during a backoff
still says why the figure is old. That entry holds the time, the kind of failure and the fetch's own
words (a fixed phrase with at most an HTTP status, or the Codex app-server's error string) — never a
token, a header or an exception's text —; it is kept for a permanent cause too (only the display leaves
that out), and it goes with the next successful fetch and with *Clear Stored Data…*. *Copy Diagnostics*
names its kind and its time per provider, never its words.

Even where fetching is enabled it is skipped while another source has a reading younger than the
interval — a fresh number from somebody else answers the same question for free. Nothing is then
called due or waiting for focus: the next attempt is not before that reading turns older than the
interval, and that is the time the views give for it.

## Reset re-poll

The moment a window turns over is the most important one for a pace tool, and the least likely
to be caught by a 30-minute interval. So for every window with a stated reset, one extra fetch
is scheduled just after it — five seconds past the announced time plus up to ten seconds of
jitter, once per (window, reset time), and only while the reading in hand is genuinely older
than the reset. Until that reading arrives the window reads `reset due`; the gauge is never
zeroed by us.

## Several windows open

`tokenPace.leaderElection` (on by default) lets one VS Code window do the reading and fetching while
the others follow its files, so several windows do not hammer the same rate-limit bucket or fight
over the stored history. The lease is an advisory file in `globalStorage` holding a pid, a random id
and an expiry. The expiry is its heartbeat: the leading window renews the lease every thirty seconds
for ninety seconds ahead, and every other window checks it every thirty seconds and takes it over
once its expiry has passed or its window's process is gone. A window that crashed gives the lease up
at once — another window takes it at its next check, within thirty seconds —; one that hangs holds it
until ninety seconds after its last renewal, and another window takes it at its next check after that,
within thirty seconds more. The governing rule is **in doubt, poll yourself**:
an unreadable or stale lease looks acquirable, because a window that wrongly believes it leads costs
one extra request, while a window that wrongly believes it follows shows stale figures forever. A
follower says so in the tooltip and still fetches on an explicit *Fetch Quota Now*. The leading window keeps the token
snapshot, the quota cache and the quota history in memory and writes them again, so since 2.1.2 *Clear Stored Data…* in a
following window deletes those three only after it has taken the lease over, as *Fetch Quota Now* does; while another
window leads they stay, and a message names them and says to run the command in that window. What else you picked is
deleted.

**Focus gating.** With `tokenPace.pollOnlyWhenFocused` (default on) a window that has been in
the background for more than ten minutes stops its scheduled fetches; regaining focus after that
runs one freshness check, which is also what catches a machine coming back from standby. A
manual fetch always runs. A scheduled attempt that falls due meanwhile says so instead of waiting
in silence: the retry state reads `retry waiting for focus`, the tooltip `$(clock) next attempt
waiting for focus`, the markdown's freshness row `next refresh waiting for focus`, and the log says
once per hold `claude: a due fetch waits for this window to be focused (tokenPace.pollOnlyWhenFocused)`.
That is said only of an attempt that would be made — a fresh reading from the status line or a cache
file answers the fetch, and a background window showing one holds nothing back.

## The Codex app-server

With `tokenPace.codexAppServer.mode: persistent` — the default since 1.12 — Token Pace keeps one
`codex app-server --stdio` running instead of starting one for every fetch. It starts only where a
fetch of our own may run: `quotaSource: poll`, after the consent, in the window that holds the lease,
and when the executable is found. One child serves the whole editor — the rate limits are the
account's, and the other windows show what the fetching window writes. A window that follows keeps no child; with
`tokenPace.leaderElection: false` every window fetches and keeps its own.

* **The session.** Token Pace sends `initialize` and `initialized`, waits for the answer to
  `initialize`, and only then asks. Three methods are sent and nothing else: `initialize`,
  `initialized` and `account/rateLimits/read`. Nothing of the answer to `initialize` is kept, the
  child's error output is never read, and no line of its output reaches the log.
* **Reads over the connection.** Every scheduled fetch, *Fetch Quota Now* and a first reading after
  each start ask `account/rateLimits/read` over that connection — the question the one-shot child is
  asked, read the same way. A fetch due while the child is starting waits for it; one due while it
  is restarting starts one child of its own, once — so for at most the 20 seconds such a question may take, that
  child can run beside the restarted standing one: never two children for one read. The fetches follow
  `tokenPace.pollOnlyWhenFocused` as before.
* **Pushes, where Codex sends them.** An `account/rateLimits/updated` push is taken as a reading and
  moves the next scheduled fetch a whole interval on, so while pushes keep coming no fetch is made.
  Pushes are taken whatever the focus. Whether Codex sends them without being asked is not
  documented; without them the interval fetch delivers as before. A push carries one limit's windows,
  `{ "rateLimits": { "limitId": "codex", "primary": …, "secondary": null, … } }` — a sparse update, which Codex asks
  its clients to merge into the last reading: since 2.1.3 the pushed windows replace the ones they update, and every
  other window of the last reading (another limit's, a slot the push left out), its credits and its plan stay. Until
  2.1.3 such a push was ignored as *no usable rate limits*, because only the fetch's shape was read.
* **Restarts.** A child that exits, refuses `initialize` or leaves a question unanswered for 20
  seconds is ended and started again after 5 seconds, the wait doubling up to 5 minutes. After five
  restarts within an hour it is not restarted: each fetch then starts a child of its own, as in
  `oneShot`, until the oldest of the five is an hour old — then the next check, within 30 seconds,
  starts the standing child again.
* **The ends.** The child is ended with `SIGKILL` when VS Code closes or the window is closed or
  reloaded, when another window takes over fetching, when fetching is switched off — `quotaSource`
  no longer `poll`, or *Reset Network Access Decision* — and when the mode or `tokenPace.codexBinary`
  changes. Only an extension host killed outright runs no exit handler: the child's input then
  closes, which a stdio server answers by ending — whether `codex app-server` does was not tested.

*Copy Diagnostics* says which mode is live, in one line:
`codex connection — mode persistent · state ready · restarts 0 in the last hour · pushes 3 · last push 42 s ago`.
The states are `off` (no child: `oneShot`, fetching not allowed here, or no executable), `starting`,
`ready`, `restarting`, `budgetSpent` (restarted too often — each fetch starts its own child until the
hour has passed) and `follower` (another window keeps the child). The log says
`codex: app-server ready`, `codex: app-server exited — restart in 10 s` and
`codex: quota fetched over the connection`.

`oneShot` starts one child per fetch and ends it once it has answered — no long-running process.
A consent given before 1.12 stays valid: keeping the child running sends nothing anywhere.

The standing connection was tested against a stand-in app-server, not against a signed-in Codex, by
the author.

## Writing the cache file (opt-in)

`tokenPace.writeQuotaCache` writes each successful fetch of our own back to the cache file in the
documented format, so a panel widget, a shell prompt and this extension share one request instead of
three. This is one of exactly **two** writes Token Pace can make outside its own storage: it is off
by default, enabling it asks for its own separate consent that names the file, an existing file with
a newer `fetched_at` is never overwritten, and the write is atomic (temp file plus rename). In the
default `persistent` mode each rate-limit update the app-server pushes is written the same way — the
provider's answer verbatim, as for a fetch. A push of one limit's windows alone, the shape Codex sends (2.1.3), is not
a whole answer and is not written; the next fetch writes the file.

## Claude status-line bridge (opt-in)

**Token Pace: Connect Claude Status Line…** copies a small script into the extension's storage,
`<globalStorage>/statusline-bridge.js`, and registers it as Claude Code's `statusLine.command`.
Claude Code then pipes its status JSON — rate limits, context window, prompt cache, running cost —
into that script on every refresh; the script writes the fields Token Pace reads of it to
`<globalStorage>/statusline-mirror.json` and prints a status line. That mirror is the only
official, network-free source for the Claude quota percentages. Which fields those are — among
them, since 1.8, `session_id`, which tells one session's prompt cache from another's, and the
prompt cache's `recache_tokens_if_cold` — is listed in [Prompt cache](prompt-cache.md#what-is-read)
and [Privacy](privacy.md); everything else of the JSON never reaches the file (1.3 to 1.7 mirrored
it whole, and 1.8 narrows such a mirror on its first activation).

**The context share** (2.1.3). The `context` entry, its tooltip and the dashboard's context card show the session's
input tokens — `total_input_tokens` — as a share of the window, `context_window_size`, as Claude Code's status-line
documentation says to track the full window; the token figure beside it is input and output. The payload's own
`used_percentage` is no longer read (and no longer kept in the mirror): since Claude Code 2.1.336 it is the share of
the auto-compact window — 400K by default on a model with a 1M window —, so printed beside the full window it said
75 % of a window 30 % full. A payload without an input figure or a window size shows the tokens without a share.

**Where the script lives.** The command names the copy in the extension's storage, not the script
inside the extension's own folder: that folder carries the version in its name, and every update
replaces it — a command naming it would run a script that is gone. An install of 1.3 to 1.7 named
that folder. On its first activation in a trusted window 1.8 moves such a command to the copy:
only the `statusLine.command` string changes — the same node, the same mirror, the same chained
command, and the rest of `settings.json` as it was —, a backup of the original bytes is written first, and only while the slot still holds the
command Token Pace recorded; the Token Pace log says so. Every activation replaces the copy with the
shipped script when the two differ, so an update reaches a status line connected before it. The
state reads *installed* only while the script the command names exists — and, since 2.1.3, the `node` it names:
the command pins the path `which node` (`where node` on Windows) gave at *Connect*, and after an nvm, fnm or volta
switch removed that node Claude Code could start neither the bridge nor the status line it chains, while the
dashboard and *Copy Diagnostics* still said *installed*. On activation in a trusted window such a command gets the
`node` on the `PATH` now — the same consented write as the move above, with its backup, only the node's path in
`statusLine.command` changed; the Token Pace log says so. Without a `node` on the `PATH` nothing is written and the
state reads not installed. Connecting again over
such an old command moves it instead of chaining it as the previous status line. What 1.8 does not
move is a Token Pace command it has no record of — one another VS Code profile installed, with its
own storage: *Connect* in this profile treats it as any other status-line command — kept and chained,
or replaced, as you choose —, as before; disconnect it in the profile that installed it first.

This is the second and last write outside the extension's storage, and the riskiest thing the
extension can do, because it edits a file that belongs to another program. The rules are narrow:

* A `settings.json` that does not parse is **never** written to — not repaired, not reformatted,
  not touched.
* *Connect* reads the file again after you answered its consent dialog, and the change and the backup are made from
  that reading (since 2.1.3): an edit made while the dialog was open — Claude Code's `/model` or `/config`, another
  editor — is kept. Until 2.1.3 the reading of before the dialog was written back, and such an edit was lost.
* A backup of the original bytes is written first, next to it, as
  `settings.json.token-pace-backup-<timestamp>`. Since 2.1.3 it is readable by you alone (mode 0600 on macOS and
  Linux) — it is a whole copy of the file, the keys of an `env` block included —, and only the newest one is kept: a
  connect or a move that writes one removes the older backups of that file. `settings.json` itself keeps its own
  permissions when it is rewritten (one Token Pace creates is 0600); until 2.1.3 a rewrite left it readable by every
  local user.
* An existing status-line command is preserved by chaining: it is called by the script with the
  same input and its output is passed through unchanged. Extra keys of the entry (`padding` and
  the like) are carried over. Since 2.1.2 the command Token Pace writes carries it in base64 —
  `… -- --b64 <base64>`, letters, digits, `+`, `/` and `=` only, which no shell changes —, and the three paths
  in single quotes on macOS and Linux (double quotes on Windows), so a `$` or a backtick in a path stays as it
  is. Until 2.1.2 the chained command was one quoted argument, and on Windows it reached the script with a
  caret before every `&`, `|`, `<`, `>` and `^`, so a pipe or a `&&` chain of it did not work. A status line
  connected before 2.1.2 keeps its command in `settings.json`: the updated script, which every start puts in
  place, reads that older form and on Windows takes the carets off again; *Disconnect* and *Connect* write the
  new form. The script hands the chained command to `/bin/sh -c` on macOS and Linux and, on Windows, to
  `cmd.exe /d /s /c "<command>"` exactly as Node's own `shell` option does (and, as Node does, to `<shell> -c
  <command>` when `ComSpec` names a shell other than `cmd.exe`) — before 2.1.2 the command was passed
  there with every `"` escaped in a way `cmd.exe` does not undo, so a command with a quoted path
  (`"C:\Program Files\…"`) did not run; the updated script fixes that for every connected status line from the
  next start of VS Code, without connecting again.
* **Token Pace: Disconnect Claude Status Line** restores the previous entry exactly — but only
  while the installed command is still the one we wrote. If something else has taken the slot
  since, it refuses rather than overwrite a third party's configuration.
* `settings.local.json` and managed settings can shadow the whole thing. Claude Code merges them
  over the user settings, so an install can be technically successful and have no effect at all;
  that is reported as `configuration-shadowed` — in the connect message and in *Copy Diagnostics* —
  rather than silently ignored. The files checked are the `settings.local.json` beside the user
  settings and the managed settings; a project's own `.claude/settings.json` is not. Since 2.1.3
  the files are read again only when one of them, the script or the node the command names changed (inode, size,
  modification time), not at every refresh of the dashboard.
* The script never sends anything anywhere, never logs the piped JSON, and every failure path
  still passes stdin through and exits 0 — it must never break somebody's status line.
* It is **not** removed when the extension is uninstalled. Disconnect first if you plan to
  remove Token Pace: uninstalling deletes the extension's storage, the script's copy with it, and
  a status line still connected would then start a script that is gone.
* Both writes are disabled in Restricted Mode, and so is the third opt-in, the
  [keep-warm line](prompt-cache.md#keep-warm-in-a-terminal-opt-in), which writes no file.

> The field names of the piped payload (`rate_limits.five_hour.used_percentage`,
> `context_window`, `prompt_cache`, `cost.total_cost_usd`, …) are read defensively in both
> snake_case and camelCase and have not been independently verified against every Claude Code
> version. A block that is absent is an absent figure, never a zero.

## Extra usage

Usage bought on top of the plan is tracked separately and never folded into the plan
windows — they are different pots and adding them would misstate both. Anthropic reports a
monthly allowance under `extra_usage` (the amount arrives in minor units with a
`decimal_places` shift, so `1240` is $12.40, not $1,240); OpenAI reports a prepaid balance
under `rateLimits.credits`.

A disabled allowance is stated as `off (never enabled)` — or with whatever reason the provider
gives — rather than drawn as a 0 % bar, which would read like headroom that is not there. Where
an allowance is active it gets its own blue bar:

```
Extra usage    $12.40 of $50.00 · 25 %
Extra usage    $50.00 of $50.00 · 100 % · spend limit reached
Extra usage    42 credits left
Extra usage    unlimited
```
