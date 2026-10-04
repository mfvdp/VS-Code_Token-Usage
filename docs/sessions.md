<!--
SPDX-FileCopyrightText: 2026 Frederik Marx
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Sessions and projects

Part of the [Token Pace documentation](../README.md#documentation).

`tokenPace.attribution` is `none` by default. With `project` or `session`, Token Pace files your usage by
project and keeps a record per session transcript, in its own extension storage. The two values store and show
the same — the per-project figures and the session records, the `projects` and the `sessions` sections alike —,
and switching between them changes nothing. With `none` nothing of this is read or written: no key, no name, no
record, and no salt.

## How a project is found

A project is a folder. Claude Code keeps every session started in a folder — and every agent those sessions
ran, also an agent that worked in a worktree — under one directory below its projects root, named after the
folder: every character outside `A–Z`, `a–z` and `0–9` becomes `-` (`/home/u/token-pace` →
`-home-u-token-pace`). Token Pace takes that directory's name — the one `slug` segment directly below
`~/.claude/projects/` (or `~/.config/claude/projects/`, or the projects directory of a `tokenPace.claudeDir`), of
the path it reads anyway, never a line's field — and makes a **project key** of it: the first twelve hex digits of
a SHA-256 of a fixed tag, the salt and the directory's name. A `.jsonl` file deeper inside that directory counts
to it too — always the first directory below the projects root, never an inner one or the file's name —, and a
file directly in the projects root, in no directory, is **(no project)**. So an agent that ran in a worktree counts
to the project of the session that started it: its transcript lies under that session's directory, whatever
working directory its lines name.

For a Codex rollout the folder is the `cwd` of its `session_meta` line, turned into the same directory name by the
same rule, so a Codex session and a Claude Code session started in the same folder share one key and count to one
project. A rollout without a `session_meta` line or without its `cwd` is **(no project)** — until 1.13 it was filed
under its day directory, which names a day, not a project. Of the `session_meta` line Token Pace also reads
`forked_from_id` and `thread_source` (to skip a fork's copied history, since 1.2) and, with attribution on, the
session's `id`; of a Claude line the `sessionId`. `gitBranch` is never read.

For a Gemini CLI recording (2.0) the folder is the one line of the project marker `.project_root`
(`~/.gemini/tmp/<id>/.project_root`), which Gemini CLI writes beside its `chats/`, holding the folder's absolute path —, turned into the same directory
name by the same rule, so a Gemini CLI session started in a folder shares the key of a Claude Code and a Codex
session started there — **on Windows too, since 2.1**. There Gemini CLI writes the marker's path in lower case
(`c:\users\u\token-pace`) while Claude Code's directory name and Codex's `cwd` keep the folder's case
(`C:\Users\u\token-pace`), and Token Pace compares a project's folder path without regard to case on Windows, as
Windows does: the directory name is lower-cased before it is hashed, for all three programs alike. On its first start
on Windows 2.1 moves the figures already stored onto the joined key once, from what Token Pace already knows — Claude
Code's directory names, taken from the paths of its own read positions (no file is opened), and each Codex session's
working directory, read once more from its rollout's first line (at most 1 MiB) and not kept; nothing is counted
again and nothing is lost. A project whose joined key no read position under a configured directory gives any more
keeps its old key — `tokenPace.claudeDir` or `tokenPace.codexDir` changed since, or a Codex rollout deleted or moved,
one that is a link, or one whose first line is longer than 1 MiB or is no `session_meta` line —: its earlier figures
and its later use are two rows then. A salt gone from VS Code's global state is a case of its own, on every platform:
a new salt gives every project a new key. The token snapshot records that its keys
are folded (`projectKeyCase`), so the move runs once; a downgrade to 2.0.0 and back loses nothing — the next 2.1 start
moves what 2.0.0 filed under the old key meanwhile. On Linux and macOS, where a path's case is part of its name,
nothing changes. The `<id>` directory itself (a slug of the folder's base name, or for older installs a hash)
is never the key. The marker is read only with attribution on, once per project directory, at most 4096 bytes and
never through a link; the path does not outlive the read. A recording without a marker is **(no project)**. Of the
recording's header line the `sessionId` names the session, else the file's name; a subagent's recording, in a
directory named after its parent session below `chats/`, is a subagent's session — never an agent of the Agents
section, which is Claude Code's.

## Names or pseudonyms

By default (`tokenPace.showProjectNames: hash`) a project is shown by its pseudonym, `p:` and the twelve
digits — `p:8f31c0a4e2b1` —, safe in a screen share. A screen reader reads it character by character; set
`showProjectNames` to `basename` to have the folder's name read instead. With `basename` the name comes from
the `cwd` of a **main** transcript's line, and only when that working directory is the project folder itself
(its directory name is the transcript's): a line of an agent — whose `cwd` may be a worktree — or of a session
that moved to a subdirectory never names the project. The name is held to the letters `A–Z` and `a–z`, the
digits and `_ . : @ -`: every other character becomes `_`, at most 64 characters (`Büro-App` shows as
`B_ro-App`, `Mein Projekt` as `Mein_Projekt`); a name left without a Latin letter or digit — a folder named in
another script only — names nothing, and the project keeps its pseudonym. The first name read stays. A project
none of whose main lines has been read yet shows its pseudonym, and so does one whose sessions all moved away
from the folder. A Codex rollout names its project by its `cwd`'s last part, held to the same letters, and a Gemini
CLI recording by the last part of its project marker's path (on Windows in the lower case Gemini CLI wrote).

A name or a pseudonym is data: it is never translated, and in Arabic, Hebrew and Persian it stands as one
left-to-right unit in the filter bar's chips, the Projects and Sessions tables and the records. `(no project)`
and `other projects` are words and are translated.

## What is stored

With attribution on, the snapshot holds the project key on every hour, day and month figure, a small label
table — per key the time of the project's newest line and, with `basename`, the folder's name —, and per
transcript a session record (its session id, the key, its counters, its models and the gaps between its
turns). Never the folder's path, a file name, or a word of a transcript in these records. The salt is 16
random bytes per installation, kept in VS Code's global state (`tokenPace.projectSalt`), made the first time
Token Pace reads with attribution on and never under `none`, and deleted with the token snapshot by *Clear
Stored Data…*, so the pseudonyms of an earlier export cannot be matched with the ones the re-read makes after it.
The pseudonym protects what Token Pace shows and exports — the dashboard, the Quick Pick, the markdown document,
the exports, a screen share —, not the extension's own storage: the snapshot has kept each transcript's path as
the key of its read position since 1.0, and a path holds the project's directory.

## On the dashboard

The `projects` and `sessions` sections are off in the default list; add them to
`tokenPace.dashboard.sections`. Since 1.14 both follow the selected range. The **Projects** table groups the
range's hour, day and month figures by project, under the provider switch, the model chips and the project
chips: usage, the API cost with its marks, requests, cache hit, share, sessions and last activity
([Dashboard](dashboard.md), [Numbers](numbers.md)). The **Sessions** table lists the session records whose
activity touches a day of the range — the newest first, at most 50 — under the provider switch and the project
chips; a model chip does not narrow it, and each row counts its session's whole lifetime, which can reach outside
the range. With attribution on, the filter bar has a row of project chips ([The project
filter](dashboard.md)); the quota cards, the agents, the tools, the budgets, the history, the data quality, the
context and the prompts are not filtered by it and say so. In the Quick Pick the two keys that are no folder read as
themselves since 1.15 — *No project: 12.4K* and *Other projects: 3.1K*, and among the records *Top project — no
project: …* and *Top project — other projects: …* —, where 1.14 wrote *Project other projects: …*; they are told
apart by their key, so a folder that is really named `other projects` keeps *Project other_projects: …*.

## Switching

| From → to | What happens | Re-read |
|---|---|---|
| `none` → `project` or `session` | the salt is made if there is none; the transcripts are read again, and the log says *Attribution switched to "project" — re-reading the transcripts.* | yes |
| `project` ↔ `session` | nothing | no |
| `project` or `session` → `none` | the per-project split is folded back (the totals stay exact), the label table and the session records are deleted, the project chips are cleared | no |
| `basename` → `hash` | every name is dropped at once; the log says *Project names switched to "hash" — the names are dropped; nothing is re-read.* | no |
| `hash` → `basename` | the transcripts are read again (a name is read only while names are on) — also when the switch was made while VS Code was closed | yes |

A switch that reads the transcripts again keeps what the snapshot held beyond them (since 2.1.2): the usage of a
transcript Claude Code or Gemini CLI has deleted stays, under *(no project)* after `none` → `project`, under its own
project after `hash` → `basename`, and the totals are the snapshot's ([What a re-read keeps](counting.md#what-a-re-read-keeps)).

A snapshot of 1.13 or earlier is read on as it is under `none`; under `project` or `session` the
transcripts are read once more, because an old snapshot has no project on its hour figures, and the log says
*The per-project figures of 1.14 need one re-read of the transcripts.* Going back to 1.13 after that, 1.13
does not read the snapshot 1.14 wrote and reads the transcripts itself.

Since 1.15 the snapshot records which names setting its label table was built under — `projectNames`, `basename`
or `hash`, written beside the label table only while attribution is on —, so a switch from `hash` to `basename`
made while VS Code is closed is noticed at the next start: the transcripts are read again, and the log says
*Project names were switched to "basename" while VS Code was closed — re-reading the transcripts.* A switch the
other way while VS Code is closed drops the names when the snapshot is loaded. A snapshot written by 1.14 does not
record the setting: a switch to `basename` made while VS Code was closed across the update to 1.15 is not noticed,
the names come back as new lines of each project's main sessions are read, and *Token Pace: Re-read Token
History* reads them all at once.

A window that only displays — another VS Code window holds the lease and reads the transcripts ([Several windows
open](quota-sources.md#several-windows-open)) — reads the snapshot as that window wrote it: with `basename` in its
own settings and `hash` in the snapshot it shows the pseudonyms, logs nothing and reads nothing again; when it takes
the lease over, it reads the transcripts again under its own setting and the names come back. Since 2.0 the same
holds for `attribution` itself: with `project` or `session` in its own settings and a snapshot written under `none` —
or one of 1.13 or earlier — it shows every figure of that snapshot without a project split, says nothing (the line
*The per-project figures of 1.14 need one re-read of the transcripts.* is the reading window's alone) and reads
nothing again; when it takes the lease over, it reads the transcripts once and, for an old snapshot, says that line
once. Since 2.1.1 both settings are machine-scoped: a workspace cannot set them, so every window of one machine reads the
same value; a switch re-reads the transcripts in the leading window only, and a following window — as on *Re-read Token
History* — reads the leading window's snapshot instead.

A switch made while the transcripts are still being read — the first start's reading, or a second switch right
after a first — stops the reading under way and starts again under the newest settings (since 2.0): whatever the
earlier reading would have answered is never put in place of the newer one.

## Limits

At most **200 projects** keep their own key: at every roll-up the least recently active beyond 200 fold into
**other projects** (their figures added up there, nothing lost; their session records move there too, and a
project chip of theirs goes), and so does a project whose newest line is older than `tokenPace.retentionDays`
(400 days by default) — past that horizon only month figures are left, and a folder's name kept for a project
unused for over a year would be a personal datum kept for nothing. A folded project used again has its own row
from its next line on; what folded stays under other projects. While no project chip is pressed, the Projects
table's last line says how many have folded (*3 projects folded into other projects (at most 200 are kept)*),
and the Data quality section of the dashboard (since 1.15), the Quick Pick and the markdown document always do — under
a project filter too. The session records are kept for
`tokenPace.hourRetentionDays` (45 days by default), at most **2000** of them, the newest; a project's session
count over a range that reaches further back is a lower bound, marked `⚠`.

Where the rule does not join what you might think of as one project: a folder that is **renamed or moved** is
a new project for every program (Claude Code writes the new sessions into a new directory; the old project
keeps its history, and its last activity stops); two folders whose paths differ only in characters the rule
turns into `-` (`/a/b-c` and `/a/b/c`) share a key; and how Claude Code names the directory of a very long
path (it may shorten it) is not traced — a Codex session and a Claude Code session in such a folder may then
count to two projects.

A window's local usage under a project chip — the `tokens` section's `Current 5 h window` and `Current 7 d
window` rows — is summed over whole hour buckets, as it is without a chip: up to 60 minutes before the window's
start are counted in, never more ([Whole hours](numbers.md)).

**The agent tree is not attribution.** Whatever `attribution` says, the [Agents](agents.md)
section keeps small tables of its own for **7 days**: per session transcript and per agent
transcript the session id, the agent id and the workflow run it belongs to, the agent's type and
model names, times, token counts and the recorded result, and the metadata the tree shows — the
effort of its replies, its last rejected request (HTTP status, error kind, limit), the name of
its last tool call, its tool errors, its cache misses by reason, the Claude Code version, the
permission mode and its compactions —; per workflow run the agents its journal started, their
steps and attempts, and the seven fields of Claude Code's run record — keyed by the transcript's
path, as every transcript's read position in the snapshot always was. They hold no project name,
no prompt, no description and no result (the full list is in [Agents](agents.md#what-is-read)). With
`none` a session in the tree is named by when it started and the first eight characters of its
id — `Session Tue 14:20 · 9d0eb37a` — and nothing else; with `project` or `session` it also
carries the project's label — its pseudonym, or with `basename` its folder's name. Switching back to `none` therefore leaves the tree
in place, without its project labels; its records age out seven days after their last line.
