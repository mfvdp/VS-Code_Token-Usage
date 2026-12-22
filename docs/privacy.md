<!--
SPDX-FileCopyrightText: 2026 Frederik Marx
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Privacy

Part of the [Token Pace documentation](../README.md#documentation).

Only these are read: `~/.claude/projects/` (plus `~/.config/claude/projects/`, where some Claude
Code builds keep it), `~/.codex/sessions/` and `~/.codex/archived_sessions/`, since 2.0 Gemini CLI's chat recordings
below `~/.gemini/tmp/` (below), the two quota cache
files, the `cachedUsageUtilization` object in `~/.claude.json` (since 2.1.3 in the `.claude.json` inside Claude Code's
directory when `CLAUDE_CONFIG_DIR` or `tokenPace.claudeDir` names another, as Claude Code keeps it there), of VS Code's
settings the Claude Code extension's `claudeCode.environmentVariables` — only the value of its `CLAUDE_CONFIG_DIR`
entry, since 2.1.3 —, the extension's own status-line
mirror `statusline-mirror.json` inside its `globalStorage` (below) and the agent hook's mirror
`agent-hook.jsonl` beside it —
whenever that file exists: only the hook script you install writes it, and a line older than 30
minutes no longer counts —, its own translation file for the language you chose
(`l10n/bundle.l10n.<language>.json` inside the extension's folder — one of the twenty-eight translation files it
ships, with the translations of its own texts and nothing of yours; read at activation and when `tokenPace.language`
changes, its name built only from the list of shipped languages, never from the setting's text; English
reads none), Claude Code's `settings.json`, its `settings.local.json`
and the platform's managed-settings file (to report whether the status-line bridge is installed
and whether something shadows it) and — only in `quotaSource: poll`, only after consent —
`~/.claude/.credentials.json` or, on macOS, the Keychain item that holds the same document, for the
access token that the poll sends to `https://api.anthropic.com/api/oauth/usage` and nowhere else
(the next paragraphs). To find the `codex` executable for the Codex fetch you allowed, the names in
`~/.vscode/extensions/` and `~/.vscode-server/extensions/` are listed, and of each `openai.chatgpt*` folder there
the names in its `bin` folder; each candidate (those, `tokenPace.codexBinary`, `CODEX_CLI_PATH` and the absolute
directories of `PATH`) is only checked for being an executable file — none of these files is read.

**The access token.** Claude Code's access token is taken from the first place that holds a current
one, in an order that depends on the platform (1.12): on **macOS** the variable
`CLAUDE_CODE_OAUTH_TOKEN`, then the Keychain item `Claude Code-credentials` (with `-` and eight hex
digits of a hash of `CLAUDE_CONFIG_DIR` appended when that variable is set — VS Code's own, else, since
2.1.3, the one the Claude Code extension's `claudeCode.environmentVariables` starts Claude Code with, as it is written
there), then
`~/.claude/.credentials.json`; on **Linux** the variable, the file, then the Secret Service through
`secret-tool`; on **Windows** the variable and the file. The Keychain and the Secret Service are
asked only with `tokenPace.credentials.keychain` on (the default), and nothing at all is read before
`quotaSource: poll` and your consent. Since 1.15 *Fetch Quota Now* under `auto` asks whether to fetch from now on;
its *Show what is sent* opens the same consent dialog, and only that dialog's *Allow* writes `poll` into your user
settings — the question reads nothing and fetches nothing by itself.

On macOS the Keychain has a consent of its own: the network dialog names the item, and its *Allow*
answers for both; a reader who allowed fetching before 1.12 is asked once more, inside *Fetch Quota
Now* — never unprompted. The answer is kept per machine under `networkConsentKeychain`, never synced,
and *Reset Network Access Decision* and *Clear Stored Data…* (Consent decisions) delete it with the
network consent. Because macOS may ask whether `security` may use the item, a window reads the
Keychain first only when you fetch by hand; its fetches in the background — the interval, a reset's
re-poll, the sign-in watcher, a window taking over the lease — read it only after such a read
brought the token within a second (no dialog stood in the way), and a slower, failed or timed-out
read holds them back until the next fetch by hand.

Of the credentials document — ~/.claude/.credentials.json or the Keychain item Claude Code-credentials
(the same JSON in both places, and in the Secret Service's entry too) — only `claudeAiOauth`, of it
the `accessToken` and its `expiresAt` are read: never `refreshToken`, `scopes`, `subscriptionType` or
any other field — the read contract below holds the parser to those three. A document without `claudeAiOauth` is read
for the same two fields at its top level, and an entry that is no JSON but a single word of at least 20 letters,
digits, dots, dashes or underscores — what a hand-made Keychain or Secret Service entry usually holds — is taken as
the token itself, without an expiry. The helpers are
`security find-generic-password -s <item> -w` and `secret-tool lookup service Claude Code-credentials`,
started without a shell; their output is parsed and dropped. The token is used for the one request
and dropped — never refreshed, never written anywhere, not to the Keychain, the Secret Service or the
file either, never in a log line, an error message, the diagnostics, an export, the dashboard or
`quota.json`.

To notice a sign-in or a sign-out without a reload, the credentials file is compared by its size and
mtime (its folder is watched), and on macOS the Keychain item by its modification date: the folder
`~/Library/Keychains` is watched by name, and on a change of a `login.keychain` file
`security find-generic-password -s <item>` — without `-w` and without `-g` — prints the item's
attributes, not its secret; of them only `mdat` is kept, never the account name (`acct`), the service
or the keychain's path. Neither watcher reads the token. *Copy Diagnostics* says where the last token
came from by a name (`credentials — source keychain · keychain allowed`), never the token. The macOS
path is untested on macOS by the author ([Quota sources](quota-sources.md#what-the-fetch-does)).

Inside `~/.claude/projects/` three files beside the agent transcripts are read for the
[Agents](agents.md) section: the `agent-<id>.meta.json` next to each agent transcript, for five
fields — `agentType`, `model`, `spawnDepth`, `toolUseId` and `parentAgentId` (the id of the agent
that spawned it), never its `description`, its `prompt`, its `workflowPhase` or its
`worktreePath`, and only from a regular file of at most 64 KB — and a workflow run's `journal.jsonl`,
for the `type` (`started`, `result`, `failed` or `launched`), the `key` and the `agentId` at the
head of each line, never its `result`, its `label` or its `phase`. The `key` of a journal line is compared with the other lines of the same
journal, to tell a step that was started again from a new one, and is never kept, shown or
exported: it lives in memory only, and what the tree keeps of it is the step's ordinal. The third
is Claude Code's own record of a workflow run, `<session>/workflows/wf_<id>.json` beside the
session's `subagents/` directory, for seven top-level fields — `status`, `startTime`,
`durationMs`, `agentCount`, `totalTokens`, `totalToolCalls` and `defaultModel` —, taken by a
key-picker that walks the file's bytes and decodes nothing else of it: never the run's `script`,
its `args`, its `logs`, its `phases`, its `workflowProgress`, its `result` or its `summary`, which
never become a string at all; only from a regular file of at most 4 MB, never through a link, and
again only when its size or modification time changed. The seven are shown in the run's details as
Claude Code's own figures, never added to a total, and kept with the run for seven days; the exports
carry none of them. To catch agent files the recursive file watcher can miss (on Linux
it does), the `subagents/` directories of the active sessions and the workflow directories
inside them are also listed every five seconds while an agent runs or a Claude Code session is
active, on every platform; the listing follows no link.

`~/.claude/ide/*.lock` (which holds an `authToken` in clear text),
`~/.claude/sessions/*.key` and the `oauthAccount` block of `~/.claude.json` are **never** touched;
symlinks are not followed while scanning; the walk is confined to `projects/` and `sessions/`.

Transcript contents — prompts, responses, tool arguments and tool results — are never stored,
logged, exported or displayed. What is read out of a message body is named here — names,
identifiers and counts, never content:

* the **name** of a tool call, with the day, the model and how often it ran: that is what the
  `tools` section and the `tools[]` of the export are made of, and it is names and counts, never
  a path, an argument or an output;
* for the agent tree, of the `tool_use` blocks of a reply the `type`, the `name` and the `id`:
  from an `Agent` (or `Task`) tool call its `id` and three fields of its `input` —
  `subagent_type`, `model` and `run_in_background`: the agent's type, its model alias and
  whether it runs in the background; from the tool result that answers it `agentId`, `status` —
  one of `completed`, `failed`, `error`, `timeout`, `killed`, `cancelled`, `stopped` and
  `async_launched`, any other ignored —, `totalTokens`, `totalDurationMs` and `totalToolUseCount`; from a `Workflow` tool call its `id`,
  and from the result that answers it the `runId` and the `status` — the call's input, which
  holds the workflow's `script`, is never read; from a queued task notification the
  `<tool-use-id>` and `<status>` tags, the status one of the same seven words of an end. Never the `description`, the `prompt`, the `summary`, the
  `output-file`, the `content` or the `result`, never a workflow's `script`, `scriptPath` or
  `transcriptDir`, and never a working directory. Of an agent's transcript the `name` of its last
  tool call is kept too, with the time of its line — what the tree names when the agent went
  quiet after it ("after a Bash call") — never the call's `input`; and of each of its replies the
  top-level `effort` the line was written at, one of five words (`low`, `medium`, `high`, `xhigh`,
  `max`) — never an `effort` nested inside a tool call's input, never an error line's
  `perTurnEffort`, and not from a main session's lines. Each of these
  values is an identifier or a number, and an identifier is held to a small alphabet and length
  on the way in — one that does not fit is dropped, not trimmed. The agent tables keep them for
  seven days in the token snapshot. The CSV and JSON exports carry of each agent only what the
  Agents section shows of it — its ids, its type, model and effort, its state, its counts and
  times, who launched it and the parent's three totals ([Export and diagnostics](export.md)),
  never a path, its last tool call or a rejected request, each identifier checked against its alphabet
  once more on the way out; the diagnostics report carries none of them, and of them the log only
  ever gets counts;
* for the agent tree too, of an API error line in an agent's transcript — the line Claude Code
  writes in place of a reply when the API rejected a request — the HTTP status `apiErrorStatus`,
  the `error` kind and, of its `quotaLimits` block, the `rateLimitType`: which limit refused the
  request. Each is held to the values Claude Code writes (a status from 100 to 599, six error
  kinds, four limits), and the agent's record keeps the last one with its time. Never the line's
  `message`, which holds the error's text, never its `errorDetails`, its `apiError` or its
  `requestId`, and nothing else of `quotaLimits` — not its reset time, its overage state or its
  upgrade offers. A main session's error lines are not read for it at all;
* for the agent tree too, metadata that is no content. In an agent's transcript: the number of
  tool results marked `is_error`, counted on the raw line by the unescaped literal
  `"is_error":true` — wherever the key appears in a Claude line; the line is not parsed for it,
  only the count is taken, and the result itself is never read —, and of a reply's `diagnostics` the `cache_miss_reason`: its
  `type`, one of six reasons, and the `cache_missed_input_tokens` it states, nothing else of the
  diagnostics. In an agent's and a session's transcript: the top-level `version` of a reply (the
  Claude Code version that wrote it, three numbers), the `permissionMode`, matched on the raw line
  wherever the key appears in a Claude line; only the value of the closed enum is taken
  (`default`, `acceptEdits`, `bypassPermissions`, `plan` or `auto`) — Claude Code writes it on the
  line that holds a prompt, and that line is never parsed for it —, and of a compaction's line (a
  `system` line whose `subtype` is `compact_boundary`) its `compactMetadata`'s `trigger` (`manual`
  or `auto`), `preTokens` and `postTokens`. Never the `isCompactSummary` line that holds the
  compaction's summary — it is not parsed at all —, never the compaction's `preservedSegment`, its
  `preservedMessages` or its `preCompactDiscoveredTools`. Each value is held to the values Claude
  Code writes, and the records keep counts, the last version and mode, and the last compaction
  with its time; the exports carry of them only the count of an agent's tool errors;
* for the [prompt-cache estimate](prompt-cache.md#how-the-estimate-is-made) (1.8), of a main
  session's newest reply that used the prompt cache its time, the kind of cache it wrote (5 minutes
  or 1 hour), its size in tokens and its model — from what the token count reads of every reply
  anyway: `usage.input_tokens`, `usage.cache_creation_input_tokens`,
  `usage.cache_creation.ephemeral_1h_input_tokens`, `usage.cache_read_input_tokens`,
  `usage.output_tokens`, `message.model` (held to the alphabet the agent tables use, at most 64
  characters) and the line's `timestamp` —, and with it that reply's `stop_reason`, kept only as one
  of `end_turn`, `tool_use`, `max_tokens`, `stop_sequence`, `pause_turn` and `refusal` (any other
  value as none), and whether the transcript's newest message line is a `user` line — a prompt or a
  tool result, told by the line's top-level `type`: on a line the count does not parse, by the
  unescaped literal `"type":"user"` on the raw line, which is never parsed for it; never the prompt,
  the tool result or anything else of the line, and bookkeeping lines (attachments, system lines,
  file-history snapshots, titles, modes) do not count. Those two facts serve the checks of the
  opt-in [keep-warm line](prompt-cache.md#keep-warm-in-a-terminal-opt-in) (1.8), which types nothing
  unless that reply ended its turn (`end_turn`) and the newest message line is not the user's, and —
  since 1.10 — the dashboard's [Prompts](prompts.md#when-token-pace-does-not-send-or-asks-first) section,
  which sends a prompt you double-clicked at once only then and otherwise asks first; the checks compare
  them and nothing more. Since 1.9 the record also keeps the time of the newest line
  of the transcript that is yours or a tool's (a `user` line) — its `timestamp`, matched on the raw
  line as the unescaped key `"timestamp":"…Z"`, the latest on the line (a time nested in a tool's
  result can only make it newer); nothing else of that line is read —, for the keep-warm line's check
  of other sessions of the same folder, where one that has been left behind no longer holds the line
  back — and, since 1.10, for the same question of the Prompts section. What is kept of it is one number per main session, the newest such time — not the line's
  text, its id, or the object a nested time came from —, and it is never shown. Nothing of an
  agent's transcript is kept for it.
  The main session's record keeps these seven days in the token snapshot; none of the exports, the
  diagnostics report or the log carries them;
* for the Codex prompt-cache line (1.8), of the Codex rollouts one value for the machine: the time and
  model of the newest turn — the `timestamp` of the newest counted `token_count` event of a rollout
  that is not a fork, and the `model` its `turn_context` named, held to letters, digits and `_.:@/-`,
  at most 64 characters. Both were read before for the token count; the value is kept in the token
  snapshot and never exported;
* with `tokenPace.attribution` on — `project` or `session`; read since 1.0, under these rules since 1.14 ([Sessions
  and projects](sessions.md)) —, for the project figures: of where a Claude transcript lies, the one `slug` segment
  directly below `~/.claude/projects/` (or the other projects roots — the session's directory, the first below the
  root however deep the file lies; never another segment, the file name or a line's field), hashed with a salt of this
  installation into the project key (on Windows, since 2.1, of the segment in lower case); of a Claude line the
  `sessionId` (letters, digits, `_` and `-`, at most 64 characters, else the file's name) and — only with
  `showProjectNames: basename`, only of a main transcript's line, and only when it names the project folder itself —
  the `cwd`, of which the folder's name is kept (letters, digits and `_ . : @ -`, every other character a `_`, at most
  64 characters); of a Codex rollout's `session_meta` line in `~/.codex/sessions/` the `id` and the `cwd` (the key,
  and with `basename` the name), beside the `forked_from_id` and `thread_source` read since 1.2 to skip a fork's
  copied history. Never the path itself, never `gitBranch`, nothing else of these lines. On Windows only, since 2.1,
  the `session_meta` line's `cwd` is read **once more** for the one-time re-key of the stored projects (when the token
  snapshot does not say its keys are folded): of each rollout that has a read position with a project key, its first
  line — at most 1 MiB, never through a link — through the same reader, which gives back the folded key only; the
  `cwd` is not stored, logged, exported or shown, and the re-key's log line holds counts only. The key goes on the
  hour, day and month figures of the token snapshot, into its label table (with the time of the project's newest line,
  and since 1.15 beside it `projectNames`, the `showProjectNames` value the table was built under — `basename` or
  `hash`, a setting's value, never a name) and on the session records; the salt `tokenPace.projectSalt`, 16 random
  bytes, is kept in VS Code's global state, made the first time Token Pace reads with attribution on and never under
  `none`, and deleted with the token snapshot by *Clear Stored Data…*. On Windows the snapshot also says, since 2.1,
  that its keys were made of the folder's path in lower case: `projectKeyCase`, the word `folded` and nothing else —
  written there alone (under `none` too), never on another platform, and read only to run the re-key once. The key, a
  name and the salt are never in the log, the diagnostics report, a notification or the status bar. The pseudonym
  protects what Token Pace shows and exports, not its own storage: the snapshot has kept each transcript's path as the
  key of its read position since 1.0, and a path holds the project's directory. With `none` none of this is read,
  and the snapshot carries no key.

**Gemini CLI's chat recordings, since 2.0** ([Counting](counting.md#gemini-cli)). Of `~/.gemini/tmp/<id>/chats/` —
and the `tmp/` of every `.gemini` directory `tokenPace.geminiDir` names, or of the `.gemini` in `GEMINI_CLI_HOME`
(a home, read when VS Code started), plus `.cache/.gemini/tmp/` in that home when it exists (Gemini CLI's macOS
sandbox) — only the files `<id>/chats/*.jsonl` and `<id>/chats/<parent>/*.jsonl` are opened. The walk lists the
directory names below `tmp/` to find `chats/` and opens nothing else: never `logs.json` (your prompts),
`shell_history`, `checkpoints/`, `logs/`, `memory/`, a session's own directory, the writer's leftovers
`*.jsonl.unreadable-*` and `*.jsonl.tmp-*`, a legacy `session-*.json` (Gemini CLI's format before April 2026 — not
counted), and nothing of `~/.gemini` itself: not `oauth_creds.json`, `google_accounts.json`, `mcp-oauth-tokens.json`,
`a2a-oauth-tokens.json`, `.env`, `installation_id`, `settings.json`, `projects.json`, `trustedFolders.json` or
`history/`. A line is told apart as Gemini CLI's own loader does: a message record by its `id`, the header by a string
`sessionId` and `projectHash`; a `$set` or `$rewindTo` line is recognised by its key and skipped, not a field of it
read. Of the header only the `sessionId` is kept, with attribution on (letters, digits, `_` and `-`, at most 64
characters, else the file's name); `projectHash`, a hash of the folder, is tested for its type and never kept, and
`directories`, `startTime`, `lastUpdated`, `summary` and `memoryScratchpad` are never read. Of a message record its
`type` first — only a model response, `gemini`, is read on, every other kind (your prompts among them) skipped before
a further field —, then its `id` (only as the input of a hash, below), its `timestamp`, its `model` (letters, digits
and `_.:@/-`, at most 64 characters, else `unknown`), of its `tokens` the six figures `input`, `output`, `cached`,
`thoughts`, `tool` and `total`, and of each of its `toolCalls` the `id` (a hash input) and the `name` (the tool names'
alphabet, else the call is not counted). Never `content`, `displayContent`, the reasoning summaries the record keeps
under `thoughts`, or a tool call's `args`, `result`, `resultDisplay`, `description`, `displayName` or `status`. The
token snapshot keeps, per recording, its read position and `geminiSeen` — the first twelve hex digits of a SHA-256 of
each counted message and tool call id, never an id, at most 20 000 per file — so a response the CLI writes two to four
times counts once, also after it rewrote the file. With attribution on, the **project marker** `.project_root`
(`~/.gemini/tmp/<id>/.project_root`) — its first line, at most 4096 bytes, the folder's absolute path, read once per
project directory and never through a link — gives the project key the folder's Claude Code and Codex sessions get
too, and with `showProjectNames: basename` the folder's name; the path itself is never stored, logged, exported or
shown ([Sessions and projects](sessions.md#how-a-project-is-found)). Since 2.0 the token snapshot also names the
providers of the build that wrote it (`sources` — `claude`, `codex`, `gemini`, ids and nothing else; a snapshot
without it counts as Claude Code's and Codex's); a provider it does not name is read again from its files, so a
downgrade and back loses nothing still on disk ([Counting](counting.md)). These two fields, `sources` and
`geminiSeen`, are the only ones 2.0 adds to `state.json`, and both are written there alone — never into an export,
the diagnostics report (its *Gemini reader* row holds counts only), the log or the page. Gemini CLI writes no quota
and Token Pace reads none, fetches none and contacts no Google host: `ai.google.dev` and `aistudio.google.com` stand in the price table as the
names of the page its rows were read from, host names in a string that is never opened, and the network allow-list
of `npm run check:privacy` is unchanged.

**What 2.1.2 adds to the token snapshot** ([What the snapshot keeps](counting.md#what-the-snapshot-keeps)): on a read
position `goneSince`, the time a sweep first did not find its file; and `goneFiles`, per month the fingerprints of the
files whose read positions were dropped after 45 days gone — the first 48 bits of a SHA-256 of the provider's id and
the file's path, six bytes each, never the path; and `claudeSeen`, per day the counted Claude Code replies of the last
45 days, at most 200,000 — the first 48 bits of a SHA-256 of each reply's `message.id`, six bytes each, never an id;
and `dayLabels`, the time zones by name (the machine's own too, with the default `system`) and the day boundary hours
under which the roll-up formed the days, with the hour from which each applied — at most 64 entries.
All four are written into `state.json` alone — never into an export, the
diagnostics report, the log or the page.

**The status-line mirror** ([Quota sources](quota-sources.md#claude-status-line-bridge-opt-in),
[Prompt cache](prompt-cache.md#what-is-read)) is written only while you have the opt-in
status-line bridge connected. Claude Code pipes its whole status JSON into the bridge's script — the session's
AI-generated name, its working directory, its transcript's path, the workspace and the Claude Code
version among it. Since 1.8 the script keeps of it only the fields Token Pace reads and drops the
rest before it writes `statusline-mirror.json`, and Token Pace reads of that file only: the envelope
the script writes, `schema_version`, `written_at` and `payload`; of the payload `session_id`, to tell
one session's prompt cache from another's (1.8; an id of letters, digits, `_` and `-`, at most 64
characters, or nothing — never shown whole); `model` (its `id` and `display_name`); `plan` or
`subscription` (a name, or the `name`, `display_name` or `type` of an object); `rate_limits` (of
`five_hour`, `seven_day` and `spend_limit` the `used_percentage` or `utilization` and the
`resets_at`); `context_window` (`total_input_tokens`, `total_output_tokens` and `context_window_size`; its
`used_percentage` no longer since 2.1.3); of `cost` only `total_cost_usd`; and `prompt_cache` (`warm`, `ttl`, `expires_at`,
`hit_ratio` and, 1.8, `recache_tokens_if_cold`, the size a cold start would re-write — a whole count
or nothing). Each is taken in camelCase too: `sessionId`, `rateLimits`, `fiveHour`, `sevenDay`,
`spendLimit`, `usedPercentage`, `resetsAt`, `contextWindow`, `totalInputTokens`,
`totalOutputTokens`, `contextWindowSize`, `totalCostUsd`, `displayName`, `promptCache`, `expiresAt`,
`hitRatio`, `recacheTokensIfCold`. Never read, and since 1.8 never in the mirror: `session_name`,
`prompt_id`, `transcript_path`, `cwd`, `workspace`, `pr`, `worktree`, `agent`, `version`,
`output_style`, `vim`, `effort`, `thinking`, `fast_mode`, `exceeds_200k_tokens`, the rest of `cost`,
and of `prompt_cache` its `caching_observed`, `requests`, `misses`, `expected_rebuilds`,
`cache_write_tokens`, `miss_recache_tokens`, `last_miss_at`, `last_miss_cause` and `miss_causes`.
**1.3 to 1.7 stored the payload as Claude Code piped it**, the session's name, its working directory
and its transcript's path in it. 1.8 stops that: on its first activation it rewrites such a mirror
with only the fields above — its time kept — or deletes one it cannot read, and removes the temp
files an interrupted write left behind; the script's next write replaces the file anyway. The
readings are kept in memory only, one per session for at most two hours; nothing of the mirror is
logged, exported or kept anywhere else. The read contract below lists these fields, and a test ties
the script's list of kept keys to it.

**The agent hook** ([Agents](agents.md#the-agent-hook)) is opt-in — **installed by you, removed by
you**. *Set Up the Agent Hook…* copies its script, `agent-hook.js`, into the extension's
`globalStorage` and shows the snippet you add to `~/.claude/settings.json` yourself; Token Pace
never writes into `~/.claude` and never runs the script. Claude Code runs it for four hook events,
and of each call's input, which Claude Code hands it on `stdin`, it reads four keys — `hook_event_name`, `session_id`, `agent_id` and
`notification_type` (one of the twelve types Claude Code's hooks reference lists; any other drops
the call) —, never the call's `message`, `tool_input`, `tool_response`, `prompt`,
`transcript_path`, `cwd` or `last_assistant_message`. It appends one line to `agent-hook.jsonl`
beside itself with six fields — `v`, `ts`, `event`, `sessionId`, `agentId` and `wait`: two ids, an
event name, a time and one of three words — and writes nowhere else. It loads Node's `fs` and
`path` and nothing else (`npm run check:privacy` fails the build otherwise), opens no network
connection, prints nothing, and keeps the file to its newest 1000 lines. The extension reads the
six fields back, checks each again, and shows the latest wait as a marker in the Agents section;
nothing of it enters the snapshot, an export, the diagnostics or the log. The keys were verified
with Claude Code 2.1.281 (four probe sessions, key names only). In Claude Code's auto mode no
permission dialog is shown, so no wait is reported. *Clear Stored Data…*
deletes `agent-hook.jsonl` ([Export and diagnostics](export.md)); the script stays while the hook
is installed and goes with the extension's storage on uninstall — since 2.1.3 in every VS Code profile, where a
profile other than the default one kept its storage before.

**The keep-warm line** ([Prompt cache](prompt-cache.md#keep-warm-in-a-terminal-opt-in), 1.8) is
opt-in — `tokenPace.cacheKeepWarm`, off by default, with a consent dialog of its own, never in
Restricted Mode — and it is the one thing Token Pace ever does on its own: it types one fixed line,
`Ignore this message. No action. No response.`, into the VS Code terminal that runs a Claude Code
session and presses Enter (`sendText`, once per line), after a one-minute countdown you can cancel,
so that Claude Code itself sends a request with its own login; Token Pace reads no credential for
it and sends nothing over the network. Nothing is ever read back from the terminal — not its output,
not what Claude Code shows. To find that terminal it reads what VS Code's shell integration reports —
for the keep-warm line only while the setting is on and allowed —: of its two events,
`onDidStartTerminalShellExecution` and `onDidEndTerminalShellExecution`, the `terminal` and the
`execution`; of an execution that has not ended its `commandLine` — the `value` and VS Code's
`confidence` in it — and its `cwd` (the `fsPath`), tested when the check runs (does it run `claude`,
in the folder the session's transcript belongs to?) and kept by no one: never logged, shown, stored
or exported; and of a terminal VS Code's `state`, its `shell` (`claude` while Claude Code runs).
Never a terminal's name — Claude Code sets it to a summary of the conversation —, its output or its
environment. Which terminal was active in a focused window, and when, is kept in memory only. With
the setting off, without the consent or in Restricted Mode none of these events is listened to for the
keep-warm line; the window then listens to them only while the dashboard lists the Prompts section in
a trusted workspace (below), and otherwise to none of them. While
the transcripts are being read — the first scan after the window opened, a re-read, the replay for the
Agents tables — no countdown starts and none ends with its line (1.10). The
line's answers are counted in `keepwarm.json` in the extension's storage (below): `v` and `days`,
and per local day `requests` and `tokens` — how many lines were answered and the billable tokens of
their answers —, at most 31 days, written whole (a temp file, then a rename) by the window that sent
the line; never a session id, a path, a time of day, a terminal or a command line. A file of any
other shape is read as empty. The consent is kept under `tokenPace.keepWarmConsent` in the
extension's state; switching the setting off withdraws it.

**The terminals, since 1.10.** One watch of the window's terminals holds these facts for the
keep-warm line and for the dashboard's Prompts section (1.10) alike — the keep-warm line's use is the
one above, unchanged. The watch listens to the events while the keep-warm line may act, or while the
dashboard lists the Prompts section and the workspace is trusted; otherwise it listens to none of them
and holds nothing. For the Prompts section the same facts say which terminal of this window runs
Claude Code or Codex, and in which folder, so that a prompt you double-click goes into such a terminal
and nowhere else: an open execution whose `commandLine` starts with `claude` or `codex` (a path ending
in it, `claude.exe` or `codex.exe`), reported with medium or high `confidence`, with its `cwd`; or,
in a terminal in which the watch holds no open execution of that program — none seen, or the one it
saw has ended —, VS Code's `shell` for the terminal, `claude` or `codex`. For such a
terminal — Claude Code or Codex started before Token Pace began to listen, for example before a
window reload — one more field of VS Code's shell integration is read: the terminal's
`shellIntegration`, of it the `cwd`, of that the `fsPath` — the folder the shell reports for the
terminal. It is read only for a terminal whose `shell` is `claude` or `codex` and in which the watch
holds no open execution of that program — none seen, or the one it saw has ended —, only when a prompt
is sent or the Prompts section is built, and only to
compare the name Claude Code gives that folder's transcripts with the folders of the sessions; it is
kept by no one, never logged, shown, stored or exported. That the shell's folder is the one the
program started in is an inference: a shell cannot change its folder while a program runs in its
foreground. A terminal is named on the page and in a pick list by its place in the window's list of
terminals (“terminal 2 of 3”), never by its name; nothing of Codex's own state is read.

**The prompt you send** ([Prompts](prompts.md#sending), 1.10) is the second thing Token Pace ever types
into another program's input, beside the keep-warm line — and it is always your own: only when you
double-click a prompt of the dashboard's Prompts section, press its send button or Ctrl+Enter (⌘+Enter)
on it, and, where the section asks first, click *Send anyway*; never by a timer, a command, a link or a
message's button, at most one per second, and never in Restricted Mode. It types the prompt's text as your
list holds it — never a text the dashboard page hands over — into one terminal of this window that runs
Claude Code or Codex (the active one when it does, else the one you pick among exactly those), with
`sendText`: the text, then, 200 milliseconds later, the Enter alone. It is a request Claude Code or Codex
sends with its own login; Token Pace reads no credential for it and sends nothing over the network, and
nothing is ever read back from the terminal. Whether the section sends at once, asks first or does not
send is decided from facts Token Pace keeps anyway (1.10): for each main session of the terminal's folder
the time of its first and newest counted reply, that reply's stop reason, whether the newest message line
is yours and the time of your newest line (above), whether an agent of it runs (the Agents tree), and —
with the agent hook installed — whether it holds a permission request newer than that reply; of a Codex
session, nothing. They are compared at the send and never shown as figures, logged beyond a check's
code (`Prompts: not sent (openTool)`), stored or exported.

Nothing is written except the extension's own state in its `globalStorage` — among it the copy of the
agent hook's script, `agent-hook.js`, that *Set Up the Agent Hook…* puts there and that activation
replaces with the shipped one while a copy is there, the copy of the status-line bridge's script,
`statusline-bridge.js`, that *Connect Claude Status Line…* puts there and that activation replaces with
the shipped one when the two differ, and the lines the hook script appends to `agent-hook.jsonl` while
you have it installed, the keep-warm accounting `keepwarm.json` (above) once a keep-warm line was
answered, `prompts.json` when you change the dashboard's prompt list — your own titles and texts,
nothing else (below) —, and `quota.json`, which holds the readings of the quota fetch and, per provider,
its last failed attempt: when it was, its kind and the fetch's own words — a fixed phrase with at most
an HTTP status, or the Codex app-server's error string —, never a token, a header or an exception's
text; the entry goes with the next successful fetch, with *Clear Stored Data…* and with the file, and it
is what lets a restart during a backoff still say why the figure is old ([Quota
sources](quota-sources.md#what-the-fetch-does)) —, with exactly two opt-in exceptions, each behind its
own consent dialog and each with a backup or a never-overwrite rule: the external quota cache file
(`tokenPace.writeQuotaCache`) and the status-line bridge. Beside the files, since 1.12, a notification
channel's secrets are written into VS Code's secret storage on this machine — only by *Set Up a
Notification Channel…*, after you allowed the channel's host (below). Both are off by default and both
are disabled in Restricted Mode. The bridge's command names the script's copy in `globalStorage` since
1.8 — never the versioned extension folder, which an update removes. A command an install of 1.3 to 1.7
wrote into `settings.json` is moved to the copy once, on the first activation of 1.8 in a trusted
window: the write you consented to at install time, with a backup of the original bytes first, changing
only the `statusLine` entry's `command` string and only while the entry still holds the command Token
Pace recorded; the log says so. Since 2.1.3 a rewritten `settings.json` keeps its own permissions, and the backup —
a whole copy of the file, the keys of an `env` block included — is readable by you alone and the only one kept: a
newer backup removes the older ones.

Beside them stands the one write that is no file and no click of yours: the opt-in keep-warm line, typed
into Claude Code's terminal (above) — off by default as well, and never in Restricted Mode. Those are the
three opt-ins, each behind a consent dialog of its own. The other write into a terminal is a prompt of
the dashboard's Prompts section (above), typed only on your click and never in Restricted Mode.

**Your prompts** ([Prompts](prompts.md), 1.10) are kept in `prompts.json` in the extension's storage,
written only when you change the list (save, delete, move, *Restore Default Prompts*) — whole, a temp
file and then a rename — and read while the dashboard lists the Prompts section, before every change and when *Clear Stored
Data…* counts its prompts. Token Pace reads it back by its shape only: `v` and `prompts`, and of each entry its `id` and,
where you wrote them, its `title` and `text`; a file of any other shape is shown as unreadable and never
written over. The titles and texts are your data: they are shown on the dashboard and typed into the
terminal you send one to, and they never reach the log, the diagnostics report, an export, the summary,
the usage document or Quick Pick or the status bar. The file is not synced by VS Code's Settings Sync;
*Clear Stored Data…* deletes it.

**The debug log file** is a write outside the extension's storage that you set up yourself, without a dialog: with
`tokenPace.debugLogFile` set to a path you choose (empty by default; a machine
setting, so no workspace can set it) every line of the Token Pace log is appended to that file as well — the same
lines the log shows, full paths of your transcripts and folders among them, never a token — and at 5 MB the file is
renamed to `<file>.1`, replacing an older one, and begun again. Token Pace never deletes it, *Clear Stored Data…*
included; for an issue *Copy Diagnostics* is the better copy: it writes your home directory as `~`.

One further write exists and is not an opt-in setting: the *Run Token Pace locally* button of
the remote hint puts `remote.extensionKind` into your user `settings.json` — see
[Windows, WSL and remote development](windows-wsl-remote.md). It happens only on
that click, only on a remote host with no transcripts, and it merges rather than replaces.

And one setting of Token Pace's own is written for you (1.9): your user settings, when you choose a
language in the dashboard (`tokenPace.language`) — through VS Code's settings API, the way *Cycle
Status Bar Windows* writes `tokenPace.windowSelect`; only on that click, only that key, always your
user settings and never a workspace's (the setting has application scope). Choosing *Automatic*
removes the key; the language already chosen writes nothing. If VS Code cannot write your settings,
one warning says so, the log names the kind of error, and nothing changes. Switching the language
reads Token Pace's own translation file for it (above) and nothing else — no transcript, no file of
Claude Code or Codex, nothing over the network.

The outbound network access is the consent-gated quota fetch described under
[Quota sources](quota-sources.md) and — only for a notification channel you set up and allowed, since 1.12 — the
messages that channel gets (below). For Codex the same consent starts the local `codex app-server`
and asks it for its rate limits — in the default `tokenPace.codexAppServer.mode: persistent` it is
kept running while this window leads and fetches, and asked over that one connection; nothing of
ours leaves the machine for it, and of its answers only the rate limits are kept — not the answer
to `initialize`, not its error output, no line of it in the log
([The Codex app-server](quota-sources.md#the-codex-app-server)). A consent given before 1.12 stays
valid: keeping the child running sends nothing anywhere. That promise is checked mechanically:
`npm run check:privacy` scans the shipped bundles for every `http(s)`
literal and matches it against a small allow-list (`api.anthropic.com`, the two official usage
pages, documentation links that only ever appear as text, and since 1.12 `api.telegram.org`, Telegram's Bot API, for a
Telegram channel you set up and allowed). It runs in CI on all three
platforms and in the release workflow, and it fails the build on anything else — a price feed, a
status page or a CDN font would otherwise be a two-line change nobody notices in review. A host you type yourself — a
webhook's address, an ntfy server, an SMTP server — is no literal a scan could see, so since 1.12 the same command also
holds every place in the source that can reach the network to a table, `NETWORK_SITES`: the quota fetch in
`src/poller.ts`, the notification channels' one `fetch` in `src/notifyChannels.ts` and the SMTP connection in
`src/notifySmtp.ts`, each with the kind of host it reaches and why. A `fetch(`, a socket or a network module anywhere
else fails the build.
The same command checks the **read contract**: a table in `scripts/check-privacy.mjs` names, for
every reader of a Claude Code file, the fields it may take — the ones this page lists above — and
the check fails when a reader takes a field the table does not list, or no longer takes one it
does. Since 1.12 two more readers are in it: the credentials document's parser, held to `claudeAiOauth`, its
`accessToken` and its `expiresAt`, and the notification payload's builder, held to the twelve fields of an event
(below). The documentation tests hold this page and the agents page to the same table — this page and
the prompt-cache page for the status-line mirror's rows, and (1.8) for the keep-warm host's: what it
takes of VS Code's shell integration, the one line it types, and `keepwarm.json` read back — since
1.10 read by the terminal watch the keep-warm host and the Prompts section share, with the folder the
shell integration reports held to this page. It also holds
the agent hook's bundle, `dist/agent-hook.js`, to Node's `fs` and `path`: a network module
(`http`, `https`, `net`, `tls`, `dgram`), `child_process`, `worker_threads` or a `fetch(` in it
fails the build. The status-line bridge's bundle, `dist/statusline-bridge.js` — the file its copy
is made from —, is held to `child_process` (it starts the status-line command that was there before
it), `fs` and `path` the same way: a network module, `worker_threads` or a `fetch(` in it fails the
build.

**The user agent of the quota fetch.** The version in the `User-Agent` header is the one
`claude --version` prints; where that gives none — on Windows with only the npm `claude.cmd` on the
PATH — it is the version the newest Claude Code session on this machine wrote into its transcript
(`version`, three numbers), and where neither is known a fixed version. It is the same fact the
command gives — the version of the Claude Code this machine runs —, taken from a main session's
record only, never from an agent's, and nothing else of any transcript reaches a request; with
`tokenPace.userAgent: honest` no Claude Code version is sent at all. The header goes only with the
one consent-gated fetch — in `quotaSource: poll`, after you allowed it, to
`https://api.anthropic.com/api/oauth/usage` — and only under `tokenPace.userAgent: claudeCode`. No
field is read for it that was not read before: the version is the top-level `version` the agent
tree already takes of a counted reply (above), and the read contract is unchanged. On Windows the command is
started only from a `claude.exe` found in a directory of the `PATH` — each directory is checked for
that one file's existence, nothing is read from it — and without a shell: the npm shim
`claude.cmd`, a `.bat` and a `.ps1` are never started. See [Quota sources](quota-sources.md).

**Notifications, since 1.12.** A notification is a message Token Pace sends to a channel outside VS Code that you set
up and list in `tokenPace.notifications.channels` — while that list is empty, its default, nothing is sent, and nothing
of the notifications is read or kept. What a message holds is decided by one function from the notification payload's
allow-list of an event: `event` (which of the six it is), `provider` (`claude` or `codex`, for a quota window),
`program` (`claudeCode`, for Claude Code's waits and turns), the window's `windowLabel` ("5 h", "7 d · Fable") and
`windowKind`, a whole `percent`, the kind of `wait` (`permission` or `input`) and the times `resetsAt`, `etaAt` (a
forecast, marked `~`), `since`, `atLeastMs` (a lower bound) and `at`. Never a prompt, a title of the Prompts section, a
line of a transcript, a path, a folder or project name, a session's id or name, an agent's id or type, a plan name, an
account, a token count or a cost — the read contract (above) holds the builder to those twelve fields. The events read
nothing new: `agentDone` whether a main session's newest reply ended its turn, and when (the facts the prompt-cache
guards read), `agentWaiting` the agent hook's `wait`, `ts` and `sessionId`, the quota events the readings and forecasts
the in-editor alerts read. A session's id is kept in memory only, as the key of the notifier's own table, and never goes
into a message, the log or `tokenPace.notify` — the notifier's state in the extension's storage: which events were sent
and when, the clocks of the cooldown and the hourly cap, and each quota window's last reset time. A leak test builds
every event from a world with a project `synthetic-project-123`, a session `9d0eb37a-synthetic` in a file under that
project, a prompt titled `Synthetic Prompt Title` and a plan `synthetic-plan`, and finds none of them in a payload, a
text or the JSON, and the test that follows a synthetic access token from the Keychain through a real fetch finds it
in no payload either.

The channel's **secrets** — a webhook's address (the address of a Slack, Discord or Teams webhook is its credential)
and the value of its secret header, a Telegram bot's token, an ntfy topic and its access token, an SMTP password — are
kept only in VS Code's secret storage on this machine, under six fixed keys (`tokenPace.notify.webhook.url`,
`tokenPace.notify.webhook.secret`, `tokenPace.notify.telegram.botToken`, `tokenPace.notify.ntfy.topic`,
`tokenPace.notify.ntfy.token`, `tokenPace.notify.email.password`), written only by *Token Pace: Set Up a Notification
Channel…* and read at the moment of a send, never in `settings.json`, a log line, a message, the diagnostics, an export
or the extension's storage; a secret stands only in the one request that needs it — the Telegram token in the path of
Telegram's address, the webhook's secret and the ntfy token in a header, the SMTP password in the `AUTH` exchange after
TLS stands. The **hosts** are yours: the host of the webhook's address, `api.telegram.org`, the ntfy server's host, the
SMTP server with its port — each named by the consent *Set Up* asks before it stores anything, kept per channel in
`tokenPace.notifyConsent` (`host` and `at`), and compared at every send: a channel whose host changed since you allowed it
sends nothing until you run *Set Up* again. Of an answer only its status is read (for a 429 the number in
`Retry-After`, for SMTP the reply codes), never a body. `tokenPace.notify` also keeps each channel's **last result** —
`last`: its time, the event, whether it was accepted and else the kind of failure with its status, and a 429's pause —
which *Copy Diagnostics* shows; *Copy Diagnostics* says which notification settings are set, never the host, the
addresses, the chat id or the ntfy server. *Token Pace: Remove a Notification Channel…* deletes a channel's secrets,
its consent and its last result; *Clear Stored Data…* offers all of it as one item, *Notification channels*.
Everything about setting a channel up is in [Notifications](notifications.md). A leak test plants six synthetic
secrets and synthetic addresses and finds them only in the requests that need them — never in the log, the diagnostics,
a message, the extension's storage or the settings.

**Leak tests.** Each field the agent tables and the agent hook read has a leak test whose fixture
puts synthetic text under the keys beside it — the prompt, the description, the result, the
summary, the script, the error's text — and asserts that none of it reaches the outputs that field
could reach: the snapshot, the view model, the markdown report, the CSV and JSON exports, the log,
the diagnostics report, the hook's mirror line. The status-line mirror has one too (1.8): a payload
with synthetic text under `session_name`, `cwd`, `transcript_path`, `workspace`, `pr`, `worktree`,
`agent`, `prompt_id`, `version` and the miss causes reaches neither the mirror, the view model, the
page, the markdown report, the Quick Pick, a status-bar tooltip, the log, the diagnostics report nor
an export, and of its session id at most the first eight characters. So does the prompt-cache
request (1.8): a main transcript whose prompt, reply, tool input and tool result carry synthetic
text, with a model id of 300 characters, leaves none of that text and no such model in the session's
record or the snapshot. So does the keep-warm line (1.8): a terminal running
`claude --api-key synthetic-secret-123` in `/home/u/synthetic-project` is matched — the line goes
there — and neither string reaches the log, the view model, the page, the markdown report,
`keepwarm.json`, the diagnostics report or a status-bar item, and a terminal's name is never read.
So does the terminal watch (1.10): a Codex terminal running `codex --api-key synthetic-secret-123`,
whose shell integration reports `/home/u/synthetic-project-789`, is found as one — and neither string
reaches the console, the log, the page, the markdown report, the diagnostics report, a message or a
status-bar item; a terminal's name, its output, its creation options and its process are never read.
So does the Records section (1.11): the Records' longest and largest sessions are named by a weekday, a
time and the first eight characters of the session id — never a project or a path; a test puts a project
name into the index's key and an agent's file and finds it in no record, no Quick Pick item, no markdown
document and no export. So do the project readers (1.14): a transcript under a synthetic folder
`/home/u/synthetic-secret-dir/synthetic-project-123`, a line whose `cwd` is a worktree of it and a Codex
`session_meta` with synthetic `instructions` and a `git` repository address beside its `cwd` leave, under `hash`,
neither the folder's name, its parent, its directory's name, the worktree's name, those texts nor the salt in the
snapshot's values (its read positions' path keys aside), the view model, the page, the Quick Pick, the markdown
document and summary, the exports, the status bar, the log or the diagnostics report; under `basename` the folder's
name appears only where a project is shown, never beside its key, and the worktree's name nowhere.
So do Gemini CLI's recordings (2.0): a recording whose message text, reasoning summaries, tool arguments and
tool results each carry a synthetic marker, under a project marker whose path holds one in a folder above the
project's, leaves no marker in the snapshot, the view model, the page, the markdown document and summary, the Quick
Pick, the status bar, the CSV and JSON exports, *Copy Diagnostics* or the log — read by the scan worker and by the
window itself, under `hash` and under `basename`, where the folder's own name may be shown and nothing above it.
So does the one-time re-key of 2.1 on Windows: a rollout whose `session_meta` carries a synthetic marker in its `cwd`,
in a folder above it and in its `instructions` leaves none in the snapshot, the re-key's map (keys only), its log
line, the view model, the CSV and JSON exports or the summary — under `basename` the folder's own name is the one part
of the `cwd` kept, as before.
Before the 1.6.0 release a
review ran one more:
a synthetic world with prompts, descriptions, results, summaries, scripts, error texts and account
ids under every neighbouring key reaches none of the outputs.

**What an export adds in 1.11.** Per bucket the list amount, the day of the price rule it was priced by and
whether no rule covered its day (`listCostUsd`, `priceFrom`, `priceApproximate`), the list total, and in
the JSON the price rows checked after the table's day and the pages the table was read from
(`pricing.checked_later`, `pricing.sources`) — dollar amounts, ISO days, `true` or empty, and host names
from a constant in the code; never a path, a URL with a path, or a session or project name the export did
not already carry ([Export and diagnostics](export.md)).

**What an export adds in 2.0.** No field. Gemini CLI's buckets and tool rows are rows like the others, with
`source` `gemini` and, for a response priced at its long-context rate, `tier` `long`; `pricing.sources` names
`ai.google.dev` and `aistudio.google.com`, and `pricing.checked_later` any Gemini row read after the table's day — host
names and ISO days from the price table. Of a
recording the export carries what the dashboard shows of it: the model's name, the counts, the tool names and, with
attribution on, the project's label and a session's id — never a message, a thought, a tool's arguments or result,
or the project marker's path.

**What an export adds in 2.1.** No field. On Windows the pseudonym of a project whose folder's path holds an
upper-case letter changes its value once, since the key is made of the path in lower case there ([Export and
diagnostics](export.md)); on Linux and macOS nothing changes.

**What an export adds in 1.14.** Only with `tokenPace.attribution` on: per bucket its project — the CSV's last
column `project`, `buckets[].project` in the JSON — and the same label on each row of `sessions[]`, which now holds
the range's sessions only. The label is the one the dashboard shows: the folder's name (letters, digits and
`_ . : @ -`) with `showProjectNames: basename`, else the salted pseudonym `p:` and twelve hex digits; `(no project)`
and `other projects` in words. Never the key beside a name — a name and its pseudonym together would link a file
shared under `hash` with its folder —, never the salt, never a path. With `none` the column is empty, no bucket
carries a project and there is no `sessions[]`. The files follow no project filter; *Copy Usage Summary*, built
from what the dashboard shows, follows it and names it in its heading, and carries the Projects table with
attribution on ([Export and diagnostics](export.md)).

The webview loads no external resource at all, no telemetry of any kind is collected, and the quota
fetch has no endpoint setting to point it somewhere else — the only hosts you type are a notification channel's
(above).
