<!--
SPDX-FileCopyrightText: 2026 Frederik Marx
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Counting

Part of the [Token Pace documentation](../README.md#documentation).

Three traps that make naive evaluations wrong:

* **Claude dedup.** One API response is written as *N* lines (one per content block). Dedup
  runs on `message.id` and takes the maximum per field — `output_tokens` is a streaming
  snapshot, so “first line wins” halves the value. Lines of the same id arriving later correct
  the bucket by the delta instead of being added a second time. Since 2.1.2 a reply counted before is not counted
  again when another transcript repeats it — a session resumed with `--fork-session`, which copies the conversation
  into a file of its own, or a transcript read again from its first line — however many replies came in between
  ([What the snapshot keeps](#what-the-snapshot-keeps)). Since 2.1.3 the two figures counted on lines that carry no id
  — an agent's tool errors and the compactions of an agent or a session ([Agents](agents.md)) — start again from
  nothing when a transcript is read again from its first line (a backup restored over it, a sync tool replacing it),
  so they are counted once; before, they doubled (*Tool errors: 2 of 1 tool calls*).
* **Codex fork replay.** A forked thread carries the parent thread's complete
  `token_count` history. Without detecting it you count roughly double. It is recognised via
  `session_meta.forked_from_id` (and `thread_source: "subagent"`); the preferred end-of-replay
  marker is the first `task_started` event, with a 2-second timestamp heuristic as the fallback
  for rollouts written by versions that do not persist that marker. `total_token_usage` is
  cumulative, so only the positive increase over the previous event counts. Its `input_tokens` holds the cache reads
  (`cached_input_tokens`) and, since GPT-5.6, the cache writes (`cache_write_input_tokens`): fresh input is the input
  less both, so each token is counted once — until 2.1.3 a written token was counted twice, in the input and as a write.
* **Time zone.** Codex rollouts are UTC. Day boundaries are formed in local time, through `Intl`
  rather than a fixed offset — a fixed offset is wrong twice a year and would silently move
  usage between days. `tokenPace.timezone` and `tokenPace.dayBoundaryHour` (`4` books work
  between midnight and 04:00 onto the previous day) change the display only; nothing is
  re-counted.

**Buckets and roll-up.** Counts are stored per **UTC hour** while they are young, then folded
into local days after `tokenPace.hourRetentionDays` (default **45**), and days into months after
`tokenPace.retentionDays` (default **400**). Sums are preserved exactly and running the fold
twice changes nothing, but it is **irreversible**: the hour profile, the burn rate and the usage
inside a running quota window need hour resolution. A month bucket is only counted when a range
contains the whole month, because its days can no longer be told apart — and for the same reason it is no active day:
*Active days* and *Avg per active day* (and the calendar card's Avg/day) count only the days of day and hour buckets,
while the range's usage, requests and cost include the month (2.1.1). The heatmap, too, counts no active day, streak
or peak day for it, and a day of such a month before the roll-up's horizon that kept no figure of its own is *outside
coverage* there, not *no usage*, and ends a streak (2.1.3); the month that holds the horizon is folded only up to it,
and its days from the horizon on are days like any other. Note that Claude Code
deletes its own transcripts after about 30 days, and Gemini CLI its chat recordings after 30 days by default, so
anything older than that exists only in this snapshot and cannot be rebuilt by a re-scan. *Clear Stored Data…* starts
from the transcripts alone and loses it; *Token Pace: Re-read Token History* and a switch that reads every transcript
again — `tokenPace.attribution` switched on, `tokenPace.showProjectNames` switched to `basename` — keep it since
2.1.2 ([What a re-read keeps](#what-a-re-read-keeps)). The Records section's *Hours with the most cache written*
(1.11) ranks these UTC hour buckets — shown in the configured zone — by the tokens written to the prompt
cache, hours rather than requests: the buckets keep no single request, an hour can hold several writes,
and a large cache write is usually a cold start, a new conversation or a compaction.

**Projects** (with `tokenPace.attribution` on, 1.14). Each counted line's bucket also carries the key of its
[project](sessions.md#how-a-project-is-found) — for Claude Code the directory the transcript lies under, the same for a
session and every agent it ran; for Codex the rollout's working directory by the same rule —, so two projects active
in one hour are two buckets of that hour, whose sum is the one bucket `none` keeps. A reply whose lines span two hours
stays with its project, and the roll-up keeps it: a project's hours fold into its days, its days into its months. The
count of buckets grows only with the hours in which two or more projects were active. Beyond 200 projects, or for a
project idle longer than `tokenPace.retentionDays`, the figures fold into *other projects* with their sums exact.
Under `none` no bucket carries a project, and the snapshot is what 1.13 wrote but for its version. A window's local
usage is summed over whole hour buckets with or without a project: up to 60 minutes before the window's start are
counted in, never more ([Whole hours](numbers.md)).

**Tiers.** Fast mode and US-only inference are independent surcharges, so every bucket is keyed
by one of four tiers — `standard`, `fast`, `us`, `fast-us` — and the model table marks a
non-standard tier explicitly. Since 2.0 a fifth, `long`: a Gemini CLI response whose prompt (`tokens.input`, the
cached part included, the tool-use prompt not) is longer than its model's long-context threshold — 200,000 tokens
for the two Pro rows of the [price table](cost.md) — is filed under `long`, so its higher rate and the base rate
never meet in one bucket; a model the table knows no threshold for is `standard` at every length.

A Claude Code reply of **Claude Haiku 5.5**, which Anthropic prices by prompt length, is filed under `short` up to
100,000 tokens of prompt and under `long` above, or `short-us` and `long-us` for US-only inference. The prompt is
`input_tokens` + `cache_read_input_tokens` + `cache_creation_input_tokens` of that one reply. When a later line of a
streamed reply takes its prompt over the threshold, what its earlier lines counted moves with it, so it stays one reply in
one bucket. The Models table marks `long` and `us`, and a short prompt with nothing. A `standard` or `us` bucket of this
model was stored by 2.1.3 or earlier, without the length, and [stays unpriced](cost.md); a reply that was being written at
the update goes on there. Every other Claude model is filed as before.

**Reasoning tokens** (`output_tokens_details.thinking_tokens`) are counted and shown separately.
They are a subset of output, so the composition bar deliberately does not draw them as their own
slice — that would count them twice.

**Tool calls.** The `tools` section counts how often each tool was called, by name, per day and
model. It is a small side table beside the buckets, not a bucket dimension: a tool dimension
would multiply every bucket by models × tiers × hours and turn every sum into a guess. Only the
**name** is read — `Read`, `Bash`, an MCP server's `files.read` — never an argument, a path or a
result. At most 100 distinct names are kept per provider and day; when a day exceeds that, the
section and the export say so instead of quietly showing a short list. The rows are kept for at
most 90 days — a table keyed by day × model × name cannot be carried as far as a rolled-up
bucket — and for less when `tokenPace.retentionDays` is shorter; the section states the first
day it has a row for, so a range that reaches further back does not read as a quiet week.

**Agents.** Where a Claude transcript sits says what it is: `<project>/<session>.jsonl` is a
session, `<session>/subagents/agent-<id>.jsonl` one of its agents — an agent spawned by another
agent lies flat beside it — and `<session>/subagents/workflows/<run>/agent-<id>.jsonl` an agent
of a workflow run. The placement is read from the nearest `subagents` directory above the file,
at every depth. A run's `journal.jsonl` sits beside its agents with the same suffix, but it is
the run's own record, not a transcript: it is never counted, only `type`, `key` and `agentId`
at the head of its lines are read — the key only compared within the journal, never kept — and
its lines say which agents the run started, which completed, which failed and which step was
started again. A `.jsonl` file below a `connector-downloads` directory is a file you had Claude save from a
connector (Claude Code 2.1.354), no transcript: it is never opened. Claude Code's own record of a run, `<session>/workflows/wf_<id>.json`, is no
transcript either: it is never counted, and of it only seven top-level fields are read — its
`status`, `startTime`, `durationMs`, `agentCount`, `totalTokens`, `totalToolCalls` and
`defaultModel` —, shown as Claude Code's own figures and never added to a total. An agent's tokens have always been
part of the totals; the
[Agents](agents.md) section adds a view of them, not a count. Beside the buckets every agent
transcript and every session transcript of the last seven days gets a small record of its own,
filled by the same message-id dedupe, so a streamed reply counts once there as well; a launch,
its result, a task notification, a journal line or a run record only ever sets a state. The records are dropped seven days after
their last line, whatever `tokenPace.retentionDays` says.

**Claude Code's report of a sync agent.** The tool result that returns a sync agent to its parent
carries Claude Code's own figures for it, shown in the agent's details as *Report from Claude
Code*. Its `totalTokens` is the context of the agent's last request including its reply — the
input, cache write, cache read and output of that one request (a median ratio of 1.000 against
that request, measured on this machine) — not what the agent consumed over its run (a median
0.83 of the usage counted here). It is a different kind of figure, and it is never summed: not
into the agent's usage, not into any total. The agent's own *Context at the end*, beside it, is
counted here: the input, cache write and cache read of its newest request — the running maximum
over that reply's lines, as every figure of a reply is —, without the reply's output, so it
stays below Claude Code's figure by about that output.

## Gemini CLI

Since 2.0 Token Pace counts Gemini CLI's tokens from the chat recordings Gemini CLI writes itself,
`~/.gemini/tmp/<id>/chats/*.jsonl` — a subagent's in `chats/<parent>/` — ([Privacy](privacy.md) lists every field and
every file it never opens). A recording is append-only, one JSON document per line: a header, message records, and
`$set` and `$rewindTo` lines, which are recognised by their key and skipped. A line is a message record when it has an
`id`, the header when it has a string `sessionId` and `projectHash`. Of a message record only a model response — `type`
`gemini` — is read on: its `timestamp` is its hour (an ISO time; a record without one that parses is not counted, no
hour is invented), its `model` names its model (else `unknown`), and its `tokens` are its figures: `input` (the prompt,
the cached part included) and `tool` (the tool-use prompt, which Google's `totalTokenCount` adds beside the prompt) make
the input, `cached` the cache read — inside the input, as Codex counts it, so fresh input is input less cache read and
the hit rate is cache read over input —, `output` and `thoughts` (thinking, which Google bills as output) the output,
`thoughts` alone the reasoning. No cache write is billed. `total` is a check, never a figure: a response whose `total`
is smaller than its `input` and `output` is counted as recorded, never repaired, and counted once more where Token
Pace says what it set aside — in the log, in the dashboard's Data quality section, the Quick Pick and the markdown
document (*Since this VS Code window opened: 3 Gemini CLI responses with a recorded total below input + output,
counted as recorded.*, a line only while the count is above 0) and in the *Gemini reader* row of *Copy Diagnostics*.
A tool call without a usable name or id is not counted and counted there the same way. A figure that is not a number
of at least zero makes the whole response uncounted; a record without `tokens` is no request of zero tokens. A
response that names no model — Gemini CLI writes an empty answer without one — is counted under `unknown`, which no
price row knows: its tokens are in every total and left out of the API cost, marked as unpriced. **One
response is one request, counted once per file**: Gemini CLI writes the same message again and again — when its tokens
arrive, when a tool call is added, when the file is rewritten whole —, so each counted message's and tool call's `id`
is remembered as a hash (`geminiSeen` in the token snapshot, at most 20 000 per file) and the first record of an id
with its figures is the one counted. A recording that holds more than 20 000 counted ids keeps the newest 20 000;
Data quality then says *1 Gemini CLI recording holds 20,000 counted ids, the most kept per recording — a rewrite of
it may count a forgotten id again.* Of `toolCalls` the `name` counts once per call `id` for the `tools` section.
**Rewinding a Gemini CLI conversation removes messages from the conversation, not from what was used — Token Pace
keeps them.** What it cannot see: a request that failed or was retried (Gemini CLI records only the attempt that
succeeded), a second response whose tokens queued behind another's (the CLI keeps the later), sessions Gemini CLI
deleted after its 30-day retention before Token Pace read them, and recordings of the format before April 2026
(`session-*.json`, rewritten whole — not read; a resumed one is copied into a `.jsonl` file, which is). A recording in
`chats/` is a main session's, one in `chats/<parent>/` a subagent's.

**Lower bounds.** A response with no terminal line has an output figure that is a floor, not a
total. Such rows carry `⚠`, the tooltip states what share of today's responses are affected, and
the dashboard's data-quality section carries the lower-bound share for the whole range. In the
[Agents](agents.md) section the details say how many of an agent's replies never finished, of how
many (`⚠ lower bound — 2 of 41 replies unfinished`). Measured on this machine over seven days, a
third of the agents have such a reply — nearly always one cut off at the tool call it made, not
the agent's last: only 22 of 925 agent transcripts end on an unfinished reply.

**Upgrading.** The persisted snapshot is schema version 9 since 1.14.0, and 2.0 keeps it; version 5, 6, 7 and 8 are
still read. 2.0 adds two fields a 1.15 build passes over — `geminiSeen` on a Gemini recording's read position and
`sources`, the providers of the build that wrote the snapshot — rather than a new version, because a new version
would read every transcript again under attribution — before 2.1.2 losing the history the transcripts no longer hold;
since 2.1.2 [a re-read keeps it](#what-a-re-read-keeps), but a new version would still make every window read every
transcript once, and a build before it could not read the result. A snapshot
without `sources` (every one of 1.15 and earlier) counts as written by Claude Code and Codex; for a provider the stored
list does not name, its read positions, figures, tool rows and session records are dropped together and its files are
read again as if new — never the read positions alone, which would count every file a second time. So **a downgrade
to 1.15.0 and back loses nothing that is still on disk**: 1.15.0 drops the Gemini figures, keeps Gemini's read
positions and, with attribution on, its session records and its project labels — which a 1.15.0 export then lists
with `"source": "gemini"` —, and writes no `sources`; back on 2.0 those are dropped and the recordings read again.
Since 2.1 this holds when the `.gemini` directory changed in between too — `tokenPace.geminiDir` or `GEMINI_CLI_HOME`
set to another one: a Gemini CLI recording is recognised by its own path (`tmp/<id>/chats/…`) wherever it lies, not
only by the roots configured at the start, so its read position is dropped with its figures and, once that directory
is configured again, its history is read again in full (2.0 kept the read position, and the file resumed from where
it was, without its earlier responses). A provider list in `state.json` edited by hand remains the one case a Claude
Code or Codex read position can outlive its figures: a transcript's or a rollout's path does not say whose it is
without its root, so while that provider's directory is not configured its read position is kept, and when the
directory comes back its file resumes from where it was; *Token Pace: Re-read Token History* reads it whole. A window
that only displays another window's figures never drops or re-reads: it shows the snapshot as written, and the
reading window does the work. The tiers `short`, `short-us` and `long-us` of Claude Haiku 5.5 (above) are new values in a
version 9 snapshot, not a new version: 2.1.3 keeps such figures, counts them and reports them as unpriced, writes them
back, and files its own usage of the model without a length. Back on this version that usage is unpriced until the
transcripts are read again. One thing to avoid while downgraded: switching `tokenPace.attribution` on, or
`tokenPace.showProjectNames` to `basename`. 2.1.3 then reads the transcripts again without knowing these tiers belong
together, and counts the replies of this model that are still on disk twice; *Re-read Token History* corrects it.
Version 9 lets a figure carry a [project](sessions.md#how-a-project-is-found) — with `tokenPace.attribution` on, two projects
active in one hour are two buckets of that hour, whose sum is the one bucket of `none` —, and 1.13 would fold two
projects' figures of an hour into one, so it does not read a version 9 snapshot and reads the transcripts instead. A
snapshot of version 8 or earlier is read forward under `none` as it stands; under `project` or `session` the
transcripts are read once more, because its figures carry no project. It
also states the revision of the agent tables it holds — 10 in 1.9.0, 9 in 1.8.0, 8 in 1.6.0 and 1.7.0 —, and a snapshot with an older
one, or none, has the agent tables rebuilt once on the first start after the update. 1.8.0 raised it
to 9 for the [prompt-cache estimate](prompt-cache.md#how-the-estimate-is-made): the rebuild gives every
main session read in the last seven days its newest request that used the prompt cache — its time,
the kind of cache it wrote, its size and its model —, so that a session that is quiet at the update has
its estimate at once and not only with its next reply; it counts nothing, and the schema version stayed 8.
1.9.0 raised it to 10 for the [keep-warm line](prompt-cache.md#keep-warm-in-a-terminal-opt-in)'s check of
the other sessions of a folder: the rebuild gives every main session read in the last seven days the
time of its newest `user` line — its `timestamp`, nothing else of the line —, so that a session left
behind before the update stops holding the line back at once, not only when its transcript leaves the
seven days; it counts nothing either, and the schema version stayed 8.
Version 7 — everything before the workflow runs of the agent tables —, version 6 — everything
before the agent tables — and version 5 — everything before the tool table — are read forward
rather than thrown away, so no upgrade forces a cold re-read under `none` — with attribution on, 1.14's is the
one that does, as above —: a table the older version did not have starts empty. Tool counting then starts with the next ingest, and the section states the
first day it has a row for; the agent tables and the workflow runs are rebuilt once from the
transcripts and journals of the last seven days, each read only as far as its tokens were already
counted, so no token is counted twice and no total moves. A version 7 agent record whose
completion came from the workflow journal gives it back: the rebuilt run holds the journal's view. Any
older version is discarded and the transcripts are read again from scratch — nothing is lost
that the transcripts still hold, it just takes a moment on the first start.

## What the snapshot keeps

Since 2.1.2 the read positions, which only grew, are bounded, the counted Claude replies are kept beside the open
ones, and the snapshot says under which time zone and day boundary its days were formed. The additions to the snapshot
(`goneFiles`, `claudeSeen`, `dayLabels`, and the mark `goneSince` on a read position) are additive — `STATE_VERSION`
stays 9 —, and a window still on 2.1.1 reads the snapshot without them.

**Read positions** (`cursors`). Every transcript gets one when it is first opened — not one that cannot be opened —, keyed
by its path, with a Gemini CLI recording's counted ids (`geminiSeen`, at most 20 000) on it. When a sweep of every
directory walked a configured directory without a fault (the directory there, every directory below it readable) and
did not find a file, its read position is marked with the time (`goneSince`); found again, the mark goes. A Codex rollout
moved into `archived_sessions/` or back is not gone: its read position moves with it. Since 2.1.3 that holds for the first
archive too: `archived_sessions/` is a configured directory whether it exists yet or not (the diagnostics list it as
*not present* until Codex creates it). Before, it joined only at the next start of VS Code, and a rollout archived first
in a window that stayed open for 45 days was read again from its first line after the next start. After **45 days**
gone — beyond Claude Code's and Gemini CLI's 30 days, with two weeks for a disk or share that was away — the roll-up
replaces the read position, and everything on it, by the file's **fingerprint**: the first 48 bits of a SHA-256 of the
provider and the path, packed six bytes to a file per month of the drop (`goneFiles`, base64), never the path. A file
whose fingerprint is kept was counted and is not read again — a transcript restored from a backup, not even what is
added to it later.
Fingerprints are kept **13 months**; a file restored after that is read again from its first line and counted a second
time. A read position under a directory that is missing, partly unreadable or no longer configured is never marked,
and kept, so its file resumes where it was when the directory is back. Measured on a synthetic year of 64 transcripts a
day and a Gemini CLI recording a week (one a quarter with 20 000 counted ids), each deleted after 30 days: 2.1.1's
snapshot reached 23,413 read positions and 11.1 MB; 2.1.2's stays at about 4,800 read positions and 2.5 MB, the
fingerprints adding about 190 KB a year. A 2.1.1 window keeps the marks as they are and passes over the fingerprints,
and when it saves the snapshot they are gone: a file restored then is read again in full.

**Counted Claude replies** (`claudeSeen`). The open messages (`pending`) hold the newest 4000 replies, so that the
streamed lines of one reply take their maximum — since 2.1.2 a reply of the last seven days whose last line has not
come yet is let go after the finished ones, so a reading that meets a reply still being written before 4000 replies of
other files keeps it open; a reply further back used to count again when a later transcript
repeated its lines with the same `message.id` — Claude Code copies a conversation into a new file when it is resumed
with `--fork-session`, and other tools found the same id in several session files (a ccusage release that
deduplicated per session file counted about twice as much). Since 2.1.2 every counted reply's id is also kept as the first 48 bits of a SHA-256, never
the id, per UTC day of the reply, six bytes each (base64); a reply whose id is there and no longer open is passed over
whole. A reply copied into a fork while it was still being written, read again more than seven days later in a
re-read behind 4,000 replies of other files, keeps the copy's figures: what the original added to it after the fork
is not counted (2.1.1 counted the copied part twice). Days older than **45** are dropped — a transcript older than Claude Code's 30 days cannot be copied any more —
and at most **200,000** ids are kept, the oldest days first: about 32 KB at 4,000 ids, 320 KB at 40,000 and 1.6 MB at
200,000. Reading a reply costs about 2 to 8 microseconds more (measured on 4,000 to 200,000 new replies; 10 before).
Since 2.1.3 the open messages keep fewer finished replies: a finished reply stays while its transcript has written no
line of another reply after it — Claude Code writes the lines of a reply one after another, the `tool_use` block's
after the one with `stop_reason` —, and of the finished replies whose transcript has gone on to another reply only the
newest **256** are kept; a later line of an older one is passed over as a copy. A restore takes the stored list in its
order, so the last reply of each transcript of the last seven days stays, and every other finished one counts as gone
on. On a synthetic table of 120 transcripts of 50 replies each the open messages went from 4000 to 496 and the snapshot
from 1,841 KB to 356 KB (2,407 KB to 535 KB with attribution on); after a first reading of 2,000 transcripts of the
last 30 days, 2,256 open messages are kept instead of 4000, and 691 after the next start of VS Code. A copy of a reply
older than 45 days — a session kept longer than Claude Code's
default and forked — is counted again. *Clear Stored Data…* starts with an empty table, as with every other one; a
re-read after a switch keeps the stored ids beside the ones it reads, and *Re-read Token History* the stored ids of the
days before the first reply it reads again, so a copy of a reply whose transcript is gone — a session resumed, a
transcript restored from a backup — is not counted beside the history kept for it. A 2.1.1 window passes over the table and counts a copy as before.

**How the days were formed** (`dayLabels`). The roll-up folds hours into local days under the time zone and
`tokenPace.dayBoundaryHour` of that moment, and a day it has formed keeps its date. Since 2.1.2 the snapshot records
under which zone (by name, the machine's zone too — `Europe/Berlin`, say —, never just "system") and which boundary
hour it folded which hours: one entry while nothing changes, one more each time the zone or the boundary hour
changed (`tokenPace.timezone`, `tokenPace.dayBoundaryHour`, or the machine's zone with the default `system` — a laptop
taken to another time zone), at most 512 — about 28 KB; beyond that the oldest go, and the days they formed are
taken as formed under the oldest change kept, so usage near midnight of those days can be counted twice by a re-read
(below), as before 2.1.2. A line that arrives late for an hour already folded goes to the day that
roll-up gave that hour, and a re-read (below) compares an hour with the stored day it was folded into and keeps the
record of the days it carries over, so the next roll-up folds the hours it read again into those same days. A 2.1.1 window
drops the record when it saves; the next roll-up of 2.1.2 starts it again and takes every older day as formed under
the zone and boundary of that moment — as every build before 2.1.2 did —, up to the newest day the snapshot holds, also
when `tokenPace.hourRetentionDays` was raised since. Since 2.1.3 that is the newest day bucket — the end of the newest
month only when the snapshot holds no day —, and never past an hour the snapshot still holds as an hour beside that
day (from 36 hours before its start on): with `tokenPace.retentionDays` close to `tokenPace.hourRetentionDays` the
newest month ended up to a month after the hours it was folded from, and after a change of zone those hours were folded
under the old zone. An hour held deeper below, inside a day already formed — 2.1.1 kept a late line for such an hour as
an hour after `tokenPace.hourRetentionDays` was raised — is taken as formed with the days around it.

## What a re-read keeps

Since 2.1.2. Three changes make Token Pace read every transcript again: `tokenPace.attribution` switched from `none` to
`project` or `session`, `tokenPace.showProjectNames` switched from `hash` to `basename` with attribution on, and either
of them found at a start (made while VS Code was closed, or a snapshot of 1.13 or earlier under `project` or
`session`). The stored snapshot is kept until that reading has read every file, and then carried over it: per provider,
model, main or subagent, tier and hour — or day, or month, wherever either side holds that day or month rolled up
already, also after `tokenPace.hourRetentionDays` or `tokenPace.retentionDays` was raised (a roll-up never splits a day
or a month again) — and per figure, what the snapshot holds beyond what the transcripts give now is added back, so each of those figures is the
larger of the two. Where usage the reading cannot give (a transcript deleted, or one it could not read) and usage it
reads that the snapshot did not hold yet (replies written since the snapshot was saved) fall into the same hour — or
day, or month — of one model, the figure is the larger of the two, not their sum: the smaller is not counted.
Usage of a transcript that is still on disk is counted once, from the transcript, under its project;
usage of one that is gone (Claude Code's and Gemini CLI's 30 days) stays, under *no project* — or, after a names switch,
under the project it had. The tool rows and, with attribution on, the session records of the gone transcripts stay
too, and the first day of the coverage stays the first day the snapshot had, and so do the fingerprints. Every read
position the reading did not meet is kept as it was — not the one of a Codex rollout archived or unarchived in
between, which the reading met under its new path —: a file it could not open (locked, no permission) or whose
directory it could not walk (a share or a disk away) is read on from where it was, so only what is added to it is
counted, and a file that is gone is marked by the next sweep and replaced by its fingerprint after 45 days, as above.
A Claude Code reply still being written when the snapshot was saved, in a file the reading could not read, goes on
from where it was — also when the reading met its first lines in a copy (a fork) —: its later lines add what they
add, as they would have without the reading.
Usage of Claude Haiku 5.5 stored without its [prompt length](cost.md) is compared with what the reading files as `short`
and `long` in the same hour, day or month: what comes back is counted there and no longer without a length, and only the
rest stays unpriced.
Switching off and on again changes no total. The hours are compared with the stored days they were folded into, so a
time zone or day boundary changed since (`tokenPace.timezone`, `tokenPace.dayBoundaryHour`, a laptop in another zone)
counts nothing twice — for days formed by 2.1.2 or later; days formed before, or while a 2.1.1 window saved the
snapshot, are compared under the zone and boundary of the first roll-up after it, and usage near midnight of such a day
can be counted twice when the zone or boundary had changed before. Since 2.1.3 an hour the roll-ups have not folded
yet is compared as that hour, also where the snapshot holds the local day it falls on as a day; only a snapshot saved
by a 2.1.1 window, which does not record how far its roll-ups folded, compares it with that day. Before, a reading that
could not read a transcript kept such an hour's usage as that day, and after a further change of zone or boundary the
next reading that read the transcript counted it twice. An hour of such a day that the reading reads back as an
hour (`tokenPace.hourRetentionDays` raised since) is not known to have been a day any more: it is folded under the zone and
boundary of the roll-up that reaches it, so a zone or boundary changed in between can put its usage on the day beside —
the totals stay. The tool rows are dated by the machine's zone when
a line is read, not by these settings: after the machine's zone changed, the tool calls of the hours near midnight
in the last 90 days can be counted twice in the tool table — the token figures are not affected. After
`tokenPace.hourRetentionDays` was raised, the days the snapshot had formed between the old and the new horizon come
back from the reading as hours and stay hours until the roll-up reaches them again: in between they are shown under
the zone and day boundary of now, so after a change of either a reply near midnight can show on the neighbouring day,
and it returns to the day it was formed in when its hour is folded — the totals are exact throughout. Until the reading is done, every save writes the snapshot as it was before the switch, so VS Code closed during
it loses nothing: the next start reads again and carries the same history. A window that only displays never reads
again; it shows the leading window's snapshot. *Clear Stored Data…* is a fresh start from the transcripts and carries
nothing over.

*Token Pace: Re-read Token History* (since 2.1.2) keeps the stored history by another rule, since nothing about the
counting changed: per provider, the first local day the transcripts on disk give splits it. Before that day every
stored figure stays as it was — with its project, its tool rows and, with attribution on, the session records of the
transcripts that are gone. From that day on the transcripts alone count, so a figure that was wrong there (counted
twice by an older build, say) is replaced, not kept beside the right one; a transcript deleted although its usage lies
after that day loses that usage. A month the snapshot has rolled up that the first day falls in keeps the larger of
the two figures. A provider whose transcripts are all gone keeps all of its history. A file on disk is read again from
its first byte; the read positions the reading did not meet and the fingerprints follow the rule above. A file that is
there but could not be read — locked, without permission, in a directory that could not be walked — keeps its
provider's figures from that day on by the larger of the two, and so does one under a configured directory that is
away (a disk, a share), and a Codex rollout no sweep has found gone yet (an archived rollout may lie where the
reading could not read it; Claude Code and Gemini CLI move no transcript), as a switch does, so its usage is not
dropped while it is read on from where it was; the next *Re-read Token History*, with the file readable, takes them from the
transcripts again — a file that stays unreadable keeps its provider on the larger of the two at every *Re-read Token
History* until it is readable or gone, and the log line of the reading names that provider and how many of its files
were not read, or may have moved. The stored
snapshot is written by every save until the reading is done, as above, so closing VS Code during it loses nothing. A
second *Re-read Token History* changes no figure.
